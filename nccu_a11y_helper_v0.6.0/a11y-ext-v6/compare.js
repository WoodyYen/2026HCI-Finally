/* compare.js — v0.8 報讀對照模式：給視障使用者比較「原生網頁」與「插件修復後」
 *
 * 設計原則（以視障使用者的需求為準）：
 *  1. 搭配使用者自己的螢幕閱讀器（NVDA／JAWS／VoiceOver）：所有訊息用 aria-live 交給報讀器唸，
 *     沿用使用者習慣的語音與語速，不搶話。沒有使用報讀器時，才可勾選「用內建語音朗讀」。
 *  2. 全鍵盤、不必看畫面（Mac 上 Alt 就是 Option 鍵，介面會自動顯示 Option）：
 *       Alt+Shift+N  原生網頁 ⇄ 插件修復後 即時切換（焦點留在原處），並唸出目前元素在兩個版本的唸法
 *       Alt+Shift+C  開啟／關閉「報讀對照」對話框（用 H 鍵就能瀏覽的語意結構報告）
 *     這兩組鍵不會用到 NVDA／JAWS 的瀏覽模式單鍵（H、D、K、B…）。
 *  3. 比較結果用報讀器使用者在乎的「任務成本」表達：到主要內容要按幾次 Tab、能不能用 D 跳地標、
 *     H 可跳的標題數、多少按鈕／連結只會被唸成「按鈕」「連結」。
 *  4. 切換只是暫時的：不寫入設定，換頁或改任何設定就回到原本狀態。
 * 注意：「唸法」是依無障礙樹規則近似推算（與報讀模擬器共用 reader.buildItems）。
 *       切換後按 NVDA+Tab（VoiceOver：VO+F3，VO = Control+Option）可聽真實報讀器重新唸目前元素。 */
