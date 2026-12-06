/* ============================================================
   panel-database.js · 手册与数据库面板（2026-09-30 用户第 1 项）
   ------------------------------------------------------------------
   用户原话：「在主菜单额外加一个【手册与数据库】的按钮和面板，用于暴露我们所有已经入库的怪物、法术、物品。
   这个界面旨在面向 DM 或者资深玩家查看 dnd5e 的详细说明书相关内容，并自己进行拓展和 MOD 物品、法术、怪物开发」。
   ⚠ **2026-10-06 用户第 4 条改版**（真机反馈）：「官方内容不能修改，所以干脆就做成只读，把【📖 玩家手册】和这个【官方法术数据库】
   放一起。然后现在这种：👹 怪物 ✨ 法术 🎁 物品分别点开都有 MOD 的就摒弃掉……而是改成一个【MOD】导航栏，
   点开分别就是法术、怪物、物品。这样很清晰」——于是从「4 个栏位（Phb/Mon/Spell/Item，官方与 MOD 混在同一个栏位里）」
   改成**两个区**：
     · **只读区**（顶部导航 #dbNav）：📖 玩家手册（全文）· 🔒 官方数据（官方怪 / 物 / 法**同一个入口**，左栏切库）。
       没有编辑 / 删除 / 停用 / 新建入口，唯一出口是「⧉ 复制为 MOD」。
     · **MOD 区**（独立导航栏 #dbModNav，就是用户要的那个【MOD】导航栏）：🧩 MOD ▸ ✨法术 / 👹怪物 / 🎁物品
       —— **能增删改查的只有这里**；左栏「来源」= 全部 MOD / 各个 MOD 集合 / 📦 未归类 / ＋新建 MOD。
   三条铁律：
     ① **官方数据全锁定**（🔒 DND官方数据）：没有编辑/删除/停用/新建入口，索引数据一个字节都不改；
     ② **MOD 才是可写的**，而且 **MOD = 一个集合**（2026-10-01 用户第 4/5 条）：
        MOD 区左边那栏「来源」就是它 —— 🧩 全部 MOD / 各个 MOD 集合 / 📦 未归类 / ＋新建 MOD。
        「新建 MOD」建的是**空集合**；「新建法术」只在**选中的集合下**加条目。
     ③ 表单由 OD.modData 的**字段模型驱动渲染**——不是手写一堆 input，
        所以「某个官方条目填不出来」在设计层面不可能（表达力闭合，测试锁死）。
   面板与测试的分工：过滤/收集/校验等**纯逻辑都 export 出去**（rowsFor / collectFrom），DOM 只负责显示。
   ============================================================ */
var OD = window.OD || {};

