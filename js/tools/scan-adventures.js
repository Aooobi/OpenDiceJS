/* ==== scan-adventures.js · 冒险书盘点（W5-01） · 2026-11-15 ====
   用法：node js/tools/scan-adventures.js [--json path]
   扫描 dnd参考文件/冒险模组/<书名>/（排除 raw/ 的 5eTools JSON），产出 catalog.json：
   书名/章数/字数/全文 txt/许可证据/判定。只读元数据与制作组版权页，不复制正文。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'dnd参考文件', '冒险模组');
const DEF_JSON = path.join(ROOT, 'scratch', '_tmp-books', 'catalog.json');

function args() {
  const a = { json: DEF_JSON };
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--json') a.json = path.resolve(process.argv[++i]);
  }
  return a;
}

function decode(buf) {
  const s = buf.toString('utf8');
  return s.indexOf('\uFFFD') >= 0 ? buf.toString('latin1') : s;
}

function firstLine(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (const l of lines) {
    const t = l.replace(/^#+\s*/, '').trim();
    if (t) return t.slice(0, 80);
  }
  return '';
}

function scanBook(dir) {
  const name = path.basename(dir);
  const files = [];
  (function walk(d) {
    fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(p);
    });
  })(dir);
  const md = files.filter(f => /\.md$/i.test(f)).sort();
  const txt = files.filter(f => /\.txt$/i.test(f)).sort();
  const chapterFiles = md.filter(f => !/制作组|版权|README|LICENSE|许可|说明/i.test(path.basename(f)));
  let chars = 0;
  md.concat(txt).forEach(f => {
    try { chars += decode(fs.readFileSync(f)).length; } catch (e) {}
  });
  let firstHeading = '';
  if (chapterFiles.length) {
    try { firstHeading = firstLine(decode(fs.readFileSync(chapterFiles[0]))); } catch (e) {}
  }
  const lf = files.filter(f => /制作组|版权|LICENSE|许可|README|说明/i.test(path.basename(f)));
  const ev = [];
  let textForLicense = '';
  lf.forEach(f => {
    try { textForLicense += '\n' + decode(fs.readFileSync(f)).slice(0, 20000); } catch (e) {}
  });
  const pats = [
    ['CC0', /CC0/i], ['CC-BY', /CC[- ]BY/i], ['Creative Commons', /Creative Commons/i],
    ['ORC', /\bORC\b/], ['OGL', /Open Game License|\bOGL\b/i], ['Public Domain', /Public Domain|公有领域/i],
    ['WotC', /Wizards of the Coast|\bWotC\b/i], ['版权声明', /©|Copyright|版权所有|All rights reserved/i]
  ];
  pats.forEach(([label, re]) => {
    const m = String(textForLicense).match(re);
    if (m) ev.push(label + ': ' + String(textForLicense).slice(Math.max(0, m.index - 40), m.index + 80).replace(/\s+/g, ' ').trim());
  });
  const open = ev.some(x => /^(CC0|CC-BY|Creative Commons|ORC|OGL|Public Domain):/.test(x));
  const wotc = ev.some(x => /^(WotC|版权声明):/.test(x));
  /* 判定口径：找到开放许可且没有版权声明 ⇒ open；有 WotC/版权 ⇒ restricted；
     其余 = unverified（没有开放许可声明 ⇒ 不进 T0，按 T3 处理）。 */
  const verdict = open && !wotc ? 'open' : (wotc ? 'restricted' : 'unverified');
  return {
    id: name.replace(/[^\w\u4e00-\u9fa5]+/g, '-').toLowerCase(),
    dir: name,
    title: name,
    firstHeading,
    chapters: chapterFiles.length,
    mdFiles: md.length,
    txtFiles: txt.length,
    chars,
    fullText: txt.some(f => { try { return fs.statSync(f).size > 20000; } catch (e) { return false; } }),
    license: verdict,
    licenseFiles: lf.map(f => path.relative(dir, f)),
    evidence: ev.slice(0, 6)
  };
}

function main() {
  const a = args();
  if (!fs.existsSync(SRC)) { console.error('找不到 ' + SRC); process.exit(1); }
  const dirs = fs.readdirSync(SRC, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== 'raw').map(e => path.join(SRC, e.name));
  const books = dirs.map(scanBook).sort((x, y) => x.dir.localeCompare(y.dir, 'zh'));
  const total = {
    books: books.length,
    chapters: books.reduce((n, b) => n + b.chapters, 0),
    chars: books.reduce((n, b) => n + b.chars, 0),
    fullText: books.filter(b => b.fullText).length,
    open: books.filter(b => b.license === 'open').length,
    restricted: books.filter(b => b.license === 'restricted').length,
    unverified: books.filter(b => b.license === 'unverified').length
  };
  const out = { generatedAt: new Date().toISOString(), source: 'dnd参考文件/冒险模组', total, books };
  fs.mkdirSync(path.dirname(a.json), { recursive: true });
  fs.writeFileSync(a.json, JSON.stringify(out, null, 2), 'utf8');
  console.log(JSON.stringify(total));
  console.log('→ ' + a.json);
}
main();
