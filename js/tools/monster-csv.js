/* ============================================================
   monster-csv.js · 5eTools 怪物 CSV 的**唯一解析口径**（2026-10-12）
   ------------------------------------------------------------------
   为什么单独一个文件：这份 CSV 现在有**两个消费方** ——
     ① `gen-monsters.js`（生成期：按英文名归一覆盖 CR/HP/AC/六属性/速度/体型）；
     ② `verify-monster-stats.js`（校验期：拿产物跟这份源逐字段对账）。
   两边各写一份解析必然漂（本项目的老教训），而这一列还有坑：
     **Excel 把 `1/4` 存成了 `1月4日`** —— 不认出来就会把 CR 1/4 读成 CR 1。
     实测后果：守卫会一次报出 **105 条假"CR 不一致"**（2026-10-12 踩过）。
   ⇒ 解析、键归一、CR 归一、AC 多值处理，**只此一处**。
   数据源：`dnd参考文件/5eTools怪物信息-utf8.csv`
     （列：中文名/英文名/来源/页码/挑战等级CR/体型/类型/阵营/护甲AC/生命值HP/速度/六属性/技能加值/语言/环境/…）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const PROJECT = path.resolve(__dirname, '..', '..');
const DATA = path.join(PROJECT, 'dnd参考文件');
const CSV = path.join(DATA, '5eTools怪物信息-utf8.csv');

/** 引号感知的 CSV 切分（速度列里有 `飞行{'number': 40, ...}英尺`——引号内的逗号会让朴素 split 列错位） */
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
/** 英文名归一：与 `kebab(en)` 去连字符后等价 ⇒ 产物 id `normKey(id)` 就能与 CSV 对上
    （'swarm-of-quippers' 与 txt 变体 'swarm-ofquippers' 同键）。**不要改成别的口径。** */
const normKey = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
/** CR 文本 → 数值：认 `1/4`、认 Excel 日期化的 `1月4日`、认纯数字；认不出返回 null。 */
function crVal(s) {
  const t = String(s == null ? '' : s).trim();
  const m = t.match(/^(\d+)\s*\/\s*(\d+)$/); if (m) return +m[1] / +m[2];
  const d = t.match(/^(\d+)月(\d+)日$/); if (d) return +d[1] / +d[2];
  const v = parseFloat(t); return isNaN(v) ? null : v;
}
/** **中文名**归一：只剥空白/括号/间隔符，**保留汉字**。
    ⚠ 不能拿上面的 `normKey` 干这事：它只留 `[a-z0-9]`，中文会被整段剥光 ⇒ 所有中文名都归一到空串。
    2026-10-12 的探针就这么错过一次：29 只怪**全部**"匹配"到同一行 `Prisoner 237`，
    差点据此去改生成器。**探针/匹配写错，结论就是荒谬的。** */
const cnKey = s => String(s == null ? '' : s).replace(/[\s（）()【】《》·・,，、。:：;；\-—_]/g, '');

/** 数值 → CR 文本（0.25 → '1/4'），与产物里的 cr 写法一致 */
const crFmt = c => Number.isInteger(c) ? String(c) : '1/' + Math.round(1 / c);
const num = s => { const v = parseFloat(String(s == null ? '' : s).trim()); return isNaN(v) ? null : v; };
/** AC 单元格可能是多值（实测：`12，15` = 裸 AC 12 / 法师护甲态 15）⇒ 拆全部，调用方自己决定取哪个。
    ⚠ 生成器沿用**第一个**（历史行为，别在这里偷偷改成 max——会静默改数据）。 */
function acAll(raw) {
  return String(raw == null ? '' : raw).split(/[，,、/]/).map(x => num(x)).filter(v => v != null);
}

/** 去掉括号后缀：`Half-Ogre (Ogrillon)` → `Half-Ogre`；`妖精龙(蓝)` → `妖精龙`；`半食人魔 (半兽食人魔)` → `半食人魔`。
    **中英文两侧都要剥**（5eTools 按颜色/型号/类型分行，中文那边还可能是全角括号）。 */
const stripParen = s => String(s == null ? '' : s).replace(/[（(【\[].*?[）)】\]]/g, ' ').trim();

