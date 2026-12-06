/* ============================================================
   source-core.js · 源剧本**文件**层（2026-09-26 用户拍板 A：源文本存根目录文件）
   ----------------------------------------------------------------------------
   用户原话：「我建议源文本还是存根目录文件，别存浏览器了」+「直接文件读写呢？单独根目录起一个文件夹」
   + 拍板 A：「本地服务 + worlds/<书id>/*.md 直接读写」。
   ⚠ **为什么需要这个服务**：浏览器（尤其 `file://` 直开的页面）**没有任何权限读写项目目录**——
   这是浏览器安全模型，不是实现偷懒。所以"直接文件读写"的唯一解法是：页面把章节发到本机服务，
   由本机 Node 落盘。**没开服务时**客户端会自动退回浏览器存储（见 `js/store.js` 的 `srcBackend`）。

   目录形态（与 UI 里显示的"游戏根目录"一致，人类可读/可备份/可 git）：
     <项目根>/worlds/<bookId>/_index.json          ← 章序 + 标题（文件本体仍是纯文本）
     <项目根>/worlds/<bookId>/<chapterId>.md       ← 一章一个文件
   ⚠ **安全**：只允许访问 `<项目根>/worlds/` 之下；bookId/chapterId 一律 `[A-Za-z0-9_-]{1,64}`
     白名单（**从根上杜绝 `../` 目录穿越**）；服务只绑 127.0.0.1（见 server.js）。

   本文件是**纯逻辑**（只依赖 fs/path），HTTP 胶水在 `server.js`、单测在 `js/test/source-core.test.js`。
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_CHARS = 250000;          // 单章上限 25 万字（与客户端 `store.srcMaxChars()` 同一把尺子）

const bad = reason => { const e = new Error(reason); e.code = 'EBADSRC'; return e; };
function safeId(v, what) {
  const s = String(v == null ? '' : v);
  if (!ID_RE.test(s)) throw bad('非法的' + (what || 'id') + '（只允许字母数字下划线短横线，≤64 字符）');
  return s;
}

/** 源文本根目录（默认 `<项目根>/worlds`；测试可传自己的 root） */
function srcRoot(root) { return path.join(root || path.resolve(__dirname, '..'), 'worlds'); }
function bookDir(bookId, root) { return path.join(srcRoot(root), safeId(bookId, '书 id')); }
function chapterFile(bookId, chId, root) { return path.join(bookDir(bookId, root), safeId(chId, '章节 id') + '.md'); }

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function readIndex(bookId, root) {
  try {
    const raw = fs.readFileSync(path.join(bookDir(bookId, root), '_index.json'), 'utf8');
    const j = JSON.parse(raw);
    return (j && Array.isArray(j.chapters)) ? j.chapters.filter(c => c && ID_RE.test(String(c.id))) : [];
  } catch (e) { return []; }
}
function writeIndex(bookId, list, root) {
  const dir = bookDir(bookId, root);
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, '_index.json'),
    JSON.stringify({ chapters: list.map(c => ({ id: c.id, title: c.title || '', order: c.order || 0,
      chars: c.chars || 0, updatedAt: c.updatedAt || 0 })) }, null, 2), 'utf8');
}
/** 磁盘上真实存在的章节文件（索引丢了/手工放了文件 ⇒ 也能列出来） */
function filesOnDisk(bookId, root) {
  try {
    return fs.readdirSync(bookDir(bookId, root))
      .filter(f => /\.(md|markdown|txt)$/i.test(f))
      .map(f => f.replace(/\.(md|markdown|txt)$/i, ''));
  } catch (e) { return []; }
}

/** 列章节目录（不带正文）——索引 + 磁盘合并：**手工丢进来的 .md 也会出现**（order 排在已知之后） */
function listChapters(bookId, root) {
  const idx = readIndex(bookId, root);
  const seen = {};
  const out = [];
  idx.forEach(c => {
    const id = String(c.id);
    seen[id] = 1;
    let chars = c.chars;
    if (!chars) { try { chars = fs.readFileSync(chapterFile(bookId, id, root), 'utf8').length; } catch (e) { chars = 0; } }
    out.push({ id: id, title: c.title || id, order: c.order || 0, chars: chars, updatedAt: c.updatedAt || 0 });
  });
  let extra = 1;
  filesOnDisk(bookId, root).forEach(id => {
    if (seen[id] || id === '_index') return;
    let chars = 0;
    try { chars = fs.readFileSync(chapterFile(bookId, id, root), 'utf8').length; } catch (e) { chars = 0; }
    out.push({ id: id, title: id, order: 1000 + extra++, chars: chars, updatedAt: 0 });
  });
  return out.sort((a, b) => (a.order - b.order) || (a.id < b.id ? -1 : 1));
}
function readChapter(bookId, chId, root) {
  const id = safeId(chId, '章节 id');
  let text = null;
  try { text = fs.readFileSync(chapterFile(bookId, id, root), 'utf8'); } catch (e) { return null; }
  const meta = readIndex(bookId, root).find(c => String(c.id) === id) || {};
  return { id: id, title: meta.title || id, text: text, order: meta.order || 0 };
}
function writeChapter(bookId, chId, ch, root) {
  const id = safeId(chId, '章节 id');
  const text = String((ch && ch.text) == null ? '' : ch.text);
  if (text.length > MAX_CHARS) return { ok: false, reason: 'toolong', bytes: text.length, limit: MAX_CHARS };
  const dir = bookDir(bookId, root);
  ensureDir(dir);
  fs.writeFileSync(chapterFile(bookId, id, root), text, 'utf8');
  const list = readIndex(bookId, root).filter(c => String(c.id) !== id);
  list.push({ id: id, title: String((ch && ch.title) || id).slice(0, 80),
    order: Number.isFinite(ch && ch.order) ? ch.order : list.length + 1, chars: text.length, updatedAt: Date.now() });
  writeIndex(bookId, list.sort((a, b) => (a.order - b.order) || 0), root);
  return { ok: true, reason: '', bytes: text.length };
}
function deleteChapter(bookId, chId, root) {
  const id = safeId(chId, '章节 id');
  try { fs.unlinkSync(chapterFile(bookId, id, root)); } catch (e) { /* 已不在也算成功 */ }
  writeIndex(bookId, readIndex(bookId, root).filter(c => String(c.id) !== id), root);
  return { ok: true };
}
/** 清掉整本书的源文本（删书时回收）；`_index.json` 也删 ⇒ 目录空掉 */
function clearBook(bookId, root) {
  try { fs.rmSync(bookDir(bookId, root), { recursive: true, force: true }); } catch (e) { return { ok: false }; }
  return { ok: true };
}
/** 占用统计：`{ totalChars, chapters, perBook }`（面板/设置页显示用） */
function usage(root) {
  const base = srcRoot(root);
  const perBook = {};
  let total = 0, chapters = 0;
  let books = [];
  try { books = fs.readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch (e) { books = []; }
  books.forEach(b => {
    if (!ID_RE.test(b)) return;
    let n = 0;
    try { n = listChapters(b, root).reduce((s, c) => s + (c.chars || 0), 0); } catch (e) { n = 0; }
    perBook[b] = n; total += n;
    try { chapters += listChapters(b, root).length; } catch (e) { /* ignore */ }
  });
  return { totalChars: total, chapters: chapters, perBook: perBook };
}

module.exports = { ID_RE, MAX_CHARS, safeId, srcRoot, bookDir, listChapters, readChapter, writeChapter, deleteChapter, clearBook, usage };
