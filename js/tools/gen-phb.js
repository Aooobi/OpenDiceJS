/* ============================================================
   gen-phb.js · 从「5E 不全书」玩家手册 txt 生成 js/phb.js（OD.PHB）
   运行：node js/tools/gen-phb.js
   数据源：dnd参考文件/5E 不全书_txt/玩家手册/（112 个 .txt，跳过 .meta）
   ------------------------------------------------------------------
   为什么要生成物：本项目跑在 file:// 上（零构建、零依赖），浏览器**无法 fetch 本地文件**，
   所以玩家手册全文只能打成一份 JS 数据文件由 <script> 载入。
   块模型（生成期判定，运行期零解析）——源 txt 里一个 Markdown 标记都没有（实测 # / ** 均为 0）：
     h1    = 文件标题行（首行）；**法术详述那 10 篇**（戏法/1~9 环）首行就是第一个法术名，
             此时 h1 = 文档标题（「1环」），首行留给下面的条目切分（2026-10-11 修）
     h2    = 「第N章：…」
     h3    = 「中文+拉丁」且**前后是长段落**（孤立）的行 —— 实测 2195 行匹配该模式，
             「孤立」这条用来排除语言表里的「通用语Common」这类表格行；
             另有 entry:true 的一类 = **法术条目名**「中文｜Latin」（见下）
     entry = 2026-10-11 用户（「1~x环法术那里，只有第一个法术名字是加粗加大的」）：
             法术详述文档是**一串条目**（名字 → 元数据短行 → 描述长段），名字行 = 「中文｜Latin」
             （Latin 常折到下一行：Animal / Friendship、Circle of / Death）。原来只有首行被当 h1
             又粗又大、其余名字混在普通列表里 ⇒ 现在按名字切段：
             名字 → {t:h3, entry:true}、其后短行 → {t:list, meta:true}、描述照旧 p。
             另：段落开头被源文件吞掉换行的元数据（实测 50 处「法术成分：…持续时间：…正文」）
             在 ≤60 字内能找到下一个标签时也切成 meta 行（找不到就不动，宁可少做不要切错）
     table = 连续短行（≤30 字、无句末标点）≥2 行，且**以已知表头词开头**（名称/价格/伤害/重量/属性…）
             ⇒ 还原成 <table>（用户 2026-09-30 拍板 A：尽量还原表格）
             · 表头词个数 = 列数；之后每 N 个短行 = 一行
             · 表内「纯中文 3~16 字」或「拉丁部分含空格」的行 = 分组标题（如「简易近战武器Simple Melee Weapon」），
               不是数据格（否则「短棒club」这类单元格会被误判成分组）
     list  = 连续短行但**没有已知表头词**（语言表/名字表等）⇒ 紧凑行列表
     li    = 行首 l + 中文（85 处：源文件丢掉了项目符号，只剩一个 l）
     p     = 其余段落
   ⚠ 输出前把 < 转成 \\u003c（防 </script> 与 <!-- 在 HTML 内被当标签解析），并断言产物不含 script 闭合标签。
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const PROJECT = path.resolve(__dirname, '..', '..');
const ROOT = path.join(PROJECT, 'dnd参考文件', '5E 不全书_txt', '玩家手册');
const OUT = path.join(PROJECT, 'js', 'phb.js');

/* 目录顺序：按《玩家手册》原书章节顺序（未列出的按码位补在后面） */
const TOP_ORDER = ['简介', '创建角色', '种族', '职业', '个性与背景', '装备', '自定义选项', '进行游戏', '魔法', '状态', '诸神与位面'];

