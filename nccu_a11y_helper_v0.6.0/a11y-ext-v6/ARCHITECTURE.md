# 無障礙助手（NCCU A11y Helper）v0.10.0：功能、技術與程式架構說明

> 安裝與快速上手請看 [README.txt](README.txt)，逐步設定與測試步驟請看 [GUIDE.txt](GUIDE.txt)。本文件說明每個功能做了什麼、用了哪些技術，以及程式碼如何組織。

## 1. 專題簡介

政大相關網站（資科系、達賢圖書館、Moodle、MIS 等）有不少無障礙問題，例如：

- 圖示按鈕沒有名稱，螢幕閱讀器只會唸「按鈕」。
- 下拉選單沒有展開狀態。
- 沒有「主要內容」地標。
- 對比不足、字太小。

無障礙助手是一個 Chrome 擴充功能，在**使用者端**修補這些問題，服務四類使用者：

| 使用者 | 主要需求 | 對應功能 |
|---|---|---|
| 視障者（螢幕閱讀器使用者） | 元素有正確名稱與角色、能用地標或標題快速跳轉、知道插件改了什麼 | 報讀修復、AI 命名、報讀對照 |
| 低視力者、長者 | 大字、高對比、不需左右捲動 | 視覺輔助、一鍵模式 |
| 閱讀障礙者 | 較寬的行距字距、較短的行寬 | 閱讀友善模式 |
| 手部或肢體操作不便者 | 大的點擊範圍、清楚的焦點框、不用滑鼠 | 大按鈕模式、語音操作 |

設計原則有三個：

1. **全部在本機執行**：不上傳網頁內容。AI 用的是 Chrome 內建的 Gemini Nano。
2. **每一項修改都可完整還原**：靠變更日誌（journal）記錄。
3. **補錯名稱比沒有名稱更危險**：判斷不出的項目不硬補，改列入「需人工處理」。

這是使用者端的補救工具，不取代網站經營者應負的無障礙責任。

---

## 2. 功能總覽

| 區塊 | 功能 | 版本 | 主要檔案 |
|---|---|---|---|
| 一、視覺與操作輔助 | 文字放大、行距字距、流動排版、滑鼠閱讀導引、三種高對比主題、放大點擊範圍、連結底線、縮短行寬、停止動畫、焦點框 | v0.6／v0.10 | `content.js` |
| 二、報讀修復與模擬器 | 規則修復、網站設定檔、本機 AI 命名、報讀模擬器、頁面檢查 | v0.6 | `content.js`、`namer.js`、`profiles.js`、`ai-*.js`、`reader.js` |
| 三、還原網站 | 還原全部；或只撤除報讀修復 | v0.6 | `content.js` |
| 四、語音操作與朗讀 | 語音指令、聽寫、高風險確認、朗讀選取文字、驗證紀錄 | v0.7 | `voice.js`、`pinyin-data.js` |
| 五、報讀對照 | 原生網頁和插件修復後即時切換、對照報告、任務成本 | v0.8 | `compare.js` |
| 六、引導層 | 位置、操作方式、按下並回報結果、明顯的框（二、四、五共用） | v0.9 | `guide.js` |

### 快捷鍵

Mac 上 Alt 鍵就是 Option 鍵，介面會自動顯示 Option。

| 快捷鍵 | 功能 | 註冊方式 |
|---|---|---|
| Alt+Shift+A | 開關完整工具列 | `chrome.commands` |
| Alt+Shift+R | 開關報讀模擬器 | `chrome.commands` |
| Alt+Shift+V | 開關語音操作 | `chrome.commands` |
| Alt+Shift+S | 朗讀選取文字 | `chrome.commands` |
| Alt+Shift+C | 開關報讀對照對話框 | 網頁內 keydown（也可在 `chrome://extensions/shortcuts` 另設） |
| Alt+Shift+N | 原生網頁 ⇄ 插件修復後 | 網頁內 keydown（同上） |

Chrome 最多只能為一個擴充功能預設 4 組快捷鍵，所以 v0.8 的兩組改在網頁內監聽，同時在 manifest 註冊沒有預設按鍵的 command，讓使用者可以自行指定。

---

## 3. 功能詳細說明

### 3.1 視覺與操作輔助

- **文字放大**：分 4 段（1.15× / 1.35× / 1.6× / 2.0×），上限 72px。依元素原本字級等比例放大，大標題和內文的層次不會被拉平。
- **行距與字距**（WCAG 1.4.12）以及**流動排版**（WCAG 1.4.10）：縮窄視窗時不出現水平捲軸。垂直排版、橫向 flex/grid、定高裁切的摺疊區都不套用，避免把版面改壞。
- **三種高對比主題**：白底黑字、深色、黑底黃字。這是用 CSS 選擇器加特徵判斷實作的，並守住幾條規則：
  - 浮動的透明頁首整條套用實色底。
  - Banner 上的文字襯主題底色，透明遮罩保持透明。
  - 透明的單色 Logo 自動反轉顏色，彩色校徽和頭像則不會變成黑方塊。
