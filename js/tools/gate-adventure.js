/* ==== gate-adventure.js · 逐章抽取 → 章节/区域门控包（W5-06） · 2026-11-15 ====
   用法：
     node js/tools/gate-adventure.js --book "凡戴尔的失落矿坑" [--chain] [--out path]
   读：scratch/_tmp-books/<book>/*.json（W5-05 的 extraction）
   写：scratch/_tmp-books/<book>/gated.json（pack；不进公开仓）
   校验：OD.verifyChapters；有错误仍写出，但 exit 1。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { splitBook } = require('./lib/adventure/split');
const { buildGatedBook } = require('./lib/adventure/gate');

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
  const a = { book: null, chain: false, out: null };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '--book') a.book = v[++i];
    else if (v[i] === '--chain') a.chain = true;
    else if (v[i] === '--out') a.out = path.resolve(v[++i]);
  }
  return a;
}
function safeId(s) { return String(s || '').replace(/[\\/:*?"<>|]+/g, '_'); }

function main() {
  const a = args();
  if (!a.book) { console.error('必须指定 --book "书名"'); process.exit(1); }
  const dirs = fs.readdirSync(SRC, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== 'raw').map(e => path.join(SRC, e.name));
  const dir = dirs.find(d => path.basename(d) === a.book || path.basename(d).indexOf(a.book) !== -1);
  if (!dir) { console.error('找不到书：' + a.book); process.exit(1); }
  const bookId = path.basename(dir);
  const sp = splitBook(dir);
  const outDir = path.join(OUT_ROOT, safeId(bookId));
  const extractions = [];
  sp.chapters.forEach(ch => {
    const p = path.join(outDir, safeId(ch.id) + '.json');
    if (!fs.existsSync(p)) return;
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (j && j.extraction) extractions.push({ index: ch.index, chapterId: ch.id, title: ch.title, extraction: j.extraction });
    } catch (e) { console.warn('跳过坏 JSON：' + p); }
  });
  if (!extractions.length) { console.error('没有找到抽取结果（先跑 W5-05 --mock/--run）：' + outDir); process.exit(1); }
  const OD = loadGame();
  const built = buildGatedBook({
    id: bookId, name: bookId, description: '由 W5-06 门控生成（' + extractions.length + ' 章有抽取）',
    chapters: sp.chapters, extractions: extractions, linkStrategy: a.chain ? 'chain' : 'none'
  });
  const verify = OD.verifyChapters(built.pack);
  const out = a.out || path.join(outDir, 'gated.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(Object.assign({ meta: { generatedAt: new Date().toISOString(), bookId: bookId, warnings: built.warnings, verify: verify } }, built.pack), null, 2), 'utf8');
  console.log(JSON.stringify({ book: bookId, chapters: built.stats.chapters, extracted: extractions.length, regions: built.stats.regions, npcs: built.stats.npcs, encounters: built.stats.encounters, clues: built.stats.clues, verifyErrors: verify.errors.length, verifyWarnings: verify.warnings.length }));
  if (built.warnings.length) console.log('门控提醒：' + built.warnings.slice(0, 5).join('；'));
  if (verify.errors.length) { console.error('verifyChapters 错误：\n  ' + verify.errors.slice(0, 10).join('\n  ')); process.exitCode = 1; }
  console.log('→ ' + out);
}
main();
