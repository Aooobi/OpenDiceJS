/* 法术数据比对分析：项目法术库 ↔ 5eTools 全量法术 CSV（2026-08-27 v2）
   模式同 audit-monsters/audit-items：仅校正现有法术（不新增/不复活已剔除）。
   CSV 混合版本：391 行 XPHB(2024) + 166 行扩展书(2014)。项目法术数值=2014 基准。
   → CSV 2014 行的差异 = 真差异（修正候选）；CSV 2024 行的差异 = 版本差异（列表供用户决策）。
   术语归一化：V/S/M ↔ 语言/姿势/材料 视为等价（项目刻意用缩写）。
   运行：node js/tools/audit-spells.js */
const fs = require('fs');
const path = require('path');
global.window = global; global.OD = {};
const PROJECT = path.resolve(__dirname, '..', '..');   // 2026-09-15：改相对定位（原硬编码绝对路径）
const B = path.join(PROJECT, 'js') + path.sep;
require(B + 'data.js');
require(B + 'spells.js');
const OD = global.OD;

const CSV = path.join(PROJECT, 'dnd参考文件', '5eTools所有法术信息拉取.csv');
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
const rows = parseCSV(fs.readFileSync(CSV, 'utf8').replace(/^\uFEFF/, ''));
const head = rows[0].map(h => h.trim());
const idx = Object.fromEntries(head.map((h, i) => [h, i]));
const norm = s => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const byEn = {};
rows.slice(1).forEach(r => { const en = norm(r[idx['英文名']]); if (en && !byEn[en]) byEn[en] = r; });
const byCn = {};
rows.slice(1).forEach(r => { const cn = norm(r[idx['中文名']]); if (cn && !byCn[cn]) byCn[cn] = r; });
/* id → 官方英文名别名（项目手写 id 与官方名差异：缩写/顺序/专用名拼接） */
const ALIAS = {
  'toll-dead': 'tollthedead', 'hunter-mark': 'huntersmark', 'ray-sickness': 'rayofsickness',
  'tashas-hideous-laughter': 'tashashideouslaughter', 'detect-evil-and-good': 'detectevilandgood',
  'detect-poison-and-disease': 'detectpoisonanddisease', 'purify-food-and-drink': 'purifyfoodanddrink',
  'shield-of-faith': 'shieldoffaith', 'animal-friendship': 'animalfriendship',
  'ensnaring-strike': 'ensnaringstrike', 'hail-of-thorns': 'hailofthorns',
  'speak-with-animals': 'speakwithanimals', 'create-or-destroy-water': 'createordestroywater',
  'spirit-guardians': 'spiritguardians',
  /* 项目 id 拼写不规范（norm 剥掉 of：官方 Ray of Frost → rayoffrost；heal-word 应 Healing Word）：
     仅审计层别名，不动 id（存档/技能/卷轴引用依赖 id） */
  'ray-frost': 'rayoffrost', 'ray-sickness': 'rayofsickness',
  'heal-word': 'healingword', 'protection-from-evil': 'protectionfromevilandgood'
};

/* 收集现有法术（0-1 环 data.js + 2-6 环 spells.js） */
const mine = [];
for (const cls of Object.keys(OD.SPELLS)) {
  const c = OD.SPELLS[cls];
  if (!c || typeof c !== 'object' || !c.label) continue;
  for (const [bucket, arr] of Object.entries(c)) {
    if (!Array.isArray(arr)) continue;
    const lvlOfBucket = bucket === 'cantrips' ? 0 : bucket === 'level1' ? 1 : +bucket.replace('level', '');
    for (const sp of arr) mine.push({ cls, lvl: lvlOfBucket, id: sp.id, name: sp.name, ritual: !!sp.ritual });
  }
}
const seen = new Set();
const unique = mine.filter(sp => { const k = sp.id + '|' + sp.lvl; if (seen.has(k)) return false; seen.add(k); return true; });

/* 归一化：去空格/全角统一；V/S/M 术语映射；"1 动作"→"1动作" */
const termMap = { '语言': 'V', '姿势': 'S', '材料': 'M', '言语': 'V', '手势': 'S' };
function normField(s) {
  let t = String(s || '').replace(/[\s，、；。]/g, '');
  t = t.replace(/语言/g, 'V').replace(/姿势/g, 'S').replace(/材料/g, 'M');
  return t;
}

const lvlNum = s => { const t = String(s || '').trim(); if (t === '戏法') return 0; const m = t.match(/^(\d+)环$/); return m ? +m[1] : null; };
const LVL_ZH = { 2: '二环', 3: '三环', 4: '四环', 5: '五环', 6: '六环' };
function parseDescHead(desc) {
  const m = desc.match(/^((?:零|一|二|三|四|五|六|七|八|九)环) · (.+?) · (.+?) · (.+?) · (.+?)。/);
  if (!m) return null;
  return { time: m[2], range: m[3], comp: m[4], dur: m[5] };
}
/* 距离表示差异：项目把形状并入（"自身（60尺锥状）"），CSV 分开（"60尺"）——不算数值差异 */
function sameRange(a, b) {
  const strip = s => String(s).replace(/自身[（(]|锥状|线状|直线|立方|[）)]/g, '').replace(/\s/g, '');
  return strip(a) === strip(b);
}