- **其他**：放大點擊範圍（44/48px）、連結一律加底線、縮短行寬、停止動畫與轉場、加強鍵盤焦點框、**滑鼠閱讀導引**（可在 Shadow DOM 內切換「單行文字螢光筆」或「整條閱讀尺」，不改動網頁 DOM 且隨色彩主題自動換色）。
- **一鍵模式**：螢幕閱讀器修復、長者／低視力、閱讀友善、手部與鍵盤操作。每種模式都是一組預設設定（`PRESETS`）。

### 3.2 報讀修復

修復分三層，前一層判斷不出來才交給下一層：

```
規則層（content.js 的 RULES + namer.js）
   ↓ 判斷不出名稱
網站設定檔（profiles.js：補特定網站的已知元素）
   ↓ 仍判斷不出
本機 AI（ai-pass.js + ai-core.js，Gemini Nano）
   ↓ 信心低
不補，列入「需人工處理」
```

**規則層**由 `content.js` 的 8 條規則依序執行（`RULES` 陣列）：

| 規則 | 修復內容（舉例） |
|---|---|
| `ruleLangViewport` | 補 `<html lang>`、解除禁止縮放的 viewport、純英文段落標 `lang="en"` |
| `ruleLandmarks` | 推定主要內容區並補 `role=main`、補頁首／頁尾／導覽／搜尋地標、新增「跳至主要內容」連結 |
| `ruleControls` | 假連結（`javascript:void(0)`、`#`）改為按鈕角色、可點擊的 div 改為按鈕、下拉選單補 `aria-expanded`，並模擬 Enter／Space 鍵盤行為；圖示按鈕補名稱 |
| `ruleCarousels` | 標示輪播區域與投影片、箭頭改為「上一張／下一張」按鈕、隱藏複製出來的投影片 |
| `ruleMedia` | 圖片 alt（取自 title 或圖說）、重複或裝飾圖片標為裝飾、iframe 補標題（YouTube、Google 地圖等）、隱藏裝飾 SVG |
| `ruleTablesForms` | 表格欄位表頭（含依粗體推定）、排版用表格標為 presentation、表單欄位補標籤、對話框角色 |
| `ruleStructure` | 標題層級跳號用 `aria-level` 修正、h1 只有網址時補名稱、麵包屑目前頁面、泛用連結（more）補上下文 |
| `ruleProfile` | 套用 `profiles.js` 中各網站的規則 |

**命名信心分級**（`namer.js` 與 `ai-pass.js` 共用）：

| 信心 | 來源 | 處理方式 |
|---|---|---|
| 高 | title、alt、已知社群網址、圖示字型 class | 直接補名稱 |
| 中 | 圖檔名、id 等間接線索 | 名稱前加「可能是：」，使用者可逐項取消 |
| 低 | 判斷不出 | 不補，列入「需人工處理」 |

### 3.3 本機 AI 推測圖示名稱（Gemini Nano）

- 使用 Chrome 內建的 **Prompt API**（`LanguageModel`，需 Chrome 138 以上），模型在本機執行，資料不外傳。
- **線索分 4 個層級**：
  1. 只用結構。
  2. 結構＋周圍文字。
  3. 結構＋文字＋按鈕截圖（多模態，預設）。
  4. 只用按鈕截圖（對照實驗用）。
- **截圖的取得方式**：背景頁呼叫 `chrome.tabs.captureVisibleTab` 擷取畫面（需要 activeTab 權限），再依元素位置裁切出按鈕的圖。
- **不讓模型直接寫中文**：Prompt API 目前的輸入輸出語言不含中文，所以：
  - 用 `responseConstraint`（JSON Schema）強制模型從固定的英文功能清單（search、menu、close…）挑一項，再由程式對應成中文；互動元件若回傳 `other` 只保留英文提示而不寫入網頁，僅圖片（`<img>`）在模型自評 `high`／`medium` 時將 `label_en` 套用為 `alt`（`medium` 加「可能是：」）。
  - 模型自評 high、但線索都很弱時，程式會把信心降為 medium（`calibrate()`）。
- **備援路徑**：內容腳本不能直接呼叫 Prompt API 時，訊息依序轉給背景 service worker 和離屏頁（`ai-offscreen.html`）。這是因為 Prompt API 需要視窗環境，service worker 本身不能用。
- **快取**：推測結果依線索簽名快取在 `chrome.storage.local`，同一頁再次造訪就不必重算。

### 3.4 報讀模擬器（`reader.js`）

讓沒有安裝 NVDA 的組員或老師也能「聽到」報讀結果。

