/* ============================================================
   app-core.js · 本机服务的安全/参数/生命周期纯逻辑（2026-10-17 转型 M0）
   ------------------------------------------------------------
   职责：
     ① 命令行参数（--port/--auto-port/--local/--data/--no-heartbeat）；
     ② token 生成、Origin/Host 白名单（防 CSRF / DNS rebinding）；
     ③ 客户端注册表（hello/heartbeat/bye；看门狗用）；
     ④ 可写性/版本号等小工具。
   ⚠ 本文件不碰 http / 业务；HTTP 胶水在 server.js，单测 js/test/app-core.test.js。
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_PORT = 7788;
const MAX_PORT_TRIES = 20;

/** 解析 argv（兼容旧用法：node server/server.js 7799） */
function parseArgs(argv) {
  const out = { port: DEFAULT_PORT, autoPort: false, local: false, dataDir: '', noHeartbeat: false, help: false };
  const a = (argv || []).slice(2);
  for (let i = 0; i < a.length; i++) {
    const s = String(a[i] || '');
    if (s === '--auto-port') out.autoPort = true;
    else if (s === '--local') out.local = true;
    else if (s === '--no-heartbeat') out.noHeartbeat = true;
    else if (s === '--data') out.dataDir = String(a[++i] || '');
    else if (s === '--port') { const n = parseInt(a[++i], 10); if (n > 0) out.port = n; }
    else if (s === '--help' || s === '-h') out.help = true;
    else if (/^\d+$/.test(s)) { const n = parseInt(s, 10); if (n > 0) out.port = n; }
  }
  return out;
}

function makeToken() { return crypto.randomBytes(16).toString('hex'); }

/** 回环地址（http 层用；与 server.js 原 isLoopback 同口径） */
function isLoopbackAddr(addr) {
  return /^(::1|::ffff:127\.0\.0\.1|127\.0\.0\.1)$/.test(String(addr || ''));
}

/** 允许的来源：file:// 的 null、本机 127.0.0.1/localhost/[::1] 的同端口 http；缺失 Origin 由调用方按方法决定 */
function originAllowed(origin, port) {
  if (origin == null || origin === '') return true;        // 同源 GET 可能没有 Origin
  const s = String(origin);
  if (s === 'null') return true;                          // file:// 页面
  const m = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(s);
  return !!m && Number(m[2]) === Number(port);
}

/** Host 只认本机 + 当前端口（防 DNS rebinding） */
function hostAllowed(host, port) {
  const m = /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(String(host || ''));
  return !!m && Number(m[2]) === Number(port);
}

/** 动态 CORS 头（只回显允许的来源，不再用 *） */
function corsHeaders(origin, port) {
  const h = {
    'Access-Control-Allow-Methods': 'GET,PUT,DELETE,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-OD-Token',
    'Access-Control-Max-Age': '600',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  };
  if (origin && origin !== '' && originAllowed(origin, port)) h['Access-Control-Allow-Origin'] = String(origin);
  return h;
}

/** 目录是否可写（写一个临时文件再删；不创建目录之外的东西） */
function canWrite(dir) {
  const f = path.join(dir, '.write-probe-' + process.pid + '-' + Date.now());
  try { fs.writeFileSync(f, 'ok', 'utf8'); fs.unlinkSync(f); return true; } catch (e) { return false; }
}

/** 从 index.html 读当前版本号（?v=），失败返回 unknown */
function readVersion(root) {
  try {
    const html = fs.readFileSync(path.join(root || path.resolve(__dirname, '..'), 'index.html'), 'utf8');
    const m = /[?&]v=([0-9a-z]+)/.exec(html);
    return m ? m[1] : 'unknown';
  } catch (e) { return 'unknown'; }
}

/** 客户端注册表：hello/heartbeat/bye + 空闲时间 */
function makeClients(nowFn) {
  const now = nowFn || Date.now;
  const map = new Map();
  let emptyAt = now();
  function touchEmpty() {
    if (map.size) { emptyAt = 0; return; }
    if (!emptyAt) emptyAt = now();
  }
  return {
    hello(id, info) {
      if (!id) return null;
      const rec = { id: String(id), kind: String((info && info.kind) || 'game'),
        gameId: String((info && info.gameId) || ''), lastSeen: now() };
      map.set(rec.id, rec);
      emptyAt = 0;
      return rec;
    },
    beat(id) {
      const r = map.get(String(id || ''));
      if (!r) return null;
      r.lastSeen = now();
      return r;
    },
    bye(id) { map.delete(String(id || '')); touchEmpty(); return true; },
    prune(ms) {
      const cut = now() - (ms || 120000);
      let n = 0;
      map.forEach((r, k) => { if (r.lastSeen < cut) { map.delete(k); n++; } });
      touchEmpty();
      return n;
    },
    list() { return Array.from(map.values()).map(r => Object.assign({}, r)); },
    size() { return map.size; },
    emptySince() { return emptyAt; },
    _map: map
  };
}

module.exports = {
  DEFAULT_PORT, MAX_PORT_TRIES, parseArgs, makeToken, isLoopbackAddr,
  originAllowed, hostAllowed, corsHeaders, canWrite, readVersion, makeClients
};
