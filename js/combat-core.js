/* ============================================================
   combat-core.js · 战斗结算纯逻辑（Unity Rules/CombatCore 的 JS 移植）
   零 DOM 零依赖：Combatant / DiceEngine / FixedRandom / CombatCore
   测试：js/test/combat-core.test.js（镜像 Assets/Tests/EditMode/CombatCoreTests）
   — 与 C# 版行为逐行一致（含日志文案，模式一结算后原样回传 LLM DM）
   — 先攻掷骰/敌方自动行动等"回合外胶水"由 battle.js（视图层）承担，本文件全同步方法
   ============================================================ */
var OD = (typeof window !== 'undefined' && window.OD) || {};

/** 战斗单位（字段与 Unity Combatant 一一对应，JSON 反序列化兼容；JS 原型扩展 avatar/tempHp/speed） */
class Combatant {
  constructor(data) {
    this.id = data.id;
    this.name = data.name;
    this.maxHp = data.maxHp;
    this.hp = data.hp != null ? data.hp : data.maxHp;
    this.armorClass = data.armorClass;
    this.attackBonus = data.attackBonus;
    this.damageDiceSides = data.damageDiceSides;
    this.damageCount = data.damageCount || 1;   // 2026-08-31 修：多骰伤害（2d8/4d6——普攻/无技能骰逐枚掷）
    this.damageBonus = data.damageBonus;
    this.isPlayer = !!data.isPlayer;
    this.isDown = !!data.isDown;              // 倒地（HP≤0，死亡豁免中）
    /* 2026-09-29 `gr173`：**非致命开关**用这两个字段——`person` = "这是个人（可被击晕）"，
       `npcDown` = 被非致命击晕的濒死状态（HP 保留 1、退出战斗、战后可处决/可长休恢复）。 */
    this.person = !!data.person;
    this.npcDown = !!data.npcDown;
    /* 2026-10-21：被**哪一次动作**打晕的（`_burstId`）。同一动作的后续伤害不再补刀（魔法飞弹 3 发）——
       不落档也不广播，只在 core 内存里比一次；老存档没有该字段 ⇒ 0，行为等同旧版。 */
    this.npcDownBurst = data.npcDownBurst || 0;
    this.isStable = !!data.isStable;          // 稳定（死亡豁免 3 成功，昏迷不再掷骰）
    this.isDead = !!data.isDead;              // 死亡（死亡豁免 3 失败，或倒地受击累计）
    this.deathSaveSuccess = data.deathSaveSuccess || 0;
    this.deathSaveFail = data.deathSaveFail || 0;
    this.tempHp = data.tempHp || 0;           // 临时生命（伤害先扣此再扣 HP）
    this.speed = data.speed || 30;            // 移动力（尺，视图层用）
    this.size = data.size || 'Medium';        // 体型（Small/Medium/Large → 头像大小）
    this.avatar = data.avatar || '🧙';        // 头像（数据库取值，视图层用）
    this.effects = data.effects || [];        // 状态效果（Buff/Debuff，tag 系统，见 Docs/状态效果Tag系统设计.md）
    this.weapons = data.weapons || null;      // 武器槽 { main, off, ranged }（视图层用）
    this.skills = data.skills || null;        // 技能列表（视图层/技能条用）
    this.race = data.race || '';              // 种族（半兽人凶蛮攻击等种族特性判定用）
    this.level = data.level || 1;             // 等级（升级系统前全 Lv1；生命骰总数 = 等级）
    this.hitDiceType = data.hitDiceType || 8; // 生命骰面数（职业决定：战士/游侠 d10、盗贼/牧师 d8、法师 d6）
    this.hitDiceLeft = data.hitDiceLeft != null ? data.hitDiceLeft : (data.level || 1);  // 剩余生命骰（短休花用，长休恢复一半）
    this.spellSlots = data.spellSlots ? JSON.parse(JSON.stringify(data.spellSlots)) : {};   // 当前法术位 { 环级: 剩余 }——施法消耗
    this.spellSlotMax = data.spellSlotMax ? JSON.parse(JSON.stringify(data.spellSlotMax)) : null; // 满位（长休恢复值，职业表）
    this.pact = !!data.pact;            // 契约魔法（邪术师）：全部法术位短休恢复（BG3 式）
    this.pactBoon = data.pactBoon || null;      // 魔契恩泽（2026-09-07）：chain → 获得魔宠免法术位施放
    this.classes = data.classes || null;        // 兼职职业列表（2026-09-07：契约位部分恢复按 pact 级现算；无 classes 回退整表）
    this.pactRing = data.pactRing || null;      // 契约位本环（2026-09-07：视图层按职业等级盖章——兼职不再误取 full 槽最高键；null 回退取 spellSlotMax 最高键）
    this.arcana = data.arcana || null;          // 玄奥秘法（2026-09-07 邪术师 11/13/15/17+）：{ 环: 法术id }，各环每日 1 次
    this.arcanaLeft = data.arcanaLeft || null;  // 秘法剩余 { 环: 1|0 }（长休回 1）
    this.unlimitedSpells = !!data.unlimitedSpells;  // 测试用：无视法术位限制（学徒莉娜 = 高环测试队员）
    this.summoned = !!data.summoned;          // 召唤物（战斗结束保留入队、长休消散；构造器白名单字段）
    this.ai = !!data.ai;                      // AI 队友（2026-08-28 多人缺人补位：回合自动行动）
    this.owner = data.owner || 'host';        // 多人归属（2026-08-29 各控各的：房主名/'ai'/客机名——操作权限判定）
    this.undead = !!data.undead;              // 不死生物（丧尸/骷髅等：不受常规魔法治愈；构造器白名单字段）
    this.feats = data.feats ? data.feats.slice() : [];  // 专长（属性提升/健壮/警觉，升级系统）
    this.dex = data.dex || 10;                // 敏捷（先攻/豁免结算用，JSON 兼容缺省 10）
    this.wis = data.wis || 10;                // 感知（豁免结算用，JSON 兼容缺省 10）
    this.con = data.con || 10;                // 体质（豁免结算用，JSON 兼容缺省 10）
    this.str = data.str || 10;                // 力量（力量豁免结算用；食人魔力量手套属性覆盖，2026-08-26）
    /* 魅力（2026-09-21 P2 补）：规则层早已在多处读 `attacker.cha`（异界主君杀戮汲取、玄秘魔爆、
       强效法术重掷骰数、神圣武器…），但构造器**从来没接收过它** —— 真实角色靠 `battle.js` 在
       盖章后**直接赋值** `c.cha = …` 才能用上，手搓/单测构造的单位恒为 undefined ⇒ 一律回退 10。
       这里补进构造器，两条路径就都成立了（取值仍统一走 `data.cha || 10`）。 */
    this.cha = data.cha || 10;                // 魅力（法术重掷骰数/魅力加值伤害等）
    this.spellAtkBonus = data.spellAtkBonus || 0;   // 法器法术攻击加值（+N 虔信护符/秘典/魔杖，2026-08-26）
    this.spellDcBonus = data.spellDcBonus || 0;     // 法器法术豁免 DC 加值（同上）
    this.sneakAttack = !!data.sneakAttack;    // 游荡者偷袭（2026-08-23）：本回合首次命中加偷袭骰
    this.sneakDice = data.sneakDice || 0;     // 偷袭骰数 = ⌈游荡者等级/2⌉（2026-09-21 官方对齐；0/未盖章 → 回退 1 粒）
    /* ---- 2026-09-21 法师扫荡：两条「免法术位」通道（视图层盖章）----
       法术精通（L18）spellMastery = { 1: id, 2: id }：所选法术的**最低环阶**版本免法术位
       招牌法术（L20）signatureSpells = [id, id] + signatureLeft = { id: 1|0 }：各免费一次，短/长休恢复 */
    this.spellMastery = data.spellMastery || null;
    this.signatureSpells = data.signatureSpells ? data.signatureSpells.slice() : null;
    this.signatureLeft = data.signatureLeft ? Object.assign({}, data.signatureLeft) : null;
    /* ---- 2026-09-21 游侠扫荡 ----
       熟练探险家（TCE L10）两条主动特性都是「熟练加值次 / 长休恢复」→ 走通用次数池
       （`_spendRestPool`，池字段成对 `<key>`/`<key>Max`）：nv = 自然面纱、tl = 不知疲倦。
       foeSlayer = 屠灭众敌（L20）：每回合一次，武器命中额外 +感知调整值伤害。 */
    this.nv = data.nv != null ? data.nv : 0;
    this.nvMax = data.nvMax != null ? data.nvMax : 0;
    this.tl = data.tl != null ? data.tl : 0;
    this.tlMax = data.tlMax != null ? data.tlMax : 0;
    this.foeSlayer = data.foeSlayer || 0;     // 屠灭众敌的感知调整值（0/未盖章 = 未拥有该特性）
    /* ---- 2026-09-21 游荡者扫荡：四个被动 + 一个次数池 ----
       uncannyDodge（L5 直觉闪避）：被看得见的敌人命中时用反应让该次伤害减半（每回合一次反应）
       slipperyMind（L15 圆滑心智）：获得**感知**豁免熟练项
       elusive（L18 飘忽不定）：非失能时，以你为目标的攻击检定**无法取得优势**
       reliableTalent（L11 可靠才能）：属性检定可加熟练时，d20 ≤ 9 视为 10（在 game.js 的掷骰路径生效）
       sl/slMax（L20 幸运一击）：每次短休/长休各 1 次（走通用次数池 `_spendRestPool`）
       blindsense（L14 听声辨位）：10 尺内可定位躲藏/隐形者（已盖章备用；判定通道未接） */
    this.uncannyDodge = !!data.uncannyDodge;
    this.slipperyMind = !!data.slipperyMind;
    this.elusive = !!data.elusive;
    this.reliableTalent = !!data.reliableTalent;
    this.blindsense = data.blindsense || 0;
    /* CR（挑战等级，2026-09-21 补进构造器）：此前是**构造后手动赋值**（`buildEnemies` 里 `c.cr = m.cr`），
       因为构造器是白名单 —— 任何"直构单位"（测试夹具、召唤物、NPC）都会**静默丢掉** CR。
       摧毁不死生物（牧师）就是靠它判阈值：丢了 CR 就永远不摧毁。 */
    this.cr = data.cr != null ? data.cr : null;
    this.sl = data.sl != null ? data.sl : 0;
    this.slMax = data.slMax != null ? data.slMax : 0;
    /* ---- 2026-09-21 牧师扫荡 ----
       cd/cdMax（引导神力 L2）：每两次休息间 1 次 → L6 2 次 → L18 3 次；**短休或长休**全部恢复
       di/diMax（神圣干预 L10）：每次**长休** 1 次（L20 起自动回应，见 divineInterventionAuto）
       destroyUndeadCR（摧毁不死生物 L5+）：驱散失败的**不死生物**若 CR ≤ 该阈值则被直接摧毁 */
    this.cd = data.cd != null ? data.cd : 0;
    this.cdMax = data.cdMax != null ? data.cdMax : 0;
    this.di = data.di != null ? data.di : 0;
    this.diMax = data.diMax != null ? data.diMax : 0;
    this.destroyUndeadCR = data.destroyUndeadCR != null ? data.destroyUndeadCR : null;   // null = 尚未获得该特性
    this.divineInterventionAuto = !!data.divineInterventionAuto;                          // L20：无需掷骰
    /* ---- 2026-09-21 野蛮人扫荡 ----
       rageDamage（L1+，= +2/+3(L9)/+4(L16)）：狂暴期间的近战伤害加值（视图层盖章）
       brutalCritical（L9/13/17 = 1/2/3）：近战**重击**时额外骰 N 枚武器伤害骰
       dangerSense（L2 危机感应）：对**看得见的效应**做敏捷豁免时具有优势
       relentlessRage（L11 坚韧狂暴）：狂暴中 HP 归 0 → DC 10(+5/次) 体质豁免成功则保留 1 HP
       fastMovement（L5 快速移动）：未着**重甲**时速度 +10（视图层直接加到 speed）
       feralInstinct（L7 野性直觉）：骰先攻**优势**
       indomitableMight（L18 不屈勇武）：力量检定结果低于力量值 → 直接用力量值
       primalChampion（L20 原初斗士）：力量/体质各 +4、上限 24（视图层盖章到属性上） */
    this.rageDamage = data.rageDamage != null ? data.rageDamage : 0;
    this.rage = data.rage != null ? data.rage : 0;
    this.rageMax = data.rageMax != null ? data.rageMax : 0;
    this.brutalCritical = data.brutalCritical || 0;
    this.dangerSense = !!data.dangerSense;
    this.relentlessRage = !!data.relentlessRage;
    this.rageSaveDC = data.rageSaveDC || 10;
    this.fastMovement = !!data.fastMovement;
    this.feralInstinct = !!data.feralInstinct;
    this.indomitableMight = data.indomitableMight != null ? data.indomitableMight : 0;
    this.primalChampion = !!data.primalChampion;
    /* ---- 2026-09-21 P1 战斗风格 ----
       `fstyle` = 该角色全部风格 `mech` 的合并对象（唯一出口 `OD.fightingStyleMech`，视图层盖章）：
         atkRanged / acArmored / dmgDueling / rerollLow / offhandAbility / dmgThrown /
         unarmedSides+unarmedFreeSides / blindSense / allyDisadv+needsShield / allyReduce+needsShieldOrWeapon /
         maneuverPick+superiorityDie / cantripsFrom+cantripCount
       `fightingStyles` = 风格 id 数组（给"是否已选过/替换武术"这类判断用）。 */
    this.fstyle = data.fstyle || null;
    this.fightingStyles = data.fightingStyles ? data.fightingStyles.slice() : [];
    /* ---- 2026-09-21 P3 魔能祈唤（邪术师，59 条）----
       `invMech` = 该角色全部祈唤 `mech` 的**合并对象**（唯一出口 `OD.invocationMech`，视图层盖章）——
         规则层只读它，**不要在 combat-core 里再写一份 id→含义的表**：
         cantripDmg / cantripRange / blastPush / blastPull / blastSlow / mageArmor / tempHp /
         concAdv / darkvision / truesight / pactPlus / pactExtra / lifedrinker / smite /
         deathWard / maxHealDice / skillProf / readAll / noSleep / swim / talismanD4 / familiarBuff / grants[]
       `invocations` = 祈唤 id 数组（"是否已选过 / 可多次选择"这类判断用）。
       `invLeft` = 每条"1 次/长休（或短休）"的剩余次数表 `{ 祈唤id: n }`（视图层按 grant.rest 盖章）；
       `invShort` = 其中**短休也恢复**的祈唤 id 数组；`invDeathUsed` = 守护馈赠本次已触发（长休恢复）。 */
    this.invMech = data.invMech || null;
    this.invocations = data.invocations ? data.invocations.slice() : [];
    this.invLeft = data.invLeft ? Object.assign({}, data.invLeft) : null;
    this.invShort = data.invShort ? data.invShort.slice() : null;
    this.invDeathUsed = !!data.invDeathUsed;
    this.darkvision = data.darkvision || 0;   // 魔鬼视界（2026-09-21 P3 魔能祈唤，120 尺；原型无光照判定）
    this.truesight = data.truesight || 0;     // 巫术视界（同上，30 尺真实视觉）
    /* 符文骑士符文（2026-09-22 P6 TCE）：每个符文的**激活**每短休/长休恢复 1 次（L15「符文大师」→ 2 次）。
       `runeLeft` = { 符文id: 剩余 }；`runeMax` = 每次休息恢复到的值（视图层按 `OD.runeActiveMaxOf` 盖章）。 */
    this.runeLeft = data.runeLeft ? Object.assign({}, data.runeLeft) : null;
    this.runeMax = data.runeMax != null ? data.runeMax : 1;
    this.armorKind = data.armorKind || null;  // 护甲类别（light/medium/heavy——重甲大师减伤判定，2026-08-23）
    this.elementalAdept = data.elementalAdept || null;   // 元素导师所选伤害类型（fire/cold/...——法术伤害骰不掷 1）
    this.subclass = data.subclass || null;              // 子职业（2026-08-24：塑能+1/生命+2/刺客d8 等效果读取）
    this.hits = data.hits || 1;                         // 多重攻击次数（2026-08-25 怪物 Multiattack / 疾风连击等——一次动作 N 次独立检定）
    this.rechargeReady = data.rechargeReady || {};      // 充能动作就绪表（2026-08-26 吐息等：{ 技能id: bool }，_startTurn 每回合掷 d6）
    this.superiorityDice = data.superiorityDice != null ? data.superiorityDice : 0;  // 战技卓越骰（2026-08-26 战斗大师）：当前剩余
    this.superiorityMax = data.superiorityMax != null ? data.superiorityMax : 0;     // 满值（短休/长休恢复，视图层构建时给）
    this.ki = data.ki != null ? data.ki : 0;                 // 武僧气点（2026-09-16）：当前剩余
    this.kiMax = data.kiMax != null ? data.kiMax : 0;         // 满值 = 武僧等级（短休/长休恢复，视图层构建时给）
    /* 诗人激励（2026-09-21 吟游诗人扫荡，用户提供官方数据）：次数池 + 激励骰面。
       次数满值 = max(1, 魅力调整值)；骰面随诗人等级 d6(L1)/d8(L5)/d10(L10)/d12(L15)；
       inspShortRest = 激励之源（诗人 L5）：短休也回满（否则仅长休）。视图层构建时给。 */
    this.insp = data.insp != null ? data.insp : 0;            // 当前剩余次数
    this.inspMax = data.inspMax != null ? data.inspMax : 0;   // 满值（长休恢复；L5 起短休也恢复）
    this.inspDie = data.inspDie || 6;                         // 激励骰面数（授予友方时写进效果）
    this.inspShortRest = !!data.inspShortRest;                // 激励之源（L5+）
    /* 荒野形态（2026-09-21 德鲁伊扫荡，官方 L2 本职）：次数池 = 2（短休或长休全部恢复）；
       L20「大德鲁伊」起次数无限（wsUnlimited）。视图层构建时盖章。 */
    this.ws = data.ws != null ? data.ws : 0;                  // 当前剩余次数
    this.wsMax = data.wsMax != null ? data.wsMax : 0;         // 满值（默认 2）
    this.wsUnlimited = !!data.wsUnlimited;                    // 大德鲁伊（L20）：无限次
    /* 动作如潮（2026-09-21 战士扫荡，官方）：每次短休/长休 1 次，**L17 起 2 次**（每回合限 1 次）。
       原实现是"每回合一次、无限次"——与官方差得远。视图层构建时盖章（asMax=1 / L17 起 2）。
       ⚠ 未盖章（asMax 为 0/undefined）时不设限，保持对旧数据与手搓测试的兼容。 */
    this.asLeft = data.asLeft != null ? data.asLeft : 0;
    this.asMax = data.asMax != null ? data.asMax : 0;
    /* 术法点（2026-09-21 术士扫荡，官方）：上限 = 术士等级（L2 起 2 点、L20 = 20 点）；
       已消耗的点通过**长休**全部恢复；L20「术法复苏」起每次**短休**另恢复 4 点。视图层构建时盖章。 */
    this.sp = data.sp != null ? data.sp : 0;                  // 当前术法点
    this.spMax = data.spMax != null ? data.spMax : 0;         // 上限 = 术士等级
    this.spRestore4 = !!data.spRestore4;                      // 术法复苏（L20）：短休 +4
    /* ---- 2026-09-21 武僧扫荡：高阶被动特性（视图层按职业等级盖章） ----
       真气驻拳（L6）magicUnarmed：徒手打击视为魔法攻击（绕过「非魔法攻击的钝击/穿刺/挥砍」抗性）
       无甲移动（L2+）monkLevel：拨挡飞弹的减伤公式要按**武僧职业等级**而非总等级
       反射闪避（L7）evasion：敏捷豁免「成功半伤」效果 → 成功零伤、失败半伤（游荡者同名特性共用）
       百病不侵（L10）immuneTypes/immuneTags：免疫毒素伤害 + 免疫中毒状态
       金刚魂（L14）diamondSoul/saveProfAll：全豁免熟练 + 失败花 1 点气重掷（spendKi）
       超凡入圣（L20）perfectSelf：先攻时若无气则回 4 点（_startTurn） */
    this.dmgType = data.dmgType || null;                      // 自身武器伤害类型（怪物数据；抗性/免疫判定用）
    this.resistances = data.resistances ? data.resistances.slice() : [];   // 抗性（原仅展示，2026-09-21 起参与减半）
    this.immuneTypes = data.immuneTypes ? data.immuneTypes.slice() : [];   // 伤害类型免疫（百病不侵：['毒素']）
    /* 2026-10-02 用户第 23 项：**伤害易伤**（5e：翻倍）——字段与 `_dealDamage` 的那一档是同一次加的，
       漏了这里的话构造出来的单位永远读不到（第一版就漏了：测试"易伤 10 → 20"当场红）。 */
    this.vulnerabilities = data.vulnerabilities ? data.vulnerabilities.slice() : [];
    this.immuneTags = data.immuneTags ? data.immuneTags.slice() : [];      // 状态免疫（百病不侵：['poisoned']；片 4 起 120 只怪的状态免疫也走这里）
    /* 2026-10-10 片 4（能力层）：能力库投影进来的四个字段（battle.js 的 toCombatant 从 OD.abilityStamps 盖章）。
       · saveAdvantage   单位自带豁免优势（魔法抗性 = ['spell']；伪 tag 'spell' 由"来源是法术"喂）
       · legendaryMax/Left      传奇动作池（官方：自己回合开始时回满）
       · legendaryResistMax/Left 传奇抗性（官方：豁免失败改为成功，每日 N 次；本轮按"每场回满"简化） */
    this.saveAdvantage = data.saveAdvantage ? data.saveAdvantage.slice() : [];
    this.legendaryMax = data.legendaryMax != null ? data.legendaryMax : 0;
    this.legendaryLeft = data.legendaryLeft != null ? data.legendaryLeft : this.legendaryMax;
    this.legendaryResistMax = data.legendaryResistMax != null ? data.legendaryResistMax : 0;
    this.legendaryResistLeft = data.legendaryResistLeft != null ? data.legendaryResistLeft : this.legendaryResistMax;
    /* 2026-10-10 片 5（用户：「这个数据是根据**单位的实际情况**来的，不是把 5eTools 的数据贴上去」）：
       特质与传奇动作**清单**随单位走（battle.js 开战时从 OD.resolveAbilities 盖章）——
       调查面板读的是这两个字段，而不是回头去查怪物库记录（MOD/改过的记录/变身/客机快照都不会串味）。 */
    this.traits = Array.isArray(data.traits) ? data.traits.slice() : [];
    this.legendaryList = Array.isArray(data.legendaryList) ? data.legendaryList.slice() : [];
    this.magicUnarmed = !!data.magicUnarmed;                  // 真气驻拳（L6）
    this.monkLevel = data.monkLevel || 0;                     // 武僧职业等级（拨挡飞弹减伤公式）
    this.evasion = !!data.evasion;                            // 反射闪避（L7）
    this.diamondSoul = !!data.diamondSoul;                    // 金刚魂（L14）
    this.saveProfAll = !!data.saveProfAll;                    // 全豁免熟练（金刚魂 L14）
    this.perfectSelf = !!data.perfectSelf;                     // 超凡入圣（L20）
    this.deflectMissiles = !!data.deflectMissiles;            // 拨挡飞弹（L3）
  }
  /** 未死亡（含倒地者——倒地仍参与回合轮转） */
  get isAlive() { return !this.isDead; }
}

/** 随机数抽象：默认 Math.random；测试注入 FixedRandom 固定序列，保证掷骰结果可断言 */
class DiceEngine {
  constructor(random) {
    this._random = random || { next: (min, max) => min + Math.floor(Math.random() * (max - min)) };
  }
  /** 掷一个 [1, sides] 的骰子 */
  roll(sides) {
    if (sides < 1) throw new Error('骰面数必须 ≥ 1');
    return this._random.next(1, sides + 1);
  }
  /** 优势：掷两次取大 */
  rollWithAdvantage(sides) { return Math.max(this.roll(sides), this.roll(sides)); }
  /** 劣势：掷两次取小 */
  rollWithDisadvantage(sides) { return Math.min(this.roll(sides), this.roll(sides)); }
}

/** 固定骰序（测试用）：忽略 min/max 边界，按队列依次出数 */
class FixedRandom {
  constructor(values) { this._values = values.slice(); }
  next() {
    if (!this._values.length) throw new Error('固定骰序列耗尽');
    return this._values.shift();
  }
}

/** 战斗阶段。EnemyTurn 是等待态（敌方自动行动定时器期间，由 battle.js 驱动）。 */
const TurnPhase = {
  NotStarted: 'NotStarted',
  PlayerTurn: 'PlayerTurn',
  EnemyTurn: 'EnemyTurn',
  CombatEnded: 'CombatEnded'
};

/** 属性中文名（豁免结算日志用） */
const STAT_NAME = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };

/** 物理伤害类型（2026-09-21 武僧扫荡）：官方怪物抗性写作「非魔法攻击的钝击/穿刺/挥砍」——
 *  这三类只对**非魔法**攻击生效，真气驻拳（magicUnarmed）即从此处绕过。其余类型对任何攻击生效。 */
const PHYSICAL_TYPES = ['钝击', '穿刺', '挥砍'];
/** 伤害类型中英别名（2026-09-21）：法术 `save.type` 用中文（'毒素'），技能 `tags` 用英文小写
 *  （'poison'/'fire'/'cold'…）——统一收敛到中文类型名后与 `target.resistances`/`immuneTypes` 比对。 */
const TYPE_ALIAS = {
  bludgeoning: '钝击', piercing: '穿刺', slashing: '挥砍',
  fire: '火焰', cold: '冷冻', poison: '毒素', acid: '强酸', lightning: '闪电', electric: '闪电',
  thunder: '雷鸣', radiant: '光耀', necrotic: '死灵', psychic: '心灵', force: '力场',
  // 官方 5eTools 中文译名（怪物动作 `dmgType` 用的是这一套）
  '黯蚀': '死灵', '暗蚀': '死灵', '冷冻': '冷冻', '火焰': '火焰', '强酸': '强酸', '闪电': '闪电',
  '雷鸣': '雷鸣', '光耀': '光耀', '心灵': '心灵', '力场': '力场', '毒素': '毒素'
};
/* ============================================================
   2026-10-06 Phase 4（`transform.removableBy` 移除方式）：**解除链**的唯一真源
   ------------------------------------------------------------------
   MOD 表单里 `transform.removableBy` 是**被解除方**的声明（「这个形态能被谁拆掉」），
   这里补上**施加方**：一个技能怎么被认出是解除类、对应哪种手段。

   手段词表 = 模型 opts 的 5 个 token（改这里必须同步 `js/mod-data.js` 那一行）：
     dispel 解除魔法 / remove-curse 移除诅咒 / greater-restoration 高等复原术 /
     heal 治疗术 / wish 祈愿术

   认出施加方的三条路（按优先级）：
     ① 技能**显式声明** `removeBy`（MOD 作者可控：字符串或数组，认第一个合法 token）
     ② 技能 **id** 命中 `REMOVAL_BY_ID`（官方那几条解除法术：dispel-magic / remove-curse / …）
     ③ 技能 **tags** 里有该 token（⚠ `heal` 除外——「治疗」类标签太常见，
        把任意治疗法术都当解除手段会误伤，只认 ①②）
   ============================================================ */
const REMOVAL_METHODS = ['dispel', 'remove-curse', 'greater-restoration', 'heal', 'wish'];
/** 法术 id → 手段。连字符与驼峰两种写法都收（MOD 作者常写 greaterRestoration）。 */
const REMOVAL_BY_ID = {
  'dispel-magic': 'dispel', dispel: 'dispel',
  'remove-curse': 'remove-curse', removeCurse: 'remove-curse',
  'greater-restoration': 'greater-restoration', greaterRestoration: 'greater-restoration',
  heal: 'heal', wish: 'wish'
};
/** 手段的中文名（日志文案唯一真源；与模型 opts 的标签一一对应——面板/引擎不会各写一套）。 */
const REMOVAL_LABEL = { dispel: '解除魔法', 'remove-curse': '移除诅咒', 'greater-restoration': '高等复原术', heal: '治疗术', wish: '祈愿术' };

/**
 * 战斗结算纯逻辑（规则层，与 Unity CombatCore 逐行对应）。
 * 5e 规则（简化版，参照 BG3 拆解）：
 * - 优势/劣势：掷两次取高低（performAttack 传 advantage: 1/-1/0）
 * - 暴击：攻击骰自然 20 必中（优势/劣势时任一颗 20 也算），且伤害**骰子数量翻倍**
 *   （巨剑 2d6+4 → 4d6+4；固定加值不翻倍）；自然 1 必失。
 *   半兽人凶蛮攻击：近战武器暴击额外 +1 武器骰（4d6 → 5d6）
 * - 生命归零：**玩家** → 倒地（不立即死亡），倒地者回合自动掷死亡豁免：
 *   自然20站起 / d20≥10 成功 / <10 失败 / 自然1 两败；3 成功稳定（昏迷）、3 失败死亡
 *   **怪物** → 直接死亡（5e 惯例：死亡豁免仅玩家角色）
 * - 倒地者被攻击命中 → 死亡豁免失败 +2（BG3 近战规则）
 * - 协助动作拉起回 1 HP
 * 状态变更入口 = public 方法（startCombat / performAttack / endTurn / helpAlly）——联机预留：方法即指令
 */
class CombatCore {
  constructor(dice) {
    if (!dice) throw new Error('CombatCore 需要 DiceEngine');
    this._dice = dice;
    this._combatants = [];
    this._actorIndex = 0;
    /* 2026-10-06（Phase 1.3 前置）：**真正的轮数**。此前 core 根本没有这个字段——
       `battle.js` 读的 `core.turnCount` 恒为 undefined（战斗快照里的 round 一直是空的），
       而「逐轮递增伤害」这类规则需要它。口径：`_startTurn` 里先攻序**回绕**（index 不增）即新一轮。 */
    this.turnCount = 1;
    this._lastActorIdx = null;
    this._bonusUsed = false;   // 本回合附赠动作是否已用（StartTurn 重置）
    this._actionUsed = false;  // 本回合动作是否已用（动作/仪式每回合一次，附赠独立）
    this._multiLeft = null;    // 2026-10-02 用户第 12 项：分段多重攻击的**剩余段数**（回合开始清零）
    /* 2026-10-21 用户真机（「非致命打晕有问题，魔法类攻击会直接杀死目标（反正测试时魔法飞弹会）」）：
       **一次动作的伤害突发批次**。魔法飞弹 3 发是同一次施法 ⇒ 第 1 发把人打晕后，后两发**不该再算补刀**
       （补刀口径见 _dealDamage 里 2026-10-20 那条：隔一次新动作再打才打死）。
       _burstId = 当前批次的编号；_burstStack 只在嵌套返回时用（同一次施法里再触发反应法术之类）。 */
    this._burstSeq = 0;
    this._burstId = 0;
    this._burstStack = [];
    this._reactionUsed = false; // 本回合反应是否已用（护盾术等反应法术，StartTurn 重置）
    this._surgeUsed = false;    // 本回合动作如潮是否已用（2026-09-16：改为不占动作/附赠的"职业动作"，用每回合一次兜底）
    this._concMap = {};         // 专注法术按施法者独立（2026-08-25 修：{ casterId: {caster, skill} }——
                                // 原全局单槽致别人施法覆盖/打断你的专注；同人换专注才打断）
    this._links = [];           // 2026-09-10 连接特效（tether）：持续连接注册表（巫术箭续伤/守护之链共享/
                                // 系结本源互连——纯数据条目只存单位 id，见 _openLink；多人快照与读档安全）
    this._linkSeq = 0;
    this._recurring = [];       // 2026-09-16 持续形态（recurring）：阳炎射线/召雷术这类"每回合可用一个动作再放一次"
                                // 的施法授权（见 _openRecurring/recastSkillFor——条目内嵌技能快照，纯数据）
    this.godMode = false;       // 2026-09-10 god 指令（测试便利）：我方角色 HP 不低于 1（不落档；battle 开战时同步）
    this._skillUses = {};       // 独特动作次数消耗（2026-08-26：{ 单位id|技能id: 已用次数 }——每场战斗限制）
    this.phase = TurnPhase.NotStarted;
    this.currentActor = null;
    // C# event 的 JS 对应：onLog / onTurnStarted / onAttackResolved / onCombatantChanged / onCombatEnded / onSkillResolved / onConcentrationBroken
    // keyEvent（2026-08-31）：战斗关键事件（杀死/救活/倒地/死亡豁免）——视图层汇总成 LLM 摘要，不进全量日志
    this._listeners = { log: [], turnStarted: [], attackResolved: [], combatantChanged: [], combatEnded: [], skillResolved: [], concentrationBroken: [], keyEvent: [] };
  }
  get combatants() { return this._combatants; }
  /** 本回合附赠动作是否已用（技能条禁用显示用） */
  get bonusUsed() { return this._bonusUsed; }
  /** 本回合动作是否已用（技能条禁用显示用） */
  get actionUsed() { return this._actionUsed; }
  /** 本回合反应是否已用（护盾术等反应法术，询问层用） */
  get reactionUsed() { return this._reactionUsed; }
  /** 当前行动者的专注法术（{caster, skill}；视图层打断提示用，null = 无专注）——
      2026-08-25：按施法者独立，取当前行动者自己的 */
  get concentration() {
    const cur = this.currentActor ? this._concMap[this.currentActor.id] : null;
    return cur || null;
  }
  /** 2026-10-06 真机②（用户：「调查目标，应该要能看出来他**正在专注什么法术**」）：
      任意单位的专注条目 { caster, skill }（没有 = null）。与上面的 getter 同一份数据源，只多认一个 id。 */
  concentrationOf(unit) {
    if (!unit) return null;
    return this._concMap[unit.id] || null;
  }
  /** 消耗附赠动作（视图层处理的附赠技能用——如附赠疾走脚底抹油）；已用返回 false */
  useAction() {
    if (this._actionUsed) return false;
    this._actionUsed = true;
    return true;
  }

  useBonus() {
    if (this._bonusUsed) return false;
    this._bonusUsed = true;
    return true;
  }

  /** 本回合是否已用过动作如潮（2026-09-16：视图层按钮禁用判据） */
  get surgeUsed() { return this._surgeUsed; }

  /** 消耗反应（法术反制等视图层驱动的反应，2026-08-23）；已用返回 false */
  useReaction() {
    if (this._reactionUsed) return false;
    this._reactionUsed = true;
    return true;
  }

  /* ---------------- 魔宠「让出一击」**已移除**（2026-09-18 用户拍板：改成 BG3 口径） ----------------
     原实现（2026-09-16，官方 2024 口径）：主人放弃自己攻击次数中的一次 → 魔宠用**反应**攻击一次，
     配套 _attacksLeft（主人余额）+ _reactedAtTurn（per-unit 反应槽）+ familiarOf/familiarStrike。
     用户裁决：**"把魔宠就当一个独立的普通召唤物"**（学 BG3）——魔宠在自己回合用普通的攻击动作，
     不再需要"主人的攻击次数"和"per-unit 反应槽"这两套额外模型，故一并删除。
     魔宠的独立行动由 summonUnit 的通用路径保证（同骷髅/狼：自己骰先攻、有自己的回合、buildSkills 挂「近战攻击」）。 */
  /** 本回合剩余攻击次数（= 单位自己的 hits；多重攻击/额外攻击共用） */
  attacksLeftOf(u) {
    if (!u) return 0;
    return Math.max(1, u.hits || 1);
  }

  /** 独特动作可用性（2026-08-26 怪物吐息等）：充能未就绪 / 次数耗尽 → 不可用（performSkill 拒绝 + AI/视图层询问共用） */
  skillUsable(attacker, skill) {
    if (!skill) return true;
    if (skill.recharge && !(attacker.rechargeReady && attacker.rechargeReady[skill.id])) return false;
    if (skill.uses) {
      const key = attacker.id + '|' + skill.id;
      if ((this._skillUses[key] || 0) >= skill.uses) return false;
    }
    return true;
  }

  /* ---------------- 战技（2026-08-26 战斗大师·卓越骰完整化） ---------------- */
  /** 熟练加值（2014 PHB 官方表：L1-4 +2 / 5-8 +3 / 9-12 +4 / **13-16 +5** / **17-20 +6**）。
   *  ⚠ 2026-09-22 修（P4 做四象宗法门时发现）：原实现是 `level >= 9 ? 4 : level >= 5 ? 3 : 2`
   *    —— **13/17 级的两档被吃掉，封顶在 +4**。而 `data.js` 的 `OD.PROF_BY_LEVEL` 一直是**官方全表**
   *    （`OD.profOf` 走它）⇒ **同一个"熟练加值"在规则层有两本账**，且 core 这本对 L13+ 偏低。
   *    受影响的是所有读 `CombatCore.profBonus` 的特性：战技豁免 DC、震慑拳 DC、金刚魂豁免熟练、
   *    圆滑心智感知豁免熟练、四象宗法门气豁免 DC（就是本轮的 P4）。
   *    现在改成官方公式（与 `PROF_BY_LEVEL` 逐级一致）。 */
  static profBonus(level) {
    const l = Math.min(20, Math.max(1, level || 1));
    return 2 + Math.floor((l - 1) / 4);
  }
  /** 战技豁免 DC = 8 + 熟练加值 + 力量或敏捷调整值（自选，取高） */
  _maneuverDc(attacker) {
    return 8 + CombatCore.profBonus(attacker.level || 1) + Math.max(this._mod(attacker.str || 10), this._mod(attacker.dex || 10));
  }
  /** 消耗 1 粒卓越骰（校验 + 扣减 + 日志 + 视图刷新）；不足返回 false（不消耗动作） */
  spendSuperiority(attacker) {
    if (!(attacker.superiorityDice > 0)) {
      this._log(attacker.name + ' 的卓越骰已耗尽（短休恢复）');
      return false;
    }
    attacker.superiorityDice -= 1;
    this._log(attacker.name + ' 消耗 1 粒卓越骰（剩 ' + attacker.superiorityDice + '）');
    this._fire(this._listeners.combatantChanged, attacker);
    return true;
  }
  /** 消耗气点（2026-09-16 武僧气点池：满值 = 武僧等级，短休/长休恢复）；
      不足返回 false —— 调用方**不消耗动作/附赠**（与卓越骰同一口径） */
  spendKi(attacker, n) {
    n = n || 1;
    if (!((attacker.ki || 0) >= n)) {
      this._log(attacker.name + ' 的气点不足（需 ' + n + ' 点，剩 ' + (attacker.ki || 0) + '）——短休或长休恢复');
      return false;
    }
    attacker.ki -= n;
    this._log(attacker.name + ' 消耗 ' + n + ' 点气（剩 ' + attacker.ki + '/' + (attacker.kiMax || attacker.ki) + '）');
    this._fire(this._listeners.combatantChanged, attacker);
    return true;
  }
  /** 消耗 1 次荒野形态（2026-09-21 德鲁伊）：不足返回 false（不消耗动作，与气点/诗人激励同口径）；
      L20「大德鲁伊」次数无限 → 直接放行 */
  spendWildShape(attacker) {
    if (attacker.wsUnlimited) return true;
    if (!((attacker.ws || 0) > 0)) {
      this._log(attacker.name + ' 的荒野形态次数已用完（短休或长休恢复）');
      return false;
    }
    attacker.ws -= 1;
    this._log(attacker.name + ' 消耗 1 次荒野形态（剩 ' + attacker.ws + '/' + (attacker.wsMax || attacker.ws) + '）');
    this._fire(this._listeners.combatantChanged, attacker);
    return true;
  }
  /**
   * 通用「长休恢复的次数池」消耗（2026-09-21 游侠扫荡抽出的公共出口）：
   * 池字段成对 `<key>` / `<key>Max`（与 ki/insp/ws/as/sp 同一形状）。不足返回 false ——
   * 调用方**不消耗动作/附赠**（与气点/卓越骰/激励同一口径，避免"白扣动作"）。
   * 目前的使用者：`nv` = 自然面纱（TCE L10）、`tl` = 不知疲倦（TCE L10），两者都是"熟练加值次 / 长休"。
   */
  _spendRestPool(attacker, key, n, label) {
    n = n || 1;
    const maxKey = key + 'Max';
    // 无限池（L20 野蛮人「原初斗士」：狂暴次数无限制）→ 直接放行、不计数
    if (attacker[maxKey] === Infinity) return true;
    if (!((attacker[key] || 0) >= n)) {
      this._log(attacker.name + ' 的「' + label + '」次数已用完（需 ' + n + ' 次，剩 ' + (attacker[key] || 0) +
        '/' + (attacker[maxKey] || 0) + '；长休恢复）');
      return false;
    }
    attacker[key] -= n;
    this._log(attacker.name + ' 消耗「' + label + '」1 次（剩 ' + attacker[key] + '/' + (attacker[maxKey] || attacker[key]) + '）');
    this._fire(this._listeners.combatantChanged, attacker);
    return true;
  }
  /** 消耗 1 次诗人激励（2026-09-21 吟游诗人）：不足返回 false —— 调用方**不消耗附赠动作**（与气点/卓越骰同一口径） */  spendInspiration(attacker) {
    if (!((attacker.insp || 0) > 0)) {
      this._log(attacker.name + ' 的诗人激励已用完（长休恢复' + (attacker.inspShortRest ? '，或短休' : '') + '）');
      return false;
    }
    attacker.insp -= 1;
    this._log(attacker.name + ' 消耗 1 次诗人激励（剩 ' + attacker.insp + '/' + (attacker.inspMax || attacker.insp) +
      '，激励骰 d' + (attacker.inspDie || 6) + '）');
    this._fire(this._listeners.combatantChanged, attacker);
    return true;
  }

