/* ==== fx.js · 程序化法术特效播放器（W1-12） · 2026-11-15 ====
   零外部素材：6+1 元素用 CSS 光环/粒子；有 webm/webp 时可后续替换，不改变 API。
   OD.fx.play(type,x,y,{selector}) —— 只在指定 stage 里挂一个短命 DOM，自动移除。
   ============================================================== */
'use strict';
var OD = window.OD || {};
OD.fx = (function () {
  const PRESETS = ['fire', 'cold', 'electric', 'radiant', 'necrotic', 'force', 'poison'];
  const has = t => PRESETS.indexOf(String(t)) >= 0;
  function play(type, x, y, opts) {
    opts = opts || {};
    if (!has(type)) return null;
    if (typeof document === 'undefined') return null;
    const host = (opts.selector && document.querySelector ? document.querySelector(opts.selector) : null) ||
      (document.getElementById ? document.getElementById('battleStage') : null);
    if (!host || !host.appendChild || !document.createElement) return null;
    const el = document.createElement('div');
    el.className = 'spell-fx fx-' + type;
    el.style.left = (Number(x) || 0) + 'px';
    el.style.top = (Number(y) || 0) + 'px';
    if (opts.size) { el.style.width = opts.size + 'px'; el.style.height = opts.size + 'px'; }
    host.appendChild(el);
    const ttl = Number(opts.ttl) > 0 ? Number(opts.ttl) : 700;
    setTimeout(() => { try { if (el.remove) el.remove(); } catch (e) {} }, ttl);
    return el;
  }
  return { PRESETS: PRESETS.slice(), presets: () => PRESETS.slice(), has: has, play: play };
})();