/* 已知表头词（表格还原的硬闸门：没有它就不敢认表格） */
const HEADER_WORDS = new Set(['名称', '价格', '伤害', '重量', '属性', '等级', '环阶', '职业', '花费', '类型',
  '距离', '持续时间', '成分', '效果', '数量', '骰数', '检定', 'DC', '位置', '示例', '备注', '属性值', '调整值',
  '伤害类型', '射程', '护甲', '速度', '售价', '价值', '物品', '描述', '施法时间', '目标', '范围', '用时',
  '体形', '语言', '豁免', '来源', '花费时间', '价格（gp）', '重量（磅）', '每日', '单位', '隐匿', '潜行', '力量', '敏捷', '体质', '智力', '感知', '魅力', '专长', '背景']);

const isH2 = l => /^第\s*\d+\s*章\s*[：:]/.test(l);
const isLi = l => /^l[\u4e00-\u9fff]/.test(l);
const isCJKLatin = l => /^[\u4e00-\u9fff]{2,14}[A-Za-z][A-Za-z'’ \-]{0,40}$/.test(l);
const isLong = l => l.length > 30 || /[。！？]/.test(l);
/* 段落结束判据（2026-10-11）：句末标点（后面可跟一个右引号/右括号）。用来说明「这一段写完了」，
   下一行是新段落而不是折行续写。 */
const PARA_END = /[。！？…][”」』）)]?$/;
const isShortLine = l => l.length <= 30 && !/[。！？；]/.test(l);
/* 表头格：**以已知表头词开头**即可（「护甲等级（AC）」「价格Cost」「重量Weight」都要算），
   2026-09-30 修 —— 原来要求整行命中 ⇒ 护甲表的 6 列表头只认出 2 列、数据整体串行 */
function headerWordOf(l) {
  const t = l.trim();
  if (/表[A-Za-z]*$/.test(t) || /^表/.test(t)) return null;    // 「护甲表Armor」「职业表」= 表题行，不是表头格
  if (HEADER_WORDS.has(t)) return t;
  const m = /^([\u4e00-\u9fff]{2,6})/.exec(t);
  if (!m) return null;
  for (let n = m[1].length; n >= 2; n--) if (HEADER_WORDS.has(m[1].slice(0, n))) return m[1].slice(0, n);   // 渐进前缀：护甲等级（AC）→ 护甲
  return null;
}
const isHeaderRow = l => !!headerWordOf(l);
/* **核心表头词**：一组表头里至少要含一个，才敢认成表格。
   为什么：六属性词（力量/敏捷/体质/智力/感知/魅力）单独出现时不是表头 —— 职业页的
   「主属性建议」就是「力量 / 力量和体质」两行连着，2026-09-30 实测会被误判成 2 列表。 */
const NON_CORE = new Set(['力量', '敏捷', '体质', '智力', '感知', '魅力', '专长', '背景']);
const CORE_HEADER = new Set([...HEADER_WORDS].filter(w => !NON_CORE.has(w)));
/* 表内分组标题（不是数据格）：
   ① 纯中文 3~16 字且无数字/括号；或
   ② 「中文+拉丁」且拉丁是分组词（Weapon(s)/Armor/Shield）——
      2026-09-30 修：原来「拉丁部分含空格」就判分组 ⇒ 「轻锤light hammer」「链甲衫Chain Shirt」这类
      **多词武器/护甲名**被误判成分组、其后所有行错位一格 */