  /* ---------------- 传奇动作池（2026-10-10 片 4） ----------------
     用户拍板口径：**只做「数据 + 池 + 用 + 日志」**，不做"在别人回合末自动插入"的时机机制（写进待办）。
     池在自己回合开始回满（见 _startTurn）；useLegendary 供视图/AI/测试显式消耗并留痕。 */
  /** 这个单位现在还有传奇动作可用吗（池非空、没死） */
  canUseLegendary(u) { return !!(u && !u.isDead && (u.legendaryLeft || 0) > 0); }
  /** 消耗传奇动作点数（cost 缺省 1）。返回 true = 真的扣了。 */
  useLegendary(u, cost, label) {
    const c = cost == null ? 1 : +cost;
    if (!this.canUseLegendary(u) || !(c > 0) || (u.legendaryLeft || 0) < c) {
      if (u) this._log('🔱 ' + u.name + ' 的传奇动作不足（剩 ' + (u.legendaryLeft || 0) + '，需要 ' + c + '）');
      return false;
    }
    u.legendaryLeft -= c;
    this._log('🔱 ' + u.name + ' 使用传奇动作' + (label ? '「' + label + '」' : '') + '：-' + c +
      '（剩 ' + u.legendaryLeft + '/' + (u.legendaryMax || 0) + '）');
    this._fire(this._listeners.combatantChanged, u);
    return true;
  }

  /* ---------------- 状态效果（tag 系统） ---------------- */
  /** 附加效果：同名刷新 duration，否则新增（effect: {id, name, tags[], duration, dice}）
      力竭（exhausted）：同名叠加等级（上限 6，6 级死亡） */
  addEffect(target, effect) {
    /* 2026-10-06 Phase 3 补（`transform.immuneTags` 状态免疫）：目标身上的形态载荷声明免疫某些 tag
       ⇒ 这些状态**挂不上**（直接拒绝并写日志，而不是挂上再删）。 */
    if (target && effect && Array.isArray(effect.tags) && effect.tags.length && target.effects) {
      const blocked = target.effects.some(e => e && e.transform && Array.isArray(e.transform.immuneTags) &&
        e.transform.immuneTags.some(tag => effect.tags.indexOf(tag) >= 0));
      if (blocked) { this._log(target.name + ' 免疫了「' + (effect.name || effect.id) + '」（形态转变·状态免疫）'); return; }
    }
    if (!target || !effect || !effect.id) return null;
    /* 2026-10-10 片 4：**`immuneTags` 通用闸门**（由原来的 `poisoned` 特例泛化而来）。
       原来只有一条硬编码的"免疫中毒"，于是图鉴里那 120 只怪的「状态免疫：魅惑，力竭，恐慌…」
       （片 3 刚入库）**一条都挡不住**。现在：效果 tags ∩ 目标 immuneTags ⇒ 拒绝挂载 + 日志。
       ⚠ 只管**新挂载**：已经挂上的效果清理由既有效果机制负责（计划 §6 的口径）。 */
    const immTags = target.immuneTags || [];
    if (immTags.length && Array.isArray(effect.tags) && effect.tags.length) {
      const hitTags = effect.tags.filter(t => immTags.indexOf(t) >= 0);
      if (hitTags.length) {
        const monk = immTags.length === 1 && immTags[0] === 'poisoned';   // 旧文案兼容（百病不侵只有 poisoned 一项）
        this._log(target.name + (monk ? ' 的「百病不侵」' : '') + '免疫了「' + (effect.name || effect.id) +
          '」（状态免疫：' + hitTags.join('、') + '）');
        return null;
      }
    }
    // 狂战士·无我狂暴（2026-08-24 子职业）：狂暴期间免疫魅惑/恐慌（5e 6 级特性）
    if (target.subclass === 'berserker' && target.effects && target.effects.some(e => (e.tags || []).includes('raging')) &&
      (effect.tags || []).some(t => t === 'charmed' || t === 'frightened')) {
      this._log(target.name + ' 无我狂暴——免疫「' + (effect.name || effect.id) + '」');
      return null;
    }
    const old = target.effects.find(e => e.id === effect.id);
    if (old) {
      if (effect.id === 'exhausted') {
        old.level = Math.min(6, (old.level || 1) + 1);
        if (old.level >= 6) {
          old.level = 6;
          target.isDead = true;
          this._log(target.name + ' 力竭等级 6——死亡！');
          this._fireKey({ type: 'death', target, via: 'exhaustion' });   // 2026-08-31 关键事件：力竭致死
          this._checkCombatEnd();
        } else {
          this._log(target.name + ' 力竭等级升至 ' + old.level);
        }
        this._fire(this._listeners.combatantChanged, target);
        return old;
      }
      old.duration = Math.max(old.duration, effect.duration != null ? effect.duration : old.duration);
      return old;
    }
    const e = Object.assign({ tags: [], duration: -1, dice: null }, effect, { tags: (effect.tags || []).slice() });
    target.effects.push(e);
    this._log(target.name + ' 获得效果「' + e.name + '」' + (e.duration > 0 ? '（' + e.duration + ' 回合）' : ''));
    this._fire(this._listeners.combatantChanged, target);
    return e;
  }
  removeEffect(target, id) {
    if (!target) return false;
    const i = target.effects.findIndex(e => e.id === id);
    if (i < 0) return false;
    const [e] = target.effects.splice(i, 1);
    this._log(target.name + ' 效果「' + e.name + '」消失');
    /* 2026-10-06 Phase 4（`transform` 形态载荷）：形态载荷**无论是到期还是被解除**，
       单位类型都要跟着还原——否则会出现「BUFF 没了、形态还在」这种半截状态。
       原值在施加时记进载荷（`transform.prevCreatureType`），所以这里只认它，不猜。 */
    if (e && e.transform && ('prevCreatureType' in e.transform) && target.creatureType !== e.transform.prevCreatureType) {
      target.creatureType = e.transform.prevCreatureType;
      this._log(target.name + ' 的形态还原（' + (target.creatureType || '原形') + '）');
    }
    this._fire(this._listeners.combatantChanged, target);
    return true;
  }
  /* ============================================================
     2026-10-06 Phase 4（`transform.removableBy` 移除方式）：解除链三件套
     ------------------------------------------------------------------
     判据只有一条：**效果自己声明**能不能被这个手段拆掉（`e.transform.removableBy`）。
     引擎不猜「几环法术能压几环效果」——那是作者在表单里勾的事（MOD 法术一样能写）。
     ============================================================ */
  /** 施加方：这个技能用哪种手段解除？返回 token 或 null（不是解除类技能）。 */
  removalMethodOf(skill) {
    if (!skill) return null;
    const ex = Array.isArray(skill.removeBy)
      ? skill.removeBy.filter(x => typeof x === 'string' && REMOVAL_METHODS.indexOf(x) >= 0)[0]
      : skill.removeBy;
    if (typeof ex === 'string' && REMOVAL_METHODS.indexOf(ex) >= 0) return ex;
    if (skill.id && REMOVAL_BY_ID[skill.id]) return REMOVAL_BY_ID[skill.id];
    const byTag = (skill.tags || []).filter(t => t !== 'heal' && REMOVAL_METHODS.indexOf(t) >= 0);
    return byTag.length ? byTag[0] : null;
  }
  /** 被解除方：目标身上**声明可被该手段移除**的效果（数据 = `transform.removableBy`）。 */
  removableEffects(unit, method) {
    if (!unit || !Array.isArray(unit.effects) || !method) return [];
    return unit.effects.filter(e => e && e.transform && (e.transform.removableBy || []).indexOf(method) >= 0);
  }
  /** 真的解除：逐条摘掉（走 `removeEffect` ⇒ 形态还原/事件与其它路径完全一致）。返回被摘掉的名字。 */
  removeEffectsBy(unit, method, opts) {
    const hit = this.removableEffects(unit, method);
    if (!hit.length) return [];
    const names = [];
    hit.forEach(e => { if (this.removeEffect(unit, e.id)) names.push(e.name || e.id); });
    if (names.length) {
      const by = (opts && opts.by) || (REMOVAL_LABEL[method] || method);
      this._log('「' + by + '」：' + unit.name + ' 的 ' + names.join('/') + ' 被解除');
    }
    return names;
  }
  hasTag(combatant, tag) {
    return !!(combatant && combatant.effects && combatant.effects.some(e => e.tags.includes(tag)));
  }
  /** 环境/地形伤害（无检定，直接结算：tempHp→HP→倒地/死亡；如灼烧地面/感电场）
      2026-08-31：attacker 可选（dot 归因——效果 casterId 定位施法者，击杀关键事件有来源） */
  applyEnvDamage(target, damage, source, attacker) {
    if (!target || !target.isAlive) return null;
    return this._dealDamage(target, damage, source, attacker, null);
  }

  /**
   * 伤害类型归一（2026-09-21 武僧扫荡引入的伤害类型通道）：
   * 优先取显式中文类型（豁免 `save.type`），否则从技能 `tags` 里的英文别名收敛。
   * 认不出来返回 null —— 免疫/抗性判定整体跳过（不猜、不误伤）。
   */
  _dmgTypeOf(skill, explicit) {
    if (explicit) return TYPE_ALIAS[explicit] || explicit;
    const tags = (skill && skill.tags) || [];
    for (const t of tags) { if (TYPE_ALIAS[t]) return TYPE_ALIAS[t]; }
    return null;
  }
  /** 组装 `_dealDamage` 的类型通道参数（认不出类型返回 null —— 免疫/抗性整体跳过）。
   *  `magical`：法术/戏法伤害恒为魔法；武器攻击取 `attacker.magicUnarmed`（真气驻拳）
   *  或武器附魔（`attacker.weapons.*.bonus > 0`）。 */
  _dmgOpts(save, skill, attacker, magicalOverride) {
    const type = this._dmgTypeOf(skill, save && save.type);
    if (!type) return null;
    let magical = magicalOverride;
    if (magical == null) {
      const cat = skill && skill.category;
      magical = cat === 'spell' || cat === 'cantrip';
      if (!magical && attacker) magical = this._isMagicalAtk(attacker, skill);
    }
    return { type, magical: !!magical };
  }
  /** 攻击伤害的类型通道（2026-09-21）：武器攻击取武器 `dmgType` 或单位自身 `dmgType`（怪物数据），
   *  法术/技能自带类型走 `tags`。认不出返回 null。 */
  _atkDmgOpts(attacker, skill, wpn) {
    const cat = skill && skill.category;
    const isSpell = cat === 'spell' || cat === 'cantrip';
    // 类型来源优先级：技能自带（怪物动作 `dmgType`，generated 数据齐备）→ 装备武器 → 徒手（钝击）→ 单位自身
    let explicit = (skill && skill.dmgType) || null;
    if (!explicit && !isSpell) {
      if (wpn && wpn.dmgType) explicit = wpn.dmgType;
      else if (wpn && /徒手|拳/.test(wpn.name || '')) explicit = '钝击';
      // 完全没有武器对象 = 徒手打击（官方：钝击）；有武器但数据没写类型 → **不猜**（返回 null，免疫/抗性整体跳过）
      else if (!wpn) explicit = (attacker && attacker.dmgType) || '钝击';
    }
    const type = this._dmgTypeOf(skill, explicit);
    if (!type) return null;
    // 是否徒手：技能标了 unarmed / 手上就是「徒手」/ 压根没有武器对象
    const unarmed = !!((skill && (skill.tags || []).includes('unarmed')) ||
      (wpn && /徒手|拳/.test(wpn.name || '')) || !wpn);
    return { type, magical: this._isMagicalAtk(attacker, skill, unarmed) };
  }
  /** 攻击是否视为「魔法」（2026-09-21）：真气驻拳（武僧 L6 **徒手打击** = 魔法攻击）、
   *  魔化武器 buff、或手持带 +N 的附魔武器。仅影响物理类型抗性的绕过。
   *  @param {boolean} [unarmed] 本次攻击是否为徒手打击——**真气驻拳只对徒手生效**（官方原文
   *   是 unarmed strikes；持武僧武器打不吃这条）。调用方由 `_atkDmgOpts` 判定后传入。 */
  _isMagicalAtk(attacker, skill, unarmed) {
    if (!attacker) return false;
    const cat = skill && skill.category;
    if (cat === 'spell' || cat === 'cantrip') return true;
    if (attacker.magicUnarmed && (unarmed || !!(skill && (skill.tags || []).includes('unarmed')))) return true;
    if (attacker.effects && attacker.effects.some(e => e.id === 'magic-weapon')) return true;
    const w = attacker.weapons;
    if (w) for (const slot of ['main', 'off', 'ranged']) { if (w[slot] && w[slot].equipped && w[slot].bonus > 0) return true; }
    return false;
  }
  /**
   * 伤害结算公共路径（攻击/环境/豁免统一走这里）：
   * tempHp 吸收 → HP 扣减 → 玩家倒地（死亡豁免）或怪物直接死亡。
   * 返回 { downed, died }；source 仅用于日志语义（"因 X 受到"）。
   * @param {object} [opts] 2026-09-21：`{ type, magical }` 伤害类型通道——
   *   ① 免疫（百病不侵 = 免疫毒素伤害）→ 直接归零；
   *   ② 抗性（怪物数据 `resistances`）→ 减半；钝击/穿刺/挥砍只对非魔法攻击生效。
   */
  _dealDamage(target, damage, source, attacker, skill, opts) {
    const oldHp = target.hp;
    let dmg = damage;
    /* 伤害类型免疫 / 抗性（2026-09-21 武僧扫荡的落点；2026-09-21 野蛮人扫荡扩了"狂暴抗性"）。
       ⚠ **`halvedOnce` 是必须的**：狂暴抗性（钝/穿/挥砍）与图腾武士·熊之精魄（全伤害除心灵）
         对**物理伤害**会同时命中 —— 不拦就会**连续减半两次**（7 → 4 → 2）。
         官方口径是"有抗性就减半一次"，所以这里跨分支去重。 */
    let halvedOnce = false;
    const raging = !!(target.effects && target.effects.some(e => (e.tags || []).includes('raging')));
    if (dmg > 0 && opts && opts.type) {
      const ty = opts.type;
      if (raging && PHYSICAL_TYPES.includes(ty)) {
        dmg = Math.ceil(dmg / 2);
        halvedOnce = true;
        this._log(target.name + ' 的狂暴抗性（' + ty + '）：' + damage + ' → ' + dmg);
      } else if ((target.immuneTypes || []).includes(ty) || this._effectImmunity(target, ty)) {   // Phase 3：形态载荷也能给免疫
        this._log(target.name + ' 免疫' + ty + '伤害（' + damage + ' → 0）');
        dmg = 0;
      } else if ((target.vulnerabilities || []).includes(ty)) {
        /* 2026-10-02 用户第 23 项：**易伤**（5e：伤害翻倍）——原来这一档根本没实现（连字段都没进库）。 */
        dmg = dmg * 2;
        this._log(target.name + ' 对' + ty + '伤害**易伤**：' + damage + ' → ' + dmg);
      } else if ((target.resistances || []).includes(ty) && (!PHYSICAL_TYPES.includes(ty) || !opts.magical)) {
        dmg = Math.ceil(dmg / 2);
        halvedOnce = true;
        this._log(target.name + ' 对' + ty + '伤害有抗性：' + damage + ' → ' + dmg);
      }
      /* 山丘符文（2026-09-22 P6 符文骑士 TCE）：激活后 1 分钟内获得钝击/穿刺/挥砍抗性——
         与"怪物抗性"同一减半口径（`halvedOnce` 去重，避免与怒火/熊之精魄叠成两次减半）。 */
      if (!halvedOnce && PHYSICAL_TYPES.includes(ty) && dmg > 0 &&
        target.effects && target.effects.some(e => (e.tags || []).includes('rune-hill'))) {
        dmg = Math.ceil(dmg / 2);
        halvedOnce = true;
        this._log(target.name + ' 的「山丘符文」抗性（' + ty + '）：' + damage + ' → ' + dmg);
      }
    }
    // 睡眠术（2026-08-23）：睡着的目标受伤即醒（睡眠效果移除）
    if (dmg > 0 && target.effects && target.effects.some(e => e.id === 'sleeping')) {
      this.removeEffect(target, 'sleeping');
      this._log(target.name + ' 被攻击惊醒！');
    }
    // 减伤（2026-08-23 C 档简化）：石肤术/防护能量伤害（half-dmg tag）→ 所受伤害减半
    if (dmg > 0 && target.effects && target.effects.some(e => (e.tags || []).includes('half-dmg'))) {
      dmg = Math.ceil(dmg / 2);
      this._log(target.name + ' 的减伤效果生效：' + damage + ' → ' + dmg);
    }
    // 图腾武士·熊之精魄（2026-08-24 子职业）：狂暴中伤害减半（原型简化：全伤害类型）
    // ⚠ 若上面的**狂暴抗性**已经为物理伤害减过半（`halvedOnce`），这里**跳过**——否则物理伤害会被减两次
    if (dmg > 0 && !halvedOnce && target.subclass === 'totem-warrior' && raging) {
      dmg = Math.ceil(dmg / 2);
      this._log(target.name + ' 熊之精魄减伤（图腾武士）：' + damage + ' → ' + dmg);
    }
    /* 2026-10-06 H-4 **P1（1.2 固定减伤）**：目标身上的 `e.dr = { amount, decays, vsTags }`。
       口径（用户 2026-10-05 拍板）：**多来源取最大、不叠加**；`decays` 每次实际减免 -1；减到 0 移除该效果。
       `vsTags` 存的是**伤害类型**（模型 OPT.dmgType），命中不了整条跳过。 */
    if (dmg > 0 && target.effects && target.effects.length) {
      let pick = null;
      target.effects.forEach(e => {
        const d = e && e.dr;
        if (!d || !(d.amount > 0)) return;
        if (opts && opts.type && Array.isArray(d.vsTags) && d.vsTags.length && d.vsTags.indexOf(opts.type) < 0) return;
        if (!pick || d.amount > pick.amount) pick = { amount: d.amount, e: e };
      });
      if (pick) {
        const cut = Math.min(dmg, pick.amount);
        dmg -= cut;
        this._log(target.name + ' 的固定减伤生效：' + damage + ' → ' + dmg + '（减 ' + cut + '）');
        if (pick.e.dr.decays) {
          pick.e.dr.amount -= 1;
          if (pick.e.dr.amount <= 0) this.removeEffect(target, pick.e.id);
        }
      }
    }
    // 专注豁免 DC 基准：减伤后、临时生命吸收前的实际受伤害（2026-09-07——官方：伤害打到临时生命也算受伤）
    const dealtDmg = dmg;
    /* H-4 P1（1.7）：受到伤害型触发（`noTrigger` 防止触发伤害再触发自己） */
    if (dealtDmg > 0 && !(opts && opts.noTrigger)) this._fireTriggers(target, 'takeDamage', { type: (opts && opts.type) || null });
    if (target.tempHp > 0) {
      const absorb = Math.min(target.tempHp, dmg);
      target.tempHp -= absorb;
      dmg -= absorb;
      if (absorb > 0) this._log(target.name + ' 临时生命吸收 ' + absorb + ' 点（剩余 ' + target.tempHp + '）');
    }
    target.hp -= dmg;
    // 2026-09-10 god 指令（cheat 1 前提）：全队玩家角色 HP 钳制 ≥1——在倒地/死亡判定之前，
    // 避免误触发死亡豁免；由 battle.js startBattle/指令同步 core.godMode
    if (this.godMode && target.isPlayer && target.hp < 1) target.hp = 1;
    // 2026-09-11 用户实测修复：系结/守护之链共享**先于**倒地/死亡判定（及防死结界 return）结算——
    // 一方被 AOE 打死，它的那份伤害仍要传给另一端；原实现放在判定之后 → 目标一死链即判无效 → 另一端不受伤。
    // 回环由 _shareWith 的 _sharing 标记拦（只传一次，不 A→B→A 循环）
    if (dealtDmg > 0) this._shareWith(target, dealtDmg, 'damage');
    /* 坚韧狂暴（2026-09-21 野蛮人 L11，官方）：狂暴状态下 HP 降至 0 但未直接死亡时，
       可进行一次 **DC 10 的体质豁免**——成功则改为 HP 降至 1。**每再用一次 DC +5**，短休或长休后重置为 10。
       ⚠ 与"防死结界"同一落点（都在倒地判定之前）；副作用：DC 递增的计数记在 `target.rageSaveDC`。 */
    if (target.hp <= 0 && !target.isDown && !target.isDead && !target.summoned &&
        target.relentlessRage && target.effects && target.effects.some(e => (e.tags || []).includes('raging'))) {
      const dc = target.rageSaveDC || 10;
      const roll = this._dice.roll(20) + this._mod(target.con || 10);
      if (roll >= dc) {
        target.hp = 1;
        target.rageSaveDC = dc + 5;
        this._log('💪 坚韧狂暴：' + target.name + ' 体质豁免 ' + roll + ' ≥ DC ' + dc + '——HP 保留 1，继续战斗！（下次 DC ' + (dc + 5) + '）');
        this._fire(this._listeners.combatantChanged, target);
        this._concCheckOnDamage(target, dealtDmg, false, false);
        return { downed: false, died: false };
      }
      target.rageSaveDC = dc + 5;
      this._log('坚韧狂暴：' + target.name + ' 体质豁免 ' + roll + ' < DC ' + dc + '——未能撑住');
    }
    // 防死结界（2026-08-23 C 档简化）：HP ≤ 0 且未倒地/未死亡 → 抵消为 1 HP，消耗效果
    if (target.hp <= 0 && !target.isDown && !target.isDead && !target.summoned) {
      const ward = (target.effects || []).find(e => e.id === 'death-ward');
      if (ward) {
        target.hp = 1;
        target.effects = target.effects.filter(e => e !== ward);
        this._log(target.name + ' 的防死结界生效——免于倒地（HP 保留 1）');
        this._fire(this._listeners.combatantChanged, target);
        this._concCheckOnDamage(target, dealtDmg, false, false);   // 防死结界抵消致死伤害：仍算受伤 → 正常豁免
        return { downed: false, died: false };
      }
    }
    /* 守护馈赠（2026-09-21 P3 魔能祈唤，书之魔契 XPHB L9）："名字在影之书那一页上的生物 HP 降为 0
       但未立刻死亡 → 生命值魔法地变为 1"。**触发一次后直至长休**没有任何生物能再次触发。
       ⚠ 与"防死结界"同一落点（都在倒地判定之前）；"名单上限 = 魅力调整值/手动消除名字"未建模
         （原型按"本人享有该祈唤"处理，见 data.js desc）。 */
    if (target.hp <= 0 && !target.isDown && !target.isDead && !target.summoned &&
        target.invMech && target.invMech.deathWard && !target.invDeathUsed) {
      target.hp = 1;
      target.invDeathUsed = true;
      this._log('🛡 守护馈赠（魔能祈唤）：' + target.name + ' 的名字在影之书上——HP 归 0 改为保留 1（长休前不再触发）');
      this._fire(this._listeners.combatantChanged, target);
      this._concCheckOnDamage(target, dealtDmg, false, false);
      return { downed: false, died: false };
    }
    /* 2026-10-06 真机⑮（用户口径 · 荒野形态）：形态 = **一管独立的血** —— 打空它**不倒地、不死亡**，
       而是优先**变回原形**（原形血量在变身那一刻已记进 `formPool.restoreHp`，由视图层读回）。
       ⚠ 放在倒地/死亡判定**之前**（与防死结界/坚韧狂暴同一落点），且**只在有形态池时**生效
         ⇒ 官方数据零影响（没有任何官方单位带 `formPool`）。 */
    if (target.hp <= 0 && !target.isDead && target.formPool) {
      target.hp = 0;
      target.formBroken = true;
      this._log('🐾 ' + target.name + ' 的野兽形态被打散——变回原形');
      this._fire(this._listeners.combatantChanged, target);   // 视图层据此还原外观与血量（revertBrokenForms）
      this._concCheckOnDamage(target, dealtDmg, false, false);
      return { downed: false, died: false, formBroken: true };
    }
    let downed = false, died = false;
    if (target.isDown) {
      /* 2026-10-20 用户第 4 条（真机：「非致命开关打开后，打已经打到的单位，会一直保持 1 滴血，
         而不是变成 0 滴血」）——非致命打晕的 NPC（`npcDown`）**不是玩家**：它没有死亡豁免，
         再挨打却走 `_resolveDeathSave` ⇒ 血永远钉在 1，看起来"打不死"。
         口径（用户拍板：补刀要能打死）：**对已打晕的人再造成伤害 = 补刀** ⇒ HP 归 0、当场死亡。
         只动 `npcDown`（非致命专属标记）：玩家倒地仍按死亡豁免，怪物本来就直接死。 */
      /* 2026-10-21 用户真机（「魔法类攻击会直接杀死目标（反正测试时魔法飞弹会）」）——
         **同一动作的后续段不算补刀**：魔法飞弹 3 发是同一次施法，第 1 发把人打晕（HP 1 + npcDown）后，
         第 2、3 发仍走 _dealDamage（伤害照样结算、抗性/免疫照旧），但**不再把已打晕的人变成死亡**。
         隔一次新动作（下一次 performAttack / performSkill，或直接调 _dealDamage）才算补刀——
         2026-10-20 用户第 4 条的口径（「打已经打到的单位要能打死」）不受影响。 */
      const sameBurst = this._inBurst() && target.npcDownBurst === this._burstId;
      if (target.npcDown && sameBurst) {
        target.hp = 1;   // 非致命打晕的 HP 口径恒为 1（同批后续发数不再扣血，也不重复结算死亡）
        this._log('⚖ ' + target.name + ' 已被打晕（非致命）——同一动作的后续伤害不再补刀（HP 保持 1）');
        this._fire(this._listeners.combatantChanged, target);
        return { downed: false, died: false };
      }
      if (target.npcDown) {
        target.hp = 0;
        target.isDead = true;
        target.isDown = false;
        target.npcDown = false;
        target.npcDownBurst = 0;
        died = true;
        this._log('⚖ ' + (attacker ? attacker.name : '有人') + ' 对已打晕的 ' + target.name +
          ' 补了一击（HP ' + oldHp + ' → 0）——' + target.name + ' 死亡');
        this._fireKey({ type: 'kill', attacker, target, skill, via: 'coup-de-grace', nonLethal: true });
      } else {
        // 伤害命中倒地者：掷死亡豁免（同受击规则）
        this._log(target.name + ' 受到 ' + dmg + ' 点伤害（HP ' + oldHp + ' → ' + target.hp + '）');
        this._resolveDeathSave(target);
        died = target.isDead;
      }
    } else if (target.hp <= 0) {
      this._log(target.name + ' 受到 ' + dmg + ' 点伤害（HP ' + oldHp + ' → ' + target.hp + '）');
      if (target.isPlayer && !target.summoned) {
        target.isDown = true; target.deathSaveSuccess = 0; target.deathSaveFail = 0; downed = true;
        this._log(target.name + ' 倒地！');
        this._fireKey({ type: 'down', target, attacker, skill });   // 2026-08-31 关键事件：倒地
      } else {
        /* 2026-09-29 `gr173` 用户：**非致命开关**（团队被动，BG3 式：一人开全队生效）——开启时任何队员
           都打不死"人"（`person`），只打晕：**HP 保留 1 + 濒死**；怪物/召唤物不受影响（用户：「怪物没有」）。
           濒死单位不再具备行动能力，`_checkCombatEnd` / `_nextAliveIndex` 都按"已退出战斗"处理。 */
        if (this.nonLethal && target.person && !target.summoned) {
          target.hp = 1;
          target.isDown = true;
          target.npcDown = true;
          target.npcDownBurst = this._burstId;   // 2026-10-21：记下是哪一批动作打晕的（同批后续段不补刀）
          downed = true;
          this._log('⚖ ' + (attacker ? attacker.name : '有人') + ' 手下留情（非致命）——' +
            target.name + ' 只有 1 点生命值，濒临死亡');
          this._fireKey({ type: 'down', target, attacker, skill, nonLethal: true });   // gr177：战报/DM 文本要能区分
        } else {
          // 召唤物/怪物：生命归零直接死亡（召唤物不倒地、不被搀扶——直接消失）
          target.isDead = true; died = true; this._log(target.name + ' 死亡！');
          this._fireKey({ type: 'kill', attacker, target, skill, via: source });   // 2026-08-31 关键事件：杀死（via = 环境/dot 来源归因）
        }
      }
    } else {
      this._log(target.name + ' 受到 ' + dmg + ' 点伤害（HP ' + oldHp + ' → ' + target.hp + '）');
    }
    // 专注受击（2026-09-07 5e 官方）：任何来源伤害（攻击/豁免法术/环境/持续）→ 专注者体质豁免；
    // 本击倒地/死亡直接中断（昏迷失能——官方失能即失专注），无需豁免
    this._concCheckOnDamage(target, dealtDmg, downed, died);
    // 2026-09-11 用户：连接方倒下/死亡 → 立即断链（本次伤害已在判定前完成共享；此后不再接收/传递）
    if ((downed || died) && this._links.length) {
      this._links.filter(l => l.aId === target.id || l.bId === target.id).slice().forEach(l => this._dropLink(l, '连接方倒下'));
    }
    // 击杀挂钩（2026-08-24 子职业）：异界主君·杀戮汲取（击杀获得临时生命）/ 死灵学派·死神镰刀（法术击杀回血）
    if (died && attacker && attacker.isAlive) {
      if (attacker.subclass === 'fiend') {
        const amt = Math.max(1, this._mod(attacker.cha || 10) + (attacker.level || 1));
        attacker.tempHp = (attacker.tempHp || 0) + amt;
        this._log(attacker.name + ' 击杀汲取（异界主君）：获得 ' + amt + ' 点临时生命');
        this._fire(this._listeners.combatantChanged, attacker);
      }
      if (attacker.subclass === 'necromancy' && skill && skill.level >= 1) {
        const amt = 2 * skill.level;
        attacker.hp = Math.min(attacker.maxHp, attacker.hp + amt);
        this._log(attacker.name + ' 死神镰刀（死灵学派）：法术击杀恢复 ' + amt + ' 点生命');
        this._fire(this._listeners.combatantChanged, attacker);
      }
    }
    this._fire(this._listeners.combatantChanged, target);
    this._checkCombatEnd();
    return { downed, died };
  }
  /** 回合开始效果结算：dot 掉血 → regen 回临时生命 → duration 递减 → 到期移除（在 _startTurn 调用） */
  _tickEffects(c) {
    if (!c || c.isDead || !c.effects.length) return;
    (c.effects.slice()).forEach(e => {
      /* 2026-09-24 用户第 6 项：**永久效果**（战役长期祝福）——回合推进不递减、永不到期移除；
         只有显式 `removeEffect` 才没。`duration:-1` 是配套约定（0 会被当"到期"删掉）。 */
      if (e.permanent) return;
      if (e.tags.includes('dot') && e.dice && c.isAlive) {
        const m = String(e.dice).match(/^(\d+)d(\d+)$/);
        const dmg = this._dice.roll(m ? +m[2] : 4);
        this._log(c.name + ' 因「' + e.name + '」受到 ' + dmg + ' 点伤害');
        // 2026-08-31 归因：效果 casterId → 施法者（dot 击杀关键事件有来源；无施法者 = 环境）
        const dotCaster = e.casterId ? this._combatants.find(x => x.id === e.casterId) : null;
        this.applyEnvDamage(c, dmg, e.name, dotCaster || undefined);
      }
      if (e.regen && c.isAlive) {
        c.tempHp = (c.tempHp || 0) + e.regen;
        this._log(c.name + ' 因「' + e.name + '」获得 ' + e.regen + ' 点临时生命（共 ' + c.tempHp + '）');
        this._fire(this._listeners.combatantChanged, c);
      }
      if (e.duration > 0) e.duration--;
    });
    // 到期移除（dot 已结算后）
    c.effects.slice().forEach(e => { if (e.duration === 0) this.removeEffect(c, e.id); });
    this._fire(this._listeners.combatantChanged, c);
  }

  onLog(fn) { this._listeners.log.push(fn); }
  onTurnStarted(fn) { this._listeners.turnStarted.push(fn); }
  onAttackResolved(fn) { this._listeners.attackResolved.push(fn); }
  onCombatantChanged(fn) { this._listeners.combatantChanged.push(fn); }
  onCombatEnded(fn) { this._listeners.combatEnded.push(fn); }
  onSkillResolved(fn) { this._listeners.skillResolved.push(fn); }
  onConcentrationBroken(fn) { this._listeners.concentrationBroken.push(fn); }
  /** 2026-08-31 战斗关键事件（杀死/救活/倒地/死亡豁免）——视图层汇总 LLM 摘要用 */
  onKeyEvent(fn) { this._listeners.keyEvent.push(fn); }

  _fire(list, arg) { list.forEach(fn => fn(arg)); }
  _log(line) { this._fire(this._listeners.log, line); }
  _fireKey(evt) { this._fire(this._listeners.keyEvent, evt); }

  /**
   * 战斗中途插入单位（召唤物等，2026-08-22）：
   * 插入指定索引并同步修正 _actorIndex——数组中间插入会破坏轮转布局（索引错位 → 回合卡死），
   * 插在当前位置或之前时当前行动者索引后移一位。
   */
  insertCombatant(c, index) {
    if (this.phase === TurnPhase.NotStarted) { this._combatants.push(c); return; }
    const i = Math.max(0, Math.min(index == null ? this._combatants.length : index, this._combatants.length));
    this._combatants.splice(i, 0, c);
    if (i <= this._actorIndex) this._actorIndex++;
    this._fire(this._listeners.combatantChanged, c);
  }

  /** 按给定次序开始战斗，第一个单位立即开始回合。 */
  startCombat(order) {
    if (this.phase !== TurnPhase.NotStarted) return;
    if (!order || order.length === 0) throw new Error('战斗至少需要一名单位');

    this._combatants.length = 0;
    this._combatants.push(...order);
    this._actorIndex = 0;

    this._log('—— 战斗开始：' + order.map(c => c.name).join('、') + ' ——');
    // 超凡入圣（2026-09-21 武僧 L20，官方：掷先攻时若已无气点，则恢复 4 点）——每场战斗一次
    order.forEach(c => {
      if (!c.perfectSelf || (c.ki || 0) > 0) return;
      c.ki = Math.min(c.kiMax || 4, 4);
      this._log(c.name + ' 的「超凡入圣」：先攻时无气点——恢复 ' + c.ki + ' 点气');
      this._fire(this._listeners.combatantChanged, c);
    });
    this._startTurn();
  }

  /**
   * 一次攻击检定 + 伤害结算，之后推进回合。
   * advantage: 1=优势（掷两次取大）、-1=劣势（取小）、0=正常（默认）。
   * opts.reaction = 目标反应（视图层询问后的选择，如 { id: 'shield' }，null 不反应）。
   * 校验（当前行动者/未倒地/目标存活）内聚于此。
   */
  /* 2026-10-21：**一次动作 = 一个伤害突发批次**。入口只负责开/关批次，真正的结算留在 _performAttack。
     为什么不在 _dealDamage 里自己判：「同一次施法里的第 2 发」和「下一次攻击」在 _dealDamage 眼里长得一模一样，
     只有 performSkill / performAttack 这一层才知道边界在哪。 */
  performAttack(attacker, target, advantage, opts) {
    this._beginBurst();
    try { return this._performAttack(attacker, target, advantage, opts); }
    finally { this._endBurst(); }
  }
  _beginBurst() {
    this._burstSeq = (this._burstSeq || 0) + 1;
    this._burstStack = this._burstStack || [];
    this._burstStack.push(this._burstId || 0);
    this._burstId = this._burstSeq;
  }
  _endBurst() {
    this._burstId = (this._burstStack && this._burstStack.length) ? this._burstStack.pop() : 0;
  }
  _inBurst() { return !!(this._burstStack && this._burstStack.length); }

