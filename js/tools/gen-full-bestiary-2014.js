/* ==== gen-full-bestiary-2014.js · 5eTools 2014 全量怪物包生成器 · 2026-11-21 ====
   源：dnd参考文件/5eTools数据爬虫结果/怪物/raw（107 个 bestiary-*.json）
   口径：2014-only（排除 XMM/XPHB/XDMG 等 2024 source）；按英文名去重，source 优先级
         MM > VGM > MTF > 其他；同一 id 只留优先级最高的一条。
   输出：js/monsters-5etools-2014.js（生成物勿手改）
   运行：node js/tools/gen-full-bestiary-2014.js --write
   ================================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
global.window = global;
global.OD = {};
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
for (const f of ['combat-core.js', 'data.js', 'items-official.js', 'scrolls.js', 'spells.js', 'monsters.js']) {
  try { require(path.join(ROOT, 'js', f)); } catch (e) {}
}
const OD = global.OD;
const M = require('./lib/5etools/maps.js');
const P = require('./lib/5etools/monster.js');
const V = require('./lib/5etools/validate.js');
const RAW = path.join(ROOT, 'dnd参考文件', '5eTools数据爬虫结果', '怪物', 'raw');
const OUT = path.join(ROOT, 'js', 'monsters-5etools-2014.js');
const UNIVERSAL = [
  'acolyte', 'apprentice-wizard', 'archmage', 'assassin', 'bandit', 'bandit-captain',
  'berserker', 'commoner', 'cult-fanatic', 'cultist', 'druid', 'gladiator', 'guard',
  'knight', 'mage', 'noble', 'priest', 'scout', 'spy', 'thug', 'tribal-warrior', 'veteran'
];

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

function loadRaw() {
  const best = new Map();
  let files = 0, records = 0;
  fs.readdirSync(RAW).filter(f => /^bestiary-.*\.json$/.test(f)).sort().forEach(f => {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(RAW, f), 'utf8')); } catch (e) { return; }
    files++;
    (j.monster || []).forEach(m => {
      const src = String(m.source || '');
      if (M.is2024Source(src)) return;
      const en = String(m.ENG_name || m.name || '').trim();
      if (!en) return;
      records++;
      const id = M.kebab(en);
      if (!id) return;
      const rec = { m: m, src: src, pri: M.sourcePriority(src) };
      const prev = best.get(id);
      if (!prev || rec.pri < prev.pri) best.set(id, rec);
    });
  });
  return { best: best, files: files, records: records };
}

function main() {
  const write = process.argv.indexOf('--write') >= 0;
  const raw = loadRaw();
  const ctx = buildCtx();
  const byId = new Map();
  for (const [id, x] of raw.best) {
    let rec;
    try { rec = P.parseMonster(x.m, ctx); } catch (e) { continue; }
    if (!rec || !rec.id) continue;
    if (byId.has(rec.id)) continue;
    byId.set(rec.id, rec);
  }
  const records = Array.from(byId.values()).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const v = V.validateAll(records);
  const errById = {};
  v.errors.forEach(e => {
    const id = String(e || '').split(':')[0];
    if (id) (errById[id] = errById[id] || []).push(String(e));
  });
  let added = 0, universal = 0, playable = 0, npc = 0;
  const existing = new Set((OD.MONSTERS || []).map(m => m && m.id));
  records.forEach(rec => {
    const isUni = UNIVERSAL.indexOf(rec.id) >= 0;
    if (isUni) { rec.universal = true; universal++; }
    if (rec.isNpc) { npc++; if (!isUni) rec.playable = false; }   // 冒险模组 NPC 入库可查，但不进随机遭遇
    if (errById[rec.id]) {
      rec.validationErrors = errById[rec.id].slice(0, 8);
      rec.playable = false;
    }
    if (isUni) rec.playable = true;
    if (rec.playable) playable++;
    if (!existing.has(rec.id)) added++;
  });
  /* 2026-11-21：输出**轻索引 + 按来源正文块**，不再把 6.3MB 正文塞进首屏。 */
  const groups = {};
  records.forEach(rec => {
    const src = String(rec.source || 'x').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
    const key = '5etools-' + src;
    (groups[key] = groups[key] || []).push(rec);
  });
  const chunks = Object.keys(groups).sort();
  const light = records.map(rec => {
    const src = String(rec.source || 'x').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
    return {
      id: rec.id, name: rec.name, en: rec.en, cr: rec.cr, tags: (rec.tags || []).slice(0, 3),
      size: rec.size, source: rec.source, edition: rec.edition,
      playable: rec.playable !== false, universal: !!rec.universal, isNpc: !!rec.isNpc,
      environment: (rec.environment || []).slice(0, 4), avatar: rec.avatar, chunk: '5etools-' + src
    };
  });
  const head = [
    '/* ==== monsters-5etools-2014.js · 5eTools 2014 轻索引（生成物勿手改） ==== */',
    '/* 生成：node js/tools/gen-full-bestiary-2014.js --write',
    '   源：dnd参考文件/5eTools数据爬虫结果/怪物/raw',
    '   records=' + records.length + ' / chunks=' + chunks.length + ' / rawFiles=' + raw.files + ' / rawRecords=' + raw.records,
    '   universal=' + universal + ' / playable=' + playable + ' / isNpc=' + npc + ' / validationErrors=' + v.errors.length,
    '   ⚠ 正文按来源懒加载：js/bestiary/5etools-<source>.js；首屏只加载本索引。 */',
    '(function () {',
    '  var OD = window.OD || (window.OD = {});',
    '  var INDEX = ' + JSON.stringify(light) + ';',
    '  var CHUNKS = ' + JSON.stringify(chunks) + ';',
    '  if (OD.registerBestiary) OD.registerBestiary(INDEX, CHUNKS);',
    '  else console.warn("[bestiary] registerBestiary 不存在");',
    '  OD.FULL_BESTIARY = { records: ' + records.length + ', chunks: ' + chunks.length + ', rawFiles: ' + raw.files + ', rawRecords: ' + raw.records + ', universal: ' + universal + ', playable: ' + playable + ', generatedAt: ' + JSON.stringify(new Date().toISOString()) + ' };',
    '  if (typeof module !== "undefined" && module.exports) module.exports = { INDEX: INDEX, CHUNKS: CHUNKS };',
    '})();'
  ].join('\n');
  let bytes = Buffer.byteLength(head, 'utf8');
  if (write) {
    fs.writeFileSync(OUT, head, 'utf8');
    chunks.forEach(k => {
      const body = '/* ==== bestiary/' + k + '.js · 5eTools 2014 正文块（生成物勿手改） ==== */\n' +
        '(function () {\n' +
        '  var BODY = ' + JSON.stringify(groups[k]) + ';\n' +
        '  var at = OD.BESTIARY_INDEXED || {};\n' +
        '  BODY.forEach(function (b) { var t = at[b.id]; if (t) { Object.assign(t, b); if (OD.BESTIARY_PENDING) delete OD.BESTIARY_PENDING[b.id]; } });\n' +
        '  OD.BESTIARY_LOADED = OD.BESTIARY_LOADED || {}; OD.BESTIARY_LOADED[' + JSON.stringify(k) + '] = true;\n' +
        '})();\n';
      fs.writeFileSync(path.join(ROOT, 'js', 'bestiary', k + '.js'), body, 'utf8');
      bytes += Buffer.byteLength(body, 'utf8');
    });
    console.log('written ' + OUT + ' + ' + chunks.length + ' chunks, bytes=' + bytes);
  }
  console.log(JSON.stringify({ rawFiles: raw.files, rawRecords: raw.records, uniqueIds: raw.best.size,
    records: records.length, chunks: chunks.length, added: added, universal: universal, playable: playable, isNpc: npc,
    validationErrors: v.errors.length, bytes: bytes }));
}
main();
