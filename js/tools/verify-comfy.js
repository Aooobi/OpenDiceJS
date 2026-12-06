/* ==== verify-comfy.js · W10-11 ComfyUI 假服务器守卫 ====
   node js/tools/verify-comfy.js
   不碰真 GPU/ComfyUI：本地 http 假服务 + 客户端探活/提交/轮询/取图 URL。
   ============================================================== */
'use strict';
const http = require('http');
global.window = global;
global.OD = {};
require('../comfy.js');
let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.error('  ✗ ' + msg); } };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const js = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname === '/system_stats') return js({ system: { os: 'fake' } });
  if (u.pathname === '/prompt') { req.resume(); req.on('end', () => js({ prompt_id: 'p1' })); return; }
  if (u.pathname === '/history/p1') return js({ p1: { outputs: { '9': { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } } } });
  res.writeHead(404); res.end();
});
server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port;
  const c = global.OD.comfy.create({ baseUrl: 'http://127.0.0.1:' + port, timeoutMs: 1000, sleep: ms => new Promise(r => setTimeout(r, 10)) });
  try {
    const p = await c.ping();
    ok(p.ok && p.stats.system.os === 'fake', '★ ping 假服务');
    const s = await c.submit({ '3': { class_type: 'KSampler' } });
    ok(s.promptId === 'p1', '★ submit prompt_id');
    const w = await c.wait('p1', { intervalMs: 50, timeoutMs: 1500 });
    ok(w.images.length === 1, '★ wait 取图');
    const u = c.viewUrl(w.images[0]);
    ok(u.indexOf('/view?filename=a.png') > 0, '★ viewUrl');
    const bad = await global.OD.comfy.create({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 200 }).safePing();
    ok(bad.ok === false && bad.reason === 'no-service', '★ 无服务 safePing');
  } finally {
    server.close();
    if (fail) { console.error('comfy 守卫：' + pass + ' 过 / ' + fail + ' 失败'); process.exit(1); }
    console.log('✅ ComfyUI 假服务守卫：' + pass + ' 过 / 0 失败');
  }
});
