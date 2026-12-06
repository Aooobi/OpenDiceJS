/* ==== compat.js · 与主项目路线图 W3「真骰子」同形的适配层（可选） · 2026-11-15 ====
   为什么单独一个文件：实验页自己不需要它；**将来嵌进主项目时才需要**。
   docs/开源路线图-2026-11-14.md 的 W3.2 已经写死了规则层的样子：

     OD.dice.roll('1d20+5', { mode:'adv', reason:'察觉', dc:15, by:'莉娜' })
     → { expr, total, mode, terms:[{n,sides,rolls,kept,sum}], mod, crit, fumble, dc, success, id, at }

   这里就按那个形状吐结果（内部仍是 dice3d 的纯规则层），并额外提供：
   · setRng(fn)        全局随机源（DiceEngine 的 FixedRandom / 函数都吃）—— 不额外掷骰、不平移骰序
   · history() / clear 200 条环形历史（W3-05）
   · attach(table) / request(expr, opts)  绑一个骰台，掷完再 resolve（W3-07 的接入口）
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  var RND = OD.dice3d.random;
  var rollCore = OD.dice3d.roll;

  var globalRng = null;
  var history = [];
  var seq = 0;

  function currentRng() { return globalRng ? RND.adapt(globalRng) : RND.make(); }

  function toW3(expr, res, opts) {
    opts = opts || {};
    var dc = opts.dc != null ? opts.dc : null;
    seq++;
    return {
      id: 'roll-' + Date.now().toString(36) + '-' + seq,
      at: Date.now(),
      expr: expr,
      notation: res.notation,
      total: res.total,
      mode: res.mode,
      terms: res.terms.filter(function (t) { return t.type === 'dice'; }).map(function (t) {
        return {
          n: t.count, sides: t.sides,
          rolls: t.values.map(function (v) { return v.v; }),
          kept: t.values.filter(function (v) { return v.kept; }).map(function (v) { return v.v; }),
          sum: t.subtotal
        };
      }),
      mod: res.modSum,
      crit: res.nat20,
      fumble: res.nat1,
      dc: dc,
      success: dc == null ? null : res.total >= dc,
      reason: opts.reason || '',
      by: opts.by || '',
      dice: res.dice,
      raw: res
    };
  }

  function remember(item) {
    history.unshift(item);
    if (history.length > 200) history.pop();
  }

  /** 纯掷骰（W3 形状）。不碰 DOM。 */
  function roll(expr, opts) {
    opts = opts || {};
    var res = rollCore(expr, {
      rng: opts.rng || currentRng(),
      mode: opts.mode,
      crit: opts.crit,
      halfling: opts.halfling,
      gwf: opts.gwf
    });
    if (!res.ok) return { ok: false, error: res.error, at: res.at };
    var item = toW3(expr, res, opts);
    remember(item);
    return item;
  }

  /** 注入全局随机源（FixedRandom / {next()} / 函数都行）；传 null 恢复真随机 */
  function setRng(r) { globalRng = r || null; }

  /** 绑定一个骰台（OD.dice3d.createTable 的返回值），让 request 能播动画 */
  var bound = null;
  function attach(table) { bound = table || null; }

  /**
   * 冒险/战斗的接入点：掷一条记法 → 有骰台就在上面演 → 停稳后 resolve（W3 形状）。
   * opts: { dc, reason, by, title, still }
   */
  function request(expr, opts) {
    opts = opts || {};
    var item = roll(expr, opts);
    if (!item.ok) return Promise.reject(new Error(item.error));
    if (!bound) return Promise.resolve(item);
    var verdict = '';
    var tone = item.crit ? 'crit' : (item.fumble ? 'fail' : 'mute');
    if (item.dc != null) {
      verdict = item.success ? '成功' : '失败';
      tone = item.crit ? 'crit' : (item.success ? 'good' : 'bad');
    }
    return bound.show(item.raw, {
      title: opts.title || opts.reason || '掷骰',
      meta: [item.mode !== 'normal' ? (item.mode === 'adv' ? '优势' : '劣势') : '', item.dc != null ? 'DC ' + item.dc : ''].filter(Boolean).join(' · '),
      total: item.total,
      verdict: verdict,
      tone: tone
    }, { instant: !!opts.still }).then(function () { return item; });
  }

  var api = {
    version: OD.dice3d.version || 'dice3d',
    roll: roll,
    setRng: setRng,
    attach: attach,
    request: request,
    history: function () { return history.slice(); },
    clearHistory: function () { history.length = 0; },
    /** 显式把 OD.dice 装上（不覆盖已有实现） */
    install: function () {
      if (!OD.dice) OD.dice = api;
      return OD.dice;
    }
  };

  OD.dice3d.compat = api;

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();