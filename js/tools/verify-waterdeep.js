/* 临时验证：深水城世界书重写完整性 */
global.window = global;
global.OD = {};
global.localStorage = (() => { const m = {}; return {
  getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }
}; })();
require('../combat-core.js');
require('../data.js');
require('../items-official.js');
require('../scrolls.js');
require('../spells.js');
require('../monsters.js');
try { require('../monsters-wdh-2014.js'); } catch (e) {}
require('../store.js');
const OD = global.OD;

const wb = OD.DEMO_WORLDBOOKS.find(w => w.id === 'waterdeep');
const script = OD.DEMO_SCRIPTS.find(s => s.worldbook === 'waterdeep');
let err = 0;
const ok = (c, m) => { if (!c) { err++; console.error('  ✗ ' + m); } else console.log('  ✓ ' + m); };

console.log('== 世界书词条 ==');
ok(wb.entries.length === 30, '词条总数 30（实际 ' + wb.entries.length + '）');
const ids = wb.entries.map(e => e.id);
ok(new Set(ids).size === ids.length, '词条 id 无内部重复');
const scriptIds = (script.llm && script.llm.entries || []).map(e => e.id);
ok(!ids.some(id => scriptIds.includes(id)), '世界书 id 与剧本 entries 无冲突（scriptEntries 不去重）');

console.log('== 分类统计 ==');
const byType = {};
wb.entries.forEach(e => byType[e.type] = (byType[e.type] || 0) + 1);
console.log('  type 分布：' + JSON.stringify(byType));
const prio = {};
wb.entries.forEach(e => prio[e.priority] = (prio[e.priority] || 0) + 1);
console.log('  priority 分布：' + JSON.stringify(prio));

console.log('== 怪物池 ==');
ok(Array.isArray(wb.monsterPool) && wb.monsterPool.length === 9, 'monsterPool 9 只（实际 ' + (wb.monsterPool || []).length + '）');
wb.monsterPool.forEach(id => ok(!!OD.findMonster(id), '池内 ' + id + ' → ' + (OD.findMonster(id) || {}).name + '（CR ' + (OD.findMonster(id) || {}).cr + '）'));

console.log('== 区域解锁链 ==');
const allIds = new Set(OD.scriptEntries(script, wb).map(e => e.id));   // 合并层（剧本+世界书）
const regions = wb.entries.filter(e => e.type === 'region');
regions.forEach(r => {
  if (r.region) {
    ok(r.region.from === '' || allIds.has(r.region.from), r.id + ' from 引用有效（' + (r.region.from || '起始') + '）');
    if (r.region.unlockRef) ok(allIds.has(r.region.unlockRef) || r.region.unlockRef.startsWith('enc-'),
      r.id + ' unlockRef 引用有效（' + r.region.unlockRef + '）');
  }
});

console.log('== NPC 提取（剧本+世界书全量） ==');
const npcs = OD.extractScriptNpcs(script, wb);
ok(npcs.length >= 12, '提取 NPC ≥ 12（实际 ' + npcs.length + '）：' + npcs.map(n => n.name).join('、'));
npcs.forEach(n => {
  const at = n.attributes || {};
  ok(at.str != null && at.dex != null && at.con != null && at.int != null && at.wis != null && at.cha != null,
    n.id + ' 六属性完整（str=' + at.str + ' dex=' + at.dex + ' con=' + at.con + '）');
  ok(n.level >= 1 && n.xp != null, n.id + ' level/xp 就绪（Lv' + n.level + ' xp' + n.xp + '）');
});

console.log('== 遭遇词条 ==');
const mons = OD.extractScriptMonsters(script, wb);
ok(mons.length >= 3, '怪物词条遭遇 ≥ 3（实际 ' + mons.length + '）：' + mons.map(m => m.type + '×' + m.count).join('、'));
mons.forEach(m => ok(!!OD.findMonster(m.type), '遭遇类型可解析：' + m.type));

console.log('== 任务物品 ==');
const items = OD.extractScriptQuestItems(script, wb);
ok(items.length >= 4, '任务物品 ≥ 4（实际 ' + items.length + '）：' + items.map(i => i.id).join('、'));

console.log(err ? '\n❌ ' + err + ' 处问题' : '\n✅ 全部通过');
process.exit(err ? 1 : 0);
