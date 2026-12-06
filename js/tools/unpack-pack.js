/* ==== unpack-pack.js · .odpack 校验/解包（W5-17 核心） · 2026-11-15 ====
   用法：
     node js/tools/unpack-pack.js --pack x.odpack --inspect
     node js/tools/unpack-pack.js --pack x.odpack --out data/books/packs/<id> [--force]
   ============================================================== */
'use strict';
const path = require('path');
const { inspect, extract } = require('./lib/adventure/unpack');

const v = process.argv.slice(2);
let pack = null, out = null, force = false, onlyInspect = false;
for (let i = 0; i < v.length; i++) {
  if (v[i] === '--pack') pack = path.resolve(v[++i]);
  else if (v[i] === '--out') out = path.resolve(v[++i]);
  else if (v[i] === '--force') force = true;
  else if (v[i] === '--inspect') onlyInspect = true;
}
if (!pack) { console.error('需要 --pack <x.odpack>'); process.exit(1); }
try {
  if (onlyInspect) {
    const r = inspect(pack);
    console.log(JSON.stringify({ id: r.manifest.id, name: r.book.name, tier: r.manifest.tier, files: r.files.size, manifestFiles: r.manifest.files.length }));
    process.exit(0);
  }
  if (!out) { console.error('需要 --out <目录>（或先 --inspect）'); process.exit(1); }
  const r = extract(pack, out, { force: force });
  console.log(JSON.stringify(r));
} catch (e) {
  console.error('解包失败：' + ((e && e.message) || e));
  process.exit(1);
}
