/* ==== content-core.js · 内容包文件层（R1） · 2026-12-06 ====
   根目录 data/packs/<id>/；只读列表与 manifest，不执行包内代码。
   安装/删除/启用后续补；先让生成器写出的 full-2014 能被游戏发现。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

function create(root) {
  root = path.resolve(root || path.join(__dirname, '..', 'data', 'packs'));
  function safeId(s) { return String(s || '').replace(/[^a-zA-Z0-9_.\u4e00-\u9fa5-]/g, '').slice(0, 100); }
  function dirs() {
    let names = [];
    try { names = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return []; }
    return names.filter(e => e.isDirectory() && !/^\.tmp-/.test(e.name)).map(e => e.name);
  }
  function manifest(id) {
    const safe = safeId(id);
    if (!safe || safe !== String(id)) return null;
    try { return JSON.parse(fs.readFileSync(path.join(root, safe, 'pack.json'), 'utf8')); }
    catch (e) { return null; }
  }
  function list() {
    const out = [];
    dirs().forEach(name => {
      const m = manifest(name);
      if (!m) return;
      let bytes = 0;
      try {
        (function walk(d) {
          fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.isFile()) bytes += fs.statSync(p).size;
          });
        })(path.join(root, name));
      } catch (e) {}
      out.push({
        id: m.id || name, name: m.name || name, kind: m.kind || 'content',
        version: m.version || 1, edition: m.edition || '',
        counts: m.counts || {}, bytes: bytes, dir: path.join(root, name),
        license: m.license || '', source: m.source || null
      });
    });
    return out;
  }
  return { root: root, list: list, manifest: manifest, safeId: safeId };
}
module.exports = { create: create };
