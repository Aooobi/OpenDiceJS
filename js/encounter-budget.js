/* ==== encounter-budget.js · 5e 遭遇 XP 预算 + 确定性配比 · 2026-10-18 ==== */
'use strict';
var OD = window.OD || {};
OD.encounterBudget = (function () {
  const XP = { '0': 10, '1/8': 25, '1/4': 50, '1/2': 100, '1': 200, '2': 450, '3': 700, '4': 1100, '5': 1800,
    '6': 2300, '7': 2900, '8': 3900, '9': 5000, '10': 5900, '11': 7200, '12': 8400, '13': 10000, '14': 11500,
    '15': 13000, '16': 15000, '17': 18000, '18': 20000, '19': 22000, '20': 25000, '21': 33000, '22': 41000,
    '23': 50000, '24': 62000, '25': 75000, '26': 90000, '27': 105000, '28': 120000, '29': 135000, '30': 155000 };
  /* DMG 每角色阈值：Easy / Medium / Hard / Deadly（Lv1-20） */
  const TH = {
    1: [25, 50, 75, 100], 2: [50, 100, 150, 200], 3: [75, 150, 225, 400], 4: [125, 250, 375, 500],
    5: [250, 500, 750, 1100], 6: [300, 600, 900, 1400], 7: [350, 750, 1100, 1700], 8: [450, 900, 1400, 2100],
    9: [550, 1100, 1600, 2400], 10: [600, 1200, 1900, 2800], 11: [800, 1600, 2400, 3600], 12: [1000, 2000, 3000, 4500],
    13: [1100, 2200, 3400, 5100], 14: [1250, 2500, 3800, 5700], 15: [1400, 2800, 4300, 6400], 16: [1600, 3200, 4800, 7200],
    17: [2000, 3900, 5900, 8800], 18: [2100, 4200, 6300, 9500], 19: [2400, 4900, 7300, 10900], 20: [2800, 5700, 8500, 12700]
  };
  function xpOfCr(cr) { return XP[String(cr)] || XP[String(Math.round(Number(cr) * 4) / 4)] || 0; }
  function multiplier(n) { return n <= 1 ? 1 : n === 2 ? 1.5 : n <= 6 ? 2 : n <= 10 ? 2.5 : n <= 14 ? 3 : 4; }
  function budget(partyLevel, partySize, difficulty) {
    const lv = Math.max(1, Math.min(20, Number(partyLevel) || 1));
    const n = Math.max(1, Number(partySize) || 4);
    const row = TH[lv] || TH[1];
    const idx = { easy: 0, medium: 1, hard: 2, deadly: 3 }[difficulty || 'hard'];
    return { easy: row[0] * n, medium: row[1] * n, hard: row[2] * n, deadly: row[3] * n,
      target: row[idx] * n, difficulty: difficulty || 'hard', level: lv, partySize: n };
  }
  function adjustedXp(specs) {
    let sum = 0, count = 0;
    (specs || []).forEach(function (s) {
      const n = Math.max(1, Number(s.count) || 1);
      sum += xpOfCr(s.cr) * n; count += n;
    });
    return Math.round(sum * multiplier(count));
  }
  function classify(total, b) {
    if (total >= b.deadly) return 'deadly';
    if (total >= b.hard) return 'hard';
    if (total >= b.medium) return 'medium';
    if (total >= b.easy) return 'easy';
    return 'trivial';
  }
  /** 从候选（紧凑怪物行）里凑 1~3 种、总数 1~8；确定性，返回最接近目标的前 N 组。 */
  function planEncounter(candidates, opts) {
    const o = opts || {};
    const b = budget(o.partyLevel, o.partySize, o.difficulty || 'hard');
    const rows = (candidates || []).filter(function (x) { return x && x.cr != null; });
    const plans = [];
    const seen = {};
    const add = function (specs) {
      const total = adjustedXp(specs);
      if (total <= 0) return;
      const diff = classify(total, b);
      if (diff === 'deadly' && !o.allowDeadly) return;
      const key = specs.map(function (s) { return s.type + 'x' + s.count; }).join('|');
      if (seen[key]) return;
      seen[key] = 1;
      const score = Math.abs(total - b.target) + (diff === 'deadly' ? 5000 : 0);
      plans.push({ enemies: specs.map(function (s) { return { type: s.type, count: s.count }; }),
        adjustedXp: total, difficulty: diff, score: score });
    };
    const maxTypes = Math.max(1, Math.min(3, o.maxTypes || 2));
    const maxCount = Math.max(1, Math.min(8, o.maxCount || 6));
    const list = rows.slice(0, 40);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let ca = 1; ca <= maxCount; ca++) add([{ type: a.name, cr: a.cr, count: ca }]);
      if (maxTypes >= 2) {
        for (let j = i + 1; j < list.length; j++) {
          const c = list[j];
          for (let ca = 1; ca <= Math.min(4, maxCount); ca++) {
            for (let cb = 1; cb <= Math.min(4, maxCount - ca); cb++) {
              add([{ type: a.name, cr: a.cr, count: ca }, { type: c.name, cr: c.cr, count: cb }]);
            }
          }
        }
      }
    }
    plans.sort(function (x, y) { return x.score - y.score; });
    return plans.slice(0, Math.max(1, o.limit || 3));
  }
  return { xpOfCr: xpOfCr, multiplier: multiplier, budget: budget, adjustedXp: adjustedXp,
    classify: classify, planEncounter: planEncounter };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD;
