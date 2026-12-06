/* ==== art-auto.js · AI 生图自动触发编排 · 2026-11-21 ====
   artSettings（选择哪些节点）→ artContext（人物/场景/任务）→ artGen → artGallery
   → artSurface（背景/DM/战斗）→ artNet（房主分发给客机）。
   单队列串行；客机绝不请求 ComfyUI。 */
'use strict';
var OD = window.OD || {};
OD.artAuto = (function () {
  const MAX_QUEUE = 8;
  let queue = [], busy = false, seen = {};
  function cfg() {
    try { return (OD.artSettings && OD.artSettings.get ? OD.artSettings.get() : {}) || {}; } catch (e) { return {}; }
  }
  function isGuest() {
    try { return !!(OD.net && OD.net.me && OD.net.isHost && !OD.net.isHost()); } catch (e) { return false; }
  }
  function campaign() {
    try { return String((OD.session && OD.session.get && (OD.session.get() || {}).campaignId) || 'default'); } catch (e) { return 'default'; }
  }
  function log(text, err) {
    try { if (OD.panelGame && OD.panelGame.consoleLog) OD.panelGame.consoleLog('🖼 ' + text, !!err); } catch (e) {}
  }
  function selected(kind, c) {
    c = c || cfg();
    const t = c.triggers || {};
    if (kind === 'merge') return !!t.everyMerge;
    if (kind === 'story') return !!t.story;
    if (kind === 'move') return !!t.move;
    if (kind === 'battle') return !!t.battle;
    return false;
  }
  function eventSubject(kind, meta) {
    const opts = { subject: (meta && (meta.prompt || meta.text || meta.title)) || '', region: meta && meta.region };
    const ctx = OD.artContext && OD.artContext.build ? OD.artContext.build(kind, opts) : { subject: opts.subject || 'a fantasy scene', context: '', sceneName: '' };
    return ctx;
  }
  function enqueue(kind, meta) {
    if (isGuest()) return { ok: false, skipped: true, reason: 'guest' };
    const c = cfg();
    if (!c.enabled) return { ok: false, skipped: true, reason: 'disabled' };
    if (!selected(kind, c)) return { ok: false, skipped: true, reason: 'not-selected' };
    const ctx = eventSubject(kind, meta || {});
    const key = kind + ':' + campaign() + ':' + ((meta && (meta.key || meta.sceneId)) || '') + ':' + (ctx.turn || 0);
    if (seen[key]) return { ok: false, skipped: true, reason: 'dup' };
    seen[key] = Date.now();
    if (queue.length >= MAX_QUEUE) queue.shift();
    queue.push({ kind: kind, meta: Object.assign({}, meta || {}, { ctx: ctx, campaign: campaign() }) });
    drain();
    return { ok: true, queued: true, key: key };
  }
  function drain() {
    if (busy || !queue.length) return;
    if (isGuest()) { queue = []; return; }
    busy = true;
    const item = queue.shift();
    const meta = item.meta, kind = item.kind, ctx = meta.ctx || {};
    const c = cfg();
    log('触发 ' + kind + '：' + (ctx.subject || '').slice(0, 60));
    if (!OD.artGen || !OD.artGen.generate) { busy = false; log('artGen 未加载', true); return drain(); }
    const prep = (OD.artPrompt && OD.artPrompt.refine)
      ? OD.artPrompt.refine({
        kind: 'scene', subject: ctx.subject, context: ctx.context, visual: ctx.visual,
        characters: ctx.characters, sceneName: ctx.sceneName,
        style: c.style, width: (meta.width || c.width), height: (meta.height || c.height),
        rating: c.rating, adultConfirmed: c.adultConfirmed, negative: c.negative
      })
      : Promise.resolve({ prompt: '', source: 'fallback' });
    prep.then(ref => {
      if (ref && ref.source) log('提示词：' + (ref.source === 'llm' ? 'LLM 精炼' : '回退') + (ref.error ? '（' + ref.error.slice(0, 80) + '）' : ''));
      return OD.artGen.generate({
        kind: 'scene', subject: ctx.subject, context: ctx.context,
        promptText: ref && ref.prompt, style: c.style,
        width: (meta.width || c.width), height: (meta.height || c.height),
        rating: c.rating, adultConfirmed: c.adultConfirmed, negative: (ref && ref.negative) || c.negative
      });
    }).then(r => {
      if (!r || !r.ok) { log('生成失败：' + ((r && (r.message || r.reason)) || 'unknown'), true); return null; }
      return OD.artGen.save(r.images, {
        campaign: meta.campaign, prompt: r.prompt, width: r.width, height: r.height,
        trigger: kind, turn: ctx.turn || 0, sceneId: ctx.regionId || '', sceneName: ctx.sceneName || ''
      }).then(s => {
        if (!s || !s.ok) { log('已生成但保存失败：' + ((s && (s.message || s.reason)) || 'unknown'), true); return null; }
        const out = {
          id: s.id, campaign: meta.campaign, prompt: r.prompt, width: r.width, height: r.height,
          createdAt: new Date().toISOString(), trigger: kind, turn: ctx.turn || 0,
          regionId: ctx.regionId || '', regionName: ctx.sceneName || '', npcId: meta.npcId || '', role: meta.role || ''
        };
        if (OD.artGallery && OD.artGallery.remember) { try { OD.artGallery.remember(out); } catch (e) {} }
        const delivery = meta.delivery || c.delivery || 'background';
        const surfaceOpts = { event: kind === 'battle' ? 'battle' : (meta.event || kind), delivery: delivery, opacity: c.bgOpacity, text: meta.text };
        if (OD.artSurface && OD.artSurface.deliver) { try { OD.artSurface.deliver(out, surfaceOpts); } catch (e) {} }
        if (OD.artNet && OD.artNet.publish) {
          try { OD.artNet.publish(out, (r.images && r.images[0] && r.images[0].bytes) || null); } catch (e) {}
        }
        log('已保存 ' + s.id + (delivery === 'dm' ? '（DM 图）' : '（背景）'));
        return out;
      });
    }).catch(e => { log('异常：' + String((e && e.message) || e), true); return null; })
      .then(() => { busy = false; setTimeout(drain, 0); });
  }
  function onMerge(s, resp, mergedText) {
    const c = cfg();
    if (isGuest() || !c.enabled) return Promise.resolve({ ok: false, skipped: true });
    if (c.triggers.everyMerge) return Promise.resolve(enqueue('merge', { text: (resp && resp.narrative) || mergedText || '', key: 'merge' }));
    if (c.triggers.story) return Promise.resolve(enqueue('story', { text: (resp && resp.narrative) || mergedText || '', key: 'story' }));
    return Promise.resolve({ ok: false, skipped: true });
  }
  function onMove(s, reg) {
    return Promise.resolve(enqueue('move', { region: reg, title: (reg && reg.name) || '', key: 'move:' + ((reg && reg.id) || '') }));
  }
  function onBattle(s, scene) {
    return Promise.resolve(enqueue('battle', { event: 'battle', title: 'battle', key: 'battle:' + Date.now() }));
  }
  function reset() { queue = []; busy = false; seen = {}; }
  return { enqueue: enqueue, onMerge: onMerge, onMove: onMove, onBattle: onBattle, reset: reset,
    selected: selected, campaign: campaign, isGuest: isGuest, _queue: () => queue.slice() };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artAuto;
