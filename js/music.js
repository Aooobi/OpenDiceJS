/* ============================================================
   music.js · BGM 调度 + 曲库 + 联机分发（2026-10-14 用户第 4 条）
   ------------------------------------------------------------
   用户口径（原话）：「主菜单（除了联机进游戏后的冒险，所有主菜单打开的面板下时），
     播放一个 OpenDice 的内置 BGM。然后进游戏放的 BGM 在冒险书上传，
     进游戏多人时客机加载下载才能播放。别忘了设置界面加上对应音量设置」

   三层职责：
     ① **调度**（`setScene`）：主菜单域 ⇒ 内置曲；冒险界面 ⇒ 该**书**上传的曲
        （**没上传 ⇒ 静音**，2026-10-14 用户真机末条：别把主菜单那首带进冒险）；
        战斗界面不改曲（冒险那首继续放，不打断；冒险静音时战斗也静音）。
     ② **曲库**：字节只存项目内 bgm/<书id>/（本机服务写）、元信息走 KV（见 store.js 的 musicUpload/musicPutFile/…）。
        上传入口在**冒险书管理**（每本书一个槽）+ 设置页可替换内置曲。
     ③ **联机分发**：房主那份曲目 → 分块发客机（客机**下载到本地才播**，缓存命中 sha 就不重传）。

   ⚠ 本文件必须**可被 Node 单测直接 require**（项目惯例）：
     不碰 document/window 的纯函数（分块/base64/sha/选曲判据）与 DOM 侧分开写，
     DOM 只在真正调用时才取（`typeof document === 'undefined'` 直接跳过）。
   ============================================================ */
var OD = window.OD || {};

