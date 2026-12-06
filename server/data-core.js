/* ============================================================
   data-core.js · 本机游戏数据文件层（2026-10-17 转型 M1）
   ------------------------------------------------------------
   根目录 = <项目根>/data；所有路径都是 §data/§ 下的相对路径（.json）。
   安全：逐段白名单；只允许 data/ 之下；不收绝对路径/..。
   写入：tmp → rename，覆盖前留 .bak；读坏回退 .bak。
   API：read/write/del/list/boot/batch/usage/backup/inventory。
   纯逻辑（fs/path），HTTP 胶水在 server.js，单测 js/test/data-core.test.js。
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const ID_RE = /^[A-Za-z0-9_.-]{1,80}$/;
const MAX_FILE = 64 * 1024 * 1024;
const MAX_BOOT = 128 * 1024 * 1024;
const bad = reason => { const e = new Error(reason); e.code = 'EBADDATA'; return e; };
function safePath(p) {
  const s = String(p == null ? '' : p).replace(/\\/g, '/');
  const parts = s.split('/').filter(Boolean);
  if (!parts.length) throw bad('empty-path');
  parts.forEach(seg => {
    if (seg === '.' || seg === '..' || !ID_RE.test(seg)) throw bad('bad-path');
  });
  if (!/\.json$/.test(parts[parts.length - 1])) throw bad('not-json');
  return parts.join('/');
}
function dataRoot(root) { return path.join(root || path.resolve(__dirname, '..'), 'data'); }
function fileFor(root, p) { return path.join(dataRoot(root), safePath(p)); }
function ensure(dir) { fs.mkdirSync(dir, { recursive: true }); }

function write(root, p, value) {
  const rel = safePath(p);
  const f = fileFor(root, rel);
  let str;
  try { str = JSON.stringify(value); } catch (e) { return { ok: false, reason: 'json' }; }
  const bytes = Buffer.byteLength(str, 'utf8');
  if (bytes > MAX_FILE) return { ok: false, reason: 'too-big', bytes: bytes, max: MAX_FILE };
  try {
    ensure(path.dirname(f));
    if (fs.existsSync(f)) { try { fs.copyFileSync(f, f + '.bak'); } catch (e) { /* ignore */ } }
    fs.writeFileSync(f + '.tmp', str, 'utf8');
    fs.renameSync(f + '.tmp', f);
    return { ok: true, path: rel, bytes: bytes };
  } catch (e) {
    return { ok: false, reason: 'disk', message: String((e && e.message) || e) };
  }
}
function read(root, p) {
  const rel = safePath(p);
  const f = fileFor(root, rel);
  const tryOne = file => {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      return { ok: true, path: rel, value: JSON.parse(raw), recovered: file !== f };
    } catch (e) { return null; }
  };
  const a = tryOne(f); if (a) return a;
  const b = tryOne(f + '.bak'); if (b) return b;
  return { ok: false, reason: 'notfound', path: rel };
}
function del(root, p) {
  const rel = safePath(p);
  const f = fileFor(root, rel);
  try { fs.unlinkSync(f); } catch (e) { /* 不在也算成功 */ }
  try { fs.unlinkSync(f + '.bak'); } catch (e) { /* ignore */ }
  try { fs.unlinkSync(f + '.tmp'); } catch (e) { /* ignore */ }
  return { ok: true, path: rel };
}

