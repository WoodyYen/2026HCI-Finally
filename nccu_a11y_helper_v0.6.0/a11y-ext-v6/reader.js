/* 報讀模擬器：像報讀器一樣，依序「唸」出頁面，讓老師／組員不裝 NVDA 也能聽到、看到結果。
 *  - 語音：瀏覽器內建 speechSynthesis；速度 0.5–3 倍由使用者調整（快轉加速）
 *  - 快轉：下一項／上一項、跳到下一個標題／地標／連結／按鈕／欄位／圖片、跳過目前區塊、跳到主要內容
 *  - 對照：同一頁「修復前 vs 修復後」報讀稿並列，直接看到改了什麼
 *  - 字幕：會把正在唸的文字顯示出來（靜音也能用）
 * 注意：這是「近似」報讀器，不是 NVDA／JAWS／VoiceOver 的真實輸出。 */
window.__A11Y_READER = (H) => {
  const { $$, contentName, accName, visible, LP, L } = H;
  const syn = window.speechSynthesis;
  const T = (zh, en) => LP(zh, en);

  const LM_ZH = { banner: "頁首", navigation: "導覽", main: "主要內容", contentinfo: "頁尾", search: "搜尋", complementary: "側邊補充", region: "區域", form: "表單" };
  const LM_EN = { banner: "banner", navigation: "navigation", main: "main", contentinfo: "content info", search: "search", complementary: "complementary", region: "region", form: "form" };
  const LANG_TAG = { "zh-hant": "zh-TW", "zh-tw": "zh-TW", zh: "zh-TW", "zh-hans": "zh-CN", "zh-cn": "zh-CN", en: "en-US", ja: "ja-JP", ko: "ko-KR", de: "de-DE", fr: "fr-FR", es: "es-ES" };
  const tagOf = (l) => { const k = (l || "").toLowerCase(); return LANG_TAG[k] || LANG_TAG[k.split("-")[0]] || l || "zh-TW"; };
  const pageTag = () => tagOf(document.documentElement.lang || "zh-Hant");
  const langOf = (el) => { const n = el.closest("[lang]"); return n && n.getAttribute("lang") ? tagOf(n.getAttribute("lang")) : pageTag(); };
  const clip = (s, n) => (s.length > n ? s.slice(0, n) + "…" : s);

  /* ─────────── 角色判斷 ─────────── */
  function roleOf(el) {
    const r = el.getAttribute("role");
    if (r) return r.split(/\s+/)[0];
    const t = el.tagName;
    if (/^H[1-6]$/.test(t)) return "heading";
    if (t === "A" && el.hasAttribute("href")) return "link";
    if (t === "BUTTON") return "button";
    if (t === "INPUT") {
      const ty = (el.type || "text").toLowerCase();
      if (ty === "hidden") return "none";
      if (["button", "submit", "reset", "image"].includes(ty)) return "button";
      if (ty === "checkbox") return "checkbox";
      if (ty === "radio") return "radio";
      return "textbox";
    }
    if (t === "SELECT") return "combobox";
    if (t === "TEXTAREA") return "textbox";
    if (t === "IMG") return "img";
    if (t === "IFRAME") return "iframe";
    if (t === "UL" || t === "OL") return "list";
    if (t === "TABLE") return "table";
    if (t === "NAV") return "navigation";
    if (t === "MAIN") return "main";
    if (t === "ASIDE") return "complementary";
    if (t === "DIALOG") return "dialog";
    if ((t === "HEADER" || t === "FOOTER") && !el.closest("article,aside,main,nav,section")) return t === "HEADER" ? "banner" : "contentinfo";
    if (t === "FORM" && (el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby"))) return "form";
    return null;
  }
  const STRUCT = "a[href],button,input,select,textarea,img,iframe,table,ul,ol,h1,h2,h3,h4,h5,h6,[role],nav,main,header,footer,form,aside,dialog,[aria-label]";
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "LINK", "META"]);
  const hiddenEl = (el, csCache) => {
    // 故意保留 #a11y-skip-link，讓模擬器也能測試跳至主要內容連結
    if (SKIP_TAGS.has(el.tagName) || el.id === "a11y-helper-host") return true;
    if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return true;
    let cs = csCache?.get(el);
    if (!cs) { cs = getComputedStyle(el); csCache?.set(el, cs); }
    return cs.display === "none" || cs.visibility === "hidden";
  };
  const stateWords = (el) => {
    const out = [];
    const exp = el.getAttribute("aria-expanded");
    if (el.getAttribute("aria-haspopup") && el.getAttribute("aria-haspopup") !== "false") out.push(T("有子選單", "has submenu"));
    if (exp === "true") out.push(T("已展開", "expanded")); else if (exp === "false") out.push(T("已收合", "collapsed"));
    if (el.getAttribute("aria-pressed") === "true") out.push(T("已按下", "pressed"));
    if (el.getAttribute("aria-current") && el.getAttribute("aria-current") !== "false") out.push(T("目前頁面", "current"));
    if (el.disabled || el.getAttribute("aria-disabled") === "true") out.push(T("已停用", "disabled"));
    return out;
  };
  const shortHref = (a) => { try { const u = new URL(a.getAttribute("href"), location.href); return u.pathname.replace(/^\//, "") + u.search || u.hostname; } catch (e) { return a.getAttribute("href") || ""; } };

  /* ─────────── 建立朗讀項目 ─────────── */
  function buildItems() {
    const items = [];
    const csCache = new Map();
    let lmCounter = 0;
    const push = (it) => { if (items.length < 3000) { it.i = items.length; items.push(it); } };

    function walk(el, lm) {
      if (items.length >= 3000 || hiddenEl(el, csCache)) return;
      const role = roleOf(el);
      const lang = langOf(el);
      const base = { el, lm: lm.id, lang };

      if (role === "none" || role === "presentation") { children(el, lm); return; }

      if (role === "heading") {
        const name = accName(el);
        push({ ...base, kind: "heading", level: Number(el.getAttribute("aria-level")) || Number(el.tagName.slice(1)) || 2, name, flag: name ? "" : "unnamed" });
        return;
      }
      if (role === "link") {
        const name = accName(el);
        const bad = !name || H.meaningless(name);
        push({ ...base, kind: "link", name: bad ? "" : name, extra: bad ? shortHref(el) : "", state: stateWords(el), flag: bad ? "unnamed" : "" });
        return;
      }
      if (role === "button") {
        const name = accName(el);
        const bad = !name || H.meaningless(name);
        push({ ...base, kind: "button", name: bad ? "" : name, state: stateWords(el), flag: bad ? "unnamed" : "" });
        return;
      }
      if (/^(textbox|combobox|checkbox|radio|searchbox|switch|slider)$/.test(role)) {
        let name = accName(el);
        const ph = el.getAttribute("placeholder");
        const usedPh = !name && ph;
        if (usedPh) name = ph;
        let value = "";
        if (el.tagName === "SELECT") value = el.selectedOptions?.[0]?.textContent?.trim() || "";
        else if (role === "checkbox" || role === "radio") value = el.checked ? T("已勾選", "checked") : T("未勾選", "not checked");
        else if (el.value) value = clip(el.value, 30);
        push({ ...base, kind: "form", role, type: el.type || "text", name, value, required: el.required, flag: name && !usedPh ? "" : "unnamed" });
        return;
      }
      if (role === "img") {
        const alt = el.tagName === "IMG" ? el.getAttribute("alt") : accName(el);
        if (alt === "") return;                                  // 裝飾圖：報讀器會略過
        const src = el.getAttribute("src") || "";
        push({ ...base, kind: "image", name: alt || "", extra: alt ? "" : (src.split("?")[0].split("/").pop() || "").slice(0, 40), flag: alt && !H.meaningless(alt) ? "" : "unnamed" });
        return;
      }
      if (role === "iframe") {
        const title = el.getAttribute("title") || el.getAttribute("aria-label") || "";
        push({ ...base, kind: "frame", name: title, flag: title ? "" : "unnamed" });
        return;
      }
      if (/^(banner|navigation|main|contentinfo|search|complementary|region|form)$/.test(role)) {
        const name = el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby") && document.getElementById(el.getAttribute("aria-labelledby"))?.textContent.trim()) || "";
        if (role === "region" && !name) { children(el, lm); return; }   // 無名稱的 region 不是地標
        const id = ++lmCounter;
        push({ ...base, kind: "landmark", role, name, roledesc: el.getAttribute("aria-roledescription") || "", lm: id });
        children(el, { id });
        return;
      }
      if (role === "dialog" || role === "alertdialog") {
        const name = el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby") && document.getElementById(el.getAttribute("aria-labelledby"))?.textContent.trim()) || "";
        push({ ...base, kind: "dialog", name, flag: name ? "" : "unnamed" });
        children(el, lm);
        return;
      }
      if (role === "group" && el.getAttribute("aria-roledescription")) {
        push({ ...base, kind: "group", name: el.getAttribute("aria-label") || "", roledesc: el.getAttribute("aria-roledescription") });
        children(el, lm);
        return;
      }
      if (role === "list") {
        const n = el.querySelectorAll(":scope > li").length;
        if (n >= 2) push({ ...base, kind: "list", n });
        children(el, lm);
        return;
      }
      if (role === "table") {
        const name = el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby") && document.getElementById(el.getAttribute("aria-labelledby"))?.textContent.trim()) || el.caption?.textContent.trim() || "";
        const rows = el.rows?.length || 0, cols = el.rows?.[0]?.cells?.length || 0;
        const hasHead = !!el.querySelector("th,[role=columnheader]");
        push({ ...base, kind: "table", name, rows, cols, flag: hasHead ? "" : "nohead" });
        children(el, lm);
        return;
      }
      children(el, lm);
    }

    function children(el, lm) {
      let buf = "";
      const flush = (src) => { const t = buf.replace(/\s+/g, " ").trim(); if (t) push({ el: src || el, lm: lm.id, lang: langOf(src || el), kind: "text", name: t }); buf = ""; };
      for (const n of el.childNodes) {
        if (items.length >= 3000) break;
        if (n.nodeType === 3) { buf += n.textContent; continue; }
        if (n.nodeType !== 1 || hiddenEl(n, csCache)) continue;
        const role = roleOf(n);
        const structural = role || (n.childElementCount > 0 && n.querySelector(STRUCT));
        if (!structural) {
          const cs = csCache.get(n) || getComputedStyle(n);
          const inline = /^inline/.test(cs.display);
          if (inline) { buf += " " + contentName(n) + " "; continue; }
          flush(); buf = contentName(n); flush(n); continue;
        }
        flush();
        walk(n, lm);
      }
      flush();
    }
    walk(document.body, { id: 0 });
    return items;
  }

  /* ─────────── 朗讀稿 ─────────── */
  function segsOf(it) {
    const pg = pageTag(), nm = it.lang || pg;
    const S = (t, lang) => ({ t, lang: lang || pg });
    const st = (it.state || []).join("，");
    switch (it.kind) {
      case "heading": return [S(T(`標題 ${it.level}`, `heading level ${it.level}`)), ...(it.name ? [S(it.name, nm)] : [S(T("（沒有名稱）", "(no name)"))])];
      case "link": return [S(T("連結", "link")), ...(it.name ? [S(it.name, nm)] : [S(it.extra, "en-US")]), ...(st ? [S(st)] : [])];
      case "button": return [S(T("按鈕", "button")), ...(it.name ? [S(it.name, nm)] : []), ...(st ? [S(st)] : [])];
      case "form": {
        const roleZh = { combobox: T("下拉選單", "combo box"), checkbox: T("核取方塊", "check box"), radio: T("選項按鈕", "radio button"), textbox: T("編輯", "edit"), searchbox: T("搜尋欄位", "search box") }[it.role] || T("編輯", "edit");
        return [S(roleZh), ...(it.name ? [S(it.name, nm)] : [S(T("（沒有名稱）", "(no name)"))]), ...(it.value ? [S(it.value, nm)] : []), ...(it.required ? [S(T("必填", "required"))] : [])];
      }
      case "image": return [S(T("圖片", "graphic")), ...(it.name ? [S(it.name, nm)] : [S(it.extra || T("沒有替代文字", "no alt text"), "en-US")])];
      case "frame": return [S(T("框架", "frame")), ...(it.name ? [S(it.name, nm)] : [S(T("（沒有標題）", "(no title)"))])];
      case "landmark": {
        const nameZh = (LM_ZH[it.role] || it.role);
        const rd = it.roledesc ? [S(it.roledesc, nm)] : [];
        return [S(T(`${nameZh}地標`, `${LM_EN[it.role] || it.role} landmark`)), ...(it.name ? [S(it.name, nm)] : []), ...rd];
      }
      case "dialog": return [S(T("對話方塊", "dialog")), ...(it.name ? [S(it.name, nm)] : [S(T("（沒有名稱）", "(no name)"))])];
      case "group": return [S(it.roledesc, nm), ...(it.name ? [S(it.name, nm)] : [])];
      case "list": return [S(T(`清單，${it.n} 項`, `list with ${it.n} items`))];
      case "table": return [S(T("表格", "table")), ...(it.name ? [S(it.name, nm)] : []), S(T(`${it.rows} 列 ${it.cols} 欄`, `${it.rows} rows ${it.cols} columns`)), ...(it.flag === "nohead" ? [S(T("（沒有欄位標題）", "(no column headers)"))] : [])];
      default: return [S(it.name, nm)];
    }
  }
  // 給語音／螢幕閱讀器播報用：不含 [en] 之類的視覺標記
  const textOf = (it) => segsOf(it).map((s) => s.t).filter(Boolean).join("，");
  const lineOf = (it) => segsOf(it).map((s) => s.t + (s.lang !== pageTag() && s.lang !== "en-US" || (s.lang === "en-US" && pageTag() !== "en-US") ? ` [${s.lang.split("-")[0]}]` : "")).join("，");

  /* ─────────── 語音 ─────────── */
  let voices = [];
  const loadVoices = () => { voices = syn ? syn.getVoices() : []; };
  if (syn) { loadVoices(); syn.addEventListener?.("voiceschanged", loadVoices); }
  function voiceFor(lang) {
    if (!voices.length) return null;
    const norm = (s) => s.replace("_", "-").toLowerCase();
    const pick = (arr) => arr.find((v) => v.localService) || arr[0];
    const exact = voices.filter((v) => norm(v.lang) === norm(lang));
    if (exact.length) return pick(exact);
    const same = voices.filter((v) => norm(v.lang).startsWith(norm(lang).split("-")[0]));
    return same.length ? pick(same) : null;
  }

  let items = [], idx = 0, mode = "all", playing = false, rate = 1, muted = false, active = false;
  let speakId = 0, fallbackTimer = null;
  let ui = null;

  function speakSegs(segs, done) {
    const myId = ++speakId;
    clearTimeout(fallbackTimer);
    if (syn) syn.cancel();
    const chunks = [];
    segs.forEach((s) => (s.t.match(/[^。！？.!?；;，,]{1,110}[。！？.!?；;，,]?/g) || [s.t]).forEach((t) => t.trim() && chunks.push({ t: t.trim(), lang: s.lang })));
    const total = chunks.reduce((a, c) => a + c.t.length, 0);
    if (!chunks.length) { done && done(); return; }
    if (muted || !syn) { fallbackTimer = setTimeout(() => { if (myId === speakId) done && done(); }, Math.max(350, (total * 130) / rate)); return; }
    let k = 0;
    const next = () => {
      if (myId !== speakId) return;
      if (k >= chunks.length) { done && done(); return; }
      const c = chunks[k++];
      const u = new SpeechSynthesisUtterance(c.t);
      u.lang = c.lang; const v = voiceFor(c.lang); if (v) u.voice = v;
      u.rate = rate; u.onend = next; u.onerror = next;
      syn.speak(u);
    };
    next();
  }
  const stopSpeech = () => { speakId++; clearTimeout(fallbackTimer); if (syn) syn.cancel(); };

  /* ─────────── 導覽 ─────────── */
  const KIND = { heading: "heading", landmark: "landmark", link: "link", button: "button", form: "form", image: "image" };
  function highlight() {
    $$(".a11y-sr-current").forEach((e) => e.classList.remove("a11y-sr-current"));
    const it = items[idx]; if (!it) return;
    it.el.classList.add("a11y-sr-current");
    it.el.scrollIntoView({ block: "center", behavior: "auto" });
    // v0.9：高對比粗框＋周圍變暗，框旁顯示正在唸的文字與操作方式
    if (H.guide && it.el !== document.body) H.guide.spotlight(it.el, textOf(it), { sub: interactive(it) ? H.guide.howText(it.el) : "", scroll: false });
  }
  /* ─────────── v0.9：位置與操作提示 ─────────── */
  const interactive = (it) => /^(link|button|form|frame)$/.test(it.kind);
  const detail = () => { const d = H.getState().srDetail; return d == null ? 1 : d; };   // 0 簡潔／1 標準／2 詳細
  function hintSegs(it, force) {
    const G = H.guide; if (!G || !it) return [];
    const d = force ? 2 : detail();
    const out = [];
    if (d >= 1 && interactive(it)) { const h = G.howText(it.el); if (h) out.push(h); }
    if (d >= 2) { const w = G.whereText(it.el, 2); if (w) out.push(w); }
    return out.map((t) => ({ t, lang: pageTag() }));
  }
  // W：這是哪裡（不論詳細程度，一律完整說明）
  function whereAmI() {
    const it = items[idx]; if (!it || !H.guide) return;
    playing = false;
    const segs = [...segsOf(it), ...hintSegs(it, true)];
    if (ui) ui.cap.textContent = segs.map((s) => s.t).join("。");
    speakSegs(segs);
  }
  // Enter：在網頁上真的按下目前項目，唸出結果，並重新整理朗讀項目（停在同一個元素）
  function pressCurrent() {
    const it = items[idx]; if (!it || !H.guide) return;
    if (!interactive(it)) { speakSegs([{ t: T("這個項目不能操作。用 K、B、F 可以跳到連結、按鈕、表單欄位", "This item can't be activated."), lang: pageTag() }]); return; }
    playing = false;
    const el = it.el;
    speakSegs([{ t: T(`按下${H.guide.brief(el)}`, "Activating"), lang: pageTag() }]);
    const done = H.guide.activate(el);
    if (ui) ui.bar.focus();
    done.then((res) => {
      if (!active) return;
      items = buildItems();
      const j = items.findIndex((x) => x.el === el);
      if (j >= 0) idx = j;
      highlight(); render();
      if (ui) ui.cap.textContent = res;
      speakSegs([{ t: res, lang: pageTag() }]);
    });
  }
  // Shift+Enter：把真正的鍵盤焦點移到這裡並關閉模擬器，交給使用者自己的螢幕閱讀器或鍵盤繼續操作
  function handOver() {
    const it = items[idx]; if (!it || !H.guide) return;
    const el = it.el;
    stop(true);
    H.guide.focusEl(el);
    H.guide.spotlight(el, T(`鍵盤焦點在這裡：${H.guide.brief(el)}`, "Keyboard focus is here"), { sub: H.guide.howText(el), ms: 4000 });
    speakSegs([{ t: T(`模擬器已關閉，鍵盤焦點已移到${H.guide.brief(el)}。${H.guide.howText(el)}`, "Simulator closed; focus moved."), lang: pageTag() }]);
  }
  function render() {
    if (!ui) return;
    const it = items[idx];
    ui.cap.textContent = it ? lineOf(it) : T("（沒有可朗讀的內容）", "(nothing to read)");
    ui.detail.value = String(detail());
    ui.cap.classList.toggle("bad", !!it?.flag && it.flag === "unnamed");
    ui.count.textContent = items.length ? `${idx + 1} / ${items.length}` : "0 / 0";
    ui.play.textContent = playing ? T("⏸ 暫停", "⏸ Pause") : T("▶ 連續朗讀", "▶ Read all");
    ui.rate.value = String(rate); ui.rateOut.textContent = `${rate}×`;
    ui.mode.value = mode;
  }
  function speakCurrent() {
    const it = items[idx]; if (!it) return;
    render();
    // 逐項移動時才加上操作／位置提示；連續朗讀時保持簡潔（同真實報讀器）
    const extra = playing ? [] : hintSegs(it);
    if (ui && extra.length) ui.cap.textContent = lineOf(it) + "。" + extra.map((s) => s.t).join("。");
    speakSegs([...segsOf(it), ...extra], () => { if (playing && idx < items.length - 1) { idx++; highlight(); speakCurrent(); } else if (playing) { playing = false; render(); } });
  }
  function go(i, auto) {
    if (!items.length) return;
    idx = Math.max(0, Math.min(items.length - 1, i));
    highlight(); speakCurrent();
    if (!auto) { /* 手動跳轉不改變 playing */ }
  }
  function jump(kind, dir) {
    for (let i = idx + dir; i >= 0 && i < items.length; i += dir) if (items[i].kind === kind) { playing = false; go(i); return true; }
    speakSegs([{ t: T(`沒有${dir > 0 ? "下一個" : "上一個"}${({ heading: "標題", landmark: "地標", link: "連結", button: "按鈕", form: "表單欄位", image: "圖片" })[kind]}`, `no ${dir > 0 ? "next" : "previous"} ${kind}`), lang: pageTag() }]);
    return false;
  }
  function step(dir) {
    if (mode !== "all") { jump(KIND[mode.replace(/s$/, "")] || mode, dir); return; }
    go(idx + dir);
  }
  function skipSection() {
    const cur = items[idx]; if (!cur) return;
    for (let i = idx + 1; i < items.length; i++) if (items[i].lm !== cur.lm) { playing = false; go(i); return; }
  }
  function toMain() {
    const i = items.findIndex((x) => x.kind === "landmark" && x.role === "main");
    if (i >= 0) { go(i); return; }
    speakSegs([{ t: T("找不到主要內容地標，報讀器使用者無法一鍵跳到內容", "no main landmark found"), lang: pageTag() }]);
    if (ui) ui.cap.textContent = T("⚠ 找不到主要內容地標（沒有 main）", "⚠ No main landmark");
  }
  function setRate(r) {
    rate = Math.max(0.5, Math.min(3, Math.round(r * 4) / 4));
    H.setState({ rate });
    if (active && (playing || (syn && syn.speaking))) speakCurrent(); else render();
  }
  function togglePlay() {
    playing = !playing;
    if (playing) speakCurrent(); else { stopSpeech(); render(); }
  }

  /* ─────────── UI（迷你控制列，放在 Shadow DOM 內） ─────────── */
  const CSS = `
.simbar{position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:2147483647;width:min(820px,calc(100vw - 24px));background:#111;color:#fff;border:3px solid #fff;border-radius:14px;padding:12px;font:16px/1.5 system-ui,"Noto Sans TC",sans-serif;box-shadow:0 6px 30px rgba(0,0,0,.6)}
.simbar[hidden]{display:none}
.simbar button,.simbar select{font:inherit;color:#111;background:#fff;border:2px solid #fff;border-radius:8px;padding:6px 10px;cursor:pointer}
.simbar button:hover{background:#dbe7ff}
.simbar :focus-visible{outline:4px solid #ffbf00;box-shadow:0 0 0 7px #000}
.simbar .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0}
.simbar .cap{min-height:52px;padding:8px 10px;background:#000;border:2px solid #888;border-radius:8px;font-size:20px}
.simbar .cap.bad{border-color:#ff6b6b;color:#ffb3b3}
.simbar .help{font-size:13px;color:#ccc}
.simbar label{display:flex;align-items:center;gap:6px}
.simbar input[type=range]{width:160px}
.simbar b.rate{min-width:3em;text-align:center}
`;
  function mountUI() {
    if (ui) return;
    const root = H.root;
    const style = document.createElement("style"); style.textContent = CSS; root.appendChild(style);
    const mk = (tag, props = {}, ...kids) => { const n = document.createElement(tag); Object.entries(props).forEach(([k, v]) => (k.startsWith("on") ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v))); kids.flat().forEach((k) => n.append(k)); return n; };
    const bar = mk("div", { class: "simbar", tabindex: "0", role: "group", "aria-label": L("報讀模擬器", "Screen reader simulator"), hidden: "" });
    const play = mk("button", { type: "button", onclick: togglePlay });
    const prev = mk("button", { type: "button", onclick: () => step(-1) }, L("⏮ 上一項", "⏮ Prev"));
    const next = mk("button", { type: "button", onclick: () => step(1) }, L("下一項 ⏭", "Next ⏭"));
    const skip = mk("button", { type: "button", onclick: skipSection }, L("⏩ 跳過這個區塊", "⏩ Skip section"));
    const main = mk("button", { type: "button", onclick: toMain }, L("跳到主要內容", "To main"));
    const mode_ = mk("select", { "aria-label": L("快速導覽類型", "Quick navigation type"), onchange: (e) => { mode = e.target.value; render(); } },
      [["all", L("全部（逐項）", "All items")], ["heading", L("只跳標題", "Headings")], ["landmark", L("只跳地標", "Landmarks")], ["link", L("只跳連結", "Links")], ["button", L("只跳按鈕", "Buttons")], ["form", L("只跳表單欄位", "Form fields")], ["image", L("只跳圖片", "Images")]]
        .map(([v, t]) => { const o = mk("option", { value: v }, t); return o; }));
    const rateIn = mk("input", { type: "range", min: "0.5", max: "3", step: "0.25", value: "1", "aria-label": L("朗讀速度", "Speech rate"), oninput: (e) => setRate(Number(e.target.value)) });
    const rateOut = mk("b", { class: "rate", "aria-hidden": "true" }, "1×");
    const quick = [1, 1.5, 2, 3].map((r) => mk("button", { type: "button", onclick: () => setRate(r), "aria-label": L(`速度 ${r} 倍`, `${r}x speed`) }, `${r}×`));
    const muteBox = mk("input", { type: "checkbox", onchange: (e) => { muted = e.target.checked; } });
    const cap = mk("div", { class: "cap", "aria-live": "off" });
    const count = mk("span", {}, "0 / 0");
    const close = mk("button", { type: "button", onclick: () => stop() }, L("結束", "Close"));
    const whereB = mk("button", { type: "button", onclick: whereAmI }, L("📍 這是哪裡（W）", "📍 Where (W)"));
    const pressB = mk("button", { type: "button", onclick: pressCurrent }, L("👆 按下它（Enter）", "👆 Activate (Enter)"));
    const handB = mk("button", { type: "button", onclick: handOver }, L("⌨ 把焦點移到這裡（Shift+Enter）", "⌨ Focus here (Shift+Enter)"));
    const detailSel = mk("select", { "aria-label": L("提示詳細程度", "Hint detail"), onchange: (e) => { H.setState({ srDetail: Number(e.target.value) }); speakCurrent(); } },
      [["0", L("簡潔（只唸名稱）", "Brief")], ["1", L("標準（加操作方式）", "Standard (+how)")], ["2", L("詳細（再加位置）", "Detailed (+where)")]].map(([v, t]) => mk("option", { value: v }, t)));
    const help = mk("div", { class: "help" }, L(
      "鍵盤（焦點在此控制列時）：Space 連續朗讀／暫停　←→ 上一項／下一項　H 標題　D 地標　K 連結　B 按鈕　F 欄位　G 圖片　M 主要內容　S 跳過區塊　＋／－ 調速　W 這是哪裡　Enter 按下目前項目並唸出結果　Shift+Enter 把鍵盤焦點移到這裡　Esc 結束　（Shift＋字母＝往前）",
      "Keys (bar focused): Space play/pause, ←→ prev/next, H D K B F G M S jump, +/- rate, W where, Enter activate, Shift+Enter focus here, Esc close (Shift = backward)"));
    bar.append(
      mk("div", { class: "row" }, play, prev, next, skip, main, count, close),
      mk("div", { class: "row" }, whereB, pressB, handB, mk("label", {}, L("提示：", "Hints:"), detailSel)),
      mk("div", { class: "row" }, mk("label", {}, L("導覽：", "Navigate:"), mode_), mk("label", {}, L("速度：", "Rate:"), rateIn, rateOut), ...quick, mk("label", {}, muteBox, L("靜音（只看字幕）", "Mute"))),
      cap, help);
    bar.addEventListener("keydown", (e) => {
      if (e.target.matches("select,input[type=range]") && !["Escape", " "].includes(e.key) && !/^[a-z]$/i.test(e.key)) return;
      if (e.target.matches("button") && (e.key === " " || e.key === "Enter")) return;      // 讓按鈕自己處理
      const back = e.shiftKey ? -1 : 1;
      const k = e.key.toLowerCase();
      const map = { h: "heading", d: "landmark", k: "link", b: "button", f: "form", g: "image" };
      if (e.key === " ") { e.preventDefault(); togglePlay(); }
      else if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); step(1); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); step(-1); }
      else if (map[k]) { e.preventDefault(); jump(map[k], back); }
      else if (k === "m") toMain();
      else if (k === "s") skipSection();
      else if (e.key === "+" || e.key === "=") setRate(rate + 0.25);
      else if (e.key === "-") setRate(rate - 0.25);
      else if (e.key === "Home") go(0);
      else if (e.key === "End") go(items.length - 1);
      else if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); handOver(); }
      else if (e.key === "Enter") { e.preventDefault(); pressCurrent(); }
      else if (k === "w") { e.preventDefault(); whereAmI(); }
      else if (e.key === "Escape") stop();
    });
    root.appendChild(bar);
    ui = { bar, play, cap, count, rate: rateIn, rateOut, mode: mode_, detail: detailSel };
  }

  function start() {
    mountUI();
    active = true; playing = false; mode = "all";
    rate = H.getState().rate || 1;
    items = buildItems(); idx = 0;
    ui.bar.hidden = false;
    highlight(); render();
    ui.bar.focus();
    if (!items.length) return;
    speakSegs([{ t: T(`報讀模擬器開始，共 ${items.length} 個項目。按空白鍵連續朗讀，方向鍵逐項移動，H 跳標題，D 跳地標，W 說明位置，Enter 按下目前項目。`, `Simulator started, ${items.length} items.`), lang: pageTag() }]);
  }
  function stop(keepSpeech) {
    active = false; playing = false; if (!keepSpeech) stopSpeech();
    H.guide?.clearSpot();
    $$(".a11y-sr-current").forEach((e) => e.classList.remove("a11y-sr-current"));
    if (ui) ui.bar.hidden = true;
    if (!keepSpeech) H.afterSimClose && H.afterSimClose();
  }

  /* ─────────── 修復前後對照 ─────────── */
  function summarize(list) {
    const c = (k) => list.filter((x) => x.kind === k).length;
    return { total: list.length, unnamed: list.filter((x) => x.flag === "unnamed").length, landmarks: c("landmark"), headings: c("heading"), links: c("link"), buttons: c("button"),
      mainLm: list.some((x) => x.kind === "landmark" && x.role === "main"), foreign: list.filter((x) => x.lang && x.lang.split("-")[0] !== pageTag().split("-")[0]).length };
  }
  function compare() {
    const after = buildItems();
    const before = H.withoutFixes(() => buildItems());
    // 重新修復後，元素不變，所以可用元素當鍵對照
    const key = (it) => it.kind + "|" + (it.kind === "text" ? it.name : "") ;
    const bMap = new Map(); before.forEach((it) => { const a = bMap.get(it.el) || []; a.push(it); bMap.set(it.el, a); });
    const aMap = new Map(); after.forEach((it) => { const a = aMap.get(it.el) || []; a.push(it); aMap.set(it.el, a); });
    const changes = [];
    after.forEach((it) => {
      const b = (bMap.get(it.el) || []).find((x) => x.kind === it.kind) || (bMap.get(it.el) || [])[0];
      if (!b) { if (it.kind !== "text") changes.push({ type: "new", after: lineOf(it), el: it.el }); return; }
      const bl = lineOf(b), al = lineOf(it);
      if (bl !== al) changes.push({ type: "changed", before: bl, after: al, el: it.el });
    });
    before.forEach((it) => { if (!aMap.has(it.el) && it.kind !== "text") changes.push({ type: "removed", before: lineOf(it), el: it.el }); });
    return { before: summarize(before), after: summarize(after), changes };
  }

  return { start, stop, compare, isActive: () => active, buildItems, lineOf, textOf, roleOf, whereAmI, pressCurrent, setRate, _debug: () => ({ items, idx, playing, rate }) };
};
