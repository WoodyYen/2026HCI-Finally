// 報讀對照模式（compare.js）測試：原生網頁 ⇄ 插件修復後 即時切換、對照對話框、焦點與還原
// 執行：node comparetest.js   （若無 Playwright 內建 Chromium，可用 PW_CHANNEL=chrome node comparetest.js）
const { chromium } = require('playwright'); const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ext = path.join(__dirname, '..');
const files = ['profiles.js', 'namer.js', 'ai-core.js', 'ai-pass.js', 'reader.js', 'guide.js', 'compare.js', 'content.js'];
const scripts = files.map((f) => fs.readFileSync(path.join(ext, f), 'utf8'));
const stub = `window.__A11Y_DEBUG=1;window.__utt=[];
 window.SpeechSynthesisUtterance=function(t){this.text=t;this.rate=1;this.lang='';};
 Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{speaking:false,cancel(){},speak(u){window.__utt.push(u.text);setTimeout(()=>u.onend&&u.onend(),5)},getVoices(){return []},addEventListener(){}}});
 window.chrome={storage:{local:{_d:{},get(k,cb){cb(this._d)},set(o){Object.assign(this._d,o)}}},runtime:{onMessage:{addListener(f){}},sendMessage:async()=>({state:'no-api'})}};`;
const sh = (p, fn, a) => p.evaluate(([f, x]) => { const r = document.getElementById('a11y-helper-host').shadowRoot; return new Function('r', 'a', 'return (' + f + ')(r,a)')(r, x); }, [fn.toString(), a]);
const live = (p) => p.waitForTimeout(120).then(() => p.evaluate(() => window.__a11yCompare._debug().live));
const view = (p) => p.evaluate(() => window.__a11yCompare._debug().view);
const pageHTML = (p) => p.evaluate(() => document.body.innerHTML);
const wait = (p) => p.waitForTimeout(350);   // 切換有 300ms 防連按

