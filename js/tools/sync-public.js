/* ==== sync-public.js · 导出公开源码树（R2） · 2026-12-06 ====
   用法：
     node js/tools/sync-public.js --dry-run
     node js/tools/sync-public.js --write
   目标：默认 ../OpenDiceJS-public（与开发仓库同级）。
   原则：白名单复制；data.js 用公开骨架；index.html 用公开脚本顺序；
         不带 dnd参考文件/worlds/data/assets 图片/bgm/非 SRD 生成物。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const argv = process.argv.slice(2);
const write = argv.indexOf('--write') >= 0;
const dry = !write || argv.indexOf('--dry-run') >= 0;
function arg(n, d) { const f = '--' + n; const i = argv.indexOf(f); if (i >= 0 && argv[i + 1]) return argv[i + 1]; const e = argv.find(x => x.indexOf(f + '=') === 0); return e ? e.slice(f.length + 1) : d; }
const TARGET = path.resolve(arg('target', path.join(path.dirname(ROOT), 'OpenDiceJS-public')));
if (TARGET === ROOT) { console.error('目标不能是开发仓库本身'); process.exit(1); }
if (path.basename(TARGET) !== 'OpenDiceJS-public' && argv.indexOf('--force') < 0) {
  console.error('目标目录名不是 OpenDiceJS-public；如确认请加 --force'); process.exit(1);
}

const TOP_JS_EXCLUDE = new Set([
  'data.js', 'data.public.js', 'monsters-5etools-2014.js', 'monsters-wdh-2014.js',
  'monster-universal.js', 'items-official.js', 'spells.js', 'spells-bg3.js',
  'scrolls.js', 'db-extra.js', 'data-waterdeep.js', 'phb.js'
]);
const TOOL_EXCLUDE = new Set(['git-backup.js', 'snapshot.js']);
const SKIP_DIRS = new Set(['bestiary', 'test', '_backup-20260907', '.backup-before-datapath']);

function listFiles() {
  const out = [];
  function walk(src, rel) {
    fs.readdirSync(src, { withFileTypes: true }).forEach(e => {
      const p = path.join(src, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) return;
        if (rel === '' && (e.name === 'data' || e.name === 'worlds' || e.name === 'dnd参考文件' || e.name === 'logs' || e.name === 'scratch' || e.name === 'memory' || e.name === 'assets' || e.name === 'bgm' || e.name === 'dice' || e.name === 'runtime' || e.name === 'plans' || e.name === '.dsh')) return;
        if (rel === 'js' && e.name === 'tools') { walk(p, r); return; }
        walk(p, r);
        return;
      }
      if (!e.isFile()) return;
      if (rel === 'js' && (TOP_JS_EXCLUDE.has(e.name))) return;
      if (rel === 'js/tools' && TOOL_EXCLUDE.has(e.name)) return;
      if (r === 'index.html' || r === 'js/data.js') return;
      out.push({ src: p, rel: r });
    });
  }
  ['css', 'server', 'prompts', 'workflows'].forEach(d => { if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d), d); });
  walk(path.join(ROOT, 'js'), 'js');
  ['LICENSE', 'NOTICE', '.gitattributes', 'OpenDice.vbs', 'start-servers.bat', 'console.html'].forEach(f => { const p = path.join(ROOT, f); if (fs.existsSync(p)) out.push({ src: p, rel: f }); });
  ['packaging/OpenDiceJS-Launcher.cs', 'packaging/build-lazy-pack.ps1', 'packaging/README.md'].forEach(f => { const p = path.join(ROOT, f); if (fs.existsSync(p)) out.push({ src: p, rel: f }); });
  if (fs.existsSync(path.join(ROOT, 'content-packs', 'demo-adventures.json'))) out.push({ src: path.join(ROOT, 'content-packs', 'demo-adventures.json'), rel: 'content-packs/demo-adventures.json' });
  if (fs.existsSync(path.join(ROOT, 'assets', 'README.md'))) out.push({ src: path.join(ROOT, 'assets', 'README.md'), rel: 'assets/README.md' });
  if (fs.existsSync(path.join(ROOT, 'assets', 'manifest.example.json'))) out.push({ src: path.join(ROOT, 'assets', 'manifest.example.json'), rel: 'assets/manifest.example.json' });
  return out;
}

const files = listFiles();
const total = files.reduce((n, f) => n + fs.statSync(f.src).size, 0);
console.log('目标：' + TARGET);
console.log('复制：' + files.length + ' 个文件 / ' + (total / 1048576).toFixed(2) + ' MB（另加 data.js 骨架、index.html、SRD engine）');
if (dry && !write) {
  files.slice(0, 40).forEach(f => console.log('  ' + f.rel));
  if (files.length > 40) console.log('  …');
  console.log('dry-run；加 --write 执行。');
  process.exit(0);
}

/* 清掉旧代码目录（保留 README/docs/.github/assets/content-packs 原始数据） */
['js', 'css', 'server', 'prompts', 'workflows'].forEach(d => {
  const p = path.join(TARGET, d);
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
});
const engine = path.join(TARGET, 'content-packs', 'srd-2014', 'engine');
if (fs.existsSync(engine)) fs.rmSync(engine, { recursive: true, force: true });

files.forEach(f => {
  const dst = path.join(TARGET, f.rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(f.src, dst);
});

/* SRD 原始数据 + engine */
const srd = path.join(ROOT, 'content-packs', 'srd-2014');
const srdDst = path.join(TARGET, 'content-packs', 'srd-2014');
fs.mkdirSync(srdDst, { recursive: true });
fs.readdirSync(srd, { withFileTypes: true }).forEach(e => {
  if (e.name === 'engine') return;
  const a = path.join(srd, e.name), b = path.join(srdDst, e.name);
  if (e.isDirectory()) fs.cpSync(a, b, { recursive: true });
  else fs.copyFileSync(a, b);
});
fs.cpSync(path.join(srd, 'engine'), path.join(srdDst, 'engine'), { recursive: true });

/* 公开骨架 + 公开 index */
cp.execFileSync(process.execPath, [path.join(ROOT, 'js', 'tools', 'gen-public-data.js'), '--out', path.join(TARGET, 'js', 'data.js')], { stdio: 'inherit' });
cp.execFileSync(process.execPath, [path.join(ROOT, 'js', 'tools', 'gen-public-index.js'), '--out', path.join(TARGET, 'index.html')], { stdio: 'inherit' });

let bytes = 0, n = 0;
(function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) { n++; bytes += fs.statSync(p).size; } }); })(TARGET);
console.log('✅ 写出：' + n + ' 个文件 / ' + (bytes / 1048576).toFixed(2) + ' MB');
