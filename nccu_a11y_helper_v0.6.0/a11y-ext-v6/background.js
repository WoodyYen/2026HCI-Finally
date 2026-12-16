chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-panel" && command !== "toggle-sim") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: command }).catch(() => {});
});

// ───── AI 備援路徑：內容腳本 → 背景 → 離屏頁（Prompt API 需要視窗環境，service worker 不能用）─────
let creating = null;
async function ensureOffscreen() {
  try {
    const ctx = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (ctx.length) return;
  } catch (e) { /* 舊版 Chrome：直接嘗試建立 */ }
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: "ai-offscreen.html",
      reasons: ["DOM_PARSER"],
      justification: "Run the on-device Prompt API (Gemini Nano) in a window context."
    }).catch((e) => { if (!/single offscreen/i.test(String(e))) throw e; }).finally(() => { creating = null; });
  }
  await creating;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.target) return;   // 已經是轉發給離屏頁的訊息
  if (msg?.type === "ai-capture") {
    (async () => {
      try {
        const winId = sender?.tab?.windowId;
        const dataUrl = await chrome.tabs.captureVisibleTab(winId, { format: "png" });
        reply({ dataUrl });
      } catch (e) {
        reply({ error: String(e?.message || e) });
      }
    })();
    return true;
  }
  if (msg?.type !== "ai-suggest" && msg?.type !== "ai-status") return;
  (async () => {
    try {
      await ensureOffscreen();
      reply(await chrome.runtime.sendMessage({ ...msg, target: "offscreen" }));
    } catch (e) {
      reply({ error: String(e) });
    }
  })();
  return true;
});

// ───── v0.7 新增：語音操作快捷鍵與右鍵「朗讀選取文字」─────
chrome.commands.onCommand.addListener(async (command) => {
  const map = { "toggle-voice": { type: "toggle-voice" }, "read-selection": { type: "voice-read-selection" },
    // v0.8 報讀對照（Chrome 最多只能預設 4 組快捷鍵，這兩組在網頁內已有 Alt+Shift+C／N，也可在 chrome://extensions/shortcuts 另設）
    "toggle-compare": { type: "toggle-compare" }, "toggle-native-view": { type: "toggle-native-view" } };
  if (!map[command]) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, map[command]).catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "a11y-read-selection", title: "朗讀選取文字（無障礙助手）", contexts: ["selection"] }, () => void chrome.runtime.lastError);
  chrome.contextMenus.create({ id: "a11y-toggle-voice", title: "開啟／關閉語音操作（無障礙助手）", contexts: ["page"] }, () => void chrome.runtime.lastError);
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === "a11y-read-selection") chrome.tabs.sendMessage(tab.id, { type: "voice-read-selection", text: info.selectionText }).catch(() => {});
  if (info.menuItemId === "a11y-toggle-voice") chrome.tabs.sendMessage(tab.id, { type: "toggle-voice" }).catch(() => {});
});
