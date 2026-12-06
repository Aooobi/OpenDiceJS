/* ==== ai.js · 行为树框架 + 候选/校验（W9-01/03/04） · 2026-11-15 ====
   零 DOM、纯函数；不直接改 battle。先给 AI 一个可组合的骨架与单一收口：
     Selector / Sequence / Condition / Action / Inverter
     candidateIntents(ctx) -> 5~8 条带分数的意图
     validate(intent,ctx)  -> {ok,reason}
     plan(ctx)             -> 最高分合法意图；拒绝日志在 ctx.rejected
   battle 的六策略迁移/执行接线是 W9-02/05。
   ============================================================== */
'use strict';
var OD = window.OD || {};
OD.ai = (function () {
  const SUCCESS = 'success', FAILURE = 'failure', RUNNING = 'running';

  function action(fn, name) { return { type: 'action', name: name || fn.name || 'action', fn: fn }; }
  function condition(fn, name) { return { type: 'condition', name: name || fn.name || 'condition', fn: fn }; }
  function selector(children, name) { return { type: 'selector', name: name || 'selector', children: children || [] }; }
  function sequence(children, name) { return { type: 'sequence', name: name || 'sequence', children: children || [] }; }
  function invert(child, name) { return { type: 'invert', name: name || 'invert', child: child }; }
  function always(status) { return { type: 'always', status: status || SUCCESS }; }

  function tick(node, ctx) {
    if (!node) return FAILURE;
    if (node.type === 'action' || node.type === 'condition') {
      const r = node.fn(ctx);
      return r === undefined ? SUCCESS : (r === true ? SUCCESS : (r === false ? FAILURE : r));
    }
    if (node.type === 'always') return node.status;
    if (node.type === 'invert') {
      const r = tick(node.child, ctx);
      return r === SUCCESS ? FAILURE : (r === FAILURE ? SUCCESS : RUNNING);
    }
    if (node.type === 'sequence') {
      for (const c of node.children) { const r = tick(c, ctx); if (r !== SUCCESS) return r; }
      return SUCCESS;
    }
    if (node.type === 'selector') {
      for (const c of node.children) { const r = tick(c, ctx); if (r === SUCCESS) return SUCCESS; if (r === RUNNING) return RUNNING; }
      return FAILURE;
    }
    throw new Error('未知行为树节点：' + node.type);
  }

  const STRATEGIES = ['random', 'nearest', 'low-ac', 'low-hp', 'weak', 'downed'];
  function targetPool(enemies, ctx) {
    const es = (enemies || []).filter(e => e && !e.dead);
    const pool = ['random', 'nearest', 'low-ac', 'low-hp'];
    if ((ctx && ctx.disadvantaged && ctx.disadvantaged.length) || es.some(e => (e.tags || []).indexOf('tgt-adv') >= 0)) pool.push('weak');
    if ((ctx && ctx.downed && ctx.downed.length) || es.some(e => e.down)) pool.push('downed');
    return pool;
  }
  function selectTarget(strategy, self, enemies, opts) {
    opts = opts || {};
    const all = (enemies || []).filter(e => e && !e.dead);
    const standing = all.filter(e => !e.down);
    const list = strategy === 'downed' ? all.filter(e => e.down) : standing;
    if (!list.length) return null;
    const dist = e => Math.hypot((e.x || 0) - (self.x || 0), (e.y || 0) - (self.y || 0));
    const pick = arr => arr.length ? arr[0] : null;
    if (strategy === 'nearest') return pick(list.slice().sort((a, b) => dist(a) - dist(b)));
    if (strategy === 'low-ac') return pick(list.slice().sort((a, b) => (a.armorClass || 10) - (b.armorClass || 10)));
    if (strategy === 'low-hp') return pick(list.slice().sort((a, b) => (a.hp / Math.max(1, a.maxHp || 1)) - (b.hp / Math.max(1, b.maxHp || 1))));
    if (strategy === 'weak') return pick((opts.disadvantaged || list.filter(e => (e.tags || []).indexOf('tgt-adv') >= 0)).slice().sort((a, b) => dist(a) - dist(b)));
    if (strategy === 'downed') return pick((opts.downed || list.filter(e => e.down)).slice().sort((a, b) => dist(a) - dist(b)));
    const rng = opts.rng || Math.random;
    return list[Math.floor(rng() * list.length) % list.length];
  }

  function dist(a, b) { return Math.hypot((a.x || 0) - (b.x || 0), (a.y || 0) - (b.y || 0)); }
  function candidateIntents(ctx) {
    const self = ctx.self || {};
    const targets = (ctx.targets || []).filter(t => t && !t.dead);
    const out = [];
    targets.forEach(t => {
      const d = dist(self, t);
      out.push({ type: 'attack', targetId: t.id, score: 100 - d / Math.max(1, ctx.cell || 46), reason: '可攻击' });
      out.push({ type: 'move', targetId: t.id, score: 60 - d / Math.max(1, ctx.cell || 46), reason: '接近目标' });
    });
    out.push({ type: 'flee', score: (self.hp || 1) <= (ctx.fleeHp || 0) ? 90 : 10, reason: '低血撤退' });
    out.push({ type: 'wait', score: 1, reason: '无事可做' });
    return out.sort((a, b) => b.score - a.score);
  }

  function validate(intent, ctx) {
    if (!intent || !intent.type) return { ok: false, reason: 'no-intent' };
    ctx = ctx || {};
    if (ctx.canAct === false && intent.type !== 'wait') return { ok: false, reason: 'no-action' };
    if (intent.type === 'wait') return { ok: true };
    if (intent.type === 'flee') return { ok: true };
    const target = (ctx.targets || []).find(t => t && t.id === intent.targetId);
    if (!target) return { ok: false, reason: 'no-target' };
    if (target.dead) return { ok: false, reason: 'target-dead' };
    if (intent.type === 'attack') {
      if (ctx.range != null && dist(ctx.self || {}, target) > ctx.range) return { ok: false, reason: 'out-of-range' };
      if (ctx.lineBlocked && ctx.lineBlocked(ctx.self || {}, target)) return { ok: false, reason: 'line-blocked' };
    }
    if (intent.type === 'move') {
      if (target.down) return { ok: false, reason: 'target-down' };
      if (ctx.cellBlocked && ctx.cellBlocked(target.x, target.y)) return { ok: false, reason: 'cell-blocked' };
    }
    return { ok: true };
  }

  function plan(ctx) {
    const rejected = [];
    const cands = candidateIntents(ctx || {});
    for (const c of cands) {
      const v = validate(c, ctx || {});
      if (v.ok) return { ok: true, intent: c, rejected: rejected };
      rejected.push({ intent: c, reason: v.reason });
    }
    return { ok: false, intent: null, rejected: rejected };
  }
  /* W9-05：执行层适配器——只把已校验的 intent 交给 battle 的同一组动作回调；
     不在这里实现移动/攻击规则。handlers = { attack(target,intent), move(target,intent), flee(), wait() }。 */
  function execute(intent, ctx, handlers) {
    const v = validate(intent, ctx || {});
    if (!v.ok) return { ok: false, reason: v.reason };
    const h = handlers || {};
    try {
      if (intent.type === 'wait') { if (h.wait) h.wait(intent); return { ok: true, type: 'wait' }; }
      if (intent.type === 'flee') { if (h.flee) h.flee(intent); return { ok: true, type: 'flee' }; }
      const target = (ctx && ctx.targets ? ctx.targets : []).find(t => t && t.id === intent.targetId);
      if (!target) return { ok: false, reason: 'no-target' };
      const fn = h[intent.type];
      if (!fn) return { ok: false, reason: 'no-handler' };
      fn(target, intent);
      return { ok: true, type: intent.type, target: target.id };
    } catch (e) {
      return { ok: false, reason: 'handler-error', error: String((e && e.message) || e) };
    }
  }

  /* ---------------- W9-06：LLM 只挑不编的协议（纯逻辑；真正请求/超时在 llm.js/battle） ---------------- */
  function validCandidates(ctx) {
    return candidateIntents(ctx || {}).filter(c => validate(c, ctx || {}).ok).slice(0, 8);
  }
  function choicePrompt(ctx) {
    const cs = validCandidates(ctx);
    const list = cs.map((c, i) => ({ id: 'c' + i, type: c.type, targetId: c.targetId || '', score: c.score, reason: c.reason }));
    return {
      candidates: list,
      text: '只从下列候选中选一个，返回 JSON {"choice":"cN"}，不要编造目标：\n' +
        list.map(x => x.id + ' ' + x.type + (x.targetId ? ' ' + x.targetId : '') + '（' + x.reason + '）').join('\n')
    };
  }
  function parseChoice(raw, ctx) {
    let obj = raw;
    if (typeof raw === 'string') {
      const s = raw.trim();
      try { obj = JSON.parse(s); } catch (e) {
        const m = s.match(/\{[^{}]*"choice"\s*:\s*"([^"]+)"[^{}]*\}/);
        if (!m) return { ok: false, reason: 'not-json' };
        obj = { choice: m[1] };
      }
    }
    if (!obj || typeof obj !== 'object') return { ok: false, reason: 'not-object' };
    const id = String(obj.choice == null ? '' : obj.choice);
    if (!/^c[0-9]+$/.test(id)) return { ok: false, reason: 'bad-id' };
    const idx = parseInt(id.slice(1), 10);
    const cs = validCandidates(ctx);
    const c = cs[idx];
    if (!c) return { ok: false, reason: 'not-candidate' };
    const v = validate(c, ctx || {});
    if (!v.ok) return { ok: false, reason: v.reason };
    return { ok: true, id: id, intent: c };
  }
  function chooseOrFallback(raw, ctx) {
    const p = parseChoice(raw, ctx);
    if (p.ok) return p;
    const f = plan(ctx || {});
    return { ok: f.ok, id: null, intent: f.intent, fallback: true, reason: p.reason };
  }

  /** W9-06：真正发起 LLM 选择（只让它在候选里挑），带超时/非法输出回落本地 plan。 */
  function chooseWithLLM(ctx, opts) {
    opts = opts || {};
    ctx = ctx || {};
    const fallback = (reason) => {
      const f = plan(ctx);
      return { ok: f.ok, intent: f.intent, fallback: true, source: 'local', reason: reason };
    };
    const chat = opts.chat || (OD.llm && OD.llm.chat);
    if (typeof chat !== 'function') return Promise.resolve(fallback('llm-unavailable'));
    const p = choicePrompt(ctx);
    if (!p.candidates.length) return Promise.resolve(fallback('no-candidates'));
    const timeoutMs = Math.max(0, Number(opts.timeoutMs) || 5000);
    let timer = null;
    const request = Promise.resolve().then(() => chat([
      { role: 'system', content: '你是战术选择器；只输出 JSON {"choice":"cN"}，不要解释、不要编造。' },
      { role: 'user', content: p.text }
    ], { tag: 'AI 选择', maxTokens: 40, signal: opts.signal })).then(raw => {
      const r = chooseOrFallback(raw, ctx);
      return { ok: r.ok, intent: r.intent, fallback: !!r.fallback, source: r.fallback ? 'local' : 'llm', reason: r.reason };
    }).catch(e => fallback('error:' + String((e && e.message) || e)));
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => resolve(fallback('timeout')), timeoutMs);
    });
    return Promise.race([request, timeout]).then(r => { if (timer) clearTimeout(timer); return r; },
      e => { if (timer) clearTimeout(timer); return fallback('error'); });
  }

  return { SUCCESS, FAILURE, RUNNING, action, condition, selector, sequence, invert, always, tick,
    STRATEGIES, targetPool, selectTarget, candidateIntents, validate, plan, execute,
    validCandidates, choicePrompt, parseChoice, chooseOrFallback, chooseWithLLM };
})();
