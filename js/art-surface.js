/* ==== art-surface.js · 生成图的展示面（聊天背景/DM/战斗） · 2026-11-21 ====
   只负责“把图放到哪儿”，不生成、不存盘。
   聊天背景用 #artChatBg 独立图层，不覆盖玩家的 game-bg-img。 */
'use strict';
var OD = window.OD || {};
OD.artSurface = (function () {
  let lastChat = null;
  function urlOf(meta) {
    meta = meta || {};
    if (meta.url && /^(blob:|https?:|data:image\/)/i.test(String(meta.url))) return String(meta.url);
    if (meta.blobUrl && /^blob:/i.test(String(meta.blobUrl))) return String(meta.blobUrl);
    try {
      if (meta.id && OD.artGallery && OD.artGallery.cache) {
        const c = OD.artGallery.cache.get(String(meta.id));
        if (c && c.url) return String(c.url);
      }
    } catch (e) {}
    if (meta.id && OD.localApi && OD.localApi.isRunning && OD.localApi.isRunning()) {
      const p = '/api/art/' + encodeURIComponent(meta.id) + '?campaign=' + encodeURIComponent(meta.campaign || 'default');
      return (OD.localApi.mediaUrl || OD.localApi.url)(p);
    }
    return '';
  }
  function applyChat(meta, opacity) {
    const el = typeof document !== 'undefined' ? document.getElementById('artChatBg') : null;
    const url = urlOf(meta);
    if (!el) return false;
    if (!url) { clearChat(); return false; }
    el.style.backgroundImage = 'url("' + url.replace(/"/g, '%22') + '")';
    el.style.opacity = String(Math.max(0.1, Math.min(0.9, Number(opacity) || 0.45)));
    el.classList.add('on');
    lastChat = { meta: meta, url: url };
    return true;
  }
  function clearChat() {
    const el = typeof document !== 'undefined' ? document.getElementById('artChatBg') : null;
    if (el) { el.style.backgroundImage = 'none'; el.classList.remove('on'); }
    lastChat = null;
  }
  function applyBattle(meta, opacity) {
    const url = urlOf(meta);
    if (!url || !OD.battle || !OD.battle.applyBattleBg) return false;
    try { OD.battle.applyBattleBg({ bg: url, opacity: Math.max(0.1, Math.min(0.9, Number(opacity) || 0.45)) }); return true; }
    catch (e) { return false; }
  }
  function appendDm(meta, text) {
    if (!OD.panelGame || !OD.panelGame.appendArtMessage) return false;
    try { OD.panelGame.appendArtMessage(meta, text || ''); return true; } catch (e) { return false; }
  }
  /** opts: { event:'battle'|'move'|'merge'|'story', delivery:'background'|'dm', opacity } */
  /** 读档/进入冒险：按当前 delivery 恢复最新一张背景图（DM 模式不自动铺背景）。 */
  function restore(s) {
    let c = {};
    try { c = (OD.artSettings && OD.artSettings.get ? OD.artSettings.get() : {}) || {}; } catch (e) {}
    const list = (s && Array.isArray(s.art)) ? s.art.slice() : [];
    if (!list.length || c.delivery === 'dm') { if (lastChat) clearChat(); return false; }
    list.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    return applyChat(list[list.length - 1], c.bgOpacity);
  }
  function deliver(meta, opts) {
    opts = opts || {};
    if (opts.event === 'battle') return applyBattle(meta, opts.opacity);
    /* 2026-11-21 用户：选“作为 DM 消息接续发送”时，聊天背景必须回到主题默认，
       不能让上一张 AI 背景留在聊天区。 */
    if (opts.delivery === 'dm') { if (lastChat) clearChat(); return appendDm(meta, opts.text); }
    return applyChat(meta, opts.opacity);
  }
  return { urlOf: urlOf, applyChat: applyChat, clearChat: clearChat, applyBattle: applyBattle, appendDm: appendDm, deliver: deliver, restore: restore,
    lastChat: () => lastChat };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artSurface;