- `buildItems()` 依無障礙樹規則走訪 DOM，產生朗讀項目。它會判斷：
  - 角色、可及名稱、狀態（已展開、必填…）
  - 地標、清單和表格的大小
  - 每個項目的語言
- 用 `speechSynthesis` 朗讀，並依每段文字的語言切換發音。可調語速 0.5×～3×，畫面上有字幕。
- 快速跳轉鍵仿照 NVDA：H（標題）、D（地標）、K（連結）、B（按鈕）、F（表單欄位）、G（圖片）、M（主要內容）、S（跳過區塊）。
- 「修復前後對照」：比較兩個版本的朗讀稿，列出逐項差異。
- `buildItems()` 由模擬器、頁面檢查、報讀對照三個功能共用，三者對「會唸什麼」的判斷因此一致。
- v0.9 起接上引導層：逐項移動時加唸操作方式、W 說明位置、Enter 真的按下並唸出結果、Shift+Enter 把焦點交給網頁（見 3.7）。
- v0.9.1 控制列改為一排精簡版：不常用的設定收進「⚙ 更多」，加入字級滑桿（`state.capSize`，與框旁文字共用）。目前項目被擋住時控制列自動移到另一端。用滑鼠點過按鈕後焦點回到控制列，避免 Enter 誤觸剛點過的按鈕。
- 模擬器、報讀對照與工具列共用同一個 shadow root，所以模擬器和對照對話框會覆寫工具列的通用 `.row`／`select`／`label` 樣式。

### 3.5 語音操作與朗讀（`voice.js`，v0.7）

- **語音指令**：用 Web Speech API 的 `SpeechRecognition`，連續辨識並要求 3 個候選結果。
  - 支援：點擊＋名稱、顯示編號後說編號、捲動、焦點移動、聽寫、視覺設定（含滑鼠閱讀導引）、一鍵模式、報讀對照。
  - 可選「本機辨識」（`processLocally`），Chrome 不支援時自動改用預設的雲端辨識。
- **高風險確認**：名稱含刪除、送出、付款、登出等字的動作，以及下載執行檔、還原全部、重新整理，都要先說「確定」才執行。
- **誤聽修正**：
  - 把聽到的字轉成無聲調拼音（`pinyin-data.js`，離線），和指令清單的拼音比對。
  - 容許 zh/z、n/l、in/ing 等常見混淆，例如「電機」會更正為「點擊」。
- **回音過濾**：麥克風聽到的若是自己正在朗讀的內容，會略過不執行。v0.9 起區分兩種情況：
  - 朗讀文章時，聽到的內容只要出現在正在唸的句子裡就略過。
  - 短的語音回饋時，只有 4 個字以上的片段才算回音，所以使用者照著提示說的「聽寫」「點 1」會照常執行。
  - 高風險確認另有一套判斷：確認提示還在唸時聽到「確定」，一律不執行；等待確認時也不唸其他回饋，避免蓋掉確認提示。
- **v0.9 給視障者的改善**：語音回饋改為預設開啟；新增「這是哪裡」「怎麼操作」「列出按鈕／連結／欄位」；點擊後唸出結果（見 3.7）。
- **驗證紀錄**：
  - 辨識率測試：指令正確率，以及用編輯距離計算的字元錯誤率（CER）。
  - 誤觸發次數、每個任務的指令數。
  - 全部可匯出成 JSON。

### 3.6 報讀對照：原生網頁 vs 插件修復後（`compare.js`，v0.8）

**目的**：讓視障使用者用**自己的螢幕閱讀器**，親耳比較「沒有插件」與「有插件」的差別，並用按鍵次數具體說明插件省下多少操作。

#### 為視障使用者做的設計

| 需求 | 設計 |
|---|---|
| 已經有慣用的螢幕閱讀器，不想被另一個聲音打斷 | 播報寫進 `aria-live="assertive"` 的區域，由 NVDA／JAWS／VoiceOver 自己唸，沿用使用者的語音和語速；內建語音（`speechSynthesis`）只在勾選後才用 |
| 不看畫面、只用鍵盤 | Alt+Shift+N／C 兩組快捷鍵，不用 NVDA 瀏覽模式會用到的單鍵（H、D、K…）；對話框按 Tab 不會跑出去，按 Esc 關閉後焦點還給原元素 |
| 切換後要知道「現在在哪個版本、這個元素差在哪」 | 焦點留在原元素，並播報：「已切換為原生網頁。目前元素，原生網頁唸作『連結，Close (Esc)』；插件修復後唸作『按鈕，關閉』」 |
| 想聽真實報讀器的唸法 | 說明中提示切換後按 NVDA+Tab（VoiceOver：VO+F3）；在原生網頁版本用 H／D／K 瀏覽，就是完全沒有插件的體驗 |
| 報告要能用報讀器快速瀏覽 | 對話框使用語意結構：`role=dialog`、`aria-modal`，`aria-describedby` 指向一句摘要；用 h2、h3、h4 分段，各段用清單 |
| 數量太多會聽不完 | 開啟對話框時只唸一句摘要；逐項差異依類型分組，原本沒有名稱的排最前面，每組最多列 40 項 |
| 重複的提醒很干擾 | 「此切換不會儲存」只在第一次切換時說 |
| 不希望誤改設定 | 切換是暫時的，不寫入 `chrome.storage`；換頁或改任何設定就結束對照 |

