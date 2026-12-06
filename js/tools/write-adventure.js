/* ==== write-adventure.js · 书包写出（W5-07） · 2026-11-15 ====
   用法：
     node js/tools/write-adventure.js --gated scratch/_tmp-books/凡戴尔的失落矿坑/gated.json
   默认 T1：只写本地书包（scratch/<book>/package/），不碰公开仓 js/books、不写 data/。
   T0：--tier T0 --license CC-BY-4.0 --js-book 才生成 js/books/<id>.js。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { splitBook } = require('./lib/adventure/split');
const { makePackage, writePackage, writeJsBook, safeId } = require('./lib/adventure/write');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'dnd参考文件', '冒险模组');
const OUT_ROOT = path.join(ROOT, 'scratch', '_tmp-books');

function loadGame() {
  global.window = global;
  global.OD = {};
  global.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {}, clear() {}, key() { return null; } };
  require(path.join(ROOT, 'js', 'data.js'));
  return global.OD;
}
function args() {
  const a = { gated: null, out: null, tier: 'T1', license: 'unknown', jsBook: false, jsRoot: path.join(ROOT, 'js', 'books') };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '--gated') a.gated = path.resolve(v[++i]);
    else if (v[i] === '--out') a.out = path.resolve(v[++i]);
    else if (v[i] === '--tier') a.tier = String(v[++i] || 'T1').toUpperCase();
    else if (v[i] === '--license') a.license = v[++i];
    else if (v[i] === '--js-book') a.jsBook = true;
    else if (v[i] === '--js-root') a.jsRoot = path.resolve(v[++i]);
  }
  return a;
}
function main() {
  const a = args();
  if (!a.gated || !fs.existsSync(a.gated)) { console.error('需要 --gated <gated.json>'); process.exit(1); }
  const gated = JSON.parse(fs.readFileSync(a.gated, 'utf8'));
  const bookId = gated.meta && gated.meta.bookId;
  if (!bookId) { console.error('gated.json 缺 meta.bookId'); process.exit(1); }
  const dir = fs.readdirSync(SRC, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== 'raw')
    .map(e => path.join(SRC, e.name)).find(d => path.basename(d) === bookId);
  if (!dir) { console.error('找不到源书目录：' + bookId); process.exit(1); }
  const OD = loadGame();
  const sp = splitBook(dir);
  const pack = { script: gated.script || { id: bookId, name: bookId }, regions: gated.regions || [], npcs: gated.npcs || [], chapters: gated.chapters || [], items: gated.items || [] };
  const verify = OD.verifyChapters(pack);
  if (verify.errors.length) {
    console.error('verifyChapters 有错误，拒绝写出：\n  ' + verify.errors.slice(0, 12).join('\n  '));
    process.exit(1);
  }
  const tier = a.tier;
  if (tier === 'T3') { console.error('T3 不写出（不内置、不生成书包）'); process.exit(1); }
  if (tier === 'T0' && !/^(CC0|CC-BY|CC-BY-4\.0|CC-BY-SA|ORC|OGL|Public Domain)$/i.test(a.license)) {
    console.error('T0 必须显式给开放许可（--license CC-BY-4.0 / CC0 / ORC…）'); process.exit(1);
  }
  const entries = (OD.chapterEntries ? OD.chapterEntries(pack) : []);
  const pkg = makePackage({ pack: pack, chapters: sp.chapters, tier: tier, license: a.license, code: (gated.meta && gated.meta.code) || '', entries: entries });
  const out = a.out || path.join(OUT_ROOT, safeId(bookId), 'package');
  const w = writePackage(out, pkg);
  let jsFile = '';
  if (a.jsBook) jsFile = writeJsBook(a.jsRoot, pkg);
  const empty = pkg.chapters.filter(c => !c.text).length;
  console.log(JSON.stringify({ book: bookId, tier: tier, chapters: pkg.chapters.length, emptyChapterText: empty, package: path.relative(ROOT, w.dir), index: path.relative(ROOT, w.index), jsBook: jsFile ? path.relative(ROOT, jsFile) : '' }));
  if (empty) console.warn('⚠ 有 ' + empty + ' 章没有源文本（只写空 .md）');
}
main();
