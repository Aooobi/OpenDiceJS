/* ==== gen-bestiary-2014.js · 2014 怪物生成器（试点） · 2026-10-18 ==== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
global.window = global;
global.OD = {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
for (const f of ['combat-core.js', 'data.js', 'items-official.js', 'scrolls.js', 'spells.js', 'monsters.js']) {
  require(path.join(ROOT, 'js', f));
}
const OD = global.OD;
const M = require('./lib/5etools/maps.js');
const T = require('./lib/5etools/tags.js');
const P = require('./lib/5etools/monster.js');
const V = require('./lib/5etools/validate.js');

const RAW = path.join(ROOT, 'dnd参考文件', '5eTools数据爬虫结果', '怪物', 'raw');
const PILOT = ['Gazer', 'Drow Gunslinger', 'Nimblewright', 'Manshoon Simulacrum', 'Swashbuckler',
  'Apprentice Wizard', 'Bard', 'Martial Arts Adept', 'Spined Devil', 'Bearded Devil'];

function loadRaw() {
  const byEn = new Map();
  fs.readdirSync(RAW).filter(f => /^bestiary-.*\.json$/.test(f)).forEach(f => {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(RAW, f), 'utf8')); } catch (e) { return; }
    (j.monster || []).forEach(m => {
      const src = m.source || '';
      if (M.is2024Source(src)) return;
      const en = String(m.ENG_name || m.name || '').toLowerCase();
      if (!en) return;
      const rec = { m: m, src: src, pri: M.sourcePriority(src) };
      const prev = byEn.get(en);
      if (!prev || rec.pri < prev.pri) byEn.set(en, rec);
    });
  });
  return byEn;
}

function buildCtx() {
  const ctx = P.makeCtx();
  Object.keys(OD.SKILLS || {}).forEach(id => {
    const s = OD.SKILLS[id];
    if (s && s.name) ctx.skillIdByName.set(String(s.name), id);
  });
  Object.values(OD.SPELLS || {}).forEach(cls => {
    Object.values(cls || {}).forEach(arr => {
      if (!Array.isArray(arr)) return;
      arr.forEach(s => { if (s && s.name) ctx.spellNames.add(String(s.name)); });
    });
  });
  (OD.MONSTERS || []).forEach(m => ctx.existingIds.add(m.id));
  return ctx;
}

function bucketOf(src) {
  return String(src || 'txt').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') + '-2014';
}
function light(r) {
  return { id: r.id, name: r.name, en: r.en, cr: r.cr, tags: r.tags, size: r.size,
    source: r.source, edition: r.edition, playable: r.playable };
}
function bodyOf(r) {
  const b = Object.assign({}, r);
  delete b.spellRefs; delete b.environment; delete b.group; delete b.isNpc;
  return b;
}
function writePilot(records) {
  const byBucket = {};
  records.forEach(r => {
    const k = bucketOf(r.source);
    (byBucket[k] = byBucket[k] || []).push(bodyOf(r));
  });
  const chunks = Object.keys(byBucket).sort();
  const idx = records.map(light);
  const head = '/* ==== monsters-wdh-2014.js · 深水城 2014 怪物补充包（生成物勿手改） ==== */\n' +
    '/* 重跑：node js/tools/gen-bestiary-2014.js --write   —— 源：dnd参考文件/5eTools数据爬虫结果/怪物/raw */\n' +
    '(function () {\n' +
    '  var INDEX = [\n' + idx.map(x => '    ' + JSON.stringify(x)).join(',\n') + '\n  ];\n' +
    '  var CHUNKS = ' + JSON.stringify(chunks) + ';\n' +
    '  if (OD.registerBestiary) OD.registerBestiary(INDEX, CHUNKS);\n' +
    '  else console.warn("[wdh-2014] OD.registerBestiary 不存在（monsters.js 是旧版？）");\n' +
    '  if (typeof require === "function" && typeof module !== "undefined") {\n' +
    '    CHUNKS.forEach(function (k) { try { require("./bestiary/" + k + ".js"); } catch (e) {} });\n' +
    '  }\n' +
    '})();\n';
  fs.writeFileSync(path.join(ROOT, 'js', 'monsters-wdh-2014.js'), head, 'utf8');
  chunks.forEach(k => {
    const body = '/* ==== bestiary/' + k + '.js · 深水城 2014 补充正文（生成物勿手改） ==== */\n' +
      '(function () {\n' +
      '  var BODY = [\n' + byBucket[k].map(x => '    ' + JSON.stringify(x)).join(',\n') + '\n  ];\n' +
      '  var at = OD.BESTIARY_INDEXED || {};\n' +
      '  BODY.forEach(function (b) {\n' +
      '    var t = at[b.id];\n' +
      '    if (t) { Object.assign(t, b); if (OD.BESTIARY_PENDING) delete OD.BESTIARY_PENDING[b.id]; return; }\n' +
      '    (OD.BESTIARY_SKIPPED = OD.BESTIARY_SKIPPED || []).push(b.id);\n' +
      '  });\n' +
      '  OD.BESTIARY_LOADED = OD.BESTIARY_LOADED || {};\n' +
      '  OD.BESTIARY_LOADED[' + JSON.stringify(k) + '] = true;\n' +
      '})();\n';
    fs.writeFileSync(path.join(ROOT, 'js', 'bestiary', k + '.js'), body, 'utf8');
  });
  console.log('已写 js/monsters-wdh-2014.js（' + records.length + ' 条）+ chunks：' + chunks.join(', '));
}

function main() {
  const args = process.argv.slice(2);
  const dry = args.indexOf('--dry-run') >= 0 || args.indexOf('--write') < 0;
  const byEn = loadRaw();
  const ctx = buildCtx();
  const picked = PILOT.map(en => ({ en: en, rec: byEn.get(en.toLowerCase()) })).filter(x => x.rec);
  console.log('raw unique=' + byEn.size + ' picked=' + picked.length + '/' + PILOT.length);
  const missing = PILOT.filter(en => !byEn.has(en.toLowerCase()));
  if (missing.length) console.log('NOT IN RAW: ' + missing.join(', '));
  const records = [];
  picked.forEach(x => {
    const rec = P.parseMonster(x.rec.m, ctx);
    records.push(rec);
    console.log('\n## ' + rec.id + ' / ' + rec.name + ' / CR' + rec.cr + ' / ' + rec.source);
    console.log(JSON.stringify({ hp: rec.hp, ac: rec.ac, actions: rec.actions, traits: (rec.traits || []).map(t => t.name), multiAttack: rec.multiAttack,
      extraSkills: rec.extraSkills, spellRefs: rec.spellRefs, legendary: rec.legendaryActionList, playable: rec.playable }, null, 1).slice(0, 2500));
  });
  const v = V.validateAll(records);
  console.log('\n=== validate errors=' + v.errors.length + ' warnings=' + v.warnings.length + ' ===');
  v.errors.slice(0, 40).forEach(e => console.log('  E ' + e));
  v.warnings.slice(0, 40).forEach(e => console.log('  W ' + e));
  console.log('warnings raw=' + ctx.warn.length + ' sample=' + JSON.stringify(ctx.warn.slice(0, 12)));
  console.log('missing spells=' + ctx.missingSpells.size + ': ' + Array.from(ctx.missingSpells).join('、'));
  if (dry) return;
  writePilot(records);
}
main();
