/* ============================================================
   server.js · 多人联机服务器（零依赖，Node 原生 http + crypto）
   启动：node server/server.js [端口]   （默认 7788；也可双击根目录 start-servers.bat）
   ⚠ 2026-09-22：与 `server-core.js` 一起从项目根目录搬进 `server/`（根目录瘦身）——
     已同步：`start-servers.bat`、`js/test/net-e2e.test.js` 的 spawn 路径、`multiplayer-server.test.js` 的 require。
   职责：WebSocket 传输（RFC 6455 握手/帧/心跳）+ 房间转发（server-core.js）
   跑团节奏低频率 JSON 消息，无需依赖 ws 包；npm registry 开发机不可达（2026-08-28 实测）。
   ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('./server-core.js');
const source = require('./source-core.js');   // 源剧本文件层（2026-09-26）
const music = require('./music-core.js');     // BGM 磁盘曲库层（2026-10-17 用户拍板 C：大文件落盘）
const llmlog = require('./llmlog-core.js');   // LLM 请求/回复落盘层（2026-09-26 gr131）
const appCore = require('./app-core.js');     // 参数/安全/生命周期纯逻辑（2026-10-17 转型 M0）
const logbus = require('./logbus-core.js');   // 常驻日志总线（2026-10-17 转型 M0）
const dataCore = require('./data-core.js');   // data/ 文件层（2026-10-17 转型 M1）
const artCore = require('./art-core.js');     // AI 图落盘（2026-11-15 W10-04）
const comfyCore = require('./comfy-core.js'); // ComfyUI 探活（2026-11-21 AI v2）
const comfyManager = require('./comfy-manager.js'); // ComfyUI 本应用进程管理
const packCore = require('./pack-core.js');   // .odpack 服务端安装（2026-11-15 W5-17）
const srdCore = require('./srd-core.js');     // SRD 5.1 包只读（2026-11-15 W5-16）
const contentCore = require('./content-core.js'); // 内容包文件层（2026-12-06 R1）

const ARGS = appCore.parseArgs(process.argv);
const ROOT = path.resolve(__dirname, '..');
const DATA_ROOT = path.join(ROOT, 'data');   // M1：固定项目根 data/（--data 预留，暂不改变数据根）
const ART = artCore.create(path.join(DATA_ROOT, 'art'));   // W10-04：data/art/<campaign>/
const COMFY = comfyManager.create({ log: line => console.log('[ComfyUI] ' + line) });
const PACKS = packCore.create(path.join(DATA_ROOT, 'books', 'packs'));   // W5-17
const SRD = srdCore.create(path.join(ROOT, 'content-packs', 'srd-2014'));   // W5-16
const CONTENT = contentCore.create(path.join(DATA_ROOT, 'packs'));           // R1
const RUN_DIR = path.join(ROOT, '.run');
const TOKEN = appCore.makeToken();
const STARTED_AT = Date.now();
const VERSION = appCore.readVersion(ROOT);
let WRITABLE = appCore.canWrite(ROOT);
try { fs.mkdirSync(DATA_ROOT, { recursive: true }); WRITABLE = appCore.canWrite(DATA_ROOT); } catch (e) { WRITABLE = false; }
let PORT = ARGS.port;                       // 实际端口（auto-port 会改）
const HOST = ARGS.local ? '127.0.0.1' : undefined;   // undefined = 0.0.0.0（保留联机）
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/* 2026-10-06 用户拍板（原话「同意」）：单消息上限 **1MB → 4MB**。
   起因：深水城那局房主存档已经 **1096KB**，旧上限下**永远发不给客机**（只能回一条 err 说明）。
   帧编码/解析本来就支持 64 位长度（见 encodeFrame 的 127 分支），抬这里就够。 */
const MAX_MSG = 4 << 20;        // 单消息上限 4MB
const HEARTBEAT_MS = 30000;     // 30s 心跳，超时踢出
/* 2026-10-17 真测前调整（用户：「页面全关后 60s 太长」）：最后页面 bye 后 **5 秒**宽限即退；
   看门狗改成 2 秒扫一次（否则 30 秒粒度会让 5 秒宽限名存实亡）。刷新/重开会在宽限内 hello 取消。 */
const BYE_GRACE_MS = 5 * 1000;
const WATCHDOG_MS = 2 * 1000;

const store = core.newStore();
const conns = new Map();        // connId → { socket, buffer, alive, roomId }
const ts = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });   // 控制台时间戳
/* LLM 日志的**会话戳**（`gr131`）：服务启动那一刻定一次 ⇒ 一轮跑团的请求/回复全在一个文件里 */
const LOG_SESSION = llmlog.sessionStamp();
/* 2026-10-17 转型 M0：常驻日志总线（控制台页默认不打开，但服务端必须始终记录） */
const bus = logbus.createBus({ dir: path.join(ROOT, 'logs'), session: LOG_SESSION });
const clients = appCore.makeClients();

/* 包装 console：stdout 照旧（开发可见），同时进总线。避免递归（bus 不调用 console）。 */
const ORIG_LOG = console.log.bind(console);
const ORIG_WARN = console.warn.bind(console);
const ORIG_ERR = console.error.bind(console);
function textOf(args) {
  try {
    return Array.prototype.map.call(args, a => {
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a); } catch (e) { return String(a); }
    }).join(' ');
  } catch (e) { return ''; }
}
console.log = function () { bus.push('info', 'server', textOf(arguments)); ORIG_LOG.apply(null, arguments); };
console.warn = function () { bus.push('warn', 'server', textOf(arguments)); ORIG_WARN.apply(null, arguments); };
console.error = function () { bus.push('error', 'server', textOf(arguments)); ORIG_ERR.apply(null, arguments); };

/* ---------------- RFC 6455 帧编码（服务端发送，无掩码） ---------------- */
function encodeFrame(opcode, payload) {
  const len = payload.length;
  const head = [0x80 | opcode];                       // FIN + opcode
  if (len < 126) {
    head.push(len);
  } else if (len < 0x10000) {
    head.push(126, (len >> 8) & 0xff, len & 0xff);
  } else {
    head.push(127);
    for (let i = 7; i >= 0; i--) head.push(Number((BigInt(len) >> BigInt(8 * i)) & 0xffn));
  }
  return Buffer.concat([Buffer.from(head), payload]);
}
function sendText(conn, obj) {
  if (conn.socket.destroyed) return;
  conn.socket.write(encodeFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')));
}
function sendClose(conn, code = 1000) {
  try { conn.socket.write(encodeFrame(0x8, Buffer.from([(code >> 8) & 0xff, code & 0xff]))); } catch (e) {}
  conn.socket.destroy();
}

/* ---------------- 帧解析（客户端帧：必须掩码；支持分片拼接） ---------------- */
// 从缓冲解析出一帧；不足返回 null（等待更多数据）
function parseFrame(buf) {
  if (buf.length < 2) return null;
  const fin = (buf[0] & 0x80) !== 0;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let off = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2); off = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2)); off = 10;
  }
  if (len > MAX_MSG) return { err: '消息超限' };
  let maskKey = null;
  if (masked) {
    if (buf.length < off + 4) return null;
    maskKey = buf.slice(off, off + 4); off += 4;
  }
  if (buf.length < off + len) return null;
  const payload = Buffer.from(buf.slice(off, off + len));
  if (maskKey) for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
  return { fin, opcode, payload, next: off + len };
}

