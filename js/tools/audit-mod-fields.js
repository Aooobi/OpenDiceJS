/* ============================================================
   audit-mod-fields.js · MOD 字段覆盖审计（2026-10-06 新增，Phase 0）
   ------------------------------------------------------------------
   回答一个问题：**模型里标了「引擎认」的字段，引擎真的读了吗？**
   背景：`js/mod-data.js` 的 MODEL 给每个叶子标了 engine: on/partial/off，
   但那是**人工维护**的；`db-panel.test.js` 的「表达力闭合」只保证「官方数据能被表达」，
   **不保证引擎读**。两边一漂，就会出现「面板上写着已实现、实际写了不生效」。
   
   做法：遍历 MODEL 每个叶子 → 取路径上第一个**非噪声**键做 token →
   在引擎源码里找带词边界的出现 → 分三桶：
     ① 标 on 且有消费点      （正确）
     ② 标 on 却零消费点      （**写了不生效** ← 真问题）
     ③ 标 off/partial 却有消费点（**漏标 / 已实现未标**）
   
   用法：
     node js/tools/audit-mod-fields.js            # 打印三桶（含证据行）
     node js/tools/audit-mod-fields.js --check     # ②③ 非空 ⇒ exit 1（给守卫用）
     node js/tools/audit-mod-fields.js --md        # 打印 markdown 覆盖表
   
   ⚠ 这是**账本**不是判据：token 命中可能是同名的别处代码，所以每桶都带 file:line 证据行，
     由人核一遍再改标记（Phase 0 的产出就是这张核对过的表）。
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');

global.window = global;
global.OD = {};
require(path.join(ROOT, 'js', 'mod-data.js'));
const MODEL = global.OD.modData.MODEL;

/* ⚠ 只扫**逻辑文件**：`data.js` 是**数据**（官方法术库里当然有 `school:`/`races:` 这些键），
   把它算成消费点会造出一堆假阳性（实测：school / appliesTo.races / triggers.type 三条都是这么来的）。 */
