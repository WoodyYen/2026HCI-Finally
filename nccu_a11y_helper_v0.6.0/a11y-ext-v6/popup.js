const statusEl = document.getElementById("status");
// Mac 的 Alt 鍵叫 Option：按鈕上的快捷鍵說明改成 Mac 的名稱（按鍵本身相同，不需另外設定）
if (/mac/i.test(navigator.userAgentData?.platform || navigator.platform || "")) {
  // 畫面上用 ⌥⇧ 符號（短），報讀器聽到完整的「快捷鍵 Option+Shift+…」
  document.querySelectorAll("kbd").forEach((k) => {
    const key = k.textContent.replace(/^Alt\+Shift\+/, "");
    k.textContent = "⌥⇧" + key; k.setAttribute("aria-hidden", "true");
    const sr = document.createElement("span"); sr.className = "sr"; sr.textContent = `，快捷鍵 Option+Shift+${key}`;
    k.after(sr);
  });
}
// 輔助模式卡片：標示目前「使用中」的模式（aria-pressed 同時讓報讀器唸出「已按下」）
const markPreset = (name) => document.querySelectorAll(".mode[data-preset]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.preset === name)));
(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    const r = await chrome.tabs.sendMessage(tab.id, { type: "get-state" });
    markPreset(r?.preset || null);
  } catch (e) { /* 此頁不支援（例如 chrome:// 頁面） */ }
})();
const aiEl = document.getElementById("aiStatus");
const prog = document.getElementById("prog");

async function send(msg) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  try {
    const res = await chrome.tabs.sendMessage(tab.id, msg);
    statusEl.textContent = res?.message || "完成。";
    if (msg.type === "toggle-panel" || msg.type === "toggle-sim" || msg.type === "toggle-compare" || msg.type === "toggle-native-view") window.close();
  } catch (e) {
    statusEl.textContent = "此頁面不支援，或請先重新整理頁面。";
  }
}
document.querySelectorAll("button[data-preset]").forEach((b) => b.addEventListener("click", () => {
  send({ type: "preset", name: b.dataset.preset });
  markPreset(b.dataset.preset === "reset" ? null : b.dataset.preset);
}));
document.querySelectorAll("button[data-act]").forEach((b) => b.addEventListener("click", () => send({ type: b.dataset.act })));
// v0.7 新增：朗讀控制（暫停／繼續／停止）
document.querySelectorAll("button[data-tts]").forEach((b) => b.addEventListener("click", () => send({ type: "voice-tts", action: b.dataset.tts })));

const STATE_ZH = {
  available: "可用 ✔ 模型已就緒",
  downloadable: "尚未下載（請按「準備／下載 AI 模型」）",
  downloading: "下載中…（可稍後再按「檢查模型狀態」）",
  unavailable: "此電腦／此 Chrome 不支援（檢查版本、磁碟空間、GPU／記憶體）",
  "no-api": "這個瀏覽器沒有 Prompt API（需 Chrome 138 以上）"
};
const show = (t) => { aiEl.textContent = t; };

async function check() {
  const st = await A11Y_AI.availability();
  const imgSt = await A11Y_AI.imageAvailability();
  show(`文字模型：${STATE_ZH[st] || st}\n截圖多模態：${STATE_ZH[imgSt] || imgSt}\nChrome：${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] || "?"}\n也可以到 chrome://on-device-internals 查看模型。`);
  return st;
}

document.querySelector('[data-ai="check"]').addEventListener("click", check);

document.querySelector('[data-ai="prepare"]').addEventListener("click", async () => {
  const st = await check();
  if (st === "no-api" || st === "unavailable" || String(st).startsWith("error")) return;
  prog.hidden = false; prog.value = 0;
  try {
    // 這裡是使用者按鈕點擊 → 具備 user activation，才能觸發下載
    await A11Y_AI.prepare((loaded) => { prog.value = Math.round(loaded * 100); show(`下載中… ${Math.round(loaded * 100)}%`); });
    prog.hidden = true;
    show("模型已準備好 ✔\n回到網頁，在工具列勾選「啟用 AI 推測」即可。");
  } catch (e) {
    prog.hidden = true;
    show(`準備失敗：${e.name}: ${e.message}`);
  }
});

document.querySelector('[data-ai="test"]').addEventListener("click", async () => {
  show("推測中…");
  const clues = {
    strong: true, ctx: "generic",
    lines: ['Element: <a>', 'Attributes: {"href":"javascript:;","id":"headSearchBtn"}', "Class names of the element: btn-icon", "Class names of icon children: fa fa-magnifying-glass",
      "Image file name: (none)", "SVG symbol: (none)", 'HTML: <a href="javascript:;" id="headSearchBtn" class="btn-icon"><i class="fa fa-magnifying-glass"></i></a>']
  };
  try {
    const { raw, parsed } = await A11Y_AI.suggest(clues);
    show(`原始回應：${raw}\n→ 功能：${parsed.function}，信心：${A11Y_AI.calibrate(parsed, clues)}\n→ 中文名稱：${A11Y_AI.toName(parsed.function, "generic", true) || "（無）"}\n預期：search / 搜尋`);
  } catch (e) {
    show(`失敗：${e.name}: ${e.message}\n（若是模型未下載，請先按「準備／下載 AI 模型」）`);
  }
});
