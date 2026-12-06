/* ============================================================
   gen-waterdeep.js · 深水城四章导入器（2026-09-24 用户第 5 项落地）
   ----------------------------------------------------------------------------
   源：`scratch/_tmp-waterdeep-ch4.json`（子 Agent 只读模组 md 抽取的产物，206 KB）
   出：`js/data-waterdeep.js`（**生成物，勿手改**；可重跑 = 幂等）
   跑法：`node js/tools/gen-waterdeep.js`（打印统计/丢弃清单；有 E 级问题 ⇒ 退出码 1）

   为什么要有这一步（而不是让抽取产物直接进运行时）：
     ① 抽取产物是**模组语义**，运行时要的是**词条语义**（entries）；两者之间的映射（含
        多怪遭遇、解锁引用、任务物品 id）必须有**单一可重跑的落点**，否则手工在 data.js 里改
        就会变成"改一次、漂一次"；
     ② 本地库校验必须**在生成时做**（怪物名/物品名能不能解析成真实 id）——运行时才失败的话
        症状是"战斗少几个怪""营地面板空白"这种**静默**问题。
   本轮的 5 条用户裁决（出处 [[chapterization-waterdeep-2026-09-24]] §③.5）都落在这里：
     ① `wd-hyustus-cromley` → `wd-saeth-cromley`（原文是萨斯·克姆利 / Saeth Cromley，
        id 里串了另一人"休斯图斯·斯塔格特"的名字）
     ② 法院**保留两条**；城堡区那条显示名 → 「城堡区法院」（`Courthouse`/`法院` 裸别名清掉，
        避免与码头区法院撞车；原「领主联盟法院」留作 alias）
     ③ 费内鲁斯上那条错误 alias「单建」删掉；**补一条独立 NPC「山」（wd-shan）**——
        冬季黄尖塔仪式里被铐住的传单出版人（单建 = 山 Shan，同一人两种译法）
     ④ `wd-saeth-magistrate` → `wd-umbero-zastro`（翁贝罗·扎斯特罗，码头区地方法官）
     ⑤ 第 4 章「龙之季节」是**四季链合订**（25 场遭遇，一次只跑一条季链）⇒ 遭遇带 `season`，
        供后续 `chapter + season` 双层过滤；ch4 的实际内容量按所选季节重算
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
/* 2026-10-18：深水城 2014 补充包（10 只：凝视者眼魔/卓尔火枪手/剑客/秘偶/学徒法师/吟游诗人/武术高手/棘魔/须魔/曼松的拟像）——
   没有它，导入器仍会把模组里的怪当"本地库没有"丢进 dropped。 */
try { require(path.join(ROOT, 'js', 'monsters-wdh-2014.js')); } catch (e) { console.warn('⚠ 深水城补充包未加载：', e && e.message); }
const OD = global.OD;

const SRC = path.join(ROOT, 'scratch', '_tmp-waterdeep-ch4.json');
const OUT = path.join(ROOT, 'js', 'data-waterdeep.js');
if (!fs.existsSync(SRC)) { console.error('❌ 抽取产物不存在：' + SRC); process.exit(1); }

/* ---------------- ⓪ 大区域/子区域 + 抵达消耗（2026-09-25 用户第 3 项） ----------------
   用户原话：「区域节点过多，其实是因为有些节点他并不是一个"大"的区域，而是某个区域的**子区域**……
   把离的近的子区域放在其父区域的周围并连线，连线长度按照距离和消耗变化长度。
   父（大）区域和大区域之间也有连接，当然，我们依旧允许跨大区域间已连接小区域之间的移动。」
   ⇒ 布局读 `region.parent`（大区域 = 没有 parent），消耗读 `region.distance`。
   ⚠ **为什么是手写表而不是自动推断**：试过"名字包含"（`城堡区法院` ⊃ `城堡区`）——
   51 个地点里**只有 1 对**能这样匹配；"谁属于哪个区"是**模组的地理知识**，抽取产物里没有。
   所以照深水城众区归属写死一张表（**要改就改这里**，改完重跑本生成器）。
   ⚠ 只影响**布局与消耗**，不改解锁/可达（规则零改动）。 */