OD.music = (function () {
  const BUILTIN_ID = '__builtin';
  const SCN_MAIN = ['main', 'settings', 'savemgr', 'roster', 'books', 'scripts', 'worldbooks', 'database', 'editor', 'multiplayer'];
  const CHUNK_BYTES = 128 * 1024;          // 128KB/块：base64 后 ~175KB，远低于服务器 4MB 单消息上限
  const OK_TYPES = ['audio/mpeg', 'audio/mp3', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/aac', 'audio/webm'];

  function S() { return (OD.store && OD.store.getSettings && OD.store.getSettings()) || {}; }
  function A() { return OD.audio || null; }

  /* ---------------- 纯函数（Node 可测） ---------------- */
  /** 打散成块：`[{seq,total,data(base64)}]`。空输入 ⇒ []。 */
  function sliceChunks(bytes) {
    const u8 = toU8(bytes);
    if (!u8 || !u8.length) return [];
    const total = Math.ceil(u8.length / CHUNK_BYTES);
    const out = [];
    for (let i = 0; i < total; i++) {
      const part = u8.subarray(i * CHUNK_BYTES, Math.min(u8.length, (i + 1) * CHUNK_BYTES));
      out.push({ seq: i, total: total, data: b64enc(part) });
    }
    return out;
  }
  /** 合块：`joinChunks([{seq,data}...])` → Uint8Array（缺块返回 null，绝不产出半份）。 */
  function joinChunks(list) {
    const arr = (list || []).filter(x => x && x.data != null);
    if (!arr.length) return null;
    const total = arr[0].total != null ? arr[0].total : arr.length;
    if (arr.length !== total) return null;
    const sorted = arr.slice().sort((a, b) => (a.seq || 0) - (b.seq || 0));
    const parts = sorted.map(x => b64dec(String(x.data)));
    let len = 0;
    parts.forEach(p => { len += p.length; });
    const out = new Uint8Array(len);
    let off = 0;
    parts.forEach(p => { out.set(p, off); off += p.length; });
    return out;
  }
  function toU8(bytes) {
    if (!bytes) return null;
    if (bytes instanceof Uint8Array) return bytes;
    if (typeof ArrayBuffer !== 'undefined' && bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
    if (bytes.buffer && typeof bytes.byteLength === 'number') return new Uint8Array(bytes.buffer);
    return null;
  }
  /** FNV-1a 32 位（**非加密**）——只用来判"两份曲子是不是同一份"，别当安全哈希。 */
  function hashBytes(bytes) {
    const u8 = toU8(bytes);
    if (!u8) return '';
    let h = 2166136261 >>> 0;
    for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 16777619) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  const B64C = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64enc(u8) {
    let out = '';
    for (let i = 0; i < u8.length; i += 3) {
      const b0 = u8[i], b1 = i + 1 < u8.length ? u8[i + 1] : 0, b2 = i + 2 < u8.length ? u8[i + 2] : 0;
      out += B64C[b0 >> 2] + B64C[((b0 & 3) << 4) | (b1 >> 4)] +
        (i + 1 < u8.length ? B64C[((b1 & 15) << 2) | (b2 >> 6)] : '=') +
        (i + 2 < u8.length ? B64C[b2 & 63] : '=');
    }
    return out;
  }
  function b64dec(str) {
    const s = String(str).replace(/[^A-Za-z0-9+/]/g, '');
    const out = new Uint8Array(Math.floor(s.length * 3 / 4));
    let p = 0, buf = 0, bits = 0;
    for (let i = 0; i < s.length; i++) {
      const v = B64C.indexOf(s[i]);
      if (v < 0) continue;
      buf = (buf << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out[p++] = (buf >> bits) & 0xff; }
    }
    return out.subarray(0, p);
  }
  /** 曲目选择（纯函数，方便单测）：给定场景与书的元信息 ⇒ 放什么。
      'builtin' = 内置曲；'none' = 什么都不放（音量 0）；'src' = 播外面那份（由调用方取 URL）。
      ⚠ 2026-10-14 用户真机末条：「进了冒险界面，冒险书（此时我还没有上传 BGM）应该**默认没有声音**，
      而不是延续主菜单的音乐」⇒ 冒险/战斗**没有本书曲目 = 静音**（原来回落内置曲 ⇒ 主菜单那首一直响，
      玩家分不清「这本书到底有没有 BGM」）。**内置曲只属于主菜单域**，别再往 game/battle 回落。 */
  function planFor(scene, meta) {
    if ((A() && A().musicGain && A().musicGain() <= 0)) return 'none';
    if (SCN_MAIN.indexOf(scene) >= 0) return 'builtin';
    if (scene === 'game' || scene === 'battle') return (meta && meta.hasTrack) ? 'src' : 'none';
    return 'builtin';
  }

  /* ---------------- DOM / 播放侧 ---------------- */
  let curBookId = null;      // 当前冒险书的 id（进冒险时由 setScene 传/或从会话取）
  let curUrl = null;         // 当前曲的 objectURL（换曲时 revoke，别漏内存）
  let lastKey = null;        // 上一次真正播的键（'builtin' 或 'src:<bookId>:<sha>'）
  let sync = null;           // 联机接收中的那首 { bookId, meta, parts: [] }
  let musicGestureHooked = false;   // 2026-10-14：自动播放被拦时只挂**一次**手势补播监听

  function settingsBuiltinOn() { return S().builtinBgm !== false; }
  function sessionBookId() {
    try {
      const s = OD.session && OD.session.get ? OD.session.get() : null;
      if (s && (s.bookId || s.scriptId || s.campaignId)) return s.bookId || s.scriptId;
      if (OD.store && OD.store.getPreference) {
        const p = OD.store.getPreference() || {};
        if (p.lastBookId) return p.lastBookId;
      }
    } catch (e) { /* 无会话 */ }
    return null;
  }
  function trackMeta(bookId) {
    const id = String(bookId || BUILTIN_ID);
    const m = (OD.store && OD.store.musicMeta) ? OD.store.musicMeta(id) : null;
    return m ? Object.assign({ bookId: id, hasTrack: true }, m) : { bookId: id, hasTrack: false };
  }
  function revokeUrl() { if (curUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) { try { URL.revokeObjectURL(curUrl); } catch (e) {} } curUrl = null; }
  function stopAll() { stopPlaylist(); const a = A(); if (a && a.stopMusic) a.stopMusic(); lastKey = null; }
  /** 内置曲的**默认文件**（用户 2026-10-14 指定：仓库自带的跑团小曲）。
      ⚠ 文件名含空格与非 ASCII（日文）⇒ 必须 `encodeURI`（`file://` 下不编码会 404）。
      换曲子只改这一行（或让用户去设置页「上传替换」，那条优先级更高）。 */
  const BUILTIN_TRACK = 'bgm/HJLL - 辺境国の町.mp3';
  function builtinUrl() {
    if (typeof location === 'undefined' || !location.href) return null;
    const base = location.href.replace(/[#?].*$/, '').replace(/\/[^/]*$/, '/');
    return base + encodeURI(BUILTIN_TRACK);
  }
  /** W1-11：按书 id 确定程序化主题（main 固定 menu；同书同主题）。 */
  function themeFor(bookId) {
    const id = String(bookId || '');
    if (!id) return 'menu';
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    return ['wild', 'depths', 'menu'][h % 3];
  }
  /** W1-11：每本书的 3 曲程序化播放列表（同书稳定顺序；主菜单只放 menu）。 */
  function playlistFor(bookId) {
    const all = ['menu', 'wild', 'depths'];
    const first = themeFor(bookId);
    return [first].concat(all.filter(t => t !== first));
  }
  let playlistTimer = null, playlistIdx = 0;
  function stopPlaylist() { if (playlistTimer) { clearInterval(playlistTimer); playlistTimer = null; } playlistIdx = 0; }
  function startPlaylist(bookId) {
    stopPlaylist();
    if (!bookId) return;
    const list = playlistFor(bookId);
    if (list.length < 2) return;
    playlistIdx = 1;
    playlistTimer = setInterval(() => {
      if (lastKey && lastKey.indexOf('builtin:synth:') === 0) {
        const next = list[playlistIdx % list.length];
        playlistIdx++;
        playBuiltin(true, next);
      }
    }, 180000);   // 3 分钟一换（只在合成兜底时；mp3 默认曲不打断）
  }
  /** 内置曲：**文件优先、合成兜底**（文件缺失/解码失败/2.5s 还没加载出来 ⇒ 回落程序合成的主题）。 */
  function playBuiltin(force, theme) {
    const a = A();
    if (!a) return null;
    theme = theme || 'menu';
    if (!force && (lastKey === 'builtin:file' || lastKey === 'builtin:synth:' + theme)) {
      /* 已在放：**顺手确认它真的在播**——浏览器自动播放被拦时元素是 paused 的，
         手势后重试这一支必须把它重新 play 起来（否则"标记说在放、其实没声"）。 */
      const el0 = a.audioEl ? a.audioEl() : null;
      if (el0 && el0.paused && el0.play) { try { el0.play().catch(() => {}); } catch (e) {} }
      return el0;
    }
    stopAll();
    const url = builtinUrl();
    if (url && a.playSrc) {
      lastKey = 'builtin:file';
      const el = a.playSrc(url);
      if (el && el.addEventListener) {
        let fell = false;
        const fallback = () => {
          if (fell) return;
          fell = true;
          try { if (OD.audio && OD.audio.stopMusic) OD.audio.stopMusic(); } catch (e) {}
          lastKey = null;
          if (a.playBuiltinSynth) { a.playBuiltinSynth(theme); lastKey = 'builtin:synth:' + theme; }
        };
        el.addEventListener('error', fallback);
        const t = setTimeout(() => { if (!el.duration && el.readyState < 2) fallback(); }, 2500);
        el.addEventListener('loadeddata', () => clearTimeout(t));
        /* 自动播放被拦 ⇒ 挂**一次性**手势监听补播；手势后还是被拦（极少数内核）⇒ 给一句人话提示。 */
        const onBlocked = () => {
          if (musicGestureHooked) return;
          musicGestureHooked = true;
          const kick = () => {
            try {
              const el2 = a.audioEl ? a.audioEl() : null;
              if (el2 && el2.play) el2.play().then(() => {}).catch(() => {
                if (OD.ui && OD.ui.toast) OD.ui.toast('浏览器拦下了自动播放——点一下页面任意处即可开始 BGM', 'warn');
              });
            } catch (e) { /* 静默 */ }
          };
          ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, kick, { once: true, passive: true }));
        };
        if (a.autoplayBlocked && a.autoplayBlocked() === 'blocked') onBlocked();
        else setTimeout(() => { if (a.autoplayBlocked && a.autoplayBlocked() === 'blocked') onBlocked(); }, 400);
      }
      return;
    }
    if (a.playBuiltinSynth) { a.playBuiltinSynth(theme); lastKey = 'builtin:synth:' + theme; }
  }
  function playTrack(bookId) {
    if (!OD.store || !OD.store.musicGetBlob) return;
    const meta = trackMeta(bookId);
    /* 没曲目 ⇒ **静音**（gr302 口径：冒险里不回落内置曲，别把主菜单那首当成「这本书的 BGM」）。 */
    if (!meta.hasTrack) { stopAll(); return; }
    const key = 'src:' + meta.bookId + ':' + (meta.sha || meta.updatedAt || '');
    if (lastKey === key) return;            // 同一首在放 ⇒ 不打断
    const a = A();
    /* 2026-10-17（拍板 C / M2）：落盘的曲子**直接用文件 URL**（file:// 直开走项目内相对路径），
       不再整首读进内存做 objectURL；文件被手工删掉/换机器丢了 ⇒ 会话内存那份，再没有才静音。 */
    if (meta.backend === 'file' && OD.store.musicFileUrl && a && a.playSrc) {
      const url = OD.store.musicFileUrl(meta.bookId, meta);
      if (url) {
        const el = a.playSrc(url);
        lastKey = key;
        if (el && el.addEventListener) {
          let fell = false;
          el.addEventListener('error', () => {
            if (fell) return; fell = true;
            lastKey = null;
            playBlob(meta, key);
          }, { once: true });
        }
        return;
      }
    }
    playBlob(meta, key);
  }
  /** objectURL 兜底（会话内存里的字节；也在落盘文件读不到时用）。 */
  function playBlob(meta, key) {
    OD.store.musicGetBlob(meta.bookId).then(bytes => {
      if (!bytes) { stopAll(); return; }
      const BlobC = (typeof Blob !== 'undefined') ? Blob : null;
      if (!BlobC || typeof URL === 'undefined' || !URL.createObjectURL) { stopAll(); return; }
      const blob = (bytes instanceof BlobC) ? bytes : new BlobC([bytes], { type: meta.type || 'audio/mpeg' });
      revokeUrl();
      curUrl = URL.createObjectURL(blob);
      const a = A();
      if (a && a.playSrc) { a.playSrc(curUrl); lastKey = key; }
    }).catch(() => { stopAll(); });
  }
  /** 切场景（唯一入口：app.js 的 router.show 末尾调它）。 */
  function setScene(scene) {
    if (typeof document === 'undefined') return 'none';
    const s = String(scene || 'main');
    if (s === 'game') curBookId = sessionBookId();
    const meta = (s === 'game' || s === 'battle') ? trackMeta(curBookId) : null;
    const plan = planFor(s, meta);
    if (plan === 'none') { stopAll(); return plan; }
    if (plan === 'builtin') {
      if (!settingsBuiltinOn()) { stopAll(); return 'none'; }
      playBuiltin(false, s === 'main' ? 'menu' : themeFor(curBookId));
      if (s !== 'main') startPlaylist(curBookId);
      return 'builtin';
    }
    playTrack(curBookId); return 'src';
  }

  /* ---------------- 上传（面板用） ---------------- */
  /** 上传一首曲（bookId 省略 = 内置曲槽）。返回 Promise<{ok, reason?}>。 */
  function upload(bookId, file) {
    const id = String(bookId || BUILTIN_ID);
    if (!file) return Promise.resolve({ ok: false, reason: 'no-file' });
    const type = String(file.type || '');
    const name = String(file.name || '');
    if (!(OK_TYPES.indexOf(type) >= 0 || /\.(mp3|ogg|wav|m4a|aac|webm)$/i.test(name))) {
      return Promise.resolve({ ok: false, reason: 'bad-type' });
    }
    return readFileBytes(file).then(bytes => {
      const sha = hashBytes(bytes);
      const meta = { name: name || 'bgm', type: type || 'audio/mpeg', sha: sha };
      /* 2026-10-17 用户拍板 C / M2：上传走 store.musicUpload —— 本机服务在就落盘（bgm/<书id>/），
         不在/写失败就**明确失败**（reason='server-off'，面板要如实说，不再塞浏览器）。 */
      const put = (OD.store.musicUpload ? OD.store.musicUpload : OD.store.musicPut);
      return put(id, bytes, meta).then(r => Object.assign({ bookId: id, bytes: bytes.length }, r));
    });
  }
  function readFileBytes(file) {
    if (file.arrayBuffer) return file.arrayBuffer().then(ab => new Uint8Array(ab));
    return new Promise(resolve => {
      try {
        const fr = new FileReader();
        fr.onload = () => resolve(new Uint8Array(fr.result));
        fr.onerror = () => resolve(new Uint8Array(0));
        fr.readAsArrayBuffer(file);
      } catch (e) { resolve(new Uint8Array(0)); }
    });
  }
  function remove(bookId) {
    const id = String(bookId || BUILTIN_ID);
    if (!OD.store || !OD.store.musicDel) return Promise.resolve({ ok: false });
    return OD.store.musicDel(id).then(r => { if (lastKey && lastKey.indexOf('src:' + id) === 0) stopAll(); return r; });
  }

  /* ---------------- 联机分发（用户：「客机加载下载才能播放」） ---------------- */
  /** 房主：把当前书的曲目**提议**给房间（客机缺就回 need）。 */
  function announce(bookId) {
    const id = String(bookId || curBookId || BUILTIN_ID);
    if (!OD.net || !OD.net.connected || !OD.net.isHost || !OD.net.isHost()) return false;
    if (!OD.store || !OD.store.musicMeta) return false;
    const meta = OD.store.musicMeta(id);
    if (!meta || meta.bookId === BUILTIN_ID) return false;   // 内置曲不用发（各端自带）
    OD.net.broadcastToRoom('music.offer', { bookId: id, name: meta.name || '', size: meta.size || 0,
      type: meta.type || '', sha: meta.sha || '' });
    return true;
  }
  /** 处理一条 music.* 应用消息（由 game.js 的 onApp 转发进来）。返回一句人话或 null。 */
  function handleOp(kind, d, from) {
    const data = d || {};
    if (kind === 'music.offer') {
      const bookId = data.bookId, sha = data.sha || '';
      if (!bookId) return null;
      if (OD.store && OD.store.musicHasSha && OD.store.musicHasSha(bookId, sha)) return null;   // 缓存命中
      if (OD.net && OD.net.sendToHost) OD.net.sendToHost('music.need', { bookId: bookId, sha: sha });
      const tx = OD.transfer ? OD.transfer.start({ kind: 'bgm', direction: 'recv', name: data.name || bookId,
        total: Number(data.size) || 0, peer: '房主', toast: false }) : null;
      sync = { bookId: bookId, meta: data, parts: [], tx: tx };
      return OD.transfer ? null : '🎵 正在接收房主的 BGM…';
    }
    if (kind === 'music.need' && OD.net && OD.net.isHost && OD.net.isHost()) {
      sendTrack(data.bookId, data.sha);
      return null;
    }
    if (kind === 'music.chunk') {
      if (!sync || sync.bookId !== data.bookId) sync = { bookId: data.bookId, meta: data, parts: [] };
      sync.parts.push({ seq: data.seq, total: data.total, data: data.data });
      const tx = sync.tx;
      if (tx && OD.transfer) {
        OD.transfer.progress(tx, Math.min(tx.total || 0, sync.parts.length * CHUNK_BYTES));
        if (OD.net && OD.net.isHost && !OD.net.isHost() && OD.net.sendToHost && data.total &&
            Math.floor(sync.parts.length / Math.max(1, data.total) * 100) >= (tx._rep || 0) + 25) {
          tx._rep = Math.floor(sync.parts.length / Math.max(1, data.total) * 100);
          try { OD.net.sendToHost('xfer.progress', { txId: tx.id, name: tx.name, done: tx.done, total: tx.total }); } catch (e) {}
        }
      }
      if (data.total && sync.parts.length >= data.total) {
        const u8 = joinChunks(sync.parts);
        const bk = sync.bookId, meta = sync.meta || {};
        sync = null;
        if (!u8) {
          if (tx && OD.transfer) OD.transfer.fail(tx, '接收不完整（缺块）');
          if (OD.ui && OD.ui.toast) OD.ui.toast('BGM 接收不完整，本次静音', 'warn');
          return null;
        }
        if (tx && OD.transfer) OD.transfer.progress(tx, tx.total || u8.length, 'writing');
        return OD.store.musicUpload(bk, u8, { name: meta.name || 'bgm', type: meta.type || 'audio/mpeg', sha: meta.sha || '' })
          .then(r => {
            if (!r || r.ok === false) {
              const why = (r && r.reason) === 'server-off'
                ? '客户端本机服务未运行（BGM 必须存进项目内 bgm/）'
                : ((r && r.reason) || '写入失败');
              throw new Error(why);
            }
            const target = r.backend === 'file' ? ('bgm/' + bk + '/' + (r.file || 'track.mp3')) : '会话内存（不会保存）';
            if (tx && OD.transfer) { tx.target = target; OD.transfer.done(tx); }
            if (curBookId === bk || !curBookId) { curBookId = bk; lastKey = null; setScene('game'); }
            if (!tx && OD.ui && OD.ui.toast) OD.ui.toast('🎵 房主的 BGM 已就绪', 'ok');
          }).catch(e => {
            if (tx && OD.transfer) OD.transfer.fail(tx, (e && e.message) || '写入失败');
            else if (OD.ui && OD.ui.toast) OD.ui.toast('BGM 保存失败：' + ((e && e.message) || 'error'), 'warn');
          });
      }
      return null;
    }
    return null;
  }
  /** 房主：把某本书的曲目分块发给房间。 */
  function sendTrack(bookId, sha) {
    if (!OD.store || !OD.store.musicGetBlob || !OD.net) return;
    if (sha && OD.store.musicMeta(bookId) && OD.store.musicMeta(bookId).sha !== sha) return;   // 版本对不上：不发（下次 offer 再说）
    const get = OD.store.musicGetBytes || OD.store.musicGetBlob;   // 落盘曲目走服务取字节（拍板 C）
    get(bookId).then(bytes => {
      if (!bytes) {
        if (OD.clientLog) OD.clientLog.event('transfer', 'BGM 发送失败：本机读不到曲目字节（bgm/' + bookId + '/ 可能被手工删了，或本机服务未运行）', null, 'warn');
        return;
      }
      const meta = OD.store.musicMeta(bookId) || {};
      const chunks = sliceChunks(bytes);
      const tx = OD.transfer ? OD.transfer.start({ kind: 'bgm', direction: 'send', name: meta.name || bookId,
        total: bytes.length, peer: '房间', toast: false }) : null;
      let i = 0;
      const step = () => {
        try {
          if (i >= chunks.length) {
            if (tx && OD.transfer) OD.transfer.done(tx);
            return;
          }
          const c = chunks[i++];
          OD.net.broadcastToRoom('music.chunk', { bookId: bookId, seq: c.seq, total: c.total,
            data: c.data, name: meta.name || '', type: meta.type || '', sha: meta.sha || '' });
          if (tx && OD.transfer) OD.transfer.progress(tx, Math.min(bytes.length, i * CHUNK_BYTES));
          if (i < chunks.length) setTimeout(step, 0); else if (tx && OD.transfer) OD.transfer.done(tx);
        } catch (e) {
          if (tx && OD.transfer) OD.transfer.fail(tx, (e && e.message) || '发送失败');
        }
      };
      step();
    }).catch(e => {
      if (OD.clientLog) OD.clientLog.event('transfer', 'BGM 发送失败：' + ((e && e.message) || e), null, 'error');
    });
  }

  return {
    setScene, announce, handleOp, upload, remove, trackMeta, sessionBookId,
    /* 测试缝 / 自检 */
    sliceChunks, joinChunks, hashBytes, b64enc, b64dec, planFor, readFileBytes,
    chunkBytes: function () { return CHUNK_BYTES; },
    playlistFor,   // W1-11 自检缝
    okTypes: function () { return OK_TYPES.slice(); },
    builtinId: function () { return BUILTIN_ID; },
    diag: function () {
      const a = A();
      const el = (a && a.audioEl) ? a.audioEl() : null;
      return { scene: (OD.router && OD.router.current) || null, bookId: curBookId, lastKey: lastKey,
        playing: a && a.musicState ? a.musicState() : null, gain: a && a.musicGain ? a.musicGain() : null,
        builtinTrack: BUILTIN_TRACK, builtinUrl: builtinUrl(),
        elSrc: el ? String(el.__src || el.src || '') : null,
        elReady: el ? (el.readyState || 0) : null, elDuration: el ? (el.duration || 0) : null,
        elPaused: el ? !!el.paused : null, autoplay: (a && a.autoplayBlocked) ? a.autoplayBlocked() : null,
        builtinOn: settingsBuiltinOn(), syncing: !!sync,
        backend: (OD.store && OD.store.musicBackendName) ? OD.store.musicBackendName() : 'unknown',
        metas: (OD.store && OD.store.musicList) ? OD.store.musicList() : [] };
    },
    _reset: function () { stopAll(); revokeUrl(); curBookId = null; sync = null; }
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD;
