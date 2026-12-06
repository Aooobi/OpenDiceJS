/* ==== rng.js · 可注入的随机源（种子确定性） · 2026-11-15 ====
   骰台三条来源都要能换：
   · 真随机（默认）
   · 种子（同种子 ⇒ 同一串骰）——动画重放、回归测试都靠它
   · 固定序列（测试里逐条钉死结果）
   next(min, maxExclusive) 的语义与 js/combat-core.js 的 DiceEngine 一致。
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  /** mulberry32：32 位状态、够快、跨平台一致 */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashSeed(s) {
    var h = 2166136261 >>> 0;
    s = String(s);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  /**
   * 随机源。seed 省略 ⇒ 每次不同（用时间 + Math.random 掺一个）。
   * 返回 { seed, float(), next(min,maxExclusive), int(n), state() }
   */
  function make(seed) {
    var s = seed == null ? ((Date.now() ^ (Math.random() * 0xFFFFFFFF)) >>> 0) : hashSeed(seed);
    var f = mulberry32(s);
    var draws = 0;
    return {
      seed: s,
      float: function () { draws++; return f(); },
      next: function (min, maxExclusive) {
        var lo = min == null ? 0 : min;
        var hi = maxExclusive == null ? 1 : maxExclusive;
        if (hi <= lo) throw new Error('随机区间非法：[' + lo + ', ' + hi + ')');
        return lo + Math.floor(f() * (hi - lo));
      },
      int: function (n) { return this.next(0, n); },
      get draws() { return draws; }
    };
  }

  /** 固定序列（测试用）：按队列出数，忽略区间（与 combat-core 的 FixedRandom 同口径） */
  function fixed(values) {
    var q = values.slice();
    return {
      seed: 0,
      fixed: true,
      float: function () { if (!q.length) throw new Error('固定骰序列耗尽'); return ((q.shift() || 1) - 0.5) / 20; },
      next: function () { if (!q.length) throw new Error('固定骰序列耗尽'); return q.shift(); },
      int: function () { return this.next(); }
    };
  }

  /** 把外部随机源（DiceEngine 的 random / 函数）适配成本模块口径 */
  function adapt(r) {
    if (!r) return make();
    if (typeof r === 'function') {
      return {
        next: function (min, maxExclusive) {
          var v = r();
          var lo = min == null ? 0 : min;
          var hi = maxExclusive == null ? 1 : maxExclusive;
          return lo + Math.floor(v * (hi - lo));
        },
        float: r
      };
    }
    if (typeof r.next === 'function') return r;
    throw new Error('随机源必须是函数或 { next(min,max) }');
  }

  OD.dice3d.rng = make;
  OD.dice3d.random = { make: make, fixed: fixed, adapt: adapt, hashSeed: hashSeed };

  if (typeof module !== 'undefined' && module.exports) module.exports = OD.dice3d.random;
})();
