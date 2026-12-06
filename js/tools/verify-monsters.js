/* 怪物库修正验证(2026-08-25):遭遇表引用 + 关键 CR 抽查 */
const path = require('path');
const B = path.join(path.resolve(__dirname, '..', '..'), 'js') + path.sep;   // 2026-09-15：改相对定位
global.window = global; global.OD = {};
require(B + 'data.js');
require(B + 'monsters.js');
const OD = global.OD;
let bad = 0, total = 0;
Object.entries(OD.ENCOUNTERS || {}).forEach(([lv, groups]) => {
  groups.forEach(g => g.forEach(spec => { total++; if (!OD.findMonster(spec.type)) { bad++; console.log('缺失:', lv, spec.type); } }));
});
console.log('遭遇表引用 ' + total + ' 个,缺失 ' + bad);
console.log('怪物库总数:', OD.MONSTERS.length);
[['地精', '1/4'], ['丧尸', '1/4'], ['水元素', '5'], ['食尸鬼', '1'], ['熊', '1'], ['岩浆魔蝠', '1/2'], ['拉米亚', '4'], ['骷髅', '1/4'], ['狼', '1/4'], ['巨鼠', '1/8'], ['兽人', '1/2']].forEach(([name, cr]) => {
  const m = OD.findMonster(name);
  console.log(name + ': CR=' + (m && m.cr) + (m && m.cr === cr ? ' ok' : ' MISS 期望 ' + cr));
});

/* 2026-08-29 经验值审计：全怪物 CR → XP 官方表映射（5eTools CSV 无 XP 列——按官方 CR-XP 表补；
   对照表已生成 js/tools/monster-xp.csv 供核对） */
let xpMiss = 0;
OD.MONSTERS.forEach(m => {
  if (OD.monsterXp(m.cr) == null) { xpMiss++; console.log('无XP映射:', m.name, 'CR=' + m.cr); }
});
console.log('经验值审计: 怪物库 ' + OD.MONSTERS.length + ' 个 · 全部可映射官方 XP（缺失 ' + xpMiss + '）——对照表 js/tools/monster-xp.csv');