#### 對照報告的內容

- **摘要**：沒有名稱的元素（依按鈕、連結、圖片、表單、框架分類）、地標數、有沒有主要內容地標、標題數、沒有欄位標題的表格、語言標示，各列出原生和插件兩個數字。
- **任務成本**：
  - 從頁首用 Tab 走到主要內容要按幾次。有「跳至主要內容」連結時，改報「1 次 Tab，再按 Enter」。
  - 能不能用 D 鍵直接跳到主要內容。
- **逐項差異**：例如「原生：連結，場地與設備；插件：按鈕，場地與設備，有子選單，已收合」。每項附有「前往」按鈕。
- **複製文字報告**：純文字格式，可以直接貼進作業或簡報。

在達賢圖書館測試頁（`tests/dhl.html`）上的結果：

- 沒有名稱的元素：3 → 0。
- 地標：2 → 4，插件版新增了主要內容地標。
- 到主要內容：原生要按 10 次 Tab；插件版按 1 次 Tab 再按 Enter。
- 共 20 處唸法不同。

### 3.7 引導層：位置、操作方式、按下並回報結果（`guide.js`，v0.9）

**為什麼需要**：原本三個功能都只說「按鈕，搜尋」。對視障者而言，這只回答了「這是什麼」，沒有回答：

1. **它在哪裡？** 不知道位置，就無法向別人求助，也無法建立網頁的心智地圖。
2. **要怎麼操作？** 按 Enter 還是空白鍵？展開後要怎麼進入子選單？會不會開新視窗或下載檔案？
3. **按了之後發生什麼？** 看不到畫面時，按下去沒有聲音回饋，就無法確定有沒有成功。

此外，原本標示目前項目的框只是細外框，協助者或低視力者不容易看到。

引導層提供四個函式，三個功能共用：

| 函式 | 回答的問題 | 輸出範例 |
|---|---|---|
| `whereText(el, detail)` | 在哪裡 | 「在導覽區『主選單』，清單第 1 項，共 3 項，在畫面左上方」、「在主要內容，『最新消息』標題底下，這一區第 1 個按鈕，共 4 個」、「在目前畫面下方（需要往下捲）」 |
| `howText(el)` | 怎麼操作 | 「按 Enter 或空白鍵展開子選單，展開後按 Tab 進入」、「按 Enter 會開啟或下載 PDF 檔案」、「按 Enter 開啟連結，會在新分頁開啟」、「可以輸入文字，輸入後按 Enter 送出」 |
| `activate(el)` | 按了之後發生什麼 | 「已展開，子選單有 2 個項目，按 Tab 進入第一項」、「出現對話框『使用說明』，焦點已在對話框內」、「網頁通知：已儲存設定」、「已跳到本頁的『開放時間』」、「已按下，頁面沒有明顯變化」 |
| `spotlight(el, text, opts)` | 給協助者看的位置 | 黃黑雙色粗框、周圍變暗、閃動，框旁大字顯示正在唸的內容與操作方式 |

**`activate()` 怎麼判斷結果**：按下前先記錄快照（網址、`aria-expanded`、`aria-pressed`、勾選狀態、目前開著的對話框、網頁 live region 的文字、頁面文字長度），按下約 0.5 秒後再比對一次，依序判斷：

1. 網址變了：是同頁錨點就說跳到哪個標題，否則說「正在開啟新頁面」。只有連結或表單送出才算它造成的，避免把別的動作誤報成它的結果。
2. 元素消失了。
3. 展開／收合（並數子選單有幾個項目）、按下狀態、勾選狀態改變。
4. 出現新的對話框，以及焦點有沒有移進去。
5. 焦點移到別的元素。
6. 網頁的 `role=status`／`aria-live` 通知文字改變。
7. 以上都沒有，但頁面文字有變：「頁面內容已更新」；完全沒變：誠實地說「已按下，頁面沒有明顯變化」。

文字欄不點擊，只移入焦點（「可以開始輸入」）；下拉選單則開啟選項清單。

**三個功能如何使用引導層**：

