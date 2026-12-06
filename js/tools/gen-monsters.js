/* ============================================================
   gen-monsters.js · 从 5E 不全书怪物图鉴重新提取 → 生成 js/monsters.js
   运行：node js/tools/gen-monsters.js
   数据源：dnd参考文件/5E 不全书_txt/怪物图鉴/（CR 0-30 全分类）
   说明：monsters.js 为生成文件勿手改；id = 英文名 kebab，重复 id 跳过
   ============================================================ */
const fs = require('fs');
const path = require('path');
// 2026-09-15 路径修复：数据源唯一位置 = 项目内 dnd参考文件/（原为 UI原型 侧硬编码绝对路径）
const PROJECT = path.resolve(__dirname, '..', '..');
const DATA = path.join(PROJECT, 'dnd参考文件');
const ROOT = path.join(DATA, '5E 不全书_txt', '怪物图鉴');
const OUT = path.join(PROJECT, 'js', 'monsters.js');
const SIZE = { 微型: 'Tiny', 小型: 'Small', 中型: 'Medium', 大型: 'Large', 巨型: 'Huge' };
const TYPE_TAG = { 不死生物: '不死生物', 元素: '元素', 天界: '天界', 巨人: '巨人', 异怪: '异怪', 怪兽: '怪兽',
  构装生物: '构装生物', 植物: '植物', 泥怪: '泥怪', 类人生物: '类人生物', 精类: '精类', 邪魔: '邪魔', 龙类: '龙类', 野兽: '野兽' };

