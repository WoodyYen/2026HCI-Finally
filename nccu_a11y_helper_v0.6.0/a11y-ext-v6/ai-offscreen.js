// 備援路徑：內容腳本無法直接使用 Prompt API 時，由這個擴充功能自己的離屏頁面執行。
// 注意：這裡沒有「使用者操作」，無法觸發模型下載；請先在工具列彈窗按「準備 AI 模型」。
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.target !== "offscreen") return;
  (async () => {
    try {
      if (msg.type === "ai-status") reply({ state: await A11Y_AI.availability(), imageState: await A11Y_AI.imageAvailability() });
      else if (msg.type === "ai-suggest") reply(await A11Y_AI.suggest(msg.clues));
      else reply({ error: "unknown message" });
    } catch (e) {
      reply({ error: (e.name || "Error") + ": " + (e.message || "") });
    }
  })();
  return true;
});