/* ---------------- 源剧本**文件** API（2026-09-26 用户拍板 A） ----------------
   用户：「源文本还是存根目录文件，别存浏览器了」+「直接文件读写，单独根目录起一个文件夹」。
   ⚠ 浏览器（`file://` 直开）**没有权限写项目目录** ⇒ 只能由本机服务代写；页面走
   `http://127.0.0.1:<PORT>/api/src/...`（没开服务时客户端自动退回浏览器存储）。
   路由（全部 JSON；**只允许 `worlds/` 之下**，id 白名单，见 source-core.js）：
     GET    /api/src/$ping                  → { ok, root }（客户端探测用）
     GET    /api/src?book=<id>              → { ok, chapters:[{id,title,order,chars}] }
     GET    /api/src/<book>/<ch>            → { ok, id, title, text }
     PUT    /api/src/<book>/<ch>            → 写盘（body {title, text, order}）
     DELETE /api/src/<book>/<ch>            → 删章
     DELETE /api/src/<book>                 → 清掉整本书
   ⚠ PUT + `Content-Type: application/json` 会触发**预检请求**，所以 OPTIONS 必须回 CORS 头；
     并且 `file://` 页面发来的 `Origin` 是 `null` ⇒ 用 `Access-Control-Allow-Origin: *`。 */
/* 2026-10-17 转型 M0：CORS 改为**每个请求动态回显**（不再 *），并叠 Origin/Host/token 三件套。
   ⚠ file:// 页面 Origin = 'null'，必须放行；外站 Origin 一律 403；LAN 只能走 WS（HTTP API 全部回环）。 */
function sendJson(res, code, obj) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, res._cors || {}));
  res.end(JSON.stringify(obj));
}
/** API 前置闸门：返回 true = 继续；false = 已写响应。 */
function apiGuard(req, res, u) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!appCore.hostAllowed(host, PORT) || !appCore.originAllowed(origin, PORT)) {
    bus.push('warn', 'http', '拒绝来源/Host：' + String(origin || '(none)') + ' / ' + String(host || ''));
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, reason: 'forbidden-origin' }));
    return false;
  }
  if (!isLoopback(req)) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, reason: 'local-only', message: '本机 API 只接受回环请求' }));
    return false;
  }
  if (req.method === 'OPTIONS') { res.writeHead(204, res._cors || {}); res.end(); return false; }
  const noOrigin = origin == null || origin === '';
  if (noOrigin && req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, reason: 'origin-required' }));
    return false;
  }
  const pass = (u.pathname === '/api/app/$ping') || (req.method === 'GET' && u.pathname === '/api/logs/stream');
  if (!pass) {
    /* 2026-11-21：<img>/CSS background 不能带请求头，GET 允许 ?token=；
       仍只接受本机回环 + 同一 token，不放开成公开图片。 */
    const tok = String(req.headers['x-od-token'] || (u.query && u.query.token) || '');
    if (tok !== TOKEN) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, reason: 'bad-token' }));
      return false;
    }
  }
  return true;
}
function readBody(req, cb) {
  let buf = '';
  req.on('data', c => { buf += c; if (buf.length > 4 << 20) { req.destroy(); } });   // 4MB 上限（一章 25 万字 ≈ 750KB）
  req.on('end', () => { try { cb(buf ? JSON.parse(buf) : {}); } catch (e) { cb(null); } });
}
/* data/ 的存档/档案可能 >4MB：用 Buffer 收大 JSON（上限 64MB），别在请求里做字符串拼接 */
function readJsonBig(req, maxBytes, cb) {
  const bufs = []; let n = 0, dead = false;
  req.on('data', c => {
    if (dead) return;
    n += c.length;
    if (n > maxBytes) { dead = true; req.destroy(); return; }
    bufs.push(c);
  });
  req.on('end', () => {
    if (dead) return;
    try { cb(JSON.parse(Buffer.concat(bufs).toString('utf8'))); } catch (e) { cb(null); }
  });
  req.on('error', () => { dead = true; });
}
/* ⚠ **只接受本机请求**：多人联机服务是监听所有网卡的（要给局域网用），但"往项目目录写文件"
   这件事绝不能给局域网开 ⇒ 非回环地址一律 403（127.0.0.1 / ::1 / ::ffff:127.0.0.1）。
   `/api/src`（源文本）与 `/api/llmlog`（LLM 日志）共用这一条。 */
const isLoopback = req => /^(::1|::ffff:127\.0\.0\.1|127\.0\.0\.1)$/.test(String((req.socket && req.socket.remoteAddress) || ''));

/** 返回 true = 这个请求已被文件 API 处理 */
function handleSrcApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (u.pathname.indexOf('/api/src') !== 0) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, res._cors || {}); res.end(); return true; }
  if (!isLoopback(req)) {
    return sendJson(res, 403, { ok: false, reason: 'local-only', message: '源文件 API 只接受本机请求' }), true;
  }
  const parts = u.pathname.split('/').filter(Boolean);        // ['api','src', book?, ch?]
  const rest = parts.slice(2);
  try {
    if (rest.length === 1 && rest[0] === '$ping') {
      return sendJson(res, 200, { ok: true, root: source.srcRoot(), maxChars: source.MAX_CHARS }), true;
    }
    if (rest.length === 1 && rest[0] === '$usage') {
      return sendJson(res, 200, Object.assign({ ok: true }, source.usage())), true;
    }
    /* ⚠ 书 id 两种写法都认：路径 `/api/src/<book>` **和** 查询 `?book=<book>`（客户端列表用的是后者）——
       第一版只认路径，列表直接 400（"no-book"）。 */
    const book = rest[0] || u.query.book, ch = rest[1];
    if (!book) return sendJson(res, 400, { ok: false, reason: 'no-book' }), true;
    source.safeId(book, '书 id');
    if (req.method === 'GET' && !ch) return sendJson(res, 200, { ok: true, chapters: source.listChapters(book, u.query.root) }), true;
    if (req.method === 'GET' && ch) {
      const rec = source.readChapter(book, ch, u.query.root);
      return sendJson(res, rec ? 200 : 404, rec ? Object.assign({ ok: true }, rec) : { ok: false, reason: 'notfound' }), true;
    }
    if ((req.method === 'PUT' || req.method === 'POST') && ch) {
      return readBody(req, body => {
        if (!body) return sendJson(res, 400, { ok: false, reason: 'bad-json' });
        const r = source.writeChapter(book, ch, body, u.query.root);
        sendJson(res, r.ok ? 200 : 400, r);
      }), true;
    }
    if (req.method === 'DELETE' && ch) return sendJson(res, 200, source.deleteChapter(book, ch, u.query.root)), true;
    if (req.method === 'DELETE' && !ch) return sendJson(res, 200, source.clearBook(book, u.query.root)), true;
    return sendJson(res, 405, { ok: false, reason: 'method' }), true;
  } catch (e) {
    return sendJson(res, 400, { ok: false, reason: (e && e.code === 'EBADSRC') ? 'bad-id' : 'error', message: String(e && e.message || e) }), true;
  }
}

/* ---------------- BGM 曲库**磁盘** API（2026-10-17 用户拍板 C） ----------------
   用户：「上传限制了大小，有没有什么放宽上传大小限制的方法吗？」⇒ 拍板 C：大文件走磁盘。
   ⚠ 浏览器（file:// 直开）无权写项目目录 ⇒ 由本机服务代写到 项目根/bgm/<书id>/；
     没开服务时客户端自动退回 IndexedDB（js/store.js）。
   路由（全部只给回环地址；书 id 白名单见 music-core.js）：
     GET    /api/music/$ping        → { ok, root, maxBytes, chunk }
     GET    /api/music/$usage       → { ok, totalBytes, tracks, perBook }
     GET    /api/music/<book>       → { ok, meta, bytes }
     GET    /api/music/<book>/file  → 音频字节（支持 Range，<audio> 能拖进度/循环）
     POST   /api/music/<book>?seq&off&size&total&name&type&sha
                                    body = 这一块**原始字节**（application/octet-stream）
     DELETE /api/music/<book>       → 删整本
   ⚠ 分块走**原始字节**而不是 JSON+base64：省 1/3 体积、不占 readBody 的 4MB JSON 配额；
     单块上限 = music.MAX_CHUNK（4MB），客户端实际发 2MB。 */
