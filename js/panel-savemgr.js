/* ============================================================
   panel-savemgr.js · 存档管理（2026-09-28 用户新增）
   ------------------------------------------------------------------
   用户原话：「我们现在只有设置下数据一栏的【🧹 清理无用的冒险档案】按钮用来清理存档，
   我希望专门有一个管理存档的界面，主菜单也要有对应的按钮。」
   同一轮还有：「顺便把槽位缩减到 10 个。」（store.js 的 SAVE_SLOTS：20 → 10）

   本页 = **唯一一处"看得见全部存档相关数据"的地方**，四块：
     ① 本地存储：占用 / 上限 / 非空槽 / 档案份数 + 导出全部数据 / 清理无引用档案 / 清空全部存档
     ② 存档槽位（10）：模式、书、队伍、最后存档、剩余内容；点卡片 = 读取、🗑 删除
     ③ ⚠ 旧版遗留槽：od.save.11 ~ 的老档（20 槽时代留下）——槽数改小后**不能假装它们不存在**
        （既不显示、也没法删、还长期占配额）⇒ 单列出来 + 单独删除
     ④ 冒险档案库：每份档案（区域/NPC/遭遇分片）· 被哪些槽引用 · **无引用**的可单删
        （被引用的删了 = 读档丢区域/NPC ⇒ 按钮禁用 + 说清为什么，要删先删那个槽）

   ⚠ 数据真源仍是 store.js（storageReport / campaignRefs / deleteCampaign / deleteLegacySlot …），
     本文件只渲染 + 转发，**不复制规则**；读档也走 OD.panelSave.read（多人档确认只写一份）。
   ============================================================ */
var OD = window.OD || {};

