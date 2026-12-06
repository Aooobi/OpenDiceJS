/* ============================================================
   smoke-monsters.js · 怪物「能不能用」零 DOM 冒烟（2026-10-12 怪物规模化自检 L2）
   ------------------------------------------------------------------
   回答一个问题：**几千只怪，能不能在没有人点的情况下逐只验完？**
   （用户 2026-10-11：「后续我们引入几千个怪物，这个我手测是不可能测完的，
     你得考虑到设计模式和测试用例下，只要你一个人就能完成测试才行」）

   做法：每只怪开一场**标准仗**（怪 vs 标准假人 HP30/AC15/不还手），走引擎自己的路径：
     · 技能表 = OD.buildSkills(m) + OD.monsterSkillsOf(m)（唯一真源）+ 施法怪的同款 scrollCast/次数映射
     · 骰子 = 种子 LCG（seed = hash32(怪 id)）⇒ **同一只怪每次结果一致**，可复现、不耗尽
     · 零 DOM、零网络、零依赖 —— Node 直跑，速度与怪物数线性

   硬失败（exit 1）：
     A 可用性：actions 非空却**一条技能都转换不出来**（"抽出来但引擎吃不到"，史拉蟾那类）；
               以及整张技能表里挑不出任何 AI 可用动作（兜底网，含通用动作）
     B 可施放：每条 unit/area 技能都能 performSkill（不抛、不被拒）——资源（recharge/uses）清零后测「能不能结算」
     C 有产出：有伤害/豁免/攻击/效果/治疗类载荷的技能必须产出实质结果（抓空壳）
     D 回合推进：整场仗能推进到结束或回合上限（不死循环、不卡住）
   警告（只统计不失败）：数值可疑 / 引用了不存在的技能 id / 同名动作去重发生过

   跑法：
     node js/tools/smoke-monsters.js                 # 全库（默认）
     node js/tools/smoke-monsters.js --limit 50      # 抽样前 50 只
     node js/tools/smoke-monsters.js --only 青年红龙  # 单查（名字或 id 模糊匹配）
     node js/tools/smoke-monsters.js --rounds 20     # 每场最多推 20 轮（默认 10）
     node js/tools/smoke-monsters.js --json          # 只打 JSON 报表（给脚本/agent 消费）
     node js/tools/smoke-monsters.js --self-test     # 自检：注入 3 个坏样本，断言工具真的会报出来
   退出码：硬失败 > 0 或自检未通过 ⇒ 1。
   ============================================================ */
