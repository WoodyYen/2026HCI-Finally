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
 window.__failStart=0;window.__recs=[];window.SpeechRecognition=window.webkitSpeechRecognition=function(){window.__rec=this;window.__recs.push(this);this.start=()=>{if(window.__failStart>0){window.__failStart--;const e=new Error('recognition has already started');e.name='InvalidStateError';throw e;}setTimeout(()=>this.onstart&&this.onstart(),0)};this.abort=this.stop=()=>{setTimeout(()=>this.onend&&this.onend(),0)};};
 window.__say=(t,c=0.9)=>{const r=window.__rec;const res=[{transcript:t,confidence:c}];res.isFinal=true;r.onresult({resultIndex:0,results:[res]});};
 window.chrome={storage:{local:{_d:{},get(k,cb){cb(this._d)},set(o){Object.assign(this._d,o)}}},runtime:{id:'test',onMessage:{addListener(f){window.__msg=f}},sendMessage:(m,cb)=>{(window.__sentAll=window.__sentAll||[]).push(m);if(cb)setTimeout(()=>cb(m&&m.type==='voice-mic-allow'?(window.__micReply||{ok:true}):{ok:true}),5);return Promise.resolve({state:'no-api'});}}};`;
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
  ok(await p.evaluate(() => (window.__sentAll || []).some((m) => m.type === 'voice-mic-allow')), '開始聆聽前先請背景頁允許這個網站的麥克風（不跳出 Chrome 詢問）');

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
  await say('刪除'); ok((await p.evaluate(() => document.getElementById('q').value)) === '政大圖書館，', '「刪除」刪掉上一句', (await p.evaluate(() => document.getElementById('q').value)) + '｜' + await msg());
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

  // 連續說多個指令（中間沒停頓，被合成一句）
  await say('縮小文字'); await say('關閉高對比'); await say('捲到最上面'); await p.waitForTimeout(600);
  await say('放大文字開啟高對比向下捲動'); await p.waitForTimeout(1200);
  ok(/a11y-t1/.test(await html()) && /a11y-th-hc/.test(await html()) && (await p.evaluate(() => scrollY)) > 300, '一句連續三個指令 → 全部執行', await msg());
  await say('關閉高對比然後縮小文字'); await p.waitForTimeout(800);
  ok(!/a11y-th-hc/.test(await html()) && !/a11y-t1/.test(await html()), '「…然後…」兩個指令', await msg());
  await say('捲到最上面'); await p.waitForTimeout(600); await p.evaluate(() => { window.__hello = 0; });
  await say('開啟高對比點擊打招呼'); await p.waitForTimeout(800);
  ok(/a11y-th-hc/.test(await html()) && await p.evaluate(() => window.__hello === 1), '一般指令＋點擊名稱', await msg());
  await say('關閉高對比'); await p.evaluate(() => { location.hash = ''; scrollTo(0, 0); }); await p.waitForTimeout(300);
  await say('顯示編號點2'); await p.waitForTimeout(800);
  ok(await p.evaluate(() => location.hash === '#b'), '顯示編號＋說編號 → 點第 2 個（最新消息）', await p.evaluate(() => location.hash) + ' ' + await msg());
  await say('今天天氣很好想吃飯'); ok(/沒聽懂/.test(await msg()), '無法拆成指令的句子仍回報沒聽懂');

  // 面板移動：語音、滑鼠拖曳、方向鍵
  const barBox = () => p.evaluate(() => { const r = document.getElementById('a11y-voice-host').shadowRoot.querySelector('.bar').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; });
  for (const [t, id] of [['面板移到左下', 'barMove'], ['把面板移到左邊', 'barMove'], ['請把語音面板往下移', 'barStep'], ['移開面板', 'barAway'], ['面板歸位', 'barReset']])
    ok((await parse(t)) === id, `解析「${t}」→ ${id}`);
  await say('面板移到左下'); let bb = await barBox();
  ok(bb.x <= 14 && bb.y + bb.h >= 800 - 14, '語音「面板移到左下」', JSON.stringify(bb));
  await say('移開面板'); bb = await barBox(); ok(bb.x + bb.w >= 1100 - 14, '語音「移開面板」→ 換到另一邊', JSON.stringify(bb));
  await say('面板往左'); const bb2 = await barBox(); ok(bb2.x < bb.x, '語音「面板往左」', `${bb.x} → ${bb2.x}`);
  const hd = await p.evaluate(() => { const r = document.getElementById('a11y-voice-host').shadowRoot.querySelector('.hd h2').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; });
  await p.mouse.move(hd.x, hd.y); await p.mouse.down(); await p.mouse.move(hd.x - 300, hd.y + 200, { steps: 6 }); await p.mouse.move(400, 300, { steps: 6 }); await p.mouse.up();
  bb = await barBox(); ok(Math.abs(bb.x - (400 - (hd.x - bb2.x))) <= 2 && bb.y > 200, '滑鼠拖曳標題列', JSON.stringify(bb));
  const hd2 = await p.evaluate(() => { const r = document.getElementById('a11y-voice-host').shadowRoot.querySelector('.hd h2').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; });
  await p.mouse.move(hd2.x, hd2.y); await p.mouse.down(); await p.mouse.move(hd2.x - 2000, hd2.y - 2000, { steps: 5 }); await p.mouse.up();
  bb = await barBox(); ok(bb.x === 0 && bb.y === 0, '往左上拖出畫面外 → 停在畫面邊緣 (0,0)', JSON.stringify(bb));
  await p.mouse.move(20, 20); await p.mouse.down(); await p.mouse.move(3000, 3000, { steps: 5 }); await p.mouse.up();
  bb = await barBox(); ok(bb.x + bb.w <= 1100 && bb.y + 56 <= 800 && bb.y > 300, '往右下拖出畫面外 → 標題列仍留在畫面內', JSON.stringify(bb));
  await p.mouse.move(bb.x + 60, bb.y + 25); await p.mouse.down(); await p.mouse.move(400, 300, { steps: 5 }); await p.mouse.up();
  await p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('[data-v=grip]').focus());
  const before = await barBox(); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Shift+ArrowDown');
  bb = await barBox(); ok(bb.x === before.x + 20 && bb.y === before.y + 80, '⠿ 把手方向鍵移動（Shift 加大）', `${JSON.stringify(before)} → ${JSON.stringify(bb)}`);
  ok(await p.evaluate(() => { const c = chrome.storage.local._d['a11y:voice']; return !!(c && c.pos); }), '位置已記住（換頁沿用）');
  await p.keyboard.press('Home'); bb = await barBox(); ok(bb.x + bb.w >= 1100 - 14 && bb.y <= 14, 'Home → 面板歸位（右上角）', JSON.stringify(bb));
  const hit = await p.evaluate(() => { window.__hello = 0; const b = document.getElementById('a11y-voice-host').shadowRoot.querySelector('[data-v=sleep]'); b.click(); return true; });
  ok(hit && (await st()).sleeping, '標題列上的按鈕仍可正常點擊（休眠）'); await say('開始聆聽');

  // 語音回饋與下一個指令混在一起
  await say('關閉高對比'); await say('文字還原'); await p.waitForTimeout(900);
  await p.evaluate(() => { const v = window.__a11yVoice; v.tts.spoken = '文字大小 1/4'; v.tts.fromFb = true; v.tts.lastEnd = Date.now(); });
  await say('文字大小1/4開啟高對比'); await p.waitForTimeout(100);
  ok(/a11y-th-hc/.test(await html()), '回饋「文字大小 1/4」混進下一句 → 去掉回音後執行「開啟高對比」', await msg());
  await p.evaluate(() => { const v = window.__a11yVoice; v.tts.spoken = '已開啟高對比（白底黑字）'; v.tts.fromFb = true; v.tts.lastEnd = Date.now(); });
  await say('白底黑字放大文字'); await p.waitForTimeout(100);
  ok(/a11y-t1/.test(await html()), '回饋的後半段混在開頭 → 仍執行「放大文字」', await msg());
  await p.evaluate(() => { const v = window.__a11yVoice; v.tts.spoken = '已切換深色模式'; v.tts.fromFb = true; speechSynthesis.speaking = true; });
  await p.evaluate(() => window.__interim(40, '縮小'));
  ok(await p.evaluate(() => speechSynthesis.speaking === false), '回饋還在唸時使用者開口 → 立刻停止回饋（插話打斷）');
  await p.evaluate(() => { speechSynthesis.speaking = false; });

  // ── 依實測紀錄補的案例 ──
  for (const [t, id] of [['往上轉動', 'up'], ['往下卷動', 'down'], ['面板網組', 'barStep'], ['一開面板', 'barAway'], ['面板往右', 'barStep']])
    ok((await parse(t)) === id, `實測誤聽「${t}」→ ${id}`);
  await say('捲到最上面'); await p.waitForTimeout(600);
  await say('往下捲動在往上捲動'); await p.waitForTimeout(900);
  ok(/連續指令 2 個/.test(await msg()) || (await p.evaluate(() => window.__a11yVoice.log().entries.slice(-1)[0].cmd)) === 'up', '「往下捲動在往上捲動」→ 兩個指令', await msg());
  await p.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<a id="jk" href="#journal" style="position:fixed;top:5px;left:5px">期刊查詢</a><button id="pl" aria-label="Play" onclick="window.__played=1" style="position:fixed;top:5px;left:200px">▶</button>'); });
  await say('電機器勘查詢'); ok(await p.evaluate(() => location.hash === '#journal'), '名稱同音「器勘查詢」→ 點到「期刊查詢」', await msg());
  await say('電機系勘查詢'); ok(/期刊查詢/.test(await msg()), '名稱近音「系勘查詢」→ 期刊查詢', await msg());
  await say('按播放'); ok(await p.evaluate(() => window.__played === 1), '中英同義詞：「按播放」→ 點到 aria-label="Play"', await msg());
  await p.evaluate(() => { window.__played = 0; }); await say('播放'); ok(await p.evaluate(() => window.__played === 1), '只說名稱「播放」（畫面上只有一個）→ 點擊', await msg());
  await say('最新消息'); ok(!/已點擊/.test(await msg()), '只說名稱但有兩個同名 → 不猜', await msg());
  await say('顯示編號'); await p.evaluate(() => { location.hash = ''; }); await say('1.1');
  ok((await p.evaluate(() => window.__a11yVoice.log().entries.slice(-1)[0].cmd)) === 'number' && !/沒有編號 11/.test(await msg()), '「1.1」→ 當成「點 1」', await msg());
  await say('隱藏編號');
  await p.evaluate(() => { const q = document.getElementById('q'); q.value = ''; q.focus(); }); await say('聽寫'); await say('哈利波特');
  await say('電擊搜尋'); ok(!(await st()).dictating && (await p.evaluate(() => document.getElementById('q').value)) === '哈利波特', '聽寫中說「電擊搜尋」→ 結束聽寫並執行，不會打成文字', await msg());
  await p.evaluate(() => { const q = document.getElementById('q'); q.focus(); }); await say('聽寫'); await say('按照規定辦理');
  ok((await p.evaluate(() => document.getElementById('q').value)).endsWith('按照規定辦理'), '聽寫中「按照…」仍是文字（不會被當成點擊）'); await say('結束聽寫');

  // ── 辨識自動恢復 ──
  const recCount = () => p.evaluate(() => window.__recs.length);
  let n0 = await recCount();
  await p.evaluate(() => { window.__failStart = 2; window.__rec.onend(); });   // 一輪結束，接下來兩次啟動都失敗（麥克風尚未釋放）
  await p.waitForTimeout(2500);
  ok((await st()) && await p.evaluate(() => window.__failStart === 0) && (await recCount()) >= n0 + 3, '重新啟動失敗 → 自動重試直到成功', `建立 ${await recCount() - n0} 次`);
  await say('放大文字'); ok(/文字大小/.test(await msg()), '恢復後仍可辨識指令', await msg());
  n0 = await recCount();
  await p.evaluate(() => { const old = window.__recs[window.__recs.length - 2]; old.onend && old.onend(); });   // 舊一輪遲到的結束通知
  await p.waitForTimeout(600);
  ok((await recCount()) === n0, '舊一輪的結束通知不會干擾目前這一輪', `多建立 ${await recCount() - n0} 次`);
  await say('縮小文字'); ok(/文字大小/.test(await msg()), '仍正常辨識', await msg());

  // ── 固定短間隔重啟 ──
  let c0 = await recCount(); let t0 = Date.now();
  await p.evaluate(() => window.__rec.onend()); await p.waitForTimeout(150);
  ok((await recCount()) === c0 + 1 && (await st()).listening, '一輪結束 → 約 0.08 秒內重新開始聆聽', `${Date.now() - t0}ms 內`);
  c0 = await recCount();
  await p.evaluate(() => { window.__failStart = 6; window.__rec.onend(); }); await p.waitForTimeout(1000);
  ok((await st()).listening && (await recCount()) >= c0 + 7, '連續失敗 6 次 → 每 0.1 秒重試（不拉長），1 秒內恢復', `建立 ${await recCount() - c0} 次`);

  // ── 同一時間只讓一個分頁聆聽 ──
  const setVis = (v) => p.evaluate((v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); }, v);
  await setVis('hidden'); await p.waitForTimeout(1300);
  ok((await st()).suspended && !(await st()).listening, '切到其他分頁 → 暫停聆聽，且看門狗不會再自動重啟');
  c0 = await recCount(); await setVis('visible'); await p.waitForTimeout(100);
  ok(!(await st()).suspended && (await st()).listening && (await recCount()) === c0 + 1, '切回此分頁 → 自動恢復聆聽');
  await p.evaluate(() => window.__msg({ type: 'voice-yield' }, {}, () => {})); await p.waitForTimeout(1300);
  ok((await st()).suspended && !(await st()).listening, '其他分頁開始聆聽（voice-yield）→ 此分頁暫停', await msg());
  const tg = await p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('[data-v=toggle]').textContent);
  ok(tg === '在此分頁聆聽', '暫停中按鈕顯示「在此分頁聆聽」', tg);
  await p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('[data-v=toggle]').click()); await p.waitForTimeout(100);
  ok(!(await st()).suspended && (await st()).listening, '按「在此分頁聆聽」→ 此分頁接手');

  // ── 面板大小 ──
  const vz = () => p.evaluate(() => getComputedStyle(document.getElementById('a11y-voice-host').shadowRoot.querySelector('.bar')).getPropertyValue('--vz').trim() || '1');
  for (const [t, id] of [['放大面板', 'barZoomIn'], ['面板縮小', 'barZoomOut'], ['面板還原大小', 'barSizeReset'], ['面板加寬', 'barWider'], ['把面板變矮', 'barShorter'], ['放大文字', 'textUp']])
    ok((await parse(t)) === id, `解析「${t}」→ ${id}`);
  let w0 = (await barBox()).w;
  await say('放大面板'); ok((await vz()) === '1.2' && (await barBox()).w > w0, '「放大面板」→ 120%，面板變寬', `${await vz()} ${w0}→${(await barBox()).w}`);
  const btnH = () => p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('[data-v=sleep]').getBoundingClientRect().height);
  const h12 = await btnH(); await say('縮小面板'); await say('縮小面板');
  ok((await vz()) === '0.8' && (await btnH()) < h12, '「縮小面板」兩次 → 80%，按鈕跟著變小', `${await vz()}`);
  await say('縮小面板'); ok(/最小/.test(await msg()), '已最小時提示');
  await say('面板還原大小'); ok((await vz()) === '1', '「面板還原大小」→ 100%');
  w0 = (await barBox()).w; await say('面板加寬'); ok((await barBox()).w === w0 + 80, '「面板加寬」+80px', `${w0}→${(await barBox()).w}`);
  await say('面板加高'); const hh = (await barBox()).h; await say('面板變矮'); ok((await barBox()).h === hh - 100, '「面板變矮」-100px');
  await p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('[data-v=grip]').focus());
  await p.keyboard.press('+'); ok((await vz()) === '1.2', '⠿ 上按 + → 放大');
  w0 = (await barBox()).w; await p.keyboard.press('Control+ArrowLeft'); ok((await barBox()).w === w0 - 40, 'Ctrl＋← → 變窄 40px');
  await p.keyboard.press('0'); ok((await vz()) === '1', '⠿ 上按 0 → 還原');
  ok(await p.evaluate(() => { const c = chrome.storage.local._d['a11y:voice']; return c && c.zoom === 1; }), '大小設定已記住');
  await p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('[data-v=zin]').click()); ok((await vz()) === '1.2', '設定區「放大」按鈕');
  await p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('[data-v=zreset]').click());
  let rb = await barBox();
  await p.mouse.move(rb.x + rb.w - 6, rb.y + rb.h - 6); await p.mouse.down(); await p.mouse.move(rb.x + rb.w - 106, rb.y + rb.h - 56, { steps: 5 }); await p.mouse.up();
  const rb2 = await barBox();
  ok(rb2.w < rb.w && rb2.x === rb.x && await p.evaluate(() => !!chrome.storage.local._d['a11y:voice'].size), '拖曳右下角 → 改變大小並記住（左上角不動）', `${JSON.stringify(rb)} → ${JSON.stringify(rb2)}`);
  await say('面板還原大小');

  // ── 聽寫：刪除指定內容、密碼欄不顯示不記錄 ──
  await p.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<input id="acct" style="position:fixed;top:60px;left:5px"><input id="pw" type="password" style="position:fixed;top:90px;left:5px">'); const a = document.getElementById('acct'); a.value = '60201123060'; a.focus(); a.setSelectionRange(11, 11); });
  await say('聽寫'); await say('刪除前面的6020');
  ok((await p.evaluate(() => document.getElementById('acct').value)) === '1123060', '「刪除前面的6020」→ 只刪第一個 6020', await p.evaluate(() => document.getElementById('acct').value));
  await say('刪除abc'); ok(/找不到/.test(await msg()), '要刪的內容不存在 → 提示找不到');
  await say('結束聽寫');
  await p.evaluate(() => document.getElementById('pw').focus()); await say('聽寫'); await say('mysecret99');
  ok((await p.evaluate(() => document.getElementById('pw').value)) === 'mysecret99' && !/mysecret/.test(await msg()), '密碼欄聽寫：有輸入，但訊息不顯示內容', await msg());
  ok(!JSON.stringify(await p.evaluate(() => window.__a11yVoice.log())).includes('mysecret'), '密碼不會存進驗證紀錄');
  ok(!/mysecret/.test(await p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('.heard b').textContent)), '「聽到：」也不顯示密碼');
  await say('結束聽寫');

  // ── 收合／展開（標題列「－」）──
  const mini = () => p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('.bar').classList.contains('mini'));
  for (const [t, id] of [['收合面板', 'barCollapse'], ['把面板收起來', 'barCollapse'], ['展開面板', 'barExpand'], ['縮小面板', 'barZoomOut']]) ok((await parse(t)) === id, `解析「${t}」→ ${id}`);
  await say('收合面板'); ok(await mini(), '「收合面板」→ 收合（同按「－」）');
  const vis = (sel) => p.evaluate((q) => { const e = document.getElementById('a11y-voice-host').shadowRoot.querySelector(q); return !!e && e.getBoundingClientRect().height > 0; }, sel);
  ok(await vis('.heard') && await vis('.msg') && await vis('[data-v=pause]') && await vis('[data-v=stop]'), '收合後仍顯示：聽到、訊息、朗讀／暫停／繼續／停止');
  ok(!(await vis('details[data-sec=opts]')) && !(await vis('details[data-sec=help]')), '收合後隱藏：設定、驗證紀錄、指令清單');
  await say('收合面板'); ok(await mini(), '已收合時再說不會出錯');
  await say('展開面板'); ok(!(await mini()), '「展開面板」→ 展開');

  // ── 文字編輯指令（插入／取代／刪除／游標／選取／復原）──
  const setF = (v, caret) => p.evaluate(([v, c]) => { const a = document.getElementById('acct'); a.value = v; a.focus(); const k = c == null ? v.length : c; a.setSelectionRange(k, k); }, [v, caret]);
  const fv = () => p.evaluate(() => document.getElementById('acct').value);
  await setF('1123020'); await say('聽寫');
  const cases = [
    ['在0跟2中間輸入6', '1123020', '11230620'],
    ['在零跟二中間輸入6', '1123020', '11230620'],
    ['在開頭輸入A', '123', 'A123'],
    ['在最後面加上.tw', 'nccu.edu', 'nccu.edu.tw'],
    ['在3後面輸入9', '1234', '12394'],
    ['在第二個0前面加上7', '10203', '102703'],
    ['輸入X在2前面', '123', '1X23'],
    ['把6020改成1123', '60201123060', '11231123060'],
    ['將最後一個0換成8', '10203', '10283'],
    ['刪除最後3個字', '1234567', '1234'],
    ['刪除前面的6020', '60201123060', '1123060'],
    ['刪掉第二個1', '1121', '121'],
    ['刪除從abc到xyz', '12abc345xyz67', '1267'],
  ];
  for (const [say1, before, after] of cases) {
    await setF(before); await say(say1);
    ok((await fv()) === after, `「${say1}」：${before} → ${after}`, `${await fv()}｜${await msg()}`);
  }
  await setF('11223', 0); await say('移到結尾'); await say('往左2個字'); await say('刪除1個字');
  ok((await fv()) === '1123', '移到結尾 → 往左2個字 → 刪除1個字（游標前）', await fv());
  await setF('hello world'); await say('選取world'); await say('改成there'); ok((await fv()) === 'hello there', '選取 world → 改成 there', await fv());
  await setF('abc'); await say('選取全部'); await say('刪除'); ok((await fv()) === '', '選取全部 → 刪除');
  await setF('12345'); await say('刪除9'); ok(/找不到/.test(await msg()) && (await fv()) === '12345', '要刪的內容不存在 → 提示、不改動');
  await setF('1000'); await say('把0改成5'); ok(/共 3 處/.test(await msg()), '重複出現 → 說明共幾處、可說第幾個', await msg());
  await setF('ab'); await say('在b後面輸入c'); await say('復原'); ok((await fv()) === 'ab', '聽寫中「復原」→ 復原上一步編輯', await fv());
  await say('結束聽寫');
  await setF('5566'); await say('把66改成77'); ok((await fv()) === '5577', '不在聽寫、焦點在輸入欄也能編輯', await fv());
  await setF('5566'); await p.evaluate(() => { window.__deleted = 0; }); await say('點擊 刪除帳號');
  ok(!(await p.evaluate(() => document.getElementById('acct').value !== '5566')), '輸入欄有焦點時「點擊…」仍照常（不被編輯指令攔下）', await msg());
  await say('取消');

  // ── 影片音量／播放、滑桿、誤聽更正（依第三份實測紀錄）──
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  for (const [t, id] of [['模板往右', 'barStep'], ['往右移動面板', 'barStep'], ['移開模板', 'barAway'], ['一開模板', 'barAway'], ['縮小模板', 'barZoomOut'], ['收合模板', 'barCollapse'], ['面板', null], ['工具列', 'panel'], ['開啟面板', 'panel'],
    ['回到上頁', 'back'], ['回到上眼', 'back'], ['回到上夜', 'back'], ['會到上一頁', 'back'], ['再回到上一頁', 'back'], ['放在文字', 'textUp'], ['量顯示編號', 'numbersOn'], ['不放大文字', null], ['電機', 'clickWhat'], ['點擊', 'clickWhat'],
    ['音量調大', 'volUp'], ['小聲一點', 'volDown'], ['音量調到50', 'volSet'], ['音量調到百分之三十', 'volSet'], ['靜音', 'mute'], ['取消靜音', 'unmute'], ['快轉10秒', null], ['播放', null], ['調大', 'sliderUp'], ['調到80', 'sliderSet'], ['再大一點', 'textUp']])
    ok((await parse(t)) === id, `解析「${t}」→ ${id}`);
  await say('音量調大'); ok(/沒有影片/.test(await msg()), '沒有影片時調音量 → 提示', await msg());
  await say('暫停'); ok(/沒有正在朗讀/.test(await msg()), '沒有朗讀也沒有影片時「暫停」→ 原本的提示', await msg());
  await p.evaluate(() => {
    const v = document.createElement('video'); v.id = 'vid'; v.src = 'https://voice.test/none.mp4'; v.style.cssText = 'width:320px;height:180px;display:block';
    v.volume = 0.5; v.play = function () { Object.defineProperty(this, 'paused', { configurable: true, get: () => false }); return Promise.resolve(); };
    v.pause = function () { Object.defineProperty(this, 'paused', { configurable: true, get: () => true }); };
    document.querySelector('main').prepend(v);
    const vp = document.createElement('div'); vp.className = 'ytp-volume-panel'; vp.setAttribute('role', 'slider'); vp.setAttribute('aria-label', '音量'); vp.setAttribute('aria-valuenow', '50'); vp.tabIndex = 0; vp.style.cssText = 'width:60px;height:20px;display:inline-block;background:#ccc';
    vp.onclick = () => { window.__vpClicked = 1; };
    const r = document.createElement('input'); r.type = 'range'; r.id = 'rng'; r.min = 0; r.max = 200; r.value = 100; r.setAttribute('aria-label', '亮度');
    r.addEventListener('input', () => { window.__rngInput = (window.__rngInput || 0) + 1; });
    document.querySelector('main').prepend(vp, r);
  });
  const vol = () => p.evaluate(() => { const v = document.getElementById('vid'); return { vol: Math.round(v.volume * 100), muted: v.muted, paused: v.paused, t: v.currentTime }; });
  for (const [t, id] of [['快轉10秒', 'seekFwd'], ['倒退', 'seekBack'], ['播放', 'mediaPlay'], ['暫停影片', 'mediaPause']]) ok((await parse(t)) === id, `有影片時解析「${t}」→ ${id}`);
  await say('音量調大'); ok((await vol()).vol === 60, '音量調大 → 60%', await msg());
  await say('小聲一點'); await say('小聲一點'); ok((await vol()).vol === 40, '小聲一點 ×2 → 40%', await msg());
  await say('音量調到八十'); ok((await vol()).vol === 80, '音量調到八十 → 80%', await msg());
  await say('靜音'); ok((await vol()).muted, '靜音');
  await say('取消靜音'); ok(!(await vol()).muted, '取消靜音', await msg());
  await say('播放'); ok(!(await vol()).paused, '播放影片', await msg());
  await say('暫停'); ok((await vol()).paused, '沒有朗讀時「暫停」→ 暫停影片', await msg());
  await say('繼續'); ok(!(await vol()).paused, '沒有朗讀時「繼續」→ 繼續播放影片', await msg());
  await say('快轉30秒'); ok((await vol()).t === 30, '快轉 30 秒', await msg());
  await say('倒退'); ok((await vol()).t === 20, '倒退（預設 10 秒）', await msg());
  // 用編號選到 YouTube 型音量滑桿：不點中間，而是選取；之後「調小」「調到 N」改的是影片音量
  const vpNo = await p.evaluate(() => { window.__a11yVoice.showNumbers(); const L = window.__a11yVoice.numbered(); const i = L.findIndex((x) => (x.el || x).classList?.contains('ytp-volume-panel')); return i + 1; });
  ok(vpNo > 0, '音量滑桿（role=slider）會被編號', `#${vpNo}`);
  await say(`點${vpNo}`); ok(!(await p.evaluate(() => window.__vpClicked)) && /滑桿/.test(await msg()), '點到滑桿 → 選取並提示可說調大／調小（不點中間）', await msg());
  await say('調小'); ok((await vol()).vol === 70, '選到音量滑桿後「調小」→ 影片音量 70%', await msg());
  await say('調到50'); ok((await vol()).vol === 50, '「調到50」→ 影片音量 50%', await msg());
  await p.evaluate(() => window.__a11yVoice.hideNumbers());
  await p.evaluate(() => document.getElementById('rng').focus());
  await say('調大'); ok((await p.evaluate(() => document.getElementById('rng').value)) === '120' && (await p.evaluate(() => window.__rngInput)) > 0, '一般滑桿「調大」→ +10%（觸發 input 事件）', await msg());
  await say('調到25'); ok((await p.evaluate(() => document.getElementById('rng').value)) === '50', '一般滑桿「調到25」→ 25%', await msg());
  await p.evaluate(() => document.getElementById('rng').blur());
  // 聽寫：結束天線／提醒、刪除刪掉、單獨「輸入」、依發音找要刪的字
  await setF('政大圖書館'); await say('聽寫'); ok((await st()).dictating, '開始聽寫');
  await say('刪除最大'); ok((await fv()) === '圖書館' && /依發音/.test(await msg()), '「刪除最大」→ 依發音刪掉「政大」', `${await fv()}｜${await msg()}`);
  await say('把書管改成書院'); ok((await fv()) === '圖書院', '「把書管改成書院」→ 同音「書館」被取代', `${await fv()}｜${await msg()}`);
  await say('刪除天氣'); ok((await fv()) === '圖書院' && /找不到/.test(await msg()), '發音也對不上 → 找不到、不亂刪', await msg());
  await say('輸入'); ok((await fv()) === '圖書院' && /要輸入什麼/.test(await msg()), '單獨說「輸入」→ 提示、不打字', await msg());
  await say('你好'); await say('刪除刪掉上一句'); ok((await fv()) === '圖書院', '「刪除刪掉上一句」→ 刪除上一句', `${await fv()}｜${await msg()}`);
  await say('結束天線'); ok(!(await st()).dictating, '「結束天線」→ 結束聽寫', await msg());
  await say('聽寫'); await say('結束提醒'); ok(!(await st()).dictating, '「結束提醒」→ 結束聽寫', await msg());
  await p.evaluate(() => document.getElementById('acct').blur());
  await say('面板'); ok(!/切換無障礙工具列/.test(await msg()), '只說「面板」不會開關無障礙工具列', await msg());
  await say('電機'); ok(/要點擊什麼/.test(await msg()), '只說「電機」→ 問要點擊什麼', await msg());

  // ── 第四份實測紀錄 ──
  for (const [t, id] of [['到10%', 'sliderSet'], ['50%', 'sliderSet'], ['百分之五十', 'sliderSet'], ['50', 'number'], ['音量', 'volAsk'], ['音量鍵', 'volAsk'], ['音量調到', 'volAsk'], ['調大10%', 'sliderUp'], ['音量調大10%', 'volUp'], ['音量調小百分之二十', 'volDown'],
    ['大音量調到10%', 'volSet'], ['度往下滑動', 'down'], ['收穫', 'barCollapse'], ['週期面板', 'barCollapse'], ['典吉1', 'number'], ['提醒', 'dictation'], ['結束提醒', 'dictEndIdle'], ['結束聽寫', 'dictEndIdle'], ['不放大文字', null],
    ['搜尋', 'search'], ['點擊搜尋', 'click'], ['切換頁面到政大圖書館', 'tabSwitch'], ['切到YouTube分頁', 'tabSwitch'], ['下一個分頁', 'tabNext'], ['跳到主要內容', 'main']])
    ok((await parse(t)) === id, `解析「${t}」→ ${id}`);
  await say('音量調到50'); await say('音量調大10%'); ok((await vol()).vol === 60, '音量調大 10% → 60%', await msg());
  await say('音量調小百分之三十'); ok((await vol()).vol === 30, '音量調小百分之三十 → 30%', await msg());
  await say('音量調到80%'); ok((await vol()).vol === 80, '音量調到 80% → 80%', await msg());
  // 分頁切換：送給背景頁
  await p.evaluate(() => { window.__sent = []; chrome.runtime.sendMessage = (m, cb) => { window.__sent.push(m); cb && cb({ ok: true }); }; });
  await say('切換頁面到政大圖書館');
  ok(await p.evaluate(() => window.__sent.some((m) => m.type === 'voice-switch-tab' && m.q === '政大圖書館')), '「切換頁面到政大圖書館」→ 請背景頁切換分頁', await msg());
  ok(await p.evaluate(() => new Promise((r) => window.__msg({ type: 'voice-tab-score', q: '語音測試' }, {}, (x) => r(x.score >= 0.6)))), '分頁回報標題相符分數');
  // 「縮小」「面板」被切成兩句
  await say('展開面板'); await p.evaluate(() => window.__A11Y_CORE.update({ text: 2 }, ''));
  await say('縮小'); await say('面板');
  ok((await p.evaluate(() => window.__A11Y_CORE.getState().text)) === 2 && /縮小|面板/.test(await msg()), '「縮小」「面板」分兩句 → 縮小面板，並復原文字大小', await msg());
  await p.evaluate(() => window.__A11Y_CORE.update({ text: 0 }, ''));
  // 編輯：兩段中間的空格、省略「在」
  await p.evaluate(() => window.__a11yVoice.hideNumbers());
  await setF('11236 020'); await say('刪除0跟6中間的空格'); ok((await fv()) === '11236 020', '「0 跟 6」中間沒有空格 → 不改動', `${await fv()}｜${await msg()}`);
  await say('刪除6跟0中間的空格'); ok((await fv()) === '11236020', '刪除 6 跟 0 中間的空格', `${await fv()}｜${await msg()}`);
  await setF('112 360 20'); await say('刪除所有空格'); ok((await fv()) === '11236020', '刪除所有空格', await fv());
  await setF('11236020'); await say('3跟6中間插入0'); ok((await fv()) === '112306020', '「3跟6中間插入0」（省略「在」）', await fv());
  // 聽寫中「結束聽寫然後搜尋」
  await p.evaluate(() => { window.__submitted = 0; document.getElementById('q').focus(); });
  await say('聽寫'); await say('哈利波特'); await say('結束聽寫然後搜尋');
  ok(!(await st()).dictating && (await p.evaluate(() => window.__submitted)) === 1, '「結束聽寫然後搜尋」→ 結束聽寫並送出搜尋', await msg());
  await p.evaluate(() => document.getElementById('q').blur());

  // ── 影片全螢幕（語音觸發的點擊不能 requestFullscreen → 影片鋪滿網頁＋視窗全螢幕）──
  await p.evaluate(() => {
    const box = document.createElement('div'); box.className = 'html5-video-player'; box.style.cssText = 'width:640px;height:360px;position:relative';
    const v = document.createElement('video'); v.id = 'vid2'; v.src = 'https://voice.test/b.mp4'; v.style.cssText = 'width:640px;height:360px';
    Object.defineProperty(v, 'paused', { configurable: true, get: () => false });
    const fb = document.createElement('button'); fb.setAttribute('aria-label', '全螢幕 (f)'); fb.onclick = () => { window.__fsClicked = 1; };
    const vc = document.createElement('div'); vc.className = 'html5-video-container'; vc.style.cssText = 'position:relative'; v.style.cssText = 'position:absolute;width:640px;height:360px;left:0;top:0'; vc.append(v); box.append(vc, fb); const wrap = document.createElement('div'); wrap.id = 'wrap'; wrap.style.cssText = 'transform:translateZ(0);contain:layout paint;margin:100px 0 0 200px;overflow:hidden;width:700px'; wrap.append(box); document.querySelector('main').prepend(wrap);
    const hd = document.createElement('div'); hd.id = 'ythead'; hd.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:56px;z-index:9999;background:red'; document.body.append(hd); window.scrollTo(0, 0); window.__sent = [];
  });
  const fsOn = () => p.evaluate(() => getComputedStyle(document.querySelector('.html5-video-player')).position === 'fixed');
  const fsCover = () => p.evaluate(() => {
    const r = document.querySelector('.html5-video-player').getBoundingClientRect(), box = document.querySelector('.html5-video-player');
    const hit = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && (box.contains(e) || e.id === 'a11y-voice-host'); };
    return Math.abs(r.left) < 1 && Math.abs(r.top) < 1 && Math.abs(r.width - innerWidth) < 2 && Math.abs(r.height - innerHeight) < 2 && hit(20, 20) && hit(innerWidth - 20, innerHeight / 2) && hit(innerWidth / 2, innerHeight - 20);
  });
  await say('全螢幕'); ok(await fsCover(), '全螢幕時影片鋪滿整個畫面，頁首等其他內容不會蓋在上面（上層有 transform／contain 也一樣）');
  ok(await p.evaluate(() => getComputedStyle(document.getElementById('a11y-voice-host')).visibility === 'visible'), '全螢幕時語音面板仍可見');
  ok(await p.evaluate(() => { const r = document.getElementById('vid2').getBoundingClientRect(); return Math.abs(r.width - innerWidth) < 2 && Math.abs(r.height - innerHeight) < 2; }), '影片包在高度 0 的容器裡（YouTube 結構）也會撐滿，不會全黑');
  ok(await fsOn() && await p.evaluate(() => window.__sent.some((m) => m.type === 'voice-window' && m.state === 'fullscreen')), '「全螢幕」→ 影片鋪滿網頁並請視窗全螢幕', await msg());
  await say('離開全螢幕'); ok(!(await fsOn()) && await p.evaluate(() => window.__sent.some((m) => m.type === 'voice-window' && m.state === 'restore')), '「離開全螢幕」→ 還原', await msg());
  await say('點擊全螢幕'); ok(await fsOn() && !(await p.evaluate(() => window.__fsClicked)), '點擊 YouTube 的「全螢幕」按鈕 → 改用語音全螢幕', await msg());
  await p.keyboard.press('Escape'); ok(!(await fsOn()), '按 Esc 離開全螢幕');
  ok(await p.evaluate(() => getComputedStyle(document.getElementById('ythead')).visibility === 'visible' && !document.querySelector('.a11y-vfs-anc')), '離開後其他內容恢復顯示');
  ok((await parse('全銀幕')) === 'fsOn', '解析「全銀幕」→ fsOn');
  // YouTube 滑鼠停在推薦影片上的預覽（靜音、正在播放、甚至比主影片大）不能被當成主影片
  await p.evaluate(() => {
    const pv = document.createElement('div'); pv.id = 'video-preview'; pv.style.cssText = 'position:fixed;right:0;top:0;width:900px;height:500px';
    const pb = document.createElement('div'); pb.className = 'html5-video-player'; pb.id = 'pvbox';
    const pvv = document.createElement('video'); pvv.src = 'https://voice.test/p.mp4'; pvv.muted = true; pvv.style.cssText = 'width:900px;height:500px';
    Object.defineProperty(pvv, 'paused', { configurable: true, get: () => false });
    pb.append(pvv); pv.append(pb); document.body.append(pv);
  });
  await say('全螢幕');
  ok(await fsOn() && !(await p.evaluate(() => document.getElementById('pvbox').classList.contains('a11y-vfs-box'))), '有靜音的縮圖預覽在播放時，全螢幕仍選主影片', await msg());
  await say('離開全螢幕'); await p.evaluate(() => document.getElementById('video-preview').remove());

  // ── 擴充功能重新載入後未重新整理的分頁（chrome.runtime 失效）──
  await p.evaluate(() => { delete chrome.runtime.id; });
  await p.waitForTimeout(1200);
  ok(/重新整理這個分頁/.test(await msg()), '偵測到擴充功能斷線 → 提示重新整理分頁', await msg());
  await say('切到YouTube分頁'); ok(/重新整理這個分頁/.test(await msg()), '斷線時切換分頁 → 說明要重新整理（不是只說無法切換）', await msg());
  ok((await st()).listening, '斷線時仍在聆聽（還能說「重新整理」）');
  await p.evaluate(() => { chrome.runtime.id = 'test'; });

  // ── 第五份實測紀錄 ──
  for (const [t, id] of [['點調到10%', 'sliderSet'], ['點音量調到50', 'volSet'], ['點擊放大文字', 'click'], ['是編號', 'numbersOn'], ['切換到YouTube', 'tabSwitch'], ['切換到深色模式', 'themeDark'], ['切換到下一個分頁', 'tabNext']])
    ok((await parse(t)) === id, `解析「${t}」→ ${id}`);
  await p.evaluate(() => { window.__hello = 0; window.__a11yVoice.showNumbers(); });
  const helloNo = await p.evaluate(() => window.__a11yVoice.numbered().findIndex((x) => (x.el || x).id === 'hello') + 1);
  await say(`點7${helloNo}`);
  ok(helloNo > 0 && helloNo < 100 && await p.evaluate(() => window.__hello === 1), '「點7N」超出編號範圍 → 當成「點擊 N」（擊聽成 7）', await msg());
  await p.evaluate(() => window.__a11yVoice.hideNumbers());

  ok(errs.length === 0, '無頁面錯誤', errs.join(' | '));
  console.log(`\n全部通過：${pass} 項`);
  await b.close();
})().catch(e => { console.error('✖', e.message); process.exit(1); });
