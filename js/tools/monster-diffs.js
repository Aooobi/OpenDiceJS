/* 怪物字段级差异详情(2026-08-25):项目怪物库 ↔ 5eTools CSV 逐字段对比 */
const fs = require('fs');
const path = require('path');
const PROJECT = path.resolve(__dirname, '..', '..');
// 2026-09-16 修：原读 %TEMP% 下的手工转码文件（不存在必抛 ENOENT）→ 改读项目内 UTF-8 源
// （与 audit-monsters.js / gen-monsters.js 同源同列）
const csv = fs.readFileSync(path.join(PROJECT, 'dnd参考文件', '5eTools怪物信息-utf8.csv'), 'utf8');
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
const byEn = {};
rows.slice(1).forEach(r => { const en = norm(r[idx['英文名']]); if (en && !byEn[en]) byEn[en] = r; });
global.window = global; global.OD = {};
require(path.join(PROJECT, 'js', 'data.js'));
require(path.join(PROJECT, 'js', 'monsters.js'));
const OD = global.OD;
const crVal = s => {
  const t = String(s || '').trim();
  const m = t.match(/^(\d+)\s*\/\s*(\d+)$/); if (m) return +m[1] / +m[2];
  const d = t.match(/^(\d+)月(\d+)日$/); if (d) return +d[1] / +d[2];
  const v = parseFloat(t); return isNaN(v) ? null : v;
};
const ALIAS = { zombies: 'zombie', bear: 'brown-bear', gelatiouscube: 'gelatinous-cube', remorhazes: 'remorhaz', youngremorhazes: 'young-remorhaz' };
const speedNum = s => { const n = String(s || '').match(/(\d+)\s*英尺/); return n ? +n[1] : null; };
const fmt = v => (v == null ? '?' : v);
let n = 0;
OD.MONSTERS.forEach(m => {
  const row = byEn[norm(ALIAS[m.id] || m.id)];
  if (!row) return;
  const c = { cr: crVal(row[idx['挑战等级CR']]), hp: parseFloat(row[idx['生命值HP']]), ac: parseFloat(row[idx['护甲AC']]),
    str: parseFloat(row[idx['力量']]), dex: parseFloat(row[idx['敏捷']]), con: parseFloat(row[idx['体质']]),
    wis: parseFloat(row[idx['感知']]), int: parseFloat(row[idx['智力']]), cha: parseFloat(row[idx['魅力']]),
    spd: speedNum(row[idx['速度']]) };
  const diffs = [];
  if (c.cr != null && c.cr !== crVal(m.cr)) diffs.push('CR ' + m.cr + '→' + c.cr);
  if (c.hp && c.hp !== m.hp) diffs.push('HP ' + m.hp + '→' + c.hp);
  if (c.ac && c.ac !== m.ac) diffs.push('AC ' + m.ac + '→' + c.ac);
  const A = m.attributes || {};
  if (c.str && c.str !== A.str) diffs.push('力量 ' + fmt(A.str) + '→' + c.str);
  if (c.dex && c.dex !== m.dex) diffs.push('敏捷 ' + fmt(m.dex) + '→' + c.dex);
  if (c.con && c.con !== A.con) diffs.push('体质 ' + fmt(A.con) + '→' + c.con);
  if (c.wis && c.wis !== A.wis) diffs.push('感知 ' + fmt(A.wis) + '→' + c.wis);
  if (c.int && c.int !== A.int) diffs.push('智力 ' + fmt(A.int) + '→' + c.int);
  if (c.cha && c.cha !== A.cha) diffs.push('魅力 ' + fmt(A.cha) + '→' + c.cha);
  if (c.spd != null && c.spd !== m.speed) diffs.push('速度 ' + fmt(m.speed) + '→' + c.spd);
  if (diffs.length) { n++; console.log(m.name + ' (' + m.id + '): ' + diffs.join(' | ')); }
});
console.log('=== 差异怪物总数:', n);
