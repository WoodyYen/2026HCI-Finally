const { chromium } = require('playwright'); const assert=require('assert'); const fs=require('fs'); const path=require('path');
const ext=path.join(__dirname,'..'); const files=['profiles.js','namer.js','ai-core.js','ai-pass.js','reader.js','guide.js','compare.js','content.js'];
const scripts=files.map(f=>fs.readFileSync(path.join(ext,f),'utf8'));
const stub=`window.__A11Y_DEBUG=1;window.__utt=[];
 window.SpeechSynthesisUtterance=function(t){this.text=t;this.rate=1;this.lang='';};
 Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{speaking:false,cancel(){},speak(u){window.__utt.push({t:u.text,rate:u.rate,lang:u.lang});setTimeout(()=>u.onend&&u.onend(),5)},getVoices(){return []},addEventListener(){}}});
 window.chrome={storage:{local:{_d:{},get(k,cb){cb(this._d)},set(o){Object.assign(this._d,o)}}},runtime:{onMessage:{addListener(f){}},sendMessage:async()=>({state:'no-api'})}};`;
const sh=(p,fn,a)=>p.evaluate(([f,x])=>{const r=document.getElementById('a11y-helper-host').shadowRoot;return new Function('r','a','return ('+f+')(r,a)')(r,x)},[fn.toString(),a]);
async function load(b,name,url){const c=await b.newContext({locale:'zh-TW',viewport:{width:1100,height:800}});const p=await c.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.route(new URL(url).origin+'/**',r=>r.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(__dirname,name+'.html'),'utf8')}));
 await p.goto(url);await p.evaluate(stub);for(const s of scripts)await p.addScriptTag({content:s});p.__errs=errs;return p}