/** 行 → 条目（三个消费方共用：en 表 / cn 表 / 索引） */
function rowEntry(r, idx) {
  const spd = String(r[idx['速度']] || '');
  return { cr: crVal(r[idx['挑战等级CR']]), hp: num(r[idx['生命值HP']]), ac: num(r[idx['护甲AC']]), acAll: acAll(r[idx['护甲AC']]),
    str: num(r[idx['力量']]), dex: num(r[idx['敏捷']]), con: num(r[idx['体质']]),
    int: num(r[idx['智力']]), wis: num(r[idx['感知']]), cha: num(r[idx['魅力']]),
    speed: +((spd.match(/(\d+)\s*英尺/) || [0, 30])[1]),
    fly: +((spd.match(/(?:飞行|fly)[^\d]{0,40}?(\d+)/i) || [])[1] || 0) || null,
    swim: +((spd.match(/(?:游泳|swim)[^\d]{0,40}?(\d+)/i) || [])[1] || 0) || null,
    climb: +((spd.match(/(?:攀爬|climb)[^\d]{0,40}?(\d+)/i) || [])[1] || 0) || null,
    burrow: +((spd.match(/(?:掘穴|burrow)[^\d]{0,40}?(\d+)/i) || [])[1] || 0) || null,
    cn: String(r[idx['中文名']] || '').trim(), en: String(r[idx['英文名']] || '').trim(),
    page: String(r[idx['页码']] || '').trim(), size: String(r[idx['体型']] || '').trim(),
    src: (r[idx['来源']] || '').trim() };
}
function readRows(csvPath) {
  const rows = parseCSV(fs.readFileSync(csvPath || CSV, 'utf8'));
  const head = rows[0].map(h => h.trim());
  return { rows: rows.slice(1), idx: Object.fromEntries(head.map((h, i) => [h, i])) };
}

/** 主入口：→ { [normKey(英文名)]: 条目 }；同一英文名多来源时 **MM 优先**（XMM 是 2024 新版，取 MM） */
function loadOfficial(csvPath) {
  const { rows, idx } = readRows(csvPath);
  const map = {};
  rows.forEach(r => {
    const en = normKey(r[idx['英文名']]);
    if (!en) return;
    const e = rowEntry(r, idx);
    if (e.cr == null) return;
    if (!map[en] || (e.src === 'MM' && map[en].src !== 'MM')) map[en] = e;
  });
  return map;
}

/** 中文名表（**保留汉字**的 cnKey 归一，同样 MM 优先）。只用于"解释为什么英文名没对上"与兜底匹配。 */
function loadOfficialByCn(csvPath) {
  const { rows, idx } = readRows(csvPath);
  const map = {};
  rows.forEach(r => {
    const cn = cnKey(r[idx['中文名']]);
    if (!cn) return;
    const e = rowEntry(r, idx);
    if (e.cr == null) return;
    if (!map[cn] || (e.src === 'MM' && map[cn].src !== 'MM')) map[cn] = e;
  });
  return map;
}

/* ================= 名字对齐（2026-10-12 `gr291`） =================
   问题：产物的英文名来自**中文图鉴 txt 的排版**，5eTools 那边是标准写法，于是同一只怪对不上：
     · 5eTools 按颜色/型号/类型分行：`Faerie Dragon (Blue)` 7 行 / `Yuan-ti Malison (Type 1)` 5 行 /
       `Half-Ogre (Ogrillon)`；中文那边也带后缀（`恶咒蛇人（1 型）`、`妖精龙(蓝)`）
     · 我们的拼写/单复数不同：`Zombies` / `Remorhazes` / `Gelatiouscube`（还拼错了一个字母）
     · 我们自己的叫法：`Water Archon`（5eTools 叫 `Water Elemental Myrmidon`）
   三条规则（优先级从高到低），**全部只取 MM 优先 + 有据可查**：
     ① `en`    ：英文名归一后**完全相等**（老行为，最可信）
     ② `alias` ：**手写别名表**（下面 ALIAS_ID，每条都写了为什么）——解决"我们自己的叫法"
     ③ `en-suffix`：两边都**剥括号**后相等（妖精龙 / 蛇人 / 半食人魔）
     ④ `cn`    ：中文名（剥括号后）相等 **且英文名有公共前缀 ≥6 字符**（防同名不同怪：
        我们的「僵尸」在 5eTools 里是 `Jiangshi` CR9，跟 `Zombies` 毫无前缀关系 ⇒ 拒判）
   多候选择优：**MM 优先 → CR 最接近现有值 → 英文名最短（= 不带后缀的那条）→ 行序**。
   `DENY_ID`：明确**不接**的条目（魔宠口径 / 自造怪 / 法术造物）——不是"找不到"，是"不该接"。 */

