/* ==== 5etools/monster.js · 5eTools 怪物记录 → 项目怪物记录 · 2026-10-18 ==== */
'use strict';
const M = require('./maps.js');
const T = require('./tags.js');

function makeCtx() {
  return { warn: [], missingSpells: new Set(), skillIdByName: new Map(), spellNames: new Set(), existingIds: new Set() };
}
function w(ctx, kind, detail) { if (ctx && ctx.warn) ctx.warn.push({ kind: kind, detail: detail }); }

function oneLine(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }

function parseOneAction(name0, raw0, note0, group, ctx) {
  const name = T.cleanName(name0) || '动作';
  const raw = String(raw0 || '');
  const note = String(note0 || raw).trim();
  const recharge = T.parseRecharge(name + ' ' + raw);
  let attack = T.parseAttack(raw);
  /* 官方写法：{@atk mw} … 或 远程武器攻击：… ⇒ 同一条动作拆两种模式 */
  if (attack === 'melee' && /或\s*远程武器攻击|或者?\s*远程武器攻击/.test(raw)) attack = 'both';
  const hit = T.parseHit(raw);
  const dc = T.parseDc(raw);
  const save = T.parseSave(raw);
  const dmg = T.parseDamage(raw);
  const flat = dmg ? null : T.parseFlatDamage(raw);
  const area = T.parseArea(raw);
  const rr = T.parseReachRange(raw);
  const uses = T.parseUses(name + ' ' + raw);
  const half = !!(dmg && /成功[^。；]*?(?:一半|减半)|减半/.test(raw));
  const base = {
    name: name,
    note: note,
    recharge: recharge == null ? undefined : recharge,
    uses: uses == null ? undefined : uses,
    reach: rr.reach == null ? undefined : rr.reach,
    range: rr.range == null ? undefined : rr.range
  };
  if (dmg) {
    base.dice = dmg.dice;
    base.bonus = dmg.bonus;
    base.dmgType = M.damageType(dmg.type) || dmg.type || '';
  }
  if (flat) {
    base.flatDamage = flat.flatDamage;
    base.dmgType = M.damageType(flat.type) || flat.type || '';
  }
  if (dmg && dmg.parts && dmg.parts.length) {
    /* 只收“加上/额外”的第二种**带类型**伤害；长柄刀的地狱伤口（1d10、无类型）不是伤害部件 */
    const parts = dmg.parts.map(p => ({ dice: p.dice, type: M.damageType(p.type) || p.type || '' })).filter(p => p.type);
    if (parts.length) base.damageParts = parts;
  }
  if (area.area) { base.area = true; if (area.radius) base.radius = area.radius; if (area.shape) base.shape = area.shape; if (area.cone) base.cone = area.cone; if (area.line) base.line = area.line; }
  if (attack === 'both') {
    /* 两种模式共用第一段伤害；不要把远程模式的 {@damage} 当成“额外伤害部件” */
    const only = Object.assign({}, base);
    delete only.damageParts;
    const a = Object.assign({}, only, { kind: 'melee', hit: hit == null ? undefined : hit });
    const b = Object.assign({}, only, { kind: 'ranged', hit: hit == null ? undefined : hit });
    return [a, b];
  }
  if (attack === 'melee' || attack === 'spell-melee') return [Object.assign({}, base, { kind: 'melee', hit: hit == null ? undefined : hit })];
  if (attack === 'ranged' || attack === 'spell-ranged') return [Object.assign({}, base, { kind: 'ranged', hit: hit == null ? undefined : hit })];
  if (dc != null && (save || dmg || area.area)) {
    return [Object.assign({}, base, { kind: 'save', save: save || 'dex', dc: dc, half: dmg ? half : false })];
  }
  if (hit != null && (dmg || flat)) return [Object.assign({}, base, { kind: 'melee', hit: hit })];
  return [Object.assign({}, base, { kind: 'utility' })];
}