const CAPTION_TAIL = /(Weapons?|Armor|Shields?|and Shields|Armor and Shields)$/;
function isCaption(l) {
  if (/^[\u4e00-\u9fff]{3,16}$/.test(l)) return true;
  const m = /^[\u4e00-\u9fff]{2,16}([A-Za-z][A-Za-z'’ \-]*)$/.exec(l);
  return !!(m && CAPTION_TAIL.test(m[1].trim()));
}

/* ---------------- 法术条目切分（2026-10-11 用户：「1~x环法术那里，只有第一个法术名字是加粗加大的」） ----------------
   法术详述那 10 篇（戏法/1~9 环）是**一串条目**：名字行「中文｜Latin」（Latin 常折到下一行）、
   若干元数据短行（「一环 防护（仪式）」「施法时间：…」）、描述长段。
   这些名字行混在「短行串」里 ⇒ 原来只有文档首行被当 h1（于是只有第一个法术又粗又大），
   其余名字与元数据挤在同一个紧凑列表里，看起来就是「直接复制过来的」。
   这里按名字切段：名字 → h3(entry)，其后短行 → list(meta)。 */
const ENTRY_NAME = /^[\u4e00-\u9fff][^｜]{0,24}｜\s*[A-Za-z]/;
const isLatinCont = l => /^[A-Za-z][A-Za-z'’ .\-]*$/.test(l);
/** run → [{name, meta}]；不含条目名返回 null（照旧走表格/列表判定） */
function splitEntries(run) {
  const heads = [];
  run.forEach((l, i) => { if (ENTRY_NAME.test(l)) heads.push(i); });
  if (!heads.length) return null;
  const segs = [];
  if (heads[0] > 0) segs.push({ name: '', meta: run.slice(0, heads[0]), tail: [] });   // 串首残段（照旧当列表）
  heads.forEach((s, k) => {
    const end = k + 1 < heads.length ? heads[k + 1] : run.length;
    let name = run[s], m = s + 1;
    while (m < end && isLatinCont(run[m])) { name += ' ' + run[m]; m++; }   // 拉丁名折行：Animal / Friendship
    /* 短行串里除了元数据，常粘着**被切断的描述碎片**（源文件一行一句，实测 208 处，
       如「你祈求“乌黯之饥渴Dark」、「护佑的能量自你身上发出并形成 30」）⇒ 挑出来拼回正文，
       别把它当元数据行显示（用户看到的「一坨」有一半是它）。 */
    const meta = [], tail = [];
    run.slice(m, end).forEach(x => { (META_LINE(x) ? meta : tail).push(x); });
    segs.push({ name: name, meta: meta, tail: tail });
  });
  return segs;
}
/* 段落开头被源文件**吞掉换行**的元数据（实测 50 处：`法术成分：…持续时间：…正文`）——
   能在 60 字内找到下一个元数据标签 ⇒ 切出来当 meta 行；找不到就整段照旧（宁可少做，不要切错：
   `持续时间：1轮炫目的彩光从你指间散射而出。…` 这种没有下一个标签的，切了反而把描述吞进元数据）。 */
/* 元数据行（法术条目的那几行）：标签行 + **学派名独立成行**（4 环文档那种排版：「防护」「死灵」） */
const META_LINE = l => /^(?:[一二三四五六七八九]环|戏法|施法时间：|施法距离：|施法时间\d|法术成分：|持续时间：|升环施法效应：)/.test(l) ||
  /^[\u4e00-\u9fff]{2}(（仪式）)?$/.test(l);
const META_LABEL = /^(法术成分|持续时间|施法时间|施法距离|升环施法效应)：/;
const META_NEXT = /(法术成分|持续时间|施法时间|施法距离)：/g;
function splitMetaHead(text) {
  const meta = [];
  let t = text;
  for (let guard = 0; guard < 4; guard++) {
    if (!META_LABEL.test(t)) break;
    META_NEXT.lastIndex = 1;                       // 跳过开头那个标签本身
    const m = META_NEXT.exec(t);
    if (!m || m.index > 60) break;
    meta.push(t.slice(0, m.index));
    t = t.slice(m.index);
  }
  return { meta: meta, rest: t };
}

/* ---------------- 表格列数推断（2026-09-30 用户：「这个全是垂直的文本，根本看不懂是什么」） ----------------
   源文件里表格是「一行一格」，但**表头常常折行**：`基础`/`身高` 两行才是一格。
   例（玩家手册「随机身高体重」）：1 条小标题 + **9 行表头碎片**（对应 5 列）+ 12 行 × 5 格数据。
   只按表头词找列 ⇒ 找不到（`基础身高` 不是表头词）⇒ 整张表降级成 70 项垂直列表（就是用户看到的那坨）。
   这里的做法：**从数据行反推周期**（「非数值行 + 后面跟 ≥2 个数值行」这种行首的间距众数 = 列数），
   表头碎片再**从右往左**分配（首列名最短、其余列常折行 ⇒ 右边多分一个）。 */
const isValLine = l => /[\d０-９]/.test(l) || /^[—–\-]$/.test(l) || /^x\s/i.test(l) || /^×/.test(l);
/** 返回 { period, start }：列数（相邻行首间距的众数）与第一行数据的下标 */
function inferPeriod(run) {
  const starts = [];
  for (let i = 0; i < run.length; i++) {
    if (isValLine(run[i])) continue;
    let j = i + 1, c = 0;
    while (j < run.length && isValLine(run[j])) { c++; j++; }
    if (c >= 2) starts.push(i);
  }
  const gaps = {};
  for (let k = 1; k < starts.length; k++) { const g = starts[k] - starts[k - 1]; if (g >= 2 && g <= 9) gaps[g] = (gaps[g] || 0) + 1; }
  let best = 0, bestN = 0;
  Object.keys(gaps).forEach(g => { if (gaps[g] > bestN) { best = +g; bestN = gaps[g]; } });
  return { period: bestN >= 2 ? best : 0, start: starts.length ? starts[0] : -1 };
}
/** 表头碎片 → cols 个格：多出来的从**右边**开始一格多分一个（源文件里首列名最短） */
function distributeHeader(frags, cols) {
  const out = [];
  if (cols <= 0) return out;
  if (frags.length <= cols) { for (let i = 0; i < cols; i++) out.push(frags[i] || ''); return out; }
  const extra = frags.length - cols;
  let idx = 0;
  for (let c = 0; c < cols; c++) {
    const take = 1 + (c >= cols - extra ? 1 : 0);
    out.push(frags.slice(idx, idx + take).join(''));
    idx += take;
  }
  return out;
}

function walk(dir, base) {
  const out = [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base));
    else if (e.name.endsWith('.txt') && !e.name.endsWith('.meta')) out.push(p);
  });
  return out;
}
const cpSort = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** 一个 txt → 块数组（docTitle 用于「首行就是第一个法术」的那类文档补标题） */
function parseBlocks(lines, docTitle) {
  const blocks = [];
  const peekLong = i => {
    for (let j = i - 1; j >= 0; j--) { const L = lines[j].trim(); if (L) return isLong(L); }
    return true;
  };
  const nextLong = i => {
    for (let j = i + 1; j < lines.length; j++) { const L = lines[j].trim(); if (L) return isLong(L); }
    return true;
  };
  /* 标题的拉丁名常折到下一行（「奥术传承Arcane」+「Traditions」、「建议特征Suggested」+「Characteristics」）——
     原来的 isCJKLatino 只看当前行 ⇒ 标题被拆开、拉丁碎片还会粘到下一段正文开头（实测 459 处纯拉丁短行）。 */
  const latinTail = i => {
    const n = (lines[i + 1] || '').trim();
    return (n && n.length <= 20 && /^[A-Za-z][A-Za-z'’ .\-]*$/.test(n)) ? n : '';
  };
  /* 段落：开头若粘着元数据（源文件吞了换行）先切出来当 meta 行，其余照旧 p；
     `pendingTail` = 上一条目里剥出来的描述碎片，与紧跟的正文是**同一句话的两半** ⇒ 拼回去。 */
  let pendingTail = '';
  const takeTail = () => { const t = pendingTail; pendingTail = ''; return t; };
  const pushP = text => {
    if (!text && !pendingTail) return;
    const sp = splitMetaHead(takeTail() + (text || ''));
    if (sp.meta.length) blocks.push({ t: 'list', items: sp.meta, meta: true });
    if (sp.rest) blocks.push({ t: 'p', text: sp.rest });
  };
  let buf = '';
  const flushP = () => { if (buf) { pushP(buf); buf = ''; } };
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i].trim();
    if (!L) { flushP(); continue; }
    if (i === 0) {
      /* 首行就是法术条目名（法术详述那 10 篇）⇒ h1 用**文档标题**，这一行留给下面的条目切分。
         原来直接把首行当 h1 ⇒ 只有第一个法术又粗又大（用户 2026-10-11 报的就是这个）。 */
      if (ENTRY_NAME.test(L)) { blocks.push({ t: 'h1', text: docTitle || L }); }
      else {
        const lt0 = latinTail(i);
        blocks.push({ t: 'h1', text: lt0 ? (L + ' ' + lt0) : L });
        if (lt0) i++;
        continue;
      }
    }
    if (isH2(L)) { flushP(); blocks.push({ t: 'h2', text: L }); continue; }
    if (isLi(L) && L.length <= 40) { flushP(); blocks.push({ t: 'li', text: L.slice(1) }); continue; }
    const lt3 = latinTail(i);
    if (isCJKLatin(L) && peekLong(i) && nextLong(i + (lt3 ? 1 : 0))) {
      flushP();
      blocks.push({ t: 'h3', text: lt3 ? (L + ' ' + lt3) : L });
      if (lt3) i++;
      continue;
    }
    if (isShortLine(L)) {
      // 连续短行 → 表格（有表头词）或紧凑列表
      const run = [L];
      let j = i + 1;
      while (j < lines.length) {
        const N = lines[j].trim();
        if (!N || !isShortLine(N) || isH2(N)) break;
        run.push(N); j++;
      }
      if (run.length >= 2) {
        const segs = splitEntries(run);
        if (segs) {
          flushP();
          segs.forEach(sg => {
            if (pendingTail) blocks.push({ t: 'p', text: takeTail() });   // 上一段的碎片没等到正文 ⇒ 自己成段
            if (sg.name) blocks.push({ t: 'h3', text: sg.name, entry: true });
            if (sg.meta.length) blocks.push({ t: 'list', items: sg.meta, meta: true });
            if (sg.tail.length) pendingTail += sg.tail.join('');
          });
          i = j - 1;
          continue;
        }
        flushP();
        /* 表头起点可能在串中间：源文件里表格前面常有一行表名（「武器表Weapons」），
           2026-09-30 修 —— 原来从 run[0] 起判表头 ⇒ 有表名的表整张降级成 700 项列表。 */
        /* 取**最长的**表头组（不是第一个）：源文件里表题行常以表头词开头（「护甲表Armor」），
           取第一个会把表题算进表头 ⇒ 列数少一格、整表串行 */
        const coreHit = (s, k) => { for (let x = s; x < s + k; x++) { const w = headerWordOf(run[x]); if (w && CORE_HEADER.has(w)) return true; } return false; };
        let p = -1, best = 0;
        for (let s = 0; s < run.length; s++) {
          if (!isHeaderRow(run[s])) continue;
          let k = 0;
          while (s + k < run.length && k < 8 && isHeaderRow(run[s + k])) k++;
          if (k >= 2 && k > best && run.length - (s + k) >= 2 && coreHit(s, k)) { p = s; best = k; }
        }
        /* 没有核心表头组时，再试一次「按数据周期推断列数」——能救回一大批被折行表头毁掉的表 */
        const inf = inferPeriod(run);
        if (p < 0 || (inf.period >= 2 && inf.period !== (p >= 0 ? (function () { let k = 0; while (p + k < run.length && k < 8 && isHeaderRow(run[p + k])) k++; return k; })() : 0))) {
          if (inf.period >= 2 && inf.start >= 0) {
            flushP();
            const pre = run.slice(0, inf.start);
            if (pre.length && isCJKLatin(pre[0])) blocks.push({ t: 'h3', text: pre.shift() });
            const head = distributeHeader(pre, inf.period);
            const rows = [];
            let cells = [];
            for (let x = inf.start; x < run.length; x++) {
              cells.push(run[x]);
              if (cells.length === inf.period) { rows.push({ cells: cells }); cells = []; }
            }
            if (cells.length) rows.push({ cells: cells });
            /* 同一道可信度闸门（见下方表头分支）：列少 + 内容几乎全是数字/破折号 ⇒ 源文件是「列序」的
               （职业等级表就是），硬凑成表格只比列表更难看 ⇒ 退回列表。 */
            const allC = rows.reduce((a, r) => a.concat(r.cells || []), []);
            const atom = allC.filter(c => /^[\d\s+＋—\-–/／d%．.·]*$/.test(c)).length;
            if (inf.period <= 3 && allC.length > 40 && atom * 2 > allC.length) {
              blocks.push({ t: 'list', items: run.slice() });
              i = j - 1;
              continue;
            }
            blocks.push({ t: 'table', head: head, cols: inf.period, rows: rows });
            i = j - 1;
            continue;
          }
          blocks.push({ t: 'list', items: run.slice() });
          i = j - 1;
          continue;
        }
        const pre = run.slice(0, p);
        if (pre.length === 1 && isCJKLatin(pre[0])) blocks.push({ t: 'h3', text: pre[0] });
        else if (pre.length) blocks.push({ t: 'list', items: pre });
        let idx = p;
        while (idx < run.length) {
          let k = 0;
          while (idx + k < run.length && k < 7 && isHeaderRow(run[idx + k])) k++;
          if (k < 2) break;                       // 表头组结束 = 整张表结束
          if (k > 8) break;                      // 列数过于离谱（职业等级表这类表头被打散的）⇒ 退回列表
          const head = run.slice(idx, idx + k);
          const cols = k;
          idx += k;
          const rows = [];
          let cells = [];
          while (idx < run.length) {
            let k2 = 0;
            while (idx + k2 < run.length && k2 < 7 && isHeaderRow(run[idx + k2])) k2++;
            if (k2 >= 2 && coreHit(idx, k2)) break;   // 又出现**核心表头组** ⇒ 另起一张表
            const c = run[idx];
            if (isCaption(c)) { if (cells.length) { rows.push({ cells }); cells = []; } rows.push({ caption: c }); idx++; continue; }
            cells.push(c);
            if (cells.length === cols) { rows.push({ cells }); cells = []; }
            idx++;
          }
          if (cells.length) rows.push({ cells });
          /* 可信度闸门（2026-09-30）：列数 ≤2 且内容几乎全是数字/破折号 ⇒ 这是源文件里被打散成
             「一列一行」的表（职业等级表就是），硬凑成表格只比列表更难看 ⇒ 退回紧凑列表。 */
          const allCells = rows.reduce((a, r) => a.concat(r.cells || []), []);
          const atomish = allCells.filter(c => /^[\d\s+＋—\-–/／d%．.·]*$/.test(c)).length;
          if (cols <= 2 && allCells.length > 40 && atomish * 2 > allCells.length) {
            blocks.push({ t: 'list', items: run.slice(p) });
            i = j - 1;
            continue;
          }
          blocks.push({ t: 'table', head, cols, rows });
        }
        if (idx < run.length) blocks.push({ t: 'list', items: run.slice(idx) });
        i = j - 1;
        continue;
      }
    }
    /* 2026-10-11 用户（「不光是法术 都检查一下」）：源 txt 是**一行一段**——实测「简介」那 11 行对话
       原来被拼成**一个 1511 字的整块**（全是长行 ⇒ 一路进 buf），全书都是这种「一坨」。
       真正的折行（源里极少见，如「你祈求“乌黯之饥渴Dark」+「Hunger”，…」）特征是**上一行没有句末标点**。
       规则：buf 已以句末标点结尾 ⇒ 先收段，再开新段。 */
    if (buf && PARA_END.test(buf)) flushP();
    buf = buf ? (buf + L) : L;
  }
  flushP();
  if (pendingTail) blocks.push({ t: 'p', text: takeTail() });
  return blocks;
}

