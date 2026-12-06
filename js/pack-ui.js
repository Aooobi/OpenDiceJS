/* ==== pack-ui.js · 内容包管理浮层（R1） · 2026-12-06 ====
   入口：设置 → 数据 → 内容包管理。
   现在只做：列出 data/packs、加载状态、刷新、重新加载。
   安装 .odpack/URL 在 R1.1；先把生成器写出的 full-2014 跑通。
   ============================================================== */
'use strict';
var OD = window.OD || {};
OD.packsPanel = (function () {
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  }); }
  function open() {
    if (!OD.ui || !OD.ui.openOverlay) return null;
    var body = OD.ui.openOverlay('', { title: '内容包（怪物 / 法术 / 物品 / 手册）', cls: 'popup packs-panel' });
    body.innerHTML = '<div id="packsBox"><div class="pvtext">读取中…</div></div>' +
      '<div class="pvf" style="margin-top:10px"><button class="pvbtn primary" id="packsRefresh">刷新</button>' +
      '<button class="pvbtn" id="packsBoot">加载全部</button>' +
      '<button class="pvbtn" id="packsClose">关闭</button>' +
      '<span class="desc" style="margin-left:8px">把内容包放到 data/packs/&lt;id&gt;/（含 pack.json）后点刷新。</span></div>';
    var box = body.querySelector('#packsBox');
    function paint() {
      if (!OD.packs) { box.innerHTML = '<div class="pvtext">内容包运行时未加载</div>'; return; }
      var st = OD.packs.status ? OD.packs.status() : { list: [], loaded: [], failed: {} };
      var items = st.list || [];
      if (!items.length) {
        box.innerHTML = '<div class="pvtext">还没有发现内容包。<br><span class="desc">需要本机服务运行；把包放到 data/packs/&lt;id&gt;/ 后刷新。</span></div>';
        return;
      }
      box.innerHTML = items.map(function (it) {
        var c = it.counts || {};
        var loaded = (st.loaded || []).indexOf(it.id) >= 0;
        var err = st.failed && st.failed[it.id];
        var status = err ? ('❌ ' + esc(err)) : (loaded ? '✅ 已加载' : '⚪ 未加载');
        var counts = ['monsters', 'spells', 'items', 'phb'].filter(function (k) { return c[k]; })
          .map(function (k) { return k + ' ' + c[k]; }).join(' · ');
        return '<div class="ig-row" style="align-items:flex-start">' +
          '<b>' + esc(it.name) + ' <span class="hint">' + esc(it.id) + '</span></b>' +
          '<span>' + esc(counts || '—') + '<br><span class="desc">' + status + ' · ' +
          Math.round((it.bytes || 0) / 1024) + ' KB · ' + esc(it.license || 'license 未填') + '</span></span></div>';
      }).join('');
    }
    function refresh() {
      if (!OD.packs) { paint(); return; }
      OD.packs.list().then(function () { paint(); }).catch(function (e) {
        box.innerHTML = '<div class="pvtext">读不到内容包：' + esc(e && e.message || e) + '<br><span class="desc">需要本机服务（OpenDice.vbs）</span></div>';
      });
    }
    var r = body.querySelector('#packsRefresh');
    if (r) r.onclick = refresh;
    var b = body.querySelector('#packsBoot');
    if (b) b.onclick = function () {
      if (!OD.packs) return;
      b.disabled = true;
      OD.packs.boot().then(function () { b.disabled = false; paint(); }).catch(function () { b.disabled = false; paint(); });
    };
    var c = body.querySelector('#packsClose');
    if (c) c.onclick = function () { try { OD.ui.closeOverlay(); } catch (e) {} };
    refresh();
    return body;
  }
  return { open: open };
})();
