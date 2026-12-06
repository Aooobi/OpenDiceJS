/* ==== split-adventures.js · 批量切章验收（W5-03） · 2026-11-15 ====
   用法：
     node js/tools/split-adventures.js                 # md 优先，全部 100 本
     node js/tools/split-adventures.js --force-txt     # 强制从 .txt 按标题切（验证切章器）
     node js/tools/split-adventures.js --book "书名"    # 单本，打印章标题
   输出：scratch/_tmp-books/split-summary.json（不含正文）；只打印统计与前几章标题。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { splitBook } = require('./lib/adventure/split');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'dnd参考文件', '冒险模组');
const OUT = path.join(ROOT, 'scratch', '_tmp-books', 'split-summary.json');

function main() {
  const argv = process.argv.slice(2);
  let forceTxt = false, book = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--force-txt') forceTxt = true;
    else if (argv[i] === '--book') book = argv[++i];
  }
  if (!fs.existsSync(SRC)) { console.error('找不到 ' + SRC); process.exit(1); }
  let dirs = fs.readdirSync(SRC, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== 'raw').map(e => path.join(SRC, e.name));
  if (book) dirs = dirs.filter(d => path.basename(d) === book || path.basename(d).indexOf(book) !== -1);
  const rows = dirs.map(d => {
    const r = splitBook(d, { forceTxt });
    return {
      bookId: r.bookId, source: r.source, lowConfidence: !!r.lowConfidence,
      chapters: r.chapters.length,
      chars: r.chapters.reduce((n, c) => n + (c.chars || 0), 0),
      titles: r.chapters.slice(0, 6).map(c => c.title)
    };
  });
  const total = {
    books: rows.length,
    chapters: rows.reduce((n, r) => n + r.chapters, 0),
    lowConfidence: rows.filter(r => r.lowConfidence).length,
    fromMd: rows.filter(r => r.source === 'md').length,
    fromTxt: rows.filter(r => r.source === 'txt').length,
    forceTxt
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), total, rows }, null, 2), 'utf8');
  console.log(JSON.stringify(total));
  rows.filter(r => r.lowConfidence).slice(0, 20).forEach(r => console.log('  ⚠ low ' + r.bookId + ' (' + r.chapters + ' 章)'));
  if (book) rows.forEach(r => console.log(r.bookId + ' [' + r.source + '] ' + r.chapters + ' 章：' + r.titles.join(' / ')));
  console.log('→ ' + OUT);
}
main();
