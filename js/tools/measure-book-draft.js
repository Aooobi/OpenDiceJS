/* ==== measure-book-draft.js · 冒险书配比候选表 token 量尺（只读） · 2026-10-18 ====
   对比：旧口径（90 怪 + 每组 15 物） vs 新口径（contentSearch + 字符预算）。
   用法：node js/tools/measure-book-draft.js [等级]
   ================================================================== */
'use strict';
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
global.window = global; global.OD = {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
for (const f of ['combat-core.js', 'data.js', 'items-official.js', 'scrolls.js', 'spells.js', 'monsters.js']) require(path.join(ROOT, 'js', f));
require(path.join(ROOT, 'js', 'content-search.js'));
require(path.join(ROOT, 'js', 'llm.js'));
const OD = global.OD;
const lv = parseInt(process.argv[2], 10) || 1;
const B = OD.LEVEL_BANDS;
const crMin = B.crMin(lv), crMax = B.crMax(lv);
const wb = (OD.DEMO_WORLDBOOKS || []).find(w => w.id === 'waterdeep') || (OD.WORLDBOOKS || [])[0] || { entries: [] };
const script = (OD.DEMO_SCRIPTS || []).find(s => s.worldbook === wb.id) || (OD.SCRIPTS || [])[0] || {};
const seed = OD.contentSearch.seedOf(wb, script);
const fs = require('fs');
let sourceText = '';
try {
  const dir = path.join(ROOT, 'dnd参考文件', '冒险模组', '深水城：龙金劫');
  sourceText = fs.readdirSync(dir).filter(f => /\.md$/.test(f)).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
} catch (e) { sourceText = ''; }
let wdNames = [];
try { wdNames = (JSON.parse(fs.readFileSync(path.join(ROOT, 'scratch', '_tmp-waterdeep-ch4.json'), 'utf8')).monsters) || []; } catch (e) {}
const est = s => { let cn = 0, ascii = 0; for (const ch of String(s)) { (ch.charCodeAt(0) > 127) ? cn++ : ascii++; } return Math.ceil(cn + ascii * 0.25); };
const oldItems = (() => {
  const unlock = (B.rarityRank && B.rarityByLevel && B.rarityRank[B.rarityByLevel(lv)]) || 9;
  const maxScroll = B.maxScrollLevel ? B.maxScrollLevel(lv) : 9;
  const rarRank = x => ((B.rarityRank || {})[x.rarity] || 1);
  const groups = [
    ['消耗品·药剂', 15, x => x.category === 'gear' && (/药水|药剂/.test(x.name) || /^potion-/.test(x.id))],
    ['卷轴', 15, x => x.category === 'scroll'],
    ['武器', 15, x => x.category === 'weapon'],
    ['护甲·盾', 12, x => x.category === 'armor' || x.category === 'shield'],
    ['魔法饰品', 15, x => ['ring', 'neck', 'cloak', 'hands', 'feet', 'head', 'arms'].indexOf(x.category) >= 0],
    ['战利品·宝物', 12, x => x.category === 'loot'],
    ['常用装备', 15, x => x.category === 'gear']
  ];
  return groups.map(g => {
    const seen = new Set(), lines = [];
    (OD.ITEMS || []).forEach(x => {
      if (!g[2](x)) return;
      if (g[0] === '卷轴') { const sk = x.scroll && OD.SKILLS[x.scroll.skill]; if (!sk || sk.level > maxScroll) return; }
      else if (rarRank(x) > unlock) return;
      if (seen.has(x.name)) return; seen.add(x.name);
      lines.push(x.id + '|' + x.name + (x.cost ? '|' + x.cost : ''));
    });
    return lines.length ? '【' + g[0] + '】' + lines.slice(0, g[1]).join('；') : '';
  }).filter(Boolean);
})();
const oldMon = (OD.MONSTERS || [])
  .filter(m => { const c = OD.crValue(m.cr); return c >= Math.max(0, crMin - 1) && c <= crMax + 1; })
  .slice(0, 90)
  .map(m => m.id + '|' + m.name + '|CR' + m.cr + '|' + (m.tags || []).slice(0, 3).join('/'));
const oldTable = oldMon.join('；') + '\n' + oldItems.join('\n');
const C = OD.llm.draftCandidates(lv, { types: seed.types, env: seed.env, text: sourceText });
const newTable = C.monLines.join('；') + '\n' + C.itemLines.join('\n');
const oldTok = est(oldTable), newTok = est(newTable);
const pct = oldTok ? Math.round((1 - newTok / oldTok) * 100) : 0;
console.log('════ 冒险书配比候选表（Lv' + lv + ' · 书 ' + (wb.name || '?') + '）════');
console.log('主题 seed：type=' + JSON.stringify(seed.types) + ' env=' + JSON.stringify(seed.env));
console.log('旧口径：怪 ' + oldMon.length + ' 行 / 物品 ' + oldItems.length + ' 组 · 字符 ' + oldTable.length + ' · 估算 ' + oldTok + ' token');
console.log('新口径：怪 ' + C.monLines.length + ' 行 / 物品 ' + C.itemLines.length + ' 组 · 字符 ' + newTable.length + ' · 估算 ' + newTok + ' token');
console.log('候选表 token 降幅：' + pct + '%（目标 ≥40%）');
console.log('候选表 ≤1.5K token：' + (newTok <= 1500 ? '✅' : '❌'));
const covered = wdNames.filter(n => C.monLines.some(l => l.indexOf('|' + n + '|') >= 0 || l.indexOf('|' + n + '|') >= 0));
console.log('深水城模组点名怪覆盖率：' + covered.length + '/' + wdNames.length + '（新候选表）');
console.log('\n新候选表前 6 行：');
console.log(C.monLines.slice(0, 6).join('\n'));
