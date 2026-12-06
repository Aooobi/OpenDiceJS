/* ==== verify-settings.js · W4-07 设置页真 DOM 守卫 ====
   node js/tools/verify-settings.js
   真浏览器打开设置页：8 组/基础控件/主题卡/危险区/三档无溢出。
   ============================================================== */
'use strict';
const path = require('path');
const { open } = require('./lib/browser.js');
(async () => {
  const url = 'file:///' + path.resolve(__dirname, '..', '..', 'index.html').replace(/\\/g, '/');
  const b = await open(url, { width: 1400, height: 950, settle: 1000 });
  let pass = 0, fail = 0;
  const ok = (c, msg) => { if (c) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.error('  ✗ ' + msg); } };
  try {
    await b.evaluate("OD.router.show('settings'); OD.panelSettings.show()");
    await new Promise(r => setTimeout(r, 500));
    const d = await b.evaluate("JSON.stringify({nav:document.querySelectorAll('#setNav .navitem').length,groups:document.querySelectorAll('#setScroll .v6-card').length,themes:document.querySelectorAll('[data-theme-id]').length,danger:!!document.querySelector('.set-danger-zone'),vol:!!document.getElementById('setVolume'),music:!!document.getElementById('setMusicVolume'),sfx:!!document.getElementById('setSfxVolume'),save:!!document.getElementById('btnSetSave'),back:!!document.getElementById('btnSetBack')})");
    const j = JSON.parse(d);
    ok(j.nav === 9, '★ 9 组导航（实际 ' + j.nav + '）');
    ok(j.groups === 9, '★ 9 组卡片（实际 ' + j.groups + '）');
    ok(j.themes >= 10, '★ ≥10 套主题（实际 ' + j.themes + '）');
    ok(j.danger, '★ 危险区存在');
    ok(j.vol && j.music && j.sfx, '★ 三轨音量控件存在');
    ok(j.save, '★ 保存并返回按钮存在');
    await b.evaluate("document.querySelector('[data-g=\\\"display\\\"]').click()");
    await b.evaluate("document.querySelector('[data-g=\\\"data\\\"]').click()");
    await new Promise(r => setTimeout(r, 300));
    ok((await b.evaluate("document.querySelectorAll('#setScroll .v6-card').length")) === 9, '…切组不丢卡片');
    for (const [w, h] of [[1400, 950], [1024, 768], [800, 700]]) {
      await b.setViewport(w, h);
      const sw = await b.evaluate("document.documentElement.scrollWidth");
      ok(sw <= w + 1, w + '×' + h + ' 无横向溢出（' + sw + '）');
    }
  } finally { await b.close(); }
  if (fail) { console.error('settings 守卫：' + pass + ' 过 / ' + fail + ' 失败'); process.exit(1); }
  console.log('✅ 设置页守卫：' + pass + ' 过 / 0 失败');
})();
