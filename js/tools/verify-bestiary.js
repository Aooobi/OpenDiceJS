/* ============================================================
   verify-bestiary.js · 图鉴对账（2026-10-10 能力层计划片 3）
   ------------------------------------------------------------------
   回答一个问题：**图鉴里写的，产物里到底有没有？**（用户口径："每只怪都对"）
   做法（**故意不复用生成器的解析器**——复用了就查不出解析器自己的 bug）：
     ① 用最朴素的文本判据扫**原文块**（状态免疫行 / 魔法抗性Magic Resistance / 传奇抗性 / 传奇动作段 /
        施法块 / 多重攻击 / 伤害抗性·免疫·易伤 / 感官 / 语言 / 动作段的具名条目数）；
     ② 逐项去**产物**（OD.MONSTERS 的条目）里找对应数据；
     ③ 原文有、产物没有 ⇒ 记缺项并打印（缺项高亮），末尾汇总。
   跑法：
     node js/tools/verify-bestiary.js                # 默认抽 10 只（覆盖施法/传奇/免疫/变形/龙…）
     node js/tools/verify-bestiary.js 巫妖 眼魔       # 指定名字或 id（可多只）
     node js/tools/verify-bestiary.js --all           # 全库对账（只打印统计与缺项）
   退出码：缺项 > 0 ⇒ 1（可以当守卫用）。
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const PROJECT = path.resolve(__dirname, '..', '..');
global.window = global;
global.OD = {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
require(path.join(PROJECT, 'js', 'combat-core.js'));
require(path.join(PROJECT, 'js', 'data.js'));
require(path.join(PROJECT, 'js', 'spells.js'));
require(path.join(PROJECT, 'js', 'scrolls.js'));
require(path.join(PROJECT, 'js', 'actions.js'));
require(path.join(PROJECT, 'js', 'abilities.js'));
require(path.join(PROJECT, 'js', 'monsters.js'));
const OD = global.OD;

const ROOT = path.join(PROJECT, 'dnd参考文件', '5E 不全书_txt', '怪物图鉴');
const DEFAULTS = ['巫妖', '眼魔', '夺心魔', '大法师', '青年红龙', '史拉绿蟾', '女妖', '木乃伊领主', '死亡骑士', '燃焰之颅'];

/* ---------------- 原文：按生成器同款规则切块 ----------------
   ⚠ 2026-10-12（片 B1）：条目行/块边界正则**必须与生成器同口径**，否则原文多出来的怪会被
     当成"产物里没有"（假缺项），而真正漏掉的怪反而看不见：
       · 条目：`MON_RE`（1 个汉字名 / 英文带连字符或撇号 / 中文名带间隔点 · ･ ・） + 下一行是类型行；
       · 块边界：同一条 `MON_RE`（两处各写一份、宽严不同，就是"狒狒吞掉獾"的根因）。 */
const MON_RE = /^([\u4e00-\u9fff·･・、]{1,12})([A-Za-z][A-Za-z0-9'’\-. ]{0,50})$/;
const MON_TYPE_RE = /(微型|小型|中型|大型|巨型)(野兽|不死生物|类人生物|元素|天界|巨人|异怪|怪兽|构装生物|植物|泥怪|精类|邪魔|龙类)/;
const kebab = en => en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const normKey = en => en.toLowerCase().replace(/[^a-z0-9]/g, '');
/** 源文件清单（**与生成器同一套排除规则**：简介/资料/怪物清单/模板生物不进库） */
function sourceFiles() {
  const files = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.txt$/.test(e.name) && !/(简介|资料|怪物清单|模板生物)/.test(e.name)) files.push(p); } })(ROOT);
  return files;
}
function blocks() {
  const files = sourceFiles();
  const out = {};
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').replace(/\r/g, '').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(MON_RE);
      const next = lines[i + 1] || '';
      if (!(m && MON_TYPE_RE.test(next))) continue;
      let j = i + 1;
      while (j < lines.length) {
        const isNext = j > i + 3 && MON_RE.test(lines[j]) && MON_TYPE_RE.test(lines[j + 1] || '');
        if (isNext) break;
        j++;
      }
      const block = lines.slice(i, j);
      if (/挑战等级[:：]?\s*[\d/]+/.test(block.join('\n'))) out[m[1]] = { en: m[2].trim(), text: block.join('\n'), lines: block, file: path.relative(ROOT, f), line: i + 1 };
      i = j - 1;
    }
  }
  return out;
}
const SRC = blocks();
const byName = {};
OD.MONSTERS.forEach(m => { byName[m.name] = m; if (m.en) byName[m.en] = m; byName[m.id] = m; });