const stat = { en: 0, cn: 0, missed: [], v2014: [], v2024: [] };
const diffs = { lvl: [], time14: [], range14: [], dur14: [], comp14: [], ritual: [], name: [] };
const verDiff = [];   // CSV 2024 行的数值差异（版本差异）
unique.forEach(sp => {
  let row = byEn[norm(sp.id)] || (ALIAS[sp.id] ? byEn[ALIAS[sp.id]] : null);
  let how = 'id';
  if (!row) { const c = byCn[norm(sp.name)]; if (c) { row = c; how = 'cn'; } }
  if (!row) { stat.missed.push(sp.id + '(' + sp.name + ')'); return; }
  if (how === 'id') stat.en++; else stat.cn++;
  const rule = String(row[idx['规则']] || '').trim();
  const oLvl = lvlNum(row[idx['环级']]);
  if (oLvl != null && oLvl !== sp.lvl) diffs.lvl.push(sp.id + '(' + sp.name + '): 项目环' + sp.lvl + ' → CSV环' + oLvl);
  const oRitRaw = String(row[idx['仪式']] || '').trim();
  const oRit = oRitRaw && !/无|否/.test(oRitRaw);
  if (oRitRaw && ((oRit && !sp.ritual) || (!oRit && sp.ritual)))
    diffs.ritual.push(sp.id + '(' + sp.name + '): 项目' + (sp.ritual ? '仪式' : '非仪式') + ' → CSV' + (oRit ? '仪式' : '非仪式'));
  const zh = String(row[idx['中文名']] || '').trim();
  if (zh && zh !== sp.name) diffs.name.push(sp.id + '(' + sp.name + ' → ' + zh + ')');
  if (sp.lvl >= 2) {
    const spObj = OD.SPELLS[sp.cls]['level' + sp.lvl].find(x => x.id === sp.id);
    const h = spObj ? parseDescHead(spObj.desc) : null;
    if (h) {
      const oT = normField(row[idx['施法时间']]), oR = normField(row[idx['距离']]),
        oC = normField(row[idx['成分']]), oD = normField(row[idx['持续时间']]);
      const nT = normField(h.time), nR = normField(h.range), nC = normField(h.comp), nD = normField(h.dur);
      const tDiff = oT && nT !== oT, rDiff = oR && nR !== oR && !sameRange(nR, oR),
        cDiff = oC && nC !== oC, dDiff = oD && nD !== oD;
      if (rule === '2014') {
        if (tDiff) diffs.time14.push(sp.id + '(' + sp.name + '): "' + h.time + '" → 官方"' + row[idx['施法时间']] + '"');
        if (rDiff) diffs.range14.push(sp.id + '(' + sp.name + '): "' + h.range + '" → 官方"' + row[idx['距离']] + '"');
        if (cDiff) diffs.comp14.push(sp.id + '(' + sp.name + '): "' + h.comp + '" → 官方"' + row[idx['成分']] + '"');
        if (dDiff) diffs.dur14.push(sp.id + '(' + sp.name + '): "' + h.dur + '" → 官方"' + row[idx['持续时间']] + '"');
        stat.v2014.push(sp.id);
      } else if (rule === '2024') {
        if (tDiff) verDiff.push(sp.id + '(' + sp.name + ') 施法时间: "' + h.time + '" → 2024"' + row[idx['施法时间']] + '"');
        if (rDiff) verDiff.push(sp.id + '(' + sp.name + ') 距离: "' + h.range + '" → 2024"' + row[idx['距离']] + '"');
        if (cDiff) verDiff.push(sp.id + '(' + sp.name + ') 成分: "' + h.comp + '" → 2024"' + row[idx['成分']] + '"');
        if (dDiff) verDiff.push(sp.id + '(' + sp.name + ') 持续: "' + h.dur + '" → 2024"' + row[idx['持续时间']] + '"');
        stat.v2024.push(sp.id);
      }
    }
  }
});

console.log('现有法术（去重）:', unique.length, '| 英文匹配:', stat.en, '| 中文匹配:', stat.cn, '| 未匹配:', stat.missed.length);
if (stat.missed.length) console.log('未匹配:', stat.missed.join('、'));
console.log('2-6 环与 CSV 2014 行配对:', stat.v2014.length, '| 与 CSV 2024 行配对:', stat.v2024.length, '\n');

console.log('==== A. CSV 2014 行（同版本）真差异 —— 修正候选 ====');
console.log('· 环级:', diffs.lvl.length, diffs.lvl.join('；'));
console.log('· 施法时间:', diffs.time14.length); diffs.time14.forEach(d => console.log('    ' + d));
console.log('· 距离:', diffs.range14.length); diffs.range14.forEach(d => console.log('    ' + d));
console.log('· 持续时间:', diffs.dur14.length); diffs.dur14.forEach(d => console.log('    ' + d));
console.log('· 成分:', diffs.comp14.length); diffs.comp14.forEach(d => console.log('    ' + d));
console.log('· 仪式:', diffs.ritual.length); diffs.ritual.forEach(d => console.log('    ' + d));
console.log('· 中文名:', diffs.name.length); diffs.name.forEach(d => console.log('    ' + d));

console.log('\n==== B. CSV 2024 行（XPHB）版本差异 —— 需用户决策 ====');
console.log('共', verDiff.length, '处');
verDiff.forEach(d => console.log('    ' + d));
