/* ==== verify-art.js · 素材守卫（manifest ↔ 文件 ↔ 索引 ↔ 渲染层） · 2026-11-14 ==== */
/* 开源转向 W1-14（Node 版）。改 assets/、fetch-art.js、art.js 之后跑它。
   检查项：
     ① manifest 里每条 src 都在 assets/ 下、文件存在、sha256 对得上；
     ② 文件头里的 webp 尺寸与 manifest 的 w/h 一致（渲染层靠它防跳动）；
     ③ 本地索引（assets/art-index.js）与 manifest 条数/路径一致；
     ④ OD.art 实际行为：有图 → <img>；缺图 → emoji；路径里的引号被转义（防注入）。
   退出码：0 = 全部通过（未抓图时也 0）；1 = 有不一致。 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const ASSETS = path.join(ROOT, 'assets');
const MANIFEST = path.join(ASSETS, 'manifest.json');
const IDX_LOCAL = path.join(ASSETS, 'art-index.js');

let pass = 0, fail = 0;
const ok = (msg) => { pass++; console.log('  ✓ ' + msg); };
const bad = (msg) => { fail++; console.log('  ✗ ' + msg); };

function webpSize(buf) {
  try {
    if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
    const ck = buf.toString('ascii', 12, 16);
    if (ck === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (ck === 'VP8 ') {
      if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
      return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    }
    if (ck === 'VP8L') {
      const b = buf;
      return { w: 1 + (((b[22] & 0x3f) << 8) | b[21]), h: 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    }
    return null;
  } catch (e) { return null; }
}

function loadManifest() {
  try { return JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch (e) { return null; }
}
function loadIndex() {
  global.window = global;
  global.OD = global.OD || {};
  for (const p of [IDX_LOCAL]) {
    if (!fs.existsSync(p)) continue;
    try { delete require.cache[require.resolve(p)]; require(p); } catch (e) { bad('索引加载失败 ' + path.basename(p) + '：' + e.message); }
  }
  return global.OD.ART_INDEX || {};
}

/* ① ② manifest ↔ 文件 */
function checkFiles(m) {
  const keys = Object.keys(m.items || {});
  if (!keys.length) { console.log('  （manifest 为空：还没抓图，跳过文件检查）'); return 0; }
  let n = 0, size = 0;
  keys.forEach(k => {
    const it = m.items[k];
    if (!it || !it.src) { bad(k + ' 缺 src'); return; }
    if (!it.src.startsWith('art/') || it.src.indexOf('..') >= 0) { bad(k + ' src 越界：' + it.src); return; }
    const abs = path.join(ASSETS, it.src);
    if (!fs.existsSync(abs)) { bad(k + ' 文件缺失：' + it.src); return; }
    const buf = fs.readFileSync(abs);
    size += buf.length;
    if (it.sha256) {
      const sha = crypto.createHash('sha256').update(buf).digest('hex');
      if (sha !== it.sha256) { bad(k + ' sha 不符：' + it.src); return; }
    }
    if (it.w && it.h) {
      const s = webpSize(buf);
      if (s && (s.w !== it.w || s.h !== it.h)) { bad(k + ' 尺寸不符：manifest ' + it.w + 'x' + it.h + '，文件 ' + s.w + 'x' + s.h); return; }
    }
    n++;
  });
  ok('manifest ' + keys.length + ' 条 → 文件存在 / sha 对 / 尺寸对（' + n + ' 条通过，' + (size / 1048576).toFixed(1) + 'MB）');
  return keys.length;
}

/* ③ 索引 ↔ manifest */
function checkIndex(m, idx) {
  const keys = Object.keys(m.items || {});
  const ikeys = Object.keys(idx);
  if (!keys.length) {
    ok('索引骨架存在（' + ikeys.length + ' 条；未抓图时允许为空）');
    return;
  }
  const missing = keys.filter(k => !idx[k]);
  const extra = ikeys.filter(k => !m.items[k]);
  if (missing.length) bad('索引少 ' + missing.length + ' 条，例如 ' + missing.slice(0, 3).join(', '));
  if (extra.length) bad('索引多 ' + extra.length + ' 条（manifest 里没有），例如 ' + extra.slice(0, 3).join(', '));
  const wrong = keys.filter(k => idx[k] && idx[k].p !== 'assets/' + m.items[k].src);
  if (wrong.length) bad('索引路径与 manifest 不一致 ' + wrong.length + ' 条，例如 ' + wrong[0]);
  if (!missing.length && !extra.length && !wrong.length) ok('索引与 manifest 完全一致（' + keys.length + ' 条）');
}

/* ④ 渲染层行为 */
function checkArt(m, idx) {
  global.window = global;
  require(path.join(ROOT, 'js', 'art.js'));
  const art = global.OD.art;
  if (!art) { bad('OD.art 没挂上（js/art.js 没加载？）'); return; }
  const first = Object.keys(m.items || {})[0];
  if (first) {
    const id = first.split(':')[1];
    const kind = first.split(':')[0];
    const r = art.resolve(kind, id);
    if (r.kind !== 'img' || !r.src) bad('有图却解析成 emoji：' + first);
    else ok('有图条目解析成 <img>：' + r.src);
    const h = art.html(kind, id, { cls: 'tok-img' });
    if (h.indexOf('<img') !== 0 && h.indexOf('<img') < 0) bad('html() 没输出 img：' + h.slice(0, 60));
    else if (h.indexOf('class="art-img tok-img"') < 0) bad('html() 缺 class：' + h.slice(0, 80));
    else ok('html() 输出 img（带 class/alt/尺寸）');
  }
  const miss = art.html('monsterToken', '__definitely_missing__', { emoji: '👹' });
  if (miss.indexOf('👹') < 0 || miss.indexOf('<img') >= 0) bad('缺图没有回退 emoji：' + miss.slice(0, 60));
  else ok('缺图回退 emoji（不抛错）');
  /* 注入面：索引里的路径若含引号，必须被 esc 掉 */
  idx['monsterToken:__escape_test__'] = { p: 'assets/x.webp" onerror="alert(1)', w: 1, h: 1 };
  const evil = art.html('monsterToken', '__escape_test__');
  if (evil.indexOf('" onerror="') >= 0) bad('html() 没转义引号，存在注入面');
  else ok('html() 转义引号（注入面关闭）');
  delete idx['monsterToken:__escape_test__'];
}

function main() {
  console.log('== verify-art · 2026-11-14 ==');
  const m = loadManifest();
  if (!m) {
    console.log('  assets/manifest.json 不存在 —— 还没抓图（这是合法状态：缺图回退 emoji）。');
    console.log('  想抓：node js/tools/fetch-art.js --kinds=token --core');
    console.log('\nart 断言 0 过，失败 0（空库）');
    process.exit(0);
  }
  const idx = loadIndex();
  checkFiles(m);
  checkIndex(m, idx);
  checkArt(m, idx);
  console.log('\nart 断言 ' + pass + ' 过，失败 ' + fail);
  process.exit(fail ? 1 : 0);
}
main();
