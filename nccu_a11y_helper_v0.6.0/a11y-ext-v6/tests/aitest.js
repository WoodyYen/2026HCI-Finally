const { chromium } = require('playwright'); const assert=require('assert'); const fs=require('fs'); const path=require('path');
const ext=path.join(__dirname,'..'); const files=['profiles.js','namer.js','ai-core.js','ai-pass.js','reader.js','guide.js','compare.js','content.js'];
const scripts=files.map(f=>fs.readFileSync(path.join(ext,f),'utf8'));
const chromeStub=`window.__A11Y_DEBUG=1;window.chrome={storage:{local:{_d:{},get(k,cb){cb(this._d)},set(o){Object.assign(this._d,o)}}},runtime:{onMessage:{addListener(f){}},sendMessage:async(m)=>{if(m&&m.type==='ai-capture'&&window.__mockShot)return {dataUrl:window.__mockShot};return {state:'no-api'};}}};`;
const mockLM=(avail)=>`
 window.__prompts=[];
 window.LanguageModel={
  availability: async(o)=>{ window.__availOpts=JSON.stringify(o); return ${JSON.stringify(avail)} },
  create: async(o)=>{ window.__createOpts=JSON.stringify(Object.keys(o||{})); const mk=()=>({
     clone: async()=>mk(), destroy(){},
     prompt: async(input,opts)=>{
       const hasImg = Array.isArray(input) && input.some(m=>Array.isArray(m.content)&&m.content.some(c=>c.type==='image'&&c.value));
       const text = Array.isArray(input) ? (input.find(m=>Array.isArray(m.content))?.content.find(c=>c.type==='text')?.value || '') : String(input||'');
       window.__prompts.push({text,hasImg,hasSchema:!!(opts&&opts.responseConstraint)});
       if(/badjson/.test(text)) return 'not json at all';
       if(/open-drawer/.test(text)) return JSON.stringify({function:'menu',confidence:'high'});
       if(/gx-heart/.test(text)) return JSON.stringify({function:'favorite',confidence:'medium'});
       if(/gx-rot/.test(text)) return JSON.stringify({function:'other',confidence:'low',label_en:'rotate icon'});
       if(/img-campus/.test(text)) return JSON.stringify({function:'other',confidence:'medium',label_en:'campus building'});
       if(/weak-high/.test(text)) return JSON.stringify({function:'close',confidence:'high'});
       return JSON.stringify({function:'other',confidence:'low',label_en:'unknown'}); } }); return mk(); } };`;
const sh=(p,fn,a)=>p.evaluate(([f,x])=>{const r=document.getElementById('a11y-helper-host').shadowRoot;return new Function('r','a','return ('+f+')(r,a)')(r,x)},[fn.toString(),a]);
async function load(b,avail){const c=await b.newContext({locale:'zh-TW'});const p=await c.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.route('https://example.test/**',r=>r.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(__dirname,'ai.html'),'utf8')}));
 await p.goto('https://example.test/page');await p.evaluate(chromeStub);if(avail)await p.evaluate(mockLM(avail)); else await p.evaluate(()=>{try{delete window.LanguageModel}catch(e){}; window.LanguageModel=undefined;});
 for(const s of scripts)await p.addScriptTag({content:s});p.__errs=errs;return p}
