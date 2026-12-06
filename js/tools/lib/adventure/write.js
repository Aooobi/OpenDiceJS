/* ==== write.js · 冒险书产物写出（W5-07） · 2026-11-15 ====
   把 gate.js 的 pack + 切章文本写成**书包**：
     book.json / index.json / worlds/<id>/<ch>.md
   T0 才能额外生成 js/books/<id>.js（公开仓内置）；T1/T3 默认只做本地书包。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

function safeId(s) { return String(s || 'book').replace(/[^\w\u4e00-\u9fa5.-]+/g, '_').replace(/^\.+/, '_').slice(0, 100) || 'book'; }
function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}
function chapterFile(id, ch, i) {
  const n = Number(ch.order != null ? ch.order : (ch.index != null ? ch.index : i + 1));
  return 'ch-' + String(n).padStart(2, '0') + '.md';
}

/** chapters = W5-03 的数组（要有 text）；pack = W5-06 生成的 pack。 */
function makePackage(opts) {
  opts = opts || {};
  const pack = opts.pack || {};
  const script = pack.script || {};
  const id = safeId(opts.id || script.id || 'book');
  const src = (opts.chapters || []).slice();
  const chapters = (pack.chapters || []).map((ch, i) => {
    const hit = src.find(c => Number(c.index) === Number(ch.index)) || {};
    const n = Number(ch.order != null ? ch.order : (ch.index != null ? ch.index : i + 1));
    const file = chapterFile(id, ch, i);
    return {
      id: 'ch-' + String(n).padStart(2, '0'), index: ch.index != null ? ch.index : n, order: n,
      title: ch.title || hit.title || ('第 ' + n + ' 章'),
      textRef: 'worlds/' + id + '/' + file,
      text: String(hit.text == null ? '' : hit.text)
    };
  });
  const tier = String(opts.tier || 'T1').toUpperCase();
  const meta = {
    schemaVersion: 2, id: id, name: script.name || id, description: script.description || '',
    tier: tier, license: opts.license || 'unknown',
    sourceInfo: { code: opts.code || '', page: null, license: opts.license || 'unknown', pack: tier === 'T0' ? 'builtin' : 'local' },
    cover: { kind: 'svg', src: '', seed: id },
    chapters: chapters.map(c => ({ id: c.id, index: c.index, order: c.order, title: c.title, textRef: c.textRef })),
    regions: pack.regions || [], npcs: pack.npcs || [], generatedAt: new Date().toISOString()
  };
  const book = {
    id: id, name: meta.name, description: meta.description,
    modes: ['llm'], worldbook: '',
    scene: { gridWidth: 14, gridHeight: 9, obstacles: [], spawns: [] },
    regions: pack.regions || [], npcs: pack.npcs || [], chapters: pack.chapters || [],
    llm: { worldview: script.worldview || '', opening: script.opening || '', goal: script.goal || '',
      endCondition: script.endCondition || '', style: script.style || '', extra: script.extra || '',
      scanDepth: 4, dmRules: { useDefault: true, extra: [] }, pool: [], entries: opts.entries || [] }
  };
  return { meta: meta, book: book, chapters: chapters, pack: pack };
}

function writePackage(root, pkg) {
  const base = path.join(root, safeId(pkg.meta.id));
  writeAtomic(path.join(base, 'book.json'), JSON.stringify(pkg.meta, null, 2));
  /* W5-08：给现成的「导入 JSON」按钮一个可直接吃的文件（kind=script）。 */
  writeAtomic(path.join(base, 'book.import.json'), JSON.stringify({ kind: 'script', version: 1, data: pkg.book }, null, 2));
  pkg.chapters.forEach(c => {
    const rel = c.textRef.replace(/^worlds\//, '');
    writeAtomic(path.join(base, c.textRef), c.text);
  });
  const idxFile = path.join(root, 'index.json');
  let idx = { books: [] };
  try { idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')); } catch (e) { idx = { books: [] }; }
  idx.books = (idx.books || []).filter(b => b && b.id !== pkg.meta.id);
  idx.books.push({ id: pkg.meta.id, name: pkg.meta.name, tier: pkg.meta.tier, chapters: pkg.chapters.length, cover: pkg.meta.cover });
  writeAtomic(idxFile, JSON.stringify(idx, null, 2));
  return { dir: base, index: idxFile };
}

/** 只有 T0 允许写进 js/books（公开仓内置）。返回文件路径。 */
function writeJsBook(root, pkg) {
  if (pkg.meta.tier !== 'T0') throw new Error('只有 T0 书能写 js/books（当前 ' + pkg.meta.tier + '）');
  safeId(pkg.meta.id);
  const payload = { script: pkg.book, regions: pkg.book.regions, npcs: pkg.book.npcs, chapters: pkg.book.chapters };
  const js = '/* ' + pkg.meta.id + ' · W5-07 生成物，勿手改；源：content-packs/' + pkg.meta.id + ' */\n' +
    '(function(){var OD=window.OD||{};OD.registerChapterScript(' + JSON.stringify(payload) + ');})();\n';
  const file = path.join(root, safeId(pkg.meta.id) + '.js');
  writeAtomic(file, js);
  return file;
}

module.exports = { makePackage, writePackage, writeJsBook, safeId };
