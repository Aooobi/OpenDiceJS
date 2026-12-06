/* ============================================================
   verify-monster-stats.js · 怪物**数值**对账守卫（2026-10-12 `gr289`）
   ------------------------------------------------------------------
   回答一个问题：**库里的 CR / HP / AC 到底可不可信？**
   （计划 [[plans/怪物规模化自检-2026-10-12]] 断言 E 的后半句："CR 与 HP/AC 大致同阶"。
     L2 的 `smoke-monsters.js` 只做了前半句——HP/AC 非法的显式警告；数值**合理性**没人查。）

   三条车道（判据都写在下面的注释里，改之前先读懂为什么）：

   ① **交叉源一致性**（硬失败 ⇒ exit 1）：产物 vs 5eTools CSV —— 生成器用的**同一个**数据源，
      解析口径复用 `js/tools/monster-csv.js`（唯一一份）。
      抓的是：错行匹配（同名不同版本 MM/XMM/MPMM）、手写覆盖、**默认值兜底**（召唤表没写 cr ⇒ '1/4'）、
      Excel 日期化的 `1/4`……
      · AC 允许多值：CSV 单元格实测有 `12，15`（裸甲 / 法师护甲态）⇒ 产物取其中**任何一个**都算一致。
      · 已知的**有意裁剪**写进 `REVIEWED`（附"为什么"）：守卫只抓**新漂移**，
        绝不逼人把有意为之的裁剪改回官方值（那才是二次事故）。

   ② **区间带**（只报警，不挡 exit）：按 CR 分桶取**自家库**的分位数，只抓"数量级错误"：
      · HP 过高：`hp > 其余样本 p95 × 3`；HP 过低：`hp > 1 且 hp < ⌊其余样本 p05 ÷ 6⌋`
        （低侧**故意更松**：官方有"脆皮诡术型"合法先例——皮克精 1 HP / 毒气孢子 1 HP / 小妖精 2 HP，
         都是 CR 1/4~1/2；而"CR 11 却只有 5 HP"这种 ÷6 照样抓得住。
         **必须留一法**：判某只怪时分位数在其余样本上算，否则它自己把 p95 顶上去、车道静默失效）
      · AC 越界：`ac > p95 + 6` 或 `ac < p05 − 6`
      · 样本 < 5 的桶**并到相邻桶**再判（CR 18 只有半巫妖 1 只、80 HP 是官方值：单桶判必误杀）
      ⚠ **不要**改用《城主指南》"对应挑战等级的怪物资料"表当区间 —— 那张表是给**自建怪物**的期望值，
        实测本库 446 只里只有 56 只在带内（383 只低于下界）⇒ 拿它当判据 = **86% 误报**，没人会看。

   ③ **文案一致性**（硬失败 ⇒ exit 1）：`desc` 里自称的 "CR x" 必须等于字段 `cr`。
      抓的是"数值改对了、说明文字没跟着改"（`gr289` 实测 3 条：岩浆魔蝠/冰魔蝠 CR 差一档、
      菘蓝树人字段兜底成 1/4 而 desc 写着 CR 5）。desc 会显示在调查面板 / 数据库面板上。

   跑法：
     node js/tools/verify-monster-stats.js            # 人看的报告
     node js/tools/verify-monster-stats.js --json     # 只打 JSON（给脚本/agent）
     node js/tools/verify-monster-stats.js --self-test # 自检：注入坏样本，证明三条车道都会咬人
   退出码：① 或 ③ 有条目 ⇒ 1（② 只警告）。
   ============================================================ */
