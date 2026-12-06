/* ==== sound.js · 合成骰子音效（WebAudio，零音频文件） · 2026-11-15 ====
   为什么不用素材：仓库是零依赖、file:// 直开的，音频文件既占地方又难配授权。
   这里全用噪声 + 振荡器合成：落地"哒"、停稳"嗒"、暴击"叮"。
   首次用户手势后再 resume（浏览器自动播放策略）。
   ============================================================== */
var OD = window.OD || (window.OD = {});
OD.dice3d = OD.dice3d || {};

(function () {
  'use strict';

  var ctx = null, master = null, enabled = false, unlocked = false;
  var noiseCache = null;

  function ensure() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.55;
      master.connect(ctx.destination);
    } catch (e) { ctx = null; }
    return ctx;
  }

  function noise(seconds) {
    if (!noiseCache) {
      var len = Math.floor(ctx.sampleRate * 0.4);
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.6);
      noiseCache = buf;
    }
    var src = ctx.createBufferSource();
    src.buffer = noiseCache;
    var g = ctx.createGain();
    g.gain.value = 1;
    var filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 1.4;
    src.connect(filt); filt.connect(g); g.connect(master);
    try { src.start(0); src.stop(Math.min(0.4, seconds)); } catch (e) { /* 忽略 */ }
    return { filt: filt, gain: g };
  }

  function tone(freq, dur, type, gain, when) {
    var o = ctx.createOscillator();
    var g = ctx.createGain();
    var t0 = ctx.currentTime + (when || 0);
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  function resume() {
    if (!ensure()) return false;
    if (ctx.state === 'suspended') ctx.resume();
    unlocked = true;
    return true;
  }

  /** 落地：按力度与骰面数给不同音色（大骰更闷） */
  function clack(strength, sides) {
    if (!enabled || !unlocked || !ensure()) return;
    var s = Math.max(0.08, Math.min(1, strength || 0.3));
    var n = noise(0.09);
    n.filt.frequency.value = 980 + (20 - Math.min(20, (sides || 20))) * 46 + s * 500;
    n.gain.gain.setValueAtTime(0.10 + s * 0.34, ctx.currentTime);
    n.gain.gain.exponentialRampToValueAtTime(0.0005, ctx.currentTime + 0.10);
    tone(118 + s * 40, 0.075, 'sine', 0.05 + s * 0.09);
  }

  /** 停稳：很轻的一记 */
  function tap() {
    if (!enabled || !unlocked || !ensure()) return;
    var n = noise(0.03);
    n.filt.frequency.value = 2400;
    n.gain.gain.setValueAtTime(0.05, ctx.currentTime);
    n.gain.gain.exponentialRampToValueAtTime(0.0004, ctx.currentTime + 0.035);
  }

  /** 起手：一段很轻的气流声 */
  function swell() {
    if (!enabled || !unlocked || !ensure()) return;
    var n = noise(0.3);
    n.filt.type = 'highpass';
    n.filt.frequency.value = 1800;
    n.gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    n.gain.gain.exponentialRampToValueAtTime(0.05, ctx.currentTime + 0.06);
    n.gain.gain.exponentialRampToValueAtTime(0.0004, ctx.currentTime + 0.26);
  }

  /** 暴击：两下金属味铃音 */
  function crit() {
    if (!enabled || !unlocked || !ensure()) return;
    tone(880, 0.45, 'triangle', 0.12);
    tone(1318.5, 0.55, 'triangle', 0.09, 0.03);
    tone(1760, 0.35, 'sine', 0.05, 0.06);
    var n = noise(0.2);
    n.filt.type = 'highpass';
    n.filt.frequency.value = 3200;
    n.gain.gain.setValueAtTime(0.06, ctx.currentTime);
    n.gain.gain.exponentialRampToValueAtTime(0.0005, ctx.currentTime + 0.22);
  }

  /** 大失败：一记闷响 */
  function thud() {
    if (!enabled || !unlocked || !ensure()) return;
    tone(92, 0.5, 'sine', 0.16);
    tone(64, 0.65, 'sine', 0.10, 0.02);
  }

  OD.dice3d.sound = {
    unlock: resume,
    clack: clack,
    tap: tap,
    swell: swell,
    crit: crit,
    thud: thud,
    setEnabled: function (v) { enabled = !!v; if (v) resume(); },
    isEnabled: function () { return enabled; }
  };
})();
