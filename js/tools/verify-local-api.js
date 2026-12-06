/* verify-local-api.js · 本机服务集成探针（2026-10-17 转型 M0）
   跑法：node js/tools/verify-local-api.js
   覆盖：启动/关闭标记、Origin/Host/token、$hello game 标记、$log、$history from=game、
         console.html / index.html 真浏览器探针（有 Edge/Chrome 才跑）。
   ⚠ 若已有本机服务在跑则**跳过**（绝不干扰用户正在玩的进程）。 */
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const PORT = 7988;
let passed = 0, failed = 0;
function ok(c, m) { if (c) passed++; else { failed++; console.error('  ✗ ' + m); } }
function eq(a, b, m) { if (a === b) passed++; else { failed++; console.error('  ✗ ' + m + '（期望 ' + b + '，实际 ' + a + '）'); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function ping(port) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 700);
    const r = await fetch('http://127.0.0.1:' + port + '/api/app/$ping', { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(t);
    if (!r.ok) return null;
    const j = await r.json();
    return (j && j.ok) ? j : null;
  } catch (e) { return null; }
}
function findBrowser() {
  const list = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'];
  return list.find(f => fs.existsSync(f)) || null;
}
function dump(url, out) {
  const edge = findBrowser();
  if (!edge) return null;
  try { fs.unlinkSync(out); } catch (e) {}
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'od-edge-'));
  let fd = null;
  try {
    fd = fs.openSync(out, 'w');
    spawnSync(edge, ['--headless=new', '--disable-gpu', '--no-sandbox', '--user-data-dir=' + ud,
      '--virtual-time-budget=7000', '--dump-dom', url], { cwd: ROOT, stdio: ['ignore', fd, 'ignore'], timeout: 60000 });
  } catch (e) { /* ignore */ }
  try { if (fd != null) fs.closeSync(fd); } catch (e) {}
  try { fs.rmSync(ud, { recursive: true, force: true }); } catch (e) {}
  try { return fs.readFileSync(out, 'utf8'); } catch (e) { return null; }
}

