/* ============================================================
   check-dom.js · index.html / JS 「引号被吞 + id 引用」体检（2026-09-18 事故后新增）
   ------------------------------------------------------------------
   为什么要这个工具（两次真实事故，同源）：
     ① 2026-09-18 白屏：用 PowerShell `(Get-Content -Raw) -replace … | Set-Content`
        批量替换 `?v=` 时，本环境按 **GBK(936)** 解码再编码，把「汉字 + 紧跟的 <」里那个 `<` 吃掉
        → 35 处闭合标签损坏 → `<title>` 不闭合吞掉 `<link rel=stylesheet>` → **CSS 不加载、整页白屏**。
     ② 2026-09-18 战斗模块消失：`index.html` 里 `#btnBattleBag` 的 `title="…（右键 = 投掷）`
        **缺了收尾引号**，HTML tokenizer 把后面的 `>` 吞进属性值，一路吃到下一行
        `<button … id="btnBattleEndTurn"` 的引号才闭合 → **「结束回合」按钮没进 DOM**
        → `battle.js` 里 `$('btnBattleEndTurn').onclick = …` 抛 TypeError
        → **整个 battle.js IIFE 中断、`OD.battle` 永远没被赋值** → fight 指令/读档/开始冒险全废。
   这两类问题的共同点：**不报"文件坏了"，只在浏览器里以诡异症状出现**，Node 单测完全看不见
   （测试用 DOM stub，`getElementById` 永远返回对象，不会 null）。
   所以本工具做静态体检，**不依赖浏览器**。exit 非零 = 有问题。

   检查项：
     A. index.html 标签属性缺收尾引号（病征②）
     B. index.html 正文里的裸 `<`（会吞掉后续内容）
     C. 非 ASCII 后紧跟裸 `<`（病征①的原始特征）
     D. 所有 js/*.js 用 node:vm 编译（引号被吃 → SyntaxError）
     E. 运行时代码里 `$('id')` / `getElementById('id')` 引用的 id 是否存在于 index.html
        （**这是病征②能炸掉整个模块的直接原因**；动态创建的 id 会自动放行）
     F. index.html 结构自检：U+FFFD、标签开闭配平、`?v=` 处数与串一致（处数动态 = script+link）

   用法：node js/tools/check-dom.js        （exit 0 = 干净）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const IDX = path.join(ROOT, 'index.html');
const html = fs.readFileSync(IDX, 'utf8');

let problems = 0;
const rel = p => path.relative(ROOT, p).replace(/\\/g, '/');
const lineOf = (src, i) => src.slice(0, i).split('\n').length;
const atLine = (src, i) => src.split('\n')[lineOf(src, i) - 1];
const clip = (s, n) => String(s).replace(/\s+/g, ' ').trim().slice(0, n || 150);

function bad(head, where, text, extra) {
  problems++;
  console.log('❌ ' + head + '  ' + where);
  if (text) console.log('    ' + clip(text, 190));
  if (extra) console.log('    → ' + extra);
}

/* ================= A/C：HTML 文本区（去 script/style/注释） ================= */
const maskedHtml = html
  .replace(/<script\b[\s\S]*?<\/script>/gi, m => ' '.repeat(m.length))
  .replace(/<style\b[\s\S]*?<\/style>/gi, m => ' '.repeat(m.length))
  .replace(/<!--[\s\S]*?-->/g, m => ' '.repeat(m.length));

/* A. 标签属性缺收尾引号 */
(function scanTagQuotes() {
  console.log('== A. index.html 标签属性引号配平 ==');
  let pos = 0, hit = 0;
  while (true) {
    const lt = maskedHtml.indexOf('<', pos);
    if (lt < 0) break;
    const c = maskedHtml[lt + 1];
    if (!/[a-zA-Z]/.test(c || '')) { pos = lt + 1; continue; }   // 注释/闭合/裸<
    let i = lt + 1, inQ = null, end = -1;
    while (i < maskedHtml.length) {
      const ch = maskedHtml[i];
      if (inQ) { if (ch === inQ) inQ = null; }          // 引号内的 > 无害
      else if (ch === '"' || ch === "'") inQ = ch;
      else if (ch === '>') { end = i; break; }
      i++;
    }
    if (inQ) {
      hit++;
      bad('属性缺收尾引号', 'index.html:' + lineOf(html, lt), atLine(html, lt),
        '从 < 起找不到属性收尾 ' + inQ + '（会吞掉后面的标签 → 元素消失 → JS 取值 null）');
      pos = i;
      continue;
    }
    pos = end >= 0 ? end + 1 : lt + 1;
  }
  if (!hit) console.log('   ✅ 全部标签引号配平');
})();

/* B. 正文里的裸 < */
(function scanBareLt() {
  console.log('== B. index.html 正文裸 < ==');
  const re = /<(?![a-zA-Z/!?])/g;
  let m, hit = 0;
  while ((m = re.exec(maskedHtml))) {
    hit++;
    bad('正文裸 <（会吞掉后续内容）', 'index.html:' + lineOf(html, m.index), atLine(html, m.index));
  }
  if (!hit) console.log('   ✅ 无裸 <');
})();

/* C. 非 ASCII 后紧跟裸 < */
(function scanCjkLt() {
  console.log('== C. 非 ASCII 后紧跟裸 <（病征①特征）==');
  const re = /[^\x00-\x7F]<(?!\/?[a-zA-Z!?])/g;
  let m, hit = 0;
  while ((m = re.exec(maskedHtml))) {
    hit++;
    bad('非 ASCII 后紧跟裸 <', 'index.html:' + lineOf(html, m.index), atLine(html, m.index));
  }
  if (!hit) console.log('   ✅ 无');
})();