  _performAttack(attacker, target, advantage, opts) {
    advantage = advantage || 0;
    if (this.phase === TurnPhase.NotStarted || this.phase === TurnPhase.CombatEnded) return;
    if (attacker !== this.currentActor || !attacker.isAlive || attacker.isDown) return;
    if (!target || !target.isAlive) return;
    if (this._inactive(attacker)) { this._log(attacker.name + ' 无法行动（' + ((OD.blockedReason && OD.blockedReason(attacker, 'inactive')) || '失能') + '）'); return; }
    /* 2026-10-02 用户第 12 项（真机：「多重攻击不能打多个目标，是在同一个目标身上打」）——
       ① `opts.segments`：**这次只打几段**（默认全打，行为与从前一模一样）；
       ② 分段的攻击可以"接力"：上一段没打完就还能再点一次（换目标也行），段数用完才真正结束动作
          （5e Multiattack 原文：可以打同一个目标，也可以在攻击之间移动/换目标）。 */
    const total = this.attacksLeftOf(attacker);
    const split = !!(opts && opts.segments);
    /* 2026-10-13（AI 覆盖面第 2 项：传奇动作）：`opts.free` = 这次攻击**不占本回合动作**——
       它花的是自己的资源（传奇动作池由调用方 `useLegendary` 扣点）。
       ⚠ 不写这个入口的话，怪物"动作用完再打传奇动作"会被动作闸门直接挡掉（实测：池扣了、伤害没出）。 */
    const free = !!(opts && opts.free);
    const carry = (split && this._multiLeft && this._multiLeft.actor === attacker.id) ? this._multiLeft.left : 0;
    if (!carry && !free) {
      if (this._actionUsed) { this._log(attacker.name + ' 的动作已用过（每回合一次）'); return; }
      this._actionUsed = true;
    }
    // 多重攻击（2026-08-25 怪物 Multiattack / 高段玩家）：一次动作内 N 次独立攻击检定（5e 规则），
    // 每段独立命中/伤害/日志；目标死亡则后续段跳过
    const hits = Math.max(1, Math.min(carry || total, (opts && opts.segments) || 999));
    let last = null, done = 0;
    for (let i = 0; i < hits; i++) {
      if (!target.isAlive) { this._log(target.name + ' 已倒下，剩余攻击段中止'); break; }
      last = this._resolveAttack(attacker, target, advantage, null, false, opts);
      done++;
      if (hits > 1 && last && last.hit) this._log('— ' + attacker.name + ' 多重攻击第 ' + (i + 1) + ' 段命中');
    }
    if (split) {
      const left = (carry || total) - done;
      this._multiLeft = left > 0 ? { actor: attacker.id, left: left } : null;
    }
    /* 2026-10-06 H-4 P1（1.7 补时机）：`attack`（自己出手时）—— 攻击结算完触发一次；
       多段攻击每段都会走到这里，作者用 `oncePerRound` 控制频率（防「打三下触发三次」）。 */
    this._fireTriggers(attacker, 'attack');
    if (!(opts && opts.noAutoEnd) && !(split && this._multiLeft)) this._afterAction();   // 2026-09-01 noAutoEnd：AI 攻击后先走位再推进（同 performSkill）
    return last;   // 返回最后一段结果（视图层/测试断言用）
  }

  /**
   * 借机攻击（2026-08-23）：单位离开敌人 5 尺触及范围时触发——攻击者做一次近战攻击（用其武器骰）。
   * 不走 currentActor 校验（可发生在任何人的回合）；不消耗动作/附赠槽；
   * 时机与"借机者 oppReady 状态（自己回合开始恢复）/撤离免疫"由视图层判定。
   */
  makeOpportunityAttack(attacker, target) {
    if (!attacker || !target || !attacker.isAlive || attacker.isDown || target.isDead || target.isDown) return null;
    if (this._inactive(attacker)) return null;   // 2026-08-31 失能（震慑/麻痹/睡眠等）不能借机（视图层已过滤，核心双保险）
    /* 警戒（2026-09-22 P5 战技「警戒」）：本回合挂了 `brace-maneuver` 标记 ⇒ 这次借机攻击命中后额外 +1d8，
       标记用掉即消耗（与"一回合一次"同口径：标记 duration=1，回合开始自然过期）。 */
    const brace = (attacker.effects || []).find(e => (e.tags || []).includes('brace-maneuver'));
    const r = this._resolveAttack(attacker, target, 0, null, false, {});
    this._log(attacker.name + ' 发动借机攻击！');
    if (brace) {
      this.removeEffect(attacker, brace.id);
      if (r && r.hit) {
        const bd = this._dice.roll(8);
        this._log('警戒：借机攻击命中额外造成 ' + bd + ' 点伤害');
        this._dealDamage(target, bd, '警戒', attacker, null);
      }
    }
    return r;
  }
  /** 2026-09-02 借机时以法术替代近战（战地施法者式：如电爪施法借机——反应面板选择后调用）：
      与 makeOpportunityAttack 同语义（不走 currentActor/动作槽），用技能自身攻击检定与伤害骰结算 */
  opportunitySpellAttack(attacker, target, skill) {
    if (!attacker || !target || !skill || !attacker.isAlive || attacker.isDown || target.isDead || target.isDown) return null;
    if (this._inactive(attacker)) return null;
    const r = this._resolveAttack(attacker, target, skill.advantage || 0, skill, !!skill.autoHit, {});
    this._log(attacker.name + ' 以「' + skill.name + '」发动借机攻击！');
    return r;
  }
  /** 2026-09-02 炼狱叱喝（被命中后反应反击）：消耗反应并结算技能——
      豁免型（官方 2d10 敏捷豁免减半）走 _resolveSave；无豁免的按技能骰直伤。
      （视图层在攻击命中结算后询问；幂等防御：反应已用/双方状态异常即拒绝）
      ⚠ 2026-10-06 真机（用户：「炼狱呵斥没有声音，也没有动效」）：本方法**返回结算结果对象**
      （豁免路径 = _resolveSave 的返回值；直伤路径 = 自己拼一份同形状的）。原因：这条路径
      **不经过 skillResolved / castSkill**，视图层的 animateSkill 从来不会被调用 ⇒ 表现全无。
      返回值仍可直接当布尔用（成功 = 真值，被拒 = false），老调用点语义不变。 */
  retaliateHellish(defender, attacker, skill) {
    if (!defender || !attacker || !defender.isAlive || defender.isDown || !attacker.isAlive || attacker.isDown) return false;
    if (this.reactionUsed) return false;
    if (!this.useReaction()) return false;
    if (skill.save) {
      // 目标=攻击者（豁免失败 2d10 火焰，成功减半）
      return this._resolveSave(defender, attacker, skill.save, skill) || true;
    }
    const sides = skill.damageDiceSides || 10, cnt = skill.damageCount || 1;
    let dmg = skill.damageBonus || 0;
    for (let i = 0; i < cnt; i++) dmg += this._dice.roll(sides);
    this._log('🔥 ' + defender.name + ' 释放「' + skill.name + '」反击 ' + attacker.name + '：受到 ' + dmg + ' 点火焰伤害');
    this._dealDamage(attacker, dmg, skill.name, defender, skill);
    return { attacker: defender, target: attacker, hit: true, saved: false, saveRoll: null, damage: dmg, save: null };
  }

  /** 协助动作：把倒地者拉起到 1 HP（消耗本回合动作）。 */
  helpAlly(helper, downed) {
    if (this.phase === TurnPhase.NotStarted || this.phase === TurnPhase.CombatEnded) return;
    if (helper !== this.currentActor || !helper.isAlive || helper.isDown) return;
    if (!downed || !downed.isDown) return;
    if (this._actionUsed) { this._log(helper.name + ' 的动作已用过（每回合一次）'); return; }

    this._actionUsed = true;
    downed.hp = 1;
    downed.isDown = false;
    downed.isStable = false;
    downed.deathSaveSuccess = 0;
    downed.deathSaveFail = 0;
    this._log(helper.name + ' 协助拉起 ' + downed.name + '（HP 0 → 1）');
    this._fire(this._listeners.combatantChanged, downed);
    this._fireKey({ type: 'revive', caster: helper, target: downed, skill: null });   // 2026-08-31 关键事件：协助拉起
    this._afterAction(); // 拉起消耗动作
  }

  /**
   * 动作消耗后的回合推进（BG3 式回合模型，2026-08-21 定）：
   * - 玩家回合：动作后**不自动推进**——动作/附赠/移动可任意组合，点结束回合才推进
   *   （仅检查战斗是否已结束，避免"最后一名敌人被击杀后战斗不结束"）
   * - 敌方回合：动作后自动推进（AI 无组合需求）
   */
  _afterAction() {
    if (this.currentActor && !this.currentActor.isPlayer) { this._advanceTurn(); return; }
    this._checkCombatEnd();
  }

  /** 不做动作直接结束当前回合（玩家用）。 */
  endTurn() {
    if (this.phase !== TurnPhase.PlayerTurn || this.currentActor == null) return;
    this._advanceTurn();
  }