OD.panelSaveMgr = (function () {
  const $ = id => document.getElementById(id);
  const esc = s => OD.ui.esc(s);

  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' +
      ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  const kbTxt = n => (n >= 1024 ? (n / 1024).toFixed(1) + 'MB' : n + 'KB');
  function bookNameOf(id) {
    try { const b = OD.findBook(id); if (b && b.name) return b.name; } catch (e) {}
    return id || '（未知）';
  }

  /* ---------------- ② 存档槽位 ---------------- */
  function slotRow(s, no) {
    if (!s) {
      return '<div class="save-slot empty"><span class="slot-no">' + no + '</span>' +
        '<div class="s-main"><div class="s-n">（空）</div><div class="s-s">还能存 ' + (OD.store.saveSlots - no) + ' 槽</div></div></div>';
    }
    const camp = s.campaignId && OD.store.findCampaign ? OD.store.findCampaign(s.campaignId) : null;
    const rest = camp ? OD.remainingContent(s, camp) : null;
    const restTxt = rest ? ' · 剩余 ' + rest.encounters + ' 场遭遇 / ' + rest.questSteps + ' 步 ≈ ' + rest.hours + 'h' : '';
    const region = (camp && (camp.regions || []).find(r => r.id === s.regionId)) || null;
    const mp = OD.panelSave.isMpSave(s) ? ' <span class="badge red">多人</span>' : '';
    const kb = Math.round(JSON.stringify(s).length / 1024);
    /* 副标题用**与「继续游戏」页同一份口径**（`OD.panelSave.subLine`）——用户要「信息补到最全」。 */
    return '<div class="save-slot" data-read="' + no + '" title="点击读取这一槽">' +
      '<span class="slot-no">' + no + '</span>' +
      '<div class="s-main"><div class="s-n">' + (s.mode === 'llm' ? 'LLM团' : 'OpenDice') + ' · ' + esc(s.saveName || s.script) + mp + '</div>' +
      '<div class="s-s">' + esc(OD.panelSave.subLine(s)) +
        (region ? ' · 在 ' + esc(region.name) : '') + ' · ' + kbTxt(kb) + restTxt + '</div></div>' +
      '<button class="s-del" data-delslot="' + no + '" title="删除 槽' + no + '（不可恢复）">🗑</button>' +
      '<span class="s-arrow">▸</span></div>';
  }

  /* ---------------- ③ 旧版遗留槽 ---------------- */
  function legacyRow(l) {
    return '<div class="save-slot" style="cursor:default">' +
      '<span class="slot-no" style="color:var(--danger)">' + l.slot + '</span>' +
      '<div class="s-main"><div class="s-n">' + esc(l.name || l.campaignId || '（无名存档）') + '</div>' +
      '<div class="s-s">不在当前 ' + OD.store.saveSlots + ' 槽之内、界面里读不到 · 占 ' + l.kb + 'KB</div></div>' +
      '<button class="s-del" data-dellgy="' + l.slot + '" title="删除这个旧槽（不可恢复）">🗑</button></div>';
  }

  /* ---------------- ④ 冒险档案库 ----------------
     2026-09-28 用户：「冒险档案库留档格式附上团名、时间戳、玩家名称+玩家操作角色名称、游玩人数、时长等等必要信息。」
     ⚠ 这些**不在档案里**（档案只存内容：NPC/区域/遭遇），得从两处取：
       ① 档案索引上的 `lastSave`（每次存档/自动存档都会写 — 见 `OD.store.touchCampaignSave`）；
       ② 退回：扫引用它的存档槽 + 自动存档，取**最新**那份的元信息。 */
  function newestSaveMeta(id) {
    const cands = [];
    try { const a = OD.store.getAutoSave && OD.store.getAutoSave(); if (a && a.campaignId === id) cands.push(a); } catch (e) {}
    try { (OD.store.getSaves() || []).forEach(s => { if (s && s.campaignId === id) cands.push(s); }); } catch (e) {}
    if (!cands.length) return null;
    cands.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
    return OD.store.saveMeta ? OD.store.saveMeta(cands[0]) : null;
  }
  function campRow(meta, extra) {
    const id = meta.id;
    const refs = (OD.store.campaignRefs ? OD.store.campaignRefs(id) : []) || [];
    const used = refs.length
      ? '<span class="badge gold">' + refs.map(r => (r === 'auto' ? '自动存档' : '槽' + r)).join('、') + ' 引用</span>'
      : '<span class="badge">无引用（可回收）</span>';
    const size = extra.kb + (extra.snapKB ? ' + 快照 ' + extra.snapKB : '') + 'KB';
    const info = (meta && meta.lastSave) || newestSaveMeta(id);
    const title = (info && info.saveName) || bookNameOf(meta.worldbookId || meta.scriptId);
    const who = (info && info.players && info.players.length)
      ? info.players.map(p => p.player + '→' + p.char).join('、') : '';
    const line2 = 'NPC ' + (meta.npcCount || extra.npcs || 0) + ' · 遭遇 ' + (meta.encCount || 0) +
      ' · 区域 ' + (meta.regionCount || 0) + ' · ' + size +
      (info ? ' · 👥 ' + info.count + ' 人' + (who ? '：' + who : '') : '');
    const line3 = info
      ? ('⏱ 最后存档 ' + (fmtTime(info.savedAt) || '—') + (info.playedMs ? ' · 历时 ' + OD.panelSave.durTxt(info.playedMs) : '') +
         ' · 🎲 ' + info.turn + ' 回合' + (info.merges ? '（合并请求 ' + info.merges + ' 次）' : '') +
         (info.mode ? ' · ' + (info.mode === 'llm' ? 'LLM 团' : 'OpenDice') : ''))
      : ('（还没有存档信息' + (meta.createdAt ? '；建于 ' + fmtTime(new Date(meta.createdAt).toISOString()) : '') + '）');
    return '<div class="save-slot" style="cursor:default">' +
      '<span class="slot-no">🗂</span>' +
      '<div class="s-main"><div class="s-n">' + esc(title) +
        ' <span class="desc">' + esc(bookNameOf(meta.worldbookId || meta.scriptId)) + ' · ' + esc(id) + '</span> ' + used + '</div>' +
      '<div class="s-s">' + esc(line2) + '</div>' +
      '<div class="s-s" style="color:var(--text-dim)">' + esc(line3) + '</div></div>' +
      (refs.length
        ? '<button class="s-del" disabled title="还被 ' + esc(refs.map(r => (r === 'auto' ? '自动存档' : '槽' + r)).join('、')) + ' 引用——先删那些存档（否则读档会丢区域/NPC）">🔒</button>'
        : '<button class="s-del" data-delcamp="' + esc(id) + '" title="删除这份档案（不可恢复）">🗑</button>') +
      '</div>';
  }

  /* ---------------- 渲染 ---------------- */
  function refresh() {
    const box = $('smBody');
    if (!box) return;
    let rep;
    try { rep = OD.store.storageReport(); } catch (e) {
      rep = { totalKB: 0, quotaKB: 5120, saves: [], legacySlots: [], campaigns: [], saveSlots: OD.store.saveSlots };
    }
    const metas = OD.store.getCampaigns ? OD.store.getCampaigns() : [];
    const extraOf = {};
    (rep.campaigns || []).forEach(c => { extraOf[c.id] = c; });
    const isDisk = rep.backend === 'disk', isMem = rep.backend === 'memory';
    const pct = (isDisk || isMem) ? 0 : Math.round(rep.totalKB / rep.quotaKB * 100);
    const warn = (!isDisk && !isMem && pct >= 85) ? ' <span style="color:var(--danger)">⚠ 快满了——删掉不用的存档槽或点下面的清理</span>' : '';

    /* 2026-11-15 W2-10：4 个 KPI，先把"现在是什么状态"一眼说清，再进操作。 */
    const legacyN = (rep.legacySlots || []).length;
    const kpis = [
      { v: kbTxt(rep.totalKB), k: '本地占用' },
      { v: rep.saves.length + '/' + rep.saveSlots, k: '非空存档槽' },
      { v: String((rep.campaigns || []).length), k: '冒险档案' },
      { v: legacyN ? String(legacyN) : '无', k: '旧版遗留槽', danger: legacyN > 0 }
    ];
    let html = '<div class="sm-kpis">' + kpis.map(x =>
      '<div class="sm-kpi' + (x.danger ? ' danger' : '') + '"><b>' + esc(x.v) + '</b><span>' + esc(x.k) + '</span></div>').join('') + '</div>' +
      '<div class="card"><div class="cardtitle">本地存储' +
      '<span class="hint">' + (isDisk ? 'data/（磁盘）—— 不占浏览器 5MB' : (isMem ? '未连接本机服务：本局可玩但不存档' : 'localStorage 约 ' + rep.quotaKB + 'KB —— 写满会让开团/存档失败')) + '</span></div>' +
      '<div class="pvtext">已占 <b>' + rep.totalKB + 'KB</b>' + ((isDisk || isMem) ? '' : '（' + pct + '%）') + ' · 非空存档槽 ' +
        rep.saves.length + '/' + rep.saveSlots + ' · 冒险档案 ' + (rep.campaigns || []).length + ' 份' +
        ' · ⏱ 自动存档 ' + (rep.auto ? ('有（' + rep.auto.kb + 'KB）') : '无') +
        ' · 📥 联机存档 ' + (rep.mp ? ('有（' + rep.mp.kb + 'KB）') : '无') +
        ((rep.legacySlots || []).length ? ' · <span style="color:var(--danger)">旧版遗留槽 ' + rep.legacySlots.length + ' 个</span>' : '') +
        warn + '</div>' +
      '<div class="rowbtns" style="margin-top:10px">' +
        '<button class="action" id="smExport">📤 导出全部数据（JSON）</button>' +
        '<button class="action" id="smGc">🧹 清理无用的冒险档案</button>' +
        '<button class="action" id="smClear" style="color:var(--danger)">🗑 清空全部存档</button>' +
      '</div>' +
      '<div class="pvtext" style="margin-top:8px;color:var(--text-dim)">清理 = 只回收「没有任何存档引用」的旧档案；' +
        '清空 = 全部 ' + rep.saveSlots + ' 个槽位 + ⏱ 自动存档 + 随之失去引用的档案缓存（角色库与冒险书不受影响）。</div></div>';

    /* ⏱ 自动存档 + 📥 联机存档（2026-10-03 用户第 5/6 项）：两个**专用存档**单列一块（不占 10 槽），
       卡片渲染与「继续游戏」页共用 `OD.panelSave.autoCardHtml / mpCardHtml` —— 唯一出处在那 */
    html += '<div class="card fixed-saves"><div class="cardtitle">专用存档' +
      '<span class="hint">不占下面的 10 个槽位 · 自动覆盖</span></div>' +
      OD.panelSave.autoCardHtml() + OD.panelSave.mpCardHtml() + '</div>';

    const full = OD.store.getSaves();   // 一次读全（槽内容含拼回的 campaign），别再在循环里反复读
    let slotHtml = '';
    for (let i = 1; i <= rep.saveSlots; i++) slotHtml += slotRow(full[i - 1], i);
    html += '<div class="card slots-card"><div class="cardtitle">存档槽位' +
      '<span class="hint">固定 ' + rep.saveSlots + ' 槽 · 点卡片读取 · 🗑 删除</span></div>' + slotHtml + '</div>';

    const lgy = rep.legacySlots || [];
    if (lgy.length) {
      html += '<div class="card"><div class="cardtitle" style="color:var(--danger)">⚠ 旧版遗留槽位' +
        '<span class="hint">来自 20 槽时代 · 当前上限 ' + rep.saveSlots + ' 槽，不再读写</span></div>' +
        '<div class="pvtext" style="margin-bottom:8px">这些槽不在任何界面里，但仍在本地占着配额。确认不需要就删掉。</div>' +
        lgy.map(legacyRow).join('') + '</div>';
    }

    html += '<div class="card"><div class="cardtitle">冒险档案库' +
      '<span class="hint">每建一次团留一份（区域/NPC/遭遇分片，约 40~80KB）</span></div>' +
      (metas.length
        ? metas.map(m => campRow(m, extraOf[m.id] || { kb: 0, snapKB: 0, npcs: m.npcCount || 0 })).join('')
        : '<div class="pvtext">（还没有冒险档案——建团后会自动落一份）</div>') + '</div>';

    box.innerHTML = html;
    bind();
    OD.panelSave.bindAuto(box, refresh);   // ⏱ 自动存档卡片的「点一下继续 / 清除」
  }

  /* ---------------- 交互 ---------------- */
  function bind() {
    const box = $('smBody');
    if (!box) return;

    box.querySelectorAll('[data-read]').forEach(el => {
      el.onclick = () => { OD.panelSave.read(+el.dataset.read); };
    });

    box.querySelectorAll('[data-delslot]').forEach(el => {
      el.onclick = e => {
        e.stopPropagation();
        const no = +el.dataset.delslot;
        OD.ui.confirmDlg('删除存档', '确定删除 槽' + no + '？此操作不可恢复（该槽引用的冒险档案会变成"无引用"，可去下面回收）。',
          () => { OD.store.writeSave(no, null); OD.ui.toast('已删除 槽' + no, 'warn'); refresh(); }, '删除');
      };
    });

    box.querySelectorAll('[data-dellgy]').forEach(el => {
      el.onclick = () => {
        const no = +el.dataset.dellgy;
        OD.ui.confirmDlg('删除旧版遗留槽', '槽 ' + no + ' 来自 20 槽版本，当前只有 ' + OD.store.saveSlots + ' 槽、界面里读不到它。确定删除？',
          () => { OD.store.deleteLegacySlot(no); OD.ui.toast('已删除旧槽 ' + no, 'warn'); refresh(); }, '删除');
      };
    });

    box.querySelectorAll('[data-delcamp]').forEach(el => {
      el.onclick = () => {
        const id = el.dataset.delcamp;
        OD.ui.confirmDlg('删除冒险档案', '删除档案 <b>' + esc(id) + '</b>？（不含存档槽；这份没有槽在引用）',
          () => {
            const r = OD.store.deleteCampaign(id);
            if (!r.ok) { OD.ui.toast(r.reason === 'referenced' ? '这份档案还被 槽' + (r.slots || []).join('、') + ' 引用，先删那些存档' : '删除失败：' + r.reason, 'warn'); return; }
            OD.ui.toast('已删除档案（释放 ' + kbTxt(Math.round(r.freed / 1024)) + '）', 'ok');
            refresh();
          }, '删除');
      };
    });

    const ex = $('smExport');
    if (ex) ex.onclick = () => { OD.store.exportAll(); OD.ui.toast('已导出 opendice-data.json', 'ok'); };

    const gc = $('smGc');
    if (gc) gc.onclick = () => {
      const r = OD.store.gcCampaigns(null);
      let rep2 = { totalKB: 0 };
      try { rep2 = OD.store.storageReport(); } catch (e) {}
      OD.ui.toast(r.removed.length
        ? '已回收 ' + r.removed.length + ' 份旧档案（释放 ' + Math.round(r.freed / 1024) + 'KB），当前占用 ' + rep2.totalKB + 'KB'
        : '没有可回收的旧档案（当前占用 ' + rep2.totalKB + 'KB）', r.removed.length ? 'ok' : 'warn');
      refresh();
    };

    const cl = $('smClear');
    if (cl) cl.onclick = () => {
      OD.ui.confirmDlg('清空全部存档',
        '将清空 saves/ 全部 ' + OD.store.saveSlots + ' 个槽位 + ⏱ 自动存档 + 📥 联机存档 + 随之失去引用的冒险档案缓存。角色库与冒险书不受影响。',
        () => {
          OD.store.clearSaves();   // 2026-10-03：clearSaves 内部已含 ⏱ 自动 + 📥 联机两个专用存档
          OD.store.clearAutoSave();
          if (OD.store.clearMpSave) OD.store.clearMpSave();
          OD.store.clearCampaigns();
          OD.ui.toast('存档与档案缓存已清空（含 ⏱ 自动 / 📥 联机存档）', 'warn');
          refresh();
        }, '清空');
    };
    /* 2026-10-03：专用存档卡片（⏱ 自动 / 📥 联机）的点击与删除——与「继续游戏」页共用同一份绑定函数 */
    try {
      OD.panelSave.bindAuto(box, refresh);
      OD.panelSave.bindMp(box, refresh);
    } catch (e) { console.warn('专用存档卡片绑定失败（已忽略）', e); }

    const back = $('btnSmBack');
    if (back) back.onclick = () => OD.router.show('main');
  }

  return { refresh: refresh };
})();
