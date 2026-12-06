/* ============================================================
   verify-chapters.js · 章节化守卫（2026-09-24 用户第 5 项）
   ----------------------------------------------------------------------------
   为什么需要它：章节化之后**同一地点/人物被多章引用**是常态（用户第 2 问：
   「2、3、4 之后是不是都有重复的地点、NPC，这些联动怎么办？」）——
   于是"重复定义 / 悬空引用 / 孤儿实体"从"不可能"变成"随手就犯"，
   而这类错误**不会报错、只会让 DM 少看到一处地点或把两章内容混在一起**（静默）。
   `OD.verifyChapters` 是判据的**唯一真源**（data.js），本脚本只是把它挂到命令行 + 接上抽取产物。

   用法：
     node js/tools/verify-chapters.js                       # 只校验内置剧本/抽取产物（若存在）
     node js/tools/verify-chapters.js <file.json>           # 校验指定 JSON（抽取产物格式）
   退出码：有 E* ⇒ 1（可作守卫）；只有 W* ⇒ 0。
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
global.window = global;
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
global.OD = {};
require(path.join(ROOT, 'js', 'combat-core.js'));
require(path.join(ROOT, 'js', 'data.js'));
require(path.join(ROOT, 'js', 'items-official.js'));
/* 2026-09-30 `gr189`：W4 要查"这个法术门有没有**卷轴物品**兜底"——不 require scrolls.js 的话
   `OD.findItem('scroll-knock')` 恒为假 ⇒ **假 W4**（真书上那两条提醒就是这么来的）。必须放在 items-official 之后。 */
require(path.join(ROOT, 'js', 'scrolls.js'));
require(path.join(ROOT, 'js', 'spells.js'));
require(path.join(ROOT, 'js', 'monsters.js'));
// 2026-09-24：把**生成物**也接上——守卫要查的是"实际装进游戏的那份数据"，
// 只查 scratch 抽取产物等于放过了生成环节（映射错了、裁决没落地，它都看不见）。
const WD = path.join(ROOT, 'js', 'data-waterdeep.js');
if (fs.existsSync(WD)) require(WD);
const OD = global.OD;

/** 抽取产物 → 校验用 book 形状（它本来就是 regions/npcs/chapters，这里只做兜底补齐） */
function loadBook(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { name: (j.script && j.script.name) || path.basename(file), regions: j.regions || [], npcs: j.npcs || [], chapters: j.chapters || [] };
}

function report(title, book) {
  const r = OD.verifyChapters(book);
  console.log('\n=== ' + title + ' ===');
  console.log('  地点 ' + (book.regions || []).length + ' · NPC ' + (book.npcs || []).length +
    ' · 章节 ' + (book.chapters || []).length);
  if (r.errors.length) { console.log('  ❌ 错误 ' + r.errors.length + ' 条：'); r.errors.slice(0, 40).forEach(e => console.log('     · ' + e)); }
  if (r.warnings.length) { console.log('  ⚠ 提醒 ' + r.warnings.length + ' 条：'); r.warnings.slice(0, 20).forEach(e => console.log('     · ' + e)); }
  if (!r.errors.length && !r.warnings.length) console.log('  ✅ 干净');
  return r;
}

let bad = 0;
const arg = process.argv[2];
if (arg) {
  const f = path.isAbsolute(arg) ? arg : path.join(ROOT, arg);
  if (!fs.existsSync(f)) { console.error('❌ 文件不存在：' + f); process.exit(1); }
  if (!report(path.basename(f), loadBook(f)).ok) bad++;
} else {
  // 内置剧本：凡带 chapters 的都查（章节化数据一律长在剧本上）
  const books = (OD.SCRIPTS || []).concat(OD.DEMO_SCRIPTS || []).filter(b => (b.chapters || []).length);
  books.forEach(b => { if (!report('内置剧本 · ' + (b.name || b.id), { regions: b.regions || [], npcs: b.npcs || [], chapters: b.chapters }).ok) bad++; });
  // 抽取产物（深水城四章）——存在就查，这是本轮导入的前置门
  const tmp = path.join(ROOT, 'scratch', '_tmp-waterdeep-ch4.json');
  if (fs.existsSync(tmp)) { if (!report('抽取产物 · 深水城四章（scratch）', loadBook(tmp)).ok) bad++; }
  else console.log('\n（scratch/_tmp-waterdeep-ch4.json 不存在——跳过抽取产物校验）');
  if (!books.length && !fs.existsSync(tmp)) console.log('\n（当前没有任何章节化数据——章节化落地后本守卫才真正开始发挥作用）');
}

console.log('\n----');
console.log(bad ? '❌ 有 ' + bad + ' 份数据未通过校验' : '✅ 全部通过');
process.exit(bad ? 1 : 0);
