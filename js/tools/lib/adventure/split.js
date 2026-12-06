/* ==== split.js · 冒险书切章器（W5-03） · 2026-11-15 ====
   职责：
     · 有 .md ⇒ 一章一个文件（排序；标题取首个标题行，缺省用文件名）
     · 只有 .txt ⇒ 按标题正则切（中文章节 / Markdown 标题 / Chapter N / 附录 / 前言…）
     · 没有标题 ⇒ 整本一章，lowConfidence=true（显式标注，不假装切好了）
   纯 Node、零依赖；**不写正文到仓库**，只给上层生成器返回章节对象。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const CREDIT = /制作组|版权|README|LICENSE|许可|说明/i;

/** 标题行正则：行首（可缩进）的章节名；正文里行内的“第一章”不算 */
const HEADING = new RegExp([
  '^#{1,4}\\s+\\S',                              // Markdown #
  '^第\\s*[0-9一二三四五六七八九十百零〇两]+\\s*[章节回部卷篇]', // 第一章 / 第 2 节
  '^Chapter\\s+[0-9IVXLC]+\\b',                  // Chapter 1
  '^CHAPTER\\s+[0-9IVXLC]+\\b',
  '^Appendix\\s+[A-Z0-9]+\\b',
  '^附录\\s*[A-Z0-9一二三四五六七八九十]+',
  '^(前言|引言|序章|序言|结语|尾声|后记|导言)\\s*$',
  '^(前言|引言|序章|序言|结语|尾声|后记|导言)[：:\\s]'
].join('|'), 'i');

function decode(buf) {
  const s = buf.toString('utf8');
  return s.indexOf('\uFFFD') >= 0 ? buf.toString('latin1') : s;
}
function readText(f) { return decode(fs.readFileSync(f)).replace(/^\uFEFF/, ''); }
function cleanHeading(line) {
  return String(line || '').replace(/^#{1,4}\s*/, '').replace(/^\s+|\s+$/g, '').slice(0, 120);
}
function headingTitle(text, fallback) {
  const lines = String(text || '').split(/\r?\n/);
  for (const l of lines) {
    if (HEADING.test(l)) {
      const t = cleanHeading(l);
      if (t) return t;
    }
  }
  return fallback || '';
}
function fileTitle(f) {
  return path.basename(f).replace(/\.md$/i, '').replace(/^\s*\d+\s*[._-]?\s*/, '').trim();
}
function isCredit(f) { return CREDIT.test(path.basename(f)); }

/** 有 md：一章一个文件（排除制作组/版权页；若全是版权页则回退全部） */
function chaptersFromMd(dir, bookId) {
  let md = fs.readdirSync(dir).filter(f => /\.md$/i.test(f)).sort();
  const content = md.filter(f => !isCredit(f));
  if (content.length) md = content;
  return md.map((f, i) => {
    const text = readText(path.join(dir, f));
    return {
      id: 'ch-' + String(i + 1).padStart(2, '0'),
      index: i + 1,
      order: i + 1,
      title: headingTitle(text, fileTitle(f)),
      textRef: 'worlds/' + bookId + '/ch-' + String(i + 1).padStart(2, '0') + '.md',
      sourceFile: f,
      chars: text.length,
      text: text
    };
  });
}

/** 只有 txt：按标题行切；没有标题 ⇒ 整本一章 + lowConfidence */
function chaptersFromText(text, bookId) {
  const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const marks = [];
  lines.forEach((l, i) => {
    if (HEADING.test(l) && cleanHeading(l)) marks.push(i);
  });
  const chapters = [];
  if (!marks.length) {
    chapters.push({
      id: 'ch-01', index: 1, order: 1,
      title: headingTitle(src, '全文'),
      textRef: 'worlds/' + bookId + '/ch-01.md',
      chars: src.length,
      text: src,
      lowConfidence: true
    });
    return { chapters, lowConfidence: true };
  }
  // 第一个标题前的正文（前言）
  if (marks[0] > 0) {
    const pre = lines.slice(0, marks[0]).join('\n').trim();
    if (pre) chapters.push({
      id: 'ch-01', index: 1, order: 1,
      title: '前言',
      textRef: 'worlds/' + bookId + '/ch-01.md',
      chars: pre.length,
      text: pre,
      lowConfidence: false
    });
  }
  marks.forEach((start, k) => {
    const end = k + 1 < marks.length ? marks[k + 1] : lines.length;
    const title = cleanHeading(lines[start]);
    const body = lines.slice(start + 1, end).join('\n').trim();
    if (!body) return;   // 只有标题、没有正文的（目录行）跳过
    const n = chapters.length + 1;
    chapters.push({
      id: 'ch-' + String(n).padStart(2, '0'), index: n, order: n,
      title: title || ('第 ' + n + ' 章'),
      textRef: 'worlds/' + bookId + '/ch-' + String(n).padStart(2, '0') + '.md',
      chars: body.length,
      text: body,
      lowConfidence: false
    });
  });
  return { chapters, lowConfidence: false };
}

/** 切一本：md 优先；forceTxt 或没有可用 md 时读最大的 .txt */
function splitBook(dir, opts) {
  opts = opts || {};
  const bookId = path.basename(dir);
  const hasMd = fs.existsSync(dir) && fs.readdirSync(dir).some(f => /\.md$/i.test(f));
  if (hasMd && !opts.forceTxt) {
    const chapters = chaptersFromMd(dir, bookId);
    return { bookId, source: 'md', chapters, lowConfidence: chapters.length === 0 };
  }
  const txt = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.txt$/i.test(f)).sort((a, b) => {
    try { return fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size; } catch (e) { return 0; }
  }) : [];
  if (!txt.length) return { bookId, source: 'none', chapters: [], lowConfidence: true };
  const f = path.join(dir, txt[0]);
  const r = chaptersFromText(readText(f), bookId);
  return { bookId, source: 'txt', textFile: txt[0], chapters: r.chapters, lowConfidence: r.lowConfidence };
}

module.exports = { splitBook, chaptersFromMd, chaptersFromText, HEADING };
