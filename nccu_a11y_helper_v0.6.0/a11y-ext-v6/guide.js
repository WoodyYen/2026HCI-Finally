/* guide.js — v0.9 引導層：報讀模擬器、報讀對照、語音操作共用
 *
 * 視障使用者聽到「按鈕，搜尋」之後，還需要知道三件事：
 *   1. 它在哪裡   whereText(el)  區域（頁首／導覽／主要內容…）、在哪個標題底下、第幾個／共幾個、清單第幾項、畫面方位
 *   2. 怎麼操作   howText(el)    按 Enter 或空白鍵、會開新視窗／下載檔案／跳到本頁位置、展開後怎麼進入子選單
 *   3. 按了之後發生什麼  activate(el)  真的移動鍵盤焦點並按下，再回報結果：已展開 N 項、出現對話框、焦點移到…、頁面沒有變化
 * 另外提供 spotlight(el, text)：高對比粗框＋周圍變暗＋閃動，框旁顯示正在唸的文字，給在旁協助的人與低視力者看。
 * 這裡只產生文字與畫面標示；要用哪種方式唸（內建語音、aria-live、語音回饋）由呼叫者決定。 */
window.__A11Y_GUIDE = (H, reader) => {
  const ROLE_ZH = {
    button: "按鈕", link: "連結", textbox: "編輯欄", searchbox: "搜尋欄", combobox: "下拉選單", listbox: "清單方塊",
    checkbox: "核取方塊", radio: "選項按鈕", switch: "開關", slider: "滑桿", tab: "分頁標籤", menuitem: "選單項目",
    menuitemcheckbox: "選單項目", menuitemradio: "選單項目", option: "選項", img: "圖片", heading: "標題",
    iframe: "框架", table: "表格", spinbutton: "數字欄", treeitem: "樹狀項目"
  };
  const roleOf = (el) => {
    const r = reader.roleOf(el);
    if (r === "textbox" && (el.type === "search" || el.getAttribute("role") === "searchbox")) return "searchbox";
    return r;
  };
  const kindZh = (el) => ROLE_ZH[roleOf(el)] || "項目";
  const nameOf = (el) => (H.accName(el) || el.getAttribute?.("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 40);
  const brief = (el) => { const n = nameOf(el); return n ? `${kindZh(el)}「${n}」` : `${kindZh(el)}（沒有名稱）`; };
  const shown = (el) => {
    if (!(el instanceof Element) || el.closest("#a11y-helper-host,[hidden]")) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && el.getClientRects().length > 0;
  };

  /* ═════════════════ 1. 位置 ═════════════════ */
  const REGIONS = [
    ["[role=dialog],[role=alertdialog],dialog[open]", "對話框"],
    ["[role=search],form[role=search]", "搜尋區"],
    ["main,[role=main]", "主要內容"],
    ["nav,[role=navigation]", "導覽區"],
    ["aside,[role=complementary]", "側邊欄"],
    ["[role=banner]", "頁首"], ["[role=contentinfo]", "頁尾"],
    ["[role=region][aria-label],[role=region][aria-labelledby],section[aria-label]", "區域"]
  ];
  function regionOf(el) {
    let best = null;
    for (const [sel, zh] of REGIONS) {
      const r = el.closest(sel);
      if (r && (!best || best.el.contains(r))) best = { el: r, zh };
    }
    // header／footer 只在不屬於文章、區段時才算頁首／頁尾
    const hf = el.closest("header,footer");
    if (hf && !hf.closest("article,aside,main,nav,section") && (!best || best.el.contains(hf))) best = { el: hf, zh: hf.tagName === "HEADER" ? "頁首" : "頁尾" };
    if (!best) return null;
    const label = best.el.getAttribute("aria-label") || (best.el.getAttribute("aria-labelledby") && document.getElementById(best.el.getAttribute("aria-labelledby"))?.textContent.trim()) || "";
    return { el: best.el, text: label && label !== best.zh ? `${best.zh}「${label.slice(0, 20)}」` : best.zh };
  }
  function headingBefore(el, within) {
    let last = null;
    for (const h of document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")) {
      if (h.contains(el) || !shown(h) || h.closest("#a11y-helper-host")) continue;
      if (!(h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      if (!within || within.contains(h)) last = h;
    }
    return last ? (H.accName(last) || last.textContent || "").replace(/\s+/g, " ").trim().slice(0, 24) : "";
  }
  const CANDS = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role],[tabindex]";
  function ordinal(el, scope) {
    const role = roleOf(el);
    if (!role || !ROLE_ZH[role]) return null;
    const same = [...(scope || document).querySelectorAll(CANDS)].filter((x) => shown(x) && roleOf(x) === role);
    const i = same.indexOf(el);
    return i < 0 ? null : { i: i + 1, n: same.length };
  }
  function listPos(el) {
    const li = el.closest("li,[role=listitem],[role=menuitem],[role=option],[role=tab]");
    if (!li || !li.parentElement) return null;
    const sibs = [...li.parentElement.children].filter((c) => c.tagName === li.tagName && shown(c));
    return sibs.length > 1 ? { i: sibs.indexOf(li) + 1, n: sibs.length, sub: !!li.parentElement.closest("li") } : null;
  }
  function screenPos(el) {
    const r = el.getBoundingClientRect();
    if (r.bottom < 0) return "在目前畫面上方（已捲過）";
    if (r.top > innerHeight) return "在目前畫面下方（需要往下捲）";
    const cx = (r.left + r.right) / 2 / innerWidth, cy = (r.top + r.bottom) / 2 / innerHeight;
    const h = cx < 0.34 ? "左" : cx > 0.66 ? "右" : "中", v = cy < 0.34 ? "上" : cy > 0.66 ? "下" : "中";
    if (h === "中" && v === "中") return "在畫面中央";
    if (v === "中") return `在畫面${h}側`;
    if (h === "中") return `在畫面${v}方`;
    return `在畫面${h}${v}方`;
  }
  // detail：1 = 區域＋標題＋第幾個；2 = 再加清單位置與畫面方位
  function whereText(el, detail = 2) {
    if (!el || !el.isConnected) return "";
    const reg = regionOf(el);
    const parts = [];
    const head = headingBefore(el, reg?.el);
    parts.push(reg ? `在${reg.text}` : "不在任何地標區域內");
    if (head) parts.push(`「${head}」標題底下`);
    const ord = ordinal(el, reg?.el);
    if (ord && ord.n > 1) parts.push(`${reg ? "這一區" : "整頁"}第 ${ord.i} 個${kindZh(el)}，共 ${ord.n} 個`);
    if (detail >= 2) {
      const lp = listPos(el);
      if (lp) parts.push(`${lp.sub ? "子選單" : "清單"}第 ${lp.i} 項，共 ${lp.n} 項`);
      parts.push(screenPos(el));
    }
    return parts.join("，");
  }

  /* ═════════════════ 2. 操作方式 ═════════════════ */
  const FILE_RE = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|zip|rar|7z|csv|txt|mp3|mp4|exe|dmg)(\?|#|$)/i;
  const RISK_RE = /(刪除|移除|送出|提交|付款|結帳|購買|登出|取消訂閱|轉帳|delete|remove|submit|pay|checkout|log ?out|sign ?out)/i;
  function controlsOf(el) {
    const id = el.getAttribute("aria-controls");
    if (id) { const c = document.getElementById(id.split(/\s+/)[0]); if (c) return c; }
    const li = el.closest("li");
    if (li) { const sub = [...li.children].find((c) => c !== el && !c.contains(el) && /^(UL|OL|DIV|NAV)$/.test(c.tagName)); if (sub) return sub; }
    const nx = el.nextElementSibling;
    return nx && /^(UL|OL|DIV)$/.test(nx.tagName) ? nx : null;
  }
  function howText(el) {
    if (!el || !el.isConnected) return "";
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return "目前無法使用";
    const role = roleOf(el);
    const name = nameOf(el);
    const risk = RISK_RE.test(name) ? "注意：這可能是無法復原的動作。" : "";
    const exp = el.getAttribute("aria-expanded");
    if (role === "link") {
      const href = el.getAttribute("href") || "";
      const blank = el.target === "_blank";
      let what = "按 Enter 開啟連結";
      if (/^mailto:/i.test(href)) what = "按 Enter 會開啟寄信程式";
      else if (/^tel:/i.test(href)) what = "按 Enter 會撥打電話";
      else if (FILE_RE.test(href)) what = `按 Enter 會開啟或下載 ${(href.match(FILE_RE)[1] || "").toUpperCase()} 檔案`;
      else if (/^#./.test(href)) what = "按 Enter 會跳到本頁的另一個位置";
      return risk + what + (blank ? "，會在新分頁開啟" : "");
    }
    if (exp !== null || (el.getAttribute("aria-haspopup") && el.getAttribute("aria-haspopup") !== "false")) {
      return exp === "true" ? "子選單已展開：按 Tab 進入子選單，或按 Enter 收合" : "按 Enter 或空白鍵展開子選單，展開後按 Tab 進入";
    }
    switch (role) {
      case "button": {
        if (el.getAttribute("aria-pressed") !== null) return `切換按鈕，目前${el.getAttribute("aria-pressed") === "true" ? "已按下" : "未按下"}，按空白鍵切換`;
        const submit = el.form && (el.tagName === "BUTTON" ? (el.getAttribute("type") || "submit") === "submit" : /^(submit|image)$/i.test(el.type));
        return risk + (submit ? "按 Enter 送出表單" : "按 Enter 或空白鍵啟動");
      }
      case "textbox": case "searchbox":
        if (el.tagName === "TEXTAREA") return "可以輸入多行文字";
        return `可以輸入文字${el.required ? "（必填）" : ""}${el.form ? "，輸入後按 Enter 送出" : ""}`;
      case "combobox": return el.tagName === "SELECT" ? "用上下方向鍵選擇選項；Alt 加下方向鍵可展開清單" : "可以輸入文字，用上下方向鍵選擇建議項目";
      case "checkbox": return `按空白鍵${el.checked || el.getAttribute("aria-checked") === "true" ? "取消勾選" : "勾選"}`;
      case "radio": return "用上下方向鍵在同一組選項間切換";
      case "switch": return "按空白鍵切換開關";
      case "slider": return "用左右方向鍵調整數值";
      case "tab": return "用左右方向鍵切換分頁，按 Tab 進入分頁內容";
      case "menuitem": case "menuitemcheckbox": case "menuitemradio": return "按 Enter 選擇，用上下方向鍵移動";
      case "iframe": return "按 Tab 可進入框架內容";
      case "heading": return "這是標題，用 H 鍵可在標題之間跳";
      case "img": return "這是圖片，不能操作";
      default: return el.matches?.(CANDS) && el.tabIndex >= 0 ? "按 Enter 啟動" : "";
    }
  }

  /* ═════════════════ 3. 移動焦點、按下並回報結果 ═════════════════ */
  function focusEl(el) {
    if (!el || !el.isConnected) return false;
    if (el.getBoundingClientRect().bottom < 0 || el.getBoundingClientRect().top > innerHeight) el.scrollIntoView({ block: "center" });
    if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) {
      // 標題、圖片等原本不能聚焦：暫時加 tabindex=-1，離開後移除
      el.setAttribute("tabindex", "-1");
      el.addEventListener("blur", () => el.removeAttribute("tabindex"), { once: true });
    }
    el.focus({ preventScroll: true });
    return document.activeElement === el;
  }
  const DIALOG_SEL = "[role=dialog],[role=alertdialog],dialog[open],[aria-modal=true]";
  const LIVE_SEL = "[aria-live]:not([aria-live=off]),[role=status],[role=alert]";
  const textOfLive = () => [...document.querySelectorAll(LIVE_SEL)].filter((n) => !n.closest("#a11y-helper-host")).map((n) => n.textContent.trim()).join("｜");
  function snapshot(el) {
    return {
      href: location.href, exp: el.getAttribute("aria-expanded"), pressed: el.getAttribute("aria-pressed"),
      checked: el.checked ?? el.getAttribute("aria-checked"), value: el.value,
      dialogs: new Set([...document.querySelectorAll(DIALOG_SEL)].filter(shown)),
      live: textOfLive(), len: document.body.textContent.length
    };
  }
  const isTextField = (el) => el.isContentEditable || el.tagName === "TEXTAREA" ||
    (el.tagName === "INPUT" && !/^(button|submit|reset|checkbox|radio|file|image|range|color|hidden)$/i.test(el.type));
  function outcome(before, el) {
    if (location.href !== before.href && el.closest("a,area,form")) {
      if (location.href.split("#")[0] === before.href.split("#")[0]) {
        const t = document.getElementById(decodeURIComponent(location.hash.slice(1)));
        return t ? `已跳到本頁的「${(H.accName(t) || t.textContent || "").trim().slice(0, 24) || "指定位置"}」` : "已跳到本頁的另一個位置";
      }
      return "正在開啟新頁面";
    }
    if (!el.isConnected) return "這個項目已消失，頁面內容已更新";
    const out = [];
    const exp = el.getAttribute("aria-expanded");
    if (exp !== before.exp && exp !== null) {
      if (exp === "true") {
        const sub = controlsOf(el);
        const n = sub ? [...sub.querySelectorAll("a[href],button,[role=menuitem],input,select")].filter(shown).length : 0;
        out.push(n ? `已展開，子選單有 ${n} 個項目，按 Tab 進入第一項` : "已展開");
      } else out.push("已收合");
    }
    if (el.getAttribute("aria-pressed") !== before.pressed && before.pressed !== null) out.push(el.getAttribute("aria-pressed") === "true" ? "已按下" : "已取消按下");
    const ck = el.checked ?? el.getAttribute("aria-checked");
    if (ck !== before.checked && before.checked != null) out.push(ck === true || ck === "true" ? "已勾選" : "已取消勾選");
    const dlg = [...document.querySelectorAll(DIALOG_SEL)].filter((d) => shown(d) && !before.dialogs.has(d));
    if (dlg.length) out.push(`出現對話框${nameOf(dlg[0]) ? `「${nameOf(dlg[0])}」` : ""}${dlg[0].contains(document.activeElement) ? "，焦點已在對話框內" : "，但焦點沒有移進去，請按 Tab"}`);
    const a = document.activeElement;
    if (a && a !== el && a !== document.body && !a.closest("#a11y-helper-host") && !dlg.some((d) => d.contains(a))) out.push(`焦點移到${brief(a)}`);
    const live = textOfLive();
    if (live && live !== before.live) out.push(`網頁通知：${live.slice(0, 60)}`);
    if (!out.length && Math.abs(document.body.textContent.length - before.len) > 20) out.push("頁面內容已更新");
    return out.length ? out.join("；") : "已按下，頁面沒有明顯變化";
  }
  // 回傳 Promise<string>：按下後約 0.5 秒回報結果（等網站的動畫或非同步更新）
  function activate(el) {
    if (!el || !el.isConnected) return Promise.resolve("找不到這個項目，頁面可能已更新");
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return Promise.resolve(`${brief(el)}目前無法使用`);
    focusEl(el);
    if (isTextField(el)) return Promise.resolve(`已移到${brief(el)}，可以開始輸入`);
    if (el.tagName === "SELECT") { try { el.showPicker(); } catch (e) {} return Promise.resolve(`已開啟${brief(el)}，用上下方向鍵選擇`); }
    const before = snapshot(el);
    const leaving = el.tagName === "A" && el.target !== "_blank" && !/^(#|javascript:)/i.test(el.getAttribute("href") || "#") && el.getAttribute("role") !== "button";
    el.click();
    if (leaving) return Promise.resolve(`正在開啟新頁面「${nameOf(el)}」`);
    return new Promise((ok) => setTimeout(() => ok(outcome(before, el)), 500));
  }

  /* ═════════════════ 4. 明顯的框（spotlight） ═════════════════ */
  const CSS = `
.g-spot{position:fixed;z-index:2147483645;pointer-events:none;border:5px solid #ffbf00;outline:3px solid #000;outline-offset:0;border-radius:8px;box-shadow:0 0 0 9999px rgba(0,0,0,.22);transition:left .12s,top .12s,width .12s,height .12s}
.g-spot.pulse{animation:gPulse .45s ease-in-out 4 alternate}
@keyframes gPulse{from{border-color:#ffbf00;outline-color:#000}to{border-color:#ff1f5a;outline-color:#fff}}
.g-cap{position:fixed;z-index:2147483646;pointer-events:none;max-width:min(420px,90vw);background:rgba(0,0,0,.9);color:#ffde59;border:2px solid #ffbf00;border-radius:8px;padding:5px 10px;font:700 16px/1.4 system-ui,"Noto Sans TC",sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.5)}
.g-cap small{display:block;font-weight:400;font-size:.8em;color:#fff;margin-top:1px}
.g-spot[hidden],.g-cap[hidden]{display:none}
@media (prefers-reduced-motion: reduce){.g-spot{transition:none}.g-spot.pulse{animation:none}}
`;
  let spotUI = null, spotEl = null, spotTimer = null, raf = 0;
  // 框旁文字字級（px），與報讀模擬器字幕共用設定；13–32，預設 17
  const capSize = () => Math.max(13, Math.min(32, Number(H.getState().capSize) || 17));
  function restyle() {
    if (!spotUI) return;
    spotUI.cap.style.fontSize = capSize() + "px";
    spotUI.cap.style.maxWidth = `min(${Math.round(capSize() * 26)}px, 92vw)`;
    place();
  }
  function mountSpot() {
    if (spotUI || !H.root) return !!spotUI;
    const style = document.createElement("style"); style.textContent = CSS;
    const box = document.createElement("div"); box.className = "g-spot"; box.hidden = true; box.setAttribute("aria-hidden", "true");
    const cap = document.createElement("div"); cap.className = "g-cap"; cap.hidden = true; cap.setAttribute("aria-hidden", "true");
    H.root.append(style, box, cap);
    spotUI = { box, cap };
    restyle();
    const follow = () => { if (spotEl && !raf) raf = requestAnimationFrame(() => { raf = 0; place(); }); };
    addEventListener("scroll", follow, true); addEventListener("resize", follow);
    return true;
  }
  function place() {
    if (!spotUI || !spotEl) return;
    const { box, cap } = spotUI;
    if (!spotEl.isConnected) { clearSpot(); return; }
    const r = spotEl.getBoundingClientRect();
    const off = r.bottom < 0 || r.top > innerHeight || (!r.width && !r.height);
    box.hidden = off;
    const pad = 6;
    Object.assign(box.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: Math.max(r.width, 16) + pad * 2 + "px", height: Math.max(r.height, 16) + pad * 2 + "px" });
    if (cap.hidden) return;
    const ch = cap.offsetHeight || 60, cw = cap.offsetWidth || 300;
    let top = r.bottom + pad + 10;
    if (top + ch > innerHeight - 8) top = Math.max(8, r.top - pad - 10 - ch);
    if (off) top = r.top > innerHeight ? innerHeight - ch - 90 : 8;
    cap.style.top = top + "px";
    cap.style.left = Math.max(8, Math.min(innerWidth - cw - 8, r.left)) + "px";
  }
  // opts：{ sub: 第二行小字, ms: 幾毫秒後自動消失（0 = 不消失）, scroll: 是否捲到元素 }
  function spotlight(el, text, opts = {}) {
    if (!el || !el.isConnected || !mountSpot()) return;
    clearTimeout(spotTimer);
    spotEl = el;
    if (opts.scroll !== false) { const r = el.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) el.scrollIntoView({ block: "center" }); }
    const { box, cap } = spotUI;
    cap.replaceChildren();
    if (text) { cap.append(text); if (opts.sub) { const s = document.createElement("small"); s.textContent = opts.sub; cap.append(s); } }
    cap.hidden = !text;
    restyle();
    box.classList.remove("pulse");
    if (!H.getState().noMotion) { void box.offsetWidth; box.classList.add("pulse"); }
    place();
    if (opts.ms) spotTimer = setTimeout(clearSpot, opts.ms);
  }
  function clearSpot() {
    clearTimeout(spotTimer); spotEl = null;
    if (spotUI) { spotUI.box.hidden = true; spotUI.cap.hidden = true; }
  }

  return { whereText, howText, activate, focusEl, spotlight, clearSpot, restyle, capSize, brief, nameOf, kindZh, screenPos, _outcome: outcome };
};
