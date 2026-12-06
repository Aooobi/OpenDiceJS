/* ==== srd-panel.js · SRD 5.1 只读数据源浏览器（W5-16） · 2026-11-15 ====
   走本机 /api/srd；三种库切换 + 名称列表 + 字段预览；不写盘、不合并进游戏数据。 */
'use strict';
var OD = window.OD || {};
OD.srdPanel = (function () {
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function match(x, q) {
    const s = String(q || '').trim().toLowerCase();
    if (!s) return true;
    return [x && x.name, x && x.ENG_name, x && x.type, x && x.school].some(v => String(v || '').toLowerCase().indexOf(s) >= 0);
  }
  function summary(x, kind) {
    if (!x) return '';
    if (kind === 'spells') return '环 ' + (x.level == null ? '?' : x.level) + ' · ' + (x.school || '') + ' · ' + (x.ENG_name || '');
    if (kind === 'items') return (x.rarity || '') + ' · ' + (x.type || '');
    return 'CR ' + (x.cr != null ? x.cr : '?') + ' · ' + (x.type || '') + ' · ' + (x.source || '');
  }
  function open() {
    if (!OD.ui || !OD.ui.openOverlay) return null;
    const body = OD.ui.openOverlay('', { title: 'SRD 5.1 数据源（只读）', cls: 'popup srd-panel' });
    body.innerHTML = '<div class="srd-tabs"><button class="pvbtn on" data-srd-kind="monsters">怪物</button>' +
      '<button class="pvbtn" data-srd-kind="spells">法术</button>' +
      '<button class="pvbtn" data-srd-kind="items">物品</button>' +
      '<input id="srdQuery" type="text" placeholder="搜索名称/类型…" style="max-width:220px">' +
      '<span class="desc" id="srdCount"></span></div>' +
      '<div class="srd-cols"><div class="srd-list" id="srdList"><div class="desc">加载中…</div></div>' +
      '<div class="srd-detail" id="srdDetail"><div class="desc">选一条查看字段</div></div></div>';
    let items = [];
    let kind = 'monsters';
    function paintDetail(i) {
      const x = items[i];
      const d = body.querySelector('#srdDetail');
      if (!x) { d.innerHTML = '<div class="desc">选一条查看字段</div>'; return; }
      const keys = ['name', 'ENG_name', 'type', 'level', 'school', 'rarity', 'ac', 'hp', 'speed', 'entries'];
      d.innerHTML = '<div class="db-title"><b>' + esc(x.name || '') + '</b> <span class="hint">' + esc(x.ENG_name || '') + '</span></div>' +
        keys.filter(k => x[k] != null).map(k => '<div class="ig-row"><b>' + esc(k) + '</b><span>' + esc(typeof x[k] === 'object' ? JSON.stringify(x[k]) : x[k]) + '</span></div>').join('');
    }
    function load(k) {
      kind = k;
      body.querySelectorAll('[data-srd-kind]').forEach(b => b.classList.toggle('on', b.getAttribute('data-srd-kind') === k));
      const list = body.querySelector('#srdList');
      const cnt = body.querySelector('#srdCount');
      list.innerHTML = '<div class="desc">加载中…</div>';
      if (!OD.localApi || !OD.localApi.request) { list.innerHTML = '<div class="desc">本机服务未启动</div>'; return; }
      OD.localApi.request('/api/srd?kind=' + encodeURIComponent(k)).then(r => r.json()).then(j => {
        if (!j || !j.ok) throw new Error((j && j.reason) || 'read');
        items = j.items || [];
        if (cnt) cnt.textContent = '共 ' + items.length + ' 条（CC-BY-4.0）';
        const q = (body.querySelector('#srdQuery') || {}).value || '';
        const hits = items.map((x, i) => ({ x: x, i: i })).filter(o => match(o.x, q));
        if (cnt) cnt.textContent = '共 ' + hits.length + '/' + items.length + ' 条（CC-BY-4.0）';
        list.innerHTML = hits.slice(0, 300).map(o => '<button class="srd-row" data-srd-i="' + o.i + '"><b>' + esc(o.x.name || '') + '</b><span>' + esc(summary(o.x, k)) + '</span></button>').join('') || '<div class="desc">没有匹配</div>';
        list.querySelectorAll('[data-srd-i]').forEach(b => b.onclick = () => paintDetail(Number(b.getAttribute('data-srd-i'))));
      }).catch(e => { list.innerHTML = '<div class="desc">读不到（本机服务未启动）：' + esc(e.message) + '</div>'; });
    }
    body.querySelectorAll('[data-srd-kind]').forEach(b => b.onclick = () => load(b.getAttribute('data-srd-kind')));
    const qEl = body.querySelector('#srdQuery');
    if (qEl) qEl.oninput = () => { const list = body.querySelector('#srdList'); if (!list) return; const q = qEl.value || ''; const hits = items.map((x, i) => ({ x: x, i: i })).filter(o => match(o.x, q)); list.innerHTML = hits.slice(0, 300).map(o => '<button class="srd-row" data-srd-i="' + o.i + '"><b>' + esc(o.x.name || '') + '</b><span>' + esc(summary(o.x, kind)) + '</span></button>').join('') || '<div class="desc">没有匹配</div>'; list.querySelectorAll('[data-srd-i]').forEach(b => b.onclick = () => paintDetail(Number(b.getAttribute('data-srd-i')))); };
    load('monsters');
    return body;
  }
  return { open: open, summary: summary, match: match };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.srdPanel;