function walk(root, dir, out) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  ents.forEach(d => {
    const full = path.join(dir, d.name);
    const rel = path.relative(root, full).replace(/\\/g, '/');
    if (d.name === 'backups' || d.name.endsWith('.tmp') || d.name.endsWith('.bak')) return;
    if (d.isDirectory()) { walk(root, full, out); return; }
    if (!/\.json$/.test(d.name)) return;
    let size = 0, mtime = 0;
    try { const st = fs.statSync(full); size = st.size; mtime = st.mtimeMs; } catch (e) { /* ignore */ }
    out.push({ path: rel, size: size, mtime: mtime });
  });
}
function list(root) {
  const out = [];
  walk(dataRoot(root), dataRoot(root), out);
  return out.sort((a, b) => a.path < b.path ? -1 : 1);
}
function boot(root) {
  const idx = list(root);
  const total = idx.reduce((n, x) => n + x.size, 0);
  if (total > MAX_BOOT) return { ok: false, reason: 'too-big', bytes: total, max: MAX_BOOT, index: idx };
  const files = {}; const errors = [];
  idx.forEach(x => {
    const r = read(root, x.path);
    if (r.ok) files[x.path] = r.value;
    else errors.push({ path: x.path, reason: r.reason });
  });
  return { ok: true, files: files, index: idx, errors: errors, bytes: total, root: dataRoot(root) };
}
function batch(root, body) {
  const b = body || {};
  const written = [], failed = [];
  const writes = b.writes || {};
  Object.keys(writes).forEach(p => {
    const r = write(root, p, writes[p]);
    if (r.ok) written.push(r.path); else failed.push({ path: p, reason: r.reason || 'error' });
  });
  (b.deletes || []).forEach(p => { try { del(root, p); written.push('-' + p); } catch (e) { failed.push({ path: p, reason: 'bad-path' }); } });
  return { ok: failed.length === 0, written: written, failed: failed };
}
function usage(root) {
  const idx = list(root);
  let free = 0;
  try { const s = fs.statfsSync(dataRoot(root)); free = s.bavail * s.bsize; } catch (e) { free = 0; }
  return { bytes: idx.reduce((n, x) => n + x.size, 0), files: idx.length, free: free, root: dataRoot(root) };
}
function copyDir(src, dst, filter) {
  if (!fs.existsSync(src)) return 0;
  let n = 0;
  const walkCopy = (s, d) => {
    ensure(d);
    fs.readdirSync(s, { withFileTypes: true }).forEach(e => {
      const sp = path.join(s, e.name), dp = path.join(d, e.name);
      if (filter && !filter(sp, e)) return;
      if (e.isDirectory()) walkCopy(sp, dp);
      else { try { fs.copyFileSync(sp, dp); n++; } catch (err) { /* ignore */ } }
    });
  };
  walkCopy(src, dst);
  return n;
}
function backup(root, projectRoot) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dataRoot(root), 'backups', stamp);
  ensure(dest);
  const manifest = { stamp: stamp, at: new Date().toISOString(), files: {} };
  const dr = dataRoot(root);
  manifest.files.data = copyDir(dr, path.join(dest, 'data'), (p, e) => e.name !== 'backups');
  const pr = projectRoot || path.resolve(__dirname, '..');
  manifest.files.worlds = copyDir(path.join(pr, 'worlds'), path.join(dest, 'worlds'));
  manifest.files.bgm = copyDir(path.join(pr, 'bgm'), path.join(dest, 'bgm'));
  try { fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8'); } catch (e) { /* ignore */ }
  return { ok: true, dir: dest, manifest: manifest };
}
function tree(dir) {
  let files = 0, bytes = 0;
  const walkT = d => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    ents.forEach(e => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walkT(p);
      else { files++; try { bytes += fs.statSync(p).size; } catch (err) { /* ignore */ } }
    });
  };
  walkT(dir);
  return { files: files, bytes: bytes };
}
function inventory(root, projectRoot) {
  const pr = projectRoot || path.resolve(__dirname, '..');
  return {
    data: usage(root),
    worlds: tree(path.join(pr, 'worlds')),
    bgm: tree(path.join(pr, 'bgm')),
    images: tree(path.join(pr, 'images'))
  };
}

