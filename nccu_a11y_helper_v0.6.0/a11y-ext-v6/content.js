(() => {
  if (window.__a11yHelperV4) return;
  window.__a11yHelperV4 = true;

  const NAMER = window.__A11Y_NAMER;
  const PROFILES = window.__A11Y_PROFILES || [];
  const profile = PROFILES.find((p) => p.match.test(location.hostname)) || null;

  /* ═════════════════════════ 1. 狀態與一鍵模式 ═════════════════════════ */
  const KEY = "a11y:" + location.hostname;
  // Keep the user's enabled features when a link opens another site.  The
  // hostname key remains for backwards compatibility and per-site overrides.
  const GLOBAL_KEY = "a11y:global";
  const DEFAULTS = {
    text: 0,            // 0..4 文字放大（約 115%／135%／160%／200%）
    spacing: 0,         // 0..2 行距、字距（WCAG 1.4.12）
    theme: "none",      // none | hc | dark | yellow
    bigTargets: false,
    underline: false,
    noMotion: false,
    focus: true,
    narrow: false,
    reflow: false,      // 流動排版：放大後不需左右捲動（WCAG 1.4.10）
    readingGuide: "none", // 滑鼠閱讀導引：none | line（單行文字螢光筆）| ruler（整條閱讀尺）
    fixes: false,       // 報讀修復（改 DOM 屬性，可完整還原）
    ai: false,          // AI 推測圖示按鈕名稱（Gemini Nano，本機）
    aiLevel: 3,         // AI 線索：1 = 結構；2 = 結構 + 文字；3 = 結構 + 文字 + 截圖；4 = 僅截圖
    rate: 1,            // 報讀模擬器語速（0.5–3 倍）
    srDetail: 1,        // v0.9 逐項移動時的提示：0 簡潔／1 加操作方式／2 再加位置
    capSize: 17         // v0.9 字幕與框旁文字字級（px，13–32）
  };
  const PRESETS = {
    screenreader: { ...DEFAULTS, underline: true, focus: true, fixes: true },
    elder:        { ...DEFAULTS, text: 2, spacing: 1, theme: "hc", underline: true, reflow: true, fixes: true },
    reading:      { ...DEFAULTS, text: 1, spacing: 2, narrow: true, underline: true, readingGuide: "line" },
    motor:        { ...DEFAULTS, text: 1, bigTargets: true, focus: true, fixes: true },
    reset:        { ...DEFAULTS, focus: false }
  };
  const PRESET_LABEL = {
    screenreader: "螢幕閱讀器修復",
    elder: "長者／低視力（大字高對比）",
    reading: "閱讀友善（寬行距・窄行寬）",
    motor: "手部與鍵盤操作（大按鈕）",
    reset: "還原全部（恢復網站原樣）"
  };
  let state = { ...DEFAULTS };
  // v0.8 報讀對照：暫時把頁面切成「原生」或「插件修復後」，不寫入設定（null = 依使用者設定）
  let viewOverride = null;
  const fixesOn = () => (viewOverride ? viewOverride === "plugin" : state.fixes);
  const save = () => { try { chrome.storage.local.set({ [KEY]: state, [GLOBAL_KEY]: state }); } catch (e) {} };

  /* ═════════════════════════ 2. 變更日誌（可還原） ═════════════════════════
   * 所有對網頁的修改都經過 jset / jlisten / jadd 記錄。
   * 還原時只撤除「仍是我們設定的值」，網站之後自己更新的內容不會被覆蓋。 */
  let journal = [];
  let jIndex = new WeakMap();
  let listeners = [];
  let added = [];
  let observers = [];
  let ignored = new WeakSet();        // 使用者按「取消」的元素：本次頁面不再修
  let emu = new WeakSet();            // 已模擬按鈕鍵盤行為
  let tracked = new WeakSet();        // 已追蹤展開狀態的子選單
  const unresolved = {};              // 無法安全判斷、需人工處理

  function jset(el, name, val, tag, meta) {
    if (!el || ignored.has(el)) return false;
    let m = jIndex.get(el);
    if (!m) { m = {}; jIndex.set(el, m); }
    const cur = el.getAttribute(name);
    if (m[name]) {
      if (cur === val) return false;
      m[name].val = val; el.setAttribute(name, val); return true;
    }
    if (cur === val) return false;
    const e = { el, name, had: el.hasAttribute(name), orig: cur, val, tag, meta: meta || {} };
    m[name] = e; journal.push(e); el.setAttribute(name, val);
    return true;
  }
  function jlisten(el, type, fn) { el.addEventListener(type, fn); listeners.push([el, type, fn]); }
  function jadd(node, parent, ref, tag) { parent.insertBefore(node, ref); added.push({ node, tag }); }
  function restoreAttr(e) {
    if (e.el.getAttribute(e.name) === e.val) { if (e.had) e.el.setAttribute(e.name, e.orig); else e.el.removeAttribute(e.name); }
    const m = jIndex.get(e.el); if (m) delete m[e.name];
  }
  function revertEntry(e) {
    restoreAttr(e);
    const idx = journal.indexOf(e);
    if (idx >= 0) journal.splice(idx, 1);
  }
  function undoAll() {
    for (let i = journal.length - 1; i >= 0; i--) restoreAttr(journal[i]);
    listeners.forEach(([el, t, f]) => el.removeEventListener(t, f));
    added.forEach(({ node }) => node.remove());
    observers.forEach((o) => o.disconnect());
    journal = []; jIndex = new WeakMap(); listeners = []; added = []; observers = [];
    emu = new WeakSet(); tracked = new WeakSet();
    Object.keys(unresolved).forEach((k) => delete unresolved[k]);
  }
  function summary() {
    const map = {};
    journal.forEach((e) => { (map[e.tag] ||= new Set()).add(e.el); });
    added.forEach((a) => { (map[a.tag] ||= new Set()).add(a.node); });
    return Object.entries(map).map(([k, s]) => [k, s.size]).sort((a, b) => b[1] - a[1]);
  }
  const unresolve = (k, el) => { (unresolved[k] ||= new Set()).add(el); };

  /* ═════════════════════════ 3. 外觀樣式（CSS） ═════════════════════════
   * 主題修改必須同時守住以下條件（不可改壞既有頁面）：
   * 1. 浮動透明頁首（如政大首頁）須整條套用實色底，不可「左邊透明、右邊白塊」。
   * 2. Banner 大小標題／副標文字皆須襯主題底色（.a11y-media-pill），透明遮罩保持透明。
   * 3. 透明白字 Logo（<img> / background-image / CSS SVG，如資科系／政大）依主題轉色，
   *    但彩色校徽與頭像（如 Moodle）不得變成純黑方塊。
   * 4. &nbsp; 空白遮罩（如 Moodle accordionLabel）保持透明，不蓋住下方標題；不亂加框線。
   * 5. 行距／縮窄行寬不可套用在垂直排版（writing-mode: vertical-*）、橫向 flex/grid
   *    或定高裁切摺疊區（如政大首頁校園公告），且縮窄行寬只縮小超寬段落、絕不撐寬原本較窄的區塊。 */
  const themeCss = (cls, bg, fg, link, border, mutedBorder, isDark) => {
    const P = `html.${cls}:not(#a11y-x1):not(#a11y-x2)`;
    const logoFilter = isDark ? "brightness(0) invert(1)" : "brightness(0)";
    return `
${P}, ${P} body{background-color:${bg}!important;background-image:none!important;color:${fg}!important}
${P} body *:not(:where(img,video,canvas,iframe,picture)){
  color:${fg}!important;${isDark ? `border-color:${mutedBorder}!important;` : ""}text-shadow:none!important}
${P} body *:not(:where(:empty,svg,svg *,img,video,canvas,iframe,picture,[style*="background-image"],[style*="background:url"],[style*="background: url"],[class*=overlay],[class*=mask],[class*=caption],[class*=carousel] :is(div,section,figure,a),[class*=slider] :is(div,section,figure,a),[class*=banner] :is(div,section,figure,a),[class*=slick] :is(div,section,figure,a),[class*=swiper] :is(div,section,figure,a),[class*=owl] :is(div,section,figure,a))){
  background-color:${bg}!important;box-shadow:none!important}
${P} body :where([class*=overlay],[class*=mask],[class*=caption],[class*=carousel] :is(div,a),[class*=slider] :is(div,a),[class*=banner] :is(div,a),[class*=slick] :is(div,a),[class*=swiper] :is(div,a),[class*=owl] :is(div,a)){
  background-color:transparent!important;box-shadow:none!important}
${P} body :where([style*="background-image"],[style*="background:url"],[style*="background: url"],[class*=carousel],[class*=slider],[class*=banner],[class*=slick],[class*=swiper],[class*=owl],[class*=hero]) :is(h1,h2,h3,h4,h5,h6,p,span,small,strong,em,b,i,figcaption,blockquote,li,label,button,a:not(:empty):not(:has(div,section,article,figure,img,video,picture,ul,ol,table)),div:not(:empty):not(:has(div,section,article,figure,img,video,picture,ul,ol,table))){
  background-color:${bg}!important}
${P} body a, ${P} body a *:not(svg):not(svg *){color:${link}!important}
${P} body :is(input:not([type=hidden]),select,textarea){
  background-color:${bg}!important;color:${fg}!important;border-color:${border}!important;box-shadow:inset 0 0 0 1px ${border}!important}
${P} body :is(button,.btn):not(:where(header *,nav *,.header *,#header *,.navbar *,#navbar *,[role=banner] *,[role=navigation] *)){
  background-color:${bg}!important;color:${fg}!important}
${P} body [role=button]:not(:where(a,header *,nav *,.header *,#header *,.navbar *,#navbar *,[role=banner] *,[role=navigation] *)){
  background-color:${bg}!important;color:${fg}!important}
${P} body :is(header,nav,.header,#header,.navbar,#navbar,.menu,#menu,.nav,#nav,[role=banner],[role=navigation]){background-color:${bg}!important;background-image:none!important}
${P} body :is(header,nav,.header,#header,.navbar,#navbar,.menu,#menu,.nav,#nav,[role=banner],[role=navigation]) :is(li,a):not(.btn):not(.a11y-keep-clear){background-color:transparent!important}
${P} body :is(header,nav,.header,#header,.navbar,#navbar,.menu,#menu,.nav,#nav,[role=banner],[role=navigation]) a[role=button]:not(.btn){color:${link}!important}
${P} body :is(header,nav,a,button,[role=button]) :is(svg,svg *) :is([fill="#fff" i],[fill="#ffffff" i],[fill="white" i],[fill="rgb(255, 255, 255)"]),
${P} body :is(header,nav,a,button,[role=button]) svg:is([fill="#fff" i],[fill="#ffffff" i],[fill="white" i]){fill:${fg}!important}
${P} body :is(header,nav,a,button,[role=button]) :is(svg,svg *) :is([stroke="#fff" i],[stroke="#ffffff" i],[stroke="white" i],[stroke="rgb(255, 255, 255)"]),
${P} body :is(header,nav,a,button,[role=button]) svg:is([stroke="#fff" i],[stroke="#ffffff" i],[stroke="white" i]){stroke:${fg}!important}
${P} body :where(dialog,[role=dialog],.modal,[role=menu],[role=listbox],.dropdown-menu){
  background-color:${bg}!important;box-shadow:0 0 0 1px ${border}!important}
${P} body :where([aria-selected="true"],[aria-pressed="true"],[aria-current="true"],[aria-current="page"]){
  font-weight:700!important;text-decoration:underline!important}
${P} body [role=tab][aria-selected="true"]{border-bottom:3px solid ${link}!important}
${P} body input[type=checkbox], ${P} body input[type=radio]{accent-color:${link}}
${P} body .a11y-logo-invert{filter:${logoFilter}!important}
${P} body .a11y-svg-fill{fill:${fg}!important}
${P} body .a11y-svg-stroke{stroke:${fg}!important}
${P} body .a11y-keep-clear{background-color:transparent!important;box-shadow:none!important}
${P} body .a11y-header-bar{background-color:${bg}!important;background-image:none!important}
${P} body .a11y-media-pill{background-color:${bg}!important;box-shadow:none!important}`;
  };

  const CSS = `
html.a11y-focus :focus-visible{outline:4px solid #ffbf00!important;outline-offset:2px!important;box-shadow:0 0 0 7px #000!important}
html.a11y-reflow, html.a11y-reflow body{min-width:0!important;max-width:100%!important;overflow-x:clip!important}
html.a11y-reflow body :is(p,li,td,th,dd,dt,h1,h2,h3,h4,h5,h6,blockquote,a){overflow-wrap:break-word}
html.a11y-reflow img, html.a11y-reflow video, html.a11y-reflow canvas, html.a11y-reflow iframe, html.a11y-reflow svg{max-width:100%!important;height:auto}
html.a11y-reflow [style*="width"]:not(:where(.slick-slider *,.swiper *,.swiper-container *,.owl-carousel *,.carousel *,.flexslider *,.bx-wrapper *,.splide *,.glide *,[class*=slider] *,[class*=carousel] *,[class*=banner] [style*="width"],.slick-track,.swiper-wrapper,.owl-stage,.carousel-inner,svg,svg *)),
html.a11y-reflow .container, html.a11y-reflow .wrapper, html.a11y-reflow #wrapper, html.a11y-reflow #container, html.a11y-reflow table,
html.a11y-reflow .slick-slider, html.a11y-reflow .swiper, html.a11y-reflow .swiper-container, html.a11y-reflow .owl-carousel, html.a11y-reflow .carousel{
  max-width:100%!important;box-sizing:border-box}
html.a11y-reflow pre{white-space:pre-wrap!important;max-width:100%!important;overflow-x:auto}
${themeCss("a11y-th-hc", "#fff", "#000", "#0000b3", "#000", "#bbb", false)}
${themeCss("a11y-th-dark", "#121212", "#f2f2f2", "#8ab4ff", "#bbb", "#555", true)}
${themeCss("a11y-th-yellow", "#000", "#ffe600", "#00ffff", "#ffe600", "#998800", true)}
html.a11y-underline a{text-decoration:underline!important;text-underline-offset:.2em!important}
html.a11y-bigtargets :is(
  [role=button]:not(:where(nav a,.menu a,#menu a,.nav a,#nav a,[role=navigation] a)):not(:has(p,ul,ol,table,h1,h2,h3,h4,h5,h6)),
  :where(header,.navbar,#header,.header) :is(.nav-link,.popover-region-toggle):not(:has(p,ul,ol,table)),
  a.btn,a[class*=btn-],a[class*=-btn],[role=tab],.nav-tabs a,.nav-pills a,[role=tablist] a,.tabs a,[class*=tab-] a,[class*=-tab] a
):not(:where([hidden],[aria-hidden="true"],.hidden,.sr-only,.visually-hidden,.navbar-toggler,[class*="d-none"],[class*="d-sm-none"],[class*="d-md-none"],[class*="d-lg-none"],[class*="d-xl-none"],[class*="d-xxl-none"],[class*=":hidden"],.slick-dots *,.swiper-pagination *,.carousel-indicators *,[class*=dots] *,[class*=pagination] *,[class*=indicator] *,[class*=dot])){
  display:inline-flex!important;align-items:center!important;justify-content:center!important}
html.a11y-bigtargets :is(button,[role=button],[role=tab],.btn,a[class*=btn-],a[class*=-btn],.nav-tabs a,.nav-pills a,[role=tablist] a,.tabs a,[class*=tab-] a,[class*=-tab] a):not(:where(.slick-dots *,.swiper-pagination *,.carousel-indicators *,[class*=dots] *,[class*=pagination] *,[class*=indicator] *,[class*=dot],[style*="font-size:0"],[style*="font-size: 0"])){
  min-height:48px!important;min-width:48px!important}
html.a11y-bigtargets input:not(:where([type=checkbox],[type=radio],[type=hidden],[type=range])),
html.a11y-bigtargets select{min-height:48px!important}
html.a11y-bigtargets :is(header,nav,.header,#header,.navbar,#navbar,.menu,#menu,.nav,#nav,[role=banner],[role=navigation]) :is(button,[role=button],.btn,input:not(:where([type=checkbox],[type=radio],[type=hidden],[type=range])),select):not(:where(.slick-dots *,.swiper-pagination *,.carousel-indicators *,[class*=dots] *,[class*=pagination] *,[class*=indicator] *,[class*=dot])){
  min-height:44px!important;min-width:44px!important}
html.a11y-bigtargets :is(header,nav,.header,#header,.navbar,#navbar,.menu,#menu,.nav,#nav,[role=banner],[role=navigation]) input:not(:where([type=checkbox],[type=radio],[type=hidden],[type=range])),
html.a11y-bigtargets :is(header,nav,.header,#header,.navbar,#navbar,.menu,#menu,.nav,#nav,[role=banner],[role=navigation]) select{min-width:0!important}
html.a11y-bigtargets :where(nav,.menu,#menu,.nav,#nav,[role=navigation]) a, html.a11y-bigtargets .nav-link, html.a11y-bigtargets .dropdown-item{
  min-height:44px!important}
html.a11y-bigtargets input[type=checkbox], html.a11y-bigtargets input[type=radio]{min-width:26px!important;min-height:26px!important}
html.a11y-nomotion *, html.a11y-nomotion *::before, html.a11y-nomotion *::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;transition-delay:0ms!important;scroll-behavior:auto!important}
.a11y-flag{outline:3px dashed #d00!important;outline-offset:2px!important}
.a11y-sr-current{outline:4px solid #c2185b!important;outline-offset:3px!important;background-color:rgba(194,24,91,.14)!important}
#a11y-skip-link{position:fixed;top:-120px;left:8px;z-index:2147483646;padding:14px 18px;background:#fff;color:#000;
  border:3px solid #003a8c;border-radius:8px;font:18px/1.3 system-ui,sans-serif;text-decoration:underline}
#a11y-skip-link:focus{top:8px}
`;
  const styleEl = document.createElement("style");
  styleEl.id = "a11y-helper-style";
  styleEl.textContent = CSS;
  document.documentElement.appendChild(styleEl);

  /* 等比例文字放大：保留網站原本大標題／內文的大小層次，不會把大字縮成固定 22px */
  const TEXT_SCALES = [1, 1.15, 1.35, 1.6, 2.0];
  const origTextStyle = new WeakMap();
  const scaledTextEls = new Set();
  const hasDirectText = (el) => {
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) return true;
    return false;
  };
  function clearTextScale() {
    scaledTextEls.forEach((el) => {
      const o = origTextStyle.get(el);
      if (!o) return;
      if (o.fsVal) el.style.setProperty("font-size", o.fsVal, o.fsPri);
      else el.style.removeProperty("font-size");
      if (o.lhChanged) {
        if (o.lhVal) el.style.setProperty("line-height", o.lhVal, o.lhPri);
        else el.style.removeProperty("line-height");
      }
    });
    scaledTextEls.clear();
  }
  function applyTextScale(level) {
    clearTextScale();
    const scale = TEXT_SCALES[level] || 1;
    if (scale <= 1 || !document.body) return;
    const candidates = document.body.querySelectorAll("p,li,dd,dt,td,th,blockquote,figcaption,label,legend,summary,h1,h2,h3,h4,h5,h6,a,button,span,div,small,strong,em,b,i,input:not([type=hidden]),select,textarea");
    const updates = [];
    for (const el of candidates) {
      if (el.closest("#a11y-helper-host,#a11y-skip-link,svg")) continue;
      if (!/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !hasDirectText(el)) continue;
      let o = origTextStyle.get(el);
      let cs = null;
      if (!o) {
        cs = getComputedStyle(el);
        const base = parseFloat(cs.fontSize);
        if (!base || base < 1) continue;
        const lh = parseFloat(cs.lineHeight);
        o = {
          base,
          lh: Number.isNaN(lh) ? 0 : lh,
          vertical: /^vertical/i.test(cs.writingMode || ""),
          fsVal: el.style.getPropertyValue("font-size"),
          fsPri: el.style.getPropertyPriority("font-size"),
          lhVal: el.style.getPropertyValue("line-height"),
          lhPri: el.style.getPropertyPriority("line-height"),
          lhChanged: false
        };
        origTextStyle.set(el, o);
      }
      const target = Math.max(o.base, Math.min(72, Math.round(o.base * scale * 10) / 10));
      const needLh = !o.vertical && o.lh > 0 && o.lh < target * 1.25;
      updates.push([el, o, target, needLh]);
    }
    for (const [el, o, target, needLh] of updates) {
      el.style.setProperty("font-size", target + "px", "important");
      if (needLh) { el.style.setProperty("line-height", "1.4", "important"); o.lhChanged = true; }
      else o.lhChanged = false;
      scaledTextEls.add(el);
    }
  }

  /* 安全套用行距字距與縮窄行寬：避開垂直文字、橫向 flex/grid 元件、定高裁切摺疊面板，且絕不把窄元素撐寬到 68ch */
  const READING_PROPS = ["line-height", "letter-spacing", "word-spacing", "margin-bottom", "max-width", "text-align"];
  const origReadingStyle = new WeakMap();
  const readingStyledEls = new Set();
  function clearReadingLayout() {
    readingStyledEls.forEach((el) => {
      const o = origReadingStyle.get(el);
      if (!o) return;
      for (const p of READING_PROPS) {
        if (!o.changed[p]) continue;
        const prev = o.vals[p];
        if (prev && prev[0]) el.style.setProperty(p, prev[0], prev[1]);
        else el.style.removeProperty(p);
      }
    });
    readingStyledEls.clear();
  }
  function isClippedWidget(el) {
    for (let p = el.parentElement, d = 0; p && d < 3 && p !== document.body && p !== document.documentElement; p = p.parentElement, d++) {
      if (/^(MAIN|ARTICLE|SECTION)$/.test(p.tagName) || p.matches("[role=main]")) break;
      const pcs = getComputedStyle(p);
      const mh = parseFloat(pcs.maxHeight);
      const h = parseFloat(pcs.height);
      if ((pcs.overflowY === "hidden" || pcs.overflowY === "clip") && ((h > 0 && h < 600) || (mh > 0 && mh < 600))) return true;
    }
    return false;
  }
  function applyReadingLayout(spacing, narrow) {
    clearReadingLayout();
    if ((!spacing && !narrow) || !document.body) return;
    const WIDGET_SKIP = "#a11y-helper-host,#a11y-skip-link,svg,nav,header,footer,button,[role=button],.btn,[role=navigation],[role=banner],[role=tablist],[role=tab],[role=menu],.navbar,.nav,.menu,[class*=breadcrumb],[class*=carousel],[class*=slider],[class*=swiper],[class*=slick],[class*=owl],[class*=accordion]";
    const BLOCK_TAGS = /^(P|DD|DT|BLOCKQUOTE|FIGCAPTION|TD|TH|LABEL|LEGEND|SUMMARY|LI)$/;
    const NARROW_TAGS = /^(P|DD|BLOCKQUOTE|LI|DIV)$/;
    const updates = [];
    for (const el of document.body.querySelectorAll("p,dd,dt,blockquote,figcaption,td,th,label,legend,summary,li,div,span,a,strong,em,b,i,small,h2,h3,h4,h5,h6")) {
      if (el.closest(WIDGET_SKIP)) continue;
      const hasDirect = hasDirectText(el);
      if (!BLOCK_TAGS.test(el.tagName) && !hasDirect) continue;
      const cs = getComputedStyle(el);
      if (/^vertical/i.test(cs.writingMode || "") || /(flex|grid)/.test(cs.display) || cs.whiteSpace === "nowrap") continue;
      const fontSize = parseFloat(cs.fontSize) || 16;
      if (fontSize >= 28) continue;
      const pcs = el.parentElement ? getComputedStyle(el.parentElement) : null;
      if (pcs && ((/flex/.test(pcs.display) && !/^column/.test(pcs.flexDirection) && pcs.flexWrap === "nowrap") || (/grid/.test(pcs.display) && ownText(el).length < 20))) continue;
      if (isClippedWidget(el)) continue;

      const patch = {};
      if (spacing === 1) {
        patch["line-height"] = "1.75";
        patch["letter-spacing"] = ".06em";
        patch["word-spacing"] = ".12em";
      } else if (spacing === 2) {
        patch["line-height"] = "2.1";
        patch["letter-spacing"] = ".12em";
        patch["word-spacing"] = ".18em";
        if (/^(P|DD|BLOCKQUOTE|LI)$/.test(el.tagName)) patch["margin-bottom"] = "1.1em";
      }
      if (narrow && NARROW_TAGS.test(el.tagName) && (el.tagName !== "DIV" || (hasDirect && !/^inline/.test(cs.display)))) {
        const txt = ownText(el);
        const w = el.getBoundingClientRect().width;
        if (txt.length >= 35 && w > Math.max(480, fontSize * 38)) {
          patch["max-width"] = "68ch";
          if (cs.textAlign === "justify") patch["text-align"] = "left";
        }
      }
      if (!Object.keys(patch).length) continue;
      let o = origReadingStyle.get(el);
      if (!o) {
        const vals = {};
        for (const p of READING_PROPS) vals[p] = [el.style.getPropertyValue(p), el.style.getPropertyPriority(p)];
        o = { vals, changed: {} };
        origReadingStyle.set(el, o);
      }
      updates.push([el, o, patch]);
    }
    for (const [el, o, patch] of updates) {
      for (const p of READING_PROPS) {
        if (patch[p] !== undefined) { el.style.setProperty(p, patch[p], "important"); o.changed[p] = true; }
        else o.changed[p] = false;
      }
      readingStyledEls.add(el);
    }
  }

  const parseRGB = (s) => { const m = (s || "").match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const rgbLum = ({ r, g, b }) => 0.299 * r + 0.587 * g + 0.114 * b;
  const keptClearEls = new Set();
  const headerBarEls = new Set();
  const mediaPillEls = new Set();
  const invertedLogoEls = new Set();
  const svgFillEls = new Set();
  const svgStrokeEls = new Set();
  const origTransparentBg = new WeakMap();
  const imgToneCache = new WeakMap();
  const urlToneCache = new Map();
  const imgLoadBound = new WeakSet();
  let scratchCanvas = null;

  function classifyDrawableTone(drawable, w, h) {
    if (!w || !h) return "keep";
    const cw = Math.min(64, Math.max(8, Math.round(w >= h ? 64 : (64 * w) / h)));
    const ch = Math.min(64, Math.max(8, Math.round(h >= w ? 64 : (64 * h) / w)));
    scratchCanvas ||= document.createElement("canvas");
    scratchCanvas.width = cw; scratchCanvas.height = ch;
    const ctx = scratchCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(drawable, 0, 0, cw, ch);
    let data;
    try { data = ctx.getImageData(0, 0, cw, ch).data; } catch (e) { return null; }
    let trans = 0, vis = 0, colored = 0, light = 0, dark = 0;
    const total = cw * ch;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 32) { trans++; continue; }
      vis++;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma > 45) { colored++; continue; }
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      if (y >= 195) light++;
      else if (y <= 70) dark++;
    }
    if (!vis || trans / total < 0.08 || colored / vis > 0.15) return "keep";
    if (light / vis >= 0.7) return "white";
    if (dark / vis >= 0.7) return "dark";
    return "keep";
  }

  function analyzeImgTone(img) {
    const src = img.currentSrc || img.src || "";
    const cached = imgToneCache.get(img);
    if (cached && cached.src === src) return cached.tone;
    const tone = classifyDrawableTone(img, img.naturalWidth, img.naturalHeight);
    imgToneCache.set(img, { src, tone });
    return tone;
  }

  function analyzeUrlTone(url, onDone) {
    if (urlToneCache.has(url)) return urlToneCache.get(url);
    urlToneCache.set(url, undefined);
    const probe = new Image();
    probe.onload = () => {
      const tone = classifyDrawableTone(probe, probe.naturalWidth, probe.naturalHeight);
      urlToneCache.set(url, tone);
      onDone();
    };
    probe.onerror = () => urlToneCache.set(url, "keep");
    probe.src = url;
    return undefined;
  }

  function ancestorOrigDark(el) {
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const bg = parseRGB(getComputedStyle(p).backgroundColor);
      if (bg && bg.a > 0.25) return rgbLum(bg) < 135;
    }
    return false;
  }

  function clearThemeMarkers() {
    keptClearEls.forEach((el) => el.classList.remove("a11y-keep-clear"));
    keptClearEls.clear();
    headerBarEls.forEach((el) => el.classList.remove("a11y-header-bar"));
    headerBarEls.clear();
    mediaPillEls.forEach((el) => el.classList.remove("a11y-media-pill"));
    mediaPillEls.clear();
    invertedLogoEls.forEach((el) => el.classList.remove("a11y-logo-invert"));
    invertedLogoEls.clear();
    svgFillEls.forEach((el) => el.classList.remove("a11y-svg-fill"));
    svgFillEls.clear();
    svgStrokeEls.forEach((el) => el.classList.remove("a11y-svg-stroke"));
    svgStrokeEls.clear();
  }
  function applyThemeMarkers(theme) {
    clearThemeMarkers();
    if (theme === "none" || !document.body) return;
    const isDark = theme === "dark" || theme === "yellow";
    const h = document.documentElement.classList;
    const thCls = [...h].filter((c) => c.startsWith("a11y-th-"));
    thCls.forEach((c) => h.remove(c));
    const toMark = [];
    const headerBars = new Set();
    const mediaPills = new Set();
    const toInvert = [];
    const toSvgFill = [];
    const toSvgStroke = [];
    try {
      const NAV_ANCHORS = "header,nav,.header,#header,.navbar,#navbar,.menu,#menu,.nav,#nav,[role=banner],[role=navigation],[class*=header i],[id*=header i],[class*=topbar i]";
      for (const anchor of document.body.querySelectorAll(NAV_ANCHORS)) {
        if (anchor.closest("#a11y-helper-host,#a11y-skip-link")) continue;
        for (let p = anchor, depth = 0; p && depth < 3 && p !== document.body && p !== document.documentElement; p = p.parentElement, depth++) {
          if (/^(MAIN|ARTICLE)$/.test(p.tagName) || p.matches("[role=main],[class*=carousel],[class*=slider],[class*=slick],[class*=swiper],[class*=owl]")) break;
          if (p.querySelector("main,article,[role=main],[class*=carousel],[class*=slider],[class*=slick],[class*=swiper],[class*=owl]")) break;
          const pr = p.getBoundingClientRect();
          if (pr.height >= 36 && pr.height <= 240 && pr.top + window.scrollY <= 220 &&
              pr.width >= Math.min(window.innerWidth * 0.6, 640) &&
              p.querySelector("img,svg,[class*=logo i],[id*=logo i]") &&
              p.querySelector("nav,[role=navigation],.nav,.menu,a[href]")) {
            headerBars.add(p);
          }
        }
      }

      const MEDIA_ZONE = '[style*="background-image"],[style*="background:url"],[style*="background: url"],[class*=carousel],[class*=slider],[class*=banner],[class*=slick],[class*=swiper],[class*=owl],[class*=hero]';
      for (const el of document.body.querySelectorAll(`:is(${MEDIA_ZONE}) *`)) {
        if (el.closest("#a11y-helper-host,#a11y-skip-link,svg,header,nav,.header,#header,.navbar,#navbar,[role=banner],[role=navigation]")) continue;
        if (headerBars.has(el) || !hasDirectText(el) || el.querySelector("img,video,picture,canvas")) continue;
        const mr = el.getBoundingClientRect();
        if (mr.width > 0 && mr.height > 0 && mr.height < 260) mediaPills.add(el);
      }

      for (const el of document.body.querySelectorAll("*")) {
        if (el.closest("#a11y-helper-host,#a11y-skip-link,svg") || headerBars.has(el) || mediaPills.has(el)) continue;
        const isBlank = !(el.textContent || "").replace(/\u00a0/g, "").trim() && !el.querySelector("input,select,textarea,img,svg,video,canvas");
        if (isBlank) { toMark.push(el); continue; }
        if (/^(HEADER|NAV|DIALOG|INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.matches(".header,#header,.navbar,#navbar,.menu,#menu,.nav,#nav,[role=banner],[role=navigation],[role=dialog],.modal,[role=menu],[class*=dropdown]")) continue;
        const inMediaOverlay = el.matches("h1,h2,h3,h4,h5,h6,p,span,small,strong,em,b,i,figcaption,blockquote,li,label,button,a,div") &&
          el.closest(MEDIA_ZONE) &&
          !el.querySelector("div,section,article,figure,img,video,picture,ul,ol,table");
        if (inMediaOverlay) continue;
        let isTrans = origTransparentBg.get(el);
        if (isTrans === undefined) {
          const cs = getComputedStyle(el);
          const bg = parseRGB(cs.backgroundColor);
          isTrans = (cs.backgroundColor === "transparent" || !bg || bg.a === 0) && cs.backgroundImage === "none";
          origTransparentBg.set(el, isTrans);
        }
        if (isTrans) toMark.push(el);
      }

      const LOGO_ZONE = "header,nav,footer,.header,#header,[class*=header i],[id*=header i],.navbar,#navbar,[class*=navbar i],[role=banner],[role=navigation],[class*=logo i],[id*=logo i],[class*=brand i]";
      const SKIP_IMG = "[class*=avatar i],[class*=userpic i],[class*=profile i],[alt*=avatar i],[alt*=頭像],[src*=avatar i],[src*=user i],[src$='.jpg' i],[src$='.jpeg' i]";

      for (const img of document.body.querySelectorAll("img")) {
        if (img.closest("#a11y-helper-host,#a11y-skip-link") || img.matches(SKIP_IMG) || img.closest("[class*=avatar i],[class*=userpic i]")) continue;
        if (!img.closest(LOGO_ZONE + ",a,button,[role=button]")) continue;
        if (!img.complete) {
          if (!imgLoadBound.has(img)) {
            imgLoadBound.add(img);
            img.addEventListener("load", () => { if (state.theme !== "none") applyThemeMarkers(state.theme); }, { once: true });
          }
          continue;
        }
        if (!img.naturalWidth) continue;
        const tone = analyzeImgTone(img);
        if (tone === "white" && !isDark) toInvert.push(img);
        else if (tone === "dark" && isDark) toInvert.push(img);
        else if (tone === null && !isDark && ancestorOrigDark(img) &&
          (img.matches("[src*='.svg' i],[class*=logo i],[id*=logo i],[alt*=logo i]") || img.closest("[class*=logo i],[id*=logo i],.navbar-brand"))) {
          toInvert.push(img);
        }
      }

      for (const el of document.body.querySelectorAll(`${LOGO_ZONE}, :is(${LOGO_ZONE}) :is(a,div,span)`)) {
        if (el.closest("#a11y-helper-host,#a11y-skip-link") || el.matches("img,svg") || ownText(el) || el.querySelector("img,svg")) continue;
        const bgImg = getComputedStyle(el).backgroundImage;
        const m = bgImg && bgImg.match(/^url\(["']?([^"')]+)["']?\)$/);
        if (!m || /\.(jpe?g)(\?|$)/i.test(m[1])) continue;
        const tone = analyzeUrlTone(m[1], () => { if (state.theme !== "none") applyThemeMarkers(state.theme); });
        if ((tone === "white" && !isDark) || (tone === "dark" && isDark)) toInvert.push(el);
      }

      const SVG_CONTAINERS = `${LOGO_ZONE},a,button,[role=button]`;
      for (const svg of document.body.querySelectorAll("svg")) {
        if (svg.closest("#a11y-helper-host,#a11y-skip-link") || !svg.closest(SVG_CONTAINERS)) continue;
        const svgRect = svg.getBoundingClientRect();
        const shapes = svg.querySelectorAll("path,circle,rect,polygon,polyline,ellipse,text,tspan");
        const list = shapes.length ? shapes : [svg];
        for (const s of list) {
          if (s.tagName.toLowerCase() === "rect" && svgRect.width > 0 && svgRect.height > 0) {
            const sr = s.getBoundingClientRect();
            if (sr.width >= svgRect.width * 0.75 && sr.height >= svgRect.height * 0.75) continue;
          }
          const scs = getComputedStyle(s);
          const f = parseRGB(scs.fill);
          if (f && f.a > 0.2 && Math.max(f.r, f.g, f.b) - Math.min(f.r, f.g, f.b) <= 45) {
            const y = rgbLum(f);
            if ((!isDark && y >= 200) || (isDark && y <= 55)) toSvgFill.push(s);
          }
          const st = parseRGB(scs.stroke);
          if (st && st.a > 0.2 && Math.max(st.r, st.g, st.b) - Math.min(st.r, st.g, st.b) <= 45) {
            const y = rgbLum(st);
            if ((!isDark && y >= 200) || (isDark && y <= 55)) toSvgStroke.push(s);
          }
        }
      }
    } finally {
      thCls.forEach((c) => h.add(c));
    }
    for (const el of toMark) { el.classList.add("a11y-keep-clear"); keptClearEls.add(el); }
    for (const el of headerBars) { el.classList.add("a11y-header-bar"); headerBarEls.add(el); }
    for (const el of mediaPills) { el.classList.add("a11y-media-pill"); mediaPillEls.add(el); }
    for (const el of toInvert) { el.classList.add("a11y-logo-invert"); invertedLogoEls.add(el); }
    for (const el of toSvgFill) { el.classList.add("a11y-svg-fill"); svgFillEls.add(el); }
    for (const el of toSvgStroke) { el.classList.add("a11y-svg-stroke"); svgStrokeEls.add(el); }
  }

  function applyClasses() {
    clearThemeMarkers();
    clearReadingLayout();
    const h = document.documentElement.classList;
    [...h].filter((c) => c.startsWith("a11y-") && c !== "a11y-flag").forEach((c) => h.remove(c));
    applyThemeMarkers(state.theme);
    if (state.text) h.add("a11y-t" + state.text);
    if (state.spacing) h.add("a11y-s" + state.spacing);
    if (state.theme !== "none") h.add("a11y-th-" + state.theme);
    ["bigTargets:bigtargets", "underline:underline", "noMotion:nomotion", "focus:focus", "narrow:narrow", "reflow:reflow"]
      .forEach((p) => { const [k, c] = p.split(":"); if (state[k]) h.add("a11y-" + c); });
    applyTextScale(state.text);
    applyReadingLayout(state.spacing, state.narrow);
    syncReadingGuide();
  }

  /* 滑鼠閱讀導引：單行文字螢光筆（line）與整條閱讀尺（ruler），繪製於 Shadow DOM 內，不改動網頁 DOM */
  const RG_BLOCK_SEL = "p,li,dd,dt,td,th,blockquote,figcaption,h1,h2,h3,h4,h5,h6,pre,legend,caption";
  let rgBar = null, rgBound = false, rgRaf = 0, rgLastX = -1, rgLastY = -1;
  const rgRange = document.createRange();
  const hideReadingGuide = () => { if (rgBar) rgBar.hidden = true; };
  function guideBlock(el) {
    for (let p = el; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      if (p.matches(RG_BLOCK_SEL) || !/^inline$/.test(getComputedStyle(p).display)) return p;
    }
    return el || document.body;
  }
  function caretAt(x, y) {
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos && pos.offsetNode) return { node: pos.offsetNode, offset: pos.offset };
    }
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      if (r) return { node: r.startContainer, offset: r.startOffset };
    }
    return null;
  }
  function charRectAt(node, offset, x, y) {
    const txt = node.textContent || "";
    const len = txt.length;
    if (!txt.trim()) return null;
    const hitRect = (r) => r && r.width > 0 && r.height > 0 &&
      x >= r.left - 14 && x <= r.right + 14 && y >= r.top - 8 && y <= r.bottom + 8;
    let i = Math.max(0, Math.min(len - 1, offset));
    if (i > 0 && !/\S/.test(txt[i]) && /\S/.test(txt[i - 1])) i--;
    if (/\S/.test(txt[i])) {
      rgRange.setStart(node, i);
      rgRange.setEnd(node, Math.min(len, i + 1));
      const r = rgRange.getBoundingClientRect();
      if (hitRect(r)) return r;
    }
    rgRange.selectNodeContents(node);
    for (const r of rgRange.getClientRects()) if (hitRect(r)) return r;
    return null;
  }
  function lineBoxAt(x, y) {
    const caret = caretAt(x, y);
    if (!caret || caret.node.nodeType !== 3) return null;
    const ref = charRectAt(caret.node, caret.offset, x, y);
    if (!ref || !caret.node.parentElement) return null;
    const block = guideBlock(caret.node.parentElement);
    if (!block || block.closest("#a11y-helper-host,#a11y-voice-host")) return null;
    const vertical = /^vertical/i.test(getComputedStyle(block).writingMode || "");
    const rects = [];
    const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let tn; (tn = w.nextNode());) {
      if (!tn.textContent || !tn.parentElement) continue;
      if (tn.parentElement.closest("script,style,noscript,template,[hidden],[aria-hidden='true']")) continue;
      if (guideBlock(tn.parentElement) !== block) continue;
      rgRange.selectNodeContents(tn);
      for (const r of rgRange.getClientRects()) {
        if (r.width <= 0 || r.height <= 0) continue;
        const overlap = vertical
          ? Math.min(r.right, ref.right) - Math.max(r.left, ref.left) > Math.min(r.width, ref.width) * 0.35
          : Math.min(r.bottom, ref.bottom) - Math.max(r.top, ref.top) > Math.min(r.height, ref.height) * 0.35;
        if (overlap) rects.push(r);
      }
    }
    if (!rects.length) return null;
    // 僅合併同一欄內的連續片段（避開 CSS multi-column 跨欄空白）
    rects.sort((a, b) => (vertical ? a.top - b.top : a.left - b.left));
    const maxGap = Math.max(48, (vertical ? ref.width : ref.height) * 3);
    const hitIdx = rects.findIndex((r) => vertical ? (r.bottom >= ref.top - 2 && r.top <= ref.bottom + 2) : (r.right >= ref.left - 2 && r.left <= ref.right + 2));
    if (hitIdx < 0) return null;
    let s = hitIdx, e = hitIdx;
    while (s > 0 && (vertical ? rects[s].top - rects[s - 1].bottom : rects[s].left - rects[s - 1].right) <= maxGap) s--;
    while (e < rects.length - 1 && (vertical ? rects[e + 1].top - rects[e].bottom : rects[e + 1].left - rects[e].right) <= maxGap) e++;
    let minL = Infinity, minT = Infinity, maxR = -Infinity, maxB = -Infinity;
    for (let k = s; k <= e; k++) {
      const r = rects[k];
      if (r.left < minL) minL = r.left;
      if (r.top < minT) minT = r.top;
      if (r.right > maxR) maxR = r.right;
      if (r.bottom > maxB) maxB = r.bottom;
    }
    const left = Math.max(0, minL - 4);
    const top = Math.max(0, minT - 2);
    const right = Math.min(innerWidth, maxR + 4);
    const bottom = Math.min(innerHeight, maxB + 2);
    return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
  }
  function updateReadingGuide(x, y) {
    if (!rgBar || state.readingGuide === "none") { hideReadingGuide(); return; }
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) { hideReadingGuide(); return; }
    const hit = document.elementFromPoint(x, y);
    if (!hit || hit.closest("#a11y-helper-host,#a11y-voice-host")) { hideReadingGuide(); return; }
    if (state.readingGuide === "ruler") {
      const cs = getComputedStyle(hit);
      const lh = parseFloat(cs.lineHeight);
      const fs = parseFloat(cs.fontSize);
      const rawH = !Number.isNaN(lh) ? lh : (!Number.isNaN(fs) ? fs * 1.5 : 30);
      const h = Math.max(24, Math.min(56, Math.round(rawH) + 6));
      const top = Math.max(0, Math.min(innerHeight - h, Math.round(y - h / 2)));
      Object.assign(rgBar.style, { left: "0px", top: top + "px", width: innerWidth + "px", height: h + "px" });
      rgBar.hidden = false;
      return;
    }
    const box = lineBoxAt(x, y);
    if (!box) { hideReadingGuide(); return; }
    Object.assign(rgBar.style, { left: box.left + "px", top: box.top + "px", width: box.width + "px", height: box.height + "px" });
    rgBar.hidden = false;
  }
  const onRgMove = (e) => {
    rgLastX = e.clientX; rgLastY = e.clientY;
    if (rgRaf) return;
    rgRaf = requestAnimationFrame(() => { rgRaf = 0; updateReadingGuide(rgLastX, rgLastY); });
  };
  const onRgScroll = () => {
    if (rgLastX < 0 || rgRaf) return;
    rgRaf = requestAnimationFrame(() => { rgRaf = 0; updateReadingGuide(rgLastX, rgLastY); });
  };
  function syncReadingGuide() {
    if (!rgBar && root) rgBar = root.querySelector(".rg-bar");
    if (!rgBar) return;
    const mode = state.readingGuide || "none";
    rgBar.className = "rg-bar" +
      (mode === "ruler" ? " ruler" : "") +
      (state.theme === "dark" ? " dark-theme" : state.theme === "yellow" ? " yellow-theme" : "") +
      (state.noMotion ? " nomotion" : "");
    if (mode === "none") {
      hideReadingGuide();
      if (rgBound) {
        document.removeEventListener("mousemove", onRgMove, true);
        document.removeEventListener("mouseleave", hideReadingGuide);
        window.removeEventListener("scroll", onRgScroll, true);
        rgBound = false;
      }
      return;
    }
    if (!rgBound) {
      document.addEventListener("mousemove", onRgMove, { capture: true, passive: true });
      document.addEventListener("mouseleave", hideReadingGuide);
      window.addEventListener("scroll", onRgScroll, { capture: true, passive: true });
      rgBound = true;
    }
    if (rgLastX >= 0) updateReadingGuide(rgLastX, rgLastY);
  }

  /* ═════════════════════════ 4. 共用工具 ═════════════════════════ */
  const uiZh = !/^(en|ja|ko|de|fr|es)/i.test(navigator.language || "zh");
  const L = (zh, en) => (uiZh ? zh : en);                      // 工具列介面語言：跟瀏覽器
  const MOD = /mac/i.test(navigator.userAgentData?.platform || navigator.platform || "") ? "Option" : "Alt";   // Mac 的 Alt 鍵叫 Option
  const pageZh = () => /^zh/i.test(document.documentElement.lang || "zh");
  const LP = (zh, en) => (pageZh() ? zh : en);                 // 注入網頁的文字：跟網頁語言
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const ownText = (el) => {
    if (!el) return "";
    if (!el.firstElementChild || !el.querySelector("script,style,noscript,template")) return (el.textContent || "").replace(/\s+/g, " ").trim();
    let s = "";
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) if (!n.parentElement?.closest("script,style,noscript,template")) s += " " + n.textContent;
    return s.replace(/\s+/g, " ").trim();
  };
  const meaningless = (s) => NAMER.isMeaningless(s);
  const skipEl = (el) => !!el.closest("#a11y-helper-host,#a11y-skip-link") || (!!el.closest("[aria-hidden='true']") && !jIndex.get(el)?.["aria-hidden"]);
  const isHomeHref = (a) => { try { const p = new URL(a.getAttribute("href") || "", location.href).pathname; return p === "/" || /\/index\.(jsp|php|html?|aspx?)$/i.test(p) || /^\/[a-z]{2}(-[a-z]{2,4})?\/?$/i.test(p); } catch (e) { return false; } };
  const visible = (el) => {
    if (!(el instanceof Element)) return false;
    if (el.closest("[hidden],[aria-hidden='true']")) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && el.getClientRects().length > 0;
  };
  const siteName = () => profile?.siteName || document.title.split(/[-|｜–—_]/)[0].trim() || location.hostname;

  /** 依「子內容」計算名稱：文字節點、子元素的 aria-label、img 的 alt、svg 的 title */
  function contentName(el, depth = 0) {
    const out = [];
    for (const n of el.childNodes) {
      if (n.nodeType === 3) out.push(n.textContent);
      else if (n.nodeType === 1) {
        if (n.matches("script,style,noscript,template,[hidden],[aria-hidden='true']")) continue;
        const al = n.getAttribute("aria-label");
        if (al) { out.push(al); continue; }
        if (n.tagName === "IMG") { out.push(n.getAttribute("alt") || ""); continue; }
        if (n.tagName.toLowerCase() === "svg") { out.push(n.querySelector("title")?.textContent || ""); continue; }
        if (depth < 6) out.push(contentName(n, depth + 1));
      }
    }
    return out.join(" ").replace(/\s+/g, " ").trim();
  }

  /** 近似「可及名稱」計算（依 accname 規格的順序：aria-labelledby／aria-label → alt → 內容 → title；不是完整實作） */
  function accName(el) {
    const lb = el.getAttribute("aria-labelledby");
    if (lb) {
      const t = lb.split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ").replace(/\s+/g, " ").trim();
      if (t) return t;
    }
    const a = el.getAttribute("aria-label")?.trim();
    if (a) return a;
    if (el.getAttribute("alt")?.trim() && /^(IMG|AREA|INPUT)$/.test(el.tagName)) return el.getAttribute("alt").trim();
    const lbl = el.labels?.[0] && contentName(el.labels[0]);
    if (lbl) return lbl;
    const txt = (el.tagName === "INPUT" && el.type !== "hidden" ? el.value : "") || contentName(el);
    if (txt && !/^[×✕✖✗xX✘]$/.test(txt)) return txt;
    if (el.getAttribute("title")?.trim()) return el.getAttribute("title").trim();
    return "";
  }
  const goodName = (el) => { const n = accName(el); return n && !meaningless(n) ? n : ""; };
  let idCounter = 0;
  const ensureId = (el, p) => { if (!el.id) jset(el, "id", `${p}-${++idCounter}`, "輔助 id"); return el.id; };
  const cssPath = (el) => {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && parts.length < 4; e = e.parentElement) {
      let s = e.tagName.toLowerCase();
      if (e.id && !/^a11y-/.test(e.id)) { parts.unshift(s + "#" + e.id); break; }
      if (typeof e.className === "string" && e.className.trim()) s += "." + e.className.trim().split(/\s+/).slice(0, 2).join(".");
      parts.unshift(s);
    }
    return parts.join(" > ");
  };

  /* ═════════════════════════ 5. 報讀修復規則 ═════════════════════════ */
  const LANG_NAMES = { "English": "en", "EN": "en", "繁體中文": "zh-Hant", "简体中文": "zh-Hans", "日本語": "ja", "한국어": "ko", "Español": "es", "Français": "fr", "Deutsch": "de" };
  const LANG_MAP = { "zh-hant": "zh-Hant", "zh-tw": "zh-Hant", tw: "zh-Hant", "zh-hans": "zh-Hans", "zh-cn": "zh-Hans", cn: "zh-Hans", en: "en", "en-us": "en", ja: "ja", ko: "ko", de: "de", fr: "fr", es: "es" };
  const SKIP_RE = /^(跳(到|至)?(主要)?內容(區)?|跳到主要內容區|跳至主要內容|前往主要內容|skip (to )?(main )?content|:::)$/i;
  const GENERIC = /^(更多|more|read more|詳細內容|詳細|詳情|了解更多|瞭解更多|閱讀更多|查看更多|點此|點擊這裡|這裡|here|click here|more\.{0,3}|detail|details|view|view more|learn more|…+|>>?|»)\s*[>»…。.]*$/i;
  const FILE_EXT = { pdf: "PDF", doc: "Word", docx: "Word", xls: "Excel", xlsx: "Excel", ppt: "PowerPoint", pptx: "PowerPoint", odt: "ODT", ods: "ODS", zip: "壓縮檔", rar: "壓縮檔", "7z": "壓縮檔", csv: "CSV", txt: "文字" };
  const VOID_RE = /^\s*(javascript:\s*(void\s*\(\s*0?\s*\)\s*)?;?|#)\s*;?\s*$/i;

  const urlLang = () => {
    const q = new URLSearchParams(location.search);
    const v = (q.get("lang") || q.get("Lang") || q.get("locale") || "").toLowerCase();
    if (LANG_MAP[v]) return LANG_MAP[v];
    const seg = location.pathname.split("/").filter(Boolean)[0]?.toLowerCase();
    return LANG_MAP[seg] || "";
  };
  const detectLang = () => {
    const t = ownText(document.body).slice(0, 3000);
    const cjk = (t.match(/[㐀-鿿]/g) || []).length;
    return cjk > t.length * 0.2 ? "zh-Hant" : "";
  };

  function ruleLangViewport() {
    const root = document.documentElement;
    if (!root.getAttribute("lang")) {
      const l = urlLang() || profile?.lang || detectLang();
      if (l) jset(root, "lang", l, "網頁語言宣告"); else unresolve("缺少網頁語言", root);
    }
    const vp = document.querySelector("meta[name=viewport]");
    if (vp && /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*([0-4](\.\d+)?)\b/i.test(vp.content)) {
      const c = vp.content.replace(/,?\s*user-scalable\s*=\s*[^,;]+/i, "").replace(/,?\s*maximum-scale\s*=\s*[^,;]+/i, "").replace(/^[,\s]+/, "");
      jset(vp, "content", c, "解除縮放限制");
    }
    // 正整數 tabindex 會打亂鍵盤順序
    $$("[tabindex]").forEach((el) => { if (Number(el.getAttribute("tabindex")) > 0) jset(el, "tabindex", "0", "修正 tabindex 順序"); });
  }

  /* ---- 地標、跳過連結、麵包屑、搜尋 ---- */
  function findSkipTarget(a) {
    const h = (a.getAttribute("href") || "").replace(/^#/, "");
    if (!h) return null;
    return document.getElementById(h) || document.getElementsByName(h)[0] || null;
  }
  /** 跳過連結的目標常只是一個空錨點（<a id="start-C">），真正的內容是它後面的區塊 */
  function resolveMarker(t) {
    if (ownText(t).length > 80) return t;
    let s = t.nextElementSibling;
    for (let i = 0; i < 4 && s && (ownText(s).length < 80 || /^(SCRIPT|STYLE|LINK)$/.test(s.tagName)); i++) s = s.nextElementSibling;
    return s && /^(DIV|SECTION|ARTICLE|MAIN)$/.test(s.tagName) ? s : null;
  }
  /** 找「裝著大部分文字、且不含導覽／頁首」的容器；找不到寧可不標，也不亂標 */
  function guessMain() {
    const total = ownText(document.body).length;
    if (!total) return null;
    const bad = /^(SCRIPT|STYLE|LINK|NOSCRIPT|HEADER|NAV|FOOTER|ASIDE)$/;
    const ok = /^(DIV|SECTION|ARTICLE)$/;
    let cur = document.body, best = null;
    for (let depth = 0; depth < 5; depth++) {
      const kids = [...cur.children].filter((c) => !bad.test(c.tagName) && !c.matches("[role=navigation],[role=banner],[role=contentinfo],.navbar,#a11y-skip-link,#a11y-helper-host") && visible(c))
        .sort((a, b) => ownText(b).length - ownText(a).length);
      const top = kids[0];
      if (!top || !ok.test(top.tagName) || ownText(top).length < ownText(cur).length * (depth ? 0.6 : 0.5)) break;
      best = top; cur = top;
    }
    if (best && best.querySelector("nav,header,[role=navigation],[role=banner],.navbar")) return null;
    return best;
  }
  function ruleLandmarks() {
    // 既有的「跳到主要內容」連結
    const skipLinks = $$('a[href^="#"]').filter((a) => SKIP_RE.test(ownText(a)) || SKIP_RE.test(a.title || "") || a.matches("[accesskey]") && /:::/.test(ownText(a)));
    let main = document.querySelector("main,[role=main]");
    if (!main && profile?.main) { const t = document.querySelector(profile.main); main = t && resolveMarker(t); }
    if (!main) {
      for (const a of skipLinks) {
        const t = findSkipTarget(a);
        const m = t && resolveMarker(t);
        if (m) { main = m; break; }
      }
    }
    if (!main) main = guessMain();
    if (!main && !skipLinks.length) unresolve("找不到主要內容區（頁面內容平鋪在 body 底下，無法安全標示）", document.body);
    if (main) {
      if (!main.matches("main") && !main.hasAttribute("role")) jset(main, "role", "main", "主要內容地標");
      if (!main.hasAttribute("tabindex")) jset(main, "tabindex", "-1", "主要內容可聚焦");
    }
    // 既有跳過連結：點下去後把焦點真的移過去（很多網站只捲動，不移焦點）
    skipLinks.forEach((a) => {
      if (emu.has(a)) return; emu.add(a);
      jlisten(a, "click", () => setTimeout(() => {
        let t = findSkipTarget(a);
        if (!t || ownText(t).length < 80) t = main || t;
        if (!t) return;
        if (!t.hasAttribute("tabindex")) jset(t, "tabindex", "-1", "主要內容可聚焦");
        t.focus();
      }, 0));
    });
    if (!skipLinks.length && main && !document.getElementById("a11y-skip-link")) {
      const link = document.createElement("a");
      link.id = "a11y-skip-link"; link.href = "#"; link.textContent = LP("跳至主要內容", "Skip to main content");
      jlisten(link, "click", (e) => { e.preventDefault(); main.focus(); main.scrollIntoView({ block: "start" }); });
      jadd(link, document.body, document.body.firstChild, "新增「跳至主要內容」連結");
    }

    // banner / contentinfo
    const topEl = (sel) => $$(sel).find((e) => !e.closest("main,[role=main]") && !e.closest("#a11y-helper-host"));
    if (!document.querySelector("header,[role=banner]")) { const h = topEl("#header,.header,#head,.head,#top-header"); if (h) jset(h, "role", "banner", "頁首地標"); }
    if (!document.querySelector("footer,[role=contentinfo]")) { const f = topEl("#footer,.footer,#foot,.foot"); if (f) jset(f, "role", "contentinfo", "頁尾地標"); }

    // 主選單：包住下拉選單最外層 ul
    if (!document.querySelector("nav,[role=navigation]")) {
      const toggles = $$("a,button").filter((a) => findSubmenu(a));
      const top = toggles.map((a) => a.closest("ul")).filter(Boolean).map((u) => { let r = u; while (r.parentElement?.closest("ul")) r = r.parentElement.closest("ul"); return r; })[0];
      // role 要設在 ul 的「外層容器」；直接設在 ul 上會破壞清單語意
      let nb = top?.parentElement && /^(DIV|SECTION|HEADER)$/.test(top.parentElement.tagName) && top.parentElement !== document.body ? top.parentElement : null;
      if (!nb) nb = $$(".navbar,.nav,#menu,#nav,.menu").find((e) => !/^(UL|OL)$/.test(e.tagName));
      if (nb) { jset(nb, "role", "navigation", "導覽地標"); jset(nb, "aria-label", LP("主選單", "Main menu"), "導覽地標"); }
      else if (top) unresolve("找不到可標示為導覽的容器", top);
    }

    // 麵包屑
    $$('.breadcrumb,.breadcrumbs,[class*=breadcrumb],[class*=bread-crumb],ol[class*=path],#breadcrumb').forEach((b) => {
      if (b.closest("nav,[role=navigation]") && b.closest("nav,[role=navigation]") !== b) return;
      if (b.tagName !== "NAV" && !b.hasAttribute("role")) { jset(b, "role", "navigation", "麵包屑導覽"); jset(b, "aria-label", LP("麵包屑導覽", "Breadcrumb"), "麵包屑導覽"); }
      const items = $$("li,a", b).filter((x) => x.tagName === "LI");
      const last = items[items.length - 1];
      if (last && !b.querySelector("[aria-current]")) {
        const link = last.querySelector("a");
        jset(link && link.href === location.href ? link : last, "aria-current", "page", "麵包屑目前頁面");
      }
    });

    // 搜尋表單
    $$("form").forEach((f) => {
      if (f.hasAttribute("role") || f.closest("[role=search]")) return;
      const i = f.querySelector('input[type=search],input[name*=search i],input[name=q],input[name*=keyword i],input[id*=search i]');
      if (i) jset(f, "role", "search", "搜尋表單地標");
    });
  }

  /* ---- 下拉選單 / 按鈕模擬 ---- */
  function findSubmenu(a) {
    const n = a.nextElementSibling;
    if (n && (n.tagName === "UL" || n.tagName === "OL" || (n.tagName === "DIV" && /menu|drop|sub|child|panel/i.test(n.className)))) return n;
    const li = a.parentElement;
    if (li && li.tagName === "LI") return [...li.children].find((c) => c !== a && (c.tagName === "UL" || c.tagName === "OL")) || null;
    return null;
  }
  const fire = (el, type) => el && el.dispatchEvent(new MouseEvent(type, { bubbles: type === "mouseover" || type === "mouseout" }));
  function trackSubmenu(toggle, sub) {
    if (tracked.has(toggle)) return; tracked.add(toggle);
    jset(toggle, "aria-haspopup", "true", "下拉選單（展開狀態）");
    const sync = () => jset(toggle, "aria-expanded", String(visible(sub)), "下拉選單（展開狀態）");
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(sub, { attributes: true, attributeFilter: ["style", "class", "hidden"] });
    observers.push(mo);
    const wrap = toggle.parentElement || toggle;
    ["click", "focusin", "focusout", "mouseenter", "mouseleave"].forEach((t) => jlisten(wrap, t, () => setTimeout(sync, 60)));
    // 只靠滑鼠懸停的選單：鍵盤 ↓ 展開、Esc 收合（盡力模擬）
    jlisten(toggle, "keydown", (e) => {
      if (e.key === "ArrowDown") { fire(toggle, "mouseover"); fire(wrap, "mouseenter"); setTimeout(sync, 80); }
      else if (e.key === "Escape") { fire(wrap, "mouseleave"); fire(toggle, "mouseout"); setTimeout(sync, 80); }
    });
  }
  function emulateButton(el, spaceOnly) {
    if (emu.has(el)) return; emu.add(el);
    jlisten(el, "keydown", (e) => {
      if (e.target !== el) return;
      if (e.key === " " || (!spaceOnly && e.key === "Enter")) { e.preventDefault(); el.click(); }
    });
  }

  /* ---- 命名：連結、按鈕、可點擊元素 ---- */
  function contextFor(a, base) {
    let node = a;
    for (let i = 0; i < 4 && node.parentElement; i++) {
      node = node.parentElement;
      const cands = $$("h1,h2,h3,h4,h5,h6,[class*=title],[class*=heading],[class*=subject]", node).filter((h) => !h.contains(a) && !a.contains(h));
      const before = cands.filter((h) => h.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING);
      const pick = before.length ? before[before.length - 1] : cands[0];
      if (pick) { const t = ownText(pick); if (t && t !== base && t.length <= 60) return t.slice(0, 40); }
      const other = $$("a", node).find((x) => x !== a && x.href === a.href && ownText(x).length > base.length && !GENERIC.test(ownText(x)));
      if (other) return ownText(other).slice(0, 40);
    }
    return "";
  }
  const nameMeta = (name, conf, src) => ({ name, conf, src });
  function applyInferred(el, inf, tag) {
    const label = inf.conf === "mid" ? LP("可能是：", "Maybe: ") + inf.name : inf.name;
    // <img alt=""> 帶 role=button 會與「裝飾圖」語意衝突 → 圖片本身改填 alt
    if (el.tagName === "IMG" || (el.tagName === "INPUT" && el.type === "image")) jset(el, "alt", label, tag, nameMeta(label, inf.conf, inf.src));
    else jset(el, "aria-label", label, tag, nameMeta(label, inf.conf, inf.src));
  }
  function nameUnnamed(el, tag, allowLogo) {
    const vis = ownText(el);
    if (/^[×✕✖✗✘xX]$/.test(vis)) { jset(el, "aria-label", LP("關閉", "Close"), tag, nameMeta(LP("關閉", "Close"), "high", "× 符號")); return true; }
    // Logo 優先判斷：在 h1／logo／brand 內，或在頁首且連到首頁
    const logoish = allowLogo && (el.querySelector("img") || meaningless(vis)) &&
      (el.closest("h1,[class*=logo],[id*=logo],[class*=brand]") || (el.closest("header,nav,.navbar,[role=banner],[role=navigation]") && isHomeHref(el)));
    if (logoish) {
      const n = LP(`${siteName()}（回首頁）`, `${siteName()} (home)`);
      jset(el, "aria-label", n, "Logo 連結名稱", nameMeta(n, "mid", "依網站名稱推定"));
      return true;
    }
    const inf = NAMER.inferName(el, pageZh());
    if (inf) { applyInferred(el, inf, tag); return true; }
    return false;
  }

  function decorateLink(a, name) {
    const vis = ownText(a);
    const base = vis && !meaningless(vis) ? vis : name;
    let label = base;
    const cur = a.getAttribute("aria-label") || "";
    if (GENERIC.test(base) && !cur.includes("：")) {
      const c = contextFor(a, base);
      if (c) label = `${base}：${c}`;
    }
    const probe = label + " " + (a.getAttribute("title") || "");
    if (a.target === "_blank" && !/新視窗|新分頁|另開|new (window|tab)/i.test(probe)) label += LP("（另開新視窗）", " (opens in new window)");
    const m = (a.getAttribute("href") || "").split(/[?#]/)[0].match(/\.([a-z0-9]{2,4})$/i);
    const ft = m && FILE_EXT[m[1].toLowerCase()];
    if (ft && !new RegExp(ft, "i").test(probe)) label += LP(`（${ft} 檔）`, ` (${ft} file)`);
    if (label !== base || (cur && label !== cur)) {
      if (label !== (cur || name)) jset(a, "aria-label", label, GENERIC.test(base) ? "泛用連結補上下文" : "連結補充說明（新視窗／檔案類型）");
    }
    // 英文控制項在中文頁面改成中文（只在沒有可見文字時，避免違反「名稱包含可見標籤」）
    if (!vis && pageZh()) { const z = NAMER.localize(name); if (z) jset(a, "aria-label", z, "英文控制項中文化", nameMeta(z, "high", "對照表")); }
  }

  function processLink(a) {
    if (skipEl(a)) return;
    const hrefAttr = a.getAttribute("href");
    if (hrefAttr === null && !a.hasAttribute("onclick")) return;   // 純錨點（<a name>）
    const noTarget = hrefAttr === null || VOID_RE.test(hrefAttr);

    // 不是真連結（javascript:void(0)、# 、只有 onclick）→ 其實是按鈕
    if (noTarget && !a.hasAttribute("role")) {
      jset(a, "role", "button", "假連結改為按鈕角色");
      if (hrefAttr === null) jset(a, "tabindex", "0", "假連結改為按鈕角色");
      emulateButton(a, hrefAttr !== null);
    }
    const sub = findSubmenu(a);
    if (sub) trackSubmenu(a, sub);

    // A thumbnail and nearby text can point to the same destination.  Do not
    // hide the thumbnail link: a user may deliberately navigate by images, and
    // hiding it made content disappear as soon as fixes/AI were enabled.
    if (!noTarget && !ownText(a) && a.querySelector("img") && a.href) {
      const grp = a.closest("li,article,tr,.item,[class*=item],[class*=card],div");
      const twin = grp && $$("a", grp).find((x) => x !== a && x.href === a.href && ownText(x) && !meaningless(ownText(x)));
      if (twin) {
        const label = ownText(twin).slice(0, 120);
        if (label && !a.hasAttribute("aria-label")) jset(a, "aria-label", label, "縮圖連結名稱（保留可朗讀）", nameMeta(label, "high", "同目的地文字連結"));
        const thumb = a.querySelector("img");
        if (thumb && !thumb.hasAttribute("alt")) jset(thumb, "alt", "", "縮圖由連結名稱朗讀");
        return;
      }
    }

    const name = goodName(a);
    if (name) { decorateLink(a, name); return; }
    if (!nameUnnamed(a, "圖示連結補名稱", true)) unresolve("沒有名稱的連結", a);
  }

  function processButton(b) {
    if (skipEl(b)) return;
    const name = goodName(b);
    if (name) {
      const vis = ownText(b);
      if (!vis && pageZh()) { const z = NAMER.localize(name); if (z) jset(b, "aria-label", z, "英文控制項中文化", nameMeta(z, "high", "對照表")); }
      return;
    }
    if (!nameUnnamed(b, "圖示按鈕補名稱", false) && visible(b)) unresolve("沒有名稱的按鈕", b);
  }

  function ruleControls() {
    $$("a").forEach(processLink);
    $$('button,[role=button],input[type=button],input[type=submit],input[type=reset],input[type=image]').forEach(processButton);

    // 只有 onclick 的 div／span／li／img → 加按鈕語意與鍵盤支援
    $$("[onclick]:not(a):not(button):not(input):not(select):not(textarea):not([role])").forEach((el) => {
      if (skipEl(el) || el.closest("a,button")) return;
      jset(el, "role", "button", "可點擊元素改為按鈕角色");
      if (!el.hasAttribute("tabindex")) jset(el, "tabindex", "0", "可點擊元素改為按鈕角色");
      emulateButton(el, false);
      if (!goodName(el) && !nameUnnamed(el, "圖示按鈕補名稱", false)) unresolve("沒有名稱的按鈕", el);
    });
  }

  /* ---- 輪播 ---- */
  function ruleCarousels() {
    const roots = $$(".slick-slider,.swiper,.swiper-container,.owl-carousel,.carousel,.flexslider,.bxslider")
      .filter((r) => !r.parentElement?.closest(".slick-slider,.swiper,.swiper-container,.owl-carousel,.carousel,.flexslider,.bxslider"));
    roots.forEach((r) => {
      if (r.closest("#a11y-helper-host")) return;
      let label = "";
      for (let n = r, i = 0; n && i < 3 && !label; n = n.parentElement, i++) {
        let s = n.previousElementSibling;
        if (s && /^H[1-6]$/.test(s.tagName)) label = ownText(s);
      }
      if (!r.hasAttribute("role")) jset(r, "role", "region", "輪播區域標示");
      if (!r.hasAttribute("aria-roledescription")) jset(r, "aria-roledescription", LP("輪播", "carousel"), "輪播區域標示");
      if (!r.hasAttribute("aria-label") && !r.hasAttribute("aria-labelledby")) jset(r, "aria-label", label || LP("圖片輪播", "Image carousel"), "輪播區域標示");
      const slides = $$(".slick-slide,.swiper-slide,.owl-item,.carousel-item", r);
      const real = slides.filter((s) => !s.matches(".slick-cloned,.swiper-slide-duplicate,.cloned"));
      slides.filter((s) => s.matches(".slick-cloned,.swiper-slide-duplicate,.cloned")).forEach((s) => jset(s, "aria-hidden", "true", "輪播複製投影片（已隱藏）"));
      real.forEach((s, i) => {
        if (!s.hasAttribute("role")) jset(s, "role", "group", "輪播投影片標示");
        if (!s.hasAttribute("aria-roledescription")) jset(s, "aria-roledescription", LP("投影片", "slide"), "輪播投影片標示");
        if (!s.hasAttribute("aria-label")) jset(s, "aria-label", `${i + 1} / ${real.length}`, "輪播投影片標示");
      });
      // 左右箭頭（常是 div／span／img）
      const arrowSel = "[class*=prev],[class*=next],[class*=arrow]";
      $$(arrowSel, r).filter((c) => !c.parentElement?.closest(arrowSel) || c.parentElement.closest(arrowSel) === r).forEach((c) => {
        if (c.closest(".dots,[class*=dots],[class*=indicator]")) return;
        if (/^(A|BUTTON|INPUT)$/.test(c.tagName) && !(c.tagName === "A" && VOID_RE.test(c.getAttribute("href") || "#"))) return;
        if (!c.hasAttribute("role")) jset(c, "role", "button", "輪播箭頭改為按鈕");
        if (!c.hasAttribute("tabindex") && !/^(A|BUTTON)$/.test(c.tagName)) jset(c, "tabindex", "0", "輪播箭頭改為按鈕");
        emulateButton(c, false);
        if (!goodName(c) && !nameUnnamed(c, "圖示按鈕補名稱", false)) unresolve("沒有名稱的按鈕", c);
      });
      unresolve("輪播可能自動播放（需人工確認是否可暫停，WCAG 2.2.2）", r);
    });
  }

  /* ---- 圖片、SVG、iframe ---- */
  const IFRAME_NAMES = [[/youtube(-nocookie)?\.com|youtu\.be/i, "YouTube 影片", "YouTube video"], [/vimeo\.com/i, "Vimeo 影片", "Vimeo video"],
    [/google\.[a-z.]+\/maps|maps\.google/i, "Google 地圖", "Google map"], [/calendar\.google/i, "Google 日曆", "Google calendar"],
    [/(docs|drive|forms)\.google/i, "Google 文件", "Google document"], [/facebook\.com\/plugins/i, "Facebook 嵌入內容", "Facebook embed"]];
  function ruleMedia() {
    $$("img").forEach((img) => {
      if (skipEl(img)) return;
      const alt = img.getAttribute("alt");
      const link = img.closest("a,button");
      const hasLinkName = link && (() => { const t = ownText(link); return (t && !meaningless(t)) || (link.getAttribute("aria-label") && !meaningless(link.getAttribute("aria-label"))); })();
      // A large image is likely page content, not merely an icon beside a text
      // link. Leave it for the AI pass instead of silently hiding it.
      const box = img.getBoundingClientRect();
      const likelyContentImage = box.width >= 80 && box.height >= 50;
      if (visible(img) && likelyContentImage && ((alt === null && hasLinkName) || (alt?.trim() && meaningless(alt)))) {
        unresolve("需要 AI 補 alt 的內容圖片", img);
        return;
      }
      if (alt === null) {
        const fig = img.closest("figure")?.querySelector("figcaption")?.textContent.trim();
        const t = img.getAttribute("title")?.trim() || fig;
        if (t && !meaningless(t)) jset(img, "alt", t, "圖片 alt（取自 title／圖說）");
        else if (hasLinkName) jset(img, "alt", "", "重複圖片標為裝飾");
        else if (visible(img) && !link) unresolve("缺少 alt 的圖片", img);
      } else if (alt.trim() && meaningless(alt)) {
        if (hasLinkName || img.closest("li,figure,article,.item,[class*=card]") && ownText(img.closest("li,figure,article,.item,[class*=card]")).length > 8) jset(img, "alt", "", "無意義 alt 改為裝飾（旁邊已有文字）");
        else if (visible(img)) unresolve("alt 無意義的圖片（如「這是一張圖片」）", img);
      }
    });
    $$("svg:not([aria-hidden]):not([role])").forEach((s) => {
      const c = s.closest("a,button,[role=button]");
      if (c && goodName(c) && !s.querySelector("title")) { jset(s, "aria-hidden", "true", "裝飾 SVG（已隱藏）"); jset(s, "focusable", "false", "裝飾 SVG（已隱藏）"); }
    });
    $$("iframe").forEach((f) => {
      if (skipEl(f) || f.getAttribute("title")?.trim() || f.hasAttribute("aria-label")) return;
      const src = f.getAttribute("src") || "";
      const hit = IFRAME_NAMES.find(([re]) => re.test(src));
      let base = hit ? LP(hit[1], hit[2]) : "";
      let conf = "high";
      if (!base) { try { base = LP("嵌入內容", "Embedded content") + `（${new URL(src, location.href).hostname}）`; conf = "mid"; } catch (e) { base = LP("嵌入內容", "Embedded content"); conf = "mid"; } }
      let h = f.previousElementSibling; for (let i = 0; i < 3 && h && !/^H[1-6]$/.test(h.tagName); i++) h = h.previousElementSibling;
      const label = h && /^H[1-6]$/.test(h.tagName) && ownText(h) ? `${base}：${ownText(h).slice(0, 40)}` : base;
      jset(f, "title", label, "iframe 補標題", nameMeta(label, conf, "網址／前方標題"));
    });
  }

  /* ---- 表格、表單、標題、通知、語言標示 ---- */
  function ruleTablesForms() {
    $$("table").forEach((t) => {
      if (skipEl(t) || /^(presentation|none)$/.test(t.getAttribute("role") || "")) return;
      const hasTh = t.querySelector("th");
      const layout = !hasTh && !t.querySelector("thead") && t.querySelector("table,form,ul,ol,h1,h2,h3,h4,img[width]");
      if (layout) { jset(t, "role", "presentation", "排版用表格標為 presentation"); return; }
      if (!t.caption && !t.hasAttribute("aria-label") && !t.hasAttribute("aria-labelledby")) {
        let prev = t.previousElementSibling || t.parentElement?.previousElementSibling;
        for (let i = 0; i < 3 && prev && !/^H[1-6]$/.test(prev.tagName); i++) prev = prev.previousElementSibling || prev.parentElement?.previousElementSibling;
        if (prev && /^H[1-6]$/.test(prev.tagName)) jset(t, "aria-labelledby", ensureId(prev, "a11y-tbl"), "表格名稱（取自前方標題）");
      }
      if (!hasTh) {
        const head = $$("thead td", t);
        if (head.length) head.forEach((c) => { if (!c.hasAttribute("role")) jset(c, "role", "columnheader", "表格欄位表頭"); });
        else {
          // 第一列全是粗體／有底色 → 推定為表頭
          const row = t.rows?.[0];
          const cells = row ? [...row.cells] : [];
          const boldish = cells.length > 1 && t.rows.length > 1 && cells.every((c) => Number(getComputedStyle(c).fontWeight) >= 600 || c.querySelector("b,strong"));
          if (boldish) cells.forEach((c) => jset(c, "role", "columnheader", "表格欄位表頭（依粗體推定）", nameMeta(ownText(c), "mid", "第一列粗體")));
          else if (visible(t)) unresolve("沒有表頭的表格", t);
        }
      }
    });

    $$("input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]),select,textarea").forEach((f) => {
      if (skipEl(f) || f.labels?.length || f.hasAttribute("aria-label") || f.hasAttribute("aria-labelledby")) return;
      let t = f.getAttribute("title") || f.getAttribute("placeholder") || "";
      let src = "placeholder／title";
      if (!t) {   // 前一格或前面緊鄰的文字
        const cell = f.closest("td,th,dd");
        const prevCell = cell?.previousElementSibling;
        if (prevCell && ownText(prevCell).length <= 20) { t = ownText(prevCell).replace(/[:：]$/, ""); src = "前一個儲存格"; }
        else {
          let n = f.previousSibling;
          for (let i = 0; i < 3 && n && !t; i++, n = n.previousSibling) { const s = (n.textContent || "").trim(); if (s && s.length <= 20) { t = s.replace(/[:：]$/, ""); src = "前方文字"; } }
        }
      }
      if (!t && /search|keyword|^q$/i.test(f.name + f.id + f.type)) { t = LP("搜尋", "Search"); src = "欄位名稱"; }
      if (t) jset(f, "aria-label", t, "表單欄位補標籤", nameMeta(t, "high", src)); else unresolve("沒有標籤的欄位", f);
    });
  }

  function ruleStructure() {
    // 標題：跳號用 aria-level 修正；h1 只有網址／符號時給名稱
    let prev = 0;
    $$("h1,h2,h3,h4,h5,h6,[role=heading]").filter((h) => !skipEl(h) && visible(h)).forEach((h) => {
      let lvl = Number(h.getAttribute("aria-level")) || Number(h.tagName.slice(1)) || 2;
      if (prev && lvl > prev + 1) { lvl = prev + 1; jset(h, "aria-level", String(lvl), "標題層級跳號"); }
      prev = lvl;
      if (h.tagName === "H1" && meaningless(accName(h)) && !h.querySelector("[aria-label]")) {
        const n = LP(`${siteName()}`, siteName());
        jset(h, "aria-label", n, "h1 名稱（原本只有網址／符號）", nameMeta(n, "mid", "網站名稱"));
      }
    });
    // 對話框、通知
    $$(".modal, dialog, [class*=modal-dialog]").forEach((m) => {
      const box = m.classList.contains("modal-dialog") ? m.closest(".modal") || m : m;
      if (box.tagName === "DIALOG") return;
      jset(box, "role", box.getAttribute("role") || "dialog", "對話框角色");
      jset(box, "aria-modal", box.getAttribute("aria-modal") || "true", "對話框角色");
      if (!box.hasAttribute("aria-label") && !box.hasAttribute("aria-labelledby")) {
        const h = box.querySelector("h1,h2,h3,h4,h5,h6,.modal-title");
        if (h) jset(box, "aria-labelledby", ensureId(h, "a11y-dlg"), "對話框名稱");
      }
    });
    $$(".alert, .toast, [class*=toast]").forEach((n) => {
      if (!n.hasAttribute("role")) jset(n, "role", n.matches(".alert-danger,.alert-warning,.error") ? "alert" : "status", "通知朗讀（live region）");
    });
    // 語言切換連結
    $$("a[href]").forEach((a) => {
      const code = LANG_NAMES[ownText(a)];
      if (!code) return;
      if (!a.hasAttribute("lang")) jset(a, "lang", code, "語言切換連結標註語言");
      try {
        const u = new URL(a.href, location.href);
        const cur = urlLang();
        const target = (u.searchParams.get("lang") || u.searchParams.get("Lang") || u.pathname.split("/").filter(Boolean)[0] || "").toLowerCase();
        if (cur && LANG_MAP[target] === cur) jset(a, "aria-current", "true", "語言切換連結標註目前語言");
      } catch (e) {}
    });
    // 中文頁面上的純英文標籤／標題 → lang="en"（報讀器才會用英文發音）
    if (pageZh()) {
      $$("a,button,h1,h2,h3,h4,h5,h6,th,label,figcaption,summary,dt,legend").forEach((el) => {
        if (skipEl(el) || el.hasAttribute("lang")) return;
        const t = ownText(el);
        if (!t || t.length > 120) return;
        const letters = (t.match(/[A-Za-z]/g) || []).length;
        const body = t.replace(/[\s\d\W_]/g, "").length;
        if (letters >= 2 && !/[㐀-鿿]/.test(t) && letters / Math.max(1, body) > 0.85 && /^zh/i.test(el.closest("[lang]")?.lang || "zh")) jset(el, "lang", "en", "純英文文字標註 lang=en");
      });
    }
  }

  function ruleProfile() {
    (profile?.rules || []).forEach((r) => {
      $$(r.selector).forEach((el) => {
        if (skipEl(el)) return;
        if (r.text && !r.text.test(ownText(el))) return;
        if (r.label) {
          const vis = ownText(el);
          const label = vis && !r.label.includes(vis) ? `${vis}：${r.label}` : r.label;
          jset(el, "aria-label", label, "網站設定檔規則", nameMeta(label, "high", "設定檔"));
        }
        Object.entries(r.attrs || {}).forEach(([k, v]) => jset(el, k, v, "網站設定檔規則"));
      });
    });
  }

  const RULES = [ruleLangViewport, ruleLandmarks, ruleControls, ruleCarousels, ruleMedia, ruleTablesForms, ruleStructure, ruleProfile];
  function runFixes(skipAI) {
    Object.keys(unresolved).forEach((k) => delete unresolved[k]);
    RULES.forEach((r) => { try { r(); } catch (e) { console.warn("[a11y-helper] 規則錯誤", r.name, e); } });
    if (!skipAI) try { ai.applyCached(); ai.schedule(); } catch (e) { console.warn("[a11y-helper] AI 層錯誤", e); }
  }

  /* ═════════════════════════ 6. 統一頁面檢查與報讀預覽（共用 reader.buildItems） ═════════════════════════ */
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  let lastSrItems = null;

  function scan(cachedItems) {
    const srItems = cachedItems || lastSrItems || (lastSrItems = reader.buildItems());
    const bgCache = new WeakMap();
    const bgOfFast = (el) => {
      const chain = [];
      let found = { r: 255, g: 255, b: 255, a: 1 };
      for (let e = el; e; e = e.parentElement) {
        if (bgCache.has(e)) { found = bgCache.get(e); break; }
        chain.push(e);
        const c = parseRGB(getComputedStyle(e).backgroundColor);
        if (c && c.a > 0.5) { found = c; break; }
      }
      for (const e of chain) bgCache.set(e, found);
      return found;
    };
    const small = [], lowContrast = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set(); let n;
    const bodyZoom = parseFloat(getComputedStyle(document.body).zoom) || 1;
    while ((n = walker.nextNode()) && seen.size < 600) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !n.textContent.trim() || el.closest("#a11y-helper-host,script,style,noscript") || !visible(el)) continue;
      seen.add(el);
      const cs = getComputedStyle(el);
      const size = parseFloat(cs.fontSize) * bodyZoom;
      if (size < 14) small.push(el);
      const fg = parseRGB(cs.color), bg = bgOfFast(el);
      if (fg) {
        const l1 = lum(fg), l2 = lum(bg), ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
        if (ratio < (large ? 3 : 4.5)) lowContrast.push(el);
      }
    }
    const tiny = srItems
      .filter((it) => it.kind === "link" || it.kind === "button" || it.kind === "form")
      .map((it) => it.el)
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width < 24 || r.height < 24; });
    const items = [
      { k: "文字過小（< 14px）", els: small },
      { k: "文字對比不足（WCAG AA）", els: lowContrast },
      { k: "點擊目標過小（< 24px）", els: tiny },
      ...Object.entries(unresolved).map(([k, set]) => ({ k: k + "（需人工處理）", els: [...set] }))
    ];
    if (document.documentElement.scrollWidth > window.innerWidth + 2) items.push({ k: "頁面需要左右捲動（影響流動排版）", els: [document.documentElement] });
    if (!fixesOn()) {
      const byKind = (k, pred) => srItems.filter((it) => it.kind === k && (!pred || pred(it))).map((it) => it.el);
      items.push({ k: "缺少網頁語言", els: document.documentElement.getAttribute("lang") ? [] : [document.documentElement] });
      items.push({ k: "缺少 alt 的圖片", els: byKind("image", (it) => !it.el.hasAttribute("alt")) });
      items.push({ k: "沒有名稱的連結", els: byKind("link", (it) => it.flag === "unnamed") });
      items.push({ k: "沒有名稱的按鈕", els: byKind("button", (it) => it.flag === "unnamed") });
      items.push({ k: "假連結（javascript:void(0)／#）", els: byKind("link", (it) => VOID_RE.test(it.el.getAttribute("href") || "x") && !it.el.hasAttribute("role")) });
      items.push({ k: "iframe 沒有標題", els: byKind("frame", (it) => it.flag === "unnamed") });
      items.push({ k: "沒有表頭的表格", els: byKind("table", (it) => it.flag === "nohead") });
      items.push({ k: "缺少主要內容地標", els: srItems.some((it) => it.kind === "landmark" && it.role === "main") ? [] : [document.body] });
    }
    return items.filter((i) => i.els.length);
  }

  function rotor(kind, cachedItems) {
    const srItems = cachedItems || lastSrItems || (lastSrItems = reader.buildItems());
    const out = [];
    const push = (el, role, name) => out.push({ el, role, name });
    if (kind === "headings") {
      srItems.filter((it) => it.kind === "heading").forEach((it) => push(it.el, `標題 ${it.level}`, it.name || ownText(it.el)));
    } else if (kind === "links") {
      srItems.filter((it) => it.kind === "link" || (it.kind === "button" && it.el.tagName === "A")).forEach((it) => {
        const exp = it.el.getAttribute("aria-expanded");
        const role = (it.el.getAttribute("role") === "button" ? "按鈕" : "連結") + (exp ? (exp === "true" ? "，已展開" : "，已收合") : "");
        push(it.el, role, it.name || accName(it.el));
      });
    } else if (kind === "buttons") {
      srItems.filter((it) => it.kind === "button").forEach((it) => push(it.el, "按鈕", it.name || accName(it.el)));
    } else if (kind === "landmarks") {
      srItems.filter((it) => it.kind === "landmark").forEach((it) =>
        push(it.el, `地標：${it.role}`, it.name || (/^(banner|main|contentinfo|complementary|search)$/.test(it.role) ? "—" : "")));
    } else if (kind === "forms") {
      srItems.filter((it) => it.kind === "form").forEach((it) => {
        const label = it.el.tagName === "SELECT" ? "下拉選單" : it.el.tagName === "TEXTAREA" ? "文字區" : `輸入欄位（${it.type || "text"}）`;
        push(it.el, label, it.name || accName(it.el));
      });
    } else if (kind === "images") {
      srItems.filter((it) => it.kind === "image").forEach((it) => push(it.el, "圖片", it.name));
    }
    return out;
  }

  /* ═════════════════════════ 8. 工具列（Shadow DOM） ═════════════════════════ */
  let host, root, flagged = [];
  // 介面圖示（icons/ui/*.png，手繪風格）：一律對報讀器隱藏，按鈕名稱由文字或 aria-label 提供。
  // 測試環境沒有 chrome.runtime.getURL 時不顯示圖示，只留文字。
  const iconURL = (name) => { try { return chrome.runtime.getURL(`icons/ui/${name}.png`); } catch (e) { return ""; } };
  const ICON = (name, size = 22, cls = "") => { const u = iconURL(name); return u ? `<img class="ico ${cls}" src="${u}" alt="" aria-hidden="true" width="${size}" height="${size}">` : ""; };
  const iconEl = (name, size = 22, cls = "") => {
    const u = iconURL(name); if (!u) return null;
    const i = document.createElement("img"); i.className = "ico " + cls; i.src = u; i.alt = ""; i.setAttribute("aria-hidden", "true"); i.width = size; i.height = size;
    return i;
  };
  // 擴充功能圖示（icons/icon.svg 的內嵌版本）
  const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 128 128" aria-hidden="true" focusable="false"><defs><filter id="a11yRough" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="3"/></filter></defs><g filter="url(#a11yRough)" transform="translate(-3,8)"><path fill="#D2704E" fill-rule="evenodd" d="M18,26 C40,23 70,24 96,25 C99,46 98,72 99,98 C70,101 42,100 17,99 C16,74 17,50 18,26 Z M28,33 C46,32 70,32 88,33 L88,39 C70,40 46,40 28,39 Z"/><g fill="none" stroke="#1F1E1C" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="5" d="M16,72 C30,52 70,48 88,68"/><path stroke-width="5" d="M87,72 C72,89 38,91 22,76"/><path stroke-width="2" opacity="0.75" d="M30,82 C44,91 66,91 80,81"/><path stroke-width="5" d="M101,57 C107,63 107,77 101,83"/><path stroke-width="5" d="M110,48 C121,59 121,81 110,92"/><path stroke-width="2" opacity="0.75" d="M115,52 C124,63 124,78 116,88"/><path stroke-width="4" d="M106,20 L110,13 M114,28 L121,26"/></g><circle cx="53" cy="70" r="8" fill="#1F1E1C"/><circle cx="56" cy="67" r="2.4" fill="#F5F1E8"/></g></svg>`;
  const PANEL_CSS = `
:host{all:initial}
*{box-sizing:border-box}
/* 設計規格：基本字級 16px、行高 1.5；可點擊目標至少 44px；主色 #003a8c；焦點框黃＋黑雙層；次要文字 #4a4f57（對白底 8:1） */
.launcher{position:fixed;left:16px;bottom:16px;z-index:2147483647;width:60px;height:60px;min-height:60px;border-radius:50%;border:3px solid #1f1e1c;background:#f5f1e8;cursor:pointer;box-shadow:0 0 0 3px #fff,0 4px 14px rgba(0,0,0,.45);padding:0;display:grid;place-items:center}
.launcher svg{display:block;width:44px;height:44px}
.launcher[hidden]{display:none}
.launcher:hover{background:#fff}
.launcher[aria-expanded=true]{background:#ffe9b3}
.ph h2{display:flex;align-items:center;gap:8px}
.ph .logo{flex:none;width:34px;height:34px;border-radius:9px;background:#f5f1e8;display:grid;place-items:center}
.ph .logo svg{width:28px;height:28px}
.toast{position:fixed;left:84px;bottom:24px;z-index:2147483647;max-width:min(340px,calc(100vw - 100px));padding:12px 16px;background:#111;color:#fff;border:2px solid #fff;border-radius:12px;font:16px/1.45 system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.4)}
.toast[hidden]{display:none}
.panel{position:fixed;left:16px;bottom:84px;z-index:2147483647;width:min(420px,calc(100vw - 32px));max-height:calc(100vh - 110px);overflow:auto;overscroll-behavior:contain;background:#fff;color:#111;border:2px solid #1c2430;border-radius:16px;padding:0;
  font:16px/1.5 system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif;box-shadow:0 14px 44px rgba(0,0,0,.35)}
.panel[hidden]{display:none}
.ph{position:sticky;top:0;z-index:2;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 14px 12px 16px;background:#003a8c;color:#fff}
.ph h2{margin:0;font-size:20px;line-height:1.3;font-weight:800}
.ph .sub{margin:2px 0 0;font-size:14px;line-height:1.4;color:#dbe6ff}
.iconbtn{flex:none;width:44px;height:44px;min-height:44px;border-radius:10px;border:2px solid #fff;background:#fff;color:#111;font-size:20px;line-height:1;text-align:center;padding:0;display:grid;place-items:center}
.iconbtn:hover{background:#eef3ff}
.ico{display:block;flex:none;object-fit:contain}
.mode .mi .ico{width:30px;height:30px}
.mode[aria-pressed=true] .mon{display:inline-flex!important;align-items:center;gap:4px}
.restore button{display:inline-flex;align-items:center;justify-content:center;gap:6px}
.tool .ti{display:grid;place-items:center}
.pb{padding:2px 16px 18px}
.sh{margin:20px 0 4px;font-size:17px;line-height:1.35;color:#0b1a33;display:flex;align-items:center;gap:8px;font-weight:800}
.sh::before{content:"";flex:none;width:5px;height:18px;border-radius:3px;background:#003a8c}
.hint{margin:0 0 10px;font-size:14px;color:#4a4f57}
h2,h3,h4{margin:0}
button{font:inherit;color:#111;background:#fff;border:2px solid #3a4250;border-radius:10px;padding:8px 12px;cursor:pointer;text-align:left;min-height:44px}
button:hover{background:#eef3ff}
button.primary{background:#003a8c;color:#fff;border-color:#003a8c}
button.primary:hover{background:#0b4fb3}
button.small{min-height:36px;padding:4px 10px;font-size:14px}
/* 模式卡片：aria-pressed 同時給視覺與報讀器「使用中」狀態 */
.modes{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mode{position:relative;display:grid;grid-template-columns:auto 1fr;column-gap:8px;row-gap:2px;align-content:start;padding:10px 12px;border-color:#c3cbd8;min-height:80px}
.mode .mi{grid-row:span 2;font-size:22px;line-height:1.25}
.mode .mt{font-weight:800;font-size:16px;line-height:1.3;padding-right:4px}
.mode .md{font-size:13.5px;color:#4a4f57;line-height:1.4}
.mode .mon{display:none}
.mode[aria-pressed=true]{border-color:#003a8c;background:#e8f0ff;box-shadow:inset 0 0 0 2px #003a8c}
.mode[aria-pressed=true] .mon{display:block;grid-column:1/-1;margin-top:4px;justify-self:start;font-size:12.5px;font-weight:800;color:#fff;background:#003a8c;border-radius:999px;padding:1px 10px}
/* 工具按鈕：圖示＋名稱＋說明＋快捷鍵 */
.tools{display:grid;gap:8px}
.tool{display:flex;align-items:center;gap:10px;width:100%;padding:10px 12px}
.tool .ti{flex:none;width:32px;height:32px;font-size:22px;text-align:center}
.tool .tt{display:flex;flex-direction:column;flex:1;min-width:0;line-height:1.35}
.tool .tt b{font-weight:800}
.tool .tt small{font-size:13.5px;color:#4a4f57}
.tool.primary .tt small{color:#dbe6ff}
.tool[aria-pressed=true]{border-color:#003a8c;background:#e8f0ff;box-shadow:inset 0 0 0 2px #003a8c}
kbd{flex:none;font:12px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid #9aa3b2;border-bottom-width:2px;border-radius:6px;padding:0 6px;color:#222;background:#f4f6fa;white-space:nowrap}
.tool.primary kbd{background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.55)}
/* 開關列 */
.switches{display:grid;gap:6px;margin-top:10px}
label{display:flex;align-items:center;gap:10px;margin:0;min-height:44px}
.sw{padding:8px 12px;border:1px solid #d5dbe6;border-radius:10px;background:#fafbfe;cursor:pointer}
.sw:hover{background:#eef3ff}
.sw>span{display:flex;flex-direction:column;line-height:1.35}
.sw b{font-weight:700}
.sw small{font-size:13.5px;color:#4a4f57}
input[type=checkbox]{width:22px;height:22px;flex:none;accent-color:#003a8c;margin:0;cursor:pointer}
select{font:inherit;padding:6px 8px;border:2px solid #3a4250;border-radius:8px;background:#fff;color:#111;min-height:42px;max-width:100%}
.field{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:44px}
.field>select{flex:0 1 58%}
.stepper{display:flex;align-items:center;gap:6px}
.stepper button{width:44px;text-align:center;font-weight:800;padding:0}
.stepper output{min-width:3em;text-align:center;font-variant-numeric:tabular-nums;font-weight:700}
/* 摺疊區 */
details.sec{margin-top:12px;border:1px solid #d5dbe6;border-radius:12px;background:#fff}
details.sec>summary{display:flex;flex-direction:column;gap:1px;padding:11px 44px 11px 14px;cursor:pointer;font-weight:800;font-size:16px;line-height:1.35;list-style:none;position:relative;min-height:44px;border-radius:12px}
details.sec>summary::-webkit-details-marker{display:none}
details.sec>summary::after{content:"";position:absolute;right:16px;top:50%;width:9px;height:9px;margin-top:-6px;border-right:2.5px solid #3a4250;border-bottom:2.5px solid #3a4250;transform:rotate(45deg);transition:transform .15s}
details.sec[open]>summary::after{transform:rotate(225deg);margin-top:-1px}
details.sec>summary small{font-weight:400;font-size:13.5px;color:#4a4f57}
details.sec>summary:hover{background:#f4f6fa}
details.sec[open]>summary{border-bottom:1px solid #e3e7ef;border-radius:12px 12px 0 0}
.sec-body{padding:10px 14px 14px;display:grid;gap:8px}
.sec-body .sw{background:#fff}
details.sec.ai-options{margin-top:6px;border-style:dashed}
details.sec.ai-options>summary{font-size:15px;font-weight:700}
/* 還原 */
.restore{display:flex;gap:8px;flex-wrap:wrap}
.restore button{flex:1 1 150px;text-align:center}
.danger{background:#fff5f5;border-color:#b00020;color:#b00020;font-weight:800}
.danger:hover{background:#ffe8ea}
:focus-visible{outline:3px solid #ffbf00;outline-offset:2px;box-shadow:0 0 0 6px #111}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.row.start{justify-content:flex-start}
ul{margin:6px 0;padding-left:20px} li{margin:4px 0}
.note{font-size:14px;color:#4a4f57}
.note:empty{display:none}
.list{max-height:240px;overflow:auto;border:1px solid #d5dbe6;border-radius:10px;padding:6px;margin-top:4px}
.list button{display:block;width:100%;margin:2px 0;font-size:14px;border-width:1px;min-height:36px}
.bad{color:#b00020;font-weight:700}
.tag{font-size:12px;border:1px solid #666;border-radius:4px;padding:0 4px;margin-right:4px}
#status{margin:12px 0 0;padding:10px 12px;background:#e8f0ff;border-left:4px solid #003a8c;border-radius:8px;font-size:14.5px;line-height:1.45}
#status:empty{display:none}
.sr{position:absolute!important;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.rg-bar{position:fixed;left:0;top:0;z-index:2147483644;pointer-events:none;border-radius:4px;
  background:rgba(255,235,59,.38);box-shadow:inset 0 0 0 1px rgba(180,140,0,.35);
  transition:top .05s linear,left .05s linear,width .05s linear,height .05s linear}
.rg-bar.ruler{border-radius:0;background:rgba(255,235,59,.24);border-top:2px solid rgba(200,150,0,.55);border-bottom:2px solid rgba(200,150,0,.55);box-shadow:none}
.rg-bar.dark-theme{background:rgba(138,180,255,.28);box-shadow:inset 0 0 0 1px rgba(138,180,255,.55)}
.rg-bar.dark-theme.ruler{background:rgba(138,180,255,.20);border-top-color:rgba(138,180,255,.65);border-bottom-color:rgba(138,180,255,.65)}
.rg-bar.yellow-theme{background:rgba(0,255,255,.24);box-shadow:inset 0 0 0 1px rgba(0,255,255,.6)}
.rg-bar.yellow-theme.ruler{background:rgba(0,255,255,.18);border-top-color:rgba(0,255,255,.7);border-bottom-color:rgba(0,255,255,.7)}
.rg-bar.nomotion{transition:none}
.rg-bar[hidden]{display:none}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => (k === "class" ? (n.className = v) : k.startsWith("on") ? n.addEventListener(k.slice(2), v) : n.setAttribute(k, v)));
    kids.flat().forEach((k) => n.append(k));
    return n;
  };

  function buildPanel() {
    host = document.createElement("div");
    host.id = "a11y-helper-host";
    root = host.attachShadow({ mode: "open" });
    const MODE_KEYS = ["screenreader", "elder", "reading", "motor"];
    const MODES = [
      ["screenreader", ICON("mode-screenreader", 30), L("螢幕閱讀器", "Screen reader"), L("補上按鈕名稱、地標與選單狀態", "Names, landmarks, menu states")],
      ["elder", ICON("mode-lowvision", 30), L("長者／低視力", "Low vision"), L("大字、高對比、不用左右捲動", "Large text, high contrast")],
      ["reading", ICON("mode-reading", 30), L("閱讀友善", "Easy reading"), L("加寬行距、縮短行寬", "Wider spacing, shorter lines")],
      ["motor", ICON("mode-motor", 30), L("手部與鍵盤", "Motor & keyboard"), L("放大按鈕、清楚的焦點框", "Bigger targets, clear focus")]
    ];
    const tool = (attr, icon, title, desc, key) => `<button type="button" class="tool" ${attr}><span class="ti" aria-hidden="true">${icon}</span><span class="tt"><b>${title}</b><small>${desc}</small></span>${key ? `<kbd aria-hidden="true">${MOD === "Option" ? "⌥⇧" : "Alt+Shift+"}${key}</kbd><span class="sr">，${L("快捷鍵", "shortcut")} ${MOD}+Shift+${key}</span>` : ""}</button>`;
    const sw = (key, title, desc) => `<label class="sw"><input type="checkbox" data-key="${key}"><span><b>${title}</b>${desc ? `<small>${desc}</small>` : ""}</span></label>`;
    root.innerHTML = `
<style>${PANEL_CSS}</style>
<div class="rg-bar" aria-hidden="true" hidden></div>
<button class="launcher" type="button" aria-expanded="false" aria-label="${L("開啟無障礙工具列", "Open accessibility toolbar")}" title="${MOD}+Shift+A" hidden>${ICON_SVG}</button>
<div class="toast" role="status" aria-live="polite" hidden></div>
<section class="panel" role="region" aria-labelledby="a11yPanelTitle" hidden>
  <header class="ph">
    <div><h2 id="a11yPanelTitle"><span class="logo">${ICON_SVG.replace(/a11yRough/g, "a11yRough2")}</span>${L("無障礙助手", "A11y Helper")}</h2><p class="sub">${L("只改變你看到的網頁，隨時可還原", "Changes stay in your browser and can be undone.")}</p></div>
    <button type="button" class="iconbtn" data-close aria-label="${L("關閉工具列（Esc）", "Close (Esc)")}" title="${L("關閉（Esc）", "Close (Esc)")}">${ICON("close", 26) || "✕"}</button>
  </header>
  <div class="pb">
  <div id="status" role="status" aria-live="polite"></div>

  <h3 class="sh">${L("選擇輔助模式", "Choose a mode")}</h3>
  <p class="hint">${L("選一個最符合你需求的模式，之後可在下方「顯示調整」微調。", "Pick the mode that fits you; fine-tune below.")}</p>
  <div class="modes" role="group" aria-label="${L("輔助模式", "Modes")}">
    ${MODES.map(([k, icon, t, d]) => `<button type="button" class="mode" data-preset="${k}" aria-pressed="false"><span class="mi" aria-hidden="true">${icon}</span><span class="mt">${t}</span><span class="md">${d}</span><span class="mon" aria-hidden="true">${ICON("check", 16)}${L("使用中", "On")}</span></button>`).join("")}
  </div>
  <details class="sec visual-options"><summary>${L("顯示調整", "Display settings")}<small>${L("文字大小、行距、閱讀導引、色彩、動畫", "Text size, spacing, reading guide, colors, motion")}</small></summary><div class="sec-body">
    <div class="field"><span id="textLbl">${L("文字大小", "Text size")}</span>
      <div class="stepper" role="group" aria-labelledby="textLbl"><button type="button" data-text="-1" aria-label="${L("縮小文字", "Smaller")}">A−</button><output id="textLevel" aria-live="polite"></output><button type="button" data-text="1" aria-label="${L("放大文字", "Larger")}">A+</button></div></div>
    <label class="field">${L("行距與字距", "Spacing")}<select data-key="spacing"><option value="0">${L("原樣", "Default")}</option><option value="1">${L("加寬", "Wider")}</option><option value="2">${L("最寬", "Widest")}</option></select></label>
    <label class="field">${L("色彩主題", "Theme")}<select data-key="theme"><option value="none">${L("原樣", "Default")}</option><option value="hc">${L("高對比（白底黑字）", "High contrast")}</option><option value="dark">${L("深色", "Dark")}</option><option value="yellow">${L("黑底黃字", "Yellow on black")}</option></select></label>
    <label class="field">${L("滑鼠閱讀導引", "Reading guide")}<select data-key="readingGuide"><option value="none">${L("關閉", "Off")}</option><option value="line">${L("單行文字螢光筆", "Line highlighter")}</option><option value="ruler">${L("整條閱讀尺", "Reading ruler")}</option></select></label>
    ${sw("reflow", L("流動排版", "Reflow"), L("放大後不用左右捲動", "No sideways scrolling"))}
    ${sw("bigTargets", L("放大按鈕與連結點擊範圍", "Bigger click targets"), "")}
    ${sw("underline", L("連結一律加底線", "Underline links"), "")}
    ${sw("narrow", L("縮短行寬", "Narrow text lines"), L("長段落較好閱讀", "Easier long reading"))}
    ${sw("noMotion", L("停止動畫與轉場", "Stop animations"), "")}
    ${sw("focus", L("加強鍵盤焦點框", "Strong focus ring"), "")}
  </div></details>

  <h3 class="sh">${L("螢幕閱讀器工具", "Screen reader tools")}</h3>
  <div class="tools">
    ${tool("data-sim-open", ICON("tool-simulator", 30), L("報讀模擬器", "Screen reader simulator"), L("不裝 NVDA 也能聽網頁會怎麼被唸", "Hear how the page is read"), "R")}
    ${tool("data-sr-compare", ICON("tool-compare", 30), L("報讀對照", "Original vs fixed"), L("比較原生網頁與插件修復後的唸法", "Compare original and fixed page"), "C")}
    ${tool("data-sim-compare", ICON("tool-changes", 30), L("修復前後清單", "List of changes"), L("列出每一處唸法的改變", "Every reading that changed"), "")}
  </div>
  <div id="cmpOut" class="note"></div>
  <div class="switches">
    ${sw("fixes", L("報讀修復", "Screen reader fixes"), L("補名稱、地標、選單狀態（可完整還原）", "Names, landmarks, states (undoable)"))}
    ${sw("ai", L("本機 AI 推測圖示名稱", "On-device AI naming"), L("Gemini Nano，資料不外傳", "Gemini Nano, stays on device"))}
  </div>
  <details class="sec ai-options"><summary>${L("AI 詳細設定與診斷", "AI settings and diagnosis")}</summary><div class="sec-body">
    <label class="field">${L("AI 線索", "AI clues")}<select data-key="aiLevel"><option value="1">${L("只用結構", "Structure only")}</option><option value="2">${L("結構＋周圍文字", "Structure + context")}</option><option value="3">${L("結構＋文字＋截圖（多模態）", "Structure + context + screenshot")}</option><option value="4">${L("僅按鈕截圖（對照）", "Screenshot only")}</option></select></label>
    <div class="row start"><button type="button" class="small" data-ai-diag>${L("AI 診斷", "AI diagnose")}</button></div>
    <div id="aiStatus" class="note">${L("AI：未啟用", "AI: off")}</div>
    <pre id="aiDiag" class="note" hidden style="white-space:pre-wrap"></pre>
  </div></details>

  <h3 class="sh">${L("檢查與報告", "Inspect and report")}</h3>
  <details class="sec inspection-options"><summary>${L("頁面檢查、元素預覽與修復明細", "Scan, preview & fix details")}<small>${L("找出問題、標示位置、預覽、匯出 JSON", "Find issues, highlight, preview, export")}</small></summary><div class="sec-body">
    <div class="row start">
      <button type="button" class="primary" data-scan>${L("檢查問題", "Scan page")}</button>
      <button type="button" data-flag>${L("標示位置", "Highlight")}</button>
      <button type="button" data-copy>${L("複製報告 (JSON)", "Copy JSON")}</button>
    </div>
    <div id="report" class="note"></div>
    <div class="row start">
      <select id="rotorKind" aria-label="${L("預覽類型", "Preview type")}"><option value="headings">${L("標題", "Headings")}</option><option value="landmarks">${L("地標", "Landmarks")}</option><option value="links">${L("連結", "Links")}</option><option value="buttons">${L("按鈕", "Buttons")}</option><option value="forms">${L("表單欄位", "Form fields")}</option><option value="images">${L("圖片", "Images")}</option></select>
      <button type="button" data-rotor>${L("預覽項目", "Preview")}</button>
    </div>
    <div id="rotorList" class="list" hidden></div>
    <div id="fixList" class="note">${L("尚未修復。", "Nothing fixed yet.")}</div>
    <div id="nameList" class="list" hidden></div>
  </div></details>

  <h3 class="sh">${L("語音操作", "Voice control")}</h3>
  <div class="tools">
    ${tool("data-voice-toggle", ICON("voice-mic", 30), L("開啟／關閉語音操作", "Voice control"), L("說「這是哪裡」「列出按鈕」「點 3」", "Say commands or show numbers"), "V")}
  </div>

  <h3 class="sh">${L("還原", "Restore")}</h3>
  <div class="restore">
    <button type="button" class="danger" data-preset="reset" aria-label="${PRESET_LABEL.reset}">${ICON("reset", 22)}${L("還原全部", "Reset all")}</button>
    <button type="button" data-undo>${L("只撤除報讀修復", "Undo fixes only")}</button>
  </div>
  </div>
</section>`;
    const aiOptions = root.querySelector("details.ai-options");
    const updateAiOptions = () => {
      if (!aiOptions) return;
      aiOptions.hidden = !state.ai;
      if (!state.ai) aiOptions.open = false;
    };
    updateAiOptions();

    document.documentElement.appendChild(host);

    const launcher = root.querySelector(".launcher");
    const panel = root.querySelector(".panel");
    const setOpen = (open) => {
      if (open) launcher.hidden = false;
      const wasOpen = !panel.hidden;
      panel.hidden = !open; launcher.setAttribute("aria-expanded", String(open));
      if (open) { root.querySelector("[data-preset]").focus(); renderDetails(); }
      else if (wasOpen) launcher.focus();
    };
    host.__toggle = () => setOpen(panel.hidden);
    launcher.hidden = !(profile?.launcher);
    launcher.addEventListener("click", () => setOpen(panel.hidden));
    root.querySelector("[data-close]").addEventListener("click", () => setOpen(false));
    panel.addEventListener("keydown", (e) => { if (e.key === "Escape") setOpen(false); });

    root.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => {
      usePreset(b.dataset.preset); updateAiOptions(); setOpen(false);
      toast(L(`已套用：${PRESET_LABEL[b.dataset.preset]}。點左下角圖示可再調整。`, "Applied. Use the button at bottom-left to adjust."));
    }));
    root.querySelectorAll("[data-text]").forEach((b) => b.addEventListener("click", () => {
      state.text = Math.max(0, Math.min(4, state.text + Number(b.dataset.text))); commit(L(`文字大小 ${state.text}/4`, `Text ${state.text}/4`));
    }));
    root.querySelectorAll("[data-key]").forEach((c) => c.addEventListener("change", () => {
      const k = c.dataset.key;
      state[k] = c.type === "checkbox" ? c.checked : (k === "spacing" || k === "aiLevel" ? Number(c.value) : c.value);
      commit(); updateAiOptions();
    }));
    root.querySelector("[data-scan]").addEventListener("click", doScan);
    root.querySelector("[data-flag]").addEventListener("click", toggleFlags);
    root.querySelector("[data-rotor]").addEventListener("click", showRotor);
    root.querySelector("[data-undo]").addEventListener("click", () => { state.fixes = false; commit(L("已還原所有報讀修復，網頁屬性回到原樣。", "All fixes undone.")); });
    root.querySelector("[data-copy]").addEventListener("click", copyReport);
    root.querySelector("[data-ai-diag]").addEventListener("click", async () => {
      const pre = root.querySelector("#aiDiag"); pre.hidden = false; pre.textContent = L("診斷中…", "Checking…");
      pre.textContent = await ai.diagnose();
    });
    root.querySelector("[data-sim-open]").addEventListener("click", () => { setOpen(false); reader.start(); });
    root.querySelector("[data-sim-compare]").addEventListener("click", showCompare);
    root.querySelector("[data-sr-compare]").addEventListener("click", () => { setOpen(false); compare?.openDialog(); });
    root.querySelector("[data-voice-toggle]").addEventListener("click", () => {
      const msg = window.__A11Y_CORE?.toggleVoice?.();
      syncControls();
      say(msg || L("語音模組尚未載入。", "Voice module not loaded."));
    });
    syncControls();
  }

  let toastTimer;
  const say = (msg) => { const s = root?.querySelector("#status"); if (s && msg) s.textContent = msg; };
  function toast(msg) {
    const t = root.querySelector(".toast"); t.hidden = false; t.textContent = msg;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
  }
  // 目前設定符合哪個一鍵模式（只比較視覺與修復相關的設定）
  const MODE_FIELDS = ["text", "spacing", "theme", "bigTargets", "underline", "noMotion", "focus", "narrow", "reflow", "readingGuide", "fixes"];
  const activePreset = () => ["screenreader", "elder", "reading", "motor"].find((k) => MODE_FIELDS.every((f) => PRESETS[k][f] === state[f])) || null;
  function syncControls() {
    if (!root) return;
    const act = activePreset();
    root.querySelectorAll(".mode[data-preset]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.preset === act)));
    root.querySelectorAll("[data-key]").forEach((c) => { const v = state[c.dataset.key]; if (c.type === "checkbox") c.checked = !!v; else c.value = String(v); });
    root.querySelector("#textLevel").textContent = `${state.text}/4`;
    const vt = root.querySelector("[data-voice-toggle]");
    if (vt) vt.setAttribute("aria-pressed", String(!!window.__A11Y_CORE?.voiceActive?.()));
    const ao = root.querySelector("details.ai-options");
    if (ao) { ao.hidden = !state.ai; if (!state.ai) ao.open = false; }
  }
  function commit(msg) {
    lastSrItems = null;
    if (state.ai && !state.fixes) state.fixes = true;       // AI 命名建立在報讀修復之上
    if (viewOverride) { viewOverride = null; H.onViewChange?.(); }   // 使用者改設定 → 結束報讀對照
    applyClasses(); syncControls(); save();
    if (!state.ai) [...journal].filter((e) => e.tag === "AI 推測名稱").forEach(revertEntry);
    if (state.fixes) runFixes(); else undoAll();
    if (state.fixes || state.text > 0 || state.spacing > 0 || state.narrow || state.theme !== "none") startObserver(); else stopObserver();
    say(msg); renderDetails();
  }
  function usePreset(name) {
    state = { ...PRESETS[name], rate: state.rate, srDetail: state.srDetail, capSize: state.capSize, ai: name === "reset" ? false : state.ai, aiLevel: state.aiLevel };
    if (name === "reset") clearFlags();
    commit(L(`已套用：${PRESET_LABEL[name]}`, `Applied: ${PRESET_LABEL[name]}`));
    if (state.fixes) say(L(`已套用「${PRESET_LABEL[name]}」。報讀修復 ${summary().reduce((a, [, n]) => a + n, 0)} 處。`, "Applied."));
  }

  function renderDetails() {
    if (!root || root.querySelector(".panel").hidden) return;
    root.querySelector("#aiStatus").textContent = state.ai ? ai.statusLine() : L("AI：未啟用", "AI: off");
    const fixList = root.querySelector("#fixList");
    const sum = summary();
    fixList.replaceChildren();
    if (!sum.length) fixList.textContent = state.fixes ? L("沒有需要修復的項目。", "Nothing to fix.") : L("尚未啟用報讀修復。", "Fixes are off.");
    else fixList.append(el("ul", {}, sum.map(([k, n]) => el("li", {}, `${k}：${n}`))));
    const names = journal.filter((e) => e.meta?.name && e.name !== "title");
    const nameList = root.querySelector("#nameList");
    nameList.replaceChildren();
    nameList.hidden = !names.length;
    if (names.length) {
      nameList.append(el("div", { class: "note" }, L(`自動補上的名稱（${names.length}）— 中等信心者前面有「可能是：」，可逐項取消：`, "Names added:")));
      names.slice(0, 80).forEach((e) => {
        const row = el("div", { class: "row" },
          el("span", {}, el("span", { class: "tag" }, e.meta.conf === "mid" ? L("中", "mid") : L("高", "high")), `${e.meta.name}`, el("span", { class: "note" }, `  〔${e.meta.src}〕`)),
          el("button", { type: "button", class: "small", onclick: () => { ignored.add(e.el); revertEntry(e); lastSrItems = null; renderDetails(); say(L("已取消這一項。", "Reverted.")); } }, L("取消", "Revert")));
        nameList.append(row);
      });
    }
  }

  function doScan() {
    if (fixesOn()) runFixes();
    const srItems = reader.buildItems();
    lastSrItems = srItems;
    const items = scan(srItems);
    const rep = root.querySelector("#report");
    rep.replaceChildren();
    rep.append(items.length ? el("div", {}, el("strong", {}, L("偵測到的問題", "Issues")), el("ul", {}, items.map((i) => el("li", {}, `${i.k}：${i.els.length}`)))) : el("p", {}, L("沒有偵測到明顯問題（仍不代表完全符合 WCAG）。", "No obvious issues.")));
    if (ai.hints.size) rep.append(el("div", {}, el("strong", {}, L("AI 的英文提示（信心低，未套用）", "AI hints (not applied)")), el("ul", {}, [...ai.hints].slice(0, 15).map(([e, t]) => el("li", {}, `${cssPath(e)} → ${t}`)))));
    flagged = items.flatMap((i) => i.els).filter((e) => e !== document.documentElement && e !== document.body);
    if (!root.querySelector("#rotorList").hidden) showRotor(srItems);
    say(L(`掃描完成：${items.reduce((a, i) => a + i.els.length, 0)} 處問題。`, "Scan finished."));
    renderDetails();
  }
  function showCompare() {
    const out = root.querySelector("#cmpOut");
    out.replaceChildren(L("比較中…", "Comparing…"));
    const r = reader.compare();
    const row = (k, a, b) => el("li", {}, `${k}：${a} → ${b}`);
    const lst = el("div", {},
      el("strong", {}, L("修復前 → 修復後（報讀器會讀到的差異）", "Before → after")),
      el("ul", {},
        row(L("朗讀項目總數", "Items"), r.before.total, r.after.total),
        row(L("沒有名稱／沒有替代文字", "Unnamed"), r.before.unnamed, r.after.unnamed),
        row(L("地標數", "Landmarks"), r.before.landmarks, r.after.landmarks),
        row(L("有「主要內容」地標", "Has main landmark"), r.before.mainLm ? "是" : "否", r.after.mainLm ? "是" : "否"),
        row(L("標示了其他語言（發音正確）", "Foreign-language items"), r.before.foreign, r.after.foreign)),
      el("div", { class: "note" }, L(`逐項差異（${r.changes.length}）：`, `Changes (${r.changes.length}):`)));
    const list = el("div", { class: "list" });
    r.changes.slice(0, 80).forEach((c) => {
      const b = el("button", { type: "button", onclick: () => { c.el.scrollIntoView({ block: "center" }); c.el.classList.add("a11y-flag"); setTimeout(() => c.el.classList.remove("a11y-flag"), 2500); } },
        c.type === "new" ? el("span", { class: "tag" }, L("新增", "new")) : c.type === "removed" ? el("span", { class: "tag" }, L("不再朗讀", "removed")) : "",
        c.before ? el("span", { class: "bad" }, `${L("前", "Before")}：${c.before}`) : "", c.before && c.after ? el("br") : "", c.after ? el("b", {}, `${L("後", "After")}：${c.after}`) : "");
      list.append(b);
    });
    lst.append(list); out.replaceChildren(lst);
    say(L("已對照。可按「開啟報讀模擬器」實際聽修復後的朗讀。", "Compared."));
  }
  function clearFlags() { $$(".a11y-flag").forEach((e) => e.classList.remove("a11y-flag")); }
  function toggleFlags() {
    if ($$(".a11y-flag").length) { clearFlags(); say(L("已取消標示。", "Highlight off.")); return; }
    if (!flagged.length) doScan();
    flagged.forEach((e) => e.classList.add("a11y-flag"));
    say(L(`已用紅色虛線框標出 ${flagged.length} 處。`, `Highlighted ${flagged.length}.`));
  }
  function showRotor(cachedItems) {
    const kind = root.querySelector("#rotorKind").value;
    const list = root.querySelector("#rotorList");
    const items = rotor(kind, Array.isArray(cachedItems) ? cachedItems : null);
    list.hidden = false; list.replaceChildren();
    if (!items.length) { list.textContent = L("（沒有項目）", "(none)"); return; }
    items.slice(0, 200).forEach(({ el: target, role, name }) => {
      const empty = !name || !name.trim();
      const b = el("button", { type: "button", onclick: () => { target.scrollIntoView({ block: "center" }); target.classList.add("a11y-flag"); setTimeout(() => target.classList.remove("a11y-flag"), 2500); } },
        el("span", { class: "tag" }, role), empty ? el("span", { class: "bad" }, L("（沒有名稱！）", "(no name!)")) : name.slice(0, 80));
      list.append(b);
    });
    say(L(`共 ${items.length} 項，沒有名稱：${items.filter((i) => !i.name?.trim()).length}。`, `${items.length} items.`));
  }
  function copyReport() {
    const rep = {
      url: location.href, time: new Date().toISOString(), state,
      fixes: Object.fromEntries(summary()),
      entries: journal.map((e) => ({ tag: e.tag, element: cssPath(e.el), attr: e.name, before: e.orig, after: e.val, conf: e.meta?.conf, src: e.meta?.src })),
      needsManual: Object.entries(unresolved).map(([k, s]) => ({ issue: k, items: [...s].slice(0, 30).map(cssPath) })),
      ai: { stats: ai.stats, log: ai.log.slice(-60), hintsEn: [...ai.hints].slice(0, 30).map(([e, t]) => ({ element: cssPath(e), label_en: t })) }
    };
    navigator.clipboard.writeText(JSON.stringify(rep, null, 2)).then(() => say(L("已複製 JSON 報告（含修復前後對照）。", "Report copied.")), () => say(L("複製失敗。", "Copy failed.")));
  }

  /* ═════════════════════════ 9. 動態內容、訊息、啟動 ═════════════════════════ */
  let obs, timer;
  function startObserver() {
    if (obs) return;
    obs = new MutationObserver((muts) => {
      const hasElementChange = muts.some((m) => {
        if (host && (host.contains(m.target) || m.target === host)) return false;
        return [...m.addedNodes].some((n) => n.nodeType === 1 && n.id !== "a11y-skip-link" && n.id !== "a11y-helper-host");
      });
      if (!hasElementChange) return;
      lastSrItems = null;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (fixesOn()) runFixes();
        if (state.theme !== "none") applyThemeMarkers(state.theme);
        if (state.text || state.spacing || state.narrow) {
          clearReadingLayout();
          applyTextScale(state.text);
          applyReadingLayout(state.spacing, state.narrow);
        }
        if (root && !root.querySelector(".panel").hidden) renderDetails();
      }, 800);
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }
  function stopObserver() { clearTimeout(timer); obs?.disconnect(); obs = null; }

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg?.type === "toggle-panel") { host?.__toggle(); reply({ message: "ok" }); }
    else if (msg?.type === "toggle-sim") { reader.isActive() ? reader.stop() : reader.start(); reply({ message: "ok" }); }
    else if (msg?.type === "toggle-compare" && compare) { compare.toggleDialog(); reply({ message: "ok" }); }
    else if (msg?.type === "toggle-native-view" && compare) { compare.toggleView(); reply({ message: compare.viewLabel() }); }
    else if (msg?.type === "get-state") { reply({ preset: activePreset(), fixes: state.fixes, voice: !!window.__A11Y_CORE?.voiceActive?.() }); }
    else if (msg?.type === "preset" && PRESETS[msg.name]) { usePreset(msg.name); reply({ message: L(`已套用：${PRESET_LABEL[msg.name]}`, "Applied") }); }
  });

  if (window.__A11Y_DEBUG) window.__a11yDebug = () => ({
    journal: journal.map((e) => ({ tag: e.tag, el: cssPath(e.el), attr: e.name, val: e.val })),
    unresolved: Object.entries(unresolved).map(([k, s]) => [k, [...s].map((x) => cssPath(x) + " | " + (x.outerHTML || "").slice(0, 90))])
  });
  /* ─────────── 提供給 ai-pass.js／reader.js 的共用函式 ─────────── */
  const H = {
    $$, ownText, contentName, accName, visible, LP, L, pageZh, cssPath, profile,
    meaningless: (x) => NAMER.isMeaningless(x),
    get root() { return root; },
    getState: () => state,
    setState: (patch) => { Object.assign(state, patch); save(); },
    getUnresolved: () => unresolved,
    applyInferred, renderDetails: () => renderDetails(),
    isIgnored: (el) => ignored.has(el),
    isOwnUI: (el) => !!el.closest("#a11y-helper-host,#a11y-skip-link"),
    markResolved: (el) => Object.values(unresolved).forEach((set) => set.delete(el)),
    nearestHeading: (el) => {
      for (let n = el, i = 0; n && i < 5; n = n.parentElement, i++) {
        const hs = $$("h1,h2,h3,h4,h5,h6,[class*=title]", n).filter((h) => !h.contains(el) && h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
        if (hs.length) return ownText(hs[hs.length - 1]).slice(0, 40);
      }
      return "";
    },
    icon: ICON, iconEl,
    afterSimClose: () => { const l = root?.querySelector(".launcher"); if (l && !l.hidden) l.focus(); },
    // 暫時還原所有修復 → 執行 fn → 重新修復（同一個 tick，畫面不會閃）
    withoutFixes: (fn) => { const had = fixesOn(); if (had) undoAll(); try { return fn(); } finally { if (had) { runFixes(true); ai.applyCached(); lastSrItems = null; } } },
    // v0.8 報讀對照：view = "native"（原生網頁）／"plugin"（插件修復後）／null（回到使用者設定）
    getView: () => (fixesOn() ? "plugin" : "native"),
    isOverridden: () => !!viewOverride,
    setView: (v) => {
      const was = fixesOn();
      viewOverride = v === "native" || v === "plugin" ? v : null;
      const now = fixesOn();
      if (was && !now) undoAll();
      else if (!was && now) { runFixes(true); ai.applyCached(); startObserver(); }
      lastSrItems = null;
      H.onViewChange?.();
    },
    // 暫時切到指定版本執行 fn，再切回原狀（同一個 tick，畫面不會閃）
    withView: (v, fn) => {
      const prev = viewOverride, was = fixesOn();
      const want = v === "plugin";
      if (was === want) return fn();
      viewOverride = v;
      if (was) undoAll(); else { runFixes(true); ai.applyCached(); }
      try { return fn(); } finally {
        viewOverride = prev;
        if (was) { runFixes(true); ai.applyCached(); } else undoAll();
        lastSrItems = null;
      }
    },
    onViewChange: null
  };
  const ai = window.__A11Y_AIPASS(H);
  const reader = window.__A11Y_READER(H);
  // v0.9 引導層（位置、操作方式、按下並回報結果、明顯的框），模擬器／對照／語音共用
  const guide = window.__A11Y_GUIDE ? window.__A11Y_GUIDE(H, reader) : null;
  H.guide = guide;
  const compare = window.__A11Y_COMPARE ? window.__A11Y_COMPARE(H, reader) : null;
  if (window.__A11Y_DEBUG) { window.__a11yAI = ai; window.__a11yReader = reader; window.__a11yCompare = compare; window.__a11yGuide = guide; }

  /* ─────────── v0.7 新增：提供給 voice.js（語音操作與朗讀）的介面，只呼叫既有函式 ─────────── */
  window.__A11Y_CORE = {
    getState: () => ({ ...state }),
    update: (patch, msg) => { Object.assign(state, patch); commit(msg); },
    usePreset: (name) => { if (PRESETS[name]) usePreset(name); },
    presetLabel: (name) => PRESET_LABEL[name],
    togglePanel: () => host?.__toggle(),
    simToggle: () => (reader.isActive() ? reader.stop() : reader.start()),
    simActive: () => reader.isActive(),
    compareToggle: () => compare?.toggleDialog(),
    compareView: (v) => compare?.switchTo(v),
    guide, icon: ICON,
    buildItems: () => reader.buildItems(),
    textOf: (it) => reader.textOf(it),
    accName, visible, contentName, ownText, pageZh,
    isOwnUI: H.isOwnUI,
    onVoiceChange: () => syncControls()
  };

  buildPanel();
  try {
    chrome.storage.local.get([KEY, GLOBAL_KEY], (r) => {
      if (r && (r[KEY] || r[GLOBAL_KEY])) { state = { ...DEFAULTS, ...(r[KEY] || r[GLOBAL_KEY]) }; root.querySelector(".launcher").hidden = false; }
      applyClasses(); syncControls();
      if (state.fixes) runFixes();
      if (state.fixes || state.text > 0 || state.spacing > 0 || state.narrow || state.theme !== "none") startObserver();
    });
  } catch (e) { applyClasses(); }
})();
