/* ============================================================
   gen-actions.js · 动作库 / 能力库生成器（2026-10-10，能力层计划片 2）
   ------------------------------------------------------------------
   输入：js/tools/catalog/actions.json   +  js/tools/catalog/abilities.json（**手写**种子）
   输出：js/actions.js（OD.ACTIONS）      +  js/abilities.js（OD.ABILITIES）

   为什么把 emit() 单独导出：片 3 起 gen-monsters.js 解析图鉴时会**边解析边生长**动作/能力库，
   最后要写的就是这两个文件 —— 两个写者写同一个生成物必然互相覆盖（项目第一铁律：生成物禁止手改、
   每个生成物只有一个生成器）。所以**写文件的实现只有这一份**：
     · 独立跑：node js/tools/gen-actions.js          （只种子）
     · 片 3 起：gen-monsters.js require 本文件，把生长后的库交给 emit() 一起写
   跑法：node js/tools/gen-actions.js     （exit 1 = 硬错误：id 重复 / 库为空）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const CATALOG = path.join(__dirname, 'catalog');
const OUT_ACTIONS = path.join(ROOT, 'js', 'actions.js');
const OUT_ABILITIES = path.join(ROOT, 'js', 'abilities.js');

/** 伤害类型词表（与 data.js 的 OD.DMG_TYPES / mod-data 的 OPT.dmgType 同源；这里只做生成期校验） */
const DMG_TYPES = ['钝击', '穿刺', '挥砍', '强酸', '寒冷', '火焰', '力场', '闪电', '黯蚀', '毒素', '光耀', '雷鸣', '心灵'];
/** 能力能投影的引擎字段（effects 里写别的 = 写了不生效 ⇒ 生成期就要看见，别等审计工具） */
const STAMP_KEYS = ['multiAttack', 'legendaryActions', 'legendaryResistance', 'saveAdvantage', 'immuneTags', 'immuneTypes', 'modes', 'spellPlan'];
/** def 里允许出现、但不属于「实参」的结构键（锥形/范围/次数/充能等，与 monster.actions 既有形状一致） */
const STRUCT_KEYS = ['cone', 'area', 'half', 'shape', 'radius', 'recharge', 'uses', 'skill', 'range', 'reach', 'dmgType'];

function readJson(p, what) {
  if (!fs.existsSync(p)) throw new Error('缺少' + what + '：' + p);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}
/** 读两个 JSON 种子 → { actions, abilities }（不写盘、不做生长） */
function loadSeeds() {
  const a = readJson(path.join(CATALOG, 'actions.json'), '动作种子');
  const b = readJson(path.join(CATALOG, 'abilities.json'), '能力种子');
  return { actions: a.actions || [], abilities: b.abilities || [] };
}
/** 静态校验：返回 { errors, warn } —— errors 非空 ⇒ 不写盘（避免把坏数据落成生成物） */
function validate(lib) {
  const errors = [], warn = [];
  ['actions', 'abilities'].forEach(k => { if (!lib[k] || !lib[k].length) errors.push(k + ' 为空'); });
  const dup = (list, k) => {
    const seen = new Set();
    (list || []).forEach(x => {
      if (!x || !x.id) { errors.push(k + ' 里有条目缺 id'); return; }
      if (seen.has(x.id)) errors.push(k + ' id 重复：' + x.id);
      seen.add(x.id);
      if (!x.name) warn.push(k + ' ' + x.id + ' 缺中文名');
    });
  };
  dup(lib.actions, 'action');
  dup(lib.abilities, 'ability');
  (lib.actions || []).forEach(a => {
    if (!a.kinds || !a.kinds.length) warn.push('动作 ' + a.id + ' 没写 kinds');
    Object.keys(a.def || {}).forEach(k => {
      if ((a.params || []).indexOf(k) < 0 && STRUCT_KEYS.indexOf(k) < 0) warn.push('动作 ' + a.id + ' 的 def.' + k + ' 既不在 params 也不是结构键');
    });
    const d = (a.def || {}).dmgType;
    if (d && DMG_TYPES.indexOf(d) < 0) warn.push('动作 ' + a.id + ' 的伤害类型不在词表里：' + d);
  });
  (lib.abilities || []).forEach(b => {
    Object.keys(b.effects || {}).forEach(k => {
      if (STAMP_KEYS.indexOf(k) < 0) warn.push('能力 ' + b.id + ' 的 effects.' + k + ' 不在引擎能消费的字段里（写了不生效）');
    });
  });
  return { errors: errors, warn: warn };
}

const HEAD_ACTIONS = `/* ============================================================
   actions.js · 动作库（**模板层**，生成物勿手改 —— 重跑 node js/tools/gen-actions.js）
   数据源：js/tools/catalog/actions.json（手写种子）`;
