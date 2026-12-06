/* ==== 5etools/validate.js · 怪物记录不变量校验 · 2026-10-18 ==== */
'use strict';
const T = require('./tags.js');

function diceOk(s) { return /^[0-9]+d[0-9]+(?:[+-][0-9]+)?$/i.test(String(s || '').replace(/\s/g, '')); }

function validateMonster(rec) {
  const errors = [], warnings = [];
  const need = ['id', 'name', 'en', 'cr', 'hp', 'ac', 'attributes'];
  need.forEach(k => { if (rec[k] == null || rec[k] === '') errors.push('missing:' + k); });
  if (!(Number(rec.hp) > 0)) errors.push('hp<=0');
  if (!(Number(rec.ac) > 0)) errors.push('ac<=0');
  const attrs = rec.attributes || {};
  ['str', 'dex', 'con', 'int', 'wis', 'cha'].forEach(k => { if (attrs[k] == null) errors.push('attr:' + k); });
  const acts = rec.actions || [];
  acts.forEach((a, i) => {
    if (!a || !a.name) errors.push('action[' + i + '].name');
    if (!a) return;
    if (['melee', 'ranged', 'save', 'utility'].indexOf(a.kind) < 0) errors.push('action[' + i + '].kind=' + a.kind);
    if (a.kind === 'melee' || a.kind === 'ranged') {
      if (a.hit == null) errors.push('action[' + i + '].hit');
      if (!a.dice && a.flatDamage == null) errors.push('action[' + i + '].dice');
    }
    if (a.kind === 'save') {
      if (a.dc == null) errors.push('action[' + i + '].dc');
      if (!a.save) errors.push('action[' + i + '].save');
    }
    if (a.dice && !diceOk(a.dice)) errors.push('action[' + i + '].dice=' + a.dice);
  });
  const raw = [rec.desc, rec.spellPlan].concat(acts.map(a => a.note || ''), (rec.traits || []).map(t => t.text || ''));
  raw.forEach(s => { if (T.hasRawTag(s)) errors.push('raw-tag'); });
  if (acts.length) {
    const first = acts.find(a => a.kind === 'melee' || a.kind === 'ranged');
    if (first) {
      if (rec.attackBonus !== (first.hit == null ? 0 : first.hit)) warnings.push('top-attack-mismatch');
      if (rec.damageDice !== (first.dice || '1d1')) warnings.push('top-dice-mismatch');
      if (rec.damageBonus !== (first.bonus || 0)) warnings.push('top-bonus-mismatch');
    }
  }
  if (!rec.playable && (acts.length || rec.spellRefs)) warnings.push('not-playable');
  return { errors: errors, warnings: warnings };
}

function validateAll(records) {
  const errors = [], warnings = [];
  const ids = new Set();
  records.forEach(r => {
    if (ids.has(r.id)) errors.push('duplicate-id:' + r.id);
    ids.add(r.id);
    const v = validateMonster(r);
    v.errors.forEach(e => errors.push(r.id + ':' + e));
    v.warnings.forEach(x => warnings.push(r.id + ':' + x));
  });
  return { errors: errors, warnings: warnings, ids: ids };
}

module.exports = { validateMonster, validateAll, diceOk };
