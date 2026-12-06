/* ==== pack-core.js · .odpack 服务端安装（W5-17） · 2026-11-15 ====
   接收字节 → unpack.inspectBuffer 校验 → 临时文件 → unpack.extract 原子解包。
   根目录 = data/books/packs/<bookId>/；不认任何未通过 manifest 校验的包。 */
'use strict';
const fs = require('fs');
const path = require('path');
const unpack = require('../js/tools/lib/adventure/unpack.js');

function create(root) {
  root = path.resolve(root || path.join(__dirname, '..', 'data', 'books', 'packs'));
  function safeId(s) { return String(s || '').replace(/[^a-zA-Z0-9_.\u4e00-\u9fa5-]/g, '').slice(0, 100); }
  function list() {
    let names = [];
    try { names = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return []; }
    return names.filter(e => e.isDirectory() && !/^\.tmp-/.test(e.name)).map(e => {
      try {
        const b = JSON.parse(fs.readFileSync(path.join(root, e.name, 'book.json'), 'utf8'));
        return { id: b.id || e.name, name: b.name || e.name, tier: b.tier || '', dir: path.join(root, e.name) };
      } catch (err) { return null; }
    }).filter(Boolean);
  }
  function install(gz, opts) {
    opts = opts || {};
    let info;
    try { info = unpack.inspectBuffer(gz); } catch (e) { return { ok: false, reason: 'invalid', message: String(e.message || e) }; }
    const id = safeId(info.manifest.id);
    if (!id) return { ok: false, reason: 'bad-id' };
    if (opts.blocklist && opts.blocklist.indexOf(id) >= 0) return { ok: false, reason: 'blocked' };
    const target = path.join(root, id);
    if (fs.existsSync(target) && !opts.force) return { ok: false, reason: 'exists', id: id };
    fs.mkdirSync(root, { recursive: true });
    const tmp = path.join(root, '.tmp-' + id + '-' + process.pid + '.odpack');
    try {
      fs.writeFileSync(tmp, gz);
      const r = unpack.extract(tmp, target, { force: true });
      /* unpack 覆盖时会留 <id>.bak-*；安装成功即清掉，避免画廊/列表看到旧副本。 */
      try {
        fs.readdirSync(root).filter(n => n.indexOf(id + '.bak-') === 0).forEach(n => fs.rmSync(path.join(root, n), { recursive: true, force: true }));
      } catch (e) {}
      try { fs.copyFileSync(tmp, path.join(root, id + '.odpack')); } catch (e) {}
      return { ok: true, id: r.id, name: r.name, tier: r.tier, files: r.files, dir: target };
    } catch (e) {
      return { ok: false, reason: 'extract', message: String(e.message || e) };
    } finally {
      try { fs.unlinkSync(tmp); } catch (e) {}
    }
  }
  function file(id) {
    const safe = safeId(id);
    if (!safe || safe !== String(id)) return { ok: false, reason: 'bad-id' };
    const f = path.join(root, safe + '.odpack');
    try { return { ok: true, path: f, bytes: fs.readFileSync(f) }; }
    catch (e) { return { ok: false, reason: 'notfound' }; }
  }
  function remove(id) {
    const safe = safeId(id);
    if (!safe || safe !== String(id)) return { ok: false, reason: 'bad-id' };
    const target = path.join(root, safe);
    if (!fs.existsSync(target)) return { ok: false, reason: 'notfound' };
    try {
      fs.rmSync(target, { recursive: true, force: true });
      try { fs.unlinkSync(path.join(root, safe + '.odpack')); } catch (e) {}
      return { ok: true };
    }
    catch (e) { return { ok: false, reason: 'remove', message: String(e.message || e) }; }
  }
  return { root: root, list: list, install: install, remove: remove, file: file, MAX_PACK: unpack.MAX_PACK || 80 * 1024 * 1024 };
}
module.exports = { create: create };