'use strict';
const path = require('path');
const PROJECT = path.resolve(__dirname, '..', '..');
global.window = global;
global.OD = {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
['combat-core', 'data', 'spells', 'scrolls', 'actions', 'abilities', 'monsters']
  .forEach(f => require(path.join(PROJECT, 'js', f + '.js')));
const OD = global.OD;
const CSV = require(path.join(__dirname, 'monster-csv.js'));
const { normKey, crVal } = CSV;

/* ---------------- ① 有意裁剪的白名单（**只放"我们要的就是和官方不一样"的条目**） ----------------
   加一条之前先问：这是**故意**的吗？理由写得能让下一个人不必再查一遍吗？
   （对齐 `audit-mod-fields.js` 的 REVIEWED 桶：守卫只抓新漂移。） */
const REVIEWED = {
  necromancer: { fields: ['hp', 'ac'], why: '手写裁剪：HP 取 MPMM 版 110（对照行是 VGM 66）；AC 15 = 法甲常驻折现（CSV 那格本身写着 12，15）' }
};

function checkCross(list, resolveFn, reviewed) {
  /* `resolveFn(m)` → `{row, how, why}`（生产用 `CSV.resolveMonster`，自检用桩）。
     `how` 记账：en(英文精确) / alias(手写别名) / en-suffix(剥括号) / cn(中文名+英文前缀) /
     deny(**有意不接**：魔宠口径/自造怪/法术造物) / none(真没接上)。 */
  const miss = [], reviewedHits = [], uncovered = [], denied = [];
  const how = {};
  list.forEach(m => {
    const hit = resolveFn(m) || { row: null, how: 'none' };
    how[hit.how] = (how[hit.how] || 0) + 1;
    const row = hit.row;
    if (!row) {
      if (hit.how === 'deny') denied.push({ id: m.id, name: m.name, why: hit.why || '' });
      else uncovered.push({ id: m.id, name: m.name });
      return;
    }
    const skip = (reviewed[m.id] || {}).fields || [];
    const bad = [];
    if (crVal(m.cr) !== row.cr) bad.push('CR ' + m.cr + ' vs CSV ' + CSV.crFmt(row.cr));
    if (row.hp != null && +m.hp !== row.hp && skip.indexOf('hp') < 0) bad.push('HP ' + m.hp + ' vs CSV ' + row.hp);
    if (row.acAll && row.acAll.length && row.acAll.indexOf(+m.ac) < 0 && skip.indexOf('ac') < 0)
      bad.push('AC ' + m.ac + ' vs CSV ' + row.acAll.join('/'));
    if (bad.length) miss.push({ id: m.id, name: m.name, src: row.src, how: hit.how, why: bad.join('；') });
    else if (skip.length) reviewedHits.push({ id: m.id, name: m.name, why: (reviewed[m.id] || {}).why });
  });
  return { miss: miss, reviewed: reviewedHits, uncovered: uncovered, denied: denied, how: how };
}

/** ② 区间带：同一 CR（样本 <5 时并相邻桶）取 p05/p95 分位数 */
function quantile(arr, p) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))];
}
function checkBand(list) {
  const byCr = {};
  list.forEach(m => { const c = crVal(m.cr); if (c == null) return; (byCr[c] = byCr[c] || []).push(m); });
  const keys = Object.keys(byCr).map(Number).sort((a, b) => a - b);
  const warn = [], skipped = [];
  keys.forEach(k => {
    /* 稀疏桶并到**相邻** CR（±1，再 ±2）凑够 5 只；仍不够就不判（样本太少，判了必误杀） */
    let pool = byCr[k].slice(), span = 0;
    for (let step = 1; step <= 2 && pool.length < 5; step++) {
      span = step;
      byCr[k - step] && pool.push(...byCr[k - step]);
      byCr[k + step] && pool.push(...byCr[k + step]);
    }
    if (pool.length < 5) { skipped.push('CR ' + k + '（可用样本 ' + pool.length + ' < 5）'); return; }
    /* ⚠ **留一法（leave-one-out）**：判某只怪时，分位数要在**其余样本**上算 ——
       否则离群值自己会把 p95 顶上去（实测：8 只 50HP + 1 只 9999HP ⇒ p95 直接等于 9999，
       "9999 > 9999×3 = false" ⇒ 车道② 静默失效，自检当场抓到）。 */
    byCr[k].forEach(m => {
      const others = pool.filter(x => x !== m);
      if (others.length < 5) { skipped.push('CR ' + k + '（留一后样本 ' + others.length + ' < 5）'); return; }
      const hp = others.map(x => +x.hp || 0), ac = others.map(x => +x.ac || 0);
      const lo = quantile(hp, 0.05), hi = quantile(hp, 0.95);
      const alo = quantile(ac, 0.05), ahi = quantile(ac, 0.95);
      const h = +m.hp || 0, a = +m.ac || 0;
      if (h > hi * 3) warn.push({ id: m.id, name: m.name, cr: m.cr, why: 'HP ' + h + ' 远高于同 CR 带（其余样本 p95=' + hi + '，×3 上限 ' + hi * 3 + '）' });
      /* 低侧**故意放宽到 ÷6**：官方数据里"脆皮诡术型"是合法先例（皮克精 CR1/4 HP1、毒气孢子 CR1/2 HP1、
         小妖精 CR1/4 HP2）⇒ 用 ÷3 会年年误报这三只；而"CR 11 却只有 5 HP"这种垃圾数据 ÷6 照样抓得住。 */
      else if (h > 1 && h < Math.floor(lo / 6)) warn.push({ id: m.id, name: m.name, cr: m.cr, why: 'HP ' + h + ' 远低于同 CR 带（其余样本 p05=' + lo + '，÷6 下限 ' + Math.floor(lo / 6) + '）' });
      if (a > ahi + 6) warn.push({ id: m.id, name: m.name, cr: m.cr, why: 'AC ' + a + ' 远高于同 CR 带（其余样本 p95=' + ahi + '）' });
      else if (a < alo - 6) warn.push({ id: m.id, name: m.name, cr: m.cr, why: 'AC ' + a + ' 远低于同 CR 带（其余样本 p05=' + alo + '）' });
    });
    void span;
  });
  return { warn: warn, skipped: skipped };
}

