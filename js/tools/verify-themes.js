/* ==== verify-themes.js · W2-14/15 主题 + 三档截图回归 · 2026-11-15 ====
   运行：node js/tools/verify-themes.js [--width 1600] [--no-shots]
   做什么：
     · 10 套主题 × 1600/1280/1024 三档：截图（默认 30 张）
     · 每档检查无横向溢出 / 主菜单无空页
     · 同一档里对比 #appHeader / #panel-main / #mainBtns 的几何，主题只能换皮不能改布局
   产物：scratch/_shots/themes/<宽>-<主题>.png + report.json
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { open, findBrowser, sleep } = require('./lib/browser');

const ROOT = path.resolve(__dirname, '..', '..');
const URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const OUT = path.join(ROOT, 'scratch', '_shots', 'themes');
const WIDTHS = [[1600, 1000], [1280, 800], [1024, 768]];
const argv = process.argv.slice(2);
const onlyW = argv.indexOf('--width') >= 0 ? Number(argv[argv.indexOf('--width') + 1]) : 0;
const noShots = argv.indexOf('--no-shots') >= 0;

if (!findBrowser()) { console.log('⚠ 没找到 Edge/Chrome —— 跳过主题截图回归'); process.exit(0); }

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg) { if (cond) pass++; else { fail++; failures.push(msg); console.error('  ✗ ' + msg); } }
function sameRect(a, b, tol) {
  if (!a || !b) return false;
  return ['x', 'y', 'w', 'h'].every(k => Math.abs(Number(a[k]) - Number(b[k])) <= tol);
}

(async () => {
  const b = await open(URL, { width: 1600, height: 1000, settle: 1400 });
  let themes = [];
  try {
    themes = await b.evaluate("JSON.stringify(OD.theme.list().map(function(t){return {id:t.id,name:t.name};}))");
    themes = JSON.parse(themes);
  } catch (e) { themes = []; }
  ok(themes.length === 10, '主题清单 = 10（实际 ' + themes.length + '）');
  const ids = themes.map(t => t.id);
  ['default', 'darkgold', 'ledger', 'forest', 'texture', 'gilded', 'glow', 'serif', 'wood', 'cobble'].forEach(id => ok(ids.indexOf(id) >= 0, '主题清单包含 ' + id));

  const report = { generatedAt: new Date().toISOString(), widths: [], themes: themes };
  for (const [w, h] of WIDTHS) {
    if (onlyW && onlyW !== w) continue;
    console.log('\n== ' + w + '×' + h + ' ==');
    await b.setViewport(w, h);
    await b.evaluate("OD.router.show('main')");
    await sleep(220);
    let base = null;
    const row = { width: w, height: h, themes: [] };
    for (const id of ids) {
      await b.evaluate("OD.theme.apply(" + JSON.stringify(id) + "); OD.router.show('main')");
      await sleep(140);
      const info = JSON.parse(await b.evaluate(`(function(){
        function r(sel){var e=document.querySelector(sel);if(!e)return null;var x=e.getBoundingClientRect();return {x:Math.round(x.x*100)/100,y:Math.round(x.y*100)/100,w:Math.round(x.width*100)/100,h:Math.round(x.height*100)/100};}
        return JSON.stringify({
          theme: document.documentElement.getAttribute('data-theme'),
          sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth, vw: innerWidth,
          panel: r('#panel-main'), header: r('#appHeader'), menu: r('#mainBtns'),
          menuCount: (document.querySelectorAll('#mainBtns .v6-cover-item').length || document.querySelectorAll('#mainBtns > *').length)
        });
      })()`));
      ok(info.theme === id, w + '·' + id + ' data-theme 生效');
      ok(info.sw <= w + 1, w + '·' + id + ' 无横向溢出（scrollWidth ' + info.sw + ' ≤ ' + (w + 1) + '）');
      ok(info.bw <= w + 1, w + '·' + id + ' body 无横向溢出（' + info.bw + '）');
      ok(info.panel && info.panel.w > 100 && info.panel.h > 100, w + '·' + id + ' 主菜单面板有尺寸');
      ok(info.menuCount >= 6, w + '·' + id + ' 主菜单入口 ≥ 6（实际 ' + info.menuCount + '）');
      if (!base) base = info;
      else {
        ok(sameRect(base.panel, info.panel, 2), w + '·' + id + ' 主面板几何与 default 一致（只换皮）');
        ok(sameRect(base.header, info.header, 2), w + '·' + id + ' 顶栏几何与 default 一致');
        ok(sameRect(base.menu, info.menu, 2), w + '·' + id + ' 主菜单几何与 default 一致');
      }
      if (!noShots) {
        const file = path.join(OUT, w + '-' + id + '.png');
        await b.screenshot(file);
        info.shot = path.relative(ROOT, file).split(String.fromCharCode(92)).join('/');
      }
      row.themes.push(info);
    }
    report.widths.push(row);
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('\n主题回归：' + pass + ' 通过, ' + fail + ' 失败' + (noShots ? '（未截图）' : '；截图目录 ' + path.relative(ROOT, OUT)));
  if (fail) console.log('失败摘要：' + failures.slice(0, 8).join('；'));
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch(async e => {
  console.error('主题回归异常：' + ((e && e.message) || e));
  process.exit(1);
});
