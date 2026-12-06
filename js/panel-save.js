/* ============================================================
   panel-save.js · 存档逻辑层（读档 / 摘要口径 / 专用存档卡片）
   ------------------------------------------------------------------
   2026-10-27 用户：「主菜单有一个本机的继续游戏……直接把单机按钮和附带面板删了」
   ⇒ **本文件不再有页面**：`#panel-save` 与 `refresh()` / 槽位渲染 / `btnSaveDownload` 绑定全部删除；
     留下来的只有**全库共用的数据与读档口径**：
       · `loadSave`（唯一读档入口：含战斗现场恢复 + 多人档确认弹层）——存档管理页、联机房主读档、
         本机房间「📂 读取存档继续」都走它；
       · `subLine` / `detailHtml` / `metaOf` / `durTxt`（存档信息摘要，`panel-savemgr` 直接复用）；
       · `autoCardHtml` / `bindAuto` / `mpCardHtml` / `bindMp`（⏱ 自动存档 / 📥 联机存档卡片）。
   存档槽数 = `OD.store.saveSlots`（2026-09-24：5 → 20；2026-09-28：20 → 10）。
   **更细的管理**（占用 / 冒险档案库 / 旧版遗留槽 / 清理）都在【💾 存档管理】页。
   ============================================================ */
var OD = window.OD || {};

