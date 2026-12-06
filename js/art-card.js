/* ==== art-card.js · 聊天插图卡 + 灯箱（W10-06） · 2026-11-15 ====
   art = { url, prompt?, id?, campaign?, width?, height? }
   只渲染已存在的图；没有生成层。灯箱/重新生成按钮走 OD.artRegen（未接则 toast）。 */
'use strict';
var OD = window.OD || {};
OD.artCard = (function () {
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function escAttr(s) { return esc(s).replace(/"/g, '&quot;'); }
  function safeUrl(u) {
    const s = String(u || '');
    if (/^(data:image\/(png|jpeg|webp|gif);base64,|blob:|https?:\/\/|file:\/\/|assets\/|data\/)/i.test(s)) return s;
    return '';
  }
  function html(art) {
    art = art || {};
    const url = safeUrl(art.url);
    if (!url) return '';
    const w = Math.max(0, Math.min(2048, Number(art.width) || 0));
    const h = Math.max(0, Math.min(2048, Number(art.height) || 0));
    const label = art.label || 'AI 插图';
    return '<figure class="art-card" data-art-card data-art-prompt="' + escAttr(art.prompt || '') + '">' +
      '<img src="' + esc(url) + '" alt="' + escAttr(art.alt || label) + '" loading="lazy"' + (w && h ? ' width="' + w + '" height="' + h + '"' : '') + '>' +
      '<figcaption><span class="art-label">' + esc(label) + '</span>' +
      '<span class="art-btns"><button type="button" class="pvbtn" data-art-zoom>🔍 放大</button></span></figcaption></figure>';
  }
  function openLightbox(art) {
    art = art || {};
    const url = safeUrl(art.url);
    if (!url || !OD.ui || !OD.ui.openOverlay) return null;
    const body = OD.ui.openOverlay('', { title: '插图预览', cls: 'popup art-lightbox' });
    body.innerHTML = '<img src="' + esc(url) + '" alt="' + escAttr(art.alt || 'AI 插图') + '">';
    return body;
  }
  function regenerate(art) {
    if (typeof OD.artRegen === 'function') { try { return OD.artRegen(art); } catch (e) {} }
    if (OD.ui && OD.ui.toast) OD.ui.toast('生成层尚未接入（W10-06 目前只做卡片/灯箱）', 'warn');
    return null;
  }
  function bind(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('[data-art-card]').forEach(card => {
      const img = card.querySelector('img');
      const art = { url: img ? img.getAttribute('src') : '', prompt: card.getAttribute('data-art-prompt') || (card.querySelector('.art-prompt') || {}).textContent || '' };
      const z = card.querySelector('[data-art-zoom]');
      if (z) z.onclick = () => openLightbox(art);
    });
  }
  return { safeUrl: safeUrl, html: html, openLightbox: openLightbox, regenerate: regenerate, bind: bind };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artCard;