function parseActionGroup(list, group, ctx) {
  const out = [];
  (list || []).forEach(entry => {
    if (!entry || typeof entry !== 'object') return;
    const raw = T.rawEntries(entry.entries || entry.entry || '');
    const text = T.flattenEntries(entry.entries || entry.entry || '');
    const name = T.cleanName(entry.name || '');
    const items = T.listItems(entry);
    const itemRaw = items.map(it => T.rawEntries(it.entry || it.entries || ''));
    const itemNotes = items.map(it => T.flattenEntries(it.entry || it.entries || ''));
    const itemDcs = itemRaw.filter(x => T.parseDc(x) != null && !T.parseAttack(x)).length;
    /* 父级自己的文本（list 之前的字符串）——不能拿整段 raw 判断，list 里的 DC 会污染 */
    const headRaw = (Array.isArray(entry.entries) ? entry.entries : [])
      .filter(x => typeof x === 'string').join('\n') || (typeof entry.entry === 'string' ? entry.entry : '');
    /* 眼波射线这种：父级没有攻击/DC，子项各自有 DC ⇒ 每个子项是一条动作 */
    if (items.length >= 2 && itemDcs >= 2 && !T.parseAttack(headRaw) && T.parseDc(headRaw) == null) {
      items.forEach((it, i) => {
        const nm = T.cleanName(it.name || (name + ' ' + (i + 1)));
        parseOneAction(nm, itemRaw[i], itemNotes[i], group, ctx).forEach(a => out.push(a));
      });
      return;
    }
    parseOneAction(name, raw, text, group, ctx).forEach(a => out.push(a));
  });
  return out;
}

function collectSpellNames(obj, out) {
  if (obj == null) return;
  if (typeof obj === 'string') {
    const re = /\{@spell\s+([^}|]+)(?:\|[^}]*)?\}/g;
    let m;
    while ((m = re.exec(obj))) out.push(T.inline(m[1]));
    return;
  }
  if (Array.isArray(obj)) { obj.forEach(x => collectSpellNames(x, out)); return; }
  if (typeof obj === 'object') Object.keys(obj).forEach(k => collectSpellNames(obj[k], out));
}

function parseSpellcasting(m, ctx) {
  const list = m.spellcasting || [];
  const plan = [], refs = [];
  list.forEach(sc => {
    if (!sc || typeof sc !== 'object') return;
    const lines = [];
    if (sc.name) lines.push(T.inline(sc.name));
    if (sc.headerEntries) lines.push(T.flattenEntries(sc.headerEntries));
    if (Array.isArray(sc.will) && sc.will.length) lines.push('随意：' + sc.will.map(x => T.inline(x)).join('、'));
    if (sc.daily && typeof sc.daily === 'object') {
      Object.keys(sc.daily).forEach(k => {
        const n = parseInt(String(k).replace(/[^0-9]/g, ''), 10) || 1;
        lines.push('每日 ' + n + ' 次：' + (sc.daily[k] || []).map(x => T.inline(x)).join('、'));
      });
    }
    if (sc.spells && typeof sc.spells === 'object') {
      Object.keys(sc.spells).forEach(lv => {
        const row = sc.spells[lv] || {};
        const label = String(lv) === '0' ? '戏法' : String(lv) + ' 环';
        const slots = row.slots ? '（' + row.slots + ' 法术位）' : '';
        lines.push(label + slots + '：' + (row.spells || []).map(x => T.inline(x)).join('、'));
      });
    }
    if (sc.footerEntries) lines.push(T.flattenEntries(sc.footerEntries));
    plan.push(lines.filter(Boolean).join('\n'));
    collectSpellNames(sc, refs);
  });
  const uniq = Array.from(new Set(refs.filter(Boolean)));
  const extraSkills = [];
  uniq.forEach(n => {
    const id = ctx.skillIdByName.get(n);
    if (id) { if (extraSkills.indexOf(id) < 0) extraSkills.push(id); return; }
    if (ctx.spellNames.has(n)) return;
    ctx.missingSpells.add(n);
  });
  return { spellPlan: plan.filter(Boolean).join('\n\n'), spellRefs: uniq, extraSkills: extraSkills };
}

