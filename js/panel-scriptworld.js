/* ============================================================
   panel-scriptworld.js · 冒险书（2026-09-25 用户要的改版）
   ----------------------------------------------------------------------------
   用户反馈（原话）：「保存到书按钮不起作用，直接删了；右下角『应用到建团』又有误导，不知道是在保存还是要玩了。
   **我建议重新设计冒险书界面和措辞**」。
   改版口径：
     · 这一页**只管书**（设定 + 默认冒险描述 + 词条入口），**不管开团**；
     · 只有一个主动作：**「💾 保存本页改动」**（页脚主按钮），旁边是「↩ 撤销改动」；
     · **脏标记**（标题旁「● 有未保存的改动 / ✔ 已保存」）：解决"点了保存却看不出有没有生效"；
     · 保存后**留在当前这本书**（原实现会按建团偏好重新选中别的书 ⇒ 字段看着"没变/没保存"，
       这正是用户说"保存到书不起作用"的观感来源）；写入后清脏、并把这本书设为建团默认；
     · 开团是**另一件事**：去建团页选书（`setPreference` 已经把书带上）。
   ============================================================ */
var OD = window.OD || {};

OD.panelScriptworld = (function () {
  const $ = id => document.getElementById(id);
  /* 2026-09-26 用户第 1 项：「删除冒险设定中的『文风』」——DM 文风不再走"每本书一个字段"，
     改由 `prompts/跑团文风提示词.txt` 单点管（DM 会话按【DM 叙事文风】注入；见 game.js 的 `promptsBlockHtml`）。
     ⚠ 数据层 `llm.style` **没有删**（老书里那份还在，编辑词条 → 元信息仍可改）；只是不再进这一页。 */
  const ADV_FIELDS = ['worldview', 'opening', 'openingLine', 'goal', 'endCondition'];
  /* ⚠ 2026-09-26（`gr128`）**UI 审计抓到的真 bug**：页面里「结束条件」那一格的 id 是 `swAdvEnd`，
     而 `inputId('endCondition')` 拼出来的是 `swAdvEndCondition` ⇒ **这一格从来没被读写过**
     （`fillAdv` 填不进去、`formAdv` 存不上，用户填了就丢；`if (el)` 的兜底把错误吞了）。
     这里显式对齐**页面现有的 id**（改 HTML 的 id 风险更大：守卫/测试/老文档都在引用它）。 */
  const ID_OVERRIDE = { endCondition: 'swAdvEnd' };
  const inputId = k => ID_OVERRIDE[k] || ('swAdv' + k.charAt(0).toUpperCase() + k.slice(1));   // worldview → swAdvWorldview

  let dirty = false;

  const curBook = () => OD.store.findBook($('swBookSel').value);
  /** 页面上（被用户改过）的设定。
      2026-09-26 用户：「开场白和默认冒险描述实际作用重复了，直接把默认冒险描述去掉」⇒
      这一页**只有一个开场文本 = 开场白**（`openingLine`）；下游仍在读的 `adventure.brief`
      （建团页预览 / DM 上下文【冒险描述】）由保存时**镜像同一份文本** ⇒ 单一真源，且不留死字段。 */
  function formAdv() {
    const out = {};
    ADV_FIELDS.forEach(k => { const el = $(inputId(k)); if (el) out[k] = String(el.value || '').trim(); });
    out.brief = out.openingLine || '';
    return out;
  }
  function fillAdv(b) {
    const adv = OD.adventureOf(b);
    ADV_FIELDS.forEach(k => { const el = $(inputId(k)); if (el) el.value = adv[k] || ''; });
    setDirty(false);
    growAdv();
  }
  /* 2026-10-25 UI（用户视角：文本框只显示两行半，正文被裁掉一半）：
     冒险设定这五格按**内容高度**自撑（上限 420px，超了内部滚动）。
     ⚠ 隐藏的段（切到别的 tab）量出来 scrollHeight 是 0 ⇒ 每次切回「冒险设定」要重算一次。 */
  function growAdv() {
    ADV_FIELDS.map(inputId).forEach(id => {
      const el = $(id);
      if (!el || el.tagName !== 'TEXTAREA') return;
      el.style.height = 'auto';
      el.style.height = Math.min(Math.max(el.scrollHeight + 2, 54), 420) + 'px';
      el.style.overflowY = 'auto';
    });
  }
  function setDirty(v) {
    dirty = !!v;
    const el = $('swDirty');
    if (el) el.innerHTML = dirty
      ? '<span style="color:var(--gold,#d0a24c)">● 有未保存的改动</span>'
      : '<span style="color:var(--text-dim)">✔ 已保存</span>';
  }

  function bookOptions(cur) {
    // 只列**给玩家看的书**（`visibleBooks` 滤掉测试夹具：旅队遇袭/遗忘大陆——2026-09-25 用户「下拉还有残留」）
    return OD.store.visibleBooks().map(b =>
      '<option value="' + OD.ui.esc(b.id) + '"' + (b.id === cur ? ' selected' : '') + '>' +
      OD.ui.esc(b.name) + (b.derivedFromScript ? '（剧本）' : '') +
      (b.source === 'user' ? '（自建）' : '') + '</option>').join('');
  }

  function renderDesc() {
    const b = curBook();
    if (!b) { $('swBookDesc').innerHTML = '<div class="pvtext">（没有可用的书——点「＋ 新建」）</div>'; $('swBookSrc').textContent = ''; return; }
    const sc = OD.scriptOfBook(b);
    const regs = OD.extractScriptRegions(sc, b);
    const npcs = OD.extractScriptNpcs(sc, b);
    /* 2026-10-19：大区域不挂 NPC（大区域不单独停留）⇒ 覆盖数也按"实际会在哪个子区域"算，
       否则挂在大区域的人会让「N 个地点有 NPC」虚高、而游戏里一个都遇不到。 */
    const homeOf = rid => (OD.npcHomeRegion ? OD.npcHomeRegion(rid, regs) : rid);
    const covered = regs.filter(r => npcs.some(n => n.region && homeOf(n.region) === r.id)).length;
    $('swBookSrc').textContent = (b.source === 'user' ? '自建 · worlds/' : '内置 · Resources/') +
      (b.derivedFromScript ? '（原剧本，已并入书）' : '');
    /* ⚠ 2026-09-26（`gr128`）用户：「**配比清空/加怪物和物品，左边列表下面的词条不更新**」——
       真根因：这一行原来**只在池非空时**才渲染徽章（`(b.monsterPool||[]).length ? … : ''`），
       而且**根本没有物品池那一格** ⇒ 清空/新增后要么徽章消失、要么毫无变化，看着就像"没生效"。
       ⇒ ① 徽章**常驻**（0 也显示，用户才看得出"从 3 变成 0"）；② 怪物池 / 物品池**各一格**。 */
    const cover = (OD.covers && OD.covers.img) ? '<div class="sw-book-hero-cover">' + OD.covers.img(b, 'sw-book-hero-img') + '</div>' : '';
    const meta = '<div class="pvtext">' + OD.ui.esc(b.description || '（未写描述）') + '</div>' +
      '<div class="pvtext"><span class="badge">词条 ' + ((b.entries || []).length) + '</span> ' +
      '<span class="badge">地点 ' + regs.length + '（' + covered + ' 个有 NPC）</span> ' +
      '<span class="badge">人物 ' + npcs.length + '</span> ' +
      ((b.chapters || []).length ? '<span class="badge gold">章节 ' + b.chapters.length + '</span> ' : '') +
      '<span class="badge green">怪物池 ' + ((b.monsterPool || []).length) + '</span> ' +
      '<span class="badge green">物品池 ' + ((b.itemPool || []).length) + '</span></div>';
    $('swBookDesc').innerHTML = '<div class="sw-book-hero">' + cover + '<div class="sw-book-hero-meta">' + meta + '</div></div>';
    /* 「管理词条」副标题 = 当前书的规模（让这个重要入口自己带信息，别只是个光秃秃的按钮） */
    const sub = $('swManageSub');
    if (sub) sub.textContent = '词条 ' + ((b.entries || []).length) + ' · 地点 ' + regs.length +
      ' · 人物 ' + npcs.length + ' · 池 ' + ((b.monsterPool || []).length) + '/' + ((b.itemPool || []).length);
  }

  /** 2026-10-30：**没连上本机服务 ≠ 书丢了**。KV 退到内存后端时，`visibleBooks()` 只列得出内置书，
      而自建书其实好好躺在 data/books/ 里 —— 这条警示 + 一键启动就摆在书列表下面。 */
  function paintStoreWarn() {
    const box = $('swWarn'), tx = $('swWarnText');
    if (!box) return;
    let be = '';
    try { be = OD.store.backendName ? OD.store.backendName() : ''; } catch (e) { be = ''; }
    const show = be === 'memory';
    if (box.classList && box.classList.toggle) box.classList.toggle('gone', !show);
    else box.style.display = show ? '' : 'none';
    if (!show) { if (tx) tx.innerHTML = ''; return; }
    if (tx) {
      tx.innerHTML = '<b>⚠ 没连上本机服务 —— 书没有丢。</b><br>' +
        '你自建的书保存在 <b>data/books/</b>、剧本在 <b>worlds/</b>；这一页现在只列得出内置书。' +
        '启动服务后会自动刷新，它们都会回来。';
    }
  }
  let multi = false;
  const picked = {};
  /** 书列表**卡片**（2026-09-26 用户：「打开冒险书，不要只用[下拉]打开」）——
      选择状态仍写回隐藏的 `#swBookSel`（单一真源：本页与测试都读它），点卡片 = 等价于原来的下拉选择。
      2026-09-26 追加：「世界书给个多选删除就行，让我建太多好删」⇒ `multi` 打开时每张卡片带勾选框。 */
  function renderBookChips() {
    const box = $('swBookList');
    if (!box) return;
    const cur = $('swBookSel').value;
    const rows = OD.store.visibleBooks();
    box.innerHTML = rows.map(b => {
      const canDel = b.source === 'user';
      const cover = (OD.covers && OD.covers.img) ? '<span class="sw-book-cover">' + OD.covers.img(b, 'sw-book-cover-img') + '</span>' : '';
      return '<button class="sw-book' + (b.id === cur ? ' on' : '') + '" data-bk="' + OD.ui.esc(b.id) + '">' +
        (multi ? '<span class="sw-pick' + (picked[b.id] ? ' on' : '') + (canDel ? '' : ' off') + '" data-pick="' + OD.ui.esc(b.id) + '">' +
          (picked[b.id] ? '☑' : '☐') + '</span>' : '') +
        cover +
        '<span class="sw-bk-name">' + OD.ui.esc(b.name) + '</span>' +
        '<span class="sw-bk-tag">' + (b.derivedFromScript ? '剧本' + (((b.chapters || []).length) ? ' · ' + b.chapters.length + ' 章' : '') : '书') +
        (canDel ? '' : ' · 内置') + '</span></button>';
    }).join('');
    /* 2026-10-30 用户「剧本丢失」：没连上本机服务 ⇒ 自建书在 data/books/ 里，这里只列得出内置书。
       原来空列表只写「还没有书——点『＋ 新建』」，读起来就是"我的书被删了"。 */
    paintStoreWarn();
    if (!rows.length) {
      const noDisk = (() => { try { return OD.store.backendName && OD.store.backendName() === 'memory'; } catch (e) { return false; } })();
      box.innerHTML = noDisk
        ? '<div class="pvtext" style="color:var(--danger,#e06c75)">读不到书（本机服务未运行）—— 你自建的书还在 data/books/ 里</div>'
        : '<div class="pvtext">（还没有书——点「＋ 新建」）</div>';
    }
    const n = Object.keys(picked).filter(k => picked[k]).length;
    const delBtn = $('btnSwDelPicked');
    if (delBtn) {
      delBtn.classList.toggle('gone', !multi);
      delBtn.textContent = '🗑 删除选中 ' + n;
      delBtn.disabled = !n;
    }
    const mb = $('btnSwMulti');
    if (mb) { mb.classList.toggle('on', multi); mb.textContent = multi ? '☑ 多选中' : '☑ 多选'; }
    box.querySelectorAll('[data-pick]').forEach(el => {
      el.onclick = e => {
        if (e && e.stopPropagation) e.stopPropagation();
        const id = el.dataset.pick;                     // ⚠ 走 `dataset`（项目惯例；DOM 桩也只有 dataset）
        if (!OD.store.visibleBooks().some(x => x.id === id && x.source === 'user')) {
          OD.ui.toast('内置/派生书不能删（要改就先「⧉ 复制」成自建）', 'warn');
          return;
        }
        if (picked[id]) delete picked[id]; else picked[id] = true;
        renderBookChips();
      };
    });
    box.querySelectorAll('[data-bk]').forEach(el => {
      el.onclick = () => {
        if (multi) return;                       // 多选模式下点卡片不当成切换书
        if ($('swBookSel').value === el.dataset.bk) return;
        if (dirty && !ask('这本书有未保存的改动，切换会丢弃。继续？')) return;
        $('swBookSel').value = el.dataset.bk;
        pickBook();
      };
    });
  }
  /** 批量删除（只删**自建**书；内置/派生书跳过并如实报数） */
  function deletePicked() {
    const ids = Object.keys(picked).filter(k => picked[k]);
    const books = OD.store.visibleBooks();
    const can = ids.filter(id => (books.find(b => b.id === id) || {}).source === 'user');
    const skip = ids.length - can.length;
    if (!can.length) { OD.ui.toast('选中的都是内置/派生书，不能删', 'warn'); return; }
    const names = can.map(id => (books.find(b => b.id === id) || {}).name || id);
    OD.ui.confirmDlg('删除 ' + can.length + ' 本书',
      '将删除：' + OD.ui.esc(names.join('、')) +
      (skip ? '<br>另有 ' + skip + ' 本内置/派生书会<b>跳过</b>（不能删）。' : '') +
      '<br>此操作不可恢复（书里的源剧本文本也会一并回收）。',
      () => {
        can.forEach(id => {
          const r = OD.store.deleteUserBook(id) || { ok: true };
          if (r.ok) { if (OD.store.srcClear) OD.store.srcClear(id); delete picked[id]; }
        });
        OD.ui.toast('已删除 ' + can.length + ' 本书' + (skip ? '（跳过 ' + skip + ' 本内置/派生）' : ''), 'warn');
        // 删掉当前选中那本 ⇒ 回到列表第一本
        if (can.indexOf($('swBookSel').value) !== -1) {
          const rest = OD.store.visibleBooks();
          $('swBookSel').innerHTML = bookOptions(rest[0] ? rest[0].id : '');
          $('swBookSel').value = rest[0] ? rest[0].id : '';
        }
        pickBook();
      }, '删除');
  }
  /** 换书：回填冒险设定 + 描述 + 载入这本书的**源剧本文本** + 同步「词条与配比」段。
      `id`（2026-09-26 新增，可选）：指定要切到哪本书（管理页的全景视图「✎ 编辑词条」用它跳过来）；
      不传时沿用下拉里的当前值（既有调用点零改动）。 */
  function pickBook(id) {
    if (id) $('swBookSel').value = id;
    /* 切书前：页内词条编辑器若有未保存改动，先问一句（与「冒险设定」的脏标记同一套 `ask`） */
    if (OD.bookEditor && OD.bookEditor.isDirty && OD.bookEditor.isDirty() &&
        !ask('词条还有未保存的改动，切走会丢——继续？')) {
      const keep = $('swBookSel').value;
      OD.bookAdmin && OD.bookAdmin.select && OD.bookAdmin.select(keep);
      return;
    }
    renderBookChips();
    fillAdv(curBook());
    renderDesc();
    if (OD.srcPanel) OD.srcPanel.load($('swBookSel').value);
    /* 原「书列表页」的富详情（操作条/词条预览/配比）现在住在同一页 ⇒ 跟着选中走。
       ⚠ 只调 `select`（它内部 render），不要再调 `show()`（那会路由+切段，切书时不该抢段）。 */
    if (OD.bookAdmin && OD.bookAdmin.select) OD.bookAdmin.select($('swBookSel').value);
    if (curSec === 'Book') mountEditor();          // 正看着词条 ⇒ 换成新书的编辑器
  }

  /* ---------------- 段（导航栏）----------------
     用户：「管理词条点进来还要再点编辑词条，不合理，**去掉，弄成导航栏式**」
     ⇒ 三段都在这一页，导航栏一点即切；`showSection('Book')` 给「📚 管理词条」与
       `bookAdmin.show()` 用。 */
  const SECTIONS = ['Adv', 'Src', 'Book'];   // 2026-11-15 W7：原文「全面隐藏 MOD」⇒ 第 4 段已删
  let curSec = 'Adv';
  /** 选中书在哪一层（决定写回剧本层还是 worlds/）——与 panel-book-admin 的 `layerOf` 同口径 */
  const kindOfBook = id => (OD.store.getAllWorldbooks().some(w => w.id === id) ? 'worldbook' : 'script');
  /** **把词条编辑器挂进页内**（用户：「管理词条点进来还要再点编辑词条，这个不合理，去掉」）——
      不再弹浮层；`editor-book` 的 renderLeft/renderRight 按 id 取元素，容器换了照样能用。
      ⚠ 2026-09-26 **改成幂等**：同一本书已经挂着就直接返回（需要时只 `setView` 切筛选）。
        原来每次调用都重挂，而重挂会把 `work` 从库里重新读一份 ⇒ **切段/切书/点「✎ 编辑词条」
        都会静默丢掉页内没保存的词条改动**。 */
  function mountEditor(opts) {
    const id = $('swBookSel').value;
    if (!id || !OD.bookEditor || !OD.bookEditor.mount) return false;
    const sameHost = OD.bookEditor.hostOf && OD.bookEditor.hostOf() === 'swEditorHost';
    const sameBook = sameHost && OD.bookEditor.workId && OD.bookEditor.workId() === id;
    if (sameBook) {                                   // 同一本书：只切视角，绝不动草稿
      if (opts && OD.bookEditor.setView) OD.bookEditor.setView(opts);
      return true;
    }
    return OD.bookEditor.mount('swEditorHost', kindOfBook(id), id, () => {
      if (OD.bookAdmin && OD.bookAdmin.render) OD.bookAdmin.render();   // 词条改了 ⇒ 详情统计/预览跟着刷新
      renderDesc();
    }, opts);
  }
  /** 管理页 / 全景视图 → **页内编辑器**（2026-09-26：修「✎ 编辑词条 打开界面空白」）
      真机症状的根因是**两份同 id 的编辑器同时存在**（页内 `#swEditorHost` 在 index.html 第 204 行，
      浮层 `#overlayRoot` 在第 412 行）⇒ `document.getElementById('bookLeft')` 只命中页内那份、
      浮层那两个面板永远是空的。⇒ 管理页的入口**统一落到页内编辑器**（这也正是
      "去掉再点编辑词条 / 弄成导航栏式"的本意），浮层只留给没有页内宿主的调用方。
      `type`（可选）= 预置词条类型筛选（'npc' ⇒ 直接落在人物列表）。 */
  function editBook(id, type) {
    if (!id) return false;
    if ($('swBookSel').value !== id) {
      /* 换书前先问一次（有未保存改动就丢）——先卸掉编辑器，避免 `pickBook` 再问第二遍 */
      if (OD.bookEditor && OD.bookEditor.isDirty && OD.bookEditor.isDirty() && !ask('词条还有未保存的改动，换书会丢——继续？')) return false;
      if (OD.bookEditor && OD.bookEditor.unmount) OD.bookEditor.unmount();
      $('swBookSel').value = id;
      pickBook();
    }
    showSection('Book');
    mountEditor(type === undefined ? {} : { type: type });
    const h = $('swEditorHost');
    if (h && h.scrollIntoView) h.scrollIntoView({ block: 'start' });
    return true;
  }
  function showSection(name) {
    const sec = SECTIONS.indexOf(name) === -1 ? 'Adv' : name;
    curSec = sec;
    /* ⚠ 按 `.sw-sec` + `data-sec` 取：**别用字符串拼 id**（`swSec` + 段名 这种写法
       既不可静态校验，也会被 `check-dom` 守卫误判成"引用了不存在的 id"）。 */
    const all = (document.querySelectorAll ? document.querySelectorAll('.sw-sec') : []) || [];
    Array.prototype.forEach.call(all, el => {
      if (el && el.dataset) el.classList.toggle('gone', el.dataset.sec !== sec);
    });
    if (sec === 'Adv') growAdv();   // 切回来时重新按内容撑高（隐藏期间量不到高度）
    const nav = $('swNav');
    if (nav && nav.querySelectorAll) nav.querySelectorAll('[data-sec]').forEach(b => b.classList.toggle('on', b.dataset.sec === sec));
    if (sec === 'Book') {
      if (OD.bookAdmin && OD.bookAdmin.render) OD.bookAdmin.render();   // 切进来时确保是最新
      mountEditor();                                                    // 词条编辑器就地挂载
    }
    return sec;
  }
  function bindTabs() {
    const nav = $('swNav');
    if (!nav) return;
    nav.querySelectorAll('[data-sec]').forEach(b => { b.onclick = () => showSection(b.dataset.sec); });
  }

  function refresh() {
    const pref = OD.store.getPreference();
    const want = pref.worldbook && pref.worldbook !== '无' ? pref.worldbook : pref.script;
    const list = OD.store.visibleBooks();
    $('swBookSel').innerHTML = bookOptions(want);
    if (!list.some(b => b.id === $('swBookSel').value) && list.length) $('swBookSel').value = list[0].id;
    renderBookChips();
    fillAdv(curBook());
    renderDesc();
    bindTabs();
    if (OD.srcPanel) { OD.srcPanel.bind(); OD.srcPanel.load($('swBookSel').value); }
    if (OD.bookAdmin && OD.bookAdmin.select) OD.bookAdmin.select($('swBookSel').value);
  }

  /** 书列表被别处改了（bookAdmin 里删/复制/合并/新建）⇒ 只重画卡片与描述，**不改选中、不递归** */
  function onBookListChanged() {
    const list = OD.store.visibleBooks();
    if (!list.some(b => b.id === $('swBookSel').value) && list.length) $('swBookSel').value = list[0].id;
    renderBookChips();
    renderDesc();
  }

  /* 2026-10-30：书列表警示条上的一键启动（拉本机服务；连上后自动刷新，书和剧本就回来了） */
  (function bindSwWarn() {
    const b = $('swWarnStart');
    if (!b) return;
    b.onclick = () => {
      if (OD.serviceUi && OD.serviceUi.startAndReload) { OD.ui.toast('正在拉起本机服务…连上后会自动刷新本页', 'ok'); OD.serviceUi.startAndReload(); }
      else OD.ui.toast('请双击项目根目录的 OpenDice.vbs 启动本机服务，然后刷新本页（F5）', 'warn');
    };
  })();

  /* ---- 改了任何一项 → 亮脏标记（保存按钮据此提示） ---- */
  ADV_FIELDS.map(inputId).forEach(id => {
    const el = $(id);
    if (el) el.oninput = () => { setDirty(true); growAdv(); };
  });

  /* ---- 唯一的主动作：保存本页改动 ----
     ⚠ 2026-09-26（`gr122`）**写回它本来那一层**：派生书（章节化剧本）的权威在**剧本层**，
       原来这里一律 `saveUserBook(merged)` —— 于是"在这页点一次保存"就把一本派生书
       **悄悄变成静态真书快照**（`📜 原剧本派生` → `📖 自建`）：实体表/章节化不再随剧本走、
       管理页的 LLM 按钮也从"剧本草稿"变成"世界书草稿"（用户真机那次「只有 12 个词条」就是这么来的）。
     再加 `gr122` 的写盘检查：`saveUser*` 返回 `{ok,…}`，写失败**不谎报成功**（否则就是"按钮失效"的观感）。 */
  /** **写回"这本书本来那一层"**（口径只有这一处：`保存本页改动` 与 `✎ 改名` 共用）。
      · 世界书层（自建 / 内置覆盖）→ `saveUserBook`，写 `adventure` 段；
      · 剧本层（`📜 原剧本派生`）→ `saveUserScript` 的同 id 用户覆盖，写 `llm` 段——
        **实体表/章节原样保留**，不制造静态快照，派生关系不变。
      返回 `{ r, name }`（`r.ok === false` 时调用方必须如实报错）。 */
  function writeLayer(b, onBook, onScript) {
    if (OD.store.getAllWorldbooks().some(w => w.id === b.id)) {
      const merged = JSON.parse(JSON.stringify(b));
      delete merged.source; delete merged.derivedFromScript;
      onBook(merged);
      return { r: OD.store.saveUserBook(merged) || { ok: true }, name: merged.name };
    }
    const src = OD.store.getAllScripts().find(x => x.id === b.id) || b;
    const work = JSON.parse(JSON.stringify(src));
    delete work.source;
    onScript(work);
    return { r: OD.store.saveUserScript(work) || { ok: true }, name: work.name };
  }

  $('btnSwSave').onclick = () => {
    const b = curBook();
    if (!b) { OD.ui.toast('先选一本书', 'warn'); return; }
    /* 2026-09-26 用户第 7 项：**一个保存按钮**——页面草稿（冒险设定）与页内词条编辑器的草稿一起保存；
       词条编辑器页内挂载时不再有自己的保存按钮。判定"有没有改动"要把编辑器算进来。 */
    const edDirty = !!(OD.bookEditor && OD.bookEditor.isDirty && OD.bookEditor.isDirty()
      && OD.bookEditor.workId && OD.bookEditor.workId() === b.id);
    /* 2026-09-28 用户：「【完成编辑】将单独保存这一章节文本。**按下面的保存本页改动一样可以保存**」
       ⇒ 源剧本文本那一段也属于「本页改动」：有脏章时它同样算「有改动可保存」，并在写盘成功后一起落盘。 */
    const srcDirty = !!(OD.srcPanel && OD.srcPanel.isDirty && OD.srcPanel.isDirty());
    if (!dirty && !edDirty && !srcDirty) { OD.ui.toast('没有改动可保存', ''); return; }
    const adv = Object.assign(OD.adventureOf(b), formAdv());
    const commit = t => { if (edDirty && OD.bookEditor.commitInto) OD.bookEditor.commitInto(t); };
    const real = OD.store.getAllWorldbooks().some(w => w.id === b.id);
    const out = writeLayer(b, merged => { merged.adventure = adv; commit(merged); },
      work => { work.llm = Object.assign({}, work.llm || {}, adv); commit(work); });
    const r = out.r, name = out.name;
    if (!r.ok) { OD.ui.toast(OD.store.bookWriteMsg(r), 'warn'); return; }
    /* 词条编辑器的脏标清掉（保存的是它这份草稿，快照对齐后关闭不再追问） */
    if (edDirty && OD.bookEditor.markSaved) OD.bookEditor.markSaved();
    /* 源剧本文本的脏章一起落盘（它自己会弹「已保存《…》」toast，并刷新章节列表/字数） */
    if (srcDirty && OD.srcPanel && OD.srcPanel.save) { try { OD.srcPanel.save(); } catch (e) { console.warn('源文本保存失败', e); } }
    // 保存后**留在同一本书**，并把它设为建团默认（用户下一步多半就是去建团）
    OD.store.setPreference({ script: name, worldbook: b.id, adventureNote: adv.brief || '' });
    $('swBookSel').value = b.id;
    fillAdv(OD.store.findBook(b.id));   // 以落库后的数据回填（同时清脏）
    renderDesc();
    OD.ui.toast('已保存「' + name + '」的冒险设定与开场白（写到' +
      (real ? ' worlds/ 自建副本' : '剧本层，派生关系不变') + '）', 'ok');
  };

  /* ---- ✎ 改名（2026-09-26 用户：「冒险书不能重命名」）----
     只改 `name`、**不动 id**（存档 / 建团偏好 / 源剧本文本目录都按 id 走 ⇒ 改完仍指向同一本）。
     写回它本来那一层（与"保存本页改动"同一个 `writeLayer` 口径），写失败**不关弹层**、如实报错。 */
  function openBookRename() {
    const b = curBook();
    if (!b) { OD.ui.toast('先选一本书', 'warn'); return; }
    const esc = OD.ui.esc;
    OD.ui.openOverlay(
      '<div class="pvtext">原名：<b>' + esc(b.name) + '</b>' +
        '（' + (b.source === 'user' ? '自建 · worlds/' : '内置/派生') + '）——只改名字，' +
        '<b>id 不变</b>：存档、建团偏好、源剧本文本都还指着这一本。</div>' +
      '<div class="set-row"><label>新书名</label><div class="ctrl">' +
      '<input type="text" id="swBookNewName" value="' + esc(b.name) + '" style="width:100%"></div></div>' +
      '<div class="rowbtns" style="margin-top:10px"><button class="action" id="swRenameOk">保存新书名</button></div>',
      { title: '✎ 改书名 <span class="suffix">' + esc(b.name) + '</span>', cls: 'popup' });
    const btn = $('swRenameOk');
    if (!btn) return;
    btn.onclick = () => {
      const el = $('swBookNewName');
      const nm = String((el && el.value) || '').trim();
      if (!nm) { OD.ui.toast('书名不能为空', 'warn'); return; }
      if (nm === b.name) { OD.ui.closeOverlay(); OD.ui.toast('名字没变', ''); return; }
      const out = writeLayer(b, w => { w.name = nm; }, w => { w.name = nm; });
      if (!out.r.ok) { OD.ui.toast(OD.store.bookWriteMsg(out.r), 'warn'); return; }   // 不关弹层：腾完地方可直接再点
      OD.ui.closeOverlay();
      /* 建团偏好里那个**按名字**存的 `script` 也要跟着改（`worldbook` 是按 id 存的，不受影响）——
         否则建团页会拿一个已经不存在的旧名字去预选。 */
      const pref = OD.store.getPreference();
      if (pref && pref.script === b.name) OD.store.setPreference(Object.assign({}, pref, { script: nm }));
      /* 留在同一本书（id 不变）：重画书卡片 + 统计，并把下拉/详情同步过去 */
      const list = OD.store.visibleBooks();
      $('swBookSel').innerHTML = bookOptions(list.some(x => x.id === b.id) ? b.id : '');
      if (list.some(x => x.id === b.id)) $('swBookSel').value = b.id;
      renderBookChips(); renderDesc(); fillAdv(curBook());
      if (OD.bookAdmin && OD.bookAdmin.select) OD.bookAdmin.select(b.id);
      OD.ui.toast('已改名为「' + nm + '」（id 不变，存档与源文本照旧）', 'ok');
    };
  }
  if ($('btnSwRename')) $('btnSwRename').onclick = openBookRename;

  $('btnSwRevert').onclick = () => {
    const b = curBook();
    if (!b) return;
    fillAdv(b);
    OD.ui.toast('已撤销未保存的改动（回到书里的内容）', '');
  };

  /* ---- 🤖 LLM 草稿（冒险设定）----
     ① 「根据剧本开头生成」= 只写**开场白**（2026-09-24 用户第 8 项）；
     ② 「根据源剧本生成冒险设定（6 项）」= 2026-09-26 用户第 1 项（世界观/开场/开场白/目标/结束条件/文风）。
     **共用**一个中断控制器与一个 ✕（用户要的是"点了能中断"，不是每个按钮配一个叉）。
     ⚠ 生成前提（用户 2026-09-26 拍板）：源剧本文本**非空 且 至少一章 ≥ 200 字**——
       不满足时说清差在哪（不能只弹一句"不能生成"）。 */
  let advAc = null;
  /** 门槛体检：通过返回 true；否则 toast 出**具体原因**并返回 false */
  function sourceReady(b) {
    if (!OD.srcPanel || !OD.srcPanel.statsFor) return Promise.resolve(true);   // 面板未加载（测试桩）时不拦
    return OD.srcPanel.statsFor(b.id).then(st => {
      const need = (st && st.need) || 200;
      if (st && st.ok) return true;
      if (!st || !st.count) {
        OD.ui.toast('这本书还没有源剧本文本——先去「🧾 源剧本文本」新建章节并粘上原文（或「⤒ 导入文件」）', 'warn');
      } else {
        OD.ui.toast('源剧本文本太短：共 ' + st.count + ' 章、最长一章只有 ' + st.max + ' 字（至少要有一章 ≥ ' +
          need + ' 字）——LLM 拿不到可用原文，先补内容', 'warn');
      }
      return false;
    }).catch(() => true);
  }
  /** 取源文本分段（失败不抛给调用方：`chunksFor` 自己会逐章兜底） */
  function srcChunks(b) {
    if (!OD.srcPanel || !OD.srcPanel.chunksFor) return Promise.resolve(null);
    return OD.srcPanel.chunksFor(b.id).catch(() => null);
  }
  /** 生成期间的按钮状态（禁用 + 文案 + ✕ 显隐）；返回 restore() */
  function busyOn(btn, msg) {
    const cancel = $('btnSwGenCancel');
    const old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = msg || '⏳ 正在生成…'; }
    if (cancel) cancel.classList.remove('gone');
    return () => {
      if (btn) { btn.disabled = false; btn.textContent = old; }
      if (cancel) cancel.classList.add('gone');
      advAc = null;
    };
  }

  $('btnSwGenBrief').onclick = async () => {
    const b = curBook();
    if (!b) { OD.ui.toast('先选一本书', 'warn'); return; }
    if (!OD.llmGenBrief) { OD.ui.toast('LLM 接口未加载', 'warn'); return; }
    if (!OD.llm.enabled()) { OD.ui.toast('未配置 API Key：设置 → LLM', 'warn'); return; }
    if (!await sourceReady(b)) return;
    const btn = $('btnSwGenBrief');
    advAc = (typeof AbortController === 'function') ? new AbortController() : null;
    const restore = busyOn(btn, '⏳ 正在生成…');
    try {
      const brief = await OD.llmGenBrief(b, advAc ? { signal: advAc.signal } : {},
        (stage, msg) => { if (msg && btn) btn.textContent = '⏳ ' + msg; });
      if (advAc && advAc.signal.aborted) OD.ui.toast('已中断这次生成（没有写入任何内容）', 'warn');
      else if (brief) { $('swAdvOpeningLine').value = brief; setDirty(true); OD.ui.toast('已生成开场白——点右下角「💾 保存本页改动」写进书', 'ok'); }
      else OD.ui.toast('生成未完成（模型无响应或输出不合规）', 'warn');
    } finally { restore(); }
  };

  /* 2026-09-26 用户第 1 项：**整份冒险设定**（6 项）一次生成。
     覆盖式回填：用户明确要的是"草稿"——不满意可以再点一次或「↩ 撤销改动」。 */
  const ADV_LABEL = { worldview: '世界观', opening: '开场', openingLine: '开场白', goal: '目标', endCondition: '结束条件' };
  $('btnSwGenAdv').onclick = async () => {
    const b = curBook();
    if (!b) { OD.ui.toast('先选一本书', 'warn'); return; }
    if (!OD.llmGenAdventure) { OD.ui.toast('LLM 接口未加载', 'warn'); return; }
    if (!OD.llm.enabled()) { OD.ui.toast('未配置 API Key：设置 → LLM', 'warn'); return; }
    if (!await sourceReady(b)) return;
    const btn = $('btnSwGenAdv');
    advAc = (typeof AbortController === 'function') ? new AbortController() : null;
    const restore = busyOn(btn, '⏳ 读取源文本…');
    try {
      const chunks = await srcChunks(b);
      if (advAc && advAc.signal.aborted) { OD.ui.toast('已中断这次生成（没有写入任何内容）', 'warn'); return; }
      if (btn) btn.textContent = '⏳ 正在生成 6 项…';
      const out = await OD.llmGenAdventure(b, {
        chunks: (chunks && chunks.length) ? chunks : undefined,
        signal: advAc ? advAc.signal : undefined
      }, (stage, msg) => { if (msg && btn) btn.textContent = '⏳ ' + msg; });
      if (advAc && advAc.signal.aborted) { OD.ui.toast('已中断这次生成（没有写入任何内容）', 'warn'); return; }
      if (!out) { OD.ui.toast('生成未完成（模型无响应或输出不合规）', 'warn'); return; }
      const filled = [];
      ADV_FIELDS.forEach(k => {
        const el = $(inputId(k));
        if (el && out[k]) { el.value = out[k]; filled.push(ADV_LABEL[k] || k); }
      });
      setDirty(true);
      OD.ui.toast('已生成 ' + filled.length + ' 项（' + filled.join('/') + '）——检查后点右下角「💾 保存本页改动」写进书', 'ok');
    } finally { restore(); }
  };
  if ($('btnSwGenCancel')) $('btnSwGenCancel').onclick = () => { if (advAc) advAc.abort(); };

  /* ---- 书的新建 / 复制 / 删除 / 管理词条 ---- */
  $('btnSwBookNew').onclick = () => {
    const wb = OD.store.newWorldbook ? OD.store.newWorldbook() : null;
    if (!wb) { OD.ui.toast('新建失败（store 未加载）', 'warn'); return; }
    const r = OD.store.saveUserBook(wb) || { ok: true };
    if (!r.ok) { OD.ui.toast(OD.store.bookWriteMsg(r), 'warn'); return; }   // 2026-09-26：写失败别继续（否则选到一本不存在的书）
    $('swBookSel').innerHTML = bookOptions(wb.id);
    $('swBookSel').value = wb.id;
    pickBook();
    OD.ui.toast('已新建「' + wb.name + '」——填好冒险设定、并在「源剧本文本」里粘上剧本原文（一章一段），就能生成草稿了', 'ok');
  };
  $('btnSwBookCopy').onclick = () => {
    const b = curBook();
    if (!b) { OD.ui.toast('先选一本书', 'warn'); return; }
    const copy = OD.store.duplicateWorldbook ? OD.store.duplicateWorldbook(b.id) : null;
    if (!copy) { OD.ui.toast('复制失败（这本书还没有落库的副本？先在管理页复制）', 'warn'); return; }
    /* 2026-09-26：源剧本文本**不在书对象里**（worlds/ 真文件）⇒ 复制书要显式带上（这是异步后端的代价） */
    if (OD.store.srcCopy) OD.store.srcCopy(b.id, copy.id).then(r => {
      if (r && r.copied) OD.ui.toast('源剧本文本也复制了 ' + r.copied + ' 章', '');
    });
    refresh();
    $('swBookSel').value = copy.id;
    pickBook();
    OD.ui.toast('已复制为「' + copy.name + '」', 'ok');
  };
  $('btnSwBookDel').onclick = () => {
    const b = curBook();
    if (!b) return;
    if (b.source !== 'user') { OD.ui.toast('内置/派生书不能删（要改就在「管理词条」里另存为自建）', 'warn'); return; }
    OD.ui.confirmDlg('删除冒险书', '确定删除「' + OD.ui.esc(b.name) + '」？此操作不可恢复。', () => {
      const r = OD.store.deleteUserBook(b.id) || { ok: true };
      if (!r.ok) { OD.ui.toast('删除没成功：' + (r.reason || 'error'), 'warn'); return; }
      if (OD.store.srcClear) OD.store.srcClear(b.id);   // 源文本也回收（worlds/ 里那几章）
      OD.ui.toast('已删除：' + b.name, 'warn');
      refresh();
    }, '删除');
  };
  /* ⚠ 延迟绑定（历史坑：本文件先于 panel-book-admin.js 加载 ⇒ 加载期取 `OD.bookAdmin` 是 undefined，
     绑定整块失效）。2026-09-26 起**不再跳页**：一个按钮把「📚 词条与配比」段露出来（词条编辑器就内联在那里）。 */
  $('btnSwManageBook').onclick = () => {
    showSection('Book');
    const host = $('swSecBook');
    if (host && host.scrollIntoView) host.scrollIntoView({ block: 'start' });
  };
  const ask = m => (typeof window !== 'undefined' && typeof window.confirm === 'function') ? window.confirm(m) : true;
  /* 多选模式（用户：「世界书给个多选删除就行」） */
  if ($('btnSwMulti')) $('btnSwMulti').onclick = () => {
    multi = !multi;
    if (!multi) Object.keys(picked).forEach(k => delete picked[k]);
    renderBookChips();
  };
  if ($('btnSwDelPicked')) $('btnSwDelPicked').onclick = deletePicked;
  $('swBookSel').onchange = () => {
    if (dirty && !ask('这本书有未保存的改动，切换会丢弃。继续？')) { $('swBookSel').value = (curBook() || {}).id || ''; return; }
    pickBook();
  };
  $('btnSwBack').onclick = () => {
    if (dirty && !ask('有未保存的改动，返回会丢弃。继续？')) return;
    OD.router.show('main');
  };

  return { refresh, showSection, onBookListChanged, pickBook, mountEditor, editBook };
})();
