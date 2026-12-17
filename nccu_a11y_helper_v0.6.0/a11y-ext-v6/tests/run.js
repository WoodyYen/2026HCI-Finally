const { chromium } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ext = path.join(__dirname, '..');
const scripts = ['profiles.js','namer.js','ai-core.js','ai-pass.js','reader.js','guide.js','compare.js','content.js'].map(f=>fs.readFileSync(path.join(ext, f),'utf8'));
const axeSrc = fs.readFileSync(path.join(__dirname, 'node_modules/axe-core/axe.min.js'),'utf8');
const stub = `window.__A11Y_DEBUG=1;window.chrome={storage:{local:{_d:{},get(k,cb){cb(this._d)},set(o){Object.assign(this._d,o)}}},runtime:{onMessage:{addListener(f){}}}};`;
const SITES = [
  ['dhl','https://dhl.lib.nccu.edu.tw/p/404-1001-699.php?Lang=zh-tw'],
  ['cs','https://www.cs.nccu.edu.tw/web/index/index.jsp'],
  ['mis','https://mis2.nccu.edu.tw/']
];
const axeRun = (p)=>p.evaluate(async()=>{
  const r = await axe.run({exclude:[['#a11y-helper-host']]},{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']}});
  const o={}; r.violations.forEach(v=>o[v.id]=v.nodes.length); return o;
});
const shadow = (p,fn,arg)=>p.evaluate(([f,a])=>{const r=document.getElementById('a11y-helper-host').shadowRoot;return new Function('r','a','return ('+f+')(r,a)')(r,a)},[fn.toString(),arg]);
const strip = h => h.replace(/<style id="a11y-helper-style">[\s\S]*?<\/style>/,'').replace(/<div id="a11y-helper-host"><\/div>/,'');

(async()=>{
 const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
 const summaryAll = {};
 for (const [name,url] of SITES){
  const ctx = await b.newContext({viewport:{width:1100,height:760},locale:'zh-TW'});
  const p = await ctx.newPage(); const errs=[];
  p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(['error','warning'].includes(m.type()))errs.push(m.text())});
  const u = new URL(url);
  await p.route(u.origin+'/**',r=>r.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(__dirname, name+'.html'),'utf8')}));
  await p.goto(url);
  await p.evaluate(stub);
  for (const s of scripts) await p.addScriptTag({content:s});
  await p.addScriptTag({content:axeSrc});
  await p.waitForTimeout(300);
  const htmlBefore = strip(await p.evaluate(()=>document.documentElement.outerHTML));
  const before = await axeRun(p);
  await shadow(p,(r)=>r.querySelector('[data-preset=screenreader]').click());
  await p.waitForTimeout(800);
  const after = await axeRun(p);
  await shadow(p,(r)=>r.querySelector('.launcher').click());
  const fixes = await shadow(p,(r)=>r.querySelector('#fixList').innerText);
  await shadow(p,(r)=>r.querySelector('.launcher').click());
  console.log(`\n================ ${name}  (${url})`);
  console.log('axe 違規數  修復前 →  修復後');
  const ids = [...new Set([...Object.keys(before),...Object.keys(after)])].sort();
  let tb=0,ta=0; ids.forEach(i=>{tb+=before[i]||0;ta+=after[i]||0;console.log(`  ${i.padEnd(34)} ${String(before[i]||0).padStart(3)} → ${String(after[i]||0).padStart(3)}`)});
  console.log(`  ${'合計節點'.padEnd(32)} ${String(tb).padStart(3)} → ${String(ta).padStart(3)}`);
  assert.ok(ta <= tb, `${name}: axe violations increased (${tb} -> ${ta})`);
  summaryAll[name]={before:tb,after:ta};
  console.log('--- 修復明細\n'+fixes);
  await shadow(p,(r)=>r.querySelector('[data-scan]').click());
  console.log('--- 掃描（仍需處理）\n'+await shadow(p,(r)=>r.querySelector('#report').innerText));
  // 還原測試（DOM 與完整重設）
  await shadow(p,(r)=>r.querySelector('.launcher').click());
  await shadow(p,(r)=>r.querySelector('[data-undo]').click());
  await p.waitForTimeout(300);
  const htmlAfterUndo = strip(await p.evaluate(()=>document.documentElement.outerHTML)).replace(/ class="[^"]*a11y-[^"]*"/,'').replace(/<html[^>]*class=""/,'<html');
  const norm = s=>s.replace(/<html[^>]*>/,'<html>').replace(/\s+/g,' ');
  const sameDom = norm(htmlBefore)===norm(htmlAfterUndo);
  console.log('還原後 DOM 與原始相同？', sameDom);
  assert.ok(sameDom, `${name}: DOM mismatch after undo`);
  await shadow(p,(r)=>r.querySelector('[data-preset=elder]').click());
  await p.waitForTimeout(200);
  await shadow(p,(r)=>r.querySelector('[data-preset=reset]').click());
  await p.waitForTimeout(200);
  const a11yClassesLeft = await p.evaluate(()=>[...document.documentElement.classList].filter(c=>c.startsWith('a11y-')));
  assert.strictEqual(a11yClassesLeft.length, 0, `${name}: reset did not clear a11y classes: ${a11yClassesLeft}`);
  const realErrs = errs.filter(e=>!/Failed to load resource|powerPreference option is currently ignored/.test(e));
  console.log('錯誤/警告：', realErrs);
  assert.strictEqual(realErrs.length, 0, `${name}: unexpected errors: ${realErrs}`);
  await ctx.close();
 }
 console.log('\n總覽',JSON.stringify(summaryAll));
 await b.close();
})();
