/* ============================================================
   mod-data.js · MOD 数据层（2026-09-30【手册与数据库】；2026-10-01 加「MOD 集合」层）
   ------------------------------------------------------------------
   职责（本文件是**唯一权威**，面板只做渲染）：
     ① FIELD_MODEL —— 三类 MOD 的**字段模型**。
        设计原则（用户 2026-09-30 拍板）：**先有字段模型、再有表单**，表单由模型驱动渲染。
        模型是官方数据字段空间的**超集** ⇒ 「某个官方条目填不出来」在设计层面不可能。
        每个叶子带 engine 状态：'on' 引擎认（写了就生效）/ 'partial' 近似 / 'off' 仅存（引擎未实现）。
        字段还可带 when(rec) —— **条件暴露**（选了墙才给墙的尺寸，选了豁免才给 DC）。
     ② MOD 集合层（2026-10-01 用户第 4/5 条）：
        **一个 MOD = 一个集合（法术集/怪物包/物品包），集合里有 N 个条目**。
        「新建 MOD」= 建一个空集合；「新建法术」= 在当前选中的集合下加一条。
        官方数据（🔒 DND官方数据）与 MOD 是**两类来源**，在面板里分开导航；官方永远只读。
     ③ copyThroughModel() —— 按模型逐字段复制（「⧉ 复制官方条目」与**表达力闭合测试**共用它）。
     ④ normalize()/derive() —— DSL ⇄ 引擎字段的双向投影：normalize 打开表单时**只补不删**
        （把官方已有的 autoHit/save 反推成「判定方式」），derive 保存时把 DSL 落成引擎字段。
     ⑤ validate() —— 冲突闸门（官方永不改动：MOD 不许用官方 id、法术不许与官方同名）。
     ⑥ applyOne / removeOne / mergeAll —— 合并进 OD.MONSTERS / OD.ITEMS / OD.SPELLS / OD.SKILLS 与摘除。
       ⚠ **一条 MOD = 一个对象**：存盘那份就是运行时那份（不双写两份）⇒ 编辑必须就地改（gr134 教训）。
       ⚠ **零副作用**：没有任何 MOD 时 mergeAll() 是纯 no-op（现有 20+ 测试与官方基线不受影响）。
   ============================================================ */
var OD = window.OD || {};

