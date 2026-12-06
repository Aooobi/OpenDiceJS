/* ============================================================
   save-xfer.js · 联机存档/档案分块传输（2026-10-17 转型 M3）
   ------------------------------------------------------------
   协议（应用消息，服务端只转发）：
     save.offer   房主 → 房间   { xferId, name, bytes, total, sha }
     save.need    客机 → 房主   { xferId, next }        // next = 已连续收到的块数（续传点）
     save.chunk   房主 → 客机   { xferId, seq, total, data(base64) }
     save.done    房主 → 客机   { xferId, sha, bytes }
     save.err     双向          { xferId, reason }
   · 一块 = 512KB UTF-8 字节（base64 后 ~683KB，远低于服务端 4MB 单帧上限）；
   · 串行发一块、等客机回 need(next) 再发下一块 ⇒ 天然背压 + 断线后可从 next 续传；
   · 两端都校验 sha（FNV-1a 32 位，够抓拼错/缺块），不通过就不落库；
   · 本文件零 DOM、可 Node 直跑（协议状态机由单测逐条验）。
   ============================================================ */
var OD = window.OD || {};

OD.saveXfer = (function () {
  const CHUNK = 512 * 1024;
  const TIMEOUT = 30000;

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(str));
    const s = unescape(encodeURIComponent(String(str)));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  }
  function utf8String(u8) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(u8);
    let s = '';
    for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }
  function b64enc(u8) {
    if (typeof Buffer !== 'undefined' && Buffer.from) return Buffer.from(u8).toString('base64');
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64dec(str) {
    if (typeof Buffer !== 'undefined' && Buffer.from) return new Uint8Array(Buffer.from(String(str), 'base64'));
    const s = atob(String(str));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  /** FNV-1a 32 位（同一份字节 ⇒ 同一个串；不用于安全，只用于完整性） */
  function hash(u8) {
    let h = 0x811c9dc5;
    for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  /** JSON 字符串 → 传输包 { bytes, total, sha, chunks:[base64...] } */
  function encode(json) {
    const u8 = utf8Bytes(json);
    const total = Math.max(1, Math.ceil(u8.length / CHUNK));
    const chunks = [];
    for (let i = 0; i < total; i++) chunks.push(b64enc(u8.subarray(i * CHUNK, Math.min(u8.length, (i + 1) * CHUNK))));
    return { bytes: u8.length, total: total, sha: hash(u8), chunks: chunks };
  }
  /** 块列表 → 原 JSON 字符串（缺块返回 null，绝不产出半份） */
  function join(parts, total) {
    if (!parts || !total) return null;
    const arr = [];
    let len = 0;
    for (let i = 0; i < total; i++) {
      if (!parts[i]) return null;
      const u8 = b64dec(parts[i]);
      arr.push(u8); len += u8.length;
    }
    const all = new Uint8Array(len);
    let off = 0;
    arr.forEach(u8 => { all.set(u8, off); off += u8.length; });
    return utf8String(all);
  }
  function joinJson(parts, total, sha) {
    const json = join(parts, total);
    if (json == null) return { ok: false, reason: 'incomplete' };
    const got = hash(utf8Bytes(json));
    if (sha && got !== sha) return { ok: false, reason: 'hash-mismatch', sha: got };
    return { ok: true, json: json };
  }

  /* ---------------- 发送端（房主） ---------------- */
  /** opts: { xferId, name, json|pack, send(kind,data), onProgress(done,total), onDone(), onErr(reason), timeoutMs }
      返回 { offer(), onNeed(d), abort(reason), meta() } */
  function host(opts) {
    const o = opts || {};
    const pack = o.pack || encode(o.json);
    const meta = { xferId: o.xferId, name: o.name || '存档', bytes: pack.bytes, total: pack.total, sha: pack.sha };
    let next = 0, finished = false, timer = null, started = false;
    const total = pack.chunks.length;
    function clear() { if (timer) { clearTimeout(timer); timer = null; } }
    function arm() {
      clear();
      timer = setTimeout(function () { fail('timeout'); }, Number(o.timeoutMs) || TIMEOUT);
    }
    function stop(reason) {
      if (finished) return;
      finished = true; clear();
      if (reason) {
        try { o.send('save.err', { xferId: meta.xferId, reason: String(reason) }); } catch (e) {}
        try { if (o.onErr) o.onErr(String(reason)); } catch (e) {}
      }
    }
    function fail(reason) { stop(reason); }
    function sendChunk(i) {
      try { o.send('save.chunk', { xferId: meta.xferId, seq: i, total: total, data: pack.chunks[i] }); }
      catch (e) { fail((e && e.message) || 'send-fail'); }
    }
    function offer() {
      if (finished) return false;
      started = true;
      try { o.send('save.offer', Object.assign({}, meta)); } catch (e) { fail((e && e.message) || 'send-fail'); return false; }
      arm();
      return true;
    }
    function onNeed(d) {
      if (finished || !d || String(d.xferId || '') !== String(meta.xferId)) return;
      const n = Number(d.next);
      if (!isFinite(n) || n < 0 || n > total) { fail('bad-next'); return; }
      if (n > next) next = n;
      try { if (o.onProgress) o.onProgress(Math.min(pack.bytes, next * CHUNK), pack.bytes); } catch (e) {}
      /* 多客机：块是广播的；慢半拍/丢块的客机回一个更小的 next ⇒ 把它要的那块重播一次
         （已经收到的客机会忽略重复 seq）。只处理"落后"，不倒退全局进度。 */
      if (n < next) { arm(); sendChunk(n); return; }
      if (next >= total) {
        finished = true; clear();
        try { o.send('save.done', { xferId: meta.xferId, sha: pack.sha, bytes: pack.bytes }); } catch (e) {}
        try { if (o.onDone) o.onDone(); } catch (e) {}
        return;
      }
      arm();
      sendChunk(next);
    }
    return { offer: offer, onNeed: onNeed, abort: function (r) { stop(r || 'aborted'); }, meta: function () { return Object.assign({}, meta); },
      started: function () { return started; }, finished: function () { return finished; } };
  }

  /* ---------------- 接收端（客机） ---------------- */
  /** opts: { meta, send(kind,data), onProgress(done,total), onPayload(json), onDone(), onErr(reason), timeoutMs }
      返回 { start(next), onChunk(d), onDone(d), abort(reason) } */
  function guest(opts) {
    const o = opts || {};
    const meta = Object.assign({}, o.meta || {});
    const total = Number(meta.total) || 0;
    const bytes = Number(meta.bytes) || 0;
    const parts = new Array(total);
    let next = 0, finished = false, timer = null;
    /* 续传：调用方可以把上一次没收完的块放回来（同一 sha），从 next 继续要 */
    if (Array.isArray(o.parts)) for (let i = 0; i < total && i < o.parts.length; i++) parts[i] = o.parts[i] || null;
    while (next < total && parts[next]) next++;
    function clear() { if (timer) { clearTimeout(timer); timer = null; } }
    function arm() { clear(); timer = setTimeout(function () { fail('timeout'); }, Number(o.timeoutMs) || TIMEOUT); }
    function sendNeed() {
      try { o.send('save.need', { xferId: meta.xferId, next: next }); }
      catch (e) { fail((e && e.message) || 'send-fail'); }
    }
    function fail(reason) {
      if (finished) return;
      finished = true; clear();
      try { o.send('save.err', { xferId: meta.xferId, reason: String(reason) }); } catch (e) {}
      try { if (o.onErr) o.onErr(String(reason)); } catch (e) {}
    }
    function finish() {
      if (finished) return;
      finished = true; clear();
      const r = joinJson(parts, total, meta.sha);
      if (!r.ok) {
        try { o.send('save.err', { xferId: meta.xferId, reason: r.reason }); } catch (e) {}
        if (o.onErr) o.onErr(r.reason);
        return;
      }
      try { if (o.onPayload) o.onPayload(r.json); } catch (e) { if (o.onErr) o.onErr('apply-fail'); return; }
      try { if (o.onDone) o.onDone(); } catch (e) {}
    }
    function start(from) {
      if (finished) return;
      const f = Number(from);
      if (isFinite(f) && f >= 0 && f <= total && f > next) next = Math.min(total, f);
      if (next >= total && total > 0) { sendNeed(); finish(); return; }
      sendNeed(); arm();
    }
    function onChunk(d) {
      if (finished || !d || String(d.xferId || '') !== String(meta.xferId)) return;
      const seq = Number(d.seq);
      if (!isFinite(seq) || seq < 0 || seq >= total) { fail('bad-seq'); return; }
      if (!parts[seq]) { parts[seq] = d.data; }
      while (next < total && parts[next]) next++;
      try { if (o.onProgress) o.onProgress(Math.min(bytes, next * CHUNK), bytes); } catch (e) {}
      if (next >= total) { sendNeed(); finish(); return; }
      arm();
      sendNeed();
    }
    return {
      start: start,
      onChunk: onChunk,
      onDone: function () { if (!finished && next >= total) finish(); },
      abort: function (r) { if (!finished) { finished = true; clear(); if (o.onErr) o.onErr(r || 'aborted'); } },
      next: function () { return next; }, parts: function () { return parts.slice(); },
      finished: function () { return finished; }, meta: function () { return Object.assign({}, meta); }
    };
  }

  return { CHUNK: CHUNK, encode: encode, join: join, joinJson: joinJson, hash: hash,
    utf8Bytes: utf8Bytes, utf8String: utf8String, b64enc: b64enc, b64dec: b64dec,
    host: host, guest: guest };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD;