| 功能 | 整合方式 |
|---|---|
| 報讀模擬器 | 逐項移動時加唸 `howText`（連續朗讀時不加）；「提示」可選簡潔／標準／詳細，存在 `state.srDetail`；W 唸 `whereText`；Enter 呼叫 `activate` 並唸出結果，焦點留在控制列；Shift+Enter 呼叫 `focusEl` 交給網頁；目前項目用 `spotlight` |
| 語音操作 | 語音回饋預設開啟；點擊後唸出 `activate` 的結果；「下一個」「移到…」唸出位置與操作方式；新增「這是哪裡」「怎麼操作」「列出按鈕／連結／欄位」「繼續」 |
| 報讀對照 | 切換時加唸一句 `whereText`；「前往」呼叫 `focusEl`＋`spotlight`，並播報位置與操作方式 |

**明顯的框的設計**：框和說明文字是 shadow root 裡的 `position:fixed` 元素，用 `getBoundingClientRect()` 定位，捲動或縮放視窗時重新定位。這樣網站的 `overflow:hidden` 或 CSS 都蓋不掉它。框加了 `aria-hidden="true"`，不會被螢幕閱讀器再唸一次。使用者開啟「停止動畫」或系統設定減少動態效果時，框不閃動。

---

### 3.8 介面設計（v0.10）

四個介面（工具列、彈出視窗、語音面板、報讀對照）與報讀模擬器共用同一套規格：

- 左下角完整工具列依「選擇輔助模式（含顯示調整摺疊區） → 螢幕閱讀器工具 → 檢查與報告 → 語音操作 → 還原」分段；「語音操作」按鈕與右上角語音面板即時雙向同步 `aria-pressed` 狀態。

| 項目 | 規格 | 原因 |
|---|---|---|
| 字級 | 基本 16px、說明 13.5–14px、區塊標題 17px | 低視力者可讀；說明文字仍有層次 |
| 可點擊目標 | 至少 44×44px | WCAG 2.5.5／手部操作不便者 |
| 色彩 | 主色 #003a8c、次要文字 #4a4f57（對白底約 8:1）、危險 #b00020 | 高對比、狀態可辨識 |
| 焦點框 | 3px 黃色外框＋6px 黑色外圈 | 在任何底色上都看得到 |
| 狀態 | 模式卡片用 `aria-pressed`，同時顯示「使用中」標籤 | 視覺與報讀器得到同樣的資訊 |
| 結構 | 每區用標題（h2／h3）分段；不常用的設定放進 `<details>` | 報讀器可用 H 鍵跳區；第一層只留常用功能 |
| 圖示 | `icons/ui/*.png`，`alt=""`＋`aria-hidden`；深色底上的圖示墊白色底 | 不重複唸出；黑色線條在深色底上仍清楚 |
| 快捷鍵標籤 | 畫面上 Mac 顯示 `⌥⇧R`，另附只給報讀器的「快捷鍵 Option+Shift+R」 | 畫面精簡，報讀器唸得正確 |

圖示由 `content.js` 的 `ICON()`／`iconEl()` 產生（透過 `chrome.runtime.getURL` 取得圖檔網址，也提供給 `reader.js`／`voice.js` 使用）；測試環境沒有這個 API 時只顯示文字。工具列、模擬器、報讀對照共用同一個 shadow root，所以模擬器與對照對話框會覆寫工具列的通用 `.row`／`select`／`label` 樣式；語音面板的圖層低於對話框，報讀對照開啟時永遠在最上面。

---

## 4. 使用技術

| 技術 | 用途 |
|---|---|
| Chrome Extension Manifest V3 | content scripts、背景 service worker、彈出視窗、`commands`、`contextMenus`、`offscreen` |
| Content Scripts（`document_idle`） | 10 個腳本依序注入每個網頁，共用同一個 isolated world |
| Shadow DOM（open） | 工具列、模擬器、語音面板、對照對話框都放在 `#a11y-helper-host` 的 shadow root 內，網站的 CSS 影響不到；報讀器仍可讀取 |
| WAI-ARIA | `role`、`aria-label`、`aria-expanded`、`aria-level`、`aria-roledescription`、`aria-live`、`aria-modal` 等，修復網頁也標示自己的介面 |
| WCAG 2.1 | 設計依據，例如 1.4.10 流動排版、1.4.12 文字間距、2.4.1 跳過區塊、4.1.2 名稱、角色、值 |
| MutationObserver | 動態載入的內容出現時（800ms 防抖），重新套用修復與視覺設定 |
| `chrome.storage.local` | 依網域記住設定、AI 推測快取、語音與對照的偏好設定 |
| Web Speech API：`speechSynthesis` | 報讀模擬器、朗讀選取文字、語音回饋、對照的內建語音 |
| Web Speech API：`SpeechRecognition` | 語音指令與聽寫（可選 `processLocally` 本機辨識） |
| Chrome Prompt API（Gemini Nano） | 本機 AI 推測圖示名稱，用 `responseConstraint` 限定輸出，支援多模態圖片輸入 |
| `chrome.tabs.captureVisibleTab` | 為多模態 AI 擷取畫面，再裁切出按鈕 |
| Offscreen Document | 讓 Prompt API 在有視窗的環境下執行（備援路徑） |
| Playwright＋axe-core | 自動化測試：axe 違規數前後對照、鍵盤操作、模擬器、AI 管線、語音、報讀對照 |

