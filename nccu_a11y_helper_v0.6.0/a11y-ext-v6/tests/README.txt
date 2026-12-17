自動化測試套件（Playwright + axe-core）
========================================
安裝與執行：
  cd tests
  npm i playwright axe-core
  node run.js      # axe-core 前後對照測試（cs.html / dhl.html / mis.html）與完整還原檢查
  node kb.js       # 鍵盤跳至主要內容、焦點外框與 320px 流動排版測試
  node simtest.js  # 報讀模擬器快捷鍵、語速與修復前後對照測試
  node aitest.js   # AI 推測管線測試（使用 ai.html 與模擬模型）
  node comparetest.js  # 報讀對照：原生 ⇄ 插件即時切換、播報內容、對話框鍵盤操作與焦點、完整還原
  node guidetest.js    # 引導層（位置／操作／結果／框）、工具列語音鈕與滑鼠閱讀導引（49 項）、模擬器／語音／對照整合
  node voicetest.js  # 語音指令／聽寫／高風險確認／朗讀暫停繼續停止／誤觸發與任務指令數（模擬 SpeechRecognition）
                     # 沒有 Playwright 內建 Chromium 時：所有腳本皆可使用 PW_CHANNEL=chrome node <檔名>

說明：
- 所有腳本皆使用相對路徑（__dirname），不需要手動修改路徑。
- cs.html / dhl.html / mis.html 是依政大網站文字呈現的問題模式建置的離線模擬頁，並非真實網站的 DOM。
