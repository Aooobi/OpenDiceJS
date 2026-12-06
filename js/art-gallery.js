/* ==== art-gallery.js · AI 图画廊（W10-09 / AI v2） · 2026-11-21 ====
   按冒险 campaign 隔离；清单读 campaign.art + /api/art + 客机缓存；
   只读浏览/封面/删除，不再在这里手动生成。 */
'use strict';
var OD = window.OD || {};
OD.artGallery = (function () {
  const cache = new Map();
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function itemsOf(j) { return (j && Array.isArray(j.items)) ? j.items : []; }
  function filter(list, camp, npcId) {
    const c = String(camp || ''), n = String(npcId || '');
    return (list || []).filter(x => x && (!c || String(x.campaign || '') === c) && (!n || String(x.npcId || '') === n));
  }
  function coverOf() {
    try { const p = OD.store && OD.store.getPreference ? OD.store.getPreference() : {}; return (p && p.artCover) || null; } catch (e) { return null; }
  }
  function setCover(camp, id) {
    try { const p = (OD.store.getPreference ? OD.store.getPreference() : {}) || {}; p.artCover = { campaign: String(camp || 'default'), id: String(id || '') }; OD.store.setPreference(p); return true; } catch (e) { return false; }
  }
  function clearCover() {
    try { const p = (OD.store.getPreference ? OD.store.getPreference() : {}) || {}; delete p.artCover; OD.store.setPreference(p); return true; } catch (e) { return false; }
  }
  function currentCampaign() {
    try { const s = OD.session && OD.session.get ? OD.session.get() : null; return (s && s.campaignId) || 'default'; } catch (e) { return 'default'; }
  }
  function manifestOf(camp) {
    try {
      const c = OD.store && OD.store.findCampaign ? OD.store.findCampaign(camp) : null;
      if (c && Array.isArray(c.art)) return c.art.slice();
      const s = OD.session && OD.session.get ? OD.session.get() : null;
      if (s && String(s.campaignId || '') === String(camp || '') && Array.isArray(s.art)) return s.art.slice();
      return [];
    } catch (e) { return []; }
  }
  function remember(meta) {
    if (!meta || !meta.id) return null;
    const camp = String(meta.campaign || currentCampaign());
    const item = Object.assign({}, meta, { campaign: camp });
    try { if (OD.store && OD.store.appendCampaignArt) OD.store.appendCampaignArt(camp, item); } catch (e) {}
    try {
      const s = OD.session && OD.session.get ? OD.session.get() : null;
      if (s && String(s.campaignId || '') === camp) {
        s.art = Array.isArray(s.art) ? s.art : [];
        if (!s.art.some(x => x && x.id === item.id)) s.art.push(item);
      }
    } catch (e) {}
    return item;
  }
  function cachePut(meta, url) {
    if (!meta || !meta.id) return null;
    cache.set(String(meta.id), { meta: Object.assign({}, meta), url: String(url || '') });
    return meta;
  }
  function urlOf(meta) {
    meta = meta || {};
    if (meta.url) return String(meta.url);
    if (cache.has(String(meta.id))) return cache.get(String(meta.id)).url;
    if (OD.artSurface && OD.artSurface.urlOf) return OD.artSurface.urlOf(meta);
    return '';
  }
  function triggerCn(t) { return ({ merge: '合并', everyMerge: '每次合并', story: '剧情', move: '移动', battle: '战斗' })[t] || '自动'; }
  function api(path, opts) {
    if (!OD.localApi || !OD.localApi.request) return Promise.reject(new Error('no-service'));
    return OD.localApi.request(path, opts);
  }
  function open() {
    if (!OD.ui || !OD.ui.openOverlay) return null;
    const camp = currentCampaign();
    const body = OD.ui.openOverlay('', { title: 'AI 画廊', cls: 'popup art-gallery' });
    let npcs = [];
    try { npcs = ((OD.session && OD.session.get ? OD.session.get() : null) || {}).npcs || []; } catch (e) {}
    body.innerHTML = '<div class="ag-bar"><span class="ag-camp">本局：' + esc(camp) + '</span>' +
      '<select id="agNpc" class="bk-sel"><option value="">全部角色</option>' + npcs.filter(n => n && n.name)
        .map(n => '<option value="' + esc(n.id) + '">' + esc(n.name) + '</option>').join('') + '</select>' +
      '<span class="ag-hint">图片由房主/AI 自动生成；手动测试在 设置 → AI 绘图</span>' +
      '<button class="pvbtn" data-ag-refresh>↻ 刷新</button>' +
      (coverOf() ? '<button class="pvbtn" data-ag-clear-cover>取消封面</button>' : '') +
      '</div><div class="ag-meta" id="agMeta"></div><div class="ag-grid" id="agGrid"><div class="ag-empty">加载中…</div></div>';
    async function load() {
      const grid = body.querySelector('#agGrid');
      const metaBox = body.querySelector('#agMeta');
      if (!grid) return;
      const manifest = manifestOf(camp);
      let apiItems = [];
      try {
        if (OD.localApi && OD.localApi.isRunning && OD.localApi.isRunning()) {
          const r = await api('/api/art?campaign=' + encodeURIComponent(camp));
          apiItems = itemsOf(await r.json());
        }
      } catch (e) {}
      const map = new Map();
      manifest.forEach(x => { if (x && x.id) map.set(String(x.id), Object.assign({}, x, { campaign: camp })); });
      apiItems.forEach(x => { if (x && x.id) map.set(String(x.id), Object.assign({}, map.get(String(x.id)) || {}, x, { campaign: camp })); });
      cache.forEach((v, k) => {
        if (v && v.meta && (!v.meta.campaign || String(v.meta.campaign) === camp)) {
          map.set(String(k), Object.assign({}, v.meta, { campaign: camp, url: v.url }));
        }
      });
      const nsel = body.querySelector('#agNpc');
      const list = filter(Array.from(map.values()).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))), camp, nsel ? nsel.value : '');
      if (metaBox) {
        const first = list.length ? String(list[list.length - 1].createdAt || '').slice(0, 10) : '';
        metaBox.textContent = list.length ? ('本局画廊 · ' + list.length + ' 张' + (first ? (' · 最早 ' + first) : '') + ' · 按时间倒序') : '';
      }
      if (!list.length) { grid.innerHTML = '<div class="ag-empty">本局还没有图。房主生成后会自动进入这里；客机由房主分发。</div>'; return; }
      const cov = coverOf();
      grid.innerHTML = list.map(it => {
        const isCov = !!(cov && cov.id === it.id);
        return '<figure class="ag-card' + (isCov ? ' is-cover' : '') + '" data-id="' + esc(it.id) + '">' +
          '<div class="ag-img" data-img="' + esc(it.id) + '"><span class="ag-meta-badge">' + (isCov ? '★ 封面 · ' : '') + esc(triggerCn(it.trigger)) + '</span></div>' +
          '<figcaption>' +
          '<span class="ag-sub">' + esc([it.regionName, it.createdAt ? String(it.createdAt).slice(0, 16).replace('T', ' ') : ''].filter(Boolean).join(' · ') || '尚无时间/区域信息') + '</span>' +
          '<details class="ag-prompt"><summary>提示词</summary><div class="ag-prompt-full">' + esc(it.prompt || '（无提示词）') + '</div></details>' +
          '<span class="ag-btns"><button class="pvbtn" data-ag-cover="' + esc(it.id) + '">' + (isCov ? '★ 当前封面' : '设为封面') + '</button>' +
          '<button class="pvbtn danger" data-ag-del="' + esc(it.id) + '">删除</button></span></figcaption></figure>';
      }).join('');
      for (const it of list) {
        const box = grid.querySelector('[data-img="' + it.id.replace(/"/g, '\\"') + '"]');
        if (!box) continue;
        let url = urlOf(it);
        if (!url && OD.localApi && OD.localApi.isRunning && OD.localApi.isRunning()) {
          try {
            const rr = await api('/api/art/' + encodeURIComponent(it.id) + '?campaign=' + encodeURIComponent(camp));
            const blob = await rr.blob();
            url = URL.createObjectURL(blob);
            cachePut(it, url);
          } catch (e) {}
        }
        if (!url) { box.innerHTML += '<span class="ag-missing">图未在本机（客机需等房主分发）</span>'; continue; }
        const img = document.createElement('img');
        img.alt = '';                 // 图片加载失败时不要用长提示词撑满卡片
        img.loading = 'lazy';
        img.src = url;
        img.onload = () => setTimeout(() => { try { if (url.indexOf('blob:') === 0) URL.revokeObjectURL(url); } catch (e) {} }, 5000);
        img.onerror = () => {
          try { img.remove(); } catch (e) {}
          if (!box.querySelector('.ag-missing')) {
            box.insertAdjacentHTML('beforeend', '<span class="ag-missing">图片加载失败（本机服务鉴权或文件缺失）</span>');
          }
        };
        box.appendChild(img);
      }
      grid.querySelectorAll('[data-ag-del]').forEach(btn => btn.onclick = async () => {
        const id = btn.getAttribute('data-ag-del');
        if (!confirm('删除这张图？（只删本机副本）')) return;
        try {
          if (OD.localApi && OD.localApi.isRunning && OD.localApi.isRunning()) {
            const rr = await api('/api/art/' + encodeURIComponent(id) + '?campaign=' + encodeURIComponent(camp), { method: 'DELETE' });
            const jj = await rr.json();
            if (!(jj && jj.ok)) { if (OD.ui.toast) OD.ui.toast('删除失败', 'warn'); return; }
          }
          cache.delete(String(id));
          if (OD.ui.toast) OD.ui.toast('已删除本机副本', 'ok');
          load();
        } catch (e) { if (OD.ui.toast) OD.ui.toast('删除失败：' + e.message, 'warn'); }
      });
      grid.querySelectorAll('[data-ag-cover]').forEach(btn => btn.onclick = () => {
        const id = btn.getAttribute('data-ag-cover');
        if (setCover(camp, id)) { if (OD.ui.toast) OD.ui.toast('已设为封面', 'ok'); }
      });
    }
    const rf = body.querySelector('[data-ag-refresh]'); if (rf) rf.onclick = load;
    const cc = body.querySelector('[data-ag-clear-cover]'); if (cc) cc.onclick = () => { if (clearCover()) { if (OD.ui.toast) OD.ui.toast('已取消封面', 'ok'); open(); } };
    const nsel0 = body.querySelector('#agNpc'); if (nsel0) nsel0.onchange = load;
    load();
    return body;
  }
  return { filter: filter, coverOf: coverOf, setCover: setCover, clearCover: clearCover, currentCampaign: currentCampaign,
    open: open, remember: remember, cachePut: cachePut, urlOf: urlOf, manifestOf: manifestOf, cache: cache };
})();
/* 兼容旧调用的内部钩子：正常 UI 已不再提供“重新生成”，手动测试在设置页。 */
OD.artRegen = function (art) {
  if (!OD.artGen) return Promise.resolve({ ok: false, reason: 'no-gen' });
  const prompt = String((art && art.prompt) || '').trim();
  const camp = OD.artGallery.currentCampaign();
  return OD.artGen.generate({ kind: 'scene', subject: prompt || 'a quiet fantasy crossroads' })
    .then(r => {
      if (!r || !r.ok) { if (OD.ui && OD.ui.toast) OD.ui.toast('重新生成失败：' + ((r && (r.message || r.reason)) || '未知'), 'warn'); return r; }
      return OD.artGen.save(r.images, { campaign: camp, prompt: r.prompt, width: r.width, height: r.height })
        .then(s => { if (s && s.ok) { if (OD.ui && OD.ui.toast) OD.ui.toast('已重新生成并保存到画廊', 'ok'); return { ok: true, id: s.id }; } return s; });
    }).catch(e => ({ ok: false, reason: 'error', message: String(e.message || e) }));
};
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artGallery;
