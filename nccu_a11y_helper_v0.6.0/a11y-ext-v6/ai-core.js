/* AI 命名核心：Chrome 內建 Prompt API（Gemini Nano，本機執行，資料不外傳）。
 * 共用於三個地方：內容腳本（能直接呼叫時）、離屏頁 ai-offscreen.js（備援）、工具列彈窗（下載／診斷）。
 *
 * 設計重點（依 2026-11 查到的官方文件）：
 *  - Prompt API 目前支援的輸入／輸出語言只有 en、ja、es、de、fr，【不含中文】。
 *    所以不讓模型直接寫中文名稱：請它從「固定功能清單」挑一個 function，
 *    再由程式對應成中文。清單裡沒有的（other）對互動元件只保留英文描述當提示，
 *    僅針對圖片（<img>）且信心為 high / medium 時才會將英文描述套用為 alt。
 *  - 用 responseConstraint（JSON schema）強制輸出格式，避免解析失敗。
 *  - 補錯名稱比沒有名稱更危險：信心只有 high / medium / low 三級；
 *    模型說 high 但線索全是位置、文字之類的弱線索時，程式會降為 medium。 */
(() => {
  // key: [中文, English, 中文（輪播）, 中文（分頁）]
  const K = {
    search: ["搜尋", "Search"], menu: ["選單", "Menu"], close: ["關閉", "Close"],
    previous: ["上一個", "Previous", "上一張", "上一頁"], next: ["下一個", "Next", "下一張", "下一頁"],
    play: ["播放", "Play"], pause: ["暫停", "Pause"], home: ["回首頁", "Home"], back_to_top: ["回到頁首", "Back to top"],
    share: ["分享", "Share"], print: ["列印", "Print"], email: ["電子郵件", "Email"], download: ["下載", "Download"],
    upload: ["上傳", "Upload"], login: ["登入", "Log in"], logout: ["登出", "Log out"], account: ["會員帳號", "Account"],
    language: ["切換語言", "Language"], fullscreen: ["全螢幕", "Fullscreen"], zoom_in: ["放大", "Zoom in"], zoom_out: ["縮小", "Zoom out"],
    cart: ["購物車", "Cart"], rss: ["RSS 訂閱", "RSS"], phone: ["電話", "Phone"], location: ["地圖位置", "Location"],
    calendar: ["行事曆", "Calendar"], facebook: ["Facebook", "Facebook"], instagram: ["Instagram", "Instagram"],
    youtube: ["YouTube", "YouTube"], line: ["LINE", "LINE"], x_twitter: ["X（Twitter）", "X (Twitter)"],
    linkedin: ["LinkedIn", "LinkedIn"], github: ["GitHub", "GitHub"], favorite: ["加入收藏", "Add to favorites"],
    delete: ["刪除", "Delete"], edit: ["編輯", "Edit"], add: ["新增", "Add"], refresh: ["重新整理", "Refresh"],
    settings: ["設定", "Settings"], info: ["資訊", "Information"], help: ["說明", "Help"], notification: ["通知", "Notifications"],
    filter: ["篩選", "Filter"], sort: ["排序", "Sort"], expand: ["展開", "Expand"], collapse: ["收合", "Collapse"],
    copy: ["複製", "Copy"], submit: ["送出", "Submit"], cancel: ["取消", "Cancel"], back: ["返回", "Back"],
    external_link: ["外部連結", "External link"]
  };
  const ENUM = [...Object.keys(K), "other"];

  const OPTS = {
    expectedInputs: [{ type: "text", languages: ["en"] }],
    expectedOutputs: [{ type: "text", languages: ["en"] }]
  };
  const OPTS_IMAGE = {
    expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }],
    expectedOutputs: [{ type: "text", languages: ["en"] }]
  };
  const SCHEMA = {
    type: "object",
    properties: {
      function: { type: "string", enum: ENUM },
      confidence: { type: "string", enum: ["high", "medium", "low"] },
      label_en: { type: "string" }
    },
    required: ["function", "confidence"]
  };
  const SYSTEM = "You help make web pages accessible for screen reader users. " +
    "You are given clues about one page control that has no accessible name. " +
    "Decide what the control does. Answer only with the requested JSON.";

  let base = null;
  let baseMultimodal = false;

  async function availability() {
    if (typeof LanguageModel === "undefined") return "no-api";
    try { return await LanguageModel.availability(OPTS); }
    catch (e) { return "error:" + (e.name || "Error"); }
  }

  async function imageAvailability() {
    if (typeof LanguageModel === "undefined") return "no-api";
    try { return await LanguageModel.availability(OPTS_IMAGE); }
    catch (e) { return "unavailable"; }
  }

  /** 建立（或取得）基底 session。優先嘗試支援截圖的多模態 session，不支援則自動退回純文字。 */
  async function prepare(onProgress) {
    if (base) return base;
    const mk = (opts) => LanguageModel.create({
      ...opts,
      initialPrompts: [{ role: "system", content: SYSTEM }],
      monitor(m) { m.addEventListener("downloadprogress", (e) => onProgress && onProgress(e.loaded)); }
    });
    const imgSt = await imageAvailability();
    if (imgSt === "available" || (onProgress && (imgSt === "downloadable" || imgSt === "downloading"))) {
      try {
        base = await mk(OPTS_IMAGE);
        baseMultimodal = true;
        return base;
      } catch (e) { base = null; baseMultimodal = false; }
    }
    base = await mk(OPTS);
    baseMultimodal = false;
    return base;
  }

  function buildPrompt(clues) {
    const imgHint = clues.imageDataUrl ? "An image of the control is also attached.\n" : "";
    return "An interactive control or meaningful image on a web page has no accessible name. Decide its function, or describe the image when appropriate.\n" +
      'Choose exactly one "function" from the allowed list (use "other" if none fits).\n' +
      '"confidence": "high" only if the clues clearly show the function, "medium" if probable, "low" if you are guessing.\n' +
      'If function is "other", put a concise useful accessible name (max 8 words) in "label_en"; do not invent details that are not visible.\n' +
      imgHint +
      "Clues:\n" + clues.lines.join("\n").slice(0, 1600);
  }

  /** 詢問一次。回傳 {raw, parsed, usedImage}；失敗會丟出例外。 */
  async function suggest(clues) {
    const s = await prepare();
    const sess = await s.clone();           // 每次用乾淨的分支，避免上下文累積
    try {
      const promptText = buildPrompt(clues);
      let input = promptText;
      let usedImage = false;
      if (baseMultimodal && clues.imageDataUrl) {
        try {
          const blob = await (await fetch(clues.imageDataUrl)).blob();
          input = [{ role: "user", content: [{ type: "text", value: promptText }, { type: "image", value: blob }] }];
          usedImage = true;
        } catch (e) { input = promptText; }
      }
      const raw = await sess.prompt(input, { responseConstraint: SCHEMA, signal: AbortSignal.timeout(20000) });
      let parsed;
      try { parsed = JSON.parse(raw); } catch (e) { throw new Error("模型回傳不是有效 JSON"); }
      if (!parsed || !ENUM.includes(parsed.function) || !["high", "medium", "low"].includes(parsed.confidence)) throw new Error("模型回傳不符合格式");
      return { raw, parsed, usedImage };
    } finally { try { sess.destroy(); } catch (e) {} }
  }

  /** 功能 key → 名稱。zhPage=false 時用英文。ctx: slide | page | generic */
  function toName(key, ctx, zhPage) {
    const row = K[key];
    if (!row) return "";
    if (!zhPage) return row[1];
    if (key === "previous" || key === "next") return ctx === "slide" ? row[2] : ctx === "page" ? row[3] : row[0];
    return row[0];
  }

  /** 信心校正：互動元件的 other 一律降為 low（只作提示）；圖片的 other 保留信心；
   *  模型自評 high 但線索只有弱線索且無截圖時 → 降為 medium */
  function calibrate(parsed, clues) {
    if (parsed.function === "other" && !clues?.isImage) return "low";
    if (parsed.confidence === "high" && !clues?.strong && !clues?.imageDataUrl) return "medium";
    return parsed.confidence;
  }

  globalThis.A11Y_AI = {
    availability, imageAvailability, prepare, suggest, toName, calibrate, buildPrompt,
    isMultimodal: () => baseMultimodal, KEYS: Object.keys(K), OPTS, OPTS_IMAGE, SCHEMA
  };
})();