  /**
   * 技能/动作入口（BG3 式技能条，JS 原型扩展；performAttack 保留 = 默认武器攻击）。
   * skill = { id, name, category, target: 'unit'|'area'|'self', advantage: 1|-1|0,
   *           damageDiceSides, damageBonus, consume: 'action'|'bonus'|'ritual'|'reaction',
   *           heal, tempHp | tempHpDice+tempHpBonus, radius, save: {stat, dc, type, dice, diceWounded, radius}, applyEffects }
   * targets：unit= [目标]；area= 视图层算好的半径内单位列表（敌我均命中）；self/heal= [对象]（治疗自身传 [自己]）
   * opts.reaction = 目标反应（视图层询问后的选择，如 { id: 'shield' }，透传 _resolveAttack 结算）
   * 结算分支（按优先级）：
   * - heal/tempHp/tempHpDice：目标直接生效，不走攻击检定
   * - save + 有伤害骰（冰刃）：首目标攻击检定 + 全体豁免溅射（半径内单位由视图层并入 targets）
   * - save 纯豁免（亡者丧钟）：无攻击检定，逐目标豁免
   * - applyEffects 无伤害（猎人印记）：直接附加效果（标记），无检定
   * - 其余：逐目标攻击检定（技能级优势劣势）
   * 结束后 SkillResolved({attacker, skill, results})
   * 消耗：bonus 每回合一次（不推进回合）；action/ritual 消耗后推进回合；reaction 不占动作槽
   */
  performSkill(attacker, skill, targets, opts) {
    /* 2026-10-21：同一次施法的多段（魔法飞弹 3 发 / 灼热射线 3 道）共用**同一个伤害批次**——
       批次内不再把人打成死亡（见 _dealDamage 的 npcDown 分支）。 */
    this._beginBurst();
    try { return this._performSkill(attacker, skill, targets, opts); }
    finally { this._endBurst(); }
  }
  _performSkill(attacker, skill, targets, opts) {
    if (this.phase === TurnPhase.NotStarted || this.phase === TurnPhase.CombatEnded) return null;
    if (!skill || attacker !== this.currentActor || !attacker.isAlive || attacker.isDown) return null;
    /* 2026-10-06 H-4 **P1（1.5 条件免疫 / 只对满足者生效）**：`appliesTo` 不符合的目标**即使在场、在范围内**也不受影响。
       筛在这里（付费/检定之前）：被筛掉的写一行日志，绝不静默。判据见 `_appliesToOk`。
       ⚠ 单位侧读 `creatureType/size/race/cls/level/属性`｜`creatureTypes` 用的是模型 OPT.monTags 的中文标签，
         而怪物数据目前给的是 `tags` ⇒ **数据侧要不要把 tags 映到 creatureType 是 Phase 2 的事**（此处先按字段读）。 */
    if (skill.appliesTo && targets && targets.length) {
      /* 2026-10-06 **口径题① 拍板**（用户原话「照样受影响」，即字段字面「**或**豁免成功也生效」）：
         `attrRules[].orSave` 勾了 ⇒ 该条属性条件不满足的目标**不直接刷掉**，而是掷一次豁免：
         **成功 ⇒ 照样受影响**；失败 ⇒ 不受影响。（其它硬条件——生物类型/体型/种族/等级…——照旧一律刷掉。）
         ⚠ 掷骰放在这里、不放进 `_appliesToVerdict`：那个判据必须是**纯的、零随机**（它还当普通过滤用）。
         ⚠ 复用 `_resolveSave`（不带 dice/半伤）⇒ 回避/危机感应/抵抗术/麻痹… 全套豁免口径都在一处，不另写一套。 */
      const kept = [];
      targets.forEach(t => {
        if (!t) return;
        const v = this._appliesToVerdict(skill, t);
        if (v.ok) { kept.push(t); return; }
        if (v.orSave && v.orSave.length) {
          const sw = skill.save || {};
          const stat = sw.stat || 'wis';
          const dc = sw.dc != null ? sw.dc : (8 + CombatCore.profBonus(attacker.level || 1) + this._mod(attacker.wis || 10));
          const rs = this._resolveSave(attacker, t, { stat: stat, dc: dc }, skill);   // 只掷豁免、不结算伤害（没给 dice）
          const rule = v.orSave[0] || {};
          if (rs.saved) {
            this._log('「' + (skill.name || skill.id) + '」' + t.name + ' 的' + (STAT_NAME[stat] || stat) + '豁免成功——' +
              '按「' + (rule.key || '属性') + '条件不满足也可豁免」的口径**照样受影响**');
            kept.push(t);
          } else {
            this._log(t.name + ' 不符合「' + (skill.name || skill.id) + '」的生效条件（' + (v.why || '属性条件不符') + '），豁免也没过——不受影响');
          }
          return;
        }
        this._log((t && t.name) + ' 不符合「' + (skill.name || skill.id) + '」的生效条件——不受影响');
      });
      targets = kept;
    }
    // 升环施法（2026-08-22）：opts.ring = 施放环位——扣对应环位，伤害骰/多目标/召唤数量按 upcast 增加
    // 2026-09-02 契约魔法（邪术师）：法术自动按契约本环施放（如 5 级=3 环位、9 级=5 环位——
    // 槽位只存在该环一级；放 1 环法术也按 3/5 环结算（官方同环槽 + 自动升环））
    // 2026-09-07：契约本环 = pactRing（视图层按职业等级盖章，兼职不再误取 full 槽最高键；无 pactRing 回退取最高键）；
    //   秘法环法术（玄奥秘法 6-9 环）isArcanum → 按法术自身环结算（不走契约升环、不扣 spellSlots）
    const ring0 = (opts && opts.ring) || skill.level;
    let ring = ring0;
    const isArcanum = !!(skill.category === 'spell' && ring0 >= 6 && attacker.arcana && attacker.arcana[ring0] === skill.id);
    const isChainFam = !!(attacker && attacker.pactBoon === 'chain' && skill.id === 'find-familiar');   // 链之魔契：魔宠免费（魔法动作）
    if (!isArcanum && !isChainFam && attacker && attacker.pact && !attacker.unlimitedSpells &&
      (skill.category === 'spell') && !skill.scrollCast) {
      if (attacker.pactRing) ring = attacker.pactRing;
      else {
        const keys = Object.keys((attacker.spellSlotMax) || {}).map(Number).filter(k => k > 0);
        ring = keys.length ? Math.max(...keys) : ring0;
      }
    }
    /* 【2026-09-21 P2 超魔法】"**支付的环位**"与"**生效的环阶**"必须分两本账：
       孪生法术（2024 版）花 1 术法点把**有效环阶**提升一环，**不额外消耗法术位**。
       `payRing` = 真正要扣/要查的环位；`ring` = 折算升环效果用的有效环阶。
       ⚠ 超魔法必须在本行**之后**、升环折算**之前**结算（孪生要先把 ring 顶上去，升环块才会跟着算）。 */
    let payRing = ring;
    let mmCost = 0, mmNote = '';
    if (opts && opts.mm && opts.mm.length) {
      const mr = this._applyMetamagic(attacker, skill, targets, ring, opts);
      if (!mr) return null;                 // 校验失败（日志已在内部写全）——不扣任何资源、不消耗动作
      skill = mr.skill; ring = mr.ring; payRing = mr.payRing;
      /* ⚠ 术法点**不能在这里扣**：本行之后还有一串门控（沉默 / 法术位 / 失能 / 技能次数 / 动作已用），
         任何一处 `return null` 都会把点数白白吞掉（"动作已用还扣点"）。真正的扣点放在
         **所有门控通过之后**（见下方 `mmCost`）。 */
      mmCost = mr.cost; mmNote = mr.note;
    }
    if (ring !== skill.level && skill.upcast) {
      const d = ring - skill.level;
      skill = Object.assign({}, skill, {
        damageCount: (skill.damageCount || 1) + d * (skill.upcast.perDice || 0),
        multi: (skill.multi || 0) + d * (skill.upcast.perTarget || 0),
        tempHp: (skill.tempHp || 0) + d * (skill.upcast.perTempHp || 0),   // 艾嘉西斯之铠/援助术：+5/环（2026-08-24）
        summon: skill.summon ? Object.assign({}, skill.summon, {
          count: (skill.summon.count || 1) + d * (skill.upcast.perSummon || 0)
        }) : skill.summon,
        upcastRing: ring
      });
      // 2026-08-24 用户：豁免型（save.dice 字符串）升环骰数同步增加——此前只改 damageCount
      // （攻击/直伤型生效），字符串骰子升环无效（燃烧之手 3d6 升环仍 3d6）。
      // 睡眠术无需处理：其结算已按 ring 折算（+m[1] + up，见 sleepDice 分支）
      if (skill.save && skill.save.dice) {
        const sm = String(skill.save.dice).match(/^(\d+)d(\d+)([+-]\d+)?$/);
        if (sm) skill.save = Object.assign({}, skill.save, {
          dice: (+sm[1] + d * (skill.upcast.perDice || 0)) + 'd' + sm[2] + (sm[3] || '')
        });
        if (skill.save.diceWounded) {
          const wm = String(skill.save.diceWounded).match(/^(\d+)d(\d+)([+-]\d+)?$/);
          if (wm) skill.save = Object.assign({}, skill.save, {
            diceWounded: (+wm[1] + d * (skill.upcast.perDice || 0)) + 'd' + wm[2] + (wm[3] || '')
          });
        }
      }
      // tempHpDice 类（虚假生命 2d4+4）：升环每环 +perDice 个骰
      if (skill.tempHpDice) {
        const tm = String(skill.tempHpDice).match(/^(\d+)d(\d+)$/);
        if (tm) skill.tempHpDice = (+tm[1] + d * (skill.upcast.perDice || 0)) + 'd' + tm[2];
      }
      // 艾嘉西斯之铠：反伤随升环（原版反伤 = 临时生命值；原型固定 reflect → 升环同步 +5/环）
      if (skill.applyEffects && skill.applyEffects.some(ef => ef.reflect != null)) {
        skill.applyEffects = skill.applyEffects.map(ef => ef.reflect != null
          ? Object.assign({}, ef, { reflect: ef.reflect + d * (skill.upcast.perTempHp || 0) }) : ef);
      }
    }
    /* 2026-10-06 H-4 **P1（1.8 升环扩展）**：`perDuration` / `noConcentrationAt` / `alternateTypes`
       （`perDr` 已在 1.2 的施法侧后置挂载里做掉）。`upR` = 实际升了几环 —— 与引擎既有的 `d = ring - skill.level` 同口径。
       ⚠ `durationRounds` 是**投影型字段**（`derive()` 才把它撑进 `groundFx.duration` / `applyEffects[].duration`），
         所以 perDuration **直接改 applyEffects 的 duration**（那才是引擎读的）。 */
    const upR = Math.max(0, (ring || skill.level || 0) - (skill.level || 0));
    if (upR > 0 && skill.upcast) {
      if (skill.upcast.perDuration) {
        try {
          const map = typeof skill.upcast.perDuration === 'string' ? JSON.parse(skill.upcast.perDuration) : skill.upcast.perDuration;
          let best = null;
          Object.keys(map || {}).forEach(k => { const r = +k; if (r <= (ring || skill.level || 0) && (best == null || r > best)) best = r; });
          if (best != null && +map[best] > 0) {
            skill = Object.assign({}, skill, {
              applyEffects: (skill.applyEffects || []).map(ef => Object.assign({}, ef, { duration: +map[best] })),
              durationRounds: +map[best] });
            this._log('升环改时长：「' + (skill.name || skill.id) + '」⇒ ' + map[best] + ' 回合');
          }
        } catch (e) { /* JSON 坏掉不该打断战斗：忽略并继续（面板保存时已校验过一轮） */ }
      }
      if (skill.upcast.noConcentrationAt && (ring || 0) >= skill.upcast.noConcentrationAt && skill.concentration) {
        skill = Object.assign({}, skill, { concentration: false });
        this._log('「' + (skill.name || skill.id) + '」升到 ' + ring + ' 环：不再需要专注');
      }
      const alts = Array.isArray(skill.upcast.alternateTypes) ? skill.upcast.alternateTypes : [];
      if (alts.length) {
        const ty = alts[(upR - 1) % alts.length];
        skill = skill.save ? Object.assign({}, skill, { save: Object.assign({}, skill.save, { type: ty }) })
          : Object.assign({}, skill, { dmgType: ty });
        this._log('升环换伤害类型：「' + (skill.name || skill.id) + '」⇒ ' + ty);
      }
    }
    /* 2026-10-06 H-4 **P1（1.4 多段混合伤害）**：`damageParts = [{ dice, type }]` —— **每一段独立掷、独立结算**，
       各自吃抗性/免疫/易伤（这就是「一发里几种伤害类型」的表达方式，`multi` 只管「打几发」）。
       **口径（本轮定死）：附加段 = 在基础伤害之外**；想只走分段就把基础骰留空。
       ⚠ 「用分段**替换**基础骰」要等 1.1 把两处内联伤害计算抽成 `_rollDamageParts` 才能干净地做
         （现在两条分支对空骰都有 `|| 10` 兜底，硬把骰数清零反而会打出一颗 d10）。 */
    const dParts = Array.isArray(skill.damageParts) ? skill.damageParts.filter(p => p && p.dice) : [];
    /*（结算放在下面的「后置挂载」区，与 dr / suppressTags 同一处）*/
    /* 2026-10-06 H-4 **P1（1.3 逐轮递增）**：`escalation{perRound,max}` —— 伤害随**轮数**递增，累计**封顶 max**。
       走「改技能副本」这条既有路（与上面的升环投影同款）⇒ 普攻/技能两条伤害分支都自动生效。
       单位 = **固定伤害加值**：有伤害骰的走 `damageBonus`，豁免型走 `save.bonus`（两条路各自的口径）。 */
    /* 2026-10-06 真机②（用户：「逐轮递增是每回合自动伤害？还是要我去点？…检查一下回合数是不是计算错误」）：
       口径定死 —— **要你主动放，不是自动掉血**（自动掉血请用「效果与触发 → 事件触发 → 回合开始」，
       真机⑤那条「骨骼液化」就是它的样板）。这里只负责"放得越多越疼"。
       ⚠ 计数原先是**全局战斗轮数** `turnCount` ⇒ 进战斗第 6 轮才第一次放，首放直接吃满 +15，
         作者/玩家都看不出"第一次没有加成"。现在**锚定到该施法者第一次放本法术的轮数**：
         首放必 +0，之后每过一轮 +perRound，累计封顶 max（换人 / 换法术各自独立计数）。
       ⚠ 日志**每次施放都写**（含 +0）——否则玩家没法判断字段到底活着没有。 */
    if (skill.escalation && skill.escalation.perRound > 0) {
      const cap = skill.escalation.max != null ? skill.escalation.max : 999;
      const ekey = skill.id || skill.name || 'skill';
      attacker._escStart = attacker._escStart || {};
      if (attacker._escStart[ekey] == null) attacker._escStart[ekey] = this.turnCount || 1;
      const rounds = Math.max(0, (this.turnCount || 1) - attacker._escStart[ekey]);
      const add = Math.min(cap, rounds * skill.escalation.perRound);
      if (skill.save) skill = Object.assign({}, skill, { save: Object.assign({}, skill.save, { bonus: (skill.save.bonus || 0) + add }) });
      else skill = Object.assign({}, skill, { damageBonus: (skill.damageBonus || 0) + add });
      this._log('「' + (skill.name || skill.id) + '」逐轮递增：第 ' + (rounds + 1) + ' 轮 +' + add + ' 点伤害（首次施放起算）');
    }
    /* 四象宗法门（2026-09-22 P4，武僧）：这些法门的豁免 DC **不是静态数据**，而是
       **气豁免 DC = 8 + 感知调整值 + 熟练加值**（官方武僧气豁免 DC）——
       所以数据表只标 `save.dcFromKi`，在这里按施法者现算（与「震慑拳」同一条公式）。
       ⚠ 放在门控**之前**：DC 计算不是资源消耗，放后面会与 `skill.save` 分支的读取顺序打架。 */
    if (skill.save && skill.save.dcFromKi) {
      skill = Object.assign({}, skill, {
        save: Object.assign({}, skill.save, {
          dc: 8 + this._mod(attacker.wis || 10) + CombatCore.profBonus(attacker.level || 1)
        })
      });
    }
    // 沉默只禁施法类（法术/戏法/仪式），物理动作（近战/远程/投掷/副手）不受影响
    // 2026-09-21 P2 精妙法术：无法术成分 ⇒ **沉默中也能施法**（原型里 silence 就是"禁言语成分"的建模）
    const isSpell = skill.category === 'spell' || skill.category === 'cantrip' || skill.category === 'ritual';
    if (isSpell && this.hasTag(attacker, 'silenced')) {
      if (skill.mmSubtle) {
        this._log('精妙法术（超魔法）：' + attacker.name + ' 无需言语成分——沉默中照常施放「' + skill.name + '」');
      } else {
        this._log(attacker.name + ' 被沉默，无法施法！');
        return null;
      }
    }
    if (this._inactive(attacker)) {
      this._log(attacker.name + ' 无法行动（' + ((OD.blockedReason && OD.blockedReason(attacker, 'inactive')) || '失能') + '）');
      return null;
    }
    // 法术位：法术（category 'spell'，环级 ≥ 1）需对应环位（升环 = 施放环位）——耗尽/未达环级拒绝（不消耗动作）；
    // 戏法（level 0）与仪式不限；unlimitedSpells（莉娜测试）豁免；**卷轴释放 scrollCast 豁免**（2026-08-25：卷轴自带魔力，不查法术位）
    /* 2026-09-21 法师扫荡：两条「免法术位」通道（官方）——法术精通（L18）/ 招牌法术（L20）。
       ⚠ 必须在**法术位门控之前**判定：门控在"位已耗尽"时会先 `return null`，
         若把判定放到扣位那一段，免位通道**永远走不到**（本函数早退了）。
       ⚠ 只有 `payRing === skill.level`（= 最低环阶）才免费——升环是玩家自选，照查照扣。
       （2026-09-21 P2：判据从 `ring` 改为 `payRing`——孪生法术顶高的是**有效环阶**，不是支付环位。） */
    let freeCast = null;
    if (skill.category === 'spell' && payRing >= 1 && payRing === skill.level && !isArcanum &&
        !attacker.unlimitedSpells && !skill.scrollCast && !isChainFam) {
      const mast = attacker.spellMastery;
      if (mast && mast[skill.level] === skill.id) {
        freeCast = '法术精通';
      } else if (attacker.signatureSpells && attacker.signatureSpells.indexOf(skill.id) !== -1 &&
                 ((attacker.signatureLeft || {})[skill.id] || 0) > 0) {
        freeCast = '招牌法术';
      }
    }
    /* 2026-09-21 P3 魔能祈唤：`invFree` 的授予法术（"你可以随意施展 X 且无需消耗法术位"）**恒免法术位**
       ——不受"只有最低环阶才免费"的限制（官方就是随意施展），扣位分支与日志分支都读同一个 `freeCast`。
       `invFree` 由 `battle.js` 的 toCombatant 按 `OD.invocationGrants(p)` 盖章（grant.slot 为真时不盖）。 */
    if (skill.invFree && !attacker.unlimitedSpells && !skill.scrollCast) freeCast = '祈唤';
    if (skill.category === 'spell' && payRing >= 1 && !attacker.unlimitedSpells && !skill.scrollCast && !isChainFam && !freeCast) {
      if (isArcanum) {
        // 玄奥秘法：不查法术位——查「今日秘法」剩余（环内 1 次/长休）
        const aLeft = (attacker.arcanaLeft && attacker.arcanaLeft[payRing]) || 0;
        if (aLeft <= 0) {
          this._log(attacker.name + ' 的「' + skill.name + '」今日秘法已使用，长休后恢复');
          return null;
        }
      } else {
        const left = attacker.spellSlots[payRing] || 0;
        if (left <= 0) {
          this._log(attacker.name + ' 的 ' + payRing + ' 环法术位' + (attacker.spellSlots[payRing] == null ? '（未达到该环级）' : '已耗尽') +
            '，无法施放「' + skill.name + '」');
          return null;
        }
      }
    }
    // 独特动作充能/次数门控（2026-08-26 怪物吐息等）：未就绪/耗尽拒绝（不消耗动作）
    if (!this.skillUsable(attacker, skill)) {
      if (skill.recharge) this._log(attacker.name + ' 的「' + skill.name + '」充能中，无法使用');
      else this._log(attacker.name + ' 的「' + skill.name + '」已耗尽使用次数');
      return null;
    }
    // 战技（2026-08-26 战斗大师）：卓越骰驱动——动作/附赠 + 1 粒卓越骰（_performManeuver 内部自处理消耗）
    if (skill.maneuver) return this._performManeuver(attacker, skill, targets, opts);
    const consume = skill.consume || 'action';
    // 动作如潮（2026-09-16 用户确认口径）：官方**不消耗动作/附赠**（只是"本回合多一次动作"）——
    // 原实现挂在附赠上；现改为 consume 'free'，用"每回合一次"兜底（官方为每次短休一次）
    if (skill.actionSurge && this._surgeUsed) { this._log(attacker.name + ' 本回合已用过动作如潮'); return null; }
    // 动作如潮次数池（2026-09-21 战士扫荡）：只有盖章单位受限（asMax > 0）；耗尽则不消耗任何东西
    if (skill.actionSurge && attacker.asMax && !((attacker.asLeft || 0) > 0)) {
      this._log(attacker.name + ' 的动作如潮已用完（短休或长休恢复）');
      return null;
    }
    /* 2026-10-21 用户真机（武僧 L5 震慑拳）：**蓄势类（next-hit）同一施法者已有同 id 的那一层时不许再放**——
       原来可以无限点：每点花 1 点气，层数却不叠加（addEffect 同 id 只续时长）⇒ 纯亏气。
       拦在**扣任何资源之前**（与气点/卓越骰同口径：白扣是更糟的 bug）；视图层另有置灰（battle.js renderSkills）。
       ⚠ 只比同 id：炽焰斩/雷鸣斩/诱捕打击是不同 id 的蓄势，可以并存（一次命中各触发各的）。 */
    const dupCharge = (skill.applyEffects || []).find(ef => ef && ef.id &&
      (ef.tags || []).indexOf('next-hit') >= 0 &&
      (attacker.effects || []).some(e => e && e.id === ef.id));
    if (dupCharge) {
      this._log(attacker.name + ' 已经蓄势「' + (dupCharge.name || dupCharge.id) + '」——先打中一次再用（本次不消耗气/动作）');
      return null;
    }
    // 2026-09-16 武僧气点：先确认动作/附赠**可用**，再扣气——任何一步不满足都不得白扣气（与卓越骰同口径）
    if (consume === 'bonus') {
      if (this._bonusUsed) { this._log(attacker.name + ' 的附赠动作已用过（每回合一次）'); return null; }
    } else if (consume === 'action' || consume === 'ritual') {
      if (this._actionUsed) { this._log(attacker.name + ' 的动作已用过（每回合一次）'); return null; }
    }
    if (skill.kiCost && !this.spendKi(attacker, skill.kiCost)) return null;
    if (skill.inspCost && !this.spendInspiration(attacker)) return null;   // 诗人激励（2026-09-21）：与气点同口径，不足则不白扣动作
    if (skill.wsCost && !this.spendWildShape(attacker)) return null;       // 荒野形态（2026-09-21 德鲁伊）：同上
    // 游侠（2026-09-21）：TCE 熟练探险家的两条主动特性（各 = 熟练加值次 / 长休），同口径
    if (skill.nvCost && !this._spendRestPool(attacker, 'nv', skill.nvCost, '自然面纱')) return null;
    if (skill.tlCost && !this._spendRestPool(attacker, 'tl', skill.tlCost, '不知疲倦')) return null;
    if (skill.slCost && !this._spendRestPool(attacker, 'sl', skill.slCost, '幸运一击')) return null;   // 盗贼 L20
    // 牧师（2026-09-21）：引导神力（短休或长休恢复）/ 神圣干预（长休恢复）
    if (skill.cdCost && !this._spendRestPool(attacker, 'cd', skill.cdCost, '引导神力')) return null;
    if (skill.diCost && !this._spendRestPool(attacker, 'di', skill.diCost, '神圣干预')) return null;
    // 野蛮人（2026-09-21）：狂暴次数（长休恢复；L20 无限制 → `rageMax === Infinity` 时直接放行）
    if (skill.rageCost && !this._spendRestPool(attacker, 'rage', skill.rageCost, '狂暴')) return null;
    /* 超魔法：**所有门控都过了**才扣术法点（校验时已确认够用；这里只做防御性复查）。
       放在动作/附赠被提交（`_bonusUsed`/`_actionUsed`）**之前**——与气点/诗人激励/卓越骰同口径：
       任何资源不满足都不该留下"动作被吃掉但法术没放出来"的半截状态。 */
    if (mmCost > 0) {
      if ((attacker.sp || 0) < mmCost) {
        this._log(attacker.name + ' 的术法点不足（需 ' + mmCost + ' 点，剩 ' + (attacker.sp || 0) + '）');
        return null;
      }
      attacker.sp -= mmCost;
      this._log('✨ 超魔法：' + attacker.name + ' 为「' + skill.name + '」投入 ' + mmCost + ' 点术法点（剩 ' +
        attacker.sp + '/' + (attacker.spMax || attacker.sp) + '）——' + mmNote);
      this._fire(this._listeners.combatantChanged, attacker);
    }
    /* 魔能祈唤（2026-09-21 P3）：标了"**1 次/长休**（或短休）"的授予法术在这里扣次数——
       与气点/卓越骰/术法点同口径：**所有门控通过之后、动作提交之前**，不足则不消耗动作、不放法术。
       `invKey`/`invRest` 由 `battle.js` 按 `OD.invocationGrants(p)` 盖章（rest='will' 不盖这两项）。 */
    if (skill.invKey && skill.invRest && skill.invRest !== 'will') {
      if (!attacker.invLeft) attacker.invLeft = {};   // 手搓单位只盖了 invKey 时的兜底（视图层两者一起盖）
      const invLeft = (attacker.invLeft || {})[skill.invKey] || 0;
      if (invLeft <= 0) {
        this._log(attacker.name + ' 的「' + skill.name + '」已用过（' +
          (skill.invRest === 'short' ? '短休或长休' : '长休') + '后恢复）');
        return null;
      }
      attacker.invLeft[skill.invKey] = invLeft - 1;
      this._log('魔能祈唤：' + attacker.name + ' 施展「' + skill.name + '」（今日剩 ' + (invLeft - 1) + ' 次，' +
        (skill.invRest === 'short' ? '短休/长休' : '长休') + '恢复）');
      this._fire(this._listeners.combatantChanged, attacker);
    }
    /* 符文骑士符文（2026-09-22 P6 TCE）：每个符文的**激活**每短休/长休恢复 1 次（L15「符文大师」→ 2 次）。
       与魔能祈唤/气点同口径：**所有门控通过之后、动作提交之前**，不足则不消耗动作也不生效。
       `runeKey` 由 `battle.js` 按**已学符文 ∩ 已机械化**盖章（未盖章的单位 = 旧行为，不拦）。 */
    if (skill.runeKey) {
      if (!attacker.runeLeft) attacker.runeLeft = {};
      const rMax = attacker.runeMax || 1;
      const rLeft = (attacker.runeLeft[skill.runeKey] == null) ? rMax : attacker.runeLeft[skill.runeKey];
      if (rLeft <= 0) {
        this._log(attacker.name + ' 的「' + skill.name + '」已激活过（' + rMax + ' 次/短休，短休或长休后恢复）');
        return null;
      }
      attacker.runeLeft[skill.runeKey] = rLeft - 1;
      this._log('符文：' + attacker.name + ' 激活「' + skill.name + '」（剩 ' + (rLeft - 1) + '/' + rMax + ' 次，短休/长休恢复）');
      this._fire(this._listeners.combatantChanged, attacker);
    }
    if (consume === 'bonus') this._bonusUsed = true;
    else if (consume === 'action' || consume === 'ritual') this._actionUsed = true;
    // consume === 'reaction'：不占动作/附赠槽（反应槽在 _resolveAttack 结算时检查）
    // 动作如潮（2026-08-23 战士职业特性；2026-09-16 改口径）：不占动作/附赠——立即恢复一次动作
    if (skill.actionSurge) {
      this._surgeUsed = true;
      // 次数池（2026-09-21 战士扫荡）：只有**视图层盖过章**的单位才受限（asMax > 0）；
      // 未盖章 = 旧行为（不限次），保证手搓测试与旧存档不炸
      if (attacker.asMax) attacker.asLeft = Math.max(0, (attacker.asLeft || 0) - 1);
      this._actionUsed = false;
      this._log(attacker.name + ' 动作如潮——恢复一次动作！' + (attacker.asMax ? '（剩 ' + attacker.asLeft + '/' + attacker.asMax + ' 次）' : ''));
    }
    // 独特动作次数消耗（2026-08-26）：施放即计数（每场战斗限制——吐息类用 recharge 不限次）
    if (skill.uses) {
      const uk = attacker.id + '|' + skill.id;
      this._skillUses[uk] = (this._skillUses[uk] || 0) + 1;
    }
    // 专注法术：施放时打断已有旧专注（同一技能重放不打断——效果自然刷新）
    if (skill.concentration) this._breakConcentration(attacker, skill);
    // 消耗法术位（施放即扣，无论命中与否；升环扣施放环位；视图层监听 combatantChanged 刷新余位角标）
    // 2026-08-30 修：卷轴释放不耗法术位（scrollCast 豁免——原此处漏判，会偷扣施法者的环位）
    /* 2026-09-21 法师扫荡：两条「免法术位」通道（官方）——
       · 法术精通（L18）：所选 1 环/2 环法术，施展其**最低环阶**版本不耗法术位（升环施放照常扣位）
       · 招牌法术（L20）：所选 2 个 3 环法术各可免费施展**一次 3 环版本**；用掉后需短休/长休恢复
         （`signatureLeft` 由视图层盖章，`RestRules` 休整时回满）
       `freeCast` 在上方**法术位门控之前**已判定（同一条规则，两处共用同一变量）。 */
    if (freeCast === '招牌法术') attacker.signatureLeft[skill.id] = ((attacker.signatureLeft || {})[skill.id] || 1) - 1;
    if (skill.category === 'spell' && payRing >= 1 && !attacker.unlimitedSpells && !skill.scrollCast && !isChainFam && !freeCast) {
      if (isArcanum) {
        attacker.arcanaLeft[payRing] = (attacker.arcanaLeft[payRing] || 1) - 1;
      } else {
        attacker.spellSlots[payRing] = (attacker.spellSlots[payRing] || 1) - 1;
      }
      this._fire(this._listeners.combatantChanged, attacker);
    }
    if (freeCast) {
      if (freeCast === '祈唤') {
        this._log('魔能祈唤：' + attacker.name + ' 施展「' + skill.name + '」——**不消耗法术位**');
      } else {
        this._log((freeCast === '法术精通' ? '法术精通' : '招牌法术') + '：' + attacker.name + ' 施展「' + skill.name +
          '」不消耗法术位' + (freeCast === '招牌法术' ? '（剩 ' + ((attacker.signatureLeft || {})[skill.id] || 0) + ' 次，短休/长休恢复）' : ''));
      }
      this._fire(this._listeners.combatantChanged, attacker);
    }
    this._log(attacker.name + ' 使用「' + skill.name + '」' + (skill.recurringCast ? '（持续形态·不耗法术位）' : (payRing !== skill.level ? '（' + payRing + ' 环位升环施放）' : '')));
    /* ================= 2026-09-21 牧师扫荡：三条专用结算 =================
       ① 驱散不死生物（`turnUndead`）：30 尺内**不死生物**做感知豁免（DC = 牧师法术豁免 DC）——
          失败 → 恐慌；**CR ≤ `destroyUndeadCR` 者直接摧毁**（摧毁不死生物 L5+）。
          ⚠ 不做"必须远离/无法靠近"的行为建模（原型 AI 无此语义），只给恐慌（攻击劣势）。
          ⚠ **无 CR 的单位只被驱散、不摧毁**（`cr == null` 时跳过摧毁判定——避免"没有 CR 就当 CR 0 全灭"）。
       ② 神力掌控（TCE `harnessDivine`）：恢复一枚已耗法术位，环阶 ≤ ⌈熟练加值/2⌉；自动取可恢复范围内**最高**的一枚。
       ③ 神圣干预（`divineIntervention`）：d100 ≤ 牧师等级 → 神明回应（原型：全队回满 HP + 施法者法术位回满）；
          L20（`divineInterventionAuto`）跳过掷骰直接回应。 */
    if (skill.turnUndead) {
      const results = [];
      const dc = 8 + this._mod(attacker.wis || 10) + CombatCore.profBonus(attacker.level || 1) + (attacker.spellDcBonus || 0);
      // ⚠ 只打**不死生物**：视图层按 `radius` 传进来的是范围内全部单位，这里再按 `undead` 过滤
      //   （官方就是"不死生物才需要豁免"，非不死生物不受影响）
      const undeads = [];
      (targets || []).forEach(t => { if (t && t.isAlive && t.undead) undeads.push(t); });
      this._log('驱散不死生物：' + attacker.name + ' 展示圣徽——' + (undeads.length ? '范围内 ' + undeads.length + ' 个不死生物须做感知豁免' : '范围内没有不死生物'));
      undeads.forEach(t => {
        const roll = this._dice.roll(20) + this._mod(t.wis || 10);
        if (roll >= dc) {
          this._log(t.name + ' 感知豁免 ' + roll + ' ≥ DC ' + dc + '——抵抗住了驱散');
          results.push({ target: t, saved: true, saveRoll: roll, saveTotal: roll });
          return;
        }
        // 摧毁不死生物：CR 阈值（无 CR 不摧毁）
        // ⚠ 用 `OD.crNum`（唯一真源）——`parseFloat('1/4')` 会在 '/' 处截断得到 **1**，
        //   那样 CR 1/4 的骷髅反而通不过阈值判定（本轮踩过）
        const cr = (typeof OD.crNum === 'function') ? OD.crNum(t.cr) : (t.cr != null ? parseFloat(t.cr) || 0 : null);
        const thr = attacker.destroyUndeadCR;
        if (cr != null && thr != null && cr <= thr) {
          t.hp = 0;
          t.isDead = true;
          this._log('💀 摧毁不死生物：' + t.name + '（CR ' + t.cr + ' ≤ 阈值 ' + thr + '）被**立即摧毁**！');
          this._fireKey({ type: 'death', target: t, via: 'turn-undead' });
          results.push({ target: t, saved: false, destroyed: true, saveRoll: roll });
          return;
        }
        this.addEffect(t, { id: 'frightened', name: '驱散（恐慌）', tags: ['frightened', 'atk-dis'], duration: 2 });
        this._log(t.name + ' 感知豁免 ' + roll + ' < DC ' + dc + '——被**驱散**（恐慌 2 回合）');
        results.push({ target: t, saved: false, destroyed: false, saveRoll: roll });
      });
      this._fire(this._listeners.combatantChanged, attacker);
      return results;
    }
    if (skill.harnessDivine) {
      const cap = Math.ceil(CombatCore.profBonus(attacker.level || 1) / 2);
      let restored = 0;
      for (let r = cap; r >= 1; r--) {
        const max = (attacker.spellSlotMax || {})[r] || 0;
        const cur = (attacker.spellSlots || {})[r] || 0;
        if (max > cur) { attacker.spellSlots[r] = cur + 1; restored = r; break; }
      }
      if (restored) {
        this._log('神力掌控：' + attacker.name + ' 恢复 1 枚 **' + restored + ' 环**法术位（可恢复上限 ' + cap + ' 环）');
      } else {
        this._log('神力掌控：' + attacker.name + ' 没有可恢复的 ' + cap + ' 环及以下法术位（次数已消耗）');
      }
      this._fire(this._listeners.combatantChanged, attacker);
      return [{ target: attacker, harnessDivine: true, restoredRing: restored || 0 }];
    }
    if (skill.divineIntervention) {
      const lv = OD.classLevelOf ? OD.classLevelOf(attacker, 'cleric') || (attacker.level || 1) : (attacker.level || 1);
      const auto = attacker.divineInterventionAuto;
      const roll = auto ? 0 : this._dice.roll(100);
      const answered = auto || roll <= lv;
      this._log('神圣干预：' + attacker.name + ' 祈求神的协助——' + (auto ? '**L20 自动回应，无需掷骰**' : 'd100=' + roll + ' vs 牧师等级 ' + lv) +
        ' → ' + (answered ? '**神明回应了！**' : '神没有回应'));
      const results = [{ target: attacker, divineIntervention: true, roll, answered }];
      if (answered) {
        this.combatants.forEach(c => {
          if (!c.isAlive || c.summoned) return;
          c.hp = c.maxHp;
          if (c !== attacker && c.spellSlotMax) { /* 队友只回血 */ }
        });
        attacker.spellSlots = JSON.parse(JSON.stringify(attacker.spellSlotMax || {}));
        this._log('✨ 神力涌动：全队生命值回满，' + attacker.name + ' 的法术位全部恢复');
        this.combatants.forEach(c => this._fire(this._listeners.combatantChanged, c));
      }
      return results;
    }
    // 心如止水（2026-09-21 武僧 L7，官方：动作结束自身的魅惑或恐慌）：`clearFx` = 要移除的效果 id 列表
    if (skill.clearFx && skill.clearFx.length) {
      const gone = [];
      skill.clearFx.forEach(id => {
        if ((attacker.effects || []).some(e => e.id === id)) { this.removeEffect(attacker, id); gone.push(id); }
      });
      this._log(attacker.name + ' 的心如止水：' + (gone.length ? '已结束 ' + gone.join('/') : '当前没有可结束的魅惑/恐慌状态'));
      this._fire(this._listeners.combatantChanged, attacker);
      return [];   // 无伤害/无目标，动作已在上面扣掉
    }
    // 防护学派·奥术守卫（2026-08-24 子职业）：施放 1+ 环法术后获得 2×环阶临时生命（简化结界吸收）
    if (attacker.subclass === 'abjuration' && skill.category === 'spell' && ring >= 1) {
      const wd = 2 * ring;
      attacker.tempHp = (attacker.tempHp || 0) + wd;
      this._log(attacker.name + ' 奥术守卫（防护学派）：获得 ' + wd + ' 点临时生命');
      this._fire(this._listeners.combatantChanged, attacker);
    }
    // 狂野魔法·野性狂暴（2026-08-24 野蛮人子职业）：狂暴时野性魔法随机增益（3 选 1）
    if (skill.id === 'barbarian-rage' && attacker.subclass === 'wild-magic') {
      const wm = this._dice.roll(3);
      if (wm === 1) {
        attacker.tempHp = (attacker.tempHp || 0) + 3;
        this._log('野性魔法（狂野魔法）：魔力护盾——额外 +3 临时生命');
        this._fire(this._listeners.combatantChanged, attacker);
      } else if (wm === 2) {
        this.addEffect(attacker, { id: 'wild-fire', name: '野性火焰', tags: ['wild-fire'], duration: 1 });
      } else {
        this.addEffect(attacker, { id: 'wild-thorns', name: '野性电甲', tags: ['thorns', 'electric'], reflect: 3 });
      }
    }
    // 狂野魔法浪涌（2026-08-24 术士子职业）：施放 1+ 环法术后 d20=1 触发随机浪涌（5e 1 级特性简化）
    if (attacker.subclass === 'wild-magic-sorcerer' && ring >= 1 && this._dice.roll(20) === 1) {
      const surge = this._dice.roll(2);
      if (surge === 1) {
        attacker.tempHp = (attacker.tempHp || 0) + 5;
        this._log('⚡ 狂野魔法浪涌：魔力护盾——' + attacker.name + ' 获得 5 点临时生命！');
        this._fire(this._listeners.combatantChanged, attacker);
      } else {
        (targets || []).forEach(t => {
          if (!t || !t.isAlive) return;
          const sd = this._dice.roll(4);
          this._log('⚡ 狂野魔法浪涌：能量喷发——' + t.name + ' 受到 ' + sd + ' 点火焰伤害！');
          this._dealDamage(t, sd, '狂野魔法浪涌', attacker, skill);
        });
      }
    }

    const results = [];
    if (skill.heal || skill.tempHp || skill.tempHpDice || skill.stabilize || (skill.dr && skill.dr.amount > 0)) {   // gr253：纯 dr 增益（石肤那类）也走这组（不检定、目标直接生效）   // 2026-09-16：维生术（stabilize）也走这一组（目标直接生效，不走攻击检定）
      // 治疗/增益：目标直接生效，不走攻击检定（2026-08-22：AOE 治疗——治疗祷言等对所有目标生效）
      (targets || []).forEach(t => {
        // 死者复活（2026-08-23 C 档简化）：skill.revive 允许选择已死亡目标并复活
        if (!t || (!t.isAlive && !(skill.revive && t.isDead))) return;
        // 不死生物（丧尸/骷髅等）不能被常规魔法治疗（2026-08-22 用户）
        if (skill.heal && t.undead) {
          this._log(t.name + ' 是不死生物——常规治疗对它无效');
          return;
        }
        if (skill.tempHpDice || skill.tempHp) {
          const m = String(skill.tempHpDice || '').match(/^(\d+)d(\d+)$/);
          let amt = 0;
          if (m) { for (let i = 0; i < +m[1]; i++) amt += this._dice.roll(+m[2]); amt += (skill.tempHpBonus || 0); }
          else amt = skill.tempHp;
          /* 2026-10-09 用户第 26 条（真机：「我连放了两个 9 环虚假生命，**叠加了**，按道理来说应该是刷新」）
             ——5e 官方：**临时生命不叠加**（不同来源也取高）。
             原来这里是 `(t.tempHp||0) + amt` ⇒ 两次 9 环虚假生命直接加到 117。 */
          const thp0 = t.tempHp || 0;
          t.tempHp = Math.max(thp0, amt);
          this._log(t.name + ' 获得 ' + amt + ' 点临时生命（' +
            (t.tempHp > thp0 ? '共 ' + t.tempHp : '不叠加：原有 ' + thp0 + ' 更高，新的 ' + amt + ' 不生效') + '）');
          this._fire(this._listeners.combatantChanged, t);
          results.push({ target: t, tempHpGained: amt });
          // 2026-09-10 紧急修（用户报「艾嘉西斯之铠近战打不反伤」）：tempHp 型技能的附带效果此前被本分支吞掉
          // （applyEffects 只在豁免/攻击/纯效果分支处理）→ 冰甲/孢子之躯反伤（thorns）从未挂上、
          // 狂暴 raging / 荒野形态 wild-shaped 的消费点（伤害 +2 / 撕咬 +1d4 / 图腾减伤 / 无我狂暴免疫）也全失效
          if (skill.applyEffects && skill.applyEffects.length && t.isAlive) {
            skill.applyEffects.forEach(ef => this.addEffect(t, Object.assign({ casterId: attacker.id }, ef)));
            results.push({ target: t, effectApplied: true });
          }
        }
        // 2026-09-16 A-1 维生术：稳定倒地者（isStable → 回合开始不再掷死亡豁免；再受伤即失效）
        if (skill.stabilize && t.isDown && !t.isDead) {
          t.isStable = true;
          this._log(t.name + ' 的伤势被稳定（' + skill.name + '）——不再掷死亡豁免');
          this._fireKey({ type: 'revive', caster: attacker, target: t, skill, stabilized: true });
          results.push({ target: t, stabilized: true });
        }
        if (skill.heal) {
          // 固定治疗（圣疗等 damageDiceSides 为 null/0）不掷骰；骰面 ≥1 才掷；
          // 多骰治疗（群体疗伤 5d8+4，2026-08-23）按 damageCount 逐枚掷
          /* 永生者赠礼（2026-09-21 P3 魔能祈唤，链之魔契 XGE）：只要魔宠在 100 尺内，
             **所有决定恢复生命值点数的骰都视为骰出了最大值** ⇒ 治疗骰直接取骰面。
             ⚠ 未判"魔宠是否在 100 尺内"（原型魔宠恒视为在侧，见 data.js desc）；
             ⚠ 不掷骰 = 不消耗 RNG 序列——只对盖了章的邪术师生效，不影响既有用例。 */
          const maxHeal = !!(t.invMech && t.invMech.maxHealDice);
          const rollHeal = sides2 => maxHeal ? sides2 : this._dice.roll(sides2);
          let amount = (skill.damageDiceSides != null && skill.damageDiceSides > 0
            ? rollHeal(skill.damageDiceSides) : 0) + (skill.damageBonus || 0);
          if (attacker.subclass === 'life' && skill.heal) amount += 2;   // 生命领域（2026-08-24 子职业）：治疗 +2
          const healCnt = (skill.damageCount || 1);
          for (let i = 1; i < healCnt; i++) amount += rollHeal(skill.damageDiceSides);
          if (maxHeal) this._log('永生者赠礼（魔能祈唤）：' + t.name + ' 的恢复骰全部取最大值');
          if (skill.revive && t.isDead) {
            t.isDead = false; t.deathSaveSuccess = 0; t.deathSaveFail = 0;
            this._log(t.name + ' 被复活了！（' + skill.name + '）');
            this._fireKey({ type: 'revive', caster: attacker, target: t, skill, revived: true });   // 2026-08-31 关键事件：复活
          }
          // 次级复原术（2026-08-23）：清除负面效果（中毒/目盲/麻痹/受擒/减速/失能/沉默/衰弱/dot 类）
          if (skill.clearDebuffs && t.effects && t.effects.length) {
            const DEBUFF_TAGS = ['atk-dis', 'tgt-adv', 'no-move', 'inactive', 'slowed', 'poisoned', 'enfeeble', 'dot', 'silenced', 'frightened'];
            const before = t.effects.length;
            t.effects = t.effects.filter(e => !(e.tags || []).some(tg => DEBUFF_TAGS.includes(tg)));
            if (t.effects.length < before) this._log(t.name + ' 的负面状态被清除了（' + skill.name + '）');
          }
          const healed = Math.min(t.maxHp - t.hp, amount);
          t.hp += healed;
          if (healed > 0) this._shareWith(t, healed, 'heal');   // 2026-09-10 连接特效：系结本源治疗共享
          if (t.isDown && t.hp > 0) {
            t.isDown = false; t.deathSaveSuccess = 0; t.deathSaveFail = 0;
            this._fireKey({ type: 'revive', caster: attacker, target: t, skill });   // 2026-08-31 关键事件：拉起倒地者
          }
          this._log(t.name + ' 恢复 ' + healed + ' 点生命（HP ' + (t.hp - healed) + ' → ' + t.hp + '）');
          this._fire(this._listeners.combatantChanged, t);
          results.push({ target: t, healed });
        }
      });
    } else if (skill.sleepDice) {
      // 睡眠术（2026-08-23 0-1 环战斗化）：掷 HP 池（升环 +2d8/环），目标当前 HP 不超过则入睡
      const m = String(skill.sleepDice).match(/^(\d+)d(\d+)$/);
      const up = ring > skill.level ? (ring - skill.level) * ((skill.upcast && skill.upcast.perDice) || 0) : 0;
      let pool = 0;
      if (m) for (let i = 0; i < +m[1] + up; i++) pool += this._dice.roll(+m[2]);
      this._log('「' + skill.name + '」掷出睡眠值 ' + pool + (up ? '（升环 +' + up + 'd' + m[2] + '）' : ''));
      (targets || []).forEach(t => {
        if (!t || !t.isAlive || t.isDown) return;
        if (t.hp <= pool) {
          this.addEffect(t, { id: 'sleeping', name: '睡眠', tags: ['sleeping', 'inactive'], duration: 1 });
          this._log(t.name + ' 陷入了睡眠！（HP ' + t.hp + ' ≤ ' + pool + '）——失能 1 回合，受伤即醒');
          results.push({ target: t, slept: true });
        } else {
          this._log(t.name + ' 生命值 ' + t.hp + ' 超过睡眠值 ' + pool + '，不受影响');
          results.push({ target: t, slept: false });
        }
      });
    } else if (skill.save) {
      if (skill.damageDiceSides || skill.autoHit) {
        // 冰刃类：首目标攻击检定（伤害骰），全部目标（含 5 尺内溅射，视图层并入）豁免
        const primary = targets && targets[0];
        if (primary && primary.isAlive) {
          results.push(this._resolveAttack(attacker, primary, skill.advantage || 0, skill, !!skill.autoHit, opts));
        }
      }
      (targets || []).forEach(t => {
        if (!t || !t.isAlive) return;
        const r = this._resolveSave(attacker, t, skill.save, skill);
        // 无伤害豁免（灾祸术/妖火/命令术等）：豁免失败 = 效果生效（core 附加，视图层不再重复挂）
        // casterId 记录施法者（强令对决等以施法者为参照的效果，2026-08-23）；
        // 2026-09-02 定身 repeat：每回合可重复豁免（repeatDc/repeatStat 随效果存储——_startTurn 判定）
        if (!r.saved && skill.applyEffects) {
          skill.applyEffects.forEach(ef => {
            const rep = (ef.repeat && skill.save)
              ? { repeatDc: (skill.save.dc || 10) + (attacker.spellDcBonus || 0), repeatStat: skill.save.stat || 'wis' }
              : {};
            this.addEffect(t, Object.assign({ casterId: attacker.id }, ef, rep));
          });
          r.effectApplied = true;
        }
        results.push(r);
      });
    } else if (skill.attackRollOnly) {
      // 2026-09-02 攻击检定型纯效果法术（衰弱射线等）：远程法术攻击——命中才附加效果、可能落空
      // （原走纯效果分支：无检定必中且 skillResolved 无 hit → 动画层零表现——"AI 施放没动画"根因）
      (targets || []).forEach(t => {
        if (!t || !t.isAlive) return;
        const r = this._resolveAttack(attacker, t, skill.advantage || 0, skill, false, opts);
        if (r && r.hit && skill.applyEffects) {
          skill.applyEffects.forEach(ef => this.addEffect(t, Object.assign({ casterId: attacker.id }, ef)));
          r.effectApplied = true;
          this._log(t.name + ' 中了「' + skill.name + '」——' + skill.applyEffects.map(e => e.name).join('、') + '！');
        }
        results.push(r);
      });
    } else if (skill.applyEffects && !skill.damageDiceSides && !skill.autoHit) {
      // 纯效果技能（猎人印记）：直接附加标记，无攻击检定
      // 蓄势斩（2026-08-24 升环）：效果带施放环位——触发时按环数折算额外伤害骰
      // 2026-09-21 武僧扫荡修：原实现只挂 `applyEffects[0]`——「空灵体」这类**一次给两个效果**
      //   （隐形 + 伤害减半）的特性后半段会静默丢失。改为全量挂接（现存多效果技能仅空灵体一条）。
      (targets || []).forEach(t => {
        if (!t || !t.isAlive) return;
        let applied = false;
        skill.applyEffects.forEach((ef, i) => {
          const e = this.addEffect(t, Object.assign({}, ef,
            { ring: (i === 0 && ring !== skill.level) ? ring : undefined }));
          applied = applied || !!e;
        });
        results.push({ target: t, effectApplied: applied });
      });
    } else if (skill.target === 'self' && !skill.damageDiceSides && !skill.autoHit && !skill.save && !skill.summon) {
      // 自身无效果技能（护盾术/树肤术等——效果由视图层/反应层处理）：不发起攻击检定
      // （2026-08-24 修：曾回退攻击检定打自己——防护学派奥术守卫测试暴露）
    } else if (skill.target === 'area' && !skill.damageDiceSides && !skill.autoHit && !skill.save) {
      // 纯地形/效果范围技能（云雾术/臭云术/沉默术）：5e 无伤害，不发起攻击检定
      // （此前会回退施法者武器伤害——已修）；地面效果由视图层 SkillResolved 处理
    } else if (skill.summon) {
      // 召唤（2026-08-22）：效果由视图层 SkillResolved 生成召唤物（落点 = 视图层 lastCastPos），
      // 无伤害结算——曾因无分支而回退攻击检定（施法者攻击自己），已修
    } else if (skill.swap) {
      /* 2026-10-06 真机⑥（骸骨易位）：**交换位置**类技能 —— 不发起攻击检定（原来落进最后的 else
         变成"打一下"、还带武器伤害，真机就是这么坏的）。效果由视图层执行（与 summon 同款）。 */
      (targets || []).forEach(t => { if (t && t.isAlive) results.push({ target: t, swapped: true }); });
    } else if (skill.actionSurge) {
      // 动作如潮（2026-08-23）：动作恢复在 consume 后已处理，无目标结算——防止回退攻击检定（打自己）
      results.push({ target: attacker, surged: true });
    } else {
      // 逐目标攻击检定（技能级优势劣势；unit 单体技能靠武器骰，area 技能必须有自带伤害骰）
      // 多段攻击技能（2026-08-25：疾风连击 hits:2 = 两次独立徒手检定，5e 规则——原 damageCount 单检定多骰是错的）
      // 魔能爆多射线（2026-09-02）：视图层把射线展开为 targets 重复条目（可分散目标）——
      // 每条目在此独立攻击检定与伤害（与灼热射线/魔法飞弹同一机制），单发伤害骰 1d10 不叠加
      /* 2026-10-02 用户第 12 项：多重攻击（额外攻击/怪物 Multiattack）分段——视图层按"每目标 1 段"传
         `opts.segments: 1`，就能把 N 段分给 N 个不同目标（默认不传 = 每目标打满，行为不变）。 */
      const hits = Math.max(1, Math.min(skill.hits || 1, (opts && opts.segments) || 999));
      (targets || []).forEach(t => {
        if (!t || !t.isAlive) return;
        for (let i = 0; i < hits; i++) {
          if (!t.isAlive) break;
          results.push(this._resolveAttack(attacker, t, skill.advantage || 0, skill, !!skill.autoHit, opts));
        }
      });
    }
    /* 2026-10-06 H-4 **P1（1.2 施法侧·后置挂载）**：MOD 法术的 `dr{amount,decays,vsTags}` ⇒ 给每个目标挂一条
       **固定减伤效果载荷**（`_dealDamage` 读它，见 §十九）。`upcast.perDr` 每环 +N（按**实际施放环** `ring`）。
       ⚠ **放在这里而不是某个分支里**：实测纯 dr 技能（无 heal/applyEffects/伤害骰）压根不进「治疗/增益」分支，
         挂在分支里等于写了不生效。后置挂载与走哪条分支无关，也天然支持 AOE 增益。
       ⚠ 与 `applyEffects` 分开：作者填了 dr 不必再手写一条 applyEffects；两者都有则各挂各的。 */
    if (skill.dr && skill.dr.amount > 0) {
      const drAmt = skill.dr.amount +
        ((skill.upcast && skill.upcast.perDr > 0) ? Math.max(0, (ring || skill.level || 0) - (skill.level || 0)) * skill.upcast.perDr : 0);
      (targets || []).forEach(t => {
        if (!t || !t.isAlive) return;
        this.addEffect(t, { id: 'dr-' + (skill.id || 'skill'), name: '固定减伤（' + (skill.name || skill.id) + '）',
          tags: ['dr'], duration: (skill.durationRounds || 0) || 10, casterId: attacker.id,
          dr: { amount: drAmt, decays: !!skill.dr.decays, vsTags: skill.dr.vsTags || [] } });
        this._log(t.name + ' 获得固定减伤 ' + drAmt + '（' + (skill.name || skill.id) + '）');
      });
    }
    /* 2026-10-06 H-4 **P1（1.6 压制收益）**：`suppressTags` —— 命中后**压掉目标身上带这些 tag 的防护效果**
       （隐形 / 庇护术 / 朦胧术 / 镜影术那一类；官方口径是「本次攻击无视它」，原型简化为直接移除并写日志）。
       与 dr 同样是**后置挂载**：不依赖走哪条分支，AOE 也一并处理。 */
    /* 2026-10-06 Phase 2（`orbit` 环绕物件）：技能带 `orbit{icon,count,radius}` ⇒ 给**施法者**挂一条效果载荷
       （纯视觉；渲染在 battle.js 的逐单位循环里读 `e.orbit`）。与 dr 同样的后置挂载：与走哪条分支无关。 */
    if (skill.orbit && (+skill.orbit.count > 0)) {
      this.addEffect(attacker, { id: 'orbit-' + (skill.id || 'skill'), name: '环绕（' + (skill.name || skill.id) + '）',
        tags: ['orbit'], duration: (skill.durationRounds || 0) || 10, casterId: attacker.id,
        orbit: { icon: skill.orbit.icon || '✨', count: Math.max(1, Math.min(8, +skill.orbit.count || 1)), radius: +skill.orbit.radius || 0.6 } });
    }
    /* 2026-10-06 Phase 3（`transform` 单位类型转变）：技能带 `transform` ⇒ 给目标挂一条**形态载荷**
       （`creatureType` / `immuneTypes` / `lowHp` / `immuneTags` / `removableBy` / `appearance`）。
       与 dr/orbit 同一处后置挂载，与走哪条分支无关。
       ⚠ **挂载条件**（2026-10-06 Phase 4 放宽）：六项里**任意一项**有值就挂——原来只认 creatureType/immuneTypes/lowHp，
         于是「只写了状态免疫 / 只写了外观 / 只写了移除方式」的形态载荷根本挂不上（写了不生效）。
       ⚠ `prevCreatureType` = **原形快照**，由引擎在施加时记进载荷 ⇒ `removeEffect` 才能在**到期或被人解除**时还原
         （没有它就只能猜原形，那一定会猜错）。
       ⚠ 已做：`creatureType`（`_appliesToOk` 跟着变）/ `immuneTypes`（`_dealDamage` 读）/ `lowHp` / `immuneTags` /
         `removableBy`（解除链）/ `appearance`（调查面板展示）；仍未做：`saveAdvantage`（口径待用户拍板）。 */
    const TR = skill.transform;
    const trMount = !!(TR && (TR.creatureType || (TR.immuneTypes || []).length || TR.lowHp ||
      (TR.immuneTags || []).length || (TR.removableBy || []).length || TR.appearance));
    if (trMount) {
      (targets || []).forEach(t => {
        if (!t || !t.isAlive) return;
        const payload = Object.assign({}, TR);
        if (TR.creatureType) payload.prevCreatureType = t.creatureType;
        this.addEffect(t, { id: 'transform-' + (skill.id || 'skill'), name: '形态转变（' + (skill.name || skill.id) + '）',
          tags: ['transform'], duration: (skill.durationRounds || 0) || 10, casterId: attacker.id, transform: payload });
        if (TR.creatureType) t.creatureType = TR.creatureType;
        this._log(t.name + ' 的形态被改变' + (TR.creatureType ? '（' + TR.creatureType + '）' : '') +
          ((TR.immuneTypes || []).length ? ' · 免疫 ' + TR.immuneTypes.join('/') : '') +
          ((TR.removableBy || []).length ? ' · 可被' + TR.removableBy.map(m => REMOVAL_LABEL[m] || m).join('/') + '解除' : ''));
      });
    }
    /* 2026-10-06 Phase 4（`transform.removableBy` 移除方式）：**解除链的施加侧**。
       技能被认成解除类（`removalMethodOf`）⇒ 把目标身上**声明可被该手段移除**的形态载荷摘掉。
       与上面同一处后置挂载：不依赖走哪条结算分支。**没声明 `removableBy` 的效果一律不受影响**
       （作者说了算——引擎不猜「几环法术压几环效果」）。摘除走 `removeEffect` ⇒ 形态还原与其它路径完全一致。 */
    const rmMethod = this.removalMethodOf(skill);
    if (rmMethod) {
      (targets || []).forEach(t => {
        if (!t || !t.isAlive) return;
        const gone = this.removeEffectsBy(t, rmMethod, { by: skill.name || skill.id });
        if (gone.length) results.push({ target: t, removed: gone, method: rmMethod });
      });
    }
    /* 2026-10-06（做《瓦尔克拉娜》MOD 导入时发现）：**技能级 `triggers` 原来一个消费点都没有**——
       引擎真读的是「**效果载荷上的** `e.triggers`」（`_fireTriggers` 扫 `unit.effects`），
       而表单那一行（模型 `triggers`）**没人把它挂到目标身上** ⇒ 面板写了不生效、`audit` 还因为
       `e.triggers` 命中 token 判成 ①（假绿）。这里按 `dr`/`orbit`/`transform` 同一套后置挂载补上：
       ① 与豁免同口径（豁免成功的目标不挂，和 `applyEffects` 一致）；② 与 `applyEffects` 各挂各的（两种写法都能用）。
       ⚠ 时长：作者写了 `durationRounds` 就用它，没写 = 永久（`addEffect` 的默认），不发明数字。 */
    if (Array.isArray(skill.triggers) && skill.triggers.length) {
      const savedIds = {};
      (results || []).forEach(r => { if (r && r.target && r.saved) savedIds[r.target.id] = 1; });
      let mounted = 0;
      (targets || []).forEach(t => {
        if (!t || !t.isAlive || savedIds[t.id]) return;
        this.addEffect(t, { id: 'triggers-' + (skill.id || 'skill'), name: '触发（' + (skill.name || skill.id) + '）',
          tags: ['triggers'], duration: skill.durationRounds > 0 ? skill.durationRounds : -1, casterId: attacker.id,
          triggers: skill.triggers.map(x => Object.assign({}, x)) });
        mounted++;
      });
      if (mounted) this._log('「' + (skill.name || skill.id) + '」挂上事件触发 ' + skill.triggers.length + ' 条（' + mounted + ' 个目标）');
    }
    /* H-4 P1（1.4）：多段混合伤害逐段结算（在基础伤害之外）——每段各自 `_dealDamage`，所以抗性/免疫/易伤逐段算。 */
    if (dParts.length) {
      (targets || []).forEach(t => {
        if (!t || !t.isAlive) return;
        dParts.forEach(pt => {
          // 2026-10-06 Phase 4（1.1）：表达式解析走 `_rollDiceExpr`（与攻击/豁免路径同一处实现）
          const dmg = this._rollDiceExpr(pt.dice);
          if (dmg <= 0) return;
          this._log('「' + (skill.name || skill.id) + '」' + (pt.type || '') + '段：' + dmg + ' 点');
          this._dealDamage(t, dmg, (skill.name || skill.id) + '·' + (pt.type || '伤害'), attacker, skill,
            { type: pt.type || null, magical: true });
        });
      });
    }
    if (Array.isArray(skill.suppressTags) && skill.suppressTags.length) {
      (targets || []).forEach(t => {
        if (!t || !t.effects || !t.effects.length) return;
        t.effects.filter(e => (e.tags || []).some(tag => skill.suppressTags.indexOf(tag) >= 0)).forEach(e => {
          this.removeEffect(t, e.id);
          this._log('「' + (skill.name || skill.id) + '」压制了 ' + t.name + ' 的「' + (e.name || e.id) + '」');
        });
      });
    }
    // 2026-09-10 连接特效：按结果先建立持续连接（tether 型技能）——再广播 skillResolved（视图层渲染时 links() 已就位）
    this._openLink(attacker, skill, targets, results);
    this._openRecurring(attacker, skill, ring);   // 2026-09-16 持续形态登记（阳炎射线/召雷术：此后每回合可续放）
    this._fire(this._listeners.skillResolved, { attacker, skill, results });
    // 2026-09-01 noAutoEnd：AI 攻击后先利用剩余移动力走位（视图层 finishAiTurn）再推进回合——
    // 默认自动推进（敌方）/_checkCombatEnd（玩家）保持不变
    if (consume !== 'bonus' && consume !== 'reaction' && !(opts && opts.noAutoEnd)) this._afterAction();
    return results;
  }

