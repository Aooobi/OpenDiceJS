/* ==== browser.js · 无依赖 CDP 小助手（截图/评估/视口） · 2026-11-15 ====
   只给 js/tools/verify-themes.js 用；Edge/Chrome headless + 原生 WebSocket。
   ============================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'
];
const sleep = ms => new Promise(r => setTimeout(r, ms));
function findBrowser() { return CANDIDATES.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } }) || null; }

async function open(url, opts) {
  opts = opts || {};
  const browser = opts.browser || findBrowser();
  if (!browser) throw new Error('没找到 Edge/Chrome');
  const port = opts.port || (9700 + (process.pid % 150));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'od-browser-'));
  const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    '--hide-scrollbars', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, url], { stdio: 'ignore' });
  let ws = null;
  const errors = [];
  try {
    let page = null;
    for (let i = 0; i < 80 && !page; i++) {
      try {
        const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
        page = list.find(x => x.type === 'page');
      } catch (e) { /* waiting */ }
      if (!page) await sleep(200);
    }
    if (!page) throw new Error('CDP 页面没起来');
    ws = await new Promise((resolve, reject) => {
      const s = new WebSocket(page.webSocketDebuggerUrl);
      const pending = new Map();
      let id = 0;
      s.onmessage = ev => {
        let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.id && pending.has(m.id)) {
          const p = pending.get(m.id); pending.delete(m.id);
          if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
        }
        if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails && m.params.exceptionDetails.text) || 'exception');
      };
      s.onerror = e => reject(e);
      s.onopen = () => {
        const send = (method, params) => new Promise((res, rej) => {
          const i = ++id; pending.set(i, { resolve: res, reject: rej });
          s.send(JSON.stringify({ id: i, method: method, params: params || {} }));
        });
        resolve({ send, close: function () { try { s.close(); } catch (e) {} } });
      };
      setTimeout(() => reject(new Error('WebSocket 打开超时')), 10000);
    });
    await ws.send('Page.enable');
    await ws.send('Runtime.enable');
    await sleep(opts.settle || 1200);
    const api = {
      errors,
      send: ws.send,   // 给 CSS coverage / 高级探针用
      async evaluate(expression) {
        const r = await ws.send('Runtime.evaluate', { expression: expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || '页面执行异常');
        return r.result ? r.result.value : undefined;
      },
      async setViewport(width, height) {
        await ws.send('Emulation.setDeviceMetricsOverride', { width: width, height: height, deviceScaleFactor: 1, mobile: false });
        await sleep(180);
        try { await api.evaluate("window.dispatchEvent(new Event('resize'))"); } catch (e) {}
        await sleep(120);
      },
      async screenshot(file) {
        const r = await ws.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
        return file;
      },
      async close() {
        try { ws.close(); } catch (e) {}
        try { proc.kill(); } catch (e) {}
        try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
      }
    };
    return api;
  } catch (e) {
    try { if (ws) ws.close(); } catch (e2) {}
    try { proc.kill(); } catch (e2) {}
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e2) {}
    throw e;
  }
}

module.exports = { findBrowser, open, sleep };