不使用任何第三方執行期函式庫或建置工具：全部是原生 JavaScript，載入資料夾就能用。

---

## 5. 程式架構

### 5.1 檔案一覽

| 檔案 | 行數（約） | 職責 |
|---|---|---|
| `manifest.json` | — | 權限（storage、activeTab、offscreen、contextMenus）、快捷鍵、content scripts 載入順序、擴充功能圖示、`web_accessible_resources`（開放 `icons/ui/*.png` 給網頁內的介面讀取） |
| `icons/` | — | `icon.svg`（擴充功能圖示）與 `icon16/32/48/128.png`（Chrome 工具列用，Chrome 不接受 SVG）；`ui/*.png` 為 25 個介面圖示，由 `ui/_sprite.png` 切出 |
| `background.js` | 69 | 轉發快捷鍵與右鍵選單到分頁、截圖、建立離屏頁轉發 AI 請求 |
| `popup.html`／`popup.js` | 212 | 彈出視窗：一鍵模式、開啟各功能、AI 模型下載與診斷 |
| `profiles.js` | 46 | 各網站設定檔（網域比對、網站名稱、主要內容選擇器、補名稱規則） |
| `namer.js` | 163 | 規則命名器：圖示按鈕和連結的名稱推測與信心分級 |
| `ai-core.js` | 144 | Prompt API 封裝：可用性檢查、下載、建立 prompt、JSON Schema、信心校正、英文轉中文 |
| `ai-pass.js` | 265 | AI 命名層：收集線索、截圖裁切、選擇呼叫路徑、快取、套用名稱 |
| `reader.js` | 585 | 報讀模擬器與 `buildItems()`／`lineOf()`／`textOf()`／`roleOf()` |
| `guide.js` | 298 | v0.9 引導層：位置、操作方式、按下並回報結果、明顯的框 |
| `compare.js` | 398 | v0.8 報讀對照：即時切換、對照報告、對話框、播報 |
| `content.js` | 1906 | 主引擎：狀態、變更日誌、視覺 CSS、滑鼠閱讀導引、報讀修復規則、頁面檢查、工具列、觀察動態內容、訊息處理 |
| `pinyin-data.js` | 3 | 離線拼音表（語音誤聽修正用） |
| `voice.js` | 1152 | v0.7 語音操作與朗讀（v0.9 接上引導層） |
| `ai-offscreen.html`／`.js` | 21 | 離屏頁：在視窗環境下執行 Prompt API |
| `tests/` | — | Playwright 測試與離線模擬頁 |

### 5.2 載入順序與模組關係

`manifest.json` 依下列順序注入內容腳本：

```
profiles.js → namer.js → ai-core.js → ai-pass.js → reader.js → guide.js → compare.js → content.js → pinyin-data.js → voice.js
```

前方的檔案只**定義工廠函式**，掛在 `window.__A11Y_*` 上，本身不做事。`content.js` 載入後建立共用工具物件 `H`，再把 `H` 傳給各工廠函式建立模組，建立順序是 reader → guide → compare。guide 建好後掛在 `H.guide`，reader 在執行時才透過 `H.guide` 使用它，因此兩者不會互相依賴建立順序。`voice.js` 最後載入，透過 `content.js` 公開的 `window.__A11Y_CORE`（含 `CORE.guide`）操作，並將 `toggleVoice`／`voiceActive` 註冊回 `CORE` 供工具列按鈕呼叫與同步狀態。

```mermaid
flowchart TD
  subgraph Page["網頁（content scripts）"]
    P[profiles.js<br/>__A11Y_PROFILES] --> C
    N[namer.js<br/>__A11Y_NAMER] --> C
    AC[ai-core.js<br/>A11Y_AI] --> AP
    AP[ai-pass.js<br/>__A11Y_AIPASS（H）] --> C
    R[reader.js<br/>__A11Y_READER（H）] --> C
    G[guide.js<br/>__A11Y_GUIDE（H, reader）] --> C
    CP[compare.js<br/>__A11Y_COMPARE（H, reader）] --> C
    G -.->|H.guide／CORE.guide| R
    G -.-> CP
    G -.-> V
    C[content.js<br/>狀態、變更日誌、規則、工具列<br/>建立 H] -->|__A11Y_CORE| V[voice.js]
    PY[pinyin-data.js] --> V
  end
  BG[background.js<br/>service worker] <-->|chrome.runtime 訊息| C
  BG <-->|ai-suggest／ai-status| OFF[ai-offscreen<br/>Prompt API]
  POP[popup.html／popup.js] -->|chrome.tabs.sendMessage| C
  POP -->|直接呼叫| AC
  KB[chrome.commands<br/>右鍵選單] --> BG
```

