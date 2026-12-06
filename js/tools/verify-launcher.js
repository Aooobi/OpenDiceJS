/* verify-launcher.js · VBS 启动器静态守卫（2026-10-17 转型 M0） */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
let passed = 0, failed = 0;
function ok(c, m) { if (c) passed++; else { failed++; console.error('  ✗ ' + m); } }
const f = path.join(ROOT, 'OpenDice.vbs');
ok(fs.existsSync(f), 'OpenDice.vbs 存在');
const s = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
ok(s.indexOf('--auto-port') >= 0, '★ 用 --auto-port');
ok(s.indexOf(', 0, False') >= 0, '★ 隐藏窗口启动（windowStyle=0）');
ok(s.indexOf('.run\\port') >= 0, '读 .run/port');
ok(s.indexOf('closed.json') >= 0, '启动清 closed.json');
ok(s.indexOf('MsgBox') >= 0, '失败有 MsgBox');
ok(s.indexOf('console.html') < 0, '★ 不自动打开 console.html');
ok(s.indexOf('runtime\\node.exe') >= 0, '优先便携 runtime/node.exe');
ok(s.indexOf('opendice://start') >= 0, '★ 识别 opendice://start 协议');
ok(s.indexOf('URL Protocol') >= 0 && s.indexOf('HKCU') >= 0, '★ 注册 HKCU 自定义协议');
ok(s.indexOf('RegWrite') >= 0 && s.indexOf('shell\\open\\command') >= 0, '…写 shell\\open\\command');
ok(/If startOnly Then[\s\S]{0,120}WriteLog "start-only: server on "/.test(s), '★ start-only 不打开游戏页');
console.log(passed + ' 通过, ' + failed + ' 失败');
process.exit(failed ? 1 : 0);