const WARDS = {
  'wd-yawning-port': [], 'wd-castle-ward': [], 'wd-dock-ward': [], 'wd-sea-ward': [],
  'wd-trade-ward': [], 'wd-southern-ward': [], 'wd-field-ward': [], 'wd-sewers': []
};
const PARENT_OF = {
  // 码头区
  'wd-old-xoblob-shop': 'wd-dock-ward', 'wd-skewered-dragon': 'wd-dock-ward',
  'wd-candle-lane': 'wd-dock-ward', 'wd-zhent-warehouse': 'wd-dock-ward',
  'wd-xanathar-hideout': 'wd-dock-ward', 'wd-spouting-fish': 'wd-dock-ward',
  'wd-trollskull-alley': 'wd-dock-ward', 'wd-trollskull-manor': 'wd-dock-ward',
  'wd-bent-nail': 'wd-dock-ward', 'wd-steam-and-steel': 'wd-dock-ward',
  'wd-corellons-crown': 'wd-dock-ward', 'wd-tiger-eye': 'wd-dock-ward',
  'wd-bookworms-treasure': 'wd-dock-ward', 'wd-mistshore': 'wd-dock-ward',
  'wd-drowned-folly': 'wd-dock-ward',
  /* ⚠ 2026-09-26 **三处地理修正**（用户：「孤立区域必须在数据层面和同大区域下的子区域相连」）——
     先按模组原文核对归属，而不是硬加一条边把图凑好看。三处原先都会在"本地层"变成孤零零一个点，
     根因是**归属写错**（它们的 `from` 本来就在正确的区里，是这张表挂错了），修正后孤立自然消失：
       · 科拉特塔楼 → **南区**：附录B「曼松控制了科拉特塔楼，这是位于**南部区域**的一座破败的住宅」
         （`from` = `wd-southern-ward`，与原文一致 ⇒ 原先挂码头区是错的）
       · 粉红呋噜剧院 → **城堡区**：第4章「位于**城堡区**名为粉红呋噜的剧院」（`from` = `wd-castle-ward`）
       · 龙之金库 → **城堡区**：同句「位于城堡区……剧院**下方**」+ 第4章剧院活板门竖井下去即金库入口
         （`from` = `wd-theater`，改了剧院归属后父子同区） */
  'wd-kolat-towers': 'wd-southern-ward',
  // 城堡区
  'wd-blackstaff-tower': 'wd-castle-ward', 'wd-lightsong-opera': 'wd-castle-ward',
  'wd-piergeiron-palace': 'wd-castle-ward', 'wd-lords-alliance-court': 'wd-castle-ward',
  'wd-gralhund-villa': 'wd-castle-ward',
  'wd-theater': 'wd-castle-ward', 'wd-dragon-vault': 'wd-castle-ward',
  // 死者之城（城堡区旁的墓园区，自己也是子区域）
  'wd-garloth-mausoleum': 'wd-city-of-the-dead', 'wd-cassalanter-mausoleum': 'wd-city-of-the-dead',
  'wd-brandath-mausoleum': 'wd-city-of-the-dead',
  // 海港区
  'wd-house-of-inspired-hands': 'wd-sea-ward', 'wd-ulbrinter-villa': 'wd-sea-ward',
  'wd-yellowspire': 'wd-sea-ward', 'wd-neverember-villa': 'wd-sea-ward',
  'wd-deepwater-harbor': 'wd-sea-ward', 'wd-sea-maidens-faire': 'wd-sea-ward',
  // 贸易区
  'wd-dandymops-cellar': 'wd-trades-ward', 'wd-cuttle-meat-pies': 'wd-trades-ward',
  'wd-weirdbottle-concoctions': 'wd-trades-ward',
  // 南区
  'wd-converted-windmill': 'wd-southern-ward', 'wd-phaulkonmere': 'wd-southern-ward',
  // 田野区
  'wd-thrakkus-butchery': 'wd-field-ward', 'wd-endshift-tavern': 'wd-field-ward'
};
/* 抵达消耗权重（缺省 6 = 同区内走一趟）：只有区间移动与"城外"才明显更贵。 */
const DIST_OVERRIDE = { 'wd-deepwater-harbor': 13, 'wd-sea-maidens-faire': 13, 'wd-mistshore': 13,
  'wd-kraken-folly': 13, 'wd-grumbar': 9, 'wd-dead-city': 8, 'wd-dragon-vault': 16 };
