/* ==== srd-core.js · SRD 5.1 包读取（W5-16 运行时数据源） · 2026-11-15 ====
   只读 content-packs/srd-2014/*.json；不复制、不合并、不写盘。
   给 /api/srd 与未来的 codex/开团数据源提供唯一的文件层。 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KINDS = ['monsters', 'spells', 'items'];
function create(root) {
  root = path.resolve(root || path.join(__dirname, '..', 'content-packs', 'srd-2014'));
  function manifest() {
    try { return JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')); }
    catch (e) { return null; }
  }
  function read(kind) {
    if (KINDS.indexOf(kind) < 0) return { ok: false, reason: 'bad-kind' };
    try {
      const items = JSON.parse(fs.readFileSync(path.join(root, kind + '.json'), 'utf8'));
      return { ok: true, kind: kind, items: Array.isArray(items) ? items : [], count: (items || []).length };
    } catch (e) { return { ok: false, reason: 'read', message: String(e.message || e) }; }
  }
  function find(kind, id) {
    const r = read(kind);
    if (!r.ok) return r;
    const it = r.items.find(x => x && (String(x.id) === String(id) || String(x.name) === String(id)));
    return it ? { ok: true, item: it } : { ok: false, reason: 'notfound' };
  }
  function stats() {
    const out = { root: root, kinds: {}, manifest: manifest() };
    KINDS.forEach(k => {
      const r = read(k);
      out.kinds[k] = r.ok ? { count: r.count, bytes: fs.statSync(path.join(root, k + '.json')).size } : { error: r.reason };
    });
    return out;
  }
  return { root: root, KINDS: KINDS.slice(), manifest: manifest, read: read, find: find, stats: stats };
}
module.exports = { create: create, KINDS: KINDS };
