/* ============================================================
   gen-items.js · 物品库官方化生成（2026-08-25 用户爬取 5eTools 全量 2600+ 条）
   数据源：dnd参考文件/5eTools物品信息-utf8.csv（UTF-8 带 BOM 已去）
   输出：js/items-official.js
     OD.ITEMS_SYNC  —— 现有物品字段同步补丁（id 稳定，覆盖 cost/weight/rarity/dice/props/acBase/desc）
     OD.ITEMS_EXTRA —— 新增官方物品（按类型筛选 + 珍稀度分级）
   删除（无官方对应 + 非系统必需）：poisoned-dagger / wolf-fang / goblin-loot（data.js 手动删）
   保留：卷轴（独立 160）、camp-supplies（系统）、铁盔等槽位基础装备（系统必需）
   运行：node js/tools/gen-items.js
   ============================================================ */
const fs = require('fs');
const path = require('path');
global.window = global; global.OD = {};
// 2026-09-15 路径修复：改为相对项目根定位（原为硬编码绝对路径）
const PROJECT = path.resolve(__dirname, '..', '..');
const DATA = path.join(PROJECT, 'dnd参考文件');
const B = path.join(PROJECT, 'js') + path.sep;
require(B + 'data.js');
require(B + 'scrolls.js');
const OD = global.OD;

const CSV = path.join(DATA, '5eTools物品信息-utf8.csv');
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
const rows = parseCSV(fs.readFileSync(CSV, 'utf8'));
const head = rows[0].map(h => h.trim());
const idx = Object.fromEntries(head.map((h, i) => [h, i]));
const norm = s => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const kebab = en => en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// 英文名索引（有描述的优先，去重）
const byEn = {};
rows.slice(1).forEach(r => {
  const en = norm(r[idx['英文名']]);
  if (!en) return;
  const desc = r[idx['描述']] || '';
  if (!byEn[en] || (desc && !(byEn[en][idx['描述']] || ''))) byEn[en] = r;
});
const byCn = {};
rows.slice(1).forEach(r => {
  const cn = norm(r[idx['中文名']]);
  if (!cn || byCn[cn]) return;
  byCn[cn] = r;
});

/* ---- 别名映射：现有 id → CSV 英文名（护甲带 Armor 后缀、治疗药水等） ---- */
const ALIAS = {
  'healing-potion': 'Potion of Healing',
  padded: 'Padded Armor', 'studded-leather': 'Studded Leather Armor', hide: 'Hide Armor',
  'half-plate': 'Half Plate Armor', splint: 'Splint Armor', plate: 'Plate Armor'
};
const RARITY = { 普通: '普通', 常见: '普通', 非普通: '非普通', 稀有: '稀有', 非常稀有: '非常稀有', 传说: '传说', 剧情: '剧情' };
const CAT = {
  '近战武器': 'weapon', '远程武器': 'weapon', '弹药': 'weapon',
  '轻甲': 'armor', '中甲': 'armor', '重甲': 'armor', '盾牌': 'shield',
  '法器': 'weapon', '权杖': 'weapon', '魔杖': 'weapon',
  '药水': 'gear', '爆炸物': 'gear', '戒指': 'ring',
  '冒险用品': 'gear', '宝石': 'loot', '艺术品': 'loot', '食物和饮品': 'gear', '乐器': 'gear',
  '宝藏（宝石）': 'loot', '宝藏（艺术品）': 'loot'
};
const ARMOR_KIND = { '轻甲': 'light', '中甲': 'medium', '重甲': 'heavy' };
const EXCLUDE_TYPE = new Set(['载具(飞行)', '载具(太空)', '载具(水上)', '载具 (陆运)', '乘骑', '鞍具和挽具',
  '贸易货物', '贸易金属锭', '赌具', '工匠工具', '工具', '卷轴', '宝藏（货币）']);

/* ---- 伤害列解析：'6d8黯蚀' / '1d8+2挥砍' / '2d6 火焰' → {dice, dmgType} ---- */
function parseDmg(s) {
  const t = String(s || '').trim();
  if (!t) return null;
  const m = t.match(/^(\d+d\d+(?:[+-]\d+)?)\s*([\u4e00-\u9fff]+)$/);
  return m ? { dice: m[1], dmgType: m[2] } : null;
}
function parseProps(s) {
  return String(s || '').split(/[、,，]/).map(x => x.trim()).filter(Boolean);
}
const costOf = r => {
  const v = (r[idx['价格(gp)']] || '').trim();
  const m = v.match(/^([\d.]+)\s*gp$/);
  return m ? m[1] + ' gp' : '';
};
const weightOf = r => {
  const v = (r[idx['重量(磅)']] || '').trim();
  return v ? v + ' lb.' : '—';
};

