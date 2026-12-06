/* 物品审计:现有 ITEMS(除卷轴)与 5eTools CSV 匹配分析(2026-08-25) */
const fs = require('fs');
const path = require('path');
global.window = global; global.OD = {};
const PROJECT = path.resolve(__dirname, '..', '..');   // 2026-09-15：改相对定位（原硬编码绝对路径）
const B = path.join(PROJECT, 'js') + path.sep;
require(B + 'data.js');
require(B + 'scrolls.js');
const OD = global.OD;

const csv = fs.readFileSync(path.join(PROJECT, 'dnd参考文件', '5eTools物品信息-utf8.csv'), 'utf8');
function parseCSV(text) {
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
    else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (row.length) rows.push(row);
  return rows;
}
const rows = parseCSV(csv);
const head = rows[0].map(h => h.trim());
const idx = Object.fromEntries(head.map((h, i) => [h, i]));
const norm = s => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
// 英文名索引(去重取第一个;有描述的行优先)
const byEn = {};
rows.slice(1).forEach(r => {
  const en = norm(r[idx['英文名']]);
  if (!en || byEn[en]) return;
  byEn[en] = r;
});
const byCn = {};
rows.slice(1).forEach(r => {
  const cn = norm(r[idx['中文名']]);
  if (!cn || byCn[cn]) return;
  byCn[cn] = r;
});

// 现有物品(除卷轴)
const mine = OD.ITEMS.filter(x => x.category !== 'scroll');
let matched = 0, byCnOnly = 0, missed = [];
mine.forEach(it => {
  let row = byEn[norm(it.id)] || byEn[norm(it.name)];
  let how = 'id/en';
  if (!row) { const c = byCn[norm(it.name)]; if (c) { row = c; how = 'cn'; } }
  if (!row) { missed.push(it.id + '(' + it.name + ')'); return; }
  if (how === 'cn') byCnOnly++;
  else matched++;
});
console.log('现有非卷轴物品:', mine.length);
console.log('英文匹配:', matched, '| 中文名匹配:', byCnOnly, '| 未匹配:', missed.length);
console.log('未匹配清单:', missed.join('、'));
// CSV 统计
const types = {};
rows.slice(1).forEach(r => { const t = r[idx['类型']] || '?'; types[t] = (types[t] || 0) + 1; });
console.log('CSV 类型分布:', JSON.stringify(types, null, 0));