const names=(p)=>p.evaluate(()=>['b1','b2','b3','b4','b5','b6','ok'].map(id=>id+'='+(document.getElementById(id).getAttribute('aria-label')||'(無)')).join('  '));
(async()=>{const b=await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
 console.log('═══ 情境 A：模型可用（模擬）');
 let p=await load(b,'available');
 await sh(p,(r)=>{r.querySelector('[data-key=ai]').click()}); await p.waitForTimeout(2500);
 console.log('名稱：',await names(p));
 assert.strictEqual(await p.evaluate(()=>document.getElementById('b1').getAttribute('aria-label')),'選單');
 assert.strictEqual(await p.evaluate(()=>document.getElementById('b2').getAttribute('aria-label')),'可能是：加入收藏');
 assert.strictEqual(await p.evaluate(()=>document.getElementById('b6').getAttribute('aria-label')),'可能是：加入收藏');
 assert.strictEqual(await p.evaluate(()=>document.getElementById('b3').getAttribute('aria-label')),null);
 assert.strictEqual(await p.evaluate(()=>document.getElementById('b5').getAttribute('aria-label')),'可能是：關閉');
 assert.strictEqual(await p.evaluate(()=>document.getElementById('ok').getAttribute('aria-label')),null);
 assert.strictEqual(await p.evaluate(()=>document.getElementById('campus').getAttribute('alt')),'可能是：campus building');
 console.log('狀態列：',await p.evaluate(()=>window.__a11yAI.statusLine()));
 console.log('availability() 選項：',await p.evaluate(()=>window.__availOpts));
 console.log('詢問次數(prompt)：',await p.evaluate(()=>window.__prompts.length),'；全部帶 responseConstraint：',await p.evaluate(()=>window.__prompts.every(x=>x.hasSchema)));
 assert.strictEqual(await p.evaluate(()=>window.__prompts.every(x=>x.hasSchema)),true);
 console.log('送給模型的 prompt 範例（b1）:\n'+await p.evaluate(()=>window.__prompts.find(x=>/open-drawer/.test(x.text)).text.slice(0,900)));
 console.log('\nAI 提示（低信心，英文）：',await p.evaluate(()=>[...window.__a11yAI.hints.values()]));
 // 關閉 AI → AI 補的名稱應被移除
 await sh(p,(r)=>{r.querySelector('[data-key=ai]').click()}); await p.waitForTimeout(300);
 console.log('關閉 AI 後：',await names(p));
 assert.strictEqual(await p.evaluate(()=>document.getElementById('b1').getAttribute('aria-label')),null);
 // 再開 → 快取命中，不再詢問
 const before=await p.evaluate(()=>window.__prompts.length);
 await sh(p,(r)=>{r.querySelector('[data-key=ai]').click()}); await p.waitForTimeout(2000);
 const delta=(await p.evaluate(()=>window.__prompts.length))-before;
 console.log('再次開啟：新增詢問',delta,'次（0 代表快取命中）；',await names(p));
 assert.strictEqual(delta,0);
 assert.strictEqual(p.__errs.length,0);
 console.log('錯誤：',p.__errs);
 console.log('\n═══ 情境 B：沒有 LanguageModel（不支援的瀏覽器）');
 p=await load(b,null);
 await sh(p,(r)=>{r.querySelector('[data-key=ai]').click()}); await p.waitForTimeout(1500);
 console.log('名稱：',await names(p));
 console.log('狀態列：',await p.evaluate(()=>window.__a11yAI.statusLine()));
 assert.strictEqual(p.__errs.length,0);
 console.log('錯誤：',p.__errs);
 console.log('\n═══ 情境 C：模型尚未下載');
 p=await load(b,'downloadable');
 await sh(p,(r)=>{r.querySelector('[data-key=ai]').click()}); await p.waitForTimeout(1500);
 console.log('狀態列：',await p.evaluate(()=>window.__a11yAI.statusLine()),'；詢問次數',await p.evaluate(()=>window.__prompts.length));
 assert.strictEqual(await p.evaluate(()=>window.__prompts.length),0);
 console.log('\n═══ 情境 D：多模態截圖裁切（模擬 captureVisibleTab）');
 p=await load(b,'available');
 await p.evaluate(()=>{const c=document.createElement('canvas');c.width=1200;c.height=800;c.getContext('2d').fillRect(0,0,1200,800);window.__mockShot=c.toDataURL('image/png');});
 await sh(p,(r)=>{r.querySelector('[data-key=ai]').click()}); await p.waitForTimeout(2500);
 const imgUsed=await p.evaluate(()=>window.__prompts.some(x=>x.hasImg));
 console.log('是否夾帶截圖輸入：',imgUsed,'；狀態列：',await p.evaluate(()=>window.__a11yAI.statusLine()));
 assert.strictEqual(imgUsed,true);
 assert.strictEqual(p.__errs.length,0);
 await b.close()})();