function readRaw(req, maxBytes, cb) {
  const bufs = []; let n = 0, dead = false;
  req.on('data', c => {
    if (dead) return;
    n += c.length;
    if (n > maxBytes) { dead = true; req.destroy(); return; }
    bufs.push(c);
  });
  req.on('end', () => { if (!dead) cb(Buffer.concat(bufs)); });
  req.on('error', () => { dead = true; });
}

/** 返回 true = 这个请求已被 BGM 文件 API 处理 */
/* ---------------- AI 图 API（W10-04） ----------------
   POST   /api/art?campaign=&id=&prompt=&width=&height=&model=  body=图片字节
   GET    /api/art?campaign=               → 列表（元数据）
   GET    /api/art/<id>?campaign=          → 原图字节
   DELETE /api/art/<id>?campaign=          → 删图+元数据
   ------------------------------------------------------- */
function readBin(req, maxBytes, cb) {
  const bufs = []; let n = 0; let dead = false;
  req.on('data', c => {
    if (dead) return;
    n += c.length;
    if (n > maxBytes) { dead = true; req.destroy(); return; }
    bufs.push(c);
  });
  req.on('end', () => { if (!dead) cb(Buffer.concat(bufs)); });
  req.on('error', () => {});
}
/* ---------------- .odpack 服务端安装（W5-17） ----------------
   GET    /api/pack                 → 已安装列表
   POST   /api/pack?force=1         → body=.odpack 字节
   DELETE /api/pack/<id>            → 删除
   ------------------------------------------------------- */
/* ---------------- SRD 5.1 只读数据源（W5-16） ----------------
   GET /api/srd?kind=monsters|spells|items
   GET /api/srd/$manifest
   GET /api/srd/$stats
   ------------------------------------------------------- */
function handleSrdApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (!(u.pathname === '/api/srd' || u.pathname.indexOf('/api/srd/') === 0)) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, res._cors || {}); res.end(); return true; }
  if (!isLoopback(req)) { sendJson(res, 403, { ok: false, reason: 'local-only' }); return true; }
  try {
    if (u.pathname === '/api/srd/$manifest') { sendJson(res, 200, { ok: true, manifest: SRD.manifest() }); return true; }
    if (u.pathname === '/api/srd/$stats') { sendJson(res, 200, { ok: true, stats: SRD.stats() }); return true; }
    const kind = String(u.query.kind || 'monsters');
    const r = SRD.read(kind);
    sendJson(res, r.ok ? 200 : 400, r);
    return true;
  } catch (e) { sendJson(res, 500, { ok: false, reason: 'error', message: e.message }); return true; }
}

/* ---------------- 内容包（R1，2026-12-06） ----------------
   GET /api/content                 → 已安装内容包列表
   GET /api/content/<id>/manifest   → pack.json
   ------------------------------------------------------- */
function handleContentApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (!(u.pathname === '/api/content' || u.pathname.indexOf('/api/content/') === 0)) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, res._cors || {}); res.end(); return true; }
  if (!isLoopback(req)) { sendJson(res, 403, { ok: false, reason: 'local-only' }); return true; }
  try {
    if (req.method === 'GET' && u.pathname === '/api/content') { sendJson(res, 200, { ok: true, items: CONTENT.list() }); return true; }
    const parts = u.pathname.split('/').filter(Boolean);
    const id = parts[2] || '';
    if (req.method === 'GET' && id && parts[3] === 'manifest') {
      const m = CONTENT.manifest(id);
      sendJson(res, m ? 200 : 404, m ? { ok: true, manifest: m } : { ok: false, reason: 'notfound' });
      return true;
    }
    sendJson(res, 405, { ok: false, reason: 'method' });
    return true;
  } catch (e) { sendJson(res, 500, { ok: false, reason: 'error', message: e.message }); return true; }
}

function handlePackApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (!(u.pathname === '/api/pack' || u.pathname.indexOf('/api/pack/') === 0)) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, res._cors || {}); res.end(); return true; }
  if (!isLoopback(req)) { sendJson(res, 403, { ok: false, reason: 'local-only' }); return true; }
  const parts = u.pathname.split('/').filter(Boolean);
  const id = parts[2] || '';
  try {
    if (req.method === 'GET' && !id) { sendJson(res, 200, { ok: true, items: PACKS.list(), root: PACKS.root }); return true; }
    if (req.method === 'GET' && id && parts[3] === 'file') {
      const f = PACKS.file(id);
      if (!f.ok) { sendJson(res, 404, f); return true; }
      res.writeHead(200, Object.assign({ 'Content-Type': 'application/gzip', 'Content-Length': f.bytes.length }, res._cors || {}));
      res.end(f.bytes);
      return true;
    }
    if (req.method === 'DELETE' && id) { sendJson(res, 200, PACKS.remove(id)); return true; }
    if (req.method === 'POST') {
      readBin(req, PACKS.MAX_PACK, gz => {
        const r = PACKS.install(gz, { force: u.query.force === '1' });
        sendJson(res, r.ok ? 200 : 400, r);
      });
      return true;
    }
    sendJson(res, 405, { ok: false, reason: 'method' });
    return true;
  } catch (e) { sendJson(res, 500, { ok: false, reason: 'error', message: e.message }); return true; }
}

/* ---------------- ComfyUI 状态/启停（2026-11-21 AI v2） ---------------- */
function handleComfyApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (!(u.pathname === '/api/comfy/status' || u.pathname === '/api/comfy/start' || u.pathname === '/api/comfy/stop')) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, res._cors || {}); res.end(); return true; }
  if (!isLoopback(req)) { sendJson(res, 403, { ok: false, reason: 'local-only' }); return true; }
  try {
    if (req.method === 'GET' && u.pathname === '/api/comfy/status') {
      const baseUrl = u.query.baseUrl || 'http://127.0.0.1:8188';
      const model = u.query.model || '';
      COMFY.status(baseUrl, model).then(r => {
        console.log('[ComfyUI] 状态 ' + (r.ok ? '✅' : '❌') + ' ' + r.baseUrl +
          (r.ok ? (' ' + r.latencyMs + 'ms · ' + (r.managed ? '由本应用启动' : '外部/其他进程') +
            (r.model ? (' · model=' + (r.modelFound === true ? '有' : (r.modelFound === false ? '缺' : '未查')) + ' ' + r.model) : '')) : (' · ' + (r.message || r.reason))));
        sendJson(res, 200, r);
      }).catch(e => sendJson(res, 500, { ok: false, reason: 'error', message: String(e.message || e) }));
      return true;
    }
    if (req.method === 'POST' && u.pathname === '/api/comfy/start') {
      readJsonBig(req, 1 << 20, body => {
        if (body === null) return sendJson(res, 400, { ok: false, reason: 'bad-json' });
        COMFY.start(body || {}).then(r => {
          console.log('[ComfyUI] 启动 ' + (r.ok ? '✅' : '❌') + ' ' + (r.state || '') +
            (r.pid ? (' pid=' + r.pid) : '') + (r.message ? (' · ' + r.message) : ''));
          sendJson(res, r.ok ? 200 : 400, r);
        }).catch(e => sendJson(res, 500, { ok: false, reason: 'error', message: String(e.message || e) }));
      });
      return true;
    }
    if (req.method === 'POST' && u.pathname === '/api/comfy/stop') {
      readJsonBig(req, 1 << 20, body => {
        COMFY.stop((body && body.baseUrl) || 'http://127.0.0.1:8188').then(r => {
          console.log('[ComfyUI] 停止 ' + (r.ok ? '✅' : '❌') + ' ' + (r.reason || r.state || ''));
          sendJson(res, r.ok ? 200 : 400, r);
        }).catch(e => sendJson(res, 500, { ok: false, reason: 'error', message: String(e.message || e) }));
      });
      return true;
    }
    sendJson(res, 405, { ok: false, reason: 'method' }); return true;
  } catch (e) { sendJson(res, 500, { ok: false, reason: 'error', message: String(e.message || e) }); return true; }
}

function handleArtApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (!(u.pathname === '/api/art' || u.pathname.indexOf('/api/art/') === 0)) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, res._cors || {}); res.end(); return true; }
  if (!isLoopback(req)) { sendJson(res, 403, { ok: false, reason: 'local-only' }); return true; }
  const parts = u.pathname.split('/').filter(Boolean);   // ['api','art', id?]
  const id = parts[2] || '';
  const campaign = String(u.query.campaign || 'default');
  try {
    if (req.method === 'GET' && !id) {
      sendJson(res, 200, { ok: true, items: ART.list(campaign), root: ART.root });
      return true;
    }
    if (req.method === 'GET' && id) {
      const r = ART.read(campaign, id);
      if (!r.ok) { sendJson(res, 404, { ok: false, reason: r.reason }); return true; }
      res.writeHead(200, Object.assign({ 'Content-Type': r.meta.mime || 'image/png', 'Content-Length': r.bytes.length }, res._cors || {}));
      res.end(r.bytes);
      return true;
    }
    if (req.method === 'DELETE' && id) {
      const r = ART.remove(campaign, id);
      sendJson(res, r.ok ? 200 : 404, r);
      return true;
    }
    if (req.method === 'POST') {
      readBin(req, ART.MAX_BYTES, bytes => {
        const r = ART.save({
          bytes: bytes, mime: req.headers['content-type'] || 'image/png',
          campaign: campaign, id: id, prompt: u.query.prompt, width: u.query.width,
          height: u.query.height, model: u.query.model, npcId: u.query.npcId, role: u.query.role
        });
        sendJson(res, r.ok ? 200 : 400, r);
      });
      return true;
    }
    sendJson(res, 405, { ok: false, reason: 'method' });
    return true;
  } catch (e) {
    sendJson(res, 500, { ok: false, reason: 'error', message: e.message });
    return true;
  }
}

function handleMusicApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (!(u.pathname === '/api/music' || u.pathname.indexOf('/api/music/') === 0)) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, res._cors || {}); res.end(); return true; }
  if (!isLoopback(req)) {
    return sendJson(res, 403, { ok: false, reason: 'local-only', message: 'BGM 曲库 API 只接受本机请求' }), true;
  }
  const parts = u.pathname.split('/').filter(Boolean);        // ['api','music', book?, sub?]
  const rest = parts.slice(2);
  try {
    if (rest.length === 1 && rest[0] === '$ping') {
      return sendJson(res, 200, { ok: true, root: music.musicRoot(), maxBytes: music.MAX_BYTES, chunk: music.MAX_CHUNK }), true;
    }
    if (rest.length === 1 && rest[0] === '$usage') {
      return sendJson(res, 200, Object.assign({ ok: true }, music.usage())), true;
    }
    const book = rest[0];
    if (!book) return sendJson(res, 400, { ok: false, reason: 'no-book' }), true;
    music.safeId(book, '书 id');
    const sub = rest[1];
    if (req.method === 'GET' && sub === 'file') {
      const t = music.readTrack(book);
      if (!t) return sendJson(res, 404, { ok: false, reason: 'notfound' }), true;
      let st;
      try { st = fs.statSync(t.file); } catch (e) { return sendJson(res, 404, { ok: false, reason: 'notfound' }), true; }
      const hdr = Object.assign({ 'Content-Type': t.type || 'audio/mpeg', 'Accept-Ranges': 'bytes' }, res._cors || {});
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (m) {
        let start = m[1] ? parseInt(m[1], 10) : 0;
        let end = m[2] ? parseInt(m[2], 10) : st.size - 1;
        if (!(start >= 0)) start = 0;
        if (!(end >= 0) || end >= st.size) end = st.size - 1;
        if (start > end) { res.writeHead(416, Object.assign({ 'Content-Range': 'bytes */' + st.size }, res._cors || {})); res.end(); return true; }
        res.writeHead(206, Object.assign(hdr, {
          'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size, 'Content-Length': end - start + 1
        }));
        fs.createReadStream(t.file, { start: start, end: end }).pipe(res);
        return true;
      }
      res.writeHead(200, Object.assign(hdr, { 'Content-Length': st.size }));
      fs.createReadStream(t.file).pipe(res);
      return true;
    }
    if (req.method === 'GET' && !sub) {
      const t = music.readTrack(book);
      return sendJson(res, t ? 200 : 404, t ? { ok: true, meta: t.meta, bytes: t.size } : { ok: false, reason: 'notfound' }), true;
    }
    if (req.method === 'POST' && !sub) {
      const seq = parseInt(u.query.seq, 10) || 0;
      const total = parseInt(u.query.total, 10) || 1;
      const size = parseInt(u.query.size, 10) || 0;
      const off = parseInt(u.query.off, 10) || 0;
      if (size <= 0) return sendJson(res, 400, { ok: false, reason: 'no-size' }), true;
      if (size > music.MAX_BYTES) return sendJson(res, 413, { ok: false, reason: 'too-big', max: music.MAX_BYTES }), true;
      return readRaw(req, music.MAX_CHUNK, buf => {
        if (!buf || !buf.length) return sendJson(res, 400, { ok: false, reason: 'empty' });
        if (seq === 0) {
          const b = music.beginUpload(book, size);
          if (!b.ok) return sendJson(res, b.reason === 'too-big' ? 413 : 400, b);
        }
        const w = music.writeChunk(book, off, buf);
        if (!w.ok) return sendJson(res, w.reason === 'too-big' ? 413 : 400, w);
        if (seq >= total - 1) {
          const f = music.finishUpload(book, size, { name: u.query.name, type: u.query.type, sha: u.query.sha });
          return sendJson(res, f.ok ? 200 : 400, f);
        }
        return sendJson(res, 200, { ok: true, received: w.received });
      }), true;
    }
    if (req.method === 'DELETE' && !sub) return sendJson(res, 200, music.deleteBook(book)), true;
    return sendJson(res, 405, { ok: false, reason: 'method' }), true;
  } catch (e) {
    return sendJson(res, 400, {
      ok: false, reason: (e && e.code === 'EBADMUSIC') ? 'bad-id' : 'error', message: String((e && e.message) || e)
    }), true;
  }
}

/* ---------------- LLM 日志**落盘** API（2026-09-26 `gr131`） ----------------
   用户：「你这部分 API 请求也没有在服务端控制台打印，我啥也不知道」⇒ 拍板「单机也落盘到 logs/」。
   ⚠ 为什么以前看不到：LLM 是**浏览器直连 DeepSeek**（2026-08-30 弃代理，见 `docs/JS设计总览.md:220`），
     本地服务根本不经过这些请求；联机时那条 `llm.log` WS 通道在**单人直连下 `sendLog` 直接 return false**。
   ⇒ 这里补一个只给回环地址用的落盘口：页面 `llmAppend` 每次都 POST 一条过来，写进 `logs/<会话戳>-llm.log`。
   路由：
     GET  /api/llmlog/$ping   → { ok, session, dir, files, bytes }（客户端探测用）
     POST /api/llmlog         → body { title, body, isErr } ⇒ { ok, file, part, bytes }
   文件名**全由服务端生成**（会话戳 + 分卷号），客户端只给两个字符串 ⇒ 无目录穿越面。 */
function handleLlmLogApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (u.pathname.indexOf('/api/llmlog') !== 0) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, res._cors || {}); res.end(); return true; }
  if (!isLoopback(req)) {
    return sendJson(res, 403, { ok: false, reason: 'local-only', message: 'LLM 日志 API 只接受本机请求' }), true;
  }
  try {
    if (u.pathname === '/api/llmlog/$ping') {
      const us = llmlog.usage();
      return sendJson(res, 200, { ok: true, session: LOG_SESSION, dir: us.dir, files: us.files, bytes: us.bytes }), true;
    }
    if (req.method === 'POST') {
      return readBody(req, body => {
        if (!body) return sendJson(res, 400, { ok: false, reason: 'bad-json' });
        const r = llmlog.append(body, { session: LOG_SESSION });
        /* 2026-09-28 用户：**所有** LLM 请求/回复都要在 start-servers.bat 的控制台看得见。
           原来这里只打下面那行「📝 LLM 日志落盘」摘要 ⇒ 用户在控制台里看不到任何请求/回复内容，
           以为"都没打印"（用户点名的 CR 遭遇组 / 冒险设定 / 开场白其实都进来了）。现在先打**全文**，
           再打一行落盘摘要（格式与联机 WS 的 `llm.log` 分支逐字一致）。 */
        const llmText = llmlog.consoleText(body);
        bus.push('info', 'llm', llmText);
        ORIG_LOG(llmText);
        bus.push('info', 'llm', '📝 同时落盘 ' + r.file + '（' + r.bytes + ' 字节' + (r.truncated ? '，已截断' : '') + '）');
        ORIG_LOG('[' + ts() + '] 📝 同时落盘 ' + r.file + '（' + r.bytes + ' 字节' + (r.truncated ? '，已截断' : '') + '）');
        sendJson(res, 200, r);
      }), true;
    }
    return sendJson(res, 405, { ok: false, reason: 'method' }), true;
  } catch (e) {
    return sendJson(res, 400, { ok: false, reason: 'error', message: String(e && e.message || e) }), true;
  }
}

/* ---------------- 本机应用 API（2026-10-17 转型 M0） ----------------
   /api/app/$ping       无 token（只给回环 + 允许来源）；返回 port/token/session/状态
   /api/app/$hello      页面注册 clientId/gameId；kind=game 写“本局开始”日志标记
   /api/app/$heartbeat  15s 心跳；看门狗据此判断页面是否还在
   /api/app/$bye        页面关闭（sendBeacon）；全部 bye 后 60s 宽限退出
   /api/app/$quit       用户主动关闭；写 .run/closed.json(reason=user)
   /api/app/$status     状态（不含 token）
   /api/app/$log        客户端日志/传输事件上报（限流 + 脱敏）
   /api/logs/$sessions  会话列表；$history 从 game 标记起读全历史；/stream SSE
*/
let SHUTTING = false;
let BYE_AT = 0;
let CLOSED_WRITTEN = false;
let LOG_COUNT = 0;
let LOG_WINDOW = Date.now();

function dirSize(dir) {
  let n = 0;
  try {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(d => {
      const p = path.join(dir, d.name);
      try { n += d.isDirectory() ? dirSize(p) : fs.statSync(p).size; } catch (e) { /* ignore */ }
    });
  } catch (e) { /* ignore */ }
  return n;
}
function diskFree() {
  try { const s = fs.statfsSync(ROOT); return s.bavail * s.bsize; } catch (e) { return 0; }
}
function appInfo(extra) {
  return Object.assign({
    ok: true, port: PORT, pid: process.pid, startedAt: STARTED_AT, version: VERSION,
    writable: WRITABLE, root: DATA_ROOT, token: TOKEN, session: LOG_SESSION,
    dataBytes: fs.existsSync(DATA_ROOT) ? dirSize(DATA_ROOT) : 0, diskFree: diskFree(),
    clients: clients.list(), closing: SHUTTING
  }, extra || {});
}
function writeRunFiles() {
  try {
    fs.mkdirSync(RUN_DIR, { recursive: true });
    fs.writeFileSync(path.join(RUN_DIR, 'port'), String(PORT), 'utf8');
    fs.writeFileSync(path.join(RUN_DIR, 'status.json'), JSON.stringify({
      pid: process.pid, port: PORT, startedAt: STARTED_AT, version: VERSION,
      writable: WRITABLE, dataRoot: DATA_ROOT, session: LOG_SESSION, state: 'running'
    }, null, 2), 'utf8');
    try { fs.unlinkSync(path.join(RUN_DIR, 'closed.json')); } catch (e) { /* 没有就是正常 */ }
  } catch (e) { console.warn('写 .run 运行文件失败：' + (e && e.message)); }
}
function writeClosed(reason) {
  if (CLOSED_WRITTEN) return;
  CLOSED_WRITTEN = true;
  try {
    fs.mkdirSync(RUN_DIR, { recursive: true });
    const rec = { at: new Date().toISOString(), reason: String(reason || 'idle'), pid: process.pid, session: LOG_SESSION };
    const f = path.join(RUN_DIR, 'closed.json');
    fs.writeFileSync(f + '.tmp', JSON.stringify(rec, null, 2), 'utf8');
    fs.renameSync(f + '.tmp', f);
  } catch (e) { /* 退出路径不抛 */ }
}
function shutdown(reason) {
  if (SHUTTING) return;
  SHUTTING = true;
  writeClosed(reason);
  bus.push('info', 'server', '服务关闭：' + reason);
  try { server.close(); } catch (e) { /* ignore */ }
  conns.forEach(c => { try { c.socket.destroy(); } catch (e) { /* ignore */ } });
  setTimeout(() => process.exit(0), 180);
}

function handleAppApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (u.pathname.indexOf('/api/app/') !== 0) return false;
  const name = u.pathname.slice('/api/app/'.length);
  if (name === '$ping') { sendJson(res, 200, appInfo()); return true; }
  if (name === '$status') {
    const info = appInfo(); delete info.token;
    sendJson(res, 200, info); return true;
  }
  if (name === '$hello') {
    return readBody(req, body => {
      if (!body || !body.clientId) return sendJson(res, 400, { ok: false, reason: 'no-client' });
      const rec = clients.hello(body.clientId, body);
      BYE_AT = 0;
      if (rec && rec.kind === 'game') bus.push('info', 'game', '游戏会话开始', { clientId: rec.id, gameId: rec.gameId });
      sendJson(res, 200, { ok: true, client: rec, clients: clients.list() });
    }), true;
  }
  if (name === '$heartbeat') {
    return readBody(req, body => {
      const rec = body && body.clientId ? clients.beat(body.clientId) : null;
      if (!rec) return sendJson(res, 409, { ok: false, reason: 'unknown-client' });
      sendJson(res, 200, { ok: true, clients: clients.size() });
    }), true;
  }
  if (name === '$bye') {
    return readBody(req, body => {
      if (body && body.clientId) clients.bye(body.clientId);
      if (!clients.size()) BYE_AT = Date.now();
      sendJson(res, 200, { ok: true });
    }), true;
  }
  if (name === '$quit') {
    sendJson(res, 200, { ok: true, closing: true, reason: 'user' });
    setTimeout(() => shutdown('user'), 120);
    return true;
  }
  if (name === '$log') {
    return readBody(req, body => {
      if (!body || body.text == null) return sendJson(res, 400, { ok: false, reason: 'empty' });
      const now = Date.now();
      if (now - LOG_WINDOW > 60000) { LOG_WINDOW = now; LOG_COUNT = 0; }
      if (++LOG_COUNT > 200) return sendJson(res, 429, { ok: false, reason: 'rate-limit' });
      const level = ['info', 'warn', 'error'].indexOf(body.level) >= 0 ? body.level : 'info';
      const tag = String(body.tag || 'client').slice(0, 24);
      bus.push(level, tag, String(body.text).slice(0, 4096), body.meta || null);
      sendJson(res, 200, { ok: true });
    }), true;
  }
  sendJson(res, 404, { ok: false, reason: 'notfound' });
  return true;
}

function handleLogApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (u.pathname.indexOf('/api/logs') !== 0) return false;
  if (u.pathname === '/api/logs/$sessions') {
    sendJson(res, 200, { ok: true, sessions: bus.sessions(), current: LOG_SESSION });
    return true;
  }
  if (u.pathname === '/api/logs/$tail') {
    const r = bus.tail(u.query.since, u.query.limit);
    sendJson(res, 200, Object.assign({ ok: true }, r));
    return true;
  }
  if (u.pathname === '/api/logs/$history') {
    const r = bus.history({
      session: u.query.session, from: u.query.from, offset: u.query.offset, limit: u.query.limit
    });
    sendJson(res, 200, Object.assign({ ok: true }, r));
    return true;
  }
  if (u.pathname === '/api/logs/stream') {
    const since = Number(u.query.since) || 0;
    const headers = Object.assign({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Connection': 'keep-alive',
      'Cache-Control': 'no-store'
    }, res._cors || {});
    res.writeHead(200, headers);
    res.write('retry: 3000\n\n');
    const first = bus.tail(since, 2000);
    first.entries.forEach(e => { try { res.write('data: ' + JSON.stringify(e) + '\n\n'); } catch (err) { /* ignore */ } });
    const unsub = bus.subscribe(rec => {
      try { res.write('data: ' + JSON.stringify(rec) + '\n\n'); } catch (e) { /* ignore */ }
    });
    const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { /* ignore */ } }, 15000);
    const cleanup = () => { clearInterval(hb); unsub(); };
    req.on('close', cleanup);
    req.on('error', cleanup);
    return true;
  }
  return false;
}

function serveConsole(req, res) {
  try {
    const html = fs.readFileSync(path.join(ROOT, 'console.html'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('console.html not found');
  }
}
/* 2026-11-21：console.html 在 http://127.0.0.1:<port>/console.html 打开时，
   原来的 css/*.css 相对路径会 404（页面只剩浏览器默认样式）。只为本机控制台
   补 /css/ 静态读取；仍只服务 ROOT/css 下的文件。 */
function serveConsoleCss(req, res, u) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return true; }
  let rel;
  try { rel = decodeURIComponent(u.pathname); } catch (e) { rel = ''; }
  const base = path.join(ROOT, 'css');
  const file = path.resolve(ROOT, '.' + rel);
  if (!rel || rel.indexOf('/css/') !== 0 || file.indexOf(base + path.sep) !== 0) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return true;
  }
  try {
    const buf = fs.readFileSync(file);
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') res.end(); else res.end(buf);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found');
  }
  return true;
}

/* 2026-11-21：3D 渲染器（单文件 HTML）在 HTTP 模式下也能被 iframe 加载。
   只服务 ROOT/world3d 下的静态文件，file:// 仍走相对路径。 */
function serveWorld3d(req, res, u) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return true; }
  let rel;
  try { rel = decodeURIComponent(u.pathname); } catch (e) { rel = ''; }
  const base = path.join(ROOT, 'world3d');
  const file = path.resolve(ROOT, '.' + rel);
  if (!rel || rel.indexOf('/world3d/') !== 0 || file.indexOf(base + path.sep) !== 0) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return true;
  }
  try {
    const buf = fs.readFileSync(file);
    const ext = path.extname(file).toLowerCase();
    const type = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.js' ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') res.end(); else res.end(buf);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found');
  }
  return true;
}

/* ---------------- data/ 游戏数据 API（2026-10-17 转型 M1） ----------------
   GET  /api/data/$boot               全量 {files, index, errors, bytes}
   GET  /api/data/$index / $usage / $inventory
   POST /api/data/$batch               {writes:{path:value}, deletes:[path]}
   POST /api/data/$backup              备份 data/ + worlds/ + bgm/
   GET  /api/data/$backups             备份列表（最新在前）
   POST /api/data/$restore             {name} 恢复（恢复前自动再备份当前状态）
   POST /api/data/$gc                  {apply} 无引用冒险档案目录（先预览后删）
   GET/PUT/DELETE /api/data/<path>     单文件（PUT body = JSON value）
*/
function handleDataApi(req, res) {
  const u = require('url').parse(req.url, true);
  if (u.pathname.indexOf('/api/data') !== 0) return false;
  const rest = u.pathname.slice('/api/data'.length).replace(/^\/+/, '');
  try {
    if (rest === '$boot') {
      const r = dataCore.boot(ROOT);
      sendJson(res, r.ok ? 200 : 413, Object.assign({ ok: r.ok }, r));
      return true;
    }
    if (rest === '$index') {
      sendJson(res, 200, { ok: true, index: dataCore.list(ROOT) });
      return true;
    }
    if (rest === '$usage') {
      sendJson(res, 200, Object.assign({ ok: true }, dataCore.usage(ROOT)));
      return true;
    }
    if (rest === '$inventory') {
      sendJson(res, 200, Object.assign({ ok: true }, dataCore.inventory(ROOT, ROOT)));
      return true;
    }
    if (rest === '$batch' && req.method === 'POST') {
      return readJsonBig(req, 64 << 20, body => {
        if (!body) return sendJson(res, 400, { ok: false, reason: 'bad-json' });
        sendJson(res, 200, Object.assign({ ok: true }, dataCore.batch(ROOT, body)));
      }), true;
    }
    if (rest === '$backup' && req.method === 'POST') {
      sendJson(res, 200, dataCore.backup(ROOT, ROOT));
      return true;
    }
    if (rest === '$backups' && req.method === 'GET') {
      sendJson(res, 200, dataCore.backups(ROOT));
      return true;
    }
    if (rest === '$restore' && req.method === 'POST') {
      return readJsonBig(req, 1 << 20, body => {
        if (!body || !body.name) return sendJson(res, 400, { ok: false, reason: 'no-name' });
        const out = dataCore.restore(ROOT, ROOT, body.name);
        sendJson(res, out.ok ? 200 : 400, out);
      }), true;
    }
    if (rest === '$gc' && req.method === 'POST') {
      return readJsonBig(req, 1 << 20, body => {
        sendJson(res, 200, dataCore.gc(ROOT, { apply: !!(body && body.apply) }));
      }), true;
    }
    if (!rest) { sendJson(res, 400, { ok: false, reason: 'no-path' }); return true; }
    if (req.method === 'GET') {
      const r = dataCore.read(ROOT, rest);
      sendJson(res, r.ok ? 200 : 404, r);
      return true;
    }
    if (req.method === 'PUT') {
      return readJsonBig(req, 64 << 20, body => {
        if (body === null) return sendJson(res, 400, { ok: false, reason: 'bad-json' });
        sendJson(res, 200, dataCore.write(ROOT, rest, body));
      }), true;
    }
    if (req.method === 'DELETE') { sendJson(res, 200, dataCore.del(ROOT, rest)); return true; }
    sendJson(res, 405, { ok: false, reason: 'method' });
    return true;
  } catch (e) {
    sendJson(res, 400, { ok: false, reason: (e && e.code === 'EBADDATA') ? 'bad-path' : 'error', message: String((e && e.message) || e) });
    return true;
  }
}

