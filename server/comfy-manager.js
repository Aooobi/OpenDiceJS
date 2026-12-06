/* ==== comfy-manager.js · 本应用管理的 ComfyUI 进程 · 2026-11-21 ====
   只管理本应用 spawn 的进程；外部已在运行的一律按 external 处理，绝不按端口杀进程。
   固定参数、无 shell；启动等待 /system_stats，超时则回收。 */
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const core = require('./comfy-core');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function parsePort(baseUrl, fallback) {
  const n = Number(fallback);
  if (isFinite(n) && n >= 1 && n <= 65535) return Math.floor(n);
  try {
    const u = new URL(String(baseUrl || 'http://127.0.0.1:8188'));
    const p = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    if (isFinite(p) && p >= 1 && p <= 65535) return p;
  } catch (e) {}
  return 8188;
}
function resolveLaunch(cfg) {
  const c = cfg || {};
  const dir = String(c.dir || '').trim();
  if (!dir || !path.isAbsolute(dir)) return { ok: false, reason: 'bad-dir', message: 'ComfyUI 安装目录必须是绝对路径' };
  const root = path.resolve(dir);
  try { if (!fs.statSync(root).isDirectory()) return { ok: false, reason: 'bad-dir', message: '安装目录不存在或不是目录' }; }
  catch (e) { return { ok: false, reason: 'bad-dir', message: '安装目录不存在：' + root }; }
  let main = String(c.main || '').trim();
  if (main) main = path.isAbsolute(main) ? path.resolve(main) : path.resolve(root, main);
  else {
    const a = path.join(root, 'ComfyUI', 'main.py');
    const b = path.join(root, 'main.py');
    main = fs.existsSync(a) ? a : (fs.existsSync(b) ? b : a);
  }
  if (!fs.existsSync(main)) return { ok: false, reason: 'bad-main', message: '找不到 ComfyUI main.py：' + main };
  let python = String(c.python || '').trim();
  if (python) python = path.isAbsolute(python) ? path.resolve(python) : path.resolve(root, python);
  else python = path.join(root, 'python_embeded', 'python.exe');
  if (!fs.existsSync(python)) return { ok: false, reason: 'bad-python', message: '找不到 Python：' + python };
  const port = parsePort(c.baseUrl, c.port);
  return { ok: true, dir: root, main, python, port, args: [
    '-s', main, '--listen', '127.0.0.1', '--port', String(port),
    '--preview-method', 'none', '--enable-cors-header', '*'
  ] };
}
function create(opts) {
  opts = opts || {};
  const probe = opts.probe || core.probe;
  const spawn = opts.spawn || cp.spawn;
  const execFile = opts.execFile || cp.execFile;
  const log = opts.log || (() => {});
  const state = { child: null, pid: 0, dir: '', startedAt: 0, logs: [] };
  function addLog(s) {
    const line = String(s || '').replace(/\r/g, '').slice(0, 500);
    if (!line.trim()) return;
    state.logs.push(line); if (state.logs.length > 50) state.logs.shift();
    try { log(line); } catch (e) {}
  }
  function alive() { return !!(state.child && state.child.exitCode == null && !state.child.killed); }
  async function status(baseUrl, model) {
    const p = await probe(baseUrl, { model: model, timeoutMs: 4000 });
    return Object.assign({}, p, {
      managed: alive(), pid: alive() ? state.pid : 0,
      external: !!(p && p.ok && !alive()),
      startedAt: state.startedAt || 0, dir: state.dir || ''
    });
  }
  async function start(cfg) {
    cfg = cfg || {};
    const baseUrl = String(cfg.baseUrl || 'http://127.0.0.1:8188');
    const pre = await probe(baseUrl, { model: cfg.model, timeoutMs: 2500 });
    if (pre && pre.ok) return { ok: true, state: 'external', external: true, managed: false, status: pre, message: 'ComfyUI 已由外部启动，本应用不会重复启动或强杀它' };
    if (alive()) return { ok: true, state: 'managed', managed: true, external: false, pid: state.pid, message: 'ComfyUI 已由本应用启动' };
    const launch = resolveLaunch(Object.assign({}, cfg, { baseUrl: baseUrl }));
    if (!launch.ok) return Object.assign({ ok: false, state: 'error' }, launch);
    if (cfg.dryRun) return { ok: true, state: 'ready', dryRun: true, launch: { dir: launch.dir, main: launch.main, python: launch.python, port: launch.port } };
    state.dir = launch.dir;
    let child;
    try {
      child = spawn(launch.python, launch.args, { cwd: launch.dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { return { ok: false, state: 'error', reason: 'spawn', message: String(e.message || e) }; }
    state.child = child; state.pid = child.pid || 0; state.startedAt = Date.now(); state.logs = [];
    if (child.stdout) child.stdout.on('data', d => addLog(String(d)));
    if (child.stderr) child.stderr.on('data', d => addLog(String(d)));
    child.on('exit', (code, sig) => {
      addLog('[ComfyUI] 进程退出 code=' + code + ' signal=' + sig);
      if (state.child === child) { state.child = null; state.pid = 0; }
    });
    const deadline = Date.now() + (Number(cfg.timeoutMs) || 60000);
    while (Date.now() < deadline) {
      await sleep(500);
      if (!alive()) return { ok: false, state: 'error', reason: 'exited', message: 'ComfyUI 启动后立即退出', logs: state.logs.slice(-20) };
      const p = await probe(baseUrl, { model: cfg.model, timeoutMs: 1500 });
      if (p && p.ok) return { ok: true, state: 'managed', managed: true, external: false, pid: state.pid, status: p, message: 'ComfyUI 已启动' };
    }
    await stop();
    return { ok: false, state: 'timeout', reason: 'timeout', message: 'ComfyUI 启动超时（60 秒）', logs: state.logs.slice(-20) };
  }
  function killTree(pid) {
    return new Promise(resolve => {
      if (!pid) return resolve({ ok: false, reason: 'no-pid' });
      if (process.platform === 'win32') {
        execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve({ ok: true }));
      } else {
        try { process.kill(-pid, 'SIGTERM'); } catch (e) { try { process.kill(pid, 'SIGTERM'); } catch (e2) {} }
        resolve({ ok: true });
      }
    });
  }
  async function stop(baseUrl) {
    if (!alive()) {
      return { ok: false, state: 'not-managed', external: false, reason: 'not-managed', message: '当前没有由本应用启动的 ComfyUI（外部服务不会被强杀）' };
    }
    const pid = state.pid;
    addLog('[ComfyUI] 停止由本应用启动的进程 pid=' + pid);
    await killTree(pid);
    for (let i = 0; i < 20 && alive(); i++) await sleep(250);
    if (alive() && state.child) { try { state.child.kill(); } catch (e) {} }
    state.child = null; state.pid = 0;
    return { ok: true, state: 'stopped', managed: false, external: false, pid: pid };
  }
  return { start: start, stop: stop, status: status, resolveLaunch: resolveLaunch, logs: () => state.logs.slice(), alive: alive };
}
module.exports = { create: create, resolveLaunch: resolveLaunch, parsePort: parsePort };
