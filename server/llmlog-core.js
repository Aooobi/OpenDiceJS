/* ============================================================
   llmlog-core.js · LLM 请求/回复**落盘**层（2026-09-26 `gr131`）
   ----------------------------------------------------------------------------
   用户原话：「你这部分 API 请求也没有在服务端控制台打印，我啥也不知道」
   + 拍板 A：「**面板内流水 + 单机也落盘到 logs/**」。

   ⚠ 为什么需要这个：LLM 是**浏览器直连 DeepSeek**（2026-08-30 用户拍板弃代理，
     `server.js` 的代理块已整块删除，见 `docs/JS设计总览.md:220`）——
     本地服务**根本不经过**这些请求。旧的可见性只有两条：① 浏览器 F12 的 `console.log`；
     ② 联机时经 WS `llm.log` 打到服务端终端（单人直连时 `net.sendLog` 直接 `return false` 静默跳过）。
     ⇒ 单人模式下服务端一个字节都看不到。这里补第三条：**单机也 POST 过来写文件**。

   目录形态（与项目「日志一律进 logs/」的规约一致，见 AGENTS.md）：
     <项目根>/logs/<会话戳>-llm.log        ← 服务每次启动一个会话戳，一次跑团一个文件
     <项目根>/logs/<会话戳>-llm.2.log      ← 超过 `MAX_BYTES` 自动分卷（别把磁盘写满）
   ⚠ **安全**：文件名**全部由服务端生成**（会话戳 + 分卷号），客户端只能给 title/body 两个字符串
     ⇒ 不存在目录穿越面；仍然只绑回环地址（见 `server.js` 的 local-only 判定）。

   本文件是**纯逻辑**（只依赖 fs/path），HTTP 胶水在 `server.js`、单测在 `js/test/llmlog-core.test.js`。
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_BYTES = 8 * 1024 * 1024;      // 单文件上限（超了换分卷）
const MAX_BODY = 2 * 1024 * 1024;       // 单条正文上限（一次请求全文 ≈ 30KB；2MB 是防呆，不是常态）
const MAX_CONSOLE = 200000;             // 控制台单条打印上限（纯防呆：真请求 ≈ 30~60KB，远够）

/** 日志根目录（默认 `<项目根>/logs`；测试可传自己的 root） */
function logRoot(root) { return path.join(root || path.resolve(__dirname, '..'), 'logs'); }

const pad = n => (n < 10 ? '0' : '') + n;
/** 会话戳：`20260926-143012`（服务启动那一刻定一次，整轮跑团共用一个文件） */
function sessionStamp(d) {
  const t = d || new Date();
  return String(t.getFullYear()) + pad(t.getMonth() + 1) + pad(t.getDate()) + '-' +
    pad(t.getHours()) + pad(t.getMinutes()) + pad(t.getSeconds());
}
/** 本地时间 `YYYY-MM-DD HH:mm:ss`（写进每一条的抬头） */
function iso(d) {
  const t = d || new Date();
  return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()) + ' ' +
    pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':' + pad(t.getSeconds());
}
/** 分卷文件名（**只由服务端生成**）：`<会话戳>-llm.log` / `<会话戳>-llm.2.log`
    ⚠ 会话戳里的非法字符一律剥掉。**剥掉的是"点"和路径分隔符** ⇒ 客户端就算传 `../../etc/passwd`
    也只会得到一个没有点、没有斜杠的普通文件名（这是本层唯一的注入面，从根上关掉）。 */
function logFile(session, part, root) {
  const s = String(session == null || session === '' ? sessionStamp() : session).replace(/[^A-Za-z0-9_-]/g, '');
  const n = Math.max(1, Math.round(part || 1));
  return path.join(logRoot(root), (s || 'llm') + '-llm' + (n > 1 ? '.' + n : '') + '.log');
}

