/* ==== make-pack.js · 把一本书包打成 .odpack（W5-18） · 2026-11-15 ====
   用法：
     node js/tools/make-pack.js --book scratch/_tmp-books/<book>/package/<book> [--out x.odpack]
   产物：<id>.odpack = gzip(tar)，含 manifest.json / CREDITS.md / book.json / worlds/...
   ============================================================== */
'use strict';
const path = require('path');
const { packBook } = require('./lib/adventure/pack');

const v = process.argv.slice(2);
let book = null, out = null;
for (let i = 0; i < v.length; i++) {
  if (v[i] === '--book') book = path.resolve(v[++i]);
  else if (v[i] === '--out') out = path.resolve(v[++i]);
}
if (!book) { console.error('需要 --book <书包目录>'); process.exit(1); }
try {
  const r = packBook(book, out);
  console.log(JSON.stringify({ file: r.file, id: r.id, name: r.name, tier: r.tier, files: r.files, bytes: r.bytes, sha256: r.sha256 }));
} catch (e) {
  console.error('打包失败：' + ((e && e.message) || e));
  process.exit(1);
}
