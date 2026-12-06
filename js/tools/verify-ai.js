/* ==== verify-ai.js · W9-08/09 AI fuzz + 性能 ====
   1000 个确定性局面：plan 结果必须 validate 通过、execute 只调用对应 handler；最大 plan < 5ms。
   跑法：node js/tools/verify-ai.js
   ============================================================== */
'use strict';
global.window = global;
global.OD = {};
require('../ai.js');
const A = global.OD.ai;
function rng(seed) { let a = seed >>> 0; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; }
let bad = 0, ok = 0, maxMs = 0, execs = 0;
for (let seed = 1; seed <= 1000; seed++) {
  const r = rng(seed);
  const self = { id: 's', x: r() * 500, y: r() * 500, hp: 1 + r() * 50, maxHp: 50 };
  const targets = [];
  const n = 1 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) targets.push({ id: 't' + i, x: r() * 500, y: r() * 500, hp: 1 + r() * 30, maxHp: 30, armorClass: 10 + Math.floor(r() * 10), down: r() < 0.1, dead: false });
  const ctx = {
    self, targets, cell: 46, range: 30 + r() * 300, canAct: r() > 0.05,
    lineBlocked: (a, b) => Math.abs(a.x - b.x) > 300,
    cellBlocked: (x, y) => x < 0 || y < 0
  };
  const t0 = process.hrtime.bigint();
  const p = A.plan(ctx);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (ms > maxMs) maxMs = ms;
  if (!p.ok) { bad++; console.error('✗ plan 无解', seed); continue; }
  const v = A.validate(p.intent, ctx);
  if (!v.ok) { bad++; console.error('✗ plan 非法', seed, v.reason); continue; }
  let called = 0;
  const ex = A.execute(p.intent, ctx, {
    attack: () => called++, move: () => called++, flee: () => called++, wait: () => called++
  });
  if (!ex.ok) { bad++; console.error('✗ execute 失败', seed, ex.reason); continue; }
  if (called !== 1) { bad++; console.error('✗ handler 调用数', seed, called); continue; }
  execs++;
  ok++;
}
if (bad) { console.error('AI fuzz：失败 ' + bad + ' / 1000'); process.exit(1); }
if (maxMs >= 5) { console.error('AI 性能：plan 最大 ' + maxMs.toFixed(3) + 'ms ≥ 5ms'); process.exit(1); }
console.log('✅ AI fuzz：1000 局面 / ' + ok + ' 合法 / ' + execs + ' 次 execute / plan 最大 ' + maxMs.toFixed(3) + 'ms');
