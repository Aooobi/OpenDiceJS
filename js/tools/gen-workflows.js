/* 生成 js/workflows.js（W10-02 的浏览器内嵌版；唯一源 = workflows/*.json） */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..', '..');
const names = ['txt2img', 'npc-portrait', 'scene'];
const obj = {};
names.forEach(n => { obj[n.replace('-', '')] = JSON.parse(fs.readFileSync(path.join(root, 'workflows', n + '.json'), 'utf8')); });
const js = '/* ==== workflows.js · ComfyUI 工作流（由 workflows/*.json 生成） · 2026-11-15 ====\n' +
  '   生成器：node js/tools/gen-workflows.js（手改请在 JSON 改，别手改这里）\n' +
  '   ============================================================== */\n' +
  "'use strict';\nvar OD = window.OD || {};\nOD.WORKFLOWS = " + JSON.stringify(obj, null, 2) + ";\n" +
  "if (typeof module !== 'undefined' && module.exports) module.exports = OD.WORKFLOWS;\n";
fs.writeFileSync(path.join(root, 'js', 'workflows.js'), js, 'utf8');
console.log('workflows.js ←', names.join(', '));
