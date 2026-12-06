/* ==== dossier.js · NPC DNA 数据模型 + 事件规则（W11-01/02） · 2026-11-15 ====
   纯数据层：dossier 与存档解耦；不读 DOM、不发 LLM。
   事件 7 类：met/helped/harmed/betrayed/gift/threat/combat。
   后续 W11-03 摘要 / W11-04 注入 / W11-05 UI 再接。
   ============================================================== */
'use strict';
var OD = window.OD || {};
OD.dossier = (function () {
  const VERSION = 1;
  const EVENT_TYPES = ['met', 'helped', 'harmed', 'betrayed', 'gift', 'threat', 'combat'];
  const EFFECT = {
    met:      { attitude: 2,  trust: 0,  fear: 0 },
    helped:   { attitude: 10, trust: 8,  fear: 0 },
    harmed:   { attitude: -15, trust: -10, fear: 5 },
    betrayed: { attitude: -30, trust: -25, fear: 0 },
    gift:     { attitude: 12, trust: 5,  fear: 0 },
    threat:   { attitude: -12, trust: -5, fear: 20 },
    combat:   { attitude: -8, trust: -5, fear: 10 }
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

  function empty(npc) {
    return {
      version: VERSION,
      npcId: String((npc && (npc.id || npc.npcId)) || ''),
      name: String((npc && npc.name) || ''),
      known: false,
      attitude: 50,
      trust: 0,
      fear: 0,
      tags: [],
      events: [],
      notes: [],
      interactions: 0,
      lastSeen: '',
      summary: '',
      summaryAt: ''
    };
  }
  function normalize(d, npc) {
    const base = empty(npc || d || {});
    if (!d || typeof d !== 'object') return base;
    base.npcId = String(d.npcId || d.id || base.npcId || '');
    base.name = String(d.name || base.name || '');
    base.known = d.known === true;
    base.attitude = clamp(num(d.attitude, 50), -100, 100);
    base.trust = clamp(num(d.trust, 0), -100, 100);
    base.fear = clamp(num(d.fear, 0), 0, 100);
    base.interactions = Math.max(0, Math.floor(num(d.interactions, 0)));
    base.lastSeen = String(d.lastSeen || '');
    base.summary = String(d.summary || '').slice(0, 280);
    base.summaryAt = String(d.summaryAt || '');
    base.tags = Array.isArray(d.tags) ? Array.from(new Set(d.tags.map(String).filter(Boolean))).slice(0, 30) : [];
    base.notes = Array.isArray(d.notes) ? Array.from(new Set(d.notes.map(String).filter(Boolean))).slice(0, 30) : [];
    base.events = Array.isArray(d.events) ? d.events.filter(e => e && EVENT_TYPES.indexOf(e.type) >= 0).slice(-50) : [];
    return base;
  }
  function apply(d, ev) {
    const out = normalize(d);
    if (!ev || EVENT_TYPES.indexOf(ev.type) < 0) return out;
    const e = EFFECT[ev.type];
    out.attitude = clamp(out.attitude + e.attitude, -100, 100);
    out.trust = clamp(out.trust + e.trust, -100, 100);
    out.fear = clamp(out.fear + e.fear, 0, 100);
    out.interactions += 1;
    out.known = true;
    if (ev.at) out.lastSeen = String(ev.at);
    if (ev.note) out.notes = out.notes.concat(String(ev.note).slice(0, 200)).slice(-30);
    out.events = out.events.concat({ type: ev.type, note: String(ev.note || '').slice(0, 200), at: String(ev.at || '') }).slice(-50);
    return out;
  }
  function feed(d, events) {
    return (events || []).reduce((cur, ev) => apply(cur, ev), normalize(d));
  }
  function merge(a, b) {
    const x = normalize(a), y = normalize(b);
    const pick = (k) => (b && Object.prototype.hasOwnProperty.call(b, k) ? y[k] : x[k]);
    return {
      version: VERSION,
      npcId: y.npcId || x.npcId,
      name: y.name || x.name,
      known: !!(x.known || y.known),
      attitude: clamp(pick('attitude'), -100, 100),
      trust: clamp(pick('trust'), -100, 100),
      fear: clamp(pick('fear'), 0, 100),
      interactions: Math.max(x.interactions, y.interactions),
      lastSeen: y.lastSeen || x.lastSeen,
      tags: Array.from(new Set(x.tags.concat(y.tags))).slice(0, 30),
      notes: x.notes.concat(y.notes).slice(-30),
      events: x.events.concat(y.events).sort((p, q) => String(p.at || '').localeCompare(String(q.at || ''))).slice(-50)
    };
  }
  function note(d, text) {
    const x = normalize(d);
    const t = String(text == null ? '' : text).trim().slice(0, 200);
    if (t) { x.notes = x.notes.concat(t).slice(-30); x.known = true; }
    return x;
  }
  function summary(d, maxChars) {
    const x = normalize(d);
    if (!x.known) return '';
    const tags = x.tags.length ? '；标签：' + x.tags.join('、') : '';
    const notes = x.notes.length ? '；近况：' + x.notes.slice(-3).join(' / ') : '';
    const s = x.name + '（态度 ' + x.attitude + '，信任 ' + x.trust + '，恐惧 ' + x.fear + tags + notes + '）';
    return s.slice(0, maxChars || 600);
  }
  /** W11-04：给提示词的短块；只取 known，按 maxChars 硬截断（600 字符 ≈ 安全预算）。 */
  function promptBlock(list, maxChars) {
    const max = Math.max(0, Math.round(maxChars == null ? 600 : maxChars));
    const parts = (list || []).map(d => summary(d, 240)).filter(Boolean);
    if (!parts.length) return '';
    return parts.join('；').slice(0, max);
  }
  /* W11-03：LLM 摘要器接口（纯逻辑；实际请求/冷却由调用方做）。 */
  function summaryPrompt(d) {
    const x = normalize(d);
    return '把下面这个 NPC 的近期互动压缩成 1 句中文印象（≤80 字），只返回 JSON {"summary":"..."}，不要编造事件：\n' +
      '名字：' + x.name + '\n态度/信任/恐惧：' + x.attitude + '/' + x.trust + '/' + x.fear + '\n' +
      '最近事件：' + x.events.slice(-8).map(e => e.type + (e.note ? '：' + e.note : '')).join('；');
  }
  function parseSummary(raw) {
    let obj = raw;
    if (typeof raw === 'string') {
      const s = raw.trim();
      try { obj = JSON.parse(s); } catch (e) {
        const m = s.match(/\{[^{}]*"summary"\s*:\s*"([^"]*)"[^{}]*\}/);
        if (!m) return { ok: false, reason: 'not-json' };
        obj = { summary: m[1] };
      }
    }
    const text = obj && typeof obj.summary === 'string' ? obj.summary.trim() : '';
    if (!text) return { ok: false, reason: 'empty' };
    return { ok: true, summary: text.slice(0, 280) };
  }
  /** W11-03：真正发起一次 LLM 摘要；冷却/未启用/解析失败都返回原因，不抛。 */
  function requestSummary(d, opts) {
    opts = opts || {};
    const x = normalize(d);
    if (!canSummarize(x.summaryAt, opts.now || Date.now(), opts.minMs)) return Promise.resolve({ ok: false, reason: 'cooldown' });
    if (!OD.llm || !OD.llm.chat) return Promise.resolve({ ok: false, reason: 'llm-unavailable' });
    let p;
    try { p = OD.llm.chat([{ role: 'user', content: summaryPrompt(x) }], { tag: 'NPC 摘要', maxTokens: 200, profile: 'structured' }); }
    catch (e) { return Promise.resolve({ ok: false, reason: 'error', error: String(e.message || e) }); }
    return Promise.resolve(p).then(raw => {
      const r = parseSummary(raw);
      return r.ok ? { ok: true, summary: r.summary, at: new Date(opts.now || Date.now()).toISOString() } : r;
    }).catch(e => ({ ok: false, reason: 'error', error: String((e && e.message) || e) }));
  }
  function canSummarize(lastAt, now, minMs) {
    const gap = minMs == null ? 6 * 3600 * 1000 : minMs;
    if (!lastAt) return true;
    const a = new Date(lastAt).getTime(), b = new Date(now || Date.now()).getTime();
    if (!isFinite(a) || !isFinite(b)) return true;
    return b - a >= gap;
  }
  return { VERSION, EVENT_TYPES, EFFECT, empty, normalize, apply, feed, merge, summary, note, promptBlock,
    summaryPrompt, parseSummary, canSummarize, requestSummary };
})();