/* ================= 遍历 ================= */
const files = walk(ROOT, ROOT);
const docs = [];
const stats = { files: files.length, lines: 0, blocks: {}, tables: 0, lists: 0 };
files.forEach(f => {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const id = rel.replace(/\.txt$/i, '');
  const raw = fs.readFileSync(f, 'utf8').replace(/\r/g, '');
  const lines = raw.split('\n');
  stats.lines += lines.length;
  const _parts = id.split('/');
  const _fileTitle = _parts[_parts.length - 1];
  const _first = (lines[0] || '').trim();
  const _title = (_first && _first.length <= 40 && _first.indexOf(_fileTitle) === 0) ? _first : _fileTitle;
  const blocks = parseBlocks(lines, _title);
  blocks.forEach(b => { stats.blocks[b.t] = (stats.blocks[b.t] || 0) + 1; if (b.t === 'table') stats.tables++; if (b.t === 'list') stats.lists++; });
  /* 标题与 parseBlocks 用**同一份**（首行是法术名的文档：title=文件名，h1 也是它） */
  const parts = _parts;
  docs.push({ id, title: _title, group: parts.length > 1 ? parts[0] : '', sub: parts.length > 2 ? parts.slice(1, parts.length - 1).join(' / ') : '', blocks });
});

/* 2026-10-11（用户「不光是法术 都检查一下」）：**父章节标题冒充本篇标题**——实测 30 篇，
   法师八学派的首行全是「奥术传承Arcane」、牧师五领域全是「神圣领域Divine Domain」……
   判据 = **多篇共用同一个首行**（比中文前缀，连「武术范型Martial」/「武术范型Martial Archetypes」
   这种拉丁尾巴不同的变体也算同一父章节）⇒ 该篇 h1 改用自己的篇名（文件名），原首行降为 h2 保留上下文。
   （章节文档如「第4章：个性与背景…」中文前缀只有「第」⇒ 不参与，行为不变。） */
