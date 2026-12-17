const { chromium } = require('playwright'); const assert=require('assert'); const fs=require('fs'); const path=require('path');
const ext=path.join(__dirname,'..'); const scripts=['profiles.js','namer.js','ai-core.js','ai-pass.js','reader.js','guide.js','compare.js','content.js'].map(f=>fs.readFileSync(path.join(ext,f),'utf8'));
const stub=`window.__A11Y_DEBUG=1;window.chrome={storage:{local:{_d:{},get(k,cb){cb(this._d)},set(o){Object.assign(this._d,o)}}},runtime:{onMessage:{addListener(f){}}}};`;
const sh=(p,fn,a)=>p.evaluate(([f,x])=>{const r=document.getElementById('a11y-helper-host').shadowRoot;return new Function('r','a','return ('+f+')(r,a)')(r,x)},[fn.toString(),a]);
async function load(b,name,url,vp){const c=await b.newContext({viewport:vp||{width:1100,height:760},locale:'zh-TW'});const p=await c.newPage();
 await p.route(new URL(url).origin+'/**',r=>r.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(__dirname,name+'.html'),'utf8')}));
 await p.goto(url);await p.evaluate(stub);for(const s of scripts)await p.addScriptTag({content:s});return p}
const rotor=async(p,kind)=>{await sh(p,(r,k)=>{r.querySelector('#rotorKind').value=k;r.querySelector('[data-rotor]').click()},kind);return sh(p,(r)=>[...r.querySelectorAll('#rotorList button')].map(b=>b.innerText.replace(/\n/g,' | ')))};
(async()=>{const b=await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
 // ---- 鍵盤：dhl 下拉選單
 let p=await load(b,'dhl','https://dhl.lib.nccu.edu.tw/p/x.php');
 await sh(p,(r)=>r.querySelector('[data-preset=screenreader]').click());await p.waitForTimeout(500);
 const st=()=>p.evaluate(()=>{const a=document.querySelector('#m1>a');return {role:a.getAttribute('role'),expanded:a.getAttribute('aria-expanded'),subVisible:getComputedStyle(a.nextElementSibling).display}});
 const s0=await st(); console.log('[鍵盤] 初始',JSON.stringify(s0));
 assert.strictEqual(s0.role,'button'); assert.strictEqual(s0.expanded,'false');
 await p.focus('#m1>a'); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
 const s1=await st(); console.log('[鍵盤] Enter 後',JSON.stringify(s1));
 assert.strictEqual(s1.expanded,'true');
 await p.keyboard.press('Space'); await p.waitForTimeout(200);
 const s2=await st(); console.log('[鍵盤] Space 後',JSON.stringify(s2));
 assert.strictEqual(s2.expanded,'false');
 // skip link：全新頁面第一個 Tab
 await p.close(); p=await load(b,'dhl','https://dhl.lib.nccu.edu.tw/p/x.php'); await sh(p,(r)=>r.querySelector('[data-preset=screenreader]').click()); await p.waitForTimeout(400); await p.keyboard.press('Tab');
 const tabTxt=await p.evaluate(()=>document.activeElement.textContent.trim());
 console.log('[鍵盤] 第一個 Tab 焦點：',tabTxt);
 assert.ok(/跳到主要內容|跳至主要內容/.test(tabTxt));
 await p.keyboard.press('Enter'); await p.waitForTimeout(100);
 const mainFocus=await p.evaluate(()=>({id:document.activeElement.id,role:document.activeElement.getAttribute('role')}));
 console.log('[鍵盤] Enter 後焦點：',mainFocus.id+' role='+mainFocus.role);
 assert.strictEqual(mainFocus.role,'main');
 // ---- 報讀預覽 前後
 for (const [name,url] of [['cs','https://www.cs.nccu.edu.tw/web/index/index.jsp'],['dhl','https://dhl.lib.nccu.edu.tw/p/x.php'],['mis','https://mis2.nccu.edu.tw/']]){
  p=await load(b,name,url); await sh(p,(r)=>r.querySelector('.launcher').click());
  const cnt=async()=>{const o={};for(const k of ['links','buttons','landmarks','headings','forms']){const l=await rotor(p,k);o[k]=l.filter(x=>x.includes('沒有名稱')).length}return o};
  const before=await cnt();
  await sh(p,(r)=>r.querySelector('[data-close]').click()); await sh(p,(r)=>r.querySelector('[data-preset=screenreader]').click()); await p.waitForTimeout(600);
  await sh(p,(r)=>r.querySelector('.launcher').click()); const after=await cnt();
  console.log(`\n[報讀預覽 ${name}]\n  修復前無名稱數`,JSON.stringify(before),'\n  修復後無名稱數',JSON.stringify(after));
  for (const k of Object.keys(before)) assert.ok(after[k] <= before[k], `${name} ${k}: unnamed increased`);
  // ---- 排版防破版檢查（各預設於 1100px 不可超出視窗寬度）
  for (const preset of ['elder','reading','motor']) {
    await sh(p,(r,pr)=>r.querySelector(`[data-preset=${pr}]`).click(), preset);
    await p.waitForTimeout(200);
    const sw=await p.evaluate(()=>document.documentElement.scrollWidth);
    assert.ok(sw <= 1100, `${name} preset ${preset} overflowed 1100px: scrollWidth=${sw}`);
  }
 }
 // ---- 流動排版 320px
 p=await load(b,'cs','https://www.cs.nccu.edu.tw/web/index/index.jsp',{width:320,height:700});
 await p.evaluate(()=>{const d=document.createElement('div');d.style.cssText='width:900px;background:#eee';d.innerHTML='<img src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'800\' height=\'50\'/%3E"><p style="width:700px">很長很長的段落文字。</p><table style="width:800px"><tr><td>a</td></tr></table>';document.body.appendChild(d)});
 const sw=()=>p.evaluate(()=>document.documentElement.scrollWidth);
 console.log('\n[320px] 原樣 scrollWidth =',await sw());
 await sh(p,(r)=>r.querySelector('[data-preset=elder]').click()); await p.waitForTimeout(400);
 const afterSw=await sw();
 console.log('[320px] 長者模式（含流動排版）scrollWidth =',afterSw,'（≤320 代表不需左右捲動）');
 assert.ok(afterSw <= 320, `320px reflow failed: scrollWidth=${afterSw}`);
 await b.close()})();