(async () => {
  // 已有服务就跳过，避免干扰
  for (const p of [7788, 7789, 7790, 7791, 7792, 7793, 7794, 7795, 7796, 7797,
    7798, 7799, 7800, 7801, 7802, 7803, 7804, 7805, 7806, 7807, 7988]) {
    const j = await ping(p);
    if (j) { console.log('已有本机服务在 ' + p + ' 跑着，跳过集成探针（不干扰）'); process.exit(0); }
  }
  let child = null;
  try {
    child = spawn(process.execPath, ['server/server.js', String(PORT), '--local'], { cwd: ROOT, stdio: 'ignore' });
    let up = null;
    for (let i = 0; i < 40 && !up; i++) { await sleep(200); up = await ping(PORT); }
    ok(!!up, '服务器启动并响应 $ping');
    if (!up) throw new Error('server did not start');
    const base = 'http://127.0.0.1:' + PORT;
    const token = up.token;
    const H = { 'Content-Type': 'application/json', 'X-OD-Token': token, Origin: 'null' };

    const evil = await fetch(base + '/api/app/$ping', { headers: { Origin: 'https://evil.example' } });
    eq(evil.status, 403, '★ 外站 Origin 被拒绝');
    const noTok = await fetch(base + '/api/app/$hello', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'null' }, body: '{}' });
    eq(noTok.status, 401, '★ 无 token 写接口被拒绝');

    const hello = (id, gid) => fetch(base + '/api/app/$hello', { method: 'POST', headers: H, body: JSON.stringify({ clientId: id, gameId: gid, kind: 'game' }) }).then(r => r.json());
    const log = (text) => fetch(base + '/api/app/$log', { method: 'POST', headers: H, body: JSON.stringify({ level: 'info', tag: 'transfer', text: text }) }).then(r => r.json());
    await hello('probe-1', 'g1');
    await log('第一局中');
    await hello('probe-1', 'g2');
    await log('第二局中');
    const h = await (await fetch(base + '/api/logs/$history?from=game&limit=100', { headers: { 'X-OD-Token': token, Origin: 'null' } })).json();
    ok(h && h.ok, '$history 可用');
    eq(h.entries[0] && h.entries[0].tag, 'game', '★ 默认从最近 game 标记开始');
    ok(h.entries.some(e => e.text === '第二局中'), '…包含第二局日志');
    ok(!h.entries.some(e => e.text === '第一局中'), '…不包含第一局日志');

    /* M4：备份列表 / 无引用档案预览（**dry-run**——探针绝不删真实数据） */
    const dNo = await fetch(base + '/api/data/$backups', { headers: { Origin: 'null' } });
    eq(dNo.status, 401, '★ 无 token 读 data 接口被拒绝');
    const dH = { 'X-OD-Token': token, Origin: 'null' };
    const bj = await (await fetch(base + '/api/data/$backups', { headers: dH })).json();
    ok(bj && bj.ok && Array.isArray(bj.backups), '$backups 可用（' + ((bj && bj.backups && bj.backups.length) || 0) + ' 份）');
    const gj = await (await fetch(base + '/api/data/$gc', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, dH), body: '{"apply":false}' })).json();
    ok(gj && gj.ok && Array.isArray(gj.orphans) && gj.applied === false, '★ $gc 预览可用且 applied=false');
    const badRes = await fetch(base + '/api/data/$restore', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, dH), body: '{"name":"../etc"}' });
    eq(badRes.status, 400, '★ 恢复非法备份名被拒绝');

    const page = await fetch(base + '/console.html');
    const pageText = await page.text();
    eq(page.status, 200, 'console.html 可访问');
    ok(pageText.indexOf('OpenDice 本机服务控制台') >= 0, '…是控制台页');
    const cons = await fetch(base + '/api/logs/$sessions', { headers: { 'X-OD-Token': token, Origin: 'null' } });
    eq(cons.status, 200, '$sessions 可用');

    const browser = findBrowser();
    if (browser) {
      const tmp = path.join(os.tmpdir(), 'od-probe-' + process.pid + '.html');
      const fileBase = 'file:///' + ROOT.replace(/\\/g, '/');
      const dom = dump(fileBase + '/console.html?port=' + PORT + '&nostream=1', tmp);
      ok(!!dom, 'headless 打开 console.html');
      if (dom) {
        ok(/id="stState"[^>]*>运行中</.test(dom), '★ console 页显示运行中');
        const m = /id="stCount"[^>]*>(\d+) 条</.exec(dom);
        ok(m && Number(m[1]) >= 2, '★ console 页读到历史（' + (m ? m[1] : '?') + ' 条）');
      }
      const tmp2 = path.join(os.tmpdir(), 'od-probe-game-' + process.pid + '.html');
      const dom2 = dump(fileBase + '/index.html?port=' + PORT, tmp2);
      ok(!!dom2, 'headless 打开游戏页');
      if (dom2) {
        ok(/id="svcDot" class="svc-dot running"/.test(dom2), '★ 游戏页状态点 = running');
        ok(/id="svcChipText"[^>]*>服务：运行中/.test(dom2), '★ 游戏页服务 chip 文案 = 运行中');
        ok(/id="svcPanel"/.test(dom2) && /id="svcPanelBody"/.test(dom2), '★ 服务面板 DOM 存在');
        ok(/id="svcProtocol" href="opendice:\/\/start"/.test(dom2), '★ 页内有 opendice://start 触发点');
      }
      try { fs.unlinkSync(tmp); } catch (e) {}
      try { fs.unlinkSync(tmp2); } catch (e) {}
    } else {
      console.log('  （未找到 Edge/Chrome，跳过页面探针）');
    }

    const q = await fetch(base + '/api/app/$quit', { method: 'POST', headers: H });
    eq(q.status, 200, '$quit 可用');
    await sleep(700);
    let closed = null;
    try { closed = JSON.parse(fs.readFileSync(path.join(ROOT, '.run', 'closed.json'), 'utf8')); } catch (e) {}
    eq(closed && closed.reason, 'user', '★ 优雅退出写 .run/closed.json reason=user');
    if (browser) {
      const tmp3 = path.join(os.tmpdir(), 'od-probe-down-' + process.pid + '.html');
      const fileBase3 = 'file:///' + ROOT.replace(/\\/g, '/');
      const dom3 = dump(fileBase3 + '/index.html?port=' + PORT, tmp3);
      ok(!!dom3, 'headless 在服务关闭后打开游戏页');
      if (dom3) {
        ok(/id="svcDot" class="svc-dot down"/.test(dom3), '★ 服务关闭后状态点 = down');
        ok(/id="svcChipText"[^>]*>服务：未运行/.test(dom3), '★ 服务关闭后 chip 文案 = 未运行');
        ok(/id="svcBannerText"[^>]*>[^<]*本机服务未运行/.test(dom3), '★ 横幅显示未运行');
      }
      try { fs.unlinkSync(tmp3); } catch (e) {}
    }
  } finally {
    if (child && !child.killed) { try { child.kill(); } catch (e) {} }
    try { await sleep(200); } catch (e) {}
  }
  console.log(passed + ' 通过, ' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('探针异常', e); process.exit(1); });
