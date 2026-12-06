/* ==== art-net.js · 联机 AI 设置同步 + 图片分发 · 2026-11-21 ====
   房主是唯一绘图者；客机只接收设置/图片，不生图、不改设置、不启停服务。
   协议走 room app 消息（服务端只转发）；384KB 分块 + base64 + need 背压 + sha 校验。 */
'use strict';
var OD = window.OD || {};
OD.artNet = (function () {
  const CHUNK = 384 * 1024;
  const TIMEOUT = 60000;
  let inited = false;
  const hostXfers = new Map();
  const guestXfers = new Map();
  let hostQueue = Promise.resolve();

  function netReady() { return !!(OD.net && OD.net.onApp && OD.net.broadcastToRoom && OD.net.sendToHost); }
  function isHost() { try { return !!(OD.net && OD.net.me && OD.net.isHost && OD.net.isHost()); } catch (e) { return false; } }
  function isGuest() { try { return !!(OD.net && OD.net.me && OD.net.isHost && !OD.net.isHost()); } catch (e) { return false; } }
  function campaign() { try { return String((OD.session && OD.session.get && (OD.session.get() || {}).campaignId) || 'default'); } catch (e) { return 'default'; } }
  function hash(u8) {
    if (OD.saveXfer && OD.saveXfer.hash) return OD.saveXfer.hash(u8);
    let h = 0x811c9dc5;
    for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function b64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return (typeof btoa !== 'undefined') ? btoa(s) : Buffer.from(u8).toString('base64');
  }
  function unb64(str) {
    if (typeof atob === 'undefined') return new Uint8Array(Buffer.from(String(str || ''), 'base64'));
    const s = atob(String(str || ''));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function settingsPayload() {
    try {
      const s = (OD.artSettings && OD.artSettings.hostPayload) ? OD.artSettings.hostPayload() : {};
      return { settings: s, rev: Date.now() };
    } catch (e) { return { settings: {}, rev: Date.now() }; }
  }
  function publishSettings() {
    if (!inited || !netReady() || !isHost()) return false;
    try { OD.net.broadcastToRoom('art.settings', settingsPayload()); return true; } catch (e) { return false; }
  }
  function publishStatus(info) {
    if (!netReady() || !isHost()) return false;
    try { OD.net.broadcastToRoom('art.status', Object.assign({ at: Date.now() }, info || {})); return true; } catch (e) { return false; }
  }
  function publishManifest() {
    if (!netReady() || !isHost()) return false;
    const items = (OD.artGallery && OD.artGallery.manifestOf) ? OD.artGallery.manifestOf(campaign()).slice(-100) : [];
    try { OD.net.broadcastToRoom('art.manifest', { campaign: campaign(), items: items }); return true; } catch (e) { return false; }
  }
  function publish(meta, bytes) {
    if (!netReady() || !isHost() || !meta || !meta.id || !bytes || !bytes.length) return false;
    const u8 = (bytes instanceof Uint8Array) ? bytes : new Uint8Array(bytes);
    if (u8.length > 25 * 1024 * 1024) { return false; }
    const chunks = [];
    for (let i = 0; i < u8.length; i += CHUNK) chunks.push(b64(u8.subarray(i, Math.min(u8.length, i + CHUNK))));
    const xferId = 'artx-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
    const m = {
      xferId: xferId, artId: meta.id, id: meta.id, campaign: meta.campaign || campaign(),
      meta: Object.assign({}, meta), bytes: u8.length, total: chunks.length, sha: hash(u8), mime: 'image/png',
      delivery: (OD.artSettings && OD.artSettings.get().delivery) || 'background',
      opacity: (OD.artSettings && OD.artSettings.get().bgOpacity) || 0.45,
      event: meta.trigger === 'battle' ? 'battle' : (meta.trigger || 'merge')
    };
    hostXfers.set(xferId, { m: m, chunks: chunks, sent: 0, done: false });
    try { OD.net.broadcastToRoom('art.offer', m); } catch (e) { hostXfers.delete(xferId); return false; }
    setTimeout(() => { try { hostXfers.delete(xferId); } catch (e) {} }, 120000);
    return true;
  }
  function sendChunk(x, i) {
    const h = hostXfers.get(x); if (!h) return;
    try { OD.net.broadcastToRoom('art.chunk', { xferId: x, seq: i, total: h.m.total, data: h.chunks[i] }); }
    catch (e) { try { OD.net.broadcastToRoom('art.err', { xferId: x, reason: 'send' }); } catch (e2) {} }
  }
  function onHostNeed(d) {
    if (!isHost() || !d || !d.xferId) return;
    const h = hostXfers.get(String(d.xferId)); if (!h) return;
    const n = Number(d.next);
    if (!isFinite(n) || n < 0 || n > h.m.total) return;
    if (n < h.sent) { sendChunk(String(d.xferId), Math.max(0, Math.floor(n))); return; }
    while (h.sent < h.m.total && h.sent <= n) {
      sendChunk(String(d.xferId), h.sent); h.sent++;
    }
    if (h.sent >= h.m.total && !h.done) {
      h.done = true;
      try { OD.net.broadcastToRoom('art.done', { xferId: String(d.xferId), artId: h.m.artId, sha: h.m.sha, bytes: h.m.bytes }); } catch (e) {}
    }
  }
  function guestNeed(x) {
    const g = guestXfers.get(x); if (!g) return;
    let next = 0; while (next < g.total && g.parts[next]) next++;
    try { OD.net.sendToHost('art.need', { xferId: x, next: next }); } catch (e) {}
    if (next >= g.total) guestFinish(x);
  }
  function onGuestOffer(d) {
    if (!isGuest() || !d || !d.xferId) return;
    const x = String(d.xferId);
    if (guestXfers.has(x)) return;
    guestXfers.set(x, { meta: d, parts: new Array(Number(d.total) || 0), total: Number(d.total) || 0, timer: setTimeout(() => { guestXfers.delete(x); }, TIMEOUT) });
    guestNeed(x);
  }
  function onGuestChunk(d) {
    if (!isGuest() || !d || !d.xferId) return;
    const x = String(d.xferId), g = guestXfers.get(x); if (!g) return;
    const seq = Number(d.seq);
    if (!isFinite(seq) || seq < 0 || seq >= g.total) return;
    if (!g.parts[seq]) g.parts[seq] = d.data;
    guestNeed(x);
  }
  function guestFinish(x) {
    const g = guestXfers.get(x); if (!g) return;
    let next = 0; while (next < g.total && g.parts[next]) next++;
    if (next < g.total) { guestNeed(x); return; }
    const len = g.parts.reduce((a, p) => a + unb64(p).length, 0);
    const all = new Uint8Array(len); let off = 0;
    g.parts.forEach(p => { const u = unb64(p); all.set(u, off); off += u.length; });
    const sha = hash(all);
    if (g.meta.sha && sha !== g.meta.sha) { try { OD.net.sendToHost('art.err', { xferId: x, reason: 'sha' }); } catch (e) {} clearTimeout(g.timer); guestXfers.delete(x); return; }
    receiveRemote(Object.assign({}, g.meta.meta || {}, { id: g.meta.artId, campaign: g.meta.campaign, trigger: g.meta.event }), all, g.meta);
    clearTimeout(g.timer); guestXfers.delete(x);
  }
  function receiveRemote(meta, bytes, wire) {
    const blobUrl = (typeof Blob !== 'undefined' && typeof URL !== 'undefined') ? URL.createObjectURL(new Blob([bytes], { type: (wire && wire.mime) || 'image/png' })) : '';
    const out = Object.assign({}, meta, { bytes: bytes.length, url: blobUrl, delivery: (wire && wire.delivery) || 'background', opacity: (wire && wire.opacity) || 0.45 });
    if (OD.artGallery) { try { OD.artGallery.cachePut(out, blobUrl); } catch (e) {} }
    /* 客机有本机服务时落本地 /api/art；失败则保留缓存。 */
    if (OD.localApi && OD.localApi.isRunning && OD.localApi.isRunning()) {
      OD.localApi.request('/api/art?campaign=' + encodeURIComponent(out.campaign || campaign()) + '&id=' + encodeURIComponent(out.id) + '&prompt=' + encodeURIComponent(out.prompt || ''), {
        method: 'POST', headers: { 'Content-Type': out.mime || 'image/png' }, body: bytes
      }).then(r => r.json()).then(j => { if (j && j.ok) { out.id = j.id; if (OD.artGallery) OD.artGallery.cachePut(out, blobUrl); } }).catch(() => {});
    }
    if (OD.artSurface && OD.artSurface.deliver) {
      try { OD.artSurface.deliver(out, { event: (wire && wire.event) || 'merge', delivery: out.delivery, opacity: out.opacity }); } catch (e) {}
    }
    return out;
  }
  function onManifest(d) {
    if (!isGuest() || !d || !Array.isArray(d.items)) return;
    const have = new Set((OD.artGallery && OD.artGallery.manifestOf) ? OD.artGallery.manifestOf(d.campaign).map(x => String(x.id)) : []);
    d.items.slice(0, 100).forEach(it => {
      if (!it || !it.id || have.has(String(it.id))) return;
      try { OD.net.sendToHost('art.want', { campaign: d.campaign, artId: it.id }); } catch (e) {}
    });
  }
  function onWant(d) {
    if (!isHost() || !d || !d.artId) return;
    const id = String(d.artId), camp = String(d.campaign || campaign());
    if (!OD.localApi || !OD.localApi.request) return;
    OD.localApi.request('/api/art/' + encodeURIComponent(id) + '?campaign=' + encodeURIComponent(camp))
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
      .then(ab => {
        const meta = ((OD.artGallery && OD.artGallery.manifestOf) ? OD.artGallery.manifestOf(camp).find(x => String(x.id) === id) : null) || { id: id, campaign: camp, prompt: '' };
        publish(meta, new Uint8Array(ab));
      }).catch(() => { try { OD.net.broadcastToRoom('art.err', { xferId: 'want-' + id, artId: id, reason: 'not-found' }); } catch (e) {} });
  }
  function init() {
    if (inited || !netReady()) return false;
    inited = true;
    OD.net.onApp('art.settings', d => {
      if (isGuest() && OD.artSettings && OD.artSettings.setHost) OD.artSettings.setHost(d && d.settings);
      if (OD.panelSettings && OD.panelSettings.refreshArt) { try { OD.panelSettings.refreshArt(); } catch (e) {} }
    });
    OD.net.onApp('art.settings.req', () => { if (isHost()) { publishSettings(); publishManifest(); } });
    OD.net.onApp('art.manifest', onManifest);
    OD.net.onApp('art.want', onWant);
    OD.net.onApp('art.offer', onGuestOffer);
    OD.net.onApp('art.need', onHostNeed);
    OD.net.onApp('art.chunk', onGuestChunk);
    OD.net.onApp('art.done', d => { if (isGuest() && d && d.xferId) guestFinish(String(d.xferId)); });
    OD.net.onApp('art.status', d => { if (OD.panelSettings && OD.panelSettings.onArtStatus) { try { OD.panelSettings.onArtStatus(d); } catch (e) {} } });
    let joinReq = false;
    OD.net.onApp('game.start', () => { if (isGuest()) { joinReq = true; try { OD.net.sendToHost('art.settings.req', {}); } catch (e) {} } });
    OD.net.onApp('snapshot', () => { if (isGuest() && !joinReq) { joinReq = true; try { OD.net.sendToHost('art.settings.req', {}); } catch (e) {} } });
    return true;
  }
  return { init: init, publish: publish, publishSettings: publishSettings, publishManifest: publishManifest, publishStatus: publishStatus,
    isHost: isHost, isGuest: isGuest, campaign: campaign, CHUNK: CHUNK, receiveRemote: receiveRemote };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artNet;