  /* ---------------- 战技结算（2026-08-26 战斗大师·卓越骰完整化） ----------------
     战技 = 动作/附赠 + 1 粒卓越骰（_performManeuver 自处理 consume，失败不消耗）：
     攻击型（precision/lunge/push/trip/disarm/goad/menace/distract/maneuver/sweep）：武器攻击检定
       ——命中伤害 +1d8 在 _resolveAttack 统一加（精确攻击只加检定）；命中后按战技附加豁免/效果
       （push 豁免失败设 skill.push=3 → 视图层 applySkillEffects 沿连线推 3 格，落点碰撞回退）；
     附赠型（feint/evasive/rally）：直接效果；commander：队伍最近盟友立即攻击；
     反应型（parry/riposte）：_resolveAttack 的 opts.reaction 分支处理，不经过这里 */
  _performManeuver(attacker, skill, targets, opts) {
    const consume = skill.consume || 'action';
    const attackTypes = ['precision', 'lunge', 'push', 'trip', 'disarm', 'goad', 'menace', 'distract', 'maneuver', 'sweep',
      'quick-toss', 'grapple'];   // 2026-09-22 P5：快手投掷 / 擒拿击同样是"攻击型战技"（要走目标存在性检查）
    const needTarget = attackTypes.includes(skill.maneuver) ||
      skill.maneuver === 'feint' || skill.maneuver === 'rally' || skill.maneuver === 'commander' ||
      skill.maneuver === 'bait-switch';   // 换位诈术：目标为**自愿盟友**（视图层 targetSide:'ally' 已限制可点对象）
    if (needTarget && !(targets && targets[0])) { this._log('请选择目标'); return null; }
    if (consume === 'bonus' && this._bonusUsed) { this._log(attacker.name + ' 的附赠动作已用过（每回合一次）'); return null; }
    if (consume === 'action' && this._actionUsed) { this._log(attacker.name + ' 的动作已用过（每回合一次）'); return null; }
    if (!this.spendSuperiority(attacker)) return null;   // 卓越骰不足：不消耗动作
    /* 2026-09-22 P5 修：原来 `else this._actionUsed = true` 会把 **free**（警戒）也算成消耗动作。
       改为显式判 action——free/reaction 类战技不占动作槽（与上面非战技分支 `consume==='action'` 同口径）。 */
    if (consume === 'bonus') this._bonusUsed = true;
    else if (consume === 'action') this._actionUsed = true;
    this._log(attacker.name + ' 使用战技「' + skill.name + '」');
    const results = [];
    const t = targets[0];
    switch (skill.maneuver) {
      case 'precision': {
        // 精确攻击：攻击检定 +1d8（临时挂 superiority 效果——_resolveAttack 读取，攻击后移除）
        attacker.effects.push({ id: 'superiority', name: '卓越骰', tags: ['atk-buff'], duration: 99 });
        const res = this._resolveAttack(attacker, t, 0, null, false, opts);
        attacker.effects = attacker.effects.filter(e => e.id !== 'superiority');
        if (res) results.push(res);
        break;
      }
      case 'lunge': case 'push': case 'trip': case 'disarm': case 'goad': case 'menace':
      case 'distract': case 'maneuver': {
        // skill 传入：_resolveAttack 的战技分支（命中伤害 +1d8）读取 skill.maneuver
        const res = this._resolveAttack(attacker, t, 0, skill, false, opts);
        if (res) results.push(res);
        if (res && res.hit && t.isAlive && !t.isDead) this._maneuverEffect(attacker, skill, t);
        break;
      }
      case 'quick-toss': {
        /* 快手投掷（2026-09-22 P5）：只有"附赠投掷攻击 + 命中加卓越骰伤害"，**没有附加效果**
           ⇒ 不调 `_maneuverEffect`（那条路会先掷一次敌方豁免——无意义，还会白扰动固定骰序）。 */
        const res = this._resolveAttack(attacker, t, 0, skill, false, opts);
        if (res) results.push(res);
        break;
      }
      case 'grapple': {
        /* 擒拿击（2026-09-22 P5，官方 TCE）：命中伤害 +1d8，并尝试擒抱。
           官方是"以力量（运动）对抗目标的敏捷（体操）或力量（运动）"；原型**没有对抗检定通道**
           ⇒ 简化：命中即令目标「受擒」2 回合（`no-move` tag —— 移动门控早就存在）。 */
        const res = this._resolveAttack(attacker, t, 0, skill, false, opts);
        if (res) results.push(res);
        if (res && res.hit && t.isAlive && !t.isDead) {
          this.addEffect(t, { id: 'grappled', name: '受擒', tags: ['no-move'], duration: 2, casterId: attacker.id });
          this._log('擒拿击：' + t.name + ' 被 ' + attacker.name + ' 擒抱——2 回合内无法移动');
        }
        break;
      }
      case 'bait-switch': {
        /* 换位诈术（2026-09-22 P5，官方 XPHB）：与 5 尺内**自愿盟友**互换位置（不引发借机攻击），
           掷卓越骰并把骰值加到"你或该盟友"的 AC 上，直到你下回合开始。
           原型没有"由你选择"的弹层 ⇒ **自动代决给 AC 更低的那一方**（补短板，收益更大）。 */
        const ally = t;
        const ax = attacker.x, ay = attacker.y;
        attacker.x = ally.x; attacker.y = ally.y;
        ally.x = ax; ally.y = ay;
        const bd = this._dice.roll(skill.superiorityDie || 8);
        const pick = (ally.armorClass || 10) < (attacker.armorClass || 10) ? ally : attacker;
        this.addEffect(pick, { id: 'bait-and-switch', name: '换位诈术', acFix: bd, duration: 1, casterId: attacker.id });
        this._log('换位诈术：' + attacker.name + ' 与 ' + ally.name + ' 互换位置（不引发借机）；' +
          pick.name + ' 的 AC +' + bd + '（至 ' + attacker.name + ' 下回合开始）');
        this._fire(this._listeners.combatantChanged, attacker);
        this._fire(this._listeners.combatantChanged, ally);
        results.push({ target: pick, acBonus: bd, swapped: true });
        break;
      }
      case 'brace': {
        /* 警戒（2026-09-22 P5）：官方是"反应：生物**进入**你触及范围时发动一次借机攻击 + 卓越骰"。
           原型只有"**离开**触及"触发借机 ⇒ 改为一个**本回合的借机强化标记**：
           下一次借机攻击命中时额外 +1d8（由 `makeOpportunityAttack` 读取并消耗）。 */
        this.addEffect(attacker, { id: 'brace', name: '警戒', tags: ['brace-maneuver'], duration: 1 });
        this._log('警戒：' + attacker.name + ' 架好架势——本回合下一次借机攻击额外 +1d8');
        results.push({ target: attacker, brace: true });
        break;
      }
      case 'sweep': {
        const res = this._resolveAttack(attacker, t, 0, skill, false, opts);
        if (res) results.push(res);
        // 横扫攻击：触及内另一目标（视图层传 targets[1]）连带受 1d8 伤害（官方"检定足以命中第二目标"简化）
        if (res && res.hit && targets[1] && targets[1].isAlive && !targets[1].isDead) {
          const sd = this._dice.roll(8);
          this._log('横扫攻击：' + targets[1].name + ' 连带受到 ' + sd + ' 点伤害');
          this._dealDamage(targets[1], sd, skill.name, attacker, skill);
        }
        break;
      }
      case 'feint': {
        // 诡诈攻击（附赠）：对 5 尺内目标虚晃——本回合对它的攻击优势（简化：全部攻击优势）
        this.addEffect(attacker, { id: 'feint-adv', name: '诡诈虚晃', tags: ['atk-adv'], duration: 1 });
        this._log(attacker.name + ' 对 ' + t.name + ' 虚晃一枪——攻击优势（本回合）');
        results.push({ target: attacker, feint: true });
        break;
      }
      case 'evasive': {
        // 灵巧步法（附赠）：本回合 AC +1d8（官方"直至移动完成"，原型整回合）
        const ev = this._dice.roll(8);
        this.addEffect(attacker, { id: 'evasive-footwork', name: '灵巧步法', acFix: ev, duration: 1 });
        this._log(attacker.name + ' 灵巧步法：本回合 AC +' + ev);
        results.push({ target: attacker, acBonus: ev });
        break;
      }
      case 'rally': {
        // 重整旗鼓（附赠）：盟友临时生命 = 1d8 + 魅力修正
        const rl = this._dice.roll(8) + Math.max(0, this._mod(attacker.cha || 10));
        t.tempHp = Math.max(t.tempHp || 0, rl);   // 2026-10-09 用户第 26 条：临时生命不叠加（取高）
        this._log('重整旗鼓：' + t.name + ' 获得 ' + rl + ' 点临时生命（1d8 + 魅力修正，取高不叠加）');
        this._fire(this._listeners.combatantChanged, t);
        results.push({ target: t, tempHpGained: rl });
        break;
      }
      case 'commander': {
        // 指挥官奇袭（附赠）：队伍中离目标最近的盟友立即武器攻击（命中 +1d8）
        const ally = this._combatants.filter(c => c !== attacker && c.isPlayer && c.isAlive && !c.isDown)
          .sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0];
        if (ally) {
          this._log('指挥官奇袭：' + ally.name + ' 立即对 ' + t.name + ' 发动攻击！');
          const res = this._resolveAttack(ally, t, 0, null, false, null);
          if (res && res.hit && t.isAlive && !t.isDead) {
            const cd = this._dice.roll(8);
            this._log('指挥官奇袭：' + ally.name + ' 附加 ' + cd + ' 点伤害');
            this._dealDamage(t, cd, skill.name, attacker, skill);
          }
          results.push({ target: ally, commanderStrike: true });
        }
        break;
      }
      default:
        this._log('战技「' + skill.name + '」未实现（' + skill.maneuver + '）');
    }
    this._fire(this._listeners.skillResolved, { attacker, skill, results });
    if (consume !== 'bonus' && consume !== 'reaction') this._afterAction();
    return results;
  }

  /** 攻击型战技命中后的附加效果（豁免失败才生效；push 的位移由视图层 applySkillEffects 处理） */
  _maneuverEffect(attacker, skill, t) {
    const dc = this._maneuverDc(attacker);
    // 挑衅/恐吓 = 感知豁免；推撞/摔绊/缴械 = 力量豁免（官方）；扰乱打击无豁免
    const stat = skill.maneuver === 'goad' || skill.maneuver === 'menace' ? 'wis' : 'str';
    if (skill.maneuver !== 'distract') {
      const r = this._resolveSave(t, t, { stat, dc, type: '', dice: null }, skill);
      if (r && r.saved) return;   // 豁免成功无效果
    }
    switch (skill.maneuver) {
      case 'push':
        skill.push = 3;   // 视图层 applySkillEffects 沿攻击者连线推 3 格（15 尺，落点碰撞逐格回退）
        this._log(t.name + ' 被推离 15 尺！');
        break;
      case 'trip':
        this.addEffect(t, { id: 'prone', name: '倒伏', tags: ['prone', 'atk-dis', 'tgt-adv'], duration: 1 });
        this._log(t.name + ' 力量豁免失败——倒伏！');
        break;
      case 'disarm':
        // 缴械（原型简化：徒手作战——攻击检定与伤害 -2，2 回合；desc 标注）
        this.addEffect(t, { id: 'disarmed', name: '缴械', tags: [], duration: 2 });
        this._log(t.name + ' 的武器被击落（缴械：攻击/伤害 -2，2 回合）');
        break;
      case 'goad':
        // 挑衅（简化：攻击全部劣势，官方为"攻击除你之外"）
        this.addEffect(t, { id: 'goaded', name: '被挑衅', tags: ['atk-dis'], duration: 2 });
        this._log(t.name + ' 被挑衅——攻击检定劣势');
        break;
      case 'menace':
        this.addEffect(t, { id: 'frightened', name: '恐慌', tags: ['atk-dis'], duration: 2 });
        this._log(t.name + ' 陷入恐慌——攻击检定劣势');
        break;
      case 'distract':
        this.addEffect(t, { id: 'distracted', name: '被扰乱', tags: ['tgt-adv'], duration: 1 });
        this._log(t.name + ' 被扰乱——下一次攻击它对你有优势');
        break;
    }
  }

  // ---- 内部 ----

  _mod(v) { return Math.floor((v - 10) / 2); }

  /** 失能：无法执行动作/附赠/反应（震慑/麻痹/昏迷/石化等 inactive tag） */
  _inactive(c) {
    return !!(c && c.effects && c.effects.some(e => (e.tags || []).includes('inactive')));
  }

  /**
   * 专注打断：施放新专注法术时，若**同一施法者**已有旧专注 → 移除其效果 + 广播。
   * 2026-08-25 修：专注按施法者独立（5e 规则）——原"全局单槽"致别人施法打断你的专注
   * （阳炎射线被队友奥图迷舞打断——用户报告）。
   * 2026-09-07 改：**同技能重放也打断**（5e：施放新专注法术即终结旧专注，含同名）——原"同技能豁免"
   * 致云雾术/火墙等同名重放时旧地面效果不清、双份并存（用户报告：连放两个云雾术两坨雾叠着）。
   * 受击中断收口见 _dropConcentration（换专注/受击/同名重放共用 _removeConcEffects）。
   * 地面效果（groundFx）由视图层监听 onConcentrationBroken 清理（B.groundFx 属视图层，
   * 事件先于新地面 push → 清旧留新）。
   */
  _breakConcentration(caster, skill) {
    const map = this._concMap;
    const cur = map[caster.id];
    // 无专注 → 直接记录（无旧可断）
    if (!cur) {
      map[caster.id] = { caster, skill };
      return;
    }
    const old = cur;
    map[caster.id] = { caster, skill };
    this._removeConcEffects(old);
    this._log(old.caster.name + ' 的专注中断——「' + old.skill.name + '」的效果消散了');
    this._fire(this._listeners.concentrationBroken, old);
  }

  /** 移除某专注条目的 applyEffects（+ banishEffect）在全体单位身上的效果
      （换专注/受击中断/倒地死亡共用）。
      ⚠ 2026-10-01 两处收紧：
        ① **banishEffect 也算**（放逐斩的放逐不是走 applyEffects 挂的，不带上它 ⇒ 断专注不解除）；
        ② **只清这个施法者挂的那一份**（效果带 casterId 时按 casterId 匹配）——
           原来只按 id 匹配 ⇒ 两个法师各放一个放逐术时，断其中一个会把另一个的目标也放回来。
           没记 casterId 的老效果（如纯 applyEffects 分支）仍按 id 清，向后兼容。 */
  _removeConcEffects(entry) {
    const efs = (entry.skill.applyEffects || []).slice();
    if (entry.skill.banishEffect && entry.skill.banishEffect.id) efs.push(entry.skill.banishEffect);
    efs.forEach(ef => {
      this._combatants.forEach(c => {
        const i = c.effects.findIndex(e => e.id === ef.id && (e.casterId == null || e.casterId === entry.caster.id));
        if (i >= 0) {
          c.effects.splice(i, 1);
          this._fire(this._listeners.combatantChanged, c);
        }
      });
    });
    // 2026-09-10 连接特效：该施法者的专注型连接一并断裂——一行覆盖 换专注/同名重放/受击断专注/倒地死亡全路径
    this._links.filter(l => l.casterId === entry.caster.id && l.conc).slice().forEach(l => this._dropLink(l, '专注中断'));
    // 2026-09-16 持续形态：专注型授权同样随之作废（阳炎射线/召雷术 = 专注法术，专注一断就不能再续放）
    this._recurring = this._recurring.filter(r => !(r.conc && r.casterId === entry.caster.id));
  }

  /* ---------------- 2026-09-10 连接特效（tether）：持续连接注册表 ----------------
     数据驱动：技能带 tether/tetherStyle/tetherColor/tetherRange/tetherNeedsLos/tetherOn/tetherMode/
     tetherBetween/zap 字段（见 data.js 巫术箭/汲能术/守护之链/系结本源…）。条目只存单位 id（不存引用——
     多人快照/读档安全）。core 是唯一真相，视图层每 render 读 links() 重建 SVG；专注型连接由
     _removeConcEffects 联动清理；超距/死亡由 _tickLinks 每回合开始清理。 */
  /** 命中/豁免结果 → 是否建立连接（数据驱动；在 performSkill 广播 skillResolved 前调用） */
  _openLink(attacker, skill, targets, results) {
    if (!skill || !skill.tether || !attacker) return;
    const ts = (targets || []).filter(t => t && t.isAlive && t !== attacker);
    if (!ts.length) return;
    let ok;
    if (skill.tetherBetween) ok = ts.length >= 2 && ts.slice(0, 2).every(t => (results || []).some(r => r && r.target === t && r.saved === false));
    else if (skill.tetherOn === 'always') ok = true;
    else if (skill.tetherOn === 'save-fail') ok = (results || []).some(r => r && r.saved === false);
    else ok = (results || []).some(r => r && r.hit);
    if (!ok) return;
    // 同施法者同法术的旧链先断（非专注型重放：守护之链换目标；专注型重放已被 _removeConcEffects 清掉，此处兜底）
    this._links.filter(l => l.casterId === attacker.id && l.kind === skill.id).slice().forEach(l => this._dropLink(l, '重新施放'));
    const from = skill.tetherBetween ? ts[0] : attacker;
    const to = skill.tetherBetween ? ts[1] : ts[0];
    const zap = skill.zap || {};
    this._links.push({
      id: 'link-' + (++this._linkSeq), kind: skill.id, skillName: skill.name,
      casterId: attacker.id, aId: from.id, bId: to.id,
      color: skill.tetherColor || skill.beamColor || '#9fd8ff', style: skill.tetherStyle || 'arc',
      rangePx: skill.tetherRange ? skill.tetherRange * 9.2 : 0,   // 0 = 不限距（像素尺 9.2 = 5 尺，同 _paralyzedNear）
      needsLos: !!skill.tetherNeedsLos, mode: skill.tetherMode || 'sense',
      dice: zap.dice || null, dmgType: zap.dmgType || '', zapName: zap.name || '',
      lifestealHalf: !!zap.lifestealHalf || !!skill.lifesteal,
      tags: skill.tags || [], conc: !!skill.concentration,
      effectIds: (skill.applyEffects || []).map(e => e.id)   // 断链时清理关联效果（守护之链 AC/减伤等随链消散）
    });
    this._log(attacker.name + ' 建立「' + skill.name + '」连接（' + from.name + ' ↔ ' + to.name + '）');
    this._fire(this._listeners.combatantChanged, attacker);
  }
  /** 连接是否仍有效（两端存活/未倒地 + 距离未超限） */
  _linkValid(l) {
    const a = this._combatants.find(c => c.id === l.aId);
    const b = this._combatants.find(c => c.id === l.bId);
    if (!a || !b || a.isDead || b.isDead || a.isDown || b.isDown) return false;
    if (l.rangePx > 0 && Math.hypot(a.x - b.x, a.y - b.y) > l.rangePx) return false;
    return true;
  }
  /** 每回合开始检查（挂 _startTurn）：任一端倒下/死亡 → 断；距离超限 → 断 */
  _tickLinks() {
    this._links.slice().forEach(l => {
      const a = this._combatants.find(c => c.id === l.aId);
      const b = this._combatants.find(c => c.id === l.bId);
      if (!a || !b || a.isDead || b.isDead || a.isDown || b.isDown) { this._dropLink(l, '连接方倒下'); return; }
      if (l.rangePx > 0 && Math.hypot(a.x - b.x, a.y - b.y) > l.rangePx) this._dropLink(l, '超出连接距离');
    });
  }
  /** 断链：移除 + 日志 + 广播（视图层随之重绘） */
  _dropLink(l, why) {
    const i = this._links.indexOf(l);
    if (i < 0) return;
    this._links.splice(i, 1);
    const a = this._combatants.find(c => c.id === l.aId);
    const b = this._combatants.find(c => c.id === l.bId);
    // 关联效果随链消散（守护之链 AC/减伤等；专注型已被 _removeConcEffects 清过——findIndex -1 幂等跳过）
    (l.effectIds || []).forEach(id => {
      [a, b].forEach(c => {
        if (!c || !c.effects) return;
        const k = c.effects.findIndex(e => e.id === id);
        if (k >= 0) { c.effects.splice(k, 1); this._fire(this._listeners.combatantChanged, c); }
      });
    });
    this._log((a ? a.name : '?') + ' ↔ ' + (b ? b.name : '?') + ' 的连接断裂——' + (why || ''));
    if (a) this._fire(this._listeners.combatantChanged, a);
  }
  /** 公开给视图层（tickTethers：全身掩护是场景数据，core 无场景） */
  dropLink(id, why) { const l = this._links.find(x => x.id === id); if (l) this._dropLink(l, why); }
  links() { return this._links; }
  /** 共享连接（守护之链/系结本源）：u 受到伤害（'damage'）/得到治疗（'heal'）时另一端同额承受/获得；
      _sharing 标记接收方防 A↔B 互相递归共享 */
  _shareWith(u, amount, kind) {
    if (!u || !amount || amount <= 0 || u._sharing) return;
    this._links.filter(l => l.mode === 'share' && (l.aId === u.id || l.bId === u.id)).slice().forEach(l => {
      if (!this._linkValid(l)) { this._dropLink(l, '距离过远或连接方倒下'); return; }
      const other = this._combatants.find(c => c.id === (l.aId === u.id ? l.bId : l.aId));
      if (!other || other.isDead || other.isDown) return;
      if (kind === 'damage') {
        // 2026-09-10 用户：日志明确"因链接导致"（谁是源头、谁连带）——AOE 同时命中两端时互相传递同样走这里
        this._log('⚡「' + l.skillName + '」链接：' + other.name + ' 因 ' + u.name + ' 受伤而连带承受 ' + amount + ' 点');
        other._sharing = true;
        this.applyEnvDamage(other, amount, l.skillName);
        delete other._sharing;
        this._fireKey({ type: 'link-share', src: u, target: other, amount, kind: 'damage', linkName: l.skillName });   // 视图同步飘字
      } else {
        const h = Math.min(other.maxHp - other.hp, amount);
        if (h > 0) {
          other.hp += h;
          this._log('⚡「' + l.skillName + '」链接：' + other.name + ' 因 ' + u.name + ' 获得治疗而回复 ' + h + ' 点');
          this._fireKey({ type: 'link-share', src: u, target: other, amount: h, kind: 'heal', linkName: l.skillName });
        }
      }
      this._fire(this._listeners.combatantChanged, other);
    });
  }
  /** 连接续伤技能（巫术箭 2024：每回合附赠动作自动命中 1dX）——数据来自链接条目（zap），
      category 'action'：不查法术位/不进反制/不占专注；房主结算/客机指令/测试同源生成 */
  zapSkillFor(u) {
    if (!u) return null;
    const l = this._links.find(x => x.casterId === u.id && x.dice && this._linkValid(x));
    if (!l) return null;
    const m = String(l.dice).match(/^(\d+)d(\d+)$/);
    return {
      skill: { id: l.kind + '-zap', name: l.zapName || (l.skillName + '·续伤'), category: 'action', target: 'unit',
        consume: 'bonus', range: 60, autoHit: true, tetherZap: true,
        damageCount: m ? +m[1] : 1, damageDiceSides: m ? +m[2] : 12, damageBonus: 0,
        tags: l.tags, lifesteal: l.lifestealHalf },
      target: this._combatants.find(c => c.id === l.bId)
    };
  }

  /* ---------------- 2026-09-16 持续形态（recurring）：阳炎射线 / 召雷术 ----------------
     官方：施法后**每回合可用一个动作再放一次**（阳炎射线重造一道线状光芒、方向可变；召雷术在原点或另选一点）。
     与 _links 的区别：连接是"两单位之间 + 自动命中 + 附赠动作"（巫术箭续伤）；持续形态是"施法者身上的一次性授权"——
     每回合重新选方向/落点、照常走各自的豁免或攻击结算，且**不重复扣法术位、不进反制、不刷新专注**。
     条目内嵌技能快照（纯数据、JSON 安全）——与 _links"只存单位 id"不同：续放要复用整份施法数据
     （形状/线宽/豁免/伤害/特效/动画）；客机不跑 core，靠快照 recurring 字段 + 本地重建同构按钮。 */
  _openRecurring(attacker, skill, ring) {
    if (!skill || !skill.recurring || !attacker) return;
    this._recurring = this._recurring.filter(r => !(r.casterId === attacker.id && r.kind === skill.id));
    this._recurring.push({
      kind: skill.id,
      name: skill.recurring.name || (skill.name + '·续放'),
      casterId: attacker.id,
      ring: ring || skill.level || 0,
      conc: !!skill.concentration,
      skill: JSON.parse(JSON.stringify(skill))
    });
  }
  /** 续放技能（每回合一个动作）：category 'action' ⇒ core 不查法术位/不扣位、不进反制、不覆盖专注；
      保留原 level 并给出 recurringRing，让 opts.ring 继续按 upcast 折算（召雷术每环 +1d10）。 */
  recastSkillFor(u) {
    if (!u || u.isDead || u.isDown) return null;
    const r = this._recurring.find(x => x.casterId === u.id);
    if (!r) return null;
    const skill = Object.assign({}, r.skill, {
      id: r.kind + '-recast', name: r.name, category: 'action', consume: 'action',
      recurringCast: true, recurringRing: r.ring, concentration: false
    });
    return { skill, ring: r.ring };
  }
  recurring() { return this._recurring; }

  /**
   * 专注中断收口：删专注槽 + 移除效果 + 日志 + 广播（换专注打断与受击中断共用）。
   * suffix 追加于中断日志尾（受击场景：昏迷/死亡原因）；事件携带被中断的旧条目（含 skill）。
   */
  _dropConcentration(caster, suffix) {
    const cur = this._concMap[caster.id];
    if (!cur) return false;
    delete this._concMap[caster.id];
    this._removeConcEffects(cur);
    this._log(cur.caster.name + ' 的专注中断——「' + cur.skill.name + '」的效果消散了' + (suffix || ''));
    this._fire(this._listeners.concentrationBroken, cur);
    return true;
  }

  /**
   * 专注受击豁免（2026-09-07 5e 官方，拍板"任何伤害源"）：专注者受任何伤害实例 → 体质豁免
   * DC = 10 或半伤取高（官方文本）；失败中断专注。本击倒地/死亡直接中断（昏迷失能——官方失能即失专注，
   * 不再掷豁免）。damage = 减伤后实际受伤害（打到临时生命也算受伤）；miss / 0 伤害不触发。
   * 战地施法者专长（war-caster）：专注豁免优势 —— 2026-09-07 落地；data.js 那条描述当时写作"未实现"，
   * 现已更正为「专注豁免已实现；反应施法未实现——叙事」（本注释原先引用的正是那句旧文案）。
   */
  _concCheckOnDamage(target, damage, downed, died) {
    const cur = this._concMap[target.id];
    if (!cur || damage <= 0) return;
    if (downed || died) {
      this._dropConcentration(target, downed ? '（昏迷）' : '（死亡）');
      return;
    }
    const dc = Math.max(10, Math.floor(damage / 2));
    const mod = this._mod(target.con || 10);
    // 战地施法者专长 / 延效法术（2026-09-21 P2 超魔法：`mmConcAdv` 挂在专注条目里的技能快照上）
    // / 魔能意志（2026-09-21 P3 魔能祈唤：盖章在单位上的 `invMech.concAdv`）
    const adv = !!(target.feats || []).includes('war-caster') || !!(cur.skill && cur.skill.mmConcAdv) ||
      !!(target.invMech && target.invMech.concAdv);
    const r1 = this._dice.roll(20);
    const r2 = adv ? this._dice.roll(20) : 0;
    const roll = adv ? Math.max(r1, r2) : r1;
    const total = roll + mod;
    const cnTag = (roll === 20) ? '【大成功】' : (roll === 1) ? '【大失败】' : '';   // 房规：自然 20/1
    const head = cnTag + target.name + ' 体质豁免（保持专注）：d20=' + roll + (adv ? '（优势 ' + r1 + '/' + r2 + '）' : '') +
      '（' + roll + '+' + mod + '=' + total + ' vs DC ' + dc + '）→ ';
    if (roll === 20 || (roll !== 1 && total >= dc)) {
      this._log(head + '成功，专注稳固');
      return;
    }
    this._log(head + '失败');
    this._dropConcentration(target);
  }

  /* ==================== 2026-09-21 P2 超魔法（术士） ====================
     数据源 = `data.js` 的 `OD.METAMAGIC`（10 条，2024/XPHB 语义）。
     入口 = `performSkill(attacker, skill, targets, { mm: ['quickened', …], mmOpts: { transmuted: 'fire' } })`。
     **设计原则：校验 → 扣术法点 → 把效果写进 `skill` 的副本**；下游（沉默/法术位/动作/攻击/豁免/伤害）
     一律只读 skill，于是规则层不必在十几个结算分支里各判一次 id（本项目反复吃过"两本账"的亏）。
     官方限制：除非特别说明，一道法术只能应用一种超魔法——**强效 / 追踪**两条官方明写"即使已用其他超魔法仍可使用"。
     @returns {null|{skill, ring, payRing}} null = 校验失败（日志已写全；调用方直接 `return null`，**不扣点、不消耗动作**）
     ================================================================ */
  _applyMetamagic(attacker, skill, targets, ring, opts) {
    const ids = (opts.mm || []).filter(Boolean);
    const defs = ids.map(id => (OD.METAMAGIC || []).find(m => m.id === id)).filter(Boolean);
    const fail = msg => { this._log('超魔法：' + msg); return null; };
    if (!defs.length || defs.length !== ids.length) return fail('包含未知的超魔法选项');
    const cat = skill.category;
    if (cat !== 'spell' && cat !== 'cantrip') return fail('「' + skill.name + '」不是法术，无法应用超魔法');
    const multi = ids.filter(id => id !== 'empowered' && id !== 'seeking');
    if (multi.length > 1) return fail('同一道法术只能应用一种超魔法（强效/追踪除外）——你同时选了 ' + multi.length + ' 种');
    const cost = OD.metamagicCost(ids);
    if ((attacker.sp || 0) < cost) return fail(attacker.name + ' 的术法点不足（需 ' + cost + ' 点，剩 ' + (attacker.sp || 0) + '）');
    const pay = ring;                       // 真正支付的环位（孪生只顶"有效环阶"，见下）
    const out = Object.assign({}, skill);
    const chaMod = Math.max(1, this._mod(attacker.cha || 10));
    const notes = [];
    const ts = (targets || []).filter(Boolean);
    const has = id => defs.some(d => d.id === id);

    if (has('quickened')) {
      if ((skill.consume || 'action') !== 'action') return fail('「' + skill.name + '」的施法时间不是「动作」，无法瞬发');
      out.consume = 'bonus';
      notes.push('瞬发（动作 → 附赠动作）');
    }
    if (has('subtle')) { out.mmSubtle = true; notes.push('精妙（无需言语/姿势/材料成分）'); }
    if (has('distant')) {
      const r0 = skill.range || 0;
      out.range = r0 <= 5 ? 30 : r0 * 2;
      notes.push('远程（射程 ' + (r0 <= 5 ? '触碰 → 30 尺' : r0 + ' → ' + out.range + ' 尺') + '）');
    }
    if (has('twinned')) {
      // 2024 版：仅限"因升环施法可额外增加一名生物作为目标"的法术（数据里就是 upcast.perTarget / multi）
      const canTwin = !!(skill.upcast && skill.upcast.perTarget) || (skill.multi || 0) > 0;
      if (!canTwin) return fail('「' + skill.name + '」无法因升环增加目标，不满足孪生法术的前提');
      ring += 1;                            // 有效环阶 +1（下面的"升环折算"块会据此加伤害/加目标）
      notes.push('孪生（有效环阶 ' + (skill.level || 0) + ' → ' + ring + '，法术位仍按 ' + pay + ' 环支付）');
    }
    if (has('empowered')) {
      if (!skill.damageDiceSides && !(skill.save && skill.save.dice)) return fail('「' + skill.name + '」没有伤害掷骰，无法强效');
      out.mmEmpowered = true;
      notes.push('强效（重掷最多 ' + chaMod + ' 枚伤害骰）');
    }
    if (has('seeking')) {
      if (!(skill.target === 'unit' && skill.damageDiceSides && !skill.save && !skill.autoHit)) {
        return fail('「' + skill.name + '」不进行法术攻击检定，无法追踪');
      }
      out.mmSeeking = true;
      notes.push('追踪（未命中时重投 d20）');
    }
    if (has('heightened')) {
      if (!skill.save) return fail('「' + skill.name + '」不迫使豁免，无法升阶');
      if (!ts.length) return fail('升阶法术需要先指定目标');
      out.mmHeightenedIds = [ts[0].id];
      notes.push('升阶（' + ts[0].name + ' 的豁免具有劣势）');
    }
    if (has('careful')) {
      if (!skill.save) return fail('「' + skill.name + '」不迫使豁免，无法谨慎');
      /* 官方：消耗 1 点，选择最多等同于魅力调整值数量的生物（至少 1），令其自动通过豁免。
         原型无目标选择弹层 ⇒ **自动代决为"只保友方"**（把敌人也保下来毫无意义）：
         同一阵营的目标按 `targets` 顺序取前 chaMod 个；范围内没有友方就视为没保护到人（日志写明）。 */
      const allies = ts.filter(t => !!t.isPlayer === !!attacker.isPlayer).slice(0, chaMod);
      const picked = allies;
      out.mmProtect = picked.map(t => t.id);
      notes.push('谨慎（' + (picked.length ? picked.map(t => t.name).join('/') + ' 自动通过豁免且不受伤害'
        : '范围内无友方，未保护任何人') + '，至多 ' + chaMod + ' 个）');
    }
    if (has('extended')) {
      const hasDur = !!skill.concentration || (skill.applyEffects || []).some(e => e.duration > 0);
      if (!hasDur) return fail('「' + skill.name + '」没有持续时间，无法延效');
      if ((skill.applyEffects || []).some(e => e.duration > 0)) {
        out.applyEffects = skill.applyEffects.map(e => e.duration > 0 ? Object.assign({}, e, { duration: e.duration * 2 }) : e);
      }
      out.mmConcAdv = true;
      notes.push('延效（持续时间 ×2' + (skill.concentration ? '，维持专注的豁免具有优势' : '') + '）');
    }
    if (has('transmuted')) {
      const list = (OD.METAMAGIC.find(m => m.id === 'transmuted') || { mech: {} }).mech.transmute || [];
      const cur = this._dmgTypeOf(skill, skill.save && skill.save.type);
      const curEn = Object.keys(TYPE_ALIAS).find(k => list.indexOf(k) !== -1 && TYPE_ALIAS[k] === cur) || null;
      if (!curEn) return fail('「' + skill.name + '」的伤害类型不在可转化的 6 种之内（强酸/冷冻/火焰/闪电/毒素/雷鸣）');
      const want = (opts.mmOpts && opts.mmOpts.transmuted) || null;
      if (!want || list.indexOf(want) === -1) return fail('转化法术必须指定目标伤害类型（强酸/冷冻/火焰/闪电/毒素/雷鸣）');
      if (want === curEn) return fail('转化法术的目标类型不能与原类型相同');
      const cn = TYPE_ALIAS[want];
      out.dmgType = cn;
      if (skill.save) out.save = Object.assign({}, skill.save, { type: cn });
      // tags 同步改（龙族血统元素亲和/元素导师都读 tags）——不跟着改会让"转成火焰"吃不到火焰加成
      out.tags = (skill.tags || []).map(t => (TYPE_ALIAS[t] === cur ? want : t));
      notes.push('转化（' + cur + ' → ' + cn + '）');
    }
    // ⚠ 这里**不扣术法点**：本方法只做校验 + 把效果写进 skill 副本，扣点在 `performSkill`
    //    的"所有门控通过之后"（否则"动作已用/法术位耗尽"这类早退会把点数吞掉）。
    return { skill: out, ring, payRing: pay, cost, note: notes.join('；') };
  }

  /* ============================================================
     2026-10-06 Phase 4（计划 1.1 收尾）：**伤害骰纯计算**抽到一处
     ------------------------------------------------------------------
     原先「掷 N 枚 dM 再求和」在四个消费点各写一遍（攻击路径 / 豁免路径 / 分段伤害 / 武器特效），
     各自的解析规则还不一致（有的认 `+K`、有的不认）⇒ 抽成两个**纯**函数：
       · `_rollDiceExpr(expr)`    —— `'2d6+3'` → 点数（**解析不出返回 0**：不猜、不崩、也不消耗骰序）
       · `_rollDamageParts(spec)` —— `{count,sides,bonus,boost,rerollLow,savage}` → `{total,values,lowAfterReroll}`
     ⚠ **纯**：只碰 `this._dice`，不写日志、不改单位 —— 日志留在调用点（各处文案不同，塞进来会串味）。
     ============================================================ */
  _rollDiceExpr(expr) {
    const m = /^\s*(\d+)d(\d+)\s*([+-]\s*\d+)?\s*$/.exec(String(expr == null ? '' : expr));
    if (!m) return 0;
    return this._rollDamageParts({ count: +m[1], sides: +m[2],
      bonus: m[3] ? parseInt(m[3].replace(/\s+/g, ''), 10) : 0 }).total;
  }
  _rollDamageParts(spec) {
    const s = spec || {};
    const cnt = Math.max(0, +s.count || 0), sides = +s.sides || 0;
    const out = { total: +s.bonus || 0, values: [], lowAfterReroll: [] };
    const boost = s.boost || (v => v);
    const rl = +s.rerollLow || 0;   // 巨武器战斗：掷出 ≤ rl 就重掷一次（**必须接受新值**）
    const rollOnce = () => {
      let v = boost(this._dice.roll(sides));
      if (rl && v <= rl) v = boost(this._dice.roll(sides));
      return v;
    };
    for (let i = 0; i < cnt; i++) {
      const one = s.savage ? Math.max(rollOnce(), rollOnce()) : rollOnce();   // 凶蛮打手：两次取高
      if (rl && one <= rl) out.lowAfterReroll.push(one);   // 调用点据此写「重掷后仍为 N」日志
      out.values.push(one);
      out.total += one;
    }
    return out;
  }

  /** 强效法术（超魔法）：把已掷出的伤害骰里**最低的 N 枚重掷**（必须接受新值），返回净增伤害。
   *  N = max(1, 魅力调整值)，且不超过骰数。`vals` 会被就地占用（重掷过的置为 Infinity 不再被选中）。
   *  ⚠ 只对"本次施法"生效——标记挂在 skill 副本上（`skill.mmEmpowered`），不落在单位身上。 */
  _empoweredReroll(attacker, skill, vals, sides, boost) {
    if (!skill || !skill.mmEmpowered || !vals.length) return 0;
    const n = Math.min(vals.length, Math.max(1, this._mod(attacker.cha || 10)));
    let gained = 0, done = 0;
    for (let k = 0; k < n; k++) {
      let idx = -1, low = Infinity;
      for (let i = 0; i < vals.length; i++) if (vals[i] < low) { low = vals[i]; idx = i; }
      if (idx < 0) break;
      const nv = boost ? boost(this._dice.roll(sides)) : this._dice.roll(sides);
      gained += nv - low;
      vals[idx] = Infinity;
      done++;
    }
    this._log('强效法术（超魔法）：重掷 ' + done + ' 枚最低伤害骰（' + (gained >= 0 ? '+' : '') + gained + '）');
    return gained;
  }

  /**
   * 灵活施法（2026-09-21 P2，术士 L2 官方）：以一个**附赠动作**双向兑换术法点与法术位。
   * · `mode === 'slot'`：术法点 → 法术位（1 环 2 点 / 2 环 3 点 / 3 环 5 点 / 4 环 6 点 / 5 环 7 点；
   *   **不能生成高于 5 环的位**，也不能超过该环上限）。
   * · `mode === 'point'`：消耗一枚法术位换回等于其**环阶**的术法点（同样只到 5 环；封顶 `spMax`）。
   * 动作槽不在此校验（调用方先 `useBonus()`）——本方法只管资源守恒，便于单测。
   * @returns {boolean} 是否成功（失败已写日志）
   */
  flexibleCast(actor, mode, ring) {
    if (!actor || actor.isDead || actor.isDown) return false;
    const r = Math.floor(ring || 0);   // ⚠ 这里**不能钳制**到 1-5：环阶非法必须被下面的价目表判为失败（钳制会把 6 环悄悄当成 5 环）
    if (mode === 'slot') {
      const cost = OD.SORCERY_SLOT_COST[r] || 0;
      const cur = (actor.spellSlots || {})[r] || 0;
      const max = (actor.spellSlotMax || {})[r];
      if (!cost) { this._log('灵活施法：只能生成 1-5 环的法术位'); return false; }
      if ((actor.sp || 0) < cost) { this._log('灵活施法：术法点不足（生成 ' + r + ' 环位需 ' + cost + ' 点，剩 ' + (actor.sp || 0) + '）'); return false; }
      if (max == null) { this._log('灵活施法：' + actor.name + ' 未达到 ' + r + ' 环法术位'); return false; }
      if (cur >= max) { this._log('灵活施法：' + r + ' 环法术位已满（' + cur + '/' + max + '）'); return false; }
      actor.sp -= cost;
      actor.spellSlots[r] = cur + 1;
      this._log('✨ 灵活施法：' + actor.name + ' 消耗 ' + cost + ' 点术法点生成 1 枚 ' + r + ' 环法术位（' +
        actor.spellSlots[r] + '/' + max + '；术法点剩 ' + actor.sp + '/' + (actor.spMax || actor.sp) + '）');
    } else {
      const cur = (actor.spellSlots || {})[r] || 0;
      if (!OD.SORCERY_SLOT_COST[r]) { this._log('灵活施法：只能消耗 1-5 环的法术位'); return false; }
      if (cur <= 0) { this._log('灵活施法：没有可用的 ' + r + ' 环法术位'); return false; }
      const cap = actor.spMax || 0;
      actor.spellSlots[r] = cur - 1;
      actor.sp = cap ? Math.min(cap, (actor.sp || 0) + r) : (actor.sp || 0) + r;
      this._log('✨ 灵活施法：' + actor.name + ' 消耗 1 枚 ' + r + ' 环法术位换回 ' + r + ' 点术法点（剩 ' +
        actor.sp + (cap ? '/' + cap : '') + '）');
    }
    this._fire(this._listeners.combatantChanged, actor);
    return true;
  }

  /**
   * 攻击检定（2024 新法术扩展）：
   * - 目标反应「护盾术」（opts.reaction.id === 'shield'）：本次攻击目标 AC +5（每回合一次反应，不占动作/附赠）
   * - 剑刃防护：目标有 blade-ward → 攻击检定 -1d4
   * - 猎人印记：目标被标记 → 命中伤害额外 +1d6（力场）
   * 伤害统一走 _dealDamage（tempHp 吸收 → 倒地/死亡判定）
   */
  /**
   * 通用效果数值修正表（2026-08-22 法术效果实现）：
   * EFFECT_AC：目标身上的效果 → AC 修正；EFFECT_ATK：攻击者身上的效果 → 攻击检定修正。
   * 骰子类修正（bless +1d4 / bane -1d4 / blade-ward）在 _resolveAttack 内单独处理。
   */
  static get EFFECT_AC() {
    return { haste: 2, 'shield-of-faith': 2, slow: -2, barkskin: 2, 'warding-bond': 1 };   // 2026-08-23 树肤术 AC+2；2026-09-10 守护之链 AC+1
  }
  static get EFFECT_ATK() {
    return { haste: 2, slow: -2, 'magic-weapon': 1 };                  // 2026-08-23：魔化武器 +1
  }

  /**
   * 形状命中计算（视图层技能区域用，规则层纯函数可单测；坐标为 px，CELL = 每格像素）：
   * hitRing：以 (cx,cy) 为中心、半径 radius 格的圆环（宽 1 格）内单位——召雷术/圣洁灵光等自身环状 AOE
   * hitLine：从 (x1,y1) 向 (x2,y2) 方向延伸 length 格、宽 width 格的线状矩形内单位——闪电束/雷鸣波/阳炎射线；
   *          线段即矩形中心线（视图层预览已按此对齐）；施法者自身排除由视图层 filter 处理
   */
  static hitRing(units, cx, cy, radius, CELL, tr) {
    return (units || []).filter(t => {
      if (!t || !t.isAlive) return false;
      const d = Math.hypot(t.x - cx, t.y - cy);
      // 边缘判定（2026-08-23 用户定）：环带与目标头像圆相交（相切不算）——体型大的单位更容易被波及
      return d < (radius + 0.5) * CELL + tr && d > (radius - 0.5) * CELL - tr;
    });
  }
  static hitLine(units, x1, y1, x2, y2, length, width, CELL, tr) {
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const ex = x1 + ux * length * CELL, ey = y1 + uy * length * CELL;
    const segLen = Math.hypot(ex - x1, ey - y1) || 1;
    return (units || []).filter(t => {
      if (!t || !t.isAlive) return false;
      // 点到线段距离（投影钳制在 [0,1]）
      const proj = ((t.x - x1) * (ex - x1) + (t.y - y1) * (ey - y1)) / (segLen * segLen);
      const px = x1 + Math.max(0, Math.min(1, proj)) * (ex - x1);
      const py = y1 + Math.max(0, Math.min(1, proj)) * (ey - y1);
      return Math.hypot(t.x - px, t.y - py) <= width * CELL / 2 + tr;
    });
  }
  /** hitCone：以 (x1,y1) 为顶点、向 (x2,y2) 方向延伸 length 格、远端全宽 width 格的等腰三角形
   *  （5e 锥形——寒冰锥/龙息吐息；官方锥形远端宽度 = 长度）。半宽沿轴向从顶点 0 线性增长到远端 half，
   *  判定 = 投影在 [0, L] 内且到中心线距离 ≤ 该处半宽 + tr 容差；顶点后方（proj < 0）排除；
   *  施法者自身排除由视图层 filter 处理 */
  static hitCone(units, x1, y1, x2, y2, length, width, CELL, tr) {
    const L = length * CELL;
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const half = width * CELL / 2;
    return (units || []).filter(t => {
      if (!t || !t.isAlive) return false;
      const dx = t.x - x1, dy = t.y - y1;
      const proj = dx * ux + dy * uy;                 // 沿锥轴投影（顶点 = 0）
      if (proj < -tr) return false;                   // 顶点后方
      const w = proj / L * half;                      // 该处半宽（线性 0 → 远端 half）
      return proj <= L + tr && Math.abs(dx * uy - dy * ux) <= w + tr;
    });
  }
  /** 墙判定（2026-08-23 墙机制：火墙/冰墙/力场墙/棘墙 = 线形持续区域）：
   *  hitWall(fx, px, py, tr)：点 (px,py) 是否在墙内（点到线段距离 ≤ 半宽 × CELL + tr 容差）——回合开始伤害/落点判定
   *  crossWall(fx, x1,y1,x2,y2)：移动线段与墙线段是否相交——穿越判定（block 墙拒绝 / 非 block 墙受伤）
   *  fx.wall = { ax, ay, bx, by, width }（像素线段）；纯几何函数可单测 */
  static hitWall(fx, px, py, CELL, tr) {
    const w = fx.wall || fx;
    const dx = w.bx - w.ax, dy = w.by - w.ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - w.ax) * dx + (py - w.ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (w.ax + t * dx), py - (w.ay + t * dy)) <= (w.width || 1) * (CELL || 46) / 2 + (tr || 0);
  }
  static crossWall(fx, x1, y1, x2, y2) {
    const w = fx.wall || fx;
    const d1 = (w.bx - w.ax) * (y1 - w.ay) - (w.by - w.ay) * (x1 - w.ax);
    const d2 = (w.bx - w.ax) * (y2 - w.ay) - (w.by - w.ay) * (x2 - w.ax);
    if (d1 * d2 > 0) return false;   // 同侧不相交
    const d3 = (x2 - x1) * (w.ay - y1) - (y2 - y1) * (w.ax - x1);
    const d4 = (x2 - x1) * (w.by - y1) - (y2 - y1) * (w.bx - x1);
    return d3 * d4 <= 0;
  }

  _resolveAttack(attacker, target, advantage, skill, autoHit, opts) {
    let roll = 0, total = 0, isCrit = false;
    let hit = autoHit;   // 魔法飞弹类：无需检定直接命中
    // 猛力攻击（2026-08-23 专长：巨武器大师/神射手）：攻击检定 -5、命中伤害 +10——autoHit 技能也需读取
    const powerAtk = !!(skill && skill.powerAttack);
    // 装备武器（2026-08-26 武器骰生效）：普攻/近战/远程/副手/武器类职业动作取**装备**武器——
    // 魔法武器 +N（bonus）同时作用于攻击检定与伤害；职业默认武器（equipped 缺省）不生效，
    // 伤害回退单位自身 damageDice（武僧徒手/法师匕首等保持原行为）
    const isWeaponSkill = !skill || skill.category === 'action' || skill.id === 'offhand-attack';
    let wpn = null, wBonus = 0;
    if (isWeaponSkill && attacker.weapons) {
      wpn = skill && skill.id === 'offhand-attack' ? attacker.weapons.off
        : skill && skill.id === 'ranged-shoot' ? attacker.weapons.ranged
        : attacker.weapons.main;
      if (wpn && wpn.equipped && wpn.dice) {
        const wm = String(wpn.dice).match(/^(\d+)d(\d+)$/);
        // 武器骰真正参与才加魔法加值：技能自带骰（投掷物品/怪物动作）不沾武器 +N
        if (wm && (!skill || !skill.damageDiceSides || skill.id === 'offhand-attack')) wBonus = wpn.bonus || 0;
        else wpn = null;
      } else wpn = null;
    }
    /* 魔能祈唤·进阶契约武器（2026-09-21 P3，XGE）：契约武器在**攻击检定与伤害**上 +1。
       ⚠ 原型契约武器由 `OD.buildWeapons` 生成时**没有 equipped 标记** ⇒ 走不到上面的 `wBonus`，
         故按"持刃之魔契的主手武器攻击"在这里补上（与官方"契约武器 +1"等效；未区分是否真手持契约武器）。 */
    if (attacker.invMech && attacker.invMech.pactPlus && attacker.pactBoon === 'blade' &&
        isWeaponSkill && (!skill || skill.id === 'melee-attack' || skill.category === 'action')) {
      wBonus += attacker.invMech.pactPlus;
    }
    // 战技反应/缴械状态（2026-08-26）：函数顶层声明——检定的赋值在 autoHit 分支之前，伤害段读取
    let parryAmt = 0, disarmed = false, uncannyDodged = false;   // uncannyDodged：直觉闪避（盗贼 L5）——需跨"检定段/伤害段"两个作用域
    /* 守护（2026-09-21 P1 战斗风格）：**目标身边 5 尺内**有持盾的友方「守护」者时，本次攻击**劣势**。
       ⚠ 官方是那位守护者的**反应**（原型无反应弹窗 → 自动代决并替他消耗反应槽，与拨挡飞弹/直觉闪避同口径）。
       ⚠ 必须放在**掷骰之前**（劣势会多掷一颗 d20，顺序敏感）。 */
    let protector = null;
    if (!target.isDown && target.isAlive) {
      protector = this.combatants.find(c => {
        if (!c || c === target || !c.isAlive || c.isDown) return false;
        if (!!c.isPlayer !== !!target.isPlayer) return false;            // 仅同阵营友方
        if (!c.fstyle || !c.fstyle.allyDisadv) return false;
        if (c.fstyle.needsShield && !this._hasShield(c)) return false;   // 须持盾
        const d = Math.hypot((c.x || 0) - (target.x || 0), (c.y || 0) - (target.y || 0));
        return d <= 6.5 * 9.2;                                          // 5 尺（46px = 5 尺 → 6.5 格容差，同麻痹近战判定）
      }) || null;
    }
    // 目标反应结算先于检定（护盾术对本次攻击生效；倒地者无法反应）
    let shieldUsed = false;
    if (opts && opts.reaction && opts.reaction.id === 'shield' && !this._reactionUsed && !target.isDown && target.isAlive) {
      shieldUsed = true;
      this._reactionUsed = true;
      this._log(target.name + ' 反应「护盾术」：AC +5（' + (target.armorClass + 5) + '）');
    }
    // 炼狱叱喝（2026-08-23 0-1 环战斗化）：目标反应反伤——攻击者敏捷豁免（DC12）失败受 2d10 火焰（成功减半）
    // 豁免者与受伤者 = 攻击者本人（_resolveSave 的第二参数既是豁免者也是伤害接收者）
    if (opts && opts.reaction && opts.reaction.id === 'hellish-rebuke' && !this._reactionUsed && !target.isDown && target.isAlive) {
      this._reactionUsed = true;
      this._log(target.name + ' 反应「炼狱叱喝」：反手火焰灼烧 ' + attacker.name + '！');
      this._resolveSave(attacker, attacker, { stat: 'dex', dc: 12, type: '火焰', dice: '2d10', halfOnSuccess: true }, null);
    }
    // 防御式决斗（2026-08-23 专长）：被近战攻击命中时反应 AC +2（熟练加值简化）
    let duelistUsed = false;
    if (opts && opts.reaction && opts.reaction.id === 'defensive-duelist' && !this._reactionUsed && !target.isDown && target.isAlive) {
      duelistUsed = true;
      this._reactionUsed = true;
      this._log(target.name + ' 反应「防御式决斗」：AC +2（' + (target.armorClass + 2) + '）');
    }
    // 庇护术（2026-08-23 0-1 环战斗化）：目标被庇护 → 攻击者感知豁免（DC12）失败则本次攻击无效
    let sanctuaryBlocked = false;
    if (!autoHit && target.effects && target.effects.some(e => e.id === 'sanctuary') && !target.isDown && target.isAlive) {
      const sr = this._dice.roll(20) + this._mod(attacker.wis || 10);
      if (sr < 12) {
        sanctuaryBlocked = true;
        this._log(target.name + ' 的庇护术生效：' + attacker.name + ' 感知豁免失败（' + sr + ' < DC12）——攻击无效');
      }
    }
    if (!autoHit) {
      // 状态机制攻击修正：效果级优劣势与技能级合并（同向不叠加，异向抵消，取净方向）
      let effMod = 0;

      (attacker.effects || []).forEach(e => {
        if ((e.tags || []).includes('atk-adv')) effMod++;
        if ((e.tags || []).includes('atk-dis')) effMod--;
      });
      (target.effects || []).forEach(e => {
        if ((e.tags || []).includes('tgt-adv')) effMod++;
        if ((e.tags || []).includes('tgt-dis')) effMod--;
      });
      /* 2026-10-01【手册与数据库】MOD 新字段 `advantageVs`（用户第 6o 条：「对含此 tag 的目标才优势：
         改下拉菜单**并实现**」）。官方技能数据里没有这个字段，所以这里是**零基线影响**的新维度：
         目标身上（效果 tag 或自身 tags）命中其中任意一个 ⇒ 本次攻击 +1 优势，走的就是既有的 effMod 计数。 */
      if (skill && skill.advantageVs && skill.advantageVs.length) {
        const tset = {};
        (target.effects || []).forEach(e => (e.tags || []).forEach(t => { tset[t] = 1; }));
        (target.tags || []).forEach(t => { tset[t] = 1; });
        const hitTag = skill.advantageVs.filter(t => tset[t]);
        if (hitTag.length) { effMod++; this._log('对含「' + hitTag[0] + '」的目标：本次攻击取得优势'); }
      }
      // 强令对决（2026-08-23）：攻击者被挑战——它攻击挑战者（施法者）以外的目标时劣势
      (attacker.effects || []).forEach(e => {
        if (e.id === 'compelled-duel' && e.casterId !== target.id) effMod--;
      });
      // 回避（2026-08-23 通用动作）：目标执行回避 → 敌人对其攻击劣势
      if (target.effects && target.effects.some(e => e.id === 'dodging')) effMod--;
      /* 守护（P1 战斗风格）：目标身边持盾的「守护」友方迫使本次攻击劣势（自动替他消耗反应槽） */
      if (protector && !this._reactionUsed) {
        this._reactionUsed = true;
        effMod--;
        this._log('守护（战斗风格）：' + protector.name + ' 用反应挡在 ' + target.name + ' 身前——本次攻击**劣势**');
        this._fire(this._listeners.combatantChanged, protector);
      }
      const adv0 = Math.max(-1, Math.min(1, advantage + Math.sign(effMod)));
      /* 飘忽不定（2026-09-21 盗贼 L18，官方）：除非你处于**失能**状态，否则以你为目标的攻击检定
         **无法取得优势**。⇒ 把"净优势"压平为 0（劣势照常保留——官方只禁优势）。
         ⚠ 放在掷骰**之前**（优势会多掷一颗 d20，顺序敏感）。 */
      let adv = adv0;
      if (adv > 0 && target.elusive && !this._inactive(target)) {
        adv = 0;
        this._log('飘忽不定：' + target.name + ' 身形飘忽——本次攻击**无法取得优势**');
      }
      // 法术狙击（2026-08-23 专长）：远程法术攻击重击范围翻倍（19-20 即重击）
      const critRange = (attacker.feats || []).includes('spell-sniper') &&
        skill && (skill.category === 'spell' || skill.category === 'cantrip') && (skill.range || 0) > 5 ? 19 : 20;
      // 暴击判定：任一颗 d20 ≥ 重击范围即暴击（优势/劣势取高低后仍按任一骰判定）
      if (adv > 0) { const a = this._dice.roll(20), b = this._dice.roll(20); roll = Math.max(a, b); isCrit = a >= critRange || b >= critRange; }
      else if (adv < 0) { const a = this._dice.roll(20), b = this._dice.roll(20); roll = Math.min(a, b); isCrit = a >= critRange || b >= critRange; }
      else { roll = this._dice.roll(20); isCrit = roll >= critRange; }
      // 官方命中加值（2026-08-25 怪物动作技能带 hit 字段——多武器命中不同；玩家技能无 hit 用 attackBonus）；
      // 法器法术攻击加值（2026-08-26）：法术/戏法 +spellAtkBonus（+N 虔信护符/奥法秘典/战法师魔杖等装备生效）
      const spellAtk = (skill && (skill.category === 'spell' || skill.category === 'cantrip')) ? (attacker.spellAtkBonus || 0) : 0;
      /* 箭术（2026-09-21 P1 战斗风格）：**远程武器攻击**检定 +2。
         判据 = `ranged-shoot` 技能 id（怪物远程动作与玩家射箭都走它）。 */
      const isRangedWeaponAtk = !!(skill && skill.id === 'ranged-shoot');
      const styleAtk = (attacker.fstyle && attacker.fstyle.atkRanged && isRangedWeaponAtk) ? attacker.fstyle.atkRanged : 0;
      if (styleAtk) this._log('箭术（战斗风格）：' + attacker.name + ' 的远程攻击检定 +' + styleAtk);
      const hitBonus = (skill && skill.hit != null) ? skill.hit : attacker.attackBonus + spellAtk;
      total = roll + hitBonus + wBonus + styleAtk + (powerAtk ? -5 : 0);   // wBonus：魔法武器 +N（2026-08-26）
      // 力竭：d20 检定 -2×等级
      const ex = (attacker.effects || []).find(e => e.id === 'exhausted');
      if (ex && ex.level) total -= ex.level * 2;
      // 通用效果修正（2026-08-22 法术效果实现）：
      // AC 修正（加速术/信仰守护 +2、迟缓术 -2）与攻击检定修正（加速术 +2、迟缓术 -2）
      let acFix = 0;
      // 灵巧步法（2026-08-26 战技）：效果带动态 acFix 值（1d8），优先于静态表
      (target.effects || []).forEach(e => { acFix += (e.acFix != null ? e.acFix : (CombatCore.EFFECT_AC[e.id] || 0)); });
      (attacker.effects || []).forEach(e => { total += (CombatCore.EFFECT_ATK[e.id] || 0); });
      // 剑刃防护：目标有 blade-ward → 攻击检定 -1d4；灾祸术：攻击者有 bane → 攻击检定 -1d4
      let ward = false;
      if (target.effects && target.effects.some(e => e.id === 'blade-ward')) {
        total -= this._dice.roll(4);
        ward = true;
      }
      let bane = false;
      if (attacker.effects && attacker.effects.some(e => e.id === 'bane')) {
        total -= this._dice.roll(4);
        bane = true;
      }
      // 祝福术：攻击者有 bless → 攻击检定 +1d4（与灾祸术对称，2026-08-22 职业扩充）
      let blessed = false;
      if (attacker.effects && attacker.effects.some(e => e.id === 'bless')) {
        total += this._dice.roll(4);
        blessed = true;
      }
      // 卓越骰（2026-08-24 子职业·战斗大师）：攻击检定 +1d8
      if (attacker.effects && attacker.effects.some(e => e.id === 'superiority')) total += this._dice.roll(8);
      // 凝神聚气（2026-09-21 武僧 TCE L5）：效果带 `atkFlat` → 本次攻击检定直接加值，**用掉即消耗**
      // （官方为"未命中时花 1-3 点气各 +2"，原型简化为先花 1 点给下一次 +2）
      const faEff = (attacker.effects || []).find(e => e.atkFlat);
      if (faEff) {
        total += faEff.atkFlat;
        this._log('凝神聚气：' + attacker.name + ' 的攻击检定 +' + faEff.atkFlat);
        this.removeEffect(attacker, faEff.id);
      }
      // 缴械（2026-08-26 战技·被缴械者徒手作战）：**攻击者**带 disarmed → 攻击检定 -2（原型简化）
      disarmed = !!(attacker.effects && attacker.effects.some(e => e.id === 'disarmed'));
      if (disarmed) total -= 2;
      const ac = target.armorClass + (shieldUsed ? 5 : 0) + (duelistUsed ? 2 : 0) + acFix;
      hit = total >= ac;
      if (isCrit) hit = true;            // 自然 20 必中（暴击）
      else if (roll === 1) hit = false;  // 自然 1 必失
      /* 追踪法术（2026-09-21 P2 超魔法，2024 版 = 1 术法点）：**法术攻击检定未命中**时重投那颗 d20，
         必须使用重投结果。术法点已在 `performSkill._applyMetamagic` 扣除，`skill.mmSeeking` 即"本次已付费"。
         ⚠ 只重投 d20：祝福/灾祸/剑刃防护/力竭等**已于本次检定掷过的修正**照旧沿用（用差值补齐）。 */
      if (!hit && skill && skill.mmSeeking && (skill.category === 'spell' || skill.category === 'cantrip')) {
        const flat = roll + hitBonus + wBonus + styleAtk + (powerAtk ? -5 : 0);
        const delta = total - flat;             // 已掷出的浮动修正（bless/bane/ward/效果等）
        const r2 = this._dice.roll(20);
        roll = r2;
        total = r2 + hitBonus + wBonus + styleAtk + (powerAtk ? -5 : 0) + delta;
        isCrit = r2 >= critRange;
        hit = isCrit || (r2 !== 1 && total >= ac);
        this._log('追踪法术（超魔法）：' + attacker.name + ' 重投攻击检定 d20=' + r2 +
          '（总值 ' + total + ' vs AC ' + ac + '）→ ' + (hit ? '命中' : '仍未命中'));
      }
      // 2026-09-02 麻痹（官方）：攻击者处于目标 5 尺内时，命中即重击（怪物定身同样适用——同一效果）
      if (hit && this._paralyzedNear(target, attacker)) {
        isCrit = true;
        this._log('⚔ 目标被麻痹——' + attacker.name + ' 的命中直接造成重击！');
      }
      if (sanctuaryBlocked) hit = false; // 庇护术：攻击者豁免失败攻击无效（暴击也被挡——5e 庇护可挡暴击）
      /* 幸运一击（2026-09-21 盗贼 L20，官方）：攻击**未命中**时可直接把判定改为**命中**。
         原型走"先蓄势、命中判定后触发"（同震慑拳/凝神聚气的做法），效果用掉即消耗。 */
      if (!hit && attacker.effects && attacker.effects.some(e => (e.tags || []).includes('next-miss'))) {
        const lm = attacker.effects.find(e => (e.tags || []).includes('next-miss'));
        this.removeEffect(attacker, lm.id);
        hit = true;
        this._log('🍀 幸运一击：' + attacker.name + ' 把这次**未命中**改判为**命中**！');
      }
      /* 直觉闪避（2026-09-21 盗贼 L5，官方）：被**看得见的**敌人命中时，可用**反应**让该次攻击伤害**减半**。
         原型无反应弹窗 ⇒ 自动代决（每回合仍只吃一次反应槽；已倒地者不触发）。放在伤害段之前。
         ⚠ 标志位必须用**函数顶层**声明的 `uncannyDodged`：检定段与伤害段是两个兄弟作用域，
           在这里 `let` 出来的变量到伤害段就取不到了（本轮踩过 `ReferenceError: uncanny is not defined`）。 */
      if (hit && target.uncannyDodge && !target.isDown && target.isAlive && !this._reactionUsed) {
        this._reactionUsed = true;
        uncannyDodged = true;
        this._log('直觉闪避：' + target.name + ' 用反应让这次攻击的伤害**减半**');
      }
      const advTag = adv > 0 ? '（优势）' : adv < 0 ? '（劣势）' : '';
      const effTag = acFix ? (acFix > 0 ? '（AC +' + acFix + '）' : '（AC ' + acFix + '）') : '';
      const atkTag = CombatCore.EFFECT_ATK && Object.keys(CombatCore.EFFECT_ATK).some(k =>
        (attacker.effects || []).some(e => e.id === k)) ? '（效果攻击修正）' : '';
      /* 2026-09-26 用户第 3 项：**自然 20 / 自然 1 要醒目报出**（大成功=必中且暴击，大失败=必失）。
         攻击检定本来就是规矩绑定的（见上面 `isCrit`/`roll===1` 两行），这里只加显式提示。 */
      const natTag = (roll === 20) ? '【大成功】' : (roll === 1) ? '【大失败】' : '';
      this._log(natTag + attacker.name + ' 攻击 ' + target.name + advTag + '：d20=' + roll +
        '（' + roll + '+' + hitBonus + (wBonus ? '+' + wBonus : '') + '=' + total + ' vs AC ' + ac + '）→ ' + (hit ? '命中' : '未命中') +
        (isCrit ? '（💥 暴击！）' : '') +
        (ward ? '（剑刃防护 -1d4）' : '') + (bane ? '（灾祸 -1d4）' : '') + (blessed ? '（祝福术 +1d4）' : '') +
        (wBonus ? '（魔法武器 +' + wBonus + '）' : '') +
        (spellAtk ? '（法器 +' + spellAtk + '）' : '') + (disarmed ? '（缴械 -2）' : '') +
        effTag + atkTag);
      // 格挡（2026-08-26 战技·反应）：被近战攻击命中 → 反应减伤 1d8 + 敏捷修正（在伤害段扣减）
      if (hit && opts && opts.reaction && opts.reaction.id === 'parry' && !this._reactionUsed && !target.isDown && target.isAlive) {
        this._reactionUsed = true;
        parryAmt = this._dice.roll(8) + this._mod(target.dex || 10);
        this._log(target.name + ' 反应「格挡」：减伤 ' + parryAmt + '（1d8 + 敏捷修正）');
      }
      // 反击（2026-08-26 战技·反应）：敌人近战攻击未命中 → 反应近战反击（命中附加卓越骰伤害；递归走普攻不再触发反应）
      if (!hit && opts && opts.reaction && opts.reaction.id === 'riposte' && !this._reactionUsed && !target.isDown && target.isAlive) {
        this._reactionUsed = true;
        this._log(target.name + ' 反应「反击」：对 ' + attacker.name + ' 发动近战反击！');
        const rr = this._resolveAttack(target, attacker, 0, null, false, null);
        if (rr && rr.hit && attacker.isAlive && !attacker.isDead) {
          const rd = this._dice.roll(8);
          this._log('反击（战技）：卓越骰附加 ' + rd + ' 点伤害');
          this._dealDamage(attacker, rd, '反击', target, null);
        }
      }
    } else {
      this._log(attacker.name + ' 使用「' + (skill ? skill.name : '') + '」命中 ' + target.name + '（无需检定）');
    }

    let damage = 0;
    let targetDowned = false, targetDied = false;
    if (hit) {
      // 技能自带伤害骰/加值优先，否则用攻击者武器；damageCount 支持 2d8 类多骰（逐枚掷）
      let sides = (skill && skill.damageDiceSides) || attacker.damageDiceSides;
      const bonus = (skill && skill.damageBonus != null) ? skill.damageBonus : attacker.damageBonus;
      let cnt = (skill && skill.damageCount) || attacker.damageCount || 1;   // 2026-08-31：普攻多骰（单位自身 damageCount）
      // 装备武器骰（2026-08-26 武器骰生效）：主手/副手/远程武器骰覆盖单位默认骰（上方 wpn 已按技能选槽）；
      // 副手攻击不附加属性加值（5e 双持规则）由 offhand-attack 技能的 damageBonus=0 保证
      if (wpn) {
        const wm = String(wpn.dice).match(/^(\d+)d(\d+)$/);
        if (wm) { sides = +wm[2]; cnt = Math.max(cnt, +wm[1]); }
      }
      // 2026-09-02 衰弱射线等 attackRollOnly（攻击检定型无伤法术）：不掷伤害、武器骰不兜底
      if (skill && skill.attackRollOnly) { sides = 0; cnt = 0; }
      /* 2026-10-12（图鉴动作机械化）：**固定伤害**动作（蝙蝠咬击「伤害：1点穿刺伤害」原文没有骰子）。
         与 attackRollOnly 走同一条"清零骰子"的路，真正的数值在下面 `damage` 的初值里加。
         ⚠ **必须放在 wpn 取武器骰之后**：否则装备了武器的单位会把武器骰兜底进来（1 点咬击变 1d8）。
         ⚠ 也**不参与暴击翻倍**：5e 的固定伤害不是骰（rolls = cnt*2 对 cnt=0 无影响）。 */
      if (skill && skill.flatDamage != null) { sides = 0; cnt = 0; }
      /* 2026-10-06 Phase 4（1.4 收尾）：`damagePartsMode: 'replace'` —— **分段就是这次攻击的全部伤害**：
         基础骰清零（武器骰 / 单位骰都不兜底），骰子只由 `damageParts` 逐段结算（固定加值与其它加值照常）。
         ⚠ **数据级字段**：表单上没有它（用户第 6q 条删掉了「多段伤害」那一行），要用就在面板的「原始 JSON」页签里写。
           不写 = 默认「附加段」（在基础伤害之外）——与 1.4 落地时的口径完全一致，官方数据一个字都不用改。 */
      if (skill && skill.damagePartsMode === 'replace' && Array.isArray(skill.damageParts) && skill.damageParts.length) { sides = 0; cnt = 0; }
      // 戏法随等级强化（官方：Lv5 骰数 ×2，Lv11 ×3，Lv17 ×4）——攻击型戏法（火焰箭等）；
      // 2026-09-02 修：怪物/敌人用 cr 折算（施法怪无 level 字段此前永不成长）；魔能爆除外——
      // EB 是"每射线独立检定"的多射线成长（下方 generic 分支按 tier 逐条 resolveAttack），不做单发多骰
      if (skill && skill.category === 'cantrip' && skill.level === 0 && skill.id !== 'eldritch-blast') {
        cnt *= this._cantripTier(attacker);
      }
      // 暴击：伤害**骰子数量翻倍**（巨剑 2d6+4 → 4d6+4），固定加值不翻倍（5e 重击规则）
      const rolls = isCrit ? cnt * 2 : cnt;
      // 凶蛮打手（2026-08-23 专长）：近战武器伤害骰两次取高
      const savageAtk = (attacker.feats || []).includes('savage-attacker') &&
        skill && (skill.id === 'melee-attack' || skill.id === 'offhand-attack');
      // 元素导师（2026-08-23 专长）：所选伤害类型的法术伤害骰不会掷出 1（1 视为 2）
      const eleAdept = (attacker.feats || []).includes('elemental-adept') && attacker.elementalAdept &&
        skill && (skill.tags || []).includes(attacker.elementalAdept);
      const boost = v => eleAdept ? Math.max(2, v) : v;
      damage = bonus + wBonus + (powerAtk ? 10 : 0) + (skill && skill.flatDamage != null ? skill.flatDamage : 0);
      // 猛力攻击：命中伤害 +10；wBonus：魔法武器 +N（2026-08-26）；flatDamage：固定伤害动作（2026-10-12）
      // 2026-09-21 P1：副手攻击标记——**必须在这里声明**（下面的巨武器判定与更后面的战斗风格段都要用；
      //   放到风格段里 declare 会让骰循环 TDZ 报错，本轮踩过一次）
      const isOffhandAtk = !!(skill && skill.id === 'offhand-attack');
      if (disarmed) damage -= 2;   // 缴械（2026-08-26 战技）：徒手作战伤害 -2（原型简化；固定值先减与后减等价）
      // 塑能学派（2026-08-24 子职业）：法术伤害 +1
      if (attacker.subclass === 'evocation' && skill && (skill.category === 'spell' || skill.category === 'cantrip')) damage += 1;
      // 龙族血统·元素亲和（2026-08-24 子职业）：火/寒/电系法术伤害 +1
      if (attacker.subclass === 'draconic' && skill && (skill.tags || []).some(t => t === 'fire' || t === 'cold' || t === 'electric')) damage += 1;
      // 风暴术士·风暴之力（2026-08-24 子职业）：雷鸣/闪电法术伤害 +2
      if (attacker.subclass === 'storm' && skill && (skill.tags || []).some(t => t === 'thunder' || t === 'electric')) damage += 2;
      /* 徒手战斗（2026-09-21 P1 战斗风格）：徒手打击伤害骰 d6；**没手持武器或盾牌**时改 d8。
         ⚠ 必须在 `sides/cnt` 定下来之后、掷骰之前覆盖（`rolls` 用的是 cnt，这里只改骰面）。 */
      let unarmedSides = 0;
      if (attacker.fstyle && attacker.fstyle.unarmedSides && this._isUnarmedAtk(attacker)) {
        const freeHands = !this._hasWeapon(attacker) && !this._hasShield(attacker);
        unarmedSides = (freeHands && attacker.fstyle.unarmedFreeSides) ? attacker.fstyle.unarmedFreeSides : attacker.fstyle.unarmedSides;
        if (unarmedSides > sides) {
          this._log('徒手战斗（战斗风格）：徒手伤害骰 d' + unarmedSides + (freeHands ? '（空手无盾）' : ''));
          sides = unarmedSides;
        }
      }
      /* 2026-10-06 Phase 4（1.1）：整段掷骰走 `_rollDamageParts`（纯计算），这里只保留口径判定与日志。
         巨武器战斗（2026-09-21 P1 战斗风格）：双手/两用近战武器的伤害骰掷出 1-2 → 重掷（**必须接受新值**）。 */
      const gwfOk = !!(attacker.fstyle && attacker.fstyle.rerollLow) &&
        (!skill || skill.id === 'melee-attack') && !isOffhandAtk &&
        !!(wpn ? (wpn.props || []).some(pp => pp === '双手' || pp === '两用') : (skill && skill.twoHanded));
      const rolled = this._rollDamageParts({ count: rolls, sides: sides, boost: boost,
        rerollLow: gwfOk ? attacker.fstyle.rerollLow : 0, savage: savageAtk });
      rolled.lowAfterReroll.forEach(one => this._log('巨武器战斗（战斗风格）：伤害骰重掷后仍为 ' + one + '（规则上必须接受）'));
      const dmgVals = rolled.values;   // 2026-09-21 P2：强效法术要按"每枚骰子的点数"重掷最低的 N 枚 → 逐枚留痕
      damage += rolled.total;
      // 强效法术（2026-09-21 P2 超魔法）：重掷最低的 N 枚伤害骰（**必须接受新值**）
      if (skill && skill.mmEmpowered) damage += this._empoweredReroll(attacker, skill, dmgVals, sides, boost);
      // 战技（2026-08-26 战斗大师）：攻击型战技命中额外 +1d8（精确攻击只加检定，不加伤害）
      if (skill && skill.maneuver && skill.maneuver !== 'precision' && hit) {
        const md = this._dice.roll(8);
        damage += md;
        this._log('战技「' + skill.name + '」卓越骰：额外造成 ' + md + ' 点伤害');
      }
      // 焰舌等武器特效（wfx，2026-08-26 非 +N 魔法效果）：装备武器命中时额外伤害骰——仅在武器骰真正参与结算时（wpn 已按条件选中）；
      // 暴击不翻倍（原型简化，与神恩/变巨术等附加骰一致）
      if (wpn && wpn.wfx && wpn.wfx.dice) {
        const fd = this._rollDiceExpr(wpn.wfx.dice);   // 2026-10-06 Phase 4（1.1）：同一处实现（顺带认 +K）
        if (fd > 0) {
          damage += fd;
          this._log(attacker.name + ' 的「' + wpn.name + '」武器特效：额外造成 ' + fd + ' 点' + (wpn.wfx.type || '') + '伤害');
        }
      }
      // 猎人·巨像屠夫（2026-08-24 子职业）：武器攻击命中受伤目标额外 +1d8（每回合一次，5e 猎人范型；
      // 普攻 performAttack 传 skill=null 也触发——凡非法术攻击皆算武器攻击）
      if (hit && attacker.subclass === 'hunter' && !this._colossusUsed &&
        (!skill || skill.category !== 'spell' && skill.category !== 'cantrip') &&
        target.hp < target.maxHp) {
        this._colossusUsed = true;
        const cd = this._dice.roll(8);
        damage += cd;
        this._log('巨像屠夫（猎人）：额外造成 ' + cd + ' 点伤害');
      }
      // 剑刃花式（2026-08-24 剑舞学院）：命中额外 +1d6
      if (skill && skill.id === 'blade-flourish') {
        const bf = this._dice.roll(6);
        damage += bf;
        this._log('剑刃花式（剑舞学院）：额外造成 ' + bf + ' 点伤害');
      }
      // 神圣武器（2026-08-24 奉献誓言）：命中附加魅力修正光耀伤害
      if (skill && skill.id === 'sacred-weapon') {
        const sw = Math.max(1, this._mod(attacker.cha || 10));
        damage += sw;
        this._log('神圣武器（奉献誓言）：圣光附加 ' + sw + ' 点光耀伤害');
      }
      /* ================= 2026-09-21 P1 战斗风格：伤害段 =================
         全部只读 `attacker.fstyle`（合并后的 mech），**不判 id**。 */
      if (attacker.fstyle) {
        const fsx = attacker.fstyle;
        const isOffhand = isOffhandAtk;
        const isMelee = !skill || skill.id === 'melee-attack' || isOffhand;
        const isThrown = !!(skill && (skill.id === 'throw' ||
          (skill.id === 'ranged-shoot' && wpn && (wpn.props || []).includes('投掷'))));
        // ① 对决：单手持一把近战武器且未同时持用其他武器 → +2
        // 官方只要求「未同时持用其他**武器**」——盾牌不是武器，所以持盾不影响对决
        if (fsx.dmgDueling && isMelee && !isOffhand && !this._hasOffhandWeapon(attacker)) {
          damage += fsx.dmgDueling;
          this._log('对决（战斗风格）：' + attacker.name + ' 单手近战伤害 +' + fsx.dmgDueling);
        }
        // ② 投掷武器战斗：投掷武器远程命中 → +2
        if (fsx.dmgThrown && isThrown) {
          damage += fsx.dmgThrown;
          this._log('投掷武器战斗（战斗风格）：伤害 +' + fsx.dmgThrown);
        }
        // ③ 双武器战斗：副手攻击也加属性调整值（普攻的 damageBonus 就是属性调整值；副手技能默认 0）
        if (fsx.offhandAbility && isOffhand) {
          const abil = attacker.damageBonus || 0;
          damage += abil;
          this._log('双武器战斗（战斗风格）：副手攻击伤害 +' + abil + '（属性调整值）');
        }
      }
      /* ================= 2026-09-21 P3 魔能祈唤：伤害段 =================
         全部只读 `attacker.invMech`（合并后的 mech 对象），**不判 id**。 */
      if (attacker.invMech) {
        // ① 苦痛魔爆：魔能爆伤害 + 魅力调整值（每道射线各加一次）
        //    官方要求"选一项已知戏法"——原型**自动代决为魔能爆**（见 data.js 该条 desc）
        if (skill && skill.category === 'cantrip' && skill.id === 'eldritch-blast' &&
            attacker.invMech.cantripDmg === 'cha') {
          const ab = this._mod(attacker.cha || 10);
          if (ab) { damage += ab; this._log('苦痛魔爆（魔能祈唤）：魔能爆伤害 +' + ab + '（魅力调整值）'); }
        }
        // ② 饮命者（契刃 XPHB L9）：契约武器命中 → **每回合一次**额外 1d6 暗蚀伤害
        //    ⚠ 未做"由你选择暗蚀/心灵/光耀"与"消耗生命骰回血"（见 data.js desc）
        if (hit && attacker.invMech.lifedrinker && !this._lifedrinkerUsed &&
            (!skill || skill.category === 'action' || skill.id === 'melee-attack' || skill.id === 'offhand-attack')) {
          this._lifedrinkerUsed = true;
          const ld = this._dice.roll(6);
          damage += ld;
          this._log('饮命者（魔能祈唤）：契约武器汲取生命——额外 ' + ld + ' 点暗蚀伤害（每回合一次）');
        }
      }
      // 诗人激励（2026-08-24 勇者学院「战斗激励」→ 2026-09-21 扩为**吟游诗人本职**的通用激励）：
      // 命中即消耗，额外造成激励骰伤害。骰面随授予者的诗人等级写进效果（d6/d8/d10/d12），缺省 d6（旧数据兼容）。
      // 简化：官方可用于「属性检定/攻击检定/豁免检定」，原型实现为「下一次武器攻击命中附加伤害」。
      if (hit && attacker.effects && attacker.effects.some(e => e.id === 'bardic-inspiration')) {
        const biEff = attacker.effects.find(e => e.id === 'bardic-inspiration');
        const biSides = (biEff && biEff.sides) || 6;
        const bi = this._dice.roll(biSides);
        damage += bi;
        this._log(attacker.name + ' 的诗人激励生效：额外造成 ' + bi + ' 点伤害（d' + biSides + '）');
        this.removeEffect(attacker, 'bardic-inspiration');
      }
      // 野性火焰（2026-08-24 狂野魔法野蛮人）：本回合武器命中额外 +1d4 火焰
      if (attacker.effects && attacker.effects.some(e => e.id === 'wild-fire')) {
        const wf = this._dice.roll(4);
        damage += wf;
        this._log('野性火焰（狂野魔法）：额外造成 ' + wf + ' 点火焰伤害');
      }
      // 荒野形态（2026-08-24 月亮结社）：狼形武器攻击附加 +1d4 撕咬
      if (attacker.effects && attacker.effects.some(e => e.id === 'wild-shaped')) {
        const ws = this._dice.roll(4);
        damage += ws;
        this._log('荒野形态（月亮结社）：撕咬额外造成 ' + ws + ' 点伤害');
      }
      // 散打宗（2026-08-24）：疾风连击命中 → 目标敏捷豁免（DC12）失败倒伏（5e 散打技巧）
      if (skill && skill.id === 'flurry-of-blows' && attacker.subclass === 'open-hand' && hit && target.isAlive && !target.isDead) {
        const ohRoll = this._dice.roll(20) + this._mod(target.dex || 10);
        if (ohRoll < 12) {
          this.addEffect(target, { id: 'prone', name: '倒伏', tags: ['prone', 'atk-dis', 'tgt-adv'], duration: 1 });
          this._log('散打宗技巧：' + target.name + ' 敏捷豁免失败——倒伏！');
        } else {
          this._log('散打宗技巧：' + target.name + ' 敏捷豁免成功（' + ohRoll + ' ≥ 12），未被击倒');
        }
      }
      // 半兽人凶蛮攻击：近战武器暴击额外 +1 武器伤害骰（巨剑暴击 4d6 → 5d6）
      const savage = isCrit && (attacker.race === '半兽人' || attacker.race === 'half-orc') &&
        (!skill || skill.id === 'melee-attack' || skill.id === 'offhand-attack');
      if (savage) {
        damage += this._dice.roll(sides);
        this._log(attacker.name + ' 凶蛮攻击：额外投 1 个武器骰！');
      }
      /* 凶蛮重击（2026-09-21 野蛮人 L9/13/17，官方）：计算**近战**攻击的重击伤害时额外骰 N 枚武器伤害骰
         （L9 +1 / L13 +2 / L17 +3）。视图层盖章 `brutalCritical`；与半兽人「凶蛮攻击」**可叠加**
         （官方两者是不同来源，都加）。 */
      if (isCrit && attacker.brutalCritical > 0 &&
        (!skill || skill.id === 'melee-attack' || skill.id === 'offhand-attack')) {
        let extra = 0;
        for (let i = 0; i < attacker.brutalCritical; i++) extra += this._dice.roll(sides);
        damage += extra;
        this._log(attacker.name + ' 的凶蛮重击：额外 ' + attacker.brutalCritical + ' 个武器骰（+' + extra + '）');
      }
      // 目标身上的附加伤害标记（猎人印记 +1d6 力场 / 脆弱诅咒 +1d6 暗蚀 / 降咒 +1d8，2026-08-23 通用化：
      // 效果带 'mark' tag + dice + dmgLabel 字段；暴击时骰子同翻倍）
      (target.effects || []).forEach(e => {
        if (!(e.tags || []).includes('mark') || !e.dice) return;
        const m = String(e.dice).match(/^(\d+)d(\d+)$/);
        const bd = m ? this._dice.roll(+m[2]) : 0;
        damage += bd * (isCrit ? 2 : 1);
        this._log(e.name + '：' + target.name + ' 额外受到 ' + (isCrit ? 2 : 1) + 'd' + (m ? m[2] : '6') + ' ' + (e.dmgLabel || '') + '伤害');
      })
      // 元素武器（2026-08-23）：攻击者带效果 → 伤害 +1
      if (attacker.effects && attacker.effects.some(e => e.id === 'elemental-weapon')) damage += 1;
      // 十字军披风（2026-08-23）：攻击者带效果 → 额外 +1d4 光耀
      if (attacker.effects && attacker.effects.some(e => e.id === 'crusaders-mantle')) {
        const cd = this._dice.roll(4);
        damage += cd;
        this._log('十字军披风：' + attacker.name + ' 额外造成 ' + cd + ' 点光耀伤害');
      }
      // 衰弱射线（2026-08-23 C 档简化）：攻击者有 enfeeble → 伤害减半（官方仅限近战，原型简化全部）
      if (attacker.effects && attacker.effects.some(e => (e.tags || []).includes('enfeeble'))) {
        damage = Math.ceil(damage / 2);
        this._log(attacker.name + ' 受到衰弱射线影响——本次伤害减半（' + damage * 2 + ' → ' + damage + '）');
      }
      // 变巨术（2026-08-23 C 档简化）：攻击者有 enlarged → 伤害 +1d4（官方仅武器攻击，原型简化全部）
      if (attacker.effects && attacker.effects.some(e => e.id === 'enlarged')) {
        const bd = this._dice.roll(4);
        damage += bd;
        this._log('变巨术：' + attacker.name + ' 额外造成 ' + bd + ' 点伤害');
      }
      // 重甲大师（2026-08-23 专长）：穿戴重甲时近战武器攻击伤害 -3（非魔法钝/刺/挥砍——原型统一近战物理，下限 1）
      if (attacker.armorKind === 'heavy' && (attacker.feats || []).includes('heavy-armor-master') &&
        skill && (skill.id === 'melee-attack' || skill.id === 'offhand-attack')) {
        damage = Math.max(1, damage - 3);
        this._log(attacker.name + ' 的重甲减免 3 点伤害（' + (damage + 3) + ' → ' + damage + '）');
      }
      // 狂暴（2026-08-23 职业特性；2026-09-21 野蛮人扫荡按官方表**随等级**）：
      //   用**力量**发动的近战武器攻击伤害 +2，L9 起 +3、L16 起 +4（官方职业表「狂暴伤害」列）。
      //   ⚠ 骰面/加值由 `battle.js` 盖章到 `attacker.rageDamage`；未盖章回退 +2（旧数据/手搓测试兼容）。
      //   ⚠ 判据用 `isMeleeWeaponAtk`（含 `!skill` = **普攻**）——原写法要求 `skill && skill.id === 'melee-attack'`，
      //     于是走 `performAttack`（skill=null）的**普攻永远吃不到狂暴加伤**（野蛮人最主要的输出路径！）。
      if (attacker.effects && attacker.effects.some(e => (e.tags || []).includes('raging')) &&
        (!skill || skill.id === 'melee-attack' || skill.id === 'offhand-attack')) {   // 含普攻（skill=null）；⚠ 不能用下面的 isMeleeWeaponAtk——它在更后面才声明（TDZ）
        const rd = attacker.rageDamage || 2;
        damage += rd;
        this._log(attacker.name + ' 的狂暴：近战伤害 +' + rd);
      }
      // 神恩（2026-08-23 0-1 环战斗化）：武器攻击命中额外 +1d4 光耀
      if (attacker.effects && attacker.effects.some(e => e.id === 'divine-favor') &&
        skill && (skill.id === 'melee-attack' || skill.id === 'offhand-attack' || skill.id === 'ranged-shoot')) {
        const df = this._dice.roll(4);
        damage += df;
        this._log('神恩：' + attacker.name + ' 额外造成 ' + df + ' 点光耀伤害');
      }
      // 偷袭（2026-08-23 游荡者）：本回合首次攻击命中额外加偷袭骰（原型简化：无优势条件判定）
      // 2026-09-21 官方对齐：骰数 = ⌈游荡者等级 / 2⌉（L1 1d6 → L5 3d6 → L11 6d6 → L19 10d6；原实现恒 1 粒）
      //   骰面：刺客 d8（2026-08-24 子职业），其余 d6。视图层盖章 `sneakDice`；未盖章回退 1 粒（旧数据/手搓测试兼容）。
      if (attacker.sneakAttack && !this._sneakUsed) {
        this._sneakUsed = true;
        const n = Math.max(1, attacker.sneakDice || 1);
        const die = attacker.subclass === 'assassin' ? 8 : 6;
        let sd = 0;
        for (let i = 0; i < n; i++) sd += this._dice.roll(die);
        damage += sd;
        this._log(attacker.name + ' 的偷袭（' + n + 'd' + die + '）：额外造成 ' + sd + ' 点伤害！');
      }

      // 蓄势斩（2026-08-23 0-1 环战斗化：诱捕/炽焰/雷鸣/激愤）——下一次**武器攻击**命中触发（一次性）
      // 2026-08-24 升环：效果携带施放环位（e.ring），触发时每升一环 +1d6 伤害（5e 规则）
      const isWeaponAtk = !skill || skill.category === 'action' || skill.id === 'offhand-attack';   // 普攻（skill=null）也算武器攻击
      // 屠灭众敌（2026-09-21 游侠 L20，官方）：每回合**一次**机会把感知调整值加到对宿敌的一次
      //   攻击检定或伤害掷骰上。简化：每回合第一次武器命中额外 +感知调整值伤害（**不校验目标是否为宿敌**
      //   ——原型没有"生物类型"标签系统，见 data.js 该特性 desc）。
      //   ⚠ 必须放在 `isWeaponAtk` 声明**之后**（提前引用会 TDZ 报错）。
      if (attacker.foeSlayer && !this._foeSlayerUsed && isWeaponAtk) {
        this._foeSlayerUsed = true;
        damage += attacker.foeSlayer;
        this._log(attacker.name + ' 的「屠灭众敌」：额外造成 ' + attacker.foeSlayer + ' 点伤害（感知调整值）');
      }
      // 精通至圣斩（2026-09-21 圣武士 L11，官方）：**近战武器**命中额外 1d8 光耀，不耗法术位。
      // 明确排除远程（ranged-shoot）——官方写的是 melee weapon attack。
      const isMeleeWeaponAtk = !skill || skill.id === 'melee-attack' || skill.id === 'offhand-attack';
      if (hit && attacker.improvedSmite && isMeleeWeaponAtk) {
        const ids = this._dice.roll(8);
        damage += ids;
        this._log(attacker.name + ' 的精通至圣斩：额外造成 ' + ids + ' 点光耀伤害');
      }
      if (isWeaponAtk && attacker.effects && attacker.effects.some(e => (e.tags || []).includes('next-hit'))) {
        attacker.effects.filter(e => (e.tags || []).includes('next-hit')).slice().forEach(e => {
          this.removeEffect(attacker, e.id);
          const extra = e.ring ? (e.ring - 1) : 0;   // 升环环数（基础环 = 0）
          if (e.id === 'ensnaring-strike') {
            const sroll = this._dice.roll(20) + this._mod(target.str || 10);
            if (sroll < 12) {
              this.addEffect(target, { id: 'restrained', name: '被藤蔓束缚', tags: ['restrained', 'no-move', 'atk-dis', 'tgt-adv'], duration: 2 });
              this._log('诱捕打击：' + target.name + ' 力量豁免失败，被藤蔓束缚！');
            } else this._log('诱捕打击：' + target.name + ' 力量豁免成功（' + sroll + ' ≥ 12），未被束缚');
          } else if (e.id === 'searing-smite') {
            let sd2 = this._dice.roll(6);
            for (let i = 0; i < extra; i++) sd2 += this._dice.roll(6);
            damage += sd2;
            this._log('炽焰斩：' + attacker.name + ' 额外造成 ' + sd2 + ' 点火焰伤害——' + target.name + ' 被点燃！');
            this.addEffect(target, { id: 'burning', name: '灼烧', tags: ['fire', 'dot', 'burning'], duration: 3, dice: '1d4' });
          } else if (e.id === 'thunderous-smite') {
            let td = this._dice.roll(6) + this._dice.roll(6);
            for (let i = 0; i < extra; i++) td += this._dice.roll(6);
            damage += td;
            this._log('雷鸣斩：' + attacker.name + ' 额外造成 ' + td + ' 点雷鸣伤害——' + target.name + ' 被震倒！');
            this.addEffect(target, { id: 'prone', name: '倒伏', tags: ['prone', 'atk-dis', 'tgt-adv'], duration: 1 });
          } else if (e.id === 'wrathful-smite') {
            let wd = this._dice.roll(6);
            for (let i = 0; i < extra; i++) wd += this._dice.roll(6);
            damage += wd;
            this._log('激愤斩：' + attacker.name + ' 额外造成 ' + wd + ' 点心灵伤害——' + target.name + ' 陷入恐慌！');
            this.addEffect(target, { id: 'frightened', name: '恐慌', tags: ['frightened', 'atk-dis'], duration: 2 });
          } else if (e.id === 'stunning-strike') {
            // 震慑拳（2026-09-21 武僧 L5，官方）：命中时花 1 点气 → 目标体质豁免，失败则**震慑**到你的下回合结束
            //   DC = 8 + 感知调整值 + 熟练加值（官方 Ki 豁免 DC）
            const sdc = 8 + this._mod(attacker.wis || 10) + CombatCore.profBonus(attacker.level || 1);
            const sroll = this._dice.roll(20) + this._mod(target.con || 10);
            if (sroll < sdc) {
              this.addEffect(target, { id: 'stunned', name: '震慑', tags: ['inactive', 'no-move', 'tgt-adv'], duration: 2 });
              this._log('震慑拳：' + target.name + ' 体质豁免失败（' + sroll + ' < DC ' + sdc + '）——被震慑！');
            } else {
              this._log('震慑拳：' + target.name + ' 体质豁免成功（' + sroll + ' ≥ DC ' + sdc + '），未被震慑');
            }
          }
        });
      }
      // 格挡（2026-08-26 战技·反应）：全部伤害骰结算后再减伤（max(0) 钳制——顺序敏感，须在最后）
      if (parryAmt > 0) damage = Math.max(0, damage - parryAmt);
      // 直觉闪避（盗贼 L5）：命中后伤害减半（在全部伤害骰结算之后、_dealDamage 之前）
      if (uncannyDodged && damage > 0) { const before = damage; damage = Math.ceil(damage / 2); this._log('直觉闪避：伤害 ' + before + ' → ' + damage); }
      /* 拦截（2026-09-21 P1 战斗风格）：目标 5 尺内有持盾/持械的「拦截」友方时，
         该友方以**反应**把伤害减少 **1d10 + 熟练加值**（最多减到 0）。
         ⚠ 与「守护」一样：原型无反应弹窗 → 自动代决并替他消耗反应槽。 */
      if (damage > 0 && !target.isDown && target.isAlive) {
        const interceptor = this.combatants.find(c => {
          if (!c || c === target || !c.isAlive || c.isDown) return false;
          if (!!c.isPlayer !== !!target.isPlayer) return false;
          if (!c.fstyle || !c.fstyle.allyReduce) return false;
          if (c.fstyle.needsShieldOrWeapon && !this._hasShield(c) && !this._hasWeapon(c)) return false;
          const d = Math.hypot((c.x || 0) - (target.x || 0), (c.y || 0) - (target.y || 0));
          return d <= 6.5 * 9.2;
        });
        if (interceptor && !this._reactionUsed) {
          this._reactionUsed = true;
          const cut = this._dice.roll(10) + this._profOf(interceptor);
          const before = damage;
          damage = Math.max(0, damage - cut);
          this._log('拦截（战斗风格）：' + interceptor.name + ' 用反应替 ' + target.name + ' 挡下 ' + cut +
            ' 点（1d10+' + this._profOf(interceptor) + '——伤害 ' + before + ' → ' + damage + '）');
          this._fire(this._listeners.combatantChanged, interceptor);
        }
      }
      // 拨挡飞弹（2026-09-21 武僧 L3，官方）：被**远程武器攻击**命中时，反应减少
      //   1d10 + 敏捷调整值 + 武僧职业等级 点伤害；减到 0 即「抓住飞弹」，此时可花 1 点气回掷。
      //   原型无反应弹窗 → 自动代决（每回合仍只吃反应槽一次；已倒地者不触发）。
      //   主动回掷走 _resolveAttack 递归（视图层按 attackResolved 事件照常播投射动画）。
      if (hit && target.deflectMissiles && skill && skill.id === 'ranged-shoot' &&
          !target.isDown && target.isAlive && damage > 0) {
        const dr = this._dice.roll(10) + this._mod(target.dex || 10) + (target.monkLevel || target.level || 1);
        const before = damage;
        damage = Math.max(0, damage - dr);
        this._log('拨挡飞弹：' + target.name + ' 拨开飞弹，伤害 ' + before + ' → ' + damage +
          '（1d10+' + this._mod(target.dex || 10) + '+' + (target.monkLevel || target.level || 1) + '）');
        if (damage === 0 && (target.ki || 0) >= 1) {
          this.spendKi(target, 1);
          this._log(target.name + ' 抓住了飞弹——以 1 点气回掷！');
          // 回掷按官方：飞弹视为**武僧武器**（伤害骰 = 武艺骰，加值 = 敏捷调整值；L6 起视为魔法攻击）
          this._resolveAttack(target, attacker, 0, {
            id: 'deflect-missiles-throw', name: '拨挡飞弹·回掷', category: 'action',
            damageDiceSides: target.artsDie || 4, damageBonus: this._mod(target.dex || 10), tags: ['unarmed']
          }, false);
        }
      }
      const r = this._dealDamage(target, damage, skill ? skill.name : '', attacker, skill, this._atkDmgOpts(attacker, skill, wpn));
      targetDowned = r.downed;
      targetDied = r.died;
      // 吸血鬼之触（2026-08-23）：命中回血一半
      if (skill && skill.lifesteal && damage > 0 && attacker.isAlive && !attacker.isDown) {
        const steal = Math.max(1, Math.ceil(damage / 2));
        attacker.hp = Math.min(attacker.maxHp, attacker.hp + steal);
        this._log(attacker.name + ' 吸取了 ' + steal + ' 点生命（' + skill.name + '）');
      }
      // 火焰护盾（2026-08-23 C 档简化）：目标带 fire-shield 效果 → 攻击者受 2d8 火焰反伤
      const ret = (target.effects || []).find(e => e.id === 'fire-shield');
      if (ret && attacker.isAlive && !target.isDead) {
        const rd = this._dice.roll(8) + this._dice.roll(8);
        this._log(target.name + ' 的火焰护盾反伤：' + attacker.name + ' 受到 ' + rd + ' 点火焰伤害');
        this.applyEnvDamage(attacker, rd, '火焰护盾');
      }
      // 反伤（2026-08-23 艾嘉西斯之铠 + 2026-08-24 子职业全量：孢子之躯等 thorns tag 通用——简化：原版 = 剩余临时生命）
      const ag = (target.effects || []).find(e => (e.tags || []).includes('thorns'));
      if (ag && attacker.isAlive && !target.isDead) {
        const rd = ag.reflect || 5;
        this._log(target.name + ' 的' + (ag.name || '反伤') + '：' + attacker.name + ' 受到 ' + rd + ' 点' + ((ag.tags || []).includes('cold') ? '冷冻' : (ag.tags || []).includes('poison') ? '毒素' : '') + '伤害');
        this.applyEnvDamage(attacker, rd, ag.name || '反伤');
      }
      /* 放逐斩（2026-08-23 C 档；2026-10-01 用户「顺手做放逐斩」）：命中后放逐。
         时长与效果定义改读 **skill.banishEffect**（data.js 里写 10 回合），不再把 2 回合写死在引擎里；
         没写 banishEffect 的旧数据仍回退 2 回合（向后兼容）。casterId 也一起记（断专注按施法者清）。 */
      if (skill && skill.banishOnHit && target.isAlive && !target.isDown && !target.isDead) {
        const be = Object.assign({ id: 'banished', name: '放逐', tags: ['banished', 'inactive'], duration: 2 }, skill.banishEffect || {});
        this.addEffect(target, Object.assign({ casterId: attacker.id }, be));
        this._log(target.name + ' 被放逐！（' + skill.name + '——' + be.duration + ' 回合无法行动）');
      }
    }

    const result = { attacker, target, hit, roll, total, damage, crit: !!isCrit, targetDowned, targetDied, skill: skill || null };   // 2026-08-31：技能来源（视图层区分普攻/技能动画——投掷不播近战挥舞）
    this._fire(this._listeners.attackResolved, result);
    return result;
  }

  /**
   * 豁免结算（亡者丧钟/冰刃爆裂，2024 法术模型）：
   * d20 + 属性修正（save.stat）vs DC；失败受伤害（成功无伤）。
   * save = { stat: 'wis'|'dex'|'con', dc, type, dice, diceWounded?, radius? }
   * diceWounded：目标已损失生命时换更大骰（亡者丧钟 1d8 → 1d12）。
   * 伤害走 _dealDamage；结果带 saveRoll 供视图层区分（豁免不做飞行物动画）。
   */
  /** 2026-09-02 麻痹规则（5e）：5 尺内的攻击命中即重击（相邻判定同战斗触及，像素尺换算 9.2）；
      力量/敏捷豁免自动失败；每回合结束重复豁免（见 _startTurn） */
  _paralyzedNear(target, attacker) {
    if (!target || !attacker || !target.effects) return false;
    if (!target.effects.some(e => e.id === 'paralyzed')) return false;
    return Math.hypot(target.x - attacker.x, target.y - attacker.y) <= 6.5 * 9.2;
  }
  /** 施法者等级（戏法成长判定）：玩家角色 = 总等级（含兼职——5e 规则按角色总等级）；
      怪物/敌 NPC = 挑战等级折算（Combatant.level 对无职业怪物恒为默认 1，须以 cr 为准——2026-09-02 修） */
  _casterLevel(a) {
    if (!a) return 1;
    if (a.level && a.level > 1) return a.level;   // 玩家/有职业 NPC（真等级 >1）
    if (a.cr != null) {
      const cr = String(a.cr);
      const f = { '1/8': 0.125, '1/4': 0.25, '1/2': 0.5 }[cr];
      const v = f != null ? f : parseFloat(cr);
      if (v > 0) return v;
    }
    return a.level || 1;
  }
  /** 戏法成长倍率（官方节点 Lv5 ×2 / Lv11 ×3 / Lv17 ×4；怪物按 CR 同节点） */
  _cantripTier(a) {
    const lv = this._casterLevel(a);
    return lv >= 17 ? 4 : lv >= 11 ? 3 : lv >= 5 ? 2 : 1;
  }
  /** 守护灵光（2026-09-21 圣武士 L6）：返回目标可得的豁免加值 = 范围内（L18 起 30 尺）
      **保持清醒**的圣武士的魅力调整值（至少 +1，故视图层盖章时已钳到 ≥1）；多名取最高。
      ⚠ 官方是「you and **friendly** creatures」→ **必须同阵营**（敌人站在灵光里也不受益）。
      含圣武士自己（自己当然算 friendly）。距离按 46px = 5 尺换算。 */
  _auraSaveBonus(unit) {
    if (!unit || !this.combatants) return 0;
    const PX_PER_FT = 46 / 5;
    let best = 0;
    for (const c of this.combatants) {
      if (!c || c.isDead || c.isDown || !c.auraProtection) continue;   // 倒地/死亡者不能提供灵光
      if (!!unit.isPlayer !== !!c.isPlayer) continue;                  // 官方：仅友方（含自己）受益
      if (c.effects && c.effects.some(e => e.id === 'inactive' || (e.tags || []).includes('inactive'))) continue;   // 失能 = 不清醒
      const dx = (c.x || 0) - (unit.x || 0), dy = (c.y || 0) - (unit.y || 0);
      if (Math.hypot(dx, dy) <= (c.auraRange || 10) * PX_PER_FT + 0.5) best = Math.max(best, c.auraProtection);
    }
    return best;
  }
  /* ---------------- 2026-09-21 P1 战斗风格：公用判定小工具 ----------------
     这四条只回答"手上有什么"，**不判断风格 id**（风格语义统一读 `attacker.fstyle`，唯一出口
     `OD.fightingStyleMech`）——避免又出现"两本账"。 */
  /** 是否持有盾牌（与盾牌大师同判据）；「守护/拦截」要用 */
  _hasShield(c) {
    return !!(c && c.weapons && c.weapons.off &&
      (c.weapons.off.id === 'shield' || c.weapons.off.name === '盾'));
  }
  /** 是否持用任意**武器**（盾牌不算）；「拦截」的"须持盾或武器"与「对决」的"无其他武器"共用 */
  _hasWeapon(c) {
    const w = c && c.weapons;
    if (!w) return false;
    return ['main', 'off', 'ranged'].some(k => w[k] && w[k].dice);
  }
  /** 副手槽是否持用**武器**（盾牌不算）——「对决」要求「并未同时持用其他武器」 */
  _hasOffhandWeapon(c) {
    const w = c && c.weapons;
    return !!(w && w.off && w.off.dice);
  }
  /** 该单位的熟练加值（「拦截」的减伤公式 1d10 + 熟练加值要用） */
  _profOf(c) { return CombatCore.profBonus((c && c.level) || 1); }
  /** 攻击是否视为**徒手打击**（「徒手战斗」风格要用）：无武器对象 / 主手是徒手 / 无主手骰 */
  _isUnarmedAtk(attacker) {
    const w = attacker && attacker.weapons;
    if (!w) return true;
    const m = w.main;
    if (!m || !m.dice) return true;
    return /徒手|拳/.test(m.name || '');
  }
  /** 2026-10-06 用户口径：豁免的**优势 = 掷 2 取高、劣势 = 掷 2 取低**；两者同时存在 ⇒ **相抵按普通骰**。
      统一在这里掷 + 写日志（**两个骰值都写出来**）。返回 { roll, adv[], dis[], cancel, dice[] }。
      ⚠ 掷骰次数与本规则落地前的既有路径**一致**（优势 2 颗 / 劣势 2 颗 / 普通 1 颗；相抵取 1 颗——
        相抵是新增分支，只在"同时有优势与劣势"时生效，官方口径也是相抵）。 */
  _saveRoll(target, advReasons, disReasons) {
    const adv = (advReasons || []).slice(), dis = (disReasons || []).slice();
    const who = (target && target.name) || '目标';
    if (adv.length && dis.length) {
      const r = this._dice.roll(20);
      this._log('🎲 ' + who + '：优势（' + adv.join('、') + '）与劣势（' + dis.join('、') + '）**相抵** ⇒ 按普通掷骰 d20=' + r);
      return { roll: r, adv: adv, dis: dis, cancel: true, dice: [r] };
    }
    if (adv.length) {
      const a = this._dice.roll(20), b = this._dice.roll(20);
      const r = Math.max(a, b);
      this._log('🎲 ' + who + ' 的豁免**优势**（' + adv.join('、') + '）：d20=' + a + '/' + b + ' 取高 → ' + r);
      return { roll: r, adv: adv, dis: [], cancel: false, dice: [a, b] };
    }
    if (dis.length) {
      const a = this._dice.roll(20), b = this._dice.roll(20);
      const r = Math.min(a, b);
      this._log('🎲 ' + who + ' 的豁免**劣势**（' + dis.join('、') + '）：d20=' + a + '/' + b + ' 取低 → ' + r);
      return { roll: r, adv: [], dis: dis, cancel: false, dice: [a, b] };
    }
    return { roll: this._dice.roll(20), adv: [], dis: [], cancel: false, dice: [] };
  }
  /** 2026-10-06 口径题②（用户拍板：**按 tag**）：形态载荷 `transform.saveAdvantage` 给出若干效果 tag，
      本次豁免的**来源 tag**（技能级 tags ∪ 附带效果 tags ∪ 触发器 tags）命中任一 ⇒ 该次豁免有优势。
      ⚠ 无技能来源（地形 / 持续伤害 / 陷阱）⇒ 没有 tag ⇒ 不给优势（这条口径写死在 mod-data 的字段 note 里）。
      返回命中原因字符串（给日志用）或 null。 */
  _formSaveAdvantage(target, skill) {
    if (!target) return null;
    const forms = (target.effects || []).filter(e => e && e.transform && (e.transform.saveAdvantage || []).length);
    /* 2026-10-10 片 4：**单位自带**的 saveAdvantage 也走同一把尺子（魔法抗性 = ['spell']）——
       函数名沿用（历史），但语义已扩成"豁免优势的 tag 命中判定"。 */
    const unitAdv = target.saveAdvantage || [];
    if (!forms.length && !unitAdv.length) return null;
    const src = [];
    const push = arr => (arr || []).forEach(t => { if (t && src.indexOf(t) < 0) src.push(t); });
    if (skill) {
      push(skill.tags);
      (skill.applyEffects || []).forEach(e => push(e && e.tags));
      (skill.triggers || []).forEach(t => push(t && t.tags));
      /* 伪 tag `spell`：官方「魔法抗性」= 对抗**法术与其他魔法效果**的豁免有优势，而法术技能自身的
         tags 是元素/效果词（fire/cold…），不会带 'spell' ⇒ 这里按"来源是法术/戏法"补上。 */
      if (skill.category === 'spell' || skill.category === 'cantrip') push(['spell']);
    }
    if (!src.length) return null;
    for (let i = 0; i < forms.length; i++) {
      const e = forms[i];
      const hit = (e.transform.saveAdvantage || []).filter(t => src.indexOf(t) >= 0);
      if (hit.length) return '形态「' + (e.name || e.id) + '」·对「' + hit.join('、') + '」';
    }
    if (unitAdv.length) {
      const hit = unitAdv.filter(t => src.indexOf(t) >= 0);
      if (hit.length) return '单位能力·对「' + hit.join('、') + '」';
    }
    return null;
  }
  _resolveSave(attacker, target, save, skill) {    // str 豁免（纠缠术/枯萎术等）：2026-08-26 修复——此前 stat:'str' 落入 dex 分支（力量豁免错误地按敏捷结算）；
    /* 谨慎法术（2026-09-21 P2 超魔法）：被保护的生物**自动通过**豁免；若法术是"成功半伤"，
       官方明写这类生物**不受任何伤害** ⇒ 直接返回 saved 且 damage 0（不做任何后续判定/挂效果）。 */
    if (skill && skill.mmProtect && skill.mmProtect.indexOf(target.id) !== -1) {
      this._log('谨慎法术（超魔法）：' + target.name + ' 自动通过「' + skill.name + '」的豁免（且不受伤害）');
      return { attacker, target, hit: false, saved: true, saveRoll: 0, saveTotal: 0, damage: 0, save };
    }
    // 食人魔力量手套 str=19 属性覆盖即在此生效（toCombatant 已按 effStr 传入）
    const attr = save.stat === 'str' ? target.str : save.stat === 'wis' ? target.wis : save.stat === 'con' ? target.con : target.dex;
    // 2026-09-02 麻痹（官方）：力量/敏捷豁免直接失败（下面 roll/saved 判定引用此标记）
    const paraAutoFail = (save.stat === 'str' || save.stat === 'dex') &&
      !!(target.effects && target.effects.some(e => e.id === 'paralyzed'));
    // 法器豁免 DC 加值（2026-08-26）：施法者装备 +N 法器（虔信护符/奥法秘典等）→ 豁免 DC 提升
    const dc = save.dc + (attacker.spellDcBonus || 0);
    // 回避（2026-08-23 通用动作）：目标执行回避 → 敏捷豁免优势（掷两次取高）
    // 回避（2026-08-23 通用动作）：目标执行回避 → 敌人对其攻击劣势
    const dodging = save.stat === 'dex' && target.effects && target.effects.some(e => e.id === 'dodging');
    /* 危机感应（2026-09-21 野蛮人 L2，官方）：受到**你能看见的**效应影响时，敏捷豁免具有优势；
       但**目盲/耳聋/失能**时失去该好处。原型把"看得见"简化为"未目盲/未耳聋"（无视线遮挡模型）。 */
    const dsOk = target.dangerSense && !target.isDown &&
      !(target.effects || []).some(e => e.id === 'blinded' || e.id === 'deafened' ||
        (e.tags || []).includes('inactive'));
    /* 2026-10-06 用户口径（口径题② 落地 + 「优势/劣势都要在日志里写明」）：
       **优势 = 掷 2 取高、劣势 = 掷 2 取低**；两者同时存在 ⇒ **相抵按普通骰**。
       三种情形都走 `_saveRoll`：统一掷骰 + 统一日志（**两个骰值都写出来**，玩家不用猜）。
       ⚠ 既有路径的**掷骰次数不变**（回避 / 危机感应本来就是"掷两次取高"，升阶劣势本就是"再掷一颗取低"）
         ⇒ FixedRandom 的骰序断言不受影响。 */
    const advReasons = [];
    if (dodging) advReasons.push('回避动作');
    if (save.stat === 'dex' && dsOk) advReasons.push('危机感应');
    const formAdvWhy = this._formSaveAdvantage(target, skill);   // MOD 形态（`transform.saveAdvantage`，**按 tag** 判）
    if (formAdvWhy) advReasons.push(formAdvWhy);
    const disReasons = [];
    /* 升阶法术（2026-09-21 P2 超魔法）：所选的那**一名**生物对本法术的豁免具有**劣势**（掷两次取低）。
       原型无选择弹层 ⇒ 由 `_applyMetamagic` 自动代决为**本次第一个目标**（`mmHeightenedIds`）。 */
    if (skill && skill.mmHeightenedIds && skill.mmHeightenedIds.indexOf(target.id) !== -1) disReasons.push('升阶法术（超魔法）');
    const rollInfo = this._saveRoll(target, advReasons, disReasons);
    // ⚠ 必须是 `let`：下面的「金刚魂」重掷会重新赋值（2026-09-21 加危机感应时误写成 const）
    let roll = rollInfo.roll;
    /* 结算日志的尾巴：把"这次为什么有优势/劣势"写在同一行 */
    const advNote = rollInfo.cancel ? '（优势与劣势相抵）'
      : rollInfo.adv.length ? '（优势：' + rollInfo.adv.join('、') + '）'
        : rollInfo.dis.length ? '（劣势：' + rollInfo.dis.join('、') + '）' : '';
    // 2026-09-16 A-1 抵抗术/神导术：目标带「豁免 +1d4」标记 → 本次豁免计入并**一次性消散**（官方：一次检定）
    let buffDie = 0;
    const sBuff = (target.effects || []).find(e => (e.tags || []).includes('save-buff'));
    if (sBuff) {
      buffDie = this._dice.roll(4);
      this._log(target.name + ' 的「' + (sBuff.name || '抵抗术') + '」+1d4 豁免加值：' + buffDie);
      target.effects = target.effects.filter(e => e !== sBuff);
      this._fire(this._listeners.combatantChanged, target);
    }
    // 盾牌大师（2026-08-23 专长）：带盾时敏捷豁免 +盾 AC 加值（+2）；豁免成功 → 完全无伤（原为减半）
    const shm = save.stat === 'dex' && (target.feats || []).includes('shield-master') &&
      target.weapons && target.weapons.off &&
      (target.weapons.off.id === 'shield' || target.weapons.off.name === '盾');
    // 守护灵光（2026-09-21 圣武士 L6）：范围内友方（含自己）豁免 + 圣武士魅力调整值（至少 +1）
    const aura = this._auraSaveBonus(target);
    if (aura) this._log(target.name + ' 受「守护灵光」庇佑：豁免 +' + aura);
    /* 寒霜符文（2026-09-22 P6 符文骑士 TCE）：激活后 10 分钟内**力量/体质**豁免 +2
       （官方是"力量/体质属性检定与豁免 +2"；属性检定那一半在战斗外的检定面板，见 game.js）。 */
    const frostRune = (save.stat === 'str' || save.stat === 'con') &&
      !!(target.effects && target.effects.some(e => (e.tags || []).includes('str-con-bonus')));
    const frostBonus = frostRune ? 2 : 0;
    if (frostBonus) this._log(target.name + ' 的「寒霜符文」：' + STAT_NAME[save.stat] + '豁免 +' + frostBonus);
    // 金刚魂（2026-09-21 武僧 L14，官方）：① 所有豁免检定获得**熟练加值**；
    //   ② 豁免失败时可消耗 **1 点气**重掷一次并采用新结果（官方写「可」——原型无反应弹窗，改为
    //      失败时自动代决：只在首次失败后触发，成功则不再消耗。气不足时不消耗、不刷屏）
    const dsProf = target.saveProfAll ? CombatCore.profBonus(target.level || 1) : 0;
    // 圆滑心智（2026-09-21 盗贼 L15，官方：获得**感知**豁免的熟练项）：只加感知豁免
    const smProf = (target.slipperyMind && save.stat === 'wis') ? CombatCore.profBonus(target.level || 1) : 0;
    let total = roll + this._mod(attr || 10) + (shm ? 2 : 0) + buffDie + aura + dsProf + smProf + frostBonus;
    /* 2026-09-26 房规：**自然 20 必成 / 自然 1 必败**（豁免同样适用）。
       麻痹（官方）优先级更高：力/敏豁免无条件失败。 */
    let saved = paraAutoFail ? false : (roll === 20 ? true : (roll === 1 ? false : total >= dc));   // 2026-09-02 麻痹：力/敏豁免直接失败
    if (!saved && target.diamondSoul && (target.ki || 0) >= 1) {
      this.spendKi(target, 1);
      roll = this._dice.roll(20);
      total = roll + this._mod(attr || 10) + (shm ? 2 : 0) + aura + dsProf + smProf + frostBonus;
      saved = (roll === 20 ? true : (roll === 1 ? false : total >= dc));   // 房规：重掷后的自然 20/1 同样生效
      this._log('金刚魂：' + target.name + ' 重掷豁免 d20=' + roll + '（总值 ' + total + ' vs DC ' + dc + '）→ ' +
        (saved ? '成功' : '仍失败'));
    }
    /* 2026-10-10 片 4：**传奇抗性**（官方：豁免失败时可以改为成功，每日 N 次）。
       口径（用户 2026-10-10 拍板）：本轮只做「池 + 改判 + 日志」，**不做玩家弹层**；
       且**只对 NPC/怪物自动触发**——玩家角色由玩家自己决定，免得替他把宝贵的次数花掉。
       放在金刚魂之后：两者都是"失败后重来一次"的通道，先让玩家自己的资源（气）花掉，再动传奇抗性。 */
    if (!saved && !target.isPlayer && (target.legendaryResistLeft || 0) > 0) {
      target.legendaryResistLeft -= 1;
      saved = true;
      this._log('🔱 传奇抗性：' + target.name + ' 将本次' + (STAT_NAME[save.stat] || save.stat) + '豁免的失败改为成功（剩 ' +
        target.legendaryResistLeft + '/' + (target.legendaryResistMax || 0) + ' 次）');
      this._fire(this._listeners.combatantChanged, target);
    }
    // 反射闪避（2026-09-21 武僧 L7 / 游荡者 L7，官方）：面对「敏捷豁免成功只受半伤」的效果——
    //   成功 → **完全无伤**；失败 → **只受一半**。游荡者同名特性共用此 `evasion` 标记
    const evasion = save.stat === 'dex' && !!save.halfOnSuccess && !!target.evasion;
    if (evasion) this._log(target.name + ' 的「反射闪避」生效（敏捷豁免' + (saved ? '成功：完全闪避' : '失败：伤害减半') + '）');
    let damage = 0;
    if (paraAutoFail && !saved) this._log(target.name + ' 被麻痹——' + (STAT_NAME[save.stat] || save.stat) + '豁免自动失败！');
    if (!saved) {
      const diceStr = save.diceWounded && target.hp < target.maxHp ? save.diceWounded : save.dice;
      const m = String(diceStr || '').match(/^(\d+)d(\d+)$/);
      if (m) {
        // 戏法随等级强化：豁免型戏法（恶言相加/毒气喷溅/亡者丧钟等）骰数 ×2/×3/×4（官方 Lv5/11/17；
        // 2026-09-02 怪物按 CR 折算——此前只认 attacker.level，无 level 的施法怪永不成长）
        let n = +m[1];
        if (skill && skill.category === 'cantrip' && skill.level === 0) {
          n *= this._cantripTier(attacker);
        }
        // 元素导师（2026-08-23 专长）：所选类型法术豁免伤害骰不掷 1
        const eleAdept = (attacker.feats || []).includes('elemental-adept') && attacker.elementalAdept &&
          skill && (skill.tags || []).includes(attacker.elementalAdept);
        const boost = v => eleAdept ? Math.max(2, v) : v;
        // 2026-10-06 Phase 4（1.1）：掷骰同样走 `_rollDamageParts`（values 逐枚留痕给强效法术重掷）
        const rolled = this._rollDamageParts({ count: n, sides: +m[2], bonus: save.bonus || 0, boost: boost });
        const dmgVals = rolled.values;
        damage = rolled.total;
        // 强效法术（2026-09-21 P2 超魔法）：重掷最低的 N 枚伤害骰（必须接受新值）
        if (skill && skill.mmEmpowered) damage += this._empoweredReroll(attacker, skill, dmgVals, +m[2], boost);
        if (attacker.subclass === 'evocation' && skill && (skill.category === 'spell' || skill.category === 'cantrip')) damage += 1;   // 塑能学派 +1
        if (attacker.subclass === 'draconic' && skill && (skill.tags || []).some(t => t === 'fire' || t === 'cold' || t === 'electric')) damage += 1;   // 龙族血统元素亲和 +1
        if (attacker.subclass === 'storm' && skill && (skill.tags || []).some(t => t === 'thunder' || t === 'electric')) damage += 2;   // 风暴术士风暴之力 +2
      }
      // 反射闪避（L7）：敏捷豁免失败 → 只受一半
      if (evasion) damage = Math.ceil(damage / 2);
      this._log(target.name + ' 豁免 ' + (STAT_NAME[save.stat] || save.stat) + '：d20=' + roll +
        '（' + roll + '+' + this._mod(attr || 10) + '=' + total + ' vs DC ' + dc + '）→ 失败' + advNote +
        (save.dice ? '，受到 ' + damage + ' 点' + (save.type || '') + '伤害' : ''));
      if (save.dice) this._dealDamage(target, damage, skill ? skill.name : '', attacker, skill, this._dmgOpts(save, skill, attacker));
    } else if (save.halfOnSuccess) {
      // 盾牌大师（2026-08-23 专长）/反射闪避（2026-09-21 武僧 L7）：敏捷豁免成功 → 完全闪避（无伤）
      if (shm || evasion) {
        this._log(target.name + ' 豁免 ' + (STAT_NAME[save.stat] || save.stat) + '：d20=' + roll +
          '（' + roll + '+' + this._mod(attr || 10) + (shm ? '+2' : '') + '=' + total + ' vs DC ' + dc + '）→ 成功' + advNote + '，' +
          (shm ? '盾牌大师' : '反射闪避') + '完全闪避（不受伤害）');
      } else {
        // 豁免成功伤害减半（棘雹术等）：仍掷全骰后取半
        // 2026-10-06 Phase 4（1.1）：走 `_rollDiceExpr`——顺带修一处旧口径：`2d6+3` 这种带加值的写法
        //   原来因为正则只认 `NdM` 而**整条被忽略**（只算 save.bonus），现在与 damageParts 同口径。
        damage = Math.ceil((this._rollDiceExpr(save.dice) + (save.bonus || 0)) / 2);
        this._log(target.name + ' 豁免 ' + (STAT_NAME[save.stat] || save.stat) + '：d20=' + roll +
          '（' + roll + '+' + this._mod(attr || 10) + '=' + total + ' vs DC ' + dc + '）→ 成功' + advNote + '，受到减半 ' + damage + ' 点' + (save.type || '') + '伤害');
        this._dealDamage(target, damage, skill ? skill.name : '', attacker, skill, this._dmgOpts(save, skill, attacker));
      }
    } else {
      this._log(target.name + ' 豁免 ' + (STAT_NAME[save.stat] || save.stat) + '：d20=' + roll +
        '（' + roll + '+' + this._mod(attr || 10) + '=' + total + ' vs DC ' + dc + '）→ 成功' + advNote);
    }
    // 2026-09-10 汲能术（豁免型吸血）：与 _resolveAttack 的 lifesteal 同款——豁免伤害后按实伤回血一半
    if (skill && skill.lifesteal && damage > 0 && attacker.isAlive && !attacker.isDown) {
      const steal = Math.max(1, Math.ceil(damage / 2));
      attacker.hp = Math.min(attacker.maxHp, attacker.hp + steal);
      this._log(attacker.name + ' 吸取了 ' + steal + ' 点生命（' + skill.name + '）');
    }
    const result = { attacker, target, hit: !saved, saved, saveRoll: roll, saveTotal: total, damage, save };
    return result;
  }

  /** 推进到下一个活着的单位并开其回合；先检查战斗是否结束。 */
  _advanceTurn() {
    if (this._checkCombatEnd()) return;
    this._actorIndex = this._nextAliveIndex();
    this._startTurn();
  }

  /** 2026-09-02 定身类效果每回合重复豁免（effect.repeat + repeatDc/repeatStat 在附加时由施法者写入）：
      成功移除麻痹并解除行动封锁（数据源：hold-person/hold-monster——怪物定身同一规则）。
      2026-09-10 泛化：任何带 repeatDc 的效果都适用（支配类等）——日志用 e.name，不再硬编码"定身" */
  _repeatSaves() {
    const u = this.currentActor;
    if (!u || !u.effects || u.isDead) return;
    const para = u.effects.find(e => e.repeatDc != null);
    if (!para) return;
    const attr = para.repeatStat === 'wis' ? u.wis : para.repeatStat === 'dex' ? u.dex : para.repeatStat === 'str' ? u.str : u.con;
    const mod = this._mod(attr || 10);
    const roll = this._dice.roll(20);
    const ok = roll + mod >= para.repeatDc;
    const cname = para.name || '效果';
    this._log(ok
      ? '✔ ' + u.name + ' 奋力挣脱「' + cname + '」——' + (STAT_NAME[para.repeatStat] || para.repeatStat) + '豁免成功（d20=' + roll + (mod >= 0 ? '+' : '') + mod + ' ≥ DC ' + para.repeatDc + '），摆脱' + cname + '！'
      : u.name + ' 仍受「' + cname + '」影响——' + (STAT_NAME[para.repeatStat] || para.repeatStat) + '豁免失败（d20=' + roll + (mod >= 0 ? '+' : '') + mod + ' < DC ' + para.repeatDc + '）');
    if (ok) this.removeEffect(u, para.id);
  }
  /** H-4 **P1（1.7 事件触发）**：结算单位身上 `e.triggers = [{ on, type, amount, oncePerRound }]` 的效果。
     做法（**只做点数伤害**，官方「触发另一个法术」不做——防递归/死循环）：
       · `on` ∈ turnStart（回合开始）/ takeDamage（受到伤害）/ attack（自己出手）/ enterArea（进入区域）
       · `type` 非空时只对**该伤害类型**触发（takeDamage 用传入的 ctx.type 比对）
       · `amount` = 触发时该单位受到的**伤害点数**（走 `_dealDamage` ⇒ 抗性/免疫/DR 照样生效）
       · `oncePerRound` 用 `unit._trigRound[on]` 记轮数去重（`turnCount` 是唯一真源）
     ⚠ 目前挂了 **turnStart + takeDamage** 两个时机；`attack`/`enterArea` 要落在 performAttack 与地面效果进入处
       （Phase 2），所以 1.9 翻标记时本条要按实际覆盖情况决定翻不翻。
     返回本次实际触发的点数和。 */
  /** H-4 Phase 3（`transform`）：效果载荷里的**伤害免疫**（`e.transform.immuneTypes`）——
      `_dealDamage` 的免疫判定把它并进来（这样不用在效果到期时回滚单位字段）。 */
  _effectImmunity(unit, ty) {
    return !!(unit && unit.effects && unit.effects.some(e => e && e.transform &&
      Array.isArray(e.transform.immuneTypes) && e.transform.immuneTypes.indexOf(ty) >= 0));
  }
  _fireTriggers(unit, on, ctx) {
    if (!unit || unit.isDead || !unit.effects || !unit.effects.length) return 0;
    let total = 0;
    unit.effects.forEach(e => {
      const list = (e && Array.isArray(e.triggers)) ? e.triggers : [];
      list.forEach(tr => {
        if (!tr || tr.on !== on) return;
        if (tr.type && ctx && ctx.type && tr.type !== ctx.type) return;
        if (tr.oncePerRound) {
          unit._trigRound = unit._trigRound || {};
          if (unit._trigRound[on] === this.turnCount) return;
          unit._trigRound[on] = this.turnCount;
        }
        const amt = Math.max(0, +tr.amount || 0);
        if (!amt || unit.isDead) return;
        total += amt;
        this._log('「' + (e.name || e.id) + '」触发（' + on + '）：' + unit.name + ' 受到 ' + amt + ' 点伤害');
        this._dealDamage(unit, amt, '触发·' + (e.name || e.id), null, null, { type: tr.type || (ctx && ctx.type) || null, noTrigger: true });
      });
    });
    return total;
  }
  /** H-4 P1（1.5）：`appliesTo` 条件判据（纯函数式，零随机）。空数组 = 该条不限制。
      `creatureTypes/excludeTypes/sizes/races/classList` 是白/黑名单，`levelMin/Max/ageMin/Max/intMin`
      是区间，`hasSoul/hasBones` 是布尔，`attrRules[]` 是「六项属性之一 op 数值」。
      ⚠ `orSave`（2026-10-06 口径题①）**在这里仍然判 false**——它表示「属性条件不满足**但可以掷豁免**」，
        掷骰与「成功也生效」的判定在 `performSkill` 里（判据必须保持零随机）。 */
  _appliesToOk(skill, unit) { return this._appliesToVerdict(skill, unit).ok; }
  /** 单条属性条件是否成立（`attrRules` 用；`orSave` 的豁免判定也复用它）。 */
  _attrRuleOk(r, unit) {
    const v = unit[r.key] != null ? unit[r.key] : 10;
    return r.op === '<=' ? v <= r.value : r.op === '==' ? v === r.value : r.op === '!=' ? v !== r.value : v >= r.value;
  }
  /** 判据的**带原因**版本：`{ok, orSave:[规则…], why}`。`orSave` 非空 = 只因带 orSave 的属性条件没过
      （调用方据此给一次豁免机会）；其它任何一条不满足都是硬拦。 */
  _appliesToVerdict(skill, unit) {
    const f = skill && skill.appliesTo;
    if (!f || !unit) return { ok: true, orSave: [], why: '' };
    const ct = unit.creatureType || unit.type || '';
    const inList = (arr, v) => !Array.isArray(arr) || !arr.length || arr.indexOf(v) >= 0;
    if (!inList(f.creatureTypes, ct)) return { ok: false, orSave: [], why: '生物类型不符' };
    if (Array.isArray(f.excludeTypes) && f.excludeTypes.length && f.excludeTypes.indexOf(ct) >= 0) return { ok: false, orSave: [], why: '在排除名单里' };
    if (!inList(f.sizes, unit.size || 'Medium')) return { ok: false, orSave: [], why: '体型不符' };
    if (!inList(f.races, unit.race || '')) return { ok: false, orSave: [], why: '种族不符' };
    if (!inList(f.classList, unit.cls || '')) return { ok: false, orSave: [], why: '职业不符' };
    const lv = unit.level || 1;
    if (f.levelMin != null && f.levelMin !== '' && lv < f.levelMin) return { ok: false, orSave: [], why: '等级不足' };
    if (f.levelMax != null && f.levelMax !== '' && lv > f.levelMax) return { ok: false, orSave: [], why: '等级过高' };
    if (f.hasSoul === true && unit.hasSoul === false) return { ok: false, orSave: [], why: '没有灵魂' };
    if (f.hasBones === true && unit.hasBones === false) return { ok: false, orSave: [], why: '没有骨骼' };
    if (f.intMin != null && f.intMin !== '' && (unit.int != null ? unit.int : 10) < f.intMin) return { ok: false, orSave: [], why: '智力不足' };
    const rules = Array.isArray(f.attrRules) ? f.attrRules : [];
    const orSave = [];
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (!r || !r.key) continue;
      if (this._attrRuleOk(r, unit)) continue;
      /* 2026-10-06 口径题①：勾了 orSave ⇒ 这条**不硬拦**，登记下来交给调用方掷豁免 */
      if (r.orSave) { orSave.push(r); continue; }
      return { ok: false, orSave: [], why: (STAT_NAME[r.key] || r.key) + '条件不符' };
    }
    if (orSave.length) return { ok: false, orSave: orSave, why: (STAT_NAME[orSave[0].key] || orSave[0].key) + '条件不符（可豁免）' };
    return { ok: true, orSave: [], why: '' };
  }
  _startTurn() {
    /* 轮数：先攻序回绕（新 index ≤ 上次 index，含回到 0）⇒ 新一轮。第一次进 _startTurn 不计。 */
    if (this._lastActorIdx != null && this._actorIndex <= this._lastActorIdx) this.turnCount++;
    this._lastActorIdx = this._actorIndex;
    this.currentActor = this._combatants[this._actorIndex];
    this.phase = this.currentActor.isPlayer ? TurnPhase.PlayerTurn : TurnPhase.EnemyTurn;
    /* 2026-10-10 片 4：**传奇动作池在自己回合开始时回满**（官方原文："在其回合开始时恢复所有消耗的传奇动作数"）。
       挂在"自己回合开始"而不是"每轮回满"：与官方一致，也天然避免一回合内被刷新的歧义。 */
    if (this.currentActor && this.currentActor.legendaryMax &&
      (this.currentActor.legendaryLeft || 0) !== this.currentActor.legendaryMax) {
      this.currentActor.legendaryLeft = this.currentActor.legendaryMax;
      this._log('🔱 ' + this.currentActor.name + ' 的传奇动作恢复（' + this.currentActor.legendaryMax + ' 个）');
      this._fire(this._listeners.combatantChanged, this.currentActor);
    }
    // 2026-09-02 定身重复豁免（官方：每回合结束再豁免；此处在本单位回合开始时执行——
    // 成功即摆脱可正常行动，失败继续定身。等效于"上次回合末失败 → 本回合被控"，表现一致）
    this._repeatSaves();
    this._tickLinks();         // 2026-09-10 连接特效：每回合开始检查连接（超距/倒下 → 断）
    this._bonusUsed = false;   // 附赠动作每回合一次
    this._actionUsed = false;  // 动作每回合一次
    this._reactionUsed = false; // 反应每回合一次（护盾术等）
    this._surgeUsed = false;    // 动作如潮每回合一次（2026-09-16）
    this._sneakUsed = false;   // 偷袭每回合一次（游荡者，2026-08-23）
    this._foeSlayerUsed = false;   // 屠灭众敌每回合一次（游侠 L20，2026-09-21）
    this._colossusUsed = false;   // 猎人·巨像屠夫每回合一次（2026-08-24 子职业）
    this._lifedrinkerUsed = false;   // 饮命者（2026-09-21 P3 魔能祈唤）每回合一次
    // 充能动作（2026-08-26 怪物吐息/独特动作）：回合开始掷 d6，≥ recharge 值本回合可用（5e 吐息充能规则）
    if (!this.currentActor.isPlayer) {
      const chSk = (this.currentActor.skills || []).filter(s => s.recharge);
      if (chSk.length) {
        this.currentActor.rechargeReady = this.currentActor.rechargeReady || {};
        chSk.forEach(s => {
          const cr = this._dice.roll(6);
          this.currentActor.rechargeReady[s.id] = cr >= s.recharge;
          /* 2026-10-11 真机（用户把「（5~6 可用）」读成了"充能完毕"）：失败时只写**需求**不写结果，
             歧义太大 ⇒ 显式说清「✅ 充能完毕（本轮可用）」/「⏳ 未充能（需 ≥5）」。 */
          this._log(this.currentActor.name + ' 充能检定「' + s.name + '」：d6=' + cr +
            (cr >= s.recharge ? ' —— ✅ 充能完毕（本轮可用）' : ' —— ⏳ 未充能（需 ≥' + s.recharge + '）'));
        });
        this._fire(this._listeners.combatantChanged, this.currentActor);
      }
    }
    // 失能者回合（睡眠/麻痹/震慑等，2026-08-23）：无法行动自动跳过推进——效果时长照常消耗；
    // 睡眠（sleeping）特殊：跳过本回合后立刻醒来（原版受伤即醒，此处简化"睡过一回合"）
    if (!this.currentActor.isDown && this._inactive(this.currentActor)) {
      /* 2026-10-01 用户真机反馈：「显示的是『警卫 失能（睡眠/麻痹等），本回合跳过』，
         应该显示临时被放逐出这个位面」⇒ 改成读状态自己的说法（OD.blockedReason 是唯一真源，
         见 data.js 的 EFFECT_WHY 表；它认得放逐/睡眠/麻痹/石化/震慑/狂笑/迷舞/困惑/支配…）。 */
      this._log(this.currentActor.name + ' ' + ((OD.blockedReason && OD.blockedReason(this.currentActor, 'inactive')) || '失能') + '，本回合跳过');
      this.currentActor.effects = this.currentActor.effects.filter(e => {
        if (e.id === 'sleeping') return false;
        if (e.duration > 0) e.duration -= 1;
        return e.duration !== 0;
      });
      this._fire(this._listeners.combatantChanged, this.currentActor);
      this._advanceTurn();
      return;
    }
    this._tickEffects(this.currentActor);   // 回合开始：dot 掉血 / 递减 / 到期移除
    this._fireTriggers(this.currentActor, 'turnStart');   // H-4 P1（1.7）：回合开始型事件触发
    /* 2026-10-06 Phase 3（`transform.lowHp`）：血量低于阈值 ⇒ 回合开始回复（官方那类「低血再生」）。 */
    ((this.currentActor && this.currentActor.effects) || []).forEach(e => {   // ⚠ 先判 currentActor（战斗结束/名单空时它是 null——本轮实测踩到）
      const lh = e && e.transform && e.transform.lowHp;
      if (!lh || !(lh.belowPct > 0)) return;
      const u = this.currentActor;
      if (!u || u.isDead) return;
      if ((u.hp / Math.max(1, u.maxHp)) * 100 >= lh.belowPct) return;
      const m = /^(\d+)d(\d+)([+-]\d+)?$/.exec(String(lh.heal || '').trim());
      let heal = 0;
      if (m) { for (let i = 0; i < +m[1]; i++) heal += this._dice.roll(+m[2]); heal += m[3] ? parseInt(m[3], 10) : 0; }
      else heal = Math.max(0, +lh.heal || 0);
      if (lh.min) heal = Math.max(heal, +lh.min);
      if (heal <= 0) return;
      u.hp = Math.min(u.maxHp, u.hp + heal);
      this._log('「' + (e.name || e.id) + '」低血回复：' + u.name + ' +' + heal + ' HP');
    });
    // 回合开始 dot 烧死（或战斗已结束，currentActor 被置空）：无回合日志直接推进，防卡回合
    if (!this.currentActor || this.currentActor.isDead) {
      if (this.phase !== TurnPhase.CombatEnded) this._advanceTurn();
      return;
    }
    /* 2026-10-20 用户第 14 条：**被突袭 ⇒ 第一回合整个跳过**（动作/附赠/移动/反应全没有）。
       放在回合日志与 turnStarted 之前：跳过的人不触发观战/看门狗/借机恢复等一堆"回合开始"副作用；
       标记**只消费一次**（下一轮正常行动）。 */
    if (this.currentActor.surprised) {
      const su = this.currentActor;
      su.surprised = false;
      this._log('😵 ' + su.name + ' 还没反应过来（被突袭）——第一回合跳过');
      this._fire(this._listeners.combatantChanged, su);
      this._advanceTurn();
      return;
    }
    this._log('【' + this.currentActor.name + '】的回合（' + (this.currentActor.isPlayer ? '玩家' : '敌人') + '）');
    this._fire(this._listeners.turnStarted, this.currentActor);

    // 倒地者回合：自动掷死亡豁免（或稳定昏迷），无行动直接推进
    // 2026-08-31 防御：onTurnStarted 回调内同步 advanceTurn（死亡 AI 单位自动推进）递归可能已结束
    // 战斗（currentActor 被 _checkCombatEnd 置空）——回栈后空检查防崩
    if (this.currentActor && this.currentActor.isDown) {
      if (!this.currentActor.isStable) this._resolveDeathSave(this.currentActor);
      this._advanceTurn();
      return;
    }
  }

  /** 强制推进回合（视图层用：地形伤害导致当前行动者死亡等极端情况；CombatEnded 后拒绝） */
  advanceTurn() {
    if (this.phase === TurnPhase.CombatEnded) return;
    this._advanceTurn();
  }

  /** 2026-09-26（gr156）**强制终结战斗**（控制台 end / quit 的兜底；幂等）。
     为什么单独开一个方法：控制台 `end`/`quit` 原来只清定时器 + 置 `B.winner`，**没动 `core.phase`** ⇒
     ① 「已有战斗进行中」这道闸（`phase !== NotStarted && !== CombatEnded`）**永远为真**，
        此后每一次遭遇触发都被挡（用户真机：end 说「没有战斗」，但所有遭遇都「已有战斗进行中」）；
     ② 视图层 `finish()` 走的是正常结算流程，`abortBattle`（放弃）更是完全没有收尾状态机。
     ⚠ 刻意**不**走 `_checkCombatEnd`：那个会做阵营判定 + 广播 combatEnded ⇒ 触发 `finish()` 二次结算；
     这里的语义是「视图层已经收尾了，只把状态机推到终点」。
     ⚠ 也刻意**不**广播（调用方自己负责通知玩家）。
     @returns {boolean} 真的推进了（false = 早就结束了，幂等） */
  forceEndCombat(reason) {
    if (this.phase === TurnPhase.CombatEnded) return false;
    this.phase = TurnPhase.CombatEnded;
    this.currentActor = null;
    this._links = [];        // 连接特效（与 _checkCombatEnd 同款清理，防残留）
    this._recurring = [];    // 持续形态
    this._log('—— 战斗结束：' + (reason || '强制终结') + ' ——');
    return true;
  }

  /**
   * 强制位移（推离/拉近，2026-08-22 法术效果实现——雷鸣波推离/荆棘之鞭拉近）：
   * 直接改位置 + 日志 + 广播（确定性指令点）；落点由视图层先算好（碰撞/边界处理在视图层）。
   */
  displaceUnit(u, nx, ny, why) {
    if (!u || u.isDead) return false;
    this._log(u.name + (why ? ' 被「' + why + '」' : '') + '位移（' + Math.round(u.x) + ',' + Math.round(u.y) + ' → ' +
      Math.round(nx) + ',' + Math.round(ny) + '）');
    u.x = nx;
    u.y = ny;
    this._fire(this._listeners.combatantChanged, u);
    return true;
  }

  _resolveDeathSave(c) {
    const roll = this._dice.roll(20);
    if (roll === 20) {
      c.hp = 1;
      c.isDown = false;
      c.deathSaveSuccess = 0;
      c.deathSaveFail = 0;
      this._log('【大成功】' + c.name + ' 死亡豁免自然 20！恢复 1 HP 站起');
      this._fire(this._listeners.combatantChanged, c);
      this._fireKey({ type: 'stand', target: c });   // 2026-08-31 关键事件：自然 20 站起
      return;
    }
    if (roll === 1) {
      c.deathSaveFail += 2;
      this._log('【大失败】' + c.name + ' 掷死亡豁免：d20=1（自然 1，失败 2）');
      this._fireKey({ type: 'ds-fail', target: c, roll: 1, fail: c.deathSaveFail });   // 2026-08-31 关键事件
    } else if (roll >= 10) {
      c.deathSaveSuccess++;
      this._log(c.name + ' 掷死亡豁免：d20=' + roll + '（成功 ' + c.deathSaveSuccess + '/3）');
      this._fireKey({ type: 'ds-succ', target: c, roll, success: c.deathSaveSuccess });   // 2026-08-31 关键事件
    } else {
      c.deathSaveFail++;
      this._log(c.name + ' 掷死亡豁免：d20=' + roll + '（失败 ' + c.deathSaveFail + '/3）');
      this._fireKey({ type: 'ds-fail', target: c, roll, fail: c.deathSaveFail });   // 2026-08-31 关键事件
    }
    this._fire(this._listeners.combatantChanged, c);

    if (c.deathSaveFail >= 3) {
      c.isDead = true;
      this._log(c.name + ' 死亡！（死亡豁免 3 失败）');
      this._fireKey({ type: 'death', target: c, via: 'death-save' });   // 2026-08-31 关键事件：死亡豁免致死
    } else if (c.deathSaveSuccess >= 3) {
      c.isStable = true;
      this._log(c.name + ' 稳定（昏迷中）');
    }
  }

  _nextAliveIndex() {
    for (let i = 1; i <= this._combatants.length; i++) {
      const idx = (this._actorIndex + i) % this._combatants.length;
      const c = this._combatants[idx];
      if (c.isAlive && !(c.isDown && !c.isPlayer)) return idx;   // `gr173`：濒死 NPC 不再行动（玩家倒地照常过回合）
    }
    return this._actorIndex; // _checkCombatEnd 已保证不会走到
  }

  /** 任一阵营全灭（死亡，不含倒地）即结束战斗并广播结果（幂等：已结束不重复广播）。 */
  _checkCombatEnd() {
    if (this.phase === TurnPhase.CombatEnded) return true;
    let playerAlive = false, enemyAlive = false;
    for (const c of this._combatants) {
      if (!c.isAlive) continue;
      if (c.isPlayer) {
        // 2026-08-24：全员倒地即冒险失败（isDown 不算存活）——不再鞭尸等死亡豁免全失败
        if (!c.isDown) playerAlive = true;
      } else if (!c.isDown) enemyAlive = true;   // `gr173` 非致命：被击晕濒死的敌人**已退出战斗**（否则永远打不完）
    }
    if (playerAlive && enemyAlive) return false;

    this.phase = TurnPhase.CombatEnded;
    this.currentActor = null;
    this._links = [];   // 2026-09-10 连接特效：战斗结束清空（幂等，防残留）
    this._recurring = [];   // 2026-09-16 持续形态：同上（战斗结束清空）
    this._log(playerAlive ? '—— 战斗结束：玩家胜利 ——' : '—— 战斗结束：全军覆没 ——');
    this._fire(this._listeners.combatEnded, playerAlive);
    return true;
  }
}