const cap=(p)=>sh(p,(r)=>r.querySelector('.simbar .cap').textContent);
const utt=(p)=>p.evaluate(()=>{const u=window.__utt.slice(-1)[0];return u?`"${u.t}" lang=${u.lang} rate=${u.rate}`:'(none)'});
(async()=>{const b=await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
 let p=await load(b,'dhl','https://dhl.lib.nccu.edu.tw/p/x.php');
 // ── 修復前的朗讀稿
 console.log('════ 修復前 朗讀稿（前 22 項）');
 let lines=await p.evaluate(()=>{const r=window.__a11yReader;return r.buildItems().map(i=>r.lineOf(i))});
 console.log(lines.slice(0,22).map((l,i)=>`${String(i+1).padStart(2)}. ${l}`).join('\n'));
 await sh(p,(r)=>r.querySelector('[data-preset=screenreader]').click()); await p.waitForTimeout(500);
 console.log('\n════ 修復後 朗讀稿（前 30 項）');
 lines=await p.evaluate(()=>{const r=window.__a11yReader;return r.buildItems().map(i=>r.lineOf(i))});
 console.log(lines.slice(0,30).map((l,i)=>`${String(i+1).padStart(2)}. ${l}`).join('\n'));

 // ── 模擬器操作
 console.log('\n════ 模擬器操作');
 await sh(p,(r)=>r.querySelector('.launcher').click());
 await sh(p,(r)=>r.querySelector('[data-sim-open]').click()); await p.waitForTimeout(200);
 console.log('開啟後字幕：',await cap(p),'｜計數：',await sh(p,(r)=>r.querySelector('.simbar .row span').textContent));
 await p.evaluate(()=>window.__utt.length=0);
 await p.keyboard.press(' '); await p.waitForTimeout(500);   // 連續朗讀
 const n1=await p.evaluate(()=>window.__utt.length);
 console.log('連續朗讀 0.5 秒後已唸 utterance 數：',n1,'；最後一句：',await utt(p));
 await p.keyboard.press(' ');
 console.log('暫停後字幕：',await cap(p));
 // 速度
 await sh(p,(r)=>[...r.querySelectorAll('.simbar button')].find(b=>b.textContent==='2×').click());
 console.log('點「2×」後最後一句：',await utt(p),'；速度顯示：',await sh(p,(r)=>r.querySelector('.simbar b.rate').textContent));
 await sh(p,(r)=>[...r.querySelectorAll('.simbar button')].find(b=>b.textContent==='3×').click());
 await p.keyboard.press('-'); console.log('3× 再按「-」→ 最後一句：',await utt(p));
 await p.keyboard.press('+'); await p.keyboard.press('+'); await p.keyboard.press('+'); await p.keyboard.press('+'); console.log('連按「+」到上限 →',await sh(p,(r)=>r.querySelector('.simbar b.rate').textContent));
 // 快轉鍵
 await p.keyboard.press('Home');
 for (const k of ['h','h','d','k','b','f','g']) { await p.keyboard.press(k); await p.waitForTimeout(40); console.log(`按 ${k} →`,await cap(p)); }
 await p.keyboard.press('Shift+H'); console.log('按 Shift+H（往前）→',await cap(p));
 await p.keyboard.press('Home'); await p.keyboard.press('m'); console.log('按 m（跳到主要內容）→',await cap(p));
 await p.keyboard.press('Home'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
 const before=await cap(p); await p.keyboard.press('s'); console.log('在第 3 項按 s（跳過區塊）：',before,' ⇒ ',await cap(p));
 // 語言標示 → 發音
 await p.evaluate(()=>window.__utt.length=0);
 await p.keyboard.press('Home');
 for(let i=0;i<40;i++){ await p.keyboard.press('ArrowRight'); const c=await cap(p); if(/\[en\]/.test(c)){ console.log('找到英文項目：',c,'→ 發音語言',await utt(p)); break; } }
 await p.keyboard.press('Home'); for(let i=0;i<7;i++) await p.keyboard.press('ArrowRight'); console.log('停在：',await cap(p));
 await p.keyboard.press('Enter'); await p.waitForTimeout(200);
 console.log('按 Enter 後 aria-expanded =',await p.evaluate(()=>document.querySelector('#m1>a').getAttribute('aria-expanded')),'；子選單 display =',await p.evaluate(()=>getComputedStyle(document.querySelector('#m1>ul')).display));
 await p.keyboard.press('Escape');
 const simHidden=await sh(p,(r)=>r.querySelector('.simbar').hidden);
 const leftHighlight=await p.evaluate(()=>document.querySelectorAll('.a11y-sr-current').length);
 console.log('Esc 後控制列隱藏：',simHidden,'；高亮殘留：',leftHighlight);
 assert.strictEqual(simHidden,true);
 assert.strictEqual(leftHighlight,0);

 // ── 對照
 console.log('\n════ 對照修復前後（面板按鈕）');
 await sh(p,(r)=>r.querySelector('.launcher').click());
 await sh(p,(r)=>r.querySelector('[data-sim-compare]').click());
 console.log(await sh(p,(r)=>r.querySelector('#cmpOut').innerText.split('\n').slice(0,40).join('\n')));
 const afterCompare=await p.evaluate(()=>document.documentElement.lang+' / '+document.querySelector('#m1>a').getAttribute('role'));
 console.log('對照後頁面仍是修復狀態：',afterCompare);
 assert.strictEqual(afterCompare,'zh-Hant / button');
 assert.strictEqual(p.__errs.length,0);
 console.log('錯誤：',p.__errs);

 // ── 沒有 main 的頁面
 p=await load(b,'cs','https://www.cs.nccu.edu.tw/web/index/index.jsp');
 await sh(p,(r)=>r.querySelector('[data-preset=screenreader]').click()); await p.waitForTimeout(400);
 await sh(p,(r)=>r.querySelector('.launcher').click()); await sh(p,(r)=>r.querySelector('[data-sim-open]').click());
 await p.keyboard.press('m'); console.log('\n[cs 沒有 main] 按 m →',await cap(p),'｜錯誤：',p.__errs);
 assert.strictEqual(p.__errs.length,0);
 await b.close()})();