function walk(dir) {
  const out = [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.txt') && !e.name.endsWith('.meta')) out.push(p);
  });
  return out;
}
function kebab(en) {
  return en.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/* 2026-10-10 片 3：本生成器要读**运行时词表与战斗技能表**（OD.SKILLS 法术名→id、OD.normalizeDmgTypes/
   normalizeEffectTags、OD.hash32），并在跑完时把**生长后的**动作/能力库交给片 2 的 gen-actions.emit()
   一次写盘（单一写者）。引导方式与 gen-waterdeep.js 同款（零依赖、只桥 window/OD）。 */
global.window = global;
global.OD = {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
require(path.join(PROJECT, 'js', 'combat-core.js'));
require(path.join(PROJECT, 'js', 'data.js'));
require(path.join(PROJECT, 'js', 'spells.js'));
require(path.join(PROJECT, 'js', 'scrolls.js'));
const genActions = require(path.join(__dirname, 'gen-actions.js'));


/* CSV 官方覆盖层（2026-08-25 用户爬取 5eTools 全量）：按**英文名归一**匹配，**MM 标准源优先**
   （同名多版本取 MM——XMM 是 2024 新版不用），覆盖 CR/HP/AC/六属性/速度/体型。
   ⚠ 2026-10-12：解析 / 键归一 / CR 归一**搬到 `js/tools/monster-csv.js`（唯一一份）**——
     `verify-monster-stats.js` 要拿同一份口径跟产物对账，两边各写一份必然漂；
     而且 CR 那一列有坑：**Excel 把 `1/4` 存成了 `1月4日`**（不认出来就会把 CR 1/4 读成 1，
     实测让对新守卫一次报出 105 条假"CR 不一致"）。 */
const monsterCsv = require(path.join(__dirname, 'monster-csv.js'));
const CSV = monsterCsv.CSV;
const official = monsterCsv.loadOfficial();
const crFmt = monsterCsv.crFmt;

/* ==================================================================================
   机制段解析（2026-10-10 能力层计划片 3）—— 图鉴条目**除属性块以外**的内容全在这里
   ----------------------------------------------------------------------------------
   源格式（实测，见 scratch/_tmp-probe-block*.js 的探针输出）：
     巫妖Lich                                    ← 条目行
     中型不死生物，任意邪恶阵营                    ← 类型行
     护甲等级：17（天生护甲） … 挑战等级：21（33,000 XP）
     传奇抗性Legendary Resistance（3/日）。…      ← 特质段：`中文名English（次数）。描述`
     施法Spellcasting。…                          ← 施法块：随后若干 `N环（M法术位）：中文名English，…`
     动作                                        ← **分段标题**（整行）
     麻痹触击Paralyzing Touch。近战法术攻击：…
     传奇动作                                    ← 分段标题
     巫妖拥有3传奇动作，用来选择执行下列动作项。     ← 段前导（数量在这里）
     戏法Cantrip。… / 麻痹触击Paralyzing Touch（消耗2动作）。…
   三条实测出来的硬规则（不遵守就会串数据）：
     ① **硬折行要先拼回去**：`虚体移动Incorporeal` + `Movement。女妖能…` 是同一条特质；
        `6环（1法术位）：…globe of` + `invulnerability` 是同一个法术名。判据 = 行首是 ASCII 字母/左括号。
     ② **块内裸名字行 = 小节标题 ⇒ 机制段到此为止**：女妖块后面跟了「蠕行之爪Crawling Claw」的引言
        与 6 段特质（那个怪的真 stat block 在别处）——不截断就会把这 6 条挂到女妖头上。
     ③ **条目头必须"中文名 + ASCII 英文 +（可选括号）+ 。"**：英文段只许 ASCII，
        否则「它还拥有AC 17的护甲。」这类句子会被误判成条目（那条句子英文段后会跟中文）。
   ================================================================================== */
const SECTION_RE = /^(动作|传奇动作|反应|附赠动作|巢穴动作.*|区域效应.*|变体[:：].*)$/;
/* 2026-10-12：**1 个汉字**的动作名（兽人军官的「矛spear」）以前匹配不上 ⇒ 被并进上一条的正文。
   `{2,14}` → `{1,14}`；仍然要求「英文段 + 可选括号 + 。」，散文行不会命中。 */
const ENTRY_RE = /^([\u4e00-\u9fff·、]{1,14})([A-Za-z][A-Za-z0-9'’\-. ]{1,50}?)(（[^）]{1,24}）)?。(.*)$/s;
/* 块内「裸名字行 = 小节标题」：同样放宽到 1 个汉字，并允许间隔点 · ･ ・（卓尔･罗丝女祭司）。 */
const BARE_NAME_RE = /^[\u4e00-\u9fff·･・]{1,10}[A-Za-z][A-Za-z0-9'’\-. ]{0,40}$/;
/* 2026-10-12（片 B1）：**怪物条目行 / 块边界**唯一真源（同一条正则在两处用：找条目 + 判"下一个怪"）。
   原来写死 `[\u4e00-\u9fff]{2,10}` + `[A-Za-z][A-Za-z ]*`，三类真怪因此从来进不了产物（实测源 426 条 → 产物 401）：
     ① 1 个汉字的名字：狼/獾/猫/蟹/鹿/鹰/雕/猿/象；
     ② 英文带连字符或撇号：Half-Ogre / Will-o'-Wisp / Thri-kreen / Kuo-toa / Saber-Toothed Tiger / Faerie Dragon；
     ③ 中文名带间隔点：豺狼人·耶诺古毒牙 / 卓尔･罗丝女祭司 / 兽人·格乌什之眼。
   ⚠ 漏判的代价不止"少一只怪"——**块边界也用它**，漏判会把下一只怪的整段并进上一只（狒狒身上挂着獾的
     stat block 与「敏锐嗅觉」，就是这么来的：3 条假动作 + 错误数值）。 */
const MON_RE = /^([\u4e00-\u9fff·･・、]{1,12})([A-Za-z][A-Za-z0-9'’\-. ]{0,50})$/;
/** 条目行的**下一行**必须是类型行（体型+生物类型）—— 散文里的「中文+English」靠这一条挡掉 */
const MON_TYPE_RE = /(微型|小型|中型|大型|巨型)(野兽|不死生物|类人生物|元素|天界|巨人|异怪|怪兽|构装生物|植物|泥怪|精类|邪魔|龙类)/;
/** 匹配用文本归一：全角加号 / Unicode 减号（源里两种都真出现过：集群怪 `命中＋4`、獾 `1d4−1`）。
    **只改用于匹配的副本**，`note` 仍存原文。 */
const normTxt = s => String(s || '').replace(/＋/g, '+').replace(/[−–—－]/g, '-');
/* 2026-10-12（smoke-monsters 首跑捞出）：伤害类型的「点」在原文里**可以没有**，也可以**多类型并列**
   （「伤害：14（2d8+5）钝击伤害」「伤害：3（1d4+2）的钝击或挥砍伤害（由蠕行之爪自选）」）——
   原来硬要求「点」⇒ 这 19 条动作抽不到数值，退化成 kind:utility 的「只有说明文字」（引擎读不到）。
   放宽：`(?:点|的)?` + 允许 `或/、` 再跟一个类型（取第一个类型）。实测 538 → 557 条命中，零回归。 */
/* 2026-10-12（片 B1，smoke 首跑捞出）：伤害段的三类版式变体一次收干净 ——
   ① 分隔符 `[，,。]`（源里「单一目标**，**伤害：6（1d6+3）点…」用逗号，xorn/恐爪怪就是这么漏的）；
   ② 标签写成「**命中**：」（虎鲸/赭冻怪：「…。命中：21（5d6+4）点穿刺伤害」）；
   ③ `近身武器攻击`（泽地熊人孢子奴仆的错别字）+ 全角 `＋`（全部集群怪）+ Unicode `−`（獾 1d4−1）——走 normTxt 归一；
   ④ 骰子后面允许「外加 NdM」（兽人军官巨斧 1d12+4 外加 1d8）——附加段由 PLUS_RE 另收；
   ⑤ 「武器/法术」二字**可以没有**（人鱼矛：「近战或远程**攻击**：命中+2…」）——
      ⚠ 这一位**必须仍然占一个捕获组**（`((?:武器|法术)?)`）：删成非捕获组会让后面所有组号前移一位，
        症状是"命中/伤害骰集体错位"（实测：hit=NaN、dice 变成伤害类型、模板 def 串味）。
   分组与改动前**完全一致**（1 近战 · 2 武器 · 3 命中 · 4 中段 · 5 骰 · 6 加值 · 7 类型），下游解析一个字没动。 */
const ATK_RE = /(近战|近身|远程)((?:武器|法术)?)攻击[:：]\s*命中\s*\+\s*(\d+)[，,]([^。]*)[，,。]\s*(?:伤害|命中)[:：]?\s*(?:[^（(\d]{0,8})?\s*(?:\d+\s*)?[（(]\s*(\d+d\d+)([+-]\d+)?(?:\s*外加\s*\d+d\d+(?:[+-]\d+)?)?\s*[）)]\s*(?:点|的)?\s*([\u4e00-\u9fff]{2,4}?)(?:[或、][\u4e00-\u9fff]{2,4}?)?\s*伤害/;
/* **固定伤害**（原文没有骰子）：「伤害：1点穿刺伤害」——蝙蝠/老鼠/渡鸦/蜥蜴/猫头鹰/食人鱼/小妖精那批。
   以前整条抽不出来 ⇒ 引擎只能走通用近战攻击（还带兜底的 1d6，比真数值强 6 倍）。
   顺序上**排在「DC+伤害骰」之后**：毒蛇/蝎子/蜘蛛的「咬击 1 点 + DC 毒素伤害」必须仍判成豁免型（见 actionArgsOf）。 */
const FLAT_ATK_RE = /(近战|近身|远程)((?:武器|法术)?)攻击[:：]\s*命中\s*\+\s*(\d+)[，,]([^。]*)[，,。]\s*(?:伤害|命中)[:：]?\s*(?:[^（(\d]{0,8})?\s*(\d+)\s*(?:点|的)?\s*([\u4e00-\u9fff]{2,4}?)\s*伤害/;
/** 附加伤害段：「…点钝击伤害**外加3（1d6）强酸伤害**」「1点穿刺伤害，**外加7（3d4）点毒素伤害**」
    ⇒ `damageParts: [{dice,type}]`（引擎既有语义＝基础伤害**之外**再结算一段，各自吃抗性）。 */
const PLUS_RE = /外加\s*(?:\d+\s*)?[（(]\s*(\d+d\d+)([+-]\d+)?\s*[）)]\s*点?\s*([\u4e00-\u9fff]{2,4}?)?\s*伤害/g;
/** 状态词 → tag：词表唯一真源 = data.js 的 `OD.EFFECT_TAG_CN`（16 个图鉴状态 + 别名）。
    只在**豁免句之后 90 字内**找（避免把「免疫毒素」这类句子里无关的词挂上去）；取最早出现的那个。 */
function statusOf(text, from) {
  const win = String(text || '').slice(from, from + 90), all = String(text || '');
  const pick = src => {
    let best = null;
    Object.keys(OD.EFFECT_TAG_CN).forEach(w => {
      const i = src.indexOf(w);
      if (i < 0) return;
      if (!best || i < best.i || (i === best.i && w.length > best.w.length)) best = { i: i, w: w };
    });
    return best;
  };
  const b = pick(win) || pick(all.slice(from));
  return b ? { tag: OD.EFFECT_TAG_CN[b.w], word: b.w } : null;
}
/** 状态持续轮数（引擎的 duration 单位＝轮）：1 分钟 → 10；「直至其下一回合结束」→ 1；缺省 2 */
const effectRoundsOf = t => (/1\s*分钟|一分钟/.test(t) ? 10 : (/下一回合|下回合|1\s*轮/.test(t) ? 1 : 2));
/* 2026-10-13（AI 覆盖面第 3 项）**真根因**：源文里"的"前后**不一定有空格**——
   铜/金/黄铜龙的写法是「DC 18的体质豁免」（无空格），而原正则写的是 `\s*的\s*`（要求空格）
   ⇒ 那几条吐息**连 DC 都没抽到** ⇒ 落回 utility（迟缓慢化/弱化/斥力吐息整条没进引擎，20 条）。
   实测：修掉这一个空格假设后，赤铜龙「迟缓吐息」= save 豁免18 状态=slowed（见 smoke 三车道）。 */
const DC_RE = /DC\s*(\d+)\s*的?\s*(力量|敏捷|体质|智力|感知|魅力)\s*豁免/;
const DAMAGE_ANY_RE = /(\d+)?\s*[（(]\s*(\d+d\d+)([+-]\d+)?\s*[）)]\s*点\s*([\u4e00-\u9fff]{2,4}?)\s*伤害/;
const PER_DAY_RE = /（\s*(\d+)\s*\/\s*日\s*）/;
const COST_RE = /（\s*消耗\s*(\d+)\s*动作\s*）/;
/** 充能：「（充能5~6）」——吐息类动作的**每回合可用性**。以前只有手改区有这个东西，
    解析出来的那条吐息没有 ⇒ 引擎当它随时可放（龙可以每回合吐一次，强度直接翻倍）。 */
const RECH_RE = /充能\s*(\d)\s*[~～\-—]\s*6/;
/** 范围形状（**直接从原文读**）：
    · 锥形：「覆盖一处15尺的锥状区域」→ cone{length:3,width:3}
    · 线形：「覆盖一处90尺长、5尺宽的线状区域」（也有"90尺长5尺宽"不带顿号的写法）→ line{length:18,width:1}
    这两样以前也只有手改区有 ⇒ 解析出来的吐息是**单体**（强度与观感都不对）。 */
function areaShapeOf(text) {
  const t = String(text);
  /* ⚠ 两种写法都要认：红/白/绿龙写「覆盖**一处**15尺的锥状区域」，银/金龙写「覆盖15尺**长**的锥状区域」。 */
  const cone = t.match(/覆盖(?:一处)?\s*(\d+)\s*尺长?的?锥状区域/) || t.match(/(\d+)\s*尺锥/);
  if (cone) { const n = Math.max(1, Math.round(+cone[1] / 5)); return { area: true, shape: 'cone', cone: { length: n, width: n } }; }
  const line = t.match(/覆盖(?:一处)?\s*(\d+)\s*尺长[、,]?\s*(\d+)\s*尺宽的线状区域/);
  if (line) return { area: true, shape: 'line', line: { length: Math.max(1, Math.round(+line[1] / 5)), width: Math.max(1, Math.round(+line[2] / 5)) } };
  return null;
}
const LEGEND_N_RE = /拥有\s*([一二三四五六七八九十两\d]+)\s*传奇动作/;
const CN_NUM2 = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const SAVE_STAT_CN = { '力量': 'str', '敏捷': 'dex', '体质': 'con', '智力': 'int', '感知': 'wis', '魅力': 'cha' };

/** 续行归并：行首是 ASCII 字母/左括号 ⇒ 拼到上一行（英文单词被硬折断） */
function joinWrapped(lines) {
  const out = [];
  for (const raw of lines) {
    const t = String(raw).replace(/\s+$/, '');
    if (!t) { out.push(''); continue; }
    if (out.length && /^[A-Za-z(]/.test(t)) out[out.length - 1] += ' ' + t;
    else out.push(t);
  }
  return out;
}
/** 截断（原文整句给面板/LLM 看，但不许把产物撑爆） */
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
/** 单个伤害类型归一（图鉴里「冷冻」= 引擎词表的「寒冷」；查不中**原样保留**，由锚点汇报） */
const dmg1 = s => { const r = OD.normalizeDmgTypes([s]); return r.types[0] || (r.unknown[0] || s); };

/* ---------------- 动作库 / 能力库增长（写盘由片 2 的 gen-actions.emit() 统一做） ---------------- */
/* ⚠ 库必须**从片 2 的种子起步**：growAction 只在 LIB 里找同名模板，起始为空的话
   「啃咬」会被重新造一条、与种子 act-bite 并存（同一个名字两条模板 = 面板重复、改模板只影响一半）。 */
const SEEDS = genActions.loadSeeds();
const LIB = { actions: SEEDS.actions.slice(), abilities: SEEDS.abilities.slice() };
const usedIds = { action: new Set(LIB.actions.map(a => a.id)), ability: new Set(LIB.abilities.map(a => a.id)) };
function uidOf(kind, base, name) {
  const set = usedIds[kind], pool = kind === 'action' ? LIB.actions : LIB.abilities;
  if (!set.has(base) && !pool.some(x => x.id === base && x.name !== name)) { set.add(base); return base; }
  for (let i = 2; i < 999; i++) {
    if (!usedIds[kind].has(base + '-' + i) && !pool.some(x => x.id === base + '-' + i)) { usedIds[kind].add(base + '-' + i); return base + '-' + i; }
  }
  return base + '-x';
}
/** 动作模板名（引用式动作身上没有 name，名字在库里）——HAND 去重与投掷判定都要用 */
const tplNameOf = ref => (LIB.actions.find(x => x.id === ref) || {}).name || '';
/** 实例 + 模板 def → 完整实参。生成器跑的时候产物还没写盘，`OD.resolveAbilities` 那条路走不通
    （OD.ACTIONS 是空的），所以这里就地拼一次 —— 判「主攻击是不是固定伤害」要用。 */
const fullArgs = a => Object.assign({}, (LIB.actions.find(x => x.id === a.ref) || {}).def || {}, a);
const h32 = s => (OD.hash32 ? OD.hash32(s) >>> 0 : (function (t) { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; })(String(s))).toString(16);
/** 按 (中文名, kind) 复用模板；未命中 ⇒ 新建（def = 首次出现的实参）——"库由数据自然生长" */
function growAction(name, en, kind, params, def, mech) {
  const hit = LIB.actions.find(x => x.name === name && (x.kinds || []).indexOf(kind) >= 0);
  if (hit) return hit;
  const id = uidOf('action', 'act-' + (en ? kebab(en) : 'h' + h32(name)), name);
  const tpl = { id: id, name: name, en: en || '', kinds: [kind], params: params.slice(), def: Object.assign({}, def), mech: mech || {}, source: '图鉴' };
  LIB.actions.push(tpl);
  return tpl;
}
/** 能力模板：种子里有同名（魔法抗性/传奇抗性/施法…）就复用，没有就生长一条 */
function growAbility(name, en, kind, desc, effects, params, def) {
  const hit = LIB.abilities.find(x => x.name === name);
  if (hit) return hit;
  const id = uidOf('ability', 'ab-' + (en ? kebab(en) : 'h' + h32(name)), name);
  const tpl = { id: id, name: name, en: en || '', kind: kind || 'trait', params: params || [], def: def || {},
    effects: effects || {}, desc: clip(desc, 240), source: '图鉴' };
  LIB.abilities.push(tpl);
  return tpl;
}
/** 实例实参：**只写与模板 def 不同的**（没写的跟着模板走 ⇒ 改模板能批量影响所有引用它的怪） */
function instOf(tpl, args) {
  const out = { ref: tpl.id };
  Object.keys(args).forEach(k => {
    if (args[k] == null) return;
    if (JSON.stringify(tpl.def[k]) === JSON.stringify(args[k])) return;
    out[k] = args[k];
  });
  return out;
}


/* ---------------- 机制段 → 实例 + 库生长 ---------------- */
/** 每种动作的**规范参数表**（模板 params；实参只写与 def 不同的那些） */
const ACTION_PARAMS = {
  /* 2026-10-12（片 B1）：melee/ranged 加 `flatDamage`（无骰固定伤害）与 `damageParts`（附加段）；
     save 加 `damageParts` + `effect/effectRounds`（纯状态豁免：致盲吐息那批）。 */
  melee: ['hit', 'dice', 'bonus', 'dmgType', 'reach', 'flatDamage', 'damageParts'],
  ranged: ['hit', 'dice', 'bonus', 'dmgType', 'range', 'flatDamage', 'damageParts'],
  save: ['save', 'dc', 'dice', 'bonus', 'dmgType', 'half', 'area', 'radius', 'cone', 'damageParts', 'effect', 'effectRounds'],
  spell: ['skill', 'uses'],
  legendary: ['cost'],
  utility: []
};
const splitList = s => String(s || '').split(/[，,、]/).map(x => x.replace(/[（(][^）)]*[）)]/g, '').trim()).filter(Boolean);

/** 解析结果 → 该怪的机制字段（引用式动作 + 能力 ref + 展示字段）；库在这里生长 */
function buildMechanism(mech, block) {
  /* 「吐息武器（充能5~6）」这种**容器条目**的充能：给后面没有充能的子吐息继承（见下面那处判断）。 */
  let sectionRecharge = null;
  const out = { actions: [], abilities: [], extraSkills: [], spellPlan: '', immuneTags: [], unknownTags: [],
    senses: '', languages: '', saves: [], skillBonuses: [], legendaryActionList: [],
    legendaryActions: 0, legendaryResistance: 0, castUnknown: [] };
  const one = re => { const m = String(block || '').match(re); return m ? m[1].trim() : ''; };
  out.senses = clip(one(/(?:^|\n)感官[:：]\s*([^\n]+)/), 120);
  out.languages = clip(one(/(?:^|\n)语言[:：]\s*([^\n]+)/), 120);
  /* ⚠ 分隔符要含「、」：还魂尸的豁免行是 `豁免：力量+7、体质+7、智力+6、魅力+7`（逗号没出现）
     ——只按逗号拆 ⇒ 整行拼成一个"名字"、一个都解析不出来（实测缺项就来自这里）。 */
  const pairs = s => String(s || '').split(/[，,、；;]/).map(x => {
    const m = x.trim().match(/^([\u4e00-\u9fff]+)\s*([+-]\d+)$/);
    return m ? { name: m[1], bonus: +m[2] } : null;
  }).filter(Boolean);
  out.saves = pairs(one(/(?:^|\n)豁免[:：]\s*([^\n]+)/));
  out.skillBonuses = pairs(one(/(?:^|\n)技能[:：]\s*([^\n]+)/));
  const imm = OD.normalizeEffectTags(splitList(one(/(?:^|\n)状态免疫[:：]\s*([^\n；;]+)/)));
  out.immuneTags = imm.tags;
  out.unknownTags = imm.unknown;

  (mech.entries || []).forEach(e => {
    /* 容器条目自己的充能（「吐息武器…（充能5~6）」）先记下来，供后面没有充能的子吐息继承。 */
    const secRech = RECH_RE.exec(String(e.full || ''));
    if (secRech) sectionRecharge = +secRech[1];
    /* 多重攻击：**图鉴里它属于「动作」段**（不是在特质段），所以这条判定必须排在段落分支之前。
       数量取正文里**第一个「N 次」**——实测写法有四种：'发动三次' / '进行三次' / '再进行三次' /
       '可以先使用恐惧光环，再进行三次攻击'（判魂魔）⇒ 只认「发动」会把后三种全漏掉。 */
    if (/多重攻击/.test(e.name)) {
      const mm = e.body.match(/([一二三四五六七八九十两\d]+)\s*次/);
      const n = mm ? (CN_NUM2[mm[1]] || parseInt(mm[1], 10)) : 0;
      const tplM = growAbility('多重攻击', e.en || 'Multiattack', 'multiattack', e.body, { multiAttack: n || 2 }, ['count'], { count: 2 });
      /* ⚠ 数量**读不出来也要记这条能力**（原文确实有多重攻击这个特质，只是没写"N 次"）——
         木乃伊就是："可以先使用恐怖凝视然后再用腐朽拳击攻击"（无次数）。不记的话对账表会报缺项，
         而 c.hits 仍是 1（老口径：multiAttack 缺失 = 单次攻击，行为不变）。 */
      out.abilities.push(n ? instOf(tplM, { count: n }) : { ref: tplM.id });
      if (n) out.multiAttack = n;
      return;
    }
    if (e.state === 'trait') {
      /* 施法 / 天生施法：法术清单 → extraSkills（引用 OD.SKILLS id）+ spellPlan（原文档位，不进技能条） */
      if (/Spellcasting/i.test(e.en) || /^(施法|天生施法)$/.test(e.name)) {
        const cast = parseCastText(e.body);
        cast.skills.forEach(id => { if (out.extraSkills.indexOf(id) < 0) out.extraSkills.push(id); });
        out.castUnknown = out.castUnknown.concat(cast.unknown);
        if (cast.plan) out.spellPlan = out.spellPlan ? out.spellPlan + '；' + cast.plan : cast.plan;
        const tpl0 = growAbility(/天生施法/.test(e.name) ? '天生施法' : '施法', e.en || 'Spellcasting', 'spell', e.body);
        if (!out.abilities.some(x => x.ref === tpl0.id)) out.abilities.push({ ref: tpl0.id });
        return;
      }
      const uses = (e.paren.match(PER_DAY_RE) || [])[1];
      const tpl = growAbility(e.name, e.en, 'trait', e.body);
      out.abilities.push(instOf(tpl, uses ? { uses: +uses } : {}));
      if (tpl.effects && tpl.effects.legendaryResistance != null) out.legendaryResistance = +uses || tpl.effects.legendaryResistance;
      return;
    }
    if (e.state === 'action') {
      const args = actionArgsOf(e);
      /* 2026-10-12：**容器式充能**——银/金/黄铜龙的写法是
         「吐息武器Breath Weapon（充能5~6）。银龙可以使用下列吐息武器之一：」后面跟两条子吐息
         （子条目自己不带充能）⇒ 不继承的话这两条吐息**每回合都能放**（手改区原本给的是充能 5）。
         只在"本条是吐息型豁免动作且自己没写充能"时继承，别把充能传染给后面的普通动作。 */
      if (args.kind === 'save' && args.recharge == null && sectionRecharge != null && /吐息/.test(String(e.name || '')))
        args.recharge = sectionRecharge;
      const kind = args.kind || 'utility';
      const params = ACTION_PARAMS[kind] || [];
      const def = {}; params.forEach(p => { if (args[p] != null) def[p] = args[p]; });
      const tpl = growAction(e.name, e.en, kind, params, def, { kind: kind });
      out.actions.push(instOf(tpl, args));
      return;
    }
    if (e.state === 'legendary') {
      /* ⚠ 传奇动作**故意不带 dice/hit/save**：引擎里非 spell/save 分支会把任何带骰的动作变成"普通近战"，
         恐惧凝视那种就会变成"它过来拍你一下"。所以这里只给 ref/cost/note（battle.js 见到无骰无豁免会跳过），
         数据留给片 4 的池 + 面板。 */
      const cost = (e.full.match(COST_RE) || [])[1];
      const args = { cost: cost ? +cost : 1, note: clip(e.name + '。' + e.body, 200) };
      const tpl2 = growAction(e.name, e.en, 'legendary', ['cost'], { cost: args.cost }, { kind: 'legendary' });
      out.actions.push(instOf(tpl2, args));
      out.legendaryActionList.push({ name: e.name, cost: args.cost, desc: clip(e.body, 160) });
      return;
    }
    /* 反应 / 附赠动作：数据 + 面板展示（引擎本轮不消费，写进待办） */
    const tpl3 = growAbility(e.name, e.en, e.state === 'bonus' ? 'bonus' : 'reaction', e.body);
    out.abilities.push({ ref: tpl3.id });
  });

  /* 传奇动作数量：在「传奇动作」段的前导句里（"巫妖拥有3传奇动作，…"） */
  const li = mech.pre && mech.pre.legendary ? mech.pre.legendary.match(LEGEND_N_RE) : null;
  if (li) out.legendaryActions = CN_NUM2[li[1]] || parseInt(li[1], 10) || 0;
  if (!out.legendaryActions && out.legendaryActionList.length) out.legendaryActions = 3;
  return out;
}

/* ---------------- 施法块 → extraSkills + spellPlan ---------------- */
/** 中文法术名 → OD.SKILLS id（同名/别名/去掉"术"字再试；映射不上**不硬造技能**，原文进 spellPlan） */
let SPELL_BY_NAME = null;
function spellLookup() {
  if (SPELL_BY_NAME) return SPELL_BY_NAME;
  SPELL_BY_NAME = {};
  Object.keys(OD.SKILLS || {}).forEach(id => {
    const s = OD.SKILLS[id];
    if (!s || (s.category !== 'spell' && s.category !== 'cantrip')) return;   // 只认战斗化法术
    [s.name, s.alt].forEach(n => { if (n && !SPELL_BY_NAME[n]) SPELL_BY_NAME[n] = id; });
  });
  return SPELL_BY_NAME;
}
function skillIdOfName(cn) {
  const M = spellLookup();
  const n = String(cn || '').trim();
  if (!n) return null;
  return M[n] || M[n.replace(/术$/, '')] || M[n + '术'] || null;
}
/** 施法块正文（`戏法（随意）：A，B` / `3环（3法术位）：C，D` …）→ { skills, plan, unknown } */
function parseCastText(text) {
  const src = String(text || '');
  const chunks = src.split(/(?=戏法（)|(?=\d+环（)/).map(x => x.trim()).filter(Boolean);
  const skills = [], unknown = [], plan = [];
  chunks.forEach(L => {
    const m = L.match(/^(戏法|\d+环)（([^）]*)）[:：]\s*([\s\S]*)$/);
    if (!m) { plan.push(clip(L, 100)); return; }
    const names = m[3].split(/[，,]/).map(x => x
      .replace(/[A-Za-z].*$/, '')          // 英文名及其后的一切（脚注/说明会黏在英文之后）一律截掉
      .replace(/[（(].*$/, '').replace(/[。；;].*$/, '').trim())
      .filter(n => n && n.length <= 10);   // 中文法术名不会超过 10 字；更长的必是说明文字
    if (!names.length && m[3].trim()) plan.push(clip(m[1] + '（' + m[2] + '）：' + m[3], 100));
    plan.push(m[1] + '（' + m[2] + '）：' + names.join('、'));
    names.forEach(cn => {
      const id = skillIdOfName(cn);
      if (id) { if (skills.indexOf(id) < 0) skills.push(id); }
      else if (unknown.indexOf(cn) < 0) unknown.push(cn);
    });
  });
  return { skills: skills, plan: plan.join('；'), unknown: unknown };
}

/** 主解析：块行 → 机制段（拿不到 `挑战等级` 行 ⇒ null） */
function parseMechanism(blockLines) {
  const L = joinWrapped(blockLines);
  /* ⚠ 冒号**可能没有**：实测有两种形状 —— `挑战等级：21（33,000 XP）` 与 `挑战等级4（1,100 XP）`
     （拉米亚/奇美拉那种"无冒号"版：写成 /^挑战等级[:：]/ 的话整段机制解析直接返回 null，
     症状 = 该怪特质/动作/施法全空，而对账工具会报"施法块缺项"）。 */
  let k = L.findIndex(x => /^挑战等级[:：]?\s*[\d/]/.test(x));
  if (k < 0) return null;
  const entries = [], pre = {};
  let state = 'trait', last = null;
  for (k = k + 1; k < L.length; k++) {
    const t = L[k].trim();
    if (!t) continue;
    if (SECTION_RE.test(t)) {
      if (/^动作$/.test(t)) state = 'action';
      else if (/^传奇动作$/.test(t)) state = 'legendary';
      else if (/^反应$/.test(t)) state = 'reaction';
      else if (/^附赠动作$/.test(t)) state = 'bonus';
      else state = 'ignore';                      // 巢穴动作 / 区域效应 / 变体：计划里明确不做
      last = null;                                // 段前导不许挂到上一段的最后一条上
      continue;
    }
    /* 条目判定**必须排在裸名字判定之前**：施法清单里的续行（`法师之手mage hand`）长得跟
       "裸名字+英文"一模一样，但它后面没有「。」——先试条目、再谈小节标题，才不会把法术名当标题。 */
    const m = t.match(ENTRY_RE);
    if (m && state !== 'ignore') {
      last = { state: state, name: m[1], en: (m[2] || '').trim(), paren: m[3] || '', body: m[4] || '', full: t };
      entries.push(last);
      continue;
    }
    /* ② 块内小节标题 ⇒ 机制段到此为止。**施法清单上下文里不作数**：
       史拉绿蟾的「天生施法」清单里有一行 `法师之手mage hand`（正是裸名字形状），
       原来在这里直接 break ⇒ 该怪的后面所有内容（魔法抗性/再生/整个动作段）全部被吞掉（实测漏 2 只史拉蟾）。 */
    const castCtx = last && last.state === 'trait' &&
      (/Spellcasting/i.test(last.en || '') || /^(施法|天生施法)$/.test(last.name));
    if (!castCtx && BARE_NAME_RE.test(t)) break;
    if (last) last.body += t;
    else pre[state] = (pre[state] || '') + t;
  }
  return { entries: entries, pre: pre };
}

/** 附加伤害段：`外加3（1d6）强酸伤害` → `[{dice:'1d6',type:'强酸'}]`（类型缺省跟随基础伤害类型） */
function partsOf(text) {
  const out = [];
  let m;
  PLUS_RE.lastIndex = 0;
  while ((m = PLUS_RE.exec(text)) !== null) {
    out.push({ dice: m[1], type: m[3] ? dmg1(m[3]) : '' });
    if (out.length > 3) break;                       // 防跑飞（源里最多两段）
  }
  return out;
}
/** 一条动作条目 → 战斗动作实参（认不出攻击/豁免就只留 note —— 数据进库、引擎自己跳过） */
function actionArgsOf(e) {
  /* 匹配用文本走 normTxt（全角＋/Unicode 减号）；`note` 仍是 e.body 原文。 */
  const text = normTxt(e.body) + (/[。！]$/.test(e.body) ? '' : '。');
  const atk = text.match(ATK_RE);
  const dc = text.match(DC_RE);
  const dm = DAMAGE_ANY_RE.exec(text.slice(text.indexOf('豁免')));
  const bodyText = DAMAGE_ANY_RE.exec(text);
  const uses = (e.paren.match(PER_DAY_RE) || e.full.match(PER_DAY_RE) || [])[1];
  const cost = (e.full.match(COST_RE) || [])[1];
  const rech = (e.paren.match(RECH_RE) || e.full.match(RECH_RE) || text.match(RECH_RE) || [])[1];
  const head = e.name + (e.paren || '') + '。';
  /* note = 原文整句（面板/LLM 看）。**截断到 160 字**：1315 条动作各带一句 200 字的原文，
     产物会多涨 85 KB —— 实测 160 字仍能包住"命中+伤害+骑士条款"（麻痹/恐慌那种后续豁免）。 */
  const args = { note: clip(head + e.body, 160) };
  if (cost) args.cost = +cost;
  if (uses) args.uses = +uses;
  if (rech) args.recharge = +rech;                   // 「充能5~6」：回合开始掷 d6 ≥ 5 才可用
  const parts = partsOf(text);
  /* ⚠ **优先级是硬约束**（片 B1 实测）：毒蛇/蝎子/蜘蛛/毒蛇群的「咬击 1 点 + DC 毒素伤害」当前被判成
     豁免型；若让平伤分支抢先，它们会退化成「1 点物理咬击」——那是**语义降级**。所以顺序固定为
     ① 攻击句+伤害骰 → ② DC+伤害骰 → ③ 攻击句+固定伤害 → ④ DC+状态词 → ⑤ 只有说明文字。 */
  if (atk) {
    args.kind = atk[1] === '远程' ? 'ranged' : 'melee';   // 「近身武器攻击」＝近战（源里的错别字）
    args.hit = +atk[3];
    args.dice = atk[5];
    if (atk[6]) args.bonus = +atk[6];
    args.dmgType = dmg1(atk[7]);
    const mid = atk[4] || '';
    const rc = mid.match(/触及\s*(\d+)\s*尺/), rg = mid.match(/射程\s*(\d+)\s*尺/);
    if (rc) args.reach = +rc[1];
    if (rg) args.range = +rg[1];
    if (parts.length) args.damageParts = parts;
    return args;
  }
  if (dc && (dm || bodyText)) {                    // 豁免型：有伤害骰才算战斗动作（纯控制留数据）
    const d = dm || bodyText;
    Object.assign(args, areaShapeOf(text) || {});    // 锥形/线形：从原文读（以前只有手改区有）
    args.kind = 'save';
    args.save = SAVE_STAT_CN[dc[2]];
    args.dc = +dc[1];
    args.dice = d[2];
    if (d[3]) args.bonus = +d[3];
    args.dmgType = dmg1(d[4]);
    if (/伤害减半/.test(text)) args.half = true;
    if (parts.length) args.damageParts = parts;
    return args;
  }
  /* ③ 固定伤害（无骰）：蝙蝠/鼠/渡鸦… —— 数值照抄（`flatDamage`），引擎按固定值结算 */
  const flat = text.match(FLAT_ATK_RE);
  if (flat) {
    args.kind = flat[1] === '远程' ? 'ranged' : 'melee';
    args.hit = +flat[3];
    args.flatDamage = +flat[5];
    args.dmgType = dmg1(flat[6]);
    const mid = flat[4] || '';
    const rc = mid.match(/触及\s*(\d+)\s*尺/), rg = mid.match(/射程\s*(\d+)\s*尺/);
    if (rc) args.reach = +rc[1];
    if (rg) args.range = +rg[1];
    if (parts.length) args.damageParts = parts;      // 「1点穿刺伤害，外加7（3d4）点毒素伤害」
    return args;
  }
  /* ④ 纯状态豁免（无伤害）：致盲吐息/泥泞吐息/妖精魅惑… —— 挂 applyEffects，不再只是说明文字。
     状态词查不中（附身/变形/传送/战吼/心之视界…）⇒ 落回 ⑤ utility，原文留在 note。
     ⚠ 2026-10-13（AI 覆盖面第 3 项）：**状态词常常只写在动作名里**——
       「**迟缓**吐息」的正文是"无法执行反应，速度减半"（一个状态词都没有）；「**弱化**吐息」同理。
       ⇒ 扫不到时**再扫一遍『名字 + 正文』**（名字命中即认，无需靠近 DC）。
       这就是铜/金/黄铜龙那条支线吐息以前整条落进 utility 的最后一环。 */
  if (dc) {
    const st = statusOf(text, dc.index) || statusOf(String(e.name || '') + '。' + String(e.body || ''), 0);
    if (st) {
      args.kind = 'save';
      args.save = SAVE_STAT_CN[dc[2]];
      args.dc = +dc[1];
      args.effect = st.tag;
      args.effectRounds = effectRoundsOf(text);
      return args;
    }
  }
  return args;
}


/* 2026-09-24 修：**NPC.txt 不再排除**（怪物图鉴/附录B：非玩家角色 Nonplayer Characters）。
   起因 = 深水城四章导入：模组遭遇里满屏 `匪徒/警卫/暴徒/老兵/祭司/邪教徒/平民/狂战士`，
   本地库**一条都查不到**（19/47 遭遇怪名解析失败）⇒ 战斗会静默少怪。
   查证：CSV 里这些行**都在**（`匪徒,Bandit,MM,343`），txt 条目也在（`强盗Bandit` 格式），
   只是被这一行的 `NPC` 排除掉了。解析器本来就支持"一个文件多个怪"（逐行扫"中文名+英文名 +
   下一行是类型行"），所以去掉 `NPC` 即可；仍然排除 简介/资料/怪物清单/模板生物。
   ⚠ 2026-08-26 起 `HAND_ACTIONS` 里已手补了 `魔法师/大法师` 等，重跑不会丢（手改保护区）。 */
const files = walk(ROOT).filter(f => !/(简介|资料|怪物清单|模板生物)/.test(path.basename(f)));
const monsters = [];
/* 片 3 诊断计数（生成器要**自己说出**丢了什么，不能静默） */
let dmgUnknown = [], castUnknown = [], unknownTags = [];
/* 2026-10-12：**按英文名归一去重**。放宽入口正则后，同一个怪的英文名在源里有两种写法
   （Drow Priestess of Lolth / DrowPriestessofLolth——后者是漏排空格），kebab 出来是两个 id
   ⇒ 面板里会出现两条同名怪。归一键 = 去掉一切非字母数字，**保留先出现的那条**（源序里排版规范的那条在前）。 */
const seenEn = new Set();
let dupSkipped = [];
for (const f of files) {
  const lines = fs.readFileSync(f, 'utf8').replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(MON_RE);
    const next = lines[i + 1] || '';
    if (m && MON_TYPE_RE.test(next)) {
      // 块截取：到下一个怪物条目行（中文名+英文且**下一行是类型行**——动作行"多重攻击Multiattack。"也匹配
      // 中文+英文模式，须排除）或文件结尾——2026-08-26 修：原 60 行上限截断"长介绍+属性块"怪物
      // （拉米亚介绍 9 行 + 属性块，下一个怪（蝎尾狮）的属性块在 60 行外 → crM 缺失 → 整怪被跳过 CR=undefined）
      let j = i + 1;
      while (j < lines.length) {
        /* ⚠ 与条目判定**同一条正则**（MON_RE）：以前两处各写一份、宽严不同 ⇒
           1 汉字名（獾/狼）在这一行被判成"不是下一个怪"，整段并进上一只怪。 */
        const isNextMon = j > i + 3 && MON_RE.test(lines[j]) && MON_TYPE_RE.test(lines[j + 1] || '');
        if (isNextMon) break;
        j++;
      }
      const block = lines.slice(i, j).join('\n');
      /* 2026-10-12：**AC/HP 也可能写成英文缩写**（魔冢两兄弟：「AC15（天生护甲）」「HP16（3d8+3）」）
         —— 只认中文标签的话它们整条被跳过（覆盖率守卫把它们列在"块不完整"里）。
         ⚠ 只在中文标签匹配不上时才兜底，已有标签的怪一个字都不受影响。 */
      const acM = block.match(/护甲等级：(\d+)/) || block.match(/(?:^|\n)AC\s*(\d+)/);
      const hpM = block.match(/生命值：(\d+)/) || block.match(/(?:^|\n)HP\s*(\d+)/);
      const spM = block.match(/速度：?(\d+)/);
      const attrM = block.match(/力量(\d+).*?敏捷(\d+).*?体质(\d+).*?\n智力(\d+).*?感知(\d+).*?魅力(\d+)/s);
      // 2026-08-26 修：兼容缺冒号/千分位格式（拉米亚"挑战等级4（1,100 XP）"——原正则匹配不到整怪被跳过）
      /* 2026-10-12：**挑战等级行可能被硬折行切断**（妖精龙：「挑战等级：红、橙、黄妖精龙为1（200 XP），
         绿、蓝、靛、紫妖精 / 龙为2（450 XP）」——要求数字紧跟标签就整只跳过）。
         兜底：把块拼成一行再找「挑战等级…N（」，取**第一个** CR（＝红/橙/黄那只 CR1，与原文顺序一致）。 */
      const crM = block.match(/挑战等级[:：]?\s*([\d/]+)/) ||
        block.replace(/\n/g, '').match(/挑战等级[:：]?[^\d]{0,24}?([\d/]+)\s*[（(]/);
      const atkM = block.match(/(?:近战|远程)武器攻击：命中\+(\d+).*?伤害：(\d+)[（(](\d+d\d+)([+-]\d+)?[）)]点/s);
      const actM = block.match(/\n([\u4e00-\u9fff]{2,8})\n(?:近战|远程)武器攻击/);
      const sizeM = next.match(/(微型|小型|中型|大型|巨型)/);
      const typeM = next.match(/(野兽|不死生物|类人生物|元素|天界|巨人|异怪|怪兽|构装生物|植物|泥怪|精类|邪魔|龙类)/);
      // 多重攻击次数（2026-08-25 用户：伤害骰多段化——"多重攻击Multiattack。XX发动N次YY攻击"；
      // 次数是汉字（"发动两次"）——映射数字）
      const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
      /* 2026-10-02 用户第 23 项（真机：「检查各类抗性是否生效」）：**伤害抗性/伤害免疫/伤害易伤从来没入库**——
         怪物图鉴 txt 里本来就有这三行（"伤害抗性：火焰，闪电，非魔法武器的钝击、穿刺、挥砍"），
         而 `combat-core._dealDamage` 的减半/免疫逻辑读的是 `target.resistances/immuneTypes` ⇒ **一直是死代码**
         （426 条怪里只有 1 条手写过 resistances）。这里按官方格式抽取并按「、，,」拆成类型名：
         去掉括号限定（"（带石肤术）"）与"非魔法武器（攻击）的"前缀——物理三型"仅非魔法"由 core 的
         PHYSICAL_TYPES 口径负责（它本来就只在非魔法攻击时减半）。 */
      /* 2026-10-10 片 3：伤害类型**归一**（原来只剥「非魔法…的」前缀、不认别名）——
         「冷冻」这类别名不归一的话，引擎拿「寒冷」去比 resistances.includes 永远不中，等于抗性白写。
         查不中的值原样保留进 unknown（下面统一汇报，绝不静默丢）。 */
      const nzDmg = re => { const mm = block.match(re); return OD.normalizeDmgTypes(mm ? mm[1].split(/[，,、。；;]/) : []); };
      const dmgR = nzDmg(/(?:^|\n)伤害抗性[:：]\s*([^\n；;]+)/);
      const dmgI = nzDmg(/(?:^|\n)伤害免疫[:：]\s*([^\n；;]+)/);
      const dmgV = nzDmg(/(?:^|\n)伤害易伤[:：]\s*([^\n；;]+)/);
      const resistances = dmgR.types, immunities = dmgI.types, vulnerabilities = dmgV.types;
      dmgUnknown = dmgUnknown.concat(dmgR.unknown, dmgI.unknown, dmgV.unknown);
      /* 动作（2026-10-10 片 3）：**改由机制段解析器产出引用式**。老写法只抓「近战/远程**武器**攻击」一行，
         漏掉「近战法术攻击」（巫妖麻痹触击）、所有非武器动作，也抓不到状态免疫/特质/传奇/施法。 */
      const mech = parseMechanism(block.split('\n')) || { entries: [], pre: {} };
      const built = buildMechanism(mech, block);
      castUnknown = castUnknown.concat(built.castUnknown);
      unknownTags = unknownTags.concat(built.unknownTags);
      /* 多重攻击段数：**以机制段解析为准**（它读的是该条目的正文），老正则只作兜底
         （老写法只认「发动 N 次」，会把「进行/再进行 N 次」那几种漏掉——判魂魔就是这么漏的）。
         ⚠ 这行必须在 `built` 之后：const 有 TDZ，写到前面会直接 ReferenceError。 */
      const multiM = block.match(/多重攻击Multiattack。[\s\S]{0,40}?([一二三四五六七八九十两0-9]+)\s*次/);
      const multiN = built.multiAttack || (multiM ? (CN_NUM[multiM[1]] || parseInt(multiM[1], 10)) : null);
      if (acM && hpM && attrM && crM) {
        const enKey = m[2].toLowerCase().replace(/[^a-z0-9]/g, '');
        if (seenEn.has(enKey)) { dupSkipped.push(m[1] + '/' + m[2].trim()); continue; }
        seenEn.add(enKey);
        const mon = Object.assign({
          name: m[1], en: m[2].trim(),
          size: SIZE[sizeM ? sizeM[1] : '中型'] || 'Medium',
          type: typeM ? typeM[1] : '',
          ac: +acM[1], hp: +hpM[1], speed: +((spM || [])[1] || 30),
          str: +attrM[1], dex: +attrM[2], con: +attrM[3], int: +attrM[4], wis: +attrM[5], cha: +attrM[6],
          cr: crM[1],
          resistances, immunities, vulnerabilities,   // 2026-10-02 用户第 23 项（片 3 起已归一）
          multiAttack: multiN,
          atkBonus: atkM ? +atkM[1] : null,
          damageDice: atkM ? atkM[3] + (atkM[4] || '') : '',
          attackName: actM ? actM[1] : ''
        }, built);
        /* 2026-10-12：主攻击是**固定伤害**（蝙蝠 1 点咬击）时，单位自身的普攻口径也要对齐 ——
           否则「近战攻击」按钮会用兜底的 1d6 + 命中 4（比真数值强 6 倍，且与具名动作自相矛盾）。
           表达成 1d1 + (N-1)：骰面 1 恒为 1 ⇒ 普攻 = N，仍走正常骰路（不新增引擎分支）。 */
        const prim = (built.actions || []).map(fullArgs).find(x => x && (x.kind === 'melee' || x.kind === 'ranged'));
        if (!atkM && prim && prim.flatDamage != null) {
          mon.atkBonus = prim.hit != null ? prim.hit : mon.atkBonus;
          mon.damageDice = '1d1';
          mon.flatDamageBonus = prim.flatDamage - 1;
        }
        monsters.push(mon);
      }
    }
  }
}
console.log('提取怪物:', monsters.length);
/* 2026-10-12：**重复 id 必须自己说出来**（放宽正则后同一个怪可能出现两种英文写法）。
   以前那行 seen.has(id) 是静默跳过 —— "少了一只怪"永远没人发现。 */
if (dupSkipped.length) console.log('英文名归一后跳过（重复）:', dupSkipped.length, dupSkipped.join(' · '));
/* CSV 官方覆盖（2026-08-25）：按**名字对齐**（2026-10-12 `gr291` 扩成四档：英文精确 / 手写别名 /
   两边剥括号 / 中文名+英文前缀双保险——见 `js/tools/monster-csv.js` 的 `resolveMonster`）。
   逐档计数打印出来：**"新接上了多少、各凭什么接的"必须看得见**，别静默。 */
let csvCovered = 0;
const csvHow = {};
for (const m of monsters) {
  const hit = monsterCsv.resolveMonster({ id: kebab(m.en), en: m.en, name: m.name, cr: m.cr });
  const row = hit.row;
  if (!row) continue;
  csvCovered++;
  csvHow[hit.how] = (csvHow[hit.how] || 0) + 1;
  m.cr = crFmt(row.cr);
  if (row.hp) m.hp = row.hp;
  if (row.ac) m.ac = row.ac;
  if (row.str) m.str = row.str;
  if (row.dex) m.dex = row.dex;
  if (row.con) m.con = row.con;
  if (row.int) m.int = row.int;
  if (row.wis) m.wis = row.wis;
  if (row.cha) m.cha = row.cha;
  if (row.speed) m.speed = row.speed;
  if (row.fly) m.fly = row.fly;         // 2026-10-09 用户第 8 条：飞行/游泳速度进库（荒野形态按 5e 限制筛）
  if (row.swim) m.swim = row.swim;
  if (row.climb) m.climb = row.climb;
  if (row.burrow) m.burrow = row.burrow;
  if (row.size && SIZE[row.size]) m.size = SIZE[row.size];
  /* 2026-10-10 片 6：记下**来源**（MM / MPMM / VGM / MTF / XMM…）——产物按它分块，
     这样 584KB 的 monsters.js 能拆成"索引 + 每来源一个正文块"。 */
  if (row.src) m.source = row.src;
}
console.log('CSV 官方覆盖:', csvCovered, '条（' +
  Object.keys(csvHow).sort().map(k => k + ' ' + csvHow[k]).join(' · ') + '）');

/* ============ 手改保护区（2026-08-26 特殊动作：图鉴 TXT 只提取近战/远程武器攻击，吐息/毒刺/施法等手补）============
   字段说明（kind 'save' 豁免型）：save 豁免属性 / dc 豁免 DC / dice 伤害骰 / half 成功减半 /
   area 范围型（radius 半径格数 默认单体；shape:'cone' 锥形 = cone:{length,width} 格，2026-08-26 吐息官方锥形） /
   recharge 每回合开始掷 d6≥值可用 / uses 每场战斗次数；
   kind 'spell' 施法型：skill = OD.SKILLS 技能 id（怪物施法不查法术位 scrollCast），uses 次数限制（戏法可省） */
// 锥形构造：feet = 官方锥形长度（尺）→ 格数（5 尺/格，远端宽度 = 长度，5e 锥形规则）
const CONE = feet => ({ shape: 'cone', cone: { length: feet / 5, width: feet / 5 } });
const BREATH = (name, attr, dc, dice, feet) => ({ name, kind: 'save', area: true, save: attr, dc, dice, dmgType: '寒冷', half: true, ...CONE(feet), recharge: 5 });
const ACID = (name, attr, dc, dice, feet) => ({ name, kind: 'save', area: true, save: attr, dc, dice, dmgType: '强酸', half: true, ...CONE(feet), recharge: 5 });
const FIRE = (name, attr, dc, dice, feet) => ({ name, kind: 'save', area: true, save: attr, dc, dice, dmgType: '火焰', half: true, ...CONE(feet), recharge: 5 });
const LIGHT = (name, attr, dc, dice, feet) => ({ name, kind: 'save', area: true, save: attr, dc, dice, dmgType: '闪电', half: true, ...CONE(feet), recharge: 5 });
const POISON = (name, attr, dc, dice, feet) => ({ name, kind: 'save', area: true, save: attr, dc, dice, dmgType: '毒素', half: true, ...CONE(feet), recharge: 5 });
const HAND_ACTIONS = {
  // ---- 龙类吐息（官方数值：雏龙 15 尺锥 / 青年 30 尺 / 成年 60 尺 / 远古 90 尺；recharge 5~6；2026-08-26 锥形化） ----
  '白龙雏龙': [BREATH('寒冰吐息', 'con', 12, '5d8', 15)], '青年白龙': [BREATH('寒冰吐息', 'con', 13, '10d8', 30)],
  '成年白龙': [BREATH('寒冰吐息', 'con', 16, '12d8', 60)], '远古白龙': [BREATH('寒冰吐息', 'con', 20, '16d8', 90)],
  '黑龙雏龙': [ACID('强酸吐息', 'dex', 12, '5d8', 15)], '青年黑龙': [ACID('强酸吐息', 'dex', 14, '11d8', 30)],
  '成年黑龙': [ACID('强酸吐息', 'dex', 18, '12d8', 60)], '远古黑龙': [ACID('强酸吐息', 'dex', 21, '15d8', 90)],
  '红龙雏龙': [FIRE('火焰吐息', 'dex', 13, '7d8', 15)], '青年红龙': [FIRE('火焰吐息', 'dex', 17, '16d8', 30)],
  '成年红龙': [FIRE('火焰吐息', 'dex', 21, '18d8', 60)], '远古红龙': [FIRE('火焰吐息', 'dex', 24, '24d8', 90)],
  '绿龙雏龙': [POISON('剧毒吐息', 'con', 13, '6d8', 15)], '青年绿龙': [POISON('剧毒吐息', 'con', 15, '12d8', 30)],
  '成年绿龙': [POISON('剧毒吐息', 'con', 18, '16d8', 60)], '远古绿龙': [POISON('剧毒吐息', 'con', 22, '22d8', 90)],
  '蓝龙雏龙': [LIGHT('闪电吐息', 'dex', 12, '4d10', 15)], '青年蓝龙': [LIGHT('闪电吐息', 'dex', 14, '10d10', 30)],
  '成年蓝龙': [LIGHT('闪电吐息', 'dex', 19, '12d10', 60)], '远古蓝龙': [LIGHT('闪电吐息', 'dex', 23, '16d10', 90)],
  '赤铜龙雏龙': [ACID('强酸吐息', 'dex', 13, '4d8', 15)], '青年赤铜龙': [ACID('强酸吐息', 'dex', 14, '8d8', 30)],
  '成年赤铜龙': [ACID('强酸吐息', 'dex', 18, '12d8', 60)], '远古赤铜龙': [ACID('强酸吐息', 'dex', 22, '18d8', 90)],
  '金龙雏龙': [FIRE('火焰吐息', 'dex', 13, '6d10', 15)], '青年金龙': [FIRE('火焰吐息', 'dex', 16, '10d10', 30)],
  '成年金龙': [FIRE('火焰吐息', 'dex', 19, '12d10', 60)], '远古金龙': [FIRE('火焰吐息', 'dex', 24, '16d10', 90)],
  '银龙雏龙': [BREATH('寒冰吐息', 'con', 13, '6d8', 15)], '青年银龙': [BREATH('寒冰吐息', 'con', 15, '10d8', 30)],
  '成年银龙': [BREATH('寒冰吐息', 'con', 19, '12d8', 60)], '远古银龙': [BREATH('寒冰吐息', 'con', 23, '18d8', 90)],
  '青铜龙雏龙': [LIGHT('闪电吐息', 'dex', 13, '4d10', 15)], '青年青铜龙': [LIGHT('闪电吐息', 'dex', 15, '8d10', 30)],
  '成年青铜龙': [LIGHT('闪电吐息', 'dex', 19, '10d10', 60)], '远古青铜龙': [LIGHT('闪电吐息', 'dex', 23, '14d10', 90)],
  '黄铜龙雏龙': [FIRE('火焰吐息', 'dex', 11, '4d6', 15)], '青年黄铜龙': [FIRE('火焰吐息', 'dex', 13, '8d6', 30)],
  '成年黄铜龙': [FIRE('火焰吐息', 'dex', 17, '12d6', 60)], '远古黄铜龙': [FIRE('火焰吐息', 'dex', 19, '16d6', 90)],
  '青年幽影红龙': [{ name: '幽影吐息', kind: 'save', area: true, save: 'dex', dc: 14, dice: '10d8', dmgType: '暗蚀', half: true, ...CONE(30), recharge: 5 }],
  '成年蓝龙巫妖': [LIGHT('闪电吐息', 'dex', 19, '12d10', 60)],
  '龙龟': [{ name: '蒸汽吐息', kind: 'save', area: true, save: 'con', dc: 18, dice: '15d6', dmgType: '火焰', half: true, ...CONE(60), recharge: 5 }],
  '青足龙蛇': [LIGHT('闪电吐息', 'dex', 16, '7d10', 30)],
  '飞龙': [{ name: '毒刺', kind: 'save', save: 'con', dc: 15, dice: '7d6', dmgType: '毒素', half: true }],
  '伪龙': [{ name: '毒刺', kind: 'save', save: 'con', dc: 11, dice: '1d4', dmgType: '毒素', half: true }],
  // ---- 施法怪（kind 'spell'：skill = SKILLS id；法术不查法术位；uses 限制次数——戏法省略 = 无限） ----
  '魔法师': [{ name: '火球术', kind: 'spell', skill: 'fireball', uses: 2 }, { name: '灼热射线', kind: 'spell', skill: 'scorching-ray', uses: 3 }],
  '大法师': [{ name: '火球术', kind: 'spell', skill: 'fireball', uses: 3 }, { name: '魔法飞弹', kind: 'spell', skill: 'magic-missile', uses: 3 }],
  '卓尔魔法师': [{ name: '妖火', kind: 'spell', skill: 'faerie-fire', uses: 2 }, { name: '魔法飞弹', kind: 'spell', skill: 'magic-missile', uses: 3 }],
  '沙华鱼人女祭司': [{ name: '引导箭', kind: 'spell', skill: 'guiding-bolt', uses: 2 }],
  '蜥蜴人萨满': [{ name: '纠缠术', kind: 'spell', skill: 'entangle', uses: 2 }, { name: '荆棘之鞭', kind: 'spell', skill: 'thorn-whip' }],
  '绿鬼婆': [{ name: '恶言相加', kind: 'spell', skill: 'vicious-mockery' }, { name: '睡眠术', kind: 'spell', skill: 'sleep', uses: 1 }, { name: '魔法飞弹', kind: 'spell', skill: 'magic-missile', uses: 3 }],
  '夜鬼婆': [{ name: '衰弱射线', kind: 'spell', skill: 'ray-of-enfeeblement', uses: 2 }, { name: '睡眠术', kind: 'spell', skill: 'sleep', uses: 1 }, { name: '魔法飞弹', kind: 'spell', skill: 'magic-missile', uses: 3 }],
  '海鬼婆': [{ name: '恶言相加', kind: 'spell', skill: 'vicious-mockery' }],
  // ---- 施法怪扩充（2026-08-26：官方施法特征 → SKILLS 池近似，注释标注官方配置） ----
  '巫妖': [  // 官方 18 级法师（智力 DC 20）：魔法飞弹/火球/闪电束/衰弱射线/迷踪步/解除魔法等——按 SKILLS 池配
    { name: '魔法飞弹', kind: 'spell', skill: 'magic-missile', uses: 3 },
    { name: '火球术', kind: 'spell', skill: 'fireball', uses: 3 },
    { name: '闪电束', kind: 'spell', skill: 'lightning-bolt', uses: 3 },
    { name: '衰弱射线', kind: 'spell', skill: 'ray-of-enfeeblement', uses: 2 }],
  '死亡骑士': [  // 官方 19 级圣武士（魅力 DC 18）：火焰剑/衰弱射线等
    { name: '衰弱射线', kind: 'spell', skill: 'ray-of-enfeeblement', uses: 2 },
    { name: '火球术', kind: 'spell', skill: 'fireball', uses: 3 }],
  '燃焰之颅': [  // 官方 5 级法师（智力 DC 13）：燃火术戏法 + 灼热射线等
    { name: '火焰箭', kind: 'spell', skill: 'firebolt' },
    { name: '灼热射线', kind: 'spell', skill: 'scorching-ray', uses: 2 }],
  '蛛化精灵': [  // 官方 7 级牧师（感知 DC 14）：引导箭 + 牧师神术
    { name: '引导箭', kind: 'spell', skill: 'guiding-bolt', uses: 2 },
    { name: '死云术', kind: 'spell', skill: 'cloudkill', uses: 1 }],
  '夺心魔': [  // 官方 10 级法师（智力 DC 15）：魔法飞弹/闪电束等
    { name: '魔法飞弹', kind: 'spell', skill: 'magic-missile', uses: 2 },
    { name: '闪电束', kind: 'spell', skill: 'lightning-bolt', uses: 2 }],
  '木乃伊领主': [  // 官方 10 级牧师（感知 DC 17）：命令/引导箭等
    { name: '引导箭', kind: 'spell', skill: 'guiding-bolt', uses: 2 },
    { name: '恶言相加', kind: 'spell', skill: 'vicious-mockery' },
    { name: '死云术', kind: 'spell', skill: 'cloudkill', uses: 1 }]
};
for (const m of monsters) {
  const add = HAND_ACTIONS[m.name];
  if (!add) continue;
  /* 2026-10-10 片 3：手改区**优先**。解析器现在也会从图鉴的动作段里读出吐息/施法（巨龙那条就有），
     同名一律以 HAND_ACTIONS 为准 —— 否则同一条吐息会出现两次（且数值可能取解析版）。 */
  const handNames = new Set(add.map(a => a.name));
  /* ⚠ 比对要用**模板名**：引用式动作身上没有 `name`（名字在动作库里）——
     只比 `a.name` 的话一条都过滤不掉，症状 = 龙类吐息出现两份（解析的 16d6 与手改的 16d8），
     而 `actions.find(kind==='save')` 会拿到解析那份（weapon-save 三条断言当场红）。 */
  /* ⚠ 查名字必须查 `LIB`（内存里那个正在生长的库），**不能**用 `OD.actionOf`：
     生成器跑的时候 `js/actions.js` 还没写出来（OD.ACTIONS 是空的）⇒ 一查全是 null、一条都过滤不掉。
     （tplNameOf 现在定义在模块作用域——emitter 里的投掷判定也要用它。） */
  const actName = a => a.name || tplNameOf(a.ref) || '';
  /* 2026-10-12（片 B1）：**吐息按伤害类型去重**（不只比名字）。
     同一个吐息在源里/手改区是两套译名：白龙「冷冻吐息」vs「寒冰吐息」、绿龙「毒性吐息」vs「剧毒吐息」、
     银龙「冷冻吐息」vs「寒冰吐息」—— 只比名字会**两份都留下**（技能条上两个吐息按钮、AI 一回合能放两个；
     而解析那份**以前没有锥形/充能**，是个"单体、随时可放"的假吐息）。
     判据（保守，三条同时成立才丢手改区那条）：① 手改区那条名字含「吐息」且有伤害类型；
     ② **解析集里没有同名动作**（= 确实是两套译名，而不是"名字撞上的同一条"）；
     ③ 解析集里有**同伤害类型**的吐息 ⇒ 以图鉴那份为准（DC/骰子/锥形/充能都直接来自原文；
     手改区那批是 2026-08-26 手抄的近似值，实测白龙 DC 13 vs 原文 15）。
     ⚠ 名字撞上的（红/金/黄铜/青铜/赤铜龙）**仍走手改区** —— 既有行为一字不改，不动已在真机验过的红龙吐息。 */
  const parsedNames = new Set((m.actions || []).map(actName).filter(Boolean));
  /* ⚠ 判"解析集里有没有这条吐息"必须用 \`actName\`（引用式动作身上没有 \`a.name\`，名字在模板里）——
     只用 \`a.name\` 的话条件恒为假，一条都去不掉（本轮实测踩过）。 */
  /* ⚠ 三个字段都要从**物化后的实参**（模板 def + 实例覆盖）里读：引用式动作身上常常只有 ref，
     而 kind/dice/area/shape 可能写在模板 def 里（实例"与模板相同"就不重复写）——
     只看实例字段的话这条判据会静默失灵（本轮实测：白龙那批一条都没去掉）。 */
  const parsedBreaths = (m.actions || []).map(a => ({ a: a, f: fullArgs(a) }))
    .filter(x => x.f.kind === 'save' && x.f.dice && /吐息/.test(String(actName(x.a))) && (x.f.area || x.f.shape));
  const parsedBreathTypes = parsedBreaths.map(x => x.f.dmgType || '');
  const hand = add.filter(h => !(/吐息/.test(String(h.name || '')) && h.dmgType && !parsedNames.has(h.name) &&
    parsedBreathTypes.indexOf(h.dmgType) >= 0));
  m.actions = (m.actions || []).filter(a => !handNames.has(actName(a))).concat(hand);
  /* 同理：HAND 的施法动作引用的是 OD.SKILLS id，解析出来的 extraSkills 若指向**同一道法术** ⇒ 去掉
     （否则技能条上同一道火球术会出现两个按钮：`mon-火球术` 与 `fireball`）。 */
  const handSkills = new Set(hand.filter(a => a.kind === 'spell' && a.skill).map(a => a.skill));
  if (handSkills.size && m.extraSkills) m.extraSkills = m.extraSkills.filter(id => !handSkills.has(id));
}

const seen = new Set();
const entries = [];        // 只用来计数（片 6 起正文按来源分块，见 idxLines/bodyLines）
const idxLines = {};       // { 来源: [索引行…] } → js/monsters.js
const bodyLines = {};      // { 来源: [正文行…] } → js/bestiary/<来源>.js
/** 来源 → 文件名（小写、非字母数字转 '-'；缺来源的进 'txt' 块） */
const bucketOf = src => String(src || 'txt').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'txt';
const builtMons = [];   // 真正写进产物的对象（下面的锚点统计只能用它——entries 是**源码字符串**数组）
for (const m of monsters) {
  const id = kebab(m.en);
  if (seen.has(id)) continue;
  seen.add(id);
  builtMons.push(m);
  const dm = String(m.damageDice || '').match(/^(\d+d\d+)([+-]\d+)?$/);
  const flatB = m.flatDamageBonus || 0;                 // 固定伤害怪（蝙蝠那批）：普攻 = 1d1 + (N-1)
  const dice = dm ? dm[1] : (flatB ? '1d1' : '1d6');
  const bonus = dm && dm[2] ? +dm[2] : flatB;
  const atk = m.atkBonus != null ? m.atkBonus : 4;
  const atkDice = m.atkBonus != null ? dice : '1d6';
  const tag = TYPE_TAG[m.type] || '怪兽';
  // 动作/多重攻击（2026-08-25 多段化）：官方动作表 JSON 化 + 多重攻击次数（无多重的怪不输出 multiAttack）
  /* 2026-10-10 片 3：动作改**引用式**（`{ref, …与模板 def 不同的实参, note}`）。
     老写法把 name/kind/hit/… 全量内联；现在 name/kind 从模板来、实参只写**改过的** ⇒
     ① 产物更小；② 改一条模板能批量影响所有引用它的怪（面板里"恢复模板值"就是删实参）。 */
  const acts = (m.actions || []).filter(a => a && (a.ref || a.name));
  const FIELD_PARTS = [];
  if (acts.length) FIELD_PARTS.push('actions: ' + JSON.stringify(acts));
  if ((m.abilities || []).length) FIELD_PARTS.push('abilities: ' + JSON.stringify(m.abilities));
  if ((m.extraSkills || []).length) FIELD_PARTS.push('extraSkills: ' + JSON.stringify(m.extraSkills));
  if ((m.immuneTags || []).length) FIELD_PARTS.push('immuneTags: ' + JSON.stringify(m.immuneTags));
  if (m.legendaryActions) FIELD_PARTS.push('legendaryActions: ' + m.legendaryActions);
  if (m.legendaryResistance) FIELD_PARTS.push('legendaryResistance: ' + m.legendaryResistance);
  if ((m.legendaryActionList || []).length) FIELD_PARTS.push('legendaryActionList: ' + JSON.stringify(m.legendaryActionList));
  if (m.spellPlan) FIELD_PARTS.push('spellPlan: ' + JSON.stringify(m.spellPlan));
  if (m.senses) FIELD_PARTS.push('senses: ' + JSON.stringify(m.senses));
  if (m.languages) FIELD_PARTS.push('languages: ' + JSON.stringify(m.languages));
  if ((m.saves || []).length) FIELD_PARTS.push('saves: ' + JSON.stringify(m.saves));
  if ((m.skillBonuses || []).length) FIELD_PARTS.push('skillBonuses: ' + JSON.stringify(m.skillBonuses));
  /* 2026-10-10 片 4：**投掷收口**（用户拍板三条判据里的第 ⑤ 条）——
     类人形态 / 有投掷类动作 / 有远程攻击的怪才盖 throwable，狼与野猪这类纯野兽不盖。
     （另外两条：作者显式勾 canThrow、以及"背包里有可投物品"——都在运行时 OD.canThrow 里判。） */
  const isHumanoid = tag === '类人生物';
  const actNames = acts.map(a => a.name || tplNameOf(a.ref) || '');
  const hasThrow = actNames.some(n => /掷|投掷/.test(n)) || acts.some(a => a.kind === 'ranged');
  if (isHumanoid || hasThrow) FIELD_PARTS.push('throwable: true');
  const actionsJson = FIELD_PARTS.length ? ', ' + FIELD_PARTS.join(', ') : '';
  const multi = m.multiAttack && m.multiAttack > 1 ? `, multiAttack: ${m.multiAttack}` : '';
  /* 2026-10-02 用户第 23 项：抗性/免疫/易伤只在该怪**真有**时才写进产物（保持产物体积与旧档可比） */
  const dmgTypes = m2 => {
    const parts = [];
    if (m2.resistances && m2.resistances.length) parts.push('resistances: ' + JSON.stringify(m2.resistances));
    if (m2.immunities && m2.immunities.length) parts.push('immunities: ' + JSON.stringify(m2.immunities));
    if (m2.vulnerabilities && m2.vulnerabilities.length) parts.push('vulnerabilities: ' + JSON.stringify(m2.vulnerabilities));
    return parts.length ? ', ' + parts.join(', ') : '';
  };
  const actNote = acts.length ? ' · 动作 ' + acts.map(a => a.name).join('/') : '';
  /* 2026-10-10 片 6：一条怪拆成**索引行**（轻）与**正文行**（重）——
     索引行进 js/monsters.js（+ 加载器），正文行按来源分块写进 js/bestiary/<来源>.js。
     ⚠ 运行时索引项**就是**那个怪物对象：分块加载时对它 Object.assign ⇒ findMonster 的引用稳定性、
       MOD 就地编辑（gr134 教训）全不受影响。 */
  const bucket = bucketOf(m.source);
  /* 2026-10-12（片 A）：**外观覆盖表**（data.js 的 `OD.MONSTER_STYLE`）—— 手写怪改吃图鉴版后，
     专属 emoji 与中文风味文案要还回去；表里只放外观/风味，数值一个字都不来自这里。
     ⚠ 单引号要转义：正文是单引号字符串（风味里出现撇号会把生成物写坏）。 */
  const style = (OD.MONSTER_STYLE || {})[id] || {};
  const flavor = style.flavor ? String(style.flavor).replace(/'/g, "\\'") + ' ' : '';
  (idxLines[bucket] = idxLines[bucket] || []).push(
    `  { id: '${id}', name: '${m.name}', cr: '${m.cr}', tags: ['${tag}'], size: '${m.size}', source: '${m.source || 'txt'}' },`);
  (bodyLines[bucket] = bodyLines[bucket] || []).push(`  { id: '${id}',
    hp: ${m.hp}, maxHp: ${m.hp}, ac: ${m.ac}, attackBonus: ${atk}, damageDice: '${atkDice}', damageBonus: ${bonus}${multi}${actionsJson}${dmgTypes(m)},
    dex: ${m.dex}, speed: ${m.speed || 30}${m.fly ? ', fly: ' + m.fly : ''}${m.swim ? ', swim: ' + m.swim : ''}${m.climb ? ', climb: ' + m.climb : ''}${m.burrow ? ', burrow: ' + m.burrow : ''}, avatar: '${style.avatar || '👹'}', attributes: { str: ${m.str}, dex: ${m.dex}, con: ${m.con}, int: ${m.int}, wis: ${m.wis}, cha: ${m.cha} },
    desc: '${flavor}${tag} · CR ${m.cr} · ${m.attackName || '攻击'} ${atkDice}${bonus ? '+' + bonus : ''}（5E 不全书怪物图鉴提取）${actNote}' },`);
  entries.push(id);   // （entries 现在只用来计数/日志）
}

/* 2026-10-09 用户第 8 条：从召唤表的 desc（形如「微型 野兽 · CR 0 · …」）里取生物类型。
   放在模板串**外面**定义（模板串里写 \s / \u4e00 会被转义吃掉，见生成物里那次坏正则）。 */
/* ⚠ 2026-10-09 踩坑记录：这个正则**故意不写任何反斜杠** ——
   模板串 → 生成物 这条链会把 \\s / \\u4e00 之类的转义吃掉一轮（实测生成物里变成了退格字符与字面「一」，
   于是类型判定永远落到「野兽」兜底）。改用 String.fromCharCode 拼出空白类与 CJK 区间：
   空白 = 空格/制表/换行/回车/全角空格(U+3000)；CJK = U+4E00–U+9FA5。 */
const SUMMON_TYPE_RE = new RegExp('^[ ' + String.fromCharCode(9, 10, 13, 0x3000) + ']*(?:微型|超微型|小型|中型|大型|超大型|巨型)?[ ' +
  String.fromCharCode(9, 10, 13, 0x3000) + ']*([\u4e00-\u9fa5]{2,5})[ ' + String.fromCharCode(9, 10, 13, 0x3000) + ']*[·・]');

/* 2026-10-10 片 6：分块清单（按来源排序 ⇒ 产物稳定、可逐字节比对） */
const chunkList = Object.keys(bodyLines).sort();
const BESTIARY_DIR = path.join(PROJECT, 'js', 'bestiary');

const out = `/* ============================================================
   monsters.js · 5E 不全书怪物图鉴**索引 + 加载器**（2026-10-10 片 6 起拆分；勿手改，重跑 node js/tools/gen-monsters.js）
   数据源：dnd参考文件/5E 不全书_txt/怪物图鉴/（全分类 ${entries.length} 条）
   + 5eTools 官方覆盖（CSV：CR/HP/AC/六属性/速度/体型，MM 源优先；${csvCovered} 条覆盖）
   拆分（体积与池子规模解耦）：本文件 = **索引**（id/名/CR/类型/体型/来源）+ 加载器；
     正文（数值/动作/能力）按来源分块在 js/bestiary/<来源>.js —— 见 OD.loadBestiary / OD.bestiaryReady。
   ============================================================ */
(function () {
  /* 2026-10-10 片 6（大池子）：**索引**（一条怪一行轻记录）。
     ⚠ 索引项就是运行时那个怪物对象——正文块（js/bestiary/<来源>.js）加载时对它 Object.assign，
       所以 findMonster 返回的引用始终稳定、MOD 就地编辑（gr134 教训）也不受影响。
     ⚠ data.js 手写的那些（地精弓箭手/地精施法者/施法职业敌怪…）按 id 优先，索引里同 id 的不推、
       正文块也不会覆盖它们。**2026-10-12 片 A 起**：图鉴里有对应版本的内置怪（地精/狼/骷髅/巨鼠/兽人/半食人魔）
       已经删掉手写那份、改吃图鉴版 —— 这一条只为"图鉴里没有的自造内容"保留。 */
  const INDEX = [
${Object.keys(idxLines).sort().map(k => idxLines[k].join('\n')).join('\n')}
  ];
  OD.MONSTERS = OD.MONSTERS || [];
  OD.BESTIARY_PENDING = OD.BESTIARY_PENDING || {};    // { id: 1 } = 只有索引、正文还没到
  OD.BESTIARY_INDEXED = OD.BESTIARY_INDEXED || {};    // { id: 索引对象 } = 正文块允许合并的对象
  const ids = new Set(OD.MONSTERS.map(m => m.id));
  INDEX.forEach(m => {
    if (ids.has(m.id)) return;                        // 手写那份优先
    OD.MONSTERS.push(m);
    OD.BESTIARY_INDEXED[m.id] = m;
    OD.BESTIARY_PENDING[m.id] = 1;
  });
  // 召唤兽并入怪物库（遭遇可选）——图鉴优先（2026-08-25：合并从 data.js 移至此——
  // 原 data.js 内先合并抢 id，官方图鉴完整版被跳过，元素 CR 显示占位 1/4）
  /* ⚠ 2026-10-09 用户第 8 条（真机：「荒野形态点开就是所有可变的动物，里面包括了一些召唤物，巨多，
     明显不是荒野形态适用范围」）——**真凶就在下面这一行**：原实现写死「非亡灵即野兽」的标签，
     （"不是亡灵 = 野兽"）⇒ 隐形仆役（构装）/伪龙（龙）/骷髅（亡灵）/史拉蟾蝌蚪（异怪）/小仙灵（妖精）/
     泥魔蝠（元素）/菘蓝树人（植物）全都顶着 tags:['野兽'] 进了库，而荒野形态的筛选正是按 '野兽' 这个 tag 找的。
     现在按**真实类型**打标签：① 显式 d.type ② 从 desc 开头的「微型 野兽 · CR …」里取词 ③ 兜底 d.undead。
     另外把召唤表里已经写好的 fly/swim/burrow 一并带上（荒野形态的"不可飞/游"限制要用）。 */
  /* ⚠ 2026-10-09 踩坑记录：这个正则**故意不写任何反斜杠** ——
   模板串 → 生成物 这条链会把 \\s / \\u4e00 之类的转义吃掉一轮（实测生成物里变成了退格字符与字面「一」，
   于是类型判定永远落到「野兽」兜底）。改用 String.fromCharCode 拼出空白类与 CJK 区间：
   空白 = 空格/制表/换行/回车/全角空格(U+3000)；CJK = U+4E00–U+9FA5。 */
const SUMMON_TYPE_RE = new RegExp('^[ ' + String.fromCharCode(9, 10, 13, 0x3000) + ']*(?:微型|超微型|小型|中型|大型|超大型|巨型)?[ ' +
  String.fromCharCode(9, 10, 13, 0x3000) + ']*([\u4e00-\u9fa5]{2,5})[ ' + String.fromCharCode(9, 10, 13, 0x3000) + ']*[·・]');
  /* 类型词表（长的排前面，避免「超微型」被「微型」截断；「亡灵」与「不死生物」归一）。 */
  const TYPE_WORDS = ['不死生物', '亡灵', '构装', '异怪', '妖精', '元素', '植物', '天族', '邪魔', '巨人', '龙类', '龙', '怪兽', '史拉蟾', '泥怪', '精类', '野兽'];
  const normType = w => (w === '亡灵' ? '不死生物' : w === '龙' ? '龙类' : w);
  const summonTypeOf = (id, d) => {
    if (d && d.type) return String(d.type);
    /* 先在 desc 里找**已知类型词**（伪龙的「微型 龙」要落成「龙类」而不是野兽；
       亡灵骷髅要落成「不死生物」）——词表命中优先于"默认野兽"。 */
    const desc = String((d && d.desc) || '');
    for (const w of TYPE_WORDS) { if (desc.indexOf(w) >= 0) return normType(w); }
    /* ⚠ 正则必须**先从模板串外取出来**（SUMMON_TYPE_RE）：写在模板串里的话，反斜杠转义会被吃掉，
       生成出一堆坏字符类（本次实测踩到：空白类退化成字面 s、Unicode 区间下界退化成「一」）。 */
    const m = desc.match(SUMMON_TYPE_RE);
    if (m && m[1]) return normType(m[1]);
    if (d && d.undead) return '不死生物';
    if (/skeleton|zombie|undead/i.test(id)) return '不死生物';
    return '野兽';
  };
  const seen = new Set(OD.MONSTERS.map(m => m.id));
  Object.entries(OD.SUMMONS || {}).forEach(([id, d]) => {
    const tp = summonTypeOf(id, d);
    /* 2026-10-09：库里**已有同 id** 的那份（data.js 手写的基础怪：骷髅/丧尸/蜘蛛/渡鸦…）——
       原来直接 return，于是手写那份的 tags 保持原样；而手写数据里"非亡灵即野兽"的占位
       （蜘蛛=野兽 是对的，但隐形仆役被写成野兽、元素被写成野兽）不该进荒野形态列表。
       ⇒ 改成**只校正类型与速度**（别的字段一律不动，手写数值仍是权威）。 */
    if (seen.has(id)) {
      const hit = OD.MONSTERS.find(x => x.id === id);
      if (hit) {
        hit.tags = [tp];
        if (d.fly != null) hit.fly = d.fly;
        if (d.swim != null) hit.swim = d.swim;
        if (d.burrow != null) hit.burrow = d.burrow;
        if (d.undead) hit.undead = true;
      }
      return;
    }
    seen.add(id);   // 边遍历边记（原来 ids2 是**一次性快照**，同名第二份仍可能被塞进库）
    OD.MONSTERS.push({ id, name: d.name, cr: d.cr != null ? String(d.cr) : '1/4', tags: [tp],
      size: d.size || 'Medium', hp: d.hp, maxHp: d.maxHp || d.hp, ac: d.ac, attackBonus: d.attackBonus,
      damageDice: d.damageDice, damageBonus: d.damageBonus || 0, dex: d.dex, avatar: d.avatar,
      speed: d.speed || 30, fly: d.fly || null, swim: d.swim || null, burrow: d.burrow || null,
      undead: !!d.undead, proneImmune: !!d.proneImmune,
      attributes: { str: d.str || 10, dex: d.dex || 10, con: d.con || 10, int: d.int || 10, wis: d.wis || 10, cha: d.cha || 10 },
      desc: '（召唤兽并入怪物库，可作遭遇）' + (d.desc || '') });
  });
})();

/* ============================================================
   分块加载器（2026-10-10 片 6）
   ------------------------------------------------------------------
   正文按来源分块住在 js/bestiary/<来源>.js。加载方式**必须能在 file:// 下工作**：
   不用 fetch / import（file:// 会被 CORS 挡），改用 <script> 注入（与 index.html 同一条路）。
   默认策略是**急切**：index.html 把这些块按序列成 <script>（同步、与拆分前的时序完全一致）；
   要切"按需"只做两件事：删掉 index.html 里的分块标签 + 打开开关 od.bestiary.lazy。
   没加载就用到 ⇒ findMonster 会记一笔（OD.bestiaryMisses）并 console.warn，**不静默**。
   ============================================================ */
(function () {
  const CHUNKS = [${chunkList.map(c => "'" + c + "'").join(', ')}];
  OD.BESTIARY_CHUNKS = CHUNKS;
  /* 2026-10-18：补充包注册（2014 怪物 / 模组包）。
     只 push 索引与 chunk 清单；正文仍由 js/bestiary/<source>.js 对同一对象 Object.assign。
     生成物勿手改——本段在 gen-monsters.js 里，重跑生成器会保留。 */
  OD.registerBestiary = function (records, chunkKeys) {
    const list = Array.isArray(records) ? records : [];
    OD.MONSTERS = OD.MONSTERS || [];
    OD.BESTIARY_PENDING = OD.BESTIARY_PENDING || {};
    OD.BESTIARY_INDEXED = OD.BESTIARY_INDEXED || {};
    const have = new Set(OD.MONSTERS.map(function (m) { return m && m.id; }));
    let n = 0;
    list.forEach(function (m) {
      if (!m || !m.id || have.has(m.id)) return;
      have.add(m.id);
      OD.MONSTERS.push(m);
      OD.BESTIARY_INDEXED[m.id] = m;
      OD.BESTIARY_PENDING[m.id] = 1;
      n++;
    });
    (Array.isArray(chunkKeys) ? chunkKeys : []).forEach(function (k) {
      if (k && CHUNKS.indexOf(k) < 0) CHUNKS.push(k);
    });
    return n;
  };
  OD.BESTIARY_LOADED = OD.BESTIARY_LOADED || {};
  OD.bestiaryMisses = OD.bestiaryMisses || [];
  const inflight = {};
  /** 版本串 = 页面里最后一个带 ?v= 的脚本（与 app.js 的 syncVerTag 同一口径） */
  function verQuery() {
    try {
      const tags = document.querySelectorAll('script[src*="?v="]');
      const last = tags[tags.length - 1];
      /* ⚠ 用**字符类**写问号：模板串 → 生成物 这条链会吃掉一层转义（\? 会变成 ?、正则当场报错
         "Nothing to repeat"）——这正是本文件里反复记过的那类坑（见 SUMMON_TYPE_RE 的注释）。 */
      const m = last && String(last.getAttribute('src') || '').match(/[?]v=([0-9a-z]+)/);
      return m ? '?v=' + m[1] : '';
    } catch (e) { return ''; }
  }
  /** 命中"只有索引、正文还没到"的怪 ⇒ 记一笔（同一个 id 只提醒一次）。findMonster 会调它。 */
  OD.bestiaryNote = function (m) {
    if (!m || !m.id || !OD.BESTIARY_PENDING || !OD.BESTIARY_PENDING[m.id]) return false;
    if (OD.bestiaryMisses.indexOf(m.id) < 0) {
      OD.bestiaryMisses.push(m.id);
      try {
        console.warn('⚠ 怪物正文尚未加载：' + m.name + '（' + m.id + '，来源 ' + (m.source || '?') +
          '）—— 调 OD.loadBestiary(来源) 或 await OD.bestiaryReady()；该条目前只有索引字段');
      } catch (e) { /* 无 console 的环境忽略 */ }
    }
    return true;
  };
  OD.loadBestiary = function (src) {
    const key = String(src == null ? '' : src).toLowerCase();
    if (!key) return OD.bestiaryReady();
    if (OD.BESTIARY_LOADED[key]) return Promise.resolve(false);
    if (inflight[key]) return inflight[key];
    inflight[key] = new Promise(function (resolve) {
      if (typeof document === 'undefined' || !document.createElement) {   // Node：块已被 require 进来
        OD.BESTIARY_LOADED[key] = true; resolve(false); return;
      }
      const el = document.createElement('script');
      el.src = 'js/bestiary/' + key + '.js' + verQuery();
      el.onload = function () { OD.BESTIARY_LOADED[key] = true; resolve(true); };
      el.onerror = function () {
        OD.BESTIARY_LOADED[key] = true;   // 记成"已处理"，免得每次调用都重试同一个坏块
        try { console.warn('⚠ 怪物正文块加载失败：' + key); } catch (e) {}
        resolve(false);
      };
      (document.head || document.body || document.documentElement).appendChild(el);
    });
    return inflight[key];
  };
  /** 全部正文就绪（供可异步的入口 await；同步入口靠"默认急切"保证） */
  OD.bestiaryReady = function () { return Promise.all(CHUNKS.map(function (c) { return OD.loadBestiary(c); })); };
})();
`;
/* Node 侧自愈（2026-10-10 片 3）：本文件里的动作是**引用式**（{ref:'act-claw', …}），要经
   `OD.resolveAbilities` 物化才读得到名字/数值；而 OD.ACTIONS / OD.ABILITIES 住在 js/actions.js /
   js/abilities.js 里。浏览器按 index.html 的脚本顺序加载它们；**Node harness（js/test/*、js/tools/*）
   各有各的 require 清单，漏加载不会报错、只会让怪物动作静默消失**（实测踩过：verify-actions 的
   "动作技能:" 打印成空、AI 可行动作数掉到 3）。⇒ 在 Node 里补一次（浏览器里没有 require，不执行）。 */
/* ⚠ `out` 是 const（生成的整份源码）——只能用拼接，不能 `out +=`（那会 TypeError：Assignment to constant variable）。 */
const NODE_SELF_LOAD = `
if (typeof require === 'function' && typeof module !== 'undefined') {
  try { require('./actions.js'); require('./abilities.js'); } catch (e) { /* 生成器跑的时候这两个文件可能还没写出来 */ }
  /* 片 6：正文分块在 Node 侧**自己 require**（浏览器由 index.html 的 <script> 负责）——
     这样 js/test/*、js/tools/* 那一堆 harness **一行都不用改**（它们只会 require monsters.js）。 */
  (OD.BESTIARY_CHUNKS || []).forEach(function (c) {
    try { require('./bestiary/' + c + '.js'); } catch (e) { console.warn('⚠ 正文块没加载：' + c, e && e.message); }
  });
}
`;
fs.writeFileSync(OUT, out + NODE_SELF_LOAD);
console.log('已生成', OUT, entries.length, '条');

/* ---------------- 正文分块落盘（2026-10-10 片 6） ---------------- */
fs.mkdirSync(BESTIARY_DIR, { recursive: true });
const wrote = [];
chunkList.forEach(k => {
  const body = bodyLines[k] || [];
  const lines = [
    '/* ============================================================',
    '   bestiary/' + k + '.js · 怪物正文块（来源 ' + k + '，' + body.length + ' 条）—— **生成物勿手改**',
    '   重跑：node js/tools/gen-monsters.js｜按需加载：OD.loadBestiary(\'' + k + '\')',
    '   ⚠ 只对索引里那些对象做**就地** Object.assign（同一对象 ⇒ findMonster 引用稳定、MOD 就地编辑不受影响）；',
    '     手写怪（data.js 内置 15 只）与索引里没有的 id 一律**不塞第二份**，只记进 OD.BESTIARY_SKIPPED。',
    '   ============================================================ */',
    '(function () {',
    '  const BODY = [',
    body.join('\n'),
    '  ];',
    '  const at = OD.BESTIARY_INDEXED || {};',
    '  BODY.forEach(function (b) {',
    '    const t = at[b.id];',
    '    if (t) { Object.assign(t, b); if (OD.BESTIARY_PENDING) delete OD.BESTIARY_PENDING[b.id]; return; }',
    '    (OD.BESTIARY_SKIPPED = OD.BESTIARY_SKIPPED || []).push(b.id);',
    '  });',
    '  OD.BESTIARY_LOADED = OD.BESTIARY_LOADED || {};',
    '  OD.BESTIARY_LOADED[\'' + k + '\'] = true;',
    '})();',
    ''
  ];
  fs.writeFileSync(path.join(BESTIARY_DIR, k + '.js'), lines.join('\n'));
  wrote.push(k + '(' + body.length + ')');
});
/* 2026-10-12：**index.html 的分块标签要跟产物对上** —— 生成器不手改 index.html（脚本顺序是人工维护的），
   但"这一轮没生成这个块、html 里却还挂着标签"会变成 404（`dom-load.test.js` 会抓到，报的正是 ENOENT）。
   这里只**响亮提醒**，让人去删那一行——静默留着才是最坏的结果。 */
(function () {
  const html = path.join(PROJECT, 'index.html');
  if (!fs.existsSync(html)) return;
  const src = fs.readFileSync(html, 'utf8');
  const tagged = (src.match(/js\/bestiary\/([a-z0-9-]+)\.js/g) || []).map(x => x.replace(/^js\/bestiary\//, '').replace(/\.js$/, ''));
  const stale = tagged.filter(k => chunkList.indexOf(k) < 0);
  const missing = chunkList.filter(k => tagged.indexOf(k) < 0);
  if (stale.length) console.log('⚠ index.html 里还挂着这一轮**没生成**的分块标签：' + stale.join(' · ') + ' —— 请删掉对应 <script> 行（否则 404）');
  if (missing.length) console.log('⚠ 这一轮生成了分块但 index.html 里**没有**标签：' + missing.join(' · ') + ' —— 请补一行 <script>');
})();
/* 清掉上一轮留下、这一轮已经不存在的块（避免孤儿文件被 index.html 手工加回去） */
fs.readdirSync(BESTIARY_DIR).filter(f => /\.js$/.test(f) && chunkList.indexOf(f.replace(/\.js$/, '')) < 0)
  .forEach(f => { fs.unlinkSync(path.join(BESTIARY_DIR, f)); console.log('🧹 清掉旧块', f); });
console.log('已生成 js/bestiary/：' + wrote.join(' · '));

/* ==================================================================================
   动作库 / 能力库落盘（片 2 的 emit = **唯一写盘口**）+ 锚点自检
   ⚠ 这一步必须在 monsters.js 写完之后：两个产物来自同一次解析（库由数据自然生长）。
   ================================================================================== */
const libCount = genActions.emit({ actions: LIB.actions, abilities: LIB.abilities },
  { extra: '（种子 ' + SEEDS.actions.length + ' 动作 / ' + SEEDS.abilities.length + ' 能力 + 图鉴生长）' });

const has = (m, re) => (m.abilities || []).some(x => re.test(x.ref || ''));
const nImmune = builtMons.filter(m => (m.immuneTags || []).length).length;
const nActs = builtMons.filter(m => (m.actions || []).length).length;
const nLegend = builtMons.filter(m => (m.legendaryActionList || []).length).length;
const nCast = builtMons.filter(m => (m.spellPlan || '').length).length;
const uniq = a => Array.from(new Set(a));
console.log('---- 片 3 锚点 ----');
console.log('传奇抗性 ≥30（原文 34）      ：' + builtMons.filter(m => m.legendaryResistance).length);
console.log('魔法抗性 ≥50（原文 60）      ：' + builtMons.filter(m => has(m, /magic-resistance/)).length);
console.log('传奇动作块 ≥70（原文 84）    ：' + nLegend + '（条目数 ' + builtMons.reduce((s, m) => s + (m.legendaryActionList || []).length, 0) + '）');
console.log('状态免疫非空 ≥120（原为 0）  ：' + nImmune + '，词表外值 ' + uniq(unknownTags).length + (unknownTags.length ? ' → ' + uniq(unknownTags).join('、') : ''));
console.log('有具名动作（原 338 / 空 88） ：' + nActs + '，空 ' + (builtMons.length - nActs));
console.log('施法块 ' + nCast + '｜伤害类型词表外值 ' + uniq(dmgUnknown).length + (dmgUnknown.length ? ' → ' + uniq(dmgUnknown).join('、') : ''));
/* 施法块里没匹配到**战斗技能**的法术名：多半是纯工具法术（光亮术/法师之手/侦测魔法/异界传送…）——
   它们本来就不该硬造成战斗技能，只进 spellPlan 原文（面板/LLM 看得到，技能条里不出现）。 */
console.log('施法块里未战斗化的法术名 ' + uniq(castUnknown).length + (castUnknown.length ? ' → ' + uniq(castUnknown).slice(0, 30).join('、') : ''));
