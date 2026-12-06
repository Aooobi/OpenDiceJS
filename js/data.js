/* ==== data.js · 公开骨架（R2 生成） · 2026-12-06 ====
   只保留规则函数 / 演示书 / 规则常量；RACES/CLASSES/SPELLS/ITEMS/MONSTERS 等由
   content-packs/srd-2014/engine/core.js + 内容包提供。
   生成：node js/tools/gen-public-data.js；勿手改。
   ============================================================== */
/* ============================================================
   data.js · 内置数据（对应 Unity Resources/ 只读 JSON）
   结构与 08 文档 v2 / 07 文档 JSON 同构
   ============================================================ */
var OD = window.OD || {};

/* ---------------- 功能开关（2026-11-15 W7-01） ----------------
   原文第 3 条：「全面隐藏 MOD」「不再做 MOD 支持」；数据层保留兼容老档。
   mod=false 时：面板不生成 MOD 入口/导航/编辑/导入导出；mod-data 只读不写。
   测试要测老数据兼容时可显式置 true（见 db-panel/book-admin 测试顶部）。 */
OD.FEATURES = Object.assign({ mod: false, comfy: true, codexReadonly: true }, OD.FEATURES || {});

/* ---------------- 剧本（08 二） ----------------
   ⚠ 2026-09-25 用户：「下拉选项还有以前的残留」——`convoy-ambush`（旅队遇袭）与 `forgotten-land`（遗忘大陆）
   是**测试夹具**（20 个测试文件、268+ 处断言在引用它们），但**用户界面里不该出现**（早先已拍板"只留深水城"）。
   标 `fixture: true` 后：`store.visibleBooks()` / 建团下拉 / 冒险页下拉 / 管理列表一律过滤掉它们，
   而**数据层照旧返回**（`OD.SCRIPTS`/`getAllScripts`/`getAllBooks` 不变）⇒ 测试与老存档都不受影响。 */
OD.SCRIPTS = [
  {
    id: 'convoy-ambush',
    name: '旅队遇袭',
    fixture: true,             // ← 测试夹具：不在任何 UI 入口出现
    description: '商队在林间小道遭地精伏击，护送达人安全撤离或击退敌人。',
    modes: ['llm', 'opendice'],
    worldbook: 'forgotten-land',
    level: 1, difficulty: 0,   // 区域等级（2026-08-26 全局冒险等级：level + difficulty 决定遭遇/商人/LLM 强度约束）
    llm: {
      worldview: '卡什亚大陆——北境诸国与兽人部族的战争余烬未熄，商路与佣兵团在这片土地上交织出各自的命运。',
      opening: '商队由铁壁商行护送的盐铁货物正沿林间小道前行，前方树丛传来鸟群惊飞的声响。',
      goal: '护送达人（NPC 米娅）安全抵达因德利城，或击退伏击的地精。',
      endCondition: '送达成功 / 队伍全灭 / 玩家主动放弃',
      style: '简体中文，第三人称叙述，战斗描写具体到动作与位置，NPC 对话带身份语气。',
      extra: '',
      openingLine: '商队的车轮吱呀作响，林间小道的落叶被碾出两道车辙。前方树丛里，一双绿眼睛一闪而过。',
      scanDepth: 5,
      dmRules: { useDefault: true, extra: ['地精未暴露前不主动进入战斗'] },
      pool: ['goblin', 'goblin-archer', 'goblin-caster', 'wolf'],
      entries: [
        { id: 'secret-letter', name: '密信', priority: 'trigger', type: 'item', keywords: ['密信', '信'],
          tags: ['clue'], forceWith: [], excludeRecursion: false, preventRecursion: false,
          content: '货箱夹层里有一封封蜡密信，落款"灰羽"，内容是向因德利城某军官通报商队行程与守备。' }
      ]
    },
    scene: {
      gridWidth: 14, gridHeight: 9,
      obstacles: [{ x: 7, y: 4, w: 2, h: 2 }],
      spawns: [
        { x: 2, y: 4, isPlayer: true }, { x: 2, y: 5, isPlayer: true },
        { x: 2, y: 3, isPlayer: true }, { x: 3, y: 4, isPlayer: true }
      ],
      defaultEnemies: [{ type: '地精', count: 1 }, { type: '地精弓箭手', count: 1 }, { type: '地精施法者', count: 1 }, { type: '半食人魔', count: 1 }]
    }
  }
];

/* 冒险规模档位（2026-08-26 用户拍板：不要短篇/中篇——电子化战斗快，直接长篇起）：
   长篇 = 跑团 15h+ 内容量（原型 4-6h 打完）/ 史诗 = 跑团 30h+（原型 8h+）；
   scope = LLM 内容量预算（NPC 数/主线支线/遭遇/区域/深度），注入 DM 会话约束生成上限。

   ⚠ 2026-09-24 路线图 **⑤ 复杂度等级**扩展（用户定调：真问题是**内容量与时长脱钩**——
   深水城第 1 章 1 小时就玩尽，**目标每章 3-4 小时**）：
     · 档位扩成 **quick / standard / epic** 三档（`long` 保留为 standard 的**别名**——旧存档、
       旧测试、多人房主设置里存的都是它，不能炸）；
     · 每档新增**章节容量预算**：`hours`（目标时长区间）/ `perRegion`（每区域最少遭遇场数）/
       `questSteps`（每任务最少步数）/ `questItems`（任务物品下限）；
     · 预算语义从"**上限**"改成"**目标区间**"：提示词写"至少…至多…"，生成后用
       `OD.campaignFill` 核对**填充率**、`OD.estimatePlaytime` 估时长 ⇒ 让"这章能玩多久"**可观测**
       （脱钩之所以长期存在，是因为全链路没人算过这件事）。 */
OD.SCOPE_TIERS = {
  quick: { tier: 'quick', label: '速通', npcCount: 6, deepNpc: 2, quests: { main: 1, side: 1 },
    encounters: 8, shops: 1, regions: 2, npcDepth: 'brief',
    hours: [1, 2], perRegion: 4, questSteps: 3, questItems: 4 },
  standard: { tier: 'standard', label: '标准', npcCount: 16, deepNpc: 4, quests: { main: 1, side: 3 },
    encounters: 28, shops: 3, regions: 4, npcDepth: 'rich',
    hours: [3, 4], perRegion: 7, questSteps: 4, questItems: 8 },
  epic: { tier: 'epic', label: '史诗', npcCount: 32, deepNpc: 8, quests: { main: 2, side: 6 },
    encounters: 56, shops: 5, regions: 8, npcDepth: 'epic',
    hours: [6, 9], perRegion: 7, questSteps: 4, questItems: 12 }
};
/* `long` = standard 的别名（2026-08-26 ~ 09-24 唯一默认档；只换 tag/label，内容量同标准） */
OD.SCOPE_TIERS.long = Object.assign({}, OD.SCOPE_TIERS.standard, { tier: 'long', label: '长篇' });
OD.scopeOf = function (tier) {
  const t = (tier && typeof tier === 'object') ? tier.tier : tier;   // 2026-09-24：兼容旧存档存的整份档位对象
  return JSON.parse(JSON.stringify(OD.SCOPE_TIERS[t] || OD.SCOPE_TIERS.standard));
};
/** 档位选择项（UI 与测试共用：index.html 的三档选项 / 多人房主设置 / 交付文案都从这里取，
    避免"档位表改了但三个面板的文案各写一份"的老毛病） */
OD.scopeOptions = function () {
  return ['quick', 'standard', 'epic'].map(k => {
    const t = OD.SCOPE_TIERS[k];
    return { tier: k, label: t.label, hours: t.hours.slice(),
      text: t.label + '（约 ' + t.hours[0] + '-' + t.hours[1] + ' 小时 · NPC ≤ ' + t.npcCount +
        ' · 遭遇 ≤ ' + t.encounters + ' · 区域 ≤ ' + t.regions + '）' };
  });
};
/* 时长模型（分钟）——**按原型实测口径校准**，不是按跑团口径：
   基准数据点 = 用户 2026-09-23 反馈「**深水城第 1 章 1 小时就玩尽**」（当时 `长篇` 档预算 ≈ 12 遭遇 / 10 NPC）。
   按跑团节奏估（一场遭遇 15-30 分钟）会得出"长篇 = 十几小时"，与实测差一个数量级 ——
   **这就是"内容量与时长脱钩"的度量学根源：全链路没人按真实速度算过。**
   系数**故意偏保守**（宁可低估）：低估会让人发现"内容不够"，高估会让人误以为达标。
   ⚠ 这是本功能**唯一的可调旋钮**：真机玩下来觉得估偏了（比如"3 小时实际只玩了 1.5 小时"），
   改这一张表即可，档位预算与达标判定会自动跟着走（`scope-budget.test.js` 锁"预算配满 ⇒ 落在目标区间"）。 */
OD.PLAYTIME_MODEL = {
  encounter: 3,    // 一场预设遭遇（含战斗 + 战后收敛）——电子化战斗一轮几分钟
  questStep: 4,    // 一个任务步（一次调查/对话/跑图/交付）
  npc: 2,          // 一个具名 NPC 的首次交互（商人另计）
  region: 3,       // 一个区域首次探索（地图 + 环境描写 + 首次触发）
  shop: 2,         // 一个商人的挑货/买卖时间（与首次交互是两回事）
  bitpart: 1       // 一个龙套（DM 按需生成的路人，几乎没有独立内容）
};
/** 估算一份档案/存档的内容时长（小时，保留 1 位小数）+ 分项明细（便于解释"为什么是 3.6h"） */
OD.estimatePlaytime = function (camp) {
  const M = OD.PLAYTIME_MODEL;
  const c = camp || {};
  const steps = (c.quests || []).reduce((a, q) => a + ((q.steps || []).length), 0);
  const parts = {
    encounters: (c.encounters || []).length * M.encounter,
    questSteps: steps * M.questStep,
    npcs: (c.npcs || []).length * M.npc,
    regions: (c.regions || []).length * M.region,
    shops: (c.npcs || []).filter(n => n && n.merchant).length * M.shop,
    bitparts: (c.bitparts || []).length * M.bitpart
  };
  const minutes = Object.keys(parts).reduce((a, k) => a + parts[k], 0);
  return { minutes, hours: Math.round(minutes / 6) / 10, parts };
};
/** 内容量核对（⑤ 的判据）：实际内容 vs 该档位预算 —— 达标口径 = **估算时长 ≥ 目标区间下限**
    （用户定的判据就是"每章 3-4 小时"，所以按时间判、不按条数判）。
    返回 `{ ok, hours, target, score, items[], gaps[] }`：`items` 是逐项 got/want（面板据此显示"遭遇 9/12"），
    `gaps` 是没填满的项（人话），`shortHours` = 离目标下限还差多少小时。 */
OD.campaignFill = function (camp, tier) {
  const sc = OD.scopeOf(tier);
  const c = camp || {};
  const steps = (c.quests || []).reduce((a, q) => a + ((q.steps || []).length), 0);
  const wantQuests = (sc.quests && (sc.quests.main + sc.quests.side)) || 1;
  const items = [
    { key: 'encounters', label: '预设遭遇', got: (c.encounters || []).length, want: sc.encounters },
    { key: 'regions', label: '区域', got: (c.regions || []).length, want: sc.regions },
    { key: 'quests', label: '任务链', got: (c.quests || []).length, want: wantQuests },
    { key: 'questSteps', label: '任务步', got: steps, want: wantQuests * sc.questSteps },
    { key: 'npcs', label: 'NPC', got: (c.npcs || []).length, want: sc.npcCount },
    { key: 'questItems', label: '任务物品', got: (c.questItems || []).length, want: sc.questItems }
  ];
  items.forEach(x => { x.rate = x.want ? Math.min(1, x.got / x.want) : 1; x.short = x.got < x.want; });
  const est = OD.estimatePlaytime(c);
  return {
    tier: sc.tier, label: sc.label, hours: est.hours, target: sc.hours.slice(),
    score: Math.round((items.reduce((a, x) => a + x.rate, 0) / items.length) * 100) / 100,
    items, gaps: items.filter(x => x.short).map(x => x.label + ' ' + x.got + '/' + x.want),
    ok: est.hours >= sc.hours[0],
    shortHours: Math.max(0, Math.round((sc.hours[0] - est.hours) * 10) / 10)
  };
};

/* 剧本区域等级（2026-08-26 全局冒险等级机制）：
   正向 = 剧本 level（新剧本/LLM 生成时定）；反向 = 旧剧本无 level 时从 defaultEnemies CR 均值反推（一次性迁移兼容）；
   regionLevel = level + difficulty（-1 轻松 / 0 适度 / +1 困难），钳制 1-9 */
OD.scriptLevel = function (script) {
  if (script && script.level != null) return Math.max(1, Math.min(9, +script.level));
  const foes = (script && script.scene && script.scene.defaultEnemies) || [];
  if (!foes.length) return 1;
  let sum = 0, n = 0;
  foes.forEach(f => {
    const m = OD.findMonster(f.type);
    if (m) { sum += OD.crValue(m.cr); n++; }
  });
  return n ? Math.max(1, Math.min(9, Math.ceil(sum / n))) : 1;
};
OD.regionLevel = function (script) {
  return Math.max(1, Math.min(9, OD.scriptLevel(script) + ((script && script.difficulty) || 0)));
};

/* ---------------- 世界书（08 一：词条体系 v2） ---------------- */
OD.WORLDBOOKS = [
  {
    id: 'forgotten-land',
    name: '遗忘大陆',
    fixture: true,             // ← 测试夹具（同上：数据照旧，UI 不出现）
    description: '北境诸国与兽人战争的古老大陆，商路贯穿其间，旧时代遗迹沉睡在森林与山脉深处。',
    entries: [
      { id: 'fl-tavern', name: '破斧酒馆', priority: 'constant', type: 'region', keywords: ['破斧酒馆'],
        forceWith: ['fl-tavernkeeper'], tags: [],
        content: '因德利城北门外的两层木楼，昏暗油灯、老板娘梅拉。佣兵与行商在此交换消息，墙上挂着半截巨斧，是酒馆名字的来历。' },
      { id: 'fl-city', name: '因德利城', priority: 'constant', type: 'region', keywords: ['因德利城'],
        forceWith: [], tags: [],
        content: '北境最大商埠，灰石城墙，铁壁商行总号所在。城卫军由议会雇佣，对兽人袭击案态度暧昧。' },
      { id: 'fl-tavernkeeper', name: '梅拉', priority: 'trigger', type: 'npc', keywords: ['梅拉'],
        forceWith: [], tags: ['clue'],
        content: '梅拉是前佣兵，右臂有旧伤（弩矢贯穿伤）。对"灰羽"这个代号极其敏感，听闻会神色骤变。' },
      { id: 'fl-forest', name: '黑森林', priority: 'trigger', type: 'region', keywords: ['黑森林'],
        forceWith: ['fl-wolf-pack'], tags: [],
        content: '因德利城以北的针叶林，林间有废弃兽人哨塔，狼群夜间出没。' },
      { id: 'fl-wolf-pack', name: '灰狼群', priority: 'trigger', type: 'monster', keywords: ['狼', '狼群'],
        forceWith: [], tags: ['clue'],
        content: '黑森林的灰狼群被兽人驯养过，部分狼颈挂着兽人部族的骨质项圈——附近有兽人活动的证据。' }
    ]
  }
];

/* ---------------- 角色编辑器数据（07 文档，5/5/5 内置） ---------------- */
OD.RACES = [];

/* ---------------- 2026-09-01 技能熟练项（官方 18 技能，5e 玩家手册） ----------------
   18 技能 → 对应属性（体质无技能）；角色卡/骰子面板/偷窃检定共用 */
OD.SKILL_TABLE = {
  '运动': 'str', '体操': 'dex', '巧手': 'dex', '隐匿': 'dex',
  '奥秘': 'int', '历史': 'int', '调查': 'int', '自然': 'int', '宗教': 'int',
  '驯兽': 'wis', '洞悉': 'wis', '医药': 'wis', '察觉': 'wis', '求生': 'wis',
  '欺瞒': 'cha', '威吓': 'cha', '表演': 'cha', '游说': 'cha'
};
const ALL_SKILLS_18 = Object.keys(OD.SKILL_TABLE);

/* ============================================================
   技能检定加值系统（2026-09-21 用户拍板「按官方对齐」）
   官方口径（PHB'14）：
     · 属性检定加值 = 属性调整值 + 熟练加值（该技能/豁免**已熟练**时）
     · **专精 Expertise**：已熟练的技能改用 **2× 熟练加值**（是替代，不是叠加）
     · **万事通 Jack of All Trades**（吟游诗人 L2+）：**不含熟练加值**的属性检定
       加 **½ 熟练加值（向下取整）** —— 注意它对"未熟练的技能检定"和"纯属性检定"都生效，
       但对**豁免检定无效**（官方明写 ability check，不含 saving throw）
   存放：`p.skills` = 已熟练技能名数组（既有）；`p.expertise` = 已专精技能名数组（本系统新增，恒为 p.skills 子集）
   ⚠ **唯一真源**：所有读点都必须走 `OD.checkBonus()`，不要在别处重算
     （历史教训：视图层复制规则 → 两处算法漂移）
   ============================================================ */
/** 该角色某职业的等级（支持兼职 `p.classes`；兼容英文 id / 中文名）；无该职业 = 0 */
/**
 * 「专精」的获得表（2026-09-21 泛化 + 补游侠）——**唯一真源**。
 *
 * 官方给专精**三个**职业，但每处的**每次项数不同**，故表项形状是 `{ lv: [授予等级…], per: 每次选几项 }`：
 *   · 吟游诗人：**L3 / L10**，每次 **2** 项
 *   · 游荡者  ：**L1 / L6** ，每次 **2** 项
 *   · 游侠    ：**L1**      ，每次 **1** 项（TCE「熟练探险家 · 精明」：选一项已熟练技能，熟练加值翻倍）
 *
 * ⚠ 升级弹层的专精面板原先把职业名**写死成 `curId === 'bard'`** → 游荡者/游侠都拿不到。
 *   现在面板读这张表（`game.js` 的 `needExpertise`），别再写死职业名。
 * ⚠ 游荡者 L1 / 游侠 L1 是**建团时**获得的，升级弹层不会在建团那一刻触发。
 *   弹层改用「**应得总数 vs 已得总数**」判定（`game.js`：`expDue = 已越过的授予等级数 × per`），
 *   于是**下一级升级时会自动补上**（不需要动 `editor.js`）——这条是 2026-09-21 顺手修掉的入口缺口。
 */
OD.EXPERTISE_LEVELS = {
  bard:   { lv: [3, 10], per: 2 },
  rogue:  { lv: [1, 6],  per: 2 },
  ranger: { lv: [1],     per: 1 }
};

/* ============================================================
   战斗风格（2026-09-21 P1）
   数据源 = `dnd参考文件/5eTools可选职业特性整合版.csv` 的「战斗风格」13 条（2014 全量）。
   ⚠ `classes` **直接照 CSV 的「类型」列录入**——那一列就是权威的"哪些职业能选这一条"，
     不要凭印象写（战士 11 / 圣武士 7 / 游侠 7 / 吟游诗人 2，互不相同）。
   ⚠ `mech` 是给规则层读的机械字段（**唯一真源**）：别在 battle.js / combat-core.js 里再写一份
     "哪个 id 是什么意思"的判断表（本项目反复吃过"两本账"的亏）。
   ============================================================ */
OD.FIGHTING_STYLES = [];

/** 每个职业在**哪一级**获得战斗风格（官方 PHB'14：战士 L1 / 圣武士 L2 / 游侠 L2）。
 *  `bard: 0` = 本职不给（2024 是子职业给，本项目没有那两条子职业 → 0 = 永不触发）。 */
OD.FIGHTING_STYLE_LEVEL = { fighter: 1, paladin: 2, ranger: 2, bard: 0 };

/** 该职业**可选**的战斗风格 id 列表（按 `classes` 过滤——唯一真源，界面与校验都读它） */
OD.fightingStylesFor = function (clsId) {
  const want = OD.clsId(clsId);
  return (OD.FIGHTING_STYLES || []).filter(s => (s.classes || []).indexOf(want) !== -1).map(s => s.id);
};
/** 取角色已选风格的**定义**（`p.fightingStyles` 是 id 数组，为将来"多次选择/替换武术"预留） */
OD.fightingStyleDefs = function (p) {
  const ids = (p && p.fightingStyles) || [];
  return ids.map(id => (OD.FIGHTING_STYLES || []).find(s => s.id === id)).filter(Boolean);
};
/** 角色是否具有某风格（读 `p.fightingStyles`；单一出口，别在别处再判一次）
 *  ⚠ 写法注意：`!!(x || []).indexOf(id) !== -1` 是**优先级陷阱**（`!!` 先把 indexOf 变成布尔，
 *    再与 -1 比较 → **恒为真**）。本轮就是这么把三个既有 AC 用例弄红的。 */
OD.hasFightingStyle = function (p, id) {
  return ((p && p.fightingStyles) || []).indexOf(id) !== -1;
};
/** 把各风格的 `mech` 合并成一份"该角色享有的机械加成"（规则层只需读这一个对象） */
OD.fightingStyleMech = function (p) {
  const out = {};
  OD.fightingStyleDefs(p).forEach(s => {
    const m = s.mech || {};
    Object.keys(m).forEach(k => {
      if (typeof m[k] === 'number' && typeof out[k] === 'number') out[k] = Math.max(out[k], m[k]);
      else if (out[k] == null) out[k] = m[k];
    });
  });
  return out;
};
OD.classLevelOf = function (p, clsIdWanted) {  if (!p) return 0;
  const want = OD.clsId(clsIdWanted);
  const list = (p.classes && p.classes.length) ? p.classes : [{ cls: p.cls, level: p.level || 1 }];
  return list.reduce((s, e) => {
    const raw = e && e.cls;
    return OD.clsId(raw) === want ? s + (e.level || 0) : s;
  }, 0);
};
/**
 * CR → 数值（2026-09-21 收口为**唯一真源**）。
 *
 * ⚠ **分数 CR 在数据里是字符串**（`'1/8'` / `'1/4'` / `'1/2'`），而 `parseFloat('1/4')` 得到的是 **1**
 *   （在 `'/'` 处截断）——不是 0.25。摧毁不死生物（CR 阈值）与遭遇预算都踩过这个坑。
 *   `battle.js` 与 `js/tools/verify-encounters.js` 里各有一份**同样的内联映射**，新代码请读这里。
 * @returns {number|null} 无法解析（null/非数值）→ null（调用方据此**跳过**判定，而不是当成 CR 0）
 */
OD.crNum = function (cr) {
  if (cr == null) return null;
  const f = { '1/8': 0.125, '1/4': 0.25, '1/2': 0.5 }[String(cr)];
  if (f != null) return f;
  const v = parseFloat(cr);
  return isNaN(v) ? null : v;
};
/** 熟练加值（按角色等级 1-20 查表） */
OD.profOf = function (p) { return (OD.PROF_BY_LEVEL && OD.PROF_BY_LEVEL[Math.min(20, (p && p.level) || 1)]) || 2; };
/** 是否有「万事通」（吟游诗人 L2+） */
OD.hasJackOfAllTrades = function (p) { return OD.classLevelOf(p, 'bard') >= 2; };
/** 术法点上限（2026-09-21 术士扫荡，官方）：L2 起 = **术士职业等级**（L2=2 … L20=20）；L1 尚未获得 = 0。
    ⚠ 唯一真源：battle.js 盖章与角色卡显示都读这里，别各算一份。 */
OD.sorceryPointMax = function (p) {
  const lv = OD.classLevelOf(p, 'sorcerer');
  return lv >= 2 ? lv : 0;
};

/** 灵活施法（2026-09-21 P2，术士 L2 官方）：**术法点 → 法术位**的兑换价（1 环 2 点 … 5 环 7 点）；
 *  反向（法术位 → 术法点）= 该环阶点数。官方明写**不能生成/消耗高于 5 环** ⇒ 表只到 5。
 *  ⚠ 唯一真源：`combat-core.flexibleCast` 与战斗面板的价目显示都读这里。 */
OD.SORCERY_SLOT_COST = { 1: 2, 2: 3, 3: 5, 4: 6, 5: 7 };

/* ============================================================
   超魔法 + 灵活施法（2026-09-21 P2，数据源 = 5eTools可选职业特性整合版.csv 的「超魔法」10 条）
   ⚠ 这 10 条在 CSV 里**全是 2024/XPHB**（2014 的 PHB/TCE 版本在整合时被去重合并掉了）。
     两版差异只有两条，按 CSV 的 2024 语义落地：
       · **孪生法术**：2014 = 花"法术环级"点让单体法术多打一个目标；**2024 = 花 1 点把有效环阶提升一环**
         （官方 2024 原文：对"因升环施法可额外增加目标"的法术，花 1 点使其有效环阶 +1）。
       · **追踪法术**：2014/TCE = 2 点；**2024 = 1 点**。
   ⚠ `mech` 是规则层唯一真源（别在 combat-core 里再写一份 id→含义的表）。
   ⚠ 官方限制：**除非特别说明，一个法术只能应用一种超魔法**（强效/追踪注明"可与其他超魔法合用"）。
   ============================================================ */
OD.METAMAGIC = [];

/** 超魔法**累计应得数**（官方：L3 选 2 项、L10 再 1 项、L17 再 1 项 ⇒ 累计 2/3/4）。
 *  与 `OD.EXPERTISE_LEVELS` 同款"应得 vs 已得"口径：不足时下一级升级自动补。 */
OD.METAMAGIC_LEVELS = { 3: 2, 10: 3, 17: 4 };
/** 该等级应得的超魔法**累计**项数（术士独立等级；L3 以下 = 0） */
OD.metamagicDue = function (sorLv) {
  let n = 0;
  Object.keys(OD.METAMAGIC_LEVELS).forEach(lv => { if (sorLv >= +lv) n = Math.max(n, OD.METAMAGIC_LEVELS[lv]); });
  return n;
};
/** 角色已选超魔法 id 列表（唯一出口） */
OD.metamagicOf = function (p) { return (p && p.metamagic) || []; };
/** 已选超魔法的**定义**（过滤未知 id） */
OD.metamagicDefs = function (p) {
  return OD.metamagicOf(p).map(id => OD.METAMAGIC.find(m => m.id === id)).filter(Boolean);
};
/** 一组超魔法的合计术法点消耗 */
OD.metamagicCost = function (ids) {
  return (ids || []).reduce((s, id) => {
    const d = OD.METAMAGIC.find(m => m.id === id);
    return s + (d ? d.cost : 0);
  }, 0);
};

/* ============================================================
   魔能祈唤（2026-09-21 P3，邪术师）
   数据源 = `dnd参考文件/5eTools可选职业特性整合版.csv` 的「魔能祈唤」**59 条**（类型列精确匹配）。
   来源分布：PHB 14 / XGE 12 / TCE 5 / XPHB 28；**按英文名去重后仍是 59 条**（无跨版本同名——
   整合版对 2014/2024 同名的条目只保留了一行，所以用户拍板的"去重合并"在 P3 上不产生工作量）。
   ⚠ `mech` 是规则层**唯一真源**（别在 combat-core/battle 里再写一份 id→含义的表）。字段：
     `grant:{id,rest,slot,self}` 免记诵授予法术（rest = will 随意 / long 长休 1 次 / short 短休 1 次；
                                 slot:true = 仍消耗法术位；self:true = 只能以自身为目标）
     `cantripDmg:'cha'`   戏法伤害 + 魅力调整值（苦痛魔爆）
     `cantripRange:N`      戏法射程每职业等级 +N 尺（魔能长枪）
     `blastPush:N` / `blastPull:N` / `blastSlow:N`  魔能爆命中后的推离/拉近/减速（尺）
     `mageArmor`          未着甲 AC = 13 + 敏捷（幽影护甲）
     `tempHp:N`           开战获得 N 点临时生命（邪魔活力）
     `concAdv`            维持专注的体质豁免优势（魔能意志）
     `darkvision:N` / `truesight:N`  盖章（原型无光照判定，作角色数据备用）
     `pactPlus:N`         契约武器攻击/伤害 +N（进阶契约武器）
     `pactExtra:N`        契约武器每回合 N 段（饥渴魔刃 2 / 灭世魔刃 3）
     `lifedrinker`        契约武器命中每回合一次 +1d6（饮命者）
     `smite`              授予「魔能斩」技能（耗契约位）
     `deathWard`          HP 归 0 未死 → 改为 1 HP，长休前一次（守护馈赠）
     `maxHealDice`        一切恢复生命的骰取最大值（永生者赠礼）
     `skillProf:[…]`      写入角色技能熟练（诱导话术）
     `pactBoon:'tome'|'blade'|'chain'`  已由 L3「魔契恩泽」等价发放 ⇒ **永不进祈唤池**
     `readAll`/`noSleep`/`swim`/`talismanD4`/`familiarBuff`  纯叙事盖章（只记账，判定未接）
   ⚠ 处置标记：`todo:true` = **暂缓**（无子系统，见 desc 末的"（简化：暂缓——原因）"）；
     其余条目 desc 末一律带"【已实现…】"或"（简化：降级…）"。
   ⚠ `multi:true` = 官方"可多次选择"的 4 条（苦痛魔爆/斥力魔爆/魔能长枪/原初之一的教习）——
     已选后**仍留在池里**（可再占一个祈唤位）；前三条原型自动代决为「魔能爆」，重复选无额外收益。
   ============================================================ */
OD.INVOCATIONS = [];

/** 魔契师在**该职业等级**累计应得的祈唤项数（官方职业表列 = `OD.CLASSES` 的 warlock.spellTable.invocations，
 *  唯一真源：`[0,2,2,2,3,3,4,4,5,5,5,6,6,6,7,7,7,8,8,8]`，下标 = 职业等级-1；L1 = 0（L2 起才有祈唤）。
 *  与 `OD.EXPERTISE_LEVELS` / `OD.metamagicDue` 同款「**应得 vs 已得**」口径：不足时下一级升级自动补。 */
OD.invocationsDue = function (wlLv) {
  const cl = (OD.CLASSES || []).find(c => c.id === 'warlock');
  const arr = cl && cl.spellTable && cl.spellTable.invocations;
  if (!arr || !(wlLv > 0)) return 0;
  return arr[Math.min(20, Math.floor(wlLv)) - 1] || 0;
};
/** 角色已选祈唤 id 列表（唯一出口，别在别处再读 p.invocations）
 *  ⚠ 写法注意：`!!(x || []).indexOf(id) !== -1` 是**优先级陷阱**（恒真）——写 indexOf 判据不要加 `!!`。 */
OD.invocationsOf = function (p) { return (p && p.invocations) || []; };
/** 角色是否具有某条祈唤 */
OD.hasInvocation = function (p, id) { return ((p && p.invocations) || []).indexOf(id) !== -1; };
/** 已选祈唤的**定义**（过滤未知 id） */
OD.invocationDefs = function (p) {
  return OD.invocationsOf(p).map(id => (OD.INVOCATIONS || []).find(d => d.id === id)).filter(Boolean);
};
/** 角色已知的魔契师戏法 id 列表 */
OD.warlockCantrips = function (p) { return (((p && p.spells) || {}).cantrips || []).slice(); };
/** 从一组 id 里挑出**能造成伤害**的戏法（有伤害骰或有豁免伤害骰） */
OD.damageCantrips = function (ids) {
  return (ids || []).filter(id => {
    const s = OD.SKILLS && OD.SKILLS[id];
    return !!(s && (s.damageDiceSides || (s.save && s.save.dice)));
  });
};
/** 该角色的**已知**法术里有没有这个 id（全环 + 戏法） */
OD.knowsSpell = function (p, id) {
  const sp = (p && p.spells) || {};
  if ((sp.cantrips || []).indexOf(id) !== -1) return true;
  for (let r = 1; r <= 9; r++) if ((sp['level' + r] || []).indexOf(id) !== -1) return true;
  return false;
};
/**
 * 把已选祈唤的 `mech` 合并成一份"该角色享有的机械加成"（与 `OD.fightingStyleMech` 同款口径）——
 * **规则层只读这一个对象**（`Combatant.invMech`），不要在 combat-core/battle 里再写一份 id→含义的表。
 * 规则：数字取**最大**、布尔取**或**、数组取**并集**；
 * `mech.grant`（免记诵授予法术）特殊处理 —— 合并进 `out.grants` **数组**（多条祈唤各授予一个法术，不能合并成一个对象）。
 */
OD.invocationMech = function (p) {
  const out = { grants: [] };
  OD.invocationDefs(p).forEach(d => {
    const m = d.mech || {};
    Object.keys(m).forEach(k => {
      const v = m[k];
      if (k === 'grant') { if (v && v.id) out.grants.push(Object.assign({ inv: d.id, invName: d.name }, v)); return; }
      if (Array.isArray(v)) {
        const cur = out[k] || [];
        v.forEach(x => { if (cur.indexOf(x) === -1) cur.push(x); });
        out[k] = cur;
      } else if (typeof v === 'number') out[k] = Math.max(out[k] || 0, v);
      else if (typeof v === 'boolean') out[k] = !!(out[k] || v);
      else if (out[k] == null) out[k] = v;
    });
  });
  return out;
};
/** 已选祈唤授予的「免记诵法术」清单（`[{inv, invName, id, rest, slot, self}]`） */
OD.invocationGrants = function (p) { return OD.invocationMech(p).grants; };
/**
 * 该角色**此刻可选**的祈唤 id 列表（升级面板的池 + 校验共用，唯一真源）。
 * 过滤口径：
 *  · `lv` ≤ 魔契师职业等级；
 *  · `pact` = 需要对应契约恩泽（刃/书/符/链）；
 *  · `need`：`eb` = 已知魔能爆 / `hex` = 已知脆弱诅咒 / `dmg` = 有能造成伤害的魔契师戏法 /
 *            `rng` = 有射程 ≥ 10 尺的伤害戏法 / `thirsting` = 已选「饥渴魔刃」；
 *  · `mech.pactBoon`（2024 的 书/刃/链之魔契三条）= **已由 L3「魔契恩泽」通道发放** ⇒ 永不进池（不重复占位）；
 *  · 已选过的不再出现，除非该条标了 `multi`（官方"可多次选择"的 4 条）。
 * @param {number} [atLv] 按**哪一级**过滤（升级面板必须传"本次升级后的职业等级" `nextClsLv`——
 *   否则 L1→2 那次会用**当前**职业等级 1 去过滤，把 L2 才解锁的条目全挡掉；省略时取当前职业等级）。
 */
OD.invocationsFor = function (p, atLv) {
  const wlLv = (atLv != null) ? atLv : OD.classLevelOf(p, 'warlock');
  const cantrips = OD.warlockCantrips(p);
  const dmgCantrips = OD.damageCantrips(cantrips);
  const rangeCantrips = dmgCantrips.filter(id => {
    const s = OD.SKILLS && OD.SKILLS[id];
    return !!(s && (s.range || 0) >= 10);
  });
  return (OD.INVOCATIONS || []).filter(d => {
    if (d.mech && d.mech.pactBoon) return false;
    if ((d.lv || 0) > wlLv) return false;
    if (d.pact && (p && p.pactBoon) !== d.pact) return false;
    const need = d.need || null;
    if (need === 'eb' && cantrips.indexOf('eldritch-blast') === -1) return false;
    if (need === 'hex' && !OD.knowsSpell(p, 'hex')) return false;
    if (need === 'dmg' && !dmgCantrips.length) return false;
    if (need === 'rng' && !rangeCantrips.length) return false;
    if (need === 'thirsting' && !OD.hasInvocation(p, 'thirsting-blade')) return false;
    if (!d.multi && OD.hasInvocation(p, d.id)) return false;
    return true;
  }).map(d => d.id);
};

/* ============================================================
   四象宗法门（2026-09-22 P4；数据源 = 5eTools可选职业特性整合版.csv 的「法门」**17 条**）
   官方（PHB'14 四象宗）：L3 起学会「元素同调」+ 选 **1** 项法门，L6/L11/L17 各再选 1 项（**累计 1/2/3/4**）。
   每条法门**消耗气**施展：多数等价于"花气放某个已有法术"，少数是独有攻击。

   字段：
   · `lv`   = 需要的**武僧职业等级**（CSV「等级」列；空 = 0，即 L3 拿到子职业后即可选）；
   · `ki`   = 气消耗（CSV 描述里的"消耗 N 点气"）；
   · `cast` = 等价于施放 `OD.SKILLS` 里的哪个法术（战斗条目**复用**：加载期克隆一份并挂 `kiCost`，
              **不复制字段** —— 避免两本账）；未实现的标 `todo` + 原因；
   · `mech.skill` = 该法门**独有**的战斗技能 id（在 `OD.SKILLS` 里单独定义）；
   · `util` = 纯叙事/探索类（本项目无对应战斗条目）⇒ 只记账、界面标注，不进技能条。

   ⚠ `mech` 是规则层唯一真源；气豁免 DC = **8 + 感知调整值 + 熟练加值**（官方武僧气豁免 DC），
     由 `performSkill` 在 `save.dcFromKi` 标记上现算（见 combat-core.js）。
   ============================================================ */
OD.ELEMENTAL_DISCIPLINES = [];

/** 四象宗法门**累计应得数**（官方：L3 选 1、L6 再 1、L11 再 1、L17 再 1 ⇒ 累计 1/2/3/4） */
OD.ELEMENTS_LEVELS = { 3: 1, 6: 2, 11: 3, 17: 4 };
/** 该武僧等级应得的法门**累计**项数（L3 以下 = 0） */
OD.elementsDue = function (monkLv) {
  let n = 0;
  Object.keys(OD.ELEMENTS_LEVELS).forEach(lv => { if (monkLv >= +lv) n = Math.max(n, OD.ELEMENTS_LEVELS[lv]); });
  return n;
};
/** 角色已选法门 id 列表（唯一出口） */
OD.elementsOf = function (p) { return (p && p.elements) || []; };
/** 已选法门的**定义** */
OD.elementDefs = function (p) {
  return OD.elementsOf(p).map(id => (OD.ELEMENTAL_DISCIPLINES || []).find(d => d.id === id)).filter(Boolean);
};
/** 该角色**可选**的法门 id 列表（按武僧等级过滤 + 已选排除；`atLv` 同 `invocationsFor` 的口径） */
OD.elementsFor = function (p, atLv) {
  const mLv = (atLv != null) ? atLv : OD.classLevelOf(p, 'monk');
  return (OD.ELEMENTAL_DISCIPLINES || []).filter(d => (d.lv || 0) <= mLv && OD.elementsOf(p).indexOf(d.id) === -1).map(d => d.id);
};
/** 已选法门应当挂到技能条上的技能 id（`cast` 类在加载期已克隆进 OD.SKILLS，命名 = `disc-<法门id>`） */
OD.elementSkills = function (p) {
  const out = [];
  OD.elementDefs(p).forEach(d => {
    if (d.mech && d.mech.skill) out.push(d.mech.skill);
    else if (d.cast) out.push('disc-' + d.id);
  });
  return out;
};

/**
 * 奥术回想（2026-09-21 法师扫荡，官方 L1「奥术回想」）——本次短休**可恢复**的法术位。
 *
 * 官方原文：每日 1 次，完成一次短休后恢复若干已消耗的法术位，**所恢复法术位的环阶总和
 * 不得大于「法师等级的一半（向上取整）」**，且**任何一枚的环阶都必须小于 6 环**。
 * （例：4 级法师可恢复总环阶 ≤ 2 —— 一枚 2 环位，或两枚 1 环位。）
 *
 * **唯一真源**：`RestRules.shortRest` 的实际恢复与 `game.js` 的「短休有无收益」判定都读这里，
 * 别在两处各写一份公式（本项目反复吃过"两本账"的亏）。
 * 官方由玩家自选恢复哪几枚；原型没有"选位"弹窗 ⇒ **自动代决：从高环往低环贪心补**
 * （高环位更值钱，且通常比"从低环补"更不容易浪费预算——余数不找零，与官方"不得超预算"一致）；
 * 例：L13 法师预算 7、缺 1×4/2×3/3×3/4×3/5×2 → 补 1 枚 5 环 + 1 枚 2 环 = 正好 7。
 *
 * @returns {{restored:Object<number,number>, spent:number, budgetLeft:number}|null}
 *   无可恢复（非法师 / 今日已用过 / 法术位已满）→ `null`
 */
/* ============================================================================
   2026-10-09 用户第 14 项（真机：「荒野形态德鲁伊单位，调查时不能看到它荒野形态到底是变了什么，
   **判断依据目前只有头像 Emoji**」）+ 第 10 条（「变了个老鼠……又变了个翼龙，结果数据、头像信息
   什么的**都还是老鼠**」）
   ----------------------------------------------------------------------------
   真根因（实测探针）：**变身逻辑本身是对的**（第二次变身的 maxHp/AC/速度都真的换了），
   坏在**表现**——怪物库 400+ 条的单位头像全是同一个 `👹`（生成器写死的），
   于是"老鼠 → 翼龙"在屏幕上**看不出任何区别**，玩家只能理解成"没变"。
   ⇒ 按生物类型给一套**可分辨**的 emoji（野兽/龙/亡灵/异怪/妖精/元素/构装/植物/巨人/邪魔…），
     再按名字里的关键词细化（狼/熊/蛇/鹰/蛛/蝠/蛙…）。这是**纯表现层**，不进规则、不进战斗数值。
   ============================================================================ */
OD.MONSTER_EMOJI = function (name, tags) {
  const n = String(name || '');
  const t = (Array.isArray(tags) ? tags : [tags]).map(x => String(x || '')).join('|');
  // ① 先按名字细化（更具体）
  const NAME_RULES = [
    [/龙|翼龙|伪龙|亚龙/, '🐲'], [/狼|座狼|狼蛛/, '🐺'], [/熊|枭熊/, '🐻'], [/虎|豹|狮|斯芬克斯/, '🐯'],
    [/蛇|蟒|蝰|那迦/, '🐍'], [/蛛|蜘蛛/, '🕷️'], [/蝠|蝙蝠/, '🦇'], [/蛙|蟾/, '🐸'], [/鼠|耗子/, '🐀'],
    [/猫|豹/, '🐱'], [/犬|狗|豺|狐/, '🐕'], [/鹰|隼|鹫|雕|鸟|渡鸦|鸦|枭|猫头鹰|鹏/, '🦅'],
    [/马|驴|骡|骆驼/, '🐴'], [/牛|野牛|牦/, '🐂'], [/羊|山羊|绵羊/, '🐐'], [/猪|野猪|疣猪/, '🐗'],
    [/鹿|麋|驼鹿/, '🦌'], [/象/, '🐘'], [/犀/, '🦏'], [/猿|猩|狒狒|猴/, '🐒'], [/鲨|鱼|鳐|鳗/, '🦈'],
    [/蟹|虾|龙虾/, '🦀'], [/章鱼|乌贼|鱿/, '🐙'], [/蜂|黄蜂|马蜂/, '🐝'], [/蝎/, '🦂'], [/蚁/, '🐜'],
    [/章鱼|鱿/, '🦑'], [/龟|龙龟/, '🐢'], [/蜥|鳄/, '🦎'], [/树|木|藤|花|菌|孢子|蕈/, '🌳'],
    [/吸血鬼|吸血/, '🧛'], [/巫|法师|术士|祭司|萨满/, '🧙'], [/骑士|战士|卫兵|警卫|士兵|老兵/, '⚔️'],
    [/骷髅|骸骨/, '💀'], [/丧尸|僵尸/, '🧟'], [/幽魂|幽灵|怨灵|鬼|亡魂/, '👻'], [/魔鬼|恶魔|邪魔|巴洛/, '😈'],
    [/天使|天族|圣/, '👼'], [/巨人|食人魔|巨魔|山丘/, '🗿'], [/史莱姆|泥怪|软泥/, '🫧'], [/水晶|土元素|石/, '🪨'],
  ];
  for (const [re, e] of NAME_RULES) if (re.test(n)) return e;
  // ② 没命中名字 → 按类型
  const TAG_MAP = { '野兽': '🐾', '龙类': '🐲', '不死生物': '💀', '亡灵': '💀', '异怪': '👁', '妖精': '🧚',
    '精类': '🧚', '元素': '🌪️', '构装': '🤖', '植物': '🌳', '巨人': '🗿', '邪魔': '😈', '天族': '👼',
    '怪兽': '🦖', '泥怪': '🫧', '史拉蟾': '🐸', '类人': '🧑', '人型': '🧑' };
  for (const k in TAG_MAP) if (t.indexOf(k) >= 0) return TAG_MAP[k];
  return '👹';
};

/* ============================================================================
   2026-10-09 用户第 16 项（真机）：「短休点了一次后显示『🎲 短休（无可恢复项）』，
   但**其实这个时候点第二次也需要的**，因为战士、武僧、邪术师都需要短休恢复，少一次很伤。」
   ----------------------------------------------------------------------------
   真根因 = **两本账**：结算在 `RestRules.shortRest`（combat-core，恢复 15 类资源），
   而"有没有收益"的判定却写在 `game.js` 的 `shortRestBlockReason` 里、只列了其中 6 类
   ⇒ 动作如潮/引导神力/诗人激励/荒野形态次数/符文/招牌法术/幸运一击/魔能祈唤/坚韧狂暴
   用完时，判定说"无收益"，其实这一休是会恢复东西的（尤其影响**战士**——卓越骰满但动作如潮空）。
   修法 = 判定与结算**共用唯一真源**：`OD.shortRestGainOf(p)` 返回"本次短休会恢复什么"，
   `game.js` 只问它空不空；测试里再拿 `RestRules.shortRest` 真跑一遍逐条比对（防再次漂移）。
   ⚠ 这里**只做判定、不改状态**（无副作用）——真结算永远只有 `RestRules.shortRest` 一处。
   ============================================================================ */
OD.shortRestGainOf = function (p) {
  if (!p || p.isDead) return [];
  const out = [];
  // ① 掷生命骰回血（召唤物一休直接回满，不掷骰）
  if (p.summoned) { if (p.hp < p.maxHp) out.push('回满生命'); return out; }
  if ((p.hitDiceLeft || 0) > 0 && p.hp < p.maxHp) out.push('掷生命骰回血');
  // ② 契约法术位（邪术师：只回"契约本环"）
  if (p.pact && p.spellSlotMax) {
    const row = (p.classes && p.classes.length && typeof OD.pactRowOf === 'function') ? OD.pactRowOf(p.classes) : null;
    if (row) {
      const ring = Number(Object.keys(row)[0]);
      if (ring > 0 && (p.spellSlots || {})[ring] < row[ring]) out.push('契约法术位回满');
    } else if (Object.keys(p.spellSlotMax).some(r => ((p.spellSlots || {})[r] || 0) < p.spellSlotMax[r])) {
      out.push('契约法术位回满');
    }
  }
  if (p.superiorityMax && OD.superiorityOf(p) < p.superiorityMax) out.push('卓越骰回满');   // 战斗大师
  if (p.kiMax && (p.ki || 0) < p.kiMax) out.push('气点回满');                                // 武僧
  if (p.inspMax && (p.inspShortRest || OD.classLevelOf(p, 'bard') >= 5) && (p.insp || 0) < p.inspMax) out.push('诗人激励回满');
  if (p.wsMax && (p.ws || 0) < p.wsMax) out.push('荒野形态次数回满');                        // 德鲁伊
  if (p.asMax && (p.asLeft || 0) < p.asMax) out.push('动作如潮回满');                        // 战士（用户点名）
  if (p.spMax && p.spRestore4 && (p.sp || 0) < p.spMax) out.push('术法复苏 +4');             // 术士 L20
  if (OD.arcaneRecoverable && OD.arcaneRecoverable(p)) out.push('奥术回想恢复法术位');        // 法师 L1
  if (p.signatureSpells && p.signatureSpells.length) out.push('招牌法术次数');                 // 法师 L20
  if (p.slMax && (p.sl || 0) < p.slMax) out.push('幸运一击');                                // 盗贼 L20
  if (p.invLeft && p.invShort && p.invShort.some(k => p.invLeft[k] != null && p.invLeft[k] < 1)) out.push('魔能祈唤（短休型）');
  if (p.runeLeft && Object.keys(p.runeLeft).some(k => p.runeLeft[k] < (p.runeMax || 1))) out.push('符文激活');   // 符文骑士
  if (p.cdMax && (p.cd || 0) < p.cdMax) out.push('引导神力回满');                            // 牧师
  if (p.relentlessRage && (p.rageSaveDC || 10) !== 10) out.push('坚韧狂暴 DC 重置');          // 野蛮人 L11
  if (p.tlMax && ((p.effects || []).some(e => e && e.name === '力竭') || (p.exhaustion || 0) > 0)) out.push('力竭 −1');   // 游侠 L10
  return out;
};

OD.arcaneRecoverable = function (p) {
  if (!p || !p.spellSlotMax) return null;
  const lv = OD.classLevelOf(p, 'wizard');
  if (lv < 1 || p.arcaneRecoveryUsed) return null;
  let budget = Math.ceil(lv / 2);   // 官方：⌈法师等级 / 2⌉
  const restored = {};
  let spent = 0;
  for (let r = 5; r >= 1 && budget > 0; r--) {   // 官方：任何一枚都必须 < 6 环 ⇒ 最高 5 环
    const max = p.spellSlotMax[r] || 0;
    const cur = (p.spellSlots && p.spellSlots[r]) || 0;
    const miss = Math.max(0, max - cur);
    if (!miss) continue;
    const take = Math.min(miss, Math.floor(budget / r));
    if (take > 0) { restored[r] = take; spent += take * r; budget -= take * r; }
  }
  return spent > 0 ? { restored, spent, budgetLeft: budget } : null;
};
/**
 * 准备式施法的「可准备法术数」上限（2026-09-21，官方 PHB'14）——**唯一真源**。
 *
 * 职业条目用 `prepared` 标记属于哪种公式型别（官方三个准备式职业公式各不相同）：
 *   · `'wis-full'`（德鲁伊 / 牧师）：**感知**调整值 + 等级（至少 1）
 *   · `'int-full'`（法师）        ：**智力**调整值 + 等级（至少 1）
 *   · `'cha-half'`（圣武士）      ：**魅力**调整值 + ⌊等级/2⌋（至少 1）
 *
 * 非准备式职业返回 `null` —— 调用方据此改走 `spellTable.known` 曲线 / `gainPerLevel` 固定值。
 * ⚠ 升级弹层（`game.js` 的 `prepCap`）与聊天升级（`autoLearn`）都读这里，**别各写一份**。
 *
 * @param {object} clsDef 职业条目（`OD.CLASSES` 里的那个，需要有 `prepared`）
 * @param {object} p 角色（读 `p.attributes`）
 * @param {number} lv 该职业的等级
 * @returns {number|null}
 */
OD.preparedCap = function (clsDef, p, lv) {
  const mode = clsDef && clsDef.prepared;
  if (!mode) return null;
  const attrs = (p && p.attributes) || {};
  const mod = k => Math.floor((((attrs[k] != null ? attrs[k] : 10)) - 10) / 2);
  const L = Math.max(1, lv || 1);
  if (mode === 'wis-full') return Math.max(1, mod('wis') + L);
  if (mode === 'int-full') return Math.max(1, mod('int') + L);
  return Math.max(1, mod('cha') + Math.floor(L / 2));
};
/** 该技能是否「专精」（必须同时已熟练——官方要求先熟练才能专精） */OD.isExpertise = function (p, skill) {
  return !!(skill && (p.expertise || []).includes(skill) && (p.skills || []).includes(skill));
};
/**
 * 属性/技能检定加值（**唯一真源**）。返回：
 *   { mod: 掷骰总加值, statV, prof, bonus: 技能加值部分, trained, expertise, halfProf: 是否用了万事通 }
 * skill 传 null/'' = 纯属性检定（无技能归属）——万事通在此**生效**。
 */
OD.checkBonus = function (p, skill, stat) {
  const prof = OD.profOf(p);
  const statV = ((p && p.attributes) || {})[stat] != null ? p.attributes[stat] : 10;
  const trained = !!(skill && (p.skills || []).includes(skill));
  const expertise = OD.isExpertise(p, skill);
  let bonus = 0, halfProf = false;
  if (trained) bonus = expertise ? prof * 2 : prof;
  else if (OD.hasJackOfAllTrades(p)) { bonus = Math.floor(prof / 2); halfProf = true; }
  return { mod: OD.mod(statV) + bonus, statV, prof, bonus, trained, expertise, halfProf };
};

/* ============================================================
   技能展示卡（**唯一真源**）—— 2026-10-14 用户第 1 条：
   「战斗日志中当鼠标移动到日志中的技能名字时，基于一个快速预览技能效果的功能」
   ------------------------------------------------------------
   三处共用这一份文案，**不许在视图层另写一份**：
     · 战斗日志的技能词条（悬停浮卡）
     · 技能条按钮的 title
     · 右栏技能详情卡（点击日志词条打开）
   纯函数、零 DOM、零随机 ⇒ 可直接单测（`js/test/skill-card.test.js`）。
   返回 `{ name, sub, tags: [], facts: [{ k, v }], desc }`；**字段缺失就不写那一行**（绝不编造）。 */
OD.skillCardOf = function (sk, ctx) {
  const s = sk || {};
  const c = ctx || {};
  const facts = [];
  const push = (k, v) => { if (v != null && v !== '') facts.push({ k: k, v: String(v) }); };
  const STAT = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };
  const cat = s.category || 'action';
  const CAT = { spell: '法术', cantrip: '戏法', ritual: '仪式', action: '动作', bonus: '附赠动作',
    legendary: '传奇动作', reaction: '反应', item: '物品', class: '职业动作', maneuver: '战技' };
  const sub = [CAT[cat] || cat, s.level ? s.level + ' 环' : '', s.school || ''].filter(Boolean).join(' · ');
  push('消耗', s.consume === 'bonus' ? '附赠动作' : s.consume === 'reaction' ? '反应' : s.consume === 'ritual' ? '仪式（整回合）' : '动作');
  if (s.legendaryCost) push('传奇消耗', s.legendaryCost + ' 点');
  if (s.kiCost) push('气', s.kiCost + ' 点');
  if (s.uses) push('次数', '每场 ' + s.uses + ' 次');
  if (s.recharge) push('充能', s.recharge + '~6（回合开始掷 d6）');
  /* 2026-10-14「技能文案合一」：下面这批字段原来**只在** battle.js 的 `skillMetaParts` 里写
     （技能条悬浮卡 / 调查面板看得到，日志浮卡与右栏详情卡看不到）——并进唯一真源，两处一起长。 */
  if (s.maneuver) push('战技', '消耗 1 粒卓越骰');
  if (s.dash) push('移动', '疾走：移动力 ×2');
  if (s.advantage === 1) push('优势', '攻击优势');
  if (s.multi) push('多目标', '可选 ' + s.multi + ' 名目标');
  /* 射程与形状 */
  const shapeTxt = s.shape === 'cone' && s.cone ? '锥形 ' + (s.cone.length * 5) + ' 尺（远端 ' + (s.cone.width * 5) + ' 尺）'
    : s.shape === 'line' && s.line ? '线形 ' + (s.line.length * 5) + ' 尺 × ' + (s.line.width * 5) + ' 尺'
      : s.shape === 'ring' ? '以自己为中心 ' + (s.radius || 1) * 5 + ' 尺环'
        : (s.radius ? '半径 ' + (s.radius * 5) + ' 尺圆形' : '');
  push('目标', s.target === 'self' ? '自身' : s.target === 'area' ? '范围（点地/锚点）' : '单体');
  /* 作用对象：`ally` = 只能给友方（祝福/治疗），`both` = 谁都能选。
     ⚠ **别写成"会误伤"**——真实数据里 `both` 不只有攻击型 AOE：庇护术 / 防护善恶（**保护**法术）也是 both，
     那样写就是假信息（2026-10-14 自查抓到，当时全量已起跑 ⇒ 掐掉重跑）。
     原文案在 battle.js 那份里是「🎯 目标：友方 / 任意（含队友）」。 */
  if (s.targetSide === 'ally') push('作用对象', '仅友方');
  else if (s.targetSide === 'both') push('作用对象', '任意（含队友）');
  push('射程', s.range != null ? s.range + ' 尺' : (s.target === 'self' ? '自身' : ''));
  push('范围', shapeTxt);
  /* 命中 / 豁免 */
  if (s.hit != null && s.hit !== 0) push('命中', 'd20+' + s.hit);
  if (s.autoHit) push('命中', '必中');
  if (s.save) {
    push('豁免', (STAT[s.save.stat] || s.save.stat || '') + ' DC ' + (s.save.dc != null ? s.save.dc : '—') +
      (s.save.halfOnSuccess ? '（成功减半）' : ''));
  }
  /* 伤害 / 治疗 */
  const parts = [];
  if (s.heal) {
    const d = (s.damageCount ? s.damageCount + 'd' + s.damageDiceSides : '') + (s.damageBonus ? '+' + s.damageBonus : '');
    push('治疗', d || '恢复生命');
  } else if (s.save && s.save.dice) {
    parts.push(s.save.dice + ' ' + (s.save.type || ''));
  } else if (s.damageCount) {
    parts.push(s.damageCount + 'd' + s.damageDiceSides + (s.damageBonus ? '+' + s.damageBonus : '') +
      ' ' + (s.dmgType || (s.tags || []).join('/')));
  } else if (s.flatDamage != null) {
    parts.push(s.flatDamage + ' 点（固定）');
  }
  (Array.isArray(s.damageParts) ? s.damageParts : []).forEach(p => parts.push(p.dice + (p.type ? ' ' + p.type : '')));
  if (parts.length) push('伤害', parts.join(' + '));
  if (s.tempHp || s.tempHpDice) push('临时生命', (s.tempHpDice ? s.tempHpDice + ' ' : '') + (s.tempHp ? '+' + s.tempHp : ''));
  if (s.push) push('推离', s.push * 5 + ' 尺');
  if (s.pull) push('拉近', s.pull * 5 + ' 尺');
  if (s.displace && s.displace.feet) push('强制位移', '推后 ' + s.displace.feet + ' 尺');
  if (s.teleport) push('瞬移', (s.range || 30) + ' 尺内一处空位');
  if (s.wall) push('造墙', (s.wall.length * 5) + ' 尺 · ' + (s.wall.block ? '阻挡移动' : '穿过受伤害') +
    (s.wall.dice ? ' · ' + s.wall.dice : '') + (s.wall.duration ? ' · ' + s.wall.duration + ' 回合' : ''));
  if (s.summon) push('召唤', (s.summon.name || s.summon.id || '召唤物') + (s.summon.count > 1 ? ' ×' + s.summon.count : ''));
  if (s.groundFx) push('地形', (s.groundFx.name || s.groundFx.type) + (s.groundFx.radius ? '（半径 ' + s.groundFx.radius * 5 + ' 尺）' : '') +
    (((s.groundFx.tags || []).indexOf('difficult-terrain') >= 0) ? ' · 劣势地形' : ''));
  (s.applyEffects || []).forEach(e => push('效果', (e.name || e.id) + (e.duration ? '（' + e.duration + ' 回合）' : '')));
  /* 「专注」取更完整的口径（原 battle.js 那份写了打断后果、卡这份没写 ⇒ 合一后以完整的那份为准）。 */
  if (s.concentration) push('专注', '需要专注（施放其他专注法术会打断）');
  /* ⚠ 这里原来还有一条 `push('目标','自身')`：`target==='self'` 时与上面第 6 条**重复出一行**
     （右栏详情卡里就是两行「目标 自身」）。合一后它会翻倍出现在技能条/调查面板 ⇒ 删掉，目标只由上面那一处写。 */
  /* 升环 */
  if (s.upcast) {
    const u = s.upcast;
    const bits = [];
    if (u.perDice) bits.push('伤害 +' + u.perDice + 'd' + (s.damageDiceSides || (s.save && s.save.dice ? String(s.save.dice).split('d')[1] : 6)));
    if (u.perTarget) bits.push('目标 +' + u.perTarget);
    if (u.perTempHp) bits.push('临时生命 +' + u.perTempHp);
    push('升环', bits.length ? '每高一环：' + bits.join('、') : '可升环');
  }
  return { id: s.id || '', name: s.name || s.id || '技能', sub: sub, facts: facts, desc: String(s.desc || '') };
};

/* 技能事实行 = `skillCardOf` 的**投影**（不是第二份文案）—— 2026-10-14「技能文案合一」：
   技能条悬浮卡 / 调查面板的动作·法术明细原来在 battle.js 另写一份（`skillMetaParts`），
   与日志浮卡 / 右栏详情卡的 `skillCardOf` **两处会漂**（同一个技能两种说法）。现在只留这一份推导。
   `skip` 默认跳过「消耗」——调用方在行首自己写（技能条左列、调查面板 `consOf`）。
   纯函数、零 DOM ⇒ 与卡片同套件单测（`js/test/skill-card.test.js`）。 */
OD.skillFactLines = function (sk, skip) {
  if (!sk) return [];   // 没技能就没行（battle.js 的悬浮卡对 null 也走这里）
  const card = OD.skillCardOf(sk);
  const drop = skip || ['消耗'];
  return card.facts.filter(f => drop.indexOf(f.k) < 0).map(f => f.k + ' ' + f.v);
};

/* 逃离战斗的检定口径（**纯函数、零随机**）—— 2026-10-14 用户第 2 条：
   「打不过的战斗无法逃离，我们该加入一个逃离功能了」+「要记得加入合并请求文本队列」。
   口径（用户 2026-10-14 拍板）：**全队组检定**，DC = 8 + 场上最强敌人的 CR；
   每名站立玩家取『力量/敏捷取优』的检定加值，**队伍里最高的那个**去掷一次 d20。
   返回 `{ dc, best, bestName, roll: null, ok: null }`——掷骰在 battle.js（房主权威）做，这里只给判据。 */
OD.fleeCheck = function (party, foes) {
  const crOf = o => {
    if (!o) return 0;
    if (o.cr != null && o.cr !== '') return OD.crValue(o.cr);
    const m = OD.findMonster && OD.findMonster(o.type || o.id);
    return m ? OD.crValue(m.cr) : 0;
  };
  let cr = 0;
  (foes || []).forEach(f => { const v = crOf(f); if (v > cr) cr = v; });
  /* 官方口径：CR 5 ⇒ DC 13。⚠ CR 可能是 1/4 / 1/2 这种分数 ⇒ DC 会带小数，**向上取整**（4.25 → 5，玩家好读）。 */
  const dc = Math.ceil(8 + cr);
  let best = -99, bestName = '';
  (party || []).forEach(p => {
    if (!p || p.isDead || p.isDown) return;
    const a = (p.attributes || {});
    const strB = OD.mod(a.str != null ? a.str : 10), dexB = OD.mod(a.dex != null ? a.dex : 10);
    /* 豁免熟练：`saveProfAll`（武僧金刚魂）或职业 `saving` 里有力量/敏捷时 + 熟练加值。 */
    const cls = (OD.CLASSES || []).find(c => c && (c.name === p.cls || c.id === p.cls));
    const sav = (cls && cls.saving) || [];
    const profOk = !!p.saveProfAll || sav.indexOf('力量') >= 0 || sav.indexOf('敏捷') >= 0;
    const v = Math.max(strB, dexB) + (profOk ? (OD.profOf ? OD.profOf(p) : 2) : 0);
    if (v > best) { best = v; bestName = p.name || p.id || ''; }
  });
  if (best === -99) { best = 0; bestName = ''; }   // 全员倒地（理论上不会走到这里——那时已全灭）
  return { dc: dc, best: best, bestName: bestName };
};


OD.CLASSES = [];

/* 背景（2026-09-01 官方 13 背景；2026-09-18 用户④：按 5e 不全书《玩家手册/个性与背景/<名>.txt》原文补全全文）
   结构约定：
     · `skills` 技能熟练项 —— 决定机制（角色卡技能表据此加熟练加值），必须与官方一致
     · `tools` / `langs` / `equip` 是车卡展示 + 叙述依据（原型尚无工具/语言熟练的判定消费点）
     · `feature.d` 官方特性全文（原来每背景只有一句白话，用户反馈"选项文本太简单"）
     · `flavor` 官方引言段（右栏开头，给玩家角色定位的上下文）
   ⚠ 本次顺带修正旧表的官方译名偏差：侍僧特性原名「信仰庇护」（旧写"庇护所"）、化外之民「漂泊者」（旧"漫游者"）、
     士兵「军衔」（旧"军人军衔"）、平民英雄「好客乡民」（旧"质朴的勇敢"）、水手「船家路子」（旧"船上的水手"）、
     流浪儿「城中秘密」（旧"城市秘密"）、罪犯「罪犯接头人」（旧"伪装身份"）、艺人「人见人爱」（旧"明星效应"）、
     贵族「特权地位」（旧"身份地位"）、隐士「研究发现」（旧"隐居岁月"）、骗子「假身份」（旧"伪造身份"）、
     公会工匠「公会成员」（旧"公会成员身份"）。
   ⚠ 另修正**漏标**：智者/贵族/化外之民/隐士官方都有语言熟练（「自选两门语言」或「自选一门语言」），旧表全缺。 */
OD.BACKGROUNDS = [];

/* 车卡法术库（施法职业车卡时选择；按 5e 不全书《玩家手册/魔法/法术列表》全量补齐 0+1 环 2026-08-22）
   id 与战斗技能库 OD.SKILLS 对应。**「（叙事法术）」标签只是展示文字**（2026-09-16 定稿）：
   真正决定"能不能战斗使用"的是 `OD.SKILLS[id]` 是否存在（buildSkills/game.js 徽章/领域授予全看它）。
   约定不变量（已由 js/test/data-spells.test.js 锁定）：
     · 有 SKILLS 条目 ⇒ desc **不得**出现「叙事法术」；
     · 无 SKILLS 条目 ⇒ desc **必须**标注「叙事法术」（仪式法术写成「（仪式，叙事法术）」——
       注意 game.js:6518 用 /仪式/ 正则挑「仪式施法者」专长选单，**「仪式」二字不能删**）。
   ⚠ 本约定只适用于**手写的 0/1 环表**；2-9 环由生成物 js/spells.js 产出（desc 用"N环 · …"格式、不带此标签），
     其"是否可战斗"同样由 SKILLS 决定、界面徽章现场派生，不要为了"统一"去改生成物。 */
OD.SPELLS = {};

/* 推荐加点（购点值，不含种族/背景加成）+ 背景 +2/+1 分配 */
OD.RECOMMEND = {
  fighter: { attrs: { str: 15, dex: 13, con: 14, int: 10, wis: 12, cha: 8 }, p2: 'str', p1: 'con' },
  ranger: { attrs: { str: 12, dex: 15, con: 14, int: 10, wis: 13, cha: 8 }, p2: 'dex', p1: 'con' },
  rogue: { attrs: { str: 10, dex: 15, con: 14, int: 12, wis: 8, cha: 13 }, p2: 'dex', p1: 'con' },
  cleric: { attrs: { str: 12, dex: 8, con: 14, int: 10, wis: 15, cha: 13 }, p2: 'wis', p1: 'con' },
  wizard: { attrs: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, p2: 'int', p1: 'con' },
  // 2026-08-22 职业扩充（购点 27 点，不含种族/背景加成）
  sorcerer: { attrs: { str: 8, dex: 13, con: 14, int: 10, wis: 12, cha: 15 }, p2: 'cha', p1: 'con' },
  bard: { attrs: { str: 8, dex: 14, con: 13, int: 10, wis: 12, cha: 15 }, p2: 'cha', p1: 'dex' },
  warlock: { attrs: { str: 8, dex: 14, con: 13, int: 10, wis: 12, cha: 15 }, p2: 'cha', p1: 'con' },
  druid: { attrs: { str: 12, dex: 13, con: 14, int: 10, wis: 15, cha: 8 }, p2: 'wis', p1: 'con' },
  paladin: { attrs: { str: 15, dex: 10, con: 14, int: 8, wis: 12, cha: 13 }, p2: 'str', p1: 'con' },
  monk: { attrs: { str: 12, dex: 15, con: 13, int: 10, wis: 14, cha: 8 }, p2: 'dex', p1: 'wis' },
  barbarian: { attrs: { str: 15, dex: 14, con: 15, int: 10, wis: 8, cha: 8 }, p2: 'str', p1: 'con' }
};

/* 预设角色（世界书遗忘大陆提供的可直选角色） */
OD.PRESETS = [
  { id: 'veteran-zel', name: '老兵泽尔', cls: 'fighter', race: 'half-orc', subrace: null,
    cantrip: null, breath: 'fire', bg: 'soldier', skills: ['运动', '威吓'],
    attrs: { str: 15, dex: 13, con: 14, int: 10, wis: 12, cha: 8 }, p2: 'str', p1: 'con',
    avatar: '⚔️', note: '半兽人战士 · 预设加点（力量型）' },
  { id: 'forest-lyn', name: '林间猎手', cls: 'ranger', race: 'elf', subrace: 'wood-elf',
    cantrip: null, breath: null, bg: 'urchin', skills: ['隐匿', '求生'],
    attrs: { str: 12, dex: 15, con: 14, int: 10, wis: 13, cha: 8 }, p2: 'dex', p1: 'con',
    // Lv1 预设即学推荐法术：猎人印记（战斗核心）+ 疗伤术（续航）
    spells: { cantrips: [], level1: ['hunter-mark', 'cure-wounds'] },
    avatar: '🏹', note: '木精灵游侠 Lv1 · 预设加点（敏捷型）· 初始法术：猎人印记/疗伤术' },
  { id: 'apprentice-lina', name: '学徒莉娜', cls: 'wizard', race: 'elf', subrace: 'high-elf',
    level: 9,   // Lv9 测试高环：法术位 4/3/3/3/1，熟练 +4，戏法伤害 ×2
    cantrip: 'light', breath: null, bg: 'scholar', skills: ['奥术', '调查'],
    attrs: { str: 8, dex: 13, con: 14, int: 19, wis: 12, cha: 10 }, p2: 'int', p1: 'con',
    // int 15 → 两次属性提升（Lv4/Lv8）→ 19
    // 法术书按 Lv9 法师配齐 1-5 环推荐（升级对她不可用——Lv9 上限，初始即配好；unlimitedSpells 战斗全套）
    spells: {
      cantrips: ['firebolt', 'light', 'ray-frost', 'chill-touch'],
      level1: ['magic-missile', 'shield', 'detect-magic', 'false-life'],
      /* gr177：补 `knock`（敲击术，2 环）——区域硬锁的法系解法要用它（用户实测「学徒莉娜没有敲击术？」）。
         ⚠ 只对**新建档**生效；老档得从卷轴学（法师抄写）或升级时选。 */
      level2: ['misty-step', 'scorching-ray', 'mirror-image', 'web', 'knock'],
      level3: ['fireball', 'lightning-bolt', 'haste', 'counterspell'],
      level4: ['ice-storm', 'dimension-door', 'fire-shield', 'greater-invisibility'],
      level5: ['cone-of-cold', 'wall-of-force', 'hold-monster', 'conjure-elemental']
    },
    unlimitedSpells: true,   // 测试用：无视法术位限制（莉娜 = 高环法术测试队员，其他人严格环级）
    avatar: '🔮', note: '高精灵法师 Lv9 · 高环测试队员（法术位 4/3/3/3/1，法术书 1-5 环配齐，含召唤元素）' },
  /* ---- 2026-08-22 职业扩充预设 ---- */
  { id: 'pact-ember', name: '灰烬契约者', cls: 'warlock', race: 'tiefling', subrace: null,
    cantrip: 'thaumaturgy', breath: null, bg: 'scholar', skills: ['奥术', '欺瞒'],
    attrs: { str: 8, dex: 14, con: 13, int: 10, wis: 12, cha: 15 }, p2: 'cha', p1: 'con',
    spells: { cantrips: ['eldritch-blast', 'vicious-mockery', 'chill-touch'], level1: ['hex', 'witch-bolt', 'expeditious-retreat', 'arms-of-hadar'] },
    avatar: '🔮', note: '提夫林邪术师 · 契约魔法——法术位短休恢复' },
  { id: 'stonebreaker', name: '碎石者', cls: 'barbarian', race: 'half-orc', subrace: null,
    cantrip: null, breath: 'fire', bg: 'soldier', skills: ['运动', '威吓'],
    attrs: { str: 15, dex: 14, con: 15, int: 10, wis: 8, cha: 8 }, p2: 'str', p1: 'con',
    avatar: '🪓', note: '半兽人野蛮人 · 狂暴（简化：临时生命）' }
];

OD.ATTRS = [
  { k: 'str', name: '力量', ab: 'STR' }, { k: 'dex', name: '敏捷', ab: 'DEX' },
  { k: 'con', name: '体质', ab: 'CON' }, { k: 'int', name: '智力', ab: 'INT' },
  { k: 'wis', name: '感知', ab: 'WIS' }, { k: 'cha', name: '魅力', ab: 'CHA' }
];
OD.COST = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
OD.ANAME = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };
OD.mod = function (v) { return Math.floor((v - 10) / 2); };
/** 职业（中文名/英文 id）→ 英文 id（兼职 subclasses 映射键，2026-08-24） */
OD.clsId = function (cls) {
  const c = OD.CLASSES.find(x => x.id === cls || x.name === cls);
  return c ? c.id : cls;
};
OD.fmt = function (v) { return (v >= 0 ? '+' + v : '' + v); };

/* ---------------- 职业休息表（法术位/生命骰；升级系统前全 Lv1，长休按此重置） ----------------
   spellSlotMax：null = 非施法者；{} = 半施法者（游侠 Lv1 无法术位）；{ 环级: 数量 } = 全职施法者
   契约魔法（邪术师）：pact 占位——全部法术位同环、短休恢复（职业扩充后启用）
   hitDiceType = 生命骰面数（每粒 = 骰面 + 体质修正，生命骰总数 = 等级） */
OD.CLASS_REST = {
  '战士': { hitDiceType: 10, spellSlotMax: null }, 'fighter': { hitDiceType: 10, spellSlotMax: null },
  '游侠': { hitDiceType: 10, spellSlotMax: {} }, 'ranger': { hitDiceType: 10, spellSlotMax: {} },
  '盗贼': { hitDiceType: 8, spellSlotMax: null }, 'rogue': { hitDiceType: 8, spellSlotMax: null },
  '牧师': { hitDiceType: 8, spellSlotMax: { 1: 2 } }, 'cleric': { hitDiceType: 8, spellSlotMax: { 1: 2 } },
  '法师': { hitDiceType: 6, spellSlotMax: { 1: 2 } }, 'wizard': { hitDiceType: 6, spellSlotMax: { 1: 2 } },
  // 2026-08-22 职业扩充：全职施法者 {1:2} / 半施法者 {}（Lv1 无位）/ 非施法者 null
  '吟游诗人': { hitDiceType: 8, spellSlotMax: { 1: 2 } }, 'bard': { hitDiceType: 8, spellSlotMax: { 1: 2 } },
  '圣武士': { hitDiceType: 10, spellSlotMax: {} }, 'paladin': { hitDiceType: 10, spellSlotMax: {} },
  '德鲁依': { hitDiceType: 8, spellSlotMax: { 1: 2 } }, 'druid': { hitDiceType: 8, spellSlotMax: { 1: 2 } },
  '术士': { hitDiceType: 6, spellSlotMax: { 1: 2 } }, 'sorcerer': { hitDiceType: 6, spellSlotMax: { 1: 2 } },
  '武僧': { hitDiceType: 8, spellSlotMax: null }, 'monk': { hitDiceType: 8, spellSlotMax: null },
  '野蛮人': { hitDiceType: 12, spellSlotMax: null }, 'barbarian': { hitDiceType: 12, spellSlotMax: null },
  // 契约魔法（邪术师）：全位同环 + pact → 短休恢复全部法术位（BG3 式）
  '邪术师': { hitDiceType: 8, spellSlotMax: { 1: 1 }, pact: true }, 'warlock': { hitDiceType: 8, spellSlotMax: { 1: 1 }, pact: true }
};

/* ---------------- 法术位等级表（2026-09-21 按官方对齐：**三类施法者全部放开到 20 级**） ----------------
   三类施法者：全职（法师/牧师/术士/吟游诗人/德鲁依，1-9 环）/ 半施法（游侠/圣武士，1-5 环）/
   契约（邪术师，全位同环 + 短休恢复，1-5 环但级数到 20）
   ⚠ 2026-09-21 用户拍板「放开法术位，按照官方对齐」：此前 full 被**故意封顶 12 级（= 6 环，BG3 式）**、
   half 只到 9 级。现已补齐官方 L13-20（full 出现 7/8/9 环位、half 出现 4/5 环位），
   并同步放开 `slotsAtLevel` / `mixedSlots` 的上限与生成器 `MAX_LVL_OF`（full 9 环、half 5 环）。 */
OD.SPELL_SLOTS = {
  full: {
    1: { 1: 2 }, 2: { 1: 3 }, 3: { 1: 4, 2: 2 }, 4: { 1: 4, 2: 3 }, 5: { 1: 4, 2: 3, 3: 2 },
    6: { 1: 4, 2: 3, 3: 3 }, 7: { 1: 4, 2: 3, 3: 3, 4: 1 }, 8: { 1: 4, 2: 3, 3: 3, 4: 2 }, 9: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 1 },
    10: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 }, 11: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1 }, 12: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1 },
    13: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1 }, 14: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1 },
    15: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 1 }, 16: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 1 },
    17: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 1, 9: 1 },
    18: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 1, 7: 1, 8: 1, 9: 1 },
    19: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2, 7: 1, 8: 1, 9: 1 },
    20: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2, 7: 2, 8: 1, 9: 1 }
  },
  half: {
    1: {}, 2: { 1: 2 }, 3: { 1: 3 }, 4: { 1: 3 }, 5: { 1: 4, 2: 2 },
    6: { 1: 4, 2: 2 }, 7: { 1: 4, 2: 3 }, 8: { 1: 4, 2: 3 }, 9: { 1: 4, 2: 3, 3: 2 },
    10: { 1: 4, 2: 3, 3: 2 }, 11: { 1: 4, 2: 3, 3: 3 }, 12: { 1: 4, 2: 3, 3: 3 },
    13: { 1: 4, 2: 3, 3: 3, 4: 1 }, 14: { 1: 4, 2: 3, 3: 3, 4: 1 },
    15: { 1: 4, 2: 3, 3: 3, 4: 2 }, 16: { 1: 4, 2: 3, 3: 3, 4: 2 },
    17: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 1 }, 18: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 1 },
    19: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 }, 20: { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 }
  },
  pact: {
    1: { 1: 1 }, 2: { 1: 2 }, 3: { 2: 2 }, 4: { 2: 2 }, 5: { 3: 2 },
    6: { 3: 2 }, 7: { 4: 2 }, 8: { 4: 2 }, 9: { 5: 2 }, 10: { 5: 2 },
    11: { 5: 3 }, 12: { 5: 3 }, 13: { 5: 3 }, 14: { 5: 3 }, 15: { 5: 3 },
    16: { 5: 3 }, 17: { 5: 4 }, 18: { 5: 4 }, 19: { 5: 4 }, 20: { 5: 4 }   // 2026-09-07 补 L10-20（官方：L11 起 3 槽、L17 起 4 槽）
  }
};
/** 2026-09-02 契约魔法（邪术师）施放环位：pact 法术按「契约位本环」施放（官方同环槽 + 自动升环；兼职时不再
    误取 full 槽最高键，2026-09-07 修——无 classes 旧数据回退旧 max-key）；否则返回法术自身环级 */
OD.castRingFor = function (p, spellLv) {
  if (p && p.pact && !p.unlimitedSpells) {
    const row = (p.classes && p.classes.length) ? OD.pactRowOf(p.classes) : null;
    if (row) {
      const ring = Number(Object.keys(row)[0]);
      if (ring > 0) return ring;
    }
    const keys = Object.keys((p && p.spellSlotMax) || {}).map(Number).filter(k => k > 0);
    const L = keys.length ? Math.max(...keys) : 1;
    return L;
  }
  return spellLv;
};
/** 战前增益的「敌对标签」黑名单（唯一真源）——效果带这些标签 = 打人/减益，不给战前放。
    `tgt-adv`（被打有优势）/`atk-dis`（自己攻击劣势）/`mark`（猎人印记·脆弱诅咒这类标记敌人）等。 */
OD.HOSTILE_EFF_TAGS = ['tgt-adv', 'atk-dis', 'tgt-dis-ally', 'enfeeble', 'bane', 'frightened', 'fleeing',
  'dot', 'mark', 'stunned', 'paralyzed', 'restrained', 'poisoned', 'charmed', 'blinded', 'deafened',
  'silenced', 'slowed', 'prone', 'sleeping', 'dominated', 'incapacitated'];
/** 「战前可施放的增益」（2026-09-24 用户第 5 项）——**唯一真源**，UI 与结算都读它。
    背景：冒险界面的可施放判定原本只认 召唤/治疗/复活/净化/临时生命（`game.js` 那行 castable 表达式），
    于是 **加速术 / 大步奔行 / 法师护甲 / 祝福术 / 神导术** 这类纯增益被挡在战斗里，玩家没法做战前准备。
    判定口径（保守，四道闸）：
      ① 必须是**法术**（`spell`/`cantrip`）——排除通用动作（撤离/回避）、职业动作、战技、符文、骰池
      ② 带 `applyEffects`（纯叙事法术没有落地效果）
      ③ **完全不是攻击性**（无伤害骰 / 无豁免 / 无攻击检定 / 无 attackRollOnly）
      ④ **效果里没有敌对标签**（见 `HOSTILE_EFF_TAGS`）——挡住 衰弱射线/脆弱诅咒/猎人印记 这类"打敌人"的
    带 `tempHp` 的走原有通道（虚假生命/援助术），不在这里重复处理。
    ⚠ 战前放出来的增益靠 `duration`（回合）计时，而"回合"由**一次合并请求 / 一次短休**推进
    （见 `game.js tickWorldEffects`），长休由 `RestRules.longRest` 全清。 */
OD.isPreCastBuff = function (sk) {
  if (!sk) return false;
  if (sk.category !== 'spell' && sk.category !== 'cantrip') return false;   // ① 只认法术
  if (sk.summon || sk.heal || sk.revive || sk.clearDebuffs) return false;   // 已有专门通道
  if (sk.tempHp || sk.tempHpDice) return false;                             // 同上（虚假生命/援助术）
  const effs = sk.applyEffects;
  if (!Array.isArray(effs) || !effs.length) return false;                    // ②
  if (sk.damage || sk.damageDiceSides || sk.damageCount || sk.damageBonus ||
      sk.save || sk.attack || sk.attackRoll || sk.attackRollOnly || sk.nextHit) return false;   // ③
  if (sk.targetSide === 'enemy') return false;
  const hostile = new Set(OD.HOSTILE_EFF_TAGS);
  for (const e of effs) {
    if (!e) continue;
    if ((e.tags || []).some(t => hostile.has(t))) return false;              // ④
  }
  return sk.target === 'self' || sk.target === 'unit' || sk.target === 'ally' ||
    sk.target === 'both' || !sk.target;
};
/** **冒险界面这一格点下去会干什么**（唯一真源——面板与测试共用，别再各写一份判定）。
    返回 `'cast'`（冒险界面直接施放）/ `'gate'`（开「能开的锁 / 叙事法术」面板）/ `'none'`（只能战斗内用）。
    ⚠ 2026-09-30 `gr187` 用户真机：「🪄 召唤菘蓝树人，**不能在冒险界面召唤**，点开显示的是『这是叙事法术：效果由 DM 在你的行动里裁定』」。
    两条真根因一起收口：
      ① `findSpell` 的最后兜底（`gateSpellOf`）会把**任何在 `OD.SKILLS` 里的东西**都标 `__narrative`
         （`gateSpellOf` 第一句就是"库里同名同 id 的优先用库里的"）⇒ 召唤菘蓝树人这种怪物技能也被当成叙事法术；
      ② 面板里 `narrative` 的三元判断**排在 `castable` 前面** ⇒ 能施放的法术被叙事面板抢走。
    口径：**能施放的一律 'cast'**（召唤/治疗/复活/净化/临时生命/战前增益/仪式）；只有真的开锁·叙事法术才 'gate'。 */
OD.adventureSpellAction = function (sk, sp) {
  const isRitual = !!(sk && sk.ritual) || (!sk && !!(sp && sp.ritual));
  const isBuff = OD.isPreCastBuff(sk);
  const castable = isRitual || isBuff ||
    !!(sk && (sk.summon || sk.heal || sk.revive || sk.clearDebuffs || sk.tempHp || sk.tempHpDice));
  if (castable) return 'cast';
  const id = (sk && sk.id) || (sp && sp.id) || '';
  const gate = !!(OD.GATE_SPELLS && OD.GATE_SPELLS[id]) || !!(sp && sp.__narrative);
  return gate ? 'gate' : 'none';
};
/** 战前增益的持续回合数（取 applyEffects 里最长的那个；没写 duration 的视作不限时） */
OD.preCastBuffRounds = function (sk) {
  const effs = (sk && sk.applyEffects) || [];
  let n = 0;
  effs.forEach(e => { if (e && e.duration > n) n = e.duration; });
  return n;
};
/** 职业 → 施法者类型（full/half/pact/null） */
OD.casterKind = function (cls) {
  const tab = OD.CLASS_REST[cls];
  if (!tab || !tab.spellSlotMax) return null;
  return tab.pact ? 'pact' : Object.keys(tab.spellSlotMax).length ? 'full' : 'half';
};
/** 该等级的法术位满表（非施法者 null；三类均按官方 1-20 级——2026-09-21 放开上限） */
OD.slotsAtLevel = function (cls, level) {
  const kind = OD.casterKind(cls);
  if (!kind) return null;
  const table = OD.SPELL_SLOTS[kind] || OD.SPELL_SLOTS.full;
  const cap = 20;   // 2026-09-21 官方对齐：full 原封顶 12（6 环）、half 原封顶 9，现统一放开到 20
  return table[Math.min(cap, Math.max(1, level || 1))] || {};
};

/* 混合施法者等级（2026-08-24 兼职规则，5e/BG3）：满施法（法师/牧师/德鲁伊/术士/吟游诗人）等级全额、
   半施法（圣武士/游侠）÷2 向下取整、邪术师契约位独立——各职业独立等级，与角色总等级无关 */
OD.mixedCasterLevel = function (classes) {
  let full = 0, pact = 0;
  (classes || []).forEach(c => {
    const kind = OD.casterKind(c.cls);
    if (kind === 'full') full += (c.level || 1);
    else if (kind === 'half') full += Math.floor((c.level || 1) / 2);
    else if (kind === 'pact') pact += (c.level || 1);
  });
  return { full, pact };
};
/** 兼职角色的法术位（简化：pact 位并入同一表；恢复来源区分见 combat-core 短休——pact 只回本环，2026-09-07） */
OD.mixedSlots = function (classes) {
  const { full, pact } = OD.mixedCasterLevel(classes || []);
  const out = {};
  if (full > 0) Object.assign(out, OD.SPELL_SLOTS.full[Math.min(20, Math.max(1, full))] || {});
  if (pact > 0) Object.assign(out, OD.SPELL_SLOTS.pact[Math.min(20, Math.max(1, pact))] || {});
  return out;
};
/** 邪术师契约等级（classes 里 warlock 级数合计；契约位独立等级，2026-09-07 新增） */
OD.pactLevelOf = function (classes) {
  let n = 0;
  (classes || []).forEach(c => { if (OD.clsId(c.cls) === 'warlock') n += (c.level || 1); });
  return n;
};
/** 契约级数 → 契约位行 {环: 数量}（无 warlock 返回 null；pact 行恒单键；L9+ 恒 5 环） */
OD.pactRowOf = function (classes, fallbackLevel) {
  const lv = OD.pactLevelOf(classes) || (fallbackLevel || 0);
  if (!lv) return null;
  return OD.SPELL_SLOTS.pact[Math.min(20, Math.max(1, lv))] || null;
};

/* 属性上限（2026-09-16 用户反馈⑧：原写死 20，用户要求"整体提高队伍角色属性上限"）。
   官方 5e 硬上限 = 30（史诗恩惠/传说物品可达），本原型按 30 落地（NPC 生成提示词本来就是 1-30）。
   改这里即可：ASI 加点、专长 attr 加成、面板文案都读它。 */
OD.ATTR_CAP = 30;

/* ---------------- 专长表（Lv4/8 属性提升时选择；简化 3 项，实际生效） ---------------- */
/* 专长库（2026-08-23 对标 BG3 全量 33 个，用户拍板：就这些，未来不再增加）。
   attr = 属性加成（applyFeat 自动应用，上限 OD.ATTR_CAP = 30，主属性变更联动攻击/AC 派生值）；
   战斗机械效果 = applyFeat 读 feats 数组判断（id 直查，见 game.js/combat-core.js/battle.js）；
   无机制项（护甲熟练/技能熟练/专注豁免/幸运点/战技骰等）标注「叙事/未实现」——简化方案在 d 内 */
OD.FEATS = [];

/* 子职业（流派/副职）库（2026-08-24 对标 BG3 全 12 职业；选择等级 = 该职业**独立等级**而非角色总等级——兼职同理；
   选择时机：牧师/圣武士/术士/邪术师 Lv1、德鲁伊/法师 Lv2、其余 Lv3（CLASSES.subclassLevel）；
   effect 可机械化的直接实现（core/battle 读取 p.subclass），叙事为主标注 desc；战技数据已入库（16 条见 OD.MANEUVERS，2026-08-26） */
OD.SUBCLASSES = {};

/* ---------------- NPC 库（当前区域可交互角色，2026-08-22 框架扩展） ----------------
   与怪物统一模型：每个 NPC 都是"可交谈的战斗单位"（DND 不细分 NPC/怪物界限）——
   combat 字段（size/ac/hp/attackBonus/damageDice/damageBonus/dex）→ 可开战；
   int/cha 属性 → 聊天扮演（LLM 按智力水平扮演）；merchant: true = 可交易（BG3 式）；
   stock = 货物物品 id 列表（物品生成方式待用户补充）；
   聊天 = 子 API 请求（subagent/subapi，联机每人独立会话）；原型模拟回复，接口见 game.js */
OD.NPCS = [
  // 2026-08-27 深度字段（story/secret/motive/personality——冒险档案 NPC 深度呈现/聊天人设注入）：
  // 内置 NPC 手写丰富（rich 级）；LLM 生成档案时覆盖为更贴合当前剧本的版本
  { id: 'mera', name: '梅拉', avatar: '🍺', role: '酒馆老板娘', merchant: true, type: 'tavern', gold: 120,
    size: 'Medium', ac: 15, hp: 12, attackBonus: 4, damageDice: '1d6', damageBonus: 2, dex: 12, int: 12, cha: 14,
    desc: '破斧酒馆的老板娘，前佣兵，右臂有弩矢贯穿旧伤。消息灵通，对"灰羽"代号极其敏感。',
    depth: 'rich', story: '曾是北境佣兵团"铁壁"的弩手，七年前因德利城保卫战右臂中箭退役，用抚恤金盘下破斧酒馆。她看着商路兴衰，暗地里替过往行商传递口信赚外快。',
    secret: '她至今保留着佣兵时代的弩——藏在吧台暗格里，谁要是在酒馆闹事，她会毫不犹豫地掏出来。',
    motive: '攒够钱赎回当年被抵押的老宅，也想知道当年出卖铁壁团的内鬼是谁。',
    personality: '爽利泼辣，嘴上不饶人，但对老主顾和落难的人心软。' },
  { id: 'griffin', name: '达人格里芬', avatar: '🐴', role: '商队首领', merchant: true, type: 'trader', gold: 150,
    size: 'Medium', ac: 14, hp: 15, attackBonus: 4, damageDice: '1d8', damageBonus: 2, dex: 10, int: 12, cha: 12,
    desc: '铁壁商行雇佣的车队首领，经验老到的行商，认得北境每条路。',
    depth: 'rich', story: '跑了二十年北境商路的老把式，从脚夫一路做到车队首领。铁壁商行的货他闭着眼都能数出来——也因此第一个察觉这趟货不对劲。',
    secret: '他在因德利城东门有个相好，偶尔走私一点商行"遗漏"的边角料，从没被抓过。',
    motive: '只求这趟货平安到港、工钱到手——他不信什么大买卖，只信车轮和缰绳。',
    personality: '谨慎务实，话不多，说到路况和行情就滔滔不绝。' },
  { id: 'hooded', name: '灰羽信使', avatar: '🕊️', role: '神秘信使',
    size: 'Medium', ac: 13, hp: 9, attackBonus: 3, damageDice: '1d6', damageBonus: 1, dex: 14, int: 14, cha: 10,
    desc: '披灰斗篷的信使，与密信落款"灰羽"有关联，行踪诡秘。',
    depth: 'rich', story: '"灰羽"是北境地下信鸽网络的名号——专送见不得光的信。这个披斗篷的只是最底层跑腿的，上家是谁、信给谁，他自己也只知一半。',
    secret: '他怀里还有三封没送出去的信——其中一封的收件人，正是因德利城的某位军官。',
    motive: '干完这一票就洗手——最近的活儿越来越危险，风头也越来越紧。',
    personality: '阴郁寡言，警惕性极高，提到"上家"就闭口不谈。' }
];

/* 商人物品生成器（2026-08-22：无 UI，仅系统消息提示；伪随机从分类池加载）
   ⚠ 2026-09-28 `gr166` 用户第 3 条：「作为药剂师，其实应该售卖一些符合它设定的物品」——
   原来只有 3 类，而「药师/药剂/炼金/草药」被映射进 **trader** 池（池里是长剑/短弓/标枪/皮甲）
   ⇒ 药剂师卖刀剑。现在 **8 类、每类手写**（货架真源只在这里）：
     tavern 酒馆饮食 · trader 杂货行商 · armory 铁匠军械 · alchemist 药剂师炼金
     clothier 裁缝皮匠 · bookshop 书商文具 · jeweler 珠宝首饰 · temple 神殿祭祀
   角色 → 货架的唯一真源 = `OD.merchantTypeOf`（见文件下方）；编辑器下拉直接取 `Object.keys(OD.MERCHANT_POOLS)`。
   ⚠ 下面 5 类的 id 全部核对过**存在于 `OD.ITEMS`**（别再写库里没有的 id：`generateMerchantStock` 会静默跳过查不到的）。
   ⚠ 前 3 类的**顺序与成员一个字节都没动**——`stockRand` 是共享的确定性 LCG，
   改动它们会让全量 `battle-flow` 里商人的货架序列整体平移。 */
OD.MERCHANT_POOLS = {
  tavern: ['healing-potion', 'antitoxin', 'camp-supplies', 'camp-supplies', 'camp-supplies', 'bedroll', 'candle', 'hempen-rope', 'sack', 'dagger', 'club', 'light-crossbow',
    'loaf-of-bread', 'meat-pie', 'sausage', 'hunk-of-cheese', 'ale-gallon', 'ale-mug', 'common-wine', 'cider', 'dried-fruit', 'nuts'],   // 2026-09-02 食物补给上架（酒馆主题）
  trader: ['healing-potion', 'camp-supplies', 'camp-supplies', 'camp-supplies', 'longsword', 'dagger', 'shortbow', 'javelin', 'leather-armor', 'studded-leather', 'shield', 'backpack', 'climbers-kit',
    'rations-1day', 'chunk-of-meat', 'salted-meat', 'dried-fish', 'cheese-wheel', 'flour', 'beans'],   // 2026-09-02 商队补给上架
  armory: ['longsword', 'greatsword', 'shortbow', 'light-crossbow', 'dagger', 'handaxe', 'mace', 'shield', 'chain-shirt', 'scale-mail', 'ring-mail', 'healing-potion', 'camp-supplies', 'camp-supplies'],
  /* ---- 2026-09-28 `gr166` 新增 5 类 ---- */
  alchemist: ['healing-potion', 'antitoxin', 'acid', 'alchemists-fire', 'holy-water', 'oil', 'healers-kit', 'component-pouch', 'ball-bearings', 'caltrops', 'camp-supplies', 'camp-supplies', 'dagger'],
  clothier: ['common-clothes', 'fine-clothes', 'costume', 'costume-clothes', 'cloak', 'boots', 'blanket', 'tent', 'two-person-tent', 'sack', 'hempen-rope', 'silk-rope', 'camp-supplies'],
  bookshop: ['book', 'paper', 'parchment', 'ink', 'ink-pen', 'map', 'map-or-scroll-case', 'spellbook', 'component-pouch', 'crystal', 'orb', 'rod', 'staff', 'wand', 'candle', 'camp-supplies'],
  jeweler: ['signet-ring', 'ring', 'necklace', 'mirror', 'hourglass', 'abacus', 'merchants-scale', 'perfume', 'soap', 'bell', 'camp-supplies'],
  temple: ['holy-water', 'emblem', 'reliquary', 'candle', 'healers-kit', 'component-pouch', 'crystal', 'sprig-of-mistletoe', 'totem', 'camp-supplies']
};
/* 独立随机源（确定性 LCG）：生成器不消耗全局 Math.random——避免污染战斗/测试的固定骰序 */
let stockSeed = 20260822;
function stockRand() {
  stockSeed = (stockSeed * 48271) % 2147483647;
  return stockSeed / 2147483647;
}
/** 生成商人货物：dx 骰件数（2-7 件），类型池洗牌取前 N（伪随机方案，独立随机源） */
OD.generateMerchantStock = function (type, level) {
  /* ⚠ 2026-09-28 `gr166`：**未知类型不再静默回退**（「药剂师卖刀剑」就是这么来的）——
     照旧用 trader 池兜底，但每种类型只 `console.warn` 一次，别让库外类型悄悄混过去。 */
  const pool = OD.MERCHANT_POOLS[type];
  if (!pool && type) {
    const w = OD.__stockWarned = OD.__stockWarned || {};
    if (!w[type]) { w[type] = 1; console.warn(`未知商人类别「` + type + `」⇒ 回退到 trader 货架（请补 OD.MERCHANT_POOLS / OD.MERCHANT_ROLE_MAP）`); }
  }
  const poolUse = pool || OD.MERCHANT_POOLS.trader;
  const lv = level || 1;
  const n = 2 + Math.floor(stockRand() * 6);
  // 基础货物池按珍稀度过滤（2026-08-26 全局冒险等级：普通 1-2 / 非普通 3-4 / 稀有 5-6 / 非常稀有 7 / 传说 8+）
  const unlock = OD.LEVEL_BANDS.rarityRank[OD.LEVEL_BANDS.rarityByLevel(lv)] || 1;
  const usable = poolUse.filter(id => {
    const it = OD.findItem(id);
    if (!it) return true;   // 自定义物品（营地补给等）不过滤
    return (OD.LEVEL_BANDS.rarityRank[it.rarity] || 1) <= unlock;
  });
  const stock = usable.slice().sort(() => stockRand() - 0.5).slice(0, n);
  // 营地补给保底：商人货架至少 1 份（长休战略资源，防背包补给断档）
  if (!stock.includes('camp-supplies')) stock.push('camp-supplies');
  // 卷轴按区域等级刷（2026-08-26：环级 ≤ ⌈level/2⌉——替代原纯随机 0-2 个）
  const maxLvl = OD.LEVEL_BANDS.maxScrollLevel(lv);
  /* ⚠ 括号不能省的坑：`&&` 优先于 `||`，写漏了会让非卷轴物品也去读 `x.scroll.skill`（建团直接崩）
     ——2026-10-02 gr208 起这段抽成唯一真源 `OD.scrollOfferedAt`（MOD 法术派生的卷轴也走同一条判据）。 */
  const scrolls = Object.values(OD.ITEMS).filter(x => OD.scrollOfferedAt(x, lv));
  const nScroll = Math.floor(stockRand() * 3);
  for (let i = 0; i < nScroll && scrolls.length; i++) {
    stock.push(scrolls[Math.floor(stockRand() * scrolls.length)].id);
  }
  /* 2026-09-30 `gr191`（H4-A）：**卷轴保底**——用户 BG3 口径「玩家时刻都能买到符合当下等级的卷轴」，
     而原来 0~2 张的随机段有 1/3 概率是 0 张（法师买不到卷轴 = 抄写/门锁解法断供）。
     书商固定多备几张（它就是卖这个的）。
     ⚠ 保底挑选**绝不消耗 `stockRand`**：那是共享的确定性 LCG，多掷一次会把**其后所有商人**的货架
     整体平移（见上方约 2350 的告诫；全量 battle-flow 里有对货架的断言）。这里用 `OD.hash32` 确定性挑。 */
  if (scrolls.length) {
    const isScroll = id => { const it = OD.findItem(id); return !!(it && it.category === 'scroll'); };
    const floor = (type === 'bookshop') ? 3 : 1;
    const cand = scrolls.filter(x => !stock.includes(x.id));
    while (stock.filter(isScroll).length < floor && cand.length) {
      const idx = OD.hash32(type + '|scroll|' + cand.length) % cand.length;
      stock.push(cand.splice(idx, 1)[0].id);
    }
  }
  return stock;
};

/** **这张卷轴在这个等级买得到吗**（唯一判据；2026-10-02 `gr208`，H4「商人卷轴再扩」抽出来的）。
    = `generateMerchantStock` 里那段过滤的同一条口径，抽出来是为了三件事共用一个判据：
      ① 商人货架；② 面板/提示（"这张 MOD 卷轴现在买得到吗"）；③ 测试（不必靠"多刷几次货架"去赌）。
    规则：**叙事卷轴**（没有 `scroll.skill`，如敲击术/秘法锁）永远放行——否则玩家永远买不到、门锁无解；
          战斗卷轴要求 `OD.SKILLS[skill]` 存在，且环级 ≤ ⌈lv/2⌉（`LEVEL_BANDS.maxScrollLevel`）。 */
OD.scrollOfferedAt = function (it, lv) {
  if (!it || it.category !== 'scroll') return false;
  /* ⚠ 2026-10-02 gr208 抓到的**静默缺口**：叙事卷轴（敲击术/秘法锁/解除魔法/侦测魔法/鉴定术/死者交谈）
     在 `scrolls.js` 里**没有 `scroll` 对象**（它们不进战斗技能条，只在门锁/尸体上被 `castNarrative` 消耗），
     而原来那段过滤写的是 `x.category === 'scroll' && x.scroll && …` ⇒ **它们一张都没进过商人货架**。
     `gen-scrolls.js` 里「叙事卷轴也放行——否则玩家永远买不到，门锁就无解」那条口径因此**从未生效**
     （同文件 region-query 的用例甚至已经按"叙事卷轴不受环级上限约束"写了断言，却没人验它到底出不出货）。
     现在按意图放行：叙事卷轴在任何等级都可售。 */
  if (it.narrative) return true;
  if (!it.scroll) return false;
  if (!it.scroll.skill) return true;
  const sk = (OD.SKILLS || {})[it.scroll.skill];
  return !!(sk && (sk.level || 0) <= OD.LEVEL_BANDS.maxScrollLevel(lv));
};
/** 职业词 → 货架类型（**有序**：第一个命中即返回；2026-09-28 `gr166` 用户第 3 条）。
    ⚠ 只放**真正的店铺职业**——"法师/学者/贵族/守卫/信使"不在这里：他们不是商贩，
    挂上货架只会破坏沉浸（聊天面板平白多一个"交易"按钮）。
    ⚠ 词表按"最具体在前"排：`酒馆` 必须在 `商人` 之前，否则"酒馆老板娘"会被 trader 抢走。 */
OD.MERCHANT_ROLE_MAP = [
  [/铁匠|武器|护甲|铠甲|甲匠|工匠|锻造|铸剑|军械|铸甲/, 'armory'],
  [/药师|药剂|炼金|草药|药草|药铺|郎中|医师|大夫/, 'alchemist'],
  [/裁缝|皮匠|鞋匠|制衣|成衣|织工|染匠|毛皮|皮革|服饰|衣铺/, 'clothier'],
  [/书商|书贩|书铺|书店|文具|抄写|制图|地图商|卷轴商|图书/, 'bookshop'],
  [/珠宝|首饰|金匠|银匠|宝石|玉器/, 'jeweler'],
  [/祭司|牧师|神殿|神职|教会|修道|修士|修女|圣职|香烛/, 'temple'],
  [/酒馆|旅店|客栈|酒保|厨师|面包|屠夫|渔夫|猎人|果农|酿酒|跑堂|侍女|食品/, 'tavern'],
  [/商人|商贩|摊主|摊贩|杂货|小贩|行商|货郎|倒卖|典当|店主|售卖|买卖/, 'trader']
];

/** 商人的**货架类型**（唯一真源，2026-09-28 `gr166`）：返回 `OD.MERCHANT_POOLS` 的键；非商人 ⇒ 空串。
    ① `merchant.type`（对象形式——LLM/内置数据）　② `merchant` 是**字符串**（编辑器下拉写的就是字符串）
    ③ 顶层 `type`（老式"布尔 merchant + type"）　④ 都没给类型 ⇒ **按 role 命中 `MERCHANT_ROLE_MAP`**
    ⑤ 显式给了库外类型 ⇒ 原样返回（`generateMerchantStock` 会兜底到 trader 并告警，绝不静默）
    ⚠ 第 ④ 步是**故意的**，对应用户 2026-09-28 的口径「对**潜在的** NPC 均设置为商人」：
    书里实体表（`gen-waterdeep` 生成时 merchant 为空）与老档因此也能开店；
    敌对 NPC 由"`attitude >= 20` 才显示交易按钮"挡住，不会变成"跟反派做买卖"。 */
OD.merchantTypeOf = function (npc) {
  const n = npc || {};
  const pools = OD.MERCHANT_POOLS || {};
  const m = n.merchant;
  const cands = [(m && typeof m === 'object') ? m.type : (typeof m === 'string' ? m : ''), n.type];
  for (let i = 0; i < cands.length; i++) {
    const t = String(cands[i] || '');
    if (t && pools[t]) return t;
  }
  const role = String(n.role || '');
  for (let i = 0; i < OD.MERCHANT_ROLE_MAP.length; i++) {
    if (OD.MERCHANT_ROLE_MAP[i][0].test(role)) return OD.MERCHANT_ROLE_MAP[i][1];
  }
  for (let i = 0; i < cands.length; i++) { const t2 = String(cands[i] || ""); if (t2) return t2; }
  /* ⑥ **明确标了 merchant（布尔 true / 空对象）却既没类型也认不出职业** ⇒ trader（历史兜底）：
     别把"显式声明自己是商人"的人降级成"不是商人"（`region.shops` 名册与交易按钮都吃这一条）。 */
  if (m) return 'trader';
  return '';
};

/** 把一个 NPC 补成"该有的商人样子"（**返回新对象**，不动档案那一份）：
    role 命中货架词表 ⇒ 补 `merchant:{type}` 并**按类型重刷货架**；没命中 ⇒ 原样返回。
    ⚠ 一切"进入会话的 NPC"（建团 / 进区域 / DM 即兴新增）都必须走这里，
    否则又会出现"某个路径上的人不会开店"——2026-09-28 之前**书里的实体表**就是漏的那条路。 */
OD.asMerchant = function (npc, level) {
  const n = npc || {};
  const t = OD.merchantTypeOf(n);
  if (!t) return n;
  const lv = level || n.level || 1;
  return Object.assign({}, n, {
    merchant: (n.merchant && typeof n.merchant === 'object') ? n.merchant : { type: t },
    stock: OD.generateMerchantStock(t, lv)
  });
};

/* ---------------- 全局冒险等级 + LLM 检索协议（2026-08-26 数据层实施） ----------------
   区域等级 1-9 = 4 人同级队伍适度挑战（对应 ENCOUNTERS 表）：
   怪物 CR 过滤 = [level-1, level+1]（弱怪下限 / 精英上限）；
   物品珍稀度解锁：普通 1-2 / 非普通 3-4 / 稀有 5-6 / 非常稀有 7 / 传说 8+；
   卷轴环级 ≤ ⌈level/2⌉；
   检索协议 = 简介注入 + 引用取全量（query_* 返回紧凑行控制 token，getDetail 按 id 取全量；
   校验：LLM 输出 id 必须来自查询结果——getDetail 只接受已知 id） */
OD.LEVEL_BANDS = {
  rarityMinLevel: { 普通: 1, 非普通: 3, 稀有: 5, 非常稀有: 7, 传说: 8 },
  rarityRank: { 普通: 1, 非普通: 2, 稀有: 3, 非常稀有: 4, 传说: 5 },
  rarityByLevel: lv => lv >= 8 ? '传说' : lv >= 7 ? '非常稀有' : lv >= 5 ? '稀有' : lv >= 3 ? '非普通' : '普通',
  maxScrollLevel: lv => Math.ceil(lv / 2),
  crMin: lv => Math.max(0, lv - 1),
  crMax: lv => lv + 1,
  difficultyLabel: d => d === -1 ? '轻松' : d === 1 ? '困难' : '适度'
};
/* ============ 2026-09-30 `gr191`（H4-A）：卷轴/货架等级 = **max(区域等级, 队伍等级)** ============
   用户口径（BG3）：「长休后商人补货，补货会补充符合 CR 等级/冒险等级的卷轴等物品，
   玩家时刻都能买到符合当下等级的卷轴」+「高 CR 等级区域的商人卖高等级物品，理所应当」。
   ⚠ 只对「货架内容」生效，**不进战斗骰序**：`generateMerchantStock` 用的是私有 `stockRand`。 */
/** 角色**总等级**（classes 各项之和；缺 classes 回退顶层 level）。 */
OD.pcTotalLevel = function (p) {
  if (!p) return 1;
  const list = (Array.isArray(p.classes) && p.classes.length) ? p.classes : [{ level: p.level || 1 }];
  const sum = list.reduce((a, c) => a + (Number(c && c.level) || 0), 0);
  return Math.max(1, sum || Number(p.level) || 1);
};
/** 队伍等级（取最高）。 */
OD.partyLevelOf = function (s) {
  const ps = (s && s.party) || [];
  if (!ps.length) return 1;
  return Math.max.apply(null, ps.map(OD.pcTotalLevel));
};
/** 商人货架的**有效等级**：max(区域等级, 队伍等级)，下限 1。 */
OD.merchantStockLevel = function (regionLevel, partyLevel) {
  return Math.max(1, Math.round(Number(regionLevel) || 1), Math.round(Number(partyLevel) || 1));
};
/** CR 字符串 → 数值（'1/4' → 0.25；'4' → 4） */
OD.crValue = function (cr) {
  const m = String(cr).match(/(\d+)\s*\/\s*(\d+)/);
  return m ? +m[1] / +m[2] : (parseFloat(cr) || 0);
};
/** **房规（2026-09-26 用户拍板）**：自然 20 = 必成 / 自然 1 = 必败——**适用于所有 d20 检定与豁免**
    （攻击/死亡豁免本来就是官方规则，这里把它推广到能力检定与豁免）。唯一真源：
    `OD.natCheck(掷出的 d20, 正常算出的成败)` → `{ success, nat }`（nat = 'crit' | 'fail' | ''）。
    ⚠ 传的是**原始 d20**（优势/劣势取高/取低后的那颗），不是被"可靠才能/不屈勇武"抬高过的值。 */
OD.natCheck = function (roll, base) {
  if (roll === 20) return { success: true, nat: 'crit' };
  if (roll === 1) return { success: false, nat: 'fail' };
  return { success: !!base, nat: '' };
};
/* CR 参考表（数值列来自 `dnd参考文件/CR/CR等级各挑战等级的怪物数据.txt`）——
   ⚠ 运行时**铁律：不得读 `dnd参考文件/`**，所以这里内嵌一份只读文案，
   供「🤖 生成 CR 遭遇组」给 LLM 当**强度标尺**（它只影响模型挑怪，不参与任何规则计算）。 */
OD.CR_REF_TEXT = [
  'CR | XP | 熟练 | 护甲AC | 生命HP | 攻击加值 | 伤害/轮 | 豁免DC',
  '0 | 10 | +2 | 13 | 1-6 | +3 | 0-1 | 13',
  '1/8 | 25 | +2 | 13 | 7-35 | +3 | 2-3 | 13',
  '1/4 | 50 | +2 | 13 | 36-49 | +3 | 4-5 | 13',
  '1/2 | 100 | +2 | 13 | 50-70 | +3 | 6-8 | 13',
  '1 | 200 | +2 | 13 | 71-85 | +3 | 9-14 | 13',
  '2 | 450 | +2 | 13 | 86-100 | +3 | 15-20 | 13',
  '3 | 700 | +2 | 13 | 101-115 | +4 | 21-26 | 13',
  '4 | 1100 | +2 | 14 | 116-130 | +5 | 27-32 | 14',
  '5 | 1800 | +3 | 15 | 131-145 | +6 | 33-38 | 15',
  '6 | 2300 | +3 | 15 | 146-160 | +6 | 39-44 | 15',
  '7 | 2900 | +3 | 15 | 161-175 | +6 | 45-50 | 15',
  '8 | 3900 | +3 | 16 | 176-190 | +7 | 51-56 | 16',
  '9 | 5000 | +4 | 16 | 191-205 | +7 | 57-62 | 16',
  '10 | 5900 | +4 | 17 | 206-220 | +7 | 63-68 | 16',
  '11 | 7200 | +4 | 17 | 221-235 | +8 | 69-74 | 17',
  '12 | 8400 | +4 | 17 | 236-250 | +8 | 75-80 | 18'
].join('\n');
/** 怪物检索：按区域等级（CR 范围 [lv-1, lv+1]）过滤 + 池/标签/关键字；
    返回紧凑简介行 "名称|CR|标签"（简介注入）；limit 截断 */
/** 怪物检索：**区域等级（CR 带）/ 池 / 关键字 / 标签**过滤；
    返回 "名称|CR|tags"，limit 截断。
    ⚠ 2026-09-26 用户第 4 项（**口径修正**）：「遭遇的怪，是不是还是按 CR 等级挑的？我们要的是
      **冒险书里指定/LLM 指定的那份怪物列表**」——他是对的，旧实现里池过滤与 CR 过滤是**并列**的：
        `if (pool && !pool.includes(...)) return false; if (c < crMin || c > crMax) return false;`
      ⇒ 书里点名的怪只要 CR 不在该区域档位内就**被静默砍掉**（深水城第 1 章的巨魔 CR5 在 Lv1 区域
      根本出不来，而"巨魔从竖井爬出来"正是那一章的开场戏）。
      **新口径：给了 `pool` 就是"作者点名"，CR 带不再参与**（池优先）；只有**没给池**、
      或调用方**显式**传了 `crMin/crMax` 时才按等级带过滤。 */
OD.queryMonsters = function (opts) {
  const o = opts || {};
  const lv = o.level || 1;
  const pool = o.pool && o.pool.length ? o.pool : null;
  const explicitCr = o.crMin != null || o.crMax != null;
  const byLevel = !pool || explicitCr;      // 池优先：有池且没显式指定 CR ⇒ 不套等级带
  const crMin = o.crMin != null ? o.crMin : OD.LEVEL_BANDS.crMin(lv);
  const crMax = o.crMax != null ? o.crMax : OD.LEVEL_BANDS.crMax(lv);
  const kw = (o.kw || '').toLowerCase();
  const list = OD.MONSTERS.filter(m => {
    if (pool && !pool.includes(m.id) && !pool.includes(m.name)) return false;
    if (byLevel) {
      const c = OD.crValue(m.cr);
      if (c < crMin || c > crMax) return false;
    }
    if (o.tags && !(m.tags || []).some(t => t.indexOf(o.tags) !== -1)) return false;
    if (kw && (m.name + '|' + (m.desc || '')).toLowerCase().indexOf(kw) === -1) return false;
    return true;
  });
  const out = list.map(m => m.name + '|CR' + m.cr + '|' + (m.tags || []).join('/'));
  return o.limit ? out.slice(0, o.limit) : out;
};
/* ---------------- CR 遭遇组（2026-09-26 用户第 10 项） ----------------
   用户原话：「冒险战斗遭遇调用时肯定是调用 CR 等级这种格式，所以建议单独再开一个冒险书内的可编辑项…
   代表当前冒险书的 CR 等级遭遇生成列表组…冒险时直接触发取用这些预设组；库里那套 CR 挑选保留为兜底」。
   用户拍板：**剧情遭遇组与公用遭遇组分开**（LLM 生成也分开）；剧情组**带区域/章节标签**。
   数据落在书（或剧本 `llm`）上：`encounterSets = [{ id, kind:'story'|'public'|'ambient', label, cr,
     chapter(0=通用), region(区域 id/名，''=任意), enemies:[{type,count}], note }]`。
   消费口径：**预设组 > 池 > CR 带**（见 game.js 的 nwCreateEncounter / triggerFight 与建团物化）。

   ⚠ 2026-10-19 用户（新增第三类 `kind:'ambient'` = **非剧情遭遇/万能遭遇**）：
     「不光有主线剧情、区域推进用的遭遇战斗，也可以有很多常见的战斗。比如玩家犯法、到处惹事，
       会有当地地区的警卫、守卫之类的东西过来发起战斗，DM 却只能从已有的用来推进剧情、区域的战斗来打架，
       有时还会导致无意打开通往某些区域的路，这不符合预期。」
     ⇒ 口径：**不进档案、不进任务、不解锁区域、不计入剩余内容/章节完成度**，DM 随时可触发、可重复使用。
       落地同一份 `encounterSets`（换一个 kind，复用面板/LLM 生成/落库口径），但
       **`encounterSetsToEncounters` 永不物化 ambient** ⇒ `OD.allEncounters`（任务/解锁/剩余内容的唯一来源）
       里天然没有它。读取走 `OD.ambientSetsOf` / `OD.ambientSetsToEncounters`，
       遭遇 id 前缀 **`amb-`** 是"非剧情"的唯一标记（`OD.isAmbientEncounterId`，battleEnded 靠它跳过通关记账）。 */
OD.encounterSetsOf = function (book) {
  const b = book || {};
  return (((b.encounterSets && b.encounterSets.length) ? b.encounterSets : (b.llm && b.llm.encounterSets)) || []).slice();
};
/** 一组 → 规范化怪物规格（`[{type,count}]`，未知怪丢弃）。**不掷骰**（确定性，测试可直调）。 */
OD.encounterSetSpecs = function (set) {
  const out = [];
  ((set && set.enemies) || []).forEach(e => {
    if (!e) return;
    const ref = (e.type != null) ? e.type : e.id;
    const m = OD.resolveMonsterRef(ref);
    if (!m) return;
    let n = Math.round(Number(e.count));
    if (!Number.isFinite(n) || n < 1) n = 1;
    n = Math.min(8, n);
    const ex = out.find(x => x.type === m.name);
    if (ex) ex.count = Math.min(8, ex.count + n); else out.push({ type: m.name, count: n });
  });
  return out.length ? out : null;
};
/** 按章/区域/CR 过滤可用遭遇组（`kind` 可指定；`cr` 给一个值 = 只取该 CR ±1） */
OD.encounterSetsFor = function (book, opts) {
  const o = opts || {};
  return OD.encounterSetsOf(book).filter(st => {
    if (!st || !st.id || !OD.encounterSetSpecs(st)) return false;
    if (o.kind && st.kind !== o.kind) return false;
    if (o.cr != null) { const c = OD.crValue(st.cr), t = OD.crValue(o.cr); if (Math.abs(c - t) > 1) return false; }
    if (st.kind === 'story') {
      if (o.chapter != null && st.chapter && Number(st.chapter) !== Number(o.chapter)) return false;
      if (o.region) {
        const r = String(st.region || '');
        if (r && r !== o.region && r !== o.regionName) return false;
      } else if (o.requireRegion && st.region) return false;
    }
    return true;
  });
};
/** 确定性挑一组（基于 seed 的 hash，**不用 Math.random**——不污染全局骰序） */
OD.pickEncounterSet = function (sets, seed) {
  const list = (sets || []).filter(Boolean);
  if (!list.length) return null;
  const h = OD.hash32('encset-' + String(seed == null ? 0 : seed));
  return list[h % list.length];
};
/** 遭遇组 → 档案遭遇（建团时物化，与预设遭遇同一条消费链路：DM triggers / 任务 ⚔ / 章节门控）：
    `{ id:'es-<id>', region, level, label, enemies, chapters, season, source:'encset' }`。
    ⚠ `id` 前缀 `es-`，与 `enc-` 系不冲突；`level` 用组的 CR（遭遇强度真实反映作者意图）。
    ⚠ 2026-10-19：**`kind:'ambient'`（非剧情遭遇）永不物化**——它必须留在"不进档案"的状态，
      否则会混进任务步骤/区域解锁/剩余内容/章节完成度（用户点名的那个 bug）。 */
OD.encounterSetsToEncounters = function (book, regions, regionLevel) {
  const list = (regions || []).filter(r => r && r.id);
  const rid = new Set(list.map(r => r.id));
  const nameToId = nm => { const hit = list.find(r => r.name === nm || r.id === nm); return hit ? hit.id : ''; };
  return OD.encounterSetsOf(book).map(st => {
    if (!st || st.kind === 'ambient') return null;   // 非剧情遭遇不物化（见上方注释）
    const specs = OD.encounterSetSpecs(st);
    if (!specs) return null;
    const raw = String(st.region || '');
    const region = raw ? (rid.has(raw) ? raw : nameToId(raw)) : '';
    return {
      id: 'es-' + st.id, region: region || (list[0] ? list[0].id : 'r1'),
      level: OD.crValue(st.cr) || regionLevel || 1,
      label: String(st.label || st.id).slice(0, 24),
      trigger: { keywords: [String(st.label || '')], condition: 'dm' },
      enemies: specs.map(x => ({ type: x.type, count: x.count })),
      chapters: st.chapter ? [Number(st.chapter)] : [],
      season: st.season || '', source: 'encset',
      note: String(st.note || '').slice(0, 80), loot: []
    };
  }).filter(Boolean);
};

/* ---------------- 非剧情遭遇（2026-10-19 用户：kind:'ambient'） ----------------
   与剧情组同一份 `encounterSets`，**只读转换、永不落进档案**。返回的对象形状与
   `encounterSetsToEncounters` 对齐（DM triggers / triggerEncounter 走同一条入口），但：
     · `id = 'amb-' + 组id（去掉 es-/amb- 前缀）` —— 前缀就是"非剧情"标记；
     · `ambient: true`（UI/日志文案用）；
     · `chapters: []` / `season: ''` ⇒ **章节/季节门控天然不适用**（随时可打）；
     · `region` 只作"常出没地"的展示与匹配建议，**不参与任何门控**（同区域优先、别处也能用）。 */
OD.isAmbientEncounterId = function (id) { return String(id == null ? '' : id).indexOf('amb-') === 0; };
/** 非剧情遭遇组（`kind:'ambient'`；老数据没有 kind 的一律不算） */
OD.ambientSetsOf = function (book) {
  return OD.encounterSetsOf(book).filter(st => st && st.id && st.kind === 'ambient');
};
/** 非剧情组 → 可触发遭遇（确定性、零随机；形状兼容 triggerEncounter） */
OD.ambientSetsToEncounters = function (book, regions, regionLevel) {
  const list = (regions || []).filter(r => r && r.id);
  const rid = new Set(list.map(r => r.id));
  const nameToId = nm => { const hit = list.find(r => r.name === nm || r.id === nm); return hit ? hit.id : ''; };
  return OD.ambientSetsOf(book).map(st => {
    const specs = OD.encounterSetSpecs(st);
    if (!specs) return null;
    const raw = String(st.region || '');
    const region = raw ? (rid.has(raw) ? raw : nameToId(raw)) : '';
    const ambId = 'amb-' + String(st.id).replace(/^(es-|amb-)/, '');
    return {
      id: ambId, ambient: true,
      region: region, regionName: raw,        // 同一字段两义：region = 解析出的 id（可能空），regionName = 作者写的原文
      level: OD.crValue(st.cr) || regionLevel || 1,
      label: String(st.label || st.id).slice(0, 24),
      trigger: { keywords: [String(st.label || '')], condition: 'dm' },
      enemies: specs.map(x => ({ type: x.type, count: x.count })),
      chapters: [], season: '', source: 'ambient',
      note: String(st.note || '').slice(0, 80), loot: []
    };
  }).filter(Boolean);
};
/** 当前书的**非剧情遭遇**（游玩期现读活书，与 `allEncounters` 的"方案 1"同口径）。
    ⚠ 不走 `campaign.encounters`：它本来就不该在那里（见上）。拿不到书 ⇒ 空数组。 */
OD.ambientEncounters = function (s, campaign) {
  try {
    const book = OD.liveBookOf(s);
    if (!book) return [];
    return OD.ambientSetsToEncounters(book, OD.allRegions(s, campaign), (s && s.regionLevel) || 1);
  } catch (e) { return []; }
};


/** 物品检索：按区域等级（珍稀度解锁档 + 卷轴环级 ≤ ⌈lv/2⌉）过滤 + 分类/关键字；
    返回 "名称|价格|分类|珍稀度"；limit 截断 */
OD.queryItems = function (opts) {
  const o = opts || {};
  const lv = o.level || 1;
  const unlock = OD.LEVEL_BANDS.rarityRank[OD.LEVEL_BANDS.rarityByLevel(lv)] || 1;
  const kw = (o.kw || '').toLowerCase();
  const list = Object.values(OD.ITEMS).filter(x => {
    if (x.category === 'scroll') {
      // 卷轴按绑定法术环级过滤（scroll.skill → SKILLS.level）
      const sk = x.scroll && OD.SKILLS[x.scroll.skill];
      if (!sk || sk.level > OD.LEVEL_BANDS.maxScrollLevel(lv)) return false;
    } else if ((OD.LEVEL_BANDS.rarityRank[x.rarity] || 1) > unlock) {
      return false;   // 珍稀度高于当前解锁档
    }
    if (o.category && x.category !== o.category) return false;
    if (kw && (x.name + '|' + (x.desc || '')).toLowerCase().indexOf(kw) === -1) return false;
    return true;
  });
  const out = list.map(x => x.name + '|' + (x.cost || '—') + '|' + x.category + '|' + (x.rarity || '普通'));
  return o.limit ? out.slice(0, o.limit) : out;
};
/** 法术检索：职业（车卡 SPELLS）+ 环级/关键字；返回 "名称|环级|流派"；limit 截断 */
OD.querySpells = function (opts) {
  const o = opts || {};
  const sp = OD.SPELLS[o.cls] || OD.SPELLS.wizard;
  const kw = (o.kw || '').toLowerCase();
  const out = [];
  ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6'].forEach((k, i) => {
    if (o.level != null && k !== (o.level === 0 ? 'cantrips' : 'level' + o.level)) return;
    (sp[k] || []).forEach(x => {
      if (kw && (x.name + '|' + (x.desc || '')).toLowerCase().indexOf(kw) === -1) return;
      const sk = OD.SKILLS[x.id];
      out.push(x.name + '|' + (k === 'cantrips' ? '戏法' : k.replace('level', '') + ' 环') + '|' + (sk ? '战斗' : '叙事'));
    });
  });
  return o.limit ? out.slice(0, o.limit) : out;
};
/** 世界书检索：按关键字匹配词条标题/内容/关键词；返回 "标题|优先级|摘要(60 字)" */
OD.queryWorld = function (kw, worldbookId) {
  /* 2026-09-24 修（漏一处静默家族）：原来只查**内置** `OD.WORLDBOOKS`——
     自建世界书（含 seed 的深水城）在 NPC 的 `query_world` 工具里查不到，
     会静默回退到「遗忘大陆」，答非所问。改走合并层（与 llm.js / data.js 其它读点同口径）。 */
  const all = (OD.store && OD.store.getAllWorldbooks) ? OD.store.getAllWorldbooks() : OD.WORLDBOOKS;
  const wb = (worldbookId && all.find(w => w.id === worldbookId)) || all[0];
  if (!wb) return [];
  const k = String(kw || '').toLowerCase();
  return (wb.entries || []).filter(e => !k ||
    e.name.toLowerCase().indexOf(k) !== -1 ||
    e.content.toLowerCase().indexOf(k) !== -1 ||
    (e.keywords || []).some(x => x.toLowerCase().indexOf(k) !== -1))
    .map(e => e.name + '|' + e.priority + '|' + e.content.slice(0, 60) + '…');
};
/** 引用取全量：LLM 输出 id → 系统按 id 取全量 JSON（只接受已知 id——防幻觉校验）；
    type: 'monster' | 'item' | 'spell'（spell 优先 SKILLS 战斗技能，无则车卡） */
OD.getDetail = function (type, id) {
  if (type === 'monster') { const m = OD.findMonster(id); return m ? m : null; }
  if (type === 'item') { const it = OD.findItem(id); return it ? it : null; }
  if (type === 'spell') {
    if (OD.SKILLS[id]) return OD.SKILLS[id];
    for (const w of OD.WORLDBOOKS) { /* 车卡检索 */ }
    const hit = Object.values(OD.SPELLS).find(c => ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6']
      .some(k => (c[k] || []).some(x => x.id === id)));
    if (hit) {
      for (const k of ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6']) {
        const x = (hit[k] || []).find(x => x.id === id);
        if (x) return x;
      }
    }
    return null;
  }
  return null;
};

/* 龙套池（2026-09-11）：无名市井配角——DM 在叙事里需要临时路人（"街角的乞丐"）时从池中 spawn。
   仍是**从档案引用 id**，不开自由写入口（幻觉实体照旧进不来）。
   放这里而不是 llm.js 内部：模板档案（无 Key 回退路径）和 LLM 档案都要有，否则没配 Key 的玩家永远 spawn 不出来 */
OD.BITPARTS = [
  ['瘸腿的老陈', '乞丐', '蜷在墙根，一条腿伸不直'],
  ['卖鱼的阿婆', '小贩', '手上总有洗不掉的鱼腥味'],
  ['缩脖子的信使', '信使', '跑得飞快，话很少'],
  ['醉醺醺的船工', '船工', '满身酒气，嗓门很大'],
  ['码头脚夫', '脚夫', '肩上一道深紫色的勒痕'],
  ['看门的老兵', '看门人', '少了两根手指，眼神很尖'],
  ['打更的更夫', '更夫', '夜里敲梆子，白天打瞌睡'],
  ['卖花的丫头', '小贩', '篮子里总有几支快蔫的花'],
  ['补鞋匠', '工匠', '围裙上全是胶渍'],
  ['跑堂的小二', '伙计', '肩上搭条毛巾，嘴很甜'],
  ['挑担货郎', '行商', '担子上挂满叮当作响的小玩意'],
  ['磨刀的老人', '工匠', '推着砂轮走街串巷'],
  ['说书人', '艺人', '一把折扇，开口就是故事'],
  ['洗衣妇', '帮工', '手泡得发白起皱'],
  ['赶车的把式', '车夫', '鞭子甩得脆响'],
  ['酒馆常客', '闲汉', '永远坐在同一个角落'],
  ['卖炭的少年', '小贩', '脸上永远抹着一道黑'],
  ['守夜人', '更夫', '披着件补丁斗篷'],
  ['收旧货的', '行商', '吆喝声又长又哑'],
  ['路过的游方僧', '游方僧', '化缘的钵擦得很亮']
].map((d, i) => ({ id: 'bp-' + i, name: d[0], role: d[1], desc: d[2], region: '', faction: '中立' }));
/** 取一份龙套池副本（避免各处改动污染共享源） */
OD.bitpartsPool = function () { return (OD.BITPARTS || []).map(b => Object.assign({}, b)); };

/* 冒险档案模拟生成器（2026-08-26 阶段合并式 API + 冒险档案设计）：
   原型阶段 = 内置 NPCS + 世界书词条 + 剧本敌人组装——全链路（加载/触发/交易/引用）先跑通；
   真实 LLM 接入时**只替换本函数**（生成协议分步 + 校验见设计文档——防幻觉三件套：
   links 引用真实词条 / enemies.type ∈ queryMonsters(regionLevel) / 数量 ≤ 规模档位） */
OD.generateCampaign = function (script, scope, worldbookId) {
  // 2026-08-30 修：世界书必须查合并层（内置 + 用户自建 worlds/）——深水城 seed 后是用户自建，OD.WORLDBOOKS 查不到会回退遗忘大陆
  // 2026-09-24 修（剧本并入世界书）：**书优先**，且**显式给了 id 就不许静默回退**——
  //   原来 `wbs.find(...) || wbs[0]` 会把"由老剧本派生的书"（不在 getAllWorldbooks 里）悄悄换成遗忘大陆那本书，
  //   于是建团用的是**另一本书的词条**（症状：选的深水城，档案里却混进遗忘大陆的人）。
  const books = (OD.store && OD.store.getAllBooks) ? OD.store.getAllBooks()
    : ((OD.store && OD.store.getAllWorldbooks) ? OD.store.getAllWorldbooks() : OD.WORLDBOOKS);
  const wb = books.find(w => w.id === worldbookId) || (worldbookId ? null : books[0]) || books[0];
  const region = OD.regionLevel(script);
  const sc = OD.scopeOf(scope);
  const t = Date.now();
  // ① 世界理解：词条 ≤60 字摘要（生成时刻上下文 + 运行时注入片段）
  const worldSummary = (wb.entries || []).map(e => e.name + '——' + e.content.slice(0, 60) + '…');
  // ② NPC 全量入库（2026-08-30 用户约定）：剧本/世界书 NPC 词条（type:'npc'，全字段）提取 +
  //    不足数量用内置 NPCS 补齐（内置降级为兜底，仅填预算缺口）
  const scriptNpcs = OD.extractScriptNpcs(script, wb);
  const need = Math.max(0, sc.npcCount - scriptNpcs.length);
  const builtin = (OD.NPCS || []).slice(0, need).map((n, i) => Object.assign({}, n, {
    depth: i === 0 ? 'rich' : 'brief',
    story: n.role + '。' + (n.desc || ''),
    links: [n.id === 'mera' ? 'fl-tavernkeeper' : n.id === 'griffin' ? 'fl-city' : 'fl-forest'],
    faction: n.faction || '中立',   // 2026-08-31 阵营（内置 NPC 可带；无则默认中立）
    attitudeBias: 0
  }));
  const npcs = scriptNpcs.concat(builtin);
  // ③ 预设任务物品（type:'item' 词条提取；无则旧逻辑剧本词条推导兜底——DM grants 引用）
  let questItems = OD.extractScriptQuestItems(script, wb);
  if (!questItems.length) {
    questItems = (((script.llm && script.llm.entries) || [])).map(e => ({
      id: 'qi-' + e.id, name: e.name, desc: e.content.slice(0, 80), questId: 'q-main'
    }));
  }
  // ④ 区域（type:'region' 词条提取——等级/解锁/场景布局；无则 r1 剧本兜底）
  let regions = OD.extractScriptRegions(script, wb);
  if (regions.length) {
    // 2026-09-24：区域↔NPC 名册走**唯一真源**（三级归属 + 兜底名单回报，不再静默塞第一个区域）
    OD.assignNpcsToRegions(regions, npcs);
    OD.rehomeNpcsToSubRegions(regions, npcs);   // 2026-09-26 用户第 4b 项：大区域不挂 NPC（归到默认抵达子区域）
  } else {
    regions = [{
      id: 'r1', name: script.name, level: region, desc: script.description || '',
      npcs: npcs.map(n => n.id), shops: npcs.filter(n => n.merchant).map(n => n.id),
      scene: script.scene || { gridWidth: 14, gridHeight: 9, obstacles: [], spawns: [] }
    }];
  }
  // ⑤ 提前安排好的遭遇（type:'monster' 词条 → 遭遇；剧本 defaultEnemies → 伏击兜底；灰狼群旧词条兜底）
  const encounters = [];
  OD.extractScriptMonsters(script, wb).forEach(m => {
    encounters.push({
      id: 'enc-' + m.id, region: m.region || 'r1', level: m.cr != null ? m.cr : region,
      label: m.label || m.type + '袭击',
      trigger: { keywords: [], condition: 'chat' },
      // 2026-09-24：多怪遭遇优先用 `enemies`（单怪旧数据走 type/count，行为不变）
      enemies: (m.enemies && m.enemies.length) ? m.enemies : [{ type: m.type, count: m.count }],
      loot: m.loot || []
    });
  });
  const enemies = (script.scene && script.scene.defaultEnemies) || [];
  if (enemies.length) {
    encounters.push({
      id: 'enc-ambush', region: 'r1', level: region, label: script.name + '——伏击',
      trigger: { keywords: ['伏击', '袭击', '战斗', '杀'], condition: 'chat' },
      enemies: enemies, loot: []
    });
  }
  if (!encounters.length && wb.entries && wb.entries.some(e => e.id === 'fl-wolf-pack')) {
    encounters.push({
      id: 'enc-wolves', region: 'r1', level: region, label: '灰狼群袭击',
      trigger: { keywords: ['黑森林', '狼', '森林'], condition: 'chat' },
      enemies: [{ type: '狼', count: 3 }], loot: []
    });
  }
  /* 2026-09-26 用户第 10 项：**CR 遭遇组物化成预设遭遇**（剧情组带章节，与既有遭遇同一条消费链路：
     DM triggers / 任务 ⚔ / 章节门控 / 潜在威胁面板）。书与剧本两个来源都试（合并后书是权威）。 */
  [wb, script].forEach(src => {
    if (!src) return;
    OD.encounterSetsToEncounters(src, regions, region).forEach(e => {
      if (!encounters.some(x => x.id === e.id)) encounters.push(e);
    });
  });
  // ⑥ 任务链（剧本目标 → 主线；2026-08-27 steps 关联预设遭遇——任务推进触发对应战斗）
  const quests = [{
    id: 'q-main', title: (script.llm && script.llm.goal) || '主线', main: true,
    steps: [{ desc: (script.llm && script.llm.opening) || '出发',
      encounterId: encounters.length ? encounters[0].id : undefined }],
    npcLinks: npcs.map(n => n.id), reward: ''
  }];
  return {
    id: 'camp-' + t, scriptId: script.id, worldbookId: wb.id,
    scope: sc.tier, regionLevel: region, worldSummary, npcs, questItems, regions, encounters, quests,
    bitparts: OD.bitpartsPool(),   // 2026-09-11 龙套池（模板档案也要有——否则无 Key 回退路径 spawn 恒失败）
    createdAt: t
  };
};

/** 价格字符串 → 金币数值（'25 gp' / '1 sp' / '5 cp' → gp） */
OD.costToGp = function (cost) {
  const m = String(cost || '').match(/^([\d.]+)\s*(gp|sp|cp)$/);
  if (!m) return 0;
  const v = parseFloat(m[1]);
  return m[2] === 'gp' ? v : m[2] === 'sp' ? v / 10 : v / 100;
};

/* ---------------- 图鉴外观覆盖表（2026-10-12 片 A） ----------------
   图鉴正文的 `avatar` 统一是 👹、`desc` 是「类型 · CR · 攻击…（5E 不全书怪物图鉴提取） · 动作 …」——
   手写怪改吃图鉴版之后，专属 emoji 与中文风味文案会丢。这张表把它们**还回去**：
   生成器（`gen-monsters.js`）写正文时读它 ⇒ 有 `avatar` 就用它、有 `flavor` 就给 desc 加一句前缀。
   ⚠ **只放外观与风味，绝不放数值**（数值真源永远是图鉴正文/数据源，写这里会被下一次重跑覆盖掉语义）。
   ⇒ 以后任何怪都能在这里补专属 emoji，不用去改生成物。 */
OD.MONSTER_STYLE = {
  'goblin':    { avatar: '👺', flavor: '绿皮小体型强盗，喜欢伏击商队。' },
  'wolf':      { avatar: '🐺', flavor: '森林中的狩猎者，成群出现时十分危险。' },
  'skeleton':  { avatar: '💀', flavor: '古老战场残余的不死守卫。' },
  'giant-rat': { avatar: '🐀', flavor: '酒馆地窖与下水道里的害虫。' },
  'orc':       { avatar: '👹', flavor: '北境战争的主力，狂暴而强壮。' },
  'half-ogre': { avatar: '🧌', flavor: '大型巨人混血，挥舞战斧与标枪。' }
};

/* ---------------- 怪物库（Combatant 同构，isPlayer=false；size 体型 → 头像大小） ---------------- */
OD.MONSTERS = [];
;

/* ---------------- 技能库（BG3 式技能条 8 分类，见 Docs/JS战斗核心设计.md） ----------------
   category：race 种族自带 / ritual 仪式 / action 常规 / spell 习得法术 / class 职业 / cantrip 戏法 / bonus 附赠 / item 物品快捷
   target：unit 单体 / area 范围（视图层算半径内敌我）/ self 自身或己方
   consume：action 消耗动作推进回合 / bonus 附赠（每回合一次不推进）/ ritual 仪式推进
   advantage：技能级优势劣势（战场级交 LLM DM）；heal 治疗；tempHp 临时生命增益；
   autoHit 自动命中（魔法飞弹）；dash 移动力翻倍（视图层）；radius 爆炸半径（格）；
   range 施法距离（尺，视图层像素换算校验；缺省 5 = 近战贴脸）
   damageDiceSides 留空 = 用单位武器骰（attacker.damageDiceSides） */
OD.SKILLS = {};

/* ============================================================
   四象宗法门·技能条目（2026-09-22 P4）
   ① 3 条**独有**法门技能（凝气刚拳/清流鞭/火蛇利牙）——直接写在 OD.SKILLS 里（上面 `disc-*` 三条）；
   ② 其余 12 条 `cast` 类法门 = **克隆对应法术的技能对象**并挂上 `kiCost`（气消耗）与 `discipline` 标记。
   ⚠ 克隆而不是重抄字段：法术数值只有一个真源（原法术条目），法门只负责"花气 + 换个名字"。
   ⚠ 必须在 `OD.SKILLS` 字面量**之后**执行（上面的法门表只存 `cast: 'fireball'` 这种引用）。
   ============================================================ */
(function () {
  (OD.ELEMENTAL_DISCIPLINES || []).forEach(d => {
    if (!d.cast) return;
    const base = (OD.SKILLS || {})[d.cast];
    if (!base) { console.warn('⚠ 四象宗法门「' + d.name + '」引用的法术不存在：' + d.cast); return; }
    OD.SKILLS['disc-' + d.id] = Object.assign({}, base, {
      id: 'disc-' + d.id,
      name: d.name,                 // 技能条显示法门名（如"凤凰烈焰"），描述见法门表
      /* ⚠ `category` 必须从 'spell' 改成 'class'：法门是**花气**施展的，不占法术位。
         若照抄 'spell'，`performSkill` 的法术位门控会要求一个 3 环位才能放"凤凰烈焰"
         （禅宗武僧本来就没有法术位 ⇒ 技能条永远灰着）。改成 class 后：
         ① 法术位门控/免位通道全部跳过；② 技能条归到「职业特性」板块（不是按环分组）；
         ③ 气消耗仍走 `kiCost` 通道（与震慑拳/空灵体同一条路）。 */
      category: 'class',
      kiCost: d.ki,                 // 气消耗（core 的 `skill.kiCost` 通道早在武僧扫荡就绪）
      discipline: d.id,             // 归属法门（便于反查/测试）
      desc: d.desc
    });
  });
})();

/* 2026-09-01 学徒莉娜（测试法师）：补全全部战斗化法术（unlimitedSpells 高环测试员——所有法术可测，
   含云雾系/召唤/升环等新做效果）。仅战斗化技能（OD.SKILLS 的 spell/cantrip），叙事法术不入技能条。 */
(function () {
  const lina = (OD.PRESETS || []).find(p => p.id === 'apprentice-lina');
  if (!lina) return;
  const spells = { cantrips: [], level1: [], level2: [], level3: [], level4: [], level5: [], level6: [], level7: [], level8: [] };   // level7：系结本源（2026-09-10 连接类）；level8：焚云术/支配怪物（8 环卷轴/指令测试）
  Object.values(OD.SKILLS).forEach(s => {
    if (!s || (s.category !== 'spell' && s.category !== 'cantrip')) return;
    const lv = s.level || 0;
    const key = lv === 0 ? 'cantrips' : 'level' + lv;
    if (spells[key] && !spells[key].includes(s.id)) spells[key].push(s.id);
  });
  /* ⚠ 叙事/门锁法术（敲击术/秘法锁/解除魔法/侦测魔法/鉴定术 + 死者交谈）**不在这里补**：
     本 IIFE 在变量初始化阶段就跑，而 `OD.GATE_SPELLS` 定义在后面（加载顺序坑，gr179 实测踩到）。
     见后面「学徒莉娜补叙事法术」那个块（紧跟 `OD.GATE_SPELLS` 定义之后）。 */
  lina.spells = spells;
})();

/* 召唤物数据（2026-08-22 用户提供官方数值入库——MM'14/MM'25/MPMM；魔宠 15 形态仍占位，待用户数据）
   简化标注：多重攻击（官方 2-3 次）原型按单次结算；飞行/游泳速度按地面速度近似
   魔宠 15 形态对齐 BG3 的 6 种（2026-08-22 用户确认）：猫头鹰/猫/青蛙/老鼠/蜘蛛/渡鸦——
   剔除：海栖（章鱼/鱼/海马，无水域场景）、毒蛇（魔宠不能攻击）、蝙蝠/鹰/鼬鼠/蜥蜴/螃蟹 */
OD.SUMMONS = {};

// 2026-08-25：召唤兽并入怪物库已移至 monsters.js（图鉴优先——原此处先合并抢 id，
// 官方图鉴完整版被跳过，元素 CR 显示占位 1/4）。SUMMONS 条目补 cr/六属性供召唤与合并
// 官方数据补全（5eTools CSV，MM 源）：cr/HP/AC/六属性——召唤物数据官方化（岩浆魔蝠 39→22、丧尸 15→22 等）
(function () {
  const FIX = {
    'familiar-owl':     { cr: '0',   str: 3,  con: 8,  int: 2,  wis: 12, cha: 7 },
    'familiar-cat':     { cr: '0',   str: 3,  con: 10, int: 3,  wis: 12, cha: 7 },
    'familiar-frog':    { cr: '0',   str: 1,  con: 8,  int: 1,  wis: 8,  cha: 3 },
    'familiar-rat':     { cr: '0',   str: 2,  con: 9,  int: 2,  wis: 10, cha: 4 },
    'familiar-spider':  { cr: '0',   str: 2,  con: 8,  int: 1,  wis: 10, cha: 2 },
    'familiar-raven':   { cr: '0',   str: 2,  con: 8,  int: 2,  wis: 12, cha: 6 },
    // 2026-09-07 链之魔契特殊形态（MM'25）
    'familiar-imp':         { cr: '1',   str: 6,  con: 13, int: 11, wis: 12, cha: 14 },
    'familiar-pseudodragon': { cr: '1/4', str: 6,  con: 13, int: 10, wis: 12, cha: 10 },
    'familiar-skeleton':    { cr: '1/4', str: 10, con: 15, int: 6,  wis: 8,  cha: 5 },
    'familiar-slaad-tadpole': { cr: '1/8', str: 7,  con: 10, int: 3,  wis: 5,  cha: 3 },
    'familiar-sphinx-wonder': { cr: '1',   str: 6,  con: 13, int: 15, wis: 12, cha: 11 },
    'familiar-sprite':      { cr: '1/4', str: 3,  con: 10, int: 14, wis: 13, cha: 11 },
    'familiar-venomous-snake': { cr: '1/8', str: 2, con: 11, int: 1,  wis: 10, cha: 3 },
    zombie:             { cr: '1/4', hp: 22,  str: 13, con: 16, int: 3,  wis: 6,  cha: 5 },
    skeleton:           { cr: '1/4', ac: 13,  str: 10, con: 15, int: 6,  wis: 8,  cha: 5 },
    'water-elemental':  { cr: '5',   str: 18, con: 18, int: 5,  wis: 10, cha: 8 },
    // 2026-09-07 火/土 hp 不在此覆盖（09-06 MM'25 已在 SUMMONS 主体修正 93/147——Object.assign 全量合并会压掉新值，同怪物两本账）
    'fire-elemental':   { cr: '5',   str: 10, con: 16, int: 6,  wis: 10, cha: 7 },
    'earth-elemental':  { cr: '5',   str: 20, con: 20, int: 5,  wis: 10, cha: 5 },
    'air-elemental':    { cr: '5',   str: 14, con: 14, int: 6,  wis: 10, cha: 6 },
    wolf:               { cr: '1/4', str: 12, con: 12, int: 3,  wis: 12, cha: 6 },
    bear:               { cr: '1',   str: 19, con: 16, int: 2,  wis: 13, cha: 7 },
    'giant-spider':     { cr: '1',   str: 14, con: 12, int: 2,  wis: 11, cha: 4 },
    'giant-wasp':       { cr: '1/2', str: 10, con: 10, int: 1,  wis: 10, cha: 3 },
    'mud-mephit':       { cr: '1/4', str: 8,  con: 12, int: 9,  wis: 11, cha: 7 },
    'steam-mephit':     { cr: '1/4', hp: 21,  str: 5,  con: 10, int: 11, wis: 10, cha: 12 },
    'magma-mephit':     { cr: '1/2', hp: 22,  str: 8,  con: 12, int: 7,  wis: 10, cha: 10 },
    'ice-mephit':       { cr: '1/2', hp: 21,  str: 7,  con: 10, int: 9,  wis: 11, cha: 12 },
    dryad:              { cr: '1',   str: 10, con: 11, int: 14, wis: 15, cha: 18 },
    satyr:              { cr: '1/2', str: 12, con: 11, int: 12, wis: 10, cha: 14 },
    ghoul:              { cr: '1',   str: 13, con: 10, int: 7,  wis: 10, cha: 6 },
    'guardian-of-faith': { cr: '4',  str: 14, con: 16, int: 10, wis: 14, cha: 11 },   // 官方 CR 4（CSV 无此条，按 MM）
    'water-archon':     { cr: '7',   str: 18, con: 16, int: 8,  wis: 10, cha: 10 },
    'fire-archon':      { cr: '7',   str: 13, con: 15, int: 9,  wis: 10, cha: 10 },
    'earth-archon':     { cr: '7',   str: 18, con: 17, int: 8,  wis: 10, cha: 10 },
    'air-archon':       { cr: '7',   str: 14, con: 14, int: 14, wis: 9,  cha: 10 }
  };
  Object.entries(FIX).forEach(([id, f]) => {
    if (OD.SUMMONS[id]) Object.assign(OD.SUMMONS[id], f);
  });
})();

/* ---------------- 遭遇生成表（fight_1~9 作弊指令 · d6 遭遇骰 · 冒险等级 1~9 · 每级 6 组，2026-09-02 重建） ----------------
   每组 = enemySpecs 格式 [{ type: 怪物名（findMonster 双查 id/中文名）, count }]。
   count 契约：正整数（固定）或 'NdM' 骰子串（如 '2d4'——N≥1 枚、面数 M∈[2,20]，min≥1 保证不空场；
   骰子在 game.js triggerFight 单点掷出成数字——日志/多人标签/开战全部用展开值）。
   组构成：4 组同级适度 + 1 组施法核心（主施法怪 CR ≈ 本级）+ 1 组精英超标（组号 6，可 CR 超带 +3~+6 且配随从不裸出）。
   每级 ≥2 组含施法敌怪（施法怪 = actions 含 kind:'spell' 或 extraSkills）。
   强度口径：适度组 ΣCR ≈ lv×1.0~1.6（CR 数值：1/8=0.125…），精英组 ≈ 上限×1.8~2.6。 */
OD.ENCOUNTERS = {
  1: [
    [{ type: '骷髅', count: '2d4' }, { type: '僵尸', count: 1 }],
    [{ type: '兽人', count: '1d4' }, { type: '地精', count: '1d2' }],
    [{ type: '地精施法者', count: 1 }, { type: '地精', count: '2d4' }, { type: '狼', count: '1d2' }],   // 施法核心
    [{ type: '巨蜘蛛', count: 1 }, { type: '毒蛇', count: '2d4' }],
    [{ type: '地精施法者', count: 1 }, { type: '兽人', count: '1d2' }, { type: '巨鼠', count: '1d4' }],   // 施法组 2
    [{ type: '食人魔', count: 1 }, { type: '地精弓箭手', count: 1 }, { type: '地精', count: '1d4' }]   // 精英
  ],
  2: [
    [{ type: '豺狼人', count: '2d4' }],
    [{ type: '沙华鱼人女祭司', count: 1 }, { type: '沙华鱼人', count: '1d4' }],   // 施法核心
    [{ type: '德鲁伊', count: 1 }, { type: '狼', count: '1d4' }, { type: '恐狼', count: 1 }],   // 施法组 2
    [{ type: '食人魔', count: 1 }, { type: '兽人', count: '1d4' }],
    [{ type: '巨蟒', count: 1 }, { type: '毒蛇', count: '2d4' }],
    [{ type: '大地精长官', count: 1 }, { type: '大地精', count: '1d4' }]   // 精英
  ],
  3: [
    [{ type: '木乃伊', count: 1 }, { type: '僵尸', count: '2d4' }],
    [{ type: '石像鬼', count: '1d2' }, { type: '骷髅', count: '2d4' }],
    [{ type: '邪教狂信者', count: 1 }, { type: '兽人', count: '1d4' }, { type: '豺狼人', count: '1d2' }],   // 施法核心
    [{ type: '蜥蜴人萨满', count: 1 }, { type: '蜥蜴人', count: '2d4' }],   // 施法组 2
    [{ type: '狮鹫', count: '1d2' }, { type: '恐狼', count: 1 }],
    [{ type: '兽人军官', count: 1 }, { type: '兽人', count: '2d4' }]   // 精英
  ],
  4: [
    [{ type: '幽魂', count: 1 }, { type: '骷髅', count: '1d4' }, { type: '僵尸', count: '1d4' }],
    [{ type: '木乃伊', count: 1 }, { type: '食尸鬼', count: '1d4' }],
    [{ type: '燃焰之颅', count: 1 }, { type: '骷髅', count: '2d4' }],   // 施法核心（CR4=本级带）
    [{ type: '大地精破坏者', count: 1 }, { type: '大地精', count: '1d4' }],   // 施法组 2
    [{ type: '巨蝎', count: 1 }, { type: '巨蜘蛛', count: 1 }, { type: '毒蛇', count: '1d4' }],
    [{ type: '蛛化精灵', count: 1 }, { type: '卓尔', count: '1d2' }]   // 精英（蛛化精灵带死云——施法组 3 亦可）
  ],
  5: [
    [{ type: '巨魔', count: 1 }, { type: '兽人', count: '1d4' }],
    [{ type: '夜鬼婆', count: 1 }, { type: '食尸鬼', count: '1d2' }],   // 施法核心（梦魇夜袭）
    [{ type: '美杜莎', count: 1 }, { type: '毒蛇', count: '1d4' }],
    [{ type: '木乃伊', count: 2 }, { type: '僵尸', count: '1d4' }],
    [{ type: '魔法师', count: 1 }, { type: '地精施法者', count: 1 }, { type: '兽人', count: '1d4' }],   // 施法组 2
    [{ type: '独眼巨人', count: 1 }, { type: '食人魔', count: 1 }]   // 精英
  ],
  6: [
    [{ type: '独眼巨人', count: 1 }, { type: '兽人', count: '1d4' }],
    [{ type: '巨魔', count: 1 }, { type: '食尸鬼', count: '1d4' }],
    [{ type: '魔法师', count: 1 }, { type: '大地精', count: '1d4' }],   // 施法核心（CR6=本级带）
    [{ type: '蛛化精灵', count: 1 }, { type: '卓尔', count: '1d4' }],   // 施法组 2
    [{ type: '石像鬼', count: 2 }, { type: '食人魔', count: 1 }],
    [{ type: '大法师', count: 1 }, { type: '石像鬼', count: '1d2' }]   // 精英
  ],
  7: [
    [{ type: '夺心魔', count: 1 }, { type: '食尸鬼', count: '1d2' }],   // 施法核心
    [{ type: '独眼巨人', count: 1 }, { type: '食人魔', count: 1 }],
    [{ type: '巨魔', count: 1 }, { type: '豺狼人', count: '1d4' }],
    [{ type: '幽魂', count: 1 }, { type: '女妖', count: 1 }, { type: '僵尸', count: '1d4' }],
    [{ type: '卓尔魔法师', count: 1 }, { type: '卓尔', count: '1d4' }],   // 施法组 2
    [{ type: '火巨灵', count: 1 }, { type: '石像鬼', count: '1d2' }]   // 精英（CR11 超带）
  ],
  8: [
    [{ type: '卓尔罗丝女祭司', count: 1 }, { type: '卓尔', count: '2d4' }],   // 施法核心（CR8=本级带）
    [{ type: '独眼巨人', count: 1 }, { type: '巨魔', count: 1 }, { type: '兽人', count: '1d4' }],
    [{ type: '魔法师', count: 1 }, { type: '燃焰之颅', count: 1 }, { type: '石像鬼', count: 1 }],   // 施法组 2（法师塔防线）
    [{ type: '木乃伊', count: 2 }, { type: '幽魂', count: 1 }, { type: '食尸鬼', count: '1d4' }],
    [{ type: '水巨灵', count: 1 }, { type: '毒蛇', count: '1d4' }],
    [{ type: '火巨灵', count: 1 }, { type: '土元素', count: 1 }]   // 精英
  ],
  9: [
    [{ type: '死灵法师', count: 1 }, { type: '食尸鬼', count: '1d4' }, { type: '僵尸', count: '1d4' }],   // 施法核心（CR9 命中带）
    [{ type: '慑心魔', count: 1 }, { type: '食尸鬼', count: '1d2' }],   // 施法组 2（CR10 命中带）
    [{ type: '吸血鬼', count: 1 }, { type: '食尸鬼', count: '1d4' }],
    [{ type: '独眼巨人', count: 1 }, { type: '美杜莎', count: 1 }, { type: '石像鬼', count: '1d2' }],
    [{ type: '水巨灵', count: 1 }, { type: '巨魔', count: 1 }],
    [{ type: '巫妖', count: 1 }, { type: '食尸鬼', count: '2d4' }]   // 精英终极战（CR21 带随从）
  ]
};

/* ---------------- 魔契恩泽（2026-09-07 邪术师 L3 四选一，PHB'14） ----------------
   书/刃/符机制化（applyBoon game.js）；链 = 选项 + 文案 + 魔宠召唤落地（2026-09-07 已实装）。
   pactBlade = 刃之魔契所选武器形制（{name,dice,ability}，buildWeapons 无装备时优先于职业默认武器） */
OD.PACT_BOONS = [];
/** 刃之魔契可选武器形制（近战简表；灵巧/双手/多用属性按官方武器规则简化标注） */
OD.PACT_WEAPONS = [];

/** 战技库（2026-08-26 战斗大师·卓越骰完整化）：**23 个官方战技**（16 条 2014 PHB + 2026-09-22 P5 补 7 条：
    快手投掷/擒拿击/换位诈术/警戒 + 伏击/战术预估/领导风范）——
    机械化的进 OD.MANEUVERS（battle.js toCombatant 挂给战斗大师子职业 / 战技专家专长 2 个），
    不随 buildSkills 分发；消耗 = 动作/附赠 + 1 粒卓越骰（Combatant.superiorityDice）；
    豁免 DC = 8 + 熟练加值 + 力量或敏捷修正（自选取高）；
    `checkOnly: true` 的 3 条（伏击/战术预估/领导风范）**不是战斗动作**：不占动作、不进技能条，
    由**检定面板**（game.js openRollPanel）在"检定与战技匹配"时提供"花 1 粒卓越骰 +1d8"
    ——池子是**会话级** `p.superiorityDice/Max`（唯一真源 OD.superiorityMaxOf，休息恢复）；
    简化标注：诡诈虚晃攻击优势为全部目标、缴械为徒手 -2、横扫不判命中第二目标、灵动攻击移动部分叙事、
    擒拿击命中即「受擒」（无对抗检定）、警戒挂在本回合的借机攻击上（原型只有"离开触及"才触发借机） */
OD.MANEUVERS = {};

/* ================= 2026-09-22 P6：符文骑士符文（TCE）+ 奥术射击（XGE） =================
   数据源 = `dnd参考文件/5eTools可选职业特性整合版.csv`（「符文骑士符文」6 行 / 「奥术射击」16 行）
   + 官方全文 `5E 不全书_txt/塔莎的万事坩埚/…/战士（TCE）/符文骑士.txt`、`…/珊娜萨的万事指南/角色选项/战士/魔射手.txt`。
   ⚠ 奥术射击在 CSV 里是**两套译名**（AU「〇〇弹」= 早期 UA 译名，XGE「〇〇矢」= 正式译名）：
     本表 **8 条**按 XGE 正式译名立条目，AU 译名收在 `alt`（去重合并，用户 2026-09-22 拍板的口径）。 */

/** 符文（TCE 符文骑士）：`lv` = 学习该符文所需**战士等级**（无 = L3 起可学）；
 *  `active` = 激活消耗（bonus/reaction）；`passive` = 刻在身上时的被动（检定优势）；
 *  `mech` = 本原型已机械化的激活效果 id（无 = `todo`，desc 里注明未实现原因）。
 *  符文豁免 DC = 8 + 熟练加值 + **体质**调整值（`saveDcStat`，与战技的力/敏不同，别抄错）。 */
OD.RUNES = {};
/** 已知符文数（官方表：L3 = 2 / L7 = 3 / L10 = 4 / L15 = 5） */
OD.RUNE_LEVELS = { 3: 2, 7: 3, 10: 4, 15: 5 };
/** 该战士等级**应得**的已知符文数 */
OD.runesDue = function (fighterLv) {
  const lv = Math.max(0, fighterLv | 0);
  let n = 0;
  Object.keys(OD.RUNE_LEVELS).map(Number).sort((a, b) => a - b).forEach(k => { if (lv >= k) n = OD.RUNE_LEVELS[k]; });
  return n;
};
/** 是否符文骑士（子职在 `subclasses.fighter` 或兼容 `subclass`） */
OD.isRuneKnight = function (p) {
  const fid = OD.clsId('fighter');
  return !!p && ((p.subclasses && p.subclasses[fid] === 'rune-knight') || p.subclass === 'rune-knight');
};
/** 已学符文 id（`p.runes`） */
OD.runesOf = function (p) { return (p && p.runes) || []; };
/** 本次升级**可选**的符文（等级门槛内 − 已学） */
OD.runesFor = function (p, atLv) {
  const lv = (atLv != null) ? atLv : OD.classLevelOf(p, 'fighter');
  const known = OD.runesOf(p);
  return Object.values(OD.RUNES).filter(d => (d.lv || 3) <= lv && known.indexOf(d.id) === -1);
};
/** 某个符文的**激活**每短休可用次数（L15「符文大师」= 2，否则 1） */
OD.runeActiveMaxOf = function (p) {
  return OD.classLevelOf(p, 'fighter') >= 15 ? 2 : 1;
};
/** 已学符文里带激活效果的技能 id（battle.js 挂进技能条用） */
OD.runeSkills = function (p) {
  const known = OD.runesOf(p);
  return known.map(id => OD.RUNES[id]).filter(d => d && d.mech).map(d => d.mech);
};

/** 奥术射击选项（XGE 奥术弓手）：8 条；`alt` = AU 早期译名；`todo` = 未机械化的原因（有值即表示未实现） */
OD.ARCANE_SHOTS = {};
/** 已知奥术射击选项数（官方：L3 = 2，L7/L10/L15/L18 各 +1，最多 6） */
OD.ARCANE_SHOT_LEVELS = { 3: 2, 7: 3, 10: 4, 15: 5, 18: 6 };
/** 该战士等级**应得**的奥术射击选项数 */
OD.arcaneShotsDue = function (fighterLv) {
  const lv = Math.max(0, fighterLv | 0);
  let n = 0;
  Object.keys(OD.ARCANE_SHOT_LEVELS).map(Number).sort((a, b) => a - b).forEach(k => { if (lv >= k) n = OD.ARCANE_SHOT_LEVELS[k]; });
  return n;
};
/** 是否奥术弓手 */
OD.isArcaneArcher = function (p) {
  const fid = OD.clsId('fighter');
  return !!p && ((p.subclasses && p.subclasses[fid] === 'arcane-archer') || p.subclass === 'arcane-archer');
};
/** 已学奥术射击 id（`p.shots`） */
OD.shotsOf = function (p) { return (p && p.shots) || []; };
/** 本次升级**可选**的奥术射击（8 条中未学的全部——官方为任选，无等级门槛，只有"数量"门槛） */
OD.shotsFor = function (p) {
  const known = OD.shotsOf(p);
  return Object.values(OD.ARCANE_SHOTS).filter(d => known.indexOf(d.id) === -1);
};
/** 奥术射击使用次数（官方：**2 次**，短休/长休恢复全部——随等级**不增加**） */
OD.arcaneShotUsesOf = function () { return 2; };
/** 奥术射击豁免 DC = 8 + 熟练 + **智力**调整值（与符文的体质、战技的力/敏都不同） */
OD.arcaneShotDc = function (p) {
  const int = ((p && p.attributes) || {}).int != null ? p.attributes.int : 10;
  return 8 + OD.profOf(p) + OD.mod(int);
};
/** 符文豁免 DC = 8 + 熟练 + **体质**调整值 */
OD.runeDc = function (p) {
  const con = ((p && p.attributes) || {}).con != null ? p.attributes.con : 10;
  return 8 + OD.profOf(p) + OD.mod(con);
};
/** 检定优势来源（P6 符文**被动**）：返回命中的符文定义（未命中 → null）。
 *  战斗外的属性/技能检定走 game.js 检定面板；`adv` 表写在符文数据里（唯一真源）。 */
OD.runeAdvantage = function (p, skill, stat) {
  if (!OD.isRuneKnight(p)) return null;
  const known = OD.runesOf(p);
  return Object.values(OD.RUNES).find(d => known.indexOf(d.id) !== -1 &&
    (d.adv || []).some(a => (!skill || a.skill === skill) && (!stat || a.stat === stat))) || null;
};

/** 卓越骰**满值**（2026-09-22 P5 收口为唯一真源）：
 *  战斗大师子职业 **4** 粒 + 「战技专家」专长 **1** 粒 + 「卓越技巧」战斗风格 **1** 粒（不同来源直接相加）。
 *  ⚠ 原先这段公式**写死在 `battle.js` 的 toCombatant 里**，而**会话角色**上从来没有 `superiorityMax`
 *    —— `game.js` 的短休收益判定引用了它，一直是**死代码**。现在唯一真源在这里：
 *    战斗内由 `battle.js` 盖章、战斗外由 `game.js` 的检定面板消费 + 休息恢复。 */
OD.superiorityMaxOf = function (p) {
  if (!p) return 0;
  let n = 0;
  const fid = OD.clsId('fighter');
  const sub = (p.subclasses && p.subclasses[fid]) || p.subclass;
  if (OD.clsId(p.cls) === fid && sub === 'battle-master') n += 4;
  if ((p.feats || []).includes('martial-adept')) n += 1;
  if (OD.hasFightingStyle && OD.hasFightingStyle(p, 'superior-technique')) n += 1;
  return n;
};
/** 该角色**当前**可用的卓越骰（会话级；战斗内另有 `Combatant.superiorityDice`，入战/战后互相同步） */
OD.superiorityOf = function (p) {
  const max = OD.superiorityMaxOf(p);
  if (!max) return 0;
  return p.superiorityDice != null ? Math.max(0, Math.min(p.superiorityDice, max)) : max;
};
/** 本次检定可用的**检定类战技**（伏击/战术预估/领导风范）：检定与战技的 stat/skill 匹配时返回该战技定义 */
OD.checkManeuverFor = function (p, opt) {
  const mnv = (p && p.maneuvers) || [];
  const stat = opt && opt.stat, skill = opt && opt.skill;
  return Object.values(OD.MANEUVERS || {}).filter(m => m.checkOnly && m.check && mnv.indexOf(m.id) !== -1)
    .find(m => (m.check.stats || []).indexOf(stat) !== -1 ||
      (!!skill && (m.check.skills || []).indexOf(skill) !== -1)) || null;
};

/* ==================================================================
   动作 · 能力层（2026-10-10 能力层计划片 2）
   ------------------------------------------------------------------
   三段数据，各自唯一真源：
     ① **动作模板库** \`OD.ACTIONS\`（js/actions.js，生成物）= 一条「啃咬」带参数化 def
     ② **能力库**     \`OD.ABILITIES\`（js/abilities.js，生成物）= 特质/传奇/反应/附赠/施法/多重攻击
     ③ **实例层**（怪物 / NPC / 玩家）：\`{ ref:'act-bite', hit:7, dice:'2d6', bonus:4, dmgType:'穿刺' }\`
   唯一读口 = \`OD.resolveAbilities(u)\`：把上面三层**物化成引擎今天就在吃的那套内联形状**
   （\`{name,kind,hit,dice,bonus,dmgType,save,dc,half,area,radius,shape,cone,recharge,uses,skill}\`）
   ⇒ 战斗侧（buildEnemies / 荒野形态 / 召唤）零改动，只是数据来源从"生成器写死"变成"模板 + 实参"。
   两条硬纪律：① 查不中的 ref **原样保留 + 记进 \`unknown[]\`**，绝不静默丢；② 不在这里做结算，
      结算仍是 \`OD.SKILLS\` + \`combat-core\`（本层只出数据）。
   ================================================================== */

/** 伤害类型词表（与 mod-data 的 OPT.dmgType 同源；两处都有断言钉住） */
OD.DMG_TYPES = ['钝击', '穿刺', '挥砍', '强酸', '寒冷', '火焰', '力场', '闪电', '黯蚀', '毒素', '光耀', '雷鸣', '心灵'];
/** 伤害类型的**别名**（图鉴/老数据里的另一种写法）→ 词表值 */
/* 2026-10-12：补两个图鉴里的真实写法 —— 「劈砍」（泽地熊人孢子奴仆）与「毒性」（毒气孢子）。
   不补的话它们会进 unknown（引擎拿「劈砍」去比抗性表永远不中＝抗性白写），且平伤动作的类型显示成原文。 */
OD.DMG_TYPE_CN = { '冷冻': '寒冷', '电击': '闪电', '雷电': '闪电', '酸': '强酸', '音波': '雷鸣', '雷': '雷鸣', '死灵': '黯蚀', '暗蚀': '黯蚀', '精神': '心灵', '斩击': '挥砍', '砍击': '挥砍', '劈砍': '挥砍', '刺击': '穿刺', '钝器': '钝击', '毒性': '毒素' };
/** 类型前的**限定词**（不是类型本身）——逐层剥掉，剩下的才是真类型：
    "非魔法攻击的钝击" / "非精金武器且非魔法攻击的钝击" / "非魔法武器的穿刺" / "魔法武器的挥砍"。
    ⚠ "非魔法"这层语义**不在本函数**：它由 combat-core 的 PHYSICAL_TYPES 口径负责
      （钝击/穿刺/挥砍只对非魔法攻击生效；真气驻拳 / 魔法武器即从此处绕过）。 */
const DMG_QUALIFIER_RE = [
  /^非[\u4e00-\u9fff]{1,6}武器且非魔法攻击的/,
  /^非魔法(?:武器)?(?:攻击)?的/,
  /^魔法武器的/,
  /^非魔法(?:武器)?(?:攻击)?/,
  /^[\u4e00-\u9fff]{0,4}武器的/
];

/** 效果 tag 词表（引擎真读的那些 + 5e 状态名补齐的四个）。
    ⚠ 与 js/mod-data.js 的 \`OPT.effectTag\` 是同源两份（那个文件要能**脱离 data.js** 单跑：
      审计工具 require 它时只桥了 window/OD）——action-model.test.js 有断言钉住两边集合相等。 */
OD.EFFECT_TAGS = ['alert', 'atk-adv', 'atk-dis', 'banished', 'blinded', 'brace-maneuver', 'burning', 'camp-supplies',
  'charger', 'charmed', 'cold', 'deafened', 'defensive-duelist', 'difficult-terrain', 'disengaging', 'dot', 'dual-wielder',
  'electric', 'elemental-adept', 'enfeeble', 'exhaustion', 'fire', 'fly', 'freedom', 'frightened', 'grappled',
  'great-weapon-master', 'half-dmg', 'haste', 'healing-potion', 'heavy-armor-master', 'inactive', 'longstrider', 'mark',
  'martial-adept', 'mobile', 'next-hit', 'next-miss', 'no-move', 'paralyzed', 'petrified', 'poison', 'poisoned',
  'polearm-master', 'prone', 'raging', 'restrained', 'rune-hill', 'savage-attacker', 'save-buff', 'sentinel',
  'sharpshooter', 'shield-master', 'silenced', 'slow', 'slowed', 'spell', 'spell-sniper', 'str-con-bonus', 'stunned',
  'taunted', 'tgt-adv', 'tgt-dis', 'thorns', 'trap', 'unarmed', 'unconscious', 'war-caster'];
/** 中文状态名 → 效果 tag。**按实测写**（2026-10-10 扫 66 个图鉴 txt 的「状态免疫」行，
   16 个词全在这里：中毒86 / 魅惑53 / 力竭47 / 恐慌43 / 麻痹43 / 石化31 / 倒地31 / 目盲19 /
   擒抱17 / 束缚16 / 耳聋16 / 震慑9 / 昏迷7 / 恐惧2 / 惊恐1 / 毒素1）。 */
OD.EFFECT_TAG_CN = {
  '中毒': 'poisoned', '毒素': 'poisoned', '魅惑': 'charmed', '力竭': 'exhaustion', '恐慌': 'frightened',
  '恐惧': 'frightened', '惊恐': 'frightened', '麻痹': 'paralyzed', '石化': 'petrified', '倒地': 'prone',
  '目盲': 'blinded', '擒抱': 'grappled', '擒拿': 'grappled', '束缚': 'restrained', '耳聋': 'deafened',
  '震慑': 'stunned', '昏迷': 'unconscious', '失能': 'inactive', '沉默': 'silenced', '减速': 'slowed',
  '放逐': 'banished', '受挑衅': 'taunted', '恐慌状态': 'frightened',
  /* 2026-10-13（AI 覆盖面第 3 项）：补两个**黄铜/铜/金龙专属吐息**用的状态词 ——
     「迟缓吐息」（无法执行反应 / 速度减半 / 不能多打一次）与「弱化吐息」（力量相关攻击与检定劣势）。
     没有它们时解析器抽不到状态词 ⇒ 这两条吐息落回 utility，**连 DC 都丢了**（实测：赤铜龙的迟缓吐息整条没进引擎）。
     ⚠ 词表只加"能落地"的那部分：引擎真读的载荷是 `slowed`（减速，跟迟缓同名）与 `atk-dis`（劣势），
        速度减半/动作经济那部分引擎没建模，如实留在 desc 里（面板与 LLM 看得到），不假称已实现。 */
  '迟缓': 'slowed', '弱化': 'enfeebled', '衰弱': 'enfeebled'   // '减速' 上面已有，别重复（重复键会被 eslint 类检查抓）
};
/** 状态 tag → **可落地的效果载荷**（2026-10-12 图鉴动作机械化）：豁免失败挂什么状态时，
    引擎真正读的 tag 是哪些。形状与既有写法**逐字对齐**（data.js 的藤蔓束缚/目盲/恐慌那几条）：
      · atk-dis = 它攻击有劣势；tgt-adv = 打它有优势（combat-core:2716/2719 的 effMod）
      · no-move = 不能移动（blockedReason）；inactive = 浪费动作（_inactive 检查）
      · paralyzed / blinded / deafened / sleeping 这几个 **id** 另有专门判定（combat-core:3311/3448/3457）
    ⚠ 只收引擎真读的载荷；查不中的 tag 走下方 statusEffectOf 的兜底（只挂 tag 本身，不写假机制）。 */
OD.STATUS_EFFECTS = {
  blinded:     { name: '目盲', tags: ['blinded', 'atk-dis', 'tgt-adv'] },
  charmed:     { name: '魅惑', tags: ['charmed', 'atk-dis'] },
  deafened:    { name: '耳聋', tags: ['deafened'] },
  frightened:  { name: '恐慌', tags: ['frightened', 'atk-dis'] },
  grappled:    { name: '擒抱', tags: ['grappled', 'no-move'] },
  inactive:    { name: '失能', tags: ['inactive', 'no-move'] },
  paralyzed:   { name: '麻痹', tags: ['paralyzed', 'inactive', 'no-move', 'tgt-adv'] },
  petrified:   { name: '石化', tags: ['petrified', 'inactive', 'no-move', 'tgt-adv'] },
  poisoned:    { name: '中毒', tags: ['poisoned', 'atk-dis'] },
  prone:       { name: '倒地', tags: ['prone', 'atk-dis', 'tgt-adv'] },
  restrained:  { name: '束缚', tags: ['restrained', 'no-move', 'atk-dis', 'tgt-adv'] },
  silenced:    { name: '沉默', tags: ['silenced'] },
  slowed:      { name: '减速', tags: ['slowed'] },
  stunned:     { name: '震慑', tags: ['stunned', 'inactive', 'no-move', 'tgt-adv'] },
  unconscious: { name: '昏迷', tags: ['unconscious', 'inactive', 'no-move', 'tgt-adv'] },
  exhaustion:  { name: '力竭', tags: ['exhaustion', 'atk-dis'] },
  banished:    { name: '放逐', tags: ['banished', 'inactive'] },
  taunted:     { name: '受挑衅', tags: ['taunted', 'atk-dis'] },
  /* 2026-10-13（AI 覆盖面第 3 项）：两条龙吐息的状态载荷 —— 只挂**引擎真读**的 tag（见文件头那条纪律）。
     `slowed` 在 EFFECT_TAGS 里、`atk-dis` 被 effMod 读；速度减半/动作经济**不**在这里假装实现。 */
  slowed:      { name: '减速', tags: ['slowed', 'atk-dis'] },   // 名字沿用既有那条（data.js:3159 的「减速」），别造第二个名字
  enfeebled:   { name: '弱化', tags: ['enfeebled', 'atk-dis'] }
};
/** 状态 tag → 标准化效果对象（applyEffects 那一条）：`{ id, name, tags, duration }`
    `rounds` = 持续轮数（图鉴的「1分钟」由调用方折算成 10）。查不中的 tag **不硬造机制**：
    名字沿用 `effectTagLabel`，载荷只有它自己。 */
OD.statusEffectOf = function (tag, rounds) {
  if (!tag) return null;
  const d = Math.max(1, parseInt(rounds, 10) || 2);
  const S = OD.STATUS_EFFECTS[tag];
  if (S) return { id: tag, name: S.name, tags: S.tags.slice(), duration: d };
  return { id: tag, name: (OD.effectTagLabel ? OD.effectTagLabel(tag) : '') || tag, tags: [tag], duration: d };
};

/** 伤害类型归一：→ { types:[词表值], unknown:[查不中的原文] }（**绝不静默丢**） */
OD.normalizeDmgTypes = function (list) {
  const arr = Array.isArray(list) ? list : (list == null ? [] : [list]);
  const types = [], unknown = [];
  arr.forEach(raw => {
    let s = String(raw == null ? '' : raw).replace(/[（(][^）)]*[）)]/g, '').trim();
    if (!s) return;
    for (let i = 0; i < 4; i++) {              // 限定词可能叠两层（"非精金武器且非魔法攻击的"）
      const before = s;
      DMG_QUALIFIER_RE.forEach(re => { s = s.replace(re, '').trim(); });
      if (s === before) break;
    }
    let v = OD.DMG_TYPES.indexOf(s) >= 0 ? s : (OD.DMG_TYPE_CN[s] || '');
    /* 兜底：图鉴/模组里的限定词五花八门（"非魔法且非银质攻击的钝击"、"由善良生物持用魔法武器的穿刺"），
       逐个写正则写不完 ⇒ **取串里第一个出现的词表词**（实测限定词一定在类型词前面）。
       例：'由善良生物持用魔法武器的穿刺' → 穿刺；'法术伤害' 里没有类型词 ⇒ 仍进 unknown（如实记账）。 */
    if (!v) { for (const t of OD.DMG_TYPES) { if (s.indexOf(t) >= 0) { v = t; break; } } }
    if (v) { if (types.indexOf(v) < 0) types.push(v); }
    else if (s && unknown.indexOf(s) < 0) unknown.push(s);
  });
  return { types: types, unknown: unknown };
};
/** 效果 tag 归一：→ { tags:[tag], unknown:[查不中的原文] }；本身就是合法 tag 的（英文）直接收 */
OD.normalizeEffectTags = function (list) {
  const arr = Array.isArray(list) ? list : (list == null ? [] : [list]);
  const tags = [], unknown = [];
  arr.forEach(raw => {
    const s = String(raw == null ? '' : raw).replace(/[（(][^）)]*[）)]/g, '').trim();
    if (!s) return;
    const v = OD.EFFECT_TAGS.indexOf(s) >= 0 ? s : (OD.EFFECT_TAG_CN[s] || '');
    if (v) { if (tags.indexOf(v) < 0) tags.push(v); }
    else if (unknown.indexOf(s) < 0) unknown.push(s);
  });
  return { tags: tags, unknown: unknown };
};

/** 效果 tag → **中文标签**（面板展示用；唯一词表 = mod-data 的 `OPT.effectTag`，与下拉是同一份）。
    ⚠ 为什么不各写一份：tag 的中文名散在面板/日志里就会漂（"受挑衅"/"挑衅"这种）。查不中就原样返回 tag
    ——展示宁可显示英文，也不许显示空白。 */
OD.effectTagLabel = function (tag) {
  if (!tag) return '';
  const opts = (OD.modData && OD.modData.OPT && OD.modData.OPT.effectTag) || null;
  if (opts) {
    const hit = opts.find(o => (Array.isArray(o) ? o[0] : o) === tag);
    if (hit) return Array.isArray(hit) ? hit[1] : hit;
  }
  const keys = Object.keys(OD.EFFECT_TAG_CN || {});          // 兜底：从「中文 → tag」反查
  for (let i = 0; i < keys.length; i++) if (OD.EFFECT_TAG_CN[keys[i]] === tag) return keys[i];
  return tag;
};
/** 一组 tag → 中文顿号串（空数组 → ''） */
OD.effectTagLabels = function (list) {
  return (Array.isArray(list) ? list : []).map(t => OD.effectTagLabel(t)).filter(Boolean).join('、');
};

/** 动作模板（按 id / 中文名 / 英文名 查） */
OD.actionOf = function (idOrName) {
  const n = idOrName == null ? '' : String(idOrName).trim();
  if (!n) return null;
  return (OD.ACTIONS || []).find(a => a.id === n || a.name === n || a.en === n) || null;
};
/** 能力模板（同上） */
OD.abilityOf = function (idOrName) {
  const n = idOrName == null ? '' : String(idOrName).trim();
  if (!n) return null;
  return (OD.ABILITIES || []).find(a => a.id === n || a.name === n || a.en === n) || null;
};

/** **唯一真源**：单位（怪物 / NPC / 玩家）→ { actions, extraSkills, traits, legendary, spellPlan, stamps, unknown }
 *  · 兼容三条老路：内联 \`actions[]\` 原样透传；\`extraSkills\` 字符串数组原样带出；\`multiAttack\`
 *    这类顶层字段一并读进 stamps（片 3 的生成物就是这些顶层字段 + 引用式动作混着用）。
 *  · \`stamps\` = 能力能**投影进引擎**的那几个字段（saveAdvantage / legendaryResistance / legendaryActions /
 *    multiAttack / immuneTags / immuneTypes / modes）——片 4 由 \`toCombatant\` 盖章到战斗单位上。
 */
OD.resolveAbilities = function (u) {
  const unit = u || {};
  const out = { actions: [], extraSkills: [], traits: [], legendary: [], spellPlan: null, stamps: {}, unknown: [] };
  const uni = (k, v) => {
    if (v == null) return;
    const arr = Array.isArray(v) ? v : [v];
    out.stamps[k] = out.stamps[k] || [];
    arr.forEach(x => { if (x != null && out.stamps[k].indexOf(x) < 0) out.stamps[k].push(x); });
  };
  const mx = (k, v) => { const n = Number(v); if (isFinite(n) && n > 0) out.stamps[k] = Math.max(out.stamps[k] || 0, n); };

  /* ① 动作：内联（老形状）与引用式（模板 + 实参）都吃 */
  (unit.actions || []).forEach(a => {
    if (!a || typeof a !== 'object') return;
    if (!a.ref) { out.actions.push(a); return; }                       // 内联：原样透传（旧档/旧 MOD）
    const tpl = OD.actionOf(a.ref);
    if (!tpl) { out.unknown.push('action:' + a.ref); out.actions.push(a); return; }   // 查不中：保留 + 记账
    const merged = {}, over = [];
    const def = tpl.def || {};
    Object.keys(def).forEach(k => { merged[k] = def[k]; });
    Object.keys(a).forEach(k => {
      if (k === 'ref') return;
      merged[k] = a[k];
      if (JSON.stringify(def[k]) !== JSON.stringify(a[k])) over.push(k);
    });
    if (!merged.name) merged.name = tpl.name;
    if (!merged.kind) merged.kind = (tpl.mech && tpl.mech.kind) || 'melee';
    if (merged.area == null && tpl.mech && tpl.mech.area) merged.area = true;
    merged.__ref = tpl.id;
    merged.__tpl = tpl.name;
    merged.__overridden = over;                                        // 面板据此显示"已覆盖 / 恢复模板值"
    out.actions.push(merged);
  });

  /* ② 能力：'ab-x' / {ref:'ab-x',uses:3} / 内联对象 三种写法 */
  const recs = [];
  (unit.abilities || []).forEach(x => {
    if (!x) return;
    if (typeof x === 'string') {
      const t = OD.abilityOf(x);
      if (!t) { out.unknown.push('ability:' + x); return; }
      recs.push({ tpl: t, inst: {} });
      return;
    }
    const t = x.ref ? OD.abilityOf(x.ref) : (x.id ? OD.abilityOf(x.id) : null);
    if (t) { recs.push({ tpl: t, inst: x }); return; }
    if (x.ref || x.id) out.unknown.push('ability:' + (x.ref || x.id));
    out.traits.push(x);                                                // 内联能力（作者直接写的）
  });
  recs.forEach(r => {
    const t = r.tpl, inst = r.inst, eff = t.effects || {};
    const val = k => (inst[k] != null ? inst[k] : (t.def ? t.def[k] : undefined));
    if (eff.multiAttack != null || t.kind === 'multiattack') mx('multiAttack', val('count') != null ? val('count') : eff.multiAttack);
    if (eff.legendaryActions != null || t.kind === 'legendary') {
      mx('legendaryActions', val('count') != null ? val('count') : eff.legendaryActions);
      out.legendary.push(Object.assign({}, t, { uses: val('count') != null ? val('count') : eff.legendaryActions }));
    }
    if (eff.legendaryResistance != null) mx('legendaryResistance', val('uses') != null ? val('uses') : eff.legendaryResistance);
    uni('saveAdvantage', eff.saveAdvantage);
    uni('immuneTags', eff.immuneTags);
    uni('immuneTypes', eff.immuneTypes);
    if (eff.modes) { out.stamps.modes = out.stamps.modes || {}; Object.keys(eff.modes).forEach(k => { out.stamps.modes[k] = Math.max(out.stamps.modes[k] || 0, eff.modes[k]); }); }
    if (t.kind === 'spell') {
      const sk = val('skills');
      (Array.isArray(sk) ? sk : (sk ? [sk] : [])).forEach(id => { if (out.extraSkills.indexOf(id) < 0) out.extraSkills.push(id); });
      const sp = val('spellPlan');
      if (sp && !out.spellPlan) out.spellPlan = sp;
    }
    if (t.kind !== 'spell' && t.kind !== 'legendary') out.traits.push(Object.assign({}, t, inst));
  });

  /* ③ 老路字段（片 3 的生成物仍是这些顶层字段）：一并读进同一份输出 */
  (unit.extraSkills || []).forEach(id => { if (out.extraSkills.indexOf(id) < 0) out.extraSkills.push(id); });
  if (unit.multiAttack) mx('multiAttack', unit.multiAttack);
  if (unit.legendaryActions) mx('legendaryActions', unit.legendaryActions);
  if (unit.legendaryResistance) mx('legendaryResistance', unit.legendaryResistance);
  (unit.immuneTags || []).forEach(t => uni('immuneTags', t));
  (unit.immuneTypes || []).forEach(t => uni('immuneTypes', t));
  (unit.saveAdvantage || []).forEach(t => uni('saveAdvantage', t));
  if (unit.modes) { out.stamps.modes = out.stamps.modes || {}; Object.keys(unit.modes).forEach(k => { out.stamps.modes[k] = Math.max(out.stamps.modes[k] || 0, unit.modes[k]); }); }
  /* 传奇动作**清单**（名字/消耗/描述）一起带走：面板要显示"这个单位实际能做哪些传奇动作"，
     而单位是从怪物记录造出来的（MOD 覆盖/手改都算）⇒ 清单必须**随单位**，不能到面板里再去查记录
     （那样 MOD 怪/被改过的记录会显示成另一份数据）。 */
  if (Array.isArray(unit.legendaryActionList) && unit.legendaryActionList.length) {
    out.stamps.legendaryActionList = unit.legendaryActionList.map(x => Object.assign({}, x));
  }
  if (unit.spellPlan && !out.spellPlan) out.spellPlan = unit.spellPlan;
  out.unknown.forEach(x => { if (OD.__abilityUnknown) OD.__abilityUnknown.push(x); });   // 自检缝（不静默）
  return out;
};
/** 只取引擎要盖章的那部分（片 4 的 toCombatant 用它；与 resolveAbilities 同一份口径） */
OD.abilityStamps = function (u) { return OD.resolveAbilities(u).stamps; };

/* ============ 2026-10-12（怪物规模化自检 L1）：怪物动作 → 战斗技能的**唯一真源** ============
   此前这段映射在 battle.js 里**抄了两份**（`buildEnemies` 主路径 / 召唤物挂接），差异只有一处：
   主路径的 melee/ranged `desc` 末尾附「（多重攻击 N 段）」，召唤物不附。抄两份的代价是「改一处漏一处」；
   而几千只怪的批次必须能**零 DOM 在 Node 里逐只验**（`js/tools/smoke-monsters.js` 就吃这个函数）。
   ⚠ 唯一入口：引用式动作（`{ref:'act-claw'}`）必须先经 `OD.resolveAbilities` 物化 —— 本函数内部已做。
   ⚠ 野兽形态（`battle.js` 野生形态那段）**不共用**这里：它是给玩家变身用的另一种投影
     （只收 melee/ranged、desc 前缀不同、ranged 分支无 hits 且带 ranged:true）—— 语义不同，不硬凑一个函数。 */

/** '2d6' → 6（面数）；'2d6+3' / '' / 非法 → 6（与 battle.js 原实现一致，勿改） */
OD.diceSides = function (d) {
  const m = String(d).match(/^(\d+)d(\d+)$/);
  return m ? +m[2] : 6;
};
/** '2d6' → 2（骰数）；非法 → 1 */
OD.diceCount = function (d) {
  const m = String(d).match(/^(\d+)d\d+$/);
  return m ? +m[1] : 1;
};

/** 怪物动作 → 战斗技能（唯一真源）
 *  `opts.kinds`        收哪几类（缺省 ['spell','save','melee','ranged']）
 *  `opts.multiNote`    melee/ranged 的 desc 末尾是否附「（多重攻击 N 段）」（主路径 true / 召唤物 false）
 *  `opts.hits`         段数（缺省 m.multiAttack || 1）
 *  `opts.missing`      （可选，传出数组）引用了不存在 OD.SKILLS[a.skill] 的动作名 —— 运行时仍**静默跳过**
 *                      （与旧行为一致），冒烟工具据此报硬失败。
 *  返回：技能数组（同名动作 id 去重：mon-<name> / mon-<name>-2…） */
/** 2026-10-13（用户点名）：**瞬移（迷踪步/任意门/魔怪传送）** —— 怪物侧唯一真源。
    玩家侧早就完备（`teleport:true` 的技能 → battle.js 的 `teleportUnit` + 残影 + 客机同步），
    缺的是怪物：图鉴里「传送」是 utility（不产技能）、施法块里的迷踪步/任意门也没被映射（它们不在施法者法术表里）。
    返回**技能对象**（形状与 `OD.SKILLS['misty-step']` 逐字段同构：`target:'area'` + `teleport:true` + `range`），
    这样 battle.js 的执行段（先算落点、再 `teleportUnit`）**一行都不用改**。
    `data` = 怪的静态数据（读 `spellPlan` 里的法术名）。
    ⚠ 幂等：同一个 unit 调两次只产一条（按 id 去重）。 */
OD.monsterTeleportsOf = function (m, unit) {
  const mon = m || {};
  const u = unit || mon;
  const out = [];
  const seen = {};
  const push = (id, name, range, consume, note) => {
    if (!id || seen[id]) return;
    seen[id] = 1;
    out.push({ id: id, name: name, category: 'action', target: 'area', consume: consume || 'action',
      range: Math.max(5, Math.round(range || 30)), teleport: true, radius: 0,
      desc: '瞬移：传送到 ' + Math.max(5, Math.round(range || 30)) + ' 尺内一处空位' + (note ? '（' + note + '）' : '') });
  };
  /* ① 施法块里点名的瞬移法术（大法师/巫妖/精魂纳迦…）——沿用既有技能（吟唱/位阶口径一致） */
  const plan = String(mon.spellPlan || '') + ' ' + ((mon.extraSkills || []).join(' '));
  [['misty-step', /迷踪步/], ['dimension-door', /任意门/], ['thunder-step', /雷霆步/], ['far-step', /渺远步/]]
    .forEach(pair => {
      if (!pair[1].test(plan)) return;
      const base = OD.SKILLS && OD.SKILLS[pair[0]];
      if (base) push('mon-' + pair[0], base.name, base.range, base.consume, '原法术：' + pair[0]);
    });
  /* ② 动作名/正文里的"传送/瞬移"（巴洛炎魔 120 尺 / 奥登罗斯魔 60 尺 / 独角兽 1 里…）
        ——范围从正文读（`至多N尺` / `N尺内` / `1里`），读不到给 30 尺。 */
  ((OD.resolveAbilities(mon) || {}).actions || []).forEach(a => {
    if (!a || !a.name) return;
    const txt = String(a.name) + ' ' + String(a.note || '');
    if (!/传送|瞬移|闪现/.test(txt)) return;
    /* ⚠ 同一只怪**只留一条瞬移**（实测：奥登罗斯魔施法块有任意门、动作块又写了传送 ⇒ 两条重复）。 */
    if (out.length) return;
    /* 范围从正文读：**优先"至多/最多 N 尺"**（官方传送都这么写），再退回"N 尺内"；
       ⚠ 不能只抓第一个"N 尺"——实测「噬脑怪」正文先出现"5 尺"（触及），抓到就变成 5 尺瞬移（等于没瞬移）。
       "1 里"那种跨城传送在战斗尺度上等同于无限 ⇒ 统一按 120 尺落地（战术意义一致，AI 也好判）。 */
    const li = /(\d+)\s*里/.exec(txt);
    const maxFt = /(?:至多|最多)\s*(\d+)\s*尺/.exec(txt);
    const anyFt = /(\d+)\s*尺/.exec(txt);
    /* ⚠ 下限 30 尺（= 迷踪步那一档）：抽出来的数**小于它就别当瞬移**——
       实测「噬脑怪」某条动作正文里带"5 尺"，抽出来是个 5 尺瞬移（等于没瞬移，纯噪声）。 */
    const raw = li ? 120 : (maxFt ? Number(maxFt[1]) : (anyFt ? Number(anyFt[1]) : 30));
    if (raw < 30) return;
    const range = raw;
    /* ⚠ 同一只怪**只留一条**"传送"：奥登罗斯魔的施法块写了任意门、动作块又写了传送（实测重复）。 */
    if (out.some(x => x.name === '传送')) return;
    push('mon-teleport', '传送', range, 'action', String(a.name));
  });
  /* 去重：unit 上已经有同名瞬移技能就不重复产 */
  const have = {};
  ((u && u.skills) || []).forEach(s => { if (s && s.teleport) have[s.id] = 1; });
  return out.filter(s => !have[s.id]);
};

/** 2026-10-13（用户：「斥力吐息…做，接着做」）：**强制位移型吐息** —— 怪物侧唯一真源。
    背景：青铜龙 4 条「斥力吐息」在图鉴里是 `kinds:["utility"]`（只有说明文字，引擎一条都吃不到），
    而引擎**早就有**现成的强制位移通道（技能上的 `push`/`pull` + `core.displaceUnit` + 视图层逐格回退），
    缺的只是"把原文解析成技能"这一层 —— 与 `monsterTeleportsOf` 同一模式（运行时合成，不动生成物）。
    原文（**只从 note 读**，名字里全是"吐息"没有数值）：
      「斥力吐息。青铜龙呼出斥力能量并覆盖30尺的锥状区域。该区域内的每个生物都必须进行一次
        DC 12的力量豁免检定。豁免失败则被向龙所在的方向推后30尺。」
    ⇒ { 锥形 30 尺(=6 格) · 力量豁免 DC 12 · 失败推后 30 尺 }；年龄档不同 ⇒ DC 12/15/19/23、推 30/40/60/60。
    ⚠ 拿不到「锥状 + N 尺」就不产（绝不瞎算）；伤害为 0 是**官方口径**（斥力吐息只推不伤）。
    ⚠ 幂等：同一个 unit 调两次只产一条（按 note 指纹去重）。 */
OD.displaceAbilitiesOf = function (m, unit) {
  const mon = m || {}, u = unit || mon;
  const out = [];
  const seen = {};
  ((OD.resolveAbilities(mon) || {}).actions || []).forEach(a => {
    if (!a || !a.name) return;
    const txt = String(a.name) + ' ' + String(a.note || '');
    /* 判据 = 名字里的"斥力/推力" + 正文里的"锥状区域"（不要用裸"推后"，迟缓吐息那句也可能带）。
       ⚠ 不要把 `a.kind === 'save'` 的条目也收进来：带伤害骰的吐息在 monsterSkillsOf 里已经是技能。 */
    if (!/斥力|推力/.test(String(a.name))) return;
    const coneM = /(\d+)\s*尺\s*的?\s*锥状/.exec(txt);
    if (!coneM) return;
    const dcM = /DC\s*(\d+)/.exec(txt);
    const pushM = /推后\s*(\d+)\s*尺/.exec(txt);
    const key = String(a.name) + '|' + coneM[1] + '|' + (dcM ? dcM[1] : '') + '|' + (pushM ? pushM[1] : '');
    if (seen[key]) return;
    seen[key] = 1;
    const len = Math.max(1, Math.round(Number(coneM[1]) / 5));          // 30 尺 ⇒ 6 格
    const feet = pushM ? Math.max(5, Number(pushM[1])) : 10;            // 推后距离（缺省 10 尺）
    const dc = dcM ? Number(dcM[1]) : 12;
    const base = 'mon-displace-' + String(a.name).replace(/\s/g, '');
    const id = (u.skills || []).some(s => s && (s.id === base || s.id.indexOf(base + '-') === 0)) ? base + '-2' : base;
    out.push({ id: id, name: a.name, category: 'action', target: 'area', consume: 'action',
      shape: 'cone', cone: { length: len, width: len }, radius: len,   // radius 供本地 AI 的候选池与 aimArea 兜底
      save: { stat: 'str', dc: dc, dice: undefined, type: '', halfOnSuccess: false },
      /* ⚠ 位移**不是 push**（push 的语义是"格数"，且总是沿"施法者→目标"外推）——
         这里显式给英尺，方向语义与 push 一致（**朝远离龙的方向**，原文"向龙所在的方向推后"= 从龙往外推）。 */
      displace: { feet: feet, dir: 'away' },
      desc: '怪物动作：' + a.name + '（' + (len * 5) + ' 尺锥形 · 力量豁免 DC ' + dc +
        ' · 失败被推后 ' + feet + ' 尺 · 无伤害）' });
  });
  return out.filter(s => !((u.skills || []).some(x => x && x.id === s.id)));
};

/** 2026-10-13（用户：「墙，现在可以实现了」）：**怪物造墙** —— 怪物侧唯一真源。
    背景：怪物技能表里墙 **0 条**（`monsterSkillsOf` 只产 spell/save/melee/ranged，utility 一律不产），
    而玩家侧墙的整条链路（`wallLimits`/`wallCandidate`/`addWall`/`crossWall`/`hitWall`/元素反应）
    **全部就位**。与瞬移/斥力吐息同一模式：运行时把动作合成为 `{ target:'area', wall:{…} }`，
    执行段（`addWall`）因此一行都不用改。
    标签/阻挡的推断（保守优先，认不出 ⇒ 力场 = **不参与元素反应**、**阻挡**）：
      · 冰/霜/雪 ⇒ cold；火/焰 ⇒ fire；荆棘/藤 ⇒ thorn；力场/秘法/屏障 ⇒ force
      · `block`：力场/荆棘/冰**挡路**；火墙**穿过受伤害**（与官方 4 条墙同口径）
    ⚠ `act-wall-of-ice` 是容器式条目、正文解析落在子条目上（已经以 `kind:'save'` 进引擎），
      这里按"名字+正文"认，产出的 id 以 `mon-wall-` 开头 ⇒ 与既有技能**不冲突**（幂等按 id）。 */
OD.monsterWallsOf = function (m, unit) {
  const mon = m || {}, u = unit || mon;
  const out = [];
  ((OD.resolveAbilities(mon) || {}).actions || []).forEach(a => {
    if (!a || !a.name) return;
    /* 2026-10-13 两版判据的教训：
       ① 第一版扫**全文** ⇒ 把"梦魇"叙事段落里的"…船墙…"也当成造墙动作（**假阳性**）；
       ② 第二版只认**动作名**里的"墙|Wall" ⇒ 又漏掉官方命名的 **Wall of Ice/Stone/Water/Thorns/Fire**
          （名字里只有"Ice"，"Wall of" 在**正文**里）⇒ 冰魔的冰墙整条不见了。
       最终口径："动作名" 或 "正文以 Wall of 开头/含 Wall of"（中文名字照样认"墙/壁"）。 */
    if (!/墙|壁|Wall/.test(String(a.name)) && !/Wall\s+of\b/i.test(String(a.note || ''))) return;
    const txt = String(a.name) + ' ' + String(a.note || '');
    const tags = [];
    if (/冰|霜|雪/.test(txt)) tags.push('cold');
    if (/火|焰/.test(txt)) tags.push('fire');
    if (/荆棘|藤/.test(txt)) tags.push('thorn');
    if (/力场|秘法|屏障/.test(txt)) tags.push('force');
    if (!tags.length) tags.push('force');
    const block = tags.indexOf('cold') >= 0 || tags.indexOf('thorn') >= 0 || tags.indexOf('force') >= 0;
    const lenM = /(\d+)\s*尺\s*(?:长|高|宽)?/.exec(txt);
    const length = lenM ? Math.max(2, Math.min(10, Math.round(Number(lenM[1]) / 5))) : 4;
    /* 伤害骰三级：① 正文里的 NdM ② 该动作**自身**的 dice（冰墙 = 10d6，生成器已抽到）③ 无（纯阻挡墙）。
       ② 这条很重要：官方冰墙就是"放下时砸 10d6 + 之后是一面挡路的墙"，只造墙不砸伤害会**悄悄变弱**。 */
    const diceM = /(\d+d\d+)/.exec(txt) || (a.dice ? [a.dice, a.dice] : null);
    const base = 'mon-wall-' + String(a.name).replace(/\s/g, '');
    if ((u.skills || []).some(s => s && s.id === base)) return;   // 幂等
    out.push({ id: base, name: a.name, category: 'action', target: 'area', consume: 'action', range: 60,
      wall: { length: length, width: 1, tags: tags, dice: diceM ? diceM[1] : undefined, block: block, duration: 3 },
      _aiWall: true,
      desc: '造墙：' + a.name + '（' + (length * 5) + ' 尺 · ' + (block ? '阻挡移动' : '穿过受伤害') +
        (diceM ? ' · ' + diceM[1] : '') + ' · 3 回合）' });
  });
  return out;
};

OD.monsterSkillsOf = function (m, opts) {
  const o = opts || {};
  const kinds = o.kinds || ['spell', 'save', 'melee', 'ranged'];
  const hits = o.hits != null ? o.hits : ((m && m.multiAttack) || 1);
  const out = [];
  const seen = {};
  const monId = name => { const base = 'mon-' + name; const n = (seen[base] = (seen[base] || 0) + 1); return n === 1 ? base : base + '-' + n; };
  /* 2026-10-13：**斥力吐息**这类"只推不伤"的动作先由唯一真源挂上 `displace`（见 displaceAbilitiesOf），
     下面的路由只负责把它物化成技能（与 `monsterTeleportsOf` 挂在 buildEnemies 上是同一模式）。 */
  const raws = OD.displaceAbilitiesOf ? OD.displaceAbilitiesOf(m, m) : [];
  const rawByName = {};
  raws.forEach(s => { rawByName[s.name] = s; });
  ((OD.resolveAbilities(m) || {}).actions || []).forEach(a => {
    if (a && !a.displace && rawByName[a.name]) a = Object.assign({}, a, rawByName[a.name]);
    /* 2026-10-12（图鉴动作机械化）：准入条件补 `flatDamage`（固定伤害动作，蝙蝠 1 点咬击）
       与 `effect`（纯状态豁免动作，致盲吐息）——漏了它们这些动作会**静默消失**。 */
    /* 2026-10-13：强制位移型（斥力吐息）走`OD.displaceAbilitiesOf` 预挂的 `a.displace` —— 它**没有 dice**
       （官方只推不伤），下面那条准入条件会把它整条挡掉，所以这条分支必须在准入之前。 */
    if (a && a.displace) { out.push(Object.assign({}, a, { id: monId(a.name) })); return; }
    if (!a || !a.name || (!a.dice && !a.save && !a.skill && a.flatDamage == null && !a.effect)) return;
    if (a.kind === 'spell') {
      if (kinds.indexOf('spell') < 0) return;
      const base = OD.SKILLS && OD.SKILLS[a.skill];
      if (!base) { if (o.missing) o.missing.push(a.name); return; }
      out.push(Object.assign({}, base, { id: monId(a.name), name: a.name, uses: a.uses,
        desc: '怪物动作：' + a.name + '（施法）' + (a.uses ? ' · 每场 ' + a.uses + ' 次' : '') }));
      return;
    }
    if (a.kind === 'save') {
      if (kinds.indexOf('save') < 0) return;
      /* 2026-10-12：两条子形态 —— ① 有伤害骰（吐息）；② **纯状态**（致盲吐息/妖精魅惑：无骰、
         豁免失败挂 applyEffects）。后者以前根本没进过引擎（解析层就没产出），现在走同一条路。
         ⚠ 无伤害时 **不写「成功减半」**（写出来是假信息）。 */
      const ef = a.effect ? OD.statusEffectOf(a.effect, a.effectRounds) : null;
      const sk = {
        id: monId(a.name), name: a.name, category: 'action', target: a.area ? 'area' : 'unit', consume: 'action',
        save: { stat: a.save || 'dex', dc: a.dc || 12, dice: a.dice, type: a.dmgType || '',
          halfOnSuccess: a.dice ? (a.half !== false) : false },
        radius: a.radius, shape: a.shape, cone: a.cone, dmgType: a.dmgType, recharge: a.recharge, uses: a.uses
      };
      if (ef) sk.applyEffects = [ef];
      sk.desc = '怪物动作：' + a.name + '（' + (a.dice ? a.dice + ' ' + (a.dmgType || '') + ' · ' : '') +
        '豁免 DC ' + (a.dc || 12) +
        (a.dice && a.half !== false ? ' · 成功减半' : '') +
        (ef ? ' · 失败 → ' + ef.name + ' ' + ef.duration + ' 轮' : '') +
        (a.shape === 'cone' && a.cone ? ' · ' + (a.cone.length * 5) + ' 尺锥形' : '') +
        (a.recharge ? ' · 充能 ' + a.recharge + '~6' : '') +
        (a.uses ? ' · 每场 ' + a.uses + ' 次' : '') + '）';
      out.push(sk);
      return;
    }
    if (a.kind !== 'melee' && a.kind !== 'ranged') return;   // 其它 kind（utility 等）不产技能（与旧行为一致）
    if (kinds.indexOf(a.kind) < 0) return;
    /* 2026-10-12：**固定伤害**（蝙蝠/鼠/渡鸦的「伤害：1点穿刺伤害」——原文没有骰子）。
       表达成 `flatDamage + damageDiceSides:0/damageCount:0`：引擎按固定值结算（`_resolveAttack`），
       且**不被暴击翻倍**（5e 口径：固定值不是骰）。`damageBonus:0` 必须显式写，否则会继承单位的加值。 */
    const flat = a.flatDamage != null;
    out.push({
      id: monId(a.name), name: a.name, category: 'action', target: 'unit', consume: 'action',
      range: a.kind === 'ranged' ? 60 : (a.reach || 5), hit: a.hit,   // 2026-09-06 触及 reach（气/土元素猛击 10 尺）
      damageDiceSides: flat ? 0 : OD.diceSides(a.dice), damageCount: flat ? 0 : OD.diceCount(a.dice),
      damageBonus: flat ? 0 : a.bonus, flatDamage: flat ? a.flatDamage : undefined,
      damageParts: Array.isArray(a.damageParts) && a.damageParts.length ? a.damageParts : undefined,
      hits: hits, dmgType: a.dmgType,
      desc: '怪物动作：' + a.name + ' ' + (flat ? a.flatDamage + ' 点' : a.dice + (a.bonus ? '+' + a.bonus : '')) + ' ' +
        (a.dmgType || '') + (Array.isArray(a.damageParts) && a.damageParts.length
          ? ' + ' + a.damageParts.map(p => p.dice + (p.type ? ' ' + p.type : '')).join(' + ') : '') +
        (o.multiNote ? '（多重攻击 ' + hits + ' 段）' : '')
    });
  });
  return out;
};

/** 运行时插拔（剧情赐福 / 觉醒 / 任务奖励 / DM 授予）：玩家 pl.abilities、NPC npc.abilities 同一套。
 *  \`idOrObj\`：'ab-magic-resistance' 或 { ref:'ab-legendary-resistance', uses:5 } 或内联能力对象；
 *  \`opts\`：额外实参（uses 等）。返回 true = 这次真的加上了（重复 / 查不中 ⇒ false，不静默成功）。 */
OD.grantAbility = function (u, idOrObj, opts) {
  if (!u || idOrObj == null) return false;
  const rec = (typeof idOrObj === 'string') ? { ref: idOrObj } : Object.assign({}, idOrObj);
  if (typeof rec.ref === 'string' && !OD.abilityOf(rec.ref) && !rec.name) return false;
  if (typeof rec.ref !== 'string' && !rec.name && !rec.id) return false;
  if (opts) Object.assign(rec, opts);
  u.abilities = u.abilities || [];
  const key = rec.ref || rec.id || rec.name;
  const hit = u.abilities.find(x => x && (x.ref || x.id || x.name) === key);
  if (hit) return false;
  u.abilities.push(rec);
  return true;
};
/** 撤销：按 id / ref / 中文名 都认（'ab-magic-resistance'、'魔法抗性'）。返回 true = 真移除了。 */
OD.revokeAbility = function (u, id) {
  if (!u || !Array.isArray(u.abilities) || id == null) return false;
  const key = String(id);
  const i = u.abilities.findIndex(x => {
    if (!x) return false;
    if (typeof x === 'string') return x === key || ((OD.abilityOf(x) || {}).name === key);
    return (x.ref === key || x.id === key || x.name === key || ((OD.abilityOf(x.ref) || {}).name === key));
  });
  if (i < 0) return false;
  u.abilities.splice(i, 1);
  return true;
};

/** 2026-10-10 片 4：**投掷的唯一判据**（用户拍板的三条收紧）。
    原来 `buildSkills` 无条件给所有人挂 `throw` ⇒ 狼/野猪/构装生物也能扔标枪（用户 2026-09-01 报过）。
    判据（任一成立即可投，显式 false 最高优先）：
      ① `canThrow === false` ⇒ 不能（作者/数据说了算）
      ② `canThrow === true` ⇒ 能（作者显式勾）
      ③ **玩家角色**（有职业/种族，不是怪物记录）⇒ 能 —— 类人形态，随身总能扔点东西；
         这一条是与今天行为的兼容阀：否则老档玩家会**凭空少一个按钮**
      ④ 背包/装备里有**可投物品**（`throwable` 子表 或 props 含「投掷」）
      ⑤ `throwable === true`（生成器按"类人形态 / 有投掷或远程动作"盖章，见 gen-monsters） */
OD.canThrow = function (u) {
  if (!u) return false;
  if (u.canThrow === false) return false;
  if (u.canThrow === true || u.throwable === true) return true;
  if (u.cls || u.race || u.classes) return true;                       // 玩家角色（含 NPC 类人）
  /* 类人形态：**运行时判 tags**（而不是只信生成器盖的章）——因为 data.js 手写的那 15 只怪
     （地精/警卫/平民…按 id 抢先入库）没有 throwable 字段，只认章的话它们会莫名其妙不能投。 */
  if ((u.tags || []).indexOf('类人生物') >= 0) return true;
  if (u.ranged === true) return true;                                  // 远程型怪（弓/投石/标枪——既有字段，地精弓箭手走这条）
  /* 有远程/投掷类动作（掷石巨魔、长弓怪这种非类人也该能扔）：注意动作可能是**引用式**的
     （名字/kind 在动作库里）⇒ 走 resolveAbilities 物化后再看。 */
  if (OD.resolveAbilities(u).actions.some(a => a && (a.kind === 'ranged' || /掷|投掷/.test(a.name || '')))) return true;
  const inv = [];
  (u.inventory || []).forEach(x => inv.push(typeof x === 'string' ? x : (x && x.id)));
  if (u.equipment) Object.keys(u.equipment).forEach(k => { const v = u.equipment[k]; if (v) inv.push(typeof v === 'string' ? v : (v && v.id)); });
  return inv.some(id => {
    const it = id && OD.findItem(id);
    return !!(it && (it.throwable || (it.props || []).some(p => String(p).indexOf('投掷') >= 0)));
  });
};

/** 技能条生成（按职业/种族/背包；输入 Combatant 同构数据，输出技能引用数组）
    2026-08-22 有限法术定稿：法术类技能 = 已习得（u.spells 各环级）才挂战斗按钮；
    unlimitedSpells（学徒莉娜 = 高环测试队员）保持职业全套；职业特性/种族/物品技能无条件 */
OD.buildSkills = function (u) {
  const list = [];
  const add = id => { const s = OD.SKILLS[id]; if (s && !list.some(x => x.id === id)) list.push(s); };
  const cls = u.cls || '';
  const race = u.race || '';
  // 怪物额外技能（地精施法者等：法术，不限次数）
  (u.extraSkills || []).forEach(add);
  // 常规动作（全员，2026-08-23 补撤离/回避/躲藏/协助——5e 战斗动作）
  add('melee-attack');
  add('dash');
  /* 2026-10-10 片 4：投掷**不再无条件**（唯一判据 = OD.canThrow；狼/野猪/构装生物不再会扔东西）。 */
  if (OD.canThrow(u)) add('throw');
  add('disengage');
  add('dodge');
  add('hide');
  add('help');
  if (u.ranged) add('ranged-shoot');   // 远程型怪物
  // 职业动作/特性（非法术，无条件）
  // 副手攻击（双持，2026-08-23 按 5e 双持规则修正）：副手为**轻型**有骰武器才可——
  // 盾/空副手/非轻型（长剑等）不挂；装备槽优先，无装备按职业默认（buildWeapons：战士盾、游侠/盗贼匕首 → 匕首可双持）；
  // 双持客专长（2026-08-23）：非轻型武器也可双持
  const feats = u.feats || [];
  const offId = (u.equipment && u.equipment.off) || (OD.buildWeapons(u).off && OD.buildWeapons(u).off.id);
  const offIt = offId ? OD.findItem(offId) : null;
  if (offIt && offIt.dice && offIt.props &&
    (offIt.props.some(p => p.indexOf('轻型') !== -1) || feats.includes('dual-wielder'))) add('offhand-attack');
  // 专长主动技能（2026-08-23 专长库）：防御式决斗（反应）/ 猛力攻击 / 精准射击·猛力 / 柄击 / 冲锋攻击
  // 子职业技能（2026-08-24）：狂战士狂怒攻击 / 战斗大师卓越骰
  if (u.subclass === 'berserker') add('berserk-attack');
  if (u.subclass === 'battle-master') add('superiority-die');
  if (feats.includes('defensive-duelist')) add('defensive-duelist');
  if (feats.includes('great-weapon-master')) add('power-attack');
  if (feats.includes('sharpshooter')) add('sharpshooter-attack');
  if (feats.includes('polearm-master')) add('polearm-butt');
  if (feats.includes('charger')) add('charger-attack');
  // 兼职（2026-08-24）：职业动作/特性与职业全套法术按**各职业独立等级**遍历（主职业 + 兼职）
  const classes = u.classes && u.classes.length ? u.classes : [{ cls: u.cls, level: u.level || 1 }];
  classes.forEach(c => {
    const cl = c.cls || '';
    const lv = c.level || 1;
    if (cl === 'fighter' || cl === '战士') { add('second-wind'); if (lv >= 2) add('action-surge'); }   // 回气 Lv1 / 动作如潮 Lv2
    if (cl === 'ranger' || cl === '游侠' || cl === 'rogue' || cl === '盗贼') { add('ranged-shoot'); add('precise-shot'); }
    if (cl === 'rogue' || cl === '盗贼') { if (lv >= 2) { add('cunning-dash'); add('cunning-disengage'); add('cunning-hide'); } }   // 狡诈动作 Lv2
    // 2026-09-21 游荡者扫荡：稳定瞄准（TCE L3）/ 幸运一击（L20）——挂在这里（职业特性段），
    //   ⚠ 别挂到下面 `if (u.unlimitedSpells)` 那个测试专用分支里（真实角色走不到，本轮踩过）
    if (cl === 'rogue' || cl === '盗贼') {
      if (lv >= 3) add('steady-aim');
      if (lv >= 20) add('stroke-of-luck');
    }
    // 武艺（2026-09-21 武僧扫荡）：L1 就有「附赠徒手打击」；L2 起再加「疾风连击」（花 1 点气打两记）
    // 2026-09-21「全做」：气的基础三用（坚强防御/疾步如风）+ 高阶主动特性全部进技能条；
    //   纯被动（无甲移动/拨挡飞弹/真气驻拳/反射闪避/百病不侵/金刚魂/超凡入圣）不进技能条，
    //   由 battle.js 按武僧等级盖章给规则层读取（见 toCombatant 的武僧被动段）。
    if (cl === 'monk' || cl === '武僧') {
      add('martial-arts');
      if (lv >= 2) { add('flurry-of-blows'); add('patient-defense'); add('step-of-the-wind'); }
      if (lv >= 4) add('quickened-healing');   // TCE 可选：加速愈合（L4）
      if (lv >= 5) { add('stunning-strike'); add('focused-aim'); }   // 震慑拳（L5）/ 凝神聚气（TCE L5）
      if (lv >= 7) add('stillness-of-mind');   // 心如止水（L7）
      if (lv >= 18) add('empty-body');         // 空灵体（L18）
    }
    // 荒野形态（2026-09-21 德鲁伊扫荡）：**官方是 L2 的本职特性**，所有结社都有
    //   （月亮结社只是把 CR 上限提高）——原实现只挂 `subId === 'moon'`，已订正为按职业等级。
    if (cl === 'druid' || cl === '德鲁依' || cl === '德鲁伊') { if (lv >= 2) add('wild-shape'); }
    if (cl === 'bard' || cl === '吟游诗人') add('bardic-inspiration');   // 诗人激励 Lv1（2026-09-21；次数池/骰面由 battle.js 开战时盖章）
    if (cl === 'paladin' || cl === '圣武士') { add('lay-hands'); if (lv >= 2) add('divine-smite'); }   // 圣疗 Lv1 / 至圣斩 Lv2
    /* 2026-09-21 牧师扫荡：引导神力（L2：驱散不死生物 + TCE 神力掌控）/ 神圣干预（L10）。
       ⚠ **必须挂在这里**（classes.forEach 的职业特性段）。
         我第一版挂到了下面 `if (u.unlimitedSpells)` 那个块里（因为旁边就有 `if (cl === 'cleric') add('heal-word')`）——
         那是"莉娜测试员"专用分支，**真实角色永远走不到**（游侠那轮踩过同一个坑，这是第二次）。 */
    if (cl === 'cleric' || cl === '牧师') {
      if (lv >= 2) { add('channel-divinity'); add('harness-divine-power'); }
      if (lv >= 10) add('divine-intervention');
    }
    if (cl === 'barbarian' || cl === '野蛮人') add('barbarian-rage');
    // 2026-09-21 野蛮人扫荡：鲁莽攻击（L2）
    if (cl === 'barbarian' || cl === '野蛮人') { if (lv >= 2) add('reckless-attack'); }
    /* 2026-09-21 P3 魔能祈唤：把**免记诵授予的法术**挂进技能条（`OD.invocationGrants` 是唯一真源——
       哪些祈唤给哪个法术、是"随意"还是"1 次/长休"、是否仍消耗法术位，全在 data 里，这里不再判 id）。
       ⚠ 必须挂在**这里**（classes.forEach 的职业特性段）。原型的技能库里没有该法术条目时 `add()` 自然跳过
         （叙事类法术，见各条 desc 末的"（简化：降级…）"）。 */
    if (cl === 'warlock' || cl === '邪术师') {
      (typeof OD.invocationGrants === 'function' ? OD.invocationGrants(u) : []).forEach(g => { if (g && g.id) add(g.id); });
    }
    /* 2026-09-21 游侠扫荡：TCE 熟练探险家的两条主动特性（各 = **熟练加值次 / 长休**，battle.js 盖章次数池）
       + L14 无踪步（附赠躲藏）。
       ⚠ 注意位置：必须挂在**这里**（classes.forEach 的职业特性段），
         **不能**挂到下面 `if (u.unlimitedSpells)` 那个块里——那是"莉娜测试员"专用分支
         （给测试角色挂整套职业法术），真实角色永远走不到（本轮就踩过这个坑）。 */
    if (cl === 'ranger' || cl === '游侠') {
      if (lv >= 10) { add('natures-veil'); add('tireless'); }
      if (lv >= 14) add('vanish');
    }
    // 子职业技能（2026-08-24）：按职业子职业（p.subclasses 映射；主职业兼容 p.subclass）
    const subId = (u.subclasses && u.subclasses[OD.clsId(cl)]) || (cl === u.cls ? u.subclass : null);
    if (subId === 'berserker') add('berserk-attack');
    if (subId === 'battle-master') add('superiority-die');
    // 2026-08-24 子职业全量：主动技能挂接（战争祭司/剑刃花式/暗影步/元素拳/孢子之躯/仇敌标记/神圣武器/战斗激励/动物伙伴/自然之怒/妖之步）
    if (subId === 'war') add('war-priest');
    if (subId === 'college-of-swords') add('blade-flourish');
    if (subId === 'shadow') add('shadow-step');
    if (subId === 'four-elements') {
      add('elemental-fist');
      /* 2026-09-22 P4 四象宗法门：已选法门对应的技能挂上（cast 类 = `disc-<法门id>` 克隆条目，
         独有类 = `mech.skill`）。⚠ 只认**武僧职业等级**够得着的法门——`elementsFor` 在升级时已过滤，
         这里按 `p.elements` 原样挂（旧档若含非法项也不静默丢弃，界面会照实显示）。 */
      OD.elementSkills(u).forEach(id2 => { if (OD.SKILLS[id2]) add(id2); });
    }
    /* 2026-09-22 P6 符文骑士：只挂**已学且已机械化**的符文激活技能（寒霜/山丘）。
       ⚠ 符文是被动 + 激活两半：被动（检定优势）走 `OD.runeAdvantage`（检定面板），不进技能条。 */
    if (subId === 'rune-knight') OD.runeSkills(u).forEach(id2 => { if (OD.SKILLS[id2]) add(id2); });
    if (subId === 'spores') add('spore-aura');
    if (subId === 'vengeance') add('vow-of-enmity');
    if (subId === 'devotion') add('sacred-weapon');
    if (subId === 'college-of-valor') add('combat-inspiration');
    if (subId === 'beast-master') add('animal-companion');
    if (subId === 'ancients') add('natural-wrath');
    if (subId === 'archfey') add('fey-step');
    if (subId === 'moon') add('wild-shape');
    if (subId === 'great-old-one') add('mind-warp');
    // 法术：有限习得（学过的才有战斗技能按钮；叙事法术无 SKILLS 条目自然不挂）
    if (u.unlimitedSpells) {
      // 职业全套（莉娜测试员保留：战斗技能 = 职业全部法术）
      if (cl === 'wizard' || cl === '法师') {
      add('firebolt'); add('magic-missile'); add('fireball'); add('ice-storm'); add('lightning-bolt');
      add('silence'); add('stinking-cloud');
      add('toll-dead'); add('ray-frost'); add('blade-ward'); add('fog-cloud'); add('ice-knife');
      add('ray-sickness'); add('false-life'); add('shield');
      add('acid-splash'); add('chill-touch'); add('poison-spray'); add('shocking-grasp');
      add('chromatic-orb'); add('expeditious-retreat'); add('grease'); add('longstrider'); add('witch-bolt');
      add('haste'); add('slow'); add('animate-dead'); add('conjure-elemental'); add('find-familiar');
      add('scorching-ray');
      add('sleep');   // 2026-08-23 0-1 环战斗化
    }
    if (cl === 'cleric' || cl === '牧师') { add('heal-word'); add('toll-dead'); add('bane'); add('inflict-wounds'); add('prayer-of-healing'); add('animate-dead'); add('command'); add('shield-of-faith');
      add('guiding-bolt'); add('sanctuary'); add('sacred-flame'); add('protection-from-evil-and-good'); }   // 2026-08-23 0-1 环战斗化
    if (cl === 'ranger' || cl === '游侠') { add('hunter-mark'); add('hail-of-thorns'); add('ensnaring-strike'); }   // 2026-08-23 0-1 环战斗化
    if (cl === 'sorcerer' || cl === '术士') { add('firebolt'); add('magic-missile'); add('burning-hands'); add('thunderwave'); add('witch-bolt'); add('chromatic-orb'); add('shield'); add('false-life'); add('expeditious-retreat'); add('haste');
      add('sleep'); }   // 2026-08-23 0-1 环战斗化
    if (cl === 'bard' || cl === '吟游诗人') { add('vicious-mockery'); add('heal-word'); add('cure-wounds'); add('thunderwave'); add('dissonant-whispers'); add('heroism'); add('find-familiar');
      add('sleep'); }   // 2026-08-23 0-1 环战斗化
    if (cl === 'warlock' || cl === '邪术师') { add('eldritch-blast'); add('hex'); add('witch-bolt'); add('expeditious-retreat');
      add('armor-of-agathys'); add('arms-of-hadar'); add('hellish-rebuke'); add('protection-from-evil-and-good');
      add('scorching-ray'); }   // 2026-08-25 用户：邪术师可学灼热射线（BG3 参考，官方 PHB 为术士/法师表）
    if (cl === 'druid' || cl === '德鲁依') { add('produce-flame'); add('thorn-whip'); add('cure-wounds'); add('heal-word'); add('faerie-fire'); add('thunderwave'); add('conjure-elemental');
      add('entangle'); add('sacred-flame'); }   // 2026-08-23 0-1 环战斗化
    if (cl === 'paladin' || cl === '圣武士') { add('divine-smite'); add('bless'); add('cure-wounds'); add('shield-of-faith'); add('command'); add('heroism');
      add('divine-favor'); add('searing-smite'); add('thunderous-smite'); add('wrathful-smite'); add('compelled-duel'); add('protection-from-evil-and-good'); }   // 2026-08-23 0-1 环战斗化
    }
    // 已习得法术遍历（2026-08-25 修：unlimitedSpells 硬编码列表只到 5 环——allspells 后 6 环
    // sunbeam/disintegrate/chain-lightning 未解锁；追加遍历法术书补挂，add 去重，普通角色不受影响）
    for (const k of ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6', 'level7', 'level8', 'level9']) {   // 2026-09-01 level8：焚云术（unlimitedSpells 测试法师）；2026-09-07 +7/9（玄奥秘法池）
      ((u.spells && u.spells[k]) || []).forEach(add);
    }
  });   // classes.forEach 结束（2026-08-24 兼职遍历）
  // 2026-09-07 刃之魔契：战斗中动作召唤契约武器（每次可选形制——选择在 battle.js pickPactBlade）
  if (u.pactBoon === 'blade' && !list.some(s => s.id === 'pact-blade-summon')) {
    list.push({ id: 'pact-blade-summon', name: '召唤契约武器', category: 'action', consume: 'action', target: 'self',
      desc: '动作（刃之魔契）：从空手创造契约武器并选择近战形制——视为熟练且算魔法武器；伤害骰即时替换默认攻击。' });
  }
  // 物品快捷（背包）
  if (u.inventory && u.inventory.includes('healing-potion')) add('pot-heal');
  return list;
};

/** 2026-10-06 用户：「确保学徒莉娜能够习得所有 MOD 法术，**勾选就自动习得**，方便测试」。
    莉娜（`apprentice-lina`）本来就是测试队员（`unlimitedSpells`）⇒ 让她**认识全部 MOD 法术**：
      ① 写进 **PRESETS 里那份定义**（新档 / 读档合并都从它取，见 `game.js load()` 的莉娜分支）
      ② 写进**当前会话队伍**里那位（面板里刚勾/刚建的法术，不用重开档）
    判据：`OD.modData.mods('spell')` 里 enabled 的条目；按**引擎环级**落进 cantrips / levelN 档
    （`buildSkills` 正是遍历这些档 ⇒ 加进去就出现在技能条上）。
    ⚠ **只加不减**官方法术；MOD 法术被删/停用时把**它自己**从书里摘掉（不留悬空 id ⇒ 技能条不会出现空按钮）。
    返回本次净变化条数（幂等：重复调用为 0）。 */
OD.linaSyncModSpells = function () {
  const MD = OD.modData;
  if (!MD || !MD.mods) return 0;
  const pref = (MD.PREFIX && MD.PREFIX.spell) || 'mod-spell-';
  const want = {};
  (MD.mods('spell') || []).forEach(r => {
    if (!r || !r.id || r.enabled === false) return;
    const sk = (OD.SKILLS || {})[r.id] || null;
    const lv = Math.max(0, Math.min(9, +((sk && sk.level) != null ? sk.level : (r.level != null ? r.level : 1)) || 0));
    want[r.id] = lv === 0 ? 'cantrips' : ('level' + lv);
  });
  const KEYS = ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6', 'level7', 'level8', 'level9'];
  const sync = p => {
    if (!p || p.id !== 'apprentice-lina') return 0;
    if (!p.spells) p.spells = {};
    KEYS.forEach(k => { if (!Array.isArray(p.spells[k])) p.spells[k] = []; });
    let n = 0;
    /* 先摘：书里那些**看起来是 MOD 法术、但现在已不在 MOD 表里**的 id（删条目/停用/删集合都会走到） */
    KEYS.forEach(k => {
      p.spells[k] = p.spells[k].filter(id => {
        if (String(id).indexOf(pref) !== 0) return true;      // 官方法术 / 别人的 id：一律不动
        if (want[id]) return true;
        n--;                                                   // 计入「净变化」，便于日志说清
        return false;
      });
    });
    /* 再加：书里没有的就补进对应环位档 */
    Object.keys(want).forEach(id => {
      const k = want[id];
      if (p.spells[k].indexOf(id) >= 0) return;
      p.spells[k].push(id);
      n++;
    });
    return n;
  };
  let total = sync((OD.PRESETS || []).find(x => x && x.id === 'apprentice-lina'));
  try { const s = OD.session && OD.session.get && OD.session.get(); ((s && s.party) || []).forEach(p => { total += sync(p); }); } catch (e) {}
  return total;
};

/** 武器槽（状态卡显示：主手/副手/远程；melee/ranged 技能用单位自身伤害骰）
    u.equipment = { main/off/ranged: 物品 id }（LLMDM 冒险界面装备槽操作写入）；
    有装备 → 按装备生成；无装备 → 职业默认 */
OD.buildWeapons = function (u) {
  const w = { main: null, off: null, ranged: null };
  const eq = u.equipment || {};
  const it = id => OD.findItem(id);
  // 装备槽武器（2026-08-26 武器骰生效）：完整字段 + equipped 标记——combat-core 只认装备武器
  // （职业默认武器不覆盖单位自身 damageDice，避免武僧徒手/法师匕首被默认武器降骰）；
  // 魔法武器 +N 加值：物品显式 bonus 字段优先，否则从名字解析（"+1 月镰"→1，ITEMS_EXTRA 生成数据无 bonus 字段）；
  // 仅真武器（有 dice）解析 +N——法器（战法师魔杖/奥法秘典无骰）法术加值走 spellFx，不沾武器攻击/伤害
  const slot = id => {
    const x = it(id);
    if (!x) return null;
    const bm = /^\+(\d+)\s/.exec(x.name || '');
    const fx = OD.magicFxOf(id);
    return { id, name: x.name, dice: x.dice || null, bonus: x.bonus || (bm && x.dice ? +bm[1] : 0),
      dmgType: x.dmgType || null, props: (x.props || []).slice(), wfx: (fx && fx.wfx) || null, equipped: true };
  };
  if (eq.main) w.main = slot(eq.main);
  if (eq.off) w.off = slot(eq.off);
  if (eq.ranged) w.ranged = slot(eq.ranged);
  /* 2026-09-07 刃之魔契：契约武器优先于职业默认武器（伤害骰即时生效；魔法武器豁免抗性等 desc 标注简化）。
     ⚠ 2026-10-20 用户第 18 条（真机：召唤契约武器「长剑」后，调查面板仍显示主手匕首 1d4 / 伤害 1d4+2）——
     原实现把这行放在 `if (w.main || ...) return w;` **之后** ⇒ 角色本来就装备着匕首时，
     契约武器整段被跳过（`pactBlade` 只是写了个字段，攻击实际仍用匕首）。契约武器是"召到手里"的，
     必须**覆盖主手**（匕首留在副手/背包，由玩家自己决定换不换）。 */
  if (u.pactBlade) {
    w.main = { name: u.pactBlade.name, dice: u.pactBlade.dice, pact: true, id: u.pactBlade.id,
      ability: u.pactBlade.ability, equipped: true, bonus: 0, props: [] };
  }
  if (w.main || w.off || w.ranged) return w;   // 有装备：优先
  const cls = u.cls || '';
  if (cls === 'fighter' || cls === '战士') { w.main = { name: '长剑', dice: '1d8' }; w.off = { name: '匕首', dice: '1d4', id: 'dagger' }; w.ranged = { name: '标枪', dice: '1d6' }; }
  else if (cls === 'ranger' || cls === '游侠' || cls === 'rogue' || cls === '盗贼') { w.main = { name: '短剑', dice: '1d6' }; w.off = { name: '匕首', dice: '1d4', id: 'dagger' }; w.ranged = { name: '短弓', dice: '1d6' }; }
  else if (cls === 'wizard' || cls === '法师') { w.main = { name: '匕首', dice: '1d4' }; w.ranged = null; w.off = null; }
  else if (cls === 'cleric' || cls === '牧师') { w.main = { name: '钉头锤', dice: '1d8' }; w.off = { name: '盾', dice: null }; }
  // 2026-08-22 职业扩充
  else if (cls === 'paladin' || cls === '圣武士') { w.main = { name: '长剑', dice: '1d8' }; w.off = { name: '盾', dice: null }; }
  else if (cls === 'druid' || cls === '德鲁依') { w.main = { name: '长棍', dice: '1d6' }; }
  else if (cls === 'barbarian' || cls === '野蛮人') { w.main = { name: '巨斧', dice: '1d12' }; }
  else if (cls === 'monk' || cls === '武僧') { w.main = { name: '徒手', dice: '1d4' }; }
  else if (cls === 'bard' || cls === '吟游诗人' || cls === 'sorcerer' || cls === '术士' ||
           cls === 'warlock' || cls === '邪术师') { w.main = { name: '匕首', dice: '1d4' }; }
  else { w.main = { name: '武器', dice: '1d6' }; }
  return w;
};

/* ---------------- 物品库（PHB 物品表入库 2026-08-21） ----------------
   category：gear 冒险用品 / weapon 武器 / armor 护甲 / shield 盾牌 / loot 战利品 /
   head 头盔 / arms 护腕 / feet 靴子 / hands 手套 / neck 项链 / ring 戒指 / cloak 斗篷（2026-08-23 新槽；acBonus 加值由 OD.calcAc 累加）
   武器：kind（simple-melee / simple-ranged / martial）、dice、dmgType、props[]（轻型/灵巧/双手/重型/投掷(20/60)/多用(1d8)/弹药(80/320)/装填）
   护甲：acBase、dexCap（null=全加敏捷修正，数字=上限，重甲不加用 0）、strReq、stealthDis、armorKind（light/medium/heavy）
   use：可直接结算的机械效果（消耗品，使用后移除）；无 use 的物品 = 叙事道具（效果由 DM 判定，不移除） */
OD.ITEMS = [];

/* ---------------- 随机表（tables/encounters + loot，d12 降级兜底） ---------------- */
OD.ENCOUNTER_TABLE = {
  'forest': {
    'easy':   ['goblin', 'giant-rat', 'giant-rat', 'goblin', 'wolf', 'wolf', 'goblin', 'giant-rat', 'goblin-archer', 'wolf', 'giant-rat', 'goblin'],
    'medium': ['goblin', 'wolf', 'wolf', 'goblin-archer', 'goblin', 'orc', 'goblin-archer', 'wolf', 'skeleton', 'goblin', 'orc', 'wolf'],
    'hard':   ['orc', 'orc', 'skeleton', 'wolf', 'orc', 'goblin', 'skeleton', 'orc', 'wolf', 'skeleton', 'orc', 'goblin-archer']
  },
  'road': {
    'easy':   ['goblin', 'goblin', 'giant-rat', 'giant-rat', 'goblin', 'goblin-archer', 'wolf', 'giant-rat', 'goblin', 'wolf', 'goblin', 'goblin-archer'],
    'medium': ['goblin', 'goblin-archer', 'wolf', 'orc', 'goblin', 'wolf', 'skeleton', 'goblin-archer', 'goblin', 'orc', 'wolf', 'goblin'],
    'hard':   ['orc', 'skeleton', 'orc', 'wolf', 'goblin-archer', 'orc', 'skeleton', 'orc', 'wolf', 'goblin', 'orc', 'skeleton']
  }
};
OD.LOOT_TABLE = {
  '1/8':  ['amber', 'amber', 'amber', 'healing-potion', 'amber', 'amber', 'healing-potion', 'amber', 'amber', 'amber', 'healing-potion', 'amber'],
  '1/4':  ['amber', 'healing-potion', 'amber', 'shortbow', 'amber', 'amber', 'healing-potion', 'silver-necklace-with-a-gemstone-pendant', 'amber', 'healing-potion', 'amber', 'amber'],
  '1/2':  ['silver-necklace-with-a-gemstone-pendant', 'healing-potion', 'longsword', 'leather-armor', 'healing-potion', 'silver-necklace-with-a-gemstone-pendant', 'amber', 'longsword', 'healing-potion', 'leather-armor', 'dagger-of-venom', 'healing-potion']
};
/* 默认怪物标签按遭遇环境 */
OD.ENV_LABEL = { forest: '森林', road: '林间小道' };

/* ---------------- 内置角色库（characters/ 演示数据） ---------------- */
OD.LIBRARY = [
  { id: 'iron-arm', name: '铁臂', cls: '战士', race: '山矮人', hp: 12, maxHp: 12, ac: 16,
    attackBonus: 5, damageDice: '1d8', damageBonus: 3, avatar: '⚒️',
    skills: ['运动', '威吓'], attributes: { str: 17, dex: 10, con: 16, int: 10, wis: 12, cha: 8 }, note: '1d8+3' },
  { id: 'shadow', name: '暗影', cls: '盗贼', race: '人类', hp: 9, maxHp: 9, ac: 14,
    attackBonus: 4, damageDice: '1d4', damageBonus: 3, avatar: '🗡️',
    skills: ['隐匿', '巧手'], attributes: { str: 10, dex: 16, con: 14, int: 13, wis: 8, cha: 12 }, note: '1d4+3' },
  { id: 'holy-heart', name: '圣心', cls: '牧师', race: '丘陵矮人', hp: 10, maxHp: 10, ac: 15,
    attackBonus: 4, damageDice: '1d6', damageBonus: 2, avatar: '⛨',
    skills: ['洞悉', '宗教'], attributes: { str: 13, dex: 8, con: 16, int: 10, wis: 16, cha: 13 },
    spells: { cantrips: ['sacred-flame', 'guidance', 'toll-dead'], level1: ['cure-wounds', 'bless'] }, note: '1d6+2' },
  { id: 'ash', name: '烬', cls: '法师', race: '人类', hp: 8, maxHp: 8, ac: 13,
    attackBonus: 4, damageDice: '1d4', damageBonus: 2, avatar: '🔮',
    skills: ['奥术', '调查'], attributes: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 },
    spells: { cantrips: ['firebolt', 'mage-hand', 'ray-frost'], level1: ['magic-missile', 'shield', 'detect-magic', 'ray-sickness'] }, note: '1d4+2' }
];

/* ---------------- 状态定义表（5e 不全书 PHB'24 15 状态入库，2026-08-22） ----------------
   tags 机制约定（combat-core 按 tag 判定攻击修正/失能/移动限制；视图层查此表显示图标与描述）：
   atk-dis 自己攻击劣势 / atk-adv 自己攻击优势 / tgt-adv 被攻击优势 / tgt-dis 被攻击劣势
   inactive 失能（禁动作/附赠/反应）/ no-move 速度 0（无法移动）/ dot 持续伤害 / silenced 禁施法
   d20-pen d20 检定减值（力竭：-2×level）/ speed-pen 速度减值（力竭：-5×level 尺）
   简化标注：优劣势不叠加（多个同向源=一次，异向抵消）；倒地被攻优势按近战近似；魅惑/耳聋无战斗机制 */
OD.CONDITIONS = {
  poisoned:      { name: '中毒', icon: '💧', tags: ['atk-dis'], desc: '攻击检定与属性检定具有劣势。' },
  prone:         { name: '倒地', icon: '🧊', tags: ['atk-dis', 'tgt-adv'], desc: '移动受限（需半速起立）；攻击劣势；近战攻击你者优势（原型按近战近似）。' },
  exhausted:     { name: '力竭', icon: '😮‍💨', tags: ['d20-pen', 'speed-pen'], level: true, desc: '可叠加至 6 级（6 级死亡）。d20 检定 -2×等级，速度 -5×等级尺。长休降 1 级。' },
  grappled:      { name: '受擒', icon: '🪢', tags: ['no-move'], desc: '速度归零且无法增加；除擒抱者外攻击劣势。' },
  incapacitated: { name: '失能', icon: '💫', tags: ['inactive'], desc: '无法执行任何动作、附赠动作与反应；无法专注。' },
  frightened:    { name: '恐慌', icon: '😱', tags: ['atk-dis'], desc: '恐惧源在视线内时属性检定与攻击劣势；无法靠近恐惧源。' },
  unconscious:   { name: '昏迷', icon: '😵', tags: ['inactive', 'no-move', 'tgt-adv', 'atk-dis'], desc: '失能+倒地；速度 0；被攻击优势；5 尺内攻击自动重击（简化）。' },
  restrained:    { name: '束缚', icon: '⛓️', tags: ['atk-dis', 'tgt-adv', 'no-move'], desc: '速度 0；被攻击优势、攻击劣势；敏捷豁免劣势。' },
  blinded:       { name: '目盲', icon: '🕶️', tags: ['atk-dis', 'tgt-adv'], desc: '无法视物；攻击劣势、被攻击优势。' },
  petrified:     { name: '石化', icon: '🗿', tags: ['inactive', 'no-move', 'tgt-adv'], desc: '失能；速度 0；被攻击优势；伤害全抗、中毒免疫（简化）。' },
  deafened:      { name: '耳聋', icon: '🔇', tags: [], desc: '无法听声，自动失败于依赖听觉的属性检定。（无战斗机制）' },
  invisible:     { name: '隐形', icon: '👻', tags: ['atk-adv', 'tgt-dis'], desc: '攻击优势；被攻击劣势（除非能看见你）。' },
  stunned:       { name: '震慑', icon: '⚡', tags: ['inactive', 'tgt-adv'], desc: '失能；被攻击优势；力量/敏捷豁免自动失败（简化）。' },
  charmed:       { name: '魅惑', icon: '💘', tags: [], desc: '无法攻击魅惑源或以其为对象；社交检定优势。（原型无魅惑源概念，无战斗机制）' },
  paralyzed:     { name: '麻痹', icon: '🧍', tags: ['inactive', 'no-move', 'tgt-adv'], desc: '失能；速度 0；被攻击优势；5 尺内攻击自动重击（简化）。' }
};

/* ---------------- 状态**自然语句**唯一真源（2026-10-01 用户真机反馈） ----------------
   用户原话：「过回合的时候，显示的是：警卫 失能（睡眠/麻痹等），本回合跳过。应该显示临时被放逐出这个位面」
   ⇒ 原来**所有**被挡住的原因都被写成同一句「失能（睡眠/麻痹等）」——状态文本与真实状态不符。
   这里给出每个状态自己的说法；OD.blockedReason(unit, tag) 是**唯一入口**
   （combat-core 的过回合日志 / 无法行动提示、battle.js 的无法移动提示 都走它）。
   取值规则：**具体状态优先于通用 inactive**（被放逐者同时带 banished+inactive，要说"放逐"不说"失能"）；
   表里没有的 id ⇒ 回退成「效果自己的名字（无法行动）」，绝不硬套别的状态。 */
OD.EFFECT_WHY = {
  banished: '被临时放逐出了这个位面',
  sleeping: '陷入了睡眠',
  paralyzed: '被麻痹定住',
  petrified: '已经石化',
  stunned: '被震慑住',
  unconscious: '昏迷不醒',
  laughing: '狂笑不止',
  hypnotized: '被催眠图纹迷惑',
  dancing: '不由自主地起舞',
  sphere: '被困在弹力法球里',
  confused: '陷入困惑',
  commanded: '被命令束缚',
  dominated: '被支配',
  nauseated: '反胃作呕',
  grappled: '被擒抱',
  restrained: '被束缚',
  incapacitated: '失能'
};
OD.MOVE_WHY = {
  grappled: '被擒抱',
  restrained: '被束缚',
  paralyzed: '被麻痹定住',
  petrified: '已经石化',
  unconscious: '昏迷不醒',
  sphere: '被困在弹力法球里',
  dominated: '被支配'
};
/** 单位被某个 tag 挡住的原因（自然语句）。tag='inactive'（默认，不能行动）/ 'no-move'（不能移动）。
    找不到任何带该 tag 的效果 ⇒ 空串（调用方自己决定兜底文案）。 */
OD.blockedReason = function (unit, tag) {
  tag = tag || 'inactive';
  const why = tag === 'no-move' ? OD.MOVE_WHY : OD.EFFECT_WHY;
  const list = (((unit || {}).effects) || []).filter(e => e && (e.tags || []).indexOf(tag) >= 0);
  if (!list.length) return '';
  const pick = list.find(e => why[e.id]) || list.find(e => e.id !== 'inactive' && e.id !== 'incapacitated') || list[0];
  return why[pick.id] || ((pick.name || '失能') + (tag === 'no-move' ? '（无法移动）' : '（无法行动）'));
};

/* ---------------- 工具函数 ----------------
   注意：findScript/findWorldbook 走 store 合并层（内置 + 用户自建 worlds/），
   store.js 后加载，运行时解析 OK
   2026-09-24 用户拍板「剧本并入世界书」后，这两个查找都**认书**：
     · `findScript(x)`：老剧本没有 → 拿书（`findBook`）用 `scriptOfBook` 拼出老形状 ⇒
       game.js/各面板里 20 多处 `OD.findScript(s.script)` **一行都不用改**（兼容层的全部意义）；
     · `findWorldbook(x)`：真世界书里没有 → 也认"由老剧本派生的书"（`getAllBooks`），
       否则 `scriptEntries(script, wb)` 拿不到词条（派生书的词条就在书上）。
   ⚠ 只有**真的**要"老剧本专属字段"（如 `script.modes`）时才需要区分这两者。 */
OD.findScript = function (name) {
  if (OD.store && OD.store.findScript) {
    const s = OD.store.findScript(name);
    if (s) return s;
    if (OD.store.findBook) {
      const b = OD.store.findBook(name);
      if (b) return OD.scriptOfBook(b);
    }
    return null;
  }
  return OD.SCRIPTS.find(s => s.name === name || s.id === name) || null;
};
OD.findWorldbook = function (name) {
  if (!name || name === '无') return null;
  if (OD.store && OD.store.findWorldbook) {
    const w = OD.store.findWorldbook(name);
    if (w) return w;
    if (OD.store.getAllBooks) return OD.store.getAllBooks().find(b => b.name === name || b.id === name) || null;
    return null;
  }
  return OD.WORLDBOOKS.find(w => w.name === name || w.id === name) || null;
};
/** 旧名兼容：2026-08-22 哥布林→地精 改名后，旧存档/旧数据里的"哥布林"仍可解析。
    2026-10-12（片 A）：内置「半食人魔」改吃图鉴版后 id 从 `ogre-half` 变成 `half-ogre`——
    旧存档/剧本里按 id 写的引用仍要能解析（`findMonster` 只比 id 与 name，别名表就是这一层）。 */
const MONSTER_ALIAS = {
  '哥布林': '地精', '哥布林弓箭手': '地精弓箭手', 'ogre-half': 'half-ogre',
  /* 2026-10-18：深水城模组用词与本地图鉴译名不一致（模组名 → 本地名）——
     这几条是**精确别名**，防止 resolveMonsterRef 的双向包含把「凝视者眼魔」配成 CR13 的「眼魔」那种错配。 */
  '匪徒': '强盗', '间谍': '密探', '穴蜥人': '战蜥人', '呓语之口': '惧噬体', '泥怪': '灰泥怪',
  /* 模组里的泛称（「巨人」在某场遭遇里指独眼巨人；与 resolveMonsterRef 的既有松匹配同口径） */
  '巨人': '独眼巨人'
};
/* 供检索层扫源文本用（content-search.js 的 mentionedMonsters）——别名也是"点名的怪"。 */
OD.MONSTER_ALIAS = MONSTER_ALIAS;
OD.findMonster = function (idOrName) {
  const n = MONSTER_ALIAS[idOrName] || idOrName;
  const hit = OD.MONSTERS.find(m => m.id === n || m.name === n);
  /* 2026-10-10 片 6（大池子）：命中"**只有索引、正文还没到**"的怪 ⇒ 记一笔 + 一次性 console 告警
     （OD.bestiaryNote 只在 PENDING 里确实有这个 id 时才动作）。默认策略是急切加载 ⇒ 正常路径永不命中；
     一旦命中，就说明切到了按需模式而某个入口忘了 await OD.bestiaryReady()——**必须看得见，不能静默**。 */
  if (hit && OD.bestiaryNote) OD.bestiaryNote(hit);
  return hit;
};
/** 2026-10-10（能力层计划片 1）：**移动方式**唯一判据 —— 这只生物有没有 飞/游/爬/掘 的本事。
    读序：① `u.modes`（战斗单位上由 `battle.js toCombatant` 盖的章）② 原始记录顶层（怪物库/荒野形态数据）。
    ⚠ **别和战斗态「飞行中」混**：那个是效果 tag `fly`（`core.hasTag(u,'fly')` —— 移动力×2、免疫冰面滑倒、
      免疫困难地形与荆棘），语义是「此刻在飞」；这里问的是「有没有这个移动方式」，两者的字段必须分开
      （片 1 踩点记录：单位上的 `fly` 已被"飞行状态"占用，所以速度一律进 `modes`，绝不写 `c.fly`）。 */
OD.hasMode = function (u, mode) {
  if (!u || !mode) return false;
  const v = (u.modes && u.modes[mode] != null) ? u.modes[mode] : u[mode];
  if (v === true) return true;
  const n = Number(v);
  return isFinite(n) ? n > 0 : !!v;
};
OD.findItem = function (id) {
  if (id && typeof id === 'object') id = id.id;   // 兼容旧存档 {id} 对象
  OD.magicFxOf(id);   // 物品魔法效果 patch（虔信护符 gear→neck 等，findItem 时应用——items-official 合并发生在 data.js 之后，手改区无法先行覆盖）
  return OD.ITEMS.find(i => i.id === id);
};
/* 名称 → 物品（2026-09-24 新增：LLM 只给中文名，世界书草稿接缝要按名解析）。
   为什么单开一个函数而不放宽 findItem：findItem 是**全库热路径**且语义就是"按 id 查"，
   把它改成 id-or-name 会让任何"查不到的 id"都可能撞上同名的其它物品名（静默错配），
   所以保持 findItem 只认 id，按名解析单独走这里。
   ⚠ 物品重名 15 组（如 治疗药水 = healing-potion / potion-of-healing），取 **OD.ITEMS 里靠前者**
   ——顺序确定、可复现；调用方（LLM 草稿）只需要"一个真实存在的 id"。 */
OD.findItemByName = function (idOrName) {
  if (idOrName == null) return null;
  if (typeof idOrName === 'object') return OD.findItem(idOrName);   // 兼容 {id} 对象
  const k = String(idOrName).trim();
  if (!k) return null;
  const byId = OD.ITEMS.find(i => i.id === k);
  if (byId) return OD.findItem(byId.id);
  const byName = OD.ITEMS.find(i => i.name === k);
  return byName ? OD.findItem(byName.id) : null;   // 走 findItem 返回同一对象并应用魔法效果 patch
};

/* ---------------- 松引用解析：LLM 给的"怪物/物品指称" → 库里的真条目（2026-09-26 `gr129`） ----------------
   用户真机：「**它不选**」——LLM 生成之后**怪物池和物品池都是 0**。
   根因：`findMonster/findItemByName` 只认**精确 id 或精确名**，而模型给的是
   「强盗×3」「地精（Goblin）」「治疗药水（2d4+2）」「bandit」这类变体 ⇒ 全被判成"库里没有"丢进 dropped。
   ⇒ 这里放宽到**确定性**的几档（顺序固定、零随机）：精确 → 别名 → 去括号/去数量后精确 →
   归一化后的**双向包含**（两边都 ≥2 字，取名字最长的那个，避免"鼠"命中"巨鼠/鼠群"一堆）。
   返回库里的真条目（`null` = 真的不在库里，调用方照旧如实记 dropped）。 */
OD._refClean = function (ref) {
  return String(ref == null ? '' : ref).trim()
    .replace(/[（(][^）)]*[）)]/g, '')        // 去括号（"地精（Goblin）"）
    .replace(/[×xX*]\s*\d+/g, '')            // 去数量（"强盗×3" / "bandit x3"）
    .replace(/\s*\d+\s*(只|个|条|件|瓶|张|枚)?$/g, '')   // 去尾数（"强盗 3 只"）
    .replace(/[\s·、,，.。/]+/g, '');         // 去空白与顿号
};
OD.resolveMonsterRef = function (ref) {
  if (ref == null) return null;
  const raw = String(ref).trim();
  if (!raw) return null;
  const clean = OD._refClean(raw);
  const exact = OD.findMonster(raw) || (clean && OD.findMonster(clean));
  if (exact) return exact;
  let best = null;
  (OD.MONSTERS || []).forEach(m => {
    if (!m) return;
    /* ⚠ 两边用**同一个归一化**（库里的名字也带 `·`/空格，比如"卷轴·疗伤术"）*/
    const nm = OD._refClean(m.name);
    const id = String(m.id || '');
    const hit = (nm.length >= 2 && clean.length >= 2 && (clean.indexOf(nm) >= 0 || nm.indexOf(clean) >= 0)) ||
      (id.length >= 4 && clean.toLowerCase().indexOf(id) >= 0);
    if (hit && (!best || nm.length > OD._refClean(best.name).length)) best = m;
  });
  return best || null;
};
OD.resolveItemRef = function (ref) {
  if (ref == null) return null;
  const raw = String(ref).trim();
  if (!raw) return null;
  const clean = OD._refClean(raw);
  const exact = OD.findItemByName(raw) || (clean && OD.findItemByName(clean));
  if (exact) return exact;
  let best = null;
  (OD.ITEMS || []).forEach(i => {
    if (!i) return;
    const nm = OD._refClean(i.name);
    const id = String(i.id || '');
    const hit = (nm.length >= 2 && clean.length >= 2 && (clean.indexOf(nm) >= 0 || nm.indexOf(clean) >= 0)) ||
      (id.length >= 4 && clean.toLowerCase().indexOf(id) >= 0);
    if (hit && (!best || nm.length > OD._refClean(best.name).length)) best = i;
  });
  return best || null;
};

/* ---------------- 魔法物品机械效果（2026-08-26 手改区，items-official.js 重跑不丢） ----------------
   结构：{ [物品id]: { patch: {字段覆盖}, attr: {属性覆盖}, wfx: {dice, type} } }
   - patch：修正生成数据字段（虔信护符 category gear→neck 才能装备；幂等，findItem 时应用）
   - attr：属性覆盖（食人魔力量手套 str→19，低于原值不生效——官方规则），读取走 effStr
   - wfx：武器命中额外伤害骰（焰舌 2d6 火焰），buildWeapons 挂到装备武器对象，结算读取 */
OD.MAGIC_FX = {
  'flame-tongue-shortsword-of-greed': { wfx: { dice: '2d6', type: '火焰' } },   // 焰舌短剑：命中额外 2d6 火焰（官方 2d6；暴击不翻倍——原型简化）
  'gauntlets-of-ogre-power': { attr: { str: 19 } },                            // 食人魔力量手套：力量 19
  '1-amulet-of-the-devout': { patch: { category: 'neck' } },                   // +1 虔信护符（生成数据 gear 无法装备）
  '2-amulet-of-the-devout': { patch: { category: 'neck' } },
  '3-amulet-of-the-devout': { patch: { category: 'neck' } },
};
/* 2026-09-01 偷窃盗窃难度系数（TDC）：散装小物件（金币/宝石/弹丸）0.08，规整物品（药水/卷轴/武器等）1.0。
   偷窃 DC 增量 = ⌈数量 × TDC⌉（4 瓶药水 = +4、50 金币 = +4——体积/抓取难度折算） */
OD.THEFT_COEF = {
  'gold': 0.08, 'gem': 0.08,
  'arrow': 0.08, 'crossbow-bolt': 0.08, 'sling-bullet': 0.08,
  'caltrops': 0.2, 'ball-bearings': 0.2, 'holy-water': 1.0,
};
/** 物品盗窃难度系数：patch 表优先；无 → 分类默认（currency/散装类 0.08，其余 1.0） */
OD.theftCoef = function (id) {
  if (OD.THEFT_COEF[id] != null) return OD.THEFT_COEF[id];
  const it = OD.findItem(id);
  if (it && (it.category === 'currency' || /^(金币|宝石|弹丸|箭|弩矢)/.test(it.name || ''))) return 0.08;
  return 1.0;
};

/** 取物品魔法效果（顺带应用 patch，幂等）；无效果返回 null */
OD.magicFxOf = function (id) {
  const fx = OD.MAGIC_FX[id];
  if (fx && fx.patch) {
    const it = OD.ITEMS.find(i => i.id === id);
    if (it) Object.assign(it, fx.patch);
  }
  return fx || null;
};
/** 法器法术加值（2026-08-26）：装备槽（武器槽+穿戴槽，护甲除外）内 +N 物品，desc 含「法术攻击」→ 法术攻击 +N、
    含「豁免DC」→ 法术豁免 DC +N（虔信护符/奥法秘典/战法师魔杖/月镰等——生成数据无效果字段，官方文本即规则）
    返回 { atk, dc }；月镰这类"武器+法器"双加值：武器部分由 buildWeapons +N 解析，法术部分走这里 */
OD.spellFx = function (u) {
  let atk = 0, dc = 0;
  const eq = u.equipment || {};
  for (const key of Object.keys(eq)) {
    if (key === 'armor') continue;   // 护甲不算持握
    const it = OD.findItem(eq[key]);
    if (!it) continue;
    /* 2026-09-30【手册与数据库】：MOD 法器可以**显式给数值**（不必学官方那套「+N 写在名字里 +
       desc 里含『法术攻击/豁免DC』」的约定）—— 两个字段直接相加，老路径（下面那几行）原样保留。 */
    if (it.spellAtk) atk += it.spellAtk;
    if (it.spellDc) dc += it.spellDc;
    const m = /^\+(\d+)\s/.exec(it.name || '');
    if (!m) continue;
    const d = it.desc || '';
    if (d.indexOf('法术攻击') !== -1) atk += +m[1];
    if (d.indexOf('豁免DC') !== -1) dc += +m[1];
  }
  return { atk, dc };
};
/** 属性覆盖（食人魔力量手套 str→19）：读取力量统一走此函数（原值更高时手套无效） */
OD.effStr = function (u) {
  const eq = u.equipment || {};
  const fx = eq.hands ? OD.magicFxOf(eq.hands) : null;
  if (fx && fx.attr && fx.attr.str != null) return Math.max(u.str || 10, fx.attr.str);
  return u.str || 10;
};
/** 物品效果标签（UI 显示用）：wfx/attr/法器加值 → 短文本；无效果返回 ''（game.js 装备弹层/battle.js 调查共用） */
OD.itemFxText = function (it) {
  if (!it) return '';
  const fx = OD.magicFxOf(it.id);
  const parts = [];
  if (fx && fx.wfx) parts.push('命中额外 ' + fx.wfx.dice + ' ' + (fx.wfx.type || '') + '伤害');
  if (fx && fx.attr) parts.push(Object.keys(fx.attr).map(k => ({ str: '力量' }[k] || k) + ' ' + fx.attr[k]).join('/'));
  const sf = OD.spellFx({ equipment: { x: it.id } });
  if (sf.atk || sf.dc) parts.push('法术攻击+' + sf.atk + ' 豁免DC+' + sf.dc);
  return parts.join('；');
};
OD.findLibrary = function (id) {
  return OD.LIBRARY.find(c => c.id === id) || null;
};

/* 快捷列表（二次请求协议：名称|CR|标签 一行一条） */
OD.monsterQuickList = function (pool) {
  const list = pool && pool.length ? OD.MONSTERS.filter(m => pool.includes(m.id) || pool.includes(m.name)) : OD.MONSTERS;
  return list.map(m => m.name + '|CR' + m.cr + '|' + m.tags.join('/'));
};

/* ---------------- 官方模组拆条示例（首次启动 seed 进用户自建 worlds/） ----------------
   演示：官方模组（Dragon Heist 第 1 章）→ 08 v2 词条
   拆法：按节拆词条（数组顺序 = 注入顺序）+ 关键 NPC/神器抽成 trigger 词条 */
OD.DEMO_SCRIPTS = [];

/* 配套深水城剧本的世界书（Dragon Heist 第 1 章世界观）
   拆法：城市/两大帮派 = 常驻骨架；地点/NPC/组织 = 触发词条（关键词查表），
   码头区 forceWith 连带其下地点，瑞纳尔 ↔ 达格尔特 父子线索闭环 */
OD.DEMO_WORLDBOOKS = [];

/* ---------------- 经验值与升级表（2026-08-29 用户提供 DND 标准表，勿改） ----------------
   XP_TABLE：升级所需**累计经验值**（队伍共享池，达到表值全员可升级）
   PROF_BY_LEVEL：熟练加值（按等级查——战斗攻击加值/DC 依据）
   CR_XP：怪物挑战等级 → 经验值（DND 官方 DMG/SRD 标准表；5eTools CSV 无 XP 列，由 CR 官方映射） */
OD.XP_TABLE = {
  1: 0, 2: 300, 3: 900, 4: 2700, 5: 6500, 6: 14000, 7: 23000, 8: 34000, 9: 48000, 10: 64000,
  11: 85000, 12: 100000, 13: 120000, 14: 140000, 15: 165000, 16: 195000, 17: 225000, 18: 265000, 19: 305000, 20: 355000
};
OD.PROF_BY_LEVEL = {
  1: 2, 2: 2, 3: 2, 4: 2, 5: 3, 6: 3, 7: 3, 8: 3, 9: 4, 10: 4,
  11: 4, 12: 4, 13: 5, 14: 5, 15: 5, 16: 5, 17: 6, 18: 6, 19: 6, 20: 6
};
OD.CR_XP = {
  '0': 10, '1/8': 25, '1/4': 50, '1/2': 100, '1': 200, '2': 450, '3': 700, '4': 1100, '5': 1800,
  '6': 2300, '7': 2900, '8': 3900, '9': 5000, '10': 5900, '11': 7200, '12': 8400, '13': 10000,
  '14': 11500, '15': 13000, '16': 15000, '17': 18000, '18': 20000, '19': 22000, '20': 25000,
  '21': 33000, '22': 41000, '23': 50000, '24': 62000, '25': 75000, '26': 90000, '27': 105000,
  '28': 120000, '29': 135000, '30': 155000
};
/** 怪物 XP：按 CR 查官方表（cr 字符串 '1/2' 或数值 0.5 均兼容；未知 CR 返回 null） */
OD.monsterXp = function (cr) {
  if (cr == null) return null;
  const k = String(cr);
  if (OD.CR_XP[k] != null) return OD.CR_XP[k];
  const n = parseFloat(k);
  if (n === 0.125) return OD.CR_XP['1/8'];
  if (n === 0.25) return OD.CR_XP['1/4'];
  if (n === 0.5) return OD.CR_XP['1/2'];
  return OD.CR_XP[k] != null ? OD.CR_XP[k] : null;
};
/** 当前等级（队伍共享池 xp → 最高可达等级；0 xp = 1 级） */
OD.levelFromXp = function (xp) {
  let lv = 1;
  for (const l in OD.XP_TABLE) { if (xp >= OD.XP_TABLE[l]) lv = +l; else break; }
  return Math.min(lv, 20);
};
/** 战斗经验总值：敌人规格列表（{type, count}）按怪物 CR 官方表求和；
    2026-08-30 用户：NPC 直接单位（units，无 type）也结算——每单位按 u.cr（fightNpc 已补 cr），缺省 CR 1/8 = 25 XP */
OD.battleXp = function (specs) {
  return (specs || []).reduce((sum, e) => {
    if (!e) return sum;
    if (e.units && e.units.length) {
      return sum + e.units.reduce((s2, u) => {
        const xp = u && u.cr != null ? OD.monsterXp(u.cr) : null;
        return s2 + (xp != null ? xp : 25);
      }, 0);
    }
    if (!e.type) return sum;
    const m = OD.findMonster(e.type);
    const xp = m ? OD.monsterXp(m.cr) : null;
    return sum + (xp != null ? xp * (e.count || 1) : 0);
  }, 0);
};
/** 2026-08-29 用户：NPC 名单过滤怪物——名字/角色命中怪物库视为怪物（交互面板不应出现僵尸/骷髅等）；
    2026-08-30 用户：LLM 生成"地精斥候/地精首领"等变体名精确匹配不到——怪物库名作子串匹配
    （怪物名 ≥2 字防"狼"单字误杀人名；"地精首领"含"地精" → 判怪物） */
OD.isMonsterName = function (name) {
  if (!name) return false;
  const monsters = OD.MONSTERS || [];
  /* 2026-11-21 全量库：3714 条 × 每个 NPC × 每次判定会把读档拖到分钟级；
     名字表只在库长度变化时重建（全量 bundle 是启动期一次 push）。 */
  if (!OD._monNameCache || OD._monNameCacheLen !== monsters.length) {
    const exact = Object.create(null), long = [];
    monsters.forEach(m => {
      if (!m || !m.name) return;
      exact[m.name] = 1;
      if (m.name.length >= 2) long.push(m.name);
    });
    OD._monNameCache = { exact: exact, long: long };
    OD._monNameCacheLen = monsters.length;
  }
  const c = OD._monNameCache;
  if (c.exact[name]) return true;
  const s = String(name);
  for (let i = 0; i < c.long.length; i++) if (s.indexOf(c.long[i]) !== -1) return true;
  return false;
};
/** **一个 NPC 对象是不是怪物**（交互面板 / 区域名册 / 建团过滤的**唯一判据**）
    —— 2026-09-26 用户第 4 项真机 bug 的根因，务必看清：

    ⚠ 原实现是 `isMonsterName(n.name) || isMonsterName(n.role)`，而 `role` 是**一整句身份描述**，
      `isMonsterName` 又做**子串**匹配 ⇒ 只要描述里提到任何怪物名，这个人就被当成怪物**静默剔除**。
      真机实测：内置深水城 92 个 NPC 里 **28 个被误杀**（Xoblob 的 role「古董店店主兼**眼魔**间谍」
      含"眼魔" ⇒ 他所在的「老Xoblob商店」交互面板**整个是空的**——而 DM 那边还在写他）。
      用户原话：「明明冒险书里写了有 NPC，交互面板上实际空的……DM 还以为这有人」。

    判据（**宁可多留下一个怪，也不能吃掉一个真人**——面板空掉比多一条记录难查得多）：
      ① 名字命中怪物库（精确或子串：`地精斥候`；名字本来就是短标识，子串判定安全）；
      ② `role` **精确**等于某个怪物名（`role:'地精'` 这种把怪物当身份的写法）；
      ③ `role` **短**（≤ 6 字）且**以**怪物名开头（`地精首领` / `食人魔卫兵` / `骷髅弓箭手`）——长句一律不算。
      ⚠ ③ 必须是**前缀**而不是"含"：`臂铠教团骑士` 的"骑士"、`布雷甘·达特卓尔火枪手` 的"卓尔"
        在怪物库里有同名条目（Knight / Drow 都是 stat block），但它们出现在**身份描述的后半段**，
        那是人名不是怪物（实测真数据：改前缀后 92 人误杀数 0）。 */
OD.isMonsterNpc = function (n) {
  if (!n) return false;
  /* `gr173`：被识别成怪物的（`n.monster`）一律不进可交互 NPC 列表（夺心魔那类——用户：
     「它更偏向一种怪物而不是可互动的 NPC」；只有剧情需要时才该有自由心智的版本）。 */
  if (n.monster) return true;
  const role = String(n.role || '');
  const nm = String(n.name || '');
  /* 2026-10-18（2014 爬虫入库）：怪物库新增了「秘偶」等短词，而真人 NPC 可能叫
     「格拉尔洪德夫人的秘偶」——名字**不是**短标识，不能拿子串一票否决。
     规则：名字 ≤6 字才走 isMonsterName 的宽松子串；更长的名字只认**精确**怪物名。
     （role 的 ②③ 两条判据不变，长句仍不会被误杀。） */
  if (OD.isMonsterName(nm) && (nm.length <= 6 || (OD.MONSTERS || []).some(m => m.name === nm))) return true;
  const ms = OD.MONSTERS || [];
  if (role && ms.some(m => m.name === role)) return true;
  return !!(role && role.length <= 6 && ms.some(m => m.name.length >= 2 && role.indexOf(m.name) === 0));
};

/* ============================================================
   词条分类 → 数据实体提取（2026-08-30 词条分类体系）
   世界书/剧本词条按 type 提取：npc → 冒险 NPC / region → 区域节点 /
   item → 任务物品 / monster → 特殊怪物（遭遇单位）
   源库只读；建团时提取结果入存档库（campaigns/），供本场游戏使用
   ============================================================ */
const _num = v => { const x = parseInt(v, 10); return isNaN(x) ? null : x; };
const _list = v => Array.isArray(v) ? v : String(v || '').split(',').map(s => s.trim()).filter(Boolean);

/** 词条数据源（世界书 + 剧本内嵌词条合并，数组顺序 = 注入顺序）
    ⚠ 2026-09-24「剧本并入世界书」后**按 id 去重**（wb 优先）：
    合并层必须自己扛住"同一个实体从两条路来"——用户报的正是「角色既在剧本里又在世界书里」；
    尤其派生书：老剧本与同名书是**同一份内容**，不去重就会把 249 条词条算成 498 条。
    顺序仍是 wb → script（用户自建覆盖内置的既有约定：wb 里那份先出现 ⇒ 生效）。 */
OD.scriptEntries = function (script, wb) {
  const es = [], seen = new Set();
  const push = e => {
    if (!e) return;
    const k = e.id || ('\u0000' + (e.name || '') + '|' + (e.type || ''));
    if (seen.has(k)) return;
    seen.add(k); es.push(e);
  };
  if (wb && wb.entries) wb.entries.forEach(push);
  if (script && script.llm && script.llm.entries) script.llm.entries.forEach(push);
  return es;
};

/** ① 剧本 NPC 提取：type:'npc' 词条 → 全字段 NPC（六属性/背景/技能法术动作/物品金钱/经验等级/区域/支线任务） */
OD.extractScriptNpcs = function (script, wb) {
  const out = [];
  OD.scriptEntries(script, wb).forEach(e => {
    if (!e || e.type !== 'npc' || !e.id || !e.name) return;
    const n = e.npc || {};
    const at = n.attributes || {};
    out.push({
      id: e.id, name: e.name, role: n.role || '', avatar: n.avatar || '🧍',
      depth: n.story ? 'rich' : 'brief', region: n.region || '',
      attributes: { str: _num(at.str) ?? 10, dex: _num(at.dex) ?? 10, con: _num(at.con) ?? 10,
        int: _num(at.int) ?? 10, wis: _num(at.wis) ?? 10, cha: _num(at.cha) ?? 10 },
      level: _num(n.level) || 1, xp: _num(n.xp) || 0,
      cr: _num(n.cr) || Math.max(1, Math.round((_num(n.level) || 1) / 2)),   // NPC 冒险等级 → 挑战等级（战斗 XP/强度）
      size: n.size || 'Medium', ac: _num(n.ac) || 12, hp: _num(n.hp) || 10,
      attackBonus: _num(n.attackBonus) ?? 2, damageDice: n.damageDice || '1d6', damageBonus: _num(n.damageBonus) || 0,
      cls: n.cls || '', actions: _list(n.actions), classActions: _list(n.classActions),
      legendaryActions: _list(n.legendaryActions), spells: _list(n.spells),
      /* 2026-10-10 片 5（能力层）：NPC 也能挂**能力库条目**（ab-*）——战斗里由 OD.resolveAbilities
         投影成状态免疫 / 豁免优势 / 传奇池（与怪物走同一条路）。编辑器里是逗号框，这里照旧 _list 归一。 */
      abilities: _list(n.abilities),
      inventory: _list(n.inventory), gold: _num(n.gold) || 0, quests: _list(n.quests),
      merchant: n.merchant ? { type: n.merchant } : null,   // 统一对象形式（与 LLM 生成一致）
      faction: String(n.faction || '').trim() || '中立',   // 2026-08-31 阵营（词条可标注；无则默认中立——不主动加入他人战斗）
      desc: String(e.content || '').slice(0, 200),
      story: e.content || '', secret: '', motive: '', personality: '',
      fromScript: true   // 来源标记：剧本/世界书提取（LLM 生成不带）
    });
  });
  return out;
};

/* ---------------- 区域 ↔ NPC 联动（2026-09-24 用户要求：NPC 与区域构建要产生联动） ----------------
   口径（与项目既有"单向权威 + 派生索引"一致，**不做双向字段**——两份必然漂）：
     · **权威**：`npc.region` = 区域词条 **id**（NPC 知道自己属于哪；编辑器里手工填/下拉选）；
     · **派生**：区域**不存** NPC 名单，需要时用 `OD.regionRoster()` **现算**；
     · **新区域的落点**：**归剧本侧**（`script.llm.entries`）——区域是"这一趟冒险的舞台"
       （`from` 前置可达 / `unlockType` 解锁 / `level` 等级 / `scene` 战场布局**全是冒险级语义**，
       放进**多个剧本共用**的世界书里会互相污染：同一座城，不同剧本去的地方不同）。
       世界书里**已有的**区域照旧可用（`OD.scriptEntries` 合并层不动，零迁移）；
       只是**新生成**的区域一律写剧本侧 ⇒ 世界书侧的草稿改为"以已有区域为只读骨架"。 */
/** 区域名册：`{ list: [{id,name,kind,level,source,npcs:[],count}], unassigned: [{...npc, _why}] }`
    source = 'script'（剧本自己的区域词条）| 'wb'（世界书带来的）——UI 据此区分"这舞台是谁定的"。
    `unassigned` = 有 region 需求但解析不到（或没写）的 NPC —— 把它们**显式列出来**，
    而不是像建团那样静默塞进第一个区域（那是"NPC 全挤在起始区"的根因）。 */
OD.regionRoster = function (script, wb) {
  const out = { list: [], unassigned: [] };
  const byId = {};
  const scriptRegions = new Set();
  ((script && script.llm && script.llm.entries) || []).forEach(e => { if (e && e.type === 'region') scriptRegions.add(e.id); });
  OD.scriptEntries(script, wb).forEach(e => {
    if (!e || e.type !== 'region' || !e.id || !e.name) return;
    const rr = e.region || {};
    const r = byId[e.id] = { id: e.id, name: e.name, kind: rr.kind || '',
      level: rr.level || 1, source: scriptRegions.has(e.id) ? 'script' : 'wb', npcs: [], count: 0,
      /* 2026-10-19：层级/默认抵达也带上——名册按"大区域不挂 NPC"口径归位要用（OD.npcHomeRegion） */
      parent: rr.parent || '', arrival: !!rr.arrival, defaultChild: rr.defaultChild || '' };
    out.list.push(r);
  });
  const npcs = OD.extractScriptNpcs(script, wb);
  /* 2026-10-19 用户：大区域不单独停留（默认落子区域）⇒ 名册也按这个口径数：
     挂在大区域的人算到**默认抵达子区域**，否则面板/提示词里"码头区 8 人"其实一个都遇不到。 */
  const homeOf = id => (OD.npcHomeRegion ? OD.npcHomeRegion(id, out.list) : id);
  npcs.forEach(n => {
    const hit = n.region && byId[homeOf(n.region)];
    if (hit) { hit.npcs.push(n.name); hit.count++; }
    else out.unassigned.push(Object.assign({}, n, { _why: n.region ? '指向的区域词条不存在' : '没写所属区域' }));
  });
  return out;
};
/** **同一个地方的"另一种 id"对照表**（2026-09-25 用户新档实测：`⚠ 25 个 NPC 没能解析`）。
    来因：**演示档（`OD.DEMO_WORLDBOOKS` 的「深水城」）与四章那本书用了两套 region id**——
    演示档 `wd-tavern` / `wd-port` / `wd-skewered` / `wd-xoblob` / `wd-candle`，
    四章书 `wd-yawning-port` / `wd-dock-ward` / `wd-skewered-dragon` / `wd-old-xoblob-shop` / `wd-candle-lane`。
    两本书都叫"深水城"、装的是同一个地方，于是**演示档的 NPC 词条被带进四章档**时，
    它们的 `npc.region` 就成了永远解析不到的悬空值（实测：Xoblob（老地精店主）/ 皮博迪一家 /
    斯泰格特 等 9 条每次都进兜底名单，全挤在第一个区域）。
    ⚠ 只做**同义 id 映射**（不是"猜"）：键是演示档的 id、值是四章书的 id，两边都来自本仓库数据。
    不做"改名合并/删数据"——那是数据治理，应该由生成器/作者拍板（这里只让引用能被接住）。 */
OD.REGION_ID_ALIAS = {
  'wd-tavern': 'wd-yawning-port',          // 打哈欠门户 → 打哈欠传送门
  'wd-city': 'wd-yawning-port',            // 演示档的"深水城城区" = 四章的起始街区
  'wd-port': 'wd-dock-ward',               // 码头区
  'wd-skewered': 'wd-skewered-dragon',     // 串烧龙
  'wd-xoblob': 'wd-old-xoblob-shop',       // 老 Xoblob 商店
  'wd-candle': 'wd-candle-lane',           // 蜡烛巷
  'wd-trollskull': 'wd-trollskull-alley',  // 巨魔头骨巷
  'wd-sewer': 'wd-sewers',                 // 下水道
  'wd-shard-hostel': 'wd-spouting-fish',   // 演示档的"碎片旅店" = 四章的喷鱼酒馆（碎片回避者的半身人地窖）
  'wd-golorr-vault': 'wd-dragon-vault'     // 龙之宝库
};
/** 区域引用解析（草稿/导入的**松引用** → 真实区域 id）：
    同义 id（`REGION_ID_ALIAS`）→ id → 精确名 → 名称包含（双向）→ role 关键词猜。
    返回 `{ id, how }`（how = 'alias'|'id'|'name'|'part'|'role'|''），解析不到回 `{ id: '', how: '' }`。
    ⚠ 纯函数、确定性（不掷骰）：草稿生成与"补生成"共用同一套判据，避免两处口径不一。 */
OD.resolveRegionRef = function (ref, regionList, hint) {
  const list = (regionList || []).filter(r => r && r.id);
  if (!list.length) return { id: '', how: '' };
  const raw = String(ref == null ? '' : ref).trim();
  if (raw) {
    /* ① 同义 id：演示档/老存档写的是"同一个地方的另一个 id"——先按对照表翻一次 */
    const aliasTo = OD.REGION_ID_ALIAS[raw];
    if (aliasTo && list.some(r => r.id === aliasTo)) return { id: aliasTo, how: 'alias' };
    const byId = list.find(r => r.id === raw);
    if (byId) return { id: byId.id, how: 'id' };
    const byName = list.find(r => r.name === raw);
    if (byName) return { id: byName.id, how: 'name' };
    // 名称包含（"码头区" ↔ "盐雾码头"）：取**最长公共片段**的那个，避免"区"这种单字乱撞
    let best = null;
    list.forEach(r => {
      const hit = raw.length >= 2 && r.name.length >= 2 &&
        (r.name.indexOf(raw) !== -1 || raw.indexOf(r.name) !== -1);
      if (hit && (!best || r.name.length > best.name.length)) best = r;
    });
    if (best) return { id: best.id, how: 'part' };
  }
  // 兜底：拿 NPC 的 role/一句话身份去猜（"码头区的走私贩" → 名字含"码头"的区域）
  const h = String(hint == null ? '' : hint);
  if (h) {
    let best = null;
    list.forEach(r => {
      const key = r.name.replace(/[区城村镇港巷街湾区地带林山湖海]$/, '');   // 去掉通用后缀再比
      if (key.length >= 2 && h.indexOf(key) !== -1 && (!best || key.length > best.key.length)) best = { r, key };
    });
    if (best) return { id: best.r.id, how: 'role' };
  }
  return { id: '', how: '' };
};
/* ---------------- 战役长期祝福（2026-09-24 用户第 6 项） ----------------
   用户原话：「战役长期祝福这个，我们还没有在 DM 侧做实现，我建议就**搞成一种长期 BUFF、回合过不掉的 buff** 就完事儿了。」
   口径（**刻意不塞进 effects**）：
     · 存 `p.blessings[]`（**角色级**：战力跟人走、存档天然保留、客机随快照同步）；
     · **不随回合递减**（开战时挂到战斗单位上的是 `permanent:true` + `duration:-1`，`_tickEffects` 显式跳过），
       **不随短休/长休消失**（休息只清 `effects`，碰不到 `blessings`）——只有**显式移除**（DM/系统/事件）才没；
     · 机械效果**复用既有 `applyEffects` 形状**（与法术同一套原语）⇒ 战斗侧零新增解析逻辑。
   ⚠ 为什么不复用 `p.effects` + 超大 duration：① 长休会**全清** effects（用户刚拍板的口径，会让祝福活不过一晚）；
     ② 回合推进会一直减（"回合过不掉"就做不到）；③ 语义上祝福不是"持续法术效果"，混在一起以后没法区分。 */
OD.blessingsOf = function (p) { return (p && Array.isArray(p.blessings)) ? p.blessings : []; };
/** 加/更新一条祝福（**同名覆盖**：DM 重复发放不会堆成一串；改名再给就是两条） */
OD.applyBlessing = function (p, b) {
  if (!p || !b || !b.name) return null;
  const list = p.blessings = OD.blessingsOf(p);
  const eff = (Array.isArray(b.effects) ? b.effects : []).slice(0, 3)
    .filter(e => e && (e.id || e.name))
    .map(e => Object.assign({}, e, { permanent: true, duration: -1 }));   // duration 必须 <0：0 会被当"到期"移除
  const item = { id: b.id || ('bless-' + String(b.name).replace(/\s+/g, '-').slice(0, 12)),
    name: String(b.name).slice(0, 24), note: String(b.note || '').slice(0, 120),
    source: String(b.source || 'DM').slice(0, 20), effects: eff, at: Date.now() };
  const i = list.findIndex(x => x && x.name === item.name);
  if (i >= 0) {
    /* 同名覆盖时：**新载荷没给 effects 就保留原来的**——
       DM 常见行为是"再提一次这个祝福"（只给 name/note），此时把机械效果清空等于**静默削弱角色**。 */
    const merged = Object.assign({}, list[i], item);
    if (!eff.length) merged.effects = list[i].effects || [];
    list[i] = merged;
  } else list.push(item);
  return item;
};
/** 显式移除（按 name 或 id）。返回被移除的那条（没有则 null） */
OD.removeBlessing = function (p, nameOrId) {
  const list = OD.blessingsOf(p);
  const i = list.findIndex(x => x && (x.name === nameOrId || x.id === nameOrId));
  if (i < 0) return null;
  return list.splice(i, 1)[0];
};
/** 开战挂接用：把祝福的机械效果摊平成 effects 数组（已带 permanent/duration:-1，clone 防共享引用） */
OD.blessingEffects = function (p) {
  const out = [];
  OD.blessingsOf(p).forEach(b => (b.effects || []).forEach(e => {
    out.push(Object.assign({}, e, { permanent: true, duration: -1, blessName: b.name }));
  }));
  return out;
};

/* ---------------- 书（Book）= 世界书 + 这趟冒险（2026-09-24 用户拍板合并） ----------------
   用户原话：「我们的角色依然既在剧本里有，又在世界书里有。现在直接改：**剧本不再单独，而是融为世界书的一部分**，
   并且是在**开头强烈建议玩家填写/生成**的部分」+「把冒险描述的自定义开场也合并在一起」。

   口径（**零数据搬迁、零破坏性迁移**）：
     · **一本书** = `{ id, name, description, entries[], monsterPool, itemPool, questItemIdeas,
                      adventure: { worldview, opening, openingLine, goal, endCondition, style, extra, scanDepth, dmRules, brief },
                      chapters? }`
       —— `adventure` 就是原剧本的 `llm` 段（书的"开头部分"），**`brief` = 原「冒险描述/自定义开场」**；
     · **区域仍以词条形式存在**（`entries` 里 `type:'region'`）—— 不搬家：上一轮章节化导入的 51 个地点
       与章节表都已落在词条/`chapters` 上，搬一次只会制造漂移；
     · `OD.scriptOfBook(book)` 把书**拼成老剧本形状**给既有管线用（`generateCampaign`/`extractScript*`/
       区域与 NPC 名册**一行都不用改**）；`llm.entries` **故意留空** —— 词条由书本身（作为 wb）提供，
       否则 `scriptEntries` 会把同一批词条算两遍；
     · `OD.bookOfScript(script)` 反向兼容：老剧本（含测试夹具）能当书用 ⇒ 建团下拉**不再需要两个选择**，
       同一个人/地点也**只可能有一份**（"NPC 既在剧本又在世界书"的根因就此消失）。 */
OD.ADVENTURE_FIELDS = ['worldview', 'opening', 'openingLine', 'goal', 'endCondition', 'style', 'extra', 'scanDepth', 'dmRules', 'brief'];
/** 取书的冒险设定（老数据自动从 `book.adventure` / `book.llm` 归位；缺字段给安全默认，绝不 undefined） */
OD.adventureOf = function (book) {
  const a = Object.assign({}, (book && book.adventure) || {}, (book && book.llm) || {});
  const out = {};
  OD.ADVENTURE_FIELDS.forEach(k => {
    out[k] = a[k] != null ? a[k] : (k === 'scanDepth' ? 4 : (k === 'dmRules' ? { useDefault: true, extra: [] } : ''));
  });
  return out;
};
/** 老剧本 → 书（**派生视图，不写库**）：词条即书词条、`llm` 段即冒险设定、章节随书走。
    ⚠ 2026-09-25（管理页合并成一个「书」列表）**补了四样东西**，让派生书跟真书一样可编辑/可合并：
      · `itemPool` / `questItemIdeas`：原先写死空数组 ⇒ 派生书连"物品池"都存不住（池只从 llm.pool 投影）；
      · `regions` / `npcs` / `scene`：章节化的**实体表**原先没带过来 ⇒ 一旦有人把派生书另存/合并成
        静态自建副本，`entitiesOfChapter`/`verifyChapters` 读 `book.regions` 就全空了（章节门控直接失效）。
      仍然**只是投影**：权威还在剧本层，写回去走 `saveUserScript`（见 panel-book-admin 的落库口径）。 */
/* ---------------- 书 schema v2（W5-02，2026-11-15） ----------------
   目标：老书/派生书读出来时**自动补齐**，不要求用户手工迁移；写回用户层时也落成 v2。
   ⚠ 字段命名：v2 路线图里的 `source` 在本项目里**已被运行时占用**（'builtin' / 'user'，几十处判断），
     所以来源元数据落在 `sourceInfo`，不覆盖 `source`。
   只补缺省值，**绝不覆盖已有字段**；对同一本书幂等。 */
OD.BOOK_SCHEMA_VERSION = 2;
OD.normalizeBookV2 = function (b) {
  if (!b || typeof b !== 'object') return b;
  b.schemaVersion = 2;
  if (!Array.isArray(b.aliases)) b.aliases = [];
  if (!b.edition) b.edition = '2014';
  if (!b.sourceInfo || typeof b.sourceInfo !== 'object') {
    b.sourceInfo = {
      code: '', page: null, license: 'unknown',
      pack: b.source === 'user' ? 'local' : 'builtin'
    };
  }
  if (!b.rating) b.rating = 'safe';
  if (!b.cover || typeof b.cover !== 'object') {
    b.cover = { kind: 'svg', src: '', seed: b.id || b.name || '' };
  }
  if (b.blurb == null) b.blurb = b.description || '';
  if (!b.level || typeof b.level !== 'object') b.level = { min: 1, max: null };
  if (!b.length || typeof b.length !== 'object') b.length = { chapters: 0, sessions: null };
  if (Array.isArray(b.chapters)) {
    b.length.chapters = b.chapters.length;
    b.chapters.forEach(function (ch, i) {
      if (!ch || typeof ch !== 'object') return;
      if (!ch.id) ch.id = 'ch-' + (ch.index != null ? ch.index : (i + 1));
      if (ch.order == null) ch.order = ch.index != null ? ch.index : (i + 1);
    });
  }
  if (!Array.isArray(b.handouts)) b.handouts = [];
  if (!Array.isArray(b.maps)) b.maps = [];
  if (!b.art || typeof b.art !== 'object') b.art = { menu: '', banner: '' };
  /* 2026-11-21 用户：普适 NPC 单位默认进每一本冒险书（一次性迁移；用户取消后不反复加）。
     只补缺省，不覆盖已有池；旧书第一次打开时补齐，保存时落库。 */
  if (!b.universalSeeded && OD.universalMonsterIds) {
    try {
      const u = OD.universalMonsterIds();
      if (u.length) {
        if (!Array.isArray(b.monsterPool)) b.monsterPool = [];
        u.forEach(id => { if (b.monsterPool.indexOf(id) < 0) b.monsterPool.push(id); });
      }
      b.universalSeeded = true;
    } catch (e) {}
  }
  return b;
};
OD.bookOfScript = function (s) {
  if (!s) return null;
  const out = {
    id: s.id, name: s.name, description: s.description || '',
    fixture: !!s.fixture,      // 继承夹具标记（界面据此隐藏：旅队遇袭这类测试数据不进下拉）
    entries: ((s.llm && s.llm.entries) || []).slice(),
    chapters: (s.chapters || []).slice(),
    regions: (s.regions || []).slice(),
    npcs: (s.npcs || []).slice(),
    scene: s.scene || null,
    modes: (s.modes || ['llm']).slice(),
    monsterPool: ((s.llm && s.llm.pool) || []).slice(),
    itemPool: ((s.llm && s.llm.itemPool) || []).slice(),
    /* 2026-10-01：MOD 集合层（法术池 + 按集合勾选的记账）也随剧本走——
       不投影的话，派生书（剧本 → 书）上勾的 MOD 法术集一保存就没了。 */
    spellPool: ((s.llm && s.llm.spellPool) || []).slice(),
    modPacks: ((s.llm && s.llm.modPacks) || []).slice(),
    encounterSets: ((s.llm && s.llm.encounterSets) || []).slice(),   // 2026-09-26 用户第 10 项：CR 遭遇组随书走
    questItemIdeas: ((s.llm && s.llm.questItemIdeas) || []).slice(),
    world3d: s.world3d || null,   // 2026-11-21：冒险书阶段的 3D 世界快照（区域图与 3D 共用 layout）
    adventure: OD.adventureOf({ llm: s.llm || {} }),
    legacyScript: s.id            // 来源标注（UI 提示"原剧本，已并入书"）
  };
  return OD.normalizeBookV2 ? OD.normalizeBookV2(out) : out;
};
/** 书 → 老剧本形状（给既有建团/DM 管线用）。⚠ `llm.entries` **故意留空**：词条由书本身（wb）提供 */
OD.scriptOfBook = function (b) {
  if (!b) return null;
  const adv = OD.adventureOf(b);
  return {
    id: b.id, name: b.name, description: b.description || '',
    modes: (b.modes || ['llm']).slice(), worldbook: b.id,
    scene: b.scene || { gridWidth: 14, gridHeight: 9, obstacles: [], spawns: [] },
    chapters: (b.chapters || []).slice(),
    llm: Object.assign({}, adv, { pool: [], entries: [] })
  };
};

/* ---------------- 冒险书预览数据（2026-10-19 用户：开局配置的预览不能只丢词条） ----------------
   用户原话：「这里预览的内容，似乎只是把冒险书的词条直接丢过来了，我建议配备更全面的信息」。
   这份模型是**唯一数据源**（`panel-multiplayer` 只负责排版）：
     · 统计（词条/区域/人物/章节/线索/遭遇/池子）
     · 冒险设定（世界观/开场/目标/结束条件/文风/附加）
     · 区域层级（大区域/子区域/默认抵达 + 每区人物数；口径与建团/名册同一份）
     · 人物归属（按区域，含 role）
     · 章节表（目标/等级/地点/遭遇/线索/任务/节拍）
     · 遭遇组（剧情/非剧情/公用分开）
     · 配比（怪物池/物品池/法术池/MOD 集合，带名字）
   纯数据、零 DOM；真书与老剧本（`bookOfScript`）都能吃。 */
OD.bookPreviewModel = function (book) {
  const raw = book || {};
  const b = Array.isArray(raw.entries) ? raw : (OD.bookOfScript ? OD.bookOfScript(raw) : raw);
  const sc = OD.scriptOfBook ? OD.scriptOfBook(b) : b;
  const entries = OD.scriptEntries(sc, b);
  const adv = OD.adventureOf(b);
  const regions = OD.extractScriptRegions(sc, b);
  const npcs = OD.extractScriptNpcs(sc, b);
  const roster = OD.regionRoster(sc, b);
  const chapters = OD.chaptersOf(b);
  const sets = OD.encounterSetsOf(b);
  const kindOf = st => (st && st.kind === 'ambient') ? 'ambient' : ((st && st.kind === 'public') ? 'public' : 'story');
  const groups = { story: [], ambient: [], public: [] };
  sets.forEach(st => groups[kindOf(st)].push(st));
  const spellName = id => ((OD.SKILLS && OD.SKILLS[id] && OD.SKILLS[id].name) ||
    (OD.modData && OD.modData.findMod && (OD.modData.findMod('spell', id) || {}).name) || id);
  return {
    id: b.id, name: b.name || '', description: b.description || '',
    source: raw.source || b.source || '',
    derived: !!(raw.derivedFromScript || b.derivedFromScript || (raw.llm && !Array.isArray(raw.entries))),
    entries: entries,
    adventure: adv,
    stats: {
      entries: entries.length,
      regions: regions.length,
      npcs: npcs.length,
      chapters: chapters.length,
      clues: entries.filter(e => e && (e.tags || []).indexOf('clue') !== -1).length,
      monsters: entries.filter(e => e && e.type === 'monster').length,
      items: entries.filter(e => e && e.type === 'item').length,
      storySets: groups.story.length, ambientSets: groups.ambient.length, publicSets: groups.public.length,
      monsterPool: (b.monsterPool || []).length, itemPool: (b.itemPool || []).length,
      spellPool: (b.spellPool || []).length, modPacks: (b.modPacks || []).length
    },
    regions: roster.list, unassigned: roster.unassigned,
    npcs: npcs,
    chapters: chapters,
    sets: groups,
    pools: {
      monsters: (b.monsterPool || []).map(id => { const m = OD.findMonster(id); return { id: id, name: (m && m.name) || id, cr: (m && m.cr) || '' }; }),
      items: (b.itemPool || []).map(id => { const it = OD.findItem(id); return { id: id, name: (it && it.name) || id }; }),
      spells: (b.spellPool || []).map(id => ({ id: id, name: spellName(id) })),
      modPacks: (b.modPacks || []).slice()
    }
  };
};

/* ---------------- 章节化：剧本 = 实体表 + 章节表（2026-09-24 用户第 5 项） ----------------
   用户定调：「全量冒险拆解、连续，这样才有的谈史诗」+ 章节粒度选 **B（场景/地点级）**
   + 「2、3、4 章之后是不是都有重复的地点、NPC，这些联动怎么办？」
   ⇒ 口径：**不复制、只引用**（与本项目 `scriptEntries`/`allNpcs` 合并层同一条思路）：
     · **实体表**：`regions[]` / `npcs[]` —— 每个地点/人物**只有一份**，带 `chapters:[1,3]`（出现在哪几章）；
     · **章节表**：`chapters[] = { index, title, goal, levelRange, beats, regions:[id], npcs:[id], encounters, clues, quests }`
       —— 只存**引用**与"该章独有内容"；
     · **跨章变化**：地点用 `region.chapterNotes = { 3: '第 3 章时的样子' }`（读取走 `OD.regionDescAt`）；
       人物状态（态度/生死/已知情）走**会话层** `s.npcs[]`，**绝不写进章节数据**（那是运行期状态，不是剧本）；
     · 新区域一律归剧本侧（见 `OD.regionRoster` 段的口径）；世界书里已有的区域照旧可用。
   消费点：DM 上下文按 `s.chapter` 只注入本章实体与线索（**治"线索暴露太快"**）、区域图按章显示、
   建团时按章给遭遇/任务。 */
OD.chaptersOf = function (book) { return (book && Array.isArray(book.chapters)) ? book.chapters : []; };
/** 取第 n 章（1-based）；缺 n 时取第一章 */
OD.chapterAt = function (book, n) {
  const list = OD.chaptersOf(book);
  if (!list.length) return null;
  const i = n == null ? 1 : n;
  return list.find(c => c && c.index === i) || null;
};
/** 实体是否属于第 n 章（**没标 chapters = 全书通用**，如组织/势力词条） */
OD.inChapter = function (ent, n) {
  if (!ent) return false;
  const chs = ent.chapters;
  if (!Array.isArray(chs) || !chs.length) return true;
  return chs.indexOf(n) !== -1;
};
/** 第 n 章用到的实体（区域/NPC），按"章内引用 ∪ 实体的 chapters 标记"取并集——
    两边任一命中就算（导入数据里两个来源都可能有，取并集最不容易漏）。 */
OD.entitiesOfChapter = function (book, n) {
  const ch = OD.chapterAt(book, n);
  const has = (arr, id) => Array.isArray(arr) && arr.indexOf(id) !== -1;
  return {
    chapter: ch,
    regions: ((book && book.regions) || []).filter(r => OD.inChapter(r, n) || has(ch && ch.regions, r.id)),
    npcs: ((book && book.npcs) || []).filter(x => OD.inChapter(x, n) || has(ch && ch.npcs, x.id)),
    encounters: ((ch && ch.encounters) || []),
    clues: ((ch && ch.clues) || []),
    quests: ((ch && ch.quests) || [])
  };
};
/** 区域在某章的描述：`chapterNotes[n]` 优先，否则 `desc`（location 跨章变化走这里） */
OD.regionDescAt = function (r, n) {
  if (!r) return '';
  const nt = r.chapterNotes || {};
  const k = Object.keys(nt).filter(x => +x <= (n || 1)).sort((a, b) => +b - +a)[0];   // 取 ≤ 当前章里最大的那条
  return (k && nt[k]) ? nt[k] : (r.desc || '');
};

/* ---------------- 章节 / 季节门控（2026-09-25 用户点名的机制修复） ----------------
   用户原话：「时间短的原因…线索暴露太快，或线索暴露太容易，以及没有 RP 感。
   **这个长度不是你在提示词层面告诉 LLM 就能解决的**…这就是为什么我要提把全量冒险拆解、连续」。
   ⇒ 这里做的是**状态驱动**的门控（不是又一段提示词）：DM 就算想提前抖线索，`reveals`/`triggers`
     也会被这层拦掉；不在本章的内容**根本不进 DM 上下文**。

   口径（**只门控"揭示型"词条，不动世界的居民**）：
     · 线索（`tags:['clue']`）/ 遭遇（`type:'monster'`）带 `chapters:[n]` ⇒ **只在该章放行**；
     · 第 4 章「龙之季节」的遭遇额外带 `season` ⇒ **章 + 季双层**（其余三条季链的内容不存在）；
     · **地点 / 人物是常驻实体，不按章消失**（否则第二章一到，第一章的人就"人间蒸发"了）；
       跨章变化走 `regionDescAt`（地点）与会话层 `s.npcs[].status/attitude`（人物），不是靠隐藏。
     · 没有 `chapters` 标记的词条 = 全书通用（组织/势力/背景知识），一律放行。 */
OD.sessionChapter = function (s) { return (s && s.chapter) || 1; };
OD.sessionSeason = function (s) { return (s && s.season) || ''; };
/** 词条的季节是否匹配（无 season = 四季共用） */
OD.inSeason = function (ent, season) {
  const se = ent && ent.season;
  if (!se) return true;
  return se === (season || '');
};
/** 门控判定：`chapter` 缺省当第 1 章；`season` 缺省 = 未选季（带季节的遭遇一律不放行） */
OD.entryGate = function (ent, chapter, season) {
  if (!ent) return false;
  if (!Array.isArray(ent.chapters) || !ent.chapters.length) return true;   // 全书通用
  if (ent.type === 'region' || ent.type === 'npc') return true;           // 常驻实体不按章消失
  if (!OD.inChapter(ent, chapter || 1)) return false;
  return OD.inSeason(ent, season);
};

/* ============================================================================
   区域「门」模型 + 叙事施法（2026-09-28 `gr166` 用户第 4 条，**先讨论后落地**）
   ----------------------------------------------------------------------------
   用户口径（原话摘）：
   · 「不只是门，要确保**所有锁定区域有法可解**，这很重要」
   · 「bg3 里面很多门也是具有**刚毅等级**，低级、中级完全有可能打开，我们可以为这道门也加刚毅等级，
      不过直接用骰子过**力量（建议是各个职业的施法属性）**去判定是否打开更合理，根据刚毅等级不同指定不同难度」
   · 「法术卷轴当然允许，但是要记得**扣掉物品**，敲击术卷轴和敲击术法术本身没有什么区别」
   · 「有些区域没到第二章，就是不让你开、不让你进的，属于那种剧情性质的**硬**锁……但是有些则是**允许尝试**的」
   · 「有明确施法，此次合并就必过 1 回合，因为"施法"本身就是具有回合的一个标志」
   ----------------------------------------------------------------------------
   `reg.gate = { kind: "hard"|"soft", hint: "门上的蓝色符文", hardness: 1..5, chapter: 2, ways: [...] }`
   ways[].kind：`spell` 会该法术（或拿得出卷轴）· `item` 背包里有该物品 · `clue` 已掌握该线索 ·
                `battle` 通关该遭遇 · `kill` 该 NPC 已倒下 · `story` DM 认可的叙事手段（`dc` 参考难度）·
                `force` **强行突破**（力量 / 施法属性检定，DC = `gateDC(hardness)`）
   · `soft`：**天然永远有解**——`gateWaysOf` 会自动补一条 `force`（用户："低级中级完全可能打开"）。
   · `hard`：**不许硬碰**，ways 必须写清剧情条件（章节/道具/血统那类）；
     `gateSolvable` 会对「一条路都没有」或「引用目标不存在」报错 —— 这就是"所有锁定区域有法可解"的判据。
   ⚠ 门模型与 `unlockType/unlockRef` **不是两套系统**：`gateOf` 会把老数据的三元组翻译成 ways，
     所以老档/LLM 生成的区域一样能参与判定（只是没有 kinds/hardness 这些附加信息）。
   ============================================================================ */
/** 刚毅等级 → 强行突破的 DC（1 简陋 … 5 铁壁）。`gateDC` 对缺省/非法值给 **15**（结实档）。 */
OD.GATE_HARDNESS = { 1: 12, 2: 15, 3: 18, 4: 25, 5: 30 };
OD.GATE_HARDNESS_LABEL = { 1: '简陋', 2: '结实', 3: '坚固', 4: '厚重', 5: '铁壁' };
OD.gateDC = function (h) {
  const n = Math.round(Number(h));
  if (!isFinite(n) || n <= 0) return 15;
  return OD.GATE_HARDNESS[Math.max(1, Math.min(5, n))];
};
/** 职业 → 施法属性（强行突破"建议用施法属性"，非法系职业回退**力量**）。 */
OD.CAST_ABILITY = {
  '法师': '智力', '奇械师': '智力', '术士': '魅力', '邪术师': '魅力', '吟游诗人': '魅力', '圣武士': '魅力',
  '牧师': '感知', '德鲁伊': '感知', '游侠': '感知'
};
OD.castAbilityOf = function (p) { return OD.CAST_ABILITY[(p && p.cls) || ''] || '力量'; };
/** **门锁法术表**（用户：「敲击术卷轴和敲击术法术本身没有什么区别」）：
    门数据里的 `spell` 可以写 id（`knock`）或中文名（`敲击术`）；
    ⚠ 敲击术/秘法锁**目前不在车卡法术库**（`gen-spells.js` 的 113 个减法清单把她们排除了），
    所以这张表是门的**独立引用面**：等她们回到 `OD.SKILLS`，`gateSpellOf` 会自动优先用库里的（同名同 id）。 */
OD.GATE_SPELLS = {
  knock: { id: 'knock', name: '敲击术', level: 2, ritual: false, scroll: 'scroll-knock' },
  'arcane-lock': { id: 'arcane-lock', name: '秘法锁', level: 2, ritual: true, scroll: 'scroll-arcane-lock' },
  'dispel-magic': { id: 'dispel-magic', name: '解除魔法', level: 3, ritual: false, scroll: 'scroll-dispel-magic' },
  'detect-magic': { id: 'detect-magic', name: '侦测魔法', level: 1, ritual: true, scroll: 'scroll-detect-magic' },
  identify: { id: 'identify', name: '鉴定术', level: 1, ritual: true, scroll: 'scroll-identify' },
  /* 2026-09-29 `gr175`：**死者交谈**（3 环）也进这张"叙事法术表"——它不在 `OD.SKILLS`（没有战斗效果），
     但要走同一套"谁会/有没有卷轴/扣环位或扣卷轴"（`gateSpellUsable`/`castNarrative`）⇒ 尸体卡片直接复用。 */
  'speak-with-dead': { id: 'speak-with-dead', name: '死者交谈', level: 3, ritual: false, scroll: 'scroll-speak-with-dead' }
};
/** **能「把锁打开」的法术**（`gr181` 用：模组的解锁说明是自然语言，提到这些法术时自动补一条 way）。
    ⚠ 注意与 `GATE_SPELLS` 的区别：那张是「与门锁有关的法术」（含**秘法锁**——它是**制造**锁的，
   以及侦测/鉴定这类信息法术）；这张只放**开门**的。提示里出现「大门上有秘法锁」时，
   补出来的路是**敲击术**，不是秘法锁本身。 */
OD.GATE_OPEN_SPELLS = [
  /* `cues` = 提示文本里出现这些词，也说明「这道锁该用这个法术开」：
     「秘法锁」是**锁的名字**，而 5e 原文里**敲击术**正是压制秘法锁的那一个（10 分钟）。 */
  { id: 'knock', name: '敲击术', cues: ['敲击术', '秘法锁'] },
  { id: 'dispel-magic', name: '解除魔法', cues: ['解除魔法'] }
];
/** 叙事法术**各自**的用途（面板文案唯一真源）。
    ⚠ 2026-09-30 `gr186` 用户真机：「叙事法术都染上了敲击术的描述……**侦测魔法等其他叙事法术，和敲击没有关系**，修文案」——
    以前凡是 `GATE_SPELLS` 里的法术都套同一个「能开的锁」面板（标题/说明是照敲击术写的），
    于是点开「侦测魔法」会看到「没有需要『侦测魔法』的锁」这种胡话。
    ⇒ 只有**真的能把锁打开**的法术（`GATE_OPEN_SPELLS` = 敲击术 / 解除魔法）走开锁面板；其余只讲它们自己干什么。 */
OD.GATE_SPELL_NOTE = {
  knock: '打开一道被锁住 / 卡住的门或容器（也能压制「秘法锁」）。',
  'dispel-magic': '解除门上的魔法效果（含「秘法锁」）——能不能开，看那道锁本身是不是魔法。',
  'arcane-lock': '**制造**一道魔法锁（**不是开锁**）：给一扇门或容器加上只有设定口令的人能打开的限制。它通常用来把东西**锁上**。',
  'detect-magic': '探出附近的**魔法灵光**与魔法物品（1 环 · 仪式）。它不打开任何锁——只是把"这里有魔法"这条线索摆出来，具体发现了什么由 DM 叙述。',
  identify: '鉴定一件魔法物品 / 药水 / 卷轴的**效果与来历**（1 环 · 仪式）。它不打开任何锁；鉴定结果由 DM 叙述。',
  'speak-with-dead': '对**尸体**施放：向它提 5 个问题（在「附近 NPC」里点那具尸体的卡片 →【💬 死者交谈】）。'
};
/** 这个叙事法术能不能"把锁打开"（= 该不该看见「能开的锁」面板）。唯一真源 = `GATE_OPEN_SPELLS`。 */
OD.gateSpellOpensLocks = function (id) {
  return (OD.GATE_OPEN_SPELLS || []).some(o => o && o.id === id);
};
/** 某个法术**在车卡法术库里**吗（唯一真源，2026-09-30 `gr189`）。
    ⚠ **别用 `OD.SKILLS` 判**：那是**战斗技能表**（melee-attack / firebolt …），
    敲击术 / 秘法锁这类叙事法术本来就没有战斗条目 ⇒ 拿它当"玩家学不到"的判据会**永久误报**
    （`verify-chapters` 的 W4 就是这么错的：真书上那两条提醒是假的，敲击术 `gr175` 就回车卡库了）。
    车卡法术库 = `OD.SPELLS[职业]` 的 cantrips / level1..level9；元素形状是 `{id,name,desc}` 或裸字符串。 */
OD.spellInCharLib = function (ref) {
  const s = String(ref || '').trim();
  if (!s) return false;
  const hit = x => x && (typeof x === 'string' ? x === s : (x.id === s || x.name === s));
  return Object.keys(OD.SPELLS || {}).some(cls => {
    const t = OD.SPELLS[cls] || {};
    return Object.keys(t).some(k => Array.isArray(t[k]) && t[k].some(hit));
  });
};
/* 2026-09-29 gr179 用户实测：「2 级（32）但只列出 19 个，敲击术看不到」——学徒莉娜的法术表是按**战斗化技能**拼的，
   叙事/门锁法术没有战斗条目 ⇒ 她看不到、也没法拿来测门锁与尸体交谈。这里（**必须在 GATE_SPELLS 之后**）按环级补进去。 */
(function () {
  const lina = (OD.PRESETS || []).find(p => p.id === 'apprentice-lina');
  if (!lina || !lina.spells) return;
  Object.keys(OD.GATE_SPELLS).forEach(id => {
    const g = OD.GATE_SPELLS[id];
    const key = 'level' + (g.level || 1);
    if (!lina.spells[key]) lina.spells[key] = [];
    if (lina.spells[key].indexOf(id) === -1) lina.spells[key].push(id);
  });
})();
/** 门锁法术：按 id / 中文名解析；库里（`OD.SKILLS`）有同名同 id 的**优先用库里的**。 */
OD.gateSpellOf = function (ref) {
  const s = String(ref || '').trim();
  if (!s) return null;
  const lib = (OD.SKILLS || {})[s] || Object.keys(OD.SKILLS || {}).map(k => OD.SKILLS[k]).find(x => x && x.name === s);
  if (lib) return { id: lib.id, name: lib.name, level: lib.level != null ? lib.level : 1, ritual: !!lib.ritual, scroll: 'scroll-' + lib.id, fromLibrary: true };
  if (OD.GATE_SPELLS[s]) return OD.GATE_SPELLS[s];
  const hit = Object.keys(OD.GATE_SPELLS).map(k => OD.GATE_SPELLS[k]).find(x => x.name === s);
  return hit || null;
};
/** 归一化一个区域的门（老数据只有 `unlockType/unlockRef` 时翻译成 ways）。 */
OD.gateOf = function (reg) {
  const r = reg || {};
  const g = (r.gate && typeof r.gate === 'object') ? r.gate : {};
  const ut = r.unlockType || '';
  const ways = Array.isArray(g.ways) ? g.ways.filter(w => w && w.kind).map(w => Object.assign({}, w)) : [];
  if (!ways.length && ut) {
    if (ut === 'item' && r.unlockRef) ways.push({ kind: 'item', item: r.unlockRef });
    else if (ut === 'battle' && r.unlockRef) ways.push({ kind: 'battle', enc: r.unlockRef });
    else if (ut === 'kill' && r.unlockRef) ways.push({ kind: 'kill', npc: r.unlockRef });
    else if (ut === 'spell' && r.unlockRef) ways.push({ kind: 'spell', spell: r.unlockRef });
  }
  /* ⚠ 「有没有门」= 有 `unlockType` **或** 写了 `gate` 的任何字段（`gate:{kind:'soft',hardness:4}`
     这种只写了难度的也算门——不能因为没写 ways 就当成"没锁、随便进"）。 */
  const has = !!(ut || g.ways || g.kind || g.hardness || g.hint);
  const kind = g.kind === 'hard' ? 'hard' : (g.kind === 'soft' ? 'soft' : (has ? 'soft' : ''));
  const h = Math.min(5, Math.max(1, Math.round(Number(g.hardness)) || 2));
  /* 2026-09-29 `gr181` 用户真机：区域卡上写着「探得秘法锁活板门（察觉DC20或敲击术）方可下探金库」，
     而「怎 么 开」里**只有【强行突破】**——**模组的解锁条件是自然语言**（`unlockNote`），
     生成器只把它抄成文本、没有结构化的 `ways` ⇒ 玩家看得见「要敲击术」，却点不出那个法术。
     ⇒ **读时**按提示文本补一条 `spell` 路（数据源/生成物都不用改，**老档老书立刻受益**）。
     口径很窄，**只认「能把锁打开」的法术**：敲击术、解除魔法。
     ⚠ 提示里的「**秘法锁**」是**锁本身**（「大门上有秘法锁」），不是开法——5e 里秘法锁只会**锁**，
       拿它当路等于教玩家用错的法术（敲击术才是让秘法锁失效的那个）。所以它**不在**这张开锁表里。
     `derived:true` 便于审计/测试分辨「作者写的」与「我们从文本推的」。 */
  const hintTxt = String(g.hint || '') + ' ' + String(r.unlockNote || '');
  if (has) {
    OD.GATE_OPEN_SPELLS.forEach(o => {
      const hitCue = (o.cues || [o.name]).filter(c => hintTxt.indexOf(c) !== -1)[0] || '';
      const named = hitCue === o.name;
      /* 只从**锁的名字**（cue）推的时候：**软锁才推**——硬锁是剧情锁，
         不能被一个 2 环法术绕过去（那是把作者的剧情门拆了）。 */
      if (!hitCue || (!named && kind !== 'soft')) return;
      const already = ways.some(w => {
        if (w.kind !== 'spell') return false;
        const sp = OD.gateSpellOf ? OD.gateSpellOf(w.spell) : null;
        return sp && sp.id === o.id;
      });
      if (already) return;
      ways.push({ kind: 'spell', spell: o.id, derived: true,
        label: named ? ('用「' + o.name + '」开（解锁说明里点名）')
          : ('用「' + o.name + '」开（这道锁说明里写的是「' + hitCue + '」）') });
    });
  }
  return { has: has, kind: kind, hint: String(g.hint || r.unlockNote || ''),
    hardness: h, dc: OD.gateDC(h), chapter: Number(g.chapter) || 0, ways: ways, chapterGate: !!g.chapter };
};
/** 这道门**当前**所有可走的路（soft 自动补"强行突破"）。 */
OD.gateWaysOf = function (reg) {
  const g = OD.gateOf(reg);
  const ways = g.ways.slice();
  if (g.kind === 'soft' && !ways.some(w => w.kind === 'force')) ways.push({ kind: 'force', auto: true });
  return ways;
};
/** 「所有锁定区域有法可解」的唯一判据（生成器校验 / `verify-chapters` / 测试共用）：
    `known`（可选）= `{ items:Set, clues:Set, npcs:Set, encs:Set }`：给了就**连引用目标**一起验。
    返回 `{ ok, kind, dc, hardness, ways, broken, why }`；`ok:false` ⇒ **死锁**（一条路都没有）。 */
OD.gateSolvable = function (reg, known) {
  const g = OD.gateOf(reg);
  if (!g.has) return { ok: true, kind: '', dc: 0, hardness: 0, ways: [], broken: [], why: '无锁（初始可达）' };
  const ways = OD.gateWaysOf(reg);
  const broken = [];
  ways.forEach(w => {
    if (w.kind === 'force') { if (g.kind === 'hard') broken.push('force（硬锁不许硬碰）'); return; }
    if (w.kind === 'spell') { if (!OD.gateSpellOf(w.spell)) broken.push('spell:' + w.spell); return; }
    if (w.kind === 'item') {
      if (!w.item) broken.push('item:(空)');
      else if (!(OD.findItem && OD.findItem(w.item)) && known && known.items && !known.items.has(w.item)) broken.push('item:' + w.item);
      return;
    }
    if (w.kind === 'clue') { if (!w.clue) broken.push('clue:(空)'); else if (known && known.clues && !known.clues.has(w.clue)) broken.push('clue:' + w.clue); return; }
    if (w.kind === 'battle') { if (!w.enc) broken.push('battle:(空)'); else if (known && known.encs && !known.encs.has(w.enc)) broken.push('battle:' + w.enc); return; }
    if (w.kind === 'kill') { if (!w.npc) broken.push('kill:(空)'); else if (known && known.npcs && !known.npcs.has(w.npc)) broken.push('kill:' + w.npc); return; }
    if (w.kind === 'story') { if (w.dc == null || isNaN(Number(w.dc))) broken.push('story:dc'); return; }
    broken.push('kind:' + w.kind);
  });
  const usable = ways.filter(w => !(w.kind === 'force' && g.kind === 'hard'));
  return {
    ok: usable.length > 0 && broken.length === 0, kind: g.kind, dc: g.dc, hardness: g.hardness,
    ways: usable, broken: broken,
    why: usable.length ? (broken.length ? '引用目标不存在/非法：' + broken.join('、') : '') : '没有任何开法'
  };
};

/** 某个角色**会**某个法术吗（车卡/战斗两套字段都认：`skills`/`spells`/`knownSpells`/`rituals`，元素可以是 id 或 {id,name}）。 */
OD.pcHasSpell = function (p, sp) {
  if (!p || !sp) return false;
  const ids = [];
  const push = x => {
    if (x == null) return;
    if (typeof x === 'string') { ids.push(x); return; }
    if (x.id) ids.push(x.id);
    if (x.name) ids.push(x.name);
  };
  [p.skills, p.spells, p.knownSpells, p.rituals].forEach(arr => {
    if (Array.isArray(arr)) arr.forEach(push);
    else if (arr && typeof arr === 'object') Object.keys(arr).forEach(k => { if (Array.isArray(arr[k])) arr[k].forEach(push); });
  });
  return ids.indexOf(sp.id) !== -1 || ids.indexOf(sp.name) !== -1;
};
/** 队伍里谁能施放这个门锁法术 / 是否拿得出卷轴（**只判断"能不能"**，扣费在 `castNarrative`）。
    返回 `{ who, via, scroll }`；`who` 为空且没有卷轴 ⇒ `null`。 */
OD.gateSpellUsable = function (s, sp) {
  if (!s || !sp) return null;
  const scroll = String(sp.scroll || '');
  const hasScroll = scroll && (s.inventory || []).some(i => (typeof i === 'object' ? i.id : i) === scroll);
  const party = s.party || [];
  const caster = party.find(p => OD.pcHasSpell(p, sp));
  if (caster) return { who: caster, via: 'spell', scroll: hasScroll ? scroll : '' };
  if (hasScroll) return { who: null, via: 'scroll', scroll: scroll };
  return null;
};
/** **叙事施法**（规则层纯函数，零 DOM；用户第 4 条：DM 要能判断**哪个法术/哪个角色/哪个法术位/什么效果**）。
    入参：`{ spell: id|中文名, casterId?, slotLevel?, via:'spell'|'scroll', scrollId?, ritual?, target? }`
    返回：`{ ok, reason, caster, spell, via, ritual, spend:{ slot:环级|null, scroll:物品id|null, turns:1, merge:1 },
             effect:{ target, note } }`
    ⚠ **不写盘**（与 `travelCostOf` 同风格）：消耗由调用方按 `spend` 执行；`turns/merge` 恒为 1
      ——用户拍板「有明确施法，此次合并就必过 1 回合」。 */
/* ---------------- 阵营卷入（2026-09-29 `gr175` 用户拍板：「态度这个很不错，很还原 5e 也很真实」） ----------------
   ⚠ 一切随机走**私有骰源**（`OD.npcRngFor`）：`fightNpc`/`triggerNpcCombat` 在 battle-flow 里被测到，
   新增全局 `Math.random` 会平移整条骰序（§gr169 的教训）。 */
/** 两人**有交情**吗（卷入判定的"潜在盟友/同伙"判据）：同阵营（非中立）/ links 互指 / 组织名出现在对方描述里。 */
OD.npcTie = function (a, b) {
  if (!a || !b) return false;
  const af = String(a.faction || ''), bf = String(b.faction || '');
  const solid = f => !!f && !/^中立/.test(f);
  if (solid(af) && af === bf) return true;
  const al = (a.links || []).map(String), bl = (b.links || []).map(String);
  if (b.id && al.indexOf(String(b.id)) !== -1) return true;
  if (a.id && bl.indexOf(String(a.id)) !== -1) return true;
  const ta = String(a.role || '') + ' ' + String(a.desc || '');
  const tb = String(b.role || '') + ' ' + String(b.desc || '');
  if (solid(bf) && ta.indexOf(bf) !== -1) return true;
  if (solid(af) && tb.indexOf(af) !== -1) return true;
  return false;
};
/* ============ 态度区间与档位（2026-09-30 `gr190`，用户拍板 [−100, 100]） ============
   用户口径：**−100 与 100 是上下限**（原来所有写点都是 `Math.max(0, …)` ⇒ 下限其实是 0）。
   为什么要动下限：死亡分支此前**不写态度** ⇒ 「打死再复活」= 0 惩罚，反而比「打一顿让他活着」（−50）更划算。
   ⚠ 两个坑：① **0 是有效值**（敌意），别写 `attitude || 50`（game.js 有前科）；
   ② 负数在 `joinSide` 的公式里天然更极端（`⌊(50−att)/10⌋` 会变成 +15），阈值不用改。 */
OD.ATTITUDE_MIN = -100;
OD.ATTITUDE_MAX = 100;
/** 态度钳制（**唯一写入口**）：非法/缺失输入回落到 `fallback`（默认 50）。 */
OD.attitudeClamp = function (v, fallback) {
  /* ⚠ `Number(null) === 0`、`Number('')` 也是 0——"缺失"必须**先**判掉，否则 null 会被当成合法的 0（敌意）。 */
  const raw = (v == null || v === '') ? NaN : Number(v);
  if (!isFinite(raw)) {
    const f = (fallback == null || fallback === '') ? NaN : Number(fallback);
    return isFinite(f) ? Math.max(OD.ATTITUDE_MIN, Math.min(OD.ATTITUDE_MAX, Math.round(f))) : 50;
  }
  return Math.max(OD.ATTITUDE_MIN, Math.min(OD.ATTITUDE_MAX, Math.round(raw)));
};
/** 态度档位（UI 文案的唯一真源）：< 0 是 `gr190` 新增的"仇视"段（原来最低只到"敌意"）。 */
OD.attitudeBand = function (att) {
  const v = Number(att != null && isFinite(Number(att)) ? att : 50);
  if (v >= 70) return { id: 'friendly', label: '友好', cls: 'green' };
  if (v >= 40) return { id: 'neutral', label: '', cls: '' };
  if (v >= 20) return { id: 'cold', label: '冷淡', cls: '' };
  if (v >= 0) return { id: 'hostile', label: '敌意', cls: 'red' };
  return { id: 'hated', label: '仇视', cls: 'red' };
};
/** 中立者的"翻脸掷骰"：`d20 + ⌊(50 − attitude)/10⌋` vs **DC 12**（越讨厌越容易翻脸）。私有骰源、确定化。 */
OD.joinRoll = function (n, ctx) {
  const att = Number(n && n.attitude != null ? n.attitude : 50);
  const turn = Number((ctx && ctx.turn) || 0);
  const rng = OD.npcRngFor ? OD.npcRngFor('join|' + ((n && (n.id || n.name)) || 'npc') + '|' + turn) : Math.random;
  const roll = 1 + Math.floor(rng() * 20) + Math.floor((50 - att) / 10);
  return roll >= 12;
};
/** **卷入判定**（`gr175`）：这个在场 NPC 站在哪边？ → `{ side: "enemy"|"ally"|"neutral", why }`
    判定顺序（命中即返回，用户逐条拍板）：
    ① 商人要交易 → 旁观；② 同阵营（非中立）→ 敌方；③ **硬锁**（faction 以「中立」开头，含「中立/任务相关」）
       → 默认**旁观**，只有 **attitude ≤ 15**（特别讨厌）才掷骰翻脸；④ 与对方**有交情**：`attitude ≥ 60` → **旁观**
       （帮谁都不合适），否则 → 敌方；⑤ `attitude ≤ 25` → 敌方；⑥ `attitude ≥ 60` → **盟友**；
    ⑦ 其余 → 掷骰（`OD.joinRoll`）成功=enemy、失败=neutral。 */
OD.joinSide = function (npc, foes, ctx) {
  const n = npc || {};
  const fs = (foes || []).filter(Boolean);
  const att = Number(n.attitude != null ? n.attitude : 50);
  /* ⚠ 硬锁 = **「中立/任务相关」这类带斜杠的分组**（玩家在列表里看到的那个）；纯 `中立` 与 `中立1/2/3`
     （中立分组）**不是**硬锁——它们照常按态度/交情选边。 */
  const hard = /^中立\//.test(String(n.faction || ''));
  if (!fs.length) return { side: 'neutral', why: '没有敌对方' };
  if (n.merchant) return { side: 'neutral', why: '商人要交易，不掺和' };
  if (!hard && n.faction && fs.some(f => f.faction && f.faction === n.faction)) return { side: 'enemy', why: '同阵营：' + n.faction };
  const tied = fs.some(f => OD.npcTie(n, f));
  if (hard) {
    if (att <= 15) return OD.joinRoll(n, ctx)
      ? { side: 'enemy', why: '特别讨厌（' + att + '）——中立者翻脸' }
      : { side: 'neutral', why: '讨厌但忍住了（' + att + '）' };
    return { side: 'neutral', why: '剧情中立（' + (n.faction || '中立') + '）——旁观' };
  }
  if (tied) return att >= 60
    ? { side: 'neutral', why: '与对方有交情——两不相帮' }
    : { side: 'enemy', why: '与对方有交情' };
  if (att <= 25) return { side: 'enemy', why: '讨厌玩家（' + att + '）' };
  if (att >= 60) return { side: 'ally', why: '好感（' + att + '）——帮玩家' };
  /* ⚠ 真机事故后收窄：**只有"没那么喜欢你"（attitude < 50）的中立者才掷骰**——
     否则 attitude=50 的人按 ~45%（d20+0 vs DC 12）翻脸，一条街的人都冲上来（用户实测 110 人）。
     50~59 的人视为"没理由替玩家打陌生人"⇒ 旁观。（想更热闹就把 50 调回去。） */
  if (att >= 50) return { side: 'neutral', why: '中立（' + att + '）——没理由掺和' };
  return OD.joinRoll(n, ctx)
    ? { side: 'enemy', why: '中立掷骰翻脸' }
    : { side: 'neutral', why: '中立观望' };
};
/* ============ 骚动（2026-10-02 用户第 16 条拍板） ============
   用户原话：「剧情中产生的骚动、战斗，应该实时影响具体 NPC」。拍板口径：
     · 触发源 ① 战斗开打/结束 ② 当众击杀/处决/打晕 ③ 偷窃被抓 ④ DM 主动 `alarm`（答"同意"）
     · **商人保持开放**（照常交易，只是心里记一笔——不关门、不冻结货架）
     · **不做逃跑**（NPC 不会离场/消失；只体现为态度与"记不记得这件事"）
   规则只有这一处（`OD.raiseAlarm`）：**只影响同区域在场**（严口径，与战斗/名册同一份名单）·
   一次最多 `ALARM_MAX` 人（安全阀，超出的事实如实记进 `skipped`）· 个体差异走**私有骰**
   （`npcRngFor`，绝不吃全局 `Math.random`——battle-flow 的骰序红线）。
   ⚠ **参战者不在这里结算**：他们走 `settleNpcBattle`（死亡 −50 / 打晕 −30 / 幸存者 −50）——
   调用方必须把参战者 id 放进 `exclude`，否则同一件事会被扣两次。 */
OD.ALARM_KINDS = {
  combat:  { cn: '当街开打',     delta: 6 },    // 小波动（< 20 不同阵营传播：propagateReputation 的门槛）
  dm:      { cn: '骚动',         delta: 8 },
  theft:   { cn: '偷窃被抓',     delta: 10 },
  down:    { cn: '当众把人打晕', delta: 12 },
  kill:    { cn: '当众杀人',     delta: 22 },   // ≥20 ⇒ 同阵营/同区域的人**会听说**（propagateReputation）
  execute: { cn: '当众处决',     delta: 25 }
};
/** 一次骚动最多影响几个人（安全阀；超出的记进 `skipped`，调用方要如实说出来） */
OD.ALARM_MAX = 6;
/** 骚动 → 当场影响**具体的**在场 NPC（改态度）。返回 `{ kind, cn, hits:[{id,name,from,to,delta}], skipped, note }`。
    `opts.exclude` = 不参与本次骚动的 id（参战者/当事人）；`opts.by` = 行为人（也不会被自己吓到）。 */
OD.raiseAlarm = function (s, opts) {
  const sess = s || {};
  const o = opts || {};
  const kind = OD.ALARM_KINDS[o.kind] ? o.kind : 'dm';
  const K = OD.ALARM_KINDS[kind];
  const turn = Number((o.turn != null ? o.turn : sess.turn) || 0);
  const camp = (OD.store && OD.store.findCampaign) ? OD.store.findCampaign(sess.campaignId) : null;
  let here = [];
  try { here = OD.npcsInRegion(sess, camp, o.regionId || sess.regionId, { strict: true }) || []; } catch (e) { here = []; }
  const skip = {};
  [].concat(o.exclude || [], o.by || []).forEach(x => { if (x != null) skip[String(x)] = 1; });
  const hits = [];
  let skipped = 0;
  here.forEach(n => {
    if (!n || !n.id) return;
    if (n.status && n.status !== 'active') return;      // 倒下/死了的人不反应（也别再扣一次）
    if (skip[String(n.id)]) return;
    if (hits.length >= OD.ALARM_MAX) { skipped++; return; }
    const rng = OD.npcRngFor ? OD.npcRngFor('alarm|' + n.id + '|' + kind + '|' + turn) : null;
    const jitter = rng ? Math.floor(rng() * 7) - 3 : 0;   // ±3 的个体差异（私有骰）
    const from = Number(n.attitude != null ? n.attitude : 50);
    const to = OD.attitudeClamp(from - Math.max(1, K.delta + jitter));
    if (to === from) { skipped++; return; }               // 已经到底（clamp 后没变化）——不谎报
    n.attitude = to;
    hits.push({ id: n.id, name: n.name || n.id, from: from, to: to, delta: to - from });
  });
  return { kind: kind, cn: K.cn, hits: hits, skipped: skipped, note: o.note || '' };
};
/** 单次卷入的**人数上限**（安全阀）：一个酒馆塞 30 个人也不该全挤进战斗。超过就按遍历顺序截断，
    并把名单记进 `skipped`（调用方打进控制台，不静默）。 */
OD.BATTLE_JOIN_MAX = 8;
/** 整场战斗的**选边方案**（`fightNpc` 与 `triggerNpcCombat` 共用，避免两条路径两套规则）：
    返回 `{ enemies, allies, bystanders, why, skipped }`（都是 `s.npcs` 里的对象引用）。
    ⚠ **`hereIds` = 当前区域"在场"名单**（唯一真源 `OD.npcsInRegion`），**必须传**：不传就只算被点名者
      （fail-closed）。2026-09-29 真机事故：第一版遍历**全档 `s.npcs`** 且中立按 ~45% 掷骰翻脸 ⇒
      **110 人一起进战斗**（别的区域的曼松/伊尔明斯特都来了）。两道闸：① 只考虑在场名单；
      ② 有 `region` 字段且不是当前区域的直接跳过（`npcsInRegion` 的"到处都在"兜底也要挡住）。 */
OD.battleSidePlan = function (foeIds, s, hereIds) {
  const sess = s || {};
  const ids = (foeIds || []).map(String);
  const here = (hereIds == null) ? null : new Set((hereIds || []).map(String));
  /* ⚠ `gr178`：**被点名者也要「在场」**——DM 可以一次点名一堆别的区域的人（真机 14 人），
     这里再兜一层（调用方 game.js 已先过滤一次）；被丢掉的名字进 `skipped`，不静默。 */
  /* 2026-10-02 用户第 19 项（真机：「非致命倒下的单位，不允许加入战斗（触发也不允许带进去）」）：
     **被点名者必须是 active**——倒地（非致命打晕）/ 已死亡的人不能被 triggers / 点名拉进战斗。
     被挡下的记进 `notActive`（带原因），调用方要说出为什么（不静默；原来是笼统的"参战者均不在场"）。 */
  /* ⚠ 判据是「**没有说倒下**」而不是「必须是 active」——老档/夹具里 status 可能缺省（undefined），
     那种情况按"站着"处理（只有显式 down/dead 才排除）；否则会把一堆正常数据静默踢出战斗。 */
  const standing = x => !x.status || x.status === 'active';
  const foes = (sess.npcs || []).filter(x => x && ids.indexOf(String(x.id)) !== -1 && (!here || here.has(String(x.id))) &&
    standing(x));
  const notActive = (sess.npcs || []).filter(x => x && ids.indexOf(String(x.id)) !== -1 && x.status && x.status !== 'active')
    .map(x => ({ id: x.id, name: x.name || x.id, status: x.status }));
  const offStage = (sess.npcs || []).filter(x => x && ids.indexOf(String(x.id)) !== -1 && here && !here.has(String(x.id))).map(x => x.id);
  const plan0 = { enemies: foes.slice(), allies: [], bystanders: [], why: {}, skipped: offStage.slice(), notActive: notActive.slice() };
  const plan = plan0;   // gr178：skipped 里先放「被点名但不在场」的
  (sess.npcs || []).forEach(x => {
    if (!x || !x.id || ids.indexOf(String(x.id)) !== -1) return;
    if (x.status !== 'active' || x.monster || x.beast) return;
    if (x.region && x.region !== sess.regionId) return;                 // 别的区域的人：不参战
    if (!here || !here.has(String(x.id))) return;                        // 不在场：不参战（必须显式给名单）
    const r = OD.joinSide(x, foes, sess);
    plan.why[x.id] = r.why;
    if (r.side === 'enemy') {
      if (plan.enemies.length - foes.length < OD.BATTLE_JOIN_MAX) plan.enemies.push(x);
      else plan.skipped.push(x.id);
    } else if (r.side === 'ally') {
      if (plan.allies.length < OD.BATTLE_JOIN_MAX) plan.allies.push(x);
      else plan.skipped.push(x.id);
    } else plan.bystanders.push(x.id);
  });
  return plan;
};
/** **友军误伤**（用户：「盟友被玩家自己打死的才掉态度，被敌人打死什么都不变」）：
    入参 = 战斗关键击杀记录 `[{ target, playerKill }]`（battle.js 的 `B.kills`）→ 返回**被玩家打死的 NPC id**。 */
OD.friendlyFireIds = function (kills) {
  const out = [];
  (kills || []).forEach(k => {
    if (!k || !k.playerKill || !k.target) return;
    const id = String(k.target).replace(/^npc-/, '');
    if (out.indexOf(id) === -1) out.push(id);
  });
  return out;
};
/** **能否复生**（`gr175` 用户口径）：① `revivify` 只能救"**同一回合内**刚死的"；
    ② `raise-dead` 限"死亡不超过 **10 天**"（`s.day` 差）；③ 复活后**态度与阵营都不变**（调用方负责）。
    返回 `{ ok, options:[{spell,name,level,via,casterId?|scrollId?}], blocked }`。 */
OD.canRevive = function (n, s) {
  const npc = n || {}, sess = s || {};
  const out = { ok: false, options: [], blocked: '' };
  if (npc.status !== 'dead') { out.blocked = '他还活着'; return out; }
  if (npc.monster) { out.blocked = '怪物不能用复生术（按怪物处理）'; return out; }
  const turn = Number(sess.turn) || 0, day = Number(sess.day) || 1;
  const diedTurn = npc.diedTurn != null ? Number(npc.diedTurn) : null;
  const diedDay = npc.diedDay != null ? Number(npc.diedDay) : null;
  const party = sess.party || [];
  const inv = (sess.inventory || []).map(i => (typeof i === 'object' && i ? i.id : i));
  const tooLateTurn = diedTurn != null && diedTurn !== turn;
  const tooLateDay = diedDay != null && (day - diedDay) > 10;
  const add = id => {
    const sp = OD.gateSpellOf ? OD.gateSpellOf(id) : null;
    if (!sp) return;
    if (id === 'revivify' && tooLateTurn) return;   // 过了回合 → 回生术失效
    if (id === 'raise-dead' && tooLateDay) return;   // 超过 10 天 → 死者复活失效
    const caster = party.find(p => OD.pcHasSpell(p, sp) && (Number((p.spellSlots || {})[sp.level]) || 0) > 0);
    if (caster) out.options.push({ spell: id, name: sp.name, level: sp.level, via: 'spell', casterId: caster.id });
    const scroll = 'scroll-' + id;
    if (inv.indexOf(scroll) !== -1) out.options.push({ spell: id, name: sp.name, level: sp.level, via: 'scroll', scrollId: scroll });
  };
  add('revivify'); add('raise-dead');
  out.ok = out.options.length > 0;
  if (!out.ok) {
    out.blocked = '队伍里没人会复生法术（回生术=牧师/圣武士；死者复活=牧师/诗人/圣武士），背包里也没有对应卷轴';
    if (tooLateDay) out.blocked = '死亡已超过 10 天——死者复活也救不回来了';
    else if (tooLateTurn) out.blocked = '已经过了那个回合——回生术只能救刚死的（5 环死者复活仍在时限内）';
  }
  return out;
};
/** **复生手段的人话标签**（`gr180` 用户：「有多个法术可复活时，应该让玩家选择用哪一种复活：
    卷轴or法术？法术多少环？卷轴死者复生or复生术」）——UI 按钮/选择器/DM 上下文**共用同一份措辞**，
    免得三处各写一版（"回生术（卷轴）"/"卷轴·回生术"/"复活卷轴"）玩家对不上号。
    `{spell, name, level, via, casterId|scrollId}`（= `OD.canRevive().options[i]`）+ 队伍数组。 */
OD.reviveOptionLabel = function (o, party) {
  const op = o || {};
  const sp = OD.gateSpellOf ? (OD.gateSpellOf(op.spell) || {}) : {};
  const name = op.name || sp.name || op.spell || '复生';
  const lv = op.level || sp.level || 1;
  if (op.via === 'scroll') return name + ' · 卷轴（消耗 1 张）';
  const who = ((party || []).find(x => x && x.id === op.casterId) || {}).name || '施法者';
  return name + ' · 法术（' + lv + ' 环法术位 · ' + who + '）';
};
/** 某个区域**所属大区域**（沿 `parent` 上溯到顶；没有 parent / 脏数据成环 ⇒ 返回自己）。
    与 `regionGraph` 里的同名闭包**同一口径**——那里是布局用的局部实现（不动它，改布局风险大），
    这里给规则/面板复用（`gr182` 用户：「面板列出能开的锁**只能是同一个大区域下的**」）。 */
OD.regionRootOf = function (s, campaign, id) {
  const regs = OD.allRegions(s, campaign) || [];
  const byId = {};
  regs.forEach(r => { if (r && r.id) byId[r.id] = r; });
  let cur = String(id == null ? '' : id), hops = 0;
  const walked = {};
  while (cur && hops++ < 64 && !walked[cur]) {
    walked[cur] = 1;
    const r = byId[cur];
    const p = r && r.parent ? r.parent : '';
    if (!p || p === cur || !byId[p]) break;
    cur = p;
  }
  return cur;
};
/** **哪些锁着的区域能用这个法术开**（`gr180` 用户 E2：「有法术，没处放。点开区域节点，没提示能释放；
    冒险列表点敲击术，也没提示附近有什么区域点能敲/锁」）——面板的数据装配**放规则层**（可测、零 DOM）。
    返回 `[{ id, name, level, kind, dc, hardness, hint, reason, ways:[…], others:[标签] }]`；
    `ways` 只含 **kind:'spell'** 的路（每条带 `usable/via/who/spellName/level`，见 `regionGateState`）。
    `spellId` 给了 ⇒ 只留"这个法术确实是一条路"的门；不给 ⇒ 列出**全部**锁着的门（"附近有什么锁"）。
    ⚠ 区域集合用 `OD.allRegions`（档案 ∪ 运行时 ∪ 当前书），与区域图同一个真源。
    `gr182` 用户：「面板列出能开的锁……**只能是同一个大区域下的**，其他不行」——
    施法得**在场**：站在城堡区却列出码头区的锁，既点不了（人不在那儿）又提前剧透。
    ⇒ 默认只留**玩家当前所在大区域**（`parent` 上溯到顶）里的锁。两条兜底（不静默清空列表）：
      ① 书里**没有层级数据**（谁都没写 `parent`）⇒ **不过滤**（与区域图的 `hasHier` 同一条口径：没有"大区域"这回事）；
      ② 玩家所在区域解析不出大区域（老档/别书）⇒ 也**不过滤**。
    `opts.allAreas === true` = 关掉过滤（世界地图/测试用）。 */
OD.gateLockedRegions = function (s, campaign, spellId, opts) {
  const st = s || {};
  const o = opts || {};
  const out = [];
  const regs = OD.allRegions(st, campaign) || [];
  const hasHier = regs.some(r => r && r.parent && r.parent !== r.id && regs.some(x => x && x.id === r.parent));
  const myRoot = (o.allAreas || !hasHier) ? '' : OD.regionRootOf(st, campaign, st.regionId);
  const rootOk = !!(myRoot && regs.some(r => r && r.id === myRoot));
  regs.forEach(reg => {
    if (!reg || !reg.id) return;
    if (rootOk && OD.regionRootOf(st, campaign, reg.id) !== myRoot) return;   // 只在同一大区域里找
    const gs = OD.regionGateState(reg, st, campaign);
    if (gs.unlocked) return;
    const ways = gs.canTry.filter(x => x.kind === 'spell');
    if (spellId && !ways.some(x => x.spell === spellId)) return;
    out.push({
      id: reg.id, name: reg.name || reg.id, level: reg.level || 1,
      kind: gs.kind, dc: gs.dc, hardness: gs.hardness, hint: gs.hint, reason: gs.reason,
      ways: ways, others: gs.canTry.filter(x => x.kind !== 'spell').map(x => x.label)
    });
  });
  return out;
};
/** 死者交谈的**提示词**（用户 `gr175`：真 LLM + 专用提示词文件 `prompts/死者交谈.txt`）。
    拿不到生成物 `OD.PROMPTS`（测试桩/老产物）时退回内置兜底，保证功能不空。 */
OD.DEAD_TALK_FALLBACK = [
  '你是一具被赋予虚假生命的尸体（5e 三环法术「死者交谈」）。',
  '规则：① 只用短句、气若游丝、口语碎片；② **只回答你生前知道的事**，资料里没有的就说不知道/答非所问/重复临终片段，',
  '**绝不编造剧情事实**；③ 未来与他人内心一律不清楚；④ 每次 1~3 句，可带一点尸体状态的描写；',
  '⑤ 不主动提问、不改变世界状态；⑥ 不承认自己是模型。'
].join('\n');
OD.deadTalkPromptText = function () {
  const p = (OD.PROMPTS || []).filter(x => x && /死者交谈/.test(String(x.file || '')))[0];
  return (p && String(p.content || '').trim()) || OD.DEAD_TALK_FALLBACK;
};
/** 死者交谈的 messages 装配（纯函数可测）：死者资料 + 已问过的问答 + 本轮问题。
    ⚠ 不进 DM 合并（子请求）⇒ **不消耗回合**，1 回合窗口由 game.js 按 `s.turn` 管。 */
OD.deadTalkMessages = function (n, s, qa, question) {
  const npc = n || {};
  const facts = [
    '姓名／称呼：' + (npc.name || '无名'),
    /* 2026-09-30 `gr188`（用户 H3）：「死者交谈对怪物尸体只对人，需要把龙/夺心魔的尸体也开放」
       ⇒ 尸体资料里**必须写明种类**，否则模型会把龙/夺心魔当成人类口吻演。 */
    '种族／种类：' + (npc.monsterName || npc.race || (npc.monster ? '怪物' : '类人')),
    '身份：' + (npc.role || '—'),
    '所属：' + (npc.faction || '中立'),
    '生前描述：' + (npc.desc || '—'),
    '他知道的秘密：' + (npc.secret || '（无）'),
    '他的故事：' + (npc.story || '（无）'),
    '死因：' + (npc.deathCause || '（不明）')
  ].join('\n');
  /* 非类人尸体的口吻提示（H3）：龙的喉音/夺心魔的异种心智——别让它"像人一样健谈"。 */
  const beastNote = (npc.monster || npc.beast)
    ? '\n【这是一具**非类人**生物的尸体】不要用人类的腔调与道德感；语言破碎、本能化——' +
      '龙更多是低吼、威压与远古傲慢；夺心魔/异怪的心智异于常人，句子短、逻辑跳跃、对"人类的情感"迟钝。'
    : '';
  const hist = (qa || []).map(x => '问：' + x.q + '\n答：' + x.a).join('\n');
  return [
    { role: 'system', content: OD.deadTalkPromptText() },
    { role: 'user', content: '【尸体资料】\n' + facts + beastNote + (hist ? '\n\n【已经问过的】\n' + hist : '') +
      '\n\n【玩家这次问】' + String(question || '') }
  ];
};
OD.castNarrative = function (s, opts) {
  const o = opts || {};
  const sp = OD.gateSpellOf(o.spell);
  if (!s) return { ok: false, reason: '没有进行中的会话' };
  if (!sp) return { ok: false, reason: '不认识的叙事法术「' + String(o.spell || '') + '」' };
  const use = OD.gateSpellUsable(s, sp);
  const party = s.party || [];
  let caster = o.casterId ? party.find(p => p.id === o.casterId) : (use && use.who);
  if (!caster && use && use.via === 'scroll') caster = null;
  const via = o.via || (use ? use.via : '');
  if (via !== 'scroll' && !caster) return { ok: false, reason: '队伍里没人会「' + sp.name + '」' };
  if (via === 'scroll' && !OD.gateSpellUsable(s, sp)) return { ok: false, reason: '没有「' + sp.name + '」卷轴' };
  const ritual = !!(o.ritual || sp.ritual);
  let slot = null;
  if (via === 'scroll') {
    const sid = o.scrollId || sp.scroll;
    const has = (s.inventory || []).some(i => (typeof i === 'object' ? i.id : i) === sid);
    if (!has) return { ok: false, reason: '背包里没有「' + sp.name + '」卷轴（' + sid + '）' };
  } else if (!ritual && !caster.unlimitedSpells) {
    slot = Math.max(1, Math.round(Number(o.slotLevel) || sp.level || 1));
    const cur = (caster.spellSlots || {})[slot] || 0;
    if (!cur) return { ok: false, reason: (caster.name || '该角色') + ' 的 ' + slot + ' 环法术位已经用光' };
  }
  return {
    ok: true, reason: '',
    caster: caster ? { id: caster.id, name: caster.name, cls: caster.cls || '' } : null,
    spell: { id: sp.id, name: sp.name, level: sp.level, ritual: !!sp.ritual },
    via: via, ritual: ritual,
    spend: {
      slot: slot, scroll: via === 'scroll' ? (o.scrollId || sp.scroll) : null,
      turns: 1, merge: 1,
      /* 仪式法术**不耗法术位**、仍占整回合（用户："施法本身就是具有回合的一个标志"） */
      ritual: ritual && slot == null
    },
    effect: { target: o.target || '', note: o.note || '' }
  };
};
/** **这道门现在的状态**（唯一真源，`regionUnlockState` 只是它的一个调用者）：
    返回 `{ has, kind, hint, dc, hardness, unlocked, reason, met:[…], canTry:[…] }`
    · `unlocked`：`s.gateOpened[reg.id]` 已记（法术/强行突破/剧情成功过），或任一条**条件类**路已满足；
    · `canTry`：当前**能尝试**的手段（含已满足的条件类路）——UI/DM 靠它告诉玩家"这扇门怎么开"；
    · `kind === "hard"`：**不许硬碰**（reason 明说"剧情硬锁"，DM 提示词也要照此措辞）。 */
OD.regionGateState = function (reg, s, campaign) {
  const g = OD.gateOf(reg);
  const out = { has: g.has, kind: g.kind, hint: g.hint, dc: g.dc, hardness: g.hardness,
    unlocked: false, reason: '', met: [], canTry: [] };
  if (!g.has) { out.unlocked = true; out.reason = '无锁'; return out; }
  const st = s || {};
  const inv = (st.inventory || []).map(i => (typeof i === 'object' ? i.id : i));
  const itemName = id => { const it = OD.findItem ? OD.findItem(id) : null; if (it) return it.name; const q = ((campaign && campaign.questItems) || []).find(x => x && x.id === id); return (q && q.name) || id; };
  const encName = id => { const list = ((campaign && campaign.encounters) || (st.campaignInfo && st.campaignInfo.encounters) || []); const e = list.find(x => x.id === id); return e ? e.label : id; };
  const npcName = id => { const n = (st.npcs || []).find(x => x.id === id); return n ? n.name : id; };
  OD.gateWaysOf(reg).forEach(w => {
    if (w.kind === 'item') {
      if (inv.indexOf(w.item) !== -1) out.met.push({ kind: 'item', label: w.label || '用「' + itemName(w.item) + '」' });
      else out.canTry.push({ kind: 'item', item: w.item, label: w.label || '找到「' + itemName(w.item) + '」' });
      return;
    }
    if (w.kind === 'clue') {
      if ((st.unlockedEntries || []).indexOf(w.clue) !== -1) out.met.push({ kind: 'clue', label: w.label || '已知线索' });
      else out.canTry.push({ kind: 'clue', clue: w.clue, label: w.label || '先查到相关线索' });
      return;
    }
    if (w.kind === 'battle') {
      if ((st.clearedEncounters || []).indexOf(w.enc) !== -1) out.met.push({ kind: 'battle', label: w.label || '已通过「' + encName(w.enc) + '」' });
      else out.canTry.push({ kind: 'battle', enc: w.enc, label: w.label || '需击败「' + encName(w.enc) + '」' });
      return;
    }
    if (w.kind === 'kill') {
      if ((st.npcs || []).some(n => n.id === w.npc && n.status === 'dead')) out.met.push({ kind: 'kill', label: w.label || '「' + npcName(w.npc) + '」已倒下' });
      else out.canTry.push({ kind: 'kill', npc: w.npc, label: w.label || '需「' + npcName(w.npc) + '」倒下' });
      return;
    }
    if (w.kind === 'spell') {
      const sp = OD.gateSpellOf(w.spell);
      if (!sp) { out.canTry.push({ kind: 'spell', spell: w.spell, label: w.label || '需要法术「' + w.spell + '」（**数据缺失**）' }); return; }
      const use = OD.gateSpellUsable(st, sp);
      out.canTry.push({
        kind: 'spell', spell: sp.id, spellName: sp.name, level: sp.level,
        via: use ? use.via : '', who: use && use.who ? use.who.name : '',
        usable: !!use,
        label: w.label || (use
          ? (use.via === 'scroll' ? '用「' + sp.name + '」卷轴' : use.who.name + ' 施放「' + sp.name + '」')
          : '需要「' + sp.name + '」（队伍里没人会、也没有卷轴）')
      });
      return;
    }
    if (w.kind === 'story') { out.canTry.push({ kind: 'story', dc: Number(w.dc) || 0, label: w.label || '想办法硬闯 / 用别的叙事手段（DM 裁决）' }); return; }
    if (w.kind === 'force') { out.canTry.push({ kind: 'force', dc: g.dc, hardness: g.hardness, label: w.label || '强行突破' }); return; }
  });
  const opened = !!(st.gateOpened && st.gateOpened[reg && reg.id]);
  out.unlocked = opened || out.met.length > 0;
  if (out.unlocked) { out.reason = '已解锁'; return out; }
  const hint = g.hint || '（没有写明开法）';
  if (g.kind === 'hard') {
    out.reason = hint + '（剧情硬锁：' + (g.chapter ? '需第 ' + g.chapter + ' 章的剧情推进' : '需剧情推进') + '，不能硬闯）';
    return out;
  }
  out.reason = hint + '（可尝试：' + out.canTry.map(x => x.label).join('、') + '）';
  return out;
};
/** 门被打开 ⇒ 记账（`s.unlockedRegions` 是**唯一**的"能不能去"真源，门只是它的一种来路）。
    `info` = `{ how:'spell'|'force'|'story'|'item'|'clue'|'battle'|'kill', by, spell, roll, dc, note }` */
OD.openGate = function (s, reg, info) {
  if (!s || !reg || !reg.id) return false;
  const i = info || {};
  s.unlockedRegions = s.unlockedRegions || [];
  if (s.unlockedRegions.indexOf(reg.id) === -1) s.unlockedRegions.push(reg.id);
  s.gateOpened = s.gateOpened || {};
  s.gateOpened[reg.id] = { how: i.how || 'story', by: i.by || '', spell: i.spell || '',
    roll: i.roll == null ? null : i.roll, dc: i.dc == null ? null : i.dc, note: i.note || '', at: Date.now() };
  return true;
};
/** 地点的**当章描述**（从词条表里按 regionId 取 `chapterNotes`；DM 上下文/区域面板用） */
OD.regionDescFor = function (entries, regionId, chapter) {
  const e = (entries || []).find(x => x && x.id === regionId && x.type === 'region');
  if (!e) return '';
  return OD.regionDescAt({ chapterNotes: e.chapterNotes, desc: e.content }, chapter);
};
/** 当章简报（DM 上下文的「本章」块：标题/目标/节奏/容量），没有章节表返回 null */
OD.chapterBrief = function (book, n) {
  const ch = OD.chapterAt(book, n);
  if (!ch) return null;
  return {
    index: ch.index, title: ch.title || ('第 ' + ch.index + ' 章'), goal: ch.goal || '',
    levelRange: ch.levelRange || '', beats: (ch.beats || []).slice(0, 6),
    clues: ((ch.clues) || []).length, encounters: ((ch.encounters) || []).length,
    regions: ((ch.regions) || []).length
  };
};

/** 章节推进门槛（2026-09-26 用户第 11 项）：**DM 同意 + 本章事务全清** 才能进下一章。
    这里只判「本章事务全清」这一半：本章所有**带 id 的遭遇**都已通关（`s.clearedEncounters`）。
    「DM 同意」那一半由 DM 响应的 `chapterAdvance` 提供（`applyDmResponse` 里两半都满足才推进）。
    返回 `{ ready, total, cleared, reason }`。 */
OD.chapterAdvanceReady = function (s, campaign) {
  try {
    const ch = OD.sessionChapter(s);
    const book = (OD.store && OD.store.findBook) ? OD.store.findBook(s && (s.worldbook || s.script)) : null;
    const c = book ? OD.chapterAt(book, ch) : null;
    const list = ((c && c.encounters) || []).filter(e => e && e.id);
    if (!list.length) return { ready: true, total: 0, cleared: 0, reason: '本章没有可追踪的遭遇' };
    const done = new Set(((s && s.clearedEncounters) || []).map(String));
    const isDone = e => { const id = String(e.id); return done.has(id) || done.has('enc-' + id) || done.has('enc-' + id.replace(/^enc-/, '')); };
    const cleared = list.filter(isDone).length;
    return { ready: cleared >= list.length, total: list.length, cleared: cleared,
      reason: cleared >= list.length ? '本章遭遇已全部清空' : ('本章还有 ' + (list.length - cleared) + ' 场遭遇没打') };
  } catch (e) { return { ready: false, total: 0, cleared: 0, reason: '无法判定本章进度' }; }
};

/* ---------------- 章节包 → 词条派生 + 剧本注册（2026-09-24 深水城四章导入） ----------------
   口径（**单一权威，不落两份数据**）：章节包 `{ script, regions[], npcs[], chapters[], items[] }` 是权威，
   `llm.entries`（既有词条管线：建团 / DM 注入 / 区域图 / 名册 / NPC 提取）一律**在这里派生**——
   否则"改了一处、另一处漂"是必然（本项目已有 `regionRoster` 等派生索引的先例）。
   词条上额外带 `chapters` / `chapterNotes` / `alias`，供**线索按章门控**消费（下一步）。
   ⚠ `regionRoster`/`extractScriptNpcs` 等仍读 `type:'region'|'npc'` 词条 ⇒ 派生后**零改动接入**。
   ⚠ 遭遇词条 id **去掉 `enc-` 前缀**：建团会再加一次（`enc-` + id），于是运行时 id 恰好回到
     `enc-alley-spring` 这种可读原值，区域 `unlockRef` 也照这个写。 */
OD.chapterEntryBase = function (o) {
  return Object.assign({ priority: 'trigger', type: '', keywords: [], forceWith: [], tags: [],
    excludeRecursion: false, preventRecursion: false }, o);
};
/** NPC 词条正文 = 描述 + 【秘密】/【想要】/【拒绝】——**把 RP 钩子写进 DM 看得见的正文**
    （用户 2026-09-24：「没有 RP 感」是和"线索暴露太快"并列的两大病根之一）。 */
OD.npcContentOf = function (n) {
  if (!n) return '';
  let s = String(n.desc || '');
  if (n.secret) s += '\n【秘密】' + n.secret;
  if (n.wants) s += '\n【想要】' + n.wants;
  if (n.refuses) s += '\n【拒绝】' + n.refuses;
  return s;
};
OD.chapterEntries = function (pack) {
  const out = [];
  if (!pack) return out;
  const chs = pack.chapters || [];
  (pack.regions || []).forEach(r => {
    if (!r || !r.id) return;
    out.push(OD.chapterEntryBase({ id: r.id, name: r.name, priority: 'constant', type: 'region',
      /* ⚠ 2026-09-25：派生层是**唯一**进游戏的通道——生成物里加了字段就必须在这里搬一次，
         否则"加了 parent/distance"在游戏里完全不生效（本章节化数据是实体表，词条是派生）。
         `distance` = 抵达消耗权重，`parent` = 大区域归属（布局 + 消耗都读它）。 */
      region: { level: r.level || 1, kind: r.kind || '', from: r.from || '',
        links: (r.links || []).slice(0, 4), unlockType: r.unlockType || '', unlockRef: r.unlockRef || '',
        unlockNote: r.unlockNote || '', distance: r.distance || 0, parent: r.parent || '',
        /* ⚠ 2026-09-28 `gr166`：`gate`（硬/软锁 + 刚毅等级 + 开法）**必须在这里搬一次**——
           派生层是唯一进游戏的通道，漏搬 = 生成物里写了也不生效（parent/distance 已踩过这个坑）。 */
        gate: r.gate || null },
      chapters: (r.chapters || []).slice(), chapterNotes: Object.assign({}, r.chapterNotes || {}),
      alias: (r.alias || []).slice(), content: r.desc || '' }));
  });
  (pack.npcs || []).forEach(n => {
    if (!n || !n.id) return;
    out.push(OD.chapterEntryBase({ id: n.id, name: n.name, type: 'npc',
      keywords: [n.name].concat((n.alias || []).slice(0, 4)),
      npc: { role: n.role || '', region: n.region || '', level: n.level || 1, xp: n.xp || 0,
        cr: n.cr, faction: n.faction || '中立', size: n.size || 'Medium', ac: n.ac, hp: n.hp,
        attackBonus: n.attackBonus, damageDice: n.damageDice, damageBonus: n.damageBonus || 0,
        merchant: n.merchant || '', actions: n.actions || [], spells: n.spells || [],
        inventory: n.inventory || [], wants: n.wants || '', refuses: n.refuses || '' },
      chapters: (n.chapters || []).slice(), alias: (n.alias || []).slice(),
      content: OD.npcContentOf(n) }));
  });
  chs.forEach(ch => {
    const cn = ch ? ch.index : 0;
    (ch && ch.clues || []).forEach(c => {
      if (!c || !c.id) return;
      out.push(OD.chapterEntryBase({ id: c.id, name: c.name, keywords: (c.keywords || []).slice(0, 8),
        tags: ['clue'], chapters: [cn],
        content: String(c.content || '') + (c.howToGet ? '\n【获得方式】' + c.howToGet : '') }));
    });
    (ch && ch.encounters || []).forEach(e => {
      if (!e || !e.id) return;
      const en = (e.enemies || []).filter(x => x && x.type);
      if (!en.length) return;
      out.push(OD.chapterEntryBase({ id: String(e.id).replace(/^enc-/, ''), name: e.label || e.id,
        type: 'monster', keywords: (e.trigger || []).slice(0, 6), region: e.region || '',
        chapters: [cn], season: e.season || '',
        monster: { type: en[0].type, count: en.reduce((a, x) => a + (+x.count || 1), 0),
          cr: e.cr, enemies: en },
        content: e.note || '' }));
    });
  });
  (pack.items || []).forEach(it => {
    if (!it || !it.id) return;
    const e = OD.chapterEntryBase({ id: it.id, name: it.name, type: 'item',
      keywords: it.keywords || [it.name], tags: it.itemId ? [] : ['clue'], content: it.desc || '' });
    if (it.itemId) e.item = { itemId: it.itemId, questId: it.questId || 'q-main' };
    out.push(e);
  });
  return out;
};
/** 注册章节化剧本：把章节包挂成可建团的剧本（`OD.SCRIPTS` 内置层），章节表**原样保留**给
    章节模型 / `verifyChapters` / 线索门控读。返回剧本对象。 */
OD.registerChapterScript = function (pack) {
  const s = (pack && pack.script) || {};
  if (!s.id || !s.name) throw new Error('registerChapterScript：pack.script 需要 id + name');
  const script = {
    id: s.id, name: s.name, description: s.description || s.goal || '', modes: ['llm'],
    worldbook: s.worldbook || '',
    scene: { gridWidth: 14, gridHeight: 9, obstacles: [], spawns: [] },
    regions: (pack.regions || []).slice(), npcs: (pack.npcs || []).slice(), chapters: (pack.chapters || []).slice(),
    llm: { worldview: s.worldview || '', opening: s.opening || '', goal: s.goal || '',
      endCondition: s.endCondition || '', style: s.style || '', extra: s.extra || '', scanDepth: s.scanDepth || 4,
      dmRules: { useDefault: true, extra: [] }, pool: [], entries: OD.chapterEntries(pack) }
  };
  OD.SCRIPTS.push(script);
  return script;
};
/** 章节校验器（导入产物与手写剧本都跑它）——返回 `{ ok, errors[], warnings[] }`：
    E1 **实体表里同一 id 出现两次**（真正的重复定义：导入时复制粘贴没合并成一条）
    E2 悬空引用：章引用 / 实体 region / 遭遇 region 指向不存在的 id
    E3 孤儿实体：既没 `chapters` 标记、也没被任何章引用
    W1 跨章地点没写 chapterNotes（提示"是不是该区分版本"，**不是错误**——不是所有地点都会变）
    ⚠ 2026-09-24 自打脸记录：第一版把"同一 id 出现在两章"当成 E1 报错——
       而**那正是章节化要的模式**（同一实体被多章**引用**）。当时对抽取产物报了 45 条假错误，
       被新写的测试当场抓住。⇒ E1 只看**实体表内的重复 id**，不看章引用次数。 */
OD.verifyChapters = function (book) {
  const errors = [], warnings = [];
  if (!book) return { ok: true, errors, warnings };
  const chapters = OD.chaptersOf(book);
  const dupIds = (arr, label) => {
    const seen = new Set();
    (arr || []).forEach(x => {
      if (!x || !x.id) return;
      if (seen.has(x.id)) errors.push('E1 ' + label + ' id 重复定义：' + x.id + '（同一实体只该有一条 + chapters 标记）');
      seen.add(x.id);
    });
  };
  dupIds(book.regions, '地点');
  dupIds(book.npcs, '人物');
  const rid = new Set((book.regions || []).map(r => r.id));
  const nid = new Set((book.npcs || []).map(n => n.id));
  const usedR = new Set(), usedN = new Set();
  chapters.forEach(ch => {
    if (!ch || ch.index == null) { errors.push('E0 章节缺少 index'); return; }
    (ch.regions || []).forEach(id => {
      if (!rid.has(id)) errors.push('E2 第' + ch.index + '章引用了不存在的地点：' + id);
      else usedR.add(id);   // 多章引用同一个 id = **正常**（这正是章节化的目的）
    });
    (ch.npcs || []).forEach(id => {
      if (!nid.has(id)) errors.push('E2 第' + ch.index + '章引用了不存在的人物：' + id);
      else usedN.add(id);
    });
    (ch.encounters || []).forEach(e => {
      if (e && e.region && !rid.has(e.region)) errors.push('E2 第' + ch.index + '章遭遇 ' + (e.id || e.label) + ' 的 region 不存在：' + e.region);
      if (e && e.region) usedR.add(e.region);
    });
    (ch.clues || []).forEach(c => ((c && c.npcs) || []).forEach(id => {
      if (!nid.has(id)) errors.push('E2 第' + ch.index + '章线索 ' + (c.id || c.name) + ' 指向不存在的人物：' + id);
    }));
  });
  (book.regions || []).forEach(r => {
    if (!usedR.has(r.id) && !(r.chapters || []).length) errors.push('E3 孤儿地点（没有任何章用到）：' + r.id);
    if ((r.chapters || []).length > 1 && !Object.keys(r.chapterNotes || {}).length) {
      warnings.push('W1 地点 ' + r.id + ' 跨 ' + r.chapters.length + ' 章但没写 chapterNotes（若有变化请补，否则各章描述相同）');
    }
  });
  (book.npcs || []).forEach(n => {
    if (!usedN.has(n.id) && !(n.chapters || []).length) errors.push('E3 孤儿人物（没有任何章用到）：' + n.id);
    if (n.region && !rid.has(n.region)) errors.push('E2 人物 ' + n.id + ' 的 region 不存在：' + n.region);
  });
  /* ---- E4 / W2：**大区域-子区域的路网连通性**（2026-09-26 用户要求）----
     用户原话：「孤立区域**必须在数据层面（LLM 生成层面）**和同大区域下的子区域相连」。
     为什么是硬要求：两层图里"本地层（当前区域）"**只画子区域**，一个没有同父边的子区域
     在图上就是一个孤零零的点（实测修表前有 3 个：科拉特塔楼/龙之金库/粉红呋噜剧院）。
       · **E4**（错误）：子区域在**同父**范围内**一条边都没有** ⇒ 数据必须修（别靠 UI 兜）。
       · **W2**（提醒）：片区在本地层**裂成多块**（有块不连到父区域）——这未必是错：
         模组里"从别的区进来"的小网络（实测：姗娜萨公会藏身处←喷鱼咕馆从**下水道**进、
         深水港←海洋少女游艺团船队从**雾岸**进）本来就该是一块独立的"入口组"，
         图上用「入口」角标表达即可 ⇒ 只提醒、不拦。 */
  const regList = book.regions || [];
  const keyOf = id => {
    const r = regList.find(x => x && x.id === id);
    return (r && r.parent && rid.has(r.parent) && r.parent !== id) ? r.parent : id;
  };
  const sameAdj = {};
  regList.forEach(r => { if (r && r.id) sameAdj[r.id] = []; });
  const addSame = (a, b) => {
    if (!a || !b || a === b || !sameAdj[a] || !sameAdj[b]) return;
    if (keyOf(a) !== keyOf(b)) return;                       // 跨父的边不算（那是世界层的事）
    if (sameAdj[a].indexOf(b) === -1) sameAdj[a].push(b);
    if (sameAdj[b].indexOf(a) === -1) sameAdj[b].push(a);
  };
  regList.forEach(r => {
    if (!r || !r.id) return;
    if (r.from) addSame(r.id, r.from);
    (r.links || []).forEach(o => addSame(r.id, o));
  });
  regList.forEach(r => {
    if (!r || !r.id) return;
    if (keyOf(r.id) === r.id) return;                        // 大区域自己不需要同父边
    if (!sameAdj[r.id].length) errors.push('E4 孤立子区域（同片区里一条路都没有）：' + r.id);
  });
  const byKey = {};
  regList.forEach(r => { if (r && r.id) (byKey[keyOf(r.id)] = byKey[keyOf(r.id)] || []).push(r.id); });
  Object.keys(byKey).forEach(k => {
    const ids = byKey[k];
    if (ids.length < 2) return;
    const seen2 = new Set(), comps = [];
    ids.forEach(id => {
      if (seen2.has(id)) return;
      const q = [id], comp = []; seen2.add(id);
      while (q.length) {
        const cur = q.pop(); comp.push(cur);
        (sameAdj[cur] || []).forEach(n => { if (ids.indexOf(n) >= 0 && !seen2.has(n)) { seen2.add(n); q.push(n); } });
      }
      comps.push(comp);
    });
    if (comps.length > 1) {
      warnings.push('W2 片区 ' + k + ' 在本地层裂成 ' + comps.length + ' 块（不是错——多半是"从别的区进来的入口组"）：' +
        comps.map(c => '[' + c.join('+') + ']').join(' '));
    }
  });
  /* ---- E5 / W3：**大区域必须有子区域**（2026-09-26 用户第 5/6 项）----
     用户原话：「不允许大区域没有子区域的情况，这需要从提示词层面 + 额外校验。如果一定是某个独立区域，
     且必为大区域，那么它的子区域（默认抵达）有且只有一个」；另「杜拉克的卧室/餐厅/召唤室/法杖展示区
     这种被当成了大区域」= 区域定义泛滥。
     口径：**只有存在层级时（书里有人写了 parent）才判**——整本单层的书没有"大区域"概念，不适用。
       · W3（提醒）：自己不是子区域、又没有子区域 ⇒ 要么挂到某个大区域下，要么给它一个
         `arrival:true` 的默认抵达子区域。内置深水城实测 5 个（传送门/下水道/旧塔/法院/守卫站）。 */
  const cs = OD.regionChildStats(regList);
  if (cs.hasHier && cs.childless.length) {
    warnings.push('W3 ' + cs.childless.length + ' 个大区域没有子区域（应挂到某个大区域下，或给它一个 arrival:true 的默认抵达子区域）：' +
      cs.childless.map(r => r.id + '（' + (r.name || '') + '）').join('、'));
  }
  /* ---- E7：**地点必须至少有一条连线**（2026-10-19 用户：「不能允许节点没有任何点连接」）----
     判据 = **全图度数**（from / links / 被别人指向 —— 三个方向都算；只看出边会把"所有路的起点"误报）。
     度数为 0 ⇒ 不管在世界层还是本地层都必然是孤点。视图层只会画一条红色"未接线"告警虚线兜底，
     那是提示、不是修好——数据必须补 from 或 links。 */
  (function isolatedRegions() {
    /* 单点书（只有 1 个地点）没有"连线"可言，不适用（否则一本单页剧本会被这条卡死）。 */
    if (regList.filter(r => r && r.id).length < 2) return;
    const deg = {};
    regList.forEach(r => { if (r && r.id) deg[r.id] = 0; });
    const bump = (a, b) => { if (!a || !b || a === b || deg[a] == null || deg[b] == null) return; deg[a]++; deg[b]++; };
    regList.forEach(r => {
      if (!r || !r.id) return;
      bump(r.id, r.from);
      (r.links || []).forEach(o => bump(r.id, o));
    });
    Object.keys(deg).forEach(id => { if (!deg[id]) errors.push('E7 地点没有任何连线（from/links 都为空，图上必然是孤点）：' + id); });
  })();
  /* ---- E6 / W4：**门（锁定区域）必须有法可解**（2026-09-28 `gr166` 用户第 4 条）----
     用户原话：「不只是门，要确保**所有锁定区域有法可解**，这很重要」。
     判据唯一真源 = `OD.gateSolvable`（软锁天然有"强行突破"那条；硬锁必须把剧情条件写全）；
     这里把书里的实体表当 `known`，连**引用目标存不存在**一起验——悬空 ref = 玩家永远开不了。
       · **E6**（错误）：一条可行的路都没有（死锁）/ 某条路引用了不存在的东西；
       · **W4**（提醒）：法术门引用的法术**既不在车卡法术库、也没有卷轴物品** ⇒ 这个开法玩家拿不到。
         ⚠ 判据必须是 `OD.spellInCharLib`（车卡法术库 = `OD.SPELLS`）——**不能用 `OD.SKILLS`**：
         那是战斗技能表，敲击术/秘法锁这类叙事法术本来就没有战斗条目 ⇒ 会**永久误报**
         （2026-09-30 `gr189` 修的就是这个：真书两条 W4 是假的，敲击术早在 `gr175` 就回车卡库了）。
         当时还有第二个原因：`verify-chapters.js` 没 require `scrolls.js` ⇒ `findItem('scroll-knock')` 恒假。 */
  const clueIds = new Set(), encIds = new Set(), itemIds = new Set();
  chapters.forEach(ch => {
    if (!ch) return;
    ((ch.clues) || []).forEach(c => { if (c && c.id) clueIds.add(c.id); });
    ((ch.encounters) || []).forEach(e => { if (e && e.id) encIds.add('enc-' + String(e.id).replace(/^enc-/, '')); });
  });
  ((book.items) || []).forEach(it => { if (it && it.id) itemIds.add(it.id); });
  const knownG = { items: itemIds, clues: clueIds, npcs: nid, encs: encIds };
  regList.forEach(r => {
    if (!r || !r.id) return;
    const g = OD.gateOf(r);
    if (!g.has) return;
    const st = OD.gateSolvable(r, knownG);
    if (!st.ok) errors.push('E6 锁定区域**无解**（永远进不去）：' + r.id + '（' + st.why + '）');
    if (g.kind === 'hard' && !(r.gate && String(r.gate.hint || '').length)) {
      warnings.push('W4 硬锁 ' + r.id + ' 没写 gate.hint（DM/玩家不知道要等什么剧情）');
    }
    g.ways.forEach(w => {
      if (w.kind !== 'spell') return;
      const sp = OD.gateSpellOf(w.spell);
      if (!sp) return;
      const inLib = OD.spellInCharLib(sp.id);   // 2026-09-30 gr189：车卡法术库（不是 OD.SKILLS 战斗技能表）
      const scrollOk = !!(sp.scroll && OD.findItem(sp.scroll));
      if (!inLib && !scrollOk) warnings.push('W4 ' + r.id + ' 的法术门引用「' + sp.name +
        '」：**不在车卡法术库、也没有卷轴物品** ⇒ 玩家目前拿不到这个开法（补 gen-spells 或补卷轴）');
    });
  });
  return { ok: !errors.length, errors, warnings };
};

/** 源剧本文本 → **分段**（2026-09-26 `gr129`，用户：「区域明显减少太多，子区域不见了（比如法院、酒馆）；
    NPC 为什么也大量减少了（主线剧情该有的都没识别）？」）。
    根因：`buildSourceBlock` 是"**一次**投喂、装不下就截断"——深水城模组原文 **21.3 万字**，
    默认预算 3 万字 ⇒ 模型**只看得到开头一两章**，剩下的地点/人物它根本没见到（不是它偷懒）。
    ⇒ 改成"**切成多段、一段一段认**"（用户口径：不惜 token，要的是全）：
      · 章为最小单位打包，每段 ≤ `budget`（缺省 `OD.SRC_CHUNK_DEFAULT`）；
      · 单章超预算 ⇒ 该段只放这一章的**前 budget 字**并标 `cut:true`（如实报告，不静默）；
      · 返回 `[{ title, text, chars, used:[{id,title,chars,cut}], cut }]`，段内章号**按段内顺序重编**。 */
OD.SRC_CHUNK_DEFAULT = 24000;
/* 2026-09-26 用户第 11 项：DM 上下文里**只注入当前这一章**的源文本（折中版）的字符上限——
   「单次约 1.5~3 万字；前缀稳定的话还能吃模型的上下文缓存折扣」。
   ⚠ 章节门控不破：只发本章，DM 看不到后面的真相（`s.chapterText` 由 `OD.session.loadChapterText` 按章填充）。 */
OD.CHAPTER_TEXT_MAX = 30000;
OD.buildSourceChunks = function (chapters, opts) {
  const o = opts || {};
  const budget = Math.max(1000, Math.round(o.budget || OD.SRC_CHUNK_DEFAULT));
  const list = (chapters || []).filter(c => c && c.id && String(c.text || '').trim());
  let use = Array.isArray(o.useIds) && o.useIds.length ? list.filter(c => o.useIds.indexOf(c.id) !== -1) : list;
  /* ⚠ 2026-09-26（`gr138`）**勾选一条都对不上 ⇒ 回落到全部**，并标 `stale`。
     真机症状：用户「**我全不勾 全勾都试了**」，可弹层**永远**是「第 1/1 段」——
     因为 `useIds` 里存的是**上一次那个后端/那一本书的章 id**（换后端、换书、重新导入之后 id 全变了）
     ⇒ `list.filter(...)` 得空 ⇒ `use.length === 0` ⇒ **整本书被静默清空成"1 段"**，
     而面板上明明列着 8 章。**宁可多发几章，也绝不能因为一个过期的勾选把整本书丢掉。** */
  let stale = false;
  if (!use.length && list.length) { use = list.slice(); stale = true; }
  /* `gr134`：**按章**模式（一章一段，**绝不合并、也绝不切分**）——
     用户口径：「整个 LLM 草稿生成过程，把 **8 章分 8 次 API 请求**，结束后将它们的内容合并再展示」。
     ⇒ 章数 = 请求数，界面上能一章一格地报进度（这是"我到底发出去没有"最直观的答案）。
     代价：超大章（深水城第 4 章 6.5 万字）会**整章单次发出去**；用户明确说过"不惜 token"，
     而且面板会如实报出每段的字数。**默认不走这条路**（`perChapter` 不传 = 按预算打包，一字不丢）。 */
  if (o.perChapter) {
    const out = use.map(c => {
      const title = c.title || c.id;
      const body = String(c.text || '');
      const head = '【' + title + '】\n';
      return { title: title, text: head + body, chars: head.length + body.length,
        used: [{ id: c.id, title: title, chars: body.length, cut: false }], cut: false };
    });
    if (stale) out.stale = true;
    return out;
  }
  const chunks = [];
  let cur = null;
  const flush = () => { if (cur) { chunks.push(cur); cur = null; } };
  use.forEach(c => {
    const body = String(c.text || '');
    const title = c.title || c.id;
    /* ① 单章超预算 ⇒ **切成多段**（不是截断了事：深水城第 4 章 6.5 万字，截断等于把整季剧情丢掉） */
    if (body.length > budget) {
      const parts = Math.ceil(body.length / budget);
      for (let k = 0; k < parts; k++) {
        const piece = body.slice(k * budget, (k + 1) * budget);
        const t = title + '（' + (k + 1) + '/' + parts + '）';
        const head = '【' + t + '】\n';
        flush();
        chunks.push({ title: t, text: head + piece, chars: head.length + piece.length,
          used: [{ id: c.id, title: title, chars: piece.length, cut: false }], cut: false });
      }
      return;
    }
    const entry = { id: c.id, title: title, chars: body.length, cut: false };
    const text = '【' + title + '】\n' + body;
    if (cur && cur.chars + text.length <= budget) {          // 塞得下就并进当前段
      cur.text += '\n\n' + text; cur.chars += text.length; cur.used.push(entry); cur.title += ' / ' + title;
    } else {                                                // 塞不下 ⇒ 收段，另起一段
      flush();
      cur = { title: title, text: text, chars: text.length, used: [entry], cut: false };
    }
  });
  flush();
  if (stale) chunks.stale = true;   // 勾选全落空 ⇒ 已按"全部章节"处理（上层的面板会如实报出来）
  return chunks;
};

/** 全量草稿的**预检估算**（2026-10-19 用户：「先弹一个本次请求预计发送、预计接受多少内容，
    要消耗多少 token，是否继续？」）。纯函数、零 DOM、**不发请求**。
    位置放在 data.js（而不是 llm.js）：面板测试会把 `OD.llm` 整体打桩（只留 enabled），
    估算器若挂在 `OD.llm` 下就会在测试里消失——而它本来只是算术，不该依赖网络层。
    请求数 = 地点（骨架不足 2 个区域才跑）× 段数 + 人物 × 段数 + 配池 4 +（剧本目标为空时 1）；
    发送量 = 源文各段发一遍 + 每次请求的提示词/候选表/区域骨架；
    接收量 = 地点/人物/配池 JSON（按真机日志比例 + 下限）；token 给 1.5~1 字/token 的**区间**。
    ⚠ 常量按 2026-10-19 深水城真机日志校准（8 段 ≈ 24.5 万地点 + 27.8 万人物 + 4.8 万配池）。 */
OD.draftCostEstimate = function (o) {
  const opt = o || {};
  const rawChunks = (Array.isArray(opt.chunks) && opt.chunks.length)
    ? opt.chunks : [{ text: String(opt.sourceText || '') }];
  const n = Math.max(1, rawChunks.length);
  const sourceChars = rawChunks.reduce((a, c) => a + String((c && c.text) || '').length, 0);
  const needStage = !!opt.needStage;
  const want = opt.want || {};
  const wantRegions = Math.max(4, Math.min(80, Number(want.regions) || 36));
  const wantNpcs = Math.max(8, Math.min(300, Number(want.npcs) || 120));
  const existing = Math.max(0, Number(opt.regions) || 0);
  const regionEst = needStage
    ? Math.min(wantRegions, Math.max(4, Math.round(sourceChars / 6000) || 4))
    : Math.max(existing, 1);
  const npcEst = Math.min(wantNpcs, Math.max(8, Math.round(sourceChars / 1800) || 8));
  const base = 4200;                      // 每次请求的提示词 + 候选表 + 已有词条开销（字）
  const scaffold = regionEst * 100;       // 区域骨架文本（名称/id/类型/Lv）
  const goalReq = (opt.kind === 'script' && opt.goalMissing) ? 1 : 0;
  const inputA1 = needStage ? sourceChars + n * base : 0;
  const inputA2 = sourceChars + n * (base + scaffold + 500);
  const inputPools = 4 * (base + scaffold + 4000);
  const inputGoal = goalReq * 1500;
  const inputChars = inputA1 + inputA2 + inputPools + inputGoal;
  const outputRegion = needStage ? Math.max(6000, Math.round(sourceChars * 0.25)) : 0;
  const outputNpc = Math.max(8000, Math.round(sourceChars * 0.22));
  const outputPools = Math.max(10000, Math.round(sourceChars * 0.10));
  const outputGoal = goalReq * 120;
  const outputChars = outputRegion + outputNpc + outputPools + outputGoal;
  const lo = x => Math.ceil(x / 1.5);
  const hi = x => Math.ceil(x);
  return {
    chunks: n, sourceChars: sourceChars,
    requests: (needStage ? n : 0) + n + 4 + goalReq,
    stages: { region: needStage ? n : 0, npc: n, pools: 4, goal: goalReq },
    needStage: needStage, regionEst: regionEst, npcEst: npcEst,
    inputChars: inputChars, outputChars: outputChars,
    inputTokensLow: lo(inputChars), inputTokensHigh: hi(inputChars),
    outputTokensLow: lo(outputChars), outputTokensHigh: hi(outputChars),
    totalTokensLow: lo(inputChars) + lo(outputChars),
    totalTokensHigh: hi(inputChars) + hi(outputChars),
    tokenNote: '中文按 1.5~1 字/token 粗估（保守）'
  };
};

/** 源剧本文本 → 投喂给 LLM 的**文本块**（2026-09-26 用户第 1 项 + 追问选 A：按章勾选 + 自动截断）。
    纯函数、零 DOM、可单测；**唯一真源**（面板预览、生成草稿都调它，别在两处各写一份截断逻辑）。
    · `chapters` = `[{ id, title, text }]`（来自 `OD.store.srcList/srcGet`，按 `order` 排好）；
    · `useIds` = 用户勾选的章 id（不给 = 全用）；
    · `budget` = 字符预算（缺省 `OD.SRC_BUDGET_DEFAULT`）——模型上下文放不下整本，
      所以**按章顺序累加，累到预算为止**，最后一章**截断**并如实报告。
    返回 `{ text, used:[{id,title,chars,cut}], chars, truncated, dropped:[id] }`。 */
OD.SRC_BUDGET_DEFAULT = 30000;
OD.buildSourceBlock = function (chapters, opts) {
  const o = opts || {};
  const budget = Math.max(500, Math.round(o.budget || OD.SRC_BUDGET_DEFAULT));
  const list = (chapters || []).filter(c => c && c.id && String(c.text || '').trim());
  const use = Array.isArray(o.useIds) && o.useIds.length ? list.filter(c => o.useIds.indexOf(c.id) !== -1) : list;
  const out = { text: '', used: [], chars: 0, truncated: false, dropped: [] };
  if (!use.length) return out;
  let room = budget;
  use.forEach(c => {
    if (room <= 0) { out.dropped.push(c.id); return; }
    const body = String(c.text || '');
    const head = '【第 ' + (out.used.length + 1) + ' 章：' + (c.title || c.id) + '】\n';
    const cut = body.length > room;
    const piece = cut ? body.slice(0, room) : body;
    out.text += (out.text ? '\n\n' : '') + head + piece;
    out.chars += head.length + piece.length;
    out.used.push({ id: c.id, title: c.title || c.id, chars: piece.length, cut: cut });
    if (cut) out.truncated = true;
    room -= (head.length + piece.length);
  });
  return out;
};

/** 子区域"同片区连通"兜底：给**同父范围内一条边都没有**的子区域补一条通往父区域的路（写进 `links`）。
    2026-09-26 用户：「孤立区域必须在数据层面（LLM 生成层面）和同大区域下的子区域相连」。
    · 口径与 `verifyChapters` 的 **E4** 完全一致（都按"同父范围内有没有边"判定，`from` 与 `links` 同等看待）；
    · **内置/作者数据**遇到这种情形是 **E4 报错**（作者去修归属或补边），只有 **LLM 产物**走这里自动兜底；
    · 就地改 `regions[i].links`（编辑器里看得见，不静默），返回 `{ fixed: [id...] }` 供上层回报。
    ⚠ 只补"到父区域"这一条，且只在真的孤点时补（已经有同父边的**一个都不动**）。 */
OD.connectSubRegions = function (regions) {
  const list = (regions || []).filter(r => r && r.id);
  const ids = new Set(list.map(r => r.id));
  const keyOf = id => {
    const r = list.find(x => x.id === id);
    return (r && r.parent && ids.has(r.parent) && r.parent !== id) ? r.parent : id;
  };
  const has = {};
  list.forEach(r => { has[r.id] = false; });
  const mark = (a, b) => {
    if (!a || !b || a === b || !ids.has(a) || !ids.has(b)) return;
    if (keyOf(a) !== keyOf(b)) return;
    has[a] = true; has[b] = true;
  };
  list.forEach(r => { if (r.from) mark(r.id, r.from); (r.links || []).forEach(o => mark(r.id, o)); });
  const fixed = [];
  list.forEach(r => {
    const p = keyOf(r.id);
    if (p === r.id || has[r.id]) return;            // 大区域自己 / 已经不孤立 ⇒ 不动
    r.links = Array.isArray(r.links) ? r.links.slice() : [];
    if (r.links.indexOf(p) === -1 && r.links.length < 4) r.links.push(p);
    fixed.push(r.id);
  });
  return { fixed: fixed };
};

/** 区域提取：type:'region' 词条 → 区域节点（等级/前置可达/解锁条件/战斗场景布局）
    ⚠ 2026-09-24：**带上 `chapters`/`chapterNotes`/`alias`** —— 章节化剧本的"这一章用哪些地点"
      与"跨章描述变化"必须跟着区域走，否则建团后档案里就查不到章信息（线索按章门控要用）。 */
OD.extractScriptRegions = function (script, wb) {
  const out = [];
  OD.scriptEntries(script, wb).forEach(e => {
    if (!e || e.type !== 'region' || !e.id || !e.name) return;
    const r = e.region || {};
    out.push({
      id: e.id, name: e.name, level: _num(r.level) || 1, desc: String(e.content || '').slice(0, 120),
      // 2026-09-23 区域连通图配色用（可选）；2026-09-24 加 `links`（额外连通 → 交叉连线）
      kind: r.kind || '',
      /* 2026-09-25 用户第 2/3 项：`distance` = 这条边的**抵达消耗权重**（缺省 6，见 regionGraph 的 wOf）；
         `parent` = **大区域 / 子区域**归属（布局用：子区域绕父区域排、只有父区域之间才拉主干线）。 */
      distance: _num(r.distance) || 0,
      parent: r.parent || '',
      /* 2026-09-26 用户第 4a/5 项：大区域的"默认抵达子区域"标记（arrival:true / defaultChild） */
      arrival: !!r.arrival,
      defaultChild: r.defaultChild || '',
      from: r.from || '', links: Array.isArray(r.links) ? r.links.slice(0, 4) : [],
      unlockType: r.unlockType || '', unlockRef: r.unlockRef || '',
      unlockNote: r.unlockNote || '', gate: r.gate || null,
      scene: { gridWidth: _num(r.gridWidth) || 14, gridHeight: _num(r.gridHeight) || 9, obstacles: [], spawns: [] },
      chapters: Array.isArray(e.chapters) ? e.chapters.slice() : [],
      chapterNotes: Object.assign({}, e.chapterNotes || {}),
      alias: Array.isArray(e.alias) ? e.alias.slice() : [],
      npcs: [], shops: []
    });
  });
  return out;
};

/** 区域 ↔ NPC 名册填充（**唯一真源**：模板建团 `generateCampaign` 与 LLM 增强 `campaignGen` 共用）。
    2026-09-24 修的真 bug（用户真机：「切换区域后目标区域内什么 NPC 都没有」）：
      · 原实现两处都是 `regions.find(r => r.id === n.region) || regions[0]` ——
        **匹配不到就静默塞进第一个区域** ⇒ 结果"第一个区域挤了所有人、其它区域 0 人"，
        玩家切到第二个区域就是一座空城（记忆里"NPC 全挤在起始区"的根因）。
      · 现在三级：① `n.region` 精确 id → ② **松引用解析**（`OD.resolveRegionRef`：精确名/名称包含/role 关键词）
        → ③ 仍不到才兜底，**并把名单回报给调用方**（`fallback`）——不静默。
      ⚠ 2026-09-25（用户真机「⚠ 3 个 NPC 的所属区域解析不到，已临时归入「打哈欠传送门」」）：
        兜底目标从"**永远第一个区域**"改成"**当前人数最少的区域**"（平局取靠前的，确定性、零随机）——
        否则"没写区域"的 NPC（LLM 补充的常有）会全挤在起始区，玩家一进去看到一堆不相干的人、
        别处却空着。用"最少"而不是"轮转"是为了跨批次也均衡（同一批里两者等价）。 */
OD.assignNpcsToRegions = function (regions, npcs) {
  const list = (regions || []).filter(r => r && r.id);
  const out = { placed: 0, fallback: [], coerced: 0 };
  if (!list.length) return out;
  list.forEach(r => {
    r.npcs = Array.isArray(r.npcs) ? r.npcs : [];
    r.shops = Array.isArray(r.shops) ? r.shops : [];
  });
  const leastLoaded = () => {
    let best = list[0];
    for (let i = 1; i < list.length; i++) if (list[i].npcs.length < best.npcs.length) best = list[i];
    return best;
  };
  (npcs || []).forEach(n => {
    if (!n || !n.id) return;
    let reg = list.find(r => r.id === n.region);
    if (!reg && n.region) {
      const hit = OD.resolveRegionRef(n.region, list, (n.role || '') + ' ' + (n.name || ''));
      if (hit.id) reg = list.find(r => r.id === hit.id);
    }
    if (!reg) { reg = leastLoaded(); out.fallback.push(n.id); }
    else {
      /* 2026-10-19 用户：「大区域不挂 NPC」——数据层**拒绝**：解析到大区域的改挂默认抵达子区域
         （确定性；与读取侧 `npcHomeRegion`、草稿 `addNpcs`、store 落库同一口径）。 */
      const home = OD.npcHomeRegion ? OD.npcHomeRegion(reg.id, list) : reg.id;
      if (home !== reg.id) {
        const kid = list.find(r => r.id === home);
        if (kid) { reg = kid; n.region = kid.id; out.coerced++; }
      }
    }
    if (reg.npcs.indexOf(n.id) === -1) reg.npcs.push(n.id);
    if (OD.merchantTypeOf(n) && reg.shops.indexOf(n.id) === -1) reg.shops.push(n.id);   // 2026-09-28 `gr166`：潜在商人也进名册（与"交易"按钮同一判据）
    out.placed++;
  });
  return out;
};


/** 大区域不挂 NPC（2026-09-26 用户第 4b 项）：把归属到**大区域**（有子区域的那个 parent）的 NPC
    重新挂到它的**默认抵达子区域**（同一片区，玩家一进去就能遇到）。
    `regions` 必须是两层区域的完整表；顺带**重建名册**（reg.npcs/reg.shops），
    否则大区域的名单还留着这些人（区域图上大区域会显示错误人数）。返回迁移人数。 */
OD.rehomeNpcsToSubRegions = function (regions, npcs) {
  const list = (regions || []).filter(r => r && r.id);
  const rid = new Set(list.map(r => r.id));
  const hasKids = {};
  list.forEach(r => { if (r.parent && rid.has(r.parent) && r.parent !== r.id) hasKids[r.parent] = 1; });
  let moved = 0;
  (npcs || []).forEach(n => {
    if (!n || !n.id || !n.region) return;
    const r = list.find(x => x.id === n.region);
    if (!r || !hasKids[r.id]) return;
    const kid = OD.defaultChildOf(r, list);
    if (!kid) return;
    /* ⚠ 只搬这一个（**不重建整份名册**）：名册兜底的 NPC `region` 是空的、
       只有名册记录它在哪——重建会把它们全弄丢（实测翻红）。 */
    const src = list.find(x => x.id === n.region);
    if (src && Array.isArray(src.npcs)) { const i = src.npcs.indexOf(n.id); if (i >= 0) src.npcs.splice(i, 1); }
    if (src && Array.isArray(src.shops)) { const j = src.shops.indexOf(n.id); if (j >= 0) src.shops.splice(j, 1); }
    n.region = kid.id;
    kid.npcs = kid.npcs || [];
    if (kid.npcs.indexOf(n.id) === -1) kid.npcs.push(n.id);
    if (OD.merchantTypeOf(n)) { kid.shops = kid.shops || []; if (kid.shops.indexOf(n.id) === -1) kid.shops.push(n.id); }
    moved++;
  });
  return moved;
};

/** **NPC 的实际可交互区域**（2026-10-19 用户：「大区域本身不单独停留，而是默认落入一个其中的子区域」）：
    归属写的是**大区域**（有子区域的父节点）⇒ 落到它的默认抵达子区域（`defaultChildOf`）；
    叶子区域 / 找不到 / 没有子区域 ⇒ 原样返回（别把无层级的老书搞坏）。
    ⚠ 这是"大区域不挂 NPC"这条约定的**读取侧兜底**：即使数据里写错了（老档 / 补 NPC 写偏 /
      方案 1 从书里实时并进来的人），玩家也一定能在默认抵达子区域遇到他，不会"永远交互不到"。 */
OD.npcHomeRegion = function (rid, regions) {
  const list = (regions || []).filter(r => r && r.id);
  const r = list.find(x => x.id === rid);
  if (!r) return rid;
  const kid = OD.defaultChildOf ? OD.defaultChildOf(r, list) : null;
  return kid ? kid.id : rid;
};

/** 书层修复：把**挂在大区域**的 NPC 归位到该大区域的默认抵达子区域（就地修改 `book`）。
    `book` = 书形状（`{ entries, regions?, npcs? }`；派生书用 `OD.bookOfScript(script)` 取视图后调它，
    元素对象与剧本层是同一份引用 ⇒ 改完直接落库）。
    覆盖面（每一处都是"别只改一处、留另一处继续错"）：
      ① `npcs[]` 实体表（权威归属，`region` 可能是 id 或名字）；
      ② `entries[]` 里 `type:'npc'` 的 `npc.region`（词条才是进游戏的通道）；
      ③ `regions[].npcs/shops` 名册（大区域名册上的人也要搬走，否则区域图仍显示错误人数）。
    返回 `{ moved, details:[{id,name,kind,from,to,toId}] }`（确定性、零随机；不改叶子区域/无子区域的书）。 */
OD.rehomeBookNpcRegions = function (book) {
  const b = book || {};
  const regs = [];
  const pushReg = r => {
    if (!r || !r.id || regs.some(x => x.id === r.id)) return;
    regs.push({ id: r.id, name: r.name || r.id, parent: r.parent || '',
      arrival: !!(r.arrival || r.defaultArrival), defaultChild: r.defaultChild || '' });
  };
  (b.regions || []).forEach(pushReg);
  (b.entries || []).forEach(e => {
    if (!e || e.type !== 'region' || !e.id) return;
    const r = e.region || {};
    pushReg({ id: e.id, name: e.name, parent: r.parent, arrival: r.arrival, defaultChild: r.defaultChild });
  });
  const byRef = ref => {
    const s = String(ref == null ? '' : ref).trim();
    if (!s) return null;
    return regs.find(r => r.id === s) || regs.find(r => r.name === s) || null;
  };
  const details = [], movedIds = new Set();
  const move = (n, kind, id, label) => {
    if (!n || !n.region) return;
    const r = byRef(n.region);
    if (!r) return;
    const kid = OD.defaultChildOf ? OD.defaultChildOf(r, regs) : null;
    if (!kid || kid.id === r.id) return;
    n.region = kid.id;
    const dup = id ? movedIds.has(String(id)) : false;   // 同一人可能既有实体表又有词条 ⇒ 只记一条详情
    if (id) movedIds.add(String(id));
    if (!dup) details.push({ id: id || '', name: label || (n.name || id || ''), kind: kind, from: r.name, to: kid.name, toId: kid.id });
  };
  (b.npcs || []).forEach(n => move(n, 'entity', n && n.id, n && n.name));
  (b.entries || []).forEach(e => {
    if (!e || e.type !== 'npc') return;
    const npc = (e.npc = e.npc || {});
    move(npc, 'entry', e.id, e.name);
  });
  /* ③ 名册：只在**同一份 `b.regions`** 里搬（entry-only 的书没有名册可搬） */
  (b.regions || []).forEach(r => {
    if (!r || !r.id) return;
    const kid = OD.defaultChildOf ? OD.defaultChildOf(r, regs) : null;
    if (!kid) return;
    const target = (b.regions || []).find(x => x && x.id === kid.id);
    ['npcs', 'shops'].forEach(f => {
      if (!Array.isArray(r[f])) return;
      const stay = [];
      r[f].forEach(id => {
        if (!movedIds.has(String(id))) { stay.push(id); return; }
        if (target) { target[f] = target[f] || []; if (target[f].indexOf(id) === -1) target[f].push(id); }
      });
      r[f] = stay;
    });
  });
  return { moved: details.length, details: details };
};

/** ③ 任务物品提取：type:'item' 词条 → 预设任务物品（DM grants 引用） */
OD.extractScriptQuestItems = function (script, wb) {
  const out = [];
  OD.scriptEntries(script, wb).forEach(e => {
    if (!e || e.type !== 'item' || !e.id || !e.name) return;
    const it = e.item || {};
    out.push({ id: e.id, name: e.name, desc: String(e.content || '').slice(0, 120),
      itemId: it.itemId || e.id, questId: it.questId || 'q-main' });
  });
  return out;
};

/** ④ 特殊怪物提取：type:'monster' 词条 → 遭遇单位规格（{type, count} + 覆盖数值/战利品）
    ⚠ 2026-09-24 补两个**接缝漏字段**（深水城四章导入时暴露，此前只有单怪遭遇所以没被发现）：
      · `region`：建团里 `encounters.push({ region: m.region || 'r1' })` 一直读它，但这里从来没输出过
        ⇒ 预设遭遇**全部被钉在 `r1`**（多区域剧本里 r1 可能不存在 = 遭遇挂在空气上）；
      · `enemies`：一场遭遇多种怪（"八个狗头人 + 熊地精 + 噬脑怪"）用单 `type` 表达不了，
        建团改为优先读 `enemies`，`type/count` 退化为"主怪 + 总数"（旧数据零影响）。 */
OD.extractScriptMonsters = function (script, wb) {
  const out = [];
  OD.scriptEntries(script, wb).forEach(e => {
    if (!e || e.type !== 'monster' || !e.id) return;
    const m = e.monster || {};
    const en = (m.enemies || []).filter(x => x && x.type);
    if (!m.type && !en.length) return;
    const type = m.type || en[0].type;
    out.push({ id: e.id, label: e.name, type, count: _num(m.count) || 1,
      region: e.region || m.region || '', enemies: en,
      cr: _num(m.cr), ac: _num(m.ac), hp: _num(m.hp), loot: _list(m.loot) });
  });
  return out;
};

/* ============================================================
   2026-09-14 世界内容运行时创作通道 · 合并读取器 / id 分配 / 配额表
   DM 即兴新建的实体落在**会话** s.newWorld（不进档案，同龙套的设计决定）；读取一律走这里。
   为什么必须收口：`campaign.regions.find(...)` 这类散落读点是"漏一处静默"的高发区——
   新建的实体不在档案里，一处漏改的症状就是"建了但看不见 / DM 引用被闭包丢弃"，且全程无声。
   房主侧 = 档案 ∪ s.newWorld；客机侧 = 镜像字段（s.regions / s.campaignInfo / 同款 newWorld）。
   ============================================================ */
OD.nwBlank = () => ({ regions: [], encounters: [], quests: [], questItems: [], entries: [], npcs: [], ground: [] });
/** kind → 落哪个数组 / id 前缀 / 每场配额（**唯一真相表**：配额与 id 都不另设计数器，
    直接看数组长度——落档即持久，读档不会重置成无限） */
OD.NW_KIND = {
  region:    { arr: 'regions',    prefix: 'rg-new-',  limit: 3, cn: '区域', need: ['name'] },
  encounter: { arr: 'encounters', prefix: 'enc-new-', limit: 5, cn: '遭遇', need: ['label'] },
  quest:     { arr: 'quests',     prefix: 'q-new-',   limit: 3, cn: '支线', need: ['title'] },
  // ⚠ questItem **不使用 prefix**：id 一律绑"预设任务物品 id"或"真实物品库 id"（见 game.js 的
  //   nwCreateQuestItem——自造 `qi-new-N` 会被背包 `findItem` 静默跳过）。prefix 保留仅为同族可读性。
  questItem: { arr: 'questItems', prefix: 'qi-new-',  limit: 6, cn: '任务物品', need: ['name'] },
  entry:     { arr: 'entries',    prefix: 'en-new-',  limit: 8, cn: '线索', need: ['name', 'content'] },
  npc:       { arr: 'npcs',       prefix: 'npc-new-', limit: 3, cn: '人物', need: ['role'] },
  /* 2026-09-30 `gr188`：**散落物**（野生/无人认领的地面物品）——用户 H1「物品主要划分清楚，
     以及野生/无人认领物品」。DM 在叙事里写「地上有一只货箱」，系统按名字绑真实物品落到当前区域，
     玩家在新导航栏「地面」里薅走。与**尸体容器**（有主、落地变红）是两类，见 OD.ground 注释。 */
  loot:      { arr: 'ground',     prefix: 'gnd-new-', limit: 6, cn: '散落物', need: ['name'] }
};
/** 会话里的运行时内容仓（老档/镜像兜底——绝不返回 undefined，避免第一次 push 就抛在 catch 里静默） */
OD.nw = function (s) {
  if (!s) return OD.nwBlank();
  if (!s.newWorld || typeof s.newWorld !== 'object') s.newWorld = OD.nwBlank();
  Object.keys(OD.nwBlank()).forEach(k => { if (!Array.isArray(s.newWorld[k])) s.newWorld[k] = []; });
  return s.newWorld;
};
/* —— 合并读取器：**所有**读取点都走这五个（含闭包白名单与面板渲染） —— */
/** 区域 = 档案快照 ∪ 运行时新建 ∪ **当前书里新加的区域（实时，只增不改）**。
    2026-09-26 用户拍板（方案 1 的区域部分）：旧存档也能吃到"外面新写的舞台"；
    ⚠ 同 id 已存在的仍以档案/会话那份为准（保住这一局的解锁/名册/场景）；**删除不传播**。 */
OD.allRegions = function (s, campaign) {
  const nwRegions = OD.nw(s).regions;
  const base = ((campaign && campaign.regions) || (s && s.regions) || []).slice();
  try {
    const book = campaign ? OD.liveBookOf(s) : null;
    if (book) {
      const seen = new Set();
      base.forEach(r => { if (r && r.id) seen.add(r.id); });
      OD.extractScriptRegions(OD.scriptOfBook(book), book).forEach(r => {
        if (r && r.id && !seen.has(r.id)) { seen.add(r.id); base.push(r); }
      });
    }
  } catch (e) { /* 实时并书失败不影响旧行为 */ }
  return base.concat(nwRegions);
};
/** 当前"活书"（**方案 1**，2026-09-26 用户第 9 项）：旧存档也要能读到**外面改过的书**。
    拿不到（测试环境无 store / 无书）返回 null——所有调用点都必须容忍 null。 */
OD.liveBookOf = function (s) {
  try {
    if (!s || !OD.store || !OD.store.findBook) return null;
    return OD.store.findBook(s.worldbook || s.script) || null;
  } catch (e) { return null; }
};
/* ============ C3：**区域棘轮**（2026-09-30 `gr189`，唯一旋钮） ============
   用户口径（`gr140`~）：「一旦已有 ≥2 个区域，就**永不重认地点**（防 LLM 反复重铺）」。
   两道口子共用同一个数，**两处各写一份必然漂**（`gr157` 的教训）：
     · 生成期：`llm.js` 定舞台（骨架够了就跳过，直接认人物）；
     · 游玩期：`game.js` 的 `nwCreateRegion`（DM 即兴造地点）——骨架成形后只允许**挂到已有区域**下，
       锚点（parent / 当前所在区域）解析不出来就 fail-closed 拒绝并说明，绝不静默铺一块新骨架。 */
OD.REGION_RATCHET_MIN = 2;
/** 还需要"定舞台"（重认地点）吗？——生成期棘轮的唯一判据。 */
OD.shouldDetectStage = function (existingCount) {
  return (Number(existingCount) || 0) < OD.REGION_RATCHET_MIN;
};
/** 游玩期棘轮：`regions` = 合并后的区域表，`anchor` = `{parent, from}`（parent 优先）。
    返回 `{ok, why}`；`ok:false` 时调用方**必须给出可见说明**（不静默）。 */
OD.regionRatchetOk = function (regions, anchor) {
  const list = (regions || []).filter(r => r && r.id);
  if (list.length < OD.REGION_RATCHET_MIN) {
    return { ok: true, why: '骨架未成形（' + list.length + '/' + OD.REGION_RATCHET_MIN + '）' };
  }
  const a = anchor || {};
  const ref = String(a.parent || a.from || '').trim();
  if (!ref) {
    return { ok: false, why: '区域骨架已有 ' + list.length + ' 个，新地点必须写明挂在哪个已有地点下（没给 parent、也没有当前区域）' };
  }
  if (!list.some(r => r.id === ref)) {
    return { ok: false, why: '要挂的「' + ref + '」不在已有区域里（区域骨架已有 ' + list.length + ' 个，运行期只允许挂到已有地点下）' };
  }
  return { ok: true, why: '挂在 ' + ref + ' 下' };
};
/** 遭遇 = 档案快照 ∪ 运行时新建 ∪ **当前书的 CR 遭遇组（实时）**。
    2026-09-26 用户第 9 项（方案 1）：**触发时现读当前书**——旧存档也能吃到外面新加的组；
    同一 id 的组以**书里当前版本为准**（改了怪立刻生效）。只在房主侧（有 campaign）并，客机照旧读快照。
    ⚠ 2026-10-19：`kind:'ambient'`（非剧情遭遇）**故意不在这个合并层里**——它走
      `OD.ambientEncounters`，不进任务步骤/区域解锁/剩余内容/章节完成度（用户点名的 bug）。 */
OD.allEncounters = function (s, campaign) {
  const nw = OD.nw(s).encounters;
  const base = ((campaign && campaign.encounters) ||
    (s && s.campaignInfo && s.campaignInfo.encounters) || []).slice();
  try {
    const book = campaign ? OD.liveBookOf(s) : null;
    if (book) {
      const live = OD.encounterSetsToEncounters(book, OD.allRegions(s, campaign), (s && s.regionLevel) || 1);
      if (live.length) {
        const byId = {};
        base.forEach(e => { if (e && e.id) byId[e.id] = e; });
        live.forEach(e => { byId[e.id] = e; });   // 书里当前版本覆盖同 id
        return Object.keys(byId).map(id => byId[id]).concat(nw);
      }
    }
  } catch (e) { /* 实时并书失败不影响旧行为 */ }
  return base.concat(nw);
};
OD.allQuests = (s, campaign) => ((campaign && campaign.quests) ||
  (s && s.campaignInfo && s.campaignInfo.quests) || []).concat(OD.nw(s).quests);
// 任务物品：客机镜像里是 **id 字符串数组**（campaignInfo.questItems，原有形状），房主侧是对象数组——
// 统一归一成对象，否则 `.map(q => q.id)` 在客机上得到一串 undefined（静默）
OD.allQuestItems = function (s, campaign) {
  const base = (campaign && campaign.questItems) ||
    (s && s.campaignInfo && s.campaignInfo.questItems) || [];
  return base.map(q => (typeof q === 'string' ? { id: q, name: q } : q)).concat(OD.nw(s).questItems);
};
/** 词条 = 世界书/剧本词条 ∪ 运行时新建（创建即解锁，见 game.js nwCreateEntry） */
OD.allEntries = (s, script, wb) => OD.scriptEntries(script, wb).concat(OD.nw(s).entries);
/** 有名 NPC 查找（含运行时新建 + 已登场的龙套名册）——用于 changeRegion 的 npcs 名单解析、DM 情报注入等。
    按 id 去重：同一对象可能同时挂在 newWorld.npcs 与 spawnedNpcs 上（运行时有名 NPC = 两处都有） */
OD.allNpcs = function (s, campaign) {
  const out = [], seen = new Set();
  const push = x => { if (x && x.id && !seen.has(x.id)) { seen.add(x.id); out.push(x); } };
  ((campaign && campaign.npcs) || []).forEach(push);
  OD.nw(s).npcs.forEach(push);
  Object.keys((s && s.spawnedNpcs) || {}).forEach(k => push(s.spawnedNpcs[k]));
  /* 2026-09-26 用户第 9 项（方案 1，**只增不改**）：当前书里**新加**的 NPC 也并进来——
     旧存档能吃到"外面新写的人"；同 id 已存在的仍以档案/会话那份为准（保住这一局的态度/生死）。 */
  try {
    const book = campaign ? OD.liveBookOf(s) : null;
    if (book) OD.extractScriptNpcs(OD.scriptOfBook(book), book).forEach(push);
  } catch (e) { /* 实时并书失败不影响旧行为 */ }
  return out;
};
/** **某区域里的 NPC**（唯一真源）——2026-09-25 用户真机「NPC 还是扎堆在初始地区」的真根因：
    交互面板的「附近 NPC」只按"没死 + 不是怪物名"过滤、**没按区域过滤** ⇒ 把全档 92 人都列成"附近"，
    玩家走到哪个区域都看到同一大堆人（数据层其实是对的：51 区域 / 92 人各有归属、名册一致）。
    判定三条（任一命中即算在该区域）：
      ① `npc.region === rid`（档案 NPC 的归属，建团时就定）；
      ② 该区域的**名册** `region.npcs[]` 含它 —— 归属解析不到的 NPC 只有名册、没有 `region` 字段
         （整合层会把解析不到的 `region` 清空，见 llm.js），只按 ① 会让这些人**整个消失**；
      ③ `s.spawned[rid]` 含它（按需登场的龙套）。
    ⚠ 兜底：**既没有 region、又不在任何名册里**的（老存档 / 异常数据）按"到处都在"处理——
    宁可让它多出现，也不要让它从所有区域里凭空消失（静默丢内容是本项目最忌讳的一类 bug）。
    ⚠ 2026-09-26 用户第 4 项追加：**会话副本 `s.npcs` 也并进来**。它是"这一局的活动名册"，
      但 `OD.allNpcs` 只看 `campaign.npcs / newWorld.npcs / spawnedNpcs` ⇒ 只填了 `s.npcs` 的
      夹具与老档会被判成"这个区域一个人都没有"（交互面板全空）。按 id 去重，**会话副本优先**
      （它带这一局的态度/状态/货物）。 */
OD.npcsInRegion = function (s, campaign, rid, opts) {
  const ses = s || {};
  const all = [];
  const at = {};
  const push = n => { if (n && n.id && at[n.id] == null) { at[n.id] = all.length; all.push(n); } };
  OD.allNpcs(ses, campaign).forEach(push);
  (ses.npcs || []).forEach(n => {
    if (!n || !n.id) return;
    if (at[n.id] == null) push(n);
    else all[at[n.id]] = n;      // 会话副本覆盖同名条目（同一份世界状态的"活"版本）
  });
  const regs = OD.allRegions(ses, campaign);
  const reg = regs.find(r => r.id === rid);
  /* 2026-10-19 用户：「大区域下面居然有分配 NPC……大区域本身不单独停留，默认落入一个子区域」
     ⇒ **大区域不挂 NPC** 的读取侧兜底：归属写在大区域的人，按"默认抵达子区域"算（见 OD.npcHomeRegion）。
       这样老档 / 补 NPC 写偏 / 方案 1 从书里实时并进来的人都不会永远交互不到。 */
  const homeOf = id => (OD.npcHomeRegion ? OD.npcHomeRegion(id, regs) : id);
  /* ⚠ 问"大区域里有什么人" ⇒ 按它的**默认抵达子区域**回答：
     老存档的 `s.regionId` 可能还是大区域（arrival 重定向是 2026-09-26 才有的），
     不别名化的话交互面板/DM 情报会突然"一个人都没有"。 */
  rid = homeOf(rid);
  const roster = new Set();
  const inAnyRoster = new Set();
  regs.forEach(r => {
    const h = homeOf(r.id);
    (r.npcs || []).forEach(id => { inAnyRoster.add(id); if (h === rid) roster.add(id); });   // 大区域名册并到子区域
  });
  const spawned = ses.spawned || {};
  /* 龙套的"在哪儿" = 它登场的那个区域（`spawned[rid]` 的键）——**不能**因为"没写 region"就落到兜底，
     否则它会出现在所有区域（实测踩到：加了这条兜底后"龙套不在别的区域出现"当场翻红）。 */
  const spawnRegionOf = id => Object.keys(spawned).find(k => (spawned[k] || []).indexOf(id) !== -1) || '';
  /* ⚠ `opts.strict`（2026-09-29 `gr178` 真机：「其他区域的 NPC 进战斗并且被我打晕了」）：
     面板用**宽口径**（④ 老档兜底"到处可见"，避免内容静默消失）；**战斗用严口径**——
     没归属又不在任何名册的人**不许参战**（否则 LLM 新造/龙套会被当成"在场"）。 */
  const strict = !!(opts && opts.strict);
  return all.filter(n => {
    if (n.region) return homeOf(n.region) === rid;           // ① 有归属：严格按归属（大区域→默认抵达子区域）
    const sr = spawnRegionOf(n.id);
    if (sr) return homeOf(sr) === rid;                       // ② 龙套：按登场记录
    if (inAnyRoster.has(n.id)) return roster.has(n.id);      // ③ 归属解析不到、只有名册（llm.js 会清空 region）
    /* ⚠ 2026-09-29（`gr183` 全量回归 4 条红修）：严口径的 ④ 原来是**直接 false** ⇒ 把
       「没有 region、但**明明就在场上**」的人（LLM 即兴造的人 / 老档没补 region 的 / 测试夹具）
       也挡在战斗之外 —— 而面板走**宽口径**（显示他、能聊天交易）⇒ 出现「看得见却打不起来」的矛盾。
       改为：**在会话在场名单 `s.npcs` 里 ⇒ 在场**。`s.npcs` 本来就是按区域重建的在场表
       （`changeRegion` 整表替换），拿它当 ④ 的判据既准、又不会把**别区的人**放进来
       （别区的人在 `s.npcs` 里根本不存在 ⇒ 仍然按 ① region 严格挡掉）。 */
    return strict ? (ses.npcs || []).some(x => x && x.id === n.id) : true;   // ④ 老档/运行时兜底
  });
};

/* ---------------- 地面物品 / 尸体搜刮（2026-09-30 `gr188`，用户 H1） ----------------
   「现在打死人身上的东西还在原主背包里，缺『打完捡尸』闭环」+「盟友/NPC 掉落按 5e·BG3 口径
   （落地变红、被同阵营发现掉态度）」+「野生/无人认领物品」。
   **两条来源，唯一真源在这里（UI 不许自己再算一遍）**：
     ① **尸体容器** = 当前区域里 `status==='dead'` 的 NPC（**含被识别成怪物的龙 / 夺心魔**）——
        东西仍留在 `npc.inventory/gold` 上（"还在原主背包里"就是它），薅取时才移除。
        有主 ⇒ **落地变红**：被**同阵营活人**看见会掉态度（见 game.js 的 `witnessLoot`）。
     ② **散落物** = `s.newWorld.ground[]`（`newWorld kind:'loot'` 落库）——无人认领，随便拿，不掉态度。
   尸体身份**不另设字段**：就走 `n.status==='dead'`（与复生/死者交谈同一口径，不会再出现"两套生死"）。 */
OD.ground = function (s) { return OD.nw(s).ground; };
/** 当前区域的散落物（玩家只能薅**所在区域**的东西——跨区"隔空取物"是 bug 不是便利） */
OD.groundPilesIn = function (s, rid) {
  return OD.ground(s).filter(g => g && g.regionId === rid && !g.emptied);
};
/** 当前区域的尸体容器（含怪物尸体——H3：龙/夺心魔的尸体也要能撬、能交谈） */
OD.corpsesInRegion = function (s, campaign, rid) {
  return OD.npcsInRegion(s, campaign, rid).filter(n => n && n.status === 'dead');
};
/** 容器上还剩什么（尸体用 inventory/gold；散落物同形状）——UI 与薅取共用同一份口径 */
OD.lootOf = function (c) {
  if (!c) return { items: [], gold: 0 };
  return { items: (c.inventory || []).slice(), gold: Math.max(0, Number(c.gold) || 0) };
};
/** 容器是否已被薅空（空尸体不再显示"全部收取"，但**尸体本身照旧留着**——还要复生/死者交谈） */
OD.isLootedEmpty = function (c) { const l = OD.lootOf(c); return !l.items.length && !l.gold; };
/** 剩余内容估算（2026-09-24 ⑤ 复杂度等级）：**冒险中**的"还剩多少" ——
    口径与【任务进度】一致：遭遇完成判据 = id ∈ `s.clearedEncounters`；
    任务步完成判据 = 该步的 `encounterId` 已通关。
    ⚠ **没有 `encounterId` 的步不计入剩余**：那种步是"叙事粘合"（去跟某人谈谈），系统**没有任何完成信号**
    （`questProgressText` 也只给带 encounterId 的步打 ✓）——把它算进剩余会导致"剩余永远归不了零"，
    DM 于是永远以为还有内容、无限铺下去。宁可少算：剩余归零只说明**可追踪的**内容打完了。
    两个消费点：① DM 会话注入（该"铺内容"还是该"收束"——内容量与时长脱钩的正面解法）
              ② 冒险界面/存档槽的"还剩约 X 小时"。 */
OD.remainingContent = function (s, campaign) {
  const M = OD.PLAYTIME_MODEL;
  const cleared = new Set(((s && s.clearedEncounters) || []).slice());
  const encs = OD.allEncounters(s, campaign).filter(e => e && e.id && !cleared.has(e.id));
  let steps = 0;
  OD.allQuests(s, campaign).forEach(q => (q.steps || []).forEach(st => {
    if (st.encounterId && !cleared.has(st.encounterId)) steps++;
  }));
  const minutes = encs.length * M.encounter + steps * M.questStep;
  return { encounters: encs.length, questSteps: steps, minutes, hours: Math.round(minutes / 6) / 10 };
};
/* ---------------- 区域连通图（2026-09-23 用户：大区域转移界面按「图」模式重做） ----------------
   背景：原区域面板是 2 列 CSS grid 卡片（`game.js openRegionPanel`），看不到"路网"；
   用户给了参考页 `区域联通参考html/区域联通示意.html`，要按那种**节点 + 连线**的图来做。

   ⚠ **本段一律不使用 `Math.random`**：`battle-flow` 把 `Math.random` 换成了 seed=42 的全局 LCG，
   多掷一次就会**平移其后所有用例的骰序**（项目已有"随机障碍假红"的前车之鉴）——
   布局与星空的"随机感"全部来自**基于 id 的确定性 hash**，顺带保证房主/客机、每次打开都完全一致。 */
/** FNV-1a 32 位字符串 hash（确定性、零依赖） */
OD.hash32 = function (str) {
  let h = 2166136261 >>> 0;
  const t = String(str == null ? '' : str);
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
};
/* 区域类型（节点配色）。2026-09-23 新增**可选**字段 `region.kind`——
   数据里此前没有区域类型，这里**不硬造**：没写 kind 就按区域等级分档取色。 */
OD.REGION_KINDS = [
  { id: 'town', name: '城镇', color: '#f5b34a' },
  { id: 'village', name: '村庄', color: '#a9e06a' },
  { id: 'forest', name: '森林', color: '#4fd18b' },
  { id: 'water', name: '水域', color: '#4ab8f5' },
  { id: 'canyon', name: '峡谷', color: '#e0915b' },
  { id: 'mountain', name: '山脉', color: '#a8bede' },
  { id: 'ruin', name: '遗迹', color: '#c48bff' },
  { id: 'underdark', name: '地下', color: '#8f7bff' },
  { id: 'sky', name: '天空', color: '#7fe0ff' },
  { id: 'abyss', name: '深渊', color: '#ff5f7d' },
  { id: 'swamp', name: '沼泽', color: '#93c47d' },
  { id: 'wild', name: '野外', color: '#8ab4ff' }
];
OD.regionKindOf = function (kind) { return OD.REGION_KINDS.find(k => k.id === kind) || null; };
/** 节点配色：有合法 kind 用 kind；否则按区域等级（1-9）分档——都不写就是中性蓝 */
OD.regionColorOf = function (region) {
  const k = OD.regionKindOf(region && region.kind);
  if (k) return k.color;
  const lv = Math.max(1, Math.min(9, parseInt((region && region.level), 10) || 1));
  return ['#4ab8f5', '#4fd18b', '#a9e06a', '#f5b34a', '#e0915b', '#ff8f6b', '#ff5f7d', '#c48bff', '#a8bede'][lv - 1];
};
/* ==== 区域布局 v2（2026-10-19 用户拍板实装）====
   用户原话：「节点和节点之间应该有丰富且较为稀疏，没有交叉线的模式……按照我们最少交叉线宗旨」。
   旧实现的问题（实测真书 51 点 / 53 边）：每个大区域的孩子等角排在固定半径的圆环上、
   角序按 id hash ⇒ 数学上必然长成"同心圆 + 辐条"，交叉 49 处。
   v2 换成按连通关系长：
     ① 先把图拆成连通分量，每个分量取直径当主路（横向铺开）；
     ② 其余节点按多源 BFS 挂到主路两侧，各自子树按"叶子数分楔形"朝外长（单链直走、多分支才转角）；
     ③ 两级交叉修复：叶子绕父节点找空隙（落进相邻两条边夹出来的面里）+ 整棵子树绕父节点旋转，
        判据都是"交叉最少 → 转角最小"，碰撞直接否决；已经 0 交叉就跳过；
     ④ 分量/章块装箱，画布 = 内容包围盒 + 留白（下限 1000×720）。
   章节：有章信息时两套都算（按章分块 / 不分块），取交叉更少的那套；平局用分块（保留"按章阅读"）。
   确定性：零 Math.random，只用 OD.hash32；缓存按输入签名（含 from/links）。 */

/** 布局缓存：签名 → pos。最多 8 条 —— 世界层/本地层/全图三套轮询，单条缓存会互相踢 */
const _layoutCache = { keys: [], map: {} };
/** 从区域数组派生边（from + links；去重 / 自环 / 悬空都跳过，与 regionGraph 同一口径） */
function _regionEdgesOf(list) {
  const ids = {};
  (list || []).forEach(n => { if (n && n.id) ids[n.id] = 1; });
  const seen = {}, out = [];
  (list || []).forEach(n => {
    if (!n || !n.id) return;
    const add = t => {
      if (!t || t === n.id || !ids[t]) return;
      const k = n.id < t ? n.id + '|' + t : t + '|' + n.id;
      if (seen[k]) return;
      seen[k] = 1;
      out.push({ a: n.id, b: t, kind: 'tree' });
    };
    add(n.from);
    (n.links || []).forEach(add);
  });
  return out;
}
/** 布局签名：凡是影响结果的字段都带上（v2 新增 from/links） */
function _regionLayoutSig(list, edges, W, H) {
  const parts = [W, H];
  (list || []).forEach(n => {
    if (!n || !n.id) return;
    parts.push(n.id, n.from || '', (n.links || []).join('.'), (n.chapters || []).join('.'),
      n.block == null ? '' : n.block, n.chapter == null ? '' : n.chapter,
      Number.isFinite(n.x) ? n.x : '', Number.isFinite(n.y) ? n.y : '');
  });
  (edges || []).forEach(e => parts.push(e.a + '>' + e.b));
  return parts.join('|');
}
/** 直线近似的交叉数（只用来比"章块 vs 单块"和给修复打分；与视图无关） */
function _regionCrossCount(list, edges, pos) {
  const ccw = (a, b, c) => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
  const hit = (p1, p2, p3, p4) => ccw(p1, p2, p3) !== ccw(p1, p2, p4) && ccw(p3, p4, p1) !== ccw(p3, p4, p2);
  let n = 0;
  for (let i = 0; i < edges.length; i++) {
    const e1 = edges[i], p1 = pos[e1.a], p2 = pos[e1.b];
    if (!p1 || !p2) continue;
    for (let j = i + 1; j < edges.length; j++) {
      const e2 = edges[j], p3 = pos[e2.a], p4 = pos[e2.b];
      if (!p3 || !p4) continue;
      if (e1.a === e2.a || e1.a === e2.b || e1.b === e2.a || e1.b === e2.b) continue;
      if (hit(p1, p2, p3, p4)) n++;
    }
  }
  return n;
}
/** 区域层级：沿 parent 上溯到顶（带环保护）；找不到 parent 就是自己 */
function _regionRootOf(list) {
  const byId = {};
  (list || []).forEach(n => { if (n && n.id) byId[n.id] = n; });
  const cache = {};
  const find = id => {
    if (cache[id]) return cache[id];
    let cur = id, hops = 0, walked = {};
    while (cur && hops++ < 64 && !walked[cur]) {
      walked[cur] = 1;
      const r = byId[cur];
      const p = r && r.parent;
      if (!p || p === cur || !byId[p]) break;
      cur = p;
    }
    cache[id] = cur;
    return cur;
  };
  return find;
}

/** 视图用的"未接线"虚线：全图度数为 0 的节点连到最近的节点（不进 edges，不影响行程） */
function _ghostEdgesOf(nodes, edges) {
  const deg = {};
  edges.forEach(e => { deg[e.a] = (deg[e.a] || 0) + 1; deg[e.b] = (deg[e.b] || 0) + 1; });
  const out = [];
  nodes.forEach(n => {
    if (deg[n.id]) return;
    let best = null;
    nodes.forEach(m => {
      if (m.id === n.id) return;
      const d = Math.hypot(m.x - n.x, m.y - n.y);
      if (!best || d < best.d || (d === best.d && m.id < best.id)) best = { id: m.id, d: d };
    });
    if (best) out.push({ a: n.id, b: best.id, kind: 'ghost' });
  });
  return out;
}
/** 交给布局的节点视图：剥掉 x/y（层图上的 x/y 是上一次布局的结果，不是作者坐标） */
function _layoutInputOf(nodes) {
  return (nodes || []).map(n => ({ id: n.id, chapter: n.chapter, block: n.block, from: n.from, links: n.links }));
}
/** 区域布局（纯函数：同样的输入永远得到同样的坐标；零 Math.random）
    节点 = 区域数组（id 必须；from/links 用来派生边）；opts.edges 可直接给边表。
    opts.minD = 节点最小间距（世界层字大，调用方传 120）。返回 id 到 {x,y} 的映射，另带非枚举 w/h。 */
OD.regionLayout = function (nodes, opts) {
  const o = opts || {};
  const W = o.w || 1000, H = o.h || 720;
  const list = (nodes || []).filter(n => n && n.id);
  const pos = {};
  Object.defineProperty(pos, 'w', { value: W, writable: true, configurable: true, enumerable: false });
  Object.defineProperty(pos, 'h', { value: H, writable: true, configurable: true, enumerable: false });
  if (!list.length) return pos;
  const edges = o.edges || _regionEdgesOf(list);
  const sig = _regionLayoutSig(list, edges, W, H);
  const cache = _layoutCache;
  if (cache.map[sig]) return cache.map[sig];
  const out = _regionLayoutCompute(list, edges, o);
  cache.map[sig] = out;
  cache.keys.push(sig);
  /* 缓存 16 条：全图 + 世界层 + 12 个片区层（渲染时三套轮询，太小会把全图布局挤掉、白烧 20ms） */
  while (cache.keys.length > 16) { const k = cache.keys.shift(); delete cache.map[k]; }
  return out;
};

/** 布局真算：显式 x/y 优先 → 章块取舍（有章时两套都算，取交叉少的）→ 归一化到画布 */
function _regionLayoutCompute(list, edges, o) {
  const W = o.w || 1000, H = o.h || 720;
  const minD = Math.max(80, o.minD || 108);
  const pos = {};
  Object.defineProperty(pos, 'w', { value: W, writable: true, configurable: true, enumerable: false });
  Object.defineProperty(pos, 'h', { value: H, writable: true, configurable: true, enumerable: false });
  /* 作者写了坐标（全部都有）就照作者的来：钳进画布，不做任何重排 */
  if (list.every(n => Number.isFinite(n.x) && Number.isFinite(n.y))) {
    list.forEach(n => {
      pos[n.id] = {
        x: Math.max(76, Math.min(W - 76, n.x)),
        y: Math.max(64, Math.min(H - 64, n.y))
      };
    });
    return pos;
  }
  const rootOf = _regionRootOf(list);
  const chapOf = n => {
    if (!n) return 0;
    if (Number(n.block) > 0) return Number(n.block);
    if (Number(n.chapter) > 0) return Number(n.chapter);
    const cs = Array.isArray(n.chapters) ? n.chapters : (n.region && n.region.chapters);
    const got = (Array.isArray(cs) ? cs : []).map(Number).filter(x => x > 0);
    return got.length ? Math.min.apply(null, got) : 0;
  };
  /* 块号 = 所在片区（沿 parent 上溯）最早出现的章（与视图层 block 同一口径） */
  const clusterChap = {};
  list.forEach(n => {
    const r = rootOf(n.id);
    const c = chapOf(n);
    if (clusterChap[r] == null) clusterChap[r] = c;
    else if (c > 0 && (clusterChap[r] === 0 || c < clusterChap[r])) clusterChap[r] = c;
  });
  const blockOf = n => clusterChap[rootOf(n.id)] || 0;

  let best = _layoutSet(list, edges, minD);
  const blocks = new Set(list.map(blockOf).filter(x => x > 0));
  if (blocks.size >= 2) {
    const blocked = _layoutBlocks(list, edges, blockOf, minD);
    const c1 = _regionCrossCount(list, edges, best.pos);
    const c2 = _regionCrossCount(list, edges, blocked.pos);
    /* 平局用分块（保留"按章节阅读顺序"这条老需求；只有分块真的制造交叉才放弃） */
    if (c2 <= c1) best = blocked;
  }
  /* 平移到留白处 + 画布只放大不缩小 */
  const MARGIN = 130;
  let minX = Infinity, minY = Infinity;
  list.forEach(n => { const q = best.pos[n.id]; if (q) { minX = Math.min(minX, q.x); minY = Math.min(minY, q.y); } });
  if (minX === Infinity) { minX = 0; minY = 0; }
  const ox = MARGIN - minX, oy = MARGIN - minY;
  list.forEach(n => {
    const q = best.pos[n.id];
    if (!q) { pos[n.id] = { x: W / 2, y: H / 2 }; return; }
    pos[n.id] = { x: q.x + ox, y: q.y + oy };
  });
  const needW = best.w + MARGIN * 2, needH = best.h + MARGIN * 2;
  Object.defineProperty(pos, 'w', { value: Math.max(W, needW), writable: true, configurable: true, enumerable: false });
  Object.defineProperty(pos, 'h', { value: Math.max(H, needH), writable: true, configurable: true, enumerable: false });
  return pos;
}

/** 一组节点：按连通分量各自布局 → 分量装箱。返回 pos/w/h（左上角归零） */
function _layoutSet(nodes, edges, minD) {
  const ids = nodes.map(n => n.id);
  const adj = {};
  ids.forEach(id => { adj[id] = []; });
  edges.forEach(e => { if (adj[e.a] && adj[e.b]) { adj[e.a].push(e.b); adj[e.b].push(e.a); } });
  const seen = {};
  const comps = [];
  ids.forEach(id => {
    if (seen[id]) return;
    const q = [id], comp = [];
    seen[id] = 1;
    while (q.length) {
      const u = q.shift();
      comp.push(u);
      (adj[u] || []).forEach(v => { if (!seen[v]) { seen[v] = 1; q.push(v); } });
    }
    comps.push(comp);
  });
  const parts = comps.map(comp => {
    const set = {};
    comp.forEach(id => { set[id] = 1; });
    const cNodes = nodes.filter(n => set[n.id]);
    const cEdges = edges.filter(e => set[e.a] && set[e.b]);
    const laid = _layoutComponent(cNodes, cEdges, minD);
    /* 两级交叉修复（只在分量内部动；>60 点或 >100 边就跳过，保布局耗时有上限） */
    if (cNodes.length <= 60 && cEdges.length <= 100) {
      _repairLeaves(cNodes, cEdges, laid.pos, minD);
      _repairSubtrees(cNodes, cEdges, laid.pos, laid.parent, minD);
    }
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    Object.keys(laid.pos).forEach(id => {
      const p = laid.pos[id];
      x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y);
      x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y);
    });
    if (x1 === Infinity) { x1 = y1 = 0; x2 = y2 = 0; }
    return { pos: laid.pos, x1: x1, y1: y1, x2: x2, y2: y2, w: x2 - x1, h: y2 - y1, n: comp.length };
  });
  /* 分量装箱：大的先放，行优先（画布最后统一重算） */
  parts.sort((a, b) => (b.n - a.n) || (a.x1 - b.x1) || (a.y1 - b.y1));
  const GAP = 150;
  const cols = Math.max(1, Math.round(Math.sqrt(parts.length * 1.4)));
  const rows = Math.ceil(parts.length / cols);
  const pos = {};
  let yCur = 0;
  for (let r = 0; r < rows; r++) {
    const row = parts.slice(r * cols, r * cols + cols);
    if (!row.length) break;
    const rowH = Math.max.apply(null, row.map(b => b.h));
    let xCur = 0;
    row.forEach(b => {
      const ox = xCur - b.x1, oy = yCur + (rowH - b.h) / 2 - b.y1;
      Object.keys(b.pos).forEach(id => { pos[id] = { x: b.pos[id].x + ox, y: b.pos[id].y + oy }; });
      xCur += b.w + GAP;
    });
    yCur += rowH + GAP;
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  Object.keys(pos).forEach(id => {
    const p = pos[id];
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  });
  if (minX === Infinity) return { pos: pos, w: 0, h: 0 };
  Object.keys(pos).forEach(id => { pos[id] = { x: pos[id].x - minX, y: pos[id].y - minY }; });
  return { pos: pos, w: maxX - minX, h: maxY - minY };
}

/** 按章分块：每块单独布局，块间行优先网格（留白够画章节框）。返回 pos/w/h */
function _layoutBlocks(nodes, edges, blockOf, minD) {
  const groups = {};
  nodes.forEach(n => {
    const b = blockOf(n) || 0;
    (groups[b] = groups[b] || []).push(n);
  });
  const keys = Object.keys(groups).map(Number).sort((a, b) => a - b);
  const parts = keys.map(k => {
    const ns = groups[k];
    const set = {};
    ns.forEach(n => { set[n.id] = 1; });
    const es = edges.filter(e => set[e.a] && set[e.b]);
    const r = _layoutSet(ns, es, minD);
    return { key: k, pos: r.pos, w: r.w, h: r.h };
  });
  const BLOCK_PAD = 130, GAP_X = 300, GAP_Y = 240;
  const cols = Math.max(1, Math.min(parts.length, Math.round(Math.sqrt(parts.length * 1.4))));
  const rows = Math.ceil(parts.length / cols);
  const pos = {};
  let yCur = 0;
  for (let r = 0; r < rows; r++) {
    const row = parts.slice(r * cols, r * cols + cols);
    if (!row.length) break;
    const rowH = Math.max.apply(null, row.map(b => b.h + BLOCK_PAD * 2));
    const rowW = row.reduce((a, b) => a + b.w + BLOCK_PAD * 2, 0) + GAP_X * (row.length - 1);
    let xCur = -rowW / 2;
    row.forEach(b => {
      Object.keys(b.pos).forEach(id => { pos[id] = { x: b.pos[id].x + xCur + BLOCK_PAD, y: b.pos[id].y + yCur + BLOCK_PAD }; });
      xCur += b.w + BLOCK_PAD * 2 + GAP_X;
    });
    yCur += rowH + GAP_Y;
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  Object.keys(pos).forEach(id => {
    const p = pos[id];
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  });
  if (minX === Infinity) return { pos: pos, w: 0, h: 0 };
  Object.keys(pos).forEach(id => { pos[id] = { x: pos[id].x - minX, y: pos[id].y - minY }; });
  return { pos: pos, w: maxX - minX, h: maxY - minY };
}

/** 单个连通分量：直径当主路 → 挂件沿主路两侧 → 子树楔形外长 → 最小间距松弛 */
function _layoutComponent(nodes, edges, minD) {
  const ids = nodes.map(n => n.id);
  const pos = {}, parent = {};
  if (ids.length === 1) { pos[ids[0]] = { x: 0, y: 0 }; parent[ids[0]] = null; return { pos: pos, parent: parent }; }
  const adj = {};
  ids.forEach(id => { adj[id] = []; });
  edges.forEach(e => { if (adj[e.a] && adj[e.b]) { adj[e.a].push(e.b); adj[e.b].push(e.a); } });
  const bfs = src => {
    const dist = {}, par = {}, q = [src];
    dist[src] = 0; par[src] = null;
    while (q.length) {
      const u = q.shift();
      (adj[u] || []).forEach(v => { if (dist[v] != null) return; dist[v] = dist[u] + 1; par[v] = u; q.push(v); });
    }
    let far = src;
    Object.keys(dist).forEach(k => { if (dist[k] > dist[far]) far = k; });
    return { par: par, far: far };
  };
  const A = bfs(ids[0]);
  const B = bfs(A.far);
  const path = [];
  let cur = B.far;
  while (cur != null) { path.push(cur); cur = B.par[cur]; }
  path.reverse();
  /* 2026-10-19：主路太长就**折行**（蛇形）——60 个点的纯链一字排开是 1 万像素宽的画布，
     手机上根本没法看。8 个一行、行距 400、奇偶行反向 ⇒ 链还是连着的（只是折了几道弯）。
     主路 <= 8 时不折行，保持"一条主路横着走"的观感。 */
  const SP = 175, PER_ROW = 8, ROW_GAP = 400;
  const wrapSpine = path.length > PER_ROW;
  const onSpine = {};
  path.forEach((id, i) => {
    let x, y;
    if (wrapSpine) {
      const row = Math.floor(i / PER_ROW), col = i % PER_ROW;
      const dir = row % 2 === 0 ? 1 : -1;
      x = dir * ((col - (PER_ROW - 1) / 2) * SP);
      y = row * ROW_GAP + Math.sin(i * 0.9) * 20 + ((OD.hash32('sp' + id) % 40) - 20);
    } else {
      x = (i - (path.length - 1) / 2) * SP;
      y = Math.sin(i * 0.9) * 26 + ((OD.hash32('sp' + id) % 40) - 20);
    }
    pos[id] = { x: x, y: y };
    onSpine[id] = 1;
    parent[id] = null;
  });
  const q2 = path.slice();
  const seen = {};
  path.forEach(id => { seen[id] = 1; });
  while (q2.length) {
    const u = q2.shift();
    (adj[u] || []).forEach(v => { if (seen[v]) return; seen[v] = 1; parent[v] = u; q2.push(v); });
  }
  const subSize = (u, guard) => {
    let n = 1;
    (adj[u] || []).forEach(v => { if (parent[v] === u && guard < 200) n += subSize(v, guard + 1); });
    return n;
  };
  const attached = {};
  path.forEach(id => { attached[id] = []; });
  ids.forEach(id => {
    if (onSpine[id]) return;
    const p = parent[id];
    if (p != null && onSpine[p]) attached[p].push(id);
  });
  const placeSub = (u, baseAng, wedge) => {
    const kids = (adj[u] || []).filter(v => parent[v] === u);
    if (!kids.length) return;
    const size = {};
    kids.forEach(v => { size[v] = subSize(v, 0); });
    kids.sort((a, b) => (size[b] - size[a]) || (OD.hash32(a) - OD.hash32(b)));
    const total = kids.reduce((s, v) => s + size[v], 0);
    let a0 = baseAng - wedge / 2;
    kids.forEach(v => {
      const share = wedge * (size[v] / total);
      const ang = a0 + share / 2; a0 += share;
      const jit = 0.82 + (OD.hash32('j' + v) % 1000) / 1000 * 0.42;
      const L = 132 * jit;
      pos[v] = { x: pos[u].x + Math.cos(ang) * L, y: pos[u].y + Math.sin(ang) * L };
      placeSub(v, ang, Math.min(share * 0.92, Math.PI * 0.85));
    });
  };
  path.forEach((u, i) => {
    const list = attached[u].slice().sort((a, b) => (subSize(b, 0) - subSize(a, 0)) || (OD.hash32(a) - OD.hash32(b)));
    if (!list.length) return;
    const prevI = Math.max(0, i - 1), nextI = Math.min(path.length - 1, i + 1);
    let tx = pos[path[nextI]].x - pos[path[prevI]].x, ty = pos[path[nextI]].y - pos[path[prevI]].y;
    const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    const nx = -ty, ny = tx;
    const sides = [[], []];
    list.forEach((v, k) => { sides[k % 2].push(v); });
    sides.forEach((arr, si) => {
      const side = si === 0 ? -1 : 1;
      arr.forEach((v, k) => {
        const off = (k - (arr.length - 1) / 2) * 152;
        const dist = 158 + (OD.hash32('d' + v) % 46);
        pos[v] = { x: pos[u].x + tx * off + nx * side * dist, y: pos[u].y + ty * off + ny * side * dist };
        placeSub(v, Math.atan2(ny * side, nx * side), Math.PI * 0.95);
      });
    });
  });
  ids.forEach(id => {
    if (pos[id]) return;
    const h = OD.hash32('iso' + id);
    pos[id] = { x: ((h % 400) - 200), y: ((h >>> 9) % 300) - 150 };
  });
  _relaxMinDist(ids, pos, minD || 108);
  return { pos: pos, parent: parent };
}

/** 最小间距松弛（只推点，不改拓扑） */
function _relaxMinDist(ids, pos, minD) {
  for (let pass = 0; pass < 70; pass++) {
    let moved = 0;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const A = pos[ids[i]], B = pos[ids[j]];
        if (!A || !B) continue;
        let dx = B.x - A.x, dy = B.y - A.y;
        let len = Math.hypot(dx, dy);
        if (len >= minD) continue;
        if (len < 1e-6) { dx = 1; dy = 0; len = 1; }
        const push = (minD - len) / 2 + 0.5;
        A.x -= dx / len * push; A.y -= dy / len * push;
        B.x += dx / len * push; B.y += dy / len * push;
        moved++;
      }
    }
    if (!moved) break;
  }
}

/** 交叉修复 · 第一层：只连一个邻居的叶子绕父节点找空隙（落进相邻两条边夹出来的面里） */
function _repairLeaves(nodes, edges, pos, minD) {
  const ids = nodes.map(n => n.id);
  const deg = {};
  edges.forEach(e => { deg[e.a] = (deg[e.a] || 0) + 1; deg[e.b] = (deg[e.b] || 0) + 1; });
  const parentOf = {};
  edges.forEach(e => {
    if (deg[e.a] === 1) parentOf[e.a] = e.b;
    if (deg[e.b] === 1) parentOf[e.b] = e.a;
  });
  if (!Object.keys(parentOf).length) return;
  const cross = () => _regionCrossCount(nodes, edges, pos);
  const clear = (q, self) => {
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (id === self) continue;
      if (Math.hypot(pos[id].x - q.x, pos[id].y - q.y) < minD) return false;
    }
    return true;
  };
  for (let iter = 0; iter < 60; iter++) {
    const cr = _regionCrossPairs(edges, pos);
    if (!cr.length) break;
    let best = null;
    cr.slice(0, 8).forEach(pair => {
      pair.forEach(e => {
        [e.a, e.b].forEach(v => {
          const p = parentOf[v];
          if (!p || !pos[p]) return;
          const cur = pos[v];
          const base = Math.atan2(cur.y - pos[p].y, cur.x - pos[p].x);
          const r0 = Math.hypot(cur.x - pos[p].x, cur.y - pos[p].y);
          for (let da = -170; da <= 170; da += 5) {
            const ang = base + da * Math.PI / 180;
            for (let ri = 0; ri < 3; ri++) {
              const r = r0 * (0.72 + 0.28 * ri);
              if (r < minD * 0.85) continue;
              const q = { x: pos[p].x + Math.cos(ang) * r, y: pos[p].y + Math.sin(ang) * r };
              if (!clear(q, v)) continue;
              const old = pos[v];
              pos[v] = q;
              const n = cross();
              pos[v] = old;
              const cost = n * 1000 + Math.abs(da) * 0.6;
              if (!best || cost < best.cost) best = { v: v, q: q, cost: cost, n: n };
            }
          }
        });
      });
    });
    if (!best || best.n >= cr.length) break;
    pos[best.v] = best.q;
  }
}

/** 交叉对列表（内部用） */
function _regionCrossPairs(edges, pos) {
  const ccw = (a, b, c) => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
  const hit = (p1, p2, p3, p4) => ccw(p1, p2, p3) !== ccw(p1, p2, p4) && ccw(p3, p4, p1) !== ccw(p3, p4, p2);
  const out = [];
  for (let i = 0; i < edges.length; i++) {
    const e1 = edges[i], p1 = pos[e1.a], p2 = pos[e1.b];
    if (!p1 || !p2) continue;
    for (let j = i + 1; j < edges.length; j++) {
      const e2 = edges[j], p3 = pos[e2.a], p4 = pos[e2.b];
      if (!p3 || !p4) continue;
      if (e1.a === e2.a || e1.a === e2.b || e1.b === e2.a || e1.b === e2.b) continue;
      if (hit(p1, p2, p3, p4)) out.push([e1, e2]);
    }
  }
  return out;
}

/** 交叉修复 · 第二层：整棵子树绕父节点旋转（内部形状不变；只接受严格变好的旋转） */
function _repairSubtrees(nodes, edges, pos, parent, minD) {
  const ids = nodes.map(n => n.id);
  const n = ids.length;
  if (n < 3 || !parent) return;
  const idx = {};
  ids.forEach((id, i) => { idx[id] = i; });
  const P = ids.map(id => ({ x: pos[id].x, y: pos[id].y }));
  const E = edges.filter(e => idx[e.a] != null && idx[e.b] != null).map(e => [idx[e.a], idx[e.b]]);
  if (!E.length) return;
  const kids = ids.map(() => []);
  ids.forEach((id, i) => {
    const p = parent[id];
    if (p != null && idx[p] != null) kids[idx[p]].push(i);
  });
  const sub = ids.map(() => null);
  const collect = i => {
    let arr = [i];
    kids[i].forEach(k => { arr = arr.concat(collect(k)); });
    sub[i] = arr;
    return arr;
  };
  ids.forEach((id, i) => { if (parent[id] == null || idx[parent[id]] == null) collect(i); });
  const ccw = (a, b, c) => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
  const hit = (p1, p2, p3, p4) => ccw(p1, p2, p3) !== ccw(p1, p2, p4) && ccw(p3, p4, p1) !== ccw(p3, p4, p2);
  const crossCount = () => {
    let c = 0;
    for (let i = 0; i < E.length; i++) {
      for (let j = i + 1; j < E.length; j++) {
        const a = E[i], b = E[j];
        if (a[0] === b[0] || a[0] === b[1] || a[1] === b[0] || a[1] === b[1]) continue;
        if (hit(P[a[0]], P[a[1]], P[b[0]], P[b[1]])) c++;
      }
    }
    return c;
  };
  const collide = movedSet => {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (!movedSet[i] && !movedSet[j]) continue;
        if (Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y) < minD) return true;
      }
    }
    return false;
  };
  const order = [];
  ids.forEach((id, i) => {
    const p = parent[id];
    if (p == null || idx[p] == null) return;
    const s = sub[i] || [i];
    if (s.length >= n * 0.75) return;
    order.push({ i: i, size: s.length });
  });
  order.sort((a, b) => (a.size - b.size) || (ids[a.i] < ids[b.i] ? -1 : 1));
  if (!order.length) return;
  let base = crossCount();
  if (!base) return;
  for (let pass = 0; pass < 4 && base; pass++) {
    let improved = false;
    for (let oi = 0; oi < order.length && base; oi++) {
      const v = order[oi].i;
      const pIdx = idx[parent[ids[v]]];
      if (pIdx == null) continue;
      const moved = sub[v] || [v];
      const orig = moved.map(i => ({ x: P[i].x, y: P[i].y }));
      const movedSet = [];
      moved.forEach(i => { movedSet[i] = true; });
      let best = null;
      for (let da = -150; da <= 150; da += 10) {
        if (!da) continue;
        const ang = da * Math.PI / 180, ca = Math.cos(ang), sa = Math.sin(ang);
        moved.forEach((i, k) => {
          const dx = orig[k].x - P[pIdx].x, dy = orig[k].y - P[pIdx].y;
          P[i] = { x: P[pIdx].x + dx * ca - dy * sa, y: P[pIdx].y + dx * sa + dy * ca };
        });
        if (!collide(movedSet)) {
          const c = crossCount();
          if (c < base && (!best || c < best.c || (c === best.c && Math.abs(da) < Math.abs(best.da)))) best = { c: c, da: da };
        }
        moved.forEach((i, k) => { P[i] = { x: orig[k].x, y: orig[k].y }; });
      }
      if (best) {
        const a2 = best.da * Math.PI / 180, c2 = Math.cos(a2), s2 = Math.sin(a2);
        moved.forEach((i, k) => {
          const dx = orig[k].x - P[pIdx].x, dy = orig[k].y - P[pIdx].y;
          P[i] = { x: P[pIdx].x + dx * c2 - dy * s2, y: P[pIdx].y + dx * s2 + dy * c2 };
        });
        base = best.c;
        improved = true;
      }
    }
    if (!improved) break;
  }
  ids.forEach((id, i) => { pos[id] = { x: P[i].x, y: P[i].y }; });
}

/** 区域连通图数据（纯函数：会话 + 档案 → 节点/边/进度）。
    `opts.unlock(reg, s, campaign)` = 解锁判定（默认取 `OD.panelGame.regionUnlockState`，**唯一真源在 game.js**）；
    测试或其它调用方可显式传入。 */
OD.regionGraph = function (s, campaign, opts) {
  const o = opts || {};
  const ses = s || {};
  const regs = OD.allRegions(ses, campaign);
  /* 2026-09-25：**老档案的 `regions[]` 没有 `parent`**（层级是后加的）⇒ 区域图会画成"全是散点、
     没有环绕、线也乱"。读档时 `game.js load()` 会回填并落库，但**正在进行的会话**（还没重读档）
     与客机镜像也走这里 ⇒ 这里再按书里的实体表补一次（**只补空缺、只读判断**，缺什么补什么）。 */
  (function enrichHierarchy() {
    try {
      const findBook = OD.store && OD.store.findBook;
      const book = findBook && (findBook(ses.worldbook) || findBook(ses.script));
      const src = (book && book.regions) || [];
      if (!src.length) return;
      const byId = {};
      src.forEach(r => { if (r && r.id) byId[r.id] = r; });
      regs.forEach(r => {
        const s2 = byId[r.id];
        if (!s2) return;
        if (!r.parent && s2.parent) r.parent = s2.parent;
        if (r.distance == null && s2.distance != null) r.distance = s2.distance;
        /* 2026-09-25（用户第 2 条：按章节分块摆放）——`chapters` 同理要补：
           客机快照的 `regions` 映射（game.js）**只搬固定字段**、老档案也没有它，
           不补的话客机的区域图就"没有章信息 ⇒ 全图一块"，与房主长得不一样。 */
        if ((!r.chapters || !r.chapters.length) && s2.chapters && s2.chapters.length) r.chapters = s2.chapters.slice();
      });
    } catch (e) { /* 补不上就照旧画（不影响游戏） */ }
  })();
  const unlock = o.unlock || (OD.panelGame && OD.panelGame.regionUnlockState) ||
    (() => ({ unlocked: true, reason: '' }));
  const unlockedSet = new Set(ses.unlockedRegions || []);
  /* 2026-10-19 v2：布局改成"按连通关系长"，所以**边要先建好**（以前是先布局再建边，布局根本看不到边）。
     权重同旧口径（region.distance，缺省 6）；links 仍是"抄近路"（两端 distance 取平均）。 */
  const wOf = r => Math.max(1, Math.round(_num(r && (r.distance != null ? r.distance : (r.region && r.region.distance))) || 6));
  const seen = new Set(), edges = [];
  regs.forEach(r => {
    const a = r.from;
    if (!a || a === r.id || !regs.some(x => x.id === a)) return;
    const key = [a, r.id].sort().join('|');
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ a: a, b: r.id, kind: 'tree', w: wOf(r) });
  });
  regs.forEach(r => {
    (r.links || []).forEach(o => {
      if (!o || o === r.id || !regs.some(x => x.id === o)) return;
      const key = [r.id, o].sort().join('|');
      if (seen.has(key)) return;
      seen.add(key);
      const other = regs.find(x => x.id === o);
      edges.push({ a: r.id, b: o, kind: 'link', w: Math.max(1, Math.round((wOf(r) + wOf(other)) / 2)) });
    });
  });
  const pos = OD.regionLayout(regs, Object.assign({}, o, { edges: edges }));
  /* 2026-11-21：3D 与 2D 共用同一份 layout。只在书有 world3d 时覆盖坐标；
     多出来的运行时区域保持新布局，3D 视图会做节点集合校验、不静默错位。 */
  try {
    const findBook = OD.store && OD.store.findBook;
    const b3 = findBook && (findBook(ses.worldbook) || findBook(ses.script));
    if (b3 && b3.world3d && OD.world3d && OD.world3d.overlayPos) OD.world3d.overlayPos(b3, pos);
  } catch (e) { /* 没有书/没有 world3d 就照旧 */ }
  /* 2026-09-25 用户第 6 条：「子区域之间也有的路径这道约束让图变乱」——视图层要能"把跨大区域的
     连线收成一束"，所以每个节点带上**所属大区域 id**（= 顺着 `parent` 上溯到顶；没有 parent 就是自己）。
     ⚠ **只用 `parent`，不用 `from`**：`from` 是"前进依赖"（四章书里是一条横跨 50 个地点的链），
     拿它当层级会把全图并成一个簇、等于没分类。有环时按"遇到重复就停"截断（老档脏数据不崩）。 */
  const rootOfRegion = (() => {
    const cache = {};
    const find = id => {
      if (cache[id]) return cache[id];
      let cur = id, hops = 0;
      const walked = {};
      while (cur && hops++ < 64 && !walked[cur]) {
        walked[cur] = 1;
        const r = regs.find(x => x.id === cur);
        const p = r && r.parent ? r.parent : '';
        if (!p || p === cur || !regs.some(x => x.id === p)) break;
        cur = p;
      }
      cache[id] = cur;
      return cur;
    };
    return find;
  })();
  const nodes = regs.map(r => {
    const st = unlock(r, ses, campaign) || {};
    const p = pos[r.id] || { x: 500, y: 360 };
    return {
      id: r.id, name: r.name, desc: r.desc || '', level: r.level != null ? r.level : (ses.regionLevel || 1),
      kind: r.kind || '', npcs: (r.npcs || []).length, shops: (r.shops || []).length,
      cluster: rootOfRegion(r.id),
      /* 2026-09-25 用户第 2 条：「可以按照章节触发解锁顺序分块儿放置他们吗？」——
         章 = **数据级**字段（`region.chapters`），这里取"最早出现的章"给布局分块、给视图层画章节框；
         0 = 没有章信息（老书/夹具）⇒ 布局只有一块、视图也不画章节框（与从前一模一样）。 */
      chapter: (() => {
        const cs = (r.chapters || []).map(Number).filter(x => x > 0);
        return cs.length ? Math.min.apply(null, cs) : 0;
      })(),
      x: p.x, y: p.y,
      color: OD.regionColorOf(r),
      current: r.id === ses.regionId,
      unlocked: !!st.unlocked, reason: st.reason || '',
      visited: unlockedSet.has(r.id)
    };
  });
  /* 章节**块** = 这个地点所在**大区域**最早出现的章。为什么不用"地点自己的章"：
     一个片区里的地点可能属于不同章（深水城实测：12 个大区域里 8 个的成员章号不一致）——
     按地点自己的章画框，框会互相穿插（实测 **6 对框相交、98 个地点落在别章的框里**），
     而布局层是把**整个片区**当成一块搬的（`regionLayout` 的 `chapOfCluster`）。
     ⇒ 分块口径只有一处：**大区域最早的那一章**；框与块一一对应，框一定不叠。 */
  (function tagChapterBlock() {
    const minOf = {};
    nodes.forEach(n => {
      const c = n.cluster || n.id;
      const v = n.chapter > 0 ? n.chapter : 0;
      if (minOf[c] == null) minOf[c] = v;
      else if (v > 0 && (minOf[c] === 0 || v < minOf[c])) minOf[c] = v;
    });
    nodes.forEach(n => { n.block = minOf[n.cluster || n.id] || 0; });
  })();
  return {
    /* 2026-09-25：画布尺寸 = `regionLayout` 算出来的**内容尺寸**（区域多时比 1000×720 大），
       视图层拿它当"世界边界"做居中/钳制（原来写死 `o.w||1000` ⇒ 节点会画到世界之外）。 */
    nodes, edges, ghostEdges: _ghostEdgesOf(nodes, edges),
    isolated: nodes.filter(n => !edges.some(e => e.a === n.id || e.b === n.id)).map(n => n.id),
    width: (pos.w || o.w || 1000), height: (pos.h || o.h || 720),
    progress: { unlocked: nodes.filter(n => n.unlocked || n.visited).length, total: nodes.length, visited: unlockedSet.size }
  };
};

/* ---------------- **两层视图的派生图**（2026-09-26 用户第 2 项） ----------------
   用户原话：「当时我们约定的大区域节点和大区域内小节点互联的导航栏**没有实现**，全量大团开始后
   整个地图非常巨大卡得很……做成两个导航栏：一个只展示**大区域**连接点，另一个**当前区域只展示此大区域下的小区域**
   连接情况（玩家当前正呆着的地方），这样就不会所有都挤在一个画布了」。
   ⇒ 两个**纯函数**（零新状态；老档/客机兼容，因为都从 `regionGraph` 派生）：
     · `regionWorldGraph` = 只留簇根（大区域）+ 跨簇边归并（权重取该对最小 `distance`）；
     · `regionLocalGraph` = 只留某个片区内的子区域 + 同片区的边（**父节点自己不再画**，与冻结文档 §2 一致）。
   ⚠ 坐标**沿用全图那套世界坐标**（子区域本来就绕着父区域摆）⇒ 换层不跳点，`fitView` 只按当前层的包围盒取景。 */

/** 世界层（大区域之间）：节点 = 簇根；边 = 跨簇边**归并**成一条（权重取最小）。 */
OD.regionWorldGraph = function (s, campaign, opts) {
  const g = OD.regionGraph(s, campaign, opts);
  const byRoot = {};
  g.nodes.forEach(n => {
    const r = n.cluster || n.id;
    const bucket = byRoot[r] || (byRoot[r] = { self: null, members: [] });
    bucket.members.push(n);
    if (n.id === r) bucket.self = n;
  });
  const nameOf = id => ((OD.allRegions(s, campaign).find(x => x.id === id) || {}).name || id);
  const nodes = Object.keys(byRoot).map(r => {
    const b = byRoot[r];
    const self = b.self || b.members[0];
    const kids = b.members.filter(m => m.id !== r);
    return Object.assign({}, self, {
      id: r, name: self.id === r ? self.name : nameOf(r),
      /* 世界层是"片区"视角：解锁 = 自己本身解锁，或片区里**任何一个**子区域已解锁
         （否则"我在码头区的某个子区域里"时，世界层上的码头区会显示成锁着——那不对）。 */
      unlocked: b.members.some(m => m.unlocked),
      reason: self.reason || '',
      visited: b.members.some(m => m.visited),
      current: b.members.some(m => m.current),
      childCount: kids.length,
      npcCount: b.members.reduce((n2, m) => n2 + (m.npcs || 0), 0),
      level: Math.max.apply(null, b.members.map(m => m.level || 1)),
      /* 章 = 成员里最早的那一章（与 `block` 同一口径） */
      chapter: (function () {
        const cs = b.members.map(m => m.chapter || 0).filter(x => x > 0);
        return cs.length ? Math.min.apply(null, cs) : 0;
      })()
    });
  });
  const inWorld = new Set(nodes.map(n => n.id));
  const rootOf = id => { const n = g.nodes.find(x => x.id === id); return (n && n.cluster) || id; };
  const agg = {};
  g.edges.forEach(e => {
    const A = rootOf(e.a), B = rootOf(e.b);
    if (A === B || !inWorld.has(A) || !inWorld.has(B)) return;
    const key = [A, B].sort().join('|');
    if (!agg[key]) agg[key] = { a: A, b: B, kind: e.kind || 'tree', w: e.w || 6, count: 0, cross: true };
    agg[key].count++;
    agg[key].w = Math.min(agg[key].w, e.w || 6);     // 归并权重 = 该对里**最便宜**的那条
    /* 归并时**保留"有捷径"这个事实**：只要这对片区之间有一条 `links`（交叉连线/捷径），
       整条归并线就按 `link` 画（虚线）——否则世界层会丢掉"这里有条近路"的信息。 */
    if (e.kind === 'link') agg[key].kind = 'link';
  });
  const edges = Object.keys(agg).map(k => agg[k]);
  /* ⚠ **不发明假边**：冻结文档 §3 原写"跨簇边不足以覆盖所有大区域时补到连通"，但补出来的那条线
     在地图上**并不存在**（`travel` 走的是全图，玩家点它会被"没有连通的路线"挡掉）——那是撒谎。
     ⇒ 改成**如实标注孤岛**：不属于最大连通块的大区域打 `island: true`（视图层可据此提示
     "这块地还没接上路网"），数据层的问题交给 `verify-chapters` 的 E4/W2 守卫与生成器去修。 */
  (function markIslands() {
    if (nodes.length < 2) return;
    const adj = {};
    nodes.forEach(n => { adj[n.id] = []; });
    edges.forEach(e => { adj[e.a].push(e.b); adj[e.b].push(e.a); });
    const comp = id => {
      const seen = {}; const q = [id]; seen[id] = 1;
      while (q.length) { const c = q.pop(); (adj[c] || []).forEach(x => { if (!seen[x]) { seen[x] = 1; q.push(x); } }); }
      return Object.keys(seen);
    };
    const groups = [];
    const done = {};
    nodes.forEach(n => {
      if (done[n.id]) return;
      const c = comp(n.id);
      c.forEach(id => { done[id] = 1; });
      groups.push(c);
    });
    groups.sort((a, b) => b.length - a.length);
    groups.slice(1).forEach(g => g.forEach(id => {
      const n = nodes.find(x => x.id === id);
      if (n) n.island = true;
    }));
  })();
  /* 2026-10-19 v2：层图**各自布局**（不再沿用全图坐标）——世界层 12 点单独摆才可能 0 交叉；
     代价是切层时镜头按新图重取景（fitPending 本来就管这个）。 */
  /* ⚠ 不要拿全图的 width/height 当层画布基线——那会把世界层的画布撑成全图大小（实测 1636×1093，
     而它自己只需要 1135×720）。层画布一律按**自己这一层**的内容算（下限 1000×720）。 */
  const pos = OD.regionLayout(_layoutInputOf(nodes), { edges: edges, minD: 120 });
  nodes.forEach(n => { const p = pos[n.id] || { x: 0, y: 0 }; n.x = p.x; n.y = p.y; });
  return { nodes: nodes, edges: edges, ghostEdges: _ghostEdgesOf(nodes, edges), width: (pos.w || 1000), height: (pos.h || 720), world: true,
    progress: { unlocked: nodes.filter(n => n.unlocked || n.visited).length, total: nodes.length, visited: nodes.filter(n => n.visited).length } };
};

/** 本地层（某个大区域内的子区域之间）：节点 = **片区中心(hub) + 子区域**（2026-10-19 起中心也画）；
    边 = 两端都在这个片区里的边（from/links 派生，与全图同一套）。 */
OD.regionLocalGraph = function (s, campaign, parentId, opts) {
  const g = OD.regionGraph(s, campaign, opts);
  const nodes0 = g.nodes.filter(n => (n.cluster || n.id) === parentId);
  const self = nodes0.find(n => n.id === parentId) || null;
  const kids = nodes0.filter(n => n.id !== parentId);
  /* ===== 2026-10-21 用户（真机）第三节：本地层的**第三次口径**，前两次都错了 ===== */
  /* ① 2026-10-19（实验台 / gr329）：画出 🏛 片区中心当 hub —— 好看，但用户后来要求「父区域彻底不画」；
     ② 2026-10-20（gr334）：父区域不画、却**仍当布局锚点**，所有只经它相连的子区域各拉一条虚线
        汇聚到那个看不见的点 —— 用户真机：「所有的节点连线汇聚到同一个点是什么意思，这个纯多余」，
        并且「子区域为什么要围着片区中心？没有这么一说」。
     ③ **现在**：父区域连锚点都不当，本地层只按**子区域自己之间的关系**摆位。
        真正的难点 = 深水城里大量地点只写 from: 片区中心（城堡区 6 个里 5 个、海港区 5 个里 4 个），
        拿掉父节点后它们会全是孤点。处理办法：把它们挂到本片区的**主路地点**上 ——
        spine = 片区内真实连线度数最高的子区域（平手按 id hash，零 Math.random），
        语义也对得上：「都得从片区中心绕」≈「都从这一片最热闹的那个地方进出」。
        这条派生边只用于**布局 + 一条淡虚线**，不进 edges（不参与行程 / 解锁 / 消耗）。 */
  const nodes = kids;
  const ids = new Set(nodes.map(n => n.id));
  const realEdges = g.edges.filter(e => ids.has(e.a) && ids.has(e.b));
  const hubEdges = g.edges.filter(e =>
    (e.a === parentId && ids.has(e.b)) || (e.b === parentId && ids.has(e.a)));
  const deg = {};
  nodes.forEach(n => { deg[n.id] = 0; });
  realEdges.forEach(e => { deg[e.a] = (deg[e.a] || 0) + 1; deg[e.b] = (deg[e.b] || 0) + 1; });
  /* 主路地点怎么选（平手很常见：城堡区 6 个地点里 5 个只连父区域，度数全是 1）：
     ① 真实连线度数高者优先；② 被别的区域写进 from 的次数多者优先（"大家都从这儿进去"最像集散点）；
     ③ 最后按 id hash 定序（确定性，零 Math.random）。 */
  const refCount = {};
  try {
    (OD.allRegions(s, campaign) || []).forEach(r => {
      const f = r && r.from;
      if (f && ids.has(f)) refCount[f] = (refCount[f] || 0) + 1;
    });
  } catch (e) {}
  let spine = null;
  nodes.forEach(n => {
    if (!spine) { spine = n; return; }
    const d = deg[n.id] - deg[spine.id];
    if (d > 0) { spine = n; return; }
    if (d < 0) return;
    const r = (refCount[n.id] || 0) - (refCount[spine.id] || 0);
    if (r > 0) { spine = n; return; }
    if (r < 0) return;
    if (OD.hash32(n.id) < OD.hash32(spine.id)) spine = n;
  });
  const anchorEdges = spine ? hubEdges.map(e => {
    const kid = ids.has(e.a) ? e.a : e.b;
    return { a: kid, b: spine.id, kind: 'anchor' };
  }).filter(e => e.a !== e.b && ids.has(e.a)) : [];
  const layoutNodes = nodes.map(n => ({ id: n.id }));
  const layoutEdges = realEdges.concat(anchorEdges);
  const pos = OD.regionLayout(layoutNodes, { edges: layoutEdges, minD: 100 });
  nodes.forEach(n => { const p = pos[n.id] || { x: 0, y: 0 }; n.x = p.x; n.y = p.y; });
  return { nodes: nodes, edges: realEdges, anchorEdges: anchorEdges, spineId: spine ? spine.id : '',
    /* 本地层不用红色「未接线」告警（会让人以为图坏了）；真孤点由 anchorEdges 兜住。 */
    ghostEdges: _ghostEdgesOf(nodes, layoutEdges),
    width: (pos.w || 1000), height: (pos.h || 720), parent: self, local: true,
    progress: { unlocked: kids.filter(n => n.unlocked || n.visited).length, total: kids.length, visited: kids.filter(n => n.visited).length } };
};

/* ---------------- 区域转移的**消耗模型**（2026-09-25 用户第 2 项） ----------------
   用户原话：「为节点的连线加上消耗的时间（回合次数（就是那个过 buff 回合的）消耗 + 营地补给少量的消耗
   （背包里面随机消耗）+ 合并请求次数（……A-B 加入直连，但是 A 到 C 不直连，可 B 到 C 直连，
   玩家在 A，直接点击 C 并前往后，提示一个二级面板：将要经过：B，需要消耗：回合 x2……）」。
   口径（**抽象权重 → 人类可读消耗**，只在这一个地方换算：视图层与 game.js 都调它）：
     · 权重 = 边的"脚程"（`region.distance`，缺省 6）⇒ 路线消耗 = 路径权重之和（Dijkstra 最短路）；
     · **回合** = `ceil(权重 / 3)`，至少 1 —— 与"一次 DM 合并 = 一回合"同一把尺子
       （`s.turn` / `tickWorldEffects` 用它，所以"走远路会掉 buff"是自然结果）；
     · **营地补给** = 每跳掷 `1~4`（确定性 LCG，**不吃全局 Math.random**），背包不够就给到背包数为止（不阻断移动）；
     · **合并请求**（2026-09-26 用户第 5 项改口径）= **固定 1**：走一次就是换一次场景，不再随跳数增长
       （原来是"跳数 − 1 = 途经点数量" ⇒ 跨 3 区显示 ×2，见 `regionPlan` 末尾）。
   ⚠ **锁定区域不可途经**：玩家进不去的区域不能当"路过"。它出现在最短路上时这条路线
     整体不可行（**不静默绕远**）——由调用方（区域图）提示"需先解锁 X"。 */
/* 2026-09-26 用户第 2 项：**两层消耗模型**（`docs/区域连通图两层方案-2026-09-26.md` §4.1，用户当面确认）。
   用户原话：「小区域之间移动**只过回合 + 单次合并**，大区域之间移动**才额外计算营地补给**」。
   · 本地段（同一大区域内的子区域之间）：每个点（含终点）1 回合，**0 补给**；
   · 世界段（跨大区域）：**每段 10 回合**（会清掉大部分 buff，那是机制不是副作用）+
     **每段 40 补给值**（= `OD.REST_NEED`，一次长休的量；**不足 ⇒ 不让走**）；
   · 合并请求：**固定 1**（见 `regionPlan`）。
   ⚠ 旧的 `UNITS / SUPPLY_MIN / SUPPLY_MAX`（"回合 = ceil(权重/3)"、"每跳掷 1~4 件补给"）
     **不再是结算口径**，只为 `OD.travelSupplyRoll` 等历史引用保留。 */
OD.TRAVEL_COST = {
  UNITS: 3, SUPPLY_MIN: 1, SUPPLY_MAX: 4,
  LOCAL_TURN_PER_HOP: 1,
  WORLD_TURNS_PER_LEG: 10,
  WORLD_SUPPLY_PER_LEG: 40
};
/** 边表 → 邻接表（无向；同一条边只保留权重更小的那次） */
OD.travelGraph = function (edges) {
  const adj = {};
  const node = id => (adj[id] = adj[id] || []);
  (edges || []).forEach(e => {
    if (!e || !e.a || !e.b) return;
    const w = Math.max(1, Math.round(e.w || 6));
    node(e.a); node(e.b);
    const put = (from, to) => {
      const hit = adj[from].find(x => x.to === to);
      if (hit) hit.w = Math.min(hit.w, w);
      else adj[from].push({ to, w });
    };
    put(e.a, e.b); put(e.b, e.a);
  });
  return adj;
};
/** 营地补给的确定性掷骰（与 `stockRand` 同族的 LCG，**不碰全局随机流**——本项目铁律） */
OD.travelSupplyRoll = function (seedNum, n) {
  const count = Math.max(1, Math.floor(n || 1));
  const span = OD.TRAVEL_COST.SUPPLY_MAX - OD.TRAVEL_COST.SUPPLY_MIN + 1;
  let seed = (Math.abs(Math.round(seedNum || 0)) % 2147483646) + 1;
  const out = [];
  for (let i = 0; i < count; i++) {
    seed = (seed * 48271) % 2147483647;
    out.push(OD.TRAVEL_COST.SUPPLY_MIN + (seed % span));
  }
  return out;
};
/** **路线规划（唯一真源）**：`{ ok, reason, nodes, hops, legs, weight, turns, mergeCount, byRegion, linked }`
    · `nodes` = 含起终点的完整路径（起终点相邻就是 2 个）；
    · `legs` = 沿途的 `{ a, b, w }`（给"线长按消耗变化"用）；
    · `linked` = 起终点是否**相邻直连**（直连时 `weight` 就是这条线自己的权重，
      **不逐段累加** —— 用户要的"连线的抵达消耗权重"由此生效）。 */
OD.regionPlan = function (opts) {
  const o = opts || {};
  const from = o.from, to = o.to, edges = o.edges || [];
  const out = { from: from, to: to, ok: true, reason: '', nodes: [from], hops: 0, legs: [],
    weight: 0, turns: 0, mergeCount: 0, byRegion: [from], linked: false };
  if (!from || !to) { out.ok = false; out.reason = '缺少起终点'; return out; }
  if (from === to) return out;
  const byId = o.regionById || {};
  const adj = OD.travelGraph(edges);
  /* 2026-10-19 修（用户真机：「节点不能查看和前往了」的真凶之一）：
     起点/终点**不在边表里**时（区域被删、LLM 改名、老档指向不存在的地、或玩家站在一个没有连线的点），
     下面 Dijkstra 的 adj[u].forEach 会抛 TypeError ⇒ 整个节点弹窗都打不开（看着像"点节点没反应"）。
     这里补一个空邻接，让它走"没有连通的路线"的正常失败分支。 */
  if (!adj[from]) adj[from] = [];
  if (!adj[to]) adj[to] = [];
  const direct = (adj[from] || []).find(x => x.to === to);
  /* `linked` = **这一段就是一步**（不是"存在一条直连边"）：A→C 虽有直连边，但走 A→B→C 更便宜时
     玩家实际要经过 B ⇒ 必须弹面板。⚠ 所以要在**算完最短路之后**按"跳数==1"定，不能按"有没有边"定。 */
  /* Dijkstra（区域数最多一两百，数组选最小足够；权重恒正） */
  const dist = {}, prev = {}, done = {};
  Object.keys(adj).forEach(k => { dist[k] = Infinity; });
  dist[from] = 0;
  for (;;) {
    let u = null, best = Infinity;
    Object.keys(dist).forEach(k => { if (!done[k] && dist[k] < best) { best = dist[k]; u = k; } });
    if (u == null) break;
    if (u === to) break;
    done[u] = true;
    adj[u].forEach(e => {
      const nd = dist[u] + e.w;
      if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; }
    });
  }
  if (!isFinite(dist[to])) { out.ok = false; out.reason = '两地之间没有连通的路线'; return out; }
  const nodes = [to];
  for (let c = to; prev[c] != null && c !== from; c = prev[c]) nodes.unshift(prev[c]);
  out.nodes = nodes;
  out.hops = nodes.length - 1;
  out.linked = out.hops === 1;   // 一步到底 = 直连（见上面注释）
  for (let i = 0; i + 1 < nodes.length; i++) {
    const a = nodes[i], b = nodes[i + 1];
    const ea = (adj[a] || []).find(x => x.to === b);
    out.legs.push({ a: a, b: b, w: ea ? ea.w : 6 });
  }
  out.weight = out.legs.reduce((s, l) => s + l.w, 0);
  out.byRegion = nodes.slice(1);   // 途经点 = 路径去掉起点
  /* 锁定区域不可途经（终点自己的锁定由调用方先判掉） */
  if (o.lockedIdSet && o.lockedIdSet.size) {
    const bad = out.byRegion.filter(id => id !== to && o.lockedIdSet.has(id));
    if (bad.length) {
      out.ok = false;
      out.reason = '必须途经未解锁的区域：' + bad.map(id => (byId[id] && byId[id].name) || id).join('、');
      return out;
    }
  }
  /* ---------------- 2026-09-26 用户第 2 项：**两层的消耗模型**（口径见
     `docs/区域连通图两层方案-2026-09-26.md` §4.1，用户当面对过一遍） ----------------
     先把路径上的每一跳按"**同一个大区域内**（本地段）还是**跨大区域**（世界段）"分类：
       · 本地段：每个点（含终点）1 回合、**不吃营地补给**；
       · 世界段：每段 **10 回合** + **40 补给值**（= 一次长休的量；不足 ⇒ 调用方**阻断出发**）；
       · 合并请求：**固定 1**（用户拍板，见下）。
     ⚠ 大区域判定走 `parent` 上溯（`regionGraph` 已把 cluster 挂在节点上，优先用它）。 */
  const clusterOf = (function () {
    const cache = {};
    return function (id) {
      if (cache[id]) return cache[id];
      const seen = {};
      let cur = id, hops = 0, got = id;
      while (cur && hops++ < 64 && !seen[cur]) {
        seen[cur] = 1;
        const r = byId[cur] || {};
        if (r.cluster && byId[r.cluster]) { got = r.cluster; break; }
        const p = r.parent;
        if (!p || p === cur || !byId[p]) { got = cur; break; }
        cur = p; got = cur;
      }
      cache[id] = got;
      return got;
    };
  })();
  let localHops = 0, worldLegs = 0;
  /* ⚠ **单层书没有"大区域"可言**：整本书一个 `parent` 都没有（老剧本/LLM 没产层级的书）时，
     把每一跳都当成"跨大区域"（10 回合 + 40 补给值）是荒谬的——那本书根本没有"大区域"这个概念。
     ⇒ 只有**存在层级**时才区分本地段/世界段（与视图层 `hasHier` 同一判据，见 `gr110`）。 */
  const hasHier = Object.keys(byId).some(k => {
    const r = byId[k] || {};
    const p = r.parent;
    if (p && p !== k && byId[p]) return true;
    /* ⚠ 视图层（`regionGraph` 的节点）**只带 `cluster`、不带 `parent`**（根已经在上游算好了）
       ⇒ 只查 `parent` 会把"有层级"误判成"单层"，跨大区域就永远不扣补给了（实测踩到）。 */
    return !!(r.cluster && r.cluster !== k);
  });
  for (let i = 0; i + 1 < nodes.length; i++) {
    if (hasHier && clusterOf(nodes[i]) !== clusterOf(nodes[i + 1])) worldLegs++;
    else localHops++;
  }
  out.hasHier = hasHier;
  out.localHops = localHops;
  out.worldLegs = worldLegs;
  out.turns = localHops * OD.TRAVEL_COST.LOCAL_TURN_PER_HOP + worldLegs * OD.TRAVEL_COST.WORLD_TURNS_PER_LEG;
  out.suppliesNeed = worldLegs * OD.TRAVEL_COST.WORLD_SUPPLY_PER_LEG;   // 补给值（不是件数）
  /* 合并请求：**固定 1**（用户 2026-09-26 拍板：「一次区域转移 = 一次合并请求」，直连也是 1）。
     文档 `docs/区域连通图两层方案-2026-09-26.md` §4.1 原写"本地 hops−1 / 世界每段 1"，
     已被用户同一天的「**固定改为 1，不要出现 1 以上的数字**」覆盖——**以"固定 1"为准**。 */
  out.mergeCount = 1;
  return out;
};
/** 路线 → **"要扣什么 / 能不能走"**（唯一真源，2026-09-26 用户第 2 项换新口径）：
    `{ turns, mergeCount, suppliesNeed, have, blocked, reason, worldLegs, localHops }`
    · **补给按"补给值"算**（不再按件数、也不再每跳掷 1~4）：世界段 `suppliesNeed = 40 × 段数`；
    · `ctx.have`（= `OD.supplyTotal(s)`，补给总值）**不足 `suppliesNeed` ⇒ `blocked:true`**（用户拍板：
      "补给不足就不让走"——与长休的宽松口径不同）；
    · ⚠ 扣减**不在这里做**：调用方拿到 `suppliesNeed` 后走 `OD.takeSupplies(s, need)`（BG3 式凑齐扣除），
      本函数保持纯函数（测试/联机沿用同一份计划）。
    ⚠ 旧口径（`supplyIds` 件数 / `perLeg` 每跳掷 1~4）**已退场**；`OD.travelSupplyRoll` 保留但区域转移不再用。 */
OD.travelCostOf = function (plan, ctx) {
  const p = plan || {};
  const c = ctx || {};
  /* 2026-09-26 用户第 2 项：**cheat 1 时大区域移动不再消耗营地补给**（方便测试）——
     需求直接归零，连带不再有「补给不足」的阻断。视图层与结算层共用这一个判据。 */
  const cheat = !!c.cheat;
  const need = cheat ? 0 : Math.max(0, Math.round(p.suppliesNeed != null ? p.suppliesNeed : 0));
  const have = Math.max(0, Math.round(c.have != null ? c.have : 0));
  /* 2026-09-26 用户第 3b 项：**只在补给为 0 时阻断**（「不够」≠「为 0」）——
     0 < have < need 允许出发，但队伍损失体力（HP，见 game.js `applyTravelCost`），
     并且把背包里**剩下的补给全部吃掉**（不能「永远靠挨饿赶路」：吃完就真的为 0、下次才阻断）。 */
  const blocked = need > 0 && have <= 0;
  const shortfall = blocked ? 0 : Math.max(0, need - have);
  return {
    turns: p.turns || 0,
    mergeCount: p.mergeCount || 0,
    suppliesNeed: need,
    have: have,
    shortfall: shortfall,
    cheat: cheat,
    worldLegs: p.worldLegs || 0,
    localHops: p.localHops || 0,
    blocked: blocked,
    reason: blocked
      ? ('营地补给已耗尽（需要 ' + need + ' 补给值，背包为 0）——先找商人补给或长休')
      : (shortfall ? ('营地补给不够（需要 ' + need + '，背包只有 ' + have + '）——可强行赶路，但全队会损失体力') : '')
  };
};

/* ---------------- 大区域 → 默认抵达子区域（2026-09-26 用户第 4a 项） ----------------
   用户原话：「大区域移动后，默认不进任何小区域，需要点当前区域，然后再点前往，才能移动。
   每个大区域都应该有一个"默认抵达子区域"，大区域移动后优先抵达这个区域」。
   ⇒ 目标是**带子区域的大区域**时，队伍直接落到它的默认子区域（大区域本身没有 NPC/内容）。
   默认子区域的判据（确定性，三选一，越靠前越优先）：
     ① `region.defaultChild` 显式指定；
     ② 子区域里标了 `arrival:true` / `defaultArrival:true` 的那个；
     ③ 数据里**第一个**子区域（顺序稳定 ⇒ 每次抵达同一个地方）。 */
OD.defaultChildOf = function (region, regions) {
  if (!region || !region.id) return null;
  const list = regions || [];
  const kids = list.filter(r => r && r.id && r.parent === region.id && r.id !== region.id);
  if (!kids.length) return null;
  if (region.defaultChild) { const hit = kids.find(k => k.id === region.defaultChild); if (hit) return hit; }
  const marked = kids.find(k => k.arrival || k.defaultArrival);   // 编辑器里存的是 '1'/'true' 字符串 ⇒ 用真值判断
  return marked || kids[0];
};
/** 实际抵达的区域：目标是**带子区域的大区域** ⇒ 落到默认抵达子区域；否则就是目标自己。 */
OD.arrivalRegionOf = function (region, regions) {
  if (!region) return null;
  return OD.defaultChildOf(region, regions) || region;
};
/** 大区域子区域统计（用户第 5 项校验/提示用）：`{ hasHier, childless }`。
    `childless` = 自己不是子区域、却一个子区域都没有的"大区域"。 */
OD.regionChildStats = function (regions) {
  const list = (regions || []).filter(r => r && r.id);
  const rid = new Set(list.map(r => r.id));
  const isChild = r => !!(r.parent && rid.has(r.parent) && r.parent !== r.id);
  const kids = {};
  list.forEach(r => { if (isChild(r)) kids[r.parent] = (kids[r.parent] || 0) + 1; });
  return { hasHier: list.some(isChild), childless: list.filter(r => !isChild(r) && !kids[r.id]) };
};

/* ---------------- 营地补给（**补给值**体系 · 2026-09-26 从 game.js 收口到这里） ----------------
   ⚠ 为什么搬：区域转移的"跨大区域每段 40 补给值"与长休用的是**同一把尺子**（`REST_NEED = 40`），
     而原来这套只在 game.js 的闭包里 ⇒ `region-map.js` 根本拿不到 ⇒ 旧实现绕开它、去按
     `s.party[].inventory` 数 `camp-supplies` **件数**。而真正的背包是**会话级 `s.inventory`**
     （建团时塞了 4 件营地补给包 = 160 补给值），`s.party[].inventory` 是各角色的初始装备
     ⇒ 旧实现**基本永远数到 0**（"扣到 0 为止、不阻断"= 补给消耗形同虚设）。**一处口径，一处实现。** */
OD.REST_NEED = 40;                    // 一次长休 / 一个世界段的补给值
OD.SUPPLY_PER_PACK = 40;              // 营地补给包单件 = 40 补给值（= 一次长休）
/** 背包补给**总值**（物品 `supply` 字段累加；非字符串条目/查不到的 id 计 0） */
OD.supplyTotal = function (s) {
  return ((s && s.inventory) || []).reduce((sum, x) =>
    sum + ((typeof x === 'string' && (OD.findItem(x) || {}).supply) || 0), 0);
};
/** BG3 式最优挑选：选「补给和 ≥ need 且尽量接近、件数最少」的子集（每件只能用一次）。
    返回 `{ take: id[], sum }`；总补给不足返回 null。 */
OD.pickSupplies = function (s, need) {
  const items = [];
  ((s && s.inventory) || []).forEach(x => {
    if (typeof x !== 'string') return;
    const it = OD.findItem(x);
    if (it && it.supply > 0) items.push({ id: x, v: it.supply });
  });
  if (!items.length) return null;
  const want = Math.max(0, Math.round(need || 0));
  if (want === 0) return { take: [], sum: 0 };
  const CAP = want + 80;              // 上限 = need + 单件最大可能超量余量
  const INF = 1e9;
  const cnt = new Array(CAP + 1).fill(INF);
  const pre = new Array(CAP + 1).fill(-1);
  cnt[0] = 0; pre[0] = -2;
  items.forEach(it => {
    for (let sm = CAP - it.v; sm >= 0; sm--) {
      if (cnt[sm] !== INF && cnt[sm] + 1 < cnt[sm + it.v]) { cnt[sm + it.v] = cnt[sm] + 1; pre[sm + it.v] = it.id; }
    }
  });
  let bestSum = -1, bestCnt = INF;
  for (let sm = want; sm <= CAP; sm++) {
    if (cnt[sm] === INF) continue;
    if (bestSum < 0 || sm < bestSum || (sm === bestSum && cnt[sm] < bestCnt)) { bestSum = sm; bestCnt = cnt[sm]; }
  }
  if (bestSum < 0) return null;
  const take = [];
  let sm = bestSum;
  while (sm > 0 && pre[sm] !== -1) { take.push(pre[sm]); sm -= (OD.findItem(pre[sm]) || {}).supply || 0; }
  return { take: take, sum: bestSum };
};
/** 真扣：按上面挑出来的那几件从会话背包里各删一件。返回 `{ take, sum }`；不够返回 null（**不动背包**）。 */
OD.takeSupplies = function (s, need) {
  if (!s) return null;
  const picked = OD.pickSupplies(s, need);
  if (!picked) return null;
  picked.take.forEach(id => {
    const i = (s.inventory || []).indexOf(id);
    if (i >= 0) s.inventory.splice(i, 1);
  });
  return picked;
};

/** 已知 id 全集（新 id 避撞用——跨实体一把抓，因为 DM 引用是不分类型的字符串） */
OD.nwTakenIds = function (s, campaign) {
  const t = new Set();
  const add = x => { if (x && x.id) t.add(x.id); };
  OD.allRegions(s, campaign).forEach(add);
  OD.allEncounters(s, campaign).forEach(add);
  OD.allQuests(s, campaign).forEach(add);
  OD.allQuestItems(s, campaign).forEach(add);
  OD.nw(s).entries.forEach(add);
  OD.nw(s).npcs.forEach(add);
  ((s && s.npcs) || []).forEach(add);
  Object.keys((s && s.spawnedNpcs) || {}).forEach(id => t.add(id));
  Object.keys((s && s.spawned) || {}).forEach(r => ((s.spawned[r]) || []).forEach(id => t.add(id)));
  return t;
};
/** 快照切片（房主 → 客机）：客机要能看到运行时新建的地点/线索/任务等。
    与 worldLog 同理**必须裁剪**——renderSide 每次状态变更就全量广播，服务端单消息有上限（超限直接断连）。 */
OD.nwSlice = function (s) {
  const nw = OD.nw(s);
  return {
    regions: nw.regions.map(r => ({ id: r.id, name: r.name, level: r.level, desc: r.desc, from: r.from,
      unlockType: '', unlockRef: '', unlockNote: '', npcs: r.npcs, shops: r.shops, scene: r.scene })),
    encounters: nw.encounters.map(e => ({ id: e.id, label: e.label, level: e.level, region: e.region,
      enemies: (e.enemies || []).map(x => ({ type: x.type, count: x.count })),
      trigger: { keywords: (e.trigger && e.trigger.keywords) || [] } })),
    quests: nw.quests.map(q => ({ id: q.id, title: q.title, main: q.main,
      steps: (q.steps || []).map(st => ({ desc: st.desc, encounterId: st.encounterId })) })),
    questItems: nw.questItems.map(q => q.id),
    entries: nw.entries.map(e => ({ id: e.id, name: e.name, content: e.content, priority: e.priority,
      type: e.type, keywords: e.keywords, tags: e.tags, forceWith: [] })),
    // 运行时有名 NPC 的**本体**随 d.npcs（会话名册）同步——这里只带轻量记录，别把同一份对象传两遍
    npcs: nw.npcs.map(n => ({ id: n.id, name: n.name, role: n.role, region: n.region })),
    /* 2026-09-30 `gr188`：散落物（地面无人认领物品）——客机也要在【地面】面板看到并薅。
       ⚠ 漏这一条 = 客机面板永远空（同 unlockedEntries/worldLog 的"漏一处静默"教训）。 */
    ground: nw.ground.map(g => ({ id: g.id, name: g.name, regionId: g.regionId, inventory: (g.inventory || []).slice(),
      gold: g.gold || 0, note: g.note || '', emptied: !!g.emptied }))
  };
};
/** 系统分配 id（与龙套的 nextId 同构：长度起算 + while 避撞，不依赖持久计数器） */
OD.nwNextId = function (kind, s, campaign) {
  const k = OD.NW_KIND[kind];
  const p = (k && k.prefix) || (kind + '-new-');
  const taken = OD.nwTakenIds(s, campaign);
  let n = 1;
  while (taken.has(p + n)) n++;
  return p + n;
};

/* ============================================================
   MOD 法术池（spellPool）的**消费层**（2026-10-02 用户从 A 接续：把半成品的水管接上）
   ----------------------------------------------------------------------------
   背景（2026-10-01 用户第 4/5 条）：冒险书配比区可以**按 MOD 集合勾选**法术，勾选结果记进
   `book.spellPool`（+ `book.modPacks` 记账）。当时只做到「存 + 展示 + 记账」——
   **池子建好了没接上水管**：建团提示词、跑团 DM 提示词、施法者 NPC 的法术书都没用到它。

   这一层就是那根水管（一份数据，四个消费点）：
     ① `OD.spellRecOf(id)`   —— 法术 id → 归一记录（唯一真源：战斗技能表 → 车卡法术库 → MOD 条目）
     ② `OD.spellPoolOf(book)` —— 池内法术的归一记录 + **落不上的 id 如实计数**（绝不静默）
     ③ `OD.spellPoolPrompt(book, {mode})` —— 提示词文本（建团 / 跑团**共用同一份口径**）
     ④ `OD.npcSpellsByClass(cls, level, npc, pool)` —— 作者点名的法术**优先配给**用得了的施法者 NPC
        （机械保底：不靠 LLM 自觉，"模组的法术"在战斗里真的打得出来）

   与 `monsterPool` / `itemPool` 同一条纪律：池子是**作者意图层**（不受 CR/环级常规限制），
   但**落不到地上的 id 一律丢掉并计数**——静默丢弃 = "看着接上了其实没接"的第二类假绿。 */

/** 一个法术在池子里的**归一记录**（唯一真源）。
    解析序：① `OD.SKILLS`（战斗技能表——官方战斗化法术与 MOD 战斗法术都在这里，带 level/category）
            ② `OD.SPELLS[职业][环级]`（车卡法术库——叙事法术只在这里）
            ③ `OD.modData.findMod('spell', id)`（未合并/被停用的 MOD 条目——面板里勾了但当前没生效）
    三处都查不到 ⇒ `null`（悬空 id 不进提示词、不配给 NPC）。
    返回 `{id, name, level, category, combat, school, desc, classes}`（level：戏法 = 0）。 */
OD.spellRecOf = function (id) {
  const key = String(id == null ? '' : id).trim();
  if (!key) return null;
  const norm = (o, level, combat) => ({
    id: key, name: String((o && o.name) || key), level: Math.max(0, parseInt(level, 10) || 0),
    category: (o && o.category) || '', combat: !!combat, school: (o && o.school) || '',
    desc: String((o && o.desc) || ''), classes: (o && o.classes) || []
  });
  /* ① 战斗技能表（最权威：level/category 是引擎真读的那份） */
  const sk = (OD.SKILLS || {})[key];
  if (sk && (sk.category === 'spell' || sk.category === 'cantrip')) return norm(sk, sk.level, true);
  /* ② 车卡法术库（含 MOD 已合并进职业表的那一份——`classes` 就是从这里投影的） */
  const tables = OD.SPELLS || {};
  const clsKeys = Object.keys(tables);
  for (let i = 0; i < clsKeys.length; i++) {
    const t = tables[clsKeys[i]] || {};
    const lvKeys = Object.keys(t);
    for (let j = 0; j < lvKeys.length; j++) {
      const arr = t[lvKeys[j]];
      if (!Array.isArray(arr)) continue;
      const hit = arr.find(x => x && (x === key || x.id === key));
      if (!hit) continue;
      const ring = lvKeys[j] === 'cantrips' ? 0 : (parseInt(String(lvKeys[j]).replace('level', ''), 10) || 0);
      const o = (typeof hit === 'string') ? { name: hit } : hit;
      const rec = norm(o, (o && o.level != null) ? o.level : ring, !!sk);
      /* 只记**命中所在的**那一项，不穷举"这个法术还属于哪些职业"——穷举要再全库扫一遍
         （实测 3.4ms/次 ⇒ 建团 92 个 NPC 白花 300ms），而消费点（池配给）本来就是
         "拿这个 NPC 的职业表去查它在不在"，用不上穷举结果。 */
      rec.classes = [{ cls: clsKeys[i], level: ring }];
      return rec;
    }
  }
  /* ③ MOD 条目（停用/未合并：面板勾过、但现在不在运行时库里）——仍要认得出名字与环级 */
  const md = OD.modData;
  const mod = (md && md.findMod) ? md.findMod('spell', key) : null;
  if (mod) {
    const first = ((mod.classes || [])[0]) || {};
    const rec = norm(mod, (mod.level != null) ? mod.level : first.level, false);
    rec.classes = (mod.classes || []).slice();
    return rec;
  }
  return null;
};

/** 提示词/配给的**上限**（池子再大也只喂这么多条——token 预算；超出的如实报数，不静默截断）。 */
OD.SPELL_POOL_MAX = 24;

/** `book.spellPool` → `{rows, dropped, total, truncated}`（**唯一真源**）。
    · rows：能解析的记录（去重、按池内顺序、最多 `OD.SPELL_POOL_MAX` 条）
    · dropped：查不到的 id（MOD 被删/停用/手改坏了）——调用方必须让用户看得见
    · total：解析成功的**总数**（含被上限截掉的）；truncated：被上限截掉的条数 */
OD.spellPoolOf = function (book) {
  const src = (book && Array.isArray(book.spellPool)) ? book.spellPool : [];
  const rows = [], dropped = [];
  src.forEach(id => {
    const k = String(id == null ? '' : id).trim();
    if (!k) return;
    const rec = OD.spellRecOf(k);
    if (!rec) { if (dropped.indexOf(k) < 0) dropped.push(k); return; }
    if (!rows.some(r => r.id === rec.id)) rows.push(rec);
  });
  return { rows: rows.slice(0, OD.SPELL_POOL_MAX), dropped: dropped, total: rows.length,
    truncated: Math.max(0, rows.length - OD.SPELL_POOL_MAX) };
};

/** 当前会话所在这本书的池（`ensureNpcCombat` 的**缺省来源**）。
    ⚠ 解析不出会话/书 ⇒ 空池（**绝不猜**：拿错书的池比空池更糟）。显式传 `ctx.pool` 可覆盖。 */
OD.sessionSpellPool = function () {
  try {
    const s = (OD.session && OD.session.get) ? OD.session.get() : null;
    if (!s) return [];
    const id = s.worldbook || s.script;
    const book = (OD.store && OD.store.findBook && id) ? OD.store.findBook(id) : null;
    /* 书视图优先；老式"剧本 + 另一本世界书"配对时也算剧本层（`bookOfScript` 投影带 spellPool） */
    const src = book || ((OD.findScript && s.script) ? OD.bookOfScript(OD.findScript(s.script)) : null);
    return src ? OD.spellPoolOf(src).rows.map(r => r.id) : [];
  } catch (e) { return []; }
};

/** 法术池 → **提示词文本**（建团与跑团共用同一份口径；空池/无书 ⇒ `''`，调用方直接拼）。
    mode：`'campaign'`（建团：让任务物品/线索能承载这些法术）| `'dm'`（跑团：DM 怎么用它们）。 */
OD.spellPoolPrompt = function (book, opts) {
  const o = opts || {};
  const p = OD.spellPoolOf(book);
  if (!p.rows.length) return '';
  const lines = p.rows.map(r => r.id + '|' + r.name + '|' +
    (r.level === 0 ? '戏法' : r.level + ' 环') + (r.school ? '·' + r.school : '') + '|' + (r.combat ? '战斗' : '叙事'));
  const notes = [];
  if (p.truncated) notes.push('还有 ' + p.truncated + ' 个未列出（池子过大，只取前 ' + OD.SPELL_POOL_MAX + ' 个）');
  if (p.dropped.length) notes.push('⚠ ' + p.dropped.length + ' 个 id 在本机查不到（MOD 被删/停用？）已忽略：' + p.dropped.slice(0, 4).join('、'));
  const tail = notes.length ? '（' + notes.join('；') + '）' : '';
  if (o.mode === 'dm') {
    return '【本团法术特色（作者按 MOD 集合指定的自定义法术，格式：id|名称|环级|战斗/叙事）】' + lines.join('；') + tail +
      '。用法：① 施法者 NPC 的法术书**已经**按职业与环级优先带上它们（战斗里直接打得出来）；' +
      '② 你可以在叙事里让它们出现（念咒、典籍、卷轴、法术痕迹），但**不要自己编数值、也不要另造一个同名法术**；' +
      '③ 玩家若在场景里找到记载它们的卷轴/典籍，那是本团的正当线索。';
  }
  return '【本书 MOD 法术（作者在冒险书里点名的自定义法术，格式：id|名称|环级|战斗/叙事）】' + lines.join('；') + tail +
    '。要求：① 本团要**看得见这些法术**——你生成的任务物品/线索里凡是"记载法术的卷轴 / 法典 / 残页 / 石板"，' +
    '**照抄上面某个法术的名字**写进 name/desc（别再自己编一个同义法术）；' +
    '② **不要给法术编数值**（引擎按法术库跑）；③ 施法者 NPC 的法术书由系统自动配（会优先带这些法术），你不用写 spells。';
};

/* ============================================================
   NPC 战斗数据生成（2026-08-31 用户定稿：法术不再由 LLM 生成——
   系统按职业+等级从职业法术库自动随机选择；背包在档案校验成功后按物品库随机追加 1~5 种（各 1~5 件））
   ============================================================ */
/** 职业+等级 → 结构化法术书 { cantrips: [], level1: [], ... }（buildSkills 按此挂战斗技能）
    法术环级上限 = ⌈level/2⌉（1-2 级 1 环 / 3-4 级 2 环 … 11+ 级 6 环）；戏法随机 2-4、每环随机 1-2；
    2026-08-31 修：只从**战斗法术**池抽（SKILLS 有战斗条目——叙事法术如交友术/法师之手无 SKILLS，
    原全表随机约 26% 概率全抽叙事 → NPC 开战零法术变纯近战）；全落空时保底补 1 个战斗法术 */
/* ⚠ 2026-09-28 `gr168`：NPC 的**法术/子职业**随机改用**私有确定性源**（按 id 定死）。
   根因：`gr167` 的 `enrichNpc` 给书里的 NPC 补上职业后，`npcSpellsByClass`/`npcSubclass`
   才开始**吃全局 `Math.random`**——而 battle-flow 把全局 Math.random 打桩成一条连续 LCG
   ⇒ 消耗数一变，**整条骰序平移**（实测 6 条真红：先攻序漂移 ⇒ 开战第一行动者不再是玩家 ⇒ 技能条全空）。
   这与"商人货架用私有 `stockRand`"是同一条教训的第二次应用；顺带让同一 NPC 的法术书**读档不漂移**。
   ⚠ `npcFeats`/`npcLoot` **故意不动**（它们一直都在吃 Math.random，保持与历史基线逐位一致）。 */
let npcSeed = 12345;
function npcRand() { npcSeed = (npcSeed * 48271) % 2147483647; return npcSeed / 2147483647; }
function npcSeedFrom(x) {
  const k = String((x && x.id) || (x && x.name) || x || 'npc');
  npcSeed = (OD.hash32 ? OD.hash32(k) : 0) % 2147483647;
  if (!npcSeed) npcSeed = 12345;
}
/** **独立私有骰源**（2026-09-29 `gr172`）：给"要随机、但**不许吃全局 `Math.random`**"的地方用
    （龙套通用 stat block 的抽取）。battle-flow 把全局 `Math.random` 打桩成一条连续 LCG
    ⇒ 任何新消耗都会**整条骰序平移**（`gr169` 的教训）。返回一个自带种子的闭包：
    与 `npcRand` 的模块级状态**互不干扰**，且同一个 `seedStr` ⇒ 同一串数（同一龙套读档不换人）。 */
/** **additem 关键字别名**（2026-09-29 `gr179` 用户实测：搜「复生」只出权杖/石牌，找不到 `scroll-revivify`——
    因为卷轴叫「卷轴·回生术」、法术叫「回生术」，而玩家的叫法是「复生术」）。搜索时一并匹配这些别名。 */
OD.ITEM_ALIAS = {
  'scroll-revivify': ['复生术', '复活术', '起死回生'],
  'scroll-raise-dead': ['复生', '死者复生', '完全复活'],
  'scroll-speak-with-dead': ['死者交谈', '问尸', '通灵'],
  'scroll-knock': ['敲击术', '开锁', '开锁术'],
  'scroll-arcane-lock': ['秘法锁', '锁门'],
  'scroll-detect-magic': ['侦测魔法'],
  'scroll-identify': ['鉴定术', '辨识'],
  'scroll-dispel-magic': ['解除魔法']
};
OD.npcRngFor = function (seedStr) {
  let s = (OD.hash32 ? OD.hash32(String(seedStr)) : 0) % 2147483647;
  if (!s) s = 12345;
  return function () { s = (s * 48271) % 2147483647; return s / 2147483647; };
};
/** ⚠ 2026-10-02：第 4 参 `pool` = 冒险书的 **MOD 法术池**（作者点名的法术，见上方消费层注释）——
    给了就**优先配给**（纯确定性、不吃 `npcRand`：见函数尾部的池优先块）。 */
OD.npcSpellsByClass = function (cls, level, npc, pool) {
  const out = {};
  npcSeedFrom(npc || { id: String(cls || "") + "|" + (level || 1) });   // 同一个人 → 同一本法术书
  const cid = OD.clsId(String(cls || ''));
  const table = OD.SPELLS && OD.SPELLS[cid];
  if (!table) return out;   // 非施法职业（战士/盗贼等）→ 无法术
  const lv = Math.max(1, Math.min(20, parseInt(level, 10) || 1));
  // 2026-09-21 修：环级上限由 `Math.min(6, …)` 放开到 **9**——「放开法术位」后满施法者 L13+ 有 7/8/9 环位，
  //   原写死 6 会让高等级 NPC 施法者永远抽不到 7-9 环法术（官方满施法者 L17 起有 9 环）。
  //   注：`⌈lv/2⌉` 与官方满施法者进度一致到 L17，之后官方封顶 9 环 → 这里用 min(9, …)。
  const maxRing = Math.min(9, Math.ceil(lv / 2));
  const battle = arr => (arr || []).filter(s => s && s.id && OD.SKILLS && OD.SKILLS[s.id]);   // 战斗法术（有 SKILLS 条目）
  const pick = (arr, n) => {
    const src = battle(arr);
    if (!src.length) return [];
    const got = [];
    const k = Math.min(n, src.length);
    for (let i = 0; i < k; i++) got.push(src.splice(Math.floor(npcRand() * src.length), 1)[0].id);
    return got;
  };
  out.cantrips = pick(table.cantrips, 2 + Math.floor(npcRand() * 3));   // 2-4 个战斗戏法
  for (let ring = 1; ring <= maxRing; ring++) {
    out['level' + ring] = pick(table['level' + ring], 1 + Math.floor(npcRand() * 2));   // 每环 1-2 个战斗法术
  }
  // 保底：全部落空（该职业表战斗法术太少/等级太低）→ 从可用环级战斗法术补 1 个
  if (!out.cantrips.length && !Object.keys(out).some(k => (out[k] || []).length)) {
    const all = [];
    for (let ring = 1; ring <= maxRing; ring++) {
      battle(table['level' + ring]).forEach(s => all.push({ ring, id: s.id }));
    }
    if (all.length) {
      const c = all[Math.floor(npcRand() * all.length)];
      out['level' + c.ring] = [c.id];
    }
  }
  /* ---- 2026-10-02：**作者点名的 MOD 法术优先配给**（`spellPool` 的机械消费点）----
     口径与 `monsterPool`（"本团敌人的**首选来源**"）一致：池内法术只要**本人这个职业、这个环级真能用**
     就进他的法术书 ⇒「模组的法术」在战斗里真的打得出来，不靠 LLM 自觉（LLM 根本不用写 spells）。
     ⚠ 四条硬约束（踩过的坑都在里面）：
       ① **绝不吃 `npcRand`**：那是共享的确定性源（`gr168`），多掷一次会把其后**所有** NPC 的法术书
          整体平移 ⇒ battle-flow 的骰序型断言假红。这里全程**纯确定性**（按池内顺序取）。
       ② 越界一律跳过：环级 > ⌈level/2⌉（本人施不了）/ 该职业这一环的表里没有它 / 不在战斗技能表
          （**叙事法术不进战斗法术书**——与上面"只抽战斗法术"同一条纪律）。
       ③ 幂等：同一个人 + 同一个池 ⇒ 同一本法术书（读档不漂移）。
       ④ 限量：每环最多补 1 个、整本最多 4 个（法术书别膨胀；池子大时前面的先来）。 */
  const poolIds = Array.isArray(pool) ? pool : [];
  if (poolIds.length) {
    const perRing = {}, taken = {};
    let added = 0;
    for (let i = 0; i < poolIds.length && added < 4; i++) {
      const rec = OD.spellRecOf ? OD.spellRecOf(poolIds[i]) : null;
      if (!rec || !rec.combat) continue;                                     // ②-a 非战斗法术（或查不到）
      const ring = Math.max(0, rec.level || 0);
      if (ring > maxRing) continue;                                          // ②-b 本人环级够不着
      const key = ring === 0 ? 'cantrips' : 'level' + ring;
      const avail = Array.isArray(table[key]) ? table[key] : [];
      if (!avail.some(x => x && (x === rec.id || x.id === rec.id))) continue; // ②-c 该职业这一环没有它
      const cur = out[key] = out[key] || [];
      if (cur.indexOf(rec.id) >= 0 || taken[rec.id]) continue;
      if (perRing[key]) continue;                                            // ④ 每环 1 个
      cur.push(rec.id); taken[rec.id] = 1; perRing[key] = 1; added++;
    }
  }
  return out;
};
/** 扁平法术 id 列表 → 结构化法术书（LLM/词条花名册转换——SKILLS.level 定位环级；非战斗法术自然跳过） */
OD.npcSpellsFromFlat = function (list) {
  const out = {};
  (list || []).forEach(id => {
    const sk = OD.SKILLS && OD.SKILLS[id];
    if (!sk || (sk.category !== 'spell' && sk.category !== 'cantrip')) return;
    const key = sk.level > 0 ? 'level' + sk.level : 'cantrips';
    (out[key] = out[key] || []).push(id);
  });
  return out;
};
/** NPC 子职业（职业子职业表里选一个——法术/特性随 buildSkills 生效）
    ⚠ `gr168`：改走**私有确定性源**（见上方 `npcRand` 注释：吃全局 Math.random 会平移战斗骰序）。 */
OD.npcSubclass = function (cls, npc) {
  const cid = OD.clsId(String(cls || ''));
  const subs = OD.SUBCLASSES && OD.SUBCLASSES[cid];
  if (!subs || !subs.length) return '';
  npcSeedFrom(npc || { id: cid });
  return subs[Math.floor(npcRand() * subs.length)].id;
};
/** NPC 专长随机（0-1 个，排除属性提升——50% 概率无） */
OD.npcFeats = function () {
  const pool = (OD.FEATS || []).filter(f => f && f.id && f.id !== 'asi');
  if (!pool.length || Math.random() < 0.5) return [];
  return [pool[Math.floor(Math.random() * pool.length)].id];
};
/** NPC 背包补全（保留既有 inventory，追加 1~5 种物品、每种 1~5 件——珍稀度按等级门控，排除货币；
    _looted 持久标记幂等——随存档/快照往返，旧档读档迁移后也只补一次） */
OD.npcLoot = function (npc) {
  if (!npc || npc._looted) return;
  const lv = npc.level || 1;
  const pool = (OD.ITEMS || []).filter(it => it && it.id !== 'gold' && it.category !== 'currency' &&
    !(it.rarity === '传说' && lv < 10) && !(it.rarity === '非常稀有' && lv < 7) && !(it.rarity === '稀有' && lv < 5));
  if (pool.length) {
    const add = [];
    const k = 1 + Math.floor(Math.random() * 5);   // 1~5 种
    for (let i = 0; i < k; i++) {
      const it = pool[Math.floor(Math.random() * pool.length)];
      const qty = 1 + Math.floor(Math.random() * 5);   // 每种 1~5 件
      for (let j = 0; j < qty; j++) add.push(it.id);
    }
    npc.inventory = (npc.inventory || []).concat(add);
  }
  npc._looted = true;   // 2026-08-31 可枚举持久标记：存档/快照携带——load 迁移不重复追加
};
/** 物品 id 数组 → **去重计数**（保持首次出现顺序）：`['a','a','b'] ⇒ [{id:'a',n:2},{id:'b',n:1}]`。
    2026-09-29 `gr173` 用户真机：「随身 伪装刺青、伪装刺青……**相同物品应该堆叠**」——
    `npcLoot` 本来就会给同一种物品压 1~5 件（合法：5 瓶药 = 5 个物品），所以**只在显示层堆叠**，
    数据层保持"一件一个 id"的扁平数组（偷窃/装备/掉落都按逐件语义走）。 */
OD.stackList = function (ids) {
  const out = [], at = {};
  (ids || []).forEach(id => {
    if (at[id] == null) { at[id] = out.length; out.push({ id: id, n: 0 }); }
    out[at[id]].n++;
  });
  return out;
};
/** 玩家这句话是不是**对场上某个 NPC 动手**（2026-09-29 $gr173$ 用户真机：在聊天框说「趁他不注意，发起攻击」，
    DM 却去触发【预设遭遇】刷了一队强盗）⇒ 返回命中的**在场 NPC id 列表**。纯函数、零 token、可单测：
    ① 必须有攻击动词；② 必须点名某个在场 NPC（全名或去掉姓氏分隔符后的短名）。判不出来返回 $[]$（不猜）。 */
OD.attackIntentNpcs = function (text, npcs) {
  const t = String(text || '');
  if (!t) return [];
  const verbs = ['攻击', '偷袭', '动手', '开打', '砍', '捅', '杀', '拔刀', '拔剑', '出手', '揍', '打他', '打她'];
  if (!verbs.some(v => t.indexOf(v) !== -1)) return [];
  const hit = [];
  (npcs || []).forEach(n => {
    if (!n || !n.name || n.status === 'dead') return;
    const full = String(n.name);
    const short = full.replace(/[·•\.].*$/, '');
    if (t.indexOf(full) !== -1 || (short.length >= 2 && t.indexOf(short) !== -1)) hit.push(n.id);
  });
  return hit;
};
/** **攻击意图纠偏**（`gr173` 用户真机：在聊天框说「趁他不注意，发起攻击」，DM 却去触发【预设遭遇】
    刷了一队强盗，而场上的三个人没打起来）。规则层纯函数（零 DOM、可单测）：
    入参 `resp` = DM 响应对象（**会被就地改写 triggers**）、`text` = 本轮玩家行动合并文本、
    `npcs` = 场上 NPC 列表。返回 `null`（不用纠偏）或 `{ ids, dropped }`：
      · `ids` = 玩家**点名的**在场 NPC + **他们的同阵营者**（与阵营卷入判定同一口径：中立不拉帮结派）；
      · `dropped` = 被丢弃的 `combat`（预设遭遇）触发条数——用户要的就是「**不**触发预设遭遇」。
    三条**不纠偏**的情形（返回 null）：① 文本里没有攻击意图（`attackIntentNpcs` 为空）；
    ② DM 已经写了**打中同一批人**的 `npc-combat`（尊重 DM，别抢它的活）；③ `resp` 不是对象。
    ⚠ 只改 `triggers`：叙事 / 发放 / 世界变更一律不碰（别的字段原样留给后面的白名单过滤）。 */
OD.attackIntentFixup = function (resp, text, npcs) {
  if (!resp || typeof resp !== 'object') return null;
  const list = npcs || [];
  const aims = OD.attackIntentNpcs(text, list.filter(x => x && x.status !== 'dead'));
  if (!aims.length) return null;
  const trs = Array.isArray(resp.triggers) ? resp.triggers : [];
  if (trs.some(tr => tr && tr.type === 'npc-combat' && (tr.npcIds || []).some(id => aims.indexOf(id) !== -1))) return null;
  const ids = aims.slice();
  const facs = {};
  aims.forEach(id => { const n0 = list.find(x => x && x.id === id); if (n0 && n0.faction && n0.faction !== '中立') facs[n0.faction] = 1; });
  list.forEach(x => { if (x && x.status !== 'dead' && x.faction && facs[x.faction] && ids.indexOf(x.id) < 0) ids.push(x.id); });
  const dropped = trs.filter(tr => tr && tr.type === 'combat').length;
  resp.triggers = trs.filter(tr => !(tr && tr.type === 'combat')).concat([{ type: 'npc-combat', npcIds: ids }]);
  return { ids: ids, dropped: dropped };
};

/** 2026-10-21 用户第 E1 条（真机）：**DM 想开战之前先预检**「这批 NPC / 这场遭遇到底是不是当前区域能触发的」。
    用户原话：「我建议 DM 要试图开战时，先预检测一下，当前 LLM 想开战的 NPC、遭遇、怪物到底是不是
    这个区域能触发的」——移动现在会随合并消息一起发给 DM，DM 手里的区域理应永远是最新的；
    这一道只是**最后护栏**（防它引用上一个区域的遭遇 / 已经被移动甩在身后的人）。
    规则层纯函数（零 DOM、可单测）：
      ctx = { enc, regionId, regionName(id), regionExists(id), rootOf(id), present: [在场 NPC id] }
    返回 { ok:true, ids, dropped? } 或 { ok:false, reason }；
    · combat：遭遇自带 region，且与当前区域**不在同一个大片区** ⇒ 不通过；
    · npc-combat：只保留**在场**的那几个（全都不在 ⇒ 不通过；部分不在 ⇒ 裁掉并回告 DM）。
    ⚠ 缺席字段一律**放行**（没写 region 的遭遇、空 ctx）——预检只拦「明确打错地方」的情况。 */
OD.dmBattlePrecheck = function (tr, ctx) {
  const o = ctx || {};
  if (!tr || typeof tr !== 'object') return { ok: false, reason: '触发条目不是对象' };
  if (tr.type === 'combat') {
    const enc = o.enc;
    if (!enc) return { ok: false, reason: '这场遭遇在本局档案里不存在' };
    const er = String(enc.region || '');
    const here = String(o.regionId || '');
    if (!er || !here || er === here) return { ok: true, ids: [] };
    /* 2026-10-21 gr341（全量回归抓到，真 bug）：遭遇的 region 可能是**悬空 id**——演示剧本把"伏击"写死
       `region:'r1'`，而本局真实区域是 fl-tavern / fl-city / fl-forest ⇒ 旧代码从不校验、照打；
       新预检若拿它当"另一个区域"就会把**正当遭遇**永远拦下（真机表现：打「伏击」DM 说开战却一场都不打）。
       口径与上面一致：**只拦"明确打错地方"**，解析不出的 region = 没有可用信息 ⇒ 放行。 */
    if (o.regionExists && !o.regionExists(er)) return { ok: true, ids: [] };
    let same = false;
    try { same = !!(o.rootOf && o.rootOf(er) && o.rootOf(er) === o.rootOf(here)); } catch (e) { same = false; }
    if (same) return { ok: true, ids: [] };
    return { ok: false, reason: '「' + (enc.label || enc.id) + '」属于「' +
      (o.regionName ? o.regionName(er) : er) + '」，不在当前区域' };
  }
  if (tr.type === 'npc-combat') {
    const want = (tr.npcIds || []).filter(Boolean);
    if (!want.length) return { ok: false, reason: '没有指定要打谁' };
    const present = o.present || [];
    const ids = want.filter(id => present.indexOf(id) !== -1);
    if (!ids.length) return { ok: false, reason: '想打的人都不在当前区域（' + want.length + ' 名）' };
    return { ok: true, ids: ids, dropped: want.filter(id => ids.indexOf(id) === -1) };
  }
  return { ok: true, ids: [] };
};
/* ============================================================================
   NPC 属性基建（2026-09-28 `gr167` 用户拍板：种族/职业/子职业/等级/属性/法术）
   ----------------------------------------------------------------------------
   用户口径（原话摘）：
   · 「不是共用一套建卡器，是**共用一套数据**」——种族/子种族/职业/子职业/法术/专长/物品取自同一批表；
   · 「避免骰子是肯定」——关键 NPC 的数值**确定化**（按 id 哈希，不吃 Math.random）；
   · 「level 需要修正……随章节推进，怪物、NPC 等级越来越高，越来越难打是必然」，
     「非主线剧情 NPC 除外，它们里面可以有软弱的平民和普通的动物之类的弱单位」；
   · 「92 人是剧本关键人，龙套也要有属性丰富……龙套池走符合**当前区域 CR 等级**的纯随机数据」；
   · 身份一次性由 LLM 补进书，**数值全本地派生**（token 只花在"身份与气质"上）。
   三条铁律：
   ① **身份落库、数值不落库**：存档只存 `race/subrace/cls/subclass/level/tier`，
      HP/AC/攻击/属性/法术每次读档按身份+等级**重算**（确定化 ⇒ 不膨胀、不漂移）。
   ② **模组给的数值优先**：真书 58/92 自带 `hp/ac/attackBonus/damageDice`（曼松 256、瑞纳尔 66…），
      那是权威值，派生只在缺字段时补；并且**用它们反推等级**（`npcLevelOf`）。
   ③ **弱单位允许低档**：`tier:'weak'`（平民/动物/跑腿）走 chapter band −3，不打肿脸充"有分量"。
   ============================================================================ */
/** 章节 → 基准等级（用户：「随章节推进，怪物、NPC 等级越来越高」）。缺章节时用区域等级兜底。 */
OD.NPC_CHAPTER_BAND = { 1: 2, 2: 4, 3: 6, 4: 8 };
/** 剧情分量 → 等级偏移。`weak` 就是用户说的"软弱的平民和普通的动物"。 */
OD.NPC_TIER_OFF = { weak: -3, support: 0, main: 2, boss: 4 };
/** NPC 精英数组（DMG：有职业等级的 NPC 用固定数组，**不掷骰**）。 */
OD.NPC_ELITE = [15, 14, 13, 12, 10, 8];
OD.NPC_ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
/** 职业 → 属性优先级（精英数组按它落位；与 PC 建卡同一批职业数据）。 */
OD.NPC_CLASS_PRIORITY = {
  fighter: ['str', 'con', 'dex', 'wis', 'cha', 'int'],
  barbarian: ['str', 'con', 'dex', 'wis', 'cha', 'int'],
  paladin: ['str', 'cha', 'con', 'wis', 'dex', 'int'],
  ranger: ['dex', 'wis', 'con', 'str', 'cha', 'int'],
  monk: ['dex', 'wis', 'con', 'str', 'cha', 'int'],
  rogue: ['dex', 'int', 'con', 'wis', 'cha', 'str'],
  cleric: ['wis', 'con', 'cha', 'str', 'dex', 'int'],
  druid: ['wis', 'con', 'dex', 'int', 'cha', 'str'],
  wizard: ['int', 'con', 'dex', 'wis', 'cha', 'str'],
  sorcerer: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
  warlock: ['cha', 'con', 'dex', 'wis', 'int', 'str'],
  bard: ['cha', 'dex', 'con', 'wis', 'int', 'str'],
  artificer: ['int', 'con', 'dex', 'wis', 'cha', 'str']
};
/** 是否施法职业（`OD.SPELLS` 有该职业的法术表 ⇒ 满施法者/半施法者都算）。 */
OD.npcIsCaster = function (cls) {
  const id = OD.clsId ? OD.clsId(String(cls || '')) : String(cls || '');
  return !!(id && OD.SPELLS && OD.SPELLS[id]);
};
/** 等级 → **CR**（2026-09-29 `gr172` 用户 + 朋友评测后修"低估"）：
    5e 的经验法则：**有职业等级的 NPC ≈ 等级的一半**；施法者（法术表非空）+1 —— 他们比同级战系更硬。
    低等级给分数串（1/8、1/4、1/2，与本项目 `crByHp`/怪物库同一种写法，`OD.crValue` 能解析）。
    ⚠ 之前「攻击 NPC」那条按 **HP** 估 CR（`crByHp`）⇒ 拿到完整职业特性后仍被当小怪，经验值也偏低。 */
OD.crOfLevel = function (level, opts) {
  const lv = Math.max(1, Math.min(20, Math.round(Number(level) || 1)));
  const caster = !!(opts && opts.caster);
  if (lv <= 1) return caster ? '1/4' : '1/8';
  if (lv <= 2) return caster ? '1/2' : '1/4';
  if (lv <= 3) return caster ? '1' : '1/2';
  const n = Math.max(1, Math.round(lv / 2) + (caster ? 1 : 0));
  return String(Math.min(20, n));
};
/** 职业 → 生命骰面数（**与 PC 同一套数据**：`OD.CLASSES[].baseHp`）。 */
OD.npcHitDie = function (cls) {
  const id = OD.clsId ? OD.clsId(String(cls || '')) : String(cls || '');
  const c = (OD.CLASSES || []).find(x => x.id === id);
  return (c && c.baseHp) || 8;
};
/** 角色文本 → 身份（**L0 零 token 词表**，覆盖不了的交 LLM 或走兜底）。
    ⚠ 只放"身份"，不放数值——数值一律派生。种族/职业都用**合法 id/名称**（与 `OD.RACES`/`OD.CLASSES` 对齐）。 */
OD.NPC_ROLE_TABLE = [
  [/守卫|卫兵|警卫|巡逻|哨兵|保镖|门卫/, { race: '人类', cls: 'fighter', tier: 'support' }],
  [/队长|军官|指挥|骑士|圣武士|军团|士兵/, { race: '人类', cls: 'fighter', tier: 'main' }],
  [/刺客|杀手|暗杀|扒手|小偷|盗贼|飞贼|夜盗|间谍|眼线|走私/, { race: '人类', cls: 'rogue', tier: 'main' }],
  [/祭司|牧师|神职|修道|修士|修女|圣徽|神殿|教会|信徒/, { race: '人类', cls: 'cleric', tier: 'support' }],
  [/邪教|邪术|魔契|献祭|恶魔|魔鬼/, { race: '人类', cls: 'warlock', tier: 'main' }],
  [/法师|巫师|奥术|大法师|术士|咒术|幻术/, { race: '人类', cls: 'wizard', tier: 'main' }],
  [/学徒|学生|抄写|研究|学者|贤者|史官|编年|档案|图书馆/, { race: '人类', cls: 'wizard', tier: 'weak' }],
  [/药师|药剂|炼金|医师|大夫|草药|药铺|郎中/, { race: '人类', cls: 'wizard', tier: 'support' }],   // 用户举例「妮莎·铜瓶 · 药剂师」
  [/书商|书贩|书店|文具|制图|地图商|卷轴商|图书/, { race: '人类', cls: 'wizard', tier: 'weak' }],
  [/珠宝|首饰|金匠|银匠|宝石|玉/, { race: '人类', cls: 'rogue', tier: 'support' }],
  [/裁缝|皮匠|鞋匠|织工|染匠|成衣|服饰/, { race: '人类', cls: 'rogue', tier: 'weak' }],
  [/贵族|领主|夫人|伯爵|男爵|小姐|公子|继承|家长|寡头|议员/, { race: '人类', cls: 'fighter', tier: 'main' }],
  [/吟游|诗人|艺人|演员|戏|乐师|歌手|舞/, { race: '人类', cls: 'bard', tier: 'support' }],
  [/德鲁伊|德鲁依|结社|自然|林|兽|驯|牧人/, { race: '人类', cls: 'druid', tier: 'support' }],
  [/游侠|猎人|猎手|追踪|斥候|向导|探险/, { race: '人类', cls: 'ranger', tier: 'support' }],
  [/武僧|修行|宗门|苦修|拳/, { race: '人类', cls: 'monk', tier: 'support' }],
  [/蛮族|野蛮|部落|狂战士|佣兵|打手|暴徒|恶棍|匪|强盗|海盗/, { race: '人类', cls: 'barbarian', tier: 'support' }],
  [/商人|店主|老板|掌柜|摊|小贩|货|行商/, { race: '人类', cls: 'rogue', tier: 'support' }],
  [/铁匠|工匠|矿工|劳工|码头|船工|水手|车夫|马夫/, { race: '矮人', subrace: '丘陵矮人', cls: 'fighter', tier: 'weak' }],
  [/农夫|农民|佃户|果农|渔夫|猎户|牧羊/, { race: '人类', cls: 'fighter', tier: 'weak' }],
  [/乞丐|流浪|孤儿|醉汉|苦力|仆|侍女|侍从|随从|跑腿|信使|报童/, { race: '人类', cls: 'fighter', tier: 'weak' }],
  [/动物|狗|猫|马|鸟|鼠|狼|熊|蛇|蝙蝠/, { race: '动物', cls: '', tier: 'weak', beast: true }],
  [/精灵|艾尔|月精|林精/, { race: '精灵', subrace: '木精灵', cls: 'ranger', tier: 'support' }],
  [/黑暗精灵|卓尔|崔尔/, { race: '精灵', subrace: '高精灵', cls: 'wizard', tier: 'main' }],
  [/矮人|盾矮|铁炉/, { race: '矮人', subrace: '山矮人', cls: 'fighter', tier: 'support' }],
  [/半身人|哈夫林/, { race: '半身人', subrace: '轻足半身人', cls: 'rogue', tier: 'support' }],
  [/侏儒|地精侏儒|岩侏儒/, { race: '侏儒', subrace: '森林侏儒', cls: 'wizard', tier: 'support' }],
  [/半兽人|兽人血统/, { race: '半兽人', cls: 'barbarian', tier: 'support' }],
  [/龙裔|龙人/, { race: '龙裔', cls: 'paladin', tier: 'main' }],
  [/半精灵/, { race: '半精灵', cls: 'bard', tier: 'support' }],
  [/提夫林|魔裔|炼狱血统/, { race: '提夫林', cls: 'warlock', tier: 'support' }],
  [/幽灵|鬼魂|亡灵|骷髅|僵尸|缚灵|作祟/, { race: '亡灵', cls: '', tier: 'main', undead: true }]
];
/* 2026-10-13 用户第 21 条（真机）：「DM 描述：那个**半兽人**女人——格鲁莎·肉钩……调查卡却写『中型 人类』
   ——这里 NPC 的种族没和描述同步」。
   ⚠ **真根因不在显示层**：运行时即兴 NPC 的种族=走 `npcRoleIdentity` 的**兜底**，
   而 `NPC_ROLE_TABLE` 33 行**每行都硬写种族**（屠夫/商人 ⇒ 人类）⇒ 只要身份行没写 race，
   人设里明写的种族就被角色表盖掉。⇒ 补一条**前置判定**：文本（role / desc / DM 给的 hint）里
   **明写**了种族名字的，以那个为准（class/tier 仍按角色表给）。
   ⚠ 只认**全名字**（'半兽人' 而不是 '兽'、'龙裔' 而不是 '龙'）——短字会把"兽人""龙纹"等误判成别的种族。
   ⚠ 这里只管**种族**（外貌特征），子种族/属性加成一概不猜：像"矮人"这种"名字就是一个种族"的，
   不自动补分支（丘陵/山矮人的选择交给作者或 LLM 身份行）。
   ⚠ 词表里后 7 个（地精/兽人/蜥蜴人/鱼人/豺狼人/大地精/狗头人）**不在 `OD.RACES`**（那是玩家可建种族表，
   9 个），但在 `OD.modData.OPT.races`（MOD 表单的 20 条种族词表）里 ⇒ 种族属性加成对它们**自然为空**
   （`npcRaceBonus` 查不到就不加），这是**对的**：怪物种族的 NPC 不该吃玩家种族加成。 */
OD.RACE_TEXT_HINTS = [
  [/黑暗精灵|卓尔/, '精灵', '卓尔'],
  [/木精灵/, '精灵', '木精灵'],
  [/高精灵/, '精灵', '高精灵'],
  [/半精灵/, '半精灵', ''],
  [/半兽人/, '半兽人', ''],
  [/半身人|哈夫林/, '半身人', ''],
  [/提夫林|魔裔|炼狱血统/, '提夫林', ''],
  [/龙裔/, '龙裔', ''],
  [/地精/, '地精', ''],
  [/侏儒/, '侏儒', ''],
  [/矮人/, '矮人', ''],
  [/精灵/, '精灵', ''],
  [/兽人(?!血统)/, '兽人', ''],
  [/蜥蜴人/, '蜥蜴人', ''],
  [/鱼人|寇涛/, '鱼人', ''],
  [/豺狼人/, '豺狼人', ''],
  [/大地精/, '大地精', ''],
  [/狗头人/, '狗头人', ''],
  [/人类/, '人类', '']
];
/** 文本里**明写**的种族 → {race, subrace}（没有就 null）。唯一入口：`npcRoleIdentity` 与面板共用。 */
OD.npcRaceFromText = function (npc) {
  const txt = String((npc && npc.role) || '') + ' ' + String((npc && npc.desc) || '') + ' ' +
    String((npc && npc.hint) || '') + ' ' + String((npc && npc.identityNote) || '');
  if (!txt.trim()) return null;
  for (let i = 0; i < OD.RACE_TEXT_HINTS.length; i++) {
    if (OD.RACE_TEXT_HINTS[i][0].test(txt)) {
      return { race: OD.RACE_TEXT_HINTS[i][1], subrace: OD.RACE_TEXT_HINTS[i][2] || '' };
    }
  }
  return null;
};
/** 角色文本 → 身份（零 token）。命中不了就返回 null（交给 LLM 身份行或兜底）。
    ⚠ 2026-10-13：**文本里明写的种族**（`npcRaceFromText`）压过角色表的默认种族——见上方注释。 */
OD.npcRoleIdentity = function (npc) {
  const txt = String((npc && npc.role) || '') + ' ' + String((npc && npc.desc) || '').slice(0, 40);
  if (!txt.trim()) return null;
  const byText = OD.npcRaceFromText(npc);
  for (let i = 0; i < OD.NPC_ROLE_TABLE.length; i++) {
    if (OD.NPC_ROLE_TABLE[i][0].test(txt)) {
      const t = Object.assign({}, OD.NPC_ROLE_TABLE[i][1]);
      if (byText) { t.race = byText.race; if (byText.subrace) t.subrace = byText.subrace; else delete t.subrace; }
      return t;
    }
  }
  /* 角色表命中不了、但文本里有种族 ⇒ 至少把种族给对（其余交给 LLM 身份行/兜底）。 */
  return byText ? { race: byText.race, subrace: byText.subrace || '' } : null;
};

/** 等级基准：章节档（用户：随章节推进越来越难）→ 区域等级 → 兜底 1，取最大。 */
OD.npcBandOf = function (npc, ctx) {
  const c = ctx || {};
  const ch = (npc && npc.chapters && npc.chapters.length) ? Math.min.apply(null, npc.chapters) : (c.chapter || 0);
  const byCh = OD.NPC_CHAPTER_BAND[ch] || 0;
  const lv = Math.max(Number(c.level) || 0, byCh);
  return Math.max(1, Math.min(20, lv || 1));
};
/** 等级（用户：「level 需要修正……随章节推进，怪物、NPC 等级越来越高」）：
    ① 身份行/L1 LLM 给了**真实等级**（>3 且写了职业）⇒ 最权威，直接用；
    ② 否则 = 章节档 + tier 偏移 + **模组数值反推**（hp 大 ⇒ 分量重：曼松 256 ⇒ +4，平民 4 ⇒ −1）。
    ⚠ 真书里 `npc.level` 是**章号**（1/2/3）——所以"可信等级"的门槛设在 >3，别把章号当等级。 */
OD.npcLevelOf = function (npc, ctx) {
  const n = npc || {};
  const band = OD.npcBandOf(n, ctx);
  /* HP 极低（≤6，平民/小动物那档）自动算弱单位——否则「HP4 的人」会被章节档顶成正经冒险者。 */
  const tier = n.tier || ((n.beast || (n.hp != null && Number(n.hp) <= 6)) ? 'weak' : 'support');
  let lv = band + (OD.NPC_TIER_OFF[tier] || 0);
  if (n.hp != null) {
    const hp = Number(n.hp) || 0;
    lv += hp >= 200 ? 4 : hp >= 120 ? 3 : hp >= 70 ? 2 : hp >= 40 ? 1 : hp <= 6 ? -1 : 0;
  }
  if (Number(n.level) > 3 && n.cls) lv = Number(n.level);
  return Math.max(1, Math.min(20, Math.round(lv)));
};
/** 六属性（**确定化**：同一个人永远同一套 —— 用户「避免骰子是肯定」）：
    精英数组（`OD.NPC_ELITE`）按职业优先级落位 + 种族加成 + 每 4 级 ASI +2（上限 20）。
    兽类（race 动物）走一套固定的小数值（3 智力的狗不该有 15 智力）。 */
OD.npcScores = function (npc) {
  const n = npc || {};
  const cls = OD.clsId ? OD.clsId(String(n.cls || '')) : String(n.cls || '');
  const order = OD.NPC_CLASS_PRIORITY[cls] || ['str', 'dex', 'con', 'int', 'wis', 'cha'];
  const out = {};
  if (/动物/.test(String(n.race || ''))) {
    return { str: 10, dex: 14, con: 12, int: 3, wis: 12, cha: 6 };
  }
  const h = OD.hash32 ? OD.hash32(String(n.id || n.name || 'npc')) : 0;
  const arr = OD.NPC_ELITE.slice();
  if ((h & 1) && arr.length > 4) { const t = arr[1]; arr[1] = arr[2]; arr[2] = t; }   // 同职业的人不至于长得一模一样
  order.forEach((a, i) => { out[a] = arr[i] != null ? arr[i] : 10; });
  /* 2026-09-29 `gr171`（用户 + 朋友评测：「NPC 应该具有完整的种族/职业特性」）：
     种族加成改走**真表**（`OD.RACES[].bonus` + 分支 `bonus`，如精灵敏+2 / 高精灵智+1 / 山矮人力+2），
     不再用早期那套"通用 +2 主属性 / +1 体质"的近似。 */
  const rb = OD.npcRaceBonus(n);
  Object.keys(rb).forEach(k => { if (out[k] != null) out[k] += (rb[k] || 0); });
  const lv = Number(n.level) || 1;
  for (let i = 0; i < Math.floor(lv / 4); i++) {
    const a = (i % 2 === 0) ? order[0] : (order[0] === 'con' ? order[1] : 'con');
    out[a] = (out[a] || 10) + 2;
  }
  OD.NPC_ABILITIES.forEach(a => { out[a] = Math.max(3, Math.min(20, Math.round(out[a] || 10))); });
  return out;
};
/** 职业 → 基础 AC（重装职业有甲，法系/游荡靠敏捷）+ **组成说明**。
    2026-09-29 `gr173` 用户真机：「敏捷调整值（注意是调整不是全值）要加入 AC」——
    原来只有个裸数字，看不出敏捷算没算进去；现在返回 `ac` + `note`（面板显示「重甲 14 + 敏捷 +2」）。 */
OD.npcBaseAcBreak = function (cls, dexMod, tier) {
  const id = OD.clsId ? OD.clsId(String(cls || '')) : '';
  const dex = Number(dexMod) || 0;
  const heavy = /^(fighter|paladin|cleric|barbarian)$/.test(id);
  const mid = /^(ranger|rogue|bard|monk|druid|warlock)$/.test(id);
  const armor = heavy ? 14 : (mid ? 12 : 10);
  const cap = heavy ? 2 : (mid ? 3 : 99);
  const use = Math.min(cap, dex);
  const named = (tier === 'main' || tier === 'boss');
  let ac = armor + use + (named ? 2 : 0);
  ac = Math.max(10, Math.min(20, ac));
  return { ac: ac, note: (heavy ? '重甲 14' : mid ? '中甲 12' : '无甲 10') + ' + 敏捷 ' +
    (use >= 0 ? '+' : '') + use + (named ? ' + 要人 +2' : '') + (use < dex ? '（重甲上限）' : '') };
};
/** 只要数值（既有调用点口径不变）。 */
OD.npcBaseAc = function (cls, dexMod, tier) { return OD.npcBaseAcBreak(cls, dexMod, tier).ac; };
/** 派生战斗数值：**只在缺字段时补**（模组/作者给的值优先，不覆盖原著）。
    与 PC 共用同一套数据（`OD.CLASSES[].baseHp` 生命骰 + `OD.PROF_BY_LEVEL` 熟练加值）。 */
OD.npcDerive = function (npc, ctx) {
  const n = npc || {};
  /* 2026-09-29 `gr173` 用户真机（抽到的 Lv4 战士 = AC 12 / 攻击 d20+2 / 伤害 1d6）：
     **LLM 草稿写的战斗数值不算"模组原值"** —— `llm.js` 的「补 NPC」会按模型给的 `n.combat.*` 写进书
     （默认 ac 12 / hp 10 / 攻击 +2 / 1d6，见 `llm.js` 的 clamp 段），而本函数原来"只在缺字段时补"
     ⇒ 那些**模型随手写的数**就永远盖住了派生值（AC 不含敏捷、攻击停在 +2）。
     判据 = id 前缀 `ai-`（LLM 新增 NPC 的系统 id）；**一次性**丢掉（`_numDerived` 持久标记，
     与 `_looted` 同套路）⇒ 之后的读档/重派生照常，不会读一次就把受伤后的 HP 重置。
     ⚠ 书里的真 NPC（`wd-*` 等模组 stat block）**照旧"模组值优先"**，不被抬高也不被削软。 */
  const aiMade = /^ai-/.test(String(n.id || ''));
  if (aiMade && !n._numDerived) {
    n.hp = null; n.maxHp = null; n.ac = null; n.attackBonus = null; n.damageDice = null; n.damageBonus = null;
  }
  if (!n.level) n.level = OD.npcLevelOf(n, ctx);
  const lv = Math.max(1, Math.min(20, Number(n.level) || 1));
  const sc = OD.npcScores(n);
  const mod = v => Math.floor(((Number(v) || 10) - 10) / 2);
  const cls = OD.clsId ? OD.clsId(String(n.cls || '')) : String(n.cls || '');
  const hd = OD.npcHitDie(cls);
  const prof = (OD.PROF_BY_LEVEL && OD.PROF_BY_LEVEL[Math.min(20, lv)]) || 2;
  n.str = sc.str; n.dex = sc.dex; n.con = sc.con; n.int = sc.int; n.wis = sc.wis; n.cha = sc.cha;
  /* ⚠ 2026-09-29 `gr170` 用户真机：「NPC 调查时属性依旧清一色 10」——**属性要写两份**：
     顶层（战斗调查面板 `u[k]`、`toCombatant` 都读它）+ **嵌套 `attributes`**（PC 的属性住这里，
     冒险界面的角色卡/NPC 调查卡读的是 `p.attributes[k]`）⇒ 只写顶层时那些卡片就"一片空白/清一色 10"。
     "共用一套数据"也包括**同一种形状**。 */
  n.attributes = { str: sc.str, dex: sc.dex, con: sc.con, int: sc.int, wis: sc.wis, cha: sc.cha };
  n.hitDiceType = n.hitDiceType || hd;
  if (n.hitDiceLeft == null) n.hitDiceLeft = lv;
  const cdef = (OD.CLASSES || []).find(c => c.id === cls) || null;
  const conM = mod(n.con);
  /* `gr173`：**怪物**走 stat block（用户：「夺心魔…更偏向一种怪物」）——HP/AC/攻击/伤害/体型全取怪物库，
     CR 也用它自己的；人形那一套（职业 HP 公式 / 护甲 AC / 装备）对它不适用。 */
  if (n.monster) {
    const m = OD.findMonster(n.monster) || null;
    if (m) {
      if (n.hp == null) n.hp = m.hp;
      if (n.ac == null) n.ac = m.ac;
      if (n.attackBonus == null) n.attackBonus = m.attackBonus;
      if (n.damageDice == null) n.damageDice = m.damageDice;
      if (n.damageBonus == null) n.damageBonus = m.damageBonus || 0;
      if (n.size == null) n.size = m.size || 'Medium';
      n.acNote = '怪物模板「' + m.name + '」（ac ' + m.ac + '）';
      n.hpNote = '怪物 stat block「' + m.name + '」' + (m.cr != null ? '（CR ' + m.cr + '）' : '');
      if (n.cr == null) n.cr = m.cr != null ? m.cr : OD.crOfLevel(lv);
      n.maxHp = Math.max(Number(n.maxHp) || 0, Number(n.hp) || 0);
      n.hp = Math.min(Number(n.hp) || 0, n.maxHp);
    }
    if (aiMade) n._numDerived = true;
    return n;
  }
  /* HP（`gr170` 用户：「Lv4 的怪，血量没有等级、体质调整值」；`gr173` 订正为 **5e 官方固定值口径**——
     用户：「生命不是生命骰，而是**随等级固定增加的数值 + 体质调整**」）：
     1 级 = **生命骰最大值 + 体质调整**（`OD.CLASSES[].baseHp` 就是这个最大值，战士 10/d10）；
     之后每级 += 生命骰半值**向上取整** + 体质调整（官方"固定值"：d10 → 6 + 体质）；
     再按分量放大（要人 ×1.25 / 头目 ×1.5）；**模组给的 HP 只在更大时保留**（不把硬骨头削软）。 */
  const hdMax = (cdef && cdef.baseHp) || hd;
  const perLv = Math.floor(hd / 2) + 1;
  const hpMult = n.tier === 'boss' ? 1.5 : (n.tier === 'main' ? 1.25 : 1);
  const hpRaw = hdMax + conM + (lv - 1) * (perLv + conM);
  const hpDerived = Math.max(1, Math.round(hpRaw * hpMult));
  const hpModule = n.hp == null ? 0 : (Number(n.hp) || 0);
  /* **首次派生 vs 再次派生**（2026-09-29 `gr173` 顺手修）：
     首次 = 模组值 / 派生值取大（不削软），HP 直接置满；
     再次 = **只抬高上限、绝不给"受伤的 NPC"回血**——原来每次 `enrichNpc` 都 `max(派生, 当前HP)`，
     于是一离开区域再回来（changeRegion 整表重建）伤者自动满血。当前 HP 只做 `min(当前, 上限)`。 */
  if (n._hpBase == null) {
    n.maxHp = Math.max(hpDerived, hpModule, Number(n.maxHp) || 0);
    /* 2026-10-06 真机（用户：「交互界面的 0 血 NPC，直接点攻击」+「是因为老档的关系吗？」）——**就是老档**：
       首次派生原来无条件 `n.hp = n.maxHp` ⇒ **把存档里 0 血的 NPC 治成满血**（老档没有 `_hpBase` 标记就中招），
       「倒地/濒死」的痕迹被抹掉、面板看着满血、还能被点【⚔ 攻击】。
       口径：**存档/模组显式写了 hp（0 或负数）就尊重它**，只有"没写 hp"才置满。 */
    const given = n.hp != null ? Number(n.hp) : NaN;
    n.hp = (!isNaN(given) && given <= 0) ? 0 : n.maxHp;
    n._hpBase = 1;
  } else {
    n.maxHp = Math.max(hpDerived, Number(n.maxHp) || 0);
    n.hp = Math.min(n.hp == null ? n.maxHp : (Number(n.hp) || 0), n.maxHp);
  }
  /* 面板要显示"这个 HP 怎么来的"（用户：「生命不是生命骰」——光写 `d10 × 4` 看不出体质与固定值）。 */
  n.hpNote = lv + 'd' + hd + '：首级 ' + hdMax + ' + ' + (lv - 1) + '×(' + perLv +
    (conM >= 0 ? '+' : '') + conM + '体质) = ' + hpRaw +
    (hpMult !== 1 ? ' ×' + hpMult + (n.tier === 'boss' ? '（头目）' : '（要人）') : '');
  /* AC（`gr173` 用户真机：「敏捷调整值要加入 AC」）——**不得低于"护甲 + 敏捷调整"**：
     老档/LLM 草稿里存着的裸数字（如 DEX 14 却按无甲写 AC 12）会被抬到应有值；模组给的更高值照旧保留。 */
  const acB = OD.npcBaseAcBreak(cls, mod(n.dex), n.tier);
  if (n.ac == null) { n.ac = acB.ac; n.acNote = acB.note; }
  else { n.ac = Number(n.ac) || 0; n.acNote = (n.ac === acB.ac) ? acB.note : '模组原值'; }
  /* 攻击/伤害：与 AC 同规矩——**模组值优先**（只在缺的时候补）；LLM 草稿写的数已在函数顶部作废。 */
  if (n.attackBonus == null) n.attackBonus = prof + Math.max(mod(n.str), mod(n.dex));
  if (n.damageBonus == null) n.damageBonus = Math.max(mod(n.str), mod(n.dex));
  /* `gr173`：有武器就用**武器骰**（`OD.NPC_LOADOUT` 里的真实物品）；没有才回退到按属性猜 1d8/1d6。 */
  if (n.damageDice == null) {
    const w = (n.equipment && n.equipment.main) ? OD.findItem(n.equipment.main) : null;
    n.damageDice = (w && w.dice) || ('1d' + (mod(n.str) >= mod(n.dex) ? 8 : 6));
  }
  if (aiMade) n._numDerived = true;   // 一次性作废已生效（标记随存档/快照往返）
  /* `gr172`：CR 按**等级**（施法者 +1）——不是按 HP 估。 */
  if (n.cr == null) n.cr = OD.crOfLevel(lv, { caster: OD.npcIsCaster(cls) });
  return n;
};
/** 种族（+分支）属性加成（真表：`OD.RACES[].bonus` / `subraces[].bonus`）。 */
OD.npcRaceBonus = function (npc) {
  const n = npc || {};
  const race = (OD.RACES || []).find(r => r.name === n.race || r.id === n.race) || null;
  if (!race) return {};
  const out = Object.assign({}, race.bonus || {});
  const sub = n.subrace ? ((race.subraces || []).find(s => s.name === n.subrace) || null) : null;
  if (sub && sub.bonus) Object.keys(sub.bonus).forEach(k => { out[k] = (out[k] || 0) + (sub.bonus[k] || 0); });
  return out;
};
/** **NPC 完整建卡**（2026-09-29 `gr171` 用户 + 朋友评测：「只有「攻击 d20+2 / 伤害 1d6」太没有 DND 味儿了」）：
    把 PC 那一套**数据**套到 NPC 身上（用户口径：「不是共用建卡器，是**共用一套数据**」——
    这里就是"拿同一批表、按同一套规则填"）：
      · 种族/分支特性文本 + **真实种族属性加成**（走 `npcScores` 的 `npcRaceBonus`）；
      · 职业：**豁免熟练**（`saving`）、**技能熟练**（`skills` 选 `skillPick` 个 + 种族白送的）、生命骰、**施法环位**（`OD.slotsAtLevel`）；
      · **子职业**（到 `subclassLevel` 才选）、**专长**（按 PC 的 ASI 等级 4/8/12/16/19 抽真专长）；
      · **特性文本**（职业 features 按等级过滤 + 种族 features）——调查面板要能看见。
    ⚠ 一切随机都走**私有确定性源**（`npcRand`/`npcSeedFrom`）：同一个人每次读档一模一样，且**不吃全局骰序**。 */
OD.npcBuildFull = function (npc, ctx) {
  const n = npc || {};
  npcSeedFrom(n);
  const clsId = OD.clsId(String(n.cls || ''));
  const cl = (OD.CLASSES || []).find(c => c.id === clsId) || null;
  const race = (OD.RACES || []).find(r => r.name === n.race || r.id === n.race) || null;
  const sub = (race && n.subrace) ? ((race.subraces || []).find(s => s.name === n.subrace) || null) : null;
  const lv = Math.max(1, Math.min(20, Number(n.level) || 1));
  if (cl) {
    n.saves = (cl.saving || []).slice();
    /* 技能熟练：职业表里选 `skillPick` 个（确定化）+ 种族白送的（`raceSkills` 是名字数组或是"任选 N 项"） */
    const pool = (cl.skills || []).slice();
    const picked = [];
    for (let i = 0; i < (cl.skillPick || 0) && pool.length; i++) {
      picked.push(pool.splice(Math.floor(npcRand() * pool.length), 1)[0]);
    }
    const rsk = (race && race.raceSkills) || null;
    const free = Array.isArray(rsk) ? rsk.slice() : (rsk ? (cl.skills || []).slice(0, Number(rsk) || 0) : []);
    n.profs = Array.from(new Set(picked.concat(free)));
    if (n.skills == null) n.skills = n.profs.slice();   // 与 PC 同名字段（`p.skills` = 熟练名）
    if (!n.subclass && lv >= (cl.subclassLevel || 3)) n.subclass = OD.npcSubclass(n.cls, n);
    if (!n.feats || !n.feats.length) {
      const fpool = (OD.FEATS || []).filter(x => x && x.id && x.id !== 'asi');
      const got = [];
      [4, 8, 12, 16, 19].forEach(l => {
        if (lv < l || !fpool.length) return;
        got.push(fpool.splice(Math.floor(npcRand() * fpool.length), 1)[0].id);
      });
      n.feats = got;
    }
    if (!n.spellSlots && cl.cast && OD.slotsAtLevel) {
      const max = OD.slotsAtLevel(n.cls, lv);
      if (max) { n.spellSlotMax = JSON.parse(JSON.stringify(max)); n.spellSlots = JSON.parse(JSON.stringify(max)); }
      if (cl.id === 'warlock') n.pact = true;
    }
    const cf = (cl.feats || []).filter(x => (x.lv || 1) <= lv).slice(0, 10);
    n.featureText = cf.map(x => x.n);
    n.featureList = cf.map(x => ({ from: '职业', lv: x.lv || 1, n: x.n, d: x.d || '' }));
  }
  if (race) {
    const rf = (race.features || []).map(x => ({ from: '种族', n: x.n, d: x.d || '' }))
      .concat(sub ? (sub.features || []).map(x => ({ from: '分支', n: x.n, d: x.d || '' })) : []);
    n.raceFeatures = rf.map(x => x.n).slice(0, 6);
    /* 面板展开用：**带描述**的完整列表（`<details>` 里逐条列） */
    n.featureList = (rf.slice(0, 6)).concat(n.featureList || []);
  }
  return n;
};
/** 龙套随机**种族白名单**（2026-09-29 `gr173` 用户：「龙套们是要呆在 NPC 列表里面的，
    所以随机结果尽量不要有太"怪物"的种族和描述」）——只抽**文明人形**种族，动物/异怪一律不抽。 */
OD.NPC_MOOK_RACES = ['人类', '矮人', '精灵', '半身人', '侏儒', '半精灵', '半兽人', '提夫林', '龙裔'];
/** CR → 冒险等级（`OD.crOfLevel` 的逆运算）：怪物用它定"这怪相当于几级"（夺心魔 CR 7 ⇒ Lv13）。 */
OD.levelOfCr = function (cr) {
  const v = OD.crValue ? OD.crValue(cr) : (Number(cr) || 0);
  if (!v) return 1;
  if (v <= 0.125) return 1;
  if (v <= 0.25) return 2;
  if (v <= 0.5) return 3;
  return Math.max(4, Math.min(20, Math.round((v - 1) * 2)));
};
/** 职业 → **NPC 装备**（用户 `gr173`：「NPC 的装备也应该有」）。
    与 PC 的 `defaultEquip` 同源同 id（`OD.ITEMS` 里真实存在的武器/护甲），战斗里由 `OD.buildWeapons`/
`OD.calcAc` 按同一批表展开 ⇒ NPC 的武器骰/护甲名在面板与战斗里都对得上。
    ⚠ 只给**人形且非怪物**的单位；野兽/怪物走 stat block（`monster` 分支）。 */
OD.NPC_LOADOUT = {
  /* ⚠ 护甲选的是**与 $npcBaseAc$ 的基准一致**的那件（重甲 14 = 环甲 / 中轻甲 12 = 镶钉皮甲、兽皮甲），
     这样面板上「装备：环甲」与「AC（重甲 14 + 敏捷 +2）」对得上；真要按物品真实 acBase 算 AC
     （链甲 16 等）是另一个决定（会整体抬高 NPC 的 AC，见记忆 §11 讨论）。 */
  fighter:   { main: 'longsword',    off: 'shield', armor: 'ring-mail',       ranged: 'javelin' },
  paladin:   { main: 'longsword',    off: 'shield', armor: 'ring-mail' },
  cleric:    { main: 'mace',         off: 'shield', armor: 'ring-mail' },
  ranger:    { main: 'spear',        armor: 'studded-leather', ranged: 'shortbow' },
  rogue:     { main: 'dagger',       off: 'dagger', armor: 'studded-leather', ranged: 'shortbow' },
  bard:      { main: 'dagger',       armor: 'studded-leather' },
  warlock:   { main: 'dagger',       armor: 'studded-leather' },
  sorcerer:  { main: 'dagger' },
  wizard:    { main: 'quarterstaff' },
  druid:     { main: 'quarterstaff', armor: 'hide' },
  barbarian: { main: 'greatsword' },
  monk:      { main: null },
  artificer: { main: 'light-hammer', armor: 'studded-leather' }
};
/** 按职业补 NPC 装备（幂等：已有 `equipment` 不动；怪物/野兽不补）。 */
OD.npcEquip = function (n) {
  if (!n || n.equipment || n.monster || n.beast) return n;
  const id = OD.clsId ? OD.clsId(String(n.cls || '')) : '';
  const lo = OD.NPC_LOADOUT[id];
  if (!lo) return n;
  const eq = {};
  Object.keys(lo).forEach(k => { if (lo[k]) eq[k] = lo[k]; });
  if (Object.keys(eq).length) n.equipment = eq;
  return n;
};
/** NPC **其实是怪物**（用户 `gr173`：「夺心魔…更偏向一种怪物而不是可互动的 NPC」；
    「只有剧情需要时才有可能派生出自由心智的夺心魔」）——识别到就走**怪物 stat block** + 不进交互列表。
    规则 = 既有 `OD.isMonsterNpc` 三条 ∪ { **角色/描述里点名了 ≥3 字的怪物名，且这个 NPC 没写职业** }。
    ⚠ 后半条的两道闸都是为了**不误杀真人**：`布雷甘·达特卓尔火枪手` 这类"人名+2 字怪物名"既不
    够长、也写了职业 ⇒ 仍是人（与 `isMonsterNpc` 注释里那次实测同一個教训）。 */
OD.npcMonsterOf = function (n) {
  if (!n) return null;
  const role = String(n.role || ''), desc = String(n.desc || '');
  const ms = (OD.MONSTERS || []).filter(m => m && m.name && m.name.length >= 3);
  const short = role && role.length <= 6 ? role : '';
  const nameHit = !!(OD.isMonsterName && OD.isMonsterName(n.name));   // 只算一次，别放进 .find（O(N²) 拖死读档）
  const hit = ms.find(m => (nameHit && String(n.name) === m.name) ||
    (!n.cls && (role === m.name || role.indexOf(m.name) !== -1 || desc.indexOf(m.name) !== -1)) ||
    (short && short.indexOf(m.name) === 0));
  return hit ? (OD.findMonster(hit.name) || hit) : null;
};
/** 职业显示名：**id 或中文名 → 中文名**（认不出来原样返回）。
    2026-09-29 `gr173` 用户真机：「职业标识没用中文」——根因是同一个字段有两套写法：
    `OD.NPC_ROLE_TABLE` 存的是 **id**（`fighter`），LLM 身份行写的是**中文名**（`战士`）。
    ⇒ 面板一律走这里显示，`npcIdentity` 也用它把词表 id 归一成中文名（数据一处口径）。 */
OD.npcClassName = function (cls) {
  const raw = String(cls == null ? '' : cls).trim();
  if (!raw) return '';
  const id = OD.clsId ? OD.clsId(raw) : raw;
  const c = (OD.CLASSES || []).find(x => x.id === id || x.name === raw);
  return c ? c.name : raw;
};
/** **身份补全**（唯一入口；幂等）：显式字段 > L0 词表 > 兜底；然后定等级。
    ⚠ 只写"身份"（race/subrace/cls/tier/level），数值交给 `npcDerive` —— 身份落库、数值不落库。 */
OD.npcIdentity = function (npc, ctx) {
  const n = npc || {};
  const t = OD.npcRoleIdentity(n);
  const beast = !!(n.beast || (t && t.beast));
  if (!n.race) n.race = (t && t.race) || '人类';
  if (!n.subrace && t && t.subrace) n.subrace = t.subrace;
  /* `gr173`：词表存的是 **id**（`fighter`）——统一成**中文名**（与 LLM 身份行同形），
     老档/LLM 草稿里已经写进去的英文 id 也在这里归一化（幂等，重复读档不变）。 */
  n.cls = n.cls ? OD.npcClassName(n.cls) : ((t && t.cls) ? OD.npcClassName(t.cls) : '');
  /* `gr173`：**先判"其实是不是怪物"**（夺心魔/食人魔这类）——命中就按 stat block 走、且不进交互列表。 */
  if (!n.monster) {
    const mon = OD.npcMonsterOf(n);
    if (mon) { n.monster = mon.id || mon.name; n.monsterName = mon.name; if (!n.race) n.race = mon.type || '怪物'; }
  }
  OD.npcEquip(n);   // `gr173`：NPC 也要有装备（按职业；怪物/野兽不补）
  if (!n.tier) n.tier = (t && t.tier) || (n.cls ? 'support' : 'weak');
  if (beast) { n.beast = true; n.tier = 'weak'; }
  if (t && t.undead) n.undead = true;
  /* 怪物用 CR 反推冒险等级（夺心魔 CR 7 ⇒ Lv13）；真人仍按章节档 + 分量。 */
  const _mon = n.monster ? (OD.findMonster(n.monster) || null) : null;
  n.level = _mon ? OD.levelOfCr(_mon.cr) : OD.npcLevelOf(n, ctx);
  return n;
};
/** **一条龙**：身份 → 等级 → 属性 → 战斗数值 → 法术/子职业/专长/背包（既有 `ensureNpcCombat`）。
    ⚠ 幂等：已给的字段一律不覆盖（作者/模组/LLM 写的都算"已给"）。 */
OD.enrichNpc = function (npc, ctx) {
  if (!npc) return npc;
  OD.npcIdentity(npc, ctx);
  OD.npcDerive(npc, ctx);
  /* `gr171`：**完整建卡**（豁免/技能熟练/专长/子职业/环位/特性文本）——
     必须在 `npcDerive` 之后（属性已定）且在 `ensureNpcCombat` 之前（它要按 subclass/spellSlots 挂技能）。 */
  OD.npcBuildFull(npc, ctx);
  // 2026-10-02：`ctx.pool`（MOD 法术池）一路带到法术书生成——见 `ensureNpcCombat` 的注释
  return OD.ensureNpcCombat(npc, ctx);
};
/** 龙套通用 stat block（用户：「龙套也要有属性丰富……走符合**当前区域 CR 等级**的纯随机数据」）——
    2026-09-29 `gr172` 收口成三条：
    ① **弱单位独立一档**（`OD.NPC_MOOK_WEAK`）：`tier:'weak'` 的龙套（平民/乞丐/动物）**不管区域多高**都抽
       平民/警卫/斥候——否则第 4 章的乞丐会拿到狂战士血条（用户：「非主线 NPC 里可以有软弱的平民和普通的动物」）；
    ② 骰源可注入（`opts.rng`）：spawn 路径按龙套 id 定死**私有源**，不吃全局 `Math.random`
       （battle-flow 是连续 LCG，多抽一次就整条骰序平移，`gr169` 的教训）；
    ③ `opts.lite` 跳过 `ensureNpcCombat`：模板自带战斗数值，不必再抽专长/背包（那两样**仍在吃全局骰**）。 */
OD.NPC_MOOK_BLOCKS = [
  { max: 2, list: ['commoner', 'guard'] },
  { max: 4, list: ['guard', 'scout', 'cultist', 'thug'] },
  { max: 6, list: ['thug', 'scout', 'priest', 'berserker'] },
  { max: 20, list: ['veteran', 'berserker', 'priest', 'thug'] }
];
/** 弱单位档：平民/警卫/斥候（与 `OD.NPC_TIER_OFF.weak` 同口径）。 */
OD.NPC_MOOK_WEAK = ['commoner', 'guard', 'scout'];
OD.npcMookFor = function (regionLevel, opts) {
  const o = opts || {};
  const lv = Math.max(1, Math.min(20, Number(regionLevel) || 1));
  const rnd = (typeof o.rng === 'function') ? o.rng : Math.random;   // 私有骰源（§gr172）
  const band = OD.NPC_MOOK_BLOCKS.filter(b => lv <= b.max)[0] || OD.NPC_MOOK_BLOCKS[OD.NPC_MOOK_BLOCKS.length - 1];
  const list = (o.tier === 'weak' || o.weak) ? OD.NPC_MOOK_WEAK : band.list;
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const mid = pick(list);
  const m = (OD.findMonster && OD.findMonster(mid)) || null;
  /* `gr173` 用户：「龙套们是要呆在 NPC 列表里面的，所以随机结果尽量不要有太"怪物"的种族」——
     只从白名单里抽（**抽数不变** ⇒ 私有骰源的序列与 gr172 一致）。 */
  const racePool = (OD.RACES || []).filter(r => OD.NPC_MOOK_RACES.indexOf(r.name) !== -1);
  const race = pick(racePool.length ? racePool : [{ name: '人类' }]);
  const base = m ? { name: m.name, hp: m.hp, ac: m.ac, attackBonus: m.attackBonus, damageDice: m.damageDice,
    damageBonus: m.damageBonus, size: m.size, avatar: m.avatar, cls: '', skills: m.skills } : { name: '路人', hp: 4, ac: 10, attackBonus: 2, damageDice: '1d4' };
  const mook = Object.assign({}, base, {
    race: (o.race || race.name), tier: 'weak', level: o.level || Math.max(1, lv - 1),
    id: o.id || ('mook-' + Math.floor(rnd() * 1e9))
  });
  /* `lite`：只补身份/属性/建卡（**零全局骰**）；完整 `enrichNpc` 会走 `ensureNpcCombat` 抽专长/背包。 */
  if (o.lite) { OD.npcIdentity(mook, { level: lv }); OD.npcDerive(mook, { level: lv }); return OD.npcBuildFull(mook, { level: lv }); }
  return OD.enrichNpc(mook, { level: lv });
};

/** 身份词表（**封闭词表**：LLM 只能从这里选，越界一律丢弃）。 */
OD.npcVocab = function () {
  return {
    races: (OD.RACES || []).map(r => ({ id: r.id, name: r.name, subs: (r.subraces || []).map(s => s.name) })),
    classes: (OD.CLASSES || []).map(c => ({ id: c.id, name: c.name, subs: (OD.SUBCLASSES[c.id] || []).map(s => s.name) }))
  };
};
/** 种族/分支解析（按 id 或中文名；解析不了返回 null ⇒ 调用方**丢弃该条并报出来**，不静默）。 */
OD.npcResolveRace = function (race, subrace) {
  const v = OD.npcVocab();
  const want = String(race == null ? '' : race).trim();
  const r = v.races.filter(x => x.id === want || x.name === want ||
    x.id === want.toLowerCase() || x.name === want)[0];
  if (!r) return null;
  const sub = (subrace && r.subs.filter(s => s === String(subrace).trim())[0]) || '';
  return { race: r.name, subrace: sub };
};
/** 职业/子职业解析（子职业给了但不在库里 ⇒ 只忽略子职业，**不整条丢弃**）。 */
OD.npcResolveClass = function (cls, subclass) {
  if (!cls) return { cls: '', subclass: '' };
  const v = OD.npcVocab();
  const want = String(cls).trim();
  const c = v.classes.filter(x => x.id === want || x.name === want || x.id === want.toLowerCase())[0];
  if (!c) return null;
  const sub = (subclass && c.subs.filter(s => s === String(subclass).trim())[0]) || '';
  return { cls: c.name, subclass: sub };
};

/** 一本书里的**人物实体**（两处来源合并：章节化实体表 `book.npcs[]` + 词条里 `type:'npc'` 的 `entry.npc`）。
    ⚠ 返回的 `npc` 是**可写的那一份对象**（面板"补身份"直接改它，之后走"书本来那一层"落盘）。 */
OD.npcRosterOf = function (book) {
  const b = book || {};
  const out = [], seen = {};
  (b.npcs || []).forEach(n => {
    if (!n || !n.id || seen[n.id]) return;
    seen[n.id] = 1;
    out.push({ id: n.id, name: n.name || n.id, role: n.role || '', npc: n, src: 'entity' });
  });
  (b.entries || []).forEach(e => {
    if (!e || e.type !== 'npc' || !e.id || seen[e.id]) return;
    const n = e.npc || (e.npc = {});
    seen[e.id] = 1;
    out.push({ id: e.id, name: e.name || n.name || e.id, role: n.role || '', npc: n, src: 'entry' });
  });
  return out;
};
/** 一批人物的**"补身份"提示词**（sys + usr）——封闭词表，**只要身份不要数值**。 */
OD.npcIdentityPrompt = function (rows, ctx) {
  const NL = String.fromCharCode(10);
  const v = OD.npcVocab();
  const c = ctx || {};
  const raceLine = v.races.map(r => r.name + (r.subs.length ? '(' + r.subs.join('/') + ')' : '')).join('、');
  const clsLine = v.classes.map(x => x.name + (x.subs.length ? '(' + x.subs.slice(0, 8).join('/') + (x.subs.length > 8 ? '…' : '') + ')' : '')).join('、');
  const band = OD.NPC_CHAPTER_BAND[c.chapter || 1] || 4;
  const sys = [
    '你是 DND 5e 的角色设计师。任务：为一份冒险书里**已经写好剧情**的人物补「身份」——**绝对不要写任何数值**（属性/HP/AC/法术都由系统按职业+等级自己算）。',
    '【允许的种族：只能照抄这些名字（括号里是可选分支）】' + raceLine,
    '【允许的职业：只能照抄这些名字（括号里是可选子职业）】' + clsLine,
    '【等级基准】第 1 章 ' + OD.NPC_CHAPTER_BAND[1] + ' 级 · 第 2 章 ' + OD.NPC_CHAPTER_BAND[2] +
      ' 级 · 第 3 章 ' + OD.NPC_CHAPTER_BAND[3] + ' 级 · 第 4 章 ' + OD.NPC_CHAPTER_BAND[4] +
      ' 级；本轮按第 ' + (c.chapter || 1) + ' 章（基准 ' + band + ' 级）。',
    '【分量 tier 与等级偏移】weak（平民/学徒/跑腿/动物等**弱单位**，−3）· support（有手艺有职务的配角，0）· ' +
      'main（头目/首领/关键盟友，+2）· boss（章节终局反派，+4）。等级 = 基准 + 偏移，夹在 1..20。',
    '【铁律】① id **原样回抄**，一个字符都不要改；② 种族/职业/子职业**只能照抄上面的名字**，编造会被系统丢弃；' +
      '③ 不要给数值；④ 只返回严格 JSON，不要解释、不要 markdown 代码块。'
  ].join(NL);
  const lines = (rows || []).map((r, i) => (i + 1) + ') ' + r.id + ' | ' + (r.name || '') + ' | ' +
    String(r.role || '').slice(0, 40) + ' | ' + String((r.npc && r.npc.desc) || '').slice(0, 60));
  const usr = '为下面 ' + lines.length + ' 个人补身份：' + NL + lines.join(NL) + NL + NL +
    '只返回严格 JSON：{ "npcs": [ { "id": "原样回抄", "race": "种族名", "subrace": "分支名或空", ' +
    '"cls": "职业名或空字符串", "subclass": "子职业名或空", "level": 数字, "tier": "weak|support|main|boss", ' +
    '"note": "一句话气质/立场（≤20 字，可空）" } ] }';
  return { sys: sys, usr: usr };
};

/** **应用一批身份行**（LLM 回执或手工编辑都走这里）：只写身份字段，**不碰数值**。
    逐条校验：找不到人 / 种族不在库 / 职业不在库 ⇒ 丢进 `rejected`（**不静默**）。
    返回 `{ applied, rejected: [{ id, why }] }`。 */
OD.applyNpcIdentity = function (book, rows) {
  const out = { applied: 0, rejected: [] };
  const roster = OD.npcRosterOf(book);
  const byId = {};
  roster.forEach(r => { byId[r.id] = r; });
  (rows || []).forEach(row => {
    const id = row && row.id;
    const hit = id ? byId[id] : null;
    if (!hit) { out.rejected.push({ id: id || '(缺 id)', why: '这本书里找不到这个人' }); return; }
    const rc = OD.npcResolveRace(row.race, row.subrace);
    if (!rc) { out.rejected.push({ id: id, why: '种族不在库里：' + String(row.race || '') }); return; }
    const cl = OD.npcResolveClass(row.cls, row.subclass);
    if (!cl) { out.rejected.push({ id: id, why: '职业不在库里：' + String(row.cls || '') }); return; }
    const t = hit.npc;
    t.race = rc.race;
    if (rc.subrace) t.subrace = rc.subrace;
    if (cl.cls) { t.cls = cl.cls; if (cl.subclass) t.subclass = cl.subclass; }
    const lv = Math.max(1, Math.min(20, Math.round(Number(row.level) || 0)));
    if (lv) t.level = lv;
    if (row.tier && OD.NPC_TIER_OFF[row.tier] != null) t.tier = row.tier;
    if (row.note) t.identityNote = String(row.note).slice(0, 60);
    t.idSrc = 'llm';
    out.applied++;
  });
  return out;
};
/** 面板用：某个人**此刻**的完整派生视图（身份 + 六属性 + HP/AC/攻击 + 来源）。
    ⚠ 在**副本**上算，不污染书里那份（数值不落库）。 */
/* ============ 2026-09-30 `gr194`（H2）：**LLM 按 NPC 接管战斗**的纯函数层 ============
   用户口径：「按照 NPC 来——给 LLM 提供扮演提示词，让他设身处地扮演该单位；我们提供基础参战环境、数据，
   然后每一步提供战场变化数据，让它进行战术选择」。默认**关**（`settings.combat.llmBattle`），开了才花 token。
   这一层**零 DOM、零随机**（可单测）；执行、超时、回落都在 battle.js。
   ⚠ v1 只收**单目标**动作（当时口径：范围法术需要「落点」，不是 target id）——2026-10-11 已放开，见下。 */

/** 这个单位**能选的动作**（LLM 的选项清单——必须在清单里选，杜绝幻觉 id）。
 *  2026-10-11 真机（用户：「红龙只是一直在啃咬，没放过吐息，但充能完毕」——那局开着 LLM 接管战斗）：
 *  v1 把**范围动作整个排除在清单外** ⇒ 吐息/火球这类招牌动作**永远不在菜单里**，LLM 想放也放不了
 *  （本地 AI 的 AOE 兜底压根没机会跑，所以"给本地 AI 加单人兜底"那次真机看不出效果）。
 *  现在收进来：范围动作的 `target` = **瞄准锚点**（朝着哪个单位放），**方向/落点**由 battle.js 的
 *  `aimArea` 统一算（与本地 AI 共用同一份几何，且优先不误伤友军）——靶子非法/找不到落点时回落本地 AI。 */
/* ---------------- 2026-10-13（AI 覆盖面第 2 项）：传奇动作 → 可执行技能（纯函数） ----------------
   背景：能力层当初**故意**不给 legendaryActionList 带 dice/hit/save（gen-monsters.js:313——怕是引擎把
   任何带骰的条目当普通近战），代价是传奇动作**只剩展示**：开战盖了池（实测 3/3）、useLegendary 也能扣，
   但**没有任何调用点** ⇒ 玩家永远见不到"龙用传奇动作"。
   映射三层（能对上就用，对不上如实记 skipped——绝不瞎算）：
     ① **对得上自己已有的技能**："尾击攻击" → 本单位名为"尾击"的攻击技能（去掉"攻击"后缀再全等比）；
     ② **描述里有骰子**："伤害：13（2d6+6）点钝击伤害" → 铸一条近战技能（命中取本单位 attackBonus）；
     ③ **描述里是豁免**："DC 19 的敏捷豁免 … 受到13（2d6+6）点…" → 铸一条范围豁免技能（锥形从描述里取）。
   已知对不上的（侦查/移动/施展法术/眼波射线/恐惧凝视…）返回 null，由调用方记 skipped：
   它们要么是叙事动作，要么需要"选法术/生成射线"这类不在本层的机制。 */
OD.legendarySkillOf = function (m, la) {
  const mon = m || {}, a = la || {};
  const name = String(a.name || '').trim();
  if (!name) return null;
  const desc = String(a.desc || '');
  const base = { id: 'leg-' + name, name: name, category: 'legendary', consume: 'legendary', target: 'unit',
    legendaryCost: (a.cost == null ? 1 : a.cost), laDesc: desc.slice(0, 100) };
  const skills = (mon.skills || []);
  /* ① 对得上自己的技能（攻击类）：尾击攻击 / 爪击攻击 / 攻击 去掉后缀后与技能名全等 */
  const short = name.replace(/攻击$/, '');
  const own = skills.filter(s => s && s.target === 'unit' &&
    (s.name === name || (short && s.name === short) || (short === '攻击' && s.name === '近战攻击')))[0];
  if (own) {
    return Object.assign({}, base, { target: 'unit', range: own.range || own.reach || 5, hit: own.hit,
      damageDiceSides: own.damageDiceSides, damageCount: own.damageCount, damageBonus: own.damageBonus,
      flatDamage: own.flatDamage, damageParts: own.damageParts, dmgType: own.dmgType, hits: 1,
      desc: '传奇动作：' + name + '（' + (a.cost || 1) + ' 点）——' + desc.slice(0, 80) });
  }
  /* ② / ③ 从描述里解析（与生成器 gen-monsters.js 同一套官方文案模式） */
  /* 官方文案有两种写法（实测都要认，少认一种会白丢一半）：
     · "伤害：13（2d6+6）点钝击伤害"（尾击/啃咬那种动作行）
     · "受到13（2d6+6）点钝击伤害"（振翅攻击那种嵌在句子里的）
     ⇒ 不锚定前导词，直接找"数字（NdM+X）点<类型>伤害"这个整体模式。 */
  const dmg = /(\d+)\s*[（(]\s*(\d+)d(\d+)\s*(?:([+＋-])\s*(\d+))?\s*[)）]\s*点\s*([\u4e00-\u9fff]{0,4}?)\s*伤害/.exec(desc);
  const saveM = /DC\s*(\d+)\s*的?\s*(力量|敏捷|体质|智力|感知|魅力)豁免/.exec(desc);
  /* 范围形状：官方文案里实测两种 —— ① "N 尺的锥状区域"（吐息类）② "其身边/周边 N 尺内的每个生物"（振翅/尘土之云）。
     ⚠ 原来只认 ① ⇒ 振翅攻击全被当成"半径缺省 2 格"的圆形，与本体的 10 尺半径对不上。 */
  const coneM = /(\d+)\s*尺\s*的?\s*锥状/.exec(desc);
  const nearM = /(?:身边|周边)\s*(\d+)\s*尺内/.exec(desc);
  if (dmg) {
    const cnt = Number(dmg[2]), sides = Number(dmg[3]);
    const bonus = dmg[5] ? (dmg[4] === '-' ? -Number(dmg[5]) : Number(dmg[5])) : 0;
    const dmgType = String(dmg[6] || '').replace(/伤害$/, '');
    if (saveM) {
      const statMap = { '力量': 'str', '敏捷': 'dex', '体质': 'con', '智力': 'int', '感知': 'wis', '魅力': 'cha' };
      const cellLen = coneM ? (Number(coneM[1]) / 5) : 0;
      const nearLen = nearM ? Math.max(1, Math.round(Number(nearM[1]) / 5)) : 0;   // 10 尺 ⇒ 2 格半径
      return Object.assign({}, base, { target: 'area', radius: (cellLen || nearLen) ? nearLen || undefined : 2,
        shape: cellLen ? 'cone' : undefined, cone: cellLen ? { length: cellLen, width: cellLen } : undefined,
        save: { stat: statMap[saveM[2]] || 'dex', dc: Number(saveM[1]), dice: cnt + 'd' + sides, type: dmgType,
          halfOnSuccess: !/豁免成功(?:则)?(?:不受|无)/.test(desc) },
        dmgType: dmgType, desc: '传奇动作：' + name + '（' + (a.cost || 1) + ' 点 · 范围豁免 DC ' + saveM[1] + '）' });
    }
    return Object.assign({}, base, { range: 5, hit: Number(mon.attackBonus) || 0,
      damageDiceSides: sides, damageCount: cnt, damageBonus: bonus, dmgType: dmgType, hits: 1,
      desc: '传奇动作：' + name + '（' + (a.cost || 1) + ' 点）——' + desc.slice(0, 80) });
  }
  return null;   // 对不上（叙事动作 / 需要额外机制）——调用方如实记 skipped，绝不瞎算
};
/** 这只怪**这一场**能不能自动用传奇动作、能用哪几条（池里够不够费用）。 */
OD.legendaryAutoFor = function (u) {
  const unit = u || {};
  const pool = Number(unit.legendaryLeft) || 0;
  const list = unit.legendaryList || [];
  const can = [], skipped = [];
  list.forEach(la => {
    const sk = OD.legendarySkillOf(unit, la);
    if (!sk) { skipped.push(la.name); return; }
    if ((sk.legendaryCost || 1) > pool) { skipped.push(la.name + '(点数不足)'); return; }
    can.push(sk);
  });
  return { list: can, skipped: skipped };
};

/* 2026-10-13（AI 覆盖面第 1 项）：**自保/走位动作的判据**（纯函数、零随机、零 DOM）——
   本地 AI（battle.js 的 scheduleEnemyAct）与离线审计/单测共用这一份，避免"两套口径漂移"。
   返回**原因文案**（空串 = 本回合不值得花这个动作）。
   · dodge     ：被 3 人以上贴身，或 2 人贴身且血 ≤35%
   · disengage ：身边有人但够不到（先脱离交战，移动不触发借机）
   · 其它自身向动作（荒野形态/挣脱）**一律不选**：它们各有专门机制，不走这条自保通道。
   ⚠ 疾走（dash）也不在这里——"够不到目标"时本地 AI 已有既有的被动疾跑分支，重复会白吃动作。 */
OD.aiSelfActionWhy = function (u, s, standing, o) {
  const me = u || {}, sk = s || {}, opt = o || {};
  if (!sk.selfOnly) return '';
  if (sk.shapeshift || sk.breakFree) return '';
  const list = standing || [];
  const adjPx = Number(opt.adjacentPx) || 0;
  const adjacent = list.filter(c => c && Math.hypot((c.x || 0) - (me.x || 0), (c.y || 0) - (me.y || 0)) <= adjPx);
  const hpRatio = me.maxHp ? ((me.hp || 0) / me.maxHp) : 1;
  if (sk.id === 'dodge' && (adjacent.length >= 3 || (adjacent.length >= 2 && hpRatio <= 0.35))) return '被围攻 / 血线偏低';
  if (sk.id === 'disengage' && adjacent.length >= 1 && (Number(opt.distFeet) || 0) > 5) return '已贴身但打不到（先脱离交战）';
  return '';
};

/* 2026-10-13（用户点名：瞬移要做）：**什么时候值得瞬移**（纯函数、零随机、零 DOM）。
   `standing` = 敌方站立名单、`skills` = 本单位全部技能（用来算"我打得到谁"）。
   两条判据（任一成立即可用）：
     ① **够不到**：最近的敌人离我超过『我所有单体攻击技能的最远射程』，且瞬移射程够跨过去；
     ② **被围**：有人贴身（≤30px）而我想拉开——只有射程 ≥ 60 尺的长距瞬移才做（30 尺的迷踪步拉不开）。
   返回原因文案（空串 = 别用）。 */
OD.aiTeleportWhy = function (u, sk, standing, o) {
  const me = u || {}, s = sk || {}, opt = o || {};
  if (!s.teleport) return '';
  const list = (standing || []).filter(c => c);
  if (!list.length) return '';
  const cell = Number(opt.cell) || 46, ppf = Number(opt.pxPerFeet) || (cell / 5);
  const d = c => Math.hypot((c.x || 0) - (me.x || 0), (c.y || 0) - (me.y || 0));
  const nearest = list.slice().sort((a, b) => d(a) - d(b))[0];
  const distFeet = d(nearest) / ppf;
  const myRange = Math.max.apply(null, [5].concat((me.skills || [])
    .filter(x => x && !x.heal && !x.summon && !x.teleport && x.target === 'unit')
    .map(x => x.range || 5)));
  if (distFeet > myRange + 5) {
    const gap = distFeet - myRange;
    if ((s.range || 0) >= gap) return '目标在 ' + Math.round(distFeet) + ' 尺外（打不到）——瞬移贴上去';
  }
  const adjacent = list.filter(c => d(c) <= 30).length;
  if (adjacent >= 1 && (s.range || 0) >= 60) return '被贴身——长距瞬移拉开距离';
  return '';
};

/* 2026-10-13（用户：「墙，现在可以实现了」）：**什么时候值得造墙**（纯函数、零随机、零 DOM）。
   `standing` = 敌方站立名单；`o.distFeet` / `o.pxPerFeet` / `o.cell` 由 battle.js 显式传（口径同 aiTeleportWhy）。
   两条判据（任一成立即可用）：
     ① **敌人正冲我来**：最近的敌人距离 ≤ 墙长 + 2 格（墙横在它必经之路上）；
     ② **被逼近**：最近的敌人 ≤ 2 格（贴身）——造墙断开交战（配合拉距）。
   返回原因文案（空串 = 别用）。
   ⚠ 刻意不做“把敌人圈在墙里”这类高级玩法：那要判断墙两端能否闭合，本层一律返回保守结论。 */
OD.aiWallWhy = function (u, s, standing, o) {
  const me = u || {}, sk = s || {}, opt = o || {};
  if (!sk.wall) return '';
  const list = (standing || []).filter(c => c && c !== me);
  if (!list.length) return '';
  const cell = Number(opt.cell) || 46;
  const ppf = Number(opt.pxPerFeet) || (cell / 5);
  const d = c => Math.hypot((c.x || 0) - (me.x || 0), (c.y || 0) - (me.y || 0));
  const nearest = list.slice().sort((a, b) => d(a) - d(b))[0];
  const distFeet = (opt.distFeet != null) ? Number(opt.distFeet) : (d(nearest) / ppf);
  const wallFeet = Math.max(1, ((sk.wall || {}).length || 4)) * 5;
  if (distFeet > wallFeet + 10) return '';
  return distFeet <= (cell * 2 / ppf) ? '被贴身——造墙断开交战' : '敌人正沿这条线冲过来——横墙拦路';
};

OD.battleActionOptions = function (u, core) {
  const out = [];
  const usable = s => { try { return (!core || !core.skillUsable) ? true : !!core.skillUsable(u, s); } catch (e) { return false; } };
  ((u && u.skills) || []).forEach(s => {
    if (!s || !s.id) return;
    if (s.consume !== 'action' || s.summon) return;   // 附赠走 bonus 字段；召唤的落点不在清单语义内（交本地 AI）
    const area = s.target === 'area' && !!(s.save || s.radius || s.shape);
    /* 2026-10-13（用户点名：瞬移要做）：瞬移技能的 `target` 也是 'area'（落点语义），但**没有** save/radius/shape
       ⇒ 上面那条判不出它。单独认 `teleport:true`，并标 `tp`（提示词里说明 target 填"要传送到谁身边"）。 */
    const tp = !!s.teleport;
    /* 2026-10-13（AI 覆盖面第 1 项：自保/走位）——**自身向**动作（target:'self'：疾走/撤离/回避/躲藏）
       原来整类被排除 ⇒ LLM 想"躲藏/撤离"也选不了，而本地 AI 只用得上被动疾走。
       ⇒ 现在收进清单：标记 selfOnly，目标的语义就是"自己"（下达时 target 填自己，见 validateBattleDecision）。
       ⚠ 仍然只收 consume:'action'（附赠动作走 bonus 字段）；召唤/瞬移/墙**照旧不收**（落点语义不在本清单里）。 */
    const selfOnly = s.target === 'self';
    /* 2026-10-13（用户：「墙，现在可以实现了」）：**墙**也收进清单（原来被整类排除 ⇒ LLM 连选都选不了）。
       它的 target 语义 = “要挡在谁那边”（方向锚点），与范围动作同一套校验口径。 */
    const wall = !!s.wall;
    if (wall) {
      if (!usable(s)) return;
      out.push({ id: s.id, name: s.name || s.id, heal: false, area: false, selfOnly: false, tp: false, wall: true,
        range: s.range || 60, kind: 'attack' });
      return;
    }
    if (!area && !selfOnly && !tp && s.target !== 'unit') return;
    if (!usable(s)) return;
    out.push({ id: s.id, name: s.name || s.id, heal: !!s.heal, area: area, selfOnly: selfOnly, tp: tp,
      range: selfOnly ? 0 : (s.range || (area ? 30 : 5)),   // 范围/瞬移常不写 range —— 按本地 AI 的同款缺省 30 尺
      kind: s.heal ? 'heal' : (s.category === 'spell' ? 'spell' : (s.category === 'cantrip' ? 'cantrip' : 'attack')) });
  });
  out.push({ id: 'attack', name: '普通攻击（武器）', heal: false, range: 5, kind: 'attack' });
  return out;
};

/** 该单位的**扮演提示词**（NPC 走词条资料含 `tactics`；怪物走 stat block 的本能）。 */
OD.battlePersonaFor = function (u, s, campaign) {
  const unit = u || {};
  const bits = [];
  const id = String(unit.id || '').replace(/^npc-/, '');
  let n = null;
  try { n = (OD.allNpcs(s, campaign) || []).find(x => x && x.id === id) || null; } catch (e) { n = null; }
  if (n) {
    bits.push('你是「' + (n.name || unit.name) + '」' + (n.role ? '（' + n.role + '）' : '') + '。');
    const ident = [n.race, n.subrace, n.cls, n.subclass].filter(Boolean).join('/');
    if (ident) bits.push('身份：' + ident + (n.level ? ' Lv' + n.level : '') + '。');
    if (n.desc) bits.push('介绍：' + String(n.desc).slice(0, 200) + '。');
    if (n.wants) bits.push('你想要：' + n.wants + '。');
    if (n.refuses) bits.push('你拒绝：' + n.refuses + '。');
    if (n.attitude != null) bits.push('你对玩家的态度：' + n.attitude + '（' + OD.attitudeBand(n.attitude).label + '）。');
    if (n.faction) bits.push('阵营：' + n.faction + '。');
    const t = Array.isArray(n.tactics) ? n.tactics : (n.tactics ? String(n.tactics).split(/[，,、\n]/) : []);
    const tt = t.map(x => String(x).trim()).filter(Boolean);
    if (tt.length) bits.push('你的打法（**优先照这个来**）：' + tt.join('；') + '。');
    else bits.push('没人写过你的具体打法——按你这个人的性格与处境自己判断。');
  } else {
    bits.push('你是「' + (unit.name || '敌人') + '」——一头按本能作战的生物/怪物。');
    if (unit.cr) bits.push('挑战等级 CR' + unit.cr + '。');
  }
  bits.push('你**不认识**战场之外的任何人，只依据下面给的信息行动；不编造规则、不替玩家做决定。');
  return bits.join('\n');
};

/** 像素/尺（与 battle.js 的 `PX_PER_FEET = CELL / 5` 同口径；battle.js 调用时会显式传）。 */
OD.PX_PER_FEET_DEFAULT = 9.2;
/** 基础参战环境 + 当前战场数据（地形、「谁在场、各自什么状态」）。 */
OD.battleStateText = function (core, u, opts) {
  const o = opts || {};
  const cs = (core && core.combatants) || [];
  const me = u || {};
  /* ⚠ 像素→尺的换算**必须由 battle.js 传进来**（`PX_PER_FEET = CELL/5`）——这里写死会把距离算错一倍。
     缺省 9.2 只是给单测/非战斗调用点的兜底，battle.js 的调用点总是显式传。 */
  const ppf = Number(o.pxPerFeet) || OD.PX_PER_FEET_DEFAULT;
  const feet = c => Math.round(Math.hypot((c.x || 0) - (me.x || 0), (c.y || 0) - (me.y || 0)) / ppf);
  const side = c => (c === me) ? '你' : ((!!c.isPlayer === !!me.isPlayer) ? '友方' : '敌方');
  const tag = c => {
    const t = [];
    if (c.isDead) t.push('已死'); else if (c.isDown) t.push('倒地/濒死');
    if (c.effects && c.effects.length) t.push(c.effects.map(e => e.name || e.id).filter(Boolean).join('/'));
    return t.length ? '（' + t.join('，') + '）' : '';
  };
  const sc = o.scene || (core && core.scene) || {};
  return '【战场】' + (sc.gridWidth || '?') + '×' + (sc.gridHeight || '?') + ' 格（1 格 5 尺）\n【单位】\n' +
    cs.map(c => '- ' + side(c) + ' ' + (c.name || c.id) + '（id=' + c.id + '）：HP ' +
      (c.hp == null ? '?' : c.hp) + '/' + (c.maxHp == null ? '?' : c.maxHp) + '，AC ' + (c.armorClass || '?') +
      '，距你 ' + feet(c) + ' 尺' + tag(c)).join('\n') +
    '\n【你】HP ' + (me.hp == null ? '?' : me.hp) + '/' + (me.maxHp == null ? '?' : me.maxHp) +
    '，AC ' + (me.armorClass || '?') + '，本回合剩余移动力 ' + (o.moves == null ? '?' : o.moves) + ' 尺';
};

/** 上一次请求以来的**战场变化**（`B.log` 切片——对应「每一步提供战场变化数据」）。 */
OD.battleDeltaText = function (B) {
  const logs = (B && B.log) || [];
  const cur = Number(B && B.llmLogCursor) || 0;
  const from = Math.max(0, Math.min(cur, logs.length));
  const lines = logs.slice(from).slice(-12);
  return { text: lines.length ? lines.join('\n') : '（本回合刚开始，暂时没有新的变化）', cursor: logs.length };
};

/** 组装请求（system = 规则与输出格式；user = 你的资料 + 战场 + 变化 + 选项清单）。 */
OD.battleDecisionMessages = function (persona, state, deltaText, options) {
  const opts = (options || []).map(x => x.id + '（' + x.name + (x.heal ? '·治疗' : '') + (x.area ? '·范围' : '') +
    (x.selfOnly ? '，**自身**（target 填你自己）'
      : (x.tp ? '，**瞬移**（target 填你要传送到谁身边，射程 ' + x.range + ' 尺）'
        : (x.wall ? '，**造墙**（target 填你要挡住的那个敌人，墙会横在你与它之间）'
          : '，射程 ' + x.range + ' 尺'))) + '）').join('；');
  const sys = '你在跑团的战斗里扮演**一个单位**，为它做这一回合的战术选择。\n' +
    '只输出**严格 JSON**，不要任何解释文字，格式：\n' +
    '{"action":"<动作 id>","target":"<目标单位 id>","bonus":"<附赠动作 id，没有就 null>","say":"<一句短台词，可空>"}\n' +
    '硬规则：① action 必须是【你能用的动作】里列的 id（没有合适的就用 attack 普通攻击）；\n' +
    '② target 必须是【单位】清单里存在的 id，且与你的阵营相反（治疗动作、以及标了「**自身**」的动作除外——\n' +
    '　　自身向动作的 target 填**你自己**的 id）；\n' +
    '③ 不认识的 id、越界的动作一律非法（系统会退回本地 AI，你会失去这次机会）；\n' +
    '④ **带「·范围」的动作**：target 填**你要瞄准的那个单位**（往它那边放），范围内**敌我一并波及**\n' +
    '　　（误伤是规则的一部分）——所以别把范围动作对着自己人放；\n' +
    '⑤ 标了「**自身**」的动作（疾走/撤离/回避/躲藏）是**自保/走位**：被围攻、血少、够不到目标、\n' +
    '　　或想脱离交战时值得用——它们不造成伤害，别指望解决敌人；\n' +
    '⑥ 标了「**造墙**」的动作：target 填**你要挡住的那个敌人**——墙会横在你与它之间\n' +
    '　　（被逼近、或敌人正冲你来时值得用）；\n' +
    '⑦ 不编造规则、不写数值运算，只做选择。';
  const usr = '【你是谁】\n' + persona + '\n\n' + state + '\n\n' +
    '【自上次以来发生的事】\n' + (deltaText || '（无）') + '\n\n' +
    '【你能用的动作】' + (opts || '（只能用 attack 普通攻击）');
  return [{ role: 'system', content: sys }, { role: 'user', content: usr }];
};

/** 校验并归一化 LLM 的决策。返回 `{ok:true, plan}` 或 `{ok:false, why}`（why 进战斗日志）。 */
OD.validateBattleDecision = function (raw, u, core) {
  const r = raw || {};
  const options = OD.battleActionOptions(u, core);
  const byId = {}; options.forEach(x => { byId[x.id] = x; });
  const action = String(r.action || '').trim();
  if (!byId[action]) return { ok: false, why: '动作「' + action + '」不在可用清单里' };
  const opt = byId[action];
  const target = String(r.target || '').trim();
  const cs = (core && core.combatants) || [];
  const t = cs.find(c => c && c.id === target);
  if (!t) return { ok: false, why: '目标「' + target + '」不在场上' };
  if (t.isDead) return { ok: false, why: '目标是尸体' };
  const sameSide = (!!t.isPlayer === !!(u && u.isPlayer));
  /* 2026-10-13（AI 覆盖面第 1 项）：**自身向**动作（疾走/撤离/回避/躲藏）的目标语义就是"自己"——
     它没有敌我之分，别被下面那条"攻击动作不能选友方"挡掉（否则 LLM 永远用不了这几条）。 */
  if (opt.selfOnly) {
    if (t !== u) return { ok: false, why: '「' + opt.name + '」是自身向动作，target 必须填你自己（' + (u && u.id) + '）' };
  } else if (opt.heal ? !sameSide : sameSide) {
    return { ok: false, why: opt.heal ? '治疗动作只能选友方' : '攻击动作不能选友方' };
  }
  let bonus = (r.bonus == null) ? null : String(r.bonus).trim();
  if (bonus && !((u && u.skills) || []).some(s => s && s.id === bonus && s.consume === 'bonus')) bonus = null;
  return { ok: true, plan: { action: action, target: target, bonus: bonus, say: String(r.say || '').slice(0, 60) } };
};
OD.npcCardOf = function (npc, ctx) {
  const src0 = npc || {};
  const c = Object.assign({}, src0);
  OD.npcIdentity(c, ctx);
  OD.npcDerive(c, ctx);
  const byRole = !!OD.npcRoleIdentity(c);
  return {
    id: c.id, name: c.name || c.id, role: c.role || '',
    race: c.race || '', subrace: c.subrace || '', cls: c.cls || '', subclass: c.subclass || '',
    level: c.level, tier: c.tier || '', note: c.identityNote || '',
    hp: c.hp, ac: c.ac, atk: c.attackBonus, dmg: c.damageDice, cr: c.cr,
    scores: { str: c.str, dex: c.dex, con: c.con, int: c.int, wis: c.wis, cha: c.cha },
    tactics: Array.isArray(c.tactics) ? c.tactics.slice() : (c.tactics ? [String(c.tactics)] : []),
    src: c.idSrc === 'llm' ? 'LLM' : (byRole ? '词表' : '待补'),
    hasBlock: src0.hp != null,
    chapter: (c.chapters && c.chapters.length) ? Math.min.apply(null, c.chapters) : (ctx && ctx.chapter) || 0
  };
};

/** NPC 战斗数据兜底（幂等：已结构化法术不重生成——同一冒险读档不漂移）：
    spells 结构化 + subclass + feats + 背包补全（保留 LLM/词条既有字段）
    ⚠ 2026-10-02：`ctx.pool` = 冒险书的 MOD 法术池（缺省 = `OD.sessionSpellPool()`，即**当前会话这本书**）——
    施法者 NPC 的法术书因此自动带上作者点名的法术（`spellPool` 的机械消费点，见上方消费层注释）。
    显式传 `pool: []` = 明确不要池（工具/测试路径要"纯职业库"时用）。 */
OD.ensureNpcCombat = function (npc, ctx) {
  if (!npc) return npc;
  /* 池来源三级：① ctx.pool 是数组 ⇒ 用它；② ctx 里**显式有 pool 键**（哪怕是 null/[]）⇒ 听调用方的；
     ③ 都没说 ⇒ 当前会话那本书的池（`forEach(OD.ensureNpcCombat)` 会把下标当 ctx 传进来，
     所以这里必须判 `typeof ctx === 'object'`——不然 `'pool' in 0` 直接抛）。 */
  const pool = (ctx && typeof ctx === 'object' && Array.isArray(ctx.pool)) ? ctx.pool
    : ((ctx && typeof ctx === 'object' && ('pool' in ctx)) ? (ctx.pool || [])
      : ((OD.sessionSpellPool ? OD.sessionSpellPool() : [])));
  // 法术：结构化法术书（{cantrips,...}）才被 buildSkills 挂接——旧数据空/扁平列表视为缺失
  const has = !!(npc.spells && npc.spells.cantrips);
  if (!has) {
    if (Array.isArray(npc.spells) && npc.spells.length) {
      npc.spells = OD.npcSpellsFromFlat(npc.spells);
      if (!npc.spells.cantrips && !npc.spells.level1) npc.spells = OD.npcSpellsByClass(npc.cls, npc.level, npc, pool);   // 花名册全是叙事法术 → 职业库兜底
    } else npc.spells = OD.npcSpellsByClass(npc.cls, npc.level, npc, pool);
  }
  if (!npc.subclass) npc.subclass = OD.npcSubclass(npc.cls, npc);
  if (!npc.feats || !npc.feats.length) npc.feats = OD.npcFeats();
  OD.npcLoot(npc);
  return npc;
};
