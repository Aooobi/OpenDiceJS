/* ============================================================
   gen-db-extra.js · 上游 CSV → js/db-extra.js（OD.DB_EXTRA，生成物）
   跑法：node js/tools/gen-db-extra.js
   ------------------------------------------------------------------
   来源（dnd参考文件/，随项目走、相对定位）：
     5eTools怪物信息-utf8.csv（24 列）· 5eTools物品信息-utf8.csv（16 列）·
     5eTools所有法术信息拉取.csv（17 列）
   为什么要有它（用户 2026-09-30 拍板的 Part B）：
     我们**已经入库**的字段是「战斗/机制要用到的那些」；上游 CSV 里还有一批
     **面向 DM / 资深玩家的说明书字段**（学派 / 施法时间 / 距离 / 成分 / 持续时间 / 同调要求 /
     语言 / 环境 / 阵营 / 传奇动作数 / 来源页码…）——这些正是【手册与数据库】面板要展示的，
     也是 MOD 表单预填的依据。
   ⚠ 它**只服务面板展示与 MOD 预填**：不叫 find*，不参与任何机制，引擎一行都不读它。
   ⚠ 同一 id 可能有多行（各扩展书各一版）：优先取核心书（PHB/MM/DMG），否则取第一行非空。
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
global.window = global;
global.OD = {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
require(path.join(ROOT, 'js', 'combat-core.js'));
require(path.join(ROOT, 'js', 'data.js'));
require(path.join(ROOT, 'js', 'items-official.js'));
require(path.join(ROOT, 'js', 'scrolls.js'));
require(path.join(ROOT, 'js', 'spells.js'));
require(path.join(ROOT, 'js', 'monsters.js'));
const OD = global.OD;
const DATA = path.join(ROOT, 'dnd参考文件');
const OUT = path.join(ROOT, 'js', 'db-extra.js');

/* 引号感知 CSV 解析（与 gen-monsters.js 同款：速度列含引号内逗号，split(',') 会错列） */
function parseCSV(text) {
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
    else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some(x => String(x).trim())) rows.push(row);
      row = [];
    } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); if (row.some(x => String(x).trim())) rows.push(row); }
  return rows;
}
function readCSV(name) {
  const rows = parseCSV(fs.readFileSync(path.join(DATA, name), 'utf8'));
  const head = rows[0].map(h => h.replace(/^\uFEFF/, '').trim());
  const idx = {}; head.forEach((h, i) => { idx[h] = i; });
  return { head, idx, rows: rows.slice(1) };
}
const kebab = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const cell = (r, i) => (i == null || r[i] == null) ? '' : String(r[i]).trim();
const CORE_SRC = /^(PHB|MM|DMG|XPHB|XMM)$/i;

function build(csv, keyOf, pick, keep) {
  const out = {};
  const seen = {};
  csv.rows.forEach(r => {
    const key = keyOf(r);
    if (!key || !keep.has(key)) return;
    const obj = pick(r);
    const keys = Object.keys(obj);
    if (!keys.length) return;
    const src = obj.src || '';
    const prev = seen[key];
    if (!prev) { out[key] = obj; seen[key] = obj; return; }
    if (!CORE_SRC.test(prev.src || '') && CORE_SRC.test(src)) out[key] = obj;   // 核心书优先
  });
  return out;
}
const compact = obj => { const o = {}; Object.keys(obj).forEach(k => { const v = obj[k]; if (v !== '' && v != null) o[k] = v; }); return o; };
/* 归一化键（去掉所有非字母数字）：
   库里有一批 id 是「英文名丢了空格」的形态（drowelite-warrior / grickalpha / zombies），
   CSV 写的是「Drow Elite Warrior」⇒ 精确 kebab 匹配不上，用归一化兜底（与 gen-monsters 同款 norm 口径）。 */
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/* ---------------- 怪物 ---------------- */
const MON_IDS = new Set(OD.MONSTERS.map(m => m.id));
const NORM_MON = {}; OD.MONSTERS.forEach(m => { NORM_MON[norm(m.id)] = m.id; });
const monCsv = readCSV('5eTools怪物信息-utf8.csv');
const monKeyOf = r => { const en = cell(r, monCsv.idx['英文名']); const k = kebab(en); return MON_IDS.has(k) ? k : (NORM_MON[norm(en)] || k); };
const monsters = build(monCsv, monKeyOf, r => compact({
  en: cell(r, monCsv.idx['英文名']), src: cell(r, monCsv.idx['来源']), page: cell(r, monCsv.idx['页码']),
  align: cell(r, monCsv.idx['阵营']), skills: cell(r, monCsv.idx['技能加值']), langs: cell(r, monCsv.idx['语言']),
  env: cell(r, monCsv.idx['环境']), traits: cell(r, monCsv.idx['特性数']), acts: cell(r, monCsv.idx['动作数']),
  legendary: cell(r, monCsv.idx['传奇动作数'])
}), MON_IDS);

/* ---------------- 物品 ---------------- */
const ITEM_IDS = new Set(OD.ITEMS.map(i => i.id));
const NORM_ITEM = {}; OD.ITEMS.forEach(i => { NORM_ITEM[norm(i.id)] = i.id; });
const itemCsv = readCSV('5eTools物品信息-utf8.csv');
/* 物品 id 对齐：库里是 kebab(英文名) 去掉品类后缀的形式（plate / chain-mail / half-plate），
   而 CSV 写的是「Plate Armor」「Chain Mail Armor」⇒ 依次试：原名 / 去尾缀 / 中文名，取第一个真命中的 */