function normalizeDamageList(list, ctx, field) {
  const out = [];
  (Array.isArray(list) ? list : (list == null ? [] : [list])).forEach(x => {
    if (typeof x === 'string') { const t = M.damageType(x); if (t) out.push(t); else w(ctx, 'damage-type', x); return; }
    if (x && typeof x === 'object' && Array.isArray(x.resist)) { w(ctx, 'conditional-' + field, 'nested resist skipped'); return; }
    if (x && typeof x === 'object' && Array.isArray(x.immune)) { w(ctx, 'conditional-' + field, 'nested immune skipped'); return; }
    w(ctx, 'conditional-' + field, JSON.stringify(x).slice(0, 80));
  });
  return out;
}

function parseMonster(raw, ctx0) {
  const ctx = ctx0 || makeCtx();
  const m = raw || {};
  const en = String(m.ENG_name || m.name || '');
  const id = M.kebab(en || m.name);
  const type = M.typeOf(m);
  const size = M.sizeOf(m);
  const ac = M.acNum(m.ac);
  const hp = (m.hp && Number(m.hp.average)) || 1;
  const speed = m.speed || {};
  const attrs = { str: Number(m.str) || 10, dex: Number(m.dex) || 10, con: Number(m.con) || 10,
    int: Number(m.int) || 10, wis: Number(m.wis) || 10, cha: Number(m.cha) || 10 };
  const saves = Object.keys(m.save || {}).map(k => ({ name: M.saveName(k) || k, bonus: M.apply(m.save[k]) })).filter(x => x.name);
  const skillBonuses = Object.keys(m.skill || {}).map(k => ({ name: M.skillName(k) || k, bonus: M.apply(m.skill[k]) })).filter(x => x.name);
  const senses = (Array.isArray(m.senses) ? m.senses.map(x => T.inline(x)) : []).concat(m.passive != null ? ['被动察觉 ' + m.passive] : []).join('，');
  const languages = (Array.isArray(m.languages) ? m.languages.map(x => T.inline(x)) : []).join('，');
  const resistances = normalizeDamageList(m.resist, ctx, 'resist');
  const immunities = normalizeDamageList(m.immune, ctx, 'immune');
  const vulnerabilities = normalizeDamageList(m.vulnerable, ctx, 'vulnerable');
  const immuneTags = [];
  (Array.isArray(m.conditionImmune) ? m.conditionImmune : []).forEach(x => {
    const t = M.conditionTag(x);
    if (t) immuneTags.push(t); else w(ctx, 'condition-immune', String(x));
  });

  /* 只把 action 组变成引擎动作；bonus/reaction 进 traits（Phase 1 不伪装成技能） */
  const actions = [];
  parseActionGroup(m.action, 'action', ctx).forEach(a => actions.push(a));

  let multiAttack = 0;
  const ma = actions.find(a => /多重攻击|Multiattack/i.test(a.name));
  if (ma) { multiAttack = T.parseMultiattack(ma.note); }
  /* 多重攻击不作为普通 action；但保留原文到 traits 方便面板看 */
  const traits = [];
  (m.trait || []).forEach(e => {
    if (!e || typeof e !== 'object') return;
    traits.push({ name: T.cleanName(e.name || ''), text: T.flattenEntries(e.entries || e.entry || '') });
  });
  (m.variant || []).forEach(e => {
    if (!e || typeof e !== 'object') return;
    const t = T.flattenEntries(e.entries || e.entry || '');
    if (t) traits.push({ name: '[变体] ' + T.cleanName(e.name || ''), text: t });
  });
  (m.reaction || []).forEach(e => {
    if (!e) return;
    traits.push({ name: '[反应] ' + T.cleanName(e.name || ''), text: T.flattenEntries(e.entries || e.entry || '') });
  });
  (m.bonus || []).forEach(e => {
    if (!e) return;
    traits.push({ name: '[附赠动作] ' + T.cleanName(e.name || ''), text: T.flattenEntries(e.entries || e.entry || '') });
  });

  let legendaryResistance = 0;
  traits.forEach(t => {
    if (!/传奇抗性|Legendary Resistance/i.test(t.name + ' ' + t.text)) return;
    const mm = /(\d+)\s*(?:\/\s*日|\/\s*Day|次)/i.exec(t.text + ' ' + t.name);
    legendaryResistance = mm ? Number(mm[1]) : 3;
  });
  const legendaryActionList = (m.legendary || []).map(e => {
    if (!e || typeof e !== 'object') return null;
    const text = T.flattenEntries(e.entries || e.entry || '');
    return { name: T.cleanName(e.name || ''), cost: T.parseLegendaryCost(text), desc: text };
  }).filter(Boolean);
  const legendaryActions = legendaryActionList.length ? 3 : 0;

  const sc = parseSpellcasting(m, ctx);
  const realActions = actions.filter(a => a.kind !== 'utility' || /多重攻击|Multiattack/i.test(a.name) === false);
  const attackActions = realActions.filter(a => a.kind === 'melee' || a.kind === 'ranged');
  const firstAtk = attackActions[0] || null;
  const playable = !!(attackActions.length || realActions.some(a => a.kind === 'save') || sc.extraSkills.length || sc.spellRefs.length);
  const attackName = firstAtk ? firstAtk.name : '攻击';
  const atkDice = firstAtk && firstAtk.dice ? firstAtk.dice : '1d1';
  const atkBonus = firstAtk && firstAtk.bonus != null ? firstAtk.bonus : 0;
  const noteActions = realActions.filter(a => !/多重攻击|Multiattack/i.test(a.name)).map(a => a.name);
  const desc = [type, 'CR ' + M.normalizeCr(m.cr), '攻击 ' + atkDice + (atkBonus ? '+' + atkBonus : ''),
    '（5eTools 2014 · ' + (m.source || '?') + '）'].join(' · ') + (noteActions.length ? ' · 动作 ' + noteActions.join('/') : '');

  const rec = {
    id: id, name: T.inline(m.name || en), en: en, cr: M.normalizeCr(m.cr),
    tags: [type], size: size, source: m.source || '', edition: '2014', playable: playable,
    hp: hp, maxHp: hp, ac: ac,
    attackBonus: firstAtk && firstAtk.hit != null ? firstAtk.hit : 0,
    damageDice: atkDice, damageBonus: atkBonus,
    multiAttack: multiAttack || undefined,
    actions: realActions.filter(a => !/多重攻击|Multiattack/i.test(a.name)),
    traits: traits,
    senses: senses, languages: languages,
    saves: saves.length ? saves : undefined,
    skillBonuses: skillBonuses.length ? skillBonuses : undefined,
    resistances: resistances.length ? resistances : undefined,
    immunities: immunities.length ? immunities : undefined,
    vulnerabilities: vulnerabilities.length ? vulnerabilities : undefined,
    immuneTags: immuneTags.length ? immuneTags : undefined,
    spellPlan: sc.spellPlan || undefined,
    extraSkills: sc.extraSkills.length ? sc.extraSkills : undefined,
    spellRefs: sc.spellRefs.length ? sc.spellRefs : undefined,
    legendaryActions: legendaryActions || undefined,
    legendaryResistance: legendaryResistance || undefined,
    legendaryActionList: legendaryActionList.length ? legendaryActionList : undefined,
    dex: attrs.dex, speed: M.speedNum(speed.walk) == null ? 30 : M.speedNum(speed.walk),
    fly: M.speedNum(speed.fly) || undefined, swim: M.speedNum(speed.swim) || undefined,
    climb: M.speedNum(speed.climb) || undefined, burrow: M.speedNum(speed.burrow) || undefined,
    avatar: M.avatarOf(type),
    attributes: attrs,
    desc: desc
  };
  if (m.isNpc) rec.isNpc = true;
  if (m.group && m.group.length) rec.group = m.group.slice();
  if (m.environment && m.environment.length) rec.environment = m.environment.slice();
  return rec;
}

module.exports = { makeCtx, parseMonster, parseActionGroup, parseSpellcasting };
