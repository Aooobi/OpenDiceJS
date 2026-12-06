/* ==== verify-crawler-coverage.js · 2014 爬虫入库覆盖守卫（试点：深水城） · 2026-10-18 ====
   跑法：node js/tools/verify-crawler-coverage.js [--all]
   现在只做试点：① 模组 63 只怪全部可解析 ② data-waterdeep 的 dropped 为空
   ③ 每场遭遇的敌人都能解析 ④ 遭遇怪 CR 不出现"Lv1 塞 CR13"级别的离谱值。
   ============================================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
global.window = global; global.OD = {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
for (const f of ['combat-core.js', 'data.js', 'items-official.js', 'scrolls.js', 'spells.js', 'monsters.js']) require(path.join(ROOT, 'js', f));
try { require(path.join(ROOT, 'js', 'monsters-wdh-2014.js')); } catch (e) { console.error('❌ 补充包没加载：' + (e && e.message)); process.exit(1); }
require(path.join(ROOT, 'js', 'data-waterdeep.js'));
const OD = global.OD;
let passed = 0, failed = 0;
const ok = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { failed++; console.log('  ✗ ' + m); } };

const wd = JSON.parse(fs.readFileSync(path.join(ROOT, 'scratch', '_tmp-waterdeep-ch4.json'), 'utf8'));
const names = wd.monsters || [];
console.log('== 模组点名怪（' + names.length + '）==');
const missing = names.filter(n => !OD.resolveMonsterRef(n));
ok(missing.length === 0, '63 只怪全部可解析（缺 ' + missing.join('、') + '）');
const wrong = ['凝视者眼魔', '卓尔火枪手'].map(n => ({ n: n, m: OD.resolveMonsterRef(n) })).filter(x => !x.m || (x.n === '凝视者眼魔' && OD.crValue(x.m.cr) > 1) || (x.n === '卓尔火枪手' && OD.crValue(x.m.cr) < 3));
ok(wrong.length === 0, '★ 凝视者眼魔/卓尔火枪手不再被错配成 CR13 眼魔/CR1/4 卓尔（实际 ' + wrong.map(x => x.n + '→' + (x.m && x.m.name) + '/CR' + (x.m && x.m.cr)).join('、') + '）');
ok(!!OD.findMonster('gazer') && !!OD.findMonster('drow-gunslinger'), '补充包已注册（gazer / drow-gunslinger）');

console.log('== 遭遇（' + (OD.WATERDEEP_CH4.chapters || []).reduce((a, c) => a + (c.encounters || []).length, 0) + '）==');
let encs = 0, dropped = 0, unres = 0, wild = 0;
/* 模组 Boss 本来就高于章节常规等级带（老大战 + 雾岸机械龙龟）——只允许这两场，别把普通遭遇放进来。 */
const BOSS = new Set(['grumshar-nihiloor', 'mistshore-autumn']);
(OD.WATERDEEP_CH4.chapters || []).forEach(ch => {
  const lr = ch.levelRange || [1, 1];
  const crLo = OD.LEVEL_BANDS.crMin(lr[0]), crHi = OD.LEVEL_BANDS.crMax(lr[1]);
  (ch.encounters || []).forEach(e => {
    encs++;
    if ((e.dropped || []).length) { dropped++; console.log('    dropped: ' + e.id + ' → ' + e.dropped.join('、')); }
    (e.enemies || []).forEach(en => {
      const m = OD.resolveMonsterRef(en.type);
      if (!m) { unres++; console.log('    未解析: ' + e.id + ' / ' + en.type); return; }
      const cr = OD.crValue(m.cr);
      if (!BOSS.has(e.id) && (cr > crHi + 4 || cr < crLo - 2)) { wild++; console.log('    CR 离谱: ' + e.id + ' / ' + m.name + ' CR' + m.cr + '（章 Lv' + lr[0] + '-' + lr[1] + '）'); }
    });
  });
});
ok(dropped === 0, '所有遭遇 dropped 为空（实际 ' + dropped + ' 场）');
ok(unres === 0, '所有遭遇敌人都能解析（实际 ' + unres + ' 个未解析）');
ok(wild === 0, '没有"章等级带外 4 档以上"的离谱 CR（实际 ' + wild + ' 条）');
console.log('\n=== 断言 ' + passed + ' 过，失败 ' + failed + ' ===');
process.exit(failed ? 1 : 0);
