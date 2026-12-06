/* ==== extract-entities.js · 批量规则实体抽取（W5-04） · 2026-11-15 ====
   用法：node js/tools/extract-entities.js [--book 书名] [--md]
   对 100 本书（md 切章）跑怪物/物品最长匹配；输出统计 + 每本 Top，不含正文。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { splitBook } = require('./lib/adventure/split');
const { fromGame, extractChapters } = require('./lib/adventure/entities');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'dnd参考文件', '冒险模组');
const OUT = path.join(ROOT, 'scratch', '_tmp-books', 'entities-summary.json');

function loadGame() {
  global.window = global;
  global.OD = {};
  global.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {}, clear() {}, key() { return null; } };
  require(path.join(ROOT, 'js', 'data.js'));
  require(path.join(ROOT, 'js', 'monsters.js'));
  require(path.join(ROOT, 'js', 'items-official.js'));
  return global.OD;
}

function main() {
  const argv = process.argv.slice(2);
  let book = null;
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--book') book = argv[++i];
  const OD = loadGame();
  const dicts = fromGame(OD, null);
  let dirs = fs.readdirSync(SRC, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== 'raw').map(e => path.join(SRC, e.name));
  if (book) dirs = dirs.filter(d => path.basename(d) === book || path.basename(d).indexOf(book) !== -1);
  const rows = [];
  dirs.forEach(d => {
    const sp = splitBook(d);
    const r = extractChapters(sp.chapters, dicts);
    const m = r.totals.monsters, it = r.totals.items;
    rows.push({
      bookId: sp.bookId,
      chapters: sp.chapters.length,
      monsters: m.reduce((n, x) => n + x.count, 0),
      items: it.reduce((n, x) => n + x.count, 0),
      uniqueMonsters: m.length,
      uniqueItems: it.length,
      topMonsters: m.slice(0, 8),
      topItems: it.slice(0, 8)
    });
  });
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  const total = {
    books: rows.length,
    chapters: sum('chapters'),
    monsterMentions: sum('monsters'),
    itemMentions: sum('items'),
    booksWithMonsters: rows.filter(r => r.monsters > 0).length,
    booksWithItems: rows.filter(r => r.items > 0).length,
    uniqueMonsters: dicts.monsters.size,
    uniqueItems: dicts.items.size
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), total, rows }, null, 2), 'utf8');
  console.log(JSON.stringify(total));
  const topM = new Map(), topI = new Map();
  rows.forEach(r => { r.topMonsters.forEach(x => topM.set(x.name, (topM.get(x.name) || 0) + x.count)); r.topItems.forEach(x => topI.set(x.name, (topI.get(x.name) || 0) + x.count)); });
  console.log('怪物 Top:', Array.from(topM).sort((a, b) => b[1] - a[1]).slice(0, 10).map(x => x[0] + '×' + x[1]).join('、'));
  console.log('物品 Top:', Array.from(topI).sort((a, b) => b[1] - a[1]).slice(0, 10).map(x => x[0] + '×' + x[1]).join('、'));
  if (book) rows.forEach(r => console.log(r.bookId + ' 章' + r.chapters + ' 怪' + r.monsters + ' 物' + r.items));
  console.log('→ ' + OUT);
}
main();