/** 手写别名表：我们的 id → 5eTools 英文名。**每条都要能说出理由**。 */
const ALIAS_ID = {
  zombies: 'Zombie',                    // 5eTools 把 MM 丧尸叫「丧尸/Zombie」；「僵尸」在那边是 Jiangshi（RHW, CR9，另一种生物）
  bear: 'Brown Bear',                   // 召唤动物表的「熊」= 5e 的棕熊（Black/Polar Bear 另有）
  gelatiouscube: 'Gelatinous Cube',     // 我们的译名「胶质方块」；5eTools 叫「凝胶方块」（顺带 id 拼错：gelatious→gelatinous）
  'water-archon': 'Water Elemental Myrmidon',   // MPMM/MTF 的四种元素侍从（我们的叫法直译自 Elemental Myrmidon）
  'fire-archon': 'Fire Elemental Myrmidon',
  'earth-archon': 'Earth Elemental Myrmidon',
  'air-archon': 'Air Elemental Myrmidon'
};
/** 明确不接：id → 原因（守卫会把它们列成"有意不接"，而不是"找不到"） */
const DENY_ID = {
  'goblin-archer': '本项目自造变体（PaBTSO 地精首领弓箭手的近似），5eTools 没有这一条',
  'goblin-caster': '本项目自造变体（VGM 巴约克施法者的近似），5eTools 没有这一条',
  'unseen-servant': '官方法术造物没有独立 stat block；5eTools 的「活体隐形仆役/Living Unseen Servant」是另一种生物',
  'guardian-of-faith': '官方法术造物（信仰守卫），5eTools 无此 stat block',
  'familiar-owl': '魔宠口径：数值按 2024 版（XMM）给（Owl 两版同值，但保持整组一致）',
  'familiar-cat': '魔宠口径（同上）', 'familiar-frog': '魔宠口径（同上）', 'familiar-rat': '魔宠口径（同上）',
  'familiar-spider': '魔宠口径（同上）', 'familiar-raven': '魔宠口径：2024 版 Raven 2 HP（MM 是 1）',
  'familiar-imp': '魔宠口径：2024 版 Imp 21 HP（MM 是 10）',
  'familiar-pseudodragon': '魔宠口径：2024 版 10 HP/AC14（MM 是 7/AC13）',
  'familiar-skeleton': '魔宠口径：AC 14（MM 13）',
  'familiar-slaad-tadpole': '魔宠口径：2024 版 7 HP（MM 是 10）',
  'familiar-sphinx-wonder': '魔宠口径（同上）',
  'familiar-sprite': '魔宠口径：2024 版 Sprite 10 HP（MM 是 2）',
  'familiar-venomous-snake': '魔宠口径：2024 版 5 HP/AC12（MM 是 2/AC13）'
};
const commonPrefix = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
/** 英文名"像不像"：前缀关系，或公共前缀 ≥6 字符。
    防的正是「僵尸 → Jiangshi」这类**同名不同怪**（别名表已单独处理 zombies）。 */
const whoIsLike = (a, b) => !!a && !!b && (a.indexOf(b) === 0 || b.indexOf(a) === 0 || commonPrefix(a, b) >= 6);
/** 多候选择优：MM 优先 → CR 最接近现有值 → 英文名最短 → 行序 */
function pickRow(list, crNow) {
  if (!list || !list.length) return null;
  const scored = list.slice().sort((x, y) => {
    const mm = (y.src === 'MM' ? 1 : 0) - (x.src === 'MM' ? 1 : 0);
    if (mm) return mm;
    const dx = Math.abs(x.cr - crNow), dy = Math.abs(y.cr - crNow);
    if (dx !== dy) return dx - dy;
    return String(x.en).length - String(y.en).length;
  });
  return scored[0];
}

