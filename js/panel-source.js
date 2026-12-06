/* ============================================================
   panel-source.js · 源剧本文本（2026-09-26 用户第 1 项）
   ----------------------------------------------------------------------------
   用户原话：「这不是内置书，这就是要玩家来填写的内容……不是"直接粘贴"的文本，而是**打开一个面板，
   默认给一个章节，然后左边是章节列表可以新建或删除，点选右边就是纯文本修改（此时粘贴）**，
   玩家自定义章，每一章去粘贴它自己的文本就好了。UI 做好后，把深水城分别粘贴到新建的章节文本进去，
   用这一套。**保存后，就可以用 LLM 生成草稿了。**」
   + 硬约束：「**以后剧情方面，不许直接用参考数据里面剧本源文本（图方便），必须粘贴进 OpenDice，
   我们以玩家视角审视这一点**」⇒ 本文件**永不读** `dnd参考文件/`，只读写**书自己的**源文本。

   存储：`OD.store.srcList/srcGet/srcPut/srcDel/srcClear/srcCopy`（**worlds/ 真文件**，异步）。
   投喂：`OD.buildSourceBlock(chapters, { useIds, budget })`（唯一真源，按章勾选 + 预算截断）。
   本文件只做**渲染与交互**（与其它面板一致：数据层不碰 DOM）。
   ============================================================ */
var OD = window.OD || {};

