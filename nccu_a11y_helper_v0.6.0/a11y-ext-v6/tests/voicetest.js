// 語音操作／朗讀測試：以模擬的 SpeechRecognition 送入「辨識結果」，檢查指令是否正確執行。
// 執行：node voicetest.js   （若無 Playwright 內建 Chromium，可用 PW_CHANNEL=chrome node voicetest.js）
const { chromium } = require('playwright'); const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ext = path.join(__dirname, '..');
const files = ['profiles.js', 'namer.js', 'ai-core.js', 'ai-pass.js', 'reader.js', 'guide.js', 'compare.js', 'content.js', 'pinyin-data.js', 'voice.js'];
const scripts = files.map(f => fs.readFileSync(path.join(ext, f), 'utf8'));
const stub = `window.__A11Y_DEBUG=1;window.__utt=[];
 window.SpeechSynthesisUtterance=function(t){this.text=t;this.rate=1;this.lang='';};
 Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{speaking:false,paused:false,_q:null,cancel(){this.speaking=false;this.paused=false;this._id=(this._id||0)+1;},pause(){this.paused=true;},resume(){this.paused=false;},
   speak(u){window.__utt.push({t:u.text,rate:u.rate,lang:u.lang});this.speaking=true;const me=this,id=(me._id=(me._id||0)+1);setTimeout(()=>{if(me.paused||id!==me._id)return;me.speaking=false;u.onend&&u.onend()},400)},getVoices(){return []},addEventListener(){}}});
 window.SpeechRecognition=window.webkitSpeechRecognition=function(){window.__rec=this;this.start=()=>{setTimeout(()=>this.onstart&&this.onstart(),0)};this.abort=this.stop=()=>{};};
 window.__say=(t,c=0.9)=>{const r=window.__rec;const res=[{transcript:t,confidence:c}];res.isFinal=true;r.onresult({resultIndex:0,results:[res]});};
 window.chrome={storage:{local:{_d:{},get(k,cb){cb(this._d)},set(o){Object.assign(this._d,o)}}},runtime:{onMessage:{addListener(f){window.__msg=f}},sendMessage:async()=>({state:'no-api'})}};`;