/* ---------------- 覆盖对账（**源 → 产物**，2026-10-12 片 B1 新增） ----------------
   上面那份对账回答的是「**产物里的这只怪**，原文有的字段齐不齐」——它**看不见**
   "原文里有一整只怪，产物里根本没有"：实测 30 只（狼 / 半食人魔 / 寇涛鱼人三兄弟 / 蛇人三兄弟 /
   猿象鹰蟹鹿獾猫雕 / 剑齿虎 / 妖精龙 / 鬼火 / 三元冢五元冢 / 半红龙老兵 / 斯里克林螳螂人 …）
   因为入口正则要求「≥2 个汉字 + 纯字母英文」而**静默消失了很久**（用户搜"狼"搜不到的那种）。
   本段用**与生成器同一条正则、同一套去重键**枚举源条目 ⇒ 缺一条就 exit 1。 */
function coverage() {
  const have = new Set(OD.MONSTERS.map(m => m.id));
  const seen = new Set(), missing = [], dups = [], skipped = [];
  let cand = 0;
  for (const f of sourceFiles()) {
    const lines = fs.readFileSync(f, 'utf8').replace(/\r/g, '').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(MON_RE);
      if (!(m && MON_TYPE_RE.test(lines[i + 1] || ''))) continue;
      cand++;
      let j = i + 1;
      while (j < lines.length) {
        const isNext = j > i + 3 && MON_RE.test(lines[j]) && MON_TYPE_RE.test(lines[j + 1] || '');
        if (isNext) break;
        j++;
      }
      const block = lines.slice(i, j).join('\n');
      const ln = i + 1;
      i = j - 1;
      /* 生成器还要能读到属性块（挑战等级/护甲等级/生命值/六属性）才收 —— 不完整块**单独记账**，
         免得把「块不完整」混进「入口正则漏抽」（两种病的修法完全不同）。 */
      /* ⚠ 这里的"完整"判据必须与生成器**同口径**（含 2026-10-12 新加的两条兜底）：
         ① AC/HP 允许英文缩写（魔冢两兄弟）；② 挑战等级允许被硬折行切断（妖精龙）。
         不同口径的后果：产物里明明有（414 条），本工具却报"块不完整跳过"——守卫自己说谎。 */
      const flat = block.replace(/\n/g, '');
      const full = (/挑战等级[:：]?\s*[\d/]+/.test(block) || /挑战等级[:：]?[^\d]{0,24}?[\d/]+\s*[（(]/.test(flat)) &&
        (/护甲等级：\d+/.test(block) || /(?:^|\n)AC\s*\d+/.test(block)) &&
        (/生命值：\d+/.test(block) || /(?:^|\n)HP\s*\d+/.test(block)) &&
        /力量\d+.*?敏捷\d+.*?体质\d+.*?\n智力\d+.*?感知\d+.*?魅力\d+/s.test(block);
      const key = normKey(m[2]);
      if (seen.has(key)) { dups.push(m[1] + '/' + m[2].trim() + '（' + path.relative(ROOT, f) + ' 行' + ln + '）'); continue; }
      seen.add(key);
      if (!full) { skipped.push(m[1] + '/' + m[2].trim() + '（' + path.relative(ROOT, f) + '）'); continue; }
      const id = kebab(m[2]);
      if (!have.has(id)) missing.push(m[1] + '（' + m[2].trim() + ' ⇒ ' + id + '，' + path.relative(ROOT, f) + ' 行' + ln + '）');
    }
  }
  return { cand, total: seen.size, missing, dups, skipped };
}

