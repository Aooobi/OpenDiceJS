/* ==== audit-mod-ui.js · MOD 退场真浏览器守卫（W7-05） · 2026-11-15 ====
   用 headless Edge/Chrome + CDP 打开生产 index.html，断言：
     · FEATURES.mod=false；MOD 导航/宿主/导入导出 id 全不存在
     · 图鉴只有官方只读：没有复制为 MOD / 编辑 / 新建
     · 冒险书没有 MOD 集合段；showSection('Mod') 回落
     · 老 MOD 数据层只读：store.saveMod 返回 mod-disabled
   跑法：node js/tools/audit-mod-ui.js
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'
];
const browser = CANDIDATES.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
if (!browser) { console.log('⚠ 没找到 Edge/Chrome —— 跳过 MOD 退场真浏览器守卫'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('⚠ Node 无 WebSocket —— 跳过'); process.exit(0); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = 9800 + (process.pid % 120);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'od-mod-audit-'));
const url = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
let proc = null, ws = null;

function connect() {
  return new Promise((resolve, reject) => {
    let tries = 0;
    const tick = async () => {
      tries++;
      try {
        const r = await fetch('http://127.0.0.1:' + port + '/json/list');
        const list = await r.json();
        const page = list.find(x => x.type === 'page');
        if (page && page.webSocketDebuggerUrl) return resolve(page.webSocketDebuggerUrl);
      } catch (e) { /* 还没起来 */ }
      if (tries > 60) return reject(new Error('CDP 端口没起来'));
      setTimeout(tick, 250);
    };
    tick();
  });
}
function cdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    s.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id); pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
      }
    };
    s.onerror = e => reject(e);
    s.onopen = () => resolve({
      send(method, params) {
        return new Promise((res, rej) => { const i = ++id; pending.set(i, { resolve: res, reject: rej }); s.send(JSON.stringify({ id: i, method, params: params || {} })); });
      },
      close() { try { s.close(); } catch (e) {} }
    });
    setTimeout(() => reject(new Error('WebSocket 打开超时')), 10000);
  });
}

(async () => {
  try {
    proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
      '--remote-debugging-port=' + port, '--user-data-dir=' + profile, url], { stdio: 'ignore' });
    const wsUrl = await connect();
    ws = await cdp(wsUrl);
    await ws.send('Runtime.enable');
    await sleep(1500);
    const expr = `(function () {
      var out = { features: !!(OD.FEATURES && OD.FEATURES.mod === false), missing: true, dbText: '', swText: '', sec: '', saveReason: '', copy: false, edit: false, neu: false };
      ['dbModNav','dbSecMod','swModPacks','btnDbExport','btnDbImport'].forEach(function (id) { if (document.getElementById(id)) out.missing = false; });
      OD.router.show('database');
      OD.panelDatabase.showOfficial('spell');
      var db = document.getElementById('panel-database');
      out.dbText = db ? db.innerText : '';
      out.copy = !!document.querySelector('#dbSecOfficial [data-act="db-copy"]');
      out.edit = !!document.querySelector('#dbSecOfficial [data-act="db-edit"]');
      out.neu = !!document.querySelector('#dbSecOfficial [data-act="db-new"]');
      OD.panelDatabase.showMod('monster');
      out.sec = OD.panelDatabase.current();
      OD.router.show('scriptworld');
      var sw = document.getElementById('panel-scriptworld');
      out.swText = sw ? sw.innerText : '';
      var save = OD.store.saveMod('spell', { id: 'audit-x', name: 'x' });
      out.saveReason = save && save.reason;
      return JSON.stringify(out);
    })()`;
    const r = await ws.send('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || '页面执行异常');
    const o = JSON.parse(r.result.value);
    let pass = 0, fail = 0;
    const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.error('  ✗ ' + m); } };
    ok(o.features, 'FEATURES.mod=false');
    ok(o.missing, 'MOD 导航/宿主/导入导出 id 全不存在');
    ok(!/(MOD|模组|🧩)/.test(o.dbText), '图鉴可见文本无 MOD/模组/🧩');
    ok(!o.copy && !o.edit && !o.neu, '图鉴官方条目无复制/编辑/新建入口');
    ok(o.sec === 'Official', 'showMod 关闭时回落官方只读');
    ok(!/(MOD|模组|🧩)/.test(o.swText), '冒险书可见文本无 MOD/模组/🧩');
    ok(o.saveReason === 'mod-disabled', '老 MOD 写入被拒（mod-disabled）');
    console.log('MOD 退场：' + pass + ' 通过, ' + fail + ' 失败');
    process.exitCode = fail ? 1 : 0;
  } catch (e) {
    console.error('审计失败：' + ((e && e.message) || e));
    process.exitCode = 1;
  } finally {
    if (ws) ws.close();
    if (proc) { try { proc.kill(); } catch (e) {} }
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  }
})();