'use strict';
const path = require('path');
const PROJECT = path.resolve(__dirname, '..', '..');
global.window = global;
global.OD = {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
['combat-core.js', 'data.js', 'spells.js', 'scrolls.js', 'actions.js', 'abilities.js', 'monsters.js']
  .forEach(f => require(path.join(PROJECT, 'js', f)));
const OD = global.OD;
const R = OD.rules;

/* ---------------- CLI ---------------- */
const argv = process.argv.slice(2);
const flag = name => argv.indexOf('--' + name) >= 0;
const val = (name, dflt) => { const i = argv.indexOf('--' + name); return (i >= 0 && argv[i + 1] && argv[i + 1].indexOf('--') !== 0) ? argv[i + 1] : dflt; };
const ONLY = String(val('only', '')).trim();
const LIMIT = parseInt(val('limit', '0'), 10) || 0;
const ROUNDS = Math.max(1, parseInt(val('rounds', '10'), 10) || 10);
const JSONOUT = flag('json');
const SELFTEST = flag('self-test');

/* ---------------- 确定性骰：种子 LCG ----------------
   ⚠ 不用 combat-core 的 FixedRandom：它**序列耗尽会抛**，跑全库根本不够用；
     这里每个怪的种子由 id 哈希而来 ⇒ 同怪同结果、可复现，且无限供应。 */
function hash32(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < String(s).length; i++) { h ^= String(s).charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function seededRandom(seed) {
  let x = (seed || 1) >>> 0;
  return { next: (min, max) => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return min + Math.floor((x / 4294967296) * (max - min)); } };
}
const newCore = seed => new R.CombatCore(new R.DiceEngine(seededRandom(seed)));

/* ---------------- 单位构造（与 battle.js 的 toCombatant/buildEnemies 同款字段口径） ---------------- */
function skillsOf(m, missing) {
  const list = (OD.buildSkills(m) || []).slice();   // 通用动作（近战攻击/疾走…）—— 与引擎一致
  list.push(...OD.monsterSkillsOf(m, { multiNote: true, missing: missing }));
  /* 2026-10-13：**与 buildEnemies 逐行对齐**（口径漂了冒烟就白跑）——瞬移 / 造墙两条运行时合成入口。 */
  if (OD.monsterTeleportsOf) list.push(...OD.monsterTeleportsOf(m, m));
  if (OD.monsterWallsOf) list.push(...OD.monsterWallsOf(m, m));
  // 施法怪：怪物施法不查法术位 + 等级法术每场限次（照抄 buildEnemies 的映射）
  return list.map(s => (s.category === 'spell' || s.category === 'cantrip')
    ? Object.assign({}, s, { scrollCast: true,
        uses: (s.category === 'spell' && !s.uses) ? (s.level >= 6 ? 1 : s.level >= 4 ? 2 : 3) : s.uses })
    : s);
}
function buildUnit(m) {
  const ab = OD.resolveAbilities(m);
  const st = ab.stamps || {};
  const hp = m.hp || m.maxHp || 1;
  const u = new R.Combatant({
    id: 'mon-' + m.id, name: m.name, isPlayer: false,
    maxHp: hp, hp: hp,
    armorClass: m.ac || 10,
    attackBonus: m.attackBonus || 0,
    damageDiceSides: OD.diceSides(m.damageDice || '1d6'),
    damageCount: OD.diceCount(m.damageDice || '1d6'),
    damageBonus: m.damageBonus || 0,
    size: m.size || 'Medium', avatar: m.avatar || '👹',
    resistances: (m.resistances || []).slice(),
    immuneTypes: (m.immunities || []).slice(),
    vulnerabilities: (m.vulnerabilities || []).slice(),
    immuneTags: (st.immuneTags || []).slice(),
    saveAdvantage: (st.saveAdvantage || []).slice(),
    legendaryMax: st.legendaryActions || 0,
    legendaryResistMax: st.legendaryResistance || 0,
    traits: (ab.traits || []).map(x => ({ id: x.id, name: x.name, kind: x.kind, uses: x.uses, count: x.count, desc: x.desc })),
    legendaryList: (st.legendaryActionList || []).map(x => Object.assign({}, x)),
    skills: skillsOf(m, [])
  });
  u.hits = m.multiAttack || 1;
  return u;
}
function makeDummy() {
  return new R.Combatant({ id: 'dummy', name: '标准假人', isPlayer: true, maxHp: 30, hp: 30, armorClass: 15,
    attackBonus: 0, damageDiceSides: 4, damageCount: 1, damageBonus: 0, skills: [] });
}

/* ---------------- 口径 ---------------- */
/** AI 可用动作（与 battle.js 的候选池同一口径：动作槽 + 敌对 unit/area + 非治疗/召唤 + 资源可用） */
function aiUsable(core, u, list) {
  return (list || []).filter(s => s && s.consume === 'action' && !s.heal && !s.summon &&
    (s.target === 'unit' || s.target === 'area') && core.skillUsable(u, s));
}
/** 有伤害/豁免/效果类载荷的技能才算「必须有产出」（2026-10-12：加 flatDamage —— 固定伤害也是伤害） */
const needsSubstance = s => !!(s && (s.damageDiceSides || s.flatDamage != null || s.save || s.autoHit || s.heal || s.applyEffects || s.attackRollOnly));
const substanceOf = r => Array.isArray(r) && r.some(x => x && (x.damage != null || x.healed != null ||
  x.tempHpGained != null || x.effectApplied || x.saveRoll != null || x.hit != null || x.swapped || x.slept != null));

/* ---------------- 单只怪的冒烟 ---------------- */
function smokeOne(m) {
  const hard = [], warn = [], info = [];      // info = 「看得到但不算问题」（叙事动作），只在 --json/报告里列
  const missing = [];
  const seed = hash32(m.id);
  let skills = [];
  try { skills = skillsOf(m, missing); }
  catch (e) { hard.push({ where: '转换', why: '抛异常：' + (e && e.message) }); return { m: m, hard: hard, warn: warn, info: info, skills: [] }; }
  /* A 可用性分**三条**车道（2026-10-12 片 B1 重定义）：
     · **硬失败** = 动作带载荷（dice/save/skill/flatDamage/effect）却没转换出技能 —— 「抽出来但引擎吃不到」，真缺口；
     · **警告（解析漏抽）** = 原文里**明明有可机械化的形状**（`命中+N` / `伤害：` / `DC N`），
       却一个数值/豁免/状态都没抽出来 ⇒ **生成器漏了**，这只怪只能走通用近战攻击；
     · **叙事动作（不计警告）** = 隐形/传送/战吼/变形/心之视界这类**本来就没有数值**的动作。
       ⚠ 以前这两类混在一条警告里 ⇒ "30 只怪有问题"里混着一堆**没问题的**叙事动作，
         真漏抽反而被淹没（2026-10-12 修：判据从"有没有数值"改成"原文里有没有可机械化的形状"）。 */
  let acts = [];
  try { acts = (OD.resolveAbilities(m) || {}).actions || []; } catch (e) { acts = []; }
  const hasPayload = a => !!(a && (a.dice || a.save || a.skill || a.flatDamage != null || a.effect));
  const payloadActs = acts.filter(hasPayload);
  if (payloadActs.length && skills.filter(s => String(s.id).indexOf('mon-') === 0).length === 0)
    hard.push({ where: 'A', why: 'actions 有 ' + payloadActs.length + ' 条带数值的动作，却一条技能都转换不出来（引擎吃不到）' });
  const MECH_SHAPE = /命中\s*[+＋]|伤害[:：]|DC\s*\d+/;
  const noPayload = acts.filter(a => a && !hasPayload(a));
  const leaked = noPayload.filter(a => MECH_SHAPE.test(String(a.note || '')));
  const narrative = noPayload.filter(a => !MECH_SHAPE.test(String(a.note || '')));
  if (acts.length && !payloadActs.length && leaked.length)
    warn.push('具名动作只有说明文字、没有数值（' + leaked.length + ' 条：' + leaked.map(a => a.name).join('、') +
      '）—— 原文里写着命中/伤害/DC 却没抽出来，这只怪只能走通用近战攻击');
  narrative.forEach(a => info.push('叙事动作（引擎不做）：' + a.name));
  const u0 = buildUnit(m);
  const core0 = newCore(seed);
  core0.startCombat([u0, makeDummy()]);
  if (!aiUsable(core0, u0, skills).length)
    hard.push({ where: 'A', why: '整张技能表里没有任何 AI 可用动作（含通用动作）' });

  // B/C 逐条施放（每条用**全新的一核一对**，互不污染）
  const castable = skills.filter(s => (s.target === 'unit' || s.target === 'area') && !s.summon && !s.wall && !s.teleport);
  castable.forEach(s => {
    const u = buildUnit(m), dummy = makeDummy();
    const core = newCore(seed);
    core.startCombat([u, dummy]);
    const clean = Object.assign({}, s, { recharge: undefined, uses: undefined });   // 测「能不能结算」，不测资源够不够
    let res = null;
    try { res = core.performSkill(u, clean, [dummy], { noAutoEnd: true }); }
    catch (e) { hard.push({ where: 'B', sk: s.name, why: '施放抛异常：' + (e && e.message) }); return; }
    if (res === null) { hard.push({ where: 'B', sk: s.name, why: '被引擎拒绝（performSkill 返回 null）' }); return; }
    if (needsSubstance(s) && !substanceOf(res))
      hard.push({ where: 'C', sk: s.name, why: '有伤害/豁免/效果载荷，却没有任何实质产出（空壳）' });
  });

  // D 整场推进
  try {
    const u = buildUnit(m), dummy = makeDummy();
    const core = newCore(seed);
    core.startCombat([u, dummy]);
    /* D 的口径（2026-10-12 修正）：**「10 轮还没打完」不是 bug**（高 AC / 低伤害的怪打不死假人很正常），
       要抓的是「回合推不动」—— 只看：不抛异常 + 回合指针不停在同一个单位。 */
    let guard = 0, lastActor = null, sameActor = 0;
    while (core.phase !== R.TurnPhase.CombatEnded && guard++ < ROUNDS * 8) {
      const actor = core.currentActor;
      if (!actor) break;
      if (actor === lastActor) { sameActor++; if (sameActor >= 8) { hard.push({ where: 'D', why: '回合指针连续 8 步停在「' + actor.name + '」——回合推不动（卡住）' }); break; } }
      else { sameActor = 0; }
      lastActor = actor;
      if (actor === u) {
        const use = aiUsable(core, u, u.skills)[0];
        if (use) core.performSkill(u, Object.assign({}, use, { recharge: undefined, uses: undefined }), [dummy], { noAutoEnd: true });
        else core.performAttack(u, dummy, 0, { noAutoEnd: true });
      }
      core.advanceTurn();
    }
    // 推满步数只是「没打完」——不当失败（见上面的 D 口径说明）
  } catch (e) { hard.push({ where: 'D', why: '推进抛异常：' + (e && e.message) }); }

  // 警告通道
  if (missing.length) warn.push('引用了不存在的技能 id：' + missing.join('、'));
  const dup = skills.filter(s => /-\d+$/.test(String(s.id)));
  if (dup.length) warn.push('同名动作去重 ' + dup.length + ' 条（' + dup.map(s => s.name).join('、') + '）');
  const hp = m.hp || m.maxHp || 0;
  if (!(hp > 0)) warn.push('HP 非法（' + hp + '）');
  if (!(m.ac > 0)) warn.push('AC 非法（' + m.ac + '）');
  if (m.attackBonus != null && !isFinite(m.attackBonus)) warn.push('命中加值非法（' + m.attackBonus + '）');
  skills.forEach(s => {
    if (s.save && !isFinite(s.save.dc)) warn.push(s.name + ' 豁免 DC 非法');
    /* ⚠ 通用动作（近战攻击/投掷/远程射击/副手）用的是**单位自己的**伤害骰或手上那件武器，
       技能身上本来就没有 damageDiceSides —— 不是空壳，别误报（2026-10-12 实测：这几条占了 147 条警告的一半）。 */
    const GENERIC = ['melee-attack', 'throw', 'ranged-shoot', 'offhand-attack'];
    /* 「有载荷」的判据要宽：睡眠术靠 `sleep` 掷池、连接/持续形态靠 tether/recurringRing、
       固定减伤靠 dr、环绕靠 orbit —— 只看伤害骰/豁免会把它们误报成空壳（2026-10-12 实测 5 条假阳性）。 */
    const PAYLOAD = s.category === 'spell' || s.category === 'cantrip' ||   // 法术条目由法术库背书（睡眠术靠 sleepDice、不靠伤害骰）
      s.damageDiceSides != null || s.save || s.autoHit || s.heal || s.applyEffects || s.attackRollOnly ||
      s.sleepDice || s.dr || s.orbit || s.swap || s.summon || s.teleport || s.tempHp || s.tempHpDice || s.lifesteal;
    if (GENERIC.indexOf(s.id) < 0 && s.target === 'unit' && !PAYLOAD)
      warn.push(s.name + ' 单体动作既无伤害骰也无豁免（可能是空壳动作）');
  });
  return { m: m, hard: hard, warn: warn, info: info, skills: skills };
}

/* ---------------- 自检：注入坏样本，断言工具真的会报 ---------------- */
function selfTest() {
  /* 每条车道各来一个样本（2026-10-12：第一版只验了「硬失败」，结果两条车道没被覆盖 ⇒ 自检假绿）。
     期望写成数据而不是 if：expectHard = 硬失败条数下限；expectWarn = 警告里必须出现的字样。 */
  const cases = [
    { name: '车道A·带数值的动作却转换不出来（引用了不存在的技能 id）',
      m: { id: 'bad-1', name: '坏样本·幽灵法术', actions: [{ name: '幽灵法术', kind: 'spell', skill: 'no-such-skill', uses: 1 }] },
      expectHard: 1, expectWarn: '不存在的技能 id' },
    { name: '车道警告·具名动作只有说明文字没有数值',
      m: { id: 'bad-2', name: '坏样本·只有说明', actions: [{ name: '空砍', kind: 'utility', note: '爪击。命中+3，1d4+2。' }] },
      expectHard: 0, expectWarn: '只有说明文字' },
    { name: '车道警告·空骰（原文有命中形状却没数值）',
      m: { id: 'bad-3', name: '坏样本·空骰', actions: [{ name: '空砍', kind: 'melee', hit: 5, dice: '', note: '空砍。近战武器攻击：命中+5。伤害：1d8 点挥砍伤害。' }] },
      expectHard: 0, expectWarn: '只有说明文字' },
    /* 2026-10-12（片 B1）新增两条车道 —— 这正是本轮修的东西，必须各有样本：
       ① **叙事动作不报警告**（隐形/传送/战吼…本来就没有数值，"没数值"不等于"有问题"）；
       ② **固定伤害动作能进技能表**（蝙蝠咬击那批：flatDamage 不走骰子，漏了就是"引擎读不到"）。 */
    { name: '负样本·叙事动作不该报警告（隐形）',
      m: { id: 'bad-4', name: '坏样本·叙事动作', actions: [{ name: '隐形', kind: 'utility', note: '隐形。该生物以魔法变为隐形，直至其发动攻击。' }] },
      expectHard: 0, expectWarn: null, expectNoWarn: '只有说明文字' },
    { name: '车道·固定伤害动作（flatDamage）能进技能表',
      m: { id: 'bad-5', name: '坏样本·平伤', actions: [{ name: '咬击', kind: 'melee', hit: 4, flatDamage: 1, dmgType: '穿刺',
        note: '咬击。近战武器攻击：命中+4，触及5尺，单一生物。伤害：1点穿刺伤害。' }] },
      expectHard: 0, expectWarn: null, expectSkill: '咬击' },
    { name: '负样本·正常怪不该被报（青年红龙）', m: OD.findMonster('青年红龙'), expectHard: 0, expectWarn: null }
  ];
  let bad = 0;
  cases.forEach(c => {
    const r = smokeOne(c.m);
    const dataHard = r.hard.filter(h => h.where !== 'D');
    const warnHit = c.expectWarn ? r.warn.some(w => w.indexOf(c.expectWarn) >= 0) : true;
    const noWarnHit = c.expectNoWarn ? !r.warn.some(w => w.indexOf(c.expectNoWarn) >= 0) : true;
    const skillHit = c.expectSkill ? r.skills.some(s => s.name === c.expectSkill) : true;
    const okHard = dataHard.length >= (c.expectHard || 0) && (c.expectHard || dataHard.length === 0 || dataHard.length === c.expectHard);
    const pass = okHard && warnHit && noWarnHit && skillHit;
    console.log((pass ? '  ok   ' : '  FAIL ') + c.name + ' ⇒ 硬失败 ' + dataHard.length +
      (c.expectWarn ? ' / 警告命中「' + c.expectWarn + '」=' + warnHit : '') +
      (c.expectNoWarn ? ' / 不该出现「' + c.expectNoWarn + '」=' + noWarnHit : '') +
      (c.expectSkill ? ' / 技能表含「' + c.expectSkill + '」=' + skillHit : '') +
      (dataHard.length ? '（' + dataHard.map(h => h.where + ':' + h.why).join(' / ').slice(0, 70) + '）' : ''));
    if (!pass) bad++;
  });
  console.log(bad ? ('❌ 自检未通过：' + bad + ' 条车道没被覆盖') : '✅ 自检通过：' + cases.length + ' 条车道 / 负样本都符合预期');
  process.exit(bad ? 1 : 0);
}
if (SELFTEST) selfTest();

/* ---------------- 主流程 ---------------- */
let list = OD.MONSTERS.slice();
if (ONLY) list = list.filter(m => m.id === ONLY || m.name === ONLY || String(m.name).indexOf(ONLY) >= 0 || String(m.id).indexOf(ONLY) >= 0);
if (LIMIT > 0) list = list.slice(0, LIMIT);
if (!list.length) { console.error('没匹配到怪物（--only ' + ONLY + '）'); process.exit(1); }

const t0 = Date.now();
const results = list.map(smokeOne);
const ms = Date.now() - t0;
const hardAll = [], warnAll = [], infoAll = [];
let skillN = 0, named = 0, caster = 0, legend = 0, immune = 0, castN = 0;
results.forEach(r => {
  skillN += r.skills.length;
  if (r.skills.some(s => String(s.id).indexOf('mon-') === 0)) named++;
  if (r.skills.some(s => s.category === 'spell' || s.category === 'cantrip')) caster++;
  if ((r.m.legendaryActions || 0) > 0 || (r.m.legendaryResistMax || 0) > 0) legend++;
  if ((r.m.immunities || []).length) immune++;
  castN += r.skills.filter(s => (s.target === 'unit' || s.target === 'area') && !s.summon && !s.wall && !s.teleport).length;
  r.hard.forEach(h => hardAll.push({ id: r.m.id, name: r.m.name, where: h.where, sk: h.sk, why: h.why }));
  r.warn.forEach(w => warnAll.push({ id: r.m.id, name: r.m.name, why: w }));
  (r.info || []).forEach(w => infoAll.push({ id: r.m.id, name: r.m.name, why: w }));
});

if (JSONOUT) {
  // ⚠ JSON 模式**只打 JSON**（给脚本/agent 消费）—— 结论放字段里，别再追一行人话（会被 JSON.parse 噎住）
  /* `info` = **看得到但不算问题**的那一栏（叙事动作：隐形/传送/战吼/变形…）。
     它不进 ok 判定，但必须能看见 —— 否则"哪些动作引擎永远不做"就没人知道。 */
  console.log(JSON.stringify({ total: results.length, skills: skillN, casts: castN, ms: ms,
    hardCount: hardAll.length, warnCount: warnAll.length, infoCount: infoAll.length,
    ok: hardAll.length === 0, hard: hardAll, warn: warnAll, info: infoAll }, null, 1));
} else {
  console.log('怪物冒烟（零 DOM · 固定骰序）：' + results.length + ' 只 / ' + skillN + ' 条技能 / 逐条施放 ' + castN + ' 次 / ' + ms + ' ms');
  console.log('  有具名动作 ' + named + ' · 会施法 ' + caster + ' · 有传奇池 ' + legend + ' · 有伤害免疫 ' + immune);
  console.log('  硬失败 ' + hardAll.length + ' · 警告（解析漏抽）' + warnAll.length + ' · 叙事动作（引擎不做）' + infoAll.length);
  hardAll.slice(0, 40).forEach(h => console.log('  ✗ [硬 ' + h.where + '] ' + h.name + (h.sk ? ' · ' + h.sk : '') + ' —— ' + h.why));
  if (hardAll.length > 40) console.log('  …… 还有 ' + (hardAll.length - 40) + ' 条硬失败（--json 看全量）');
  warnAll.slice(0, 25).forEach(w => console.log('  ! [警告] ' + w.name + ' —— ' + w.why));
  if (warnAll.length > 25) console.log('  …… 还有 ' + (warnAll.length - 25) + ' 条警告（--json 看全量）');
  if (infoAll.length) console.log('  · [叙事] 引擎不做数值化的动作 ' + infoAll.length + ' 条（--json 的 info 栏看全量）');
}
if (!JSONOUT) console.log(hardAll.length ? ('❌ 硬失败 ' + hardAll.length + ' 条 ⇒ exit 1') : '✅ 无硬失败');
process.exit(hardAll.length ? 1 : 0);