/**
 * 休息规则（冒险模式，纯逻辑可单测；玩家手册 §8 休息）
 * - 短休：至少 1 小时安静活动；花费生命骰恢复——每粒 = 骰面 + 体质修正（至少 0，不超 maxHp）
 * - 长休：至少 8 小时——恢复全部 HP 与法术位、恢复一半生命骰（至少 1 粒）、力竭 -1 级、
 *   清除临时效果（duration > 0 的回合级效果）；需全队 ≥1 HP（死亡/倒地者无法获益）且营地补给足够；
 *   24 小时一次的频率由会话层（game.js）限制
 */
class RestRules {
  constructor(dice) {
    if (!dice) throw new Error('RestRules 需要 DiceEngine');
    this._dice = dice;
  }
  _mod(v) { return Math.floor((v - 10) / 2); }
  /** 取该成员的**诗人等级**（2026-09-21）：支持兼职 classes；兼容英文 id / 中文名；非诗人 = 0 */
  _bardLevel(c) {
    if (!c) return 0;
    const list = (c.classes && c.classes.length) ? c.classes : [{ cls: c.cls, level: c.level || 1 }];
    return list.reduce((s, e) => {
      const raw = e && e.cls;
      const id = (typeof OD.clsId === 'function') ? OD.clsId(raw) : raw;
      return (id === 'bard' || raw === '吟游诗人') ? s + (e.level || 0) : s;
    }, 0);
  }
  /** 队伍的休憩曲骰面（2026-09-21 吟游诗人 L2+：短休额外恢复骰）：取队伍里诗人最高等级
      （L2 d6 / L9 d8 / L13 d10 / L17 d12）；无诗人返回 0（调用方据此跳过掷骰，不影响随机序列） */
  songOfRestDie(party) {
    let die = 0;
    (party || []).forEach(c => {
      const lv = this._bardLevel(c);
      if (lv < 2) return;
      const d = lv >= 17 ? 12 : lv >= 13 ? 10 : lv >= 9 ? 8 : 6;
      if (d > die) die = d;
    });
    return die;
  }
  /** 掷 1 粒生命骰：恢复 = 骰面 + 体质修正（至少 0），不超过 maxHp；消耗 1 粒剩余 */
  spendHitDie(c) {
    if (c.hitDiceLeft <= 0) return { ok: false, reason: '无剩余生命骰' };
    if (c.hp >= c.maxHp) return { ok: false, reason: '已满生命' };
    c.hitDiceLeft--;
    const roll = this._dice.roll(c.hitDiceType || 8);
    const mod = this._mod(c.con != null ? c.con : ((c.attributes && c.attributes.con) || 10));
    const oldHp = c.hp;
    const recovered = Math.min(c.maxHp - oldHp, Math.max(0, roll + mod));
    c.hp += recovered;
    return { ok: true, roll, mod, recovered, oldHp, hp: c.hp, hitDiceLeft: c.hitDiceLeft };
  }
  /**
   * 短休一键结算（BG3 式）：每人自动掷**所有剩余生命骰**（骰面 + 体质修正，截断至 maxHp）；
   * 契约魔法（邪术师 pact）法术位回满。每日次数（长休间 2 次）由会话层限制。
   * 返回每人 { name, rolls, mod, recovered, oldHp, hp, hitDiceLeft, pactRestored }
   */
  shortRest(party) {
    /* 休憩曲（2026-09-21 吟游诗人 L2+）：队伍里有诗人时，**用生命骰恢复过**的人额外多回一个休憩曲骰。
       骰面按队伍里诗人最高等级取（L2 d6 / L9 d8 / L13 d10 / L17 d12）；无诗人 = 0（不掷，序列不变）。 */
    const songDie = this.songOfRestDie(party);
    return party.filter(c => !c.isDead).map(c => {
      const mod = this._mod(c.con != null ? c.con : ((c.attributes && c.attributes.con) || 10));
      const rolls = [];
      let recovered = 0;
      // 召唤物无生命骰：短休直接回满（2026-08-22 用户：召唤物一并恢复）
      if (c.summoned) {
        recovered = Math.max(0, c.maxHp - c.hp);
        c.hp += recovered;
        return { name: c.name, rolls: ['回满'], mod: 0, recovered, oldHp: c.hp - recovered, hp: c.hp, hitDiceLeft: 0 };
      }
      while (c.hitDiceLeft > 0 && c.hp < c.maxHp) {
        c.hitDiceLeft--;
        const r = this._dice.roll(c.hitDiceType || 8);
        rolls.push(r);
        recovered += Math.max(0, r + mod);
      }
      recovered = Math.min(c.maxHp - c.hp, recovered);
      // 休憩曲（吟游诗人 L2+）：本次真的靠生命骰回了血才额外回一个休憩曲骰
      let song = 0;
      if (songDie && recovered > 0) {
        song = this._dice.roll(songDie);
        recovered = Math.min(c.maxHp - c.hp, recovered + song);
      }
      const oldHp = c.hp;
      c.hp += recovered;
      const pact = !!(c.pact && c.spellSlotMax);
      if (pact) {
        // 2026-09-07 修：短休只回「契约本环」——官方 pact 槽短休恢复，兼职 full 槽只长休回
        //   （pactRowOf 需 classes 契约级数现算；无 classes 的旧数据/测试直构回退整表深拷贝保兼容）
        const row = (c.classes && c.classes.length && typeof OD.pactRowOf === 'function') ? OD.pactRowOf(c.classes) : null;
        if (row) {
          const pRing = Number(Object.keys(row)[0]);
          if (pRing > 0) c.spellSlots[pRing] = row[pRing];
        } else {
          c.spellSlots = JSON.parse(JSON.stringify(c.spellSlotMax));
        }
      }
      // 战技卓越骰（2026-08-26 战斗大师）：短休恢复满值（5e 规则）
      if (c.superiorityMax) c.superiorityDice = c.superiorityMax;
      if (c.kiMax) c.ki = c.kiMax;   // 武僧气点（2026-09-16）：短休回满（官方：短休或长休恢复）
      // 诗人激励（2026-09-21）：**仅激励之源（诗人 L5+）**才短休恢复；不满 5 级只长休恢复
      const inspShort = c.inspShortRest || this._bardLevel(c) >= 5;
      if (c.inspMax && inspShort) c.insp = c.inspMax;
      // 荒野形态（2026-09-21 德鲁伊，官方 L2）：**短休**也全部恢复（无需 L5 之类门槛）
      if (c.wsMax) c.ws = c.wsMax;
      if (c.asMax) c.asLeft = c.asMax;   // 动作如潮（2026-09-21 战士）：短休恢复全部次数
      // 术法点（2026-09-21 术士，官方）：短休**不**恢复，仅 L20「术法复苏」恢复 4 点（封顶上限）
      if (c.spMax && c.spRestore4) c.sp = Math.min(c.spMax, (c.sp || 0) + 4);
      /* 奥术回想（2026-09-21 法师 L1，官方）：每日 1 次，短休后恢复若干已消耗法术位——
         总环阶 ≤ ⌈法师等级/2⌉ 且每枚 < 6 环。公式与"短休有无收益"判定共用 `OD.arcaneRecoverable`
         （唯一真源，见 data.js）；官方由玩家自选，原型自动从低环往高环贪心补。
         ⚠ 只有**真的恢复了**才置 `arcaneRecoveryUsed`（法术位全满时不浪费当日次数）。 */
      let arcane = null;
      if (typeof OD.arcaneRecoverable === 'function') {
        const rec = OD.arcaneRecoverable(c);
        if (rec) {
          c.spellSlots = c.spellSlots || {};
          Object.keys(rec.restored).forEach(r => { c.spellSlots[r] = (c.spellSlots[r] || 0) + rec.restored[r]; });
          c.arcaneRecoveryUsed = true;
          arcane = rec;
        }
      }
      // 招牌法术（2026-09-21 法师 L20）：**短休**也恢复免费次数（官方：短休或长休）
      if (c.signatureSpells && c.signatureSpells.length) {
        const sg = {};
        c.signatureSpells.forEach(id => { sg[id] = 1; });
        c.signatureLeft = sg;
      }
      // 幸运一击（2026-09-21 盗贼 L20，官方：**短休或长休**都能再用一次）
      if (c.slMax) c.sl = c.slMax;
      // 魔能祈唤（2026-09-21 P3）：标了"1 次/**短休**或长休"的授予法术恢复（其余只长休恢复，见 longRest）
      if (c.invLeft && c.invShort) c.invShort.forEach(k => { if (c.invLeft[k] != null) c.invLeft[k] = 1; });
      // 符文骑士符文（2026-09-22 P6 TCE，官方：每个符文的激活短休**或**长休后恢复）→ 回到 runeMax（L15 起 2 次）
      if (c.runeLeft) Object.keys(c.runeLeft).forEach(k => { c.runeLeft[k] = c.runeMax || 1; });
      // 引导神力（2026-09-21 牧师 L2，官方：**短休或长休**后全部恢复）
      if (c.cdMax) c.cd = c.cdMax;
      // 坚韧狂暴 DC（2026-09-21 野蛮人 L11，官方：短休或长休后重置为 10）
      if (c.relentlessRage) c.rageSaveDC = 10;
      /* 不知疲倦（2026-09-21 游侠 TCE L10，官方）：完成短休时**力竭等级 −1**（若有）。
         ⚠ 与长休的"力竭 −1"是两条独立来源，各降 1 级；降到 0 即移除该效果。
         ⚠ RestRules 里**没有 `_log`**（日志都在 CombatCore / 视图层）——只回标志位，由 game.js 渲染。 */
      let tirelessExhaust = false;
      if (c.tlMax) {
        const ex = (c.effects || []).find(e => e.id === 'exhausted');
        if (ex) {
          ex.level = (ex.level || 1) - 1;
          if (ex.level <= 0) c.effects = c.effects.filter(e => e !== ex);
          tirelessExhaust = true;
        }
      }
      return { name: c.name, rolls, mod, recovered, song, oldHp, hp: c.hp, hitDiceLeft: c.hitDiceLeft, pactRestored: pact, arcane, tirelessExhaust };
    });
  }

