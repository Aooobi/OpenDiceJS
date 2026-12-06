/* ==== roller.js · 掷骰执行（纯函数，注入随机源） · 2026-11-15 ====
   规则口径（dnd5e）：
   · 优势/劣势 = 多掷一粒 d20 取高/取低，被弃的那粒**照样掷出来**（动画里要看见它）
   · 暴击 = 伤害骰**数量翻倍**，固定加值不翻倍（2d6+4 → 4d6+4）
   · 半身人幸运 = d20 掷出 1 重掷一次，必须用新结果
   · 巨武器战斗 = 伤害骰掷出 1/2 重掷一次，必须用新结果
   · d100 = 两粒 d10（十位 + 个位），00 + 0 记作 100
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  var N = OD.dice3d.notation;
  var RND = OD.dice3d.random;

  var MAX_DICE = 100;

  function drawHit(rng, sides) {
    if (sides === 100) {
      var tens = rng.next(1, 11), units = rng.next(1, 11);
      var val = (tens - 1) * 10 + (units - 1);
      return { value: val === 0 ? 100 : val, faces: [tens, units] };
    }
    return { value: rng.next(1, sides + 1) };
  }

  function sum(arr) { var s = 0; for (var i = 0; i < arr.length; i++) s += arr[i]; return s; }

  /**
   * 掷一条记法 / 骰子规格。
   * opts:
   *   rng        随机源（默认真随机）
   *   mode       'normal' | 'adv' | 'dis'（只作用于第一段 1d20）
   *   crit       true ⇒ 伤害骰数量翻倍
   *   halfling   true ⇒ d20 出 1 重掷一次
   *   gwf        true ⇒ 非 d20 骰出 1/2 重掷一次
   */
  function roll(input, opts) {
    opts = opts || {};
    var src = input, parsed;
    if (typeof input === 'string') {
      parsed = N.parse(input);
    } else if (input && typeof input.notation === 'string') {
      parsed = N.parse(input.notation);
    } else if (input && input.sides) {
      var mod = input.modifier || 0;
      parsed = N.parse((input.count || 1) + 'd' + input.sides + (mod ? (mod > 0 ? '+' : '') + mod : ''));
    } else {
      return { ok: false, error: '没有可掷的内容' };
    }
    if (!parsed.ok) return { ok: false, error: parsed.error, at: parsed.at };
    if (parsed.diceCount < 1 && parsed.terms.every(function (t) { return t.type !== 'dice'; })) {
      // 纯常数也允许（"加值 5"），但没有骰子可动画
    }

    var rng = RND.adapt(opts.rng);
    var mode = opts.mode === 'adv' || opts.mode === 'dis' ? opts.mode : 'normal';
    var crit = !!opts.crit;

    // 找优势作用段：第一段、单颗 d20、未自带取/丢
    var advAt = -1;
    if (mode !== 'normal') {
      for (var i = 0; i < parsed.terms.length; i++) {
        var t0 = parsed.terms[i];
        if (t0.type === 'dice' && t0.sides === 20 && t0.count === 1 && !t0.keep) { advAt = i; break; }
      }
    }

    var terms = [], dice = [], rerollNotes = [], halflingUsed = false;
    var natural = null, natTerm = -1;

    parsed.terms.forEach(function (term, ti) {
      if (term.type === 'mod') {
        terms.push({ type: 'mod', value: term.value, subtotal: term.value });
        return;
      }

      var count = term.count;
      if (crit) count *= 2;
      var keep = term.keep ? { mode: term.keep.mode, n: term.keep.n } : null;
      if (ti === advAt) {
        count += 1;
        keep = { mode: mode === 'adv' ? 'kh' : 'kl', n: 1, fromMode: true };
      }
      if (count > MAX_DICE) count = MAX_DICE;

      var values = [];
      for (var k = 0; k < count; k++) {
        var hit = drawHit(rng, term.sides);
        var rerolled = [];
        var rr = term.reroll;
        // 半身人幸运 / 巨武器战斗（各自只对"该吃的骰"生效）
        var extra = null;
        if (term.sides === 20 && opts.halfling && hit.value === 1) extra = { max: 1, times: 1, why: 'halfling' };
        if (term.sides !== 20 && opts.gwf && hit.value <= 2) extra = { max: 2, times: 1, why: 'gwf' };
        var rule = rr || extra;
        if (rule) {
          var guard = rule.times;
          while (guard-- > 0 && hit.value <= rule.max) {
            rerolled.push(hit.value);
            var again = drawHit(rng, term.sides);
            if (rule.why === 'halfling') halflingUsed = true;
            hit = again;
          }
        }
        values.push({ v: hit.value, faces: hit.faces || null, kept: true, rerolled: rerolled });
        if (rerolled.length) rerollNotes.push({ term: ti, from: rerolled, to: hit.value });
      }

      // 取/丢
      var order = values.map(function (o, idx) { return idx; }).sort(function (a, b) {
        return values[a].v - values[b].v || a - b;
      });
      var keptIdx = {};
      if (keep) {
        if (keep.mode === 'kh') order.slice(-keep.n).forEach(function (i2) { keptIdx[i2] = true; });
        else if (keep.mode === 'kl') order.slice(0, keep.n).forEach(function (i2) { keptIdx[i2] = true; });
        else if (keep.mode === 'dh') { values.forEach(function (_, i2) { keptIdx[i2] = true; }); order.slice(-keep.n).forEach(function (i2) { delete keptIdx[i2]; }); }
        else if (keep.mode === 'dl') { values.forEach(function (_, i2) { keptIdx[i2] = true; }); order.slice(0, keep.n).forEach(function (i2) { delete keptIdx[i2]; }); }
      } else {
        values.forEach(function (_, i2) { keptIdx[i2] = true; });
      }
      values.forEach(function (o, i2) { o.kept = !!keptIdx[i2]; });

      var keptVals = values.filter(function (o) { return o.kept; }).map(function (o) { return o.v; });
      var subtotal = (sum(keptVals) - (term.keep || (ti === advAt) ? 0 : 0)) * term.sign;

      terms.push({
        type: 'dice', sides: term.sides, count: count, keep: keep, sign: term.sign,
        values: values,
        keptSum: sum(keptVals),
        subtotal: sum(keptVals) * term.sign,
        dropped: values.filter(function (o) { return !o.kept; }).map(function (o) { return o.v; })
      });

      // 给动画的平铺清单：**每颗实际掷出的骰子都要出现**（含被弃的）
      values.forEach(function (o, i2) {
        dice.push({
          sides: term.sides,
          value: o.v,
          faces: o.faces,
          kept: o.kept,
          term: ti,
          index: i2,
          dropped: !o.kept,
          rerolled: o.rerolled.slice()
        });
      });

      if (term.sides === 20 && natural === null && keptVals.length) {
        natural = values.filter(function (o) { return o.kept; })[0].v;
        natTerm = ti;
      }
    });

    var modSum = 0;
    terms.forEach(function (t) { if (t.type === 'mod') modSum += t.value; });
    var diceSum = 0;
    terms.forEach(function (t) { if (t.type === 'dice') diceSum += t.subtotal; });
    var total = diceSum + modSum;

    var result = {
      ok: true,
      input: typeof input === 'string' ? input : parsed.notation,
      notation: parsed.notation,
      parsed: parsed,
      mode: mode,
      crit: crit,
      terms: terms,
      dice: dice,
      modSum: modSum,
      diceSum: diceSum,
      total: total,
      natural: natural,
      nat20: natural === 20,
      nat1: natural === 1,
      rerolls: rerollNotes,
      halflingUsed: halflingUsed,
      seed: rng.seed
    };
    result.text = format(result);
    return result;
  }

  /** 一行文字摘要：d20 17（弃 11）+5 = 22 */
  function format(r) {
    var parts = [];
    r.terms.forEach(function (t) {
      if (t.type === 'mod') { parts.push((parts.length ? (t.value < 0 ? '' : '+') : '') + t.value); return; }
      var vals = t.values.map(function (o) {
        return (o.kept ? '' : '~') + o.v + (o.rerolled.length ? '(' + o.rerolled.join('/') + '→' + o.v + ')' : '');
      });
      parts.push((t.sign < 0 ? '-' : (parts.length ? '+' : '')) + t.count + 'd' + t.sides + '[' + vals.join(' ') + ']');
    });
    return parts.join(' ') + ' = ' + r.total;
  }

  OD.dice3d.roll = roll;
  OD.dice3d.formatRoll = format;

  if (typeof module !== 'undefined' && module.exports) module.exports = { roll: roll, format: format };
})();