const headKey = t => (String(t).match(/^[\u4e00-\u9fff]{2,}/) || [''])[0];
(function fixParentTitles() {
  const byKey = {};
  docs.forEach(d => {
    const b0 = d.blocks[0];
    if (!b0 || b0.t !== 'h1') return;
    const k = headKey(b0.text);
    if (k) (byKey[k] = byKey[k] || []).push(d);
  });
  /* 「第N章：…」「附录X：…」也是**书的**标题而不是这一篇的（创建角色 / 状态 / 诸神与位面…）——
     一并降为 h2，让每篇的 h1 都是它自己的名字（与上面 30 篇子职业统一）。 */
  const isChapterHead = t => /^第\s*\d+\s*章|^附录/.test(String(t));
  Object.keys(byKey).forEach(k => {
    const g = byKey[k];
    if (g.length < 2) return;
    g.forEach(d => { if (isChapterHead(d.blocks[0].text)) byKey[k] = g; });
  });
  docs.forEach(d => {
    const b0 = d.blocks[0];
    if (!b0 || b0.t !== 'h1') return;
    if (b0.text === d.title) return;                   // 首行本来就是篇名 ⇒ 不动
    const k = headKey(b0.text);
    const shared = k && byKey[k] && byKey[k].length >= 2;
    if (!shared && !isChapterHead(b0.text)) return;
    d.blocks.splice(0, 1, { t: 'h1', text: d.title }, { t: 'h2', text: b0.text });
    stats.blocks.h2 = (stats.blocks.h2 || 0) + 1;      // h1 数不变，h2 +1
  });
})();