OD.srcPanel = (function () {
  const $ = id => document.getElementById(id);
  const esc = OD.ui.esc;
  const mkId = () => 'ch-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e4).toString(36);

  let bookId = '';
  let list = [];          // [{ id, title, order, chars }]
  let curId = '';         // 当前编辑的章
  let useIds = [];        // 勾选要投喂的章（空 = 全部）
  let busy = false;
  /* 2026-09-28（用户真机）：`savedTitle/savedText` = **当前这一章载入时的基准**（原来 `savedText`
     只在 `saveCur()` 里赋值 ⇒ 切章后基准还停在上次保存的那一章 ⇒ `textDirty()` 对没改过的章恒为真，
     每切一次都弹「当前章的改动还没保存」）。现在**载入即基准**，只有真改了才算脏。 */
  let savedTitle = '';
  let savedText = '';
  let editing = false;    // 编辑态（默认只读——用户：「正常无法编辑，只读。按了按钮才能编辑」）

  const fmt = n => (n >= 10000 ? (n / 10000).toFixed(1) + ' 万字' : n + ' 字');

  /* ---------------- 载入 ---------------- */
  function load(id) {
    bookId = String(id || '');
    useIds = [];
    /* `gr134`：**真的**重探一次后端。原来这句写的是 `srcProbe()`，而它命中记忆化缓存就直接返回
       ⇒ 注释里"每次载入顺手重探"是假的 ⇒ 「先开页面、后开 start-servers.bat」的档永远读会话内存，
       磁盘上那 8 章"被误删"（真身在 `srcReprobe` 的注释里）。 */
    const probe = (OD.store.srcReprobe ? OD.store.srcReprobe()
      : (OD.store.srcProbe ? OD.store.srcProbe() : Promise.resolve(false)));
    return probe.then(() => OD.store.srcList(bookId)).then(rows => {
      list = rows;
      if (!list.length) curId = '';
      else if (list.every(c => c.id !== curId)) curId = list[0].id;
      renderList();
      return selectCur();
    });
  }
  function selectCur() {
    if (!curId) { savedTitle = ''; savedText = ''; renderEditor('', ''); setEditing(false); return renderUsage(); }
    return OD.store.srcGet(bookId, curId).then(rec => {
      savedTitle = rec ? (rec.title || '') : '';
      savedText = rec ? (rec.text || '') : '';
      renderEditor(rec ? rec.title : '', rec ? rec.text : '');
      /* 切章一律回到只读（用户要的默认态）——想改再点【✎ 编辑】。 */
      setEditing(false);
      renderUsage();
    });
  }
  /** **没连上本机服务 ≠ 剧本丢了**（2026-10-30 用户真机：「剧本丢失」）。
      没有服务时 srcList 读的是**空的内存库**，页面上却只写「还没有章节」——
      玩家看到的字面意思就是"我的剧本被删了"。这一步把真相 + 一键启动摆在最上面。
      be 可传（renderUsage 已经算好了），不传就现读。 */
  function paintWarn(be) {
    const box = $('srcWarn'), tx = $('srcWarnText');
    if (!box) return;
    const now = (be === undefined) ? (OD.store.srcBackendName ? OD.store.srcBackendName() : 'unknown') : be;
    const show = now === 'memory';
    if (box.classList && box.classList.toggle) box.classList.toggle('gone', !show);
    else box.style.display = show ? '' : 'none';
    if (!show) { if (tx) tx.innerHTML = ''; return; }
    if (tx) {
      tx.innerHTML = '<b>⚠ 没连上本机服务 —— 这不是剧本丢了。</b><br>' +
        '你的章节还在 <b>worlds/&lt;书 id&gt;/</b> 里，只是这一页现在读的是<b>空的内存库</b>。' +
        '启动服务后会自动刷新，书和章节都会回来。';
    }
  }
  function renderUsage() {
    const el = $('srcUsage');
    /* 2026-09-26 用户拍板 A：源文本**存根目录文件**（worlds/<书 id>/<章 id>.md）——
       文件后端由本机服务代写（浏览器自己写不了盘）；没开服务时只有会话内存（不保存）。
       面板必须**把当前用的是哪个后端写在明面上**，否则用户会以为"存了"其实存到别处了。 */
    const be = OD.store.srcBackendName ? OD.store.srcBackendName() : 'unknown';
    paintWarn(be);
    const where = be === 'file'
      ? '<b style="color:var(--ok,#7fd18b)">真文件</b>：worlds/&lt;书 id&gt;/&lt;章 id&gt;.md（本机服务直写，可用 VSCode 改）'
      : (be === 'memory'
        ? '<b style="color:var(--gold,#d0a24c)">会话内存（不保存）</b>：本机服务未运行，刷新即丢——请双击 <b>OpenDice.vbs</b> 后刷新本页'
        : '正在探测存储后端…');
    if (el) el.innerHTML = (list.length
      ? ('共 <b>' + list.length + '</b> 章 · 本书源文本 <b>' + fmt(list.reduce((s, c) => s + (c.chars || 0), 0)) +
         '</b> · 单章上限 ' + fmt(OD.store.srcMaxChars()))
      : (be === 'file'
        /* 真文件后端 + 一章都没有 = 这本书确实还没导过剧本 */
        ? ('还没有章节——点「＋ 新建章节」或「⤒ 导入文件」把剧本原文放进来（单章上限 ' + fmt(OD.store.srcMaxChars()) + '）')
        /* 读的是内存（服务没开）⇒ 不能写"还没有章节"，那是谎报（2026-10-30 用户：「剧本丢失」）；
           详情上面那条警示已经写了，这里只留一句，别重复啰嗦 */
        : ('<b style="color:var(--danger,#e06c75)">读不到章节</b>——本机服务未运行（见上方提示）'))) +
      '<br><span class="selnote">存放位置：' + where + '</span>';
    /* `gr134`：**当前读的是会话内存、而磁盘上其实有章** ⇒ 必须大声说出来 + 给一键出路。
       用户真机原话：「8 章剧情被误删」——文件一直在 `worlds/<书id>/`，只是页面没在看它。 */
    if (be !== 'file' && el && OD.store.srcFileList) {
      OD.store.srcFileList(bookId).then(rows => {
        if (!rows || !rows.length) return;
        if (OD.store.srcBackendName && OD.store.srcBackendName() === 'file') return;   // 期间已经切过去了
        const names = rows.slice(0, 3).map(r => r.title || r.id).join('、');
        /* 2026-09-26 用户第 2 项：「删掉『↻ 重新探测本机文件』按钮」——那句一键出路随之消失，
           改成**刷新本页**（`load()` 每次都真重探 ⇒ 刷新即可切回真文件；用户不想再多一个按钮）。 */
        el.innerHTML += '<br><span style="color:var(--danger,#e06c75)">⚠ <b>本机文件里其实有 ' + rows.length +
          ' 章</b>（' + esc(names) + (rows.length > 3 ? '…' : '') + '）——现在读的是<b>会话内存</b>。<br>' +
          '先双击 <b>OpenDice.vbs</b> 启动服务，再<b>刷新本页（F5）</b>即可切回真文件' +
          '（多半是"先开页面、后开服务"导致的）。</span>';
      }).catch(() => {});
    }
    /* `gr134`：本书一章都没有、而磁盘上**别的书**有 ⇒ 两种常见情形：① 打开错了书；
       ② 这本是「⧉ 复制」出来的新 id（源文本按书 id 存，复制时要显式复制，没复制就带不过来）。
       不猜，直接把磁盘上的真相摆出来。 */
    if (!list.length && el && OD.store.srcFileBooks) {
      OD.store.srcFileBooks().then(perBook => {
        if (!perBook) return;
        const others = Object.keys(perBook).filter(b => b !== bookId && perBook[b] > 0)
          .sort((a, b) => perBook[b] - perBook[a]);
        if (!others.length) return;
        el.innerHTML += '<br><span style="color:var(--gold,#d0a24c)">⚠ 本机 worlds/ 里这些书<b>有</b>源文本：' +
          esc(others.slice(0, 4).map(b => b + '（' + Math.round(perBook[b] / 1000) + 'k 字）').join('、')) +
          ' —— 若你现在这本是「⧉ 复制」出来的新 id，源文本不会自动跟过来（复制时会一起复制，之后新建的没有）；' +
          '可以切到那本书、或点「⤒ 导入文件」把原文重新导进来。</span>';
      }).catch(() => {});
    }
  }

  /** **分段块**（`gr129` + `gr134`）：整本模组 21 万字，单次投喂装不下（`buildBlockFor` 会截断）
      ⇒ 全量生成改成"逐段认地点/人物"。
      `gr134`：**默认按章**（一章一段 ⇒ **N 章 = N 次请求**，界面上能一章一格报进度）；
      传 `perChapter === false` 才退回"按预算打包/切分、一字不丢"的老口径。
      返回 `[{title,text,used,chars,cut}]`（纯逻辑在 `OD.buildSourceChunks`）。
      勾选状态只对"当前正在看的那本书"有效；别的书一律**全部章节**参与（与 `buildBlockFor` 同一口径）。 */
  function chunksFor(targetId, budget, perChapter) {
    const id = String(targetId || '');
    /* ⚠⚠ 2026-09-26（`gr139`）**这里原来是 `const useIds = (id === bookId) ? useIds.slice() : null;`**
       —— 右边那个 `useIds` 解析到**正在声明的这个局部常量自己**（TDZ）⇒ 只要
       `id === bookId`（= **你之前在「源剧本文本」里打开过这本书**）就 **ReferenceError**。
       后果链：抛错 → 上层的 `catch (e) { chunks = null }` → 退化成"1 段空跑" → **而且诊断一行都不画**
       （真机四轮反馈全是「第 1/1 段」，而我前几轮修的自愈/加固/回落**全崩在它们之前这一行**）。
       ⇒ **局部变量一律改名**，别再遮蔽外层的 `useIds`。 */
    const onlyIds = (id === bookId) ? useIds.slice() : null;
    const failed = [];      // 真读不出来（404/网络/无记录）——**如实报出来**，绝不静默少几章
    const empty = [];       // 有记录但正文为空/全空白（0 字章）——不是读失败，别混进 failed 吓人
    return OD.store.srcList(id).then(rows => {
      if (!rows.length) return [];
      return rows.reduce((p, meta) => p.then(acc => OD.store.srcGet(id, meta.id)
        .then(rec => {
          if (rec && String(rec.text || '').trim()) acc.push({ id: rec.id, title: rec.title, text: rec.text });
          else if (rec) empty.push(meta.title || meta.id);
          else failed.push(meta.title || meta.id);
          return acc;
        })
        /* ⚠ 2026-09-26（`gr136`）**单章读失败不能拖垮整本**：`srcGet` 走文件后端时，
           缺一个 `.md` 就是 HTTP 404 ⇒ `srcFetch` 抛错 ⇒ 原来整条 reduce 链 reject
           ⇒ 调用方 `catch` 里把 `chunks` 置空 ⇒ **退化成"1 段"、且一个字的错都不报**。 */
        .catch(() => { failed.push(meta.title || meta.id); return acc; })),
        Promise.resolve([])).then(chs => {
          const out = OD.buildSourceChunks(chs, {
            useIds: onlyIds, budget: budget || OD.SRC_CHUNK_DEFAULT, perChapter: perChapter !== false });
          if (failed.length) out.failed = failed;   // 数组上挂个属性（面板据此报警）
          if (empty.length) out.empty = empty;      // 空章单独报（不是读失败）
          return out;
        });
    });
  }

  /* ---------------- 渲染 ---------------- */
  function renderList() {
    const box = $('srcList');
    if (!box) return;
    if (!list.length) {
      /* 2026-10-30：读的是内存（没连上服务）时**不许**说「还没有章节」——那是把"读不到"说成"没有" */
      const noSvc = (OD.store.srcBackendName ? OD.store.srcBackendName() : 'unknown') === 'memory';
      box.innerHTML = noSvc
        ? '<div class="src-empty">读不到章节<br><span class="selnote">本机服务未运行 —— 章节还在 worlds/ 里</span></div>'
        : '<div class="src-empty">还没有章节<br><span class="selnote">点下面「＋ 新建章节」开始</span></div>';
    } else {
      box.innerHTML = list.map((c, i) => {
        const on = useIds.indexOf(c.id) !== -1;
        return '<div class="src-row' + (c.id === curId ? ' on' : '') + '" data-ch="' + esc(c.id) + '">' +
          '<span class="src-use' + (on ? ' on' : '') + '" data-use="' + esc(c.id) + '" title="勾选 = 投喂给「生成草稿」的章">' +
          (on ? '☑' : '☐') + '</span>' +
          '<span class="src-name">' + esc(c.title || ('第 ' + (i + 1) + ' 章')) + '</span>' +
          '<span class="src-chars">' + (c.chars ? fmt(c.chars) : '空') + '</span></div>';
      }).join('');
    }
    box.querySelectorAll('[data-ch]').forEach(el => {
      el.onclick = e => {
        /* ⚠ 走 `dataset`（项目惯例，DOM 桩也只有 dataset）；点勾选框不当成切章 */
        if (e && e.target && e.target.dataset && e.target.dataset.use) return;
        if (isDirty() && !confirm('当前章的改动还没保存，切走会丢——继续？')) return;
        curId = el.dataset.ch;
        renderList();
        selectCur();
      };
    });
    box.querySelectorAll('[data-use]').forEach(el => {
      el.onclick = e => {
        if (e && e.stopPropagation) e.stopPropagation();
        const id = el.dataset.use;
        const i = useIds.indexOf(id);
        if (i === -1) useIds.push(id); else useIds.splice(i, 1);
        renderList();
      };
    });
  }
  function renderEditor(title, text) {
    if ($('srcTitle')) $('srcTitle').value = title || '';
    if ($('srcText')) $('srcText').value = text || '';
    if ($('srcSave')) $('srcSave').disabled = !curId || busy;
    if ($('srcDel')) $('srcDel').disabled = !curId;
    if ($('srcDup')) $('srcDup').disabled = !curId;
    applyEditing();   // 只读/可编辑 + 【✎ 编辑】/【✔ 完成编辑】文字
    countChars();
  }
  function countChars() {
    const el = $('srcChars');
    if (el) {
      const n = (($('srcText') || {}).value || '').length;
      const max = OD.store.srcMaxChars();
      el.innerHTML = fmt(n) + ' / ' + fmt(max) + (n > max ? ' <span style="color:var(--danger)">超出上限，保存会被拒绝</span>' : '');
    }
  }
  /** **脏判据**（标题 + 正文都算）：只有玩家真改过才为真。
      ⚠ 基准由 `selectCur()` 在**载入时**写入（不是只在保存时）——见文件上方那条注释。 */
  const isDirty = () => !!curId && (((($('srcTitle') || {}).value || '') !== savedTitle) ||
    ((($('srcText') || {}).value || '') !== savedText));
  /** 编辑态 → DOM（只读/可编辑 + 按钮文字）——**唯一一处**，别在 renderEditor 与 setEditing 各写一份 */
  function applyEditing() {
    const on = editing && !!curId;
    const ti = $('srcTitle'), t = $('srcText'), btn = $('srcEdit');
    if (ti) { ti.disabled = !curId; ti.readOnly = !on; }
    if (t) { t.disabled = !curId; t.readOnly = !on; }
    if (btn) {
      btn.disabled = !curId;
      btn.textContent = on ? '✔ 完成编辑' : '✎ 编辑';
      btn.title = on ? '保存这一章的标题与文本，然后回到只读'
        : '这一章当前是只读的——点它才能编辑（防止手滑改掉/删掉原文）';
      if (on) btn.classList.add('primary'); else btn.classList.remove('primary');
    }
  }
  function setEditing(on) { editing = !!on; applyEditing(); }

  /* ---------------- 动作 ---------------- */
  function saveCur() {
    if (busy || !curId) return Promise.resolve(false);
    const title = ($('srcTitle') || {}).value || '';
    const text = ($('srcText') || {}).value || '';
    busy = true;
    return OD.store.srcPut(bookId, { id: curId, title: title, text: text, order: orderOf(curId) }).then(r => {
      busy = false;
      renderEditor(title, text);
      if (!r.ok) {
        const why = r.reason === 'toolong'
          ? ('这一章 ' + fmt(r.bytes) + '，超过单章上限 ' + fmt(r.limit) + '——请拆成两章')
          : (r.reason === 'no-service' ? '本机服务未运行——源文本必须写进项目内 worlds/，请双击 OpenDice.vbs'
          : (r.reason === 'quota' ? '磁盘写入被拒绝（配额/权限）' : '写入失败'));
        OD.ui.toast('⚠ 源文本没保存：' + why, 'warn');
      } else {
        savedTitle = title; savedText = text;   // 基准跟着更新（此后没改就不算脏）
        setEditing(false);                      // 「✔ 完成编辑」/「💾 保存本章」成功后回到只读
        OD.ui.toast('已保存《' + (title || '未命名章节') + '》 ' + fmt(r.bytes), 'ok');
        return load(bookId).then(() => true);
      }
      return false;
    });
  }
  const orderOf = id => { const i = list.findIndex(c => c.id === id); return i < 0 ? list.length + 1 : i + 1; };
  function newChapter() {
    if (isDirty() && !confirm('当前章的改动还没保存，切走会丢——继续？')) return Promise.resolve();
    const id = mkId();
    const n = list.length + 1;
    return OD.store.srcPut(bookId, { id: id, title: '第 ' + n + ' 章', text: '', order: n }).then(() => {
      curId = id;
      return load(bookId);
    });
  }
  function dupChapter() {
    if (!curId) return Promise.resolve();
    if (isDirty() && !confirm('当前章的改动还没保存，切走会丢——继续？')) return Promise.resolve();
    const src = list.find(c => c.id === curId) || {};
    const id = mkId();
    return OD.store.srcGet(bookId, curId).then(rec => OD.store.srcPut(bookId, {
      id: id, title: (src.title || '未命名') + '（副本）', text: rec ? rec.text : '', order: list.length + 1
    })).then(() => { curId = id; return load(bookId); });
  }
  function delChapter() {
    if (!curId) return Promise.resolve();
    const c = list.find(x => x.id === curId) || {};
    OD.ui.confirmDlg('删除章节', '删掉《' + esc(c.title || curId) + '》（' + fmt(c.chars || 0) + '）？此操作不可恢复。', () => {
      OD.store.srcDel(bookId, curId).then(() => { curId = ''; return load(bookId); });
    }, '删除');
  }
  /** 给「🤖 生成草稿」用：拿勾选章的**正文** → 交给唯一真源做截断 */
  function buildBlock(opts) {
    const want = useIds.length ? list.filter(c => useIds.indexOf(c.id) !== -1) : list;
    if (!want.length) return Promise.resolve(OD.buildSourceBlock([], opts));
    return want.reduce((p, meta) => p.then(acc => OD.store.srcGet(bookId, meta.id)
      .then(rec => { if (rec && String(rec.text || '').trim()) acc.push({ id: rec.id, title: rec.title, text: rec.text }); return acc; })
      .catch(() => acc)),      // `gr139`：同样**单章失败不拖垮整本**（文件后端缺一章就是 404）
      Promise.resolve([])).then(chs => {
      chs.sort((a, b) => orderOf(a.id) - orderOf(b.id));
      return OD.buildSourceBlock(chs, opts);
    });
  }
  /** **导入文本文件**（2026-09-26 用户：「导入某段文本时（MD、TXT、docx 等文本文件），
      默认算作一章节，也就是导入默认是新建章节 + 文本内容粘贴进去」）——
      每个文件 = **新建一章**（标题取文件名去扩展名），可一次多选（文件对话框 + 拖拽）。
      ⚠ 拆成"纯逻辑"与"读文件"两层：importTexts([{name,text,enc}]) 是纯逻辑（**可单测**），
      importFiles(FileList) 只负责把文件读成文本再交给它。
      ⚠ 超过单章上限的文件**跳过并如实报数**（不静默截断，也不留半章）。
      ⚠ 2026-10-30（用户：「导入文件按钮…不能识别MD文件」）：以前把"写失败 / 没服务 / 读失败"
        全吞成一句「没有可导入的文本（空文件？）」⇒ 玩家以为 md 没被识别。现在**逐类如实报**。 */
  function importTexts(items) {
    const arr = (items || []).filter(Boolean);
    const blank = arr.filter(x => !String(x.text || '').trim()).map(x => String(x.name || '未命名文件'));
    const list2 = arr.filter(x => String(x.text || '').trim());
    if (!list2.length) return Promise.resolve({ ok: true, added: 0, skipped: [], failed: [], empty: blank });
    let order = list.length;
    const skipped = [], failed = [], gbk = [];
    return list2.reduce((p, it) => p.then(acc => {
      /* 正文去掉 BOM（Windows 记事本/某些编辑器会写）——留着它就是正文第一个字符，看着像乱码 */
      const text = String(it.text || '').replace(/^\uFEFF/, '');
      /* 标题规则：文件名去扩展名 + 去掉开头的序号（`02 第1章：…md` → `第1章：…`）——
         玩家从磁盘拖进来的文件多半带 `01/02` 前缀，留着很难看。 */
      const title = String(it.name || '').replace(/\.(md|markdown|mdown|mkd|txt|text)$/i, '')
        .replace(/^\s*\d+[\s._-]*/, '').slice(0, 80) || ('第 ' + (order + 1) + ' 章');
      if (text.length > OD.store.srcMaxChars()) { skipped.push({ name: title, chars: text.length }); return acc; }
      order++;
      if (it.enc === 'gbk') gbk.push(title);
      return OD.store.srcPut(bookId, { id: mkId(), title: title, text: text, order: order })
        .then(r => {
          if (r && r.ok) acc.added++;
          else { acc.ok = false; failed.push({ name: title, reason: (r && r.reason) || 'error' }); }
          return acc;
        })
        .catch(e => { acc.ok = false; failed.push({ name: title, reason: 'error' }); return acc; });
    }), Promise.resolve({ ok: true, added: 0 })).then(acc => {
      const out = { ok: acc.ok, added: acc.added, skipped: skipped, failed: failed, empty: blank, gbk: gbk };
      if (!acc.added && !skipped.length) return out;
      return load(bookId).then(() => out);
    });
  }
  /** 字节 → 文本：**认编码**。中文 Windows 上不少 .md/.txt 是 GBK 存的，
      原来一律 `readAsText(f)`（UTF-8）⇒ 满屏 U+FFFD ⇒ 玩家说"不认我的 md"。
      顺序：BOM（UTF-8 / UTF-16LE / UTF-16BE）→ UTF-8 严格 → GB18030 → UTF-8 宽松。 */
  function decodeBytes(buf) {
    const u8 = (buf instanceof Uint8Array) ? buf : new Uint8Array(buf || []);
    const TD = (typeof TextDecoder === 'function') ? TextDecoder : null;
    if (!TD) return { text: String(buf || ''), enc: 'raw' };
    try {
      if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return { text: new TD('utf-8').decode(u8.subarray(3)), enc: 'utf-8' };
      if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return { text: new TD('utf-16le').decode(u8.subarray(2)), enc: 'utf-16le' };
      if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return { text: new TD('utf-16be').decode(u8.subarray(2)), enc: 'utf-16be' };
    } catch (e) { /* 极端环境不支持这些编码 ⇒ 落到下面 */ }
    try { return { text: new TD('utf-8', { fatal: true }).decode(u8), enc: 'utf-8' }; }
    catch (e) {
      try { return { text: new TD('gb18030').decode(u8), enc: 'gbk' }; }
      catch (e2) { try { return { text: new TD('utf-8').decode(u8), enc: 'utf-8?' }; } catch (e3) { return { text: '', enc: 'unknown' }; } }
    }
  }
  function importFiles(files) {
    const arr = Array.prototype.slice.call(files || []);
    if (!arr.length) return Promise.resolve({ ok: true, added: 0, skipped: [], failed: [] });
    const read1 = f => new Promise(res => {
      let fr;
      try { fr = new FileReader(); } catch (e) { res({ name: f && f.name, error: 'read' }); return; }
      fr.onload = () => {
        try {
          const r = (fr.result instanceof ArrayBuffer) ? decodeBytes(fr.result) : { text: String(fr.result || ''), enc: 'text' };
          res({ name: (f && f.name) || '未命名文件', text: r.text, enc: r.enc });
        } catch (e) { res({ name: (f && f.name) || '未命名文件', error: 'decode' }); }
      };
      fr.onerror = () => res({ name: (f && f.name) || '未命名文件', error: 'read' });
      try { fr.readAsArrayBuffer(f); }            // 先按字节读（要认编码）
      catch (e) { try { fr.readAsText(f); } catch (e2) { res({ name: (f && f.name) || '未命名文件', error: 'read' }); } }
    });
    return Promise.all(arr.map(read1)).then(rows => {
      const bad = rows.filter(r => r && r.error);
      return importTexts(rows.filter(r => r && !r.error)).then(rep => {
        if (bad.length) {
          rep.failed = (rep.failed || []).concat(bad.map(b => ({ name: b.name || '未命名文件', reason: b.error })));
          rep.ok = false;
        }
        return rep;
      });
    });
  }
  /** 失败原因 → 人话（导入结果提示用） */
  const reasonText = r => ({ 'no-service': '本机服务未运行', toolong: '超单章上限', quota: '磁盘写入被拒', read: '读文件失败', decode: '解码失败', error: '写入失败' }[r] || r || '写入失败');
  /** 导入结果 → 一句**说得清**的话（2026-10-30：不再用「空文件？」冒充所有失败） */
  function importSummary(r) {
    const sk = (r && r.skipped) || [], fa = (r && r.failed) || [], em = (r && r.empty) || [], gb = (r && r.gbk) || [];
    const added = (r && r.added) || 0;
    if (!added && !sk.length && !fa.length && !em.length) return { text: '没有选中文件', kind: 'warn' };
    if (!added && fa.length) {
      const ns = fa.some(f => f.reason === 'no-service') || (OD.store.srcBackendName && OD.store.srcBackendName() === 'memory');
      return ns
        ? { text: '没导入：本机服务未运行，文件写不进 worlds/（不是文件的问题）。先双击 OpenDice.vbs 启动服务，再刷新本页。', kind: 'warn' }
        : { text: '没导入：' + fa.length + ' 个文件写入失败（' + fa.map(f => f.name + '：' + reasonText(f.reason)).join('、') + '）', kind: 'warn' };
    }
    let t = '已导入 ' + added + ' 章';
    if (sk.length) t += '；跳过 ' + sk.length + ' 个超单章上限的（' + sk.map(x => x.name).join('、') + '）';
    if (fa.length) t += '；' + fa.length + ' 个没写进去（' + fa.map(f => f.name + '：' + reasonText(f.reason)).join('、') + '）';
    if (em.length) t += '；' + em.length + ' 个是空文件（' + em.join('、') + '）';
    if (gb.length) t += '；' + gb.length + ' 个按 GBK 解码（不是 UTF-8）';
    return { text: t, kind: (sk.length || fa.length || em.length) ? 'warn' : 'ok' };
  }
  /** **给别的页面用**：按书 id 取源文本块（管理页的「🤖 生成草稿」从那边点）。
      勾选状态只对"当前正在看的那本书"有效；别的书一律**全部章节**参与（避免用错书上的勾选）。
      ⚠ 2026-09-26（`gr139`）：单章读失败**不能 reject 整条链** —— 文件后端里缺一个 `.md` 就是 HTTP 404
      ⇒ `srcFetch` 抛错 ⇒ 调用方那个 `try/catch` 会把 `chunks` 一起清成 null（`gr138` 真机：
      弹层连「📄 源文本…」那一行都没画出来 ⇒ 说明就是这里在抛）。 */
  function buildBlockFor(targetId, opts) {
    const id = String(targetId || '');
    if (id === bookId) return buildBlock(opts);
    return OD.store.srcList(id).then(rows => {
      if (!rows.length) return OD.buildSourceBlock([], opts);
      return rows.reduce((p, meta) => p.then(acc => OD.store.srcGet(id, meta.id)
        .then(rec => { if (rec && String(rec.text || '').trim()) acc.push({ id: rec.id, title: rec.title, text: rec.text }); return acc; })
        .catch(() => acc)),
        Promise.resolve([])).then(chs => OD.buildSourceBlock(chs, opts));
    });
  }
  /** **生成前提体检**（2026-09-26 用户第 1 项）：「冒险设定」类 LLM 草稿必须
      **源剧本文本非空 且 至少一章 ≥ `OD.store.srcMinChapter()` 字** 才允许发起。
      只读 `srcList` 的元数据（`chars`），**不拉正文**（省流量、也避免为了判门槛而把整本模组读进内存）。
      返回 `{ ok, count, chars, max, need }`——`ok:false` 时调用方要**说清差在哪**（别只弹"不能生成"）。 */
  function statsFor(targetId) {
    const id = String(targetId || '');
    const need = (OD.store.srcMinChapter ? OD.store.srcMinChapter() : 200);
    return OD.store.srcList(id).then(rows => {
      const chars = (rows || []).reduce((s, c) => s + (c.chars || 0), 0);
      const max = (rows || []).reduce((m, c) => Math.max(m, c.chars || 0), 0);
      return { ok: (rows || []).length > 0 && max >= need, count: (rows || []).length, chars: chars, max: max, need: need };
    }).catch(() => ({ ok: false, count: 0, chars: 0, max: 0, need: need }));
  }

  function bind() {
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on('srcNew', newChapter);
    on('srcDup', dupChapter);
    on('srcDel', delChapter);
    on('srcSave', saveCur);
    /* 2026-09-26 用户第 2 项：「删掉『↻ 重新探测本机文件』按钮」——连同它的处理器一起删
       （`load()` 每次都真重探，刷新本页等价于原来那个按钮）。
       `OD.store.srcReprobe` / `srcFileList` / `srcFileBooks` 仍保留在 store 层（`load()` 与诊断提示在用）。 */
    /* ⤒ 导入文件（每文件 = 新建一章，可多选）；input 每次清空 value ⇒ 同一个文件能再导一次 */
    on('srcImp', () => {
      /* 2026-10-30：没连上本机服务时**先说清原因**——以前会走完 FileReader 再弹「空文件？」，
         玩家看到的就是"它不认我的 md"（其实是根本写不进 worlds/）。 */
      const be = OD.store.srcBackendName ? OD.store.srcBackendName() : 'unknown';
      if (be === 'memory') {
        OD.ui.toast('没连上本机服务：导入要写进 worlds/，现在导了也存不下来。先双击 OpenDice.vbs 启动服务，再刷新本页。', 'warn');
        return;
      }
      const f = $('srcImpFile'); if (f) f.click();
    });
    /* W5-15：整本文件夹导入。浏览器 FileList 会带 webkitRelativePath；
       只收 .md/.txt（图片等不进章节），按相对路径排序后每文件 = 一章。 */
    on('srcImpDir', () => {
      const be = OD.store.srcBackendName ? OD.store.srcBackendName() : 'unknown';
      if (be === 'memory') {
        OD.ui.toast('没连上本机服务：导入要写进 worlds/，现在导了也存不下来。先双击 OpenDice.vbs 启动服务，再刷新本页。', 'warn');
        return;
      }
      const f = $('srcImpDirFile'); if (f) f.click();
    });
    const dirInp = $('srcImpDirFile');
    if (dirInp) dirInp.onchange = () => {
      const all = Array.prototype.slice.call(dirInp.files || []);
      dirInp.value = '';
      const pick = all.filter(f => /\.(md|markdown|mdown|mkd|txt|text)$/i.test((f && f.name) || ''))
        .sort((a, b) => String((a && a.webkitRelativePath) || a.name).localeCompare(String((b && b.webkitRelativePath) || b.name), 'zh'));
      if (!pick.length) { OD.ui.toast('文件夹里没有 .md/.txt 文本（已忽略其它文件）', 'warn'); return; }
      importFiles(pick).then(r => {
        const s = importSummary(r);
        const ignored = all.length - pick.length;
        OD.ui.toast(s.text + (ignored ? '；忽略 ' + ignored + ' 个非文本文件' : ''), s.kind);
      }).catch(() => OD.ui.toast('导入失败：读文件夹时出错', 'warn'));
    };
    /* W5-17：整本书 .odpack（校验/解包/导入由 content-pack.js 做；这里只管选文件与刷新）。 */
    on('srcPack', () => {
      const be = OD.store.srcBackendName ? OD.store.srcBackendName() : 'unknown';
      if (be === 'memory') {
        OD.ui.toast('没连上本机服务：.odpack 要写 worlds/ 并导入书库，先启动服务再试。', 'warn');
        return;
      }
      if (!OD.contentPack) { OD.ui.toast('导入器未加载（content-pack.js）', 'warn'); return; }
      const f = $('srcPackFile'); if (f) f.click();
    });
    const packInp = $('srcPackFile');
    if (packInp) packInp.onchange = () => {
      const f = (packInp.files || [])[0];
      packInp.value = '';
      if (!f) return;
      OD.contentPack.installFile(f).then(r => {
        OD.ui.toast('已导入《' + r.name + '》：' + r.chapters + ' 章' + (r.replaced ? '（覆盖同名书）' : ''), 'ok');
        const sel = $('swBookSel');
        if (sel) sel.value = r.id;
        if (OD.panelScriptworld && OD.panelScriptworld.refresh) OD.panelScriptworld.refresh();
      }).catch(e => OD.ui.toast('导入 .odpack 失败：' + ((e && e.message) || e), 'warn'));
    };
    const inp = $('srcImpFile');
    if (inp) inp.onchange = () => {
      /* ⚠⚠ 2026-09-26 用户第 3 项真机 bug：「选中文件后显示『没有可导入的文本（空文件？）』，但文件不为空」。
         根因：`inp.value = ''` **在** `importFiles(files)` **之前**执行——而 `input.files` 是**活对象**，
         清空 value 会**同时清空那个 FileList** ⇒ 真正读到的文件数恒为 0（永远报"空文件"）。
         ⇒ 先把它**拷成普通数组**（副本不再受 value 影响），再清空 value。 */
      const files = Array.prototype.slice.call(inp.files || []);
      inp.value = '';
      importFiles(files).then(r => {
        const s = importSummary(r);
        OD.ui.toast(s.text, s.kind);
      }).catch(() => OD.ui.toast('导入失败：读文件时出错（换一个文件试试）', 'warn'));
    };
    /* **拖拽批量导入**（2026-10-30）：文件对话框一次多选没问题，但拖进来更顺手——
       章节列表 / 正文框都接；拖 .md/.txt 直接成为新章节。 */
    ['srcList', 'srcText'].forEach(id => {
      const el = $(id);
      if (!el) return;
      const side = () => $('srcList');
      const mark = on => { const s = side(); if (s && s.classList) s.classList.toggle('drop-on', !!on); };
      el.ondragover = e => { if (!e || !e.dataTransfer) return; e.preventDefault(); mark(true); };
      el.ondragleave = () => mark(false);
      el.ondrop = e => {
        if (!e || !e.dataTransfer) return;
        e.preventDefault();
        mark(false);
        const files = Array.prototype.slice.call(e.dataTransfer.files || []);
        if (!files.length) return;
        importFiles(files).then(r => { const s = importSummary(r); OD.ui.toast(s.text, s.kind); })
          .catch(() => OD.ui.toast('导入失败：读文件时出错', 'warn'));
      };
    });
    /* 2026-10-30：警示条上的一键启动（拉本机服务；连上后自动刷新，书和章节就回来了） */
    on('srcWarnStart', () => {
      if (OD.serviceUi && OD.serviceUi.startAndReload) { OD.ui.toast('正在拉起本机服务…连上后会自动刷新本页', 'ok'); OD.serviceUi.startAndReload(); }
      else OD.ui.toast('请双击项目根目录的 OpenDice.vbs 启动本机服务，然后刷新本页（F5）', 'warn');
    });
    /* 【✎ 编辑】/【✔ 完成编辑】（2026-09-28 用户：「正常无法编辑，只读。按了按钮才能编辑」
       「【完成编辑】将单独保存这一章节文本」）——完成编辑 = 与「💾 保存本章」同一个动作。 */
    on('srcEdit', () => {
      if (!curId) { OD.ui.toast('先选一章', 'warn'); return; }
      if (editing) { saveCur(); return; }
      setEditing(true);
      const t = $('srcText');
      if (t && t.focus) t.focus();
    });
    const t = $('srcText');
    if (t) t.oninput = countChars;
  }

  return { load, save: saveCur, buildBlock, buildBlockFor, chunksFor, statsFor, newChapter, delChapter, dupChapter, bind,
    importTexts, importFiles, importSummary, decodeBytes, paintWarn,
    // 测试缝（DOM 桩不模拟输入/点击）
    /* 2026-09-28：脏判据对外可见（冒险书页的「💾 保存本页改动」要把脏章一起落盘） */
    isDirty: isDirty,
    _state: () => ({ bookId: bookId, curId: curId, useIds: useIds.slice(), list: list.slice(), editing: editing,
      savedText: savedText, savedTitle: savedTitle }),
    _setEditing: setEditing,
    _setUse: ids => { useIds = (ids || []).slice(); renderList(); },
    _render: () => { renderList(); return selectCur(); } };
})();
