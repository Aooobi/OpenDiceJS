/* ============================================================================
   measure-prompt.js · DM 提示词量尺（**只读**，不碰任何数据）
   ----------------------------------------------------------------------------
   2026-10-09 用户第 34 条（真机）：「冒险档案生成后，冒险对话的提示词都加了什么东西？
   我在控制台看到量非常大，有 24w 字（先问一嘴，这个是冒险档案还是冒险对话的提示词？）。
   把冒险档案和冒险对话提示词所涵盖的内容都有什么，全部列出来告诉我。」

   答案：**24w 字是"冒险对话"的 DM system 提示词**（每次合并请求都发一遍），
   组成块见 `js/game.js` 的 applyDmResponse 上方 sys 数组（本脚本把它逐块量出来）。
   冒险**档案生成**是建团时那批一次性请求（章节/遭遇/NPC/物品），不在这个量尺里。

   用法：
     node js/tools/measure-prompt.js [日志路径] [--top N]
   默认读 `logs/` 下**最新**的 llm 日志（`<时间戳>-llm.log`）。
   ============================================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const topN = (() => { const i = args.indexOf('--top'); return i >= 0 ? Math.max(1, +args[i + 1] || 10) : 6; })();
const explicit = args.find(a => !a.startsWith('--') && !/^\d+$/.test(a));

function latestLog() {
  const dir = path.join(ROOT, 'logs');
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter(f => /-llm\.log$/.test(f))
    .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  return files.length ? path.join(dir, files[0].f) : null;
}

/* DM 提示词的块标题（与 js/game.js 的 sys 数组一一对应；顺序即注入顺序） */
const BLOCKS = [
  ['【世界书摘要】', '世界书摘要'],
  ['【剧本】', '剧本（名字/描述/目标）'],
  ['【冒险描述 · 自定义开场', '冒险描述（自定义开场）'],
  ['【区域等级】', '区域等级 + CR 带'],
  ['【冒险规模】', '冒险规模（时长/NPC/遭遇/区域目标）'],
  ['【剩余内容', '剩余内容 ≈ 小时 + 节奏提示'],
  ['【当前区域】', '当前区域（名字/等级/描述）'],
  ['【本章·第', '本章状态块（目标/线索数/遭遇数/关键节拍）'],
  ['【后续章节】', '后续章节（只给条数）'],
  ['【本章原文', '★ 本章原文（最大的一块）'],
  ['【在场 NPC（当前区域）】', '在场 NPC（含想要/拒绝/打法）'],
  ['【别处的人物', '别处的人物（最多 60 人）'],
  ['【词条库', '词条库（上限 4000 字后截断）'],
  ['【当前区域事实', '当前区域事实（与交互面板同源）'],
  ['【事实纪律', '事实纪律'],
  ['【可用龙套', '可用龙套池'],
  ['【预设遭遇', '预设遭遇清单（含"怪："栏）'],
  ['【预设任务物品', '预设任务物品'],
  ['【任务进度', '任务进度'],
  ['【相关历史', '相关历史（世界日志）'],
  ['【队伍】', '队伍状态'],
  ['【长期祝福', '长期祝福'],
  ['【未解锁线索', '未解锁线索'],
  ['【输出规则】', '输出规则（JSON 契约）'],
];