**共用工具物件 `H`**（定義在 `content.js` 的「提供給 ai-pass.js／reader.js 的共用函式」段落）：

- DOM 工具：`$$`、`ownText`、`contentName`、`accName`、`visible`、`cssPath`
- 文字語言：`L`（介面語言跟瀏覽器）、`LP`（注入網頁的文字跟網頁語言）
- 狀態：`getState`、`setState`、`root`（shadow root）
- 修復相關：`applyInferred`、`getUnresolved`、`markResolved`、`isIgnored`、`withoutFixes`
- v0.8 新增：`getView`、`isOverridden`、`setView`、`withView`、`onViewChange`
- v0.9 新增：`guide`（引導層物件）

### 5.3 核心機制一：變更日誌（可完整還原）

所有對網頁的修改，都只經過三個函式：

| 函式 | 作用 | 記錄的內容 |
|---|---|---|
| `jset(el, attr, value, tag, meta)` | 設定屬性 | 原本有沒有這個屬性、原值、新值、修復類別、信心與來源 |
| `jlisten(el, type, fn)` | 加上事件監聽器 | 元素、事件類型、處理函式 |
| `jadd(node, parent, ref, tag)` | 新增節點（例如「跳至主要內容」連結） | 新增的節點與修復類別 |

`undoAll()` 由後往前撤除日誌裡的每一筆。撤除時**只還原「仍是我們設定的值」的屬性**，網站之後自己改的值不會被覆蓋。

這套日誌同時用在三個地方：

- 「修復明細」依 tag 統計，並讓使用者逐項取消。
- 「複製報告 (JSON)」輸出修復前後的值。
- 報讀對照切換到原生版本。

測試（`run.js`、`comparetest.js`）會驗證：還原後的 DOM 與原始網頁完全相同。

### 5.4 核心機制二：狀態與 commit 流程

```
使用者操作（工具列／彈出視窗／語音／快捷鍵）
  → 修改 state
  → commit()
      ├─ 結束報讀對照的暫時切換（viewOverride = null）
      ├─ applyClasses()：在 <html> 加上視覺設定的 class，由 CSS 生效
      ├─ save()：寫入 chrome.storage.local（依網域，另有一份全域）
      ├─ state.fixes ? runFixes() : undoAll()
      └─ 依需要啟動或停止 MutationObserver
```

`runFixes()` 依序執行 `RULES`，再執行 AI 層（`ai.applyCached()`、`ai.schedule()`）。

### 5.5 核心機制三：報讀對照的版本切換（v0.8）

`content.js` 新增一個**不會儲存**的變數，以及一個判斷函式：

```js
let viewOverride = null;   // null = 依使用者設定；"native" = 原生網頁；"plugin" = 插件修復後
const fixesOn = () => (viewOverride ? viewOverride === "plugin" : state.fixes);
```

所有「要不要套用修復」的判斷都改用 `fixesOn()`，包括：

- MutationObserver 重新修復動態內容時
- 頁面檢查
- `withoutFixes`

因此切到原生版本後，網站動態載入的內容也不會被偷偷修復。

| API | 行為 |
|---|---|
| `H.setView(v)` | 切換並保持在該版本：從「有修復」切到「沒修復」時呼叫 `undoAll()`，反方向則呼叫 `runFixes(true)` 並套用 AI 快取；最後觸發 `H.onViewChange` 更新介面 |
| `H.withView(v, fn)` | 暫時切到指定版本執行 `fn`（例如計算唸法或報告），在同一個 tick 內切回，畫面不會閃 |

`compare.js` 切換時的流程：

```mermaid
sequenceDiagram
  participant U as 使用者（鍵盤＋螢幕閱讀器）
  participant CP as compare.js
  participant C as content.js（H）
  participant R as reader.js
  U->>CP: Alt+Shift+N（焦點在某元素）
  CP->>C: withView("native", …)
  C->>R: buildItems() → 原生唸法
  CP->>C: withView("plugin", …)
  C->>R: buildItems() → 插件唸法
  CP->>C: setView(目標版本)（undoAll／runFixes）
  C-->>CP: onViewChange → 更新角落標示與對話框
  CP->>U: aria-live 播報「已切換為…；原生唸作…；插件唸作…」
  Note over U: 按 NVDA+Tab／VO+F3<br/>聽真實報讀器重唸
```