/** ③ desc 里自称的 CR vs 字段 cr */
function checkDesc(list) {
  const miss = [];
  list.forEach(m => {
    const t = String(m.desc || '');
    const mm = t.match(/CR\s*([\d/]+)/);
    if (!mm) return;
    const said = crVal(mm[1]), has = crVal(m.cr);
    if (said == null || has == null || said === has) return;
    miss.push({ id: m.id, name: m.name, why: '字段 CR ' + m.cr + '，但 desc 写着 CR ' + mm[1] });
  });
  return { miss: miss };
}

/* ---------------- 自检：三条车道各注入一个坏样本（守卫必须自证会咬人） ---------------- */
function selfTest() {
  let bad = 0;
  const say = (ok, name, detail) => { console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail ? ' → ' + detail : '')); if (!ok) bad++; };

  const fakeOff = { zztest: { cr: 5, hp: 75, ac: 18, acAll: [18], src: 'MM' } };
  const fakeResolve = m => ({ row: fakeOff[normKey(m.id)] || null, how: 'en' });
  const crossBad = checkCross([{ id: 'zz-test', name: '坏样本', cr: '1/4', hp: 1, ac: 10 }], fakeResolve, {});
  say(crossBad.miss.length === 1 && /CR/.test(crossBad.miss[0].why) && /HP/.test(crossBad.miss[0].why),
    '车道① 交叉源：CR/HP/AC 与源不一致 ⇒ 报出来', JSON.stringify(crossBad.miss[0] || null));
  const crossOk = checkCross([{ id: 'zz-test', name: '好样本', cr: '5', hp: 75, ac: 18 }], fakeResolve, {});
  say(crossOk.miss.length === 0, '车道① 负样本：完全一致 ⇒ 不报');
  const crossRev = checkCross([{ id: 'necromancer', name: '死灵法师', cr: '9', hp: 110, ac: 15 }],
    () => ({ row: { cr: 9, hp: 66, ac: 12, acAll: [12, 15], src: 'VGM' }, how: 'en' }), REVIEWED);
  say(crossRev.miss.length === 0 && crossRev.reviewed.length === 1, '车道① 白名单：有意裁剪不报，但列进"已核"');

  const lib = [];
  for (let i = 0; i < 8; i++) lib.push({ id: 'zz' + i, name: '样本' + i, cr: '3', hp: 50 + i, ac: 14 });
  lib.push({ id: 'zz-fat', name: '坏样本·肥', cr: '3', hp: 9999, ac: 14 });
  const band = checkBand(lib);
  say(band.warn.length === 1 && band.warn[0].id === 'zz-fat', '车道② 区间带：HP 数量级离谱 ⇒ 报警', JSON.stringify(band.warn[0] || null));
  const libLow = [];
  for (let i = 0; i < 8; i++) libLow.push({ id: 'yy' + i, name: '厚血' + i, cr: '11', hp: 200 + i, ac: 17 });
  libLow.push({ id: 'yy-thin', name: '坏样本·脆', cr: '11', hp: 5, ac: 17 });
  const bandLow = checkBand(libLow);
  say(bandLow.warn.length === 1 && bandLow.warn[0].id === 'yy-thin', '车道② 区间带：HP 数量级过低 ⇒ 报警', JSON.stringify(bandLow.warn[0] || null));
  const bandOk = checkBand([{ id: 'pixie', name: '皮克精', cr: '1/4', hp: 1, ac: 15 },
    { id: 'a', name: 'a', cr: '1/4', hp: 13, ac: 12 }, { id: 'b', name: 'b', cr: '1/4', hp: 13, ac: 12 },
    { id: 'c', name: 'c', cr: '1/4', hp: 13, ac: 12 }, { id: 'd', name: 'd', cr: '1/4', hp: 13, ac: 12 }]);
  say(bandOk.warn.length === 0, '车道② 负样本：1 HP 的皮克精（官方极值）+ 同桶正常怪 ⇒ 不报');

  const desc = checkDesc([{ id: 'zz-d', name: '坏样本', cr: '1/2', desc: '小型元素 · CR 1 · 爪击 1d4' }]);
  say(desc.miss.length === 1, '车道③ 文案：desc 自称 CR 与字段不符 ⇒ 报出来', JSON.stringify(desc.miss[0] || null));
  say(checkDesc([{ id: 'zz-e', name: '好样本', cr: '1/2', desc: '小型元素 · CR 1/2 · 爪击' }]).miss.length === 0,
    '车道③ 负样本：一致 ⇒ 不报');

  console.log(bad ? ('❌ 自检未通过：' + bad + ' 条车道没被覆盖') : '✅ 自检通过：三条车道 + 负样本都符合预期');
  process.exit(bad ? 1 : 0);
}
if (process.argv.indexOf('--self-test') >= 0) selfTest();

