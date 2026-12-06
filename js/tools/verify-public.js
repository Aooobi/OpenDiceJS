/* ==== verify-public.js · 公开树 file:// 验收（R2） · 2026-12-06 ====
   用法：node js/tools/verify-public.js [--target ../OpenDiceJS-public]
   检查：SRD 种族/职业/子职业/怪物/物品、演示书、图鉴可开、内容包状态不崩。
   不启动服务；file:// 直开，验证公开壳本身。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { open } = require('./lib/browser');

const ROOT = path.resolve(__dirname, '..', '..');
const argv = process.argv.slice(2);
function arg(n, d) { const f = '--' + n; const i = argv.indexOf(f); if (i >= 0 && argv[i + 1]) return argv[i + 1]; const e = argv.find(x => x.indexOf(f + '=') === 0); return e ? e.slice(f.length + 1) : d; }
const target = path.resolve(arg('target', path.join(ROOT, '..', 'OpenDiceJS-public')));
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.error('  ✗ ' + m); } }

const expr = [
  '(async function(){',
  '  await new Promise(function(r){setTimeout(r,600);});',
  '  var out={races:(OD.RACES||[]).length,classes:(OD.CLASSES||[]).length,',
  '    subclasses:Object.keys(OD.SUBCLASSES||{}).length,backgrounds:(OD.BACKGROUNDS||[]).length,',
  '    monsters:(OD.MONSTERS||[]).length,items:(OD.ITEMS||[]).length,',
  '    chunks:(OD.BESTIARY_CHUNKS||[]).length,phb:OD.PHB&&OD.PHB.docs&&OD.PHB.docs.length,',
  '    demos:(OD.SCRIPTS||[]).filter(function(s){return /^demo-/.test(s.id||"");}).length,',
  '    packs:OD.packs&&OD.packs.status?OD.packs.status():null,',
  '    dbRows:0, dbErr:""};',
  '  try { OD.router.show("database"); OD.panelDatabase.refresh(); await new Promise(function(r){setTimeout(r,400);}); out.dbRows=document.querySelectorAll("#dbSecOfficial .db-row").length; }',
  '  catch(e) { out.dbErr=String(e); }',
  '  return out;',
  '})()'
].join('\n');

(async () => {
  const index = path.join(target, 'index.html');
  ok(fs.existsSync(index), '公开 index.html 存在');
  ok(fs.existsSync(path.join(target, 'content-packs', 'srd-2014', 'engine', 'core.js')), 'SRD engine core.js 存在');
  ok(fs.existsSync(path.join(target, 'js', 'data.js')), 'data.js 骨架存在');
  const b = await open(pathToFileURL(index).href, { width: 1400, height: 900, settle: 4500 });
  try {
    const j = await b.evaluate(expr);
    console.log(JSON.stringify(j, null, 2));
    ok(j.races === 9, '9 个 SRD 种族');
    ok(j.classes === 12, '12 个 SRD 职业');
    ok(j.subclasses === 12, '12 个 SRD 子职业');
    ok(j.backgrounds >= 1, '至少 1 个 SRD 背景');
    ok(j.monsters >= 300 && j.monsters <= 350, 'SRD 怪物约 327（实际 ' + j.monsters + '）');
    ok(j.items >= 350, 'SRD 物品 >= 350（实际 ' + j.items + '）');
    ok(j.chunks >= 1, 'SRD 怪物正文块存在');
    ok(j.phb === 0, '公开壳不带 PHB 全文');
    ok(j.demos >= 1, '演示书数据存在');
    ok(j.dbRows > 0, '图鉴可以打开（' + j.dbRows + ' 行）');
    ok(!j.dbErr, '图鉴无异常');
  } finally { try { await b.close(); } catch (e) {} }
  console.log('\n' + pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