const page = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>語音測試頁</title></head><body>
<header><a href="#a">首頁</a> <a href="#b">最新消息</a> <a href="#c">最新消息</a></header>
<main><h1>圖書館</h1><p id="p1">政治大學達賢圖書館提供館藏查詢。歡迎多加利用。</p>
<form id="f" onsubmit="window.__submitted=(window.__submitted||0)+1;return false"><label>搜尋<input id="q" type="text"></label><button>搜尋</button></form>
<form id="g" onsubmit="window.__deleted=1;return false"><button id="del">刪除帳號</button></form>
<button id="hello" onclick="window.__hello=1">打招呼</button>
<div style="height:3000px"></div></main></body></html>`;
(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const c = await b.newContext({ locale: 'zh-TW', viewport: { width: 1100, height: 800 } }); const p = await c.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.route('https://voice.test/**', r => r.fulfill({ contentType: 'text/html', body: page }));
  await p.goto('https://voice.test/x.html'); await p.evaluate(stub);
  for (const s of scripts) await p.addScriptTag({ content: s });
  const say = async (t) => { await p.evaluate((x) => window.__say(x), t); await p.waitForTimeout(80); };
  const msg = () => p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('.msg').textContent);
  const st = () => p.evaluate(() => window.__a11yVoice.state());
  const html = () => p.evaluate(() => document.documentElement.className);
  let pass = 0; const ok = (cond, label, extra = '') => { assert.ok(cond, label + ' ' + extra); pass++; console.log('✔', label, extra); };

  await p.evaluate(() => window.__a11yVoice.startVoice()); await p.waitForTimeout(50);
  ok(await p.evaluate(() => !!window.__rec && window.__rec.lang === 'zh-TW' && window.__rec.continuous), '啟動辨識 zh-TW continuous');

  // 指令解析
  const parse = (t) => p.evaluate((x) => window.__a11yVoice.parse(x), t);
  for (const [t, id] of [['放大文字', 'textUp'], ['請幫我放大文字', 'textUp'], ['開啟高對比', 'themeHC'], ['關閉高對比', 'themeOff'], ['向下捲動', 'down'], ['顯示編號', 'numbersOn'], ['點 5', 'number'], ['第五個', 'number'],
    ['點擊 搜尋', 'click'], ['聽寫', 'dictation'], ['朗讀選取文字', 'readSel'], ['暫停', 'ttsPause'], ['繼續朗讀', 'ttsResume'], ['停止朗讀', 'ttsStop'], ['捲到最上面', 'top'], ['回上一頁', 'back'], ['開始任務', 'taskStart'], ['今天天氣很好', null], ['告訴我你可以說的指令', 'help'], ['有什麼指令可以用', 'help'], ['你可以做什麼', 'help'], ['這個要怎麼用', 'help'], ['使用說明', 'help'], ['點擊 使用說明', 'click'], ['輸入 操作說明', 'type'], ['電機 搜尋', 'click'], ['電擊打招呼', 'click'], ['點級 登入', 'click'], ['開始停寫', 'dictation'], ['顯示編碼', 'numbersOn'], ['開啟高隊比', 'themeHC'], ['浪讀選取文字', 'readSel'], ['電機系', null], ['墊幾 搜尋', 'click'], ['店級打招呼', 'click'], ['電集 最新消息', 'click'], ['開始挺謝', 'dictation'], ['顯示便好', 'numbersOn'], ['開啟高度比', 'themeHC'], ['放大聞字', 'textUp'], ['像下捲動', 'down'], ['向哈捲動', null], ['電機工程學系', 'click'], ['開啟螢光筆', 'rgLine'], ['開啟閱讀尺', 'rgRuler'], ['關閉螢光筆', 'rgOff']])
    ok((await parse(t)) === id, `解析「${t}」→ ${id}`);

  // 視覺設定走原本 commit 流程
  await say('放大文字'); ok(/a11y-t1/.test(await html()), '放大文字 → a11y-t1', await msg());
  await say('開啟高對比'); ok(/a11y-th-hc/.test(await html()), '開啟高對比 → a11y-th-hc');
  await say('不對'); ok(!/a11y-th-hc/.test(await html()), '「不對」→ 標記誤觸發並復原高對比', await msg());
  await say('縮小文字'); ok(!/a11y-t1/.test(await html()), '縮小文字 → 還原');
  await say('開啟螢光筆'); ok((await p.evaluate(() => window.__A11Y_CORE.getState().readingGuide)) === 'line', '開啟螢光筆 → line');
  await say('開啟閱讀尺'); ok((await p.evaluate(() => window.__A11Y_CORE.getState().readingGuide)) === 'ruler', '開啟閱讀尺 → ruler');
  await say('關閉螢光筆'); ok((await p.evaluate(() => window.__A11Y_CORE.getState().readingGuide)) === 'none', '關閉螢光筆 → none');

  // 捲動
  await say('向下捲動'); await p.waitForTimeout(600); const y = await p.evaluate(() => scrollY); ok(y > 300, '向下捲動', `scrollY=${y}`);
  await say('捲到最上面'); await p.waitForTimeout(800); ok((await p.evaluate(() => scrollY)) < 5, '捲到最上面');

  // 點擊＋名稱、重複名稱 → 編號
  await say('點擊 打招呼'); ok(await p.evaluate(() => window.__hello === 1), '點擊＋名稱', await msg());
  await say('電機工程學系'); ok(/找不到/.test(await msg()) && !(await st()).pending, '近音名稱在頁面上不存在 → 只提示找不到、不亂點', await msg());
  await p.evaluate(() => { window.__hello = 0; }); await say('墊幾 打招呼'); ok(await p.evaluate(() => window.__hello === 1), '未列入表的近音「墊幾」→ 依拼音更正為點擊', await msg());
  await p.evaluate(() => { window.__hello = 0; }); await say('電機 打招呼'); ok(await p.evaluate(() => window.__hello === 1), '誤聽「電機」→ 更正為點擊', await msg());
  await say('點擊 最新消息'); ok((await st()).numbersOn, '重複名稱 → 顯示編號', await msg());
  await say('2'); ok(await p.evaluate(() => location.hash === '#c'), '說編號 2 → 點第二個「最新消息」');
  await say('顯示編號'); const n = await p.evaluate(() => window.__a11yVoice.numbered().length); ok(n >= 6, '顯示編號', `共 ${n} 個`);
  await say('隱藏編號'); ok(!(await st()).numbersOn, '隱藏編號');

  // 高風險動作先確認
  await say('點擊 刪除帳號'); ok((await st()).pending && !(await p.evaluate(() => window.__deleted)), '高風險 → 等待確認、尚未執行', await msg());
  await say('取消'); ok(!(await st()).pending && !(await p.evaluate(() => window.__deleted)), '說「取消」→ 不執行');
  await say('點擊 刪除帳號'); await say('確定'); ok(!(await p.evaluate(() => window.__deleted)), '提示還在唸時聽到「確定」視為回音、不執行', await msg());
  await p.waitForTimeout(500); await say('確定'); ok(await p.evaluate(() => window.__deleted === 1), '說「確定」→ 執行');

  // 聽寫
  await say('點擊 搜尋'); ok((await st()).numbersOn, '「搜尋」有輸入欄與按鈕兩個 → 顯示編號', await msg());
  await say('1'); ok(await p.evaluate(() => document.activeElement.id === 'q'), '說 1 → 移到搜尋輸入欄', await msg());
  await say('聽寫'); ok((await st()).dictating, '進入聽寫');
  await say('政大圖書館'); await say('逗號'); await say('開放時間');
  ok((await p.evaluate(() => document.getElementById('q').value)) === '政大圖書館，開放時間', '聽寫輸入與標點', await p.evaluate(() => document.getElementById('q').value));
  await say('刪除'); ok((await p.evaluate(() => document.getElementById('q').value)) === '政大圖書館，', '「刪除」刪掉上一句');
  await say('結束停些'); ok(!(await st()).dictating, '近音「結束停些」→ 結束聽寫', await msg());
  await say('按 Enter'); ok(await p.evaluate(() => window.__submitted === 1), '搜尋表單按 Enter 直接送出（低風險不需確認）');

  // 朗讀選取 + 暫停 / 繼續 / 停止
  await p.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('p1')); getSelection().removeAllRanges(); getSelection().addRange(r); window.__utt.length = 0; });
  await say('朗讀選取文字'); await p.waitForTimeout(10);
  ok(await p.evaluate(() => window.__utt[0]?.t.startsWith('政治大學')), '朗讀選取文字', await p.evaluate(() => JSON.stringify(window.__utt.map(u => u.t))));
  await say('暫停'); ok(await p.evaluate(() => window.__a11yVoice.tts.state === 'paused' && speechSynthesis.paused), '暫停 → speechSynthesis.pause()');
  await say('繼續'); ok(await p.evaluate(() => window.__a11yVoice.tts.state === 'playing' && !speechSynthesis.paused), '繼續 → resume()');
  await say('停止朗讀'); ok(await p.evaluate(() => window.__a11yVoice.tts.state === 'idle'), '停止 → cancel()');

  // 回音過濾：朗讀時麥克風聽到朗讀內容不當作指令
  await p.evaluate(() => { window.__a11yVoice.readSelection('請放大文字以便閱讀'); speechSynthesis.speaking = true; });
  await say('放大文字以便閱讀'); ok(!/a11y-t1/.test(await html()), '朗讀回音被濾除（不誤觸發）', await msg());
  await p.evaluate(() => { window.__a11yVoice.ttsStop(); speechSynthesis.speaking = false; }); await p.waitForTimeout(800);

  // 休眠
  await say('休眠'); await say('放大文字'); ok(!/a11y-t1/.test(await html()), '休眠時不執行指令');
  await say('開始聆聽'); ok(!(await st()).sleeping, '喚醒');

  // 任務指令數
  await say('開始任務'); await say('放大文字'); await say('開啟高對比'); await say('嗯那個'); await say('結束任務');
  const t = await p.evaluate(() => window.__a11yVoice.log().tasks.slice(-1)[0]);
  ok(t.commands === 2 && t.unrecognized === 1, '任務指令數紀錄', JSON.stringify({ commands: t.commands, utterances: t.utterances, unrecognized: t.unrecognized }));
  const s = await p.evaluate(() => window.__a11yVoice.stats());
  ok(s.misfires === 1 && s.echoFiltered >= 1, '統計：誤觸發與回音', JSON.stringify(s));

  // 只有暫定結果（沒有最終結果）時，穩定 0.9 秒後仍會執行；最終結果到來不重複執行；重複詞合併
  await p.evaluate(() => { window.__interim = (i, t) => { const res = [{ transcript: t, confidence: 0 }]; res.isFinal = false; const arr = []; arr[i] = res; window.__rec.onresult({ resultIndex: i, results: arr }); };
    window.__final = (i, t) => { const res = [{ transcript: t, confidence: 0.9 }]; res.isFinal = true; const arr = []; arr[i] = res; window.__rec.onresult({ resultIndex: i, results: arr }); }; });
  await p.evaluate(() => window.__interim(5, '顯示編號')); await p.waitForTimeout(400);
  ok(!(await st()).numbersOn, '暫定結果未穩定前不執行');
  await p.waitForTimeout(700); ok((await st()).numbersOn, '暫定結果穩定 0.9 秒 → 執行「顯示編號」');
  await say('隱藏編號'); await p.evaluate(() => window.__final(5, '顯示編號')); await p.waitForTimeout(80);
  ok(!(await st()).numbersOn, '同一句最終結果到來不重複執行');
  await p.evaluate(() => { document.getElementById('q').value = ''; document.getElementById('q').blur(); window.__interim(6, '聽寫聽寫聽寫'); }); await p.waitForTimeout(1100);
  ok((await st()).dictating, '「聽寫聽寫聽寫」→ 合併為「聽寫」');
  await p.evaluate(() => window.__interim(6, '聽寫聽寫聽寫哈利波特')); await p.waitForTimeout(1100);
  ok((await p.evaluate(() => document.getElementById('q').value)) === '哈利波特', '同一句後續內容只輸入新增部分', await p.evaluate(() => document.getElementById('q').value));
  await p.evaluate(() => window.__final(6, '聽寫聽寫聽寫哈利波特')); await p.waitForTimeout(80);
  ok((await p.evaluate(() => document.getElementById('q').value)) === '哈利波特', '最終結果不重複輸入');
  await say('結束聽寫');

  ok(errs.length === 0, '無頁面錯誤', errs.join(' | '));
  console.log(`\n全部通過：${pass} 項`);
  await b.close();
})().catch(e => { console.error('✖', e.message); process.exit(1); });