let IDX = null;
/** 索引（懒建一次）：en 精确 / en 剥括号（多值）/ cn 精确（多值）/ cn 剥括号（多值） */
function loadIndex(csvPath) {
  const { rows, idx } = readRows(csvPath);
  const en = {}, enS = {}, cn = {}, cnS = {};
  const push = (m, k, e) => { if (!k) return; (m[k] = m[k] || []).push(e); };
  rows.forEach(r => {
    const e = rowEntry(r, idx);
    if (e.cr == null || !e.en) return;
    const k = normKey(e.en);
    /* en 表：同一英文名多来源时 **MM 优先**（XMM 是 2024 新版） */
    if (!en[k] || (e.src === 'MM' && en[k].src !== 'MM')) en[k] = e;
    push(enS, normKey(stripParen(e.en)), e);     // 剥括号后同名 ⇒ 多值（妖精龙 7 色 / 蛇人 5 型）
    push(cn, cnKey(e.cn), e);                    // 中文名精确（多值）
    push(cnS, cnKey(stripParen(e.cn)), e);       // 中文名剥括号（「恶咒蛇人（1 型）」→「恶咒蛇人」）
  });
  return { en: en, enStripped: enS, cn: cn, cnStripped: cnS, size: rows.length };
}
const index = (csvPath) => (IDX = IDX || loadIndex(csvPath));

/** 对齐入口：怪物记录（`{id, en, name, cr}`）→ `{row, how, why}`（查不中返回 row:null）。
    `how`：en / alias / en-suffix / cn / deny / none（守卫与生成器都按它记账，不静默）。 */
function resolveMonster(m, csvPath) {
  const I = index(csvPath);
  const id = String((m && m.id) || '');
  /* 产物里的怪物**没有 `en` 字段**（正文只有 id/name/数值）——但 id 就是 `kebab(en)`，
     归一后与英文名**同一个键**（`normKey('yuan-timalison')` ≡ `normKey('Yuan-ti Malison')`）
     ⇒ 少 `en` 时用 id（把 `-` 还原成空格，纯粹为了日志好读）。 */
  const enRaw = (m && m.en) || id.replace(/-/g, ' ');
  const enKey = normKey(enRaw);
  if (enKey && I.en[enKey]) return { row: I.en[enKey], how: 'en' };
  if (DENY_ID[id]) return { row: null, how: 'deny', why: DENY_ID[id] };
  const crNow = crVal(m && m.cr);
  const sKey = normKey(stripParen(enRaw));
  if (ALIAS_ID[id]) {
    const hit = I.en[normKey(ALIAS_ID[id])] || pickRow(I.enStripped[normKey(stripParen(ALIAS_ID[id]))], crNow);
    if (hit) return { row: hit, how: 'alias', why: '别名：' + ALIAS_ID[id] };
  }
  if (sKey && I.enStripped[sKey]) {
    const hit = pickRow(I.enStripped[sKey], crNow);
    if (hit) return { row: hit, how: 'en-suffix', why: stripParen(enRaw) + ' ← ' + hit.en };
  }
  const cKey = cnKey((m && m.name) || '');
  const cHit = pickRow(I.cn[cKey], crNow) || pickRow(I.cnStripped[cnKey(stripParen((m && m.name) || ''))], crNow);
  if (cHit && whoIsLike(enKey, normKey(cHit.en))) return { row: cHit, how: 'cn', why: (m.name) + ' ← ' + cHit.en };
  return { row: null, how: 'none', cnCandidate: cHit || null };
}

module.exports = { PROJECT, DATA, CSV, parseCSV, normKey, cnKey, crVal, crFmt, acAll, stripParen,
  loadOfficial, loadOfficialByCn, loadIndex, resolveMonster, ALIAS_ID, DENY_ID, whoIsLike };