/* ================= 目录树 ================= */
function buildTree() {
  const root = { name: '', docs: [], children: [] };
  docs.forEach(d => {
    let node = root;
    const segs = d.id.split('/').slice(0, -1);   // 去掉文件名
    segs.forEach(s => {
      let c = node.children.find(x => x.name === s);
      if (!c) { c = { name: s, docs: [], children: [] }; node.children.push(c); }
      node = c;
    });
    node.docs.push({ id: d.id, title: d.title });
  });
  const orderIdx = n => { const i = TOP_ORDER.indexOf(n); return i < 0 ? 999 + n.charCodeAt(0) / 1000 : i; };
  const sortNode = n => {
    n.docs.sort((a, b) => cpSort(a.id, b.id));
    n.children.sort((a, b) => orderIdx(a.name) - orderIdx(b.name) || cpSort(a.name, b.name));
    n.children.forEach(sortNode);
  };
  sortNode(root);
  /* 2026-09-30 修（用户第 2 条：「玩家手册默认应该从种族-人类开始」）：
     原来 `payload.tree = root.children` ⇒ **根目录那 4 篇**（简介/创建角色/状态/诸神与位面）
     **压根不在目录树里**，而且默认篇目落到了文件系统顺序的第一篇（个性与背景）。
     现在按 TOP_ORDER 把「根文档」与「目录」**混排成一条书序列表**（11 条），默认篇目由面板取 种族/人类。 */
  const nodes = [];
  const used = {};
  TOP_ORDER.forEach(name => {
    const dir = root.children.find(c => c.name === name);
    if (dir) { nodes.push(dir); return; }
    const d = root.docs.find(x => x.id === name || x.id.split('/')[0] === name);
    if (d) { nodes.push({ name: name, docs: [d], children: [] }); used[d.id] = 1; }
  });
  root.docs.forEach(d => { if (!used[d.id]) nodes.push({ name: d.title, docs: [d], children: [] }); });
  root.children.forEach(c => { if (nodes.indexOf(c) < 0) nodes.push(c); });
  return nodes;
}
const tree = buildTree();

