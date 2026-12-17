// 引導層（guide.js）測試：位置、操作方式、按下後回報結果、明顯的框，以及在模擬器／語音／對照中的整合
// 執行：node guidetest.js   （若無 Playwright 內建 Chromium，可用 PW_CHANNEL=chrome node guidetest.js）
const { chromium } = require('playwright'); const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ext = path.join(__dirname, '..');
const files = ['profiles.js', 'namer.js', 'ai-core.js', 'ai-pass.js', 'reader.js', 'guide.js', 'compare.js', 'content.js', 'pinyin-data.js', 'voice.js'];
const scripts = files.map((f) => fs.readFileSync(path.join(ext, f), 'utf8'));
const stub = `window.__A11Y_DEBUG=1;window.__utt=[];
 window.SpeechSynthesisUtterance=function(t){this.text=t;this.rate=1;this.lang='';};
 Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{speaking:false,paused:false,cancel(){this.speaking=false;this._id=(this._id||0)+1},pause(){this.paused=true},resume(){this.paused=false},
   speak(u){window.__utt.push(u.text);this.speaking=true;const me=this,id=(me._id=(me._id||0)+1);setTimeout(()=>{if(id!==me._id)return;me.speaking=false;u.onend&&u.onend()},30)},getVoices(){return []},addEventListener(){}}});
 window.SpeechRecognition=window.webkitSpeechRecognition=function(){window.__rec=this;this.start=()=>{setTimeout(()=>this.onstart&&this.onstart(),0)};this.abort=this.stop=()=>{};};
 window.__say=(t)=>{const r=window.__rec;const res=[{transcript:t,confidence:0.9}];res.isFinal=true;r.onresult({resultIndex:0,results:[res]});};
 window.chrome={storage:{local:{_d:{},get(k,cb){cb(this._d)},set(o){Object.assign(this._d,o)}}},runtime:{onMessage:{addListener(f){(window.__msgs=window.__msgs||[]).push(f);window.__msg=(m,sd,r)=>window.__msgs.forEach((g)=>g(m,sd,r))}},sendMessage:async()=>({state:'no-api'})}};`;
