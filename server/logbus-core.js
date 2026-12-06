/* ============================================================
   logbus-core.js · 常驻结构化日志总线（2026-10-17 转型 M0）
   ------------------------------------------------------------
   ⚠ 控制台页**默认不打开**，但服务端必须始终记录：
     · 环形缓冲（SSE 回放 / 最近 2000 条）；
     · JSONL 文件是**完整历史**：logs/server-<session>.jsonl（8MB 分卷）；
     · game 标记（页面 hello 写入）让控制台默认从“本局开局”读起。
   条目：{ seq, ts, level, tag, text, meta? }
   tag: server/room/http/data/music/llm/client/game/transfer/relay
   纯逻辑（只依赖 fs/path），HTTP/SSE 胶水在 server.js；单测 js/test/logbus-core.test.js。
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_ENTRY = 2 * 1024 * 1024;
const MAX_FILE = 8 * 1024 * 1024;
const RING = 2000;

function pad(n) { return (n < 10 ? '0' : '') + n; }
function stamp(d) {
  const t = d || new Date();
  return String(t.getFullYear()) + pad(t.getMonth() + 1) + pad(t.getDate()) + '-' +
    pad(t.getHours()) + pad(t.getMinutes()) + pad(t.getSeconds());
}

/** 脱敏：API Key / Authorization（日志可能被分享/进控制台） */
function redact(text) {
  return String(text == null ? '' : text)
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, 'sk-***')
    .replace(/(Authorization\s*:\s*Bearer\s+)[^\s]+/gi, '$1***');
}

/** 日志保留（2026-10-17 转型 M4）：只清**服务自己的**结构化日志（server-*.jsonl、*-llm.log），
    按"超过 retainDays 天"或"超过 maxFiles 份"（先删最旧）回收；别的日志（battle-flow 等）不动。
    返回 { deleted, bytes }。 */
function prune(dir, opts) {
  const o = opts || {};
  const days = Math.max(1, Number(o.retainDays) || 30);
  const maxFiles = Math.max(10, Number(o.maxFiles) || 200);
  const cutoff = Date.now() - days * 86400000;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return { deleted: 0, bytes: 0 }; }
  const mine = names.filter(f => /^server-[0-9A-Za-z_.-]+\.jsonl$/.test(f) || /llm.*\.log$/i.test(f))
    .map(f => { const p = path.join(dir, f); let st = null; try { st = fs.statSync(p); } catch (e) { st = null; } return st ? { f: f, p: p, mtime: st.mtimeMs, size: st.size } : null; })
    .filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime);
  const doomed = new Set();
  mine.forEach((x, i) => { if (x.mtime < cutoff || i >= maxFiles) doomed.add(x); });
  let deleted = 0, bytes = 0;
  doomed.forEach(x => { try { fs.unlinkSync(x.p); deleted++; bytes += x.size; } catch (e) { /* ignore */ } });
  return { deleted: deleted, bytes: bytes };
}

