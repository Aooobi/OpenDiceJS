/* ============================================================
   panel-main.js · 主菜单（入口）
   ------------------------------------------------------------------
   2026-09-28 用户：「单人游玩模式界面全面落后，并且存档这一部分模糊（似乎还能加载多人游戏存档），
   因为主机如果自己要一个人的话，其实可以直接开 start-servers.bat，所以就不要单人游戏模式了。
   删除【▶ 开始游戏】按钮之后，把多人游戏挪在第一个，并改名【开始跑团】」。
   ⇒ 落地三条：
     ① 菜单删掉「开始游戏」——连带「模式选择」(#panel-mode) 与「建团」(#panel-start) 两个面板
        整块从 index.html 删除，js/panel-start.js 归档到项目外 _archive-OpenDiceJS-20260928/；
        本文件的 OD.panelMode 也一并删除（它原来只服务那一页）。
     ② 「开始跑团」（原「多人游戏」）提到第一位：房主自己一个人也能开——
        先开 start-servers.bat，再 ws://localhost:7788 建房，队伍里放自己的角色就成局。
     ③ 存档侧不再有"单人/多人"两套说法：读档一律是在本机自己跑。

   2026-10-27 用户：「我们目前游玩主菜单有一个本机的继续游戏……直接把单机按钮和附带面板删了。
   单机实际上就是没有开服，我创了个房间这样子，然后游玩。这个选项不用单独暴露出来，
   没开服还想游玩自动就路由到单机模式就可以了」
   ⇒ 删掉「⟳ 继续游戏（本机）」入口 + #panel-save 整页。

   2026-11-15 用户（开源转向 W2，直接改生产）：
   「lab 只是模板，生产直接改造成 lab6 的样式」——
   ① 题名页版式（品牌左上 / 菜单左下 / 版本左下 / 右侧淡 d20）；
   ② 菜单 6 项（「手册与数据库」按 D11 移到右上角，不再占主列）；
   ③ 图标改用 v6 SVG 图标集（js/icons.js），不再用 emoji；
   ④ DOM id（mainBtns / menuVer）与 onMenu 行为一律不变。
   ============================================================ */
var OD = window.OD || {};

OD.panelMain = (function () {
  const MENUS = [
    /* 2026-10-27：单机不再单独暴露——没有「继续游戏（本机）」；没开服进「开始/继续跑团」自动落本机房间。 */
    { id: 'multiplayer', ic: 'dice',    name: '开始/继续跑团' },
    { id: 'roster',      ic: 'user',    name: '角色管理' },
    { id: 'scriptworld', ic: 'book',    name: '冒险书' },
    /* 2026-11-15 D11：手册移到右上角（#btnMainManual），不占菜单主列 */
    { id: 'savemgr',     ic: 'archive', name: '存档管理' },
    { id: 'settings',    ic: 'gear',    name: '设置' },
    { id: 'quit',        ic: 'close',   name: '退出' }
  ];

  function icon(name, size) {
    if (OD.icons && OD.icons.html) return OD.icons.html(name, size);
    return '';
  }

  function show() {
    const box = document.getElementById('mainBtns');
    if (!box) return;
    box.innerHTML = MENUS.map(m =>
      '<button type="button" class="v6-cover-item" data-id="' + m.id + '">' +
      '<span class="ic">' + icon(m.ic, 16) + '</span>' +
      '<span class="lb">' + m.name + '</span>' +
      '<span class="go">›</span></button>').join('');
    box.querySelectorAll('[data-id]').forEach(b => {
      b.onclick = function () { onMenu(b.dataset.id); };
    });

    /* 右上角：2026-11-15 用户把【手册与数据库】拆成两页 ⇒ 两个入口（玩家手册 / 图鉴）。
       图标由 JS 填，避免 index.html 里手写 SVG。 */
    const phbBtn = document.getElementById('btnMainPhb');
    if (phbBtn) {
      const ic = document.getElementById('mainPhbIc');
      if (ic && !ic.innerHTML) ic.innerHTML = icon('book', 15);
      phbBtn.onclick = function () { OD.router.show('phb'); };
    }
    const codexBtn = document.getElementById('btnMainCodex');
    if (codexBtn) {
      const ic = document.getElementById('mainCodexIc');
      if (ic && !ic.innerHTML) ic.innerHTML = icon('db', 15);
      codexBtn.onclick = function () { OD.router.show('database'); };
    }

    const ver = document.getElementById('menuVer');
    if (ver) ver.textContent = 'v0.1 全流程原型 · ' +
      '角色库 ' + OD.store.getCharacters().length + ' 人 · 存档 ' +
      OD.store.getSaves().filter(Boolean).length + '/' + (OD.store.saveSlots || 10) + ' 槽';
  }

  function onMenu(id) {
    switch (id) {
      case 'roster':                       // 2026-09-23 用户第 1 项：角色管理
        OD.panelRoster.refresh();
        OD.router.show('roster');
        break;
      case 'scriptworld':
        OD.panelScriptworld.refresh();
        OD.router.show('scriptworld');
        break;
      case 'database':                     // 2026-09-30 用户：手册与数据库（2026-11-15 起入口在右上角）
        OD.panelDatabase.refresh();
        OD.router.show('database');
        break;
      case 'savemgr':
        OD.panelSaveMgr.refresh();
        OD.router.show('savemgr');
        break;
      case 'multiplayer': OD.panelMultiplayer.show(); break;
      case 'settings':
        OD.panelSettings.openFrom('main');
        OD.router.show('settings');
        break;
      case 'quit':
        OD.ui.confirmDlg('退出', '退出 OpenDice2D（原型中仅示意，浏览器标签页请直接关闭）。', function () {
          document.title = 'OpenDice2D · 已退出';
          OD.ui.toast('已退出（原型示意）', 'warn');
        }, '退出');
        break;
    }
  }

  return { show, onMenu, MENUS };
})();