/* ---------------- 主流程 ---------------- */
const JSONOUT = process.argv.indexOf('--json') >= 0;
const official = CSV.loadOfficial();
const list = OD.MONSTERS.slice();
const cross = checkCross(list, m => CSV.resolveMonster(m), REVIEWED);
const band = checkBand(list);
const desc = checkDesc(list);

/* 对齐方式的中文名（报告里用） */
const HOW_CN = { en: '英文精确', alias: '手写别名', 'en-suffix': '剥括号', cn: '中文名+英文前缀', deny: '有意不接', none: '没接上' };
const fail = cross.miss.length + desc.miss.length;

if (JSONOUT) {
  console.log(JSON.stringify({ total: list.length, ok: fail === 0,
    cross: cross.miss, desc: desc.miss, band: band.warn,
    reviewed: cross.reviewed, how: cross.how, denied: cross.denied, uncovered: cross.uncovered,
    bandSkipped: band.skipped }, null, 1));
} else {
  console.log('=== 怪物数值对账（' + list.length + ' 只）===');
  console.log('');
  console.log('① 交叉源一致性（产物 vs 5eTools CSV；硬失败）：不一致 ' + cross.miss.length +
    ' · 已核（有意裁剪）' + cross.reviewed.length +
    ' · 有意不接 ' + cross.denied.length + ' · 没接上 ' + cross.uncovered.length);
  cross.miss.forEach(x => console.log('  ✗ ' + x.name + '（' + x.id + '，源 ' + x.src + '）：' + x.why));
  cross.reviewed.forEach(x => console.log('  · 已核 ' + x.name + '：' + x.why));
  console.log('  · 名字对齐：' + Object.keys(cross.how).sort().map(k => (HOW_CN[k] || k) + ' ' + cross.how[k]).join(' · '));
  if (cross.denied.length) {
    console.log('  · **有意不接**（不是找不到，是"不该接"）' + cross.denied.length + ' 只：');
    cross.denied.forEach(x => console.log('      ' + x.id.padEnd(24) + x.why));
  }
  if (cross.uncovered.length) console.log('  · 真没接上（补条别名，或确认 5eTools 确实没有）' + cross.uncovered.length + ' 只：' +
    cross.uncovered.map(x => x.id + '(' + x.name + ')').join(' '));
  console.log('');
  console.log('② 区间带（同 CR 分位数；只报警不挡 exit）：' + band.warn.length + ' 条' +
    (band.skipped.length ? '（样本不足未判：' + band.skipped.length + ' 个桶）' : ''));
  band.warn.forEach(x => console.log('  ! ' + x.name + '（CR ' + x.cr + '）：' + x.why));
  console.log('');
  console.log('③ desc 自称 CR vs 字段 CR（硬失败）：' + desc.miss.length);
  desc.miss.forEach(x => console.log('  ✗ ' + x.name + '（' + x.id + '）：' + x.why));
  console.log('');
  console.log(fail ? ('❌ 硬失败 ' + fail + ' 条 ⇒ exit 1') : '✅ 交叉源与文案全部一致');
  console.log('   （区间带 ' + band.warn.length + ' 条只作提示：官方怪本来就有合法极端值）');
}
process.exit(fail ? 1 : 0);
