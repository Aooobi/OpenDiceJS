/* 怪物数据对比分析:项目怪物库 ↔ 5eTools CSV(2026-08-25)
   输出:匹配率、差异统计、CR 差异清单(用户重点:僵尸/丧尸等相近怪) */
const path = require('path');
const PROJECT = path.resolve(__dirname, '..', '..');   // 2026-09-15：改相对定位（原硬编码绝对路径）
const B = path.join(PROJECT, 'js') + path.sep;
global.window = global; global.OD = {};
require(B + 'data.js');
require(B + 'monsters.js');
const OD = global.OD;
const fs = require('fs');
// 2026-09-16 修：原实现有两处坏账——① 先用 latin1 读项目内 csv「手动转 UTF-8」（读出来仍是 GBK
// 字节流），② 结果被下面那行整个丢弃；而真正使用的 %TEMP%/monsters-5etools.csv 是手工转码文件，
// 不存在必抛 ENOENT。现直接读项目内已转码的 UTF-8 源——与生成器 gen-monsters.js 同源同列
// （按表头名索引，所需 12 列全在：英文名/中文名/挑战等级CR/生命值HP/护甲AC/力量/敏捷/体质/智力/感知/魅力/速度）。
const csvText = fs.readFileSync(path.join(PROJECT, 'dnd参考文件', '5eTools怪物信息-utf8.csv'), 'utf8');

// 解析 CSV(引号内逗号容错)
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
const rows = parseCSV(csvText);
const head = rows[0].map(h => h.trim());
const idx = Object.fromEntries(head.map((h, i) => [h, i]));
const norm = s => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
// 英文名索引(标准源优先:MM/VGM/MPMM,去重后保留第一个)
const byEn = {};
rows.slice(1).forEach(r => {
  const en = norm(r[idx['英文名']]);
  if (!en) return;
  if (!byEn[en]) byEn[en] = r;
});
const crVal = s => {
  const t = String(s || '').trim();
  const m = t.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (m) return +m[1] / +m[2];
  const d = t.match(/^(\d+)月(\d+)日$/);   // Excel 日期化:1/4 → "1月4日"
  if (d) return +d[1] / +d[2];
  const v = parseFloat(t);
  return isNaN(v) ? null : v;
};
// id 别名(项目 id 与官方英文名差异/拼写)
const ALIAS = {
  zombies: 'zombie', bear: 'brown-bear', gelatiouscube: 'gelatinous-cube',
  remorhazes: 'remorhaz', youngremorhazes: 'young-remorhaz'
};
const normEn = id => ALIAS[id] || id;

// 项目怪物库
const mine = OD.MONSTERS.map(m => ({ m, en: norm(normEn(m.id)), cn: m.name }));
let exact = 0, cnOnly = 0, missed = [];
const diffs = { cr: 0, hp: 0, ac: 0, dex: 0, str: 0, con: 0, wis: 0, int: 0, cha: 0, speed: 0 };
const crDiffList = [];
mine.forEach(({ m, en, cn }) => {
  let row = byEn[en];
  let how = 'id';
  if (!row) {
    // 中文名兜底:CSV 中文名唯一匹配
    const cands = rows.slice(1).filter(r => norm(r[idx['中文名']]) === norm(cn));
    const uniq = cands.length === 1 ? cands[0] : null;
    if (uniq) { row = uniq; how = 'cn'; }
  }
  if (!row) { missed.push(m.name + '(' + m.id + ')'); return; }
  if (how === 'id') exact++;
  else cnOnly++;
  const c = {
    cr: crVal(row[idx['挑战等级CR']]), hp: parseFloat(row[idx['生命值HP']]), ac: parseFloat(row[idx['护甲AC']]),
    dex: parseFloat(row[idx['敏捷']]), str: parseFloat(row[idx['力量']]), con: parseFloat(row[idx['体质']]),
    wis: parseFloat(row[idx['感知']]), int: parseFloat(row[idx['智力']]), cha: parseFloat(row[idx['魅力']]),
    speed: row[idx['速度']]
  };
  if (c.cr != null && c.cr !== crVal(m.cr)) { diffs.cr++; crDiffList.push(m.name + ': 项目CR ' + m.cr + ' → 官方 ' + c.cr + '(' + how + ')'); }
  if (c.hp && c.hp !== m.hp) diffs.hp++;
  if (c.ac && c.ac !== m.ac) diffs.ac++;
  if (c.dex && c.dex !== m.dex) diffs.dex++;
  if (c.str && c.str !== (m.attributes && m.attributes.str)) diffs.str++;
  if (c.con && c.con !== (m.attributes && m.attributes.con)) diffs.con++;
  if (c.wis && c.wis !== (m.attributes && m.attributes.wis)) diffs.wis++;
  if (c.int && c.int !== (m.attributes && m.attributes.int)) diffs.int++;
  if (c.cha && c.cha !== (m.attributes && m.attributes.cha)) diffs.cha++;
  const speedNum = s => { const n = String(s || '').match(/(\d+)\s*英尺/); return n ? +n[1] : null; };
  if (speedNum(c.speed) != null && speedNum(c.speed) !== m.speed) diffs.speed++;
});
console.log('项目怪物总数:', mine.length);
console.log('英文名精确匹配:', exact, '| 中文名唯一匹配:', cnOnly, '| 未匹配:', missed.length);
console.log('未匹配清单:', missed.join('、'));
console.log('差异计数: CR=' + diffs.cr + ' HP=' + diffs.hp + ' AC=' + diffs.ac +
  ' str=' + diffs.str + ' dex=' + diffs.dex + ' con=' + diffs.con + ' wis=' + diffs.wis + ' int=' + diffs.int + ' cha=' + diffs.cha + ' speed=' + diffs.speed);
console.log('=== CR 差异清单(前 40) ===');
crDiffList.slice(0, 40).forEach(l => console.log('  ' + l));
