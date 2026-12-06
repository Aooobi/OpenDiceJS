/* ============================================================
   panel-book-admin.js · 「书」管理页（2026-09-25 用户拍板：合成一个列表）
   ----------------------------------------------------------------------------
   来历：原先是**两个子页**（剧本管理 / 世界书管理）——
     2026-09-24 用户第 3 项：「剧本模块的编辑不够直观，应该单独给子页面，管理、编辑增删改查都要有……
     怪物、物品等加入世界书的需要分别给每个独立世界书配比」，真机二次反馈「应该是那种能够开启独立子界面的」；
     2026-09-25 用户拍板「剧本和世界书合为一个」之后，两个子页就成了"一个东西两个入口"（用户：
     「剧本已经并进世界书，但管理页还留着两个子页」）⇒ 本页改成**单一「书」列表**。

   布局：左栏 = 所有可见的书（`OD.store.visibleBooks()`：真书 ∪ 由剧本派生的书），右栏 = 富详情：
     · 头部：名称 / id / 来源徽章（自建/内置 · 原剧本派生）/ 统计（词条/地点/人物/章节/池）
     · 操作条：✎ 编辑词条 · ⧉ 复制 · ⤓ 导出 · 🔗 合并到这本… · 🤖 生成草稿 · 🗑 删除｜↺ 重置为内置
     · 词条预览（前 6 条 + 总数）
     · **配比区**（每本书都有）：怪物池 / 物品池内联在详情里（可搜索、可勾选、可保存）
   页脚：◂ 返回冒险书 · ＋ 新建书 · ＋ 新建剧本（章节化）· ⤒ 导入 JSON

   ⚠ **落库层口径（本页最容易出错的地方）**：一本书写在哪儿，就写回哪儿 ——
     · id 在 `getAllWorldbooks()` 里 = **真书** → `saveUserBook`（`worlds/` 用户层，覆盖同名内置）；
     · 否则它是**由剧本派生的书**（章节化的深水城：龙金劫、酒馆斗殴…）→ 写**剧本层** `saveUserScript`，
       字段映射：词条 = `llm.entries`、怪物池 = `llm.pool`、物品池/剧情道具 = `llm.itemPool`/`llm.questItemIdeas`。
     不能图省事一律 `saveUserBook`：那会用一份**静态快照**把派生书顶掉（`getAllBooks` 真书优先），
     章节化依赖的 `regions`/`npcs` 实体表随之变成死数据（`entitiesOfChapter`/`verifyChapters` 当场失效）。

   数据层一律走 `OD.store`（`newScript` / `newWorldbook` / `duplicateScript` / `duplicateWorldbook` /
   `exportEntry` / `importEntry` / `deleteUserScript` / `deleteUserWorldbook` / `hasUserCopy` / `mergeBooks`），
   本文件**只做渲染与交互**（store 不碰 DOM）。
   ============================================================ */
var OD = window.OD || {};