OD.panelSave = (function () {

  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' +
      ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  /** 历时（存档元信息 `playedMs`）：`2h05m` / `35 分` / `—` */
  function durTxt(ms) {
    if (!ms) return '—';
    const m = Math.round(ms / 60000);
    return m >= 60 ? (Math.floor(m / 60) + 'h' + ('0' + (m % 60)).slice(-2) + 'm') : (m + ' 分');
  }
  /** 存档元信息：唯一真源 `OD.store.saveMeta`（取不到时给最小兜底——面板不能因为少个函数就崩） */
  function metaOf(s) {
    if (!s) return null;
    try { if (OD.store.saveMeta) return OD.store.saveMeta(s); } catch (e) { /* 落到兜底 */ }
    return { saveName: s.saveName || s.script || '', script: s.script || '', worldbook: s.worldbook || '',
      mode: s.mode || 'llm', savedAt: s.savedAt || '', startedAt: '', playedMs: 0, turn: s.turn || 0,
      merges: s.dmMerges || 0, regionId: s.regionId || '', count: (s.party || []).length,
      players: (s.party || []).map(p => ({ player: '房主', char: p.name || '', cls: p.cls || '', lv: p.level || 1, ai: false })) };
  }
  /** 一行副标题（槽位 / 自动存档 / 存档管理页共用） */
  function subLine(s) {
    const m = metaOf(s);
    if (!m) return '';
    /* 2026-09-28：单人档（所有角色都归「房主」）就只列角色名（`房主→塔克、房主→莉娜` 太吵）；
       多人档才写成「玩家→角色」——用户要的「玩家名称+玩家操作角色名称」。 */
    const allHost = m.players.length && m.players.every(p => p.player === '房主');
    const who = m.players.length ? m.players.map(p => (allHost ? p.char : (p.player + '→' + p.char))).join('、') : '';
    /* 2026-10-05 用户 I-5：「如果存档战斗中进行存档，需要在存档档位提醒玩家」——
       subLine 是加载页 / 存档管理 / 自动档 / 联机档**共用**的副标题 ⇒ 加在这里一处全覆盖。 */
    return (s.battle ? '⚔ 战斗中 · ' : '') + m.count + ' 人' + (who ? ' · ' + who : '') + ' · 最后存档 ' + (fmtTime(m.savedAt) || '—') +
      ' · ' + m.turn + ' 回合' + (m.merges ? '（合并请求 ' + m.merges + ' 次）' : '') +
      (m.playedMs ? ' · 历时 ' + durTxt(m.playedMs) : '');
  }
  /** 详情块（读档确认弹层用）：团名 / 时间线 / 回合 / **队伍逐人（玩家 → 角色）** */
  function detailHtml(s) {
    const m = metaOf(s);
    if (!m) return '';
    const rows = m.players.map(p =>
      '<div class="svd-row"><span class="svd-k">' + OD.ui.esc(p.player) + '</span>' +
      '<span class="svd-v">' + OD.ui.esc(p.char) +
      (p.cls ? ' <span class="desc">' + OD.ui.esc(p.cls) + (p.lv ? ' Lv' + p.lv : '') + '</span>' : '') +
      (p.ai ? ' <span class="badge">AI</span>' : '') + '</span></div>').join('');
    return '<div class="svd">' +
      '<div class="svd-line">📖 ' + OD.ui.esc(m.saveName || m.script) +
        ' <span class="desc">' + OD.ui.esc(m.script) + ' · ' + (m.mode === 'llm' ? 'LLM 团' : 'OpenDice') + '</span></div>' +
      '<div class="svd-line">⏱ 最后存档 ' + OD.ui.esc(fmtTime(m.savedAt) || '—') + ' · 历时 ' + durTxt(m.playedMs) + '</div>' +
      '<div class="svd-line">🎲 回合 ' + m.turn + (m.merges ? ' · DM 合并请求 ' + m.merges + ' 次' : '') + '</div>' +
      '<div class="svd-sub">👥 队伍 ' + m.count + ' 人</div>' +
      (rows || '<div class="svd-row"><span class="svd-v">（这个档没有队伍数据）</span></div>') +
      '</div>';
  }

  /** 多人存档判定（2026-09-10）：party 里存在非房主归属 / AI 队友 / 掉线记录的角色（单人档不会有） */
  function isMpSave(s) {
    return !!s && (s.party || []).some(p => (p.owner && p.owner !== 'host') || p.ai || p.prevOwner);
  }

  /** 读档（**唯一入口**）：存档管理页 / 联机房主「读取存档继续」/ 本机房间「读取存档继续」共用。
      返回 false = 空档。 */
  /* 2026-10-27：`#panel-save` 页已删，但这条链**没有变**（含战斗现场恢复与多人档确认）——
     新入口一律调它，别另写第二份读档。 */
  function loadSave(s) {
    if (!s) return false;
    const go = () => {
      OD.session.load(s);
      /* 2026-10-05 用户 I-5：这份档是**战斗中存的** ⇒ 恢复战斗现场，而不是回到冒险界面。
         resume 失败（数据坏了/没有战斗模块）就按普通档进入，绝不卡在这儿。 */
      let resumed = false, why = '';
      /* 2026-10-06 真机排查（用户 I-5：「存档能正常加载，只是没加载战斗」）：读档前后各打一行。 */
      const tr = (OD.battle && OD.battle.traceSave) || function () {};
      tr('读档 ⇒ 这份档 battle=' + (s.battle ? ('有（' + ((s.battle.units || []).length) + ' 个单位 · 第 ' + (s.battle.round || 1) + ' 轮）') : '**无**') +
        '｜mode=' + (s.mode || '—') + ' 当前界面=' + ((OD.router && OD.router.current) || '—'));
      if (s.battle && OD.battle && OD.battle.resume) {
        try { resumed = !!OD.battle.resume(s.battle); }
        catch (e) { why = (e && e.message) || String(e); console.warn('恢复战斗失败（按普通档进入）', e); }
        /* 2026-10-06 真机（用户 I-5「没有效果」）：`resume` 返回 false 原来**什么也不说** ⇒
           玩家只看到「回到了冒险界面」，分不清是"没存进去"还是"存了没恢复"。现在明说。 */
        if (!resumed && !why) why = '战斗现场数据不完整（缺少单位列表）';
      }
      tr('读档结果 ⇒ resumed=' + resumed + (resumed ? '' : '（原因：' + (why || '档里没有 battle') + '）') +
        '｜界面=' + ((OD.router && OD.router.current) || '—'));
      if (!resumed) {
        OD.router.show(s.mode === 'llm' ? 'game' : 'battle');
        if (s.battle) {
          OD.ui.toast('⚠ 这份档有战斗现场，但恢复失败（已按普通档进入）：' + why, 'warn');
          console.warn('⚠ 战斗现场恢复失败：' + why + '｜battle=' + JSON.stringify({ v: s.battle.v, units: (s.battle.units || []).length, round: s.battle.round }));
        }
      }
      OD.ui.toast('读档成功：' + (s.saveName || s.script) + (resumed ? '（已恢复战斗现场）' : ''), 'ok');
    };
    // 2026-09-10 用户：多人存档也可本机加载——先提示确认（档共享，不阻止）
    if (isMpSave(s)) {
      /* 2026-09-28：① 单机模式已删 ⇒ 不再说「以单人游戏继续」，改说「在本机以房主身份」；
         ② 用户要求**把队伍等信息摊开**（`detailHtml`），让人看清了再决定要不要加载。 */
      OD.ui.confirmDlg('多人游戏存档',
        '这是一个<b>多人游戏存档</b>——在本机<b>以房主身份继续</b>吗？' +
        detailHtml(s) +
        '<span style="color:var(--text-dim);font-size:12px">继续后其他玩家的角色归你控制、AI 队友保持自动；' +
        '存档数据不变，之后仍可在多人房间「读取存档继续」（建议先开着 start-servers.bat）。</span>',
        go, '在本机继续');
    } else go();
    return true;
  }
  function loadSlot(no) { return loadSave(OD.store.getSaves()[no - 1]); }

  /** ⏱ 自动存档卡片（【💾 存档管理】页渲染，2026-10-27 起唯一宿主）——建团/每 10 次合并请求/退出页面时覆盖 */
  function autoCardHtml() {
    const a = OD.store.getAutoSave ? OD.store.getAutoSave() : null;
    if (!a) {
      return '<div class="card"><div class="cardtitle">⏱ 自动存档 <span class="hint">还没有</span></div>' +
        '<div class="pvtext">建团成功后会自动写一份；此后<b>建团 / 每 10 次合并请求 / 退出页面</b>时覆盖。' +
        '想留固定回退点，用暂停菜单的「保存（选槽位）」。</div></div>';
    }
    return '<div class="card"><div class="cardtitle">⏱ 自动存档 ' +
      '<span class="hint">上一个退出前的档 · 自动覆盖 · 不占槽位</span></div>' +
      '<div class="save-slot" data-autogo="1" title="点击继续这一份">' +
        '<span class="slot-no">⏱</span>' +
        '<div class="s-main"><div class="s-n">' + OD.ui.esc(a.saveName || a.script || '（未命名）') +
          (isMpSave(a) ? ' <span class="badge red">多人</span>' : '') + '</div>' +
        '<div class="s-s">' + OD.ui.esc(subLine(a)) + '</div></div>' +
        '<button class="s-del" data-autodel="1" title="清除自动存档（不可恢复）">🗑</button>' +
        '<span class="s-arrow">▸</span></div></div>';
  }
  /* ---------------- 📥 联机存档（2026-10-03 用户第 5/6 项） ----------------
     用户原话：「自动存档还在挨个往后占空槽位，删了，我们自动存档专门有一个槽位就是干这个事情的，
     不要再占空槽为了。自动存档槽位和正常槽位分开，明显一点。」
     —— 自动存档早就是独立键；**真正在占空槽的是「房主同步下来的那份」**（客机 join 静默拉档 +
     房主保存广播，原来都写「第一个空槽」）。现在它也有专用键 `od.save.mp`，与自动存档并排显示，
     跟下面 10 个编号槽**视觉上分开**（`.fixed-saves` 色条 + 独立标题）。 */
  function mpCardHtml() {
    const m = OD.store.getMpSave ? OD.store.getMpSave() : null;
    if (!m) {
      return '<div class="save-slot empty"><span class="slot-no">📥</span>' +
        '<div class="s-main"><div class="s-n">（没有）</div><div class="s-s">进入别人开的房间（房主冒险中）时自动同步一份到这里——不占槽位</div></div></div>';
    }
    return '<div class="save-slot" data-mpgo="1" title="点击继续这一份">' +
      '<span class="slot-no">📥</span>' +
      '<div class="s-main"><div class="s-n">' + OD.ui.esc(m.saveName || m.script || '（未命名）') +
        (isMpSave(m) ? ' <span class="badge red">多人</span>' : '') + '</div>' +
      /* 2026-10-05 用户 C-4：「在那个按钮注一下，这是上次加入他人存档」——原来只有副标题，
         玩家会误以为是自动存档。这句是**固定注解**（不受 saveName/剧本名影响）。 */
      '<div class="s-s"><span class="hint">上次加入他人（房主）的档</span> · ' + OD.ui.esc(subLine(m)) + '</div></div>' +
      '<button class="s-del" data-mpdel="1" title="清除联机存档（不可恢复）">🗑</button>' +
      '<span class="s-arrow">▸</span></div>';
  }
  function bindMp(root, rerender) {
    const box = root || document;
    box.querySelectorAll('[data-mpgo]').forEach(el => {
      el.onclick = () => {
        const m = OD.store.getMpSave ? OD.store.getMpSave() : null;
        if (!m) { OD.ui.toast('没有可用的联机存档', 'warn'); return; }
        loadSave(m);
      };
    });
    box.querySelectorAll('[data-mpdel]').forEach(el => {
      el.onclick = e => {
        e.stopPropagation();
        OD.ui.confirmDlg('清除联机存档', '清除「📥 联机存档（房主同步的那一份）」？下次进房会重新同步。',
          () => { OD.store.clearMpSave(); OD.ui.toast('已清除联机存档', 'warn'); if (rerender) rerender(); }, '清除');
      };
    });
  }
  /** 绑定自动存档卡片的两个动作；`rerender` = 删除后重画（存档管理页传自己的 refresh） */
  function bindAuto(root, rerender) {
    const box = root || document;
    box.querySelectorAll('[data-autogo]').forEach(el => {
      el.onclick = () => {
        const a = OD.store.getAutoSave();
        if (!a) { OD.ui.toast('自动存档是空的', 'warn'); return; }
        loadSave(a);
      };
    });
    box.querySelectorAll('[data-autodel]').forEach(el => {
      el.onclick = e => {
        e.stopPropagation();
        OD.ui.confirmDlg('清除自动存档', '清除「⏱ 自动存档」？下一个回退点只剩你手动存的槽位了。',
          () => { OD.store.clearAutoSave(); OD.ui.toast('已清除自动存档', 'warn'); if (rerender) rerender(); }, '清除');
      };
    });
  }

  /* 2026-10-27：页面（`refresh` / 槽位渲染 / 删除按钮）随 `#panel-save` 一起删了——
     槽位的浏览/删除/读档统一在【💾 存档管理】（`panel-savemgr.js`，它直接复用本文件的 subLine/read）。
     ⚠ 别再往这里加页面渲染：这个文件现在只是**存档逻辑层**。 */

  return {
    read: loadSlot, loadSave: loadSave, isMpSave: isMpSave,
    /* 展示层唯一出处（`panel-savemgr` 复用；要改口径就改这里一处） */
    metaOf: metaOf, subLine: subLine, detailHtml: detailHtml, durTxt: durTxt,
    autoCardHtml: autoCardHtml, bindAuto: bindAuto,
    mpCardHtml: mpCardHtml, bindMp: bindMp   // 2026-10-03：联机存档（专用键）卡片，存档管理页复用
  };
})();
