/* ============================================================
   gen-scrolls.js · 法术卷轴全量生成（2026-08-25 用户：卷轴物品 = 可释放/可学习的法术载体）
   数据源：OD.SKILLS 中 spell/cantrip 类技能（战斗化法术全量）
   输出：js/scrolls.js（OD.SCROLLS + 合并进 OD.ITEMS——findItem 按 id 查数组）
   费用：环级 × 50 gp（戏法 25）；rarity 按环级
   手改追加区：生成逻辑内（重跑不丢）
   运行：node js/tools/gen-scrolls.js
   ============================================================ */
const path = require('path');
const B = path.resolve(__dirname, '..', '..', 'js') + path.sep;   // 2026-09-15：改相对定位（原硬编码绝对路径）
global.window = global; global.OD = {};
require(B + 'data.js');
const OD = global.OD;
const fs = require('fs');

const RARITY = { 0: '普通', 1: '非普通', 2: '非普通', 3: '稀有', 4: '稀有', 5: '非常稀有', 6: '非常稀有',
  7: '传说', 8: '传说', 9: '传说' };   // 2026-09-10：7-9 环（系结本源/支配怪物 等）卷轴稀有度
const scrolls = [];
Object.values(OD.SKILLS || {}).forEach(s => {
  if (!s || (s.category !== 'spell' && s.category !== 'cantrip')) return;
  const lv = s.level || 0;
  const cost = lv === 0 ? 25 : lv * 50;
  scrolls.push({
    id: 'scroll-' + s.id,
    name: '卷轴·' + s.name,
    cost: cost + ' gp',
    weight: '0.1 lb.',
    category: 'scroll',
    rarity: RARITY[lv] || '普通',
    scroll: { skill: s.id },
    desc: '法术卷轴：' + s.name + '（' + (lv === 0 ? '戏法' : lv + ' 环') + '）——战斗中可从背包释放（消耗 1 动作，不消耗法术位，任何人可用，使用后卷轴销毁）；法师职业（含兼职）可花费 ' + cost + ' gp 抄写入法术书（卷轴同样销毁）。' + (s.desc || '')
  });
});
/* 2026-09-29 gr175：**叙事法术卷轴**（敲击术/秘法锁/解除魔法/侦测魔法/鉴定术/死者交谈）——
   这些不是战斗技能（没有 OD.SKILLS 条目），上面按 SKILLS 的循环收不到它们；但 `OD.GATE_SPELLS`
   早就声明了它们该有的卷轴 id（`scroll-knock` 等）——门锁/尸体交谈的 `gateSpellUsable` 就是按
   背包里这个 id 判"有没有卷轴"（用户：「A+B 都做」）。
   ⚠ **不带 `scroll.skill`**：战斗侧所有消费点都用 `OD.SKILLS[x.scroll.skill]` 真值保护 ⇒ 叙事卷轴不会
     进战斗技能条，只在区域门锁 / 尸体卡片上被 `castNarrative` 消耗。 */
Object.values(OD.GATE_SPELLS || {}).forEach(sp => {
  if (!sp || !sp.id) return;
  const sid = sp.scroll || (`'scroll-' + sp.id`);
  if (scrolls.some(s => s.id === sid)) return;   // 已经是战斗技能（如解除魔法）→ 不重复
  const lv = sp.level || 1;
  const cost = lv * 50;
  scrolls.push({
    id: sid,
    name: '卷轴·' + sp.name,
    cost: cost + ' gp',
    weight: '0.1 lb.',
    category: 'scroll',
    rarity: RARITY[lv] || '普通',
    narrative: true,
    spell: sp.id,
    desc: '叙事法术卷轴：' + sp.name + '（' + lv + ' 环）——在区域门锁 / 尸体上施放（不查法术位、任何人可用，使用后卷轴销毁）。' + (sp.ritual ? '（可作仪式施放）' : '')
  });
});

scrolls.sort((a, b) => a.id.localeCompare(b.id));

// 手改追加区（生成逻辑内——重跑不丢；用户后续新增卷轴放这里）
// （暂无）

const lines = [
  '/* ============================================================',
  '   scrolls.js · 法术卷轴全量（2026-08-25 由 js/tools/gen-scrolls.js 生成，勿手改）',
  '   数据源：OD.SKILLS 战斗化法术（' + scrolls.length + ' 条）——卷轴 = 物品 + 绑定技能（scroll.skill）',
  '   释放：战斗内背包点卷轴（耗动作、不查法术位、任何职业、使用后销毁）；法师学习：花费 环级×50 gp 抄入法术书',
  '   ============================================================ */',
  'var OD = window.OD || {};',
  '',
  'OD.SCROLLS = {'
];
scrolls.forEach((s, i) => {
  lines.push('  ' + JSON.stringify(s.id) + ': ' + JSON.stringify(s) + (i < scrolls.length - 1 ? ',' : ''));   // 条目间逗号（曾漏 → JSON 语法错误）
});
lines.push('};', '');
lines.push('// 合并进物品库（findItem 按 id 查 ITEMS 数组）——卷轴具备普通物品全部特性（携带/交易/金币价值）');
lines.push('(function () {');
lines.push('  Object.values(OD.SCROLLS || {}).forEach(it => {');
lines.push('    if (!OD.ITEMS.some(x => x.id === it.id)) OD.ITEMS.push(it);');
lines.push('  });');
lines.push('})();', '');
fs.writeFileSync(B + 'scrolls.js', lines.join('\n'));
console.log('已生成 js/scrolls.js：', scrolls.length, '个卷轴');
