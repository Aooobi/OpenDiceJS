/* ==== gen-demo-books.js · T0 自写演示 3 篇（W5-12） · 2026-11-15 ====
   源：content-packs/demo-adventures.json（自写，非 WotC 内容）
   产物：js/books/demos.js（生成物，勿手改）
   校验：每本过 OD.verifyChapters；失败不写盘。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'content-packs', 'demo-adventures.json');
const OUT = path.join(ROOT, 'js', 'books', 'demos.js');

function loadGame() {
  global.window = global;
  global.OD = {};
  global.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {}, clear() {}, key() { return null; } };
  require(path.join(ROOT, 'js', 'data.js'));
  return global.OD;
}
function main() {
  const OD = loadGame();
  const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
  const books = src.books || [];
  if (books.length !== 3) throw new Error('T0 演示必须是 3 篇，实际 ' + books.length);
  books.forEach(b => {
    if (!b.script || !b.script.id || !b.script.name) throw new Error('缺少 script.id/name');
    const v = OD.verifyChapters(b);
    if (v.errors.length) throw new Error(b.script.id + ' verifyChapters 失败：\n  ' + v.errors.join('\n  '));
    const chs = b.chapters || [];
    if (chs.length < 3 || chs.length > 5) throw new Error(b.script.id + ' 章数必须 3–5，实际 ' + chs.length);
    if (!b.script.levelRange && !(chs[0] && chs[0].levelRange)) throw new Error(b.script.id + ' 缺等级');
  });
  const lines = [
    '/* js/books/demos.js · T0 自写演示 3 篇（W5-12）',
    '   ⚠ 生成物，勿手改；源：content-packs/demo-adventures.json',
    '   生成：node js/tools/gen-demo-books.js',
    '   共 3 篇：1 级「灯下的失踪羊」/ 3 级「盐港的无钟之夜」/ 5 级「灰烬王冠」 */',
    '(function () {',
    '  var OD = window.OD || {};'
  ];
  books.forEach(b => {
    const pack = { script: b.script, regions: b.regions, npcs: b.npcs, chapters: b.chapters, items: b.items || [] };
    lines.push('  OD.registerChapterScript(' + JSON.stringify(pack) + ');');
  });
  lines.push('})();', '');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
  console.log(JSON.stringify({ books: books.length, chapters: books.reduce((n, b) => n + b.chapters.length, 0), out: path.relative(ROOT, OUT), levels: books.map(b => (b.chapters[0].levelRange || [])[0]) }));
}
main();