OD.modData = (function () {
  /* `n/a` = **不参与判定**（不是「没实现」）：透传字段 / 固定只读 / 只服务车卡的字段走它，
     免得它们混在 ❌ 桶里污染审计（Phase 0 口径）。 */
  const E_ON = 'on', E_PART = 'partial', E_OFF = 'off', E_NA = 'n/a';
  /** 字段声明：k=键名 label=中文 type=控件 engine=引擎状态（默认 on）
      o.when(rec) = 条件暴露；o.dyn = 动态选项来源（学派跟着职业走） */
  function F(k, label, type, o) { return Object.assign({ k: k, label: label, type: type, engine: E_ON }, o || {}); }
  const SUB = (k, label, fields, o) => Object.assign({ k: k, label: label, type: 'sub', fields: fields, engine: E_ON }, o || {});
  const ROWS = (k, label, fields, o) => Object.assign({ k: k, label: label, type: 'rows', fields: fields, engine: E_ON }, o || {});

  /* ---------------- 选项词表 ----------------
     ⚠ 2026-10-01 用户第 6r 条「英文字段、变量全部改中文」：所有 opts 一律写成
     [值, 中文标签] 对（纯中文的可以只写值，optPairs() 会归一化）。值不变、只改显示。 */
  const OPT = {
    cls: [['wizard', '法师'], ['cleric', '牧师'], ['ranger', '游侠'], ['bard', '吟游诗人'], ['sorcerer', '术士'], ['warlock', '邪术师'], ['druid', '德鲁伊'], ['paladin', '圣武士'], ['fighter', '战士'], ['monk', '武僧'], ['rogue', '游荡者'], ['barbarian', '野蛮人']],
    level: [[0, '戏法'], [1, '1 环'], [2, '2 环'], [3, '3 环'], [4, '4 环'], [5, '5 环'], [6, '6 环'], [7, '7 环'], [8, '8 环'], [9, '9 环']],
    /* 学派：**跟着职业走**（用户：学派咱们是有的，子职业那里）——见 schoolOpts() */
    school: [['防护', '防护学派'], ['咒法', '咒法学派'], ['预言', '预言学派'], ['附魔', '附魔学派'], ['塑能', '塑能学派'], ['幻术', '幻术学派'], ['死灵', '死灵学派'], ['变化', '变化学派'], ['通用', '通用（不分学派）']],
    shape: [['', '无（落点 / 单体 / 圆形范围）'], ['ring', '自身环（以自己为圆心）'], ['line', '线形'], ['cone', '锥形'], ['wall', '墙']],
    mode: [['point', '点地 / 单体'], ['self', '自身'], ['caster', '以自己为圆心'], ['corpse', '尸体 / 骸骨堆（只能对尸体放）'], ['ally-undead', '友方亡灵（目标必须是不死生物）']],
    origin: [['point', '落点'], ['caster', '施法者自身']],
    target: [['unit', '单体'], ['area', '区域'], ['self', '自身']],
    targetSide: [['', '不限'], ['ally', '仅友方'], ['enemy', '仅敌方（引擎未实现）']],
    consume: [['action', '1 动作'], ['bonus', '1 附赠动作'], ['reaction', '1 反应'], ['ritual', '仪式']],
    kind: [['attack', '攻击检定'], ['save', '目标豁免'], ['auto', '自动命中（无需检定）'], ['effect', '无判定（纯效果）']],
    adv: [[0, '普通'], [1, '优势'], [-1, '劣势']],
    saveStat: [['str', '力量'], ['dex', '敏捷'], ['con', '体质'], ['int', '智力'], ['wis', '感知'], ['cha', '魅力']],
    triggerOn: [['turnStart', '回合开始'], ['attack', '攻击时'], ['takeDamage', '受到伤害时'], ['enterArea', '进入区域时']],
    dmgType: ['钝击', '穿刺', '挥砍', '强酸', '寒冷', '火焰', '力场', '闪电', '黯蚀', '毒素', '光耀', '雷鸣', '心灵'],
    skillTag: [['fire', '火焰'], ['cold', '寒冷'], ['electric', '闪电'], ['force', '力场'], ['radiant', '光耀'], ['necrotic', '黯蚀'], ['poison', '毒素'], ['psychic', '心灵'], ['thunder', '雷鸣'], ['acid', '强酸'], ['piercing', '穿刺'], ['bludgeoning', '钝击'], ['wind', '风']],
    /* 效果 tag：引擎真正读的就是这 55 个（词表来自 2026-09-30 的 EFFECT_TAG_LIST 兜底串） */
    effectTag: [['alert', '警觉'], ['atk-adv', '攻击优势'], ['atk-dis', '攻击劣势'], ['banished', '放逐'], ['blinded', '目盲'], ['brace-maneuver', '架势'], ['burning', '灼烧'], ['camp-supplies', '营地补给'], ['charger', '冲锋'], ['charmed', '魅惑'], ['cold', '寒冷'], ['deafened', '耳聋'], ['defensive-duelist', '决斗防御'], ['difficult-terrain', '劣势地形'], ['disengaging', '撤离'], ['dot', '持续伤害'], ['dual-wielder', '双持'], ['electric', '闪电'], ['elemental-adept', '元素精通'], ['enfeeble', '虚弱'], ['exhaustion', '力竭'], ['fire', '火焰'], ['fly', '飞行'], ['freedom', '自由行动'], ['frightened', '恐慌'], ['grappled', '擒抱'], ['great-weapon-master', '巨武大师'], ['half-dmg', '伤害减半'], ['haste', '加速'], ['healing-potion', '治疗药水'], ['heavy-armor-master', '重甲大师'], ['inactive', '失能'], ['longstrider', '大步流星'], ['mark', '标记'], ['martial-adept', '武艺精通'], ['mobile', '灵动'], ['next-hit', '下次命中'], ['next-miss', '下次失手'], ['no-move', '无法移动'], ['poison', '毒素'], ['paralyzed', '麻痹'], ['petrified', '石化'], ['poisoned', '中毒'], ['polearm-master', '长武大师'], ['prone', '倒地'], ['raging', '狂暴'], ['rune-hill', '山丘符文'], ['savage-attacker', '凶蛮攻击'], ['restrained', '束缚'], ['save-buff', '豁免增益'], ['sentinel', '哨兵'], ['sharpshooter', '神射手'], ['shield-master', '盾牌大师'], ['silenced', '沉默'], ['slow', '缓慢'], ['slowed', '减速'], ['spell', '法术（任意法术效果）'], ['spell-sniper', '法术狙击'], ['str-con-bonus', '力体加值'], ['stunned', '震慑'], ['taunted', '受挑衅'], ['tgt-adv', '被击时优势'], ['tgt-dis', '被击时劣势'], ['thorns', '荆棘'], ['trap', '陷阱'], ['unconscious', '昏迷'], ['unarmed', '徒手'], ['war-caster', '战地施法者']],
    monTags: ['野兽', '不死生物', '类人生物', '元素', '天界', '巨人', '异怪', '怪兽', '构装生物', '植物', '泥怪', '精类', '邪魔', '龙类'],
    size: [['Tiny', '微型'], ['Small', '小型'], ['Medium', '中型'], ['Large', '大型'], ['Huge', '巨型']],
    attrKeys: [['str', '力量'], ['dex', '敏捷'], ['con', '体质'], ['int', '智力'], ['wis', '感知'], ['cha', '魅力']],
    condOp: [['>=', '大于等于 ≥'], ['<=', '小于等于 ≤'], ['==', '恰好等于 ='], ['!=', '不等于 ≠']],
    itemCat: [['gear', '装备 / 杂物'], ['weapon', '武器'], ['armor', '护甲'], ['shield', '盾牌'], ['loot', '战利品'], ['ring', '戒指'], ['cloak', '披风'], ['head', '头部'], ['arms', '臂部'], ['feet', '足部'], ['hands', '手部'], ['neck', '颈部'], ['scroll', '卷轴'], ['currency', '钱币']],
    rarity: [['普通', '普通'], ['非普通', '非普通'], ['稀有', '稀有'], ['非常稀有', '非常稀有'], ['传说', '传说']],
    weaponKind: [['simple-melee', '简易近战'], ['simple-ranged', '简易远程'], ['martial', '军用']],
    props: ['轻型', '灵巧', '双手', '重型', '投掷', '多用', '弹药', '装填', '触及', '特殊', '扫射', '弹容', '诀别遗物'],
    armorKind: [['light', '轻甲'], ['medium', '中甲'], ['heavy', '重甲']],
    useType: [['heal', '治疗'], ['supply', '补给'], ['other', '其他']],
    /* 2026-10-10 片 3：图鉴解析新增两类 —— legendary（传奇动作：只带消耗与描述，引擎不把它当普攻）
       与 utility（纯描述条目：无骰无豁免，引擎跳过、面板照看）。 */
    actionKind: [['melee', '近战'], ['ranged', '远程'], ['save', '豁免'], ['spell', '施法'], ['legendary', '传奇动作'], ['utility', '其他（纯描述）']],
    /* 目标筛选用的种族表（官方种族 + 常见怪物类人种族，可自由输入别的） */
    races: ['人类', '精灵', '矮人', '半身人', '半精灵', '半兽人', '提夫林', '龙裔', '侏儒', '地精', '兽人', '大地精', '狗头人', '豺狼人', '蜥蜴人', '鱼人', '卓尔', '灰矮人', '巨人', '亡灵']
  };
  /* 职业中文名（schoolOpts 组装标签用） */
  const clsCn = v => { const p = OPT.cls.find(x => x[0] === v); return p ? p[1] : (v || ''); };
  /** opts 归一化：['a','b'] → [{v:'a',t:'a'}]；[['a','甲']] → [{v:'a',t:'甲'}] */
  function optPairs(opts) {
    return (opts || []).map(o => Array.isArray(o) ? { v: o[0], t: String(o[1]) } : { v: o, t: String(o) });
  }
  /** 某条法术的**学派候选**：所选职业的子职业（法师的 8 个学派就是这么来的）+ 无职业时的通用 8 学派 */
  function schoolOpts(rec) {
    const out = [], seen = {};
    const push = (v, t) => { const k = String(v == null ? '' : v); if (!k || seen[k]) return; seen[k] = 1; out.push([v, t]); };
    ((rec && rec.classes) || []).forEach(c => {
      const cn = clsCn(c && c.cls);
      (((OD.SUBCLASSES || {})[c && c.cls]) || []).forEach(s => push(s.name, cn ? cn + ' · ' + s.name : s.name));
    });
    if (!out.length) OPT.school.forEach(p => push(p[0], p[1]));
    return out;
  }

  /* ---------------- 模型：法术 ---------------- */
  const SPELL = [
    { id: 'base', label: '基本', hint: '写进 OD.SPELLS[职业][环级]——车卡选法术、NPC 法术书都读它', fields: [
      F('name', '名称', 'text', { req: 1, note: '不得与官方法术同名（玩家口径）' }),
      F('enabled', '启用', 'bool', { def: true, note: '取消勾选 = 从运行时库完全摘除（条目不删，标 ⏸）' }),
      F('ritual', '仪式', 'bool', { note: '仪式施法：多花 10 分钟，不消耗法术位' }),
      ROWS('classes', '职业归属', [
        F('cls', '职业', 'enum', { opts: OPT.cls, req: 1 }),
        F('level', '环级', 'enum', { opts: OPT.level, num: 1, req: 1 })
      ], { note: '与官方同构：同一法术可多职业、各职业环级可不同' }),
      F('school', '学派', 'enum', { dyn: 'school', engine: E_NA, note: '候选跟着上面的职业走（法师 → 8 个学派）——就是职业的子职业表' }),
      F('desc', '描述', 'textarea', { note: '留空则按「环级 · 施法时间 · 射程 · 持续」自动拼前缀' })
    ] },
    { id: 'time', label: '施法时间与持续', fields: [
      /* 用户 2026-10-01 第 6c 条：「施法时间是指的什么？吟唱吗？」——不是吟唱，
         就是 D&D 的「这一下花你什么资源」（1 动作/附赠/反应/仪式），所以直接用它当标签。 */
      F('consume', '施法时间', 'enum', { opts: OPT.consume, def: 'action', note: '不是吟唱时间：指的是一次施法消耗你什么（动作 / 附赠 / 反应 / 仪式）' }),
      F('sustained', '是否持续性法术', 'bool', { note: '勾了才给「持续回合数」；不勾 = 立即结算完' }),
      F('durationRounds', '持续回合数', 'num', { when: r => !!r.sustained, note: '单位 = 回合（战斗内 1 回合 ≈ 6 秒）' }),
      F('concentration', '需要专注', 'bool', { when: r => !!r.sustained, note: '受伤害要做专注检定；断了法术就结束' })
    ] },
    { id: 'targeting', label: '定位与 AOE', hint: '只暴露当前形状要用的参数：选线形才给长宽、选墙才给墙的尺寸', fields: [
      F('mode', '施法对象', 'enum', { engine: E_ON, opts: OPT.mode, def: 'point', note: 'point/self/caster 会投影成引擎的 target' }),
      F('shape', 'AOE 形状', 'enum', { opts: OPT.shape, engine: E_ON, note: '没选 = 落点/单体；半球罩不实现（2D 工具没有高度，与圆等价）' }),
      F('radius', '半径（格）', 'num', { when: r => !r.shape || r.shape === 'ring', note: '1 格 = 5 尺' }),
      SUB('line', '线形尺寸', [F('length', '长（格）', 'num'), F('width', '宽（格）', 'num')], { when: r => r.shape === 'line' }),
      SUB('cone', '锥形尺寸', [F('length', '长（格）', 'num'), F('width', '远端宽（格）', 'num')], { when: r => r.shape === 'cone' }),
      SUB('wall', '墙', [
        F('length', '长度（格，默认 / 上限）', 'num'), F('width', '宽（格）', 'num'),
        F('dice', '每回合伤害骰', 'text'), F('tags', '标签', 'tags', { opts: OPT.skillTag }),
        F('block', '阻挡移动', 'bool'), F('duration', '持续（回合）', 'num'),
        /* 2026-10-05 Phase 0 审计：`battle.js:4710` 的权威注释写着「冰板分段（segments）只做数据与视觉预留，
           几何仍走 crossWall」⇒ 视觉分段**已实现**、几何没有 ⇒ 标 partial（不是❌）并写明口径。 */
        F('segments', '分段（冰板数）', 'num', { engine: E_PART, note: '视觉已按 N 道缝分段；碰撞/伤害仍按整条线段（crossWall 口径）' }),
        /* 2026-10-05 Phase 0 审计改标记：`battle.js:4714` 的 `wallLimits` **真读** w.minLength / w.maxLength
           （拖拽量化 clamp 到 min..max）——原来标 E_OFF 是错的。 */
        F('minLength', '最短（格）', 'num'), F('maxLength', '拖动上限（格）', 'num'),
        F('range', '起点最远（尺）', 'num', { engine: E_ON, note: '起点超出射程 ⇒ 预览转红 + 拒绝确认（`battle.js` 的 wallCandidate 已按它拦）' })
      ], { when: r => r.shape === 'wall' }),
      F('origin', '圆心', 'enum', { engine: E_ON, opts: OPT.origin, def: 'point', note: '落点：以目标点画圈；施法者自身：以自己画圈' }),
      F('followCaster', '绑定自身（跟随移动）', 'bool', { engine: E_ON, note: '圈跟着施法者走（灵体卫士那类）；写进地形/光环的 follow' }),
      F('ignoreLineOfSight', '无视视线', 'bool', { engine: E_ON, note: '魔法飞弹那种自动巡航 = 勾；灼热射线必须看见 = 不勾。引擎当前是纯空地（没有视线/地形遮挡），所以先只存进数据层' }),   // 2026-10-06 Phase 2：`battle.js` 的施法拦截闸门已按它放行
      F('maxTargets', '目标数上限', 'fixed', { value: 20, engine: E_NA, note: '全库固定 20，所有法术共用，不开放修改' }),
      SUB('appliesTo', '只对满足者生效', [
        F('creatureTypes', '生物类型（满足其一）', 'multi', { engine: E_ON, opts: OPT.monTags }),
        F('excludeTypes', '排除生物类型', 'multi', { engine: E_ON, opts: OPT.monTags }),
        F('sizes', '体型', 'multi', { engine: E_ON, opts: OPT.size }),
        F('races', '种族', 'tags', { engine: E_ON, opts: OPT.races }),
        F('classList', '职业', 'multi', { engine: E_ON, opts: OPT.cls }),
        F('levelMin', '等级至少', 'num', { engine: E_ON }), F('levelMax', '等级至多', 'num', { engine: E_ON }),
F('ageMin', '年龄至少', 'num', { engine: E_OFF, note: '单位侧没有 age 字段 ⇒ 引擎不读（先存）' }), F('ageMax', '年龄至多', 'num', { engine: E_OFF, note: '同上' }),
        F('hasSoul', '有灵魂', 'bool', { engine: E_ON }), F('hasBones', '有骨骼', 'bool', { engine: E_ON }),
        F('intMin', '智力至少', 'num', { engine: E_ON }),
        ROWS('attrRules', '属性条件（六项属性里的某一项）', [
          F('key', '属性', 'enum', { opts: OPT.attrKeys }), F('op', '比较', 'enum', { opts: OPT.condOp, def: '>=' }),
          F('value', '数值', 'num'),
          /* 2026-10-06 口径题① 用户拍板「照样受影响」= 字段字面「**或**豁免成功也生效」：
             属性条件不满足的目标掷一次豁免，**成功 ⇒ 照样受影响**；失败 ⇒ 不受影响。 */
          F('orSave', '或豁免成功也生效', 'bool', { engine: E_ON, note: '属性条件不满足时给目标一次豁免：**成功也照样受影响**（2026-10-06 你拍板的口径）；失败则不受影响' })
        ], { engine: E_ON })
      ], { engine: E_ON, note: '不符合条件的目标即使在场、在范围内也不受影响——判据 `_appliesToVerdict`（硬条件一律拦；勾了 orSave 的属性条件改为掷豁免）' })
    ] },
    { id: 'resolution', label: '判定与结算', fields: [
      /* ⚠ 2026-09-30 闭合探针抓到：category 是 OD.SKILLS 的**必填字段**（决定它进不进战斗技能表） */
      F('category', '技能类别', 'enum', { opts: [['', '不进战斗表'], ['spell', '法术'], ['cantrip', '戏法'], ['class', '职业特性']], note: '填了才会写进 OD.SKILLS（战斗技能条）' }),
      F('kind', '判定方式', 'enum', { engine: E_ON, opts: OPT.kind, def: 'attack', note: '攻击检定 / 目标豁免 / 自动命中 / 无判定——下面只暴露这条路要填的字段' }),   // 2026-10-06 Phase 4：DSL 字段，derive()/normalize() **双向投影**到 autoHit/save/attackRollOnly（填了就有效）
      /* 用户第 6p 条：原来「自动命中」「仅攻击检定」跟判定方式重复 ⇒ 改成**派生只读行** */
      F('autoHit', '自动命中', 'derived', { from: r => r.kind === 'auto', note: '由判定方式决定（选「自动命中」即为是）' }),
      F('attackRollOnly', '仅攻击检定（无伤害）', 'derived', { from: r => r.kind === 'attack' && !(r.damageDiceSides > 0), note: '由判定方式 + 有没有伤害骰决定' }),
      F('target', '引擎目标', 'enum', { opts: OPT.target, note: '由「施法对象」投影；也可直接改' }),
      F('range', '射程（尺）', 'num'),
      F('advantage', '攻击优势', 'enum', { opts: OPT.adv, num: 1, def: 0 }),
      F('advantageVs', '对含此 tag 的目标才优势', 'multi', { opts: OPT.effectTag, note: '目标身上有其中任一 tag 时，本次攻击取优势（引擎已实现）' }),
      F('multi', '多段：每回合可打几发', 'num', { note: '魔法飞弹 3 枚 / 灼热射线 3 道 = 3 段。每段**独立**检定、独立结算伤害（抗性/易伤/专注/死亡豁免都按段算）' }),
      F('stack', '多段可集中同一目标', 'bool', { note: '勾 = 三道光束能全打一个人（灼热射线）；不勾 = 必须分散' }),
      F('hits', '命中次数（近战多段）', 'num', { note: '一次动作 N 次独立近战检定（疾风连击那类）' }),
      /* 2026-10-06（P1 1.4）：`damageParts` **引擎已支持**（`performSkill` 后置挂载逐段结算，每段各自吃抗性），
         但**表单不暴露** —— 2026-10-01 用户第 6q 条明确把它删了（理由：被「每回合可打几发」+「可集中同一目标」包进去），
         `verify-database-panel.js` 有断言钉着这一点（本轮加回去时当场被抓住，已撤回）。
         要走多段：老 MOD 数据 / 导入 JSON 里直接写 `damageParts:[{dice,type}]` 依然生效；
         **要不要把表单行恢复，等用户拍板**（见记忆 §二十一）。 */
      F('targetSide', '作用侧', 'enum', { opts: OPT.targetSide }),
      SUB('save', '豁免', [
        F('stats', '豁免属性（依次）', 'multi', { opts: OPT.saveStat, note: '可多选 = 依次豁免（引擎目前只用第一个）' }),
        F('stat', '豁免属性（单个·兼容字段）', 'enum', { opts: OPT.saveStat }),
        F('dc', '豁免 DC', 'num'), F('type', '伤害类型', 'enum', { opts: OPT.dmgType }),
        F('dice', '伤害骰（如 3d6）', 'text'), F('diceWounded', '已受伤者的骰', 'text'),
        F('halfOnSuccess', '成功减半', 'bool'), F('radius', '溅射半径（格）', 'num'),
        F('bonus', '固定加值', 'num'), F('dcFromKi', 'DC 取气', 'bool')
      ], { when: r => r.kind === 'save', note: '判定方式选了「目标豁免」才暴露' }),
      F('damageDiceSides', '伤害骰面', 'num', { note: 'd 几（4/6/8/10/12）' }),
      F('damageCount', '伤害骰数', 'num', { note: '几颗（2d6 就填 2）' }),
      F('damageBonus', '伤害加值', 'num'),
      F('tags', '元素 / 音效标签', 'tags', { opts: OPT.skillTag, note: '填对它有音效（beam_标签）与元素联动' }),
      F('lifesteal', '吸血', 'bool'),
      /* 2026-10-06 真机⑥（骸骨易位）：**交换位置** —— 施法者与目标互换坐标（不造成伤害；任一侧被占则拒绝）。 */
      F('swap', '交换位置（与目标互换）', 'bool', { engine: E_ON, note: '骸骨易位那类：不走攻击检定、不造成伤害；与 mode=友方亡灵 配合用' }),
      F('banishOnHit', '命中放逐', 'bool', { note: '引擎已实现逐条判定（命中即挂下面那个效果）；想要豁免型放逐看库里的《放逐术》' }),
      /* 2026-10-01 放逐斩升级时新增的字段 —— ⚠ 给官方数据加字段**必须同步模型**，
         否则 db-panel 的「表达力闭合」当场红（这次就红了：缺口 .banishEffect）。 */
      SUB('banishEffect', '命中放逐挂的效果', [
        F('id', '效果标识（id）', 'text'), F('name', '名称', 'text'),
        F('tags', '效果标签', 'tags', { opts: OPT.effectTag }),
        F('duration', '持续（回合）', 'num')
      ], { note: '默认「放逐 / banished+inactive / 2 回合」；放逐斩写的是 10 回合（专注至多 1 分钟）' }),
      F('powerAttack', '力量猛击', 'bool'),
      F('branchBy', '按目标分支结算（引擎未实现）', 'enum', { engine: E_OFF, opts: [['', '不分支'], ['creatureType', '按生物类型']] }),
      F('branches', '分支内容（JSON）', 'json', { engine: E_OFF, note: '例：{"undead":{...},"living":{...}}' })
    ] },
    { id: 'effects', label: '效果与触发', fields: [
      ROWS('applyEffects', '附加效果', [
        F('id', '效果标识（id）', 'text'), F('name', '名称', 'text'),
        F('tags', '效果标签（引擎真正读这些）', 'tags', { opts: OPT.effectTag }),
        F('duration', '持续（回合）', 'num'), F('dice', '每回合伤害骰', 'text'), F('dmgLabel', '伤害类型', 'enum', { opts: OPT.dmgType }),
        F('regen', '每回合临时生命', 'num'), F('reflect', '反伤', 'num'), F('stack', '可叠加', 'bool')
      ], { note: '标签命中引擎词表才算真生效' }),
      F('clearFx', '清除的效果 id', 'tags'),
      F('clearDebuffs', '清除负面状态', 'bool'),
      F('heal', '治疗', 'bool'), F('tempHp', '临时生命', 'num'), F('tempHpDice', '临时生命骰', 'text'), F('tempHpBonus', '临时生命加值', 'num'),
      F('stabilize', '稳定伤势', 'bool'), F('revive', '复活', 'bool'), F('sleepDice', '睡眠骰', 'text'),
      F('suppressTags', '压制这些防护收益', 'tags', { engine: E_ON, opts: [['invisibility', '隐形'], ['sanctuary', '庇护术'], ['blur', '朦胧术'], ['mirror-image', '镜影术']] }),
      /* 2026-10-06（做 MOD 导入时发现）：解除链的**施加方**原来是 JSON-only —— MOD 法术的 id 是自动生成的
         （`mod-spell-N`），永远撞不上 `dispel-magic`/`remove-curse`，所以「我这法术算哪种解除」必须能填。
         引擎 `removalMethodOf` 三条认法里这条优先级最高（显式 removeBy > 法术 id > tags，heal 标签除外）。 */
      F('removeBy', '本技能算哪种解除手段', 'enum', { engine: E_ON, note: '填了它，这个技能就能拆掉「移除方式」里勾了同一项的那些形态（解除链的施加方）', opts: [['', '（不是解除类）'], ['dispel', '解除魔法'], ['remove-curse', '移除诅咒'], ['greater-restoration', '高等复原术'], ['heal', '治疗术'], ['wish', '祈愿术']] }),
      SUB('dr', '固定减伤', [F('amount', '减伤点', 'num', { engine: E_ON }), F('decays', '每减免一次 -1', 'bool', { engine: E_ON }), F('vsTags', '对哪些 tag 生效', 'tags', { engine: E_ON, opts: OPT.skillTag })], { engine: E_ON }),
      SUB('escalation', '逐轮递增', [F('perRound', '每轮 +N', 'num', { engine: E_ON }), F('max', '上限', 'num', { engine: E_ON })], { engine: E_ON }),
      ROWS('triggers', '事件触发', [
        F('on', '触发时机', 'enum', { engine: E_ON, opts: OPT.triggerOn }), F('type', '限定伤害类型', 'enum', { engine: E_ON, opts: OPT.dmgType }),
        F('amount', '点数', 'num', { engine: E_ON }), F('oncePerRound', '每轮一次', 'bool', { engine: E_ON })
      ], { engine: E_ON, note: '四个时机齐了：回合开始 / 攻击时 / 受到伤害 / 进入区域' }),
      /* 用户第 6t 条：「治疗无效删了；移除方式、外观变化、变身换形这些都没实现，先都保留」 */
      SUB('onKill', '击杀触发', [SUB('summon', '生成召唤物', [F('id', '形态 id', 'text', { engine: E_ON }), F('count', '数量', 'num', { engine: E_ON })], { engine: E_ON })], { engine: E_ON, note: '例：死于本法术者爆出受你控制的骷髅' }),
      SUB('transform', '单位类型转变（除「豁免优势」外都已做）', [
        F('creatureType', '改为', 'enum', { engine: E_ON, opts: OPT.monTags, note: '引擎在施加时记下原形快照（prevCreatureType）⇒ 效果到期或被解除时自动还原' }),
        F('immuneTypes', '伤害免疫', 'tags', { opts: OPT.dmgType }),
        F('immuneTags', '状态免疫', 'tags', { engine: E_ON, opts: OPT.effectTag }),
        /* 2026-10-06 用户拍板（口径题②）：**按 tag**（不是按豁免属性）。判据写死：
       本形态挂上之后，凡"**来源**带这些 tag 之一"的豁免，该目标取**优势**（掷 2 取高）。
       "来源 tag" = 施法者那次技能的 `tags` ∪ `applyEffects[].tags` ∪ `triggers[].tags`；
       无技能来源（地形/持续伤害/陷阱）没有 tag ⇒ 不给优势。引擎 = combat-core 的 `_formSaveAdvantage`。
       ⚠ 与同组的 `immuneTags`（状态免疫）**同一套词表、同一条轴**：免疫 = 挂不上，优势 = 有机会扛住。 */
    F('saveAdvantage', '豁免优势（对含此 tag 的效果）', 'tags', { engine: E_ON, opts: OPT.effectTag }),
        SUB('lowHp', '低血回复', [F('belowPct', '血量低于 %', 'num', { engine: E_ON }), F('heal', '回复', 'text', { engine: E_ON }), F('min', '最少', 'num', { engine: E_ON })]),
        /* 2026-10-06 Phase 4：勾了哪几条，那几条法术就能把这个形态拆掉（引擎读 = combat-core 的解除链）。
           ⚠ 这张表与 `combat-core.js` 的 `REMOVAL_METHODS/REMOVAL_LABEL` **必须一致**（`combat-core.test.js` 有断言盯着）。 */
        F('removableBy', '移除方式', 'tags', { engine: E_ON, opts: [['dispel', '解除魔法'], ['remove-curse', '移除诅咒'], ['greater-restoration', '高等复原术'], ['heal', '治疗术'], ['wish', '祈愿术']], note: '勾中的解除法术能拆掉这个形态；拆掉（或到期）后单位类型自动还原' }),
        F('appearance', '外观变化', 'text', { engine: E_ON, note: '纯文案：调查面板里标出「这不是它本来的样子」' })
      ], { engine: E_PART, note: '只剩「豁免优势」没做（口径待拍板），其余六项都已进引擎' }),
      /* 2026-10-06 真机⑮（用户：「你现在的变身成狼还会对所有单位释放，但是荒野形态**只能对自己**释放」）：
       这一组只服务荒野形态 ⇒ `derive()` 会把带 shapeshift 的技能**强制成 target:self**，
       引擎侧还有一道 fail-closed（目标不是施法者本人就拒绝）。 */
    SUB('shapeshift', '变身 / 换形（只能对自己）', [
        F('monsterId', '形态（怪物 id）', 'tags', { engine: E_ON, note: '可写多个候选（多选 ⇒ 释放时弹面板挑）' }),
        F('beasts', '野兽形态（按 CR 上限筛）', 'bool', { engine: E_ON, note: '荒野形态用：从怪物库按 CR 上限（L2 1/4、L4 1/2、L8 1）现筛野兽' }),
        F('keepMental', '保留心智属性', 'bool', { engine: E_NA, note: '心智三属性（智/感/魅）本来就不在改写清单里 ⇒ 勾不勾都一样，引擎不读' })
      ], { engine: E_ON, note: '荒野形态专用：**只能对自己**；形态 = 目标物全属性 + **一管独立的血**（打空不倒地、优先变回原形，并把变身前的血量读回）' }),
      /* 2026-10-06 真机⑥（负能量场「不跟随移动 + 专注没做」）：aura **落地** —— `derive()` 把它投影成
         `groundFx{follow:true, auraTick:true, aura:{branchBy,dice}}`（跟随 / 时长 / 专注全走既有地形机器），
         battle.js 的 tickGroundFx 每回合按 `branchBy` 分支：命中者**回血**、其余**受伤**。例：灵体卫士 / 负能领域。 */
      SUB('aura', '跟随自身光环（跟随移动 + 每回合结算）', [
        F('radius', '半径（格）', 'num', { engine: E_ON }),
        F('perTurn', '每回合结算', 'bool', { engine: E_ON }),
        F('dice', '每回合伤害 / 回复骰', 'text', { engine: E_ON, note: '命中 branchBy 的一方**回复**、其余**受伤**（同一个骰）' }),
        F('branchBy', '按类型分支', 'enum', { engine: E_ON, opts: OPT.monTags })
      ], { engine: E_ON, note: '例：灵体卫士 / 负能领域' })
    ] },
    { id: 'summon', label: '召唤', fields: [
      F('summon.id', '形态 id', 'text', { hint: 'OD.SUMMONS 或 OD.MONSTERS 的 id' }),
      F('summon.name', '显示名', 'text'), F('summon.count', '数量', 'num'),
      F('summon.options', '可选形态', 'tags'),
      F('summon.origin', '出现位置', 'enum', { engine: E_ON, note: '`corpse` 需要战场尸体坐标——现在 battle.js 的 B.deaths 只记 {name,side}、没有坐标 ⇒ 先补坐标（Phase 2 尾巴）', opts: [['tile', '点地'], ['corpse', '指定尸体']] }),
      SUB('summon.light', '自带光源', [F('radius', '照亮半径（格）', 'num', { engine: E_ON }), F('color', '颜色', 'color', { engine: E_ON })], { engine: E_ON }),
      F('summon.taunt', '吸引敌人攻击', 'bool', { engine: E_ON })   // 2026-10-06 Phase 2：敌方 AI 目标池已按它提权（battle.js:2008）
    ] },
    { id: 'visual', label: '表现（动画 / 音效）', fields: [
      F('beam', '射线光束', 'bool'), F('beamColor', '光束颜色', 'color'),
      F('touchFx', '接触特效色', 'color'),
      SUB('zap', '持续伤害（续伤）', [F('name', '名称', 'text'), F('dice', '伤害骰', 'text'), F('dmgType', '伤害类型', 'enum', { opts: OPT.dmgType }), F('lifestealHalf', '吸血一半', 'bool')]),
      SUB('recurring', '可持续续放', [F('name', '续放名', 'text')]),
      F('teleport', '瞬移', 'bool'), F('dash', '冲刺', 'bool'), F('push', '推开（格）', 'num'), F('pull', '拉近（格）', 'num'),
      F('tether', '链接（连线）', 'bool'), F('tetherColor', '链接颜色', 'color'),
      F('tetherMode', '链接模式', 'enum', { opts: [['sense', '感知'], ['drain', '汲取'], ['heal', '输送']] }),
      F('tetherOn', '链接时机', 'enum', { opts: [['turnStart', '回合开始'], ['enter', '进入时'], ['cast', '施法时']] }),
      F('tetherRange', '链接射程（尺）', 'num'),
      F('tetherStyle', '链接样式', 'enum', { opts: [['beam', '光束'], ['chain', '锁链'], ['thread', '丝线'], ['tendril', '触须']] }),
      F('tetherNeedsLos', '需要视线', 'bool'), F('tetherBetween', '双向链接', 'bool'),
      SUB('groundFx', '地面效果', [
        F('type', '类型', 'text'), F('name', '名称', 'text'), F('tags', '标签', 'tags', { opts: OPT.skillTag }),
        F('radius', '半径（格）', 'num'), F('duration', '持续（回合）', 'num'), F('dice', '伤害骰', 'text'),
        F('dmgLabel', '伤害类型', 'enum', { opts: OPT.dmgType }), F('moving', '可移动', 'bool'), F('prone', '令人倒地', 'bool'),
        SUB('save', '进入豁免', [F('stat', '属性', 'enum', { opts: OPT.saveStat }), F('dc', 'DC', 'num'), F('type', '伤害类型', 'enum', { opts: OPT.dmgType }), F('nauseate', '反胃', 'bool')]),
        SUB('applyEffect', '附带效果', [F('id', '效果 id', 'text'), F('name', '名称', 'text'), F('tags', '效果标签', 'tags', { opts: OPT.effectTag }), F('duration', '持续', 'num')]),
        F('follow', '跟随施法者', 'bool', { note: '由「绑定自身」投影；`battle.js:4801` 每回合把圈挪到施法者脚下（Phase 0 审计核实：真读）' }),
      ]),
      F('chromatic', '多元素分支（JSON）', 'json', { note: '官方用例：每个分支 {key,name,dmgLabel,groundFx…} —— 写在战斗表里由引擎读' }),
      SUB('orbit', '环绕自身的物件', [F('icon', '图标', 'emoji', { engine: E_ON }), F('count', '数量', 'num', { engine: E_ON }), F('radius', '轨道半径（格）', 'num', { engine: E_ON })], { engine: E_ON })
    ] },
    { id: 'upcast', label: '升环', fields: [
      F('upcast.perDice', '每环 +1 骰', 'bool'), F('upcast.perTarget', '每环 +1 目标', 'bool'),
      F('upcast.perTempHp', '每环 +N 临时生命', 'num'), F('upcast.perSummon', '每环 +N 召唤', 'num'),
      F('upcast.perCorpse', '每环 +1 尸体（引擎未实现）', 'num', { engine: E_OFF }),
      F('upcast.perDr', '每环 +N 减伤', 'num', { engine: E_ON }),
      F('upcast.perDuration', '升到某环改时长', 'json', { engine: E_ON }),
      F('upcast.noConcentrationAt', '到某环不需专注', 'num', { engine: E_ON }),
      F('upcast.alternateTypes', '伤害类型交替', 'tags', { engine: E_ON, opts: OPT.dmgType })
    ] },
    { id: 'cost', label: '资源（职业特性类）', hint: '法术一般用不到；职业特性型技能会读这些', fields: [
      F('level', '法术环级（战斗表）', 'num', { note: '引擎扣法术位/卷轴定价用的那个环级——默认由「职业归属」的环级**自动同步**（取最低）；只有没有职业归属的记录才需要手填' }),
      F('kiCost', '气', 'num'), F('cdCost', '引导神力', 'num'), F('rageCost', '狂暴', 'num'), F('inspCost', '激励', 'num'),
      F('wsCost', '荒野形态', 'num'), F('slCost', '卓越骰', 'num'), F('tlCost', '战术', 'num'), F('nvCost', '宿敌', 'num'), F('diCost', '神圣干预', 'num'),
      F('discipline', '宗派', 'text'), F('runeKey', '符文', 'text'),
      F('turnUndead', '驱散不死', 'bool'), F('harnessDivine', '引导神力', 'bool'), F('divineIntervention', '神圣干预', 'bool'), F('actionSurge', '动作如潮', 'bool')
    ] },
    { id: 'ext', label: '高级：透传字段', hint: '上游有、引擎不读的数据 / 你的备注 / 未来字段 —— 原样保留、导入导出不丢', fields: [
      F('ext', '透传（JSON）', 'json', { engine: E_NA })
    ] }
  ];

  /* ---------------- 模型：怪物 ---------------- */
  const MONSTER = [
    { id: 'base', label: '基础', fields: [
      F('name', '名称', 'text', { req: 1 }),
      /* 2026-10-18（2014 爬虫入库）：身份/版本/可战斗——展示层，引擎不直接读；
         en 是跨译名的身份主键（深水城「凝视者眼魔」误配 CR13 眼魔就是没有它）。 */
      F('en', '英文名（身份主键）', 'text', { engine: E_NA }),
      F('edition', '版本', 'enum', { opts: [['2014', '2014'], ['2024', '2024']], engine: E_NA }),
      F('playable', '可战斗', 'bool', { engine: E_NA, note: 'false = 只有索引/叙事，不进战斗候选' }),
      F('cr', '挑战等级 CR', 'text', { req: 1, note: "字符串：'1/4' 或 '5'" }),
      F('tags', '类型标签', 'tags', { opts: OPT.monTags, req: 1 }),
      F('size', '体型', 'enum', { opts: OPT.size }), F('speed', '速度（尺）', 'num'),
      /* 2026-10-10 片 1（能力层计划）：**移动方式**四项进模型 —— 图鉴里本来就有
         （实测 fly 127 / climb 41 / swim 68 / burrow 1 条），荒野形态的 5e 限制要读它们，
         而模型里没有 ⇒ 表达力闭合测试当场红「缺口 .fly,.climb,.swim,.burrow」。
         ⚠ **与战斗态「飞行中」是两件事**：后者是效果 tag `fly`（`core.hasTag(u,'fly')`：移动×2、
            免疫冰面滑倒/困难地形/荆棘），存的是布尔；这里存的是**速度（尺）**，运行时唯一读口 = `OD.hasMode()`。 */
      F('fly', '飞行速度（尺）', 'num'), F('swim', '游泳速度（尺）', 'num'),
      F('climb', '攀爬速度（尺）', 'num'), F('burrow', '掘穴速度（尺）', 'num'),
      F('avatar', '头像', 'emoji'), F('desc', '描述', 'textarea')
    ] },
    { id: 'def', label: '防御', fields: [
      F('hp', '生命值', 'num'), F('maxHp', '生命上限', 'num', { note: '留空 = 与生命值同步' }), F('ac', '护甲 AC', 'num'),
      F('resistances', '抗性（减半）', 'tags', { opts: OPT.dmgType }),
  /* 2026-10-02 用户第 23 项：怪物数据新增**伤害免疫/易伤**两个字段（生成器从图鉴 txt 抽取）——
     表达力闭合是硬约束（MODEL 是字段唯一权威），所以模型也要跟上，否则官方库与模型对不上、
     db-panel 的"100% 可表达"当场红。 */
  F('immunities', '免疫（伤害归零）', 'tags', { opts: OPT.dmgType }),
  F('vulnerabilities', '易伤（伤害翻倍）', 'tags', { opts: OPT.dmgType }),
      F('immuneTypes', '伤害免疫', 'tags', { opts: OPT.dmgType, note: '引擎已支持（职业特性「百病不侵」就用它）' }),
      F('immuneTags', '状态免疫', 'tags', { opts: OPT.effectTag }),
      F('undead', '不死生物', 'bool'), F('proneImmune', '免疫倒地', 'bool'), F('ranged', '远程型', 'bool'),
      /* 2026-10-10 片 4：投掷判据的两个字段（唯一读口 = data.js 的 OD.canThrow）。 */
      F('throwable', '可投掷（生成器盖章）', 'bool', { note: '类人形态 / 有投掷或远程动作的怪 = true（狼、野猪这类纯野兽不盖）' }),
      F('canThrow', '可投掷（作者覆盖）', 'bool', { note: '显式 true/false 覆盖上面那条判据（false 优先级最高）' })
    ] },
    { id: 'attr', label: '属性与攻击', fields: [
      SUB('attributes', '六属性', [F('str', '力量', 'num'), F('dex', '敏捷', 'num'), F('con', '体质', 'num'), F('int', '智力', 'num'), F('wis', '感知', 'num'), F('cha', '魅力', 'num')]),
      F('dex', '敏捷（战斗表）', 'num', { note: '留空 = 取六属性里的敏捷' }),
      F('attackBonus', '攻击加值', 'num'), F('damageDice', '基础伤害骰', 'text'), F('damageBonus', '伤害加值', 'num'),
      F('multiAttack', '多重攻击次数', 'num')
    ] },
    { id: 'actions', label: '动作', hint: '四种：近战 / 远程 / 豁免 / 施法（与官方 680 条同构）', fields: [
      ROWS('actions', '动作行', [
        /* 2026-10-10 片 3：动作改成**引用式**（ref = 动作库模板 id）。name/kind 从模板来，
           实参只写与模板 def 不同的那些 ⇒ 改一条模板就能批量影响所有引用它的怪。 */
        F('ref', '引用动作', 'text', { note: '动作库模板 id（act-*）；留空 = 内联动作（旧数据照旧可读）' }),
        F('name', '名称', 'text'), F('kind', '类型', 'enum', { opts: OPT.actionKind }),
        F('hit', '命中加值', 'num'), F('dice', '伤害骰', 'text'), F('bonus', '伤害加值', 'num'), F('dmgType', '伤害类型', 'enum', { opts: OPT.dmgType }),
        F('reach', '触及（尺）', 'num'), F('range', '射程（尺）', 'num'),
        F('save', '豁免属性', 'enum', { opts: OPT.saveStat }), F('dc', '豁免 DC', 'num'), F('half', '成功减半', 'bool'),
        F('area', '范围型', 'bool'), F('radius', '半径（格）', 'num'),
        F('shape', '形状', 'enum', { opts: [['', '单体'], ['cone', '锥形']] }),
        SUB('cone', '锥形尺寸', [F('length', '长（格）', 'num'), F('width', '远端宽（格）', 'num')]),
        F('recharge', '充能（d6≥）', 'num'), F('uses', '每场次数', 'num'), F('skill', '引用技能 id（施法）', 'text'),
        F('flatDamage', '固定伤害（无骰）', 'num', { note: '蝙蝠/凝视者啃咬这类“1 点伤害”，引擎按固定值结算' }),
        F('cost', '传奇动作消耗', 'num'), F('note', '原文（面板 / LLM 看）', 'textarea')
      ]),
      F('extraSkills', '额外技能 id', 'tags', { note: '施法怪的技能池（OD.SKILLS id）' })
    ] },
    /* 2026-10-10 片 3：**能力段**（特质 / 传奇池 / 施法方案）——引用能力库 ab-*。
       本片只落数据与展示，引擎消费在片 4（免疫闸门 / 豁免优势 / 传奇池）。 */
    { id: 'ability', label: '能力（特质 · 传奇 · 施法）', hint: '引用能力库；改模板 = 批量改所有引用它的怪', fields: [
      ROWS('abilities', '能力行', [
        F('ref', '引用能力', 'text', { note: '能力库模板 id（ab-*）' }),
        F('uses', '次数', 'num', { note: '如传奇抗性 3/日' }),
        F('count', '数量', 'num', { note: '多重攻击段数 / 传奇动作个数' })
      ]),
      F('legendaryActions', '传奇动作池（每轮）', 'num', { note: '官方：每轮 N 个，只能在该生物回合结束时用' }),
      F('legendaryResistance', '传奇抗性（每日次数）', 'num', { note: '豁免失败时改为成功' }),
      ROWS('legendaryActionList', '传奇动作清单', [
        F('name', '名称', 'text'), F('cost', '消耗', 'num'), F('desc', '描述', 'textarea')
      ]),
      F('spellPlan', '施法方案（原文档位）', 'textarea', { engine: E_NA, note: '供 AI/LLM 参考；不进技能条（战斗技能走 extraSkills）' })
    ] },
    /* 2026-10-10 片 3：**展示信息**（图鉴有、引擎不读）——与 ext 同口径标 n/a，
       免得它们混进审计的"标 on 却零消费点"桶（那桶只该装真缺口）。 */
    { id: 'display', label: '展示信息（引擎不读）', hint: '感官 / 语言 / 怪自己的豁免与技能加值：面板与 LLM 用', fields: [
      F('senses', '感官', 'text', { engine: E_NA }), F('languages', '语言', 'text', { engine: E_NA }),
      /* 2026-10-10 片 6：来源（图鉴分类 MM / XMM / txt…）= 正文分块键。展示 + 排障用，引擎不读。 */
      F('source', '来源（分块键）', 'text', { engine: E_NA }),
      /* 叶子也要逐个标 n/a：ROWS 只给"行"定标记，审计是**按叶子**判的（漏标 ⇒ 混进"标 on 却零消费点"桶）。 */
      ROWS('saves', '豁免加值', [F('name', '属性', 'text', { engine: E_NA }), F('bonus', '加值', 'num', { engine: E_NA })]),
      ROWS('skillBonuses', '技能加值', [F('name', '技能', 'text', { engine: E_NA }), F('bonus', '加值', 'num', { engine: E_NA })]),
      /* 2026-10-18：5eTools 的 trait 全文（面板/LLM 读；未映射到 ab-* 的机制不生效，如实展示）。 */
      ROWS('traits', '特性清单（展示）', [F('name', '名称', 'text', { engine: E_NA }), F('text', '正文', 'textarea', { engine: E_NA })])
    ] },
    /* 2026-10-06 Phase 4（n/a 归类）：三库的 `ext` 与法术侧同一口径——**透传**字段（上游有、引擎不读 /
       作者备注 / 未来字段），是「不参与判定」而不是「写了不生效」。 */
    { id: 'ext', label: '高级：透传字段', hint: '上游有、引擎不读的数据 / 你的备注 / 未来字段 —— 原样保留、导入导出不丢',
      fields: [F('ext', '透传（JSON）', 'json', { engine: E_NA })] }
  ];

  /* ---------------- 模型：物品 ---------------- */
  const ITEM = [
    { id: 'base', label: '通用', fields: [
      F('name', '名称', 'text', { req: 1 }),
      F('cost', '价格', 'text', { req: 1, note: "严格格式：'25 gp' / '1 sp' / '—'" }),
      F('weight', '重量', 'text', { note: "'2 lb.'" }),
      F('category', '类别', 'enum', { opts: OPT.itemCat, req: 1 }),
      F('desc', '描述', 'textarea')
    ] },
    { id: 'weapon', label: '武器', fields: [
      F('kind', '武器类别', 'enum', { opts: OPT.weaponKind }), F('dice', '伤害骰', 'text'), F('dmgType', '伤害类型', 'enum', { opts: OPT.dmgType }),
      F('props', '属性', 'tags', { opts: OPT.props })
    ] },
    { id: 'armor', label: '护甲与盾', fields: [
      F('armorKind', '护甲类型', 'enum', { opts: OPT.armorKind }), F('acBase', '基础 AC', 'num'),
      F('dexCap', '敏捷上限', 'num', { note: '留空 = 无上限；0 = 重甲不吃敏捷' }),
      F('strReq', '力量要求', 'num'), F('stealthDis', '潜行劣势', 'bool', { engine: E_OFF, note: '数据有、引擎未读：潜行检定未实装' }), F('shieldBonus', '盾牌 AC 加值', 'num', { engine: E_OFF, note: '数据有、引擎未读：OD.calcAc 对盾牌固定 +2，MOD 盾的自定义加值不生效' })
    ] },
    { id: 'slot', label: '饰品槽位', fields: [F('acBonus', 'AC 加值', 'num')] },
    { id: 'consum', label: '消耗 / 投掷 / 补给', fields: [
      F('rarity', '珍稀度', 'enum', { opts: OPT.rarity }), F('supply', '补给值', 'num'),
      SUB('use', '使用效果', [F('type', '类型', 'enum', { opts: OPT.useType }), F('dice', '骰', 'text')]),
      SUB('throwable', '可投掷', [F('dice', '伤害骰', 'text'), F('dmgType', '伤害类型', 'enum', { opts: OPT.dmgType }), F('tags', '标签', 'tags', { opts: OPT.skillTag })]),
      F('narrative', '叙事道具', 'bool')
    ] },
    { id: 'scroll', label: '卷轴', fields: [
      F('scroll.skill', '绑定法术（技能 id）', 'text', { note: '可绑 OD.SKILLS 或某个 MOD 法术的 id' }),
      F('spell', '叙事法术 id', 'text')
    ] },
    { id: 'fx', label: '魔法效果', hint: 'MOD 不能手改 OD.MAGIC_FX（那是生成物保护区）⇒ 合并时注入，消费点零改动', fields: [
      SUB('fx.wfx', '命中额外伤害', [F('dice', '骰', 'text'), F('type', '伤害类型', 'enum', { opts: OPT.dmgType })]),
      SUB('fx.attr', '属性覆盖', [F('str', '力量', 'num'), F('dex', '敏捷', 'num'), F('con', '体质', 'num')]),
      F('fx.spellAtk', '法术攻击加值', 'num'), F('fx.spellDc', '法术豁免 DC 加值', 'num')
    ] },
    { id: 'meta', label: '说明书字段', hint: '引擎不读，只用于面板展示（上游 CSV 补充表）', fields: [
      F('attune', '同调要求', 'text', { engine: E_NA, note: '同调是**说明书字段**（上游 CSV 补充表）——本组整体「引擎不读，只用于面板展示」，不是没实现' })
    ] },
    /* 2026-10-06 Phase 4（n/a 归类）：三库的 `ext` 与法术侧同一口径——**透传**字段（上游有、引擎不读 /
       作者备注 / 未来字段），是「不参与判定」而不是「写了不生效」。 */
    { id: 'ext', label: '高级：透传字段', hint: '上游有、引擎不读的数据 / 你的备注 / 未来字段 —— 原样保留、导入导出不丢',
      fields: [F('ext', '透传（JSON）', 'json', { engine: E_NA })] }
  ];

  /* ---------------- 模型：动作库 / 能力库（2026-10-10 片 5） ----------------
     这两类与三库不同：**它们是"模板 + 实参"里的模板**（怪物身上的动作/能力只是 `{ref, …实参}`）。
     所以模型的重点是"模板自己的字段"，而 `def`（缺省实参）与 `effects`（能力投影）用 **JSON 字段**整块编辑
     —— 它们的键随类型变化（近战有 hit/reach、豁免有 save/dc/cone、能力有 saveAdvantage/legendaryResistance…），
     穷举成子字段既写不完也会有两本账。 */
  const ACTION = [
    { id: 'base', label: '通用', fields: [
      F('name', '名称', 'text', { req: 1 }),
      F('en', '英文名', 'text', { engine: E_NA }),
      F('kinds', '适用方式（可多选）', 'multi', { opts: OPT.actionKind, req: 1, note: '一只怪可能近战/远程都能用同名动作；引用它的实例按 kind 匹配模板' }),
      F('source', '来源', 'text', { engine: E_NA })
    ] },
    { id: 'def', label: '缺省实参（模板值）', hint: '实例没写的实参都跟这里 ⇒ **改这里 = 批量改所有引用它的怪**（面板可"恢复模板值"）', fields: [
      F('params', '实参名', 'tags', { note: '该模板要哪些实参：hit / dice / bonus / dmgType / reach / save / dc / cone …' }),
      F('def', '缺省实参（JSON）', 'json', { note: '{"hit":3,"dice":"1d6","bonus":1,"dmgType":"穿刺","reach":5}' }),
      F('mech', '机制挂接（JSON）', 'json', { note: '{"kind":"melee"} / {"kind":"save","area":true}——引擎按它决定动作形状' })
    ] },
    { id: 'note', label: '备注', fields: [
      F('note', '说明（面板/LLM 看）', 'textarea', { engine: E_NA })
    ] },
    { id: 'ext', label: '高级：透传字段', hint: '上游有、引擎不读的数据 / 你的备注 / 未来字段 —— 原样保留、导入导出不丢',
      fields: [F('ext', '透传（JSON）', 'json', { engine: E_NA })] }
  ];
  const ABILITY = [
    { id: 'base', label: '通用', fields: [
      F('name', '名称', 'text', { req: 1 }),
      F('en', '英文名', 'text', { engine: E_NA }),
      F('kind', '类型', 'enum', { req: 1, opts: [['trait', '特质'], ['legendary', '传奇动作'], ['reaction', '反应'], ['bonus', '附赠动作'], ['spell', '施法'], ['multiattack', '多重攻击']] }),
      F('source', '来源', 'text', { engine: E_NA })
    ] },
    { id: 'fx', label: '投影 / 参数', hint: 'effects 里写的是**引擎能消费**的那几个字段；写别的 = 写了不生效（生成期就会告警）', fields: [
      F('params', '实参名', 'tags', { note: '如 uses（传奇抗性 3/日）/ count（多重攻击段数）' }),
      F('def', '缺省实参（JSON）', 'json'),
      F('effects', '投影字段（JSON）', 'json', { note: '{"saveAdvantage":["spell"]} / {"legendaryResistance":3} / {"legendaryActions":3} / {"multiAttack":2} / {"immuneTags":["charmed"]}' }),
      F('desc', '描述（面板/LLM 看）', 'textarea', { engine: E_NA })
    ] },
    { id: 'ext', label: '高级：透传字段', hint: '上游有、引擎不读的数据 / 你的备注 / 未来字段 —— 原样保留、导入导出不丢',
      fields: [F('ext', '透传（JSON）', 'json', { engine: E_NA })] }
  ];

  const MODEL = { spell: SPELL, monster: MONSTER, item: ITEM, action: ACTION, ability: ABILITY };
  const KIND_CN = { spell: '法术', monster: '怪物', item: '物品', action: '动作', ability: '能力' };
  const PREFIX = { spell: 'mod-spell-', monster: 'mod-mon-', item: 'mod-item-', action: 'mod-act-', ability: 'mod-ab-' };
  const PACK_PREFIX = 'mod-pack-';
  const KIND_ICON = { spell: '✨', monster: '👹', item: '🎁', action: '⚔', ability: '⚡' };
  /** **库的全集**——凡是"按库遍历"的地方都该用它（写死三库的列表曾是新增一类时最容易漏的地方）。 */
  const KINDS = ['spell', 'monster', 'item', 'action', 'ability'];

  /* ---------------- 模型工具 ---------------- */
  const model = kind => MODEL[kind] || [];
  /** 拍平成 { 路径: 字段声明 }（rows → k[].x，sub → k.x；'summon.id' 这类带点键原样保留）
      路径命名是**表达力闭合测试**与「复制官方条目」共用的口径：模型能表达的 = 这里列出的。 */
  function paths(kind) {
    const out = {};
    const walk = (fields, prefix) => {
      fields.forEach(fd => {
        const dotted = fd.k.indexOf('.') >= 0;
        const p = dotted ? fd.k : (prefix + fd.k);
        out[p] = fd;
        if (fd.type === 'sub') walk(fd.fields, p + '.');
        else if (fd.type === 'rows') walk(fd.fields, p + '[]' + '.');
      });
    };
    model(kind).forEach(g => walk(g.fields, ''));
    return out;
  }
  /** 表单该不该显示这个字段（条件暴露；没有 when 就永远显示） */
  const fieldVisible = (fd, rec) => (typeof fd.when === 'function' ? !!fd.when(rec || {}) : true);
  /** 把一份记录喂给**选项钩子**：dyn='school' ⇒ 学派候选跟着职业走 */
  function optsOf(fd, rec) { return fd.dyn === 'school' ? schoolOpts(rec) : (fd.opts || []); }

  /* ---------------- 库侧索引 ---------------- */
  /** 某个法术落在哪些职业/环级（车卡表现算；面板与复制共用同一口径） */
  function placements(id) {
    const out = [];
    Object.keys(OD.SPELLS || {}).forEach(cls => {
      const t = OD.SPELLS[cls];
      if (!t || typeof t !== 'object') return;
      Object.keys(t).forEach(lv => {
        if (!Array.isArray(t[lv])) return;
        if (t[lv].some(x => x && x.id === id)) out.push({ cls: cls, level: lv === 'cantrips' ? 0 : +String(lv).replace('level', '') });
      });
    });
    return out;
  }
  /** 官方条目列表。
      ⚠ 法术走**合并视图**：车卡条目（name/desc/ritual）+ OD.SKILLS 的战斗字段（2026-09-30 修）。
      只看车卡条目会**漏掉整层战斗字段**（实测：只比车卡条目时 392 个法术「0 缺口」，那是假绿）。
      classes 是**派生**出来的（车卡表里的位置），补进来后复制才能带走职业/环级归属。 */
  function officialList(kind) {
    if (kind === 'monster') return OD.MONSTERS || [];
    if (kind === 'item') return OD.ITEMS || [];
    /* 2026-10-10 片 5（能力层）：动作库/能力库也是"官方 + MOD"两来源——官方那份是**生成物**
       （js/actions.js / js/abilities.js：片 2 的种子 + 片 3 从图鉴生长出来的 289 / 194 条）。 */
    if (kind === 'action') return OD.ACTIONS || [];
    if (kind === 'ability') return OD.ABILITIES || [];
    const out = [], seen = {};
    Object.keys(OD.SPELLS || {}).forEach(cls => {
      const t = OD.SPELLS[cls];
      if (!t || typeof t !== 'object') return;
      Object.keys(t).forEach(lv => {
        if (!Array.isArray(t[lv])) return;
        t[lv].forEach(x => {
          if (!x || !x.id || seen[x.id]) return;
          seen[x.id] = 1;
          const sk = (OD.SKILLS || {})[x.id];
          const merged = Object.assign({}, sk || {}, x);   // 车卡侧（name/desc/ritual）优先
          merged.classes = placements(x.id);
          out.push(merged);
        });
      });
    });
    return out;
  }
  const isModRec = e => !!(e && e.mod);
  function libIds(kind) { const s = new Set(); officialList(kind).forEach(e => { if (!isModRec(e)) s.add(e.id); }); return s; }
  function libNames(kind) { const s = new Set(); officialList(kind).forEach(e => { if (!isModRec(e) && e.name) s.add(e.name); }); return s; }
  function mods(kind) { return (OD.store && OD.store.getMods) ? (OD.store.getMods(kind) || []) : []; }
  function findMod(kind, id) { return mods(kind).find(x => x && x.id === id) || null; }
  /** 下一个可用 MOD id（最小未占用整数；**不用 Date.now** —— 同毫秒会撞号，本项目踩过） */
  function nextId(kind) {
    const used = new Set();
    libIds(kind).forEach(id => used.add(id));
    mods(kind).forEach(e => used.add(e.id));
    const p = PREFIX[kind] || 'mod-x-';
    for (let i = 1; i < 100000; i++) if (!used.has(p + i)) return p + i;
    return p + 'x' + Math.floor(Math.random() * 1e9);
  }

  /* ============================================================
     MOD 集合层（2026-10-01 用户第 4/5 条）
     ------------------------------------------------------------
     **一个 MOD = 一个集合**（例：瓦克拉娜德的死灵法术模组 = 1 个 MOD，里面有 N 条法术）。
     - 集合元数据存 od.modpacks（{id, kind, name, desc, …}），条目靠 rec.pack 指回集合；
     - 老档（条目没有 pack）由 ensurePacks() **一次性归类**到一个「旧版 MOD」集合，绝不丢数据；
     - 集合与官方是**两类来源**：面板左边那栏导航就是它（🔒 DND官方数据 / 🧩 各个 MOD / ＋新建 MOD）。
     ============================================================ */
  function allPacks() { return (OD.store && OD.store.getPacks) ? (OD.store.getPacks() || []) : []; }
  function packs(kind) { return allPacks().filter(p => p && (!kind || p.kind === kind)); }
  function findPack(id) { return allPacks().find(p => p && p.id === id) || null; }
  function nextPackId() {
    const used = new Set(allPacks().map(p => p && p.id));
    for (let i = 1; i < 100000; i++) if (!used.has(PACK_PREFIX + i)) return PACK_PREFIX + i;
    return PACK_PREFIX + 'x' + Math.floor(Math.random() * 1e9);
  }
  /** 新建一个**空集合**（用户：「新建 MOD 应该是建造一个集合（默认是空）」） */
  function newPack(kind, name, desc) {
    const pack = { id: nextPackId(), kind: kind, name: String(name || (KIND_CN[kind] || '') + ' MOD'), desc: desc || '', createdAt: new Date().toISOString() };
    if (OD.store && OD.store.savePack) OD.store.savePack(pack);
    return pack;
  }
  function renamePack(id, name, desc) {
    const p = findPack(id);
    if (!p) return null;
    p.name = String(name == null ? p.name : name);
    if (desc != null) p.desc = String(desc);
    p.updatedAt = new Date().toISOString();
    if (OD.store && OD.store.savePack) OD.store.savePack(p);
    return p;
  }
  /** 集合里的条目（按存盘顺序） */
  function recordsOfPack(kind, packId) { return mods(kind).filter(r => r && (r.pack || '') === packId); }
  function countOfPack(kind, packId) { return recordsOfPack(kind, packId).length; }
  /** 一个集合里**各库**的条目数（跨库列表 / 移动 / 删除共用；唯一真源）。
      ⚠ 2026-10-02（用户从 A 接续）：集合**可以跨库**——建集合时记的 `kind` 只是"在哪个栏位建的"，
      不是"只能装哪一类"。所以别再用 `packs(kind)` /`recordsOfPack(kind,…)` 去判"这个集合有什么"。 */
  function packCounts(packId) {
    const out = {};
    KINDS.forEach(k => { out[k] = countOfPack(k, packId); });
    return out;
  }
  /** 删集合：连同它里面的条目一起摘干净——**三个库都要摘**（集合可能跨库；
      按建集合时的 kind 只摘一类 = 留下"集合没了、条目还在"的孤儿，下次刷新全冒出来）。
      面板会先二次确认，并列出会被删的条目数。`kind` 形参保留只为旧调用点兼容，已不使用。 */
  function deletePack(kind, packId) {
    let n = 0;
    /* ⚠ 两处都要摘：**运行时库**（removeOne）与**存盘**（store.deleteMod）——
       只摘运行时的话，刷新页面 mergeAll 又会把这批条目合并回来（2026-10-01 测试抓到）。 */
    KINDS.forEach(k => {
      recordsOfPack(k, packId).forEach(r => {
        try { removeOne(k, r.id); } catch (e) { /* 摘不到也不算失败 */ }
        try { if (OD.store && OD.store.deleteMod) OD.store.deleteMod(k, r.id); } catch (e) { /* 同上 */ }
        n++;
      });
    });
    if (OD.store && OD.store.deletePack) OD.store.deletePack(packId);
    return n;
  }
  /** 老档归类：没有 pack 的条目一律归进一个自动建的集合（**只跑一次**；已有集合就不动） */
  function ensurePacks() {
    const out = [];
    KINDS.forEach(kind => {
      const orphans = mods(kind).filter(r => r && !r.pack);
      if (!orphans.length) return;
      const pack = newPack(kind, '旧版 / 未归类' + (KIND_CN[kind] || ''), '升级前存的 MOD（自动归入这个集合，可改名/移动）');
      orphans.forEach(r => {
        r.pack = pack.id;
        if (OD.store && OD.store.saveMod) OD.store.saveMod(kind, r);
      });
      out.push(pack);
    });
    return out;
  }

  /* ---------------- 路径读写（复制 / 表单共用） ---------------- */
  function getPath(obj, path) {
    const parts = String(path).split('.');
    let cur = obj;
    for (let i = 0; i < parts.length; i++) {
      if (cur == null) return undefined;
      const row = parts[i].endsWith('[]');
      const key = row ? parts[i].slice(0, -2) : parts[i];
      cur = cur[key];
      if (row) return i === parts.length - 1 ? cur : undefined;
    }
    return cur;
  }
  function setPath(obj, path, val) {
    const parts = String(path).split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      const row = parts[i].endsWith('[]');
      const key = row ? parts[i].slice(0, -2) : parts[i];
      if (row) { if (!Array.isArray(cur[key])) return; cur = cur[key]; continue; }
      if (cur[key] == null || typeof cur[key] !== 'object') cur[key] = {};
      cur = cur[key];
    }
    const last = parts[parts.length - 1];
    if (last.endsWith('[]')) { cur[last.slice(0, -2)] = val; return; }
    cur[last] = val;
  }

  /** 按模型逐字段复制（「⧉ 复制官方条目」与**表达力闭合测试**共用这条路径）。
      返回的对象 = 模型能表达的全部字段；测试断言它对任一官方条目都与原条目逐字段深等。 */
  function copyThroughModel(kind, src) {
    const P = paths(kind), out = {};
    Object.keys(P).forEach(p => {
      const fd = P[p];
      if (fd.type === 'rows') {
        /* ⚠ 行数组本身的路径是 actions（子字段才是 actions[].name）——
           2026-09-30 探针实测：只匹配带 [] 的路径会漏掉整个 actions 数组。 */
        const rp = p.endsWith('[]') ? p : p + '[]';
        const v = getPath(src, rp);
        if (v !== undefined) setPath(out, rp, JSON.parse(JSON.stringify(v)));
        return;
      }
      const v = getPath(src, p);
      /* ⚠ 显式 null 要保留（官方护甲就有 dexCap:null / strReq:null）——只跳过 undefined */
      if (v === undefined) return;
      setPath(out, p, v !== null && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);
    });
    return out;
  }

  /* ---------------- 空白表单 ---------------- */
  function formDefaults(kind, packId) {
    const base = { mod: true, pack: packId || '', createdAt: new Date().toISOString() };
    if (kind === 'monster') {
      return Object.assign(base, {
        id: nextId(kind), name: '新怪物', cr: '1', tags: ['类人生物'], size: 'Medium', speed: 30,
        hp: 10, maxHp: 10, ac: 12, attackBonus: 3, damageDice: '1d6', damageBonus: 1, dex: 10,
        attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, avatar: '👹', desc: '', actions: []
      });
    }
    if (kind === 'item') {
      return Object.assign(base, { id: nextId(kind), name: '新物品', cost: '1 gp', weight: '1 lb.', category: 'gear', desc: '' });
    }
    /* 2026-10-10 片 5：动作/能力两类的空白表单——**必须有显式分支**：原来会掉到"法术"那支去，
       于是"新建动作"给出一份法术表单（id 前缀、字段全都不对）。 */
    if (kind === 'action') {
      return Object.assign(base, { id: nextId(kind), name: '新动作', en: '', kinds: ['melee'],
        params: ['hit', 'dice', 'bonus', 'dmgType', 'reach'], def: { hit: 3, dice: '1d6', bonus: 1, dmgType: '钝击', reach: 5 },
        mech: { kind: 'melee' }, source: 'MOD', note: '' });
    }
    if (kind === 'ability') {
      return Object.assign(base, { id: nextId(kind), name: '新能力', en: '', kind: 'trait',
        params: [], def: {}, effects: {}, desc: '', source: 'MOD' });
    }
    return Object.assign(base, {
      id: nextId(kind), name: '新法术', enabled: true, ritual: false, desc: '',
      classes: [{ cls: 'wizard', level: 1 }], school: '',
      mode: 'point', shape: '', origin: 'point', followCaster: false, ignoreLineOfSight: false, maxTargets: 20,
      consume: 'action', range: 60, kind: 'attack', sustained: false, concentration: false, advantage: 0,
      target: 'unit', category: 'spell', damageDiceSides: 6, damageCount: 1, damageBonus: 0, level: 1
    });
  }

  /* ---------------- 投影：DSL ⇄ 引擎字段 ---------------- */
  const DMG_TAG = { '火焰': 'fire', '寒冷': 'cold', '闪电': 'electric', '力场': 'force', '光耀': 'radiant', '黯蚀': 'necrotic', '毒素': 'poison', '心灵': 'psychic', '雷鸣': 'thunder', '强酸': 'acid', '穿刺': 'piercing', '钝击': 'bludgeoning', '挥砍': 'slashing' };
  const DICE_RE = /(\d+)\s*d\s*(\d+)\s*([+-]\s*\d+)?/i;
  /** 打开表单时的**只补不删**归一化：把官方已有的引擎字段反推成 DSL（判定方式/施法对象/持续性），
      否则表单会显示默认值、一保存就把官方原有字段抹掉（2026-10-01 修的坑）。 */
  function normalize(kind, rec) {
    if (!rec || typeof rec !== 'object') return rec;
    /* 2026-10-10 片 5：动作/能力**只补不删**（与法术同款纪律：打开表单时不许把官方字段抹掉）。 */
    if (kind === 'action' || kind === 'ability') return derive(kind, rec);
    if (kind === 'spell') {
      if (rec.shape === 'dome') rec.shape = 'ring';   // 半球罩：2D 工具里与圈等价，老数据就地归一
      /* 官方字段 ⇒ 判定方式的**反推**。两处一起治：
         ① 表单默认值（formDefaults 的 kind:'attack'）不能盖住官方数据 —— 否则复制的火球术一保存，
            derive() 会按 attack 把 save 块整个删掉（真丢数据）；
         ② 老 MOD 里 kind 与 save/autoHit 打架时，以**引擎字段**为准（它们才是真跑的）。 */
      const implied = rec.save ? 'save' : (rec.autoHit ? 'auto' : ((rec.damageDiceSides != null || rec.attackRollOnly || rec.multi || rec.hits) ? 'attack' : 'effect'));
      if (!rec.kind) rec.kind = implied;
      else if (implied === 'save' && rec.kind !== 'save') rec.kind = 'save';
      else if (implied === 'auto' && rec.kind === 'effect') rec.kind = 'auto';
      if (!rec.mode) rec.mode = (rec.target === 'self') ? 'self' : ((rec.shape === 'ring') ? 'caster' : 'point');
      /* 持续性：只看**法术自己的**持续（专注 / 附加效果的回合数），不看地形（火球术会留 3 回合灼烧地面，
         但法术本身是瞬间的，混在一起会让表单显示成"持续性法术"） */
      if (rec.sustained == null) rec.sustained = !!(rec.durationRounds || rec.concentration || (rec.applyEffects || []).some(e => e && e.duration));
      if (rec.sustained && (rec.durationRounds == null || rec.durationRounds === '')) {
        const d = (rec.applyEffects || []).map(e => e && e.duration).filter(x => x != null && x !== '')[0];
        if (d != null) rec.durationRounds = d;
      }
      /* 老 MOD 的「豁免属性」是单值 ⇒ 补进新的多选（依次豁免）里，别让它在表单上凭空消失 */
      if (rec.save && !rec.save.stats && rec.save.stat) rec.save.stats = [rec.save.stat];
      if (rec.save && rec.save.stats && !rec.save.stat) rec.save.stat = rec.save.stats[0];
      if (rec.maxTargets == null) rec.maxTargets = 20;
    }
    return rec;
  }
  function derive(kind, rec) {
    /* 2026-10-10 片 5：动作/能力是**模板层**，没有 DSL→引擎的投影要做——只要把形状收干净：
       `kinds/params` 必须是数组、`def/effects/mech` 必须是对象（表单里是 JSON 文本框，可能存成字符串）。
       这里顺手把字符串 JSON 解析掉：面板保存的是对象，但手改/导入可能是字符串。 */
    if (kind === 'action' || kind === 'ability') {
      const asObj = v => {
        if (typeof v === 'string') { try { const o = JSON.parse(v); return (o && typeof o === 'object') ? o : {}; } catch (e) { return {}; } }
        return (v && typeof v === 'object') ? v : {};
      };
      ['def', 'mech', 'effects', 'ext'].forEach(k => { if (rec[k] != null) rec[k] = asObj(rec[k]); });
      ['kinds', 'params'].forEach(k => { if (rec[k] != null && !Array.isArray(rec[k])) rec[k] = [rec[k]]; });
      if (kind === 'action') {
        if (!Array.isArray(rec.kinds) || !rec.kinds.length) rec.kinds = [(rec.mech && rec.mech.kind) || 'melee'];
        if (!Array.isArray(rec.params)) rec.params = Object.keys(rec.def || {});
        if (!rec.mech || !rec.mech.kind) rec.mech = { kind: rec.kinds[0] };
      } else {
        if (!rec.kind) rec.kind = 'trait';
        if (!Array.isArray(rec.params)) rec.params = [];
      }
      return rec;
    }
    if (kind === 'monster') {
      if (!rec.attributes || typeof rec.attributes !== 'object') rec.attributes = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
      if (rec.dex == null) rec.dex = rec.attributes.dex != null ? rec.attributes.dex : 10;
      if (rec.hp == null) rec.hp = 1;
      if (rec.maxHp == null) rec.maxHp = rec.hp;
      return rec;
    }
    if (kind === 'item') {
      /* DSL → 引擎字段的投影：acBonus 与法器加值直接落到物品对象上，
         后者由 OD.spellFx 读取；wfx/attr 走 OD.MAGIC_FX 注入（injectItemFx）。 */
      if (rec.fx && rec.fx.acBonus != null && rec.acBonus == null) rec.acBonus = rec.fx.acBonus;
      if (rec.fx && rec.fx.spellAtk != null) rec.spellAtk = rec.fx.spellAtk;
      if (rec.fx && rec.fx.spellDc != null) rec.spellDc = rec.fx.spellDc;
      return rec;
    }
    /* 法术 */
    rec.maxTargets = 20;                              // 用户第 6l 条：全库固定 20
    if (!rec.target) rec.target = 'unit';
    if (rec.origin === 'caster' && !rec.shape) rec.shape = 'ring';
    if (rec.mode === 'caster' && !rec.shape) rec.shape = 'ring';
    if (rec.mode === 'self') rec.target = 'self';
    /* 2026-10-06 真机⑮：变身/换形（荒野形态）**只能对自己** —— 作者在表单里选了别的目标也强制拉回自身
       （引擎侧还有 fail-closed；两边一起，免得"表单写着单体、实际只能自放"这种自相矛盾）。 */
    if (rec.shapeshift) { rec.target = 'self'; rec.mode = 'self'; }
    if (rec.mode === 'point') rec.target = rec.radius ? 'area' : ((rec.shape === 'line' || rec.shape === 'cone' || rec.shape === 'ring') ? 'area' : (rec.target || 'unit'));
    /* 判定方式 ⇄ 引擎字段（用户第 6p 条：不再让两处各填一份） */
    if (rec.kind === 'auto') rec.autoHit = true; else delete rec.autoHit;
    if (rec.kind !== 'save') delete rec.save;
    /* ⚠ 只在**真需要**时写：攻击型且有伤害骰 ⇒ 把 attackRollOnly 摘掉（别写 false——
       引擎判的是真假值，但多写一个 false 会让"与官方逐字段一致"的回归锁失去意义） */
    if (rec.kind === 'attack') { if (rec.damageDiceSides > 0) delete rec.attackRollOnly; else rec.attackRollOnly = true; }
    else delete rec.attackRollOnly;
    /* 豁免多选 ⇒ 引擎单值（依次豁免引擎目前只用第一个） */
    if (rec.save) {
      if (Array.isArray(rec.save.stats) && rec.save.stats.length) rec.save.stat = rec.save.stats[0];
      else if (rec.save.stat) rec.save.stats = [rec.save.stat];
    }
    /* 2026-10-06 真机⑰ **真根因修复**：`sustained` 是**推导量**，不是权威字段 ——
       `formDefaults` 派生的 `sustained: false` 会让下面那一行把作者**真写了**的 `durationRounds` 静默删掉
       （测试·形态到期 的 desc 写着"2 回合"，生成物里却一条 durationRounds 都没有 ⇒ 引擎按默认 **10 回合**跑，
       用户看到的现象就是「形态到期也不还原」）。口径与 `normalize()` 第 631 行**统一**：
       有 时长 / 专注 / 带时长的附带效果 ⇒ 就是持续性法术。 */
    if (rec.durationRounds != null && rec.durationRounds !== '') rec.sustained = true;
    if (rec.concentration) rec.sustained = true;
    if (!rec.sustained && (rec.applyEffects || []).some(e => e && e.duration != null && e.duration !== '')) rec.sustained = true;
    /* 持续性 ⇒ 撑开官方那几处真读时长的字段（没填就不动它） */
    if (rec.sustained && rec.durationRounds != null && rec.durationRounds !== '') {
      if (rec.groundFx && rec.groundFx.duration == null) rec.groundFx.duration = rec.durationRounds;
      if (rec.wall && rec.wall.duration == null) rec.wall.duration = rec.durationRounds;
    } else if (!rec.sustained) { delete rec.durationRounds; rec.concentration = false; }
    if (rec.concentration == null) rec.concentration = false;
    /* 2026-10-06 真机⑥（负能量场：**不跟随移动 + 专注没做**）：`aura` 一直标着"引擎未实现"，
       可"跟随 + 每回合结算 + 专注"这套机器**早就有了**（`groundFx.follow` 每回合把圈挪到施法者脚下，
       见 battle.js 的 tickFxDuration / tickGroundFx）⇒ **把 aura 投影成 groundFx**，不另造一套循环：
         · `follow = true`（跟随施法者）`auraTick = true`（每回合按 branchBy 分支结算）
         · 半径/时长取 aura 与已有 groundFx 的较大信息量（作者写了 groundFx 就保留它的视觉 type/tags）
         · `sustained` 撑起来 ⇒ 专注打断时既有链路会一并清掉它（这就是"专注没做"的正解）。 */
    if (rec.aura && rec.aura.radius != null) {
      rec.groundFx = Object.assign({
        type: 'aura', name: (rec.name || '光环') + '·光环',
        tags: [], radius: +rec.aura.radius || 1,
        duration: (rec.durationRounds != null && rec.durationRounds !== '') ? +rec.durationRounds : 10,
        dice: rec.aura.dice || ''
      }, rec.groundFx || {});
      rec.groundFx.follow = true;
      rec.groundFx.auraTick = true;
      rec.groundFx.aura = { branchBy: rec.aura.branchBy || '', perTurn: rec.aura.perTurn !== false, dice: rec.aura.dice || '' };
      rec.followCaster = true;
      rec.sustained = true;
    }
    /* 绑定自身 ⇒ 地形/光环跟随（引擎在每回合把圈挪到施法者脚下） */
    if (rec.groundFx && rec.followCaster) rec.groundFx.follow = true;
    if (!rec.followCaster && rec.groundFx) delete rec.groundFx.follow;
    /* 老 MOD 里可能还留着 damageParts（2026-10-01 起表单不再暴露多段伤害行）——
       有的话把第一段投影成引擎字段，保证老数据还能跑 */
    const parts = Array.isArray(rec.damageParts) ? rec.damageParts.filter(p => p && p.dice) : [];
    if (parts.length && rec.damageDiceSides == null) {
      const m = DICE_RE.exec(String(parts[0].dice));
      if (m) { rec.damageCount = +m[1]; rec.damageDiceSides = +m[2]; rec.damageBonus = m[3] ? parseInt(String(m[3]).replace(/\s/g, ''), 10) : 0; }
    }
    if (parts.length && (!rec.tags || !rec.tags.length)) {
      const t = DMG_TAG[parts[0].type];
      if (t) rec.tags = [t];
    }
    /* 环级：引擎读的是**顶层 `level`**（法术位扣哪个环 / 升环起点 / **卷轴定价与稀有度** /
       商人货架等级门槛 / NPC 法术书分档），而作者在表单里填的是「职业归属」里各职业的环级。
       2026-10-02 gr208 实测的真 bug：新建法术的 `formDefaults` 把 `level` 写死成 1，
       而这里只在"空"时才同步 ⇒ **填了法师 3 环，引擎仍按 1 环扣法术位、卷轴也按 1 环定价**。
       现在的口径：**顶层环级必须落在作者填的环级里**，落不进去就取最低的那个（多职业取最低可学环）。
       （取"不在里面才改"而不是"无条件改成最低"，是为了不动**复制官方**带过来的那份 ——
        官方有的法术在不同职业是不同环级，照抄那份才是对的。） */
    if (Array.isArray(rec.classes) && rec.classes.length) {
      const lv = rec.classes.map(c => c && c.level).filter(x => x != null);
      const cur = (rec.level == null || rec.level === '') ? null : +rec.level;
      if (lv.length && (cur === null || lv.indexOf(cur) < 0)) rec.level = Math.min.apply(null, lv);
      else if (cur === null) rec.level = 1;
    }
    if (!rec.desc) rec.desc = descPrefix(rec);
    return rec;
  }
  /** 官方同款 desc 前缀：二环 · 1 动作 · 60 尺 · 专注，3 回合。（成分已按用户要求去掉） */
  function descPrefix(rec) {
    const ring = rec.level === 0 ? '戏法' : (rec.level != null ? rec.level + '环' : '');
    const ct = (OPT.consume.find(p => p[0] === rec.consume) || [])[1] || '';
    const dur = rec.sustained ? ((rec.concentration ? '专注，' : '') + (rec.durationRounds != null && rec.durationRounds !== '' ? rec.durationRounds + ' 回合' : '持续')) : '立即';
    const parts = [ring, ct, rec.range ? rec.range + ' 尺' : '', dur].filter(Boolean);
    return parts.join(' · ') + '。';
  }

  /* ---------------- 冲突闸门（官方永不改动） ---------------- */
  /** 校验：返回 { ok, errors[], warns[] }。保存时 errors 非空必须拒；导入时可只取冲突清单。 */
  function validate(kind, rec, opts) {
    const o = opts || {};
    const errors = [], warns = [];
    const selfId = o.selfId || (rec && rec.id) || '';
    if (!rec || typeof rec !== 'object') return { ok: false, errors: ['记录不是对象'], warns: warns };
    const id = String(rec.id || '');
    const name = String(rec.name || '').trim();
    const prefix = PREFIX[kind] || 'mod-';
    if (!id) errors.push('缺少 id');
    else if (id.indexOf(prefix) !== 0 && !o.allowForeignId) errors.push('MOD id 必须以 ' + prefix + ' 开头（不许占用官方 id 空间）');
    if (!name) errors.push('缺少名称');
    if (libIds(kind).has(id)) errors.push('id 与官方条目冲突：' + id);
    const others = mods(kind).filter(x => x && x.id !== selfId);
    if (others.some(x => x.id === id)) errors.push('id 与已有 MOD 冲突：' + id);
    const offNames = libNames(kind);
    if (name && offNames.has(name)) {
      if (kind === 'spell') errors.push('名称与官方法术同名《' + name + '》——法术不允许同名，请改名');
      else warns.push('与官方条目同名《' + name + '》（允许，但详情里会标 ⚠）');
    }
    if (name && others.some(x => String(x.name || '').trim() === name)) {
      if (kind === 'spell') errors.push('名称与已有 MOD 法术同名《' + name + '》');
      else warns.push('与已有 MOD 同名《' + name + '》');
    }
    if (!rec.pack) warns.push('不属于任何 MOD 集合（会归进「未归类」）');
    else if (!findPack(rec.pack)) warns.push('MOD 集合不存在：' + rec.pack + '（会归进「未归类」）');
    return { ok: errors.length === 0, errors: errors, warns: warns };
  }
  /** 冲突清单（导入时用来标 ⚠ 模组冲突；不落库） */
  function conflictsOf(kind, rec) {
    const out = [];
    if (!rec) return out;
    if (libIds(kind).has(rec.id)) out.push('id 撞官方：' + rec.id);
    const nm = String(rec.name || '').trim();
    if (nm && libNames(kind).has(nm)) out.push('名称撞官方：' + nm);
    if (nm && mods(kind).some(x => x && x.id !== rec.id && String(x.name || '').trim() === nm)) out.push('名称撞已有 MOD：' + nm);
    return out;
  }

  /* ---------------- 合并 / 摘除 ---------------- */
  function stripStale(target, rec) {
    const keep = { mod: 1, pack: 1, createdAt: 1, updatedAt: 1 };
    Object.keys(target).forEach(k => { if (!keep[k] && rec[k] === undefined) delete target[k]; });
  }
  function injectItemFx(rec) {
    if (!OD.MAGIC_FX) return;
    const fx = rec.fx || {};
    const out = {};
    if (fx.wfx && fx.wfx.dice) out.wfx = { dice: fx.wfx.dice, type: fx.wfx.type || '' };
    if (fx.attr && Object.keys(fx.attr).length) out.attr = Object.assign({}, fx.attr);
    if (Object.keys(out).length) OD.MAGIC_FX[rec.id] = out; else delete OD.MAGIC_FX[rec.id];
  }
  /** 就地把一条 MOD 生效（**同一对象**：存盘那份就是运行时那份） */
  function applyOne(kind, rec) {
    if (!rec || !rec.id) return false;
    derive(kind, rec);
    if (kind === 'spell' && rec.enabled === false) { removeOne('spell', rec.id); return false; }
    /* 2026-10-10 片 5：动作/能力与怪物/物品同款——**就地在库对象上合并**（同一对象：存盘那份就是运行时那份）。
       ⚠ 两库由 js/actions.js / js/abilities.js 建出来；万一某个 harness 没加载它们，这里补一个空数组，
       免得 applyOne 直接抛（审计工具只 require mod-data 的历史教训）。 */
    if (kind === 'action' && !Array.isArray(OD.ACTIONS)) OD.ACTIONS = [];
    if (kind === 'ability' && !Array.isArray(OD.ABILITIES)) OD.ABILITIES = [];
    const lib = kind === 'monster' ? OD.MONSTERS : kind === 'item' ? OD.ITEMS
      : kind === 'action' ? OD.ACTIONS : kind === 'ability' ? OD.ABILITIES : null;
    if (lib) {
      const i = lib.findIndex(x => x && x.id === rec.id);
      if (i >= 0) { stripStale(lib[i], rec); Object.assign(lib[i], rec); }
      else lib.push(rec);
      if (kind === 'item') injectItemFx(rec);
      return true;
    }
    /* 法术：车卡表（每个职业/环级）+ 战斗表 */
    const want = {};
    (rec.classes || []).forEach(c => { if (c && c.cls) want[c.cls + '|level' + (c.level || 0)] = true; });
    Object.keys(OD.SPELLS).forEach(cls => {
      const t = OD.SPELLS[cls];
      if (!t || typeof t !== 'object') return;
      Object.keys(t).forEach(lv => {
        if (!Array.isArray(t[lv])) return;
        const i = t[lv].findIndex(x => x && x.id === rec.id);
        const shouldHave = !!want[cls + '|' + lv];
        if (shouldHave && i < 0) t[lv].push(rec);
        else if (!shouldHave && i >= 0) t[lv].splice(i, 1);
        else if (shouldHave && i >= 0) { stripStale(t[lv][i], rec); Object.assign(t[lv][i], rec); }
      });
    });
    if (OD.SKILLS) {
      if (rec.category) OD.SKILLS[rec.id] = rec; else delete OD.SKILLS[rec.id];
    }
    /* H4（gr208）：战斗化 MOD 法术顺手生成卷轴 ⇒ 商人货架 / 法师抄写 / DM grants 全部自动认得它 */
    syncScroll(rec);
    linaSync();   // 2026-10-06 用户：学徒莉娜（测试法师）**勾选/新建即自动习得**该 MOD 法术
    return true;
  }
  /** 学徒莉娜同步的唯一调用点（实现在 data.js 的 `OD.linaSyncModSpells`；没加载 data.js 时静默跳过——
      audit 这类只 require mod-data 的工具不该被拖进来）。 */
  function linaSync() {
    try { if (typeof OD.linaSyncModSpells === 'function') OD.linaSyncModSpells(); } catch (e) { console.warn('莉娜同步 MOD 法术失败（不影响其它）', e); }
  }
  /* ---------------- MOD 法术的**卷轴**（2026-10-02 gr208 · H4「商人卷轴 / 抄写再扩」） ----------------
     官方卷轴由 `gen-scrolls.js` 在**生成期**造好（写进 `OD.SCROLLS` 并合并进 `OD.ITEMS`）；
     MOD 法术是**运行时**才进库的、没有生成物 ⇒ 原来"买不到、法师抄不了、DM 也 grants 不出来"
     （H4 要扩的正是这个缺口）。这里按**与 gen-scrolls 逐字段同构**的规则就地合成一卷，
     法术被摘掉（删除/停用/删集合）时一并收回。

     ⚠ 四条纪律：
       ① 只给**战斗化**法术造卷轴（`category` 是 spell/cantrip ⇒ 有 `OD.SKILLS` 条目）——
          没有战斗条目的叙事法术，卷轴既不进战斗技能条、也没有 `scroll.skill` 可读（造出来是死物品）；
       ② **不标 `mod: true`**：它不是"用户在物品栏里编辑的 MOD 条目"，而是**由法术派生**的运行时产物
          （编辑/删除入口在法术那边）——面板按 `fromModSpell` 给它单独的身份：不冒充官方、也不当 MOD 条目；
       ③ 万一 id 撞上官方卷轴（MOD 法术占了官方 id）——**先留底**（`scrollBackup`），移除时还原，
          绝不静默吃掉官方数据；
       ④ 定价/稀有度**与 gen-scrolls 同一张表**（环级 × 50 gp / 戏法 25 / 7-9 环传说），
          免得同一张卷轴"官方的卖 150、MOD 的卖 50"。 */
  const SCROLL_RARITY = { 0: '普通', 1: '非普通', 2: '非普通', 3: '稀有', 4: '稀有', 5: '非常稀有',
    6: '非常稀有', 7: '传说', 8: '传说', 9: '传说' };
  const scrollBackup = {};
  /** 法术记录 → 对应的卷轴物品（**唯一真源**；不适用 ⇒ null）。 */
  function scrollItemFor(rec) {
    if (!rec || !rec.id) return null;
    if (rec.category !== 'spell' && rec.category !== 'cantrip') return null;
    const lv = Math.max(0, parseInt(rec.level, 10) || 0);
    const cost = lv === 0 ? 25 : lv * 50;
    const name = String(rec.name || rec.id);
    return {
      id: 'scroll-' + rec.id, name: '卷轴·' + name, cost: cost + ' gp', weight: '0.1 lb.',
      category: 'scroll', rarity: SCROLL_RARITY[lv] || '普通', scroll: { skill: rec.id },
      fromModSpell: rec.id, pack: rec.pack || '',
      desc: '法术卷轴：' + name + '（' + (lv === 0 ? '戏法' : lv + ' 环') +
        '）——战斗中可从背包释放（消耗 1 动作，不消耗法术位，任何人可用，使用后卷轴销毁）；' +
        '法师职业（含兼职）可花费 ' + cost + ' gp 抄写入法术书（卷轴同样销毁）。' + (rec.desc || '')
    };
  }
  /** 合成 / 刷新这一卷（幂等：同一个法术反复 applyOne 不会堆出第二张）。 */
  function syncScroll(rec) {
    const it = scrollItemFor(rec);
    if (!it || !OD.SCROLLS) return false;
    const prev = OD.SCROLLS[it.id];
    if (prev && !prev.fromModSpell && !scrollBackup[it.id]) scrollBackup[it.id] = prev;   // ③ 官方那份留底
    OD.SCROLLS[it.id] = it;
    const arr = OD.ITEMS || (OD.ITEMS = []);
    const i = arr.findIndex(x => x && x.id === it.id);
    if (i >= 0) arr[i] = it; else arr.push(it);
    return true;
  }
  /** 收回卷轴（法术被移除/停用时）——有留底就还原官方那份。 */
  function dropScroll(spellId) {
    const sid = 'scroll-' + spellId;
    if (OD.SCROLLS && OD.SCROLLS[sid]) {
      if (scrollBackup[sid]) OD.SCROLLS[sid] = scrollBackup[sid]; else delete OD.SCROLLS[sid];
    }
    const arr = OD.ITEMS || [];
    const i = arr.findIndex(x => x && x.id === sid);
    if (i >= 0) { if (scrollBackup[sid]) arr[i] = scrollBackup[sid]; else arr.splice(i, 1); }
    delete scrollBackup[sid];
    return true;
  }
  /** 摘干净（三个库 + 每个职业/环级数组 + SKILLS + MAGIC_FX） */
  function removeOne(kind, id) {
    if (!id) return false;
    if (kind === 'monster' || kind === 'item' || kind === 'action' || kind === 'ability') {
      const lib = kind === 'monster' ? OD.MONSTERS : kind === 'item' ? OD.ITEMS
        : kind === 'action' ? (OD.ACTIONS || []) : (OD.ABILITIES || []);
      const i = lib.findIndex(x => x && x.id === id);
      if (i >= 0) lib.splice(i, 1);
      if (kind === 'item' && OD.MAGIC_FX) delete OD.MAGIC_FX[id];
      return i >= 0;
    }
    let hit = false;
    Object.keys(OD.SPELLS || {}).forEach(cls => {
      const t = OD.SPELLS[cls];
      if (!t || typeof t !== 'object') return;
      Object.keys(t).forEach(lv => {
        if (!Array.isArray(t[lv])) return;
        const i = t[lv].findIndex(x => x && x.id === id);
        if (i >= 0) { t[lv].splice(i, 1); hit = true; }
      });
    });
    if (OD.SKILLS && OD.SKILLS[id]) { delete OD.SKILLS[id]; hit = true; }
    dropScroll(id);   // H4（gr208）：法术没了，它的卷轴也不该继续在货架/背包里流通
    if (kind === 'spell') linaSync();   // 2026-10-06：莉娜书里那条也摘掉（不留悬空 id）
    return hit;
  }
  /** 启动期合并：**没有任何 MOD 时是纯 no-op**（不碰任何库对象） */
  function mergeAll() {
    const stats = {};
    const all = KINDS.map(kind => mods(kind));
    if (!all.some(x => x.length)) { stats.empty = true; return stats; }
    try { ensurePacks(); } catch (e) { console.warn('MOD 集合归类失败', e); }
    KINDS.forEach((kind, i) => {
      all[i].forEach(rec => {
        try { if (applyOne(kind, rec)) stats[kind]++; } catch (e) { console.warn('MOD 合并失败', kind, rec && rec.id, e); }
      });
    });
    return stats;
  }
  /** 被哪些书引用（删除前提醒用） */
  function refInfo(kind, id) {
    const out = [];
    let books = [];
    try { books = (OD.store && OD.store.getAllBooks) ? OD.store.getAllBooks() : []; } catch (e) { books = []; }
    books.forEach(b => {
      const mons = (b.monsterPool || []).indexOf(id) >= 0;
      const items = (b.itemPool || []).indexOf(id) >= 0;
      const spells = (b.spellPool || []).indexOf(id) >= 0;
      const packsRef = (b.modPacks || []).indexOf(id) >= 0;
      const ent = (b.entries || []).some(e => e && (e.ref === id || e.id === id));
      if (mons || items || spells || packsRef || ent) out.push(b.name || b.id);
    });
    return out;
  }
  /** 被哪些书**按 MOD 集合**引用 */
  function packRefInfo(packId) {
    const out = [];
    let books = [];
    try { books = (OD.store && OD.store.getAllBooks) ? OD.store.getAllBooks() : []; } catch (e) { books = []; }
    books.forEach(b => { if ((b.modPacks || []).indexOf(packId) >= 0) out.push(b.name || b.id); });
    return out;
  }
  /** 2026-10-10 片 5：这条**动作/能力被哪些怪引用**（面板详情"被哪些怪用"）。
      扫的是怪物库的 `actions[].ref` 与 `abilities[].ref`（引用式的唯一写法；字符串写法也认）。 */
  function usedBy(kind, id) {
    const out = [];
    if ((kind !== 'action' && kind !== 'ability') || !id) return out;
    const key = kind === 'action' ? 'actions' : 'abilities';
    (OD.MONSTERS || []).forEach(m => {
      if (!m) return;
      const hit = (m[key] || []).some(x => x && (typeof x === 'string' ? x === id : x.ref === id));
      if (hit) out.push({ id: m.id, name: m.name || m.id });
    });
    return out;
  }
  /** 面板列表用：官方 + MOD 的统一条目 */
  function list(kind) {
    const rows = [];
    officialList(kind).forEach(e => { if (!isModRec(e)) rows.push({ id: e.id, name: e.name || e.id, mod: false, locked: true, pack: '', ref: e }); });
    mods(kind).forEach(r => rows.push({ id: r.id, name: r.name || r.id, mod: true, locked: false, pack: r.pack || '', enabled: r.enabled !== false, conflict: conflictsOf(kind, r), ref: r }));
    return rows;
  }
  function stats() {
    const out = {};
    KINDS.forEach(kind => {
      const l = list(kind);
      const mm = l.filter(x => x.mod);
      out[kind] = { official: l.length - mm.length, mod: mm.length, packs: packs(kind).length, enabled: mm.filter(x => x.enabled).length, conflict: mm.filter(x => x.conflict.length).length };
    });
    return out;
  }

  return {
    MODEL: MODEL, model: model, paths: paths, OPT: OPT, KIND_CN: KIND_CN, KIND_ICON: KIND_ICON, PREFIX: PREFIX, PACK_PREFIX: PACK_PREFIX,
    optPairs: optPairs, schoolOpts: schoolOpts, fieldVisible: fieldVisible, optsOf: optsOf, clsCn: clsCn,
    KINDS: KINDS, usedBy: usedBy,
    officialList: officialList, placements: placements, libIds: libIds, libNames: libNames, mods: mods, findMod: findMod, nextId: nextId, isModRec: isModRec,
    allPacks: allPacks, packs: packs, findPack: findPack, newPack: newPack, renamePack: renamePack, deletePack: deletePack, ensurePacks: ensurePacks,
    recordsOfPack: recordsOfPack, countOfPack: countOfPack, packCounts: packCounts, nextPackId: nextPackId,
    getPath: getPath, setPath: setPath, copyThroughModel: copyThroughModel, formDefaults: formDefaults,
    normalize: normalize, derive: derive, descPrefix: descPrefix, validate: validate, conflictsOf: conflictsOf,
    applyOne: applyOne, removeOne: removeOne, mergeAll: mergeAll, refInfo: refInfo, packRefInfo: packRefInfo, list: list, stats: stats
  };
})();

/* 加载期合并一次（**没有任何 MOD 时是纯 no-op**：一个库对象都不碰）——
   必须排在 monsters/items-official/spells/scrolls 与 store.js 之后（见 index.html 的脚本顺序）。 */
try {
  if (OD.store && OD.SPELLS && OD.MONSTERS && OD.ITEMS) OD.modData.mergeAll();
} catch (e) { console.warn('MOD 加载期合并失败', e); }