/* ---------------- 对账：原文判据 vs 产物 ---------------- */
function check(name, mon, verbose) {
  const src = SRC[name];
  const miss = [];
  const out = [];
  if (!src) { miss.push('原文里找不到这只怪的块'); return { miss: miss, lines: out }; }
  if (!mon) { miss.push('产物（OD.MONSTERS）里没有这只怪'); return { miss: miss, lines: out }; }
  /* 判据文本 = **这只怪自己的机制段**（拼行后）。两条实测过的规则，必须都遵守，否则全是不合格的假缺项：
     ① **要拼行**：图鉴按宽度硬折行（`天生施法Innate` + `Spellcasting。…`、`传奇抗性Legendary` +
        `Resistance（3/日）。…`）——不拼行判据永远命中不了（实测 7 条施法块全是这么来的假缺项）。
     ② **要在块内小节标题 / 变体段处截断**：图鉴的"块"会一路吞到下一个**真 stat block**为止，
        中间夹着别的东西（奇美拉块里带着「变体：蛛化精灵施法」的整段施法）——不截断就会拿别人的施法
        来要求这只怪（实测 6 条假缺项）。 */
  const T = (function () {
    const L = src.lines;
    const k0 = L.findIndex(x => /^挑战等级[:：]?\s*[\d/]/.test(x));
    if (k0 < 0) return src.text;
    const joined = [];
    for (let k = k0 + 1; k < L.length; k++) {
      const t = L[k].trim();
      if (!t) continue;
      if (/^[A-Za-z(]/.test(t) && joined.length) { joined[joined.length - 1] += ' ' + t; continue; }
      if (/^(巢穴动作|区域效应|变体[:：])/.test(t)) break;                                   // 别人的内容
      if (/^[\u4e00-\u9fff·]{2,10}[A-Za-z][A-Za-z0-9'’\-. ]{0,40}$/.test(t)) break;          // 块内小节标题
      joined.push(t);
    }
    return joined.join('\n');
  })();
  /* 产物里那份**是不是本生成器产的**：data.js 还手写着一批**图鉴里没有对应版本**的自造怪
     （地精弓箭手/地精施法者/施法职业敌怪/魔宠…），它们按 id 抢先入库 ⇒ 图鉴解析出来的那份被丢掉。
     ⚠ 2026-10-12 片 A：图鉴里**有**对应版本的内置怪（地精/狼/骷髅/巨鼠/兽人/半食人魔）已经改吃图鉴版
     （手写那份删了）—— 所以下面这条提示现在只覆盖"确实是我们自造的内容"，不再是"15 只待合并"。 */
  const fromGen = /5E 不全书怪物图鉴提取/.test(mon.desc || '');
  if (!fromGen) {
    out.push('  ⚠ 产物用的是 data.js 手写那份（本项目自造内容，图鉴源里没有对应版本）⇒ 只做提示，不计缺项');
    return { miss: miss, lines: out, builtin: true };
  }
  const hasAbility = re => (mon.abilities || []).some(x => re.test(x.ref || ''));
  const item = (label, cond, detail) => { out.push((cond ? '  ✓ ' : '  ✗ ') + label + (detail ? ' · ' + detail : '')); if (!cond) miss.push(label); };

  item('状态免疫 → immuneTags', !/(?:^|\n)状态免疫[:：]/.test(T) || (mon.immuneTags || []).length > 0,
    (T.match(/(?:^|\n)状态免疫[:：]\s*([^\n]+)/) || [, ''])[1] + ' ⇒ ' + JSON.stringify(mon.immuneTags || []));
  item('魔法抗性 → ab-magic-resistance', !/魔法抗性Magic\s*Resistance/.test(T) || hasAbility(/magic-resistance/));
  item('传奇抗性 → ab-legendary-resistance', !/传奇抗性Legendary\s*Resistance/.test(T) || hasAbility(/legendary-resistance/), '次数 ' + (mon.legendaryResistance || 0));
  item('传奇动作段 → legendaryActions', !/(?:^|\n)传奇动作$/.test(T) || (mon.legendaryActions || 0) > 0,
    '池 ' + (mon.legendaryActions || 0) + ' · 清单 ' + ((mon.legendaryActionList || []).length));
  item('施法块 → spellPlan / extraSkills', !/(施法|天生施法)(Spellcasting|Innate)/.test(T) || !!mon.spellPlan || (mon.extraSkills || []).length > 0,
    '技能 ' + ((mon.extraSkills || []).length) + ' 条');
  item('多重攻击 → multiAttack/ab-multiattack', !/多重攻击Multiattack/.test(T) || !!mon.multiAttack || hasAbility(/multiattack/), '段数 ' + (mon.multiAttack || 0));
  item('伤害抗性 → resistances', !/(?:^|\n)伤害抗性[:：]/.test(T) || (mon.resistances || []).length > 0, JSON.stringify(mon.resistances || []));
  item('伤害免疫 → immunities', !/(?:^|\n)伤害免疫[:：]/.test(T) || (mon.immunities || []).length > 0, JSON.stringify(mon.immunities || []));
  item('伤害易伤 → vulnerabilities', !/(?:^|\n)伤害易伤[:：]/.test(T) || (mon.vulnerabilities || []).length > 0, JSON.stringify(mon.vulnerabilities || []));
  item('感官 → senses', !/(?:^|\n)感官[:：]/.test(T) || !!mon.senses);
  item('语言 → languages', !/(?:^|\n)语言[:：]/.test(T) || !!mon.languages);
  item('豁免 → saves', !/(?:^|\n)豁免[:：]/.test(T) || (mon.saves || []).length > 0, JSON.stringify(mon.saves || []));
  /* 动作段：原文那一节里「中文名English。…」形状的条目数 vs 产物 actions 数（宽松：产物只多不少即算过） */
  const actSection = (function () {
    const L = src.lines;
    const i = L.findIndex(x => /^动作$/.test(x.trim()));
    if (i < 0) return null;
    let j = i + 1;
    for (; j < L.length; j++) {
      const t = L[j].trim();
      if (/^(传奇动作|反应|附赠动作|巢穴动作|区域效应|变体)/.test(t)) break;
      if (/^[\u4e00-\u9fff·]{2,10}[A-Za-z][A-Za-z0-9'’\-. ]{0,40}$/.test(t)) break;   // 块内小节标题
    }
    /* ⚠ 必须**按行首**数：写在整段文本上会把句子中间的"…（逃脱DC 12）。"也算成一条
       （鳄鱼的擒抱条款就这么被误算成第 2 条动作）。 */
    /* 多重攻击**不算动作**：产物把它落成能力（ab-multiattack）+ multiAttack 段数，不进 actions[]。 */
    return L.slice(i + 1, j).filter(x => /^[\u4e00-\u9fff·、]{2,14}[A-Za-z][A-Za-z0-9'’\-. ]{0,40}?（[^）]{0,24}）?。/.test(x.trim()))
      .filter(x => !/^多重攻击/.test(x.trim())).length;
  })();
  if (actSection != null) item('动作段条目数 ≤ 产物 actions', (mon.actions || []).length >= actSection,
    '原文 ' + actSection + ' 条 → 产物 ' + (mon.actions || []).length + ' 条');
  if (verbose) {
    out.push('  —— 原文动作段 ——');
    (mon.actions || []).forEach(a => out.push('    [' + (a.kind || '?') + '] ' + (a.ref || a.name) + ' ' + JSON.stringify(
      Object.keys(a).filter(k => k !== 'ref' && k !== 'note').reduce((o, k) => { o[k] = a[k]; return o; }, {}))));
    out.push('  —— 产物能力 ——');
    (mon.abilities || []).forEach(x => out.push('    ' + x.ref + (x.uses ? ' ×' + x.uses : '') + (x.count ? ' count=' + x.count : '')));
    out.push('  —— 原文块（' + src.file + ' 行' + src.line + '）——');
    src.lines.slice(0, 60).forEach(L => out.push('    ' + L));
  }
  return { miss: miss, lines: out };
}

const args = process.argv.slice(2);
const all = args.indexOf('--all') >= 0;
const names = args.filter(a => a.indexOf('--') !== 0);
const list = all ? Object.keys(SRC).filter(n => byName[n]) : (names.length ? names : DEFAULTS);
let totalMiss = 0, checked = 0, noSrc = [];
console.log('=== 图鉴对账（原文 → 产物）===');
list.forEach(n => {
  const mon = byName[n] || (SRC[n] && byName[SRC[n].en]);
  const r = check(n, mon, !all && list.length <= 6);
  checked++;
  if (!SRC[n]) noSrc.push(n);
  if (all) { if (r.miss.length) { totalMiss += r.miss.length; console.log('✗ ' + n + '：' + r.miss.join('；')); } return; }
  console.log('');
  console.log('【' + n + '】' + (mon ? ' id=' + mon.id + ' CR' + mon.cr + ' HP' + mon.hp : '') + (SRC[n] ? '  ← ' + SRC[n].file + ' 行' + SRC[n].line : ''));
  r.lines.forEach(L => console.log(L));
  if (r.miss.length) { totalMiss += r.miss.length; console.log('  ⇒ 缺项 ' + r.miss.length + '：' + r.miss.join('；')); }
});
console.log('');
console.log('对账 ' + checked + ' 只｜缺项合计 ' + totalMiss + (noSrc.length ? '｜原文里没找到：' + noSrc.join('、') : ''));
if (!totalMiss) console.log('✅ 原文写了的，产物里都有');

/* ---- 覆盖对账（源 → 产物）---- */
const cov = coverage();
const covMiss = cov.missing.length;
console.log('');
console.log('覆盖：源候选 ' + cov.cand + ' 条 → 唯一怪 ' + cov.total + ' 只｜**产物里没有 ' + covMiss + ' 只**' +
  (cov.dups.length ? '｜英文名重复跳过 ' + cov.dups.length : '') +
  (cov.skipped.length ? '｜块不完整（生成器也不收）' + cov.skipped.length : ''));
cov.missing.forEach(x => console.log('  ✗ 源里有、产物里没有：' + x));
cov.skipped.forEach(x => console.log('  · 块不完整跳过：' + x));
if (cov.dups.length > 8) console.log('  · 英文名重复跳过 ' + cov.dups.length + ' 条（示例：' + cov.dups.slice(0, 3).join(' / ') + '）');
else cov.dups.forEach(x => console.log('  · 英文名重复跳过：' + x));
if (!covMiss) console.log('✅ 源里的每只怪，产物里都有（含 1 汉字名 / 连字符英文 / 带间隔点的中文名）');
process.exit((totalMiss || covMiss) ? 1 : 0);
