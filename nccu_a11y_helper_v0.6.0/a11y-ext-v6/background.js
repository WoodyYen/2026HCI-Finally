const COMMAND_MAP = {
  "toggle-panel": { type: "toggle-panel" },
  "toggle-sim": { type: "toggle-sim" },
  "toggle-voice": { type: "toggle-voice" },
  "read-selection": { type: "voice-read-selection" },
  // v0.8 報讀對照（Chrome 最多只能預設 4 組快捷鍵，這兩組在網頁內已有 Alt+Shift+C／N，也可在 chrome://extensions/shortcuts 另設）
  "toggle-compare": { type: "toggle-compare" },
  "toggle-native-view": { type: "toggle-native-view" }
};
chrome.commands.onCommand.addListener(async (command) => {
  const msg = COMMAND_MAP[command];
  if (!msg) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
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

// ───── v0.7 新增：右鍵「朗讀選取文字」與「開啟／關閉語音操作」─────
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "a11y-read-selection", title: "朗讀選取文字（無障礙助手）", contexts: ["selection"] }, () => void chrome.runtime.lastError);
  chrome.contextMenus.create({ id: "a11y-toggle-voice", title: "開啟／關閉語音操作（無障礙助手）", contexts: ["page"] }, () => void chrome.runtime.lastError);
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === "a11y-read-selection") chrome.tabs.sendMessage(tab.id, { type: "voice-read-selection", text: info.selectionText }).catch(() => {});
  if (info.menuItemId === "a11y-toggle-voice") chrome.tabs.sendMessage(tab.id, { type: "toggle-voice" }).catch(() => {});
});

// ───── v0.7：同一時間只讓一個分頁聆聽（新分頁接手時通知其他分頁暫停）─────
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "voice-claim") return;
  const me = sender?.tab?.id;
  chrome.tabs.query({}, (tabs) => {
    for (const t of tabs) if (t.id !== me) chrome.tabs.sendMessage(t.id, { type: "voice-yield" }).catch(() => {});
  });
});

// v0.7：語音切換分頁。不需要 tabs 權限：請各分頁的 content script 回報自己的標題是否符合說出的名稱，再切到分數最高的分頁。
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== "voice-switch-tab") return;
  const me = sender?.tab;
  const go = (t) => { chrome.tabs.update(t.id, { active: true }); chrome.windows.update(t.windowId, { focused: true }).catch(() => {}); };
  if (msg.dir) {
    chrome.tabs.query({ windowId: me?.windowId }, (tabs) => {
      tabs.sort((a, b) => a.index - b.index);
      const i = tabs.findIndex((t) => t.id === me?.id);
      if (i < 0 || tabs.length < 2) return reply({ ok: false, msg: "沒有其他分頁" });
      go(tabs[(i + msg.dir + tabs.length) % tabs.length]); reply({ ok: true });
    });
    return true;
  }
  // 有 tabs 權限：直接用分頁標題與網址比對（重新載入擴充功能後、未重新整理或被凍結的分頁也找得到）
  const nz = (t) => String(t || "").toLowerCase().replace(/[\s，。、！？!?,.．:：；;「」『』"'“”‘’（）()\[\]【】…~～\-_/|｜]/g, "");
  const score = (tab, q) => {
    let host = ""; try { host = new URL(tab.url || tab.pendingUrl || "").hostname.replace(/^www\./, ""); } catch (e) {}
    const nq = nz(q), title = nz(tab.title), nh = nz(host);
    if (!nq) return 0;
    const core = nh.replace(/(com|net|org|edu|gov)?(tw|jp|uk|cn)?$/, "");
    if (nh && (nh.includes(nq) || (core.length >= 3 && nq.includes(core)))) return 3;   // 網址（youtube.com）最準
    if (title.includes(nq)) return 2;
    const w = [...nq].filter((c) => /[\u4e00-\u9fff]/.test(c) && !/[的頁面分]/.test(c));   // 只對中文逐字比對；英文要整段相符
    return w.length ? w.filter((c) => (title + nh).includes(c)).length / w.length : 0;   // 「政大圖書館」對「國立政治大學圖書館」
  };
  chrome.tabs.query({}, (tabs) => {
    const scores = tabs.filter((t) => t.id !== me?.id).map((t) => ({ t, s: score(t, msg.q), title: t.title })).sort((a, b) => b.s - a.s);
    const best = scores[0];
    if (!best || best.s < 0.6) return reply({ ok: false, msg: `找不到「${msg.q}」的分頁` });
    if (scores[1] && scores[1].s === best.s && best.s < 2) return reply({ ok: false, msg: `有好幾個分頁都像「${msg.q}」，請說完整一點` });
    go(best.t); reply({ ok: true, title: best.title });
  });
  return true;
});

// v0.7：語音全螢幕。語音觸發的點擊不算使用者手勢，網頁不能自己 requestFullscreen，改由背景頁把視窗切成全螢幕。
const prevWinState = {};
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== "voice-window" || !sender?.tab) return;
  const id = sender.tab.windowId;
  chrome.windows.get(id, (w) => {
    if (chrome.runtime.lastError || !w) return reply({ ok: false });
    if (msg.state === "fullscreen") { if (w.state !== "fullscreen") prevWinState[id] = w.state; chrome.windows.update(id, { state: "fullscreen" }, () => reply({ ok: true })); }
    else chrome.windows.update(id, { state: prevWinState[id] || "normal" }, () => { delete prevWinState[id]; reply({ ok: true }); });
  });
  return true;
});

// v0.7：開啟語音的網站自動允許麥克風（等同使用者在 Chrome 詢問視窗按「造訪這個網站時允許」）。
// 只設定發出請求的這一個網站；使用者自己設成「封鎖」的不改。可在 chrome://settings/content/microphone 查看或移除。
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== "voice-mic-allow") return;
  const url = sender?.tab?.url || "";
  let u; try { u = new URL(url); } catch (e) { reply({ ok: false }); return; }
  if (!/^https?:$/.test(u.protocol) || !chrome.contentSettings?.microphone) { reply({ ok: false }); return; }
  chrome.contentSettings.microphone.get({ primaryUrl: url }, (d) => {
    if (chrome.runtime.lastError) return reply({ ok: false, err: chrome.runtime.lastError.message });
    if (d?.setting === "allow") return reply({ ok: true, already: true });
    if (d?.setting === "block") return reply({ ok: false, blocked: true });
    chrome.contentSettings.microphone.set({ primaryPattern: `${u.protocol}//${u.hostname}/*`, setting: "allow" }, () => {
      const err = chrome.runtime.lastError;
      reply({ ok: !err, err: err?.message });
    });
  });
  return true;
});
