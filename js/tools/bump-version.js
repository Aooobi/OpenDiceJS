/* ============================================================
   bump-version.js · 版本号统一 bump（2026-09-18 事故后新增）
   职责：把 index.html 里所有 `?v=<旧串>` 一次替换为 `?v=<新串>`。
   为什么必须用字节级替换（惨痛教训）：
     本项目 index.html 含**非 UTF-8 字节**（历史遗留的 GBK 片段）。
     用 PowerShell `(Get-Content -Raw) -replace ... | Set-Content` 往返会按错的码页解码再编码，
     把「汉字 + 紧跟的 <」这一对吃掉 → 每处闭合标签都变成 `/div>`、`<title>` 不闭合并吞掉
     `<link rel=stylesheet>` → **CSS 不加载 → 整个游戏白屏**（2026-09-18 实际发生过，
     35 处结构损坏 + 110 个字符丢失，靠 09-02 的 OpenDiceJS.rar 快照 + 人工逐个恢复）。
   用法：node js/tools/bump-version.js            # 自动把当前串 +1（gr23 → gr24）
        node js/tools/bump-version.js 20260918gr30   # 指定新串
   ⚠ 2026-09-22 起：bump 成功后**自动做一次源码快照**到项目外 `..\_snapshots-OpenDiceJS\<新串>\`
     （起因：battle.js 被写坏成 0 字节、本项目无 git，靠考古式恢复才救回来 —— 见 snapshot.js 头注释）。
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const P = path.join(__dirname, '..', '..', 'index.html');
let buf = fs.readFileSync(P);
// 找出当前所有 ?v= 串（只按字节找 ASCII）
const re = /\?v=([0-9a-z]+)/g;
const found = new Set();
const text = buf.toString('latin1');
let m;
while ((m = re.exec(text)) !== null) found.add(m[1]);
if (found.size !== 1) {
  console.error('❌ index.html 里的 ?v= 串不是唯一值：' + [...found].join(', ') + '（先手动统一）');
  process.exit(1);
}
const oldV = [...found][0];
let newV = process.argv[2];
/* ⚠ 2026-10-01 真实事故：我手滑跑了 `node js/tools/bump-version.js --help`（想查帮助），
   它把 `--help` 当新版本串写进了 33 处 → 而下面的 `/?v=([0-9a-z]+)/` **匹配不到 `--help`**
   ⇒ 工具自己再也认不出当前串（found.size=0 直接退出），只能写字节级脚本手工救回来。
   ⇒ 加护栏：新串必须是 [0-9a-z]+（与识别用正则同一字符集），否则直接拒。 */
if (newV && !/^[0-9a-z]+$/.test(newV)) {
  console.error('❌ 版本串只允许 [0-9a-z]+（收到 ' + JSON.stringify(newV) + '）——这多半是手滑（比如把 --help 当参数）');
  process.exit(1);
}
if (!newV) {
  const mm = oldV.match(/^(.*?)(\d+)$/);
  newV = mm ? mm[1] + (parseInt(mm[2], 10) + 1) : oldV + 'b';
}
const from = Buffer.from('?v=' + oldV), to = Buffer.from('?v=' + newV);
/* ⚠ 2026-09-22 加护栏：`from === to` 时下面的 `while (indexOf(from))` 会**替换成同样的字节 ⇒ 死循环**。
   （`node js/tools/bump-version.js <当前串>` 是个很容易手滑的操作。） */
if (oldV === newV) { console.error('❌ 新旧版本串相同（' + oldV + '）——无需 bump，已退出'); process.exit(1); }
let i, n = 0;
while ((i = buf.indexOf(from)) >= 0) { buf = Buffer.concat([buf.subarray(0, i), to, buf.subarray(i + from.length)]); n++; }
fs.writeFileSync(P, buf);
console.log('✅ ' + oldV + ' → ' + newV + '：替换 ' + n + ' 处（字节级，不碰中文）');
/* 2026-09-22：bump 成功后**自动快照源码集**（见 snapshot.js 头注释）。
   快照失败只告警、不影响 bump 结果（工具不能因为副作用挂掉）。 */
try {
  const { snapshot } = require('./snapshot.js');
  snapshot(newV);
} catch (e) {
  console.error('⚠ 快照失败（bump 已生效）：' + e.message + '——可手动 `node js/tools/snapshot.js ' + newV + '`');
}
