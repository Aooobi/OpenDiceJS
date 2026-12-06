/* ==== rules5e.js · dnd5e 检定 / 攻击 / 伤害 组装（纯函数） · 2026-11-15 ====
   这一层只做"把 5e 的掷骰流程拼起来"，不碰 DOM、不出动画。
   视图层拿到结果后按 result.dice 抛骰子、按 result.total 显示。
   口径（RAW）：
   · 属性调整 = floor((属性值 − 10) / 2)
   · 熟练加值 = 2 + floor((等级 − 1) / 4)（1~4 级 +2、5~8 级 +3 ……）
   · 攻击：天然 20 必中且暴击；天然 1 必失（这两条只对攻击骰成立，属性检定没有）
   · 暴击伤害：伤害骰数量翻倍，固定加值不翻倍
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  var roll = function (n, o) { return OD.dice3d.roll(n, o); };

  var ABILITY = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };

  /** 属性调整值 */
  function mod(score) { return Math.floor((score - 10) / 2); }

  /** 熟练加值（按角色等级） */
  function profBonus(level) { return 2 + Math.floor((Math.max(1, level) - 1) / 4); }

  function fmtMod(m) { return m > 0 ? '+' + m : (m < 0 ? String(m) : ''); }

  function modifierOf(o) {
    var m = 0;
    if (o.score != null) m += mod(o.score);
    if (o.modifier != null) m += o.modifier;
    if (o.prof) m += (o.profBonus != null ? o.profBonus : profBonus(o.level || 1));
    if (o.expertise) m += (o.profBonus != null ? o.profBonus : profBonus(o.level || 1));
    if (o.bonus) m += o.bonus;
    return m;
  }

  function withMode(o) {
    return { rng: o.rng, mode: o.mode, halfling: o.halfling };
  }

  /**
   * 属性检定 / 技能检定 / 豁免。
   * o: { score|modifier, prof, expertise, bonus, level|profBonus, dc, mode, halfling, rng, label, ability }
   * → roll 结果 + { kind, modifier, dc, success, margin, verdict }
   */
  function check(o) {
    o = o || {};
    var m = modifierOf(o);
    var r = roll('1d20' + fmtMod(m), withMode(o));
    if (!r.ok) return r;
    var dc = o.dc != null ? o.dc : null;
    var out = {
      ok: true,
      kind: o.kind || 'check',
      label: o.label || (o.ability ? ABILITY[o.ability] + '检定' : '检定'),
      ability: o.ability || null,
      modifier: m,
      dc: dc,
      total: r.total,
      roll: r,
      natural: r.natural,
      nat20: r.nat20,
      nat1: r.nat1
    };
    if (dc != null) {
      out.success = r.total >= dc;
      out.margin = r.total - dc;
      out.verdict = out.success ? '成功' : '失败';
    } else {
      out.success = null;
      out.verdict = '';
    }
    return out;
  }

  /** 豁免：与检定同构，但默认不吃熟练（o.prof 可显式给） */
  function save(o) {
    o = o || {};
    var out = check(Object.assign({}, o, { kind: 'save', label: (o.ability ? ABILITY[o.ability] : '') + '豁免' }));
    return out;
  }

  /**
   * 攻击检定（对 AC）。
   * o: { bonus|attackBonus, ac, mode, halfling, rng }
   * → { hit, crit, miss, total, ac, natural, nat20, nat1 }
   */
  function attack(o) {
    o = o || {};
    var m = o.attackBonus != null ? o.attackBonus : (o.bonus || 0);
    var r = roll('1d20' + fmtMod(m), withMode(o));
    if (!r.ok) return r;
    var ac = o.ac != null ? o.ac : 10;
    var nat20 = r.natural === 20, nat1 = r.natural === 1;
    var hit = nat20 ? true : (nat1 ? false : r.total >= ac);
    return {
      ok: true,
      kind: 'attack',
      label: o.label || '攻击检定',
      modifier: m,
      total: r.total,
      ac: ac,
      roll: r,
      natural: r.natural,
      nat20: nat20,
      nat1: nat1,
      hit: hit,
      crit: hit && nat20,
      miss: !hit,
      verdict: nat20 ? '暴击' : (nat1 ? '大失败' : (hit ? '命中' : '未命中')),
      margin: r.total - ac
    };
  }

  /**
   * 伤害（可带暴击翻倍 / 巨武器战斗重掷）。
   * o: { notation, crit, gwf, rng, label }
   */
  function damage(o) {
    o = o || {};
    var r = roll(o.notation || '1d6', { rng: o.rng, crit: !!o.crit, gwf: o.gwf });
    if (!r.ok) return r;
    r.kind = 'damage';
    r.label = o.label || '伤害';
    r.verdict = o.crit ? '暴击伤害' : '';
    return r;
  }

  /** 死亡豁免（5e）：≥10 成功；天然 20 回 1 血；天然 1 记两次失败 */
  function deathSave(o) {
    o = o || {};
    var r = roll('1d20', { rng: o.rng, mode: o.mode, halfling: o.halfling });
    if (!r.ok) return r;
    var nat = r.natural;
    return {
      ok: true,
      kind: 'deathSave',
      label: '死亡豁免',
      roll: r,
      natural: nat,
      total: r.total,
      success: nat >= 10,
      doubleFail: nat === 1,
      revive: nat === 20,
      verdict: nat === 20 ? '回魂（1 点生命）' : (nat === 1 ? '记两次失败' : (nat >= 10 ? '成功' : '失败'))
    };
  }

  OD.dice3d.rules = {
    mod: mod,
    profBonus: profBonus,
    fmtMod: fmtMod,
    modifierOf: modifierOf,
    check: check,
    save: save,
    attack: attack,
    damage: damage,
    deathSave: deathSave,
    ABILITY: ABILITY
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = OD.dice3d.rules;
})();