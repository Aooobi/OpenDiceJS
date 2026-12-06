/* ============================================================
   newlog.js · 日志规约工具（2026-09-22 用户拍板：日志不许再堆在项目根目录）
   约定：**所有新日志 = `logs/<YYYYMMDD-HHmmss>-<名字>.log`**；查日志也在这个目录里查。
   为什么：根目录曾经堆了 150+ 个 `_tmp-*.log`（一次全量 40KB、一次报错几十 KB），
   既难找、又把"源码集"淹了；而 `git` 不存在，靠人肉辨认更贵。

   用法：
     node js/tools/newlog.js battle-flow        # 打印一个**新的**带时间戳的日志路径（幂等：只打印不建文件）
       → logs/20260922-110530-battle-flow.log
       典型接法（PowerShell）：
         $log = node js/tools/newlog.js battle-flow
         node js/test/battle-flow.test.js *> $log 2>&1
     node js/tools/newlog.js --list [n]         # 列最近 n 条日志（默认 15）：时间 / 大小 / 名字
     node js/tools/newlog.js --tidy             # 把**项目根目录**里遗留的 *.log 归位到 logs/（按 mtime 加时间戳前缀）
                                                # ⚠ 最近 2 分钟内改动过的文件会跳过（可能正在被后台作业写）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LOGS = path.join(ROOT, 'logs');

function pad(n) { return String(n).padStart(2, '0'); }
function stamp(d) {
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' +
    pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}
function ensure() { fs.mkdirSync(LOGS, { recursive: true }); }
function safeSlug(s) { return String(s || 'log').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'log'; }

function newPath(slug) {
  ensure();
  return path.join(LOGS, stamp(new Date()) + '-' + safeSlug(slug) + '.log');
}
function list(n) {
  if (!fs.existsSync(LOGS)) { console.log('（logs/ 还不存在）'); return; }
  const files = fs.readdirSync(LOGS).filter(f => f.endsWith('.log'))
    .map(f => { const st = fs.statSync(path.join(LOGS, f)); return { f, size: st.size, t: st.mtime }; })
    .sort((a, b) => b.t - a.t).slice(0, n || 15);
  if (!files.length) { console.log('（logs/ 里还没有日志）'); return; }
  files.forEach(x => console.log('  ' + x.t.toISOString().slice(0, 19).replace('T', ' ') + '  ' +
    String((x.size / 1024).toFixed(1)).padStart(8) + ' KB  ' + x.f));
  console.log('—— logs/ 共 ' + fs.readdirSync(LOGS).filter(f => f.endsWith('.log')).length + ' 条（' + LOGS + '）');
}
/** 把根目录遗留 *.log 归位（含 `_tmp-` 前缀的），按 mtime 加时间戳前缀；返回 {moved, skipped} */
function tidy() {
  ensure();
  const now = Date.now();
  let moved = 0; const skipped = [];
  fs.readdirSync(ROOT).filter(f => /\.log$/i.test(f)).forEach(f => {
    const src = path.join(ROOT, f);
    const st = fs.statSync(src);
    if (!st.isFile()) return;
    if (now - st.mtimeMs < 120000) { skipped.push(f + '（2 分钟内改动过，可能正在被写）'); return; }
    const base = f.replace(/^_tmp-/, '');
    let dest = path.join(LOGS, stamp(st.mtime) + '-' + base);
    let k = 1;
    while (fs.existsSync(dest)) dest = path.join(LOGS, stamp(st.mtime) + '-' + k++ + '-' + base);
    fs.renameSync(src, dest);
    moved++;
  });
  return { moved, skipped };
}

if (require.main === module) {
  const a = process.argv[2];
  if (a === '--list' || a === '-l') list(parseInt(process.argv[3], 10) || 15);
  else if (a === '--tidy') {
    const r = tidy();
    console.log('🧹 归位 ' + r.moved + ' 个日志 → ' + LOGS);
    r.skipped.forEach(s => console.log('   ⏭ 跳过 ' + s));
  } else console.log(newPath(a));
}
module.exports = { newPath, list, tidy, LOGS };