計算任務成本時，「主要內容」的位置一律以插件找到的 `main` 元素為準。兩個版本裡它是同一個 DOM 元素，所以能用它計算原生網頁到主要內容前有幾個 Tab 停點。

### 5.6 訊息流

| 來源 | 訊息 | 處理者 |
|---|---|---|
| 快捷鍵 A／R | `toggle-panel`、`toggle-sim` | background 轉給 content.js |
| 快捷鍵 V／S、右鍵選單 | `toggle-voice`、`voice-read-selection` | background 轉給 voice.js |
| 自訂快捷鍵、彈出視窗 | `toggle-compare`、`toggle-native-view` | content.js 交給 compare.js |
| 彈出視窗 | `preset`、`voice-tts` | content.js、voice.js |
| ai-pass.js | `ai-capture`（截圖）、`ai-suggest`、`ai-status` | background 處理截圖，或轉給離屏頁 |

### 5.7 介面隔離

- 所有注入的介面都在同一個 shadow host（`#a11y-helper-host`）裡。
- 修復規則、頁面檢查、`buildItems()` 都會排除這個元素，避免「修到自己」。
- 「跳至主要內容」連結（`#a11y-skip-link`）是插件加進網頁的元素，報讀對照把它當網頁的一部分來比較。

---

## 6. 測試

在 `tests/` 資料夾執行。若沒有 Playwright 內建的 Chromium，全部 7 支測試皆可加 `PW_CHANNEL=chrome` 改用系統的 Chrome。

| 測試 | 內容 |
|---|---|
| `run.js` | 三個模擬頁的 axe-core 違規數前後對照（dhl 24→10、cs 16→9、mis 25→19），以及還原後 DOM 是否與原始相同 |
| `kb.js` | 「跳至主要內容」、焦點框、320px 流動排版 |
| `simtest.js` | 模擬器的快捷鍵、語速、語言發音、修復前後對照 |
| `aitest.js` | AI 推測管線（模擬模型） |
| `voicetest.js` | 語音指令、聽寫、高風險確認、朗讀控制、誤觸發與任務指令數（91 項） |
| `comparetest.js` | 報讀對照：切換與播報內容、焦點保留、DOM 完整還原、對話框語意與鍵盤操作、改設定即結束對照、內建語音 |
| `guidetest.js` | 引導層（49 項）：位置、操作方式、按下後的各種結果、明顯的框、模擬器 W／Enter／Shift+Enter、語音「這是哪裡」「列出按鈕」、對照「前往」，以及工具列語音鈕與滑鼠閱讀導引 |

`cs.html`、`dhl.html`、`mis.html` 是依政大網站的問題模式建置的離線模擬頁，不是真實網站的 DOM。

目前狀態：以上 7 支自動化測試已於本機 Chrome 環境（`PW_CHANNEL=chrome`）全數通過。

---

## 7. 擴充方式

- **新增網站規則**：在 `profiles.js` 加一筆，欄位有 `match`（網域正規表示式）、`siteName`、`lang`、`main`、`rules[{selector, text, label}]`。選擇器對不上時只是不生效，不會出錯。
- **新增修復規則**：
  1. 在 `content.js` 寫 `ruleXxx()`。
  2. 一律用 `jset`／`jlisten`／`jadd` 修改網頁，才能被還原與統計。
  3. 加入 `RULES` 陣列。
- **新增語音指令**：在 `voice.js` 的 `CMDS` 加一筆 `{ id, re, run }`，並把標準說法加入 `PY_PHRASES`，才能用拼音修正誤聽。
- **新增操作說明或結果判斷**：在 `guide.js` 的 `howText()` 加一種角色的說明，或在 `outcome()` 加一種變化的判斷；三個功能會一起受惠。
- **新增對照指標**：在 `compare.js` 的 `metrics()` 計算，再加到 `summaryLines()` 或 `costLines()`。兩個版本會自動透過 `withView` 各算一次。

---

## 8. 已知限制

- 報讀模擬器和報讀對照的「唸法」是依無障礙樹規則近似推算，不等於 NVDA、JAWS 或 VoiceOver 的真實輸出。
- 尚未實機驗證：真實 Gemini Nano 的準確度、離屏頁備援、NVDA／VoiceOver，也還沒有和視障使用者做過實際測試。
- `profiles.js` 的規則是依頁面文字推測的，尚未用真實 DOM 逐一驗證。
- 語音指令只能在桌面版 Chrome／Edge 使用，不會進入 iframe。
- 報讀對照只比較報讀修復；視覺設定（字級、高對比）不受切換影響。
- 引導層「按下後的結果」是比較按下前後約 0.5 秒的頁面變化推測的；網站更新較慢時，可能報成「沒有明顯變化」。
- 尚未實作：離線標註資料集與持續蒐集管線、暫停網站輪播自動播放、語音的網格覆蓋。