const payload = {
  source: 'dnd参考文件/5E 不全书_txt/玩家手册',
  generatedAt: new Date().toISOString().slice(0, 10),
  stats: Object.assign({ docs: docs.length }, stats),
  tree: tree,
  docs: docs
};

const json = JSON.stringify(payload)
  .replace(/</g, '\\u003c')
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029');

const head = '/* ============================================================\n' +
  '   phb.js · 玩家手册全文（生成物，勿手改！改数据源后重跑：node js/tools/gen-phb.js）\n' +
  '   数据源：' + payload.source + '\n' +
  '   共 ' + docs.length + ' 篇 / ' + stats.lines + ' 行 / 表 ' + stats.tables + ' 个 / 行列表 ' + stats.lists + ' 个\n' +
  '   块模型：h1 h2 h3 p li list table（详见 js/tools/gen-phb.js 头注释）\n' +
  '   ⚠ 文本里的 < 已转义为 \\u003c（防 script 闭合标签注入）\n' +
  '   ============================================================ */\n';
const body = 'var OD = window.OD || {};\nOD.PHB = ' + json + ';\n';
fs.writeFileSync(OUT, head + body);

if (/<\/script/i.test(head + body)) { console.error('❌ 产物含 script 闭合标签，已中止'); process.exit(1); }
console.log('✅ 已生成 ' + OUT);
console.log('   篇数 ' + docs.length + ' / 行数 ' + stats.lines + ' / 体积 ' + Math.round((head + body).length / 1024) + ' KB');
console.log('   块统计 ' + JSON.stringify(stats.blocks));
console.log('   一级目录 ' + tree.map(c => c.name + '(' + (c.docs.length + c.children.reduce((a, x) => a + x.docs.length + x.children.reduce((b, y) => b + y.docs.length, 0), 0)) + ')').join(' '));