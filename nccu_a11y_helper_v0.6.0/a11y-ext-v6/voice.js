/* voice.js — v0.7 語音操作模式（新增模組，不修改原有功能）
 *  - 語音指令：Web Speech API SpeechRecognition（Chrome；可選「本機辨識」processLocally，視瀏覽器支援）
 *      點擊＋名稱、顯示編號（說編號點擊）、捲動、聽寫、調整文字／高對比／一鍵模式、高風險動作先確認
 *  - 語音朗讀：SpeechSynthesis 朗讀選取文字／整頁主要內容，可播放、暫停 pause()、繼續 resume()、停止 cancel()
 *  - 驗證紀錄：辨識率測試、誤觸發標記、任務指令數（可匯出 JSON）
 *  呼叫 content.js 提供的 window.__A11Y_CORE，所有設定變更仍走原本的 commit() 流程（可還原）。 */
(() => {
  if (window.__a11yVoiceV7) return;
  window.__a11yVoiceV7 = true;
  const CORE = window.__A11Y_CORE;
  if (!CORE) return;

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const syn = window.speechSynthesis;
  const CFG_KEY = "a11y:voice";
  const LOG_KEY = "a11y:voiceLog";
  const $$ = (sel, r = document) => [...r.querySelectorAll(sel)];

  /* ═════════════════════ 設定 ═════════════════════ */
  // v0.9：語音回饋預設開啟（視障者看不到面板上的文字）；麥克風聽到的回饋內容會被當成回音略過
  let cfg = { on: false, ts: 0, lang: "zh-TW", local: false, feedback: true, rate: 1, collapsed: false, autoMic: true };
  const saveCfg = () => { try { chrome.storage.local.set({ [CFG_KEY]: cfg }); } catch (e) {} };

  /* ═════════════════════ 正規化與中文數字 ═════════════════════ */
  const norm = (t) => String(t || "").toLowerCase()
    .replace(/[\s，。、！？!?,.．:：；;「」『』"'“”‘’（）()\[\]【】…~～\-_/]/g, "");
  const CN = { 零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  function toNum(s) {
    if (/^\d+$/.test(s)) return Number(s);
    if (!/^[零〇一壹二兩两三四五六七八九十百]+$/.test(s)) return NaN;
    let total = 0, cur = 0;
    for (const ch of s) {
      if (ch === "百") { total += (cur || 1) * 100; cur = 0; }
      else if (ch === "十") { total += (cur || 1) * 10; cur = 0; }
      else cur = cur * 10 + CN[ch];
    }
    return total + cur;
  }
  const NUM = "([0-9]+|[零〇一壹二兩两三四五六七八九十百]+)";
  const stripPolite = (n) => n.replace(/^(請你?|幫我|麻煩(你)?|我要|我想要?|那就|然後|嗯+|呃+|再(?=回|返|會|往|向|捲|播|快|倒|音|靜|調|點|按|顯|開|關|朗|放|縮))+/, "").replace(/(吧|啦|喔|哦|一下|謝謝)+$/, "");

  /* ═════════════════════ 朗讀（SpeechSynthesis） ═════════════════════ */
  const tts = { chunks: [], i: 0, state: "idle", id: 0, lang: "zh-TW", spoken: "", lastEnd: 0, kind: "" };
  let voices = [];
  const loadVoices = () => { voices = syn ? syn.getVoices() : []; };
  if (syn) { loadVoices(); syn.addEventListener?.("voiceschanged", loadVoices); }
  const pageLang = () => {
    const l = (document.documentElement.lang || "").toLowerCase();
    if (!l) return CORE.pageZh() ? "zh-TW" : "en-US";
    if (/^zh/.test(l)) return /hans|cn/.test(l) ? "zh-CN" : "zh-TW";
    if (/^en/.test(l)) return "en-US";
    return l;
  };
  function voiceFor(lang) {
    if (!voices.length) return null;
    const n = (s) => s.replace("_", "-").toLowerCase();
    const pick = (arr) => arr.find((v) => v.localService) || arr[0];
    const exact = voices.filter((v) => n(v.lang) === n(lang));
    if (exact.length) return pick(exact);
    const same = voices.filter((v) => n(v.lang).startsWith(n(lang).split("-")[0]));
    return same.length ? pick(same) : null;
  }
  // Chrome 單一 utterance 太長會被截斷，所以依標點切成小段，逐段播放
  const splitText = (t) => (String(t).replace(/\s+/g, " ").match(/[^。！？.!?；;\n]{1,140}[。！？.!?；;]?/g) || []).map((s) => s.trim()).filter(Boolean);

  function playFrom(i) {
    const my = ++tts.id;
    if (!syn) { setStatusTTS("此瀏覽器不支援語音朗讀（SpeechSynthesis）"); tts.state = "idle"; return; }
    syn.cancel();
    tts.i = i; tts.state = "playing"; renderTTS();
    const next = () => {
      if (my !== tts.id) return;
      if (tts.i >= tts.chunks.length) { tts.state = "idle"; tts.lastEnd = Date.now(); renderTTS(); setStatusTTS("朗讀完畢"); return; }
      const text = tts.chunks[tts.i];
      const u = new SpeechSynthesisUtterance(text);
      u.lang = tts.lang; const v = voiceFor(tts.lang); if (v) u.voice = v;
      u.rate = cfg.rate;
      u.onend = () => { if (my !== tts.id || tts.state !== "playing") return; tts.lastEnd = Date.now(); tts.i++; next(); };
      u.onerror = (e) => { if (my !== tts.id || e.error === "interrupted" || e.error === "canceled") return; tts.i++; next(); };
      tts.spoken = text; tts.fromFb = false;
      setStatusTTS(`朗讀中 ${tts.i + 1}/${tts.chunks.length}：${text.slice(0, 40)}${text.length > 40 ? "…" : ""}`);
      syn.speak(u);
    };
    next();
  }
  function speakLong(text, kind) {
    const chunks = splitText(text);
    if (!chunks.length) { setStatusTTS(kind === "selection" ? "沒有選取文字：請先用滑鼠或鍵盤反白文字" : "沒有可朗讀的內容"); return false; }
    tts.chunks = chunks; tts.lang = /[一-鿿]/.test(text) ? (pageLang().startsWith("zh") ? pageLang() : "zh-TW") : pageLang(); tts.kind = kind;
    playFrom(0);
    return true;
  }
  function ttsPause() {
    if (tts.state !== "playing") return false;
    tts.state = "paused";
    try { syn.pause(); } catch (e) {}
    renderTTS(); setStatusTTS(`已暫停（第 ${tts.i + 1}/${tts.chunks.length} 段）`);
    return true;
  }
  function ttsResume() {
    if (tts.state !== "paused") return false;
    tts.state = "playing"; renderTTS();
    try { syn.resume(); } catch (e) {}
    // 部分語音引擎 resume() 無效或暫停太久被丟棄 → 從目前段落重新開始
    setTimeout(() => { if (tts.state === "playing" && (!syn.speaking || syn.paused)) playFrom(tts.i); }, 450);
    setStatusTTS("繼續朗讀");
    return true;
  }
  function ttsStop() {
    const was = tts.state !== "idle";
    tts.id++; tts.state = "idle";
    try { syn.cancel(); } catch (e) {}
    tts.lastEnd = Date.now();
    renderTTS(); if (was) setStatusTTS("已停止朗讀");
    return was;
  }
  // 語音回饋（v0.9 起預設開啟；唸出的內容會記在 tts.spoken，被麥克風聽回去時由 isEcho() 略過）
  function feedback(msg, force) {
    // 朗讀中或暫停中都不唸回饋：回饋前的 cancel() 會清掉暫停中的朗讀，之後就無法「繼續」
    if (!syn || !(cfg.feedback || force) || tts.state !== "idle") return;
    syn.cancel();
    const u = new SpeechSynthesisUtterance(msg);
    u.lang = cfg.lang; const v = voiceFor(cfg.lang); if (v) u.voice = v; u.rate = Math.max(1, cfg.rate);
    tts.spoken = msg; tts.fromFb = true; u.onend = () => { tts.lastEnd = Date.now(); };
    syn.speak(u);
  }

  // 追蹤最近一次選取（點按鈕時選取可能已被清除）
  let lastSel = { t: "", at: 0 };
  document.addEventListener("selectionchange", () => {
    const s = getSelection(); const t = s ? s.toString().trim() : "";
    if (t && !(s.anchorNode && s.anchorNode.parentElement && isOwn(s.anchorNode.parentElement))) lastSel = { t, at: Date.now() };
  });
  function readSelection(text) {
    const cur = getSelection()?.toString().trim();
    const t = text || cur || lastSel.t;
    showBar();
    return speakLong(t, "selection");
  }
  function mainText() {
    const root = document.querySelector("main,[role=main]") || document.querySelector("article") || document.body;
    return (root.innerText || "").slice(0, 20000);
  }

  /* ═════════════════════ 可點擊元素、名稱比對、編號 ═════════════════════ */
  const CLICK_SEL = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[role=textbox],[role=slider],[onclick],[contenteditable=''],[contenteditable=true],[tabindex]:not([tabindex='-1'])";
  const isOwn = (el) => !!el.closest?.("#a11y-voice-host") || CORE.isOwnUI(el);
  const inView = (r) => r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && r.width > 1 && r.height > 1;
  function clickables(onlyView = true) {
    const out = [], seen = new Set();
    for (const el of $$(CLICK_SEL)) {
      if (isOwn(el) || el.disabled || el.getAttribute("aria-disabled") === "true") continue;
      if (!CORE.visible(el)) continue;
      if (onlyView && !inView(el.getBoundingClientRect())) continue;
      // 若祖先已是可點擊元素且本身沒有獨立名稱（例如 <a><img></a> 內的圖），略過避免重複編號
      const anc = el.parentElement?.closest(CLICK_SEL);
      if (anc && seen.has(anc) && !/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(el.tagName)) continue;
      out.push(el); seen.add(el);
    }
    return out;
  }
  function namesOf(el) {
    const n = [];
    try { n.push(CORE.accName(el)); } catch (e) {}
    ["aria-label", "title", "placeholder", "alt", "value", "name"].forEach((a) => el.getAttribute?.(a) && n.push(el.getAttribute(a)));
    el.querySelectorAll?.("img[alt]").forEach((i) => n.push(i.alt));
    if (el.labels) [...el.labels].forEach((l) => n.push(l.textContent));
    return n.map((s) => String(s || "").trim()).filter(Boolean);
  }
  const labelOf = (el) => (namesOf(el)[0] || el.tagName.toLowerCase()).replace(/\s+/g, " ").slice(0, 30);
  function score(el, q) {
    let best = 0;
    for (const raw of namesOf(el)) {
      const n = norm(raw);
      if (!n) continue;
      if (n === q) best = Math.max(best, 100);
      else if (n.startsWith(q)) best = Math.max(best, 80);
      else if (n.includes(q)) best = Math.max(best, 60);
      else if (n.length >= 2 && q.includes(n)) best = Math.max(best, 40);
      else if (best < 35 && /[\u4e00-\u9fff]/.test(q) && /[\u4e00-\u9fff]/.test(n)) best = Math.max(best, phoneticNameScore(n, q));
    }
    return best;
  }
  // 名稱發音比對：只有在文字完全對不上時才用，分數低於文字比對
  function phoneticNameScore(name, q) {
    if (!window.__A11Y_PINYIN || q.length < 2) return 0;
    const a = sylls(name.slice(0, 40)), b = sylls(q), key = pyKey(b);
    if (pyKey(a).includes(key)) return 50;                       // 同音：器勘查詢 → 期刊查詢
    if (q.length >= 3) {
      for (let i = 0; i + b.length <= a.length; i++) {           // 允許 1 個音節相近（系勘 ≈ 期刊）
        let mis = 0, c = 0;
        for (let j = 0; j < b.length && mis <= 1; j++) if (a[i + j] !== b[j]) { mis++; c += lev(a[i + j], b[j]) / Math.max(a[i + j].length, b[j].length); }
        if (mis <= 1 && c <= 0.5) return 35;
      }
    }
    return 0;
  }
  const SYNONYMS = {
    播放: ["play", "播放影片"], 暫停: ["pause"], 搜尋: ["search", "查詢", "搜索", "檢索", "找"], 登入: ["login", "log in", "sign in", "登錄"],
    登出: ["logout", "log out", "sign out"], 下一頁: ["next", "next page"], 上一頁: ["previous", "prev"], 關閉: ["close", "×", "✕"],
    返回: ["back", "go back"], 首頁: ["home"], 全螢幕: ["fullscreen", "full screen"], 靜音: ["mute"], 下一集: ["next episode"],
    設定: ["settings", "setting"], 選單: ["menu"], 送出: ["submit", "send"], 確定: ["ok", "confirm"], 取消: ["cancel"], 更多: ["more"]
  };
  function synonymsOf(q) {
    const out = new Set(SYNONYMS[q] || []);
    for (const [k, list] of Object.entries(SYNONYMS)) if (list.map(norm).includes(q)) { out.add(k); list.forEach((x) => out.add(x)); }
    out.delete(q);
    return [...out].map(norm).filter(Boolean);
  }
  function findByName(q) {
    const nq = norm(q);
    if (!nq) return [];
    let cands = clickables(true).map((el) => ({ el, s: score(el, nq) })).filter((x) => x.s > 0);
    if (!cands.length) cands = clickables(false).map((el) => ({ el, s: score(el, nq) - 5 })).filter((x) => x.s > 0); // 不在畫面內的次之
    if (!cands.length) for (const alt of synonymsOf(nq)) {                                                          // 中英同義詞：播放 ↔ Play
      cands = clickables(true).map((el) => ({ el, s: score(el, alt) })).filter((x) => x.s >= 60);
      if (cands.length) break;
    }
    if (!cands.length) return [];
    const top = Math.max(...cands.map((c) => c.s));
    return cands.filter((c) => c.s === top).map((c) => c.el);
  }

  let numbered = [], numbersOn = false, numbersSubset = false;
  function showNumbers(list) {
    numbersSubset = !!list;
    numbered = (list || clickables(true)).slice(0, 300);
    numbersOn = true; renderNumbers();
    return numbered.length;
  }
  function hideNumbers() { numbersOn = false; numbersSubset = false; numbered = []; if (layer) layer.innerHTML = ""; }
  function renderNumbers() {
    if (!layer) return;
    layer.innerHTML = "";
    if (!numbersOn) return;
    const frag = document.createDocumentFragment();
    numbered.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (!inView(r)) return;
      const b = document.createElement("span");
      b.className = "num"; b.textContent = String(i + 1);
      b.style.left = Math.max(0, Math.min(innerWidth - 30, r.left - 4)) + "px";
      b.style.top = Math.max(0, Math.min(innerHeight - 22, r.top - 10)) + "px";
      frag.appendChild(b);
    });
    layer.appendChild(frag);
  }
  let numTimer;
  const refreshNumbers = () => {
    if (!numbersOn) return;
    clearTimeout(numTimer);
    numTimer = setTimeout(() => { if (numbersSubset) renderNumbers(); else showNumbers(); }, 160);
  };
  addEventListener("scroll", refreshNumbers, true);
  addEventListener("resize", refreshNumbers);

  const G = CORE.guide;
  function flash(el, sub) {
    if (G) { G.spotlight(el, G.brief(el), { sub: sub ?? G.howText(el), ms: 3500 }); return; }
    const prev = el.style.outline, prevOff = el.style.outlineOffset;
    el.style.outline = "4px solid #ffbf00"; el.style.outlineOffset = "2px";
    setTimeout(() => { el.style.outline = prev; el.style.outlineOffset = prevOff; }, 900);
  }
  // 唸給視障者聽的元素描述：種類＋名稱，再加位置（區域、第幾個）與操作方式
  const describe = (el, withHow = true) => (G ? `${G.brief(el)}，${G.whereText(el, 1)}${withHow && G.howText(el) ? `。${G.howText(el)}` : ""}` : `「${labelOf(el)}」`);
  const isTextField = (el) => el.isContentEditable || el.tagName === "TEXTAREA" ||
    (el.tagName === "INPUT" && !/^(button|submit|reset|checkbox|radio|file|image|range|color|hidden)$/i.test(el.type)) ||
    /^(textbox|combobox|searchbox)$/.test(el.getAttribute?.("role") || "");

  /* ═════════════════════ 高風險動作判斷與確認 ═════════════════════ */
  const RISK_RE = /(刪除|移除|刪掉|清空|送出|提交|付款|結帳|購買|下單|支付|登出|註銷|取消訂閱|退出|轉帳|匯款|確認訂單|報名送出|delete|remove|submit|pay|checkout|purchase|buy|log ?out|sign ?out|unsubscribe|transfer|send)/i;
  const SAFE_SUBMIT_RE = /(搜尋|查詢|檢索|search|find|go|搜索)/i;
  function riskOf(el) {
    const name = namesOf(el).join(" ");
    if (RISK_RE.test(name)) return "執行可能無法復原的動作";
    const isSubmit = (el.tagName === "BUTTON" && (!el.getAttribute("type") || el.type === "submit") && el.form) ||
      (el.tagName === "INPUT" && /^(submit|image)$/i.test(el.type));
    if (isSubmit && !SAFE_SUBMIT_RE.test(name)) return "送出表單";
    if (el.tagName === "A" && (el.hasAttribute("download") || /\.(exe|msi|dmg|zip|rar|7z|apk|pkg)(\?|#|$)/i.test(el.getAttribute("href") || ""))) return "下載檔案";
    return "";
  }
  let pending = null;   // { msg, run, until }
  function askConfirm(msg, run) {
    pending = { msg, run, until: Date.now() + 15000, back: document.activeElement };
    renderConfirm();
    feedback(msg + "。請說確定或取消", true);
  }
  function resolveConfirm(ok) {
    const p = pending; pending = null; renderConfirm();
    if (!p) return;
    // 已回答 → 停掉還在唸的確認提示，並讓提示內容不再被當成回音
    if (syn && tts.state !== "playing") { try { syn.cancel(); } catch (e) {} }
    if (tts.state !== "playing") { tts.spoken = ""; tts.lastEnd = 0; }
    try { if (p.back && p.back !== document.body && document.contains(p.back)) p.back.focus({ preventScroll: true }); } catch (e) {}
    if (ok) { const r = p.run(); if (r) show(r); } else status("已取消，未執行", "warn");
  }

  /* ═════════════════════ 動作 ═════════════════════ */
  const undoStack = [];
  const pushState = () => undoStack.push({ type: "state", prev: CORE.getState() });
  function setOpt(patch, msg) { pushState(); CORE.update(patch, msg); return msg; }

  function activate(el, viaNumber) {
    const name = labelOf(el);
    const risk = riskOf(el);
    const go = () => doActivate(el, name);
    if (risk) { askConfirm(`高風險動作：將${risk}「${name}」，確定嗎？`, go); return `等待確認：${name}`; }
    return go();
  }
  function doActivate(el, name) {
    if (!inView(el.getBoundingClientRect())) el.scrollIntoView({ block: "center" });
    flash(el);
    if (numbersOn && numbersSubset) hideNumbers();
    if (isTextField(el)) { el.focus(); return `已移到輸入欄「${name}」，可說「聽寫」或「輸入 …」`; }
    if (/全螢幕|fullscreen|full screen/i.test(name) && activeMedia()?.tagName === "VIDEO") return fsActive() ? exitFullscreen() : enterFullscreen();
    if (isSlider(el)) { lastSlider = el; try { el.focus({ preventScroll: true }); } catch (e) {} return `已選到滑桿「${name}」（目前 ${sliderText(el)}）。可說「調大」、「調小」或「調到 50」`; }
    if (el.tagName === "SELECT") { el.focus(); try { el.showPicker(); } catch (e) {} return `已開啟下拉選單「${name}」`; }
    if (G) {
      const where = G.whereText(el, 1);
      G.activate(el).then((res) => {
        if (numbersOn && !numbersSubset) showNumbers();
        if (pending) return;          // 已經在問「確定或取消」，不要蓋掉確認提示
        status(`「${name}」：${res}`, "ok"); feedback(res);
      });
      return `按下「${name}」（${where}）`;
    }
    el.focus({ preventScroll: true });
    el.click();
    setTimeout(() => { if (numbersOn && !numbersSubset) showNumbers(); }, 400);
    return `已點擊「${name}」`;
  }
  function clickByName(q) {
    const m = findByName(q);
    if (!m.length) return { fail: `找不到「${q}」。可說「顯示編號」再說編號` };
    if (m.length === 1) return activate(m[0]);
    showNumbers(m);
    return `找到 ${m.length} 個「${q}」，請說編號（例如「1」）`;
  }
  function clickNumber(n) {
    if (!numbersOn || !numbered.length) return { fail: "請先說「顯示編號」" };
    const el = numbered[n - 1];
    if (!el) return { fail: `沒有編號 ${n}（共 ${numbered.length} 個）` };
    return activate(el, true);
  }
  function focusByName(q) {
    const m = findByName(q);
    if (!m.length) return { fail: `找不到「${q}」` };
    if (G) G.focusEl(m[0]); else m[0].focus();
    flash(m[0]);
    return `焦點已移到${describe(m[0])}`;
  }

  function scroller() {
    const se = document.scrollingElement || document.documentElement;
    if (se.scrollHeight > innerHeight + 4) return null;  // 用 window 捲動
    let best = null, area = 0;
    for (const el of $$("body *")) {
      if (el.scrollHeight <= el.clientHeight + 4 || isOwn(el)) continue;
      const oy = getComputedStyle(el).overflowY;
      if (oy !== "auto" && oy !== "scroll") continue;
      const a = el.clientWidth * el.clientHeight;
      if (a > area) { area = a; best = el; }
    }
    return best;
  }
  function scrollByY(dy) {
    const s = scroller();
    undoStack.push({ type: "scroll", el: s, y: s ? s.scrollTop : scrollY });
    (s || window).scrollBy({ top: dy, behavior: "smooth" });
  }
  function scrollToEdge(top) {
    const s = scroller();
    undoStack.push({ type: "scroll", el: s, y: s ? s.scrollTop : scrollY });
    const h = s ? s.scrollHeight : (document.scrollingElement || document.documentElement).scrollHeight;
    (s || window).scrollTo({ top: top ? 0 : h, behavior: "smooth" });
  }
  let autoTimer = null;
  function autoScroll(dir) { stopAuto(); const s = scroller(); autoTimer = setInterval(() => (s || window).scrollBy(0, dir * 3), 16); }
  const stopAuto = () => { const had = !!autoTimer; clearInterval(autoTimer); autoTimer = null; return had; };

  function moveFocus(dir) {
    const list = $$("a[href],button,input:not([type=hidden]),select,textarea,summary,[tabindex]:not([tabindex='-1']),[contenteditable=true]")
      .filter((e) => !isOwn(e) && !e.disabled && CORE.visible(e));
    if (!list.length) return { fail: "頁面上沒有可聚焦的項目" };
    let i = list.indexOf(document.activeElement);
    i = i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
    list[i].focus(); flash(list[i]);
    return `焦點：${describe(list[i])}`;
  }
  function pressEnter() {
    const el = document.activeElement;
    if (!el || el === document.body) return { fail: "目前沒有焦點項目，請先點擊或移到一個項目" };
    if (isTextField(el) && el.form) {
      const btn = el.form.querySelector("button:not([type]),button[type=submit],input[type=submit],input[type=image]");
      const run = () => { flash(el); if (el.form.requestSubmit) el.form.requestSubmit(btn || undefined); else el.form.submit(); return "已送出"; };
      const risk = btn ? riskOf(btn) : ([...el.form.elements].some((e) => e.type === "password") ? "送出表單" : "");
      if (risk && !SAFE_SUBMIT_RE.test(namesOf(btn || el).join(" "))) { askConfirm(`高風險動作：將${risk}，確定嗎？`, () => status(run(), "ok")); return "等待確認：送出表單"; }
      return run();
    }
    if (isTextField(el)) {
      ["keydown", "keypress", "keyup"].forEach((t) => el.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true })));
      return "已按下 Enter";
    }
    return activate(el);
  }
  function skipToMain() {
    const m = document.querySelector("main,[role=main],#main,#content");
    if (!m) return { fail: "找不到主要內容區" };
    if (!m.hasAttribute("tabindex")) m.setAttribute("tabindex", "-1");
    m.focus(); m.scrollIntoView({ behavior: "smooth", block: "start" });
    return "已跳到主要內容";
  }

  /* ─────────── 聽寫 ─────────── */
  let dictating = false, dictEl = null, dictHist = [];
  const PUNCT = [[/逗號|逗點/g, "，"], [/句號|句點/g, "。"], [/問號/g, "？"], [/驚嘆號|感嘆號/g, "！"], [/冒號/g, "："], [/頓號/g, "、"], [/空格|空白鍵/g, " "]];
  function startDictation() {
    let el = document.activeElement;
    if (!el || !isTextField(el) || isOwn(el)) {
      el = clickables(true).find(isTextField) || clickables(false).find(isTextField);
      if (!el) return { fail: "頁面上找不到輸入欄位。可先說「點擊 搜尋」等移到輸入欄" };
      el.focus(); el.scrollIntoView({ block: "center" });
    }
    dictating = true; dictEl = el; dictHist = []; flash(el); renderMode();
    return `開始聽寫到「${labelOf(el)}」。說「結束聽寫」離開，「刪除」刪掉上一句，「換行」、「逗號」、「句號」可輸入標點`;
  }
  function stopDictation(msg) { dictating = false; dictEl = null; renderMode(); return msg || "已結束聽寫"; }
  function insertText(el, text) {
    el.focus();
    let ok = false;
    try { ok = document.execCommand("insertText", false, text); } catch (e) {}
    if (!ok && "value" in el) {
      const s = el.selectionStart ?? el.value.length, e2 = el.selectionEnd ?? el.value.length;
      el.setRangeText(text, s, e2, "end");
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    }
  }
  function deleteLast(el) {
    const last = dictHist.pop();
    if (!last) return false;
    el.focus();
    if ("value" in el && typeof el.selectionStart === "number") {
      const end = el.selectionStart, start = Math.max(0, end - last.length);
      if (el.value.slice(start, end) === last) {
        el.setSelectionRange(start, end);
        if (!document.execCommand("delete")) { el.setRangeText("", start, end, "end"); el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" })); }
        return true;
      }
    }
    for (let i = 0; i < last.length; i++) document.execCommand("delete");
    return true;
  }

  /* ═════════════════════ 文字編輯指令（聽寫中，或焦點在輸入欄時）═════════════════════
   * 參考 Windows 語音存取的聽寫編輯：插入、取代、刪除、移動游標、選取、復原。
   * 位置可用「內容」指定（在 0 跟 2 中間／在 abc 後面），重複出現時可說「第 2 個」「最後一個」「前面的」。 */
  const CN_D = { 零: "0", 〇: "0", 一: "1", 二: "2", 兩: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9" };
  const cnDigits = (x) => x.replace(/[零〇一二兩三四五六七八九]/g, (c) => CN_D[c]);
  const NUMC = "[0-9零〇一二兩三四五六七八九十百]+";
  const ORD = `(第${NUMC}個|第${NUMC}|最後一個|最後的|最後面的|後面的|最前面的|前面的|開頭的|第一個)?`;
  const INS = "(?:輸入|插入|加入|加上|新增|打上|打|加|放)";
  function ordOf(s) {
    if (!s) return null;
    const m = s.match(new RegExp(`^第(${NUMC})`)); if (m) return toNum(m[1]);
    return /最後|後面/.test(s) ? "last" : "first";
  }
  function occurrences(v, x) {
    const out = [], lv = v.toLowerCase(), lx = x.toLowerCase();
    if (!lx) return out;
    for (let i = lv.indexOf(lx); i >= 0; i = lv.indexOf(lx, i + 1)) out.push(i);
    return out;
  }
  function candidatesOf(target) {
    const t = target.replace(/^[「『"]|[」』"]$/g, "").trim();
    return [...new Set([t, t.replace(/\s+/g, ""), cnDigits(t), cnDigits(t.replace(/\s+/g, ""))])].filter(Boolean);
  }
  // 依序數挑一處；沒指定時選「游標前最近的」，沒有就第一個
  function pick(occ, ord, el) {
    if (typeof ord === "number") return ord >= 1 && ord <= occ.length ? ord - 1 : -1;
    if (ord === "last") return occ.length - 1;
    if (ord === "first" || occ.length === 1) return 0;
    const caret = el.selectionStart ?? el.value.length;
    let k = 0; occ.forEach((o, i) => { if (o < caret) k = i; });
    return k;
  }
  function locate(el, target, ord) {
    for (const x of candidatesOf(target)) {
      const occ = occurrences(el.value, x);
      if (!occ.length) continue;
      const k = pick(occ, ord, el);
      if (k < 0) return { err: `「${target}」只有 ${occ.length} 處` };
      return { start: occ[k], end: occ[k] + x.length, count: occ.length, k, x };
    }
    return null;
  }
  // 依發音找欄位中最接近的一段中文（例：聽成「最大」，欄位裡有「政大」）。只差一個音、且明顯勝過其他候選才採用。
  function phonLocate(el, target, ord) {
    if (isSecret(el) || !window.__A11Y_PINYIN || !/^[\u4e00-\u9fff]{2,8}$/.test(target)) return null;
    const v = el.value, ts = sylls(target), k = ts.length, cands = new Map();
    for (let i = 0; i + k <= v.length; i++) {
      const w = v.slice(i, i + k);
      if (cands.has(w) || !/^[\u4e00-\u9fff]+$/.test(w)) continue;
      const ws = sylls(w); let c = 0, mis = 0;
      ws.forEach((y, j) => { if (y !== ts[j]) { mis++; c += lev(y, ts[j]) / Math.max(y.length, ts[j].length); } });
      if (mis <= 1 && c <= 0.7) cands.set(w, c);
    }
    const arr = [...cands].sort((a, b) => a[1] - b[1]);
    if (!arr.length || (arr.length > 1 && arr[1][1] - arr[0][1] < 0.2)) return null;
    const x = arr[0][0], occ = occurrences(v, x), kk = pick(occ, ord, el);
    if (kk < 0) return { err: `「${x}」只有 ${occ.length} 處` };
    return { start: occ[kk], end: occ[kk] + x.length, count: occ.length, k: kk, x, phon: true };
  }
  function replaceRange(el, start, end, text) {
    el.focus();
    let ok = false;
    try { el.setSelectionRange(start, end); ok = document.execCommand(text ? "insertText" : "delete", false, text); } catch (e) {}
    if (!ok) {
      const v = el.value; el.value = v.slice(0, start) + text + v.slice(end);
      try { el.setSelectionRange(start + text.length, start + text.length); } catch (e) {}
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: text ? "insertText" : "deleteContentBackward", data: text || null }));
    }
  }
  function setCaret(el, a, b = a) { el.focus(); try { el.setSelectionRange(a, b); } catch (e) {} }
  function editCommand(el, raw, inDictation) {
    if (!el || !("value" in el) || isOwn(el)) return null;
    let t = String(raw).trim().replace(/\s*([一-鿿，。、：:「」『』])\s*/g, "$1")
      .replace(/^(請你?|幫我|麻煩你?)+/, "").replace(/[。．.!！?？]+$/, "");
    const sec = isSecret(el);
    const q = (s) => (sec ? "…" : `「${s}」`);
    const now = () => (sec ? "" : `　→ ${el.value.length > 40 ? el.value.slice(0, 40) + "…" : el.value}`);
    const many = (r, said) => (r.count > 1 ? `（共 ${r.count} 處，用了第 ${r.k + 1} 處${said ? "" : "；可說「第 2 個」指定"}）` : "");
    const notFound = (x) => ({ fail: `輸入欄裡找不到${q(x)}` });
    const clean = (s) => s.replace(/^[「『"]|[」』"]$/g, "");
    let m;

    // 1) 開頭／結尾插入：「在開頭輸入 A」「在最後面加上 .tw」
    if ((m = t.match(new RegExp(`^在(?:最)?(開頭|前面|最前面|頭|結尾|最後面|後面|最後|尾巴|末尾)${INS}(.+)$`)))) {
      const pos = /頭|前/.test(m[1]) ? 0 : el.value.length, txt = clean(m[2]);
      replaceRange(el, pos, pos, txt);
      return { id: "editInsert", msg: `已在${pos ? "結尾" : "開頭"}輸入${q(txt)}${now()}` };
    }
    // 2) 兩段之間插入：「在 0 跟 2 中間輸入 6」
    if ((m = t.match(new RegExp(`^在?${ORD}(.+?)(?:跟|和|與|及|以及)(.+?)(?:的)?(?:中間|之間)${INS}(.+)$`)))) {
      const ord = ordOf(m[1]), A = m[2], B = m[3], txt = clean(m[4]);
      for (const a of candidatesOf(A)) for (const b of candidatesOf(B)) {
        const occ = occurrences(el.value, a + b);                       // 先找 A、B 緊鄰
        if (occ.length) {
          const k = pick(occ, ord, el); if (k < 0) return { id: "editInsert", msg: { fail: `「${A}${B}」只有 ${occ.length} 處` } };
          const pos = occ[k] + a.length; replaceRange(el, pos, pos, txt);
          return { id: "editInsert", msg: `已在${q(A)}和${q(B)}中間輸入${q(txt)}${now()}${many({ count: occ.length, k }, m[1])}` };
        }
      }
      const ra = locate(el, A, ord);                                      // 不相鄰：插在 A 後面
      if (!ra) return { id: "editInsert", msg: notFound(A) };
      if (ra.err) return { id: "editInsert", msg: { fail: ra.err } };
      replaceRange(el, ra.end, ra.end, txt);
      return { id: "editInsert", msg: `${q(A)}和${q(B)}不相鄰，已輸入在${q(A)}後面${now()}` };
    }
    // 2b) 刪除兩段中間的空格／內容：「刪除 0 跟 6 中間的空格」「去掉 abc 和 xyz 之間的內容」
    if ((m = t.match(new RegExp(`^(?:刪除|刪掉|去掉|移除)(?:在)?${ORD}(.+?)(?:跟|和|與|及)(.+?)(?:的)?(?:中間|之間)(?:的)?(.*)$`)))) {
      const ra = locate(el, m[2], ordOf(m[1]) || "first");
      if (!ra) return { id: "editDelete", msg: notFound(m[2]) };
      if (ra.err) return { id: "editDelete", msg: { fail: ra.err } };
      const rest = el.value.slice(ra.end).toLowerCase(), cb = candidatesOf(m[3]).map((x) => [x, rest.indexOf(x.toLowerCase())]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1])[0];
      if (!cb) return { id: "editDelete", msg: notFound(m[3]) };
      const a = ra.end, b = ra.end + cb[1], mid = el.value.slice(a, b), what = clean(m[4] || "");
      let nmid;
      if (/^(空格|空白|空白鍵|空格鍵|space)$/.test(what)) nmid = mid.replace(/\s+/g, "");
      else if (!what || /^(內容|東西|字|文字|所有|全部|部分)$/.test(what)) nmid = "";
      else { const i = mid.toLowerCase().indexOf(what.toLowerCase()); if (i < 0) return { id: "editDelete", msg: notFound(what) }; nmid = mid.slice(0, i) + mid.slice(i + what.length); }
      if (nmid === mid) return { id: "editDelete", msg: { fail: `${q(m[2])}和${q(m[3])}中間沒有${what ? q(what) : "內容"}` } };
      replaceRange(el, a, b, nmid);
      return { id: "editDelete", msg: `已刪除${q(m[2])}和${q(m[3])}中間的${what || "內容"}${now()}` };
    }
    if (/^(?:刪除|刪掉|去掉|移除)(?:所有的?|全部的?)?(?:空格|空白)$/.test(t)) {
      const v = el.value, nv = v.replace(/\s+/g, "");
      if (nv === v) return { id: "editDelete", msg: { fail: "輸入欄裡沒有空格" } };
      setCaret(el, 0, v.length); replaceRange(el, 0, v.length, nv);
      return { id: "editDelete", msg: `已刪除所有空格${now()}` };
    }
    // 3) 某段前／後插入：「在 abc 後面輸入 123」「在第二個 0 前面加上 9」
    if ((m = t.match(new RegExp(`^在${ORD}(.+?)(?:的)?(前面|前方|之前|前|後面|後方|之後|後)${INS}(.+)$`)))) {
      const r = locate(el, m[2], ordOf(m[1])), txt = clean(m[4]);
      if (!r) return { id: "editInsert", msg: notFound(m[2]) };
      if (r.err) return { id: "editInsert", msg: { fail: r.err } };
      const pos = /前/.test(m[3]) ? r.start : r.end; replaceRange(el, pos, pos, txt);
      return { id: "editInsert", msg: `已在${q(m[2])}${/前/.test(m[3]) ? "前面" : "後面"}輸入${q(txt)}${now()}${many(r, m[1])}` };
    }
    // 3b) 動詞在前：「輸入 6 在 0 後面」
    if ((m = t.match(new RegExp(`^${INS}(.+?)在${ORD}(.+?)(?:的)?(前面|前方|之前|前|後面|後方|之後|後)$`)))) {
      const r = locate(el, m[3], ordOf(m[2])), txt = clean(m[1]);
      if (!r) return { id: "editInsert", msg: notFound(m[3]) };
      if (r.err) return { id: "editInsert", msg: { fail: r.err } };
      const pos = /前/.test(m[4]) ? r.start : r.end; replaceRange(el, pos, pos, txt);
      return { id: "editInsert", msg: `已在${q(m[3])}${/前/.test(m[4]) ? "前面" : "後面"}輸入${q(txt)}${now()}${many(r, m[2])}` };
    }
    // 4) 取代：「把 6020 改成 1123」「將最後一個 0 換成 8」
    if ((m = t.match(new RegExp(`^(?:把|將)?${ORD}(.+?)(?:改成|換成|改為|換為|替換成|取代為|取代成|變成|更正為|更正成)(.+)$`)))) {
      const r = locate(el, m[2], ordOf(m[1])) || phonLocate(el, m[2], ordOf(m[1])), txt = clean(m[3]);
      if (!r) return { id: "editReplace", msg: notFound(m[2]) };
      if (r.err) return { id: "editReplace", msg: { fail: r.err } };
      replaceRange(el, r.start, r.end, txt);
      return { id: "editReplace", msg: `已把${q(r.phon ? r.x : m[2])}改成${q(txt)}${r.phon ? `（聽到「${m[2]}」，依發音判斷是「${r.x}」）` : ""}${now()}${many(r, m[1])}` };
    }
    // 5) 刪除 N 個字：「刪除最後 3 個字」「往前刪 2 個字」「刪除後面 2 個字」
    if ((m = t.match(new RegExp(`^(?:刪除|刪掉|往前刪|往後刪|退格|刪)(最後|前面|後面|游標前|游標後)?(${NUMC})個?(?:字|字元|字母|數字|位|碼)$`)))) {
      const n = toNum(m[2]), caret = el.selectionStart ?? el.value.length;
      if (!(n > 0)) return null;
      const fwd = /後面|游標後/.test(m[1] || "") || /^往後刪/.test(t);
      const end = /最後/.test(m[1] || "") ? el.value.length : caret;
      const [a, b] = fwd ? [caret, Math.min(el.value.length, caret + n)] : [Math.max(0, end - n), end];
      if (a === b) return { id: "editDelete", msg: { fail: "沒有可刪除的字" } };
      replaceRange(el, a, b, "");
      return { id: "editDelete", msg: `已刪除 ${b - a} 個字${now()}` };
    }
    // 6) 刪除一段範圍：「刪除從 abc 到 xyz」
    if ((m = t.match(/^(?:刪除|刪掉)從(.+?)到(.+)$/))) {
      const ra = locate(el, m[1], "first"); if (!ra) return { id: "editDelete", msg: notFound(m[1]) };
      const tail = el.value.slice(ra.start).toLowerCase(), cb = candidatesOf(m[2]).map((x) => [x, tail.indexOf(x.toLowerCase(), ra.end - ra.start)]).find(([, i]) => i >= 0);
      if (!cb) return { id: "editDelete", msg: notFound(m[2]) };
      replaceRange(el, ra.start, ra.start + cb[1] + cb[0].length, "");
      return { id: "editDelete", msg: `已刪除從${q(m[1])}到${q(m[2])}${now()}` };
    }
    // 7) 刪除選取範圍：已選取時說「刪除」
    if (/^(刪除|刪掉|刪除選取|刪除選取的(文字|內容)?)$/.test(t) && el.selectionStart !== el.selectionEnd && el.selectionStart != null) {
      replaceRange(el, el.selectionStart, el.selectionEnd, "");
      return { id: "editDelete", msg: `已刪除選取的文字${now()}` };
    }
    // 8) 刪除指定內容：「刪除 6020」「刪除前面的 0」「刪掉第二個 1」
    if ((m = t.match(new RegExp(`^(?:刪除|刪掉|去掉|移除|刪(?![除掉]))${ORD}(.+)$`))) && !/^(全部|上一句|所有|選取.*)$/.test(m[2])) {
      const r = locate(el, m[2], ordOf(m[1]) || "last") || phonLocate(el, m[2], ordOf(m[1]) || "last");
      if (!r) return { id: "editDelete", msg: notFound(m[2]) };
      if (r.err) return { id: "editDelete", msg: { fail: r.err } };
      replaceRange(el, r.start, r.end, "");
      return { id: "editDelete", msg: `已刪除${q(r.phon ? r.x : m[2])}${r.phon ? `（聽到「${m[2]}」，依發音判斷是「${r.x}」）` : ""}${now()}${r.count > 1 ? `（共 ${r.count} 處，刪了第 ${r.k + 1} 處）` : ""}` };
    }
    // 9) 游標：「移到開頭」「移到結尾」「移到 abc 後面」「往左 3 個字」
    if ((m = t.match(/^(?:游標)?(?:移到|跳到|到|回到)(?:最)?(開頭|前面|最前面|結尾|最後面|後面|最後|末尾)$/))) {
      const pos = /頭|前/.test(m[1]) ? 0 : el.value.length; setCaret(el, pos);
      return { id: "editCaret", msg: `游標已移到${pos ? "結尾" : "開頭"}` };
    }
    if ((m = t.match(new RegExp(`^(?:游標)?(?:移到|跳到|移動到)${ORD}(.+?)(?:的)?(前面|前|後面|後)$`)))) {
      const r = locate(el, m[2], ordOf(m[1]));
      if (!r) return null;                                                // 找不到 → 交給「移到＋名稱」（焦點指令）
      if (r.err) return { id: "editCaret", msg: { fail: r.err } };
      setCaret(el, /前/.test(m[3]) ? r.start : r.end);
      return { id: "editCaret", msg: `游標已移到${q(m[2])}${/前/.test(m[3]) ? "前面" : "後面"}${many(r)}` };
    }
    if ((m = t.match(new RegExp(`^(?:游標)?(?:往|向)(左|右)(?:移)?(?:(${NUMC})(?:個|格)?(?:字|格)?)?$`)))) {
      const n = m[2] ? toNum(m[2]) : 1, c = el.selectionStart ?? el.value.length;
      const pos = Math.max(0, Math.min(el.value.length, c + (m[1] === "左" ? -n : n))); setCaret(el, pos);
      return { id: "editCaret", msg: `游標往${m[1]}移 ${n} 個字` };
    }
    // 10) 選取：「選取全部」「選取 abc」
    if (/^(選取|選擇|反白|全選)(全部|所有|全部文字)?$/.test(t) && /全/.test(t)) { setCaret(el, 0, el.value.length); return { id: "editSelect", msg: "已選取全部文字（可說「刪除」或直接聽寫取代）" }; }
    if ((m = t.match(new RegExp(`^(?:選取|反白)${ORD}(.+)$`)))) {
      const r = locate(el, m[2], ordOf(m[1]));
      if (!r) return { id: "editSelect", msg: notFound(m[2]) };
      if (r.err) return { id: "editSelect", msg: { fail: r.err } };
      setCaret(el, r.start, r.end);
      return { id: "editSelect", msg: `已選取${q(m[2])}${many(r)}（可說「刪除」或「改成 …」）` };
    }
    // 11) 選取後「改成 xxx」
    if ((m = t.match(/^(?:改成|換成|改為|取代為)(.+)$/)) && el.selectionStart !== el.selectionEnd) {
      const txt = clean(m[1]); replaceRange(el, el.selectionStart, el.selectionEnd, txt);
      return { id: "editReplace", msg: `已改成${q(txt)}${now()}` };
    }
    // 12) 文字的復原／重做（只在聽寫中；其他時候「復原」是還原設定）
    if (inDictation && /^(復原|還原|撤銷|undo|復原上一步)$/.test(t)) { el.focus(); const ok = document.execCommand("undo"); return { id: "editUndo", msg: ok ? `已復原上一步編輯${now()}` : { fail: "沒有可復原的編輯" } }; }
    if (inDictation && /^(重做|取消復原|redo)$/.test(t)) { el.focus(); const ok = document.execCommand("redo"); return { id: "editRedo", msg: ok ? `已重做${now()}` : { fail: "沒有可重做的編輯" } }; }
    return null;
  }
  const isSecret = (el) => !!el && el.tagName === "INPUT" && (el.type === "password" || /password|passwd|pwd/i.test(el.autocomplete || ""));
  function handleDictation(raw, n) {
    if (/^(結束聽寫|停止聽寫|離開聽寫|聽寫結束|完成聽寫|結束輸入|stopdictation)$/.test(n)) return { id: "dictEnd", msg: stopDictation() };
    if (!dictEl || !document.contains(dictEl)) return { id: "dictEnd", msg: stopDictation("輸入欄已消失，結束聽寫") };
    if (/^(刪除|刪掉|刪除上一句|退格|backspace|undo)$/.test(n)) return { id: "dictDel", msg: deleteLast(dictEl) ? "已刪除上一句" : "沒有可刪除的內容" };
    // 「刪除前面的6020」「刪掉最後的abc」「去掉 1123」→ 刪除輸入欄中指定的內容（前面＝第一個，其餘＝最後一個）
    const dm = n.match(/^(刪除|刪掉|去掉|刪)(最前面的|前面的|開頭的|最後面的|後面的|最後的|結尾的)?(.+)$/);
    if (dm && !/^(全部|上一句)$/.test(dm[3]) && "value" in dictEl) {
      const v = dictEl.value, x = dm[3], front = /前|開頭/.test(dm[2] || "");
      const lower = v.toLowerCase(), idx = front ? lower.indexOf(x) : lower.lastIndexOf(x);
      if (idx < 0) return { id: "dictDelText", msg: { fail: `輸入欄裡找不到「${isSecret(dictEl) ? "…" : x}」` } };
      dictEl.focus(); dictEl.setSelectionRange(idx, idx + x.length);
      if (!document.execCommand("delete")) { dictEl.setRangeText("", idx, idx + x.length, "end"); dictEl.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" })); }
      return { id: "dictDelText", msg: isSecret(dictEl) ? `已刪除 ${x.length} 個字元` : `已刪除「${x}」` };
    }
    if (/^(清除全部|全部清除|全部刪除|清空)$/.test(n)) {
      if ("value" in dictEl) { dictEl.select(); document.execCommand("delete") || (dictEl.value = ""); } dictHist = [];
      return { id: "dictClear", msg: "已清空輸入欄" };
    }
    if (/^(送出|按enter|按下enter|enter|確認送出|搜尋|開始搜尋|送出搜尋)$/.test(n)) { stopDictation(); return { id: "enter", msg: pressEnter() }; }
    if (/^(換行|下一行|newline)$/.test(n)) { insertText(dictEl, "\n"); dictHist.push("\n"); return { id: "dictText", msg: "已換行" }; }
    if (/^(輸入|打字|鍵入|type)$/.test(n)) return { id: "dictHint", msg: { fail: "要輸入什麼？請直接說出內容（聽寫中不用加「輸入」）" } };
    let text = raw.trim();
    PUNCT.forEach(([re, p]) => { text = text.replace(re, p); });
    if (!text) return null;
    insertText(dictEl, text); dictHist.push(text);
    return { id: "dictText", msg: isSecret(dictEl) ? `已輸入 ${[...text].length} 個字元（密碼欄不顯示內容）` : `已輸入：${text}` };
  }

  /* ─────────── 影片／音訊與滑桿 ─────────── */
  // 「結束天線」「結束提醒」：結束／停止／離開／完成 + 兩個字，聲母是 t、x（ting xie）→ 結束聽寫
  function txLike(w) {
    if (!/^[\u4e00-\u9fff]{2}$/.test(w) || !window.__A11Y_PINYIN) return false;
    const s = sylls(w);
    return /^t/.test(s[0]) && /^x/.test(s[1]);
  }
  function endLike(n) {
    const m = n.match(/^(結束|停止|離開|完成)([\u4e00-\u9fff]{2})$/);
    return !!m && txLike(m[2]);
  }
  // 縮圖上的滑鼠預覽（YouTube 的 inline preview 等，靜音自動播放）不算
  const PREVIEW_SEL = "ytd-video-preview,#video-preview,#inline-preview-player,ytd-moving-thumbnail-renderer,[id*=inline-preview],[class*=inline-preview],[class*=hover-preview],[class*=preview-player]";
  function activeMedia() {
    const ok = (v) => (v.currentSrc || v.src || v.readyState > 0) && !v.closest(PREVIEW_SEL);
    const main = document.querySelector("#movie_player video, .html5-main-video");   // YouTube 主播放器
    if (main && ok(main)) return main;
    const all = [...document.querySelectorAll("video, audio")].filter(ok);
    const area = (v) => { const r = v.getBoundingClientRect(); return Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) * Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)); };
    // 有聲音在播放的最優先；其次畫面上最大的（靜音的小預覽不會蓋過主影片）
    const rank = (v) => (!v.paused && !v.ended && !v.muted ? 1e9 : 0) + area(v) + (!v.paused && !v.ended ? 1 : 0);
    return all.sort((a, b) => rank(b) - rank(a))[0] || null;
  }
  const NO_MEDIA = { fail: "這個頁面沒有影片或音訊" };
  const pct = (v) => `${Math.round(v * 100)}%`;
  function volSet(v) {
    const m = activeMedia(); if (!m) return NO_MEDIA;
    v = Math.max(0, Math.min(1, Math.round(v * 100) / 100));
    m.volume = v; if (v > 0 && m.muted) m.muted = false;
    return `音量 ${pct(v)}`;
  }
  function volStep(d) {
    const m = activeMedia(); if (!m) return NO_MEDIA;
    const base = m.muted ? 0 : m.volume;
    if (d > 0 && base >= 1) return { fail: "音量已是最大（100%）" };
    if (d < 0 && base <= 0) return { fail: "音量已是 0（靜音）" };
    return volSet(base + d);
  }
  function mediaMute(on) {
    const m = activeMedia(); if (!m) return NO_MEDIA;
    m.muted = on; if (!on && m.volume === 0) m.volume = 0.5;
    return on ? "已靜音" : `已取消靜音（音量 ${pct(m.volume)}）`;
  }
  // play=true 播放／繼續；false 暫停。沒有影片時回傳 null，讓呼叫端顯示原本的訊息
  function mediaToggle(play) {
    const m = activeMedia(); if (!m) return null;
    if (play) { if (!m.paused) return "影片已在播放"; const r = m.play(); if (r && r.catch) r.catch(() => status("瀏覽器不允許自動播放：請點一下影片的播放鍵", "warn")); return "播放影片"; }
    if (m.paused) return { fail: "影片已經是暫停狀態" };
    m.pause(); return "已暫停影片";
  }
  function mediaSeek(sec) {
    const m = activeMedia(); if (!m) return NO_MEDIA;
    const end = isFinite(m.duration) ? m.duration : Infinity;
    m.currentTime = Math.max(0, Math.min(end, m.currentTime + sec));
    const t = Math.floor(m.currentTime);
    return `${sec > 0 ? "快轉" : "倒退"} ${Math.abs(sec)} 秒（${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}）`;
  }
  // 擴充功能重新載入後，沒重新整理的分頁裡的舊程式會和擴充功能斷線（chrome.runtime 失效）：
  // 這時切換分頁、視窗全螢幕、儲存設定都做不到，要提示使用者重新整理這個分頁。
  const ctxAlive = () => { try { return !!chrome.runtime?.id; } catch (e) { return false; } };
  const STALE_MSG = "擴充功能已重新載入：請重新整理這個分頁（按 ⌘R 或 F5，或說「重新整理」）才能使用全部功能";
  let stale = false;
  function checkStale() {
    if (stale || ctxAlive()) return stale;
    stale = true; status(STALE_MSG, "warn"); feedback("擴充功能已重新載入，請重新整理這個分頁");
    return true;
  }
  function switchTab(o) {
    if (checkStale()) return { fail: STALE_MSG };
    try {
      chrome.runtime.sendMessage({ type: "voice-switch-tab", ...o }, (r) => {
        if (chrome.runtime.lastError || !r) return status("無法切換分頁（請重新載入擴充功能）", "warn");
        if (!r.ok) { status(r.msg || "找不到符合的分頁", "warn"); feedback(r.msg || "找不到符合的分頁"); }
      });
    } catch (e) { return { fail: ctxAlive() ? "無法切換分頁" : STALE_MSG }; }
    return o.q ? `正在切換到「${o.q}」分頁…` : `切換到${o.dir > 0 ? "下" : "上"}一個分頁`;
  }
  // 分頁標題與說出的名稱相符程度：說出的字有幾成出現在標題或網址（「政大圖書館」對「國立政治大學圖書館」＝ 100%）
  function tabScore(q) {
    const t = norm(document.title + " " + location.hostname), w = [...norm(q)].filter((c) => !/[的頁面分]/.test(c));
    if (!w.length) return 0;
    if (t.includes(norm(q))) return 2;
    return w.filter((c) => t.includes(c)).length / w.length;
  }
  /* 影片全螢幕：瀏覽器只在真的滑鼠／鍵盤操作後才允許 requestFullscreen，語音觸發的點擊會被拒絕。
   * 改成「影片鋪滿整個網頁」＋「請背景頁把 Chrome 視窗切成全螢幕」，效果等同全螢幕播放。 */
  let fs = null;
  const fsActive = () => !!fs && document.contains(fs.box);
  // 只顯示影片播放器（含控制列）與本擴充的面板，其他全部隱藏；播放器的上層元素取消 transform／contain，
  // 否則 YouTube 的頁首、側欄會疊在影片上（上層建立的堆疊環境讓 z-index 無效）。
  const FS_CSS = `html.a11y-vfs,html.a11y-vfs body{background:#000!important;overflow:hidden!important}
html.a11y-vfs body *{visibility:hidden!important}
html.a11y-vfs .a11y-vfs-box,html.a11y-vfs .a11y-vfs-box *,html.a11y-vfs #a11y-voice-host,html.a11y-vfs #a11y-helper-host{visibility:visible!important}
html.a11y-vfs .a11y-vfs-anc{transform:none!important;filter:none!important;contain:none!important;will-change:auto!important;perspective:none!important;backdrop-filter:none!important;overflow:visible!important;clip-path:none!important;mask:none!important;z-index:2147483600!important}
html.a11y-vfs .a11y-vfs-box{position:fixed!important;inset:0!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;min-width:0!important;margin:0!important;padding:0!important;transform:none!important;z-index:2147483640!important;background:#000!important}
html.a11y-vfs .a11y-vfs-fill{position:absolute!important;inset:0!important;left:0!important;top:0!important;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;margin:0!important;transform:none!important}
html.a11y-vfs .a11y-vfs-box video{width:100%!important;height:100%!important;left:0!important;top:0!important;object-fit:contain!important}
html.a11y-vfs video.a11y-vfs-box{object-fit:contain!important}`;
  function enterFullscreen() {
    const v = activeMedia();
    if (!v || v.tagName !== "VIDEO") return { fail: "這個頁面沒有影片" };
    if (fsActive()) return { fail: "已經是全螢幕（說「離開全螢幕」還原）" };
    const box = v.closest(".html5-video-player,#movie_player,[class*=video-player],[class*=VideoPlayer],[class*=player-container]") || v.parentElement || v;
    let st = document.getElementById("a11y-vfs-style");
    if (!st) { st = document.createElement("style"); st.id = "a11y-vfs-style"; st.textContent = FS_CSS; (document.head || document.documentElement).appendChild(st); }
    const anc = [];
    for (let e = box.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) { e.classList.add("a11y-vfs-anc"); anc.push(e); }
    box.classList.add("a11y-vfs-box");
    // 影片與播放器之間的包裝層（YouTube 的 .html5-video-container 本身高度是 0）也要撐滿，否則影片高度會變成 0（全黑）
    const fill = [];
    if (box !== v) for (let e = v; e && e !== box; e = e.parentElement) { e.classList.add("a11y-vfs-fill"); fill.push(e); }
    document.documentElement.classList.add("a11y-vfs");
    fs = { box, v, anc, fill, y: scrollY };
    try { chrome.runtime.sendMessage({ type: "voice-window", state: "fullscreen" }, () => void chrome.runtime.lastError); } catch (e) {}
    if (!ctxAlive()) { checkStale(); return "影片已鋪滿網頁；但擴充功能已重新載入，Chrome 視窗無法切成全螢幕：請重新整理這個分頁"; }
    [50, 400, 900].forEach((t) => setTimeout(() => dispatchEvent(new Event("resize")), t));   // 讓 YouTube 依新尺寸重排影片與控制列
    return "已全螢幕播放（說「離開全螢幕」或按 Esc 還原）";
  }
  function exitFullscreen() {
    if (!fsActive()) { fs = null; document.documentElement.classList.remove("a11y-vfs"); return { fail: "目前不是全螢幕" }; }
    fs.box.classList.remove("a11y-vfs-box"); fs.anc.forEach((e) => e.classList.remove("a11y-vfs-anc")); (fs.fill || []).forEach((e) => e.classList.remove("a11y-vfs-fill"));
    document.documentElement.classList.remove("a11y-vfs");
    const y = fs.y; fs = null;
    try { chrome.runtime.sendMessage({ type: "voice-window", state: "restore" }, () => void chrome.runtime.lastError); } catch (e) {}
    [50, 400].forEach((t) => setTimeout(() => dispatchEvent(new Event("resize")), t));
    setTimeout(() => scrollTo(0, y), 60);
    return "已離開全螢幕";
  }
  addEventListener("keydown", (e) => { if (e.key === "Escape" && fsActive()) exitFullscreen(); }, true);
  let lastSlider = null;
  const isSlider = (el) => !!el && el.nodeType === 1 && el.matches("input[type=range],[role=slider]");
  const isVolumeSlider = (el) => /音量|volume/i.test((el.getAttribute("aria-label") || "") + " " + (el.title || "") + " " + (el.className || "")) || !!el.closest?.("[class*=volume]");
  function sliderVals(el) {
    if (el.tagName === "INPUT") return { min: +el.min || 0, max: el.max === "" ? 100 : +el.max, now: +el.value, step: el.step === "any" || !el.step ? 0 : +el.step };
    return { min: +(el.getAttribute("aria-valuemin") ?? 0), max: +(el.getAttribute("aria-valuemax") ?? 100), now: +(el.getAttribute("aria-valuenow") ?? 0), step: 0 };
  }
  const sliderText = (el) => (isVolumeSlider(el) && activeMedia() ? `音量 ${pct(activeMedia().muted ? 0 : activeMedia().volume)}` : el.getAttribute("aria-valuetext") || String(sliderVals(el).now));
  function sliderKey(el, key) {
    for (const type of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { key, code: key, keyCode: { ArrowRight: 39, ArrowLeft: 37, Home: 36, End: 35 }[key], bubbles: true, cancelable: true }));
  }
  // dir=±1 調大／調小（全範圍的 10%）；dir=0 時調到 target（0–100 視為百分比）
  function sliderAdjust(dir, target, amt) {
    const a = document.activeElement;
    const el = isSlider(a) && !isOwn(a) ? a : lastSlider && document.contains(lastSlider) ? lastSlider : null;
    if (!el) {
      if (activeMedia()) return dir ? volStep(dir * (amt || 10) / 100) : volSet(target / 100);   // 沒選滑桿但頁面有影片 → 調音量
      return { fail: "請先選到滑桿（例如說「顯示編號」再說「點 5」）" };
    }
    if (isVolumeSlider(el) && activeMedia()) return dir ? volStep(dir * (amt || 10) / 100) : volSet(target / 100);
    const v = sliderVals(el), span = v.max - v.min || 100;
    let want = dir ? v.now + dir * Math.max(v.step || 0, span * (amt || 10) / 100) : v.min + span * Math.max(0, Math.min(100, target)) / 100;
    if (v.step) want = v.min + Math.round((want - v.min) / v.step) * v.step;
    want = Math.max(v.min, Math.min(v.max, want));
    if (el.tagName === "INPUT") {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(want));
      el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el.focus({ preventScroll: true });
      if (!dir && want <= v.min) sliderKey(el, "Home");
      else if (!dir && want >= v.max) sliderKey(el, "End");
      else for (let i = 0, last = NaN; i < 100; i++) {           // 自訂滑桿：用方向鍵一步步調，直到到達或不再變化
        const now = sliderVals(el).now;
        if ((want > v.now ? now >= want : now <= want) || now === last) break;
        last = now; sliderKey(el, want > v.now ? "ArrowRight" : "ArrowLeft");
      }
    }
    lastSlider = el;
    return `「${labelOf(el)}」已調到 ${sliderText(el)}`;
  }

  /* ═════════════════════ 指令表 ═════════════════════ */
  const T = (n) => CORE.getState().text;
  /* ─────────── v0.9：給視障者的「位置、操作、列出」 ─────────── */
  const focused = () => { const a = document.activeElement; return a && a !== document.body && !isOwn(a) ? a : null; };
  function whereAmI() {
    const el = focused();
    if (!el) return { fail: "目前沒有焦點項目。可說「下一個」移到第一個項目，或說「列出按鈕」" };
    flash(el);
    return G ? `${G.brief(el)}。${G.whereText(el, 2)}。${G.howText(el)}` : `焦點：「${labelOf(el)}」`;
  }
  function howToUse() {
    const el = focused();
    if (!el) return { fail: "目前沒有焦點項目" };
    flash(el);
    return G ? `${G.brief(el)}：${G.howText(el) || "這個項目不能操作"}` : `「${labelOf(el)}」`;
  }
  const LIST_KIND = {
    按鈕: (el) => /^(BUTTON)$/.test(el.tagName) || el.getAttribute("role") === "button" || (el.tagName === "INPUT" && /^(button|submit|reset|image)$/i.test(el.type)),
    連結: (el) => el.tagName === "A" && el.getAttribute("role") !== "button",
    欄位: (el) => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !/^(button|submit|reset|image)$/i.test(el.type || ""),
    項目: () => true
  };
  let listing = null;   // { kind, list, from }
  function listItems(kindWord) {
    const kind = LIST_KIND[kindWord] ? kindWord : "項目";
    const all = clickables(true).filter(LIST_KIND[kind]);
    if (!all.length) return { fail: `畫面上沒有${kind}。可說「向下捲動」後再列出` };
    listing = { kind, list: all, from: 0 };
    showNumbers(all);
    return speakPage();
  }
  function speakPage() {
    if (!listing) return { fail: "請先說「列出按鈕」或「列出連結」" };
    const { list, from, kind } = listing;
    const part = list.slice(from, from + 8);
    if (!part.length) { return { fail: `${kind}已經列完了，共 ${list.length} 個` }; }
    listing.from += part.length;
    const words = part.map((el, i) => `${from + i + 1}，${G ? G.nameOf(el) || "沒有名稱" : labelOf(el)}`).join("；");
    const more = listing.from < list.length ? `。還有 ${list.length - listing.from} 個，說「繼續」聽下去` : "";
    return `畫面上有 ${list.length} 個${kind}：${words}${more}。說「點」加編號就能按下，例如「點 1」`;
  }
  const CMDS = [
    { id: "whereAmI", re: /^(這是哪裡|這裡是哪裡|我在哪裡?|現在在哪裡?|目前位置|焦點在哪裡?|目前焦點|唸出焦點|whereami)$/, run: () => whereAmI() },
    { id: "howTo", re: /^(這個)?(怎麼用|怎麼操作|要怎麼按|怎麼按|如何操作)(這個)?$/, run: () => howToUse() },
    { id: "list", re: /^(列出|唸出|念出|讀出|有哪些|畫面上有哪些|這裡有哪些)(畫面上的?|這裡的?|所有的?)?(按鈕|連結|欄位|項目|可以按的(東西)?)$/, run: (m) => listItems(m[3] === "可以按的" || m[3]?.startsWith("可以按") ? "項目" : m[3]) },
    { id: "listMore", re: /^(繼續|繼續列出|還有呢|還有哪些|下一組|下面幾個)$/, run: () => (listing && listing.from < listing.list.length ? speakPage() : null) },
    { id: "help", re: /^(說明|幫助|有哪些指令|指令(列表|清單)?|我可以說什麼|你可以做什麼|help|whatcanisay)$/, run: () => { openSection("help"); return "已顯示指令清單"; } },
    // 較口語的問法：「告訴我你可以說的指令」「有什麼指令可以用」「怎麼用」「使用說明」（不吃掉以點擊、輸入開頭的指令）
    { id: "help", re: /^(?!點|按|打開|開啟|前往|移到|輸入|打字)(?=.*(指令|命令|口令|說明|幫助|怎麼用|如何使用|怎麼操作|可以說什麼|能說什麼|可以做什麼|能做什麼)).*(指令|命令|口令|說明|幫助|用|操作|什麼)$/, run: () => { openSection("help"); return "已顯示指令清單"; } },
    { id: "sleep", re: /^(休眠|語音休眠|暫停聆聽|先不要聽|去睡覺|gotosleep)$/, run: () => { sleeping = true; renderMode(); return "已休眠：說「開始聆聽」喚醒"; } },
    { id: "voiceOff", re: /^(關閉語音(操作|控制)?|停止聆聽|結束語音(操作)?|stoplistening|turnoffvoice)$/, run: () => { setTimeout(() => stopVoice(true), 50); return "已關閉語音操作"; } },
    { id: "taskStart", re: /^(開始任務|任務開始|starttask)$/, run: () => taskStart() },
    { id: "taskEnd", re: /^(結束任務|完成任務|任務結束|任務完成|endtask)$/, run: () => taskEnd() },
    { id: "misfire", re: /^(不對|錯了|剛剛錯了|剛才錯了|誤觸發|不是這個|不是這樣)$/, run: () => markMisfire(true) },
    { id: "undo", re: /^(復原|撤銷|還原上一步|上一步|undo)$/, run: () => undo() },
    // 朗讀
    { id: "readSel", re: /^(朗讀|唸|念|讀)(出)?(選取|選擇|反白|選起來|選的)(的)?(文字|內容|部分)?$|^(朗讀|唸出來|讀出來)$|^readselection$/, run: () => (readSelection() ? "開始朗讀選取文字" : { fail: "沒有選取文字：請先反白要朗讀的文字" }) },
    { id: "readPage", re: /^(朗讀|唸|念|讀)(這頁|整頁|頁面|本頁|網頁|主要內容|全文|內容)$|^readpage$/, run: () => (speakLong(mainText(), "page") ? "開始朗讀頁面主要內容" : { fail: "沒有可朗讀的內容" }) },
    { id: "ttsPause", re: /^(暫停|暫停朗讀|暫停播放|先暫停|pause)$/, run: () => (ttsPause() ? "已暫停朗讀" : mediaToggle(false) || { fail: "目前沒有正在朗讀" }) },
    { id: "ttsResume", re: /^(繼續|繼續朗讀|繼續播放|恢復朗讀|接著唸|resume|continue)$/, run: () => (ttsResume() ? "繼續朗讀" : mediaToggle(true) || { fail: "目前沒有暫停的朗讀" }) },
    // 影片／音訊（YouTube 等）：音量、靜音、播放、快轉倒退；作用在正在播放或畫面上最大的影片
    { id: "volUp", re: /^(音量|聲音)(調大|調高|加大|放大|提高|增加|大一點|大聲一點|再大一點|開大|轉大)$|^(調大|調高|加大|提高|增加|開大)(音量|聲音)$|^大聲一點$/, run: () => volStep(0.1) },
    { id: "volDown", re: /^(音量|聲音)(調小|調低|減少|降低|縮小|小一點|小聲一點|再小一點|關小|轉小)$|^(調小|調低|降低|減少|關小)(音量|聲音)$|^小聲一點$/, run: () => volStep(-0.1) },
    { id: "volSet", re: new RegExp(`^把?(音量|聲音)(調到|調成|設為|設成|設定為?|改成|改為|到)(百分之)?${NUM}(%|趴|percent)?$`), run: (m) => volSet(toNum(m[4]) / 100) },
    { id: "mute", re: /^(靜音|開啟靜音|關閉聲音|關掉聲音|把聲音關掉|聲音關掉|mute)$/, run: () => mediaMute(true) },
    { id: "unmute", re: /^(取消靜音|解除靜音|關閉靜音|打開聲音|開啟聲音|恢復聲音|把聲音打開|聲音打開|unmute)$/, run: () => mediaMute(false) },
    { id: "fsOn", re: /^(全螢幕|全螢幕播放|開啟全螢幕|打開全螢幕|進入全螢幕|切換全螢幕|影片全螢幕|放大影片|fullscreen)$/, run: () => enterFullscreen() },
    { id: "fsOff", re: /^(離開全螢幕|結束全螢幕|關閉全螢幕|退出全螢幕|取消全螢幕|跳出全螢幕|縮小影片|exitfullscreen)$/, run: () => exitFullscreen() },
    { id: "mediaPlay", re: /^(播放|開始播放|播放影片|繼續播放影片|播影片|play)$/, run: () => mediaToggle(true) || { fail: "這個頁面沒有可播放的影片或音訊" } },
    { id: "mediaPause", re: /^(暫停影片|影片暫停|停止影片|暫停音樂)$/, run: () => mediaToggle(false) || { fail: "這個頁面沒有正在播放的影片或音訊" } },
    { id: "seekFwd", re: new RegExp(`^(快轉|往後跳|向後跳|快進)(${NUM}秒(鐘)?)?$`), run: (m) => mediaSeek(m[3] ? toNum(m[3]) : 10) },
    { id: "seekBack", re: new RegExp(`^(倒退|倒轉|後退|往回|回放|往前跳|向前跳)(${NUM}秒(鐘)?)?$`), run: (m) => mediaSeek(-(m[3] ? toNum(m[3]) : 10)) },
    // 選到滑桿後（例如「點 25」）：調大／調小／調到 N
    { id: "sliderUp", re: /^(再)?(調大|調高|往右調|加大|增加)(一點)?$/, run: () => sliderAdjust(1) },
    { id: "sliderDown", re: /^(再)?(調小|調低|往左調|減少|降低)(一點)?$/, run: () => sliderAdjust(-1) },
    { id: "sliderSet", re: new RegExp(`^(調到|調成|設為|設成|設定為?|拉到)(百分之)?${NUM}(%|趴)?$`), run: (m) => sliderAdjust(0, toNum(m[3])) },
    // 「到 10%」「50%」「百分之五十」（一定要有百分比，避免和編號混淆）
    { id: "sliderSet", re: new RegExp(`^到?(?:百分之${NUM}|${NUM}(?:%|趴))$`), run: (m) => sliderAdjust(0, toNum(m[1] || m[2])) },
    // 「音量調大 10%」「調小 20%」：指定幅度
    { id: "volUp", re: new RegExp(`^(音量|聲音)(調大|調高|加大|增加|提高|開大)(百分之)?${NUM}(%|趴)?$`), run: (m) => volStep(toNum(m[4]) / 100) },
    { id: "volDown", re: new RegExp(`^(音量|聲音)(調小|調低|減少|降低|關小)(百分之)?${NUM}(%|趴)?$`), run: (m) => volStep(-toNum(m[4]) / 100) },
    { id: "sliderUp", re: new RegExp(`^(調大|調高|增加|加大)(百分之)?${NUM}(%|趴)?$`), run: (m) => sliderAdjust(1, undefined, toNum(m[3])) },
    { id: "sliderDown", re: new RegExp(`^(調小|調低|減少|降低)(百分之)?${NUM}(%|趴)?$`), run: (m) => sliderAdjust(-1, undefined, toNum(m[3])) },
    // 只說了一半：「音量」「音量鍵」「音量調到」
    { id: "volAsk", re: /^(音量|聲音|音量鍵|音量鈕|音量條|音量調到|音量調整|調整音量|調音量|聲音調到)$/, run: () => (activeMedia() ? { fail: `目前音量 ${pct(activeMedia().muted ? 0 : activeMedia().volume)}：可說「音量調大」、「音量調小」、「音量調到 50」或「靜音」` } : NO_MEDIA) },
    { id: "ttsStop", re: /^(停止朗讀|停止播放|不要唸了|別唸了|不要念了|別念了|安靜|閉嘴|stopreading)$/, run: () => (ttsStop() ? "已停止朗讀" : { fail: "目前沒有在朗讀" }) },
    { id: "stop", re: /^(停|停止|停下來|停一下|stop)$/, run: () => (stopAuto() ? "已停止捲動" : ttsStop() ? "已停止朗讀" : numbersOn ? (hideNumbers(), "已隱藏編號") : { fail: "目前沒有可停止的動作" }) },
    // 文字與色彩（呼叫原本的 commit 流程）
    { id: "textUp", re: /^(放大文字|文字放大|字(體)?(放大|大一點|再大一點)|放大字體|放大|大一點|再大一點|zoomin|biggertext)$/, run: () => (T() >= 4 ? { fail: "文字已是最大（4/4）" } : setOpt({ text: T() + 1 }, `文字大小 ${T() + 1}/4`)) },
    { id: "textDown", re: /^(縮小文字|文字縮小|字(體)?(縮小|小一點)|縮小字體|縮小|小一點|zoomout|smallertext)$/, run: () => (T() <= 0 ? { fail: "文字已是原始大小" } : setOpt({ text: T() - 1 }, `文字大小 ${T() - 1}/4`)) },
    { id: "textReset", re: /^(文字(還原|恢復|原始大小)|原始大小|字體還原|還原文字大小)$/, run: () => setOpt({ text: 0 }, "文字已還原原始大小") },
    { id: "themeOff", re: /^(關閉|取消|停用|關掉)(高對比|深色|暗色|夜間|黑底黃字|色彩主題|主題)(模式|主題)?$|^(還原顏色|顏色還原|原本顏色|原始顏色)$|^(highcontrastoff|turnoffhighcontrast)$/, run: () => setOpt({ theme: "none" }, "已關閉高對比，色彩還原") },
    { id: "themeHC", re: /^(開啟|打開|啟用|切換(成|到)?)?高對比(模式|主題)?$|^(highcontrast|turnonhighcontrast)$/, run: () => setOpt({ theme: "hc" }, "已開啟高對比（白底黑字）") },
    { id: "themeDark", re: /^(開啟|打開|啟用|切換(成|到)?)?(深色|暗色|夜間)(模式|主題)?$|^darkmode$/, run: () => setOpt({ theme: "dark" }, "已切換深色模式") },
    { id: "themeYellow", re: /^(開啟|打開|切換(成|到)?)?黑底黃字(模式)?$/, run: () => setOpt({ theme: "yellow" }, "已切換黑底黃字") },
    { id: "spacingUp", re: /^(增加|加寬|加大|放大)(行距|字距|間距|行高)$/, run: () => setOpt({ spacing: Math.min(2, CORE.getState().spacing + 1) }, "已加寬行距與字距") },
    { id: "spacingOff", re: /^(還原|恢復|取消|縮小)(行距|字距|間距|行高)$/, run: () => setOpt({ spacing: 0 }, "行距已還原") },
    { id: "underlineOn", re: /^(開啟|顯示|加上)?連結(加)?底線$/, run: () => setOpt({ underline: true }, "連結已加底線") },
    { id: "underlineOff", re: /^(關閉|取消|移除)連結(加)?底線$/, run: () => setOpt({ underline: false }, "已取消連結底線") },
    { id: "bigOff", re: /^(取消|關閉)(放大按鈕|大按鈕|放大點擊範圍)$/, run: () => setOpt({ bigTargets: false }, "已取消放大按鈕") },
    { id: "bigOn", re: /^(放大按鈕|大按鈕|放大點擊範圍)$/, run: () => setOpt({ bigTargets: true }, "已放大按鈕與連結點擊範圍") },
    { id: "motionOff", re: /^(停止|關閉)(動畫|轉場|動態效果)$/, run: () => setOpt({ noMotion: true }, "已停止動畫") },
    { id: "rgLine", re: /^(開啟|打開|切換(成|到)?)?(單行)?(文字)?螢光筆$/, run: () => setOpt({ readingGuide: "line" }, "已開啟單行文字螢光筆") },
    { id: "rgRuler", re: /^(開啟|打開|切換(成|到)?)?(整條)?閱讀尺$/, run: () => setOpt({ readingGuide: "ruler" }, "已開啟整條閱讀尺") },
    { id: "rgOff", re: /^(關閉|取消|停用)(單行)?(文字)?(螢光筆|閱讀尺|閱讀導引|滑鼠閱讀導引)$/, run: () => setOpt({ readingGuide: "none" }, "已關閉滑鼠閱讀導引") },
    // 一鍵模式
    { id: "presetElder", re: /^(長者|低視力|老人|大字高對比)(模式)?$/, run: () => preset("elder") },
    { id: "presetSR", re: /^(螢幕閱讀器|報讀)(修復|模式)$/, run: () => preset("screenreader") },
    { id: "presetReading", re: /^閱讀(友善)?模式$/, run: () => preset("reading") },
    { id: "presetMotor", re: /^(手部|鍵盤|手部與鍵盤|大按鈕)(操作)?模式$/, run: () => preset("motor") },
    { id: "presetReset", re: /^(還原全部|全部還原|恢復網站原樣|恢復原樣|重設全部|全部重設)$/, run: () => { askConfirm("將還原全部視覺設定與報讀修復，確定嗎？", () => status(preset("reset"), "ok")); return "等待確認：還原全部"; } },
    // 移動語音面板（避免遮住網頁）：「面板移到左下」「把面板往左」「移開面板」「面板歸位」
    { id: "barMove", re: /^把?(語音)?(面板|語音列|語音框|控制列)(移|移動|搬|放|停)(到|去|在)?(左上|右上|左下|右下|左邊|右邊|上面|下面|上方|下方|左側|右側|中間|中央)(角|角落)?去?$/, run: (m) => moveBarTo(m[5]) },
    { id: "barStep", re: /^把?(語音)?(面板|語音列|語音框|控制列)(往|向)(左|右|上|下)(移動?|移一點|一點|移)?$/, run: (m) => moveBarStep(m[4]) },
    { id: "barStep", re: /^(往|向)(左|右|上|下)(移動?|移一點|推|搬)?(語音)?(面板|語音列|語音框|控制列)$/, run: (m) => moveBarStep(m[2]) },
    { id: "barAway", re: /^把?(語音)?(面板|語音列|語音框|控制列)(移開|讓開|閃開|移走)$|^(移開|讓開)(語音)?(面板|語音列|語音框|控制列)$/, run: () => moveBarAway() },
    // 面板大小：整體縮放（文字與按鈕一起變大）與寬高
    { id: "barZoomIn", re: /^把?(語音)?(面板|語音列|語音框|控制列)(放大|變大|大一點|再大一點|字放大)$|^放大(語音)?(面板|語音列|語音框|控制列)$/, run: () => zoomBar(1) },
    { id: "barZoomOut", re: /^把?(語音)?(面板|語音列|語音框|控制列)(縮小|變小|小一點|再小一點|字縮小)$|^縮小(語音)?(面板|語音列|語音框|控制列)$/, run: () => zoomBar(-1) },
    { id: "barSizeReset", re: /^(語音)?(面板|語音列|語音框|控制列)(還原大小|恢復大小|原始大小|大小還原|預設大小)$/, run: () => zoomBar(0) },
    { id: "barWider", re: /^把?(語音)?(面板|語音列|語音框|控制列)(加寬|變寬|寬一點|拉寬)$/, run: () => resizeBar(80, 0) },
    { id: "barNarrower", re: /^把?(語音)?(面板|語音列|語音框|控制列)(變窄|窄一點|縮窄|改窄)$/, run: () => resizeBar(-80, 0) },
    { id: "barTaller", re: /^把?(語音)?(面板|語音列|語音框|控制列)(加高|變高|高一點|拉高|拉長|變長)$/, run: () => resizeBar(0, 100) },
    { id: "barShorter", re: /^把?(語音)?(面板|語音列|語音框|控制列)(變矮|矮一點|縮短|變短|壓低)$/, run: () => resizeBar(0, -100) },
    // 收合／展開面板（＝按標題列的「－」「＋」）；不用「隱藏面板」以免與無障礙工具列混淆
    { id: "barCollapse", re: /^把?(語音)?(面板|語音列|語音框|控制列)(收合|收起來?|摺疊|折疊|縮起來)$|^(收合|收起|摺疊|折疊)(語音)?(面板|語音列|語音框|控制列)$/, run: () => setCollapsed(true) },
    { id: "barExpand", re: /^把?(語音)?(面板|語音列|語音框|控制列)(展開|打開來|拉開)$|^展開(語音)?(面板|語音列|語音框|控制列)$/, run: () => setCollapsed(false) },
    { id: "barCollapse", re: /^(收合|收起來|收和|收穫|手合|收盒)$/, run: () => setCollapsed(true) },
    { id: "barReset", re: /^(語音)?(面板|語音列|語音框|控制列)(歸位|回到原位|還原位置|位置還原|回原位)$/, run: () => { resetBarPos(); return "語音面板已回到右上角"; } },
    { id: "panel", re: /^(開啟|打開|顯示|關閉|隱藏)(無障礙)?(工具列|面板)$|^(無障礙)?工具列$|^無障礙面板$/, run: () => { CORE.togglePanel(); return "已切換無障礙工具列"; } },
    { id: "cmpNative", re: /^(切換|改成|換成|切到|聽)(成|為|到)?(原生|原始|原本)(的)?(網頁|版本|版)$/, run: () => { CORE.compareView("native"); return "已切換為原生網頁（未經插件修復）"; } },
    { id: "cmpPlugin", re: /^(切換|改成|換成|切到|聽)(成|為|到)?(插件|修復後?)(的)?(網頁|版本|版)$/, run: () => { CORE.compareView("plugin"); return "已切換為插件修復後"; } },
    { id: "cmpOpen", re: /^(開啟|打開|關閉)?報讀對照$|^(比較|對照)(原生|原生網頁|插件|有無插件|修復前後)?$/, run: () => { CORE.compareToggle(); return "已切換報讀對照視窗"; } },
    { id: "sim", re: /^(開啟|打開|關閉)?報讀模擬器$/, run: () => { CORE.simToggle(); return CORE.simActive() ? "已開啟報讀模擬器" : "已關閉報讀模擬器"; } },
    // 編號
    { id: "numbersOff", re: /^(隱藏|關閉|取消|清除|不要)(編號|數字|號碼)$|^hidenumbers$/, run: () => { hideNumbers(); return "已隱藏編號"; } },
    { id: "numbersOn", re: /^(顯示|標示|打開|開啟|列出)?(編號|數字|號碼)$|^shownumbers$/, run: () => `已顯示 ${showNumbers()} 個編號，請說編號點擊（例如「點 3」）` },
    // 捲動
    { id: "autoDown", re: /^(開始|持續|自動)(向|往)?下(捲動|捲|滑)?$|^startscrollingdown$/, run: () => { autoScroll(1); return "持續向下捲動，說「停」結束"; } },
    { id: "autoUp", re: /^(開始|持續|自動)(向|往)?上(捲動|捲|滑)?$|^startscrollingup$/, run: () => { autoScroll(-1); return "持續向上捲動，說「停」結束"; } },
    { id: "top", re: /^(捲到|回到|跳到|到|移到)(最上面|最上方|頂端|頂部|最前面|開頭|最上)$|^scrolltotop$/, run: () => { scrollToEdge(true); return "已捲到最上方"; } },
    { id: "bottom", re: /^(捲到|跳到|到|移到)(最下面|最下方|底部|底端|最後面|結尾|最下)$|^scrolltobottom$/, run: () => { scrollToEdge(false); return "已捲到最下方"; } },
    { id: "downBit", re: /^(向|往)?下(捲動|捲|滑動?|移)?一點$/, run: () => { scrollByY(innerHeight * 0.3); return "向下捲動一點"; } },
    { id: "upBit", re: /^(向|往)?上(捲動|捲|滑動?|移)?一點$/, run: () => { scrollByY(-innerHeight * 0.3); return "向上捲動一點"; } },
    { id: "down", re: /^(向|往)下(捲動|卷動|轉動|捲|卷|滑動?|翻)?$|^(捲動|下捲|下滑|捲下去|往下翻頁|向下翻頁|下一屏|scrolldown|pagedown)$/, run: () => { scrollByY(innerHeight * 0.8); return "已向下捲動"; } },
    { id: "up", re: /^(向|往)上(捲動|卷動|轉動|捲|卷|滑動?|翻)?$|^(上捲|上滑|捲上去|往上翻頁|向上翻頁|上一屏|scrollup|pageup)$/, run: () => { scrollByY(-innerHeight * 0.8); return "已向上捲動"; } },
    // 瀏覽與焦點
    { id: "back", re: /^(回上一頁|返回上一頁|回到上一頁|返回|goback)$/, run: () => { history.back(); return "回上一頁"; } },
    { id: "forward", re: /^(前往下一頁|往前一頁|前進|goforward)$/, run: () => { history.forward(); return "前往下一頁"; } },
    { id: "reload", re: /^(重新整理|重新載入|刷新|refresh|reload)$/, run: () => { askConfirm("重新整理會清除未送出的輸入，確定嗎？", () => location.reload()); return "等待確認：重新整理"; } },
    { id: "main", re: /^(跳到|跳至|前往|到)?主要內容$|^skiptomain(content)?$/, run: () => skipToMain() },
    { id: "next", re: /^(下一個|下一項|跳下一個|tab|nextitem)$/, run: () => moveFocus(1) },
    { id: "prev", re: /^(上一個|上一項|跳上一個|shifttab|previousitem)$/, run: () => moveFocus(-1) },
    { id: "enter", re: /^(按enter|按下enter|enter|按確認鍵|按輸入鍵|按下輸入鍵)$/, run: () => pressEnter() },
    { id: "dictation", re: /^(聽寫|開始聽寫|語音輸入|開始輸入|dictation|startdictation)$/, run: () => startDictation() },
    { id: "type", re: /^(輸入|打字|鍵入|type)(.+)$/, run: (m, raw) => {
      const el = document.activeElement;
      if (!el || !isTextField(el) || isOwn(el)) return { fail: "請先移到輸入欄（例如「點擊 搜尋」）" };
      const t = (raw.match(/^(?:請|幫我)?(?:輸入|打字|鍵入|type)\s*[:：]?\s*(.+)$/i) || [, m[2]])[1].trim();
      insertText(el, t); return isSecret(el) ? `已輸入 ${[...t].length} 個字元（密碼欄不顯示內容）` : `已輸入：${t}`;
    } },
    { id: "feedbackOn", re: /^(開啟|打開)語音回饋$/, run: () => { cfg.feedback = true; saveCfg(); syncOpts(); return "已開啟語音回饋"; } },
    { id: "feedbackOff", re: /^(關閉|取消)語音回饋$/, run: () => { cfg.feedback = false; saveCfg(); syncOpts(); return "已關閉語音回饋"; } },
    // 編號點擊（「5」「點 5」「第五個」「按 12 號」）
    { id: "number", re: new RegExp(`^(點擊?|點選|按下?|選擇?|第)?${NUM}(號|個|項)?$`), run: (m) => {
      let k = toNum(m[2]);
      if (numbered.length && k > numbered.length && /^[7七][0-9]+$/.test(m[2]) && toNum(m[2].slice(1)) >= 1 && toNum(m[2].slice(1)) <= numbered.length) k = toNum(m[2].slice(1));
      return clickNumber(k);
    } },
    { id: "focus", re: /^(移到|聚焦(到)?|焦點(移到)?|跳到|移動到)(.+)$/, run: (m) => focusByName(m[4]) },
    { id: "dictEndIdle", re: /^(結束聽寫|停止聽寫|離開聽寫|完成聽寫|聽寫結束)$/, run: () => ({ fail: "目前沒有在聽寫（要輸入文字請先說「聽寫」）" }) },
    // 「搜尋」：焦點在輸入欄時＝送出（按 Enter）；否則按名稱為「搜尋」的按鈕
    { id: "search", re: /^(搜尋|開始搜尋|送出搜尋|搜尋一下|search)$/, run: () => {
      const a = document.activeElement;
      if (a && isTextField(a) && !isOwn(a)) return pressEnter();
      return clickByName("搜尋");
    } },
    // 切換瀏覽器分頁：「切換頁面到政大圖書館」「切到 YouTube 分頁」「下一個分頁」
    { id: "tabNext", re: /^(下一個|下個|右邊的?)(分頁|頁籤)$|^(切換|切)到?下一個分頁$/, run: () => switchTab({ dir: 1 }) },
    { id: "tabPrev", re: /^(上一個|上個|左邊的?)(分頁|頁籤)$|^(切換|切)到?上一個分頁$/, run: () => switchTab({ dir: -1 }) },
    { id: "tabSwitch", re: /^(?:切換|切到|換到|跳到|回到|前往)(?:頁面|分頁|網頁|頁籤)(?:到|至)?(.+)$|^(?:切換到|切到|換到|回到)(.+?)(?:的)?(?:分頁|頁籤|頁面|網頁)$/, run: (m) => switchTab({ q: m[1] || m[2] }) },
    { id: "tabSwitch", re: /^(?:切換到|切到|換到|轉到)(.+)$/, run: (m) => switchTab({ q: m[1] }) },
    { id: "clickWhat", re: /^(點擊|點選|點一下|按一下)$/, run: () => ({ fail: "要點擊什麼？請說「點擊」加名稱，或說「顯示編號」再說數字" }) },
    // 點擊＋名稱（放最後，避免吃掉其他指令）
    { id: "click", re: /^(點擊|點選|點一下|點|按一下|按下|按|打開|開啟|選擇|前往|click|tap|press|open)(.+)$/, run: (m) => clickByName(m[2]) }
  ];
  function preset(name) {
    pushState(); CORE.usePreset(name);
    return `已套用：${CORE.presetLabel(name)}`;
  }
  function parse(n) {
    for (const c of CMDS) {
      const m = n.match(c.re);
      if (!m) continue;
      if (/^(mediaPlay|mediaPause|seekFwd|seekBack|fsOn)$/.test(c.id) && !activeMedia()) continue;   // 沒有影片時「播放」可能是按鈕名稱
      if (c.id === "listMore" && !(listing && listing.from < listing.list.length && !(tts.state === "paused"))) continue;   // 沒有列表時「繼續」＝繼續朗讀
      return { c, m };
    }
    return null;
  }
  /* 常見同音誤聽更正：只在原句對不上任何指令時才套用，所以原本聽對的句子不受影響。
   * 可依實測紀錄（驗證紀錄 JSON 的 text 欄位）自行增補。 */
  const MISHEAR = [
    [/^(電機|電擊|電級|點級|點及|點集|點極|點雞|點幾|點機|點姬|典籍|店雞|墊機|點記)(?!系|工程|學系|研究所|所|學院)/, "點擊"],
    [/^(點選|點擊)?(電機|電擊)$/, "點擊"],
    [/(停寫|庭寫|聽謝|挺寫|聽些|聽血|廳寫)/g, "聽寫"],
    [/(浪讀|朗度|郎讀|狼讀|朗獨)/g, "朗讀"],
    [/(編好|邊號|編碼|便號|鞭號)$/, "編號"],
    [/(高隊比|高對筆|高隊筆|高度比)/g, "高對比"],
    [/^(像下|項下|象下)/, "向下"], [/^(像上|項上|象上)/, "向上"],
    [/^(方大|放到)(文字|字體)/, "放大$2"],
    [/(模板|面版|棉板|麵板|免版|面盤)/g, "面板"],
    [/^(一開|依開|衣開|醫開)面板$/, "移開面板"],
    [/^(週期|周期|手起|收齊|首期)(面板|模板)$/, "收起面板"],
    [/^(是|示|事|市)(編號|編碼|邊號)$/, "顯示編號"],
    [/(全銀幕|全螢目|權螢幕|全影幕|全營幕|全贏幕|全螢墓|全瑩幕)/g, "全螢幕"],
    [/^放在(文字|字體)/, "放大$1"],
    [/^(會|回|匯|惠|揮)(到)?上(一)?(頁|眼|夜|業|葉|也|頁面|一夜)$/, "回上一頁"],
    [/^(會|匯|惠)(上一頁|到上一頁)$/, "回上一頁"],
    [/^(音亮|音樂|英亮|因亮)(調|開|轉|加|減|降|提)/, "音量$2"]
  ];
  const fixMishear = (n) => MISHEAR.reduce((s, [re, r]) => s.replace(re, r), n);

  /* ─────────── 發音比對（不限列表）：把聽到的字轉成無聲調拼音，與指令的拼音比對 ───────────
   * 例：電機／墊幾／店級 都是 dian ji → 點擊。容許台灣常見口音混淆：zh/z、ch/c、sh/s、n/l、in/ing、en/eng、an/ang。
   * 拼音表來自 pinyin-data.js（離線）。 */
  let PY = null;
  function pyMap() {
    if (PY) return PY;
    PY = new Map();
    for (const seg of String(window.__A11Y_PINYIN || "").split("|")) {
      const i = seg.indexOf(":"); if (i < 0) continue;
      const k = seg.slice(0, i); for (const ch of seg.slice(i + 1)) PY.set(ch, k);
    }
    return PY;
  }
  const fz = (y) => y.replace(/ü|v/g, "u").replace(/^([zcs])h/, "$1").replace(/^l/, "n").replace(/(i|e|a)ng$/, "$1n");
  const sylls = (str) => [...str].map((ch) => fz(pyMap().get(ch) || ch));
  // 開頭動詞（後面接名稱或內容）與完整指令句；完整句允許長句（≥4 音）錯 1 個音，但兩個以上候選同分時不猜
  const PY_VERBS = ["點擊", "點選", "按一下", "移到", "聚焦", "輸入"];
  const PY_PHRASES = ["說明", "幫助", "休眠", "開始聆聽", "關閉語音", "停止聆聽", "復原", "不對", "開始任務", "結束任務",
    "朗讀選取文字", "朗讀這頁", "暫停", "繼續", "停止朗讀", "停止", "放大文字", "縮小文字", "文字還原",
    "開啟高對比", "關閉高對比", "深色模式", "黑底黃字", "加寬行距", "還原行距", "連結底線", "放大按鈕", "停止動畫",
    "長者模式", "螢幕閱讀器模式", "閱讀模式", "大按鈕模式", "還原全部", "開啟工具列", "報讀模擬器", "報讀對照", "切換原生網頁", "切換插件版本",
    "開啟螢光筆", "開啟閱讀尺", "關閉螢光筆", "關閉閱讀尺",
    "顯示編號", "隱藏編號", "向下捲動", "向上捲動", "往下一點", "往上一點", "捲到最上面", "捲到最下面", "開始往下捲", "開始往上捲",
    "全螢幕", "離開全螢幕", "回到上一頁", "回到上頁", "收起面板", "下一個分頁", "上一個分頁", "往右移動面板", "往左移動面板", "音量調大", "音量調小", "靜音", "取消靜音", "播放影片", "暫停影片", "快轉", "倒退",
    "回上一頁", "重新整理", "跳到主要內容", "下一個", "上一個", "按enter", "聽寫", "開始聽寫", "結束聽寫",
    "往下捲動", "往上捲動", "面板往左", "面板往右", "面板往上", "面板往下", "移開面板", "面板歸位",
    "收合面板", "展開面板", "面板收合", "面板展開", "放大面板", "縮小面板", "面板放大", "面板縮小", "面板加寬", "面板變窄", "面板加高", "面板變矮", "面板還原大小",
    "面板移到左下", "面板移到右下", "面板移到左上", "面板移到右上", "面板移到左邊", "面板移到右邊",
    "開啟語音回饋", "關閉語音回饋", "確定", "取消", "這是哪裡", "我在哪裡", "怎麼操作", "列出按鈕", "列出連結", "列出欄位", "繼續列出"];
  let pyIndex = null;
  const pyKey = (arr) => arr.join(" ");
  function phoneticFix(n) {
    if (!window.__A11Y_PINYIN || !/[\u4e00-\u9fff]/.test(n)) return null;
    if (!pyIndex) pyIndex = { verbs: PY_VERBS.map((v) => ({ v, s: sylls(v) })).sort((a, b) => b.s.length - a.s.length), phrases: PY_PHRASES.map((v) => ({ v, s: sylls(v) })) };
    const s = sylls(n);
    // 1) 完整指令句
    //    每個音節的差異 = 拼音字母編輯距離／長度（zu vs zuo = 0.33；zu vs you = 0.67）。
    //    2–3 字的短句必須完全同音；4 字以上最多 1 個音節不同、差異 ≤ 0.5，且要明顯勝過第二名（差距 ≥ 0.25），否則不猜。
    let best = null, bestC = 9, second = 9, bestMis = 9;
    for (const ph of pyIndex.phrases) {
      if (ph.s.length !== s.length) continue;
      let c = 0, mis = 0;
      ph.s.forEach((y, i) => { if (y !== s[i]) { mis++; c += lev(y, s[i]) / Math.max(y.length, s[i].length); } });
      if (c < bestC) { second = bestC; best = ph.v; bestC = c; bestMis = mis; }
      else if (c < second && ph.v !== best) second = c;
    }
    if (best && (bestC === 0 || (s.length >= 4 && bestMis <= 1 && bestC <= 0.5 && second - bestC >= 0.25))) return best === n ? null : best;
    // 2) 開頭動詞＋名稱（名稱保持原字；名稱至少 2 個字，避免「電機系」→ 點擊「系」）
    for (const vb of pyIndex.verbs) {
      const k = vb.s.length;
      if ((s.length - k >= 2 || /^[0-9零〇一二兩三四五六七八九十百]+$/.test(n.slice(k))) && n.length > k && pyKey(s.slice(0, k)) === pyKey(vb.s) && n.slice(0, k) !== vb.v) return vb.v + n.slice(k);
    }
    return null;
  }
  function parseFix(n) {
    const p = parse(n);
    const generic = p && /^(click|focus)$/.test(p.c.id);   // 「開啟高隊比」會先被當成「開啟＋名稱」
    if (p && p.c.id === "click") {
      const inner = parse(p.m[2]);
      if (inner && /^(slider|vol|mute|unmute|media|seek|fs)/.test(inner.c.id)) return { p: inner, fixed: p.m[2] };
    }
    if (p && !generic) return { p, fixed: null };
    const f = fixMishear(n);
    if (f !== n) { const q = parse(f); if (q && !(generic && /^(click|focus)$/.test(q.c.id))) return { p: q, fixed: f }; }
    const g = phoneticFix(n);
    if (g) { const q = parse(g); if (q && !(generic && /^(click|focus)$/.test(q.c.id))) return { p: q, fixed: g }; }
    if (!p && n.length >= 5 && !/^[不別沒勿莫未非]/.test(n)) {
      const t = n.slice(1).replace(/^(.{2,}?)\1+$/, "$1"), q = parse(t) || parse(fixMishear(t));
      if (q && !/^(click|focus|number|type|help|clickWhat)$/.test(q.c.id)) return { p: q, fixed: q.m[0] };
    }
    if (!p && endLike(n)) return { p: parse("結束聽寫"), fixed: "結束聽寫" };          // 不在聽寫時說「結束提醒」
    if (!p && txLike(n)) return { p: parse("聽寫"), fixed: "聽寫" };                    // 「提醒」「天線」→ 聽寫
    return { p, fixed: null };
  }
  function undo() {
    const u = undoStack.pop();
    if (!u) return { fail: "沒有可復原的動作" };
    if (u.type === "state") { CORE.update(u.prev, "已復原上一個設定"); return "已復原上一個設定"; }
    if (u.type === "scroll") { (u.el || window).scrollTo({ top: u.y, behavior: "smooth" }); return "已捲回原位置"; }
    return "已復原";
  }

  /* ═════════════════════ 紀錄與驗證（辨識率、誤觸發、任務指令數） ═════════════════════ */
  let log = { entries: [], tasks: [], tests: [] };
  let task = null, test = null;
  const persistLog = () => {
    log.entries = log.entries.slice(-1500); log.tasks = log.tasks.slice(-100); log.tests = log.tests.slice(-50);
    try { chrome.storage.local.set({ [LOG_KEY]: log }); } catch (e) {}
  };
  function record(e) {
    const entry = { t: Date.now(), page: location.hostname, local: !!cfg.local, ...e };
    log.entries.push(entry);
    if (task && !e.echo && !/^task/.test(e.cmd || "")) {
      task.utterances++;
      if (e.cmd && e.ok) task.commands++;
      if (!e.cmd) task.unrecognized++;
    }
    persistLog(); renderStats();
    return entry;
  }
  function markMisfire(alsoUndo) {
    const last = [...log.entries].reverse().find((e) => e.cmd && e.ok && e.cmd !== "misfire" && !e.misfire);
    if (!last) return { fail: "沒有可標記的指令" };
    last.misfire = true;
    if (task) task.misfires++;
    persistLog(); renderStats();
    const u = alsoUndo && /^(state|scroll)$/.test(undoStack[undoStack.length - 1]?.type || "") ? undo() : "";
    return `已將「${last.text}」標記為誤觸發${typeof u === "string" && u ? "，" + u : ""}`;
  }
  function taskStart() {
    task = { name: document.title.slice(0, 40), page: location.href, start: Date.now(), commands: 0, utterances: 0, unrecognized: 0, misfires: 0 };
    renderStats();
    return "任務開始計數：之後的每個語音指令都會被記錄";
  }
  function taskEnd() {
    if (!task) return { fail: "尚未開始任務（說「開始任務」）" };
    task.end = Date.now(); task.seconds = Math.round((task.end - task.start) / 1000);
    log.tasks.push(task); const t = task; task = null; persistLog(); renderStats();
    return `任務完成：${t.commands} 個指令、${t.utterances} 句語音、未辨識 ${t.unrecognized}、誤觸發 ${t.misfires}、用時 ${t.seconds} 秒`;
  }
  const TEST_PHRASES = ["放大文字", "開啟高對比", "向下捲動", "顯示編號", "點擊搜尋", "朗讀選取文字", "暫停朗讀", "繼續朗讀", "停止朗讀", "聽寫", "回上一頁", "縮小文字", "關閉高對比", "捲到最上面", "說明"];
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  function testStart() { test = { start: Date.now(), i: 0, results: [] }; renderTest(); openSection("stats"); return `辨識率測試開始：請依畫面唸出 ${TEST_PHRASES.length} 句指令（不會真的執行）`; }
  function testHandle(raw, n, conf) {
    if (/^(結束測試|停止測試)$/.test(n)) return testFinish();
    if (/^(跳過|下一句)$/.test(n)) { test.i++; renderTest(); return test.i >= TEST_PHRASES.length ? testFinish() : "已跳過"; }
    const expect = TEST_PHRASES[test.i];
    const pe = parse(norm(expect)), ph = parseFix(stripPolite(n)).p;
    const cmdOk = !!(pe && ph && pe.c.id === ph.c.id);
    const cer = lev(norm(expect), n) / Math.max(1, norm(expect).length);
    test.results.push({ expect, heard: raw, conf, cmdOk, cer: Math.round(cer * 1000) / 1000 });
    test.i++; renderTest();
    if (test.i >= TEST_PHRASES.length) return testFinish();
    return `${cmdOk ? "✔ 指令正確" : "✖ 指令不符"}（字元錯誤率 ${(cer * 100).toFixed(0)}%）`;
  }
  function testFinish() {
    const r = test.results, n = r.length || 1;
    const s = { at: test.start, n: r.length, cmdAcc: r.filter((x) => x.cmdOk).length / n, avgCER: r.reduce((a, x) => a + x.cer, 0) / n, local: !!cfg.local, lang: cfg.lang, results: r };
    log.tests.push(s); test = null; persistLog(); renderTest(); renderStats();
    return `測試完成：指令辨識正確率 ${(s.cmdAcc * 100).toFixed(1)}%、平均字元錯誤率 ${(s.avgCER * 100).toFixed(1)}%（${s.n} 句）`;
  }
  function stats() {
    const e = log.entries.filter((x) => !x.test);
    const heard = e.filter((x) => !x.echo);
    const matched = heard.filter((x) => x.cmd);
    const ok = matched.filter((x) => x.ok);
    const mis = e.filter((x) => x.misfire).length;
    const confs = heard.map((x) => x.conf).filter((c) => typeof c === "number" && c > 0);
    const lastTest = log.tests[log.tests.length - 1];
    return {
      utterances: heard.length, matched: matched.length, executed: ok.length, unrecognized: heard.length - matched.length,
      matchRate: heard.length ? matched.length / heard.length : 0, misfires: mis, misfireRate: ok.length ? mis / ok.length : 0,
      echoFiltered: e.length - heard.length, avgConf: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : 0,
      tasks: log.tasks.length, avgTaskCommands: log.tasks.length ? log.tasks.reduce((a, t) => a + t.commands, 0) / log.tasks.length : 0,
      lastTest: lastTest ? { cmdAcc: lastTest.cmdAcc, avgCER: lastTest.avgCER, n: lastTest.n } : null
    };
  }

  /* ═════════════════════ 指令派送 ═════════════════════ */
  let sleeping = false;
  const CONTROL_IDS = /^(ttsPause|ttsResume|ttsStop|stop|voiceOff|sleep)$/;
  // 只處理「語音回饋」（短句）造成的混音；朗讀長文的回音仍交給 isEcho 整句略過
  function stripFeedbackEcho(n) {
    if (!tts.fromFb || !tts.spoken) return n;
    if (!((syn && syn.speaking) || Date.now() - tts.lastEnd < 1500)) return n;
    const sp = norm(tts.spoken);
    if (sp.length < 4 || n.length < 4) return n;
    if (sp.includes(n)) return n;   // 整句都在回饋裡（例如照著提示說「離開全螢幕」）→ 不切，交給 isEcho 判斷
    if (n.includes(sp)) return n.split(sp).join("");
    for (let k = n.length - 1; k >= 4; k--) if (sp.includes(n.slice(0, k))) return n.slice(k);      // 開頭混到回饋的一部分
    for (let k = n.length - 1; k >= 4; k--) if (sp.includes(n.slice(n.length - k))) return n.slice(0, n.length - k);   // 結尾混到
    return n;
  }
  // 插話打斷：語音回饋還在唸時使用者開口 → 立刻停掉回饋，避免兩個聲音混在一起（不影響朗讀文章）
  function bargeIn() {
    if (syn && syn.speaking && tts.fromFb && tts.state === "idle") { try { syn.cancel(); } catch (e) {} tts.lastEnd = Date.now(); }
  }
  function isEcho(n) {
    const speaking = (syn && syn.speaking) || Date.now() - tts.lastEnd < 700;
    if (!speaking || n.length < 2) return false;
    // 短回饋常會提示「可說『聽寫』」：使用者照著說的短指令不算回音；麥克風錄到的回音通常是一整段（4 字以上）
    if (tts.fromFb && n.length < 4) return false;
    // 語音回饋的回音通常錄到大半句；只聽到其中一小段（例如提示裡建議說的「展開面板」）→ 視為使用者本人說的
    if (tts.fromFb && n.length < norm(tts.spoken).length * 0.6) return false;
    return norm(tts.spoken).includes(n);
  }
  // 聽寫中仍可直接使用的指令（會先結束聽寫）；不含純數字、輸入、文字類，避免把要打的內容誤當指令
  let lastUtt = null;
  const DICT_ESCAPE = /^(click|focus|numbersOn|numbersOff|down|up|downBit|upBit|top|bottom|back|help|voiceOff|sleep|readSel|readPage|barMove|barStep|barAway|barReset|textUp|textDown|barZoomIn|barZoomOut|barSizeReset|barWider|barNarrower|barTaller|barShorter|barCollapse|barExpand|volUp|volDown|volSet|mute|unmute|mediaPause|seekFwd|seekBack|tabNext|tabPrev|tabSwitch|fsOn|fsOff)$/;
  function handle(raw, conf) {
    // 「點 1」常被寫成小數「1.1」「.5」→ 還原成「點 N」（聽寫中保留原本的數字）
    if (!dictating) raw = String(raw).replace(/^\s*\d*\s*[.．]\s*(\d+)\s*$/, "點$1");
    raw = String(raw).replace(/^(\s*(?:刪除|刪掉|去掉))(?:\s*(?:刪除|刪掉|去掉))+/, "$1");   // 「刪除刪掉上一句」→「刪除上一句」
    const n0 = norm(raw);
    if (!n0) return;
    let n = stripPolite(n0).replace(/^(.{2,}?)\1+$/, "$1");   // 「聽寫聽寫聽寫」→「聽寫」
    heard(raw, true);
    const prevUtt = lastUtt; lastUtt = { n, t: Date.now() };
    // Chrome 偶爾把「縮小面板」切成「縮小」「面板」兩句 → 合併成面板指令（剛剛若改了文字大小就先復原）
    if (/^(語音)?(面板|模板|面版)$/.test(n) && prevUtt && Date.now() - prevUtt.t < 3000 && !dictating) {
      const c = parse(prevUtt.n + "面板");
      if (c && /^bar/.test(c.c.id)) {
        const last = log.entries[log.entries.length - 1];
        if (last && last.ok && /^(textUp|textDown)$/.test(last.cmd) && undoStack[undoStack.length - 1]?.type === "state") undo();
        return exec(c, raw, conf, prevUtt.n + "面板");
      }
    }
    // 麥克風同時錄到語音回饋與使用者的下一個指令（例：「文字大小1/4開啟高對比」）→ 去掉回饋那段再比對
    const cleaned = stripFeedbackEcho(n);
    if (cleaned !== n) { if (!cleaned) { record({ text: raw, conf, echo: true }); return; } n = cleaned; }

    if (test) { const msg = testHandle(raw, n0, conf); record({ text: raw, conf, test: true }); return status(msg, "ok"); }

    // 等待確認中
    if (pending) {
      if (Date.now() > pending.until) { pending = null; renderConfirm(); }
      else if (/^(取消|不要|否|算了|不用|no|cancel)$/.test(n)) { record({ text: raw, conf, cmd: "cancel", ok: true }); return resolveConfirm(false); }   // 取消永遠接受
      else if (syn && syn.speaking && norm(tts.spoken).includes(n)) { record({ text: raw, conf, echo: true }); return status("請等提示唸完再說「確定」", "warn"); }   // 確認提示語音的回音，不能自己確認
      else if (/^(確定|確認|是|是的|好|好的|對|沒錯|執行|ok|okay|yes)$/.test(n)) { record({ text: raw, conf, cmd: "confirm", ok: true }); return resolveConfirm(true); }
      else { record({ text: raw, conf, cmd: null }); return status(`請說「確定」或「取消」（聽到：${raw}）`, "warn"); }
    }

    // 休眠：只接受喚醒詞（降低誤觸發）
    if (sleeping) {
      if (/^(開始聆聽|醒來|喚醒|語音喚醒|繼續聆聽|wakeup|startlistening)$/.test(n)) {
        sleeping = false; renderMode(); record({ text: raw, conf, cmd: "wake", ok: true }); return status("已喚醒，請說指令", "ok");
      }
      return;  // 休眠時聽到的內容不計入
    }

    const { p, fixed } = parseFix(n);
    if (p && CONTROL_IDS.test(p.c.id)) return exec(p, raw, conf, fixed);   // 停止／暫停永遠優先
    if (isEcho(n)) { record({ text: raw, conf, echo: true }); return status(`（略過朗讀回音：${raw}）`, "muted"); }

    // 文字編輯指令優先：聽寫中，或焦點在網頁的輸入欄（不在聽寫也可以用）
    const editEl = dictating ? dictEl : (isTextField(document.activeElement) && !isOwn(document.activeElement) ? document.activeElement : null);
    if (editEl && document.contains(editEl)) {
      const e = editCommand(editEl, raw, dictating);
      if (e && !dictating && e.msg && e.msg.fail) { /* 不在聽寫且找不到目標 → 可能是要點網頁上的按鈕，交給一般指令 */ }
      else if (e) { record({ text: isSecret(editEl) ? "（密碼欄編輯，內容不記錄）" : raw, conf, cmd: e.id, ok: !(e.msg && e.msg.fail) }); return show(e.msg); }
    }
    if (dictating && p && DICT_ESCAPE.test(p.c.id) && (p.c.id !== "click" || /^(點擊|點選|點一下|click)/.test(fixed || n))) {
      stopDictation();
      return exec(p, raw, conf, fixed);
    }
    if (dictating) {
      // 「結束聽寫然後搜尋」：先結束聽寫，再執行後面的指令
      const em = n0.match(/^(結束聽寫|停止聽寫|離開聽寫|完成聽寫|聽寫結束)(.+)$/) || (endLike(n0.slice(0, 4)) && n0.length > 4 ? [n0, n0.slice(0, 4), n0.slice(4)] : null);
      if (em) {
        const rest = em[2].replace(JOINERS, "");
        stopDictation(); record({ text: raw, conf, cmd: "dictEnd", ok: true });
        if (rest) return handle(rest, conf);
        return status("已結束聽寫", "ok");
      }
      const pf = phoneticFix(n0);   // 「結束停些」→ 結束聽寫（聽寫內容本身不更正）
      const secret = isSecret(dictEl);   // 密碼欄：紀錄裡不存原文
      const r = handleDictation(raw, pf === "結束聽寫" || endLike(n0) ? "結束聽寫" : /^(結束|停止|離開|完成)/.test(n0) ? fixMishear(n0) : n0);
      if (!r) return;
      record({ text: secret ? "（密碼欄內容不記錄）" : raw, conf, cmd: r.id, ok: !(r.msg && r.msg.fail) });
      return show(r.msg);
    }
    // 連續說好幾個指令（中間沒停頓）時，Chrome 會把它們合成一句 → 拆開後依序執行
    if (!p || /^(click|focus)$/.test(p.c.id)) {
      const segs = splitCommands(n);
      if (segs && !(p && /^(click|focus)$/.test(segs[0].p.c.id))) return runSequence(segs, raw, conf);
    }
    if (!p && n.length >= 2 && n.length <= 12) {
      const one = exactNameMatch(n);
      if (one) { const r = activate(one); record({ text: raw, conf, cmd: "clickBare", ok: !(r && r.fail), fixed: "點擊" + n }); return show(r); }
    }
    if (!p) { record({ text: raw, conf, cmd: null }); return status(`沒聽懂：「${raw}」。說「說明」查看指令`, "warn"); }
    exec(p, raw, conf, fixed);
  }
  // 會吃掉後面全部文字的指令（點擊＋名稱、輸入＋文字、說明的口語問法…）只能放在最後一段
  const TAIL_IDS = /^(click|focus|type|number|help|clickWhat|sliderSet|volSet|seekFwd|seekBack|tabSwitch)$/;
  const JOINERS = /^(然後|接著|再來|再|在|還有|並且|並|跟|和|以及|順便)+/;   // 「再」常被聽成「在」
  function splitCommands(n) {
    const out = [];
    let rest = n;
    for (let guard = 0; rest && guard < 8; guard++) {
      let found = null;
      for (let k = rest.length; k >= 2 && !found; k--) {            // 先找最長的「一般指令」前綴
        const r = parseFix(stripPolite(rest.slice(0, k)));
        if (r.p && !TAIL_IDS.test(r.p.c.id)) found = { ...r, k };
      }
      if (!found) {                                                 // 剩下整段可當最後一個指令（含點擊＋名稱）
        const r = parseFix(stripPolite(rest));
        if (r.p && out.length) { out.push({ ...r, k: rest.length }); rest = ""; break; }
        return null;
      }
      out.push(found);
      rest = rest.slice(found.k).replace(JOINERS, "");
    }
    return out.length >= 2 && !rest ? out : null;
  }
  function runSequence(segs, raw, conf) {
    status(`連續指令 ${segs.length} 個：${segs.map((x) => x.fixed || x.p.m[0]).join("、")}`, "ok");
    segs.forEach((x, i) => setTimeout(() => {
      if (pending) return;   // 中間遇到需確認的高風險動作 → 後面的先不執行
      exec(x.p, x.p.m[0], conf, x.fixed);
    }, i * 350));             // 每個指令間隔一下，讓畫面（例如顯示編號）先更新
  }
  // 名稱完全相同（含中英同義詞）且畫面上只有一個 → 才當成點擊；有兩個以上就不猜
  function exactNameMatch(n) {
    const keys = [n, ...synonymsOf(n)];
    const hits = clickables(true).filter((el) => namesOf(el).some((x) => keys.includes(norm(x))));
    return hits.length === 1 ? hits[0] : null;
  }
  function exec(p, raw, conf, fixed) {
    let r;
    try { r = p.c.run(p.m, raw); } catch (e) { r = { fail: `執行失敗：${e.message}` }; }
    const masked = p.c.id === "type" && isSecret(document.activeElement);   // 「輸入 …」到密碼欄：紀錄不存原文
    record({ text: masked ? "輸入（密碼欄內容不記錄）" : raw, conf, cmd: p.c.id, ok: !(r && r.fail), ...(fixed ? { fixed } : {}) });
    if (fixed && typeof r === "string") r += `（已將「${raw.trim()}」更正為「${fixed}」）`;
    show(r);
  }
  function show(r) {
    if (r && r.fail) { status(r.fail, "warn"); feedback(r.fail); }
    else if (r) { status(r, "ok"); if (!pending) feedback(r); }
  }

  /* ═════════════════════ 語音辨識（SpeechRecognition） ═════════════════════ */
  let rec = null, listening = false, restartTimer = null, errCount = 0;
  async function localAvailability() {
    if (!SR) return "no-api";
    try {
      if (typeof SR.available === "function") return await SR.available({ langs: [cfg.lang], processLocally: true });
      if (typeof SR.availableOnDevice === "function") return await SR.availableOnDevice(cfg.lang);
    } catch (e) { return "error: " + e.message; }
    return "no-api";
  }
  async function localInstall() {
    if (typeof SR.install === "function") return SR.install({ langs: [cfg.lang], processLocally: true });
    if (typeof SR.installOnDevice === "function") return SR.installOnDevice(cfg.lang);
    return false;
  }
  // 同一個辨識結果（index）已處理過的前綴：暫定結果先處理後，最終結果只處理新增的部分，避免重複執行
  const STABLE_MS = 900;
  let consumed = {}, stableTimer = null;
  // 第一候選對不上指令時，改用其他候選（聽寫中一律用第一候選）
  function bestAlt(r) {
    if (dictating || r.length < 2) return r[0];
    for (let k = 0; k < r.length; k++) if (parse(stripPolite(norm(r[k].transcript)))) return r[k];
    return r[0];
  }
  function consumeDelta(idx, text, conf, final) {
    const done = consumed[idx] || "";
    let rest = text;
    if (done) {
      if (text.startsWith(done)) rest = text.slice(done.length);
      else if (norm(text).startsWith(norm(done))) rest = text.slice(Math.min(text.length, done.length));
      else rest = "";   // 辨識器改寫了已處理的內容：不再重複執行
    }
    if (final) delete consumed[idx]; else consumed[idx] = text;
    if (norm(rest)) handle(rest, conf);
  }
  // 自動恢復：啟動失敗會退避重試；看門狗每 2 秒檢查「應該在聽卻沒在聽」或「太久沒有任何辨識事件」
  // 重啟間隔固定很短（使用者要求）：每輪結束 0.08 秒後重開；啟動失敗每 0.1 秒重試，不逐次拉長
  const RESTART_MS = 80, RETRY_MS = 100;
  let lastActivity = 0, watchdog = null, failStreak = 0;
  // 同一時間只讓一個分頁聆聽：分頁被切走或其他分頁接手時「暫停」（suspended），回到此分頁自動恢復
  let suspended = false;
  function scheduleRestart(delay) {
    clearTimeout(restartTimer); restartTimer = null;
    if (!cfg.on || suspended) return;
    restartTimer = setTimeout(() => { restartTimer = null; startRec(); }, delay);
  }
  function startWatchdog() {
    if (watchdog) return;
    watchdog = setInterval(() => {
      if (!cfg.on) { clearInterval(watchdog); watchdog = null; return; }
      checkStale();   // 只提示，不停止聆聽（還能說「重新整理」）
      if (suspended) return;
      if (!listening && !restartTimer && Date.now() - lastActivity > 1000) { lastActivity = Date.now(); startRec(); }
      else if (listening && Date.now() - lastActivity > 30000) { lastActivity = Date.now(); try { rec && rec.abort(); } catch (e) {} }   // 卡住（沒在聽）→ 重開一輪
    }, 1000);
  }
  /* 麥克風權限：Chrome 的「要求使用麥克風」視窗是瀏覽器介面，網頁與擴充功能都點不到。
   * 改成第一次在某個網站開始聆聽前，請背景頁用 contentSettings 把「這個網站」設為允許麥克風（等同按「造訪這個網站時允許」），
   * 就不會跳出詢問。使用者自己設成「封鎖」的網站不會被改。可在「設定」關閉。 */
  const micGate = { done: false, pending: false };
  function askMicAllow() {
    return new Promise((res) => {
      if (cfg.autoMic === false || !ctxAlive() || !/^https?:$/.test(location.protocol)) return res(null);
      const t = setTimeout(() => res(null), 800);
      try {
        chrome.runtime.sendMessage({ type: "voice-mic-allow" }, (r) => {
          clearTimeout(t); void chrome.runtime.lastError;
          if (r && r.blocked) status("這個網站的麥克風被設為「封鎖」：請點網址列左邊的圖示改成允許", "warn");
          res(r || null);
        });
      } catch (e) { clearTimeout(t); res(null); }
    });
  }
  function startRec() {
    if (!SR) { status("此瀏覽器不支援語音辨識（請使用桌面版 Chrome）；仍可使用朗讀功能", "warn"); return false; }
    if (listening) return true;
    if (suspended) return false;
    if (!micGate.done) {                // 每個頁面只問一次背景頁，之後照常 0.08 秒重啟
      if (!micGate.pending) { micGate.pending = true; askMicAllow().then(() => { micGate.done = true; micGate.pending = false; if (cfg.on && !suspended) startRec(); }); }
      return true;
    }
    startWatchdog();
    const me = new SR();
    rec = me;
    rec.lang = cfg.lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 3;
    if (cfg.local) { if ("processLocally" in rec) rec.processLocally = true; else if ("mode" in rec) rec.mode = "ondevice-only"; }
    rec.onstart = () => { if (rec !== me) return; listening = true; errCount = 0; failStreak = 0; consumed = {}; lastActivity = Date.now(); renderMode(); };
    ["onaudiostart", "onsoundstart", "onspeechstart"].forEach((k) => { me[k] = () => { if (rec === me) lastActivity = Date.now(); }; });
    rec.onresult = (e) => {
      if (rec !== me) return;   // 舊一輪辨識遲到的結果不處理
      lastActivity = Date.now();
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i], a = r[0];
        // 等待高風險確認時不打斷提示；聽到的內容本來就在回饋句子裡（多半是回音）也不打斷
        if (!pending && norm(a.transcript).length >= 2 && !norm(tts.spoken).includes(norm(a.transcript))) bargeIn();
        if (r.isFinal) { clearTimeout(stableTimer); const b = bestAlt(r); consumeDelta(i, b.transcript, b.confidence, true); }
        else {
          heard(a.transcript, false);
          // 有些環境（背景聲音）Chrome 遲遲不給最終結果 → 暫定結果穩定約 0.9 秒就先處理
          clearTimeout(stableTimer);
          const idx = i, txt = a.transcript, conf = a.confidence;
          stableTimer = setTimeout(() => consumeDelta(idx, txt, conf, false), STABLE_MS);
        }
      }
      if (Date.now() - cfg.ts > 10000) { cfg.ts = Date.now(); saveCfg(); }   // 不必每個字都寫入儲存空間
    };
    rec.onerror = (e) => {
      if (rec !== me) return;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") { cfg.on = false; saveCfg(); status("麥克風權限被拒：請在網址列左側的網站設定允許麥克風後，再開啟語音操作", "warn"); }
      else if (e.error === "network") status(cfg.local ? "本機辨識失敗，請關閉「本機辨識」改用雲端" : "語音辨識需要網路連線（雲端辨識）。可嘗試開啟「本機辨識」", "warn");
      else if (e.error === "language-not-supported") { status(`本機辨識不支援 ${cfg.lang}，已改回雲端辨識`, "warn"); cfg.local = false; saveCfg(); syncOpts(); }
      else if (e.error === "audio-capture") status("找不到麥克風", "warn");
      if (e.error !== "no-speech" && e.error !== "aborted") errCount++;
    };
    rec.onend = () => {
      if (rec !== me) return;   // 舊一輪辨識的結束通知不能影響新一輪
      listening = false; renderMode();
      if (cfg.on && errCount < 5) scheduleRestart(RESTART_MS);   // Chrome 靜音一段時間會自動結束 → 0.08 秒後重開
      else if (errCount >= 5) { cfg.on = false; saveCfg(); renderMode(); status("語音辨識連續出錯，已暫停。請按「開始聆聽」重試", "warn"); }
    };
    try { me.start(); return true; }
    catch (e) {
      // 麥克風還沒被上一輪釋放（InvalidStateError）等暫時錯誤 → 稍後重試，不要就此停擺
      if (cfg.on) {
        failStreak++;
        if (failStreak === 30) status("麥克風暫時無法啟動，持續重試中…（若一直如此，請檢查是否有其他程式占用麥克風）", "warn");
        scheduleRestart(RETRY_MS);
      }
      return !!cfg.on;
    }
  }
  // ─── 多分頁協調 ───
  const claimMic = () => { try { chrome.runtime.sendMessage({ type: "voice-claim" }).catch(() => {}); } catch (e) {} };
  function suspendVoice(reason) {
    if (!cfg.on) return;
    suspended = true;
    clearTimeout(restartTimer); restartTimer = null;
    const old = rec; rec = null; listening = false;
    try { old && old.abort(); } catch (e) {}
    stopAuto();
    renderMode();
    if (root) status(reason === "other" ? "另一個分頁正在使用語音操作，這個分頁已暫停聆聽（回到這裡會自動恢復）" : "已切換到其他分頁，這個分頁暫停聆聽", "muted");
  }
  function resumeVoice() {
    if (!cfg.on || !suspended || document.visibilityState === "hidden") return;
    suspended = false; lastActivity = Date.now();
    claimMic(); showBar(); startRec(); renderMode();
    status("已回到此分頁，繼續聆聽", "ok");
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") suspendVoice("hidden"); else resumeVoice(); });
  addEventListener("focus", () => { if (suspended) resumeVoice(); });   // 兩個視窗並排時：點哪個視窗就由哪個聆聽
  // 其他分頁說「關閉語音」→ 這個分頁也一起關閉
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== "local" || !ch[CFG_KEY]) return;
      const nv = ch[CFG_KEY].newValue;
      if (nv && nv.on === false && cfg.on) { cfg.on = false; suspended = false; clearTimeout(restartTimer); restartTimer = null; const old = rec; rec = null; listening = false; try { old && old.abort(); } catch (e) {} dictating = false; stopAuto(); renderMode(); }
    });
  } catch (e) {}
  function startVoice() {
    showBar();
    cfg.on = true; cfg.ts = Date.now(); sleeping = false; suspended = false; saveCfg();
    claimMic();
    const ok = startRec();
    if (!ok) { cfg.on = false; saveCfg(); }
    if (ok) status(`語音操作已開啟（${cfg.local ? "本機辨識" : "Chrome 辨識"}，${cfg.lang}）。說「說明」查看指令`, "ok");
    renderMode();
    CORE.onVoiceChange?.(!!cfg.on);
  }
  function stopVoice(keepBar) {
    cfg.on = false; saveCfg(); clearTimeout(restartTimer);
    try { rec && rec.abort(); } catch (e) {}
    listening = false; dictating = false; stopAuto(); renderMode();
    status("語音操作已關閉。按「開始聆聽」或 Alt+Shift+V 可重新開啟", "muted");   // 不留下「已開啟」的舊訊息
    if (!keepBar && tts.state === "idle") hideBar();
    CORE.onVoiceChange?.(false);
  }
  const restartRec = () => { if (!cfg.on) return; const old = rec; rec = null; try { old && old.abort(); } catch (e) {} listening = false; scheduleRestart(300); };

  /* ═════════════════════ 介面（Shadow DOM，與原工具列分開） ═════════════════════ */
  let host = null, root = null, layer = null;
  const CSS = `
:host{all:initial}
/* 與工具列相同的設計規格；z-index 低於對話框（報讀對照等 modal 永遠在上面） */
.bar>.hd,.bar>.body{zoom:var(--vz,1)}
.bar{box-sizing:border-box}
.bar:not(.mini){resize:both;min-width:260px;min-height:120px}
.bar.mini{height:auto!important}
.bar{position:fixed;top:12px;right:12px;z-index:2147483640;width:min(400px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;overscroll-behavior:contain;background:#fff;color:#111;border:2px solid #1c2430;border-radius:16px;padding:0;
  font:16px/1.5 system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif;box-shadow:0 14px 44px rgba(0,0,0,.35)}
.bar[hidden]{display:none}
.hd{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:6px;flex-wrap:nowrap;padding:10px 10px 10px 14px;background:#003a8c;color:#fff}
.hd h2{font-size:17px;font-weight:800;margin:0;flex:1;display:flex;align-items:center;gap:8px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dot{display:inline-block;flex:none;width:12px;height:12px;border-radius:50%;background:#aab3c2;box-shadow:0 0 0 3px rgba(255,255,255,.25)}
.dot.on{background:#2ee66b;box-shadow:0 0 0 4px rgba(46,230,107,.35)}.dot.sleep{background:#ffbf00}.dot.dict{background:#7fb2ff;box-shadow:0 0 0 4px rgba(127,178,255,.4)}
button,select{font:inherit;font-size:15px;padding:6px 12px;border:2px solid #3a4250;border-radius:10px;background:#fff;color:#111;cursor:pointer;min-height:42px}
button:hover{background:#eef3ff}
.hd button{flex:none;background:transparent;color:#fff;border-color:rgba(255,255,255,.75);min-width:42px;padding:4px 10px}
.hd button:hover{background:rgba(255,255,255,.16)}
.hd button.pri{background:#ffbf00;color:#111;border-color:#ffbf00;font-weight:800}
.hd button.iconbtn{background:#fff;border-color:#fff;display:grid;place-items:center;padding:0;width:42px}
.hd button.iconbtn:hover{background:#eef3ff}
.ico{display:block;flex:none;object-fit:contain}
.row button{display:inline-flex;align-items:center;gap:5px}
.row[aria-label="朗讀控制"]{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.row[aria-label="朗讀控制"] button{justify-content:center;padding:6px 4px;font-size:14.5px;gap:3px;white-space:nowrap}
.hd button.pri:hover{background:#ffd24d}
.hd{cursor:move;touch-action:none;user-select:none}
.hd button{cursor:pointer}
.hd button.grip{cursor:grab;min-width:30px;width:30px;padding:0;border-color:transparent;font-size:20px;line-height:1;letter-spacing:-2px}
.bar.dragging{opacity:.92;box-shadow:0 18px 50px rgba(0,0,0,.45)}
.bar.dragging .hd,.bar.dragging .hd button.grip{cursor:grabbing}
button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #ffbf00;outline-offset:2px;box-shadow:0 0 0 6px #111}
button.pri{background:#003a8c;color:#fff;border-color:#003a8c}
button.ok{background:#0a6b25;color:#fff;border-color:#0a6b25;font-weight:800}
button.no{background:#b00020;color:#fff;border-color:#b00020;font-weight:800}
.body{padding:10px 14px 14px}
.row{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.heard{color:#4a4f57;font-size:14px;margin-top:2px;word-break:break-all}
.heard:has(b:empty){display:none}
.heard b{color:#111}
.msg{font-weight:700;margin:6px 0;padding:8px 12px;border-left:4px solid #003a8c;background:#f4f6fa;border-radius:8px;line-height:1.45}
.msg:empty{display:none}
.msg.ok{color:#0a5a20;border-left-color:#0a6b25;background:#eefaf1}.msg.warn{color:#9a001c;border-left-color:#b00020;background:#fff3f4}.msg.muted{color:#4a4f57;font-weight:400}
.confirm{border:3px solid #b00020;background:#fff5f5;border-radius:12px;padding:10px 12px;margin:8px 0;font-weight:700}
.confirm[hidden]{display:none}
.tts{color:#003a8c;font-size:14px}
.tts:empty{display:none}
details{border:1px solid #d5dbe6;border-radius:12px;margin-top:10px}
summary{cursor:pointer;font-weight:800;padding:10px 14px;min-height:44px;display:flex;align-items:center;border-radius:12px;list-style:none}
summary::-webkit-details-marker{display:none}
summary::before{content:"▸";margin-right:8px;transition:transform .15s;display:inline-block}
details[open]>summary::before{transform:rotate(90deg)}
summary:hover{background:#f4f6fa}
details>*:not(summary){margin-left:14px;margin-right:14px}
details[open]{padding-bottom:10px}
label{display:flex;align-items:center;gap:8px;margin:6px 0;font-size:15px;min-height:40px}
input[type=checkbox]{width:20px;height:20px;accent-color:#003a8c}
pre{white-space:pre-wrap;font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;background:#f4f6fa;padding:8px;border-radius:8px;margin:6px 0}
ul{margin:4px 0;padding-left:18px;font-size:14.5px}
.test{background:#fffbe6;border:2px dashed #c98a00;border-radius:10px;padding:8px 10px;font-size:15px}
.test[hidden]{display:none}
.layer{position:fixed;inset:0;pointer-events:none;z-index:2147483639}
.num{position:fixed;min-width:22px;padding:1px 6px;background:#ffe600;color:#000;border:2px solid #000;border-radius:6px;font:800 14px/17px system-ui,sans-serif;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.5)}
/* 收合：保留「聽到」、訊息、確認框與朗讀控制；只藏設定、驗證紀錄、指令清單 */
.mini .body>details,.mini .body>.test,.mini .body>.tts{display:none}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;
  const HELP = [
    ["開關", "說明／休眠／開始聆聽／關閉語音／復原／不對（標記誤觸發並復原）"],
    ["點擊", "點擊 ＋名稱（例：點擊 搜尋）；名稱重複時會顯示編號再選"],
    ["編號", "顯示編號 → 說「5」或「點 5」；隱藏編號"],
    ["捲動", "向下／向上捲動、往下一點、捲到最上面／最下面、開始往下捲 → 停"],
    ["焦點", "下一個／上一個、移到 ＋名稱、跳到主要內容、按 Enter"],
    ["面板", "拖曳藍色標題列或 ⠿ 移動（⠿ 有焦點時可用方向鍵）；說「面板移到左下」、「面板往左」、「移開面板」、「面板歸位」；大小：說「放大面板」「縮小面板」「面板加寬／變窄／加高／變矮」「面板還原大小」，或拖曳右下角、⠿ 上按 + − 0（Ctrl＋方向鍵改寬高）；收合／展開：說「收合面板」「展開面板」，或按「－」「＋」、Esc"],
    ["位置", "這是哪裡（唸出焦點項目的區域、第幾個、操作方式）、怎麼操作"],
    ["列出", "列出按鈕／列出連結／列出欄位 → 唸出編號與名稱，再說「點 3」；繼續（聽下一組）"],
    ["聽寫", "聽寫 → 直接說內容；逗號／句號／換行／刪除／結束聽寫；或「輸入 ＋文字」"],
    ["編輯", "在 0 跟 2 中間輸入 6、在開頭／結尾輸入…、在 abc 後面輸入…、把 A 改成 B、刪除 6020（前面的／第 2 個／最後一個）、刪除最後 3 個字、刪除從 A 到 B、移到開頭／結尾、移到 abc 後面、往左 2 個字、選取 abc → 改成…／刪除、選取全部、復原、重做"],
    ["朗讀", "朗讀選取文字／朗讀這頁、暫停、繼續、停止朗讀"],
    ["分頁", "切換頁面到政大圖書館、切到 YouTube 分頁、下一個分頁、上一個分頁"],
    ["影片", "全螢幕、離開全螢幕（或按 Esc）、音量調大／調小（可加幅度：音量調大 20%）、音量調到 50、只說「50%」、靜音、取消靜音、播放、暫停（沒在朗讀時）、繼續、快轉／倒退（預設 10 秒，可說「快轉 30 秒」）"],
    ["滑桿", "說編號選到滑桿（例「點 25」，不會點中間）後，說「調大」、「調小」、「調到 50」；音量滑桿會直接調影片音量"],
    ["視覺", "放大文字、縮小文字、開啟／關閉高對比、深色模式、黑底黃字、加寬行距、連結底線、放大按鈕、開啟螢光筆／閱讀尺／關閉螢光筆"],
    ["模式", "長者模式、螢幕閱讀器模式、閱讀模式、大按鈕模式、還原全部（需確認）"],
    ["對照", "報讀對照（開關對照視窗）、切換原生網頁、切換插件版本"],
    ["其他", "開啟工具列、報讀模擬器、回上一頁、重新整理（需確認）、開始任務／結束任務"]
  ];
  function buildUI() {
    if (host) return;
    host = document.createElement("div");
    host.id = "a11y-voice-host";
    root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style>
<div class="layer" aria-hidden="true"></div>
<section class="bar" role="region" aria-label="語音操作與朗讀" hidden>
  <div class="hd"><button type="button" class="grip" data-v="grip" aria-label="移動語音面板：可拖曳，或用方向鍵移動，Home 回到原位" title="拖曳移動（方向鍵微調，Home 歸位）">⠿</button><h2><span class="dot" aria-hidden="true"></span><span class="mode">語音操作</span></h2>
    <button type="button" class="pri" data-v="toggle">開始聆聽</button>
    <button type="button" data-v="sleep">休眠</button>
    <button type="button" data-v="mini" aria-expanded="true" aria-label="收合語音面板">－</button>
    <button type="button" class="iconbtn" data-v="close" aria-label="關閉語音面板">${CORE.icon?.("close", 22) || "✕"}</button></div>
  <div class="body">
  <div class="heard" aria-hidden="true">聽到：<b></b></div>
  <div class="msg" role="status" aria-live="polite"></div>
  <div class="confirm" role="alertdialog" aria-label="確認高風險動作" hidden><div class="cmsg"></div>
    <div class="row"><button type="button" class="ok" data-v="yes">確定</button><button type="button" class="no" data-v="no">取消</button></div></div>
  <div class="test" hidden></div>
  <div class="row" role="group" aria-label="朗讀控制">
    <button type="button" data-v="readSel" aria-label="朗讀選取文字">${CORE.icon?.("voice-read-selection", 20) || ""}朗讀</button>
    <button type="button" data-v="pause">${CORE.icon?.("pause", 20) || ""}暫停</button>
    <button type="button" data-v="resume">${CORE.icon?.("play", 20) || ""}繼續</button>
    <button type="button" data-v="stop">${CORE.icon?.("stop", 20) || ""}停止</button>
  </div>
  <div class="tts" role="status" aria-live="polite"></div>
  <details data-sec="opts"><summary>設定</summary>
    <label>辨識語言<select data-o="lang"><option value="zh-TW">中文（台灣）</option><option value="en-US">English (US)</option></select></label>
    <label><input type="checkbox" data-o="local">本機辨識（離線，需 Chrome 支援 processLocally）</label>
    <div class="localSt" style="font-size:13px;color:#555"></div>
    <label><input type="checkbox" data-o="autoMic">自動允許麥克風（在開啟語音的網站不再跳出「使用麥克風」詢問）</label>
    <label><input type="checkbox" data-o="feedback">語音回饋（唸出結果、位置與操作方式；視障者請保持開啟）</label>
    <div class="row" role="group" aria-label="面板大小"><span style="align-self:center">面板大小</span>
      <button type="button" data-v="zout" aria-label="縮小面板">縮小</button><button type="button" data-v="zin" aria-label="放大面板">放大</button><button type="button" data-v="zreset" aria-label="面板還原大小">還原</button>
      <span class="zlv" style="align-self:center;color:#555"></span></div>
    <label>朗讀速度<select data-o="rate"><option value="0.75">0.75×</option><option value="1">1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>
  </details>
  <details data-sec="stats"><summary>驗證紀錄（辨識率／誤觸發／任務指令數）</summary>
    <pre class="stats"></pre>
    <div class="row">
      <button type="button" data-v="task">開始任務</button>
      <button type="button" data-v="misfire">標記上一句為誤觸發</button>
      <button type="button" data-v="test">辨識率測試</button>
      <button type="button" data-v="copy">複製紀錄 JSON</button>
      <button type="button" data-v="clear">清除紀錄</button>
    </div>
  </details>
  <details data-sec="help"><summary>可以說的指令</summary>
    <ul>${HELP.map(([k, v]) => `<li><b>${k}</b>：${v}</li>`).join("")}</ul>
  </details>
  </div>
</section>`;
    document.documentElement.appendChild(host);
    layer = root.querySelector(".layer");
    // 按鈕不要搶走網頁上的選取文字
    root.querySelectorAll("button").forEach((b) => b.addEventListener("mousedown", (e) => e.preventDefault()));
    const on = (v, fn) => root.querySelector(`[data-v=${v}]`).addEventListener("click", fn);
    on("toggle", () => (cfg.on && !suspended ? stopVoice(true) : startVoice()));
    on("sleep", () => { sleeping = !sleeping; renderMode(); status(sleeping ? "已休眠：說「開始聆聽」喚醒" : "已喚醒", "ok"); });
    on("mini", () => { cfg.collapsed = !cfg.collapsed; saveCfg(); renderMode(); });
    on("close", () => { stopVoice(); ttsStop(); hideBar(); });
    on("yes", () => resolveConfirm(true));
    on("no", () => resolveConfirm(false));
    on("readSel", () => { if (!readSelection()) setStatusTTS("沒有選取文字：請先反白要朗讀的文字"); });
    on("pause", () => ttsPause());
    on("resume", () => ttsResume());
    on("stop", () => ttsStop());
    on("task", () => status(task ? taskEnd() : taskStart(), "ok"));
    on("misfire", () => show(markMisfire(false)));
    on("test", () => status(test ? testFinish() : testStart(), "ok"));
    on("copy", async () => {
      const data = JSON.stringify({ summary: stats(), ...log }, null, 2);
      try { await navigator.clipboard.writeText(data); status("已複製紀錄 JSON", "ok"); } catch (e) { root.querySelector(".stats").textContent = data.slice(0, 4000); status("無法存取剪貼簿，已顯示於上方", "warn"); }
    });
    on("clear", () => { log = { entries: [], tasks: [], tests: [] }; persistLog(); renderStats(); status("已清除紀錄", "ok"); });
    root.querySelector("[data-o=lang]").addEventListener("change", (e) => { cfg.lang = e.target.value; saveCfg(); restartRec(); });
    root.querySelector("[data-o=rate]").addEventListener("change", (e) => { cfg.rate = Number(e.target.value); saveCfg(); if (tts.state === "playing") playFrom(tts.i); });
    root.querySelector("[data-o=feedback]").addEventListener("change", (e) => { cfg.feedback = e.target.checked; saveCfg(); });
    root.querySelector("[data-o=autoMic]").addEventListener("change", (e) => { cfg.autoMic = e.target.checked; saveCfg(); });
    root.querySelector("[data-o=local]").addEventListener("change", async (e) => {
      const box = e.target, st = root.querySelector(".localSt");
      if (!box.checked) { cfg.local = false; saveCfg(); st.textContent = "使用 Chrome 預設辨識（可能需要網路）"; restartRec(); return; }
      st.textContent = "檢查本機辨識…";
      let a = await localAvailability();
      if (a === "downloadable" || a === "downloading") {
        st.textContent = "下載本機語音模型中…";
        try { await localInstall(); a = await localAvailability(); } catch (err) { a = "error: " + err.message; }
      }
      if (a === "available") { cfg.local = true; st.textContent = `本機辨識可用（${cfg.lang}），語音不會上傳`; }
      else { cfg.local = false; box.checked = false; st.textContent = `此 Chrome 無法使用本機辨識（${a}），改用預設辨識`; }
      saveCfg(); restartRec();
    });
    root.querySelector(".bar").addEventListener("keydown", (e) => { if (e.key === "Escape") { cfg.collapsed = true; saveCfg(); renderMode(); } });
    setupDrag();
    syncOpts(); renderStats(); renderMode();
  }
  const showBar = () => { buildUI(); root.querySelector(".bar").hidden = false; applyBarSize(); applyBarPos(); };

  /* ─────────── 面板大小：整體縮放 cfg.zoom（文字、按鈕一起變大）＋ 寬高 cfg.size；換頁沿用 ─────────── */
  const ZOOMS = [0.8, 1, 1.2, 1.4, 1.6, 1.8, 2];
  function applyBarSize() {
    const bar = barEl(); if (!bar) return;
    const z = cfg.zoom || 1;
    bar.style.setProperty("--vz", String(z));
    bar.style.width = cfg.size?.w ? Math.min(cfg.size.w, innerWidth - 8) + "px" : `min(${Math.round(400 * z)}px, calc(100vw - 24px))`;
    bar.style.height = cfg.size?.h ? Math.min(cfg.size.h, innerHeight - 8) + "px" : "";
    const lv = root.querySelector(".zlv"); if (lv) lv.textContent = Math.round(z * 100) + "%";
  }
  function setCollapsed(v) {
    showBar();
    if (!!cfg.collapsed === v) return { fail: v ? "面板已是收合狀態（說「展開面板」展開）" : "面板已經是展開的" };
    cfg.collapsed = v; saveCfg(); renderMode(); applyBarPos();
    return v ? "已收合語音面板，說「展開面板」可展開" : "已展開語音面板";
  }
  function zoomBar(dir) {
    showBar();
    const old = cfg.zoom || 1;
    let i = ZOOMS.reduce((b, v, k) => (Math.abs(v - old) < Math.abs(ZOOMS[b] - old) ? k : b), 0);
    if (dir === 0) { cfg.zoom = 1; delete cfg.size; }
    else {
      i = Math.max(0, Math.min(ZOOMS.length - 1, i + dir));
      if (ZOOMS[i] === old) return { fail: dir > 0 ? "面板已是最大" : "面板已是最小" };
      cfg.zoom = ZOOMS[i];
      if (cfg.size) cfg.size = { w: cfg.size.w && Math.round(cfg.size.w * cfg.zoom / old), h: cfg.size.h && Math.round(cfg.size.h * cfg.zoom / old) };
    }
    saveCfg(); applyBarSize(); applyBarPos();
    return dir === 0 ? "語音面板已還原大小" : `語音面板大小 ${Math.round(cfg.zoom * 100)}%`;
  }
  function resizeBar(dw, dh) {
    showBar();
    if (cfg.collapsed) { cfg.collapsed = false; renderMode(); }
    const r = barEl().getBoundingClientRect();
    const w = Math.round(Math.max(260, Math.min(innerWidth - 8, r.width + dw)));
    const h = dh ? Math.round(Math.max(120, Math.min(innerHeight - 8, r.height + dh))) : cfg.size?.h;
    cfg.size = { w, ...(h ? { h } : {}) };
    saveCfg(); applyBarSize(); applyBarPos();
    return dw ? `語音面板寬度 ${w}px` : `語音面板高度 ${h}px`;
  }

  /* ─────────── 面板位置：滑鼠拖曳、方向鍵、語音移動；位置記在 cfg.pos，換頁沿用 ─────────── */
  const MARGIN = 12;
  const barEl = () => root && root.querySelector(".bar");
  function setBarPos(x, y, save = true) {
    const bar = barEl(); if (!bar) return;
    const w = bar.offsetWidth || 400, h = bar.offsetHeight || 60;
    x = Math.round(Math.max(0, Math.min(innerWidth - Math.min(w, innerWidth), x)));
    y = Math.round(Math.max(0, Math.min(innerHeight - Math.min(h, 56), y)));   // 至少保留標題列在畫面內
    bar.style.left = x + "px"; bar.style.right = "auto";
    // 在畫面下半部時以「底邊」定位：內容變多變少（訊息、展開設定）時，底邊不會跑掉
    if (y + h / 2 > innerHeight / 2 && y + h <= innerHeight) {
      const bottom = Math.round(innerHeight - y - h);
      bar.style.top = "auto"; bar.style.bottom = bottom + "px";
      cfg.pos = { x, bottom };
    } else {
      bar.style.top = y + "px"; bar.style.bottom = "auto";
      cfg.pos = { x, y };
    }
    if (save) saveCfg();
  }
  function applyBarPos() {
    const bar = barEl(), p = cfg.pos;
    if (!p || !bar || bar.hidden) return;
    const h = bar.offsetHeight || 60;
    setBarPos(p.x, typeof p.bottom === "number" ? innerHeight - h - p.bottom : p.y, false);
  }
  function resetBarPos() {
    const bar = barEl(); if (!bar) return;
    delete cfg.pos; saveCfg();
    bar.style.left = ""; bar.style.top = ""; bar.style.right = ""; bar.style.bottom = "";
  }
  function moveBarTo(where) {
    showBar();
    const bar = barEl(), r = bar.getBoundingClientRect(), w = r.width, h = r.height;
    let x = r.left, y = r.top;
    if (/左/.test(where)) x = MARGIN;
    if (/右/.test(where)) x = innerWidth - w - MARGIN;
    if (/上/.test(where)) y = MARGIN;
    if (/下/.test(where)) y = innerHeight - h - MARGIN;
    if (/中/.test(where)) { x = (innerWidth - w) / 2; y = (innerHeight - h) / 2; }
    setBarPos(x, y);
    return `語音面板已移到${where}`;
  }
  function moveBarStep(dir, px) {
    showBar();
    const r = barEl().getBoundingClientRect(), d = px || Math.round(Math.min(innerWidth, innerHeight) * 0.25);
    setBarPos(r.left + (dir === "左" ? -d : dir === "右" ? d : 0), r.top + (dir === "上" ? -d : dir === "下" ? d : 0));
    return `語音面板已往${dir}移`;
  }
  function moveBarAway() {
    showBar();
    const r = barEl().getBoundingClientRect();
    return moveBarTo(r.left + r.width / 2 > innerWidth / 2 ? "左邊" : "右邊");
  }
  function setupDrag() {
    const bar = barEl(), hd = root.querySelector(".hd"), grip = root.querySelector("[data-v=grip]");
    let drag = null;
    hd.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const t = e.composedPath()[0];
      if (t.closest && t.closest("button") && !t.closest("[data-v=grip]")) return;   // 其他按鈕照常點擊
      const r = bar.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
      hd.setPointerCapture(e.pointerId); bar.classList.add("dragging"); e.preventDefault();
    });
    hd.addEventListener("pointermove", (e) => { if (drag && e.pointerId === drag.id) setBarPos(e.clientX - drag.dx, e.clientY - drag.dy, false); });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null; bar.classList.remove("dragging"); saveCfg();
      try { hd.releasePointerCapture(e.pointerId); } catch (err) {}
    };
    hd.addEventListener("pointerup", end); hd.addEventListener("pointercancel", end);
    grip.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 80 : 20;
      const map = { ArrowLeft: "左", ArrowRight: "右", ArrowUp: "上", ArrowDown: "下" };
      if (map[e.key] && (e.ctrlKey || e.metaKey)) { e.preventDefault(); show(resizeBar(map[e.key] === "左" ? -40 : map[e.key] === "右" ? 40 : 0, map[e.key] === "上" ? -40 : map[e.key] === "下" ? 40 : 0)); }   // Ctrl＋方向鍵：改寬高
      else if (map[e.key]) { e.preventDefault(); moveBarStep(map[e.key], step); }
      else if (e.key === "Home") { e.preventDefault(); resetBarPos(); status("語音面板已回到右上角", "ok"); }
      else if (e.key === "+" || e.key === "=") { e.preventDefault(); show(zoomBar(1)); }        // 縮放
      else if (e.key === "-" || e.key === "_") { e.preventDefault(); show(zoomBar(-1)); }
      else if (e.key === "0") { e.preventDefault(); show(zoomBar(0)); }
    });
    addEventListener("resize", () => { applyBarSize(); if (cfg.pos) applyBarPos(); });
    // 拖曳右下角改變大小：開始前先改成「左上角定位」，面板才會往右下長；放開後記住寬高
    let resizing = false;
    bar.addEventListener("pointerdown", (e) => {
      const r = bar.getBoundingClientRect();
      if (cfg.collapsed || e.clientX < r.right - 22 || e.clientY < r.bottom - 22) return;
      resizing = true;
      bar.style.left = r.left + "px"; bar.style.top = r.top + "px"; bar.style.right = "auto"; bar.style.bottom = "auto";
    });
    addEventListener("pointerup", () => {
      if (!resizing) return;
      resizing = false;
      const r = bar.getBoundingClientRect();
      cfg.size = { w: Math.round(r.width), h: Math.round(r.height) };
      setBarPos(r.left, r.top);   // 會存檔並重新決定上／下定位
    }, true);
    for (const [v, d] of [["zin", 1], ["zout", -1], ["zreset", 0]]) root.querySelector(`[data-v=${v}]`).addEventListener("click", () => show(zoomBar(d)));
  }
  const hideBar = () => { if (root) root.querySelector(".bar").hidden = true; hideNumbers(); };
  function syncOpts() {
    if (!root) return;
    root.querySelector("[data-o=lang]").value = cfg.lang;
    root.querySelector("[data-o=rate]").value = String(cfg.rate);
    root.querySelector("[data-o=local]").checked = !!cfg.local;
    root.querySelector("[data-o=feedback]").checked = !!cfg.feedback;
    root.querySelector("[data-o=autoMic]").checked = cfg.autoMic !== false;
  }
  function openSection(name) { showBar(); if (cfg.collapsed) { cfg.collapsed = false; renderMode(); } const d = root.querySelector(`[data-sec=${name}]`); if (d) { d.open = true; d.scrollIntoView({ block: "nearest" }); } }
  function renderMode() {
    if (!root) return;
    const dot = root.querySelector(".dot"), mode = root.querySelector(".mode");
    dot.className = "dot" + (cfg.on ? (sleeping ? " sleep" : dictating ? " dict" : listening ? " on" : "") : "");
    mode.textContent = !cfg.on ? "語音操作：關閉" : suspended ? "語音：其他分頁使用中" : sleeping ? "語音：休眠中" : dictating ? "語音：聽寫中" : listening ? "語音：聆聽中" : "語音：連線中…";
    const t = root.querySelector("[data-v=toggle]"); t.textContent = cfg.on && suspended ? "在此分頁聆聽" : cfg.on ? "停止聆聽" : "開始聆聽";
    root.querySelector("[data-v=sleep]").textContent = sleeping ? "喚醒" : "休眠";
    root.querySelector("[data-v=sleep]").hidden = !cfg.on;
    root.querySelector(".bar").classList.toggle("mini", !!cfg.collapsed);
    const mini = root.querySelector("[data-v=mini]");
    mini.textContent = cfg.collapsed ? "＋" : "－"; mini.setAttribute("aria-expanded", String(!cfg.collapsed));
    mini.setAttribute("aria-label", cfg.collapsed ? "展開語音面板" : "收合語音面板");
  }
  function heard(t, final) {
    if (!root) return;
    const b = root.querySelector(".heard b");
    b.textContent = dictating && isSecret(dictEl) ? "•".repeat(Math.min(12, [...String(t)].length)) : t;   // 對著密碼欄聽寫時不顯示原文
    b.style.color = final ? "#111" : "#888";
  }
  function status(msg, kind) {
    if (!msg) return;
    if (typeof msg === "object") { kind = msg.fail ? "warn" : kind; msg = msg.fail || ""; }
    buildUI();
    const m = root.querySelector(".msg"); m.textContent = msg; m.className = "msg " + (kind || "");
  }
  function setStatusTTS(msg) { buildUI(); root.querySelector(".tts").textContent = msg; }
  function renderTTS() {
    if (!root) return;
    root.querySelector("[data-v=pause]").disabled = tts.state !== "playing";
    root.querySelector("[data-v=resume]").disabled = tts.state !== "paused";
    root.querySelector("[data-v=stop]").disabled = tts.state === "idle";
  }
  function renderConfirm() {
    buildUI();
    const c = root.querySelector(".confirm");
    c.hidden = !pending;
    if (pending) {
      root.querySelector(".bar").hidden = false;
      if (cfg.collapsed) { cfg.collapsed = false; renderMode(); }
      root.querySelector(".cmsg").textContent = pending.msg + "（說「確定」或「取消」）";
      root.querySelector("[data-v=yes]").focus({ preventScroll: true });
    }
  }
  function renderTest() {
    if (!root) return;
    const box = root.querySelector(".test");
    box.hidden = !test;
    if (test) box.innerHTML = `辨識率測試 ${Math.min(test.i + 1, TEST_PHRASES.length)}/${TEST_PHRASES.length}：請說 <b>「${TEST_PHRASES[test.i] || ""}」</b><br><small>說「跳過」或「結束測試」</small>`;
    root.querySelector("[data-v=test]").textContent = test ? "結束測試" : "辨識率測試";
  }
  function renderStats() {
    if (!root) return;
    const s = stats(), pct = (x) => (x * 100).toFixed(1) + "%";
    root.querySelector(".stats").textContent =
      `語音句數 ${s.utterances}｜對應到指令 ${s.matched}（${pct(s.matchRate)}）｜未辨識 ${s.unrecognized}\n` +
      `誤觸發 ${s.misfires}（佔已執行 ${pct(s.misfireRate)}）｜濾除朗讀回音 ${s.echoFiltered}\n` +
      `平均辨識信心 ${s.avgConf ? s.avgConf.toFixed(2) : "—"}\n` +
      `已完成任務 ${s.tasks}，平均每任務指令數 ${s.avgTaskCommands.toFixed(1)}\n` +
      (task ? `▶ 任務進行中：指令 ${task.commands}、語句 ${task.utterances}、未辨識 ${task.unrecognized}、誤觸發 ${task.misfires}\n` : "") +
      (s.lastTest ? `最近一次辨識率測試：指令正確率 ${pct(s.lastTest.cmdAcc)}、平均字元錯誤率 ${pct(s.lastTest.avgCER)}（${s.lastTest.n} 句）` : "尚未做辨識率測試");
    root.querySelector("[data-v=task]").textContent = task ? "結束任務" : "開始任務";
  }

  function toggleVoice() {
    if (cfg.on && suspended) { startVoice(); return "此分頁接手語音操作"; }   // 其他分頁在用 → 改由這個分頁聆聽
    if (cfg.on) { stopVoice(true); return "已關閉語音操作"; }
    startVoice(); return "已開啟語音操作（請允許麥克風）";
  }
  CORE.toggleVoice = toggleVoice;
  CORE.voiceActive = () => !!cfg.on;

  /* ═════════════════════ 訊息、還原狀態 ═════════════════════ */
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg?.type === "voice-yield") { suspendVoice("other"); reply?.({ ok: true }); return; }
    if (msg?.type === "voice-tab-score") { reply?.({ score: tabScore(msg.q), title: document.title }); return; }
    if (msg?.type === "toggle-voice") {
      reply({ message: toggleVoice() });
    } else if (msg?.type === "voice-read-selection") {
      reply({ message: readSelection(msg.text) ? "開始朗讀選取文字" : "沒有選取文字：請先反白網頁上的文字" });
    } else if (msg?.type === "voice-tts") {
      showBar();
      const ok = msg.action === "pause" ? ttsPause() : msg.action === "resume" ? ttsResume() : ttsStop();
      reply({ message: ok ? ({ pause: "已暫停朗讀", resume: "繼續朗讀", stop: "已停止朗讀" })[msg.action] : "目前沒有可控制的朗讀" });
    }
  });

  try {
    chrome.storage.local.get([CFG_KEY, LOG_KEY], (r) => {
      if (r?.[CFG_KEY]) cfg = { ...cfg, ...r[CFG_KEY] };
      if (r?.[LOG_KEY]) log = { entries: [], tasks: [], tests: [], ...r[LOG_KEY] };
      // 換頁後延續語音操作（30 分鐘內有使用），讓「只用語音」能跨頁完成任務
      // 只有正在看的分頁才開始聆聽；在背景開啟的分頁先暫停，切過來時才接手
      if (cfg.on && Date.now() - (cfg.ts || 0) < 30 * 60 * 1000) {
        if (document.visibilityState === "hidden") { suspended = true; }
        else startVoice();
      }
      else if (cfg.on) { cfg.on = false; saveCfg(); }
    });
  } catch (e) {}

  if (window.__A11Y_DEBUG) window.__a11yVoice = { handle, parse: (t) => parseFix(stripPolite(norm(t))).p?.c.id || null, stats, readSelection, ttsPause, ttsResume, ttsStop, tts, startVoice, stopVoice, showNumbers, hideNumbers, numbered: () => numbered, edit: (el, t) => editCommand(el, t, true), state: () => ({ suspended, listening, dictating, sleeping, pending: !!pending, numbersOn, task: !!task, test: !!test }), log: () => log };
})();
