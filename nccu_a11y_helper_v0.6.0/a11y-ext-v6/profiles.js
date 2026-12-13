/* 網站設定檔：讓同一套引擎針對個別網站補上「通用規則判斷不出來」的資訊。
 * ⚠ 下面政大網站的規則是依 2026-11 的頁面文字推測，尚未用真實 DOM 逐一驗證；
 *   若選擇器對不上，只是不生效，不會壞掉。可自行新增。
 *
 * 欄位：
 *   id / match         設定檔名稱、網域比對
 *   siteName           網站名稱（用於 Logo 連結、h1 只有網址時的替代名稱）
 *   lang               頁面語言（網址／內容判斷不出來時使用）
 *   launcher           true = 在這個網站左下角一直顯示 ♿ 按鈕
 *   main               主要內容區的選擇器
 *   rules[]            {selector, text?, label?, attrs?}  對符合的元素補名稱或屬性（text 為可見文字的比對，避免選擇器太寬）
 */
window.__A11Y_PROFILES = [
  {
    id: "nccu-cs", match: /(^|\.)cs\.nccu\.edu\.tw$/i,
    siteName: "政大資訊科學系", lang: "zh-Hant", launcher: true,
    rules: [
      { selector: 'a[href="#top"]', text: /^TOP$/i, label: "回到頁首" },
      { selector: 'a[href*="lang=en"]', text: /^EN$/i, label: "切換為英文版" },
      { selector: 'a[href*="lang=tw"]', text: /^(TW|中文)$/i, label: "切換為中文版" }
    ]
  },
  {
    id: "nccu-dhl", match: /(^|\.)dhl\.lib\.nccu\.edu\.tw$/i,
    siteName: "政大達賢圖書館", lang: "zh-Hant", launcher: true,
    main: "#start-C",
    rules: [
      { selector: 'a[href="#headsearch"]', text: /^search$/i, label: "跳到搜尋區" }
    ]
  },
  {
    id: "nccu-mis", match: /(^|\.)mis2?\.nccu\.edu\.tw$/i,
    siteName: "政大資訊管理學系", lang: "zh-Hant", launcher: true,
    rules: []
  },
  {
    id: "nccu", match: /(^|\.)nccu\.edu\.tw$/i,
    siteName: "國立政治大學", lang: "zh-Hant", launcher: true,
    rules: []
  },
  {
    id: "europigeon", match: /(^|\.)europigeon\.com$/i,
    siteName: "歐盟賽鴿資訊網", lang: "zh-Hant", launcher: true,
    rules: []
  }
];
