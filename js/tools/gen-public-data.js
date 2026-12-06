/* ==== gen-public-data.js · 生成公开 data.js 骨架（R2） · 2026-12-06 ====
   输入：js/data.js（完整手写数据）
   输出：公开树 js/data.js —— 只保留函数/演示/规则常量，清空所有内容块。
   用法：node js/tools/gen-public-data.js --out ../OpenDiceJS-public/js/data.js
   说明：不做文本替换式“删内容”，而是逐块识别顶层赋值，避免误删函数。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const argv = process.argv.slice(2);
function arg(n, d) {
  const flag = '--' + n;
  const i = argv.indexOf(flag);
  if (i >= 0 && argv[i + 1]) return argv[i + 1];
  const eq = argv.find(x => x.indexOf(flag + '=') === 0);
  return eq ? eq.slice(flag.length + 1) : d;
}
const out = path.resolve(arg('out', path.join(ROOT, 'js', 'data.public.js')));
const srcFile = path.join(ROOT, 'js', 'data.js');
const src = fs.readFileSync(srcFile, 'utf8');

const TARGETS = ['RACES', 'CLASSES', 'BACKGROUNDS', 'SPELLS', 'FEATS', 'SUBCLASSES',
  'SKILLS', 'ITEMS', 'MONSTERS', 'SUMMONS', 'FIGHTING_STYLES', 'METAMAGIC',
  'INVOCATIONS', 'ELEMENTAL_DISCIPLINES', 'PACT_BOONS', 'PACT_WEAPONS',
  'MANEUVERS', 'RUNES', 'ARCANE_SHOTS', 'DEMO_SCRIPTS', 'DEMO_WORLDBOOKS'];

function findBlock(text, name) {
  const re = new RegExp('^OD\\.' + name + '\\s*=\\s*', 'm');
  const m = re.exec(text);
  if (!m) return null;
  const start = m.index;
  let i = m.index + m[0].length;
  const open = text[i];
  if (open !== '[' && open !== '{') return null;
  let depth = 0, quote = null, line = false, block = false;
  for (let j = i; j < text.length; j++) {
    const ch = text[j], next = text[j + 1];
    if (line) { if (ch === '\n') line = false; continue; }
    if (block) { if (ch === '*' && next === '/') { block = false; j++; } continue; }
    if (quote) {
      if (ch === '\\') { j++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') { line = true; j++; continue; }
    if (ch === '/' && next === '*') { block = true; j++; continue; }
    if (ch === '"' || ch === "'" || ch === '\x60') { quote = ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') {
      depth--;
      if (depth === 0) {
        let k = j + 1;
        while (k < text.length && /\s/.test(text[k])) k++;
        if (text[k] === ';') k++;
        return { start, end: k, kind: open };
      }
    }
  }
  return null;
}

let text = src;
const found = [];
TARGETS.forEach(name => {
  const b = findBlock(text, name);
  if (!b) { console.error('⚠ 找不到内容块：' + name); return; }
  const empty = b.kind === '[' ? '[]' : '{}';
  text = text.slice(0, b.start) + 'OD.' + name + ' = ' + empty + ';' + text.slice(b.end);
  found.push(name);
});

text = '/* ==== data.js · 公开骨架（R2 生成） · 2026-12-06 ====\n' +
  '   只保留规则函数 / 演示书 / 规则常量；RACES/CLASSES/SPELLS/ITEMS/MONSTERS 等由\n' +
  '   content-packs/srd-2014/engine/core.js + 内容包提供。\n' +
  '   生成：node js/tools/gen-public-data.js；勿手改。\n' +
  '   ============================================================== */\n' + text;

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, text, 'utf8');

/* 语法/契约自检：在独立 vm 里跑，确认没有残留内容 */
const vm = require('vm');
const sandbox = { window: {}, console, document: undefined };
sandbox.window.OD = {};
try {
  vm.runInNewContext(text, sandbox, { timeout: 10000 });
  const OD = sandbox.window.OD;
  const loaded = {
    RACES: (OD.RACES || []).length, CLASSES: (OD.CLASSES || []).length,
    SPELLS: Object.keys(OD.SPELLS || {}).length, ITEMS: (OD.ITEMS || []).length,
    MONSTERS: (OD.MONSTERS || []).length, SUBCLASSES: Object.keys(OD.SUBCLASSES || {}).length,
    DEMO_WORLDBOOKS: (OD.DEMO_WORLDBOOKS || []).length,
    hasSkillTable: !!OD.SKILL_TABLE, hasClassRest: !!OD.CLASS_REST
  };
  console.log(JSON.stringify({ out: out, found: found.length, bytes: text.length, loaded: loaded }, null, 2));
} catch (e) {
  console.error('公开骨架语法自检失败：' + e.message);
  process.exit(1);
}