const ENGINE_FILES = ['js/combat-core.js', 'js/battle.js', 'js/game.js', 'js/store.js'];
/* 已核实过的假阳性（同名但不相干的代码）——写死在这里，避免每次都要人重新判一遍 */
const KNOWN_FP = {
  /* ⚠ 2026-10-06：'aura' 这条假阳性**已摘掉** —— aura（跟随光环）真落地了（derive 投影成 groundFx + battle.js
     每回合按 branchBy 结算），`.aura` 现在是**真消费点**。圣武士那条走 auraProtection/auraRange，
     `\.aura\b` 不会命中它（后面紧跟字母，没有词边界）⇒ 留着反而会把真证据挡掉、报成"标 on 却零消费点"。 */
  'segments': 'combat-core 的同名局部变量（wall.segments 已改 partial：视觉做了、几何走 crossWall）',
};
/* 已人工核实过的 ② 桶条目：**不是缺口**（消费点在 data.js 的逻辑段 / 由 derive 投影到引擎字段 / 标记用途） */
const REVIEWED = {
  'extraSkills': '真消费点 = data.js:4551 `(u.extraSkills||[]).forEach(add)`（data.js 里也有逻辑段，本轮已排除该文件）',
  /* 2026-10-10 片 3：动作/能力两层（引用式 + 能力库）的**真消费点在 data.js 的解析层**
     （OD.resolveAbilities：实参物化 / abilities → stamps / ref 物化）——data.js 按上面的注释被排除在
     ENGINE_FILES 之外，所以这三条只能人工核。片 4 会把 stamps 接到 battle.js 的 toCombatant 上。 */
  'abilities': '真消费点 = data.js OD.resolveAbilities（abilities → traits/legendary/stamps）+ 片 4 的 toCombatant 盖章',
  'ref': '动作/能力的**模板引用指针**：由 data.js OD.resolveAbilities 读 ref 物化成内联动作（ENGINE_FILES 不含 data.js）',
  /* 2026-10-12（怪物规模化自检 L1）：动作 → 技能的转换整体收口到 data.js 的 `OD.monsterSkillsOf`
     （battle.js 两处调用点都改调它）⇒ `actions.area` 的真消费点随之落在 data.js，
     而 ENGINE_FILES 按设计不含 data.js ⇒ 人工核：`a.area ? 'area' : 'unit'`。 */
  'area': '真消费点 = data.js OD.monsterSkillsOf（豁免型动作按 a.area 决定 target = area/unit）—— L1 收口后 battle.js 不再持有该映射',
  'legendaryActionList': '展示/LLM 用（面板"传奇动作清单"）；引擎侧的池走 legendaryActions（片 4 消费）',
  'canThrow': '投掷判据唯一读口 = data.js 的 OD.canThrow（buildSkills 调它），ENGINE_FILES 不含 data.js ⇒ 人工核；证据 = data.js OD.canThrow + 11 条 canThrow 断言（action-model 套件）',
  /* 2026-10-10 片 5：动作/能力**模板层**的三个字段——真消费点是 data.js 的 OD.resolveAbilities
     （按 (中文名, kind) 匹配 templates、把 def 当缺省实参物化、用 params 决定写哪些实参），
     而 ENGINE_FILES 按设计不含 data.js（那里是数据 + 解析层，不是结算层）⇒ 人工核。 */
  'kinds': '动作模板的"适用方式"：data.js OD.resolveAbilities 按 (中文名, kind) 匹配模板时读它',
  'params': '实参名清单：data.js OD.resolveAbilities 物化时据此决定"哪些实参该跟着模板走"',
  'def': '模板缺省实参：data.js OD.resolveAbilities 物化的基准（实例没写的实参全跟它）',
  'spellDc': 'derive() 投影成 rec.spellDc，由 data.js 的 OD.spellFx 读、battle.js:1631 消费（fx.spellDc 是表单层）',
  'durationRounds': '投影型：derive() 把它撑到 groundFx.duration / wall.duration，引擎读的是投影后的字段',
  'discipline': '标记型（data.js:4001 自注「便于反查/测试」），引擎按设计不读',
  'branchBy': '**同名两个字段**：① 效果与触发.aura.branchBy（光环按类型分支）2026-10-06 **已实现**（投影成 groundFx.aura，battle.js 每回合结算）⇒ 该支已翻 on；② 判定与结算.branchBy（技能级"按目标分支结算"）**仍未实现**，只是 token 撞名 ⇒ 记入已核，不算漏标'
};
/* 计划内待做（不判红，但每次都会打印出来提醒） */
const PENDING = {
  'attrRules': 'Phase 1.5 条件免疫 appliesTo 的 attrRules 子表（计划内）',
  /* saveAdvantage 已于 2026-10-06 落地（口径题②：**按 tag**）⇒ 从待做表摘掉（消费点 = combat-core 的 _formSaveAdvantage） */
  'resolution': 'DSL 层字段（kind 等）——消费点在 `mod-data.derive()` 的投影里，不在引擎文件里（Phase 4 逐条精确化）',
  'followCaster': '同上：derive() 把它投影成 `groundFx.follow`（引擎读的是后者，见 battle.js 的 tickFxDuration）',
  'light': '生产侧已接（`summonUnit` 把 sm.light 带到单位上，battle.js:4606）；消费侧（render 画光圈）未做 ⇒ 仍标 off，不算漏标（Phase 2 剩余）',
  /* 2026-10-10 片 3：图鉴新解析出来的两个字段，消费点落在**片 4**（同一轮工作，先记账） */
  'legendaryActions': '片 4 落地：combat-core 传奇动作池（每轮回满 + canUseLegendary/useLegendary）',
  'legendaryResistance': '片 4 落地：_resolveSave 失败路径改判成功（仅怪物 AI 自动 + 日志）',
};
/* 去注释后再找证据：注释里写个字段名不算「引擎读了它」（实测：`wall.minLength` 就因为一句注释被判成已实现） */
function stripComments(s) {
  /* ⚠ 块注释要**保留换行数**（用同数量的 \n 顶替），否则后面所有行号都会前移 ——
     实测第一版就因此报出一堆错位的证据行（`school` 指到 `tetherOn` 那种）。 */
  return s.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}
const SRC = ENGINE_FILES.map(f => ({ f: f, t: stripComments(fs.readFileSync(path.join(ROOT, f), 'utf8')) }));

/* 噪声键：这些词在引擎里到处都是，不能当消费点证据 —— 取路径上第一个**非噪声**键当 token */
const NOISE = new Set(['id', 'name', 'type', 'tags', 'duration', 'dice', 'dc', 'level', 'range', 'radius',
  'count', 'amount', 'bonus', 'min', 'max', 'stat', 'stats', 'note', 'value', 'key', 'op', 'icon', 'color',
  'text', 'kind', 'mode', 'shape', 'origin', 'target', 'category', 'desc', 'save', 'wall', 'line', 'cone',
  'groundFx', 'summon', 'zap', 'upcast', 'sustain', 'sustained', 'concentration', 'cls', 'heal', 'push', 'pull']);

