/* ============================================================
   editor-book.js · 剧本/世界书编辑器（弹层）
   左栏：元信息/词条列表 + 移动/增删；右栏：表单
   保存模型：编辑内容 → 写入用户自建 worlds/（自建覆盖同名内置 id）
   内置原版保留；[重置] 删自建副本回落内置；[另存为] 生成新自建
   词条数组顺序 = 注入顺序（上移/下移重排）
   ============================================================ */
var OD = window.OD || {};

OD.bookEditor = (function () {
  const esc = OD.ui.esc;
  let kind = 'script';     // script | worldbook
  let work = null;         // 编辑副本（合并版 deep copy）
  let origin = 'builtin';  // builtin | user
  let tab = 'meta';        // meta | entries
  let entryIdx = -1;       // 右侧正在编辑的词条下标（**始终是原始下标**，不随筛选变）
  let typeFilter = '';     // 2026-09-25：词条类型筛选（'' = 全部；npc/region/item/monster/none）
/* 2026-09-25 用户：「我不能批量自定义删除 NPC」——多选 + 批量删（只在编辑器内、改的是草稿） */
let multi = false;       // 多选模式开关
let sel = {};            // { 原始下标: true }——用原始下标，筛选/分组不会让勾选错位
  let onSaved = null;      // 保存后回调（刷新调用方）
  let snapshot0 = '';      // 2026-09-24：打开时的内容快照（关闭时判断有没有未保存改动）
  let editId = '';          // 2026-09-26 第 7 项：本次编辑的原始 id（合并库里当前值时用，改名也算得对）
  const safeStr = x => { try { return JSON.stringify(x || {}); } catch (e) { return ''; } };

  const entriesOf = w => kind === 'script' ? (w.llm && w.llm.entries || []) : (w.entries || []);
  const isUserCopy = id => kind === 'script'
    ? OD.store.getUserScripts().some(x => x.id === id)
    : OD.store.getUserWorldbooks().some(x => x.id === id);
  /** 字段标签：中文主显 + 英文小字紧跟（data-key = JSON 字段名，绑定用） */
  const zhLabel = (zh, en) => '<span class="f-zh">' + zh + '</span><span class="f-en">' + en + '</span>';
  /** 词条类型分类（2026-08-30 定稿：敲定 5 类——普通知识/角色/区域/任务物品/特殊怪物）：
      type 决定"数据层如何解释这个词条"（NPC 全字段/区域节点/任务物品/怪物单位）；
      priority 仍独立控制注入（常驻/触发）。None = 纯背景知识，行为与旧版一致 */
  const ENTRY_TYPES = [
    { id: 'none', label: '普通知识', short: '背景', color: '' },
    { id: 'npc', label: '角色 NPC', short: '人物', color: 'var(--gold)' },
    { id: 'region', label: '区域', short: '区域', color: '#4aa8ff' },
    { id: 'item', label: '任务物品', short: '任务物品', color: '#4ac97e' },
    { id: 'monster', label: '特殊怪物', short: '怪物', color: '#ff6a5e' }
  ];
  const typeOf = e => (ENTRY_TYPES.find(t => t.id === e.type) || ENTRY_TYPES[0]);
  const typeHint = e => ({
    none: '纯背景知识（不产生数据实体）',
    npc: '→ 成为冒险档案 NPC（右侧展开全字段编辑：属性/背景/背包/技能）',
    region: '→ 成为区域节点（区域面板展示/解锁/前进）',
    item: '→ 成为预设任务物品（DM grants 引用）',
    monster: '→ 成为特殊怪物单位（可开战）'
  }[typeOf(e).id] || '');

  /* ---------------- 类型详情表单（npc/region/item/monster 结构化数据） ----------------
     数据存词条子对象 e.npc / e.region / e.item / e.monster——content 保留叙事注入文本；
     绑定统一走 data-np（input）/ data-np-sel（select）：点路径 + data-npnum(数值)/data-nplist(逗号分隔) */
  const npText = (key, zh, v, ph) => '<div class="set-row"><label>' + zh + '</label><div class="ctrl">' +
    '<input type="text" value="' + esc(v || '') + '" data-np="' + key + '"' + (ph ? ' placeholder="' + ph + '"' : '') + '></div></div>';
  const npNum = (key, zh, v, min, max) => '<div class="set-row"><label>' + zh + '</label><div class="ctrl">' +
    '<input type="number" min="' + min + '" max="' + max + '" value="' + (v == null ? '' : v) + '" data-np="' + key + '" data-npnum></div></div>';
  const npArea = (key, zh, v, ph) => '<div class="set-row"><label>' + zh + '</label><div class="ctrl" style="max-width:none;width:100%">' +
    '<input type="text" value="' + esc(Array.isArray(v) ? v.join(',') : v || '') + '" data-np="' + key + '" data-nplist style="width:100%"' + (ph ? ' placeholder="' + ph + '"' : '') + '></div></div>';
  /* 2026-10-10 片 5（能力层）：逗号框**带库选择器**——用户「NPC 的框应该能从库里选，不是只能手打 id」。
     做法最省事也最稳：文本框旁边加一个 <select>，选中即把 **id 追加**进框（去重）；
     已经有值不动（**旧值解析不出的原样保留** —— 这一条是硬要求，编辑器不许悄悄吃掉手写内容）。
     选项 = 动作库 / 能力库 / 战斗技能表里的真实条目（中文名 + id 都给，便于对照）。 */
  const sortZh = (a, b) => String(a[1]).localeCompare(String(b[1]), 'zh');
  const actionPairs = kind => (OD.ACTIONS || []).filter(a => !kind || (a.kinds || []).indexOf(kind) >= 0)
    .map(a => [a.id, (a.name || a.id) + '（' + a.id + '）']).sort(sortZh);
  const abilityPairs = kind => (OD.ABILITIES || []).filter(a => !kind || a.kind === kind)
    .map(a => [a.id, (a.name || a.id) + '（' + a.id + '）']).sort(sortZh);
  const skillPairs = () => Object.keys(OD.SKILLS || {}).filter(id => {
    const s = OD.SKILLS[id];
    return s && (s.category === 'spell' || s.category === 'cantrip');
  }).map(id => [id, (OD.SKILLS[id].name || id) + '（' + id + '）']).sort(sortZh);
  const npAreaPick = (key, zh, v, ph, pairs) => npArea(key, zh, v, ph) +
    (pairs && pairs.length
      ? '<div class="set-row"><label></label><div class="ctrl" style="max-width:none;width:100%">' +
        '<select data-np-add="' + key + '" style="width:100%"><option value="">＋ 从库里选一条追加到上面（共 ' + pairs.length + ' 条可选）</option>' +
        pairs.map(p => '<option value="' + esc(p[0]) + '">' + esc(p[1]) + '</option>').join('') +
        '</select></div></div>'
      : '');
  const npSel = (key, zh, opts, v, ph) => '<div class="set-row"><label>' + zh + '</label><div class="ctrl"><select data-np-sel="' + key + '">' +
    opts.map(o => '<option value="' + o + '"' + (v === o ? ' selected' : '') + '>' + (o || ph || '（无）') + '</option>').join('') + '</select></div></div>';
  /* 2026-09-23：值≠标签的下拉（区域类型 id → 中文名）。npSel 的 label 就是 value，装不了这种。 */
  const npSelKv = (key, zh, pairs, v) => '<div class="set-row"><label>' + zh + '</label><div class="ctrl"><select data-np-sel="' + key + '">' +
    pairs.map(p => '<option value="' + p[0] + '"' + (v === p[0] ? ' selected' : '') + '>' + p[1] + '</option>').join('') + '</select></div></div>';
  /** 当前编辑对象能看到的区域（2026-09-24 用户：NPC 与区域构建要联动）——
      剧本：自己的区域词条 **∪ 关联世界书**的区域词条；世界书：自己的。
      走 `OD.scriptEntries` 合并层，和运行时看到的是**同一份**（不会出现"编辑器里选不到、建团却用得到"）。 */
  function visibleRegions() {
    const book = kind === 'script' ? work : null;
    const wb = kind === 'script' ? OD.findWorldbook(work.worldbook) : work;
    const all = OD.scriptEntries(book, wb);
    const own = new Set((((kind === 'script' ? work.llm && work.llm.entries : work.entries)) || []).map(e => e.id));
    const regions = all.filter(e => e && e.type === 'region' && e.id && e.name)
      .map(e => ({ id: e.id, name: e.name, parent: (e.region && e.region.parent) || '',
        fromWb: kind === 'script' && !own.has(e.id),
        count: all.filter(x => x && x.type === 'npc' && x.npc && x.npc.region === e.id).length }));
    /* 2026-10-19 用户：「大区域不挂 NPC」（队伍不会停在大区域）——下拉里据此把大区域标出来 */
    const parents = new Set(regions.map(r => r.parent).filter(Boolean));
    regions.forEach(r => { r.hasKids = parents.has(r.id); });
    return {
      regions: regions,
      npcCountOf: id => all.filter(x => x && x.type === 'npc' && x.npc && x.npc.region === id).length
    };
  }
  /** NPC「所属区域」下拉：**根治手打 id 写错/悬空**（原来是一个自由输入框，写错就是静默的"未归属"）。
      仍保留「（留空 = 未归属）」项——区域还没建时可以先放着，草稿/编辑器都会把它显式标出来。
      ⚠ 2026-10-19：**大区域不出现在可选列表里**（大区域不单独停留、不挂 NPC）；已有值指向大区域时
      保留一项并标红，避免"一打开表单就把用户的值静默清掉"。 */
  function regionSelect(curRegion) {
    const vis = visibleRegions();
    const pairs = [['', '（留空 = 未归属）']].concat(
      vis.regions.filter(r => !r.hasKids).map(r =>
        [r.id, r.name + '（' + r.id + '·' + vis.npcCountOf(r.id) + ' 人' + (r.fromWb ? '·来自世界书' : '') + '）']));
    // 兜底：已有值但不在可选区域里（指向大区域 / 不存在的 id / 来自别的世界书）——加一项并标红，避免"打开就静默改值"
    if (curRegion && !vis.regions.some(r => r.id === curRegion && !r.hasKids)) {
      const rr = vis.regions.find(r => r.id === curRegion);
      pairs.push([curRegion, rr ? ('⚠ ' + rr.name + '（大区域·不挂 NPC——请改到它的子区域）')
        : ('⚠ ' + curRegion + '（当前值·区域词条不存在）')]);
    }
    return npSelKv('region', '所属区域', pairs, curRegion || '') +
      (vis.regions.length ? (vis.regions.some(r => r.hasKids)
        ? '<div class="pvtext" style="color:var(--text-dim)">大区域只作为路网节点：队伍抵达它会落到「默认抵达子区域」，所以<b>人物请挂子区域</b>（大区域不在上面的下拉里）。</div>'
        : '')
        : '<div class="pvtext" style="color:var(--text-dim)">还没有区域词条——' +
        '到「管理剧本」用「🤖 LLM 生成剧本草稿」定舞台，或新建一个 region 词条</div>');
  }

  /** NPC 详情：六属性/名称背景（词条 name/content 复用）/战斗/技能法术动作/物品金钱/经验等级/区域/支线任务 */
  function npcForm(e) {
    const n = e.npc || {};
    const attrs = ['str', 'dex', 'con', 'int', 'wis', 'cha'].map(a =>
      '<span class="np-attr"><b>' + a.toUpperCase() + '</b><input type="number" min="1" max="30" value="' +
      ((n.attributes && n.attributes[a]) != null ? n.attributes[a] : 10) + '" data-np="attributes.' + a + '" data-npnum></span>').join('');
    return '<div class="card"><div class="cardtitle">🧍 NPC 详情 <span class="hint">结构化数据（建团时入冒险存档库）——名称/背景用词条 name/content</span></div>' +
      '<div class="np-grid2">' +
      npText('role', '角色', n.role, '如 酒馆老板娘') + npText('avatar', '头像 emoji', n.avatar, '🍺') +
      regionSelect(n.region) +
      npSel('size', '体型', ['Small', 'Medium', 'Large'], n.size, 'Medium') +
      '</div>' +
      /* W1-07：NPC 头像图片（本地上传；≤150KB data URL；没图回退 emoji） */
      '<div class="set-row"><label>头像图片</label><div class="ctrl">' +
        '<input type="file" id="bfNpcPortrait" accept="image/*">' +
        '<img id="bfNpcPortraitPrev" alt="" style="width:44px;height:44px;border-radius:50%;object-fit:cover;border:1px solid var(--border);background:var(--bg-item)" src="' + esc(n.portrait || '') + '">' +
        '<button type="button" class="pvbtn" id="bfNpcPortraitClear">清除</button>' +
        '<span class="desc">≤150KB，只存本书/本机；没有图片时用 emoji 头像</span></div></div>' +
      '<div class="set-row"><label>六属性</label><div class="ctrl" style="max-width:none;width:100%"><div class="np-attrs">' + attrs + '</div></div></div>' +
      '<div class="np-grid2">' +
      npNum('level', '冒险等级', n.level, 1, 20) + npNum('xp', '经验值', n.xp, 0, 1000000) +
      npNum('ac', 'AC', n.ac, 1, 30) + npNum('hp', 'HP', n.hp, 1, 500) +
      npNum('attackBonus', '攻击加值', n.attackBonus, 0, 15) + npText('damageDice', '伤害骰', n.damageDice, '1d6') +
      npNum('damageBonus', '伤害加值', n.damageBonus, 0, 10) +
      /* 2026-09-28 `gr166`：货架从 3 类扩到 8 类 ⇒ 下拉直接取池子的键（以后加类型不用再改这里）；
         value 可能是对象 `{type}`（LLM/内置数据）或字符串（本编辑器写回的就是字符串） */
      npSel('merchant', '商人', [''].concat(Object.keys(OD.MERCHANT_POOLS)), (n.merchant && n.merchant.type) || (typeof n.merchant === 'string' ? n.merchant : '') || n.type || '', '非商人') +
      npText('faction', '阵营', n.faction, '组织名 或 中立/中立1/中立2…（战斗只拉同阵营）') +
      '</div>' +
      npArea('cls', '职业', n.cls, '如 战士/盗贼（无则空）') +
      /* 2026-10-10 片 5：这四个框（+ 能力）现在都带**库选择器**（选中即追加 id），
         手打仍然有效、旧值原样保留 —— 只是不用再记 id 了。 */
      npAreaPick('actions', '技能/动作（动作库）', n.actions, '技能名或技能 id，逗号分隔', actionPairs()) +
      npAreaPick('classActions', '职业动作（动作库）', n.classActions, '逗号分隔', actionPairs()) +
      npAreaPick('legendaryActions', '传奇动作（动作库·传奇类）', n.legendaryActions, '逗号分隔', actionPairs('legendary')) +
      /* 2026-10-10 片 5（能力层）：能力库条目（ab-* 或中文名，逗号分隔）——战斗里投影成
         状态免疫 / 豁免优势（魔法抗性）/ 传奇抗性 / 传奇动作池。留空 = 没有。 */
      npAreaPick('abilities', '能力（能力库）', n.abilities, '如 ab-magic-resistance,传奇抗性；逗号分隔', abilityPairs()) +
      npAreaPick('spells', '法术/技能 id（战斗技能表）', n.spells, '如 firebolt,magic-missile', skillPairs()) +
      npArea('inventory', '背包物品 id', n.inventory, '如 healing-potion,rope') +
      npNum('gold', '金钱 gp（死亡掉落）', n.gold, 0, 100000) +
      npArea('quests', '关联支线任务 id', n.quests, '预留：支线任务机制待做') +
      /* 2026-09-30 gr194（H2，L3 招牌动作）：LLM 接管战斗时**扮演提示词**里最值钱的一段——
         「这个法师会先放镜影」「被打疼就撤」这类个性化打法。逗号分隔，与 actions 同形状。 */
      npArea('tactics', '战术倾向（逗号分隔）', n.tactics, '如 先放镜影术,被打疼就撤') +
      '</div>';
  }
  /** 区域详情：等级/前置可达/解锁条件（保底解锁事件）/战斗场景布局 */
  function regionForm(e) {
    const r = e.region || {};
    /* 2026-09-26 用户第 4 项：**父子区域 / 抵达消耗 / 默认抵达**以前在编辑器里没有暴露 ⇒ 这里补上：
       大区域 = 「所属大区域（父）」留空；子区域 = 选一个大区域；「默认抵达」= 大区域移动时默认落这里。 */
    const vis = visibleRegions().regions.filter(x => x.id !== e.id);
    const parentPairs = [['', '（留空 = 自己是大区域）']].concat(vis.map(x => [x.id, x.name + '（' + x.id + '）']));
    return '<div class="card"><div class="cardtitle">🗺 区域详情 <span class="hint">区域节点数据（区域面板展示/解锁/前进/层级）</span></div>' +
      '<div class="np-grid2">' +
      npNum('level', '区域等级', r.level, 1, 9) + npText('from', '前置区域 id', r.from, '空 = 起始区域') +
      npSelKv('parent', '所属大区域（父）', parentPairs, r.parent || '') +
      npSel('unlockType', '解锁条件', ['', 'item', 'battle', 'kill'], r.unlockType, '初始解锁') +
      npText('unlockRef', '解锁引用 id', r.unlockRef, '物品 id / 遭遇 id / NPC id') +
      /* 2026-09-23：区域图节点配色用（可选——不填就按区域等级分档取色，见 OD.regionColorOf） */
      npSelKv('kind', '区域类型（图上配色）', [['', '（未指定 · 按区域等级取色）']].concat(
        (OD.REGION_KINDS || []).map(k => [k.id, k.name])), r.kind) +
      '</div>' +
      /* 2026-09-26 用户第 4 项（续）：抵达消耗权重（连线徽章/最短路/营地补给都读它）+ 默认抵达点。 */
      '<div class="np-grid2">' +
      npNum('distance', '抵达消耗权重（缺省 6）', r.distance != null ? r.distance : 6, 1, 30) +
      npSelKv('arrival', '默认抵达子区域', [['', '否'], ['1', '是（大区域移动默认落这里）']], r.arrival ? '1' : '') +
      '</div>' +
      npArea('unlockNote', '解锁说明（保底事件）', r.unlockNote, '如 持有格洛尔之石后开放') +
      /* 2026-09-24 用户第 3 项：只靠 from 单亲指针，连通图必然是一棵树（所以"老是变成一条线"）。
         `links` = **额外连通**（交叉连线/环/捷径），只影响画图，能不能前往仍由解锁条件决定。 */
      npArea('links', '额外连通（区域 id，逗号分隔）', r.links, '如 wd-port,wd-sewer（图上画交叉连线）') +
      '<div class="np-grid2">' +
      npNum('gridWidth', '战斗场景宽（格）', r.gridWidth, 10, 24) + npNum('gridHeight', '战斗场景高（格）', r.gridHeight, 7, 14) +
      '</div>' +
      '</div>';
  }
  /** 任务物品详情：物品引用 + 关联任务（名称/描述用词条 name/content） */
  function itemForm(e) {
    const it = e.item || {};
    return '<div class="card"><div class="cardtitle">🎁 任务物品详情 <span class="hint">预设任务物品（DM grants 引用；名称/描述用词条 name/content）</span></div>' +
      npText('itemId', '物品 id（引用物品库）', it.itemId, '如 golorr-stone（自定义物品可不填，用词条 id）') +
      npText('questId', '关联任务 id', it.questId, 'q-main') +
      '</div>';
  }
  /** 特殊怪物详情：单位构成（遭遇参战数据） */
  function monsterForm(e) {
    const m = e.monster || {};
    return '<div class="card"><div class="cardtitle">👹 特殊怪物详情 <span class="hint">遭遇单位（按怪物库字段构建）</span></div>' +
      npText('type', '怪物名（引用怪物库）', m.type, '如 巨魔') +
      npNum('count', '数量', m.count, 1, 12) +
      npNum('cr', '挑战等级（数字）', m.cr, 0, 30) +
      npNum('ac', 'AC（覆盖库值，可空）', m.ac, 1, 30) + npNum('hp', 'HP（覆盖库值，可空）', m.hp, 1, 500) +
      npArea('loot', '战利品物品 id', m.loot, '逗号分隔') +
      '</div>';
  }

  /* ---------------- 打开 ----------------
     `opts`（2026-09-25）：目前只有 `{ type }` = **打开时预置词条类型筛选**。
     管理页的「👤 人物」按钮用它直达 NPC 列表——告警说"N 个 NPC 没能解析"时，
     用户需要的不是"打开编辑器再自己找筛选条"，而是**一步落在人物列表上**。 */
  function open(kind_, id, cb, opts) {
    if (!beginEdit(kind_, id, cb, opts)) return;
    host = 'overlayRoot';
    buildOverlay();
    render();
  }
  /** **页内挂载**（2026-09-26 用户：「管理词条点进来还要再点编辑词条，这个不合理，**去掉**，弄成导航栏式」）
      ⇒ 编辑器不再只能当浮层：把同一套 chrome/渲染挂进页面里的一个容器（冒险书页的「📚 词条与配比」段）。
      ⚠ 只有**容器与外壳**不同（浮层 = `#overlayRoot` + ✕/遮罩；页内 = 给定容器 + 收起按钮），
        `renderLeft/renderRight/bind*` 全部照旧（它们按 id 取元素，容器换了也照样能找到）。 */
  function mount(hostId, kind_, id, cb, opts) {
    if (!beginEdit(kind_, id, cb, opts)) return false;
    host = hostId || 'overlayRoot';
    buildOverlay();
    render();
    return true;
  }
  /** 打开/挂载的公共前半段（复制 `found` 成草稿 + 记快照 + 归零视角） */
  function beginEdit(kind_, id, cb, opts) {
    kind = kind_;
    onSaved = cb || null;
    const all = kind === 'script' ? OD.store.getAllScripts() : OD.store.getAllWorldbooks();
    const found = all.find(x => x.id === id);
    if (!found) { OD.ui.toast('未找到该内容', 'warn'); return false; }
    work = JSON.parse(JSON.stringify(found));
    editId = found.id;   // 2026-09-26 第 7 项：按**原 id** 找库里的当前值（合并编辑器不管的段）
    delete work.source;
    origin = found.source;
    snapshot0 = safeStr(work);   // 2026-09-24：关闭时用它判断"有没有未保存的改动"
    tab = 'meta';
    entryIdx = -1;
    typeFilter = (opts && opts.type) || '';   // 默认「全部」（上次的筛选残留会让人以为词条丢了）
    if (typeFilter) tab = 'entries';          // 预置了类型 ⇒ 直接落在词条页（否则用户还得自己切一下）
    return true;
  }
  let host = 'overlayRoot';                   // 当前宿主容器 id

  /* ---------------- 宿主内查找（2026-09-26 真机 bug：「✎ 编辑词条 打开界面空白」） ----------------
     页内编辑器（`#swEditorHost`，index.html 第 204 行）与浮层编辑器（`#overlayRoot`，第 412 行）
     用的是**同一批 id**（bookLeft/bookRight/bookEntryCount/bookClose…）。
     两边同时存在时 `document.getElementById('bookLeft')` **只命中文档里先出现的那个** ——
     页内在前 ⇒ **浮层的壳子画出来了、左右两个面板永远是空的**（用户看到的就是"空白界面"）。
     ⇒ 编辑器内部**一律走 `q()` / `qa()`：先在当前宿主内找**，找不到才退回全局
       （退回只发生在 DOM 桩/异常环境；真实浏览器里宿主内一定有）。
     ⚠ 新增元素也要照这个规矩取，别再用 `document.getElementById('book…')`。 */
  function q(id) {
    const root = document.getElementById(host);
    if (root && root.querySelector) {
      const hit = root.querySelector('#' + id);
      if (hit) return hit;
    }
    return document.getElementById(id);
  }
  /** 宿主内批量查找（`#bookRight` 这类 id 前缀在 `querySelectorAll` 里**不构成作用域**——
      它会把两份编辑器的元素都选出来，等于把浮层的表单绑到页内那份上）。 */
  function qa(sel, within) {
    const scope = within || document.getElementById(host);
    if (scope && scope.querySelectorAll) {
      const hit = scope.querySelectorAll(sel);
      if (hit && hit.length) return hit;
      if (within) return hit || [];
    }
    return (document.querySelectorAll ? document.querySelectorAll(sel) : []) || [];
  }

  function buildOverlay() {
    const root = document.getElementById(host);
    if (!root) return;
    const inline = host !== 'overlayRoot';
    const kindName = kind === 'script' ? '剧本' : '世界书';
    const title = '编辑 · ' + kindName + '《' + esc(work.name || '未命名') + '》 ';
    const badge = '<span class="badge ' + (origin === 'user' ? 'gold' : '') + '" id="bookSrcBadge">' +
      (origin === 'user' ? '自建 · worlds/' : '内置 · 编辑后存为自建副本') + '</span>';
    const body =
      '<div class="book-body">' +
      '<aside class="book-left"><div class="book-tabs">' +
      '<div class="book-tab" data-t="meta">元信息</div>' +
      '<div class="book-tab" data-t="entries">词条 <span id="bookEntryCount"></span></div>' +
      '</div><div class="book-left-content" id="bookLeft"></div></aside>' +
      '<div class="book-right" id="bookRight"></div>' +
      '</div>';
    const foot =
      '<div class="' + (inline ? 'book-foot-inline' : 'popupfoot') + '">' +
      '<button class="nav" id="bookReset">' + (origin === 'user' ? '删除' : '重置') + '</button>' +
      '<button class="action" id="bookSaveAs">另存为…</button>' +
      /* 2026-09-26 用户第 7 项：页内挂载时**不再单独给保存按钮**——它与页面底部的「💾 保存本页改动」
         功能重复。页面那一个保存会把这份草稿 `commitInto` 并进去（保存除配比外的所有数据）。 */
      (inline ? '' : '<button class="nav primary" id="bookSave">保存（写入 worlds/）</button>') +
      '</div>';
    root.innerHTML = inline
      ? ('<div class="cardtitle">✎ 编辑词条 <span class="hint">' + title + badge + '</span>' +
         '<button class="pvbtn" id="bookClose" style="float:right">收起</button></div>' + body + foot)
      : ('<div class="overlay" id="bookOvl"><div class="popup book-editor">' +
         '<div class="popuphead"><span class="pt">' + title + badge + '</span>' +
         '<button class="close" id="bookClose">✕</button></div>' + body + foot + '</div></div>');
    const ovl = q('bookOvl');
    const on = (id, fn) => { const el = q(id); if (el) el.onclick = fn; };
    /* ⚠ 一律 `if (el)` 保护：DOM 桩（测试）里 `innerHTML` **不会真的生成子元素** ⇒ 直接 `.onclick=`
       会抛 "Cannot set properties of null"，把调用方（bookAdmin.show / 管理词条按钮）整条链打断。
       真机上多这层判断也没有代价。 */
    on('bookClose', close);
    if (ovl) ovl.onclick = e => { if (e.target === ovl) close(); };
    const tabs = qa('.book-tab');
    Array.prototype.forEach.call(tabs, t => {
      t.onclick = () => { tab = t.dataset.t; entryIdx = -1; render(); };
    });
    on('bookSave', save);
    on('bookSaveAs', saveAs);
    on('bookReset', origin === 'user' ? removeUser : resetBuiltin);
  }
  function close() {
    /* 2026-09-24 用户第 3 项：「编辑不够直观」的一部分是**关掉就丢**——原来 ✕/点遮罩直接丢弃改动，
       没有任何提示（用户辛苦填了一屏词条，手滑点一下就没了）。现在有改动先问一句。
       ⚠ 2026-09-24 真机修正：只给「取消 / 放弃改动」＝**逼玩家做破坏性选择**，
       用户点名要有「**保存并退出**」⇒ 主按钮改成保存并退出，放弃改动降为次按钮。 */
    if (work && safeStr(work) !== snapshot0) {
      return OD.ui.confirmDlg('未保存的改动',
        '《' + esc(work.name || '未命名') + '》有未保存的改动：保存后退出，或放弃改动（关闭后丢失）。',
        () => { save(); },                       // 保存失败（名称/标识为空等）会 toast 并留在编辑器里
        '保存并退出', false,
        '放弃改动', () => { reallyClose(); });
    }
    reallyClose();
  }
  function reallyClose() {
    /* 清**当前宿主**（浮层 = `#overlayRoot`；页内 = 冒险书页那个卡片容器） */
    const r = document.getElementById(host);
    if (r) r.innerHTML = '';
    work = null;
    snapshot0 = '';
  }

  /* ---------------- 渲染 ---------------- */
  function render() {
    const ec = q('bookEntryCount');
    if (ec) ec.textContent = entriesOf(work).length;
    renderLeft();
    renderRight();
  }

  function renderLeft() {
    const box = q('bookLeft');
    if (!box) return;   // ⚠ DOM 桩里 `innerHTML` 不生成子元素 ⇒ 取不到就静默返回（别把调用链打断）
    /* 2026-09-26 用户第 3 项：点击词条/多选/重画后**保持列表滚动位置**——否则每次点条目都被弹回顶部，
       找下一条又得从头往下拖。 */
    const keepTop = box.scrollTop || 0;
    try {
    if (tab === 'meta') {
      box.innerHTML =
        '<div class="listhead">内容</div>' +
        '<div class="listitem sel"><div class="li-name">元信息</div>' +
        '<div class="li-sub">标识 ' + esc(work.id) + (origin === 'user' ? ' · 自建' : ' · 内置') + '</div></div>' +
        (kind === 'script'
          ? '<div class="listhead">场景</div>' +
            '<div class="li-sub" style="padding:4px 12px">' + (work.scene ? work.scene.gridWidth + '×' + work.scene.gridHeight + ' · 障碍 ' + (work.scene.obstacles || []).length : '未设置') + '</div>'
          : '');
      return;
    }
    // 词条列表
    const es = entriesOf(work);
    box.innerHTML = '<div class="listhead">词条（顺序 = 注入顺序）</div>';
    // 2026-09-25：**类型筛选**（用户：「可以把 NPC 单独拿出来吗」）——250+ 条平铺时找人是纯折磨
    box.innerHTML += typeChipsHtml(es);
    /* 2026-09-25 用户：「我不能批量自定义删除 NPC，在冒险书管理那里」——多选 + 批量删。
       只对**当前筛选**生效（例如先筛「人物」再全选），删的是这份草稿、点保存才落盘。 */
    const visIdx = es.map((e, i) => i).filter(i => !typeFilter || typeOf(es[i]).id === typeFilter);
    const selCount = Object.keys(sel).filter(k => sel[k]).length;
    /* 用户选 A：一键删"LLM 自动加的"人物（保留原著）。按钮只在真有这类词条时出现。 */
    const aiIdx = es.map((e, i) => i).filter(i => isAiNpcEntry(es[i], work));
    box.innerHTML += '<div class="li-sub" style="display:flex;gap:6px;align-items:center;padding:4px 12px;flex-wrap:wrap">' +
      /* 2026-09-26 用户第 5 项：「＋ 新增词条」原来在列表**最下面**、条目一多就够不到 ⇒ 挪到顶部工具条。 */
      '<button class="action" id="bookAddEntry" style="padding:2px 8px">＋ 新增词条</button>' +
      '<button class="action" id="bookMulti" style="padding:2px 8px">' + (multi ? '☑ 退出多选' : '☑ 多选') + '</button>' +
      (aiIdx.length ? '<button class="action" id="bookClearAi" style="padding:2px 8px;color:var(--danger)" ' +
        'title="id 形如 ai-npc-N，或不在本书自带人物实体表里的 —— 原著角色不会被动">🗑 清空 AI 新增人物 ' + aiIdx.length + ' 条</button>' : '') +
      (multi ? '<button class="action" id="bookSelAll" style="padding:2px 8px">全选 ' + visIdx.length + ' 条</button>' +
        '<button class="action" id="bookClearType" style="padding:2px 8px;color:var(--danger)">🗑 清空本类 ' + visIdx.length + ' 条</button>' +
        '<button class="action" id="bookDelSel" style="padding:2px 8px;color:var(--danger)">🗑 删除选中 ' + selCount + '</button>' : '') +
      '</div>';
    /* 「人物」筛选下按**所属区域分组**（未归属置顶）——告警说"8 个 NPC 没能解析"时，
       用户要能一眼看到"谁没归属、谁跟谁一个区"。分组只是**视图**，权威仍是 npc.region。 */
    const groups = typeFilter === 'npc' ? groupNpcs(es) : null;
    if (groups) {
      groups.forEach(g => {
        box.innerHTML += '<div class="listhead">' + esc(g.title) + ' <span class="hint">' + g.idx.length + ' 人</span></div>' +
          (g.why ? '<div class="li-sub" style="padding:2px 12px;color:var(--warn,#c90)">' + esc(g.why) + '</div>' : '') +
          g.idx.map(i => entryItemHtml(es, i)).join('');
      });
    } else {
      es.forEach((e, i) => { if (!typeFilter || typeOf(e).id === typeFilter) box.innerHTML += entryItemHtml(es, i); });
    }
    /* 「＋ 新增词条」已挪到顶部工具条（见上），这里不再追加底部按钮。 */
    box.querySelectorAll('.listitem[data-i]').forEach(el => {
      el.onclick = () => {
        const i = +el.dataset.i;
        if (multi) { if (sel[i]) delete sel[i]; else sel[i] = true; render(); return; }   // 多选模式：点行 = 勾选
        entryIdx = i; render();
      };
    });
    // 多选相关的三个按钮（勾选框本身交回给行点击处理，避免"点框触发两次"）
    const multiBtn = q('bookMulti');
    if (multiBtn) multiBtn.onclick = () => { multi = !multi; sel = {}; render(); };
    const selAllBtn = q('bookSelAll');
    if (selAllBtn) selAllBtn.onclick = () => {
      const allOn = visIdx.every(i => sel[i]);
      visIdx.forEach(i => { if (allOn) delete sel[i]; else sel[i] = true; });   // 再点一次 = 取消全选
      render();
    };
    const delSelBtn = q('bookDelSel');
    if (delSelBtn) delSelBtn.onclick = removeSelected;
    /* 2026-09-25 用户：「帮我把深水城 NPC 删一删……我这边删要删 300 多个」——
       一键**清空当前筛选**（先筛「人物」再点它 ⇒ 一次删完全部人物），不用先全选。 */
    const clearTypeBtn = q('bookClearType');
    if (clearTypeBtn) clearTypeBtn.onclick = () => {
      sel = {};
      visIdx.forEach(i => { sel[i] = true; });
      removeSelected();
    };
    /* 用户选 A：一键只删"LLM 自动加的"人物（原著 92 个不动） */
    const clearAiBtn = q('bookClearAi');
    if (clearAiBtn) clearAiBtn.onclick = () => {
      sel = {};
      aiIdx.forEach(i => { sel[i] = true; });
      removeSelected();
    };
    box.querySelectorAll('[data-move]').forEach(b => {
      b.onclick = e => { e.stopPropagation(); move(+b.dataset.move, +b.dataset.d); };
    });
    box.querySelectorAll('[data-del]').forEach(b => {
      b.onclick = e => { e.stopPropagation(); removeEntry(+b.dataset.del); };
    });
    box.querySelectorAll('[data-f]').forEach(b => {
      b.onclick = () => { typeFilter = b.dataset.f; entryIdx = -1; sel = {}; render(); };
    });
    const ae = q('bookAddEntry'); if (ae) ae.onclick = addEntry;
    } finally { box.scrollTop = keepTop; }
  }
  /** 类型筛选条：全部 + 每类（带条数）。点一下就只列那一类（顺序仍是**注入顺序**，只是过滤） */
  function typeChipsHtml(es) {
    const counts = {};
    es.forEach(e => { const t = typeOf(e).id; counts[t] = (counts[t] || 0) + 1; });
    const chip = (id, label, n) => '<button class="fchip' + (typeFilter === id ? ' on' : '') + '" data-f="' + id + '">' +
      esc(label) + ' <b>' + n + '</b></button>';
    return '<div class="fchips">' + chip('', '全部', es.length) +
      ENTRY_TYPES.filter(t => counts[t.id]).map(t => chip(t.id, t.short || t.label, counts[t.id])).join('') + '</div>';
  }
  /** 「人物」筛选下的区域分组：未归属置顶（它就是告警指的那批），其余按区域名分组。
      区域名从**词条**现查（不在 = 悬空引用，归到未归属并说明原因）。 */
  function groupNpcs(es) {
    const nameOf = {};
    es.forEach(e => { if (e && e.type === 'region' && e.id) nameOf[e.id] = e.name || e.id; });
    const un = [], byReg = {};
    es.forEach((e, i) => {
      if (!e || typeOf(e).id !== 'npc') return;
      const rid = (e.npc && e.npc.region) || '';
      if (!rid) { un.push(i); return; }
      if (!nameOf[rid]) { un.push(i); return; }
      (byReg[rid] = byReg[rid] || []).push(i);
    });
    const out = [];
    if (un.length) out.push({ title: '⚠ 未归属', idx: un,
      why: '没写所属区域、或指向的区域词条不存在 —— 建团时他们会被临时塞进起始区域（告警里点的就是这批）' });
    Object.keys(byReg).sort((a, b) => String(nameOf[a]).localeCompare(String(nameOf[b]), 'zh'))
      .forEach(rid => out.push({ title: '📍 ' + nameOf[rid], id: rid, idx: byReg[rid] }));
    return out;
  }
  /** 单条词条的行 HTML（`i` = **原始下标**，行内按钮一律带它，筛选/分组都不影响增删改） */
  /** 2026-09-25 用户选 A：「只删 LLM 自动加的那些人（`ai-npc-*` 这类杂鱼），保留模组原著的 92 个」。
      判定两条（任一命中即"非原著"）：
        ① id 形如 `ai-npc-<n>` —— LLM 草稿/补生成的人物统一由 `llm.js` 的 `mkId('npc')` **系统分配**
           （`idPrefix='ai'`，见 `draftMaker`），**不是模型编的**，所以这个前缀是可靠判据；
        ② 本书**自带实体表** `work.npcs[]` 里没有这个 id —— 且**实体表非空**才用这条
           （空表说明这本来就是手写书，拿它当判据会把全部人物都判成"非原著"）。
      ⚠ 只判**人物**词条；区域（`ai-rg-*`）不在本次范围（用户点名的是 NPC）。 */
  function isAiNpcEntry(e, work) {
    if (!e || typeOf(e).id !== 'npc') return false;
    if (/^ai-npc-\d+$/.test(String(e.id || ''))) return true;
    const canon = (work && work.npcs) || [];
    if (!canon.length) return false;
    return !canon.some(n => n && n.id === e.id);
  }

  function entryItemHtml(es, i) {
    const e = es[i];
    const warn = entryWarn(e, es);
    /* 2026-09-25 用户：「我不能批量自定义删除 NPC，在冒险书管理那里」——多选模式下每行前面加勾选框 */
    const box = multi ? '<input type="checkbox" data-sel="' + i + '"' + (sel[i] ? ' checked' : '') +
      ' style="margin-right:6px;vertical-align:middle">' : '';
    return '<div class="listitem' + (entryIdx === i ? ' sel' : '') + (multi && sel[i] ? ' sel' : '') + '" data-i="' + i + '">' +
      '<div class="li-name">' + box + (i + 1) + '. ' + esc(e.name || '（未命名）') +
      (typeOf(e).id !== 'none' ? '<span class="badge" style="margin-left:6px;color:' + typeOf(e).color + ';border-color:' + typeOf(e).color + '">' + typeOf(e).label + '</span>' : '') +
      '<span class="badge ' + (e.priority === 'constant' ? 'gold' : '') + '" style="margin-left:6px">' +
      (e.priority === 'constant' ? '常驻' : '触发') + '</span>' +
      (warn ? '<span class="warn-tag">⚠</span>' : '') + '</div>' +
      '<div class="li-sub">' + (e.keywords && e.keywords.length ? '关键词 ' + e.keywords.join('/') : '无关键词') +
      ' · ' + (e.content ? e.content.length + ' 字' : '空') + '</div>' +
      '<div class="li-ops">' +
      '<button data-move="' + i + '" data-d="-1"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
      '<button data-move="' + i + '" data-d="1"' + (i === es.length - 1 ? ' disabled' : '') + '>▼</button>' +
      '<button data-del="' + i + '">✕</button>' +
      '</div></div>';
  }
  /** 批量删除（多选模式）：删掉当前勾选的全部词条（**一次改完再重画**，避免边删边重排下标） */
  function removeSelected() {
    const es = entriesOf(work);
    const idx = Object.keys(sel).filter(k => sel[k]).map(Number).filter(i => i >= 0 && i < es.length);
    if (!idx.length) { OD.ui.toast('还没勾选任何词条', 'warn'); return; }
    const byType = {};
    idx.forEach(i => { const t = typeOf(es[i]).label; byType[t] = (byType[t] || 0) + 1; });
    const detail = Object.keys(byType).map(k => k + ' ' + byType[k] + ' 条').join('、');
    const names = idx.slice(0, 5).map(i => '「' + (es[i].name || '未命名') + '」').join('、');
    OD.ui.confirmDlg('删除选中的 ' + idx.length + ' 条词条',
      detail + '（' + names + (idx.length > 5 ? ' 等' : '') + '）。\n删除只改这份草稿，点「保存并退出」才落盘。',
      () => {
        idx.slice().sort((a, b) => b - a).forEach(i => es.splice(i, 1));   // 从后往前删，下标不漂
        sel = {}; entryIdx = -1;
        render();
        OD.ui.toast('已删除 ' + idx.length + ' 条（记得保存并退出）', 'ok');
      }, '删除');
  }

  /* 词条校验（08 一"编辑器校验"） */
  function entryWarn(e, all) {
    const msgs = [];
    if (e.priority !== 'constant' && !(e.keywords && e.keywords.length)) msgs.push('非常驻 + 空关键词 = 永不触发');
    if (e.id && all.some(x => x !== e && x.id === e.id)) msgs.push('id 重复');
    if (e.forceWith && e.forceWith.some(fid => !all.some(x => x.id === fid))) msgs.push('forceWith 引用不存在');
    return msgs;
  }

  /* ---------------- 元信息表单 ---------------- */
  function metaForm() {
    const w = work;
    if (kind === 'worldbook') {
      return `
        <div class="card"><div class="cardtitle">世界书元信息</div>
        ${textRow('id', '标识', 'id', w.id, v => w.id = v, '稳定唯一；强关联指向与状态追踪的钥匙')}
        ${textRow('name', '名称', 'name', w.name, v => w.name = v, '下拉列表显示名')}
        <div class="set-row"><label data-key="description">${zhLabel('描述', 'description')}</label><div class="ctrl">
          <textarea rows="3" id="bf-desc" placeholder="世界观一句话">${esc(w.description || '')}</textarea></div></div>
        </div>
        <div class="card"><div class="cardtitle">说明</div>
        <div class="pvtext">词条编辑在左侧切到"词条"页签。词条数组顺序 = 注入顺序（上移/下移重排）。保存写入 worlds/（自建副本）。</div></div>`;
    }
    const llm = w.llm || {};
    return `
      <div class="card"><div class="cardtitle">剧本元信息</div>
      ${textRow('id', '标识', 'id', w.id, v => w.id = v, '稳定唯一')}
      ${textRow('name', '名称', 'name', w.name, v => w.name = v, '下拉列表显示名')}
      ${textRow('modes', '模式', 'modes', (w.modes || []).join(','), v => w.modes = v.split(',').map(s => s.trim()).filter(Boolean), '逗号分隔：llm / opendice')}
      <!-- 2026-09-26 用户第 2 项：删掉遗留的「关联世界书」输入格（剧本并入世界书后不再需要） -->
      <div class="set-row"><label data-key="description">${zhLabel('描述', 'description')}</label><div class="ctrl">
        <textarea rows="2" id="bf-desc">${esc(w.description || '')}</textarea></div></div>
      </div>
      <div class="card"><div class="cardtitle">${zhLabel('LLM 设定', 'llm')} <span class="hint">空段跳过（08 二）</span></div>
      ${areaRow('worldview', '世界观', 'worldview', llm.worldview, v => llm.worldview = v)}
      ${areaRow('opening', '开场背景', 'opening', llm.opening, v => llm.opening = v)}
      ${areaRow('goal', '目标', 'goal', llm.goal, v => llm.goal = v)}
      ${areaRow('endCondition', '结束条件', 'endCondition', llm.endCondition, v => llm.endCondition = v)}
      ${areaRow('style', '文风', 'style', llm.style, v => llm.style = v)}
      ${areaRow('extra', '附加规则', 'extra', llm.extra, v => llm.extra = v)}
      ${areaRow('openingLine', '开场白', 'openingLine', llm.openingLine, v => llm.openingLine = v, '有=会话首条内容消息；无=LLM 自行开场')}
      <div class="set-row"><label data-key="scanDepth">${zhLabel('递归深度', 'scanDepth')}</label><div class="ctrl">
        <input type="number" min="0" max="5" value="${llm.scanDepth == null ? 5 : llm.scanDepth}" id="bf-scan" style="width:80px">
        <span class="desc">0~5，默认 5</span></div></div>
      ${textRow('dmRules.extra', '作者规则', 'dmRules.extra', ((llm.dmRules && llm.dmRules.extra) || []).join('；'), v => { if (!llm.dmRules) llm.dmRules = { useDefault: true, extra: [] }; llm.dmRules.extra = v.split('；').map(s => s.trim()).filter(Boolean); }, '分号分隔（内置反作弊固定开启）')}
      ${textRow('pool', '数据池', 'pool', (llm.pool || []).join(','), v => llm.pool = v.split(',').map(s => s.trim()).filter(Boolean), '快捷列表过滤（库∩池），逗号分隔；空=全库')}
      </div>
      <div class="card"><div class="cardtitle">${zhLabel('场景', 'scene')} <span class="hint">原始 JSON（08 二，同 ScenarioScene.Data）</span></div>
      <div class="set-row"><label>地形生成</label><div class="ctrl">
        <select id="bfTerrPreset" style="min-width:120px">
          <option value="open">open（开阔）</option>
          <option value="pillars">pillars（柱厅）</option>
          <option value="cave">cave（洞穴）</option>
          <option value="ruins">ruins（废墟）</option>
          <option value="forest">forest（森林）</option>
        </select>
        <input type="text" id="bfTerrSeed" value="1" style="width:100px" title="同种子同图">
        <button class="pvbtn" id="bfTerrGen">🎲 生成并填入</button>
        <button class="pvbtn" id="bfTerrPrev">👁 预览</button>
        <label class="radio"><input type="checkbox" id="bfTerrClearObs"> 清空旧矩形障碍</label>
        <span class="desc">5 预设 + 种子；生成的是 scene.terrain（W8），圆形/多边形由 SVG 层画</span></div></div>
      <div class="set-row"><div class="ctrl" style="max-width:none;width:100%">
        <textarea rows="10" id="bf-scene" style="font-family:Consolas,monospace;font-size:13px;line-height:1.6">${esc(JSON.stringify(w.scene || {}, null, 2))}</textarea>
        <span class="desc">gridWidth/gridHeight/obstacles/spawns/defaultEnemies；解析失败则放弃保存该字段</span>
        <div id="bfTerrPreview" class="bf-terr-preview"></div>
      </div></div>
      </div>`;
  }
  function textRow(key, zh, en, val, set, hint) {
    return `<div class="set-row"><label data-key="${key}">${zhLabel(zh, en)}</label><div class="ctrl">
      <input type="text" value="${esc(val || '')}" data-bf="${key}" style="width:100%">${hint ? '<span class="desc">' + hint + '</span>' : ''}</div></div>`;
  }
  function areaRow(key, zh, en, val, set, hint) {
    return `<div class="set-row"><label data-key="${key}">${zhLabel(zh, en)}</label><div class="ctrl" style="max-width:none;width:100%">
      <textarea rows="2" data-bf="${key}">${esc(val || '')}</textarea>${hint ? '<span class="desc">' + hint + '</span>' : ''}</div></div>`;
  }

  /* ---------------- 词条表单 ---------------- */
  function entryForm() {
    const es = entriesOf(work);
    const e = es[entryIdx];
    if (!e) return '<div class="card"><p class="desc">← 左侧选择或新增一个词条</p></div>';
    const warns = entryWarn(e, es);
    const wb = OD.store.getAllWorldbooks().map(x => x.entries).flat();
    return `
      <div class="card"><div class="cardtitle">词条 ${entryIdx + 1} · ${esc(e.name || '（未命名）')}</div>
      <div class="set-row"><label data-key="name">${zhLabel('名称', 'name')}</label><div class="ctrl">
        <input type="text" id="be-name" value="${esc(e.name || '')}" placeholder="词条名（预览/日志展示）"></div></div>
      <div class="set-row"><label data-key="id">${zhLabel('标识', 'id')}</label><div class="ctrl">
        <input type="text" id="be-id" value="${esc(e.id || '')}" placeholder="稳定唯一，强关联引用目标"></div></div>
      <div class="set-row"><label data-key="priority">${zhLabel('触发类型', 'priority')}</label><div class="ctrl">
        <select id="be-priority">
          <option value="trigger"${e.priority !== 'constant' ? ' selected' : ''}>触发 · 关键词命中注入（缺省）</option>
          <option value="constant"${e.priority === 'constant' ? ' selected' : ''}>常驻 · 每次请求进 systemPrompt</option>
        </select></div></div>
      <div class="set-row"><label data-key="type">${zhLabel('词条类型', 'type')}</label><div class="ctrl">
        <select id="be-type">
          ${ENTRY_TYPES.map(t => '<option value="' + t.id + '"' + (typeOf(e).id === t.id ? ' selected' : '') + '>' + t.label + '（' + t.id + '）</option>').join('')}
        </select>
        <span class="desc" id="be-type-hint">${typeHint(e)}</span></div></div>
      <div class="set-row"><label data-key="keywords">${zhLabel('关键词', 'keywords')}</label><div class="ctrl">
        <input type="text" id="be-keywords" value="${esc((e.keywords || []).join(','))}" placeholder="逗号分隔；常驻忽略">
        ${e.priority !== 'constant' && !(e.keywords && e.keywords.length) ? '<span class="warn-tag">⚠ 空关键词 = 永不触发</span>' : ''}</div></div>
      <div class="set-row"><label data-key="forceWith">${zhLabel('强关联', 'forceWith')}</label><div class="ctrl">
        <input type="text" id="be-force" value="${esc((e.forceWith || []).join(','))}" placeholder="本词条命中时连带解锁的词条标识，逗号分隔">
        ${warns.some(m => m.includes('forceWith')) ? '<span class="warn-tag">⚠ ' + esc(warns.find(m => m.includes('forceWith'))) + '</span>' : ''}</div></div>
      <div class="set-row"><label data-key="tags">${zhLabel('标签', 'tags')}</label><div class="ctrl">
        <input type="text" id="be-tags" value="${esc((e.tags || []).join(','))}" placeholder="逗号分隔；常用值：clue（线索）"></div></div>
      <div class="set-row"><label data-key="recursion">${zhLabel('递归开关', 'recursion')}</label>
        <div class="ctrl" style="flex-direction:column;align-items:flex-start;gap:8px">   <!-- 2026-08-30 修：两个长文本开关横排溢出折行致错位——改竖排 -->
        <label class="radio"><input type="checkbox" id="be-excl"${e.excludeRecursion ? ' checked' : ''}> 排除 <span class="f-en">excludeRecursion</span>（不参与递归命中）</label>
        <label class="radio"><input type="checkbox" id="be-prev"${e.preventRecursion ? ' checked' : ''}> 阻断 <span class="f-en">preventRecursion</span>（内容不再被扫描）</label>
      </div></div>
      <div class="set-row"><label data-key="content">${zhLabel('内容', 'content')}</label><div class="ctrl" style="max-width:none;width:100%">
        <textarea rows="16" id="be-content" placeholder="注入文本，支持 {{player}} 占位符">${esc(e.content || '')}</textarea></div></div>
      ${warns.some(m => m.includes('重复')) ? '<div class="pvtext" style="color:var(--danger)">⚠ ' + esc(warns.find(m => m.includes('重复'))) + '</div>' : ''}
      </div>
      ${typeOf(e).id === 'npc' ? npcForm(e) : ''}
      ${typeOf(e).id === 'region' ? regionForm(e) : ''}
      ${typeOf(e).id === 'item' ? itemForm(e) : ''}
      ${typeOf(e).id === 'monster' ? monsterForm(e) : ''}
      <div class="card"><div class="cardtitle">${zhLabel('引用提示', 'forceWith 目标')}</div>
      <div class="pvtext">强关联可引用：${wb.map(x => x.id).join(' / ') || '（当前无世界书词条）'}（词条标识）</div></div>`;
  }

  /* ---------------- 右侧渲染 + 绑定 ---------------- */
  function renderRight() {
    const box = q('bookRight');
    if (!box) return;   // 同上：取不到容器就静默返回
    if (tab === 'meta') {
      box.innerHTML = metaForm();
      bindMeta();
    } else {
      box.innerHTML = entryForm();
      bindEntry();
    }
  }
  function bindMeta() {
    // 绑定统一按 label 的 data-key（JSON 字段名），label 文案可自由中文化
    qa('[data-bf]').forEach(el => {
      el.oninput = () => {
        const v = el.value;
        if (el.tagName === 'TEXTAREA') {
          const row = el.closest('.set-row');
          const key = row ? (row.querySelector('label').dataset.key || '') : '';
          if (key === 'worldview') work.llm.worldview = v;
          else if (key === 'opening') work.llm.opening = v;
          else if (key === 'goal') work.llm.goal = v;
          else if (key === 'endCondition') work.llm.endCondition = v;
          else if (key === 'style') work.llm.style = v;
          else if (key === 'extra') work.llm.extra = v;
          else if (key === 'openingLine') work.llm.openingLine = v;
        }
      };
    });
    qa('#bf-desc').forEach(el => { el.oninput = () => work.description = el.value; });
    // 单行文本框（set 函数经闭包不太好绑，用 label data-key 匹配）
    qa('.set-row input[type=text]').forEach(el => {
      el.oninput = () => {
        const key = el.closest('.set-row').querySelector('label').dataset.key || '';
        const v = el.value;
        if (key === 'id') work.id = v;
        else if (key === 'name') work.name = v;
        else if (key === 'modes') work.modes = v.split(',').map(s => s.trim()).filter(Boolean);
        else if (key === 'worldbook') work.worldbook = v;
        else if (key === 'dmRules.extra') { if (!work.llm.dmRules) work.llm.dmRules = { useDefault: true, extra: [] }; work.llm.dmRules.extra = v.split('；').map(s => s.trim()).filter(Boolean); }
        else if (key === 'pool') work.llm.pool = v.split(',').map(s => s.trim()).filter(Boolean);
      };
    });
    const scan = q('bf-scan');
    if (scan) scan.oninput = () => { work.llm.scanDepth = Math.max(0, Math.min(5, +scan.value || 5)); };
    const sc = q('bf-scene');
    function paintTerrainPreview(obj) {
      const pv = q('bfTerrPreview');
      if (!pv || !OD.terrain || !OD.terrain.svg) return;
      try { pv.innerHTML = OD.terrain.svg(obj || {}, { cell: 18 }); } catch (e) { pv.innerHTML = ''; }
    }
    if (sc) {
      sc.oninput = () => {
        try { work.scene = JSON.parse(sc.value); sc.style.borderColor = 'var(--ok-border)'; paintTerrainPreview(work.scene); }
        catch (e) { sc.style.borderColor = 'var(--danger-border)'; }
      };
      paintTerrainPreview(work.scene);
    }
    /* W1-07：NPC 头像图片（本地上传，≤150KB；只写本书条目，不碰服务器） */
    const npPortrait = q('bfNpcPortrait'), npPrev = q('bfNpcPortraitPrev');
    if (npPortrait && work.npc) npPortrait.onchange = () => {
      const f = npPortrait.files && npPortrait.files[0];
      if (!f) return;
      if (f.size > 150 * 1024) { OD.ui.toast('头像太大（' + Math.round(f.size / 1024) + 'KB）——请压到 150KB 以内', 'warn'); return; }
      const fr = new FileReader();
      fr.onload = () => {
        const url = String(fr.result || '');
        work.npc.portrait = url;
        if (npPrev) npPrev.src = url;
        OD.ui.toast('已载入头像（保存本页后生效）', 'ok');
      };
      fr.onerror = () => OD.ui.toast('读取头像失败', 'warn');
      fr.readAsDataURL(f);
    };
    const npClear = q('bfNpcPortraitClear');
    if (npClear && work.npc) npClear.onclick = () => {
      delete work.npc.portrait;
      if (npPrev) npPrev.src = '';
      if (npPortrait) npPortrait.value = '';
      OD.ui.toast('已清除头像（保存本页后生效）', 'warn');
    };
    /* W8-06：5 预设 + 种子 → scene.terrain；预览走同一份 OD.terrain.svg。 */
    const tgen = q('bfTerrGen'), tprev = q('bfTerrPrev');
    if (tgen && OD.terrain) tgen.onclick = () => {
      let cur = {};
      try { cur = JSON.parse(sc.value || '{}'); } catch (e) {}
      const preset = (q('bfTerrPreset') && q('bfTerrPreset').value) || 'open';
      const seed = (q('bfTerrSeed') && q('bfTerrSeed').value) || '1';
      const gen = OD.terrain.generate(preset, seed, { gridWidth: cur.gridWidth || 14, gridHeight: cur.gridHeight || 9 });
      cur.gridWidth = gen.gridWidth; cur.gridHeight = gen.gridHeight; cur.terrain = gen.terrain;
      cur.preset = gen.preset; cur.seed = gen.seed;
      if (q('bfTerrClearObs') && q('bfTerrClearObs').checked) cur.obstacles = [];
      work.scene = cur;
      sc.value = JSON.stringify(cur, null, 2);
      sc.style.borderColor = 'var(--ok-border)';
      paintTerrainPreview(cur);
      OD.ui.toast('已生成地形：' + preset + ' / seed ' + seed + '（保存本页才落盘）', 'ok');
    };
    if (tprev) tprev.onclick = () => {
      try { paintTerrainPreview(JSON.parse(sc.value || '{}')); OD.ui.toast('预览已刷新', 'ok'); }
      catch (e) { OD.ui.toast('场景 JSON 解析失败', 'warn'); }
    };
  }
  function bindEntry() {
    const es = entriesOf(work);
    const e = es[entryIdx];
    if (!e) return;   // 未选中词条（占位视图无表单可绑）
    const bind = (id, fn) => { const el = q(id); if (el) el.__bf = fn; };
    bind('be-name', v => { e.name = v; });
    bind('be-id', v => { e.id = v; });
    bind('be-keywords', v => { e.keywords = v.split(',').map(s => s.trim()).filter(Boolean); });
    bind('be-force', v => { e.forceWith = v.split(',').map(s => s.trim()).filter(Boolean); });
    bind('be-tags', v => { e.tags = v.split(',').map(s => s.trim()).filter(Boolean); });
    bind('be-content', v => { e.content = v; });
    q('be-priority').onchange = ev => { e.priority = ev.target.value; };
    q('be-type').onchange = ev => {
      e.type = ev.target.value;
      const h = q('be-type-hint');
      if (h) h.textContent = typeHint(e);
      render();   // 类型切换 → 右侧详情表单刷新（数据子对象已存，不丢）
    };
    q('be-excl').onchange = ev => { e.excludeRecursion = ev.target.checked; };
    q('be-prev').onchange = ev => { e.preventRecursion = ev.target.checked; };
    // 类型详情表单绑定（npc/region/item/monster 子对象）——data-np 点路径 + 数值/逗号分隔修饰
    const subKey = { npc: 'npc', region: 'region', item: 'item', monster: 'monster' }[typeOf(e).id];
    if (subKey) {
      qa('[data-np]', q('bookRight')).forEach(el => {
        el.oninput = () => {
          const o = (e[subKey] = e[subKey] || {});
          const path = el.dataset.np.split('.');
          let t = o;
          for (let i = 0; i < path.length - 1; i++) t = (t[path[i]] = t[path[i]] || {});
          const key = path[path.length - 1];
          const v = el.value;
          if (el.dataset.npnum) t[key] = parseInt(v, 10) || 0;
          else if (el.dataset.nplist) t[key] = v.split(',').map(s => s.trim()).filter(Boolean);
          else t[key] = v;
        };
      });
      qa('[data-np-sel]', q('bookRight')).forEach(el => {
        el.onchange = () => { const o = (e[subKey] = e[subKey] || {}); o[el.dataset.npSel] = el.value; };
      });
      /* 2026-10-10 片 5：库选择器 —— 选中一条 ⇒ **追加 id** 到对应的逗号框，然后走与手打**同一条**写回路径
         （调 box.oninput()，不另写一份保存逻辑）。已有值不动 ⇒ 手写/旧值不会被吃掉。 */
      qa('[data-np-add]', q('bookRight')).forEach(el => {
        el.onchange = () => {
          const host = q('bookRight');
          const box = (host && host.querySelector) ? host.querySelector('[data-np="' + el.dataset.npAdd + '"]') : null;
          if (!box || !el.value) return;
          const cur = String(box.value || '').split(',').map(s => s.trim()).filter(Boolean);
          if (cur.indexOf(el.value) < 0) cur.push(el.value);
          box.value = cur.join(',');
          if (typeof box.oninput === 'function') box.oninput();   // 就地写回草稿
          el.value = '';                                          // 选择器复位
          renderLeft();                                           // 左栏校验警告跟着刷
        };
      });
    }
    // 输入后刷新左栏校验警告（不整体重渲染避免丢焦点）
    qa('input, textarea', q('bookRight')).forEach(el => {
      el.oninput = (ev) => {
        const fn = el.__bf;
        if (fn) { fn(ev.target.value); renderLeft(); }
      };
    });
  }

  /* ---------------- 词条操作 ---------------- */
  function getEntries() { return kind === 'script' ? (work.llm ? work.llm.entries : work.llm = { entries: [] }) : work.entries; }
  function move(i, d) {
    const es = entriesOf(work);
    const j = i + d;
    if (j < 0 || j >= es.length) return;
    const t = es[i]; es[i] = es[j]; es[j] = t;
    entryIdx = j;
    render();
  }
  function addEntry() {
    const es = entriesOf(work);
    sel = {};   // 下标会变，勾选作废
    es.push({ id: '', name: '新词条', priority: 'trigger', type: 'none', keywords: [], forceWith: [], tags: [],
      excludeRecursion: false, preventRecursion: false, content: '' });
    tab = 'entries';
    entryIdx = es.length - 1;
    render();
  }
  function removeEntry(i) {
    const es = entriesOf(work);
    OD.ui.confirmDlg('删除词条', '确定删除词条「' + (es[i].name || '未命名') + '」？', () => {
      es.splice(i, 1);
      entryIdx = -1; sel = {};
      render();
    }, '删除');
  }

  /* ---------------- 保存 ---------------- */
  function save() {
    if (!work.name || !work.name.trim()) { OD.ui.toast('名称不能为空', 'warn'); return; }
    if (!work.id || !work.id.trim()) { OD.ui.toast('标识不能为空', 'warn'); return; }
    const es = entriesOf(work);
    if (es.some(e => e.id && es.filter(x => x.id === e.id).length > 1)) {
      OD.ui.toast('存在重复词条 id', 'warn'); return;
    }
    /* ⚠ 2026-09-26（`gr122`）：`saveUser*` 现在返回 `{ok, reason, bytes}`——**写失败不能当成功**。
       真机症状就是"点了保存、提示也出来了、其实一个字都没落盘"（存储写满时旧实现只 `console.warn`）。
       失败时：留在编辑器里（改动不丢）、给统一人话、**不刷新快照**（关面板时仍会提醒有未保存改动）。 */
    /* 2026-09-26 用户第 7 项真机 bug：**生成 CR 遭遇组后点「保存词条」把它们整份清空了**——
       编辑器只该改"元信息 + 词条"，配比 / 遭遇组 / 冒险设定 / 实体表都不是它的字段，
       但整份 `work` 写回去就把这些段覆盖成了打开时的旧快照。⇒ 落盘前把库里**当前值**合并回来。 */
    const liveAll = (kind === 'script') ? OD.store.getAllScripts() : OD.store.getAllWorldbooks();
    const live = liveAll.find(x => x.id === (editId || work.id));
    if (live) {
      if (kind === 'script') {
        work.llm = work.llm || {};
        ['pool', 'itemPool', 'questItemIdeas', 'encounterSets'].forEach(k => { if (live.llm && live.llm[k] != null) work.llm[k] = live.llm[k]; });
        OD.ADVENTURE_FIELDS.forEach(k => { if (live.llm && live.llm[k] != null) work.llm[k] = live.llm[k]; });
        ['regions', 'npcs', 'chapters'].forEach(k => { if (live[k] != null) work[k] = live[k]; });
      } else {
        ['monsterPool', 'itemPool', 'questItemIdeas', 'encounterSets', 'adventure', 'regions', 'npcs', 'chapters'].forEach(k => { if (live[k] != null) work[k] = live[k]; });
      }
    }
    const wr = (kind === 'script' ? OD.store.saveUserScript(work) : OD.store.saveUserWorldbook(work)) || { ok: true };
    if (!wr.ok) { OD.ui.toast(OD.store.bookWriteMsg(wr), 'warn'); return; }
    OD.ui.toast('已保存到 worlds/（自建副本 · ' + Math.round((wr.bytes || 0) / 1024) + ' KB）', 'ok');
    snapshot0 = safeStr(work);   // ⚠ 不刷新的话 `close()` 会以为"还有未保存改动"再弹一次对话框（保存后立刻被问"要放弃吗"）
    /* 页内挂载（冒书页「📚 词条与配比」段）**保存后不收起** —— 接着改下一条才是常态； */
    if (host === 'overlayRoot') close();
    else { buildOverlay(); render(); }
    if (onSaved) onSaved();
  }
  function saveAs() {
    if (!work.name || !work.name.trim()) { OD.ui.toast('名称不能为空', 'warn'); return; }
    const copy = JSON.parse(JSON.stringify(work));
    copy.id = (copy.id || 'copy') + '-' + Date.now().toString(36);
    copy.name = work.name + '（副本）';
    const wr2 = (kind === 'script' ? OD.store.saveUserScript(copy) : OD.store.saveUserWorldbook(copy)) || { ok: true };
    if (!wr2.ok) { OD.ui.toast(OD.store.bookWriteMsg(wr2), 'warn'); return; }
    OD.ui.toast('已另存为新自建：' + copy.name, 'ok');
    snapshot0 = safeStr(work);   // 改动已落到副本里，退出不再追问
    close();
    if (onSaved) onSaved();
  }
  function removeUser() {
    OD.ui.confirmDlg('删除自建', '确定删除自建「' + work.name + '」？' +
      (isUserCopy(work.id) && (kind === 'script' ? OD.SCRIPTS.some(s => s.id === work.id) : OD.WORLDBOOKS.some(w => w.id === work.id))
        ? '（存在内置同名，删除后回落内置版）' : '（将彻底移除）'), () => {
      if (kind === 'script') OD.store.deleteUserScript(work.id);
      else OD.store.deleteUserWorldbook(work.id);
      OD.ui.toast('已删除自建副本', 'warn');
      reallyClose();   // 删了就不该再问"要不要保存退出"（否则会把刚删掉的内容又存回去）
      if (onSaved) onSaved();
    }, '删除');
  }
  function resetBuiltin() {
    if (!isUserCopy(work.id)) { OD.ui.toast('内置原版未被修改过', 'warn'); return; }
    OD.ui.confirmDlg('重置为内置', '删除自建副本，恢复内置原版？', () => {
      if (kind === 'script') OD.store.deleteUserScript(work.id);
      else OD.store.deleteUserWorldbook(work.id);
      OD.ui.toast('已重置为内置原版', 'ok');
      reallyClose();   // 同上：重置后不该再问"要不要保存退出"
      if (onSaved) onSaved();
    }, '重置');
  }

  /** **只换视角、不动草稿**（2026-09-26）：管理页的「👤 人物 / ⚠ 未归属人物 / ✎ 编辑词条」
      与全景视图的「✎ 编辑词条」都要求"落在那类词条上"。原来一律重挂（`mount` 会把 `work`
      从库里重新读一份）⇒ **页内没保存的改动会被整份丢掉**。现在同一本书只切 `tab`/筛选。 */
  function setView(opts) {
    if (!work) return false;
    if (opts && opts.type !== undefined) typeFilter = opts.type || '';
    tab = 'entries';
    entryIdx = -1; sel = {}; multi = false;
    render();
    return true;
  }

  /** **外部改了这本书 ⇒ 重新从库里读一份**（2026-09-26）：管理页的「🧹 清空全部词条 /
      🤖 采纳草稿 / 🗺 就地补 NPC / 配比」都直接写库，而**页内编辑器的草稿此时是旧的**
      ——不刷新的话，用户下一次点「💾 保存词条」会把刚写进去的东西**整份覆盖掉**（幽灵回滚）。
      ⚠ 因此调用方在写库前应先确认编辑器不脏（见 `panel-book-admin.editorBusy`）。 */
  function reload() {
    if (!work) return false;
    const all = kind === 'script' ? OD.store.getAllScripts() : OD.store.getAllWorldbooks();
    const found = all.find(x => x.id === work.id);
    if (!found) return false;
    const keepTab = tab, keepFilter = typeFilter;
    work = JSON.parse(JSON.stringify(found));
    editId = found.id;   // 2026-09-26 第 7 项：按**原 id** 找库里的当前值（合并编辑器不管的段）
    delete work.source;
    origin = found.source;
    snapshot0 = safeStr(work);
    tab = keepTab; typeFilter = keepFilter; entryIdx = -1; sel = {};
    buildOverlay(); render();
    return true;
  }

  /* ---------------- 2026-09-26 用户第 7 项：与页面共用**同一个保存按钮** ----------------
     `commitInto(target)` 把这份草稿（元信息 + 词条）**并进**目标对象：只改编辑器管的段，
     **配比（pools）/ 遭遇组 / 冒险设定 / 实体表 / 章节** 原样保留 —— 这就是"保存除配比外的所有数据"。
     `markSaved()` 刷新内部快照（脏标消失、关闭不再追问）。 */
  function commitInto(target) {
    if (!work || !target) return false;
    ['id', 'name', 'description'].forEach(k => { if (work[k] != null) target[k] = work[k]; });
    if (Array.isArray(work.modes)) target.modes = work.modes.slice();
    const es = JSON.parse(JSON.stringify(entriesOf(work)));
    if (kind === 'script') target.llm = Object.assign({}, target.llm || {}, { entries: es });
    else target.entries = es;
    return true;
  }
  function markSaved() {
    if (!work) return;
    snapshot0 = safeStr(work);
    if (host !== 'overlayRoot') buildOverlay();
    render();
  }

  return { open, mount, setView, reload, workId: () => (work && work.id) || '',
    isDirty: () => !!(work && safeStr(work) !== snapshot0), unmount: reallyClose, hostOf: () => host,
    commitInto: commitInto, markSaved: markSaved };
})();