window.__A11Y_COMPARE = (H, reader) => {
  const { L } = H;
  // Mac：Alt 鍵就是 Option 鍵（e.altKey 一樣為 true），只是顯示名稱不同；使用者多半用 VoiceOver
  const MAC = /mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");
  const K = (k) => (MAC ? "Option+Shift+" : "Alt+Shift+") + k;
  const CFG_KEY = "a11y:compare";
  let cfg = { tts: false, rate: 1 };
  try { chrome.storage.local.get([CFG_KEY], (r) => { if (r && r[CFG_KEY]) cfg = { ...cfg, ...r[CFG_KEY] }; sync(); }); } catch (e) {}
  const saveCfg = () => { try { chrome.storage.local.set({ [CFG_KEY]: cfg }); } catch (e) {} };

  const KIND_ZH = { button: "按鈕", link: "連結", image: "圖片", form: "表單欄位", heading: "標題", landmark: "地標", frame: "框架", table: "表格", dialog: "對話方塊", list: "清單", group: "群組", text: "文字" };
  const KIND_ORDER = ["button", "link", "form", "image", "landmark", "heading", "frame", "table", "dialog", "group", "list"];
  const viewName = (v) => (v === "native" ? L("原生網頁（未經插件修復）", "the original page (no fixes)") : L("插件修復後", "the fixed page"));

  /* ─────────── 播報：aria-live（交給使用者的報讀器）＋可選內建語音 ─────────── */
  let ui = null, lastFocus = null, lastToggle = 0, dialogReturn = null, toldTemp = false;
  const syn = window.speechSynthesis;
  function announce(msg) {
    mount();
    const live = ui.live;
    live.textContent = "";
    // 先清空再填入，同一句話連續出現時報讀器也會再唸一次
    setTimeout(() => { live.textContent = msg; }, 60);
    if (cfg.tts && syn) {
      syn.cancel();
      (msg.match(/[^。！？；]{1,120}[。！？；]?/g) || [msg]).forEach((t) => {
        const u = new SpeechSynthesisUtterance(t.trim()); u.lang = L("zh-TW", "en-US"); u.rate = cfg.rate; syn.speak(u);
      });
    }
  }

  const ownUI = (el) => !!el.closest("#a11y-helper-host");     // 「跳至主要內容」連結算網頁的一部分，可比較
  /* ─────────── 追蹤使用者在網頁上的焦點（不含本工具的介面） ─────────── */
  document.addEventListener("focusin", (e) => {
    const t = e.target;
    if (t instanceof Element && t !== document.body && !ownUI(t)) lastFocus = t;
  }, true);
  const focusTarget = () => {
    const a = document.activeElement;
    if (a && a !== document.body && a !== document.documentElement && !ownUI(a)) return a;
    return lastFocus && lastFocus.isConnected ? lastFocus : null;
  };

  /* ─────────── 某個元素在目前版本會被唸成什麼 ─────────── */
  function itemFor(el, items) {
    let best = null;
    for (const it of items) {
      if (it.el === el) return it;
      if (it.kind !== "text" && it.kind !== "landmark" && it.kind !== "list" && it.el.contains(el)) best = it;   // 取最內層
    }
    return best;
  }
  function speakOf(it) {
    if (!it) return null;
    let t = reader.textOf(it);
    if (it.flag === "unnamed" && /^(button|link|image)$/.test(it.kind)) t += L("（沒有名稱）", " (no name)");
    return t;
  }
  function readAs(view, el) {
    return H.withView(view, () => {
      if (!el.isConnected) return null;
      return speakOf(itemFor(el, reader.buildItems())) || (H.accName(el) || "").slice(0, 60) || L("（不會被唸出）", "(not read)");
    });
  }

  /* ─────────── 即時切換：原生網頁 ⇄ 插件修復後 ─────────── */
  function switchTo(to) {
    const now = Date.now();
    if (now - lastToggle < 300) return;          // 網頁鍵盤事件與擴充功能快捷鍵同時觸發時，只算一次
    lastToggle = now;
    if (to !== "native" && to !== "plugin") to = H.getView() === "native" ? "plugin" : "native";
    const target = focusTarget();
    let detail = "";
    if (target) {
      const nat = readAs("native", target), plg = readAs("plugin", target);
      const n = nat ?? L("（原生網頁沒有這個元素）", "(not in original page)");
      const p = plg ?? L("（插件版沒有這個元素）", "(not in fixed page)");
      detail = n === p
        ? L(`目前元素在兩個版本唸法相同：「${p}」。`, `Current element reads the same: "${p}".`)
        : L(`目前元素，原生網頁唸作「${n}」；插件修復後唸作「${p}」。`, `Current element: original "${n}", fixed "${p}".`);
    } else detail = L("目前沒有焦點元素，按 Tab 移到元素後再切換，可比較該元素的唸法。", "No focused element.");
    H.setView(to);
    if (target && !target.isConnected) document.body.focus();
    if (target && target.isConnected && H.guide) {
      detail += L(`位置：${H.guide.whereText(target, 1)}。`, "");
      H.guide.spotlight(target, H.guide.brief(target), { sub: viewName(to), ms: 3500, scroll: false });
    }
    // 「不會儲存」只在第一次說，避免報讀器每次都重複唸
    const note = H.isOverridden() && !toldTemp ? L("此切換是暫時的，不會儲存。", "") : "";
    if (note) toldTemp = true;
    announce(L(`已切換為${viewName(to)}。`, `Switched to ${viewName(to)}. `) + detail + note);
    if (ui && !ui.dlg.hidden) refreshReport(false);
  }
  const toggleView = () => switchTo(null);
  function endCompare() {
    H.setView(null);
    announce(L(`已結束對照，回到你的設定：${viewName(H.getView())}。`, `Back to your settings.`));
    if (ui && !ui.dlg.hidden) refreshReport(false);
  }

  /* ─────────── 頁面層級的比較（任務成本） ─────────── */
  const FOCUSABLE = "a[href],button,input:not([type=hidden]),select,textarea,iframe,summary,[tabindex],[contenteditable=''],[contenteditable=true]";
  function tabStops() {
    return [...document.querySelectorAll(FOCUSABLE)].filter((el) => {
      if (el.closest("#a11y-helper-host") || el.disabled || el.inert) return false;
      const ti = el.getAttribute("tabindex");
      if (ti !== null && Number(ti) < 0) return false;
      if (el.closest("[hidden],[inert]")) return false;
      const s = getComputedStyle(el);
      return s.display !== "none" && s.visibility !== "hidden" && el.getClientRects().length > 0;
    }).sort((a, b) => {
      const ta = Number(a.getAttribute("tabindex")) || 0, tb = Number(b.getAttribute("tabindex")) || 0;
      if (ta !== tb) return ta === 0 ? 1 : tb === 0 ? -1 : ta - tb;   // 正數 tabindex 先走
      return 0;
    });
  }
  const SKIP_RE = /跳(至|到|過)|主要內容|主內容|skip|main content|jump to content/i;
  function metrics(mainRef) {
    const items = reader.buildItems();
    const count = (k, pred) => items.filter((x) => x.kind === k && (!pred || pred(x))).length;
    const unnamed = {};
    ["button", "link", "image", "form", "frame"].forEach((k) => { unnamed[k] = count(k, (x) => x.flag === "unnamed"); });
    const stops = tabStops();
    let tabsToMain = null, skip = false;
    if (mainRef && mainRef.isConnected) {
      const first = stops[0];
      const href = first?.getAttribute?.("href") || "";
      skip = !!first && first.tagName === "A" && (first.id === "a11y-skip-link" || (href.startsWith("#") && SKIP_RE.test(H.accName(first) || first.textContent || "")));
      tabsToMain = stops.filter((el) => !mainRef.contains(el) && (el.compareDocumentPosition(mainRef) & Node.DOCUMENT_POSITION_FOLLOWING)).length + 1;
    }
    const lines = new Map();
    items.forEach((it) => { if (it.kind !== "text" && !lines.has(it.el)) lines.set(it.el, it); });
    return {
      total: items.length, unnamed, unnamedAll: Object.values(unnamed).reduce((a, b) => a + b, 0),
      headings: count("heading"), h1: count("heading", (x) => x.level === 1), landmarks: count("landmark"),
      mainLm: items.some((x) => x.kind === "landmark" && x.role === "main"),
      tables: count("table"), tablesNoHead: count("table", (x) => x.flag === "nohead"),
      foreign: items.filter((x) => x.lang && x.lang.split("-")[0] !== (document.documentElement.lang || "zh").split("-")[0].toLowerCase()).length,
      tabsToMain, skip, lines
    };
  }
  function buildReport() {
    // 主要內容的位置：以插件找到的 main 為準（兩個版本中是同一個元素）
    const mainRef = H.withView("plugin", () => document.querySelector("main,[role=main]"));
    const nat = H.withView("native", () => metrics(mainRef));
    const plg = H.withView("plugin", () => metrics(mainRef));
    const changes = [];
    const seen = new Set();
    plg.lines.forEach((pi, el) => {
      seen.add(el);
      const ni = nat.lines.get(el);
      const a = speakOf(ni), b = speakOf(pi);
      if (a !== b) changes.push({ el, kind: pi.kind, before: a, after: b });
    });
    nat.lines.forEach((ni, el) => { if (!seen.has(el)) changes.push({ el, kind: ni.kind, before: speakOf(ni), after: null }); });
    return { nat, plg, changes, hasMain: !!mainRef };
  }

  function summaryLines(r) {
    const { nat, plg } = r;
    const out = [];
    out.push(L(`沒有名稱的元素（報讀器只會唸「按鈕」「連結」或檔名）：原生網頁 ${nat.unnamedAll} 個，插件修復後 ${plg.unnamedAll} 個。`,
      `Unnamed elements: original ${nat.unnamedAll}, fixed ${plg.unnamedAll}.`));
    const parts = ["button", "link", "image", "form", "frame"].filter((k) => nat.unnamed[k] || plg.unnamed[k])
      .map((k) => `${KIND_ZH[k]} ${nat.unnamed[k]} → ${plg.unnamed[k]}`);
    if (parts.length) out.push(L(`其中：${parts.join("；")}。`, parts.join("; ")));
    out.push(L(`地標（用 D 鍵跳）：原生網頁 ${nat.landmarks} 個${nat.mainLm ? "，有主要內容" : "，沒有主要內容地標"}；插件修復後 ${plg.landmarks} 個${plg.mainLm ? "，有主要內容" : "，仍沒有主要內容地標"}。`,
      `Landmarks: ${nat.landmarks} → ${plg.landmarks}.`));
    out.push(L(`標題（用 H 鍵跳）：原生網頁 ${nat.headings} 個，插件修復後 ${plg.headings} 個；第一層標題 ${nat.h1} → ${plg.h1} 個。`,
      `Headings: ${nat.headings} → ${plg.headings}.`));
    if (nat.tables || plg.tables) out.push(L(`沒有欄位標題的表格：${nat.tablesNoHead} → ${plg.tablesNoHead} 個。`, `Tables without headers: ${nat.tablesNoHead} → ${plg.tablesNoHead}.`));
    if (nat.foreign !== plg.foreign) out.push(L(`標示為其他語言、會用正確發音唸的項目：${nat.foreign} → ${plg.foreign} 個。`, `Language-tagged items: ${nat.foreign} → ${plg.foreign}.`));
    out.push(L(`共有 ${r.changes.length} 處唸法不同。`, `${r.changes.length} items read differently.`));
    return out;
  }
  function costLines(r) {
    const { nat, plg } = r;
    const how = (m) => {
      if (m.tabsToMain == null) return L("找不到主要內容區域", "no main content found");
      if (m.skip) return L("按 1 次 Tab 到「跳至主要內容」，再按 Enter", "1 Tab to the skip link, then Enter");
      return L(`要按 ${m.tabsToMain} 次 Tab`, `${m.tabsToMain} Tab presses`);
    };
    const out = [
      L(`從頁首用 Tab 走到主要內容：原生網頁${how(nat)}；插件修復後${how(plg)}。`, `Tab to main content: original ${how(nat)}; fixed ${how(plg)}.`),
      L(`用 D 鍵（地標）直接跳到主要內容：原生網頁${nat.mainLm ? "可以" : "不行"}；插件修復後${plg.mainLm ? "可以" : "不行"}。`, `Jump to main with D: original ${nat.mainLm ? "yes" : "no"}, fixed ${plg.mainLm ? "yes" : "no"}.`)
    ];
    if (!r.hasMain) out.push(L("這一頁插件也判斷不出主要內容在哪裡，建議用 H 鍵逐一瀏覽標題。", "Main content could not be located on this page."));
    return out;
  }

  /* ─────────── 對話框（Shadow DOM 內，語意結構可用 H／K／B 等報讀器快速鍵瀏覽） ─────────── */
  const CSS = `
.sr-only{position:absolute!important;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.cmp-badge{position:fixed;top:8px;right:8px;z-index:2147483646;padding:8px 14px;border:3px solid #fff;border-radius:10px;font:700 18px/1.3 system-ui,"Noto Sans TC",sans-serif;box-shadow:0 2px 12px rgba(0,0,0,.5)}
.cmp-badge.native{background:#8a1c00;color:#fff}.cmp-badge.plugin{background:#00552e;color:#fff}
.cmp-badge[hidden],.cmp-dlg[hidden],.cmp-backdrop[hidden]{display:none}
.cmp-backdrop{position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,.55)}
.cmp-dlg{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483647;width:min(760px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;overscroll-behavior:contain;background:#fff;color:#111;border:2px solid #1c2430;border-radius:16px;padding:18px 22px;font:18px/1.6 system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif;box-shadow:0 18px 60px rgba(0,0,0,.45)}
.cmp-dlg h2{margin:0 0 6px;font-size:24px;font-weight:800}.cmp-hd{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.cmp-dlg button.cmp-x{flex:none;width:44px;height:44px;min-height:44px;padding:0;display:grid;place-items:center;font-size:20px;line-height:1}
.cmp-dlg .ico{display:block;flex:none;object-fit:contain}
.cmp-dlg h3{margin:20px 0 6px;font-size:20px;font-weight:800;border-top:1px solid #d5dbe6;padding-top:12px;display:flex;align-items:center;gap:8px}.cmp-dlg h3::before{content:"";width:5px;height:20px;border-radius:3px;background:#003a8c}.cmp-dlg h4{margin:12px 0 4px;font-size:18px}
.cmp-dlg ul{margin:4px 0;padding-left:1.4em}.cmp-dlg li{margin:4px 0}
.cmp-dlg button,.cmp-dlg select{font:inherit;font-size:16px;min-height:44px;padding:6px 14px;border:2px solid #3a4250;border-radius:10px;background:#fff;color:#111;cursor:pointer}.cmp-dlg button:hover{background:#eef3ff}
.cmp-dlg button.primary{background:#003a8c;color:#fff;border-color:#003a8c}
.cmp-dlg button.go{min-height:36px;padding:2px 10px;font-size:16px;margin-left:6px}
.cmp-dlg :focus-visible{outline:3px solid #ffbf00;outline-offset:2px;box-shadow:0 0 0 6px #111}
.cmp-dlg .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0;justify-content:flex-start}
.cmp-dlg select{max-width:none}
.cmp-dlg button{text-align:center}
.cmp-dlg label{display:flex;align-items:center;gap:8px}
.cmp-dlg input[type=checkbox]{width:22px;height:22px}
.cmp-dlg .now{font-weight:700}.cmp-dlg .b{color:#8a1c00}.cmp-dlg .a{color:#00552e}
`;
  function mount() {
    if (ui) return;
    const root = H.root;
    const mk = (tag, props = {}, ...kids) => {
      const n = document.createElement(tag);
      Object.entries(props).forEach(([k, v]) => (k === "class" ? (n.className = v) : k.startsWith("on") ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v)));
      kids.flat().forEach((k) => k != null && n.append(k));
      return n;
    };
    root.append(mk("style", {}, CSS));
    const live = mk("div", { class: "sr-only", "aria-live": "assertive", "aria-atomic": "true" });
    const badge = mk("div", { class: "cmp-badge", "aria-hidden": "true", hidden: "" });
    const backdrop = mk("div", { class: "cmp-backdrop", hidden: "" });
    const dlg = mk("div", { class: "cmp-dlg", role: "dialog", "aria-modal": "true", "aria-labelledby": "cmpTitle", "aria-describedby": "cmpLead", hidden: "" });
    const swap = mk("button", { type: "button", class: "primary", onclick: () => switchTo(null) });
    const end = mk("button", { type: "button", onclick: endCompare }, L("結束對照（回到我的設定）", "End comparison"));
    const again = mk("button", { type: "button", onclick: () => refreshReport(true) }, L("重新比較", "Compare again"));
    const copy = mk("button", { type: "button", onclick: copyText }, L("複製文字報告", "Copy text report"));
    const close = mk("button", { type: "button", onclick: closeDialog }, L("關閉（Esc）", "Close (Esc)"));
    const closeX = mk("button", { type: "button", class: "cmp-x", "aria-label": L("關閉（Esc）", "Close (Esc)"), title: L("關閉（Esc）", "Close (Esc)"), onclick: closeDialog }, H.iconEl?.("close", 24) || "✕");
    const tts = mk("input", { type: "checkbox", onchange: (e) => { cfg.tts = e.target.checked; saveCfg(); announce(cfg.tts ? L("已開啟內建語音朗讀。", "Built-in speech on.") : L("已關閉內建語音，改由你的螢幕閱讀器播報。", "Built-in speech off.")); } });
    const rate = mk("select", { "aria-label": L("內建語音速度", "Built-in speech rate"), onchange: (e) => { cfg.rate = Number(e.target.value); saveCfg(); } },
      [0.75, 1, 1.5, 2, 2.5, 3].map((r) => mk("option", { value: String(r) }, `${r}×`)));
    dlg.append(
      mk("div", { class: "cmp-hd" },
        mk("h2", { id: "cmpTitle", tabindex: "-1" }, L("報讀對照：原生網頁與插件修復後", "Screen reader comparison")),
        closeX),
      mk("p", { id: "cmpLead" }),
      mk("p", { class: "now", id: "cmpNow" }),
      mk("div", { class: "row", role: "group", "aria-label": L("對照操作", "Actions") }, swap, end, again, copy, close),
      mk("div", { class: "row" }, mk("label", {}, tts, L("同時用內建語音朗讀（沒有使用螢幕閱讀器時才勾選）", "Also speak with built-in voice")), rate),
      mk("h3", {}, L("摘要", "Summary")), mk("ul", { id: "cmpSum" }),
      mk("h3", {}, L("任務成本（按鍵次數）", "Task cost")), mk("ul", { id: "cmpCost" }),
      mk("h3", { id: "cmpDiffH" }, L("逐項差異", "Differences")), mk("div", { id: "cmpDiff" }),
      mk("h3", {}, L("使用說明", "How to use")),
      mk("ul", {},
        mk("li", {}, L(`${K("N")}：原生網頁與插件修復後即時切換，焦點留在原處，並唸出目前元素在兩個版本的唸法。`, `${K("N")}: switch original/fixed.`)),
        mk("li", {}, MAC
          ? L("切換後按 VO+F3（VO 是 Control+Option；筆電鍵盤可能要再加 Fn），可聽 VoiceOver 重新唸目前元素。請保持 VoiceOver 的「鍵盤焦點跟隨 VoiceOver 游標」開啟（預設開啟），才能比較游標所在的元素。",
              "Then press VO+F3 (VO = Control+Option, add Fn on laptops) to hear VoiceOver re-read the element.")
          : L("切換後按 NVDA+Tab（JAWS：Insert+Tab），可聽你的報讀器重新唸目前元素。", "Then press NVDA+Tab to hear your screen reader re-read the element.")),
        mk("li", {}, L(`${K("C")}：開啟或關閉這個對話框。對話框內可用 H 鍵瀏覽各段標題${MAC ? "（VoiceOver 請先開啟快速瀏覽，或用 VO+Command+H）" : ""}。`, `${K("C")}: open/close this dialog.`)),
        mk("li", {}, L("逐項差異中的「前往」按鈕會關閉對話框、把焦點移到該元素，並唸出它的位置與操作方式。", "\"Go\" buttons move focus to the element.")),
        mk("li", {}, L("切換只是暫時的，不會儲存；換頁或改任何設定就會回到原本狀態。唸法是依無障礙樹近似推算，以你的報讀器實際唸出為準。", "Switching is temporary. Readings are approximations."))));
    dlg.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); closeDialog(); return; }
      if (e.key !== "Tab") return;
      const f = [...dlg.querySelectorAll("button,select,input")].filter((x) => !x.disabled && x.getClientRects().length);
      if (!f.length) return;
      const a = dlg.getRootNode().activeElement;
      if (e.shiftKey && (a === f[0] || a === dlg.querySelector("#cmpTitle"))) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && a === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    });
    backdrop.addEventListener("click", closeDialog);
    root.append(live, badge, backdrop, dlg);
    ui = { live, badge, backdrop, dlg, swap, end, tts, rate, report: null };
    sync();
  }

  function sync() {
    if (!ui) return;
    const v = H.getView(), over = H.isOverridden();
    ui.badge.hidden = !over;
    ui.badge.className = "cmp-badge " + v;
    ui.badge.textContent = v === "native" ? L("目前：原生網頁", "Original page") : L("目前：插件修復後", "Fixed page");
    ui.swap.textContent = v === "native" ? L(`切換為插件修復後（${K("N")}）`, `Switch to fixed (${K("N")})`) : L(`切換為原生網頁（${K("N")}）`, `Switch to original (${K("N")})`);
    ui.end.hidden = !over;
    ui.tts.checked = !!cfg.tts;
    ui.rate.value = String(cfg.rate);
    const now = ui.dlg.querySelector("#cmpNow");
    now.textContent = L(`現在頁面是：${viewName(v)}${over ? "（暫時切換，不會儲存）" : ""}。`, `Now showing ${viewName(v)}.`);
  }
  H.onViewChange = () => sync();

  function renderReport(r) {
    const d = ui.dlg;
    const el = (tag, props = {}, ...kids) => { const n = document.createElement(tag); Object.entries(props).forEach(([k, v]) => (k === "class" ? (n.className = v) : k.startsWith("on") ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v))); kids.flat().forEach((k) => k != null && n.append(k)); return n; };
    d.querySelector("#cmpLead").textContent = L(
      `原生網頁有 ${r.nat.unnamedAll} 個沒有名稱的元素，插件修復後剩 ${r.plg.unnamedAll} 個；共有 ${r.changes.length} 處唸法不同。`,
      `Unnamed: ${r.nat.unnamedAll} → ${r.plg.unnamedAll}; ${r.changes.length} differences.`);
    d.querySelector("#cmpSum").replaceChildren(...summaryLines(r).map((t) => el("li", {}, t)));
    d.querySelector("#cmpCost").replaceChildren(...costLines(r).map((t) => el("li", {}, t)));
    d.querySelector("#cmpDiffH").textContent = L(`逐項差異（${r.changes.length} 處）`, `Differences (${r.changes.length})`);
    const box = d.querySelector("#cmpDiff");
    box.replaceChildren();
    if (!r.changes.length) { box.append(el("p", {}, L("兩個版本唸法相同（這一頁沒有需要修復的項目，或尚未偵測到）。", "No differences."))); return; }
    const groups = {};
    r.changes.forEach((c) => (groups[c.kind] ||= []).push(c));
    const ord = (k) => { const i = KIND_ORDER.indexOf(k); return i < 0 ? 99 : i; };
    const kinds = Object.keys(groups).sort((a, b) => ord(a) - ord(b));
    kinds.forEach((k) => {
      // 原本「沒有名稱」或報讀器根本唸不到的項目，影響最大，排在最前面
      const list = groups[k].sort((a, b) => (/沒有名稱|no name/.test(b.before || "") || b.before == null) - (/沒有名稱|no name/.test(a.before || "") || a.before == null));
      box.append(el("h4", {}, `${KIND_ZH[k] || k}（${list.length}）`));
      const ul = el("ul");
      list.slice(0, 40).forEach((c) => {
        const before = c.before ?? L("（不存在）", "(absent)"), after = c.after ?? L("（不再唸出）", "(no longer read)");
        ul.append(el("li", {},
          el("span", { class: "b" }, L(`原生：${before}`, `Original: ${before}`)), L("；", "; "),
          el("span", { class: "a" }, L(`插件：${after}`, `Fixed: ${after}`)),
          c.el.isConnected ? el("button", { type: "button", class: "go", "aria-label": L(`前往：${c.after || c.before}`, `Go to ${c.after || c.before}`), onclick: () => goTo(c.el) }, L("前往", "Go")) : null));
      });
      box.append(ul);
      if (list.length > 40) box.append(el("p", {}, L(`另有 ${list.length - 40} 處未列出，可按「複製文字報告」取得完整清單。`, `${list.length - 40} more not shown.`)));
    });
  }
  function refreshReport(speak) {
    mount();
    ui.report = buildReport();
    renderReport(ui.report);
    sync();
    if (speak) announce(L(`已重新比較。${ui.dlg.querySelector("#cmpLead").textContent}`, "Compared again."));
  }

  function openDialog() {
    mount();
    if (!ui.dlg.hidden) { ui.swap.focus(); return; }
    dialogReturn = focusTarget();
    refreshReport(false);
    ui.backdrop.hidden = false; ui.dlg.hidden = false;
    ui.dlg.scrollTop = 0;
    // 焦點放在第一個按鈕：報讀器會依序唸「對話框名稱 → 摘要（aria-describedby）→ 按鈕」
    ui.swap.focus();
    if (cfg.tts) announce(`${ui.dlg.querySelector("#cmpTitle").textContent}。${ui.dlg.querySelector("#cmpLead").textContent}`);
  }
  function closeDialog() {
    if (!ui || ui.dlg.hidden) return;
    ui.dlg.hidden = true; ui.backdrop.hidden = true;
    const r = dialogReturn; dialogReturn = null;
    if (r && r.isConnected) r.focus({ preventScroll: false });
  }
  let lastDialog = 0;
  const toggleDialog = () => {
    const now = Date.now(); if (now - lastDialog < 300) return; lastDialog = now;   // 同上：避免一次按鍵觸發兩次
    ui && !ui.dlg.hidden ? closeDialog() : openDialog();
  };

  // 「前往」：把焦點移到元素；不能聚焦的（標題、圖片）暫時加 tabindex=-1，離開後移除
  function goTo(target) {
    closeDialog();
    if (!target.isConnected) return;
    const G = H.guide;
    if (!G) { target.scrollIntoView({ block: "center" }); target.focus(); return; }
    G.focusEl(target);
    const how = G.howText(target);
    G.spotlight(target, G.brief(target), { sub: how, ms: 5000 });
    announce(L(`已移到${G.brief(target)}。${G.whereText(target, 1)}。${how}`, "Moved."));
  }

  function copyText() {
    const r = ui.report || buildReport();
    const lines = [
      L("報讀對照報告", "Screen reader comparison report"), location.href, new Date().toLocaleString(), "",
      L("【摘要】", "[Summary]"), ...summaryLines(r), "",
      L("【任務成本】", "[Task cost]"), ...costLines(r), "",
      L("【逐項差異】", "[Differences]"),
      ...r.changes.map((c, i) => `${i + 1}. ${KIND_ZH[c.kind] || c.kind}｜${L("原生", "Original")}：${c.before ?? "—"}｜${L("插件", "Fixed")}：${c.after ?? "—"}`)
    ];
    navigator.clipboard.writeText(lines.join("\n")).then(
      () => announce(L("已複製文字報告到剪貼簿。", "Report copied.")),
      () => announce(L("複製失敗。", "Copy failed.")));
  }

  /* ─────────── 快捷鍵（用 e.code，避免 Mac 上 Alt 組合鍵變成特殊字元） ─────────── */
  document.addEventListener("keydown", (e) => {
    if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.repeat) return;
    if (e.code === "KeyN") { e.preventDefault(); e.stopPropagation(); toggleView(); }
    else if (e.code === "KeyC") { e.preventDefault(); e.stopPropagation(); toggleDialog(); }
  }, true);

  return {
    toggleView, switchTo, endCompare, openDialog, closeDialog, toggleDialog, buildReport,
    viewLabel: () => viewName(H.getView()),
    _debug: () => ({ cfg, view: H.getView(), overridden: H.isOverridden(), live: ui?.live.textContent || "" })
  };
};