/** 追加一条 LLM 日志。返回 `{ ok, file, part, bytes, truncated }`（`file` 是**相对项目根**的短路径）。 */
function append(rec, opts) {
  const o = opts || {};
  const session = o.session || sessionStamp();
  const title = String((rec && rec.title) || 'LLM 日志').slice(0, 200);
  const raw = String((rec && rec.body) == null ? '' : rec.body);
  const truncated = raw.length > MAX_BODY;
  const body = truncated ? (raw.slice(0, MAX_BODY) + '\n…（本条超过 ' + MAX_BODY + ' 字，已截断）') : raw;
  const block = '[' + iso(o.now) + '] ' + title + (rec && rec.isErr ? '（ERROR）' : '') + '\n' + body +
    (body.endsWith('\n') ? '' : '\n') + '-'.repeat(56) + '\n';
  const bytes = Buffer.byteLength(block, 'utf8');

  let part = Math.max(1, Math.round(o.part || 1));
  let file = logFile(session, part, o.root);
  let size = 0;
  try { size = fs.statSync(file).size; } catch (e) { size = 0; }
  if (size > 0 && size + bytes > MAX_BYTES) { part++; file = logFile(session, part, o.root); }   // 满卷 ⇒ 换下一卷
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, block, 'utf8');
  /* `file` 一律回**短路径**（`logs/<名字>`）：这一类日志永远就落在 `<根>/logs/` 下，
     给绝对路径既长又暴露用户名（原来用 path.relative 到项目根，测试拿临时目录当根时会变成一串 `../`）。 */
  return { ok: true, file: 'logs/' + path.basename(file),
    part: part, bytes: bytes, truncated: truncated };
}

/* ---------------- 服务端终端**全文**打印（2026-09-28） -------------
   用户原话：「所有 LLM 请求消息和收到的消息，都应该在 start-servers.bat 打开的控制台打印，
   但是比如 LLM 生成 CR 冒险组、【🤖 根据源剧本生成冒险设定（5 项）】、【🤖 根据剧本开头生成】等都没有打印」。
   **真根因**：单机直连下 POST 到这里原来**只打一行**「📝 LLM 日志落盘 …（N 字节）」摘要，
   请求/回复的正文**一个字节都没进控制台**（只有联机 WS 的 `llm.log` 分支才打全文，见 `server.js`）
   ⇒ 用户看到的"没打印"就是"看不到内容"。现在补齐全文，格式与 WS 分支**逐字一致**（同一观感）。
   防呆：单条正文超过 `MAX_CONSOLE` 只打前一段并**如实标注**（全文永远在 `logs/` 文件里，不会真丢）。 */
function consoleText(rec, opts) {
  const o = opts || {};
  const title = String((rec && rec.title) || 'LLM 日志').slice(0, 200);
  const raw = String((rec && rec.body) == null ? '' : rec.body);
  const clipped = raw.length > MAX_CONSOLE;
  const body = clipped
    ? (raw.slice(0, MAX_CONSOLE) + '\n…（控制台只打前 ' + MAX_CONSOLE + ' 字；完整全文见 logs/ 同名文件）')
    : raw;
  return '\n[' + iso(o.now) + '] ' + title + (rec && rec.isErr ? '（ERROR）' : '') + '\n' +
    body.split('\n').map(l => '  ' + l).join('\n') + '\n' + '-'.repeat(56);
}

/** 本目录占用概览（给 `$ping` / 面板显示："日志落在哪、现在多大"）
    ⚠ 入参是 **root 字符串**（与 `source-core.js` 的 `usage(root)` 同口径，别写成 opts 对象）。 */
function usage(root) {
  const dir = logRoot(root);
  let files = 0, bytes = 0, latest = '';
  try {
    fs.readdirSync(dir).filter(f => /-llm(\.\d+)?\.log$/.test(f)).forEach(f => {
      files++;
      try { bytes += fs.statSync(path.join(dir, f)).size; } catch (e) {}
      if (f > latest) latest = f;
    });
  } catch (e) { /* 目录还不存在 = 还没有日志，正常 */ }
  return { files: files, bytes: bytes, latest: latest, dir: 'logs/' };
}

module.exports = { logRoot, sessionStamp, iso, logFile, append, consoleText, usage, MAX_BYTES, MAX_BODY, MAX_CONSOLE };