const page = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>引導層測試頁</title>
<style>body{margin:0;font:16px sans-serif} header{display:flex;justify-content:space-between;padding:8px} nav ul ul{display:none} nav li.open ul{display:block} .dlg{position:fixed;top:30%;left:30%;background:#fff;border:1px solid}</style></head><body>
<header><a href="/" id="logo">首頁</a><button id="search" aria-label="搜尋">🔍</button></header>
<nav aria-label="主選單"><ul>
 <li><button id="menu" aria-expanded="false" aria-controls="sub1">服務項目</button><ul id="sub1"><li><a href="/a">借書</a></li><li><a href="/b">還書</a></li></ul></li>
 <li><a href="/about">關於我們</a></li><li><a href="/contact">聯絡我們</a></li></ul></nav>
<main><h1>圖書館首頁</h1>
 <h2>最新消息</h2>
 <a id="pdf" href="/files/rules.pdf">借閱規則</a> <a id="ext" href="https://example.com/" target="_blank">合作館</a> <a id="hash" href="#hours">看開放時間</a>
 <button id="noop">沒有作用的按鈕</button>
 <button id="open" onclick="const d=document.getElementById('d');d.hidden=false;d.querySelector('button').focus()">開啟說明</button>
 <label><input type="checkbox" id="ck"> 記住我</label>
 <button id="save" onclick="document.getElementById('st').textContent='已儲存設定'">儲存</button><div id="st" role="status"></div>
 <form onsubmit="return false"><label>關鍵字 <input id="q" type="text"></label><button>查詢</button></form>
 <div style="height:1400px"></div>
 <h2 id="hours" tabindex="-1">開放時間</h2><p>週一至週五 8:00–22:00</p>
</main>
<div id="d" class="dlg" role="dialog" aria-label="使用說明" hidden><p>這是說明</p><button onclick="this.parentElement.hidden=true">關閉</button></div>
<footer>政大圖書館</footer>
<script>document.getElementById('menu').addEventListener('click',e=>{const b=e.currentTarget;const o=b.getAttribute('aria-expanded')==='true';b.setAttribute('aria-expanded',String(!o));b.parentElement.classList.toggle('open',!o)});</script>
</body></html>`;

let pass = 0;
const ok = (cond, name, info = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${info ? '｜' + info : ''}`); assert.ok(cond, name); pass++; };
(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const c = await b.newContext({ locale: 'zh-TW', viewport: { width: 1100, height: 800 } });
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.route('https://guide.test/**', (r) => r.fulfill({ contentType: 'text/html', body: page }));
  await p.goto('https://guide.test/x.html'); await p.evaluate(stub);
  for (const s of scripts) await p.addScriptTag({ content: s });
  const G = (fn, arg) => p.evaluate(([f, a]) => new Function('G', 'a', 'return (' + f + ')(G,a)')(window.__a11yGuide, a), [fn.toString(), arg]);
  const sh = (fn) => p.evaluate((f) => new Function('r', 'return (' + f + ')(r)')(document.getElementById('a11y-helper-host').shadowRoot), fn.toString());
  const lastUtt = () => p.evaluate(() => window.__utt.slice(-4).join(''));   // 模擬器會依逗號分段唸

  console.log('════ 1. 位置');
  let w = await G((G) => G.whereText(document.getElementById('menu'), 2));
  ok(/在導覽區「主選單」/.test(w) && /清單第 1 項，共 3 項/.test(w) && /畫面/.test(w), '選單按鈕：區域、清單位置、畫面方位', w);
  w = await G((G) => G.whereText(document.getElementById('noop'), 1));
  ok(/在主要內容/.test(w) && /「最新消息」標題底下/.test(w) && /第 1 個按鈕，共 4 個/.test(w), '主要內容按鈕：標題、第幾個', w);
  w = await G((G) => G.whereText(document.getElementById('hours'), 2));
  ok(/在目前畫面下方/.test(w), '畫面外的元素說明要往下捲', w);

  console.log('\n════ 2. 操作方式');
  const how = await G((G) => ['menu', 'pdf', 'ext', 'hash', 'ck', 'q', 'noop'].map((id) => [id, G.howText(document.getElementById(id))]));
  how.forEach(([id, t]) => console.log(`   ${id}：${t}`));
  const H = Object.fromEntries(how);
  ok(/展開子選單/.test(H.menu), '可展開選單：說明展開方式');
  ok(/PDF 檔案/.test(H.pdf), 'PDF 連結：說明會開啟或下載檔案');
  ok(/新分頁/.test(H.ext), '另開新視窗的連結：事先告知');
  ok(/本頁的另一個位置/.test(H.hash), '頁內錨點連結');
  ok(/空白鍵勾選/.test(H.ck), '核取方塊');
  ok(/輸入文字/.test(H.q) && /Enter 送出/.test(H.q), '表單內文字欄');

  console.log('\n════ 3. 按下並回報結果');
  const act = (id) => G((G, id) => G.activate(document.getElementById(id)), id);
  let r = await act('menu'); ok(/已展開，子選單有 2 個項目/.test(r), '展開選單 → 說出子選單項目數', r);
  r = await act('menu'); ok(/已收合/.test(r), '再按一次 → 已收合', r);
  r = await act('open'); ok(/出現對話框「使用說明」/.test(r) && /焦點已在對話框內/.test(r), '開啟對話框 → 說出名稱與焦點位置', r);
  await p.evaluate(() => { document.getElementById('d').hidden = true; });
  r = await act('ck'); ok(/已勾選/.test(r), '核取方塊 → 已勾選', r);
  r = await act('save'); ok(/網頁通知：已儲存設定/.test(r), '網頁的狀態通知（role=status）會被唸出', r);
  r = await act('noop'); ok(/頁面沒有明顯變化/.test(r), '按了沒反應 → 誠實告知沒有變化', r);
  r = await act('hash'); ok(/已跳到本頁的「開放時間」/.test(r), '頁內錨點 → 說出跳到哪裡', r);
  r = await act('q'); ok(/可以開始輸入/.test(r) && await p.evaluate(() => document.activeElement.id === 'q'), '文字欄 → 移入焦點、不點擊', r);

  console.log('\n════ 4. 明顯的框');
  await G((G) => G.spotlight(document.getElementById('menu'), '按鈕「服務項目」', { sub: '按 Enter 展開' }));
  const spot = await sh((r) => ({ box: !r.querySelector('.g-spot').hidden, cap: r.querySelector('.g-cap').textContent, hiddenToSR: r.querySelector('.g-spot').getAttribute('aria-hidden') }));
  ok(spot.box && /服務項目/.test(spot.cap) && /按 Enter 展開/.test(spot.cap), '框與說明文字出現', JSON.stringify(spot));
  ok(spot.hiddenToSR === 'true', '框對螢幕閱讀器隱藏（不會被唸兩次）');
  await G((G) => G.clearSpot());
  ok(await sh((r) => r.querySelector('.g-spot').hidden), '可清除');

  console.log('\n════ 5. 報讀模擬器：W／Enter／Shift+Enter');
  await p.evaluate(() => { window.__A11Y_CORE.simToggle(); });
  await p.waitForTimeout(100);
  await p.keyboard.press('b'); await p.waitForTimeout(80);           // 跳到第一個按鈕
  const cap1 = await sh((r) => r.querySelector('.simbar .cap').textContent);
  ok(/按 Enter 或空白鍵啟動/.test(cap1), '逐項移動時加上操作方式（標準）', cap1);
  await p.keyboard.press('w'); await p.waitForTimeout(80);
  ok(/在頁首/.test(await sh((r) => r.querySelector('.simbar .cap').textContent)), 'W：說出位置', await sh((r) => r.querySelector('.simbar .cap').textContent));
  await p.keyboard.press('b'); await p.waitForTimeout(80);            // 服務項目
  await p.keyboard.press('Enter'); await p.waitForTimeout(700);
  ok(/已展開，子選單有 2 個項目/.test(await lastUtt()), 'Enter：真的按下並唸出結果', await lastUtt());
  ok(await sh((r) => r.activeElement === r.querySelector('.simbar')), '按下後焦點留在模擬器控制列');
  ok(await sh((r) => !r.querySelector('.g-spot').hidden), '模擬器目前項目有明顯的框');
  await p.keyboard.press('Shift+Enter'); await p.waitForTimeout(100);
  ok(await p.evaluate(() => document.activeElement.id === 'menu') && await sh((r) => r.querySelector('.simbar').hidden), 'Shift+Enter：焦點交給網頁、模擬器關閉');
  ok(/鍵盤焦點已移到按鈕「服務項目」/.test(await lastUtt()), '交接時說明焦點位置', await lastUtt());

  console.log('\n════ 5b. 用滑鼠點控制列按鈕後，照提示按 Enter 應按下網頁項目（不是再觸發剛點的按鈕）');
  await p.evaluate(() => { document.getElementById('menu').setAttribute('aria-expanded', 'false'); document.getElementById('menu').parentElement.classList.remove('open'); window.__A11Y_CORE.simToggle(); });
  await p.waitForTimeout(100);
  await p.keyboard.press('b'); await p.keyboard.press('b'); await p.waitForTimeout(60);   // 服務項目
  await p.locator('.simbar button[aria-label="這是哪裡（W）"]').click();          // 用滑鼠點「📍 位置」
  await p.waitForTimeout(100);
  const before5b = await sh((r) => r.querySelector('.simbar .count').textContent);
  await p.keyboard.press('Enter'); await p.waitForTimeout(700);
  const after5b = await sh((r) => r.querySelector('.simbar .count').textContent);
  ok(before5b.split('/')[0] === after5b.split('/')[0], '按 Enter 沒有跳到別的項目（展開後總數會變，只比較目前第幾項）', `${before5b} → ${after5b}`);
  ok(await p.evaluate(() => document.getElementById('menu').getAttribute('aria-expanded') === 'true'), '按 Enter 按下了網頁上的「服務項目」', await lastUtt());
  // 用 Tab 移到按鈕的鍵盤使用者：Enter 仍啟動該按鈕（標準行為）
  await sh((r) => r.querySelector('.simbar button[aria-label="下一項（→）"]').focus());
  await p.keyboard.press('Enter'); await p.waitForTimeout(100);
  ok(await sh((r) => r.querySelector('.simbar .count').textContent) !== after5b, '鍵盤焦點在按鈕上時，Enter 啟動該按鈕');
  await p.keyboard.press('Escape');
  await p.evaluate(() => { if (window.__A11Y_CORE.simActive()) window.__A11Y_CORE.simToggle(); });

  console.log('\n════ 6. 語音：這是哪裡、列出按鈕、點編號');
  await p.evaluate(() => window.__msg({ type: 'toggle-voice' }, {}, () => {}));
  await p.waitForTimeout(100);
  const say = async (t) => { await p.evaluate((x) => window.__say(x), t); await p.waitForTimeout(120); };
  const vmsg = () => p.evaluate(() => document.getElementById('a11y-voice-host').shadowRoot.querySelector('.msg').textContent);
  await p.focus('#menu');
  await say('這是哪裡'); let m = await vmsg();
  ok(/按鈕「服務項目」/.test(m) && /導覽區/.test(m) && /展開|收合/.test(m), '「這是哪裡」：名稱＋位置＋操作', m);
  ok(await p.evaluate(() => window.__utt.length > 0), '語音回饋預設開啟（視障者聽得到結果）');
  await say('列出按鈕'); m = await vmsg();
  ok(/畫面上有 \d+ 個按鈕：1，搜尋；2，服務項目/.test(m) && /點 1/.test(m), '「列出按鈕」：唸出編號與名稱', m.slice(0, 80));
  await say('點 2'); await p.waitForTimeout(700); m = await vmsg();
  ok(/服務項目/.test(m) && /(已展開|已收合)/.test(m), '說編號 → 按下並回報結果', m);
  await say('下一個'); m = await vmsg();
  ok(/^焦點：/.test(m) && /，在/.test(m), '「下一個」：說出焦點項目與位置', m);

  console.log('\n════ 7. 報讀對照的「前往」也會唸出位置與操作');
  await p.evaluate(() => window.__a11yCompare.openDialog()); await p.waitForTimeout(100);
  const hasGo = await sh((r) => !!r.querySelector('#cmpDiff button.go'));
  if (hasGo) {
    await sh((r) => r.querySelector('#cmpDiff button.go').click()); await p.waitForTimeout(150);
    const live = await p.evaluate(() => window.__a11yCompare._debug().live);
    ok(/^已移到/.test(live) && /。/.test(live), '「前往」：播報位置與操作方式', live);
  } else { await p.evaluate(() => window.__a11yCompare.closeDialog()); console.log('（此頁沒有差異項目，略過）'); }

  console.log('\n════ 8. 工具列：目前套用的模式會標示「使用中」（aria-pressed）');
  await sh((r) => { r.querySelector('.launcher').hidden = false; r.querySelector('.launcher').click(); });
  await sh((r) => r.querySelector('.mode[data-preset=elder]').click()); await p.waitForTimeout(200);
  await sh((r) => r.querySelector('.launcher').click()); await p.waitForTimeout(100);
  const pressed = await sh((r) => [...r.querySelectorAll('.mode[data-preset]')].map((b) => b.dataset.preset + '=' + b.getAttribute('aria-pressed')).join(' '));
  ok(/elder=true/.test(pressed) && !/screenreader=true|reading=true|motor=true/.test(pressed), '套用「長者／低視力」後只有它是使用中', pressed);
  const gs = await p.evaluate(() => new Promise((res) => window.__msg({ type: 'get-state' }, {}, res)));
  ok(gs && gs.preset === 'elder', '彈出視窗查詢目前模式（get-state）', JSON.stringify(gs));
  await sh((r) => r.querySelector('[data-preset=reset]').click()); await p.waitForTimeout(150);
  await sh((r) => r.querySelector('.launcher').click()); await p.waitForTimeout(100);
  ok(await sh((r) => ![...r.querySelectorAll('.mode[data-preset]')].some((b) => b.getAttribute('aria-pressed') === 'true')), '還原全部後沒有任何模式是使用中');

  // 工具列「語音操作」按鈕（在「還原」上方）可切換語音面板與狀態
  ok(await sh((r) => r.querySelector('[data-voice-toggle]').getAttribute('aria-pressed')) === 'true', '語音操作已開啟時，工具列按鈕為使用中');
  await sh((r) => r.querySelector('[data-voice-toggle]').click()); await p.waitForTimeout(100);
  ok(await sh((r) => r.querySelector('[data-voice-toggle]').getAttribute('aria-pressed')) === 'false', '點一下工具列語音按鈕可關閉語音');
  await sh((r) => r.querySelector('[data-voice-toggle]').click()); await p.waitForTimeout(100);
  ok(await sh((r) => r.querySelector('[data-voice-toggle]').getAttribute('aria-pressed')) === 'true' &&
     await p.evaluate(() => !document.getElementById('a11y-voice-host').shadowRoot.querySelector('.bar').hidden), '再點一下可重新開啟右上角語音面板');

  console.log('\n════ 9. 滑鼠閱讀導引：單行文字螢光筆與整條閱讀尺（閱讀友善預設開啟）');
  await p.evaluate(() => {
    const pEl = document.createElement('p');
    pEl.id = 'rg-para';
    pEl.style.cssText = 'width:260px;font:16px/1.6 sans-serif;margin:16px';
    pEl.textContent = '這是一段較長的多行文字用來測試滑鼠單行文字螢光筆是否只會亮起滑鼠停住的那一行而不會整段一起亮起。';
    document.querySelector('main').insertBefore(pEl, document.querySelector('main').firstChild);
    pEl.scrollIntoView({ block: 'center' });
  });
  await sh((r) => r.querySelector('.mode[data-preset=reading]').click()); await p.waitForTimeout(200);
  ok(await sh((r) => r.querySelector('[data-key=readingGuide]').value) === 'line', '套用「閱讀友善」後預設開啟「單行文字螢光筆」');
  const box = await p.evaluate(() => {
    const r = document.getElementById('rg-para').getBoundingClientRect();
    return { x: r.left + 40, y1: r.top + 14, y2: r.top + 48, height: r.height };
  });
  await p.mouse.move(box.x, box.y1); await p.waitForTimeout(120);
  const rg1 = await sh((r) => { const b = r.querySelector('.rg-bar'); const rc = b.getBoundingClientRect(); return { hidden: b.hidden, top: rc.top, width: rc.width, height: rc.height }; });
  ok(!rg1.hidden && rg1.height > 10 && rg1.height < box.height * 0.6 && rg1.width < 320, '單行螢光筆只標亮滑鼠所在的第一行', JSON.stringify(rg1));
  await p.mouse.move(box.x, box.y2); await p.waitForTimeout(120);
  const rg2 = await sh((r) => { const b = r.querySelector('.rg-bar'); const rc = b.getBoundingClientRect(); return { hidden: b.hidden, top: rc.top, height: rc.height }; });
  ok(!rg2.hidden && rg2.top > rg1.top + 10, '滑鼠移到下一行時螢光筆跟著往下移動', `${rg1.top} → ${rg2.top}`);
  await p.mouse.move(550, 450); await p.waitForTimeout(120);
  ok(await sh((r) => r.querySelector('.rg-bar').hidden), '滑鼠移到空白處時單行螢光筆自動隱藏');
  await sh((r) => { r.querySelector('.launcher').click(); const sel = r.querySelector('[data-key=readingGuide]'); sel.value = 'ruler'; sel.dispatchEvent(new Event('change')); r.querySelector('[data-close]').click(); });
  await p.mouse.move(550, 480); await p.waitForTimeout(120);
  const rgRuler = await sh((r) => { const b = r.querySelector('.rg-bar'); const rc = b.getBoundingClientRect(); return { hidden: b.hidden, isRuler: b.classList.contains('ruler'), width: rc.width }; });
  ok(!rgRuler.hidden && rgRuler.isRuler && rgRuler.width >= 1090, '可切換為橫跨畫面的「整條閱讀尺」', JSON.stringify(rgRuler));
  await sh((r) => { r.querySelector('.launcher').click(); r.querySelector('[data-preset=reset]').click(); }); await p.waitForTimeout(120);
  ok(await sh((r) => r.querySelector('.rg-bar').hidden && r.querySelector('[data-key=readingGuide]').value === 'none'), '還原全部後閱讀導引關閉並隱藏');

  console.log('\n頁面錯誤：', errs);
  ok(errs.length === 0, '沒有頁面錯誤');
  console.log(`\n全部通過：${pass} 項`);
  await b.close();
})().catch((e) => { console.error(e.message || e); process.exit(1); });
