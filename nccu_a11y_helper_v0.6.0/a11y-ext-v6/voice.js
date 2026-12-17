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
  let cfg = { on: false, ts: 0, lang: "zh-TW", local: false, feedback: true, rate: 1, collapsed: false };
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
  const stripPolite = (n) => n.replace(/^(請你?|幫我|麻煩(你)?|我要|我想要?|那就|然後|嗯+|呃+)+/, "").replace(/(吧|啦|喔|哦|一下|謝謝)+$/, "");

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
  const CLICK_SEL = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[role=textbox],[onclick],[contenteditable=''],[contenteditable=true],[tabindex]:not([tabindex='-1'])";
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
    }
    return best;
  }
  function findByName(q) {
    const nq = norm(q);
    if (!nq) return [];
    let cands = clickables(true).map((el) => ({ el, s: score(el, nq) })).filter((x) => x.s > 0);
    if (!cands.length) cands = clickables(false).map((el) => ({ el, s: score(el, nq) - 5 })).filter((x) => x.s > 0); // 不在畫面內的次之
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
  function handleDictation(raw, n) {
    if (/^(結束聽寫|停止聽寫|離開聽寫|聽寫結束|完成聽寫|結束輸入|stopdictation)$/.test(n)) return { id: "dictEnd", msg: stopDictation() };
    if (!dictEl || !document.contains(dictEl)) return { id: "dictEnd", msg: stopDictation("輸入欄已消失，結束聽寫") };
    if (/^(刪除|刪掉|刪除上一句|退格|backspace|undo)$/.test(n)) return { id: "dictDel", msg: deleteLast(dictEl) ? "已刪除上一句" : "沒有可刪除的內容" };
    if (/^(清除全部|全部清除|全部刪除|清空)$/.test(n)) {
      if ("value" in dictEl) { dictEl.select(); document.execCommand("delete") || (dictEl.value = ""); } dictHist = [];
      return { id: "dictClear", msg: "已清空輸入欄" };
    }
    if (/^(送出|按enter|按下enter|enter|確認送出)$/.test(n)) { stopDictation(); return { id: "enter", msg: pressEnter() }; }
    if (/^(換行|下一行|newline)$/.test(n)) { insertText(dictEl, "\n"); dictHist.push("\n"); return { id: "dictText", msg: "已換行" }; }
    let text = raw.trim();
    PUNCT.forEach(([re, p]) => { text = text.replace(re, p); });
    if (!text) return null;
    insertText(dictEl, text); dictHist.push(text);
    return { id: "dictText", msg: `已輸入：${text}` };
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
    { id: "ttsPause", re: /^(暫停|暫停朗讀|暫停播放|先暫停|pause)$/, run: () => (ttsPause() ? "已暫停朗讀" : { fail: "目前沒有正在朗讀" }) },
    { id: "ttsResume", re: /^(繼續|繼續朗讀|繼續播放|恢復朗讀|接著唸|resume|continue)$/, run: () => (ttsResume() ? "繼續朗讀" : { fail: "目前沒有暫停的朗讀" }) },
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
    { id: "panel", re: /^(開啟|打開|顯示|關閉|隱藏)?(無障礙)?(工具列|面板)$/, run: () => { CORE.togglePanel(); return "已切換無障礙工具列"; } },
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
    { id: "down", re: /^(向|往)下(捲動|捲|滑動?|翻)?$|^(捲動|下捲|下滑|捲下去|往下翻頁|向下翻頁|下一屏|scrolldown|pagedown)$/, run: () => { scrollByY(innerHeight * 0.8); return "已向下捲動"; } },
    { id: "up", re: /^(向|往)上(捲動|捲|滑動?|翻)?$|^(上捲|上滑|捲上去|往上翻頁|向上翻頁|上一屏|scrollup|pageup)$/, run: () => { scrollByY(-innerHeight * 0.8); return "已向上捲動"; } },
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
      insertText(el, t); return `已輸入：${t}`;
    } },
    { id: "feedbackOn", re: /^(開啟|打開)語音回饋$/, run: () => { cfg.feedback = true; saveCfg(); syncOpts(); return "已開啟語音回饋"; } },
    { id: "feedbackOff", re: /^(關閉|取消)語音回饋$/, run: () => { cfg.feedback = false; saveCfg(); syncOpts(); return "已關閉語音回饋"; } },
    // 編號點擊（「5」「點 5」「第五個」「按 12 號」）
    { id: "number", re: new RegExp(`^(點擊?|點選|按下?|選擇?|第)?${NUM}(號|個|項)?$`), run: (m) => clickNumber(toNum(m[2])) },
    { id: "focus", re: /^(移到|聚焦(到)?|焦點(移到)?|跳到|移動到)(.+)$/, run: (m) => focusByName(m[4]) },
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
    [/^(方大|放到)(文字|字體)/, "放大$2"]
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
    "回上一頁", "重新整理", "跳到主要內容", "下一個", "上一個", "按enter", "聽寫", "開始聽寫", "結束聽寫",
    "開啟語音回饋", "關閉語音回饋", "確定", "取消", "這是哪裡", "我在哪裡", "怎麼操作", "列出按鈕", "列出連結", "列出欄位", "繼續列出"];
  let pyIndex = null;
  const pyKey = (arr) => arr.join(" ");
  function phoneticFix(n) {
    if (!window.__A11Y_PINYIN || !/[\u4e00-\u9fff]/.test(n)) return null;
    if (!pyIndex) pyIndex = { verbs: PY_VERBS.map((v) => ({ v, s: sylls(v) })).sort((a, b) => b.s.length - a.s.length), phrases: PY_PHRASES.map((v) => ({ v, s: sylls(v) })) };
    const s = sylls(n);
    // 1) 完整指令句
    let best = null, bestD = 9, tie = false;
    for (const ph of pyIndex.phrases) {
      if (ph.s.length !== s.length) continue;
      const d = ph.s.reduce((a, y, i) => a + (y === s[i] ? 0 : 1), 0);
      if (d < bestD) { best = ph.v; bestD = d; tie = false; } else if (d === bestD && best !== ph.v) tie = true;
    }
    if (best && (bestD === 0 || (bestD === 1 && s.length >= 4 && !tie))) return best === n ? null : best;
    // 2) 開頭動詞＋名稱（名稱保持原字；名稱至少 2 個字，避免「電機系」→ 點擊「系」）
    for (const vb of pyIndex.verbs) {
      const k = vb.s.length;
      if (s.length - k >= 2 && pyKey(s.slice(0, k)) === pyKey(vb.s) && n.slice(0, k) !== vb.v) return vb.v + n.slice(k);
    }
    return null;
  }
  function parseFix(n) {
    const p = parse(n);
    const generic = p && /^(click|focus)$/.test(p.c.id);   // 「開啟高隊比」會先被當成「開啟＋名稱」
    if (p && !generic) return { p, fixed: null };
    const f = fixMishear(n);
    if (f !== n) { const q = parse(f); if (q && !(generic && /^(click|focus)$/.test(q.c.id))) return { p: q, fixed: f }; }
    const g = phoneticFix(n);
    if (g) { const q = parse(g); if (q && !(generic && /^(click|focus)$/.test(q.c.id))) return { p: q, fixed: g }; }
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
  function isEcho(n) {
    const speaking = (syn && syn.speaking) || Date.now() - tts.lastEnd < 700;
    if (!speaking || n.length < 2) return false;
    // 短回饋常會提示「可說『聽寫』」：使用者照著說的短指令不算回音；麥克風錄到的回音通常是一整段（4 字以上）
    if (tts.fromFb && n.length < 4) return false;
    return norm(tts.spoken).includes(n);
  }
  function handle(raw, conf) {
    const n0 = norm(raw);
    if (!n0) return;
    const n = stripPolite(n0).replace(/^(.{2,}?)\1+$/, "$1");   // 「聽寫聽寫聽寫」→「聽寫」
    heard(raw, true);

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

    if (dictating) {
      const pf = phoneticFix(n0);   // 「結束停些」→ 結束聽寫（聽寫內容本身不更正）
      const r = handleDictation(raw, pf === "結束聽寫" ? pf : /^(結束|停止|離開|完成)/.test(n0) ? fixMishear(n0) : n0);
      if (!r) return;
      record({ text: raw, conf, cmd: r.id, ok: !(r.msg && r.msg.fail) });
      return show(r.msg);
    }
    if (!p) { record({ text: raw, conf, cmd: null }); return status(`沒聽懂：「${raw}」。說「說明」查看指令`, "warn"); }
    exec(p, raw, conf, fixed);
  }
  function exec(p, raw, conf, fixed) {
    let r;
    try { r = p.c.run(p.m, raw); } catch (e) { r = { fail: `執行失敗：${e.message}` }; }
    record({ text: raw, conf, cmd: p.c.id, ok: !(r && r.fail), ...(fixed ? { fixed } : {}) });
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
  function startRec() {
    if (!SR) { status("此瀏覽器不支援語音辨識（請使用桌面版 Chrome）；仍可使用朗讀功能", "warn"); return false; }
    if (listening) return true;
    rec = new SR();
    rec.lang = cfg.lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 3;
    if (cfg.local) { if ("processLocally" in rec) rec.processLocally = true; else if ("mode" in rec) rec.mode = "ondevice-only"; }
    rec.onstart = () => { listening = true; errCount = 0; consumed = {}; renderMode(); };
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i], a = r[0];
        if (r.isFinal) { clearTimeout(stableTimer); const b = bestAlt(r); consumeDelta(i, b.transcript, b.confidence, true); }
        else {
          heard(a.transcript, false);
          // 有些環境（背景聲音）Chrome 遲遲不給最終結果 → 暫定結果穩定約 0.9 秒就先處理
          clearTimeout(stableTimer);
          const idx = i, txt = a.transcript, conf = a.confidence;
          stableTimer = setTimeout(() => consumeDelta(idx, txt, conf, false), STABLE_MS);
        }
      }
      cfg.ts = Date.now(); saveCfg();
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") { cfg.on = false; saveCfg(); status("麥克風權限被拒：請在網址列左側的網站設定允許麥克風後，再開啟語音操作", "warn"); }
      else if (e.error === "network") status(cfg.local ? "本機辨識失敗，請關閉「本機辨識」改用雲端" : "語音辨識需要網路連線（雲端辨識）。可嘗試開啟「本機辨識」", "warn");
      else if (e.error === "language-not-supported") { status(`本機辨識不支援 ${cfg.lang}，已改回雲端辨識`, "warn"); cfg.local = false; saveCfg(); syncOpts(); }
      else if (e.error === "audio-capture") status("找不到麥克風", "warn");
      if (e.error !== "no-speech" && e.error !== "aborted") errCount++;
    };
    rec.onend = () => {
      listening = false; renderMode();
      if (cfg.on && errCount < 5) { clearTimeout(restartTimer); restartTimer = setTimeout(startRec, 300); }   // Chrome 靜音一段時間會自動結束 → 重啟
      else if (errCount >= 5) { cfg.on = false; saveCfg(); renderMode(); }
    };
    try { rec.start(); return true; } catch (e) { status("無法啟動語音辨識：" + e.message, "warn"); return false; }
  }
  function startVoice() {
    showBar();
    cfg.on = true; cfg.ts = Date.now(); sleeping = false; saveCfg();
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
  const restartRec = () => { if (!cfg.on) return; try { rec && rec.abort(); } catch (e) {} listening = false; clearTimeout(restartTimer); restartTimer = setTimeout(startRec, 300); };

  /* ═════════════════════ 介面（Shadow DOM，與原工具列分開） ═════════════════════ */
  let host = null, root = null, layer = null;
  const CSS = `
:host{all:initial}
/* 與工具列相同的設計規格；z-index 低於對話框（報讀對照等 modal 永遠在上面） */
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
.mini .body{display:none}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;
  const HELP = [
    ["開關", "說明／休眠／開始聆聽／關閉語音／復原／不對（標記誤觸發並復原）"],
    ["點擊", "點擊 ＋名稱（例：點擊 搜尋）；名稱重複時會顯示編號再選"],
    ["編號", "顯示編號 → 說「5」或「點 5」；隱藏編號"],
    ["捲動", "向下／向上捲動、往下一點、捲到最上面／最下面、開始往下捲 → 停"],
    ["焦點", "下一個／上一個、移到 ＋名稱、跳到主要內容、按 Enter"],
    ["位置", "這是哪裡（唸出焦點項目的區域、第幾個、操作方式）、怎麼操作"],
    ["列出", "列出按鈕／列出連結／列出欄位 → 唸出編號與名稱，再說「點 3」；繼續（聽下一組）"],
    ["聽寫", "聽寫 → 直接說內容；逗號／句號／換行／刪除／結束聽寫；或「輸入 ＋文字」"],
    ["朗讀", "朗讀選取文字／朗讀這頁、暫停、繼續、停止朗讀"],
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
  <div class="hd"><h2><span class="dot" aria-hidden="true"></span><span class="mode">語音操作</span></h2>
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
    <label><input type="checkbox" data-o="feedback">語音回饋（唸出結果、位置與操作方式；視障者請保持開啟）</label>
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
    on("toggle", () => (cfg.on ? stopVoice(true) : startVoice()));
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
    syncOpts(); renderStats(); renderMode();
  }
  const showBar = () => { buildUI(); root.querySelector(".bar").hidden = false; };
  const hideBar = () => { if (root) root.querySelector(".bar").hidden = true; hideNumbers(); };
  function syncOpts() {
    if (!root) return;
    root.querySelector("[data-o=lang]").value = cfg.lang;
    root.querySelector("[data-o=rate]").value = String(cfg.rate);
    root.querySelector("[data-o=local]").checked = !!cfg.local;
    root.querySelector("[data-o=feedback]").checked = !!cfg.feedback;
  }
  function openSection(name) { showBar(); if (cfg.collapsed) { cfg.collapsed = false; renderMode(); } const d = root.querySelector(`[data-sec=${name}]`); if (d) { d.open = true; d.scrollIntoView({ block: "nearest" }); } }
  function renderMode() {
    if (!root) return;
    const dot = root.querySelector(".dot"), mode = root.querySelector(".mode");
    dot.className = "dot" + (cfg.on ? (sleeping ? " sleep" : dictating ? " dict" : listening ? " on" : "") : "");
    mode.textContent = !cfg.on ? "語音操作：關閉" : sleeping ? "語音：休眠中" : dictating ? "語音：聽寫中" : listening ? "語音：聆聽中" : "語音：連線中…";
    const t = root.querySelector("[data-v=toggle]"); t.textContent = cfg.on ? "停止聆聽" : "開始聆聽";
    root.querySelector("[data-v=sleep]").textContent = sleeping ? "喚醒" : "休眠";
    root.querySelector("[data-v=sleep]").hidden = !cfg.on;
    root.querySelector(".bar").classList.toggle("mini", !!cfg.collapsed);
    const mini = root.querySelector("[data-v=mini]");
    mini.textContent = cfg.collapsed ? "＋" : "－"; mini.setAttribute("aria-expanded", String(!cfg.collapsed));
    mini.setAttribute("aria-label", cfg.collapsed ? "展開語音面板" : "收合語音面板");
  }
  function heard(t, final) {
    if (!root) return;
    const b = root.querySelector(".heard b"); b.textContent = t; b.style.color = final ? "#111" : "#888";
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
    if (cfg.on) { stopVoice(true); return "已關閉語音操作"; }
    startVoice(); return "已開啟語音操作（請允許麥克風）";
  }
  CORE.toggleVoice = toggleVoice;
  CORE.voiceActive = () => !!cfg.on;

  /* ═════════════════════ 訊息、還原狀態 ═════════════════════ */
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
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
      if (cfg.on && Date.now() - (cfg.ts || 0) < 30 * 60 * 1000) startVoice();
      else if (cfg.on) { cfg.on = false; saveCfg(); }
    });
  } catch (e) {}

  if (window.__A11Y_DEBUG) window.__a11yVoice = { handle, parse: (t) => parseFix(stripPolite(norm(t))).p?.c.id || null, stats, readSelection, ttsPause, ttsResume, ttsStop, tts, startVoice, stopVoice, showNumbers, hideNumbers, numbered: () => numbered, state: () => ({ dictating, sleeping, pending: !!pending, numbersOn, task: !!task, test: !!test }), log: () => log };
})();
