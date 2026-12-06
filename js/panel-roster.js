/* ============================================================
   panel-roster.js · 角色管理（2026-09-23 用户第 1 项）
   ----------------------------------------------------------------------------
   用户原话：「之前建立的角色无法删除，我需要一个角色管理界面」。
   事实核对（侦察结论）：`OD.store.deleteCharacter` **早就存在，但全库调用点 0** ——
   真正缺的是**入口**；角色库是扁平数组、**无 id 外键**（存档存的是会话深拷贝），
   所以删除是纯局部操作，本页不做任何级联清理（唯一耦合在建团/多人面板的**内存对象引用**，
   那两处自己处理：panel-start.renderSlots 会剔除已不存在的角色）。

   本页职责：
     ① 列出**我的角色**（od.characters）：编辑 / 改名 / 复制 / 删除
     ② 内置（OD.LIBRARY）与预设（OD.PRESETS）**只读列出**并标注——
        它们的字段形状与角色库不同（预设是 id 形态、无 hp/ac），**不提供"存进角色库"**，
        免得写出半截记录；要基于预设建卡，走编辑器里的「从预设角色开始」。
     ③ 删除走 `OD.ui.confirmDlg` 二次确认（照 panel-save.js 存档槽删除的既有样板）
     ④ 编辑 = 进角色编辑器向导（`open({from:'roster', char})`，保存时按 id 覆盖）
   ============================================================ */
var OD = window.OD || {};

