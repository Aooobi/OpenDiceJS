/* ==== unpack.js · .odpack 校验 + 原子解包（W5-17 核心） · 2026-11-15 ====
   只做文件层：gzip→tar→manifest 校验→staging→rename。
   安全：拒绝绝对路径/../、路径穿越、符号链接、未知顶层文件、超大包、哈希不符。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const MAX_PACK = 80 * 1024 * 1024;       // 压缩包上限
const MAX_TOTAL = 256 * 1024 * 1024;     // 解压后总上限
const MAX_FILES = 5000;

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function parseOctal(buf) { return parseInt(buf.toString('ascii').replace(/\0.*$/, '').trim(), 8) || 0; }

function parseTar(buf) {
  const out = [];
  let pos = 0, pendingPath = '', total = 0;
  while (pos + 512 <= buf.length) {
    const h = buf.subarray(pos, pos + 512);
    let zero = true;
    for (let i = 0; i < 512; i++) if (h[i] !== 0) { zero = false; break; }
    if (zero) break;
    const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = h.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const size = parseOctal(h.subarray(124, 136));
    const type = String.fromCharCode(h[156]) || '0';
    if (pos + 512 + size > buf.length) throw new Error('tar 数据截断');
    const data = buf.subarray(pos + 512, pos + 512 + size);
    if (type === 'x') {
      const s = data.toString('utf8');
      const re = /(?:^|\n)\d+ path=([^\n]*)\n/g; let m;
      while ((m = re.exec(s))) pendingPath = m[1];
      pos += 512 + Math.ceil(size / 512) * 512;
      continue;
    }
    if (type === '0' || type === '\0') {
      const p = pendingPath || (prefix ? prefix + '/' + name : name);
      pendingPath = '';
      out.push({ path: p, data: Buffer.from(data) });
      total += data.length;
      if (out.length > MAX_FILES || total > MAX_TOTAL) throw new Error('包内文件过多或解压后过大');
    }
    pos += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

function normPath(p) {
  const s = String(p == null ? '' : p).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.charAt(0) === '/' || /^[A-Za-z]:/.test(s)) throw new Error('非法绝对路径：' + s);
  const parts = s.split('/');
  if (parts.some(x => x === '..' || x === '' || x === '.')) throw new Error('非法路径：' + s);
  return parts.join('/');
}

function inspectBuffer(gz) {
  if (!gz || gz.length < 18 || gz[0] !== 0x1f || gz[1] !== 0x8b) throw new Error('不是 gzip 包');
  if (gz.length > MAX_PACK) throw new Error('包过大（> ' + Math.round(MAX_PACK / 1048576) + 'MB）');
  const tar = zlib.gunzipSync(gz, { maxOutputLength: MAX_TOTAL });
  const rows = parseTar(tar);
  const map = new Map();
  rows.forEach(r => { const p = normPath(r.path); if (map.has(p)) throw new Error('重复文件：' + p); map.set(p, r.data); });
  const manBuf = map.get('manifest.json');
  if (!manBuf) throw new Error('缺 manifest.json');
  let man;
  try { man = JSON.parse(manBuf.toString('utf8')); } catch (e) { throw new Error('manifest.json 不是合法 JSON'); }
  if (man.format !== 'odpack' || man.version !== 1) throw new Error('不是 odpack v1');
  if (!man.id || !/^[\w\u4e00-\u9fa5.-]+$/.test(man.id)) throw new Error('manifest.id 非法');
  const files = Array.isArray(man.files) ? man.files : [];
  if (!files.length) throw new Error('manifest.files 为空');
  const seen = new Set();
  files.forEach(f => {
    const p = normPath(f.path);
    if (seen.has(p)) throw new Error('manifest 重复路径：' + p);
    seen.add(p);
    const data = map.get(p);
    if (!data) throw new Error('manifest 列出的文件不存在：' + p);
    if (data.length !== Number(f.size)) throw new Error('文件大小不符：' + p);
    if (sha256(data) !== f.sha256) throw new Error('文件哈希不符：' + p);
    if (!/^(book\.json|book\.import\.json|worlds\/)/.test(p)) throw new Error('不允许的文件路径：' + p);
    if (p.indexOf('worlds/') === 0 && p.indexOf('worlds/' + man.id + '/') !== 0) throw new Error('worlds 路径不属于本书：' + p);
  });
  /* 不在 manifest 里的内容文件一律拒绝（防止夹带未校验的 worlds/ 文件）。 */
  map.forEach((data, p) => {
    if (p === 'manifest.json' || p === 'CREDITS.md') return;
    if (!seen.has(p)) throw new Error('包内有未登记文件：' + p);
  });
  const bookBuf = map.get('book.json');
  if (!bookBuf) throw new Error('缺 book.json');
  let book;
  try { book = JSON.parse(bookBuf.toString('utf8')); } catch (e) { throw new Error('book.json 不是合法 JSON'); }
  if (book.id !== man.id) throw new Error('book.id 与 manifest.id 不一致');
  if (book.tier !== man.tier) throw new Error('book.tier 与 manifest.tier 不一致');
  return { manifest: man, book, files: map };
}

function inspect(file) {
  const st = fs.statSync(file);
  if (st.size > MAX_PACK) throw new Error('包过大');
  return inspectBuffer(fs.readFileSync(file));
}

function extract(file, dest, opts) {
  opts = opts || {};
  const info = inspect(file);
  const target = path.resolve(dest);
  if (fs.existsSync(target) && !opts.force) throw new Error('目标已存在（--force 覆盖）：' + target);
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const stage = path.join(parent, '.tmp-' + path.basename(target) + '-' + process.pid);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  try {
    for (const [rel, data] of info.files.entries()) {
      const p = path.join(stage, normPath(rel));
      if (!p.startsWith(stage + path.sep)) throw new Error('路径越界：' + rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, data, { mode: 0o644 });
    }
    if (fs.existsSync(target)) {
      const bak = target + '.bak-' + Date.now();
      fs.renameSync(target, bak);
      try { fs.renameSync(stage, target); } catch (e) { fs.renameSync(bak, target); throw e; }
    } else {
      fs.renameSync(stage, target);
    }
    return { dir: target, id: info.manifest.id, name: info.book.name, tier: info.manifest.tier, files: info.files.size };
  } catch (e) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw e;
  }
}

module.exports = { inspect, inspectBuffer, extract, parseTar, normPath };
