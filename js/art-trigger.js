/* ==== art-trigger.js · AI 绘图自动触发 + 限流（W10-07） · 2026-11-15 ====
   纯状态：off/manual/auto；全局最快 60s 一张；同一 scene/npc key 去重；
   生成在途不叠。不请求、不生成。 */
'use strict';
var OD = window.OD || {};
OD.artTrigger = (function () {
  const MIN_MS = 60000;
  function create(opts) {
    opts = opts || {};
    const now = opts.now || (() => Date.now());
    const minMs = Math.max(0, Number(opts.minIntervalMs) || MIN_MS);
    let lastAt = 0, pending = false;
    const seen = {};
    function shouldFire(meta) {
      meta = meta || {};
      if (meta.enabled === false || meta.trigger === 'off' || meta.trigger === 'manual') return false;
      if (pending) return false;
      const t = now();
      if (lastAt && t - lastAt < minMs) return false;
      const key = String(meta.key || meta.sceneId || meta.npcId || '');
      if (key && seen[key] && t - seen[key] < minMs) return false;
      return true;
    }
    function begin(meta) {
      if (!shouldFire(meta)) return false;
      pending = true;
      return true;
    }
    function done(meta, ok) {
      pending = false;
      if (!ok) return false;
      const t = now();
      lastAt = t;
      const key = String((meta && (meta.key || meta.sceneId || meta.npcId)) || '');
      if (key) seen[key] = t;
      return true;
    }
    function reset() { lastAt = 0; pending = false; Object.keys(seen).forEach(k => delete seen[k]); }
    return {
      shouldFire: shouldFire, begin: begin, done: done, reset: reset,
      state: () => ({ lastAt: lastAt, pending: pending, seen: Object.assign({}, seen), minMs: minMs })
    };
  }
  /* W10-07：单例 + 场景触发入口（真正生成/存图由 artGen 做；失败不打断游戏）。 */
  let inst = null;
  function autoFire(meta, opts) {
    meta = meta || {}; opts = opts || {};
    if (!OD.artGen || !OD.artGen.generate) return Promise.resolve({ ok: false, skipped: true, reason: 'no-gen' });
    let cfg = {};
    try { cfg = (OD.artSettings && OD.artSettings.get ? OD.artSettings.get() : {}) || {}; } catch (e) {}
    const m = Object.assign({}, meta, { enabled: cfg.enabled !== false, trigger: cfg.trigger || 'off' });
    if (!inst) inst = create(opts.trigger || {});
    if (!inst.begin(m)) return Promise.resolve({ ok: false, skipped: true, reason: 'limit' });
    const camp = String((OD.session && OD.session.get ? (OD.session.get() || {}).campaignId : '') || 'default');
    return OD.artGen.generate({ kind: 'scene', subject: String(meta.prompt || meta.title || 'a fantasy scene') })
      .then(r => {
        if (!r || !r.ok) { inst.done(m, false); return r || { ok: false }; }
        return OD.artGen.save(r.images, { campaign: camp, prompt: r.prompt, width: r.width, height: r.height })
          .then(s => { inst.done(m, !!(s && s.ok)); if (s && s.ok && OD.ui && OD.ui.toast) OD.ui.toast('已自动生成场景插图', 'ok'); return s; });
      })
      .catch(e => { inst.done(m, false); return { ok: false, reason: 'error', message: e.message }; });
  }
  return { create: create, autoFire: autoFire, MIN_MS: MIN_MS };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artTrigger;