OD.panelRoster = (function () {
  const $ = id => document.getElementById(id);
  const esc = OD.ui.esc;

  /** 收集列表行 */
  function collect() {
    const rows = OD.store.getCharacters().map(c => ({ c, src: 'store', tag: '' }));
    (OD.LIBRARY || []).forEach(c => rows.push({ c, src: 'builtin', tag: '内置' }));
    (OD.PRESETS || []).forEach(p => {
      // 预设：按等级现算展示值（与 panel-start renderLibrary 同款公式；这里只用于显示）
      const cls = OD.CLASSES.find(x => x.id === p.cls);
      const hd = parseInt(String((cls && cls.hitDice) || 'd8').slice(1), 10);
      const avgHp = { 6: 4, 8: 5, 10: 6, 12: 7 }[hd] || 5;
      const lv = p.level || 1;
      const r = OD.RACES.find(x => x.id === p.race) || {};
      rows.push({
        src: 'preset', tag: '预设',
        c: {
          id: p.id, name: p.name, level: lv, avatar: p.avatar,
          race: r.name || '', cls: cls ? cls.name : '',
          hp: cls ? cls.baseHp + OD.mod(p.attrs.con) + (lv - 1) * (avgHp + OD.mod(p.attrs.con)) : '—',
          ac: 10 + OD.mod(p.attrs.dex)
        }
      });
    });
    return rows;
  }

  function rowHtml(r) {
    const c = r.c;
    const writable = r.src === 'store';
    const ops = writable
      ? '<button class="pvbtn" data-act="edit" data-id="' + esc(c.id) + '" title="用向导编辑（保留专长与高环法术）">✎ 编辑</button>' +
        '<button class="pvbtn" data-act="rename" data-id="' + esc(c.id) + '" title="改名（同步图片路径）">✎ 改名</button>' +
        '<button class="pvbtn" data-act="copy" data-id="' + esc(c.id) + '" title="复制一份到我的角色库">⧉ 复制</button>' +
        '<button class="pvbtn danger" data-act="del" data-id="' + esc(c.id) + '" title="删除（不可恢复）">🗑 删除</button>'
      : '<span class="hint">只读</span>';
    return '<div class="chrow roster-row" data-id="' + esc(c.id) + '">' +
      '<div class="av">' + esc(c.avatar || '🧙') + '</div>' +
      '<div class="info"><div class="nm">' + esc(c.name) +
        (r.tag ? ' <span class="tag gold-tag">' + esc(r.tag) + '</span>' : '') + '</div>' +
      '<div class="sub">' + esc(c.race || '—') + ' · ' + esc(c.cls || '—') + ' · Lv' + (c.level || 1) + '</div></div>' +
      '<div class="bads"><span class="badge gold">HP ' + esc(c.hp) + '</span><span class="badge">AC ' + esc(c.ac) + '</span>' +
      '<span class="badge">攻 ' + esc(c.attackBonus != null ? c.attackBonus : '—') + '</span></div>' +
      '<div class="li-ops">' + ops + '</div></div>';
  }

  function render() {
    const box = $('rosterList');
    if (!box) return;
    const rows = collect();
    const mine = rows.filter(r => r.src === 'store');
    const other = rows.filter(r => r.src !== 'store');
    const hint = $('rosterCount');
    if (hint) {
      hint.textContent = '我的角色 ' + mine.length + ' 人 · 内置 ' +
        rows.filter(r => r.src === 'builtin').length + ' · 预设 ' + rows.filter(r => r.src === 'preset').length;
    }
    if (!rows.length) {
      box.innerHTML = '<div class="pvtext" style="padding:10px">角色库为空——点右下角「＋ 新建角色」创建。</div>';
      return;
    }
    box.innerHTML =
      '<div class="listhead">我的角色（characters/ · 可编辑 / 改名 / 复制 / 删除）</div>' +
      (mine.length ? mine.map(rowHtml).join('')
        : '<div class="pvtext" style="padding:8px">还没有自建角色——点「＋ 新建角色」，或从下方预设起步。</div>') +
      (other.length
        ? '<div class="listhead" style="margin-top:12px">内置与预设（只读 · 要基于预设建卡请用编辑器里的「从预设角色开始」）</div>' +
          other.map(rowHtml).join('')
        : '');
    bind(box, rows);
  }

  function bind(box, rows) {
    const byId = id => (rows.find(r => String(r.c.id) === String(id)) || {}).c;
    box.querySelectorAll('[data-act]').forEach(el => {
      el.onclick = e => {
        e.stopPropagation();
        const id = el.dataset.id, act = el.dataset.act, c = byId(id);
        if (!c) return;
        if (act === 'edit') { OD.panelEditor.open({ from: 'roster', char: c }); return; }
        if (act === 'copy') {
          const copy = OD.store.duplicateCharacter(id);
          if (!copy) { OD.ui.toast('复制失败：角色已不存在', 'warn'); return; }
          OD.ui.toast('已复制：' + copy.name, 'ok');
          render();
          return;
        }
        if (act === 'rename') { openRename(c); return; }
        if (act === 'del') {
          OD.ui.confirmDlg('删除角色', '确定删除「' + esc(c.name) + '」？此操作不可恢复。',
            () => {
              OD.store.deleteCharacter(id);
              render();
              OD.ui.toast('已删除：' + c.name, 'warn');
            }, '删除');
        }
      };
    });
  }

  /** 改名：小弹层（项目不用浏览器 prompt——弹层才有 esc 与样式一致性） */
  function openRename(c) {
    OD.ui.openOverlay(
      '<div class="pvtext">原名：<b>' + esc(c.name) + '</b></div>' +
      '<div class="set-row"><label>新名字</label><div class="ctrl">' +
      '<input type="text" id="rosterNewName" value="' + esc(c.name) + '" style="width:100%"></div></div>' +
      '<div class="rowbtns" style="margin-top:10px"><button class="action" id="rosterRenameOk">保存新名字</button></div>',
      { title: '✎ 改名 <span class="suffix">' + esc(c.name) + '</span>', cls: 'popup' });
    const btn = document.getElementById('rosterRenameOk');
    if (btn) btn.onclick = () => {
      const el = document.getElementById('rosterNewName');
      const r = OD.store.renameCharacter(c.id, el ? el.value : '');
      OD.ui.closeOverlay();
      if (!r) { OD.ui.toast('名字不能为空', 'warn'); return; }
      OD.ui.toast('已改名为：' + r.name, 'ok');
      render();
    };
  }

  /* ---------------- 绑定 ---------------- */
  if ($('btnRosterBack')) $('btnRosterBack').onclick = () => OD.router.show('main');
  if ($('btnRosterNew')) $('btnRosterNew').onclick = () => OD.panelEditor.open({ from: 'roster' });

  return { refresh: render, collect: collect };
})();
