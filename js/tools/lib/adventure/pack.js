/* ==== pack.js · .odpack 打包器（W5-18） · 2026-11-15 ====
   输入：W5-07 的「一本书目录」（book.json + worlds/<id>/*.md）
   输出：<id>.odpack = gzip(tar)，内含 manifest.json + 原目录文件 + CREDITS.md
   零依赖：Node zlib/crypto；tar 用 USTAR，长路径用 PAX。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const FORMAT = 'odpack';
const VERSION = 1;

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function safeId(s) { return String(s || 'book').replace(/[^\w\u4e00-\u9fa5.-]+/g, '_').replace(/^\.+/, '_').slice(0, 100) || 'book'; }
function walk(root) {
  const out = [];
  (function rec(d) {
    fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
      const abs = path.join(d, e.name);
      if (e.isSymbolicLink()) return;                    // 不打包符号链接（避免越界）
      if (e.isDirectory()) return rec(abs);
      if (!e.isFile()) return;
      if (/\.odpack$|\.tmp-|\.bak$/.test(e.name)) return;
      const rel = path.relative(root, abs).split(path.sep).join('/');
      out.push({ rel, abs });
    });
  })(root);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function octal(n, len) { return String(n.toString(8)).padStart(len - 1, '0') + '\0'; }
function writeStr(buf, off, len, s) { Buffer.from(String(s), 'utf8').copy(buf, off, 0, len); }
function header(name, size, mtime, type, prefix) {
  const h = Buffer.alloc(512, 0);
  writeStr(h, 0, 100, name);
  writeStr(h, 100, 8, '0000644\0');
  writeStr(h, 108, 8, '0000000\0');
  writeStr(h, 116, 8, '0000000\0');
  writeStr(h, 124, 12, octal(size, 12));
  writeStr(h, 136, 12, octal(mtime || 0, 12));
  writeStr(h, 148, 8, '        ');
  writeStr(h, 156, 1, type || '0');
  writeStr(h, 257, 6, 'ustar\0');
  writeStr(h, 263, 2, '00');
  if (prefix) writeStr(h, 345, 155, prefix);
  let sum = 0; for (let i = 0; i < 512; i++) sum += h[i];
  writeStr(h, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ');
  return h;
}
function pad512(buf) { const n = (512 - (buf.length % 512)) % 512; return n ? Buffer.concat([buf, Buffer.alloc(n, 0)]) : buf; }
function paxRecord(key, value) {
  const body = ' ' + key + '=' + value + '\n';
  let len = Buffer.byteLength(body) + 1;
  while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body);
  return Buffer.from(String(len) + body, 'utf8');
}
function splitName(p) {
  const b = Buffer.from(p, 'utf8');
  if (b.length <= 100) return { name: p, prefix: '' };
  const parts = p.split('/');
  for (let i = parts.length - 1; i > 0; i--) {
    const prefix = parts.slice(0, i).join('/');
    const name = parts.slice(i).join('/');
    if (Buffer.byteLength(name) <= 100 && Buffer.byteLength(prefix) <= 155) return { name, prefix };
  }
  return null;
}
function addEntry(parts, rel, data, mtime) {
  const sp = splitName(rel);
  if (!sp) {
    const pax = paxRecord('path', rel);
    parts.push(header('PaxHeaders/entry', pax.length, mtime, 'x', ''));
    parts.push(pad512(pax));
    parts.push(header('file', data.length, mtime, '0', ''));
  } else {
    parts.push(header(sp.name, data.length, mtime, '0', sp.prefix));
  }
  parts.push(pad512(data));
}

function packBook(bookDir, outFile, opts) {
  opts = opts || {};
  const root = path.resolve(bookDir);
  const bookFile = path.join(root, 'book.json');
  if (!fs.existsSync(bookFile)) throw new Error('缺 book.json：' + root);
  const book = JSON.parse(fs.readFileSync(bookFile, 'utf8'));
  const id = safeId(book.id || path.basename(root));
  const files = walk(root);
  const manifestFiles = files.map(f => {
    const data = fs.readFileSync(f.abs);
    return { path: f.rel, size: data.length, sha256: sha256(data) };
  });
  const credits = '# ' + (book.name || id) + '\n\n' +
    '- 格式：OpenDice .odpack v' + VERSION + '\n' +
    '- 书 id：' + id + '\n' +
    '- 层级：' + (book.tier || 'T1') + '\n' +
    '- 许可：' + (book.license || 'unknown') + '\n' +
    '- 生成：' + new Date().toISOString() + '\n\n' +
    '本包包含用户/创作者提供的内容；分发前请自行确认许可。\n';
  const manifest = {
    format: FORMAT, version: VERSION, id: id, name: book.name || id,
    tier: book.tier || 'T1', license: book.license || 'unknown',
    createdAt: new Date().toISOString(), files: manifestFiles
  };
  const parts = [];
  const now = Math.floor(Date.now() / 1000);
  addEntry(parts, 'manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), now);
  addEntry(parts, 'CREDITS.md', Buffer.from(credits, 'utf8'), now);
  files.forEach(f => addEntry(parts, f.rel, fs.readFileSync(f.abs), now));
  parts.push(Buffer.alloc(1024, 0));
  const tar = Buffer.concat(parts);
  const gz = zlib.gzipSync(tar, { level: 9 });
  const out = outFile || path.join(process.cwd(), id + '.odpack');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = out + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, gz);
  fs.renameSync(tmp, out);
  return { file: out, id: id, name: manifest.name, tier: manifest.tier, license: manifest.license, files: files.length, bytes: gz.length, sha256: sha256(gz), manifest: manifest };
}

module.exports = { packBook, FORMAT, VERSION };