OD.bookAdmin = (function () {
  const $ = id => document.getElementById(id);
  const esc = OD.ui.esc;
  /* 2026-11-15 W7：原文「全面隐藏 MOD」——开关关闭时不再渲染 MOD 集合段/指路文案；
     数据层与老档字段保留（modPacks 仍可读，只是没有入口）。 */
  const MOD_ON = !OD.FEATURES || OD.FEATURES.mod !== false;
  /* 单一列表（2026-09-25）。保留 `CFG.books` 这层对象，只是为了不改下面满篇的 `cfg.xxx` 取值。
     ⚠ 2026-09-26：`panel-books` **已并入冒险书页**（用户：「点进一个冒险书直接就展示就行了」）
     ⇒ `panel` 指到 `scriptworld`；`list`/`detail`/`count` 的 id **原样保留**（它们现在住在冒险书页里，
       所以本文件的渲染逻辑与既有回归断言一行不用改）。`add`/`back` 两个按钮已退役（bindFooter 有 if 保护）。 */
  const CFG = {
    books: { panel: 'scriptworld', list: 'bkList', detail: 'bkDetail', count: 'bkCount', back: 'btnBkBack', add: 'btnBkNew', addScript: 'btnBkNewScript', imp: 'btnBkImport', file: 'bkImportFile' }
  };
  const cfg = CFG.books;
  /** 当前选中书**所在的层**：`script` = 剧本派生（写剧本层）/ `worldbook` = 真书（写 worlds/）。
      沿用老代码里 `kind === 'script' ? …` 的判断口径 ⇒ 草稿、编辑器、删除、复制那些判断一行不用改。 */
  let kind = 'worldbook';
  let selId = null;        // 当前选中的书 id（单一列表，不再每页各记一个）
  /* 配比编辑态（按书 id 缓存），避免每次重画都丢勾选 */
  const poolState = {};   // ⚠ 已废弃（`gr134`）：改成 `poolUi`（数据不再缓存 + 勾选即落库），只留这一行提醒别再用

  const isRealBook = id => !!(id && OD.store.getAllWorldbooks().some(w => w.id === id));
  const layerOf = id => isRealBook(id) ? 'worldbook' : 'script';
  /** 选中书的**落库对象**（真书 → 世界书；派生书 → 老剧本）：操作条、字段映射、导出都对着它做 */
  const objectOf = b => {
    if (!b) return null;
    const all = isRealBook(b.id) ? OD.store.getAllWorldbooks() : OD.store.getAllScripts();
    return all.find(x => x.id === b.id) || b;
  };
  /** 词条：书口径统一（派生书的 `entries` 就是剧本 `llm.entries` 的投影，见 `OD.bookOfScript`） */
  const entriesOf = b => ((b && b.entries) || []);

  /* ---------------- 写盘口径（2026-09-26 `gr122`）----------------
     真机症状：「**采纳并保存按钮失效了**——清空全部词条、用 LLM 生成草稿，保存完还是只有 12 个词条」。
     根因不止一个，这里一次收口：
       ① `store.saveUserScript/saveUserWorldbook` 原来是**静默 write**（写满只 console.warn）
          ⇒ 面板照着草稿对象 toast「已采纳 +N 条」，其实一个字都没落盘 ⇒ 看起来就是"按钮失效"。
          现在它们返回 `{ok, reason, bytes}`，本文件的**每一处写盘都必须检查**。
       ② toast 不能拿**草稿的数字**报账，要**从库里读回来**报账（写进去没有，用户一眼能核）。
       ③ 派生书（章节化）必须写回**剧本层**——写错层会把它变成静态真书（实体表/章节化全失效）。 */
  /** 把 `work` 写回这本书**本来那一层**；失败已 toast，返回 `{ok, reason, bytes}` */
  function writeBookLayer(layer, work) {
    const r = (layer === 'script' ? OD.store.saveUserScript(work) : OD.store.saveUserBook(work)) || { ok: true };
    if (!r.ok) OD.ui.toast(OD.store.bookWriteMsg(r), 'warn');
    return r;
  }
  /** 从库里**读回**的真实词条数（toast 用它报账，而不是拿草稿长度自说自话） */
  function entriesCountOf(id) {
    const b = OD.store.findBook(id);
    return b ? ((b.entries || []).length) : -1;   // -1 = 这本书读不回来了（写失败/被删）
  }
  /** 页内编辑器正开着**这本书**、且草稿是脏的 ⇒ 本页**不要**直接写库：
      两边都会写同一本书，先写的那份会被后写的那份整份覆盖（"刚清的词条又回来了"）。 */
  function editorBusy(it) {
    const be = OD.bookEditor;
    if (!be || !be.isDirty || !be.workId) return false;
    if (!be.isDirty() || be.workId() !== it.id) return false;
    OD.ui.toast('页内「✎ 编辑词条」里还有没保存的改动：先点它的「💾 保存词条」（或「收起」放弃）再回来，' +
      '否则两边会互相覆盖', 'warn');
    return true;
  }
  /** 本页写库成功后：**让页内编辑器重读**（否则它的旧草稿会把刚写的覆盖掉） */
  function syncEditor(it) {
    if (OD.bookEditor && OD.bookEditor.reload && OD.bookEditor.workId && OD.bookEditor.workId() === it.id) {
      OD.bookEditor.reload();
    }
  }
  /** 报告"写进去没有"的一句话（成功用；失败走 `bookWriteMsg`）——
      ⚠ **从库里读回来报账**，不拿草稿长度自说自话（真机"按钮失效"就是被"照着草稿报成功"骗的）。 */
  const savedMsg = (id, before, extra) => '已采纳并保存：库里现在 ' + entriesCountOf(id) + ' 条词条' +
    (before >= 0 ? '（改前 ' + before + ' 条）' : '') + (extra ? ' · ' + extra : '');

  /* ---------------- 🧩 修复区域（2026-09-26 真机：地点 0 / 81 个人物全未归属） ----------------
  /* ---------------- 人物归位（2026-09-26 `gr128` 从「🧩 修复区域」里抽出来的**唯一一份**） ----------------
     用途：**采纳全量生成的结果之后**，把书里那些 `npc.region` 为空/悬空的人物按新区域表归位
     （清空词条再生成的档不会用到它；但"只补了区域、老人物还在"的档需要它 —— 用户口径：
     「区域 + **人物分配区域**」是同一份产出的两半）。
     两级判据（确定性优先）：
       ① **实体表直查** `book.npcs[].region` —— NPC 归属的权威字段；
       ② 松引用解析 `OD.resolveRegionRef(ref, list, hint=角色文案+正文)`：
          `npc.region → npc.role → 正文前 60 字 → 名字`（"打哈欠传送门的常驻竖琴手"靠 role 文案命中）。
     返回 `{fixed, byEntity, byRole, unsure[]}`；**就地修改传入的 entries**（调用方负责落库）。 */
  function attributeNpcs(entries, regionList, entNpcs) {
    const list = (regionList || []).filter(r => r && r.id);
    const entRegion = {};
    (entNpcs || []).forEach(n => { if (n && n.id && n.region && list.some(r => r.id === n.region)) entRegion[n.id] = n.region; });
    let fixed = 0, byEntity = 0, byRole = 0;
    const unsure = [];
    (entries || []).forEach(e => {
      if (!e || e.type !== 'npc') return;
      const npc = (e.npc = e.npc || {});
      if (npc.region && list.some(r => r.id === npc.region)) return;      // 已经对的不动
      if (entRegion[e.id]) { npc.region = entRegion[e.id]; fixed++; byEntity++; return; }
      const body = String(e.content || '').slice(0, 60);
      const hint = [npc.role, body].filter(Boolean).join(' ');
      const refs = [npc.region, npc.role, body, e.name];
      for (let i = 0; i < refs.length; i++) {
        if (!refs[i]) continue;
        const hit = OD.resolveRegionRef(refs[i], list, hint);
        if (!hit || !hit.id) continue;
        if (hit.how === 'role') byRole++;
        npc.region = hit.id; fixed++; return;
      }
      unsure.push(e.name);
    });
    return { fixed: fixed, byEntity: byEntity, byRole: byRole, unsure: unsure };
  }
  /** 按**这本书现在的区域表**把人物归位并落库（采纳全量生成后会自动调一次；也作真机自检缝） */
  function attributeBookNpcs(id) {
    const it = OD.store.findBook(id);
    if (!it) return null;
    const layer = layerOf(id);
    const obj = objectOf(it) || it;
    const work = JSON.parse(JSON.stringify(obj));
    delete work.source;
    const es = (layer === 'script' ? ((work.llm && work.llm.entries) || []) : (work.entries || []));
    const list = es.filter(e => e && e.type === 'region' && e.id).map(e => ({ id: e.id, name: e.name }));
    const rep = attributeNpcs(es, list, (it.npcs || obj.npcs || []));
    if (!rep.fixed) return rep;
    if (!writeBookLayer(layer, work).ok) return null;
    syncEditor(it);
    return rep;
  }
  /** W5-10：统计缓存（按 id + 各列表长度；只缓存计数，不会因改名失效——计数不变）。 */
  const statCache = new Map();
  /** 一行/详情头部的统计（地点/人物走现算的合并层，与建团看到的是同一份） */
  const statOf = b => {
    const ck = [b && b.id, (b && b.entries || []).length, (b && b.chapters || []).length,
      (b && b.npcs || []).length, (b && b.regions || []).length,
      (b && b.monsterPool || []).length, (b && b.itemPool || []).length, b && b.script, b && b.worldbook].join('|');
    if (statCache.has(ck)) return statCache.get(ck);
    const sc = OD.scriptOfBook(b);
    const regs = OD.extractScriptRegions(sc, b);
    const npcs = OD.extractScriptNpcs(sc, b);
    const rid = new Set(regs.map(r => r && r.id).filter(Boolean));
    /* 2026-09-25 用户：「这种没写所属区域的，是真没写吗？能不能直接表在冒险书管理界面」——
       **书里**没写 `region`、或写了指向不存在区域的**人物条数**：这批是用户能去修的。
       ⚠ 建团时告警里那些 `ai-npc-*`（LLM 现编、只存在档案里）**不在书里**，这里数不到——
       它们由建团流程按"人数最少的区域"落位，不需要用户逐条填。 */
    const bad = npcs.filter(n => !n || !n.region || !rid.has(n.region)).length;
    const out = {
      entries: entriesOf(b).length,
      regions: regs.length,
      npcs: npcs.length,
      npcBad: bad,
      chapters: ((b && b.chapters) || []).length,
      mons: ((b && b.monsterPool) || []).length,
      items: ((b && b.itemPool) || []).length
    };
    if (statCache.size > 300) statCache.clear();
    statCache.set(ck, out);
    return out;
  };

  /* ---------------- 渲染 ---------------- */
  /* ---------------- 🧑 人物属性（2026-09-28 `gr168` 用户第 4 条） ----------------
     用户：「这个肯定要个新面板，正好展示 NPC 详细信息」+「记得按钮醒目」。
     面板 = 身份一览（种族/分支 · 职业/子职业 · 等级 · 分量）+ **本地派生**的六属性/HP/AC/攻击/CR
     + 来源徽章（词表 / LLM / 待补）+ 「🧠 一键补全人物身份」（封闭词表、批 8 人、**一次性写进书**）。 */
  const NPC_TIER_ZH = { weak: '弱单位', support: '配角', main: '要人', boss: '头目' };
  function npcAttrHtml(it) {
    const obj = objectOf(it) || it;
    const roster = OD.npcRosterOf(obj);
    let nRole = 0, nLlm = 0, nBlock = 0, nFlat = 0;
    const cards = roster.map(r => {
      const ch = (r.npc.chapters && r.npc.chapters.length) ? Math.min.apply(null, r.npc.chapters) : 1;
      const c = OD.npcCardOf(r.npc, { chapter: ch, level: 8 });
      if (c.src === 'LLM') nLlm++; else if (c.src === '词表') nRole++;
      if (c.hasBlock) nBlock++;
      const sc = c.scores;
      if ([sc.str, sc.dex, sc.con, sc.int, sc.wis, sc.cha].every(v => v === 10)) nFlat++;
      const badge = c.src === 'LLM' ? '<span class="tag gold-tag">LLM</span>'
        : (c.src === '词表' ? '<span class="tag">词表</span>' : '<span class="tag" style="color:var(--danger)">待补</span>');
      const ident = (c.race || '?') + (c.subrace ? '·' + c.subrace : '') + ' / ' +
        (c.cls ? c.cls + (c.subclass ? '·' + c.subclass : '') : '（无职业）');
      return '<div class="bk-npc">' +
        '<div class="bk-npc-h"><b>' + esc(c.name) + '</b>' + badge +
          '<span class="hint">' + esc(String(c.role || '').slice(0, 18)) + '</span></div>' +
        '<div class="bk-npc-i">' + esc(ident) + ' · <b>Lv' + c.level + '</b>' +
          (c.tier ? '（' + (NPC_TIER_ZH[c.tier] || c.tier) + '）' : '') + ' · CR ' + (c.cr || '?') +
          (c.hasBlock ? ' <span class="hint">· HP/AC 用模组原值</span>' : '') + '</div>' +
        '<div class="bk-npc-s">力 ' + sc.str + ' 敏 ' + sc.dex + ' 体 ' + sc.con + ' 智 ' + sc.int + ' 感 ' + sc.wis + ' 魅 ' + sc.cha +
          '　HP ' + c.hp + ' · AC ' + c.ac + ' · 攻 +' + c.atk + ' · ' + esc(String(c.dmg || '')) + '</div>' +
        (c.note ? '<div class="hint">' + esc(c.note) + '</div>' : '') + '</div>';
    });
    const need = roster.length - nLlm - nRole;
    return '<div class="bk-sec">🧑 人物属性 <b>' + roster.length + '</b> 人' +
      ' <span class="hint">身份（种族/职业/等级）由 LLM <b>一次性补进书</b>；属性/HP/AC/法术由本地按「共用一套数据」派生，<b>不落库</b></span></div>' +
      '<div class="pvtext" style="color:var(--text-sub)">词表命中 <b>' + nRole + '</b> · LLM 已补 <b>' + nLlm +
        '</b> · 待补 <b>' + need + '</b> · 模组自带战斗数值 <b>' + nBlock + '</b> 人' +
        (nFlat ? ' · <span style="color:var(--danger)">⚠ 六属性全 10 的 <b>' + nFlat + '</b> 人</span>' : '') + '</div>' +
      '<div class="bk-npcops">' +
        (OD.llm && OD.llm.enabled()
          ? '<button class="pvbtn npcgo" data-npcid="1" title="只补还没身份的人（已有身份的跳过）；批 8 人一次请求，请求/回执全文打在服务端控制台">🧠 一键补全人物身份</button>' +
            '<button class="pvbtn" data-npcid="all" title="连已有身份的也重做一遍（token 翻倍）">♻ 强制全部重跑</button>'
          : '<span class="pvtext" style="color:var(--text-dim)">需先在「设置 → LLM」填 API Key（无 Key 不显示假按钮）</span>') +
      '</div>' +
      '<div class="bk-npclist">' + (cards.join('') || '<div class="pvtext">（这本书里没有人物）</div>') + '</div>';
  }
  function bindNpcAttr(it) {
    const box = $(cfg.detail);
    if (!box) return;
    box.querySelectorAll('[data-npcid]').forEach(el => {
      el.onclick = () => runNpcIdentify(it, el.dataset.npcid === 'all');
    });
  }
  /** 补身份：**先确认再花钱** → 批量请求 → 写回"书本来那一层"。
      写盘口径与配比/遭遇组完全一致（真书 → `worlds/`；派生书 → 剧本层）；
      ⚠ 数值不参与落盘（只有身份字段进书），所以重跑不会让 NPC 数值漂移。 */
  async function runNpcIdentify(it, force) {
    if (!OD.llmIdentifyNpcs) { OD.ui.toast('LLM 身份接口未加载', 'warn'); return; }
    if (!OD.llm.enabled()) { OD.ui.toast('未配置 API Key：设置 → LLM', 'warn'); return; }
    if (editorBusy(it)) return;
    const base = JSON.parse(JSON.stringify(objectOf(it) || it));
    delete base.source; delete base.derivedFromScript;
    const roster = OD.npcRosterOf(base);
    const todo = force ? roster.length : roster.filter(r => !(r.npc && (r.npc.cls || r.npc.idSrc === 'llm'))).length;
    if (!todo) { OD.ui.toast('所有人都已经有身份了（要重做请点「♻ 强制全部重跑」）', 'ok'); return; }
    const estK = Math.round((todo * 280 + Math.ceil(todo / 8) * 500) / 1000);
    OD.ui.openOverlay(
      '<div class="pvtext" style="padding:4px 2px">用 LLM 为 <b>' + todo + '</b> 位人物补「身份」：种族/分支 · 职业/子职业 · 等级 · 分量 + 一句气质。' +
      '<br>预计 <b>≈' + estK + 'K token</b>（<b>一次性</b>，结果写进书、多团复用）。' +
      '<br>⚠ 数值（六属性/HP/AC/攻击/法术）<b>不由模型出</b>——本地按「共用一套数据」派生，所以与规则层永远自洽。</div>' +
      '<div class="pvtext" id="npcIdLog" style="color:var(--text-dim);max-height:180px;overflow:auto"></div>' +
      '<div class="bk-npcops" style="margin-top:8px"><button class="pvbtn npcgo" id="npcIdGo">开始（≈' + estK + 'K token）</button>' +
      '<button class="pvbtn" id="npcIdNo">再想想</button></div>',
      { title: '🧠 补全人物身份', cls: 'popup', maskClose: false });
    const put = m => { const el = $('npcIdLog'); if (el) el.textContent = String(m || ''); };
    const no = $('npcIdNo'); if (no) no.onclick = () => OD.ui.closeOverlay();
    const go = $('npcIdGo');
    if (!go) return;
    go.onclick = async () => {
      go.disabled = true; if (no) no.disabled = true;
      go.textContent = '⏳ 正在补…';
      let chap = 1;
      try { chap = OD.sessionChapter(OD.session.get() || {}); } catch (e) {}
      let res = null;
      try {
        res = await OD.llmIdentifyNpcs(base, { all: force, chapter: chap }, (stage, msg) => put(msg || stage));
      } catch (e) { OD.ui.toast('补身份失败：' + ((e && e.message) || e), 'warn'); }
      if (!res || !res.rows || !res.rows.length) { OD.ui.closeOverlay(); OD.ui.toast('没有补到任何身份（看服务端控制台）', 'warn'); return; }
      const okW = writeBookLayer(kind, base).ok;
      OD.ui.closeOverlay();
      if (!okW) return;   // writeBookLayer 内部已 toast
      const rej = (res.rejected || []).length;
      OD.ui.toast('已补 ' + res.rows.length + ' 条身份' + (rej ? '（丢弃 ' + rej + ' 条：不在词表内）' : '') +
        '——数值已按职业+等级派生', rej ? 'warn' : 'ok');
      render();
    };
  }

  let bookLimit = 40;   // W5-10：100 本书时先渲染 40 行，按需「显示更多」
  function render() {
    const list = OD.store.visibleBooks();
    const box = $(cfg.list);
    if (!box) return;
    const mine = list.filter(x => x.source === 'user').length;
    if ($(cfg.count)) $(cfg.count).textContent = '共 ' + list.length + ' 本（自建 ' + mine + '）';
    // 选中项：默认第一本
    if (!list.some(x => x.id === selId)) selId = list.length ? list[0].id : null;
    kind = layerOf(selId);
    const shown = list.slice(0, bookLimit);
    box.innerHTML = shown.map(x => {
      const user = x.source === 'user';
      const st = statOf(x);
      const derived = !isRealBook(x.id);
      return '<div class="bk-row' + (x.id === selId ? ' on' : '') + '" data-sel="' + esc(x.id) + '">' +
        '<div class="bk-ic">' + (derived ? '📜' : '📖') + '</div>' +
        '<div class="bk-nm">' + esc(x.name) + '<div class="bk-sub">词条 ' + st.entries + ' · 地点 ' + st.regions +
          ' · 人物 ' + st.npcs + (st.chapters ? ' · 章节 ' + st.chapters : '') +
          (st.mons || st.items ? ' · 池 ' + st.mons + '/' + st.items : '') + '</div></div>' +
        (derived ? '<span class="tag" title="这本书由剧本派生（章节化）——改它写回剧本层">原剧本</span>' : '') +
        '<span class="tag ' + (user ? 'gold-tag' : '') + '">' + (user ? '自建' : '内置') + '</span></div>';
    }).join('') + (list.length > shown.length
      ? '<button class="pvbtn" data-book-more style="width:100%;margin-top:6px">显示更多（' + shown.length + '/' + list.length + '）</button>'
      : '') || '<div class="pvtext" style="padding:10px">还没有书——点下方「＋ 新建书」。</div>';
    box.querySelectorAll('[data-sel]').forEach(el => {
      el.onclick = () => { selId = el.dataset.sel; render(); };
    });
    const more = box.querySelector('[data-book-more]');
    if (more) more.onclick = () => { bookLimit += 40; render(); };
    // ⚠ 详情用**全量**查找（不是 list）：老存档/夹具指向被隐藏的书时，详情照样打得开
    renderDetail(OD.store.findBook(selId));
    bindFooter();
    /* 2026-09-26：书列表被本页改动（新建/复制/删除/合并/清空）后，**冒险书页左栏的卡片列表要跟上**
       —— 只重画卡片与描述，不回灌选中（避免 select↔render 递归）。 */
    if (OD.panelScriptworld && OD.panelScriptworld.onBookListChanged) OD.panelScriptworld.onBookListChanged();
  }

  /** 最近的滚动祖先（页内 = `.sw-main`；浮层 = `#ovlBody`）——重画后还原滚动位置用。
      ⚠ 用 getComputedStyle 判 overflowY：inline style 通常是空的，真正来源是 CSS 类。 */
  function scrollAncestorOf(el) {
    let sc = el;
    while (sc && sc.nodeType === 1) {
      let oy = '';
      try { oy = (window.getComputedStyle ? (window.getComputedStyle(sc).overflowY || '') : '') || (sc.style && sc.style.overflowY) || ''; } catch (e) {}
      if (oy === 'auto' || oy === 'scroll') return sc;
      sc = sc.parentElement;
    }
    return document.getElementById('ovlBody') || null;
  }
  /** 2026-10-02 用户第 5 项：草稿预览里点「＋ 补 NPC」后**整页弹回最上面**（用户：「补NPC耽误时间」）。
      上一次修的是 🗺 全景那条（showOverview），这次是两个**草稿预览**（世界书 showDraft / 剧本 showScriptDraft）——
      它们的重画回调是"关掉再开"（openOverlay 会重建 #ovlBody ⇒ scrollTop 归零），所以统一套这一层：
      **重画前后还原滚动位置**（同步 + setTimeout(0) 各一次：重开是异步落 DOM，晚一拍才量得到真 scrollTop）。 */
  function redrawKeepScroll(body, fn) {
    const sc = scrollAncestorOf(body), top = sc ? sc.scrollTop : 0;
    fn();
    const s2 = scrollAncestorOf(document.getElementById('ovlBody') || body);
    if (s2) s2.scrollTop = top;
    if (typeof setTimeout === 'function') {
      setTimeout(() => { const s3 = scrollAncestorOf(document.getElementById('ovlBody') || body); if (s3) s3.scrollTop = top; }, 0);
    }
  }
  function renderDetail(it) {
    const box = $(cfg.detail);
    if (!box) return;
    /* 2026-09-26 用户第 6 项：重画详情**保持滚动位置**——删一个 CR 组/改配比后别把整页弹回最上面。 */
    const sc = scrollAncestorOf(box), keepTop = sc ? sc.scrollTop : 0;
    if (!it) { box.innerHTML = '<div class="pvtext" style="padding:14px">左侧还没有可管理的书。</div>'; if (sc) sc.scrollTop = keepTop; return; }
    const obj = objectOf(it) || it;
    const user = it.source === 'user';
    const derived = !isRealBook(it.id);
    const st = statOf(it);
    const es = entriesOf(it);
    const preview = es.slice(0, 6).map(e =>
      '<div class="bk-entry"><b>' + esc(e.name || e.id) + '</b>' +
      (e.priority === 'constant' ? '<span class="tag gold-tag">常驻</span>' : '<span class="tag">触发</span>') +
      (e.type && e.type !== 'none' ? '<span class="tag">' + esc(e.type) + '</span>' : '') + '</div>').join('');
    box.innerHTML =
      '<div class="bk-head"><div class="bk-cover">' + ((OD.covers && OD.covers.img) ? OD.covers.img(it, 'bk-cover-img') : '') + '</div><div class="bk-title">' + esc(it.name) + '</div>' +
        '<span class="tag ' + (user ? 'gold-tag' : '') + '">' + (user ? '自建' : '内置·只读') + '</span>' +
        (derived ? '<span class="tag" title="由剧本派生（章节化）——词条/池写回剧本层，不会被静态快照冻结">原剧本派生</span>' : '') +
        '<span class="hint">' + esc(it.id) + ' · 词条 ' + st.entries + ' · 地点 ' + st.regions + ' · 人物 ' + st.npcs +
          (st.chapters ? ' · 章节 ' + st.chapters : '') +
          /* `gr128`：池也放进这行（用户：「配比…加怪物和物品也不更新」——数字得看得见才会"更新"）
             `gr134`：加 `data-poolstat` 钩子 ⇒ 配比区勾选后可以**就地**改这一格，不必整块重画 */
          ' · <b data-poolstat>池 ' + st.mons + '/' + st.items + '</b></span></div>' +
      '<div class="pvtext" style="color:var(--text-sub)">' + esc(String(it.description || '（无简介）')) + '</div>' +
      /* 落库层提示：用户点"编辑/配比"前就该知道这次改的是哪一层（2026-09-25 合并列表的关键口径） */
      '<div class="pvtext" style="color:var(--text-dim)">' + (derived
        ? '📜 这本书由<b>剧本</b>派生（章节化）：改动写回<b>剧本层</b>（词条 = 剧本词条，池 = 剧本池），章节表与实体表随剧本走。'
        : '📖 真书：改动写进 <b>worlds/</b>（生成自建副本，覆盖同名内置；不动 data.js）。') + '</div>' +
      /* 2026-09-26（`gr122`）：**撞过这个坑**——在冒险书页对派生书点过「保存本页改动」，
         旧实现会 `saveUserBook` ⇒ 派生书被**固化**成一本自建真书快照（管理页看着像"变成自建了"、
         LLM 按钮从"剧本草稿"变"世界书草稿"、实体表/章节不再随剧本更新）。这里明写出来 + 给出路。 */
      (it.legacyScript && derived === false
        ? '<div class="pvtext" style="color:var(--danger)">⚠ 这本书是剧本《' + esc(it.legacyScript) +
          '》的<b>快照副本</b>（某次保存把它固化成了真书）：实体表/章节不再随剧本更新，也不是"原剧本派生"那本。' +
          '要回到派生版：先「⤓ 导出」备份，再删掉这份自建副本（就会回落内置剧本）。</div>' : '') +
      '<div class="bk-ops">' +
        '<button class="pvbtn" data-act="edit">✎ 编辑词条</button>' +
        /* 2026-09-25：告警说"N 个 NPC 没能解析"时，用户要的是**一步到人物列表**——
           打开编辑器再自己在 250 条词条里翻是没有出路的（顺带把"未归属"置顶）。 */
        (st.npcs ? '<button class="pvbtn" data-act="npcs" title="只列这本书的人物，未归属的排在最前（改所属区域就在这里）">👤 人物 ' + st.npcs + '</button>' : '') +
        /* 2026-09-25：把"没写/写错所属区域"的人物**直接标在管理页**（用户要求）——不用等看告警才知道 */
        (st.npcBad ? '<button class="pvbtn" data-act="npcs" style="color:var(--danger)" title="这些人物没写『所属区域』，或写的区域在本书里不存在 —— 点进去改（未归属的排在最前）">⚠ 未归属人物 ' + st.npcBad + '</button>' : '') +
        '<button class="pvbtn" data-act="copy">⧉ 复制</button>' +
        '<button class="pvbtn" data-act="exp">⤓ 导出</button>' +
        /* 2026-09-25 用户：「把现有的深水城（自建）和深水城：龙金劫（四章）合为一个」——
           两本书合成一本（target 为主、source 补空缺）；数据在浏览器 localStorage 里，只能从界面点。 */
        '<button class="pvbtn" data-act="merge" title="把另一本书的词条/池/章节/冒险设定并进这本（这本为主，只补空缺），并删掉那本的自建副本">🔗 合并到这本…</button>' +
        /* 2026-09-24：两份都有 LLM 草稿——**剧本侧生成区域（舞台）+ NPC**，真书侧生成
           NPC/遭遇/怪物池/物品池/剧情道具（区域当只读骨架）。无 Key 时按钮不出现（不做假实现）。 */
        (OD.llm && OD.llm.enabled()
          ? (kind === 'script'
            ? '<button class="pvbtn" data-act="aisc" title="按剧本原文一次生成：已有区域联通图上的人物 → 遭遇/池/剧情道具；区域不在这里生成，先点「🌍 LLM 生成世界」；先出草稿，采纳才写入">🤖 LLM 全量生成（人物 → 池 → 道具）</button>'
            : '<button class="pvbtn" data-act="ai" title="按剧本原文一次生成：已有区域联通图上的人物 → 遭遇/怪物池/物品池/剧情道具；区域不在这里生成，先点「🌍 LLM 生成世界」；先出草稿，采纳才写入">🤖 LLM 全量生成（人物 → 池 → 道具）</button>') +
      '<button class="pvbtn" data-act="world3d" title="一次 LLM 请求生成区域图/3D 世界；已有区域时锁定节点，只补 terrain/places">🌍 LLM 生成世界（区域联通图 + 3D）</button>'
          : '') +
        (user ? '<button class="pvbtn danger" data-act="del">🗑 删除</button>'
              : (OD.store.hasUserCopy(kind, it.id) ? '<button class="pvbtn" data-act="reset">↺ 重置为内置</button>' : '')) +
        /* 自建副本盖住了**派生剧本** ⇒ 原来连「重置为内置」都不给（`hasUserCopy` 只认同 kind 的内置）
           ⇒ 用户彻底没有回头路。这里给一条明说的退路（会丢这份副本里的新增内容，所以要重提示）。 */
        (user && !OD.store.hasUserCopy(kind, it.id) && OD.store.getAllScripts().some(s => s.id === it.id)
          ? '<button class="pvbtn danger" data-act="revertdev" title="删掉这份自建副本，回落到同名的原剧本派生书">↩ 回落到原剧本派生</button>' : '') +
        /* 2026-09-26 用户第 2 项：「来一个快速清空所有词条的选项」（追问：直接清，但**警告给两次**） */
        (es.length ? '<button class="pvbtn danger" data-act="wipe" title="清空这本书的全部词条（会问两次）">🧹 清空全部词条 ' + es.length + '</button>' : '') +
      '</div>' +
      (!(OD.llm && OD.llm.enabled())
        ? '<div class="pvtext" style="color:var(--text-dim)">🤖 LLM 生成草稿：需先在「设置 → LLM」填 API Key' +
          (kind === 'script' ? '（剧本草稿 = 区域舞台 + 按区域铺 NPC）' : '（世界书草稿 = NPC + 遭遇 + 怪物/物品池 + 剧情道具）') +
          '——无 Key 时按钮不显示，不做假实现</div>' : '') +
      /* 2026-09-26 用户第 2 项：「关联世界书」是**剧本时代的遗留字段**（剧本并入世界书后不再需要），删掉。 */
      '<div class="bk-sec">词条 <b>' + es.length + '</b> 条（数组顺序 = 注入顺序）' +
        ' <button class="pvbtn" data-act="ov" style="padding:1px 8px" title="按区域 / 按人物把这本书的数据一眼看全（读的是已保存的书；每个区域都能直接补 NPC）">🗺 全景 · 补 NPC</button>' +
      '</div>' +
      '<div class="bk-entries">' + (preview || '<div class="pvtext">（还没有词条——点「✎ 编辑词条」添加）</div>') +
        (es.length > 6 ? '<div class="pvtext">…另有 ' + (es.length - 6) + ' 条</div>' : '') + '</div>' +
      poolHtml(it) +
      bgmHtml(it) +
      /* 2026-09-28 `gr168` 用户第 4 条：「这个肯定要个新面板，正好展示 NPC 详细信息，放在 CR 遭遇组下面」
         ⇒ 紧跟在配置块（配比 + CR 遭遇组）之后、页面配置段的最下面（当前 DOM 里「词条」段在配置块**之前**，
            若想把它挪到词条上面，把这一行连同 `npcAttrHtml` 一起上移即可）。 */
      npcAttrHtml(it);
    box.querySelectorAll('[data-act]').forEach(el => {
      el.onclick = () => doAct(el.dataset.act, it);
    });
    bindPools(it);
    bindNpcAttr(it);   // gr168：🧑 人物属性面板的按钮
    if (MOD_ON) renderModPacks();  // W7：MOD 退场后不再有这一段
    if (sc) sc.scrollTop = keepTop;   // 还原滚动位置（见函数头）
  }

  /* ---------------- 合并两本书（2026-09-25 用户：把"深水城（自建）"与"深水城：龙金劫（四章）"合为一个） ----------------
     交互：选一本源书 → 预览会加多少 / 跳过多少 → 确认执行。
     target = **当前这本**（已有的东西一律不动），source 只补空缺；执行后删掉 source 的自建副本。 */
  function openMerge(target) {
    const others = OD.store.getAllBooks().filter(b => b.id !== target.id);
    if (!others.length) { OD.ui.toast('没有别的书可以合并进来', 'warn'); return; }
    const body = OD.ui.openOverlay('', { title: '🔗 合并到「' + esc(target.name) + '」', cls: 'popup', maskClose: false });
    const opt = (id) => '<option value="' + esc(id) + '">' + esc((others.find(b => b.id === id) || {}).name || id) + '</option>';
    body.innerHTML =
      '<div class="pvtext" style="padding:6px 12px">把别的一本书<b>并进这本</b>（这本为主：已有的词条/池/章节/冒险设定一律不动，另一本只补空缺）。' +
      '执行后<b>删掉那本的自建副本</b>（内置/派生源不删）。</div>' +
      '<div class="selrow"><label>要合并进来的书</label><select id="mgSrc">' + others.map(b => opt(b.id)).join('') + '</select></div>' +
      '<div class="pvtext" id="mgPreview" style="padding:6px 12px;color:var(--text-sub)">—</div>' +
      '<div class="pvtext" style="padding:0 12px 8px"><button class="pvbtn" id="mgGo">🔗 执行合并</button></div>';
    const draw = () => {
      const s = OD.store.findBook($('mgSrc') ? $('mgSrc').value : '');
      if (!s) { $('mgPreview').textContent = '—'; return; }
      const ids = new Set((target.entries || []).map(e => e.id));
      const keys = new Set((target.entries || []).map(e => (e.name || '') + '\u0000' + (e.type || '')));
      const add = (s.entries || []).filter(e => e && !ids.has(e.id) && !(e.name && keys.has((e.name || '') + '\u0000' + (e.type || '')))).length;
      $('mgPreview').innerHTML = '「' + esc(s.name) + '」：词条 ' + (s.entries || []).length + ' 条 ⇒ 会<b>新增 ' + add +
        ' 条</b>、跳过 ' + ((s.entries || []).length - add) + ' 条重复；章节 +' + ((s.chapters || []).length) +
        '、怪物池 ' + ((s.monsterPool || []).length) + ' 只、物品池 ' + ((s.itemPool || []).length) + ' 件、剧情道具 ' +
        ((s.questItemIdeas || []).length) + ' 件' + (s.source === 'user' ? '；执行后<b>删除</b>这本自建副本' : '；这本是内置/派生，不删');
    };
    draw();
    $('mgSrc').onchange = draw;
    $('mgGo').onclick = () => {
      const srcId = $('mgSrc').value;
      const s = OD.store.findBook(srcId);
      OD.ui.confirmDlg('确认合并', '把「' + esc(s ? s.name : srcId) + '」并进「' + esc(target.name) +
        '」？' + (s && s.source === 'user' ? '合并后那本会被删除，<b>不可恢复</b>。' : '（那本是内置/派生，不会被删除）'),
        () => {
          const r = OD.store.mergeBooks(target.id, srcId);
          if (!r.ok) { OD.ui.toast('合并失败：' + r.reason, 'warn'); return; }
          OD.ui.closeOverlay();
          const p = r.report;
          OD.ui.toast('已合并进「' + r.name + '」：新增词条 ' + p.entriesAdded + '（跳过重复 ' + p.dupSkipped +
            '）· 章节 +' + p.chaptersAdded + ' · 池 +' + p.poolsAdded + ' · 补上设定 ' + p.fieldsFilled + ' 项' +
            (r.removed ? '；已删除「' + r.removed + '」' : ''), 'ok');
          /* ⚠ 合并会把派生书**落成真书**（mergeBooks 写的是用户层世界书）⇒ 选中项重画后层会变 */
          selId = target.id;
          render();
        }, '执行合并', false, '取消', () => {});
    };
  }

  /* ---------------- 3D 世界生成（2026-11-21） ----------------
     一次 LLM 请求产出视觉/可选区域；区域图布局由同一份 regions 本地计算，不是第二个请求。 */
  function world3dSource(it) {
    const bits = [];
    if (it.description) bits.push(it.description);
    (it.entries || []).forEach(e => { if (!e) return; if (e.type === 'region') bits.push(e.name, e.content, JSON.stringify(e.region || {})); });
    (it.regions || []).forEach(r => bits.push(r.name, r.desc || ''));
    (it.npcs || []).forEach(n => bits.push(n.name, n.role || '', n.story || ''));
    (it.encounterSets || []).forEach(x => bits.push(x.label || '', x.note || ''));
    return bits.filter(Boolean).join('\n').slice(0, 14000);
  }
  function genWorld3D(it) {
    if (!OD.world3d) { OD.ui.toast('3D 世界模块未加载', 'warn'); return; }
    if (!OD.llm || !OD.llm.enabled || !OD.llm.enabled()) { OD.ui.toast('未配置 API Key：设置 → LLM', 'warn'); return; }
    const run = () => {
      const body = OD.ui.openOverlay('<div class="pvtext">⏳ 正在读取剧本原文并用一次 LLM 生成世界…</div>' +
        '<div class="pvtext" style="color:var(--text-dim)">区域图与 3D 使用同一份节点/布局；不会拆成两个请求。</div>',
        { title: '🌍 LLM 生成世界', cls: 'popup', maskClose: false });
      const put = m => { if (body) body.innerHTML = '<div class="pvtext">' + esc(m) + '</div>'; };
      const finish = (ok, msg) => {
        try { OD.ui.closeOverlay(); } catch (e) {}
        OD.ui.toast(msg, ok ? 'ok' : 'warn');
      };
      Promise.resolve().then(() => {
        put('读取剧本源文本…');
        if (OD.srcPanel && OD.srcPanel.chunksFor) return OD.srcPanel.chunksFor(it.id).catch(() => null);
        return null;
      }).then(chunks => {
        let src = world3dSource(it);
        if (Array.isArray(chunks)) {
          const txt = chunks.map(c => String((c && c.text) || '')).join('\n');
          if (txt.trim()) src = txt.slice(0, 14000);
        }
        if (!src.trim()) throw new Error('这本书没有源文本/词条，无法生成世界');
        put('一次 LLM 请求生成世界数据…');
        return OD.world3d.generate(it, src);
      }).then(data => {
        if (!data) throw new Error('生成结果为空');
        const checkBook = data.regionsPatch ? Object.assign({}, it, { regions: data.regionsPatch.regions }) : it;
        const errors = OD.world3d.validate(checkBook, data);
        if (errors && errors.length) throw new Error(errors.slice(0, 4).join('；'));
        const base = JSON.parse(JSON.stringify(objectOf(it) || it));
        base.world3d = data;
        if (data.regionsPatch) {
          base.regions = data.regionsPatch.regions;
          const add = data.regionsPatch.entries || [];
          if (kind === 'script') {
            base.llm = base.llm || {};
            const have = new Set((base.llm.entries || []).map(e => e && e.id));
            base.llm.entries = (base.llm.entries || []).concat(add.filter(e => e && !have.has(e.id)));
          } else {
            const have = new Set((base.entries || []).map(e => e && e.id));
            base.entries = (base.entries || []).concat(add.filter(e => e && !have.has(e.id)));
          }
        }
        delete base.source;
        const layer = kind === 'script' ? 'script' : 'worldbook';
        const wr = writeBookLayer(layer, base);
        if (!wr || !wr.ok) throw new Error((wr && wr.reason) || '写盘失败');
        it.world3d = data;
        if (data.regionsPatch) {
          it.regions = data.regionsPatch.regions;
          if (kind === 'script') it.entries = (base.llm && base.llm.entries) || [];
          else it.entries = base.entries;
        }
        finish(true, '世界已生成：区域 ' + data.world.regions.length + ' / 地点 ' + data.world.places.length +
          ' · 3D 与区域图节点一致');
        try { if (OD.regionMap && OD.regionMap.refreshIfOpen) OD.regionMap.refreshIfOpen(); } catch (e) {}
        try { render(); } catch (e) {}
      }).catch(e => finish(false, '生成世界失败：' + ((e && e.message) || e)));
    };
    if (it.world3d) OD.ui.confirmDlg('覆盖 3D 世界？', '这本书已经有 3D 世界，重新生成会覆盖它（区域节点会保持当前书）。', run, '重新生成', false, '取消', () => {});
    else run();
  }

  /* ---------------- 操作 ---------------- */
  function doAct(act, it) {
    const obj = objectOf(it) || it;      // 落库对象：真书 → 世界书；派生书 → 老剧本
    if (bgmAct(act, it)) return;         // 2026-10-14 用户第 4 条：🎵 BGM 的上传/试听/删除
    if (act === 'edit') return mountEditorFor(it, '');
    if (act === 'npcs') return mountEditorFor(it, 'npc');
    if (act === 'ai') return genDraft(it);
    if (act === 'aisc') return genScriptDraft(it);
    if (act === 'world3d') return genWorld3D(it);
    if (act === 'copy') {
      const c = kind === 'script' ? OD.store.duplicateScript(it.id) : OD.store.duplicateWorldbook(it.id);
      if (!c) { OD.ui.toast('复制失败：条目已不存在', 'warn'); return; }
      selId = c.id;
      OD.ui.toast('已复制：' + c.name, 'ok');
      return render();
    }
    if (act === 'exp') return doExport(it);
    if (act === 'merge') return openMerge(it);
    if (act === 'ov') return showOverview(it);   // 🗺 全景 / 就地补 NPC（2026-09-26 用户第 3 项）
    if (act === 'revertdev') {
      return OD.ui.confirmDlg('回落到原剧本派生',
        '将**删掉**「' + esc(it.name) + '」这份自建副本，改用它同名的**原剧本派生**书' +
        '（章节化的那本：地点/人物/章节都跟实体表走）。' +
        '<br><b style="color:var(--danger)">这份副本里你自己新增的内容（LLM 补的人物、配比、源剧本文本之外的一切）会一起没掉</b>' +
        '——要保留就先「⤓ 导出」。<br>其实更稳的做法是点「🧩 修复区域」：不删东西，直接补回地点并把人物归位。',
        () => {
          const r = OD.store.deleteUserBook(it.id) || { ok: true };
          if (!r.ok) { OD.ui.toast('删除没成功：' + (r.reason || 'error'), 'warn'); return; }
          selId = it.id;   // 删掉副本后同名派生书会顶上来，选中项不变
          OD.ui.toast('已删掉自建副本，回落到原剧本派生（章节化那本）', 'warn');
          render();
        }, '删副本并回落');
    }
    /* 🧹 清空全部词条（2026-09-26 用户第 2 项）：**两次确认**——
       第一次说清影响面（多少条 / 哪几类），第二次再问"不可撤销，真的确定？"。
       ⚠ 派生书（章节化深水城）的词条是 `chapterEntries()` **现算**的：清空后重新派生会回来 ⇒
       第一次警告里必须写明（用户选的是"直接清 + 警告"，**不自动转自建副本**）。 */
    if (act === 'wipe') return wipeEntries(it);
    if (act === 'del') {
      return OD.ui.confirmDlg('删除书', '确定删除「' + esc(it.name) + '」？' +
        (kind === 'script' ? '（这本书来自自建剧本，会一并删掉那份剧本）' : '') + '此操作不可恢复。', () => {
        const r = (kind === 'script' ? OD.store.deleteUserScript(it.id) : OD.store.deleteUserWorldbook(it.id)) || { ok: true };
        if (!r.ok) { OD.ui.toast('删除没成功：' + (r.reason || 'error'), 'warn'); return; }
        selId = null;
        OD.ui.toast('已删除：' + it.name, 'warn');
        render();
      }, '删除');
    }
    if (act === 'reset') {
      return OD.ui.confirmDlg('重置为内置', '将删掉「' + esc(it.name) + '」的自建副本，回落到内置原版。', () => {
        const r = (kind === 'script' ? OD.store.deleteUserScript(it.id) : OD.store.deleteUserWorldbook(it.id)) || { ok: true };
        if (!r.ok) { OD.ui.toast('重置没成功：' + (r.reason || 'error'), 'warn'); return; }
        OD.ui.toast('已重置为内置：' + it.name + '（库里现在 ' + entriesCountOf(it.id) + ' 条词条）', 'ok');
        render();
      }, '重置');
    }
    void obj;
  }

  /** 清空一本书的**全部词条**（用户第 2 项）：两次确认。
      ⚠ 写入层口径与其它操作一致：真书 → `saveUserBook`；派生书 → `saveUserScript`（词条 = `llm.entries`）。 */
  function wipeEntries(it) {
    const es = entriesOf(it);
    if (!es.length) { OD.ui.toast('这本书没有词条', ''); return; }
    if (editorBusy(it)) return;   // 页内编辑器有未保存改动 ⇒ 先别动库（防互相覆盖）
    const byType = {};
    es.forEach(e => { const t = (e && e.type) || '未分类'; byType[t] = (byType[t] || 0) + 1; });
    const detail = Object.keys(byType).map(t => t + ' ' + byType[t]).join(' · ');
    const derived = kind === 'script';
    /* ⚠ 2026-09-26（`gr135`）用户：「还有配比那个界面，我全量删了词条，把[池子]**一并删一下**」。
       口径：**「清空全部词条」= 把这本书的生成产物清干净**。
       只清 `entries` 而留着旧池，下一次建团还会拿旧池当"明确层"（词条都没了、池还生效）——
       这是最难查的那种不一致。所以**词条 / 怪物池 / 物品池 / 剧情道具一起清**，
       并且在两次确认里把"要清哪些、各多少"**逐项写出来**（不搞"顺手多删了"的惊喜）。 */
    const pn = (it.monsterPool || []).length, pin = (it.itemPool || []).length;
    /* 剧情道具：书视图是顶层 `questItemIdeas`、剧本层是 `llm.questItemIdeas` —— **两种形状都要认**
       （`it` 是书投影时顶层就有；直接拿到剧本对象时在 `llm` 下）。 */
    const qn = ((it.questItemIdeas || (it.llm && it.llm.questItemIdeas)) || []).length;
    const extra = [];
    if (pn) extra.push('怪物池 ' + pn + ' 只');
    if (pin) extra.push('物品池 ' + pin + ' 件');
    if (qn) extra.push('剧情道具 ' + qn + ' 件');
    OD.ui.confirmDlg('清空全部词条（' + es.length + ' 条）',
      '将清空《' + esc(it.name) + '》的<b>全部 ' + es.length + ' 条词条</b>：' + esc(detail) + '。' +
      (extra.length ? '<br>并一并清空：<b>' + esc(extra.join(' · ')) + '</b>。' : '') +
      (derived ? '<br><b style="color:var(--danger)">⚠ 这本书是章节化派生的</b>：它的词条由章节表现算，' +
        '清空后一旦重新派生就会回来。要彻底替换，请先「⧉ 复制」成自建副本再清。' : '') +
      '<br>（源剧本文本不受影响，仍在「冒险书」页的源文本里）',
      () => {   // 第一次确认 → 再问一次
        OD.ui.confirmDlg('再确认一次',
          '真的要清空《' + esc(it.name) + '》的全部 ' + es.length + ' 条词条吗？' +
          (extra.length ? '<br>并<b>一并清空</b>：<b>' + esc(extra.join(' · ')) + '</b>。' : '') +
          '<br><b>此操作不可撤销</b>。',
          () => {
            const obj = objectOf(it) || it;
            const work = JSON.parse(JSON.stringify(obj));
            delete work.source;
            const before = entriesCountOf(it.id);
            if (kind === 'script') {
              work.llm = work.llm || {};
              work.llm.entries = [];
              work.llm.pool = []; work.llm.itemPool = []; work.llm.questItemIdeas = [];
            } else {
              work.entries = [];
              work.monsterPool = []; work.itemPool = []; work.questItemIdeas = [];
            }
            const r = writeBookLayer(kind, work);
            if (!r.ok) return;                    // ⚠ 写失败：**不谎报"已清空"**（真机就是这里被骗的）
            syncEditor(it);                       // 页内编辑器的旧草稿要重读（否则保存时把清空结果覆盖回来）
            delete poolUi[it.id];                 // 配比区的搜索词/页签复位（数据每次现算，这里只清 UI 态）
            OD.ui.toast('已清空 ' + es.length + ' 条词条' + (extra.length ? ' + ' + extra.join(' + ') : '') +
              '（库里现在 ' + entriesCountOf(it.id) + ' 条，改前 ' + before + ' 条）', 'warn');
            render();
          }, '确定清空');
      }, '继续');
  }

  function bindFooter() {    const back = $(cfg.back), add = $(cfg.add), imp = $(cfg.imp), file = $(cfg.file), addScr = $(cfg.addScript);
    if (back) back.onclick = () => { if (OD.panelScriptworld) OD.panelScriptworld.refresh(); OD.router.show('scriptworld'); };
    if (add) add.onclick = () => {
      const it = OD.store.newWorldbook();
      const r = OD.store.saveUserBook(it) || { ok: true };
      if (!r.ok) { OD.ui.toast(OD.store.bookWriteMsg(r), 'warn'); return; }
      selId = it.id;
      render();
      OD.bookEditor.open('worldbook', it.id, () => render());   // 直接进编辑器填内容
    };
    /* 「＋ 新建剧本（章节化）」：剧本不再单独成页，但**能力要留住** ——
       空剧本 → 用详情里的「🤖 LLM 生成剧本草稿」铺区域/NPC（章节表由导入/生成器写入）。 */
    if (addScr) addScr.onclick = () => {
      const s = OD.store.newScript();
      const r = OD.store.saveUserScript(s) || { ok: true };
      if (!r.ok) { OD.ui.toast(OD.store.bookWriteMsg(r), 'warn'); return; }
      selId = s.id;
      render();
      OD.bookEditor.open('script', s.id, () => render());
    };
    if (imp && file) {
      imp.onclick = () => file.click();
      file.onchange = () => { if (file.files && file.files[0]) doImport(file.files[0]); file.value = ''; };
    }
  }

  /* ---------------- 配比（内联：**每本书**一份；2026-09-25 起派生书也有） ---------------- */
  /* ---------------- 🎒 配比（怪物池 / 物品池） ----------------
     ⚠ 2026-09-26（`gr134`）用户两条真机反馈，根因都在下面这几行的写法上：
       ① 「**采纳并保存后，怪物和物品池还是没在配比池选上**」——`stateOf` 把 Set **缓存**了，
          而 `showScriptDraft` 的「采纳并保存」**漏了 `delete poolState`**（`showDraft` 那份有）
          ⇒ 池子已经写进库、配比区却还在用**采纳前**的空 Set；
       ② 「池子选择逻辑**是不保存的，容易误操作**」——勾选只改内存，必须再点一次「💾 保存配比」才落库
          ⇒ 一刷新 / 一采纳 / 一切书就可能白干。
     ⇒ 两条一起治：**数据永不缓存**（每次从书里现算；唯一权威 = 书的 `monsterPool`/`itemPool`），
       **勾选即落库**（`togglePool` 里当场写；写失败就把勾还原并报错，绝不谎报成功）。 */
  const poolUi = {};      // { [bookId]: { kw:'', tab:'monster', cr:'' } } —— **只放纯 UI 态**（搜索词/页签/CR 筛选）
  let poolBusy = false;   // 2026-11-21：怪物池 LLM 生成中，先阻塞遭遇组生成按钮
  function poolUiOf(it) {
    if (!poolUi[it.id]) poolUi[it.id] = { kw: '', tab: 'monster', cr: '', srd: false, shown: 120 };
    return poolUi[it.id];
  }
  /** CR 数值 → 显示串（0.125 → 1/8；0.25 → 1/4；0.5 → 1/2） */
  function crLabelOf(v) {
    if (v === '?' || v == null) return 'CR ?';
    const frac = { 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' };
    const f = frac[v];
    return 'CR ' + (f || (Number.isInteger(Number(v)) ? Number(v) : String(v)));
  }
  /** 一只怪的 CR → 筛选 key（未知 CR 归到 '?'，排在最后） */
  function crKeyOf(cr) {
    const v = OD.crNum ? OD.crNum(cr) : (OD.crValue ? OD.crValue(cr) : 0);
    return v == null ? '?' : String(v);
  }
  /** CR 筛选下拉：**只列库里真实存在的 CR**（避免一堆空选项），按数值升序 */
  function crOptionsHtml(cur) {
    const seen = {};
    (OD.MONSTERS || []).forEach(m => {
      const v = OD.crNum ? OD.crNum(m.cr) : null;
      if (v == null) return;
      seen[String(v)] = 1;
    });
    const vals = Object.keys(seen).map(Number).sort((a, b) => a - b);
    const hasUnknown = (OD.MONSTERS || []).some(m => (OD.crNum ? OD.crNum(m.cr) : null) == null);
    let html = '<option value="">全部 CR</option>';
    vals.forEach(v => {
      const key = String(v);
      html += '<option value="' + key + '"' + (String(cur) === key ? ' selected' : '') + '>' + crLabelOf(v) + '</option>';
    });
    if (hasUnknown) html += '<option value="?"' + (cur === '?' ? ' selected' : '') + '>CR ?</option>';
    return html;
  }
  /** 这本书**此刻**的池（每次现算，绝不吃缓存） */
  /** MOD 集合层（2026-10-01 用户第 4 条尾：冒险书里**按 MOD（法术集）勾选**） */
  const modData = () => OD.modData || null;
  const spellById = id => ((OD.SKILLS || {})[id] || (OD.findSpell ? OD.findSpell(id) : null) || null);
  function poolSetsOf(it) {
    return {
      mons: new Set((it.monsterPool || []).filter(id => OD.findMonster(id))),
      items: new Set((it.itemPool || []).filter(id => OD.findItem(id))),
      /* 法术池：MOD 法术集勾选进来的 id（只收 MOD/技能表认得的，避免悬空 id 越积越多） */
      spells: new Set((it.spellPool || []).filter(id => !!spellById(id) || !!(modData() && modData().findMod('spell', id)))),
      packs: new Set(it.modPacks || [])
    };
  }
  /** 池落库：**写回这本书本来那一层**（真书 → worlds/；派生书 → 剧本层 `llm.pool`/`llm.itemPool`）。
      ⚠ 派生书不能走 `saveUserBook`：那会用静态快照顶掉派生书（真书优先），章节化的实体表随之失效。 */
  function persistPools(it, mons, items, spells, packs) {
    spells = spells || it.spellPool || [];
    packs = packs || it.modPacks || [];
    if (kind === 'script') {
      const s = JSON.parse(JSON.stringify(objectOf(it) || it));
      delete s.source;
      s.llm = Object.assign({}, s.llm || {}, { pool: mons, itemPool: items, spellPool: spells, modPacks: packs });
      return writeBookLayer('script', s).ok;
    }
    const merged = Object.assign({}, objectOf(it) || it, { monsterPool: mons, itemPool: items, spellPool: spells, modPacks: packs });
    delete merged.source; delete merged.derivedFromScript;
    return writeBookLayer('worldbook', merged).ok;   // 内置书 → 存进用户覆盖层（不动 data.js）
  }
  /** 就地刷新"池数字"（**不整块重画**）。
      ⚠ `gr134` 为什么必须这么写：原来 `togglePool` 里调 `render()`，而 `render()` 会重建 DOM ——
      但**勾选框的 `onchange` 闭包捕获的还是旧 `it`** ⇒ 第二次勾选拿旧对象算，**把第一次勾的池子覆盖回空**
      （真机测试实测：勾两只怪，库里剩 0 只；测试桩里就是 `实际 0`）。现在两件事一起做：
      ① `it` **就地更新**（同一个对象被后续 onchange 复用 ⇒ 连续勾选是累加的）；
      ② 界面只改数字（徽章 / 头部「池 N/M」/ 左栏副标题），不动清单 —— 用户在 426 条里滚着勾，
         每次勾都把列表滚回顶部是没法用的。 */
  function refreshCounts(it) {
    const sets = poolSetsOf(it);
    const box = $(cfg.detail);
    if (box) {
      box.querySelectorAll('[data-ptab]').forEach(b => {
        const t = (b.querySelector ? b.querySelector('b') : null);
        if (t) t.textContent = (b.dataset.ptab === 'monster' ? sets.mons.size : sets.items.size);
      });
      box.querySelectorAll('[data-poolstat]').forEach(el => {
        el.textContent = '池 ' + sets.mons.size + '/' + sets.items.size;
      });
      /* MOD 集合那一块：只改「已勾 N/M」数字，不重画（用户在长列表里滚着勾，重画=跳回顶部）。
         2026-10-06：这一块搬到了导航栏的「🧩 MOD 集合」段 ⇒ 两个 root 都要刷（配比页那句指路也算一处）。 */
      paintPackRows(box, sets);
    }
    const mhost = document.getElementById(['sw', 'ModPacks'].join(''));
    if (mhost) paintPackRows(mhost, poolSetsOf(it));
  }
  /** 把 `[data-mpackrow]` 的「已勾 N/M」与勾选框状态画到某个 root 里（配比页与 MOD 集合页共用）。 */
  function paintPackRows(root, sets) {
    const md = modData();
    if (!md || !root || !root.querySelectorAll) return;
    root.querySelectorAll('[data-mpackrow]').forEach(row => {
      /* 兼容两种取值面：真 DOM 用 getAttribute，测试桩只有 dataset（book-admin 的假 DOM 就是这样） */
      const pid = row.getAttribute ? row.getAttribute('data-mpackrow') : ((row.dataset || {}).mpackrow || '');
      const p = md.findPack(pid);
      if (!p) return;
      const ids = md.recordsOfPack(p.kind, pid).map(r => r.id);
      const set = p.kind === 'monster' ? sets.mons : (p.kind === 'item' ? sets.items : sets.spells);
      const hit = ids.filter(id => set.has(id)).length;
      const cb = row.querySelector('[data-mpack]');
      if (cb) { cb.checked = hit === ids.length && ids.length > 0; cb.indeterminate = hit > 0 && hit < ids.length; }
      const t = row.querySelector('[data-mpackstat]');
      if (t) t.textContent = hit + '/' + ids.length;
    });
    /* 左栏书卡片下方的「池 N/M」+「管理词条」副标题：与配比区同一口径（`gr128` 用户报过不刷新） */
    if (OD.panelScriptworld && OD.panelScriptworld.onBookListChanged) OD.panelScriptworld.onBookListChanged();
  }
  /** 勾选/取消一个条目 ⇒ **当场落库**。写失败返回 false（调用方还原勾 + 已 toast）。 */
  function togglePool(it, tab, id, on) {
    if (editorBusy(it)) return false;
    const sets = poolSetsOf(it);
    const set = tab === 'monster' ? sets.mons : sets.items;
    if (on) set.add(id); else set.delete(id);
    const mons = Array.from(sets.mons), items = Array.from(sets.items);
    if (!persistPools(it, mons, items)) return false;
    it.monsterPool = mons; it.itemPool = items;   // ① 就地同步（后续勾选读得到）
    refreshCounts(it);                            // ② 只改数字，不重画清单
    return true;
  }
  /* ---------------- 🎵 BGM（2026-10-14 用户第 4 条） ----------------
     用户：「进游戏放的 BGM 在冒险书上传」⇒ 每本书一个曲目槽：上传 / 试听 / 删除，字节只走 bgm/ 真文件（M2）。
     ⚠ 上传是**异步**的（FileReader + 本机服务分块），所以落库后要**重画详情**（与配比那种同步就地改不同）。 */
  function bgmHtml(it) {
    const m = (OD.music && OD.music.trackMeta) ? OD.music.trackMeta(it.id) : { hasTrack: false };
    const kb = m.hasTrack ? Math.round((m.size || 0) / 1024) + ' KB' : '';
    const cap = (OD.store && OD.store.musicMaxBytes) ? Math.round(OD.store.musicMaxBytes() / 1024 / 1024) : 64;
    /* 2026-10-17（拍板 C / M2）：曲目**只存项目内真文件**（bgm/<书id>/），本机服务写。
       面板必须**说清在哪**，否则用户找不到文件、也不知道该不该开 start-servers.bat。 */
    const where = m.hasTrack
      ? (m.backend === 'file'
        ? '存于 bgm/' + esc(it.id) + '/' + esc(m.file || 'track.mp3') + '（项目内真文件 · 本机服务写）'
        : '会话内存（本次打开页面有效，重启后需重新上传）')
      : '';
    return '<div class="bk-sec">🎵 BGM <span class="hint">进这本冒险时循环播放（没上传就静音）· 单曲上限 ' + cap + ' MB · 双击 OpenDice.vbs 启动本机服务后存项目内 bgm/</span></div>' +
      '<div class="pvtext" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
      (m.hasTrack
        ? '<span>当前曲目：<b>' + esc(m.name || '（未命名）') + '</b> · ' + kb + (m.sha ? ' · ' + esc(m.sha) : '') + '<br><span style="color:var(--text-dim)">' + where + '</span></span>' +
          '<button class="pvbtn" data-act="bgmplay">▶ 试听</button>' +
          '<button class="pvbtn" data-act="bgmup">↻ 换一首</button>' +
          '<button class="pvbtn danger" data-act="bgmdel">🗑 删除</button>'
        : '<span style="color:var(--text-dim)">（还没有上传曲目）</span>' +
          '<button class="pvbtn" data-act="bgmup">＋ 上传 BGM</button>') +
      '</div>';
  }
  /** BGM 面板动作（doAct 里转发过来）。返回 true = 已处理。 */
  function bgmAct(act, it) {
    if (['bgmup', 'bgmplay', 'bgmdel'].indexOf(act) < 0) return false;
    if (!OD.music) return true;
    if (act === 'bgmplay') {
      if (OD.ui && OD.ui.toast) OD.ui.toast('试听：进冒险界面即为该曲（这里先不打断当前播放）', 'ok');
      return true;
    }
    if (act === 'bgmdel') {
      const tm = (OD.music && OD.music.trackMeta) ? OD.music.trackMeta(it.id) : null;
      const where = (tm && tm.backend === 'file') ? '（磁盘上的 bgm/' + esc(it.id) + '/ 会一起删掉）' : '';
      OD.ui.confirmDlg('删除 BGM', '删掉《' + esc(it.name || it.id) + '》的曲目？' + where + '删了之后进这本冒险会静音。', () => {
        OD.music.remove(it.id).then(r => {
          if (r && r.ok === false) {
            if (OD.ui && OD.ui.toast) OD.ui.toast(r.reason === 'server-off'
              ? '删不掉：本机服务没开（bgm/' + it.id + '/ 还在磁盘上）——开 start-servers.bat 再删一次'
              : '删除失败：' + (r.reason || 'error'), 'warn');
            return;
          }
          if (OD.ui && OD.ui.toast) OD.ui.toast('已删除 BGM', 'ok');
          render();
        });
      }, '删除', false);
      return true;
    }
    /* 上传：隐藏 input + 触发文件选择（file:// 下 FileReader 照常可用） */
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'audio/*';
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      OD.music.upload(it.id, f).then(r => {
        if (r && r.ok) {
          const where = r.backend === 'file'
            ? '存到 bgm/' + it.id + '/' + (r.file || 'track.mp3') + '（本机服务落盘）'
            : '仅本次会话（不会保存）';
          if (OD.ui && OD.ui.toast) OD.ui.toast('🎵 已上传（' + Math.round((r.bytes || 0) / 1024) + ' KB · ' + where + '）', r.backend === 'file' ? 'ok' : 'warn');
          render();
        } else {
          const why = (r && r.reason) === 'too-big' ? '文件太大（上限 ' + Math.round(((r && r.max) || 0) / 1024 / 1024) + ' MB）'
            : (r && r.reason) === 'bad-type' ? '只支持 mp3 / ogg / wav / m4a / aac / webm'
              : (r && r.reason) === 'server-off' ? '本机服务未运行——请双击 OpenDice.vbs（BGM 必须存进项目内 bgm/）'
                : '写入失败（' + ((r && r.reason) || '未知') + '）';
          if (OD.ui && OD.ui.toast) OD.ui.toast('上传失败：' + why, 'warn');
        }
      });
    };
    inp.click();
    return true;
  }
  /** 清空**当前页签**那个池（同样当场落库） */
  function clearPool(it) {
    if (editorBusy(it)) return;
    const st = poolUiOf(it), sets = poolSetsOf(it);
    const mons = st.tab === 'monster' ? [] : Array.from(sets.mons);
    const items = st.tab === 'item' ? [] : Array.from(sets.items);
    if (!persistPools(it, mons, items)) return;
    it.monsterPool = mons; it.itemPool = items;
    refreshCounts(it);
    drawPool(it);         // 清空要把清单里的勾去掉（数量少、且是用户主动动作，重画可接受）
  }
  function setPoolBusy(on) {
    poolBusy = !!on;
    try {
      document.querySelectorAll('[data-esgen],[data-allmpool],[data-allitempool]').forEach(b => {
        b.disabled = poolBusy;
        if (poolBusy) b.title = '怪物池生成中，完成后再操作';
      });
    } catch (e) {}
  }
  /** 2026-11-21 用户：单独的怪物池生成按钮——严格从剧情原文抽词 + 本地模糊回库，不遍历全库进 prompt。 */
  async function llmMonsterPool(it, btn, msgEl) {
    if (!it) return;
    if (poolBusy) { if (OD.ui && OD.ui.toast) OD.ui.toast('怪物池正在生成，请稍候', 'warn'); return; }
    setPoolBusy(true);
    if (btn) { btn.disabled = true; btn.textContent = '🤖 提取中…'; }
    if (msgEl) msgEl.textContent = '读取剧本原文中…';
    let source = '';
    try {
      if (OD.srcPanel && OD.srcPanel.chunksFor) {
        const chunks = await OD.srcPanel.chunksFor(it.id);
        if (Array.isArray(chunks)) source = chunks.map(c => String((c && c.text) || '')).join('\n');
      }
    } catch (e) {}
    const bookText = ((it.description || '') + ' ' + (it.blurb || '') + ' ' +
      ((it.entries || []).map(e => [e.name, e.content, e.npc && (e.npc.role + ' ' + (e.npc.story || '')), e.region && e.region.desc].filter(Boolean).join(' ')).join(' ')) + ' ' +
      ((it.regions || []).map(r => r.name + ' ' + (r.desc || '')).join(' ')) + ' ' +
      ((it.npcs || []).map(n => n.name + ' ' + (n.role || '') + ' ' + (n.story || '')).join(' ')) + ' ' +
      ((it.encounterSets || []).map(x => [x.label, x.note, (OD.encounterSetSpecs ? OD.encounterSetSpecs(x) : []).map(y => y.type).join(' ')].filter(Boolean).join(' ')).join(' '))).replace(/\s+/g, ' ').trim();
    const text = (source + '\n' + bookText).replace(/\s+/g, ' ').trim();
    if (!text) {
      setPoolBusy(false);
      if (btn) { btn.disabled = false; btn.textContent = '🤖 LLM 生成怪物池'; }
      if (OD.ui && OD.ui.toast) OD.ui.toast('这本书还没有原文可提取', 'warn');
      return;
    }
    const found = new Set();
    try {
      if (OD.contentSearch && OD.contentSearch.mentionedMonsters) {
        OD.contentSearch.mentionedMonsters(text, 160).forEach(m => { if (m && m.id) found.add(m.id); });
      }
    } catch (e) {}
    const addByName = name => {
      if (!name) return;
      try {
        /* 严格回库：先按词/别名解析，再按名称做一次本地模糊检索；不信任 LLM 直接给 id。 */
        const m = (OD.resolveMonsterRef ? OD.resolveMonsterRef(name) : null) ||
          (OD.contentSearch ? (OD.contentSearch.monsters({ kw: String(name).slice(0, 30), includeNonPlayable: true, limit: 2 })[0] || null) : null);
        const id = m && (m.id || (m.m && m.m.id));
        if (id && OD.findMonster(id)) found.add(id);
      } catch (e) {}
    };
    let done = false;
    const finish = (extraNames, why) => {
      if (done) return;
      done = true;
      (extraNames || []).forEach(addByName);
      const fresh = poolSetsOf(it);
      const before = fresh.mons.size;
      found.forEach(id => fresh.mons.add(id));
      const added = fresh.mons.size - before;
      if (added) {
        if (persistPools(it, Array.from(fresh.mons), Array.from(fresh.items))) {
          it.monsterPool = Array.from(fresh.mons);
          refreshCounts(it);
          drawPool(it);
        }
      }
      setPoolBusy(false);
      if (btn) { btn.disabled = false; btn.textContent = '🤖 LLM 生成怪物池'; }
      const matched = found.size;
      if (msgEl) msgEl.textContent = '已加入 ' + added + ' 只（原文命中的 ' + matched + ' 只' + (added ? '' : ' 均已在本池') + '）' + (why ? ' · ' + why : '');
      if (OD.ui && OD.ui.toast) OD.ui.toast('怪物池：新增 ' + added + ' 只' +
        (added ? '' : (matched ? '（原文命中的怪物都已在本池）' : '（原文没有可回库的怪名）')) +
        (why ? '（' + why + '）' : ''), added ? 'ok' : 'warn');
    };
    if (!OD.llm || !OD.llm.chat || !OD.llm.enabled || !OD.llm.enabled()) { finish([], '未配置 LLM，仅用原文点名'); return; }
    const parseTerms = txt => {
      let names = [];
      try {
        const j = OD.llm.extractJson ? OD.llm.extractJson(txt) : JSON.parse(txt);
        const raw = Array.isArray(j) ? j : ((j && (j.terms || j.names || j.monsters || j.list)) || []);
        names = (Array.isArray(raw) ? raw : []).map(x => typeof x === 'string' ? x : (x && (x.text || x.name)) || '').filter(Boolean);
      } catch (e) { names = []; }
      return names.slice(0, 40);
    };
    /* DeepSeek JSON 模式偶发 HTTP 200 + 空 content；空回执时降级重试一次（不开 json 模式、缩短原文），
       仍空才回退到确定性原文点名。 */
    const askOnce = (src, label, useJson) => OD.llm.chat([
      { role: 'system', content: '你是剧情文本抽取器，不是怪物设计师。只允许从用户给出的【原文】中找出“在战斗/遭遇里可能作为敌人或怪物出现的词或短语”。必须逐字来自原文；能回抄原文证据就回抄。允许原文中的泛指（如“食人魔”“巨魔”“狂战士”）；不要凭 D&D 记忆补充原文没有的词；不要列普通 NPC、地名、物品。只返回严格 JSON：{"terms":[{"text":"原文词","evidence":"原文短句"}]}，最多 40 条。' },
      { role: 'user', content: '【原文开始】\n' + src + '\n【原文结束】' }
    ], useJson ? { json: true, tag: label, temperature: 0.1, maxTokens: 900 } : { tag: label, temperature: 0.1, maxTokens: 900 });
    if (msgEl) msgEl.textContent = 'LLM 严格从原文抽词中…（只回原文词，不把全库塞进 prompt）';
    askOnce(text.slice(0, 12000), '冒险书怪物池·原文抽词', true).then(txt => {
      const names = parseTerms(txt);
      if (names.length) { finish(names, 'LLM 原文抽词 + 本地模糊匹配'); return; }
      if (msgEl) msgEl.textContent = 'LLM 空回执，降级重试中…';
      return askOnce(text.slice(0, 7000), '冒险书怪物池·原文抽词·重试', false).then(txt2 => {
        const names2 = parseTerms(txt2);
        finish(names2, names2.length ? 'LLM 重试抽词 + 本地模糊匹配' : 'LLM 两次空回执，已用原文点名兜底');
      }).catch(() => finish([], 'LLM 重试失败，已用原文点名兜底'));
    }).catch(() => finish([], 'LLM 不可达，仅用原文点名'));
  }
  /** 2026-11-21 用户：物品池版本——同样严格从剧情原文抽词，再回本地物品库模糊匹配。 */
  async function llmItemPool(it, btn, msgEl) {
    if (!it) return;
    if (poolBusy) { if (OD.ui && OD.ui.toast) OD.ui.toast('池正在生成，请稍候', 'warn'); return; }
    setPoolBusy(true);
    if (btn) { btn.disabled = true; btn.textContent = '🤖 提取中…'; }
    if (msgEl) msgEl.textContent = '读取剧本原文中…';
    let source = '';
    try {
      if (OD.srcPanel && OD.srcPanel.chunksFor) {
        const chunks = await OD.srcPanel.chunksFor(it.id);
        if (Array.isArray(chunks)) source = chunks.map(c => String((c && c.text) || '')).join('\n');
      }
    } catch (e) {}
    const bookText = ((it.description || '') + ' ' + (it.blurb || '') + ' ' +
      ((it.entries || []).map(e => [e.name, e.content, e.npc && (e.npc.role + ' ' + (e.npc.story || '')), e.region && e.region.desc].filter(Boolean).join(' ')).join(' ')) + ' ' +
      ((it.regions || []).map(r => r.name + ' ' + (r.desc || '')).join(' ')) + ' ' +
      ((it.npcs || []).map(n => n.name + ' ' + (n.role || '') + ' ' + (n.story || '')).join(' ')) + ' ' +
      ((it.questItemIdeas || []).map(q => [q.name, q.desc].filter(Boolean).join(' ')).join(' ')) + ' ' +
      ((it.encounterSets || []).map(x => [x.label, x.note].filter(Boolean).join(' ')).join(' '))).replace(/\s+/g, ' ').trim();
    const text = (source + '\n' + bookText).replace(/\s+/g, ' ').trim();
    if (!text) {
      setPoolBusy(false);
      if (btn) { btn.disabled = false; btn.textContent = '🤖 LLM 生成物品池'; }
      if (OD.ui && OD.ui.toast) OD.ui.toast('这本书还没有原文可提取', 'warn');
      return;
    }
    const found = new Set();
    try {
      const arr = Array.isArray(OD.ITEMS) ? OD.ITEMS : Object.values(OD.ITEMS || {});
      arr.forEach(x => {
        if (!x || !x.id || !x.name || String(x.name).length < 2) return;
        if (text.indexOf(x.name) >= 0 && OD.findItem(x.id)) found.add(x.id);
      });
    } catch (e) {}
    const addByName = name => {
      if (!name) return;
      try {
        const m = (OD.resolveItemRef ? OD.resolveItemRef(name) : null) ||
          (OD.contentSearch ? (OD.contentSearch.items({ kw: String(name).slice(0, 30), limit: 2 })[0] || null) : null);
        const id = m && (m.id || (m.item && m.item.id));
        if (id && OD.findItem(id)) found.add(id);
      } catch (e) {}
    };
    let done = false;
    const finish = (extraNames, why) => {
      if (done) return;
      done = true;
      (extraNames || []).forEach(addByName);
      const fresh = poolSetsOf(it);
      const before = fresh.items.size;
      found.forEach(id => fresh.items.add(id));
      const added = fresh.items.size - before;
      if (added) {
        if (persistPools(it, Array.from(fresh.mons), Array.from(fresh.items))) {
          it.itemPool = Array.from(fresh.items);
          refreshCounts(it);
          drawPool(it);
        }
      }
      setPoolBusy(false);
      if (btn) { btn.disabled = false; btn.textContent = '🤖 LLM 生成物品池'; }
      const matched = found.size;
      if (msgEl) msgEl.textContent = '已加入 ' + added + ' 件（原文命中的 ' + matched + ' 件' + (added ? '' : ' 均已在本池') + '）' + (why ? ' · ' + why : '');
      if (OD.ui && OD.ui.toast) OD.ui.toast('物品池：新增 ' + added + ' 件' +
        (added ? '' : (matched ? '（原文命中的物品都已在本池）' : '（原文没有可回库的物品名）')) +
        (why ? '（' + why + '）' : ''), added ? 'ok' : 'warn');
    };
    if (!OD.llm || !OD.llm.chat || !OD.llm.enabled || !OD.llm.enabled()) { finish([], '未配置 LLM，仅用原文点名'); return; }
    const parseTerms = txt => {
      let names = [];
      try {
        const j = OD.llm.extractJson ? OD.llm.extractJson(txt) : JSON.parse(txt);
        const raw = Array.isArray(j) ? j : ((j && (j.terms || j.items || j.names || j.list)) || []);
        names = (Array.isArray(raw) ? raw : []).map(x => typeof x === 'string' ? x : (x && (x.text || x.name)) || '').filter(Boolean);
      } catch (e) { names = []; }
      return names.slice(0, 40);
    };
    const askOnce = (src, label, useJson) => OD.llm.chat([
      { role: 'system', content: '你是剧情物品抽取器，不是数据设计师。只允许从用户给出的【原文】中找出“可能作为物品、装备、消耗品、战利品或任务道具出现的词或短语”。必须逐字来自原文；能回抄原文证据就回抄。不要凭 D&D 记忆补充原文没有的物品；不要列普通地名、人物、怪物。只返回严格 JSON：{"terms":[{"text":"原文词","evidence":"原文短句"}]}，最多 40 条。' },
      { role: 'user', content: '【原文开始】\n' + src + '\n【原文结束】' }
    ], useJson ? { json: true, tag: label, temperature: 0.1, maxTokens: 900 } : { tag: label, temperature: 0.1, maxTokens: 900 });
    if (msgEl) msgEl.textContent = 'LLM 严格从原文抽物品词中…';
    askOnce(text.slice(0, 12000), '冒险书物品池·原文抽词', true).then(txt => {
      const names = parseTerms(txt);
      if (names.length) { finish(names, 'LLM 原文抽词 + 本地模糊匹配'); return; }
      if (msgEl) msgEl.textContent = 'LLM 空回执，降级重试中…';
      return askOnce(text.slice(0, 7000), '冒险书物品池·原文抽词·重试', false).then(txt2 => {
        const names2 = parseTerms(txt2);
        finish(names2, names2.length ? 'LLM 重试抽词 + 本地模糊匹配' : 'LLM 两次空回执，已用原文点名兜底');
      }).catch(() => finish([], 'LLM 重试失败，已用原文点名兜底'));
    }).catch(() => finish([], 'LLM 不可达，仅用原文点名'));
  }
  function poolHtml(it) {
    const st = poolUiOf(it), sets = poolSetsOf(it);
    return '<div class="bk-sec">🎒 配比 <span class="hint">勾选的条目 = 建团时给 LLM 的明确层（只影响生成，不影响规则）' +
      '。<b style="color:var(--ok,#7fd18b)">✔ 勾选即保存</b>（2026-09-26 起改的：原来只改内存、' +
      '忘了点保存按钮就白干）</span></div>' +
      '<div class="bk-pools">' +
        '<div class="bk-poolnav">' +
          '<button class="pvbtn" data-ptab="monster">👹 怪物池 <b>' + sets.mons.size + '</b></button>' +
          '<button class="pvbtn" data-ptab="item">🎁 物品池 <b>' + sets.items.size + '</b></button>' +
          '<input type="text" data-pkw placeholder="搜索名称…" value="' + esc(st.kw) + '">' +
          '<select data-pcr title="只看某个固定 CR 的怪物（按 CR 分块排列）">' + crOptionsHtml(st.cr) + '</select>' +
          '<label class="hint" title="只显示 SRD 5.1 名单里的条目（CC-BY-4.0）"><input type="checkbox" data-psrd' + (st.srd ? ' checked' : '') + '> SRD 5.1</label>' +
          '<button class="pvbtn" data-pclear>清空本池</button>' +
          '<button class="pvbtn" data-allmpool title="从冒险书原文提取/模糊匹配怪物，追加进怪物池">🤖 LLM 生成怪物池</button>' +
          '<button class="pvbtn" data-allitempool title="从冒险书原文提取/模糊匹配物品，追加进物品池">🤖 LLM 生成物品池</button>' +
          '<span class="hint" data-poolmsg></span>' +
        '</div>' +
        '<div class="bk-poollist" data-plist></div>' +
      '</div>' +
      /* 2026-10-06 用户 G-1：「很难注意到这里还有个 MOD 集合」⇒ 搬到导航栏独立一段（见 `renderModPacks`），
         这里只留一句指路，不再重复渲染（同一份数据两处画 = 迟早不一致）。 */
      (MOD_ON && modData() && modData().allPacks().length
        ? '<div class="pvtext" style="margin-top:8px">🧩 要按 MOD 集合整包勾选，去上面导航栏的「🧩 MOD 集合」那一段。</div>' : '') +
      encounterSetsHtml(it);
  }
  /* ---------------- 🧩 按 MOD 集合勾选（2026-10-01 用户第 4 条尾） ----------------
     用户原话：「在冒险书勾选模组 MOD 时，应该是**按照 MOD（法术集）勾选**——比如瓦克拉娜德的死灵法术模组，
     它有多个属于它自己模组的法术，它们都隶属于同一个 MOD，**勾选代表加入了所有该 MOD 的法术**」。
     ⇒ 所以这里勾的是**集合**，不是单条：勾一下 = 把该集合里全部条目加进对应的池（怪→怪物池 / 物→物品池 /
     法→法术池），并记下 book.modPacks（删集合时能反查被谁引用）。取消勾 = 把这些 id 从池里摘掉。 */
  function packKindCn(k) { const m = modData(); return (m && m.KIND_CN[k]) || k; }
  function packKindIcon(k) { const m = modData(); return (m && m.KIND_ICON[k]) || '🧩'; }
  /** 一条 MOD 条目的**紧凑简介**（名称 + 最有用那一项数值 + 一句话描述）——
      2026-10-06 用户：「冒险书那里的 mod 勾选，可以再给一些该 mod 下法术的详细信息」。
      三个库各取各的关键项：法术 = 环级 + 学派；怪物 = CR + 类型；物品 = 类别 + 稀有度。
      ⚠ 都走现成查找器（`OD.findSpell/findMonster/findItem`，MOD 条目早已合并进同一批表）——不另造一份数据。 */
  /** 属性值转义：`esc` **不转义引号**，而这里要把**用户写的描述**塞进 `title="…"` ⇒
      一个英文双引号就能把整行 HTML 撕开（别处靠"描述里没引号"侥幸，这里不赌）。 */
  const escAttr = s => esc(s).replace(/"/g, '&quot;');
  function packEntryBrief(kind, id) {
    if (kind === 'spell') {
      /* ⚠ 用**模块内**的 `spellById`（`OD.SKILLS` 优先 → 再兜底）——全库并没有 `OD.findSpell(id)` 这个口，
         写错了会静默拿到 null、清单变空（本轮踩过）。 */
      const sp = spellById(id) || (modData() && modData().findMod('spell', id)) || null;
      const lv = sp && sp.level != null ? (sp.level === 0 ? '戏法' : sp.level + ' 环') : '';
      const ex = (OD.DB_EXTRA && OD.DB_EXTRA.spells && OD.DB_EXTRA.spells[id]) || null;
      const sch = (ex && ex.school) || '';
      return { name: (sp && sp.name) || id, tag: [lv, sch].filter(Boolean).join(' · '),
        desc: sp && sp.desc ? String(sp.desc).replace(/\s+/g, ' ') : '' };
    }
    if (kind === 'monster') {
      const m = (OD.findMonster && OD.findMonster(id)) || null;
      return { name: (m && m.name) || id, tag: [m && m.cr ? 'CR ' + m.cr : '', (m && (m.tags || [])[0]) || ''].filter(Boolean).join(' · '),
        desc: (m && m.desc) || '' };
    }
    const it2 = (OD.findItem && OD.findItem(id)) || null;
    return { name: (it2 && it2.name) || id, tag: [(it2 && it2.category) || '', (it2 && it2.rarity) || ''].filter(Boolean).join(' · '),
      desc: (it2 && it2.desc) || '' };
  }
  function modPacksHtml(it) {
    const md = modData();
    if (!md) return '';
    const allPacks = md.allPacks();
    if (!allPacks.length) return '';
    /* 2026-10-10 片 5（能力层）：动作/能力是**模板库**——冒险书的配比只有"怪/物/法"三个池，
       它们勾了也没有池可进（原来那个三元表达式会把动作集合的 id 塞进**法术池**，属于真错）。
       ⇒ ① 配比区只列可入池的三类集合；② 其余集合给一行说明（免得"我建了集合这里怎么没有"）。 */
    const POOLABLE = ['monster', 'item', 'spell'];
    const packs = allPacks.filter(p => POOLABLE.indexOf(p.kind) >= 0);
    const templPacks = allPacks.filter(p => POOLABLE.indexOf(p.kind) < 0);
    const CAP = 12;   // 行内最多列 12 条（再多就折叠——悬停 title 里有全量）
    return '<div class="bk-sec" style="margin-top:10px">🧩 MOD 集合 <span class="hint">勾一个集合 = 把里面<b>所有</b>条目加进对应的池' +
      '（法术集 → 法术池）；取消勾选就摘掉。单条增删去上面的池里点。展开的清单只是**给你看内容**，勾不勾单条不影响。</span></div>' +
      '<div class="bk-modpacks" data-modpacks>' + packs.map(p => {
        const recs = md.recordsOfPack(p.kind, p.id);
        const ids = recs.map(r => r.id);
        const briefs = recs.map(r => packEntryBrief(p.kind, r.id));
        const shown = briefs.slice(0, CAP);
        const more = briefs.length > CAP ? ' …另有 ' + (briefs.length - CAP) + ' 条（悬停看全部）' : '';
        const tip = briefs.map(b => b.name + (b.tag ? '（' + b.tag + '）' : '') + (b.desc ? '：' + b.desc.slice(0, 120) : '')).join('\n');
        return '<label class="bk-pick" data-mpackrow="' + esc(p.id) + '" title="' + escAttr(tip || '这个集合里还没有条目') + '">' +
          '<input type="checkbox" data-mpack="' + esc(p.id) + '">' +
          '<span style="flex:1;min-width:0">' + packKindIcon(p.kind) + ' <b>' + esc(p.name) + '</b> <span class="hint">' + esc(packKindCn(p.kind)) + '集 · ' +
          '<b data-mpackstat>' + ids.length + '/' + ids.length + '</b> 条已勾</span>' +
          /* 2026-10-06：展开清单 = 名称 + 关键项（环级/学派 · CR/类型 · 类别/稀有度） */
          '<span class="hint" style="display:block;margin-top:2px;line-height:1.6">' +
          (briefs.length ? shown.map(b => esc(b.name) + (b.tag ? '<i class="ig-note">（' + esc(b.tag) + '）</i>' : '')).join('、') + more
            : '（这个集合里还没有条目）') +
          '</span></span></label>';
      }).join('') + '</div>' +
      (templPacks.length
        ? '<div class="pvtext hint" style="margin-top:6px">另有 ' + templPacks.length + ' 个<b>模板库集合</b>（⚔ 动作 / ⚡ 能力）不参与配比：' +
          '它们在【手册与数据库】里管理，怪物/NPC 通过"引用"来使用它们（不是按本书勾选）。</div>'
        : '');
  }
  /** 勾/取消一个 MOD 集合：整包子项进池（写失败返回 false，调用方还原勾） */
  function togglePack(it, packId, on) {
    if (editorBusy(it)) return false;
    const md = modData();
    const pack = md && md.findPack(packId);
    if (!pack) return false;
    const sets = poolSetsOf(it);
    /* 2026-10-10 片 5：非"怪/物/法"的集合（动作/能力模板库）**不进任何池**——
       原写法会把它当法术集合，把动作 id 塞进 spellPool（既错又会污染建团配比）。 */
    if (['monster', 'item', 'spell'].indexOf(pack.kind) < 0) {
      OD.ui.toast('这是模板库集合（' + (pack.kind === 'action' ? '⚔ 动作' : '⚡ 能力') + '），不参与冒险书配比——怪物/NPC 用"引用"来使用它', 'warn');
      return false;
    }
    const ids = md.recordsOfPack(pack.kind, packId).map(r => r.id);
    const set = pack.kind === 'monster' ? sets.mons : (pack.kind === 'item' ? sets.items : sets.spells);
    ids.forEach(id => { if (on) set.add(id); else set.delete(id); });
    const packs = new Set(sets.packs);
    if (on) packs.add(packId); else packs.delete(packId);
    const mons = Array.from(sets.mons), items = Array.from(sets.items);
    const spells = Array.from(sets.spells), packArr = Array.from(packs);
    if (!persistPools(it, mons, items, spells, packArr)) return false;
    it.monsterPool = mons; it.itemPool = items; it.spellPool = spells; it.modPacks = packArr;   // 就地同步（连续勾选累加）
    refreshCounts(it);
    return true;
  }
  /** 勾选框绑定（配比页与 MOD 集合页共用；`root` 给哪个就绑哪个）。 */
  function bindModPacksIn(root, it) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('[data-mpack]').forEach(cb => {
      const pid = cb.getAttribute ? cb.getAttribute('data-mpack') : ((cb.dataset || {}).mpack || '');
      cb.onchange = () => { if (!togglePack(it, pid, cb.checked)) cb.checked = !cb.checked; };
    });
  }
  function bindModPacks(it) { bindModPacksIn($(cfg.detail), it); }
  /* ---------------- 🧩 MOD 集合（独立一段；2026-10-06 用户 G-1） ----------------
     用户原话：「讲道理很难注意到这里还有个 MOD 集合（除非 MOD 很多的情况下），单独给个导航栏，
     和 📜 冒险设定 🧾 源剧本文本 📚 词条与配比 并列？」
     ⇒ 从「🎒 配比」里搬出来渲染到 `#swModPacks`（导航栏第 4 段）。
     ⚠ 数据仍是**同一份**（`book.modPacks` + 各池）：渲染走 `modPacksHtml`、勾选走 `togglePack`、
       数字走 `paintPackRows`——不是第二套逻辑。 */
  function renderModPacks() {
    if (!MOD_ON) return false;
    const host = document.getElementById(['sw', 'ModPacks'].join(''));
    if (!host) return false;
    const it = OD.store.findBook(selId);
    const md = modData();
    const packs = (md && md.allPacks()) || [];
    host.innerHTML = !packs.length
      ? '<div class="pvtext" style="color:var(--text-dim)">还没有任何 MOD 集合——先去【📚 手册与数据库】把法术/怪物/物品收进一个集合，'
        + '再回这里勾选（勾一下 = 里面**所有**条目进这本书对应的池）。</div>'
      : (modPacksHtml(it) || '<div class="pvtext">这本书当前不可编辑（先选中一本）。</div>');
    bindModPacksIn(host, it);
    if (it) paintPackRows(host, poolSetsOf(it));
    return true;
  }
  function drawPool(it) {
    const st = poolUiOf(it), sets = poolSetsOf(it);
    const list = $(cfg.detail);
    if (!list) return;
    st.tab = (st.tab === 'item') ? 'item' : 'monster';       // 自愈：非法页签落到怪物池
    list.querySelectorAll('[data-ptab]').forEach(b => b.classList.toggle('on', b.dataset.ptab === st.tab));
    const box = list.querySelector('[data-plist]');
    if (!box) return;
    const isMon = st.tab === 'monster';
    const set = isMon ? sets.mons : sets.items;
    /* 2026-10-19 用户：「怪物配比按照 CR 等级排列、分块」+「搜索那一栏加固定 CR 筛选」。
       ⇒ 怪物先按 OD.crNum 升序，再按 CR 分组（CR 0 / 1/8 / 1/4 … / 30，未知排最后）；
         下拉是**精确 CR**（不是区间），选项只列库里真实存在的 CR。 */
    const all = isMon
      ? (OD.MONSTERS || []).map(m => ({
          id: m.id, name: m.name, cr: m.cr, crKey: crKeyOf(m.cr),
          crVal: (OD.crNum ? OD.crNum(m.cr) : null),
          sub: (m.tags || []).join(' / ') || '—'
        }))
      : Object.values(OD.ITEMS || {}).map(x => ({ id: x.id, name: x.name, sub: (x.category || '') + (x.rarity ? ' · ' + x.rarity : '') }));
    const kw = st.kw.toLowerCase();
    let flt = all.filter(x => !kw || String(x.name).toLowerCase().indexOf(kw) !== -1);
    if (isMon && st.cr) flt = flt.filter(x => x.crKey === st.cr);
    if (st.srd && OD.srdHas) flt = flt.filter(x => OD.srdHas(isMon ? 'monster' : 'item', x.name));
    if (isMon) flt.sort((a, b) => {
      if (a.crVal == null && b.crVal == null) return a.name < b.name ? -1 : 1;
      if (a.crVal == null) return 1;
      if (b.crVal == null) return -1;
      return (a.crVal - b.crVal) || (a.name < b.name ? -1 : 1);
    });
    const crSel = list.querySelector('[data-pcr]');
    if (crSel) { crSel.disabled = !isMon; crSel.value = isMon ? st.cr : ''; }
    /* 2026-11-21 用户：3714 条全量库不能一次画完；按滚动/按钮分步加载。 */
    const shown = Math.max(80, Number(st.shown) || 120);
    const vis = flt.slice(0, shown);
    const remain = Math.max(0, flt.length - vis.length);
    if (!flt.length) {
      const extra = isMon && st.cr ? '（当前 CR 筛选：' + crLabelOf(st.cr) + '）' : '';
      box.innerHTML = '<div class="pvtext" style="padding:10px">没有匹配条目' + extra + '</div>';
    } else if (isMon) {
      const groups = {};
      vis.forEach(x => {
        if (!groups[x.crKey]) groups[x.crKey] = { key: x.crKey, v: x.crVal, items: [] };
        groups[x.crKey].items.push(x);
      });
      const order = Object.keys(groups).sort((a, b) => {
        const av = groups[a].v, bv = groups[b].v;
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return av - bv;
      });
      box.innerHTML = order.map(k => {
        const g = groups[k];
        return '<div class="bk-cr-group" data-crgroup="' + esc(k) + '">' +
          '<div class="bk-cr-head"><b>' + esc(crLabelOf(g.v)) + '</b><span class="hint">' + g.items.length + ' 只</span></div>' +
          g.items.map(x => '<label class="bk-pick"><input type="checkbox" data-pk="' + esc(x.id) +
            '" data-cr="' + esc(x.crKey) + '"' + (set.has(x.id) ? ' checked' : '') + '>' +
            '<span><b>' + esc(x.name) + '</b> <span class="hint">' + esc(x.sub) + '</span></span></label>').join('') +
          '</div>';
      }).join('');
    } else {
      box.innerHTML = vis.map(x => '<label class="bk-pick"><input type="checkbox" data-pk="' + esc(x.id) +
        '"' + (set.has(x.id) ? ' checked' : '') + '><span><b>' + esc(x.name) + '</b> <span class="hint">' +
        esc(x.sub) + '</span></span></label>').join('');
    }
    if (remain) {
      box.innerHTML += '<div class="bk-more" data-pmore="1" style="padding:8px 10px;color:var(--text-dim);font-size:12px;cursor:pointer">▾ 滚动或点击加载更多（剩余 ' + remain + '）</div>';
      const more = box.querySelector('[data-pmore]');
      if (more) more.onclick = () => { st.shown = shown + 120; const top = box.scrollTop; drawPool(it); box.scrollTop = top; };
    }
    box.onscroll = () => {
      if (box.scrollTop + box.clientHeight < box.scrollHeight - 80) return;
      if (st._loadingMore) return;
      st._loadingMore = true;
      st.shown = shown + 120;
      const top = box.scrollTop;
      drawPool(it);
      box.scrollTop = top;
      setTimeout(() => { st._loadingMore = false; }, 120);
    };
    box.querySelectorAll('[data-pk]').forEach(cb => {
      cb.onchange = () => {
        /* 勾了就写库；写失败（存储满/只读/编辑器占用）⇒ 把勾**还原**，不留"看着勾上了其实没存"的假象 */
        if (!togglePool(it, st.tab, cb.dataset.pk, cb.checked)) cb.checked = !cb.checked;
      };
    });
  }
  function bindPools(it) {
    const box = $(cfg.detail);
    if (!box) return;
    const st = poolUiOf(it);
    box.querySelectorAll('[data-ptab]').forEach(b => {
      b.onclick = () => { st.tab = b.dataset.ptab; st.kw = ''; st.shown = 120; const k = box.querySelector('[data-pkw]'); if (k) k.value = ''; drawPool(it); };
    });
    const kw = box.querySelector('[data-pkw]');
    if (kw) kw.oninput = () => { st.kw = kw.value.trim(); st.shown = 120; drawPool(it); };
    const cr = box.querySelector('[data-pcr]');
    if (cr) cr.onchange = () => { st.cr = cr.value; st.shown = 120; drawPool(it); };
    const srd = box.querySelector('[data-psrd]');
    if (srd) srd.onchange = () => { st.srd = !!srd.checked; drawPool(it); };
    const clr = box.querySelector('[data-pclear]');
    if (clr) clr.onclick = () => clearPool(it);
    const aiPool = box.querySelector('[data-allmpool]');
    if (aiPool) aiPool.onclick = () => llmMonsterPool(it, aiPool, box.querySelector('[data-poolmsg]'));
    const aiItemPool = box.querySelector('[data-allitempool]');
    if (aiItemPool) aiItemPool.onclick = () => llmItemPool(it, aiItemPool, box.querySelector('[data-poolmsg]'));
    /* ⚠ 2026-09-26（`gr135`）这里原来有个「↻ 从库重读」按钮，**已删**。
       用户原话：「**不要从库重读，我们只是扮演玩家在这里做这些操作**」——
       配比勾选本来就是即改即存（`togglePool` 当场落库），界面与库**不可能不一致**
       ⇒ 那个按钮既没有存在理由，也在暗示"界面可能和库里不一样"，是**开发者视角的补丁**，不该出现在玩家面上。 */
    drawPool(it);
    bindModPacks(it);
    refreshCounts(it);          // 集合块的「已勾 N/M」与池数字同源
    bindEncounterSets(it);
  }

  /* ---------------- ⚔ CR 遭遇组（2026-09-26 用户第 10 项） ----------------
     放在配比区（怪物池/物品池）**下面**；剧情组带章节/区域标签，公用组只按 CR。
     生成 = LLM 草稿（`OD.llmGenEncounterSets`）；落库口径与池一致（写回这本书本来那一层）。 */
  function persistEncounterSets(it, list) {
    if (kind === 'script') {
      const s = JSON.parse(JSON.stringify(objectOf(it) || it));
      delete s.source;
      s.llm = Object.assign({}, s.llm || {}, { encounterSets: list });
      return writeBookLayer('script', s).ok;
    }
    const merged = Object.assign({}, objectOf(it) || it, { encounterSets: list });
    delete merged.source; delete merged.derivedFromScript;
    return writeBookLayer('worldbook', merged).ok;
  }
  function esList(it) { return OD.encounterSetsOf(it).map(x => Object.assign({}, x)); }
  const esIsAmb = st => !!(st && st.kind === 'ambient');
  /** 一行遭遇组。`idx` = 在**整份列表**里的下标（删除/编辑按它；两种 kind 共用一份数组）；
      `num` = 在本段里的显示序号（剧情 #1… / 非剧情 #A1…）。 */
  function esRow(st, num, idx, amb) {
    const specs = OD.encounterSetSpecs(st) || [];
    const tag = amb ? '非剧情' : (st.kind === 'public' ? '公用' : '剧情');
    const where = amb
      ? (' · ' + (st.region || '任何地方'))
      : ((st.kind === 'public') ? ''
        : (' · ' + (st.chapter ? '第' + st.chapter + '章' : '任意章') + (st.region ? ' · ' + st.region : '')));
    return '<div class="bk-es">' +
      '<div class="bk-es-h"><span class="bk-es-num">#' + (amb ? 'A' : '') + num + '</span><b>' + esc(st.label || st.id) + '</b>' +
      /* 2026-09-26（gr155）用户：「我在遭遇列表看不到序号」——组序号在这里，**与游戏内 `enc <序号>` 同一套** */
      '<span class="bk-es-tag">' + tag + ' · CR ' + (st.cr != null ? st.cr : '?') + esc(where) +
      ' · 进冒险后 ' + (amb ? 'enc amb ' + num : 'enc ' + num) + ' 试打</span>' +
      '<button class="pvbtn" data-esedit="' + idx + '" title="编辑这一组（组名/CR/章节/区域/怪物）">✎</button>' +
      '<button class="pvbtn" data-esdel="' + idx + '" title="删除这一组">🗑</button></div>' +
      '<div class="bk-es-b">' + esc(specs.map(x => x.type + '×' + x.count).join('、') || '（无有效怪物）') +
      (st.note ? '　<span class="hint">' + esc(st.note) + '</span>' : '') + '</div></div>';
  }
  function encounterSetsHtml(it) {
    const all = esList(it);
    /* 2026-10-19 用户：非剧情遭遇（kind:'ambient'）单独一段，**放在剧情遭遇组下面**。
       同一份 `encounterSets`（落库/编辑器保护/LLM 生成全复用），但消费口径完全不同：
       它不进档案 ⇒ 不推进剧情/不解锁区域/不计入任务与章节完成度，DM 随时可触发。 */
    const plot = all.map((st, i) => ({ st, i })).filter(x => !esIsAmb(x.st));
    const amb = all.map((st, i) => ({ st, i })).filter(x => esIsAmb(x.st));
    return '<div class="bk-sec">⚔ 剧情遭遇组 <span class="hint">剧情组带章节/区域标签；冒险时<b>预设组优先</b>，' +
      '**公用遭遇一律用库里那套 CR 表兜底**（2026-09-26 用户第 1 项：不再单列公用组）</span></div>' +
      '<div class="bk-eslist" data-eslist>' +
        (plot.length ? plot.map((x, n) => esRow(x.st, n + 1, x.i, false)).join('') : '<div class="pvtext">（还没有遭遇组——用下面按钮生成或手动加）</div>') +
      '</div>' +
      '<div class="bk-poolnav" style="margin-top:8px">' +
        '<button class="pvbtn" data-esgen="story">🤖 生成剧情遭遇组（按章/区域）</button>' +
        '<button class="pvbtn" data-esadd="story">＋ 手动加一组</button>' +
        (plot.length ? '<button class="pvbtn" data-esclear="story">清空剧情遭遇组</button>' : '') +
      '</div>' +
      /* ---- 非剧情遭遇（2026-10-19 用户："不用推进剧情就能随时触发的遭遇战"） ---- */
      '<div class="bk-sec" style="margin-top:16px">🎲 非剧情遭遇 <span class="hint">不推进剧情 / 不解锁区域 / 不进任务；' +
        'DM 在玩家<b>犯法、惹事、街头闲逛、野外赶路</b>时随时触发（本地警卫/巡捕/地痞/野兽/事故），可重复使用。' +
        '<b>不进档案</b>，所以打完既不会开新路，也不会占掉主线遭遇</span></div>' +
      '<div class="bk-eslist" data-eslist-amb>' +
        (amb.length ? amb.map((x, n) => esRow(x.st, n + 1, x.i, true)).join('')
          : '<div class="pvtext">（还没有非剧情遭遇——点下面按钮按剧情生成，或手动加一场）</div>') +
      '</div>' +
      '<div class="bk-poolnav" style="margin-top:8px">' +
        '<button class="pvbtn" data-esgen="ambient">🤖 生成非剧情遭遇（按剧情/地区）</button>' +
        '<button class="pvbtn" data-esadd="ambient">＋ 手动加一场</button>' +
        (amb.length ? '<button class="pvbtn" data-esclear="ambient">清空非剧情遭遇</button>' : '') +
      '</div>';
  }
  function saveEncSets(it, list, msg) {
    if (!persistEncounterSets(it, list)) { OD.ui.toast('遭遇组写盘失败（存储可能已满）', 'warn'); return false; }
    it.encounterSets = list;
    if (OD.panelScriptworld && OD.panelScriptworld.onBookListChanged) OD.panelScriptworld.onBookListChanged();
    if (msg) OD.ui.toast(msg, 'ok');
    return true;
  }
  function bindEncounterSets(it) {
    const box = $(cfg.detail);
    if (!box) return;
    box.querySelectorAll('[data-esdel]').forEach(b => {
      b.onclick = () => {
        const list = esList(it); list.splice(Number(b.dataset.esdel), 1);
        if (saveEncSets(it, list, '已删除遭遇组')) render();
      };
    });
    /* 2026-10-09 用户第 31 条：**编辑**入口（原来只有删除，遭遇组改不了）。 */
    box.querySelectorAll('[data-esedit]').forEach(b => {
      b.onclick = () => {
        const i = Number(b.dataset.esedit), cur = esList(it)[i] || null;
        openEsForm(it, i, esIsAmb(cur) ? 'ambient' : 'story');
      };
    });
    /* 清空**只清本段**（剧情/非剧情各一份）——旧版无条件 `[]`，会把另一段一起清掉。 */
    box.querySelectorAll('[data-esclear]').forEach(b => {
      b.onclick = () => {
        const amb = b.dataset.esclear === 'ambient';
        const list = esList(it).filter(st => esIsAmb(st) !== amb);
        if (saveEncSets(it, list, amb ? '已清空非剧情遭遇' : '已清空剧情遭遇组')) render();
      };
    });
    box.querySelectorAll('[data-esgen]').forEach(b => {
      b.onclick = () => genEncounterSets(it, b.dataset.esgen);
    });
    box.querySelectorAll('[data-esadd]').forEach(b => {
      b.onclick = () => openEsForm(it, -1, b.dataset.esadd === 'ambient' ? 'ambient' : 'story');
    });
  }
  async function genEncounterSets(it, kindName) {
    if (poolBusy) { OD.ui.toast('怪物池正在生成，完成后再生成遭遇组', 'warn'); return; }
    if (!OD.llmGenEncounterSets) { OD.ui.toast('LLM 生成接口未加载', 'warn'); return; }
    if (!OD.llm.enabled()) { OD.ui.toast('未配置 API Key：设置 → LLM', 'warn'); return; }
    const st = (kindName === 'public') ? 'public' : (kindName === 'ambient' ? 'ambient' : 'story');
    const cn = st === 'ambient' ? '非剧情' : (st === 'public' ? '公用' : '剧情');
    OD.ui.openOverlay('<div class="pvtext">⏳ 正在生成' + cn + '遭遇…</div>' +
      '<div class="pvtext" id="esGenLog" style="color:var(--text-dim)"></div>', { title: '🤖 ' + cn + '遭遇', cls: 'popup', maskClose: false });
    const put = m => { const el = $('esGenLog'); if (el) el.textContent = m; };
    let chunks = null;
    /* 2026-10-19：非剧情遭遇也**按剧情生成**（吃源文本），不止是纯 CR 随机表。 */
    if (st === 'story' || st === 'ambient') { try { if (OD.srcPanel && OD.srcPanel.chunksFor) { const c = await OD.srcPanel.chunksFor(it.id); if (Array.isArray(c)) chunks = c; } } catch (e) {} }
    let list = null;
    try {
      list = await OD.llmGenEncounterSets(it, { kind: st, chunks: chunks || undefined }, (stage, msg) => put(msg || stage));
    } catch (e) { OD.ui.toast('生成失败：' + ((e && e.message) || e), 'warn'); }
    OD.ui.closeOverlay();
    if (!list || !list.length) { OD.ui.toast('没有生成出可用的遭遇组', 'warn'); return; }
    /* 与已有同类合并（按 id 去重），**不删**用户已有的组 */
    const cur = esList(it);
    const seen = new Set(cur.map(x => x.id));
    const merged = cur.concat(list.filter(x => x && !seen.has(x.id)));
    if (saveEncSets(it, merged, '已生成 ' + list.length + ' 组' + cn + '遭遇（见下方列表）')) render();
  }
  function openEsForm(it, editIdx, kindName) {
    const amb = kindName === 'ambient';
    const cn = amb ? '非剧情遭遇' : '遭遇组';
    const body = OD.ui.openOverlay('', { title: (editIdx >= 0 ? '✎ 编辑' : '＋ 新增') + cn, cls: 'popup', maskClose: false });
    const cur = editIdx >= 0 ? (esList(it)[editIdx] || {}) : {};
    body.innerHTML =
      /* 2026-09-26 用户第 1 项：公用组撤掉 ⇒ 手动加的一律是剧情组（公用走库里 CR 表兜底）。 */
      '<div class="selrow"><label>组名</label><input type="text" id="esFormLabel" value="' + esc(cur.label || '') + '" placeholder="' +
        (amb ? '如：码头巡捕拦路 / 街口醉汉闹事' : '如：码头区·散塔林会伏击') + '"></div>' +
      '<div class="selrow"><label>CR</label><input type="text" id="esFormCr" value="' + esc(cur.cr != null ? cur.cr : '') + '" placeholder="如 3"></div>' +
      (amb ? '' :
        '<div class="selrow"><label>章节</label><input type="text" id="esFormCh" value="' + esc(cur.chapter || '') + '" placeholder="剧情组填 1/2/3…（公用组可空）"></div>') +
      '<div class="selrow"><label>' + (amb ? '常出没' : '区域') + '</label><input type="text" id="esFormRegion" value="' + esc(cur.region || '') +
        '" placeholder="' + (amb ? '地点名（可空 = 任何地方；不参与门控，随时可打）' : '地点名（可空=任意）') + '"></div>' +
      '<div class="selrow"><label>怪物</label><div style="display:flex;gap:6px;flex:1">' +
        '<input type="text" id="esFormEnemies" style="flex:1;min-width:0" value="' + esc((cur.enemies || []).map(x => x.type + '×' + x.count).join('、')) + '" placeholder="如：强盗×3、巨魔×1">' +
        /* 2026-09-26 用户追加：怪物栏右侧「🔍 从库中查找选择」——**内联展开**的二级查找面板
           （搜索名字/id/标签 → 逐只点选加入；不跳弹层，避免 ui.js 单层弹层把本表单顶掉）。 */
        '<button class="pvbtn" id="esMonPick" style="white-space:nowrap">🔍 从库中查找选择</button></div></div>' +
      '<div id="esMonPicker" style="display:none">' +
        '<div class="rowbtns" style="margin:0 0 6px 90px"><input type="text" id="esMonSearch" placeholder="搜索名字 / id / 标签…" style="flex:1"></div>' +
        '<div class="bk-poollist" id="esMonList" style="max-height:30vh;margin-left:90px"></div>' +
      '</div>' +
      '<div class="pvtext" id="esFormMsg" style="color:var(--danger)"></div>' +
      '<div class="ia-drop"><button class="nav primary" id="esFormGo">保存</button></div>';
    $('esFormGo').onclick = () => {
      const label = String(($('esFormLabel') || {}).value || '').replace(/\s+/g, ' ').trim().slice(0, 24);
      if (!label) { const m = $('esFormMsg'); if (m) m.textContent = '组名必填'; return; }
      const enemies = parseEsEnemies(String(($('esFormEnemies') || {}).value || ''));
      const specs = OD.encounterSetSpecs({ enemies: enemies });
      if (!specs) { const m = $('esFormMsg'); if (m) m.textContent = '怪物名一个都认不出来（要写库内名字或 id）'; return; }
      const st = {
        id: cur.id || ((amb ? 'amb-man-' : 'es-man-') + OD.hash32(label + enemies.length).toString(36)),
        kind: amb ? 'ambient' : 'story',
        label: label, cr: OD.crValue(($('esFormCr') || {}).value || 0) || 1,
        chapter: amb ? 0 : (Number(($('esFormCh') || {}).value) || 0),
        region: String(($('esFormRegion') || {}).value || '').trim().slice(0, 20),
        enemies: specs
      };
      const list = esList(it);
      if (editIdx >= 0) list[editIdx] = st; else list.push(st);
      OD.ui.closeOverlay();
      if (saveEncSets(it, list, amb ? '已保存非剧情遭遇' : '已保存遭遇组')) render();
    };
    bindEsMonPicker(it);   // 2026-09-26 用户追加：怪物栏右侧的库内查找面板
  }
  /** 「🔍 从库中查找选择」：**内联二级面板**——搜索怪物库（名字/id/标签），点「＋ 加入」把 `名字×N` 追加到怪物栏。
      2026-09-26 用户追加。⚠ 不跳新弹层：`OD.ui.openOverlay` 是单层的，开第二个会把本表单顶掉。 */
  function bindEsMonPicker(it) {
    const btn = $('esMonPick'), box = $('esMonPicker'), list = $('esMonList'), search = $('esMonSearch'), field = $('esFormEnemies');
    if (!btn || !box || !list) return;
    const draw = () => {
      const kw = String((search && search.value) || '').toLowerCase().trim();
      const all = (OD.MONSTERS || []).filter(m => m && (!kw ||
        (m.name || '').toLowerCase().indexOf(kw) !== -1 ||
        (m.id || '').toLowerCase().indexOf(kw) !== -1 ||
        (m.tags || []).some(t => String(t).toLowerCase().indexOf(kw) !== -1)));
      list.innerHTML = all.length ? all.slice(0, 200).map(m =>
        '<div class="bk-pick" style="cursor:default">' +
        '<span style="flex:1"><b>' + esc(m.name) + '</b> <span class="hint">' + esc(m.id) + ' · CR ' + esc(String(m.cr)) +
        (m.tags && m.tags.length ? ' · ' + esc(m.tags.join('/')) : '') + '</span></span>' +
        '<input type="number" min="1" max="8" value="1" data-mn="' + esc(m.id) + '" style="width:54px">' +
        '<button class="pvbtn" data-madd="' + esc(m.id) + '">＋ 加入</button></div>').join('')
        : '<div class="pvtext" style="padding:10px">没有匹配的怪物</div>';
      list.querySelectorAll('[data-madd]').forEach(b => {
        b.onclick = () => {
          const m = OD.findMonster(b.dataset.madd) || {};
          const cntEl = list.querySelector('input[data-mn="' + b.dataset.madd + '"]');
          let n = cntEl ? Math.round(Number(cntEl.value)) : 1;
          if (!Number.isFinite(n) || n < 1) n = 1;
          n = Math.min(8, n);
          if (!field) return;
          field.value = esFieldMerge(field.value, m.name || b.dataset.madd, n);   // 同名**堆叠**（见 esFieldMerge）
          OD.ui.toast('已加入：' + (m.name || b.dataset.madd) + '×' + n, 'ok');
        };
      });
    };
    btn.onclick = () => {
      const isHidden = !(box.style && box.style.display) || box.style.display === 'none';
      if (box.style) box.style.display = isHidden ? '' : 'none';
      btn.textContent = isHidden ? '▴ 收起查找' : '🔍 从库中查找选择';
      if (isHidden) { if (search) search.value = ''; draw(); }
    };
    if (search) search.oninput = draw;
    draw();
  }

  /** 把一只怪「并入」怪物栏文本（**同名堆叠、封顶 8**）——2026-09-26 用户第 1 项：
      `巨鼠×1、兽人×1、骷髅×3` 再加 `骷髅×3` ⇒ `巨鼠×1、兽人×1、骷髅×6`（不再是两个「骷髅×3」）。
      认得出的怪用**库内正式名**，认不出的原样保留（不悄悄丢用户手打的文本）。 */
  function esFieldMerge(text, name, add) {
    const out = [];
    const put = (k, label, n) => {
      const ex = out.find(x => x.k === k);
      if (ex) ex.n = Math.min(8, ex.n + n); else out.push({ k: k, n: Math.min(8, n), label: label });
    };
    parseEsEnemies(text).forEach(s => { const mm = OD.resolveMonsterRef(s.type); put(mm ? '#' + mm.name : '?' + s.type, mm ? mm.name : s.type, s.count); });
    const m = OD.resolveMonsterRef(name);
    put(m ? '#' + m.name : '?' + name, m ? m.name : name, add);
    return out.map(x => x.label + '×' + x.n).join('、');
  }
  /** "强盗×3、巨魔x1；地精 2" → `[{type,count}]`（容错：×/x/*、顿号/逗号/分号/换行分隔） */
  function parseEsEnemies(text) {
    return String(text || '').split(/[、,，;；\n]+/).map(seg => {
      const s = seg.trim(); if (!s) return null;
      const m = s.match(/^(.+?)\s*[×xX*]\s*(\d+)$/);
      if (m) return { type: m[1].trim(), count: +m[2] };
      const m2 = s.match(/^(.+?)\s+(\d+)$/);
      if (m2) return { type: m2[1].trim(), count: +m2[2] };
      return { type: s, count: 1 };
    }).filter(Boolean);
  }

  /* ---------------- 导出 / 导入 ---------------- */
  function doExport(it) {
    const payload = OD.store.exportEntry(kind, it.id);
    if (!payload) { OD.ui.toast('导出失败：条目已不存在', 'warn'); return; }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = it.id + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
    OD.ui.toast('已导出：' + a.download, 'ok');
  }
  function doImport(f) {
    const rd = new FileReader();
    rd.onload = () => {
      let obj = null;
      try { obj = JSON.parse(String(rd.result)); } catch (e) { OD.ui.toast('JSON 解析失败：' + e.message, 'warn'); return; }
      const probe = OD.store.importEntry(kind, obj);   // 先干跑一次校验（导入会写库，覆盖要先问用户）
      if (!probe.ok) { OD.ui.toast('导入失败：' + probe.error, 'warn'); return; }
      if (probe.replaced) {
        OD.ui.confirmDlg('覆盖同名书', '库里已有 id 为「' + esc(obj.data ? obj.data.id : obj.id) +
          '」的书，导入会覆盖它。继续？', () => finishImport(probe), '覆盖');
      } else finishImport(probe);
    };
    rd.readAsText(f, 'utf-8');
  }
  function finishImport(res) {
    (res.warnings || []).forEach(w => OD.ui.toast('导入提醒：' + w, 'warn'));
    OD.ui.toast('已导入：' + res.item.name, 'ok');
    selId = res.item.id;
    render();
  }

  /* ---------------- LLM 生成草稿（2026-09-24 用户第 4 项 + 第 5 项） ----------------
     只出**草稿**：跑完先弹预览，用户点「采纳」才写库。两份草稿（剧本 / 世界书）同一套预览骨架：
       · **按区域一块**：该区域的 **NPC** + 遭遇 + 怪物 + 物品 —— 这是"NPC ↔ 区域联动"的可视化；
       · 空区域给「＋ 补 2 个 NPC」按钮（只改草稿，`OD.llmDraftAddRegionNpcs`）；
       · 未归属 NPC 显式列出（不静默塞进第一个区域）；
       · 世界书草稿额外显示怪物池 / 物品池 / 剧情道具建议。
     ⚠ 区域口径（2026-09-24 用户拍板）：**区域归剧本**（舞台）——新区域只由**剧本**草稿生成；
       世界书草稿把区域当**只读骨架**（用它的 NPC/遭遇/物品分区），不再新增区域。
     ⚠ 2026-09-24 二版（用户实测「怪物很少、物品池直接没有」）：候选表注入（选而不是编）
       + 库内物品走 `itemPool`、库外剧情道具走 `questItemIdeas`。 */
  /* ---- 中断支持（2026-09-24 用户实测：「LLM 草稿点叉叉，没有中断这波请求，隔了一会回复就弹出来了」）----
     `OD.llm.chat` 早就支持 `opts.signal`（2026-09-02 为"战斗结束插队"加的），草稿层一直没用它。
     这里给弹层套一层：**点 ✕ / 点背景 → 先 abort 在途请求**，再走 ui 原本的关闭逻辑；
     流程回来后若发现已 abort ⇒ **不弹预览、不提示**（用户已经放弃了）。 */
  let ovlAc = null;
  const newAc = () => { ovlAc = (typeof AbortController !== 'undefined') ? new AbortController() : null; return ovlAc; };
  /** 草稿缓存（**未采纳的草稿**按书/剧本 id 留着）：用户手滑关掉面板后不必再花一次 API 请求。
      2026-09-24 用户真机：「没点采纳和保存，只点到 panel 外面就关闭了，就得重新生成」。 */
  const draftCache = {};
  const cacheKey = (kind, id) => kind + ':' + id;
  /* ---- 生成弹层里的那行流水（2026-09-26 `gr131`） ----
     用户原话：「我严重怀疑章节的内容都没有丢给 AI，因为 API 请求返回的太快了，你这部分 API 请求
     也没有在服务端控制台打印，我啥也不知道」⇒ 选 A「面板内流水 + 单机也落盘到 logs/」。
     这里显示**进度 + 请求流水**（请求次数 / 已发字数 / 已收字数）：勾了 5 章到底发出去多少字，当场可验。
     实时数字来自 `OD.llm.trafficText()`（在 `llm.chat` 里累加，见 `js/llm.js`）。 */
  let genMsg = '';
  let genSrcMsg = '';          // **粘住的第一行**：源文本状况（几章 / 书的 id / 勾选落空 / 读到几章）
  let genWarnMsg = '';         // **粘住的**警告行（说清"为什么没读到源文本"），不被后续进度刷掉
  let genChapters = [];        // [{ title, region, npc, regionAt, npcAt }]，每格 ∈ ''(没开始) | 'run' | 'ok' | 'fail'
  let genPools = {};            // { enc|force|item|quest: { state, at } } —— 四个配池请求的逐项状态
  let genExpected = 0;          // 预检算出的总请求数（面板据此显示 "已返回 19/20"）
  let genStartedAt = 0;         // 本次生成开始时间（每秒重画"已运行 N 秒"）
  let genTimer = null;          // 1 秒心跳；预览替换弹层后自动清掉
  const genIcon = s => (s === 'ok' ? '✔' : (s === 'run' ? '⏳' : (s === 'fail' ? '✖' : '·')));
  const GEN_POOLS = [['enc', '区域遭遇'], ['force', 'NPC 随从'], ['item', '物品建议'], ['quest', '剧情道具']];
  function genClock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return s + ' 秒';
    return Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒';
  }
  function genAt(t) { return t ? '（已 ' + genClock(Date.now() - t) + '）' : ''; }
  function stopGenTimer() { if (genTimer) { clearInterval(genTimer); genTimer = null; } }
  function genRender() {
    const el = document.getElementById('aiGenLog');
    if (!el) { stopGenTimer(); return; }   // 预览已替换弹层 ⇒ 计时器自动收工
    const t = (OD.llm && OD.llm.trafficText) ? OD.llm.trafficText() : '';
    /* 第一行 = **源文本状况**：用户每次都会把弹层最上面两行贴出来（真机三次反馈都是这样），
       所以"几章 / 书的 id / 勾选有没有落空"必须放在这儿，而不是只写进 console。 */
    let html = (genSrcMsg ? '<div style="line-height:1.6">📄 ' + esc(genSrcMsg) + '</div>' : '') +
      esc(genMsg) + (t ? '<br><span style="opacity:.72">📡 ' + esc(t) + '</span>' : '');
    if (genWarnMsg) {
      html += '<div style="margin-top:6px;color:var(--danger,#e06c75);line-height:1.65">⚠ ' +
        esc(genWarnMsg) + '</div>';
    }
    if (genChapters.length || genStartedAt) {
      const n = genChapters.length;
      const retR = genChapters.filter(c => c.region === 'ok' || c.region === 'fail').length;
      const retN = genChapters.filter(c => c.npc === 'ok' || c.npc === 'fail').length;
      const dR = genChapters.filter(c => c.region === 'ok').length;
      const dN = genChapters.filter(c => c.npc === 'ok').length;
      const poolDone = GEN_POOLS.filter(([k]) => genPools[k] && genPools[k].state !== 'run').length;
      const done = retR + retN + poolDone;
      const expected = genExpected || (n * 2 + 4);
      /* 2026-10-19 用户：卡住过很久，但界面只有「请求 20 次」，看不出**还剩哪一个**在等。
         ⇒ 常驻「已运行时间 / 已返回几个请求 / 正在等哪个」；每秒重画一次（见 genBegin 的 timer）。 */
      if (genStartedAt) {
        html += '<div style="margin-top:6px;line-height:1.7">⏱ 已运行 <b>' + genClock(Date.now() - genStartedAt) +
          '</b> · 请求已返回 <b>' + done + '/' + expected + '</b></div>';
      }
      html += '<div style="margin-top:4px;line-height:1.7">配池请求：' + GEN_POOLS.map(([k, label]) =>
        label + ' ' + genIcon((genPools[k] || {}).state || '') + genAt((genPools[k] || {}).at)).join('　') + '</div>';
      if (n) {
        const fN = genChapters.filter(c => c.npc === 'fail' || c.region === 'fail').length;
        html += '<div style="margin-top:6px;line-height:1.75">' +
          '<span style="opacity:.85">逐章进度：<b>' + n + '</b> 章 = <b>' + n + '</b> 次地点 + <b>' + n +
          '</b> 次人物（并发） · 地点 <b>' + dR + '/' + n + '</b> · 人物 <b>' + dN + '/' + n + '</b>' +
          (fN ? ' · <span style="color:var(--danger,#e06c75)">失败 ' + fN + '</span>' : '') + '</span>' +
          genChapters.map((c, i) => '<div>' + (i + 1) + '. ' + esc(c.title || ('第 ' + (i + 1) + ' 章')) +
            '　地点 ' + genIcon(c.region) + genAt(c.region === 'run' ? c.regionAt : 0) +
            '　人物 ' + genIcon(c.npc) + genAt(c.npc === 'run' ? c.npcAt : 0) + '</div>').join('') +
          '</div>';
      }
      const pending = [];
      genChapters.forEach((c, i) => {
        if (c.region === 'run') pending.push('第 ' + (i + 1) + ' 章地点' + genAt(c.regionAt));
        if (c.npc === 'run') pending.push('第 ' + (i + 1) + ' 章人物' + genAt(c.npcAt));
      });
      GEN_POOLS.forEach(([k, label]) => {
        if (genPools[k] && genPools[k].state === 'run') pending.push(label + genAt(genPools[k].at));
      });
      if (pending.length) {
        html += '<div style="margin-top:6px;line-height:1.65;color:var(--gold,#d0a24c)">⏳ 正在等待：' +
          esc(pending.join('、')) + '（请求仍在进行，不是卡死；模型返回慢时会继续等）</div>';
      } else if (done < expected) {
        html += '<div style="margin-top:6px;line-height:1.65;color:var(--gold,#d0a24c)">⏳ 正在完成收尾请求…</div>';
      } else {
        html += '<div style="margin-top:6px;line-height:1.65;color:var(--ok,#7bc47f)">✅ 请求已全部返回，正在合并与生成预览…</div>';
      }
    }
    el.innerHTML = html;
  }
  /** 粘住的警告（渲染在进度下面，谁也刷不掉它） */
  function genWarn(text) { genWarnMsg = String(text || ''); genRender(); }
  /** `meta` 来自生成器的 `P(stage, msg, meta)`：`{chunk, phase, state}` ⇒ 点亮那一格 */
  function genLog(msg, meta) {
    if (msg) genMsg = String(msg);
    /* 配池四个请求：poolAsks 现在会带 { pool:'enc'|'force'|'item'|'quest', state }。
       以前它们只有一句"XX 就绪"，用户无法知道另外三个还在不在。 */
    if (meta && meta.pool) {
      genPools[meta.pool] = {
        state: (meta.state === 'done' ? 'ok' : (meta.state === 'fail' ? 'fail' : 'run')),
        at: meta.state === 'start' ? Date.now() : 0
      };
    }
    if (meta && typeof meta.chunk === 'number' && genChapters[meta.chunk] && meta.phase) {
      const c = genChapters[meta.chunk];
      c[meta.phase] = (meta.state === 'done' ? 'ok' : (meta.state === 'fail' ? 'fail' : 'run'));
      c[meta.phase + 'At'] = meta.state === 'start' ? Date.now() : 0;
    }
    genRender();
    /* ⚠ `gr136`：**再画一次**。生成器是"先报`请求已发出`、紧接着才真的调 `llm.chat`"，
       所以这一帧读到的流水还是上一次的（真机截图就是"第 1/1 段：地点请求已发出" + **请求 0 次**，
       看着像"根本没发请求"）。排一个微任务重画——那时 `chat` 已经把 `req++` 加上了。 */
    Promise.resolve().then(() => { genRender(); });
  }
  /** 一次生成的开场：清空流水计数 + 上一轮的残留进度/警告；启动 1 秒心跳
      （2026-10-19：用户"看起来卡住"时，界面必须至少能回答**已运行多久 / 还剩哪个请求**）。 */
  function genBegin(expected) {
    genMsg = ''; genWarnMsg = ''; genSrcMsg = ''; genChapters = []; genPools = {};
    genExpected = Number(expected) || 0;
    genStartedAt = Date.now();
    stopGenTimer();
    genTimer = setInterval(() => genRender(), 1000);
    try { if (OD.llm && OD.llm.resetTraffic) OD.llm.resetTraffic(); } catch (e) {}
  }
  /** **源文本状况**那一行（粘住、放最上面）。四个诊断维度缺一个都会让人猜：
      几章 / 书的 id / 勾选有没有落空 / 有几章读不出来。
      `err`：读源文本时抛的错 —— **无论成败这一行都要画出来**（`gr139` 真机：弹层连这一行都没有，
      说明 `chunksFor`/`buildBlockFor` 在 `try` 里抛了、而 `catch` 把诊断一起吞了）。 */
  function genSetSrc(chunks, bookId, err) {
    const n = (chunks || []).length;
    let s;
    if (!n) s = '源文本：0 章可用（书 id「' + bookId + '」）';
    else s = '源文本：' + n + ' 章（书 id「' + bookId + '」）';
    if (chunks && chunks.stale) s += ' ⚠ 勾选的章一个都对不上 ⇒ 已按「全部」处理';
    if (chunks && chunks.failed && chunks.failed.length) s += ' ⚠ 另有 ' + chunks.failed.length + ' 章读不出来（已跳过）';
    /* 2026-10-19 真机：空章（0 字）原来被算成"读不出来"，而它其实只是没填内容。
       分开报，且**不弹大警告**——不算失败，只是少了一章空文本。 */
    if (chunks && chunks.empty && chunks.empty.length) s += ' · 另有 ' + chunks.empty.length + ' 章为空（0 字，已跳过）';
    if (err) s += ' ⚠ ' + err;
    genSrcMsg = s;
    genRender();
  }
  /** 分段就绪 ⇒ 铺出"逐章清单"（用户：「界面也要显示一下 8 章对应 API 是否完成的提示」）。
      每章两个格子：**地点趟**（并发 N 次）+ **人物趟**（并发 N 次），跑完各自点亮。 */
  function genSetChunks(chunks) {
    genChapters = (chunks || []).map(c => ({ title: c.title || '', region: '', npc: '' }));
    genRender();
  }
  /** **源文本没读到时，把"为什么"摆到弹层上**（2026-09-26 `gr136`）。
      用户真机：「我全不勾 全勾都试了，但是……**第 1/1 段**……根本没提示 8 个异步 API 进度」——
      症状是 `chunks` 为空（读不到源文本），而弹层只显示"第 1/1 段"，
      他根本分不清是"源文本没读到"还是"没分章"。这一段把三种可能一次说清：
      ① 后端是会话内存（没连上本机服务）；② 当前书 id 读到 0 章；
      ③ 磁盘上**别的书**有源文本（多半是"复制出来的新 id"）。
      用人话 + 明确的下一步，不是给开发者看的 dump。 */
  async function sourceDiag(bookId) {
    const be = OD.store.srcBackendName ? OD.store.srcBackendName() : 'unknown';
    let rows = [], files = null, books = null;
    try { rows = (await OD.store.srcList(bookId)) || []; } catch (e) { rows = []; }
    try { if (OD.store.srcFileList) files = await OD.store.srcFileList(bookId); } catch (e) { }
    try { if (OD.store.srcFileBooks) books = await OD.store.srcFileBooks(); } catch (e) { }
    const p = [];
    p.push(be === 'file' ? '源文本后端 = 真文件（worlds/）'
      : (be === 'memory' ? '源文本后端 = 会话内存（没连上本机服务，源文本不保存）' : '源文本后端 = 未知'));
    p.push('当前书 id「' + bookId + '」读到 ' + rows.length + ' 章');
    if (files && files.length) {
      p.push('但本机文件里这本书有 ' + files.length + ' 章 —— 先双击 OpenDice.vbs 启动服务，再刷新本页（F5）即可切回真文件');
    } else {
      const others = books ? Object.keys(books).filter(b => b !== bookId && books[b] > 0) : [];
      if (others.length) {
        p.push('磁盘上这些书有源文本：' + others.map(b => b + '（' + Math.round(books[b] / 1000) + 'k 字）').join('、') +
          ' —— 多半是书的 id 不一样（「⧉ 复制」出来的新 id 不会自动带源文本）');
      } else if (books) p.push('本机 worlds/ 里没有任何书的源文本（要先「⤒ 导入文件」把原文放进去）');
    }
    /* ⚠ 这一行会被 `genRender` 里的 `esc()` 转义 ⇒ **不能写 HTML 标签**（写了也是字面量） */
    genWarn('这本书没有读到源剧本文本 ⇒ 本次只有 1 段，不能分章并发（只按冒险设定发挥）。' +
      p.join('；') + '。');
  }
  function armAbort() {
    const ovl = document.getElementById('ovl');
    if (!ovl || !ovl.onclick) return;   // 桩/异常环境没有真实弹层：跳过（不影响生成）
    const prev = ovl.onclick;
    ovl.onclick = e => {
      const t = e && e.target;
      const isX = !!t && !!(t.getAttribute && t.getAttribute('data-close') === '1');
      // ⚠ 禁点遮罩关闭的弹层（`maskClose:false`）：点外面**不算**关闭手势，不中断在途请求
      const isClose = isX || (!!t && t === ovl && ovl.__maskClose !== false);
      if (isClose && ovlAc) { try { ovlAc.abort(); } catch (err) {} }
      if (prev) prev.call(ovl, e);
    };
  }
  /** 草稿预览的关闭守卫：**点遮罩不关**（ui 的 maskClose:false）+ **✕ 要点两次**（第一次只提醒），
      避免"手滑一下就白花一次 API 请求"。第二次 ✕ 才真丢（缓存也一并清掉）。 */
  function armDraftClose(kind, id) {
    const ovl = document.getElementById('ovl');
    if (!ovl) return;
    let armed = false;
    ovl.__maskClose = false;
    ovl.onclick = e => {
      const t = e && e.target;
      const isX = !!t && !!(t.getAttribute && t.getAttribute('data-close') === '1');
      if (!isX) return;                      // 点遮罩/点面板内：什么都不做（预览不会被点掉）
      if (!armed) {
        armed = true;
        OD.ui.toast('草稿还没采纳：再点一次 ✕ 才会丢弃（丢弃后要重新生成）。点「采纳并保存」写入，或「＋ 补 NPC」继续补。', 'warn');
        return;
      }
      if (ovlAc) { try { ovlAc.abort(); } catch (err) {} }
      abortFills();   // 关面板才中断**所有**在途补生成（区域之间平时互不打断）
      delete draftCache[cacheKey(kind, id)];
      OD.ui.closeOverlay();
    };
  }

  /* ---------------- 全量生成预检（2026-10-19 用户要求） ----------------
     点「🤖 LLM 全量生成」后**先读源文本、算一笔账，再问是否继续**。
     预检本身**不发任何 LLM 请求**；玩家点「继续生成」才开弹层。 */
  function fmtW(n) {
    const v = Math.max(0, Math.round(Number(n) || 0));
    if (v >= 10000) {
      const w = v / 10000;
      return (w >= 100 ? Math.round(w) : Math.round(w * 10) / 10) + ' 万';
    }
    return v.toLocaleString('zh-CN');
  }
  /** 读源文本（分段为主、单块兜底）——预检与实际生成**共用这一次读取**，不重复读盘 */
  async function readGenSource(targetId) {
    let src = null, chunks = null, srcErr = '';
    try {
      if (OD.srcPanel && OD.srcPanel.chunksFor) chunks = await OD.srcPanel.chunksFor(targetId);
    } catch (e) { chunks = null; srcErr = '分段读取出错：' + ((e && e.message) || e); }
    if (!(chunks && chunks.length)) {
      try {
        if (OD.srcPanel && OD.srcPanel.buildBlockFor) src = await OD.srcPanel.buildBlockFor(targetId);
      } catch (e) {
        src = null;
        srcErr = (srcErr ? srcErr + '；' : '') + '单块读取出错：' + ((e && e.message) || e);
      }
    }
    return { src: src, chunks: chunks, srcErr: srcErr };
  }
  function preflightHtml(bookName, bookId, prep, est, needStage) {
    const c = prep.chunks || [];
    const n = c.length;
    const lines = [];
    lines.push('<div class="pvtext">📚 <b>' + esc(bookName || '') + '</b>（书 id「' + esc(bookId || '') + '」）</div>');
    if (n) lines.push('<div class="pvtext">📄 源文本：<b>' + n + ' 章</b> / ' + fmtW(est.sourceChars) + ' 字</div>');
    else if (prep.src && prep.src.text) lines.push('<div class="pvtext">📄 源文本：单段 / ' + fmtW(est.sourceChars) + ' 字</div>');
    else lines.push('<div class="pvtext">📄 源文本：<b>没有读到</b>——本次按冒险设定发挥（请求会少一些）</div>');
    if (prep.srcErr) lines.push('<div class="pvtext" style="color:var(--warn,#d08c3a)">⚠ ' + esc(prep.srcErr) + '</div>');
    if (c.stale) lines.push('<div class="pvtext" style="color:var(--warn,#d08c3a)">⚠ 勾选的章一个都对不上，本次按全部章节处理</div>');
    if (c.failed && c.failed.length) lines.push('<div class="pvtext" style="color:var(--warn,#d08c3a)">⚠ 另有 ' + c.failed.length + ' 章读不出来（已跳过）：' + esc(c.failed.join('、')) + '</div>');
    if (c.empty && c.empty.length) lines.push('<div class="pvtext" style="color:var(--text-dim)">· 另有 ' + c.empty.length + ' 章为空（0 字，已跳过）：' + esc(c.empty.join('、')) + '</div>');
    lines.push('<div class="pvtext" style="margin-top:6px">🔁 预计请求：<b>' + est.requests + ' 次</b>（地点 ' +
      (needStage ? est.stages.region : 0) + ' + 人物 ' + est.stages.npc + ' + 配池 ' + est.stages.pools +
      (est.stages.goal ? ' + 目标 ' + est.stages.goal : '') + '）</div>');
    lines.push('<div class="pvtext">📤 预计发送：<b>' + fmtW(est.inputChars) + ' 字</b> ≈ <b>' +
      fmtW(est.inputTokensLow) + ' ~ ' + fmtW(est.inputTokensHigh) + ' tokens</b></div>');
    lines.push('<div class="pvtext">📥 预计接收：<b>' + fmtW(est.outputChars) + ' 字</b> ≈ <b>' +
      fmtW(est.outputTokensLow) + ' ~ ' + fmtW(est.outputTokensHigh) + ' tokens</b></div>');
    lines.push('<div class="pvtext" style="margin-top:4px">🧮 合计：<b>' + fmtW(est.totalTokensLow) + ' ~ ' +
      fmtW(est.totalTokensHigh) + ' tokens</b></div>');
    lines.push('<div class="pvtext" style="color:var(--text-dim);margin-top:6px">' +
      '粗估口径：' + esc(est.tokenNote) + '；实际以 API 用量为准。生成中点 ✕ 可中断，失败重试会额外消耗。</div>');
    return lines.join('');
  }
  function askPreflight(html) {
    return new Promise(resolve => {
      OD.ui.confirmDlg('🤖 开始全量生成？', html, () => resolve(true), '继续生成', false, null, null,
        () => resolve(false));
    });
  }

  async function genDraft(it) {
    if (!OD.llmGenWorldbookDraft) { OD.ui.toast('LLM 生成接口未加载', 'warn'); return; }
    if (!OD.llm.enabled()) { OD.ui.toast('未配置 API Key：设置 → LLM', 'warn'); return; }
    /* ⚠ 一律对着**落库对象**跑（真书 = 世界书对象）：采纳时要 `it.entries`/`it.monsterPool` 是真字段，
       `visibleBooks()` 给的是克隆视图，直接改它再存容易丢东西。 */
    let wb = objectOf(it) || it;
    void wb;
    // 未采纳的草稿还在缓存里 ⇒ **直接恢复**，不再花一次 API 请求
    const cached = draftCache[cacheKey('wb', wb.id)];
    if (cached) { OD.ui.toast('恢复上次生成、还没采纳的草稿（未重新请求）', 'ok'); return showDraft(wb, cached, true); }
    const sc = OD.findScript(OD.store.getPreference().script || '');
    /* 2026-10-19 用户：「点击全量生成草稿的时候，要先弹一个本次请求预计发送、预计接受多少内容，
       要消耗多少 token，是否继续？的提示框」——**先读源文本、算账、问一句**，点继续才开弹层。 */
    const prep = await readGenSource(wb.id);
    const roster = OD.regionRoster(sc, wb);
    /* 浏览器有 world3d = 新流程；Node 旧管理器测试桩不加载它，保留旧路径。 */
    const worldUi = !!OD.world3d;
    if (worldUi && !roster.list.length) {
      OD.ui.toast('这本书还没有区域联通图。请先点「🌍 LLM 生成世界（区域联通图 + 3D）」；全量生成不再重复生成区域。', 'warn');
      return;
    }
    const needStage = worldUi ? false : (roster.list.length < 2);
    const est = OD.draftCostEstimate({
      chunks: prep.chunks, sourceText: (prep.src && prep.src.text) || '',
      regions: roster.list.length, needStage: needStage, kind: 'worldbook',
      want: { regions: 36, npcs: 120 }
    });
    if (!(await askPreflight(preflightHtml(wb.name, wb.id, prep, est, needStage)))) return;
    const ac = newAc();
    /* 2026-09-26（`gr128`）用户拍板：「**不用什么修复，每次重来就行了**」「我要最原始、最真实的玩家体验状态」
       ⇒ 生成**一次给全**：区域（含父子与连线）→ 人物（分区）→ 遭遇 / 怪物池 / 物品池 / 剧情道具。
       `ensureStage: true` = 书里没有区域骨架时**先定舞台**（骨架够了自动跳过，不重复造区域）
       ⇒ 因此**不再需要**「🧩 修复区域」那条路：已有数据的补救就是**清空词条后重新生成一次**。 */
    let draft = null;
    OD.ui.openOverlay('<div class="pvtext">⏳ 正在全量生成：人物（按现有区域分配）→ 遭遇/怪物池/物品池/剧情道具…</div>' +
      '<div class="pvtext" id="aiGenLog" style="color:var(--text-dim)"></div>',
      { title: '🤖 LLM 全量生成草稿', cls: 'popup', maskClose: false });
    armAbort();
    genBegin(est.requests);
    /* 预检已经读过一次源文本（分段为主、单块兜底）⇒ 生成直接复用，不再重复读盘。 */
    const src = prep.src, chunks = prep.chunks, srcErr = prep.srcErr;
    genSetChunks(chunks || []);
    genSetSrc(chunks, wb.id, srcErr);     // **无论成败，这一行都要画出来**
    if (chunks && chunks.stale) {
      genWarn('勾选的章一个都对不上（多半是换过后端/换过书留下的过期勾选）⇒ 本次已按**全部**章节处理。' +
        '想只投喂几章，请到「冒险书 → 源剧本文本」重新勾一次。');
    } else if (chunks && chunks.failed && chunks.failed.length) {
      /* 有章读不出来 ⇒ **必须报**（单章失败已被 `chunksFor` 兜住不再拖垮整本，但少读的章
         模型就真的看不到，属于"静默少一半"那一类，不能只写进 console） */
      genWarn('有 ' + chunks.failed.length + ' 章读不出来、已跳过（模型看不到它们）：' +
        chunks.failed.join('、') + '。可去「冒险书 → 源剧本文本」看看那几章；本次仍按剩下的 ' +
        chunks.length + ' 章并发。');
    }
    if (!(chunks && chunks.length)) {
      /* `gr136`：读不到源文本 ⇒ **必须说清为什么**（用户真机：「第 1/1 段……根本没提示 8 个异步 API 进度」） */
      genLog('（这本书没有读到源剧本文本——按冒险设定发挥）正在生成…');
      sourceDiag(wb.id);
    } else {
      genLog('正在生成：' + chunks.length + ' 次地点 + ' + chunks.length +
        ' 次人物并发，跑完合并再展示…');
    }
    try {
      draft = await OD.llmGenWorldbookDraft(wb, sc,
        /* `want` = **参考规模**（提示词口径是"以原文为准、一个不漏"，这里给的是规模感觉）：
           整本战役级别的书要几十个地点、上百个人物，不是原来那套"4 区域 / 6 人"的小补丁默认值。 */
        { level: OD.scriptLevel(sc || {}) || 1, signal: ac && ac.signal, sourceText: (src && src.text) || '',
          chunks: chunks || undefined, ensureStage: !worldUi, want: { regions: worldUi ? 0 : 36, npcs: 120 } },
        (stage, msg, meta) => genLog(msg, meta));
    } catch (e) { OD.ui.toast('生成失败：' + ((e && e.message) || e), 'warn'); }
    if (ac && ac.signal.aborted) return;   // 用户已点 ✕：不弹预览、不提示
    if (!draft) { OD.ui.closeOverlay(); OD.ui.toast('生成未完成（模型无响应或输出不合规）', 'warn'); return; }
    draftCache[cacheKey('wb', wb.id)] = draft;
    showDraft(wb, draft);
  }
  /** 🎬 先定舞台（`gr126`）：**连实体表都没有**的全新自建书——世界书草稿按设计不产区域
      （区域是"这趟冒险的舞台"），没有骨架就只能生成一堆"未归属"的人。
      复用剧本草稿那套生成器（它本来就是"先定舞台再铺 NPC"），**只取区域词条**写进这本书；
      铺人交给紧接着的世界书草稿（那一步才按区域配额铺）。 */
  async function stageFirst(it) {
    if (!OD.llm || !OD.llm.enabled()) { OD.ui.toast('未配置 API Key：设置 → LLM', 'warn'); return; }
    const wb = objectOf(it) || it;
    const ac = newAc();
    OD.ui.openOverlay('<div class="pvtext">⏳ 正在按剧本原文定舞台（生成区域词条）…</div>' +
      '<div class="pvtext" id="aiGenLog" style="color:var(--text-dim)"></div>',
      { title: '🎬 先定舞台 · ' + esc(it.name), cls: 'popup', maskClose: false });
    armAbort();
    const ok = await defineStage(it, wb, ac);
    if (ac && ac.signal.aborted) return;
    OD.ui.closeOverlay();
    if (ok) render();
  }

  /** 定舞台的实际动作（把区域词条写进这本书）；返回是否成功 */
  async function defineStage(it, wb, ac) {
    if (!OD.llmGenScriptDraft) { OD.ui.toast('LLM 生成接口未加载', 'warn'); return false; }
    const layer = layerOf(it.id);
    const srcView = OD.scriptOfBook(wb) || {};
    let src = null;
    try { if (OD.srcPanel && OD.srcPanel.buildBlockFor) src = await OD.srcPanel.buildBlockFor(wb.id); } catch (e) { src = null; }
    const log = m => { const el = document.getElementById('aiGenLog'); if (el && m) el.textContent = m; };
    log(src && src.text ? ('已带上剧本原文 ' + src.used.length + ' 章 / ' + src.chars + ' 字 · 正在定舞台…')
      : '（没有源剧本文本——按冒险设定发挥）正在定舞台…');
    let draft = null;
    try {
      draft = await OD.llmGenScriptDraft(srcView, wb,
        { level: OD.scriptLevel(srcView) || 1, signal: ac && ac.signal, sourceText: (src && src.text) || '' },
        (stage, msg) => log(msg));
    } catch (e) { OD.ui.toast('定舞台失败：' + ((e && e.message) || e), 'warn'); }
    const regions = ((draft && draft.entries) || []).filter(e => e && e.type === 'region' && e.id);
    if (!regions.length) { OD.ui.toast('定舞台没成功（模型没给出可用的区域）——可重试，或先「＋ 新建剧本」用剧本草稿定舞台', 'warn'); return false; }
    const obj = objectOf(it) || wb;
    const work = JSON.parse(JSON.stringify(obj));
    delete work.source;
    const es = (layer === 'script' ? ((work.llm && work.llm.entries) || []) : (work.entries || []));
    const have = new Set(es.map(e => e && e.id));
    const add = regions.filter(e => !have.has(e.id));
    if (layer === 'script') { work.llm = work.llm || {}; work.llm.entries = es.concat(add); }
    else work.entries = es.concat(add);
    if (!writeBookLayer(layer, work).ok) return false;
    OD.ui.toast('第 0 步完成：先定了 ' + add.length + ' 个区域（舞台归这本书）——接着铺 NPC/遭遇/池', 'ok');
    return true;
  }

  /** 剧本草稿（2026-09-24 用户：「剧本方面也加入 LLM 生成草稿，主要是 NPC 的构建」+
      「NPC 和区域构建要产生联动」）——先定舞台（区域），再按区域逐个铺 NPC。
      ⚠ 2026-09-25：入参是**书**（列表里那一行），这里换成**剧本对象**再跑——采纳时要写 `llm.entries`，
      书视图那份 `entries` 是投影（写它等于写错层）。 */
  async function genScriptDraft(it) {
    if (!OD.llmGenScriptDraft) { OD.ui.toast('LLM 生成接口未加载', 'warn'); return; }
    if (!OD.llm.enabled()) { OD.ui.toast('未配置 API Key：设置 → LLM', 'warn'); return; }
    const s = objectOf(it) || it;
    const wb = s.worldbook ? OD.findWorldbook(s.worldbook) : null;
    const cached = draftCache[cacheKey('sc', s.id)];
    if (cached) { OD.ui.toast('恢复上次生成、还没采纳的草稿（未重新请求）', 'ok'); return showScriptDraft(s, cached, true); }
    /* 2026-10-19 预检：先读源文本、算请求/字数/token，玩家点「继续生成」才发请求。 */
    const roster = OD.regionRoster(s, wb);
    const worldUi = !!OD.world3d;
    if (worldUi && !roster.list.length) {
      OD.ui.toast('这本书还没有区域联通图。请先点「🌍 LLM 生成世界（区域联通图 + 3D）」；全量生成不再重复生成区域。', 'warn');
      return;
    }
    const needStage = worldUi ? false : OD.shouldDetectStage(roster.list.length);
    const goalMissing = !String((s.llm && s.llm.goal) || '').trim();
    const prep = await readGenSource(s.id);
    const est = OD.draftCostEstimate({
      chunks: prep.chunks, sourceText: (prep.src && prep.src.text) || '',
      regions: roster.list.length, needStage: needStage, kind: 'script', goalMissing: goalMissing,
      want: { regions: 36, npcs: 120 }
    });
    if (!(await askPreflight(preflightHtml(s.name, s.id, prep, est, needStage)))) return;
    const ac = newAc();
    OD.ui.openOverlay('<div class="pvtext">⏳ 正在全量生成：区域（含父子与连线）→ 人物（按区分配）→ 遭遇/怪物池/物品池/剧情道具…</div>' +
      '<div class="pvtext" id="aiGenLog" style="color:var(--text-dim)"></div>',
      { title: '🤖 LLM 全量生成草稿 · ' + esc(s.name), cls: 'popup', maskClose: false });
    armAbort();
    genBegin(est.requests);
    let draft = null;
    /* 2026-09-26 用户第 1 项 + `gr131` 修正：**玩家粘进来的源剧本文本**是这份草稿的原文依据。
       ⚠ 这里原来**只**调 `buildBlockFor`（单块 + 30,000 字硬上限）⇒ 勾满 5 章也只送进去前 2 章；
         而"按章分段、一字不丢"的 `chunksFor` 只接在世界书那条路上（`gr129` 只修了一半）。
         现在与世界书那条路**同一口径**：分段喂料（`chunks`）为主、预算块（`sourceText`）兜底。 */
    const src = prep.src, chunks = prep.chunks, srcErr = prep.srcErr;
    genSetChunks(chunks || []);
    genSetSrc(chunks, s.id, srcErr);      // **无论成败，这一行都要画出来**
    if (chunks && chunks.stale) {
      genWarn('勾选的章一个都对不上（多半是换过后端/换过书留下的过期勾选）⇒ 本次已按全部章节处理。' +
        '想只投喂几章，请到「冒险书 → 源剧本文本」重新勾一次。');
    } else if (chunks && chunks.failed && chunks.failed.length) {
      genWarn('有 ' + chunks.failed.length + ' 章读不出来、已跳过（模型看不到它们）：' +
        chunks.failed.join('、') + '。可去「冒险书 → 源剧本文本」看看那几章；本次仍按剩下的 ' +
        chunks.length + ' 章并发。');
    }
    if (!(chunks && chunks.length)) {
      genLog('（这本书没有读到源剧本文本——按冒险设定发挥）正在生成…');
      sourceDiag(s.id);
    } else {
      genLog('正在生成：' + chunks.length + ' 次地点 + ' + chunks.length +
        ' 次人物并发，跑完合并再展示…');
    }
    try {
      draft = await OD.llmGenScriptDraft(s, wb, { level: OD.scriptLevel(s) || 1, signal: ac && ac.signal,
        sourceText: (src && src.text) || '', chunks: chunks || undefined,
        /* `gr131`：**规模参考给足**。这条路原来一个 `want` 都不传 ⇒
           `target = min(80, max(8, 区域数×2))`，7 个区域**只问 14 个人**（用户看到的"NPC 14"就是它算出来的）。 */
        ensureStage: !worldUi, want: { regions: worldUi ? 0 : 36, npcs: 120 } },
        (stage, msg, meta) => genLog(msg, meta));
    } catch (e) { OD.ui.toast('生成失败：' + ((e && e.message) || e), 'warn'); }
    if (ac && ac.signal.aborted) return;
    if (!draft) { OD.ui.closeOverlay(); OD.ui.toast('生成未完成（模型无响应或输出不合规）', 'warn'); return; }
    draftCache[cacheKey('sc', s.id)] = draft;
    showScriptDraft(s, draft);
  }

  /* ---------------- 三类检查（用户口径：「**按区域、按人物、按剧情**检查」） ----------------
     草稿预览与「🗺 全景」共用同一套口径（前者读草稿，后者读已保存的书）：
       · 按区域：这个区域 **人物 → 遭遇 → 怪物（→ 物品）**；
       · 按人物：这个人 **区域 / 角色 / 阵营 / 该区域的遭遇（敌对）/ 随身物品 / 技能动作**；
       · 按剧情：**主线目标 → 终局头目 → 剧情道具（名称/说明/在哪/在谁手上）** —— 
         "剧情道具是唯一不查物品库的那一类"，所以必须单独有一栏，否则用户看不到"这趟冒险要追的东西"。 */
  /** 按剧情检查（**草稿**版）：目标 + 终局头目 + 剧情道具（`questItemIdeas`） */
  const storyHtml = d => {
    const qi = (d && d.questItemIdeas) || [];
    const goal = (d && d.fill && d.fill.goal) || '';
    const boss = (d && d.boss) || null;
    return '<div class="bk-sec">按剧情检查（主线目标 → 终局头目 → 剧情道具）</div>' +
      '<div class="pvtext">🎯 主线目标：' + esc(goal || '（本书的冒险目标还没写——可在「冒险设定」里补，或让草稿顺手填）') + '</div>' +
      (boss && (boss.monsters || []).length
        ? '<div class="pvtext">👑 终局头目：' + esc((boss.monsters || []).join('、')) + (boss.note ? '（' + esc(boss.note) + '）' : '') + '</div>'
        : '') +
      '<div class="pvtext">🔑 剧情道具 <b>' + qi.length + '</b> 件（库外独特物品 · 建团时"任务物品"模块的优先来源）</div>' +
      (qi.length ? qi.map(q => '<div class="bk-entry"><b>' + esc(q.name) + '</b>' +
        ((q.region || q.holder) ? '<span class="tag">' + esc([q.region, q.holder].filter(Boolean).join(' · ')) + '</span>' : '') +
        '<span class="hint">' + esc(String(q.desc || '').slice(0, 90)) + '</span></div>').join('')
        : '<div class="pvtext">（没有剧情道具——重跑一次生成通常会补上；也可在词条里手工加）</div>');
  };
  /** 按剧情检查（**已保存的书**版）：目标 + 剧情道具 + 那些"库外独特物品"词条 */
  const storyHtmlOfBook = (it, entries) => {
    const adv = OD.adventureOf(it);
    const qi = [];
    const seen = {};
    ((it.questItemIdeas) || []).forEach(q => {
      if (!q || !q.name || seen[q.name]) return;
      seen[q.name] = 1; qi.push({ name: q.name, desc: q.desc, where: [q.region, q.holder].filter(Boolean).join(' · ') });
    });
    (entries || []).forEach(e => {
      if (!e || e.type !== 'item' || seen[e.name]) return;
      if (e.item && e.item.itemId) return;       // 库内物品不算剧情道具
      seen[e.name] = 1; qi.push({ name: e.name, desc: e.content, where: '库外独特物品' });
    });
    return '<div class="bk-sec">按剧情检查（主线目标 → 剧情道具）</div>' +
      '<div class="pvtext">🎯 主线目标：' + esc(adv.goal || '（没写——去「冒险设定」补一句话，DM 会按它推进）') + '</div>' +
      '<div class="pvtext">🔑 剧情道具 <b>' + qi.length + '</b> 件（建团时"任务物品"模块的优先来源）</div>' +
      (qi.length ? qi.map(q => '<div class="bk-entry"><b>' + esc(q.name) + '</b>' +
        (q.where ? '<span class="tag">' + esc(q.where) + '</span>' : '') +
        '<span class="hint">' + esc(String(q.desc || '').slice(0, 90)) + '</span></div>').join('')
        : '<div class="pvtext">（无）</div>');
  };

  /* ---- 预览公用块 ---- */
  /** **已有** NPC（剧本/世界书）按区域 —— 只用于展示，让"哪些区域真的没人"一眼可辨。
      2026-09-24 用户：「为什么第一次生成时草稿内 NPC 那么少，且大部分区域都空？」——
      因为那一栏原来**只列本次新增**；而剧本/世界书里早就有一大批人（深水城 101 个，覆盖 41/61 个区域）。
      口径与建团一致：**剧本 entries ∪ 关联世界书 entries**（两个方向都取，谁与谁关联取决于 kind）。 */
  function existingNpcs(it) {
    const lists = [(it && it.entries) || [], (it && it.llm && it.llm.entries) || []];
    const linkedScript = kind === 'script' ? it : OD.findScript(OD.store.getPreference().script || '');
    const linkedWb = kind === 'script' && it && it.worldbook ? OD.findWorldbook(it.worldbook) : null;
    if (linkedScript && linkedScript !== it) lists.push((linkedScript.llm && linkedScript.llm.entries) || []);
    if (linkedWb) lists.push(linkedWb.entries || []);
    const byRegion = {}; const seen = new Set(); let total = 0;
    lists.forEach(es => (es || []).forEach(e => {
      if (!e || e.type !== 'npc' || !e.name) return;
      const key = e.id || e.name;
      if (seen.has(key)) return;
      seen.add(key); total++;
      const rid = (e.npc && e.npc.region) || '';
      if (rid) (byRegion[rid] = byRegion[rid] || []).push(e.name);
    }));
    return { byRegion: byRegion, total: total, covered: Object.keys(byRegion).length };
  }
  /** 按区域一块：NPC + 遭遇 + 怪物 + 物品；**每个区域都带「＋ 补 NPC」**（2026-09-24 用户：
      「我没看到补全 NPC 的提示，是 LLM 给了完整内容？」——是的：原来只在"该区域 0 人"时才渲染那个按钮，
      LLM 铺满了就看不见了。现在**常驻**：想给哪个区加人点它旁边那个即可）。 */
  const regionBlocksHtml = (d, ex) => (d.byRegion || []).map(r => {
    const had = ((ex && ex.byRegion) || {})[r.id] || [];
    const added = r.npcs || [];
    return '<div class="bk-entry"><b>' + esc(r.region || r.id) + '</b>' +
      (r.source === 'wb' ? '<span class="tag">来自世界书</span>' : '') +
      (r.guessed ? '<span class="tag" title="模型没写 id/名，系统按身份语义猜的">归属·按语义猜</span>' : '') +
      (r.encounters && r.encounters.length ? '<span class="tag gold-tag">' + esc(r.encounters.join(' / ')) + '</span>' : '') +
      (had.length ? '<div class="hint" style="opacity:.72">👤 已有（剧本/世界书）：' + esc(had.join('、')) + '</div>' : '') +
      '<div class="hint">' + (added.length ? '✨ 本次识别：' + esc(added.join('、')) : (had.length ? '（本次没有识别到新的）' : '👤 （这个区域还没有 NPC）')) +
        ' <button class="pvbtn" data-fill="' + esc(r.id) + '" style="padding:1px 8px"' +
          (fillBusy[r.id] ? ' disabled' : '') +
          ' title="给这个区域随机补 2~6 个常驻 NPC（各区域独立请求，先出草稿，采纳才写库）">' +
          (fillBusy[r.id] ? '⏳ 生成中…' : '＋ 补 NPC') + '</button></div>' +
      (r.monsters && r.monsters.length ? '<div class="hint">👹 ' + esc(r.monsters.join('、')) + '</div>' : '') +
      (r.items && r.items.length ? '<div class="hint">🎁 ' + esc(r.items.join('、')) + '</div>' : '') +
      '</div>';
  }).join('');
  /** 未归属 NPC：**显式列出**（原来建团时是静默塞进起始区域——"全挤在第一个区域"的根因） */
  const unassignedHtml = d => ((d.unassigned || []).length
    ? '<div class="bk-sec">⚠ 未归属的 NPC <b>' + d.unassigned.length + '</b> 个（采纳后他们进团时会被放进起始区域）</div>' +
      '<div class="pvtext" style="color:var(--text-dim)">' +
      d.unassigned.map(u => esc(u.name + '（' + u.role + '）') + '——' + esc(u.why)).join('；') + '</div>' : '');
  const droppedHtml = d => {
    const dr = (d && d.dropped) || {};
    const ms = dr.monsters || [], its = dr.items || [], dup = dr.dup || [];
    return (ms.length || its.length || dup.length)
      ? '<div class="bk-sec">已丢弃</div><div class="pvtext" style="color:var(--text-dim)">' +
        '本地库匹配不到的怪物：' + esc(ms.join('、') || '无') + '；' +
        '物品：' + esc(its.join('、') || '无') + '；' +
        '重名词条：' + esc(dup.join('、') || '无') + '</div>' : '';
  };
  /* ---- 两个预览**共用**的后半段（2026-09-26 `gr131`） ----
     原来「剧本草稿预览」只有"区域 + 未归属 + 剧情"，**没有按人物检查、也没有池那两栏**——
     因为那条路的生成器本来就不产这些东西（`monsterPool/itemPool/questItemIdeas` 是硬编码空数组）。
     现在生成器补上了，预览就必须跟着显示，否则"补了但看不见"等于没补（同一类坑本轮已踩过两次）。 */
  /** 按人物检查（随从 / 护卫 / 敌对 / 随身物品） */
  const forceBlocksHtml = d => (d.npcForces || []).map(f =>
    '<div class="bk-entry"><b>' + esc(f.npc) + '</b>' +
      '<span class="tag">' + esc((f.monsters || []).join('、') || '（无怪）') + '</span>' +
      ((f.items || []).length ? '<span class="tag">' + esc(f.items.join('、')) + '</span>' : '') +
      (f.note ? '<span class="hint">' + esc(f.note) + '</span>' : '') + '</div>').join('');
  /** 池那两栏（**库内真实物品**：怪物池给 id、物品池给 id，这里一律显示名字） */
  const poolsSummaryHtml = d => {
    const mon = (d.monsterPool || []).map(id => (OD.findMonster(id) || {}).name || id);
    const itm = (d.itemPool || []).map(id => (OD.findItem(id) || {}).name || id);
    return '<div class="bk-sec">怪物池 <b>' + mon.length + '</b> 只</div><div class="pvtext">' + esc(mon.join('、') || '（无）') + '</div>' +
      '<div class="bk-sec">物品池 <b>' + itm.length + '</b> 件（库内真实物品）</div><div class="pvtext">' + esc(itm.join('、') || '（无）') + '</div>';
  };
  /** 空区域补生成：**只改草稿**，成功后重画同一个预览。
      ⚠ 2026-09-24 用户三条反馈都落在这里：
        ① 「补出来的 NPC 出戏、不符合世界观」⇒ 提示词带上**世界观/目标/文风/区域描述/已有 NPC 名单/已用组织**
           （见 `fillCtx`）；
        ② 「应该可以指定数量」⇒ 每个区域一个 1~6 的数量输入（重画后保留选择）；
        ③ 「不同区域点补充应互不影响，用独立 API」⇒ **每个区域一个独立 AbortController**。
           原来整块面板共用一个 `ovlAc`：点第二个区域的补生成会把第一个的**在途请求直接 abort**
           （症状 = 先点的那个区域永远补不上）。现在只有关面板（✕ 两次）才中断全部。
      ⚠ 用**传进来的 body**（openOverlay 的返回值）而不是全局 `getElementById('ovlBody')`——
      少一次全局查表，也让 DOM 桩里的预览能被真正点到（真实浏览器两者是同一元素，桩里不是）。 */
  const fillAcs = {};      // regionId → AbortController（**每区独立**）
  const fillBusy = {};     // regionId → true（生成中，重画后仍显示 ⏳）
  const abortFills = () => { Object.keys(fillAcs).forEach(k => { try { fillAcs[k].abort(); } catch (e) {} delete fillAcs[k]; delete fillBusy[k]; }); };
  /** 补生成的上下文：从剧本（或世界书关联的剧本）抽世界观/目标/文风 + 该区域描述 + 已有 NPC/组织 */
  function fillCtx(it, d, regionId) {
    const script = kind === 'script' ? it : (OD.findScript(OD.store.getPreference().script || '') || null);
    const llm = (script && script.llm) || {};
    const allEntries = [].concat((it && it.llm && it.llm.entries) || [], (it && it.entries) || []);
    const regEntry = allEntries.find(e => e && e.id === regionId && e.type === 'region');
    const npcs = (d.entries || []).filter(e => e && e.type === 'npc');
    return {
      worldview: String(llm.worldview || (script && script.description) || (it && it.description) || '').slice(0, 400),
      goal: String(llm.goal || '').slice(0, 200),
      style: String(llm.style || '').slice(0, 200),
      regionKind: ((d.regionList || []).find(r => r.id === regionId) || {}).kind || '',
      regionDesc: String((regEntry && regEntry.content) || '').slice(0, 200),
      /* 2026-10-02 用户第 6 项：带上**每个人所属区域**——llm 层据此把名单拆成"本区域已有/其他区域"，
         而不是一刀砍到 40 个名字（厚书补 NPC 老重名、看着像"补不到人"）。 */
      existing: npcs.map(e => ({ name: e.name, region: (e.npc && e.npc.region) || e.region || '' })),
      factions: Array.from(new Set(npcs.map(e => e.npc && e.npc.faction).filter(f => f && f !== '中立')))
    };
  }
  /** 2026-10-19 用户「大区域不挂 NPC」：草稿里点到大区域时，补人生成的**实际目标**是它的默认抵达子区域
      （与全景/游戏同一口径；草稿的 `regionList` 可能只有 id/name，所以再从区域词条补 parent/arrival）。 */
  function draftFillTarget(d, rid) {
    const list = [];
    /* 与 `llmDraftAddRegionNpcs` 同一口径：regionList 可能没层级，词条那份带 parent/arrival ⇒ **补字段** */
    const push = r => {
      if (!r || !r.id) return;
      const ex = list.find(x => x.id === r.id);
      if (ex) {
        if (!ex.name && r.name) ex.name = r.name;
        if (!ex.parent && r.parent) ex.parent = r.parent;
        if (!ex.arrival && r.arrival) ex.arrival = true;
        if (!ex.defaultChild && r.defaultChild) ex.defaultChild = r.defaultChild;
        return;
      }
      list.push(Object.assign({}, r));
    };
    (d.regionList || []).forEach(push);
    (d.baseEntries || []).concat(d.entries || []).forEach(e => {
      if (!e || e.type !== 'region' || !e.id) return;
      const r = e.region || {};
      push({ id: e.id, name: e.name, parent: r.parent || '', arrival: !!r.arrival, defaultChild: r.defaultChild || '' });
    });
    return (OD.npcHomeRegion ? OD.npcHomeRegion(rid, list) : rid) || rid;
  }
  function bindFillButtons(body, it, d, redraw) {
    if (!body || !body.querySelectorAll) return;
    body.querySelectorAll('[data-fill]').forEach(btn => {
      btn.onclick = async () => {
        const id0 = btn.dataset.fill;
        const id = draftFillTarget(d, id0);   // 大区域 ⇒ 默认抵达子区域（别把 NPC 写进永远走不到的地方）
        /* 数量：**随机 2~6**（2026-09-24 用户：数量输入框不够直观 ⇒ 删掉，直接随机补几个，想多补就多点几次）。
           刻意不用 `Math.random()`——本项目有"UI 里的随机不要吃掉全局随机流"的口径（历史：region-map 全程零 Math.random
           以免平移 battle-flow 的骰序）；用毫秒取模，同样不可预测、又不碰随机流。 */
        const n = 2 + (Date.now() % 5);
        const ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        fillAcs[id] = ac; fillBusy[id] = true;
        btn.disabled = true; btn.textContent = '⏳ 生成中…';
        let lastMsg = '';
        const got = await OD.llmDraftAddRegionNpcs(d, id, n,
          (stage, msg) => { if (msg) lastMsg = msg; btn.textContent = '⏳ ' + (msg || '生成中…'); }, ac && ac.signal, fillCtx(it, d, id));
        delete fillAcs[id]; delete fillBusy[id];
        if (ac && ac.signal.aborted) return;   // 用户关掉了面板：静默放弃
        if (!got) { btn.disabled = false; btn.textContent = '＋ 补 NPC'; OD.ui.toast('补生成失败（可重试）', 'warn'); return; }
        OD.ui.toast((lastMsg || ('已补 ' + got.length + ' 个 NPC')) + '（仍在草稿里，采纳才写库）', 'ok');
        redraw();   // 重画：**按区域视图从 entries 现算**，别区已补的内容不会丢（2026-09-24 真机 bug 修）
      };
    });
  }

  /** 世界书草稿预览：按"区域 → NPC/遭遇/怪物/物品"的清单顺序展示
      ⚠ 2026-09-24：`maskClose:false` + `armDraftClose`（点外面不关、✕ 要点两次）+ `cached` 时提示可恢复。 */
  function showDraft(it, d, cached) {
    const ex = existingNpcs(it);
    /** id → 名字（预览里一律显示名字：`ai-rg-1` 这种对用户没意义） */
    const rname = id => ((d.regionList || []).find(r => r && r.id === id) || {}).name || id;
    const body = OD.ui.openOverlay('', {
      title: '🤖 草稿预览 · ' + esc(it.name) + ' <span class="suffix">采纳后才写入</span>',
      cls: 'popup wide', maskClose: false,
      foot: (cached ? '<span class="hint" style="margin-right:auto">（未采纳的草稿 · 来自上次生成）</span>' : '') +
        '<button class="nav" id="aiRegen">🔄 重新生成</button>' +
        '<button class="action primary" id="aiAdopt">采纳并保存</button>'
    });
    armDraftClose('wb', it.id);
    const forceBlocks = forceBlocksHtml(d);
    body.innerHTML =
      (d.needRegions ? '<div class="bk-sec" style="color:var(--danger)">⚠ 这本书还没有区域词条——' +
        'NPC/遭遇/物品只能挂在"未归属"。关掉这个预览，点<b>「🤖 LLM 全量生成」</b>' +
        '（它会先定舞台：区域 + 父子 + 连线），再回来采纳。</div>' : '') +
      '<div class="bk-sec">本次生成 <b>' + d.entries.length + '</b> 条（区域 ' +
        d.entries.filter(e => e.type === 'region').length + ' · NPC ' +
        d.entries.filter(e => e.type === 'npc').length + ' · 遭遇 ' +
        d.entries.filter(e => e.type === 'monster').length + '） · 已有 <b>' + ex.total + '</b> 个 NPC（覆盖 ' +
        ex.covered + '/' + ((d.regionList || []).length || 0) + ' 个区域；"已有"不在本次新增里，别当成空城）</div>' +
      (d.entries.map(e => '<div class="bk-entry"><b>' + esc(e.name) + '</b>' +
        '<span class="tag">' + esc(e.type) + '</span>' +
        /* `gr128`：区域词条把**父子与连线**也标出来（用户点名要"区域 + 区域连线父子关系"一眼可见）。
           ⚠ 显示**名字**不是 id（`d.regionList` 里有对照表）——预览里给用户看 `ai-rg-1` 等于没说。 */
        (e.type === 'region' && e.region
          ? ((e.region.parent ? '<span class="tag gold-tag">属于 ' + esc(rname(e.region.parent)) + '</span>' : '<span class="tag">大区域</span>') +
             (e.region.from ? '<span class="tag">从 ' + esc(rname(e.region.from)) + '</span>' : '<span class="tag">起始</span>') +
             ((e.region.links || []).length ? '<span class="tag">⇄ ' + esc((e.region.links || []).map(rname).join('、')) + '</span>' : ''))
          : '') +
        '<span class="hint">' + esc(String(e.content || '').slice(0, 50)) + '…</span></div>').join('')
        || '<div class="pvtext">（无）</div>') +
      '<div class="bk-sec">按区域检查（每个区域：NPC → 遭遇 → 怪物 → 物品）</div>' +
      (regionBlocksHtml(d, ex) || '<div class="pvtext">（无——模型没给区域内容）</div>') +
      unassignedHtml(d) +
      (forceBlocks ? '<div class="bk-sec">按人物检查（随从 / 护卫 / 敌对 / 随身物品）</div>' + forceBlocks : '') +
      storyHtml(d) +
      poolsSummaryHtml(d) +
      droppedHtml(d);
    bindFillButtons(body, it, d, () => redrawKeepScroll(body, () => showDraft(it, d)));
    const regen = document.getElementById('aiRegen');
    if (regen) regen.onclick = () => { delete draftCache[cacheKey('wb', it.id)]; genDraft(it); };
    const btn = document.getElementById('aiAdopt');
    if (btn) btn.onclick = () => {
      const merged = Object.assign({}, it);
      merged.entries = (it.entries || []).concat(d.entries);
      merged.monsterPool = Array.from(new Set((it.monsterPool || []).concat(d.monsterPool)));
      merged.itemPool = Array.from(new Set((it.itemPool || []).concat(d.itemPool)));
      // 剧情道具建议按 name 去重合并（建团"任务物品"模块会读它）
      const qSeen = new Set(((it.questItemIdeas) || []).map(q => q.name));
      merged.questItemIdeas = (it.questItemIdeas || []).concat((d.questItemIdeas || []).filter(q => !qSeen.has(q.name)));
      delete merged.source;
      /* ⚠ `gr128`：**把书里"没归属/归属悬空"的人物按新区域表归位**——本次生成的区域是新的，
         老人的 `npc.region` 可能指向旧 id 或为空（不清空词条的那条路就靠这一步）。 */
      const regionList = merged.entries.filter(e => e && e.type === 'region' && e.id).map(e => ({ id: e.id, name: e.name }));
      const attr = attributeNpcs(merged.entries, regionList, (it.npcs || []));
      const before = entriesCountOf(it.id);
      const r = writeBookLayer('worldbook', merged);
      /* ⚠ 写失败：**保留草稿缓存**（用户腾完地方再点一次就行，不必重花 API 请求），也不关弹层 */
      if (!r.ok) return;
      syncEditor(it);
      /* ⚠ `gr134`：这里原来靠 `delete poolState[it.id]` 让配比区重读——**脚本那条路漏了这一步**
         （见 `showScriptDraft` 的采纳），而且配比数据已经改成"每次现算"⇒ 现在不需要、也不该再删缓存。
         留这条注释是因为"漏一步"正是用户「采纳后池子没勾上」的真根因。 */
      delete draftCache[cacheKey('wb', it.id)];   // 已采纳：缓存作废
      OD.ui.closeOverlay();
      OD.ui.toast(savedMsg(it.id, before, '本次 +词条 ' + d.entries.length + '（区域 ' +
        d.entries.filter(e => e.type === 'region').length + ' · NPC ' + d.entries.filter(e => e.type === 'npc').length +
        ' · 遭遇 ' + d.entries.filter(e => e.type === 'monster').length + '） · 怪物 ' + d.monsterPool.length +
        ' · 物品 ' + d.itemPool.length + ' · 剧情道具 ' + (d.questItemIdeas || []).length +
        (attr.fixed ? ' · 顺带归位 ' + attr.fixed + ' 人' : '')), 'ok');
      render();
    };
  }

  /** 剧本草稿预览：区域（舞台）+ 按区域的 NPC + 未归属 + 空区域补生成；采纳写 `script.llm.entries` */
  function showScriptDraft(it, d, cached) {
    const ex = existingNpcs(it);
    /** id → 名字（区域行显示名字，不显示 ai-rg-1） */
    const rname = id => ((d.regionList || []).find(r => r && r.id === id) || {}).name || id;
    const body = OD.ui.openOverlay('', {
      title: '🤖 剧本草稿预览 · ' + esc(it.name) + ' <span class="suffix">采纳后才写入</span>',
      cls: 'popup wide', maskClose: false,
      foot: (cached ? '<span class="hint" style="margin-right:auto">（未采纳的草稿 · 来自上次生成）</span>' : '') +
        '<button class="nav" id="aiRegen">🔄 重新生成</button>' +
        '<button class="action primary" id="aiAdopt">采纳并保存</button>'
    });
    armDraftClose('sc', it.id);
    const npcN = d.entries.filter(e => e.type === 'npc').length;
    const regN = d.entries.filter(e => e.type === 'region').length;
    const forces = forceBlocksHtml(d);
    body.innerHTML =
      /* `gr131` 措辞订正（用户：「这个'本次新增'的描述是怎么回事？每次都是新的，重新 LLM 生成的和新增
         有什么关系呢？每一次都是从章节的内容重新提取的」）⇒ 它是**"本次识别"**，不是"新增"。
         ⚠ 另外：**书里已有 ≥2 个区域时不会重认地点**（"区域是舞台，不该无限加"是既有契约）——
           必须把这件事说出来 + 给出重来的办法，否则用户只会看到"区域 0 / 复用已有区域"然后困惑。 */
      '<div class="bk-sec">本次识别 <b>' + d.entries.length + '</b> 条（区域 ' + regN + ' · NPC ' + npcN + '）' +
        (d.regionsAdded ? ' <span class="hint">——新定的区域是"这趟冒险的舞台"，从此归剧本</span>'
          : ' <span class="hint">复用已有 ' + ((d.regionList || []).length || 0) + ' 个区域（<b>本次没重认地点</b>）' +
            '——想连地点一起重认，得先「🧹 清空全部词条」再生成' +
            '（⚠ 派生于章节的书，地点由章节表现算，清词条去不掉）</span>') +
        ' · 已有 <b>' + ex.total + '</b> 个 NPC（覆盖 ' + ex.covered + '/' + ((d.regionList || []).length || 0) +
        ' 个区域；"已有"是书里早就有的，不在本次识别里）</div>' +
      (d.entries.filter(e => e.type === 'region').map(e => '<div class="bk-entry"><b>' + esc(e.name) + '</b>' +
        '<span class="tag">' + esc(e.region.kind || '未分类') + '</span>' +
        (e.region.parent ? '<span class="tag gold-tag">属于 ' + esc(rname(e.region.parent)) + '</span>' : '<span class="tag">大区域</span>') +
        '<span class="tag">' + (e.region.from ? '从 ' + esc(rname(e.region.from)) + ' 前往' : '起始区域') + '</span>' +
        ((e.region.links || []).length ? '<span class="tag">⇄ ' + esc((e.region.links || []).map(rname).join('、')) + '</span>' : '') +
        (e.region.unlockType ? '<span class="tag gold-tag">' + esc(e.region.unlockType) + '：' + esc(e.region.unlockNote || '') + '</span>' : '') +
        '<span class="hint">' + esc(String(e.content || '').slice(0, 44)) + '…</span></div>').join('') ||
        '<div class="pvtext">（本次没有识别到新区域）</div>') +
      '<div class="bk-sec">按区域检查（每个区域：人物 → 该区域遭遇 → 怪物 → 物品）</div>' +
      (regionBlocksHtml(d, ex) || '<div class="pvtext">（无）</div>') +
      unassignedHtml(d) +
      /* `gr131`：与世界书那条路**同一套排版**（按人物检查 + 池那两栏）。
         原来这里没有——因为生成器不产池；生成器补上之后预览必须跟着显示。 */
      (forces ? '<div class="bk-sec">按人物检查（随从 / 护卫 / 敌对 / 随身物品）</div>' + forces : '') +
      storyHtml(d) +
      poolsSummaryHtml(d) +
      ((d.fill && d.fill.goal) ? '<div class="bk-sec">顺手补上的空字段</div><div class="pvtext">🎯 剧本目标：' +
        esc(d.fill.goal) + '</div>' : '') +
      droppedHtml(d);
    bindFillButtons(body, it, d, () => redrawKeepScroll(body, () => showScriptDraft(it, d)));
    const regen = document.getElementById('aiRegen');
    if (regen) regen.onclick = () => { delete draftCache[cacheKey('sc', it.id)]; genScriptDraft(it); };
    const btn = document.getElementById('aiAdopt');
    if (btn) btn.onclick = () => {
      const merged = Object.assign({}, it);
      merged.llm = Object.assign({}, it.llm || {});
      merged.llm.entries = (merged.llm.entries || []).concat(d.entries);
      if (d.fill && d.fill.goal && !String(merged.llm.goal || '').trim()) merged.llm.goal = d.fill.goal;   // **只填空的**
      /* `gr128`：**池与剧情道具也写进剧本层**（原来只写 entries——剧本草稿带了池也留不住）。
         剧本层的字段名是 `llm.pool` / `llm.itemPool` / `llm.questItemIdeas`（与书层的
         `monsterPool`/`itemPool`/`questItemIdeas` 是**同一批东西的两个名字**，见 `OD.bookOfScript`）。 */
      if ((d.monsterPool || []).length) merged.llm.pool = Array.from(new Set((merged.llm.pool || []).concat(d.monsterPool)));
      if ((d.itemPool || []).length) merged.llm.itemPool = Array.from(new Set((merged.llm.itemPool || []).concat(d.itemPool)));
      const qSeen = new Set((merged.llm.questItemIdeas || []).map(q => q && q.name));
      merged.llm.questItemIdeas = (merged.llm.questItemIdeas || []).concat((d.questItemIdeas || []).filter(q => q && !qSeen.has(q.name)));
      delete merged.source;
      const regionList = merged.llm.entries.filter(e => e && e.type === 'region' && e.id).map(e => ({ id: e.id, name: e.name }));
      const attr = attributeNpcs(merged.llm.entries, regionList, (it.npcs || []));
      const before = entriesCountOf(it.id);
      const r = writeBookLayer('script', merged);
      if (!r.ok) return;                       // ⚠ 写失败：草稿缓存留着，腾完地方再点一次
      syncEditor(it);
      delete draftCache[cacheKey('sc', it.id)];   // 已采纳：缓存作废
      OD.ui.closeOverlay();
      OD.ui.toast(savedMsg(it.id, before, '本次 +区域 ' + regN + ' · +NPC ' + npcN +
        ' · 怪物 ' + (d.monsterPool || []).length + ' · 物品 ' + (d.itemPool || []).length +
        ' · 剧情道具 ' + (d.questItemIdeas || []).length + (attr.fixed ? ' · 顺带归位 ' + attr.fixed + ' 人' : '')), 'ok');
      render();
    };
  }

  /* ---------------- 🗺 全景视图（2026-09-26 用户第 3 项） ----------------
     用户原话：「这种页面是 LLM 提示词模板的页面，**补 NPC 只能在这里面补其实有点遗憾**；
     而且这种全面展示数据的页面非常好用，一目了然，能不能在管理词条页面
     【词条 xx 条（数组顺序 = 注入顺序）】那里**直接展示**（**别忘了补 NPC**）」。
     ⇒ 把草稿预览那套「按区域检查 / 按人物检查 / 池 / 剧情道具」的排版，改成读**已保存的书**：
       · 数据源 = `OD.scriptEntries(scriptOfBook(it), it)` ∪ 实体表 —— 与建团/名册**同一份**（不另算一份）；
       · 遭遇/怪物按词条的 `region` 归到区域（章节派生的 monster 词条自带）；
       · **每个区域常驻「＋ 补 NPC」**：这次**直接写进这本书**（不再只存在于草稿里），
         生成中可中断、写盘失败会如实报错（`gr122` 的写盘检查）。
     ⚠ 与草稿预览的分工：草稿预览 = "还没写库的提案，采纳才落盘"；全景 = "库里现在到底有什么 + 就地补"。 */
  const ovBusy = {};       // rid → true（生成中，重画后仍显示 ⏳）
  const ovAcs = {};        // rid → AbortController
  /** 2026-09-26 用户第 6 项：**关掉全景面板就中断所有在途补生成**（用户关了就说明不要了，别再烧 token）。
      与草稿预览的 `abortFills` 同一思路，但作用于全景的 `ovAcs`（两处互不干扰）。 */
  const abortOvFills = () => { Object.keys(ovAcs).forEach(k => { try { ovAcs[k].abort(); } catch (e) {} delete ovAcs[k]; delete ovBusy[k]; }); };
  /** 这本书的"全景数据"（现算，不落库）：区域/人物 + 每区的遭遇与怪物 + 池 + 剧情道具 */
  function overviewOf(it) {
    const sc = OD.scriptOfBook(it) || {};
    const entries = OD.scriptEntries(sc, it);
    const regions = OD.extractScriptRegions(sc, it);
    const npcs = OD.extractScriptNpcs(sc, it);
    const regionById = {}; regions.forEach(r => { regionById[r.id] = r; });
    /* 2026-10-19 用户：「大区域下面居然有分配 NPC……大区域本身不单独停留，默认落入一个子区域」
       ⇒ 显示口径与游戏一致：**大区域不挂 NPC**，挂在大区域的人按 `OD.npcHomeRegion` 归到默认抵达子区域。
       落库侧由 `store.saveUserBook/saveUserScript` 自动归一化（面板上**不需要归位按钮**）。 */
    const homeOf = rid => (OD.npcHomeRegion ? OD.npcHomeRegion(rid, regions) : rid);
    const enc = {}, monOf = {}, npcOf = {};
    entries.forEach(e => {
      if (!e) return;
      if (e.type === 'monster' && e.region && regionById[e.region]) {
        const en = ((e.monster && e.monster.enemies) || []).map(x => (x.type || '') + ((+x.count || 1) > 1 ? '×' + (+x.count) : ''));
        (enc[e.region] = enc[e.region] || []).push(e.name + (e.season ? '·' + e.season : ''));
        en.forEach(n => { if (n) (monOf[e.region] = monOf[e.region] || []).push(n); });
      }
    });
    npcs.forEach(n => {
      const raw = (n.region && regionById[n.region]) ? n.region : '';
      const rid = raw ? homeOf(raw) : '';
      if (rid) (npcOf[rid] = npcOf[rid] || []).push(n);
    });
    Object.keys(monOf).forEach(k => { monOf[k] = Array.from(new Set(monOf[k])); });
    const unassigned = npcs.filter(n => !(n.region && regionById[n.region]));
    const mons = Object.values(monOf).reduce((a, l) => a.concat(l), []);
    const itemPool = (it.itemPool || []).map(id => (OD.findItem(id) || {}).name || id);
    const itemEntries = entries.filter(e => e && e.type === 'item').map(e => e.name);
    const qi = (it.questItemIdeas || []).map(q => ({ name: q.name, desc: q.desc, where: [q.region, q.holder].filter(Boolean).join(' · ') }));
    const qiSeen = new Set(qi.map(q => q.name));
    entries.filter(e => e && e.type === 'item' && !(e.item && e.item.itemId) && !qiSeen.has(e.name))
      .forEach(e => qi.push({ name: e.name, desc: e.content || '', where: '库外独特物品' }));
    return {
      entries: entries, regions: regions, npcs: npcs, regionById: regionById,
      enc: enc, monOf: monOf, npcOf: npcOf, unassigned: unassigned,
      homeOf: homeOf,
      mons: Array.from(new Set(mons)), itemPool: itemPool, itemEntries: itemEntries, qi: qi,
      chapters: (it.chapters || [])
    };
  }
  /* 2026-09-30 `gr192`（C5）：区域预览从**平铺清单**改成**按父子层级**（用户欠账：「冒险书页只有计数，
     没有区域列表/层级/连线」）。这一轮只做信息层——父子缩进 + 抵达权重 + 默认抵达，**不画连线**
     （那要复用区域图那套布局，代价不值）。没有任何 parent 的老书退回平铺（观感不变）。 */
  function ovRegionHtml(ov) {
    if (!ov.regions.length) return '<div class="pvtext">（这本书还没有区域词条）</div>';
    const byId = ov.regionById || {};
    const kids = {}, seen = {};
    ov.regions.forEach(r => {
      const p = (r.parent && byId[r.parent] && r.parent !== r.id) ? r.parent : '';
      (kids[p] = kids[p] || []).push(r);
    });
    const row = (r, depth) => {
      seen[r.id] = 1;
      const encs = ov.enc[r.id] || [], mons = ov.monOf[r.id] || [];
      /* 2026-10-19 用户定稿：**大区域不占一整行卡片**（它不挂 NPC、也不能补人）——
         只作一行**父级标签**（名称 + 类型/等级 + 默认抵达子区域 + 该区遭遇），子区域缩进排在它下面。 */
      const kid = (OD.defaultChildOf ? OD.defaultChildOf(r, ov.regions) : null);
      if (kid) {
        return '<div class="bk-grouphd" style="margin:12px 0 2px;padding:2px 0;border-bottom:1px solid var(--line)">' +
          '📁 <b>' + esc(r.name) + '</b>' +
          ' <span class="hint">大区域' + (r.kind ? ' · ' + esc(r.kind) : '') + ' · Lv' + (r.level || 1) +
          ' · 默认抵达「' + esc(kid.name) + '」</span>' +
          (encs.length ? ' <span class="tag gold-tag">👹 ' + esc(encs.join(' / ')) + '</span>' : '') +
          (mons.length ? ' <span class="hint">' + esc(mons.join('、')) + '</span>' : '') +
          '</div>';
      }
      const names = (ov.npcOf[r.id] || []).map(n => n.name);
      const pad = depth ? ' style="margin-left:' + (depth * 18) + 'px;border-left:2px solid var(--line);padding-left:8px"' : '';
      const fillHint = '<div class="hint"><button class="pvbtn" data-ovfill="' + esc(r.id) + '" style="padding:1px 8px"' +
        (ovBusy[r.id] ? ' disabled' : '') +
        ' title="让 LLM 给这个区域补 2~6 个常驻人物，直接写进这本书（写完可在左侧词条编辑器里改）">' +
        (ovBusy[r.id] ? '⏳ 生成中…' : '＋ 补 NPC') + '</button></div>';
      return '<div class="bk-entry"' + pad + '><b>' + esc(r.name) + '</b>' +
        (depth ? '<span class="tag">子区域</span>' : '<span class="tag">地点</span>') +
        (r.kind ? '<span class="tag">' + esc(r.kind) + '</span>' : '') +
        '<span class="tag">Lv' + (r.level || 1) + '</span>' +
        (r.distance != null ? '<span class="tag">抵达 ' + esc(r.distance) + '</span>' : '') +
        (r.arrival ? '<span class="tag gold-tag">默认抵达</span>' : '') +
        '<span class="tag' + (names.length ? '' : ' gold-tag') + '">人物 ' + names.length + '</span>' +
        (encs.length ? '<span class="tag gold-tag">' + esc(encs.join(' / ')) + '</span>' : '') +
        /* 2026-10-25：补人按钮放在**标签行**（它是 margin-left:auto 的定宽块），
           原来放在最后 ⇒ 每个区域多出一整行、12 个区域就是 12 行空白。 */
        fillHint +
        '<div class="hint">' + (names.length ? '👤 ' + esc(names.join('、')) : '👤 （这个区域还没有人物）') + '</div>' +
        (mons.length ? '<div class="hint">👹 ' + esc(mons.join('、')) + '</div>' : '') +
        '</div>';
    };
    const out = [];
    const walk = (list, depth) => (list || []).forEach(r => {
      if (seen[r.id]) return;                      // 防成环（parent 互指）
      out.push(row(r, depth));
      if (depth < 2) walk(kids[r.id], depth + 1);
    });
    walk(kids[''], 0);
    /* 兜底：成环 / 自指 / parent 悬空导致没被走到的人，**照样平铺列出来**（绝不静默丢内容）。 */
    const orphans = ov.regions.filter(r => !seen[r.id]);
    if (orphans.length) out.push(orphans.map(r => row(r, 0)).join(''));
    return out.join('');
  }
  function ovNpcHtml(ov) {
    if (!ov.npcs.length) return '<div class="pvtext">（这本书还没有人物词条）</div>';
    return ov.npcs.map(n => {
      const raw = (n.region && ov.regionById[n.region]) ? n.region : '';
      /* 2026-10-19：挂在大区域的人显示"实际会出现在哪"（默认抵达子区域），并标出数据要修的来源 */
      const rid = raw ? ((ov.homeOf ? ov.homeOf(raw) : raw)) : '';
      const mons = rid ? (ov.monOf[rid] || []) : [];
      const inv = (n.inventory || []).map(id => (OD.findItem(id) || {}).name || id);
      const acts = (n.actions || []).concat(n.classActions || []);
      return '<div class="bk-entry"><b>' + esc(n.name) + '</b>' +
        (n.role ? '<span class="tag">' + esc(n.role) + '</span>' : '') +
        (rid ? '<span class="tag">' + esc(ov.regionById[rid].name) + '</span>'
             : '<span class="tag" style="color:var(--danger)">⚠ 未归属</span>') +
        (raw && rid !== raw ? '<span class="tag" style="color:var(--danger)">⚠ 挂在大区域</span>' : '') +
        (n.faction && n.faction !== '中立' ? '<span class="tag gold-tag">' + esc(n.faction) + '</span>' : '') +
        (mons.length ? '<div class="hint">👹 该区域的遭遇：' + esc(mons.join('、')) + '</div>' : '') +
        (inv.length ? '<div class="hint">🎁 随身物品：' + esc(inv.join('、')) + '</div>' : '') +
        (acts.length ? '<div class="hint">⚔ ' + esc(acts.join('、')) + '</div>' : '') +
        '</div>';
    }).join('');
  }
  /** `reuseBody`（2026-09-26 用户第 6 项）：**就地重画**同一个 `#ovlBody`，不关掉再开——
      "关掉再开"会让滚动条回到顶部（用户真机：补完 NPC 又被弹回最上面）。就地重画 + 还原 scrollTop 才稳。 */
  function showOverview(it, reuseBody) {
    const ov = overviewOf(it);
    const st = statOf(it);
    const body = reuseBody || OD.ui.openOverlay('', {
      title: '🗺 全景 · ' + esc(it.name) + ' <span class="suffix">数据来自这本书（已保存）</span>',
      cls: 'popup wide', maskClose: false,
      foot: '<span class="hint" style="margin-right:auto">每个区域的「＋ 补 NPC」会<b>直接写进这本书</b>（不只是草稿）</span>' +
        '<button class="nav" id="ovEdit">✎ 编辑词条</button><button class="action" id="ovClose">关闭</button>'
    });
    const covered = ov.regions.filter(r => (ov.npcOf[r.id] || []).length).length;
    const rep = OD.store.storageReport ? OD.store.storageReport() : null;
    const chHtml = ov.chapters.length
      ? ov.chapters.map(c => '<div class="bk-entry"><b>第 ' + esc(c.index) + ' 章：' + esc(c.title || '') + '</b>' +
        '<span class="tag">遭遇 ' + ((c.encounters || []).length) + '</span>' +
        '<span class="tag">线索 ' + ((c.clues || []).length) + '</span>' +
        '<span class="tag">地点 ' + ((c.regions || []).length) + '</span>' +
        (c.levelRange && c.levelRange.length ? '<span class="tag">Lv ' + esc(c.levelRange.join('–')) + '</span>' : '') +
        '</div>').join('')
      : '<div class="pvtext">（这本书没有章节表——章节化书才有）</div>';
    body.innerHTML =
      '<div class="bk-sec">这本书现在有什么：词条 <b>' + st.entries + '</b> 条 · 地点 <b>' + ov.regions.length +
        '</b> · 人物 <b>' + ov.npcs.length + '</b>（覆盖 ' + covered + '/' + ov.regions.length + ' 个区域）' +
        (st.chapters ? ' · 章节 ' + st.chapters : '') + ' · 怪物池 ' + st.mons + ' / 物品池 ' + st.items +
        (rep ? ' · <span class="hint">用户书 ' + OD.store.booksUsageKB() + ' KB，' +
          (rep.backend === 'disk' ? 'data/ 共 ' + rep.totalKB + ' KB' : '本地共 ' + rep.totalKB + '/' + rep.quotaKB + ' KB') +
          '</span>' : '') + '</div>' +
      '<div class="bk-sec">按区域检查（<b>子区域/地点</b>：人物 → 遭遇 → 怪物；点「＋ 补 NPC」就地补人）' +
        '<div class="hint" style="margin-top:2px">📁 大区域只作父级标签——不挂 NPC、不提供补人；队伍抵达时落到它的「默认抵达」子区域</div></div>' +
      /* 2026-10-19 用户定稿：「不需要归位按钮，从数据层面就拒绝大区域挂人」——
         读侧（本视图 / 游戏）按默认抵达子区域显示，写侧（store 保存）自动归一化 ⇒ 这里不再给任何按钮。 */
      (!ov.regions.length && ((it.regions || []).length || (it.npcs || []).length)
        /* 2026-09-26：用户刚做过「🧹 清空全部词条」——实体表还在，但**词条才是进游戏的唯一通道**
           （建团/名册/区域图全读词条）⇒ 这里必须说清楚"看着有数据、其实是空的"，并给出恢复路径。 */
        ? '<div class="bk-sec" style="color:var(--danger)">⚠ 词条是空的，但<b>实体表</b>里还有 ' +
          ((it.regions || []).length) + ' 个地点 / ' + ((it.npcs || []).length) + ' 个人物。' +
          '游戏（建团 / 名册 / 区域图）<b>只读词条</b> ⇒ 现在这本书等于空的。' +
          '恢复：关掉这个面板，点<b>「🤖 LLM 全量生成」</b>——它会按剧本原文一次给全' +
          '（区域含父子与连线 → 人物按区分配 → 遭遇/怪物池/物品池/剧情道具）。</div>'
        : '') +
      ovRegionHtml(ov) +
      (ov.unassigned.length
        ? '<div class="bk-sec">⚠ 未归属的人物 <b>' + ov.unassigned.length + '</b> 个（没写所属区域，或写的区域不存在——' +
          '点下方「✎ 编辑词条 → 人物」改）</div><div class="pvtext" style="color:var(--text-dim)">' +
          ov.unassigned.map(n => esc(n.name)).join('、') + '</div>'
        : '') +
      '<div class="bk-sec">按人物检查（区域 · 角色 · 阵营 · 该区域遭遇 · 随身物品）</div>' +
      ovNpcHtml(ov) +
      storyHtmlOfBook(it, ov.entries) +
      '<div class="bk-sec">怪物池 <b>' + ov.mons.length + '</b> 种（本书遭遇里出现的）</div><div class="pvtext">' +
        esc(ov.mons.join('、') || '（无）') + '</div>' +
      '<div class="bk-sec">物品池 <b>' + st.items + '</b> 件（配比勾选的，建团时给 LLM 的明确层）</div><div class="pvtext">' +
        esc(ov.itemPool.join('、') || '（无）') + '</div>' +
      (ov.itemEntries.length ? '<div class="pvtext">词条里的任务物品：' + esc(ov.itemEntries.join('、')) + '</div>' : '') +
      '<div class="bk-sec">章节</div>' + chHtml;
    bindOvFills(body, it, ov);
    /* 2026-09-26 用户第 6 项：关掉全景（✕ / 关闭 / 编辑词条）时**中断在途补生成**。 */
    (function armOvAbort() {
      const ovl = document.getElementById('ovl');
      if (!ovl || !ovl.onclick || ovl.__ovArmed) return;   // 就地重画会再次进入：只装一次，别层层包
      ovl.__ovArmed = true;
      const prev = ovl.onclick;
      ovl.onclick = e => {
        const t = e && e.target;
        const isX = !!t && !!(t.getAttribute && t.getAttribute('data-close') === '1');
        const isClose = isX || (!!t && t === ovl && ovl.__maskClose !== false);
        if (isClose) abortOvFills();
        if (prev) prev.call(ovl, e);
      };
    })();
    const ed = document.getElementById('ovEdit');
    if (ed) ed.onclick = () => { abortOvFills(); OD.ui.closeOverlay(); mountEditorFor(it); };
    const cl = document.getElementById('ovClose');
    if (cl) cl.onclick = () => { abortOvFills(); OD.ui.closeOverlay(); };
    return ov;
  }
  /** 就地补 NPC：LLM 出一批 → **写进这本书**（真书 → entries；派生书 → llm.entries）→ 重画全景 */
  function bindOvFills(body, it, ov) {
    if (!body || !body.querySelectorAll) return;
    body.querySelectorAll('[data-ovfill]').forEach(btn => {
      btn.onclick = async () => {
        const rid0 = btn.dataset.ovfill;
        /* 2026-10-19：大区域不挂 NPC——万一点到的是大区域（旧渲染/手改 HTML），也补到它的默认抵达子区域 */
        const rid = ((ov.homeOf ? ov.homeOf(rid0) : rid0) || rid0);
        if (!OD.llm || !OD.llm.enabled()) { OD.ui.toast('未配置 API Key：设置 → LLM', 'warn'); return; }
        if (editorBusy(it)) return;   // 页内编辑器有未保存改动 ⇒ 先别写库（防互相覆盖）
        const region = ov.regionById[rid] || ov.regionById[rid0] || {};
        const n = 2 + (Date.now() % 5);      // 2~6，零 `Math.random()`（不碰全局随机流，同既有口径）
        const ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        ovAcs[rid] = ac; ovBusy[rid] = true;
        btn.disabled = true; btn.textContent = '⏳ 生成中…';
        /* 伪草稿：形状与 LLM 草稿一致 ⇒ 补生成/去重/归属回填**整段复用**（口径只有一处）。
           `entries` 先放这本书现有的全部词条（提示词要知道"已有谁"、`draftMaker` 也据此防重名）。 */
        const obj = objectOf(it) || it;
        const existing = OD.scriptEntries(OD.scriptOfBook(it), it);
        const draft = {
          id: it.id, idPrefix: 'ai', level: OD.scriptLevel(OD.scriptOfBook(it) || {}) || 1,
          entries: existing.slice(), baseEntries: existing.slice(),
          regionList: ov.regions.map(r => ({ id: r.id, name: r.name, kind: r.kind || '' })),
          byRegion: [], unassigned: []
        };
        const before = draft.entries.length;
        let lastMsg = '';
        let got = null;
        try {
          got = await OD.llmDraftAddRegionNpcs(draft, rid, n,
            (s, m) => { if (m) { lastMsg = m; btn.textContent = '⏳ ' + m; } }, ac && ac.signal, fillCtx(it, draft, rid));
        } catch (e) { got = null; }
        delete ovAcs[rid]; delete ovBusy[rid];
        if (ac && ac.signal.aborted) { /* 用户关掉了：静默 */ }
        const added = draft.entries.slice(before);
        /* 2026-09-26 用户第 6 项：重画全景**就地**进行并还原滚动位置——补完 NPC 别把正在看的人弹回最上面。
           就地重画 = 复用同一个 `#ovlBody`（关掉再开一定会回到顶部，实测无效）。 */
        const ovSc = scrollAncestorOf(body), ovKeepTop = ovSc ? ovSc.scrollTop : 0;
        const reShow = () => {
          const live = document.getElementById('ovlBody');
          /* ⚠ 2026-10-19 修：原来用闭包里的 `it` 重画——它是**补之前**那份（`findBook` 的旧克隆），
             新补的人不在里面 ⇒ 用户看到"提示补了 N 人，但面板上一个人都没多"。
             必须从库里**重读**这本书再画。 */
          const fresh = (OD.store.findBook && OD.store.findBook(it.id)) || it;
          showOverview(fresh, (live === body) ? body : undefined);
          const s2 = scrollAncestorOf(document.getElementById('ovlBody') || body);
          if (s2) s2.scrollTop = ovKeepTop;
          if (typeof setTimeout === 'function') setTimeout(() => { const s3 = scrollAncestorOf(document.getElementById('ovlBody') || body); if (s3) s3.scrollTop = ovKeepTop; }, 0);
        };
        if (!got || !added.length) {
          OD.ui.toast(lastMsg || '补生成失败（可再点一次）', 'warn');
          if (!ac || !ac.signal.aborted) reShow();   // 重画回正常按钮
          return;
        }
        /* ⚠ 落库：写**本来那一层**，并检查写盘结果（`gr122`：写失败必须让人看见，不能谎报成功） */
        const layer = layerOf(it.id);
        const work = JSON.parse(JSON.stringify(obj));
        delete work.source;
        /* 2026-10-19：补到哪个区域就**强制**落在哪个区域（`rid` 已是"默认抵达子区域"）。
           防的是 `addNpcs` 的归属解析在重名/别名下落到别处——面板点了「蜡烛巷」就必须进蜡烛巷。 */
        added.forEach(e => { if (e && e.type === 'npc') { e.npc = e.npc || {}; e.npc.region = rid; } });
        if (layer === 'script') { work.llm = work.llm || {}; work.llm.entries = (work.llm.entries || []).concat(added); }
        else work.entries = (work.entries || []).concat(added);
        const cntBefore = entriesCountOf(it.id);
        const r = writeBookLayer(layer, work);
        if (!r.ok) { render(); return; }
        syncEditor(it);
        /* 2026-10-02 用户第 6 项（用户问"数据不同步怎么办"）：**正在进行的这一局用的是建团时的名单**——
           `cur.npcs` 是建团那一刻从书里拷的快照（game.js begin 里的 campaign.npcs），
           之后往书里补的人**不会**进当前这一局（读档续玩也不会，它读的是当时那份档案）。
           不说明白，用户会以为"补了却没生效"。 */
        const running = !!(OD.session && OD.session.get && OD.session.get() && OD.session.get().campaignId);
        OD.ui.toast('已给「' + (region.name || rid) + '」补 ' + added.length + ' 人（已直接写进这本书）：' +
          added.map(e => e.name).join('、') + ' —— ' + savedMsg(it.id, cntBefore) +
          (running ? '｜⚠ 正在进行的这局用的是「建团时」的名单：重开一局才会带上新人' : ''), 'ok');
        render();          // 管理页详情跟着刷新
        reShow();          // 全景跟着刷新（新人也进名录）+ 保持滚动位置
      };
    });
  }
  /** 从管理页/全景进词条编辑器：**一定走页内那个**（冒险书页的「词条与配比」段）。
      ⚠ 2026-09-26 真机「✎ 编辑词条 打开界面空白」的修法：以前这里调 `bookEditor.open()`（浮层），
        而页内编辑器**同时挂在 `#swEditorHost`**，两份编辑器用同一批 id ⇒ 浮层只画出了壳子。
        现在只走 `panelScriptworld.editBook`（它保证"同一本书不重挂 ⇒ 不丢未保存改动"），
        仅在没有页内宿主的调用方（老测试/独立面板）才退回浮层。 */
  function mountEditorFor(it, type) {
    if (OD.panelScriptworld && OD.panelScriptworld.editBook) return OD.panelScriptworld.editBook(it.id, type || '');
    return OD.bookEditor.open(kind, it.id, () => render(), type ? { type: type } : undefined);
  }

  /* ---------------- 入口 ----------------
     `show(k)` 保留入参只为**兼容老调用**（panel-scriptworld 的「管理词条」、老测试）：'script' /
     'worldbook' / 'books' 一律进同一页（2026-09-25 合并剧本/世界书；**2026-09-26 该页并入冒险书页**），
     选中项由 `selId` 记。 */
  function show() {
    render();
    OD.router.show(cfg.panel);
    /* 目标页是冒险书页 ⇒ 顺手把「词条与配比」那一段露出来（否则渲染了却在别的段后面） */
    if (OD.panelScriptworld && OD.panelScriptworld.showSection) OD.panelScriptworld.showSection('Book');
  }
  return { show, render: () => render(), select: id => { selId = id; render(); },
    renderModPacks,   // 2026-10-06 G-1：导航栏「🧩 MOD 集合」段（冒险书页 showSection('Mod') 调它）
    /* 真机自检缝（`gr128`）：按新区域表把书里"没归属/归属悬空"的人物归位（采纳全量生成后自动跑一次） */
    attributeNpcs: id => attributeBookNpcs(id) };
})();
