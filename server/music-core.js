/* ============================================================
   music-core.js · BGM 曲库的**磁盘层**（2026-10-17 用户拍板 C）
   ----------------------------------------------------------------------------
   用户原话：「上传限制了大小，有没有什么放宽上传大小限制的方法吗？」⇒ 拍板 C：
   **大文件走磁盘**，不再只塞浏览器存储（IndexedDB 那套保留做兜底/联机缓存）。

   目录形态（人类可读、可备份、可 git）：
     <项目根>/bgm/<书id>/track.<ext>      ← 上传的那首（mp3/ogg/wav/m4a/aac/webm）
     <项目根>/bgm/<书id>/_meta.json       ← 名字 / MIME / sha / 字节数 / 上传时间
     <项目根>/bgm/<书id>/track.part       ← 分块上传中的临时文件（最后一次 rename 成正式名）
   内置主菜单曲仍是 <项目根>/bgm/HJLL - 辺境国の町.mp3（本模块不碰）。

   ⚠ 为什么需要本机服务：浏览器（尤其 file:// 直开）**没有权限写项目目录** ——
     这是浏览器安全模型。所以"大文件落盘"的唯一解法是页面把字节发给本机 Node 服务。
     没开服务（没跑 start-servers.bat）时，客户端自动退回 IndexedDB（见 js/store.js）。

   ⚠ 安全面（与 source-core.js 同一套口径）：
     · 书 id 一律 [A-Za-z0-9_-]{1,64} 白名单（从根上杜绝 ../ 目录穿越）；
     · 只允许访问 <项目根>/bgm/ 之下；
     · HTTP 层只接受回环地址（server.js 的 isLoopback）。
   本文件是**纯逻辑**（只依赖 fs/path），HTTP 胶水在 server.js，单测 js/test/music-core.test.js。
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_BYTES = 64 * 1024 * 1024;      // 单曲上限：64MB（≈ 68 分钟 128kbps / 27 分钟 320kbps）
const MAX_CHUNK = 4 * 1024 * 1024;       // 单次请求字节上限（与服务端 4MB 单消息口径一致）
const EXT_BY_TYPE = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm'
};
const TYPE_BY_EXT = {
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', webm: 'audio/webm'
};
const FILE_RE = /^track\.(mp3|ogg|wav|m4a|aac|webm)$/i;

const bad = reason => { const e = new Error(reason); e.code = 'EBADMUSIC'; return e; };
function safeId(v, what) {
  const s = String(v == null ? '' : v);
  if (!ID_RE.test(s)) throw bad('非法的' + (what || 'id') + '（只允许字母数字下划线短横线，≤64 字符）');
  return s;
}

/** 曲库根目录（默认 <项目根>/bgm；测试可传自己的 root） */
function musicRoot(root) { return path.join(root || path.resolve(__dirname, '..'), 'bgm'); }
function bookDir(bookId, root) { return path.join(musicRoot(root), safeId(bookId, '书 id')); }
function partFile(bookId, root) { return path.join(bookDir(bookId, root), 'track.part'); }
function metaFile(bookId, root) { return path.join(bookDir(bookId, root), '_meta.json'); }
/** 正式曲目文件（文件名只接受 track.<白名单扩展名>；meta 里写了别的就当 track.mp3） */
function trackFile(bookId, meta, root) {
  const f = String((meta && meta.file) || '');
  return path.join(bookDir(bookId, root), FILE_RE.test(f) ? f : 'track.mp3');
}
function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