/* ---------------- 连接与消息分发 ---------------- */
const server = http.createServer((req, res) => {
  const u = require('url').parse(req.url, true);
  res._cors = appCore.corsHeaders(req.headers.origin, PORT);
  if (u.pathname.indexOf('/api/') === 0) {
    if (!apiGuard(req, res, u)) return;
  } else if (!isLoopback(req) || !appCore.hostAllowed(req.headers.host, PORT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('forbidden'); return;
  }
  if (handleAppApi(req, res)) return;
  if (handleLogApi(req, res)) return;
  if (handleDataApi(req, res)) return;
  if (handleSrcApi(req, res)) return;
  if (handleSrdApi(req, res)) return;
  if (handleContentApi(req, res)) return;
  if (handleComfyApi(req, res)) return;
  if (handleArtApi(req, res)) return;
  if (handlePackApi(req, res)) return;
  if (handleMusicApi(req, res)) return;
  if (handleLlmLogApi(req, res)) return;
  if (u.pathname === '/console.html') return serveConsole(req, res);
  if (u.pathname.indexOf('/css/') === 0) return serveConsoleCss(req, res, u);
  if (u.pathname.indexOf('/world3d/') === 0) return serveWorld3d(req, res, u);
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('OpenDice2D 联机服务器运行中\n端口 ' + PORT + ' · 房间 ' + store.rooms.length + ' 个\n' +
      '源剧本文件 API：/api/src（落在 ' + source.srcRoot() + '）\n' +
      'BGM 曲库 API：/api/music（落在 ' + music.musicRoot() + ' · 单曲上限 ' + Math.round(music.MAX_BYTES / 1024 / 1024) + 'MB）\n' +
      'LLM 日志落盘 API：/api/llmlog（落在 ' + llmlog.logRoot() + '，本次会话 ' + LOG_SESSION + '）\n' +
      '本机应用 API：/api/app（token 保护）；控制台：http://127.0.0.1:' + PORT + '/console.html\n' +
      '（这是 WebSocket 服务，多人请连 ws://<此机IP>:' + PORT + '）');
  } else {
    res.writeHead(404); res.end();
  }
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const conn = { socket, buffer: Buffer.alloc(0), alive: true, roomId: null };
  const connId = 'c' + (store.nextConn++);   // 与 server-core 共享计数器，保证全局唯一
  conns.set(connId, conn);
  console.log('[' + ts() + '] 新连接 ' + connId);

  socket.on('data', chunk => {
    conn.buffer = Buffer.concat([conn.buffer, chunk]);
    for (;;) {
      const frame = parseFrame(conn.buffer);
      if (!frame) break;
      if (frame.err) { sendClose(conn, 1009); return; }
      conn.buffer = conn.buffer.subarray(frame.next);
      // 分片拼接（浏览器小消息一般单帧；稳妥支持 continuation）
      let handled = frame;
      if (frame.opcode === 0x0 || (frame.opcode === 0x1 && !frame.fin)) {
        conn.frag = Buffer.concat([conn.frag || Buffer.alloc(0), frame.payload]);
        if (frame.fin) { handled = { opcode: 0x1, payload: conn.frag }; conn.frag = null; }
        else continue;
      }
      handleFrame(connId, conn, handled);
    }
  });
  socket.on('error', () => drop(connId));
  socket.on('close', () => drop(connId));
});

function handleFrame(connId, conn, frame) {
  if (frame.opcode === 0x8) { sendClose(conn, 1000); return; }        // close
  if (frame.opcode === 0x9) {                                          // ping → pong
    conn.socket.write(encodeFrame(0xA, frame.payload)); return;
  }
  if (frame.opcode === 0xA) { conn.alive = true; return; }             // pong
  if (frame.opcode !== 0x1) return;                                    // 只处理文本帧
  let msg;
  try { msg = JSON.parse(frame.payload.toString('utf8')); } catch (e) { return; }
  if (msg && msg.type === 'room.list') {
    sendText(conn, { type: 'room.list', rooms: core.listRooms(store) });
  } else if (msg && msg.type === 'room.create') {
    const { room, slot, displaced } = core.createRoom(store, msg, connId);
    conn.roomId = room.id;
    sendText(conn, { type: 'room.created', roomId: room.id, players: core.playersOf(room) });
    // 2026-08-31：房主此前残留的旧房间被关——通知旧房间其他成员回主菜单
    (displaced || []).forEach(id => { const t = conns.get(id); if (t) sendText(t, { type: 'room.closed', msg: '房主离开房间（创建新房间），房间关闭' }); });
    console.log('[' + ts() + '] 房间创建 ' + room.id + '「' + room.name + '」 · 房主 ' + slot.name + '（房间 ' + store.rooms.length + ' 个）');
  } else if (msg && msg.type === 'room.join') {
    // 2026-08-29 用户定稿：匹配玩家名（重连掉线槽）；角色接管走应用层 claim（房主同意）
    const r = core.joinRoom(store, msg.roomId, connId, msg.name);
    if (r.err) { sendText(conn, { type: 'err', msg: r.err }); return; }
    conn.roomId = r.room.id;
    sendText(conn, { type: 'room.joined', room: { id: r.room.id, name: r.room.name, mode: r.room.mode, adventuring: r.room.adventuring }, players: core.playersOf(r.room), claimed: !!r.claimed, reconnect: !!r.reconnect, charName: (r.slot && r.slot.charName) || null });
    broadcast(r.room, { type: 'players.update', players: core.playersOf(r.room) }, connId);
    console.log('[' + ts() + '] ' + r.slot.name + ' 加入房间 ' + r.room.id + (r.reconnect ? '（重连）' : '（新槽）') +
      ' · ' + r.room.slots.filter(s => s.name).length + '/4 人');
  } else if (msg && msg.type === 'room.leave') {
    drop(connId);
  } else if (msg && msg.type === 'room.ai') {
    // 2026-08-29 房主管理 AI 占位槽（add/remove）→ players.update（房主自己 + 房间其他人——中途玩家可接管）
    const room = core.roomOf(store, connId);
    const r = room && core.setAi(store, room.id, msg.slot, msg.aiChar);
    if (r && !r.err) {
      sendText(conn, { type: 'players.update', players: core.playersOf(r.room) });
      broadcast(r.room, { type: 'players.update', players: core.playersOf(r.room) }, connId);
    }
  } else if (msg && msg.type === 'room.char') {
    // 2026-08-29 选角后同步槽位角色名（掉线保留槽的接管候选）
    const room = core.roomOf(store, connId);
    const r = room && core.setCharName(store, room.id, msg.slot, msg.charName);
    if (r && !r.err) {
      sendText(conn, { type: 'players.update', players: core.playersOf(r.room) });
      broadcast(r.room, { type: 'players.update', players: core.playersOf(r.room) }, connId);
    }
  } else if (msg && msg.type === 'room.takeover') {
    /* 2026-10-05：房主把"待接管位"正式交给那位客机（满房先进来的那位）——槽写角色名 + 清 pending */
    const room = core.roomOf(store, connId);
    const r = room && core.finalizeTakeover(store, room.id, msg.slot, msg.charName);
    if (r && !r.err) {
      sendText(conn, { type: 'players.update', players: core.playersOf(r.room) });
      broadcast(r.room, { type: 'players.update', players: core.playersOf(r.room) }, connId);
      console.log('[' + ts() + '] 待接管位正式交接：槽 ' + msg.slot + ' → ' + (msg.charName || ''));
    } else if (r && r.err) {
      sendText(conn, { type: 'err', msg: r.err });
    }
  } else if (msg && msg.type === 'room.kick') {
    /* 2026-10-09 用户第 1 条：房主踢人。顺序要紧——**先把被踢者的槽清掉**（kick 内部完成），
       再通知他、再 drop 他的连接（drop 时 leave() 已经找不到他的槽 ⇒ 不会误伤房主/房间）。
       等待区与冒险中语义一致：被踢 = 直接清槽（不是掉线保留，不能同名重连回来）。 */
    const room = core.roomOf(store, connId);
    const r = room && core.kick(store, room.id, connId, msg.slot);
    if (r && !r.err) {
      const target = r.kickedConnId ? conns.get(r.kickedConnId) : null;
      if (target) sendText(target, { type: 'room.kicked', msg: '你已被房主移出房间', by: '房主' });
      sendText(conn, { type: 'players.update', players: core.playersOf(r.room) });
      broadcast(r.room, { type: 'players.update', players: core.playersOf(r.room) }, connId);
      console.log('[' + ts() + '] 房主移出玩家：' + r.kickedName + '（槽 ' + msg.slot + '）');
      if (r.kickedConnId) setTimeout(() => drop(r.kickedConnId), 60);   // 给 room.kicked 一点送达时间
    } else if (r && r.err) {
      sendText(conn, { type: 'err', msg: r.err });
    }
  } else if (msg && msg.type === 'room.status') {
    // 2026-08-29 房主告知房间冒险状态（中途加入提醒）
    const room = core.roomOf(store, connId);
    const r = room && core.setAdventuring(store, room.id, !!msg.adventuring);
    if (r && !r.err) broadcast(r.room, { type: 'room.status', adventuring: !!msg.adventuring }, connId);
  } else if (msg && msg.type === 'app') {
    // 2026-08-30 用户拍板（弃代理）：浏览器直连 DeepSeek，LLM 请求/回复全文经 WS 上报本终端打印——不转发给房间
    if (msg.kind === 'llm.log') {
      const d = msg.data || {};
      const txt = '\n[' + ts() + '] ' + String(d.title || 'LLM 日志') + (d.isErr ? '（ERROR）' : '') + '\n' +
        String(d.body == null ? '' : d.body).split('\n').map(l => '  ' + l).join('\n') + '\n' + '─'.repeat(56);
      bus.push(d.isErr ? 'error' : 'info', 'llm', txt);
      ORIG_LOG(txt);
      return;
    }
    // 传输进度（客机 → 房主）：写进常驻日志，房主控制台也能看到客机下载到哪
    if (msg.kind === 'xfer.progress') {
      const d = msg.data || {};
      const room0 = core.roomOf(store, connId);
      const who = (room0 && core.memberOf(room0, connId) ? core.memberOf(room0, connId).name : '客机');
      bus.push('info', 'transfer', '客机进度 ' + who + ' · ' + String(d.name || d.txId || '') + ' ' + (d.done || 0) + '/' + (d.total || 0),
        { direction: 'recv', peer: who, name: d.name || '', done: d.done || 0, total: d.total || 0 });
    }
    // 转发日志：发送者名 → 目标（房主/房间）· kind · 事件类型 · 载荷大小（快照等大消息只看摘要）
    const room = core.roomOf(store, connId);
    const fromName = (room && core.memberOf(room, connId) ? core.memberOf(room, connId).name : connId);
    const r = core.route(store, connId, msg);
    if (r.err) {
      console.log('[' + ts() + '] ⚠ 转发失败 ' + fromName + ' · ' + msg.kind + ' → ' + r.err);
      sendText(conn, { type: 'err', msg: r.err });
      return;
    }
    if (!r.targets || !r.targets.length) console.log('[' + ts() + '] ⚠ 无人接收 ' + fromName + ' · ' + msg.kind + '（to=' + msg.to + '）');
    const evt = (msg.data && msg.data.type) ? ' (' + msg.data.type + ')' : '';
    const size = JSON.stringify(msg.data || {}).length;
    console.log('[' + ts() + '] 转发 ' + fromName + ' → ' + (msg.to === 'host' ? '房主' : '房间×' + r.targets.length) +
      ' · ' + msg.kind + evt + ' · ' + size + 'B');
    r.targets.forEach(id => { const t = conns.get(id); if (t) sendText(t, r.payload); });
  }
}