/* ================= D：JS 编译 ================= */
console.log('== D. js/**.js 语法编译（node:vm）==');
(function scanJs() {
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!/^(node_modules|\.git|test|tools|dnd参考文件|_archive)$/.test(e.name)) walk(p); }
      else if (/\.js$/.test(e.name)) files.push(p);
    }
  })(path.join(ROOT, 'js'));
  let failed = 0;
  for (const f of files) {
    try { new vm.Script(fs.readFileSync(f, 'utf8'), { filename: f }); }
    catch (e) {
      failed++;
      const m = /:(\d+)/.exec(String(e.stack || '').split('\n')[1] || String(e.stack || '').split('\n')[0] || '');
      const src = fs.readFileSync(f, 'utf8');
      const ln = m ? +m[1] : 0;
      bad('JS 语法错误', rel(f) + (ln ? ':' + ln : ''), ln ? src.split('\n')[ln - 1] : '', e.message);
    }
  }
  if (!failed) console.log('   ✅ ' + files.length + ' 个运行时 JS 全部编译通过');
})();

/* ================= E：id 引用 ================= */
console.log('== E. JS 引用的 id 是否存在于 index.html ==');
(function scanIds() {
  const htmlIds = new Set();
  let m;
  const idRe = /\bid="([^"]+)"/g;
  while ((m = idRe.exec(html))) htmlIds.add(m[1]);
  // 动态创建判定依据：全库源码（含子目录，去掉 test/tools）
  const allSrc = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!/^(node_modules|\.git|test|tools|dnd参考文件|_archive)$/.test(e.name)) walk(p); }
      else if (/\.js$/.test(e.name)) allSrc.push(fs.readFileSync(p, 'utf8'));
    }
  })(path.join(ROOT, 'js'));
  const all = allSrc.join('\n');

  let missing = 0;
  for (const f of (function () {
    const out = [];
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (!/^(node_modules|\.git|test|tools|dnd参考文件|_archive)$/.test(e.name)) walk(p); }
        else if (/\.js$/.test(e.name)) out.push(p);
      }
    })(path.join(ROOT, 'js'));
    return out;
  })()) {
    const src = fs.readFileSync(f, 'utf8');
    const re = /(?:\$\(|getElementById\(\s*)'([A-Za-z][A-Za-z0-9_-]*)'/g;
    let mm;
    while ((mm = re.exec(src))) {
      const id = mm[1];
      if (htmlIds.has(id)) continue;
      // 拼接前缀（如 app.js 的 getElementById('panel-' + name)）——不是完整 id，跳过
      if (id.endsWith('-')) continue;
      // 运行时动态创建（createElement + el.id = 'x' / innerHTML 里 id="x"）→ 放行
      if (new RegExp("id\\s*=\\s*['\"]" + id + "['\"]").test(all)) continue;
      missing++;
      bad('JS 引用了不存在的 id（该处会 null → 可能中断整个模块）',
        rel(f) + ':' + lineOf(src, mm.index), atLine(src, mm.index), '#' + id);
    }
  }
  if (!missing) console.log('   ✅ ' + htmlIds.size + ' 个 html id 覆盖了全部静态引用');
})();

/* ================= F：index.html 结构自检 ================= */
console.log('== F. index.html 结构自检 ==');
(function scanStructure() {
  const fffd = (html.match(/\uFFFD/g) || []).length;
  if (fffd) bad('U+FFFD 乱码字符', 'index.html', '', fffd + ' 处 —— 编码已损坏');
  else console.log('   ✅ U+FFFD = 0');
  const cnt = re => (html.match(re) || []).length;
  const tags = ['html', 'head', 'body', 'main', 'section', 'div', 'span', 'button', 'aside', 'footer', 'header', 'textarea', 'select', 'script'];
  let unbal = 0;
  for (const t of tags) {
    const o = cnt(new RegExp('<' + t + '(?=[ >\\n])', 'g')), c = cnt(new RegExp('</' + t + '>', 'g'));
    if (o !== c) { unbal++; bad('标签开闭不配平', 'index.html <' + t + '>', '', '开=' + o + ' 闭=' + c); }
  }
  if (!unbal) console.log('   ✅ ' + tags.length + ' 类标签开闭全部配平');
  const vs = new Set(); let m;
  const vr = /\?v=([0-9a-z]+)/g;
  while ((m = vr.exec(html))) vs.add(m[1]);
  const total = cnt(/\?v=/g);
  /* 2026-09-23：预期处数**动态算**——原来硬编码 25，加了两个 <script> 就误报
     （而这条检查存在的意义正是"别漏改/别漏加"，硬编码反而会掩盖真问题）。
     口径 = 「每个引用本地 js/css 的 script/link 标签都必须带同一个串」。 */
  const nScript = cnt(/<script[^>]+src=/g), nLink = cnt(/<link[^>]+href=/g);
  const expect = nScript + nLink;
  if (vs.size !== 1 || total !== expect) {
    bad('版本串不统一', 'index.html', '', '种类=' + [...vs].join(',') + ' 处数=' + total +
      '（应为 1 种 / ' + expect + ' 处 = ' + nScript + ' script + ' + nLink + ' link）');
  } else console.log('   ✅ ?v= ' + [...vs][0] + '（' + total + ' 处统一 = ' + nScript + ' script + ' + nLink + ' link）');
})();

console.log('\n' + (problems ? '❌ 合计问题：' + problems + '（详见上方）' : '✅ 全部检查通过：index.html 与 JS 无引号/id 类隐患'));
process.exit(problems ? 1 : 0);