(async () => {
  const b = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const c = await b.newContext({ locale: 'zh-TW', viewport: { width: 1100, height: 800 } });
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.route('https://dhl.lib.nccu.edu.tw/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(__dirname, 'dhl.html'), 'utf8') }));
  await p.goto('https://dhl.lib.nccu.edu.tw/p/x.php'); await p.evaluate(stub);
  for (const s of scripts) await p.addScriptTag({ content: s });
  const original = await pageHTML(p);

  console.log('════ 1. 未啟用修復時，目前是原生網頁');
  assert.strictEqual(await view(p), 'native');

  console.log('\n════ 2. 焦點在「場地與設備」，按 Alt+Shift+N 切到插件修復後');
  await p.focus('#m1>a');
  await p.keyboard.press('Alt+Shift+KeyN');
  let msg = await live(p); console.log('播報：', msg);
  assert.strictEqual(await view(p), 'plugin');
  assert.match(msg, /已切換為插件修復後/);
  assert.match(msg, /原生網頁唸作「連結，場地與設備」；插件修復後唸作「按鈕，場地與設備，有子選單，已收合」/);
  assert.strictEqual(await p.evaluate(() => document.querySelector('#m1>a').getAttribute('role')), 'button');
  assert.strictEqual(await p.evaluate(() => document.activeElement.matches('#m1>a')), true, '焦點應留在原元素');
  console.log('角落狀態標示：', await sh(p, (r) => r.querySelector('.cmp-badge').textContent), '（aria-hidden，不干擾報讀）');

  console.log('\n════ 3. 再按一次切回原生網頁');
  await wait(p); await p.keyboard.press('Alt+Shift+KeyN');
  msg = await live(p); console.log('播報：', msg);
  assert.strictEqual(await view(p), 'native');
  assert.strictEqual(await p.evaluate(() => document.querySelector('#m1>a').getAttribute('role')), null);
  assert.strictEqual(await pageHTML(p), original, '切回原生網頁後 DOM 應與原始網頁完全一致');

  console.log('\n════ 4. 沒有名稱的按鈕：兩個版本的唸法');
  await p.focus('#lb-close'); await wait(p); await p.keyboard.press('Alt+Shift+KeyN');
  console.log('播報：', await live(p));
  await wait(p); await p.keyboard.press('Alt+Shift+KeyN');

  console.log('\n════ 5. Alt+Shift+C 開啟對照對話框');
  await p.focus('#m1>a'); await p.keyboard.press('Alt+Shift+KeyC'); await p.waitForTimeout(100);
  const dlg = await sh(p, (r) => {
    const d = r.querySelector('.cmp-dlg');
    return { hidden: d.hidden, role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), focus: r.activeElement && r.activeElement.textContent,
      heads: [...d.querySelectorAll('h2,h3,h4')].map((h) => h.tagName + ' ' + h.textContent), lead: r.getElementById('cmpLead').textContent,
      sum: [...r.querySelectorAll('#cmpSum li')].map((l) => l.textContent), cost: [...r.querySelectorAll('#cmpCost li')].map((l) => l.textContent),
      diff: [...r.querySelectorAll('#cmpDiff li')].map((l) => l.textContent).slice(0, 8), go: r.querySelectorAll('#cmpDiff button.go').length };
  });
  console.log(JSON.stringify(dlg, null, 1));
  assert.strictEqual(dlg.hidden, false); assert.strictEqual(dlg.role, 'dialog'); assert.strictEqual(dlg.modal, 'true');
  assert.match(dlg.focus, /切換為插件修復後/);
  assert.ok(dlg.go > 0, '逐項差異應有「前往」按鈕');
  assert.ok(dlg.cost.some((t) => /Tab/.test(t)), '應有 Tab 次數的任務成本');
  assert.strictEqual(await pageHTML(p), original, '產生報告後頁面仍是原生狀態');

  console.log('\n════ 6. 對話框鍵盤：Shift+Tab 從第一個按鈕繞到最後、Esc 關閉並把焦點還給網頁');
  await p.keyboard.press('Shift+Tab');
  const lastFocus = await sh(p, (r) => r.activeElement.textContent || r.activeElement.getAttribute('aria-label'));
  console.log('Shift+Tab 後焦點：', lastFocus);
  assert.ok(await sh(p, (r) => r.querySelector('.cmp-dlg').contains(r.activeElement)), '焦點應困在對話框內');
  await p.keyboard.press('Escape');
  assert.strictEqual(await sh(p, (r) => r.querySelector('.cmp-dlg').hidden), true);
  assert.strictEqual(await p.evaluate(() => document.activeElement.matches('#m1>a')), true, 'Esc 後焦點應回到原元素');

  // 右上角關閉按鈕（.cmp-x）可關閉對話框
  await p.keyboard.press('Alt+Shift+KeyC'); await p.waitForTimeout(100);
  assert.strictEqual(await sh(p, (r) => !r.querySelector('.cmp-dlg').hidden && !!r.querySelector('.cmp-dlg .cmp-x')), true);
  await sh(p, (r) => r.querySelector('.cmp-dlg .cmp-x').click());
  assert.strictEqual(await sh(p, (r) => r.querySelector('.cmp-dlg').hidden), true);

  console.log('\n════ 7. 「前往」按鈕把焦點移到元素（標題暫時可聚焦，離開後移除 tabindex）');
  await p.keyboard.press('Alt+Shift+KeyC'); await p.waitForTimeout(100);
  await sh(p, (r) => r.querySelector('#cmpDiff button.go').click());
  console.log('前往後焦點：', await p.evaluate(() => document.activeElement.outerHTML.slice(0, 90)));
  assert.strictEqual(await sh(p, (r) => r.querySelector('.cmp-dlg').hidden), true);

  console.log('\n════ 8. 改任何設定就結束對照（不會殘留暫時切換）');
  await p.focus('#m1>a'); await wait(p); await p.keyboard.press('Alt+Shift+KeyN');
  assert.strictEqual(await view(p), 'plugin');
  await p.evaluate(() => window.__A11Y_CORE.update({ text: 1 }));
  assert.strictEqual(await view(p), 'native');
  assert.strictEqual(await sh(p, (r) => r.querySelector('.cmp-badge').hidden), true);
  await p.evaluate(() => window.__A11Y_CORE.update({ text: 0 }));

  console.log('\n════ 9. 已啟用「螢幕閱讀器修復」時：切到原生再結束對照，修復應完整回來');
  await sh(p, (r) => r.querySelector('[data-preset=screenreader]').click()); await p.waitForTimeout(300);
  const fixed = await pageHTML(p);
  assert.strictEqual(await view(p), 'plugin');
  await p.focus('#m1>a'); await wait(p); await p.keyboard.press('Alt+Shift+KeyN');
  assert.strictEqual(await view(p), 'native');
  await p.evaluate(() => window.__a11yCompare.endCompare());
  console.log('結束對照播報：', await live(p));
  assert.strictEqual(await view(p), 'plugin');
  assert.strictEqual(await p.evaluate(() => document.querySelector('#m1>a').getAttribute('role')), 'button');
  assert.strictEqual((await pageHTML(p)).length, fixed.length, '結束對照後應回到修復狀態');

  console.log('\n════ 10. 內建語音（沒有報讀器的使用者）');
  await p.keyboard.press('Alt+Shift+KeyC'); await p.waitForTimeout(100);
  await sh(p, (r) => r.querySelector('.cmp-dlg input[type=checkbox]').click());
  await p.evaluate(() => { window.__utt.length = 0; });
  await wait(p); await p.keyboard.press('Alt+Shift+KeyN'); await p.waitForTimeout(150);
  console.log('內建語音唸出：', await p.evaluate(() => window.__utt.join(' / ')));
  assert.ok(await p.evaluate(() => window.__utt.length > 0));

  console.log('\n頁面錯誤：', errs);
  assert.strictEqual(errs.length, 0);
  console.log('\n全部通過 ✔');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
