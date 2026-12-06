/* ==== notation.js · dnd5e 骰子记法解析（纯函数） · 2026-11-15 ====
   支持：
     2d6+3        多面骰 + 固定加值
     1d8+1d6-2    多段
     d20          省略个数 = 1
     2d20kh1      优势（保留最高 1）
     2d20kl1      劣势
     4d6dl1       属性生成（丢最低 1）
     4d6dh1       丢最高
     1d8r1        重掷 1 一次（半身人幸运 / 巨武器战斗都走这条）
     1d8rr2       小于等于 2 反复重掷（有上限）
     1d100        百分骰（物理上抛两粒 d10：十位 + 个位）
   明确**不支持**：骰子以外的四则运算、条件式、标签。5e 用不到，别为它长脚。
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  var SIDES = [4, 6, 8, 10, 12, 20, 100];
  var KEEP_LABEL = { kh: '取高', kl: '取低', dh: '丢高', dl: '丢低' };

  function normalize(text) {
    return String(text == null ? '' : text).replace(/\s+/g, '').toLowerCase();
  }

  /**
   * 解析一条记法。
   * 成功 → { ok:true, notation, terms:[…], diceCount, min, max }
   * 失败 → { ok:false, error, at }（at 是出错位置，UI 用来画插入符）
   */
  function parse(text) {
    var raw = String(text == null ? '' : text);
    var s = normalize(raw);
    if (!s) return { ok: false, error: '记法为空', at: 0 };
    if (s.length > 120) return { ok: false, error: '记法太长（上限 120 字符）', at: 0 };
    if (/[^0-9d+-kh lrd]/.test(s)) {
      return { ok: false, error: '含非法字符（只允许数字、d、+、-、kh/kl/dh/dl、r/rr）', at: 0 };
    }

    var pos = 0, terms = [], sign = 1, diceCount = 0, minV = 0, maxV = 0;

    while (pos < s.length) {
      var ch = s[pos];
      if (ch === '+' || ch === '-') {
        sign = ch === '-' ? -1 : 1;
        pos++;
        if (pos >= s.length) return { ok: false, error: '表达式不能以符号结尾', at: pos };
        continue;
      }
      var rest = s.slice(pos);
      var mDice = /^(\d*)d(\d+)/.exec(rest);
      if (mDice) {
        var count = mDice[1] === '' ? 1 : parseInt(mDice[1], 10);
        var sides = parseInt(mDice[2], 10);
        if (count < 1 || count > 100) return { ok: false, error: '骰子个数必须在 1~100', at: pos };
        if (SIDES.indexOf(sides) < 0) return { ok: false, error: '5e 只用到 d4/d6/d8/d10/d12/d20/d100（收到 d' + sides + '）', at: pos };
        pos += mDice[0].length;

        var keep = null, reroll = null;
        for (;;) {
          var mKeep = /^(kh|kl|dh|dl)(\d*)/.exec(s.slice(pos));
          if (mKeep) {
            if (keep) return { ok: false, error: '一个骰子段只能有一个取/丢规则', at: pos };
            var kn = mKeep[2] === '' ? 1 : parseInt(mKeep[2], 10);
            if (kn < 1 || kn > count) return { ok: false, error: '取/丢的个数必须在 1~' + count, at: pos };
            keep = { mode: mKeep[1], n: kn };
            pos += mKeep[0].length;
            continue;
          }
          var mR = /^(rr|r)(\d*)/.exec(s.slice(pos));
          if (mR) {
            if (reroll) return { ok: false, error: '一个骰子段只能有一个重掷规则', at: pos };
            var rn = mR[2] === '' ? 1 : parseInt(mR[2], 10);
            if (rn < 1 || rn > sides - 1) return { ok: false, error: '重掷阈值必须在 1~' + (sides - 1), at: pos };
            reroll = { max: rn, times: mR[1] === 'rr' ? 20 : 1 };
            pos += mR[0].length;
            continue;
          }
          break;
        }

        diceCount += count;
        terms.push({ type: 'dice', count: count, sides: sides, sign: sign, keep: keep, reroll: reroll });
        var eff = keep ? ((keep.mode === 'kh' || keep.mode === 'kl') ? keep.n : count - keep.n) : count;
        minV += sign * eff;
        maxV += sign * eff * sides;
        sign = 1;
        continue;
      }

      var mNum = /^\d+/.exec(rest);
      if (mNum) {
        var val = parseInt(mNum[0], 10) * sign;
        terms.push({ type: 'mod', value: val });
        minV += val; maxV += val;
        pos += mNum[0].length;
        sign = 1;
        continue;
      }

      return { ok: false, error: '看不懂这一截：「' + rest.slice(0, 8) + '」', at: pos };
    }

    if (!terms.length) return { ok: false, error: '记法里没有内容', at: 0 };
    // 连写的两个数字（如 "1d20 5"）会被解析成两段，这里不拦——它是"骰子 + 加值"的合法写法

    return {
      ok: true,
      notation: display(terms),
      terms: terms,
      diceCount: diceCount,
      min: minV,
      max: maxV
    };
  }

  /** 规范化回写（日志/重放用） */
  function display(terms) {
    var out = '';
    terms.forEach(function (t) {
      var neg = t.type === 'mod' ? t.value < 0 : t.sign < 0;
      var body;
      if (t.type === 'mod') {
        body = Math.abs(t.value);
      } else {
        body = t.count + 'd' + t.sides;
        if (t.keep) body += t.keep.mode + t.keep.n;
        if (t.reroll) body += (t.reroll.times > 1 ? 'rr' : 'r') + t.reroll.max;
      }
      if (out || neg) out += neg ? '-' : '+';
      out += body;
    });
    return out;
  }

  /** 人话描述（结果牌/记录用） */
  function describe(t) {
    if (t.type === 'mod') return (t.value >= 0 ? '+' : '') + t.value;
    var bits = [t.count + 'd' + t.sides];
    if (t.keep) bits.push(KEEP_LABEL[t.keep.mode] + t.keep.n);
    if (t.reroll) bits.push('重掷≤' + t.reroll.max);
    return bits.join('·');
  }

  OD.dice3d.notation = {
    parse: parse,
    display: display,
    describe: describe,
    SIDES: SIDES,
    KEEP_LABEL: KEEP_LABEL
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = OD.dice3d.notation;
})();