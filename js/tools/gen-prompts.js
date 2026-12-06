/* ============================================================
   gen-prompts.js · 提示词文件夹 → js/prompts.js（**产物，勿手改**）
   运行：node js/tools/gen-prompts.js
   源：prompts/*.txt   —— **只认 .txt**，其他后缀一律忽略（含子目录不递归）
   产物：js/prompts.js → OD.PROMPTS = [{ file, content }, ...]
                        + OD.promptsBlock() 拼接文本（每块以 ["文件名"] 开头、块间用空格分开）

   为什么要有生成器（而不是运行时读文件夹）：
   本应用是 **file:// 直接打开**的（README「双击 index.html」），浏览器读不了本地文件夹
   （fetch 本地 txt 会被 CORS 拦），所以只能 Node 侧扫描、落成 JS 再由 <script> 加载。
   ⇒ **改了 prompts/*.txt 之后必须重跑本脚本**，页面才会看到新内容。

   用法约定（用户 2026-09-12 定）：所有 DM 文风/优化类提示词都放 prompts/ 下的 txt；
   prompts.js 里每块以 ["文件名"] 开头做区隔，块之间用空格连接。
   ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'prompts');
const OUT = path.join(ROOT, 'js', 'prompts.js');

if (!fs.existsSync(SRC)) {
  console.error('✗ 找不到提示词目录：' + SRC);
  process.exit(1);
}

// 只取 .txt（用户明确要求：只检测 txt 文本）；排序保证产物稳定（改动可 diff）
const files = fs.readdirSync(SRC)
  .filter(f => /\.txt$/i.test(f))
  .filter(f => { try { return fs.statSync(path.join(SRC, f)).isFile(); } catch (e) { return false; } })
  .sort();

if (!files.length) {
  console.warn('⚠ prompts/ 下没有 .txt 文件——将生成空提示词表');
}

const items = files.map(f => ({
  file: f.replace(/\.txt$/i, ''),           // 区块标题用不带后缀的文件名
  content: fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\r\n/g, '\n').trim()
}));

const out = `/* ============================================================
   prompts.js · **生成产物，请勿手改**
   源：prompts/*.txt  ——  改完跑：node js/tools/gen-prompts.js
   生成时间戳不写入（避免每次无改动也产生 diff）
   共 ${items.length} 个提示词块：${items.map(i => i.file).join(' / ') || '（无）'}
   ============================================================ */
window.OD = window.OD || {};

/** 提示词块（按文件名排序）：[{ file, content }] */
OD.PROMPTS = ${JSON.stringify(items, null, 2)};

/** 拼接成一个文本块：每块以 ["文件名"] 开头，块之间用空格分开（用户约定的格式） */
OD.promptsBlock = function () {
  return (OD.PROMPTS || []).map(function (p) { return '["' + p.file + '"] ' + p.content; }).join(' ');
};

/** 按文件名取单块（NPC 对话 / 场景 / 死者交谈等特化请求用；找不到返回空串） */
OD.promptOf = function (name) {
  var p = (OD.PROMPTS || []).filter(function (x) { return x && x.file === name; })[0];
  return p ? String(p.content || '') : '';
};
`;

fs.writeFileSync(OUT, out, 'utf8');
console.log('✅ 生成 ' + path.relative(ROOT, OUT) + '（' + items.length + ' 块：' +
  (items.map(i => i.file).join('、') || '无') + '）');