/* ---------------- 备份列表 / 恢复 / 无引用档案回收（2026-10-17 转型 M4） ---------------- */
const BACKUP_RE = /^[0-9A-Za-z._-]{1,80}$/;
function backups(root) {
  const dir = path.join(dataRoot(root), 'backups');
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch (e) { names = []; }
  const list2 = names.filter(n => BACKUP_RE.test(n) && n.indexOf('..') < 0).map(name => {
    const d = path.join(dir, name);
    let manifest = null;
    try { manifest = JSON.parse(fs.readFileSync(path.join(d, 'manifest.json'), 'utf8')); } catch (e) { manifest = null; }
    const t = tree(d);
    return { name: name, at: (manifest && manifest.at) || null, bytes: t.bytes, files: t.files,
      counts: manifest && manifest.files ? manifest.files : null };
  });
  list2.sort((a, b) => (a.name < b.name ? 1 : -1));   // 时间戳命名 ⇒ 倒序 = 最新在前
  return { ok: true, backups: list2, dir: dir };
}
/** 用某个备份覆盖 data/ + worlds/ + bgm/。**恢复前先自动备份当前状态**（safety），失败不半途覆盖。 */
function restore(root, projectRoot, name) {
  const n = String(name == null ? '' : name);
  if (!BACKUP_RE.test(n) || n.indexOf('..') >= 0) return { ok: false, reason: 'bad-name' };
  const src = path.join(dataRoot(root), 'backups', n);
  if (!fs.existsSync(src)) return { ok: false, reason: 'notfound', name: n };
  const pr = projectRoot || path.resolve(__dirname, '..');
  const safety = backup(root, pr);   // 先留后路：恢复错了还能再恢复回来
  const out = { ok: true, name: n, safety: (safety && safety.manifest && safety.manifest.stamp) || null, restored: {} };
  try {
    const dr = dataRoot(root);
    out.restored.data = copyDir(path.join(src, 'data'), dr, (p, e) => e.name !== 'backups');
    if (fs.existsSync(path.join(src, 'worlds'))) out.restored.worlds = copyDir(path.join(src, 'worlds'), path.join(pr, 'worlds'));
    if (fs.existsSync(path.join(src, 'bgm'))) out.restored.bgm = copyDir(path.join(src, 'bgm'), path.join(pr, 'bgm'));
    return out;
  } catch (e) {
    return { ok: false, reason: 'copy-fail', message: String((e && e.message) || e), safety: out.safety };
  }
}
/** 收集"还被引用"的冒险档案 id：索引 + 所有存档槽/自动档/联机档 + 旧快照键。 */
function campaignRefs(root) {
  const refs = new Set();
  const idx = read(root, 'campaigns/index.json');
  if (idx.ok && Array.isArray(idx.value)) idx.value.forEach(x => { if (x && x.id) refs.add(String(x.id)); });
  const savesDir = path.join(dataRoot(root), 'saves');
  let files = [];
  try { files = fs.readdirSync(savesDir).filter(f => /\.json$/.test(f)); } catch (e) { files = []; }
  files.forEach(f => {
    const r = read(root, 'saves/' + f);
    if (!r.ok || !r.value || typeof r.value !== 'object') return;
    const v = r.value;
    if (v.campaignId) refs.add(String(v.campaignId));
    if (v.campaign && v.campaign.id) refs.add(String(v.campaign.id));   // 老档内嵌副本
  });
  const snapDir = path.join(dataRoot(root), 'legacy', 'snapshots');
  try {
    fs.readdirSync(snapDir).filter(f => /\.json$/.test(f)).forEach(f => refs.add(f.replace(/\.json$/, '')));
  } catch (e) { /* 没有旧快照 */ }
  return refs;
}
/** data/campaigns/<id>/ 里没有被任何索引/存档引用的目录（dry=true 只报告不删）。 */
function gc(root, opts) {
  const o = opts || {};
  const refs = campaignRefs(root);
  const dir = path.join(dataRoot(root), 'campaigns');
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch (e) { names = []; }
  const orphans = names.filter(n => BACKUP_RE.test(n) && n.indexOf('..') < 0 && !refs.has(n)).map(n => {
    const t = tree(path.join(dir, n));
    return { id: n, files: t.files, bytes: t.bytes };
  });
  let freed = 0, deleted = 0;
  if (o.apply) {
    orphans.forEach(x => {
      try { fs.rmSync(path.join(dir, x.id), { recursive: true, force: true }); deleted++; freed += x.bytes; }
      catch (e) { /* 删不掉就留着（下次再报） */ }
    });
  }
  return { ok: true, applied: !!o.apply, refs: Array.from(refs), orphans: orphans, deleted: deleted, freed: freed };
}

module.exports = { safePath, dataRoot, fileFor, read, write, del, list, boot, batch, usage, backup, inventory, tree,
  backups, restore, campaignRefs, gc, MAX_FILE, MAX_BOOT };
