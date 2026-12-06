/* ==== gen-public-index.js · 生成公开 index.html（R2） · 2026-12-06 ====
   去开发 index 里的非 SRD 数据脚本，换成：
     data.js（公开骨架） → engine/core.js → … → monsters.js → srd-index.js
     → engine/monsters/index.js → app.js
   仍保留零构建的 script 顺序；不生成新框架。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const argv = process.argv.slice(2);
function arg(n, d) { const f = '--' + n; const i = argv.indexOf(f); if (i >= 0 && argv[i + 1]) return argv[i + 1]; const e = argv.find(x => x.indexOf(f + '=') === 0); return e ? e.slice(f.length + 1) : d; }
const src = path.resolve(arg('src', path.join(ROOT, 'index.html')));
const out = path.resolve(arg('out', path.join(ROOT, 'scratch', '_public-index.html')));
let html = fs.readFileSync(src, 'utf8');

const ver = (/\?v=([0-9a-z]+)/.exec(html) || [])[1] || '';
const REMOVE = [
  'js/monsters-5etools-2014.js', 'js/monsters-wdh-2014.js', 'js/monster-universal.js',
  'js/items-official.js', 'js/spells.js', 'js/spells-bg3.js', 'js/scrolls.js',
  'js/db-extra.js', 'js/data-waterdeep.js', 'js/phb.js'
];

html = html.replace(/^[ \t]*<script src="([^"]+)"><\/script>\s*$/gm, function (line, srcPath) {
  const p = srcPath.split('?')[0];
  if (REMOVE.indexOf(p) >= 0) return '';
  if (p.indexOf('js/bestiary/') === 0) return '';
  return line;
});

const q = ver ? ('?v=' + ver) : '';
const core = '    <script src="content-packs/srd-2014/engine/core.js' + q + '"></script>';
html = html.replace(/(<script src="js\/data\.js[^"]*"><\/script>)/, '$1\n' + core);

const mon = '    <script src="content-packs/srd-2014/engine/monsters/index.js' + q + '"></script>';
if (/<script src="js\/srd-index\.js[^"]*"><\/script>/.test(html)) {
  html = html.replace(/(<script src="js\/srd-index\.js[^"]*"><\/script>)/, '$1\n' + mon);
} else {
  html = html.replace(/(<script src="js\/books\/demos\.js[^"]*"><\/script>)/, '$1\n    <script src="js/srd-index.js' + q + '"></script>\n' + mon);
}

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html, 'utf8');
console.log(JSON.stringify({ src: src, out: out, version: ver, bytes: html.length }, null, 2));
