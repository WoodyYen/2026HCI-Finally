/* AI 命名層（第二層）：規則層判斷不出來的圖示按鈕／連結，交給本機 Gemini Nano。
 * 已經有名稱的元素一律不動。
 * 信心處理（對應提案文件）：
 *   high   → 直接補名稱
 *   medium → 名稱前加「可能是：」
 *   low / other → 不補，只在「需人工處理」列表附上 AI 的英文提示 */
window.__A11Y_AIPASS = (H) => {
  const AI = globalThis.A11Y_AI;
  const NAMER = window.__A11Y_NAMER;
  const stats = { asked: 0, withImage: 0, high: 0, medium: 0, low: 0, other: 0, errors: 0, cached: 0 };
  const log = [];                       // 每次詢問的原始回應（評估用）
  const hints = new Map();              // el → AI 的英文提示（低信心時）
  const cache = new Map();              // 線索簽名 → {raw, parsed}
  const CACHE_KEY = "ai:" + location.origin + location.pathname;
  let route = null;                     // {via:'content'|'offscreen', st, imageSt}
  let status = "未啟用";
  let shotNote = "";
  let busy = false, again = false, timer = null, cacheLoaded = false;

  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h); };
  const base = (u) => { try { return decodeURIComponent((u || "").split("?")[0].split("/").pop() || ""); } catch (e) { return ""; } };

  /* ─────────── 線索 ───────────
   * L1：結構線索（tag、class、id、網址、屬性、圖檔名、svg 符號、原始碼片段）
   * L2：L1 + 周圍脈絡（上方標題、所在區塊、前後文字、頁面標題）
   * L3：L2 + 按鈕裁切截圖（多模態，不支援時自動退回 L2）
   * L4：僅按鈕裁切截圖（評估對照用） */
  function cluesFor(el, level) {
    const tag = el.tagName.toLowerCase();
    const ctx = NAMER.carouselCtx(el);
    if (level === 4) {
      const part = ctx === "slide" ? "an image carousel" : ctx === "page" ? "pagination" : "general page content";
      const lines = [`Element: <${tag}>`, `Part of: ${part}`];
      const sig = hash([level, tag, ctx, el.outerHTML.replace(/\s+/g, " ").slice(0, 200)].join("¦"));
      return { lines, sig, ctx, strong: false };
    }
    const icons = [...el.querySelectorAll("i,span,svg,img,em,use")].slice(0, 5);
    const iconCls = icons.map((x) => x.getAttribute("class") || "").filter(Boolean);
    const img = el.tagName === "IMG" ? el : el.querySelector("img");
    const imgName = img ? base(img.getAttribute("src")) : (tag === "img" ? base(el.getAttribute("src")) : "");
    const use = el.querySelector("use");
    const useRef = use ? (use.getAttribute("href") || use.getAttribute("xlink:href") || "") : "";
    const attrs = {};
    for (const a of el.attributes) if (/^(id|name|title|type|role|href|value|alt|onclick|data-|aria-)/.test(a.name)) attrs[a.name] = String(a.value).slice(0, 80);
    const href = el.getAttribute("href") || "";
    // 「強線索」：看起來像圖示的 class（fa-／bi-／icon…）、圖檔名、svg 符號、真正的連結網址、title、data-*。
    // 一般的 class（如 "q"、"bar"）不算。模型自評 high 但沒有強線索時，會被降為 medium。
    const iconish = [el.getAttribute("class") || "", ...iconCls].some((c) => /(^|[\s_-])(fa[bsrl]?|fa-|bi-|icon|ico|glyphicon|material|mdi|ion-|ri-|svg)/i.test(c));
    const strong = !!(iconish || imgName || useRef || (href && !/^(#|javascript:)/i.test(href)) || attrs.title || Object.keys(attrs).some((k) => k.startsWith("data-")));

    const lines = [
      `Element: <${tag}>${el.getAttribute("role") ? ` role="${el.getAttribute("role")}"` : ""}`,
      `Attributes: ${JSON.stringify(attrs)}`,
      `Class names of the element: ${(el.getAttribute("class") || "").trim() || "(none)"}`,
      `Class names of icon children: ${iconCls.join(" | ") || "(none)"}`,
      `Image file name: ${imgName || "(none)"}`,
      `SVG symbol: ${useRef || "(none)"}`,
      `HTML: ${el.outerHTML.replace(/\s+/g, " ").slice(0, 300)}`
    ];
    if (level >= 2) {
      const sec = H.nearestHeading(el);
      const inside = el.closest("nav,[role=navigation]") ? "navigation menu" : el.closest("header,[role=banner]") ? "page header" :
        el.closest("footer,[role=contentinfo]") ? "page footer" : el.closest("dialog,[role=dialog],.modal") ? "dialog" :
        el.closest("li") ? "list item" : el.closest("form") ? "form" : "page body";
      const around = (n) => (n?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 30) || "(none)";
      lines.push(
        `Located in: ${inside}`,
        `Part of: ${ctx === "slide" ? "an image carousel" : ctx === "page" ? "pagination" : "general page content"}`,
        `Nearest heading above: ${sec ? JSON.stringify(sec) : "(none)"}`,
        `Text just before: ${JSON.stringify(around(el.previousSibling || el.parentElement?.previousSibling))}`,
        `Text just after: ${JSON.stringify(around(el.nextSibling || el.parentElement?.nextSibling))}`,
        `Page title: ${JSON.stringify(document.title.slice(0, 60))}`
      );
    }
    // 簽名：不含 id／數字／位置，讓同一種控制項（例如 20 個輪播箭頭）共用一次詢問
    const sig = hash([level, tag, (el.getAttribute("class") || "").replace(/\d+/g, "#"), iconCls.join("|").replace(/\d+/g, "#"), imgName.replace(/\d+/g, "#"), useRef, ctx,
      Object.keys(attrs).filter((k) => k !== "id").sort().join(","), attrs.title || ""].join("¦"));
    return { lines, sig, ctx, strong };
  }

  /* ─────────── 截圖擷取與裁切（chrome.tabs.captureVisibleTab） ─────────── */
  async function captureViewport() {
    try {
      const r = await chrome.runtime.sendMessage({ type: "ai-capture" });
      if (!r || !r.dataUrl) { shotNote = r?.error ? "無截圖權限（請點工具列圖示或 Alt+Shift+A 啟用）" : "無法擷取畫面"; return null; }
      const img = await new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = r.dataUrl; });
      shotNote = "";
      return img;
    } catch (e) { shotNote = "無法擷取畫面"; return null; }
  }
  function cropControl(img, el) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) return "";
    const dpr = img.naturalWidth / Math.max(1, window.innerWidth);
    const pad = 12;
    const sx = Math.max(0, Math.floor((r.left - pad) * dpr));
    const sy = Math.max(0, Math.floor((r.top - pad) * dpr));
    const sw = Math.min(img.naturalWidth - sx, Math.ceil((r.width + pad * 2) * dpr));
    const sh = Math.min(img.naturalHeight - sy, Math.ceil((r.height + pad * 2) * dpr));
    if (sw < 4 || sh < 4) return "";
    const scale = Math.min(1, 160 / Math.max(sw, sh));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(sw * scale));
    c.height = Math.max(1, Math.round(sh * scale));
    c.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  }

  /* ─────────── 偵測路徑 ─────────── */
  async function detect() {
    const st = await AI.availability();
    if (st !== "no-api" && !String(st).startsWith("error")) {
      const imageSt = await AI.imageAvailability();
      return { via: "content", st, imageSt };
    }
    try {
      const r = await chrome.runtime.sendMessage({ type: "ai-status" });
      if (r && r.state && r.state !== "no-api" && !String(r.state).startsWith("error")) {
        return { via: "offscreen", st: r.state, imageSt: r.imageState || "unavailable" };
      }
      return { via: null, st: r?.state || "no-api", imageSt: "unavailable", err: r?.error };
    } catch (e) { return { via: null, st: "no-api", imageSt: "unavailable", err: String(e) }; }
  }
  async function ask(clues) {
    if (route.via === "content") return AI.suggest(clues);
    const r = await chrome.runtime.sendMessage({ type: "ai-suggest", clues });
    if (!r || r.error) throw new Error(r?.error || "沒有回應");
    return r;
  }

  const STATE_ZH = { available: "可用", downloadable: "模型尚未下載", downloading: "模型下載中", unavailable: "此電腦不支援", "no-api": "此瀏覽器沒有 Prompt API" };
  function statusLine() {
    const s = stats;
    const modeNote = shotNote ? `（${shotNote}）` : (route?.imageSt === "available" ? "（支援截圖多模態）" : "");
    return `AI：${status}${modeNote}｜詢問 ${s.asked}（含截圖 ${s.withImage}／快取 ${s.cached}）、補名 ${s.high + s.medium}（高 ${s.high}／中 ${s.medium}）、略過 ${s.low + s.other}、錯誤 ${s.errors}`;
  }

  /* ─────────── 候選：規則層後仍無名稱的連結／按鈕 ─────────── */
  function candidates() {
    {
      const all = H.getUnresolved();
      // Issue titles are localized, so collect nameable unresolved elements by
      // type. This also brings missing-alt images into the AI pass.
      const set = new Set(Object.values(all).flatMap((items) => [...items]));
      const nameable = (el) => {
        if (el.tagName === "IMG") {
          const alt = el.getAttribute("alt");
          // alt="" is an explicit decorative-image decision. A missing alt or
          // a non-empty generic alt (for example "image") is a safe AI
          // candidate when the rule layer has already marked it unresolved.
          return alt === null || (!!alt.trim() && H.meaningless(alt));
        }
        if (el.tagName === "INPUT" && el.type === "image") return !el.getAttribute("alt") && !el.getAttribute("aria-label");
        return el.matches?.("a,button,[role=button]") ||
          (el.tagName === "INPUT" && /^(button|submit|reset)$/i.test(el.type));
      };
      return [...set].filter((el) => el.isConnected && nameable(el) && !H.isIgnored(el) && !H.isOwnUI(el) && H.visible(el)).slice(0, 40);
    }
    const u = H.getUnresolved();
    const set = new Set([...(u["沒有名稱的連結"] || []), ...(u["沒有名稱的按鈕"] || [])]);
    return [...set].filter((el) => el.isConnected && !H.isIgnored(el) && !H.isOwnUI(el) && H.visible(el)).slice(0, 40);
  }

  function toResult(el, res, clues) {
    {
      const p = res.parsed;
      const conf = AI.calibrate(p, clues);
      // Keep a visual description only when the model explicitly rates it as a
      // useful answer. Low-confidence descriptions are hints, never alt text.
      const name = p.function === "other"
        ? ((p.confidence === "high" || p.confidence === "medium") ? String(p.label_en || "").trim().slice(0, 120) : "")
        : AI.toName(p.function, clues.ctx, H.pageZh());
      return { conf, name, fn: p.function, labelEn: p.label_en || "" };
    }
    const p = res.parsed;
    const conf = AI.calibrate(p, clues);
    const name = p.function === "other" ? "" : AI.toName(p.function, clues.ctx, H.pageZh());
    return { conf, name, fn: p.function, labelEn: p.label_en || "" };
  }
  function apply(el, res, clues) {
    const r = toResult(el, res, clues);
    if (r.conf === "low" || !r.name) {
      if (r.fn === "other") stats.other++; else stats.low++;
      if (r.labelEn) hints.set(el, r.labelEn);
      return false;
    }
    H.applyInferred(el, { name: r.name, conf: r.conf === "high" ? "high" : "mid", src: "AI（Gemini Nano）" }, "AI 推測名稱");
    H.markResolved(el);
    r.conf === "high" ? stats.high++ : stats.medium++;
    return true;
  }

  async function loadCache() {
    if (cacheLoaded) return; cacheLoaded = true;
    try { await new Promise((ok) => chrome.storage.local.get(CACHE_KEY, (r) => { Object.entries(r?.[CACHE_KEY] || {}).forEach(([k, v]) => cache.set(k, v)); ok(); })); } catch (e) {}
  }
  function persist() {
    try { chrome.storage.local.set({ [CACHE_KEY]: Object.fromEntries([...cache].slice(-80)) }); } catch (e) {}
  }

  /** 同步套用快取（還原後重新修復、頁面更新時用） */
  function applyCached() {
    if (!H.getState().ai || !cache.size) return;
    const lvl = H.getState().aiLevel;
    candidates().forEach((el) => { const c = cluesFor(el, lvl); const r = cache.get(c.sig); if (r) { try { apply(el, r, c); } catch (e) {} } });
  }

  async function pass() {
    if (busy) { again = true; return; }
    busy = true;
    let dirty = false;
    try {
      await loadCache();
      route = await detect();
      if (!route.via) { status = `不可用（${STATE_ZH[route.st] || route.st}${route.err ? "：" + route.err : ""}）`; return; }
      if (route.st !== "available") { status = `${STATE_ZH[route.st] || route.st}（請按工具列圖示 →「準備 AI 模型」）`; return; }
      status = `可用（${route.via === "content" ? "頁面內直接呼叫" : "離屏頁備援"}）`;
      const lvl = H.getState().aiLevel;
      const list = candidates();
      const prepared = list.map((el) => ({ el, clues: cluesFor(el, lvl) }));
      const needAsk = prepared.some((x) => !cache.has(x.clues.sig));
      let shotImg = null;
      if (lvl >= 3 && needAsk) {
        if (route.imageSt === "available") shotImg = await captureViewport();
        else shotNote = "目前瀏覽器未支援圖片多模態，改用純文字";
      } else { shotNote = ""; }

      for (const { el, clues } of prepared) {
        if (!H.getState().ai) break;
        let res = cache.get(clues.sig);
        if (res) stats.cached++;
        else {
          if (shotImg) {
            const crop = cropControl(shotImg, el);
            if (crop) clues.imageDataUrl = crop;
          }
          if (lvl === 4 && !clues.imageDataUrl) { stats.errors++; log.push({ el: H.cssPath(el), error: "不在目前可視範圍或無截圖，略過僅截圖模式" }); continue; }
          stats.asked++;
          if (clues.imageDataUrl) stats.withImage++;
          try { res = await ask(clues); cache.set(clues.sig, { raw: res.raw, parsed: res.parsed }); dirty = true; }
          catch (e) { stats.errors++; log.push({ el: H.cssPath(el), error: String(e.message || e) }); continue; }
        }
        log.push({ el: H.cssPath(el), level: lvl, usedImage: !!clues.imageDataUrl, raw: res.raw, ...toResult(el, res, clues) });
        apply(el, res, clues);
      }
    } finally {
      if (dirty) persist();
      busy = false;
      H.renderDetails();
      if (again) { again = false; schedule(); }
    }
  }
  function schedule() {
    if (!H.getState().ai) { status = "未啟用"; return; }
    clearTimeout(timer); timer = setTimeout(pass, 700);
  }

  /** 診斷：回傳可顯示的文字，幫助判斷 AI 為什麼沒作用 */
  async function diagnose() {
    const out = [];
    out.push(`瀏覽器：${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] || navigator.userAgent}`);
    out.push(`頁面內 LanguageModel：${typeof LanguageModel === "undefined" ? "不存在" : "存在"}`);
    out.push(`頁面內 availability()：${await AI.availability()}`);
    out.push(`頁面內多模態截圖支援：${await AI.imageAvailability()}`);
    try {
      const r = await chrome.runtime.sendMessage({ type: "ai-status" });
      out.push(`離屏頁備援：${r?.error ? "錯誤 " + r.error : `${r?.state}（截圖 ${r?.imageState || "?"}）`}`);
    } catch (e) { out.push(`離屏頁備援：無法連線（${e.message}）`); }
    return out.join("\n");
  }

  return { schedule, applyCached, statusLine, diagnose, stats, log, hints, cluesFor };
};
