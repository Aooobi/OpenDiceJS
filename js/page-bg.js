/* ==== page-bg.js · 主菜单/冒险背景槽（W1-13） · 2026-11-15 ====
   偏好存 store preference（mainBg/gameBg，同 battleBg 的 data URL）；只写 CSS 变量。
   图片由设置页上传（≤400KB），不上传服务器；无图时完全回退原主题。 */
'use strict';
var OD = window.OD || {};
OD.pageBg = (function () {
  function cssUrl(url) {
    if (!url) return 'none';
    return 'url("' + String(url).replace(/"/g, '%22') + '")';
  }
  function apply() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    let p = {};
    try { p = OD.store && OD.store.getPreference ? (OD.store.getPreference() || {}) : {}; } catch (e) {}
    const root = document.documentElement;
    root.style.setProperty('--main-bg-img', cssUrl(p.mainBg));
    root.style.setProperty('--game-bg-img', cssUrl(p.gameBg));
    /* W10-09：没设手动主菜单背景时，画廊封面可作主菜单背景（有本机服务才取图）。 */
    applyArtCover(p);
  }
  let coverUrl = '';
  function applyArtCover(p) {
    if (typeof document === 'undefined' || !document.documentElement) return;
    const c = p && p.artCover;
    if (!c || !c.id) return;
    if (!OD.localApi || !OD.localApi.request || typeof URL === 'undefined') return;
    OD.localApi.request('/api/art/' + encodeURIComponent(c.id) + '?campaign=' + encodeURIComponent(c.campaign || 'default'))
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then(b => {
        if (coverUrl) { try { URL.revokeObjectURL(coverUrl); } catch (e) {} }
        coverUrl = URL.createObjectURL(b);
        /* 手动背景优先：只补没设的那一页。 */
        if (!p.mainBg) document.documentElement.style.setProperty('--main-bg-img', cssUrl(coverUrl));
        if (!p.gameBg) document.documentElement.style.setProperty('--game-bg-img', cssUrl(coverUrl));
      }).catch(() => {});
  }
  function set(kind, url) {
    const p = (OD.store && OD.store.getPreference ? OD.store.getPreference() : null) || {};
    p[kind] = url || '';
    if (OD.store && OD.store.setPreference) OD.store.setPreference(p);
    apply();
  }
  return { apply: apply, set: set };
})();
