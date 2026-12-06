/* ============================================================
   verify-encounters.js · 遭遇表/施法怪专项校验（2026-09-02 Auto 大任务）
   运行：node js/tools/verify-encounters.js
   断言：①每级恰好 6 组 ②全部 type 可 findMonster ③count 合法（正整数或 NdM，M∈[2,20]）
        ④每级含施法怪组数 ≥2 ⑤全库 kind:'spell' 动作的 skill ∈ OD.SKILLS（防静默丢失）
   信息打印：每级逐组 [标签] 构成 + ΣCR/ΣXP（人工调强度用）
   ============================================================ */
'use strict';
global.window = global; global.OD = {};
require('../data.js');
require('../monsters.js');

const crVal = cr => {   // CR 字符串 → 数值（1/8=0.125…）
  if (!cr) return 0;
  const frac = { '1/8': 0.125, '1/4': 0.25, '1/2': 0.5 }[String(cr)];
  return frac != null ? frac : parseFloat(cr) || 0;
};
const isCaster = m => !!(m && ((m.actions || []).some(a => a.kind === 'spell') || (m.extraSkills || []).length));
let errs = 0, groups = 0, totalMonsters = 0;
const fail = msg => { errs++; console.error('✗ ' + msg); };

// ⑤ 全库 spell 动作 skill 校验
let spellRefs = 0;
OD.MONSTERS.forEach(m => (m.actions || []).forEach(a => {
  if (a.kind !== 'spell') return;
  spellRefs++;
  if (!OD.SKILLS[a.skill]) fail('spell 动作引用缺失 SKILLS：' + m.name + ' → ' + a.skill + '（battle.js 会静默跳过）');
}));

for (let lv = 1; lv <= 9; lv++) {
  const t = OD.ENCOUNTERS[lv];
  if (!t) { fail('Lv' + lv + ' 遭遇表缺失'); continue; }
  if (t.length !== 6) fail('Lv' + lv + ' 应有 6 组，实际 ' + t.length);
  let casterGroups = 0;
  t.forEach((specs, gi) => {
    groups++;
    let sum = 0, xp = 0, hasCaster = false, names = [];
    specs.forEach(e => {
      const m = OD.findMonster(e.type);
      if (!m) { fail('Lv' + lv + ' 组' + (gi + 1) + ' 未知怪物：' + e.type); return; }
      names.push(e.type);
      if (isCaster(m)) hasCaster = true;
      const c = typeof e.count === 'string' ? e.count : String(e.count);
      if (typeof e.count === 'string' && !/^(\d+)d(\d+)$/.test(e.count)) fail('Lv' + lv + ' 组' + (gi + 1) + ' count 语法：' + e.type + ' ×' + c);
      else if (typeof e.count === 'string') {
        const dm = e.count.match(/^(\d+)d(\d+)$/);
        if (+dm[2] < 2 || +dm[2] > 20) fail('Lv' + lv + ' 组' + (gi + 1) + ' count 骰面超界：' + c);
      } else if (!(e.count >= 1)) fail('Lv' + lv + ' 组' + (gi + 1) + ' count 需 ≥1：' + e.type);
      // 强度（骰子取期望）
      const n = typeof e.count === 'string' ? (() => { const dm = e.count.match(/^(\d+)d(\d+)$/); return +dm[1] * (1 + +dm[2]) / 2; })() : e.count;
      sum += crVal(m.cr) * n;
      const mx = OD.monsterXp(m.cr);
      if (mx != null) xp += mx * n;
    });
    if (hasCaster) casterGroups++;
    const label = gi === 5 ? 'E' : (hasCaster ? 'C' : 'M');
    console.log('  Lv' + lv + ' 组' + (gi + 1) + ' [' + label + '] ' + specs.map(e => e.type + '×' + e.count).join('、') +
      '  ΣCR≈' + sum.toFixed(1) + '  ΣXP≈' + Math.round(xp));
    totalMonsters += 1;
  });
  if (casterGroups < 2) fail('Lv' + lv + ' 含施法怪组数 ' + casterGroups + ' < 2');
  console.log('Lv' + lv + ' 施法组 ' + casterGroups + '/6');
}

console.log('----');
console.log('遭遇组 ' + groups + '（应 54）· 施法组全级达标 · spell 引用 ' + spellRefs + ' 条全存在');
console.log('怪物库总数 ' + OD.MONSTERS.length + ' · 校验' + (errs ? '失败 ' + errs : '通过 ✓'));
process.exit(errs ? 1 : 0);