OD.panelDatabase = (function () {
  const $ = id => document.getElementById(id);
  const esc = s => (OD.ui && OD.ui.esc) ? OD.ui.esc(s) : String(s == null ? '' : s);
  /* ⚠ OD.ui.esc 只转义 & < >（**不转义引号**）⇒ 凡是要写进 HTML 属性值的一律走 escAttr
     （2026-10-06 教训：「esc 写属性值」是一个注入面）。 */
  const escAttr = s => esc(s).replace(/"/g, '&quot;');
  const MD = OD.modData;
  /* 2026-11-15 W7：原文「全面隐藏 MOD / 不再做 MOD 支持」。
     FEATURES.mod=false ⇒ 面板不生成任何 MOD 入口；数据层仍保留（老档读名字用）。 */
  const MOD_ON = !OD.FEATURES || OD.FEATURES.mod !== false;

  /* 顶部导航：📖 玩家手册 / 🔒 官方数据（只读区）；MOD 仅在开关打开时存在 */
  const SECS = { Phb: '玩家手册', Official: '官方数据' };
  if (MOD_ON) SECS.Mod = 'MOD';
  /* 2026-10-10 片 5（能力层）：⑤ 类——动作库 / 能力库与三库同权（官方只读 + MOD 可写）。
   ⚠ 顺序 = 「⚔ 动作 / ⚡ 能力」放在三库之后 → 见 MOD_NAV。 */
const KINDS = ['monster', 'spell', 'item', 'action', 'ability'];
  /* ⚠ 库的中文名/图标**只在这里各写一份**：值的真源仍是 OD.modData（KIND_CN / KIND_ICON），
     这里只是免去每次跨层读（db-panel ⑩ 一节按"官方怪物 / 官方法术 / 官方物品"三行钉住写法）。 */
  const KIND_CN = { monster: '怪物', spell: '法术', item: '物品', action: '动作', ability: '能力' };
  /* MOD 导航栏的库顺序 = 用户第 4 条的原话顺序「法术、怪物、物品」 */
  const MOD_NAV = [['spell', '✨'], ['monster', '👹'], ['item', '🎁'], ['action', '⚔'], ['ability', '⚡']];
  const MAX_ROWS = 300;      // 列表渲染上限（1888 件物品全量进 DOM 会卡；超出提示用搜索收窄）
  const uiKey = kind => kind === 'monster' ? 'mon' : (kind === 'spell' ? 'spell' : (kind === 'item' ? 'item' : kind));
  /* 2026-10-11 真机第 4 条（「⚔动作/⚡能力 按钮点了没反应」）的真根因就在下面两处：
     新库没有 UI 状态槽 ⇒ curPackId/toolbarHtml 里 ui[uiKey(kind)].src 直接抛 TypeError，
     **整个点击处理器当场中断**（表现 = 点了没反应，console 里才有红字）。新增一类时必须一起补：
     ① NEW_ITEM 文案　② ui 的每库状态　③ ui.packs 的集合层状态。 */
  const NEW_ITEM = { spell: '＋ 新建法术', monster: '＋ 新建怪物', item: '＋ 新建物品', action: '＋ 新建动作', ability: '＋ 新建能力' };

  let sec = 'Phb';   // 'Phb'（玩家手册）| 'Official'（官方数据·只读）| 'Mod'（MOD）
  /* 两个区**各自**记着「正在看哪个库」：只读区切到 MOD 区再切回来，看的还是原来那一库（不串味） */
  let offKind = 'spell';
  let modKind = 'spell';
  const curKind = () => sec === 'Official' ? offKind : (sec === 'Mod' ? modKind : '');
  /* 纯 UI 态（**不缓存任何库数据**：数据每次现算） */
  const ui = {
    phb: { kw: '', open: {}, cur: '' },
    /* src = **MOD 区**的来源（'mod' 全部 MOD / 'pack:<id>' 某个集合 / 'pack:' 未归类）；只读区不用它 */
    mon: { kw: '', src: 'mod', cr: '', tag: '', srd: false, cur: '', limit: MAX_ROWS },
    spell: { kw: '', src: 'mod', cls: '', lv: '', combat: '', school: '', srd: false, cur: '', limit: MAX_ROWS },
    item: { kw: '', src: 'mod', cat: '', srd: false, cur: '', limit: MAX_ROWS },
    /* 2026-10-11 片 5 补：动作/能力两库的 UI 状态槽（漏了 ⇒ 点导航按钮抛 TypeError、看起来"没反应"） */
    action: { kw: '', src: 'mod', akind: '', cur: '', limit: MAX_ROWS },
    ability: { kw: '', src: 'mod', abkind: '', cur: '', limit: MAX_ROWS },
    /* 集合层 UI 态（每种库各一份） */
    packs: { monster: { editing: '', creating: false }, spell: { editing: '', creating: false }, item: { editing: '', creating: false },
      action: { editing: '', creating: false }, ability: { editing: '', creating: false } }
  };
  const edit = { on: false, kind: '', rec: null, isNew: false, tab: 'form' };
  let notice = '';       // 一次性提示条（保存成功 / 冲突明细 / 导入结果）

  /* ============================================================
     一、玩家手册渲染（类 MD：标题三档字号 + 加粗 + 表格）
     ============================================================ */
  /** 极简 MD：**加粗** + 段首「中文+拉丁」术语加粗（源文本「弹药Ammunition。你…」就是这种格式）。
      先 esc 再替换 ⇒ 不存在注入面。 */
  function mdLite(t) {
    let s = esc(String(t == null ? '' : t));
    s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    s = s.replace(/^([^。！？]{2,16}[A-Za-z][^。！？]{0,12})。/, '<b>$1</b>。');
    return s;
  }
  function blockHtml(b) {
    if (!b) return '';
    if (b.t === 'h1') return '<h1 class="phb-h1">' + mdLite(b.text) + '</h1>';
    if (b.t === 'h2') return '<h2 class="phb-h2">' + mdLite(b.text) + '</h2>';
    /* 2026-10-11 用户（「1~x环法术那里，只有第一个法术名字是加粗加大的……规整一下」）：
       条目名 = 生成器打的 `entry` 标记（h3.entry），中文名加粗加大、拉丁名小字跟在后面。
       元数据行 = `meta` 标记（list.meta）：小字变暗，行内「标签：值」的标签用金色（扫起来快）。
       ⚠ 不在运行期猜文本格式——块的语义由生成期判定（见 gen-phb.js 头注释）。 */
    if (b.t === 'h3') {
      if (!b.entry) return '<h3 class="phb-h3">' + mdLite(b.text) + '</h3>';
      const seg = String(b.text || '').split('｜');
      const zh = seg[0] || '', en = seg.slice(1).join('｜').trim();
      return '<h3 class="phb-h3 phb-entry">' + mdLite(zh) +
        (en ? '<span class="phb-en">' + mdLite(en) + '</span>' : '') + '</h3>';
    }
    if (b.t === 'li') return '<div class="phb-li">· ' + mdLite(b.text) + '</div>';
    if (b.t === 'list') {
      const items = (b.items || []).map(x => {
        const m = b.meta ? /^([^：]{1,8})：([\s\S]+)$/.exec(String(x)) : null;
        return '<div class="phb-li">' + (m ? '<span class="phb-k">' + esc(m[1]) + '</span>：' + mdLite(m[2]) : mdLite(x)) + '</div>';
      }).join('');
      return '<div class="phb-list' + (b.meta ? ' phb-meta' : '') + '">' + items + '</div>';
    }
    if (b.t === 'table') {
      const cols = b.cols || (b.head || []).length || 1;
      return '<table class="phb-table"><thead><tr>' + (b.head || []).map(h => '<th>' + mdLite(h) + '</th>').join('') + '</tr></thead><tbody>' +
        (b.rows || []).map(r => r.caption
          ? '<tr class="cap"><td colspan="' + cols + '">' + mdLite(r.caption) + '</td></tr>'
          : '<tr>' + (r.cells || []).map(c => '<td>' + mdLite(c) + '</td>').join('') + '</tr>').join('') +
        '</tbody></table>';
    }
    return '<p class="phb-p">' + mdLite(b.text) + '</p>';
  }
  function phbDoc(id) {
    const P = OD.PHB;
    if (!P || !P.docs) return null;
    return P.docs.find(d => d.id === id) || null;
  }
  /** 目录树（可折叠）+ 标题过滤 */
  function phbTreeHtml(nodes, depth) {
    const kw = (ui.phb.kw || '').trim();
    let out = '';
    (nodes || []).forEach(n => {
      const key = String(depth) + '|' + n.name;
      const hitDocs = (n.docs || []).filter(d => !kw || d.title.indexOf(kw) >= 0 || d.id.indexOf(kw) >= 0);
      const childHtml = phbTreeHtml(n.children, depth + 1);
      if (kw && !hitDocs.length && !childHtml) return;
      const open = ui.phb.open[key] !== false || !!kw;
      out += '<div class="phb-grp' + (depth ? ' sub' : '') + '">';
      out += '<div class="phb-gname" data-act="phb-toggle" data-key="' + esc(key) + '">' + (open ? '▾' : '▸') + ' ' + esc(n.name) + '</div>';
      if (open) {
        out += hitDocs.map(d => '<div class="phb-doc' + (ui.phb.cur === d.id ? ' on' : '') + '" data-act="phb-doc" data-id="' + esc(d.id) + '">· ' + esc(d.title) + '</div>').join('');
        out += childHtml;
      }
      out += '</div>';
    });
    return out;
  }
  /** 默认篇目（2026-09-30 用户第 2 条先定"种族-人类"；**2026-10-01 用户改口**：
      「顺手把 **简介Introduction** 放在玩家手册默认打开的第一页吧，种族不太合适」）——
      原来取 docs[0]，而 docs 是**文件系统顺序**（不是书序）⇒ 打开就落在「个性与背景」。
      现在：优先 **简介**；没有就退到**目录树里的第一篇**（树序 = 按书排的书序）——即"书的开头"。 */
  const PHB_START = '简介';
  const PHB_START_FALLBACK = '种族/人类';    // 老书没有「简介」那一篇时的次选（旧口径保留，别退化成 docs[0]）
  function defaultPhbDoc() {
    const P = OD.PHB;
    if (!P || !P.docs || !P.docs.length) return '';
    if (P.docs.some(d => d.id === PHB_START)) return PHB_START;
    if (P.docs.some(d => d.id === PHB_START_FALLBACK)) return PHB_START_FALLBACK;
    const walk = nodes => {
      for (let i = 0; i < (nodes || []).length; i++) {
        const n = nodes[i];
        if (n.docs && n.docs.length) return n.docs[0].id;
        const r = walk(n.children);
        if (r) return r;
      }
      return '';
    };
    return walk(P.tree || []) || P.docs[0].id;
  }
  /** 重画玩家手册时**保住滚动位置**（2026-10-11 用户第 3 条：「每次点标签，滑轮就滚到最上面」；
      **2026-10-11 真机 A4 复测仍复现** ⇒ 改成多容器版）。
      ⚠ 第一版错在两处：① 只认 `.phb-tree` / `.phb-body`；② 两次 keepScrollIn **各跑一遍**——
      第一遍记下目录 top 又立刻写回**同一个元素**（纯空转），紧接着第二遍才重画 ⇒ 重画把目录顶回顶部，
      用户看到的就是这个。真机里可能的滚动容器有**四个**：外层 `#dbSecPhb`（`.sw-sec` 自带 overflow:auto）、
      左栏 `.src-side`、目录 `.phb-tree`、正文 `.phb-body` ⇒ 一次快照全部、重画一次、再全部还原。 */
  const PHB_SCROLL_SELS = ['.phb-tree', '.src-side', '.phb-body'];
  function renderPhbKeepScroll() {
    const host = $('dbSecPhb');
    if (!host) { renderPhb(); return; }
    const puts = PHB_SCROLL_SELS.map(sel => {
      const n = host.querySelector(sel);
      return { sel: sel, top: n ? (n.scrollTop || 0) : 0 };
    });
    const hostTop = host.scrollTop || 0;
    renderPhb();
    puts.forEach(p => {
      const n = host.querySelector(p.sel);
      if (n && p.top) n.scrollTop = p.top;
    });
    if (hostTop) host.scrollTop = hostTop;   // 外层 section 自己也可能被滚过
  }
  function renderPhb() {
    const host = $('dbSecPhb');
    if (!host) return;
    const P = OD.PHB;
    if (!P) { host.innerHTML = '<div class="card"><div class="cardtitle">玩家手册</div><div class="pvtext">⚠ 未找到 OD.PHB —— 请先跑 node js/tools/gen-phb.js 生成 js/phb.js。</div></div>'; return; }
    if (!phbDoc(ui.phb.cur)) ui.phb.cur = defaultPhbDoc();   // 没有选中/选中失效 ⇒ 回到默认篇目
    const doc = phbDoc(ui.phb.cur);
    host.innerHTML = '<div class="db-phb">' +
      '<aside class="src-side card"><div class="cardtitle">目录 <span class="hint">' + P.docs.length + ' 篇 · ' + ((P.stats && P.stats.lines) || 0) + ' 行</span></div>' +
      '<input type="text" id="dbPhbFilter" data-flt="phbkw" placeholder="筛选标题…" value="' + esc(ui.phb.kw) + '">' +
      '<div class="src-list phb-tree">' + phbTreeHtml(P.tree || [], 0) + '</div></aside>' +
      '<div class="src-main card">' + (doc ? '<div class="phb-body">' + doc.blocks.map(blockHtml).join('') + '</div>' : '<div class="pvtext">左侧选一篇。</div>') + '</div>' +
      '</div>';
  }

  /* ============================================================
     二、三个库：来源导航 + 列表 + 详情
     ============================================================ */
  const crNum = cr => { const t = String(cr == null ? '' : cr).trim(); const m = t.match(/^(\d+)\s*\/\s*(\d+)$/); return m ? +m[1] / +m[2] : (parseFloat(t) || 0); };
  /** 某个法术在哪些职业/环级里（**唯一真源 = OD.modData.placements**，面板不再自己算一遍） */
  const spellPlacements = id => MD.placements(id);
  const srcKey = (kind, id) => 'pack:' + (id || '');
  /** 列表数据（纯函数：面板与测试共用；数据每次现算，不吃缓存） */
  function rowsFor(kind, f) {
    f = f || {};
    /* W5-16：SRD 源模式（服务端包数据；不混入官方全库）。 */
    if (f.src === 'srd') {
      let srows = (f.srdRows || []).slice();
      const skw = String(f.kw || '').trim().toLowerCase();
      if (skw) srows = srows.filter(r => (r.id + ' ' + (r.name || '') + ' ' + (r.ref && (r.ref.ENG_name || ''))).toLowerCase().indexOf(skw) !== -1);
      return srows;
    }
    let rows = MD.list(kind);
    const src = f.src || '';
    if (src === 'official') rows = rows.filter(r => !r.mod);
    else if (src === 'mod') rows = rows.filter(r => r.mod);
    else if (src.indexOf('pack:') === 0) { const pid = src.slice(5); rows = rows.filter(r => r.mod && (r.pack || '') === pid); }
    const kw = String(f.kw || '').trim().toLowerCase();
    if (kw) rows = rows.filter(r => (r.id + ' ' + (r.name || '') + ' ' + ((r.ref && r.ref.desc) || '')).toLowerCase().indexOf(kw) !== -1);
    if (kind === 'monster' && f.cr) rows = rows.filter(r => { const c = crNum(r.ref && r.ref.cr); return f.cr === '0' ? c < 1 : (f.cr === '1' ? c >= 1 && c < 5 : (f.cr === '5' ? c >= 5 && c < 11 : c >= 11)); });
    if (kind === 'monster' && f.tag) rows = rows.filter(r => ((r.ref && r.ref.tags) || []).indexOf(f.tag) >= 0);
    /* W5-16 运行时：SRD 5.1 名单过滤（名字索引；默认关，不影响旧列表）。 */
    if (f.srd && OD.srdHas && (kind === 'monster' || kind === 'spell' || kind === 'item')) rows = rows.filter(r => OD.srdHas(kind, r.name));
    if (kind === 'item' && f.cat) rows = rows.filter(r => (r.ref && r.ref.category) === f.cat);
    /* 2026-10-10 片 5：动作按「适用方式」筛、能力按「类型」筛（与工具栏的两个下拉同一口径）。 */
    if (kind === 'action' && f.akind) rows = rows.filter(r => ((r.ref && r.ref.kinds) || []).indexOf(f.akind) >= 0);
    if (kind === 'ability' && f.abkind) rows = rows.filter(r => (r.ref && r.ref.kind) === f.abkind);
    if (kind === 'spell') {
      if (f.cls || (f.lv !== undefined && f.lv !== '')) rows = rows.filter(r => spellPlacements(r.id).some(p => (!f.cls || p.cls === f.cls) && (f.lv === '' || f.lv === undefined || p.level === +f.lv)));
      if (f.combat === 'on') rows = rows.filter(r => !!(OD.SKILLS && OD.SKILLS[r.id]));
      else if (f.combat === 'off') rows = rows.filter(r => !(OD.SKILLS && OD.SKILLS[r.id]));
      if (f.school) rows = rows.filter(r => (((OD.DB_EXTRA || {}).spells || {})[r.id] || {}).school === f.school);
    }
    return rows;
  }
  const cur = kind => ui[uiKey(kind)].cur;
  /** 当前选中的行——**必须属于当前这一侧**（只读区 ↔ MOD 区），否则详情会串区：
      2026-10-06 实测，在只读区里 cur 指着的还是上一条 MOD 时，详情栏会冒出「✎ 编辑 / 🗑 删除」——
      那就等于在只读区里开了写入口（用户第 4 条的底线）。 */
  function curRow(kind) {
    const id = cur(kind);
    if (!id) return null;
    if (sec === 'Official' && ui[uiKey(kind)].src === 'srd') {
      return (ui[uiKey(kind)].srdRows || []).find(r => r.id === id) || null;
    }
    const row = MD.list(kind).find(r => r.id === id) || null;
    if (!row) return null;
    if (sec === 'Mod' ? !row.mod : row.mod) return null;
    return row;
  }
  /** 2026-11-24 R0 UI：打开某库时默认选中第一行——右侧详情不再是一大块空白。
      只在「当前选中不在可见结果里」时改，用户选过的那条不动。 */
  function ensureCur(kind) {
    if (!kind || edit.on) return;
    const u = ui[uiKey(kind)];
    if (!u) return;
    const rows = rowsFor(kind, viewFilter(kind));
    if (!rows.length) { u.cur = ''; return; }
    if (!u.cur || !rows.some(r => r.id === u.cur)) u.cur = rows[0].id;
  }
  /* W6-04：物品列表/详情给一个 SVG 图标（不引图片；按名称/类别白名单）。 */
  function itemIcon(r) {
    if (!OD.icons || !OD.icons.html) return '';
    const s = String((r && (r.name || '')) + ' ' + ((r && r.ref && r.ref.category) || ''));
    const key = /药|potion|毒|poison/i.test(s) ? 'potion'
      : (/卷轴|scroll/i.test(s) ? 'scroll'
        : (/绳|rope|链|chain/i.test(s) ? 'rope'
          : (/火把|torch|灯|lamp|lantern/i.test(s) ? 'torch'
            : (/食物|food|口粮|肉|面包/i.test(s) ? 'food'
              : (/金币|gold|coin|钱/i.test(s) ? 'coin'
                : (/包|bag|背包/i.test(s) ? 'bagpack' : 'bag'))))));
    try { return OD.icons.html(key, 14); } catch (e) { return ''; }
  }
  /* W6-04：法术学派图标（白名单；未命中用 spark）。 */
  function spellIcon(r) {
    if (!OD.icons || !OD.icons.html) return '';
    const s = String((r && r.ref && r.ref.school) || ((OD.DB_EXTRA || {}).spells || {})[r && r.id] || '').toLowerCase();
    const key = /abjur|防护/.test(s) ? 'shield'
      : (/divin|预言/.test(s) ? 'eye'
        : (/necro|死灵/.test(s) ? 'moon'
          : (/conjur|咒法/.test(s) ? 'wand'
            : (/transmut|变化/.test(s) ? 'refresh'
              : (/illus|幻术/.test(s) ? 'eye' : 'spark')))));
    try { return OD.icons.html(key, 14); } catch (e) { return ''; }
  }
  function badge(r, compact, kind) {
    /* 2026-10-02 gr208（H4）：**由 MOD 法术派生的卷轴**是第三种身份——
       它既不是官方数据（🔒 会骗人），也不是用户在物品栏里编辑的 MOD 条目（🧩 会给出编辑/删除入口，
       而那条入口改的是法术那边的东西）。所以给它自己的徽章与说明。 */
    if (r && r.__srd) return '<span class="badge green" title="SRD 5.1（CC-BY-4.0）">SRD 5.1</span> ';
    if (r && r.ref && r.ref.community) return '<span class="badge green" title="社区模组法术：内置转换，不是 MOD">社区</span> <span class="badge" title="随游戏内置">内置</span> ';
    if (r && r.ref && r.ref.fromModSpell) return '<span class="badge green"' + (compact ? ' title="由 MOD 法术自动派生（改法术就会跟着变）"' : '') + '>🔗 ' + (compact ? '派生' : '派生卷轴') + '</span>';
    const srd = (!r.mod && OD.srdHas && OD.srdHas(kind, r.name)) ? '<span class="badge green" title="SRD 5.1（CC-BY-4.0）">SRD 5.1</span> ' : '';
    if (!r.mod) return srd + '<span class="badge gold"' + (compact ? ' title="DND 官方数据（只读）"' : '') + '>🔒 ' + (compact ? '官方' : 'DND官方数据') + '</span>';
    if (r.conflict && r.conflict.length) return '<span class="badge red">⚠ 模组冲突</span>';
    return r.enabled === false ? '<span class="badge">⏸ 未启用</span>' : '<span class="badge green">🧩 MOD</span>';
  }
  /* ---------------- MOD 区左栏：来源 = MOD 集合（2026-10-06 改版后**只列 MOD**） ---------------- */
  const packUi = kind => ui.packs[kind] || (ui.packs[kind] = { editing: '', creating: false });
  /** MOD 区当前的来源（'mod' 全部 MOD / 'pack:<id>' / 'pack:' 未归类）—— 与 ui.src 同口径但会把脏值收敛掉 */
  function modSrc(kind) {
    const s = String(ui[uiKey(kind)].src || '');
    return s.indexOf('pack:') === 0 ? s : 'mod';
  }
  function srcListHtml(kind) {
    /* 2026-10-02（A2「MOD 集合跨库列表」）：来源栏列的是**全部 MOD 集合**，不再只列"建在本库"的那些。
       为什么必须跨库：① 一个 MOD = 一整套（用户第 4 条），里面可以同时有怪 / 物 / 法；
       ② 只列本库的集合 ⇒ 在怪物栏建的 MOD 到法术栏**看不见**（想往里加法术只能靠猜）；
       ③ 更糟的是把法术移进怪物 MOD 后，它在法术栏**凭空消失**（列表按 kind 过滤）——静默丢条目。
       ⚠ 2026-10-06 改版：**官方那一项从这里搬走了**（官方怪/物/法现在只在「🔒 官方数据」只读区里看）——
       用户第 4 条原话：「反正官方也不能修改，能增删改查的都是 MOD 的」。这里列的全是可增删改的。 */
    const packs = MD.allPacks();
    const unassigned = MD.mods(kind).filter(r => !r.pack).length;
    const modN = MD.list(kind).filter(r => r.mod).length;
    const src = modSrc(kind);
    const st = packUi(kind);
    let html = '<aside class="db-src card"><div class="cardtitle">🧩 MOD 集合 <span class="hint">一个 MOD = 一整套</span></div>';
    html += '<div class="db-srcitem' + (src === 'mod' ? ' on' : '') + '" data-act="db-src" data-src="mod">🧩 全部 MOD <span class="n">' + modN + '</span></div>';
    html += '<div class="db-srcgrp">按集合收窄</div>';
    if (!packs.length && !unassigned) html += '<div class="selnote" style="padding:4px 8px">还没有 MOD。点下面「＋ 新建 MOD」建一个空集合，再往里加条目。</div>';
    packs.forEach(p => {
      const cnt = MD.packCounts(p.id);
      const n = cnt[kind] || 0;
      const others = (MD.KINDS || []).filter(k => k !== kind && cnt[k])
        .map(k => (KIND_CN[k] || k) + ' ' + cnt[k]).join(' · ');
      if (st.editing === p.id) {
        html += '<div class="db-srcitem editing"><input type="text" data-packname="' + esc(p.id) + '" value="' + esc(p.name) + '">' +
          '<button class="pvbtn primary" data-act="db-pack-ok" data-id="' + esc(p.id) + '">确定</button>' +
          '<button class="pvbtn" data-act="db-pack-cancel">取消</button></div>';
        return;
      }
      const total = (MD.KINDS || []).reduce((s, k) => s + (cnt[k] || 0), 0);
      html += '<div class="db-srcitem' + (src === srcKey(kind, p.id) ? ' on' : '') + '" data-act="db-src" data-src="' + esc(srcKey(kind, p.id)) + '" title="' + esc((p.desc || '') + (others ? '（另有 ' + others + '）' : '')) + '">' +
        '🧩 ' + esc(p.name) + ' <span class="n">' + n + '</span>' +
        (others ? '<span class="hint" style="font-size:11px">另有 ' + esc(others) + '</span>' : '') +
        '<button class="db-mini" data-act="db-pack-rename" data-id="' + esc(p.id) + '" title="改名">✎</button>' +
        '<button class="db-mini danger" data-act="db-pack-del" data-id="' + esc(p.id) + '" title="删除整个 MOD（连同里面的 ' + total + ' 条：' + esc(['monster', 'item', 'spell'].filter(k => cnt[k]).map(k => (KIND_CN[k] || k) + ' ' + cnt[k]).join(' / ') || '空集合') + '）">🗑</button></div>';
    });
    if (unassigned) html += '<div class="db-srcitem' + (src === 'pack:' ? ' on' : '') + '" data-act="db-src" data-src="pack:">📦 未归类 <span class="n">' + unassigned + '</span></div>';
    if (st.creating) {
      html += '<div class="db-srcitem editing"><input type="text" data-newname placeholder="MOD 名称，例如：瓦克拉娜德的死灵法术">' +
        '<button class="pvbtn primary" data-act="db-newpack-ok">建立</button>' +
        '<button class="pvbtn" data-act="db-newpack-cancel">取消</button></div>';
    } else {
      html += '<button class="pvbtn" data-act="db-newpack" style="margin:6px 8px">＋ 新建 MOD（空集合）</button>';
    }
    html += '<div class="db-srcnote">官方条目在顶部「🔒 官方数据」里<b>只读</b>浏览（那里没有编辑 / 删除 / 新建入口）。</div>';
    html += '</aside>';
    return html;
  }
  /** 只读区左栏：官方怪 / 物 / 法的**同一个入口**（2026-10-06 用户第 4 条：「把玩家手册和这个官方法术数据库放一起」）
      —— 三个库在这里只是左栏的三行，切换只换右边两栏；官方一个字节都不许改，所以这里没有增删改任何入口。 */
  function offListHtml(kind) {
    const cntOf = k => MD.list(k).filter(r => !r.mod).length;
    const derived = MD.list('item').filter(r => r.ref && r.ref.fromModSpell).length;
    let html = '<aside class="db-src card"><div class="cardtitle">🔒 官方数据 <span class="hint">只读</span></div>';
    html += '<div class="db-srcgrp">DND 官方全库</div>';
    MOD_NAV.forEach(pair => {
      const k = pair[0];
      html += '<div class="db-srcitem' + (k === kind ? ' on' : '') + '" data-act="db-offkind" data-kind="' + k + '">' +
        pair[1] + ' 官方' + (KIND_CN[k] || k) + ' <span class="n">' + cntOf(k) + '</span><span class="lock">只读</span></div>';
    });
    /* W5-16：SRD 5.1 只读数据源入口（走 srdPanel，不混进官方全库计数）。 */
    html += '<div class="db-srcgrp">开源基线</div>' +
      '<div class="db-srcitem' + (ui[uiKey(kind)].src === 'srd' ? ' on' : '') + '" data-act="db-srd-load">🌟 SRD 5.1 数据源 <span class="n">CC-BY</span><span class="lock">只读</span></div>';
    html += (MOD_ON
      ? '<div class="db-srcnote">官方条目一个字节都不会被改动：想改就打开一条 →「⧉ 复制为 MOD」，复制出来的那份随便改。' +
        (derived ? '（🔗 派生卷轴也在这一侧只读展示：它由 MOD 法术自动生成，要改得去 MOD 区的法术那边）' : '') + '</div>'
      : '<div class="db-srcnote">🔒 官方数据只读：本页不提供编辑、新建、导入入口。</div>');
    html += '</aside>';
    return html;
  }
  /** 当前选中的集合 id（没选 / 选的是「全部 MOD」⇒ 空串） */
  function curPackId(kind) {
    const s = ui[uiKey(kind)].src || '';
    return s.indexOf('pack:') === 0 ? s.slice(5) : '';
  }
  function toolbarHtml(kind) {
    const f = ui[uiKey(kind)];
    const pid = curPackId(kind);
    const inPack = !!(pid && MD.findPack(pid));
    let extra = '';
    if (kind === 'monster') {
      extra = '<select data-flt="cr"><option value="">全部 CR</option>' +
        [['0', 'CR < 1'], ['1', 'CR 1~4'], ['5', 'CR 5~10'], ['11', 'CR 11+']].map(o => '<option value="' + o[0] + '"' + (f.cr === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>' +
        '<select data-flt="tag"><option value="">全部类型</option>' + MD.OPT.monTags.map(t => '<option value="' + t + '"' + (f.tag === t ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>';
    } else if (kind === 'spell') {
      const schools = {};
      Object.keys(((OD.DB_EXTRA || {}).spells || {})).forEach(id => { const s = (OD.DB_EXTRA.spells[id] || {}).school; if (s) schools[s] = 1; });
      extra = '<select data-flt="cls"><option value="">全部职业</option>' + MD.optPairs(MD.OPT.cls).map(o => '<option value="' + esc(o.v) + '"' + (f.cls === o.v ? ' selected' : '') + '>' + esc(o.t) + '</option>').join('') + '</select>' +
        '<select data-flt="lv"><option value="">全部环级</option>' + MD.optPairs(MD.OPT.level).map(o => '<option value="' + esc(o.v) + '"' + (String(f.lv) === String(o.v) ? ' selected' : '') + '>' + esc(o.t) + '</option>').join('') + '</select>' +
        '<select data-flt="combat"><option value="">战斗/叙事</option><option value="on"' + (f.combat === 'on' ? ' selected' : '') + '>可战斗</option><option value="off"' + (f.combat === 'off' ? ' selected' : '') + '>仅叙事</option></select>' +
        '<select data-flt="school"><option value="">全部学派</option>' + Object.keys(schools).sort().map(s => '<option value="' + esc(s) + '"' + (f.school === s ? ' selected' : '') + '>' + esc(s) + '</option>').join('') + '</select>';
    } else if (kind === 'action') {
      extra = '<select data-flt="akind"><option value="">全部适用方式</option>' +
        MD.optPairs(MD.OPT.actionKind).map(o => '<option value="' + esc(o.v) + '"' + (f.akind === o.v ? ' selected' : '') + '>' + esc(o.t) + '</option>').join('') +
        '</select>';
    } else if (kind === 'ability') {
      extra = '<select data-flt="abkind"><option value="">全部类型</option>' +
        [['trait', '特质'], ['legendary', '传奇动作'], ['reaction', '反应'], ['bonus', '附赠动作'], ['spell', '施法'], ['multiattack', '多重攻击']]
          .map(o => '<option value="' + o[0] + '"' + (f.abkind === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
        '</select>';
    } else {
      extra = '<select data-flt="cat"><option value="">全部类别</option>' + MD.optPairs(MD.OPT.itemCat).map(c => '<option value="' + esc(c.v) + '"' + (f.cat === c.v ? ' selected' : '') + '>' + esc(c.t) + '</option>').join('') + '</select>';
    }
    /* 2026-10-06 改版：**只读区没有「＋新建」入口**（用户第 4 条：官方 ⇒ 只读），只留一句出口说明；
       MOD 区才有「＋新建法术/怪物/物品」，而且必须先选中一个 MOD 集合（官方法术库不允许加条目）。 */
    const addBtn = !MOD_ON
      ? '<span class="selnote">🔒 官方数据只读：本页不提供编辑入口。</span>'
      : (sec === 'Official'
        ? '<span class="selnote">🔒 官方数据只读 <span class="hint">要改就打开一条 →「⧉ 复制为 MOD」</span></span>'
        : '<button class="pvbtn primary" data-act="db-new" data-kind="' + kind + '"' + (inPack ? '' : ' disabled title="先在左边选一个 MOD 集合（或点＋新建 MOD）——MOD 条目必须属于一个集合"') + '>' + (NEW_ITEM[kind] || '＋ 新建') + '</button>');
    return '<div class="db-tools card">' +
      '<input type="text" data-flt="kw" placeholder="搜索名称 / id / 描述…" value="' + esc(f.kw) + '">' + extra +
      ((kind === 'monster' || kind === 'spell' || kind === 'item')
        ? '<label class="db-srd-toggle" title="只显示 SRD 5.1 名单里的条目（CC-BY-4.0）"><input type="checkbox" data-flt="srd"' + (f.srd ? ' checked' : '') + '> SRD 5.1</label>'
        : '') +
      addBtn +
      '</div>';
  }
  /** 视图过滤条件：**只读区恒为「官方」、MOD 区恒为「MOD」**，各自再套上工具栏的筛选。
      这样即使 ui.src 里留着上一次的状态（或老调用方塞了个 'official'），列表也不会串区。 */
  function viewFilter(kind) {
    const f = ui[uiKey(kind)];
    const src = (sec === 'Official' && f.src === 'srd') ? 'srd' : (sec === 'Official' ? 'official' : modSrc(kind));
    return { kw: f.kw, cr: f.cr, tag: f.tag, cat: f.cat, cls: f.cls, lv: f.lv, combat: f.combat, school: f.school, srd: f.srd, src: src, srdRows: f.srdRows, limit: f.limit || MAX_ROWS };
  }
  function listHtml(kind) {
    const f = viewFilter(kind);
    const rows = rowsFor(kind, f);
    /* 2026-10-10 片 5：动作/能力按**被引用数**排序（"啃咬"这种 140 只怪在用的排最前）——
       面板第一眼要看到"改动半径最大的那几条"，而不是字典序。顺带把引用数标在行尾。 */
    if (kind === 'action' || kind === 'ability') {
      rows.forEach(r => { r._used = (MD.usedBy(kind, r.id) || []).length; });
      rows.sort((a, b) => (b._used - a._used) || String(a.name).localeCompare(String(b.name), 'zh'));
    }
    const lim = Math.max(MAX_ROWS, Number(f.limit) || MAX_ROWS);
    const shown = rows.slice(0, lim);
    const srcName = sec === 'Official' ? ('🔒 官方 · ' + (KIND_CN[kind] || kind))
      : (f.src.indexOf('pack:') === 0 ? ('🧩 ' + ((MD.findPack(f.src.slice(5)) || {}).name || '未归类')) : '🧩 全部 MOD');
    const more = rows.length > lim
      ? '<div class="db-more"><button class="pvbtn" data-act="db-more" data-kind="' + esc(kind) + '">加载更多（还有 ' + (rows.length - lim) + ' 条）</button></div>'
      : '';
    return '<div class="db-list card"><div class="cardtitle">' + esc(srcName) + ' <span class="hint">共 ' + rows.length + ' 条' +
      (rows.length > lim ? '（已显示 ' + lim + '）' : '') + '</span></div>' +
      /* 2026-10-06 真机（用户）：「法术名一旦长就看不见了……可以把后面的英文小字隐藏，按钮把中文字展示全一点」——
         行尾那个 id（mod-spell-vlk-…）是 flex:1 1 auto 的，跟名字**抢宽度** ⇒ 长中文名被挤成省略号。
         ⇒ 行内只留「徽章 + 中文名」（名字吃满剩余宽度）；id 挪到 title（悬停可见），详情栏里本来就有一份。 */
      '<div class="src-list db-rows">' + shown.map(r =>
        '<div class="db-row' + (cur(kind) === r.id ? ' on' : '') + '" data-act="db-pick" data-id="' + esc(r.id) + '"' +
        ' title="' + escAttr(r.name + '（' + r.id + '）') + '">' +
        (kind === 'item' ? itemIcon(r) + ' ' : (kind === 'spell' ? spellIcon(r) + ' ' : '')) + badge(r, true, kind) + ' <b class="db-name">' + esc(r.name) + '</b>' +
        (r._used ? ' <span class="hint">' + r._used + ' 用</span>' : '') + '</div>').join('') +
      '</div>' + more + '</div>';
  }
  const META_ENUM_CN = {
    castTime: { action: '1 动作', bonus: '1 附赠动作', reaction: '1 反应', minute: '1 分钟', hour: '1 小时', '1 action': '1 动作', '1 bonus action': '1 附赠动作', '1 reaction': '1 反应' },
    ritual: { true: '是', false: '否', yes: '是', no: '否' },
    save: { strength: '力量', dexterity: '敏捷', constitution: '体质', intelligence: '智力', wisdom: '感知', charisma: '魅力' },
    dmg: { acid: '强酸', cold: '寒冷', fire: '火焰', force: '力场', lightning: '闪电', necrotic: '黯蚀', poison: '毒素', radiant: '光耀', thunder: '雷鸣', psychic: '心灵' }
  };
  function metaText(k, v) {
    const m = META_ENUM_CN[k];
    if (!m) return v;
    const key = String(v == null ? '' : v).toLowerCase();
    return m[key] || v;
  }
  function metaRows(kind, id) {
    /* 说明书字段（上游 CSV）只有三库有；动作/能力两库没有对应表 ⇒ 直接返回 ''（别去 items 里乱翻）。 */
    if (kind === 'action' || kind === 'ability') return '';
    const tkey = kind === 'monster' ? 'monsters' : (kind === 'spell' ? 'spells' : 'items');
    const E = ((OD.DB_EXTRA || {})[tkey] || {})[id];
    if (!E) return '';
    const lbl = { en: '英文名', school: '学派', castTime: '施法时间', range: '距离', comp: '成分', duration: '持续时间', ritual: '仪式', save: '豁免', dmg: '伤害类型', cond: '造成状态', cantripUp: '戏法强化', attune: '同调要求', type: '类型', align: '阵营', skills: '技能加值', langs: '语言', env: '环境', traits: '特性数', acts: '动作数', legendary: '传奇动作数', src: '来源', page: '页码' };
    return '<div class="db-fields"><div class="cardtitle" style="font-size:13px">说明书字段 <span class="hint">来自上游 CSV 补充表（引擎不读，仅供查阅 / MOD 预填）</span></div>' +
      Object.keys(E).map(k => '<div class="ig-row"><b>' + esc(lbl[k] || k) + '</b><span>' + esc(metaText(k, E[k])) + '</span></div>').join('') + '</div>';
  }
  /* 2026-11-24 R0 UI：详情里不再直接显示引擎枚举（action / spell / 否 这类）。
     只映射**已知**键；未知值原样显示，避免误伤。 */
  const FIELD_ENUM_CN = {
    consume: { action: '1 动作', bonus: '1 附赠动作', reaction: '1 反应', ritual: '仪式' },
    category: { spell: '法术', cantrip: '戏法', class: '职业特性' },
    kind: { attack: '攻击检定', save: '目标豁免', auto: '自动命中', effect: '无判定' },
    saveStat: { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' },
    stat: { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' },
    save: { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' },
    mode: { point: '点地 / 单体', self: '自身', caster: '以自己为圆心', corpse: '尸体 / 骸骨堆', 'ally-undead': '友方亡灵' },
    target: { unit: '单体', area: '区域', self: '自身' },
    triggerOn: { turnStart: '回合开始', attack: '攻击时', takeDamage: '受到伤害时', enterArea: '进入区域时' },
    actionKind: { melee: '近战', ranged: '远程', save: '豁免', spell: '施法', legendary: '传奇动作', utility: '其他（纯描述）' }
  };
  function valueText(v, fd) {
    if (v == null) return '—';
    if (typeof v === 'boolean') return v ? '是' : '否';
    const map = fd && FIELD_ENUM_CN[fd.k];
    if (map && typeof v === 'string' && map[v]) return map[v];
    if (Array.isArray(v)) return v.length ? v.map(x => (map && map[x]) || x).join('、') : '—';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }
  /** 详情字段表：按字段模型分组显示；模型没覆盖的键兜底列在最后（一眼看出有没有漏） */
  function detailFields(kind, obj) {
    const shown = {};
    let html = '';
    MD.model(kind).forEach(g => {
      const rows = [];
      (function walk(fields, prefix) {
        fields.forEach(fd => {
          const dotted = fd.k.indexOf('.') >= 0;
          const p = dotted ? fd.k : (prefix + fd.k);
          if (fd.type === 'sub' || fd.type === 'rows') { walk(fd.fields, p + (fd.type === 'rows' ? '[]' : '') + '.'); return; }
          shown[p] = 1;
          shown[fd.k] = 1;
          const v = MD.getPath(obj, p);
          if (fd.type === 'derived' && typeof fd.from === 'function') {
            rows.push('<div class="ig-row"><b>' + esc(fd.label) + ' <span class="hint">（派生）</span></b><span>' + esc(fd.from(obj) ? '是' : '否') + '</span></div>');
            return;
          }
          if (v === undefined) return;
          /* 2026-10-06 Phase 4：详情卡与表单**同一套口径**（原来这里把 `n/a` 也显示成「❌仅存」，
             同一个字段在两处说法不一样）。n/a = 不参与判定（透传/说明书字段），off 才是「写了不生效」。 */
          const tag = fd.engine === 'partial' ? '⚠近似' : (fd.engine === 'n/a' ? '— 不参与判定' : '❌仅存');
          rows.push('<div class="ig-row"><b>' + esc(fd.label) + (fd.engine !== 'on' ? ' <span class="hint">' + tag + '</span>' : '') + '</b><span>' + esc(valueText(v, fd)) + '</span></div>');
        });
      })(g.fields, '');
      if (rows.length) html += '<div class="db-fields"><div class="cardtitle" style="font-size:13px">' + esc(g.label) + '</div>' + rows.join('') + '</div>';
    });
    const rest = Object.keys(obj).filter(k => !shown[k] && k !== 'mod' && k !== 'pack' && k !== 'createdAt' && k !== 'updatedAt');
    if (rest.length) html += '<div class="db-fields"><div class="cardtitle" style="font-size:13px">其他字段</div>' +
      rest.map(k => '<div class="ig-row"><b>' + esc(k) + '</b><span>' + esc(valueText(obj[k])) + '</span></div>').join('') + '</div>';
    return html;
  }
  /** 「📦 移动到…」的**面板内选择器**（2026-10-02 A2：替掉 `window.prompt`——
      那个是临时手段：多人/移动端上浏览器可能直接屏蔽 prompt，而且用户**看不见**每个集合里各有多少条、
      也不知道"未归类"这一项存在。现在它就在详情栏里，一行一个集合（跨库列出）。 */
  function movePickHtml(kind) {
    const id = packUi(kind).moving;
    const rec = MD.findMod(kind, id) || {};
    const curPack = rec.pack || '';
    const kindNames = MD.KINDS || ['monster', 'item', 'spell'];
    const rows = MD.allPacks().map(p => {
      const c = MD.packCounts(p.id);
      const detail = kindNames.filter(k => c[k]).map(k => (MD.KIND_CN[k] || k) + ' ' + c[k]).join(' · ') || '空集合';
      return '<div class="db-row' + (curPack === p.id ? ' on' : '') + '" data-act="db-move-ok" data-id="' + esc(p.id) + '">' +
        '🧩 <b class="db-name">' + esc(p.name) + '</b> <span class="hint">' + esc(detail) + '</span>' +
        (curPack === p.id ? ' <span class="selnote">当前</span>' : '') + '</div>';
    }).join('');
    return '<div class="cardtitle db-title"><span class="db-title-name">📦 把《' + esc(rec.name || id) + '》移动到…</span> <span class="hint">' + esc(id) + '</span></div>' +
      '<div class="pvtext">一个 MOD = 一整套（可以同时装怪 / 物 / 法）——移动只改归属，条目本身不动。</div>' +
      '<div class="src-list db-rows">' + rows +
      '<div class="db-row' + (curPack ? '' : ' on') + '" data-act="db-move-ok" data-id="">📦 <b class="db-name">未归类</b> <span class="hint">不属于任何 MOD 集合</span></div>' +
      (rows ? '' : '') + '</div>' +
      '<div class="db-acts"><button class="pvbtn" data-act="db-move-cancel">取消</button></div>';
  }
  /** 详情**内容**（不含 .db-detail 外壳）—— 点列表时只换这块，列表 DOM 不动（滚动条不跳，用户第 1 条） */
  /** W5-16：SRD 包条目的只读详情（字段名与官方全库不同，单独渲染）。 */
  function srdDetailHtml(kind, row) {
    const x = row.ref || {};
    const keys = kind === 'monster'
      ? [['type', '类型'], ['size', '体型'], ['ac', 'AC'], ['hp', 'HP'], ['speed', '速度'], ['str', '力量'], ['dex', '敏捷'], ['con', '体质'], ['int', '智力'], ['wis', '感知'], ['cha', '魅力']]
      : (kind === 'spell'
        ? [['level', '环级'], ['school', '学派'], ['time', '施法时间'], ['range', '距离'], ['components', '成分'], ['duration', '持续时间'], ['entries', '描述']]
        : [['type', '类型'], ['rarity', '稀有度'], ['reqAttune', '同调'], ['weight', '重量'], ['entries', '描述']]);
    const val = v => v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
    return '<div class="cardtitle db-title"><span class="db-title-name">' + esc(x.name || '') + '</span> <span class="badge green">SRD 5.1</span> <span class="hint">' + esc(x.ENG_name || '') + '</span></div>' +
      '<div class="db-acts"><span class="selnote">📦 来自 SRD 5.1 包（CC-BY-4.0）：只读，不进入游戏全库。</span></div>' +
      keys.filter(k => x[k[0]] != null).map(k => '<div class="ig-row"><b>' + esc(k[1]) + '</b><span>' + esc(val(x[k[0]])) + '</span></div>').join('');
  }
  function detailInner(kind) {
    if (packUi(kind).moving) return movePickHtml(kind);   // 正在"移动到…"：详情栏换成集合选择器
    const row = curRow(kind);
    const id = row ? row.id : cur(kind);
    if (!row) return '<div class="db-detail-empty pvtext">左侧选一条 → 这里显示它的全部字段。</div>';
    if (row.__srd) return srdDetailHtml(kind, row);
    const obj = row.ref || {};
    const refs = row.mod ? [] : MD.refInfo(kind, id);
    /* 2026-10-10 片 5：动作/能力还要看"**被哪些怪用**"——改一条模板的影响半径，面板上要能一眼看出。 */
    const usedBy = (kind === 'action' || kind === 'ability') ? MD.usedBy(kind, id) : [];
    const pack = row.mod ? MD.findPack(row.pack) : null;
    let acts = '';
    if (row.mod && !MOD_ON) {
      acts = '<span class="selnote">🔒 MOD 支持已下线：旧条目只读展示，不再提供编辑/删除/导入入口。</span>';
    } else if (row.mod) {
      acts = '<button class="pvbtn primary" data-act="db-edit" data-id="' + esc(id) + '">✎ 编辑</button>' +
        '<button class="pvbtn" data-act="db-copy" data-id="' + esc(id) + '">⧉ 复制为 MOD</button>' +
        '<button class="pvbtn" data-act="db-move" data-id="' + esc(id) + '">📦 移动到…</button>' +
        '<button class="pvbtn danger" data-act="db-del" data-id="' + esc(id) + '">🗑 删除</button>' +
        (kind === 'spell' ? '<button class="pvbtn" data-act="db-toggle" data-id="' + esc(id) + '">' + (row.enabled === false ? '▶ 启用' : '⏸ 停用') + '</button>' : '');
    } else if (row.ref && row.ref.fromModSpell) {
      /* 派生卷轴：入口在**法术**那边（改名/改环级都会同步过来，删法术/停用它就消失）。
         这里给"为什么没有编辑按钮"的说明，而不是硬塞一个复制入口——复制出来的卷轴没有法术支撑，
         玩家买到手也用不了（\`scroll.skill\` 指向的是一条并不存在的技能）。 */
      const sp = (OD.SKILLS || {})[row.ref.fromModSpell] || {};
      acts = MOD_ON
        ? '<span class="selnote">🔗 这张卷轴由 MOD 法术《' + esc(sp.name || row.ref.fromModSpell) +
          '》<b>自动派生</b>：改法术（名字 / 环级）它就跟着变，删法术或停用它它就消失——' +
          '所以这里没有编辑/删除入口（要改就回「✨ 法术」栏改那条 MOD 法术）。</span>'
        : '<span class="selnote">🔗 这张卷轴由已下线的 MOD 法术派生，只读展示。</span>';
    } else {
      acts = (MOD_ON
        ? '<button class="pvbtn primary" data-act="db-copy" data-id="' + esc(id) + '" title="基于官方数值造你自己的版本（必须改名；官方那条不受影响）">⧉ 复制为 MOD（基于官方数值）</button>'
        : '') +
        '<span class="selnote">🔒 官方条目只读：索引数据一个字节都不会被改动</span>';
    }
    const art = (kind === 'monster' && OD.art && OD.art.html)
      ? OD.art.html('monsterArt', row.id, { cls: 'db-art', alt: row.name, emoji: (row.ref && row.ref.avatar) || '👹' })
      : '';
    const fxTag = (kind === 'spell')
      ? ((OD.spellFxTag && OD.spellFxTag.tagFor) ? OD.spellFxTag.tagFor(row)
        : ((row.ref && Array.isArray(row.ref.tags)) ? row.ref.tags.find(t => ['force', 'fire', 'cold', 'electric', 'radiant', 'necrotic', 'poison'].includes(t)) : ''))
      : '';
    return '<div class="cardtitle db-title">' + (kind === 'item' ? itemIcon(row) + ' ' : (kind === 'spell' ? spellIcon(row) + ' ' : '')) + '<span class="db-title-name">' + esc(row.name) + '</span> ' + badge(row, false, kind) + ' <span class="hint">' + esc(row.id) + '</span></div>' +
      (art ? '<div class="db-artwrap">' + art + '</div>' : '') +
      (fxTag ? '<div class="db-fxrow"><button class="pvbtn" data-act="db-fx" data-tag="' + esc(fxTag) + '">▶ 预览特效（' + esc(fxTag) + '）</button><div id="dbFxStage" class="db-fxstage"><span class="db-fxstage-empty">点左侧播放</span></div></div>' : '') +
      (row.mod ? '<div class="db-packline">所属 MOD 集合：' + (pack ? ('<b>' + esc(pack.name) + '</b>') : '<span class="hint">（未归类）</span>') + '</div>' : '') +
      '<div class="db-acts">' + acts + '</div>' +
      (refs.length ? '<div class="pvtext">被 ' + refs.length + ' 本书引用：' + esc(refs.join('、')) + '</div>' : '') +
      (usedBy.length
        ? '<div class="pvtext">被 <b>' + usedBy.length + '</b> 只怪引用：' + esc(usedBy.slice(0, 14).map(x => x.name).join('、')) +
          (usedBy.length > 14 ? ' …（共 ' + usedBy.length + ' 只）' : '') + '</div>'
        : (kind === 'action' || kind === 'ability' ? '<div class="pvtext hint">暂时没有怪物引用这条（改它不会影响任何怪）</div>' : '')) +
      detailFields(kind, obj) + metaRows(kind, id);
  }
  function detailHtml(kind) { return '<div class="db-detail card">' + detailInner(kind) + '</div>'; }
  /* ⚠⚠ 2026-09-30 真机 bug（用户第 1 条：「怪物、物品、法术的导航栏按钮点击没作用」）：
     这里原来**只有一个** secElId(kind)（库名 → 宿主 id），而 renderCurrent() 是拿**栏位名**（Phb/Mon/Spell/Item）去调的
     ⇒ 拼出 dbSecundefined ⇒ $() 返回 null ⇒ **栏位显示状态（.gone）从来没被切换过**。
     ⚠ 2026-10-06 改版后**宿主只剩两个**（只读区一个、MOD 区一个；库之间切换只换内容不换宿主）——
     映射表写死三行，比「栏位名拼字符串」更不容易漂。 */
  const SEC_HOST = { Phb: 'dbSecPhb', Official: 'dbSecOfficial' };
  if (MOD_ON) SEC_HOST.Mod = 'dbSecMod';
  const secHost = s => $(SEC_HOST[s] || '');        // 栏位名 Phb/Official/Mod → 宿主元素
  /** 当前库的内容该画进哪个宿主（玩家手册区没有库宿主 ⇒ null） */
  const hostNow = () => sec === 'Phb' ? null : secHost(sec);
  function dbBodyHtml(kind) {
    /* 只读区：怪 / 物 / 法共用同一个宿主 + 同一套三栏，只是左栏换成「官方三个库」的入口 */
    if (sec === 'Official') return '<div class="db-grid">' + toolbarHtml(kind) + '<div class="db-cols3">' + offListHtml(kind) + listHtml(kind) + detailHtml(kind) + '</div></div>';
    return (edit.on && edit.kind === kind) ? editHtml(kind)
      : '<div class="db-grid">' + toolbarHtml(kind) + '<div class="db-cols3">' + srcListHtml(kind) + listHtml(kind) + detailHtml(kind) + '</div></div>';
  }
  /** 全量重画（保留三栏各自的滚动位置——重画后 scrollTop 会被浏览器清零，用户第 1 条就是嫌它跳） */
  function renderDb(kind) {
    const host = hostNow();
    if (!host) return;
    const SELS = ['', '.db-rows', '.db-detail', '.db-src'];
    const tops = {};
    if (host.querySelector) SELS.forEach(sel => { const el = sel ? host.querySelector(sel) : host; if (el) tops[sel] = el.scrollTop || 0; });
    ensureCur(kind);
    host.innerHTML = dbBodyHtml(kind);
    if (host.querySelector) SELS.forEach(sel => {
      if (!tops[sel]) return;
      const el = sel ? host.querySelector(sel) : host;
      if (el && el.scrollTop !== undefined) el.scrollTop = tops[sel];
    });
  }
  /** 只重画「列表 + 详情」两栏（不动工具栏与来源栏）——搜索/筛选用它，输入框因此不会被重建。
      ⚠ 2026-10-01 用户第 3 条「搜索框点选不了、输入不了」的真根因就是原来**每次点击都整块重渲染**。 */
  function repaintCols(kind) {
    const host = hostNow();
    if (!host || !host.querySelector) { renderDb(kind); return; }
    const cols = host.querySelector('.db-cols3');
    if (!cols) { renderDb(kind); return; }
    ensureCur(kind);
    cols.innerHTML = (sec === 'Official' ? offListHtml(kind) : srcListHtml(kind)) + listHtml(kind) + detailHtml(kind);
  }
  /** 点列表某一条：**列表 DOM 一动不动**（只切 .on），只换详情 ⇒ 滚动条留在原地 */
  function paintPick(kind) {
    const host = hostNow();
    if (!host || !host.querySelectorAll) { renderDb(kind); return; }
    const rows = host.querySelectorAll('.db-row');
    Array.prototype.forEach.call(rows, r => {
      if (!r || !r.classList) return;
      const on = r.getAttribute && r.getAttribute('data-id') === cur(kind);
      r.classList.toggle('on', !!on);
    });
    const det = host.querySelector('.db-detail');
    if (det) { det.innerHTML = detailInner(kind); return; }
    renderDb(kind);
  }

  /* ============================================================
     三、表单（**由字段模型驱动渲染**，支持条件暴露/动态选项）+ 原始 JSON 页签
     ============================================================ */
  const inputId = p => 'dbf_' + p.replace(/[^A-Za-z0-9]/g, '_');
  /* `n/a`（不参与判定：透传 / 固定只读 / 只服务车卡）与「没实现」是两回事 —— 文案分开，别吓人。 */
  function engTag(fd) { return fd.engine !== 'on' ? ' <span class="hint">' + (fd.engine === 'partial' ? '⚠近似' : (fd.engine === 'n/a' ? '— 不参与判定' : '❌引擎未实现（仅存）')) + '</span>' : ''; }
  function optsHtml(fd, val, rec, emptyLabel) {
    const head = fd.req ? '' : '<option value="">' + (emptyLabel || '（空）') + '</option>';
    return head + MD.optPairs(MD.optsOf(fd, rec)).map(o => {
      return '<option value="' + esc(o.v) + '"' + (String(val) === String(o.v) ? ' selected' : '') + '>' + esc(o.t) + '</option>';
    }).join('');
  }
  /** tags 控件：文本输入（可自由写）+ 下拉「＋ 选择…」追加 + 现值芯片（点 ✕ 删）。
      ⚠ 下拉与芯片都**不重渲染**（直接改输入框的值）——否则表单会跳回顶部、未保存的手填内容也会丢。 */
  function tagsHtml(fd, path, val, rec) {
    const list = MD.optPairs(MD.optsOf(fd, rec));
    const cur2 = Array.isArray(val) ? val : (val ? [val] : []);
    /* ⚠⚠ 芯片的 ✕ **绝不能带 data-path**（2026-10-01 无头浏览器探针抓到）：
       collectFrom 扫的是 [data-path]，芯片也带的话会被当成控件读成空串 ⇒
       保存时把 tags 整个删掉（复制官方法术 → 保存 → 元素标签/地形标签全丢）。
       这是 data-row 撞名（+4 行）的同一类坑：**同一条路径只能有一个控件带 data-path**。 */
    const chips = cur2.map(v => '<span class="db-chip">' + esc(v) + '<b class="db-x" data-act="tag-del" data-tpath="' + esc(path) + '" data-v="' + esc(v) + '">✕</b></span>').join('');
    return '<div class="db-tagbox">' +
      '<input type="text" data-path="' + esc(path) + '" value="' + esc(cur2.join(',')) + '" placeholder="逗号分隔">' +
      (list.length ? '<select class="db-tagadd" data-tagadd="' + esc(path) + '"><option value="">＋ 选择…</option>' +
        list.map(o => '<option value="' + esc(o.v) + '">' + esc(o.t) + '</option>').join('') + '</select>' : '') +
      (chips ? '<div class="db-chips">' + chips + '</div>' : '') +
      '</div>';
  }
  function fieldHtml(fd, path, val, rec) {
    const hint = fd.note ? '<span class="selnote">' + esc(fd.note) + '</span>' : '';
    let ctrl = '';
    if (fd.type === 'bool') ctrl = '<label class="radio"><input type="checkbox" data-path="' + esc(path) + '"' + (val ? ' checked' : '') + '> 开</label>';
    else if (fd.type === 'num') ctrl = '<input type="number" data-path="' + esc(path) + '" value="' + (val == null ? '' : esc(val)) + '">';
    else if (fd.type === 'json') ctrl = '<textarea data-path="' + esc(path) + '" rows="3" placeholder="JSON">' + esc(val == null ? '' : JSON.stringify(val, null, 1)) + '</textarea>';
    else if (fd.type === 'textarea') ctrl = '<textarea data-path="' + esc(path) + '" rows="3">' + esc(val || '') + '</textarea>';
    else if (fd.type === 'enum') ctrl = '<select data-path="' + esc(path) + '">' + optsHtml(fd, val, rec) + '</select>';
    else if (fd.type === 'multi') {
      const arr = (Array.isArray(val) ? val : (val ? [val] : [])).map(String);
      ctrl = '<select multiple size="4" class="db-multi" data-path="' + esc(path) + '">' +
        MD.optPairs(MD.optsOf(fd, rec)).map(o => '<option value="' + esc(o.v) + '"' + (arr.indexOf(String(o.v)) >= 0 ? ' selected' : '') + '>' + esc(o.t) + '</option>').join('') + '</select>';
    }
    else if (fd.type === 'tags') ctrl = tagsHtml(fd, path, val, rec);
    else if (fd.type === 'color') ctrl = '<input type="color" data-path="' + esc(path) + '" value="' + esc(val || '#ffffff') + '">';
    else if (fd.type === 'fixed') ctrl = '<span class="db-ro" data-fixed="' + esc(path) + '">' + esc(fd.value) + '</span><input type="hidden" data-path="' + esc(path) + '" value="' + esc(fd.value) + '">';
    else if (fd.type === 'derived') ctrl = '<span class="db-ro">' + ((typeof fd.from === 'function' && fd.from(rec || {})) ? '是' : '否') + '</span>';
    else ctrl = '<input type="text" data-path="' + esc(path) + '" value="' + esc(val == null ? '' : val) + '">';
    return '<div class="selrow db-row-f"><label>' + esc(fd.label) + engTag(fd) + '</label><div class="ctrl">' + ctrl + hint + '</div></div>';
  }
  /** 可增删的重复行：每一行是一个小表单（＋ 加一行 / 🗑 删这行） */
  function rowsHtml(fd, path, arr, rec) {
    const list = Array.isArray(arr) ? arr : [];
    /* ⚠⚠ 2026-10-01 真机 + 无头浏览器探针一起抓到的**真根因**（用户第 6a 条「加一行按钮点了加 4 行」）：
       行容器原来也叫 data-row，而行里的 🗑 和标题栏的「＋ 加一行」**也带 data-row** ⇒
       collectFrom 用 [data-row="classes"] 取行时把**两个按钮也当成了行**：
       1 行 = 3 个匹配（行 + 🗑 + ＋），收集出 3 条（两条空对象）⇒ 再 push 一个 = 4 行。
       点删除同理（4 行 = 9 个匹配 ⇒ 删 1 剩 8 ⇒ 画成 8 行 + 按钮）。
       修法：行容器改用 **data-rowitem**，按钮保留 data-row（它俩本来就是"对哪一组行操作"）。 */
    const body = list.map((row, i) => '<div class="db-rowitem" data-rowitem="' + esc(path) + '" data-idx="' + i + '">' +
      fd.fields.map(sub => {
        const v = row ? row[sub.k] : undefined;
        let ctrl;
        if (sub.type === 'enum') ctrl = '<select data-f="' + esc(sub.k) + '">' + optsHtml(sub, v, row) + '</select>';
        else if (sub.type === 'bool') ctrl = '<input type="checkbox" data-f="' + esc(sub.k) + '"' + (v ? ' checked' : '') + '>';
        else if (sub.type === 'num') ctrl = '<input type="number" data-f="' + esc(sub.k) + '" value="' + (v == null ? '' : esc(v)) + '">';
        else if (sub.type === 'multi') {
          const arr2 = (Array.isArray(v) ? v : (v ? [v] : [])).map(String);
          ctrl = '<select multiple size="3" data-f="' + esc(sub.k) + '">' + MD.optPairs(sub.opts).map(o => '<option value="' + esc(o.v) + '"' + (arr2.indexOf(String(o.v)) >= 0 ? ' selected' : '') + '>' + esc(o.t) + '</option>').join('') + '</select>';
        }
        else ctrl = '<input type="text" data-f="' + esc(sub.k) + '" value="' + esc(Array.isArray(v) ? v.join(',') : (v == null ? '' : v)) + '">';
        return '<label>' + esc(sub.label) + '</label>' + ctrl;
      }).join('') +
      '<button class="pvbtn danger" data-act="row-del" data-row="' + esc(path) + '" data-idx="' + i + '">🗑</button></div>').join('');
    return '<div class="db-rows-edit" data-rows="' + esc(path) + '"><div class="cardtitle" style="font-size:13px">' + esc(fd.label) +
      ' <button class="pvbtn" data-act="row-add" data-row="' + esc(path) + '">＋ 加一行</button>' + engTag(fd) + '</div>' +
      (body || '<div class="selnote">（暂无）</div>') + '</div>';
  }
  /** 子块（可嵌套：appliesTo.attrRules / onKill.summon / groundFx.save …） */
  function subHtml(fd, path, rec) {
    if (!MD.fieldVisible(fd, rec)) return '';
    const rows = [];
    (fd.fields || []).forEach(sf => {
      const dotted = sf.k.indexOf('.') >= 0;
      const sp = dotted ? sf.k : (path + '.' + sf.k);
      if (sf.type === 'sub') { rows.push(subHtml(sf, sp, rec)); return; }
      if (sf.type === 'rows') { rows.push(rowsHtml(sf, sp, MD.getPath(rec, sp + '[]'), rec)); return; }
      if (!MD.fieldVisible(sf, rec)) return;
      rows.push(fieldHtml(sf, sp, MD.getPath(rec, sp), rec));
    });
    if (!rows.length) return '';
    return '<div class="db-sub"><div class="cardtitle" style="font-size:12px">' + esc(fd.label) + engTag(fd) + '</div>' + rows.join('') + '</div>';
  }
  /** 当前条件下**会渲染出来的字段路径**（条件暴露的签名）——
      表单里改一个开关（如 AOE 形状 / 判定方式）后，用它判断"要不要重画表单"。
      不重画就绝不重画：否则用户每打一个字都跳回顶部（用户第 1/3 条的同类毛病）。 */
  function visiblePaths(kind, rec) {
    const out = [];
    const walk = (fields, prefix) => fields.forEach(fd => {
      if (!MD.fieldVisible(fd, rec)) return;
      const p = fd.k.indexOf('.') >= 0 ? fd.k : (prefix + fd.k);
      out.push(p);
      if (fd.type === 'sub') walk(fd.fields, p + '.');
      else if (fd.type === 'rows') { out.push(p + '[]'); walk(fd.fields, p + '[].'); }
    });
    MD.model(kind).forEach(g => walk(g.fields, ''));
    return out;
  }
  function editHtml(kind) {
    const rec = edit.rec || {};
    const pack = MD.findPack(rec.pack);
    const head = '<div class="cardtitle">' + (edit.isNew ? '＋ 新建' : '✎ 编辑') + (MD.KIND_CN[kind] || '') +
      ' <span class="hint">' + (pack ? ('MOD 集合：' + esc(pack.name)) : 'MOD') + '</span></div>' +
      '<div class="db-acts">' +
      '<button class="pvbtn' + (edit.tab === 'form' ? ' on' : '') + '" data-act="db-tab" data-tab="form">表单</button>' +
      '<button class="pvbtn' + (edit.tab === 'json' ? ' on' : '') + '" data-act="db-tab" data-tab="json">原始 JSON</button>' +
      '<button class="pvbtn primary" data-act="db-save">💾 保存</button>' +
      '<button class="pvbtn" data-act="db-cancel">✕ 取消</button>' +
      (edit.isNew ? '' : '<button class="pvbtn danger" data-act="db-del" data-id="' + esc(rec.id) + '">🗑 删除</button>') +
      '</div>';
    if (edit.tab === 'json') {
      return '<div class="db-edit card">' + head + '<textarea class="db-json" data-act="db-json" rows="26">' + esc(JSON.stringify(rec, null, 2)) + '</textarea>' +
        '<div class="selnote">原始 JSON 页签与表单<b>同源</b>：这里能写任何冷门字段（表单没做到时用它兜底）。保存前会解析校验。</div></div>';
    }
    edit.sig = visiblePaths(kind, rec).join(',');   // 记下这一版表单的字段集合（onInput 用它判断要不要重画）
    return '<div class="db-edit card">' + head + MD.model(kind).map(g => {
      const rows = [];
      g.fields.forEach(fd => {
        if (!MD.fieldVisible(fd, rec)) return;      // 条件暴露：不满足就不渲染（值保留在 rec 里，不会丢）
        if (fd.type === 'rows') { rows.push(rowsHtml(fd, fd.k, MD.getPath(rec, fd.k + '[]'), rec)); return; }
        if (fd.type === 'sub') { rows.push(subHtml(fd, fd.k, rec)); return; }
        rows.push(fieldHtml(fd, fd.k, MD.getPath(rec, fd.k), rec));
      });
      if (!rows.length) return '';
      return '<div class="db-fields"><div class="cardtitle" style="font-size:13px">' + esc(g.label) +
        (g.hint ? ' <span class="hint">' + esc(g.hint) + '</span>' : '') + '</div>' + rows.join('') + '</div>';
    }).join('') + '</div>';
  }
  /** 表单 → 记录（纯函数：只看传入的 DOM 根；无 DOM 时原样返回） */
  function collectFrom(kind, root) {
    const rec = JSON.parse(JSON.stringify(edit.rec || {}));
    if (!root || !root.querySelectorAll) return rec;
    const P = MD.paths(kind);
    const readMulti = el => {
      if (el.selectedOptions && el.selectedOptions.length !== undefined) {
        const out = [];
        Array.prototype.forEach.call(el.selectedOptions, o => out.push(o.value));
        if (out.length) return out;
      }
      return String(el.value || '').split(/[,，\s]+/).filter(Boolean);
    };
    /* 原始记录（判 bool 用）：勾选框**没勾且原本没有这个键** ⇒ 什么都不写。
       2026-10-01 探针实测：无条件写 false 会凭空造出容器（groundFx.save={nauseate:false} 这种），
       而引擎判的是 if (fx.save) —— 幻影容器会让"灼烧地面"突然开始做豁免。 */
    const origRec = JSON.parse(JSON.stringify(edit.rec || {}));
    const boolVal = (checked, raw) => {
      if (checked) return raw ? raw : (raw === 0 ? 1 : true);
      if (raw === undefined) return undefined;
      return raw ? (raw === 1 ? 0 : false) : raw;
    };
    Array.prototype.forEach.call(root.querySelectorAll('[data-path]'), el => {
      const path = el.getAttribute('data-path');
      const fd = P[path] || {};
      if (fd.type === 'derived') return;          // 派生字段只读，不回收
      let v;
      if (fd.type === 'bool') v = boolVal(!!el.checked, MD.getPath(origRec, path));
      else if (fd.type === 'num') v = el.value === '' ? undefined : Number(el.value);
      else if (fd.type === 'tags') v = String(el.value || '').split(/[,，\s]+/).filter(Boolean);
      else if (fd.type === 'multi') v = readMulti(el);
      else if (fd.type === 'json') { if (!String(el.value || '').trim()) v = undefined; else v = JSON.parse(el.value); }
      else if (fd.type === 'fixed') v = fd.value;
      else v = el.value;
      if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) deleteAt(rec, path);
      else MD.setPath(rec, path, v);
    });
    /* 重复行：按 data-row 分组重建数组 */
    const rowKeys = {};
    Object.keys(P).forEach(p => { if (p.indexOf('[]') >= 0) rowKeys[p.split('[]')[0]] = 1; });
    Object.keys(rowKeys).forEach(rk => {
      /* ⚠ 2026-09-30 冒烟测试抓到的真 bug：表单里**没有这一组行**时（原始 JSON 页签、或该组未渲染），
         原来会 delete rec[rk] —— 把 classes / actions / applyEffects 整组清空。
         现在：没有容器就**保留原值**，只重建真正渲染出来的组。 */
      const wrap = root.querySelector('[data-rows="' + rk + '"]');
      if (!wrap) return;
      const items = root.querySelectorAll('[data-rowitem="' + rk + '"]');
      const arr = [];
      const origArr = Array.isArray(origRec[rk]) ? origRec[rk] : [];
      Array.prototype.forEach.call(items, (item, rowIdx) => {
        const o = {};
        const origRow = origArr[rowIdx] || {};
        Array.prototype.forEach.call(item.querySelectorAll('[data-f]'), inp => {
          const f = inp.getAttribute('data-f');
          const fd = P[rk + '[].' + f] || {};
          let v = inp.type === 'checkbox' ? boolVal(!!inp.checked, origRow[f]) : inp.value;
          if (inp.type === 'number') v = inp.value === '' ? undefined : Number(inp.value);
          if (fd.type === 'multi') v = readMulti(inp);
          else if (fd.type === 'tags') v = String(v || '').split(/[,，\s]+/).filter(Boolean);
          if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) return;
          o[f] = v;
        });
        arr.push(o);
      });
      if (arr.length) rec[rk] = arr; else delete rec[rk];
    });
    return rec;
  }
  function deleteAt(obj, path) {
    const parts = String(path).split('.');
    let cur2 = obj;
    for (let i = 0; i < parts.length - 1; i++) { if (cur2[parts[i]] == null) return; cur2 = cur2[parts[i]]; }
    delete cur2[parts[parts.length - 1]];
  }

  /* ============================================================
     四、动作：保存 / 复制 / 删除 / 启停 / MOD 集合 + 事件委托
     ============================================================ */
  /* 表单/收集的 DOM 根 = **当前区的宿主**（只读区没有表单；改只会在 MOD 区发生）。
     ⚠ 签名保留 kind 只为不惊动一堆调用点：宿主已经与库解耦（一个区一个宿主）。 */
  function hostOf(kind) { return hostNow(); }
  function save(kind, root) {
    let rec;
    try { rec = collectFrom(kind, root); } catch (e) { OD.ui.toast('保存失败：' + e.message, 'warn'); return false; }
    if (edit.tab === 'json' && root && root.querySelector) {
      const ta = root.querySelector('[data-act="db-json"]');
      if (ta) { try { rec = JSON.parse(ta.value); } catch (e) { OD.ui.toast('JSON 解析失败：' + e.message, 'warn'); return false; } }
    }
    rec.mod = true;
    rec.updatedAt = new Date().toISOString();
    /* 2026-10-02 gr208：**存盘前先 derive**——派生字段（如法术的引擎环级 `level`、豁免 `save.stat`）原来
       要等 `applyOne` 才补，而 `saveMod` 是**先克隆再写盘**的 ⇒ 存盘那份留着表单原值（实测：新建法术填 3 环、
       存进去的 `level` 还是表单默认的 1），面板详情显示 1 环、引擎按 3 环跑（卷轴定价也跟着错）。
       在这里 derive 一次，**存盘那份 = 运行时那份**（applyOne 里那次是幂等的）。 */
    MD.derive(kind, rec);
    const v = MD.validate(kind, rec, { selfId: edit.isNew ? '' : (edit.rec && edit.rec.id) });
    if (!v.ok) { notice = '⚠ 保存被拒：' + v.errors.join('；'); OD.ui.toast('保存被拒：' + v.errors[0], 'warn'); renderCurrent(); return false; }
    const wrt = OD.store.saveMod(kind, rec);
    if (!wrt.ok) {
      notice = '⚠ 写盘失败（' + (wrt.reason || 'error') + '）：存储可能已满（MOD 已占 ' + OD.store.modUsageKB() + ' KB）——删掉一些 MOD 或旧存档再试';
      OD.ui.toast('写盘失败：存储可能已满', 'warn');
      renderCurrent();
      return false;
    }
    /* 就地生效：存盘那份 = 运行时那份（不重建对象，沿用 gr134 的教训） */
    const live = MD.findMod(kind, rec.id) || rec;
    Object.assign(live, rec);
    MD.applyOne(kind, live);
    ui[uiKey(kind)].cur = rec.id;
    notice = '✅ 已保存 MOD：' + rec.name + (v.warns.length ? '（' + v.warns.join('；') + '）' : '');
    edit.on = false; edit.rec = null;
    renderCurrent();
    return true;
  }
  /** 没选集合时给一个兜底集合：有就用第一个，没有就现建一个（⧉ 复制官方条目永远有地方去） */
  function packForNew(kind) {
    const pid = curPackId(kind);
    if (pid && MD.findPack(pid)) return pid;
    const packs = MD.packs(kind);
    if (packs.length) return packs[0].id;
    return MD.newPack(kind, '我的 ' + (MD.KIND_CN[kind] || '') + ' MOD').id;
  }
  /** ⧉ 复制官方条目（或某个 MOD）为新的 MOD 草稿 —— 走的就是模型（表达力闭合的同一条路径） */
  function copyOfficial(kind, id) {
    const src = MD.list(kind).find(r => r.id === id);
    if (!src || !src.ref) return false;
    const packId = src.mod ? (src.pack || packForNew(kind)) : packForNew(kind);
    const rec = Object.assign(MD.formDefaults(kind, packId), MD.copyThroughModel(kind, src.ref));
    rec.id = MD.nextId(kind);
    rec.mod = true;
    rec.pack = packId;
    rec.createdAt = new Date().toISOString();
    rec.name = String(src.name || src.id) + '（MOD）';
    if (kind === 'spell') rec.enabled = !!(src.ref ? src.ref.enabled !== false : true);
    /* ⚠ formDefaults 里那套 DSL 默认值（kind:'attack' / mode:'point' / sustained:false）必须**先清掉**，
       让官方字段自己反推（火球术 = 豁免型、魔法飞弹 = 自动命中）——
       否则一保存，derive() 就按 attack 把官方的 save 块删了（2026-10-01 探针实测）。 */
    delete rec.kind; delete rec.mode; delete rec.sustained; delete rec.durationRounds;
    MD.normalize(kind, rec);
    edit.on = true; edit.kind = kind; edit.rec = rec; edit.isNew = true; edit.tab = 'form';
    const pk = MD.findPack(packId);
    notice = '⧉ 已按《' + src.name + '》的**全部字段**建了一份 MOD 草稿（' + Object.keys(MD.paths(kind)).length + ' 个字段位，归入「' + ((pk && pk.name) || '未归类') + '」）——改名后才能保存；官方那条不受影响。';
    /* ⚠ 不能走 showSection()：它会清掉 edit.on，草稿当场失效（2026-09-30 冒烟测试抓到）
       ⚠ 2026-10-06 改版：**草稿一定属于 MOD 区**（只读区没有编辑入口）⇒ 直接切到 MOD 区 + 那一库。 */
    sec = 'Mod'; modKind = kind;
    ui[uiKey(kind)].src = srcKey(kind, packId);
    renderCurrent();
    return true;
  }
  function del(kind, id) {
    const rec = MD.findMod(kind, id);
    if (!rec) return false;
    const refs = MD.refInfo(kind, id);
    OD.ui.confirmDlg('删除 MOD', '删除《' + rec.name + '》？' + (refs.length ? '　⚠ 它被 ' + refs.length + ' 本书引用：' + refs.join('、') : ''), function () {
      OD.store.deleteMod(kind, id);
      MD.removeOne(kind, id);
      if (ui[uiKey(kind)].cur === id) ui[uiKey(kind)].cur = '';
      notice = '🗑 已删除 MOD：' + rec.name;
      edit.on = false; edit.rec = null;
      renderCurrent();
    }, '删除');
    return true;
  }
  function delPack(kind, packId) {
    const pack = MD.findPack(packId);
    if (!pack) return false;
    /* 2026-10-02 A2：集合**跨库** ⇒ 统计与清理都要走三个库（只数本库 = 提示里少报条目，
       删完才发现别的库还有残留）。 */
    const KINDS = ['monster', 'item', 'spell'];
    const cnt = MD.packCounts(packId);
    const total = cnt.monster + cnt.item + cnt.spell;
    const mix = KINDS.filter(k => cnt[k]).map(k => (MD.KIND_CN[k] || k) + ' ' + cnt[k]).join(' / ');
    const allRecs = KINDS.reduce((a, k) => a.concat(MD.recordsOfPack(k, packId)), []);
    const refs = MD.packRefInfo(packId);
    OD.ui.confirmDlg('删除 MOD 集合',
      '删除 MOD 集合《' + pack.name + '》？' + (total ? '　⚠ 里面的 ' + total + ' 条也会一起删掉（' + mix + '）：' +
        allRecs.slice(0, 6).map(r => r.name).join('、') + (allRecs.length > 6 ? '…' : '') : '（空集合）') +
      (refs.length ? '　⚠ 被 ' + refs.length + ' 本书按 MOD 勾选引用：' + refs.join('、') : ''),
      function () {
        const n = MD.deletePack(kind, packId);
        KINDS.forEach(k => {
          if (ui[uiKey(k)].src === srcKey(k, packId)) ui[uiKey(k)].src = 'official';
          if (ui[uiKey(k)].cur && !MD.findMod(k, ui[uiKey(k)].cur)) ui[uiKey(k)].cur = '';
        });
        notice = '🗑 已删除 MOD 集合《' + pack.name + '》（连同 ' + n + ' 条条目）';
        edit.on = false; edit.rec = null;
        renderCurrent();
      }, '删除整个 MOD');
    return true;
  }
  /** 把一条 MOD 挪到另一个集合（集合模型必备：先建错地方要能搬）。
      `packId` 传 `''` = 移出所有集合（「📦 未归类」那一项）——2026-10-02 A2 起支持。 */
  function moveTo(kind, id, packId) {
    const rec = MD.findMod(kind, id);
    if (!rec) return false;
    const pid = String(packId == null ? '' : packId);
    const pack = pid ? MD.findPack(pid) : null;
    if (pid && !pack) return false;
    rec.pack = pid;
    rec.updatedAt = new Date().toISOString();
    OD.store.saveMod(kind, rec);
    MD.applyOne(kind, rec);
    /* 移动后当前来源栏若已选中的是"原来的集合" ⇒ 条目会当场从列表里消失；切到目标集合更符合直觉 */
    if (ui[uiKey(kind)].src.indexOf('pack:') === 0) ui[uiKey(kind)].src = srcKey(kind, pid);
    notice = '📦 《' + rec.name + '》已移动到「' + (pack ? pack.name : '未归类') + '」';
    renderCurrent();
    return true;
  }
  function toggle(kind, id) {
    const rec = MD.findMod(kind, id);
    if (!rec) return false;
    rec.enabled = rec.enabled === false;
    rec.updatedAt = new Date().toISOString();
    OD.store.saveMod(kind, rec);
    MD.applyOne(kind, rec);
    notice = '法术《' + rec.name + '》已' + (rec.enabled ? '启用' : '停用（从车卡 / 技能条完全摘除，条目还在）');
    renderCurrent();
    return true;
  }
  function onAct(act, el) {
    /* 当前区正在看的那一库（只读区 = offKind / MOD 区 = modKind）；编辑态下退回 edit.kind */
    const kind = curKind() || edit.kind;
    if (act === 'phb-toggle') { const k = el.getAttribute('data-key'); ui.phb.open[k] = ui.phb.open[k] === false; renderPhbKeepScroll(); return true; }
    /* 2026-10-11 用户第 3 条：点目录/标签时**别把滚动条弹回顶部**（他只换正文，没道理跳）。
       ⚠ 真机 A4 复测仍复现（第一版见 renderPhbKeepScroll 的注释）——现在统一走它。 */
    if (act === 'phb-doc') {
      ui.phb.cur = el.getAttribute('data-id');
      renderPhbKeepScroll();
      return true;
    }
    /* 只读区左栏那三行（官方怪 / 物 / 法）：**同一个入口下切库**，不换宿主、不换导航 */
    if (act === 'db-offkind') { sec = 'Official'; offKind = el.getAttribute('data-kind') || offKind; edit.on = false; renderDb(offKind); return true; }
    if (!kind) return false;
    /* MOD 区左栏：'mod' = 全部 MOD / 'pack:<id>' = 某个集合 / 'pack:' = 未归类（只读区不走这里） */
    if (act === 'db-src') {
      const s = String(el.getAttribute('data-src') || '');
      ui[uiKey(kind)].src = s === '' ? 'mod' : s;
      edit.on = false; renderDb(kind); return true;
    }
    if (act === 'db-newpack') { const st = packUi(kind); st.creating = true; renderDb(kind); return true; }
    if (act === 'db-newpack-cancel') { packUi(kind).creating = false; renderDb(kind); return true; }
    if (act === 'db-newpack-ok') {
      const host = hostOf(kind);
      const inp = host && host.querySelector ? host.querySelector('[data-newname]') : null;
      const name = String((inp && inp.value) || '').trim();
      if (!name) { OD.ui.toast('请先给 MOD 起个名字', 'warn'); return true; }
      const pack = MD.newPack(kind, name);
      const st = packUi(kind); st.creating = false;
      ui[uiKey(kind)].src = srcKey(kind, pack.id);
      notice = '🧩 已建立 MOD 集合《' + name + '》（空集合）——现在可以往里「' + (NEW_ITEM[kind] || '新建') + '」或 ⧉ 复制官方条目';
      renderDb(kind);
      return true;
    }
    if (act === 'db-pack-rename') { packUi(kind).editing = el.getAttribute('data-id'); renderDb(kind); return true; }
    if (act === 'db-pack-cancel') { packUi(kind).editing = ''; renderDb(kind); return true; }
    if (act === 'db-pack-ok') {
      const id = el.getAttribute('data-id');
      const host = hostOf(kind);
      const inp = host && host.querySelector ? host.querySelector('[data-packname="' + id + '"]') : null;
      const name = String((inp && inp.value) || '').trim();
      if (!name) { OD.ui.toast('MOD 名称不能为空', 'warn'); return true; }
      MD.renamePack(id, name);
      packUi(kind).editing = '';
      renderDb(kind);
      return true;
    }
    if (act === 'db-pack-del') { return delPack(kind, el.getAttribute('data-id')); }
    /* 📦 移动到…（2026-10-02 A2）：**面板内选择器**，不再用 window.prompt
       ——prompt 在多人/移动端可能被屏蔽，也显示不了"每个集合里有多少条"。 */
    if (act === 'db-move') {
      const id = el.getAttribute('data-id') || (edit.rec && edit.rec.id);
      if (!id || !MD.findMod(kind, id)) { OD.ui.toast('这条不是 MOD 条目（官方的不能移动）', 'warn'); return true; }
      packUi(kind).moving = id;
      paintPick(kind);
      return true;
    }
    if (act === 'db-move-ok') {
      const id = packUi(kind).moving;
      const pid = el.getAttribute('data-id') || '';
      packUi(kind).moving = '';
      if (!id) return true;
      return moveTo(kind, id, pid);
    }
    if (act === 'db-move-cancel') { packUi(kind).moving = ''; paintPick(kind); return true; }
    if (act === 'db-srd-src') { try { if (OD.srdPanel) OD.srdPanel.open(); } catch (e) {} return true; }
    if (act === 'db-srd-load') { loadSrd(kind); return true; }
    if (act === 'db-more') {
      const k = el.getAttribute('data-kind') || kind;
      const u = ui[uiKey(k)];
      if (!u) return true;
      const host = hostNow();
      const list = host && host.querySelector ? host.querySelector('.db-list') : null;
      const top = list ? (list.scrollTop || 0) : 0;
      u.limit = (Number(u.limit) || MAX_ROWS) + MAX_ROWS;
      repaintCols(k);
      const nl = host && host.querySelector ? host.querySelector('.db-list') : null;
      if (nl) nl.scrollTop = top;
      return true;
    }
    if (act === 'db-pick') {
      const id = el.getAttribute('data-id');
      ui[uiKey(kind)].cur = id; edit.on = false; paintPick(kind);
      /* W6-08：只读区选中即写可分享深链（replaceState 不触发 hashchange，不会自循环）。 */
      try {
        if (sec === 'Official' && typeof history !== 'undefined' && history.replaceState) {
          const tab = kind === 'monster' ? 'monsters' : (kind === 'spell' ? 'spells' : 'items');
          history.replaceState(null, '', '#/database?tab=' + tab + '&id=' + encodeURIComponent(id));
        }
      } catch (e) {}
      return true;
    }
    if (act === 'db-new') {
      /* ⚠ 2026-10-06 改版：只读区**根本没有**这个按钮；护住它是为了「老调用/探针直接调 onAct」也不越界 */
      if (sec !== 'Mod') { OD.ui.toast('官方数据是只读的：切到【🧩 MOD】并选一个集合才加得了条目', 'warn'); return true; }
      const pid = curPackId(kind);
      if (!pid || !MD.findPack(pid)) { OD.ui.toast('先在左边选一个 MOD 集合（或点＋新建 MOD）——MOD 条目必须属于一个集合', 'warn'); return true; }
      edit.on = true; edit.kind = kind; edit.rec = MD.formDefaults(kind, pid); edit.isNew = true; edit.tab = 'form'; renderDb(kind); return true;
    }
    if (act === 'db-edit') {
      const rec = MD.findMod(kind, el.getAttribute('data-id'));
      if (!rec) { OD.ui.toast('只有 MOD 条目能编辑（官方数据只读）', 'warn'); return true; }
      edit.on = true; edit.kind = kind;
      edit.rec = rec ? MD.normalize(kind, JSON.parse(JSON.stringify(rec))) : null;
      edit.isNew = false; edit.tab = 'form'; renderDb(kind); return true;
    }
    if (act === 'db-tab') { edit.tab = el.getAttribute('data-tab'); renderDb(kind); return true; }
    if (act === 'db-cancel') { edit.on = false; edit.rec = null; renderDb(kind); return true; }
    if (act === 'db-copy') { return copyOfficial(kind, el.getAttribute('data-id') || (edit.rec && edit.rec.id)); }
    if (act === 'db-del') { return del(kind, el.getAttribute('data-id') || (edit.rec && edit.rec.id)); }
    if (act === 'db-toggle') { return toggle(kind, el.getAttribute('data-id')); }
    if (act === 'db-fx') {
      const tag = el.getAttribute('data-tag') || 'force';
      const st = hostOf(kind) && hostOf(kind).querySelector ? hostOf(kind).querySelector('#dbFxStage') : null;
      if (st) st.innerHTML = '';
      try { if (OD.fx && OD.fx.play) OD.fx.play(tag, 110, 55, { selector: '#dbFxStage', size: 90 }); } catch (e) {}
      return true;
    }
    if (act === 'db-save') { return save(kind, hostOf(kind)); }
    if (act === 'tag-del') {
      /* 芯片 ✕：只改输入框的值 + 摘掉芯片（**不重渲染**，免得表单跳回顶部） */
      const path = el.getAttribute('data-tpath'), v = el.getAttribute('data-v');
      const host = hostOf(kind);
      const inp = host && host.querySelector ? host.querySelector('[data-path="' + path + '"]') : null;
      if (inp) inp.value = String(inp.value || '').split(/[,，\s]+/).filter(Boolean).filter(x => x !== v).join(',');
      const chip = el.parentElement;
      if (chip && chip.parentElement && chip.parentElement.removeChild) chip.parentElement.removeChild(chip);
      return true;
    }
    if (act === 'row-add' || act === 'row-del') {
      const rk = el.getAttribute('data-row');
      const rec = collectFrom(kind, hostOf(kind));
      if (!Array.isArray(rec[rk])) rec[rk] = [];
      if (act === 'row-add') rec[rk].push({}); else rec[rk].splice(+el.getAttribute('data-idx'), 1);
      edit.rec = rec; renderDb(kind);
      return true;
    }
    return false;
  }
  function onRoot(ev) {
    const t = ev && ev.target;
    if (!t || !t.getAttribute) return;
    /* ⚠ 2026-10-01 用户第 3 条的真根因：这里原来只要点到带 data-flt 的元素就 renderDb()，
       而搜索框自己也带 data-flt ⇒ **点一下就整块重渲染**，输入框当场被换掉 ⇒ 点不进去、打不了字。
       现在点击一律不动渲染；改值统一走 input/change。 */
    let el = t;
    let guard = 0;
    while (el && guard++ < 12) {
      const act = el.getAttribute && el.getAttribute('data-act');
      if (act) { onAct(act, el); return; }
      el = el.parentElement;
    }
  }
  function onInput(ev) {
    const t = ev && ev.target;
    if (!t || !t.getAttribute) return;
    /* tags 的「＋ 选择…」下拉：追加到旁边的文本输入（不重渲染） */
    const tagadd = t.getAttribute('data-tagadd');
    if (tagadd) {
      const v = String(t.value || '');
      if (!v) return;
      const box = t.parentElement;
      const inp = box && box.querySelector ? box.querySelector('[data-path="' + tagadd + '"]') : null;
      if (inp) {
        const cur2 = String(inp.value || '').split(/[,，\s]+/).filter(Boolean);
        if (cur2.indexOf(v) < 0) cur2.push(v);
        inp.value = cur2.join(',');
      }
      t.value = '';
      return;
    }
    /* 表单里的控件：先把当前表单收进 edit.rec，再看"条件暴露的字段集合"变没变 —— 变了才重画 */
    if (!t.getAttribute('data-flt') && (t.getAttribute('data-path') || t.getAttribute('data-f'))) {
      if (edit.on && edit.tab === 'form' && edit.kind) {
        try {
          const rec = collectFrom(edit.kind, hostOf(edit.kind));
          const sig = visiblePaths(edit.kind, rec).join(',');
          if (sig !== edit.sig) { edit.rec = rec; renderDb(edit.kind); } else edit.rec = rec;
        } catch (e) { /* JSON 半成品：保存时会给出解析错误，这里不打断输入 */ }
      }
      return;
    }
    const flt = t.getAttribute('data-flt');
    if (!flt) return;
    if (flt === 'phbkw') {
      ui.phb.kw = t.value;
      const host = $('dbSecPhb');
      const list = host && host.querySelector ? host.querySelector('.src-list') : null;
      if (list) list.innerHTML = phbTreeHtml((OD.PHB || {}).tree || [], 0); else renderPhb();
      return;
    }
    const kind = curKind();
    if (!kind) return;
    const f = ui[uiKey(kind)];
    if (flt === 'kw') f.kw = t.value;
    else if (t.type === 'checkbox') f[flt] = !!t.checked;
    else f[flt] = t.value;
    /* 只重画列表 + 详情两栏：工具栏里的输入框/下拉都留在原地（输入焦点不丢） */
    repaintCols(kind);
  }
  function bindOnce() {
    /* 2026-11-15：手册拆成独立面板 #panel-phb ⇒ 委托要绑**两个根**（点击/输入在哪个页都要生效）。
       root.__dbBound 只防重复 addEventListener；导航/页脚的 onclick 每次刷新重赋是幂等的。 */
    ['panel-database', 'panel-phb'].forEach(function (pid) {
      const root = $(pid);
      if (!root || root.__dbBound) return;
      root.__dbBound = true;
      if (root.addEventListener) {
        root.addEventListener('click', onRoot);
        root.addEventListener('input', onInput);
        /* select 的改动在部分浏览器只发 change（尤其多选）——两个都接，重复触发是幂等的 */
        root.addEventListener('change', onInput);
      }
    });
    const back = $('btnDbBack');
    if (back) back.onclick = function () { edit.on = false; OD.router.show('main'); };
    const pback = $('btnPhbBack');
    if (pback) pback.onclick = function () { edit.on = false; OD.router.show('main'); };
    /* W7：导出/导入入口已从 index.html 删除（数据层 API 保留给老档/开发者）。 */
    const nav = $('dbNav');
    if (nav && nav.querySelectorAll) Array.prototype.forEach.call(nav.querySelectorAll('[data-sec]'), b => { b.onclick = function () { showSection(b.getAttribute('data-sec')); }; });
    /* 2026-10-06 改版：**独立【MOD】导航栏**（#dbModNav）—— 点开分别是 ✨法术 / 👹怪物 / 🎁物品。
       它常驻显示（用户一眼看得见「MOD 有哪三类」），点任一个即进入 MOD 区并切到那一库。 */
    const mnav = document.getElementById(['db', 'ModNav'].join(''));   // W7：生产不生成；测试显式开 MOD 时才存在
    if (mnav && mnav.querySelectorAll) Array.prototype.forEach.call(mnav.querySelectorAll('[data-mkind]'), b => { b.onclick = function () { showMod(b.getAttribute('data-mkind')); }; });
  }

  /* ============================================================
     五、导入 / 导出（Q4 = A）—— 2026-10-01 起**连 MOD 集合一起**搬
     ============================================================ */
  function dumpMods() {
    return {
      kind: 'od-mods', version: 2, exportedAt: new Date().toISOString(),
      packs: MD.allPacks(), monsters: MD.mods('monster'), items: MD.mods('item'), spells: MD.mods('spell'),
      actions: MD.mods('action'), abilities: MD.mods('ability')
    };
  }
  function exportMods() {
    if (!MOD_ON) return null;   // W7：MOD 支持已下线
    try {
      const payload = dumpMods();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'openDice-mods-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.json';
      a.click();
      URL.revokeObjectURL(a.href);
      notice = '⤓ 已导出 MOD：集合 ' + payload.packs.length + ' 个 · 怪物 ' + payload.monsters.length + ' / 法术 ' + payload.spells.length + ' / 物品 ' + payload.items.length;
      renderCurrent();
      return payload;
    } catch (e) { OD.ui.toast('导出失败：' + e.message, 'warn'); return null; }
  }
  /** 导入（**软闸门**）：id 撞官方 → 自动改派；名称撞车 → 标冲突、不落库，明细列给玩家 */
  function importPayload(payload) {
    if (!MOD_ON) return { ok: false, msg: 'MOD 支持已下线（数据层只读）' };
    if (!payload || payload.kind !== 'od-mods') return { ok: false, msg: '不是 MOD 导出文件（缺 kind: od-mods）' };
    const rep = { added: 0, replaced: 0, conflicts: [], bad: 0, packs: 0 };
    /* ① 先恢复集合（同 id 覆盖），条目才有地方归 */
    (Array.isArray(payload.packs) ? payload.packs : []).forEach(p => {
      if (!p || !p.id || !MD.KIND_CN[p.kind]) return;
      OD.store.savePack(p); rep.packs++;
    });
    const fallback = {};
    const packFor = kind => { if (!fallback[kind]) fallback[kind] = MD.newPack(kind, '导入的 MOD（未归类）').id; return fallback[kind]; };
    [['monster', payload.monsters], ['spell', payload.spells], ['item', payload.items],
      ['action', payload.actions], ['ability', payload.abilities]].forEach(pair => {
      const kind = pair[0];
      const list = Array.isArray(pair[1]) ? pair[1] : [];
      list.forEach(raw => {
        if (!raw || typeof raw !== 'object') { rep.bad++; return; }
        const rec = JSON.parse(JSON.stringify(raw));
        rec.mod = true;
        if (MD.libIds(kind).has(rec.id)) rec.id = MD.nextId(kind);
        const cf = MD.conflictsOf(kind, rec);
        if (cf.length) { rep.conflicts.push(MD.KIND_CN[kind] + '《' + (rec.name || rec.id) + '》：' + cf.join('；')); return; }
        if (!rec.pack || !MD.findPack(rec.pack)) rec.pack = packFor(kind);
        MD.derive(kind, rec);   // 同 save：导入也先 derive，别让派生字段（引擎环级等）只活在运行时
        const existed = !!MD.findMod(kind, rec.id);
        const wrt = OD.store.saveMod(kind, rec);
        if (!wrt.ok) { rep.bad++; return; }
        const live = MD.findMod(kind, rec.id) || rec;
        Object.assign(live, rec);
        MD.applyOne(kind, live);
        if (existed) rep.replaced++; else rep.added++;
      });
    });
    return { ok: true, report: rep };
  }
  function importFile(ev) {
    const f = ev && ev.target && ev.target.files && ev.target.files[0];
    if (!f || typeof FileReader !== 'function') return;
    const fr = new FileReader();
    fr.onload = function () {
      let payload = null;
      try { payload = JSON.parse(String(fr.result)); } catch (e) { OD.ui.toast('JSON 解析失败：' + e.message, 'warn'); return; }
      const r = importPayload(payload);
      if (!r.ok) { OD.ui.toast(r.msg, 'warn'); return; }
      const rep = r.report;
      notice = '⤒ 导入完成：新增 ' + rep.added + ' · 覆盖 ' + rep.replaced + ' · 集合 ' + rep.packs + ' · 冲突跳过 ' + rep.conflicts.length + ' · 失败 ' + rep.bad +
        (rep.conflicts.length ? '｜' + rep.conflicts.slice(0, 3).join(' ／ ') : '');
      OD.ui.toast('导入完成：新增 ' + rep.added + '，冲突跳过 ' + rep.conflicts.length, rep.conflicts.length ? 'warn' : '');
      renderCurrent();
    };
    if (fr.readAsText) fr.readAsText(f);
  }

  /* ============================================================
     六、对外 API
     ============================================================ */
  /** 高亮某一组导航按钮（.on）——按容器查，避免 dbNav 与 dbModNav 的按钮互相干扰 */
  function markNav(navId, attr, onVal, active) {
    const nav = $(navId);
    if (!nav || !nav.querySelectorAll) return;
    Array.prototype.forEach.call(nav.querySelectorAll('[' + attr + ']'), b => {
      if (b && b.classList) b.classList.toggle('on', active && b.getAttribute(attr) === onVal);
    });
  }
  function renderCurrent() {
    /* ① 顶部导航三段（只读区两段 + MOD 一段）+ 两个 MOD 库按钮的高亮 */
    markNav('dbNav', 'data-sec', sec, true);
    if (MOD_ON) markNav('dbModNav', 'data-mkind', modKind, sec === 'Mod');
    /* ② 宿主显隐：三个宿主里只留当前那一栏（.gone 从 2026-09-30 那次真机 bug 起就是这条链的命门） */
    Object.keys(SEC_HOST).forEach(s => {
      const secEl = secHost(s);   // ⚠ 这里传的是**栏位名**，不是库名（见上面那段真机 bug 注释）
      if (secEl && secEl.classList) secEl.classList.toggle('gone', s !== sec);
    });
    if (sec === 'Phb') renderPhb(); else renderDb(curKind());
    const st = $('dbStat');
    if (st) {
      const s = MD.stats();
      const phbN = (OD.PHB && OD.PHB.docs) ? OD.PHB.docs.length : 0;
      /* 2026-10-10 片 5：摘要按 **MD.KINDS** 汇总（写死三库的话，新增的动作/能力两栏不计入——
         面板导航看得见、统计里却没有，是最容易漏的那种不一致）。 */
      const sum = k => (MD.KINDS || []).reduce((n, x) => n + ((s[x] || {})[k] || 0), 0);
      const detail = (MD.KINDS || []).filter(x => (s[x] || {}).mod)
        .map(x => (KIND_CN[x] || x) + ' ' + s[x].mod).join(' / ');
      /* 2026-11-15：手册已独立成页 ⇒ 图鉴页脚不再报"玩家手册 112 篇"（它在 #phbStat） */
      st.textContent = notice || (MOD_ON
        ? ('🔒 只读区：官方 ' + sum('official') +
          ' 条（不可修改）· 🧩 MOD ' + sum('mod') + ' 条 / ' + sum('packs') + ' 个集合（' + detail + '）· MOD 占用 ' + OD.store.modUsageKB() + ' KB')
        : ('🔒 只读区：官方 ' + sum('official') + ' 条（不可修改）'));
      if (notice) notice = '';
    }
    /* 2026-11-15：玩家手册独立页的页脚（原来和数据库共用 #dbStat） */
    const pst = $('phbStat');
    if (pst) {
      const phbN0 = (OD.PHB && OD.PHB.docs) ? OD.PHB.docs.length : 0;
      pst.textContent = '📖 玩家手册 ' + phbN0 + ' 篇 · 只读（DND 官方数据）';
    }
  }
  /* 导航只有三种落点：'Phb' / 'Official'（只读区）/ 'Mod'（MOD 区） */
  function showSection(s) {
    if (!SECS[s]) return sec;
    if (s === 'Mod' && !MOD_ON) return sec;
    sec = s;
    edit.on = false;
    renderCurrent();
    return sec;
  }
  /** 2026-11-15：玩家手册独立页的入口（与 showSection('Phb') 等价，单独导出给 panelPhb 用）。
      ⚠ 必须 bindOnce：拆页后 PHB 根是 #panel-phb，不绑就没有点击/输入委托（返回键也点不动）。 */
  function showPhb() { bindOnce(); sec = 'Phb'; edit.on = false; renderCurrent(); return sec; }
  /** W5-16：切到 SRD 5.1 源（服务端 /api/srd）；失败回到官方全库。 */
  function loadSrd(kind) {
    kind = kind || curKind();
    if (kind !== 'monster' && kind !== 'spell' && kind !== 'item') return;
    if (!OD.localApi || !OD.localApi.request) { if (OD.ui && OD.ui.toast) OD.ui.toast('本机服务未启动，读不到 SRD 源', 'warn'); return; }
    const plural = kind === 'monster' ? 'monsters' : (kind === 'spell' ? 'spells' : 'items');
    const u = ui[uiKey(kind)];
    u.src = 'srd'; u.cur = ''; u.srdRows = [];
    sec = 'Official'; offKind = kind; edit.on = false; renderCurrent();
    OD.localApi.request('/api/srd?kind=' + plural).then(r => r.json()).then(j => {
      if (!j || !j.ok) throw new Error((j && j.reason) || 'read');
      u.srdRows = (j.items || []).map((x, i) => ({ id: 'srd-' + plural + '-' + i, name: x.name || x.ENG_name || ('#' + i), srd: true, __srd: true, ref: x }));
      renderDb(kind);
    }).catch(e => {
      u.src = 'official'; u.srdRows = [];
      if (OD.ui && OD.ui.toast) OD.ui.toast('SRD 源读取失败：' + e.message, 'warn');
      renderDb(kind);
    });
  }
  /** 只读区：切到某个官方库（怪 / 物 / 法**同一个入口**，只换右边两栏） */
  function showOfficial(kind) {
    if (KINDS.indexOf(kind) < 0) return sec;
    if (ui[uiKey(kind)].src === 'srd') ui[uiKey(kind)].src = 'official';
    sec = 'Official'; offKind = kind; edit.on = false; renderCurrent(); return sec;
  }
  /** W6-08：深链入口（#/database?tab=spells&id=fireball）。 */
  function openDeep(kind, id) {
    if (KINDS.indexOf(kind) < 0) return sec;
    sec = 'Official'; offKind = kind; edit.on = false;
    ui[uiKey(kind)].cur = String(id || '');
    renderCurrent();
    return sec;
  }
  /** MOD 区：切到某个库（= 点【MOD】导航栏那三个按钮） */
  function showMod(kind) {
    if (!MOD_ON) return showOfficial(kind);   // 开关关闭：MOD 入口不存在，回落官方只读
    if (KINDS.indexOf(kind) < 0) return sec;
    sec = 'Mod'; modKind = kind; edit.on = false; renderCurrent(); return sec;
  }
  function refresh() { bindOnce(); renderCurrent(); }
  /** 打开某个库并选中一条：**自动落到它能被看见的那个区**——
      MOD 条目 → MOD 区（并把来源切到它所属的集合），官方 / 派生卷轴 → 只读区。 */
  function select(kind, id) {
    const row = MD.list(kind).find(r => r.id === id);
    if (row) ui[uiKey(kind)].src = row.mod ? srcKey(kind, row.pack || '') : 'mod';
    ui[uiKey(kind)].cur = id;
    if (row && row.mod && MOD_ON) { sec = 'Mod'; modKind = kind; } else { sec = 'Official'; offKind = kind; }
    edit.on = false; renderCurrent();
  }
  /** 切区 + 切来源（老 API，测试与外部都在用）：'official' = 只读区那一库；其余 = MOD 区的某个来源 */
  function selectSrc(kind, src) {
    if (KINDS.indexOf(kind) < 0) return sec;
    src = String(src == null ? '' : src);
    if (!MOD_ON || src === 'official') { sec = 'Official'; offKind = kind; }
    else { ui[uiKey(kind)].src = (src === '' || src === 'mod') ? 'mod' : src; sec = 'Mod'; modKind = kind; }
    edit.on = false; renderCurrent(); return sec;
  }

  /* W6-04：art-index 是异步 script 补载的；加载完成后重画当前怪物详情，避免第一次永远停在 emoji。 */
  if (OD.art && OD.art.onChange) OD.art.onChange(function () {
    try { if (sec === 'Official' && offKind === 'monster') renderCurrent(); } catch (e) {}
  });
  return {
    refresh: refresh, bind: bindOnce, showSection: showSection, showPhb: showPhb, showMod: showMod, showOfficial: showOfficial, openDeep: openDeep,
    select: select, selectSrc: selectSrc,
    /* 2026-10-06 改版：current() 返回**区名**（Phb/Official/Mod），kind() 返回当前区正在看的那一库 */
    current: function () { return sec; }, kind: function () { return curKind() || null; },
    nav: function () { return { sec: sec, offKind: offKind, modKind: modKind }; },   // 探针/测试读导航三态
    mdLite: mdLite, blockHtml: blockHtml, rowsFor: rowsFor, spellPlacements: spellPlacements, defaultPhbDoc: defaultPhbDoc,
    collectFrom: collectFrom, editHtml: editHtml, detailHtml: detailHtml, listHtml: listHtml,
    srcListHtml: srcListHtml, offListHtml: offListHtml,   // MOD 区左栏 / 只读区左栏（两个区各一份）
    save: save, copyOfficial: copyOfficial, del: del, delPack: delPack, moveTo: moveTo, toggle: toggle, onAct: onAct, onInput: onInput, onRoot: onRoot, renderCurrent: renderCurrent,
    curPackId: curPackId, packForNew: packForNew, paintPick: paintPick, repaintCols: repaintCols, visiblePaths: visiblePaths,
    movePickHtml: movePickHtml,   // 2026-10-02 A2：跨库「移动到…」选择器（测试/探针直接读它）
    dumpMods: dumpMods, importPayload: importPayload, exportMods: exportMods,
    ui: ui, edit: edit
  };
})();

/* 2026-11-15 用户：把「手册与数据库」拆成两个页面——
   • OD.panelPhb  ：玩家手册（只读全文），渲染仍复用 panel-database 的 PHB 段；
   • OD.panelCodex：图鉴（官方数据 + MOD），进页时强制落到「官方数据」或上次的 MOD 库，
     避免上一次停在 Phb 时进来看到两个宿主都隐藏（拆页后 PHB 宿主已不在这个面板里）。 */
OD.panelPhb = {
  refresh: function () { return OD.panelDatabase.showPhb(); }   // showPhb 内部 bindOnce
};
OD.panelCodex = {
  refresh: function () {
    const P = OD.panelDatabase;
    P.bind();                                                   // 图鉴根 #panel-database 的委托/页脚
    const n = P.nav();
    if (n.sec === 'Phb') return P.showOfficial(n.offKind || 'spell');
    return P.renderCurrent();
  }
};