  /**
   * 长休结算：全队 ≥1 HP（死亡/倒地不可获益）；营地补给足够则扣除；
   * HP 全恢复、法术位回满（spellSlotMax）、生命骰恢复一半（至少 1 粒）、力竭 -1 级、
   * 清除全部临时效果（duration > 0；力竭已单独处理）。
   * 返回 { ok, reason?, blocked?, need?, have?, report? }；report 每人 { name, healed, exhausted, cleared, hitDice }
   */
  longRest(party, supplies, needSupplies) {
    const blocked = party.find(c => c.isDead || (c.hp || 0) < 1);
    if (blocked) return { ok: false, reason: 'downed', blocked };
    if (supplies < needSupplies) return { ok: false, reason: 'supplies', need: needSupplies, have: supplies };
    const report = party.map(c => {
      const ex = (c.effects || []).find(e => e.id === 'exhausted');
      const exhausted = ex ? (ex.level || 1) : 0;
      if (ex) {
        ex.level = exhausted - 1;
        if (ex.level <= 0) c.effects = c.effects.filter(e => e !== ex);
      }
      /* 2026-09-24 用户第 5 项拍板：「长休就全清掉」——原来只清 `duration > 0` 的效果，
         于是战前增益里**不限时**的那类（守护之链、持久 buff）会永远挂在身上。
         现在清掉**除力竭以外的一切**（力竭是"等级"不是回合数，走单独衰减）。 */
      const cleared = (c.effects || []).filter(e => e.id !== 'exhausted').map(e => e.name);
      if (cleared.length) c.effects = (c.effects || []).filter(e => e.id === 'exhausted');
      const oldHp = c.hp;
      c.hp = c.maxHp;
      if (c.spellSlotMax) c.spellSlots = JSON.parse(JSON.stringify(c.spellSlotMax));
      if (c.arcana) {  // 玄奥秘法每日恢复（2026-09-07）：各环回 1 次
        const aLeft = {};
        Object.keys(c.arcana).forEach(r => { aLeft[r] = 1; });
        c.arcanaLeft = aLeft;
      }
      /* 2026-10-11（用户：「传奇抗性每日会恢复，检查一下」）：传奇抗性 = **每日 N 次**，
         长休回满（与玄奥秘法/祈唤/符文同一套"日次数"口径）；短休不回。 */
      if (c.legendaryResistMax) c.legendaryResistLeft = c.legendaryResistMax;
      if (c.eldritchMasterUsed) c.eldritchMasterUsed = false;   // 魔能掌控（邪术师 L20）：长休重置（2026-09-07）
      if (c.arcaneRecoveryUsed) c.arcaneRecoveryUsed = false;   // 奥术回想（法师 L1，2026-09-21）：每日 1 次，长休重置
      // 招牌法术（2026-09-21 法师 L20）：长休恢复全部免费次数
      if (c.signatureSpells && c.signatureSpells.length) {
        const sg = {};
        c.signatureSpells.forEach(id => { sg[id] = 1; });
        c.signatureLeft = sg;
      }
      // 熟练探险家的两条主动特性（2026-09-21 游侠 TCE L10）：长休恢复全部次数
      if (c.nvMax) c.nv = c.nvMax;
      if (c.tlMax) c.tl = c.tlMax;
      // 幸运一击（2026-09-21 盗贼 L20，官方：**短休或长休**都恢复；短休那处在 shortRest 里）
      if (c.slMax) c.sl = c.slMax;
      // 引导神力 / 神圣干预（2026-09-21 牧师）：引导神力长休恢复；**神圣干预只有长休**恢复（官方）
      if (c.cdMax) c.cd = c.cdMax;
      if (c.diMax) c.di = c.diMax;
      // 狂暴次数（2026-09-21 野蛮人，官方：**长休**恢复全部——用户表原文「必须完成一次长休才能再次使用狂暴」）
      //   + 坚韧狂暴 DC 重置（短休那处也重置，见 shortRest）
      if (c.rageMax) c.rage = c.rageMax;
      if (c.relentlessRage) c.rageSaveDC = 10;
      if (c.talismanMax) c.talismanLeft = c.talismanMax;        // 塔罗斯之符：长休按熟练加值回满（2026-09-07）
      if (c.superiorityMax) c.superiorityDice = c.superiorityMax;   // 战技卓越骰（2026-08-26）：长休恢复满值
      if (c.kiMax) c.ki = c.kiMax;   // 武僧气点（2026-09-16）：长休回满
      if (c.inspMax) c.insp = c.inspMax;   // 诗人激励（2026-09-21）：长休回满（与激励之源无关，L1 起就吃长休）
      if (c.wsMax) c.ws = c.wsMax;         // 荒野形态（2026-09-21 德鲁伊）：长休全部恢复
      if (c.asMax) c.asLeft = c.asMax;     // 动作如潮（2026-09-21 战士）：长休全部恢复
      if (c.spMax) c.sp = c.spMax;         // 术法点（2026-09-21 术士，官方）：长休全部恢复
      // 魔能祈唤（2026-09-21 P3）：全部"1 次/长休"的授予法术恢复；守护馈赠的"长休前一次"一并重置
      if (c.invLeft) Object.keys(c.invLeft).forEach(k => { c.invLeft[k] = 1; });
      if (c.invDeathUsed) c.invDeathUsed = false;
      // 符文骑士符文（2026-09-22 P6 TCE）：长休同样恢复全部符文激活（回 runeMax）
      if (c.runeLeft) Object.keys(c.runeLeft).forEach(k => { c.runeLeft[k] = c.runeMax || 1; });
      if (c.isDown) { c.isDown = false; c.deathSaveSuccess = 0; c.deathSaveFail = 0; }
      const maxHd = Math.max(1, c.level || 1);
      c.hitDiceLeft = Math.min(maxHd, (c.hitDiceLeft || 0) + Math.max(1, Math.floor(maxHd / 2)));
      return { name: c.name, healed: c.maxHp - oldHp, exhausted, cleared, hitDice: c.hitDiceLeft };
    });
    return { ok: true, report };
  }
}

/* 2026-10-06 Phase 4：解除链的词表随规则层一起导出（视图层/模型/测试共用一份，别各写一套）。
   `label` 与 `js/mod-data.js` 里 `removableBy` 的 opts 是同一张表——`combat-core.test.js` 有一条断言盯着它们一致。 */
OD.rules = { Combatant, DiceEngine, FixedRandom, CombatCore, RestRules, TurnPhase,
  removal: { methods: REMOVAL_METHODS, label: REMOVAL_LABEL, byId: REMOVAL_BY_ID } };
if (typeof module !== 'undefined' && module.exports) module.exports = OD;