const DIST_CROSS = 11;   // 父区域（大区）之间
const DIST_WARD_LOCAL = { 'wd-yawning-port': 2, 'wd-dock-ward': 3, 'wd-castle-ward': 3,
  'wd-sea-ward': 3, 'wd-trade-ward': 3, 'wd-southern-ward': 3, 'wd-field-ward': 4, 'wd-sewers': 4 };

/* ---------------- 0. 工具 ---------------- */
const kebab = en => String(en).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const E = [], W = [], DROP = { monsters: {}, items: [] };   // E = 必修问题 / W = 提醒

/** CSV（5eTools 全量）中文名 → { en, src }，**MM 源优先**。
    用途：模组按 5eTools 译名（匪徒/穴蜥人/呓语之口），本地库按不全书译名（强盗/战蜥人/惧噬体），
    同一只怪两个中文名 ⇒ 用英文名当桥（`匪徒,Bandit,MM` → `kebab('Bandit')` = `bandit`）。 */
function csvNameMap() {
  const csv = fs.readFileSync(path.join(ROOT, 'dnd参考文件', '5eTools怪物信息-utf8.csv'), 'utf8');
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (inQ) { if (ch === '"') { if (csv[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
    else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  const head = rows[0].map(h => h.trim());
  const iCn = head.indexOf('中文名'), iEn = head.indexOf('英文名'), iSrc = head.indexOf('来源');
  const map = {};
  rows.slice(1).forEach(r => {
    const cn = (r[iCn] || '').trim(), en = (r[iEn] || '').trim(), src = (r[iSrc] || '').trim();
    if (!cn || !en) return;
    if (!map[cn] || (src === 'MM' && map[cn].src !== 'MM')) map[cn] = { en, src };
  });
  return map;
}
const CSV_CN = csvNameMap();
/** 模组怪名 → 本地库怪名（**不编造**：只走 ①本地库精确命中 ②CSV 英文名桥接 ③人工映射表） */
function resolveMonster(name) {
  const direct = OD.findMonster(name);
  if (direct) return { name: direct.name, how: 'name' };
  const row = CSV_CN[name];
  if (row) { const viaEn = OD.findMonster(kebab(row.en)); if (viaEn) return { name: viaEn.name, how: 'csv:' + row.en }; }
  const man = MANUAL_MONSTER[name];
  if (man) { const hit = OD.findMonster(man); if (hit) return { name: hit.name, how: 'manual' }; }
  return null;
}
/* 人工映射表（**只在"模组写法"与"库内写法"语义确定一致时**才加；查不到就丢，绝不编 id） */
const MANUAL_MONSTER = {};
/* 模组专属物品（本地物品库没有）：给**稳定 id**，按既有"任务物品"惯例（demo 的 `wd-golorr` 同款）。
   `itemId` 留空 ⇒ 纯剧情道具，不进 `OD.ITEMS`，也不假装能入包。 */
const ITEM_SLUG = {
  '抗性药水': 'potion-of-resistance',
  '格洛尔之石': 'wd-golorr',
  '秘偶探测器': 'wd-nimblewright-detector',
  '漂游之球': 'wd-driftglobe',
  '摩拉丁的银制矮人祭司像': 'wd-moradin-statue',
  '摩拉丁的银制矮人祭司雕像': 'wd-moradin-statue',
  '金质观察者吊坠': 'wd-golden-gazer-pendant'
};

/* ---------------- 1. 读源 ---------------- */
const book = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const RENAMES = { 'wd-hyustus-cromley': 'wd-saeth-cromley', 'wd-saeth-magistrate': 'wd-umbero-zastro' };
let renameHits = 0;
const newId = id => (RENAMES[id] ? (renameHits++, RENAMES[id]) : id);

/* ① / ④ id 改名（实体表 + 章引用 + 线索 npc 引用三处都要改，否则就是"悬空引用"） */
book.npcs.forEach(n => { n.id = newId(n.id); });
(book.chapters || []).forEach(ch => {
  ch.npcs = (ch.npcs || []).map(newId);
  (ch.clues || []).forEach(c => { c.npcs = (c.npcs || []).map(newId); });
});

/* ② 「法院」两条：显示名/别名分工（避开松引用被最长名抢走） */
const castleCourt = book.regions.find(r => r.id === 'wd-lords-alliance-court');
if (castleCourt) {
  castleCourt.name = '城堡区法院';
  castleCourt.alias = ['领主联盟法院', 'Lords\' Alliance Court'].concat((castleCourt.alias || []).filter(a => a !== '法院' && a !== 'Courthouse'));
} else E.push('找不到 wd-lords-alliance-court（法院显示名未改）');
const dockCourt = book.regions.find(r => r.id === 'wd-courthouse');
if (dockCourt) dockCourt.alias = ['码头区法院', 'Courthouse', '法院建筑'];

/* ③ 删掉费内鲁斯上的错误 alias「单建」；补一条独立 NPC「山」 */
const fenerus = book.npcs.find(n => n.id === 'wd-fenerus');
if (fenerus) fenerus.alias = (fenerus.alias || []).filter(a => String(a).indexOf('单建') === -1);
else E.push('找不到 wd-fenerus（错误 alias 未清）');
if (!book.npcs.some(n => n.id === 'wd-shan')) {
  const cm = OD.findMonster('平民') || {};   // 原文「N 男性寿族人类平民」⇒ 战斗数值取本地库平民，不自造
  book.npcs.push({
    id: 'wd-shan', name: '山', role: '《塔吉》传单出版人（黄尖塔仪式上的人质）', region: 'wd-yellowspire',
    faction: '中立', merchant: '', chapters: [4],
    desc: '出版传单《塔吉》的平民，笔锋尖锐、什么都敢骂，包括政治。前一晚在贸易区回家路上被阿玛斯的信徒绑架，' +
      '如今被堵住嘴、蒙上眼睛铐在黄尖塔上层的地板上——班恩信徒的仪式正试图摧毁他的意志，这是曼松控制城市信息流的一环。',
    secret: '他不清楚自己为什么被抓，只知道那群人反复念着同一个名字（班恩），而他的报纸确实得罪过贸易区的某些人。',
    wants: '想活着离开这座塔，并且把班恩信徒在这里做的事写出来。',
    refuses: '在自由之前不肯说出任何可能让绑匪反悔的信息；被救后愿意欠角色一个人情（情报/舆论上的）。',
    combat: { ac: cm.ac || 10, hp: cm.hp || 4, attackBonus: cm.attackBonus || 2, damageDice: cm.damageDice || '1d4' },
    alias: ['Shan', '单建', '塔吉出版人', '传单出版商']
  });
  const ch4 = (book.chapters || []).find(c => c.index === 4);
  if (ch4 && ch4.npcs && ch4.npcs.indexOf('wd-shan') === -1) ch4.npcs.push('wd-shan');
}

/* ⑤ 遭遇季节（四季链合订）：id 后缀 → season；无季节 = 四季共用 */
const SEASONS = [['spring', 'spring'], ['summer', 'summer'], ['autumn', 'autumn'], ['winter', 'winter']];
const seasonOf = id => (SEASONS.find(s => String(id).indexOf('-' + s[0]) !== -1) || ['', ''])[1];
(book.chapters || []).forEach(ch => (ch.encounters || []).forEach(e => { e.season = seasonOf(e.id); }));

/* ---------------- 1.5 地点：大区域归属 + 抵达消耗（用户第 3 项） ---------------- */
const regionIds = new Set((book.regions || []).map(r => r.id));
let parented = 0;
const unknownParent = [], unknownChild = [];
const usedChild = new Set();
(book.regions || []).forEach(r => {
  const p = PARENT_OF[r.id];
  if (!p) return;
  usedChild.add(r.id);
  if (!regionIds.has(p)) { unknownParent.push(r.id + ' → ' + p); return; }   // 悬空父引用：不写（当大区域）
  r.parent = p;
  r.distance = DIST_WARD_LOCAL[p] || 6;
  parented++;
});
/* ⚠ **双向校验**（这张表是手写的，两边都可能打错字——第一次写就错了 17/34 条）：
   ① 子 id 不在地点表里 ② 父 id 不在地点表里。任一非空都进 `E`（exit=1），别让错表悄悄生效。 */
Object.keys(PARENT_OF).forEach(id => { if (!usedChild.has(id) && !regionIds.has(id)) unknownChild.push(id); });
if (unknownParent.length) E.push('parent 指向不存在的地点：' + unknownParent.join('、'));
if (unknownChild.length) E.push('PARENT_OF 里的子区域 id 不在地点表中：' + unknownChild.join('、'));
/* 大区域之间的距离 = 跨区走一趟（比同区内贵）；其余按具体位置覆盖。 */
(book.regions || []).forEach(r => {
  if (r.parent) return;                        // 子区域的权重按父区域算（上面已写）
  if (r.distance != null) return;
  const isWard = Object.prototype.hasOwnProperty.call(WARDS, r.id);
  r.distance = isWard ? DIST_CROSS : 6;        // 大区之间 11；既不是大区也不是子区域的独立地点 6
});
(book.regions || []).forEach(r => { if (DIST_OVERRIDE[r.id] != null) r.distance = DIST_OVERRIDE[r.id]; });
W.push('大区域/子区域：' + parented + ' 个子区域（父表 ' + Object.keys(PARENT_OF).length + ' 条）');

/* ---------------- 2. NPC 补运行时字段（等级按"最早出现那一章"的起始等级） ---------------- */
const chByIndex = {};
(book.chapters || []).forEach(c => { chByIndex[c.index] = c; });
const chLevel = n => { const c = chByIndex[n]; return (c && c.levelRange && c.levelRange[0]) || 1; };
book.npcs.forEach(n => {
  const chs = (n.chapters || []).slice().sort((a, b) => a - b);
  n.level = chLevel(chs[0]);
  n.cr = Math.max(1, Math.round(n.level / 2));
  n.xp = 0;
  const cb = n.combat || {};
  n.ac = cb.ac; n.hp = cb.hp; n.attackBonus = cb.attackBonus; n.damageDice = cb.damageDice;
  n.size = 'Medium';
  n.merchant = '';
  delete n.combat;   // 已摊平成词条字段（extractScriptNpcs 读的是平铺字段）
});

/* ---------------- 3. 遭遇：怪物解析 + 分配数量 + 解锁引用 ---------------- */
/* 2026-10-18（2014 爬虫入库时发现的两处**抽取器错拆**，不是模组问题）：
   · enc-ott-basement-guard：原文「一只**眼魔丧尸**进攻」被拆成 眼魔 + 丧尸 ⇒ 变成 CR13 眼魔×5；
   · enc-mistshore-autumn：原文「大喷气」是**一台**机械龙龟，抽取器给了 count 3 ⇒ 龙龟×3。
   ⚠ 这里是**数据校正表**，改完重跑生成器；不是手改生成物。 */
const ENCOUNTER_FIX = {
  'enc-ott-basement-guard': { monsters: ['眼魔僵尸'], count: 1 },
  'enc-mistshore-autumn': { monsters: ['龙龟'], count: 1 }
};
const encIndex = {};   // 原遭遇 id → { region, label, season, chapter, enemies, resolved }
(book.chapters || []).forEach(ch => (ch.encounters || []).forEach(e => {
  const fx = ENCOUNTER_FIX[String(e.id)];
  if (fx) { e.monsters = fx.monsters.slice(); if (fx.count != null) e.count = fx.count; }
  const res = (e.monsters || []).map(m => ({ raw: m, hit: resolveMonster(m) }));
  res.forEach(r => { if (!r.hit) DROP.monsters[r.raw] = (DROP.monsters[r.raw] || 0) + 1; });
  const keep = res.filter(r => r.hit).map(r => r.hit.name);
  (e.monsters || []).forEach(m => { if (!res.find(r => r.raw === m).hit) return; });
  // 数量分配：抽取产物只给**遭遇总数**（如 10 = 8 狗头人 + 1 熊地精 + 1 噬脑怪），
  // 逐怪数量按"**平均分配、余数给第一只**"估算（总量对得上、强度不失真；逐怪精确数需要人工过一遍）
  const total = +e.count || keep.length;
  const enemies = keep.map((t, i) => ({ type: t, count: i === 0 ? Math.max(1, total - (keep.length - 1)) : 1 }));
  encIndex[String(e.id).replace(/^enc-/, '')] = { region: e.region || '', label: e.label, season: e.season,
    chapter: ch.index, enemies, raw: e };
  e.enemies = enemies;
  e.cr = null;
}));
/* 区域解锁引用：`unlockType:'battle'` 必须有**真实** `unlockRef`，否则 = 永久锁死的区域
   （`regionUnlockState` 只认 id；`clearedEncounters` 里存的是**建团后的** id = 'enc-' + 词条 id） */
const ENC_IN_CH = {};
Object.keys(encIndex).forEach(id => { const e = encIndex[id]; (ENC_IN_CH[e.chapter] = ENC_IN_CH[e.chapter] || []).push(id); });
(book.regions || []).forEach(r => {
  const ut = r.unlockType || '';
  r.unlockRef = '';
  if (!ut) return;
  if (ut === 'battle') {
    const cand = (r.chapters || []).map(c => (ENC_IN_CH[c] || []).find(id => encIndex[id].region === r.id)).find(Boolean);
    if (cand) r.unlockRef = 'enc-' + cand;
    else { r.unlockType = ''; W.push('区域 ' + r.id + '（' + r.name + '）：unlockType=battle 但没有同章同区域的遭遇可引用 ⇒ 降级为"初始可达"（否则永久锁死）'); }
  } else if (ut === 'kill') {
    r.unlockType = ''; W.push('区域 ' + r.id + '（' + r.name + '）：unlockType=kill 没有可靠的 NPC 引用 ⇒ 降级为"初始可达"');
  } else if (ut === 'item') {
    r.unlockType = ''; W.push('区域 ' + r.id + '（' + r.name + '）：unlockType=item 没有任务物品引用 ⇒ 降级为"初始可达"');
  }
});

/* ---------------- 4. 任务物品 ---------------- */
const items = (book.items || []).map((name, i) => {
  const local = OD.findItemByName(name);
  const id = local ? local.id : (ITEM_SLUG[name] || ('wd-item-' + String(i + 1).padStart(2, '0')));
  if (!local && !ITEM_SLUG[name]) DROP.items.push(name + '（无稳定 id，回落 ' + id + '）');
  return { id, name, desc: local ? (local.desc || '') : '《龙金劫》模组道具',
    itemId: local ? local.id : '', questId: 'q-main', keywords: [name] };
});

/* ---------------- 5. 章节表：遭遇/线索/任务保留（含 season），引用 id 已在上面统一 ---------------- */
const chapters = (book.chapters || []).map(ch => ({
  index: ch.index, title: ch.title, goal: ch.goal, levelRange: ch.levelRange, summary: ch.summary,
  beats: ch.beats || [], regions: (ch.regions || []).slice(), npcs: (ch.npcs || []).slice(),
  encounters: (ch.encounters || []).map(e => ({
    id: String(e.id).replace(/^enc-/, ''), label: e.label, region: e.region, season: e.season || '',
    enemies: e.enemies || [],
    // ⚠ 本地库解析不到的怪名**照实记下来**（不静默消失）：这场遭遇在游戏里会少这些怪，
    // 需补怪物库（上游 CSV 有、本地库无）或人工裁决后才完整。
    dropped: ((e.monsters || []).filter(m => !resolveMonster(m))),
    trigger: e.trigger || [], note: e.note || ''
  })),
  clues: (ch.clues || []).map(c => ({ id: c.id, name: c.name, keywords: c.keywords || [], content: c.content,
    howToGet: c.howToGet || '', npcs: c.npcs || [] })),
  quests: (ch.quests || []).map(q => ({ id: q.id, title: q.title, main: !!q.main, steps: q.steps || [] }))
}));

/* ---------------- 6. 校验 ---------------- */
const rid = new Set((book.regions || []).map(r => r.id));
const nid = new Set((book.npcs || []).map(n => n.id));
(book.npcs || []).forEach(n => { if (n.region && !rid.has(n.region)) E.push('NPC ' + n.id + ' 的 region 悬空：' + n.region); });
(book.regions || []).forEach(r => {
  if (r.from && !rid.has(r.from)) E.push('区域 ' + r.id + ' 的 from 悬空：' + r.from);
  (r.links || []).forEach(l => { if (!rid.has(l)) E.push('区域 ' + r.id + ' 的 links 悬空：' + l); });
});
chapters.forEach(ch => {
  (ch.regions || []).forEach(id => { if (!rid.has(id)) E.push('第' + ch.index + '章 regions 引用不存在的地点：' + id); });
  (ch.npcs || []).forEach(id => { if (!nid.has(id)) E.push('第' + ch.index + '章 npcs 引用不存在的人物：' + id); });
  ch.encounters.forEach(e => { if (e.region && !rid.has(e.region)) E.push('遭遇 ' + e.id + ' 的 region 悬空：' + e.region); });
});

/* ---------------- 7. 写生成物 ---------------- */
const ch1 = chapters[0] || {};
const pack = {
  script: {
    /* 2026-09-26 用户：「把深水城全剧本粘贴到深水城：龙金劫（四章）（**把这个"四章"去掉**）」——
       名字**取自抽取产物**（`pack.script.name` 本来就是「深水城：龙金劫」），生成器不再自己加后缀。 */
    id: 'waterdeep-dragon-heist',
    /* 2026-09-26 用户：「（**把这个"四章"去掉**）」——名字取自抽取产物（`book.script.name` 本来就叫
       「深水城：龙金劫」），生成器不再自己加后缀。 */
    name: (book.script && book.script.name) || '深水城：龙金劫',
    description: '官方模组《Waterdeep: Dragon Heist》全四章（需要帮助的朋友 → 巨魔头骨巷 → 火球 → 龙之季节），' +
      '章节化导入：地点/NPC 为实体表（跨章只引用不复制），线索/遭遇按章门控。',
    worldview: '深水城——剑湾最繁华的城邦，金币被称作龙币。前开放领主藏起的五十万龙币是全书麦高芬「龙之宝藏」，' +
      '而各方势力（散塔林会、赞娜萨公会、卡萨兰特家族、贾拉索·班瑞、曼松）都想拿到它。',
    opening: '第 1 章：' + (ch1.title || '') + '——' + String(ch1.summary || '').slice(0, 160),
    goal: (ch1.goal || '') + '（全书 4 章，按章节推进；DM 只注入当前章的线索与地点）',
    endCondition: '与格洛尔之石共鸣、找到龙之金库并处理其中的五十万龙币（或按玩家立场自行收束）',
    style: '简体中文，第三人称叙述；NPC 对话带身份语气；**线索按章发放**——不在本章的线索即使玩家问到也不要直接给出。',
    extra: '本剧本按"实体表 + 章节表"组织：同一地点/人物跨章只有一份，跨章变化见 chapterNotes。' +
      '第 4 章「龙之季节」是四季链合订（遭遇带 season），一次只跑选定反派对应的那一条链。',
    scanDepth: 4
  },
  regions: book.regions, npcs: book.npcs, chapters, items
};
const head = `/* ============================================================
   data-waterdeep.js · 深水城：龙金劫（四章）章节化数据 —— **生成物，勿手改**
   生成：node js/tools/gen-waterdeep.js   （源：scratch/_tmp-waterdeep-ch4.json）
   内容：${book.regions.length} 地点 / ${book.npcs.length} NPC / ${chapters.length} 章 / ` +
  `${chapters.reduce((a, c) => a + c.encounters.length, 0)} 遭遇 / ${chapters.reduce((a, c) => a + c.clues.length, 0)} 线索 / ${items.length} 道具
   词条由 OD.chapterEntries() **派生**（单一权威 = 下面的实体表 + 章节表），不落两份数据。
   ============================================================ */
`;
fs.writeFileSync(OUT, head + 'OD.WATERDEEP_CH4 = ' + JSON.stringify(pack) + ';\n\n' +
  'OD.registerChapterScript(OD.WATERDEEP_CH4);\n');

/* ---------------- 8. 报表 ---------------- */
const cnt = (arr, f) => arr.reduce((a, x) => { const k = f(x); a[k] = (a[k] || 0) + 1; return a; }, {});
console.log('=== 深水城四章导入 ===');
console.log(' 地点 ' + book.regions.length + ' · NPC ' + book.npcs.length + ' · 章 ' + chapters.length +
  ' · 遭遇 ' + Object.keys(encIndex).length + ' · 线索 ' + chapters.reduce((a, c) => a + c.clues.length, 0) +
  ' · 道具 ' + items.length);
console.log(' 改名命中 ' + renameHits + ' 处（' + Object.keys(RENAMES).join(' / ') + '）');
console.log(' 遭遇季节分布：' + JSON.stringify(cnt(Object.values(encIndex), e => e.season || '四季共用')));
const noEnc = chapters.reduce((a, c) => a + c.encounters.filter(e => !(e.enemies || []).length).length, 0);
console.log(' 可打遭遇（怪物组非空）' + (chapters.reduce((a, c) => a + c.encounters.length, 0) - noEnc) +
  ' 场 · 无怪物/全被丢 ' + noEnc + ' 场（仍留在章节表里给 DM 用，见 dropped 字段）');
const dropM = Object.keys(DROP.monsters);
console.log(' 怪物解析：本地库直连/' + 'CSV 英文名桥接（见下）' + '；**丢弃 ' + dropM.length + ' 种**' +
  (dropM.length ? '：' + dropM.map(k => k + '×' + DROP.monsters[k]).join('、') : ''));
const csvOnly = dropM.filter(m => CSV_CN[m]).map(m => m + '(' + CSV_CN[m].en + '/' + CSV_CN[m].src + ')');
if (csvOnly.length) console.log('   ⇒ 上游有、本地库无（需补怪物库，不是模组问题）：' + csvOnly.join('、'));
console.log(' 道具：本地库命中 ' + items.filter(i => i.itemId).length + ' / 剧情道具 ' + items.filter(i => !i.itemId).length +
  (DROP.items.length ? '（' + DROP.items.join('；') + '）' : ''));
if (W.length) { console.log(' ⚠ 提醒 ' + W.length + ' 条：'); W.slice(0, 20).forEach(w => console.log('   · ' + w)); }
if (E.length) { console.log(' ❌ 错误 ' + E.length + ' 条：'); E.slice(0, 20).forEach(e => console.log('   · ' + e)); }
console.log(' → ' + path.relative(ROOT, OUT));
process.exit(E.length ? 1 : 0);