const itemKeyOf = r => {
  const en = cell(r, itemCsv.idx['英文名']);
  const zh = cell(r, itemCsv.idx['中文名']);
  const cand = [kebab(en), kebab(en.replace(/\s+(Armor|Shield|Weapons?|Kits?|Tools?|and Shield|Armor and Shield)$/i, '')), kebab(zh)];
  const hit = cand.find(c => c && ITEM_IDS.has(c));
  return hit || NORM_ITEM[norm(en)] || NORM_ITEM[norm(zh)] || cand[0];
};
const items = build(itemCsv, itemKeyOf, r => compact({
  en: cell(r, itemCsv.idx['英文名']), type: cell(r, itemCsv.idx['类型']), src: cell(r, itemCsv.idx['来源']),
  page: cell(r, itemCsv.idx['页码']), attune: cell(r, itemCsv.idx['同调要求'])
}), ITEM_IDS);

/* ---------------- 法术 ---------------- */
/* 法术没有英文 id 可用（库里是中文名 + 英文 kebab id）：先按中文名匹配，再按英文名 kebab 匹配，
   最后按 OD.SKILLS 的名字匹配（战斗法术表里那 256 条的名字可能与车卡表写法不同）。 */
const NAME2ID = {};
Object.keys(OD.SPELLS).forEach(cls => {
  const t = OD.SPELLS[cls];
  if (!t || typeof t !== 'object') return;
  Object.keys(t).forEach(lv => {
    if (!Array.isArray(t[lv])) return;
    t[lv].forEach(x => { if (x && x.id) { if (!NAME2ID[x.name]) NAME2ID[x.name] = x.id; if (!NAME2ID[x.id]) NAME2ID[x.id] = x.id; } });
  });
});
Object.keys(OD.SKILLS).forEach(id => { const s = OD.SKILLS[id]; if (s && s.name && !NAME2ID[s.name]) NAME2ID[s.name] = id; });
const SPELL_IDS = new Set(Object.values(NAME2ID));   // 可匹配池 = 车卡法术 ∪ 战斗技能（只装 id；KEY 里既有名字又有 id，取 keys 会重复计数）
const CARCARD_IDS = new Set();
Object.keys(OD.SPELLS).forEach(cls => { const t = OD.SPELLS[cls]; if (!t || typeof t !== 'object') return; Object.keys(t).forEach(lv => { if (Array.isArray(t[lv])) t[lv].forEach(x => { if (x && x.id) CARCARD_IDS.add(x.id); }); }); });
const spellCsv = readCSV('5eTools所有法术信息拉取.csv');
const spells = build(spellCsv,
  r => NAME2ID[cell(r, spellCsv.idx['中文名'])] || (SPELL_IDS.has(kebab(cell(r, spellCsv.idx['英文名']))) ? kebab(cell(r, spellCsv.idx['英文名'])) : ''),
  r => compact({
    en: cell(r, spellCsv.idx['英文名']), school: cell(r, spellCsv.idx['学派']), castTime: cell(r, spellCsv.idx['施法时间']),
    range: cell(r, spellCsv.idx['距离']), comp: cell(r, spellCsv.idx['成分']), duration: cell(r, spellCsv.idx['持续时间']),
    ritual: cell(r, spellCsv.idx['仪式']), save: cell(r, spellCsv.idx['豁免']), dmg: cell(r, spellCsv.idx['伤害类型']),
    cond: cell(r, spellCsv.idx['造成状态']), cantripUp: cell(r, spellCsv.idx['戏法强化']),
    src: cell(r, spellCsv.idx['来源']), page: cell(r, spellCsv.idx['页码'])
  }),
  SPELL_IDS);

/* ---------------- 输出 ---------------- */
const payload = {
  source: 'dnd参考文件/5eTools{怪物信息,物品信息,所有法术信息拉取}.csv',
  generatedAt: new Date().toISOString().slice(0, 10),
  stats: { monsters: Object.keys(monsters).length, items: Object.keys(items).length, spells: Object.keys(spells).length,
           libMonsters: MON_IDS.size, libItems: ITEM_IDS.size, libSpells: CARCARD_IDS.size, matchPool: SPELL_IDS.size },
  monsters, items, spells
};
const json = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const head = '/* ============================================================\n' +
  '   db-extra.js · 上游 CSV 的「说明书字段」补充表（生成物，勿手改；重跑 node js/tools/gen-db-extra.js）\n' +
  '   覆盖：怪物 ' + payload.stats.monsters + '/' + payload.stats.libMonsters + ' · 物品 ' + payload.stats.items + '/' + payload.stats.libItems +
  ' · 法术 ' + payload.stats.spells + '/' + payload.stats.libSpells + '\n' +
  '   ⚠ 只服务【手册与数据库】面板展示与 MOD 表单预填 —— 不参与任何机制（引擎不读）\n' +
  '   ============================================================ */\n';
const body = 'var OD = window.OD || {};\nOD.DB_EXTRA = ' + json + ';\n';
fs.writeFileSync(OUT, head + body);
if (/<\/script/i.test(head + body)) { console.error('❌ 产物含 script 闭合标签，已中止'); process.exit(1); }
console.log('✅ 已生成 ' + OUT + '（' + Math.round((head + body).length / 1024) + ' KB）');
console.log('   怪物 ' + payload.stats.monsters + '/' + payload.stats.libMonsters +
  ' · 物品 ' + payload.stats.items + '/' + payload.stats.libItems +
  ' · 法术 ' + payload.stats.spells + '/' + payload.stats.libSpells);
const miss = OD.MONSTERS.filter(m => !monsters[m.id]).length;
console.log('   怪物未补到的 ' + miss + ' 条（召唤兽并入的怪不在 CSV 里，属正常）');