/** 从文件名 / MIME 推扩展名（白名单外一律 mp3，与客户端 OK_TYPES 对齐） */
function extOf(name, type) {
  const m = /\.(mp3|ogg|wav|m4a|aac|webm)$/i.exec(String(name || ''));
  if (m) return m[1].toLowerCase();
  return EXT_BY_TYPE[String(type || '').toLowerCase()] || 'mp3';
}
function readMeta(bookId, root) {
  try {
    const j = JSON.parse(fs.readFileSync(metaFile(bookId, root), 'utf8'));
    if (!j || !j.file || !FILE_RE.test(String(j.file))) return null;
    return {
      name: String(j.name || 'bgm'), type: String(j.type || TYPE_BY_EXT[extOf(j.file)] || 'audio/mpeg'),
      sha: String(j.sha || ''), size: Number(j.size) || 0, file: String(j.file), updatedAt: Number(j.updatedAt) || 0
    };
  } catch (e) { return null; }
}
function writeMeta(bookId, meta, root) {
  ensureDir(bookDir(bookId, root));
  fs.writeFileSync(metaFile(bookId, root), JSON.stringify(meta, null, 2), 'utf8');
}
/** 开始一次上传：**截断**临时文件（seq 0）。返回 {ok} 或 {ok:false,reason}。 */
function beginUpload(bookId, size, root) {
  const n = Number(size) || 0;
  if (!n) return { ok: false, reason: 'empty' };
  if (n > MAX_BYTES) return { ok: false, reason: 'too-big', bytes: n, max: MAX_BYTES };
  try {
    ensureDir(bookDir(bookId, root));
    fs.writeFileSync(partFile(bookId, root), Buffer.alloc(0));
    return { ok: true, bytes: n };
  } catch (e) { return { ok: false, reason: 'disk', message: String((e && e.message) || e) }; }
}
/** 写一块：off = 这一块在整首里的字节偏移。越界/顺序错都不会写坏（按偏移写）。 */
function writeChunk(bookId, off, buf, root) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  const at = Number(off) || 0;
  if (!b.length) return { ok: false, reason: 'empty-chunk' };
  if (b.length > MAX_CHUNK) return { ok: false, reason: 'chunk-too-big', bytes: b.length, max: MAX_CHUNK };
  if (at < 0 || at + b.length > MAX_BYTES) return { ok: false, reason: 'too-big', max: MAX_BYTES };
  try {
    const f = partFile(bookId, root);
    if (!fs.existsSync(f)) fs.writeFileSync(f, Buffer.alloc(0));
    const fd = fs.openSync(f, 'r+');
    try { fs.writeSync(fd, b, 0, b.length, at); } finally { fs.closeSync(fd); }
    return { ok: true, received: at + b.length };
  } catch (e) { return { ok: false, reason: 'disk', message: String((e && e.message) || e) }; }
}
/** 收尾：校验大小 ⇒ 删旧曲目 ⇒ track.part rename 成 track.<ext> ⇒ 写 _meta.json。 */
function finishUpload(bookId, size, meta, root) {
  const n = Number(size) || 0;
  const dir = bookDir(bookId, root);
  const part = partFile(bookId, root);
  let st;
  try { st = fs.statSync(part); } catch (e) { return { ok: false, reason: 'no-part' }; }
  if (st.size < n) return { ok: false, reason: 'incomplete', got: st.size, want: n };
  if (st.size > n) {
    /* 多出来的字节（客户端重试写重）⇒ 截到声明的大小，别把垃圾留在曲目尾部 */
    try { fs.truncateSync(part, n); } catch (e) { return { ok: false, reason: 'disk' }; }
  }
  const ex = extOf(meta && meta.name, meta && meta.type);
  const file = 'track.' + ex;
  try {
    /* 旧曲目可能是别的扩展名（先传 mp3 再传 ogg）⇒ 一并清掉，避免目录里两份 */
    fs.readdirSync(dir).forEach(f => {
      if (/^track\.(mp3|ogg|wav|m4a|aac|webm)$/i.test(f) && f !== file) { try { fs.unlinkSync(path.join(dir, f)); } catch (e) {} }
    });
    fs.renameSync(part, path.join(dir, file));
    writeMeta(bookId, {
      name: String((meta && meta.name) || 'bgm'), type: String((meta && meta.type) || TYPE_BY_EXT[ex] || 'audio/mpeg'),
      sha: String((meta && meta.sha) || ''), size: n, file: file, updatedAt: Date.now()
    }, root);
    return { ok: true, bytes: n, file: file, size: n };
  } catch (e) { return { ok: false, reason: 'disk', message: String((e && e.message) || e) }; }
}
/** 读目录里那首曲目的**元信息 + 真实路径**（没有返回 null）。 */
function readTrack(bookId, root) {
  const meta = readMeta(bookId, root);
  if (!meta) return null;
  const f = trackFile(bookId, meta, root);
  let st;
  try { st = fs.statSync(f); } catch (e) { return null; }
  return { meta: meta, file: f, size: st.size, type: meta.type || TYPE_BY_EXT[extOf(f)] || 'audio/mpeg' };
}
/** 删掉整本书的曲目（含上传了一半的 part 与 meta）。 */
function deleteBook(bookId, root) {
  try { fs.rmSync(bookDir(bookId, root), { recursive: true, force: true }); return { ok: true }; }
  catch (e) { return { ok: false, reason: 'disk', message: String((e && e.message) || e) }; }
}
/** 占用统计：{ totalBytes, tracks, perBook }（设置页/自检用）。 */
function usage(root) {
  const base = musicRoot(root);
  const perBook = {};
  let total = 0, tracks = 0;
  let books = [];
  try { books = fs.readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory() && ID_RE.test(d.name)).map(d => d.name); } catch (e) { books = []; }
  books.forEach(b => {
    const t = readTrack(b, root);
    if (!t) { perBook[b] = 0; return; }
    perBook[b] = t.size; total += t.size; tracks++;
  });
  return { totalBytes: total, tracks: tracks, perBook: perBook };
}
/** 列出所有**有曲目**的书（面板/自检用；不含半截 part）。 */
function list(root) {
  const base = musicRoot(root);
  let books = [];
  try { books = fs.readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory() && ID_RE.test(d.name)).map(d => d.name); } catch (e) { books = []; }
  const out = [];
  books.forEach(b => { const t = readTrack(b, root); if (t) out.push(Object.assign({ bookId: b }, t.meta, { bytes: t.size })); });
  return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

module.exports = {
  ID_RE, MAX_BYTES, MAX_CHUNK, safeId, musicRoot, bookDir, extOf,
  readMeta, writeMeta, beginUpload, writeChunk, finishUpload, readTrack, deleteBook, usage, list
};