function main() {
  const file = explicit ? path.resolve(ROOT, explicit) : latestLog();
  if (!file || !fs.existsSync(file)) { console.log('找不到 llm 日志；用法：node js/tools/measure-prompt.js [日志路径]'); process.exit(1); }
  const raw = fs.readFileSync(file, 'utf8');
  const lines = raw.split('\n');
  console.log('日志：' + path.relative(ROOT, file) + '（' + Math.round(raw.length / 1024) + ' KB / ' + lines.length + ' 行）');

  /* 请求块：以「🧠 LLM 请求全文」开头，到下一个「← LLM 回复全文」或下一个请求为止 */
  const reqs = [];
  let cur = null;
  lines.forEach((l, i) => {
    if (l.indexOf('🧠 LLM 请求全文') >= 0) {
      if (cur) reqs.push(cur);
      cur = { head: l.trim(), start: i + 1, body: [] };
    } else if (cur && (l.indexOf('← LLM 回复全文') >= 0 || l.indexOf('✗ LLM') >= 0)) {
      reqs.push(cur); cur = null;
    } else if (cur) cur.body.push(l);
  });
  if (cur) reqs.push(cur);

  /* ⚠ 2026-10-10 修正（**指标异常先核对探针**——本项目的老教训）：日志把整段 system 正文打成
     **一行 JSON**（9 万字一行！），块标题全在那一行里。第一版把请求块每一行拼起来再 indexOf，
     等于只认到第一个标题、长度按整行算 ⇒ 量出"世界书摘要 3.8 万字"这种假数据。
     ⇒ 现在：① 取请求块里**最长的那一行**（= content 正文行）；② 在**这一行内部**按块标题切。 */
  const contentOf = r => { let best = ''; r.body.forEach(l => { if (l.length > best.length) best = l; }); return best; };

  const dm = reqs.filter(r => /DM|合并请求|跑团|冒险对话/.test(r.head) || contentOf(r).indexOf('你是 DND 5e TRPG 的 DM') >= 0);
  const target = dm.length ? dm : reqs;
  console.log('请求总数：' + reqs.length + '；其中 DM（冒险对话）请求：' + dm.length + (dm.length ? '' : '（未识别到，退化为全部）'));

  const sizes = target.map(r => contentOf(r).length).sort((a, b) => b - a);
  if (!sizes.length) { console.log('这批日志里没有可量的请求。'); return; }
  const avg = Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length);
  console.log('DM 请求字数：平均 ' + avg + ' / 最大 ' + sizes[0] + ' / 最小 ' + sizes[sizes.length - 1]);
  console.log('（用户看到的 24w ≈ 24 万字符 = 单次请求的 system 全文长度）');

  /* 按块统计：把最大那一次请求按标题切开 */
  const biggest = target[sizes.indexOf(sizes[0])];
  const text = contentOf(biggest);   // 只量 system 正文那一行（含 JSON 转义；各块**相对占比**仍准确）
  console.log('\n—— 最大那一次请求（system 正文 ' + text.length + ' 字符）的块构成 ——');
  const hits = BLOCKS.map(([mark, name]) => ({ mark, name, at: text.indexOf(mark) })).filter(h => h.at >= 0).sort((a, b) => a.at - b.at);
  if (!hits.length) { console.log('（没识别出块标题——日志格式可能变了，看上面的请求头）'); return; }
  hits.forEach((h, i) => {
    const end = i + 1 < hits.length ? hits[i + 1].at : text.length;
    const len = end - h.at;
    const pct = Math.round(len / text.length * 1000) / 10;
    console.log('  ' + String(len).padStart(7) + ' 字  ' + String(pct).padStart(5) + '%   ' + h.name);
  });
  const head = hits[0].at;
  if (head > 0) console.log('  ' + String(head).padStart(7) + ' 字  ' + String(Math.round(head / text.length * 1000) / 10).padStart(5) + '%   （块之前的角色设定/前言）');
  const tail = text.length - (hits[hits.length - 1].at + (text.length - hits[hits.length - 1].at));
  if (tail > 0) console.log('  ' + String(tail).padStart(7) + ' 字  （块之后的开头）');

  console.log('\n—— 最大的 ' + topN + ' 次 DM 请求 ——');
  target.map((r, i) => ({ i, len: contentOf(r).length, head: r.head })).sort((a, b) => b.len - a.len).slice(0, topN)
    .forEach(x => console.log('  ' + String(x.len).padStart(7) + ' 字  ' + x.head.slice(0, 90)));
  console.log('\n提示：单次请求越大，每回合的 token 成本越高；最大的一块通常是【本章原文】（设计上就是 1.5~3 万字）。');
}
main();