function broadcast(room, obj, excludeConnId) {
  room.slots.forEach(s => {
    if (!s.connId || s.connId === excludeConnId) return;
    const c = conns.get(s.connId);
    if (c) sendText(c, obj);
  });
}

function drop(connId) {
  const conn = conns.get(connId);
  if (!conn) return;
  conns.delete(connId);
  const info = core.leave(store, connId);
  if (info) {
    if (info.kicked) {
      // 房主离开（主动或断线）→ 房间关闭，其余成员收 room.closed 回主菜单
      info.others.forEach(id => { const t = conns.get(id); if (t) sendText(t, { type: 'room.closed', msg: '房主已离开，房间关闭' }); });
      console.log('[' + ts() + '] 房间 ' + info.roomId + ' 关闭（房主 ' + info.name + ' 离开，踢出 ' + info.others.length + ' 人）');
    } else if (info.roomGone) {
      console.log('[' + ts() + '] 房间 ' + info.roomId + ' 关闭（全员离开）');
    } else {
      const room = store.rooms.find(r => r.id === info.roomId);
      if (room) broadcast(room, { type: 'player.leave', name: info.name, players: core.playersOf(room) }, connId);
      console.log('[' + ts() + '] ' + info.name + ' 离开房间 ' + info.roomId + '（剩余 ' + room.slots.filter(s => s.name).length + ' 人）');
    }
  }
  try { conn.socket.destroy(); } catch (e) {}
  console.log('[' + ts() + '] 连接断开 ' + connId + '（在线 ' + conns.size + '）');
}

/* ---------------- 运行标识（每分钟）：用户要能看到服务器还活着 ---------------- */
setInterval(() => {
  console.log('[' + ts() + '] ● 服务器运行中 · 房间 ' + store.rooms.length + ' 个 · 连接 ' + conns.size + ' 条');
}, 60000);

/* ---------------- 心跳 ---------------- */
setInterval(() => {
  conns.forEach((conn, connId) => {
    if (!conn.alive) { drop(connId); return; }   // 上一轮 ping 未 pong → 断线移除
    conn.alive = false;
    try { conn.socket.write(encodeFrame(0x9, Buffer.alloc(0))); } catch (e) { drop(connId); }
  });
}, HEARTBEAT_MS);

/* 2026-10-17 转型 M0：--auto-port（启动器用）+ .run/port/status + 看门狗 + 优雅退出。
   端口占用仍给一句人话；autoPort 时顺延 7788~7807。 */
let listenTries = 0;
function startListen() {
  const cb = () => {
    writeRunFiles();
    bus.push('info', 'server', '服务启动 · 端口 ' + PORT + ' · 数据 ' + DATA_ROOT + ' · 版本 ' + VERSION +
      ' · ' + (HOST ? '仅本机' : '允许局域网 WS'));
    ORIG_LOG('\n' + '─'.repeat(56));
    ORIG_LOG('  OpenDice2D 联机服务器（零依赖 · 房间转发 + 本机数据/日志 API）');
    ORIG_LOG('  监听端口 : ' + PORT + '（node server/server.js [端口] 可换）');
    ORIG_LOG('  本机接入 : 多人面板服务器地址 = ws://localhost:' + PORT);
    ORIG_LOG('  局域网队友 : ws://<本机IP>:' + PORT + '（防火墙放行该端口）');
    ORIG_LOG('  控制台页 : http://127.0.0.1:' + PORT + '/console.html（默认不自动打开）');
    ORIG_LOG('  日志会话 : ' + LOG_SESSION + '（logs/server-' + LOG_SESSION + '.jsonl）');
    ORIG_LOG('─'.repeat(56) + '\n');
  };
  if (HOST) server.listen(PORT, HOST, cb); else server.listen(PORT, cb);
}

server.on('error', err => {
  if (err && err.code === 'EADDRINUSE') {
    if (ARGS.autoPort && listenTries < appCore.MAX_PORT_TRIES) {
      listenTries++;
      PORT += 1;
      console.log('端口被占用，自动顺延到 ' + PORT + '（auto-port）');
      startListen();
      return;
    }
    console.log('\n⚠ 端口 ' + PORT + ' 已被占用 —— 多半是**已经有一个 OpenDice 服务器在跑**（别开第二个）。');
    console.log('  ① 直接用现成那个；要停掉它 ⇒ 关掉那个黑窗口/用控制台页的「关闭本机服务」');
    console.log('  ② 查是谁占着：netstat -ano | findstr :' + PORT + '（最后一列是 PID）→ tasklist /FI "PID eq <PID>"');
    console.log('  ③ 想同时开两个（原目录 + 副本）：node server/server.js ' + (PORT + 1) + '\n');
    process.exit(2);
  }
  console.error('服务启动失败：' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
startListen();

/* 看门狗：页面 bye 后 5s 宽限退出；无页面且无 WS 15 分钟 idle 退出。 */
if (!ARGS.noHeartbeat) {
  setInterval(() => {
    if (SHUTTING) return;
    clients.prune(120000);
    const now = Date.now();
    if (clients.size() === 0 && conns.size === 0) {
      if (BYE_AT && now - BYE_AT > BYE_GRACE_MS) return shutdown('bye');
      if (clients.emptySince() && now - clients.emptySince() > 15 * 60 * 1000) return shutdown('idle');
    }
  }, WATCHDOG_MS);
}
process.on('SIGINT', () => shutdown('user'));
process.on('SIGTERM', () => shutdown('user'));