const HEAD_ACTIONS2 = `   模型：{ id, name, en, kinds, params, def, mech, source, note, ext }
     · kinds  = 这只怪可能用哪种方式用同名动作（一只怪近战/远程都能用同名动作 ⇒ 数组）
     · params = 模板要的**实参名**；def = 缺省值
     · mech   = 与引擎机制的挂接说明（kind: melee/ranged/save/spell；施法类带 skill）
   实例层（怪物/NPC/玩家）：{ ref:'act-bite', hit:7, dice:'2d6', bonus:4, dmgType:'穿刺' }
     ⇒ 由 OD.resolveAbilities() 物化成**今天 toCombatant/buildEnemies 吃的那套内联形状**（引擎零改动）
   改模板会批量影响所有**没覆盖该实参**的实例（覆盖过的记在 __overridden，面板可一键恢复）。
   ============================================================ */`;

const HEAD_ABILITIES = `/* ============================================================
   abilities.js · 能力库（特质/传奇/反应/附赠/施法/多重攻击，生成物勿手改 —— 重跑 node js/tools/gen-actions.js）
   数据源：js/tools/catalog/abilities.json（手写种子）`;
const HEAD_ABILITIES2 = `   模型：{ id, name, en, kind, params, def, effects, desc, source, note, ext }
     · kind    = trait | legendary | reaction | bonus | spell | multiattack
     · effects = **引擎能消费**的那几个字段（saveAdvantage / legendaryResistance / legendaryActions /
                 multiAttack / immuneTags / immuneTypes / modes / spellPlan）；写了别的值 = 写了不生效
                 （生成期就会打印告警，别指望审计工具兜）
   实例层：{ ref:'ab-legendary-resistance', uses:3 }（或直接字符串 'ab-magic-resistance'）
   ============================================================ */`;

/** 生成 js/actions.js 的源码 */
function srcActions(list) {
  return HEAD_ACTIONS + '\n' + HEAD_ACTIONS2 + '\n' +
    '(function () {\n  const SEED = [\n' +
    list.map(a => '  ' + JSON.stringify(a) + ',').join('\n') + '\n  ];\n' +
    '  /* 与 MOD 动作库合并（同 id 以先到的为准——官方/种子优先，别被 MOD 顶掉） */\n' +
    '  OD.ACTIONS = OD.ACTIONS || [];\n' +
    '  const ids = new Set(OD.ACTIONS.map(a => a.id));\n' +
    '  SEED.forEach(a => { if (!ids.has(a.id)) OD.ACTIONS.push(a); });\n' +
    '})();\n';
}
function srcAbilities(list) {
  return HEAD_ABILITIES + '\n' + HEAD_ABILITIES2 + '\n' +
    '(function () {\n  const SEED = [\n' +
    list.map(a => '  ' + JSON.stringify(a) + ',').join('\n') + '\n  ];\n' +
    '  OD.ABILITIES = OD.ABILITIES || [];\n' +
    '  const ids = new Set(OD.ABILITIES.map(a => a.id));\n' +
    '  SEED.forEach(a => { if (!ids.has(a.id)) OD.ABILITIES.push(a); });\n' +
    '})();\n';
}
/** 唯一的写盘口：种子库 / 生长后的库都由它落盘（片 3 会带着更大的库再调一次） */
function emit(lib, opts) {
  const o = opts || {};
  const v = validate(lib);
  v.warn.forEach(w => console.log('⚠ ' + w));
  if (v.errors.length) {
    v.errors.forEach(e => console.error('✗ ' + e));
    throw new Error('动作/能力库校验失败（' + v.errors.length + ' 条硬错误）');
  }
  fs.writeFileSync(OUT_ACTIONS, srcActions(lib.actions));
  fs.writeFileSync(OUT_ABILITIES, srcAbilities(lib.abilities));
  console.log('已生成 ' + path.relative(ROOT, OUT_ACTIONS) + '：动作模板 ' + lib.actions.length + ' 条');
  console.log('已生成 ' + path.relative(ROOT, OUT_ABILITIES) + '：能力模板 ' + lib.abilities.length + ' 条');
  if (o.extra) console.log(o.extra);
  return { actions: lib.actions.length, abilities: lib.abilities.length };
}

module.exports = { ROOT: ROOT, CATALOG: CATALOG, DMG_TYPES: DMG_TYPES, STAMP_KEYS: STAMP_KEYS, readJson: readJson, loadSeeds: loadSeeds, validate: validate, emit: emit };

if (require.main === module) {
  const seeds = loadSeeds();
  emit(seeds, { extra: '（片 3 起本文件与 gen-monsters.js 共用 emit()：库会由图鉴解析一起生长）' });
}
