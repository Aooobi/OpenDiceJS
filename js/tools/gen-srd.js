/* ==== gen-srd.js · SRD 5.1 数据包（W5-16） · 2026-11-15 ====
   源：5e.kiwee.top 的 5eTools 镜像，只取 srd:true 的条目（MM/PHB/DMG 的 SRD 5.1 子集）。
   产物：content-packs/srd-2014/{monsters,spells,items}.json + manifest.json + LICENSE。
   ⚠ 生成物入库（CC-BY-4.0）；重新生成需网络，会改变 fetchedAt/sha。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'content-packs', 'srd-2014');
const SOURCES = {
  monsters: 'https://5e.kiwee.top/data/bestiary/bestiary-mm.json',
  spells: 'https://5e.kiwee.top/data/spells/spells-phb.json',
  items: 'https://5e.kiwee.top/data/items.json'
};
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'OpenDiceJS gen-srd/1' } });
  if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
  return r.json();
}
async function main() {
  const monsters = (await fetchJson(SOURCES.monsters)).monster || [];
  const spells = (await fetchJson(SOURCES.spells)).spell || [];
  const items = (await fetchJson(SOURCES.items)).item || [];
  const mm = monsters.filter(x => x && x.srd === true);
  const ms = spells.filter(x => x && x.srd === true);
  const mi = items.filter(x => x && x.srd === true);
  if (!mm.length || !ms.length || !mi.length) throw new Error('SRD 过滤结果为空，源可能变了');
  fs.mkdirSync(OUT, { recursive: true });
  const write = (name, arr) => {
    const body = JSON.stringify(arr, null, 2);
    fs.writeFileSync(path.join(OUT, name), body, 'utf8');
    return { file: name, count: arr.length, bytes: Buffer.byteLength(body, 'utf8'), sha256: sha256(body) };
  };
  const parts = {
    monsters: write('monsters.json', mm),
    spells: write('spells.json', ms),
    items: write('items.json', mi)
  };
  const attribution = 'SRD 5.1 © Wizards of the Coast LLC, licensed under CC-BY-4.0. ' +
    'Chinese fields via 5e.kiwee.top (5eTools mirror); filtered to srd:true entries. ' +
    'This pack is a transformed subset for OpenDiceJS.';
  const manifest = {
    pack: 'srd-2014', rules: 'SRD 5.1', license: 'CC-BY-4.0',
    attribution: attribution,
    source: SOURCES,
    fetchedAt: new Date().toISOString(),
    counts: { monsters: mm.length, spells: ms.length, items: mi.length },
    files: [parts.monsters, parts.spells, parts.items]
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(OUT, 'LICENSE.txt'),
    'SRD 5.1 content is licensed under Creative Commons Attribution 4.0 International (CC-BY-4.0).\n' +
    'https://creativecommons.org/licenses/by/4.0/\n\n' +
    'Attribution: SRD 5.1 © Wizards of the Coast LLC. Chinese fields retrieved from 5e.kiwee.top (5eTools mirror), ' +
    'filtered to srd:true entries; this is a transformed subset for OpenDiceJS.\n', 'utf8');
  fs.writeFileSync(path.join(OUT, 'README.md'),
    '# SRD 5.1 数据包\n\n' +
    '- 怪物 ' + mm.length + ' / 法术 ' + ms.length + ' / 物品 ' + mi.length + '\n' +
    '- 许可：CC-BY-4.0（见 LICENSE.txt）\n' +
    '- 源：5e.kiwee.top 的 5eTools 镜像，仅 srd:true 条目\n' +
    '- 生成：node js/tools/gen-srd.js\n', 'utf8');
  /* W5-16 运行时轻量索引：只带名字，不复制全量数据；图鉴据此打 SRD 徽章。 */
  const names = {
    monster: mm.map(x => x.name).filter(Boolean),
    spell: ms.map(x => x.name).filter(Boolean),
    item: mi.map(x => x.name).filter(Boolean)
  };
  const idx = '/* js/srd-index.js · W5-16 SRD 名字索引（生成物，勿手改）\n' +
    '   源：content-packs/srd-2014/*.json；生成：node js/tools/gen-srd.js\n' +
    '   用途：图鉴给官方条目打「SRD 5.1」徽章，不复制全量数据。 */\n' +
    '(function () {\n' +
    '  var OD = window.OD || {};\n' +
    '  var N = ' + JSON.stringify(names) + ';\n' +
    '  OD.SRD_NAMES = N;\n' +
    '  var SET = { monster: new Set(N.monster), spell: new Set(N.spell), item: new Set(N.item) };\n' +
    '  OD.srdHas = function (kind, name) { return !!(SET[kind] && SET[kind].has(String(name == null ? "" : name))); };\n' +
    '})();\n';
  fs.writeFileSync(path.join(ROOT, 'js', 'srd-index.js'), idx, 'utf8');
  console.log(JSON.stringify(manifest.counts) + ' → ' + path.relative(ROOT, OUT));
}
main().catch(e => { console.error(e.message); process.exit(1); });
