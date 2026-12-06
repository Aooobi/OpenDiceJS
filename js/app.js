/* ============================================================
   app.js · 路由 + 初始化（对应 Unity MenuController）
   同一时刻一个面板激活（.panel.active）；面板钩子表 = prefab 实例化点
   ============================================================ */
var OD = window.OD || {};

/* 2026-09-12：右上角版本标签**自动跟随实际加载的脚本**。
   起因：手工 bump 时 `?v=` 用替换批量改了 26 处，但标签是另一种格式（>v=xxx<）没被匹配到，
   于是从 gr4 起标签一直不动——用户看到 gr4 以为"刷新没用"，而 JS 其实早就是新的。
   现在直接从 script 标签的 URL 里读 ?v=，显示值与真正加载的代码**不可能再漂**。 */
(function syncVerTag() {
  try {
    const el = document.getElementById('verTag');
    if (!el) return;
    const ss = document.getElementsByTagName('script');
    for (let i = ss.length - 1; i >= 0; i--) {
      const m = String((ss[i] && ss[i].src) || '').match(/[?&]v=([^&#]+)/);
      if (m) { el.textContent = 'v=' + m[1]; return; }
    }
  } catch (e) { /* file:// 或测试桩下取不到就保持原样 */ }
})();

OD.router = (function () {
  /* 进入面板时的刷新钩子（对应 MenuController 按需实例化） */
  const hooks = {
    main: () => OD.panelMain.show(),        // 回主菜单刷新版本行（角色数/存档数）
    settings: () => OD.panelSettings.show(),// 重新读取表单
    savemgr: () => OD.panelSaveMgr.refresh(),// 2026-09-28：进「存档管理」页即重扫槽位/档案/占用
    /* 2026-11-15 用户：把「手册与数据库」拆成【玩家手册】和【图鉴】两个页面——
       phb 只读全文阅读面；database（内部沿用旧路由名，标题已改「图鉴」）是官方数据 + MOD。 */
    phb: () => (OD.panelPhb ? OD.panelPhb.refresh() : OD.panelDatabase.showSection('Phb')),
    database: () => (OD.panelCodex ? OD.panelCodex.refresh() : OD.panelDatabase.refresh()),
    /* 2026-09-28：`mode`（模式选择）与 `start`（建团）两个面板随单机模式一起删除
       ⇒ 对应 hooks 一并去掉（面板 DOM 已不存在，留着只会在切页时空转）。 */
    roster: () => OD.panelRoster.refresh(),  // 2026-09-23 角色管理：进面板即重扫角色库
    /* 2026-09-24 剧本/世界书管理子页（用户第 3 项）⇒ 2026-09-25 用户拍板**合成一个「书」列表**：
       路由名 `books`（老的 `scripts`/`worldbooks` 两个 key 留着，防老代码/老书签直接进来白屏） */
    books: () => OD.bookAdmin && OD.bookAdmin.render(),
    scripts: () => OD.bookAdmin && OD.bookAdmin.render(),
    worldbooks: () => OD.bookAdmin && OD.bookAdmin.render()
  };

  /* 2026-10-25 UI 优化：顶栏「当前页面」胶囊跟着路由走。
     ⚠ 只列**没有自我管理标题**的面板：game / battle / multiplayer / editor 会按局面自己写
     （「冒险中 · 书名」「房间 · X（房主）」…），这里覆盖会把它们冲掉。 */
  /* 2026-10-27：`save`（继续游戏（本机）页）已随单机入口一起删除——路由表里不再有它。 */
  const TITLES = {
    main: '主菜单', roster: '角色管理', scriptworld: '冒险书',
    savemgr: '存档管理', phb: '玩家手册', database: '图鉴', settings: '设置'
  };

  function show(name) {
    /* W4-05：设置页有未保存改动时，离开先确认（panel-settings 自己弹确认并回调）。 */
    try { if (OD.panelSettings && OD.panelSettings.leaveGuard && OD.panelSettings.leaveGuard(name)) return; } catch (e) {}
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    const el = document.getElementById('panel-' + name);
    if (el) el.classList.add('active');
    OD.router.current = name;
    /* 2026-11-15：给 CSS 一个"当前路由"的钩子——顶栏「🎲 骰台」在战斗内隐藏（用户拍板：战斗直接出结果）。 */
    document.body.dataset.route = name;
    if (TITLES[name]) {
      const ht = document.getElementById('headerTitle');
      if (ht) { ht.textContent = TITLES[name]; ht.title = TITLES[name]; }
    }
    if (hooks[name]) hooks[name]();
    // 冒险专用按钮（世界知识/区域/短休/营地——存档已移入暂停菜单）仅冒险界面可见（主菜单/编辑器/战斗中隐藏）
    const inGame = name === 'game';
    ['btnWorld', 'btnHistory', 'btnQuests', 'btnRegions', 'btnShortRest', 'btnCamp'].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.style.display = inGame ? '' : 'none';
    });
    // 2026-08-29 控制台仅冒险/战斗界面——切出时自动关闭（防残留）
    if (name !== 'game' && name !== 'battle' && OD.panelGame && OD.panelGame.closeConsole) OD.panelGame.closeConsole();
    /* 2026-10-14 用户第 4 条：BGM 跟着路由走（主菜单域 = 内置曲；冒险界面 = 这本书上传的曲；战斗不改曲）。
       ⚠ 放这里而不是各处手动调：路由是**唯一**的「我现在在哪个界面」真源。 */
    try { if (OD.music && OD.music.setScene) OD.music.setScene(name); } catch (e) { /* 音乐失败绝不挡住切页 */ }
    /* 2026-10-14：进冒险时（联机房主）把这本书的 BGM 提议给房间——客机会按需回 need 触发分块下载。 */
    try { if (name === 'game' && OD.music && OD.music.announce) OD.music.announce(); } catch (e) { /* 同上 */ }
    /* 2026-11-24 R0 UI 审计：路由切换必须把**面板内部滚动**归零。
       原来只滚 window；`.page-scroll` / `.sw-main` / `.db-list` 这些自己滚的容器会保留上一次的位置，
       1024 下冒险书顶部被 sticky nav 压住、设置页一进来就停在中段，都是这个原因。 */
    const resetRouteScroll = () => {
      try {
        ['.page-scroll', '.set-scroll', '.sw-main', '.sw-side', '.db-list', '.db-detail', '.src-side', '.src-main'].forEach(sel => {
          document.querySelectorAll(sel).forEach(el => { if (el) el.scrollTop = 0; });
        });
      } catch (e) { /* 老浏览器/桩忽略 */ }
    };
    resetRouteScroll();
    window.scrollTo(0, 0);
  }

  return { show };
})();

/* 启动：入口 = 主菜单（00 文档） */
OD.router.show('main');

/* 2026-12-06 R1：内容包异步加载（没有本机服务时 boot 自己会失败，不影响页面）。 */
try {
  if (OD.packs && OD.packs.boot) {
    OD.packs.boot();
    setTimeout(function () { try { OD.packs.boot(); } catch (e) {} }, 1500);
    setTimeout(function () { try { OD.packs.boot(); } catch (e) {} }, 5000);
  }
} catch (e) { /* 忽略 */ }

/* W6-08：图鉴深链 #/database?tab=spells&id=fireball（只读区；replaceState 写入）。
   ⚠ 只在 hash 明确是 database 时接管，不影响 #service。 */
(function bindCodexDeepLink() {
  function apply() {
    try {
      const h = String(location.hash || '');
      if (h.indexOf('#/database') !== 0) return;
      const qs = h.split('?')[1] || '';
      const p = new URLSearchParams(qs);
      const tab = p.get('tab') || 'monsters';
      const kind = tab === 'spells' ? 'spell' : (tab === 'items' ? 'item' : 'monster');
      if (!OD.panelDatabase || !OD.panelDatabase.openDeep) return;
      OD.router.show('database');
      OD.panelDatabase.openDeep(kind, p.get('id') || '');
    } catch (e) {}
  }
  window.addEventListener('hashchange', apply);
  setTimeout(apply, 0);
})();
/* 2026-10-17 转型 M0：本机服务状态点/横幅 + 客户端日志上报。
   ⚠ Node 单测里 localApi.start() 立即返回 false（零网络）；DOM 取不到就静默。 */

/* 2026-10-17 转型 M1：读取本机 data/（KV）；首次有旧 localStorage 时给迁移确认。 */
(function bootData() {
  try {
    const store = OD.store;
    if (!store || typeof store.init !== 'function') return;
    const p = store.init();
    if (!p || typeof p.then !== 'function') return;   // Node/local 同步后端
    function el(tag, cls, text) {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    }
    function overlay(text) {
      if (typeof document === 'undefined' || !document.body) return null;
      const d = el('div', 'boot-overlay'); d.id = 'bootOverlay';
      const card = el('div', 'boot-card');
      card.appendChild(el('div', 'boot-title', '本机数据'));
      const t = el('div', 'boot-text', text); t.id = 'bootText'; card.appendChild(t);
      const b = el('div', 'boot-btns'); b.id = 'bootBtns'; card.appendChild(b);
      d.appendChild(card); document.body.appendChild(d);
      return d;
    }
    function close(d) { try { if (d && d.parentNode) d.parentNode.removeChild(d); } catch (e) {} }
    function refresh() {
      try {
        /* W6-08：带图鉴深链时不要被数据启动完成后的「回主菜单」冲掉。 */
        if (String(location.hash || '').indexOf('#/database') === 0) return;
        OD.router.show('main');
      } catch (e) {}
    }
    /* 2026-10-17 转型 M2：把旧 IndexedDB（opendice-src / opendice-music）一次性搬进 worlds/、bgm/。
       全部成功才删旧库；没服务/有失败就保留（下次启动重试），并如实告诉玩家。 */
    function afterDisk(d) {
      const L = OD.legacyIdb;
      if (!L || !L.needed) { close(d); refresh(); return; }
      L.needed().then(function (n) {
        const has = !!(n && (n.has !== undefined ? n.has : n));
        if (!has) { close(d); refresh(); return; }
        const dd = d || overlay('');
        const t = dd && dd.querySelector ? dd.querySelector('#bootText') : null;
        const btns = dd && dd.querySelector ? dd.querySelector('#bootBtns') : null;
        if (btns) btns.innerHTML = '';
        if (t) t.textContent = '检测到旧浏览器数据（源文本 / BGM）。正在搬到 data/ 旁边的 worlds/ 与 bgm/…（全部成功后才删除旧库）';
        return L.migrate().then(function (m) {
          if (m && m.ok && !m.skipped) {
            try { if (OD.clientLog) OD.clientLog.event('migrate', '旧浏览器数据已迁入：源文本 ' + m.source.chapters + ' 章 / BGM ' + m.music.tracks + ' 首', null, 'ok'); } catch (e) {}
            if (OD.ui && OD.ui.toast) OD.ui.toast('✅ 旧浏览器数据已迁移：源文本 ' + m.source.chapters + ' 章 / BGM ' + m.music.tracks + ' 首', 'ok');
          } else if (m && !m.skipped) {
            const why = (m.reason === 'no-service' ? '本机服务未运行' : (m.reason || '有失败项'));
            try { if (OD.clientLog) OD.clientLog.event('migrate', '旧浏览器数据未迁移：' + why, null, 'warn'); } catch (e) {}
            if (OD.ui && OD.ui.toast) OD.ui.toast('⚠ 旧浏览器数据未迁移（' + why + '）；旧库保留，下次启动会重试', 'warn');
          }
          close(dd); refresh();
        });
      }).catch(function () { close(d); refresh(); });
    }
    if (OD.store.onPersistError) OD.store.onPersistError(function (msg) {
      try { if (OD.ui && OD.ui.toast) OD.ui.toast('⚠ 写入 data/ 失败：' + msg, 'warn'); } catch (e) {}
    });
    const ov = overlay('正在读取本机存档…');
    p.then(function (res) {
      /* 2026-10-25：主题要等 data/ 里的设置读上来才知道（<head> 里那段只读了 localStorage 镜像）——
         这里对账一次，保证"设置里选的主题"才是最终生效的那个。 */
      try { if (OD.theme && OD.theme.sync) OD.theme.sync(); } catch (e) {}
      try { if (OD.pageBg && OD.pageBg.apply) OD.pageBg.apply(); } catch (e) {}
      const plan = res && res.migration;
      if (res && res.backend === 'disk' && plan && plan.count) {
        const d = ov || overlay('');
        const t = d && d.querySelector ? d.querySelector('#bootText') : null;
        const btns = d && d.querySelector ? d.querySelector('#bootBtns') : null;
        if (t) t.textContent = '检测到旧浏览器数据：' + plan.count + ' 个键 / 约 ' + Math.round(plan.bytes / 1024) + ' KB' +
          (plan.unknown && plan.unknown.length ? '（未识别 ' + plan.unknown.length + ' 个，会一起搬进 data/misc/）' : '') +
          '。迁移到 data/ 后，清浏览器缓存也不会丢。';
        function btn(label, primary, fn) {
          const b = el('button', 'boot-btn' + (primary ? ' primary' : ''), label);
          b.onclick = fn; btns.appendChild(b); return b;
        }
        if (btns) {
          btn('迁移到 data/', true, function () {
            if (t) t.textContent = '正在备份并迁移…（写盘期间请勿关闭页面）';
            btns.innerHTML = '';
            OD.localApi.request('/api/data/$backup', { method: 'POST' }).catch(function () {}).then(function () {
              return OD.store.migrateLegacy();
            }).then(function (r) {
              if (r && r.ok) { if (t) t.textContent = '✅ 已迁移 ' + (r.migrated || plan.count) + ' 项到 data/'; setTimeout(function () { afterDisk(d); }, 700); }
              else { if (t) t.textContent = '迁移失败：' + ((r && r.error) || (r && r.failed && r.failed.join(',')) || '未知'); btn('重试', true, function () { location.reload(); }); }
            }).catch(function (e) { if (t) t.textContent = '迁移失败：' + ((e && e.message) || e); });
          });
          btn('稍后（只读）', false, function () { close(d); refresh(); if (OD.ui && OD.ui.toast) OD.ui.toast('未迁移：本局可玩，但改动不会保存；双击 OpenDice.vbs 后可在设置页再迁移', 'warn'); });
        }
        return;
      }
      afterDisk(ov);
    }).catch(function () { close(ov); });
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('pagehide', function () { try { store.flush(); } catch (e) {} });
    }
  } catch (e) { /* 测试桩/无 DOM */ }
})();
(function serviceUi() {
  try {
    const $id = id => (typeof document !== 'undefined' && document.getElementById) ? document.getElementById(id) : null;
    const dot = $id('svcDot'), chip = $id('svcChip'), chipText = $id('svcChipText'),
      banner = $id('svcBanner'), txt = $id('svcBannerText'),
      retry = $id('svcRetry'), con = $id('svcConsole'), svcStart = $id('svcStart'),
      panel = $id('svcPanel'), pState = $id('svcPanelState'), pBody = $id('svcPanelBody'),
      pHint = $id('svcPanelHint'), pX = $id('svcPanelX'), pStart = $id('svcPanelStart'),
      pRetry = $id('svcPanelRetry'), pQuit = $id('svcPanelQuit'),
      pConsole = $id('svcPanelConsole'), pReload = $id('svcPanelReload'),
      protocol = $id('svcProtocol');
    let info = null, waitTimer = null, waiting = false, triedProtocol = false;
    const esc = s => (OD.ui && OD.ui.esc) ? OD.ui.esc(String(s == null ? '' : s))
      : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const shortState = s => ({ starting: '连接中', running: '运行中', slow: '响应慢', down: '未运行', closed: '已关闭', readonly: '只读' }[s] || s);
    function backendText() {
      try {
        const be = OD.store.backendName ? OD.store.backendName() : '?';
        const ok = OD.store.canPersist ? OD.store.canPersist() : false;
        if (be === 'disk') return 'data/（可落盘）';
        if (be === 'memory') return '内存（不落盘，刷新即丢）';
        if (be === 'local') return 'localStorage（测试/兼容）';
        return be + (ok ? '' : '（不可写）');
      } catch (e) { return '—'; }
    }
    function defaultHint(s) {
      if (waiting) return triedProtocol
        ? '已尝试通过 opendice://start 启动…如果浏览器询问「是否打开 OpenDice」，请允许；若没有弹窗，就双击 OpenDice.vbs。本窗口最多等 90 秒。'
        : '正在等待本机服务…请双击 OpenDice.vbs；本窗口最多等 90 秒。';
      if (s === 'running') return '服务已连接。关闭服务后本页不会自动重连；要再启动请双击 OpenDice.vbs，然后点「重新连接」或刷新本页。';
      if (s === 'closed') return '已由你关闭。双击 OpenDice.vbs 重新启动，再刷新本页（旧页面不会自动重连）。';
      if (s === 'readonly') return '服务在跑，但数据目录不可写；请检查 data/ 的权限。';
      if (s === 'starting') return '正在探测本机服务…';
      return '未检测到本机服务。双击 OpenDice.vbs 启动（浏览器不能直接拉起本地进程），然后点「重新连接」；启动后仍建议刷新本页以启用 data/ 落盘。';
    }
    function renderBody(s) {
      if (!pBody) return;
      const rows = [
        ['状态', OD.localApi ? OD.localApi.statusText() : '—'],
        ['端口', (OD.localApi && OD.localApi.port()) || (info && info.port) || '—'],
        ['PID', (info && info.pid) || '—'],
        ['版本', (info && info.version) || '—'],
        ['数据目录', (info && info.root) || (OD.store.dataPath ? OD.store.dataPath() : '—')],
        ['存储后端', backendText()],
        ['客户端', info && info.clients ? (info.clients.length + ' 个') : '—']
      ];
      pBody.innerHTML = rows.map(r => '<div class="k">' + esc(r[0]) + '</div><div class="v">' + esc(r[1]) + '</div>').join('');
      if (pState) pState.textContent = shortState(s);
      if (pHint) pHint.textContent = defaultHint(s);
      if (pStart) { pStart.disabled = (s === 'running' || s === 'starting' || waiting); pStart.textContent = waiting ? '⏳ 等待服务…' : '▶ 启动服务'; }
      if (pRetry) pRetry.disabled = (s === 'starting' || waiting);
      if (pQuit) pQuit.disabled = (s !== 'running' && s !== 'slow');
      if (pConsole) pConsole.disabled = (s !== 'running' && s !== 'slow');
    }
    function paint(s) {
      try {
        if (dot) { dot.className = 'svc-dot ' + s; dot.title = OD.localApi.statusText(); }
        if (chip) { chip.className = 'svc-chip ' + s; chip.title = OD.localApi.statusText(); }
        if (chipText) chipText.textContent = '服务：' + shortState(s) + ((s === 'running' && OD.localApi.port()) ? ' · ' + OD.localApi.port() : '');
        if (banner) {
          const show = (s === 'slow' || s === 'down' || s === 'closed' || s === 'readonly');
          banner.style.display = show ? '' : 'none';
        }
        if (txt) {
          let t = OD.localApi.statusText();
          if (s === 'down') t += ' —— 双击 OpenDice.vbs 启动；启动后点「重新连接」。';
          else if (s === 'closed') t += ' —— 双击 OpenDice.vbs 重新启动，再刷新本页。';
          else if (s === 'readonly') t += ' —— 请检查 data/ 权限。';
          txt.textContent = t;
        }
        if (retry) retry.style.display = (s === 'closed') ? 'none' : '';
        if (svcStart) svcStart.disabled = (s === 'running' || s === 'starting' || waiting || s === 'readonly');
        if (panel && panel.style.display !== 'none') renderBody(s);
      } catch (e) { /* DOM 桩 */ }
    }
    function refreshInfo() {
      if (!OD.localApi || OD.localApi.state() !== 'running' || !OD.localApi.request) { info = null; return; }
      OD.localApi.request('/api/app/$status').then(r => r.json()).then(j => {
        if (j && j.ok) { info = j; if (panel && panel.style.display !== 'none') renderBody(OD.localApi.state()); }
      }).catch(() => { info = null; });
    }
    function stopWait() {
      waiting = false;
      if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }
      if (pStart) { pStart.disabled = false; pStart.textContent = '▶ 启动服务'; }
    }
    function beginStart() {
      triedProtocol = false;
      if (protocol) {
        try { protocol.click(); triedProtocol = true; } catch (e) { triedProtocol = false; }
      }
      startWait();
    }
    function startWait() {
      if (!OD.localApi || !OD.localApi.reconnect) { if (pHint) pHint.textContent = '请双击 OpenDice.vbs 启动服务。'; return; }
      stopWait();
      waiting = true;
      paint(OD.localApi.state());
      if (pHint) pHint.textContent = defaultHint(OD.localApi.state());
      const until = Date.now() + 90000;
      const tick = () => {
        if (!waiting) return;
        if (Date.now() > until) {
          stopWait();
          paint(OD.localApi.state());
          if (pHint) pHint.textContent = '90 秒内没检测到服务。请确认 OpenDice.vbs 已启动；也可以直接刷新页面。';
          return;
        }
        OD.localApi.reconnect().then(ok => {
          if (!waiting) return;
          if (ok) {
            stopWait();
            paint('running');
            refreshInfo();
            if (pHint) pHint.textContent = (OD.store.canPersist && OD.store.canPersist())
              ? '✅ 已连接本机服务。'
              : '✅ 已连接本机服务；但本页打开时是内存后端，要落盘请点「刷新页面」。';
          }
        }).catch(() => { /* 下一轮再试 */ });
      };
      waitTimer = setInterval(tick, 2000);
      tick();
    }
    /* 2026-10-30 用户「剧本丢失」：横幅/面板里的一键启动 —— beginStart 已经会走 opendice://start
       并每 2 秒重连一次；这里再加"连上就自动刷新"，因为页面打开时用的是**内存后端**，
       不刷新的话书和章节还是空的（用户会以为没救）。 */
    function startAndReload() {
      beginStart();
      let n = 0;
      const t = setInterval(() => {
        n++;
        let st = 'down';
        try { st = OD.localApi ? OD.localApi.state() : 'down'; } catch (e) { st = 'down'; }
        if (st === 'running') { clearInterval(t); try { location.reload(); } catch (e) {} return; }
        if (n > 95) clearInterval(t);          // 90 秒还没起来就放手（别无限轮询）
      }, 1000);
    }
    OD.serviceUi = { start: beginStart, startAndReload: startAndReload, open: openPanel,
      state: () => { try { return OD.localApi ? OD.localApi.state() : 'down'; } catch (e) { return 'down'; } } };
    function openPanel() {
      if (!panel) return;
      panel.style.display = 'flex';
      paint(OD.localApi ? OD.localApi.state() : 'down');
      refreshInfo();
    }
    function closePanel() { if (panel) panel.style.display = 'none'; }
    function doQuit() {
      stopWait();
      OD.localApi.quit().then(() => {
        paint('closed');
        if (pHint) pHint.textContent = defaultHint('closed');
      }).catch(() => {
        if (pHint) pHint.textContent = '关闭请求没有送达；请确认服务还在运行。';
      });
    }
    if (OD.clientLog && OD.clientLog.install) OD.clientLog.install();
    if (OD.localApi) {
      OD.localApi.onChange(s => { paint(s); if (s === 'running') refreshInfo(); });
      paint(OD.localApi.state());
      if (retry) retry.onclick = () => { try { OD.localApi.reconnect().then(ok => { if (!ok && OD.ui && OD.ui.toast) OD.ui.toast('仍连不上：请先双击 OpenDice.vbs', 'warn'); }); } catch (e) {} };
      if (con) con.onclick = () => { try { if (typeof window !== 'undefined') window.open(OD.localApi.consoleUrl(), '_blank'); } catch (e) {} };
      if (chip) chip.onclick = openPanel;
      /* 横幅上的「▶ 启动服务」（2026-10-30）：用户直开 index.html 时最常见的状态就是"服务没起"，
         原来只有「重试 / 打开控制台」两个按钮 —— 重试对一个没起的服务毫无作用。 */
      if (svcStart) svcStart.onclick = startAndReload;
      if (pX) pX.onclick = closePanel;
      if (panel) panel.onclick = ev => { if (ev.target === panel) closePanel(); };
      if (pStart) pStart.onclick = beginStart;
      if (pRetry) pRetry.onclick = () => {
        OD.localApi.reconnect().then(ok => {
          if (ok) { refreshInfo(); paint('running'); if (pHint) pHint.textContent = defaultHint('running'); }
          else if (pHint) pHint.textContent = '仍连不上：请先双击 OpenDice.vbs 启动服务。';
        }).catch(() => { if (pHint) pHint.textContent = '连接失败：请先双击 OpenDice.vbs。'; });
      };
      if (pQuit) pQuit.onclick = () => {
        const body = '关闭后本页的存档/源文本/BGM 写入会失败；旧页面不会自动重连。要再启动请双击 <b>OpenDice.vbs</b>，再刷新本页。';
        if (OD.ui && OD.ui.confirmDlg) OD.ui.confirmDlg('关闭本机服务', body, doQuit, '关闭服务', false);
        else doQuit();
      };
      if (pConsole) pConsole.onclick = () => { try { window.open(OD.localApi.consoleUrl(), '_blank'); } catch (e) {} };
      if (pReload) pReload.onclick = () => { try { location.reload(); } catch (e) {} };
      /* 深链：index.html#service 直接打开服务面板（真机排查/截图方便，不影响正常入口） */
      try { if (String(location.hash || '') === '#service') openPanel(); } catch (e) {}
      try { OD.localApi.start(); } catch (e) {}
    }
  } catch (e) { /* 测试桩/无 DOM */ }
})();

// 2026-09-10 网络检测（用户第 1 条）：周期探测 API 可达性——断网/恢复时游戏内提示 + 服务器终端打印
try { if (OD.llm && OD.llm.startNetWatch) OD.llm.startNetWatch(); } catch (e) { console.warn('网络检测启动失败', e); }
