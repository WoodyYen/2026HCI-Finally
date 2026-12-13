/* 規則層命名器：替「沒有名稱」的圖示按鈕／連結推測名稱，並回報信心程度。
 *  high：來源明確（title、alt、已知社群網址、圖示字型 class…）→ 直接補名稱
 *  mid ：來源較間接（圖檔名、id…）→ 名稱前加「可能是：」
 *  low ：判斷不出 → 不補，列入「需人工處理」
 * 這一層不需要網路，也不使用 AI；之後若要接本機 AI（Gemini Nano），可以在
 * inferName() 回傳 null 時再呼叫，並沿用同樣的 high/mid/low 處理。 */
(() => {
  // [正規表示式, 中文名稱, English name]（順序重要：越具體越前面）
  const ICONS = [
    [/zoom-?in|search-plus|magnify-plus/i, "放大", "Zoom in"],
    [/zoom-?out|search-minus|magnify-minus/i, "縮小", "Zoom out"],
    [/back-?to-?top|scroll-?(to-?)?top|go-?top|to-?top|arrow-up|chevron-up|angle-up/i, "回到頁首", "Back to top"],
    [/\b(search|srch|magnif\w*)\b|fa-search|bi-search|icon-search|glyphicon-search/i, "搜尋", "Search"],
    [/hamburger|burger|navbar-toggler|menu-toggle|toggle-menu|nav-toggle|menu-btn|btn-menu|fa-bars|bi-list\b|icon-menu|mobile-menu|\bmenu\b/i, "選單", "Menu"],
    [/\b(close|btn-close|dismiss|fa-times|fa-xmark|icon-close|bi-x)\b|bi-x-/i, "關閉", "Close"],
    [/\bpause\b|fa-pause|bi-pause/i, "暫停", "Pause"],
    [/\bplay\b|fa-play|bi-play/i, "播放", "Play"],
    [/\bhome\b|fa-home|bi-house|icon-home/i, "回首頁", "Home"],
    [/\bshare\b|fa-share|bi-share/i, "分享", "Share"],
    [/\bprint(er)?\b|fa-print|bi-printer/i, "列印", "Print"],
    [/\b(e-?mail|envelope)\b|fa-envelope|bi-envelope/i, "電子郵件", "Email"],
    [/\bdownload\b|fa-download|bi-download/i, "下載", "Download"],
    [/\b(log-?in|sign-?in)\b|fa-sign-in/i, "登入", "Log in"],
    [/\b(user|account|member|person)\b|fa-user|bi-person/i, "會員帳號", "Account"],
    [/\b(lang|language|globe|translate)\b|fa-globe|bi-globe/i, "切換語言", "Language"],
    [/\bfull-?screen\b|fa-expand|bi-fullscreen/i, "全螢幕", "Fullscreen"],
    [/\b(cart|basket)\b|fa-shopping-cart/i, "購物車", "Cart"],
    [/\brss\b|fa-rss/i, "RSS 訂閱", "RSS"],
    [/\bphone\b|\btel\b|fa-phone/i, "電話", "Phone"],
    [/map-marker|map-pin|\blocation\b/i, "地圖位置", "Location"],
    [/\bcalendar\b|fa-calendar/i, "行事曆", "Calendar"],
    [/\bfacebook\b|fa-facebook/i, "Facebook", "Facebook"],
    [/\binstagram\b|fa-instagram/i, "Instagram", "Instagram"],
    [/\byoutube\b|fa-youtube/i, "YouTube", "YouTube"],
    [/\bline\b|fa-line/i, "LINE", "LINE"]
  ];
  const PREV = /prev(ious)?|left[-_ ]?arrow|arrow[-_ ]?left|chevron-left|angle-left|caret-left|btn-left|\bleft\b/i;
  const NEXT = /\bnext\b|right[-_ ]?arrow|arrow[-_ ]?right|chevron-right|angle-right|caret-right|btn-right|\bright\b/i;

  const HREF = [
    [/(^|\/\/)([\w.-]*\.)?facebook\.com|fb\.me/i, "Facebook", "Facebook"],
    [/instagram\.com/i, "Instagram", "Instagram"],
    [/youtube\.com|youtu\.be/i, "YouTube", "YouTube"],
    [/line\.me|lin\.ee/i, "LINE", "LINE"],
    [/(^|\/\/)(www\.)?(twitter|x)\.com/i, "X（Twitter）", "X (Twitter)"],
    [/linkedin\.com/i, "LinkedIn", "LinkedIn"],
    [/github\.com/i, "GitHub", "GitHub"],
    [/threads\.net/i, "Threads", "Threads"],
    [/^mailto:/i, "電子郵件", "Email"],
    [/^tel:/i, "電話", "Phone"]
  ];

  // 英文控制項 → 中文（燈箱、輪播常見，在中文頁面上改成中文）
  const LOCALIZE = [
    [/^close(\s*\(esc\))?$/i, "關閉"],
    [/^(previous|prev)(\s*\(arrow left\))?$/i, "上一張"],
    [/^next(\s*\(arrow right\))?$/i, "下一張"],
    [/^zoom in\s*\/\s*out$|^zoom$/i, "放大／縮小"],
    [/^toggle fullscreen$/i, "切換全螢幕"],
    [/^share$/i, "分享"],
    [/^cancel$/i, "取消"],
    [/^ok$/i, "確定"],
    [/^menu$/i, "選單"],
    [/^search$/i, "搜尋"]
  ];

  const MEANINGLESS = [
    /^$/,
    /^(image|img|photo|picture|pic|icon|logo|banner|spacer|blank|untitled|thumbnail|圖片|圖示|相片|照片|這是一張圖片|圖像|無標題)$/i,
    /\.(png|jpe?g|gif|svg|webp|bmp)$/i,
    /^(img|image|dsc|demo|photo|pic|icon|logo|banner)[-_ ]?\d*$/i,
    /^\d+$/,
    /^[\s\p{P}\p{S}_]+$/u,                // 只有標點／符號：>> 。。 *** :::（注意：不能用 \W，會把中文當符號）
    /^\/?[\w\-./]*[?=&][\w\-./?=&%]*$/,   // 網址片段：/?Lang=zh-tw
    /^https?:\/\//i
  ];
  const isMeaningless = (s) => {
    s = (s || "").replace(/\s+/g, " ").trim();
    return MEANINGLESS.some((re) => re.test(s));
  };

  const lastTokens = (str) => (str || "").replace(/[_\-./]+/g, " ").replace(/\d+/g, " ");

  function carouselCtx(el) {
    if (el.closest('[class*=slick],[class*=swiper],[class*=owl],[class*=carousel],[class*=slider],[class*=banner],[class*=flexslider]')) return "slide";
    if (el.closest('[class*=pagination],[class*=pager],[class*=page-nav],[class*=paging]')) return "page";
    return "generic";
  }

  /** 回傳 {name, conf:"high"|"mid", src} 或 null */
  function inferName(el, zhPage) {
    const pick = (zhEn) => (zhPage ? zhEn[0] : zhEn[1]);

    // 1. 內部可靠來源：子元素 title／data-tooltip／svg title
    // querySelector() does not include the element itself. This covers bare images and icon buttons.
    const direct = el.matches?.("[title],[data-original-title],[data-bs-original-title],[data-tooltip],[data-title]")
      ? el : el.querySelector("[title],[data-original-title],[data-bs-original-title],[data-tooltip],[data-title]");
    if (direct) {
      const t = (direct.getAttribute("title") || direct.getAttribute("data-original-title") || direct.getAttribute("data-bs-original-title") ||
        direct.getAttribute("data-tooltip") || direct.getAttribute("data-title") || "").trim();
      if (t && !isMeaningless(t)) return { name: t, conf: "high", src: "子元素 title" };
    }

    // 2. 連結網址：社群、mailto、tel
    const href = el.getAttribute("href") || "";
    for (const [re, z, e] of HREF) {
      if (re.test(href)) {
        let n = pick([z, e]);
        if (/^mailto:/i.test(href)) n += "：" + href.replace(/^mailto:/i, "").split("?")[0];
        if (/^tel:/i.test(href)) n += "：" + href.replace(/^tel:/i, "");
        return { name: n, conf: "high", src: "連結網址" };
      }
    }

    // 3. 輪播圓點 / 分頁圓點
    const dots = el.closest('[class*=dots],[class*=indicator],[class*=bullet]');
    if (dots) {
      const sibs = [...dots.querySelectorAll("li,button,a,span")].filter((x) => x.closest('[class*=dots],[class*=indicator],[class*=bullet]') === dots && !x.querySelector("li,button,a"));
      const idx = sibs.indexOf(el.closest("li") && sibs.includes(el.closest("li")) ? el.closest("li") : el);
      if (idx >= 0) return { name: zhPage ? `前往第 ${idx + 1} 張` : `Go to slide ${idx + 1}`, conf: "high", src: "輪播圓點位置" };
    }

    // 4. 圖示字型 class、自己的 class
    const iconEls = [el, ...el.querySelectorAll("i,span,svg,img,em,use")].slice(0, 6);
    const classStr = iconEls.map((x) => (typeof x.className === "string" ? x.className : x.getAttribute?.("class") || "")).join(" ");
    const ctx = carouselCtx(el);
    const test = (str, src, conf) => {
      if (PREV.test(str) && !/\bnext\b/i.test(str)) {
        return { name: ctx === "slide" ? pick(["上一張", "Previous slide"]) : ctx === "page" ? pick(["上一頁", "Previous page"]) : pick(["上一個", "Previous"]), conf, src };
      }
      if (NEXT.test(str) && !/prev/i.test(str)) {
        return { name: ctx === "slide" ? pick(["下一張", "Next slide"]) : ctx === "page" ? pick(["下一頁", "Next page"]) : pick(["下一個", "Next"]), conf, src };
      }
      for (const [re, z, e] of ICONS) if (re.test(str)) return { name: pick([z, e]), conf, src };
      return null;
    };
    let r = test(classStr, "class 名稱", "high");
    if (r) return r;

    // 5. 圖檔名、svg <use> 符號名、id、data-*（較間接 → 中等信心）
    const img = el.tagName === "IMG" ? el : el.querySelector("img");
    const srcName = img ? decodeURIComponent((img.getAttribute("src") || "").split("?")[0].split("/").pop() || "") : "";
    const useRef = el.querySelector("use")?.getAttribute("href") || el.querySelector("use")?.getAttribute("xlink:href") || "";
    const extra = [lastTokens(srcName), lastTokens(useRef), el.id, el.getAttribute("data-action") || "", el.getAttribute("data-target") || "", el.getAttribute("name") || ""].join(" ");
    r = test(extra, "圖檔名／id", "mid");
    if (r) return r;

    // 6. 網址最後一段路徑剛好是關鍵字（/search、/login…）才採用（中等）
    try {
      const last = new URL(href, location.href).pathname.split("/").filter(Boolean).pop() || "";
      if (/^(search|login|home|print|download|share|contact|calendar|rss)(\.\w+)?$/i.test(last)) r = test(last.replace(/\.\w+$/, ""), "網址路徑", "mid");
    } catch (e) { r = null; }
    return r;
  }

  const localize = (txt) => {
    const t = (txt || "").replace(/\s+/g, " ").trim();
    for (const [re, zh] of LOCALIZE) if (re.test(t)) return zh;
    return null;
  };

  window.__A11Y_NAMER = { inferName, isMeaningless, localize, carouselCtx };
})();