function createBus(opts) {
  const o = opts || {};
  const dir = o.dir || path.resolve(__dirname, '..', 'logs');
  const session = String(o.session || stamp());
  const maxEntry = Math.max(1024, o.maxEntry || MAX_ENTRY);
  const maxFile = Math.max(4096, o.maxFile || MAX_FILE);
  const ringMax = Math.max(10, o.ring || RING);
  const base = path.join(dir, 'server-' + session);
  let part = 1;
  let file = base + '.jsonl';
  let seq = 0;
  const ring = [];
  const subs = new Set();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* 目录不可写时仍保留内存环 */ }
  try { prune(dir, { retainDays: o.retainDays, maxFiles: o.maxFiles }); } catch (e) { /* 清理失败不影响服务 */ }

  function fileFor(p) { return base + (p > 1 ? '.' + p : '') + '.jsonl'; }
  function sizeOf(f) { try { return fs.statSync(f).size; } catch (e) { return 0; } }

  function push(level, tag, text, meta) {
    const rec = {
      seq: ++seq,
      ts: new Date().toISOString(),
      level: String(level || 'info'),
      tag: String(tag || 'server'),
      text: redact(text).slice(0, maxEntry)
    };
    if (meta && typeof meta === 'object') { try { rec.meta = JSON.parse(JSON.stringify(meta)); } catch (e) { /* ignore */ } }
    ring.push(rec);
    if (ring.length > ringMax) ring.shift();
    try {
      if (sizeOf(file) > maxFile) { part++; file = fileFor(part); }
      fs.appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8');
    } catch (e) { /* 落盘失败不影响控制台/内存 */ }
    subs.forEach(fn => { try { fn(rec); } catch (e) { /* ignore */ } });
    return rec;
  }

  function tail(since, limit) {
    const from = Number(since) || 0;
    const n = Math.max(1, Math.min(2000, Number(limit) || 500));
    const arr = ring.filter(r => r.seq > from);
    return { entries: arr.slice(-n), lastSeq: seq, session: session };
  }

  function sessionFiles(sid) {
    const id = String(sid || session);
    let files = [];
    try {
      files = fs.readdirSync(dir).filter(f => new RegExp('^server-' + id.replace(/[^A-Za-z0-9_-]/g, '') + '(\\.\\d+)?\\.jsonl$').test(f));
    } catch (e) { files = []; }
    return files.sort((a, b) => {
      const na = parseInt((/\.(\d+)\.jsonl$/.exec(a) || [0, 1])[1], 10);
      const nb = parseInt((/\.(\d+)\.jsonl$/.exec(b) || [0, 1])[1], 10);
      return na - nb;
    }).map(f => path.join(dir, f));
  }

  function readAll(sid) {
    const out = [];
    sessionFiles(sid).forEach(f => {
      let raw = '';
      try { raw = fs.readFileSync(f, 'utf8'); } catch (e) { return; }
      raw.split('\n').forEach(line => {
        if (!line.trim()) return;
        try { out.push(JSON.parse(line)); } catch (e) { /* 跳过坏行 */ }
      });
    });
    out.sort((a, b) => (a.seq || 0) - (b.seq || 0));
    return out;
  }

  /** 历史（默认从最近一条 game 标记开始；无标记从会话开头）。分页：offset/limit。 */
  function history(q) {
    const o2 = q || {};
    const sid = String(o2.session || session);
    const all = readAll(sid);
    let start = 0;
    if (o2.from === 'game') {
      for (let i = all.length - 1; i >= 0; i--) { if (all[i] && all[i].tag === 'game') { start = i; break; } }
    }
    const offset = Math.max(0, Number(o2.offset) || 0);
    const limit = Math.max(1, Math.min(5000, Number(o2.limit) || 2000));
    const from = start + offset;
    return {
      entries: all.slice(from, from + limit),
      total: all.length,
      start: start,
      offset: offset,
      limit: limit,
      lastSeq: all.length ? (all[all.length - 1].seq || 0) : 0,
      session: sid
    };
  }

  /** 会话列表（控制台切“更早会话”） */
  function sessions() {
    let names = [];
    try { names = fs.readdirSync(dir).filter(f => /^server-.*\.jsonl$/.test(f)); } catch (e) { names = []; }
    const map = new Map();
    names.forEach(f => {
      const m = /^server-(.+?)(?:\.(\d+))?\.jsonl$/.exec(f);
      if (!m) return;
      const sid = m[1];
      const cur = map.get(sid) || { session: sid, files: 0, bytes: 0, updatedAt: 0 };
      cur.files++;
      try { const st = fs.statSync(path.join(dir, f)); cur.bytes += st.size; cur.updatedAt = Math.max(cur.updatedAt, st.mtimeMs); } catch (e) { /* ignore */ }
      map.set(sid, cur);
    });
    return Array.from(map.values()).map(s => Object.assign(s, { current: s.session === session }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    subs.add(fn);
    return function () { subs.delete(fn); };
  }

  return {
    push, tail, history, sessions, subscribe, redact,
    session: session, dir: dir, file: function () { return file; },
    seq: function () { return seq; },
    close: function () { subs.clear(); }
  };
}

module.exports = { createBus, prune, redact, stamp, MAX_ENTRY, MAX_FILE, RING };