/* ---- 现有物品同步补丁（除卷轴；系统保留项跳过） ---- */
const KEEP_SYSTEM = new Set(['camp-supplies', 'iron-helm', 'bracers', 'boots', 'gauntlets', 'necklace', 'ring', 'cloak']);
const sync = {};
OD.ITEMS.filter(x => x.category !== 'scroll' && !KEEP_SYSTEM.has(x.id)).forEach(it => {
  const key = norm(ALIAS[it.id] || it.id) || norm(ALIAS[it.name] || it.name);
  let row = byEn[key];
  if (!row) row = byCn[norm(it.name)];
  if (!row) return;   // 未匹配（wolf-fang/goblin-loot/poisoned-dagger——data.js 手动删）
  const patch = {};
  const cost = costOf(row);
  if (cost) patch.cost = cost;
  const w = weightOf(row);
  if (w !== '—') patch.weight = w;
  const rar = RARITY[(row[idx['珍稀度']] || '').trim()];
  if (rar) patch.rarity = rar;
  const dm = parseDmg(row[idx['伤害']]);
  if (dm) { patch.dice = dm.dice; patch.dmgType = dm.dmgType; }
  const props = parseProps(row[idx['武器特性']]);
  if (props.length) patch.props = props;
  const ac = (row[idx['护甲AC']] || '').trim();
  if (ac) patch.acBase = +ac;
  const desc = (row[idx['描述']] || '').trim();
  if (desc) patch.desc = desc.slice(0, 160) + (desc.length > 160 ? '…' : '');
  if (Object.keys(patch).length) sync[it.id] = patch;
});

/* ---- 新增官方物品（类型筛选 + 分级） ---- */
const seen = new Set(OD.ITEMS.map(x => x.id));
const extra = [];
rows.slice(1).forEach(r => {
  const type = (r[idx['类型']] || '').trim();
  const cn = (r[idx['中文名']] || '').trim();
  const en = (r[idx['英文名']] || '').trim();
  if (!cn || !en) return;
  const id = kebab(en);
  if (seen.has(id) || extra.some(x => x.id === id)) return;
  // 魔法物品（类型空）：仅珍稀度有效者（+1 护符等）；基础物品（有类型）全部保留（珍稀度"无" = 普通——
  // 基础武器/护甲/宝石/冒险用品都是无珍稀度，曾误跳过）
  const isMagic = !type;
  if (!isMagic && EXCLUDE_TYPE.has(type)) return;
  if (!isMagic && !CAT[type]) return;
  const rar = (r[idx['珍稀度']] || '').trim();
  if (isMagic && !RARITY[rar]) return;
  const dm = parseDmg(r[idx['伤害']]);
  const ac = (r[idx['护甲AC']] || '').trim();
  const it = {
    id, name: cn, category: isMagic ? 'gear' : (CAT[type] || 'gear'),
    cost: costOf(r) || (rar ? '—' : ''),
    weight: weightOf(r),
    rarity: RARITY[rar] || '普通',
    desc: ((r[idx['描述']] || '').trim() || ('5eTools 物品：' + cn)).slice(0, 90)
  };
  if (dm) { it.dice = dm.dice; it.dmgType = dm.dmgType; }
  if (ac) it.acBase = +ac;
  if (CAT[type] === 'armor') it.armorKind = ARMOR_KIND[type];
  if (CAT[type] === 'shield') it.shieldBonus = 2;
  const props = parseProps(r[idx['武器特性']]);
  if (props.length) it.props = props;
  // 药水：治疗类挂 use（掷骰恢复）；功能类仅描述（原型无 buff 机制）
  if (type === '药水' && /治疗|愈合|生命/.test(cn)) {
    it.use = { type: 'heal', dice: (dm && dm.dice) || '2d4', bonus: 2 };
  }
  if (type === '爆炸物') {
    it.throwable = { dice: (dm && dm.dice) || '1d6', dmgType: dm ? dm.dmgType : '火焰', tags: [] };
  }
  seen.add(id);
  extra.push(it);
});
extra.sort((a, b) => a.id.localeCompare(b.id));

/* ---- 输出 ---- */
const lines = [
  '/* ============================================================',
  '   items-official.js · 物品库官方化（2026-08-25 由 js/tools/gen-items.js 生成，勿手改）',
  '   数据源：5eTools 物品全量（dnd参考文件/5eTools物品信息-utf8.csv）',
  '   结构：ITEMS_SYNC（现有物品字段同步补丁）+ ITEMS_EXTRA（官方新增 ' + extra.length + ' 条）',
  '   分级：普通(白)/非普通(绿)/稀有(蓝)/非常稀有(紫)/传说(金)/剧情',
  '   ============================================================ */',
  'var OD = window.OD || {};', '',
  'OD.ITEMS_SYNC = {'
];
Object.entries(sync).forEach(([id, p], i) => {
  lines.push('  ' + JSON.stringify(id) + ': ' + JSON.stringify(p) + (i < Object.keys(sync).length - 1 ? ',' : ''));
});
lines.push('};', '');
lines.push('OD.ITEMS_EXTRA = [');
extra.forEach((it, i) => {
  lines.push('  ' + JSON.stringify(it) + (i < extra.length - 1 ? ',' : ''));
});
lines.push('];', '');
lines.push('// 合并：同步补丁覆盖现有物品字段 + 新增入库（findItem 按 id 查 ITEMS 数组）');
lines.push('(function () {');
lines.push('  Object.entries(OD.ITEMS_SYNC || {}).forEach(([id, p]) => {');
lines.push('    const it = OD.ITEMS.find(x => x.id === id);');
lines.push('    if (it) Object.assign(it, p);');
lines.push('  });');
lines.push('  (OD.ITEMS_EXTRA || []).forEach(it => { if (!OD.ITEMS.some(x => x.id === it.id)) OD.ITEMS.push(it); });');
lines.push('})();', '');
fs.writeFileSync(B + 'items-official.js', lines.join('\n'));
console.log('同步补丁:', Object.keys(sync).length, '条 | 新增官方物品:', extra.length, '条');
console.log('文件大小:', (lines.join('\n').length / 1024).toFixed(0), 'KB');