/* token 必须是**代码标识符样子**的键（中文分组名/标签不能当 token，否则必然零命中 ⇒ 假红） */
const IDENT = /^[A-Za-z_$][\w$]*$/;
function tokenOf(parts) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (!IDENT.test(p) || NOISE.has(p)) continue;
    return p;
  }
  return null;
}
/* 证据形态：`.tok`（属性读取）/ `tok:`（对象键）/ `tok =`（赋值）—— 光出现这个词不算 */
function evidence(tok) {
  if (KNOWN_FP[tok]) return null;   // 已核实的假阳性：不算消费点
  const t = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('\\.' + t + '\\b|\\b' + t + '\\s*[:=]');
  for (const s of SRC) {
    const m = re.exec(s.t);
    if (m) {
      const line = s.t.slice(0, m.index).split('\n').length;
      return s.f + ':' + line;
    }
  }
  return null;
}
const leaves = [];
function walk(kind, fields, parts) {
  (fields || []).forEach(f => {
    const p = parts.concat(f.k);
    if (f.type === 'sub' || f.type === 'rows') { walk(kind, f.fields, p); return; }
    leaves.push({ kind: kind, path: p.join('.'), label: f.label || f.k, engine: f.engine || 'on' });
  });
}
Object.keys(MODEL).forEach(kind => {
  /* ⚠ MODEL.spell / monster / item 是**分组数组本身**（`[{id,label,fields}]`），不是 {groups:[]} */
  const M = MODEL[kind];
  const groups = Array.isArray(M) ? M : ((M && M.groups) || []);
  groups.forEach(g => walk(kind, g.fields, [g.k || g.label]));
});

const b1 = [], b2 = [], b3 = [], bna = [], br = [], bp = [], skip = [];   // ① 正确 ② 标 on 零消费点 ③ 标 off 却有消费点
leaves.forEach(L => {
  const tok = tokenOf(L.path.split('.'));
  if (!tok) { L.tok = null; skip.push(L); return; }
  L.tok = tok;
  L.ev = evidence(tok);
  if (L.engine === 'on') {
    if (L.ev) b1.push(L);
    else if (REVIEWED[L.tok] || PENDING[L.tok]) (PENDING[L.tok] ? bp : br).push(L);   // 已核 / 计划内：不算缺口
    else b2.push(L);
  }
  else if (L.engine === 'n/a') bna.push(L);          // 不参与判定：既不算缺口也不进 ②③
  else if (L.ev && !REVIEWED[L.tok]) b3.push(L);   // 已核过的（如「生产侧已接、消费侧未做」）不再判红
});
const b3real = b3;

let bad = 0;   // --check 的判定累计（在 else 分支里算，避免作用域越界——第一版就踩了 ReferenceError）
const args = process.argv.slice(2);
if (args.indexOf('--md') !== -1) {
  console.log('| 类型 | 字段 | 标记 | 消费点证据 |');
  console.log('|---|---|---|---|');
  leaves.forEach(L => console.log('| ' + L.kind + ' | `' + L.path + '` | ' + L.engine + ' | ' + (L.ev || '—') + ' |'));
} else {
  console.log('MOD 字段审计：叶子 ' + leaves.length + '（法术/怪物/物品）｜无法判定 token ' + skip.length);
  console.log('① 标 on 且有消费点      ：' + b1.length);
  /* ② 里扣除**已人工核实**（REVIEWED）与**计划内待做**（PENDING）的条目 —— 守卫只抓「新漂移」，
     已核过的账不重复报红，但要单独打印出来（不隐藏）。 */
  const b2g = b2.filter(L => !REVIEWED[L.tok] && !PENDING[L.tok]);
  const b2p = b2.filter(L => PENDING[L.tok]);
  const b2r = b2.filter(L => REVIEWED[L.tok]);
  bad = b2g.length + b3real.length;
  console.log('② 标 on 却**零消费点**（未核）：' + b2g.length + (b2g.length ? '  ← 写了不生效，逐条核' : ''));
  b2g.forEach(L => console.log('     [' + L.kind + '] ' + L.path + '  (' + L.label + ')'));
  if (b2p.length) { console.log('②b 计划内待做：' + b2p.length); b2p.forEach(L => console.log('     计划内 ' + L.path + ' —— ' + PENDING[L.tok])); }
  if (b2r.length) { console.log('②c 已人工核实（非缺口）：' + b2r.length); b2r.forEach(L => console.log('     已核 ' + L.path + ' —— ' + REVIEWED[L.tok])); }
  console.log('③ 标 off/partial 却有消费点：' + b3real.length + (b3real.length ? '  ← 漏标/已实现未标，逐条核' : ''));
  b3real.forEach(L => console.log('     [' + L.kind + '] ' + L.path + '  (' + L.label + ') 标记=' + L.engine + '  证据=' + L.ev));
  if (skip.length) {
    console.log('④ 无法判定（路径全是噪声键）：' + skip.length);
    skip.forEach(L => console.log('     [' + L.kind + '] ' + L.path));
  }
}
if (args.indexOf('--check') !== -1 && bad) process.exit(1);