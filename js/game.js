/* ============================================================
   game.js · 游戏会话 + LLM DM 聊天界面（模式一）
   session：会话状态（对话历史/队伍/世界知识/背包）——与 05 存档同构
   模拟 DM：关键词规则回复 + 二次请求协议可视化 + 线索解锁 + 战斗触发
   ⚠ 无真实 LLM（原型）；Unity 版接国内 API（DeepSeek OpenAI 兼容）
   ============================================================ */
var OD = window.OD || {};

/* ================= 战斗模块兜底（2026-09-18 事故修复） =================
   起因：用户真机「读档点击无反应」+「fight 指令失效」，两次都是同一个根因——
   **`OD.battle` 为 undefined**（其浏览器环境里 `js/battle.js` 没成功执行），
   而 game.js 里有 21 处直接 `OD.battle.xxx()`，于是抛 Uncaught TypeError 把整条流程打断。
   这里在 game.js 加载时（早于 battle.js）先放一个**提示型替身**：
     · 正常情况下 battle.js 随后会用自己的实现**覆盖**它（battle.js 里是无条件赋值）→ 行为不变；
     · 万一日志 battle.js 没执行成功，各处调用只会拿到**明确可行动的提示**，不再静默炸掉。
   ⚠ 未修根因（为何 battle.js 未执行），但把"静默失败"变成"看得见的失败"。 */
(function () {
  if (OD.battle) return;
  const warn = what => {
    const m = '⚠ 战斗模块未加载（js/battle.js）——' + what + '不可用。请先 Ctrl+F5 强刷；'
      + '若仍不可用：F12 → Network 看 js/battle.js 是否 200，Console 过滤 "battle" 是否有红字。';
    try { if (OD.ui && OD.ui.toast) OD.ui.toast(m, 'warn'); } catch (e) { /* ignore */ }
    try { console.error(m); } catch (e) { /* ignore */ }
  };
  const noop = what => function () { warn(what); return null; };
  OD.battle = {
    start: noop('战斗'), restore: noop('读档战斗'), endBattle: noop('结束战斗'), abortBattle: noop('放弃战斗'),
    setRemote: noop('多人战斗同步'), mpExecRemoteOp: noop('多人战斗指令'), mpAiNow: noop('AI 行动'),
    getCore: () => null, getB: () => null, getCell: () => 46, hasProjectile: () => false,
    clearRemote() {}, resetRemote() {}, mpPlayAnim() {}, mpBroadcastBattle() {}, mpExecSkill() {},
    tryCastSkill() {}, moveUnit() {}, checkOpportunityAttack() {}, checkPlayerOpportunityAttack() {}
  };
})();

/* ================= 会话 ================= */
/** 共享 AC 计算（2026-08-23 从 panelGame.recalcAc 提取：session 建团与 panelGame 装备/卸下共用）：
    护甲/盾影响 AC——无护甲 = 裸身 10+敏捷修正；重甲不加敏捷；盾 +2；
    新槽位（头盔/手套等）普通物品无 AC，魔法物品带 acBonus 累加 */
OD.calcAc = function (p) {
  const eq = p.equipment || {};
  const sh = eq.off === 'shield' ? 2 : 0;
  const a = eq.armor ? OD.findItem(eq.armor) : null;
  const dm = OD.mod(p.dex || 10);
  let ac;
  if (!a) {
    // 龙族血统·龙族体魄（2026-08-24 子职业）：未着甲 AC = 13 + 敏捷修正（5e 1 级特性）
    const sub = (p.subclasses && p.subclasses[OD.clsId(p.cls)]) || p.subclass;
    let base = (sub === 'draconic' ? 13 : 10) + dm;
    /* 无甲防御（2026-09-21 官方补齐——两处**此前完全没实现**，取适用者最优）：
         · 武僧 L1：AC = 10 + 敏捷 + **感知**；官方要求**未持盾**（持盾则本条不生效，仍吃盾 +2）
         · 野蛮人 L1：AC = 10 + 敏捷 + **体质**（可持盾）
       兼职按各职业独立等级判定（OD.classLevelOf 兼容中英文职业名）。 */
    const attrs = p.attributes || {};
    const wisMod = OD.mod(p.wis != null ? p.wis : (attrs.wis != null ? attrs.wis : 10));
    const conMod = OD.mod(p.con != null ? p.con : (attrs.con != null ? attrs.con : 10));
    const unarmored = [];
    if (OD.classLevelOf(p, 'monk') >= 1 && !sh) unarmored.push(10 + dm + wisMod);
    if (OD.classLevelOf(p, 'barbarian') >= 1) unarmored.push(10 + dm + conMod);
    if (unarmored.length) base = Math.max(base, ...unarmored);
    /* 幽影护甲（2026-09-21 P3 魔能祈唤，XPHB）："你可以不消耗法术位对自己施放法师护甲" ⇒ 未着甲时
       AC = 13 + 敏捷调整值（与龙族血统·龙族体魄同口径；法师护甲持盾照常 +2）。
       ⚠ AC 权威只在这里 —— 祈唤只提供 `mech.mageArmor`，别在 battle.js 再算一份。 */
    if (OD.hasInvocation && OD.hasInvocation(p, 'armor-of-shadows')) base = Math.max(base, 13 + dm);
    ac = base + sh;
  } else {
    // 中甲大师专长（2026-08-23）：中甲敏捷上限 2 → 3
    const cap = a.armorKind === 'medium' && (p.feats || []).includes('medium-armor-master') ? 3 : a.dexCap;
    const add = cap == null ? dm : Math.min(cap, dm);   // 轻甲全加 / 中甲≤2（大师≤3）/ 重甲 0
    ac = a.acBase + add + sh;
    // 战斗风格「防御」（2026-09-21 P1）：**着装护甲时** AC +1（未着甲不生效——官方原文）
    if (OD.hasFightingStyle(p, 'defense')) ac += 1;
  }
  // 新槽位魔法物品 AC 加成（head/arms/feet/hands/neck/cloak/ring——普通物品 acBonus 缺省 0）
  ['head', 'arms', 'feet', 'hands', 'neck', 'cloak', 'ring1', 'ring2'].forEach(sl => {
    const it = eq[sl] ? OD.findItem(eq[sl]) : null;
    if (it && it.acBonus) ac += it.acBonus;
  });
  // 双持客专长（2026-08-24 修：原在 battle.toCombatant 判定——冒险界面面板与战斗内不一致；统一 AC 权威在 calcAc）
  if ((p.feats || []).includes('dual-wielder')) {
    const m = eq.main ? OD.findItem(eq.main) : null;
    const o = eq.off ? OD.findItem(eq.off) : null;
    if (m && m.dice && o && o.dice) ac += 1;   // 双持两把武器 → AC +1
  }
  p.ac = ac;
  return ac;
};

OD.session = (function () {
  let cur = null;   // 当前会话数据（存档同构）
  let mirror = null;   // 2026-08-29 多人客机镜像：房主快照全量覆盖——渲染/弹层全部复用房主代码（面板一致）；
                       // 客机无本地存档，一切以房主为准（快照覆盖）

  /** 初始基础装备（按职业；角色数据无 equipment 时兜底——开团即自带武器/盾） */
  function defaultEquip(cls) {
    if (cls === 'fighter' || cls === '战士') return { main: 'longsword', off: 'shield', ranged: 'javelin' };
    if (cls === 'ranger' || cls === '游侠') return { main: 'dagger', ranged: 'shortbow' };
    if (cls === 'rogue' || cls === '盗贼') return { main: 'dagger', off: 'dagger', ranged: 'shortbow' };
    if (cls === 'cleric' || cls === '牧师') return { main: 'mace', off: 'shield' };
    if (cls === 'wizard' || cls === '法师') return { main: 'dagger' };
    // 2026-08-22 职业扩充
    if (cls === 'paladin' || cls === '圣武士') return { main: 'longsword', off: 'shield' };
    if (cls === 'druid' || cls === '德鲁依') return { main: 'quarterstaff' };
    if (cls === 'barbarian' || cls === '野蛮人') return { main: 'greatsword' };   // 双手巨剑
    if (cls === 'monk' || cls === '武僧') return {};   // 徒手攻击
    if (cls === 'bard' || cls === '吟游诗人' || cls === 'sorcerer' || cls === '术士' ||
        cls === 'warlock' || cls === '邪术师') return { main: 'dagger' };
    return {};
  }

  /** 休息字段兜底：按职业表补 生命骰/法术位（旧存档/新角色统一；长休按 spellSlotMax 重置） */
  function applyRestDefaults(p) {
    const tab = OD.CLASS_REST && OD.CLASS_REST[p.cls];
    if (p.level == null) p.level = 1;
    if (!p.hitDiceType) p.hitDiceType = (tab && tab.hitDiceType) || 8;
    if (p.hitDiceLeft == null) p.hitDiceLeft = p.level || 1;
    // 2026-08-25 修：法术位满表按**等级**取（OD.slotsAtLevel——原 CLASS_REST 只有 Lv1 表，
    // 学徒莉娜 Lv9 预设法术位错算成 1 环 2 个）
    if (!p.spellSlotMax) p.spellSlotMax = OD.slotsAtLevel ? OD.slotsAtLevel(p.cls, p.level || 1) : ((tab && tab.spellSlotMax) || null);
    if (!p.spellSlots) p.spellSlots = p.spellSlotMax ? JSON.parse(JSON.stringify(p.spellSlotMax)) : {};
    if (p.pact == null) p.pact = !!(tab && tab.pact);   // 契约魔法（邪术师）：短休恢复法术位
    if (!p.classes || !p.classes.length) p.classes = [{ cls: p.cls, level: p.level || 1 }];   // 旧存档兼容（2026-08-24 兼职）
    if (!p.subclasses) p.subclasses = {};
    // 2026-09-07 邪术师扫荡新字段兜底（旧档/新角色统一；默认即缺省）
    if (p.extraSpellIds == null) p.extraSpellIds = [];        // 不占已知法术上限的授予/白送法术记账（子职授予/玄奥秘法/契书戏法/魔法学徒…）
    if (p.arcana == null) p.arcana = {};                      // 玄奥秘法（邪术师 11/13/15/17+）：{ 环: 法术id }，每日各 1 次
    if (p.arcanaLeft == null) p.arcanaLeft = {};              // 秘法当日剩余 { 环: 1|0 }（长休恢复）
    if (p.pactBoon == null) p.pactBoon = null;                // 魔契恩泽（邪术师 L3）：tome/blade/talisman/chain
    if (p.tomeCantripIds == null) p.tomeCantripIds = [];      // 书之魔契白送戏法 id（不计已知戏法上限）
    if (p.talismanMax == null) p.talismanMax = 0;             // 塔罗斯之符每日次数（= 熟练加值，符之魔契授予时给）
    if (p.talismanLeft == null) p.talismanLeft = p.talismanMax;
    if (p.eldritchMasterUsed == null) p.eldritchMasterUsed = false;  // 魔能掌控（邪术师 L20）：每日 1 次标记
    /* 卓越骰（2026-09-22 P5 战技收口）：**会话角色上的两本账合并**。
       `OD.superiorityMaxOf` 是唯一真源（战斗大师 4 + 战技专家 1 + 卓越技巧 1）；
       以前这段只写死在 `battle.js` 的 toCombatant 里 ⇒ 会话角色上**永远没有** `superiorityMax`，
       于是 `shortRestBlockReason` 里那条判定和休息恢复**一直是死代码**。
       注意：这里只在**缺省**时盖章，不覆盖已有值（升级/子职变更由 openLevelUp 与休息路径重算）。 */
    if (p.superiorityMax == null) p.superiorityMax = OD.superiorityMaxOf(p);
    if (p.superiorityDice == null) p.superiorityDice = p.superiorityMax;
    /* 2026-09-22 P6 符文骑士符文 / 奥术射击（战士）：旧档兜底（默认即缺省） */
    if (p.runes == null) p.runes = [];                        // 已知符文 id（2/3/4/5 个）
    if (p.runeLeft == null) p.runeLeft = {};                  // 符文激活剩余次数 { 符文id: n }（短休/长休恢复）
    if (p.shots == null) p.shots = [];                        // 已知奥术射击 id（2..6 个）
    if (p.shotLeft == null) p.shotLeft = p.shots.length ? OD.arcaneShotUsesOf() : 0;   // 奥术射击剩余次数（2 次/短休）
    return p;
  }

  function freshParty(chars) {
    // 角色副本（当前 HP 独立于角色库）
    return chars.map((c, i) => {
      const hp = c.maxHp || c.hp;
      const p = {
        id: c.id, name: c.name, race: c.race, cls: c.cls, avatar: c.avatar || '🧙',
        appearance: String(c.appearance || ''),   // 2026-11-21 AI 绘图外貌原文
        appearancePrompt: String(c.appearancePrompt || ''),   // 保存时 LLM 提炼的英文视觉提示词
        // 2026-08-24 修：预设角色（学徒莉娜 Lv9 等）等级丢失——此前硬编码 1，莉娜变 Lv1
        level: c.level || 1,
        classes: [{ cls: c.cls, level: c.level || 1 }],   // 2026-08-24 兼职：职业列表（主职业第一；各职业独立等级，总等级 = p.level）
        subclasses: {},                        // 兼职子职业映射 { clsId: subId }（主职业兼容 p.subclass）
        hp: hp, maxHp: hp, ac: c.ac, attackBonus: c.attackBonus,
        damageDice: c.damageDice || '1d6', damageBonus: c.damageBonus || 2,
        attributes: c.attributes || {}, skills: c.skills || [],
        feats: c.feats ? c.feats.slice() : [],   // 2026-08-23 修：专长随角色入库（此前丢失——mobile/durable 等专长进战斗不生效）
        spells: c.spells ? JSON.parse(JSON.stringify(c.spells)) : null,   // 深拷贝：升级习得法术不污染角色库
        equipment: c.equipment ? JSON.parse(JSON.stringify(c.equipment)) : defaultEquip(c.cls),
        // 装备槽 { main, off, ranged, armor } = 物品 id（角色数据无装备 → 按职业给基础装备）
        unlimitedSpells: !!c.unlimitedSpells,   // 测试用：无视法术位限制（学徒莉娜 = 高环测试队员）
        ai: !!c.ai,   // 2026-08-28 AI 队友（多人缺人补位）：战斗回合自动行动
        owner: c.owner || 'host',   // 2026-08-29 多人归属（startGame 槽位映射：房主名/'ai'/客机名）
        dex: (c.attributes && c.attributes.dex) || 10, order: i, state: ''
      };
      /* 2026-09-21 P2 修：可选职业特性（专精 / 战斗风格 / 战技 / 超魔法 / 法术精通 / 招牌法术 / 授予法术记账）
         必须随角色进团。`freshParty` 是**逐字段白名单**，凡后加的表都会在这里被**静默丢掉**——
         （重新建团 / 从角色库选一个 L10 角色进新冒险 → 特性全没了；升级时写入的字段在会话内看不出问题，
           所以这个坑一直没暴露）。⚠ 只在源字段存在时才拷（`undefined` 与 `[]` 语义不同：
         战技未给 = 走职业默认，给了空数组 = 明确"没有"）。 */
      ['expertise', 'fightingStyles', 'maneuvers', 'metamagic', 'signatureSpells', 'extraSpellIds', 'invocations',
        'elements', 'runes', 'shots'].forEach(k => {
        if (c[k]) p[k] = c[k].slice();
      });
      /* 2026-09-22 P6：**剩余次数**类字段（不是"已选表"而是"用掉多少"）——同样只在源字段存在时拷，
         否则 `runeLeft` 会被新会话的默认值覆盖成满值（"重新建团就白送一次符文"）。
         ⚠ `arcanaLeft` 有同样的问题，但那是 P3 的老账，本轮不动（已记入 [[next-session-todo-2026-09-02]]）。 */
      if (c.runeLeft) p.runeLeft = Object.assign({}, c.runeLeft);
      if (c.shotLeft != null) p.shotLeft = c.shotLeft;
      if (c.superiorityDice != null) p.superiorityDice = c.superiorityDice;
      if (c.spellMastery) p.spellMastery = Object.assign({}, c.spellMastery);
      if (c.signatureLeft) p.signatureLeft = Object.assign({}, c.signatureLeft);
      /* 2026-09-24 用户第 6 项：**战役长期祝福**随角色进团（深拷贝——否则两个会话共享同一份祝福数组）。
         ⚠ 又是一个"逐字段白名单"漏字段的经典位置（同 `arcanaLeft` 的老账）。 */
      if (c.blessings && c.blessings.length) p.blessings = JSON.parse(JSON.stringify(c.blessings));
      applyRestDefaults(p);
      OD.calcAc(p);   // 初始装备生效（2026-08-23 修：此前 ac 直接取角色库裸身值，默认盾/护甲不加 AC——拆卸重装才触发 recalc）
      // 2026-09-02 升级历程：Lv1 新角色建团即写初始基线（角色卡右侧面板从创建阶段开始陈列）
      if (!p.levelLog && (p.level || 1) <= 1) {
        const e2 = OD.ui.esc;
        const cs0 = (p.classes && p.classes.length) ? p.classes : [{ cls: p.cls, level: p.level || 1 }];
        const job0 = cs0.map(x => ((OD.CLASSES.find(k => k.id === OD.clsId(x.cls) || k.name === x.cls) || {}).name || x.cls) + ' Lv' + x.level).join(' + ');
        const bl = ['种族：' + e2(p.race || '—') + ' · 职业：' + e2(job0)];
        if (p.subclass) {
          const en0 = ((OD.SUBCLASSES || {})[OD.clsId(p.cls)] || []).find(s => s.id === p.subclass);
          bl.push('子职业：' + e2((en0 && en0.name) || p.subclass));
        }
        if ((p.skills || []).length) bl.push('初始技能熟练：' + p.skills.map(e2).join('、'));
        const cantR = (p.spells && p.spells.cantrips || []).length;
        if (cantR) bl.push('初始戏法 ' + cantR + ' 道');
        p.levelLog = [{ lv: 1, title: '初始创建', lines: bl }];
      }
      return p;
    });
  }

  function begin(assembly, chars) {
    /* 2026-09-24 用户拍板「剧本并入世界书」：建团只需一本书。
       `assembly.worldbook`（书 id）优先，老存档只有 `assembly.script` 时也兼容（findBook 名字/ id 都能找）。
       书 → 老剧本形状走 `OD.scriptOfBook`：既有生成管线（模板/LLM 增强）**一行不改**即可工作。

       ⚠ 2026-09-25 全量回归抓到的真 bug（`gr85` 起潜伏）：**老式「剧本 + 另一本世界书」的配对不能走书路径**。
       夹具/老存档里 `script='旅队遇袭'` + `worldbook='遗忘大陆'` 是**两个不同的东西**；
       原来这里先 `findBook(worldbook)` 拿到「遗忘大陆」那本书、再用 `scriptOfBook` 造一个**合成剧本**
       —— 那本世界书没有 `scene.defaultEnemies`、`llm.entries` 也故意留空
       ⇒ 档案**没有预设遭遇、没有任务物品**（阶段引擎用例三条断言就是这么红的：
       关键词命中遭遇 → 战斗 的整条链路断掉）。
       判据：**剧本 id 与书 id 不同 = 老配对** ⇒ 尊重剧本本体 + 那本书当世界书；
       相同（合并后的书，或前端传的是同一本）= 书路径。 */
    const wbBook = (OD.store.findBook && assembly.worldbook) ? OD.store.findBook(assembly.worldbook) : null;
    const scMatch = OD.findScript(assembly.script);
    const legacyPair = !!(scMatch && (!wbBook || wbBook.id !== scMatch.id));
    const book = legacyPair ? wbBook : (wbBook || (OD.store.findBook && OD.store.findBook(assembly.script)) || null);
    const script = legacyPair ? scMatch : (book ? OD.scriptOfBook(book) : scMatch);
    const wbId = legacyPair ? (wbBook ? wbBook.id : assembly.worldbook) : (book ? book.id : assembly.worldbook);
    const pref = OD.store.getPreference();
    // 2026-08-26 冒险档案：建团后一次性生成落库、全程引用（LLM 不记忆——生成一次我们存，需要时我们调；
    // 模板生成立即可用；2026-08-27 配置 apiKey 时后台 LLM 生成增强版（NPC 故事/遭遇/任务物品），完成后替换）
    let campaignId = assembly.campaignId || null;
    if (!campaignId) {
      /* 2026-09-25（`gr104`）用户真机「开团失败：Cannot read properties of null (reading 'regions')」的根因：
         localStorage 写满 ⇒ 档案分片/索引没写进去 ⇒ `findCampaign` 返回 null ⇒ 下面直接解引用。
         两头修：① 建团前先回收没被引用的旧档案腾地方；② 档案落盘失败**给出人话**（含占用数字与处置），
         绝不让它变成一句 TypeError（玩家看不出是"存储满了"）。 */
      OD.store.gcCampaigns(assembly.campaignId || null);
      const camp = OD.generateCampaign(script, assembly.scope, wbId);
      const wr = OD.store.saveCampaign(camp);
      campaignId = camp.id;
      if (!OD.store.findCampaign(campaignId)) {
        const rep = OD.store.storageReport ? OD.store.storageReport() : { totalKB: 0, quotaKB: 5120 };
        throw new Error('本地存储已满或写入失败（已占 ' + rep.totalKB + 'KB / 约 ' + rep.quotaKB + 'KB' +
          (wr && wr.reason ? '，原因 ' + wr.reason : '') +
          '）——冒险档案没能落盘。请先到「设置 → 数据」点「🧹 清理无用的冒险档案」，' +
          '或删掉不用的存档槽（存档面板的 🗑），再重新开团。');
      }
    }
    const campaign = OD.store.findCampaign(campaignId);
    if (!campaign) {
      throw new Error('冒险档案读不回来（id ' + campaignId + '）——存储可能已满或被清空，请清理存档后重试。');
    }
    /* 2026-09-26 用户第 4c 项：NPC 的随机初始物品 / 结构化法术 / 子职业 / 专长
       （`ensureNpcCombat`）**必须写回档案**——否则 `changeRegion` 每次从档案重建 `s.npcs`，
       这些都会被丢掉（用户真机：「所有 NPC 身上都是空空如也」）。写回后档案自足，跨区域/读档都在。
       ⚠ 只对还没做过的档案写一次；`ensureNpcCombat` 幂等（`_looted`）⇒ 不额外掷随机、骰序不漂移。 */
    /* ⚠ 只对**会被采用的 NPC**（非怪物名）做——怪物名 NPC 建团时本来就被过滤掉，
       对它们掷随机只会白白平移全局骰序（battle-flow 的固定 LCG 会假红）。 */
    const lootTargets = (campaign.npcs || []).filter(n => n && !OD.isMonsterNpc(n));
    if (lootTargets.some(n => !n._looted)) {
      // 2026-10-02：原来直接传函数引用 ⇒ `forEach` 会把**下标**当第二参（= `ensureNpcCombat` 的 `ctx`）传进去。
      // 以前无害（那时它只吃一个参数），现在 `ctx.pool` 是"MOD 法术池"的来源 ⇒ 必须显式包一层。
      lootTargets.forEach(n => OD.ensureNpcCombat(n));
      try { OD.store.saveCampaign(campaign); } catch (e) { console.warn('NPC 初始物品写回档案失败', e); }
    }
    if (OD.llm.enabled() && !assembly.campaignId) {
      // 2026-08-28 修：原 then 里调 appendSys/renderChat/renderSide 为跨 IIFE 引用（session→panelGame）必 ReferenceError，
      // LLM 增强替换后的 UI 刷新从未执行（异步 rejection 静默）——改走 panelGame 导出 + toast
      // 2026-08-28 生成锁：档案生成完整前全员禁操作（房主本地锁 + 广播 gen.started/done）
      OD.ui.toast('⏳ LLM 正在生成冒险档案（NPC → 预设遭遇 → 区域）…', '');
      if (OD.panelGame && OD.panelGame.mpSetGenerating) OD.panelGame.mpSetGenerating(true);
      // 2026-08-30 修：onProgress 回调跨 IIFE 必须走 OD.panelGame 导出（裸 mpGenDetail = ReferenceError
      // → promise reject → 生成锁永不释放 + chat 从未调用——代理终端无请求日志 + 一直转圈）
      OD.llmGenerateCampaign(script, assembly.scope, wbId, (stage, msg) => {
        if (OD.panelGame && OD.panelGame.mpGenDetail) OD.panelGame.mpGenDetail(msg || stage);
      }).then(enh => {
        if (OD.panelGame && OD.panelGame.mpSetGenerating) OD.panelGame.mpSetGenerating(false);
        if (!enh) {   // LLM 生成失败 → 模板档案继续用
          // 2026-09-10：原静默返回（断网/未配置时玩家只看到"正在生成"后无声回落）——明确提示
          OD.ui.toast('⚠ LLM 档案未生成（未配置或请求失败）——使用模板档案继续', 'warn');
          return;
        }
        // 2026-09-10：模块级失败明细出口（原断网也弹"已生成"成功 toast——哪些是模板兜底无从得知）
        // 2026-09-24：分母用 `enh.llmModules`（剧本自带区域时只跑 4 个模块，写死 /5 会误导）
        const enhMods = enh.llmModules || 5;
        const enhFails = (enh.llmFails || []);
        if (enhFails.length) {
          const failLines = enhFails.map(f => '· ' + f.title + '——' + (f.label || '未知错误') + (f.reason ? '｜' + String(f.reason).slice(0, 120) : ''));
          console.warn('LLM 冒险档案模块失败（' + enhFails.length + '/' + enhMods + '）：\n' + failLines.join('\n'));
          try { if (OD.net && OD.net.sendLog) OD.net.sendLog('⚠ LLM 冒险档案：' + enhFails.length + '/' + enhMods + ' 模块生成失败（模板兜底）', failLines.join('\n'), true); } catch (e) {}
          OD.ui.toast('⚠ 档案生成：' + enhFails.length + '/' + enhMods + ' 模块失败（已用模板兜底）——详情见 ~ 控制台', 'warn');
        }
        /* 2026-09-24：NPC 归属解析不到、被兜底塞进第一个区域时**必须说出来**（原来静默，症状 = "切区域后没人"）
           2026-09-25（用户：「⚠ 8 个 NPC 的所属区域没能解析出来」）：**光报数不够——要能照着改**。
           原来只给一个数字，用户点进编辑器看到的是 200+ 条词条平铺、这些人的"所属区域"还是空的
           （真值在解析时就被清成空串了），根本不知道该改谁、改成哪个区。现在列出
           **人名 + 它原本写的地名 + 系统按名字猜到的最像的区域**（猜不到就不给建议，不硬塞）。 */
        if (enh.npcFallback) {
          const regs = enh.regions || [];
          const first = (regs[0] && regs[0].name) || '起始区域';
          const fl = enh.npcFallbackList || [];
          const nameOf = id => ((enh.npcs || []).find(x => x && x.id === id) || {}).name || id;
          const shown = fl.slice(0, 8).map(x => {
            /* 建议 = 拿它原本写的那个地名再走一次松引用（`regionRaw` 已被整合层清掉，诊断值在这里）。
               猜不到就不给建议（宁可不说，也不要指错地方）。 */
            const sug = x.raw ? OD.resolveRegionRef(x.raw, regs, nameOf(x.id)) : { id: '' };
            const to = sug.id ? ((regs.find(r => r.id === sug.id) || {}).name || sug.id) : '';
            return nameOf(x.id) + (x.raw ? '（写的是「' + x.raw + '」' : '（没写所属区域）') +
              (to ? ' → 建议改成「' + to + '」；' : '；');
          });
          cur.conversation.push({ role: 'sys', kind: 'warn',
            text: '⚠ ' + enh.npcFallback + ' 个 NPC 的所属区域没能解析出来，已按"当前人数最少的区域"分配（不再全塞进「' + first + '」）——' +
              (shown.length ? shown.join('') : '') +
              (enh.npcFallback > shown.length ? '另有 ' + (enh.npcFallback - shown.length) + ' 个；' : '') +
              '可在「剧本和世界书 → 管理 → ✎ 编辑词条」给这些 NPC 填上所属区域（重建团后生效）。' });
        }
        /* 2026-09-25（`gr104`）：LLM 增强档案落盘失败**不能**把 cur.campaignId 指过去——
           否则整局都在引用一个不存在的档案（区域图/区域面板全空、且看不出原因）。 */
        /* 2026-09-26 用户第 4c 项：同上——增强档案里的 NPC 随机初始物品/法术先写回档案再落盘。 */
        /* 2026-09-28 `gr167`：NPC 属性基建——身份（种族/职业/等级）→ 属性/HP/AC/攻击 → 法术专长背包。
           `OD.enrichNpc` = `ensureNpcCombat` + 身份/等级/六属性/派生数值（幂等，已给的字段不覆盖）。 */
        (enh.npcs || []).filter(n => !OD.isMonsterNpc(n))
          .forEach(n => OD.enrichNpc(n, { level: (cur && cur.regionLevel) || 1, chapter: OD.sessionChapter(cur) }));
        const enhWr = OD.store.saveCampaign(enh);
        if (!OD.store.findCampaign(enh.id)) {
          const rep = OD.store.storageReport ? OD.store.storageReport() : { totalKB: 0, quotaKB: 5120 };
          const msg = '⚠ LLM 增强档案没能落盘（本地存储已占 ' + rep.totalKB + 'KB / 约 ' + rep.quotaKB + 'KB' +
            (enhWr && enhWr.reason ? '，原因 ' + enhWr.reason : '') + '）——继续使用模板档案。' +
            '建议到「设置 → 数据」清理无用的冒险档案或删掉旧存档槽后重开。';
          console.warn(msg);
          try { cur.conversation.push({ role: 'sys', kind: 'warn', text: msg }); } catch (e) {}
          try { OD.ui.toast('⚠ LLM 增强档案没能落盘——已继续用模板档案', 'warn'); } catch (e) {}
          try { OD.panelGame.renderChat(); } catch (e) {}
          return;
        }
        cur.campaignId = enh.id;
        OD.store.setActiveCampaign(cur.campaignId);   // 2026-09-25：GC 白名单（别把在用的档案回收了）
        cur.npcs = enh.npcs.filter(n => !OD.isMonsterNpc(n))   // 2026-08-29 过滤怪物名 NPC；2026-09-26 改用 isMonsterNpc（长的 role 不再误杀）
          // 2026-09-28 `gr166`：**潜在商人也要开店**——`OD.asMerchant` 按 role 命中货架词表补 merchant + 刷货架
          .map(n => OD.asMerchant({
            ...n,
            attitude: n.attitude != null ? n.attitude : 50,
            status: 'active'
          }, cur.regionLevel));
        /* 2026-09-26 用户第 3 项：**LLM 增强档案替换起始区域时也要落到默认抵达子区域**——
           原来直接把 `enh.regions[0].id`（大区域）写成当前区域 ⇒ 开局站在大区域上、不进子区域
           （真机：在城堡区，没到默认子区域打哈欠传送门；正常前往那条路是好的）。 */
        const enhStart = (function () {
          const r0 = enh.regions && enh.regions[0];
          if (!r0) return null;
          return (OD.arrivalRegionOf && OD.arrivalRegionOf(r0, enh.regions || [])) || r0;
        })();
        cur.regionId = (enhStart && enhStart.id) || cur.regionId;   // 2026-08-27 多区域场景同步
        cur.regionScene = (enhStart && enhStart.scene) || cur.regionScene;
        cur.npcs.forEach(n => OD.enrichNpc(n, { level: (cur && cur.regionLevel) || 1, chapter: OD.sessionChapter(cur) }));   // 2026-08-31 起：法术/子职业/专长/背包；2026-09-28 `gr167` 再加身份/等级/六属性（会话副本——档案库不动）
        // 2026-08-30 区域机制：LLM 档案就绪后重算初始可达区域
        cur.unlockedRegions = (enh.regions || []).filter(r => !r.unlockType).map(r => r.id).length
          ? (enh.regions || []).filter(r => !r.unlockType).map(r => r.id)
          : (enh.regions && enh.regions[0] ? [enh.regions[0].id] : cur.unlockedRegions || []);
        cur.conversation.push({ role: 'sys', kind: 'item', text: '🗺 LLM 冒险档案已就绪：' + enh.npcs.length + ' 个 NPC / ' +
          enh.encounters.length + ' 场预设遭遇 / ' + enh.questItems.length + ' 件任务物品（已刷新 NPC 与遭遇）' });
        cur.conversation.push({ role: 'sys', kind: 'item', text: '🧠 LLM 请求/回复全文已记录——按 ~ 打开控制台查看（Step A/B 请求内容与 DM 返回原文）' });
        if (!enhFails.length) OD.ui.toast('🗺 LLM 冒险档案已生成：' + enh.npcs.length + ' NPC / ' + enh.encounters.length + ' 遭遇（区域等级 Lv' + cur.regionLevel + '）', 'ok');
        try { OD.panelGame.renderChat(); OD.panelGame.renderSide(); } catch (e) {}
        OD.session.autoSave();   // 2026-09-28：建团（LLM 增强完成）→ 只落自动存档，不再占槽位
      }).catch(e => {
        // 2026-08-30 兜底：增强路径任何异常都必须释放生成锁（否则 genOverlay 永远转圈）
        if (OD.panelGame && OD.panelGame.mpSetGenerating) OD.panelGame.mpSetGenerating(false);
        console.error('LLM 档案增强失败（回退模板档案继续）', e);
      });
    }
    /* 2026-09-26 用户第 4a 项：起始区域若本身是**带子区域的大区域**，也直接落到默认抵达子区域。 */
    const startRegion = (function () {
      const r0 = (campaign.regions || [])[0];
      if (!r0) return null;
      return OD.arrivalRegionOf(r0, campaign.regions || []) || r0;
    })();
    cur = {
      /* 2026-09-28 用户：「每次建新团自动往后推一个槽位，所以渐渐才都满了。我建议不要初始化的时候存了」
         ⇒ `slot: 0` = **还没指定槽位**（只落自动存档 `od.save.auto`）。要留回退点，玩家在暂停菜单
         「保存（选槽位）」里显式选一个槽并命名 —— 建团本身不再占用任何槽。 */
      slot: 0,
      startedAt: new Date().toISOString(),   // 建档时刻（存档清单里的「时长」= savedAt − startedAt）
      mode: assembly.mode,
      script: assembly.script,
      worldbook: assembly.worldbook,
      scope: assembly.scope || null,   // 2026-08-26 冒险规模档位（长篇/史诗内容量预算，注入 DM 会话）
      regionLevel: OD.regionLevel(script),   // 2026-08-26 全局冒险等级（level + difficulty 钳制 1-9）
      campaignId,
      art: (campaign && Array.isArray(campaign.art)) ? campaign.art.slice() : [],   // AI 画廊清单（图片在 data/art）
      // 2026-08-27 多区域：当前区域 id + 战斗场景布局（scene-change 切换；开战用——替代剧本固定场景）
      regionId: (startRegion && startRegion.id) || 'r1',
      regionScene: (startRegion && startRegion.scene) ||
        (script && script.scene) || { gridWidth: 14, gridHeight: 9, obstacles: [], spawns: [] },
      // 2026-08-30 区域机制：初始可达区域（unlockType 空）+ 已击败遭遇记录（battle 解锁条件）
      unlockedRegions: (campaign.regions || []).filter(r => !r.unlockType).map(r => r.id).length
        ? (campaign.regions || []).filter(r => !r.unlockType).map(r => r.id)
        : (campaign.regions && campaign.regions[0] ? [campaign.regions[0].id] : []),
      clearedEncounters: [],
      // 2026-09-24：自定义开场 = 偏好里的临时值 → 书里的默认（`adventure.brief`）→ 空
      adventureNote: (assembly.adventureNote || pref.adventureNote || (book ? OD.adventureOf(book).brief : '') || ''),
      party: freshParty(chars),
      savedAt: new Date().toISOString(),
      conversation: [],
      npcChat: {},   // 2026-08-27 C2：NPC 子会话记忆（{ npcId: [{role, text}] }——存档持久化）
      dmHistory: [],   // 2026-09-02 C：LLM DM 累积上下文（[{role:user/assistant}] 交替——存档持久化，窗口 20 轮）
      unlockedEntries: [],
      /* 2026-09-25 用户点名的机制修复（「时间短的原因…线索暴露太快，或线索暴露太容易」）：
         章节 / 季节是**会话状态**，不是提示词——`OD.entryGate` 用它决定"这条线索/这场遭遇现在存不存在"。
         · `chapter` 默认 1（章节化的书按章推进；没章节表的书 = 全书通用，门控自动失效）；
         · `season` 默认 ''（第 4 章「龙之季节」是四季链合订：选定制服/反派对应的季节后，
           其他三条链的遭遇**根本不进上下文、也不能触发**）。 */
      chapter: 1,
      season: '',
      // 2026-09-11 世界事件日志（世界的历史层——DM 上下文注入 / 世界历程面板 / 检索的底料）
      turn: 0,          // 回合计数（一次 DM 合并 = 一回合；持久化——stage.seq 不落档，读档会从 1 重数，不能用作时间轴）
      /* `gr175`：「天」计数器——**长休 +1**（死者交谈「同一天不能重复」、`raise-dead` 的 10 天时限都用它）。 */
      day: 1,
      dmMerges: 0,      // 2026-09-28：**DM 合并请求次数**（只在本回合失败时也 ++）——自动存档每 10 次覆盖一次
      logSeq: 0,        // 日志 id 计数器（持久化 → 跨读档 id 唯一）
      worldLog: { hot: [], warm: [], cold: null },   // 热=全量条目 / 温=机械聚合章节 / 冷=仅索引（明细永久丢弃）
      // 2026-09-11 龙套。**不变量：这两个字段只在房主侧读写**——写入在 spawnBitpart / 恢复在 changeRegion /
      // 读在 nextId & npcRegion，全部位于房主路径（客机不跑 changeRegion；applyDmResponse 仅房主；logEvent 对客机直接 return）。
      // 因此**不进 snapshot payload**：名册是每个龙套 NPC 的完整对象，同步过去等于把 npcs 复制一遍（白占带宽）。
      // 客机侧 npcRegion() 靠 NPC 对象自带 n.region 兜底（spawnBitpart 构造时已写入，随 npcs 一起同步）。
      // ⇒ 若将来新增客机侧读取点，必须先把它加进快照白名单，否则就是又一个"漏一处静默"。
      spawned: {},      // { regionId: [npcId] } DM 引入的龙套按区域记录（区域往返可复现）
      spawnedNpcs: {},  // 存续名册 { npcId: npc 对象 }——离开区域后 s.npcs 整表重建会丢弃它，没有名册就再也回不来
      // 2026-09-14 世界内容运行时创作通道（DM 即兴新建的区域/遭遇/任务/任务物品/词条/有名NPC）。
      // **落 session 不落档案**（与龙套同一决定）：档案是可复用的建团产物，不该被某一局的即兴内容污染；
      // 读档自包含（session 整包落盘），同剧本另开新团 = 干净世界。
      // **必改点（漏一处静默）**：① 本字面量 ② load() 惰性迁移 ③ broadcastSnapshot 白名单 ④ setMirror 白名单。
      // 读取一律走 data.js 的 allRegions/allEncounters/allQuests/allQuestItems/allEntries/allNpcs 合并读取器。
      // 配额**不另设计数器**：直接看各数组长度（落档 → 读档不会重置成无限）；幂等靠 nwKey（kind+名字）去重。
      newWorld: OD.nwBlank(),
      cheatMode: 0,   // 作弊指令门控（2026-08-23）：0 关闭（默认，防误触）/ 1 开启——cheat 1 后指令才生效
      // 初始背包（队伍共享）：探险装 + 2 药水 + 4 营地补给包（单件 40 = 一次长休口粮）+ 绳/烛/铺盖/麻袋
      // + 投掷物（标枪×2/手斧——装备无投掷词条时也能投掷）+ 金币（物品化：{id:'gold', n}）
      inventory: ['explorers-pack', 'healing-potion', 'healing-potion',
        'camp-supplies', 'camp-supplies', 'camp-supplies', 'camp-supplies',
        'hempen-rope', 'candle', 'bedroll', 'sack',
        'javelin', 'javelin', 'handaxe',
        { id: 'gold', n: 100 }],
      shortRestLeft: 2,   // 短休每日次数（长休间 2 次，BG3 式；长休重置）
      xp: 0,   // 2026-08-29 经验值：队伍共享池（累计 XP，XP_TABLE 达值全员可升级）
      // 区域 NPC（副本：态度/状态/货物独立于数据源——战斗死亡剔除、态度变化不污染内置）
      // 2026-08-26 冒险档案：来源切换为 campaign.npcs（内置 NPCS 降级为兜底）——
      // 档案 NPC 带 depth/story/links 深度字段（聊天注入上下文用）
      npcs: (campaign ? campaign.npcs : OD.NPCS || [])
        .filter(n => !OD.isMonsterNpc(n))   // 2026-08-29 过滤怪物名 NPC（旧档案/LLM 混入）；2026-09-26 见 OD.isMonsterNpc 注释
        .map(n => ({
          /* 2026-08-26 全局冒险等级：商人货架按区域等级分档（珍稀度解锁 + 卷轴环级 ≤ ⌈lv/2⌉）
             2026-08-30：merchant 统一对象形式 {type}（LLM 生成/词条提取）——兼容旧版布尔+type 字段
             2026-09-28 `gr166`：**书里实体表/老档的「潜在商人」也开店**（merchant 空但 role 命中货架词表）
             ——唯一真源 `OD.asMerchant`，别在这儿再抄一遍角色词表 */
          ...OD.asMerchant(n, OD.regionLevel(script)),
          attitude: n.attitude != null ? n.attitude : 50,   // 商人默认 60（数据可覆盖）
          status: 'active'                                 // active → fighting（战斗中）→ dead（剔除）
        })).map(n => OD.enrichNpc(n, { level: OD.regionLevel(script), chapter: 1 })),   // 2026-08-31：法术/子职业/专长/背包；2026-09-28 `gr167`：身份（种族/职业）+ 等级（章节档+模组 hp 反推）+ 六属性/HP/AC/攻击——模板/剧本/LLM 三源统一补全
      enemies: assembly.enemies || [],
      battleCount: 0,
      endReason: null
    };
    /* 2026-09-28 用户：「每次建新团自动往后推一个槽位，所以渐渐才都满了。我建议**不要初始化的时候存了**」
       ⇒ 建团**不再写任何槽位**（只落自动存档，见本函数末尾的 `autoSave()`）。
       这里仍然挑一个「**默认保存位置**」给暂停菜单「保存（选槽位）」当预选（第一个空槽；全满 = 最旧的一槽），
       —— 它只是 **`cur.slot` 这个整数**，**不写盘**，所以槽位不会因为开团而一个个被填满。 */
    const saves0 = OD.store.getSaves();
    const emptyIdx0 = saves0.findIndex(s => !s);
    if (emptyIdx0 >= 0) {
      cur.slot = emptyIdx0 + 1;
    } else {
      let oldest0 = 1;
      saves0.forEach((sv, i) => { if (sv && String(sv.savedAt || '') < String(saves0[oldest0 - 1].savedAt || '')) oldest0 = i + 1; });
      cur.slot = oldest0;   // 槽满：手动保存的默认目标 = 最旧的一槽（保存弹层里会显示"默认已选中"）
    }
    /* 2026-09-25：登记"当前在用的档案"（GC 白名单）+ 回收没被任何存档引用的旧档案。
       真机 localStorage 写满的根因之一：每建一次团就永久留一份 ~76KB 的档案，从不清理。 */
    OD.store.setActiveCampaign(campaignId);
    try {
      const g = OD.store.gcCampaigns(campaignId);
      if (g && g.removed.length) console.warn('建团时回收旧档案 ' + g.removed.length + ' 份（释放 ' + Math.round(g.freed / 1024) + 'KB）');
    } catch (e) {}
    if (assembly.mode === 'llm') {
      // 冒险档案就绪提示（2026-08-26：NPC/预设遭遇/任务物品——生成一次我们存，需要时我们调）
      cur.conversation.push({ role: 'sys', kind: 'item', text: '🗺 冒险档案已就绪：' + campaign.npcs.length + ' 个 NPC / ' +
        (campaign.encounters || []).length + ' 场预设遭遇 / ' + campaign.questItems.length + ' 件任务物品（区域等级 Lv' + cur.regionLevel + '）' });
      /* 2026-10-02 用户第 8 项（顺序）：**开场白要排在「🛒 货架上新」这些之后**——
         用户原话：「弹🛒 XXX 的货架上新到了 6 件货…这些之后再出开场白」。
         所以先把准备类系统消息（档案就绪 / 各商人货架）铺完，最后才是开场白/DM 开场。 */
      cur.npcs.filter(n => n.merchant).forEach(n => {
        cur.conversation.push({ role: 'sys', kind: 'item', text: '🛒 ' + n.name + ' 的货架上新到了 ' + n.stock.length + ' 件货（右栏「交互」可交易）' });
      });
      // 开场：openingLine 作首条内容消息；无则 LLM 自行开场
      if (script && script.llm.openingLine) {
        cur.conversation.push({ role: 'dm', text: script.llm.openingLine });
      } else {
        cur.conversation.push({ role: 'dm', text: dmOpenLine(script, cur) });
      }
      if (OD.panelGame.beginStage) OD.panelGame.beginStage();   // 2026-08-26 阶段引擎：首阶段（互动中，panelGame 暴露——session 与 panelGame 分属两个 IIFE）
      /* ⚠ 2026-09-28 真机 + 全量回归一起抓到的"槽位越开越满"**真凶**：这里原来是裸 `save()`，
         而 `save()` 会写 `cur.slot`（默认 = 第一个空槽）⇒ **每建一次团就占掉一个槽位**
         （用户原话：「每次建新团自动往后推一个槽位，所以渐渐才都满了」）。
         现在建团**只落自动存档**（见本函数末尾那次 `autoSave()`），槽位留给玩家显式命名保存。 */
      OD.panelGame.show();
    } else {
      // OpenDice：直接进战斗（同样不再占槽位——自动存档在本函数末尾统一落一次）
      try { if (OD.prefetchMonsters) OD.prefetchMonsters((assembly.enemies || []).map(e => e && e.type)); } catch (e) {}
      OD.battle.start({
        party: cur.party, enemies: cur.enemies, scene: script ? script.scene : null,
        mode: 'opendice'
      });
    }
    /* 2026-09-26 用户第 11 项：异步把**当前这一章**的源文本拉进来（落 `cur.chapterText`）。 */
    try { loadChapterText(cur); } catch (e) {}
    /* 2026-09-28 用户：「玩家建团 → 成功后进自动存档 → 如果退出，下一次直接进自动存档就有」。
       ⚠ 必须放在**所有字段都填完**之后（含起始区域修正）——自动存档就是「下次能直接续上」的那一份。 */
    try { autoSave(); } catch (e) { console.warn('建团自动存档失败', e); }
  }

  function dmOpenLine(script, c) {
    const wb = OD.findWorldbook(c.worldbook);
    return '（DM 开场）你们踏上' + (script ? script.name : '未知的冒险') + '。' +
      (wb ? wb.entries.find(e => e.priority === 'constant') ? '这片大陆的传说在风中低语。' : '' : '') +
      '请说出行进的方向或查看四周。';
  }

  /* ---- 金币（物品化：inventory 中 { id: 'gold', n } 数量条目，BG3 式非独立变量） ---- */
  function goldCount(s) {
    const g = (s.inventory || []).find(x => x && x.id === 'gold');
    return g ? g.n : 0;
  }
  function addGold(s, n) {
    const g = (s.inventory || []).find(x => x && x.id === 'gold');
    if (g) g.n += n;
    else s.inventory.push({ id: 'gold', n });
  }
  function spendGold(s, n) {
    const g = (s.inventory || []).find(x => x && x.id === 'gold');
    if (!g || g.n < n) return false;
    g.n -= n;
    if (g.n <= 0) s.inventory = s.inventory.filter(x => !(x && x.id === 'gold'));
    return true;
  }
  /** 2026-08-29 经验值：队伍共享池累计（战斗胜利发放；XP_TABLE 达值全员可升级） */
  function addXp(s, n) { s.xp = (s.xp || 0) + n; }

  function load(save) {
    cur = save;
    if (!cur.startedAt) cur.startedAt = cur.savedAt || new Date().toISOString();   // 老存档：补一个「本次续玩起点」
    // 2026-08-31：存档内嵌档案 → 落库恢复（档案库缺失/被清时读档仍完整——不触发重新生成）
    if (cur.campaign && cur.campaign.id) {
      OD.store.saveCampaign(cur.campaign);
      delete cur.campaign;   // 会话内不再携带（游戏全程走档案库 findCampaign）
    }
    if (!Array.isArray(cur.art)) {
      try { const c0 = cur.campaignId && OD.store.findCampaign(cur.campaignId); cur.art = (c0 && Array.isArray(c0.art)) ? c0.art.slice() : []; }
      catch (e) { cur.art = []; }
    }
    /* 2026-09-25 用户真机：「子区域没有环绕父区域、排布乱」——**老档案里根本没有 `parent`**。
       `region.parent`（大区域/子区域）是 `gr99` 才进档案的；在那之前建的档案，其 `regions[]`
       只有 id/name/level/from ⇒ 区域图里"父子关系为空" ⇒ 所有点都当大区域平铺（没有成环、线也乱）。
       这里**按书里的实体表回填**（只填空缺字段，绝不覆盖已有值），回填后重新落库 ⇒
       读一次老档就恢复"子区域绕父区域 + 连线长度随消耗"。 */
    if (cur.campaignId) {
      try {
        const camp0 = OD.store.findCampaign(cur.campaignId);
        const book0 = (OD.store.findBook && (OD.store.findBook(cur.worldbook) || OD.store.findBook(cur.script))) || null;
        const src = (book0 && book0.regions) || [];
        if (camp0 && src.length) {
          const byId = {};
          src.forEach(r => { if (r && r.id) byId[r.id] = r; });
          let fixed = 0, fixedArr = 0;
          (camp0.regions || []).forEach(r => {
            const ssrc = byId[r.id];
            if (!ssrc) return;
            if (!r.parent && ssrc.parent) { r.parent = ssrc.parent; fixed++; }
            if (r.distance == null && ssrc.distance != null) r.distance = ssrc.distance;
            /* 2026-10-19：`arrival`/`defaultChild` 也要回填——老档案没有它时，大区域的"默认抵达子区域"
               只能退化成"第一个子区域"，可能和书里作者标的那处不一致 */
            if (!r.arrival && ssrc.arrival) { r.arrival = true; fixedArr++; }
            if (r.defaultChild == null && ssrc.defaultChild) r.defaultChild = ssrc.defaultChild;
          });
          if (fixed || fixedArr) {
            const wr = OD.store.saveCampaign(camp0);
            console.warn('老档案补齐区域层级：' + fixed + ' 个子区域回填了 parent、' + fixedArr + ' 个回填了默认抵达' +
              (wr && wr.ok ? '（已落库）' : '（落库失败：' + (wr && wr.reason) + '）'));
          }
          /* 2026-10-19 用户：「大区域下面居然有分配 NPC……大区域本身不单独停留，默认落入一个子区域」
             ⇒ 把老档案里挂在大区域的 NPC 归位到默认抵达子区域（写回档案；幂等）。
             读取侧 `npcsInRegion` 也做了同一口径的兜底，所以即便这里落库失败，游戏里也遇得到人。 */
          try {
            const moved = OD.rehomeNpcsToSubRegions(camp0.regions, camp0.npcs || []);
            if (moved) {
              OD.store.saveCampaign(camp0);
              console.warn('老档案大区域 NPC 归位：' + moved + ' 人 → 默认抵达子区域（已落库）');
            }
          } catch (e) { console.warn('大区域 NPC 归位失败（不影响游戏）', e); }
        }
      } catch (e) { console.warn('区域层级回填失败（不影响游戏）', e); }
    }
    // 旧存档迁移：独立 gold 字段 → 物品化金币条目
    if (cur.gold != null && !cur.inventory.some(x => x && x.id === 'gold')) {
      addGold(cur, cur.gold);
      delete cur.gold;
    }
    // 旧存档迁移：干粮 rations → 营地补给（2026-08-22 合并）；队伍补休息字段（生命骰/法术位/契约位）；短休次数
    if (cur.inventory) cur.inventory = cur.inventory.map(x => x === 'rations' ? 'camp-supplies' : x);
    if (cur.party) cur.party.forEach(applyRestDefaults);
    // 旧存档迁移（2026-08-24）：预设角色字段丢失补全——修复前建的存档 party 无 spells/level/unlimitedSpells
    // （灰烬契约者进战斗不会魔能爆——旧档永不恢复，必须按 id 从 OD.PRESETS 补回）。玩家自定义角色不受影响
    if (cur.party) cur.party.forEach(p => {
      if (!p || p.spells) return;
      const pr = (OD.PRESETS || []).find(x => x.id === p.id);
      if (!pr || !pr.spells) return;
      p.spells = JSON.parse(JSON.stringify(pr.spells));
      if (p.level == null) p.level = pr.level || 1;
      if (pr.unlimitedSpells) p.unlimitedSpells = true;
      if (!p.cantrip) p.cantrip = pr.cantrip;
      if (!p.breath) p.breath = pr.breath;
    });
    if (cur.shortRestLeft == null) cur.shortRestLeft = 2;
    // 2026-09-07 旧档迁移：契约位 L10-20 解冻（官方 L11 起 3 槽/L17 起 4 槽——旧 pact 表只到 L9 冻结 {5:2}）
    if (cur.party) cur.party.forEach(p => {
      if (!p || !p.pact || !p.spellSlotMax) return;
      const plv = OD.pactLevelOf(p.classes);
      if (plv >= 10 && p.spellSlotMax[5] === 2) {
        p.spellSlotMax = OD.mixedSlots(p.classes);
        p.spellSlots = JSON.parse(JSON.stringify(p.spellSlotMax));
      }
    });
    // 2026-08-29 旧档迁移：无经验字段 → 按队伍最高等级回填累计 XP（12 级旧档 = 100000 XP，升 13 需再 20000）
    if (cur.xp == null) cur.xp = OD.XP_TABLE[Math.max(1, ...(cur.party || []).map(p => p.level || 1))];
    // 2026-09-11 旧档迁移：世界事件日志四字段（老档没有 → 空日志；世界历程面板走空态兜底，不重建历史——
    // 重建必然瞎编。attitude/status 是权威值不依赖日志，所以裁掉/没有日志都不影响游戏正确性）
    if (cur.turn == null) cur.turn = 0;
    if (cur.dmMerges == null) cur.dmMerges = 0;   // 2026-09-28：老存档没有这个计数（自动存档触发口径）
    if (cur.logSeq == null) cur.logSeq = 0;
    if (cur.worldLog == null || Array.isArray(cur.worldLog)) cur.worldLog = { hot: [], warm: [], cold: null };
    /* 2026-09-25 旧档迁移：章节/季节（老档没有 → 第 1 章 / 未选季）。
       ⚠ 必须补：`OD.entryGate(ent, undefined, undefined)` 会把**所有带 chapters 的线索**判为不可用
       （不只是后面的章节）——那等于旧档一读就"全书线索全锁死"。 */
    if (cur.chapter == null) cur.chapter = 1;
    if (cur.season == null) cur.season = '';
    if (cur.spawned == null) cur.spawned = {};
    if (cur.spawnedNpcs == null) cur.spawnedNpcs = {};
    // 2026-09-14 旧档迁移：运行时创作通道（老档没有 → 六个空数组）。
    // **必须补**：不补的话旧档第一次 applyDmResponse 就 `s.newWorld.entries.push` 抛 TypeError，
    // 而这个错会被 resolveStage 的 catch 吞掉——表现为"DM 回复永远消失"，极难查（同类坑见 2407 注释）。
    if (cur.newWorld == null || typeof cur.newWorld !== 'object') cur.newWorld = OD.nwBlank();
    Object.keys(OD.nwBlank()).forEach(k => { if (!Array.isArray(cur.newWorld[k])) cur.newWorld[k] = []; });
    // 2026-08-31 旧档迁移：NPC 战斗数据（法术/子职业/专长/背包）补全——旧档读档即可用新 NPC 数据，无需重开档
    // （ensureNpcCombat 幂等：_looted 持久标记随存档往返，只补一次）
    if (cur.npcs) cur.npcs.forEach(n => OD.enrichNpc(n, { level: (cur && cur.regionLevel) || 1, chapter: OD.sessionChapter(cur) }));   // 2026-09-28 `gr167`：旧档读档也补身份/等级/属
    /* 2026-10-06 真机（用户第 4 条「交互界面的 0 血 NPC，直接点攻击」）：**老档补齐濒死标记**——
       被打晕/濒死的 NPC 在旧档里可能只有 `hp: 0`，没有 `status:'down'` / `npcDown`（这两个标记是 gr173 之后才写的）
       ⇒ 读档时按 hp 补齐（只补空缺、绝不覆盖；dead 不动），顺带按 gr177 口径把濒死血量写成 1。
       与「老档案按书里实体表回填 region.parent」同一个套路：读一次老档就恢复正常。 */
    if (cur.npcs) {
      let fixedDown = 0;
      cur.npcs.forEach(x => {
        if (!x || x.status === 'dead' || x.status === 'down' || x.npcDown) return;
        const raw = (x.hp != null ? parseInt(x.hp, 10) : (x.combat && x.combat.hp != null ? parseInt(x.combat.hp, 10) : NaN));
        if (isNaN(raw) || raw > 0) return;
        x.status = 'down';
        x.npcDown = true;
        if (x.hp == null || parseInt(x.hp, 10) <= 0) x.hp = 1;   // gr177 口径：濒死 = HP 1（重进战斗读得回）
        fixedDown++;
      });
      if (fixedDown) console.warn('老档补齐：' + fixedDown + ' 个 0 血 NPC 标成「已倒地（濒死）」（旧档没写 status/npcDown）');
    }
    // 2026-09-01 旧档迁移：AI 队友/掉线接管角色补 AI 标记——① owner 'ai' 无 ai 字段补全；② 老档 AI 队友
    // owner='host' + ai=true → 归 'ai' 语义（否则读档分配/快照校准"清 AI 残留"把真 AI 队友误清 → 进战斗不自动）
    if (cur.party) cur.party.forEach(p => {
      if (!p) return;
      if (p.owner === 'host' && p.ai) p.owner = 'ai';
      if (p.owner === 'ai' && !p.ai) p.ai = true;
    });
    // 2026-09-01 熟练项迁移：旧技能名 → 官方 18 名（杂技/手技/潜行/说服/洞察/生存 → 体操/巧手/隐匿/游说/洞悉/求生；
    // '感知' 是旧错误数据（属性名混入技能）→ 删除）；背景名 → 官方 13 名（学者→智者/僧侣→侍僧/骗子→罪犯）；
    // 补全背景 2 技能 + 种族自动技能（精灵察觉/半兽人威吓）——幂等（去重）
    if (cur.party) cur.party.forEach(p => {
      if (!p || !Array.isArray(p.skills)) return;
      const SKILL_RENAME = { '杂技': '体操', '手技': '巧手', '潜行': '隐匿', '说服': '游说', '洞察': '洞悉', '生存': '求生', '感知': null };
      const renamed = [];
      p.skills.forEach(sk => { if (sk in SKILL_RENAME) { if (SKILL_RENAME[sk]) renamed.push(SKILL_RENAME[sk]); } else renamed.push(sk); });
      p.skills = [...new Set(renamed)];
      const BG_RENAME = { '学者': '智者', '僧侣': '侍僧', '骗子': '罪犯' };
      if (p.bg && p.bg in BG_RENAME) p.bg = BG_RENAME[p.bg];
      const bg = (OD.BACKGROUNDS || []).find(b => b.name === p.bg);
      if (bg) bg.skills.forEach(sk => { if (!p.skills.includes(sk)) p.skills.push(sk); });
      const race = (OD.RACES || []).find(r => r.name === p.race);
      if (race && Array.isArray(race.raceSkills)) race.raceSkills.forEach(sk => { if (!p.skills.includes(sk)) p.skills.push(sk); });
    });
    // 2026-09-01 学徒莉娜（测试法师）读档补全全部战斗法术（幂等——新法术入库后旧档也拿到；unlimitedSpells 可测一切）
    const linaP = (cur.party || []).find(p => p.id === 'apprentice-lina');
    if (linaP && linaP.spells) {
      const linaDef = (OD.PRESETS || []).find(p => p.id === 'apprentice-lina');
      if (linaDef && linaDef.spells) {
        ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6', 'level7', 'level8', 'level9'].forEach(k => {   // 2026-09-10 补 level7（系结本源）——原列表 6 直接跳 8，旧档莉娜读档后技能条无 7 环
          const all = linaDef.spells[k] || [];
          linaP.spells[k] = [...new Set([...(linaP.spells[k] || []), ...all])];
        });
      }
    }
    // 2026-09-01 读档后立即掉线 AI 接管（room 事件只在玩家列表变化时触发——读档恢复不触发 →
    // 掉线玩家角色保持玩家名 → 进战斗非 AI 不自动）
    /* 2026-10-05 用户第 1 条：读档时先问「名字对不上的角色是不是你的」——
       **必须在掉线接管之前**（接管一跑，这些角色已经变成 AI，连问都不用问了）。 */
    /* ⚠ 2026-10-05 真机（控制台）：`ReferenceError: offerMismatchedOwners is not defined` ——
       本函数在 **OD.session** 那个 IIFE 里，而 offerMismatchedOwners 定义在 **OD.panelGame** 里
       （隔壁的 mpTakeOverDropped 也是走 OD.panelGame.xxx，照抄那个写法）。 */
    try { if (OD.panelGame && OD.panelGame.offerMismatchedOwners) OD.panelGame.offerMismatchedOwners(cur); }
    catch (e) { console.warn('读档确认面板失败：', e); }
    if (OD.net && OD.net.connected && OD.net.roomId && OD.net.me &&
      OD.panelGame && OD.panelGame.mpIsHost && OD.panelGame.mpIsHost()) {
      OD.panelGame.mpTakeOverDropped();
    }
    try { loadChapterText(cur); } catch (e) {}   // 2026-09-26 第 11 项：读档后重拉本章源文本（不落档）
    if (save.mode === 'llm') OD.panelGame.show();
    else OD.battle.restore(save);
    /* 2026-09-25：登记"当前在用的档案"（GC 白名单），并顺手回收没被任何存档引用的旧档案。
       读档时 `cur.campaign` 已被上面写回档案库，所以此刻回收是安全的（白名单含它）。 */
    try {
      OD.store.setActiveCampaign(cur.campaignId);
      const g = OD.store.gcCampaigns(cur.campaignId);
      if (g && g.removed.length) console.warn('读档后回收旧档案 ' + g.removed.length + ' 份（释放 ' + Math.round(g.freed / 1024) + 'KB）');
    } catch (e) {}
    /* 2026-10-21 用户第 C6 条：**读档 = 换一局** ⇒ 阶段与"合并请求在途"标记必须重置。
       不重置会出两种反向故障：① 上一局在飞的请求把新档的移动一直挡住；
       ② 旧的 stage.campaignId 让移动闸门静默失效（真机「点结束本轮，然后去区域移动，还是能移动」）。
       代价 = 旧局残留的待办事件被丢弃（读档本来就是换一局，合理）。 */
    try { if (OD.panelGame && OD.panelGame.beginStage) OD.panelGame.beginStage(); } catch (e) {}
  }

  /** 落盘前的一份**深拷贝**：剥掉会话专有字段 + 内嵌冒险档案（存档自包含，读档能恢复落库）。 */
  function snapshotOf(s) {
    const out = JSON.parse(JSON.stringify(s));
    delete out.godMode;   // 2026-09-10：god 模式不落档（刷新/读档后失效——用户第 6 条）
    delete out.chapterText; delete out.chapterTextCh;   // 2026-09-26 第 11 项：本章源文本**不落档**（3 万字会把存档顶爆；读档后重拉）
    const camp = out.campaignId && OD.store.findCampaign(out.campaignId);
    if (camp) out.campaign = camp;   // 2026-08-31：存档自包含（档案库被清/换浏览器也完整，不重新 LLM 生成）
    /* 2026-10-05 用户 I-5：**战斗中存档** —— 把战斗现场一起存进档里（读档时原样接着打）。
       没有战斗/战斗已结束时 captureForSave 返回 null ⇒ 档里不带 battle（老档格式不变）。 */
    try {
      if (OD.battle && OD.battle.captureForSave) {
        const bs = OD.battle.captureForSave();
        if (bs) out.battle = bs; else delete out.battle;
      }
    } catch (e) { console.warn('战斗快照写入失败（该档将不恢复战斗）', e); }
    /* 2026-10-06 真机排查（用户 I-5）：落盘前这一份到底带不带战斗现场，打一行。 */
    if (OD.battle && OD.battle.traceSave) {
      OD.battle.traceSave('snapshotOf ⇒ out.battle=' + (out.battle ? ('有（' + (out.battle.units || []).length + ' 个单位）') : '无') +
        '｜campaignId=' + (out.campaignId || '—') + ' mode=' + (out.mode || '—'));
    }
    return out;
  }
  /** 存档失败必须让玩家看见（2026-09-25 真机 `QuotaExceededError`：原来只有一句 console.warn，
      「以为存上了其实没有」）——① 聊天区一条告警 ② toast ③ 控制台（含占用数字与处置建议）。
      `where` = 「槽 N」/「自动存档」。 */
  function warnSaveFail(where, r) {
    const kb = OD.store.storageReport ? (OD.store.storageReport().totalKB || 0) : 0;
    /* 2026-10-17 转型 M1/M2：后端可能是项目 data/（本机服务）、会话内存（没服务）或旧 localStorage。 */
    const be = OD.store.backendName ? OD.store.backendName() : 'local';
    const why = be === 'disk'
      ? '项目 data/ 写入失败（' + r.reason + '）'
      : be === 'memory'
        ? '本机服务未运行，改动只在本页内有效（不会保存）'
        : (r.reason === 'quota'
          ? '浏览器本地存储已满（约 5MB，当前已占 ' + kb + 'KB）'
          : '浏览器本地存储写入失败（' + r.reason + '）');
    const tip = be === 'disk'
      ? '检查 data/ 目录是否可写（或磁盘是否已满），再存一次。'
      : be === 'memory'
        ? '双击 OpenDice.vbs 启动本机服务后刷新页面，再存一次。'
        : (r.reason === 'quota'
          ? '可以先删掉不用的存档槽，或在主菜单「💾 存档管理」里腾出空间，再存一次。'
          : '换个浏览器/关掉无痕模式再试。');
    const msg = '⚠ 存档失败（' + where + '）：' + why + '——这次没有写进去。' + tip;
    try { cur.conversation.push({ role: 'sys', kind: 'warn', text: msg }); } catch (e) {}
    try { OD.ui.toast('⚠ 存档失败：' + why, 'warn'); } catch (e) {}
    try { OD.panelGame.renderChat(); } catch (e) {}
    console.error(msg, r);
  }
  /** 显式保存（暂停菜单「保存（选槽位）」）：写指定槽位 + 命名，并**顺带刷新自动存档**。
      ⚠ 2026-09-28 用户改口径：建团不再自动占槽位（`slot: 0` = 只走自动存档）；
      手动保存依旧是「回退点」——只有这里（或自动存档）会写盘。 */
  function save(slot, name) {
    if (!cur || mirror) return;   // 客机镜像模式：不落盘（数据在房主）
    /* 2026-10-21 用户（真机）：「合并请求中直接不允许存档，阻塞一下即可。战斗的存档不变」。
       判据走 battle.js 那个唯一出口（有无进行中的战斗），战斗中的存档**保持原样**——
       战斗中本来就不可能有"合并请求在途"（收敛权被战斗占着），这条只是把话说清楚。 */
    let inBattleNow = false;
    try {
      const bc = OD.battle && OD.battle.getCore && OD.battle.getCore();
      inBattleNow = !!(bc && bc.phase !== 'NotStarted' && bc.phase !== 'CombatEnded');
    } catch (e) { inBattleNow = false; }
    if (!inBattleNow && OD.panelGame && OD.panelGame.mergeInFlightNow && OD.panelGame.mergeInFlightNow()) {
      const msg = '⏳ 合并请求还没回来——等 DM 回复后再存档（战斗中的存档不受影响）';
      try { OD.ui.toast(msg, 'warn'); } catch (e) {}
      try { cur.conversation.push({ role: 'sys', kind: 'warn', text: msg }); } catch (e) {}
      try { OD.panelGame.renderChat(); } catch (e) {}
      return { ok: false, reason: 'merging' };
    }
    cur.savedAt = new Date().toISOString();
    if (slot) cur.slot = slot;
    if (typeof name === 'string') {
      const n = name.trim();
      if (n) cur.saveName = n; else delete cur.saveName;   // 空名 = 不命名（显示回退剧本名）
    }
    const s = snapshotOf(cur);
    const r = cur.slot ? OD.store.writeSave(cur.slot, s) : OD.store.writeAutoSave(s);
    /* 写盘之后再核对一遍**槽里那份**（用户 I-5：真机「存了但没恢复」时最需要这行）。 */
    if (OD.battle && OD.battle.traceSave) {
      const back = cur.slot ? (OD.store.getSaves()[(cur.slot || 1) - 1] || null) : OD.store.getAutoSave();
      OD.battle.traceSave('写盘 ⇒ ' + (cur.slot ? ('槽 ' + cur.slot) : '自动存档') + ' ok=' + (r && r.ok !== false) +
        '｜回读：battle=' + (back && back.battle ? ('有（' + (back.battle.units || []).length + ' 个单位）') : '**无**') +
        (r && r.ok === false ? '｜失败原因=' + r.reason : ''));
    }
    if (r && r.ok === false) warnSaveFail(cur.slot ? ('槽 ' + cur.slot) : '自动存档', r);
    else if (r && r.recycled) {
      console.warn('存档时顺带回收了 ' + r.recycled + ' 份无引用的旧档案（释放 ' + Math.round((r.freed || 0) / 1024) + 'KB）');
    }
    /* 手动保存也刷新自动存档 ⇒ 自动存档**永远等于「上一个退出前的档」**（用户要的语义）。 */
    if (cur.slot) {
      const r2 = OD.store.writeAutoSave(s);
      if (r2 && r2.ok === false) console.warn('自动存档刷新失败：' + r2.reason);
    }
    try { OD.store.touchCampaignSave(cur.campaignId, OD.store.saveMeta(cur)); } catch (e) {}
    if (OD.store.canPersist && !OD.store.canPersist()) { try { OD.ui.toast('⚠ 本机服务未运行：这次保存不会写到 data/', 'warn'); } catch (e) {} }
    if (OD.store.flush) OD.store.flush().then(function (fr) {
      if (fr && fr.ok === false) { try { OD.ui.toast('⚠ 落盘失败：' + (fr.error || '未知'), 'warn'); } catch (e) {} }
    });
    return r;
  }
  /** **自动存档**（2026-09-28 用户：「专门准备一个自动存档，上一个退出前的档」）：
      建团成功 / 每 10 回合（= 10 次 DM 合并请求）/ 退出页面时各覆盖一次；不占 10 个槽位。 */
  function autoSave() {
    if (!cur || mirror) return null;
    cur.savedAt = new Date().toISOString();
    const s = snapshotOf(cur);
    const r = OD.store.writeAutoSave(s);
    if (r && r.ok === false) console.warn('自动存档失败：' + r.reason);
    try { OD.store.touchCampaignSave(cur.campaignId, OD.store.saveMeta(cur)); } catch (e) {}
    if (OD.store.flushSoon) OD.store.flushSoon();
    return r;
  }
  /* 退出前落一次（用户：「如果退出，下一次直接进自动存档就有」）——刷新/关页/切后台都算。
     ⚠ 只做同步 localStorage 写，别在这里挂异步/网络。 */
  if (typeof window !== 'undefined' && window.addEventListener) {
    const onHide = () => { try { autoSave(); } catch (e) {} };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onHide);
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', () => {
        try { if (document.visibilityState === 'hidden') autoSave(); } catch (e) {}
      });
    }
  }
  function get() { return mirror || cur; }
  /** 2026-10-03 用户新报第 1 项（「房间名也加一下缓存，上次建房成功后的缓存」）第 3 段：
      **多人建房成功后的房间名 = 这一局的存档显示名**（「继续游戏」「存档管理」里看到的就是它，
      不再是通用剧本名）。只写名字，不动别的东西；失败静默（名字只是展示，不该拖垮开团）。 */
  function setSaveName(name) {
    if (!cur || mirror) return false;
    const n = String(name || '').trim();
    if (!n) return false;
    cur.saveName = n;
    return true;
  }
  /** 2026-08-29 客机：房主快照 → 镜像会话（渲染函数读 get() 即得最新世界状态） */
  function setMirror(m) { mirror = m || null; }
  function clearMirror() { mirror = null; }

  /* 世界知识：扫描文本命中触发词条 → 解锁（含 forceWith 闭包）
     ⚠ 2026-09-25：先过 `OD.entryGate`（章节 + 季节）——**不在本章的线索连"被扫到"的资格都没有**。
     这是"线索暴露太快/太易"的机制修复：原来全书 249 条一起参选，玩家随口说个词就能挖出第 3 章的线索。 */
  function scanWorldbook(text) {
    const wb = OD.findWorldbook(cur.worldbook);
    const script = OD.findScript(cur.script);
    const entries = [];
    if (wb) entries.push(...wb.entries);
    if (script && script.llm && script.llm.entries) entries.push(...script.llm.entries);
    const unlockedSet = cur.unlockedEntries || (cur.unlockedEntries = []);   // 2026-08-31 防崩：旧存档/异常数据缺字段时兜底
    const at = { chapter: OD.sessionChapter(cur), season: OD.sessionSeason(cur) };
    const hit = entries.filter(e =>
      e.priority !== 'constant' && e.keywords && e.keywords.length &&
      e.keywords.some(k => text.indexOf(k) !== -1) && !unlockedSet.includes(e.id) &&
      OD.entryGate(e, at.chapter, at.season));
    let unlocked = [];
    const queue = hit.map(e => e.id);
    while (queue.length) {
      const id = queue.shift();
      if (unlockedSet.includes(id)) continue;
      unlockedSet.push(id);
      unlocked.push(id);
      const e = entries.find(x => x.id === id);
      // 2026-08-31 修：forceWith 引用不存在的词条 id（编辑器校验只警告不阻止）→
      // entries.find 返回 undefined → 下方 e.name 读 undefined 崩（DM 合并响应异常：reading 'name'）
      // 2026-09-25：连带闭合也要过门控——否则"提一句第 1 章的词"就能把第 3 章的线索一并带出来
      if (e && e.forceWith) e.forceWith.forEach(fid => {
        const t = entries.find(x => x.id === fid);
        if (!unlockedSet.includes(fid) && t && OD.entryGate(t, at.chapter, at.season)) queue.push(fid);
      });
    }
    return unlocked.map(id => entries.find(e => e.id === id)).filter(Boolean);
  }

  /** 2026-09-25：章节 / 季节的**唯一写入口**（章节化冒险的"连续"开关）。
      口径：房主权威——写进会话即随存档 + 客机快照同步；客机在面板上改会被拦（见 chapterCtlHtml）。
      推进时给一条系统消息 + 一句"本章该讲什么"，让整桌人都知道章节真的翻了（而不是悄悄换了个数）。 */
  function setChapter(n, note) {
    const s = get();
    if (!s) return null;
    const to = Math.max(1, parseInt(n, 10) || 1);
    const from = OD.sessionChapter(s);
    s.chapter = to;
    if (from !== to) { s.unlockedEntries = s.unlockedEntries || []; }
    return { from, to, note: note || '' };
  }
  /** 季节（第 4 章四季链合订：一次只跑选定反派对应的那一条链）：'' = 未选定 */
  function setSeason(se) {
    const s = get();
    if (!s) return '';
    s.season = String(se || '');
    return s.season;
  }

  /* 2026-09-26 用户第 11 项：**当前这一章的源文本**（折中版全量注入）——
     只读本章（章节门控不破），截断到 `OD.CHAPTER_TEXT_MAX`；异步读、落 `s.chapterText`（**不落档**，
     免得 3 万字把存档顶爆；读档后由下一次 `loadChapterText` 重新拉）。
     `s.injectChapterText === false` = 玩家/控制台关掉（省 token）。 */
  const chapterTextCache = { bookId: '', ch: 0, text: '' };
  function loadChapterText(s) {
    if (!s) return;
    if (s.injectChapterText === false) return;
    const bookId = s.worldbook || s.script;
    const ch = OD.sessionChapter(s);
    if (!bookId) return;
    if (chapterTextCache.bookId === bookId && chapterTextCache.ch === ch) {
      s.chapterText = chapterTextCache.text; s.chapterTextCh = ch; return;
    }
    if (!OD.store || !OD.store.srcList || !OD.store.srcGet) return;
    OD.store.srcList(bookId).then(rows => {
      if (!rows || !rows.length) return null;
      const want = '第' + ch + '章';
      let pick = rows.find(r => String(r.title || '').indexOf(want) !== -1);
      if (!pick) pick = rows[ch - 1] || rows[0];
      if (!pick) return null;
      return OD.store.srcGet(bookId, pick.id);
    }).then(rec => {
      const text = String((rec && rec.text) || '').trim();
      if (!text) return;
      const cut = text.slice(0, OD.CHAPTER_TEXT_MAX || 30000);
      chapterTextCache.bookId = bookId; chapterTextCache.ch = ch; chapterTextCache.text = cut;
      const s2 = get();
      if (!s2) return;
      s2.chapterText = cut; s2.chapterTextCh = ch;
      try { if (OD.panelGame && OD.panelGame.renderSide) OD.panelGame.renderSide(); } catch (e) {}
    }).catch(() => {});
  }

  /** 2026-09-26 用户第 1 项：**中途加入的新角色**进队（客机带自己的角色进来，房主同意后调用）。
      与建团 `freshParty` **同一套角色构造**（等级/装备/法术/专长/休息字段全走白名单，不手搓一份）。 */
  function addCompanion(char, playerName) {
    if (!cur || !char || !char.name) return { ok: false, reason: '角色数据不合法' };
    if ((cur.party || []).some(p => p && p.name === char.name)) return { ok: false, reason: '同名角色已在队伍中' };
    /* 2026-10-21 用户（真机）：「点了带入新角色加入，客机选个新角色，冒险队伍会变成 5 个人」。
       房间只有 4 个槽位 ⇒ 这是**最后一道防线**（面板侧 mpSlotPlan 已经拦过，这里挡老客户端/绕过 UI 的请求）。
       召唤物（summoned）与怪物 NPC 不占槽位，不能算进 4 人。 */
    const seats = (cur.party || []).filter(p => p && !p.summoned && !p.monster && p.status !== 'dead_tmp');
    if (seats.length >= 4) return { ok: false, reason: '队伍已经有 4 个角色（房间只有 4 个槽位）——要换人请先让位或由房主移除一个' };
    const p = freshParty([char])[0];
    p.owner = playerName || 'host';
    p.prevOwner = '';
    p.ai = false;
    cur.party = cur.party || [];
    cur.party.push(p);
    return { ok: true, member: p };
  }

  return { begin, load, save, autoSave, get, setSaveName, scanWorldbook, goldCount, addGold, spendGold, addXp, setMirror, clearMirror,
    setChapter, setSeason, loadChapterText, addCompanion };
})();

/* ================= 游戏界面 ================= */
OD.panelGame = (function () {
  const $ = id => document.getElementById(id);
  const esc = OD.ui.esc;

  // 左栏：背包/装备/法术（正方形网格 + 角色装备槽）；右栏：队伍/交互（NPC 列表 + 聊天）——两侧独立可收起
  // 世界知识已迁移到 header 按钮（独立弹层面板）
  const LEFT_TABS = [
    { id: 'inventory', name: '背包' },
    { id: 'equip', name: '装备' },
    { id: 'spells', name: '法术' }
  ];
  const RIGHT_TABS = [
    { id: 'party', name: '队伍' },
    { id: 'interact', name: '交互' },
    /* 2026-09-30 `gr188`（用户 H1）：「现在打死人身上的东西还在原主背包里，缺『打完捡尸』闭环」
       ⇒ 与【队伍】【交互】【威胁】并列的第四个导航栏：这一片区域里**所有能薅的东西**
       （尸体容器 = 有主/落地变红 + 散落物 = 野生无人认领）。 */
    { id: 'ground', name: '地面' },
    { id: 'threats', name: '威胁' }   // 2026-08-30 用户：潜在威胁单独面板（预设遭遇情报——敌人构成/触发词）
  ];
  let curL = 'inventory';
  let openSpells = {};   // 2026-08-25 法术 tab 角色下拉展开状态（默认收起）
/* 2026-09-29 `gr170` 用户真机：「⚔️1 级 / 📜1 级 / 💥1 级… 没办法快速看法术名字」⇒
   ① 格子里直接显示名字；② 顶部加筛选框。筛选词放这里 ⇒ 重画后不丢。 */
const sqQuery = { spell: '', item: '' };
  let curR = 'party';
  let typing = false;   // DM 正在"思考"（模拟延迟）
  let npcSel = null;    // 交互：当前选中的 NPC

  /* npcHist：NPC 会话记忆读写（session.npcChat 持久化——2026-08-27 C2）。
     2026-08-28 修：C2 重构时误嵌入 openNpcChat 内部，renderSide/npcReply/sendNpcChat 调用必 ReferenceError（测试不覆盖 DOM 未抓到） */
  function npcHist(nid) {
    const s = OD.session.get();
    if (!s) return [];   // 客机无会话：历史在房主
    if (!s.npcChat) s.npcChat = {};
    if (!s.npcChat[nid]) s.npcChat[nid] = [];
    return s.npcChat[nid];
  }

  /* ---------------- 多人模式（2026-08-28：房主权威 + 广播，单人完全同流程） ----------------
     世界状态只在房主浏览器（session）；客机无会话，收广播渲染只读视图。
     客机操作 = 事件广播（net.sendToHost）→ 房主串行执行（方法即指令）→ 结果广播回房间。 */
  let mpSubscribed = false;   // net 订阅只注册一次
  let mpSubscribedNet = null; // 订阅所在的那个 net 对象（订阅是挂在它身上的）
  let mpStage = null;         // 客机：阶段条快照 { seq, status, labels }
  let mpSnapshot = null;      // 客机：世界快照（party/npcs/inventory/region）
  let mpBusy = {};            // 房主：玩家名 → busy 标签（"正在和 XXX 聊天"）
  let mpGuestChars = {};      // 房主：玩家名 → 提交的角色 JSON（开始游戏时组装队伍）
  let mpBattle = false;       // 客机：房主主持战斗中的横幅状态
  let tradeDrawHook = null;   // 2026-09-12：交易面板打开时的重绘函数（renderSide 调用 → 面板跟随世界状态实时刷新）
  let tradeDrawNpc = '';      // 面板对应的 NPC id（交易结束后据此判断"要不要重开刷新"）
  // 2026-09-12：玩家上一条**点选**的建议选项（{text, check}）。点按钮时记下，发送时随事件进合并——
  // 既是给 DM 的上下文（"他选了这条"），也是"允许 DM 要检定"的凭据（用户规则：DM 不得凭空要检定）。
  let pendingPick = null;
  // 2026-09-14：客机点选带 take 的选项 → 待送出的一批钱物（**不在本地扣**，随消息送房主权威扣/退，见 send 客机分支）
  let pendingTake = null;
  // 2026-10-20 用户第 11 条：客机点选带 gives 的选项 → 待送出的一批"应得之物"（同样由房主权威发放）
  let pendingGive = null;
  /* 2026-09-26 用户第 11 项：遭遇"即将开战"的 900ms 窗口——`end` 要能取消它，
     快速连点也要被挡住（原来只有 setTimeout 内部那道"已有战斗"检查，点几次就刷几条触发日志）。 */
  let pendingBattleTimer = null;
  let pendingBattleStart = false;
  // 2026-09-12：点选选项发出的消息 → 撤回时要还原什么（{checks, take}，take = 实际扣下的清单）。
  // 撤回 = **完整撤销**：扣了的钱物退回、无检定的选项条放回来改选（带检定的不复活——骰子已经掷过了）。
  // 记在这里而不是事件上：客机的待发事件在房主那儿，本地只有这张表能用（房主/客机一套逻辑）。
  const optPickByEvt = {};
  // 2026-09-12：最近一条 DM 消息给出的建议选项（**每条 DM 消息都更新，没给就是空数组**）。
  // 撤回点选消息时"把选项放回来"放的就是这一组——它天然属于当前这轮，不会复活更早那轮的旧选项。
  let curDmOptions = [];
  /* 2026-09-26 用户第 6 项：选项被选走后 `renderChat()` 会从 `s.conversation` 重放 DM 消息、把 `options`
     一起画回来（症状：无关紧要的选项选完又冒出来，可能选重；多人时队友也还能点同一条）。
     ⇒ **消费要落到会话记录上**：`consumeDmOptions()` 把最近一条带选项的 DM 记录的 options 摘下来，
     `renderChat` 重放时自然不画；撤回时 `restoreDmOptionsToConversation` 再放回去。 */
  function consumeDmOptions() {
    const s = OD.session.get();
    if (!s || !Array.isArray(s.conversation)) return null;
    for (let i = s.conversation.length - 1; i >= 0; i--) {
      const m = s.conversation[i];
      if (!m || m.role !== 'dm') continue;
      if (m.options && m.options.length) { const o = m.options; m.options = undefined; return o; }
      return null;   // 最近一条 DM 没给选项 ⇒ 没有可消费的
    }
    return null;
  }
  function restoreDmOptionsToConversation(opts) {
    const s = OD.session.get();
    if (!s || !Array.isArray(s.conversation) || !opts || !opts.length) return;
    for (let i = s.conversation.length - 1; i >= 0; i--) {
      const m = s.conversation[i];
      if (m && m.role === 'dm') { m.options = opts; return; }
    }
  }
  let rrTimer = null;   // 检定面板的 30 秒超时计时器（面板不可关闭 → 超时自动投掷）
  let mpGenerating = false;   // 冒险档案生成中（2026-08-28：生成完整前禁止玩家操作）
  let mpPushSave = null;      // 2026-08-31 房主存档分发（subscribeNet 赋值——保存按钮/客机请求共用）
/* 2026-10-17 转型 M3：存档/档案分块传输（大存档不再受"单帧 4MB"限制）。
   mpSaveHost = 房主当前发送端；mpSaveGuest = 客机当前接收端；mpSaveCache = 按 sha 缓存完整 JSON（同房重发不重传）。 */
let mpSaveHost = null, mpSaveGuest = null, mpSaveSeq = 0, mpSaveCache = null, mpSavePartial = null;

  function mpActive() { return !!(OD.net && OD.net.connected && OD.net.roomId && OD.net.me); }
  function mpIsHost() { return mpActive() && OD.net.isHost(); }
  function mpIsGuest() { return mpActive() && !OD.net.isHost(); }
  /** 2026-08-30 用户：房主自己的操作也标注名字（客机可见谁在交互）——单人/未联网返回空串 */
  function mpSelfName() {
    return mpActive() && OD.net && OD.net.me && OD.net.me.name ? OD.net.me.name : '';
  }
  /** 2026-08-30 用户：升级各点各的——只有角色本人可升级；AI 队友（owner 'ai'）与房主角色交房主 */
  function canLevelUp(p) {
    if (!mpActive() || !p) return true;   // 单人：都可
    if (p.ai || p.owner === 'ai' || p.owner === 'host') return mpIsHost();
    return p.owner === mpSelfName();
  }
  /** 2026-10-09 用户第 28 条：「队伍里谁都可以点任何人的角色卡，**只把升级按钮按两条阻断**」——
      判据收口成这一处：① 归属（不是我的角色 ⇒ 由本人/房主升）② 经验是否够（XP_TABLE 累计门槛）。
      按钮显示与 `openLevelUp` 的兜底共用它，避免"按钮亮着但点开被拒"的两本账。 */
  function levelUpBlockReason(p) {
    if (!p) return '找不到角色';
    if (p.isDead) return p.name + ' 已死亡——先复活再升级';
    if (!canLevelUp(p)) return p.name + ' 的角色由 ' + ((p.owner === 'ai' || p.ai) ? '房主（AI 队友）' : '其本人') + ' 升级';
    const lv = p.level || 1;
    if (lv >= 20) return '已满级（Lv20）';
    const need = OD.XP_TABLE[lv + 1];
    const xp = ((OD.session.get() || {}).xp) || 0;
    if (need != null && xp < need) return '经验不足：升至 Lv' + (lv + 1) + ' 需累计 ' + need + ' XP（当前 ' + xp + '）';
    return '';
  }

  /** net 应用消息订阅（房主/客机共用一套，按角色分发）——只注册一次 */
  function subscribeNet() {
    if (!OD.net) return;   // 测试环境无 net.js（battle-flow 冒烟 require game.js 不加载 net）
    /* 2026-10-03：订阅是**挂在具体的 net 对象上**的（onApp 存进那个对象的回调表）。
       真机全程只有一个 OD.net，所以原来"只注册一次"没问题；但**测试会换掉 OD.net**
       （用例里放一个假网）——那时旧订阅留在旧对象上，新网一条事件也收不到（"事件没人接"）。
       这里记住订阅挂在谁身上，换了对象就重订一次（真机行为零变化）。 */
    if (mpSubscribed && mpSubscribedNet === OD.net) return;
    mpSubscribed = true;
    mpSubscribedNet = OD.net;
    const meName = () => (OD.net.me && OD.net.me.name) || '';
    // —— 客机侧 ——
    OD.net.onApp('stage.pending', d => { if (!mpStage) mpStage = { seq: 1, status: 'interacting', labels: [] }; mpStage.labels = d.labels || []; renderStageBar(); });
    OD.net.onApp('stage.status', d => {
      mpStage = { seq: d.seq, status: d.status, labels: mpStage ? mpStage.labels : [] };
      // 2026-09-14：客机侧的同一规则——房主发出合并请求（merging）= 这轮翻篇 → 旧建议选项作废
      if (d.status === 'merging') clearDmOptions();
      renderStageBar();
    });
    OD.net.onApp('msg.dm', d => { pushMsg('dm', d.text, null, null, d.options); });   // 客机：建议选项一并显示
    // 2026-09-01 DM 检定请求；2026-09-02 定向（用户：偷窃面板不要全员弹——带 target 的只给目标玩家弹）
    OD.net.onApp('dice.req', d => { if (d.target && d.target !== meName()) return; openRollPanel(d); });
    OD.net.onApp('msg.npc', d => { pushMsg('npc', d.text); });
    OD.net.onApp('msg.player', d => { if (d.from !== meName()) pushMsg('player', d.text, d.from, d.evtId); });   // 2026-08-30：客机显示发送者名字 + 撤回 id
    OD.net.onApp('msg.recall', d => markRecalled(d && d.evtId));   // 2026-08-30：房主撤回广播 → 客机端标记消息已撤回
    OD.net.onApp('msg.sys', d => { appendSys(d.text, d.kind); });   // 2026-08-29：房主系统消息同步
    OD.net.onApp('snapshot', d => mpApplySnapshot(d));   // 2026-08-29：全量快照 → 镜像 + 复用渲染
  /* 2026-10-09 用户第 2/3 条：**移动审批**回执——房主同意/拒绝都要让发起的客机看见结果
     （同意时房主已经改完状态并广播快照，这里只补一条提示；拒绝时把原因原样告诉他）。 */
  OD.net.onApp('move-approved', d => { if (d && d.regionName) OD.ui.toast('✅ 房主已同意：全队前往 ' + d.regionName, 'ok'); });
  OD.net.onApp('move-deny', d => OD.ui.toast('⛔ 房主没有同意前往' + (d && d.why ? '：' + d.why : ''), 'warn'));
    OD.net.onApp('battle.start', d => { mpBattle = true; renderBattleBanner(true, d.label); });
    // 2026-08-29 多人战斗各控各的：状态快照 → 客机远端战场（首次进场切战斗面板）
    // 2026-08-29 修：battle.start 已设 mpBattle——enter 判断改为「当前不在战斗面板」即切（否则客机永远停在冒险界面横幅）
    OD.net.onApp('battle.state', d => {
      if (OD.battle && OD.battle.setRemote) OD.battle.setRemote(d, OD.router.current !== 'battle');
      mpBattle = true;
    });
    // 2026-08-30 客机特效：房主结算结果 → 本地播放同款动画（光束/飞行物/抖动/音效）
    OD.net.onApp('battle.anim', d => { if (OD.battle && OD.battle.mpPlayAnim) OD.battle.mpPlayAnim(d); });
    OD.net.onApp('battle.end', d => {
      mpBattle = false; renderBattleBanner(false); renderStageBar(); pushMsg('dm', '（战斗结束）' + d.summary);
      if (OD.battle && OD.battle.clearRemote) OD.battle.clearRemote();
      if (OD.router && OD.router.current === 'battle') { OD.router.show('game'); renderSide(); }   // 客机回冒险界面
    });
    // 2026-08-31 用户：读档/开局后客机不直接进——等快照按角色归属判定（名字匹配直接进 / 不匹配槽位面板）；
    // 等待区客机显示过渡提示（panelMultiplayer.onGameStart），快照到达后 mpApplySnapshot 判定进场
    OD.net.onApp('game.start', d => {
      mpSnapshot = d.snapshot || null; mpStage = { seq: 1, status: 'interacting', labels: [] };
      if (OD.panelMultiplayer && OD.panelMultiplayer.onGameStart) OD.panelMultiplayer.onGameStart();
      else show();
    });
    /* 2026-10-14 用户第 4 条（BGM）：房主把**这本书的曲目**提议给房间，客机缺就回 need ⇒ 分块下载后才播。
       `music.*` 是应用消息（to:'host' / to:'room' 路由），服务端只转发、零业务状态。 */
    ['music.offer', 'music.need', 'music.chunk'].forEach(k => {
      OD.net.onApp(k, d => {
        const msg = OD.music && OD.music.handleOp(k, d);
        if (typeof msg === 'string' && msg) { if (OD.ui && OD.ui.toast) OD.ui.toast(msg, 'ok'); }
      });
    });
    // 冒险档案生成锁（2026-08-28：房主 LLM 生成档案期间全员禁操作——生成完整才允许互动）
    OD.net.onApp('gen.started', () => { mpGenerating = true; renderGenerating(); });
    OD.net.onApp('gen.done', () => { mpGenerating = false; renderGenerating(); });
    OD.net.onApp('gen.detail', d => { const el = document.getElementById('genDetail'); if (el) el.textContent = '· ' + ((d && d.text) || ''); });
    /* 2026-08-30 联机存档（存主机/客机下载制）：
       客机请求 → 房主回当前会话快照 + 冒险档案（客机读档引用）→ 客机本地落档
       2026-08-31 房主保存自动分发：保存按钮直接广播（fromPush 标识——客机 toast 区分） */
    mpPushSave = (silent) => {
      if (!mpIsHost()) return false;
      const s2 = OD.session.get();
      if (!s2 || !s2.campaignId) return false;
      OD.session.save();   // 先打点（最新状态）
      const save = JSON.parse(JSON.stringify(s2));
      const campaign = OD.store.findCampaign(s2.campaignId);
      /* 2026-10-05 用户第 3 条（真机"客机中途加入卡在读取房主存档"）：**发之前先量大小**。
         服务端单帧上限（server/server.js 的 MAX_MSG；2026-10-06 由 1MB 抬到 **4MB**），超了直接 1009 断连 = **房主被踢、房间关闭**，
         而客机那边只会看到"正在从房主读取存档…"永远不动、房主这边也什么都没有
         （这就是"主机什么提示都没有"最可能的一条路径）。现在超限改成回一条小回执说明原因。 */
      const payload = { save, campaign, fromPush: true, silent: !!silent };
      const json = JSON.stringify(payload);
      /* 2026-10-17 转型 M3：**不再整包塞一条消息**（旧上限 3.5MB ≈ 服务端单帧 4MB），
         改成 512KB/块 + 客机 next 回执（背压）+ sha 校验；存档再大也发得过去，且两边都有进度。 */
      if (!OD.saveXfer) { OD.net.broadcastToRoom('save.data', payload); return true; }   // Node 单测直接 require game.js 时没加载该模块
      /* 房间里没有别的玩家 ⇒ 不启动传输（否则 30 秒后白报一次 timeout）。
         ⚠ 只在 players 是数组时判断（部分单测/壳没有这个字段，别把正常保存拦掉）。 */
      if (Array.isArray(OD.net.players) && !OD.net.players.some(p => p && !p.host && !p.disconnected)) return true;
      if (mpSaveHost) { try { mpSaveHost.abort('superseded'); } catch (e) {} mpSaveHost = null; }
      const pack = OD.saveXfer.encode(json);
      const xferId = 'sv-' + Date.now().toString(36) + '-' + (++mpSaveSeq);
      const name = s2.script || '存档';
      const tx = OD.transfer ? OD.transfer.start({ kind: 'save', direction: 'send', name: name,
        total: pack.bytes, peer: '房间', toast: !silent }) : null;
      mpSaveHost = OD.saveXfer.host({
        xferId: xferId, name: name, pack: pack,
        send: function (k, d) { OD.net.broadcastToRoom(k, d); },
        onProgress: function (done) { if (tx && OD.transfer) OD.transfer.progress(tx, done); },
        onDone: function () { mpSaveHost = null; if (tx && OD.transfer) OD.transfer.done(tx); },
        onErr: function (why) { mpSaveHost = null; if (tx && OD.transfer) OD.transfer.fail(tx, why); }
      });
      mpSaveHost.offer();
      return true;
    };
    /* 2026-10-17 转型 M3：分块存档协议（save.offer / need / chunk / done / err）。
       房主一次只发一份；客机按 next 回执逐块收（可续传）。全部收齐、sha 校验通过才落库。 */
    OD.net.onApp('save.need', d => {
      if (!mpIsHost() || !mpSaveHost) return;
      mpSaveHost.onNeed(d);
    });
    OD.net.onApp('save.offer', d => {
      if (mpIsHost() || !d || !d.xferId || !OD.saveXfer) return;
      const meta = { xferId: d.xferId, name: d.name || '存档', bytes: Number(d.bytes) || 0,
        total: Number(d.total) || 0, sha: d.sha || '' };
      /* 同一份 sha 已经完整收过（例如刚 join 静默拉过、房主又点保存）⇒ 不再重传 */
      if (mpSaveCache && meta.sha && mpSaveCache[meta.sha]) {
        try { mpApplySaveData(JSON.parse(mpSaveCache[meta.sha])); } catch (e) { mpSaveErr({ err: '缓存存档解析失败：' + ((e && e.message) || e) }); }
        try { OD.net.sendToHost('save.need', { xferId: meta.xferId, next: meta.total }); } catch (e) {}
        return;
      }
      if (mpSaveGuest) {
        try { if (mpSaveGuest.next() > 0) mpSavePartial = { sha: meta.sha, parts: mpSaveGuest.parts(), next: mpSaveGuest.next() }; } catch (e) {}
        try { mpSaveGuest.abort('superseded'); } catch (e) {}
        mpSaveGuest = null;
      }
      const keep = (mpSavePartial && mpSavePartial.sha === meta.sha) ? mpSavePartial : null;
      const tx = OD.transfer ? OD.transfer.start({ kind: 'save', direction: 'recv', name: meta.name,
        total: meta.bytes, peer: '房主', toast: true }) : null;
      if (keep) { try { if (OD.clientLog) OD.clientLog.event('transfer', '断点续传：已有 ' + keep.next + '/' + meta.total + ' 块，从第 ' + keep.next + ' 块继续'); } catch (e) {} }
      mpSaveGuest = OD.saveXfer.guest({
        meta: meta, parts: keep ? keep.parts : null, next: keep ? keep.next : 0,
        send: function (k, v) { OD.net.sendToHost(k, v); },
        onProgress: function (done) { if (tx && OD.transfer) OD.transfer.progress(tx, done); },
        onPayload: function (json) {
          mpSaveCache = {}; mpSaveCache[meta.sha] = json;
          mpSavePartial = null;
          mpApplySaveData(JSON.parse(json));
        },
        onDone: function () { mpSaveGuest = null; mpSavePartial = null; if (tx && OD.transfer) OD.transfer.done(tx); },
        onErr: function (why) {
          try { if (mpSaveGuest && mpSaveGuest.next() > 0) mpSavePartial = { sha: meta.sha, parts: mpSaveGuest.parts(), next: mpSaveGuest.next() }; } catch (e) {}
          mpSaveGuest = null;
          if (tx && OD.transfer) OD.transfer.fail(tx, why);
        }
      });
      mpSaveGuest.start(keep ? keep.next : 0);
    });
    OD.net.onApp('save.chunk', d => { if (!mpIsHost() && mpSaveGuest) mpSaveGuest.onChunk(d); });
    OD.net.onApp('save.done', d => { if (!mpIsHost() && mpSaveGuest) mpSaveGuest.onDone(d); });
    OD.net.onApp('save.err', d => {
      const why = (d && d.reason) || '传输失败';
      if (mpIsHost()) { if (mpSaveHost) mpSaveHost.abort(why); }
      else if (mpSaveGuest) { mpSaveGuest.abort(why); mpSaveGuest = null; }
    });
    OD.net.onApp('save.download', d => {
      if (!mpIsHost()) return;
      /* 2026-08-31：join 拉档同时广播快照（校准后 owner/prevOwner）——客机名字匹配直接进游戏，
         不再停留槽位面板（此前快照不广播 → 面板数据只有本地存档 → 名字匹配角色显示"名称不符"）
         2026-10-05 用户第 3 条：整段包 try/catch —— 任何一步抛异常原来都是**静默**的
         （房主这边什么都不显示、客机那边永远"正在从房主读取存档…"）。现在出错必须两边都看得见。 */
      try {
        broadcastSnapshot();
        if (!mpPushSave(!!(d && d.silent))) OD.net.broadcastToRoom('save.data', { err: '房主当前没有进行中的冒险' });
        /* 2026-10-05：客人明确说"我在等角色"（save.download 带 player）⇒ 房主这边**主动弹让位窗**。
           这条不依赖房间事件差分（那条路一旦基线不对就静默失效——真机"房主就是没有弹请求"的教训）。 */
        if (d && d.player && OD.panelMultiplayer && OD.panelMultiplayer.askHandoverOnce) {
          try { OD.panelMultiplayer.askHandoverOnce(d.player); } catch (e3) {}
        }
      } catch (e) {
        console.error('[联机] 客机拉取存档失败：', e);
        OD.ui.toast('⚠ 客机要存档时出错：' + ((e && e.message) || e), 'warn');
        try { OD.net.broadcastToRoom('save.data', { err: '房主发送存档时出错：' + ((e && e.message) || e) }); } catch (e2) {}
      }
    });
    OD.net.onApp('save.data', d => {
      if (mpIsHost()) return;   // 房主不收（自己就是权威）
      if (!d || d.err || !d.save) { mpSaveErr(d); return; }
      mpApplySaveData(d);
    });
    /** 客机：存档同步失败/房主没有进行中的冒险 —— 两条路（旧 save.data / 新 save.err）共用。 */
    function mpSaveErr(d) {
      OD.ui.toast('📥 下载失败：' + ((d && d.err) || (d && d.reason) || '未知错误'), 'warn');
      if (OD.panelMultiplayer) { try { OD.panelMultiplayer.setClaimErr((d && d.err) || (d && d.reason) || ''); } catch (e) {} }
      /* 2026-10-03 用户第 4 项：房主回执「当前没有进行中的冒险」⇒ 客机**不能**开接管面板（回等待态）。 */
      if (OD.panelMultiplayer && OD.panelMultiplayer.refreshClaimPick) OD.panelMultiplayer.refreshClaimPick(false);
    }
    /** 客机：拿到完整存档包后落库（旧 save.data 与新 save.offer 分块路径共用）。
        ⚠ 2026-10-17 M3：本机服务没开时 data/ 写不进去 ⇒ 必须明说"只在本页有效"。 */
    function mpApplySaveData(d) {
      if (!OD.store.canPersist || !OD.store.canPersist()) {
        OD.ui.toast('⚠ 本机服务未运行：房主的存档只同步到本页内存，刷新即丢（双击 OpenDice.vbs 后重进房可落盘）', 'warn');
      }
      if (d.campaign) OD.store.saveCampaign(d.campaign);   // 冒险档案同步落库（读档后 campaignId 可查）
      /* 2026-10-03 用户第 5/6 项（「自动存档还在挨个往后占空槽位…自动存档槽位和正常槽位分开，明显一点」）：
         **真凶在这里**——客机 join 时的静默拉档（save.download {silent:true}）与房主保存后的广播（fromPush）
         原来都往「第一个空槽」里写 ⇒ 每进一次房就吃掉一个槽位（跟自动存档无关）。
         现在：房主同步下来的那份走**独立键 od.save.mp**（不占 10 槽、可反复覆盖）；
         只有玩家在存档面板**显式**点「📥 从房主下载存档」时才真正落进一个槽位。 */
      const explicit = !d.silent && !d.fromPush;
      if (explicit) {
        const saves = OD.store.getSaves();
        const empty = saves.findIndex(x => !x);
        if (empty === -1) {   // 2026-08-31：槽满不覆盖（防自动拉取覆盖用户存档）
          OD.ui.toast('📥 存档槽已满——未覆盖（可在「💾 存档管理」里删掉旧槽）', 'warn');
          return;
        }
        const slot = empty + 1;   // 显式下载：写入第一个空槽
        OD.store.writeSave(slot, d.save);
        OD.ui.toast('📥 已从房主下载存档 → 槽' + slot + '（' + d.save.script + '）', 'ok');
      } else {
        const r = OD.store.writeMpSave ? OD.store.writeMpSave(d.save) : null;
        if (r && r.ok === false) console.warn('联机存档（房主同步）写入失败：' + r.reason);
        /* 2026-10-05 用户 I-2：「保存时，所有客机再弹个提示：房主保存了游戏」。
           房主每次显式保存都会 `mpPushSave()` 广播（fromPush）——这里给客机一条明确提示，
           不再只是悄悄写进「📥 联机存档」。静默拉档（silent，join 时）不弹，免得进房就弹一条。 */
        if (d.fromPush && !d.silent) {
          OD.ui.toast('📥 房主保存了游戏（已同步到「📥 联机存档」）', 'ok');
        }
      }
      /* 2026-10-27：`#panel-save` 页已删 ⇒ 这里不再重画槽位面板（存档槽现在只在【💾 存档管理】里看，
         进页面时自己 refresh）。落档本身已经在上面完成。 */
      // 2026-08-31：槽位面板打开中（中途加入）→ 落档后刷新候选（join 拉档异步——全新玩家等档到达才能看到房主存档角色）
      if (OD.panelMultiplayer && OD.panelMultiplayer.refreshClaimPick) OD.panelMultiplayer.refreshClaimPick(true);
    }
    // —— 房主侧：客机事件/busy（角色提交由 panelMultiplayer 自己订阅维护 + 槽位视图广播）——
    OD.net.onApp('player.event', d => handleGuestEvent(d));
    OD.net.onApp('player.busy', d => { mpBusy[d.player] = d.label || ''; renderBusy(); });
    // —— 断开/离开：多人状态复位（回到单人流程） ——
    OD.net.on('close', resetMp);
    // 2026-08-29 掉线 AI 接管：玩家消失（players 更新）→ 其角色 owner 改 'ai'（战斗中自动行动，防卡回合）
    OD.net.on('room', mpTakeOverDropped);
  }
  /** 2026-08-29 房主：掉线玩家角色 → AI 接管（等待区不处理；战斗中当前回合立即 AI 行动防卡回合） */
  function mpTakeOverDropped() {
    if (!mpActive() || !OD.net.isHost()) return;
    const s = OD.session.get();
    if (!s || !s.campaignId) return;   // 等待区/未开团：槽位语义由等待区处理（掉线槽保留可重连）
    const names = new Set((OD.net.players || []).filter(p => !p.ai && !p.disconnected).map(p => p.name));
    const dropped = (s.party || []).filter(p => p.owner && p.owner !== 'host' && p.owner !== 'ai' &&
      !names.has(p.owner) && !p.__askOwner);   // 2026-10-05：待玩家确认"是不是我的角色"的先跳过
    if (!dropped.length) return;
    dropped.forEach(p => {
      appendSys('⚠ ' + esc(p.name) + '（' + esc(p.owner) + '）掉线——已由 AI 接管（可重连，不开放给新玩家占据）', 'warn');
      p.prevOwner = p.owner;   // 2026-08-30：记录原主——掉线角色保留给重连，新玩家不可占
      p.owner = 'ai';
      p.ai = true;
    });
    const core = OD.battle && OD.battle.getCore ? OD.battle.getCore() : null;
    if (core) {
      dropped.forEach(p => {
        const c = core.combatants.find(x => x.id === p.id);
        if (c) { c.owner = 'ai'; c.ai = true; }
      });
      // 当前回合正是掉线角色：立即 AI 行动（防卡回合）
      const cur = core.currentActor;
      if (cur && cur.owner === 'ai' && cur.isPlayer && !cur.isDown && !cur.isDead && OD.battle.mpAiNow) {
        OD.battle.mpAiNow(cur);
      }
    }
    renderSide();
  }
  /* ---------------- 2026-10-05 用户第 1 条（真机）：读档时"名字对不上"的角色要先问一句 ----------------
     用户原话：「存档中主控角色不是会记忆他的玩家名称嘛……如果加入存档的时候，我没有填写名字或者名字
     填写的和存档的不一致时，载入游戏会有角色被 AI 占用的情况。我觉得应该改为：空名阻断；且名字不一致
     的时候，提醒该角色主控原来是 XXX，你是否想要操作这个角色？然后简单展示这个角色的名字、等级、
     职业和子职业、存档的冒险进度等等。」
     ⇒ 两道：① 建房/进房的空名在 UI 上就拦掉（panel-multiplayer 的创建房间表单）；
              ② 读档时把"原主不在场"的角色列出来问一句：点【由我操作】绑到当前玩家名，
                 点【保持 AI】才走原来的掉线接管。
     实现要点：先给这些角色钉 `__askOwner` 标记 —— `broadcastSnapshot` 的校准与 `mpTakeOverDropped`
     都跳过它（否则面板还没点，角色已经被静默改成 AI 了）。
     返回 true = 有需要确认的角色（面板已弹）。 */
  function offerMismatchedOwners(s) {
    if (!mpActive() || !OD.net.me || !s || !s.party) return false;
    const me = OD.net.me.name || '';
    const online = new Set((OD.net.players || []).filter(p => p.name && !p.ai && !p.disconnected).map(p => p.name));
    /* 2026-10-06 真机（用户新报第 1 条）：「可以看到，召唤物也被算到了里面，这个不对，去掉」。
       召唤物没有"主控玩家"这个概念（它的归属是主人，不是某个玩家名）⇒ 一律不进确认面板；
       判据用 `summoned`（与 `pickerOf` / 长休消散同一套口径），不靠名字猜。 */
    const list = s.party.filter(p => p && !p.summoned && p.owner && p.owner !== 'ai' && p.owner !== 'host' &&
      !p.ai && p.owner !== me && !online.has(p.owner) && !p.__askOwner);
    if (!list.length) return false;
    list.forEach(p => { p.__askOwner = p.owner; });
    renderAskOwner(s, list);
    return true;
  }
  /** "这是你的角色吗？"面板：原主 + 角色详情（种族/职业/子职业/等级/HP）+ 存档进度（剧本/章节/区域/轮次/队伍） */
  function renderAskOwner(s, list) {
    const me = (OD.net.me && OD.net.me.name) || '';
    const scriptName = ((OD.findScript && OD.findScript(s.script)) || {}).name || s.script || '（未知剧本）';
    let reg = null;
    try { reg = (OD.allRegions(s, OD.store.findCampaign(s.campaignId)) || []).find(x => x.id === s.regionId) || null; } catch (e) {}
    const prog = '存档进度：《' + esc(scriptName) + '》' + (s.chapter ? ' 第 ' + esc(String(s.chapter)) + ' 章' : '') +
      (reg ? ' · ' + esc(reg.name) : '') + (s.turn ? ' · 第 ' + s.turn + ' 轮' : '') +
      ' · 队伍 ' + ((s.party || []).length) + ' 人';
    /* 2026-10-06 真机（用户新报第 2 条）：「这个面板失焦，鼠标点空白的地方会不小心关掉这个面板，
       这个面板应该是强制选择的」⇒ `closable:false`（不渲染 ✕，且遮罩点击无效）+ `maskClose:false` 双保险：
       只有逐个人点【由我操作】/【保持 AI】才能关掉。 */
    const body = OD.ui.openOverlay('', { title: '👤 这是你的角色吗？', cls: 'popup', closable: false, maskClose: false });
    const render = () => {
      const pending = list.filter(p => p.__askOwner);
      if (!pending.length) { OD.ui.closeOverlay(); try { broadcastSnapshot(); } catch (e) {} return; }
      body.innerHTML = '<div class="pvtext" style="font-size:15px;line-height:1.7">这些角色的主控<b>不是现在这个名字</b>' +
        '（你现在的名字是「<b>' + esc(me) + '</b>」）。如果本来就是你的角色，点【由我操作】把它接过来；' +
        '点【保持 AI】它按掉线处理、由 AI 接管。</div>' +
        pending.map(p => '<div class="card" style="margin:8px 0;padding:10px">' +
          '<div style="font-size:15px"><b>' + esc(p.name) + '</b>' + (p.race ? ' · ' + esc(p.race) : '') +
          (p.cls ? ' · ' + esc(p.cls) : '') + (p.subclass ? '（' + esc(p.subclass) + '）' : '') +
          (p.level ? ' Lv' + p.level : '') + '</div>' +
          '<div class="pvtext" style="margin-top:4px">原主：<b>' + esc(p.__askOwner) + '</b></div>' +
          '<div class="pvtext" style="color:var(--text-dim)">' + prog +
          (p.hp != null ? ' · HP ' + p.hp + '/' + (p.maxHp != null ? p.maxHp : '?') : '') + '</div>' +
          '<div class="rowbtns" style="margin-top:8px;justify-content:flex-end">' +
          '<button class="nav" data-ask-ai="' + esc(p.name) + '">保持 AI（不是我）</button>' +
          '<button class="nav primary" data-ask-mine="' + esc(p.name) + '">由我操作</button></div></div>').join('');
      body.querySelectorAll('[data-ask-mine]').forEach(el => {
        el.onclick = () => {
          const p = list.find(x => x.name === el.dataset.askMine);
          if (p) { p.owner = me; p.ai = false; delete p.prevOwner; delete p.__askOwner; }
          render();
        };
      });
      body.querySelectorAll('[data-ask-ai]').forEach(el => {
        el.onclick = () => {
          const p = list.find(x => x.name === el.dataset.askAi);
          if (p) { p.prevOwner = p.__askOwner || p.owner; p.owner = 'ai'; p.ai = true; delete p.__askOwner; }
          render();
        };
      });
    };
    render();
  }
  function resetMp() {
    /* 2026-10-17 M3：断线/离开时把没发完/没收完的存档传输收掉（别留 30 秒定时器和半份缓存） */
    try { if (mpSaveHost) { mpSaveHost.abort('disconnected'); mpSaveHost = null; } } catch (e) {}
    try { if (mpSaveGuest) { mpSaveGuest.abort('disconnected'); mpSaveGuest = null; } } catch (e) {}
    mpSaveCache = null; mpSavePartial = null;
    mpStage = null; mpSnapshot = null; mpBattle = false; mpBusy = {}; mpGuestChars = {};
    OD.session.clearMirror();   // 2026-08-29 断线/离开：镜像必须清（否则回单人流程 get() 仍返回镜像）
    if (OD.battle && OD.battle.resetRemote) OD.battle.resetRemote();   // 2026-08-29 战斗外壳清（旧副本战场残留）
  }
  /** 2026-08-29 加入新房间（副本切换）：多人状态清（快照/阶段/战斗外壳）——否则客机带着旧副本数据进场 */
  function mpResetForNewRoom() {
    try { if (mpSaveHost) { mpSaveHost.abort('new-room'); mpSaveHost = null; } } catch (e) {}
    try { if (mpSaveGuest) { mpSaveGuest.abort('new-room'); mpSaveGuest = null; } } catch (e) {}
    mpSaveCache = null; mpSavePartial = null;
    mpStage = null; mpSnapshot = null; mpBattle = false;
    OD.session.clearMirror();
    if (OD.battle && OD.battle.resetRemote) OD.battle.resetRemote();
  }
  /** 房主执行客机事件（方法即指令：确定性事件按序串行；LLM 收敛权在房主 = API 单点） */
  /** 2026-10-09 用户第 2/3 条：房主拒绝（或无法受理）客机的移动请求时**必须回话**——
      客机侧收到 move-deny 会 toast 出原因（原来完全静默，"发了请求什么都没发生"）。
      也让房主的战斗日志/聊天区留痕（谁想走、为什么没走成）。 */
  function denyGuestMove(pname, why) {
    try {
      appendSys('🚫 已拒绝 [' + pname + '] 的前往请求：' + why, 'warn');
      if (OD.net && OD.net.roomId) OD.net.broadcastToRoom('move-deny', { player: pname, why: why });
    } catch (e) { /* 非联机/无网：忽略 */ }
  }
  function handleGuestEvent(data) {
    if (mpGenerating) return;   // 2026-08-28 生成锁：档案生成中忽略客机操作
    const s = OD.session.get();
    if (!s || !s.campaignId) return;
    const pname = data.player || '玩家';
    if (data.type === 'dm-msg') {
      // 2026-09-14：客机点选建议选项 → pick 一并进来（DM 检定闸门认它——与房主本地点选同一套凭据）
      const evt = stageAdd({ type: 'dm-msg', text: data.text, player: pname, id: data.id || nextMsgId(), pick: data.pick || null });   // 2026-08-29 全阻塞：客机消息暂存；08-30 带撤回 id
      // 2026-09-14 客机 take 的**权威扣款点**（修已知缺口：原来只在客机本地扣，房主侧两本账）：
      // 钱物从房主会话扣，按同一 evtId 登记**实际扣下的清单**——客机撤回时 recallPendingMsg
      // → undoOptionPick 原样退回，与房主自己点选走的是同一条链。
      // 2026-09-15 收紧（遗留小项）：**只认房主自己那份选项**，不再信客机发来的 take 清单。
      // 起因：原实现直接 applyTake(data.take)——而 applyTake 只按"实际持有量"钳制，
      // 所以客机（或改过的客机客户端）能凭空塞一份清单，扣掉 DM 根本没要求的东西（例如全部金币）。
      // 现在按 pick.text 回查房主渲染过的 curDmOptions 同名选项，用**房主归一过的 take**；
      // 查不到就整条丢弃（fail closed——少扣永远比错扣安全），并写进 ~ 控制台便于诊断。
      const mine = (data.pick && data.pick.text)
        ? curDmOptions.find(o => o && o.text === data.pick.text) : null;
      const takeList = (mine && mine.take) || null;
      const applied = (takeList && takeList.length) ? applyTake(takeList) : [];
      /* 2026-10-20 用户第 11 条：客机点选「买东西」选项——**给的清单也只认房主自己那份选项**
         （与 take 同一道 fail-closed 闸门，不信客机带来的数值）。 */
      const giveList = (mine && mine.gives) || null;
      const gave = (giveList && giveList.length) ? applyGives(giveList) : [];
      if (!mine && data.take && data.take.length && OD.panelGame && OD.panelGame.consoleLog) {
        OD.panelGame.consoleLog('⚠ 客机发来的 take 未匹配到房主本轮的选项（pick: ' +
          ((data.pick && data.pick.text) || '无') + '）→ 整条丢弃（take 只认房主自己那份选项）', true);
      }
      /* 2026-09-26 用户第 6 项：客机点选 ⇒ **房主这份选项也消费掉**（否则房主/其他队友还能点同一条、
         且房主 `renderChat` 会把选项画回来）。撤回时按同一 evtId 放回。 */
      const consumedOpts = data.pick ? consumeDmOptions() : null;
      if (data.pick) clearDmOptions();
      if (evt && evt.id && (data.pick || applied.length)) {
        optPickByEvt[evt.id] = { checks: (data.pick && data.pick.checks) || [], take: applied, give: gave, options: consumedOpts };
      }
      pushMsg('player', data.text, pname, evt && evt.id);   // 房主消息流互见（微信式；2026-08-30 名字在头部显示 + 撤回 id）
    } else if (data.type === 'recall') {
      // 2026-08-30 消息撤回：客机撤自己的消息 → 房主从合并列表剔除 + 广播标记
      recallPendingMsg(data.evtId);
    } else if (data.type === 'npc-chat') {
      const npc = (s.npcs || []).find(x => x.id === data.npcId);
      if (npc) sendNpcChatInner(npc, data.text, pname);
      else stageAdd({ type: 'npc-chat', npcId: data.npcId, npcName: data.npcName || '', text: data.text, player: pname });
    } else if (data.type === 'move') {
      /* 2026-10-09 用户第 2/3 条（**口径变更**）：
         「整个冒险队伍的移动应该是一起移动的，所有客机的移动应该征求主机的意见，主机允许才能前往目标区域
          （暂时不允许客机自己乱窜）」「房主审批的话，相当于整个队伍移动的主要选择权都交给了房主，进合并请求即可」。
         ⇒ 原来的"收到就执行"改成**房主审批**：房主点同意才 `changeRegion`（真正结算仍在 changeRegion 一处），
           拒绝要**回话**给客机（`move-deny`，不能静默——这正是他上次看到的"发了请求什么都没发生"）。
         校验（存在/解锁/补给）在审批前先做一遍：不通过就直接回绝，不打扰房主。 */
      const campaign = OD.store.findCampaign(s.campaignId);
      const reg = OD.allRegions(s, campaign).find(r => r.id === data.regionId);   // 2026-09-14：含运行时新建区域
      if (!reg) { appendSys('⚠ 区域 ' + data.regionId + ' 不存在', 'warn'); return; }
      const st = regionUnlockState(reg, s, campaign);
      if (!st.unlocked) {
        appendSys('⚠ [' + pname + '] 试图前往未解锁区域：' + st.reason, 'warn');
        denyGuestMove(pname, '该区域未解锁（' + st.reason + '）');
        return;
      }
      const doMove = () => {
        /* 2026-09-24 用户第 4 项：区域「前往」= **系统通报**（立即可见），不占"待办"名额——
           否则玩家会以为"还没过去、在等 DM 批"。silent 事件仍进合并文本（DM 知道队伍换了地方）。
           2026-10-09：它同时**进合并请求**（用户："进合并请求即可"）——一行 stage 事件即随本轮合并文本给 DM。 */
        stageAdd({ type: 'move', text: '前往区域 ' + reg.name, regionId: reg.id, player: pname, silent: true });
        changeRegion(reg, s, data.travel || null);   // 客机的行程计划由房主执行（两边不能各扣一次）
      };
      const costBit = (data.travel && data.travel.cost)
        ? '（' + [data.travel.cost.turns ? data.travel.cost.turns + ' 回合' : '', data.travel.cost.supply ? data.travel.cost.supply + ' 营地补给' : '',
            data.travel.cost.mergeCount ? data.travel.cost.mergeCount + ' 次合并请求' : ''].filter(Boolean).join(' · ') + '）'
        : '';
      OD.ui.confirmDlg('🗺 队员请求前往', '[' + esc(pname) + '] 想带全队前往 <b>' + esc(reg.name) + '</b>（Lv' + reg.level + '）' + esc(costBit) +
        '<br><span class="desc">同意后全队一起移动，并记进本回合的合并请求。</span>',
        () => {
          doMove();
          OD.net.broadcastToRoom('move-approved', { player: pname, regionId: reg.id, regionName: reg.name });
        }, '✅ 同意前往', false, '⛔ 拒绝', () => denyGuestMove(pname, '房主没有同意'));
    } else if (data.type === 'op') {
      // 2026-08-29 客机操作指令：房主串行执行（方法即指令）→ renderSide 钩子广播快照 + appendSys 广播系统消息
      mpExecGuestOp(data);
    } else if (data.type === 'battle-op') {
      // 2026-08-29 多人战斗各控各的：客机战斗操作 → 房主 CombatCore 执行（owner 校验）→ wireCore 钩子广播战斗快照
      if (OD.battle && OD.battle.mpExecRemoteOp) OD.battle.mpExecRemoteOp(data);
    } else {
      stageAdd({ ...data, player: pname });
    }
  }
  /** 客机：操作拦截（本地 UI 照常弹层，结算转发房主——乐观无本地状态变更，等快照回全量覆盖） */
  function guestOp(op, data) {
    if (!mpIsGuest() || !OD.net) return false;
    OD.net.sendToHost('player.event', { type: 'op', op, player: OD.net.me.name, ...data });
    return true;
  }
  /** 房主：执行客机操作指令（与单人同函数——状态收敛唯一路径；失败/校验在房主侧 appendSys 广播可见） */
  function mpExecGuestOp(data) {
    const s = OD.session.get();
    if (!s || !s.campaignId) return;
    if (OD.router.current !== 'game') return;   // 2026-08-29 防御：战斗/其他界面忽略操作指令（入口检查在按钮层，指令直达须复检）
    const findP = id => (s.party || []).find(x => x.id === id);
    const findN = id => (s.npcs || []).find(x => x.id === id);
    /* 2026-10-09 用户第 17 条：客机请求「对尸体施展死者交谈」→ 房主权威执行
       （资源 / 当日一次 / 5 问窗口都在房主会话；执行后的提示与问答经 appendSys 自动广播全员）。 */
    if (data.op === 'dead-talk') {
      const n2 = findN(data.npcId);
      if (!n2) { appendSys('⚠ 死者交谈失败：找不到那具尸体', 'warn'); return; }
      doDeadTalk(n2);
      return;
    }
    const guard = (fn, what) => { try { fn(); } catch (e) { console.warn('客机指令失败', what, e); } };
    /** 2026-08-30 用户：客机角色操作权限——只能操作自己的角色；AI/房主角色仅房主（防客机操作主机角色） */
    const canOp = (p, by) => {
      if (!p) return false;
      if (p.ai || p.owner === 'ai' || p.owner === 'host') return by === mpSelfName();   // AI/房主角色仅房主（指令的 by 是客机名 → 拒绝）
      return p.owner === by;
    };
    const rejectOp = (p, by) => appendSys('⚠ 操作拒绝：' + esc(p && p.name) + ' 属于 ' +
      esc((p && (p.owner === 'ai' || p.ai) ? '房主管理的 AI 队友' : (p && p.owner) || 'host')) + '，不能代为操作', 'warn');
    switch (data.op) {
      case 'use-item': { const it = OD.findItem(data.itemId); const p = findP(data.playerId); if (!canOp(p, data.player)) { rejectOp(p, data.player); break; } if (it && p) guard(() => useItem(p, it, data.player), 'use-item'); break; }
      case 'equip': { const it = OD.findItem(data.itemId); const p = findP(data.playerId); if (!canOp(p, data.player)) { rejectOp(p, data.player); break; } if (it && p) guard(() => equipItem(p, it, data.slot, data.player), 'equip'); break; }
      case 'unequip': { const p = findP(data.playerId); if (!canOp(p, data.player)) { rejectOp(p, data.player); break; } if (p) guard(() => unequipItem(p, data.slot, data.player), 'unequip'); break; }
      case 'learn': { const it = OD.findItem(data.itemId); const p = findP(data.playerId); if (!canOp(p, data.player)) { rejectOp(p, data.player); break; } if (it && p) guard(() => learnScroll(p, it, data.player), 'learn'); break; }
      case 'drop': { const it = OD.findItem(data.itemId); if (it) guard(() => dropItemById(it, data.player), 'drop'); break; }
      case 'cast': { const p = findP(data.playerId); if (!canOp(p, data.player)) { rejectOp(p, data.player); break; } const t = findP(data.targetId); if (p) { const sk = OD.SKILLS && OD.SKILLS[data.skillId]; if (sk) guard(() => doCastOutOfCombat(p, sk, data.lv, data.left, t || null, data.player), 'cast'); } break; }
      case 'summon': { const p = findP(data.playerId); if (!canOp(p, data.player)) { rejectOp(p, data.player); break; } if (p) { const sk = OD.SKILLS && OD.SKILLS[data.skillId]; const d = sk && sk.summon && OD.SUMMONS && OD.SUMMONS[data.summonKey]; if (sk && d) guard(() => doSummonOutOfCombat(p, sk, data.lv, data.left, d, sk.summon.count || 1, data.player), 'summon'); } break; }
      case 'ritual': { const p = findP(data.playerId); if (!canOp(p, data.player)) { rejectOp(p, data.player); break; } if (p) { const sk = OD.SKILLS && OD.SKILLS[data.skillId]; const sp = findSpell(p, data.skillId); guard(() => doRitualOutOfCombat(p, data.skillId, sk, sp, data.player), 'ritual'); } break; }
      case 'short-rest': guard(() => doShortRest(data.player), 'short-rest'); break;
      case 'long-rest': guard(() => doLongRest(data.player), 'long-rest'); break;
      case 'eldritch-master': guard(() => doEldritchMaster(data.player), 'eldritch-master'); break;   // 2026-09-07 魔能掌控（Lv20）
      case 'raise': { const p = findP(data.playerId); if (!canOp(p, data.player)) { rejectOp(p, data.player); break; } if (p) guard(() => doRaise(p, data.player), 'raise'); break; }
      case 'revive': { const p = findP(data.playerId); if (!canOp(p, data.player)) { rejectOp(p, data.player); break; } if (p) guard(() => doRevive(p, data.player), 'revive'); break; }
      case 'levelup': {
        const p = findP(data.playerId);
        // 2026-08-30 用户：升级各点各的——客机指令只能升自己，AI/房主角色仅房主可升（防代升）
        if (!canOp(p, data.player)) { rejectOp(p, data.player); break; }
        if (p) guard(() => doLevelUp(p, data.d, data.player), 'levelup');
        break;
      }
      case 'trade': { const n = findN(data.npcId); if (n) guard(() => doTrade(n, data), 'trade'); break; }
      case 'steal': {
        // 2026-09-02 谁偷谁结算：byId 角色必须归属操作者（防替他人偷窃——UI 已不提供选择，指令层兜底）
        const n = findN(data.npcId); const th = data.byId ? findP(data.byId) : null;
        if (!th) { appendSys('⚠ 偷窃失败：角色不存在', 'warn'); break; }
        if (!canOp(th, data.player)) { rejectOp(th, data.player); break; }
        if (n) guard(() => doSteal(n, data), 'steal'); break;   // 2026-09-01 偷窃（房主权威结算）
      }
      case 'loot': {   // 2026-09-30 `gr188`：地面薅取（尸体/散落物）——背包/态度/合并队列都在房主
        if (data.k === 'p') guard(() => lootPile(data.targetId, data.i, data.all, data.gold, data.player), 'loot');
        else guard(() => lootCorpse(data.targetId, data.i, data.all, data.gold, data.player), 'loot');
        break;
      }
      case 'execute': {   // 2026-10-02 用户第 22 项：客机处决（房主权威：改状态 + 世界日志 + 合并队列 + 广播）
        const n2 = findN(data.npcId);
        if (n2) guard(() => executeNpc(n2, data.player), 'execute');
        break;
      }
      case 'dismiss': {   // 2026-09-30 `gr188` item3：客机遣散**自己的**召唤物（canOp 按 owner 判）
        const sm = findP(data.playerId);
        if (!canOp(sm, data.player)) { rejectOp(sm, data.player); break; }
        if (sm) guard(() => dismissSummon(sm, data.player), 'dismiss');
        break;
      }
      case 'roll-result': {   // 2026-09-01 客机掷骰结果 → 房主统一登记（stage + 广播）
        const s2 = OD.session.get();
        const prof2 = OD.PROF_BY_LEVEL[Math.min(20, (s2.party.find(x => x.name === data.playerName) || {}).level || 1)] || 2;
        if (data.talismanUsed) {   // 2026-09-07 塔罗斯之符：客机已加 d4，房主扣当日次数
          const tp = s2.party.find(x => x.name === data.playerName);
          if (tp) tp.talismanLeft = Math.max(0, (tp.talismanLeft || 0) - 1);
        }
        if (data.superiorityUsed) {   // 2026-09-22 P5 卓越骰：客机已加骰值，房主扣 1 粒（会话级权威）
          const sp2 = s2.party.find(x => x.name === data.playerName);
          if (sp2) sp2.superiorityDice = Math.max(0, OD.superiorityOf(sp2) - 1);
        }
        appendSys('🎲 ' + ((data.roll === 20) ? '【大成功】' : (data.roll === 1) ? '【大失败】' : '') + data.playerName + ' 的' + (data.skill || '') + '检定：d20=' + data.roll + ' = ' + data.total + '（DC ' + data.dc + '）' +
          (data.superiorityUsed ? ' ——⚔ 战技追加 +' + (data.superiorityRoll || 0) + '！' : '') +
          (data.talismanUsed ? ' ——🛡 塔罗斯之符追加 +' + (data.talismanRoll || 0) + '！' : '') + '——' + (data.success ? '成功！' : '失败'), data.success ? 'ok' : 'warn');
        stageAdd({ type: 'roll', playerName: data.playerName, skill: data.skill || '', stat: data.stat, roll: data.roll, total: data.total, dc: data.dc, success: !!data.success, desc: data.desc || '' });
        // 2026-09-02 定向检定的挂起分支（偷窃失败 → 游说）：结果回传触发后续结算（成功降态度 / 失败开战）
        const pend = pendingRoll[data.player];
        if (pend) { delete pendingRoll[data.player]; guard(() => pend(!!data.success), 'pending-roll'); }
        break;
      }
      case 'fight': { const n = findN(data.npcId); if (n) guard(() => fightNpc(n, data.player), 'fight'); break; }
      case 'encounter': { appendSys('⚠ 预设遭遇触发仅房主可用（测试按钮）', 'warn'); break; }   // 2026-09-02 用户实测：任务 ⚔ 保留但仅房主（客机 UI 已不渲染，指令层兜底拒绝）
      default: console.warn('未知客机指令', data.op);
    }
  }
  /** 2026-08-29 客机：说明条（渲染到右栏顶部——面板内容与房主一致，仅此条区分角色） */
  function mpGuestHint() {
    return '<div class="pvtext" style="margin:2px 0 8px;color:var(--text-dim);font-size:12px">你是 <b>' + esc((OD.net.me && OD.net.me.name) || '') +
      '</b>（加入者）。世界状态由房主主持——背包 / 交易 / 休息 / 升级操作实时同步（房主统一结算）。</div>';
  }
  /** 房主侧：玩家 busy 状态行（"玩家2 正在和 XXX 聊天"） */
  function mpBusyLine() {
    const names = Object.keys(mpBusy).filter(k => mpBusy[k]);
    if (!names.length) return '';
    return '<div class="pvtext" style="margin-top:6px;color:var(--accent)">🟢 ' +
      names.map(n => n + ' ' + mpBusy[n]).join('；') + '</div>';
  }
  function renderBusy() {   // 房主：重绘侧栏 busy 行（不重建整栏——追加进 NPC 卡片）
    const box = $('sideContentR');
    if (!box) return;
    const old = box.querySelector('.mp-busy-row');
    if (old) old.remove();
    if (mpIsHost()) {
      const line = mpBusyLine();
      if (line) box.insertAdjacentHTML('beforeend', '<div class="mp-busy-row">' + line + '</div>');
    }
  }
  /** 冒险档案生成锁渲染（2026-08-28）：输入禁用 + 全屏浮层遮挡（2026-08-29 用户：禁止所有操作） */
  function renderGenerating() {
    const input = $('chatText');
    if (input) { input.disabled = mpGenerating; input.placeholder = mpGenerating ? '⏳ 冒险档案生成中，请稍候…' : '向 DM 说话…'; }
    const btn = $('btnChatSend');
    if (btn) btn.disabled = mpGenerating;
    const ovl = $('genOverlay');
    if (ovl) ovl.style.display = mpGenerating ? 'flex' : 'none';   // 全屏遮挡（客机/房主共用）
  }
  let genTimer = null;
  /** 房主：设置生成锁并广播（begin 调用；跨 IIFE 导出）；2026-08-30 超时放宽 600s（大批量文本建团——
     Step A 4000 tokens + Step B 4000 tokens，慢模型需数分钟；超时仅解锁 UI 不取消请求，请求详情在控制台 ~ 可查） */
  function mpSetGenerating(on) {
    mpGenerating = on;
    renderGenerating();
    if (on) {
      mpGenDetail('正在读取世界书与剧本…（本地模板）');
      genTimer = setTimeout(() => {
        if (mpGenerating) {
          mpGenerating = false; renderGenerating();
          appendSys('⚠ 冒险档案生成超时（10 分钟）——已解锁操作；生成请求仍在后台继续，LLM 请求/回复全文见控制台（~）', 'warn');
        }
      }, 600000);
    } else {
      clearTimeout(genTimer);
    }
    if (on && OD.net && OD.net.isHost()) OD.net.broadcastToRoom('gen.started', {});
    if (!on && OD.net && OD.net.isHost()) OD.net.broadcastToRoom('gen.done', {});
  }
  /** 2026-08-30 修：客机首次进场错过 gen.started（订阅在 mpShow 才注册，广播在 game.start 之前）——
      房主 begin 后补发一次，等待界面恢复显示 */
  function mpIsGenerating() { return mpGenerating; }
  /** 2026-08-30 用户：加载画面细化——实时明细（正在加载 NPC…/正在加载遭遇…），房主广播客机同步 */
  function mpGenDetail(text) {
    const el = document.getElementById('genDetail');
    if (el) el.textContent = '· ' + (text || '');
    if (mpIsHost() && OD.net) OD.net.broadcastToRoom('gen.detail', { text: text || '' });
  }

  /** 客机战斗横幅：输入禁用 + 阶段条提示（战斗结束后由 stage.* 广播恢复渲染） */
  function renderBattleBanner(on, label) {
    const input = $('chatText');
    if (input) { input.disabled = on; input.placeholder = on ? '⚔ 战斗进行中，等待房主结算…' : '向 DM 说话…'; }
    const btn = $('btnChatSend');
    if (btn) btn.disabled = on;
    if (on && $('stageInfo')) {
      $('stageInfo').textContent = '⚔ 战斗进行中';
      $('stagePending').textContent = label || '房主正在主持战斗…';
    }
  }
  /** 冒险界面 header 信息条（冒险书 / 人数 / 当前区域）。
      **房主 show() 与客机快照共用这一处**（2026-09-14 抽出来）——原来客机只在进场时按占位值渲染一次，
      之后每次快照都不更新，用户真机看到「剧本：多人团 / 世界： · 0 人」永远不变（中途加入的客机没有
      mpSnapshot，那条渲染分支整段被跳过）。
      ⚠ 2026-09-25：剧本并入世界书之后 `s.worldbook` 存的是**书 id**（不是名字）——
      原来这里直接把它拼进「世界书：」会显示一串 id；现在左边一行是「冒险书：<书名字>」，
      右边一行只留人数与当前区域。 */
  function renderHeaderInfo(s) {
    if (!s) return;
    const title = s.script || '多人团';
    const book = OD.store && OD.store.findBook ? OD.store.findBook(s.worldbook || s.script) : null;
    const bookName = (book && book.name) || (s.worldbook && s.worldbook !== '无' ? s.worldbook : '') || title;
    const scr = $('gameScript'); if (scr) scr.textContent = '冒险书：' + bookName;
    const gw = $('gameWorld');
    if (gw) gw.textContent = ((s.party || []).length) + ' 人' + regionTag();
    const ht = $('headerTitle'); if (ht) { ht.textContent = '冒险中 · ' + title; ht.title = ht.textContent; }
    // 2026-09-16 用户⑥：**AI 队友开关前置到冒险界面**（原来只在战斗内，遇到"AI 先攻高"就来不及关）。
    // 动态创建（不改 index.html：该文件含非 UTF-8 字节，工具链不便编辑）；仅房主可见，状态存 settings。
    // ⚠ 用 `document.querySelector` 前先判存在：`data-spells.test.js` 的 DOM stub 只实现 getElementById/querySelectorAll
    const box = typeof document.querySelector === 'function' ? document.querySelector('.gt-btns') : null;
    if (box) {
      // 2026-09-18 事故修复：**绝不能假设 `OD.battle` 已就绪**——某些环境下 battle.js 可能未执行（file:// 框架限制等），
      // 原写法 `OD.battle.aiAutoDefault()` 会抛 TypeError，把「读档点击」这类无关流程一起打断。
      // 现在：优先走 battle.js 的读写器，取不到就退回直接读/写 settings，全程不抛。
      const st = () => (OD.store && OD.store.getSettings ? OD.store.getSettings() : {});
      const readAi = () => {
        const b = OD.battle;
        if (b && typeof b.aiAutoDefault === 'function') return !!b.aiAutoDefault();
        return !(((st().combat) || {}).aiAutoDefault === false);
      };
      const flipAi = () => {
        const next = !readAi();
        const b = OD.battle;
        if (b && typeof b.setAiAutoDefault === 'function') b.setAiAutoDefault(next);
        else {
          const s2 = st(); s2.combat = s2.combat || {}; s2.combat.aiAutoDefault = next;
          if (OD.store && OD.store.saveSettings) OD.store.saveSettings(s2);
        }
        // 2026-09-18 用户②：**立刻就地刷新按钮自己**。原实现只写设置、等下一次 renderHeaderInfo 才更新文案——
        // 冒险界面（非战斗态）通常没有"下一次渲染"，玩家点了看不出任何变化，就是反馈的"点击没反应"。
        try {
          const el = document.getElementById('btnGameAiAuto');
          if (el) {
            el.textContent = next ? '🤖 AI 队友：自动' : '🤖 AI 队友：手动';
            if (el.classList && el.classList.toggle) el.classList.toggle('on', next);
          }
        } catch (e) { /* ignore */ }
      };
      let ab = document.getElementById('btnGameAiAuto');
      if (!ab) {
        ab = document.createElement('button');
        ab.className = 'pvbtn';
        ab.id = 'btnGameAiAuto';
        ab.onclick = flipAi;
      }
      // 2026-09-18 用户②：**位置 = 「‖ 菜单」左边**。
      // ⚠ 必须"无条件校准位置"，不能只在创建那一次插：原写法是
      //   `if (!ab) { …insertBefore… } else if (nextElementSibling 不对) { …insertBefore… }`，
      // 于是"元素已存在、但根本不在容器里"（或取不到 nextElementSibling）时**两个分支都不做** →
      // 按钮永远不显示。用户报的"点了没反应"正是这种形态。
      // ⚠⚠ 2026-09-18 二次事故（gr30 → 多人读档崩在 game.js:966）：原判断用了 `box.children.indexOf(...)`，
      //   但真实 DOM 的 `children` 是 **HTMLCollection（没有 indexOf）**——只有测试桩是数组，所以用例全绿、
      //   真机崩。**位置判断一律避免"遍历类数组"**，改用目标元素的 `previousElementSibling` 直读（O(1)、语义精确）：
      //   已经是「菜单」的前一个兄弟 = 位置正确，什么都不做；否则 insertBefore（对已在容器内的节点即"移动"，幂等）。
      //   整段再包 try/catch：**定位失败绝不能把读档这类无关流程一起打断**（这正是本次事故的形态）。
      /* ⚠ 2026-10-03：定位口径改成**锚定链**（见下方 `anchor` 注释）——下面几颗按钮依次锚到自己右边那颗，
         首次插入时后建的那颗会插到已就位那颗的**前面**，所以创建顺序与显示顺序无关，最终顺序恒为
         `[🤖 召唤物][⚖ 非致命][🤖 AI 队友][‖ 菜单]`。 */
      const anchor = list => {
        for (const idn of list) {
          const el = document.getElementById(idn);
          if (el && el.parentNode === box) return el;
        }
        return null;
      };
      const place = (el, ref) => {
        if (ref) { if (el.previousElementSibling !== ref) box.insertBefore(el, ref); }
        else if (el.parentNode !== box) box.appendChild(el);
      };
      try {
        place(ab, anchor(['btnGamePause']));
      } catch (e) {
        try { console.warn('[AI 按钮] 定位失败（已忽略，不影响其它流程）', e); } catch (e2) { /* ignore */ }
      }
      ab.style.display = mpIsGuest() ? 'none' : '';
      if (ab.classList && ab.classList.toggle) ab.classList.toggle('on', readAi());
      ab.title = 'AI 队友（AI 槽 / 掉线补位角色）在自己的回合是否自动行动；关闭后由你手动操作';
      ab.textContent = readAi() ? '🤖 AI 队友：自动' : '🤖 AI 队友：手动';

      /* 2026-09-29 `gr180` 用户 A1 追加：「冒险面板中【🤖 AI 队友：手动】按钮旁边暴露一个非致命开关出来」。
         与战斗内那颗 `⚖ 非致命` 是**同一个开关**（`settings.combat.nonLethal`，团队被动：一个人开全队生效；
         `battle.js` 开战时读它，规则层只看 `core.nonLethal` 一个字段）——不新开第二份状态。
         位置：**AI 按钮左边**（`[⚖ 非致命][🤖 AI 队友][‖ 菜单]`）；客机隐藏（战斗在房主浏览器里结算，
         客机切了也不生效——与 AI 按钮同一口径）。 */
      const readNl = () => ((st().combat) || {}).nonLethal === true;
      const nlText = v => (v ? '⚖ 非致命：开' : '⚖ 非致命：关');
      const flipNl = () => {
        const next = !readNl();
        const s2 = st(); s2.combat = s2.combat || {}; s2.combat.nonLethal = next;
        if (OD.store && OD.store.saveSettings) OD.store.saveSettings(s2);
        try {
          const el = document.getElementById('btnGameNonLethal');
          if (el) { el.textContent = nlText(next); if (el.classList && el.classList.toggle) el.classList.toggle('on', next); }
        } catch (e) { /* ignore */ }
        OD.ui.toast(next ? '非致命已开启（全队）：人类 NPC 只会被打晕，不会被打死'
          : '非致命已关闭：恢复致命', next ? 'ok' : 'warn');
      };
      let nb = document.getElementById('btnGameNonLethal');
      if (!nb) {
        nb = document.createElement('button');
        nb.className = 'pvbtn';
        nb.id = 'btnGameNonLethal';
        nb.onclick = flipNl;
      }
      /* 位置与 AI 按钮同款**无条件校准**（`insertBefore` 对已在容器内的节点就是"移动"，幂等）：
         目标 = 紧挨 AI 按钮左边；AI 按钮不在容器里就回落到「菜单」左边。 */
      try {
        place(nb, anchor(['btnGameAiAuto', 'btnGamePause']));
      } catch (e) {
        try { console.warn('[非致命按钮] 定位失败（已忽略，不影响其它流程）', e); } catch (e2) { /* ignore */ }
      }
      /* 2026-10-03 用户复测第 9/11 项（「【🤖 召唤物】按钮没暴露在冒险界面」）+ 新报第 2 项：
         「把召唤物自动也暴露在冒险界面，放【⚖ 非致命：关】旁边。注意客机虽然没有【🤖 AI 队友：自动】按钮，
          但是应该有【⚖ 非致命：关】和【召唤物自动】」
         ⇒ 三颗按钮的可见性：**召唤物 / 非致命 = 房主与客机都显示**（非致命客机原来也是隐藏的，按用户新口径放开）；
            **AI 队友 = 仍然仅房主**（战斗在房主浏览器里结算）。
         状态真源与战斗内那颗完全同一个：`settings.combat.autoSummon[玩家名]`（按玩家名分旗、各控各家），
         房主/单机 key = 自己的名字（无房间时 'host'，与 battle.js 的 summonBtnKey 同口径）。 */
      nb.style.display = '';   // 2026-10-03：客机也显示（原来与 AI 按钮同款隐藏）
      if (nb.classList && nb.classList.toggle) nb.classList.toggle('on', readNl());
      nb.title = '非致命（团队开关）：开启后人类 NPC 被打到 0 血只是**濒死**（HP 1），不会死；' +
        '怪物照常致死。战斗里也能随时切，两边同步。';
      nb.textContent = nlText(readNl());

      const summonKey = () => ((OD.net && OD.net.me && OD.net.me.name) || 'host');
      const readAs = () => {
        const b = OD.battle;
        if (b && typeof b.autoSummonPrefs === 'function') return !!b.autoSummonPrefs()[summonKey()];
        const o = ((((st().combat) || {}).autoSummon) || {});
        return !!o[summonKey()];
      };
      const asText = v => (v ? '🤖 召唤物：自动' : '🤖 召唤物：手动');
      const flipAs = () => {
        const key = summonKey(), next = !readAs();
        const b = OD.battle;
        if (b && typeof b.pushSummonPref === 'function') b.pushSummonPref(key, next);
        else {
          const s2 = st(); s2.combat = s2.combat || {}; s2.combat.autoSummon = s2.combat.autoSummon || {};
          s2.combat.autoSummon[key] = next;
          if (OD.store && OD.store.saveSettings) OD.store.saveSettings(s2);
        }
        try {
          const el = document.getElementById('btnGameSummonAuto');
          if (el) { el.textContent = asText(next); if (el.classList && el.classList.toggle) el.classList.toggle('on', next); }
        } catch (e) { /* ignore */ }
        OD.ui.toast(next ? '你的召唤物自动行动已开启（与敌人 AI 一致）' : '你的召唤物交回手动控制', next ? 'ok' : 'warn');
      };
      let sb = document.getElementById('btnGameSummonAuto');
      if (!sb) {
        sb = document.createElement('button');
        sb.className = 'pvbtn';
        sb.id = 'btnGameSummonAuto';
        sb.onclick = flipAs;
      }
      try {
        place(sb, anchor(['btnGameNonLethal', 'btnGameAiAuto', 'btnGamePause']));
      } catch (e) {
        try { console.warn('[召唤物按钮] 定位失败（已忽略，不影响其它流程）', e); } catch (e2) { /* ignore */ }
      }
      sb.style.display = '';   // 房主 + 客机都显示（用户第 2 项）
      if (sb.classList && sb.classList.toggle) sb.classList.toggle('on', readAs());
      sb.title = '你的召唤物在自己的回合是否自动行动（各控各家，按玩家名分开记）——战斗里也能切，两边同步';
      sb.textContent = asText(readAs());

      /* 2026-10-06 真机⑮（用户：「我记得荒野形态不会过期，所以可以一直变，顺便给冒险界面加一个
          **可以随时解除的按钮**」）——形态**不过期**，所以战斗外必须有解除入口：
         战斗内 = 技能条的「复原形态」（附赠动作）；这里 = **免费、随时**。
         只在"自己的角色正处于野兽形态"（formBackup）时显示。 */
      const wildKey = () => ((OD.net && OD.net.me && OD.net.me.name) || 'host');
      const formedOfMine = () => {
        const s2 = OD.session.get();
        const k = wildKey();
        return (((s2 && s2.party) || []).filter(x => (x.owner || 'host') === k).filter(x => x.formBackup)[0]) || null;
      };
      const formed = formedOfMine();
      let fb = document.getElementById('btnGameWildOff');
      if (!fb) {
        fb = document.createElement('button');
        fb.className = 'pvbtn';
        fb.id = 'btnGameWildOff';
        fb.onclick = () => {
          const t2 = formedOfMine();
          if (!t2) return;
          /* 2026-10-06 联机加固：**战斗外**的形态数据在房主那份（客机只是镜像）⇒ 客机点了会被房主快照冲回来。
             战斗内没问题（走 battle-op 的 wildoff，房主权威执行）。 */
          if (OD.net && OD.net.roomId && OD.net.isHost && !OD.net.isHost() &&
              !(OD.battle && OD.battle.getB && OD.battle.getB())) {
            OD.ui.toast('联机时请在战斗中用技能条的「复原形态」，或让房主点这颗按钮解除', 'warn');
            return;
          }
          OD.battle.wildShapeOff(t2, { free: true });   // 战斗外免费复原（战斗内那颗走附赠动作）
          try { OD.session.save(); } catch (e2) { /* ignore */ }
          OD.ui.toast('🐾 ' + t2.name + ' 已解除变身', 'ok');
          try { fb.style.display = 'none'; } catch (e2) { /* ignore */ }
        };
      }
      try { place(fb, anchor(['btnGameSummonAuto', 'btnGameNonLethal', 'btnGameAiAuto', 'btnGamePause'])); }
      catch (e2) { try { console.warn('[解除变身按钮] 定位失败（已忽略）', e2); } catch (e3) { /* ignore */ } }
      fb.style.display = formed ? '' : 'none';
      fb.title = '解除荒野形态（变身不过期：战斗内也可用技能条的「复原形态」= 附赠动作；这里是免费、随时）';
      fb.textContent = '🐾 解除变身';
    }
  }
  /** 2026-11-21：只预热本书 monsterPool / 遭遇里真正用到的正文块，避免全库 body 首屏卡死。 */
  function prefetchBookMonsters(s) {
    if (!OD.prefetchMonsters) return;
    const ids = [];
    try {
      const camp = s && s.campaignId && OD.store.findCampaign(s.campaignId);
      const add = id => { if (id && ids.indexOf(id) < 0) ids.push(id); };
      (camp && camp.monsterPool || []).forEach(add);
      (camp && camp.encounterSets || []).forEach(set => {
        try { (OD.encounterSetSpecs(set) || []).forEach(x => add(x.type)); } catch (e) {}
      });
      (camp && camp.encounters || []).forEach(e => (e.enemies || []).forEach(x => add(x.type || x)));
      (s && s.campaignInfo && s.campaignInfo.monsterPool || []).forEach(add);
      (s && s.campaignInfo && s.campaignInfo.encounters || []).forEach(e => (e.enemies || []).forEach(x => add(x.type || x)));
    } catch (e) {}
    if (!ids.length) return;
    OD.prefetchMonsters(ids).then(function () {
      try { if (OD.router.current === 'game') { renderSide(); renderHeaderInfo(OD.session.get()); } } catch (e) {}
    }).catch(function () {});
  }

  /** 客机进场（game.start 广播后）：镜像会话（mpApplySnapshot 已建）——面板与房主完全一致 */
  function mpShow() {
    subscribeNet();   // 客机在 show() 的房主分支之前返回——订阅必须在这里注册
    npcSel = null;
    Object.keys(npcChatTimers).forEach(clearNpcPending);
    // 2026-09-14 修（用户真机：客机永远显示「剧本：多人团 / 世界： · 0 人」）：原来这里按 `mpSnapshot`
    // 渲染占位值，**中途加入**的客机走的是 snapshot 广播（mpApplySnapshot）而不是 game.start，
    // `mpSnapshot` 恒为 null ⇒ 既不显示真信息、下面那句 `if (mpSnapshot) renderSide()` 也被跳过 ⇒
    // header 停在占位值再没更新过。现在统一走 renderHeaderInfo（快照到达后会再调一次）。
    renderHeaderInfo(OD.session.get());
    closeConsole();   // 客机无控制台（~ 键已被 toggleConsole 拦截）
    $('chatText').oninput = null;
    $('chatText').onblur = null;
    renderGenerating();   // 生成锁状态恢复（gen.started 可能早于进场到达）
    renderTabs();
    renderChat();
    try { if (OD.artSurface && OD.artSurface.restore) OD.artSurface.restore(OD.session.get()); } catch (e) {}
    if (mpSnapshot) renderSide();   // 快照未到（房主 400ms 后广播）：内容等 snapshot 事件渲染（镜像未建时渲染会崩）
    renderStageBar();
    OD.router.show('game');
  }

  function show() {
    if (mpIsGuest()) { mpShow(); return; }
    subscribeNet();
    const s = OD.session.get();
    if (!s) return;
    npcSel = null;   // 重新进入游戏：重置 NPC 选中（待回复定时器一并清除）
    Object.keys(npcChatTimers).forEach(clearNpcPending);
    renderHeaderInfo(s);
    // 作弊指令提示列表（2026-08-23）：cheat 1 时随输入实时搜索；失焦静默关闭（点击列表项用 mousedown 保焦）
    // 2026-08-29 指令提示移入控制台（~）——聊天框纯 DM 消息，不再绑定提示
    const ci = $('consoleInput');
    if (ci) { ci.oninput = renderConsoleHint; ci.onkeydown = consoleKeydown; }
    $('chatText').onblur = null;
    renderTabs();
    renderChat();
    renderAll();
    try { if (OD.artSurface && OD.artSurface.restore) OD.artSurface.restore(s); } catch (e) {}
    OD.router.show('game');
    // 读档恢复后若无开场对话且 LLM 模式，补一条
    if (s.mode === 'llm' && !s.conversation.length) {
      const script = OD.findScript(s.script);
      s.conversation.push({ role: 'dm', text: (script && script.llm.openingLine) || '（DM）你们站在故事的开端。' });
      renderChat();
    }
  }

  /* ---------------- 聊天 ---------------- */
  function renderChat() {
    const s = OD.session.get();
    const log = $('chatLog');
    log.innerHTML = '';
    if (!s) { log.scrollTop = log.scrollHeight; return; }   // 客机无会话：消息流由广播累积
    curDmOptions = [];
    s.conversation.forEach(m => {
      if (m.role === 'sys') appendSys(m.text, m.kind);
      else appendMsg(m.role, m.text, null, null, m.options, m.art);   // 2026-09-12：重放历史时恢复建议选项；W10-06 插图
    });
    if (curDmOptions && curDmOptions.length) renderDmOptions(curDmOptions);
    log.scrollTop = log.scrollHeight;
  }
  function appendMsg(role, text, from, evtId, options, art) {
    const log = $('chatLog');
    // 2026-09-14 用户改（推翻 09-12 的"一动手就作废"）：**选项条属于"这次对话"**——
    // 玩家中途去点技能/调查/交易、甚至手打一句，都不该把它冲掉（真机痛点：想先看看背包再选，回头选项没了）。
    // 它只在**下一次合并会话请求**（doMerge / 客机 stage.status=merging）时作废——那时新一轮开始了，旧选项才真的过期。
    const div = document.createElement('div');
    div.className = 'msg ' + role;
    // 2026-08-27：npc role（NPC 聊天镜像到主聊天区，微信式时间线）+ DM narrative 支持 **加粗**（关键信息高亮）
    // 2026-08-29 用户：队友/NPC 聊天镜像消息的"你"误导（那是别人的消息）——多人显示"队伍"
    // 2026-08-30 用户：多人显示发送者名字（房主/客机都标注，单人保持"你"）
    const who = role === 'dm' ? '✦ DM' : role === 'npc' ? '💬 NPC'
      : (from ? '[' + esc(from) + ']' : (mpActive() ? '队伍' : '你'));
    div.innerHTML = '<div class="m-name">' + who + '</div>' +
      (role === 'dm' ? renderRich(esc(text)) : esc(text));
    // 2026-08-30 用户：消息撤回——自己发的、仍阻塞在待发列表的消息可撤回（从合并列表剔除，防误输入触发 DM）
    if (role === 'player' && evtId) {
      div.dataset.recallId = evtId;
      const mine = !mpActive() || (from === mpSelfName()) || (mpIsGuest() && from === (OD.net.me && OD.net.me.name));
      if (mine) {
        div.innerHTML += '<button class="recall-btn" data-recall="' + esc(evtId) + '" title="撤回（仍可撤回时有效）">↩ 撤回</button>';
        div.querySelector('[data-recall]').onclick = () => recallPendingMsg(evtId);
      }
    }
    /* W10-06：消息可带一张已生成的插图（灯箱/重新生成）；没有 art 的旧消息完全不受影响。 */
    if (art && OD.artCard) { const h = OD.artCard.html(artCardData(art)); if (h) { div.innerHTML += h; OD.artCard.bind(div); } }
    log.appendChild(div);
    // 2026-09-12 建议选项（BG3 式按钮条）：挂在产生它的那条 DM 消息下面
    /* 2026-11-21 用户真机：图片消息也是 role='dm'，但它没有 options；原来这里用空数组
       清掉上一轮 DM 的选项条 ⇒ 一生成图片，截图里的四个行动选项就没了。
       纯图片消息不得触碰选项状态；只有带 options 的 DM 文本才更新/清空。 */
    if (role === 'dm' && (!art || (options && options.length))) {
      curDmOptions = options || [];
      renderDmOptions(options);
    }
    log.scrollTop = log.scrollHeight;
  }
  /** 2026-11-21：图片消息统一解析稳定 URL（房主本地服务 / 客机缓存）。 */
  function artCardData(a) {
    a = a || {};
    if (!a.url && OD.artSurface && OD.artSurface.urlOf) {
      const u = OD.artSurface.urlOf(a);
      if (u) return Object.assign({}, a, { url: u });
    }
    return a;
  }
  /** 在聊天区追加一条“DM 图片消息”（只加卡片，不伪造叙事）。 */
  function appendArtMessage(meta, caption) {
    const s = OD.session.get();
    if (!s) return false;
    const art = { id: meta.id, campaign: meta.campaign || s.campaignId, prompt: meta.prompt || '', width: meta.width, height: meta.height };
    const dup = (s.conversation || []).some(m => m && m.art && String(m.art.id || '') === String(art.id));
    if (!dup) s.conversation.push({ role: 'dm', text: String(caption || ''), art: art });
    if (dup) return true;
    appendMsg('dm', String(caption || ''), null, null, null, art);
    /* 图片卡追加在选项条后面时，把选项条移到最底部，保持“图之后仍可继续选”。 */
    if (curDmOptions && curDmOptions.length) renderDmOptions(curDmOptions);
    return true;
  }
  /** 渲染一组建议选项按钮（挂聊天区末尾；先清旧的——只保留最新一组）。
      2026-09-12：撤回"普通选项"发出的消息时**也复用它**，把选项放回来让玩家改选（见 recallPendingMsg）。 */
  function renderDmOptions(options) {
    const log = $('chatLog');
    if (!log) return;
    // 2026-09-14：**先清再画**——包含"这一组就是空的"（新一轮 DM 没给选项时，旧的那条必须消失，
    // 否则它挂在聊天区底部，看着还像本轮的选择，点下去照样会 pick/扣钱）
    clearDmOptions();
    if (!options || !options.length) return;
    {
      const row = document.createElement('div');
      row.className = 'dm-options';
      options.forEach(o => {
        const b = document.createElement('button');
        b.className = 'pvbtn opt';
        // 2026-09-12：tag **内联**显示在选项后面（用户示例格式「…（奥秘，历史）」）——不靠悬浮才看得到
        b.textContent = o.text + (o.checks && o.checks.length ? '（' + o.checks.join('，') + '）' : '');
        // 悬浮提示：点击=选中这条（不是"填入文本框"——那个中间态 2026-09-12 已去掉）
        const cost = (o.take && o.take.length)
          ? ' · 将交出 ' + o.take.map(t => t.itemId === 'gold' ? (t.count + ' gp')
              : ((OD.findItem(t.itemId) || { name: t.itemId }).name + (t.count > 1 ? '×' + t.count : ''))).join('、')
          : '';
        /* 2026-10-20 用户第 11 条：选项**给**什么也要在悬浮提示里说清（与"将交出"对称） */
        const gain = (o.gives && o.gives.length)
          ? ' · 将获得 ' + o.gives.map(g => g.itemId === 'gold' ? (g.count + ' gp')
              : ((OD.findItem(g.itemId) || { name: g.name || g.itemId }).name + (g.count > 1 ? '×' + g.count : ''))).join('、')
          : '';
        b.title = '点击选中这条' + (o.checks && o.checks.length
          ? ' · 需「' + o.checks.join('／') + '」检定' + (o.dc ? '（DC ' + o.dc + '）' : '')
          : '（无需检定）') + cost + gain;
        b.onclick = () => {
          const inp = $('chatText');
          if (!inp || inp.disabled) return;
          // 2026-09-12 用户流程定稿：点击选项 = 提交这一选择（不再填进输入框让你再按发送）。
          // **但带代价的（take / checks）先弹确认面板**——把"要付出什么"摆清楚、可随时 ✕ 掉放弃；
          // 没有代价的普通选项照旧点了就发（免得每句对话都多点一次）。
          const pick = { text: o.text, checks: o.checks || [], dc: o.dc || 0 };
          const hasTake = !!(o.take && o.take.length);
          const hasGive = !!(o.gives && o.gives.length);
          const go = () => {
            /* 2026-09-26 用户第 6 项：**无关紧要的选项（无检定/无 take）也要真的消失**——
               以前只 `clearDmOptions()`（抹 DOM），`renderChat` 一重放就又把选项画回来。
               现在把消费写进会话记录，撤回时再放回。 */
            const consumedOpts = consumeDmOptions();
            clearDmOptions();   // 选中即消费：这组选项已被选走（撤回这条消息时 restoreDmOptions 放回来改选）
            // 2026-09-14 客机：钱物**不在本地扣**——挂给 send() 一并送房主，由房主在权威会话上扣（撤回也由房主退）。
            // 原实现只做客机本地记账 → 房主侧根本不知道这笔钱出去了（同一份队伍背包两本账）。
            const appliedTake = (hasTake && !mpIsGuest()) ? applyTake(o.take) : null;   // 扣在 send **之前**——玩家当场看到钱包变化
            /* 2026-10-20 用户第 11 条：给的也和扣的同一时机（点了才发；客机由房主权威发放）。 */
            const appliedGive = (hasGive && !mpIsGuest()) ? applyGives(o.gives) : null;
            pendingTake = (hasTake && mpIsGuest()) ? o.take : null;
            pendingGive = (hasGive && mpIsGuest()) ? o.gives : null;
            inp.value = o.text;
            pendingPick = pick;
            const sentId = send();   // 复用发送链路：登记事件（含 pick）+ 本机回显 + 多人广播
            // 撤回这条消息 = 完整撤销（用户反馈②）：钱物按**实际扣下的清单**退回，无检定的选项条放回来改选。
            if (sentId) optPickByEvt[sentId] = { checks: pick.checks, take: appliedTake, give: appliedGive, options: consumedOpts };
            /* 没发出去（DM 生成中/输入禁用）⇒ 把选项放回，别让玩家白丢一次选择 */
            else if (consumedOpts) { restoreDmOptionsToConversation(consumedOpts); renderDmOptions(consumedOpts); }
            // 带 tag 的选项**当场掷骰**；结果与选项文本一起进合并，一并交给 DM
            if (pick.checks.length) {
              const roller = pickerOf(mpSelfName() || null);
              const chk = roller && bestCheckOf(roller, pick.checks);
              if (chk) {
                requestRollToOwner({ playerName: roller.name, stat: chk.stat, skill: chk.skill,
                  dc: pick.dc || 13, desc: pick.text, src: 'option' });   // ← 选项触发（src 只影响标题文案，行为同 DM 检定）
              }
            }
          };
          if (hasTake || hasGive || pick.checks.length) confirmOption(o, go);
          else go();
        };
        row.appendChild(b);
      });
      log.appendChild(row);
    }
    log.scrollTop = log.scrollHeight;
  }
  /** 把**最近一条 DM 消息**给过的那组选项放回来（撤回点选消息时用）。
      2026-09-12 用户设计：**选项点击即发，但消息可撤回**（pending 阶段）——撤回 = 反悔，
      所以那组选项要回来让你改选。取 curDmOptions（渲染 DM 消息时同步的那一份，见 appendMsg）：
      它随每条 DM 消息更新（含"这条没给选项"= 空数组），所以绝不会复活更早那轮的旧选项。
      也用会话扫描更稳：客机本地无会话，扫描法在客机上是死路。 */
  function restoreDmOptions() { renderDmOptions(curDmOptions); }
  /** 撤回一条"点选选项"发出的消息 = **完整撤销**（2026-09-12 用户反馈②）：
      ① 钱物退回（按 take 实际扣下的清单，见 refundTake）
      ② 无检定的选项条放回来改选（带检定的**不**放回——骰子已经掷过，放回等于允许重掷；
         但钱物照退：带检定的选项也可能带 take）。 */
  function undoOptionPick(evtId) {
    const rec = optPickByEvt[evtId];
    if (!rec) return;   // 不是点选发出的消息（手打/系统）——无事可撤
    delete optPickByEvt[evtId];
    if (rec.take && rec.take.length) refundTake(rec.take);
    if (rec.give && rec.give.length) undoGives(rec.give);   // 2026-10-20 用户第 11 条：发出去的东西随撤回收回
    /* 2026-09-26 用户第 6 项：撤回**无关紧要选项**发出的消息 = 与给钱消息同款——选项整组放回来改选 */
    if (!rec.checks || !rec.checks.length) {
      if (rec.options && rec.options.length) { restoreDmOptionsToConversation(rec.options); curDmOptions = rec.options; }
      restoreDmOptions();
    }
  }
  /** 退回 applyTake 扣下的钱物（与它严格对称——清单用 applyTake 的返回值：已按实际持有量钳过、
      拿不到的条目根本没进去，所以退多少就是扣了多少，不会凭空生钱）。 */
  function refundTake(applied) {
    const s = OD.session.get();
    if (!s || !Array.isArray(applied) || !applied.length) return 0;
    const labels = [];
    applied.forEach(t => {
      if (!t || !t.itemId || !(t.count > 0)) return;
      if (t.itemId === 'gold') OD.session.addGold(s, t.count);
      else {
        for (let i = 0; i < t.count; i++) {
          // 优先并回同 id 的堆叠（applyTake 扣堆叠时是 slot.n--），没有堆叠就放一件新的
          const stack = (s.inventory || []).find(x => x && typeof x !== 'string' && x.id === t.itemId);
          if (stack) stack.n = (stack.n || 1) + 1;
          else s.inventory.push(t.itemId);
        }
      }
      const label = t.itemId === 'gold' ? (t.count + ' gp')
        : ((OD.findItem(t.itemId) || { name: t.itemId }).name + (t.count > 1 ? ' ×' + t.count : ''));
      labels.push(label);
      // 与 applyTake 的「交出」对称记账：历史里看得到这笔钱物出去又回来（世界日志是轨迹不是权威值，
      // 权威值在 inventory/gold——此处记账只为 DM 上下文可读，不做事件溯源）
      logEvent('grant', t.itemId, t.itemId, null, { targetName: label + '（退回）', cause: '消息撤回' });
    });
    if (labels.length) {
      renderSide();
      appendSys('↩ 退回：' + esc(labels.join('、')) + '（消息已撤回）', 'ok');
    }
    return labels.length;
  }
  /** 清掉当前显示的建议选项按钮条。调用点（2026-09-14 定稿的生命周期）：
      ① 某条选项被点走（选中即消费）② 合并会话请求发出（本轮翻篇，房主 doMerge / 客机 stage.status=merging）
      ③ 新一轮 DM 消息渲染（renderDmOptions 先清再画）——**技能/调查/交易/手打消息这类暂存不再清**（用户 09-14 改） */
  function clearDmOptions() {
    const log = $('chatLog');
    if (!log || !log.children) return;
    // 注意：真实 DOM 的 children 是 HTMLCollection（无 forEach）——与 markRecalled 同一个坑，必须 Array.from；
    // 也不用 querySelectorAll（测试桩对 class 选择器只返回单个元素，不是数组）
    Array.from(log.children).forEach(el => { if (el && el.className === 'dm-options') log.removeChild(el); });
  }
  /** DM 叙事富文本：**关键信息** → <b>（2026-08-27 提示词要求 LLM 用 ** 标注关键线索） */
  function renderRich(t) {
    return t.replace(/\*\*([^*]+)\*\*/g, '<b style="color:var(--gold)">$1</b>');
  }
  function appendSys(text, kind) {
    const log = $('chatLog');
    const div = document.createElement('div');
    div.className = 'sysline ' + (kind || '');
    div.innerHTML = text;   // 2026-08-24：富文本（升级/装备等含 <b> 标签）——用户可控文本须经 esc
    /* 2026-10-20 用户第 12 条：DM「建议前往」里的区域名 = **可点**（开区域图并定位到它，
       主机/客机各自在本地绑——appendSys 广播的是 HTML，两端收到后各绑一次）。 */
    try {
      const gl = div.querySelectorAll ? div.querySelectorAll('[data-goto-region]') : [];
      Array.prototype.forEach.call(gl, el => {
        el.style.cursor = 'pointer';
        el.title = '点击打开区域图并定位到「' + (el.textContent || '') + '」';
        el.onclick = () => {
          try {
            if (OD.regionMap && OD.regionMap.openAt) OD.regionMap.openAt(el.dataset.gotoRegion);
            else if (OD.regionMap && OD.regionMap.open) { OD.regionMap.open(); OD.regionMap._centerOn && OD.regionMap._centerOn(el.dataset.gotoRegion); }
          } catch (err) { OD.ui.toast('打不开区域图：' + ((err && err.message) || err), 'warn'); }
        };
      });
    } catch (e) { /* 非浏览器/桩环境：不绑也不影响消息显示 */ }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    // 2026-08-29 多人：房主系统消息广播（客机聊天区同步显示——装备/交易/休息/升级等操作反馈）
    if (mpIsHost() && OD.net) OD.net.broadcastToRoom('msg.sys', { text, kind });
  }
  function pushMsg(role, text, from, evtId, options) {
    const s = OD.session.get();
    // 客机无会话：只渲染消息流（会话存档在房主）
    // 2026-09-12：options（DM 建议选项）只在有内容时写入——存档/快照不塞空字段
    if (s) s.conversation.push({ role, text, options: (options && options.length) ? options : undefined });
    appendMsg(role, text, from, evtId, options);   // 2026-08-30：from = 发送者名（多人显示 [名字]，单人空）；evtId = 撤回关联
  }
  /* ---------------- 2026-08-30 消息撤回：阻塞中（未合并）的消息从待发列表剔除，不再发给 DM ----------------
     发送方本地生成 evtId（消息 DOM 关联）；撤回指令：客机发房主 player.event{type:'recall'}；
     房主从 stage.pending 移除 + 广播 msg.recall（各端标记消息已撤回） */
  let msgSeq = 0;
  function nextMsgId() { return 'm' + (++msgSeq); }
  function markRecalled(evtId) {
    const log = $('chatLog');
    // 2026-08-31 修：真实 DOM 的 children 是 HTMLCollection（无 forEach）——原代码点击撤回必崩（TypeError），
    // 测试环境 DOM stub 用数组所以没暴露；Array.from 转真数组
    Array.from(log.children || []).forEach(c => {
      if (c.dataset && c.dataset.recallId === evtId) {
        c.classList.add('recalled');
        const btn = c.querySelector ? c.querySelector('[data-recall]') : null;
        if (btn) btn.remove();
        if (c.dataset) c.dataset.recalled = '1';
        c.innerHTML = (c.innerHTML || '').replace(/<button class="recall-btn".*?<\/button>/, '') + '<span class="recall-tag">（已撤回）</span>';
      }
    });
  }
  function recallPendingMsg(evtId) {
    if (mpIsGuest()) {   // 客机：本地标记 + 指令房主移除（合并列表在房主）
      // 2026-09-14：合并请求飞行中不能撤回（与房主侧同一个判据）——原实现客机照常"本地撤回成功"，
      // 房主那边默默拒绝（toast 只在房主屏幕上），玩家以为撤掉了、其实照发：**撤回提示是假的**。
      if (mpStage && mpStage.status !== 'interacting') { OD.ui.toast('消息已合并发送，无法撤回', 'warn'); return; }
      markRecalled(evtId);
      OD.net.sendToHost('player.event', { type: 'recall', evtId });
      // 2026-08-31：补明确反馈（原静默——用户不知道撤回是否生效）
      OD.ui.toast('已发送撤回指令——房主将从本轮合并中剔除', 'ok');
      undoOptionPick(evtId);   // 点选发出的消息 → 退钱物 + 放回选项（客机同样支持）
      return;
    }
    if (!stage || stage.status !== 'interacting') { OD.ui.toast('消息已合并发送，无法撤回', 'warn'); return; }
    const i = stage.pending.findIndex(e => e.id === evtId);   // 合并式请求列表 = pending 数组——按 id 找到索引剔除
    if (i < 0) { OD.ui.toast('该消息已不在待发列表（可能已合并发送）', 'warn'); return; }
    stage.pending.splice(i, 1);
    renderStageBar();
    markRecalled(evtId);
    undoOptionPick(evtId);   // 2026-09-12 用户设计：撤回点选的消息 = 反悔（退钱物 + 放回选项，见函数内注释）
    if (mpIsHost()) {
      OD.net.broadcastToRoom('stage.pending', { labels: stage.pending.filter(e => e && !e.silent).map(stageEventLabel) });   // 2026-09-24：silent 事件不占待办名额（客机同步口径一致）
      OD.net.broadcastToRoom('msg.recall', { evtId });   // 客机端同步标记
    }
    OD.ui.toast('已撤回——不会发送给 DM', 'ok');
  }

  /* ---------------- 作弊指令（2026-08-23 重构：英文小写下划线 + cheat 门控防误触 + 输入提示列表；2026-08-24 指令改名：cheat_mode → cheat / cheat_all_spells → allspells） ---------------- */
  const CHEAT_CMDS = [
    { cmd: 'comfy', desc: '查看 ComfyUI 服务/模型状态（只读，不需要 cheat）' },
    { cmd: 'cheat', param: '0|1', desc: '作弊模式开关：0 关闭（默认）/ 1 开启——开启后其余指令才生效（防误触）' },
    { cmd: 'god', param: '[0]', desc: 'god 模式：战斗中全队玩家角色 HP 不会低于 1（测试便利——换职业试玩不倒地；cheat 0 / 刷新后失效）' },
    { cmd: 'allspells', desc: '全员施法者习得本职业全部法术（0-9 环 · 不消耗法术位）' },
    /* 2026-10-09 用户第 30 条：「需要新增作弊命令：**法术位无限**」——
       与 allspells 的区别：那条是"会所有法术"，这条是"**法术位用不完**"（每回合开打前补满，
       契约位/术法点/气/卓越骰也一并补），用于长时间实测高环法术而不必反复休息。 */
    { cmd: 'spellslots', param: '[0|1]', desc: '✨ 法术位无限：1 开启（每次合并请求/战斗回合自动补满法术位+契约位+术法点+气+卓越骰）/ 0 关闭。缺省 = 1' },
    { cmd: 'gold', desc: '获得 500 金币（队伍公共资金）' },
    { cmd: 'additem', param: '物品id [数量]', desc: '获得指定 id 物品（如 additem scroll-fireball 2；未知 id 提示相近项）' },
    { cmd: 'level_up', desc: '提供到各人下一级门槛的经验——升级按钮点亮，主机/客机各点各的角色（加点/专长/法术精确选择）' },
    /* 2026-09-22 用户拍板「真机实测效率 ①」：一条指令到达任意"职业×等级"状态。
       它**不是**伪造状态——内部逐级走真实的 `openLevelUp` + 自动补全 + 确认（见 `devLevelUp`），
       所以升级链上任何一环坏了都会当场暴露（这正是我们要的）。 */
    { cmd: 'lvup', param: '<职业> <等级> [角色名]', desc: '⚡ dev 跳级：把角色重置为「某职业某等级」的纯净角色（专精/战斗风格/超魔法/祈唤/法术全部自动补全）——真机验证用，需先 end 结束战斗' },
    { cmd: 'heal_party', desc: '全体恢复至满 HP' },
    { cmd: 'short_rest', desc: '短休（掷生命骰恢复）' },
    { cmd: 'long_rest', desc: '长休（营地，消耗 4 份营地补给；随时可休）' },
    { cmd: 'chapter', param: 'up|down|<n>', desc: '章节推进（测试用）：chapter up / chapter down / chapter 3——玩家面板已不提供上下章按钮（2026-09-26 用户第 11 项），真正的推进走 DM 同意 + 本章事务全清' },
    { cmd: 'chaptertext', param: '0|1', desc: '本章原文注入开关（第 11 项折中版全量注入）：0 关闭省 token / 1 开启（只注入当前章，上限 3 万字）' },
    { cmd: 'fight', param: 'CR [组号]', desc: '遭遇骰：fight 1~9（隐式 d6 随机组）；fight 5 3 = 指定第 3 组（精确测试怪物）' },
    { cmd: 'fight_1-9', desc: '旧格式兼容：fight_1~fight_9（同 fight 1~9）' },
    /* 2026-09-26（gr153+）：用户问「能不能用 fight 直接测我建的遭遇组」——答案是**不能**（fight 走库里 CR 表/公用组，
       手建的是**剧情组**）。这条就是那个确定性的验收口。 */
    { cmd: 'ability', param: 'add|del|list <角色名> <能力> [次数]', desc: '⚡ 运行时插拔能力（剧情赐福/觉醒/任务奖励）：add 给某人加一条能力库条目（ab-* 或中文名，可带次数），del 撤销，list 看现有。进战斗即生效（免疫/豁免优势/传奇池）。' },
    { cmd: 'spawn', param: '<怪物名|id> [数量]', desc: '🧪 按名字/id 直接拉任意怪开战（模糊匹配；数量 1~12 缺省 1）——遭遇表里没有的怪（龙/吐息怪/传奇怪）靠它才能测。例：spawn 青年红龙 / spawn 巫妖 2' },
    { cmd: 'enc', param: '[序号|关键词|amb [序号]]', desc: '预设遭遇调试：enc 竖排列出全部预设遭遇（序号 = 冒险书管理页里每组前的 #N · 含 id/敌怪/⏳章节门控/✗没物化）；enc 3 或 enc 关键词 = 直接开打那一场（与 DM 触发同一入口，章节门控照旧）。enc amb = 列**非剧情遭遇**（#A1…，随时可打、不推进剧情），enc amb 3 直接开打' },
    { cmd: 'newworld', param: 'region|entry <名字> [; 描述] [; 居民]', desc: '运行时创作通道冒烟：直接造一个地点/线索（走与 DM 请求**同一条链**：配额/幂等/系统消息一致，不依赖 LLM 发挥）' },
    /* 2026-10-04 用户：缩放后"头像错位"查不出来 ⇒ 给一个**打印真实数字**的自检口（不需要 cheat）。
       它把"逻辑位置 / 格子 / 样式像素 / 镜头格距 / 视口尺寸 / 视觉中心"一次打全，
       任何"看到的位置"与"算出来的位置"不一致，都能在这几行里对出来。 */
    { cmd: 'pos', param: '[角色名|all]', desc: '📍 单位定位自检：打印逻辑坐标 / 所在格 / 头像样式像素 / 镜头格距 / 视口尺寸 / 视觉中心（pos = 当前行动者；pos all = 全场；pos 名字 = 模糊匹配）。用于排查"缩放后头像错位"' },
    { cmd: 'i5', desc: '🔎 存档·战斗自检（**无需 cheat**）：① 当前战斗状态 ② 现在保存会不会带上战斗现场 ③ 10 个槽位/自动档/联机档各有没有战斗现场 ④ 谁能开战（逐人 hp/state/能否战）+ 拒绝原因 ⑤ 最近 [I5] 存档/读档追踪记录——排查「存了档但读档没恢复战斗」「倒地还能开战」时敲它，把输出贴回来' },
    /* 2026-10-14 用户真机 N1：「你可以专门加一个作弊指令 escape 来直接成功逃离吗？」
       ⚠ 与 `end`（胜利结算）是一对：escape = **撤退结算**（不结算战利品/经验/不解锁遭遇）。 */
    { cmd: 'escape', desc: '🏃 直接成功逃离当前战斗（不掷骰、不结算战利品/经验）——与作弊战斗 fight/spawn 的撤离一样**不进 DM 合并队列**' },
    { cmd: 'end', desc: '立即结束当前战斗（胜利结算：倒地队友扶起 1 HP、死亡敌人不再出现）——战斗中随时可用，无需 cheat' },
    { cmd: 'quit', desc: '返回主菜单（战斗/冒险皆可：放弃当前进度，无结算；多人房主退出会关房全员回主菜单）——随时可用，无需 cheat' }
  ];
  /* ⚠ 2026-10-10 片 5：参数上限从 3 提到 4 —— `ability add 角色名 能力 次数` 是 4 个。
   参数不够时整条指令**不匹配** ⇒ 会被当聊天内容发给 DM（用户踩过 `enc 侧2` 那次，同一种形态）。
   注意：仍是**整串锚定**匹配（聊天句子不会误命中指令）。 */
const CHEAT_CMD_RE = /^([a-z_0-9]+)(?:\s+(\S+)(?:\s+(\S+)(?:\s+(\S+)(?:\s+(\S+))?)?)?)?$/i;   // 指令 + 最多四个参数（fight 5 3 = CR + 组号，2026-08-25；lvup 职业 等级 角色名，2026-09-22）。2026-09-26（gr156）加 `i`：`CHEAT 1` 也认（指令名统一 toLowerCase 后再比对）

  /** 2026-09-14 世界内容创作通道的**冒烟入口**（控制台 `newworld`）：
      刻意走与 DM 请求**同一条链**（nwAllow → NW_CREATE → nwCommit），所以它验的就是真链路——
      配额/幂等/系统消息/落库/快照全部一致，只是请求来源从 LLM 换成手打。
      语法（`;` 分隔的额外字段都可省）：
        newworld region 北境哨塔 ; 灰石残塔，塔顶挂着风铃 ; 守塔人
        newworld entry  格里芬的欠条 ; 一张被雨水泡皱的借据
        newworld quest     找回失踪的商队 ; 去北门打听最后见过商队的人
        newworld questItem 羊皮纸 ; 边角烧焦（须写物品库里真实存在的物品名）
        newworld npc       守塔人 ; 独眼，不爱说话（异步生成，无同步返回值） */
  function handleNewWorldCmd(text) {
    const s = OD.session.get();
    if (!s || !s.campaignId) { appendSys('⚠ 未在冒险中——newworld 只对进行中的冒险生效', 'warn'); return true; }
    if (s.cheatMode !== 1) { appendSys('⚠ 作弊模式未开启——输入 cheat 1 开启后，作弊指令才生效（防误触）', 'warn'); return true; }
    const km = text.match(/^newworld\s+(\S+)\s*([\s\S]*)$/);
    const kind = km ? km[1].toLowerCase() : '';
    const fields = (km ? km[2] : '').split(';').map(x => x.trim());
    const k = OD.NW_KIND[kind];
    if (!k || !NW_CREATE[kind]) {
      appendSys('用法：newworld ' + Object.keys(OD.NW_KIND).filter(x => NW_CREATE[x]).join(' | ') +
        ' <名字> [; 描述] [; 居民身份]\n例：newworld region 北境哨塔 ; 灰石残塔，塔顶挂着风铃 ; 守塔人\n' +
        '　　newworld entry 格里芬的欠条 ; 一张被雨水泡皱的借据\n' +
        '　　newworld quest 找回失踪的商队 ; 去北门打听最后见过商队的人\n' +
        '　　newworld questItem 羊皮纸 ; 边角烧焦（须写物品库里真实存在的物品名）\n' +
        '　　newworld npc 守塔人 ; 独眼，不爱说话', 'warn');
      return true;
    }
    const nm = fields[0] || '';
    if (!nm) { appendSys('⚠ newworld 需要一个名字，如：newworld ' + kind + ' 北境哨塔', 'warn'); return true; }
    if (!nwAllow(s, kind)) { appendSys('⚠ 未创建：' + k.cn + ' 已达每场配额（上限 ' + k.limit + '）', 'warn'); return true; }
    // 2026-09-15：六类字段各不相同（quest 要 title、npc 要 role、questItem 要真物品名）——统一映射，
    // 否则新加的三类在控制台里永远"未创建"且看不出原因
    const req = kind === 'region'
      ? { name: nm, desc: fields[1] || '（控制台冒烟生成的地点）', residents: fields[2] ? [{ role: fields[2] }] : [] }
      : kind === 'quest'
        ? { title: nm, main: false, steps: fields[1] ? [{ desc: fields[1] }] : [] }
        : kind === 'npc'
          ? { role: nm, hint: fields[1] || '' }
          : kind === 'questItem'
            ? { name: nm, desc: fields[1] || '' }
            : { name: nm, content: fields[1] || '（控制台冒烟生成的线索内容）' };
    const made = NW_CREATE[kind](s, req);
    // ⚠ npc 是**异步 fire-and-forget**（恒返回 null，见 nwCreateNpc）——不能当失败报；
    //   其余 kind 以返回值为准（null = 同名重复 / 正文为空 / questItem 绑不到真物品）
    if (!made && kind !== 'npc') {
      appendSys('⚠ 未创建（同名重复 / 名字或正文为空' + (kind === 'questItem' ? ' / 物品库里没有这个真物品' : '') + '）', 'warn');
    }
    return true;
  }
  /** 2026-09-26 用户第 11 项：章节推进的**控制台入口**（测试用）。
      玩家面板已删掉上下章按钮；真正的推进口径 = 「DM 同意 + 本章事务全清」
      （见 `OD.chapterAdvanceReady` 与 `applyDmResponse` 的 chapterAdvance 分支）——
      控制台这条是**测试用强制推进**（会如实提示剧情门槛是否满足）。 */
  function devChapterCmd(s, arg) {
    const book = (OD.store.findBook) ? OD.store.findBook(s.worldbook || s.script) : null;
    const chs = OD.chaptersOf(book);
    if (!chs.length) { appendSys('⚠ 本书没有章节表——chapter 指令无效', 'warn'); return true; }
    const cur = OD.sessionChapter(s);
    const max = Math.max.apply(null, chs.map(c => (c && c.index) || 0)) || chs.length;
    const a = String(arg == null ? '' : arg).toLowerCase();
    let to = null;
    if (a === 'up') to = Math.min(max, cur + 1);
    else if (a === 'down') to = Math.max(1, cur - 1);
    else if (/^\d+$/.test(a)) to = Math.max(1, Math.min(max, parseInt(a, 10)));
    if (to == null) { appendSys('用法：chapter up / chapter down / chapter <n>（当前第 ' + cur + ' 章，共 ' + max + ' 章）', 'warn'); return true; }
    if (to === cur) { appendSys('已经是第 ' + cur + ' 章（边界）', 'warn'); return true; }
    OD.session.setChapter(to);
    if (OD.session.loadChapterText) OD.session.loadChapterText(s);   // 2026-09-26 第 11 项：换章即换源文本
    const ready = OD.chapterAdvanceReady ? OD.chapterAdvanceReady(s, OD.store.findCampaign(s.campaignId)) : null;
    appendSys('📖 [dev] 章节 ' + cur + ' → ' + to + '（控制台强制推进' +
      (ready && !ready.ready ? '；⚠ 剧情门槛未满足：' + ready.reason : '') + '）', 'item');
    renderSide();
    return true;
  }

  /** 2026-09-26（gr154 起，gr155 按用户真机反馈重做）：预设遭遇的**控制台调试口**。
      为什么需要它：`fight` 用的是**库里那套 CR 遭遇表**（或本书的**公用**组 `kind:'public'`），
      **不是**冒险书里手动建的**剧情**组（`kind:'story'`，带章节/区域）——所以 `fight 5 3` 永远打不到你手建的那组。
      剧情组会按 id 物化成 `es-*` 预设遭遇（`OD.allEncounters` 可见）——这条指令就是按 id 精确开打它。
      刻意复用 `triggerEncounter`（**唯一开战入口**）⇒ 章节/季节门控、连点防护、日志/横幅口径全部一致。
      ⚠ gr155 修（用户真机四条）：
        ① 清单原来用 `<br>` 拼，而 `.sysline` 是 `inline-flex` ⇒ `<br>` 在 flex 里**不换行**，整份清单被铺成一行，
           又因 `align-self:center` 溢出部分**左右两端一起被裁**（序号就在左边）⇒ 用户"看不到序号"。
           现在用块级变体 `.blockline` + 每行一个 `<div class="enc-row">`。
        ② 序号**与管理页「⚔ 剧情遭遇组」的 `#N` 同一套**（都按 `OD.encounterSetsOf(book)` 里剧情/公用的顺序）⇒ 管理页 `#3` = 游戏内 `enc 3`。
        ③ 物化失败的组**不再静默消失**（旧版只列已经变成 `es-*` 的那些）⇒ 照列，标 `✗ 没物化成遭遇` + 列出认不出的怪名。
        ④ 关键词没命中时**自诊断**：打出当前读到的书（名/id）、书里 encounterSets 清单、档案快照条数——
           "是不是没点保存""是不是读的不是你在管理页编辑的那本书"一眼可见。 */
  function devEncounterCmd(s, arg) {
    const campaign = OD.store.findCampaign(s.campaignId);
    const book = OD.liveBookOf(s);
    const allSets = OD.encounterSetsOf(book);
    /* 2026-10-19：剧情组与**非剧情遭遇**（kind:'ambient'）分开编号——
       剧情仍按整份列表里的剧情/公用顺序 #1…（老口径不变）；非剧情单独 #A1…，命令 `enc amb 3`。 */
    const sets = allSets.filter(st => !st || st.kind !== 'ambient');
    const ambSets = allSets.filter(st => st && st.kind === 'ambient');
    const all = (OD.allEncounters(s, campaign) || []).filter(e => e && e.id);
    const ambEncs = (OD.ambientEncounters ? (OD.ambientEncounters(s, campaign) || []) : []).filter(e => e && e.id);
    const ambIdOf = st => 'amb-' + String((st && st.id) || '').replace(/^(es-|amb-)/, '');
    const bySet = {}, ambById = {};
    all.forEach(e => { const id = String(e.id); if (id.indexOf('es-') === 0) bySet[id.slice(3)] = e; });
    ambEncs.forEach(e => { ambById[String(e.id)] = e; });
    const seen = {};
    const rows = [];
    sets.forEach(st => {
      if (!st || !st.id) return;
      seen[st.id] = 1;
      rows.push({ label: st.label || st.id, id: 'es-' + st.id, enc: bySet[st.id] || null, set: st });
    });
    all.forEach(e => {
      const id = String(e.id);
      const sid = id.indexOf('es-') === 0 ? id.slice(3) : '';
      if (sid && seen[sid]) return;   // 书里那一节已经列过
      rows.push({ label: e.label || e.id, id: id, enc: e, set: null });
    });
    const ambRows = ambSets.map(st => {
      const id = ambIdOf(st);
      return { label: st.label || st.id, id: id, enc: ambById[id] || null, set: st };
    });
    const bookName = (book && (book.name || book.id)) || '（没读到书）';
    if (!rows.length && !ambRows.length) {
      appendSys('⚠ 没有任何遭遇——本书《' + esc(bookName) + '》encounterSets = ' + allSets.length + ' 组，档案遭遇 0 条。' +
        (book ? '（遭遇组还没保存进书里？见冒险书管理 → 配比区「⚔ 剧情遭遇组 / 🎲 非剧情遭遇」）'
          : '（当前会话找不到对应的书：`s.worldbook`/`s.script` 指的可能不是你在管理页编辑的那本）'), 'warn blockline');
      return true;
    }
    const ch = OD.sessionChapter(s), se = OD.sessionSeason(s);
    const gateOf = enc => {
      if (enc && enc.ambient) return '';   // 非剧情遭遇：无章节/季节门控
      const ent = (enc.chapters && enc.chapters.length) || enc.season
        ? { chapters: enc.chapters || [], season: enc.season || '', type: 'monster' } : null;
      if (!ent) return '';
      return OD.entryGate(ent, ch, se) ? '' : ' <b>⏳第' + ((ent.chapters || [])[0] || '?') + '章' + (ent.season ? '/' + esc(ent.season) : '') + '（当前打不了）</b>';
    };
    const unknownOf = st => ((st && st.enemies) || [])
      .map(e => (e && (e.type != null ? e.type : e.id)) || '')
      .filter(t => t && !OD.resolveMonsterRef(t));
    const rowHtml = (r, i, amb) => {
      const st = r.set;
      const meta = r.enc
        ? ((r.enc.enemies || []).map(e => esc(e.type) + '×' + e.count).join('、') || '（无怪）') + gateOf(r.enc)
        : '<b>✗ 没物化成遭遇</b>' + (st ? '（认不出的怪名：' + esc(unknownOf(st).join('、') || 'enemies 为空') + '）' : '');
      const tag = st ? (' <span style="opacity:.6">' + (amb ? '非剧情' : (st.kind === 'public' ? '公用组' : '剧情组')) +
        (amb ? (st.region ? ' · ' + esc(st.region) : ' · 任何地方') : (st.chapter ? ' · 第' + st.chapter + '章' : '') + (st.region ? ' · ' + esc(st.region) : '')) + '</span>') : '';
      return '<div class="enc-row"><span class="enc-num">' + (amb ? 'A' : '') + (i + 1) + '.</span> ' + esc(r.label) +
        ' <span style="opacity:.6">[' + esc(r.id) + (r.enc && r.enc.level != null ? ' Lv' + r.enc.level : '') + ']</span>' +
        tag + ' — ' + meta + '</div>';
    };
    const head = '🎲 预设遭遇 · 书《' + esc(bookName) + '》' + (book ? '『' + esc(book.id || '') + '』' : '') +
      ' · 剧情组 ' + sets.length + ' / 档案遭遇 ' + all.length + ' / 非剧情 ' + ambSets.length + ' · 当前第 ' + ch + ' 章' + (se ? '（' + esc(se) + ' 季）' : '');
    const ambHead = '🎲 非剧情遭遇（随时可打；不推进剧情/不解锁区域）· 书《' + esc(bookName) + '》· ' + ambSets.length + ' 场';
    const a = String(arg == null ? '' : arg).trim();
    const listAmb = () => appendSys(ambHead + '<br><span style="opacity:.75">enc amb &lt;序号&gt; 直接开打</span>' +
      (ambRows.length ? ambRows.map((r, i) => rowHtml(r, i, true)).join('') : '<div>（没有非剧情遭遇——到冒险书管理 →「🎲 非剧情遭遇」生成或手加）</div>'), 'item blockline');
    if (!a) {
      appendSys(head + '<br><span style="opacity:.75">enc &lt;序号&gt; 直接开打（序号 = 冒险书管理页里每组前面的 #N）' +
        (ambRows.length ? '；非剧情遭遇用 enc amb 查看' : '') + '</span>' +
        rows.slice(0, 60).map((r, i) => rowHtml(r, i, false)).join('') +
        (rows.length > 60 ? '<div>…共 ' + rows.length + ' 条</div>' : ''), 'item blockline');
      if (!rows.length && ambRows.length) listAmb();
      return true;
    }
    if (/^(amb|ambient|a)$/i.test(a)) { listAmb(); return true; }
    const am = a.match(/^(?:amb|ambient|a)\s*(\d+)$/i);
    if (am) {
      const hitA = ambRows[Number(am[1]) - 1] || null;
      if (!hitA) { appendSys('⚠ 没有第 ' + esc(am[1]) + ' 场非剧情遭遇（共 ' + ambRows.length + ' 场）', 'warn blockline'); listAmb(); return true; }
      if (!hitA.enc) {
        appendSys('⚠ 「' + esc(hitA.label) + '」在书里，但**没能物化成遭遇**：怪名认不出（' +
          esc(unknownOf(hitA.set).join('、') || 'enemies 为空') + '）⇒ 先把这组的怪物名改对再试', 'warn blockline');
        return true;
      }
      triggerEncounter(hitA.enc.id);
      return true;
    }
    let hit = null;
    if (/^\d+$/.test(a)) hit = rows[(+a) - 1] || null;
    else {
      const k = a.toLowerCase();
      const matchRow = arr => arr.filter(r => r.id.toLowerCase().indexOf(k) !== -1 || String(r.label).toLowerCase().indexOf(k) !== -1);
      let ms = matchRow(rows);
      if (!ms.length) {
        const ma = matchRow(ambRows);
        if (ma.length === 1) { triggerEncounter(ma[0].enc ? ma[0].enc.id : ma[0].id); return true; }
        if (ma.length > 1) {
          appendSys('「' + esc(a) + '」匹配到 ' + ma.length + ' 场非剧情遭遇：' + ma.slice(0, 12).map((r, i) => rowHtml(r, i, true)).join('') +
            '<div style="opacity:.75">用 enc amb &lt;序号&gt; 精确指定</div>', 'warn blockline');
          return true;
        }
      }
      if (ms.length === 1) hit = ms[0];
      else if (ms.length > 1) {
        appendSys('「' + esc(a) + '」匹配到 ' + ms.length + ' 条：' + ms.slice(0, 12).map((r, i) => rowHtml(r, i, false)).join('') +
          '<div style="opacity:.75">用 enc &lt;序号&gt; 精确指定</div>', 'warn blockline');
        return true;
      }
    }
    if (!hit) {
      appendSys('⚠ 没找到「' + esc(a) + '」。' + head +
        '<br>本书剧情遭遇组（' + sets.length + '）：' + (sets.length
          ? sets.map((st, i) => (i + 1) + '. ' + esc(st.label || st.id)).join('；')
          : '（空——遭遇组还没保存进书里？）') +
        (ambSets.length ? '<br>非剧情遭遇（' + ambSets.length + '）：' + ambSets.map((st, i) => 'A' + (i + 1) + '. ' + esc(st.label || st.id)).join('；') : '') +
        (all.length ? '<br>档案遭遇（' + all.length + '）：' + all.slice(0, 20).map(e => esc(String(e.id))).join('、') : '') +
        '<br>⚠ 名字带中文时先输入一次 enc 看清单里到底叫什么（标签会被截到 24 字）。', 'warn blockline');
      return true;
    }
    if (!hit.enc) {
      appendSys('⚠ 「' + esc(hit.label) + '」在书里，但**没能物化成遭遇**：怪名认不出（' +
        esc(unknownOf(hit.set).join('、') || 'enemies 为空') + '）⇒ 先把这组的怪物名改对再试', 'warn blockline');
      return true;
    }
    triggerEncounter(hit.enc.id);
    return true;
  }

  /** 命令分发：返回 true = 已作为指令处理（不再走 DM 关键词）；返回 null = 非指令格式（剧情关键词走 DM） */
  /**
   * 📍 单位定位自检（2026-10-04 用户真机："缩放后头像错位，说不清哪儿不对"）——
   * 控制台 `pos [角色名|all]`，把**所有相关数字**一次打全（在 ~ 控制台和聊天区都能看到）：
   *   · 逻辑位置（战斗单位 x/y，px）与由它反推的**格坐标**；
   *   · 头像 DOM 的 left/top/width/height/margin（样式像素）；
   *   · 镜头：格距 CELL、缩放百分比、舞台宽高、容器可视宽高与滚动位置；
   *   · **视觉中心**（由样式算出）与"按逻辑位置算出来的中心"的差——不为 0 就是错位，数字直接指出差多少。
   * 不需要 cheat 门控（纯只读打印，排查用）。
   */
  function posCmd(arg) {
    const b = OD.battle;
    const core = b && b.getCore ? b.getCore() : null;
    const B = b && b.getB ? b.getB() : null;
    if (!core || !B) { appendSys('⚠ pos：只在战斗中有用（当前没有战斗单位）', 'warn'); return true; }
    const CELL = b.getCell ? b.getCell() : 0;
    const stage = document.getElementById('battleStage');
    const field = document.getElementById('battleField');
    const stageEl = stage && stage.querySelector ? stage : null;
    const r2 = v => Math.round(v * 100) / 100;
    const cellOf = v => Math.round((v - CELL / 2) / CELL);   // 与寻路同口径：像素 → 格
    /** 格左上角（像素）→ 屏幕坐标（getBoundingClientRect）——四角对照用：
        "格子的角在哪"与"头像在哪"都用同一套换算，错位时一眼看出是整体平移还是缩放。 */
    const scr = (gx, gy) => {
      const x = gx * CELL, y = gy * CELL;
      const el = stageEl || (field && field.querySelector ? field.querySelector('#battleStage') : null);
      if (!el || !el.getBoundingClientRect) return 'px(' + x + ',' + y + ')';
      const r = el.getBoundingClientRect();
      return 'px(' + x + ',' + y + ')→屏(' + r2(r.left + x) + ',' + r2(r.top + y) + ')';
    };
    const line = (u) => {
      const el = stageEl ? stageEl.querySelector('.token[data-uid="' + u.id + '"]') : null;
      const st = (el && el.style) || {};
      const num = s => parseFloat(s) || 0;
      const w = num(st.width), h = num(st.height);
      const ml = num(st.marginLeft), mt = num(st.marginTop);
      const vx = num(st.left) + ml + w / 2;   // 视觉中心（left + 负 margin + 半宽）
      const vy = num(st.top) + mt + h / 2;
      const out = [];
      out.push('【' + u.name + '】' + (u.isPlayer ? '我方' : '敌方') + (u.isDown ? '·倒地' : u.isDead ? '·死亡' : ''));
      out.push('  逻辑  x=' + r2(u.x) + ' y=' + r2(u.y) + ' px　→ 格(' + cellOf(u.x) + ',' + cellOf(u.y) + ')');
      out.push('  头像  ' + (el ? ('left=' + (st.left || '—') + ' top=' + (st.top || '—') + ' ' + (st.width || '—') + '×' + (st.height || '—') + ' margin=' + (st.margin || '—')) : '⚠ 战场上找不到这个头像元素！'));
      out.push('  视觉中心 x=' + r2(vx) + ' y=' + r2(vy) + '　与逻辑中心差 dx=' + r2(vx - u.x) + ' dy=' + r2(vy - u.y) + (el ? '' : '（无元素）'));
      out.push('  比例  头像宽/格距 = ' + (CELL ? r2(w / CELL) : '—') + '（正常 0.74 / 小 0.56 / 大 1.00）');
      return out.join('\n');
    };
    const all = (core.combatants || []).filter(Boolean);
    const want = String(arg || '').trim();
    let list;
    if (!want || want.toLowerCase() === 'all') {
      list = want ? all : [core.currentActor].filter(Boolean);
      if (!want && !list.length) list = all.slice(0, 1);
    } else {
      list = all.filter(u => u.name === want || (u.name || '').indexOf(want) !== -1 || u.id === want);
      if (!list.length) {
        appendSys('⚠ pos：没找到「' + want + '」——可用名字：' + all.map(u => u.name).join('、'), 'warn');
        return true;
      }
    }
    const head = ['📍 定位自检',
      '  镜头  格距 CELL=' + CELL + 'px　缩放 ' + (b.zoomPercent ? b.zoomPercent() : '?') + '%　---cell 变量=' +
        ((stageEl && stageEl.style && stageEl.style.getPropertyValue) ? (stageEl.style.getPropertyValue('--cell') || '(空)') : '(不可读)'),
      '  舞台  ' + (stageEl ? (stageEl.style.width + '×' + stageEl.style.height + '（offset ' + (stageEl.offsetWidth || '?') + '×' + (stageEl.offsetHeight || '?') + '）') : '未创建'),
      '  矩形  舞台 rect ' + (stageEl && stageEl.getBoundingClientRect ? (function () { const r = stageEl.getBoundingClientRect(); return r2(r.left) + ',' + r2(r.top) + ' 尺寸 ' + r2(r.width) + '×' + r2(r.height); })() : '?') +
        '　容器 rect ' + (field && field.getBoundingClientRect ? (function () { const r = field.getBoundingClientRect(); return r2(r.left) + ',' + r2(r.top) + ' 尺寸 ' + r2(r.width) + '×' + r2(r.height); })() : '?'),
      '  四角  格(0,0)→屏幕 ' + scr(0, 0) + '　格(最大,0)→' + scr(((B.scene && B.scene.gridWidth) || 1) - 1, 0) +
        '　格(0,最大)→' + scr(0, ((B.scene && B.scene.gridHeight) || 1) - 1) + '　格(最大,最大)→' + scr(((B.scene && B.scene.gridWidth) || 1) - 1, ((B.scene && B.scene.gridHeight) || 1) - 1),
      '  格角  ' + (function () {
        const c = b.gridCorners && b.gridCorners();
        if (!c) return '(未记录)';
        const st = stageEl || null;
        const r = (st && st.getBoundingClientRect) ? st.getBoundingClientRect() : null;
        const scr = (wx, wy) => r ? ('(' + r2(r.left + wx * c.z) + ',' + r2(r.top + wy * c.z) + ')') : '(无 rect)';
        /* 世界四角 + 屏幕四角 + 中心："无论什么战斗都能精准找到最中央"的依据 */
        return '世界 左上(' + r2(c.x0) + ',' + r2(c.y0) + ') 右上(' + r2(c.x1) + ',' + r2(c.y0) + ')' +
          ' 左下(' + r2(c.x0) + ',' + r2(c.y1) + ') 右下(' + r2(c.x1) + ',' + r2(c.y1) + ')　中心(' + r2(c.cx) + ',' + r2(c.cy) + ')';
      })(),
      '  格角屏  ' + (function () {
        const c = b.gridCorners && b.gridCorners();
        if (!c || !stageEl || !stageEl.getBoundingClientRect) return '?';
        const r = stageEl.getBoundingClientRect();
        const s = (wx, wy) => '(' + r2(r.left + wx * c.z) + ',' + r2(r.top + wy * c.z) + ')';
        return '左上' + s(c.x0, c.y0) + ' 右下' + s(c.x1, c.y1) + '　中心' + s(c.cx, c.cy) +
          '　视口中心(应重合) (' + r2(r.left + (-b.camera().x * c.z) + ((field && field.clientWidth) || 0) / 2) + ',' +
          r2(r.top + (-b.camera().y * c.z) + ((field && field.clientHeight) || 0) / 2) + ')';
      })(),
      '  自洽  舞台尺寸 ' + (stageEl && stageEl.getBoundingClientRect ? (r2(stageEl.getBoundingClientRect().width) + '×' + r2(stageEl.getBoundingClientRect().height)) : '?') +
        ' vs 格数×格距 ' + (((B.scene && B.scene.gridWidth) || 0) * CELL) + '×' + (((B.scene && B.scene.gridHeight) || 0) * CELL) +
        '　' + (stageEl && stageEl.getBoundingClientRect && Math.abs(stageEl.getBoundingClientRect().width - ((B.scene && B.scene.gridWidth) || 0) * CELL) < 1 && Math.abs(stageEl.getBoundingClientRect().height - ((B.scene && B.scene.gridHeight) || 0) * CELL) < 1 ? '✓ 一致（缩放没被二次施加）' : '⚠ 不一致！舞台被额外缩放/裁剪了'),
      '  滚动条  容器 overflowX/Y=' + (field && field.style ? ((field.style.overflowX || '') + '/' + (field.style.overflowY || '')) : '?') +
        '　可滚动范围（实时量）' + (field ? (Math.max(0, (field.scrollWidth || 0) - (field.clientWidth || 0)) + ',' + Math.max(0, (field.scrollHeight || 0) - (field.clientHeight || 0))) : '?') +
        '　scrollW/H=' + ((field && field.scrollWidth) || '?') + '×' + ((field && field.scrollHeight) || '?'),
      '  边界  应有 scrollW = clientW+舞台-居中留白 = ' + ((field ? (field.clientWidth || 0) : 0) + (((B.scene && B.scene.gridWidth) || 0) * CELL)) +
        '　实际 ' + ((field && field.scrollWidth) || '?') +
        (field && Math.abs((field.scrollWidth || 0) - ((field.clientWidth || 0) + (((B.scene && B.scene.gridWidth) || 0) * CELL))) > 2 ? '　⚠ 差这么多说明滚动范围被**压小了**（地图比视口大却滚不动，就是它）' : '　✓ 正常'),
      '  舞台变换  transform=' + ((stageEl && stageEl.style && stageEl.style.transform) || '(无)') +
        '　zoom=' + ((stageEl && stageEl.style && stageEl.style.zoom) || '(无)') +
        '　容器 flex=' + ((field && field.style && field.style.justifyContent) || '(CSS 居中)') + '/' + ((field && field.style && field.style.alignItems) || '(CSS 居中)'),
      '  视口  client ' + ((field && field.clientWidth) || '?') + '×' + ((field && field.clientHeight) || '?') +
        '　scroll ' + ((field && field.scrollLeft) || 0) + ',' + ((field && field.scrollTop) || 0) +
        '　scrollMax ' + (((field && field.scrollWidth) || 0) - ((field && field.clientWidth) || 0)) + ',' +
        (((field && field.scrollHeight) || 0) - ((field && field.clientHeight) || 0)),
      '  战斗  移动力 ' + (B.moves != null ? r2(B.moves) : '?') + ' 尺　moving=' + !!B.moving + '　remote=' + !!B.remote,
      '  浏览器  devicePixelRatio=' + (typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : '?') +
        '　visualViewport.scale=' + (typeof window !== 'undefined' && window.visualViewport ? window.visualViewport.scale : 'n/a') +
        (typeof window !== 'undefined' && window.visualViewport && window.visualViewport.scale !== 1 ? '　⚠ 浏览器/触控板把页面缩放了——这会整体放大一切（与游戏内缩放叠加）' : ''),
      '  关卡  地图 ' + ((B.scene && B.scene.gridWidth) || '?') + '×' + ((B.scene && B.scene.gridHeight) || '?') +
        '　障碍 ' + (((B.scene && B.scene.obstacles) || []).length) + ' 个'].join('\n');
    appendSys(head + '\n' + list.map(line).join('\n'), 'item');
    try { OD.panelGame.consoleLog(head.replace(/\n/g, '　') + '　（明细见聊天区）'); } catch (e) {}
    return true;
  }
  function handleCheatCmd(raw) {
    const _raw = String(raw == null ? '' : raw).trim();
    // 2026-09-14 newworld：语法带 `;` 分隔字段、名字里可以有空格——吃不下通用指令正则（`\S+` 两段），
    // 所以在正则之前单独接（同 end/quit 的"先于指令链"位置）。
    if (/^newworld\b/i.test(_raw)) return handleNewWorldCmd(_raw);   // 2026-09-26（gr156）：与 consoleCmdOf 同口径（大小写都认）
    const m = _raw.match(CHEAT_CMD_RE);
    if (!m) return null;
    const cmd = m[1].toLowerCase(), arg = m[2];   // 2026-09-26（gr156）：指令名统一小写匹配（`CHEAT 1` 也认，用户真机敲过 `cheat1`）
    const s = OD.session.get();
    // 2026-10-04：`pos` = **纯只读自检**（打印单位定位数据），与 end/quit 同款**不受 cheat 门控**——
    // 真机排查"缩放后头像错位"时要能随手敲，不该先让人去开作弊模式。
    if (cmd === 'pos') return posCmd(arg);
    if (cmd === 'i5') return i5Cmd();   // 2026-10-06：存档战斗现场 + 谁能开战 的自检（无需 cheat）
    // 2026-08-30 用户：end 命令——战斗中随时可用（不受 cheat 门控）：直接结束战斗（胜利结算）
    if (cmd === 'end') {
      /* 2026-09-26 用户第 11 项：快速触发按钮会走 900ms 延迟开战——这期间的 `end` 原来只会说
         "仅在战斗中可用"（玩家没法中止）。现在先取消"即将开始"的那场战斗。 */
      if (pendingBattleTimer) {
        clearTimeout(pendingBattleTimer); pendingBattleTimer = null; pendingBattleStart = false;
        appendSys('已取消即将开始的战斗（本次遭遇不会开打）', 'warn');
        return true;
      }
      /* 2026-09-26 用户第 5 项：**end 强制结束**——正常结束路径若因异常/卡死没离开战斗，
         这里再 forceEnd 清场（bug 恢复用）。判定「在战斗中」同时看路由与核心 phase。 */
      const bcE = OD.battle && OD.battle.getCore && OD.battle.getCore();
      const phaseActive = !!(bcE && bcE.phase !== 'NotStarted' && bcE.phase !== 'CombatEnded');
      const inBattle = (OD.router && OD.router.current === 'battle') || phaseActive;
      if (!inBattle) {
        /* 2026-09-26（gr156）用户真机：`end` 报「没有战斗」，可**每一次遭遇触发都被「已有战斗进行中」挡掉**。
           两种残渣：① `pendingBattleStart` 在抛异常时没复位（见 triggerEncounter 的兜底）；② 连 `end` 都救不了 ⇒
           这里既能复位残渣，也会把真正看到的状态**打出来**（下次报障一眼可查）。 */
        if (pendingBattleStart) {
          pendingBattleStart = false;
          if (pendingBattleTimer) { clearTimeout(pendingBattleTimer); pendingBattleTimer = null; }
          appendSys('⚠ 已复位卡住的「即将开战」标记（当前没有战斗在跑）——现在可以正常触发遭遇了', 'warn');
          return true;
        }
        appendSys('⚠ end 仅在战斗中可用［自查：路由 ' + ((OD.router && OD.router.current) || '?') +
          ' · 阶段 ' + ((bcE && bcE.phase) || '无核心') + ' · 即将开战 否］', 'warn');
        return true;
      }
      if (OD.battle && OD.battle.endBattle) { try { OD.battle.endBattle(); } catch (e) { console.warn('end 结束失败', e); } }
      /* 2026-09-26（gr156）：**forceEnd 的判据从「还在战斗页」放宽到「核心还没到终点」**——
         原来只在 `router==='battle'` 时调，于是「核心还在打、界面已不在战斗页」这种卡死态永远清不掉
         （正是用户那局：所有遭遇被挡，end 又说没有战斗）。 */
      const stillOnBattlePage = !!(OD.router && OD.router.current === 'battle');
      const phaseStillActive = !!(bcE && bcE.phase !== 'NotStarted' && bcE.phase !== 'CombatEnded');
      if (OD.battle && OD.battle.forceEnd && (stillOnBattlePage || phaseStillActive)) {
        try { OD.battle.forceEnd(); } catch (e) {}
      }
      pendingBattleStart = false;   // 兜底：连带清掉「即将开战」残渣
      return true;
    }
    // 2026-09-07 quit：通用退出——战斗/冒险中直接放弃并返回主菜单（end 同款：不受 cheat 门控）。
    // 开发者操作：不弹确认、不保存（控制台即调试入口——丢了进度开发者自己负责）
    if (cmd === 'quit') {
      try {
        // 战斗中：静默放弃（abortBattle 清定时器 + 置 winner 防结算/DM 回传）
        const b = OD.battle;
        if (OD.router && OD.router.current === 'battle' && b && b.abortBattle &&
            b.getB && b.getB() && !b.getB().winner) b.abortBattle();
      } catch (e) { console.warn('quit 放弃战斗失败', e); }
      // 多人房主：关房 → 服务端 room.closed 广播 → 全员（含战斗中的客机）回主菜单
      if (OD.net && OD.net.connected && OD.net.roomId) OD.net.leaveRoom();
      OD.router.show('main');
      return true;
    }
    const c = CHEAT_CMDS.find(x => x.cmd === cmd);
    if (!c) {
      // 动态指令：旧格式 fight_1~9（2026-08-24；新格式 fight N 走指令链——见 cmd === 'fight' 分支）
      const fm = cmd.match(/^fight_([1-9])$/);
      if (fm) {
        if (s.cheatMode !== 1) {
          appendSys('⚠ 作弊模式未开启——输入 cheat 1 开启后，作弊指令才生效（防误触）', 'warn');
          return true;
        }
        return triggerFight(s, +fm[1], -1);
      }
      appendSys('未知指令「' + cmd + '」。输入 cheat 1 开启作弊模式后，输入框上方会列出全部指令。', 'warn');
      return true;
    }
    if (cmd === 'cheat') {
      const v = parseInt(arg, 10);
      if (v !== 0 && v !== 1) { appendSys('cheat 需要参数 0（关闭）或 1（开启），如：cheat 1', 'warn'); return true; }
      s.cheatMode = v;
      // 2026-09-10 用户第 7 条：cheat 0 不保留指令状态——god 效果一并失效（其余 cheat 产物 gold/物品保持现状）
      if (!v && s.godMode) {
        s.godMode = 0;
        try { const b = OD.battle; if (b && b.getCore && b.getCore()) b.getCore().godMode = false; } catch (e) {}
        appendSys('【god 模式】随作弊模式关闭一并失效', 'warn');
      }
      appendSys('【作弊模式】' + (v ? '开启 ✓——作弊指令生效（控制台 ~ 显示指令列表）' : '关闭（防误触，作弊指令不再响应）'), v ? 'item' : 'warn');
      if (consoleOpen()) renderConsoleHint();
      renderSide();
      return true;
    }
    if (s.cheatMode !== 1) {
      appendSys('⚠ 作弊模式未开启——输入 cheat 1 开启后，作弊指令才生效（防误触）', 'warn');
      return true;
    }
    // 以下指令需 cheat 1
    if (cmd === 'escape') return escapeCmd();   // 2026-10-14 用户真机 N1：直接成功逃离（作弊指令）
    if (cmd === 'god') {
      // 2026-09-10 用户第 6 条：god 模式——战斗中全队玩家角色 HP 不低于 1（测试便利）
      const on = arg === '0' ? 0 : 1;
      s.godMode = on;
      try
      { const b = OD.battle; if (b && b.getCore && b.getCore()) b.getCore().godMode = !!on; } catch (e) {}
      appendSys(on ? '😇 【god 模式】开启——战斗中我方角色 HP 不会低于 1（cheat 0 或刷新后失效）'
        : '【god 模式】关闭——恢复正常伤害结算', on ? 'item' : 'warn');
      return true;
    }
    if (cmd === 'chapter') return devChapterCmd(s, arg);   // 2026-09-26 用户第 11 项：章节推进的控制台入口
    if (cmd === 'chaptertext') {
      const on = arg !== '0';
      s.injectChapterText = on;
      if (on && OD.session.loadChapterText) OD.session.loadChapterText(s);
      appendSys('📖 本章原文注入：' + (on ? '开启（只注入当前章，上限 ' + (OD.CHAPTER_TEXT_MAX || 30000) + ' 字）' : '关闭（省 token）'), on ? 'item' : 'warn');
      return true;
    }
    if (cmd === 'lvup') {
      /* ⚡ dev 跳级（2026-09-22 用户拍板「真机实测效率 ①」）：`lvup <职业> <等级> [角色名]`
         —— 把角色重置为"该职业该等级"的纯净角色，逐级走真实升级链（见 devLevelUp）。
         ⚠ 战斗中不允许：战斗内的单位是 `toCombatant` 的快照，改等级不会自动重盖章 ⇒
           会产生"半截状态"（技能条与规则层不一致），所以要求先 `end`。 */
      const clsArg = arg, lvArg = m[3], whoArg = m[4];
      const lv = parseInt(lvArg, 10);
      if (!clsArg || isNaN(lv)) {
        appendSys('用法：lvup <职业> <等级> [角色名]　例：lvup 邪术师 12　/　lvup 术士 20 莉娜', 'warn');
        return true;
      }
      let inBattle = false;
      try { inBattle = !!(OD.battle && OD.battle.getCore && OD.battle.getCore()); } catch (e) {}
      if (inBattle) { appendSys('⚠ lvup：战斗进行中无法跳级（战斗单位是快照）——先输入 end 结束战斗', 'warn'); return true; }
      const p = whoArg
        ? (s.party || []).find(x => x.name === whoArg || x.id === whoArg || (x.name || '').indexOf(whoArg) === 0)
        : (s.party || []).find(x => !x.summoned && !x.isDead);
      if (!p) { appendSys('⚠ lvup：找不到角色' + (whoArg ? '「' + whoArg + '」' : '（队伍为空？）'), 'warn'); return true; }
      const r = OD.panelGame.devLevelUp(p, clsArg, lv);
      appendSys(r.ok
        ? '⚡ lvup：' + p.name + ' 已重置为「' + (OD.CLASSES.find(x => x.id === OD.clsId(clsArg)) || {}).name + ' Lv' + r.lv +
          '」——专精/战斗风格/超魔法/祈唤/法术等必选项**已自动补全**（走的是真实升级链）。直接 fight 开打验证。'
        : '⚠ lvup 未完成（停在 Lv' + r.lv + '）：' + r.why, r.ok ? 'item' : 'warn');
      renderSide();
      return true;
    } else if (cmd === 'fight') {
      // 2026-08-25 改版：fight [CR等级] [组号]（空格分隔；fight 6 / fight 6 1 均生效——fight 在
      // CHEAT_CMDS 里 c 能找到，须在指令链处理；旧格式 fight_6 走动态分支）
      // 2026-09-07 用户：无参/非法参 → 全量随机 1~9 等级 + 随机组（一指令即开战）
      let lv = parseInt(arg, 10);
      if (isNaN(lv) || lv < 1 || lv > 9) {
        lv = 1 + Math.floor(Math.random() * 9);
        appendSys('🎲 fight：未指定 CR → 随机冒险等级 Lv' + lv + '（fight 1~9 指定等级 · fight 6 1 指定组）', 'item');
      }
      return triggerFight(s, lv, m[3] != null ? +m[3] - 1 : -1);   // 组号 1 起 → 索引 0 起（-1 = 随机组）
    } else if (cmd === 'ability') {
      /* 2026-10-10 片 5（能力层）：**运行时插拔**的真机入口（用户："进战斗即生效"）。
         与 OD.grantAbility / OD.revokeAbility 是同一函数——DM 赐福/任务奖励将来也走它，不另造一份。 */
      return abilityCmd(s, String(arg || '').trim(), m[3] != null ? String(m[3]) : '',
        m[4] != null ? String(m[4]) : '', m[5] != null ? String(m[5]) : '');
    } else if (cmd === 'spawn') {
      /* 2026-10-10 片 5（用户真机 A1：「我测了很多，但是库里没有锥形、吐息」）：
         实测**遭遇表（`fight`）50 只怪里一条龙都没有**，而全部 44 只带锥形吐息的怪都是龙
         ⇒ 靠 fight/enc 根本测不到它们（用户只能测自己学徒莉娜的寒冰锥）。这条指令按名字/id 直接拉任意怪开战。 */
      return spawnMonsterCmd(s, arg, m[3] != null ? +m[3] : 1);
    } else if (cmd === 'enc') {
      /* 2026-09-26（gr153+）：按 id/关键词精确触发预设遭遇——`fight` 测不到冒险书里手建的**剧情**组（见 devEncounterCmd）。 */
      return devEncounterCmd(s, arg);
    } else if (cmd === 'allspells') {
      const n = s.party.filter(p => {
        const clsId = spellCls(p);
        const sp = clsId && OD.SPELLS[clsId];
        if (!sp) return false;
        p.unlimitedSpells = true;
        p.spells = p.spells || { cantrips: [], level1: [] };
        ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6', 'level7', 'level8', 'level9'].forEach(k => {
          p.spells[k] = (sp[k] || []).map(o => o.id);
        });
        return true;
      }).length;
      appendSys('【作弊码】' + n + ' 名施法者习得本职业全部法术（**0-9 环** · 不消耗法术位）。再次输入可重复触发；战斗技能条即全套可用。' +
        '（2026-09-16：7/8/9 环法术本身也一并授权——队伍等级上限未突破，这是当前唯一的释放途径）', 'item');
    } else if (cmd === 'spellslots') {
      /* 2026-10-09 用户第 30 条：法术位无限（开关式——每次补满，方便连续实测高环法术）。 */
      const on = (arg == null || arg === '' || +arg === 1);
      s.infiniteSlots = on;
      const filled = on ? refillPartyResources(s) : 0;
      appendSys('【作弊码】法术位无限：**' + (on ? '开启' : '关闭') + '**' + (on ? '（立即补满 ' + filled + ' 名角色的法术位/契约位/术法点/气/卓越骰；此后每次合并请求与战斗回合都会自动补满）' : '（恢复正常的消耗口径）'), 'item');
    } else if (cmd === 'level_up') {
      // 2026-09-02 用户（修正）：只补到"下一级"——以当前队伍最高等级成员的下一个门槛为基准（一次一步），
      // 不再取全员门槛最大值（混入高等级角色如学徒莉娜 Lv9 会把门槛拉到 64000 → 低等级队员共享池溢出可连升多级）
      const targets = s.party.filter(p => !p.summoned && !p.isDead && (p.level || 1) < 20);
      if (!targets.length) { appendSys('【升级】无可升级角色（全员满级 20 或死亡）', 'warn'); return true; }
      const topLv = Math.max(...targets.map(p => p.level || 1));          // 队伍最高等级
      const topNeed = OD.XP_TABLE[Math.min(20, topLv + 1)];               // 最高成员升下一级所需累计经验
      const curXp = s.xp || 0;
      if (curXp >= topNeed) {
        appendSys('【升级】经验已达队伍下一级门槛（' + curXp + ' ≥ Lv' + (topLv + 1) + ' 需 ' + topNeed + '）——' +
          '直接去队伍面板点升级（每升 1 级后再输入一次 level_up 可给下一级）', 'item');
        return true;
      }
      OD.session.addXp(s, topNeed - curXp);
      appendSys('【升级】已提供到队伍下一级（Lv' + topLv + '→Lv' + (topLv + 1) + '）所需经验：' + curXp + ' → ' + topNeed +
        '——升级按钮已点亮，主机/客机各点各的角色（低等级角色若此前有溢出经验可连升；一次只给一级，再输入 level_up 给下一级）', 'item');
    } else if (cmd === 'heal_party') {
      const healed = [];
      s.party.forEach(p => {
        if (p.summoned || p.isDead || p.hp >= p.maxHp) return;   // 死亡角色不恢复（需复活）
        healed.push(esc(p.name) + ' ' + p.hp + '→' + p.maxHp);
        p.hp = p.maxHp;
        p.isDown = false;
      });
      appendSys('【治疗】全体恢复至满 HP' + (healed.length ? '：' + healed.join('；') : '（本就满状态）'), 'item');
    } else if (cmd === 'gold') {
      OD.session.addGold(s, 500);
      try { if (OD.audio && OD.audio.play) OD.audio.play('coin'); } catch (e) {}
      appendSys('【金币】💰 +500 gp（共 ' + OD.session.goldCount(s) + ' gp，队伍公共资金）', 'item');
    } else if (cmd === 'additem') {
      // 2026-08-25 用户：additem [id/关键字] [数量]——弹预览面板：列出匹配物品（id/名称 + 描述），点击确认获得
      // 2026-08-31 用户：每行加自定义数量输入框——按钮获得输入的数量（不用记完整 id，面板里直接定数量）
      const q = arg || '';
      const n = m[3] != null ? Math.max(1, parseInt(m[3], 10) || 1) : 1;
      /* gr179：搜索面 = id + 名称 + **绑定法术的 id/中文名** + 别名（`OD.ITEM_ALIAS`）——
         用户实测搜「复生」找不到 `scroll-revivify`（卷轴叫「卷轴·回生术」）。 */
      const hay = x => {
        const bits = [x.id || '', x.name || ''];
        const sk = (x.scroll && x.scroll.skill) ? OD.SKILLS[x.scroll.skill] : null;
        const g = sk || (x.spell && OD.gateSpellOf ? OD.gateSpellOf(x.spell) : null);
        if (g) { bits.push(g.id || '', g.name || ''); }
        ((OD.ITEM_ALIAS || {})[x.id] || []).forEach(a => bits.push(a));
        return bits.join(' ');
      };
      const hits = q ? OD.ITEMS.filter(x => hay(x).indexOf(q) !== -1).slice(0, 12) : [];
      if (!hits.length) {
        appendSys('⚠ 未找到匹配「' + esc(q) + '」的物品。物品 id 例：healing-potion / scroll-fireball / scroll-magic-missile / javelin / handaxe（支持部分 id/名称模糊匹配）', 'warn');
        return true;
      }
      // 2026-08-31 用户：面板悬浮于控制台之上（不用关控制台即可点击）；入背包数量 = 行内输入框值
      const body = OD.ui.openOverlay('', { title: '🧪 additem · 选择要获得的物品（' + esc(q) + ' 匹配 ' + hits.length + ' 项）', cls: 'popup', top: true });
      body.innerHTML = hits.map((it, i) =>
        '<div class="ia-row" data-ai="' + i + '" style="cursor:pointer">' +
        '<span class="ia-p" style="flex:1">' + esc(it.name) + '　<span class="eq-ac">' + esc(it.id) + ' · ' + esc(it.cost || '—') + '</span>' +
        '<br><span style="color:var(--text-dim);font-size:11px">' + esc(it.desc || '') + '</span></span>' +
        '<span style="display:flex;align-items:center;gap:6px">' +
        '<input type="number" min="1" max="999" value="' + n + '" class="ai-qty" data-qty="' + i + '" ' +
        'style="width:56px;padding:4px 6px;background:var(--bg-input,#1b2027);color:var(--text);border:1px solid var(--border);border-radius:6px" title="获得数量">' +
        '<button class="pvbtn" data-get="' + i + '">获得</button></span></div>').join('') +
        '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">输入数量后点「获得」（入共享背包）· 点遮罩/✕ 取消</div>';
      body.querySelectorAll('[data-get]').forEach(btn => {
        btn.onmousedown = e => e.stopPropagation();   // 输入框/按钮不触发行点击
        btn.onclick = () => {
          const it = hits[+btn.dataset.get];
          const qty = Math.max(1, Math.min(999, parseInt((body.querySelector('[data-qty="' + btn.dataset.get + '"]') || {}).value || '1', 10) || 1));
          OD.ui.closeOverlay();
          for (let i = 0; i < qty; i++) s.inventory.push(it.id);
          const count = s.inventory.filter(x => x === it.id).length;
          appendSys('【物品】获得「' + esc(it.name) + '」' + (qty > 1 ? ' ×' + qty : '') + '（背包现有 ×' + count + '）', 'item');
          renderSide();
        };
      });
      body.querySelectorAll('[data-qty]').forEach(inp => {
        inp.onmousedown = e => e.stopPropagation();   // 点击输入框不触发行点击
        inp.onclick = e => e.stopPropagation();
      });
    } else if (cmd === 'short_rest') { openShortRest(); }
    else if (cmd === 'long_rest') { openCamp(); }
    renderSide();
    return true;
  }

  /** 遭遇触发（2026-08-25 抽公用：fight_6 / fight 6 / fight 6 1 三种格式共用） */
  function triggerFight(s, lv, gIdx) {
    const table = (OD.ENCOUNTERS && OD.ENCOUNTERS[lv]) || [];
    let specs = null;
    if (gIdx >= 0) {
      if (gIdx < table.length) specs = table[gIdx];
      else {
        appendSys('⚠ Lv' + lv + ' 只有 ' + table.length + ' 组（fight ' + lv + ' 1~' + table.length + '）', 'warn');
        return true;
      }
    } else {
      /* ⚠ 照旧掷这一次（即使改用预设组也掷）——保持全局骰序不变（battle-flow 的固定 LCG 会假红）。 */
      const roll = 1 + Math.floor(Math.random() * 6);
      /* 2026-09-26 用户第 10 项：**预设公用遭遇组优先**（按 CR 匹配）；没有才退回库里那套 CR 组。 */
      const bk = (function () { try { return OD.store.findBook(s.worldbook || s.script); } catch (e) { return null; } })();
      const hit = OD.pickEncounterSet(OD.encounterSetsFor(bk, { kind: 'public', cr: lv }), (s.turn || 0) + '|fight|' + lv);
      const sp = hit ? OD.encounterSetSpecs(hit) : null;
      if (sp) { specs = sp.map(x => ({ type: x.type, count: x.count })); appendSys('🎲 取用本书预设遭遇组：' + (hit.label || hit.id) + '（CR ' + hit.cr + '）', ''); }
      else if (!table.length) { appendSys('⚠ 冒险等级 Lv' + lv + ' 遭遇表未配置，且本书没有匹配的公用遭遇组', 'warn'); return true; }
      else specs = table[Math.min(roll, table.length) - 1];
    }
    const missing = specs.filter(e => !OD.findMonster(e.type));
    if (missing.length) { appendSys('⚠ 遭遇配置含未知怪物：' + missing.map(x => x.type).join('、'), 'warn'); return true; }
    // 2026-09-02 Auto 大任务：count 支持 'NdM' 骰子串（表内成群随机）——单点掷成数字；
    // 展开在此处（日志/多人标签/开战之前）→ 三处自动使用展开值；语法非法 warn 拦截防 NaN 流入战斗
    specs = specs.map(e => {
      if (typeof e.count === 'string') {
        const dm = e.count.match(/^(\d+)d(\d+)$/);
        if (!dm || +dm[2] < 2) { appendSys('⚠ 遭遇配置 count 语法错误：' + e.type + ' ×' + e.count + '（应为数字或 NdM）', 'warn'); return null; }
        let n = 0;
        for (let i = 0; i < +dm[1]; i++) n += 1 + Math.floor(Math.random() * +dm[2]);
        return { type: e.type, count: n };
      }
      return e;
    });
    if (specs.some(e => !e)) return true;
    appendSys('🎲 遭遇：' + specs.map(e => e.type + '×' + e.count).join('、') +
      '（冒险等级 Lv' + lv + (gIdx >= 0 ? ' · 第 ' + (gIdx + 1) + ' 组' : ' · d6 随机') + '）', 'item');
    const sc = OD.findScript(s.script);
    // 2026-09-01 用户：fight 指令地图随机大小（无剧本时 10-18 × 7-14——原固定小地图；setup 对无障碍场景自动补随机障碍）
    const scene = sc && sc.scene ? sc.scene
      : { gridWidth: 10 + Math.floor(Math.random() * 9), gridHeight: 7 + Math.floor(Math.random() * 8), obstacles: [], spawns: [] };
    mpBattleStart('⚔ 遭遇：' + specs.map(e => e.type + '×' + e.count).join('、'));
    try { if (OD.prefetchMonsters) OD.prefetchMonsters(specs.map(e => e.type)); } catch (e) {}
    // 2026-08-31 用户：作弊战斗标记——正常结束也不触发合并请求（DM 不读到档案外怪物的战况）
    /* 2026-09-26 用户第 11 项：与预设遭遇同一套"即将开战"标记（快速连点挡住、end 可取消）。 */
    pendingBattleStart = true;
    pendingBattleTimer = setTimeout(() => {
      pendingBattleStart = false; pendingBattleTimer = null;
      OD.battle.start({ party: s.party, enemies: specs, scene: scene, mode: s.mode, cheatFight: true });
    }, 900);
    return true;
  }

  /** ⚡ `ability add|del|list <角色名> <能力> [次数]`：运行时插拔能力（2026-10-10 片 5）。
      目标 = 队伍成员或当前区域的 NPC（按名字，支持部分匹配）；能力 = 能力库 id 或中文名。
      落点：玩家 `p.abilities`、NPC `npc.abilities`（唯一真源 = OD.grantAbility/revokeAbility）。 */
  function abilityCmd(s, sub, whoOrAbility, ability, uses) {
    const subs = { add: 1, del: 1, list: 1 };
    const def = (!sub || !subs[sub]) ? 'list' : sub;   // 缺省 = list（无参时先看现状，不误改）
    const targets = [].concat((s && s.party) || [], (s && s.npcs) || []);
    const pick = q => {
      const n = String(q || '').trim();
      if (!n) return null;
      return targets.find(x => x && x.name === n) ||
        targets.find(x => x && String(x.name || '').indexOf(n) >= 0);
    };
    if (def === 'list') {
      const who = pick(whoOrAbility || ability);
      if (!who) { appendSys('⚡ ability：当前可插拔的目标 —— ' + (targets.map(x => x && x.name).filter(Boolean).slice(0, 12).join('、') || '（无）') + '｜用法：ability list 角色名 / ability add 角色名 传奇抗性 3', 'item'); return true; }
      const list = who.abilities || [];
      appendSys('⚡ ' + who.name + ' 的能力（' + list.length + '）：' + (list.map(x => typeof x === 'string' ? x : ((OD.abilityOf && OD.abilityOf(x.ref)) || {}).name || (x.ref || x.id || x.name) + (x.uses ? '×' + x.uses : '')).join('、') || '（无）'), 'item');
      return true;
    }
    const who = pick(whoOrAbility);
    if (!who) { appendSys('⚠ ability：找不到目标「' + whoOrAbility + '」（可用：' + (targets.map(x => x && x.name).filter(Boolean).slice(0, 12).join('、') || '无') + '）', 'warn'); return true; }
    let changed = false;
    if (def === 'add') {
      if (!ability) { appendSys('用法：ability add 角色名 能力（ab-* 或中文名）[次数]', 'warn'); return true; }
      const tpl = OD.abilityOf && OD.abilityOf(ability);
      changed = OD.grantAbility(who, tpl ? tpl.id : ability, uses ? { uses: +uses || 1 } : null);
      appendSys(changed
        ? '⚡ 已给 ' + who.name + ' 添加能力：' + (tpl ? tpl.name + '（' + tpl.id + '）' : ability) + (uses ? ' ×' + uses : '') +
          ' —— 进战斗即生效（免疫/豁免优势/传奇池在开战时盖章）'
        : '⚠ 没加上：' + (tpl ? '这条已经有了' : '能力库里没有「' + ability + '」（先用 ability list / 去【手册与数据库】⚡能力 查 id）'), changed ? 'item' : 'warn');
    } else {
      changed = OD.revokeAbility(who, ability);
      appendSys(changed ? '⚡ 已撤销 ' + who.name + ' 的能力：' + ability : '⚠ 没撤销：' + who.name + ' 身上没有「' + ability + '」', changed ? 'item' : 'warn');
    }
    if (changed) { try { OD.session.save(); } catch (e) { /* 落盘失败不阻断测试 */ } }
    return true;
  }

  /** 🏃 `escape`：**直接成功**脱离当前战斗（2026-10-14 用户真机 N1 点名要的作弊指令）。
      与战斗菜单那颗「🏃 逃离战斗」的区别：① **必成功**（不掷骰、不吃动作/移动）；② 控制台来源 ⇒ 不进 DM 合并队列。
      ⚠ 收尾实现在 battle.js（`OD.battle.forceFlee`，与菜单撤离共用 `finish('escaped')` 那条路）——
        这里只做「在不在战斗」的门控与给人话的输出，别把战斗收尾逻辑抄一份到 game.js。 */
  function escapeCmd() {
    const b = OD.battle;
    const core = (b && b.getCore) ? b.getCore() : null;
    if (pendingBattleTimer) {
      clearTimeout(pendingBattleTimer); pendingBattleTimer = null; pendingBattleStart = false;
      appendSys('已取消即将开始的战斗（还没开打，没有可逃离的战斗）', 'warn');
      return true;
    }
    const inBattle = (OD.router && OD.router.current === 'battle') ||
      !!(core && core.phase !== 'NotStarted' && core.phase !== 'CombatEnded');
    if (!inBattle) { appendSys('⚠ escape 仅在战斗中可用（当前不在战斗）——正式撤离请用战斗中菜单的「🏃 逃离战斗」', 'warn'); return true; }
    if (!b || !b.forceFlee) { appendSys('⚠ escape 不可用：battle 模块没提供 forceFlee（版本不匹配？）', 'warn'); return true; }
    let r = null;
    try { r = b.forceFlee(); } catch (e) { appendSys('⚠ escape 失败：' + ((e && e.message) || e), 'warn'); return true; }
    appendSys(r ? '🏃 【escape】已直接脱离战斗（必成功、不掷骰；本次不进合并请求队列）'
      : '⚠ escape 没能生效（战斗已结束 / 客机不能发起逃离）', r ? 'item' : 'warn');
    return true;
  }

  /** 🧪 `spawn <怪物名|id> [数量]`：**任意怪开一场**（2026-10-10 片 5，用户真机 A1 的直接诉求）。
      为什么需要：遭遇表（fight）里 50 只怪**一条龙都没有**，而 44 只带锥形吐息的怪全是龙 ⇒ 覆盖率只能靠猜。
      收尾照 triggerFight：多人广播 + `pendingBattleStart`（快速连点挡住 / end 可取消）+ 900ms 后开战 +
      `cheatFight: true`（作弊战斗不打点合并请求）。 */
  function spawnMonsterCmd(s, raw, count) {
    const q = String(raw == null ? '' : raw).trim();
    if (!q) { appendSys('用法：spawn <怪物名|id> [数量] —— 例：spawn 青年红龙 / spawn 巫妖 2 / spawn lich', 'warn'); return true; }
    const norm = x => String(x == null ? '' : x).toLowerCase().replace(/[\s（）()]/g, '');
    const all = OD.MONSTERS || [];
    const nq = norm(q);
    const hit = OD.findMonster(q) ||
      all.find(x => norm(x.name) === nq) || all.find(x => norm(x.id) === nq) ||
      all.find(x => norm(x.name).indexOf(nq) >= 0) || all.find(x => norm(x.id).indexOf(nq) >= 0);
    if (!hit) {
      const near = all.filter(x => nq && norm(x.name).indexOf(nq.slice(0, 1)) >= 0).slice(0, 8).map(x => x.name);
      appendSys('⚠ spawn：库里找不到「' + q + '」' + (near.length ? '（相近：' + near.join('、') + '）' : '') +
        '｜小提示：spawn 龙 可模糊命中第一条龙', 'warn');
      return true;
    }
    const n = Math.max(1, Math.min(12, isNaN(count) ? 1 : count));
    const sc = OD.findScript(s.script);
    const scene = sc && sc.scene ? sc.scene
      : { gridWidth: 12, gridHeight: 8, obstacles: [], spawns: [] };
    appendSys('🧪 spawn：' + hit.name + '（' + hit.id + ' · CR' + hit.cr + '）×' + n + ' → 掷先攻 → 战斗开始', 'item');
    mpBattleStart('⚔ 测试遭遇：' + hit.name + '×' + n);
    pendingBattleStart = true;
    pendingBattleTimer = setTimeout(() => {
      pendingBattleStart = false; pendingBattleTimer = null;
      OD.battle.start({ party: s.party, enemies: [{ type: hit.name, count: n }], scene: scene, mode: s.mode, cheatFight: true, intro: '🧪 spawn 测试：' + hit.name });
    }, 900);
    return true;
  }

  /* ---------------- 控制台（2026-08-29：~ 键独立于聊天的作弊/测试指令入口；仅房主/单人） ----------------
     聊天框 = 纯 DM 消息（全阻塞）；控制台 = 指令即时执行（不进阻塞）。cheat 门控保留（cheat 1 后其余指令生效）。
     2026-08-29 修复：仅冒险/战斗界面可用（菜单禁用）；~ 用物理键 e.code（输入法下 key 失效）；ESC/✕ 关闭 */
  function consoleOpen() { const b = $('consoleBar'); return !!(b && b.style.display !== 'none'); }
  function consoleAllowed() { const r = OD.router && OD.router.current; return r === 'game' || r === 'battle'; }
  function toggleConsole() {
    if (!consoleAllowed()) { OD.ui.toast('控制台仅在冒险/战斗界面可用', 'warn'); return; }
    if (mpIsGuest()) { OD.ui.toast('控制台仅房主可用（作弊指令）', 'warn'); return; }
    const bar = $('consoleBar');
    if (!bar) return;
    const on = bar.style.display === 'none';
    bar.style.display = on ? '' : 'none';
    if (on) {
      const inp = $('consoleInput');
      if (inp) { inp.value = ''; if (inp.focus) inp.focus(); }   // 2026-08-30 用户：打开清空（物理键 ~ 会残留一个波浪号）
      // 2026-08-31 用户：按 ` 开控制台时浏览器会把 ` 输入到当前聚焦输入框——聊天框残留一并清掉
      const chat = $('chatText');
      if (chat && chat.value && chat.value.indexOf('`') !== -1) chat.value = chat.value.replace(/`/g, '');
      renderConsoleHint();
      try { if (OD.comfyStatus && OD.comfyStatus.print) OD.comfyStatus.print(); } catch (e) {}
    }
    else { const h = $('consoleHint'); if (h) h.style.display = 'none'; }
  }
  function closeConsole() {
    const bar = $('consoleBar'); if (bar) bar.style.display = 'none';
    const h = $('consoleHint'); if (h) h.style.display = 'none';
  }
  /** 控制台输出（最近 60 行；err = 红色标注） */
  function consoleLog(text, isErr) {
    const out = $('consoleOut');
    if (!out) return;
    const line = document.createElement('div');
    if (isErr) line.className = 'err';
    line.innerHTML = text;
    out.appendChild(line);
    while (out.children.length > 60) out.removeChild(out.firstChild);
    out.scrollTop = out.scrollHeight;
  }
  /** 执行控制台指令（导出——测试/未来快捷键复用）：handleCheatCmd 即时执行（内部 cheat 门控），不进阻塞 */
  /** 2026-10-06（用户 I-5 + 第 4 条）：一条**不需要 cheat** 的自检指令——把两件事的判据一次打全，
      用户复制粘贴即可排查：① 「战斗现场到底有没有存进档/为什么没有」 ② 「谁能开战、谁不能、为什么」。
      ⚠ 输出同时进聊天区（`appendSys`）与控制台（`console.log`，便于整段复制）。 */
  function i5Cmd() {
    const s = OD.session.get();
    const out = [];
    let ver = '—';
    try { const t = document.getElementById('verTag'); if (t && t.textContent) ver = String(t.textContent).replace(/\s+/g, ''); } catch (e) {}
    out.push('=== I-5 自检（' + ver + '）===');
    const core = OD.battle && OD.battle.getCore ? OD.battle.getCore() : null;
    const B = OD.battle && OD.battle.getB ? OD.battle.getB() : null;
    out.push('① 当前战斗：B=' + (B ? '有' : '无') + ' · 阶段=' + ((core && core.phase) || '—') +
      ' · winner=' + ((B && B.winner) || '—') + ' · 单位=' + (core ? core.combatants.length : 0) + ' · 轮=' + ((B && B.round) || '—'));
    const st = OD.battle && OD.battle.battleSaveStatus ? OD.battle.battleSaveStatus() : null;
    out.push('② 现在保存会：' + (st ? (st.ok ? ('⚔ 带上战斗现场（' + st.text + '）') : ('**不含**战斗现场（' + st.reason + '：' + st.text + '）')) : '（无 battle 模块）'));
    const saves = (OD.store.getSaves && OD.store.getSaves()) || [];
    out.push('③ 槽位：' + saves.map((x, i) => (i + 1) + ':' + (x ? (x.battle ? ('⚔' + ((x.battle.units || []).length)) : '—') : '空')).join(' '));
    const auto = OD.store.getAutoSave ? OD.store.getAutoSave() : null;
    const mps = OD.store.getMpSave ? OD.store.getMpSave() : null;
    out.push('   自动存档：' + (auto ? (auto.battle ? ('⚔有(' + ((auto.battle.units || []).length) + ')') : '无战斗') : '空') +
      ' · 联机存档：' + (mps ? (mps.battle ? '⚔有' : '无战斗') : '空'));
    if (s && s.party) {
      const rd = battleReadyBlock(s);
      out.push('④ 开战判据：' + (rd.ok ? 'ok（可以开战）' : ('**拒绝**——' + rd.why)));
      out.push('   队员：' + s.party.map(p => p.name + '[' + (p.owner || '—') + (p.ai ? ',AI' : '') + (p.summoned ? ',召唤物' : '') +
        ' hp=' + (p.hp == null ? '—' : p.hp) + '/' + (p.maxHp == null ? '—' : p.maxHp) +
        ' state=' + (p.state || '—') + ' isDown=' + (p.isDown ? 1 : 0) + ' isDead=' + (p.isDead ? 1 : 0) +
        ' ⇒ ' + (memberCanFight(p) ? '能战' : '不能战') + ']').join(' ｜ '));
    } else {
      out.push('④ 没有进行中的冒险（s/party 为空）');
    }
    /* ⑤ 附近 NPC 的「能不能被点攻击」——用户第 4 条「倒地/濒死的人依旧可以点攻击进战斗」：
       到底是我方（发起者）还是被攻击的那一方？两边都打出来，一眼定位。 */
    const near = ((s && s.npcs) || []).slice(0, 10);
    out.push('⑤ NPC 状态（共 ' + (((s && s.npcs) || []).length) + ' 个，列前 10）：');
    near.forEach(x => out.push('   ' + x.name + ' [status=' + (x.status || '—') + ' npcDown=' + (x.npcDown ? 1 : 0) +
      ' hp=' + npcHp(x) + '/' + npcMaxHp(x) + ' 攻击入口=' + ((x.status === 'dead') ? '无' : ((x.status === 'down' || x.npcDown) ? '灰（不可开战）' : '可点')) + ']'));
    const tr = (OD.battle && OD.battle.saveTrace) || [];
    out.push('⑥ 最近 [I5] 记录（' + tr.length + ' 条）：');
    tr.slice(-20).forEach(x => out.push('   ' + x));
    out.forEach(x => { try { appendSys(x, 'item'); } catch (e) {} });
    try { console.log('[I5 自检]\n' + out.join('\n')); } catch (e) {}
    return true;
  }
  /* 2026-10-14 用户真机反馈（A2）：「从控制台调用的战斗逃离，就不用加消息队列了」。
     控制台/菜单是**验证路径**，不该在 DM 的合并请求里留下"队伍撤退"这条叙事事件。
     做法 = 一个"我正在跑控制台指令"的标记，战斗侧按它给事件盖章 `eventOnly`（照旧写战斗日志、**不登记 pending**）。
     ⚠ 用 try/finally 复位，绝不让标记泄漏到玩家操作上。 */
  let inConsoleCmd = false;
  const consoleBusy = () => inConsoleCmd;
  function consoleExec(raw) {
    const text = String(raw || '').trim();
    if (!text) return false;
    const s = OD.session.get();
    const known = !!consoleCmdOf(text);   // 2026-09-26（gr156）：与聊天框误发拦截**共用同一判定**（唯一真源——加指令不会只加一半）
    inConsoleCmd = true;
    try { return consoleExecInner(text, known); } finally { inConsoleCmd = false; }
  }
  function consoleExecInner(text, known) {
    /* 2026-11-21：只读状态指令，不需要 cheat 门控。 */
    if (/^comfy\b/i.test(String(text || '').trim())) {
      const inp = $('consoleInput');
      if (inp) inp.value = '';
      if (OD.comfyStatus) OD.comfyStatus.print();
      else consoleLog('ComfyUI 状态模块未加载', true);
      renderConsoleHint();
      return true;
    }
    if (handleCheatCmd(text)) {
      consoleLog('> ' + text + (known ? '　✓ 已执行（结果见聊天区）' : '　⚠ 见聊天区提示'));
      // 2026-08-31 用户：控制台指令（作弊/调试）不进合并式请求——不告诉 DM（即时执行即可）
      const inp = $('consoleInput');
      if (inp) inp.value = '';
      renderConsoleHint();
      return true;
    }
    consoleLog('> ' + text + '　<span class="err">⚠ 非指令格式（想发消息请用聊天框）</span>', true);
    return false;
  }
  function consoleKeydown(e) {
    if (e.key === 'Enter') { e.preventDefault(); consoleExec($('consoleInput').value); }
    else if (e.key === 'Escape') { e.preventDefault(); closeConsole(); }
  }
  /** 控制台指令提示（打开即显示——区别于旧聊天框提示：cheat 门控由执行层保留） */
  function renderConsoleHint() {
    const box = $('consoleHint');
    if (!box || !consoleOpen()) return;
    const s = OD.session.get();
    const text = (($('consoleInput') || {}).value || '').trim().toLowerCase();
    const q = text.replace(/^([a-z_]+).*$/, '$1');   // 只取命令前缀参与匹配（参数部分不干扰）
    const list = CHEAT_CMDS.filter(c => !q ||
      c.cmd.includes(q) || (c.param || '').includes(q) || c.desc.toLowerCase().includes(text));
    // 2026-08-25 用户：additem 实时物品预览——输入 additem 后按当前关键字列出将获得的物品（指令提示下方）
    const itemKw = (text.match(/^additem\s+(\S+)/) || [])[1];
    let itemHits = [];
    if (itemKw) {
      const byIdExact = OD.ITEMS.filter(x => x.id === itemKw);
      const byId = OD.ITEMS.filter(x => x.id !== itemKw && (x.id || '').indexOf(itemKw) !== -1);
      const byName = /^\d+$/.test(itemKw) ? [] :
        OD.ITEMS.filter(x => x.id !== itemKw && (x.id || '').indexOf(itemKw) === -1 &&
          (x.name || '').toLowerCase().indexOf(itemKw) !== -1);
      itemHits = byIdExact.concat(byId, byName).slice(0, 6);
    }
    const cheatOff = (!s || s.cheatMode !== 1) && list.some(c => c.cmd !== 'end' && c.cmd !== 'quit');   // 2026-08-30：end/quit 不受 cheat 门控（2026-09-10 补 quit——原漏排致只显示 quit 时仍提示"未开启"）
    box.innerHTML = '<div class="ch-title">🎛 控制台指令（点击填入 · 回车执行' + (cheatOff ? ' · ⚠ 未开启：先执行 cheat 1' : '') + '）</div>' +
      (list.length ? list.map(c =>
        '<div class="ch-item" data-cmd="' + c.cmd + '" data-param="' + (c.param || '') + '">' +
        '<span class="ch-cmd">' + c.cmd + (c.param ? ' <em>' + c.param + '</em>' : '') + '</span>' +
        '<span class="ch-desc">' + esc(c.desc) + '</span></div>').join('')
        : '<div class="ch-item"><span class="ch-desc">无匹配指令</span></div>') +
      (itemHits.length
        ? '<div class="ch-title">🧪 将获得 ' + itemHits.length + ' 项（点击填入 id）：</div>' + itemHits.map(it =>
          '<div class="ch-item" data-item="' + esc(it.id) + '">' +
          '<span class="ch-cmd">' + esc(it.name) + '</span>' +
          '<span class="ch-desc">id：' + esc(it.id) + ' · ' + esc(it.cost || '—') + ' · ' + esc(String(it.desc || '').slice(0, 42)) + (it.desc && it.desc.length > 42 ? '…' : '') + '</span></div>').join('')
        : (itemKw ? '<div class="ch-item"><span class="ch-desc">无匹配物品（试试 heal / fireball / 卷轴）</span></div>' : ''));
    box.style.display = 'block';
    box.querySelectorAll('.ch-item[data-cmd]').forEach(el => {
      el.onmousedown = e => e.preventDefault();   // 保持输入框焦点
      el.onclick = () => {
        const inp = $('consoleInput');
        inp.value = el.dataset.cmd + (el.dataset.param ? ' ' + el.dataset.param.split('|')[0] : '');
        inp.focus();
        renderConsoleHint();
      };
    });
    box.querySelectorAll('.ch-item[data-item]').forEach(el => {
      el.onmousedown = e => e.preventDefault();
      el.onclick = () => {
        const inp = $('consoleInput');
        inp.value = 'additem ' + el.dataset.item;
        inp.focus();
        renderConsoleHint();
      };
    });
  }

  /* ---------------- 阶段引擎（2026-08-26 阶段合并式 API：一轮互动 = 一个阶段） ----------------
     玩家操作全部暂存（pending）→ 收敛（单人 = 点「完成本轮行动」；多人 = 房主）→
     合并为一次请求 → DM 响应（模拟 = 关键词规则；正式 = LLM 返回 dmResponse JSON）→ 分发 → 下一阶段。
     核心语义：LLM 每轮看到全部玩家行动统一推进世界（token 高效 + 世界一致 + 联机串行）。
     作弊指令（cheat/fight 等）保持即时执行（UI 需要）+ 登记事件（DM 可见——用户场景"偷偷用了作弊码"） */
  let stage = null;
  function newStage() {
    /* 2026-10-20：阶段属于哪一局（移动自动合并时据此判断"这个 stage 还是不是当前会话的"）。 */
    stage = { seq: (stage ? stage.seq : 0) + 1, status: 'interacting', pending: [],
      campaignId: ((OD.session.get() || {}).campaignId) || '' };
    mergeFlight = false;   // 2026-10-21：开新阶段 = 上一轮已经落地 ⇒ 移动闸门同步解锁（读档也走这里重置）
    renderStageBar();
    if (mpIsHost()) OD.net.broadcastToRoom('stage.status', { seq: stage.seq, status: 'interacting' });   // 客机进入新阶段
  }
  /** 玩家操作 → pending 事件（不触发任何 AI 响应；多人时同事件广播到各客户端）
      2026-08-29 用户定稿：**全阻塞模型**——所有行动（消息/交易/调查/聊天/攻击）只暂存，不发 DM；
      合并时机仅两个：① 房主主动发送消息（send → scheduleAutoResolve(true)）② 战斗结束（battleEnded 自动）
      ⚠ 2026-09-24 用户第 4 项：带 `silent:true` 的事件**不进"待办/已阻塞"计数**（区域「前往」这类
      **系统状态变更**立即可见、却曾被算成"玩家提交的一项操作"，让玩家以为还没过去）。
      它**照旧进合并文本**给 DM（叙事连续性：DM 要知道队伍换了地方），只是不占"待办"名额。 */
  function stageAdd(evt) {
    const s = OD.session.get();
    if (!s || !s.campaignId) return null;   // 冒险会话未开始（建团/编辑器/测试）不登记；客机无会话不走此路径
    // 2026-09-02 修（用户竞态 A）：merging 中不再 newStage——原逻辑把旧 pending 清空 → 合并中的事件丢失；
    // merging 期间新事件直接追加当前 pending，合并响应后 doMerge 的 carry 自动挪入新阶段
    if (!stage) newStage();
    if (!stage.campaignId) stage.campaignId = s.campaignId;   // 老阶段补标记（移动自动合并的归属判据）
    stage.pending.push(evt);
    // 2026-09-14 用户改（推翻 09-12 的"任何暂存都作废"）：**暂存不清选项条**——技能/调查/交易/换区域都是
    // 本轮之内的动作，选项条要留着（真机痛点：先去清点背包再选，回头选项没了）。
    // 它的死点是**下一次合并会话请求**（doMerge / 客机 stage.status=merging 广播）——那时这轮才真的翻篇。
    lastCause = clipCause(stageEventLabel(evt));   // 2026-09-11 世界日志：玩家动作路径的 cause 来源
    renderStageBar();
    if (mpIsHost()) OD.net.broadcastToRoom('stage.pending', { labels: stage.pending.filter(e => e && !e.silent).map(stageEventLabel) });   // 客机阶段条同步（silent 不计）
    return evt;   // 2026-08-30：返回事件（消息撤回 id 关联）
  }

  /* ---------------- 世界事件日志（2026-09-11：世界的历史层） ----------------
     定位（关键）：**权威值 + 可裁剪轨迹**——npc.attitude/status 才是权威状态，日志是人类可读的变更轨迹，
     允许裁剪降级。**不是 event sourcing**：不写 replay/rebuild，裁掉日志不影响游戏正确性。
     写入：只有 logEvent 一个入口，由若干"语义收口点"调用（战斗结算/态度变更/区域切换/解锁/发放…），
           不是每个原始赋值点，也不给 stageAdd 建镜像（玩家动作 90% 不产生世界变化，建了会淹掉日志）。
     分层：hot 全量(≤60) → 机械聚合成 warm 章节(≤20) → cold 仅索引（明细永久丢弃）。
           机械聚合**不调 LLM**（每场一次摘要 API 的成本与二手失真都不值）。
     消费：① 世界历程面板 ② DM 上下文注入 ③ NPC 知识边界 ④ 检索底料。设计文档：docs/JS设计总览.md §3.21 */
  const LOG_HOT_MAX = 60;     // 热区上限（≈3~6 场）
  const LOG_FOLD = 40;        // 一次折叠条数
  const LOG_WARM_MAX = 20;    // 温区章节上限
  const LOG_CAUSE = 60;       // cause 截断长度
  const LOG_SNAP_HOT = 30;    // 进快照的热区条数（多人带宽）
  const LOG_TYPE_CN = { attitude: '态度', status: '状态', death: '死亡', grant: '获得', unlock: '线索', region: '行程', quest: '战绩', spawn: '登场' };
  let lastCause = '';         // 最近一次世界变化的"原因"（applyDmResponse 写 narrative；玩家动作路径写事件标签）

  function clipCause(x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, LOG_CAUSE); }
  function logStore(s) { return (s && s.worldLog) || (s.worldLog = { hot: [], warm: [], cold: null }); }
  /** 世界事件写入（唯一入口）
      type: attitude|status|death|grant|unlock|region|quest|spawn
      opts: { targetName, region, cause, derived }——derived = 系统派生（声誉传播等）→ 不再向外传播（防递归） */
  function logEvent(type, target, from, to, opts) {
    if (mpIsGuest()) return null;   // 客机只读镜像（写了也会被下次全量快照覆盖）
    const s = OD.session.get();
    if (!s || !s.campaignId) return null;
    const o = opts || {};
    const wl = logStore(s);
    const evt = {
      id: 'e' + (++s.logSeq),
      // 2026-09-25：允许调用方指定回合号（转移消耗会先把 turn 推进，事件仍应记在**出发时**的回合）
      turn: o.turn != null ? o.turn : (s.turn || 0),
      at: Date.now(),
      type: type,
      target: String(target == null ? '' : target),
      // 反规范化存名字：changeRegion 会整表重建 s.npcs，事后按 id 查不到名字（面板/检索都靠它）
      targetName: String(o.targetName || target || ''),
      region: o.region != null ? o.region : (s.regionId || ''),
      from: from == null ? null : from,
      to: to == null ? null : to
    };
    const cause = clipCause(o.cause != null ? o.cause : lastCause);
    if (cause) evt.cause = cause;
    if (o.derived) evt.derived = true;
    wl.hot.push(evt);
    maybeFoldLog(s, wl);
    propagateReputation(evt);   // 同阵营"会知道"的 NPC 态度联动（derived 条目不再传播 → 天然防环）
    return evt;
  }
  /** 折叠：hot 溢出 → 最老 LOG_FOLD 条聚合成 1 章节进 warm；warm 溢出 → 最老章节折进 cold 索引（明细丢弃） */
  function maybeFoldLog(s, wl) {
    if (wl.hot.length > LOG_HOT_MAX) {
      const gone = wl.hot.splice(0, LOG_FOLD);
      const ch = buildChapter(gone);
      ch.id = 'ch' + (++s.logSeq);   // 与 eN 同计数器 → 全局唯一（折叠后又折进 cold 也不会撞）
      wl.warm.push(ch);
      retargetTold(s, gone, ch.id);
    }
    while (wl.warm.length > LOG_WARM_MAX) foldToCold(wl, wl.warm.shift());
  }
  /** 机械聚合章节（不调 LLM）：按优先级挑 ≤6 行人类可读摘要 */
  function buildChapter(entries) {
    const types = {};
    entries.forEach(e => { types[e.type] = (types[e.type] || 0) + 1; });
    const t0 = entries.length ? entries[0].turn : 0;
    const t1 = entries.length ? entries[entries.length - 1].turn : 0;
    const lines = [];
    const deaths = [...new Set(entries.filter(e => e.type === 'death').map(e => e.targetName))];
    if (deaths.length) lines.push('✝ 死者：' + deaths.slice(0, 6).join('、'));
    const regs = [...new Set(entries.filter(e => e.type === 'region').map(e => e.targetName))];
    if (regs.length) lines.push('➤ 行程：' + regs.slice(0, 3).join(' → '));
    const big = entries.filter(e => e.type === 'attitude' && Math.abs((e.to || 0) - (e.from || 0)) >= 30).slice(0, 3);
    if (big.length) lines.push('⚡ 关系剧变：' + big.map(e =>
      e.targetName + ' ' + e.from + '→' + e.to + (e.cause ? '（' + e.cause.slice(0, 20) + '）' : '')).join('；'));
    const grants = [...new Set(entries.filter(e => e.type === 'grant').map(e => e.targetName))];
    if (grants.length && lines.length < 6) lines.push('🎁 获得：' + grants.slice(0, 6).join('、'));
    const clues = [...new Set(entries.filter(e => e.type === 'unlock').map(e => e.targetName))];
    if (clues.length && lines.length < 6) lines.push('🔑 线索：' + clues.slice(0, 6).join('、'));
    if (lines.length < 6) lines.push('…共 ' + entries.length + ' 条（' + Object.keys(types).map(k => LOG_TYPE_CN[k] || k).join(' / ') + '）');
    return { id: 'ch', n: entries.length, types: types, turn0: t0, turn1: t1, title: '第 ' + t0 + '~' + t1 + ' 回合', lines: lines.slice(0, 6) };
  }
  function foldToCold(wl, ch) {
    const c = wl.cold || (wl.cold = { count: 0, types: {}, firstTurn: ch.turn0, lastTurn: ch.turn1, toc: [] });
    c.count += ch.n || 0;
    Object.keys(ch.types || {}).forEach(k => { c.types[k] = (c.types[k] || 0) + ch.types[k]; });
    if (ch.turn0 < c.firstTurn) c.firstTurn = ch.turn0;
    if (ch.turn1 > c.lastTurn) c.lastTurn = ch.turn1;
    c.toc.push(ch.title);
    if (c.toc.length > 60) c.toc = c.toc.slice(-60);
  }
  /** 折叠时把 NPC 的 told 引用重映射为章节 id（防 NPC 失忆——NPC 知识边界用） */
  function retargetTold(s, gone, chId) {
    const ids = new Set(gone.map(e => e.id));
    (s.npcs || []).forEach(n => {
      if (!Array.isArray(n.told) || !n.told.length) return;
      let hit = false;
      const next = n.told.map(id => { if (ids.has(id)) { hit = true; return chId; } return id; });
      if (hit) n.told = [...new Set(next)];
    });
  }
  /** 快照切片（多人：日志必须裁剪——renderSide 每次状态变更都全量广播） */
  function logSliceForSnapshot(s) {
    const wl = (s && s.worldLog) || { hot: [], warm: [], cold: null };
    return { hot: (wl.hot || []).slice(-LOG_SNAP_HOT), warm: (wl.warm || []).slice(-LOG_WARM_MAX), cold: wl.cold || null };
  }
  function getWorldLog() { const s = OD.session.get(); return s ? logStore(s) : { hot: [], warm: [], cold: null }; }
  /** 态度变化原因（从日志派生——npc.attitude 是权威值，日志只是轨迹） */
  function attitudeReasons(npcId, limit) {
    const s = OD.session.get();
    if (!s) return [];
    const wl = logStore(s);
    const out = [];
    for (let i = wl.hot.length - 1; i >= 0 && out.length < (limit || 3); i--) {
      const e = wl.hot[i];
      if (e.type === 'attitude' && e.target === npcId) out.push(e);
    }
    return out;
  }
  function foldWarmNow() { const s = OD.session.get(); if (s) maybeFoldLog(s, logStore(s)); }
  /** 一行日志的纯文本形式（DM 上下文用——**不转义**，与面板用的 worldLogLine 区分） */
  function logLineText(e) {
    const tag = LOG_TYPE_CN[e.type] || e.type;
    let delta = '';
    if (e.from != null && e.to != null) delta = ' ' + e.from + '→' + e.to;
    else if (e.to != null) delta = ' ' + e.to;
    return '第 ' + e.turn + ' 回合 · ' + tag + ' · ' + e.targetName + delta + (e.cause ? ' —— ' + e.cause : '');
  }
  /** 检索相关历史（2026-09-11 阶段三：DM 从"记"变成"查"）
      20 行纯函数打分，**不做向量**——维度是结构化的：涉及实体 / 类型权重 / 时间近因。
      实测不够用先加实体别名表，不引 embedding。 */
  function retrieveWorldHistory(s, campaign, mergedText, limit) {
    const wl = logStore(s);
    const ents = new Set();
    (s.npcs || []).forEach(n => n.name && ents.add(n.name));
    OD.allNpcs(s, campaign).forEach(n => n.name && ents.add(n.name));   // 2026-09-14：含运行时新建/已登场（检索底料）
    (s.party || []).forEach(p => p.name && ents.add(p.name));
    OD.allRegions(s, campaign).forEach(r => r.name && ents.add(r.name));   // 2026-09-14：含运行时新建（检索底料）
    OD.allQuestItems(s, campaign).forEach(q => q.name && ents.add(q.name));
    const text = String(mergedText || '');
    const nearTurns = (s.turn || 0) - 20;
    const scored = wl.hot.map(e => {
      let score = 0;
      if (e.targetName && ents.has(e.targetName)) score += 3;
      if (e.targetName && e.targetName.length >= 2 && text.indexOf(e.targetName) !== -1) score += 3;
      if (e.type === 'death' || e.type === 'region' || e.type === 'unlock') score += 2;
      if (e.cause) { for (const nm of ents) { if (nm.length >= 2 && e.cause.indexOf(nm) !== -1) { score += 2; break; } } }
      if (e.turn > nearTurns) score += 1;
      return { e, score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
    const out = scored.slice(0, limit || 8).map(x => x.e);
    // 时间近因保底：高分条目不足时补最近几条（"刚发生的事"不该因为没命中实体而缺席）
    if (out.length < 6) {
      wl.hot.slice(-6).reverse().forEach(e => { if (out.indexOf(e) === -1 && out.length < (limit || 8)) out.push(e); });
    }
    return out;
  }
  /** 温区章节检索：摘要行命中实体名 → ≤limit 章（强制含最近一章，保证远期记忆连续） */
  function retrieveWarmChapters(s, campaign, limit) {
    const wl = logStore(s);
    const warm = (wl.warm || []).slice().reverse();
    if (!warm.length) return [];
    const ents = [];
    (s.npcs || []).forEach(n => n.name && ents.push(n.name));
    OD.allNpcs(s, campaign).forEach(n => n.name && ents.push(n.name));   // 2026-09-14：含运行时新建/已登场
    (s.party || []).forEach(p => p.name && ents.push(p.name));
    const hit = warm.filter(ch => {
      const t = (ch.lines || []).join(' ');
      return ents.some(nm => nm.length >= 2 && t.indexOf(nm) !== -1);
    });
    const out = hit.slice(0, limit || 3);
    if (out.indexOf(warm[0]) === -1) out.push(warm[0]);
    return out;
  }
  /** 任务进度文本（2026-09-11）：DM 此前**完全看不到任务**——系统提示 15 段里没有任务，
      DM 不知道玩家做到第几步（长冒险"主线跑飘"的直接原因之一）。
      ✓ 由 s.clearedEncounters 判定（步骤关联的遭遇已通关）。 */
  function questProgressText(s, campaign) {
    const quests = OD.allQuests(s, campaign);   // 2026-09-14：含运行时新建支线（阶段 4 落地后自动进 DM 视野）
    if (!quests.length) return '';
    const cleared = new Set(s.clearedEncounters || []);
    return quests.map(q => (q.main ? '主线' : '支线') + '「' + q.title + '」：' +
      (q.steps || []).map((st, i) => (i + 1) + '.' + (st.desc || '') + (st.encounterId && cleared.has(st.encounterId) ? '✓' : '')).join(' / ')
    ).join('；');
  }

  /* ---------------- NPC 知识边界与声誉（2026-09-11：NPC 连续人格） ----------------
     一个 NPC 只该知道他可能知道的事——村民不会知道你在二十里外干了什么。
     三条规则：① 发生在他所在区域的事 ② 直接涉及他的事 ③ 玩家明确告诉他的事。
     ①② 纯派生（不落库，比对 evt.region / evt.target 即可），只有 ③ 需要存储（n.told）。
     不存完整的 knows 数组——那需要事件产生时双写维护，必然漂移。 */
  function npcRegion(n) {
    const s = OD.session.get();
    if (!n) return '';
    if (n.region) return n.region;   // 档案 NPC：建团时就定了归属区域
    const sp = (s && s.spawned) || {};   // 龙套：按 spawned 记录的位置反查
    return Object.keys(sp).find(rid => (sp[rid] || []).includes(n.id)) || '';
  }
  /** 该 NPC 知道的世界事件（倒序，≤limit 条）——① 本区域 ② 涉及他 ③ 玩家告诉他的 */
  function npcKnowsEvents(n, limit) {
    const s = OD.session.get();
    if (!s || !n) return [];
    const wl = logStore(s);
    const region = npcRegion(n);
    const told = new Set(n.told || []);
    const out = [];
    for (let i = wl.hot.length - 1; i >= 0 && out.length < (limit || 6); i--) {
      const e = wl.hot[i];
      if (e.target === n.id || told.has(e.id) || (region && e.region === region)) out.push(e);
    }
    return out;
  }
  /** NPC 可见的世界知识 = 他关联的词条（links）∪ 常驻词条 ∪ 玩家已解锁词条
      （2026-09-11 修：原 npcReply 注入世界书**全量**——村口的乞丐知道全部剧情线索） */
  function npcVisibleEntries(n) {
    const s = OD.session.get();
    if (!s) return [];
    const links = new Set((n && n.links) || []);
    const unlocked = new Set(s.unlockedEntries || []);
    return OD.allEntries(s, OD.findScript(s.script), OD.findWorldbook(s.worldbook))
      .filter(e => e && e.name && (links.has(e.id) || e.priority === 'constant' || unlocked.has(e.id)));   // 2026-09-14：含运行时新建线索
  }
  /** 知识边界规则③的写入：玩家在对话里提到某个事件的实体名 → 该 NPC 从此"知道"它
      （朴素 indexOf 命中，复用 scanWorldbook 的既有习惯，不引入新机制） */
  function markToldByMention(n, text) {
    const s = OD.session.get();
    if (!s || !n || !text) return;
    const npc = (s.npcs || []).find(x => x.id === n.id);
    if (!npc) return;
    const t = String(text);
    const wl = logStore(s);
    let hit = false;
    wl.hot.forEach(e => {
      if (!e.targetName || e.targetName.length < 2 || t.indexOf(e.targetName) === -1) return;
      if (!Array.isArray(npc.told)) npc.told = [];
      if (npc.told.indexOf(e.id) === -1) { npc.told.push(e.id); hit = true; }
    });
    if (hit) renderSide();
  }
  /** 跨 NPC 声誉传播（2026-09-11）：你杀了 A，同阵营且"会知道"的 B 态度联动
      只做一跳 + derived 标记（derived 不再向外传播）→ 数学上不可能成环 */
  function propagateReputation(evt) {
    if (!evt || evt.derived) return;
    const delta = (evt.type === 'death') ? -40
      : (evt.type === 'attitude' && typeof evt.from === 'number' && typeof evt.to === 'number')
        ? (evt.to - evt.from) : 0;
    if (!delta || Math.abs(delta) < 20) return;   // 只传播剧变（小波动是本地的）
    const s = OD.session.get();
    if (!s) return;
    const actor = (s.npcs || []).find(x => x.id === evt.target);
    if (!actor || !actor.faction || actor.faction === '中立') return;
    const region = evt.region || (actor && actor.region) || '';
    (s.npcs || []).forEach(b => {
      if (b.id === evt.target || b.status === 'dead') return;
      if (b.faction !== actor.faction || b.faction === '中立') return;
      if (region && npcRegion(b) && npcRegion(b) !== region) return;   // 不在同一区域就还不知道
      const prev = b.attitude != null ? b.attitude : 50;
      const next = OD.attitudeClamp(prev + Math.round(delta * 0.5));   // gr190：区间 [−100,100] 的唯一钳制入口
      if (next === prev) return;
      b.attitude = next;
      logEvent('attitude', b.id, prev, next, {
        targetName: b.name, derived: true,
        cause: '听闻了 ' + actor.name + ' 的遭遇（' + actor.faction + '同阵营）'
      });
    });
  }
  /** dmHistory 存的**瘦身版** DM 响应：去掉纯 UI 字段（options），dmNote 截断到 200 字。
      目的是压住历史体积——它直接决定输入 token，顶爆上下文时模型会把输出截断成半截 JSON。 */
  function slimDmResp(resp) {
    const o = {};
    ['narrative', 'grants', 'triggers', 'worldDelta', 'take', 'spawn', 'reveals', 'progress', 'rollRequest', 'chapterAdvance']
      .forEach(k => {
        const v = resp[k];
        if (v == null) return;
        if (Array.isArray(v) && !v.length) return;   // 空数组不存
        o[k] = v;
      });
    if (resp.dmNote) o.dmNote = String(resp.dmNote).slice(0, 200);
    if (Array.isArray(resp.unlockRegions) && resp.unlockRegions.length) o.unlockRegions = resp.unlockRegions.slice(0, 3);
    return JSON.stringify(o);
  }
  /** 合并调度（2026-08-29 仅两处调用：房主发消息立即 / 战斗结束立即） */
  function scheduleAutoResolve(immediate) {
    const s = OD.session.get();
    if (!s || !s.campaignId) return;
    resolveStage();
  }
  function stageEventLabel(evt) {
    const who = evt.player ? '[' + evt.player + '] ' : '';
    switch (evt.type) {
      case 'dm-msg': return who + '向 DM 发消息（暂存，本轮统一回复）';
      case 'npc-chat': return who + '与 ' + (evt.npcName || 'NPC') + ' 聊天' + (evt.reply ? '（NPC 已回应）' : '（暂存）');   // 2026-08-31：回应挂上后显示已回应
      case 'trade': return who + '完成交易（暂存）';
      case 'use-item': return who + '使用物品：' + (evt.itemName || '');
      case 'drop-item': return who + '丢弃物品：' + (evt.itemName || '');
      case 'equip': return who + '装备：' + (evt.itemName || '') + (evt.slotName ? '→' + evt.slotName : '');
      case 'unequip': return who + '卸下装备：' + (evt.itemName || '');
      case 'learn-spell': return who + '学习法术：' + (evt.spellName || '');
      case 'levelup': return who + '升级（习得 ' + (evt.learned || '') + '）';
      case 'cheat': return who + '使用指令：' + (evt.text || '');
      case 'move': return who + (evt.text || '探索行动');
      // gr180：叙事施法（敲击术开门等）——「有明确施法，此次合并必过 1 回合」（用户口径）
      case 'cast': return who + '施放「' + (evt.spellName || '法术') + '」' + (evt.target ? '（目标：' + evt.target + '）' : '');
      // gr181：复生 / 处决（用户：「复生没进合并请求消息队列？」）
      case 'revive': return who + '复生：' + (evt.npcName || 'NPC') + (evt.how ? '（' + evt.how + '）' : '');
      case 'execute': return who + '处决了 ' + (evt.npcName || 'NPC');
      // gr188 H1：搜刮地面（尸体/散落物）进合并队列——DM 得知道队伍拿了什么、从哪儿拿的
      case 'loot': return who + '搜刮了' + (evt.targetKind || '地面') + '「' + (evt.groundName || '') + '」：' + (evt.items || '');
      // gr188 item4：召唤物的出场/消散、战前增益的施放与到期也进合并队列（见 evtToDmText 注释）
      case 'summon': return who + '召唤了 ' + (evt.summonName || '召唤物') + (evt.count > 1 ? ' ×' + evt.count : '');
      case 'dismiss': return who + '遣散了召唤物 ' + (evt.summonName || '');
      case 'effect-end': return '效果到期：' + (evt.effects || '');
      case 'join': return (evt.player || '一位玩家') + ' 加入了冒险（本轮告知 DM）';
      case 'leave-party': return (evt.memberName || '一名队友') + ' 被房主移出了队伍';
      case 'battle': return '战斗结束：' + (evt.summary || '');
      case 'short-rest': return '短休：' + (evt.summary || '');
      case 'long-rest': return '长休：' + (evt.summary || '');
      case 'inspect': return who + '调查了 ' + (evt.npcName || 'NPC');
      case 'attack-npc': return who + '攻击了 ' + (evt.npcName || 'NPC') + '（触发战斗）';
      case 'steal': return who + '偷窃 ' + (evt.npcName || 'NPC') + (evt.outcome || '');
      case 'roll': return who + '完成检定：' + (evt.skill || evt.stat || '') + '（' + (evt.success ? '成功' : '失败') + '）';
      /* 2026-10-14 用户第 2 条：逃离战斗（成功/失败都登记——用户点名要进合并队列） */
      case 'flee': return '🏃 ' + (evt.escaped ? '队伍脱离了战斗' : '队伍试图逃离但被咬住') +
        '（' + (evt.bestName || '全队') + ' 代掷 d20=' + (evt.roll == null ? '?' : evt.roll) +
        (evt.best >= 0 ? '+' : '') + (evt.best == null ? '' : evt.best) + ' vs DC ' + (evt.dc == null ? '?' : evt.dc) + '）';
      default: return who + evt.type;
    }
  }
  /** 事件 → DM 可见文本（合并请求的内容） */
  function evtToDmText(evt) {
    const who = evt.player ? '[' + evt.player + ']' : '队伍';
    switch (evt.type) {
      case 'dm-msg': return who + ' 对 DM 说：' + evt.text +
        (evt.pick ? '（**从你给的建议选项里选的**' + (evt.pick.check ? '，该选项对应「' + evt.pick.check + '」检定' : '，该选项无需检定') + '）' : '');
      case 'npc-chat': return who + ' 与 ' + (evt.npcName || 'NPC') + ' 交谈：' + (evt.text || '') +
        (evt.reply ? '；NPC 回应：' + evt.reply : '');   // 2026-08-31：NPC 原文回应进合并请求（LLM DM 感知聊天内容）
      case 'trade': return who + ' 完成了交易（' + (evt.summary || '') + '）';
      case 'use-item': return who + ' 使用了物品：' + (evt.itemName || '');
      case 'drop-item': return who + ' 丢弃了物品：' + (evt.itemName || '');
      case 'equip': return who + ' 装备了：' + (evt.itemName || '') + (evt.slotName ? '（' + evt.slotName + '）' : '');
      case 'unequip': return who + ' 卸下了装备：' + (evt.itemName || '');
      case 'learn-spell': return who + ' 学习了法术：' + (evt.spellName || '');
      case 'levelup': return who + ' 升级了（习得：' + (evt.learned || '') + '）';
      case 'cheat': return who + ' 使用了指令：' + (evt.text || '');
      case 'move': return who + ' ' + (evt.text || '进行了探索');
      /* gr180：**叙事施法**进合并文本——DM 必须知道「谁施了什么法术、对哪儿、结果如何」，
         而且这次合并**占 1 回合**（别再让 DM 以为队伍什么都没做）。 */
      case 'cast': return who + ' 施放了「' + (evt.spellName || '法术') + '」' +
        (evt.target ? '（目标：' + evt.target + '）' : '') + (evt.outcome ? '：' + evt.outcome : '') + '（占 1 回合）';
      /* gr181：**复生**必须让 DM 知道——他上一轮可能刚写过「某人倒下」，这轮那人又站起来了；
         不告诉他，叙事就会自相矛盾（那具尸体还被继续描述成死的）。 */
      case 'revive': return who + ' 复生了 ' + (evt.npcName || 'NPC') + '（用「' + (evt.how || '复生法术') + '」' +
        '——他现在**活着**、HP 1；态度与阵营不变。此后请按活人写他）。';
      case 'execute': return who + ' **处决**了 ' + (evt.npcName || 'NPC') + '——他已死亡（尸体留在原地）。';
      /* gr188 H1：**搜刮**——DM 得知道队伍拿了什么、从哪儿拿的；有主尸体的搜刮还可能触发同阵营态度（那条另走 worldLog/系统消息）。 */
      case 'loot': return who + ' 搜刮了' + (evt.targetKind || '地面') + '「' + (evt.groundName || '') + '」：' +
        (evt.items || '（空）') + '（已入队伍背包）。';
      /* gr188 item4（用户问「召唤、预释放 buff 的释放和过期，没进合并式请求，有没有必要」）：
         有必要——DM 的叙事一直建立在"场上有什么、谁能做什么"上，不告诉他就会自相矛盾
         （把场上的召唤物写成"只有你们几个"、把已加速的人按常速写、把已过期的护盾当还在）。
         与 gr181 的 revive/execute 是同一条口径：**改变世界状态的玩家行动都要让 DM 看见**。 */
      case 'summon': return who + ' 召唤了 ' + (evt.summonName || '召唤物') +
        (evt.count > 1 ? ' ×' + evt.count : '') + '——它**现在就在队伍里**（长休后消散）；此后叙事请把它当成在场的一员。';
      case 'dismiss': return who + ' **遣散**了召唤物 ' + (evt.summonName || '') + '——它已离开，此后请不要再把它写成在场。';
      case 'effect-end': return '以下效果**已到期消失**：' + (evt.effects || '') + '（此后不要再按"还在生效"写）。';
      // 2026-09-14 用户需求：真人加入冒险要告诉 DM（否则 DM 完全不知道队伍多了一个人，
      // 叙事里既不会介绍、也不会给他留位置）
      case 'join': return '【玩家加入】' + (evt.player || '一位玩家') + ' 加入了冒险。现在的队伍：' +
        (evt.party || '') + '。请在下一次叙事里自然地把这位新成员带进来（不要当作他一直在场）。';
      case 'leave-party': return '【队友离队】' + (evt.memberName || '一名队友') +
        ' 已被房主移出冒险队伍——此后叙事里**不要再把他写成在场**，也不要再给他安排行动或发言。';
      case 'battle': return '战斗结束：' + (evt.summary || '') + '；参战 NPC：' + (evt.npcFate || '') + '；队伍：' + (evt.party || '');
      /* 2026-10-14 用户第 2 条：撤离也是剧情的转折点——DM 要知道队伍**主动撤了**（不是打赢了）。 */
      case 'flee': return who + (evt.escaped
        ? ' 带队撤离了这场战斗（全队组检定 d20=' + (evt.roll == null ? '?' : evt.roll) + '，' + (evt.bestName || '全队') + ' 加值 ' + (evt.best == null ? '?' : evt.best) + '，对抗 DC ' + (evt.dc == null ? '?' : evt.dc) + ' 成功）——**敌人没有被击败**，它们还在原地；请按「队伍撤退到安全处」继续叙事'
        : ' 试图逃离战斗但失败了（d20=' + (evt.roll == null ? '?' : evt.roll) + ' + ' + (evt.best == null ? '?' : evt.best) + ' vs DC ' + (evt.dc == null ? '?' : evt.dc) + '）——战斗仍在继续，请按「被死死咬住」继续叙事');
      case 'short-rest': return who + ' 进行了短休（' + (evt.summary || '') + '）';
      case 'long-rest': return who + ' 进行了长休（' + (evt.summary || '') + '）';
      case 'inspect': return who + ' 调查了 ' + (evt.npcName || 'NPC');
      case 'attack-npc': return who + ' 攻击了 ' + (evt.npcName || 'NPC') + '——' + (evt.npcId ? '已触发战斗，战况见下' : '');
      case 'steal': return who + ' 偷窃 ' + (evt.npcName || 'NPC') + '：' + (evt.outcome || '');
      case 'roll': return who + ' 完成 ' + (evt.skill || evt.stat || '') + ' 检定（DC ' + evt.dc + '，掷出 ' + evt.total + '）——' + (evt.success ? '成功' : '失败') + (evt.desc ? '；' + evt.desc : '');
      default: return who + ' ' + evt.type;
    }
  }
  function renderStageBar() {
    const bar = $('stageBar');
    if (!bar) return;
    bindStageHover();   // 2026-09-01 悬浮阻塞消息面板（一次性绑定）
    if (mpIsGuest()) {
      // 客机：阶段条 = 房主广播（无本地 stage）
      if (mpBattle) { renderBattleBanner(true); return; }
      if (!mpStage) { bar.style.display = 'none'; return; }
      bar.style.display = '';
      $('stageInfo').textContent = '阶段 ' + mpStage.seq + ' · ' +
        (mpStage.status === 'interacting' ? '互动中' : mpStage.status === 'merging' ? '合并请求中…' : '处理中');
      $('stagePending').textContent = (mpStage.labels || []).length
        ? '已阻塞 ' + mpStage.labels.length + ' 项：' + mpStage.labels.slice(0, 2).join('；') + '…（🖱 悬浮查看全部）'
        : '（无操作）';
      $('btnStageResolve').style.display = 'none';   // 收敛权在房主
      return;
    }
    if (!stage) { bar.style.display = 'none'; return; }
    bar.style.display = '';
    $('stageInfo').textContent = '阶段 ' + stage.seq + ' · ' +
      (stage.status === 'interacting' ? '互动中' : stage.status === 'merging' ? '合并请求中…' : '处理中');
    // 2026-08-29 全阻塞模型：所有行动暂存——房主发送消息（或点按钮）结束本轮统一回复；单人同模型（发消息即结束）
    // 2026-09-01 用户：消息多时阶段条挤爆 → 只显前 2 条 + 悬浮面板看全部
    /* 2026-09-24 用户第 4 项：`silent` 事件不占"待办"名额（区域前往 = 系统通报，不是玩家待批的操作）。
       ⚠ 只影响**显示与计数**；`doMerge(stage.pending)` 照旧拿到全部事件（DM 仍知道队伍换了地方）。 */
    const visPend = stage.pending.filter(e => e && !e.silent);
    $('stagePending').textContent = visPend.length
      ? '已阻塞 ' + visPend.length + ' 项：' + visPend.slice(0, 2).map(e => stageEventLabel(e)).join('；') +
        (visPend.length > 2 ? '…' : '') + '（🖱 悬浮查看全部）'
      : '（无操作——发送消息开始互动）';
    const btn = $('btnStageResolve');
    // 2026-08-29 用户：剧情前进彻底交给按钮（单人/房主都显示；客机隐藏——收敛权在房主）
    btn.style.display = mpIsGuest() ? 'none' : '';
    btn.disabled = stage.status !== 'interacting';
    btn.textContent = visPend.length ? '结束本轮（' + visPend.length + ' 项）▸' : '前进 ▸';
  }
  /** 2026-09-01 阻塞消息悬浮面板：鼠标悬停阶段条 → 快速查看全部已阻塞消息（房主预览合并式请求内容——
      消息多时阶段条只显前 2 条，悬浮看完整列表）。终端式消息流（自动滚到底，最新消息始终可见）；
      鼠标移入面板不消失（延迟隐藏 250ms）。一次性绑定（dataset 防重）。 */
  let stageHoverTimer = null;
  function bindStageHover() {
    const bar = $('stageBar');
    if (!bar || bar.dataset.hoverBound) return;
    bar.dataset.hoverBound = '1';
    const hideTip = () => {
      const tip = document.querySelector('#stageHoverTip');
      if (tip) tip.style.display = 'none';
    };
    bar.onmouseenter = () => {
      clearTimeout(stageHoverTimer);
      const labels = mpIsGuest()
        ? (mpStage && mpStage.labels || [])
        : (stage && stage.pending && stage.pending.length
          ? stage.pending.filter(e => e && !e.silent).map(e => stageEventLabel(e)) : []);
      if (!labels.length) return;
      let tip = document.querySelector('#stageHoverTip');   // 2026-09-01 用 querySelector（getElementById 在测试 stub 下永不返回 null → 创建块不执行）
      if (!tip) {
        tip = document.createElement('div');
        tip.id = 'stageHoverTip';
        tip.className = 'stage-hover-tip';
        document.body.appendChild(tip);
        tip.onmouseenter = () => clearTimeout(stageHoverTimer);   // 移入面板：取消隐藏
        tip.onmouseleave = () => { stageHoverTimer = setTimeout(hideTip, 250); };
      }
      tip.innerHTML = '<div class="pht">📋 已阻塞消息（' + labels.length + ' 项——发送消息后一并交 DM）</div>' +
        labels.map(l => '<div class="phl">· ' + esc(l) + '</div>').join('');
      // 2026-09-01 用户：向下展开看不到（阶段条在底部）——先隐藏测量高度，再定位到阶段条**上方**
      tip.style.visibility = 'hidden';
      tip.style.display = 'block';
      const th = tip.offsetHeight || 220;   // stub 无 offsetHeight → 兜底 220
      tip.style.visibility = 'visible';
      const r = bar.getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 420)) + 'px';
      tip.style.top = Math.max(8, r.top - th - 8) + 'px';   // 向上展开
      tip.scrollTop = tip.scrollHeight;   // 2026-09-01 终端式：自动滚到底（最新消息在底部始终可见）
    };
    bar.onmouseleave = () => { stageHoverTimer = setTimeout(hideTip, 250); };   // 延迟隐藏——给鼠标移到面板留时间
  }
  /** 收敛：合并全部暂存事件 → DM 响应 → 分发 → 下一阶段
      （正式 LLM：buildMergeRequest(stage) → 一次 API 请求 → dmResponse JSON） */
  /* 2026-09-02（用户竞态问题 A）：合并请求令牌 + 在途 abort——
     战斗结束插队重发：abort 旧 LLM 请求（fetch 真正停止）→ 全部 pending 事件（上次内容+新战斗事件合成一个列表）重新发送；
     旧令牌响应（mySeq !== mergeSeq）丢弃——不分发不 newStage 不记录历史 */
  let mergeSeq = 0;
  let mergeAbort = null;
  /* 2026-10-21 用户（真机）：「合并请求未返回，肯定有个 flag 变量之类的东西，这玩意判定 false 的时候，
     直接阻塞玩家的移动动作就好了，别想太复杂」。
     ⚠ 旧判据是 `stage.status === 'merging' && stage.campaignId === s.campaignId`——读档/换团后
     两边 campaignId 不一致就会**静默放行**（用户真机复现：「点结束本轮，然后去区域移动，还是能移动」）。
     ⇒ 改用**显式的在途标记**：请求发出即 true，响应落地 / 失败 / 被插队取代才 false。
     归属不一致不再"放行"，而是靠下面的 `reqCampaign` 把**旧会话的响应**整个丢弃（见 doMerge）。 */
  let mergeFlight = false;
  function resolveStage() {
    if (!stage || stage.status !== 'interacting') return;   // 守卫：玩家消息不插队（merging 中忽略）
    doMerge(stage.pending);
  }
  /** 战斗结束插队合并（battleEnded 专用）：merging 中也强制重发（abort 在途 + 合成全部事件） */
  function resolveStageForce() {
    if (!stage || stage.status === '处理中') return;
    if (mpIsGuest()) return;   // 收敛权在房主（API 单点；客机无会话）
    doMerge(stage.pending, true);
  }
  function doMerge(events, force) {
    if (mpIsGuest()) return;   // 收敛权在房主（API 单点；客机无会话）
    /* 2026-10-20：自动合并可能在"会话已结束/读档切走"后触发（例如移动后的异步请求）——
       没有会话就别发 API，并把阶段状态放回 interacting（不然行程条永远卡"合并请求中"）。 */
    {
      const s0 = OD.session.get();
      if (!s0 || !s0.campaignId) {
        if (stage) { stage.status = 'interacting'; try { renderStageBar(); } catch (e) {} }
        return;
      }
    }
    /* 2026-09-24 修（**全量回归抓到的真 bug**）：`events` 就是 `stage.pending` **同一个数组**
       （`resolveStage`/`resolveStageForce` 都是直传 `stage.pending`），而 merging 飞行期间
       `stageAdd` 的新事件（偷窃/交易/聊天…）也 push 进**它** ⇒ 下面 `!events.includes(e)` **恒为 false、
       carry 恒为空** ⇒ 2026-09-02 那条"合并期间新事件挪入新阶段"的修法实际是**死代码**：
       飞行期间玩家的操作会随 `newStage()` 一起丢掉（全量表现为 `pending=[]`；
       单跑碰巧在 newStage 之后才登记才看起来是绿的——典型"赌时序"假绿）。
       修：入口取**快照**，carry 按快照比对（合并请求正文同用快照，语义等价）。 */
    const seen = events.slice();
    const mergedText = seen.map(evtToDmText).join('\n');
    // 2026-08-31 撤回验证：合并请求内容打印（F12 控制台看撤回的消息是否已被剔除）
    if (OD.panelGame && OD.panelGame.consoleLog) {
      OD.panelGame.consoleLog('📤 合并请求 ' + events.length + ' 项：\n' + (mergedText || '（空——仅无操作结束本轮）') +
        (force && mergeAbort ? '（⚠ 战斗结束插队——已撤回上一个进行中的请求）' : ''));
    }
    stage.status = 'merging';
    mergeFlight = true;   // 2026-10-21：在途标记（移动拦截的唯一判据，见 mergeInFlight）
    // 2026-09-14：**合并会话请求一发出，上一轮的选项条作废**（用户定的生命周期终点）——
    // 此刻这轮翻篇了，旧选项再点就是串到新一轮上；新一轮的选项由 DM 回复重新给（见 appendMsg）。
    clearDmOptions();
    renderStageBar();
    if (mpIsHost()) OD.net.broadcastToRoom('stage.status', { seq: stage.seq, status: 'merging' });
    const mySeq = ++mergeSeq;
    if (force && mergeAbort) { mergeAbort.abort(); mergeAbort = null; }   // 撤回在途请求（fetch 停止——省 token）
    const ac = new AbortController();
    mergeAbort = ac;
    setTimeout(async () => {   // 请求延迟（模拟 = 关键词规则；真实 LLM = API 请求）
      try {
        /* 2026-10-20：延迟期间会话可能已经结束/切走（测试收尾、退团、读档）——别把 null 塞进 DM 请求。 */
        const sPre = OD.session.get();
        if (!sPre || !sPre.campaignId) {
          mergeFlight = false;
          if (stage) { stage.status = 'interacting'; try { renderStageBar(); } catch (e) {} }
          return;
        }
        /* 2026-10-21：请求**发起时**的会话归属——响应回来时若已经读档/换团，这一整份响应必须丢弃
           （否则旧会话的 DM 叙事会写进新存档）。 */
        const reqCampaign = sPre.campaignId;
        const resp = await simulateDmResponse(mergedText, seen, ac.signal);
        if (mySeq !== mergeSeq) return;   // 2026-09-02 已被更新的请求取代（战斗结束插队）→ 丢弃本次响应
        mergeAbort = null;
        // 2026-09-02（C：LLM 累积上下文）——每轮有效合并记录 user+assistant 到 dmHistory（窗口 20 轮 = 40 条）
        const s = OD.session.get();
        /* 2026-10-20：请求在途时会话被结束/切走（读档、退团、测试收尾）⇒ 直接丢弃这次响应，
           并把阶段放回 interacting（否则行程条永远卡在"合并请求中"、移动被一直挡）。
           2026-10-21：**读档到另一份存档**（campaignId 变了）同样丢弃——旧会话的 DM 叙事
           绝不能写进新档（用户真机：房间中加载另一份存档后，第 4 槽位莫名被本机控制）。 */
        if (!s || !s.campaignId || (reqCampaign && s.campaignId !== reqCampaign)) {
          mergeFlight = false;
          if (stage) { stage.status = 'interacting'; try { renderStageBar(); } catch (e) {} }
          return;
        }
        s.turn = (s.turn || 0) + 1;   // 2026-09-11 世界日志时间轴：一次 DM 合并 = 一回合（持久化）
        /* 2026-10-09 用户第 30 条：开了"法术位无限"就每回合补满（与 cheat spellslots 1 同一开关）。 */
        if (s.infiniteSlots) { try { refillPartyResources(s); } catch (e) {} }
        /* 2026-09-28 用户：「自动存档在每个团合并请求次数达到 10 次后，都会自动覆盖一次。」
           ⚠ 用**独立计数** `dmMerges`，不用 `s.turn`——`s.turn` 还会被区域移动按段加（`travelTo` 里
           `s.turn += turns`，一次可能 +10），拿它取模会**跳过**整十点。 */
        s.dmMerges = (s.dmMerges || 0) + 1;
        if (s.dmMerges % 10 === 0) { try { OD.session.autoSave(); } catch (e) {} }
        const hist = s.dmHistory || (s.dmHistory = []);
        // 2026-09-12 瘦身（用户实测：LLM 输出被截断成半截 JSON——输入顶到模型上下文了）：
        // 原来存 `JSON.stringify(resp)` 整份，其中 **dmNote**（内部说明，常上千字）和 **options**
        // （纯 UI 建议，DM 不需要看自己上轮给过什么）占了大头。20 轮下来历史能到几万字。
        hist.push({ role: 'user', content: mergedText }, { role: 'assistant', content: slimDmResp(resp) });
        if (hist.length > 40) s.dmHistory = hist.slice(-40);
        applyDmResponse(resp, events);
        /* 2026-11-21 AI v2：每次合并/剧情节点生图由 artAuto 统一编排（房主才执行）。 */
        try { if (OD.artAuto && OD.artAuto.onMerge) OD.artAuto.onMerge(s, resp, mergedText); } catch (e) {}
        /* 2026-09-24 用户第 5 项：**一次合并请求 = 一回合**——战前增益的 duration 在这里递减
           （s.turn 上面已经 ++ 过了，语义一致）。放在 applyDmResponse 之后：本轮刚放的 buff
           不会在 DM 回话之前就被吃掉一回合。 */
        if (tickWorldEffects(1).length) renderSide();
        // 2026-09-02 修（用户竞态问题）：合并请求飞行期间（LLM 响应 10-30s）玩家操作（偷窃/交易/聊天等）
        // 已 stageAdd 进旧 pending——newStage 清空会丢——先挪出新事件（seen 快照之外的）再开新阶段
        // ⚠ 2026-09-24：比对面必须是 `seen`（入口快照），用 `events` 会恒空（见函数头注释）
        const carry = stage.pending.filter(e => !seen.includes(e));
        newStage();
        carry.forEach(e => stageAdd(e));
        /* 2026-10-21：这一轮真的落地了才解锁移动（被插队取代的旧请求不许在这里清，否则
           新一轮在途期间移动又会被放行——用 seq 判定）。 */
        if (mySeq === mergeSeq) mergeFlight = false;
      } catch (e) {
        if (mySeq !== mergeSeq) return;   // 被取代的请求异常（abort）不提示
        console.error('DM 合并响应异常：', e);
        appendSys('⚠ DM 合并响应异常：' + e.message, 'warn');
        mergeAbort = null;
        mergeFlight = false;
        newStage();
      }
    }, OD.llm.enabled() ? 100 : 350 + Math.random() * 500);
  }

  /* ---------------- DM 响应（2026-08-26 阶段合并式：合并请求 → 响应分发） ----------------
     真实 LLM（2026-08-27）：系统提示注入世界摘要/剧本/区域等级/规模/NPC 卡/预设遭遇/任务物品
     → LLM 输出 dmResponse JSON → 防幻觉校验（triggers/grants/worldDelta 引用档案 id）→ 分发；
     无 API Key 或校验失败 → 回退模拟（关键词规则 DM.respond + 档案遭遇关键词触发） */
  /** 2026-10-20 真机（打完怪进合并）：`Cannot read properties of null (reading 'worldSummary')`——
      档案库那份 campaign 拿不到（联机读档/档案被清/老档没内嵌）时，**不能让整轮合并崩掉**：
      用会话镜像拼一份最小档案（世界摘要为空、遭遇/任务/区域/NPC 用当前会话的），DM 继续能跑。 */
  function campaignOrFallback(s) {
    let c = null;
    try { c = OD.store.findCampaign(s && s.campaignId); } catch (e) { c = null; }
    if (c) return c;
    const ci = (s && s.campaignInfo) || {};
    console.warn('⚠ 冒险档案缺失（' + (s && s.campaignId) + '）——用会话镜像兜底（DM 合并继续，不会崩）');
    return {
      id: s && s.campaignId, worldSummary: [], encounters: ci.encounters || [], quests: ci.quests || [],
      questItems: ci.questItems || [], regions: (s && s.regions) || [], npcs: (s && s.npcs) || [], bitparts: []
    };
  }
  async function simulateDmResponse(mergedText, events, signal) {
    const s = OD.session.get();
    const campaign = campaignOrFallback(s);
    // 2026-08-30 诊断：合并请求走 LLM 还是模拟 DM（F12 控制台看请求全文；未配置 LLM 时聊天区直接可见）
    const llmOn = OD.llm.enabled();
    const cfg = OD.llm.config();
    if (OD.panelGame && OD.panelGame.consoleLog) {
      OD.panelGame.consoleLog(llmOn
        ? '🧠 DM 合并请求 → LLM（' + (cfg.baseUrl || '?') + '）——请求/回复全文见 F12 控制台'
        : '⚠ DM 合并请求 → 模拟 DM（未配置 LLM：apiKey/baseUrl 空——设置面板 → LLM 连接填 API 地址与 Key）', !llmOn);
    }
    // 真实 LLM 优先（配置 apiKey 时）
    if (llmOn) {
      appendSys('⏳ DM 思考中…（LLM 请求 → ' + (cfg.baseUrl || '?') + '）', '');
      const resp = await llmDmResponse(mergedText, events, campaign, signal);
      if (resp) return resp;
      // 2026-09-10：按人话类型提示（原笼统"响应校验失败"把断网/超时误导成格式问题）
      const k = OD.llm.classifyFail(lastDmFailWhy || '未知原因');
      // 2026-09-12：把**具体原因**一并显示（原来只显示分类标签，"非合法 JSON / 字段缺失"看不出是哪种）
      appendSys('⚠ LLM 响应失败（' + k.label + '）——回退模拟 DM' + (k.hint ? '　💡 ' + k.hint : '') +
        (lastDmFailWhy ? '　〔' + String(lastDmFailWhy).replace(/\s+/g, ' ').slice(0, 110) + '〕' : ''), 'warn');
    } else {
      appendSys('⚠ 当前为【模拟 DM】回复（未配置 LLM：设置面板 → LLM 连接 → 填 API 地址与 Key）', 'warn');
    }
    const triggers = [];
    // 模拟回退：档案遭遇触发判定（关键词匹配——正式 LLM 由 dmResponse.triggers 声明，关键词规则为兜底双通道）
    // 2026-09-12 修（用户实测：LLM 一失败回退就连开 3 场遭遇）：**LLM 启用但失败时不再触发遭遇**——
    // 兜底只是"接不上话时的垫场"，叙事全是模板，从模板文本里按关键词开战纯属乱来。
    // 无 Key（llmOn=false）时**保留**：那种模式下模拟 DM 就是 DM，关键词触发是设计内机制。
    // 2026-09-14 **有意不合并运行时遭遇**（`campaign.encounters` 保持原样，不换 OD.allEncounters）：
    // 运行时遭遇只可能在**有 Key**时被创建；一旦并进来，用户撤掉 Key 后这些遭遇的派生关键词会突然
    // 触发模板战斗，且沿这条路径的老行为是"多命中多开战"——不是想要的效果。将来若要合并，
    // 必须同时改成"每轮最多开一场"（见 game.js 顶部 §3.25 的设计记录）。
    if (!llmOn && campaign && campaign.encounters) {
      campaign.encounters.forEach(enc => {
        const tr = enc.trigger || {};
        const kws = tr.keywords || [];
        if (kws.some(k => mergedText.indexOf(k) !== -1)) triggers.push({ type: 'combat', encounterId: enc.id });
      });
    }
    const reply = DM.respond(mergedText);
    return { narrative: reply.text, triggers, grants: [], worldDelta: [], rollRequest: [] };   // 2026-09-01 模拟 DM 不主动发起检定
  }
  /** 真实 LLM DM 响应：提示装配（必要信息全注入——LLM 不需要记忆）→ JSON 输出 → 防幻觉校验
     2026-08-30 用户三点：①表现力（无图像全靠文字——感官/对话性格/节奏）②状态感知防连战
     （当前区域/刚结束战斗/新仇恨单位明确提示）③未触发线索引导（触发词条玩家不知道=死锁——DM 叙事引出） */
  /** **把 `prompts/*.txt` 注入 DM 会话**（`js/prompts.js` = 生成产物，由 `gen-prompts.js` 打包）。
      2026-09-26 用户第 1 项：两块提示词**职责不同，必须分开贴标签**——
        · `跑团文风提示词.txt` → **【DM 叙事文风（必须遵守）】**：本团文风基准（正面要求）；
        · `去AI味.txt`        → **【文风禁忌（务必规避）】**：黑名单（负面清单）；
        · 其它任何新丢进 `prompts/` 的 txt → **【附加提示词】**照旧注入（用户约定：放进 prompts/ 就该生效，
          **绝不静默丢掉**——"文件在、页面拿不到"正是这一项上一版的真 bug：加 txt 忘了重跑生成器）。
      拿不到 `OD.PROMPTS`（老产物/测试桩）时退回 `OD.promptsBlock()`，一块都不能少。 */
  function promptsBlockHtml() {
    const list = (OD.PROMPTS || []).filter(p => p && String(p.content || '').trim());
    if (!list.length) {
      return (OD.promptsBlock && OD.promptsBlock())
        ? '【文风与叙事要求（必须遵守）】\n' + OD.promptsBlock() : '';
    }
    const pick = re => list.filter(p => re.test(p.file || ''));
    /* 2026-11-21：去AI味 拆成三份——主 DM 用全量；NPC 对话/场景各用短版；死者交谈有专用文件。
       三份短版都**不注入 DM 主提示词**，否则会重复占用上下文并和全量版打架。 */
    const style = pick(/^跑团文风提示词$/);
    const taboo = pick(/^去AI味$/);
    const special = pick(/^去AI味-(对话|场景)$/);
    /* 2026-09-29 gr175：`死者交谈.txt` 是**专用子请求**提示词（尸体问答），**不注入 DM 主提示词**。 */
    const dead = pick(/死者交谈/);
    const rest = list.filter(p => style.indexOf(p) === -1 && taboo.indexOf(p) === -1 &&
      special.indexOf(p) === -1 && dead.indexOf(p) === -1);
    const out = [];
    if (style.length) out.push('【DM 叙事文风（必须遵守；这是本团的文风基准，与规则判定无关）】\n' +
      style.map(p => p.content).join('\n'));
    if (taboo.length) out.push('【文风禁忌（务必规避；只约束 narrative 正文，不约束 JSON 字段/options/系统标签/**加粗线索**/【判定】；与系统格式或正面文风冲突时以它们为准）】\n' +
      taboo.map(p => p.content).join('\n'));
    if (rest.length) out.push('【附加提示词（作者提供，照做）】\n' +
      rest.map(p => '["' + p.file + '"] ' + p.content).join('\n'));
    return out.join('\n');
  }

  let lastDmFailWhy = '';   // 2026-09-10：DM 请求失败原因（resolveStage 按人话类型提示）
  async function llmDmResponse(mergedText, events, campaign, signal) {
    campaign = campaign || {};   // 2026-10-20：档案缺失时调用方可能传 null（绝不让 DM 合并崩在提示装配）
    lastDmFailWhy = '';   // 每次重置失败原因
    const s = OD.session.get();
    const script = OD.findScript(s.script);
    const wb = OD.findWorldbook(s.worldbook);
    const npcAtt = id => { const n = s.npcs.find(x => x.id === id); return n ? n.attitude : 50; };
    /* 2026-09-25 章节 / 季节双层过滤（用户：「线索暴露太快」的机制修复）——
       不在本章的线索与遭遇**根本不进上下文**（不是"叫 DM 别说"，是它压根看不到）。 */
    const atCh = OD.sessionChapter(s), atSe = OD.sessionSeason(s);
    const bookForCh = OD.store && OD.store.findBook ? OD.store.findBook(s.worldbook || s.script) : null;
    /* 2026-10-18：DM 之前只看到【预设遭遇】的敌人，看不到作者勾的怪物池；新遭遇只能给 label/hint，
       系统后台用池/CR 带配。这里把池子**紧凑地**摆给它（最多 24 行），newWorld.enemies 才能点名合法怪。 */
    const poolRows = ((bookForCh && bookForCh.monsterPool) || []).map(id => OD.findMonster(id)).filter(Boolean);
    const poolText = '【本书怪物池（newWorld encounter.enemies 只能引用以下怪；id｜名称｜CR｜类型）】' +
      (poolRows.length
        ? poolRows.slice(0, 24).map(m => m.id + '｜' + m.name + '｜CR' + m.cr + '｜' + ((m.tags || [])[0] || '')).join('；') +
          (poolRows.length > 24 ? '；另有 ' + (poolRows.length - 24) + ' 只（按名称/CR 检索）' : '')
        : '（空——新建遭遇不要填 enemies，由系统按区域等级配）');
    /* 2026-10-02（A：把 spellPool 的水管接上）：**跑团侧消费点** —— 作者在冒险书里按 MOD 集合勾选的法术。
       与建团提示词**共用** `OD.spellPoolPrompt` 的同一份口径（唯一真源），这里只取 dm 版。
       为什么 DM 也要知道：施法者 NPC 的法术书已经按池优先配好了（机械层），但"念咒/典籍/卷轴痕迹"
       这些叙事层的东西只有 DM 能演；它不知道这些法术存在，玩家就永远只看到火球术。 */
    const spellPoolDm = bookForCh ? OD.spellPoolPrompt(bookForCh, { mode: 'dm' }) : '';
    const brief = OD.chapterBrief(bookForCh, atCh);
    const allEnts = OD.allEntries(s, script, wb);
    const gateOf = e => OD.entryGate(e, atCh, atSe);
    // 未解锁线索：触发词条（优先级非常驻、有关键词、未解锁）——DM 自然引出，玩家提到关键词才解锁
    const lockedClues = allEnts
      .filter(e => e && e.priority !== 'constant' && (e.keywords || []).length && !(s.unlockedEntries || []).includes(e.id))
      .filter(gateOf)
      .map(e => e.name + '（关键词：' + e.keywords.join('/') + '）');
    // 本章之外、还没解锁的线索：**只报数量**，让 DM 知道"世界还有后续"（具体内容不注入）
    const laterClues = allEnts.filter(e => e && (e.keywords || []).length && !(s.unlockedEntries || []).includes(e.id) && !gateOf(e)).length;
    // 2026-09-11 阶段四：可用龙套（只列本区域且尚未登场的，≤12 条防膨胀）
    const availBitparts = ((campaign && campaign.bitparts) || []).filter(b =>
      (!b.region || b.region === s.regionId) && !(s.npcs || []).some(n => n.id === b.id)).slice(0, 12);
    // 2026-09-11 阶段三：DM 从"记"变成"查"——相关历史（检索）+ 温区章节 + 任务进度
    const histEvts = retrieveWorldHistory(s, campaign, mergedText, 8);
    const warmChs = retrieveWarmChapters(s, campaign, 3);
    const questText = questProgressText(s, campaign);
    let histBlock = histEvts.map(e => '[' + e.id + '] ' + logLineText(e))
      .concat(warmChs.map(ch => ch.title + '：' + (ch.lines || []).join('；')))
      .join('\n');
    if (histBlock.length > 900) histBlock = histBlock.slice(0, 900) + '…';   // 硬约束：≤900 字
    // 区域情报：当前区域 + 未解锁区域（保底解锁事件——引导玩家达成条件）
    // 2026-09-14：合并读取器——DM 自己新建的区域也要出现在它自己的情报里（否则"造了就忘"）
    const regs = OD.allRegions(s, campaign);
    const curReg = regs.find(r => r.id === s.regionId);
    const lockedRegions = regs.filter(r => !(s.unlockedRegions || []).includes(r.id) && r.id !== s.regionId);
    /* 2026-09-24 ⑤ 复杂度等级：规模档位 + **剩余内容**（DM 的节奏盘）。
       用户定的问题是"内容量与时长脱钩（第 1 章 1 小时玩尽）"——给 DM 两件它此前完全没有的信息：
       ① 本章**目标时长**；② 按当前进度**还剩多少**（未清理遭遇 + 未完成任务步 ≈ 几小时）。
       内容明显不够时明确允许/鼓励它用 `newWorld` 即兴铺地点与遭遇（把"推完主线就散"改成"铺够再收"）。 */
    const scopeTier = s.scope ? (s.scope.tier || s.scope) : null;
    const scInfo = OD.scopeOf(scopeTier);   // 2026-08-30：兼容旧存档对象 + 新 tier 字符串
    const rest = OD.remainingContent(s, campaign);
    /* ---------------- 2026-09-26 用户第 4/6 项：DM 的「事实层」 ----------------
       用户原话①：「明明冒险书设定里写了有 NPC，DM 还以为这有人，直接加了互动……DM 在聊区域相关的事情时，
                   **必须根据既有事实**」；
       用户原话②：「把冒险书词条生成结束后，**直接视为 DM 可调用的信息库**，在获取必要信息上面，**必须得过库**」。
       ⇒ 三件事：
         ① **在场 / 别处分开**：DM 此前看到的【在场 NPC】是 `OD.allNpcs`（**全档 92 人，不分区域**）——
            它于是以为自己走到哪儿身边都围着一堆人（真机：老Xoblob商店里一个人都没有，DM 还在写店主）；
            现在「在场」与交互面板**同一口径**（`OD.npcsInRegion`），不在场的人单独一块列"人在哪儿"。
         ② **词条库速查**：把这本冒险书的词条铺成 `id｜名称｜类型｜所属区域` 的事实清单
            （**不是**线索正文——正文仍按章节门控，未解锁的照旧只给名字+关键词）。
         ③ **事实纪律**：把"只能依据这三块"写成硬规则，库外的东西必须走 `newWorld` 正式创建。 */
    const hereIds = new Set(OD.npcsInRegion(s, campaign, s.regionId).filter(n => n && n.id).map(n => n.id));
    const allPeople = OD.allNpcs(s, campaign).filter(n => n && n.id);
    /* 死人不算"在场"（与交互面板同一判据——面板会剔除 status:dead；DM 那边若还让他说话就是幻觉）。
       他们的死本身写在【相关历史】（death 事件）里，DM 不会"忘了"这件事。 */
    let hereList = allPeople.filter(n => hereIds.has(n.id) && n.status !== 'dead');
    /* 兜底：**区域归属信息缺失**时（老档 / 测试夹具只填了会话名册）以会话名册为在场依据——
       宁可让 DM 看到"这一局的活动名册"，也不要让它以为眼前一个人都没有。 */
    if (!hereList.length && (s.npcs || []).length) hereList = (s.npcs || []).filter(n => n && n.id && n.status !== 'dead').slice();
    const hereSet = new Set(hereList.map(n => n.id));
    /* 别处 = 活着的、不在场的（死人既不"在场"也不"别处"——他们的结局在【相关历史】里） */
    const awayList = allPeople.filter(n => !hereSet.has(n.id) && n.status !== 'dead');
    const regName = id => ((regs.find(r => r.id === id) || {}).name || id || '');
    const libLine = e => e.id + '｜' + e.name + '｜' + (e.type || '?') + (e.region ? '｜' + regName(e.region) : '');
    let libText = allEnts.filter(e => e && e.id && gateOf(e)).map(libLine).join('；');
    if (libText.length > 4000) libText = libText.slice(0, 4000) + '…（词条过多，已截断——需要哪条可以问我，不要自己编）';
    /* 当前区域**在本书里登记过**的词条（地点自己的线索/人物/遭遇）——"这地方有什么"的权威清单 */
    const regEnts = allEnts.filter(e => e && e.id && curReg && e.region === curReg.id && gateOf(e));
    const pacingHint = rest.hours < scInfo.hours[0] * 0.5
      ? '⚠ **可追踪的内容偏少**：放慢节奏（多给环境/人物/支线细节），并按需用 newWorld 即兴补地点与遭遇；' +
        '但**主线目标已接近完成时应当收束**（不要把结局拖成流水账）'
      : (rest.hours < scInfo.hours[0] ? '节奏正常偏紧，可适当展开支线'
        : '内容充足，按玩家节奏推进即可（该收束时收束）');
    /* 2026-10-19 用户：**非剧情遭遇**（不推进剧情、不解锁区域）。
       DM 此前只有【预设遭遇】可打——玩家犯法/惹事时，它要么不还手，要么动主线遭遇
       （打赢会推进任务/解开通往别处的路，用户明确说"不符合预期"）。
       现在把书中 kind:'ambient' 的遭遇单列一段给它，并写清取用纪律（见下面的提示词）。 */
    const ambientList = (function () {
      try { return (OD.ambientEncounters ? OD.ambientEncounters(s, campaign) : []) || []; } catch (e) { return []; }
    })();
    const ambientText = ambientList.slice(0, 24).map(e =>
      e.id + '（' + e.label + '｜怪：' + (((e.enemies || []).map(x => x.type + '×' + x.count).join('、')) || '—') +
      '｜' + (e.regionName ? '常出没：' + e.regionName : '任何地方') + '）').join('；') +
      (ambientList.length > 24 ? '；另有 ' + (ambientList.length - 24) + ' 场' : '');
    const sys = [
      '你是 DND 5e TRPG 的 DM（游戏主持人），推动剧情并回应玩家的行动。',
      '【世界书摘要】' + ((campaign && campaign.worldSummary) || []).join('；'),
      '【剧本】' + (script ? script.name + '：' + (script.description || '') + '；目标：' + ((script.llm && script.llm.goal) || '') : ''),
      // 2026-09-24 用户：「把冒险描述的自定义开场合并进来」——它原来是**只写不读的死字段**，
      // 现在真正进 DM 上下文（玩家的自定义开场 = 这一局怎么起手、什么基调）。
      (s.adventureNote ? '【冒险描述 · 自定义开场（**开团时照它定调**）】' + s.adventureNote : ''),
      '【区域等级】Lv' + s.regionLevel + '（遭遇强度约束：怪物 CR ' + OD.LEVEL_BANDS.crMin(s.regionLevel) + '~' + OD.LEVEL_BANDS.crMax(s.regionLevel) + '）',
      '【冒险规模】' + scInfo.label + '（目标时长 ' + scInfo.hours[0] + '-' + scInfo.hours[1] + ' 小时；NPC ≤ ' + scInfo.npcCount +
        '，遭遇 ' + scInfo.encounters + ' 场上下，区域 ' + scInfo.regions + '）',
      '【剩余内容 ≈ ' + rest.hours + ' 小时】未清理预设遭遇 ' + rest.encounters + ' 场 + 未完成任务步 ' + rest.questSteps +
        ' 步（未通关关联战斗的步骤也算未完成）。' + pacingHint,
      '【当前区域】' + (curReg ? curReg.name + '（Lv' + curReg.level + '，' +
        (OD.regionDescFor(allEnts, curReg.id, atCh) || curReg.desc || '') + '）——队伍在此活动' : '未知区域'),
      /* 2026-09-25：**本章**状态块 + 只发放本章内容的口径。
         这是"全量冒险拆解、连续"落到 DM 上下文的那一步：DM 知道自己在第几章、这章该讲什么、
         后面还有多少（`laterClues` 只给数量、不给内容），于是不会第一小时把全书的牌都打光。 */
      (brief
        ? '【本章·第 ' + brief.index + ' 章「' + brief.title + '」' + (atSe ? ' · 季节：' + atSe : '') + '】' +
          (brief.goal ? '本章目标：' + brief.goal + '；' : '') +
          (brief.levelRange ? '适宜等级 ' + brief.levelRange + '；' : '') +
          '本章线索 ' + brief.clues + ' 条 / 遭遇 ' + brief.encounters + ' 场' +
          (brief.beats.length ? '；关键节拍：' + brief.beats.join(' → ') : '') +
          '。**只发放本章的线索与遭遇**：玩家问到属于后续章节的内容时，用"你手头还没有这条线索/你还没听说过这件事"回应，' +
          '并给一条**本章内**的下一步（不要把后面的情报提前说出来）。' : ''),
      (laterClues ? '【后续章节】还有 ' + laterClues + ' 条线索属于后面的章节（内容不在此注入——别猜、别说）' : ''),
      /* 2026-09-26 用户第 11 项（折中版全量注入）：**只给当前这一章的原文**——沉浸感拿到大半，
         章节门控不破（DM 看不到后面章节的真相），单次 ≈1.5~3 万字。原文 = 这一章的确切事实，
         优先级高于模型记忆，但**绝不能据此提前泄露后续章节**。 */
      (s.chapterText && s.chapterTextCh === atCh && s.injectChapterText !== false
        ? '【本章原文（第 ' + atCh + ' 章）｜**这一章的确切事实**：人名/地名/细节以它为准；' +
          '但只用来讲**本章**，绝不可以说出后续章节才发生的事】\n' + s.chapterText
        : ''),
      // 2026-09-11：态度附最近一次变化原因——DM 不再看到一个无因的数字（否则它会自己编一个理由）
      // 2026-09-25：**把「想要 / 拒绝」显式写进在场清单**（用户：「没有 RP 感」）——
      //   它们本来只在 NPC 正文（`story`）里，DM 很容易只当背景读过；单独标出来，扮演时才知道往哪儿使力
      //   （想要 = 可以谈的条件；拒绝 = 越线就翻脸）。数据源 = NPC 词条的 `npc.wants/refuses`。
      // 2026-09-26（用户第 4 项）：口径改成**只在场的**（`hereList`，与交互面板同源）——
      //   原先是 `OD.allNpcs`（全档 92 人）⇒ DM 以为走到哪儿身边都围着一堆人。
      '【在场 NPC（当前区域）】' + (hereList.map(n => {
        const rs = attitudeReasons(n.id, 1)[0];
        const why = rs && rs.cause ? ' ← ' + rs.cause.slice(0, 12) : '';
        const ent = allEnts.find(x => x && x.id === n.id && x.type === 'npc');
        const np = (ent && ent.npc) || {};
        /* gr194（H2，L3）：**打法**也写进【在场 NPC】——DM 叙事据此演人（与 LLM 接管战斗共用同一份数据）。 */
        const rp = (np.wants ? '｜**想要**：' + np.wants : '') + (np.refuses ? '｜**拒绝**：' + np.refuses : '') +
          (np.tactics ? '｜**打法**：' + (Array.isArray(np.tactics) ? np.tactics.join('；') : np.tactics) : '');
        return n.id + '（' + n.name + '，' + (n.role || '') + '，态度 ' + npcAtt(n.id) + why + '，' + (n.story || '') + rp + '）';
      }).join('；') || '（当前区域没有已登记的人物——**不要凭空写出店员/居民/路人甲**；需要临时路人用 spawn）'),
      /* W11-04：NPC DNA 提示词块（只取已 known 的 dossier；600 字符硬预算；无数据时为空串，不改变旧提示词）。 */
      (function () {
        if (!OD.dossier || !OD.dossier.promptBlock) return '';
        const ds = hereList.map(n => n && (n.dossier || n.dna)).filter(Boolean);
        const block = ds.length ? OD.dossier.promptBlock(ds, 600) : '';
        return block ? '【人物印象（NPC DNA，只作扮演参考；数值以在场 NPC 行为准）】' + block : '';
      })(),
      /* W11-06：玩家 DNA（目标/恐惧/羁绊/缺点/秘密/角色弧）——DM 扮演世界时可见，600 字符预算。 */
      (function () {
        if (!s || !s.party || !s.party.length) return '';
        const rows = s.party.filter(p => p && p.dna).map(p => {
          const d = p.dna;
          return p.name + '（目标：' + (d.goal || '—') + '；恐惧：' + (d.fear || '—') +
            '；羁绊：' + (d.bond || '—') + '；缺点：' + (d.flaw || '—') +
            (d.secret ? '；秘密：' + d.secret : '') + (d.arc ? '；角色弧：' + d.arc : '') + '）';
        });
        return rows.length ? ('【玩家 DNA（角色的内心，不是系统事实）】' + rows.join('；').slice(0, 600)) : '';
      })(),
      /* 2026-09-26 用户第 4 项：不在场的人**列出来但标明不在场**——
         既不删（DM 需要知道世界里还有谁、在哪儿），也不许它把人瞬移过来。 */
      (awayList.length ? '【别处的人物（**不在场**——只能被提及 / 被前往拜访，绝不能出现在当前场景里与你对话；' +
        '要见谁必须先让队伍**前往**那里——你只能建议/给选项，真移动由玩家在区域图上点【前往】）】' +
        awayList.slice(0, 60).map(n => n.name + '（' + (n.region ? regName(n.region) : '区域未知') + '）').join('；') +
        (awayList.length > 60 ? ' 等 ' + awayList.length + ' 人' : '') : ''),
      /* 2026-09-26 用户第 6 项：**信息库**——本书生成好的词条 = DM 唯一可引用的事实源。
         线索**正文**仍按章节门控（未解锁的照旧只给名字+关键词，见下面【未解锁线索】），
         这里给的是"世界上存在什么"的名录，防的是**编造**（DM 随口发明一家店/一个人）。 */
      '【词条库（本书已生成的事实名录，格式：id｜名称｜类型｜所属区域）】' + (libText || '（这本书还没有词条——一切新东西都要走 newWorld 正式创建）'),
      (spellPoolDm || ''),
      (curReg ? '【当前区域事实（与左侧交互面板同源——叙述此地时**只能**依据这些）】' + curReg.name + '：' +
        (OD.regionDescFor(allEnts, curReg.id, atCh) || curReg.desc || '（无描述）') +
        '｜**常驻人物**：' + (hereList.length ? hereList.map(n => n.name + '（' + (n.role || '') + '）').join('、')
          : '（无——此地**没有**已登记的人，不要写店员/店主/居民）') +
        (regEnts.length ? '｜**此地已登记的条目**：' + regEnts.map(libLine).join('；') : '') : ''),
      '【事实纪律（重要，违反即出戏）】① 涉及"某个地方有什么人 / 什么店 / 什么设施 / 什么线索"时，' +
        '**只能**依据上面【当前区域事实】【在场 NPC】【词条库】【相关历史】——**库里没有的当场不存在**；' +
        '② 需要新地点/新人物/新线索时，**用 newWorld 正式创建**（系统会记档、下一轮你能在清单里看到它），' +
        '不要顺手编一个"一直都在那儿"的东西；③ 不在场的人不许当场开口——先把"该过去"讲清楚（progress.scene-change 只是**建议**，队伍不会自己走）。',
      // 2026-09-12 D1：池空时原来只写"无"，DM 会以为不能 spawn → 明确给出**按需生成**的替代指令
      '【可用龙套（仅用于临时路人，不要用来推动剧情）】' + (availBitparts.length
        ? '池内可直接引用 id：' + availBitparts.map(b => b.id + '（' + b.name + '，' + b.role + '）').join('；') +
          '；池里没有合适的身份时，也可按需生成：{pool:"bitpart", role:"乞丐", hint:"瘸腿的老人"}'
        : '池已用尽——如需临时路人，按需生成：{pool:"bitpart", role:"乞丐", hint:"瘸腿的老人"}'),
      poolText,
      '【预设遭遇（triggers 只能引用以下 id）】' + OD.allEncounters(s, campaign).filter(e => e && e.id).filter(enc => {
        // 2026-09-25 章节/季节门控：不在本章（或不在所选季节）的遭遇**不进清单** —— DM 看不到就点不着
        const ent = allEnts.find(x => x && x.id === String(enc.id).replace(/^enc-/, '') && x.type === 'monster');
        /* CR 遭遇组物化的 `es-*` 没有词条 ⇒ 用遇自己的 chapters/season 门控（用户第 10 项） */
        const ge = ent || (((enc.chapters && enc.chapters.length) || enc.season)
          ? { chapters: enc.chapters || [], season: enc.season || '', type: 'monster' } : null);
        return !ge || OD.entryGate(ge, atCh, atSe);
      }).map(e => e.id + '（' + e.label + '｜怪：' + (((e.enemies || []).map(x => x.type + '×' + x.count).join('、')) || '—') +
        '，触发：' + ((e.trigger && e.trigger.keywords) || []).join('/') + '）').join('；') || '无',
      /* 2026-09-26 用户反馈（2）：DM 只按标题挑组，标题与怪不符时会打错（真机：标题写"骷髅兽人巨鼠"的组，怪其实是狮鹫）。
         这里把**怪**也列出来，并明确：玩家点名的组必须用它的 id；选组以「怪：」为准。 */
      '⚠ 选组时以「怪：」那栏为准（标题可能没写全）；**玩家点名某个遭遇组（如"触发：测试3"）时，必须用清单里那个组的 id**。' +
      /* 2026-09-30 `gr186` 用户：「连续对话进战斗」体验极差——战斗刚结束那一轮，系统会**兜底拦掉** DM 的开战。
         先告诉它，别让它白写一条 triggers（还显得剧情没动）。 */
      (s.dmBattleBlock ? '⚠ **上一场战斗刚刚结束**：本轮**不要**再用 triggers / newWorld(now:true) 开战——让队伍喘口气' +
        '（搜刮、审问、包扎、赶路、对话）；敌意写成"对方暂时没追上来 / 援兵还在路上 / 人群散开"这类**收敛**的叙事。' : '') +
      /* 2026-10-02 用户第 18 项：把**上一轮被系统拦下的战斗**回告 DM（附原因），说完即清——
         否则 DM 以为自己开的战已经打过了，叙事接着写"你们刚打完"，与玩家看到的（根本没打）矛盾。 */
      (() => {
        const notes = (s.dmBattleNotes || []);
        if (!notes.length) return '';
        s.dmBattleNotes = [];
        return '【上一轮被系统拦下的战斗（**并没有打起来**，不是你的错）】' +
          notes.map(x => x.what + '——原因：' + x.why).join('；') +
          '。本轮照常推进剧情即可：玩家**没有**进入这场战斗，**不要**在叙事里当他们刚打过，也不要重复提交同一个遭遇 id。';
      })() +
      /* 空串占位防数组粘连（下面还有元素，仅作可读性分隔） */ '',
      /* 2026-10-19 用户：「DM 却只能从已有的用来推进剧情、区域的战斗来打架，有时还会导致无意打开
         通往某些区域的路，这不符合预期」⇒ **非剧情遭遇**（kind:'ambient'）单列一段：
         随时可触发、可重复；**不推进剧情、不解锁区域、不进任务**（它们根本不在档案里）。 */
      '【非剧情遭遇（**随时可触发**；不推进剧情、不解锁区域、不计任务/章节完成度）】' +
        (ambientText || '（无——玩家犯法/街头冲突时先用 newWorld 即兴配怪，不要动主线遭遇）') +
        '　⚠ 玩家**犯法 / 闹事 / 被追捕 / 在街头或野外赶路 / 在同一个地方久留**时，从这里挑一场开打' +
        '（本地警卫、巡捕、地痞、野兽、事故都由它承担）；写法 `triggers:[{type:"combat",encounterId:"<上面的 id>"}]`。' +
        '**不要**为了"有架打"去动【预设遭遇】——那些会推进剧情/解锁区域，玩家并不想因此开路时就是 bug。' +
        '同一场可重复使用，但别连续两轮用同一场；现场若有围观者，可同时用 `alarm` 让在场的人记住你们干的事。',
      '【预设任务物品（grants 只能给以下 id）】' + OD.allQuestItems(s, campaign).filter(q => q && q.id).map(q => q.id + '（' + q.name + '）').join('；') || '无',
      // 2026-09-11：DM 此前完全看不到任务进度（系统提示里没有任务）——主线跑到第 5 场就飘的直接原因
      '【任务进度（✓ = 该步骤关联的遭遇已通关）】' + (questText || '无'),
      // 2026-09-11：相关历史——DM 从"记"变成"查"。id 供 worldDelta.learned 引用
      '【相关历史（世界日志；worldDelta.learned 只能引用这里的 id）】\n' + (histBlock || '（暂无）'),
      '【队伍】' + s.party.map(p => p.name + '（' + p.cls + ' Lv' + p.level + '，HP ' + p.hp + '/' + p.maxHp + '，' + p.state + '）').join('；'),
      /* 2026-09-24 用户第 6 项：长期祝福要**让 DM 自己看得见**（否则它会重复发放或不知道已经给过） */
      '【长期祝福（整场冒险有效：回合推进与长短休都不会消，只有你能撤）】' + (s.party.filter(p => OD.blessingsOf(p).length)
        .map(p => p.name + '：' + OD.blessingsOf(p).map(b => b.name + (b.note ? '（' + b.note + '）' : '')).join('、')).join('；') || '无'),
      '【未解锁线索（玩家提到关键词才解锁；请在叙事/对话中自然引出，给玩家机会提及——不得直接报出内容）】' + (lockedClues.join('；') || '无'),
      '【未解锁区域（达成条件即解锁，可引导玩家）】' + (lockedRegions.map(r => r.name + '（' + (r.unlockNote || '达成条件后开放') + '）').join('；') || '无'),
      '【输出规则】只返回严格 JSON，无其他文字：{ narrative: 对玩家的叙事, bless: [{player, name, note, effects}], removeBless: ["祝福名"], grants: [{itemId, note}], triggers: [{type:"combat",encounterId,ambush?} 或 {type:"npc-combat",npcIds:[...],ambush?}], unlockRegions: [区域id（叙事里明确写了"路通了/门开了"时才用；只能填【未解锁区域】清单里出现过的 id，最多 3 条）], alarm: [{kind:"combat"|"kill"|"execute"|"down"|"theft"|"dm", note:"为什么"}], worldDelta: [{id, attitude?, status?("active"|"dead"|"down"), learned?, note?（≤200字，只写进该 NPC 的 DM 注记）}], spawn: [{pool:"bitpart", id?, role?, hint?, region?}], options: [{text, checks?, dc?, take?, gives?}], reveals: [词条id], progress: {next:"advance"|"scene-change", regionId?, desc}, rollRequest: [{playerName, stat, skill?, dc, desc, basedOn}], newWorld: [{kind, ...}], chapterAdvance: 布尔（可选——只有**本章目标已全部完成、且玩家明确表示要继续**时才置 true；系统还会核对本章遭遇是否清空，两边都满足才真的推进到下一章）, dmNote: 给系统的说明 }。triggers 只引用【预设遭遇】或【非剧情遭遇】里出现过的 id；**偷袭/伏击**（敌方先动手、队伍没察觉）就在那条 trigger 上写 `ambush:true`——系统会让**队伍第一回合整个跳过**（被突袭），不写就是正常开打。grants 只引用预设任务物品 id；**要玩家付钱/交东西时，把 `take` 写在"那个选项"里面**（`options[].take`）——**只有玩家选了它才会真的扣**。写成 `take:[{itemId:"gold", count:100, note:"丧葬与修缮"}]`（物品填队伍**实际持有**的 id，金币写 "gold"，数量不填=1；系统按实际持有量钳制，拿不到的条目丢弃）。**绝不要**把 take 直接放在响应顶层——那会在玩家还没选的时候就扣钱（真机踩过）。写法示例：`{"text":"数出金币，一枚枚摆上柜台","take":[{"itemId":"gold","count":100,"note":"丧葬与修缮"}]}`。**反向给东西用 `gives`**：选项承诺给玩家的实物/钱（买东西、领取报酬、搜刮所得）必须写进 `gives`——只写在 text 里（如「💸 交出：1 gp（一根火把）」）系统不会真的发物品，玩家会看到"付了钱背包里没有火把"（真机踩过）。写法：`{"text":"买一根火把，顺便问三岔口的事","take":[{"itemId":"gold","count":1}],"gives":[{"itemId":"torch","count":1,"note":"买来的火把"}]}`；`itemId` 用物品库 id（火把 = `torch`）或中文名，`gold` 表示给钱。worldDelta.learned 是"该 NPC 从这次互动中得知了哪些事"，只能填【相关历史】/【在场 NPC】里出现过的世界日志条目 id（形如 e12），不要自己编号；`status` **只允许 "active" / "dead" / "down" 三个值**（死亡与濒死由系统按规则裁决——**别把描述性文字写进 status**，写了会被系统丢掉，真机已踩过两次）；spawn 用于让无名配角登场（如"街角的乞丐"），pool 固定填 "bitpart"，两种写法：① 引用【可用龙套】里已有的 id → {pool:"bitpart", id:"bp-x"}（每次最多 2 条）；② 池里没有合适的身份时**按需生成** → {pool:"bitpart", role:"乞丐", hint:"瘸腿的老人"}——这种写法**只给 role 和 hint，不要编 id、不要编名字**（id 由系统分配、名字由生成器产出），每次最多 1 条。登场后就能在后续叙事里引用他的名字。rollRequest 用于请求玩家做属性/技能 DC 检定（如游说/察觉/巧手）——playerName 必须是【队伍】中的玩家名，stat ∈ 六属性（str/dex/con/int/wis/cha），skill 若指定必须是 18 技能之一（运动/体操/巧手/隐匿/奥秘/历史/调查/自然/宗教/驯兽/洞悉/医药/察觉/求生/欺瞒/威吓/表演/游说），dc 1-30，desc 说明检定原因。' +
      'options **按需给**（3-4 条，像 BG3 的对话选项）：**只有需要玩家做选择或回应的场景才给**——纯过场、赶路、战斗结束、单纯环境描写时**可以不给**（留空数组），不要为凑数硬编。每条是"玩家视角"的一句话或一个动作（≤30 字，不要编号、不要写 NPC 的话）。\n' +
      '**需要过检定的选项**：在 checks 里写上检定项——18 技能名之一（运动/体操/巧手/隐匿/奥秘/历史/调查/自然/宗教/驯兽/洞悉/医药/察觉/求生/欺瞒/威吓/表演/游说）或六属性名之一（力量/敏捷/体质/智力/感知/魅力），多个候选填多个，并给出 dc。系统会把它们渲染成「句子（奥秘，历史）」并由玩家点选后自动发起检定。**不写 checks 的选项不触发检定**，选它就是直接推进剧情——每轮至少留一条这样的选项。\n' +
      '示例：{"text":"侦测这个奇怪的不死生物","checks":["奥秘","历史"],"dc":13}　{"text":"很有帮助。但我这边现在没有死人。","checks":[]}\n' +
      '**这些只是建议**：玩家完全可以自己打字做别的、或选一条再改，你照常裁定；不要因为玩家没选你的选项就回避推进。' +
      '【检定规则（重要）】\n' +
      '· 玩家**点选带 checks 的选项**时，系统会**当场**掷骰，结果与选项一起送到你手上——你**不需要**再为它要检定。\n' +
      '· 只有当玩家**自己打字做了明确的尝试**、且**结果不确定**时，你才用 rollRequest 要检定；此时**必须**带 basedOn：**照抄玩家原话里的片段**（不要改写、不要自己编），说明这次检定在裁定哪句话。\n' +
      '· **系统会核对**：basedOn 在本轮玩家行动文本里找不到出处 → 这条检定会被直接丢弃。所以**不要凭空要检定**——玩家只是聊天、观察、移动、赶路、买东西时，直接推进剧情。\n' +
      '· 每轮最多 1 条 rollRequest。' +
      'reveals 用于显式揭示线索：当玩家在叙事中真正接触到某条【未解锁线索】时，把该词条 id 写进来（系统据此解锁并展示给玩家）——**不要**只在叙事里提到名字就指望系统猜。' +
      // 2026-09-14 世界内容运行时创作通道：剧本没写到的地方可以**当场补**（"实体集建团时定死"的解药）
      '【即兴创作世界（newWorld，每轮最多 1 条）】剧本没写到的地方，你可以**当场补出来**——玩家朝没写过的方向探索时，别再硬拉回剧本：\n' +
      '· 新地点：{"kind":"region","name":"北境哨塔","desc":"灰石残塔，塔顶挂着风铃","residents":[{"role":"守塔人","hint":"独眼的老人"}]}——' +
      '系统分配 id/等级（跟随当前区域）/布局，**立即可达**：玩家打开地图就能看到并走过去（你也可以下一轮用 progress:{next:"scene-change", regionId:"…"} **推荐**它，但队伍不会自己走）。residents ≤2 人，可省。\n' +
      '· 新线索：{"kind":"entry","name":"格里芬的欠条","content":"一张被雨水泡皱的借据，落款是达人格里芬。"}——系统分配 id 并**立刻记入玩家的世界知识**（不必再写 reveals）。\n' +
      '· **新威胁（要打起来就用这条）**：叙事里冒出**剧本没预设过的敌人**（"两个兽人从坡上下来"）时——' +
      '{"kind":"encounter","label":"溪谷的兽人营地","hint":"兽人 剥皮者","enemies":[{"type":"兽人","count":3}],"now":true}——' +
      '**enemies 只能引用【本书怪物池】里的 id/名称**（最多 3 种，每种 1~8 只；不在池里的会被丢掉并回告）；' +
      '不填 enemies 则由系统按当前区域等级从池/CR 带配怪、' +
      '**now:true 立刻开战**（不写 now 则只登记为【预设遭遇】，等你下一轮用 triggers 触发）。' +
      '⚠ **要打一场你已经在叙事里描述过的战斗时，优先用 `triggers:[{type:"combat",encounterId:"<【预设遭遇】里的 id>"}]`**——' +
      '系统会用**作者/管理员写好的那一组怪**（含本冒险书的 CR 遭遇组与非剧情遭遇），别让系统即兴配怪配成别的；' +
      '**只有【预设遭遇】和【非剧情遭遇】里都没有合适的**，才用上面这条 newWorld 即兴配怪。' +
      '**不要**用 triggers 去引用一个还没登记的遭遇 id（那样会被当成悬空引用丢掉，战斗不会发生）。' +
      /* 2026-09-29 gr178 真机：「打完之后 DM 马上安排了其他区域的 NPC 进战斗」（一口气 14 人）——
         系统已经硬拦（不在场的 id 一律丢弃），这里把口径也写进提示词，少让它白写。 */
      '⚠ **`npc-combat` 的 `npcIds` 只能填【在场 NPC】清单里的 id**（玩家当前位置的人）——系统会把不在场的人丢掉，' +
      '**战斗只与同区域的 NPC 发生**；别把别处的熟人也写进来（那不会发生战斗）。\n' +
      // 2026-09-15 后续阶段：quest / questItem / npc 三类落地，提示词同步给示例（NW_KIND 表里的配额与必填字段是同一份真相）
      '· **新任务**：{"kind":"quest","title":"找回失踪的商队","main":false,"steps":[{"desc":"去北门打听最后见过商队的人"},{"desc":"沿车辙追到溪谷","encounterId":"enc-3"}]}——' +
      '系统分配 id；steps ≤5 条，`encounterId` 只能填【预设遭遇】里**已有**的 id（填对了任务面板才能点 ⚔ 直接开打，填了不存在的会被丢掉但步骤文字保留）。\n' +
      '· **新任务物品**：{"kind":"questItem","name":"羊皮纸","desc":"边角烧焦，只剩半行字"}——' +
      '**必须写物品库里真实存在的物品名**（如 羊皮纸 / 纸张 / 地图 / 书籍 / 玺戒 / 钥匙卡 / 铜戒指）：系统按名字绑到真物品上，' +
      '绑不上的会被丢弃。只有绑上真物品它才能进背包、才能被你之后用 grants 发给玩家。\n' +
      /* 2026-09-30 `gr188` 用户 H1：野生/无人认领的地面物品——DM 写"地上有什么"，落到当前区域，
         玩家在右侧【地面】薅（无主，不掉态度）。 */
      '· **散落物（地上的东西，无主）**：{"kind":"loot","name":"翻倒的货箱","items":["治疗药水","琥珀"],"gold":15}——' +
      'items 写**物品库里真实存在的名字或 id**（绑不上的那一件丢弃），gold 可选；系统把它落到**当前区域**，' +
      '玩家在右侧【地面】导航栏收取。这是**无人认领**的，拿走不掉态度；' +
      '若东西属于某个阵营的死者，用叙事描述即可——系统会把"打倒的人/怪"自动留成尸体容器（有主）。\n' +
      '· **新人物（有名有姓、以后还会出场的角色）**：{"kind":"npc","role":"守塔人","hint":"独眼，不爱说话"}——' +
      '**不要编名字**（名字由生成器产出、id 系统分配），登场后会出现在【在场 NPC】里，你后续照常引用。' +
      '只露面一次的路人用上面的 spawn，别用这条。\n' +
      '**绝不要给 id、不要写等级/数值**（id 与数值一律系统产出）。系统给的 id 会出现在后续轮次的【当前区域】【在场 NPC】等清单里，你照常引用即可。\n' +
      // 2026-09-14 用户真机：DM 叙事里带着队伍"走过去了"，但系统层面区域没切——玩家以为到了，界面还在原地。
      // 一直有 progress.scene-change 通道，缺的是**提示词没把"叙事上的移动"和"系统上的切换"绑起来**。
      '【队伍移动 = 你只能建议（**没有人事权**，重要）】叙事上"该出发了"时，**绝不能**指望系统替你搬队伍——' +
      '区域一变，地图/NPC/区域等级整套换掉，玩家会觉得很突兀（真机反馈）。两种正确写法：\n' +
      '① **问玩家**：把"要不要去 <地点>"写成 options 里的一条（玩家视角的一句话），玩家自己选、自己在区域图上点【前往】；\n' +
      '② **只是建议**：照常写进 narrative，并可附带 progress:{next:"scene-change", regionId:"<目标区域id>"} 表达**建议**——' +
      '系统**只会**打一条「🧭 DM 建议前往：<区域名>」，**不会**移动队伍。\n' +
      '目标 id 取【当前区域】或你本轮新建的地点（新建那条的 id 下一轮才列给你；急用时同一轮直接 progress 不带 regionId，系统会当成"刚建的那个"）。' +
      '**移动永远由玩家在区域图上点【前往】完成**——你只要把"为什么该去"讲清楚。' +
      '【检定失败也要推进】检定失败 ≠ 卡住：玩家掷失败后，你必须让剧情继续前进（给出代价 / 并发症 / 新信息 / 时间流逝 / 关系变化 / 换个方式达成），不得重复要求同一个技能对同一个目标的检定来拖延。' +
      '【叙事表现力】没有画面，所有信息靠文字传达：①环境描写用感官细节（光线/声音/气味/温度/质感）②NPC 对话有性格（语气词/口头禅/身份习惯）③动作场面写清先后因果与空间关系④善用短句与节奏变化制造紧张感⑤玩家的行动后果要具体可感（伤疤、尘土、目光），不要抽象概括。' +
      '【叙事要求】narrative 用简体中文，3-6 句，**必须有环境描写**（视觉/声音/气味等感官细节，营造代入感）；回应玩家的行动后果；关键线索、重要信息、可疑之处用 **加粗** 标注（如 **北哨塔**、**密信**）；剧情推进信息也写进 narrative（不要依赖 progress.desc）。' +
      '【分段要求】narrative 在逻辑层次、停顿或转折处用空行分段（每段 1-3 句，整体 2-4 段）——避免大段文字堆叠，便于玩家阅读。' +
      /* 2026-09-26 用户第 1 项：「DM 文风我将会在 prompt 单独加入 DND DM 的跑团文风提示词」——
         `prompts/` 下的 txt **各归各位**（原来一律塞进【文风禁忌】，而"跑团文风提示词"是**正面要求**，
         标签写着"禁忌"会误导模型把它当黑名单读）。改完 `prompts/*.txt` 记得 `node js/tools/gen-prompts.js`，
         否则 `js/prompts.js` 里根本没有这一块（真机踩过：文件在、页面却拿不到）。 */
      promptsBlockHtml(),
      '【战斗总结】若本阶段包含战斗结束事件（战斗日志含命中/伤害/技能/胜负），请根据战况日志用一段话总结战斗经过（谁施放了关键法术或造成决定性一击、谁击杀了谁、战场变化），再衔接后续剧情——不要只报结果。' +
      '【战斗节奏判断】若本阶段包含战斗结束事件，必须明确判断是否立即开下一场战斗：除非玩家主动挑衅、或敌人复仇/埋伏入场（你判断合理性），否则战斗结束后应引导探索、对话或休整，禁止连续触发战斗。是否开战在 narrative 中体现节奏（战斗后给喘息与选择空间）。'
    ].filter(Boolean).join('\n');   // filter：文风提示词缺失时不留下空行
    // 2026-09-02（C：LLM 累积上下文）——同一冒险会话累积历史（最近 20 轮 = 40 条），system 每轮全量注入保持世界状态最新
    const hist = (s.dmHistory || []).slice(-40);
    // 2026-09-11 prompt 体积观测：DM 侧此前完全不可测（measure-campaign-request.js 只覆盖建团 5 模块）
    if (OD.panelGame && OD.panelGame.consoleLog) {
      const sizes = sys.split('\n').filter(l => /^【/.test(l)).map(l => {
        const m = l.match(/^【([^】]+)】/);
        return (m ? m[1] : '?') + ' ' + l.length;
      });
      OD.panelGame.consoleLog('📐 DM prompt 体积：' + sizes.join(' / ') +
        '；system 合计 ' + sys.length + ' 字，历史 ' + JSON.stringify(hist).length + ' 字');
    }
    const _msgs = [
      { role: 'system', content: sys },
      ...hist,
      { role: 'user', content: '本阶段玩家的全部行动：\n' + mergedText + '\n请输出 DM 响应 JSON。' }
    ];
    // 2026-09-12 用户建议：**格式不合规但有回复 → 自动重新生成一次**。
    // 截断/偶发格式错多半重试一次就好（比直接回退模拟 DM 体验好得多）。
    // 边界：**请求层失败（无回复）不重试**——那是网络/Key/超时，重试只是白等一遍，交给上层的分类提示。
    let text = '', resp = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      text = await OD.llm.chat(_msgs, { json: true, signal, profile: 'dm', temperature: 0.75,
        onFail: why => { lastDmFailWhy = why; }, tag: 'DM 对话' });   // maxTokens 走设置面板「输出上限」；signal：战斗结束插队 abort；2026-09-28 tag = 日志抬头功能名
      if (!text) {   // 2026-09-10：请求层失败（网络/超时/Key）——原因经 lastDmFailWhy 带出
        lastDmFailWhy = lastDmFailWhy || 'LLM 无响应';
        return null;
      }
      resp = OD.llm.extractJson(text);
      if (resp && resp.narrative) break;
      resp = null;
      if (attempt === 0) {
        if (OD.panelGame && OD.panelGame.consoleLog) {
          OD.panelGame.consoleLog('⟳ DM 回复格式不合规（' + text.length + ' 字）——自动重新生成一次…', true);
        }
        lastDmFailWhy = '';
      }
    }
    // 2026-09-12 诊断细化：原来两种情况（JSON 解析不了 / JSON 能解析但缺 narrative）合并成一句笼统话，
    // 用户看到「非合法 JSON / 字段缺失」时分不清是哪一种、也无从查起。现在分别说明 + 把原文落到 ~ 控制台。
    if (!resp) {
      // 2026-09-12：区分"被截断"与"格式错"——前者是**输出长度/上下文**问题，多半要调「输出上限」或压历史，
      // 后者才是模型不稳定。原来两种都报"非合法 JSON"，把人往错方向引（用户实测就被误导成"模型偶发"）。
      const _t = String(text);
      const _open = (_t.match(/\{/g) || []).length, _close = (_t.match(/\}/g) || []).length;
      const truncated = _open > _close;
      lastDmFailWhy = (truncated ? '⚠ 响应被**截断**（JSON 括号未闭合，通常是输出上限太小或输入太长顶爆上下文）'
        : '响应不是合法 JSON') + '（原文 ' + _t.length + ' 字）：' + _t.replace(/\s+/g, ' ').slice(0, 80);
      if (OD.panelGame && OD.panelGame.consoleLog) {
        OD.panelGame.consoleLog('← DM 回复原文（JSON 解析失败，全文前 2000 字）\n' + String(text).slice(0, 2000), true);
      }
      return null;
    }
    if (!resp.narrative) {
      lastDmFailWhy = '响应校验未通过：JSON 合法但缺 narrative 字段（收到的键：' + Object.keys(resp).join('/') + '）';
      if (OD.panelGame && OD.panelGame.consoleLog) {
        OD.panelGame.consoleLog('← DM 回复原文（缺 narrative）\n' + String(text).slice(0, 1200), true);
      }
      return null;
    }
    // 防幻觉校验：triggers/grants/worldDelta 引用必须 ∈ 档案（LLM 不产数据，只引用）
    // 2026-09-14：一律走**合并读取器**——运行时新建的实体（s.newWorld）也必须在白名单里，
    // 否则症状是"DM 刚造出来、下一轮引用却被静默丢弃"（本方案最高危的静默失败，见 §风险 1）
    const encIds = new Set(OD.allEncounters(s, campaign).map(e => e.id));
    const qiIds = new Set(OD.allQuestItems(s, campaign).map(q => q.id));
    const npcIds = new Set(OD.allNpcs(s, campaign).map(n => n.id));
    const _trRaw = (resp.triggers || []).length;
    resp.triggers = (resp.triggers || []).filter(tr =>
      tr.type === 'combat' ? encIds.has(tr.encounterId) : (tr.npcIds || []).every(id => npcIds.has(id)));
    // 2026-09-14 用户真机（「DM 描写敌人扑上来却没进战斗」）：闭包丢弃必须**可见**——否则分不清
    // 是"DM 没写 triggers"还是"写了但引用的东西不在白名单里"（DM 想打的多半是它自己即兴描写的敌人，
    // 那种实体以前根本没有创建通道 → 被这里静默丢掉）。诊断写进 ~ 控制台，真机一看就知道。
    if (_trRaw > resp.triggers.length && OD.panelGame && OD.panelGame.consoleLog) {
      OD.panelGame.consoleLog('⛔ DM 请求了 ' + _trRaw + ' 条 triggers，有 ' + (_trRaw - resp.triggers.length) +
        ' 条引用的遭遇/NPC 不在白名单里 → 丢弃（DM 想打即兴造出来的敌人时，应先用 newWorld 造遭遇 + now:true 就地开打）', true);
    }
    /* 2026-09-29 `gr173` 用户真机：在聊天框说「趁他不注意，发起攻击」，DM 却触发【预设遭遇】「藏身处的守军」
       刷了一队强盗，而场上的姗娜萨公会三人没打起来。⇒ **系统纠偏**（零 token、可测）：
       本轮文本里点名了对**场上 NPC** 动手 ⇒ 把 `combat`(遭遇) 换成 `npc-combat`(这些人 + 同阵营)，
       并把它**说出来**（系统消息 + 控制台），不静默改 DM 的意图。 */
    /* 规则层（纯函数、可单测）= `OD.attackIntentFixup`（`gr181` 抽出去，见 data.js 那段注释）：
       这里只负责**说出来**——系统消息 + ~ 控制台，绝不静默改 DM 的意图。 */
    const fix = OD.attackIntentFixup(resp, mergedText, (s.npcs || []).filter(x => x.status !== 'dead'));
    if (fix) {
      appendSys('⚠ 系统纠偏：本轮是对场上 NPC 动手 ⇒ 改为与之开战' + (fix.dropped ? '（DM 写的预设遭遇已作废）' : ''), 'warn');
      if (OD.panelGame && OD.panelGame.consoleLog) OD.panelGame.consoleLog('⚔ 攻击意图纠偏：npc-combat ' + fix.ids.join(',') + '（原 combat 触发 ' + fix.dropped + ' 条已丢弃）', true);
    }
    const _grRaw = (resp.grants || []).length;
    resp.grants = (resp.grants || []).filter(g => qiIds.has(g.itemId));
    if (_grRaw > resp.grants.length && OD.panelGame && OD.panelGame.consoleLog) {
      OD.panelGame.consoleLog('⛔ DM 请求了 ' + _grRaw + ' 件 grants，有 ' + (_grRaw - resp.grants.length) + ' 件不在任务物品白名单里 → 丢弃', true);
    }
    // 2026-09-12 新增 **take**：DM 向队伍**索取**（罚款/赔偿/没收/付款）——与 grants 反向。
    // 仍是"LLM 不产数据，只引用"：itemId 必须是队伍**实际持有**的（金币用 'gold'），数量按持有量钳制。
    // 起因（用户真机）：DM 叙事里逼玩家"签字认账"赔钱，系统却没有扣钱通道，只能干说。
    const _held = {};
    (s.inventory || []).forEach(x => {
      if (typeof x === 'string') _held[x] = (_held[x] || 0) + 1;
      else if (x && x.id) _held[x.id] = (_held[x.id] || 0) + (x.n || 1);
    });
    // 顶层 take 已废弃（玩家未选就扣钱）——仍归一（好在 applyDmResponse 里打得出日志），但**不执行**。
    resp.take = normTake(resp.take, _held);
    resp.worldDelta = (resp.worldDelta || []).filter(d => npcIds.has(d.id));
    resp.worldDelta.forEach(d => { if (d.note != null) d.note = String(d.note).slice(0, 200); });
    // 2026-09-12 用户规则（暂时）：**DM 不得凭空要检定**。只有玩家**点了带检定的建议选项**，
    // 才允许本轮进检定——否则回退成"DM 每轮都要一个检定"的推着走（用户实测：和加选项前几乎没区别）。
    // 判据来自合并事件里的 pick（点选项时登记，见 send()）。
    // 2026-09-12 用户规则定稿：**不 ban，但要"举证"**。
    // DM 可以要检定，但每条 rollRequest 必须带 `basedOn`——**引用玩家本轮的原话片段**，说明这次检定
    // 在裁定什么。系统核对这句引用是否真的出自本轮玩家行动：引不到 = 凭空要检定 → 丢弃。
    // 这样"跑步机"（每轮自己造个局面然后要你掷）被挡掉，而玩家自由文本里明确的尝试仍能过检定。
    const _flat = String(mergedText || '').replace(/\s+/g, '');
    const _before = (resp.rollRequest || []).length;
    resp.rollRequest = (resp.rollRequest || []).filter(rq => rq && quoteGrounded(rq.basedOn, _flat)).slice(0, 1);   // 每轮最多 1 条
    if (_before && !resp.rollRequest.length && OD.panelGame && OD.panelGame.consoleLog) {
      OD.panelGame.consoleLog('⛔ DM 请求了 ' + _before + ' 条检定但没有一条能引回玩家本轮的原话（basedOn 缺失/对不上）——按规则丢弃', true);
    }
    // 2026-09-11 reveals 闭包：只能引用【未解锁线索】里列出的词条 id（散文通道从"碰词"变"明说"）
    const lockedIds = new Set(OD.allEntries(s, script, wb)
      .filter(e => e && e.priority !== 'constant' && (e.keywords || []).length && !(s.unlockedEntries || []).includes(e.id))
      .map(e => e.id));
    resp.reveals = (resp.reveals || []).filter(id => lockedIds.has(id));
    // 2026-09-12 建议选项（BG3 式）：只做**形状**校验——它只是"建议玩家怎么说/怎么做"的文本，
    // 不是系统要解析的数据，所以不校验内容；玩家点了也只是填进输入框，仍走合并由 DM 裁定（两步）。
    // 形态兼容：模型可能给 [{text, check}]，也可能图省事给 ["我推门进去", ...]（纯字符串数组）——
    // 原实现只认前者，纯字符串会被整组过滤掉（用户实测「完全没看到选项」的头号嫌疑）。
    // 字段名也放宽：options / choices 都收。
    const rawOpts = resp.options || resp.choices || [];
    resp.options = (Array.isArray(rawOpts) ? rawOpts : []).slice(0, 6)
      .map(o => {
        if (typeof o === 'string') o = { text: o };
        let text = String((o && o.text) || '');
        const cs = o && (o.checks || o.check || o.skill);
        let checks = (Array.isArray(cs) ? cs : (cs ? [cs] : [])).map(x => String(x).trim()).filter(Boolean).slice(0, 3);
        // 模型可能把 tag 直接写进正文（用户给的示例：『侦测这个奇怪的不死生物（奥秘，历史）』）——
        // 抽出末尾括号内容当 tag 并从正文去掉，保证渲染时只有一份
        const m = text.match(/[（(]([^（）()]{1,20})[）)]\s*$/);
        if (!checks.length && m) {
          checks = m[1].split(/[，,、/]/).map(x => x.trim()).filter(Boolean).slice(0, 3);
          text = text.slice(0, m.index);
        }
        return { text: text.replace(/\s+/g, ' ').trim().slice(0, 60), checks,
          dc: Math.max(1, Math.min(30, parseInt(o && o.dc, 10) || 0)),
          // 2026-09-12 用户改：**索取挂在选项上**——只有点了这个选项才扣（顶层 take 已废弃）
          take: normTake(o && o.take, _held),
          // 2026-10-20 用户第 11 条：选项**承诺给的东西**（反向 take）——没写就不发
          gives: normGives(o && o.gives) };
      })
      .filter(o => o.text)
      .slice(0, 4);
    // 诊断：没选项时明确说一声（否则"功能没生效"和"模型没输出"分不清——这次就卡在这）
    if (!resp.options.length && OD.panelGame && OD.panelGame.consoleLog) {
      OD.panelGame.consoleLog('ℹ 本轮 DM 未给出建议选项（options 缺失/为空）。原始键：' + Object.keys(resp).join('/') +
        (resp.options != null ? '｜options 原值：' + JSON.stringify(resp.options).slice(0, 120) : ''), true);
    }
    // 2026-09-11 龙套 spawn 闭包：pool 只认 bitpart，id 必须 ∈ 档案龙套池；每次响应最多 2 条（防泛滥）
    const bpIds = new Set(((campaign && campaign.bitparts) || []).map(b => b.id));
    // 2026-09-12 按需生成（用户设计）：DM 只给 role（不给 id/name）也算合法——id 系统分配、名字生成器产出。
    // 新增形态比池内引用**更严**：每响应 ≤1 条（池内是总数 ≤2），否则一轮能冒出两个凭空生成的角色。
    let _newSpawn = 0;
    resp.spawn = (resp.spawn || []).filter(sp => {
      if (!sp || sp.pool !== 'bitpart') return false;
      if (sp.id) return bpIds.has(sp.id);
      if (!sp.role) return false;
      if (_newSpawn >= 1) return false;
      _newSpawn++;
      return true;
    }).slice(0, 2);
    // 2026-09-14 世界内容创作通道（newWorld）：**只给叙事壳**——DM 写名字/描述/意图，id 与数值一律系统产出。
    // 源头只做三道闸：① kind 白名单（不开自由写入口）② 各类的叙事必填字段（表在 OD.NW_KIND.need，与分发端同一份）
    // ③ **每响应总数 ≤1**——先 filter 再 slice(1)，多种 kind 混装也只放行第一条（"每种 ≤1"拦不住这种绕法）。
    // 配额与落地在 applyDmResponse 的 nwAllow/nwCommit（同 spawn 的"源头 + 分发端双保险"）。
    const _nwRaw = (resp.newWorld || []).length;
    resp.newWorld = (resp.newWorld || []).filter(nw => {
      const k = nw && OD.NW_KIND[nw.kind];
      if (!k) return false;
      return (k.need || []).every(f => String(nw[f] == null ? '' : nw[f]).trim());
    }).slice(0, 1);
    // 被砍掉的要说一声（~ 控制台）：DM 在叙事里可能已经把 3 件事都写了，实际只落地 1 件——
    // 不说的话下一轮它会以为都做过（同"静默失效比报错更糟"的既有教训）
    if (_nwRaw > resp.newWorld.length && OD.panelGame && OD.panelGame.consoleLog) {
      OD.panelGame.consoleLog('⚠ DM 本轮请求了 ' + _nwRaw + ' 条 newWorld，实际只放行 ' + resp.newWorld.length +
        ' 条（每响应 ≤1 / 该 kind 未实现 / 缺必填叙事字段）', true);
    }
    // 2026-09-11 worldDelta.learned 闭包：只能引用世界日志里已存在的 id（LLM 不产数据，只引用）
    const _wl0 = logStore(s);
    const logIds = new Set(_wl0.hot.map(e => e.id).concat((_wl0.warm || []).map(c => c.id)));
    resp.worldDelta.forEach(d => {
      if (Array.isArray(d.learned)) {
        const kept = d.learned.filter(id => logIds.has(id));
        if (kept.length) d.learned = kept; else delete d.learned;
      }
    });
    sanitizeRollRequests(resp);   // 2026-09-01 检定请求防幻觉（playerName/stat/skill/dc 白名单）
    return resp;
  }
  /** 2026-09-01 检定请求防幻觉过滤（抽公共——llmDmResponse 源头 + applyDmResponse 入口双保险）：
      playerName ∈ 队伍、stat ∈ 六属性、skill ∈ 18 技能、dc 1-30 */
  function sanitizeRollRequests(resp) {
    if (!resp || !Array.isArray(resp.rollRequest)) return;
    const s = OD.session.get();
    const partyNames = new Set((s.party || []).map(p => p.name));
    const STATS = new Set(['str', 'dex', 'con', 'int', 'wis', 'cha']);
    resp.rollRequest = resp.rollRequest.filter(r => r && partyNames.has(r.playerName) && STATS.has(r.stat) &&
      (!r.skill || OD.SKILL_TABLE[r.skill]) && Number(r.dc) >= 1 && Number(r.dc) <= 30);
  }
  /* ---------------- 建议选项 → 检定（2026-09-12 用户规则） ----------------
     检定**只能由玩家点选、且带 tag 的建议选项**触发；DM 自己的 rollRequest 一律丢弃。
     tag 形态：18 技能名（奥秘/游说/察觉…）或六属性中文名（力量/敏捷…）；多个候选时取该角色修正最高的那个。 */
  /** tag → 检定请求用的 {stat, skill} */
  function tagToCheck(tag) {
    const t = String(tag || '').trim();
    const ATTR = { '力量': 'str', '敏捷': 'dex', '体质': 'con', '智力': 'int', '感知': 'wis', '魅力': 'cha',
      str: 'str', dex: 'dex', con: 'con', int: 'int', wis: 'wis', cha: 'cha' };
    if (OD.SKILL_TABLE && OD.SKILL_TABLE[t]) return { stat: OD.SKILL_TABLE[t], skill: t };
    if (ATTR[t]) return { stat: ATTR[t], skill: '' };
    return null;
  }
  /** 多个候选 tag 里选该角色修正最高的（玩家点这条，就是想用自己擅长的方式做） */
  function bestCheckOf(p, tags) {
    const prof = OD.PROF_BY_LEVEL[Math.min(20, p.level || 1)] || 2;
    let best = null, bestMod = -99;
    (tags || []).forEach(tag => {
      const c = tagToCheck(tag);
      if (!c) return;
      const statV = (p.attributes || {})[c.stat] != null ? p.attributes[c.stat] : 10;
      const trained = c.skill ? (p.skills || []).includes(c.skill) : false;
      const mod = OD.mod(statV) + (trained ? prof : 0);
      if (mod > bestMod) { bestMod = mod; best = c; }
    });
    return best;
  }
  /** 判据（2026-09-12 用户规则）：DM 要检定必须**举证**——`basedOn` 要能在本轮玩家行动文本里找到出处。
      容忍轻微改写：只要引用里有**连续 4 个字**原样出现在玩家行动里就算有出处（够挡"凭空要检定"，
      又不至于因为模型换了标点/语气词就误杀）。 */
  function quoteGrounded(quote, flatHay) {
    const q = String(quote == null ? '' : quote).replace(/\s+/g, '');
    const h = String(flatHay || '');
    if (q.length < 4 || !h) return false;
    for (let i = 0; i + 4 <= q.length; i++) if (h.indexOf(q.slice(i, i + 4)) !== -1) return true;
    return false;
  }
  /** 点了建议选项的那个玩家 → 由谁掷骰（该玩家名下的角色；单人取第一个非 AI 角色） */
  function pickerOf(playerName) {
    const s = OD.session.get();
    if (!s) return null;
    const cand = (s.party || []).filter(p => p && !p.summoned && !p.isDead && !p.isDown);
    if (!cand.length) return null;
    if (playerName) { const mine = cand.find(p => p.owner === playerName); if (mine) return mine; }
    return cand.find(p => !p.ai && p.owner !== 'ai') || cand[0];
  }
  /** 选项确认面板（2026-09-12 用户要求）：**带 take 或 checks 的选项先弹这一步**——
      把"将要付出什么"摆清楚（交出哪些钱物给谁 / 需要什么检定 DC 多少），**可以随时 ✕ 掉放弃**。
      确认后才真正扣钱、掷骰、把选项文本发出去。
      起因（真机）：原来点一下就直接扣钱 + 直接发送 + 选项消失，玩家完全没有反悔余地。 */
  function confirmOption(o, onOk) {
    const lines = [];
    if (o.take && o.take.length) {
      lines.push('将交出：' + o.take.map(t => (t.itemId === 'gold' ? (t.count + ' gp')
        : ((OD.findItem(t.itemId) || { name: t.itemId }).name + (t.count > 1 ? '×' + t.count : '')))
        + (t.note ? '（' + t.note + '）' : '')).join('、'));
    }
    if (o.gives && o.gives.length) {   // 2026-10-20 用户第 11 条：确认面板也要把"能拿到什么"写清楚
      lines.push('将获得：' + o.gives.map(g => (g.itemId === 'gold' ? (g.count + ' gp')
        : ((OD.findItem(g.itemId) || { name: g.name || g.itemId }).name + (g.count > 1 ? '×' + g.count : '')))
        + (g.note ? '（' + g.note + '）' : '')).join('、'));
    }
    if (o.checks && o.checks.length) {
      const roller = pickerOf(mpSelfName() || null);
      const chk = roller && bestCheckOf(roller, o.checks);
      lines.push('需要检定：' + ((chk && chk.skill) ? chk.skill : o.checks.join('／')) + '　DC ' + (o.dc || 13) +
        (roller ? '（' + roller.name + '）' : ''));
    }
    const body = OD.ui.openOverlay('', { title: '⚙ 确认行动', cls: 'popup' });   // 可关闭：✕ / 点外面都行
    body.innerHTML = '<div class="pvrow"><b>' + esc(o.text) + '</b></div>' +
      lines.map(l => '<div class="pvrow" style="color:var(--gold)">' + esc(l) + '</div>').join('') +
      '<button class="nav primary" data-optgo="1" style="margin-top:12px;width:100%">确认</button>' +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:8px">（✕ 或点外面 = 取消，什么都不做）</div>';
    body.querySelectorAll('[data-optgo]')[0].onclick = () => { OD.ui.closeOverlay(); onOk(); };
  }
  /** 校验/归一"交出一批钱/物"的条目（顶层 take 与 options[].take **共用同一套**）：
      **只认队伍实际持有的**（金币 'gold'），别名归一（钱袋→pouch），数量按持有量钳制；拿不到 → 丢弃。
      held: { id: 持有数 }（由 llmDmResponse 按 s.inventory 统计）。 */
  function normTake(list, held) {
    return (Array.isArray(list) ? list : []).map(t => {
      if (!t || !t.itemId) return null;
      const id = (t.itemId === 'gold') ? 'gold' : (resolveItemId(t.itemId) || String(t.itemId));
      if (!held[id]) return null;   // 队伍没有 → 丢弃（凭空 take 不可能）
      return { itemId: id, count: Math.max(1, Math.min(held[id], parseInt(t.count, 10) || 1)),
        note: String(t.note || '').slice(0, 30) };
    }).filter(Boolean);
  }
  /** 2026-10-20 用户第 11 条（真机：地精「1 gp 一根火把」，付了钱背包里没有火把）——
      **选项的"给东西"通道**（`gives`，与 `take` 严格对称）。
      校验口径：物品 id 先按 `resolveItemId` 归一（中文名/别名都认，火把→torch）；
      解析不到的条目丢弃并回报（绝不发一个"背包里显示原始 id"的假物品）。
      `count` 钳到 1..99；`gold` = 给钱。 */
  function normGives(list) {
    return (Array.isArray(list) ? list : []).slice(0, 5).map(g => {
      if (!g) return null;
      const raw = g.itemId || g.name || g.id;
      if (!raw) return null;
      if (raw === 'gold' || raw === 'gp' || raw === '金币') {
        return { itemId: 'gold', name: '金币', count: Math.max(1, Math.min(9999, parseInt(g.count, 10) || 1)),
          note: String(g.note || '').slice(0, 30) };
      }
      const id = resolveItemId(raw);
      if (!id) return null;
      const it = OD.findItem(id) || { name: raw };
      return { itemId: id, name: it.name, count: Math.max(1, Math.min(99, parseInt(g.count, 10) || 1)),
        note: String(g.note || '').slice(0, 30) };
    }).filter(Boolean);
  }
  /** 执行"选项给玩家东西"：**只有玩家真的选了才发**（与 take 同一条时机）。
      返回实际发放清单（撤回这条消息时按它原样收回，见 undoGives）。 */
  function applyGives(list) {
    const s = OD.session.get();
    if (!s || !Array.isArray(list) || !list.length) return [];
    const applied = [];
    list.forEach(g => {
      if (!g || !g.itemId) return;
      const n = Math.max(1, parseInt(g.count, 10) || 1);
      if (g.itemId === 'gold') {
        OD.session.addGold(s, n);
      } else {
        for (let i = 0; i < n; i++) s.inventory.push(g.itemId);
      }
      const label = g.itemId === 'gold' ? (n + ' gp') : ((OD.findItem(g.itemId) || { name: g.name || g.itemId }).name + (n > 1 ? ' ×' + n : ''));
      appendSys('🎁 获得：' + esc(label) + (g.note ? '（' + esc(g.note) + '）' : ''), 'item');
      logEvent('grant', g.itemId, null, g.itemId, { targetName: label, cause: g.note || '选项奖励' });
      applied.push({ itemId: g.itemId, count: n });
    });
    if (applied.length) renderSide();
    return applied;
  }
  /** 撤回点选消息：把 `applyGives` 发出去的东西原样收回（与 refundTake 严格对称）。 */
  function undoGives(applied) {
    const s = OD.session.get();
    if (!s || !Array.isArray(applied) || !applied.length) return 0;
    let n = 0;
    applied.forEach(g => {
      if (!g || !g.itemId) return;
      const count = Math.max(0, g.count | 0);
      if (!count) return;
      if (g.itemId === 'gold') {
        OD.session.spendGold(s, Math.min(count, OD.session.goldCount(s)));
        n += count;
        return;
      }
      for (let i = 0; i < count; i++) {
        const idx = (s.inventory || []).findIndex(x => (typeof x === 'string' ? x : (x && x.id)) === g.itemId);
        if (idx < 0) break;
        const slot = s.inventory[idx];
        if (typeof slot === 'string' || !(slot.n > 1)) s.inventory.splice(idx, 1);
        else slot.n--;
        n++;
      }
    });
    if (n) { appendSys('↩ 撤回：刚才获得的 ' + n + ' 件东西已收回（选项放回来重选）', 'warn'); renderSide(); }
    return n;
  }
  /** 执行"交出一批钱/物"（2026-09-12）：**只从队伍实际持有里拿**——逐件查存在性、超量钳到持有量。
      调用点：**选项自带的 take**（玩家点了才扣，主路径）。顶层 resp.take 已废弃。
      条目已在 llmDmResponse 按 `_held` 过滤过；这里再兜一次（防超扣/负数）。
      返回**实际扣下的清单** [{itemId,count}]——撤回这条消息时按它原样退回（refundTake）。 */
  function applyTake(list) {
    const s = OD.session.get();
    if (!s || !Array.isArray(list)) return [];
    let total = 0;
    const applied = [];   // 2026-09-12：实际扣下的清单（已钳量）——撤回时按它原样退回，见 refundTake
    list.forEach(t => {
      if (!t || !t.itemId) return;
      const it = OD.findItem(t.itemId) || { name: t.itemId };
      let took = 0;
      if (t.itemId === 'gold') {
        took = Math.min(t.count || 1, OD.session.goldCount(s));
        if (took > 0) OD.session.spendGold(s, took);
      } else {
        // 逐件查存在性 + 就地移除，且**与存在性检查用同一套匹配**（字符串形态 或 {id,n} 堆叠形态）。
        // 不用 removeOne：它是严格 indexOf，对 {id,n} 对象形态对不上。
        for (let i = 0; i < (t.count || 1); i++) {
          const idx = (s.inventory || []).findIndex(x => (typeof x === 'string' ? x : (x && x.id)) === t.itemId);
          if (idx < 0) break;
          const slot = s.inventory[idx];
          if (typeof slot === 'string' || !(slot.n > 1)) s.inventory.splice(idx, 1);
          else slot.n--;   // 堆叠对象：扣一份
          took++;
        }
      }
      if (took > 0) {
        const label = t.itemId === 'gold' ? (took + ' gp') : it.name + (took > 1 ? ' ×' + took : '');
        appendSys('💸 交出：' + esc(label) + (t.note ? '（' + esc(t.note) + '）' : ''), 'warn');
        logEvent('grant', t.itemId, t.itemId, null, { targetName: label + '（交出）', cause: t.note || 'DM 索取' });
        total += took;
        applied.push({ itemId: t.itemId, count: took });
      }
    });
    if (total) renderSide();
    return applied;
  }
  /** 龙套登场（2026-09-12 抽出）：**池内 spawn 与按需生成两条路径共用这一处**——
      抽一套，杜绝"两套登场逻辑漏一处静默"（§3.21 的教训）。返回 true = 真的登场了（调用方据此限流）。 */
  /** 交易结束后要不要重开面板刷新？（2026-09-12 抽出以便测试——判据本身曾出错）
      ① 本机确实开过交易面板 ② 开的就是这个 NPC 的 ③ 它此刻仍是当前弹层（没被别的弹层顶掉）
      ——**不能**用 `!mpActive() || d.player === mpSelfName()`：交易面板确认按钮不传 d.player，
      只要连着房间 mpActive() 为真，两头都不成立 → 面板永不刷新（用户实测"待交易区没清空"）。 */
  function shouldReopenTrade(n) {
    return !!(n && tradeDrawHook && tradeDrawNpc === n.id &&
      /trade-panel/.test((document.getElementById('ovlBody') || {}).__ovlCls || ''));
  }
  /** 龙套通用 stat block 覆盖（2026-09-29 `gr172` 用户拍板：「**龙套当怪物处理**，但也要有基本的技能构筑
      和不同的六项属性」）：身份/六属性/技能/特性走 `enrichNpc`（与 PC 共用一套数据），
      **战斗数值**取符合当前区域 CR 的随机模板（平民/警卫/斥候/邪教徒/暴徒/祭司/狂战士/老兵）。
      ⚠ 必须在 `enrichNpc` **之后**覆盖：`npcLevelOf` 会拿 HP 反推等级（≥40 ⇒ +1）——先塞 HP 会让龙套
        "凭血量升级"；而且 `enrichNpc` 这条路径的全局骰消耗必须与 `gr171` **逐位一致**（§gr169 骰序平移）。
      ⚠ 抽取走**私有骰源**（按龙套 id 定死）：不吃全局 `Math.random`，同一龙套读档/重登场不换人。 */
  function applyMookStat(npc, bp, s) {
    const mk = OD.npcMookFor(s.regionLevel, { tier: npc.tier, lite: true,
      rng: OD.npcRngFor('mook|' + bp.id + '|' + s.regionLevel) });
    npc.hp = Math.max(npc.hp || 0, mk.hp || 0);
    npc.maxHp = Math.max(npc.maxHp || 0, npc.hp);
    npc.ac = Math.max(npc.ac || 0, mk.ac || 0);
    npc.attackBonus = Math.max(npc.attackBonus || 0, mk.attackBonus || 0);
    /* 伤害**只升不降**（龙套本来就是派生 1d6/1d8，被模板降级会显得莫名其妙）：
       按期望值比较（`1dX` 均值 = (X+1)/2 + 调整）。 */
    const avg = (d, b) => { const m = /^1d(\d+)`/.exec(String(d || '')); return (m ? (Number(m[1]) + 1) / 2 : 0) + (Number(b) || 0); };
    if (mk.damageDice && avg(mk.damageDice, mk.damageBonus) > avg(npc.damageDice, npc.damageBonus)) {
      npc.damageDice = mk.damageDice;
      npc.damageBonus = Math.max(npc.damageBonus || 0, mk.damageBonus || 0);
    }
    if (mk.size) npc.size = mk.size;
    npc.mook = mk.name;   // 面板显示"按哪种怪处理"（真机验收用）
    return npc;
  }
  function spawnBitpart(bp, region) {
    const s = OD.session.get();
    if (!bp || !bp.id) return false;
    if ((s.npcs || []).some(n => n.id === bp.id)) return false;   // 已登场
    s.spawned = s.spawned || {};
    s.spawned[region] = s.spawned[region] || [];
    if (s.spawned[region].length >= 6) return false;   // 每区域上限（防龙套泛滥涌进交互面板）
    const npc = OD.enrichNpc({ ...bp, attitude: 50, status: 'active', region, stock: [] },
      { level: s.regionLevel, chapter: OD.sessionChapter(s) });
    applyMookStat(npc, bp, s);   // 2026-09-29 `gr172`：再盖上区域 CR 的通用 stat block
    s.npcs.push(npc);
    s.spawned[region].push(bp.id);
    // 存续名册：changeRegion 会整表重建 s.npcs，离开区域的龙套会被丢弃——没有这份名册就再也回不来
    // （attitude/status 等状态随之保留，比从 campaign.bitparts 重建更真实）
    s.spawnedNpcs = s.spawnedNpcs || {};
    s.spawnedNpcs[bp.id] = npc;
    appendSys('👤 出现：' + esc(bp.name) + '（' + esc(bp.role || '路人') + '）', '');
    logEvent('spawn', bp.id, 'pool', region, { targetName: bp.name, region, cause: 'DM 在叙事中引入的无名配角' });
    return true;
  }
  /** 2026-09-14 用户需求：真人**新加入**冒险 → 广播 + 进合并列表告诉 DM。
      调用点：panel-multiplayer 的 mpRestoreOwner（所有"控制权交给真人"的唯一收口：接管/占据/AI 让位）——
      那里会区分"重连"（本来就属于他，不打扰 DM）与"新加入"。 */
  function announceJoin(playerName) {
    const s = OD.session.get();
    if (!s || !s.campaignId || !playerName) return null;
    appendSys('👥 ' + esc(playerName) + ' 加入了冒险', 'item');
    return stageAdd({ type: 'join', player: playerName,
      party: (s.party || []).map(p => p.name).join('、') });
  }

  /** 居民预登记（2026-09-14 新区域带居民）：与 spawnBitpart **同一套三件套**，但不推当前 s.npcs——
      玩家还没到那个区域；到达时 changeRegion 的恢复循环按 `s.spawned[region]` 自动登场。
      与龙套共用一处写入语义，避免"两条登场逻辑漏一处静默"（§3.21 的教训）。 */
  function preRegisterBitpart(bp, region) {
    const s = OD.session.get();
    if (!bp || !bp.id || !region) return false;
    s.spawned = s.spawned || {};
    s.spawned[region] = s.spawned[region] || [];
    if (s.spawned[region].length >= 6) return false;   // 每区域上限（与 spawnBitpart 同口径）
    // 2026-09-29 `gr172`：居民预登记与龙套**同一套 stat block**（`applyMookStat`，见 `spawnBitpart` 上方注释）。
    const npc = OD.enrichNpc({ ...bp, attitude: 50, status: 'active', region, stock: [] },
      { level: s.regionLevel, chapter: OD.sessionChapter(s) });
    applyMookStat(npc, bp, s);
    s.spawned[region].push(bp.id);
    s.spawnedNpcs = s.spawnedNpcs || {};
    s.spawnedNpcs[bp.id] = npc;
    return true;
  }

  /* ---------------- 2026-09-14 世界内容运行时创作通道（newWorld） ----------------
     DM 即兴创作 → 玩家能看见、能走过去、能被再次引用。**只给叙事壳**：DM 写名字/描述/意图，
     id、数值、结构一律系统产出（沿用按需龙套已验证的纪律：LLM 不产数据，只引用）。
     结构（kind → 数组/前缀/配额/必填）见 data.js 的 OD.NW_KIND；读取一律走 OD.allXxx 合并读取器，
     所以新实体**自动**进闭包白名单（triggers/grants/reveals/progress.regionId 都读合并后的表）。
     收口两函数（六类共用）：nwAllow 判能否建（未实现 kind / 客机 / 超配额），nwCommit 落库（幂等去重）。 */
  const NW_CREATE = {
    entry: (s, req) => nwCreateEntry(s, req),
    region: (s, req) => nwCreateRegion(s, req),
    encounter: (s, req) => nwCreateEncounter(s, req),
    // 2026-09-15 后续阶段三类齐活（上一轮注释写的"加一行即可"）：任务 / 任务物品 / 有名 NPC
    quest: (s, req) => nwCreateQuest(s, req),
    questItem: (s, req) => nwCreateQuestItem(s, req),
    npc: (s, req) => nwCreateNpc(s, req),   // ⚠ 异步 fire-and-forget：恒返回 null（见函数头注释）
    loot: (s, req) => nwCreateLoot(s, req)  // 2026-09-30 `gr188` 用户 H1：散落物（野生/无人认领的地面物品）
  };
  /** 幂等键：kind + 名字。applyDmResponse 存在被重放的路径（合并竞态 abort 后重发），
      重放时 id 会重新分配成新 id，只看"长度"拦不住，必须按内容去重。 */
  function nwKey(kind, o) {
    const n = o.name || o.title || o.label || o.role || '';
    return kind + '|' + String(n).replace(/\s+/g, ' ').trim();
  }
  /** 能否创建：未实现/未知 kind、客机（生成与落地只在房主，客机靠快照）、超每场配额 → 全部静默 false */
  function nwAllow(s, kind) {
    const k = OD.NW_KIND[kind];
    if (!k || !NW_CREATE[kind]) return false;
    if (mpIsGuest()) return false;
    if (OD.nw(s)[k.arr].length >= k.limit) return false;   // 配额直接看数组长度——落档即持久，读档不会重置成无限
    return true;
  }
  /** 落库（幂等）：重复（同 kind+名字）→ 返回 null，调用方据此**连系统消息也不发**（静默必须是干净的）。
      keyOverride：少数 kind 的"DM 稳定输入"不是名字——运行时有名 NPC（npc）**只有 role 是稳定的**，
      名字是生成器每次现产的（按名字去重拦不住重放，会凭空多出一个人），所以由调用方传入 `npc|<role>`。 */
  function nwCommit(s, kind, obj, keyOverride) {
    if (!obj) return null;
    const k = OD.NW_KIND[kind];
    const key = keyOverride || nwKey(kind, obj);
    const arr = OD.nw(s)[k.arr];
    if (arr.some(x => x && x._nwKey === key)) return null;
    obj._nwKey = key;
    arr.push(obj);
    return obj;
  }
  /** 词条（线索）：DM 写名字+正文，系统补 id/priority/type/keywords 并**创建即解锁**。
      为什么创建即解锁：若并入"未解锁池"等 reveals/关键词触发，DM prompt 里就会列出**永不触发**的关键词
      （契约欺骗），且要多改 4 处消费点。type 留空是安全属性——extractScriptNpcs/Regions/QuestItems
      只认 type==='npc'/'region'/'item'，空值天然不会被误当成档案实体提取。 */
  function nwCreateEntry(s, req) {
    const name = String(req.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    const content = String(req.content || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!name || !content) return null;
    const kws = (Array.isArray(req.keywords) ? req.keywords : [])
      .map(x => String(x).trim()).filter(Boolean).slice(0, 3);
    const e = { id: OD.nwNextId('entry', s), name, content, priority: 'trigger', type: '',
      keywords: kws.length ? kws : [name], tags: ['clue'], forceWith: [] };
    if (!nwCommit(s, 'entry', e)) return null;
    const unlocked = s.unlockedEntries || (s.unlockedEntries = []);
    if (unlocked.indexOf(e.id) === -1) unlocked.push(e.id);
    /* 2026-09-26 用户第 2 项（区域图「本章线索」）：世界知识面板要显示"什么时候拿到的"——
       顺手记一个**相对**时间戳（回合），不新增独立计数器（老档没有这个字段也不会崩）。 */
    (s.entryAt = s.entryAt || {})[e.id] = s.turn || 0;
    appendSys('获得线索：' + esc(e.name) + ' 🔑', 'clue');
    logEvent('unlock', e.id, 'locked', 'unlocked', { targetName: e.name, cause: lastCause || 'DM 在叙事中引出的新线索' });
    renderSide();
    return e;
  }
  /** 遭遇（威胁）：DM 写叙事名 + 一句描述，**系统配怪**——从怪物池按当前区域等级带取，
      先按 hint（中文名/描述）匹配，匹配不到就按等级带随机取。数量由系统定（**不用随机数**：
      本条链路在测试里会被直接调用，掷骰会平移全局 RNG 序列，把无关用例翻红——见 battle-flow 顶部说明）。
      `now:true` = 就地开打（DM 叙事里敌人已经扑上来了，系统同一轮把它排进开战队列）。 */
  function nwCreateEncounter(s, req) {
    const label = String(req.label || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    const hint = String(req.hint || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!label) return null;
    const setBook = (function () { try { return OD.store.findBook(s.worldbook || s.script); } catch (e) { return null; } })();
    /* 2026-10-18：DM 可以按【本书怪物池】点名怪（newWorld.enemies）。
       只接受池内条目；认不出/不在池里的**丢弃并回告**（不静默换怪）。 */
    const poolIds = ((setBook && setBook.monsterPool) || []).filter(id => OD.findMonster(id));
    let forced = null;
    if (Array.isArray(req.enemies) && req.enemies.length) {
      const specs = [], bad = [];
      req.enemies.slice(0, 4).forEach(e => {
        const ref = e && (e.type != null ? e.type : e.id);
        const hit = OD.resolveMonsterRef(ref);
        if (!hit) { bad.push(String(ref || '?')); return; }
        if (poolIds.length && poolIds.indexOf(hit.id) < 0 && poolIds.indexOf(hit.name) < 0) { bad.push(hit.name); return; }
        const n = Math.max(1, Math.min(8, Math.round(Number(e && e.count) || 1)));
        const ex = specs.find(x => x.type === hit.name);
        if (ex) ex.count = Math.min(8, ex.count + n); else specs.push({ type: hit.name, count: n });
      });
      if (specs.length) forced = specs;
      if (bad.length) appendSys('⚠ 这次遭遇点名了不在本书怪物池/认不出的怪：' + esc(bad.join('、')) + '（已丢弃，其余照常）', 'warn');
    }
    /* 2026-09-26 用户反馈（1）真 bug：DM 即兴开战时**要取用本书的遭遇组**，但这里原来只认 `kind:'public'`
       ——而公用组按钮已按用户要求删除 ⇒ **永远取不到组**，于是退回等级带配出地精/狼（真机：用户建的
       「侧2 Lv6（8 只）」被无视）。现在按**剧情组优先**取：
         ① 当前章 + 当前区域（含按 hint 匹配的更高优先）→ ② 当前章任意区域 → ③ 公用组（若有）→ ④ 池/等级带。 */
    const setHit = (function () {
      const seed = (s.turn || 0) + '|dm|' + label;
      const ch = OD.sessionChapter(s);
      const camp = OD.store.findCampaign(s.campaignId);
      const curReg = (OD.allRegions(s, camp).find(r => r.id === s.regionId) || {});
      const inRegion = OD.encounterSetsFor(setBook, { kind: 'story', chapter: ch, region: s.regionId, regionName: curReg.name });
      /* hint/label 命中（组名或组里的怪名与 DM 的描述对得上）优先——DM 说"两个巨魔"时别给它吸血鬼组。
         ⚠ 同时吃 `hint` 与 `label`：DM 常把玩家点名的组名写进 label（真机："测试3"）。 */
      const needle = ((hint || '') + ' ' + (label || '')).trim();
      const hit = (hay) => !!hay && needle.length >= 2 && (String(hay).indexOf(needle) !== -1 || needle.indexOf(String(hay)) !== -1);
      const byHint = needle ? inRegion.filter(st =>
        hit(st.label) ||
        (st.enemies || []).some(e => { const t = String((e && (e.type != null ? e.type : e.id)) || ''); return t && t.length >= 2 && needle.indexOf(t) !== -1; })) : [];
      return OD.pickEncounterSet(byHint, seed)
        || OD.pickEncounterSet(inRegion, seed)
        || OD.pickEncounterSet(OD.encounterSetsFor(setBook, { kind: 'story', chapter: ch }), seed)
        || OD.pickEncounterSet(OD.encounterSetsFor(setBook, { kind: 'public', cr: s.regionLevel }), seed);
    })();
    const setSpecs = setHit ? OD.encounterSetSpecs(setHit) : null;
    let enemies = null, encLevel = s.regionLevel;
    if (forced) {
      enemies = forced;
    } else if (setSpecs) {
      enemies = setSpecs.map(x => ({ type: x.type, count: x.count }));
      encLevel = OD.crValue(setHit.cr) || s.regionLevel;
    } else {
      /* 2026-09-26 用户第 4 项：DM 即兴遭遇也**优先用这本书指定的怪**（与建团那条路同一口径）——
         池里一个都配不出时退回区域等级带（**不阻断 DM 叙事**）。 */
      const bkPool = ((setBook && setBook.monsterPool) || []).filter(id => OD.findMonster(id));
      const pickMon = extra => OD.queryMonsters(Object.assign({ level: s.regionLevel, pool: bkPool.length ? bkPool : null }, extra || {}));
      let rows = pickMon({ kw: hint });                 // 先按叙事描述匹配（书里指定的怪里找）
      if (!rows.length) rows = pickMon({});             // 再退一步：书里指定的怪里任取
      if (!rows.length) rows = OD.queryMonsters({ level: s.regionLevel });   // 池空/配不出 → 按等级带兜底
      /* 2026-10-18：不再固定“前 2 条 / 各 1 只”；用 5e XP 预算从候选里凑 1~3 种，
         目标是 Hard、不越过 Deadly；预算模块不可用时退回确定性 1~2 种。 */
      const names = rows.map(x => String(x).split('|')[0]).filter(Boolean);
      const cand = names.map(n => OD.findMonster(n)).filter(Boolean)
        .map(m => ({ id: m.id, name: m.name, cr: m.cr, tags: m.tags }));
      let plan = null;
      if (OD.encounterBudget && cand.length) {
        try {
          plan = OD.encounterBudget.planEncounter(cand, {
            partyLevel: s.regionLevel, partySize: (s.party || []).length || 4, difficulty: 'hard', limit: 1
          })[0];
        } catch (e) { plan = null; }
      }
      if (plan) enemies = plan.enemies;
      else {
        const row = names.slice(0, 2);
        if (!row.length) return null;   // 当前等级带里一个怪都配不出（极端）→ 静默不建
        enemies = row.length > 1 ? row.map(t => ({ type: t, count: 1 })) : [{ type: row[0], count: 2 }];
      }
    }
    const id = OD.nwNextId('encounter', s);
    const enc = { id, label, region: s.regionId || '', level: encLevel,
      trigger: { keywords: [label], condition: 'dm' }, enemies, loot: [] };
    if (!nwCommit(s, 'encounter', enc)) return null;
    appendSys('⚠ 新的威胁：' + esc(label) + '（' + enemies.map(e => esc(e.type) + '×' + e.count).join('、') + '）', 'warn');
    logEvent('spawn', id, 'dm', s.regionId || '', { targetName: label, region: s.regionId || '', cause: 'DM 在叙事中引入的威胁' });
    renderSide();
    return enc;
  }
  /** 区域：DM 写名字+描述（+可选 ≤2 名居民），系统给 id/等级/前置/布局。
      三个"系统强制"：level 跟随当前（不信 DM 的数值声明）、unlockType 强制空（立即可达——
      透传给 DM 的值又没有合法 unlockRef 校验，会产生**永久锁死**的死节点）、scene 复用当前布局
      （不新造场景生成链）。居民走龙套三件套预登记，不写 reg.npcs（那里 changeRegion 从**档案**取详情）。 */
  function nwCreateRegion(s, req) {
    const name = String(req.name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    const desc = String(req.desc || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!name) return null;
    const id = OD.nwNextId('region', s);
    const reg = { id, name, desc, level: s.regionLevel,
      from: s.regionId || '', unlockType: '', unlockRef: '', unlockNote: '',
      npcs: [], shops: [], scene: s.regionScene || null };
    /* 2026-09-30 `gr189`（C3 区域棘轮，游玩期）：区域骨架已经成形（≥ `OD.REGION_RATCHET_MIN` 个）时，
       运行期只允许**挂到已有区域**下的新地点——不许再凭空铺一块独立骨架（防 LLM 反复重铺地点）。
       锚点 = DM 写的 parent，缺省 = 当前所在区域（本函数本来就把 `from` 强制写成它）；
       锚点解析不出来 ⇒ **fail-closed 拒绝 + 说明**（绝不静默：静默丢内容是本项目最忌讳的一类 bug）。 */
    const rat = OD.regionRatchetOk(OD.allRegions(s, OD.store.findCampaign(s.campaignId)),
      { parent: req.parent, from: s.regionId });
    if (!rat.ok) {
      appendSys('⚠ 新的地点「' + esc(name) + '」没有挂到任何已有区域——已拒绝（' + esc(rat.why) + '）。' +
        '请把新内容挂在已有地点下，不要另起一块地图。', 'warn');
      return null;
    }
    if (!nwCommit(s, 'region', reg)) return null;
    // 居民：异步生成（不阻塞本轮叙事，同按需龙套）；生成**前后各查一次**（异步期间玩家可能已跑过去）
    (Array.isArray(req.residents) ? req.residents : []).slice(0, 2).forEach(r => {
      const role = String((r && r.role) || '').trim();
      if (!role) return;
      const camp = OD.store.findCampaign(s.campaignId) || {};
      const existingNames = () => Object.keys((OD.session.get() || s).spawnedNpcs || {})
        .map(k => s.spawnedNpcs[k] && s.spawnedNpcs[k].name).filter(Boolean);
      try {
        OD.genBitpart({ role, hint: (r && r.hint) || '', worldSummary: camp.worldSummary,
          existingNames: existingNames(),
          nextId: () => {   // 'bp-r-N' = region resident（与池内 bp-N / 按需 bp-new-N 同族不同段，便于排查）
            const cur = OD.session.get() || s;
            const taken = OD.nwTakenIds(cur, camp);
            let n = 1;
            while (taken.has('bp-r-' + n)) n++;
            return 'bp-r-' + n;
          } }).then(bp0 => {
          const cur = OD.session.get();
          if (!bp0 || !cur) return;
          /* 2026-10-13 用户第 21 条：与 `nwCreateNpc` 同一口径——DM 给的 hint 必须挂进 bitpart
             （区域"居民"也是有名字、以后会出场的人，种族同样要以人设为准，不能靠角色表兜底猜）。 */
          const bp = ((r && r.hint) ? Object.assign({}, bp0, { hint: String(r.hint).slice(0, 60) }) : bp0);
          if (!(OD.nw(cur).regions || []).some(x => x.id === id)) return;   // 该区域已被丢弃（理论上不会）
          /* 2026-10-09 用户第 19/20 条（真机：「NPC 动态出现时，交互面板下面**NPC 动态不刷新**，
             点了其他地方点回交互，才看到新 NPC」+「客机也是一样的毛病」）——**真根因**：
             这里原来只调 `preRegisterBitpart`（仅登记到 `s.spawned/spawnedNpcs` 名册，
             **不进 `s.npcs`**）⇒ 交互面板（读 `OD.npcsInRegion` → `s.npcs`）当场看不到这个人；
             只有**切区域**触发 `changeRegion` 重建名册时才把他带进来 —— 正是用户描述的"点走再点回"。
             ⇒ 若这个新区域**就是玩家当前所在区域**，直接走 `spawnBitpart`（进 s.npcs + 「👤 出现」+ renderSide
             一条链跑完，客机由紧随其后的快照广播同步）；不在当前区域才退回预登记（到那儿再登场）。 */
          const now = OD.session.get() || cur;
          if (now.regionId === id) { if (spawnBitpart(bp, id)) renderSide(); }
          else if (preRegisterBitpart(bp, id)) renderSide();
        }).catch(() => {});   // 失败静默：叙事已经发生了，只是那个居民不再被引用
      } catch (e) { /* 同步抛同样静默（不能连累整条 DM 响应） */ }
    });
    // 带上"怎么去"（用户真机：DM 叙事里带队过去了，系统却没切——玩家不知道要自己点地图）
    appendSys('🗺 新的去处：' + esc(name) + '（Lv' + reg.level + '）——打开 🗺 地图可前往', 'item');
    logEvent('region', id, s.regionId || '', id, { targetName: name, region: id, cause: lastCause || 'DM 展开了新的地点' });
    renderSide();
    return reg;
  }

  /* ---------------- 2026-09-15 后续阶段：任务 / 任务物品 / 有名 NPC ----------------
     `OD.NW_KIND` 表里这三行本就预留了前缀与每场配额（data.js，唯一真相表），本轮补实现。
     三条硬约束都来自本项目已踩过的**静默**坑，写在各自函数头。 */

  /** 任务物品引用解析（nwCreateQuestItem 专用）：把 DM 给的名字/id 落到"真物品"上。
      解析顺序：① itemId 命中预设任务物品 → ② itemId 命中物品库 → ③ name 精确命中（预设优先）
      → ④ name 双向包含（取名字最短者，最贴近）。全落空返回 null（调用方丢弃 + 写 ~ 控制台）。 */
  function resolveQuestItemRef(s, itemId, name) {
    const presets = OD.allQuestItems(s, OD.store.findCampaign(s.campaignId)).filter(q => q && q.id);
    const lib = OD.ITEMS || [];
    const norm = p => ({ id: p.id, name: p.name || p.id, desc: p.desc || '',
      itemId: p.itemId || p.id, questId: p.questId || '' });
    const wantId = String(itemId || '').trim();
    if (wantId) {
      const p = presets.find(q => q.id === wantId);
      if (p) return norm(p);
      const it = lib.find(x => x && x.id === wantId);
      if (it) return norm(it);
    }
    const nm = String(name || '').replace(/\s+/g, ' ').trim();
    if (!nm) return null;
    const pEx = presets.find(q => (q.name || '') === nm);
    if (pEx) return norm(pEx);
    const iEx = lib.find(x => x && x.name === nm);
    if (iEx) return norm(iEx);
    const loose = arr => arr.filter(x => x && x.name &&
      (x.name.indexOf(nm) !== -1 || nm.indexOf(x.name) !== -1))
      .sort((a, b) => a.name.length - b.name.length)[0];
    const hit = loose(presets) || loose(lib);
    return hit ? norm(hit) : null;
  }

  /** 任务物品（Quest Item）：**必须绑真物品**——id 一律取"预设任务物品 id"或"OD.ITEMS 真实条目 id"，
      **绝不自己造 `qi-new-N`**。为什么（本项目踩过两次的静默坑）：
        · 背包格子渲染第一步是 `const it = OD.findItem(id); if (!it) return;` → 查不到的 id **静默跳过**，
          症状 = 任务物品"建了却永远看不见"，全程无报错；
        · 营地补给 `supplyTotal` 同样靠 findItem（2026-08-31 曾因 LLM grants 的 questItems 不在 ITEMS 表
          而整块营地面板空白）。
      绑真物品后整条链自洽：grants 白名单按 id 放行（game.js 的 qiIds）→ 入背包 → 背包找得到它并打 📜。
      落空则**丢弃 + 写 ~ 控制台**（DM 下一轮照提示改成真实物品名，比静默消失可诊断）。 */
  function nwCreateQuestItem(s, req) {
    const name = String(req.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!name && !req.itemId) return null;
    const ref = resolveQuestItemRef(s, req.itemId, name);
    if (!ref) {
      if (OD.panelGame && OD.panelGame.consoleLog) {
        OD.panelGame.consoleLog('⚠ 未落地 newWorld（questItem）："' + name + '" 在预设任务物品与物品库里都找不到' +
          ' —— 任务物品必须绑真实物品（可写物品库里的名字，如 羊皮纸 / 地图 / 书籍 / 玺戒 / 钥匙卡）', true);
      }
      return null;
    }
    const desc = String(req.desc || '').replace(/\s+/g, ' ').trim().slice(0, 120) || ref.desc;
    const q = { id: ref.id, name: ref.name, desc,
      itemId: ref.itemId || ref.id, questId: String(req.questId || ref.questId || '').trim().slice(0, 30) };
    if (!nwCommit(s, 'questItem', q)) return null;   // 幂等：同 kind+名字 重复 → 静默
    appendSys('📜 新的任务物品：' + esc(q.name), 'item');
    logEvent('quest', q.id, null, 'item', { targetName: q.name, region: s.regionId || '',
      cause: lastCause || 'DM 展开了新的任务物品' });
    renderSide();
    return q;
  }

  /** **散落物**（野生/无人认领的地面物品，2026-09-30 `gr188` 用户 H1）：
      DM 写"地上有什么"，系统按名字把每一件绑到**真实物品库** → 落到**当前区域**的 `newWorld.ground`，
      玩家在右侧【地面】导航栏薅走（无主 ⇒ 随便拿、不掉态度）。
      ⚠ 与**尸体容器**的区别就在这里：尸体是 `status==='dead'` 的 NPC（有主、落地变红，见 `groundHtml`）。
      绑不到真物品的条目丢弃（同 questItem——静默消失比报错更难查，写 ~ 控制台）。 */
  function nwCreateLoot(s, req) {
    const name = String(req.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!name) return null;
    const items = [];
    (Array.isArray(req.items) ? req.items : []).slice(0, 6).forEach(raw => {
      const ref = (raw && typeof raw === 'object') ? (raw.id || raw.itemId || raw.name) : raw;
      const it = OD.findItemByName(ref);
      if (!it) return;
      const cnt = Math.max(1, Math.min(9, parseInt((raw && raw.count) || 1, 10) || 1));
      for (let i = 0; i < cnt; i++) items.push(it.id);
    });
    const gold = Math.max(0, Math.min(9999, parseInt(req.gold, 10) || 0));
    if (!items.length && !gold) {
      if (OD.panelGame && OD.panelGame.consoleLog) {
        OD.panelGame.consoleLog('⚠ 未落地 newWorld（loot）："' + name + '" 里一件物品都绑不上物品库' +
          ' —— items 要写**真实存在的物品名或 id**（如 治疗药水 / amber / 绳索）', true);
      }
      return null;
    }
    const g = {
      id: OD.nwNextId('loot', s), name, regionId: s.regionId || '',
      inventory: items, gold,
      note: String(req.note || '').replace(/\s+/g, ' ').trim().slice(0, 100),
      _nwKey: ''
    };
    if (!nwCommit(s, 'loot', g)) return null;   // 幂等：同 kind+名字 重复 → 静默
    appendSys('📦 地上有东西：' + esc(name) + '（' +
      (items.length ? items.length + ' 件' : '') + (gold ? (items.length ? ' + ' : '') + gold + ' gp' : '') +
      '）——打开右侧【地面】可收取', 'item');
    renderSide();
    return g;
  }

  /** 支线 / 主线任务：DM 写标题 + 步骤叙事，系统分配 id。
      步骤里的 encounterId 必须**在合并遭遇表里**（档案 ∪ 运行时）——悬空引用会让任务面板的 ⚔ 标签
      指向不存在的遭遇（点了没反应）。不合法的只丢 encounterId、**保留叙事文字**（步骤本身仍是有效信息，
      整条丢弃反而浪费 DM 的创作）。 */
  function nwCreateQuest(s, req) {
    const title = String(req.title || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!title) return null;
    const encIds = new Set(OD.allEncounters(s, OD.store.findCampaign(s.campaignId))
      .map(e => e && e.id).filter(Boolean));
    const steps = (Array.isArray(req.steps) ? req.steps : []).slice(0, 5).map(st => {
      const src = (st && typeof st === 'object') ? st : { desc: st };
      const desc = String(src.desc || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!desc) return null;
      return { desc, encounterId: (src.encounterId && encIds.has(src.encounterId)) ? src.encounterId : '' };
    }).filter(Boolean);
    const id = OD.nwNextId('quest', s);
    const q = { id, title, main: !!req.main, steps };
    if (!nwCommit(s, 'quest', q)) return null;
    appendSys('📜 新的任务：' + esc(title) + (q.main ? '（主线）' : '') + '——点顶部 📜 查看', 'item');
    logEvent('quest', id, null, 'active', { targetName: title, region: s.regionId || '',
      cause: lastCause || 'DM 展开了新的任务' });
    renderSide();
    return q;
  }

  /** 有名 NPC（运行时新建）：DM 只给 role（+hint），**名字由生成器产出、id 系统分配**——与按需龙套同一纪律
      （"LLM 不产数据，只引用"）。登场走已验证的**三件套**（s.npcs / s.spawned[区域] / s.spawnedNpcs），
      再把本体记进 newWorld.npcs（= 运行时有名 NPC 两处都有，OD.allNpcs 按 id 去重）。
      ⚠ 两条纪律（都来自本项目的静默坑）：
        ① **不要照抄 `js/llm.js` 里那段 NPC 归一**——它用闭包 `entryIds`（只装世界书词条 id）过滤
           `links`/`region`，运行时的区域/词条 id 不在里面 → 会被**静默清空**。
        ② `OD.genBitpart` 是**异步**的，而 newWorld 分发端把返回值当同步对象用（`made.id` / `nw.now`）——
           所以本函数 fire-and-forget、**恒返回 null**（写法对齐下方 spawn 的按需生成那一段）。
      配额判据在 nwAllow（按数组长度）；因为落实在异步回调里，同一轮连发两条可能都过闸——实际被源头
      的"每响应 ≤1"挡住，无需额外计数器。 */
  function nwCreateNpc(s, req) {
    const role = String(req.role || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!role) return null;
    if (mpIsGuest()) return null;   // 生成只在房主（客机靠快照收结果）
    const region = s.regionId || '';
    if (((s.spawned || {})[region] || []).length >= 6) return null;   // 与龙套同口径的区域上限
    const camp = OD.store.findCampaign(s.campaignId) || {};
    try {
      OD.genBitpart({
        role, hint: String(req.hint || '').trim(), worldSummary: camp.worldSummary,
        existingNames: (s.npcs || []).map(n => n.name),
        nextId: () => {   // 'npc-new-N'：与龙套 bp-N / bp-new-N / 居民 bp-r-N 同族不同段，便于排查
          const cur = OD.session.get() || s;
          const taken = OD.nwTakenIds(cur, camp);
          let n = 1;
          while (taken.has('npc-new-' + n)) n++;
          return 'npc-new-' + n;
        }
      }).then(bp0 => {
        const cur = OD.session.get();
        if (!bp0 || !cur) return;
        /* 2026-10-13 用户第 21 条：DM 给的 `hint`（"那个**半兽人**女人……"）原来**只进提示词、不进数据**——
           人物卡于是只能靠角色词表兜底（屠夫 ⇒ 人类），和叙事里明写的种族打架。
           ⇒ 在这里把 hint 挂进 bitpart（**放在调用方**而不是生成器里：生成器会被测试桩替换，
             挂在生成器内部的话"谁负责保留 hint"就取决于桩，等于没保证）。
           `OD.npcRoleIdentity` 的 `OD.npcRaceFromText` 会读它 ⇒ 种族以人设为准。 */
        const bp = (req.hint ? Object.assign({}, bp0, { hint: String(req.hint).slice(0, 60) }) : bp0);
        // 幂等（**必须拦在登场之前**）：DM 重放同一请求（合并竞态 abort 后重发）会再走一遍生成器，
        // 而生成器每次**现产不同名字** → 按名字去重拦不住；一旦 spawnBitpart 跑过，人就已进三件套，再拦就晚了。
        // 所以以 role 为幂等键（DM 唯一稳定的输入；同 role 视为同一个人，与龙套按池 id 去重同口径）。
        if (OD.nw(cur).npcs.some(x => x && x._nwKey === 'npc|' + role)) return;
        if (((cur.spawned || {})[region] || []).length >= 6) return;   // 生成后再查一次（异步期间状态会变）
        if (!spawnBitpart(bp, region)) return;                         // 三件套 + 「👤 出现」系统消息
        const npc = (cur.spawnedNpcs || {})[bp.id];
        if (npc) nwCommit(cur, 'npc', npc, 'npc|' + role);             // 同时进 newWorld.npcs（两处都有）
        renderSide();   // renderSide 内部会全量广播快照 → 客机也能看到（异步路径必须自己再调一次）
      }).catch(() => {});   // 生成失败静默：叙事已经发生了，只是那个角色不再被引用
    } catch (e) { /* 同步抛同样静默（不能连累整条 DM 响应） */ }
    return null;   // 异步：无同步返回值，分发端不会误判"已创建"
  }

  /** 响应分发：narrative 广播 / grants 入背包（档案预设任务物品）/ triggers 战斗 / worldDelta 应用 */
  function applyDmResponse(resp, events) {
    if (!resp) return;
    sanitizeRollRequests(resp);   // 2026-09-01 入口防御（任何来源的响应都过滤）
    const s = OD.session.get();   // 2026-08-28 修：原代码底部引用 s 但函数内无顶层定义——ReferenceError 被 resolveStage catch 吞掉，renderSide 从未执行（潜伏 bug，测试未断言到）
    // 2026-09-11 修（Bug1：DM 触发的 NPC 战斗 NPC 命运永远不结算）：
    // 本函数末尾原有一句"fighting → active"复位，但它跑在 triggers 之后——triggerNpcCombat 刚把 NPC 设成
    // fighting（战斗真的开打了），立刻被复位 → battleEnded 里 settleNpcBattle 的 `if (status !== 'fighting') return`
    // 全部跳过 → 不结算死亡/态度，npcFate 恒为"（无 NPC 参战）"。
    // 修法：入口先快照"本轮之前就在打"的，复位只针对它们（那才是真正需要清理的陈旧 fighting），
    // 且提前到 triggers/worldDelta 之前——顺带让日志记到的 from 是战后真实状态（active→dead）而非 fighting→dead。
    const wasFighting = new Set((s.npcs || []).filter(x => x.status === 'fighting').map(x => x.id));
    (s.npcs || []).forEach(x => { if (x.status === 'fighting' && wasFighting.has(x.id)) x.status = 'active'; });
    /* 2026-09-30 `gr186`：战斗节奏闸门（标志由 `battleEnded` 立，见那段注释）——这里**消费**它：
       不管本轮 DM 有没有想开战，这一轮过去就放行下一轮（= 打完 → 过一会和 → 再触发战斗）。 */
    const battleBlocked = !!s.dmBattleBlock;
    s.dmBattleBlock = false;
    if (resp.narrative) {
      lastCause = clipCause(resp.narrative);   // 世界日志 cause：DM 叙事 = 本轮变更的原因
      pushMsg('dm', resp.narrative, null, null, resp.options);   // 2026-09-12：建议选项随 DM 消息一起渲染
      if (mpIsHost()) OD.net.broadcastToRoom('msg.dm', { text: resp.narrative, options: resp.options });   // 客机消息流同步（选项一并）
      // 2026-09-11 阶段五：DM 显式揭示 → 只按 reveals 解锁（跳过散文扫描，消除"用词碰巧命中关键词"的随机解锁）；
      // 没给 reveals（旧行为 / 模型偶尔忘了）→ 退回散文扫描，行为不退化（自失效设计，无需 flag day）
      if (Array.isArray(resp.reveals) && resp.reveals.length) unlockByIds(resp.reveals);
      else unlockFrom(resp.narrative);
      /* 2026-10-02 用户第 25 项（用户：「以及 dm 冒险中口头判定可以解锁的区域也加上」）：
         DM 在叙事里明确写了"路通了/门开了"时用 `unlockRegions` 说出来——只认**真实存在**的区域 id
         （悬空 id 直接丢弃，与 grants 同一套防幻觉口径）。 */
      (resp.unlockRegions || []).slice(0, 3).forEach(id => {
        const s3 = OD.session.get();
        const camp3 = OD.store.findCampaign(s3 && s3.campaignId);
        const reg3 = OD.allRegions(s3, camp3).find(r => r && String(r.id) === String(id));
        if (!reg3) return;
        s3.unlockedRegions = s3.unlockedRegions || [];
        if (s3.unlockedRegions.indexOf(reg3.id) !== -1) return;
        s3.unlockedRegions.push(reg3.id);
        logEvent('unlock', reg3.id, null, null, { targetName: reg3.name || reg3.id, cause: 'DM 判定解锁' });
        appendSys('🔓 DM 判定：通往 ' + esc(reg3.name || reg3.id) + ' 的路打开了', 'ok');
      });
    }
    /* 2026-09-24 用户第 6 项：**DM 侧发放长期祝福**（此前 DM 根本给不出来）。
       形状：`bless: [{ player: '塔克'（空/缺省 = 全队）, name: '塞伦涅的祝福', note: '…', effects: [{id,name,tags}] }]`
       纪律：`player` 必须在队伍里（防幻觉）；`name` 必填；同名**覆盖**（重复发放不堆叠）；
       祝福**不进 effects**（回合不递减、短休/长休都不清）——只有显式移除（DM 后续可给 `removeBless: ['名字']`）才没。 */
    (resp.bless || []).forEach(b => {
      if (!b || !b.name) return;
      const targets = b.player ? s.party.filter(p => p.name === b.player) : s.party.filter(p => !p.summoned);
      if (!targets.length) return;   // 悬空 player → 丢弃（与 grants 的防幻觉同口径）
      targets.forEach(p => {
        OD.applyBlessing(p, { name: b.name, note: b.note, effects: b.effects, source: 'DM' });
        logEvent('bless', p.id, null, b.name, { targetName: p.name, cause: b.note || 'DM 赐福' });
      });
      appendSys('✨ ' + targets.map(p => p.name).join('、') + ' 获得长期祝福：' + esc(b.name) +
        (b.note ? '（' + esc(b.note) + '）' : '') + '——整场冒险有效，休息也不会消', 'item');
    });
    (resp.removeBless || []).forEach(nm => {
      if (!nm) return;
      s.party.forEach(p => { if (OD.removeBlessing(p, nm)) appendSys('✨ ' + p.name + ' 的祝福「' + esc(nm) + '」已消散', 'warn'); });
    });
    /* 2026-09-26 用户第 11 项：**章节推进 = DM 同意 + 本章事务全清**（两半都满足才推进）。
       DM 只在本章目标都达成的叙事里才该置 `chapterAdvance: true`；系统再核对本章遭遇是否清空。
       推进后 → 后续章节的线索/遭遇才开始存在（`OD.entryGate`）。玩家面板已不提供手动上下章。 */
    if (resp.chapterAdvance) {
      const book = (OD.store.findBook) ? OD.store.findBook(s.worldbook || s.script) : null;
      const chs = OD.chaptersOf(book);
      const max = chs.length ? (Math.max.apply(null, chs.map(c => (c && c.index) || 0)) || chs.length) : 0;
      const cur = OD.sessionChapter(s);
      const gate = OD.chapterAdvanceReady ? OD.chapterAdvanceReady(s, OD.store.findCampaign(s.campaignId)) : { ready: false, reason: '无法判定' };
      if (!max || cur >= max) {
        appendSys('📖 DM 想推进章节，但已经到最后一章（第 ' + cur + ' 章）', 'warn');
      } else if (!gate.ready) {
        appendSys('📖 DM 想推进到第 ' + (cur + 1) + ' 章，但本章事务未清：' + gate.reason + '——暂不推进', 'warn');
      } else {
        OD.session.setChapter(cur + 1);
        if (OD.session.loadChapterText) OD.session.loadChapterText(s);   // 换章即换源文本（第 11 项）
        appendSys('📖 章节推进：第 ' + cur + ' → ' + (cur + 1) + ' 章（' + gate.reason + '）——后续章节的线索与遭遇从现在起才存在', 'item');
        stageAdd({ type: 'chapter', summary: '章节 → 第 ' + (cur + 1) + ' 章' });
        autoSummarizeAtChapter();
      }
    }
    (resp.grants || []).forEach(g => {
      if (!g.itemId) return;
      /* 2026-09-24（用户第 3 项 物品池）：任务物品可以**绑真物品**（`questItems[].itemId`）——
         发到背包时用真物品 id，背包/营地面板才认得它（原来只推 LLM 现造的 id ⇒ findItem 落空、
         格子静默跳过、营地面板空白）。白名单（qiIds）仍按任务物品自己的 id 放行。 */
      const qi = OD.allQuestItems(s, OD.store.findCampaign(s.campaignId)).find(x => x && x.id === g.itemId);
      const realId = (qi && qi.itemId && OD.findItem(qi.itemId)) ? qi.itemId : g.itemId;
      if (s.inventory.indexOf(realId) === -1) {
        s.inventory.push(realId);
        const it = OD.findItem(realId) || { name: (qi && qi.name) || g.itemId };
        appendSys('🎁 获得任务物品：' + it.name + (g.note ? '（' + g.note + '）' : ''), 'item');
        logEvent('grant', realId, null, realId, { targetName: it.name });
      }
    });
    // 2026-09-12 用户改定：**索取必须挂在选项上**（玩家选了才扣）——顶层 `take` 已废弃，只记录不执行。
    // 起因（真机）：DM 把"留 100 金币"放顶层 → **玩家还没选就先扣了钱**。
    // 现在只有 `options[].take` 会真正扣（见选项 onclick → applyTake）。
    if (resp.take && resp.take.length) {
      if (OD.panelGame && OD.panelGame.consoleLog) {
        OD.panelGame.consoleLog('⚠ DM 用了已废弃的顶层 take（玩家未选就扣钱）——本次忽略；索取应挂在 options[].take 上', true);
      }
    }
    // 2026-09-12：把 DM 本轮叙事作为"开战缘由"传下去——战斗面板会盖住聊天区，
    // 原来玩家必须打完整场才看得到"为什么打起来"（玩家发起的战斗无叙事，自然没有缘由）
    (resp.triggers || []).forEach(tr => {
      const isBattle = (tr.type === 'combat' && tr.encounterId) || (tr.type === 'npc-combat' && tr.npcIds && tr.npcIds.length);
      /* `gr186`：战斗节奏闸门——挡 DM 的**连续开战**（玩家自己点 ⚔ / 区域图 / 任务面板不走这里，不受影响）。
         必须**说出来**（项目一贯口径：不静默改 DM 的意图），所以系统消息 + ~ 控制台各留一条。 */
      if (isBattle && battleBlocked) {
        appendSys('⏸ 上一场战斗刚结束——DM 本轮想再开战的意图被系统拦下（下一轮才允许）', 'warn');
        /* 2026-10-02 用户第 18 项：**回告 DM**（下一轮合并请求会带上这条，说完即清）。 */
        noteSkippedBattle(
          tr.type === 'combat' ? ('预设遭遇「' + encounterLabelOf(tr.encounterId) + '」') : ('对 ' + ((tr.npcIds || []).length) + ' 名 NPC 的袭击'),
          '上一场战斗刚刚结束（战斗节奏闸门：打完一场要过一轮才允许再开战，避免连续对话就进战斗）');
        if (OD.panelGame && OD.panelGame.consoleLog) {
          OD.panelGame.consoleLog('⛔ 战斗节奏：DM 本轮想开战（' + JSON.stringify(tr).slice(0, 80) + '）——已忽略（上一场刚结束）', true);
        }
        return;
      }
      /* 2026-10-21 用户第 E1 条（真机）：「DM 要试图开战时，先预检测一下，当前 LLM 想开战的 NPC、
         遭遇、怪物到底是不是这个区域能触发的」——移动现在随合并消息一起交给 DM，理论上它手里
         的区域永远最新；这道预检是**最后护栏**（防它引用上一个区域的遭遇 / 已经被甩在身后的人）。
         规则在 data.js 的纯函数 OD.dmBattlePrecheck；这里只负责**说出来**（项目一贯口径：不静默）。 */
      {
        /* 2026-10-21 gr341（全量回归抓到，真 bug）：这块原来直接引用 `campaign`——**applyDmResponse 里
           根本没有这个变量**（函数内只有 `s`；campaign 在 simulateDmResponse 那一层）⇒ 任何带 triggers 的
           DM 响应都在"开战预检"这一步抛 ReferenceError：DM 说开战却一场都没打起来（4 条用例当场红）。
           修法：走本项目既有兜底 `campaignOrFallback(s)`（2026-10-20 P0 那条：档案缺失也不崩）。 */
        const preCamp = campaignOrFallback(s);
        const pre = OD.dmBattlePrecheck ? OD.dmBattlePrecheck(tr, {
          enc: (tr.type === 'combat')
            ? (OD.allEncounters(s, preCamp).find(e => e && e.id === tr.encounterId) ||
               (OD.ambientEncounters ? OD.ambientEncounters(s, preCamp).find(e => e && e.id === tr.encounterId) : null))
            : null,
          regionId: s.regionId,
          regionName: id => ((OD.allRegions(s, preCamp).find(r => r && r.id === id) || {}).name || id),
          regionExists: id => !!(OD.allRegions(s, preCamp) || []).find(r => r && r.id === id),
          rootOf: id => { try { return OD.regionRootOf(s, preCamp, id) || id; } catch (e) { return id; } },
          present: (OD.npcsInRegion(s, preCamp, s.regionId, { strict: true }) || []).map(n => n && n.id).filter(Boolean)
        }) : { ok: true, ids: [] };
        if (!pre.ok) {
          appendSys('⛔ DM 想开战，但**预检不通过**：' + pre.reason + '——本次不进入战斗', 'warn');
          noteSkippedBattle(
            tr.type === 'combat' ? ('预设遭遇「' + encounterLabelOf(tr.encounterId) + '」')
              : ((tr.npcIds || []).length + ' 名 NPC'),
            '开战预检不通过：' + pre.reason);
          if (OD.panelGame && OD.panelGame.consoleLog) {
            OD.panelGame.consoleLog('⛔ 开战预检不通过：' + pre.reason + '（trigger ' + JSON.stringify(tr).slice(0, 90) + '）', true);
          }
          return;
        }
        if (pre.dropped && pre.dropped.length) {
          tr.npcIds = pre.ids;   // 只打真的在场的那几个
          appendSys('⚠ 开战预检：有 ' + pre.dropped.length + ' 名目标不在当前区域，已经移出这场战斗', 'warn');
          if (OD.panelGame && OD.panelGame.consoleLog) {
            OD.panelGame.consoleLog('⚠ 开战预检裁掉不在场的目标：' + pre.dropped.join(',') + '（保留 ' + pre.ids.join(',') + '）', true);
          }
        }
      }
      if (tr.type === 'combat' && tr.encounterId) triggerEncounter(tr.encounterId, null, resp.narrative, { ambush: !!tr.ambush });
      else if (tr.type === 'npc-combat' && tr.npcIds && tr.npcIds.length) triggerNpcCombat(tr.npcIds, resp.narrative, !!tr.ambush);
    });
    /* 2026-10-02 用户第 16 条④（用户答"同意"）：**DM 也能主动引发骚动**——
       形状：`alarm: [{ kind: "combat"|"kill"|"execute"|"down"|"theft"|"dm", note: "为什么" }]`（最多 2 条）。
       仍然走同一条规则（同区域在场 · 上限 6 人 · 私有骰），DM 只是"扣扳机"的人。 */
    (resp.alarm || []).slice(0, 2).forEach(a => {
      if (!a) return;
      raiseAlarm(a.kind || 'dm', { note: String(a.note || a.cause || 'DM 描述的一场骚动').slice(0, 60) });
    });
    (resp.worldDelta || []).forEach(d => {
      const npc = s.npcs.find(n => n.id === d.id);
      if (!npc) return;   // 2026-09-11 注：DM 无法创建实体（id 闭包）——世界"不能生长"由此而来，见阶段四 spawn
      if (d.attitude != null && d.attitude !== npc.attitude) {
        const prev = npc.attitude != null ? npc.attitude : 50;
        /* gr190：**DM 写进来的态度也必须钳制**——原来这里是裸赋值，是全库唯一一个没护栏的写点。 */
        const next = OD.attitudeClamp(d.attitude, prev);
        if (next !== prev) {
          npc.attitude = next;
          logEvent('attitude', npc.id, prev, next, { targetName: npc.name });
          npcDossierRecord(npc, next > prev ? 'helped' : 'harmed', '态度 ' + prev + '→' + next);
        }
      }
      if (d.status && d.status !== npc.status) {
        /* gr177 真机：非致命打晕的 NPC 在合并时被 DM 一条 status:'active' 唤醒 ⇒【处决】/尸体入口全不见。
           **死亡与濒死由规则层说了算**（LLM 不产数据，也不知道非致命开关）⇒ 一律忽略并写控制台。 */
        if (npc.status === 'dead' || npc.status === 'down') {
          if (OD.panelGame && OD.panelGame.consoleLog) {
            OD.panelGame.consoleLog('⛔ DM 想把 ' + npc.name + ' 的 status 从 ' + npc.status + ' 改成 ' + d.status +
              ' —— 已忽略（死亡/濒死由规则层决定）', true);
          }
        } else {
          const prev = npc.status;
          npc.status = d.status;
          logEvent(d.status === 'dead' ? 'death' : 'status', npc.id, prev, d.status, { targetName: npc.name });
        }
      }
      /* W11-07：DM 注记（worldDelta.note，≤200 字）只写进该 NPC 的 dossier.notes，不改态度/规则。 */
      if (d.note && OD.dossier && OD.dossier.note) {
        npc.dossier = OD.dossier.note(npc.dossier, String(d.note).slice(0, 200));
        persistNpcDossier(npc);
      }
      // 2026-09-11 知识边界：DM 声明"这个 NPC 得知了某件事"（learned 已在 llmDmResponse 过闭包）
      if (Array.isArray(d.learned) && d.learned.length) {
        const wl = logStore(s);
        const valid = new Set(wl.hot.map(x => x.id).concat((wl.warm || []).map(c => c.id)));
        if (!Array.isArray(npc.told)) npc.told = [];
        d.learned.forEach(id => { if (valid.has(id) && npc.told.indexOf(id) === -1) npc.told.push(id); });
      }
    });
    // 2026-09-11 阶段四：龙套登场（spawn）——DM 在叙事里引入无名配角（"街角的乞丐"）。
    // 注意这不是"自由写入口"：仍是**从档案龙套池引用 id**，幻觉实体照样进不来。
    let _spawned = 0, _newGen = 0;
    (resp.spawn || []).forEach(sp => {
      if (!sp || sp.pool !== 'bitpart') return;   // pool 白名单（不开自由写入口）
      const region = sp.region || s.regionId || '';
      if (sp.id) {
        // 形态一：从档案龙套池引用 id（每响应 ≤2；llmDmResponse 已过滤，此处二道保险）
        if (_spawned >= 2) return;
        const camp = OD.store.findCampaign(s.campaignId);
        const bp = camp && (camp.bitparts || []).find(b => b.id === sp.id);
        if (!bp) return;   // 闭包：只能引用档案龙套池
        if (spawnBitpart(bp, region)) _spawned++;
        return;
      }
      // 形态二（2026-09-12 按需生成）：DM 只给 role（+hint）——每响应 ≤1（比池内更严，
      // 防一轮冒出两个凭空生成的角色）。id 系统分配、名字生成器产出 ⇒「LLM 不产数据只引用」不破。
      if (!sp.role) return;
      if (_newGen >= 1) return;
      if (mpIsGuest()) return;   // 生成只在房主执行（客机靠快照收结果）
      if (((s.spawned || {})[region] || []).length >= 6) return;   // C3 生成**前**先查区域上限
      _newGen++;
      const camp2 = OD.store.findCampaign(s.campaignId) || {};
      try {
      OD.genBitpart({
        role: sp.role, hint: sp.hint, worldSummary: camp2.worldSummary,
        existingNames: (s.npcs || []).map(n => n.name),
        // id 由系统分配；页面重载后内部计数器归零，这里再兜一道"不与现存冲突"
        nextId: () => {
          const cur = OD.session.get() || s;
          let n = (camp2.bitparts || []).length + Object.keys(cur.spawnedNpcs || {}).length + 1;
          while ((cur.npcs || []).some(x => x.id === 'bp-new-' + n) || (cur.spawnedNpcs || {})['bp-new-' + n]) n++;
          return 'bp-new-' + n;
        }
      }).then(bp2 => {
        const s2 = OD.session.get();
        // E2：无 Key 时按需生成走"池兜底"，池用完就再没有新龙套了——提示一次，别让玩家以为功能坏了
        if (!bp2) {
          if (s2 && !OD.llm.enabled() && !s2._bitpartDryHint) {
            s2._bitpartDryHint = true;
            appendSys('⚠ 龙套池已用尽（未配置 LLM，无法按需生成新的无名配角）', 'warn');
          }
          return;
        }
        if (!s2) return;
        if (((s2.spawned || {})[region] || []).length >= 6) return;   // C3 生成**后**再查一次（异步期间状态会变）
        spawnBitpart(bp2, region);
      }).catch(() => {});   // ③ 失败静默：叙事已经发生了，只是那个配角不再被引用
      } catch (e) { /* ③ 同步抛同样静默（G1：生成器炸了不能连累整条 DM 响应） */ }
    });
    // 2026-09-14 运行时创作（newWorld）分发：源头已切到每响应 ≤1，这里再查配额（nwAllow）+ 幂等（nwCommit）。
    // 未实现的 kind 静默丢弃（提示词里也不会列它）——同 spawn 的"源头 + 分发端双保险"。
    let _nwNew = 0, _nwNewRegionId = '';
    (resp.newWorld || []).forEach(nw => {
      const k = nw && OD.NW_KIND[nw.kind];
      if (!k || !NW_CREATE[nw.kind]) return;
      if (_nwNew >= 1) return;   // 每响应总数 ≤1（llmDmResponse 源头已切——这里是二道保险，同 spawn 惯例）
      if (!nwAllow(s, nw.kind)) {
        if (OD.panelGame && OD.panelGame.consoleLog) {
          OD.panelGame.consoleLog('⚠ 未落地 newWorld（' + nw.kind + '）：' + (NW_CREATE[nw.kind] ? '已达每场配额' : '该类型尚未实现'), true);
        }
        return;
      }
      try {
        const made = NW_CREATE[nw.kind](s, nw);
        // 记下本轮新建的区域 id：下面 progress 允许只写 scene-change 不写 regionId（DM 拿不到刚分配的 id）
        if (made) { _nwNew++; if (nw.kind === 'region') _nwNewRegionId = made.id; }
        // 「就地开打」（nw.now）：DM 叙事里敌人已经扑上来了——**同一轮**直接排进开战队列。
        // 注意：这里必须直接调 triggerEncounter，**不能** push 进 resp.triggers——trigger 段在本段**之前**
        // 已经跑过了（game.js 顺序：triggers → newWorld → progress）。走的是同一条开战链（横幅/缘由/防顶战）。
        if (made && nw.kind === 'encounter' && nw.now) {
          /* `gr186`：`newWorld(now:true)` 也是 DM 开的战 ⇒ 同样受战斗节奏闸门管。 */
          if (battleBlocked) {
            if (OD.panelGame && OD.panelGame.consoleLog) {
              OD.panelGame.consoleLog('⛔ 战斗节奏：DM 想用 newWorld(now:true) 立刻开战——已忽略（上一场刚结束）', true);
            }
            noteSkippedBattle('即兴遭遇「' + ((made && made.label) || (nw && nw.label) || made.id) + '」（newWorld now:true）',
              '上一场战斗刚刚结束（战斗节奏闸门）');   // 2026-10-02 用户第 18 项
          } else triggerEncounter(made.id, null, resp.narrative);
        }
      } catch (e) { /* 同龙套：同步抛不能连累整条 DM 响应 */ }
    });
    // progress 推进（2026-08-27 玩法层）：advance 叙事提示 / scene-change 区域切换（多区域档案）
    // 2026-08-27 用户：progress.desc 不再单独提示（信息已由 LLM 写进 narrative——微信式消息流不刷系统消息）
    if (resp.progress) {
      const s = OD.session.get();
      if (resp.progress.next === 'scene-change') {
        /* ⚠ 2026-09-30 `gr186` **用户拍板：撤掉 DM 的"带队伍走"权限** ——
           原话：「不要直接让队伍转移区域，有时候太突然了，区域变化 NPC 也变化，很突兀……
           要询问队伍内玩家的意见，或者直接就是冒险消息附带：DM 建议前往区域：XXX，但不要直接修改当前所在区域」。
           ⇒ 这里**只发建议**；真正移动只有玩家自己在区域图上点【前往】（`travelTo` → `changeRegion`）。
           代价（有意接受）：DM 不能再"叙事过去了，系统也过去"；与此对应，提示词里也改成"只能建议/只能给选项"。 */
        const campaign = OD.store.findCampaign(s.campaignId);
        // 2026-09-14：① 合并读取器——DM 刚新建的区域（rg-new-N）也能被 scene-change 指到
        // ② 不带 regionId 时认"本轮刚建的那个地点"（DM 拿不到系统刚分配的 id，叙事里却已经带队过去了）
        const rid = resp.progress.regionId || _nwNewRegionId;
        const reg = OD.allRegions(s, campaign).find(r => r.id === rid);
        if (reg && reg.id !== s.regionId) {
          const why = resp.progress.desc ? '（' + esc(String(resp.progress.desc).slice(0, 60)) + '）' : '';
          appendSys('🧭 DM 建议前往：<b class="dm-goto" data-goto-region="' + esc(reg.id) + '">' + esc(reg.name) + '</b>' +
            why + '——**点地名**直接打开区域图并锁到它 →【前往】（走不走你决定）', 'item');
          if (OD.panelGame && OD.panelGame.consoleLog) {
            OD.panelGame.consoleLog('🧭 DM 建议前往 ' + reg.id + '（' + reg.name + '）——已降级为**建议**，队伍没动', true);
          }
        } else if (rid && OD.panelGame && OD.panelGame.consoleLog) {
          OD.panelGame.consoleLog('⚠ DM 的 scene-change 没落地：目标区域不存在，或就是当前区域（' + rid + '）', true);
        }
      }
    }
    // 2026-09-01 DM 检定请求：玩家属性/熟练项 DC 鉴定（骰子面板）
    // 2026-09-02 定向化（用户实测）：面板只弹给该角色归属玩家（AI/房主代掷角色 → 房主本地弹；客机角色 → 定向广播）
    // 修复：原双段代码重复广播+房主双弹（旧块残留）；任意玩家可替他人掷
    // src:'dm' → 面板**不可关闭 + 30 秒超时自动掷**（与"选项触发可关"区分开，见 openRollPanel 顶部说明）
    (resp.rollRequest || []).forEach(req => requestRollToOwner({ ...req, src: 'dm' }));
    // 2026-08-27 的"fighting → active 复位"已上移到函数入口（2026-09-11 修 Bug1）——原位置在 triggers 之后，
    // 会把本轮刚触发的 NPC 战斗状态抹掉，导致 settleNpcBattle 全跳过、NPC 命运永不结算
    renderSide();
    broadcastSnapshot();   // 多人：分发后世界快照广播（客机只读视图刷新）
  }
  /** 2026-09-01 DM 检定请求面板：属性/熟练项 DC 鉴定——d20 + 属性修正 + (技能熟练 ? 熟练加值) vs DC；
      掷骰结果作为 roll 事件进合并请求（自动收敛）告知 DM；客机掷骰回传房主统一登记 */
  /* ⚠ 检定面板规则（2026-09-12 用户定稿，**推翻了当天早些时候的"按来源分两种"**）：
     **面板一律不可关闭 + 30 秒超时自动掷骰**。

     为什么推翻：原来选项触发的检定面板可以 ✕ 掉（"反悔、不想做这个检定"）。但玩家点带 checks 的选项时
     **已经先弹过确认面板**（那里就有 ✕，真正的反悔机会），进了检定界面再给一次 ✕ 就留下一个半状态：
     **消息已进合并列表、检定却没掷**——真机踩到：此时撤回那条消息，骰子状态不明，选项也回不来。
     现在确认即承诺：进了检定界面就只能掷、或等超时自动掷。

     `src` 只影响**文案**（标题/提示语：选项触发说"你选择的行动"，DM 触发说"DM 要求"），
     **不再影响**可关闭性与计时器——两条路现在共用同一套行为。 */
  function openRollPanel(req, onDone) {   // 2026-09-01 onDone(success)：掷骰后回调（偷窃失败→游说鉴定的分支用）
    const s = OD.session.get();
    const p = s.party.find(x => x.name === req.playerName) || s.party[0];
    if (!p) return;
    // 2026-09-21 技能检定加值系统：改走唯一真源 OD.checkBonus()（属性调整值 + 熟练/专精/万事通）
    const cb = OD.checkBonus(p, req.skill, req.stat);
    const prof = cb.prof;
    const statV = cb.statV;
    const trained = cb.trained;
    const mod = cb.mod;
    const attrName = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' }[req.stat] || req.stat;
    /* 卓越骰检定类战技（2026-09-22 P5，官方 TCE/PHB 战技）：
       「伏击」（敏捷·隐匿）/「战术预估」（智力·历史/调查、感知·洞悉）/「领导风范」（魅力·威吓/表演/游说）
       三个战技的效果就是"在一次对应检定上加上卓越骰"——它们**不占动作、只在战斗外有意义**，
       所以落点不是技能条，而是**这里**：检定面板给一个可选勾选（勾了才花骰，不勾不花）。
       `OD.checkManeuverFor` 是唯一真源（战技 id ∩ 本次检定的 stat/skill 是否匹配）。 */
    const chkMv = OD.checkManeuverFor ? OD.checkManeuverFor(p, req) : null;
    const supLeft = chkMv ? OD.superiorityOf(p) : 0;
    const supDie = 8;   // ⚠ 与战斗内实现同口径：combat-core 的战斗技一律 `roll(8)`（战斗大师骰面随级 d8→d10→d12 未实装）
    /* 符文**被动**检定优势（2026-09-22 P6 符文骑士 TCE）：刻着对应符文的物品随身 ⇒
       敏捷（巧手）/魅力（欺瞒）=云雾、感知（驯兽）/魅力（威吓）=寒霜、感知（洞悉）=岩石、智力（奥秘）=风暴。
       命中即**掷两次取高**（官方优势），面板上给出处角标（`OD.runeAdvantage` 是唯一真源）。 */
    const runeAdv = OD.runeAdvantage ? OD.runeAdvantage(p, req.skill, req.stat) : null;
    // 2026-09-12 用户要求：**检定面板不可关闭**（否则偷窃后的游说、剧情检定都能点 ✕ 逃掉），
    // 改为 **30 秒超时自动投掷**（见下方计时器）。
    // ⚠ 先清掉上一个面板的计时器：直接 `rrTimer = setInterval(...)` 会把旧句柄顶掉 → 旧计时器成**孤儿**，
    // 永远跑下去（测试进程因此不退出、日志也卡住拿不到 EOF——2026-09-12 踩到）。
    if (rrTimer) { clearInterval(rrTimer); rrTimer = null; }
    const fromOption = req.src === 'option';   // 2026-09-12 定稿：只影响文案，两条路的行为已统一
    const body = OD.ui.openOverlay('', {
      title: '🎲 ' + (fromOption ? '检定（你选的行动）· ' : '检定请求（DM 要求）· ') + req.playerName,
      cls: 'popup', closable: false });   // 一律不可关闭（反悔机会在选项的确认面板，不在检定界面）
    body.innerHTML = `
      <div class="pvrow"><b>${esc(req.skill || attrName + '（属性检定）')}</b>　<span class="badge">${esc(attrName)} ${statV}（修正 ${OD.mod(statV) >= 0 ? '+' : ''}${OD.mod(statV)}）</span>
        ${req.skill ? (trained ? (cb.expertise ? '<span class="badge" style="color:var(--gold)">✦ 专精 +' + prof * 2 + '</span>' : '<span class="badge" style="color:var(--gold)">✓ 熟练 +' + prof + '</span>') : (cb.halfProf ? '<span class="badge">万事通 +' + cb.bonus + '</span>' : '<span class="badge">未熟练</span>')) : (cb.halfProf ? '<span class="badge">万事通 +' + cb.bonus + '</span>' : '')}</div>
      <div class="pvrow">难度 <b style="color:var(--danger)">DC ${req.dc}</b></div>
      ${req.desc ? '<div class="pvtext" style="color:var(--text-sub)">' + esc(req.desc) + '</div>' : ''}
      <div class="pvrow">掷骰加值：d20 ${mod >= 0 ? '+' : ''}${mod}${runeAdv ? '　<span class="badge" style="color:#5cb85c">优势（' + esc(runeAdv.name) + '）</span>' : ''}</div>
      ${(chkMv && supLeft > 0) ? `<label class="pvrow" style="display:flex;align-items:center;gap:8px;cursor:pointer;background:rgba(255,215,0,.07);padding:6px 8px;border-radius:6px">
        <input type="checkbox" id="rrSv" data-sv="1" style="width:16px;height:16px;cursor:pointer">
        <span>花 1 粒卓越骰：<b>+1d${supDie}</b>（战技·<b>${esc(chkMv.name)}</b>）</span>
        <span class="badge">剩 ${supLeft} 粒</span></label>` : ''}
      <button class="nav primary" id="rrGo" data-rr="1" style="margin-top:12px;width:100%">🎲 掷骰（d20${mod >= 0 ? '+' : ''}${mod} vs DC ${req.dc}）</button>
      <div class="pvtext" style="color:var(--text-dim);margin-top:8px">${fromOption
        ? '（你选的动作要用到这个检定）'
        : '（DM 要求的检定）'}⏳ <b id="rrCount">30</b> 秒内未操作将<b>自动掷骰</b>（面板不可关闭）。掷骰结果进入合并式请求告知 DM，推动剧情。</div>`;
    // 掷骰动作——**按钮与 30 秒超时共用同一条路径**（用户要求：面板不可关闭，超时视为自动投掷）
    const doRoll = () => {
      if (rrTimer) { clearInterval(rrTimer); rrTimer = null; }
      /* W1-10：掷骰音（按钮与 30 秒超时共用）——不参与随机/判定 */
      try { if (OD.audio && OD.audio.play) OD.audio.play('dice'); } catch (e) {}
      const roll0 = 1 + Math.floor(Math.random() * 20);
      /* 符文被动优势（2026-09-22 P6 符文骑士）：掷两次取高——官方「优势」。
         ⚠ `runeAdv` 在面板渲染时算好（闭包捕获），骰序与"是否多掷一次"都由它决定：
           没有优势时**一次随机都不多掷**（保持改动前的骰序，避免翻别处的随机序列）。 */
      let rollA = roll0, rollB = null;
      if (runeAdv) { rollB = 1 + Math.floor(Math.random() * 20); rollA = Math.max(roll0, rollB); }
      /* 可靠才能（2026-09-21 游荡者 L11，官方）：每当你进行的属性检定**可以使用熟练加值**时，
         把 d20 掷出 **9 或以下**的结果都视为 **10**。
         ⚠ 只对"已熟练"的检定生效（`cb.trained`）；万事通那半档不算熟练项，故不触发。
         ⚠ 放在加值与 `success` 判定**之前**，让面板与日志都反映被抬高的骰值。 */
      let roll = rollA;
      /* ⚠ 这里渲染/检定读的是**会话角色**（`s.party`），不是战斗单位 ⇒ **不能**读 `p.reliableTalent`
         （那个标记只在 `battle.js` 的 `toCombatant` 里盖章，战斗外永远取不到——本轮踩过这个"两本账"）。
         按**游荡者职业等级**现算，与 `OD.hasJackOfAllTrades` 同一口径。 */
      if (OD.classLevelOf(p, 'rogue') >= 11 && cb.trained && roll <= 9) {
        roll = 10;
      }
      /* 不屈勇武（2026-09-21 野蛮人 L18，官方）：**力量检定**结果低于你的力量值 → 直接用力量值。
         与上面「可靠才能」同一处、同一口径（按职业等级现算，不读战斗单位盖章）。 */
      if (req.stat === 'str' && OD.classLevelOf(p, 'barbarian') >= 18) {
        const strScore = (p.attributes && p.attributes.str) != null ? p.attributes.str : (p.str || 10);
        if (roll < strScore) roll = strScore;
      }
      let total = roll + mod;
      let success = total >= req.dc;
      /* 卓越骰·检定类战技（2026-09-22 P5）：**勾了才花骰**——骰值计入 total/success；
         不勾则一次随机都不掷（保持"未勾选时随机调用次数与改动前一致"，避免翻骰序）。 */
      const svBox = (body && body.querySelector) ? body.querySelector('#rrSv') : null;
      let svRoll = 0, svUsed = false;
      if (chkMv && svBox && svBox.checked && OD.superiorityOf(p) > 0) {
        svRoll = 1 + Math.floor(Math.random() * supDie);
        total += svRoll;
        success = total >= req.dc;
        svUsed = true;
      }
      let talRoll = 0, talUsed = false;
      // 2026-09-07 符之魔契（塔罗斯之符）：属性检定失败自动追加 1d4（每日熟练加值次——可能转成功）
      if (!success && p.pactBoon === 'talisman' && (p.talismanLeft || 0) > 0) {
        talRoll = 1 + Math.floor(Math.random() * 4);
        total += talRoll;
        success = total >= req.dc;
        talUsed = true;
      }
      /* 2026-11-15 骰台（P1）：先把**已算好的**结果演出来，停稳后再走原来的登记/合并。
         · 战斗内不弹（本函数只在冒险里用；战斗直接出结果）
         · 动画可关（设置→骰子）/ 减少动效 → 立即 commit，原行为不变
         · 绝不在这里再掷一次：d20 就是上面的 roll，动画只负责演 */
      const isGuest = mpIsGuest();
      const natr = (!isGuest && OD.natCheck) ? OD.natCheck(rollA, success) : { success: success, nat: '' };
      const animDice = (runeAdv && rollB != null)
        ? [{ sides: 20, value: roll0, kept: roll0 >= rollB }, { sides: 20, value: rollB, kept: rollB > roll0 }]
        : [{ sides: 20, value: roll, kept: true }];
      const commit = () => {
      OD.ui.closeOverlay();
      if (isGuest) {   // 客机：结果回传房主统一登记（房主权威 stage + 广播）
        guestOp('roll-result', { playerName: req.playerName, skill: req.skill || attrName, stat: req.stat, roll, total, dc: req.dc, success, desc: req.desc || '', talismanRoll: talRoll, talismanUsed: talUsed, superiorityRoll: svRoll, superiorityUsed: svUsed });
        return;
      }
      if (talUsed) p.talismanLeft = Math.max(0, (p.talismanLeft || 0) - 1);   // 塔罗斯符：扣当日次数
      if (svUsed) p.superiorityDice = Math.max(0, OD.superiorityOf(p) - 1);   // 卓越骰：扣 1 粒（会话级）
      /* 2026-09-26 用户拍板房规：**能力检定也必成/必败**——自然 20/1 直接改判（用**原始 d20** `rollA`，
         不吃「可靠才能/不屈勇武」把骰值抬高那一套）。同时给出【大成功】/【大失败】提示。 */
      success = natr.success;
      const natTag = natr.nat === 'crit' ? '【大成功】' : natr.nat === 'fail' ? '【大失败】' : '';
      appendSys('🎲 ' + natTag + req.playerName + ' 的' + (req.skill || attrName) + '检定：d20=' + roll + (mod >= 0 ? '+' : '') + mod + ' = ' + total + '（DC ' + req.dc + '）' +
        (svUsed ? ' ——⚔ 战技·' + chkMv.name + ' 追加 +' + svRoll + '！' : '') +
        (talUsed ? ' ——🛡 塔罗斯之符追加 +' + talRoll + '！' : '') + '——' + (success ? '成功！' : '失败'), success ? 'ok' : 'warn');
      stageAdd({ type: 'roll', playerName: req.playerName, skill: req.skill || attrName, stat: req.stat, roll, total, dc: req.dc, success, desc: req.desc || '' });
      if (onDone) onDone(success);   // 2026-09-01 掷骰后回调（偷窃失败 → 游说分支）
      // 2026-09-12 用户建议「鉴定失败后默认前进一次合并消息」：掷完自动推进一次，省掉手动点「结束本轮」。
      // 两个边界：① 只对 **DM 发起的检定**（onDone 为空）——偷窃→游说那类链式检定后面还有面板和事件，
      // 提前合并会把链打断；② **多人不自动**（stage 是全队聚合，收敛权在房主，早合并会漏掉别人的行动）。
      // 触发条件收紧（2026-09-12 归因实验后定）：**只对 DM 发起的检定**（onDone 为空——偷窃→游说那类
      // 链式检定后面还有面板/事件，提前合并会打断链），且**本轮待合并事件里只有这一条检定结果**。
      // 后者既是产品语义（玩家若还发了消息/做了交易，说明他正操作到一半，不该替他收尾），
      // 也避免了"自动合并"在长流程里到处插队。
      // 多人不自动：stage 是全队聚合，收敛权在房主，早合并会漏掉别人的行动。
      // 开关：设置 → 战斗 → 「检定后自动前进」（默认开）。测试环境固定关掉——它改变合并次数，
      // 会平移全局随机序列，把一堆"期望值绑在特定随机位置"的用例翻红（详见 battle-flow 顶部说明）。
      //
      // 2026-09-12 用户真机反馈「没生效」→ 放宽条件。原来额外要求 `!mpActive()`（多人不自动）与
      // "本轮只有这一条事件"，结果**房主单人跑团（开着房间带 AI 队友）永远不触发**——而那正是主玩法。
      // 这两条限制当初是为了避免污染测试，而该问题已由"设置项 + 测试固定关"解决，遂放开。
      // 现在只剩一条排除：`onDone` 非空 = 链式检定（偷窃→游说那类后面还有面板/事件），提前合并会打断链。
      const autoAdv = (OD.store.getSettings().combat || {}).autoAdvanceRoll !== false;
      if (autoAdv && !onDone && stage && stage.status === 'interacting' &&
          stage.pending.some(e => e.type === 'roll')) {
        scheduleAutoResolve();
      }
      };   // ← commit 结束（动画停稳后走这里；开关关掉时同步走）
      let anim = null;
      try {
        if (OD.dice3d && OD.dice3d.ui && OD.dice3d.ui.showCheck) {
          anim = OD.dice3d.ui.showCheck({
            roll: roll,
            dice: animDice,
            mod: mod,
            total: total,
            dc: req.dc,
            success: natr.success,
            nat: natr.nat,
            label: (req.skill || attrName) + '检定',
            by: req.playerName,
            detail: 'd20 ' + roll + (mod >= 0 ? '+' : '') + mod + ' = ' + total +
              (svUsed ? ' · +' + svRoll + ' 战技' : '') + (talUsed ? ' · +' + talRoll + ' 符' : ''),
            note: runeAdv ? '优势（符文）' : ''
          });
        }
      } catch (e) { anim = null; }
      if (anim && anim.then) anim.then(commit).catch(commit); else commit();
    };
    (body.querySelectorAll('[data-rr]')[0] || body.querySelector('#rrGo')).onclick = doRoll;
    // 2026-09-12 定稿：**两条来源都挂 30 秒超时自动投掷**（面板一律不可关闭，超时兜底 = 拖时间逃避不了）。
    // 计时器句柄是单例 rrTimer——本函数入口已清掉上一个（见上方"孤儿计时器"警告）。
    const _rrCnt = body.querySelector ? body.querySelector('#rrCount') : null;
    let _rrLeft = 30;
    rrTimer = setInterval(() => {
      // 面板被别的弹层顶掉/已关闭 → 停掉（别把旧的检定请求掷出去）
      // 2026-09-12 加第二道判据：`!body.__ovlCls`（closeOverlay 关闭时清掉的归属标记，见 ui.js）。
      // 第一道判据（DOM 身份）在测试的 DOM stub 里恒为假——stub 的 getElementById 永远返回同一个缓存元素，
      // 于是计时器不会自清，30 秒后把骰子掷进一个已关闭的面板、污染后续用例。真机不受影响，但测试会飘。
      if (document.getElementById('ovlBody') !== body || !body.__ovlCls) {
        clearInterval(rrTimer); rrTimer = null; return;
      }
      _rrLeft--;
      if (_rrCnt) _rrCnt.textContent = String(Math.max(0, _rrLeft));
      if (_rrLeft <= 0) doRoll();
    }, 1000);
  }
  /* 2026-09-02 检定面板定向（用户实测：偷窃/游说/检定点谁谁弹，不再全员面板）：
     按 req.playerName 角色的 owner 路由：单机 / AI / 房主角色 → 房主本地弹；
     在场客机角色 → 定向广播 dice.req（带 target=玩家名，其余机器忽略）。 */
  const pendingRoll = {};   // 玩家名 → cb(success)（游说等需后续分支的检定——客机掷骰结果回传房主时触发）
  function requestRollToOwner(req, onDone) {
    if (!mpActive()) { openRollPanel(req, onDone); return; }   // 单机：本地弹
    const s = OD.session.get();
    const p = (s.party || []).find(x => x.name === req.playerName) || s.party[0];
    if (!p) return;
    const own = p.owner || 'host';
    const hostName = mpSelfName();
    const online = new Set((OD.net.players || []).filter(x => x.name && !x.ai && !x.disconnected).map(x => x.name));
    if (own === 'ai' || own === 'host' || own === hostName || !online.has(own)) {
      openRollPanel(req, onDone);   // 房主代掷（AI/掉线/旧 host 标记角色）或房主自己的角色
      return;
    }
    if (OD.net.isHost()) {   // 客机角色：只弹给该玩家
      if (onDone) pendingRoll[own] = onDone;   // 回传 roll-result 时触发后续分支（游说成功/开战）
      OD.net.broadcastToRoom('dice.req', Object.assign({}, req, { target: own }));
    }
  }
  /** 世界快照广播（房主→客机）：客机渲染只读侧栏用（世界状态权威在房主，快照 = 传输层） */
  /** 2026-08-29 快照全量化：客机镜像 = 完整 party/npcs/inventory（渲染函数直接复用）——
      房主任何状态变更（renderSide 钩子）都全量广播；party 全字段深拷贝（装备/法术/专长/生命骰/法术位/状态） */
  function broadcastSnapshot() {
    if (!mpIsHost()) return;
    const s = OD.session.get();
    if (!s) return;
    // 2026-08-31 加固（用户：名称校验——存档角色匹配玩家名即归该玩家）：广播前按在场玩家名校准控制权。
    // 覆盖任何路径（读档/开始游戏/掉线恢复）的残留：owner=在场玩家 → 强制归该玩家（清 ai/prevOwner）；
    // host → 归房主；不在场非 ai → 掉线标记（prevOwner+ai，可被请求占据）。幂等，每次广播前执行。
    if (OD.net && OD.net.players && s.party) {
      const hostName = (OD.net.me && OD.net.me.name) || '';
      const online = new Set(OD.net.players.filter(p => p.name && !p.ai && !p.disconnected).map(p => p.name));
      s.party.forEach(p => {
        if (!p.owner) return;
        /* 2026-10-05 用户第 1 条：正在问"这是你的角色吗"（__askOwner，见 offerMismatchedOwners）的角色
           先别动——否则面板还没点，角色已经被静默改成 AI 了（用户报的正是这个）。 */
        if (p.__askOwner) return;
        if (p.owner === 'host') {
          if (hostName) {
            // 2026-09-01 修：老档 AI 队友（owner 'host' + ai 标记）→ 归 'ai' 保留自动——原直接归房主名+清 ai
            // → AI 队友变普通角色（联机实测：AI 不自动，全部角色 owner=房主 ai=false）
            if (p.ai) p.owner = 'ai';
            else p.owner = hostName;
            delete p.prevOwner;
          }
          return;
        }
        if (online.has(p.owner)) { if (p.ai || p.prevOwner) { p.ai = false; delete p.prevOwner; } return; }
        if (p.owner !== 'ai') { if (!p.prevOwner) p.prevOwner = p.owner; p.owner = 'ai'; p.ai = true; }
      });
      console.log('[快照校准] 在线=' + [...online].join('、') + ' ｜ party=' +
        s.party.map(p => p.name + '(' + p.owner + ',ai:' + !!p.ai + (p.prevOwner ? ',prev:' + p.prevOwner : '') + ')').join(' / '));
    }
    const script = OD.findScript(s.script);
    const campaign = OD.store.findCampaign(s.campaignId);
    const reg = OD.allRegions(s, campaign).find(x => x.id === s.regionId);   // 2026-09-14：含运行时新建区域
    OD.net.broadcastToRoom('snapshot', {
      scriptName: script ? script.name : s.script,
      worldbook: s.worldbook || '',   // 2026-09-14：客机 header 原本恒显示「世界书：无」（镜像里是硬编码空串）
      regionName: reg ? reg.name : '',
      regionLevel: s.regionLevel, regionId: s.regionId,
      // 2026-08-30 区域机制：区域数据全量 + 解锁记录（客机区域面板/解锁状态渲染）
      // 2026-09-14 注意：这里**只传档案区域**——运行时新建的走下面的 newWorld（客机的合并读取器
      // 会把两者并起来）。传全量会让同一个区域在客机上出现两次（地图上两个一样的节点）。
      /* ⚠ 2026-10-02 用户第 14 项（**严重**：客机区域图「🌍 世界版图 · 204 / 📍 当前区域 · 0」，
         房主却是「39 / 18」）——真根因就在这一行：这份映射**只搬固定字段**，
         把 `parent`/`distance`/`chapters`/`links` **全丢了** ⇒ 客机侧每个区域都成了"没有 parent 的簇根"
         ⇒ 世界层把**全部**区域都画出来（204）、本地层一个子区域都没有（0）。
         `data.js regionGraph` 里那段"按书补齐层级"的兜底对客机无效——客机多半**没有那本书**
         （只下载了存档），补不出 parent。⇒ 层级必须随快照一起走。 */
      regions: campaign ? (campaign.regions || []).map(r => ({ id: r.id, name: r.name, level: r.level,
        desc: r.desc, from: r.from, unlockType: r.unlockType, unlockRef: r.unlockRef, unlockNote: r.unlockNote,
        gate: r.gate || null,   // 2026-09-28 `gr166`：门数据（硬/软锁 + 开法）也要镜像，否则客机判定与房主不一致
        /* 2026-10-02 第 14 项：层级 / 消耗 / 章节 / 交叉连线 —— 客机区域图的两层视图全指着它们 */
        parent: r.parent || '', distance: r.distance, chapters: (r.chapters || []).slice(),
        kind: r.kind || '', links: (r.links || []).slice(),
        npcs: r.npcs, shops: r.shops, scene: r.scene })) : [],
      unlockedRegions: (s.unlockedRegions || []).slice(),
      clearedEncounters: (s.clearedEncounters || []).slice(),
      // 2026-09-14（C6）：已解锁词条——镜像侧原来硬编码成空数组，客机的世界知识面板永远是空态
      unlockedEntries: (s.unlockedEntries || []).slice(),
      // 2026-09-25：章节/季节是**世界状态**——客机也要按同一章同一季过滤（否则两端线索口径不一致）
      chapter: OD.sessionChapter(s),
      season: OD.sessionSeason(s),
      party: JSON.parse(JSON.stringify(s.party || [])),
      npcs: JSON.parse(JSON.stringify(s.npcs || [])),
      inventory: JSON.parse(JSON.stringify(s.inventory || [])),
      gold: OD.session.goldCount(s),
      shortRestLeft: s.shortRestLeft || 0,
      xp: s.xp || 0,   // 2026-08-29 经验值：队伍共享池（客机角色卡/升级门槛同步）
      // 最近对话（客机进场渲染聊天区——开场 DM 语等历史可见；截 20 条控量）
      chat: (s.conversation || []).slice(-20).map(m => ({ role: m.role, text: m.text, kind: m.kind, options: m.options, art: m.art })),   // 2026-09-12：建议选项一并同步（客机重连/入场后也在）；W10-06 art
      art: (s.art || []).slice(-100),   // 2026-11-21 AI 画廊清单（客机画廊/历程；图片字节走 artNet 分发）
      // 2026-08-30：NPC 子会话记忆同步（客机 npcChat 恢复——历史会话多端一致）
      npcChat: JSON.parse(JSON.stringify(s.npcChat || {})),
      dmHistory: JSON.parse(JSON.stringify((s.dmHistory || []).slice(-40))),
      // 2026-09-11 世界事件日志：必须 slice——renderSide 每次状态变更都全量广播，不裁剪会线性抬高带宽
      // （服务端单消息上限 4MB / server.js 的 MAX_MSG，超限直接断连；2026-10-06 由 1MB 抬高）
      worldLog: logSliceForSnapshot(s),
      turn: s.turn || 0,
      // 2026-09-14 运行时创作内容（DM 即兴新建的区域/线索/…）：客机要能看到
      // （客机的合并读取器走 s.regions / s.campaignInfo ∪ 这里的 newWorld）——同样必须 slice
      newWorld: OD.nwSlice(s),
      // 任务区数据（renderRight 客机无本地档案——campaignInfo 兼容形态：quests/questItems/encounters）
      // 2026-08-30：encounters 补 enemies/trigger——客机「潜在威胁」情报区可见敌人构成
      // 2026-09-14：改用合并读取器（含运行时新建）——否则后续阶段加了遭遇/任务通道，
      // 客机拿到的仍是**档案独有**的清单（又是"漏一处静默"）。不再依赖 campaign 非空（读取器自带兜底）。
      campaignInfo: {
        quests: OD.allQuests(s, campaign).map(q => ({ id: q.id, title: q.title, main: q.main, steps: (q.steps || []).map(st => ({ desc: st.desc, encounterId: st.encounterId })) })),
        questItems: OD.allQuestItems(s, campaign).map(q => q.id),
        encounters: OD.allEncounters(s, campaign).map(e => ({ id: e.id, label: e.label, level: e.level,
          enemies: (e.enemies || []).map(x => ({ type: x.type, count: x.count })),
          trigger: { keywords: (e.trigger && e.trigger.keywords) || [] } }))
      }
    });
  }
  /** 2026-08-29 客机：快照 → 镜像会话（全量覆盖——一切以房主为准）+ 复用渲染 */
  function mpApplySnapshot(d) {
    mpSnapshot = d;
    if (!d) return;
    // 2026-08-31 用户：等待区/槽位面板（multiplayer）收到快照 → 按角色归属判定——
    // 名字匹配（owner 或 prevOwner=自己）→ 走下方 mirror+渲染，末尾 show() 进 game；无角色 → 槽位面板（不设 mirror）
    if (OD.router && OD.router.current === 'multiplayer') {
      if (mpIsGuest() && d.party) {
        const me0 = OD.net.me && OD.net.me.name;
        if (!(d.party.some(p => p.owner === me0 || p.prevOwner === me0))) {
          if (OD.panelMultiplayer && OD.panelMultiplayer.showClaimForGuest) OD.panelMultiplayer.showClaimForGuest();
          return;
        }
      } else return;
    }
    // 2026-08-31 客机本地兜底（名称校验）：快照 party 中 owner 或 prevOwner 匹配自己 → 强制接管
    // （本地立即可操作 + 通知房主同步——房主广播前已校准，此为最后防线，收敛：下次快照 owner=自己不再触发）
    const me = OD.net.me && OD.net.me.name;
    // 2026-08-31 修：仅冒险界面处理（等待区客机也会收到快照广播——不进 mirror 不触发兜底，防镜像污染）
    if (mpIsGuest() && me && d.party && OD.router.current === 'game') {
      console.log('[客机快照] 我=' + me + ' ｜ party=' +
        d.party.map(p => p.name + '(' + p.owner + ',ai:' + !!p.ai + (p.prevOwner ? ',prev:' + p.prevOwner : '') + ')').join(' / '));
      // 2026-08-31 死循环修复：needSync 必须先算（forEach 会删 prevOwner）——
      // 仅「prevOwner=自己 且 owner 仍是 ai」的待恢复角色通知房主；owner 已是自己的只做本地残留清理，绝不重发
      const needSync = d.party.filter(p => p.prevOwner === me && p.owner !== me);
      const mine = d.party.filter(p => p.owner === me || p.prevOwner === me);
      if (mine.length) {
        mine.forEach(p => { p.owner = me; p.ai = false; delete p.prevOwner; });
        if (needSync.length) {
          console.log('[客机兜底] 接管角色：' + needSync.map(p => p.name).join('、') + ' → 通知房主同步');
          OD.net.sendToHost('player.reconnect', { player: me, charName: needSync[0].name });
        }
      }
    }
    OD.session.setMirror({
      slot: 1, mode: 'llm', script: d.scriptName, worldbook: d.worldbook || '', campaignId: 'mp',
      regionLevel: d.regionLevel, regionId: d.regionId, regionScene: null,
      // 2026-08-30 区域机制：区域数据 + 解锁记录（客机区域面板）
      regions: d.regions || [], unlockedRegions: d.unlockedRegions || [], clearedEncounters: d.clearedEncounters || [],
      party: d.party, npcs: d.npcs, inventory: d.inventory,
      shortRestLeft: d.shortRestLeft, xp: d.xp || 0, conversation: d.chat || [], art: d.art || [], npcChat: d.npcChat || {}, dmHistory: d.dmHistory || [],
      // 2026-09-14 修（C6）：原来是硬编码 `[]`——客机镜像的已解锁词条**永远是空**，世界知识面板永远空态。
      // 注释里自己警告过"漏一处静默"（当时修了 worldLog 没修它）。现在随快照同步。
      unlockedEntries: d.unlockedEntries || [],
      chapter: d.chapter || 1, season: d.season || '',   // 2026-09-25：章节/季节随快照同步（两端过滤口径一致）
      cheatMode: 0,
      // 2026-09-14 运行时创作内容（客机只读镜像）——两处都要有，缺一个客机就看不见 DM 新建的东西
      newWorld: d.newWorld || null,
      // 2026-09-11 世界事件日志（客机只读渲染——3 处必改之 3：session 初值 / 快照 payload / 本镜像字面量。
      // 白名单构造不是 spread，漏了这一处 = 客机世界历程面板永远空，同 unlockedEntries 的坑）
      worldLog: d.worldLog || null, turn: d.turn || 0,
      campaignInfo: d.campaignInfo, adventureNote: ''
    });
    renderTabs(); renderLeft(); renderRight();
    // 2026-09-14 修：客机 header（剧本/世界书/人数/区域）随快照更新——原来这里只刷三块面板，
    // header 停在进场占位值（见 renderHeaderInfo 注释）。放在最后：镜像已建好才取得到真值。
    renderHeaderInfo(OD.session.get());
    /* 2026-10-02 用户第 8 项：**客机看不到开场白**的真根因——「game.start」那条链会先把客机送进 game 面板
       （panelMultiplayer 的兜底 handler 调 panelGame.show()），而那一刻**镜像还没建**（房主 400ms 后才广播快照）
       ⇒ mpShow 里的 renderChat() 清了一遍空列表；快照到达后原来只重画 tabs/左右栏/header，**没人再画聊天区**。
       补这一笔：镜像一更新就把聊天区按快照重画（客机的消息流以房主快照为准）。 */
    try { renderChat(); } catch (e) {}
    // 2026-08-31 进场判定（用户：按名字匹配）：
    // · game 界面无自己的角色 → 切槽位面板接管（等待区读档未匹配 / 中途加入兜底）
    // · multiplayer 界面有匹配角色（等待区读档）→ 直接进 game
    if (mpIsGuest() && d && d.party) {
      const me0 = OD.net.me && OD.net.me.name;
      const has = d.party.some(p => p.owner === me0 || p.prevOwner === me0);
      if (OD.router.current === 'game' && !has) {
        if (OD.panelMultiplayer && OD.panelMultiplayer.showClaimForGuest) OD.panelMultiplayer.showClaimForGuest();
      } else if (OD.router.current === 'multiplayer' && has) {
        show();
      }
    }
  }
  /** 多人：房主广播战斗开始（客机横幅 + 输入禁用；房主权威 = 战斗在房主浏览器执行） */
  function mpBattleStart(label) {
    if (mpIsHost()) OD.net.broadcastToRoom('battle.start', { label });
  }
  /** 当前区域战斗场景（2026-08-27 多区域：scene-change 切换后开战用当前区域布局，替代剧本固定场景） */
  function currentScene() {
    const s = OD.session.get();
    return s.regionScene || ((OD.findScript(s.script) || {}).scene) || null;
  }
  /* ---------------- 区域机制（2026-08-30 用户拍板：多节点图 + 解锁条件 + 前进按钮） ----------------
     区域数据 = campaign.regions（LLM 生成 / 词条提取）；
     解锁：unlockType 空 = 初始可达 / item 持有任务物品 / battle 击败遭遇（clearedEncounters）/ kill NPC 死亡；
     前进 = 全队移动（DM scene-change 同链路），同时 stageAdd move 事件登记（DM 可见） */
  /** 区域解锁判定（纯函数：档案数据 + 会话状态 → { unlocked, reason }） */
  function regionUnlockState(reg, s, campaign) {
    if (!reg) return { unlocked: false, reason: '未知区域' };
    if ((s.unlockedRegions || []).includes(reg.id)) return { unlocked: true, reason: '已解锁' };
    /* 2026-09-28 `gr166` 用户第 4 条：**门模型**（`reg.gate` 与老的 `unlockType/unlockRef` 都由
       `OD.gateOf` 归一化成 ways）。软锁：任一条路满足即开（含"强行突破"的检定结果——由结算侧写
       `s.gateOpened`）；硬锁：只有剧情条件，不许硬碰。reason 文本区分两者（区域面板 + DM 提示词共用）。 */
    if (OD.gateOf && OD.gateOf(reg).has) {
      const gs = OD.regionGateState(reg, s, campaign);
      if (gs.unlocked) return { unlocked: true, reason: '已解锁' };
      return { unlocked: false, reason: gs.reason };
    }
    const ut = reg.unlockType || '';
    const itemName = id => { const it = OD.findItem(id); return it ? it.name : id; };
    const encName = id => {   // 房主查档案 / 客机查快照 campaignInfo
      const list = (campaign && campaign.encounters) || (s.campaignInfo && s.campaignInfo.encounters) || [];
      const e = list.find(x => x.id === id); return e ? e.label : id;
    };
    const npcName = id => { const n = (s.npcs || []).find(x => x.id === id); return n ? n.name : id; };
    let ok = false, reason = reg.unlockNote || '';
    if (!ut) ok = true;
    else if (ut === 'item') { ok = (s.inventory || []).some(i => (typeof i === 'object' ? i.id : i) === reg.unlockRef); reason = reason || '需持有任务物品「' + itemName(reg.unlockRef) + '」'; }
    else if (ut === 'battle') { ok = (s.clearedEncounters || []).includes(reg.unlockRef); reason = reason || '需击败「' + encName(reg.unlockRef) + '」'; }
    else if (ut === 'kill') { ok = (s.npcs || []).some(n => n.id === reg.unlockRef && n.status === 'dead'); reason = reason || '需「' + npcName(reg.unlockRef) + '」倒下'; }
    return { unlocked: ok, reason: ok ? '已解锁' : reason };
  }
  /* ---------------- 叙事法术开锁（`gr180` 用户 E2：「有法术，没处放」） ----------------
     用户原话：「E2：有法术，没处放。点开区域节点，没提示能释放（同一个大区域内）；冒险列表点敲击术，
     也没提示附近有什么区域点能敲/锁」。
     为什么以前只能干看着：`gr166` 把**规则层**做全了（`gateOf`/`gateWaysOf`/`regionGateState`/`castNarrative`/
     `openGate`，连 `canTry[].usable` 都算好了），但**没有任何 UI 调它**——区域节点弹窗对锁着的门只印一句
     `🔒 尚未解锁`；叙事法术在法术表里连 `data-cast` 都没有（`castable=false` ⇒ 点了没反应）。
     这里补两个入口：① 区域节点弹窗的「怎么开 + 施放」；② 法术表点 📖 法术 → 「能开哪些锁」面板。 */

  /** 一道门的信息（**给视图用**：区域图弹窗只拿得到 id，不碰 campaign）——`null` = 区域不存在。
     与 `regionUnlockState` 同源（都走 `OD.regionGateState`，不复制判据）。 */
  function gateInfoFor(regId) {
    const s = OD.session.get();
    if (!s || !regId) return null;
    const campaign = OD.store.findCampaign(s.campaignId);
    const reg = OD.allRegions(s, campaign).find(r => r && r.id === regId);
    if (!reg) return null;
    const gs = OD.regionGateState(reg, s, campaign);
    return { id: reg.id, name: reg.name || reg.id, has: gs.has, kind: gs.kind, dc: gs.dc,
      hardness: gs.hardness, unlocked: gs.unlocked, reason: gs.reason, hint: gs.hint, canTry: gs.canTry };
  }
  /** **施放一个叙事法术去开某道门**（唯一执行点：区域弹窗的按钮 / 法术表面板都走它）。
      扣费口径 = `OD.castNarrative`（法术位 or 卷轴；仪式不耗位）→ 记账 = `OD.openGate`。
      「有明确施法，此次合并必过 1 回合」（用户口径）⇒ 同时登记一条 `cast` 阶段事件给 DM。 */
  function castGateSpell(regId, spellId) {
    const s = OD.session.get();
    if (!s) return false;
    const campaign = OD.store.findCampaign(s.campaignId);
    const reg = OD.allRegions(s, campaign).find(r => r && r.id === regId);
    if (!reg) { OD.ui.toast('找不到这个区域', 'warn'); return false; }
    const gs = OD.regionGateState(reg, s, campaign);
    if (gs.unlocked) { OD.ui.toast('「' + reg.name + '」已经解锁了', 'warn'); return false; }
    const ways = gs.canTry.filter(x => x.kind === 'spell');
    const way = (spellId && ways.find(x => x.spell === spellId)) || ways[0];
    if (!way) { OD.ui.toast('「' + reg.name + '」的锁不认' + (spellId ? '「' + spellId + '」' : '这个法术'), 'warn'); return false; }
    const sp = OD.gateSpellOf(way.spell);
    if (!sp) { OD.ui.toast('数据里没有这个法术', 'warn'); return false; }
    const use = OD.gateSpellUsable(s, sp);
    if (!use) { OD.ui.toast(way.label || ('队伍里没人会「' + sp.name + '」，背包里也没有对应卷轴'), 'warn'); return false; }
    const cast = OD.castNarrative(s, { spell: sp.id, casterId: use.who && use.who.id, via: use.via,
      scrollId: use.scroll, target: reg.name });
    if (!cast.ok) { OD.ui.toast(cast.reason || '施法失败', 'warn'); return false; }
    const spend = cast.spend || {};
    if (spend.scroll) { const i = s.inventory.indexOf(spend.scroll); if (i >= 0) s.inventory.splice(i, 1); }
    if (spend.slot) {
      const c = s.party.find(p => cast.caster && p.id === cast.caster.id) || cast.caster;
      if (c) { c.spellSlots = c.spellSlots || {}; c.spellSlots[spend.slot] = Math.max(0, (c.spellSlots[spend.slot] || 0) - 1); }
    }
    const by = (cast.caster && cast.caster.name) || '卷轴';
    OD.openGate(s, reg, { how: 'spell', by: by, spell: sp.name });
    stageAdd({ type: 'cast', spellName: sp.name, target: reg.name, outcome: '打开了「' + reg.name + '」',
      player: (OD.net && OD.net.me && OD.net.me.name) || '' });
    logEvent('unlock', reg.id, 'locked', 'unlocked', { targetName: reg.name, cause: '用「' + sp.name + '」开的锁' });
    appendSys('🔓 ' + esc(by) + ' 用「' + esc(sp.name) + '」打开了「' + esc(reg.name) + '」' +
      (spend.scroll ? '（消耗 1 张卷轴）' : '（占用一个 ' + (spend.slot || sp.level) + ' 环法术位）') + '——占 1 回合', 'item');
    OD.ui.toast('「' + reg.name + '」已解锁', 'ok');
    try { if (OD.regionMap && OD.regionMap.refreshIfOpen) OD.regionMap.refreshIfOpen(); } catch (e) { /* ignore */ }
    renderLeft(); renderSide();
    return true;
  }
  /** **叙事法术面板**（法术表点 📖 敲击术/秘法锁…）：列出「哪些锁着的地方能用它开」，
      每条给【施放】与【在地图上定位】，并列出这道门的**其它开法**（强行突破/钥匙/线索…）。 */
  function openGateSpellPanel(spellId) {
    const s = OD.session.get();
    const sp = OD.gateSpellOf ? OD.gateSpellOf(spellId) : null;
    if (!s || !sp) { OD.ui.toast('这个法术没法在叙事场景里施放', 'warn'); return; }
    const use = OD.gateSpellUsable(s, sp);
    /* ⚠ `gr182` 用户：「面板列出能开的锁……**只能是同一个大区域下的**，其他不行」——
       施法得在场：站在城堡区不该列出码头区的锁（点不了 + 剧透）。过滤在规则层 `gateLockedRegions` 里，
       这里只把口径说给玩家听（免得他以为「只有这一把锁」）。 */
    const rows = OD.gateLockedRegions(s, OD.store.findCampaign(s.campaignId), sp.id);
    const who = use ? (use.via === 'scroll' ? '背包里有「' + sp.name + '」卷轴' : '施法者：' + esc(use.who.name))
      : '⚠ 队伍里没人会「' + sp.name + '」，背包里也没有卷轴';
    /* 2026-09-30 `gr186` 用户真机：**不是每个叙事法术都能开锁**——「侦测魔法/鉴定术/秘法锁/死者交谈」
       套上敲击术那套「能开的锁」面板就是胡话（原话：「侦测魔法等其他叙事法术，和敲击没有关系，修文案」）。
       ⇒ 只有 `GATE_OPEN_SPELLS`（敲击术 / 解除魔法）走下面的开锁面板；其余只讲**它自己**干什么。
       ⚠ 「死者交谈」原来靠开锁面板的空列表分支兜底提示尸体入口 —— 现在挪进 `GATE_SPELL_NOTE`。 */
    if (!(OD.gateSpellOpensLocks && OD.gateSpellOpensLocks(sp.id))) {
      const note = (OD.GATE_SPELL_NOTE && OD.GATE_SPELL_NOTE[sp.id]) || '这是叙事法术：效果由 DM 在你的行动里裁定。';
      OD.ui.openOverlay('<p class="dd">' + esc(sp.name) + '（' + sp.level + ' 环' + (sp.ritual ? ' · 仪式' : '') +
        '）——' + who + '。<br>' + note + '</p>', { title: '📖 ' + sp.name, cls: 'popup' });
      return;
    }
    let html = '<p class="dd">' + esc(sp.name) + '（' + sp.level + ' 环' + (sp.ritual ? ' · 仪式' : '') + '）——' + who +
      '。<br>下面只列<b>你所在大区域</b>里、能被它打开的锁（别的片区得先走过去才能施放）。</p>';
    if (!rows.length) {
      html += '<div style="color:var(--text-dim)">你所在的片区里，现在没有需要「' + esc(sp.name) + '」的锁。</div>' +
        (sp.id === 'speak-with-dead' ? '<div style="color:var(--text-dim);margin-top:6px">「死者交谈」是施放在<b>尸体</b>上的：' +
          '在「附近 NPC」里点那具尸体的卡片（或在地图/列表里找到他）→【💬 死者交谈】。</div>' : '');
    } else {
      html += rows.map(r => {
        const way = r.ways.find(w => w.spell === sp.id) || r.ways[0];
        const can2 = !!(way && way.usable);
        return '<div style="border-top:1px solid var(--line);padding:8px 0">' +
          '<div><b>' + esc(r.name) + '</b> <span style="color:var(--text-dim)">Lv' + r.level +
          ' · 刚毅 ' + r.hardness + (r.dc ? '（DC' + r.dc + '）' : '') + (r.kind === 'hard' ? ' · 剧情硬锁' : '') + '</span></div>' +
          (r.hint ? '<div style="color:var(--text-dim);font-size:12px">' + esc(r.hint) + '</div>' : '') +
          (r.others.length ? '<div style="color:var(--text-dim);font-size:12px">其它开法：' + esc(r.others.join('、')) + '</div>' : '') +
          '<div style="margin-top:6px">' +
            '<button class="nav" data-gcast="' + esc(r.id) + '" data-spell="' + esc(sp.id) + '"' +
              (can2 ? '' : ' disabled style="opacity:.5" title="' + esc(way ? way.label : '现在没法施放') + '"') +
            '>🔓 施放' + esc(sp.name) + '</button> ' +
            '<button class="nav" data-gmap="' + esc(r.id) + '">🗺 在地图上定位</button>' +
          '</div></div>';
      }).join('');
    }
    const body = OD.ui.openOverlay(html, { title: '📖 ' + sp.name + ' · 本片区能开的锁', cls: 'popup' });
    body.querySelectorAll('[data-gcast]').forEach(b => {
      b.onclick = () => { if (castGateSpell(b.dataset.gcast, b.dataset.spell)) OD.ui.closeOverlay(); };
    });
    body.querySelectorAll('[data-gmap]').forEach(b => {
      b.onclick = () => {
        OD.ui.closeOverlay();
        if (OD.regionMap && OD.regionMap.openAt) OD.regionMap.openAt(b.dataset.gmap);
        else if (OD.regionMap && OD.regionMap.open) OD.regionMap.open();
      };
    });
  }
  /** 区域切换（DM scene-change / 区域面板前进共用链路）：NPC 列表替换 + 等级更新 + 战斗场景 + 解锁记录 */
  /** 行程计划 + 消耗（**所有**转移共用；区域图给了就用它的，否则现算）= `{ plan, cost }` */
  function travelPlanFor(s, campaign, fromId, toId, travel) {
    if (travel && travel.plan) return { plan: travel.plan, cost: travel.cost || null };
    try {
      const edges = ((OD.regionGraph && OD.regionGraph(s, campaign)) || {}).edges || [];
      const byId = {};
      OD.allRegions(s, campaign).forEach(r => { byId[r.id] = r; });
      const plan = OD.regionPlan({ from: fromId, to: toId, edges: edges, regionById: byId });
      /* 2026-09-26 用户第 2 项：补给改用**补给值**口径（`OD.supplyTotal`）——
         旧实现数的是 `s.party[].inventory` 里的 `camp-supplies` **件数**，而真正的背包是
         **会话级 `s.inventory`**（建团塞了 4 件 = 160 值）⇒ 旧实现基本永远数到 0（形同虚设）。 */
      const cost = OD.travelCostOf(plan, { have: OD.supplyTotal(s), cheat: s.cheatMode === 1 });   // 2026-09-26 用户第 2 项：cheat 1 不耗补给
      return { plan: plan, cost: cost };
    } catch (e) { return { plan: null, cost: null }; }   // 任何异常都不阻断移动
  }
  /** 2026-10-20 用户新增（真机讨论）：**移动区域 = 立刻一次合并请求**，且请求在途时禁止再移动。
      原因：移动会整表重建当前区域 NPC；若玩家先移动、DM 下一轮才看到，叙事里的 NPC/场景会漂。 */
  function mergeInFlight(s) {
    if (mpIsGuest()) return !!(mpStage && mpStage.status === 'merging');
    /* 2026-10-21：判据只剩**在途标记**（不再看 stage.campaignId 是否相等——读档后两边不一致
       会让闸门静默失效，那正是用户真机「点结束本轮还能移动」的根因）。 */
    return !!mergeFlight;
  }
  function blockMoveWhileMerging(s) {
    if (!mergeInFlight(s)) return false;
    OD.ui.toast('合并请求还没回来——等 DM 回复后再移动区域', 'warn');
    appendSys('⏳ 合并请求在途：先等 DM 回复这一轮，再移动区域（避免叙事里的 NPC 与队伍位置错开）', 'warn');
    return true;
  }
  function changeRegion(reg, s, travel) {
    if (!reg || !s) return false;
    if (blockMoveWhileMerging(s)) return false;   // 2026-10-20：合并请求在途 ⇒ 不许动区域
    const campaign = OD.store.findCampaign(s.campaignId);
    const allRegions = OD.allRegions(s, campaign);
    /* 2026-09-26 用户第 4a 项：目标是**带子区域的大区域**时，直接落到它的“默认抵达子区域”
       （大区域本身没有 NPC/内容；用户真机：「大区域移动后默认不进任何小区域，需要再点一次前往」）。
       解锁仍把大区域自己也记上（它是路网节点）。 */
    const arrive = OD.arrivalRegionOf(reg, allRegions) || reg;
    if (!(s.unlockedRegions || []).includes(reg.id)) { s.unlockedRegions = s.unlockedRegions || []; s.unlockedRegions.push(reg.id); }   // 前进即解锁（保底）
    if (arrive.id !== reg.id && !(s.unlockedRegions || []).includes(arrive.id)) s.unlockedRegions.push(arrive.id);
    appendSys('🗺 前往新区域：' + (arrive.id !== reg.id ? reg.name + ' · ' + arrive.name : reg.name) +
      '（区域等级 Lv' + arrive.level + '）——NPC 已刷新', 'item');
    // 2026-09-14 修（C1，既有 bug）：原实现把整块重建包在 `if (reg.npcs && reg.npcs.length)` 里 ——
    // 目标区域**居民名单为空**（运行时新建的区域一律如此）时，s.npcs 根本不重建：
    // ① 上一个区域的 NPC 跟着队伍"旅行"过来（还能继续和旧商人交易）② 本区域龙套的往返恢复也不跑。
    // 现在无条件重建（空名单 = 干净的 s.npcs，只留死亡记录）。
    {
      const prevNpcs = s.npcs.slice();   // 2026-09-11 龙套：重建前留一份（本区域 spawn 过的要恢复）
      const keep = s.npcs.filter(n => n.status === 'dead');   // 死亡记录保留（世界一致性）
      const allNpcs = OD.allNpcs(s, campaign);   // 档案 ∪ 运行时新建 ∪ 已登场名册（新建 NPC 才找得到详情）
      /* ⚠ 2026-09-26 用户第 4 项：名册的真相是「**谁真的在这里**」，不是「`region.npcs` 里列了谁」。
         原来只读 `reg.npcs` —— 而那份是**可选的冗余名单**：内置书的「老Xoblob商店」`npcs` 就是**空数组**，
         Xoblob 本人靠 `npc.region = 'wd-old-xoblob-shop'` 归属 ⇒ 走到那儿名册直接清空、交互面板全空
         （用户真机：「明明冒险书里写了有 NPC，面板上实际是空的」）。
         ⇒ 统一走唯一真源 `OD.npcsInRegion`（`npc.region` 归属 ∪ 区域名册 ∪ 登场记录）。 */
      const hereIds = OD.npcsInRegion(s, campaign, arrive.id).map(n => n.id);
      /* 2026-09-26 用户第 4c 项：区域切换会整表重建 `s.npcs`——原来只保留死亡记录，
         **活着的会话副本被丢掉、从档案重建** ⇒ 这一局攒下的态度/货物/血量全丢。
         现在优先沿用会话里已有的副本（死亡记录 ∪ 上一区域的活动副本），档案只作为底料。
         ⚠ 档案里的随机初始物品/结构化法术由建团时写回（见 `begin`），所以从档案重建也不空。 */
      s.npcs = hereIds.map(id => {
        const c = allNpcs.find(n => n.id === id);
        const old = keep.find(n => n.id === id) || prevNpcs.find(n => n.id === id);
        if (old) { if (old.status !== 'dead') old.status = 'active'; return old; }   // 死亡不复活；活着沿用会话副本
        /* 2026-09-30 `gr188`：**怪物尸体**（`spawnMonsterCorpse` 落在 spawnedNpcs 里那份，status 已是 dead）
           ——原样返回，绝不能被下面那条"重建活人"的路径改回 active（否则尸体一离开区域就复活）。 */
        if (c && c.status === 'dead') return c;
        // 2026-08-29 过滤怪物名 NPC（LLM 区域引用混入）；2026-09-26 起用 isMonsterNpc（长 role 不再误杀真人）
        if (c && OD.isMonsterNpc(c)) return null;
        /* 2026-09-28 `gr166`：进新区域时同样按 role 认「潜在商人」（`OD.asMerchant` 只返回**新对象**，
           不会改档案/书里那一份） */
        return c ? OD.enrichNpc(Object.assign({}, OD.asMerchant(c, OD.merchantStockLevel(arrive.level || s.regionLevel, OD.partyLevelOf(s))), {
          attitude: c.attitude != null ? c.attitude : 50, status: 'active' }),
          { level: arrive.level || s.regionLevel, chapter: OD.sessionChapter(s) }) : null;
      }).filter(Boolean);
      /* 2026-09-26 用户第 3a 项：**每个区域至少一个商人**——用户真机卡地点的根因之一
         就是落到一个没有商人的区域、补给又见底。没有商人就补一个本地补给商
         （确定性 id；每次进区域重建，往返不会越积越多）。 */
      if (!s.npcs.some(n => n && n.merchant)) {
        const mlv = arrive.level || s.regionLevel || 1;
        s.npcs.push({
          id: 'merchant-' + arrive.id, name: (arrive.name || '本地') + '补给商', avatar: '🧺',
          role: '流动商贩', region: arrive.id, merchant: { type: 'trader' }, type: 'trader',
          attitude: 50, status: 'active', level: mlv, inventory: [], gold: 120,
          desc: '在本地游走的补给商——铺子不大，胜在补给管够。',
          stock: OD.generateMerchantStock('trader', OD.merchantStockLevel(mlv, OD.partyLevelOf(s)))   // gr191：取高
        });
      }
      // 2026-09-11 龙套：本区域此前 spawn 过的随区域一并恢复（区域往返可复现）。
      // 从 spawnedNpcs 存续名册取，**不是**从 prevNpcs 找——离开区域时它已不在 s.npcs 里了。
      // 已死亡的也带上（与上面"死亡记录保留"语义一致）。
      // 2026-09-14：运行时新建区域的**居民**也走这条恢复（生成时预登记进 s.spawned[新区域]）。
      ((s.spawned || {})[arrive.id] || []).forEach(id => {
        if (s.npcs.some(x => x.id === id)) return;
        const roster = (s.spawnedNpcs || {})[id];
        const old = roster || prevNpcs.find(x => x.id === id);
        if (old) s.npcs.push(old);
      });
    }
    const fromRegion = s.regionId;   // 2026-09-11 世界日志：赋值前捕获（region 条目 = NPC 知识边界规则①的判据）
    /* 转移消耗（唯一结算点）：先算计划 → 扣（回合/补给）→ 再切区域。
       扣减**先于** logEvent，但日志里的回合号用**出发时**的回合（`turnAt`）——
       否则"这一跳花了 4 回合"会记成"到达后的第 8 回合"，读起来像穿越。 */
    const tp = travelPlanFor(s, campaign, fromRegion, reg.id, travel);
    const turnAt = (s.turn || 0) + 1;
    const applied = tp.cost ? applyTravelCost(tp.cost) : null;
    /* 2026-09-26 用户第 2 项（拍板）：**跨大区域每段 40 补给值，不足 ⇒ 不让走**。
       这是**第二道**防线（区域图按钮已先拦一次）——客机指令、控制台、DM 带队绕过 UI 时靠这里。
       命中时**什么都不扣、也不切区域**（连回合都不推进），并如实说明差多少。 */
    if (applied && applied.blocked) {
      appendSys('⛔ 走不了：' + applied.reason + '——先回营地/商人处补齐补给值（或改走同一片区内的地方）。', 'warn');
      try { OD.ui.toast('补给不足，无法前往：' + applied.reason, 'warn'); } catch (e) {}
      return false;
    }
    s.regionLevel = arrive.level || s.regionLevel;
    s.regionId = arrive.id;   // 当前区域 id + 战斗场景布局（开战用）——大区域自动落到默认子区域（用户 4a）
    s.regionScene = arrive.scene || s.regionScene;
    /* 2026-09-25 用户第 2 项：「真的前往后，记得冒险日志打印转移信息」——
       途经点 / 回合 / 补给 / 合并请求写进 region 事件的 `cause`（区域图「行程日志」会显示它）。 */
    let cause = '';
    if (tp.plan) {
      const all = OD.allRegions(s, campaign);
      const nm = id => ((all.find(x => x.id === id) || {}).name || id);
      const via = (tp.plan.byRegion || []).filter(id => id !== reg.id).map(nm);
      const bits = [];
      if (via.length) bits.push('途经 ' + via.join(' → '));
      if (arrive.id !== reg.id) bits.push('大区域 ' + reg.name + ' 默认抵达 ' + arrive.name);
      if (applied && applied.turns) bits.push('耗时 ' + applied.turns + ' 回合');
      if (applied && applied.supplies) bits.push('消耗营地补给 ' + applied.supplies + ' 值');
      if (applied && applied.shortfall) bits.push('补给缺口 ' + applied.shortfall + '（全队损失体力 ' + (applied.hpLoss || 0) + '）');
      if (applied && applied.mergeCount) bits.push('合并请求 ×' + applied.mergeCount);
      cause = bits.join(' · ');
    }
    logEvent('region', arrive.id, fromRegion, arrive.id, { targetName: arrive.name, region: arrive.id, cause: cause, turn: turnAt });
    /* 2026-10-09 用户第 18 条（**用户当场重新规定**）：
       「**大区域之间**的移动默认算一次长休，移动出去再移动回来，NPC 可以回满血。
        但是**小区域内**的移动，被打倒的 NPC 不会自动回血，除非玩家自己点长休。
        大区域移动的长休，算一次真正的长休，能够恢复玩家的所有状态。」
       ⇒ 判据：起讫两个区域的**大区域根**（`OD.regionRootOf`，沿 parent 上溯）不同 = 跨大区域。
         同一大区域内的子区域之间来回走 ⇒ **不触发**（被打倒的 NPC 保持倒地，与用户口径一致）。 */
    if (crossesMajorRegion(s, campaign, fromRegion, arrive.id)) {
      appendSys('🏕 跨越「' + (OD.regionRootOf(s, campaign, fromRegion) === fromRegion ? arrive.name : (rootNameOf(s, campaign, fromRegion) || fromRegion)) +
        '」——队伍在途中扎营，算作一次**长休**（全部状态恢复）', 'item');
      try { doLongRest(mpSelfName() || '', { fromTravel: true }); } catch (e) { console.warn('跨区长休失败（已忽略）', e); }
    }
    renderSide();
    /* 2026-10-21 用户（真机，**口径第二次纠正**）：
       「移动完 = 进队列 + 结束本轮」——移动**既**要作为一条合并消息进队列，**又**要顺手把这一轮结束掉，
       让 DM 立刻看到"队伍到了哪儿、这里有哪些人"。
       ⚠ 关键区别（上一版踩过的坑）：不是"移动单独发一次请求"，而是**把当前队列整批发走**
         （玩家前面调查/交易/聊天攒的那几条 + 这条移动，同一次请求）。所以这里调的必须是
         resolveStage（发整个 stage.pending），不是另造一条 move 请求。
       ⚠ 只有在**没有在途请求**时才发：在途时 changeRegion 开头就被 blockMoveWhileMerging 拦掉了，
         所以能走到这里的必然空闲 ⇒ 不会出现"发不出去、move 永远赖在队列里"的旧症状。 */
    if (!mpIsGuest() && (stage.pending || []).some(e => e && e.type === 'move')) {
      try { resolveStage(); } catch (e) { console.warn('移动后的合并请求失败（已忽略）', e); }
    }
    return true;
  }
  /** 2026-10-09 用户第 18 条：这次区域移动是不是**跨大区域**（大区域根不同即算）。 */
  function crossesMajorRegion(s, campaign, fromId, toId) {
    if (!fromId || !toId || fromId === toId) return false;
    if (!OD.regionRootOf) return false;
    try {
      const a = OD.regionRootOf(s, campaign, fromId), b = OD.regionRootOf(s, campaign, toId);
      return !!a && !!b && a !== b;
    } catch (e) { return false; }
  }
  /** 大区域根的中文名（只是给提示语用；取不到就退回 id）。 */
  function rootNameOf(s, campaign, id) {
    try {
      const root = OD.regionRootOf(s, campaign, id);
      const reg = OD.allRegions(s, campaign).find(r => r.id === root);
      return reg ? reg.name : root;
    } catch (e) { return ''; }
  }
  /** 区域面板（header 按钮）：多节点图——节点卡 + 前置连线标注 + 解锁状态 + 前进 */
  function openRegionPanel() {
    const s = OD.session.get();
    const campaign = OD.store.findCampaign(s.campaignId);   // 客机无本地档案 → null（镜像 regions）
    const regs = OD.allRegions(s, campaign);   // 2026-09-14：DM 即兴新建的地点也要出现在地图上
    if (!regs.length) { OD.ui.toast('当前冒险无区域数据', 'warn'); return; }
    const body = OD.ui.openOverlay('', { title: '🗺 区域地图（点击节点查看 · 前进 = 全队移动）', cls: 'popup region-panel' });
    body.innerHTML = '<div class="reg-nodes">' + regs.map(r => {
      const st = regionUnlockState(r, s, campaign);
      const cur = r.id === s.regionId;
      const from = r.from ? regs.find(x => x.id === r.from) : null;
      return '<div class="reg-node' + (cur ? ' cur' : '') + (st.unlocked ? '' : ' locked') + '" data-rid="' + r.id + '">' +
        '<div class="reg-head"><span class="reg-av">' + (cur ? '📍' : st.unlocked ? '🗺' : '🔒') + '</span>' +
        esc(r.name) + (cur ? ' <span class="badge gold">当前</span>' : '') +
        '<span class="badge" style="margin-left:6px">Lv' + r.level + '</span>' +
        (from ? '<span class="reg-from">← 自 ' + esc(from.name) + ' 可达</span>' : '<span class="reg-from">起始区域</span>') +
        '</div>' +
        '<div class="reg-desc">' + esc(r.desc || '') + '</div>' +
        '<div class="reg-foot"><span class="reg-reason">' + (st.unlocked ? '✅ ' : '🔒 ') + esc(st.reason) + '</span>' +
        (!cur ? '<button class="pvbtn' + (st.unlocked ? ' primary' : '') + '" data-go="' + r.id + '"' + (st.unlocked ? '' : ' disabled') + '>前进 ▸</button>' : '') + '</div>' +
        '</div>';
    }).join('') + '</div>';
    body.querySelectorAll('[data-go]').forEach(b => {
      b.onclick = e => { e.stopPropagation(); travelTo(b.dataset.go); };
    });
  }
  /** 转移消耗结算（2026-09-25 用户第 2 项；2026-09-26 第 2 项换新口径）——**唯一执行点**
      （房主/单人走这里；客机由房主代扣）。三样东西：
        · **回合**：`s.turn += n` + `tickWorldEffects(n)`（"就是那个过 buff 回合的"——跨大区域每段 10 回合，
          这就是"大区域之间移动会清掉大部分状态"的机制来源，**长休不会自动触发**）；
        · **营地补给**：按**补给值**扣（`cost.suppliesNeed`，世界段每段 40 值），走 `OD.takeSupplies`
          （BG3 式凑齐扣除——**唯一真源在 data.js**，与长休同一把尺子）。
          ⚠ **补给不足 ⇒ 不扣、返回 blocked**（用户拍板"不足不让走"；UI 已先拦一次，这里是第二道）。
        · **合并请求**：只**记账**（固定 1，由区域图展示；它对应"实际发生了几次 DM 合并"，
          不能凭空伪造请求，否则会打乱 DM 的时间轴）。
      返回 `{ turns, supplies(扣掉的补给值), mergeCount, items, blocked }`（写进行程日志用）。 */
  function applyTravelCost(cost) {
    const s = OD.session.get();
    const out = { turns: 0, supplies: 0, mergeCount: 0, items: [], blocked: false, hpLoss: 0, shortfall: 0 };
    if (!s || !cost) return out;
    /* 2026-09-26 用户第 2 项：cheat 1 时大区域移动不消耗营地补给（方便测试）。
       需求已在上游 travelPlanFor 归零，这里再兜一道（控制台/DM 带队绕过 UI 时同样生效）。 */
    const cheat = !!cost.cheat || s.cheatMode === 1;
    const need = cheat ? 0 : Math.max(0, Math.round(cost.suppliesNeed || 0));
    const have = OD.supplyTotal(s);
    /* 2026-09-26 用户第 3b 项：只在补给为 0 时阻断（不够不等于为 0）。
       0 < have < need 放行，但把背包补给全部吃掉 + 全队损失体力（HP，钳制不低于 1 不倒地）。 */
    if (need && have <= 0) {
      out.blocked = true;
      out.reason = cost.reason || ('营地补给已耗尽（需要 ' + need + ' 补给值）');
      return out;      // 先校验、后扣任何东西
    }
    const turns = Math.max(0, Math.round(cost.turns || 0));
    if (turns) {
      s.turn = (s.turn || 0) + turns;   // 与一次 DM 合并 = 一回合同一把尺子（见 doMerge）
      out.turns = turns;
      try { tickWorldEffects(turns); } catch (e) { /* 面板未就绪时不阻断移动 */ }
    }
    if (need) {
      const useNeed = Math.min(need, have);      // 不够就有多少吃多少（不能永远靠挨饿赶路）
      const taken = OD.takeSupplies(s, useNeed);
      if (taken) { out.supplies = taken.sum; out.items = taken.take.slice(); renderSide(); }
      if (have < need) {
        out.shortfall = need - have;
        const ratio = out.shortfall / need;      // 缺口比例 0-1
        const names = [];
        s.party.forEach(p => {
          if (p.summoned || p.isDead) return;
          const dmg = Math.max(1, Math.round((p.maxHp || 1) * ratio * 0.25));   // 最多损失 25% 最大生命
          const before = p.hp;
          p.hp = Math.max(1, (p.hp || 1) - dmg);   // 饥饿赶路不会直接倒地——不让走的门槛在补给为 0
          if (p.hp < before) { out.hpLoss += (before - p.hp); names.push(p.name + " -" + (before - p.hp)); }
        });
        appendSys('营地补给不够（还差 ' + out.shortfall + ' 值）——队伍饿着赶路，' +
          (names.length ? names.join('、') + ' 损失体力' : '体力已见底（暂无更多可损失）'), 'warn');
      }
    }
    out.mergeCount = Math.max(0, Math.round(cost.mergeCount || 0));
    return out;
  }
  /** 前进：全队移动到目标区域（解锁校验 → 阶段事件登记 → 同链路切换；客机转发房主执行）
      `travel`（2026-09-25 用户第 2 项）= 区域图给的行程计划 `{ plan, cost }`：
      带它时按"连线抵达消耗"扣（回合 / 营地补给 / 合并请求），不带时按老路子（老卡片面板、DM 带队）。 */
  function travelTo(regionId, travel) {
    const s = OD.session.get();
    if (blockMoveWhileMerging(s)) return;   // 2026-10-20：合并请求在途 ⇒ 客机/房主都不许点前往
    if (mpIsGuest() && OD.net) {
      /* 客机的行程计划**随指令转发给房主**（房主扣消耗、发快照）——两边不能各算一次，否则会漂。 */
      OD.net.sendToHost('player.event', { type: 'move', regionId, player: OD.net.me.name, travel: travel || null });
      OD.ui.toast('已发送前往请求，等房主同意…', 'ok');   // 2026-10-09 用户第 2 条：客机不能自己乱窜
      return;
    }
    const campaign = OD.store.findCampaign(s.campaignId);
    const reg = OD.allRegions(s, campaign).find(r => r.id === regionId);   // 2026-09-14：含运行时新建区域
    if (!reg) return;
    const st = regionUnlockState(reg, s, campaign);
    if (!st.unlocked) { OD.ui.toast('该区域未解锁：' + st.reason, 'warn'); return; }
    if (regionId === s.regionId) { OD.ui.toast('队伍已在此区域', 'warn'); return; }
    /* 转移消耗（2026-09-25 用户第 2 项）：**所有**转移都算消耗——
       · 区域图发起的（`travel.plan/cost`）：用图算好的计划与消耗；
       · 其它路径（DM 带队 scene-change、老卡片面板、配套指令没带计划）：`OD.travelPlanFor` 现算一份
         （这样"无声转移"也推进时间轴，不会成为免消耗的捷径）。
       真正的扣减在 `changeRegion` 里做——它是**唯一**的转移结算点（三处调用都走它）；
       ⚠ 2026-09-26：**补给不足的拦截也在那里**（第二道防线），这里提前说一声，免得玩家白等动画。 */
    if (travel && travel.cost && travel.cost.blocked) {
      OD.ui.toast('补给不足，无法前往：' + (travel.cost.reason || ''), 'warn');
      return;
    }
    stageAdd({ type: 'move', text: '前往区域 ' + reg.name, regionId });
    const moved = changeRegion(reg, s, travel || null);
    if (moved === false) return;      // 被拦下（补给不足等）⇒ 不当成"已前往"（上面已说明原因）
    try { if (OD.audio && OD.audio.play) OD.audio.play('door'); } catch (e) {}   // W1-10：区域门/路 sounds
    /* 2026-11-21 AI v2：移动节点由 artAuto 统一编排（房主才执行；客机跳过）。 */
    try { if (OD.artAuto && OD.artAuto.onMove) OD.artAuto.onMove(s, reg); } catch (e) {}
    /* 2026-09-23 区域连通图：原来这里无条件重开**旧卡片面板**；现在只在新图没开着时才重开，
       新图自己跟着 `renderSide()` 的钩子刷新（含 DM 带队切区域、客机快照到达两种情形）。
       根因 = 兜底判断用的是 `regionMap.isOpen()`，而**动画期间关掉图**时它必然已是 false
       （`isOpen` 是"opened 且节点 DOM 还在"）⇒ 关掉图反而触发老面板。
       修法：**由发起方决定** —— 区域图发起的转移把 `OD.ui.__regionMapTravel` 打开，
       本函数据此**直接返回**（图关了就什么都不弹，老面板只在"非图路径"才作兜底）。
       ⚠ 只改分流，不动 `changeRegion`/解锁判定（规则零改动）。 */
    if (OD.ui && OD.ui.__regionMapTravel) return;
    if (!(OD.regionMap && OD.regionMap.isOpen && OD.regionMap.isOpen())) openRegionPanel();
  }
  /** 触发预设遭遇 / 非剧情遭遇（DM 只发引用 id，系统加载参战数据——数据确定性 + 防幻觉 + 联机串行） */
  function triggerEncounter(encounterId, byPlayer, reason, opts) {
    if (mpIsGuest() && guestOp('encounter', { encounterId, ambush: !!(opts && opts.ambush) })) return;   // 2026-08-29 客机：遭遇触发房主执行
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    const campaign = OD.store.findCampaign(s.campaignId);
    /* 2026-10-19 用户：除了档案里的预设遭遇，还要能触发书里的**非剧情遭遇**（kind:'ambient'）。
       它不在 `allEncounters` 里（不物化 ⇒ 不进任务/解锁/剩余内容），所以这里单独查一份；
       命中后 `enc.ambient === true`（id 前缀 `amb-` 是结算侧的判据，见 battleEnded）。 */
    const enc = OD.allEncounters(s, campaign).find(e => e.id === encounterId) ||
      (OD.ambientEncounters ? OD.ambientEncounters(s, campaign).find(e => e.id === encounterId) : null);
    if (!enc) { appendSys('⚠ 遭遇 ' + encounterId + ' 未在冒险档案/当前书中找到', 'warn'); return; }
    const isAmb = !!enc.ambient;                       // 非剧情遭遇：不推进剧情/不解锁区域/不记通关
    const encCn = isAmb ? '非剧情遭遇' : '预设遭遇';
    /* 2026-09-25 章节/季节闸门（**唯一的开战入口**，DM triggers 与玩家点 ⚔ 都走这里）：
       不在本章 / 不在所选季节的遭遇**打不起来**——这比在提示词里写"别提前"可靠（用户点名的那类修复）。 */
    const encEnt = OD.allEntries(s, OD.findScript(s.script), OD.findWorldbook(s.worldbook))
      .find(x => x && x.id === String(encounterId).replace(/^enc-/, '') && x.type === 'monster');
    /* 2026-09-26 用户第 10 项：CR 遭遇组物化出来的 `es-*` 遭遇**没有对应词条**
       ⇒ 用它自己的 `chapters`/`season` 门控（否则剧情遭遇组的章节标签形同虚设）。
       ⚠ 非剧情遭遇的 chapters/season 恒为空 ⇒ **任何章、任何季节都能打**（这是它的定义）。 */
    const gateEnt = encEnt || (((enc.chapters && enc.chapters.length) || enc.season)
      ? { chapters: enc.chapters || [], season: enc.season || '', type: 'monster' } : null);
    if (!isAmb && gateEnt && !OD.entryGate(gateEnt, OD.sessionChapter(s), OD.sessionSeason(s))) {
      appendSys('⏳ 遭遇「' + enc.label + '」属于第 ' + ((gateEnt.chapters || [])[0] || '?') + ' 章' +
        (gateEnt.season ? '（' + gateEnt.season + ' 季）' : '') + '——当前是第 ' + OD.sessionChapter(s) + ' 章' +
        (OD.sessionSeason(s) ? '（' + OD.sessionSeason(s) + ' 季）' : '') + '，还不能触发', 'warn');
      return;
    }
    /* 2026-09-26 用户第 11 项：**已经有一场"即将开战"或正在打的战斗 ⇒ 直接挡掉**，
       不要先把 battleCount/日志写出去再在 900ms 后跳过（快速连点会刷一屏"触发遭遇/本次跳过"）。 */
    const bc0 = OD.battle && OD.battle.getCore && OD.battle.getCore();
    if (pendingBattleStart || (bc0 && bc0.phase !== 'NotStarted' && bc0.phase !== 'CombatEnded')) {
      appendSys('⚠ 遭遇「' + enc.label + '」未能触发：' + (pendingBattleStart ? '上一场遭遇正在进入战斗（先 end 可取消）' : '已有战斗进行中'), 'warn');
      return;
    }
    /* 2026-09-26（gr156）用户真机卡死的来源之一：`pendingBattleStart = true` 原来打在**拼提示字串之前**，
       而 `enc.enemies.map(...)` 只要 enemies 缺失/不是数组就抛 ⇒ 标记永久卡住（连定时器都没排上，`end` 也复位不了，
       此后每一次遭遇都被「上一场遭遇正在进入战斗」挡住）。现在：先算好 foes，再置标记，整段包 try 兜底复位。 */
    const foes = (enc.enemies || []).map(e => (e && e.type) + '×' + ((e && e.count) || 1)).join('、') || '（无怪）';
    /* 2026-11-21：只预热这一场遭遇的怪（不遍历全书池）——900ms 后开战，正文块通常已到。 */
    try { if (OD.prefetchMonsters) OD.prefetchMonsters((enc.enemies || []).map(e => e && e.type)); } catch (e) {}
    pendingBattleStart = true;
    try {
      s.battleCount++;
      s.lastEncounterId = encounterId;   // 2026-08-30 区域解锁：battleEnded 胜利时记入 clearedEncounters
      appendSys('🎲 ' + by + '触发' + encCn + '：' + enc.label + '（区域等级 Lv' + enc.level + '）——' + foes, 'item');
      // 2026-09-12：DM 触发的遭遇把叙事缘由带上横幅（客机也看得到——battle.start 广播 payload 带 label）
      mpBattleStart('⚔ ' + encCn + '：' + enc.label + '——' + foes +
        (reason ? '｜' + String(reason).replace(/\s+/g, ' ').slice(0, 60) : ''));
      pendingBattleTimer = setTimeout(() => {
        pendingBattleStart = false; pendingBattleTimer = null;
        // 2026-09-01 防顶战：延迟开战前检查是否已有进行中的战斗（DM 触发遭遇的 900ms 定时器
        // 可能在旧战斗结束流程后泄漏到新战斗期间——顶掉进行中的战斗导致回合卡死/技能条错乱）
        const bc = OD.battle && OD.battle.getCore && OD.battle.getCore();
        if (bc && bc.phase !== 'NotStarted' && bc.phase !== 'CombatEnded') {
          appendSys('⚠ 遭遇「' + enc.label + '」开战时已有战斗进行中——本次触发跳过', 'warn');
          return;
        }
        OD.battle.start({ party: s.party, enemies: enc.enemies || [], scene: currentScene(), mode: s.mode, intro: reason || '',
          surprised: (opts && opts.ambush) ? 'party' : null });   // 2026-10-20 用户第 14 条：突袭（队伍第一回合跳过）
      }, 900);
    } catch (e) {
      pendingBattleStart = false; pendingBattleTimer = null;
      appendSys('⚠ 遭遇「' + esc(enc.label) + '」触发失败（已复位，不影响后续）：' + esc((e && e.message) || String(e)), 'warn');
    }
  }
  /** 触发 NPC 战斗（DM 引用 npcIds——档案 NPC combat 字段加载参战者） */
  /** 2026-10-02 用户第 18 项（真机：「如果连续的战斗被拒绝，这一点应该告诉 DM 上一场战斗没触发，以及为什么没触发」）：
      把"被系统拦下的开战"记进会话，**下一轮合并请求**里告诉 DM（附原因），说完即清（见 DM 提示词那段）。
      不告诉的话 DM 会以为这仗已经打过了，叙事接着写"你们刚打完"——前后矛盾。 */
  function noteSkippedBattle(what, why) {
    const s = OD.session.get();
    if (!s) return;
    if (!Array.isArray(s.dmBattleNotes)) s.dmBattleNotes = [];
    s.dmBattleNotes.push({ what: String(what || '一场战斗').slice(0, 80), why: String(why || '').slice(0, 80) });
    if (s.dmBattleNotes.length > 5) s.dmBattleNotes = s.dmBattleNotes.slice(-5);
  }
  /** 遭遇 id → 人话标签（告诉 DM 用；查不到就退回 id）。2026-10-19：非剧情遭遇也要查得到。 */
  function encounterLabelOf(id) {
    try {
      const s = OD.session.get();
      const camp = OD.store.findCampaign(s && s.campaignId);
      const e = ((camp && camp.encounters) || []).find(x => x && x.id === id) ||
        (OD.ambientEncounters ? (OD.ambientEncounters(s, camp) || []).find(x => x && x.id === id) : null);
      return (e && e.label) || id;
    } catch (e) { return id; }
  }
  /** 2026-10-02 用户第 16 条：把"骚动"当场落到**具体的**在场 NPC 头上。
      规则在 OD.raiseAlarm（data.js，唯一真源）；这里负责**写世界日志（态度变化带原因）+ 让玩家看见 + 同步客机**。
      口径（用户拍板）：不做逃跑、商人保持开放；参战者必须传进 exclude（他们另有一套战后结算）。 */
  function raiseAlarm(kind, opts) {
    const s = OD.session.get();
    if (!s || !OD.raiseAlarm || mpIsGuest()) return null;   // 客机只读镜像（写了下一次快照就被盖掉）
    const r = OD.raiseAlarm(s, Object.assign({ kind: kind }, opts || {}));
    if (!r || !r.hits || !r.hits.length) return r;
    const cn = r.cn || '骚动';
    r.hits.forEach(h => logEvent('attitude', h.id, h.from, h.to, {
      targetName: h.name, cause: cn + (r.note ? '——' + r.note : '——在场的人都看见了')
    }));
    const txt = '👁 ' + cn + '：' + r.hits.map(h => h.name + '（态度 ' + h.from + '→' + h.to + '）').join('、') +
      ' 记住了这件事' + (r.skipped ? '；另有 ' + r.skipped + ' 人没被记录（一次骚动最多影响 ' + (OD.ALARM_MAX || 6) + ' 人）' : '');
    appendSys(txt, 'warn');
    if (mpIsHost()) OD.net.broadcastToRoom('msg.sys', { text: txt, kind: 'warn' });
    if (OD.panelGame && OD.panelGame.consoleLog) {
      OD.panelGame.consoleLog('👁 骚动[' + r.kind + '] ' + cn + '：' + r.hits.length + ' 人态度变化' + (r.skipped ? '，' + r.skipped + ' 人被跳过' : ''), false);
    }
    if (OD.panelGame && OD.panelGame.renderSide) OD.panelGame.renderSide();
    return r;
  }
  function triggerNpcCombat(npcIds, reason, ambush) {
    const s = OD.session.get();
    /* `gr175`：**选边方案**（卷入判定）——敌人 = 被点名者 + 同阵营/有交情/讨厌玩家的；
       盟友 = 好感 ≥60 且与对方无交情的中立者（以 AI 队友身份加入玩家方）。 */
    /* ⚠ 2026-09-29 `gr175` 真机事故：卷入判定原来遍历**全档 NPC** ⇒ 110 人（含别的区域的曼松/伊尔明斯特）
       一起进战斗。现在**只考虑当前区域在场的人**（唯一真源 `OD.npcsInRegion`，与左侧「附近 NPC」同一口径），
       并把在场名单显式传进去（`battleSidePlan` 是 fail-closed：不传名单 = 只算被点名者）。 */
    /* gr178：**战斗用严口径**（`{strict:true}`）——没归属又不在任何名册的人（DM 新造/别的区域）不许参战。 */
    const hereIds = OD.npcsInRegion(s, OD.store.findCampaign(s.campaignId), s.regionId, { strict: true }).map(n => n && n.id).filter(Boolean);
    const hereSet = new Set(hereIds);
    /* gr178 真机：「打完之后 DM 马上安排了其他区域的 NPC 进战斗」（一口气 14 人）——**DM 点名的 id 也必须限在当前区域**，
       不在场的直接丢掉并写出来（否则 LLM 一句话就能把全城拉进来）。 */
    const asked = (npcIds || []).map(String);
    npcIds = asked.filter(id => hereSet.has(id));
    let droppedIds = asked.filter(id => !hereSet.has(id));
    /* 2026-10-20 用户第 13 条（真机：「剧情前进很多，队伍还到处乱窜，结果内容里的单位默认还在之前的地方，
       触发不了战斗」）——**点名即到场**（限 3 人，且只让"已经解锁过的区域"里的人赶过来）：
       把 DM 点名、但归属在别的区域的 NPC 挪到当前区域（写 region + 并进 s.npcs + 世界日志「他们赶到了」），
       然后按同一个在场名单参战。这样既不会退回"LLM 一句话拉全城"（仍然只认 DM 点名的 id，
       且有 3 人上限 / 只能从去过的地方来），也不会再出现「剧情都到这儿了，人却还锁在上一个区」。
       ⚠ 闸门保留：没点名的人、没解锁区域的人、已死/已倒地的人一律不搬。 */
    const movedHere = [];
    if (droppedIds.length) {
      const camp0 = OD.store.findCampaign(s.campaignId);
      const pool0 = (s.npcs || []).concat(OD.allNpcs(s, camp0) || []);
      const unlocked0 = new Set(s.unlockedRegions || []);
      droppedIds.slice(0, 3).forEach(id => {
        const n = pool0.find(x => x && x.id === id);
        if (!n || n.status === 'dead' || n.status === 'down') return;
        if (n.monster || n.beast) return;                    // 怪物/野兽不享受"追上来"（它们不是人）
        const home = n.region || '';
        if (home && home !== s.regionId && !unlocked0.has(home)) return;   // 没去过的地方：不凭空传送
        n.region = s.regionId;
        n.status = 'active';
        if (!(s.npcs || []).some(x => x && x.id === id)) (s.npcs = s.npcs || []).push(n);
        hereSet.add(id); hereIds.push(id); npcIds.push(id); movedHere.push(n.name);
      });
      droppedIds = asked.filter(id => !hereSet.has(id) && npcIds.indexOf(id) < 0);
      if (movedHere.length) {
        appendSys('🏃 ' + movedHere.map(esc).join('、') + ' 赶到了现场（DM 点名 → 自动到场参战）', 'warn');
      }
      if (droppedIds.length && OD.panelGame && OD.panelGame.consoleLog) {
        OD.panelGame.consoleLog('⛔ DM 想拉进战斗的人不在当前区域（已丢弃）：' + droppedIds.join(',') +
          ' —— 只允许与**同区域在场**的 NPC 战斗；可先让他们"赶到现场"（限已解锁区域 / 最多 3 人）', true);
      }
    }
    if (!npcIds.length) { appendSys('⚠ NPC 战斗触发失败：DM 点名的人都不在当前区域（只能与同区域的 NPC 战斗；已解锁区域的人会自动赶来，最多 3 人）', 'warn'); return; }
    const plan = OD.battleSidePlan(npcIds, s, hereIds);
    const okSide = x => x.status !== 'dead' && x.status !== 'down';
    const npcs = plan.enemies.filter(okSide);
    const npcAllies = plan.allies.filter(okSide);
    /* 2026-10-02 用户第 19 项：失败原因要说清楚（原来一律"参战者均不在场"，倒地/已死的人被误报成"不在场"）。 */
    // 2026-10-02 用户第 16 条①：**战斗开打**本身就是一场骚动（旁观者皱眉）——参战者除外
    raiseAlarm('combat', { exclude: npcIds, note: '街上打起来了' });
    if (!npcs.length) {
      const na = (plan.notActive || []).map(x => x.name + '（' + (x.status === 'down' ? '已倒地 · 非致命打晕' : '已死亡') + '）');
      appendSys(na.length
        ? '⚠ NPC 战斗触发失败：' + na.join('、') + '——**倒下的人不会被拉进战斗**（想处置用【处决】，想让他参战先治疗/复活）'
        : '⚠ NPC 战斗触发失败：参战者均不在场', 'warn');
      return;
    }
    const units = npcs.map(x => {
      const hp = npcHp(x);
      return {
        id: 'npc-' + x.id, name: x.name, avatar: x.avatar || '🧍', isPlayer: false,
        maxHp: npcMaxHp(x), hp, ac: x.ac || 10, attackBonus: x.attackBonus || 2,   // gr181：上限 ≠ 当前血
        damageDice: x.damageDice || '1d6', damageBonus: x.damageBonus || 0,
        dex: x.dex || 10, size: x.size || 'Medium',
        /* 2026-09-29 `gr170` 用户真机：「实际战斗只看到敏捷有调整值，其余属性都是 10」——
           根因：这两处把 NPC 转成战斗单位时**只传了 dex**。`toCombatant` 是读 `u.str/u.con/u.int/u.wis/u.cha`
           （缺了才回退 `u.attributes`）⇒ 六项都传上，战斗调查面板才有真数值。 */
        str: x.str, con: x.con, int: x.int, wis: x.wis, cha: x.cha, attributes: x.attributes || undefined,
        /* `gr172`：CR **按等级**（施法者 +1）——原来按等级/2 会低估，完整职业特性后 XP 也偏低。 */
        cr: x.cr != null ? x.cr : OD.crOfLevel(x.level || 1, { caster: OD.npcIsCaster(x.cls) }),
        // 2026-08-31 用户：NPC 战斗技能生效——职业/法术书/专长/子职业传参 → buildSkills 挂接
        // （法术 = ensureNpcCombat 按职业+等级生成的结构化法术书；castFree = 施法不耗法术位，与怪物施法一致）
        cls: x.cls || '', spells: x.spells || null, level: x.level || 1,
        feats: x.feats || [], subclass: x.subclass || '',
        // 2026-08-31 修：castFree 按"有任意环级法术"判定（原要求戏法非空——圣武士/游侠职业表无戏法
        // 只有环级法术 → castFree=false → 法术被法术位门控拒绝，这类 NPC 永远普攻）
        castFree: !!(x.spells && (x.spells.cantrips || []).length) || !!(x.spells && Object.keys(x.spells).some(k => k !== 'cantrips' && (x.spells[k] || []).length)),
        // 2026-08-31 修：NPC 物品栏（含卷轴）传参——buildEnemies 扫 scroll-* 挂卷轴技能
        // （原缺此字段 → 卷轴挂接死代码，物品栏卷轴永远进不了战斗）
        inventory: x.inventory || [],
        /* ② 2026-09-29 `gr173`：这条路径此前**没有装备/种族/兼职/环位**（另一条有）——补齐，
           并盖上 `person`（非致命开关的判据：人形 NPC 会被打晕，怪物/召唤物照常死）。 */
        equipment: x.equipment || null, ranged: !!x.ranged,
        race: x.race || '', subrace: x.subrace || '', classes: x.classes || null,
        spellSlots: x.spellSlots || null, spellSlotMax: x.spellSlotMax || null, pact: !!x.pact,
        person: !(x.monster || x.beast)
      };
    });
    npcs.forEach(x => { x.status = 'fighting'; });
    npcAllies.forEach(x => { x.status = 'fighting'; });
    const allyUnits = npcAllies.map(npcAllyUnit);
    appendSys('⚔ 触发 NPC 战斗：' + npcs.map(x => x.name).join('、') + ' 拔出了武器！' +
      (npcAllies.length ? '（AI 盟友：' + npcAllies.map(x => x.name).join('、') + ' 站在你们这边）' : ''), 'warn');
    if (OD.panelGame && OD.panelGame.consoleLog) {
      Object.keys(plan.why).forEach(id => OD.panelGame.consoleLog('⚔ 卷入判定 ' + id + '：' + plan.why[id], true));
      if (plan.skipped.length) OD.panelGame.consoleLog('⚠ 卷入人数超过上限 ' + OD.BATTLE_JOIN_MAX + '，这些人在旁边看着没进战斗：' + plan.skipped.join(','), true);
    }
    mpBattleStart('⚔ NPC 战斗：' + npcs.map(x => x.name).join('、') + ' 拔出了武器！' +
      (reason ? '｜' + String(reason).replace(/\s+/g, ' ').slice(0, 60) : ''));
    const script = OD.findScript(s.script);
    try { if (OD.prefetchMonsters) OD.prefetchMonsters(units.map(x => x.type)); } catch (e) {}
    OD.battle.start({ party: s.party.concat(allyUnits), enemies: [{ units }], scene: currentScene(), mode: s.mode, intro: reason || '',
      surprised: ambush ? 'party' : null });   // 2026-10-20 用户第 14 条：被 NPC 突袭
  }

  /** 2026-09-26（gr156）**唯一真源**：整句是否形如「控制台接受的指令」——是 ⇒ 返回该指令的注册条目，否则 null。
      ⚠ 控制台 `consoleExec` 的「已知指令」判定与聊天框的误发拦截**共用这一份**：
        以后往 `CHEAT_CMDS` 加指令（或加新的动态指令前缀）两边**同时**生效——
        「各写一份判定」正是「漏拦某个指令」的根源（用户要求：**控制台能敲的都要拦**）。
      容忍：前导 `/` 或 `~`（`/end`、`~cheat 1`）、指令名大小写（`CHEAT 1`）、`newworld` 的 `;` 字段语法。 */
  function consoleCmdOf(text) {
    let raw = String(text == null ? '' : text).trim();
    if (!raw) return null;
    raw = raw.replace(/^[\/~＝=]+/, '').trim();
    if (/^comfy\b/i.test(raw)) return CHEAT_CMDS[0] || { cmd: 'comfy', desc: 'ComfyUI 状态' };
    if (/^newworld\b/i.test(raw)) {   // newworld 吃 `;` 分隔字段，走不了通用正则（与 handleCheatCmd 同口径）
      return CHEAT_CMDS.find(c => c.cmd === 'newworld') || { cmd: 'newworld', param: '<类型> …', desc: '运行时创作通道' };
    }
    const m = raw.match(CHEAT_CMD_RE);
    if (!m) return null;
    const cmd = m[1].toLowerCase();   // 容忍 `CHEAT 1` 这种大小写（控制台侧同样放宽，见 handleCheatCmd）
    /* 2026-10-10 片 5：**只有 ability 吃第 4 个参数**（`ability add 角色名 能力 次数`）。
       其余指令 3 个参数就够 —— 不这么收口的话，"gold and silver coins" 这类**四词英文句子**
       会被当成指令拦下、聊天发不出去（参数上限放宽带来的副作用，必须在这里堵住）。 */
    if (m[5] && cmd !== 'ability') return null;
    const hit = CHEAT_CMDS.find(c => c.cmd === cmd);
    if (hit) return hit;
    if (/^fight_[1-9]$/.test(cmd)) return { cmd: cmd, param: '', desc: '旧格式遭遇骰（等价于 fight ' + cmd.slice(6) + '）' };
    return null;
  }

  /* ---------------- 发送与阶段暂存（2026-08-26 阶段合并式 API） ----------------
     普通消息 → 暂存（本轮统一回复，不即时触发 DM）；作弊指令 → 即时执行 + 登记事件（DM 可见） */
  function send() {
    const input = $('chatText');
    const text = input.value.trim();
    // 点选项时挂上的两样东西：**无论下面走哪条路径都就地消费掉**（否则残渣会搭上后面某条无关的消息）
    const stashed = { pick: pendingPick, take: pendingTake, give: pendingGive };
    pendingPick = null; pendingTake = null; pendingGive = null;
    if (!text || typing || input.disabled) return;
    if (mpGenerating) { OD.ui.toast('⏳ 冒险档案生成中，请稍候…', 'warn'); return; }   // 2026-08-28 生成锁
    /* 2026-09-26（gr156）用户真机踩坑：把控制台指令 `enc 侧2` **误发进聊天框** ⇒ DM 把「侧2」当成剧情，
       凭空造了一个「侧2：井中涌出的死物（狮鹫×1）」遭遇并开战——一次误发把整局污染了。
       这里挡一下：整句形如**控制台接受的任何指令**时不发给 DM（不消耗输入框内容，方便切到控制台粘贴），
       并把该指令的**用法**一并提示出来（提示文案取自同一条注册项，不会再出现「拦了但没说怎么用」）。 */
    const cmdHit = consoleCmdOf(text);
    if (cmdHit) {
      appendSys('⚠ 「' + esc(text) + '」看起来是**控制台指令**：' + esc(cmdHit.cmd) +
        (cmdHit.param ? ' ' + esc(cmdHit.param) : '') + '　' + esc(cmdHit.desc || '') +
        '<br>没有发给 DM。按 <b>~</b> 打开控制台输入（聊天框只发剧情消息）。', 'warn');
      return;
    }
    input.value = '';
    // 2026-09-12：这一句若来自"点建议选项"，把 pick 一并登记（DM 据此知道玩家选了什么；
    // 也是"允许 DM 要检定"的凭据——见 llmDmResponse 的检定闸门）
    const pick = (stashed.pick && stashed.pick.text && text.indexOf(stashed.pick.text) !== -1) ? stashed.pick : null;
    if (mpIsGuest()) {
      // 客机：乐观显示 + 事件广播给房主（房主收敛后 DM 回复广播回来）；聊天框纯消息——指令在房主控制台（~）
      // 2026-08-30：消息带本地 evtId（撤回关联——房主按 id 从合并列表剔除）
      // 2026-09-14：evtId 加 'g' 前缀——房主自己的 id 是 m*，两边计数器各从 1 起会**撞号**
      // （撞了按 id 撤回会误删房主那条、退款也会退错条目），前缀一劳永逸。
      const evtId = 'g' + nextMsgId();
      // 2026-09-14：pick / take **随消息一并送房主**——pick 进合并事件（DM 检定闸门认）；take 由房主
      // 在权威会话上扣（客机本地不记账，见 handleGuestEvent）；撤回时房主按同一 evtId 原样退回。
      pushMsg('player', text, OD.net.me.name, evtId);
      OD.net.sendToHost('player.event', { type: 'dm-msg', text, player: OD.net.me.name, id: evtId,
        pick: pick, take: stashed.take, give: stashed.give });
      return evtId;   // 2026-09-12：返回 id 供"撤回→选项放回"用
    }
    // 世界知识扫描（线索解锁即时反馈——系统机制，不属 DM 反应）；指令不再从聊天框解析（2026-08-29 控制台 ~ 独立）
    unlockFrom(text);
    const evt = stageAdd({ type: 'dm-msg', text, player: mpSelfName() || undefined, id: nextMsgId(), pick });   // 2026-08-29全阻塞：房主消息也阻塞；08-30 带撤回 id
    pushMsg('player', text, mpSelfName(), evt && evt.id);   // 2026-08-27 微信式：玩家消息立即显示在主聊天区；08-30 房主消息标注主机名
    // 客机消息流互见（撤回 id 同步）
    if (mpIsHost()) OD.net.broadcastToRoom('msg.player', { text, from: OD.net.me.name, evtId: evt && evt.id });
    return evt && evt.id;   // 2026-09-12：返回 id 供"撤回→选项放回"用
  }

  /* 世界知识扫描 + 日志 */
  /** 显式揭示（2026-09-11 阶段五）：按 id 解锁词条——**经过校验的写入通道**
      （scanWorldbook 是"散文撞关键词"的兜底通道；这条是 DM 明说"我要揭这条"的正路）
      id 必须 ∈ 档案词条，悬空引用直接丢弃（LLM 不产数据，只引用） */
  function unlockByIds(ids) {
    const s = OD.session.get();
    if (!s || !Array.isArray(ids) || !ids.length) return [];
    const entries = OD.allEntries(s, OD.findScript(s.script), OD.findWorldbook(s.worldbook));   // 含运行时新建
    const unlockedSet = s.unlockedEntries || (s.unlockedEntries = []);
    /* 2026-09-25 章节/季节门控：DM 显式 `reveals` 也要过闸——
       否则"提示词里写别提前给线索"就只是一句请求（用户吐槽的正是"在提示词层面告诉 LLM"）。
       被拦下的线索**记名回报**（玩家/日志能看到"这条线索属于后面的章节"），不是静默丢弃。 */
    const chNow = OD.sessionChapter(s), seNow = OD.sessionSeason(s);
    const queue = ids.slice();
    const out = [], blocked = [];
    while (queue.length) {
      const id = queue.shift();
      if (unlockedSet.indexOf(id) !== -1) continue;
      const e = entries.find(x => x.id === id);
      if (!e) continue;   // 悬空引用 → 丢弃
      if (!OD.entryGate(e, chNow, seNow)) {
        if (blocked.indexOf(e.name) === -1) blocked.push(e.name + '（第 ' + ((e.chapters || [])[0] || '?') + ' 章）');
        continue;
      }
      unlockedSet.push(id);
      out.push(e);
      (e.forceWith || []).forEach(fid => { if (unlockedSet.indexOf(fid) === -1) queue.push(fid); });   // 连带闭合
    }
    if (blocked.length) {
      appendSys('⏳ 这几条线索属于后面的章节，本章还不能给：' + blocked.join('、') +
        '（推进到对应章节后 DM 才能揭示）', 'warn');
    }
    out.forEach(e => {
      logEvent('unlock', e.id, 'locked', 'unlocked', { targetName: e.name, cause: lastCause || '叙事中揭示了相关线索' });
      appendSys('获得线索：' + e.name + (e.tags && e.tags.includes('clue') ? ' 🔑' : ''), 'clue');
    });
    if (out.length) renderSide();
    return out;
  }
  /** 散文扫描解锁（兜底通道——保留：玩家聊天提到关键词即解锁是正反馈机制，不是漏洞） */
  function unlockFrom(text) {
    const unlocked = OD.session.scanWorldbook(text);
    unlocked.forEach(e => {
      const s0 = OD.session.get();
      if (s0) (s0.entryAt = s0.entryAt || {})[e.id] = s0.turn || 0;
      logEvent('unlock', e.id, 'locked', 'unlocked', { targetName: e.name, cause: lastCause || '叙事中提及了相关线索' });   // 2026-09-11 世界日志
      appendSys('获得线索：' + e.name + (e.tags && e.tags.includes('clue') ? ' 🔑' : ''), 'clue');
    });
    if (unlocked.length) renderSide();
  }

  /* 战斗触发（LLM 模式）：二次请求协议可视化 → 战斗
     2026-08-26 全局冒险等级：快捷列表按区域等级（level + difficulty）过滤 CR——LLM 描述场景的强度约束 */
  function triggerBattle() {
    const s = OD.session.get();
    s.battleCount++;
    const script = OD.findScript(s.script);
    const pool = script && script.llm && script.llm.pool;
    const region = OD.regionLevel(script);
    const list = OD.queryMonsters({ level: region, pool });
    // 2026-08-24 用户：快捷列表不批量显示在系统消息里（397 类太长）——只报数量与抽样
    appendSys('【数据请求】遭遇环境：' + (script ? script.name : '路上') + ' · 区域等级 Lv' + region +
      '（CR ' + OD.LEVEL_BANDS.crMin(region) + '~' + OD.LEVEL_BANDS.crMax(region) + '）→ 快捷列表（库∩池∩等级）共 ' +
      list.length + ' 类（如 ' + list.slice(0, 3).map(x => x.split('|')[0]).join('、') + '…）', '');
    appendSys('【数据请求】LLM 挑选 → 校验 id → 查库 → 生成敌方单位…', '');
    // 简化：按剧本默认敌人 + 随机补 1 类（演示挑选效果；补怪按区域等级过滤 CR）
    let specs = (script && script.scene.defaultEnemies) ? script.scene.defaultEnemies.slice()
      : [{ type: '地精', count: 1 }, { type: '地精弓箭手', count: 1 }, { type: '地精施法者', count: 1 }, { type: '半食人魔', count: 1 }];   // 兜底含体型测试单位
    if (s.battleCount > 1) {
      const extras = OD.queryMonsters({ level: region, pool, limit: 50 })
        .map(line => line.split('|')[0]).map(name => OD.findMonster(name)).filter(Boolean);
      const m = extras[Math.floor(Math.random() * extras.length)];
      if (m) specs.push({ type: m.name, count: Math.min(2, 1 + Math.floor(Math.random() * 2)) });   // 池空守卫
    }
    appendSys('✓ 校验通过 → ' + specs.map(e => e.type + '×' + e.count).join('、') + ' → 掷先攻 → 战斗开始', '');
    mpBattleStart('⚔ 遭遇：' + specs.map(e => e.type + '×' + e.count).join('、'));
    setTimeout(() => OD.battle.start({
      party: s.party, enemies: specs, scene: currentScene(),
      mode: 'llm'
    }), 900);
  }

  /* ---------------- 战斗结算回传 ---------------- */
  /** 2026-10-02 用户第 25 项（真机：「这里正常有一个观察者眼魔的战斗，我们也正常遭遇了，也把观察者眼魔干掉了，
      但是这场遭遇解决后，没有顺带打开通往克萨瑟斯行会藏身地的路」）：
      **战斗结束后扫一遍所有区域闸门**——谁的解锁条件刚刚被满足（战斗/击杀/物品/线索都算），就把它写进
      `s.unlockedRegions` 并当场说一声。原来只有"压根没写 unlockType"的区域才算通：条件满足了也不落库、
      区域图上仍显示锁着（`regionUnlockState` 是**现算**的，没人把它落到状态里）。
      用户还要求：「dm 冒险中口头判定可以解锁的区域也加上」⇒ DM 输出新增 `unlockRegions`（见 applyDmResponse）。 */
  function sweepRegionUnlocks(why) {
    const s = OD.session.get();
    if (!s || !s.campaignId) return [];
    const camp = OD.store.findCampaign(s.campaignId);
    const newly = [];
    OD.allRegions(s, camp).forEach(r => {
      if (!r || !r.id) return;
      if ((s.unlockedRegions || []).indexOf(r.id) !== -1) return;
      /* ⚠ **只处理"真的有锁"的区域**：没写 unlockType、也没有 gate 的区域在 regionUnlockState 里恒为
         「可去」（ok = true、reason 是空串）——不加这一条会把全图都塞进 unlockedRegions 并刷一屏播报。 */
      const gate = (OD.gateOf && OD.gateOf(r)) || { has: false };
      if (!gate.has && !r.unlockType) return;
      const st = regionUnlockState(r, s, camp);
      if (!st || !st.unlocked) return;
      s.unlockedRegions = s.unlockedRegions || [];
      s.unlockedRegions.push(r.id);
      newly.push(r.name || r.id);
    });
    if (newly.length) {
      logEvent('unlock', newly.join(','), null, null, { targetName: newly.join('、'), cause: why || '解锁条件满足' });
      const txt = '🔓 通往 ' + newly.map(esc).join('、') + ' 的路打开了——区域图里可以点【前往】';
      appendSys(txt, 'ok');
      if (mpIsHost()) OD.net.broadcastToRoom('msg.sys', { text: txt, kind: 'ok' });
      renderSide();
    }
    return newly;
  }
  function battleEnded(summary, opts) {
    opts = opts || {};
    const s = OD.session.get();
    pushMsg('dm', '（战斗结束）' + summary);   // 先回传战斗日志
    // 2026-08-27 用户：NPC 命运实时同步交 DM 判定（LLM 启用时跳过固定剔除/态度逻辑，worldDelta 决定；
    // 死亡商人搜刮保留——系统掉落机制）；无 LLM 时保留原固定结算
    const useLlm = OD.llm.enabled();
    /* 2026-09-30 `gr186` 用户：「连续对话进战斗」体验极差——战斗刚结束的合并请求里，DM 读到战报就认为
       "玩家在惹事，该有更多人来制裁"，于是**立刻**加载下一场。⇒ 打完一场就立标志，**紧接着那一轮**不许 DM 开战，
       那一轮一过自动解除（= 打完 → 过一会和 → 再触发战斗）。玩家自己点的 ⚔ / 区域图 / 任务面板不受影响。 */
    if (!opts.skipDm) s.dmBattleBlock = true;
    /* 2026-09-30 `gr185` 用户真机：同一段合并文本自相矛盾——上面刚写「❤ 存活：… ｜ 敌方 2 名（奥克赫姆·维兰、埃德蒙·维尔）」，
       末尾却写「参战 NPC：（无 NPC 参战）」。真根因 = 参战名单**在结算之后**才按 `status === 'fighting'` 统计，
       而 `settleNpcBattle` 恰恰把每个 fighting 改成 dead/down/active ⇒ 恒为空（`npcFate` 成了死代码）。
       ⚠ 别和 `applyDmResponse` 里那段注释搞混：那里修的是「fighting 被同轮复位」，是另一条路。
       ⇒ 结算**之前**快照参战名单（对象引用即可，名字不变；生死/HP 结算后再按 core 查）。 */
    const npcFighters = (s.npcs || []).filter(x => x && x.status === 'fighting').slice();
    settleNpcBattle(useLlm);
    /* 2026-10-02 用户第 21 项：把**休息类资源**的剩余次数写回会话角色（否则下一场战斗又回满 =
       「进一次战斗就能再放一次动作如潮」）。短休/长休由 RestRules 回满（写回后会话里那份也跟着满）。 */
    try {
      const cs = (OD.battle && OD.battle.getCore && OD.battle.getCore()) || null;
      if (cs) cs.combatants.filter(c => c.isPlayer && c.asMax).forEach(c => {
        const p = (s.party || []).find(x => x && (x.name === c.name || x.id === c.id));
        if (p) p.asLeft = Math.max(0, Math.round(c.asLeft || 0));
      });
    } catch (e) { /* 同步失败不影响结算 */ }
    // 2026-08-31 修：lastEncounterId 生命周期——**本场战斗结束即清**（原从不清理：之后任何战斗胜利都
    // 把旧遭遇记入 clearedEncounters，区域解锁被无关胜利错误满足）。胜利记入、失败清空（可再战）
    const encId = s.lastEncounterId;
    s.lastEncounterId = null;
    /* 2026-10-19 用户：**非剧情遭遇**（id 前缀 `amb-`）打完**不算通关**——
       不进 `clearedEncounters`（所以不会满足区域 `unlockType:'battle'`、不会让任务步骤打勾），
       也不写「击败了预设遭遇」的 quest 日志。它是街头插曲，不是剧情进度。 */
    const encAmb = !!(encId && OD.isAmbientEncounterId(encId));
    // 2026-08-24：队伍全灭 → 冒险终结——无战利品/经验/解锁，弹提示框返回主菜单（死亡后不能再继续冒险）
    // 2026-08-30 用户：删「取消」按钮（不可取消）；确认后直接关闭联机房间（leaveRoom → 服务端广播 room.closed → 全员回主菜单）
    // 2026-08-31 修：判定改结构化 opts.playersWon（原匹配摘要字符串「全军覆没」——finish 实际输出「队伍全灭」，
    // 永不命中 → TPK 后照发奖励、DM 继续、房间不关——整条全灭链路失效）
    /* 2026-10-14 用户第 2 条：**撤退不是全灭**——`escaped` 旁路掉 TPK 弹框（否则逃跑一次就被判「冒险终结」）。 */
    if (opts.playersWon === false && !opts.escaped) {
      setTimeout(() => {
        OD.ui.confirmDlg('☠ 冒险终结',
          '队伍全灭，冒险在此终结。\n（返回主菜单后可重新开始；死亡角色无法继续冒险）',
          () => {
            if (mpActive() && OD.net && OD.net.leaveRoom) OD.net.leaveRoom();   // 多人：关房（客机收 room.closed 回主菜单）
            OD.router.show('main');
          }, '返回主菜单', true);
      }, 500);
      renderSide();
      if (mpIsHost()) { OD.net.broadcastToRoom('battle.end', { summary }); broadcastSnapshot(); }
      return;
    }
    // 2026-08-30 区域解锁：battle 条件——预设遭遇胜利记入 clearedEncounters（失败不记，可再战）
    // 2026-10-14：**撤退不算通关**（用户第 2 条）——逃了这场遭遇还得再打。
    // 2026-10-19：**非剧情遭遇不算通关**（见上方 encAmb）——打赢街头冲突不该推进剧情/开路。
    if (!opts.escaped && encId && !encAmb && !(s.clearedEncounters || []).includes(encId)) {
      s.clearedEncounters = s.clearedEncounters || [];
      s.clearedEncounters.push(encId);
      // 2026-09-11 世界日志：预设遭遇通关（任务进度的可观测来源——DM 上下文注入用）
      const camp = OD.store.findCampaign(s.campaignId);
      const enc = camp && (camp.encounters || []).find(e => e.id === encId);
      logEvent('quest', encId, 'pending', 'cleared', { targetName: (enc && enc.label) || encId, cause: '队伍击败了预设遭遇' });
    }
    if (encAmb && !opts.escaped) {
      appendSys('🎲 非剧情遭遇结束——这一场**不推进剧情、不解锁区域、不计入任务**（只是这一路的插曲）。', '');
    }
    /* 2026-10-02 用户第 25 项：遭遇清空后**顺带打开**引用它的区域（以及任何条件刚刚满足的区域） */
    sweepRegionUnlocks(encAmb ? '战斗胜利' : (encId ? '击败了预设遭遇' : '战斗胜利'));
    /* 战利品：d12 查表（按怪物 CR）——2026-09-30 `gr188`（用户 H1）**不再直接入队背包**，
       而是留在**怪物尸体**上，玩家到右侧【地面】搜刮（"打完捡尸"闭环）。
       ⚠ 掷骰顺序照旧（先所有 loot 再所有 gold）——项目对骰序平移极敏感（见 battle-flow 顶部）。
       尸体同时解决 H3：龙/夺心魔的尸体 = `status:'dead'` 的 NPC，复生/死者交谈走同一套。 */
    // 2026-09-12 修：`s.enemies` 在**客机镜像**里不存在（mpApplySnapshot 的白名单没带这个字段），
    // 泄漏的"战斗结束"定时器一旦落在镜像会话上就 `undefined.forEach` 崩掉整个进程（gr9 全量实测崩在这）。
    const lootByType = {};
    (s.enemies || []).forEach(e => {
      if (!e.type) return;
      const m = OD.findMonster(e.type);
      if (!m) return;
      const arr = lootByType[e.type] = lootByType[e.type] || { m: m, items: [] };
      for (let i = 0; i < e.count; i++) {
        const table = OD.LOOT_TABLE[m.cr] || OD.LOOT_TABLE['1/8'];
        const roll = 1 + Math.floor(Math.random() * 12);
        arr.items.push(table[Math.min(11, Math.max(0, roll - 1))]);
      }
    });
    const goldByType = {};
    (s.enemies || []).forEach(e => {
      if (!e.type) return;
      goldByType[e.type] = (goldByType[e.type] || 0) + e.count * (2 + Math.floor(Math.random() * 12));
    });
    /* 2026-10-14 用户第 2 条：**撤退不在战场上留可搜刮的尸体**（逃了就没战利品——与 finish 的 rollLoot 守卫同口径）。
       ⚠ 上面的 lootByType/goldByType 掷骰照旧跑（骰序与改前一致，别动）。 */
    const corpseNotes = [];
    (opts.escaped ? [] : Object.keys(lootByType)).forEach(type => {
      const m = lootByType[type].m;
      /* 幂等：同一场战斗只留一具（battleEnded 在某些竞态/重放下可能跑两次——别把尸体刷一地）。 */
      if ((s.npcs || []).some(n => n && n._lootBattle === s.battleCount && n.monster === (m.id || m.name))) return;
      const corpse = spawnMonsterCorpse(s, m, lootByType[type].items.slice(), goldByType[type] || 0);
      const st = OD.stackList(corpse.inventory || []);
      corpseNotes.push(corpse.name + (st.length ? '（' + st.map(x => ((OD.findItem(x.id) || { name: x.id }).name) + (x.n > 1 ? '×' + x.n : '')).join('、') + '）' : '') +
        (corpse.gold ? ' +' + corpse.gold + 'gp' : ''));
    });
    if (corpseNotes.length) {
      appendSys('☠ 战场上留下 ' + corpseNotes.length + ' 具怪物尸体：' + corpseNotes.join('；') +
        '——打开右侧【地面】搜刮（也能对它们施放「死者交谈」）', '');
    }
    // 2026-08-29 经验值：队伍共享池——胜利按怪物 CR 官方表发放（NPC 战斗 units 无 type 不计）
    // 2026-10-14 用户第 2 条：**撤退不发经验**（逃了就是没打赢）。
    if (!opts.escaped) awardXp(s);
    // 2026-08-27 用户：战斗结束也要发送 API——战况总结进阶段 → 自动合并 → DM 决定如何继续剧情
    const core = OD.battle.getCore();
    const npcFate = npcFighters.map(x => {
      const u = core && core.combatants.find(c => c.id === 'npc-' + x.id);
      return x.name + (u ? (u.isDead ? '（死亡）' : '（存活，HP ' + Math.max(0, u.hp) + '）') : '');
    });
    // 2026-08-30 用户：战斗总结——战况日志放宽给 DM（原 100 字符截断 DM 看不到关键施法/击杀）
    // 2026-08-31 用户：end 作弊结束（opts.skipDm）→ 不登记阶段事件、不触发合并（掉落/XP/解锁照常，反复测试用）
    if (!opts.skipDm) {
      stageAdd({ type: 'battle', summary: summary.slice(0, 600),
        npcFate: npcFate.join('、') || '（无 NPC 参战）',
        party: s.party.map(p => p.name + '（HP ' + p.hp + '/' + p.maxHp + (p.isDown ? '，倒地' : '') + '）').join('、') });
      resolveStageForce();   // 2026-09-02（用户竞态 A）：战斗结束插队——合并飞行中也强制重发（abort 旧请求 + 事件合成）
    }
    if (mpIsHost()) { OD.net.broadcastToRoom('battle.end', { summary }); broadcastSnapshot(); }   // 客机收战况 + 快照
    renderSide();
  }

  /** 2026-08-29 经验值发放（战斗胜利路径调用）：队伍共享池累计 + 系统消息 + 可升级提示 */
  function awardXp(s) {
    const xpGain = OD.battleXp(s.enemies);
    if (xpGain <= 0) return;   // 2026-08-30：NPC 直接单位（units）也按 cr 结算（fightNpc 已补 cr）
    OD.session.addXp(s, xpGain);
    const xpLv = OD.levelFromXp(s.xp);
    const nextNeed = OD.XP_TABLE[xpLv + 1];
    appendSys('【经验】战斗胜利：队伍获得 <b>' + xpGain + '</b> XP（累计 ' + s.xp +
      (nextNeed != null ? ' / 下一级需 ' + nextNeed : ' / 已满级') + '）', 'item');
    const partyLv = Math.max(1, ...s.party.map(p => p.level || 1));
    if (xpLv > partyLv) appendSys('⬆ 队伍经验已足够升级至 Lv' + xpLv + '——打开角色卡点「升级」！', 'item');
  }

  /* ---------------- 侧栏（左背包法术 / 右队伍世界知识） ---------------- */
  function renderTabs() {
    const bind = (id, tabs, cur, cb) => {
      const el = $(id);
      el.innerHTML = tabs.map(t =>
        '<div class="side-tab ' + (cur === t.id ? 'on' : '') + '" data-t="' + t.id + '">' + t.name + '</div>').join('');
      el.querySelectorAll('.side-tab').forEach(x => { x.onclick = () => { cb(x.dataset.t); }; });
    };
    // 2026-08-29 客机面板与房主一致（镜像 session + 复用渲染）——切 tab 走同一 renderAll
    bind('sideTabsL', LEFT_TABS, curL, t => { curL = t; renderAll(); });
    bind('sideTabsR', RIGHT_TABS, curR, t => { curR = t; renderAll(); });
  }
  function renderAll() { renderTabs(); renderLeft(); renderRight(); }   // 2026-08-22 修：重渲染 tab 高亮（此前点击后下标不移动）
  /** 区域 id → 名称（档案或客机镜像；供区域标识/NPC 卡显示） */
  function regionNameOf(rid) {
    if (!rid) return '—';
    const s = OD.session.get();
    const campaign = s && OD.store.findCampaign(s.campaignId);
    const regs = OD.allRegions(s, campaign);   // 2026-09-14：含运行时新建区域
    const r = regs.find(x => x.id === rid);
    return r ? r.name : rid;
  }
  /** 2026-08-30 区域机制：当前区域常驻标识（冒险界面头部——用户要求不能只靠交互/DM 判断位置） */
  function regionTag() {
    const s = OD.session.get();
    if (!s || !s.regionId) return '';
    const regs = OD.allRegions(s, OD.store.findCampaign(s.campaignId));   // 2026-09-14：含运行时新建区域
    const r = regs.find(x => x.id === s.regionId);
    return r ? ' · 📍' + r.name + '（Lv' + r.level + '）' : '';
  }
  function renderSide() {
    // 召唤物约定（2026-08-24）：生命值归 0 即消失并解除队伍（不可复活）——渲染前清理
    const s = OD.session.get();
    if (s && s.party.some(p => p.summoned && p.hp <= 0)) {
      s.party = s.party.filter(p => !(p.summoned && p.hp <= 0));
    }
    /* 2026-09-24 存量修补：**早期战斗外召唤的召唤物没有 `owner`** ⇒ 进战斗显示「等待 host」、自动开关也失效
       （用户真机）。这里按 `masterId` 从主人补一次（只补空的、不覆盖已有归属）。
       放在 renderHeaderInfo 之前：紧随其后的快照广播就能把补好的 owner 带给客机。 */
    if (s && s.party) {
      s.party.forEach(m => {
        if (!m.summoned || m.owner) return;
        const master = s.party.find(x => x.id === m.masterId);
        m.owner = (master && master.owner) || 'host';
      });
    }
    // 2026-08-30 常驻区域标识刷新（区域切换/快照后更新）；2026-09-14 收口到 renderHeaderInfo（与客机共用）
    renderHeaderInfo(s);
    renderAll();
    // 2026-09-12：交易面板跟随世界状态实时刷新（面板打开期间任何变更——DM 发放/他人交易/快照——两张表都跟着走）。
    // 原做法只在 doTrade 末尾重开一次，覆盖不到其它数据来源；#ovlBody 不在 DOM 里说明面板已关，自动失效。
    // ⚠ 所有弹层共用 id="ovlBody"（检定/偷窃/升级…全都叫这个），只检查"#ovlBody 在不在"会把交易内容
    // 画进别的弹层（2026-09-12 用户实测：检定请求面板里出现了整块交易面板）。
    // 用 openOverlay 打的归属标记判断"我还显示着吗"；不是交易面板就跳过。
    const _ob = document.getElementById('ovlBody');
    if (tradeDrawHook && _ob && /trade-panel/.test(_ob.__ovlCls || '')) {
      try { tradeDrawHook(); } catch (e) {}
    }
    renderBusy();   // 多人：房主侧玩家 busy 行（"玩家2 正在和 XXX 聊天"）
    /* 2026-09-23 区域连通图：世界侧状态一变（DM 带队切区域 / 客机快照到达 / 前进）就跟随刷新。
       `refreshIfOpen()` 在图没开着时是**空操作**（不建 DOM、不消耗随机），所以挂在这里是安全的。 */
    if (OD.regionMap && OD.regionMap.refreshIfOpen) { try { OD.regionMap.refreshIfOpen(); } catch (e) {} }
    // 2026-08-29 数据同步核心：房主任何状态变更 → 全量快照广播（客机镜像覆盖）——
    // 单人模式 mpIsHost()=false 零开销；客机不广播（防回环）
    if (mpIsHost()) broadcastSnapshot();
  }   // 兼容旧调用（battle.js 结算回传）

  /** 左栏：背包（点击弹操作：使用/装备/丢弃）/ 装备（角色独立 4 槽）/ 法术（正方形网格，悬浮信息走 body 浮层） */
  function renderLeft() {
    const s = OD.session.get();
    const box = $('sideContentL');
    box.innerHTML = '';
    if (curL === 'inventory') {
      if (!s.inventory.length) { box.innerHTML = '<div class="sq-empty">背包空空如也。<br><span style="font-size:11px">点击物品可 使用/装备/丢弃</span></div>'; return; }
      // 数量合并：同 id 多份（=多件，如开局 2 药水）合并为一个格子显示 ×N，金币本身即数量条目
      const counts = {};
      s.inventory.forEach(id => {
        const obj = id && typeof id === 'object';
        const it = OD.findItem(obj ? id.id : id);
        if (!it) return;
        const key = obj ? 'gold' : id;
        if (!counts[key]) counts[key] = { it, n: 0 };
        counts[key].n += obj ? id.n : 1;
      });
      // 2026-08-27 玩法层：任务物品标记（档案 questItems 预设——DM grants 发放后入背包）
      // 2026-08-29 客机：快照 campaignInfo.questItems 为 id 数组
      // 2026-09-15 补（"漏一处静默"的同类）：改走**合并读取器**——运行时新建的任务物品
      // （newWorld.questItems，id 绑真实物品库）也必须在标记集里，否则它进得了背包却不打 📜。
      const qiIds = new Set(OD.allQuestItems(s, OD.store.findCampaign(s.campaignId)).map(q => q.id));
      /* 2026-09-29 `gr170` 用户：「物品栏也一样这样改」⇒ 同样加名字 + 筛选框。 */
      box.innerHTML = '<div class="sq-filterbar"><input type="search" class="sq-filter" id="sqFilterItem" ' +
        'placeholder="🔍 搜物品名 / 描述…" value="' + esc(sqQuery.item || '') + '"></div>' +
        '<div class="sq-nohit" id="sqNoHitItem">没有匹配的物品</div>' +
        '<div class="sq-grid named">' + Object.values(counts).map(({ it, n }) => {
        const isGold = it.category === 'currency';
        // 2026-08-25 用户：稀有度五色（普通白/非普通绿/稀有蓝/非常稀有紫/传说金）
        const rc = it.rarity === '非普通' ? 'green' : it.rarity === '稀有' ? 'blue' :
          it.rarity === '非常稀有' ? 'purple' : it.rarity === '传说' ? 'gold' : '';
        const isQuest = qiIds.has(it.id);
        return '<div class="sq-cell' + (isGold ? '' : ' clickable') + (rc ? ' rc-' + rc : '') + '"' +
          (isGold ? '' : ' data-item="' + esc(it.id) + '"') +
          ' data-name="' + esc(it.name) + '" data-desc="' + esc(String(it.desc || '').slice(0, 80)) + '">' +
          '<span class="sq-emoji">' + itemIcon(it) + '</span>' + (n > 1 ? '<span class="sq-count">×' + n + '</span>' : '') +
          (isQuest ? '<span class="sq-quest" title="任务物品">📜</span>' : '') +
          /* gr170：物品名直接写在格子里（原来只在悬浮提示里） */
          '<span class="sq-name">' + esc(it.name) + (n > 1 ? ' ×' + n : '') + '</span>' +
          '<div class="sq-tip"><div class="st-n">' + esc(it.name) + (n > 1 ? ' ×' + n : '') +
          (isQuest ? ' <span class="tag-badge">任务物品</span>' : '') + '</div>' +
          '<div class="st-meta">' + (it.rarity ? esc(it.rarity) + ' · ' : '') + esc(it.cost || it.value) +
          (it.dice ? ' · ' + esc(it.dice) : '') +
          (it.category === 'armor' ? ' · AC ' + it.acBase : '') + '</div>' +
          '<div class="st-d">' + esc(it.desc) + '</div></div></div>';
      }).join('') + '</div>' +
        '<div class="sq-hint">点击物品：使用 / 装备（给谁） / 丢弃；💰 金币为数量记录；📜 任务物品</div>';
      box.querySelectorAll('[data-item]').forEach(cell => {
        cell.onclick = () => itemActions(OD.findItem(cell.dataset.item));
        /* gr170：物品名筛选框（就地过滤，不重画） */
        // 2026-08-25 用户：右键快捷丢弃——二级确认（面板含物品描述）
        cell.oncontextmenu = e => {
          e.preventDefault();
          const it = OD.findItem(cell.dataset.item);
          if (!it) return;
          OD.ui.confirmDlg('丢弃「' + esc(it.name) + '」',
            '<div class="sq-tip"><div class="st-n">' + esc(it.name) + '</div>' +
            '<div class="st-meta">' + esc([it.cost, it.dice, it.category === 'armor' ? 'AC ' + it.acBase : '', it.weight].filter(Boolean).join(' · ')) + '</div>' +
            '<div class="st-d">' + esc(it.desc || '无描述') + '</div></div>' +
            '<div style="margin-top:10px;color:var(--danger)">丢弃后从背包移除一份（不可恢复）。</div>',
            () => {
              if (mpIsGuest() && guestOp('drop', { itemId: it.id })) return;   // 2026-08-29 客机：转发房主
              dropItemById(it);
            }, '丢弃');
        };
      });
      bindSqFilter(box, 'sqFilterItem', 'item');   // gr170：物品名筛选框
    } else if (curL === 'equip') {
      // 装备槽：每个冒险角色独立（主手/副手/远程/护甲 + 2026-08-23 新槽：头/臂/足/手/项链/戒指×2/斗篷），点击卸下回背包；召唤物无装备（2026-08-22 用户）
      const SLOTS = [['main', '主手'], ['off', '副手'], ['ranged', '远程'], ['armor', '护甲'],
        ['head', '头盔'], ['arms', '护腕'], ['feet', '靴子'], ['hands', '手套'],
        ['neck', '项链'], ['ring1', '戒指①'], ['ring2', '戒指②'], ['cloak', '斗篷']];
      s.party.filter(p => !p.summoned).forEach(p => {
        const eq = p.equipment || {};
        box.innerHTML += '<div class="equip-card"><div class="eq-name">' + esc(p.avatar) + ' ' + esc(p.name) +
          '<span class="eq-ac">AC ' + p.ac + '</span></div>' +
          // 2026-08-25 用户：12 槽竖排改两列网格（CSS 级——回滚 = 删 .eq-grid 的 grid 属性）
          '<div class="eq-grid">' +
          /* 2026-10-02 用户第 15 项（真机：「装备界面不太方便，只能从背包中选择物品然后装备，
             而不是装备界面点击空栏，弹出所有能装备的装备」）⇒ **整行可点**：点它弹出"能装进这个槽的东西"。 */
          SLOTS.map(sl => {
            const it = eq[sl[0]] ? OD.findItem(eq[sl[0]]) : null;
            return '<div class="eq-row' + (it ? '' : ' eq-empty') + '" data-eqslot="' + sl[0] + '" data-p="' + p.order + '"' +
              ' title="' + (it ? '点击更换（背包里能装进这个槽的物品）' : '点击选择要装备的物品') + '">' +
              '<span class="eq-slot">' + sl[1] + '</span>' +
              '<span class="eq-item">' + (it ? esc(it.name) + (it.dice ? ' · ' + it.dice : '') : '（空 · 点击装备）') + '</span>' +
              (it ? '<button class="pvbtn" data-uneq="' + sl[0] + '" data-p="' + p.order + '">卸下</button>' : '') +
              '</div>';
          }).join('') + '</div></div>';
      });
      box.querySelectorAll('[data-uneq]').forEach(btn => {
        btn.onclick = e => {
          if (e && e.stopPropagation) e.stopPropagation();   // ⚠ 别冒泡到行上（否则"卸下"后又弹出选择器）
          unequipItem(s.party.find(x => x.order === +btn.dataset.p), btn.dataset.uneq);
        };
      });
      box.querySelectorAll('[data-eqslot]').forEach(row => {
        row.onclick = () => {
          const p = s.party.find(x => x.order === +row.dataset.p);
          const nm = (SLOTS.find(x => x[0] === row.dataset.eqslot) || [])[1] || row.dataset.eqslot;
          if (p) openEquipPicker(p, row.dataset.eqslot, nm);
        };
      });
      if (!s.party.length) box.innerHTML = '<div class="sq-empty">队伍为空。</div>';
    } else if (curL === 'spells') {
      // 2026-08-25 用户：tab 更名「法术」+ 每角色下拉折叠（默认收起——全部展开法术太多）
      const casters = s.party.filter(p => p.spells);
      if (!casters.length) { box.innerHTML = '<div class="sq-empty">队伍中没有施法者（法术为空）。</div>'; return; }
      let html = '';
      casters.forEach(p => {
        const open = openSpells[p.id];
        html += '<div class="listhead spell-head' + (open ? ' open' : '') + '" data-sp-open="' + esc(p.id) + '">' +
          (open ? '▾ ' : '▸ ') + esc(p.avatar) + ' ' + esc(p.name) +
          (p.summoned ? ' <span style="color:var(--gold);font-size:11px">（召唤物）</span>' : '') +
          '<span class="eq-ac">' + spellCount(p) + ' 个法术</span></div>';
        if (!open) return;
        // 2026-09-02 多来源法术（邪术师学 + 子职授予/兼职同法术等）：逐来源渲染并注明来源（#2/#3）
        const add = (ids, lv) => ids.forEach(id => {
          const sp = findSpell(p, id);
          if (!sp) return;
          // 冒险可施放法术（2026-08-24 扩展）：召唤类（summon）+ 治疗/复活/净化/临时生命（heal/revive/clearDebuffs/tempHp）
          // ——冒险界面直接对队伍成员施放（复活通道：死者复活 5 环走此接口；战斗内攻击法术不走）
          // 2026-08-26 仪式法术（ritual）：不耗法术位直接施放（叙事效果写聊天区；沉默术等战斗机制走战斗内双模式）
          const sk = OD.SKILLS && OD.SKILLS[id];
          const isRitual = !!(sk && sk.ritual) || (!sk && sp.ritual);
          /* 2026-09-24 用户第 5 项：**战前增益**（加速术/大步奔行/法师护甲/祝福术/神导术…）也准许战前施放。
             判定唯一真源 = `OD.isPreCastBuff`（纯增益：非法术/攻击性/敌对标签都被它挡住）。 */
          const isBuff = OD.isPreCastBuff(sk);
          /* 「这一格点下去是**施放**还是**开叙事面板**」= 唯一真源 `OD.adventureSpellAction`（规则层，带测试）。
             `gr180` E2 的判据是**叙事法术表**（`OD.GATE_SPELLS`：敲击术/秘法锁/解除魔法/侦测魔法/鉴定术/死者交谈）；
             ⚠ 2026-09-30 `gr187` 真机：「🪄 召唤菘蓝树人，不能在冒险界面召唤，点开显示『这是叙事法术』」
             —— 两条真根因一起收口：① `findSpell` 的兜底把"在 OD.SKILLS 里但不在职业表里"的东西全标成 `__narrative`；
             ② 这里原来 `narrative` 的三元判断**排在 `castable` 前面** ⇒ 能施放的法术被叙事面板抢走。
             现在口径：**能施放的一律走施放**（召唤/治疗/复活/净化/临时生命/战前增益/仪式）。 */
          const act = OD.adventureSpellAction(sk, sp);
          const castable = act === 'cast';
          const narrative = act === 'gate';
          const clickable = act !== 'none';
          const srcs = spellSourcesOf(p, id);
          const labels = srcs.length
            ? srcs
            : [((p.classes && p.classes.length ? p.classes.map(c => clsNameOf(c.cls)).join('+') : p.cls) || '职业')];
          labels.forEach(srcLabel => {
            // 2026-09-07 玄奥秘法 6-9 环：冒险面板按法术自身环 + 每日秘法通道（不走 pact 自动升环）
            const isArcSpell = !!(sk && sk.level >= 6 && p.arcana && p.arcana[sk.level] === sk.id);
            const slotRing = isArcSpell ? sk.level : ((sk && sk.level >= 1) ? OD.castRingFor(p, sk.level) : 0);
            const slotLeft = isArcSpell ? ((p.arcanaLeft || {})[slotRing] || 0)
              : (sk && sk.level >= 1 ? ((p.spellSlots || {})[slotRing] || 0) : 0);
            /* gr179：**叙事法术**（门锁/死者交谈）与**非本职**要写清楚，否则玩家只看到「没效果的一格」。 */
            const castHint = narrative ? '📖 叙事法术：点这一格看**能开哪些锁**（施放在锁着的区域上；' +
                '占 1 回合，不占战斗技能条）。死者交谈在**尸体卡片**上施放'
              : isRitual ? '⭕ 仪式施放：不耗法术位（' + (sk ? '战斗内可选双模式' : '叙事效果由 DM 判定') + '）'
              : sk && sk.summon ? '冒险施放：召唤 ' + esc(sk.summon.name) + (sk.summon.count > 1 ? ' ×' + sk.summon.count : '')
              : sk && (sk.heal || sk.revive) ? (sk.revive ? '冒险施放：复活死亡/拉起倒地队友' : '冒险施放：治疗队友（掷骰恢复）')
              : sk && sk.clearDebuffs ? '冒险施放：净化队友负面状态'
              : isBuff ? '冒险施放：战前增益（' + (OD.preCastBuffRounds(sk) > 0 ? OD.preCastBuffRounds(sk) + ' 回合' : '持续') +
                (sk.concentration ? ' · 专注' : '') + '——每次合并/短休过 1 回合，长休清除）'
              : '冒险施放：获得临时生命';
            const foreignTag = sp.__foreign ? '（非本职：来自其他职业表）' : '';
            html += '<div class="sq-cell' + (clickable ? ' clickable' : '') + '"' +
              (narrative ? ' data-gate="' + esc(id) + '" data-p="' + p.order + '"'
                : castable ? ' data-cast="' + esc(id) + '" data-p="' + p.order + '"' : '') +
              ' data-name="' + esc(sp.name) + '" data-desc="' + esc(String(sp.desc || '').slice(0, 80)) + '">' +
              '<span class="sq-emoji">' + spellEmoji(sk, sp) + '</span>' +
              '<span class="sq-lv">' + lv + (sp.ritual || (sk && sk.ritual) ? ' ⭕' : '') + '</span>' +   // 2026-08-24：去 🪄 角标
              /* 2026-09-29 `gr170` 用户：「⚔️1 级 / 📜1 级… 没办法快速看名字」⇒ 格子里直接写名字 */
              '<span class="sq-name">' + esc(sp.name) + '</span>' +
              '<div class="sq-tip"><div class="st-n">' + esc(sp.name) + '</div>' +
              '<div class="st-meta">来源：' + esc(srcLabel) + foreignTag + '　·　' + lv + (clickable ? ' · ' + castHint +
              (castable && !isRitual ? (slotRing >= 1 ? '（' + slotRing + ' 环位，剩余 ' + slotLeft + '）' : '（0 环 · 不耗法术位）') : '') :
              ' · ⚔ 战斗内施放（冒险界面仅支持治疗/召唤/增益类）') + '</div>' +
              '<div class="st-d">' + esc(sp.desc) + '</div></div></div>';
          });
        });
        /* 2026-09-29 `gr170` 用户：「法术格子只有 emoji+环级，没法快速看名字」⇒
           ① 顶部一个**筛选框**（就地过滤，不重画 ⇒ 不丢焦点）；② 分节包一层 `.sq-sec` 便于整节隐藏。 */
        html += '<div class="sq-filterbar"><input type="search" class="sq-filter" id="sqFilterSpell" ' +
          'placeholder="🔍 搜法术名 / 描述…" value="' + esc(sqQuery.spell || '') + '"></div>' +
          '<div class="sq-nohit" id="sqNoHitSpell">没有匹配的法术</div>';
        // 2026-09-10 用户：按环位分节（小标题 + 独立网格）依次排列——法术多时好找
        [['cantrips', '戏法'], ['level1', '1 级'], ['level2', '2 级'], ['level3', '3 级'],
          ['level4', '4 级'], ['level5', '5 级'], ['level6', '6 级'], ['level7', '7 级'],
          ['level8', '8 级'], ['level9', '9 级']].forEach(([k, lv]) => {
          if (!(p.spells[k] && p.spells[k].length)) return;
          html += '<div class="sq-sec"><div class="listhead" style="margin-top:4px">' + lv + '（' + p.spells[k].length + '）</div><div class="sq-grid named">';
          add(p.spells[k], lv);
          html += '</div></div>';
        });
      });
      box.innerHTML = html;
      box.querySelectorAll('[data-cast]').forEach(cell => {
        cell.onclick = () => castOutOfCombat(s.party.find(x => x.order === +cell.dataset.p), cell.dataset.cast);
      });
      /* gr180：叙事法术格子 → **开锁面板**（哪个锁能用它开 + 施放 + 在地图上定位） */
      box.querySelectorAll('[data-gate]').forEach(cell => {
        cell.onclick = () => openGateSpellPanel(cell.dataset.gate);
      });
      box.querySelectorAll('[data-sp-open]').forEach(head => {
        head.onclick = () => { openSpells[head.dataset.spOpen] = !openSpells[head.dataset.spOpen]; renderLeft(); };
      });
      bindSqFilter(box, 'sqFilterSpell', 'spell');   // gr170：法术名筛选框
      // 2026-08-30 任务区已移出左栏（原绑定任务区 ⚔ 标签——任务面板 openQuests 自带绑定）
    }
  }
  /** 2026-09-02 多来源法术标注：扫描角色职业（含兼职）职业法术表 + 已选子职授予表，
      返回该法术的习得来源名数组（如 ['契约法术位（邪术师）', '子职·大魔灵']——用于列表中重复显示并注明来源） */
  function clsNameOf(cid) {
    const c = OD.CLASSES.find(x => x.id === cid);
    return c ? c.name : cid;
  }
  function spellSourcesOf(p, id) {
    const out = [];
    const classes = (p.classes && p.classes.length) ? p.classes : [{ cls: p.cls, level: p.level || 1 }];
    classes.forEach(cx => {
      const cid = OD.clsId(cx.cls);
      const cl = OD.CLASSES.find(x => x.id === cid);
      const tbl = (OD.SPELLS && OD.SPELLS[cid]) || {};
      const inTbl = Object.keys(tbl).some(k => Array.isArray(tbl[k]) &&
        tbl[k].some(x => x && (x.id === id || x.name === id)));
      if (inTbl) out.push((cl && cl.cast && cl.cast.pact ? '契约法术位（' + cl.name + '）' : (cl ? cl.name : cx.cls)));
      const sid = (p.subclasses && p.subclasses[cid]) || (cx.cls === p.cls ? p.subclass : null);
      const sub = sid && (OD.SUBCLASSES[cid] || []).find(s => s.id === sid);
      if (sub && sub.spells && Object.keys(sub.spells).some(k => Array.isArray(sub.spells[k]) && sub.spells[k].includes(id))) {
        out.push('子职·' + sub.name);
      }
    });
    return out.filter((v, i) => out.indexOf(v) === i);
  }
  /* ============ 2026-09-02 升级历程助手（角色卡右侧面板逐级陈列用） ============ */
  function clsNamesText(p) {
    const cs = (p.classes && p.classes.length) ? p.classes : [{ cls: p.cls, level: p.level || 1 }];
    return cs.map(x => clsNameOf(OD.clsId(x.cls)) + ' Lv' + (x.level || 1)).join(' + ');
  }
  function subclassNameOf(p, clsKey) {
    const cid = clsKey ? OD.clsId(clsKey) : spellCls(p);
    const sid = (p.subclasses && p.subclasses[cid]) || (OD.clsId(p.cls) === cid ? p.subclass : null);
    if (!sid) return null;
    const arr = OD.SUBCLASSES && OD.SUBCLASSES[cid];
    const en = arr && arr.find(s => s.id === sid);
    if (en) return en.name;
    for (const k in OD.SUBCLASSES || {}) {
      const f = (OD.SUBCLASSES[k] || []).find(s => s.id === sid);
      if (f) return f.name;
    }
    return sid;
  }
  function nameOfThing(p, id) {
    if (!id) return '';
    const sk = OD.SKILLS && OD.SKILLS[id];
    if (sk) return sk.name;
    for (const c2 in (OD.SPELLS || {})) {
      for (const k of Object.keys(OD.SPELLS[c2] || {})) {
        const arr = OD.SPELLS[c2][k];
        if (!Array.isArray(arr)) continue;
        const o = arr.find(x => x && (x.id === id || x.name === id));
        if (o) return o.name;
      }
    }
    const ft = (OD.FEATS || []).find(f => f.id === id);
    if (ft) return ft.name;
    const cl = (OD.CLASSES || []).find(c => c.id === id || c.name === id);
    if (cl) return cl.name;
    for (const k in OD.SUBCLASSES || {}) {
      const f = (OD.SUBCLASSES[k] || []).find(s => s.id === id);
      if (f) return f.name;
    }
    return id;
  }
  /** 专长二级选择摘要（属性已在 delta 中单列，此函数负责其余选择项的可读文本） */
  function featPicksText(p, picks) {
    if (!picks) return '';
    const parts = [];
    for (const [k, v] of Object.entries(picks)) {
      if (k === 'asi' || v == null) continue;
      const arr = Array.isArray(v) ? v : [v];
      if (!arr.length || arr.every(x => !x)) continue;
      const label = k === 'miCls' ? '职业' : k === 'miCantrips' ? '戏法' : k === 'miSpell' ? '法术' : k;
      parts.push((arr.length > 1 || k === 'miCantrips' ? '选' + label + '：' : '') + arr.map(x => nameOfThing(p, x)).join('、'));
    }
    return parts.length ? '｜' + parts.join('；') : '';
  }
  /** 角色法术总数（下拉头显示；2026-08-25） */
  function spellCount(p) {
    let n = 0;
    ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6', 'level7', 'level8', 'level9'].forEach(k => {
      n += (p.spells && p.spells[k] ? p.spells[k].length : 0);
    });
    return n;
  }

  /** 左栏快捷列表的**就地筛选**（2026-09-29 `gr170`）：只切 class、**不重画 DOM** ⇒ 输入框不丢焦点。
      顺带把"没有匹配"的分节藏起来；一个都不剩时显示提示行。 */
  function applySqFilter(box, key) {
    const needle = String(sqQuery[key] || "").trim().toLowerCase();
    let vis = 0;
    box.querySelectorAll(".sq-cell").forEach(cell => {
      const hay = ((cell.getAttribute("data-name") || "") + " " + (cell.getAttribute("data-desc") || "")).toLowerCase();
      const on = !needle || hay.indexOf(needle) !== -1;
      cell.classList.toggle("sq-hide", !on);
      if (on) vis++;
    });
    box.querySelectorAll(".sq-sec").forEach(sec => {
      const any = Array.prototype.slice.call(sec.querySelectorAll(".sq-cell")).some(c => !c.classList.contains("sq-hide"));
      sec.classList.toggle("sq-hide", !any);
    });
    const nohit = box.querySelector("#" + (key === "spell" ? "sqNoHitSpell" : "sqNoHitItem"));
    if (nohit) nohit.style.display = (needle && vis === 0) ? "block" : "none";
  }
  /** 绑筛选框（oninput 就地过滤；`key` = `sqQuery` 的字段名） */
  function bindSqFilter(box, id, key) {
    const el = box.querySelector("#" + id);
    if (!el) return;
    el.oninput = () => { sqQuery[key] = el.value; applySqFilter(box, key); };
    applySqFilter(box, key);   // 重画后按当前筛选词恢复（切角色/刷新一致）
  }
  /** 法术格子 emoji（2026-08-22 用户：法术一览 emoji 区分不出类型）——按战斗机制分类 */
  function spellEmoji(sk, sp) {
    if (!sk) return (sp && sp.__narrative) ? '📖' : '📜';   // gr179：叙事法术单独一个徽章（敲击术/死者交谈…）
    if (sk.summon) return '🪄';
    if (sk.heal) return '💚';
    if (sk.tempHpDice || sk.tempHp) return '🛡';
    if (sk.save) return '💥';
    if (sk.damageDiceSides) return '⚔️';
    if (sk.applyEffects && sk.applyEffects.length) return '✨';
    return '📜';
  }

  /** 冒险界面施放召唤法术（2026-08-22）：类型选择弹层 → 消耗法术位 → 召唤物加入队伍（长休后消散） */
  /** 冒险界面施放（2026-08-24 扩展：召唤/治疗/复活/净化/临时生命——扣法术位，选队伍成员目标；
      复活通道：死者复活（5 环）走此接口——死亡成员 ☠ 可选） */
  function castOutOfCombat(p, skillId) {
    const sk = OD.SKILLS && OD.SKILLS[skillId];
    // 仪式法术（2026-08-26）：叙事仪式（无 SKILLS 战斗机制）直接走仪式施放——不耗法术位、效果写聊天区
    const sp = findSpell(p, skillId);
    if ((sk && sk.ritual) || (!sk && sp && sp.ritual)) { castRitualOutOfCombat(p, skillId, sk, sp); return; }
    if (!sk) return;
    if (sk.summon) { castSummonOutOfCombat(p, skillId); return; }
    const s = OD.session.get();
    // 2026-09-02 契约魔法（邪术师）：法术按最高契约环位施放（如 5 级 = 3 环槽）——否则 1-2 环法术查 1 环槽恒 0
    // 2026-09-07 玄奥秘法 6-9 环：按法术自身环走每日秘法通道（arcanaLeft）
    const isArc = !!(sk.level >= 6 && p.arcana && p.arcana[sk.level] === sk.id);
    /* ⚠ `gr187`：**0 环（戏法 / 职业动作）不耗法术位** —— 旧式 `sk.level || 1` 把 0 环当成 1 环，
       于是「神导术」这种戏法要吃掉一个 1 环位、没有 1 环位时还**直接拒施**。 */
    const lv = isArc ? sk.level : (sk.level >= 1 ? OD.castRingFor(p, sk.level) : 0);
    const free = !(lv >= 1);
    const left = free ? 1 : (isArc ? ((p.arcanaLeft || {})[lv] || 0) : ((p.spellSlots || {})[lv] || 0));
    if (!free && left <= 0) { OD.ui.toast(p.name + (isArc ? ' 的「' + sk.name + '」今日秘法已使用（长休恢复）' : ' 的 ' + lv + ' 环' + (p.pact ? '契约' : '') + '法术位不足（剩余 0）'), 'warn'); return; }
    const needTarget = sk.target === 'unit';
    /* 目标规则：复活类 = 死亡/倒地友方；治疗/净化/临时生命 = 存活友方（倒地可拉起）；自身类 = 自己；
       召唤物不参与（2026-08-24 约定：不可复活，生命归 0 即消失）
       ⚠ 2026-09-24 用户真机「脚底抹油点了没反应」的根因就在下面这行：`target !== 'unit'`（自施法）时
       原来**只渲染一行纯文本**「目标：自己（自身）」，既没有 `[data-t]` 也没有确认按钮
       ⇒ 弹层**没有任何可点项** = 死弹层。34 条战前增益里 **24 条是 self**
       （大步奔行/法师护甲/树肤/朦胧/镜影/飞行/石肤/行动自如/防死结界…），全卡在这里。
       现在给自己也渲染一个可点行，走与选队友**同一套**流程（`.ia-row` + `confirmCastOutOfCombat`）。 */
    const canPick = x => !x.summoned && (sk.revive ? (x.isDead || x.hp < 1) : !x.isDead);
    /* 2026-10-09 用户第 24 条（真机：「冒险界面 → 法术列表，释放艾嘉西斯、虚假生命等**有升环需求的法术，
       没有显示升环**，全面排查」）——**真根因**：冒险界面的施放链（`castOutOfCombat`）**只有"基础环"
       一条路**（`OD.castRingFor` 取最低可用环），从来不给升环入口；战斗里有专门的 `pickUpcastRing` 弹层。
       ⇒ 这里补一条**升环选择行**（与战斗侧同一套"可用环 = 有剩余法术位且 > 法术基础环"口径），
         选谁就把 `lv` 换成谁——结算链（`doCastOutOfCombat(p, sk, lv, left, target)`）本来就吃 lv，不用改。
       ⚠ 只给**有升环效果声明**或**召唤/治疗/临时生命**这类会随环变强的法术显示（纯增益法术升环无意义，别误导）。 */
    const upRings = (!isArc && sk.level >= 1) ? ((sk.unlimitedSpells ? [sk.level + 1, sk.level + 2] : []).filter(Boolean)) : [];
    const ringOpts = (function () {
      // 与 battle.js 的 upcastRings 同口径（够用的最小实现：有剩余位、且高于基础环）
      const out = [];
      if (sk.level >= 1 && !isArc && !p.unlimitedSpells) {
        const cap = Math.max(9, sk.level + 1);
        for (let r = sk.level + 1; r <= cap; r++) if ((p.spellSlots || {})[r] > 0) out.push(r);
      } else if (p.unlimitedSpells) {
        for (let r = sk.level + 1; r <= 9; r++) out.push(r);
      }
      return out;
    })();
    const upEff = d => (sk.upcast && (sk.upcast.perDice || sk.upcast.perTarget || sk.upcast.perSummon || sk.upcast.perTempHp))
      ? ('（' + [(sk.upcast.perDice ? '伤害骰 +' + (d * sk.upcast.perDice) + ' 枚' : ''),
        (sk.upcast.perTarget ? '目标 +' + (d * sk.upcast.perTarget) : ''),
        (sk.upcast.perSummon ? '召唤 +' + (d * sk.upcast.perSummon) + ' 个' : ''),
        (sk.upcast.perTempHp ? '临时生命 +' + (d * sk.upcast.perTempHp) : '')].filter(Boolean).join(' · ') + '）')
      : '（升环施放）';
    const body = OD.ui.openOverlay('', { title: '🪄 ' + esc(sk.name) + ' · 选择目标（' + (free ? '0 环 · 不耗法术位' : lv + ' 环位 · 剩余 ' + left) + '）', cls: 'popup' });
    /* 2026-10-09 用户第 24 条：有升环可选时，**先选目标 → 再选环位**（弹层重画一次）——
       避免"先选环、却还没定目标"的别扭顺序（对敌/对友法术都得先知道打谁）。 */
    const ringHtml = () => (ringOpts.length
      ? '<div class="pvhead">✨ 升环施放' + (needTarget && !sel ? '（先选上面的目标）' : '（可选）') + '</div>' + ringOpts.map(r =>
        '<div class="ia-row' + ((needTarget && !sel) ? '' : ' clickable') + '" data-ring="' + r + '" style="cursor:' +
        ((needTarget && !sel) ? 'default;opacity:.5' : 'pointer') + '"><span class="ia-p">' + esc(sk.name) +
        '　<span class="eq-ac">以 <b>' + r + ' 环</b>施放 ' + upEff(r - (sk.level || 0)) + '（剩余 ' + ((p.spellSlots || {})[r] || 0) + '）</span></span></div>').join('')
      : '');
    const drawCast = () => {
      body.innerHTML = (needTarget
        ? s.party.map((x, i) => '<div class="ia-row' + (canPick(x) ? ' clickable' : '') + '" data-t="' + i + '" style="cursor:' +
            (canPick(x) ? 'pointer' : 'default') + '"><span class="ia-p">' + esc(x.avatar) + ' ' + esc(x.name) + '　<span class="eq-ac">' +
            (x.isDead ? '☠ 已死亡' : 'HP ' + x.hp + '/' + x.maxHp) + '</span>' +
            (sel && sel.id === x.id ? '　<b style="color:var(--gold)">← 已选目标</b>' : '') +
            (canPick(x) ? '' : '　<span style="font-size:11px;color:var(--text-dim)">（不可作为目标）</span>') + '</span></div>').join('')
        : '<div class="ia-row clickable" data-self="1" style="cursor:pointer"><span class="ia-p">' + esc(p.avatar) + ' ' + esc(p.name) +
          '　<span class="eq-ac">对自己施放</span></span></div>') +
        ringHtml() +
        '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">' + (free ? '这是 0 环法术（戏法 / 职业动作）——<b>不消耗法术位</b>。' : '消耗 1 个 ' + lv + ' 环法术位（剩余 ' + left + '）。') +
        (ringOpts.length ? (needTarget && !sel ? ' 想升环：先点一个目标，再点升环行。' : ' 想用更高环位就点上面的「升环施放」行。') : '') + '</div>';
      bindCastRows();
    };
    let sel = null;
    const bindCastRows = () => {
      body.querySelectorAll('[data-t]').forEach(el => {
        el.onclick = () => {
          const x = s.party[+el.dataset.t];
          if (!canPick(x)) return;
          /* 有升环可选 ⇒ 先记住目标、重画（让玩家再挑环位）；否则与旧行为一致：直接进确认 */
          if (ringOpts.length) { sel = x; drawCast(); return; }
          sel = x;
          OD.ui.closeOverlay();
          confirmCastOutOfCombat(p, sk, lv, left, x);
        };
      });
      body.querySelectorAll('[data-self]').forEach(el => {
        el.onclick = () => {
          OD.ui.closeOverlay();
          confirmCastOutOfCombat(p, sk, lv, left, p);
        };
      });
      /* 升环施放：选了更高环就用那个环位与对应剩余数走同一条结算链 */
      body.querySelectorAll('[data-ring]').forEach(el => {
        el.onclick = () => {
          const r = +el.dataset.ring;
          const leftR = (p.spellSlots || {})[r] || 0;
          if (!p.unlimitedSpells && leftR <= 0) { OD.ui.toast(r + ' 环法术位不足', 'warn'); return; }
          if (needTarget && !sel) { OD.ui.toast('请先选一个目标，再选升环环位', 'warn'); return; }
          OD.ui.closeOverlay();
          confirmCastOutOfCombat(p, sk, r, p.unlimitedSpells ? 1 : leftR, sel || p);
        };
      });
    };
    drawCast();
  }
  /** 仪式施放（2026-08-26 官方仪式法术：侦测魔法/鉴定术/净化食粮/动物交谈术/沉默术等）：
      不耗法术位；冒险界面对话式叙事效果（原型：按法术名给描述，正式版由 DM/LLM 判定）；
      沉默术等带战斗机制的仪式法术在冒险界面 = 叙事（战斗内走 askRitualCast 弹层双模式） */
  function castRitualOutOfCombat(p, skillId, sk, sp) {
    const name = (sp && sp.name) || (sk && sk.name) || skillId;
    const desc = (sp && sp.desc) || (sk && sk.desc) || '';
    OD.ui.confirmDlg('⭕ 仪式施法 · ' + name,
      esc(p.name) + ' 以仪式方式施放「' + esc(name) + '」——不消耗法术位（仪式：施法时间 +10 分钟，原型即时）。' +
      (desc ? '<br><span style="color:var(--text-dim);font-size:12px">' + esc(desc) + '</span>' : '') + '<br>施放后效果将在对话中呈现。', () => {
        if (mpIsGuest() && guestOp('ritual', { skillId, playerId: p.id })) return;   // 2026-08-29 客机
        doRitualOutOfCombat(p, skillId, sk, sp);
      });
  }

  /** 仪式施放结算（2026-08-29 抽取：房主执行 + 客机指令共用——不耗法术位、叙事效果写聊天区） */
  function doRitualOutOfCombat(p, skillId, sk, sp, byPlayer) {
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    const name = (sp && sp.name) || (sk && sk.name) || skillId;
    const lines = [];
    lines.push('【仪式】' + by + esc(p.name) + ' 以仪式施放「' + esc(name) + '」（不耗法术位）');
    // 叙事效果（原型固定文案；正式版 = DM 按法术效果回应）
    const fx = {
      '侦测魔法': '一道魔力灵光在视野中显现——周围 30 尺内的魔法痕迹泛起微光。',
      '鉴定术': '你凝神观察，物品的魔法性质与用途在脑海中浮现。',
      '获得魔宠': '一只小动物从虚空中现身，成为你的魔宠。',
      '侦测毒性和疾病': '你感知周围的毒素与疾病气息——视野内干净无虞。',
      '净化食粮': '食物与水中的污秽被净除，变得洁净可食。',
      '动物交谈术': '你与附近的野兽建立了沟通，听懂了它们的低语。',
      '沉默术': '一片寂静扩散开来，周围的声音被吞没（战斗内为范围沉默场）。'
    };
    lines.push('　' + (fx[name] || '仪式完成——' + name + ' 的效果显现。'));
    s.log = (s.log || []).concat(lines);
    appendSys(lines.join('\n'), 'ritual');
  }

  /** 确认施放（确认弹层本地——客机同样先确认再发指令；结算走 doCastOutOfCombat） */
  function confirmCastOutOfCombat(p, sk, lv, left, target) {
    const free = !(lv >= 1);   // gr187：0 环（戏法/职业动作）不耗法术位——文案也别说"消耗 1 个 0 环位"
    OD.ui.confirmDlg('施放「' + sk.name + '」',
      esc(p.name) + (free ? ' 施放这个 0 环法术（戏法 / 职业动作，**不消耗法术位**）'
        : ' 将消耗 1 个 ' + lv + ' 环法术位（剩余 ' + left + '）') +
      (target ? '，目标：' + esc(target.name) : '（自身）') + '。', () => {
        doCastOutOfCombat(p, sk, lv, left, target);
      }, '施放');
  }

  /** 解除「战前专注」（2026-09-24 用户第 5 项）：同一施法者只能维持一个专注法术——
      再放一个专注增益时，把上一份挂给队友的效果摘掉（战斗外本来根本没有专注追踪，会无限叠）。 */
  function releaseConcOutOfCombat(p) {
    if (!p || !p.concOut) return;
    const s = OD.session.get();
    const ids = p.concOut.effectIds || [];
    (s ? (s.party || []) : []).forEach(m => {
      if (!m.effects || !m.effects.length) return;
      m.effects = m.effects.filter(e => !(e.casterId === p.id && ids.indexOf(e.id) >= 0));
    });
    p.concOut = null;
  }

  /** 冒险时间推进（2026-09-24 用户第 5 项，用户拍板口径）：
      **一次合并请求 = 一回合；一次短休 = 一回合**（长休由 `RestRules.longRest` 全清，含不限时的）。
      只递减「有回合数」的效果（`duration > 0`）；返回被清掉的效果描述（写系统消息 / 测试断言用）。
      为什么需要它：战前增益放出来以后，冒险界面里没有任何东西推进 duration ⇒ buff 会永久挂着。 */
  function tickWorldEffects(rounds) {
    const s = OD.session.get();
    if (!s || !s.party) return [];
    const n = Math.max(1, rounds || 1);
    const gone = [];
    s.party.forEach(p => {
      if (!p.effects || !p.effects.length) return;
      p.effects = p.effects.filter(e => {
        if (!(e.duration > 0)) return true;   // 无回合数 = 不限时（如法师护甲 99、守护之链 0），不动
        e.duration -= n;
        if (e.duration > 0) return true;
        gone.push(p.name + ' 的「' + (e.name || e.id) + '」');
        return false;
      });
    });
    // 专注登记与效果同步：效果到期 ⇒ 该专注也随之结束（否则下次施法会去摘一个已不存在的效果）
    const aliveIds = new Set();
    s.party.forEach(p => (p.effects || []).forEach(e => aliveIds.add(e.id)));
    s.party.forEach(p => {
      if (!p.concOut) return;
      const keep = (p.concOut.effectIds || []).filter(id => aliveIds.has(id));
      p.concOut = keep.length ? Object.assign({}, p.concOut, { effectIds: keep }) : null;
    });
    if (gone.length) {
      appendSys('⏳ 时间推进 ' + n + ' 回合——效果到期：' + gone.join('、'), 'warn');
      /* gr188 item4：**过期也要让 DM 知道**——他上一轮可能刚按"还挂着加速术 / 护盾还在"写过叙事。
         放这里 tick 是唯一时间推进点（合并响应 / 跨区转移 / 短休），所以这里也是唯一"到期"信号源。 */
      stageAdd({ type: 'effect-end', effects: gone.join('、') });
    }
    return gone;
  }

  /** 施放结算（2026-08-29 抽取：房主执行 + 客机指令共用——扣法术位 + heal 掷骰/revive 复活/净化/tempHp） */
  function doCastOutOfCombat(p, sk, lv, left, target, byPlayer) {
    if (mpIsGuest() && guestOp('cast', { skillId: sk.id, playerId: p.id, lv, left, targetId: target ? target.id : null })) return;
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    const freeCast = !(lv >= 1);   // gr187：0 环不扣任何槽位（别再写出一条 spellSlots[0] 假账）
    if (sk.level >= 6 && p.arcana && p.arcana[sk.level] === sk.id) {   // 玄奥秘法：扣每日次数
      p.arcanaLeft = p.arcanaLeft || {};
      p.arcanaLeft[lv] = left - 1;
    } else if (!freeCast) {
      p.spellSlots[lv] = left - 1;
    }
    const t = target || p;
    const lines = [];
    if (sk.revive && t.isDead) {
      t.isDead = false;
      t.hp = 1;
      t.state = '';
      t.effects = [];
      lines.push('☀ ' + t.name + ' 被复活（HP 1）！');
    }
    if (sk.heal && !t.isDead) {
      let amt = sk.damageBonus || 0;
      if (sk.damageDiceSides) {
        const cnt = sk.damageCount || 1;
        for (let i = 0; i < cnt; i++) amt += 1 + Math.floor(Math.random() * sk.damageDiceSides);
      }
      const healed = Math.min(t.maxHp - t.hp, Math.max(1, amt));
      t.hp += healed;
      if (t.hp > 0) t.isDown = false;
      lines.push('💚 ' + t.name + ' 恢复 ' + healed + ' 生命（HP ' + (t.hp - healed) + ' → ' + t.hp + '）');
    }
    if (sk.clearDebuffs && t.effects && t.effects.length) {
      const n = t.effects.length;
      t.effects = [];
      lines.push('🧹 ' + t.name + ' 负面状态被清除（' + n + ' 项）');
    }
    /* 2026-09-24 用户第 5 项：**战前增益**（加速术/大步奔行/法师护甲/祝福术/神导术…）。
       原来只有 tempHp 分支会挂 applyEffects ⇒ 纯增益法术在冒险界面**没有落点**（点了也没反应）。
       效果标 persist:true（开战时 battle.js toCombatant 带入战斗，战后 effects 会回写会话）。
       持续时间按"回合"走：**一次合并请求 / 一次短休 = 1 回合**（见 tickWorldEffects），长休全清。 */
    if (OD.isPreCastBuff(sk)) {
      if (sk.concentration) releaseConcOutOfCombat(p);   // 专注：同一施法者同时只能维持一个（官方核心规则）
      const rounds = OD.preCastBuffRounds(sk);
      sk.applyEffects.forEach(ef => {
        if (!ef) return;
        const inst = Object.assign({ persist: true, casterId: p.id }, ef);
        if (rounds > 0 && !(inst.duration > 0)) inst.duration = rounds;
        t.effects = t.effects || [];
        const old = t.effects.find(e => e.id === ef.id);
        if (old) Object.assign(old, inst); else t.effects.push(inst);
        if (sk.concentration) {
          p.concOut = p.concOut || { skillId: sk.id, name: sk.name, effectIds: [] };
          if (p.concOut.effectIds.indexOf(ef.id) < 0) p.concOut.effectIds.push(ef.id);
        }
      });
      lines.push('✨ ' + t.name + ' 获得「' + sk.name + '」' +
        (rounds > 0 ? '（' + rounds + ' 回合）' : '') + (sk.concentration ? '（专注）' : ''));
    }
    if (sk.tempHpDice || sk.tempHp) {
      // 2026-09-10：升环同步（战斗外此前忽略 lv——升环施放冰甲/援助术不加成）+ 补 tempHpBonus（虚假生命 +4 曾漏）
      const up = Math.max(0, (lv || sk.level || 1) - (sk.level || 1));
      const upc = sk.upcast || {};
      let amt = (sk.tempHp || 0) + (sk.tempHpBonus || 0) + up * (upc.perTempHp || 0);
      const m = String(sk.tempHpDice || '').match(/^(\d+)d(\d+)$/);
      if (m) for (let i = 0; i < +m[1] + up * (upc.perDice || 0); i++) amt += 1 + Math.floor(Math.random() * +m[2]);
      t.tempHp = (t.tempHp || 0) + amt;
      lines.push('🛡 ' + t.name + ' 获得 ' + amt + ' 点临时生命');
      // 2026-09-10 修（紧急同源：艾嘉西斯之铠近战打不反伤）：tempHp 型法术的附带效果战斗外同样被吞——
      // 现在挂上并标 persist:true（意图持续的效果，开战时由 battle.js toCombatant 带入战斗）
      if (sk.applyEffects && sk.applyEffects.length) {
        t.effects = t.effects || [];
        sk.applyEffects.forEach(ef => {
          const inst = Object.assign({ persist: true, casterId: p.id }, ef);
          if (inst.reflect != null && up > 0) inst.reflect += up * (upc.perTempHp || 0);   // 反伤随升环
          const old = t.effects.find(e => e.id === ef.id);
          if (old) Object.assign(old, inst);
          else t.effects.push(inst);
        });
        lines.push('✨ ' + t.name + ' 获得「' + sk.name + '」效果（战斗内持续）');
      }
    }
    appendSys('【施法】' + by + esc(p.name) + ' 施放「' + sk.name + '」' +
      (freeCast ? '（0 环 · 不耗法术位）' : '（' + lv + ' 环位，剩余 ' + (left - 1) + '）') + '：' + lines.join('；'), 'item');
    /* 2026-09-30 `gr188` item4（用户：「召唤、预释放法术 buff 等释放和过期，没进合并式请求，有没有必要？」）：
       **有必要**——DM 的叙事建立在"谁能做什么、身上挂着什么"上。战前增益不告诉他，他会按白板数值描写
       （把加速术下的人当常速、把已有护盾的人写成被打穿），还会在下一轮重复发放。仍走 `cast` 事件
       （与叙事施法同一口径：占 1 回合、DM 合并文本可见）。 */
    stageAdd({ type: 'cast', spellName: sk.name, target: (t && t !== p) ? t.name : '自己',
      outcome: lines.join('；'), player: byPlayer || mpSelfName() || '' });
    renderSide();
    OD.ui.toast('施放完成', 'ok');
  }

  function castSummonOutOfCombat(p, skillId) {
    const s = OD.session.get();
    const sk = OD.SKILLS && OD.SKILLS[skillId];
    if (!sk || !sk.summon) return;
    // 2026-09-07 链之魔契：获得魔宠免法术位（魔法动作）；普通魔宠选项对非链角色隐藏（特殊形态仅链解锁）
    const isChainFam = !!(p.pactBoon === 'chain' && sk.id === 'find-familiar');
    const specialIds = ['familiar-imp', 'familiar-pseudodragon', 'familiar-skeleton', 'familiar-slaad-tadpole',
      'familiar-sphinx-wonder', 'familiar-sprite', 'familiar-venomous-snake'];
    /* ⚠ `gr187`：**0 环召唤（职业动作 / 戏法）不能当成 1 环去要法术位** ——
       旧式 `sk.level || 1` 让「召唤菘蓝树人」（level 0）变成"消耗 1 个 1 环位"，没 1 环位时直接拒召。 */
    const lv = sk.level || 0;
    const free = isChainFam || !(lv >= 1);
    const isArc = !!(lv >= 6 && p.arcana && p.arcana[lv] === sk.id);   // 2026-09-07 玄奥秘法召唤（每日 1 次）
    const left = free ? 1 : (isArc ? ((p.arcanaLeft || {})[lv] || 0) : ((p.spellSlots || {})[lv] || 0));
    if (!free && left <= 0) { OD.ui.toast(isArc ? p.name + ' 的「' + sk.name + '」今日秘法已使用（长休恢复）' : p.name + ' 的 ' + lv + ' 环法术位不足（剩余 0）', 'warn'); return; }
    const opts = (sk.summon.options || [sk.summon.id])
      .filter(k => isChainFam || !specialIds.includes(k))   // 特殊形态仅链之魔契可见（2026-09-07）
      .map(k => ({ key: k, d: OD.SUMMONS && OD.SUMMONS[k] })).filter(x => x.d);
    if (!opts.length) { OD.ui.toast('⚠ 召唤数据缺失（该形态未在 OD.SUMMONS 中登记）', 'warn'); return; }
    const body = OD.ui.openOverlay('', { title: '✨ 召唤 · 选择 ' + sk.summon.name + ' 类型（' +
      (isChainFam ? '魔契恩泽 · 免费' : free ? '0 环 · 不耗法术位' : lv + ' 环位 · 剩余 ' + left) + '）', cls: 'popup' });
    body.innerHTML = opts.map((o, i) => {
      const d = o.d;
      return '<div class="ia-row clickable" data-sm="' + i + '" style="cursor:pointer">' +
        '<span class="ia-p">' + d.avatar + ' ' + esc(d.name) + '　<span class="eq-ac">HP ' + d.hp + ' · AC ' + d.ac +
        ' · 攻 +' + d.attackBonus + ' · ' + esc(d.damageDice) + '</span>' +
        (d.desc ? '<br><span style="color:var(--text-dim);font-size:11px">' + esc(d.desc) + '</span>' : '') +
        '</span></div>';
    }).join('') +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">召唤物加入队伍冒险（长休后消散；战斗中可操作）。</div>';
    body.querySelectorAll('[data-sm]').forEach(el => {
      el.onclick = () => {
        OD.ui.closeOverlay();
        const o = opts[+el.dataset.sm];
        const data = o.d;
        const cnt = sk.summon.count || 1;
        OD.ui.confirmDlg('召唤 ' + data.name + (cnt > 1 ? ' ×' + cnt : ''),
          esc(p.name) + (isChainFam ? ' 以魔契恩泽免费召唤（魔法动作，不耗法术位）'
            : free ? ' 以 0 环能力召唤（**不消耗法术位**）' : ' 将消耗 1 个 ' + lv + ' 环法术位（剩余 ' + left + '）') + ' ' + esc(data.name) +
          (cnt > 1 ? ' ×' + cnt : '') + '——加入队伍冒险（长休后消散）。', () => {
            if (mpIsGuest() && guestOp('summon', { skillId, playerId: p.id, lv, left, summonKey: o.key })) return;   // 2026-08-29 客机
            doSummonOutOfCombat(p, sk, lv, left, data, cnt);
          }, '召唤');
      };
    });
  }

  /** 召唤结算（2026-08-29 抽取：房主执行 + 客机指令共用——召唤物入队紧跟召唤者，长休后消散） */
  function doSummonOutOfCombat(p, sk, lv, left, data, cnt, byPlayer) {
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    if (p.pactBoon === 'chain' && sk.id === 'find-familiar') {   // 链之魔契：魔宠免费（魔法动作，2026-09-07）
      // 不扣任何槽位
    } else if (sk.level >= 6 && p.arcana && p.arcana[sk.level] === sk.id) {   // 玄奥秘法召唤（如 召唤精类生物）：扣每日次数
      p.arcanaLeft = p.arcanaLeft || {};
      p.arcanaLeft[lv] = left - 1;
    } else if (!(lv >= 1)) {
      /* gr187：0 环召唤不扣槽位（旧式会把 spellSlots[0] 写成一个不存在的环） */
    } else {
      p.spellSlots[lv] = left - 1;
    }
    // 名片紧跟召唤者（2026-08-22 用户）；插入后重排 order 与索引一致
    for (let i = 0; i < cnt; i++) {
      const idx = p.order + 1 + i;
      s.party.splice(idx, 0, {
        id: 'summon-' + data.id + '-' + Date.now().toString(36) + '-' + i,
        name: data.name, avatar: data.avatar, race: '', cls: '', hp: data.hp, maxHp: data.hp,
        ac: data.ac, attackBonus: data.attackBonus, damageDice: data.damageDice, damageBonus: data.damageBonus,
        ranged: !!data.ranged,   // 2026-08-24 修：同战斗写回——不存则进战斗不挂射箭（骷髅弓箭手）
        proneImmune: !!data.proneImmune,   // 2026-08-25：元素召唤物免疫倒伏
        attributes: { dex: data.dex || 10, str: data.str || 10, wis: data.wis || 10, con: data.con || 10 },
        spells: null, summoned: true, undead: !!data.undead,
        /* 2026-09-24 用户真机修：**战斗外召唤的召唤物原来没有 `owner`** ⇒ 进战斗后
           `toCombatant` 兜底成 'host'，而多人（或残留 net 状态）下：
             · `canOperate(u)` = `(u.owner||'host') === mpMe()` → 房主真名 ≠ 'host' ⇒ **显示「⏳ 等待 host」且控不了**；
             · `summonAuto(u)` 也按 `owner` 取旗，而自动开关按钮按 `mpMe()` 记旗 ⇒ **点了「召唤物：自动」也没用**。
           战斗内召唤走 `summonUnit`（`owner: caster.owner`，battle.js:3271）本来是对的——这里对齐同一口径。 */
        owner: p.owner || 'host',
        masterId: p.id, order: 0
      });
    }
    s.party.forEach((m, i) => m.order = i);
    appendSys('✨ ' + by + esc(p.name) + ' 施放「' + sk.name + '」：' + data.name + (cnt > 1 ? ' ×' + cnt : '') + ' 加入队伍（长休后消散）', 'item');
    /* gr188 item4：召唤物**改变了场上有什么**——DM 必须知道（否则会把"只有你们几个"写进叙事）。 */
    stageAdd({ type: 'summon', summonName: data.name, count: cnt, spellName: sk.name, player: byPlayer || mpSelfName() || '' });
    renderSide();
    OD.ui.toast(data.name + ' 加入了队伍！', 'ok');
  }

  /** 队伍角色卡：点击队员 → 数据表弹层（emoji 分段：属性/装备/技能/法术/状态），替代 JSON 展示 */
  /** 复活通道（2026-09-18 用户⑤：朋友找不到复活入口——原来只在营地长休里）。
      逻辑与营地**完全一致**（camp 弹层那段的抽取版）：队伍有掌握「死者复活」且还有 5 环位者 → 法术复活；
      否则花 100gp 请牧师。返回 null 表示该角色无复活途径（不该显示按钮）。 */
  function reviveActionFor(p) {
    const s = OD.session.get();
    if (!s || !p || !p.isDead || p.summoned) return null;   // 召唤物不复活（生命归 0 即消失）
    const caster = (s.party || []).find(x => !x.summoned && !x.isDead &&
      ((x.spells || {}).level5 || []).includes('raise-dead') && ((x.spellSlots || {})[5] || 0) > 0);
    if (caster) return { kind: 'raise', caster, html: '<button class="pvbtn revive" data-charrevive="raise" title="' +
      esc(caster.name) + ' 施放「死者复活」（消耗 1 个 5 环位）">🙏 死者复活（5 环位）</button>' };
    const gold = OD.session.goldCount(s);
    if (gold >= 100) return { kind: 'revive', html: '<button class="pvbtn revive" data-charrevive="revive" ' +
      'title="花费 100gp 请牧师复活（营地同价）">🙏 复活（100gp）</button>' };
    return { kind: 'none', html: '<span class="revive-note">复活需 100gp（现有 ' + gold + 'gp）或 5 环「死者复活」</span>' };
  }
  function showPartyCard(p) {
    const body = OD.ui.openOverlay('', { title: esc(p.avatar) + ' ' + esc(p.name) + ' · 角色卡', cls: 'popup' });
    const cardIcon = (name, emoji) => (OD.icons && OD.icons.html ? OD.icons.html(name, 14) : emoji);
    const xpS = OD.session.get() || {};
    const canEditAppearance = !mpIsGuest();   // 客机镜像只读；房主/单人可直接写回队伍与角色库
    const xpNow = xpS.xp || 0;
    const xpNext = OD.XP_TABLE[(p.level || 1) + 1];   // 2026-08-29 经验值：累计 XP / 下一级门槛（满级显示已满级）
    const pct = Math.round(p.hp / p.maxHp * 100);
    const attrDefs = [['str', '力量', '💪'], ['dex', '敏捷', '⚡'], ['con', '体质', '❤️'],
      ['int', '智力', '🧠'], ['wis', '感知', '👁'], ['cha', '魅力', '🗣']];
    const att = p.attributes || {};
    // 兼职职业列表（2026-08-24）——须在 atts 之前声明（TDZ：此前声明在后，角色卡弹层空白）
    const clsNames = (p.classes || []).map(x => {
      const xn = (OD.CLASSES.find(k => k.id === OD.clsId(x.cls) || k.name === x.cls) || {}).name || x.cls;
      return xn + ' Lv' + x.level;
    }).join(' + ');
    const atts = (clsNames && (p.classes || []).length > 1 ? ['<span class="pc-attr">🎖 职业 ' + esc(clsNames) + '</span>'] : []).concat(attrDefs.map(([k, n, e]) => {
      const v = att[k] != null ? att[k] : (k === 'dex' ? (p.dex || 10) : null);
      return v != null ? '<span class="pc-attr">' + e + ' ' + n + ' ' + v + '</span>' : '';
    })).filter(Boolean);
    const eq = p.equipment || {};
    // 子职业显示（2026-08-24）
    const subOf = p.subclass ? ((OD.SUBCLASSES[spellCls(p)] || []).find(x => x.id === p.subclass) || {}).name : null;
    const subRow = subOf ? '<span class="pc-attr">🎖 子职业 ' + esc(subOf) + '</span>' : '';
    const eqRows = [['main', '主手'], ['off', '副手'], ['ranged', '远程'], ['armor', '护甲'],
      ['head', '头盔'], ['arms', '护腕'], ['feet', '靴子'], ['hands', '手套'],
      ['neck', '项链'], ['ring1', '戒指①'], ['ring2', '戒指②'], ['cloak', '斗篷']].map(([sl, n]) => {
      const it = eq[sl] ? OD.findItem(eq[sl]) : null;
      const fxT = OD.itemFxText(it);   // 魔法物品效果标签（2026-08-26：焰舌/力量手套/法器加值）
      return '<span>' + n + '：' + (it ? esc(it.name) + (it.dice ? '（' + esc(it.dice) + '）' : '') +
        (fxT ? '［' + esc(fxT) + '］' : '') : '空') + '</span>';
    }).join('　') + (subRow ? '　' + subRow : '');
    // 2026-09-01 熟练项全表：18 技能 → 属性修正 + 熟练加值（官方：检定 d20 + 属性修正 + 熟练?熟练加值）
    // 2026-09-21：改走唯一真源 OD.checkBonus() —— 专精 ✦ = 2× 熟练加值；万事通 = 未熟练时 +½ 熟练加值
    const profVal = OD.PROF_BY_LEVEL[Math.min(20, p.level || 1)] || 2;
    const skillHtml = Object.keys(OD.SKILL_TABLE).map(sk => {
      const at = OD.SKILL_TABLE[sk];
      const cb = OD.checkBonus(p, sk, at);
      const total = cb.mod;
      return '<span class="pc-skill' + (cb.trained ? ' on' : '') + '">' + esc(sk) +
        (cb.expertise ? ' ✦' : cb.trained ? ' ✓' : '') + ' <b>' + (total >= 0 ? '+' : '') + total + '</b></span>';
    }).join('');
    // 豁免熟练（主职业 2 项，官方每职业固定）——加值 = 属性修正 + 熟练加值
    const mainCls = (p.classes && p.classes[0]) ? (OD.clsId ? OD.clsId(p.classes[0].cls) : null) : null;
    const clsDef = mainCls ? OD.CLASSES.find(c => c.id === mainCls) : null;
    const saveHtml = (clsDef && clsDef.saving || []).map(sv => {
      const at = { '力量': 'str', '敏捷': 'dex', '体质': 'con', '智力': 'int', '感知': 'wis', '魅力': 'cha' }[sv] || 'str';
      const v = (p.attributes || {})[at] != null ? (p.attributes || {})[at] : 10;
      const total = OD.mod(v) + profVal;
      return '<span class="pc-skill on">' + esc(sv) + '豁免 ✓ <b>' + (total >= 0 ? '+' : '') + total + '</b></span>';
    }).join('');
    let spellHtml = '';
    if (p.spells) {
      const grp = (ids, lv) => {
        const names = (ids || []).map(id => { const sp = findSpell(p, id); return sp ? sp.name : id; }).filter(Boolean);
        return names.length ? '<div class="pvrow">' + lv + '　' + names.map(esc).join('、') + '</div>' : '';
      };
      spellHtml = [['cantrips', '✨ 戏法'], ['level1', '📚 1 级'], ['level2', '📖 2 级'], ['level3', '📖 3 级'],
        ['level4', '📖 4 级'], ['level5', '📖 5 级'], ['level6', '📖 6 级'],
        ['level7', '📖 7 级'], ['level8', '📖 8 级'], ['level9', '📖 9 级']]
        .map(([k, lv]) => grp(p.spells[k], lv)).join('');
    }
    /* 2026-09-24 用户第 5 项：状态效果**带剩余回合数**——战前增益放出来以后，玩家得看得见还剩几回合
       （回合由「一次合并请求 / 一次短休」推进；不限时的显示为「持续」）。 */
    const eff = (p.effects || []).map(e => {
      if (!e || !e.name) return '';
      return e.name + (e.duration > 0 ? '（' + e.duration + ' 回合）' : (e.duration === 0 || e.duration == null ? '' : ''));
    }).filter(Boolean);
    /* 2026-09-24 用户第 6 项：**长期祝福**单独一区（不混进 effects——它回合过不掉、休息也不清，
       混在一起玩家分不出"还有 2 回合的加速术"和"永久的神恩"）。 */
    const bless = OD.blessingsOf(p).map(b => b.name + (b.note ? '（' + esc(b.note) + '）' : ''));
    body.innerHTML =
      '<div class="pc-hero"><span class="pc-big-av">' + esc(p.avatar) + '</span>' +
      '<div><div class="pc-big-n">' + esc(p.name) +
      (p.state ? '　<span class="state-tag">' + esc(p.state) + '</span>' : '') + '</div>' +
      /* 2026-10-09 用户第 14 条：变身处要**写出形态名**（不能只靠头像 emoji 猜）——
         「🐾 形态：熊（原形：玛法里奥）」。formName 由 battle.js 变身时写入（战斗内/战斗外同一份）。 */
      '<div class="pc-sub2">' + (p.summoned ? '✨ 召唤物（长休后消散）'
        : (p.formBackup || p.formName) ? '🐾 形态：' + esc(p.formName || '野兽') + '（原形：' + esc(p.formedFrom || p.name) + '）'
        : esc(p.race) + ' · ' + esc(p.cls)) +
      (p.spells ? ' · ✨ 施法者' : '') + '</div></div></div>' +
      '<div class="pvrow"><button class="pvbtn" id="pcDnaBtn" title="写下目标/恐惧/羁绊/缺点/秘密——DM 会看到">' + cardIcon('spark', '🧬') + ' 人物 DNA</button></div>' +
      '<div class="pvrow" style="display:block"><div class="pvhead">🖼 AI 外貌提示词 <span class="hint">用于生成冒险插图；可随时修改</span></div>' +
      '<textarea id="pcAppearance" rows="3" maxlength="400" style="width:100%;resize:vertical" placeholder="例如：银灰色短发，灰蓝色眼睛；旧皮甲外披深绿斗篷，左眼下有一道旧疤" ' +
      (canEditAppearance ? '' : 'readonly ') + '>' + esc(p.appearance || '') + '</textarea>' +
      (canEditAppearance
        ? '<div class="pvrow" style="margin-top:4px"><button class="pvbtn" id="pcAppearanceSave">💾 保存外貌</button><span class="hint" id="pcAppearanceHint">写具体的视觉特征，AI 会优先采用</span></div>'
        : '<div class="hint">客机镜像只读；由房主/角色主人在本机修改。</div>') +
      '</div>' +
      '<div class="hpbar" style="margin:2px 0 10px"><div class="hpfill' + (pct < 35 ? ' low' : '') + '" style="width:' + pct + '%"></div></div>' +
      ((p.formName || p.formBackup) ? '<div class="pvrow">🐾 <b>野兽形态：' + esc(p.formName || '野兽') + '</b>　<span class="eq-ac">原形 ' +
        esc(p.formedFrom || p.name) + '（复原会读回变身前的血量）</span></div>' : '') +
      '<div class="pvrow">❤️ 生命 <b>' + p.hp + '/' + p.maxHp + '</b>' +
      (p.tempHp > 0 ? '　🛡 临时 ' + p.tempHp : '') +
      '　🛡 护甲 <b>' + p.ac + '</b>　⚔ 攻击 <b>' + (p.attackBonus > 0 ? '+' : '') + p.attackBonus + '</b>' +
      '　🎯 伤害 ' + esc(p.damageDice) + (p.damageBonus > 0 ? '+' + p.damageBonus : '') + '</div>' +
      // 2026-09-18 用户②：升级按钮**放大 + 高亮 + 提到行首**（原来跟在"专长"后面、`pvbtn` 尺寸太小，很难注意到）
      // 2026-08-30 用户：升级各点各的——非本人角色/AI（除房主）不显示升级按钮
      (p.isDead ? '<div class="pvrow">' + reviveActionFor(p).html + '</div>' : '') +
      '<div class="pvrow">' +
      /* 2026-10-09 用户第 28 条：**卡片人人可开，升级按钮按两条阻断**（不是我的角色 / 经验不足）。
         原来只判 `canLevelUp`（归属）——他人卡片上经验够了也亮着，点开才被拒。 */
      (function () {
        if (p.summoned) return '';
        const why = levelUpBlockReason(p);
        if (!why) return '<button class="pvbtn lvup" id="lvUpBtn" title="消耗经验提升等级（加点 / 专长 / 法术在弹层里选）">⬆ 升级</button>　';
        return '<button class="pvbtn lvup" disabled style="opacity:.45" title="' + esc(why) + '">⬆ 升级</button>　';
      })() +
      '📈 等级 <b>Lv' + (p.level || 1) + '</b>' +
      '　<span class="eq-ac">经验 ' + xpNow + (xpNext != null ? ' / 下一级需 ' + xpNext : ' / 已满级') + '</span>' +
      (p.feats && p.feats.length ? '　专长：' + p.feats.map(id => (OD.FEATS.find(f => f.id === id) || { name: id }).name).join('、') : '') +
      '</div>' +   // 2026-08-29：上限 20（经验表放开）；死亡角色不可升级
      /* 2026-10-09 用户第 9 条（「效果『变身（荒野形态）』消失」）：效果行本身**按 5e 就该随形态存亡**
         （复原 → 效果结束，战斗日志两行都对），但"德鲁伊还剩几次变形"是**资源**，该常驻可见
         —— 附在这里，玩家不必靠"效果行在不在"判断自己还能不能变。 */
      ((p.wsMax) ? '<div class="pvrow">🐾 荒野形态 <b>' + (p.ws != null ? p.ws : p.wsMax) + '/' + p.wsMax + '</b>' +
        '　<span class="eq-ac">短休或长休恢复（L20 大德鲁伊起无限）</span></div>' : '') +
      (p.hitDiceLeft != null || (p.spellSlotMax && Object.keys(p.spellSlotMax).length)
        ? '<div class="pvrow">🎲 生命骰 d' + (p.hitDiceType || 8) + ' ×' + (p.hitDiceLeft || 0) +
          (p.spellSlotMax && Object.keys(p.spellSlotMax).length ? '　✨ 法术位 ' +
            Object.keys(p.spellSlotMax).map(lv => lv + ' 环 ' + (p.spellSlots[lv] || 0) + '/' + p.spellSlotMax[lv]).join(' · ') : '') +
          // 2026-09-21 术士扫荡：术法点上限读唯一真源 OD.sorceryPointMax（L2 起 = 术士等级）
          ((OD.sorceryPointMax && OD.sorceryPointMax(p)) ? '　🔮 术法点 ' + (p.sp != null ? p.sp : OD.sorceryPointMax(p)) + '/' + OD.sorceryPointMax(p) : '') + '</div>'
        : '') +
      (atts.length ? '<div class="pvhead">' + cardIcon('info', '📊') + ' 属性</div><div class="pvrow">' + atts.join('') + '</div>' : '') +
      '<div class="pvhead">' + cardIcon('bag', '🎒') + ' 装备</div><div class="pvrow">' + eqRows + '</div>' +
      '<div class="pvhead">' + cardIcon('spark', '🃏') + ' 技能熟练项</div><div class="pvrow pc-skillgrid">' + skillHtml +
        (saveHtml ? '</div><div class="pvhead">' + cardIcon('shield', '🛡') + ' 豁免熟练</div><div class="pvrow pc-skillgrid">' + saveHtml : '') + '</div>' +
      (spellHtml ? '<div class="pvhead">' + cardIcon('book', '📚') + ' 法术书</div>' + spellHtml : '') +
      (eff.length ? '<div class="pvhead">' + cardIcon('alert', '⚠') + ' 状态效果</div><div class="pvrow">' + eff.map(esc).join('、') + '</div>' : '') +
      (bless.length ? '<div class="pvhead">' + cardIcon('spark', '✨') + ' 长期祝福 <span class="hint">整场冒险有效 · 休息与回合都不会消</span></div>' +
        '<div class="pvrow">' + bless.map(esc).join('、') + '</div>' : '');
    // 2026-09-02 升级历程：角色卡内容左侧保留，右侧追加"升级历程"面板（创建至今每一级的选择陈列）
    const cardMain = body.innerHTML;
    body.innerHTML = '<div style="display:flex;gap:16px;align-items:flex-start">' +
      '<div style="flex:1 1 54%;min-width:0">' + cardMain + '</div>' +
      '<div style="flex:1 1 46%;min-width:300px;max-height:76vh;overflow:auto;border-left:1px solid var(--line);padding-left:14px">' +
      levelHistoryHtml(p) + '</div></div>';
    const lvBtn = document.getElementById('lvUpBtn');
    if (lvBtn) lvBtn.onclick = () => openLevelUp(p);
    const dnaBtn = document.getElementById('pcDnaBtn');
    if (dnaBtn) dnaBtn.onclick = () => openPlayerDna(p);
    const apBtn = body.querySelector ? body.querySelector('#pcAppearanceSave') : null;
    if (apBtn) apBtn.onclick = () => {
      if (apBtn.disabled) return;
      const ta = body.querySelector ? body.querySelector('#pcAppearance') : null;
      const val = String(ta && ta.value || '').slice(0, 400);
      const hint = body.querySelector ? body.querySelector('#pcAppearanceHint') : null;
      // 角色库同步：队伍成员 id 就是角色 id；按 id → 名字兜底（预设/旧档）
      let c = null;
      try {
        const chars = OD.store && OD.store.getCharacters ? OD.store.getCharacters() : [];
        c = chars.find(x => x && x.id === p.id) || chars.find(x => x && x.name === p.name);
      } catch (e) { c = null; }
      const persist = (prompt) => {
        p.appearance = val;
        p.appearancePrompt = prompt || '';
        if (c) {
          c.appearance = val;
          c.appearancePrompt = prompt || '';
          if (OD.store.saveCharacter) OD.store.saveCharacter(c);
        }
        if (hint) hint.textContent = prompt ? '✓ 已保存，并提炼了英文外貌提示词' : '✓ 已保存，下次 AI 生图生效';
        if (OD.ui && OD.ui.toast) OD.ui.toast(prompt ? '角色外貌已保存（英文提示词已提炼）' : '角色外貌已保存', 'ok');
        apBtn.disabled = false;
      };
      let canRefine = false;
      try { canRefine = !!(OD.artPrompt && OD.artPrompt.refineCharacter && OD.llm && OD.llm.enabled && OD.llm.enabled() && val); } catch (e) { canRefine = false; }
      if (!canRefine) { persist(p.appearance === val ? p.appearancePrompt : ''); return; }
      apBtn.disabled = true;
      if (hint) hint.textContent = '正在提炼英文外貌提示词…';
      OD.artPrompt.refineCharacter(val).then(out => persist(out && out.prompt)).catch(() => persist(''));
    };
    // 2026-09-18 用户⑤：死亡角色的复活按钮（营地同逻辑）——复活后**重开角色卡**刷新状态
    const rvBtn = body.querySelector ? body.querySelector('[data-charrevive]') : null;
    if (rvBtn) rvBtn.onclick = () => {
      const kind = rvBtn.dataset.charrevive;
      if (mpIsGuest()) { guestOp(kind, { playerId: p.id }); OD.ui.closeOverlay(); return; }   // 2026-08-29 客机：房主结算
      if (kind === 'raise') doRaise(p); else doRevive(p);
      if (p.isDead) return;                 // 复活失败（金币不足/环位没了）→ 保持卡片不动，toast 已提示
      OD.ui.closeOverlay();
      showPartyCard(p);                     // 重开一张刷新后的卡（HP/状态/死亡标记同步）
    };
  }
  /* ---------------- 召唤物详情 / 遣散（2026-09-30 `gr188`，用户 item3） ----------------
     用户：「冒险界面，不能遣散（驱逐）召唤物，也不能查看召唤物详情，召唤物应该也能调查才对，做」。
     一个召唤物就是 `s.party` 里带 `summoned:true` 的成员（长休后消散），所以"调查"= 读它的战斗数据，
     "遣散"= 把它从队伍里摘掉（战斗内那套 `dismiss-summon` 技能是同一结果，只是入口在技能条）。 */
  function showSummonCard(x) {
    if (!x || !x.summoned) return;
    const s = OD.session.get();
    const master = (s.party || []).find(p => p && p.id === x.masterId);
    const eff = (x.effects || []).map(e => e && (e.name || e.id)).filter(Boolean);
    const rows = [
      ['归属', master ? ('✨ ' + master.name + ' 的召唤物') : '✨ 无主召唤物（早期版本遗留）'],
      ['生命', (x.hp != null ? x.hp : '—') + (x.maxHp ? ' / ' + x.maxHp : '')],
      ['护甲', 'AC ' + (x.ac != null ? x.ac : '—')],
      ['攻击', 'd20+' + (x.attackBonus || 0)],
      ['伤害', (x.damageDice || '—') + (x.damageBonus ? '+' + x.damageBonus : '')],
      ['攻击方式', x.ranged ? '远程' : '近战'],
      ['特性', [x.undead ? '不死生物（不受常规治疗）' : '', x.proneImmune ? '免疫倒伏' : '',
        (x.attributes && x.attributes.dex) ? '敏捷 ' + x.attributes.dex : ''].filter(Boolean).join('、') || '—'],
      ['持续时间', '直到长休（或主动遣散）']
    ];
    const body = OD.ui.openOverlay(
      '<div class="pc-hero"><span class="pc-big-av">' + esc(x.avatar || '✨') + '</span>' +
      '<div><div class="pc-big-n">' + esc(x.name) + '</div>' +
      '<div class="pc-sub2">✨ 召唤物（长休后消散）</div></div></div>' +
      '<div class="insp-grid">' + rows.map(kv =>
        '<div class="ig-row"><b>' + esc(kv[0]) + '</b><span>' + esc(String(kv[1])) + '</span></div>').join('') + '</div>' +
      (eff.length ? '<div class="insp-line"><b>状态效果</b> ' + esc(eff.join('、')) + '</div>' : '') +
      '<div class="ia-drop"><button class="nav" id="sumDismiss" style="color:var(--danger)">🕊 遣散（驱逐这名召唤物）</button></div>' +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:6px">遣散后它立刻离开队伍，<b>不返还法术位</b>' +
      '（与战斗内「驱逐召唤物」是同一结果）。</div>',
      { title: '✨ ' + x.name, cls: 'popup' });
    const b = body && body.querySelector ? body.querySelector('#sumDismiss') : null;
    if (b) b.onclick = () => { OD.ui.closeOverlay(); dismissSummon(x); };
  }
  /** **遣散召唤物**（in-adventure）：从队伍移除 + 重排 order + 进合并队列告诉 DM。
      客机转发房主（房主权威）；战斗内的「驱逐召唤物」是另一条（battle.js 的 dismiss-summon 技能）。 */
  function dismissSummon(x, byPlayer) {
    const s = OD.session.get();
    if (!x || !x.summoned) return false;
    if (mpIsGuest() && byPlayer == null) return guestOp('dismiss', { playerId: x.id });
    const i = (s.party || []).indexOf(x);
    const idx = i >= 0 ? i : (s.party || []).findIndex(p => p && p.id === x.id);
    if (idx < 0) return false;
    const name = x.name;
    s.party.splice(idx, 1);
    s.party.forEach((m, k) => { if (m) m.order = k; });
    /* 它带来的持久效果也一并撤掉（`persist:true` 的召唤增益不应留在已消失的召唤物上——
       召唤物对象本身已不在队伍，这里只是防止别处还持有引用时读到过期状态）。 */
    x.effects = [];
    appendSys('🕊 ' + esc(byLabel(byPlayer)) + esc(name) + ' 被遣散——离开了队伍', 'item');
    logEvent('status', x.id, 'summoned', 'dismissed', { targetName: name, cause: '队伍主动遣散了召唤物' });
    stageAdd({ type: 'dismiss', summonName: name, player: byPlayer || mpSelfName() || '' });
    renderSide();
    return true;
  }

  /** 升级历程面板 HTML：逐级陈列（每级标题 + 子职业/专长含属性加点/习得法术/兼职） */
  function levelHistoryHtml(p) {
    const log = p.levelLog || [];
    const head = '<div class="pvhead" style="margin-top:2px">📜 升级历程 <span class="hint">自创建起逐级记录</span></div>';
    if (!log.length) {
      const syn = ['初始档案（无逐级记录）'];
      if (p.subclass) { const nm = subclassNameOf(p, null); if (nm) syn.push('子职业：' + nm); }
      if (p.feats && p.feats.length) syn.push('专长：' + p.feats.map(id => (OD.FEATS.find(f => f.id === id) || { name: id }).name).join('、'));
      return head + '<div class="pvtext" style="color:var(--text-dim);line-height:1.8">' + syn.map(esc).join('<br>') +
        '<br><br>该角色为预设/早期档案——此后每次升级将自动记录（专长与加点/习得法术/子职业/兼职）。</div>';
    }
    return head + log.map(en =>
      '<div style="margin:8px 0"><div style="font-weight:bold;color:var(--accent)">Lv' + en.lv +
      (en.title ? '　' + esc(en.title) : '') + '</div>' +
      (en.lines && en.lines.length
        ? '<div style="margin-top:3px;font-size:12px;line-height:1.7;color:var(--text-sub)">' +
          en.lines.map(l => '· ' + l).join('<br>') + '</div>' : '') + '</div>'
    ).join('<div style="border-top:1px dashed var(--line)"></div>');
  }

  /** 把"区域事实上在这里"的 NPC **落成会话副本**（2026-09-26 用户第 4 项）。
      会话副本 = 态度/状态/货物独立于数据源的那一份（`s.npcs`，随存档持久化）。
      · 已经在 `s.npcs` 里 ⇒ **原样返回那一份**（绝不覆盖：态度变化、商人库存、战斗死亡记录都在里面）；
      · 不在 ⇒ 按 `changeRegion` 的同一套默认值补一份并挂进 `s.npcs`——否则卡片画出来，
        点「聊天 / 交易 / 攻击」时 `s.npcs.find(...)` 找不到人（按钮点了没反应）。
      ⚠ 不在这里调 `OD.ensureNpcCombat`（那是会吃 `Math.random` 的重活，且 `changeRegion` 的构造路径
        本来就不调它；龙套的登场路径 `spawnBitpart` 才显式调）。 */
  function materializeNpc(n) {
    const s = OD.session.get();
    if (!n || !n.id) return n || {};
    const hit = (s.npcs || []).find(x => x.id === n.id);
    if (hit) return hit;
    /* 2026-09-28 `gr166`：DM 即兴新增的 NPC（`newWorld.residents`）也走同一套——
       role 命中货架词表就开店，否则原样（`OD.asMerchant` 只在命中时改动）。 */
    const copy = Object.assign({}, OD.asMerchant(n, OD.merchantStockLevel(s.regionLevel, OD.partyLevelOf(s))), {
      attitude: n.attitude != null ? n.attitude : 50,
      status: n.status || 'active'
    });
    (s.npcs = s.npcs || []).push(copy);
    return copy;
  }

  /** 右栏：队伍/世界知识（列表） */
  function renderRight() {
    const s = OD.session.get();
    const box = $('sideContentR');
    box.innerHTML = '';
    if (mpIsGuest()) box.innerHTML = mpGuestHint();   // 2026-08-29 客机说明条（面板内容与房主一致，仅此条区分角色）
    if (curR === 'party') {
      // 2026-08-30 任务区已移出队伍面板（内容多时盖住角色）——独立面板：顶部 📜 任务 按钮（btnQuests → openQuests）
      // 召唤物不混排（2026-08-22 用户）：挂在召唤者名片内部靠下（masterId 匹配），悬浮 title 查看；
      // 无归属的旧召唤物渲染到列表末尾小区域
      const members = s.party.filter(p => !p.summoned);
      const summonsBy = {};
      s.party.forEach(p => { if (p.summoned && p.masterId) (summonsBy[p.masterId] = summonsBy[p.masterId] || []).push(p); });
      const orphans = s.party.filter(p => p.summoned && !p.masterId);
      /* 2026-09-30 `gr188`（用户 item3）：「不能查看召唤物详情，召唤物应该也能调查才对」
         ⇒ 召唤物胶囊**可点**（打开详情卡：属性/效果/归属 + 遣散），不再是只有 title 的一行小字。 */
      const sumRow = x => '<span class="pc-sum" data-sum="' + esc(x.id) + '" style="cursor:pointer" title="' +
        esc(x.name + '：HP ' + x.hp + '/' + x.maxHp + ' · AC ' + x.ac + ' · 攻 +' + x.attackBonus + ' · 伤害 ' + x.damageDice +
          (x.undead ? ' · 不死生物（不受常规治疗）' : '') + '——点击调查 / 遣散') + '">' +
        x.avatar + ' ' + esc(x.name) + '</span>';
      members.forEach(p => {
        const pct = Math.round(p.hp / p.maxHp * 100);
        const su = summonsBy[p.id] || [];
        // 2026-08-31 用户：显示当前操纵角色玩家名（owner='ai' → AI；owner='host' 单人/未映射 → 不显示）
        const ownerTag = p.owner && p.owner !== 'host'
          ? (p.owner === 'ai'
              ? '<span class="badge" title="当前由 AI 操纵">🤖 AI</span>'
              : '<span class="badge gold" title="当前操纵玩家">👤 ' + esc(p.owner) + '</span>')
          : '';
        box.innerHTML +=
          '<div class="party-card" data-pid="' + esc(p.id) + '">' +
          '<div class="pc-r1"><span>' + esc(p.avatar) + '</span><span class="pc-n">' + esc(p.name) + '</span>' +
          ownerTag +
          // 2026-08-29 经验值：队伍共享池——累计 XP 已超过角色等级 → 可升级标记
          (OD.levelFromXp(s.xp || 0) > (p.level || 1) ? '<span class="badge gold">⬆ 可升级</span>' : '') +
          '<span class="state-tag">' + (p.state || '') + '</span></div>' +
          '<div class="pc-sub">' + esc(p.race) + ' · ' + esc(p.cls) +
          (p.spells ? ' · 施法者' : '') + '</div>' +
          '<div style="margin:6px 0 2px;font-size:11px;color:var(--text-sub)">HP ' + p.hp + '/' + p.maxHp +
          '　AC ' + p.ac + '　攻 ' + p.attackBonus +
          '　' + esc((p.classes || [{ cls: p.cls, level: p.level || 1 }]).map(x => ((OD.CLASSES.find(k => k.id === OD.clsId(x.cls) || k.name === x.cls) || {}).name || x.cls) + ' Lv' + x.level).join(' + ')) +
          (p.subclass ? '　🎖 ' + esc(((OD.SUBCLASSES[spellCls(p)] || []).find(x => x.id === p.subclass) || {}).name || p.subclass) : '') + '</div>' +
          '<div class="hpbar"><div class="hpfill' + (pct < 35 ? ' low' : '') + '" style="width:' + pct + '%"></div></div>' +
          (su.length ? '<div class="pc-sums">✨ ' + su.map(sumRow).join('') + '</div>' : '') + '</div>';
      });
      if (orphans.length) {
        box.innerHTML += '<div class="pc-sums" style="margin-top:6px">✨ 无主召唤物：' + orphans.map(sumRow).join('') + '</div>';
      }
      /* 2026-10-09 用户第 27/28 条（真机：「打着打着，不能给 AI 队友点升级了，**角色卡都点不开了**，
         只有房主的角色卡可以点开」+「队伍里谁都可以点任何人的角色卡，只是升级按钮阻断他人点击即可」）：
         原来用 `data-i = p.order` 当**数组下标**去取 `s.party[i]` —— order 是"槽位序号"，与数组下标
         并不总是相等（满员/召唤插队/接管等路径会造成错位），取到 undefined 时卡片**静默不弹**。
         ⇒ 改成**按 id 查**（与同文件其它地方一致），并且卡片层**不设任何权限**（权限只留给升级按钮）。 */
      box.querySelectorAll('.party-card').forEach(el => {
        el.onclick = () => {
          const p = s.party.find(x => x && x.id === el.dataset.pid);
          if (!p) { OD.ui.toast('找不到这名队员（数据可能已刷新，重开面板试试）', 'warn'); return; }
          showPartyCard(p);
        };
      });
      /* gr188 item3：召唤物胶囊 → 详情卡（stopPropagation：别冒泡到主人的角色卡） */
      box.querySelectorAll('[data-sum]').forEach(el => {
        el.onclick = (ev) => {
          if (ev && ev.stopPropagation) ev.stopPropagation();
          const x = s.party.find(p => p && p.id === el.dataset.sum);
          if (x) showSummonCard(x);
        };
      });
    } else if (curR === 'interact') {
      // 交互：当前区域 NPC（列表 + 调查/聊天/交易/攻击）+ 选中 NPC 的聊天框（子 API 占位，可关闭）
      // 数据 = session.npcs 副本（态度/状态独立，死亡剔除）
      // 2026-08-30 用户：怪物不进交互列表（LLM 生成的"地精斥候/地精首领"等漏网——显示层兜底过滤；
      // 潜在敌人请看「威胁」面板）
      /* 2026-09-25 真机修（用户：「NPC 还是扎堆在初始地区，这是数据层面就坏了吗？」）：
         **数据层没坏**（实测 51 区域 / 92 人各有归属、名册完全一致）；坏的是这里——
         原来只过滤"没死 + 不是怪物名"，**没按区域过滤** ⇒ 全档 92 人都被列进「附近 NPC」，
         走到哪个区域看到的都是同一大堆人。现在走唯一真源 `OD.npcsInRegion`。 */
      const curCamp = OD.store.findCampaign(s.campaignId);
      /* ⚠ 2026-09-26 用户第 4 项：「明明冒险书设定里有 NPC，交互面板上实际是空的，而 DM 还以为这有人」。
         这一行附近原来有两个**静默吃掉真人**的口子：
           ① 怪物名过滤把长 role 里的怪物名（"古董店店主兼**眼魔**间谍"）当怪物 ⇒ 改成 `OD.isMonsterNpc`；
           ② 要求 NPC **同时**出现在会话副本 `s.npcs` 里 —— 而名册按区域重建（且内置书的
              「老Xoblob商店」`region.npcs` 本来就是空的，人靠 `npc.region` 归属）⇒ 区域事实里有、
              会话副本里没有的人被整批丢掉。现在**以 `OD.npcsInRegion`（唯一真源）为准**，
              不在会话副本里的**就地补一份副本**（态度/货物与 changeRegion 同一套默认值），
              否则卡片画出来、点「聊天/交易」却找不到对象（点了没反应）。 */
      const hereNpcs = OD.npcsInRegion(s, curCamp, s.regionId).map(n => materializeNpc(n));
      /* 2026-09-29 `gr173` 用户：「死掉的 NPC 不应该被剔除【交互】列表——队伍一旦有复生术可以复活，
         尸体还能用「死者交谈」」⇒ 只过滤**怪物**（识别成 stat block 的那些），死者/濒死者都留着。 */
      /* 2026-09-30 `gr188`（用户 H3）：「死者交谈对怪物尸体只对人，需要把龙/夺心魔的尸体也开放」
         ⇒ **死掉的怪物尸体也进交互列表**（它是尸体，不是"可交谈的活怪"）；活着的怪物照旧不进
         （gr173 用户拍板：「夺心魔更偏向一种怪物而不是可互动的 NPC」）。 */
      const npcs = hereNpcs.filter(n => !OD.isMonsterNpc(n) || n.status === 'dead');
      if (!npcs.length) {
        box.innerHTML = '<div class="sq-empty">当前区域没有可互动的 NPC。</div>';
        return;
      }
      // 2026-09-12 修（用户实测「战斗无法结束」）：npcSel 会**悬空**——选中的 NPC 一旦死亡/被过滤出列表
      // （上面 filter 掉了 dead 与怪物名），它的卡片连同内联聊天框都不再渲染 → 下面的
      // `$('ncClose').onclick` 取到 null → 抛 Uncaught TypeError → **中断 battleEnded 的后续流程**
      // （切回冒险界面那步没跑）→ 表现成"打完架出不来"。这里先清掉失效的选中项。
      if (npcSel && !npcs.some(n => n.id === npcSel.id)) npcSel = null;
      // 2026-08-30 用户：旧顶部聊天面板废弃（聊天内容走中间主聊天区）——输入框/发送/关闭嵌在对应 NPC 卡片下方
      box.innerHTML = '<div class="listhead">附近 NPC · ' + npcs.length + '（点击聊天 / 商人可交易' +
        (npcs.some(n => n.status === 'dead' || n.status === 'down') ? '；☠ 尸体与 ⚖ 濒死者仍留在列表里（可复生术 / 死者交谈 / 处决）' : '') + '）</div>';
      npcs.forEach(n => {
        /* gr190：档位收口到 `OD.attitudeBand`（唯一真源）——< 0 是新增的"仇视"段。 */
        const _ab = OD.attitudeBand(n.attitude);
        const attTag = _ab.label ? '<span class="badge' + (_ab.cls ? ' ' + _ab.cls : '') + '">' + _ab.label + '</span>' : '';
        // 2026-08-31 阵营徽标：中立（含中立1/2/3 分组）= 灰色；具体阵营 = 金色（战斗只拉同阵营）
        const fBadge = n.faction && n.faction !== '中立'
          ? '<span class="badge' + (/^中立/.test(n.faction) ? '" title="中立：不主动加入战斗，谁打他他打谁" style="color:var(--text-sub)"' : ' gold" title="同阵营 NPC 会一起参战"') + '>🏴 ' + esc(n.faction) + '</span>'
          : (n.faction === '中立' ? '<span class="badge" title="中立：不主动加入战斗" style="color:var(--text-sub)">⚖ 中立</span>' : '');
        // 2026-09-11 态度原因投影：悬浮卡片可见"为什么他讨厌你"
        // （从世界日志派生——npc.attitude 仍是权威数字，不改类型，13 个读取点不受影响）
        const _rs = attitudeReasons(n.id, 1)[0];
        const attTitle = _rs
          ? ' title="态度 ' + _rs.from + '→' + _rs.to + '（第 ' + _rs.turn + ' 回合）' + esc(_rs.cause || '') + '"'
          : '';
        box.innerHTML += '<div class="party-card npc-card" data-npc="' + esc(n.id) + '"' + attTitle + '>' +
          '<div class="pc-r1">' + (n.portrait
            ? '<span class="npc-portrait"><img src="' + esc(n.portrait) + '" alt=""></span>'
            : '<span>' + esc(n.avatar) + '</span>') + '<span class="pc-n">' + esc(n.name) + '</span>' +
          (n.merchant ? '<span class="badge gold">商人</span>' : '') + fBadge + attTag +
          '<span class="state-tag"></span></div>' +
          '<div class="pc-sub">' + esc(n.role) + (n.level ? ' · Lv' + n.level : '') + '</div>' +
          /* 2026-09-30 gr199（用户真机）：「交互面板，额外把血量、态度加在每个 NPC 的小块儿面板上」。
             HP 的唯一真源 = npcHp/npcMaxHp（与调查卡同源，尸体显示 0）；态度 = 顶层 attitude + OD.attitudeBand 档位。 */
          '<div class="npc-vitals">' +
            (function () {
              const mx = Number(npcMaxHp(n)) || 0, cur = npcHp(n);
              const r0 = mx > 0 ? Math.max(0, Math.min(1, cur / mx)) : 0;
              const col = r0 > 0.5 ? '#4caf50' : r0 > 0.25 ? 'var(--gold)' : 'var(--danger)';
              return '<span class="npc-hp" title="HP ' + cur + (mx ? ' / ' + mx : '') + '"><i class="npc-hpfill" style="width:' +
                Math.round(r0 * 100) + '%;background:' + col + '"></i></span>' +
                '<span class="npc-hptext">HP ' + cur + (mx ? ' / ' + mx : '') + '</span>';
            })() +
            (function () {
              const att = n.attitude != null ? n.attitude : 50;
              const band = OD.attitudeBand ? OD.attitudeBand(att) : { label: '' };
              return '<span class="npc-att" title="态度 ' + att + '">⚖ 态度 ' + att +
                (band && band.label ? '（' + band.label + '）' : '') + '</span>';
            })() +
          '</div>' +
          '<div class="npc-dna-line"><button class="npc-dna-badge" data-act="dossier" data-npc="' + esc(n.id) + '">🧬 ' +
            (n.dossier && n.dossier.known ? ('印象 ' + (n.dossier.attitude != null ? n.dossier.attitude : n.attitude || 50)) : '未了解') +
            '</button></div>' +
          (function () {
            /* 2026-10-09 用户第 5/6/7 条：**死人/打晕的人不能交谈、不能被攻击**——
               判据走唯一真源 `npcFightState(n)`（'dead' / 'down' / ''），别在这里自己再判一遍 status。
               · 聊天 / 偷窃 / 攻击：死人一律置灰；打晕（濒死）也不能聊、不能偷、不能开战；
               · 交易：死商人照旧不给（gr188：东西已落到尸体上，走【地面】搜刮）；
               · 死者交谈 / 复生 / 处决**不在这一排**（走交互卡与【地面】的专属入口），不受影响。 */
            const fs = npcFightState(n);
            const dead = fs === 'dead', dwn = fs === 'down';
            const dis = (txt, why) => '<button class="pvbtn" disabled style="opacity:.45" title="' + esc(why) + '">' + txt + '</button>';
            const talkNtf = dead ? '已经死了——想说话要用【💬 死者交谈】（先施放该法术）' : dwn ? '已被打晕（非致命·濒死）——不能交谈' : '';
            const atkNtf = dead ? '已经死了——尸体不会被拉进战斗' : dwn ? '已倒地（非致命打晕）——不能开战，想处置用【处决】' : '';
            return '<div class="npc-actions">' +   // 2026-09-01 5 按钮改 4+1 布局（调查/聊天/交易/偷窃一行，攻击独立一行——原 5 个挤窄后文字竖排）
              '<button class="pvbtn" data-act="inspect" data-npc="' + esc(n.id) + '">调查</button>' +
              ((dead || dwn) ? dis('聊天', talkNtf)
                : '<button class="pvbtn' + (npcSel && npcSel.id === n.id ? ' on' : '') + '" data-act="chat" data-npc="' + esc(n.id) + '">' +
                  (npcSel && npcSel.id === n.id ? '聊天中' : '聊天') + '</button>') +
              (n.merchant && !dead && n.attitude >= 20 ? '<button class="pvbtn" data-act="trade" data-npc="' + esc(n.id) + '">交易</button>' : '') +
              (dead ? dis('偷窃', '对尸体没有"偷窃"这回事——走【🎒 地面】搜刮')
                : dwn ? dis('偷窃', '对方已经倒地——趁人之危的搜刮走【🎒 地面】') :
                '<button class="pvbtn" data-act="steal" data-npc="' + esc(n.id) + '" style="color:var(--gold)">偷窃</button>') +
              ((dead || dwn) ? dis('攻击', atkNtf)
                : '<button class="pvbtn npc-act-fight" data-act="fight" data-npc="' + esc(n.id) + '" style="color:var(--danger)">攻击</button>') +
              '</div>';
          })() +
          // 2026-08-30 用户：聊天输入框/发送/关闭嵌在被聊 NPC 的卡片下方（旧顶部面板删除）
          (npcSel && npcSel.id === n.id
            ? '<div class="npc-inline-chat"><input type="text" id="npcChatText" placeholder="对 ' + esc(n.name) + ' 说话…">' +
              '<button class="nav primary" id="ncSend" style="padding:6px 12px">发送</button>' +
              '<button class="pvbtn" id="ncClose">✕ 关闭</button></div>' : '') +
          '</div>';
      });
      box.querySelectorAll('[data-act]').forEach(btn => {
        btn.onclick = () => {
          /* 先查会话副本（`materializeNpc` 已保证在场的都在），
             再退回**本次渲染的那一份**——任何"副本没挂上"的异常都不该让按钮变成哑巴。 */
          const n = (s.npcs || []).find(x => x.id === btn.dataset.npc) ||
            npcs.find(x => x.id === btn.dataset.npc);
          if (!n) return;
          if (btn.dataset.act === 'inspect') inspectNpc(n);
          else if (btn.dataset.act === 'dossier') openNpcDossier(n);
          else if (btn.dataset.act === 'chat') {
            // 2026-08-30：聊天按钮 = 开关（再点关闭）
            if (npcSel && npcSel.id === n.id) closeNpcChat();
            else if (mpIsGuest()) openNpcChatGuest(n);
            else openNpcChat(n);
          }
          else if (btn.dataset.act === 'trade') openTrade(n);
          else if (btn.dataset.act === 'steal') openSteal(n);   // 2026-09-01 偷窃面板
          else if (btn.dataset.act === 'fight') fightNpc(n);
        };
      });
      // 卡片内联聊天输入绑定（2026-08-30：旧顶部面板删除——输入框随卡片渲染）
      if (npcSel) {
        // 防御：卡片可能因任何原因没渲染（死亡过滤/怪物名/未来新增的过滤条件）——渲染异常不该连累调用方流程
        const _ncClose = $('ncClose'), _ncSend = $('ncSend'), _ncText = $('npcChatText');
        if (_ncClose) _ncClose.onclick = closeNpcChat;
        if (_ncSend) _ncSend.onclick = () => sendNpcChat();
        if (_ncText && _ncText.addEventListener) _ncText.addEventListener('keydown', e => { if (e.key === 'Enter') sendNpcChat(); });
      }
    } else if (curR === 'ground') {
      /* 2026-09-30 `gr188`（用户 H1）：**地面**——这一片区域里所有能薅的东西。
         两类来源、一份口径（`OD.corpsesInRegion` / `OD.groundPilesIn`），别在 UI 里重算。 */
      box.innerHTML += groundHtml(s);
      bindGround(box);
    } else if (curR === 'threats') {
      // 2026-08-30 用户：潜在威胁单独面板（档案预设遭遇情报——敌人构成/触发词，只读展示不触发）
      box.innerHTML += enemyIntelHtml(s);
    }
  }
  /* ---------------- 地面：尸体重搜刮 / 散落物（2026-09-30 `gr188`，用户 H1） ----------------
     「现在打死人身上的东西还在原主背包里，缺『打完捡尸』闭环」+「盟友/NPC 掉落按 5e·BG3 口径
     （落地变红、被同阵营发现掉态度）」+「野生/无人认领物品」。
     两类来源、唯一真源在 data.js：① 尸体容器 = 本区域 `status==='dead'` 的 NPC（含怪物尸体）；
     ② 散落物 = `s.newWorld.ground[]`（newWorld kind:'loot'，无主）。UI 不许自己再算一遍。 */
  const LOOT_WITNESS_PENALTY = 15;   // 被同阵营活人看见搜刮尸体：态度 −15（5e/BG3 口径，单次）
  function groundHtml(s) {
    const camp = OD.store.findCampaign(s.campaignId);
    const corpses = OD.corpsesInRegion(s, camp, s.regionId);
    const piles = OD.groundPilesIn(s, s.regionId);
    if (!corpses.length && !piles.length) {
      return '<div class="sq-empty">这一片没有可以薅的东西。<br><span style="font-size:11px">' +
        '打倒的人与怪会留下尸体（随身物品留在尸体上）；DM 叙事里出现的散落货物也会列在这儿。</span></div>';
    }
    const head = '<div class="listhead">🎒 这片可薅 · ' + (corpses.length + piles.length) + ' 处（☠ 尸体 = 有主·落地变红；📦 散落物 = 无主）</div>';
    return head + corpses.map(c => groundCardHtml(c, false)).join('') + piles.map(g => groundCardHtml(g, true)).join('');
  }
  /** 一处可薅点的卡片：标题 + 物品/金币逐项「取」+ 尸体专属【调查】【死者交谈】 */
  function groundCardHtml(c, isPile) {
    const l = OD.lootOf(c);
    const empty = !l.items.length && !l.gold;
    const title = isPile
      ? ('📦 ' + esc(c.name || '散落物') + (c.note ? ' <span class="hint">' + esc(c.note) + '</span>' : ''))
      : ('☠ ' + esc(c.name || '尸体') +
        ((c.monsterName || c.monster) ? '（' + esc(c.monsterName || c.monster) + '·怪物）' : '') +
        (c.role && !OD.isMonsterNpc(c) ? ' <span class="hint">' + esc(c.role) + '</span>' : ''));
    const own = isPile
      ? '<span class="badge green" title="野生/无人认领：拿走不掉态度">无主</span>'
      : (c.faction && !/^中立/.test(c.faction)
        ? '<span class="badge gold" title="有主：被同阵营活人看见会掉态度（态度 −' + LOOT_WITNESS_PENALTY + '）">🏴 ' + esc(c.faction) + '</span>'
        : '<span class="badge" style="color:var(--text-sub)" title="中立：没有同阵营的人会记恨">中立</span>');
    const rows = [];
    (c.inventory || []).forEach((id, i) => {
      const it = OD.findItem(id) || { name: id };
      /* 用户 H1 口径「落地变红」：有主尸体上的物品**标红**（拿走 = 搜刮，被同阵营看见掉态度）；
         散落物是无人认领的，保持正常色。 */
      rows.push('<div class="ia-row"><span class="ia-p"' + (isPile ? '' : ' style="color:var(--danger)" title="有主物品（落地变红）：拿走 = 搜刮尸体"') + '>' +
        (isPile ? '📦 ' : '🫳 ') + esc(it.name) + '</span>' +
        '<button class="pvbtn" data-loot="' + esc(c.id) + '" data-k="' + (isPile ? 'p' : 'c') + '" data-i="' + i + '">取</button></div>');
    });
    if (l.gold) {
      rows.push('<div class="ia-row"><span class="ia-p"' + (isPile ? '' : ' style="color:var(--gold)"') + '>💰 ' + l.gold + ' gp</span>' +
        '<button class="pvbtn" data-loot="' + esc(c.id) + '" data-k="' + (isPile ? 'p' : 'c') + '" data-gold="1">取</button></div>');
    }
    const acts = [];
    if (!empty) acts.push('<button class="pvbtn" data-loot="' + esc(c.id) + '" data-k="' + (isPile ? 'p' : 'c') + '" data-all="1">全部收取</button>');
    if (!isPile) {
      acts.push('<button class="pvbtn" data-ginspect="' + esc(c.id) + '">调查</button>');
      /* H3：怪物尸体的【死者交谈】入口与人的尸体**同一个**（`doDeadTalk` 同一实现）——
         用户：「死者交谈对怪物尸体只对人，需要把龙/夺心魔的尸体也开放」。 */
      const sp = OD.gateSpellOf && OD.gateSpellOf('speak-with-dead');
      const canTalk = !!(sp && OD.gateSpellUsable(OD.session.get(), sp));
      const talked = c.deadTalkDay === (OD.session.get().day || 1);
      if (canTalk && !talked) acts.push('<button class="pvbtn" data-gtalk="' + esc(c.id) + '">💬 死者交谈</button>');
    }
    return '<div class="entry-box ground-card"><div class="e-n">' + title + ' ' + own + '</div>' +
      (empty ? '<div class="e-b" style="color:var(--text-dim)">已经空了（尸体还在原地）。</div>' : rows.join('')) +
      (acts.length ? '<div class="ia-drop">' + acts.join(' ') + '</div>' : '') + '</div>';
  }
  function bindGround(box) {
    box.querySelectorAll('[data-loot]').forEach(btn => {
      btn.onclick = () => {
        const d = btn.dataset;
        const fn = d.k === 'p' ? lootPile : lootCorpse;
        fn(d.loot, d.i, !!d.all, !!d.gold);
      };
    });
    box.querySelectorAll('[data-ginspect]').forEach(btn => {
      btn.onclick = () => {
        const n = (OD.session.get().npcs || []).find(x => x.id === btn.dataset.ginspect);
        if (n) inspectNpc(n);
      };
    });
    box.querySelectorAll('[data-gtalk]').forEach(btn => {
      btn.onclick = () => {
        const n = (OD.session.get().npcs || []).find(x => x.id === btn.dataset.gtalk);
        if (n) doDeadTalk(n);
      };
    });
  }
  /** 搜刮一具尸体（`idx` = 第几件 / `all` = 全部 / `goldOnly` = 只拿钱）。
      有主 ⇒ 调 `witnessLoot`（同阵营活人看见掉态度，**一具尸体只算一次**）。
      客机：转发房主结算（乐观无本地变更，等快照覆盖）。 */
  function lootCorpse(nid, idx, all, goldOnly, byPlayer) {
    const s = OD.session.get();
    const n = (s.npcs || []).find(x => x && x.id === nid);
    if (!n || n.status !== 'dead') return 0;
    if (mpIsGuest() && byPlayer == null && guestOp('loot', { targetId: nid, k: 'c', i: idx, all: !!all, gold: !!goldOnly })) return 0;
    const taken = []; let g = 0;
    if (all) {
      taken.push.apply(taken, n.inventory || []);
      g = Math.max(0, Number(n.gold) || 0);
      n.inventory = []; n.gold = 0;
    } else if (goldOnly) {
      g = Math.max(0, Number(n.gold) || 0); n.gold = 0;
    } else {
      const i = Number(idx);
      if (!(i >= 0) || i >= (n.inventory || []).length) return 0;
      taken.push(n.inventory.splice(i, 1)[0]);
    }
    if (!taken.length && !g) return 0;
    taken.forEach(id => s.inventory.push(id));
    if (g) OD.session.addGold(s, g);
    witnessLoot(n);   // 有主尸体：同阵营活人看见掉态度（中立/无主不算）
    const label = (taken.length ? taken.map(id => ((OD.findItem(id) || { name: id }).name)).join('、') : '') +
      (g ? (taken.length ? ' + ' : '') + g + ' gp' : '');
    appendSys('🫳 ' + esc(byLabel(byPlayer)) + '搜刮了 ' + esc(n.name) + '：' + esc(label) + '（已入共享背包）', 'item');
    stageAdd({ type: 'loot', groundName: n.name, targetKind: '尸体', items: label, player: byPlayer || mpSelfName() || '' });
    renderSide();
    return taken.length + (g ? 1 : 0);
  }
  /** 薅一处散落物（无主，不掉态度）——与尸体同一套动作，只是不调 `witnessLoot`。 */
  function lootPile(pid, idx, all, goldOnly, byPlayer) {
    const s = OD.session.get();
    const p = OD.ground(s).find(x => x && x.id === pid);
    if (!p) return 0;
    if (mpIsGuest() && byPlayer == null && guestOp('loot', { targetId: pid, k: 'p', i: idx, all: !!all, gold: !!goldOnly })) return 0;
    const taken = []; let g = 0;
    if (all) {
      taken.push.apply(taken, p.inventory || []);
      g = Math.max(0, Number(p.gold) || 0);
      p.inventory = []; p.gold = 0;
    } else if (goldOnly) {
      g = Math.max(0, Number(p.gold) || 0); p.gold = 0;
    } else {
      const i = Number(idx);
      if (!(i >= 0) || i >= (p.inventory || []).length) return 0;
      taken.push(p.inventory.splice(i, 1)[0]);
    }
    if (!taken.length && !g) return 0;
    taken.forEach(id => s.inventory.push(id));
    if (g) OD.session.addGold(s, g);
    if (OD.isLootedEmpty(p)) p.emptied = true;   // 薅空 ⇒ 从列表消失（尸体则**留原地**，还要复生/交谈）
    const label = (taken.length ? taken.map(id => ((OD.findItem(id) || { name: id }).name)).join('、') : '') +
      (g ? (taken.length ? ' + ' : '') + g + ' gp' : '');
    appendSys('📦 ' + esc(byLabel(byPlayer)) + '收走了「' + esc(p.name) + '」：' + esc(label) + '（已入共享背包）', 'item');
    stageAdd({ type: 'loot', groundName: p.name, targetKind: '散落物', items: label, player: byPlayer || mpSelfName() || '' });
    renderSide();
    return taken.length + (g ? 1 : 0);
  }
  /** 搜刮有主尸体的目击判定（5e·BG3）：**同阵营活人**在场才掉态度，一具尸体只算一次。
      中立尸体 / 散落物不触发（"谁打他他打谁"的中立者没有阵营会记恨）。 */
  function witnessLoot(n) {
    if (!n || n.lootSeen) return [];
    n.lootSeen = true;
    const s = OD.session.get();
    const fac = n.faction;
    if (!fac || /^中立/.test(fac)) return [];
    const camp = OD.store.findCampaign(s.campaignId);
    const mates = OD.npcsInRegion(s, camp, s.regionId).filter(x => x && x.id !== n.id &&
      x.status === 'active' && x.faction === fac && !OD.isMonsterNpc(x));
    if (!mates.length) return [];
    mates.forEach(x => {
      const prev = Number(x.attitude) || 50;
      x.attitude = OD.attitudeClamp(prev - LOOT_WITNESS_PENALTY);   // gr190
      logEvent('attitude', x.id, prev, x.attitude, { targetName: x.name, cause: '看见你搜刮同阵营的 ' + n.name });
    });
    appendSys('⚠ 你当着 ' + mates.map(x => esc(x.name)).join('、') + ' 的面搜刮了 ' + esc(n.name) +
      ' 的遗物——' + esc(fac) + ' 的人记住了这件事（态度 −' + LOOT_WITNESS_PENALTY + '）', 'warn');
    return mates.map(x => x.name);
  }
  /** 系统消息里的操作者前缀（房主本地/客机名字都有；空则不带） */
  function byLabel(byPlayer) {
    const n = byPlayer || mpSelfName() || '';
    return n ? '[' + n + '] ' : '';
  }

  /** 潜在威胁情报 HTML（2026-08-30 提取：交互面板移除 → 「威胁」面板；客机用快照 campaignInfo.encounters） */
  function enemyIntelHtml(s) {
    const camp = OD.store.findCampaign ? OD.store.findCampaign(s.campaignId) : null;
    const encs = OD.allEncounters(s, camp);   // 2026-09-14：含运行时新建的威胁（DM 即兴引入的也要在面板上）
    /* 2026-10-19 用户：非剧情遭遇**不列敌人明细**（它们不是"已知威胁"，只是街头/野外随时可能发生的事），
       但要让玩家知道"这个世界会还手"——只给一句数量与缘由。 */
    /* 2026-10-20 用户第 6 条：剧情 / 非剧情**分两段列**，不再把非剧情缩成一句脚注。 */
    const amb = (function () {
      try { return (OD.ambientEncounters ? OD.ambientEncounters(s, camp) : []) || []; } catch (e) { return []; }
    })();
    if (!encs.length && !amb.length) return '<div class="sq-empty">当前没有已知的潜在威胁。<br><span style="font-size:11px">探索、对话或 DM 描述可能揭示更多情报。</span></div>';
    const plotHtml = encs.length
      ? '<div class="listhead">⚠ 潜在威胁 · 📖 剧情遭遇 · ' + encs.length + '（预设/即兴 · 可通过对话/行动触发 · 会推进剧情）</div>' +
        encs.map(e => {
          const foes = (e.enemies || []).map(x => esc(x.type) + '×' + x.count).join('、');
          return '<div class="entry-box"><div class="e-n">' + esc(e.label) +
            (e.level ? ' <span class="badge">Lv' + e.level + '</span>' : '') + '</div>' +
            (foes ? '<div class="e-b">' + foes + '</div>' : '') +
            '<div class="pvtext" style="color:var(--text-dim);font-size:11px">触发：' +
            esc(((e.trigger && e.trigger.keywords) || []).join(' / ') || '由 DM 决定') + '</div></div>';
        }).join('')
      : '<div class="listhead">⚠ 潜在威胁 · 📖 剧情遭遇 · 0</div><div class="sq-empty">当前没有已知的剧情遭遇。<br><span style="font-size:11px">探索、对话或 DM 描述可能揭示更多情报。</span></div>';
    const ambHtml = amb.length
      ? '<div class="listhead" style="margin-top:14px">🌍 非剧情遭遇 · ' + amb.length + '（随时可触发 · 不推进剧情）</div>' +
        '<div class="pvtext" style="color:var(--text-dim);font-size:11px;margin:-2px 0 6px">违反当地规矩（偷窃 / 斗殴 / 杀人）或在街头、野外久留、赶路时，可能有警卫、巡捕、地痞或野兽找上门。它们<b>不进任务、不解锁区域、不记通关</b>。</div>' +
        amb.map(function (e) {
          return '<div class="entry-box ambient"><div class="e-n">🌍 ' + esc(e.label || '（未命名遭遇）') +
            ' <span class="badge">环境事件</span></div><div class="pvtext" style="color:var(--text-dim);font-size:11px">触发：违反当地规矩 / 在危险街区久留 / 赶路 · 由 DM 按情境触发</div></div>';
        }).join('')
      : '';
    return '<div>' + plotHtml + ambHtml + '</div>';
  }
  /** 世界知识内容（header 弹层 + 内部分组渲染共用）
      ⚠ 2026-09-25：分母也按章节/季节过滤（"已解锁 12 / 60"里的 60 只算**本章可见**的词条），
      并明确告诉玩家"后面还有多少"——否则章节化之后玩家会以为这本书就这么点内容。 */
  function worldHtml() {
    const s = OD.session.get();
    const wb = OD.findWorldbook(s.worldbook);
    const script = OD.findScript(s.script);
    const atCh = OD.sessionChapter(s), atSe = OD.sessionSeason(s);
    const all = [];
    if (wb) all.push(...wb.entries.map(e => ({ ...e, src: wb.name })));
    if (script && script.llm && script.llm.entries) all.push(...script.llm.entries.map(e => ({ ...e, src: '剧本内嵌' })));
    // 2026-09-14 运行时新建线索（DM 即兴）：创建即解锁，与既有词条同处展示（客机靠快照的 newWorld 拿到）
    OD.nw(s).entries.forEach(e => all.push({ ...e, src: '临场补充' }));
    const unlocked = all.filter(e => e.priority === 'constant' || (s.unlockedEntries || []).includes(e.id));
    const later = all.filter(e => !OD.entryGate(e, atCh, atSe)).length;   // 后续章节/其他季节的词条数
    const bar = chapterCtlHtml(s);
    if (!unlocked.length) return bar + '<div class="pvtext">尚无已解锁的世界知识。与 DM 互动触发词条（如提到 梅拉 / 信）。</div>';
    return bar + '<div class="listhead">已解锁 · ' + unlocked.length + ' / ' + (all.length - later) +
      (later ? '（另有 ' + later + ' 条属于后续章节 / 其他季节，本章看不到）' : '') + '</div>' +
      unlocked.map(e =>
        '<div class="entry-box"><div class="e-n">' + esc(e.name) +
        (e.priority === 'constant' ? ' <span class="badge gold">常驻</span>' : '') +
        (e.tags && e.tags.includes('clue') ? ' <span class="badge green">线索</span>' : '') +
        (!OD.entryGate(e, atCh, atSe) ? ' <span class="badge">后续章节</span>' : '') +
        ' <span class="pvsrc">' + esc(e.src) + '</span></div>' +
        '<div class="e-b">' + esc(e.content) + '</div></div>').join('');
  }
  /* ---------------- 章节 / 季节控制条（2026-09-25） ----------------
     用户点名的机制问题：「线索暴露太快/太易 + 没 RP 感」，而「这个长度不是你在提示词层面告诉 LLM 就能解决的」
     ⇒ 除了 `OD.entryGate` 的硬门控，还要让**章节推进这件事看得见、点得动**（否则门控就把人锁死在第一章）。
     口径：房主可改（客机只读——多人下世界状态由房主权威）。 */
  const SEASON_LABEL = { spring: '春季', summer: '夏季', autumn: '秋季', winter: '冬季' };
  function chapterCtlHtml(s) {
    const book = (OD.store.findBook) ? OD.store.findBook(s.worldbook || s.script) : null;
    const chs = OD.chaptersOf(book);
    if (!chs.length) return '';                      // 没有章节表（老剧本/世界书）→ 不出现这一条
    const n = OD.sessionChapter(s);
    const brief = OD.chapterBrief(book, n);
    const hasSeason = chs.some(c => ((c && c.encounters) || []).some(e => e && e.season));
    const seasons = Array.from(new Set([].concat.apply([], chs.map(c => ((c && c.encounters) || []).map(e => e && e.season).filter(Boolean)))));
    return '<div class="pvhead">📖 第 ' + n + ' 章' + (brief ? '「' + esc(brief.title) + '」' : '') +
      (s.season ? ' · ' + (SEASON_LABEL[s.season] || esc(s.season)) : '') +
      ' <span class="hint">章节 + 季节 = 线索/遭遇的发放口径（DM 只能给本章的东西）</span></div>' +
      /* 2026-09-26 用户第 11 项：**章节前进不暴露给玩家**（也不全权交给 DM）——
         上下章按钮从玩家面板删掉；功能保留在控制台（`chapter up` / `chapter down` / `chapter <n>`，cheat 1 门控）。
         季节选择保留（那是"这条链用哪一季"的选择，不是进度推进）。 */
      '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 8px">' +
        (hasSeason
          ? '<label style="font-size:12px;color:var(--text-sub)">季节' +
            '<select data-season style="margin-left:4px">' +
              '<option value=""' + (!s.season ? ' selected' : '') + '>（未选定——四季链都不放行）</option>' +
              seasons.map(x => '<option value="' + esc(x) + '"' + (s.season === x ? ' selected' : '') + '>' +
                (SEASON_LABEL[x] || esc(x)) + '</option>').join('') +
            '</select></label>'
          : '') +
      '</div>' +
      (brief
        ? '<div class="pvtext" style="color:var(--text-sub);margin-bottom:6px">🎯 ' + esc(brief.goal || '（本章未写目标）') +
          '　本章：线索 ' + brief.clues + ' 条 / 遭遇 ' + brief.encounters + ' 场' +
          (brief.beats.length ? '<br>节拍：' + esc(brief.beats.join(' → ')) : '') + '</div>'
        : '');
  }
  function bindChapterCtl(body) {
    if (!body || !body.querySelectorAll) return;
    const redraw = () => { body.innerHTML = worldHtml(); bindChapterCtl(body); };
    body.querySelectorAll('[data-ch]').forEach(b => {
      b.onclick = () => {
        if (mpIsGuest()) { OD.ui.toast('只有房主能推进章节（世界状态由房主权威）', 'warn'); return; }
        const s = OD.session.get();
        const r = OD.session.setChapter(parseInt(b.dataset.ch, 10));
        if (!r || r.from === r.to) return;
        appendSys('📖 推进到第 ' + r.to + ' 章' + (r.to > r.from ? '（后续章节的线索与遭遇从现在起才存在）'
          : '（回到前面的章节）'), 'item');
        renderSide();
        redraw();
      };
    });
    const sel = body.querySelector('[data-season]');
    if (sel) sel.onchange = () => {
      if (mpIsGuest()) { OD.ui.toast('只有房主能选择季节', 'warn'); return; }
      OD.session.setSeason(sel.value);
      appendSys('🍂 季节选定：' + (SEASON_LABEL[sel.value] || sel.value || '（未选）') +
        '——第 4 章的四季链只跑这一条（其他季节的遭遇不会出现）', 'item');
      renderSide();
      redraw();
    };
  }
  /* ---------------- 物品图标（按类型/名称细化，避免大类共用） ---------------- */
  function itemIcon(it) {
    const svg = (name, emoji) => (OD.icons && OD.icons.html ? OD.icons.html(name, 20) : emoji);
    if (!it) return svg('bag', '📦');
    if (it.category === 'loot' || it.category === 'currency') return svg('coin', '💰');
    if (it.category === 'shield') return svg('shield', '🛡');
    if (it.category === 'armor') return svg('armor', '🛡️');
    if (it.category === 'head') return svg('helmet', '⛑️');
    if (it.category === 'arms' || it.category === 'hands') return svg('gloves', '🧤');
    if (it.category === 'feet') return svg('boots', '👢');
    if (it.category === 'neck' || it.category === 'ring') return svg('ring', '💍');
    if (it.category === 'cloak') return svg('cloak', '🧥');
    if (it.use || /药水|药剂|抗毒|圣水|酸|炽火|油/.test(it.name)) return svg('potion', '🧪');
    if (it.category === 'weapon') {
      if (it.props && it.props.some(p => p.indexOf('弹药') !== -1)) return svg('bow', '🏹');
      if (/匕首|短剑|剑/.test(it.name)) return svg('sword', '🗡️');
      if (/斧/.test(it.name)) return svg('axe', '🪓');
      if (/锤|棒|棍|镰/.test(it.name)) return svg('hammer', '🔨');
      if (/矛|枪|镖|索/.test(it.name)) return svg('spear', '🔱');
      return svg('sword', '⚔️');
    }
    if (/绳/.test(it.name)) return svg('rope', '🧵');
    if (/蜡烛|灯/.test(it.name)) return svg('lantern', '🕯️');
    if (/干粮|口粮/.test(it.name)) return svg('food', '🍞');
    if (/铺盖/.test(it.name)) return svg('tent', '🛏️');
    if (/背包|麻袋|袋/.test(it.name)) return svg('bag', '🎒');
    if (/撬棍|锤|锹|铲|陷阱|岩钉|链条|钩/.test(it.name)) return svg('hammer', '🔨');
    if (/哨/.test(it.name)) return svg('speaker', '📯');
    if (/玺戒|戒/.test(it.name)) return svg('ring', '💍');
    if (/秤|天平|算盘/.test(it.name)) return svg('scales', '⚖️');
    if (/渔/.test(it.name)) return svg('rope', '🎣');
    if (/粉笔/.test(it.name)) return svg('book', '✏️');
    return svg('bag', '🎒');
  }

  /* ---------------- 物品操作（背包点击：使用 / 装备 / 丢弃） ---------------- */
  /** 护甲/盾/新槽位魔法物品影响 AC：重算（共享 OD.calcAc，2026-08-23 提取） */
  function recalcAc(p) { OD.calcAc(p); }
  /** 可装备槽位（按类别/词条）：护甲→护甲槽 / 盾→副手槽 / 弹药类→远程槽 / 双手→仅主手槽（占用双手） / 其余近战（含投掷词条）→主手+副手 */
  /** 可装备槽位（按类别）：护甲→护甲槽 / 盾→副手槽 / 弹药类→远程槽 / 双手→仅主手槽（占用双手） /
      其余近战（含投掷词条）→主手+副手 / 2026-08-23 新槽：头/臂/足/手/项链/戒指×2/斗篷 按 category 直达 */
  function equipSlots(it) {
    if (it.category === 'armor') return [['armor', '护甲槽']];
    if (it.category === 'shield') return [['off', '副手槽']];
    if (it.category === 'head') return [['head', '头盔槽']];
    if (it.category === 'arms') return [['arms', '护腕槽']];
    if (it.category === 'feet') return [['feet', '靴子槽']];
    if (it.category === 'hands') return [['hands', '手套槽']];
    if (it.category === 'neck') return [['neck', '项链槽']];
    if (it.category === 'ring') return [['ring1', '戒指①'], ['ring2', '戒指②']];
    if (it.category === 'cloak') return [['cloak', '斗篷槽']];
    if (it.category === 'weapon') {
      const props = it.props || [];
      if (props.some(p => p.indexOf('弹药') !== -1)) return [['ranged', '远程槽']];
      if (props.some(p => p.indexOf('双手') !== -1)) return [['main', '主手槽']];
      return [['main', '主手槽'], ['off', '副手槽']];
    }
    return [];
  }
  /** 移除背包中该物品一份：同 id 多份 = 多件（使用/装备/丢弃/出售只消耗一份，勿整类过滤） */
  function removeOne(s, id) {
    const i = s.inventory.indexOf(id);
    if (i >= 0) s.inventory.splice(i, 1);
  }
  /** 使用物品：有 use 机械效果（治疗等）→ 结算并移除；叙事道具 → 提示不移除
      结果记录到聊天区系统消息（骰子/生命变化），toast 仅即时反馈 */
  function useItem(p, it, byPlayer) {
    if (mpIsGuest() && guestOp('use-item', { itemId: it.id, playerId: p.id })) return;   // 2026-08-29 客机：转发房主执行
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    const use = it.use;
    if (!use) {
      OD.ui.toast('已使用「' + esc(it.name) + '」——叙事道具，效果由 DM 判定', '');
      appendSys('【物品】' + by + esc(p.name) + ' 使用了「' + esc(it.name) + '」——叙事道具，效果由 DM 判定', 'item');
      return;
    }
    // 2026-08-23：死亡角色无法通过物品/药水恢复（需复活通道——营地复活/回生术/死者复活）
    if (p.isDead) {
      OD.ui.toast(p.name + ' 已死亡——药水无法生效，需要复活（营地花费 100gp 或施放回生术/死者复活）', 'warn');
      appendSys('【物品】' + by + esc(p.name) + ' 已死亡——「' + esc(it.name) + '」无法生效', 'warn');
      return;
    }
    if (use.type === 'heal') {
      const m = String(use.dice || '').match(/^(\d+)d(\d+)$/);
      const rolled = [];
      let amt = use.bonus || 0;
      if (m) {
        for (let i = 0; i < +m[1]; i++) {
          const v = 1 + Math.floor(Math.random() * +m[2]);
          rolled.push(v);
          amt += v;
        }
      }
      const oldHp = p.hp;
      const healed = Math.min(p.maxHp - p.hp, amt);
      p.hp += healed;
      appendSys('【物品】' + by + esc(p.name) + ' 使用了「' + esc(it.name) + '」：掷 ' + use.dice + (use.bonus ? '+' + use.bonus : '') +
        ' = [' + rolled.join(', ') + ']' + (use.bonus ? ' + ' + use.bonus : '') + ' → 恢复 ' + healed + ' 生命（HP ' + oldHp + ' → ' + p.hp + '）', 'item');
      OD.ui.toast('「' + esc(it.name) + '」：' + esc(p.name) + ' 恢复 ' + healed + ' 生命（HP ' + p.hp + '/' + p.maxHp + '）', 'ok');
    }
    removeOne(s, it.id);   // 消耗品使用后移除一份（多份 = 多件）
    stageAdd({ type: 'use-item', itemName: it.name, playerName: p.name });   // 2026-08-27 阶段事件登记
    renderSide();
  }
  /** 装备物品：自动判定槽位（护甲→护甲槽 / 盾→副手 / 弹药类→远程槽 / 其余→主手），旧装备回背包，AC 联动
      结果记录到聊天区系统消息（槽位/换装/AC 变化） */
  function equipItem(p, it, slot, byPlayer) {
    if (mpIsGuest() && guestOp('equip', { itemId: it.id, playerId: p.id, slot })) return;   // 2026-08-29 客机
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    const eq = p.equipment = p.equipment || {};
    // 双手武器占用双手：副手装备自动腾空回背包（盾牌腾空需重算 AC）
    if (slot === 'main' && it.props && it.props.some(x => x.indexOf('双手') !== -1) && eq.off) {
      const vacated = OD.findItem(eq.off);
      s.inventory.push(eq.off);
      appendSys('【装备】' + by + '双手武器需双手持握——' + (vacated ? vacated.name : eq.off) + ' 已回背包', 'item');
      delete eq.off;
      if (vacated && vacated.category === 'shield') recalcAc(p);
    }
    const old = eq[slot];
    const acBefore = p.ac;
    if (old) s.inventory.push(old);   // 旧装备回背包
    eq[slot] = it.id;
    removeOne(s, it.id);   // 装备只消耗一份
    if (slot === 'armor' || slot === 'off') recalcAc(p);
    const slotName = slot === 'armor' ? '护甲槽' : slot === 'off' ? '副手槽' : slot === 'ranged' ? '远程槽' : '主手槽';
    const acChg = p.ac !== acBefore ? '　AC ' + acBefore + ' → ' + p.ac : '';
    appendSys('【装备】' + by + esc(p.name) + ' 装备了「' + esc(it.name) + '」（' + slotName + '）' +
      (old ? '，换下「' + esc(OD.findItem(old).name) + '」回背包' : '') + acChg, 'item');
    OD.ui.toast(p.name + ' 装备了「' + esc(it.name) + '」' +
      (old ? '（' + esc(OD.findItem(old).name) + ' 已卸下回背包）' : '（' + slotName + '）'), 'ok');
    stageAdd({ type: 'equip', itemName: it.name, slotName, playerName: p.name });   // 2026-08-27 阶段事件登记
    renderSide();
  }
  /** 卷轴学习费用（2026-08-25：环级 × 50 gp，戏法 25——与卷轴生成一致） */
  function scrollCost(it) {
    const sk = it.scroll && OD.SKILLS[it.scroll.skill];
    const lv = sk ? (sk.level || 0) : 0;
    return lv === 0 ? 25 : lv * 50;
  }
  /** 法师职业判定（含兼职；2026-08-31 抽取——卷轴学习 UI/结算共用） */
  function isWizardOf(p) {
    return (p.classes || []).some(x => OD.clsId(x.cls) === 'wizard' || OD.clsId(x.cls) === '法师') ||
      OD.clsId(p.cls) === 'wizard' || OD.clsId(p.cls) === '法师';
  }
  /** 法师学习卷轴：花钱 + 卷轴销毁 → 抄入法术书（之后永久可用，无需卷轴）
      2026-08-31 用户：学习前校验——① 法师职业（含兼职）② 真正学会（p.spells 法术书；
      装备/饰品/武器带来的动作不算学会——如长袍的灼热射线每短休释放，卷轴照常可学） */
  function learnScroll(p, it, byPlayer) {
    if (mpIsGuest() && guestOp('learn', { itemId: it.id, playerId: p.id })) return;   // 2026-08-29 客机
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    const sk = it.scroll && OD.SKILLS[it.scroll.skill];
    if (!sk) { OD.ui.toast('卷轴数据缺失', 'warn'); return; }
    if (!isWizardOf(p)) {
      OD.ui.toast('只有法师职业（含兼职）能抄写卷轴', 'warn');
      appendSys('【卷轴】' + by + esc(p.name) + ' 不是法师——无法抄写「' + esc(sk.name) + '」', 'warn');
      return;
    }
    if (allLearned(p).includes(sk.id)) {   // 已真正学会（法术书）——不扣钱不销毁卷轴
      OD.ui.toast('「' + sk.name + '」已在 ' + esc(p.name) + ' 的法术书中——无需重复学习', 'warn');
      appendSys('【卷轴】' + by + esc(p.name) + ' 已学会「' + esc(sk.name) + '」——不重复学习（卷轴保留）', 'warn');
      return;
    }
    const cost = scrollCost(it);
    if (!OD.session.spendGold(s, cost)) { OD.ui.toast('金币不足（学习需要 ' + cost + ' gp）', 'warn'); return; }
    p.spells = p.spells || { cantrips: [], level1: [] };
    const lv = sk.level || 0;
    const key = lv === 0 ? 'cantrips' : 'level' + lv;
    p.spells[key] = p.spells[key] || [];
    if (!p.spells[key].includes(sk.id)) p.spells[key].push(sk.id);
    removeOne(s, it.id);
    appendSys('【卷轴】' + by + esc(p.name) + ' 花费 ' + cost + ' gp 学习了「' + esc(sk.name) + '」——已抄入法术书（卷轴销毁）', 'item');
    stageAdd({ type: 'learn-spell', spellName: sk.name, playerName: p.name });   // 2026-08-27 阶段事件登记
    renderSide();
    OD.ui.toast('已学习「' + sk.name + '」', 'ok');
  }

  /** 卸下装备：回背包，AC 联动（聊天区记录） */
  function unequipItem(p, slot, byPlayer) {
    if (mpIsGuest() && guestOp('unequip', { playerId: p.id, slot })) return;   // 2026-08-29 客机
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    const eq = p.equipment || {};
    const id = eq[slot];
    if (!id) return;
    const acBefore = p.ac;
    delete eq[slot];
    s.inventory.push(id);
    if (slot === 'armor' || slot === 'off') recalcAc(p);
    const slotName = slot === 'armor' ? '护甲槽' : slot === 'off' ? '副手槽' : slot === 'ranged' ? '远程槽' : '主手槽';
    const acChg = p.ac !== acBefore ? '　AC ' + acBefore + ' → ' + p.ac : '';
    appendSys('【装备】' + by + esc(p.name) + ' 卸下了「' + esc(OD.findItem(id).name) + '」（' + slotName + '回背包）' + acChg, 'item');
    OD.ui.toast('已卸下「' + esc(OD.findItem(id).name) + '」（回背包）', '');
    stageAdd({ type: 'unequip', itemName: OD.findItem(id).name, slotName, playerName: p.name });   // 2026-08-27 阶段事件登记
    renderSide();
  }
  /** 物品操作弹层：用途 + 给谁（使用/装备）+ 丢弃 */
  /** 2026-10-02 用户第 15 项：**点装备槽 → 列出所有能装进这个槽的物品**（从背包里）。
      "能不能装"只认 `equipSlots(it)`（与背包里「装备→某槽」同一判据，不另写一份规则）；
      已装备的那一格也走这里（可以换、可以卸）。客机照常可用：`equipItem`/`unequipItem` 内部会转发房主。 */
  function openEquipPicker(p, slot, slotName) {
    const s = OD.session.get();
    const eq = p.equipment || {};
    const cur = eq[slot] ? OD.findItem(eq[slot]) : null;
    const seen = {};   // id → 份数（背包里同 id 多份 = 多件，只列一行）
    (s.inventory || []).forEach(x => {
      const it = OD.findItem(typeof x === 'object' ? x.id : x);
      if (!it || !it.id) return;
      if (equipSlots(it).some(sl => sl[0] === slot)) seen[it.id] = (seen[it.id] || 0) + 1;
    });
    const rows = Object.keys(seen).map(id => OD.findItem(id)).filter(Boolean);
    const body = OD.ui.openOverlay('', { title: '🎽 ' + esc(p.name) + ' · ' + esc(slotName), cls: 'popup' });
    body.innerHTML =
      '<div class="pvtext" style="margin-bottom:10px">' + (cur
        ? '当前：<b>' + esc(cur.name) + '</b>' + (cur.dice ? ' ' + esc(cur.dice) : '') +
          '　<button class="pvbtn" id="eqpUnequip">卸下回背包</button>'
        : '<span class="desc">这一格现在是空的——下面是背包里能装进「' + esc(slotName) + '」的物品</span>') + '</div>' +
      (rows.length
        ? rows.map(it => '<div class="chrow" data-eqpick="' + esc(it.id) + '" style="cursor:pointer">' +
            '<div class="av">' + itemIcon(it) + '</div>' +
            '<div class="info"><div class="nm">' + esc(it.name) + (seen[it.id] > 1 ? ' ×' + seen[it.id] : '') + '</div>' +
            '<div class="sub">' + [it.dice ? (it.dice + ' ' + (it.dmgType || '')) : '',
              it.acBonus ? 'AC +' + it.acBonus : (it.category === 'armor' ? 'AC ' + it.acBase : ''),
              it.rarity || '', it.cost || ''].filter(Boolean).map(esc).join(' · ') + '</div></div>' +
            (eq[slot] === it.id ? '<span class="badge green">已装备</span>' : '<span class="badge">装备</span>') +
            '</div>').join('')
        : '<div class="pvtext desc">背包里没有能装进这个槽的东西（先去捡/买）。</div>') +
      '<div class="pvtext" style="margin-top:8px;color:var(--text-dim)">只能装背包里的物品；装上后旧装备自动回背包，AC 立即重算。</div>';
    body.querySelectorAll('[data-eqpick]').forEach(el => {
      el.onclick = () => {
        const it = OD.findItem(el.dataset.eqpick);
        OD.ui.closeOverlay();
        if (it) equipItem(p, it, slot);
      };
    });
    const un = document.getElementById('eqpUnequip');
    if (un) un.onclick = () => { OD.ui.closeOverlay(); unequipItem(p, slot); };
  }
  function itemActions(it) {
    const s = OD.session.get();
    const canUse = !!it.use;
    const slots = equipSlots(it);
    const canEq = slots.length > 0;
    const twoHand = it.props && it.props.some(x => x.indexOf('双手') !== -1);
    const meta = [it.cost, it.weight && it.weight !== '—' ? it.weight : '',
      it.dice ? it.dice + ' ' + it.dmgType : '',
      it.category === 'armor' ? 'AC ' + it.acBase + (it.dexCap == null ? '+敏捷' : it.dexCap > 0 ? '+敏捷(≤' + it.dexCap + ')' : '') : '',
      it.acBonus ? 'AC +' + it.acBonus : '']   // 新槽位魔法物品 acBonus（2026-08-23）
      .filter(Boolean).join(' · ');
    const body = OD.ui.openOverlay('', { title: esc(it.name), cls: 'popup' });
    // 双持提示（2026-08-23）：非轻型武器可装副手，但不能发动副手攻击（5e 双持规则）
    const offHandTip = it.category === 'weapon' && it.props && !it.props.some(p => p.indexOf('轻型') !== -1) &&
      !it.props.some(p => p.indexOf('双手') !== -1) ? '<br>⚠ 非轻型武器：可装备副手，但不能发动副手攻击（双持仅限轻型）' : '';
    body.innerHTML =
      '<div class="st-meta">' + esc(meta) +
      (it.props && it.props.length ? '<br>词条：' + esc(it.props.join('、')) : '') +
      (twoHand ? '<br>⚠ 双手武器：仅可装备主手，装备时副手自动回背包' : '') +
      offHandTip +
      (it.category === 'armor' && it.strReq ? '<br>力量需求：' + it.strReq : '') + '</div>' +
      '<div class="pvtext" style="margin:10px 0 14px">' + esc(it.desc) + '</div>' +
      '<div class="ia-title">给谁：</div>' +
      s.party.map((p, i) => {
        // 2026-08-25 卷轴：法师职业（含兼职）可花钱学习抄入法术书
        const isWizard = isWizardOf(p);
        const learnCost = it.scroll ? scrollCost(it) : 0;
        // 2026-08-31 用户：已真正学会（法术书）→ 学习按钮灰显「已学会」——装备/饰品带来的动作不算学会
        const learned = it.scroll && allLearned(p).includes(it.scroll.skill);
        // 2026-08-31 用户：行内显示各角色当前该槽位的装备（主手/副手/远程/护甲/头/腕/足/手/项链/戒指①②/斗篷
        // ——equipSlots 已按物品映射对应槽位），判断现有装备是否更好
        const curEq = canEq ? '<br><span style="color:var(--text-dim);font-size:11px">当前：' +
          slots.map(([sl, sn]) => {
            const oldIt = p.equipment && p.equipment[sl] ? OD.findItem(p.equipment[sl]) : null;
            return sn + ' ' + (oldIt ? '<b style="color:var(--gold)">' + esc(oldIt.name) + '</b>' +
              (oldIt.dice ? ' ' + esc(oldIt.dice) : '') : '（空）');
          }).join(' · ') + '</span>' : '';
        return '<div class="ia-row"><span class="ia-p">' + esc(p.avatar) + ' ' + esc(p.name) + '　' +
          (p.state || 'HP ' + p.hp + '/' + p.maxHp) + curEq + '</span>' +
          (it.category === 'scroll' && isWizard && !p.summoned && learned
            ? '<button class="pvbtn" disabled style="opacity:.5;cursor:default" title="已抄入法术书——装备/饰品带来的动作不算学会，卷轴可留给未学会的队友">✓ 已学会</button>' : '') +
          (it.category === 'scroll' && isWizard && !p.summoned && !learned
            ? '<button class="pvbtn" data-act="learn" data-p="' + i + '" title="花费 ' + learnCost + ' gp 抄写入法术书（卷轴销毁）">📖 学习 ' + learnCost + ' gp</button>' : '') +
          (canUse ? '<button class="pvbtn" data-act="use" data-p="' + i + '">🧪 使用</button>' : '') +
          (canEq ? slots.map(([sl, sn]) =>
            '<button class="pvbtn" data-act="eq" data-slot="' + sl + '" data-p="' + i + '">装备→' + sn + '</button>').join('') : '') +
          '</div>';
      }).join('') +
      '<div class="ia-drop"><button class="nav" id="iaDrop" style="color:var(--danger)">丢弃</button></div>';
    body.querySelectorAll('[data-act]').forEach(btn => {
      btn.onclick = () => {
        const p = s.party[+btn.dataset.p];
        OD.ui.closeOverlay();
        if (btn.dataset.act === 'use') useItem(p, it);
        else if (btn.dataset.act === 'learn') learnScroll(p, it);
        else equipItem(p, it, btn.dataset.slot);
      };
    });
    document.getElementById('iaDrop').onclick = () => {
      OD.ui.confirmDlg('丢弃「' + esc(it.name) + '」', '丢弃后从背包移除一份（不可恢复）。', () => {
        if (mpIsGuest() && guestOp('drop', { itemId: it.id })) return;   // 2026-08-29 客机：转发房主
        dropItemById(it);
      }, '丢弃');
    };
  }
  /** 丢弃一份（房主结算——客机确认弹层在本地，指令到达后直接执行；2026-08-29 抽取） */
  function dropItemById(it, byPlayer) {
    const s = OD.session.get();
    if (!it || !s.inventory.includes(it.id)) return;   // 防御：物品不存在（快照陈旧）不执行
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    stageAdd({ type: 'drop-item', itemName: it.name });   // 2026-08-27 阶段事件登记
    removeOne(s, it.id);
    appendSys('【物品】' + by + '丢弃了「' + esc(it.name) + '」', 'item');
    renderSide();
    OD.ui.toast('已丢弃「' + esc(it.name) + '」', 'warn');
  }

  /** 车卡法术查询（职业名 → SPELLS key；holy-heart 历史特判并入） */
  /* ---------------- NPC 交互（调查 / 聊天 / 交易） ---------------- */
  // 2026-08-27 C2：NPC 会话记忆持久化——存 session.npcChat（存档打点，断档/重开保留）；联机时每人独立会话
  const npcChatTimers = {};    // { npcId: timeoutId }——待回复定时器：切换/关闭/重发时清除（正式版 = AbortController 截断请求，防串台）
  function clearNpcPending(nid) {
    if (npcChatTimers[nid]) { clearTimeout(npcChatTimers[nid]); delete npcChatTimers[nid]; }
  }

  /** 调查面板头像：怪物优先走本地 token 图，缺图才回退 emoji。
      2026-11-21 用户真机：调查「强盗」还是 emoji；战斗令牌早有 OD.art，调查卡只用了 n.avatar。 */
  function inspectMonsterId(n) {
    if (!n) return '';
    const raw = n.monsterName || (typeof n.monster === 'string' ? n.monster : '');
    if (!raw) return '';
    try {
      const m = OD.findMonster ? OD.findMonster(raw) : null;
      return (m && m.id) || raw;
    } catch (e) { return raw; }
  }
  function inspectAvatarHtml(n) {
    const id = inspectMonsterId(n);
    const fallback = esc((n && n.avatar) || '👹');
    if (id && OD.art && OD.art.html) {
      try {
        return '<span class="insp-av" data-insp-av data-mon-id="' + esc(id) + '">' +
          OD.art.html('monsterToken', id, { cls: 'insp-av-art', alt: (n && n.name) || '', emoji: (n && n.avatar) || '👹' }) +
          '</span>';
      } catch (e) {}
    }
    return '<span class="insp-av" data-insp-av>' + fallback + '</span>';
  }

  /** 调查：信息卡（战斗调查面板风格：名称/体型/AC/HP/攻击/属性/介绍），非 JSON 展示 */
  function inspectNpc(n) {
    // 2026-08-29 全阻塞：调查也登记事件（房主合并时发给 DM——"任意规模的行动全部阻塞"）
    stageAdd({ type: 'inspect', npcName: n.name, player: (OD.net && OD.net.me && OD.net.me.name) || '' });
    const body = OD.ui.openOverlay('', { title: '调查 · ' + n.name, cls: 'popup' });
    /* 素材索引是**异步补载**的：打开调查卡时可能还没到，补到后把头像原地换掉。 */
    const monId = inspectMonsterId(n);
    if (monId && OD.art && OD.art.onChange) {
      let once = false;
      try {
        OD.art.onChange(() => {
          if (once) return;
          once = true;
          const el = body && body.querySelector && body.querySelector('[data-insp-av]');
          if (!el || !OD.art || !OD.art.html) return;
          try { el.innerHTML = OD.art.html('monsterToken', monId, { cls: 'insp-av-art', alt: n.name || '', emoji: n.avatar || '👹' }); } catch (e) {}
        });
      } catch (e) {}
    }
    const sizeName = n.size === 'Large' ? '大型' : n.size === 'Small' ? '小型' : '中型';
    body.innerHTML =
      '<div class="insp-head">' + inspectAvatarHtml(n) +
      '<div><div class="insp-name">' + esc(n.name) +
      (n.merchant ? ' <span class="badge gold">商人</span>' : '') +
      (n.hostile ? ' <span class="badge red">敌意</span>' : '') +
      /* 2026-09-29 gr179 用户：「濒死、死亡状态（包括处决后）没在互动卡体现，不能一眼看到」⇒ 状态标签。 */
      (n.status === 'dead' ? ' <span class="badge red">☠ 已死亡</span>'
        : n.status === 'down' ? ' <span class="badge gold">⚖ 濒死</span>'
        : n.status === 'fighting' ? ' <span class="badge red">⚔ 战斗中</span>'
        : ' <span class="badge green">✅ 存活</span>') + '</div>' +
      /* 2026-09-29 `gr172`：NPC 现在有完整种族/分支（含动物/平民）——副标题照实写，别一律"类人"。 */
      /* 2026-10-09 用户第 14 条：「调查时不能看到它荒野形态到底是变了什么」——
         变身中的单位（战斗内/战斗外都写 formName）在副标题里直说形态与**原形**，不再只有头像 emoji。 */
      '<div class="insp-sub">' + (n.formName
        ? '🐾 野兽形态：' + esc(n.formName) + '（原形：' + esc(n.formedFrom || n.name) + '）'
        : sizeName + ' ' + esc(n.race || '类人') + (n.subrace ? '（' + esc(n.subrace) + '）' : '') + ' · ' + esc(n.role || '路人')) + '</div></div></div>' +
      /* gr179 用户：「建议加状态标签 + HP 条」——一条随时看得见的血条（颜色随比例变）。 */
      (n.hp != null ? (function () {
        const mx = Number(n.maxHp) || 0;
        /* gr180 真机：「☠ 已死亡 但生命值没变 0」——这里原来直接读 `n.hp`（处决/旧档里可能还是 1）。
           当前 HP 的**唯一真源**是 `npcHp`（dead ⇒ 0、濒死 ⇒ max(1,hp)、否则顶层/combat/派生）。 */
        const cur = npcHp(n);
        const r0 = mx > 0 ? Math.max(0, Math.min(1, cur / mx)) : 0;
        const col = r0 > 0.5 ? '#4caf50' : r0 > 0.25 ? 'var(--gold)' : 'var(--danger)';
        return '<div class="insp-hp"><div class="insp-hpfill" style="width:' + Math.round(r0 * 100) + '%;background:' + col + '"></div>' +
          '<span class="insp-hptext">' + cur + (mx ? ' / ' + mx : '') + (n.status === 'down' ? '　⚖ 濒死' : n.status === 'dead' ? '　☠ 已死亡' : '') + '</span></div>';
      })() : '') +
      '<div class="insp-grid">' +
      '<div class="ig-row"><b>冒险等级</b><span>' + (n.level ? 'Lv' + n.level : '—') + '</span></div>' +
      /* 2026-09-29 `gr173` 用户真机：「职业标识没用中文」——`fighter` ⇒ 战士（词表存的是 id）。 */
      '<div class="ig-row"><b>职业</b><span>' + esc(OD.npcClassName(n.cls) || '—') + '</span></div>' +
      /* 2026-09-29 `gr172`：CR **按等级**（施法者 +1）——DM 与 XP 都看这一格。 */
      '<div class="ig-row"><b>挑战等级</b><span>' + (n.cr != null ? 'CR ' + n.cr : '—') + '</span></div>' +
      '<div class="ig-row"><b>区域</b><span>' + esc(regionNameOf(n.region)) + '</span></div>' +
      /* 2026-09-30 `gr196`（用户真机）：「态度具体数值我看不到，调查面板没有」——
         补一行：**数值 + 档位 + 最近一次变化原因**（原因来自世界日志；`npc.attitude` 仍是权威数字，
         与交互卡徽章同源 `OD.attitudeBand`，不新造一套判据）。 */
      (function () {
        const att = n.attitude != null ? n.attitude : 50;
        const band = OD.attitudeBand ? OD.attitudeBand(att) : { label: '' };
        const rs = (typeof attitudeReasons === 'function') ? attitudeReasons(n.id, 1)[0] : null;
        return '<div class="ig-row"><b>态度</b><span>' + att +
          (band && band.label ? '（' + band.label + '）' : '') +
          (rs && rs.cause ? '<i class="ig-note">（最近：' + esc(rs.cause) + '）</i>' : '') + '</span></div>';
      })() +
      '<div class="ig-row"><b>AC</b><span>' + (n.ac != null ? n.ac : '—') +
        (n.acNote ? '<i class="ig-note">（' + esc(n.acNote) + '）</i>' : '') + '</span></div>' +
      '<div class="ig-row"><b>HP</b><span>' + (n.hp != null ? npcHp(n) + (n.maxHp ? ' / ' + n.maxHp : '') : '—') +
        (n.hpNote ? '<i class="ig-note">（' + esc(n.hpNote) + '）</i>' : '') + '</span></div>' +
      '<div class="ig-row"><b>攻击</b><span>d20+' + (n.attackBonus || 0) + '</span></div>' +
      '<div class="ig-row"><b>伤害</b><span>' + esc(n.damageDice || '—') + (n.damageBonus ? '+' + n.damageBonus : '') + '</span></div>' +
      '</div>' +
      // 2026-08-30 用户约定：六项属性横排（剧本/LLM 生成 NPC 全字段）
      /* 2026-09-29 `gr170`：属性**两份都认**（嵌套 attributes = PC 形状；顶层 = 战斗单位/NPC 派生写的）——
         只认嵌套时老档/未派生过的 NPC 会整块不显示。 */
      ((n.attributes || n.str != null) ? '<div class="insp-attrs">' + ['str', 'dex', 'con', 'int', 'wis', 'cha'].map(k => {
        const v = (n.attributes && n.attributes[k] != null) ? n.attributes[k] : n[k];
        return '<span class="ia"><span class="ia-name">' + k.toUpperCase() + '</span><span class="ia-val">' +
          (v != null ? v : '—') + '</span></span>';
      }).join('') + '</div>' : '') +
      /* 2026-09-29 `gr171` 用户 + 朋友评测：「调查面板只有 攻击 d20+2 / 伤害 1d6，太没有 DND 味儿」⇒
         把 PC 那一套（子职业/豁免/技能熟练/专长/法术/生命骰/法术位/种族与职业特性）也摆出来。 */
      (function () {
        const rows = [];
        const subList = OD.SUBCLASSES[OD.clsId(n.cls || '')] || [];
        const subName = n.subclass ? (((subList.find(x => x.id === n.subclass) || {}).name) || n.subclass) : '';
        if (subName) rows.push(['子职业', subName]);
        if (n.saves && n.saves.length) rows.push(['豁免熟练', n.saves.join('、')]);
        if (n.profs && n.profs.length) rows.push(['技能熟练', n.profs.join('、')]);
        if (n.feats && n.feats.length) rows.push(['专长', n.feats.map(id => (((OD.FEATS || []).find(x => x.id === id) || {}).name) || id).join('、')]);
        const sp = [];
        Object.keys(n.spells || {}).forEach(k => ((n.spells || {})[k] || []).forEach(id => { const o = OD.SKILLS[id]; if (o) sp.push(o.name); }));
        if (sp.length) rows.push(['法术', sp.slice(0, 10).join('、') + (sp.length > 10 ? '…' : '')]);
        if (n.mook) rows.push(['龙套模板', n.mook + '（按怪物处理）']);
        /* 2026-09-29 gr173 用户：「NPC 的装备也应该有」——按职业派生的武器/护甲/盾（与战斗层同一批 id）。 */
        if (n.equipment) {
          const eqNames = ['main', 'off', 'armor', 'ranged'].map(k => {
            const it = n.equipment[k] ? OD.findItem(n.equipment[k]) : null;
            return it ? it.name : '';
          }).filter(Boolean);
          if (eqNames.length) rows.push(['装备', eqNames.join(' / ')]);
        }
        if (n.monster) rows.push(['怪物模板', (n.monsterName || n.monster) + '（不可交谈，按怪物处理）']);
        if (n.status === 'down') rows.push(['状态', '⚖ 濒死（被非致命击晕·HP 1）——可【处决】，或长休后恢复']);
        if (n.status === 'dead') rows.push(['状态', n.monster ? '☠ 已死亡' : '☠ 尸体（留下——复生术 / 死者交谈可指定它）']);
        if (n.hitDiceType) rows.push(['生命骰', (n.level || 1) + 'd' + n.hitDiceType + '（短休可消耗回血）']);
        if (n.spellSlotMax) rows.push(['法术位', Object.keys(n.spellSlotMax).map(r => r + ' 环 ×' + n.spellSlotMax[r]).join('　')]);
        if (!rows.length) return '';
        return '<div class="insp-grid">' + rows.map(([k, v]) => '<div class="ig-row"><b>' + esc(k) + '</b><span>' + esc(v) + '</span></div>').join('') + '</div>';
      })() +
      (n.raceFeatures && n.raceFeatures.length ? '<div class="insp-line"><b>种族特性</b> ' + esc(n.raceFeatures.join('、')) + '</div>' : '') +
      (n.featureText && n.featureText.length ? '<div class="insp-line"><b>职业特性</b> ' + esc(n.featureText.join('、')) + '</div>' : '') +
      /* 2026-09-29 `gr172` 用户 + 朋友评测：「光一串名字不够 DND 味儿」⇒ 特性**可展开看描述**
         （`featureList` = 种族 → 分支 → 职业，带 `d` 描述；没描述也照样列名字）。 */
      (function () {
        const fl = n.featureList || [];
        if (!fl.length) return '';
        const cnt = {};
        fl.forEach(x => { cnt[x.from] = (cnt[x.from] || 0) + 1; });
        const sum = Object.keys(cnt).map(k => k + ' ' + cnt[k]).join('　');
        return '<details class="insp-feats"><summary>特性明细（' + esc(sum) + '）</summary>' +
          fl.map(x => '<div class="if-item"><span class="if-name">' + esc(x.n) + '</span>' +
            '<span class="if-from">' + esc(x.from) + (x.lv ? ' Lv' + x.lv : '') + '</span>' +
            (x.d ? '<div class="if-desc">' + esc(x.d) + '</div>' : '') + '</div>').join('') +
          '</details>';
      })() +
      // 2026-08-30 用户约定：随身物品与金钱（死亡掉落可见）
      // 2026-09-02 用户：物品名可点 → 直达偷窃面板并预选该物品（原纯文本"点不了"）
      ((n.inventory && n.inventory.length) || n.gold
        ? '<div class="insp-line"><b>随身</b> ' +
          /* 2026-09-29 `gr173` 用户真机：「相同物品应该堆叠」——`OD.stackList`（数据层仍是逐件数组）。 */
          (n.inventory && n.inventory.length ? OD.stackList(n.inventory).map(st => {
            const it = OD.findItem(st.id) || { name: st.id };
            return '<span class="insp-steal" data-steal="' + esc(st.id) + '" title="🫳 偷窃 ' + esc(it.name) + (st.n > 1 ? ' ×' + st.n : '') + '">' +
              esc(it.name) + (st.n > 1 ? ' <b class="ig-n">×' + st.n + '</b>' : '') + '</span>';
          }).join('、') : '无') +
          (n.gold ? ' · 💰 ' + n.gold + ' gp' : '') + '</div>' : '') +
      (n.desc ? '<div class="insp-desc">' + esc(n.desc) + '</div>' : '') +
      // 2026-08-27 玩法层：冒险档案深度字段呈现（story/secret/motive/personality——LLM 生成的故事）
      (n.story ? '<div class="insp-line"><b>故事</b> ' + esc(n.story) + '</div>' : '') +
      (n.personality ? '<div class="insp-line"><b>性格</b> ' + esc(n.personality) + '</div>' : '') +
      (n.motive ? '<div class="insp-line"><b>动机</b> ' + esc(n.motive) + '</div>' : '') +
      (n.secret ? '<div class="insp-line" style="color:var(--gold)"><b>秘密</b> ' + esc(n.secret) + '</div>' : '') +
      (n.links && n.links.length ? '<div class="insp-line"><b>关联</b> ' + n.links.map(l => {
        const wb = OD.findWorldbook(OD.session.get().worldbook);
        const e = wb && wb.entries && wb.entries.find(x => x.id === l);
        return esc(e ? e.name : l);
      }).join('、') + '</div>' : '') +
      (n.stock && n.stock.length ? '<div class="insp-line"><b>货物</b> ' +
        n.stock.map(id => { const it = OD.findItem(id); return it ? esc(it.name) : ''; }).filter(Boolean).join('、') + '</div>' : '') +
      /* 2026-09-29 gr173：濒死者多一个【处决】（用户：「处于濒死状态的 NPC，交互面板下面会多出一个【处决】的选项」）；
         尸体则只留一句说明（复生术 / 死者交谈要在列表里找得到它）。 */
      (n.status === 'down' ? '<div class="ia-drop"><button class="nav" id="inpKill" style="color:var(--danger)">🗡 处决（杀死濒死者）</button></div>' : '') +
      /* `gr175`：尸体卡片上的两个入口——**复生**（`revivify` 同回合内 / `raise-dead` 10 天内）与
         **死者交谈**（3 环或卷轴；1 回合窗口、5 个问题、同一天只开一次）。 */
      (n.status === 'dead' ? (function () {
        const s0 = OD.session.get();
        const rv = OD.canRevive(n, s0);
        const sp = OD.gateSpellOf('speak-with-dead');
        const canTalk = !!OD.gateSpellUsable(s0, sp);
        const talked = n.deadTalkDay === (s0.day || 1);
        /* gr177 用户：「杀死的 NPC 没有复活、死者交谈等选项」——**入口永远显示**，不可用时灰态 + 写明原因，
           别让玩家以为"没做这个功能"。 */
        return '<div class="ia-drop">' +
          (rv.ok ? (function () {
            const o0 = rv.options[0];
            /* gr180 用户：「有多个法术可复活时，应该让玩家选择用哪一种复活：卷轴or法术？法术多少环？
               卷轴死者复生or复生术」⇒ 标签写明**手段 + 环级 + 施法者**（唯一真源 = `OD.reviveOptionLabel`），
               多手段时补一个「共 N 种手段」并把每种都放进 title，点开还会弹选择器。 */
            const many = rv.options.length > 1;
            return '<button class="nav" id="inpRevive" style="color:var(--gold)" title="' +
              esc(rv.options.map(o => OD.reviveOptionLabel(o, s0.party)).join(' / ')) + '">' +
              '✨ 复生 · ' + esc(OD.reviveOptionLabel(o0, s0.party)) +
              (many ? '（共 ' + rv.options.length + ' 种手段）' : '') + '</button> ';
          })()
            : '<button class="nav" disabled style="opacity:.45" title="' + esc(rv.blocked || '') + '">✨ 复生（不可用）</button> ') +
          (canTalk ? (talked ? '<button class="nav" disabled style="opacity:.5">💬 死者交谈（今天问过了）</button>'
            : '<button class="nav" id="inpDeadTalk">💬 死者交谈（5 个问题 · 1 回合）</button>')
            : '<button class="nav" disabled style="opacity:.45" title="队伍里没人会「死者交谈」，背包里也没有它的卷轴">💬 死者交谈（不可用）</button>') +
          '</div>' +
          '<div class="ia-drop" style="color:var(--text-dim)">☠ 已死亡' +
            (rv.ok ? '' : '（' + esc(rv.blocked || '无法复生') + '）') +
            (canTalk ? '' : '；队伍里没人会「死者交谈」、也没有它的卷轴') + '</div>';
      })() : '') +
      /* gr177：尸体不再给「攻击」入口（濒死者走【处决】）。
         2026-10-02 用户第 19 项：**倒地（非致命打晕）的人也不能开战**——按钮直接变灰并说明原因
         （用户原话：「直接把【攻击】按钮变灰」）。 */
      (npcFightState(n) === 'dead' ? ''
        : npcFightState(n) === 'down'
          ? '<div class="ia-drop"><button class="nav" disabled style="opacity:.45;cursor:not-allowed" ' +
            'title="已倒地（非致命打晕）——倒下的人不会被拉进战斗。想处置他用【处决】；想让他重新参战请先治疗">' +
            '⚔ 攻击（已倒地 · 不可开战）</button></div>'
          /* 2026-10-06 真机（用户第 3 条）：自己操控的角色倒地/濒死、或全队都倒下 ⇒ 按钮直接变灰 + 写明原因
             （与上面「NPC 已倒地」同一套观感）。判据走唯一真源 `battleReadyBlock`，点了也拦（双保险）。 */
          : (function () {
              const rd = battleReadyBlock(OD.session.get());
              if (!rd.ok) {
                return '<div class="ia-drop"><button class="nav" disabled style="opacity:.45;cursor:not-allowed" title="' +
                  esc(rd.why) + '">⚔ 攻击（' + esc(rd.short || '不可开战') + '）</button></div>';
              }
              return '<div class="ia-drop"><button class="nav" id="inpFight" style="color:var(--danger)">⚔ 攻击（传参 DM 开战）</button></div>';
            })());
    const fBtn = $('inpFight');
    if (fBtn) fBtn.onclick = () => {
      OD.ui.closeOverlay();
      OD.ui.confirmDlg('攻击 ' + n.name + '？', '将传参主 API/DM 生成敌人列表并加载战斗。区域内的其他 NPC 可能会加入敌方。', () => fightNpc(n), '开战');
    };
    const revBtn = $('inpRevive');
    if (revBtn) revBtn.onclick = () => {
      OD.ui.closeOverlay();
      const rv = OD.canRevive(n, OD.session.get());
      if (!rv.ok) { OD.ui.toast(rv.blocked || '现在无法复生', 'warn'); return; }
      /* gr180：手段多于一种就先让玩家挑（卷轴 vs 法术位 / 3 环 vs 5 环），只有一种直接做。 */
      if (rv.options.length > 1) openReviveChooser(n, rv); else reviveNpc(n, rv.options[0]);
    };
    const dtBtn = $('inpDeadTalk');
    if (dtBtn) dtBtn.onclick = () => {
      OD.ui.closeOverlay();
      /* 2026-10-09 用户第 17 条（真机：「死者交谈**只有主机能看到**（不过消息阻塞那里能看到在互动）」）——
         权威数据（施展次数 / 当日一次 / 5 问窗口 speakDead）都在房主会话里 ⇒ 客机必须**请房主执行**，
         否则客机这边既扣不了资源、也开不了窗口（消息却能看见"在互动"，正是用户看到的现象）。
         房主执行后：doDeadTalk 与问答都走 appendSys → 自动广播回全房间（客机可见）。 */
      if (mpIsGuest()) { guestOp('dead-talk', { npcId: n.id }); return; }
      doDeadTalk(n);
    };
    const killBtn = $('inpKill');
    if (killBtn) killBtn.onclick = () => {
      OD.ui.closeOverlay();
      executeNpc(n);   // 2026-10-02 用户第 22 项：房主权威（客机转发 —— 见 executeNpc 注释）
    };
    // 2026-09-02 用户：随身物品名点击 → 直达偷窃面板并预选该物品（原纯文本展示无入口）
    const ovlBody = document.getElementById('ovlBody');
    if (ovlBody) ovlBody.querySelectorAll('[data-steal]').forEach(el => {
      el.onclick = () => { OD.ui.closeOverlay(); openSteal(n, el.dataset.steal); };
    });
  }

  /** **复生**（`gr175` 用户：「直接做复生」）：扣环位或扣卷轴（复用 `OD.castNarrative` 同一把尺子）→
      `status:"active"`、HP 1；**态度与阵营都不变**（用户口径）。
      `opt` = 玩家在**多手段选择器**里挑的那一条（`OD.canRevive().options[i]`）；缺省取第一条。
      ⚠⚠ **`gr180` 真机事故（C1「按了没用」的根因）**：这个函数原来也叫 `doRevive`，与本文件后面
      **营地复活 `doRevive(p, byPlayer)`（100gp 请牧师那版）同名**。函数声明会提升、**后声明的赢**
      ⇒ 点尸体卡片的「✨ 复生」实际调到了营地那版，而它对 NPC 恒有 `if (!p || !p.isDead) return;`
      ⇒ **静默返回：不报错、不 toast、什么都不发生**（最难查的那一形态）。
      改名 `reviveNpc`；`dom-load.test.js` 加了「同作用域重名函数 = 0」的静态扫描当回归闸。 */
  /** 处决濒死 NPC（2026-10-02 用户第 22 项，**大 bug**：「客机处决 NPC 不加入合并消息队列，且状态没有同步；
      主机处决客机能看到」）。真根因 = 这个处理器原来是**纯本地**的：直接改镜像里的 `n.status`，
      既没有 `guestOp` 转发（房主不知道），也没有 `stageAdd`（DM 不知道），下一次快照一到就被盖回去。
      ⇒ 抽成房主权威入口：客机转发 → 房主改状态 + 写世界日志 + **进合并队列** + 广播快照。 */
  function executeNpc(n, byPlayer) {
    if (!n) return false;
    if (mpIsGuest() && guestOp('execute', { npcId: n.id })) return true;   // 客机：转发房主（房主执行 + 广播）
    const s9 = OD.session.get();
    /* 2026-10-02 用户第 16 条②：**当众处决**是比打晕更重的一档骚动（先把态度记下，再改状态） */
    raiseAlarm('execute', { exclude: [n.id], note: '你们当场处决了 ' + n.name });
    n.status = 'dead';
    /* gr180 真机：「☠ 已死亡 但生命值没变 0」——处决原来只改状态不清血 ⇒ 尸体卡显示 1/45。
       顺手补 diedTurn/diedDay：复生时限（回生术 = 同回合内、死者复活 = 10 天内）读的就是这两个字段。 */
    n.hp = 0;
    if (n.diedTurn == null) n.diedTurn = Number(s9 && s9.turn) || 0;
    if (n.diedDay == null) n.diedDay = Number(s9 && s9.day) || 1;
    logEvent('death', n.id, 'down', 'dead', { targetName: n.name, cause: '濒死状态下被处决' });
    /* 2026-10-02 用户第 25 项：处决也可能满足某个区域的「击杀某人」解锁条件 ⇒ 顺手扫一遍 */
    try { sweepRegionUnlocks('处决了 ' + n.name); } catch (e) {}
    appendSys('🗡 ' + esc(n.name) + ' 被处决——已死亡（尸体留在原地）', 'warn');
    /* gr181：处决同样要进合并队列（DM 得知道这人**真的死了**，不是又被非致命打晕）。 */
    stageAdd({ type: 'execute', npcName: n.name, player: byPlayer || mpSelfName() || '' });
    renderSide();
    /* 2026-10-02 用户第 22 项：**立刻广播快照**——原来要等玩家下一次操作，客机才看得到状态变化。 */
    if (mpIsHost() && OD.panelGame && OD.panelGame.broadcastSnapshot) OD.panelGame.broadcastSnapshot();
    return true;
  }
  function reviveNpc(n, opt) {
    const s = OD.session.get();
    const r = OD.canRevive(n, s);
    if (!r.ok) { OD.ui.toast(r.blocked || '现在无法复生', 'warn'); return; }
    const pick = opt || r.options[0];   // 玩家挑了就照他挑的；否则先 revivify（3 环便宜）后 raise-dead
    const cast = OD.castNarrative(s, { spell: pick.spell, casterId: pick.casterId, via: pick.via, scrollId: pick.scrollId });
    if (!cast.ok) { OD.ui.toast(cast.reason || '复生失败', 'warn'); return; }
    const spend = cast.spend || {};
    if (spend.scroll) { const i = s.inventory.indexOf(spend.scroll); if (i >= 0) s.inventory.splice(i, 1); }
    if (spend.slot) {
      const c = s.party.find(p => cast.caster && p.id === cast.caster.id) || cast.caster;
      if (c) { c.spellSlots = c.spellSlots || {}; c.spellSlots[spend.slot] = Math.max(0, (c.spellSlots[spend.slot] || 0) - 1); }
    }
    n.status = 'active';
    n.hp = 1;
    n.maxHp = Math.max(Number(n.maxHp) || 0, 1);
    delete n.diedTurn; delete n.diedDay; delete n.deadTalkDay;
    delete n.lootSeen;   // gr188：复活后若再死，同阵营目击搜刮的态度惩罚重新计一次
    if (s.speakDead && s.speakDead.npcId === n.id) s.speakDead = null;
    /* 手段写明（法术前带施法者与环级 / 卷轴写消耗）——世界日志与系统消息共用同一份措辞。 */
    const how = OD.reviveOptionLabel(pick, s.party);
    logEvent('revive', n.id, 'dead', 'active', { targetName: n.name, cause: '队伍用「' + how + '」把他救了回来' });
    appendSys('✨ ' + esc(n.name) + ' 被「' + esc(how) + '」救回来了——HP 1（态度与阵营不变）', 'item');
    /* `gr181` 用户：「复生没进合并请求消息队列？」——复生是一次**行动**，按全阻塞模型必须登记阶段事件：
       否则阶段条上看不到它、**DM 合并文本里也没有**「谁把谁救回来了」（他会以为那个人还是死的）。 */
    stageAdd({ type: 'revive', npcName: n.name, how: how, player: (OD.net && OD.net.me && OD.net.me.name) || '' });
    renderSide();
  }
  /** **复生手段选择器**（`gr180` 用户：「有多个法术可复活时，应该让玩家选择用哪一种复活：卷轴or法术？
      法术多少环？卷轴死者复生or复生术」）。
      每种手段一行：**手段（法术/卷轴）+ 环级 + 施法者**，并写清代价（花一个几环位 / 消耗一张卷轴）。
      走 `OD.ui.openOverlay`（不是 `confirmDlg`——那个只有两个按钮，装不下 3~4 种手段）。 */
  function openReviveChooser(n, rv) {
    const s = OD.session.get();
    const rows = rv.options.map((o, i) => {
      const isScroll = o.via === 'scroll';
      const who = (((s.party || []).find(x => x && x.id === o.casterId) || {}).name) || '施法者';
      const cost = isScroll ? '消耗 1 张「' + esc(o.name) + '」卷轴（用掉就没了）'
        : esc(who) + ' 花掉一个 ' + (o.level || 1) + ' 环法术位';
      return '<button class="nav" data-rv="' + i + '" style="display:block;width:100%;text-align:left;margin:6px 0">' +
        (isScroll ? '📜 ' : '✨ ') + esc(OD.reviveOptionLabel(o, s.party)) +
        '<span style="color:var(--text-dim);font-size:12px">　→ ' + cost + '</span></button>';
    }).join('');
    const body = OD.ui.openOverlay(
      '<p class="dd">把他救回来有 ' + rv.options.length + ' 种手段——<b>效果一样</b>（回 active、HP 1、态度与阵营不变），' +
      '区别只在<b>代价</b>：法术位 vs 卷轴、3 环 vs 5 环。挑一个：</p>' + rows +
      '<div style="color:var(--text-dim);margin-top:10px;font-size:12px">回生术 = 3 环，只能救「同一回合内」刚死的；' +
       '死者复活 = 5 环，死亡 10 天内都能救。</div>',
      { title: '复生 · ' + n.name, cls: 'popup' });
    body.querySelectorAll('[data-rv]').forEach(b => {
      b.onclick = () => { OD.ui.closeOverlay(); reviveNpc(n, rv.options[+b.dataset.rv]); };
    });
  }
  /** **死者交谈**（`gr175`）：3 环法术位或 `scroll-speak-with-dead` → 开 1 回合窗口（5 问上限）。
     问句走专用子请求（真 LLM，`sendDeadChat`）⇒ **不消耗回合**；主回合推进/休息后窗口失效。 */
  function doDeadTalk(n) {
    const s = OD.session.get();
    const day = s.day || 1;
    if (n.deadTalkDay === day) { OD.ui.toast('今天已经问过这具尸体了（同一具尸体一天只能问一次）', 'warn'); return; }
    const sp = OD.gateSpellOf('speak-with-dead');
    const use = OD.gateSpellUsable(s, sp);
    if (!use) { OD.ui.toast('队伍里没人会「死者交谈」，背包里也没有它的卷轴', 'warn'); return; }
    const cast = OD.castNarrative(s, { spell: 'speak-with-dead', casterId: use.who && use.who.id, via: use.via, scrollId: use.scroll });
    if (!cast.ok) { OD.ui.toast(cast.reason || '死者交谈失败', 'warn'); return; }
    const spend = cast.spend || {};
    if (spend.scroll) { const i = s.inventory.indexOf(spend.scroll); if (i >= 0) s.inventory.splice(i, 1); }
    if (spend.slot) {
      const c = s.party.find(p => cast.caster && p.id === cast.caster.id) || cast.caster;
      if (c) { c.spellSlots = c.spellSlots || {}; c.spellSlots[spend.slot] = Math.max(0, (c.spellSlots[spend.slot] || 0) - 1); }
    }
    n.deadTalkDay = day;
    s.speakDead = { npcId: n.id, turn: s.turn || 0, left: 5 };
    s.deadTalkLog = s.deadTalkLog || {};
    appendSys('💀 你对 ' + esc(n.name) + ' 的尸体施展了「死者交谈」——他只能回答 5 个问题，' +
      '且只在这一回合内有效（去做别的事，残魂就散了）', 'item');
    renderSide();
    openNpcChat(n);
  }
  /** 死者交谈问答（真 LLM 子请求，tag「死者交谈」）：1 回合窗口 + 5 问计数 + 同一天只开一次。
     ⚠ **不推进 s.turn**（不进 DM 合并）⇒ 问问题本身不消耗回合。 */
  async function sendDeadChat(n, text, fromName) {
    const s = OD.session.get();
    const w = s.speakDead;
    const alive = w && w.npcId === n.id && w.turn === (s.turn || 0) && w.left > 0;
    if (!alive) {
      const why = (!w || w.npcId !== n.id || w.turn !== (s.turn || 0))
        ? '死者的残魂早已散去——需要重新施展「死者交谈」'
        : '这具尸体已经回答不了更多问题了（5 个问题已用尽）';
      appendSys('💬 ' + esc(n.name) + ' 的尸体没有任何反应（' + why + '）', '');
      return;
    }
    if (fromName) appendSys('【死者交谈】[' + esc(fromName) + '] 问 ' + esc(n.name) + '：' + esc(text), '');
    const log = (s.deadTalkLog = s.deadTalkLog || {});
    const qa = (log[n.id] = log[n.id] || []);
    w.left--;
    try {
      const reply = await OD.llm.chat(OD.deadTalkMessages(n, s, qa, text), {
        tag: '死者交谈', profile: 'dialogue', temperature: 0.7
      });
      const ans = String(reply || '').trim() || '（尸体沉默不语）';
      qa.push({ q: text, a: ans });
      appendSys('💀 ' + esc(n.name) + '（死者交谈）：' + esc(ans), '');
      if (w.left <= 0) { s.speakDead = null; appendSys('💀 ' + esc(n.name) + ' 的尸体重归死寂（5 个问题已用尽）', ''); }
      renderSide();
    } catch (e) {
      w.left++;   // 失败不扣次数
      appendSys('⚠ 死者交谈失败（' + esc((e && e.message) || String(e)) + '）——尸体没有反应', 'warn');
    }
  }
  /** 聊天：打开对应 NPC 卡片下方的内联输入框（2026-08-30：旧顶部聊天面板已删除） */
  /** W11-02 事件管线：把 NPC 交互写进 n.dossier（纯数据；无 OD.dossier 时完全跳过）。 */
  function persistNpcDossier(n) {
    /* 2026-11-21 真机：DM 合并响应异常「cur is not defined」。
       根因：`cur` 是 OD.session IIFE 的私有变量（game.js:89），不在 panelGame 作用域；
       worldDelta.note 走到这里时抛 ReferenceError，applyDmResponse 整轮中止——
       后面的 artAuto.onMerge 也不会执行，所以连 ComfyUI 生图一并消失。
       唯一真源 = OD.session.get()，不要再引用旧闭包变量。 */
    const s0 = OD.session.get();
    if (!n || !s0 || !s0.campaignId || !OD.store || !OD.store.findCampaign) return;
    try {
      const camp = OD.store.findCampaign(s0.campaignId);
      const cp = camp && (camp.npcs || []).find(x => x && x.id === n.id);
      if (cp) { cp.dossier = n.dossier; OD.store.saveCampaign(camp); }
    } catch (e) {}
  }
  function npcDossierRecord(n, type, note) {
    if (!n || !OD.dossier || !OD.dossier.apply) return;
    try {
      n.dossier = OD.dossier.apply(n.dossier, { type: type, note: note || '', at: new Date().toISOString().slice(0, 10) });
      /* W11-08：同时写回冒险档案的 NPC —— 区域切换/读档/客机快照都从档案或 s.npcs 拿得到。 */
      persistNpcDossier(n);
    } catch (e) {}
  }
  /** W11-06：玩家 DNA（目标/恐惧/羁绊/缺点/秘密/角色弧）；单纯角色扮演字段，不参与规则。 */
  function openPlayerDna(p) {
    if (!p) return;
    const d = p.dna || {};
    const fields = [
      ['goal', '目标', d.goal || '', '你此刻最想得到什么'],
      ['fear', '恐惧', d.fear || '', '最怕失去/面对什么'],
      ['bond', '羁绊', d.bond || '', '放不下的人/地方/承诺'],
      ['flaw', '缺点', d.flaw || '', '会把你带进麻烦的性格'],
      ['secret', '秘密', d.secret || '', '还没告诉队伍的事'],
      ['arc', '角色弧', d.arc || '', '你想在故事里变成什么样的人']
    ];
    const body = OD.ui.openOverlay(
      '<div class="dna-wrap">' + fields.map(([k, label, val, ph]) =>
        '<div class="dna-row"><label>' + label + '</label><textarea data-dna="' + k + '" rows="2" placeholder="' + ph + '">' + esc(val) + '</textarea></div>').join('') + '</div>',
      { title: '🧬 ' + esc(p.name) + ' · 人物 DNA', cls: 'popup dna-pop' });
    const btn = document.createElement('button');
    btn.className = 'action'; btn.textContent = '保存人物 DNA';
    btn.onclick = () => {
      const out = {};
      body.querySelectorAll('[data-dna]').forEach(el => { out[el.dataset.dna] = String(el.value || '').trim().slice(0, 300); });
      p.dna = out;
      OD.ui.closeOverlay();
      OD.ui.toast('已保存 ' + p.name + ' 的人物 DNA', 'ok');
      renderSide();
    };
    body.appendChild(btn);
  }
  /** W11-05：NPC 情报卡（可看可改标签/注记；不改态度/信任/恐惧的规则值）。 */
  function openNpcDossier(n) {
    if (!n || !OD.dossier) return;
    const d = OD.dossier.normalize(n.dossier, n);
    const tags = (d.tags || []).join('、');
    const evs = (d.events || []).slice(-8).reverse().map(e =>
      '<div class="dna-ev"><b>' + esc(e.type) + '</b> ' + esc(e.note || '') + ' <span class="dna-at">' + esc(e.at || '') + '</span></div>').join('');
    const body = OD.ui.openOverlay(
      '<div class="dna-wrap">' +
      '<div class="dna-kpis">' +
        '<div><b>' + d.attitude + '</b><span>态度</span></div>' +
        '<div><b>' + d.trust + '</b><span>信任</span></div>' +
        '<div><b>' + d.fear + '</b><span>恐惧</span></div>' +
        '<div><b>' + d.interactions + '</b><span>互动</span></div>' +
      '</div>' +
      '<div class="dna-row"><label>标签（顿号/逗号分隔）</label><input id="dnaTags" type="text" value="' + esc(tags) + '"></div>' +
      '<div class="dna-row"><label>你记得的注记</label><textarea id="dnaNote" rows="2" placeholder="例如：欠他一个人情 / 不再相信我们"></textarea></div>' +
      '<div class="dna-row"><label>最近事件</label><div class="dna-evs">' + (evs || '<span class="desc">还没有记录</span>') + '</div></div>' +
      '</div>',
      { title: '🧬 ' + esc(n.name) + ' · 印象', cls: 'popup dna-pop' });
    const btn = document.createElement('button');
    btn.className = 'action'; btn.textContent = '保存标签/注记';
    btn.onclick = () => {
      const t = (body.querySelector('#dnaTags').value || '').split(/[、,，]/).map(s => s.trim()).filter(Boolean);
      const note = (body.querySelector('#dnaNote').value || '').trim();
      const curD = OD.dossier.normalize(n.dossier, n);
      curD.tags = Array.from(new Set(t)).slice(0, 30);
      if (note) curD.notes = curD.notes.concat(note.slice(0, 200)).slice(-30);
      n.dossier = curD;
      persistNpcDossier(n);
      OD.ui.closeOverlay();
      OD.ui.toast('已保存对 ' + n.name + ' 的印象', 'ok');
      renderSide();
    };
    body.appendChild(btn);
    /* W11-03：真实 LLM 摘要（6h 冷却；prompt/parse 在 OD.dossier） */
    const sumBtn = document.createElement('button');
    sumBtn.className = 'action'; sumBtn.textContent = '🧠 AI 总结（6h 一次）';
    sumBtn.onclick = () => {
      sumBtn.disabled = true;
      OD.dossier.requestSummary(n.dossier || d).then(r => {
        sumBtn.disabled = false;
        if (r && r.ok) {
          const cur = OD.dossier.normalize(n.dossier, n);
          cur.summary = r.summary;
          cur.summaryAt = r.at;
          n.dossier = cur;
          persistNpcDossier(n);
          OD.ui.toast('已生成印象：' + r.summary, 'ok');
          renderSide();
        } else {
          const why = (r && (r.reason === 'cooldown' ? '6 小时内已总结过' :
            r.reason === 'llm-unavailable' ? 'LLM 未启用（先在设置里填 API Key）' :
            r.reason === 'error' ? ('请求失败：' + (r.error || '')) : (r.reason || '失败')));
          OD.ui.toast('AI 总结失败：' + why, 'warn');
        }
      });
    };
    body.appendChild(sumBtn);
  }
  function openNpcChat(n) {
    if (npcSel && npcSel.id !== n.id) clearNpcPending(npcSel.id);   // 切 NPC：旧会话待回复作废（防串台）
    if (!n.dossier || n.dossier.known !== true) npcDossierRecord(n, 'met', '首次交谈');
    npcSel = n;
    renderSide();
    const inp = $('npcChatText');
    if (inp && inp.focus) inp.focus();
  }
  /** 2026-08-30：关闭 NPC 聊天（✕ 关闭 / 再点聊天按钮）——清待回复 + 客机 busy 复位 */
  function closeNpcChat() {
    if (npcSel) clearNpcPending(npcSel.id);
    if (mpIsGuest() && OD.net && OD.net.me) OD.net.sendToHost('player.busy', { player: OD.net.me.name, label: '' });
    npcSel = null;
    renderSide();
  }
  /**
   * NPC 回复（原型模拟）：按智力属性分档扮演——低智（<7）短句简单、中智（7-12）正常、
   * 高智（≥13）线索丰富；商人关键词引导交易。
   * 正式版 = 子 API 请求：提示词装配 = NPC 属性（int/cha/战斗数据）+ 背景 desc +
   * 世界书上下文 + 会话记忆，让 LLM 扮演符合人设的角色（联机每人独立会话）。
   */
  async function npcReply(n, text) {
    // 2026-08-27 用户：NPC 聊天接入 LLM 子会话（真正聊天）——人设 + 世界书 + 会话历史注入；无 key 回退模拟
    if (OD.llm.enabled()) {
      const s = OD.session.get();
      const wb = OD.findWorldbook(s.worldbook);
      const att = ((s.npcs.find(x => x.id === n.id) || {}).attitude != null ? s.npcs.find(x => x.id === n.id).attitude : 50);
      const known = npcKnowsEvents(n, 6);   // 2026-09-11 知识边界：他知道的世界事件
      const vis = npcVisibleEntries(n);     // 2026-09-11 可见词条（links ∪ 常驻 ∪ 已解锁）
      const dlgStyle = (OD.promptOf && OD.promptOf('去AI味-对话')) || '';
      const sys = [
        '你是 TRPG 中的 NPC：' + n.name + '（' + (n.role || '角色') + '）',
        '【性格】' + (n.personality || '未指定'),
        '【背景故事】' + (n.story || n.desc || ''),
        '【秘密】' + (n.secret || '无'),
        '【动机】' + (n.motive || ''),
        '【态度】' + att + '（0 敌意 / 50 中立 / 100 友好——态度低则冷淡警惕，高则热情）',
        // 2026-09-11 信念与真相分离：NPC 说的可以是错的——悬疑里 NPC 说谎是"信息状态"，不是矛盾
        (n.believes ? '【你的信念】' + n.believes + '（你对此深信不疑，即使它与真相不符——就照你相信的说）' : ''),
        // 2026-09-11 知识边界：只注入他可能知道的事（原为世界书**全量**注入——村口的乞丐知道全部剧情线索）
        '【你知道的事】' + (known.length
          ? known.map(e => LOG_TYPE_CN[e.type] + '·' + e.targetName + (e.cause ? '（' + e.cause + '）' : '')).join('；')
          : '（你不太清楚外面发生了什么）'),
        '【你知道的见闻】' + (vis.length ? vis.map(e => e.name + '：' + String(e.content || '').slice(0, 50)).join('；') : '（无）'),
        '【规则】以该 NPC 的口吻用简体中文回复 1-2 句，符合性格与当前态度；**只依据【你知道的事】【你知道的见闻】回答**，其余用角色口吻回避、猜测或表示不知情，不要凭空知道；不主动泄露秘密，除非玩家问到相关线索且态度足够；不要提及你是 AI/原型/模拟等字眼。',
        (dlgStyle ? '【对话文风（只约束你说出口的话）】\n' + dlgStyle : '')
      ].filter(Boolean).join('\n');
      const hist = npcHist(n.id).slice(-6).map(m => (m.role === 'player' ? '玩家' : n.name) + '：' + m.text).join('\n');
      // 2026-08-27 C1：NPC 会话带工具（query_world/getDetail——需要确认世界细节/怪物情报时主动查）
      const tools = [
        { name: 'query_world', description: '查询世界书词条（输入关键字，返回词条标题与内容摘要）',
          parameters: { type: 'object', properties: { kw: { type: 'string', description: '关键字' } }, required: ['kw'] } },
        { name: 'get_detail', description: '获取怪物/物品/法术的全量数据（type: monster|item|spell, id: 英文 id）',
          parameters: { type: 'object', properties: { type: { type: 'string', enum: ['monster', 'item', 'spell'] }, id: { type: 'string' } }, required: ['type', 'id'] } }
      ];
      const toolImpl = (name, args) => {
        if (name === 'query_world') return OD.queryWorld(args.kw, s.worldbook && OD.findWorldbook(s.worldbook) ? OD.findWorldbook(s.worldbook).id : undefined);
        if (name === 'get_detail') return OD.getDetail(args.type, args.id);
        return null;
      };
      const reply = await OD.llm.chatWithTools([
        { role: 'system', content: sys },
        { role: 'user', content: '对话历史：\n' + (hist || '（无）') + '\n玩家现在说：' + text }
      ], tools, toolImpl, { maxTokens: 300, profile: 'dialogue', temperature: 0.85,
        tag: 'DM 工具对话·' + ((n && n.name) || 'NPC') });   // 2026-09-28：日志抬头带 NPC 名；2026-11-21 对话特化
      if (reply) return '（' + n.name + '）' + reply.trim();
    }
    if (/商人|买|卖|价格|货物|交易/.test(text) && n.merchant) {
      return '（' + n.name + '）' + '货架上应有尽有——看看我的货物吧（点下方「交易」）。';
    }
    // 2026-08-27 玩法层：冒险档案深度字段注入——personality 影响语气、story/secret 提供人设台词
    if (n.personality || n.story) {
      const person = n.personality ? n.personality.slice(0, 24) : '';
      const storyHit = n.story && text.length >= 2 && n.story.indexOf(text.slice(0, Math.min(4, text.length))) !== -1;
      if (storyHit && n.secret) {
        return '（' + n.name + '）' + '（压低声音）既然你问到这个……' + n.secret.slice(0, 40) + '……我只告诉你一个人。';
      }
      if (n.motive && /为什么|目的|想|要什么/.test(text)) {
        return '（' + n.name + '）' + '（' + person + '）' + n.motive.slice(0, 60);
      }
      if (n.story && /你|谁|以前|过去|经历/.test(text)) {
        return '（' + n.name + '）' + '（' + person + '）' + n.story.slice(0, 60) + '……';
      }
    }
    const int = n.int != null ? n.int : 10;
    if (int < 7) {   // 低智力：短句、词汇简单
      const dumb = ['唔……', '不、不懂。', '饿……有吃的吗？'];
      return '（' + n.name + '）' + dumb[Math.floor(Math.random() * dumb.length)];
    }
    if (int >= 13) {   // 高智力：线索丰富、推理多
      const smart = [
        '（' + n.name + '）' + '你提到"' + text.slice(0, 10) + '"……结合最近商队的动向，我认为线索指向北哨塔——但那里的守卫不太干净。',
        '（' + n.name + '）' + '（原型：高智力 NPC 的对话将走子 API——携带完整属性与背景的提示词，回答会更贴合人设与局势）'
      ];
      return smart[Math.floor(Math.random() * smart.length)];
    }
    const lines = [
      '（' + n.name + '）' + '这事儿说来话长……改天酒馆里细聊。',
      '（' + n.name + '）' + '你是生面孔——最近北边不太平，路上小心。',
      '（' + n.name + '）' + '嗯？' + text.slice(0, 12) + '……这事儿我可不好多说。'
    ];
    return lines[Math.floor(Math.random() * lines.length)];
  }
  /** 房主 UI 版：读输入框 → 执行体（多人时客机聊天框也复用同一 HTML 结构） */
  function sendNpcChat() {
    const n = npcSel;   // 捕获发送时的 NPC（切换后回复不串台）
    const input = $('npcChatText');
    const text = input.value.trim();
    if (!text || !n) return;
    input.value = '';
    if (mpIsGuest()) { sendNpcChatGuest(n, text); return; }   // 客机走广播通道
    sendNpcChatInner(n, text, OD.net.me && OD.net.me.name ? OD.net.me.name : '');
  }
  /** 执行体（房主本地 + 客机事件共用）：登记阶段事件 → 子会话回复 → 广播给房间。
     fromName 非空 = 客机发来（消息流标注 [玩家名]） */
  function sendNpcChatInner(n, text, fromName) {
    if (mpGenerating) { OD.ui.toast('⏳ 冒险档案生成中，请稍候…', 'warn'); return; }   // 2026-08-28 生成锁
    /* 2026-09-29 gr175：**死尸走专用子请求**（真 LLM「死者交谈」）——不进 DM 合并、不消耗回合。 */
    if (n.status === 'dead') { sendDeadChat(n, text, fromName); return; }
    // 2026-08-30 用户：房主自己聊天也标注名字（fromName 缺省 = 房主本地）
    fromName = fromName || mpSelfName();
    // 2026-08-29 用户：动作提示全员可见（不含聊天内容——内容走消息流）
    if (fromName) appendSys('【聊天】[' + esc(fromName) + '] 正在与 ' + esc(n.name) + ' 交谈', '');
    const evt = stageAdd({ type: 'npc-chat', npcId: n.id, npcName: n.name, text, player: fromName || '' });   // 2026-08-31：事件引用保留——NPC 回应挂回事件（合并请求可见）
    clearNpcPending(n.id);   // 同 NPC 连发：旧待回复作废（正式版 = abort 上一请求）
    const h = npcHist(n.id);
    h.push({ role: 'player', text });
    markToldByMention(n, text);   // 2026-09-11 知识边界规则③：玩家告诉他的事，他从此知道
    // 2026-08-27 微信式消息流：NPC 聊天镜像到主聊天区（玩家消息 + NPC 回复都在时间线）
    // 2026-08-30：旧侧栏聊天面板删除——内容只走中间主聊天区；发送者名字显示在消息头部
    pushMsg('player', '（对 ' + n.name + '）' + text, fromName);
    npcChatTimers[n.id] = setTimeout(async () => {
      delete npcChatTimers[n.id];
      const reply = await npcReply(n, text);   // 用发送时捕获的 NPC 扮演（切走后已清除定时器，双保险）
      if (evt && evt.reply == null) evt.reply = reply;   // 2026-08-31 修：回应挂在阶段事件上——合并请求含 NPC 原文回应（用户反馈缺陷）
      h.push({ role: 'npc', text: reply });
      pushMsg('npc', reply);   // 镜像主聊天区（微信式时间线）
      if (mpIsHost()) OD.net.broadcastToRoom('msg.npc', { text: reply });   // 客机看到 NPC 回复
    }, OD.llm.enabled() ? 50 : 400 + Math.random() * 400);
  }
  /** 客机版 NPC 聊天：乐观镜像 + busy 广播 + 事件发房主（回复由房主广播回来） */
  function sendNpcChatGuest(n, text) {
    const h = npcHist(n.id);
    h.push({ role: 'player', text });
    pushMsg('player', '（对 ' + n.name + '）' + text, OD.net.me.name);   // 2026-08-30：旧侧栏面板删除——内容走中间主聊天区 + 发送者名字
    OD.net.sendToHost('player.event', { type: 'npc-chat', npcId: n.id, npcName: n.name, text, player: OD.net.me.name });
  }
  /** 客机版打开 NPC 聊天（2026-08-30：输入框嵌卡片下方——renderRight 共用渲染；busy 广播让房主看到"玩家2 正在和 XXX 聊天"） */
  function openNpcChatGuest(n) {
    if (npcSel && npcSel.id !== n.id) clearNpcPending(npcSel.id);
    npcSel = n;
    OD.net.sendToHost('player.busy', { player: OD.net.me.name, label: '正在和 ' + n.name + ' 聊天' });
    renderSide();
    const inp = $('npcChatText');
    if (inp && inp.focus) inp.focus();
  }

  /**
   * 交易（BG3 式三区：玩家背包左 / 商人货物右 / 中间双等待列表——我方出 + 我要买）
   * 价格公式（用户数据表）：调整系数 = 2.5 − 游说加值×0.1 − 态度修正；买 = 值×系数、卖 = 值÷系数
   * 游说加值 = 队伍中游说最高角色（魅力修正 + 有「说服」技能熟练 +2）
   * 平衡报价 = 金币差额进等待列表（建立交易时才结算）——不在弹层外动队伍金币（防无限增长）
   */
  /** 物品悬浮详情（交易面板方块用）：名字 + 价格/类型/骰/AC/重量 + desc */
  function itemTipHtml(it, priceLabel) {
    const meta = [priceLabel, it.cost, it.dice, it.category === 'armor' ? 'AC ' + it.acBase : '', it.weight]
      .filter(Boolean).join(' · ');
    return '<div class="sq-tip"><div class="st-n">' + esc(it.name) + '</div>' +
      '<div class="st-meta">' + esc(meta) + '</div>' +
      '<div class="st-d">' + esc(it.desc) + '</div></div>';
  }

  function openTrade(n) {
    const s = OD.session.get();
    const fmt = g => Math.round(g * 100) / 100;
    if (n.attitude < 20) { OD.ui.toast(n.name + ' 对你充满敌意，拒绝交易（先说服/交钱，或直接开战）', 'warn'); return; }
    // 游说加值（队伍最高）：走唯一真源（魅力修正 + 熟练/专精/万事通）
    const persuasion = Math.max(...s.party.map(p => OD.checkBonus(p, '游说', 'cha').mod));
    // 态度修正：≥70 友好 +0.3 / 40-69 中立 0 / 20-39 冷淡 −0.3
    const attAdj = n.attitude >= 70 ? 0.3 : n.attitude >= 40 ? 0 : -0.3;
    const factor = Math.max(0.5, 2.5 - persuasion * 0.1 - attAdj);   // 系数越小买越便宜、卖越高（游说 +15 → 1.0 平价）
    const buyPrice = it => Math.max(1, Math.round(OD.costToGp(it.cost) * factor));
    const sellPrice = it => Math.max(1, Math.floor(OD.costToGp(it.cost) / factor));
    let sellList = [];   // 我方出（待售物品，2026-08-25 数量化：{id, n}——点击累加，✕ 递减）
    let buyList = [];    // 我要买（待购，同 {id, n}）
    let bagCounts = {}, stockCounts = {};   // 2026-08-25 修：提至 openTrade 作用域——原在 draw 内声明，
                                            // 事件委托回调引用致 ReferenceError（点击物品无效）
    let qtyPrompt = null;                   // 2026-08-25 Ctrl+左键自定义数量：{ id, max, from: 'bag'|'stock' }——
                                            // 面板内嵌输入条（ui.js 单层弹层，confirmDlg 会顶掉交易面板）
    let sellGold = 0;    // 我方出的金币（按需放入：补差额；可 ✕ 剔除回背包）
    let merchantBack = 0; // 平衡报价后商人将补你的金币（等待列表项，可 ✕ 放弃；建立交易时结算）
    let diff = 0;        // 物品差额（事件委托读取：正 = 我方出不够）
    const merchantGold = () => n.gold || 0;   // 商人独立钱包（初始数据，交易付钱后减少）

    const body = OD.ui.openOverlay('', { title: '交易 · ' + n.name + '（游说 ' + fmt(persuasion) + ' · 系数 ' + fmt(factor) + '）', cls: 'popup trade-panel' });
    const draw = () => {
      // 面板每次重开都拿到**新的** #ovlBody（openOverlay 整体重建 root().innerHTML）——
      // 闭包里的 body 会指向已脱离文档的旧节点，这里取实时节点，renderSide 钩子才不会画到废节点上
      const live = document.getElementById('ovlBody') || body;
      const sellTotal = sellList.reduce((a, x) => a + sellPrice(OD.findItem(x.id)) * x.n, 0) + sellGold;
      const buyTotal = buyList.reduce((a, x) => a + buyPrice(OD.findItem(x.id)) * x.n, 0);
      diff = buyTotal - sellTotal;   // 正 = 我方出不够（需补金币）；负 = 我方出多了（商人补）
      const goldN = OD.session.goldCount(s);   // 金币与物品一样：出现在背包列表（点击按需放入我方出）
      const mg = merchantGold();
      // 物品方形格（同 id 多份堆叠为一个方块：右上价值角标 + 右下 ×N 数量 + 中央名字 + 悬浮详情；
      // 金币/钱包为行式条目）
      bagCounts = {};
      s.inventory.forEach(id => { if (typeof id === 'string' && id !== 'gold') bagCounts[id] = (bagCounts[id] || 0) + 1; });
      const bagItems = Object.keys(bagCounts).map(id => {
        const it = OD.findItem(id);
        if (!it || !OD.costToGp(it.cost)) return '';
        const n = bagCounts[id];
        const rc = it.rarity === '非普通' ? ' green' : it.rarity === '稀有' ? ' blue' :
          it.rarity === '非常稀有' ? ' purple' : it.rarity === '传说' ? ' gold' : '';   // 2026-08-25 稀有度五色
        return '<div class="sq-cell clickable trade-cell' + rc + '" data-from="bag" data-id="' + esc(id) + '">' +
          '<span class="sq-count">' + fmt(sellPrice(it)) + '</span>' +
          (n > 1 ? '<span class="sq-n">×' + n + '</span>' : '') +
          '<span class="tr-name">' + esc(it.name) + '</span>' +
          itemTipHtml(it, '卖出 ' + fmt(sellPrice(it)) + ' gp' + (n > 1 ? ' · ×' + n + ' 件' : '')) + '</div>';
      }).filter(Boolean);
      stockCounts = {};
      n.stock.forEach(id => { stockCounts[id] = (stockCounts[id] || 0) + 1; });
      const stockItems = Object.keys(stockCounts).map(id => {
        const it = OD.findItem(id);
        if (!it) return '';
        const n = stockCounts[id];
        const rc = it.rarity === '非普通' ? ' green' : it.rarity === '稀有' ? ' blue' :
          it.rarity === '非常稀有' ? ' purple' : it.rarity === '传说' ? ' gold' : '';   // 2026-08-25 稀有度五色
        return '<div class="sq-cell clickable trade-cell' + rc + '" data-from="stock" data-id="' + esc(id) + '">' +
          '<span class="sq-count">' + fmt(buyPrice(it)) + '</span>' +
          (n > 1 ? '<span class="sq-n">×' + n + '</span>' : '') +
          '<span class="tr-name">' + esc(it.name) + '</span>' +
          itemTipHtml(it, '买入 ' + fmt(buyPrice(it)) + ' gp' + (n > 1 ? ' · ×' + n + ' 件' : '')) + '</div>';
      }).filter(Boolean);
      const diffHint = diff > 0
        ? '我方出不够：还差 ' + fmt(diff) + ' gp——点击背包「💰 金币」补足'
        : diff < 0
          ? (merchantBack > 0
              ? '✓ 平衡：' + esc(n.name) + ' 将补你 ' + fmt(merchantBack) + ' gp（钱包剩 ' + fmt(mg - merchantBack) + '）' + (mg < -diff ? '，差额 ' + fmt(-diff - mg) + ' 为赠送' : '')
              : '我方出多了：差额 ' + fmt(-diff) + ' gp——点「补足差额」向' + esc(n.name) + '要钱（钱包 ' + fmt(mg) + '）')
          : '天平已平 ✓（可建立交易）';
      // 可建立：物品对等（diff=0 且非空）或 我方出多且已平衡要钱（merchantBack>0）
      const canGo = diff === 0
        ? (sellList.length || buyList.length || sellGold > 0)
        : diff < 0 && merchantBack > 0;
      live.innerHTML =
        '<div class="ia-title">💰 队伍金币：' + fmt(goldN) + ' gp　·　游说 ' + fmt(persuasion) +
        '（系数 ' + fmt(factor) + '：买 ×' + fmt(factor) + ' / 卖 ÷' + fmt(factor) + '）</div>' +
        '<div class="pvtext" style="color:var(--text-dim);margin:2px 0 6px;font-size:11px">' +
        '操作：左键 = 放 1 件 · <b>Ctrl+左键</b> = 自定义数量 · 右键 = 移除一件 · 金币/钱包点击按差额放入/要钱</div>' +
        (qtyPrompt ? (function () {
          const qit = OD.findItem(qtyPrompt.id);
          return '<div class="trade-qty">' +
            '<span>' + esc(qit ? qit.name : '') + '　自定义数量（最多 ' + qtyPrompt.max + ' 件）：</span>' +
            '<input id="qtyInput" type="number" min="1" max="' + qtyPrompt.max + '" value="' + Math.min(5, qtyPrompt.max) + '" />' +
            '<button class="nav primary" id="qtyOk">放入</button>' +
            '<button class="nav" id="qtyCancel">取消</button></div>';
        })() : '') +
        '<div class="trade-cols">' +
        /* 左：我的背包（物品 = 方形格，点击放入等待列表；金币条目行式） */
        '<div class="trade-col"><div class="listhead">我的背包（点击放入 · Ctrl+点击自定义数量 · 右键移除）</div>' +
        (goldN > 0 ? '<div class="ia-row clickable" data-from="gold"><span class="ia-p">💰 金币　<span class="eq-ac">' + fmt(goldN) + ' gp</span></span></div>' : '') +
        (bagItems.length ? '<div class="sq-grid trade-grid">' + bagItems.join('') + '</div>' : '<div class="pvtext">背包空空。</div>') + '</div>' +
        /* 中：等待交易（我方出含金币项 + 我要买） */
        '<div class="trade-col trade-mid"><div class="listhead">我方出（' + fmt(sellTotal) + ' gp）</div>' +
        sellList.map(x => {
          const it = OD.findItem(x.id);
          return '<div class="ia-row"><span class="ia-p">' + esc(it.name) + (x.n > 1 ? ' ×' + x.n : '') + '　<span class="eq-ac">' + fmt(sellPrice(it) * x.n) + ' gp</span></span>' +
            '<button class="pvbtn" data-rm="sell" data-id="' + esc(x.id) + '">✕</button></div>';
        }).join('') +
        (sellGold > 0 ? '<div class="ia-row"><span class="ia-p">💰 金币 ×' + fmt(sellGold) + '　<span class="eq-ac">' + fmt(sellGold) + ' gp</span></span>' +
          '<button class="pvbtn" data-rm="gold">✕ 剔除</button></div>' : '') +
        (sellList.length || sellGold > 0 ? '' : '<div class="pvtext" style="color:var(--text-dim)">（空）</div>') +
        '<div class="listhead" style="margin-top:10px">我要买（' + fmt(buyTotal) + ' gp）</div>' +
        buyList.map(x => {
          const it = OD.findItem(x.id);
          return '<div class="ia-row"><span class="ia-p">' + esc(it.name) + (x.n > 1 ? ' ×' + x.n : '') + '　<span class="eq-ac">' + fmt(buyPrice(it) * x.n) + ' gp</span></span>' +
            '<button class="pvbtn" data-rm="buy" data-id="' + esc(x.id) + '">✕</button></div>';
        }).join('') +
        (merchantBack > 0 ? '<div class="ia-row"><span class="ia-p">🏪 ' + esc(n.name) + ' 补你　<span class="eq-ac">' + fmt(merchantBack) + ' gp</span></span>' +
          '<button class="pvbtn" data-rm="back">✕ 放弃</button></div>' : '') +
        (buyList.length || merchantBack > 0 ? '' : '<div class="pvtext" style="color:var(--text-dim)">（空）</div>') + '</div>' +
        /* 右：商人货物（物品 = 方形格；钱包金币行式——点它 = 向商人要钱入等待列表） */
        '<div class="trade-col"><div class="listhead">' + esc(n.name) + ' 的货物（点击买入 · Ctrl+点击自定义数量 · 右键移除）</div>' +
        (mg > 0 ? '<div class="ia-row clickable" data-from="mgold"><span class="ia-p">🏪 ' + esc(n.name) + ' 的金币（钱包）　<span class="eq-ac">' + fmt(mg) + ' gp</span></span></div>' : '') +
        (stockItems.length ? '<div class="sq-grid trade-grid">' + stockItems.join('') + '</div>' : '<div class="pvtext">货物空空。</div>') + '</div>' +
        '</div>' +
        '<div class="trade-foot"><span class="trade-diff ' + (diff > 0 ? 'neg' : diff < 0 ? 'pos' : '') + '">' +
        diffHint + '</span>' +
        '<button class="nav" id="tfBalance"' + (diff === 0 ? ' disabled' : '') + '>补足差额</button>' +
        '<button class="nav primary" id="tfGo"' + (canGo ? '' : ' disabled') + '>建立交易</button></div>';
      // 数量输入条绑定（2026-08-25：Ctrl+左键自定义数量——面板内嵌，回车确认）
      const qOk = body.querySelector ? body.querySelector('#qtyOk') : null;
      if (qOk) {
        const qInp = body.querySelector('#qtyInput');
        const apply = () => {
          const q = parseInt(qInp.value, 10);
          if (isNaN(q) || q < 1) { OD.ui.toast('请输入有效数量', 'warn'); return; }
          const n = Math.min(q, qtyPrompt.max);
          if (qtyPrompt.from === 'bag') {
            const entry = sellList.find(x => x.id === qtyPrompt.id);
            if (entry) entry.n += n; else sellList.push({ id: qtyPrompt.id, n });
          } else {
            const entry = buyList.find(x => x.id === qtyPrompt.id);
            if (entry) entry.n += n; else buyList.push({ id: qtyPrompt.id, n });
          }
          qtyPrompt = null;
          draw();
        };
        qOk.onclick = apply;
        body.querySelector('#qtyCancel').onclick = () => { qtyPrompt = null; draw(); };
        qInp.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); apply(); } };
        qInp.focus();
      }
    };
    /* 事件委托（绑定一次，draw 重建 DOM 不受影响）：背包/货物/金币点击 → 等待列表 */
    body.addEventListener('click', e => {
      const from = e.target && e.target.closest ? e.target.closest('[data-from]') : null;
      if (from) {
        if (from.dataset.from === 'gold') {
          // 金币按需放入我方出：补差额（diff>0）；放多了可 ✕ 剔除或点平衡自动退回（2026-08-30）
          if (diff <= 0) { OD.ui.toast('我方出已够，无需放金币' + (sellGold > 0 ? '（多余可 ✕ 剔除或点「补足差额」自动退回）' : ''), 'warn'); return; }
          const put = Math.min(diff, OD.session.goldCount(s) - sellGold);
          if (put <= 0) { OD.ui.toast('金币不足，还差 ' + fmt(diff - sellGold) + ' gp', 'warn'); return; }
          sellGold += put;
          if (diff - put > 0) OD.ui.toast('还差 ' + fmt(diff - put) + ' gp，可继续放入或剔除', '');
          else OD.ui.toast('天平已平 ✓', 'ok');
        } else if (from.dataset.from === 'mgold') {
          // 商人钱包金币：点击 = 向商人要钱入等待列表（按差额；钱包不足差额=赠送）
          if (diff >= 0) { OD.ui.toast('我方出不足，无需向商人要钱', 'warn'); return; }
          const take = Math.min(-diff, merchantGold());
          if (take <= 0) { OD.ui.toast(n.name + ' 的钱包空了', 'warn'); return; }
          merchantBack = take;
          OD.ui.toast('向 ' + n.name + ' 要了 ' + fmt(take) + ' gp' +
            (merchantGold() < -diff ? '（钱包不足，差额 ' + fmt(-diff - take) + ' 为赠送）' : ' ✓'), 'ok');
        } else if (from.dataset.from === 'bag') {
          // 2026-08-25 用户：点击累加（原只能放 1 个）——上限 = 背包持有数；Ctrl+左键 = 自定义数量
          const id = from.dataset.id;
          const it = OD.findItem(id);
          const entry = sellList.find(x => x.id === id);
          const have = bagCounts[id] || 0;
          const put = entry ? entry.n : 0;
          const max = have - put;
          if (max <= 0) { OD.ui.toast('背包只有 ' + have + ' 件「' + esc(it.name) + '」', 'warn'); return; }
          if (e.ctrlKey) { qtyPrompt = { id, max, from: 'bag' }; draw(); return; }
          if (entry) entry.n++;
          else sellList.push({ id, n: 1 });
        } else {
          const id = from.dataset.id;
          const it = OD.findItem(id);
          const entry = buyList.find(x => x.id === id);
          const have = stockCounts[id] || 0;
          const put = entry ? entry.n : 0;
          const max = have - put;
          if (max <= 0) { OD.ui.toast(esc(n.name) + ' 只有 ' + have + ' 件「' + esc(it.name) + '」', 'warn'); return; }
          if (e.ctrlKey) { qtyPrompt = { id, max, from: 'stock' }; draw(); return; }
          if (entry) entry.n++;
          else buyList.push({ id, n: 1 });
        }
        draw();
        return;
      }
      const rm = e.target && e.target.closest ? e.target.closest('[data-rm]') : null;
      if (rm) {
        if (rm.dataset.rm === 'gold') { sellGold = 0; }   // 金币剔除返回背包
        else if (rm.dataset.rm === 'back') { merchantBack = 0; }   // 放弃商人补金（差额白送）
        else {
          const arr = rm.dataset.rm === 'sell' ? sellList : buyList;
          const entry = arr.find(x => x.id === rm.dataset.id);
          if (entry) { entry.n--; if (entry.n <= 0) arr.splice(arr.indexOf(entry), 1); }
        }
        draw();
        return;
      }
      if (e.target && e.target.closest && e.target.closest('#tfBalance')) {
        // 补足差额（双向平衡）：我方出不够 → 我方放金币；
        // 2026-08-30 用户：我方出多了 → **优先减少我方放的金币**回背包（防玩家多放金币被坑），
        // 金币退完仍有差额才向商人要钱（钱包不足则部分赠送）
        if (diff > 0) {
          const put = Math.min(diff, OD.session.goldCount(s) - sellGold);
          if (put <= 0) { OD.ui.toast('金币不足，还差 ' + fmt(diff - sellGold) + ' gp', 'warn'); return; }
          sellGold += put;
          if (diff - put > 0) OD.ui.toast('还差 ' + fmt(diff - put) + ' gp，可继续放入或剔除', '');
          else OD.ui.toast('天平已平 ✓', 'ok');
        } else if (diff < 0) {
          const excess = -diff;
          const backGold = Math.min(sellGold, excess);   // 优先退回自己放的金币
          sellGold -= backGold;
          const rest = excess - backGold;
          const take = rest > 0 ? Math.min(rest, merchantGold()) : 0;
          merchantBack = take;
          OD.ui.toast(
            (backGold > 0 ? '已退回我方金币 ' + fmt(backGold) + ' gp 到背包' : '') +
            (take > 0 ? '，向 ' + n.name + ' 要了 ' + fmt(take) + ' gp' : '') +
            (rest > take ? '（差额 ' + fmt(rest - take) + ' 为赠送）' : '') +
            (rest === 0 ? '，天平已平 ✓' : ''), rest === 0 ? 'ok' : '');
        }
        draw();
        return;
      }
      if (e.target && e.target.closest && e.target.closest('#tfGo')) {
        if (diff > 0) return;   // 我方出不足不可建立
        if (mpIsGuest()) {   // 2026-08-29 客机：结算转发房主（价格/数量以房主实时数据重算——快照可能陈旧）
          guestOp('trade', { npcId: n.id, sellGold, merchantBack, sell: sellList, buy: buyList });
          OD.ui.closeOverlay();
          return;
        }
        doTrade(n, { sellGold, merchantBack, sell: sellList, buy: buyList });
      }
    });
    /* 2026-08-25 用户：交易面板右键 = 从等待列表移除（阻止浏览器菜单） */
    body.addEventListener('contextmenu', e => {
      const from = e.target && e.target.closest ? e.target.closest('[data-from]') : null;
      if (!from || !from.dataset.id) return;
      e.preventDefault();
      const id = from.dataset.id;
      if (from.dataset.from === 'bag') {
        const entry = sellList.find(x => x.id === id);
        if (entry) { entry.n--; if (entry.n <= 0) sellList.splice(sellList.indexOf(entry), 1); }
      } else if (from.dataset.from === 'stock') {
        const entry = buyList.find(x => x.id === id);
        if (entry) { entry.n--; if (entry.n <= 0) buyList.splice(buyList.indexOf(entry), 1); }
      } else return;
      draw();
    });
    // 2026-09-12：交给 renderSide 调用（面板打开期间跟随世界状态刷新）。
    // 归属校验靠 openOverlay 打在 body 上的 __ovlCls 标记（见 renderSide）——关闭或被别的弹层顶掉后自动失效
    tradeDrawHook = draw;
    tradeDrawNpc = n.id;
    draw();
  }

  /**
   * NPC 开战（闭环）：传参主 API/DM（目标 NPC + 其盟友——原型简化：同区域全部 NPC 参战）
   * → 生成敌人列表 → 加载战斗 → 结束后结算（死亡剔除 / 存活者态度骤降）
   */
  /** 交易结算（2026-08-29 抽取：房主执行 + 客机指令共用——价格/数量/钱包以房主实时数据重算：
      客机快照可能陈旧，diff 重算防御竞态；交易登记事件随房主合并请求发给 DM） */
  function doTrade(n, d) {
    const s = OD.session.get();
    const fmt = g => Math.round(g * 100) / 100;
    const by = (d.player || mpSelfName()) ? '[' + esc(d.player || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主交易也标注
    const persuasion = Math.max(...s.party.map(p =>
      OD.mod((p.attributes && p.attributes.cha) || 10) + ((p.skills || []).includes('游说') ? OD.PROF_BY_LEVEL[Math.min(20, p.level || 1)] || 2 : 0)));
    const attAdj = n.attitude >= 70 ? 0.3 : n.attitude >= 40 ? 0 : -0.3;
    const factor = Math.max(0.5, 2.5 - persuasion * 0.1 - attAdj);
    const buyPrice = it => Math.max(1, Math.round(OD.costToGp(it.cost) * factor));
    const sellPrice = it => Math.max(1, Math.floor(OD.costToGp(it.cost) / factor));
    const sellList = (d.sell || []).map(x => ({ id: x.id, n: x.n })).filter(x => OD.findItem(x.id));
    const buyList = (d.buy || []).map(x => ({ id: x.id, n: x.n })).filter(x => OD.findItem(x.id));
    const sellGold = d.sellGold || 0, merchantBack = d.merchantBack || 0;
    // 防御 1：报价重算（价格可能因态度/其他人交易变化）
    const sellTotal = sellList.reduce((a, x) => a + sellPrice(OD.findItem(x.id)) * x.n, 0) + sellGold;
    const buyTotal = buyList.reduce((a, x) => a + buyPrice(OD.findItem(x.id)) * x.n, 0);
    if (buyTotal - sellTotal > 0) { appendSys('⚠ 交易取消：报价不平（还差 ' + fmt(buyTotal - sellTotal) + ' gp）——价格或库存已变化', 'warn'); return; }
    // 防御 2：物品数量（背包/货架可能被其他玩家动过）
    const bag = {}; (s.inventory || []).forEach(id => { if (typeof id === 'string') bag[id] = (bag[id] || 0) + 1; });
    const stk = {}; (n.stock || []).forEach(id => { stk[id] = (stk[id] || 0) + 1; });
    if (sellList.some(x => (bag[x.id] || 0) < x.n) || buyList.some(x => (stk[x.id] || 0) < x.n)) {
      appendSys('⚠ 交易取消：物品数量不足（背包或货架已变化）', 'warn'); return;
    }
    // 防御 3：金币
    if (sellGold > 0 && !OD.session.spendGold(s, sellGold)) { appendSys('⚠ 交易取消：金币不足', 'warn'); return; }
    if (merchantBack > 0) {
      OD.session.addGold(s, merchantBack);
      n.gold = Math.max(0, (n.gold || 0) - merchantBack);
    }
    sellList.forEach(x => {
      for (let i = 0; i < x.n; i++) {
        removeOne(s, x.id);   // 出售按数量移除
        n.stock.push(x.id);
      }
    });
    buyList.forEach(x => {
      for (let i = 0; i < x.n; i++) {
        s.inventory.push(x.id);
        const bi = n.stock.indexOf(x.id);
        if (bi >= 0) n.stock.splice(bi, 1);
      }
    });
    const sellN = sellList.reduce((a, x) => a + x.n, 0);
    const buyN = buyList.reduce((a, x) => a + x.n, 0);
    appendSys('【交易】' + by + '与 ' + n.name + ' 完成交易：卖出 ' + sellN + ' 件 / 购入 ' + buyN + ' 件' +
      (sellGold > 0 ? '（支付金币 ' + fmt(sellGold) + '）' : '') +
      (merchantBack > 0 ? '（' + n.name + ' 补你 ' + fmt(merchantBack) + ' gp，钱包剩 ' + fmt(n.gold) + '）' : '') +
      '，余额 ' + fmt(OD.session.goldCount(s)) + ' gp，系数 ' + fmt(factor), 'item');
    // 2026-08-26 阶段引擎：交易登记事件（DM 合并请求可见——房主前进消息时发送）
    stageAdd({ type: 'trade', npcName: n.name, summary: '卖出 ' + sellN + ' 件 / 购入 ' + buyN + ' 件' +
      (sellGold > 0 ? '，支付 ' + fmt(sellGold) + ' gp' : '') });
    renderSide();   // 2026-08-25 修：交易后背包/金币立即刷新（原缺失——切 tab 才刷新）
    // 2026-09-12 修（用户反馈「建立交易后，没有立刻同步交易后两边物品栏的状态」）：
    // renderSide 只刷侧栏，**交易面板本身**（我方背包 / 商人货架两张表）还是旧的 → 重开面板刷新。
    // 与 doSteal 的 openSteal(n) 同一做法；仅发起者本机刷新（客机发起的交易由快照回传后自行重绘）
    // 2026-09-12 修②（用户实测「待交易区没清空」）：判据改成"**本机是否正开着这个 NPC 的交易面板**"。
    // 原判据 `!mpActive() || d.player === mpSelfName()` 有坑——交易面板的确认按钮调用 doTrade 时
    // **不传 d.player**（undefined），所以只要 mpActive() 为真（开着房间/连服务器），两头都不成立 →
    // openTrade 从不执行 → 待交易区留在原地（网格看起来更新了，那是实时钩子用旧闭包重绘的假象）。
    // 也不能无条件重开——客机发起交易时会把面板弹到房主屏幕上。
    if (shouldReopenTrade(n)) openTrade(n);
    OD.ui.toast('交易完成', 'ok');
  }

  /* ================= 2026-09-01 偷窃系统（巧手检定 + 感知对抗双骰；成功转移+警惕+1；失败记录+直接开战） ================= */
  /** 偷窃基础 DC = 10 + NPC 感知修正（感知越高越难偷——"直接根据感知属性决定难度"） */
  function stealDcBase(n) {
    const wis = (n.attributes && n.attributes.wis) != null ? n.attributes.wis : (n.wis || 10);
    return 10 + OD.mod(wis);
  }
  /** 2026-09-02 物品 id 解析（用户：手斧/短剑/钱袋/木棒/匕首部分点不了）——NPC 背包可能有中文名/别名/无效 id：
      findItem 直接查不到 → 按物品**中文名**反查官方 id（ITEMS 里 name 匹配）→ 仍无效返回 null（调用方过滤/禁用） */
  function resolveItemId(id) {
    if (!id) return null;
    const raw = String(id);
    if (OD.findItem(raw)) return raw;
    const byName = (OD.ITEMS || []).find(it => it && it.name === raw);
    if (byName) return byName.id;
    // 常见别名（LLM 常用词）
    const ALIAS = { '短剑': 'shortsword', '短刀': 'dagger', '木棒': 'club', '手斧': 'handaxe',
      '匕首': 'dagger', '锁钩': 'grappling-hook', '弓': 'shortbow', '箭': 'arrow', '钱袋': 'pouch', '金币袋': 'pouch' };
    return ALIAS[raw] || null;
  }
  /** 偷窃面板：左物品网格（随身 + 商人货架，摆货标角标；金币单独条目）+ 偷窃者加值行 + 右选中信息/数量/难度 + 掷骰
      2026-09-02 重做（用户实测：谁偷谁检定——不再全员选队员；面板只在发起者本机打开）：
      偷窃者 = 发起者名下角色（单机全队可选默认巧手最高 / 多人客机固定自己的角色 / 房主可切自己与房主管理的 AI）；
      面板显示当前偷窃者的巧手加值与预估成功率，供玩家权衡该不该在 DC 下手 */
  function openSteal(n, preselId) {
    const s = OD.session.get();
    const me = mpSelfName();
    const st = { sel: preselId || null, count: 1 };   // 2026-09-02 preselId：调查面板物品点击直达（预选）
    const party = s.party.filter(p => !p.summoned && !p.isDead);
    const actorPool = () => {
      if (!mpActive()) return party;   // 单机：全队可选（默认巧手最高者出手）
      if (OD.net.isHost()) return party.filter(p => p.owner === 'ai' || p.owner === 'host' || p.owner === me);   // 房主：自己 + 自己管理的 AI 队友
      return party.filter(p => p.owner === me);   // 客机：只有自己的角色（谁偷谁检定）
    };
    const sleightOf = p => {
      const prof = OD.PROF_BY_LEVEL[Math.min(20, p.level || 1)] || 2;
      const dex = (p.attributes && p.attributes.dex) != null ? p.attributes.dex : 10;
      const trained = (p.skills || []).includes('巧手');
      const dexMod = OD.mod(dex);
      return { mod: dexMod + (trained ? prof : 0), dexMod, prof, trained };
    };
    const actorInfo = p => { const s2 = sleightOf(p); return '巧手 ' + (s2.mod >= 0 ? '+' : '') + s2.mod + '（敏捷' + (s2.dexMod >= 0 ? '+' : '') + s2.dexMod + (s2.trained ? ' · 熟练+' + s2.prof : ' · 未熟练') + '）'; };
    const estPct = (p, dc) => {   // 单骰预估成功率（真实规则还要过 NPC 感知对抗——仅供权衡）
      const s2 = sleightOf(p);
      if (!dc) return null;
      return Math.min(95, Math.max(5, Math.round(((21 - (dc - s2.mod)) / 20) * 100)));
    };
    // 可偷物品清单：随身 inventory + 商人货架 stock（角标区分）；同 id 合并来源
    // 2026-09-02 修（用户：手斧/短剑/钱袋等点不了）：id 先经 resolveItemId 解析（中文名/别名 → 官方 id）——
    // 无效 id 过滤并提示（原样显示原始 id → 点击右侧空白无按钮 = "点不了"）
    const itemMap = new Map();
    let badIds = 0;
    const pushItem = (id, src) => {
      const rid = resolveItemId(id);
      if (!rid) { badIds++; return; }
      const u = itemMap.get(rid) || { id: rid, from: src, n: 0 };
      u.n++;
      if (u.from !== 'inv') u.from = src;
      itemMap.set(rid, u);
    };
    (n.inventory || []).forEach(id => pushItem(id, 'inv'));
    (n.stock || []).forEach(id => pushItem(id, 'stock'));
    const list = [...itemMap.values()];
    if (badIds) console.warn('偷窃：' + n.name + ' 背包含 ' + badIds + ' 个未知物品 id（已跳过）');
    const curItem = () => st.sel === 'gold' ? { id: 'gold', name: '金币', desc: '散装小物件——一把抓走', cost: null } : OD.findItem(st.sel);
    const curDc = () => {
      const it = curItem();
      if (!it) return 0;
      const coef = st.sel === 'gold' ? 0.08 : OD.theftCoef(st.sel);
      return stealDcBase(n) + (n._stealWary || 0) + Math.ceil(st.count * coef);
    };
    if (!actorPool().length) { OD.ui.toast('没有可偷窃的存活角色（谁偷谁检定——你名下没有活着的角色）', 'warn'); return; }
    const body = OD.ui.openOverlay('', { title: '🫳 偷窃 · ' + n.name + '（巧手 vs 感知）', cls: 'popup trade-panel' });
    st.byId = actorPool().slice().sort((a, b) => sleightOf(b).mod - sleightOf(a).mod)[0].id;   // 默认：巧手最高者出手
    const draw = () => {
      const opts = actorPool();
      const actor = opts.find(p => p.id === st.byId) || opts[0];
      if (actor) st.byId = actor.id;
      const sel = curItem();
      const dc = curDc();
      const goldAmt = n.gold || 0;
      const swappable = opts.length > 1 && (!mpActive() || OD.net.isHost());   // 单机/房主可换偷窃者；客机固定自己的角色
      const aInfo = actor ? actorInfo(actor) : '';
      const pct = actor ? estPct(actor, dc) : null;
      const estTxt = a => { const m = sleightOf(a).mod; return 'd20 ' + (m >= 0 ? '+' : '') + m; };
      body.innerHTML = `
        <div class="trade-cols">
          <div class="trade-col">
            <div class="pvhead">偷窃者（谁发起谁检定）${actor ? '　<b>' + esc(actor.name) + '</b>　<span style="color:var(--gold)">' + esc(aInfo) + '</span>' : ''}</div>
            ${swappable ? '<div class="skills">' + opts.map(p =>
              '<span class="skillchip' + (st.byId === p.id ? ' on' : '') + '" data-by="' + esc(p.id) + '" title="' + esc(actorInfo(p)) + '">' +
              esc(p.name) + '<span class="sq-n">' + estTxt(p) + '</span></span>').join('') + '</div>'
              : (mpIsGuest() ? '<div class="pvtext" style="color:var(--text-dim);font-size:12px">客机：检定只算你（发起者）的加值——权衡 DC 后再下手</div>' : '')}
            <div class="pvhead">${n.name} 的物品 ${n._stealWary ? '（警惕 ' + n._stealWary + '）' : ''}</div>
            <div class="trade-grid steal-grid">${list.map(u => {   // 2026-09-01 小格（用户：物品格太大占半个面板）
              const it = OD.findItem(u.id);
              const nm = it ? it.name : u.id;
              return '<div class="sq-cell' + (st.sel === u.id ? ' on' : '') + '" data-item="' + esc(u.id) + '" title="' + esc(nm + ' ×' + u.n + (u.from === 'stock' ? '（摆货）' : '')) + '">' +
                esc(nm) + '<span class="sq-n">×' + u.n + (u.from === 'stock' ? ' 摆' : '') + '</span></div>';
            }).join('')}
            ${goldAmt > 0 ? '<div class="sq-cell' + (st.sel === 'gold' ? ' on' : '') + '" data-item="gold" title="金币 ' + goldAmt + '">💰 金币<span class="sq-n">×' + goldAmt + '</span></div>' : ''}
            ${list.length || goldAmt > 0 ? '' : '<div class="pvtext" style="color:var(--text-dim)">' + n.name + ' 身上没有可偷的东西。</div>'}</div>
          </div>
          <div class="trade-mid"></div>
          <div class="trade-col">
            <div class="pvhead">目标物品</div>
            ${sel ? `
              <div class="pvrow"><b>${esc(sel.name)}</b>${sel.cost ? '　<span class="badge">' + esc(sel.cost) + '</span>' : ''}</div>
              <div class="pvtext" style="color:var(--text-sub)">${esc(sel.desc || '')}</div>
              <div class="pvrow">数量 <input type="number" id="stCount" value="${st.count}" min="1" max="99" style="width:60px"> 件</div>
              <div class="pvrow">🧮 偷窃难度 <span class="badge" style="background:var(--bg-item);color:${dc >= 25 ? 'var(--danger)' : dc >= 15 ? 'var(--gold)' : 'var(--ok)'};font-size:15px">DC ${dc}</span>
                <div class="pvtext" style="color:var(--text-dim);font-size:12px">基础 ${stealDcBase(n)}（感知）+ 警惕 ${n._stealWary || 0} + 数量 ${Math.ceil(st.count * (st.sel === 'gold' ? 0.08 : OD.theftCoef(st.sel)))}</div>
              </div>
              ${actor ? '<div class="pvrow">🎲 掷骰加值 <b>' + estTxt(actor) + '</b>（' + esc(aInfo) + '）对 DC ' + dc + '　预估成功率 ~<b style="color:' + (pct >= 50 ? 'var(--ok)' : pct >= 25 ? 'var(--gold)' : 'var(--danger)') + '">' + pct + '%</b></div>' : ''}
              <button class="nav primary" id="stGo" style="margin-top:10px;width:100%">🫳 掷骰偷窃（DC ${dc}）</button>
              <div class="pvtext" style="color:var(--text-dim);margin-top:8px">成功 = 巧手 ≥ DC 且 巧手总值 &gt; 感知对抗总值；失败会被当场发现——需给个说法（游说失败才开战）。</div>` :
              '<div class="pvtext" style="color:var(--text-dim)">← 选择要偷的物品</div>'}
          </div>
        </div>`;
      body.querySelectorAll('[data-by]').forEach(el => { el.onclick = () => { st.byId = el.dataset.by; draw(); }; });
      body.querySelectorAll('[data-item]').forEach(el => { el.onclick = () => { st.sel = el.dataset.item; draw(); }; });
      const cnt = body.querySelector('#stCount');
      if (cnt) cnt.oninput = () => { st.count = Math.max(1, parseInt(cnt.value, 10) || 1); draw(); };
      const go = body.querySelector('#stGo');
      if (go) go.onclick = () => {
        const a2 = actorPool().find(p => p.id === st.byId) || actorPool()[0];
        if (!a2) { OD.ui.toast('没有可偷窃的存活角色', 'warn'); return; }
        const payload = { npcId: n.id, byId: a2.id, itemId: st.sel, count: st.count, dc: curDc() };
        if (mpIsGuest()) {   // 客机：发房主权威结算（双骰在房主掷——随机数权威 + 转移/警惕/前科）
          guestOp('steal', { ...payload, player: mpSelfName() });
          OD.ui.closeOverlay();
          return;
        }
        doSteal(n, { ...payload, player: mpSelfName() });   // 单人 player=''（房主/单机标注自己名字）
      };
    };
    draw();
  }
  /** 游说结果结算（2026-09-02 抽公共：偷窃失败分支本地掷 / 客机定向掷回传 → 同一路径）
      成功：态度 -20 平息；失败：开战（同阵营 NPC 参战）。结果都进合并式请求列表（DM 感知完整链条） */
  function settlePersuade(n, d, thief, success) {
    const by = d.player ? '[' + esc(d.player) + '] ' : '';
    const pl = d.player || (OD.net && OD.net.me && OD.net.me.name) || '';
    if (success) {
      const prevAtt = n.attitude || 50;
      n.attitude = OD.attitudeClamp(prevAtt - 20);   // gr190
      logEvent('attitude', n.id, prevAtt, n.attitude, { targetName: n.name, cause: '偷窃失手后游说成功——' + n.name + ' 接受了说法' });   // 2026-09-11 世界日志
      appendSys('【偷窃】' + by + n.name + ' 接受了说法（态度 -20）——没有动手', 'ok');
      // 2026-09-01 用户：游说结果同样进阻塞消息列表（DM 感知完整链条：偷窃失败 → 游说检定 → 结果）
      stageAdd({ type: 'steal', npcName: n.name, outcome: '游说成功——' + n.name + ' 接受了说法（态度 -20），没有动手', player: pl });
    } else {
      appendSys('【偷窃】' + by + n.name + ' 不接受说法——拔出了武器！', 'warn');
      stageAdd({ type: 'steal', npcName: n.name, outcome: '游说失败——' + n.name + ' 不接受说法，拔出了武器（已触发战斗）', player: pl });
      fightNpc(n, d.player);   // 游说失败 → 开战（同阵营 NPC 参战）
    }
    renderSide();
  }
  /** 偷窃结算（房主权威）：双骰（巧手 vs DC + 感知对抗）都过 = 成功；成功转移物品 + 警惕 +1（面板不关可继续）；
      失败 → 记录进合并请求 + 游说检定（面板定向偷窃者），游说失败才开战（阵营规则，同阵营参战） */
  function doSteal(n, d) {
    const s = OD.session.get();
    const by = d.player ? '[' + esc(d.player) + '] ' : '';
    const thief = s.party.find(p => p.id === d.byId && !p.summoned && !p.isDead) || s.party.find(p => !p.summoned && !p.isDead);
    if (!thief) { OD.ui.toast('没有可偷窃的存活角色', 'warn'); return; }
    const prof = OD.PROF_BY_LEVEL[Math.min(20, thief.level || 1)] || 2;
    const dex = (thief.attributes && thief.attributes.dex) != null ? thief.attributes.dex : 10;
    const sleight = (thief.skills || []).includes('巧手') ? prof : 0;
    const roll1 = 1 + Math.floor(Math.random() * 20), total1 = roll1 + OD.mod(dex) + sleight;
    const wis = (n.attributes && n.attributes.wis) != null ? n.attributes.wis : (n.wis || 10);
    const roll2 = 1 + Math.floor(Math.random() * 20), total2 = roll2 + OD.mod(wis);
    /* 2026-09-26 房规：自然 20 必成 / 自然 1 必败——偷窃的巧手与 NPC 的感知对抗各自适用。
       主动方（偷窃者）的自然 20/1 优先（对抗时两边都自然 20 就以偷窃者为准）。 */
    let ok1, ok2;
    if (roll1 === 20) { ok1 = true; ok2 = true; }
    else if (roll1 === 1) { ok1 = false; ok2 = false; }
    else {
      ok1 = total1 >= d.dc;
      const pNat = OD.natCheck ? OD.natCheck(roll2, total2 >= total1) : { success: total2 >= total1 };
      ok2 = !pNat.success;
    }
    const itemName = d.itemId === 'gold' ? '金币' : ((OD.findItem(d.itemId) || {}).name || d.itemId);
    if (ok1 && ok2) {
      // 成功：转移物品 → 队伍；NPC 扣减；警惕 +1（面板不关可继续）
      if (d.itemId === 'gold') {
        const take = Math.min(d.count, n.gold || 0);
        n.gold = Math.max(0, (n.gold || 0) - take);
        OD.session.addGold(s, take);
      } else {
        let taken = 0;
        // 2026-09-02 转移匹配：NPC 原背包可能是中文名/别名 id——按 resolveItemId 归一匹配（面板传官方 id）
        const matches = id => resolveItemId(id) === d.itemId;
        const invN = (n.inventory || []).filter(id => matches(id)).length;
        for (let i = 0; i < d.count; i++) {
          const invIdx = (n.inventory || []).findIndex(id => matches(id));
          if (invN > 0 && invIdx >= 0) {
            n.inventory.splice(invIdx, 1);
          } else {
            const stIdx = (n.stock || []).findIndex(id => matches(id));
            if (stIdx >= 0) n.stock.splice(stIdx, 1);
            else break;
          }
          s.inventory.push(d.itemId);
          taken++;
        }
        if (!taken) { appendSys('【偷窃】' + by + '什么也没拿到（' + itemName + '不足）', 'warn'); return; }
        d.count = taken;
      }
      n._stealWary = (n._stealWary || 0) + 1;
      // 2026-09-11 世界日志：偷窃得手（cause 说明是从谁那里偷的——DM 后续叙事/态度变化的依据）
      logEvent('grant', d.itemId, null, d.itemId, { targetName: itemName + (d.itemId === 'gold' ? '' : ' ×' + d.count), cause: thief.name + ' 从 ' + n.name + ' 处偷得' + itemName });
      appendSys('【偷窃】' + by + thief.name + ' 巧手掷出 ' + total1 + '（d20=' + roll1 + '+修正' + (OD.mod(dex) + sleight) + '）≥ DC ' + d.dc +
        '，且巧手 ' + total1 + ' > 感知对抗 ' + total2 + '——成功偷得 ' + itemName + ' ×' + d.count +
        '（没有引起 ' + n.name + ' 的注意）！', 'ok');   // 2026-09-01 用户：成功注明未引起注意（防 DM 误解）
      stageAdd({ type: 'steal', npcName: n.name, outcome: '成功偷得 ' + itemName + ' ×' + d.count + '（没有引起 ' + n.name + ' 的注意）', player: d.player || (OD.net && OD.net.me && OD.net.me.name) || '' });
      renderSide();
      // 2026-09-02 刷新面板仅发起者本机（单人/房主偷：面板开着可连偷；客机发起的偷窃面板已关——结果看系统消息，不误弹房主）
      if (!mpActive() || d.player === mpSelfName()) openSteal(n);
    } else {
      // 失败：记录进合并请求 + 触发游说鉴定（骰子面板——用户拍板：先给个说法，游说失败才开战）
      // 2026-09-02 用户：游说难度动态化——NPC 对该角色的态度分档 + 偷窃前科（该角色在此 NPC 处失败次数），只影响 DC
      if (!n._strikes) n._strikes = {};
      n._strikes[thief.name] = Math.min(5, (n._strikes[thief.name] || 0) + 1);   // 前科 +1（游说成败都记——NPC 记得你偷过；成功偷窃不记）
      const wis = (n.attributes && n.attributes.wis) != null ? n.attributes.wis : (n.wis || 10);
      const att = n.attitude != null ? n.attitude : 50;   // 2026-09-02 修：0 态度是有效值（敌意）——原 `|| 50` 吃掉 0
      const attAdj = att >= 70 ? -2 : att >= 40 ? 0 : att >= 20 ? 3 : 6;   // 友好-2 / 中立0 / 冷淡+3 / 敌意+6（态度好容易说服）
      const strikePen = (n._strikes[thief.name] || 0) * 3;                 // 每次偷窃失败 +3（封顶 5 次 +15）
      const persuadeDc = 10 + OD.mod(wis) + attAdj + strikePen;
      appendSys('【偷窃】' + by + thief.name + ' 巧手掷出 ' + total1 + '（d20=' + roll1 + '）' +
        (ok1 ? ' ≥ DC ' + d.dc + ' ✓' : ' < DC ' + d.dc + ' ✗') + '，感知对抗掷出 ' + total2 + '（d20=' + roll2 + '）' +
        (ok2 ? '——巧手 ' + total1 + ' > ' + total2 + ' ✓' : '——巧手 ' + total1 + ' ≤ ' + total2 + ' ✗') +
        '——偷窃失败，被 ' + n.name + ' 当场发现！' + thief.name + ' 需要给个说法（游说 DC ' + persuadeDc +
        (att >= 70 ? ' · 友好' : att < 20 ? ' · 敌意' : att < 40 ? ' · 冷淡' : '') +
        (strikePen ? ' · 前科 ' + n._strikes[thief.name] + ' 次' : '') + '）', 'warn');
      stageAdd({ type: 'steal', npcName: n.name, outcome: '偷窃失败被当场发现——' + thief.name + ' 尝试游说解释', player: d.player || (OD.net && OD.net.me && OD.net.me.name) || '' });
      // 2026-10-02 用户第 16 条③：**偷窃被当场发现**也是骚动（在场的人都看见了）——当事人自己另有游说结算
      raiseAlarm('theft', { exclude: [n.id], note: thief.name + ' 偷 ' + n.name + ' 的东西被当场抓住' });
      // 游说鉴定：成功平息（态度下降）——失败才开战（阵营规则同阵营参战）
      // 2026-09-02 定向（用户实测：谁偷谁给说法——面板不弹全员）：房主/AI/单机 → 房主本地弹；
      // 客机角色 → 定向广播到该玩家机器（dice.req target），掷骰结果回传房主触发同一结算
      requestRollToOwner({
        playerName: thief.name, stat: 'cha', skill: '游说', dc: persuadeDc,
        desc: '偷窃失败被 ' + n.name + ' 当场发现——' + thief.name + ' 需要给个说法',
        src: 'dm'   // ← 后果类检定（不是玩家点的选项）：面板不可关闭 + 超时自动掷，堵住"偷完把面板关掉"
      }, success => settlePersuade(n, d, thief, success));
    }
  }

  /** NPC 战斗 HP（2026-08-31 修：LLM 生成的 hp 在 combat.hp、顶层缺失 → 战斗兜底 1 血；
      统一读顶层/combat，仍缺则按 生命骰（d8 平均 4.5≈4）+ 体质修正/级 计算——属性调整值生效） */
  function npcHp(x) {
    /* gr177：**按状态给血**——濒死固定 1、死者 0（否则再开战时读回旧满血）。 */
    if (x && x.status === 'dead') return 0;
    if (x && (x.status === 'down' || x.npcDown)) return Math.max(1, parseInt(x.hp, 10) || 1);
    const hp = parseInt(x && x.hp, 10) || (x && x.combat && parseInt(x.combat.hp, 10));
    if (hp > 0) return hp;
    const con = (x && x.attributes && x.attributes.con) || 10;
    return Math.max(1, (x.level || 1) * (4 + OD.mod(con)));
  }
  /** NPC 的**生命上限**（与「当前 HP」 `npcHp` **必须分开**）。
      `gr181` 真机：「打晕重进战斗，生命值应该 1/45，而不是 🧑1/1」——
      原来两处建战斗单位都写 `maxHp: npcHp(x) || 1`，而濒死者的当前血恰好是 1
      ⇒ **上限也被写成了 1**（再挨一下就死、血条永远满格，战斗里完全看不出「他其实快死了」）。 */
  function npcMaxHp(x) {
    const m = parseInt(x && x.maxHp, 10);          // 读时派生写的真上限（gr173 的 5e 固定值口径）
    if (m > 0) return m;
    const c = x && x.combat && parseInt(x.combat.maxHp, 10);
    if (c > 0) return c;
    return Math.max(npcHp(x), 1);                  // 实在没有：拿当前血当上限（不发明数字）
  }
  /** **AI 盟友单位**（`gr175`）：卷入判定选出来的"帮玩家"的 NPC —— 与 NPC 敌人同一套字段，
      差别只有 `isPlayer:true + ai:true + owner:"ai"`（复用现成的 AI 队友机制：自动过回合、不可手控）。 */
  function npcAllyUnit(x) {
    const hp = npcHp(x);
    return {
      id: 'npc-' + x.id, name: x.name, avatar: x.avatar || '🧍',
      isPlayer: true, ai: true, owner: 'ai',
      maxHp: npcMaxHp(x), hp, ac: x.ac || 10, attackBonus: x.attackBonus || 2,   // gr181：上限 ≠ 当前血
      damageDice: x.damageDice || '1d6', damageBonus: x.damageBonus || 0,
      dex: x.dex || 10, size: x.size || 'Medium',
      str: x.str, con: x.con, int: x.int, wis: x.wis, cha: x.cha, attributes: x.attributes || undefined,
      cr: (x.combat && x.combat.cr) || x.cr || OD.crOfLevel(x.level || 1, { caster: OD.npcIsCaster(x.cls) }),
      cls: x.cls || '', spells: x.spells || null, level: x.level || 1,
      feats: x.feats || [], subclass: x.subclass || '',
      castFree: !!(x.spells && (x.spells.cantrips || []).length) ||
        !!(x.spells && Object.keys(x.spells).some(k => k !== 'cantrips' && (x.spells[k] || []).length)),
      inventory: x.inventory || [], equipment: x.equipment || null, ranged: !!x.ranged,
      race: x.race || '', subrace: x.subrace || '', classes: x.classes || null,
      spellSlots: x.spellSlots || null, spellSlotMax: x.spellSlotMax || null, pact: !!x.pact,
      person: !(x.monster || x.beast)
    };
  }
  /* ============================================================
     2026-10-06 真机（用户新报第 3 条）：**倒地、濒死的人依旧可以点攻击进战斗，这个不允许**
     ------------------------------------------------------------------
     判据只写这一处（`memberCanFight`），别在按钮/入口各写一遍（一定会漂）。
     数据来源 = 战斗结束时 `battleEnded` 回写的会话字段：`hp` / `isDead` / `state`（'倒地'/'死亡'）。
     ⚠ `p.isDown` 也在看，但它**不是**会话侧的权威（battleEnded 只写 `state`）——两个都判才不漏。
     ============================================================ */
  function memberCanFight(p) {
    if (!p || p.summoned) return false;
    if (p.isDead || p.state === '死亡') return false;
    if (p.isDown || p.state === '倒地') return false;
    return p.hp == null || p.hp > 0;
  }
  /** 玩家**主动**开战的前置检查（返回 `{ok, why}`）。
      ① 全队都倒下 ⇒ 谁都不能开战；② 发起者自己操控的角色倒下 ⇒ 他不能开战（队友仍可）。
      ⚠ **只管玩家点的入口**（NPC 卡【⚔ 攻击】/任务 ⚔）；DM 在叙事里触发的遭遇**不拦**——
        被打晕的队伍被刺客补刀是剧情，拒绝反而不对。 */
  function battleReadyBlock(s, byPlayer) {
    s = s || OD.session.get();
    if (!s || !s.party) return { ok: true };
    const able = s.party.filter(memberCanFight);
    if (!able.length) return { ok: false, short: '全队倒地 · 不可开战', why: '队伍里已经没有还能战斗的人了（全部倒地/阵亡）——先治疗或稳定伤势再开战' };
    const me = byPlayer || mpSelfName() || '';
    const mineArr = s.party.filter(p => p && !p.summoned && !p.ai &&
      (p.owner === me || (p.owner === 'host' && !mpActive()) || (!p.owner && !mpActive())));
    if (mineArr.length && !mineArr.some(memberCanFight)) {
      return { ok: false, short: '你已倒地 · 不可开战', why: '你操控的「' + mineArr.map(p => p.name).join('、') +
        '」已倒地/阵亡——先治疗或稳定伤势，再由还站着的角色开战' };
    }
    return { ok: true };
  }
  /** NPC 该给哪种【⚔ 攻击】入口：`''` 可点 / `'down'` 已倒地（灰 + 不可开战）/ `'dead'` 尸体（无入口）。
      2026-10-06（真机第 4 条 + 用户问「是因为老档的关系吗？」）：`status==='down'` 与 **`npcDown` 标记都认**——
      老档里两者可能只有一个（`npcDown` 是 gr173 才写的；survivor 复位又会把 `status` 刷回 'active'）。 */
  function npcFightState(n) {
    if (!n) return 'dead';
    if (n.status === 'dead') return 'dead';
    if (n.status === 'down' || n.npcDown) return 'down';
    /* 2026-10-06 真机补（用户：「交互界面的 0 血 NPC，直接点攻击」）：**原始 hp ≤ 0 也算倒地**——
       老档里被打晕/打死的 NPC 可能没写 `status`/`npcDown`（那两个标记都是后来才加的），
       而 `npcHp()` 对「0 血但没标记」会**派生一个体面的血量**（45/45）⇒ 面板看着是满血、其实早该倒下。
       ⚠ 读 `n.hp` / `n.combat.hp` 的**原始值**（别用 `npcHp`，它会把 0 变成派生值）。 */
    const raw = npcRawHp(n);
    if (raw != null && raw <= 0) return 'down';
    return '';
  }
  /** NPC 存档里**原始**的 HP（顶层 hp 优先，其次 combat.hp；都没写返回 null）——不派生、不兜底。 */
  function npcRawHp(n) {
    const a = n && n.hp != null ? parseInt(n.hp, 10) : NaN;
    if (!isNaN(a)) return a;
    const b = n && n.combat && n.combat.hp != null ? parseInt(n.combat.hp, 10) : NaN;
    return isNaN(b) ? null : b;
  }
  function fightNpc(n, byPlayer) {
    /* 2026-10-02 用户第 19 项：**非致命倒下的人不能再被拉进战斗**（点了也不开战，说清原因）——
       想处置他走【处决】，想让他重新参战先治疗/复活。 */
    if (npcFightState(n) === 'down') {   // 2026-10-06：`npcDown` 也算（老档可能只有这个标记）
      OD.ui.toast('「' + n.name + '」已倒地（非致命打晕）——不能开战；想处置用【处决】，想救他先治疗', 'warn');
      appendSys('⚠ 战斗未触发：「' + esc(n.name) + '」已倒地（非致命打晕）——倒下的人不会被拉进战斗', 'warn');
      return;
    }
    /* 2026-10-09 用户第 7 条（**他的原话更正**：「措辞有问题，应该是'能攻击死人'——指的是死去的 NPC
       在交互界面依然可以点【攻击】按钮」）：上面只挡了 `'down'`，`'dead'` 直接漏过去 ⇒ 尸体也开战。
       现在尸体明确回绝（按钮侧也置灰，见 renderRight 的 npc-actions）。 */
    if (npcFightState(n) === 'dead') {
      OD.ui.toast('「' + n.name + '」已经死了——不能对尸体开战；要处置它请用【复生】或【💬 死者交谈】', 'warn');
      appendSys('⚠ 战斗未触发：「' + esc(n.name) + '」已经死了（尸体不会被拉进战斗）', 'warn');
      return;
    }
    if (mpIsGuest() && guestOp('fight', { npcId: n.id })) return;   // 2026-08-29 客机：战斗房主主持
    const s = OD.session.get();
    /* 2026-10-06 真机（用户第 3 条）：倒地/濒死的人不许点【⚔ 攻击】开战（全队倒下时谁都不许）。 */
    const ready = battleReadyBlock(s, byPlayer);
    if (!ready.ok) {
      OD.ui.toast('开战被拒：' + ready.why, 'warn');
      appendSys('⚠ 战斗未触发：' + esc(ready.why), 'warn');
      return;
    }
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    /* 2026-08-31 用户：阵营系统；**2026-09-29 `gr175` 换成统一的「卷入判定」**（`OD.battleSidePlan`）——
       同阵营照旧必加入；此外：与对方有交情/讨厌玩家的中立者也会翻脸，好感 ≥60 且与对方无交情的中立者
       以 AI 盟友身份帮玩家（用户：「态度这个很不错，很还原 5e 也很真实」）。
       ⚠ 判定走私有骰源，**不吃全局 `Math.random`**（battle-flow 骰序红线）。 */
    /* ⚠ 2026-09-29 `gr175` 真机事故：卷入判定原来遍历**全档 NPC** ⇒ 110 人（含别的区域的曼松/伊尔明斯特）
       一起进战斗。现在**只考虑当前区域在场的人**（唯一真源 `OD.npcsInRegion`，与左侧「附近 NPC」同一口径），
       并把在场名单显式传进去（`battleSidePlan` 是 fail-closed：不传名单 = 只算被点名者）。 */
    /* gr178：战斗用严口径在场名单（见 `triggerNpcCombat` 的注释）。 */
    const hereIds = OD.npcsInRegion(s, OD.store.findCampaign(s.campaignId), s.regionId, { strict: true }).map(n => n && n.id).filter(Boolean);
    const plan = OD.battleSidePlan([n.id], s, hereIds);
    const okSide = x => x.status !== 'dead' && x.status !== 'down';
    const allies = plan.enemies.filter(x => x.id !== n.id && okSide(x));
    const npcAllies = plan.allies.filter(okSide);
    const allyUnits = npcAllies.map(npcAllyUnit);
    /* 2026-08-30 用户：NPC 战斗也要有经验值。
       ⚠ 2026-09-29 `gr172`：**不再按 HP 估 CR**——`OD.npcDerive` 已按**等级**盖章（施法者 +1），`x.cr` 基本都有值。 */
    const units = [n].concat(allies).map(x => {
      const hp = npcHp(x);
      return {
        id: 'npc-' + x.id, name: x.name, avatar: x.avatar || '🧍', isPlayer: false,
        maxHp: npcMaxHp(x), hp, ac: x.ac || 10, attackBonus: x.attackBonus || 2,   // gr181：上限 ≠ 当前血
        damageDice: x.damageDice || '1d6', damageBonus: x.damageBonus || 0,
        dex: x.dex || 10, size: x.size || 'Medium',
        /* 2026-09-29 `gr170` 用户真机：「实际战斗只看到敏捷有调整值，其余属性都是 10」——
           根因：这两处把 NPC 转成战斗单位时**只传了 dex**。`toCombatant` 是读 `u.str/u.con/u.int/u.wis/u.cha`
           （缺了才回退 `u.attributes`）⇒ 六项都传上，战斗调查面板才有真数值。 */
        str: x.str, con: x.con, int: x.int, wis: x.wis, cha: x.cha, attributes: x.attributes || undefined,
        cr: (x.combat && x.combat.cr) || x.cr || OD.crOfLevel(x.level || 1, { caster: OD.npcIsCaster(x.cls) }),
        /* 2026-09-29 `gr171` 用户 + 朋友评测：「只有攻击 d20+2 / 伤害 1d6，太没有 DND 味儿」——
           这条路径原来**只传 hp/ac/攻击/dex** ⇒ NPC 开战等于白板怪（职业/种族特性、专长、法术全不生效）。
           与另一处「触发 NPC 战斗」对齐：身份 + 法术书 + 专长/子职业/环位 + 装备全带上，
           剩下的交给 `toCombatant`/`buildSkills` 用**同一批表**展开（PC 同款）。 */
        race: x.race || '', subrace: x.subrace || '', cls: x.cls || '', subclass: x.subclass || '',
        level: x.level || 1, classes: x.classes || null, feats: x.feats || [], spells: x.spells || null,
        spellSlots: x.spellSlots || null, spellSlotMax: x.spellSlotMax || null, pact: !!x.pact,
        equipment: x.equipment || null, ranged: !!x.ranged, inventory: x.inventory || [],
        person: !(x.monster || x.beast)   // gr173 非致命开关：人形可被打晕，怪物/召唤物照常死
      };
    });
    (s.npcs || []).forEach(x => { if (units.some(u => u.id === 'npc-' + x.id)) x.status = 'fighting'; });
    npcAllies.forEach(x => { x.status = 'fighting'; });
    if (OD.panelGame && OD.panelGame.consoleLog) {
      Object.keys(plan.why).forEach(id => OD.panelGame.consoleLog('⚔ 卷入判定 ' + id + '：' + plan.why[id], true));
      if (plan.skipped.length) OD.panelGame.consoleLog('⚠ 卷入人数超过上限 ' + OD.BATTLE_JOIN_MAX + '，这些人在旁边看着没进战斗：' + plan.skipped.join(','), true);
    }
    // 2026-08-29 全阻塞：攻击登记事件——战斗结束后 battleEnded 自动合并（战况 + 攻击前所有阻塞消息）一起发 DM
    stageAdd({ type: 'attack-npc', npcName: n.name, npcId: n.id, player: byPlayer || (OD.net && OD.net.me && OD.net.me.name) || '' });
    appendSys('【开战】' + by + n.name + ' 拔出了武器！' +
      (allies.length ? '（' + allies.map(a => a.name).join('、') + ' 也加入了战斗）' : '') +
      (npcAllies.length ? '（AI 盟友：' + npcAllies.map(a => a.name).join('、') + ' 站在你们这边）' : '') +
      '——已传参 DM 生成敌人列表', 'warn');
    mpBattleStart('⚔ 战斗：' + n.name + ' 拔出了武器！');
    const script = OD.findScript(s.script);
    OD.battle.start({
      party: s.party.concat(allyUnits), enemies: [{ units }], scene: currentScene(), mode: s.mode
    });
  }
  /** **战场怪物尸体**（2026-09-30 `gr188`，用户 H1 + H3）：把死掉的怪**落成一具具可搜刮、可交谈的尸体**
      （`status:'dead'` 的 NPC，带 `monster` 标记 ⇒ 调查走 stat block 口径、不进"活人"交互）。
      战利品留在尸体上（`inventory/gold`），玩家到右侧【地面】薅；`死者交谈` 对它同样开放
      ——用户 H3：「死者交谈对怪物尸体只对人，需要把龙/夺心魔的尸体也开放」。
      持久化：登记进 `spawned[区域]` + `spawnedNpcs`（离开区域再回来，尸体还在原地——
      与龙套同一套存续名册，见 changeRegion 的恢复循环）。 */
  function spawnMonsterCorpse(s, m, items, gold) {
    const regionId = s.regionId || '';
    const id = 'corpse-mon-' + (s.corpseSeq = (s.corpseSeq || 0) + 1);
    const n = {
      id: id, name: m.name, avatar: m.avatar || '💀', race: (m.tags && m.tags[0]) || m.type || '怪物',
      monster: m.id || m.name, monsterName: m.name,
      role: m.name, level: OD.levelOfCr ? OD.levelOfCr(m.cr) : 1, cr: m.cr,
      hp: 0, maxHp: Number(m.maxHp || m.hp) || 1, ac: m.ac, attackBonus: m.attackBonus,
      damageDice: m.damageDice, damageBonus: m.damageBonus,
      attitude: 0, faction: '中立', status: 'dead', region: regionId,
      inventory: items || [], gold: Math.max(0, Number(gold) || 0),
      diedTurn: s.turn || 0, diedDay: s.day || 1,
      desc: m.desc || m.flavor || '',
      _lootBattle: s.battleCount || 0   // 幂等：同一场战斗只留一具
    };
    (s.npcs = s.npcs || []).push(n);
    s.spawned = s.spawned || {};
    const list = (s.spawned[regionId] = s.spawned[regionId] || []);
    if (list.indexOf(id) < 0) list.push(id);
    s.spawnedNpcs = s.spawnedNpcs || {};
    s.spawnedNpcs[id] = n;
    logEvent('death', id, 'active', 'dead', { targetName: n.name, cause: '队伍在战斗中击杀了 ' + n.name });
    return n;
  }

  /** NPC 战斗结算：参战 NPC 确认生死——死亡剔除出区域；存活者态度骤降（攻击过我们）
      2026-08-27 用户：LLM 启用时 skipFate=true——NPC 命运交 DM 判定（worldDelta 更新 status/attitude，
      战况已进阶段事件）；仅保留死亡商人搜刮（系统掉落机制） */
  function settleNpcBattle(skipFate) {
    const s = OD.session.get();
    const core = OD.battle.getCore();
    let hit = false;
    /* 2026-09-29 gr175 **友军误伤**（用户：「盟友被玩家自己打死的才掉态度，被敌人打死什么都不变」）：
       同一次战斗里被**玩家方**打死的 NPC ⇒ 其同阵营在场者态度 −20。 */
    const B0 = (OD.battle.getB && OD.battle.getB()) || null;
    const ff = OD.friendlyFireIds(B0 && B0.kills);
    if (ff.length) {
      const names = ff.map(id => ((s.npcs || []).find(z => z.id === id) || {}).name || id);
      const facs = {};
      ff.forEach(id => { const dead = (s.npcs || []).find(z => z.id === id); if (dead && dead.faction && dead.faction !== '中立') facs[dead.faction] = 1; });
      if (Object.keys(facs).length) {
        (s.npcs || []).forEach(v => {
          if (v.status === 'dead' || !v.faction || facs[v.faction] == null) return;
          v.attitude = OD.attitudeClamp(Number(v.attitude != null ? v.attitude : 50) - 20);   // gr190（顺手修「0 被 || 吃掉」）
        });
        appendSys('⚠ 你们误伤了盟友（' + names.join('、') + '）——' + Object.keys(facs).join('、') + ' 的人记住了这件事（态度 −20）', 'warn');
      }
    }
    /* 2026-10-02 用户第 16 条②：这一场里**被打死/打晕的人**是当众发生的骚动——
       先把参战者 id 收齐（他们自己的态度在下面结算，别再被骚动扣第二遍），结束后统一报一次。 */
    const fighters = (s.npcs || []).filter(x => x.status === 'fighting').map(x => x.id);
    let alarmDead = 0, alarmDown = 0, alarmNames = [];
    (s.npcs || []).forEach(x => {
      if (x.status !== 'fighting') return;
      hit = true;
      /* W11-04：战斗事件也进 NPC 档案（此前只有 met/helped/harmed 三个入口）。 */
      npcDossierRecord(x, 'combat', '参与了一场战斗');
      const u = core.combatants.find(c => c.id === 'npc-' + x.id);
      if (u && u.isDead) {
        /* 2026-09-30 `gr188`（用户 H1）：「现在打死人身上的东西还在原主背包里，缺『打完捡尸』闭环」
           ⇒ **不再自动入队背包**，遗物留在尸体上（`x.inventory/gold`），玩家到右侧【地面】搜刮。
           商人惩罚照旧：只有一半货物还在（另一半视为乱战中散失/损毁），金币也只留一半。 */
        if (x.merchant) {
          // 2026-09-12 修：`x.stock` 可能不存在（手搓/导入的 NPC 没这字段，测试夹具就是）→ 裸 slice 崩进程。
          const _stock = x.stock || [];
          const half = _stock.slice().sort(() => Math.random() - 0.5).slice(0, Math.ceil(_stock.length / 2));
          x.inventory = (x.inventory || []).concat(half);   // 一半货物留在尸体上（可搜刮）
          x.gold = Math.floor((x.gold || 0) / 2);
        }
        x.lootSeen = false;   // 新尸体：同阵营目击惩罚重新计一次（复生后再死也重算）
        // 2026-08-30 修：死亡必定剔除交互列表（LLM 模式同样剔除——原 skipFate 不设 dead，
        // NPC 死亡后仍显示在交互面板；命运仍交 DM worldDelta 可补充态度/状态，但死了就是死了）
        x.status = 'dead';
        x.hp = 0;          // gr177：死者 HP 归零写回（调查面板能看到 0）
        /* `gr175`：盖章死亡时间——`revivify` 只能救「同一回合内」死的，`raise-dead` 限 10 天内。 */
        x.diedTurn = s.turn || 0;
        x.diedDay = s.day || 1;
        /* 2026-09-30 `gr190`（用户 H5）：**被你们打死也要掉态度**——与"幸存者 −50"同口径。
           原来死亡分支不写态度 ⇒ 「打死再复活」= 0 惩罚，反而比「打一顿让他活着」（−50）更划算。
           复生本身仍然不改态度（`gr175` 用户第 6 条）——复生后带的就是这条扣过的值。 */
        const deadPrev = Number(x.attitude != null ? x.attitude : 50);
        x.attitude = OD.attitudeClamp(deadPrev - 50);
        logEvent('attitude', x.id, deadPrev, x.attitude, { targetName: x.name, cause: '被队伍击杀（战斗中阵亡）' });
        logEvent('death', x.id, 'active', 'dead', { targetName: x.name, cause: '队伍在战斗中击杀了 ' + x.name });   // 2026-09-11 世界日志
        alarmDead++; alarmNames.push(x.name);
        if (skipFate) return;   // LLM 模式：不刷重复死亡系统消息（战况已进阶段事件由 DM 讲述）
        /* gr188：尸体**不再消失**（H1 捡尸 / H3 死者交谈都靠它）——文案也得跟着改，别自相矛盾。 */
        appendSys('☠ ' + esc(x.name) + ' 在战斗中死亡——尸体留在原地（可在右侧【地面】搜刮 / 复生 / 死者交谈）', 'warn');
      } else if (u && u.npcDown) {
        /* 2026-09-29 `gr173` 用户：**非致命**打晕的人 = 濒死（HP 保留 1）——不吐掉落、不进死者名录，
           留在他倒下的地方等玩家【处决】或长休恢复（用户：「如果不管，长休后 NPC 就会恢复状态了」）。 */
        x.status = 'down';
        x.hp = 1;          // gr177：**HP 也要写回**（用户：「重新点战斗，NPC 还是满血的，不对」）
        x.npcDown = true;  // 面板判据（与 status 双保险）
        x.attitude = OD.attitudeClamp(Number(x.attitude != null ? x.attitude : 50) - 30);   // gr190
        logEvent('status', x.id, 'fighting', 'down', { targetName: x.name, cause: '战斗中被打晕（非致命开关）' });
        alarmDown++; alarmNames.push(x.name);
        if (!skipFate) appendSys('⚖ ' + esc(x.name) + ' 被打晕了（非致命）——HP 1、濒临死亡；可【处决】或长休恢复', 'warn');
      } else {
        // 2026-08-31 修：幸存者复位 active（原保持 fighting → 下一场战斗 settleNpcBattle 再次命中，
        // core 查不到 → "活了下来态度骤降"假消息 + npcFate 误报参战）
        x.status = 'active';
        if (!skipFate) {
          const prevAtt = Number(x.attitude != null ? x.attitude : 50);   // gr190：0 是有效值，别用 ||
          x.attitude = OD.attitudeClamp(prevAtt - 50);
          logEvent('attitude', x.id, prevAtt, x.attitude, { targetName: x.name, cause: x.name + ' 在战斗中活了下来（遭队伍攻击）' });   // 2026-09-11 世界日志
          appendSys('⚠ ' + esc(x.name) + ' 活了下来，对你的态度骤降（' + x.attitude + '）', 'warn');
        }
      }
    });
    if (hit) renderSide();
    /* 2026-10-02 用户第 16 条②：当着别人的面打死/打晕人 = 骚动（**参战者除外**，他们刚结算过）。 */
    if (alarmDead) raiseAlarm('kill', { exclude: fighters, note: '你们在众目睽睽之下打死了 ' + alarmNames.slice(0, 3).join('、') });
    else if (alarmDown) raiseAlarm('down', { exclude: fighters, note: '你们当众把 ' + alarmNames.slice(0, 3).join('、') + ' 打晕了' });
  }

  /* header：世界知识独立面板（点击打开弹层） */
  $('btnWorld').onclick = () => {
    const body = OD.ui.openOverlay('', { title: '世界知识（已解锁词条）', cls: 'popup world-panel' });
    body.innerHTML = worldHtml();
    bindChapterCtl(body);   // 2026-09-25：章节推进 / 季节选择（章节化冒险的"连续"开关）
  };
  /* header：世界历程（2026-09-11 世界事件日志的可视化）——结构照抄升级历程 levelHistoryHtml：
     追加不裁剪 + 独立渲染函数 + 旧档空态兜底（不重建历史） */
  function worldLogLine(e) { return esc(logLineText(e)); }   // 面板用：转义（DM 上下文用 logLineText，不转义）
  function worldLogHtml() {
    const s = OD.session.get() || {};
    const wl = s.worldLog || null;
    const hot = (wl && wl.hot) || [];
    const warm = (wl && wl.warm) || [];
    const cold = wl && wl.cold;
    const head = '<div class="pvhead">🕰 世界历程 <span class="hint">这个世界发生过的变化——DM 也看得到</span></div>';
    if (!hot.length && !warm.length && !cold) {
      return head + '<div class="pvtext" style="color:var(--text-dim);line-height:1.8">尚无世界历程——态度变化 / 生死 / 行程 / 线索 / 得失，都会记在这里。<br><br>' +
        '旧存档与刚开团的冒险没有历史记录：系统只记录此后发生的，不回溯编造。</div>';
    }
    const seg = [];
    if (hot.length) {
      seg.push('<div class="pvhead" style="margin-top:2px">进行中 <span class="hint">第 ' + (s.turn || 0) + ' 回合 · 共 ' + hot.length + ' 条</span></div>');
      seg.push('<div style="line-height:1.75;font-size:12px;color:var(--text-sub)">' +
        hot.slice().reverse().map(e => '· ' + worldLogLine(e)).join('<br>') + '</div>');
    }
    if (warm.length) {
      seg.push('<div class="pvhead" style="margin-top:10px">历史章节 <span class="hint">每 ' + LOG_FOLD + ' 条机械汇总</span></div>');
      seg.push('<div style="line-height:1.75;font-size:12px;color:var(--text-sub)">' +
        warm.slice().reverse().map(ch => '<div style="margin:6px 0"><b style="color:var(--accent)">▸ ' + esc(ch.title) + '</b>' +
          (ch.lines || []).map(l => '<div style="padding-left:10px">' + esc(l) + '</div>').join('') + '</div>').join('') + '</div>');
    }
    if (cold) {
      const types = Object.keys(cold.types || {}).map(k => (LOG_TYPE_CN[k] || k) + ' ' + cold.types[k]).join(' / ');
      seg.push('<div class="pvhead" style="margin-top:10px">更早</div>');
      seg.push('<div class="pvtext" style="color:var(--text-dim);font-size:12px;line-height:1.8">第 ' + cold.firstTurn + '~' + cold.lastTurn +
        ' 回合（共 ' + cold.count + ' 条：' + (types || '—') + '）<br>明细已压缩——只保留索引。</div>');
    }
    return head + seg.join('');
  }
  $('btnHistory').onclick = () => {
    const body = OD.ui.openOverlay('', { title: '世界历程（这个世界发生过的变化）', cls: 'popup world-panel' });
    body.innerHTML = worldLogHtml();
  };
  /* header：任务独立面板（2026-08-30 用户：任务移出队伍面板——独立弹层，在世界知识与区域按钮之间） */
  /** 2026-09-30 `gr193`（C1）：**任务步骤 ↔ 遭遇**绑定的唯一入口（房主）。
      用户欠账（`gr144`~）：「任务面板的 ⚔ 只在步骤带 `encounterId` 时渲染，而手建的 CR 遭遇组没有入口能绑上去」。
      ⚠ 对旧 TODO 的修正：任务**不在书里**（`OD.allQuests` = 档案 ∪ campaignInfo ∪ newWorld）⇒
      绑定入口放**任务面板**，而不是书编辑器。
      `encId` 空串 = 解绑；只写它**所在的那一份**数组（不复制/不新建）；悬空 id 一律拒绝（否则 ⚔ 点了没反应）。
      返回 `{ok, why}`（人话，调用方直接 toast）。 */
  function bindQuestStep(questId, stepIdx, encId) {
    const s = OD.session.get();
    if (!s) return { ok: false, why: '没有进行中的会话' };
    const campaign = OD.store.findCampaign(s.campaignId) || s.campaignInfo || null;
    const lists = [];
    if (campaign && Array.isArray(campaign.quests)) lists.push(campaign.quests);
    if (s.campaignInfo && Array.isArray(s.campaignInfo.quests) && lists.indexOf(s.campaignInfo.quests) === -1) lists.push(s.campaignInfo.quests);
    if (s.newWorld && Array.isArray(s.newWorld.quests)) lists.push(s.newWorld.quests);
    let owner = null, q = null;
    for (const arr of lists) {
      const hit = arr.find(x => x && x.id === questId);
      if (hit) { owner = arr; q = hit; break; }
    }
    if (!q) return { ok: false, why: '找不到任务 ' + questId + '（可能在别的归档层里）' };
    const st = (q.steps || [])[Number(stepIdx)];
    if (!st) return { ok: false, why: '找不到第 ' + (Number(stepIdx) + 1) + ' 步' };
    const id = String(encId || '').trim();
    if (id && !OD.allEncounters(s, campaign).some(e => e && e.id === id)) {
      return { ok: false, why: '遭遇「' + id + '」不在当前遭遇表里——悬空引用会让 ⚔ 点了没反应，已拒绝' };
    }
    st.encounterId = id;
    try { OD.session.save(); } catch (e) {}
    try { if (campaign && owner === campaign.quests && OD.store.saveCampaign) OD.store.saveCampaign(campaign); } catch (e) {}
    renderSide();
    return { ok: true, why: id ? '已绑定「' + id + '」——⚔ 现在能直接触发' : '已解绑这一步' };
  }
  $('btnQuests').onclick = () => {
    const s = OD.session.get();
    const campaign = OD.store.findCampaign(s.campaignId) || s.campaignInfo || null;
    // 2026-09-15 补（"漏一处静默"的同类）：三处数据源全改走**合并读取器**——运行时新建的任务/
    // 任务物品/遭遇（DM 即兴创作，newWorld）也要出现在这个面板里，否则"建了但看不见"且全程无报错。
    const qiIds = new Set(OD.allQuestItems(s, campaign).map(q => q.id));
    const haveQi = (s.inventory || []).filter(id => typeof id === 'string' && qiIds.has(id));
    const qs = OD.allQuests(s, campaign);
    /* 2026-09-30 `gr193`（C1）：遭遇表**取一次**（`encName` 与"绑定遭遇"下拉共用），
       与 `⚔` 触发、`bindQuestStep` 的校验都同源（`OD.allEncounters`）——三处各查一次必然漂。 */
    const encList = OD.allEncounters(s, campaign);
    const encName = id => { const e = encList.find(x => x.id === id); return e ? e.label : null; };
    const guestQ = mpIsGuest();   // 2026-09-02 用户实测：任务 ⚔ 直接触发保留但仅房主（客机只读看进度，按钮灰显）
    const body = OD.ui.openOverlay('', { title: '📜 任务 <span class="suffix">主线/支线进度' + (guestQ ? ' · ⚔ 仅房主可触发' : ' · 点击 ⚔ 直接触发遭遇') + '</span>', cls: 'popup' });
    body.innerHTML =
      (qs.length
        ? qs.map(q => {
          const steps = (q.steps || []).map((st, si) => {
            const en = st.encounterId ? encName(st.encounterId) : null;
            /* 2026-09-30 `gr193`（C1）：**绑定遭遇**下拉——手建的 CR 遭遇组以前没入口挂到步骤上
               （只有 DM 建任务时才会写 `encounterId`）⇒ 面板永远没有 ⚔。房主可改，客机只读。 */
            const bind = guestQ ? '' : ' <select class="q-bind" data-q="' + esc(q.id) + '" data-si="' + si + '"' +
              ' title="把这一步绑到一场遭遇（绑定后这里会出现 ⚔ 可直接触发）">' +
              '<option value="">（不绑定遭遇）</option>' +
              encList.map(e => '<option value="' + esc(e.id) + '"' + (e.id === st.encounterId ? ' selected' : '') + '>' +
                esc(e.label || e.id) + '</option>').join('') +
              '</select>';
            return '· ' + esc(st.desc) + (en
              ? guestQ
                ? ' <span class="tag-badge" style="opacity:.55;cursor:default" title="测试按钮——仅房主可触发遭遇">⚔ ' + esc(en) + '</span>'
                : ' <span class="tag-badge" style="cursor:pointer" data-enc="' + esc(st.encounterId) + '">⚔ ' + esc(en) + '</span>'
              : '') + bind;
          }).join('<br>');
          return '<div class="quest-card"><div class="pc-r1"><span class="pc-n">' + esc(q.title) +
            (q.main ? ' <span class="badge gold">主线</span>' : ' <span class="badge">支线</span>') + '</span></div>' +
            (steps ? '<div style="font-size:11px;color:var(--text-sub)">' + steps + '</div>' : '') + '</div>';
        }).join('')
        : '<div class="pvtext">暂无任务。</div>') +
      (haveQi.length ? '<div class="pvrow" style="font-size:11px;margin-top:8px">🎒 任务物品：' +
        haveQi.map(id => esc((OD.findItem(id) || { name: id }).name)).join('、') + '</div>' : '');
    // 遭遇标签：点击直接触发关联预设遭遇（任务推进 → 战斗）；2026-09-02 仅房主（客机无 data-enc 渲染——此处双保险）
    body.querySelectorAll('[data-enc]').forEach(tag => {
      tag.onclick = () => {
        if (mpIsGuest()) { OD.ui.toast('预设遭遇触发仅房主可用', 'warn'); return; }
        const id = tag.dataset.enc;
        /* 2026-09-26 用户第 4 项：**这个快速触发按钮是测试口**——必须先 cheat 1 才让直接开打
           （正式游玩里遭遇由 DM 在叙事中触发）。 */
        const s1 = OD.session.get();
        if (!s1 || s1.cheatMode !== 1) {
          OD.ui.toast('该按钮仅供测试：先输入 cheat 1；正式游玩请让 DM 在叙事中触发这场遭遇', 'warn');
          return;
        }
        /* 2026-09-26 用户第 11 项：**先给二级确认面板**——这个按钮会直接开战（误点一次就得先 end），
           而且以前点了就触发、连点还会刷一屏"触发遭遇/本次跳过"。 */
        let label = id, foes = '';
        try {
          const s0 = OD.session.get();
          const e0 = OD.allEncounters(s0, OD.store.findCampaign(s0.campaignId)).find(x => x.id === id);
          if (e0) { label = e0.label; foes = (e0.enemies || []).map(x => x.type + '×' + x.count).join('、'); }
        } catch (e) {}
        OD.ui.confirmDlg('进入战斗', '触发预设遭遇「' + esc(label) + '」' + (foes ? '（' + esc(foes) + '）' : '') +
          '并立刻进入战斗？', () => triggerEncounter(id), '⚔ 进入战斗');
      };
    });
    /* gr193（C1）：绑定下拉（房主）——写回走唯一入口 `bindQuestStep`（含悬空校验 + 人话说明），
       成功后就地重开面板（`openOverlay` 是整块替换 innerHTML）⇒ ⚔ 标签立刻出现/消失。 */
    body.querySelectorAll('[data-q]').forEach(sel => {
      sel.onchange = () => {
        const r = bindQuestStep(sel.dataset.q, Number(sel.dataset.si), sel.value);
        OD.ui.toast(r.why, r.ok ? 'ok' : 'warn');
        if (r.ok) $('btnQuests').onclick();
      };
    });
  };
  /* header：区域地图（2026-08-30 区域机制——节点图/解锁/前进）
     2026-09-23 用户：换成**区域连通图**（照 `区域联通参考html/区域联通示意.html` 的图模式）。
     旧卡片面板 `openRegionPanel` 保留（测试与 travelTo 的回退路径仍用它），但不再挂按钮。 */
  $('btnRegions').onclick = () => {
    if (OD.regionMap) OD.regionMap.open();
    else openRegionPanel();
  };
  /* 手动存档（2026-08-30 联机存档——房主存档，客机下载制；2026-08-31 唯一保存入口：
     暂停菜单「保存」调此弹层——选槽位 + 命名后落盘；保存后自动广播分发给在线客机）
     2026-08-31 存档语义变更：冒险中不再自动打点（DM 合并/战斗/升级等全部取消）——
     只有这里显式选槽位才写盘，存档 = 玩家自控的分叉点 */
  function openSaveOverlay() {
    const s = OD.session.get();
    if (!s || !s.campaignId) { OD.ui.toast('当前无进行中的冒险', 'warn'); return; }
    if (mpIsGuest()) { OD.ui.toast('客机不保存——请房主保存后从存档面板下载', 'warn'); return; }
    /* 2026-10-21 用户：「合并请求中直接不允许存档，阻塞一下即可」——
       在**打开面板这一刻**就拦（挑完槽位再被拒很烦）；save() 里还有第二道闸。
       战斗中存档不受影响（作战现场那份要能存）。 */
    {
      let inB = false;
      try { const bc = OD.battle && OD.battle.getCore && OD.battle.getCore();
        inB = !!(bc && bc.phase !== 'NotStarted' && bc.phase !== 'CombatEnded'); } catch (e) {}
      if (!inB && OD.panelGame && OD.panelGame.mergeInFlightNow && OD.panelGame.mergeInFlightNow()) {
        OD.ui.toast('⏳ 合并请求还没回来——等 DM 回复后再存档（战斗中的存档不受影响）', 'warn');
        return;
      }
    }
    /* 2026-11-21 用户：保存槽位下方动作条错位（sticky .ovl-foot 会盖住槽位）。
       改用 openOverlay 的 popupfoot：动作条在滚动区**外面**，槽位列表只占自己的滚动区。 */
    const body = OD.ui.openOverlay('', {
      title: '💾 保存冒险 <span class="suffix">选槽位 · 可命名 · 覆盖即替换旧存档</span>',
      cls: 'popup',
      foot: '<button class="nav primary" id="svOk">保存</button><button class="nav" data-close="1">取消</button>'
    });
    const fmt = iso => { const d = new Date(iso); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); };
    /* 历时（存档元信息里的 playedMs）——「2h05m」/「35 分」/「—」 */
    const dur = ms => { if (!ms) return '—'; const m = Math.round(ms / 60000); return m >= 60 ? (Math.floor(m / 60) + 'h' + ('0' + (m % 60)).slice(-2) + 'm') : (m + ' 分'); };
    const saves = OD.store.getSaves();
    /* 默认选中槽（2026-09-24 用户：「默认别用第一个了，用第一个'空的'」）：
       ① 若**当前槽里装的就是这一局的存档**（campaignId 相同）→ 继续存它（覆盖自己的档是预期行为）；
       ② 否则 → **第一个空槽**（避免"新开一局点保存 → 把别人的档顶掉"）；
       ③ 没有空槽 → 回落当前槽。点其它槽仍然是显式覆盖（面板上有"覆盖即替换"提示）。
       ⚠ **必须算在 `body.innerHTML` 之前**：下面那段模板字符串里要用 `sameCamp`，
       而 `const` 有 TDZ ⇒ 放后面会 `Cannot access 'sameCamp' before initialization`
       （2026-09-24 全量回归当场抓到，整个保存面板打不开）。 */
    const curSave = saves[(s.slot || 1) - 1];
    const sameCamp = !!(curSave && curSave.campaignId && curSave.campaignId === s.campaignId);
    const emptySlot = saves.findIndex(x => !x);
    let selSlot = sameCamp ? (s.slot || 1) : (emptySlot >= 0 ? emptySlot + 1 : (s.slot || 1));
    /* 2026-10-06 真机（用户 I-5「没有效果」）：**保存这一刻就把话说清楚**——这份档会不会带上战斗现场。
       原来只有"存了"的 toast，玩家无法判断战斗到底有没有被存进去（三种静默失败看起来一模一样）。 */
    const bss = (OD.battle && OD.battle.battleSaveStatus) ? OD.battle.battleSaveStatus() : null;
    body.innerHTML =
      '<div class="set-row"><label style="width:auto">存档名称</label>' +
      '<input type="text" id="svName" style="width:260px" value="' + esc(s.saveName || s.script || '') + '" placeholder="不填则显示剧本名"></div>' +
      '<div class="pvtext" style="margin:8px 0 6px;color:var(--text-dim)">选择要写入的槽位：' +
        '默认已选中' + (sameCamp ? '<b>当前存档所在槽</b>' : '<b>第一个空槽</b>') +
        '（槽 ' + selSlot + '）；点别的槽 = 覆盖那一格。</div>' +
      /* 2026-09-28 用户：把自动存档的规则在"保存"这个界面里说清楚（别再以为"不点保存就全丢了"）。 */
      '<div class="pvtext" style="margin:0 0 8px;color:var(--text-dim)">💡 建团、每 <b>10 次合并请求</b>、以及<b>退出页面</b>时，'
        + '都会自动覆盖「⏱ 自动存档」——它是「上一个退出前的档」。想留多个回退点，再挑一个槽位命名保存。</div>' +
      (bss ? '<div class="pvtext" style="margin:0 0 8px;color:' + (bss.ok ? 'var(--ok)' : 'var(--text-dim)') + '">' +
        (bss.ok ? '⚔ 这份档会带上<b>战斗现场</b>（' + esc(bss.text) + '）——读档直接接着打。'
                : '这份档<b>不含战斗现场</b>：' + esc(bss.text) + '（读档回到冒险界面）。') + '</div>' : '') +
      saves.map((sv, i) => {
        const no = i + 1;
        const curSlot = s.slot === no;
        const title = sv ? (sv.saveName || sv.script) : '（空）';
        /* 2026-09-28：槽位信息补到最全（与「存档管理」页同一口径 `OD.store.saveMeta`）：
           人数 · **玩家 → 角色** · 最后存档 · 回合 · 历时。 */
        const meta = sv ? OD.store.saveMeta(sv) : null;
        const who = meta && meta.players.length
          ? meta.players.map(p => p.player + '→' + p.char).join('、') : '';
        const sub = sv ? ((sv.battle ? '⚔ 战斗中 · ' : '') + (sv.party ? sv.party.length : 0) + ' 人' + (who ? ' · ' + who : '') +
          ' · 最后存档 ' + fmt(sv.savedAt) + ' · ' + meta.turn + ' 回合' + (meta.merges ? '（合并 ' + meta.merges + '）' : '') +
          (meta.playedMs ? ' · 历时 ' + dur(meta.playedMs) : '')) : '空槽';
        return '<div class="chrow" data-slot="' + no + '"' + (curSlot ? ' style="border-color:var(--gold)"' : '') + '>' +
          '<div class="info"><div class="nm">槽 ' + no + ' · ' + esc(title) + (curSlot ? ' <span class="badge gold">当前</span>' : '') + '</div>' +
          '<div class="sub">' + esc(sub) + '</div></div>' +
          '<div class="bads"><span class="badge">' + (curSlot ? '▸ 本次保存位置' : '') + '</span></div></div>';
      }).join('');
    body.querySelectorAll('[data-slot]').forEach(el => {
      if (+el.dataset.slot === selSlot) el.style.borderColor = 'var(--gold)';
      el.onclick = () => {
        selSlot = +el.dataset.slot;
        body.querySelectorAll('[data-slot]').forEach(x => x.style.borderColor = '');
        el.style.borderColor = 'var(--gold)';
      };
    });
    $('svOk').onclick = () => {
      const name = $('svName').value;
      const sr = OD.session.save(selSlot, name);
      OD.ui.closeOverlay();
      /* 2026-10-21：save() 现在会在「合并请求在途」时拒绝（返回 {ok:false}）并自己说过人话——
         这里**不能**再看都不看就弹「💾 已保存」+ 分发给客机（否则玩家同时看到"没存上"和"已保存"）。 */
      if (sr && sr.ok === false) return;
      const camp = OD.store.findCampaign(s.campaignId);
      const pushed = mpPushSave && mpPushSave();
      /* 2026-10-06：保存后把「战斗现场有没有存进去」念出来（`lastSaveBlock()` 是刚才那次 capture 的结论）。 */
      const blk = (OD.battle && OD.battle.lastSaveBlock) ? OD.battle.lastSaveBlock() : null;
      const bTxt = blk ? ('｜不含战斗现场：' + blk.text) : ((OD.battle && OD.battle.battleSaveStatus && OD.battle.battleSaveStatus().ok)
        ? '｜含战斗现场：' + OD.battle.battleSaveStatus().text : '');
      OD.ui.toast('💾 已保存到槽' + selSlot + (name && name.trim() ? '「' + name.trim() + '」' : '') +
        '（' + (camp ? camp.npcCount + ' NPC / ' + camp.encCount + ' 遭遇档案' : '') + '）' + bTxt +
        (pushed ? '——已自动分发给在线客机' : ''), 'ok');
    };
  }
  /* header：短休 / 营地（仅冒险界面可用——战斗中不可休息） */
  $('btnShortRest').onclick = () => {
    if (OD.router.current !== 'game') { OD.ui.toast('战斗中不可休息', 'warn'); return; }
    openShortRest();
  };
  $('btnCamp').onclick = () => {
    if (OD.router.current !== 'game') { OD.ui.toast('战斗中不可休息', 'warn'); return; }
    openCamp();
  };

  /** 按角色职业查车卡法术库（SPELLS 0-6 环全搜；cls 兼容中文名/英文 id） */
  function findSpell(p, id) {
    const c = OD.CLASSES.find(x => x.id === p.cls || x.name === p.cls);
    const sp = c && OD.SPELLS[c.id];
    const KEYS = ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6', 'level7', 'level8', 'level9'];
    if (sp) {
      for (const k of KEYS) {
        const o = (sp[k] || []).find(x => x.id === id);
        if (o) return o;
      }
    }
    /* gr179：本职库里查不到就**全库兜底**（测试法师学徒莉娜的法术表是按战斗化技能拼的，含别的职业的法术；
       叙事法术也可能不在本职表里）——否则「下拉头写 32 个、实际只列出 19 个」。 */
    for (const cid of Object.keys(OD.SPELLS || {})) {
      const t = OD.SPELLS[cid];
      for (const k of KEYS) {
        const o = (t[k] || []).find(x => x.id === id);
        if (o) return Object.assign({}, o, { __foreign: cid !== (c && c.id) });
      }
    }
    /* 再兜一层：**叙事法术**（门锁/死者交谈）在生成物里可能只有条目、没有职业表——用 gateSpellOf 兜。
       ⚠ `gr187`：这里**不能**无条件标 `__narrative`——`gateSpellOf` 会"库里同名同 id 的优先用库里的"，
       于是**任何在 `OD.SKILLS` 里、但不在职业法术表里的东西**（如树精的「召唤菘蓝树人」）都会被面板
       当成叙事法术 ⇒ 点开只写"效果由 DM 裁定"、召唤不出来（用户真机报的就是这个）。
       只有真在 `GATE_SPELLS` 里的才算叙事法术。 */
    const g = OD.gateSpellOf ? OD.gateSpellOf(id) : null;
    if (!g) return null;
    return { id: g.id, name: g.name, desc: (OD.SPELL_DESC && OD.SPELL_DESC[id]) || (g.name + '（叙事法术：区域门锁 / 尸体交谈用）'),
      ritual: !!g.ritual, __narrative: !!(OD.GATE_SPELLS && OD.GATE_SPELLS[g.id]) };
  }

  /* 悬浮信息：body 级浮层（跟随鼠标，不被滚动容器裁剪；document 级委托——
     侧栏背包/法术 + 交易面板方块通用，任何 .sq-cell 内嵌 .sq-tip 都生效） */
  let tipEl = null;
  function hideTip() { if (tipEl) tipEl.style.display = 'none'; }
  document.addEventListener('mouseover', e => {
    const cell = e.target.closest ? e.target.closest('.sq-cell') : null;
    if (!cell) return;
    const tip = cell.querySelector('.sq-tip');
    if (!tip) return;
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.className = 'sq-tip-fixed';
      document.body.appendChild(tipEl);
    }
    tipEl.innerHTML = tip.innerHTML;
    tipEl.style.display = 'block';
    tipEl.style.left = (e.clientX + 14) + 'px';
    tipEl.style.top = (e.clientY + 14) + 'px';
  });
  document.addEventListener('mousemove', e => {
    if (tipEl && tipEl.style.display !== 'none') {
      tipEl.style.left = (e.clientX + 14) + 'px';
      tipEl.style.top = (e.clientY + 14) + 'px';
    }
  });
  document.addEventListener('mouseout', e => {
    const cell = e.target.closest ? e.target.closest('.sq-cell') : null;
    if (cell && cell.contains(e.relatedTarget)) return;
    hideTip();
  });

  /* ---------------- 短休 / 营地（长休）（2026-08-22：生命骰 / 法术位 / 营地补给值体系） ----------------
     2026-09-26：`REST_NEED` / `supplyTotal` / `pickSupplies` / `takeSupplies` **收口到 `data.js`**
     （区域转移的"跨大区域每段 40 补给值"要用同一把尺子，而那边拿不到本文件的闭包）——
     这里一律**委托**，别在第二个地方再实现一遍。 */
  const REST_NEED = OD.REST_NEED;   // 长休所需补给值（= 一个世界段的补给值，见 OD.SUPPLY_PER_PACK）
  let _rest = null;
  const restRules = () => _rest || (_rest = new OD.rules.RestRules(new OD.rules.DiceEngine()));
  const supplyTotal = s => OD.supplyTotal(s);
  const pickSupplies = (s, need) => OD.pickSupplies(s, need);
  const takeSupplies = (s, need) => OD.takeSupplies(s, need);

  /** 短休到底能不能带来收益（2026-09-18 用户⑥根因）：
      短休只做四件事 —— 掷生命骰回血 / 回契约法术位 / 回卓越骰 / 回气点。
      四件事**全都无事可做**时还扣次数，就是"点了没反应"（用户真机以为按钮坏了）。
      返回字符串原因（'' = 有效）。 */
  /* 2026-10-09 用户第 16 项（真机：「点了一次后显示『🎲 短休（无可恢复项）』，但其实这个时候点第二次也需要的，
     因为战士、武僧、邪术师都需要短休恢复，少一次很伤」）——**两本账**：判定在这里自己列了 6 类条件，
     而结算在 `RestRules.shortRest` 实际恢复 15 类 ⇒ 动作如潮/引导神力/诗人激励/荒野形态次数/符文/
     招牌法术/幸运一击/魔能祈唤/坚韧狂暴还有余量时被判成"无事可恢复"，第二次短休被禁用。
     修法：判定改走**唯一真源** `OD.shortRestGainOf(p)`（无副作用，逐条镜像 shortRest 的恢复清单），
     空数组才算真的没收益。测试里再拿 `RestRules.shortRest` 真跑一遍逐条比对（防再次漂移）。 */
  function shortRestBlockReason(s) {
    const alive = (s.party || []).filter(p => !p.isDead && !p.summoned);
    if (!alive.length) return '队伍没有可休整的角色';
    // 历久弥坚（专长）：满血也能靠它拉到满（短休回复全部 HP）——单列，否则会被下面判成"无收益"
    if (alive.some(p => (p.feats || []).includes('durable') && p.hp < p.maxHp)) return '';
    const gains = [];
    alive.forEach(p => {
      /* 卓越骰/符文的"满值"得**现算**（2026-09-22 P5 教训：升级成战斗大师后会话角色上不一定盖过章，
         读旧字段会把"花了卓越骰"判成无收益）——与 doShortRest 开头那次重算保持同一口径。 */
      try { p.superiorityMax = OD.superiorityMaxOf(p); } catch (e) { /* 老档缺字段：忽略 */ }
      const g = OD.shortRestGainOf ? OD.shortRestGainOf(p) : [];
      if (g.length) gains.push(p.name + '：' + g.join('、'));
    });
    if (gains.length) return '';
    return '无事可恢复——全队满血且没有剩余生命骰，也没有可恢复的契约位/卓越骰/气点/动作如潮/引导神力/荒野形态次数等';
  }
  /** 短休结算（2026-08-29 抽取：房主执行 + 客机指令共用——公共次数 shortRestLeft 房主权威） */
  /** W11-03：休息后自动总结 1 个「最近有事」的 NPC（6h 冷却，客机不重复请求）。 */
  function autoSummarizeAfterRest(kind) {
    try {
      if (!OD.dossier || !OD.llm || !OD.llm.enabled || !OD.llm.enabled()) return;
      if (mpIsGuest()) return;
      const s = OD.session.get();
      if (!s) return;
      const cand = (s.npcs || []).filter(n => n && n.dossier && n.dossier.known &&
        (n.dossier.events || []).length >= 2 &&
        OD.dossier.canSummarize(n.dossier.summaryAt, Date.now()))
        .sort((a, b) => (b.dossier.events || []).length - (a.dossier.events || []).length)[0];
      if (!cand) return;
      OD.dossier.requestSummary(cand.dossier).then(r => {
        if (!r || !r.ok) return;
        const cur = OD.dossier.normalize(cand.dossier, cand);
        cur.summary = r.summary; cur.summaryAt = r.at;
        cand.dossier = cur;
        persistNpcDossier(cand);
        renderSide();
        OD.ui.toast('（' + kind + '后）已更新对 ' + cand.name + ' 的印象', 'ok');
      }).catch(() => {});
    } catch (e) {}
  }
  /** W11-03：章节末自动总结（最多 2 个，6h 冷却；章节切换只一次）。 */
  function autoSummarizeAtChapter() {
    try {
      if (!OD.dossier || !OD.llm || !OD.llm.enabled || !OD.llm.enabled()) return;
      if (mpIsGuest()) return;
      const s = OD.session.get();
      if (!s) return;
      const list = (s.npcs || []).filter(n => n && n.dossier && n.dossier.known &&
        (n.dossier.events || []).length >= 2 &&
        OD.dossier.canSummarize(n.dossier.summaryAt, Date.now()))
        .sort((a, b) => (b.dossier.events || []).length - (a.dossier.events || []).length)
        .slice(0, 1);
      if (!list.length) return;
      let done = 0;
      list.forEach(cand => {
        OD.dossier.requestSummary(cand.dossier).then(r => {
          if (!r || !r.ok) return;
          const cur = OD.dossier.normalize(cand.dossier, cand);
          cur.summary = r.summary; cur.summaryAt = r.at;
          cand.dossier = cur;
          persistNpcDossier(cand);
          done++;
          if (done === 1) renderSide();
        }).catch(() => {});
      });
      if (list.length) OD.ui.toast('（章节末）正在更新 ' + list[0].name + ' 的印象…', 'ok');
    } catch (e) {}
  }
  function doShortRest(byPlayer) {
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    if ((s.shortRestLeft || 0) <= 0) { OD.ui.toast('今日短休次数已用完（长休重置）', 'warn'); return; }
    // 2026-09-18 用户⑥：**先判有没有收益再扣次数**（原来无条件扣 → 第二次"点了没反应"还白扣）
    const why = shortRestBlockReason(s);
    if (why) { OD.ui.toast('短休无收益：' + why, 'warn'); return; }
    s.shortRestLeft--;
    /* 2026-09-22 P5：休息前**先重算卓越骰满值**——子职/专长/战斗风格可能在本局后才变，
       而 `RestRules.shortRest/longRest` 只在 `c.superiorityMax` 存在时才恢复（见 combat-core）。 */
    s.party.forEach(p => { p.superiorityMax = OD.superiorityMaxOf(p); });
    /* 2026-09-22 P6：符文激活（每短休恢复，L15 起 2 次）与奥术射击（2 次/短休）也在短休恢复。
       ⚠ 符文走 `runeLeft`/`runeMax`（与战斗内同一对字段名，战斗结束会回写会话）。 */
    s.party.forEach(p => {
      const rMax = OD.runeActiveMaxOf(p);
      (OD.runesOf(p)).forEach(id => { p.runeLeft = p.runeLeft || {}; p.runeLeft[id] = rMax; });
      if ((p.shots || []).length) p.shotLeft = OD.arcaneShotUsesOf();
    });
    const rep = restRules().shortRest(s.party);
    /* 2026-09-24 用户第 5 项：**一次短休也 = 一回合**——战前增益按回合走，短休推进一步
       （长休由 RestRules.longRest 全清，含不限时的） */
    tickWorldEffects(1);
    const durableNames = [];
    // 历久弥坚（2026-08-23 专长）：短休时恢复全部生命值（掷骰恢复后拉满）
    s.party.forEach(p => {
      if (!p.isDead && (p.feats || []).includes('durable') && p.hp < p.maxHp) {   // 死亡角色不恢复
        durableNames.push(esc(p.name) + ' 满血（历久弥坚）');
        p.hp = p.maxHp;
      }
    });
    const lines = rep.map(x =>
      x.name + '：掷 ' + x.rolls.join('+') +
      (x.mod > 0 ? '+' + x.mod : x.mod < 0 ? '' + x.mod : '') + ' → 恢复 ' + x.recovered +
      '（HP ' + x.oldHp + ' → ' + x.hp + '）' +
      (x.pactRestored ? '，契约法术位回满' : '') +
      // 奥术回想（2026-09-21 法师 L1）：本次短休用法术位恢复，报明细（"2 枚 1 环位"）
      (x.arcane ? '，奥术回想恢复 ' + Object.keys(x.arcane.restored).map(r => x.arcane.restored[r] + ' 枚 ' + r + ' 环位').join(' + ') : '') +
      // 不知疲倦（2026-09-21 游侠 TCE L10）：短休使力竭 −1（官方）
      (x.tirelessExhaust ? '，力竭 −1（不知疲倦）' : ''));
    appendSys('【短休】' + by + lines.join('；') + (durableNames.length ? '；' + durableNames.join('；') : '') +
      '。今日剩余 ' + s.shortRestLeft + '/2 次。', 'item');
    stageAdd({ type: 'short-rest', summary: lines.join('；') });   // 2026-08-27 阶段事件登记（DM 可见）
    renderSide();
    OD.ui.toast('⏳ 短休完成！', 'ok');
    autoSummarizeAfterRest('短休');
  }

  /** 短休弹层（BG3 式一键结算）：自动掷出每人**所有剩余生命骰**恢复（每粒 = 骰面 + 体质修正）；
      契约魔法（邪术师）法术位恢复；长休间可用 2 次（长休重置） */
  /** 魔能掌控（2026-09-07 邪术师 Lv20）：花 1 分钟祈求宗主，恢复全部已消耗契约法术位——每日 1 次
      （不占短休每日次数、不掷生命骰；pact 级 ≥20 判定，兼职邪术师总契约级同理） */
  function doEldritchMaster(byPlayer) {
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';
    const p = (s.party || []).find(x => !x.isDead && x.pact && OD.pactLevelOf(x.classes) >= 20 && !x.eldritchMasterUsed);
    if (!p) { OD.ui.toast('没有可用魔能掌控的角色（邪术师 Lv20 · 每日 1 次）', 'warn'); return; }
    const row = OD.pactRowOf(p.classes);
    const ring = row ? Number(Object.keys(row)[0]) : 0;
    p.eldritchMasterUsed = true;
    if (ring > 0 && p.spellSlotMax && p.spellSlotMax[ring] != null) p.spellSlots[ring] = p.spellSlotMax[ring];
    appendSys('【魔能掌控】' + by + esc(p.name) + ' 祈求宗主——' + ring + ' 环契约法术位全部恢复（每日 1 次已用，长休重置）', 'item');
    stageAdd({ type: 'eldritch-master', summary: p.name + ' 魔能掌控恢复契约位' });
    renderSide();
    OD.ui.toast('🔮 魔能掌控：契约法术位回满！', 'ok');
  }

  function openShortRest() {
    const s = OD.session.get();
    const body = OD.ui.openOverlay('', { title: '⏳ 短休（至少 1 小时）', cls: 'popup' });
    const draw = () => {
      const left = s.shortRestLeft || 0;
      const emP = s.party.find(p => !p.isDead && p.pact && OD.pactLevelOf(p.classes) >= 20 && !p.eldritchMasterUsed);
      const rows = s.party.filter(p => !p.isDead).map(p => {
        const mod = OD.mod((p.attributes && p.attributes.con) || 10);
        const full = p.hp >= p.maxHp;
        return '<div class="ia-row"><span class="ia-p">' + esc(p.avatar) + ' ' + esc(p.name) + '　' +
          '<span class="eq-ac">HP ' + p.hp + '/' + p.maxHp + '</span>　' +
          '生命骰 d' + (p.hitDiceType || 8) + ' ×' + (p.hitDiceLeft || 0) + '（' + OD.fmt(mod) + '）' +
          (p.pact ? '　🔮 契约法术位（短休恢复）' : '') +
          (full ? '　<span style="font-size:12px;color:var(--text-dim)">已满生命</span>' : '') + '</span></div>';
      }).join('');
      const noGain = shortRestBlockReason(s);   // 2026-09-18 用户⑥：无事可恢复时**禁用按钮并说明**（不再"点了没反应"）
      /* 2026-10-09 用户第 16 项：把"这一休会恢复什么"**列出来**（唯一真源 OD.shortRestGainOf）——
         用户原话"这个时候点第二次也需要的，因为战士、武僧、邪术师都需要短休恢复"，列表让他一眼看到值不值。 */
      const gainLines = s.party.filter(p => !p.isDead && !p.summoned).map(p => {
        try { p.superiorityMax = OD.superiorityMaxOf(p); } catch (e) {}
        const g = OD.shortRestGainOf ? OD.shortRestGainOf(p) : [];
        return g.length ? esc(p.name) + ' → ' + esc(g.join('、')) : '';
      }).filter(Boolean);
      body.innerHTML =
        '<div class="pvtext" style="margin-bottom:10px">短休 = 安静休整 1 小时：<b>自动掷出每人所有剩余生命骰</b>恢复生命（每粒 = 骰面 + 体质修正）' +
        (s.party.some(p => p.pact) ? '；契约魔法（邪术师）法术位恢复' : '') +
        '。长休间可用 <b>' + left + '/2</b> 次，长休重置。</div>' +
        rows +
        (emP ? '<div class="ia-row"><button class="pvbtn" id="emGo" style="width:100%">🔮 魔能掌控（' + esc(emP.name) +
          ' · 邪术师 Lv20 · 1 分钟祈求，恢复全部契约法术位——每日 1 次，不占短休次数）</button></div>' : '') +
        (noGain && left > 0 ? '<div class="ia-row"><span style="color:var(--text-dim);font-size:12px">⚠ ' + esc(noGain) +
          '——本次短休不会有任何效果，不消耗次数</span></div>' : '') +
        (gainLines.length ? '<div class="ia-row"><span style="color:var(--text-dim);font-size:12px">🎁 本次短休会恢复：' +
          gainLines.join('｜') + '</span></div>' : '') +
        '<div class="ia-drop"><button class="nav primary" id="srGo"' +
        (left <= 0 || noGain ? ' disabled' : '') + '>' +
        (left <= 0 ? '今日短休次数已用完（⛺ 长休重置）'
          : noGain ? '🎲 短休（无可恢复项）' : '🎲 短休（掷全部剩余生命骰）') + '</button></div>';
      const emBtn = $('emGo');
      if (emBtn) emBtn.onclick = () => {
        if (mpIsGuest()) { guestOp('eldritch-master', {}); OD.ui.closeOverlay(); return; }   // 客机：房主结算
        doEldritchMaster();
        OD.ui.closeOverlay();
      };
      $('srGo').onclick = () => {
        if (mpIsGuest()) { guestOp('short-rest', {}); OD.ui.closeOverlay(); return; }   // 2026-08-29 客机：公共次数房主权威
        doShortRest();
        OD.ui.closeOverlay();
      };
    };
    draw();
  }

  /** 营地面板（BG3 式）：队伍状态总览 + 长休（消耗 4 份营地补给，全队 ≥1 HP；
      2026-09-05 用户拍板：移除 24h 冷却——桌面跑团时间不适用于 OpenDice，随时可长休） */
  function openCamp() {
    const s = OD.session.get();
    const body = OD.ui.openOverlay('', { title: '⛺ 营地 · 长休（至少 8 小时）', cls: 'popup' });
    const draw = () => {
      const count = supplyTotal(s);
      const downed = s.party.find(p => p.isDead || p.hp < 1);
      const rows = s.party.map(p => {
        const slots = p.spellSlotMax && Object.keys(p.spellSlotMax).length
          ? '　✨ ' + Object.keys(p.spellSlotMax).map(lv => lv + ' 环 ' + (p.spellSlots[lv] || 0) + '/' + p.spellSlotMax[lv]).join(' · ')
          : '';
        const ex = (p.effects || []).find(e => e.id === 'exhausted');
        const tags = (p.effects || []).map(e => e.name).join('、');
        return '<div class="ia-row"><span class="ia-p">' + esc(p.avatar) + ' ' + esc(p.name) + '　' +
          '<span class="eq-ac">' + (p.isDead ? '☠ 已死亡' : 'HP ' + p.hp + '/' + p.maxHp) + '</span>　' +
          '生命骰 d' + (p.hitDiceType || 8) + ' ×' + (p.hitDiceLeft || 0) + slots +
          (ex ? '　⚡ 力竭 ' + ex.level : '') +
          (tags ? '　⚠ ' + esc(tags) : '') + '</span></div>';
      }).join('');
      // 复活服务（2026-08-24 用户定：队伍有死者复活施法者 → 法术复活（消耗 5 环位）；否则 100gp/人请牧师）
      // 2026-09-18 用户⑤：判据抽到 reviveActionFor（角色卡按钮**同一份逻辑**，避免两边漂）
      const dead = s.party.filter(p => p.isDead && !p.summoned);   // 召唤物不复活（生命归 0 即消失）
      const caster = s.party.find(p => !p.summoned && !p.isDead &&
        (p.spells || {}).level5 && p.spells.level5.includes('raise-dead') && (p.spellSlots || {})[5] > 0);
      const gold = OD.session.goldCount(s);
      const reviveHtml = dead.length ? '<div class="listhead">复活服务（☠ 已死亡 ' + dead.length + ' 人）</div>' +
        (caster
          ? '<div class="pvrow" style="color:var(--text-sub)">' + esc(caster.name) + ' 掌握「死者复活」（5 环位剩余 ' + caster.spellSlots[5] + '）——可施法复活</div>'
          : '<div class="pvrow" style="color:var(--text-sub)">队伍无人掌握复活法术——可在营地花费 <b>100gp/人</b> 请牧师复活</div>') +
        dead.map(p => {
          const act = reviveActionFor(p);
          return '<div class="ia-row"><span class="ia-p">' + esc(p.avatar) + ' ' + esc(p.name) +
            '　<span style="color:var(--danger)">☠ 已死亡</span></span>' +
            '<button class="pvbtn" data-' + act.kind + '="' + p.id + '"' + (act.kind === 'none' ? ' disabled' : '') + '>' +
            (act.kind === 'raise' ? '🙏 死者复活（5 环位）' : act.kind === 'revive' ? '🙏 复活（100gp）' : '金币不足（需 100gp）') +
            '</button></div>';
        }).join('') : '';
      const blocked = downed ? (downed.isDead ? downed.name + ' 已死亡' : downed.name + ' 倒地（HP 0）')
        : count < REST_NEED ? '营地补给不足' : '';
      /* 戏法公式（2026-09-21 法师扫荡，TCE L3 可选）：营地面板（= 长休入口）里替换一个已知法师戏法。
         官方是「完成一次长休时」；原型选中即替换（营地面板本身就是长休入口，偏差已在 desc 写明）。
         ⚠ 仅房主可操作（客机看提示；替换结果随快照同步）——新增多人 op 尚未接。 */
      const cfWizards = s.party.filter(p => !p.summoned && !p.isDead && OD.classLevelOf(p, 'wizard') >= 3);
      const cfHtml = !cfWizards.length ? '' : cfWizards.map(p => {
        const known = ((p.spells || {}).cantrips || []).slice();
        const pool = ((OD.SPELLS.wizard || {}).cantrips || []).filter(o => !known.includes(o.id));
        const nm = id => { const o = ((OD.SPELLS.wizard || {}).cantrips || []).find(x => x.id === id); return esc(o ? o.name : id); };
        if (!known.length || !pool.length) {
          return '<div class="pvrow" style="color:var(--text-dim)">✦ 戏法公式（' + esc(p.name) + '）：' +
            (known.length ? '法师戏法池里没有可换的新戏法（已全会）' : '还没有已知戏法') + '</div>';
        }
        return '<div class="listhead">✦ 戏法公式（' + esc(p.name) + ' · TCE：替换 1 个已知法师戏法）</div>' +
          '<div class="ia-row"><select class="ia-sel" data-cfold="' + esc(p.id) + '">' +
          known.map(id => '<option value="' + esc(id) + '">' + nm(id) + '（已学）</option>').join('') +
          '</select> → <select class="ia-sel" data-cfnew="' + esc(p.id) + '">' +
          pool.map(o => '<option value="' + esc(o.id) + '">' + esc(o.name) + '</option>').join('') +
          '</select><button class="pvbtn" data-cfgo="' + esc(p.id) + '">替换</button>' +
          (mpIsGuest() ? '<span style="color:var(--text-dim)">　（仅房主可操作）</span>' : '') + '</div>';
      }).join('');
      body.innerHTML =
        '<div class="listhead">队伍状态</div>' + rows + reviveHtml + cfHtml +
        '<div class="listhead">长休条件</div>' +
        '<div class="pvrow">⛺ 营地补给：需要 <b>' + REST_NEED + '</b> 补给值 · 背包有 <b>' + count + '</b>' +
        (count < REST_NEED ? '　<span style="color:var(--danger)">还差 ' + (REST_NEED - count) + ' 补给值（商人购买 / 战利品获得）</span>' : '') + '</div>' +
        (downed ? '<div class="pvrow" style="color:var(--danger)">⚠ ' + esc(downed.name) + (downed.isDead ? ' 已死亡——长休无法复活' : ' 倒地（HP 0）——长休需全队 ≥1 HP，先用治疗药水/营地补给拉起') + '</div>' : '') +
        '<div class="pvrow" style="color:var(--text-dim)">长休效果：HP/法术位全恢复 · 生命骰恢复一半（至少 1 粒）· 力竭 -1 级 · 清除临时效果</div>' +
        '<div class="ia-drop"><button class="nav primary" id="campGo"' + (blocked ? ' disabled' : '') + '>⛺ 长休（消耗 ' + REST_NEED + ' 补给值 · 重置短休次数）</button></div>';
      body.querySelectorAll('[data-raise]').forEach(btn => {
        btn.onclick = () => {
          const p = s.party.find(x => x.id === btn.dataset.raise);
          if (!p || !p.isDead || !caster) return;
          if (mpIsGuest()) { guestOp('raise', { playerId: p.id }); OD.ui.closeOverlay(); return; }   // 2026-08-29 客机
          doRaise(p);
          draw();
        };
      });
      body.querySelectorAll('[data-revive]').forEach(btn => {
        btn.onclick = () => {
          const p = s.party.find(x => x.id === btn.dataset.revive);
          if (!p || !p.isDead) return;
          if (mpIsGuest()) { guestOp('revive', { playerId: p.id }); OD.ui.closeOverlay(); return; }   // 2026-08-29 客机
          doRevive(p);
          draw();
        };
      });
      // 戏法公式（法师 L3+ TCE）：读两个 select 的值 → 结算（值读取走 querySelector，测试桩不解析 select，
      //   故结算逻辑抽在 applyCantripFormula，测试直调它——与「替换法术」同约定）
      body.querySelectorAll('[data-cfgo]').forEach(btn => {
        btn.onclick = () => {
          const p = s.party.find(x => x.id === btn.dataset.cfgo);
          if (!p) return;
          if (mpIsGuest()) { OD.ui.toast('戏法公式需房主操作（替换结果会随快照同步）', 'warn'); return; }
          const selOf = attr => {
            const el = body.querySelector ? body.querySelector('select[' + attr + '="' + p.id + '"]') : null;
            return el ? el.value : null;
          };
          const r = applyCantripFormula(p, selOf('data-cfold'), selOf('data-cfnew'));
          if (!r.ok) { OD.ui.toast('戏法公式：' + r.reason, 'warn'); return; }
          appendSys('✦ ' + esc(p.name) + ' 用「戏法公式」把已知戏法「' + esc(r.oldName) + '」替换为「' + esc(r.newName) + '」', 'item');
          OD.ui.toast('戏法已替换', 'ok');
          draw();
        };
      });
      $('campGo').onclick = () => {
        if (mpIsGuest()) { guestOp('long-rest', {}); OD.ui.closeOverlay(); return; }   // 2026-08-29 客机：校验/结算房主
        doLongRest();
        OD.ui.closeOverlay();
      };
    };
    draw();
  }

  /** 长休结算（2026-08-29 抽取：房主执行 + 客机指令共用；营地补给/短休重置房主权威；2026-09-05 已无 24h 冷却） */
  /**
   * 戏法公式（2026-09-21 法师扫荡，TCE L3 可选特性）：把一个**已知法师戏法**替换为法师法术列表中的另一个。
   * 官方：「每当你完成一次长休，你可以查阅法术书中所记的公式，以将你的一个已知法师戏法替换为
   * 另一个来自法师法术列表的戏法」。
   * 原型把入口挂在**营地面板**（营地即长休入口），选中即替换；校验与写入都收在这个函数里，
   * 与「替换法术」（`doLevelUp` 的 `repFrom/repTo`）同一口径——UI 层只负责取值。
   * ⚠ 只作**房主权威**操作：客机在面板里看到的是提示（替换结果随会话快照同步）；
   *   为它新增一条多人 op 还没做（见记忆里的"仍暂缓"）。
   * @returns {{ok:true, oldName:string, newName:string}|{ok:false, reason:string}}
   */
  function applyCantripFormula(p, oldId, newId) {
    if (!p) return { ok: false, reason: '找不到角色' };
    if (OD.classLevelOf(p, 'wizard') < 3) return { ok: false, reason: '戏法公式是法师 L3 起（TCE 可选）' };
    const wizPool = (OD.SPELLS.wizard || {}).cantrips || [];
    const known = (p.spells || {}).cantrips || [];
    const oOld = wizPool.find(o => o.id === oldId);
    const oNew = wizPool.find(o => o.id === newId);
    if (!oOld || !known.includes(oldId)) return { ok: false, reason: '要替换的戏法不在你的已知列表里' };
    if (!oNew) return { ok: false, reason: '新戏法不在法师法术列表里' };
    if (known.includes(newId)) return { ok: false, reason: '新戏法你已经会了' };
    if (oldId === newId) return { ok: false, reason: '新旧戏法相同' };
    p.spells.cantrips = known.map(id => (id === oldId ? newId : id));
    return { ok: true, oldName: oOld.name, newName: oNew.name };
  }

  function doLongRest(byPlayer, opts) {
    const s = OD.session.get();
    /* 2026-10-09 用户第 18 条：`opts.fromTravel` = 这次长休是**跨大区域移动**自动触发的。
       差别只有一条：**补给不足不阻断**（否则"走过去"会变成"卡在半路"，而用户要的是"移动就是一次长休"）。
       其余一切照旧（真长休：补满 HP/法术位/次数池/清效果/推进一天/治回被打晕的 NPC）。 */
    const fromTravel = !!(opts && opts.fromTravel);
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    s.party.forEach(p => { p.superiorityMax = OD.superiorityMaxOf(p); });   // 2026-09-22 P5：同短休（先重算满值）
    // 2026-09-22 P6：长休同样恢复符文激活次数与奥术射击次数
    s.party.forEach(p => {
      const rMax = OD.runeActiveMaxOf(p);
      (OD.runesOf(p)).forEach(id => { p.runeLeft = p.runeLeft || {}; p.runeLeft[id] = rMax; });
      if ((p.shots || []).length) p.shotLeft = OD.arcaneShotUsesOf();
    });
    const r = restRules().longRest(s.party, supplyTotal(s), REST_NEED);
    /* 2026-09-29 gr173 用户：「处于濒死状态的 NPC…如果不管，长休后 NPC 就会恢复状态了」——
       长休把被非致命打晕的人治回来（回复到半血，态度仍差）。 */
    /* `gr175`：长休 = 新的一天（死者交谈「同一天不能重复提问」）——同时**清掉死者交谈窗口**
       （休息不推进 `s.turn`，「1 回合窗口」不会自动失效，必须显式清）。 */
    s.day = (s.day || 1) + 1;
    s.speakDead = null;
    (s.npcs || []).forEach(x => {
      if (x.status !== 'down') return;
      x.status = 'active';
      x.hp = Math.max(1, Math.round((Number(x.maxHp) || Number(x.hp) || 1) * 0.5));
      appendSys('⚖ ' + esc(x.name) + ' 缓了过来（长休）——HP ' + x.hp, 'item');
    });
    if (!r.ok) {
      if (fromTravel && r.reason === 'supplies') {
        appendSys('⚠ 途中扎营但**营地补给不足**（' + r.have + '/' + r.need + '）——这次长休照常结算（移动即长休），补给的账下次自己休时再算', 'warn');
      } else {
        OD.ui.toast(r.reason === 'supplies' ? '营地补给不足（' + r.have + '/' + r.need + ' 补给值）' : '全队需 ≥1 HP 才能长休', 'warn');
        return;
      }
    }
    const taken = (fromTravel && !r.ok) ? null : takeSupplies(s, REST_NEED);   // 自动从背包扣补给凑够 40 值（BG3 式补全）；途中扎营且没补给时不扣
    /* 2026-09-24 用户第 5 项：长休**清掉全部战前专注**（效果本身已由 RestRules.longRest 清干净——
       那里会把所有 `duration > 0` 的摘掉；这里的 `concOut` 只是本会话的登记，不清会"悬空专注"）。 */
    s.party.forEach(p => { if (p.concOut) p.concOut = null; });
    /* 2026-09-24 用户第 6 项：**长期祝福不随长休消失**——它不在 effects 里，这里也刻意不碰 `p.blessings`。
       不要"顺手"把它一起清掉：那是本功能的核心语义（BG3 塞伦涅的祝福那类）。 */
    s.restAt = Date.now();   // 仅记录上次长休时刻（不再做 24h 冷却限制——2026-09-05）
    s.shortRestLeft = 2;   // 长休重置短休次数（BG3 式）
    /* 2026-09-26 用户第 3a 项：**长休给商人补货**（BG3 式）——否则买空一次就永远空着，
       又回到"补给断档卡地点"。这里只补当前区域在场的商人（其余区域进区域时本来就会重刷）。 */
    /* 2026-09-30 `gr191`（H4-A，用户 BG3 口径）：「长休后商人补货，补货会补充符合 CR 等级/冒险等级的
       卷轴等物品，玩家时刻都能买到符合当下等级的卷轴」。两处变化：
       ① 等级用 **max(区域等级, 队伍等级)**（`OD.merchantStockLevel`）；
       ② 判据从 `n.merchant` 放宽到「**潜在商人**」（`OD.merchantTypeOf` 命中货架词表）——
       进会话时漏过 `asMerchant` 的人这次也会开店（`gr166` 的口径）；守卫/贵族/信使照旧不变成商贩。 */
    const restockLv = OD.merchantStockLevel(s.regionLevel, OD.partyLevelOf(s));
    s.npcs.forEach(n => {
      if (!n) return;
      const type = OD.merchantTypeOf(n);
      if (!type) return;
      if (!n.merchant) n.merchant = { type: type };
      n.stock = OD.generateMerchantStock(type, Math.max(restockLv, Number(n.level) || 0));
    });
    const lines = r.report.map(x =>
      x.name + '：HP +' + x.healed +
      (x.exhausted ? '（力竭 ' + x.exhausted + ' → ' + Math.max(0, x.exhausted - 1) + '）' : '') +
      (x.cleared.length ? '（清除 ' + x.cleared.join('、') + '）' : '') + '，生命骰 ×' + x.hitDice);
    // 召唤物长休后消散（冒险界面的召唤入队成员）
    const summons = s.party.filter(p => p.summoned);
    if (summons.length) s.party = s.party.filter(p => !p.summoned);
    const eaten = (taken ? taken.take : []).reduce((m, id) => { m[id] = (m[id] || 0) + 1; return m; }, {});
    const eatenTxt = Object.keys(eaten).map(id => {
      const it = OD.findItem(id);
      return esc((it ? it.name : id)) + (eaten[id] > 1 ? '×' + eaten[id] : '') + '（+' + ((it || {}).supply || 0) * eaten[id] + '）';
    }).join('、');
    appendSys('【长休】' + by + '队伍安营休息 8 小时：' + lines.join('；') +
      '。消耗补给 ' + (taken && taken.sum != null ? taken.sum : REST_NEED) + ' 值：' + (eatenTxt || '—') +
      '，短休次数重置为 2。' +
      (summons.length ? '　💨 召唤物消散：' + summons.map(x => x.name).join('、') : ''), 'item');
    stageAdd({ type: 'long-rest', summary: lines.join('；') });   // 2026-08-27 阶段事件登记（DM 可见）
    renderSide();
    OD.ui.toast('⛺ 长休完成，全队恢复！', 'ok');
    autoSummarizeAfterRest('长休');
  }
  /** 营地复活：死者复活（5 环位）——2026-08-29 抽取（房主执行/客机指令共用；caster 房主重算） */
  function doRaise(p, byPlayer) {
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    const caster = s.party.find(x => !x.summoned && !x.isDead &&
      (x.spells || {}).level5 && x.spells.level5.includes('raise-dead') && (x.spellSlots || {})[5] > 0);
    if (!p || !p.isDead || !caster) return;
    caster.spellSlots[5] -= 1;   // 消耗 5 环位
    p.isDead = false;
    p.hp = 1;   // 死者复活：恢复 1 生命站起（长休/后续治疗恢复）
    p.state = '';
    p.effects = [];
    appendSys('🙏 ' + by + caster.name + ' 施放「死者复活」——' + esc(p.name) + ' 复活（HP 1）！', 'item');
    renderSide();
    OD.ui.toast(p.name + ' 复活了！', 'ok');
  }
  /** 营地复活：100gp 请牧师——2026-08-29 抽取 */
  function doRevive(p, byPlayer) {
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    if (!p || !p.isDead) return;
    if (OD.session.goldCount(s) < 100) { OD.ui.toast('金币不足（复活需 100gp）', 'warn'); return; }
    OD.session.spendGold(s, 100);
    p.isDead = false;
    p.hp = p.maxHp;   // 满血复活（BG3 维瑟斯式）
    p.state = '';
    appendSys('🙏 ' + by + esc(p.name) + ' 被牧师复活（花费 100gp）——满血归队！', 'item');
    renderSide();
    OD.ui.toast(p.name + ' 复活了！', 'ok');
  }

  /* ---------------- 升级系统（2026-08-22：HP/法术位/专长 + 法术习得；原型上限 Lv9） ----------------
     有限法术定稿：创建时只选 戏法+1环；升级时习得新法术（可学环级 ≤ 新等级最高法术位环级），
     数量 = SPELLS[cls].gainPerLevel（法师 +2，其余施法职业 +1）；Lv4 额外 +1 戏法 */
  const AVG_HIT_DICE = { 6: 4, 8: 5, 10: 6, 12: 7 };
  const profBonus = lv => OD.PROF_BY_LEVEL[lv] || 4;   // 熟练加值（2026-08-29 按经验表 1-20 查；旧编辑器同款函数已迁移）
  const featTaken = (p, id) => (p.feats || []).includes(id);
  /** 角色 → SPELLS 的英文职业 id（角色数据 cls 可为中文名或英文 id） */
  const spellCls = p => {
    const c = OD.CLASSES.find(x => x.id === p.cls || x.name === p.cls);
    return c ? c.id : null;
  };
  /** 法术位表最高环级（无位 → 0） */
  const maxRing = slots => Object.keys(slots || {}).reduce((m, k) => Math.max(m, +k), 0);
  /** 已习得全部法术 id（跨环级） */
  const allLearned = p => { const out = []; for (const k in (p.spells || {})) out.push(...(p.spells[k] || [])); return out; };
  /** 表驱动职业（2026-09-07 邪术师扫荡）：CLASSES 条目带 spellTable（每级 已知戏法/已知法术 曲线）→ 返回表；无表 → null（旧公式） */
  const classTable = cid => { const c = OD.CLASSES.find(x => x.id === OD.clsId(cid)); return (c && c.spellTable) || null; };
  /** 表职业「已学（职业池来源）」计数：p.spells 里 id ∈ 该职业池 且不在 extraSpellIds（子职授予/秘法/契书戏法/专长豁免记账） */
  const countClassSrc = (p, cid) => {
    const sp = cid && OD.SPELLS[OD.clsId(cid)]; if (!sp) return 0;
    const ex = new Set(p.extraSpellIds || []);
    // 2026-09-21 法师 L20「招牌法术」：永远视为已准备且**不计入准备法术数量** → 计数时排除
    const sg = new Set(p.signatureSpells || []);
    let n = 0;
    for (const k in (p.spells || {})) {
      const lm = /^level(\d+)$/.exec(k); if (!lm) continue;
      const ring = +lm[1];
      const pool = ring === 0 ? (sp.cantrips || []) : (sp['level' + ring] || []);
      if (!pool.length) continue;
      const ids = new Set(pool.map(o => o.id));
      (p.spells[k] || []).forEach(id => { if (ids.has(id) && !ex.has(id) && !sg.has(id)) n++; });
    }
    return n;
  };
  /** 表职业某级已知法术上限（known 曲线；0 基数组：Lv1=index0） */
  // ⚠ 准备式职业的 spellTable 只有 cantrips、没有 known ⇒ 必须先判 tbl.known 存在（否则 TypeError）
  const tblKnownAt = (tbl, clsLv) => (tbl && tbl.known && tbl.known[Math.max(0, Math.min(19, (clsLv || 1) - 1))]) || 0;

  /** 习得一个指定环级的法术（校验：职业列表存在 / 未超最高法术位环级 / 未重复）；返回法术名或 null
      clsId 可选：兼职新职业习得传职业 id（2026-08-24）——缺省按主职业表 */
  function learnSpell(p, ring, id, clsId) {
    const cid = clsId || spellCls(p);
    const sp = cid && OD.SPELLS[cid];
    const o = sp && sp['level' + ring] && sp['level' + ring].find(x => x.id === id);
    if (!o) return null;
    if (ring > maxRing(OD.mixedSlots(p.classes || [{ cls: p.cls, level: p.level || 1 }]))) return null;   // 超最高法术位环级（兼职混合表）
    if (allLearned(p).includes(id)) return null;                         // 已习得
    p.spells = p.spells || { cantrips: [], level1: [] };
    const arr = p.spells['level' + ring] = p.spells['level' + ring] || [];
    arr.push(id);
    stageAdd({ type: 'learn-spell', spellName: o.name, playerName: p.name });   // 2026-08-27 阶段事件登记（学习界面单独学）
    return o.name;
  }
  /** 习得一道新戏法（校验：职业戏法列表存在 / 未重复）；返回戏法名或 null
      clsId 可选：兼职新职业习得传职业 id（2026-08-24）——缺省按主职业表 */
  function learnCantrip(p, id, clsId) {
    const cid = clsId || spellCls(p);
    const sp = cid && OD.SPELLS[cid];
    const o = sp && sp.cantrips && sp.cantrips.find(x => x.id === id);
    if (!o) return null;
    p.spells = p.spells || { cantrips: [], level1: [] };
    if (p.spells.cantrips.includes(id)) return null;
    p.spells.cantrips.push(id);
    return o.name;
  }
  /** 聊天「升级」自动习得（确定性 first-fit：从低环到高环取每环级第一个未学，凑够 need 个）
      ⚠ 2026-09-21 法师扫荡修：原实现假定「有 spellTable 就一定有 known」——
        而**准备式职业的表只有 `cantrips`**（德鲁伊 / 法师），`tbl.known[...]` 直接 TypeError
        （聊天里点升级即崩；德鲁伊此前就中招，只是没人从那一路径升过级）。
        现在按与升级弹层**同一优先级**取 need：准备式 → 准备上限增量；有 known 曲线 → 曲线差；否则每级固定。 */
  function autoLearn(p, nextLv) {
    const clsId = spellCls(p);
    const sp = clsId && OD.SPELLS[clsId];
    if (!sp) return [];
    // 2026-09-07 表驱动职业：need = 官方 known 曲线差（平台级（L10 等）为 0）；无表职业旧公式
    const tbl = classTable(clsId);
    const clsDef = (OD.CLASSES || []).find(x => x.id === clsId) || null;
    const need = (() => {
      if (typeof OD.preparedCap === 'function') {
        const capNow = OD.preparedCap(clsDef, p, nextLv);
        if (capNow != null) return Math.max(0, capNow - OD.preparedCap(clsDef, p, nextLv - 1));
      }
      if (tbl && tbl.known) return Math.max(0, (tbl.known[nextLv - 1] || 0) - (tbl.known[nextLv - 2] || 0));
      return sp.gainPerLevel || 1;
    })();
    const maxR = maxRing(OD.mixedSlots([...((p.classes || [{ cls: p.cls, level: p.level || 1 }])), { cls: p.cls, level: nextLv }]));   // 兼职混合表（简化：主职业 +1 估算）
    if (!maxR) return [];
    const learned = [];
    for (let ring = 1; ring <= maxR && learned.length < need; ring++) {
      const o = (sp['level' + ring] || []).find(x => !allLearned(p).includes(x.id));
      if (o) learned.push({ ring, id: o.id, name: o.name });
    }
    return learned;
  }
  /** 聊天「升级」自动戏法（Lv4：取第一个未学戏法） */
  function autoCantrip(p) {
    const clsId = spellCls(p);
    const sp = clsId && OD.SPELLS[clsId];
    const o = sp && sp.cantrips && sp.cantrips.find(x => !allLearned(p).includes(x.id));
    return o ? o.id : null;
  }

  /** 执行一次升级（数值层）：等级 +1、HP +平均骰+体质修正、攻击加值按熟练重算、法术位按职业表更新回满；
      learned = [{ring, id}] 本次习得的新法术，写入 p.spells */
  function levelUp(p, learned, clsId) {
    if (p.isDead) return { lv: p.level || 1, hpGain: 0, newSlots: [] };   // 2026-08-24：死亡角色不可升级/回血
    if ((p.level || 1) >= 20) return { lv: 20, hpGain: 0, newSlots: [] };   // 2026-08-29：上限 20（经验表）
    // 2026-08-24 兼职：升级指定职业（clsId 缺省 = 主职业）——该职业独立等级 +1，总等级 +1；上限 12（BG3）
    const target = clsId ? OD.clsId(clsId) : p.cls;
    let entry = (p.classes || []).find(x => OD.clsId(x.cls) === OD.clsId(target));
    if (!entry) {
      // 目标不在列表：主职业 = 旧存档/直接构造（按总等级重建，levelUp 后 classes 和 = p.level）；
      // 非主职业 = 兼职开新职业（0 → 1 级）——总等级恒 = classes 和（BG3：升级要么给已有职业，要么开新职业）
      const isMain = target === OD.clsId(p.cls) || target === p.cls;
      // 主职业重建：entry.level = 现有总等级（levelUp 后 +1 与 p.level 同步）——此前误用 level-1 导致 classes 和 < 总等级
      entry = { cls: target, level: isMain ? (p.level || 1) : 0 };
      (p.classes = p.classes || []).push(entry);
    }
    const c = OD.CLASSES.find(x => x.id === target || x.name === target);
    const clsLv = entry.level + 1;
    entry.level = clsLv;
    const lv = (p.level || 1) + 1;
    p.level = lv;   // 总等级
    if (p.pactBoon === 'talisman') p.talismanMax = profBonus(lv);   // 2026-09-07 符之魔契：每日次数 = 熟练加值（长休按 max 回满）
    const con = (p.attributes && p.attributes.con) || 10;
    const avg = AVG_HIT_DICE[parseInt(String(c ? c.hitDice : 'd8').slice(1))] || 5;
    const hpGain = avg + OD.mod(con) + (featTaken(p, 'tough') ? 2 : 0);   // 健壮专长每级 +2
    p.maxHp += hpGain;
    p.hp = Math.min(p.maxHp, p.hp + hpGain);
    const main = OD.CLASSES.find(x => x.id === p.cls || x.name === p.cls);
    if (main) p.attackBonus = profBonus(lv) + OD.mod((p.attributes && p.attributes[main.primary]) || 10);
    let newSlots = [];
    const slotsMax = OD.mixedSlots(p.classes);   // 兼职：混合施法者表（职业独立等级）
    if (slotsMax && Object.keys(slotsMax).length) {
      const oldKeys = Object.keys(p.spellSlotMax || {});
      p.spellSlotMax = JSON.parse(JSON.stringify(slotsMax));
      p.spellSlots = JSON.parse(JSON.stringify(slotsMax));   // 升级法术位回满
      newSlots = Object.keys(slotsMax).filter(l => !oldKeys.includes(l));
    }
    if (learned && learned.length) {
      p.spells = p.spells || { cantrips: [], level1: [] };
      for (const l of learned) {
        const arr = p.spells['level' + l.ring] = p.spells['level' + l.ring] || [];
        if (!arr.includes(l.id)) arr.push(l.id);
      }
    }
    // 2026-08-26 阶段引擎：升级登记事件（DM 合并请求可见——"玩家 4 升级学了法术"）
    stageAdd({ type: 'levelup', learned: (learned || []).map(l => l.id).join('、') });
    return { lv, hpGain, newSlots: newSlots.map(l => l + ' 环') };
  }

  /** 应用子职业（2026-08-24：升级弹层达到 subclassLevel 时必选——兼职按职业写入 p.subclasses，主职业兼容 p.subclass）
      法术授予（2026-08-24 全量实现）：子职业条目带 spells 字段（领域/结社/学派/奥法骑士等）→ 选定时写入法术书 */
  function applySubclass(p, subId, clsId) {
    const cid = clsId ? OD.clsId(clsId) : OD.clsId(p.cls);
    p.subclasses = p.subclasses || {};
    p.subclasses[cid] = subId;
    if (cid === OD.clsId(p.cls)) p.subclass = subId;   // 主职业兼容字段（战斗内 Combatant.subclass 读取）
    const sub = OD.SUBCLASSES && OD.SUBCLASSES[cid] && OD.SUBCLASSES[cid].find(x => x.id === subId);
    // 领域/结社法术授予：只授予有战斗机制的法术（OD.SKILLS 存在），叙事法术跳过（2026-08-24 用户）
    // 2026-09-06 大魔灵（archfey）：扩展表「迷踪步」同名法术不授——其传送已由免费「妖之步」（fey-step）动作替代，
    //   授予仅取 妖火/睡眠(1环)/植物滋长(3环)（用户拍板；迷踪步非法术 → 双来源两行不可能，见 spellSourcesOf）
    const granted = [];
    if (sub && sub.spells) {
      p.spells = p.spells || { cantrips: [], level1: [] };
      /* 2026-09-21 牧师扫荡修：**领域法术必须有环阶门槛**。
         原实现见到 `OD.SKILLS[id]` 存在就授予 ⇒ L1/L2 选光明领域就能拿到 **3 环的火球术**
         （领域表里 `level3: ['scorching-ray','fireball']`，而该等级根本还没有 3 环位）。
         现在按「该职业当前最高可施放环阶」过滤：`levelN` 只在此职业有 N 环位时才授予。
         ⚠ 领域法术仍记入 `extraSpellIds`（官方：始终在准备列表中、**不计入每日准备上限**）。
         ⚠ 2026-09-21 P2 修：**`maxR === 0` 时不做门槛** —— `OD.mixedSlots` **没有建模"三分之一施法者"**
           （奥法骑士 / 诡术师：`mixedSlots([{ 战士, 3 }]) === {}`），照旧过滤会把这两个子职业的授予法术
           **整块过滤掉**（加门槛之前是无条件授予 ⇒ 等于把它们悄悄弄废了）。
           本项目对三分一施法者没有独立法术位模型 ⇒ 维持"能授予就授予"的旧行为。 */
      const maxR = maxRing(OD.mixedSlots(p.classes && p.classes.length ? p.classes : [{ cls: p.cls, level: p.level || 1 }]));
      for (const k in sub.spells) {
        const rm = /^level(\d+)$/.exec(k);
        if (maxR > 0 && rm && +rm[1] > maxR) continue;   // 还没有该环位 → 该档领域法术暂不授予
        const arr = p.spells[k] = p.spells[k] || [];
        sub.spells[k].forEach(id => {
          if (subId === 'archfey' && id === 'misty-step') return;
          if (OD.SKILLS[id] && !arr.includes(id)) { arr.push(id); granted.push(id); }
        });
      }
    }
    // 2026-09-07 已知法术上限记账：子职授予法术入豁免集（不占职业表 known 上限——用户拍板授予不占可选位）
    if (granted.length) {
      p.extraSpellIds = p.extraSpellIds || [];
      granted.forEach(id => { if (!p.extraSpellIds.includes(id)) p.extraSpellIds.push(id); });
    }
    appendSys('🎖 ' + p.name + '（' + ((OD.CLASSES.find(x => x.id === cid) || {}).name || cid) + '）选择了子职业「' +
      (sub ? sub.name : subId) + '」' + (sub ? '——' + sub.d : '') +
      (granted.length ? '（习得 ' + granted.map(id => (OD.SKILLS[id] || {}).name || id).join('、') + '）' : ''), 'item');
  }

  /** 魔契恩泽（2026-09-07 邪术师 L3 四选一）：
      书 tome = 3 任意职业戏法（白送，不占已知戏法上限——p.tomeCantripIds + extraSpellIds 记账）；
      刃 blade = 战斗内动作召唤契约武器（每次选形制，pactBlade → 覆盖普攻骰）；
      符 talisman = 属性检定失败 +d4，每日熟练加值次（openRollPanel 失败自动补；长休回满 talismanMax）；
      链 chain = 习得魔宠 + 特殊形态（免法术位，2026-09-07 实装） */
  function applyBoon(p, boonId, picks) {
    p.pactBoon = boonId;
    const pk = picks || {};
    p.extraSpellIds = p.extraSpellIds || [];
    if (boonId === 'tome') {
      // 书：3 个任意职业戏法（跨职业池 union 由弹层给）——白送不计已知戏法上限
      p.spells = p.spells || { cantrips: [], level1: [] };
      p.tomeCantripIds = p.tomeCantripIds || [];
      (pk.cantrips || []).forEach(id => {
        if (p.tomeCantripIds.includes(id) || p.spells.cantrips.includes(id)) return;
        p.tomeCantripIds.push(id);
        p.spells.cantrips.push(id);
        p.extraSpellIds.push(id);
      });
    } else if (boonId === 'blade') {
      const wp = pk.weapon ? (OD.PACT_WEAPONS || []).find(x => x.id === pk.weapon) : null;
      if (wp) {
        p.pactBlade = { id: wp.id, name: wp.name, dice: wp.dice, ability: wp.ability };
        p.damageDice = wp.dice;   // 简化：契约武器即默认攻击武器（有真实装备主手时以装备为准）
      }
    } else if (boonId === 'talisman') {
      const pb = profBonus(p.level || 1);
      p.talismanMax = p.talismanMax ? Math.max(p.talismanMax, pb) : pb;
      p.talismanLeft = p.talismanMax;
    } else if (boonId === 'chain') {
      // 链之魔契（2026-09-07 实装）：习得「获得魔宠」不占已知上限；施放免法术位（魔法动作）；
      // 特殊形态 8 种（小魔鬼/伪龙/骷髅/史拉蟾蝌蚪/求索斯芬克斯/小仙灵/毒蛇——小恶魔 quasit 数据待补）见 find-familiar options
      p.spells = p.spells || { cantrips: [], level1: [] };
      const ffArr = p.spells.level1 = p.spells.level1 || [];
      if (!ffArr.includes('find-familiar')) {
        ffArr.push('find-familiar');
        p.extraSpellIds = p.extraSpellIds || [];
        if (!p.extraSpellIds.includes('find-familiar')) p.extraSpellIds.push('find-familiar');
      }
    }
  }

  /** 玄奥秘法（2026-09-07 邪术师 11/13/15/17）：习得 1 个 6/7/8/9 环官方法术——
      p.arcana[ring]=id + arcanaLeft[ring]=1（每日 1 次、长休恢复、不耗契约位——combat-core 秘法通道结算）；
      入法术书可陈列（OD.SKILLS 存在的自动挂战斗按钮）；extraSpellIds 记账不占已知法术上限 */
  function applyArcanum(p, ring, id, clsId) {
    const cid = clsId ? OD.clsId(clsId) : spellCls(p);
    const sp = cid && OD.SPELLS[cid];
    const o = sp && sp['level' + ring] && sp['level' + ring].find(x => x.id === id);
    if (!o) return null;
    p.arcana = p.arcana || {};
    p.arcanaLeft = p.arcanaLeft || {};
    p.spells = p.spells || { cantrips: [], level1: [] };
    const arr = p.spells['level' + ring] = p.spells['level' + ring] || [];
    if (!arr.includes(id)) arr.push(id);
    p.arcana[ring] = id;
    p.arcanaLeft[ring] = 1;
    p.extraSpellIds = p.extraSpellIds || [];
    if (!p.extraSpellIds.includes(id)) p.extraSpellIds.push(id);
    return o.name;
  }

  /** 任意职业池法术条目查找（跨职业 0-9 环 + 戏法——详情面板用；找不到 → null） */
  const findAnySpell = id => {
    if (!id) return null;
    for (const cid2 in OD.SPELLS) {
      const sp2 = OD.SPELLS[cid2]; if (!sp2) continue;
      for (const k in sp2) {
        if (!Array.isArray(sp2[k])) continue;
        const o = sp2[k].find(x => x && x.id === id);
        if (o) return o;
      }
    }
    return null;
  };
  /** 任意职业池法术名查找（跨职业 0-9 环 + 戏法；找不到 → 原 id 显示） */
  const spellNameAny = id => {
    for (const cid2 in OD.SPELLS) {
      const sp2 = OD.SPELLS[cid2]; if (!sp2) continue;
      for (const k in sp2) {
        if (!Array.isArray(sp2[k])) continue;
        const o = sp2[k].find(x => x && x.id === id);
        if (o) return o.name;
      }
    }
    return id;
  };

  /** 替换已知法术（2026-09-07 官方规则：提升本职等级时可用 1 个新法术替换旧已知法术——
      旧法术从法术书移除、新法术按池内环级写入；extraSpellIds 中的授予法术不可替换） */
  function replaceSpell(p, fromId, toId, clsId) {
    const cid = clsId ? OD.clsId(clsId) : spellCls(p);
    const sp = cid && OD.SPELLS[cid];
    if (!sp || !fromId || !toId || fromId === toId) return null;
    const to = (() => {
      for (let r = 1; r <= 9; r++) { const e = (sp['level' + r] || []).find(x => x.id === toId); if (e) return { o: e, ring: r }; }
      const c = (sp.cantrips || []).find(x => x.id === toId);   // 2026-09-10：戏法替换（无环级——写入 cantrips）
      return c ? { o: c, ring: 0 } : null;
    })();
    if (!to || allLearned(p).includes(toId)) return null;
    let removedName = null;
    for (const k in (p.spells || {})) {
      const arr = p.spells[k];
      if (!Array.isArray(arr)) continue;
      const i = arr.indexOf(fromId);
      if (i >= 0) {
        arr.splice(i, 1);
        removedName = spellNameAny(fromId);
        break;
      }
    }
    if (!removedName) return null;
    if (p.extraSpellIds) p.extraSpellIds = p.extraSpellIds.filter(x => x !== fromId);   // 授予记账一并清理（防御）
    const key = to.ring === 0 ? 'cantrips' : ('level' + to.ring);   // 2026-09-10：ring 0 = 戏法
    const dst = p.spells[key] = p.spells[key] || [];
    if (!dst.includes(toId)) dst.push(toId);
    return removedName + ' → ' + to.o.name;
  }

  /** 兼职：本次升级选择新职业（2026-08-24 BG3 语义修正——总等级恒 = classes 和：
      升级要么给已有职业 +1，要么开新职业（新职业 1 级 = 本次升级，主职业不动——
      因此无法既升主职业拿其高级能力、又开新职业） */
  function addClass(p) {
    const s = OD.session.get();
    const have = (p.classes || []).map(x => OD.clsId(x.cls));
    const avail = OD.CLASSES.filter(c => !have.includes(c.id));
    const body = OD.ui.openOverlay('', { title: '➕ 本次升级：兼职新职业 · ' + p.name, cls: 'popup' });
    body.innerHTML = '<div class="pvtext" style="margin-bottom:10px">本次升级将用于<b>开启新职业</b>（Lv1）——主职业不再 +1（例如 2 级战士升 3：选战士 = 战士 3；开邪术师 = 战士 2 + 邪术师 1，总等级 3）。子职业按各职业<u>独立等级</u>解锁。</div>' +
      '<div class="feat-list">' + avail.map(c =>
        '<div class="feat-row" data-add-cls="' + c.id + '"><span class="feat-name">' + esc(c.name) + '</span>' +
        '<span class="feat-sub">' + esc(c.feature || '') + '</span></div>').join('') + '</div>' +
      '<div class="pvtext" style="color:var(--text-dim);margin-top:8px">不想兼职？点 ✕ 或空白处返回升级界面（未选择职业不会消耗本次升级）。</div>';
    // 2026-08-24 用户：关闭兼职页应返回上级升级弹层而非整层关闭——重写 ovl 关闭句柄（✕/点遮罩 = 取消兼职返回升级）
    const ovl = document.getElementById('ovl');
    if (ovl) ovl.onclick = function (e) {
      if (e.target === ovl || (e.target.getAttribute && e.target.getAttribute('data-close') === '1')) {
        OD.ui.closeOverlay();
        openLevelUp(p);   // 返回升级弹层（兼职页未提交任何变更，重新绘制）
      }
    };
    body.querySelectorAll('[data-add-cls]').forEach(el => {
      el.onclick = () => {
        const id = el.dataset.addCls;
        // 2026-08-24 用户：选职业后进入该职业 1 级的选择流程（戏法/法术/子职业必选），不直接结算——
        // openLevelUp 初始职业 = 新职业（isNewClass 分支显示 1 级选择），确认升级时才结算兼职
        OD.ui.closeOverlay();
        openLevelUp(p, id);
      };
    });
  }

  /** 应用专长（Lv4/8 选择）：属性加成（FEATS.attr，上限 20，主属性联动派生值）/ 属性提升 / 健壮 /
      二级选择专长（picks：元素导师伤害类型/仪式法术/魔法学徒职业+法术/法术狙击戏法/熟练技能/战技）/
      历久弥坚短休满血（运行时判断）——其余战斗效果由 battle/core 读 feats 生效 */
  function applyFeat(p, featId, picks) {
    if ((p.feats || []).includes(featId)) return false;
    p.feats = p.feats || [];
    p.feats.push(featId);
    const c = OD.CLASSES.find(x => x.id === p.cls || x.name === p.cls);
    const primary = c ? c.primary : 'str';
    // 通用属性加成（2026-08-23 专长库：attr 字段，上限 20——演员/运动员/中甲大师/重甲/历久弥坚等）
    const f = OD.FEATS.find(x => x.id === featId);
    p.attributes = p.attributes || {};   // 防御：无属性对象（异常数据/旧存档）不崩
    let attrChanged = false;
    if (f && f.attr) {
      for (const k in f.attr) {
        const old = p.attributes[k] || 10;
        p.attributes[k] = Math.min(OD.ATTR_CAP, old + f.attr[k]);   // 上限 OD.ATTR_CAP（2026-09-16：20 → 30）
        if (p.attributes[k] !== old) attrChanged = true;
      }
    }
    if (featId === 'asi') {
      // 2026-08-24 用户：属性提升自由选属性（picks.asi：1 项 +2 / 2 项各 +1，上限 20）；
      // 无 picks（旧调用/测试）回退主属性 +2
      const asi = picks && picks.asi;
      if (asi && asi.length === 2) {
        asi.forEach(k => { p.attributes[k] = Math.min(OD.ATTR_CAP, (p.attributes[k] || 10) + 1); });
      } else {
        const k = asi && asi.length === 1 ? asi[0] : primary;
        p.attributes[k] = Math.min(OD.ATTR_CAP, (p.attributes[k] || 10) + 2);
      }
      attrChanged = true;
    } else if (featId === 'tough') {
      p.maxHp += 2 * (p.level || 1);
      p.hp = Math.min(p.maxHp, p.hp + 2 * (p.level || 1));
    }
    // 二级选择专长（2026-08-23 升级弹层 pick 面板）：picks = { damageType / miCls+miCantrips+miSpell / cantrip / skills / rituals / maneuvers }
    const pk = picks || {};
    if (featId === 'elemental-adept' && pk.damageType) p.elementalAdept = pk.damageType;   // 伤害骰不掷 1（combat-core 读取）
    else if (featId === 'ritual-caster') p.ritualSpells = (pk.rituals || []).slice();
    else if (featId === 'magic-initiate' && pk.miCls) {
      // 魔法学徒：所选职业 2 戏法 + 1 一环（施法属性随职业——战斗内由 SKILLS 自带骰，原型不区分）
      const sp = OD.SPELLS[pk.miCls];
      p.magicInitiateCls = pk.miCls;
      if (sp) {
        p.spells = p.spells || { cantrips: [], level1: [] };
        (pk.miCantrips || []).forEach(id => { if (sp.cantrips.some(o => o.id === id) && !p.spells.cantrips.includes(id)) p.spells.cantrips.push(id); });
        p.spells.level1 = p.spells.level1 || [];
        if (pk.miSpell && sp.level1.some(o => o.id === pk.miSpell) && !p.spells.level1.includes(pk.miSpell)) p.spells.level1.push(pk.miSpell);
        // 2026-09-07 上限记账：专长授予法术不占职业表已知上限（魔法学徒独立于职业法术书）
        p.extraSpellIds = p.extraSpellIds || [];
        [...(pk.miCantrips || []), pk.miSpell].forEach(id => { if (id && !p.extraSpellIds.includes(id)) p.extraSpellIds.push(id); });
      }
    }
    else if (featId === 'spell-sniper' && pk.cantrip) {
      // 法术狙击：选学 1 个攻击检定戏法（重击 19-20 已由 combat-core 按 feats 生效）
      const sp = OD.SPELLS[primary === 'int' ? 'wizard' : primary === 'wis' ? 'cleric' : 'warlock'];
      p.spells = p.spells || { cantrips: [], level1: [] };
      if (!p.spells.cantrips.includes(pk.cantrip)) {
        p.spells.cantrips.push(pk.cantrip);
        p.extraSpellIds = p.extraSpellIds || [];   // 2026-09-07 上限记账：专长戏法不占已知上限
        p.extraSpellIds.push(pk.cantrip);
      }
    }
    else if (featId === 'skilled') {
      p.skills = p.skills || [];
      (pk.skills || []).forEach(sk => { if (!p.skills.includes(sk)) p.skills.push(sk); });
    }
    else if (featId === 'martial-adept') p.maneuvers = (pk.maneuvers || []).slice();
    // 属性变化 → 派生值联动（攻击加值按主属性重算；敏捷 → AC 重算；体质 → HP 不追溯）
    // 2026-08-24：ASI 按所选属性（keys = picks.asi）；attr 专长按主属性
    if (attrChanged) {
      const keys = featId === 'asi' ? ((picks && picks.asi) || [primary]) : [primary];
      if (keys.includes(primary)) {
        p.attackBonus = profBonus(p.level) + OD.mod(p.attributes[primary]);
        if (primary === 'dex') { p.dex = p.attributes.dex; recalcAc(p); }   // 敏捷主属性 → AC 重算
      } else if (keys.includes('dex')) {
        p.dex = p.attributes.dex; recalcAc(p);   // 非主属性敏捷加点（ASI 选敏捷）→ AC 重算（攻击加值仍按主属性）
      }
    }
    // 双持客（2026-08-24 修）：AC +1 立即生效（AC 权威 = OD.calcAc——升级界面选完即重算）
    if (featId === 'dual-wielder') recalcAc(p);
    // alert：battle.js rollInitiative 读取 feats 生效；medium-armor-master：calcAc 读取；
    // mobile/sentinel 等战斗效果：battle.js/combat-core.js 读取
    return true;
  }

  /** 升级弹层（队伍面板 → 角色卡 → ⬆ 升级）：预览新特性/法术位 + 习得法术（必选满）；
      Lv4/8 选择专长；Lv4 额外 +1 戏法 */
  /** 法术详情（升级弹层右面板）：生成格式 desc 去掉「成分」段（施法材料不需要，BG3 同）；
      手写 desc（0+1 环）原样显示 */
  function spellDetailHtml(o) {
    let d = o.desc;
    let lvTag = '';
    const i = d.indexOf('。');
    if (i > 0) {
      // 2026-09-07：环级支持到九环（玄奥秘法 6-9 环池）——此前正则只到六环 → 高环详情缺环级头/成分未剥离
      const m = d.slice(0, i).match(/^([一二三四五六七八九]环)( · [^·]+){4}$/);
      if (m) {
        lvTag = m[1];
        const parts = d.slice(0, i).split(' · ');   // [环级, 施法时间, 距离, 成分, 持续]——成分不需要
        d = [parts[0], parts[1], parts[2], parts[4]].filter(Boolean).join(' · ') + d.slice(i);
      }
    }
    // 2026-09-07 用户拍板：高环等未战斗化法术标注「叙事」即可（无 SKILLS = 无战斗按钮，效果由 DM 叙事判定）
    const hasSkill = !!OD.SKILLS[o.id];
    return '<div class="sd-title">' + esc(o.name) + (lvTag ? ' <span class="sd-lv">' + lvTag + '</span>' : '') +
      (hasSkill
        ? ' <span class="sd-lv" style="color:#5cb85c">⚔ 可战斗</span>'
        : ' <span class="sd-lv" style="background:#6b7280;color:#fff">📜 叙事法术</span>') + '</div>' +
      '<div class="sd-body">' + (hasSkill ? '' :
        '<div style="color:var(--text-dim);font-size:11px;margin-bottom:4px">叙事法术：可学习与陈列，暂无战斗按钮——效果由 DM 叙事判定（战斗化在后续法术轮）。</div>') +
      esc(d) + '</div>';
  }

  /** 收集全职业仪式法术（desc 含「仪式」标记，去重）——仪式施法者二级选择数据源（2026-08-23） */
  function collectRitualSpells() {
    const out = [];
    for (const cls of Object.keys(OD.SPELLS)) {
      const sp = OD.SPELLS[cls];
      if (!sp || typeof sp !== 'object' || !sp.cantrips) continue;
      ['cantrips', 'level1', 'level2', 'level3', 'level4', 'level5', 'level6', 'level7', 'level8', 'level9'].forEach(k => {
        (sp[k] || []).forEach(o => {
          if (/仪式/.test(o.desc) && !out.some(r => r.id === o.id)) out.push({ id: o.id, name: o.name });
        });
      });
    }
    return out;
  }
  /** 攻击检定型戏法（SKILLS 有伤害骰且非豁免）——法术狙击二级选择数据源 */
  const ATK_CANTRIPS = () => Object.values(OD.SKILLS).filter(s => s.category === 'cantrip' && s.damageDiceSides && !s.save && (s.range || 0) > 5);
  /** 技能全列表（熟练专长选项，CLASSES skills 并集 + 常用补全） */
  const ALL_SKILLS = ['体操', '运动', '驯兽', '奥术', '欺瞒', '洞悉', '威吓', '历史', '医药', '调查', '自然', '表演', '游说', '宗教', '巧手', '隐匿', '察觉', '求生'];
  const DAMAGE_TYPES = [['acid', '强酸'], ['cold', '寒冷'], ['fire', '火焰'], ['lightning', '闪电'], ['thunder', '雷鸣']];
  const MI_CLASSES = [['wizard', '法师'], ['cleric', '牧师'], ['druid', '德鲁依'], ['sorcerer', '术士'], ['warlock', '邪术师'], ['bard', '吟游诗人']];

  /** 专长二级选择面板 HTML（2026-08-23：跟随所选专长展开；单选 data-kind / 多选 data-kind-multi+data-max） */
  function pickPanelHtml(featId, pk, owner) {   // owner = 当前角色（2026-09-16 用户⑦：ASI 面板要显示本职业推荐属性）
    const f = OD.FEATS.find(x => x.id === featId);
    if (!f || !f.pick) return '';
    const t = f.pick.type;
    const head = '<div class="feat-pick"><div class="listhead">' + esc(f.pick.label) + '</div>';
    if (t === 'damage-type') {
      return head + '<div class="feat-list">' + DAMAGE_TYPES.map(([id, n]) =>
        '<div class="feat-row' + (pk.damageType === id ? ' on' : '') + '" data-kind="damageType" data-pick="' + id + '"><span class="feat-name">' + n + '</span></div>'
      ).join('') + '</div></div>';
    }
    if (t === 'asi') {
      // 2026-08-24 用户：属性提升自由选属性——选 1 项 +2 / 2 项各 +1（5e 规则；此前固定主属性 +2）
      // 2026-09-16 用户⑦：加「本职业推荐」提示（主属性 + 体质——5e 通用推荐），并给这两行加 rec 高亮
      const sel = pk.asi || [];
      const clsRow = owner ? OD.CLASSES.find(x => x.id === OD.clsId(owner.cls) || x.name === owner.cls) : null;
      const recPrimary = (clsRow && clsRow.primary) || (owner && owner.primary);
      const rec = recPrimary ? [recPrimary, 'con'] : [];
      const recHint = rec.length
        ? '<div class="pvrow" style="color:var(--gold);font-size:11px;margin-bottom:2px">本职业推荐：' +
          rec.map(k => OD.ANAME[k] || k).join(' / ') + '（' + esc(owner.cls || '') + '）</div>'
        : '';
      return head + recHint + '<div class="feat-list">' + Object.keys(OD.ANAME).map(k =>
        '<div class="feat-row' + (sel.includes(k) ? ' on' : '') + (rec.includes(k) ? ' rec' : '') +
        '" data-kind-multi="asi" data-max="2" data-pick="' + k + '">' +
        '<span class="feat-name">' + OD.ANAME[k] + (rec.includes(k) ? ' ★' : '') + '</span></div>'
      ).join('') + '</div><div class="pvrow" style="color:var(--text-sub);font-size:11px">已选 ' + sel.length +
        ' 项' + (sel.length === 1 ? '（+2）' : sel.length === 2 ? '（各 +1）' : '') + ' —— 选 1 项 +2，或 2 项各 +1</div></div>';
    }
    if (t === 'cantrip') {
      return head + '<div class="feat-list">' + ATK_CANTRIPS().map(s =>
        '<div class="feat-row' + (pk.cantrip === s.id ? ' on' : '') + '" data-kind="cantrip" data-pick="' + s.id + '">' +
        '<span class="feat-name">' + esc(s.name) + '</span><div class="sq-tip"><div class="st-n">' + esc(s.name) + '</div><div class="st-d">' + esc(s.desc) + '</div></div></div>'
      ).join('') + '</div></div>';
    }
    if (t === 'skills') {
      return head + '<div class="feat-list">' + ALL_SKILLS.map(sk =>
        '<div class="feat-row' + ((pk.skills || []).includes(sk) ? ' on' : '') + '" data-kind-multi="skills" data-max="3" data-pick="' + sk + '">' +
        '<span class="feat-name">' + sk + '</span></div>'
      ).join('') + '</div><div class="pvrow" style="color:var(--text-sub);font-size:11px">已选 ' + (pk.skills || []).length + '/3</div></div>';
    }
    if (t === 'ritual-spells') {
      const list = collectRitualSpells();
      return head + '<div class="feat-list">' + list.map(o =>
        '<div class="feat-row' + ((pk.rituals || []).includes(o.id) ? ' on' : '') + '" data-kind-multi="rituals" data-max="2" data-pick="' + o.id + '">' +
        '<span class="feat-name">' + esc(o.name) + '</span></div>'
      ).join('') + '</div><div class="pvrow" style="color:var(--text-sub);font-size:11px">已选 ' + (pk.rituals || []).length + '/2（当前为现有法术库中的仪式法术，完整数据待补充）</div></div>';
    }
    if (t === 'magic-initiate') {
      if (!pk.miCls) {
        return head + '<div class="feat-list">' + MI_CLASSES.map(([id, n]) =>
          '<div class="feat-row" data-mi-cls="' + id + '"><span class="feat-name">' + n + '</span></div>'
        ).join('') + '</div></div>';
      }
      const sp = OD.SPELLS[pk.miCls];
      const cn = (pk.miCantrips || []), spellId = pk.miSpell;
      const clsName = (MI_CLASSES.find(x => x[0] === pk.miCls) || [])[1] || pk.miCls;
      return head + '<div class="pvrow" style="font-size:12px;color:var(--gold)">职业：' + clsName + '（<span data-mi-cls="' + pk.miCls + '" style="cursor:pointer;text-decoration:underline">重选</span>）</div>' +
        '<div class="listhead" style="margin-top:4px">戏法（选 2）</div><div class="sq-grid feat-grid">' +
        (sp.cantrips || []).map(o =>
          '<div class="feat-row' + (cn.includes(o.id) ? ' on' : '') + '" data-kind-multi="miCantrips" data-max="2" data-pick="' + o.id + '"><span class="feat-name">' + esc(o.name) + '</span></div>'
        ).join('') + '</div>' +
        '<div class="listhead" style="margin-top:4px">一环法术（选 1）</div><div class="sq-grid feat-grid">' +
        (sp.level1 || []).map(o =>
          '<div class="feat-row' + (spellId === o.id ? ' on' : '') + '" data-kind="miSpell" data-pick="' + o.id + '"><span class="feat-name">' + esc(o.name) + '</span></div>'
        ).join('') + '</div><div class="pvrow" style="color:var(--text-sub);font-size:11px">已选 ' + cn.length + '/2 戏法' + (spellId ? ' · 一环已选' : '') + '</div></div>';
    }
    if (t === 'maneuvers') {
      // 2026-09-16 补齐（此前恒返回"数据待补充"，导致战技专家专长**选不了**）：
      // 数据早已在 OD.MANEUVERS（**23 条**官方战技：2026-08-26 入库 16 条 + 2026-09-22 P5 补 7 条），缺的只是这块面板 + 完成判定。
      const sel = pk.maneuvers || [];
      const list = Object.values(OD.MANEUVERS || {});
      return head + '<div class="feat-list">' + list.map(m =>
        '<div class="feat-row' + (sel.includes(m.id) ? ' on' : '') + '" data-kind-multi="maneuvers" data-max="2" data-pick="' + m.id + '">' +
        '<span class="feat-name">' + esc(m.name) + '</span>' +
        // 2026-09-16 用户②：战技**行内常驻说明**（原来只有悬浮 sq-tip，玩家看不到"这战技干什么"）
        '<div class="ma-desc">' + esc(m.desc) + '</div>' +
        '<div class="sq-tip"><div class="st-n">' + esc(m.name) + '</div><div class="st-d">' + esc(m.desc) + '</div></div></div>'
      ).join('') + '</div><div class="pvrow" style="color:var(--text-sub);font-size:11px">已选 ' + sel.length +
        '/2（短休或长休恢复 1 粒 d6 卓越骰）</div></div>';
    }
    return '';
  }
  /** 专长二级选择是否完成 */
  function pickComplete(f, pk) {
    const t = f.pick.type;
    if (t === 'damage-type') return !!pk.damageType;
    if (t === 'asi') return (pk.asi || []).length >= 1 && (pk.asi || []).length <= 2;   // 2026-08-24：1 项 +2 / 2 项各 +1
    if (t === 'cantrip') return !!pk.cantrip;
    if (t === 'skills') return (pk.skills || []).length === 3;
    if (t === 'ritual-spells') return (pk.rituals || []).length === 2;
    if (t === 'magic-initiate') return !!pk.miCls && (pk.miCantrips || []).length === 2 && !!pk.miSpell;
    if (t === 'maneuvers') return (pk.maneuvers || []).length === 2;   // 2026-09-16：连「选得动」都做不到（原恒 false）
    return true;
  }

  /* ==================== ⚡ dev 跳级（2026-09-22 用户拍板「真机实测效率 ①」） ====================
     背景（见 memory/next-session-todo-2026-09-02 的「真机实测效率改进」专节）：
     职业特性越加越多，升级弹层每次有 2-5 个子选 ⇒ 真机想验证"某职业 L17 的某个特性"
     要建团 + 点十几次弹层。这一组函数的唯一目的就是**一条指令到达任意状态**。

     ⚠ 设计红线（**别改成"直接设 p.level/p.xxx"的旁路**）：跳级内部**逐级走真实的升级链**
       （`openLevelUp` → 弹层内自动补全 → 点确认 → `doLevelUp`），所以它验的仍是真实流程；
       "某级该发的东西没发"（例如忘了给某职业挂某特性）会当场被卡住并报出来，而不是被伪造状态掩盖。 */
  let devJump = false;   // 跳级期间的 dev 旁路开关（跳过经验门槛）；仅 `devLevelUp` 循环内为 true

  /** L1 建团基线（戏法 + 一环定值）——升级链只发 `spellTable.known` 曲线的**增量**，
      L1 的起始量属于建团（`editor.js`）而不在升级链里，跳级时必须自己补。 */
  function devSeedL1(p, c) {
    const cid = OD.clsId(c.id || c.name);
    const sp = OD.SPELLS[cid];
    if (!sp) return;
    const nc = Math.min(sp.pickCantrips || 0, (sp.cantrips || []).length);
    const known0 = (c.spellTable && c.spellTable.known && c.spellTable.known[0]) || sp.pickLevel1 || 2;
    const n1 = Math.min(known0, (sp.level1 || []).length);
    p.spells = { cantrips: (sp.cantrips || []).slice(0, nc).map(o => o.id),
      level1: (sp.level1 || []).slice(0, n1).map(o => o.id) };
  }

  /** 反复调用弹层内**每次 draw 都会刷新**的 `OD.panelGame._lvAuto`，直到没有可补的项。
   *  ⚠ 必须每次从 `OD.panelGame._lvAuto` 现取：`draw()` 会重建闭包（need* 与各池都是 draw 的局部量），
   *    抱住旧引用会读到过期的 need（表现：选完卓越技巧后永远补不上它的战技）。 */
  function lvAutoAll() {
    for (let i = 0; i < 12; i++) {
      const fn = OD.panelGame._lvAuto;
      if (typeof fn !== 'function') return false;
      if (!fn()) return true;   // 一趟无改动 = 已补全
    }
    return false;
  }

  /** ⚡ 把角色重置成「某职业某等级」的纯净角色（逐级走真实升级链）。
   *  @returns {{ok:boolean, lv:number, why:string}} */
  /** 2026-10-09 用户第 30 条（法术位无限）：把队伍里每个角色的**可恢复资源**补满——
      法术位 / 契约位 / 术法点 / 气 / 卓越骰 / 荒野形态次数 / 动作如潮 / 引导神力 / 诗人激励。
      与"短休/长休"用的是**同一批字段名**（口径唯一，别在这里另起名字）。返回补了几个角色。 */
  function refillPartyResources(s) {
    let n = 0;
    ((s && s.party) || []).forEach(p => {
      if (!p || p.isDead) return;
      if (p.spellSlotMax) { p.spellSlots = p.spellSlots || {}; Object.keys(p.spellSlotMax).forEach(k => { p.spellSlots[k] = p.spellSlotMax[k]; }); }
      if (p.spMax) p.sp = p.spMax;
      if (p.kiMax) p.ki = p.kiMax;
      try { const sm = OD.superiorityMaxOf(p); if (sm) { p.superiorityMax = sm; p.superiorityDice = sm; } } catch (e) {}
      if (p.wsMax) p.ws = p.wsMax;
      if (p.asMax) p.asLeft = p.asMax;
      if (p.cdMax) p.cd = p.cdMax;
      if (p.inspMax) p.insp = p.inspMax;
      n++;
    });
    return n;
  }
  function devLevelUp(p, clsId, targetLv) {
    if (!p) return { ok: false, lv: 0, why: '找不到角色' };
    if (p.isDead) return { ok: false, lv: 0, why: p.name + ' 已死亡（先复活）' };
    const c = OD.CLASSES.find(x => x.id === OD.clsId(clsId) || x.name === clsId);
    if (!c) return { ok: false, lv: 0, why: '未知职业：' + clsId };
    const want = Math.max(1, Math.min(20, targetLv | 0));
    /* ① 重置为"该职业 L1 的干净角色"：换职业时旧的职业特性/法术/专长会串味（战士的战斗风格
       留在术士身上之类），必须清掉。⚠ `levelLog` 一并清（升级历程从 Lv1 重新记）。 */
    p.cls = c.name;
    p.classes = [{ cls: c.name, level: 1 }];
    p.level = 1;
    ['subclass', 'pactBoon', 'spellMastery', 'fightingStyles', 'maneuvers', 'metamagic', 'invocations',
      'expertise', 'signatureSpells', 'extraSpellIds', 'tomeCantripIds', 'arcana', 'arcanaLeft',
      'pactBlade', 'levelLog', 'elements', 'superiorityDice', 'superiorityMax', 'runes', 'runeLeft', 'shots', 'shotLeft'].forEach(k => { delete p[k]; });
    p.subclasses = {};
    devSeedL1(p, c);
    OD.calcAc(p);
    // ② 逐级走真实升级链
    let ok = true, why = '';
    devJump = true;
    try {
      for (let guard = 0; guard < 25 && (p.level || 1) < want; guard++) {
        const before = p.level || 1;
        openLevelUp(p, c.name);
        const bodyEl = document.getElementById('ovlBody');
        if (!bodyEl || !bodyEl.innerHTML) { ok = false; why = '升级弹层没打开（Lv' + before + ' → ' + (before + 1) + '）'; break; }
        lvAutoAll();
        const go = document.getElementById('lvGo');
        if (!go || !go.onclick) { ok = false; why = '找不到「确认升级」按钮'; break; }
        go.onclick();
        OD.ui.closeOverlay();
        if ((p.level || 1) === before) { ok = false; why = 'Lv' + before + ' → ' + (before + 1) + ' 未生效（被升级校验拦下）'; break; }
      }
    } finally { devJump = false; }
    if (ok && (p.level || 1) < want) { ok = false; why = '停在 Lv' + (p.level || 1) + '（目标 Lv' + want + '）'; }
    return { ok, lv: p.level || 1, why };
  }

  /** 2026-10-20 用户第 7 条（真机：「如果任意玩家在升级界面，但是其他玩家却带着团队进入战斗时，
      建议关掉升级界面」）——战斗开始时由 battle.js 调用（房主 setup / 客机收快照两条路）。 */
  function closeLevelUpIfOpen() {
    const ovl = document.getElementById('ovl');
    if (!ovl || !ovl.dataset || ovl.dataset.kind !== 'levelup') return false;
    OD.ui.closeOverlay();
    OD.ui.toast('战斗开始了——升级面板已自动关闭（战斗结束后再升级）', 'warn');
    appendSys('⬆ 战斗开始，升级面板已自动关闭', 'warn');
    return true;
  }
  function openLevelUp(p, initCls) {
    /* 2026-10-09 用户第 28 条：兜底与按钮共用一个判据（死亡 / 归属 / 经验门槛 / 满级）——
       原来这里分了三段各判一次，与按钮侧口径会漂。 */
    if (!devJump) {
      const why = levelUpBlockReason(p);
      /* 满级补选（Lv20 的专长/法术补选）在既有口径里是允许的 ⇒ 只在"归属/死亡"上拦。 */
      if (why && !/已满级/.test(why)) { OD.ui.toast(why, 'warn'); return; }
    }
    // 2026-08-29 经验门槛：升级至下一级需累计 XP 达标（累计制——升级不扣 XP）；满级补选无门槛
    // 2026-09-22：`devJump`（`lvup` 指令）期间跳过经验门槛——真机验证不靠刷经验
    if (!devJump && (p.level || 1) < 20) {
      const need = OD.XP_TABLE[(p.level || 1) + 1];
      const xp = (OD.session.get() || {}).xp || 0;
      if (need != null && xp < need) {
        OD.ui.toast('经验不足：升级至 Lv' + ((p.level || 1) + 1) + ' 需累计 ' + need + ' XP（当前 ' + xp + '）——战斗胜利获得经验', 'warn');
        return;
      }
    }
    // 2026-09-16 用户①：确认按钮**粘底常驻 + 放大**（CSS `.ia-drop{position:sticky}`）——
    // 原来它拼在 body 末尾、无 sticky，升级面板内容很长（专长/法术/子职业）→ 要滚到底才看得到。
    // （曾试"移到 overlay 的 foot 页脚"：按钮会离开 #ovlBody，3 处既有断言 `body.innerHTML 含确认升级` 失效 → 改回粘底方案）
    const body = OD.ui.openOverlay('', { title: '⬆ 升级 · ' + p.name, cls: 'popup', kind: 'levelup' });
    let selFeat = null;
    let selFeatPicks = {};   // 2026-08-23：专长二级选择结果（元素导师类型/仪式法术/魔法学徒职业+法术/戏法/技能/战技）
    let selSubclass = null;   // 2026-08-24：子职业选择（达到 subclassLevel 且未选时必选）
    let curCls = initCls || p.cls;   // 2026-08-24 兼职：本次升级的职业（缺省主职业；兼职时标签切换 / 兼职选择弹层传入新职业）
    let selSpells = [];      // [{id, ring}] 本次习得
    let selCantrip = null;   // Lv4 戏法 +1
    let selCantrips = [];    // 2026-08-24 兼职新职业 1 级：多选戏法（pickCantrips 个，创建级选择）
    let selBoon = null;      // 2026-09-07 魔契恩泽（邪术师 3 级四选一）：tome/blade/talisman/chain
    let selBoonPicks = { cantrips: [], weapon: null };   // 书 = 3 任意职业戏法 / 刃 = 武器形制
    let selArcanum = null;   // 玄奥秘法（邪术师 11/13/15/17）：本次选的法术 id
    let selExpertise = [];   // 2026-09-21 专精（吟游诗人 L3/L10、游荡者 L1/L6 选 2 项已熟练技能）：本次选的技能名数组
    /* 2026-09-21 法师扫荡（L18/L20）：两个都选**法术书里的法术**（原型 = p.spells 即可施放池）。
       形状与 `selExpertise` 一致地保持"纯数据"，`doLevelUp` 从 payload 解构后再写入角色。 */
    let selMastery = { 1: null, 2: null };   // 法术精通（L18）：1 环 1 个 + 2 环 1 个
    let selSignature = [];                   // 招牌法术（L20）：3 环 2 个
    /* 战斗风格（2026-09-21 P1）：主选 1 项 + 两条子选（卓越技巧的战技 / 德鲁伊教战士·受祝福的勇士的跨职业戏法） */
    let selFightingStyle = null;
    let selStyleManeuvers = [];
    let selStyleCantrips = [];
    let selMetamagic = [];   // 2026-09-21 P2 超魔法（术士）：本次要学的超魔法 id（L3 2 项 / L10、L17 各 +1）
    let selInvocations = [];   // 2026-09-21 P3 魔能祈唤（邪术师）：本次要学的祈唤 id（L2 起按曲线）
    let selElements = [];      // 2026-09-22 P4 四象宗法门（武僧）：本次要学的法门 id（L3 起 1/2/3/4）
    let selRunes = [];         // 2026-09-22 P6 符文骑士符文（战士）：本次要学的符文 id（L3 起 2/3/4/5）
    let selShots = [];         // 2026-09-22 P6 奥术射击（战士·奥术弓手）：本次要学的选项 id（L3 起 2/3/4/5/6）
    let repFrom = null, repTo = null;   // 替换已知法术（每次升本职可选 1 次）：旧 id → 新 id
    let repFromC = null, repToC = null;   // 2026-09-10 替换戏法（独立名额——5e：法术替换与戏法替换各 1 次）
    let detailSpell = null;  // 右面板详情当前显示的法术条目
    const draw = () => {
      // 2026-08-24：重绘保持滚动位置（点专长/二级选项后不跳回顶部）
      const listEl0 = body.querySelector ? body.querySelector('.feat-list') : null;
      const savedListScroll = listEl0 ? listEl0.scrollTop : 0;
      const savedBodyScroll = body.scrollTop || 0;
      // 2026-08-29：已达 Lv20 = 补选模式——next 固定 20（不再升级等级，只补选之前跳过的专长/子职业/法术/职业动作）
      const catchup = (p.level || 1) >= 20;
      const next = catchup ? 20 : ((p.level || 1) + 1);   // 角色总等级（上限 20——经验表）
      // 2026-08-24 兼职：本次升级的职业（curCls）——职业特性/法术/子职业按该职业**独立等级**
      const curId = OD.clsId(curCls);
      // 兼职新职业：classes 中尚无该职业（0 → 1 级 = 本次升级）；主职业旧存档/直接构造按总等级
      const isNewClass = !(p.classes || []).some(x => OD.clsId(x.cls) === curId) && curId !== OD.clsId(p.cls);
      const curEntry = (p.classes || []).find(x => OD.clsId(x.cls) === curId) || { cls: curCls, level: isNewClass ? 0 : p.level || 1 };
      /* ⚠ 2026-09-22 修（P3 回归）：**开新职业时 `curEntry.level === 0`**，而原先写的是
         `(curEntry.level || 1) + 1` —— `0 || 1` 被兜成 1 ⇒ nextClsLv 变成 **2**（应为 1）。
         后果：兼职开邪术师 L1 被当成"升到 L2"，而官方 L2 才发魔能祈唤 ⇒
         `invDue = invocationsDue(2) = 2` ⇒ 弹层要求选 2 条祈唤 ⇒ **确认按钮被拦下、升级根本没结算**
         （battle-flow「兼职：选职业后进入 1 级选择」用例翻红）。
         正解：`0` 是**有意义的值**（新职业的第 0 级），只在该字段真缺失时才回退 1。 */
      const nextClsLv = (curEntry.level != null ? curEntry.level : 1) + 1;
      const c = OD.CLASSES.find(x => x.id === curId || x.name === curCls);
      const sp = OD.SPELLS[curId] || null;
      // 升级后法术位（混合施法者表——兼职按职业独立等级折算）
      const tmpClasses = (p.classes || []).map(x => ({ cls: x.cls, level: x.level }));
      const te = tmpClasses.find(x => OD.clsId(x.cls) === curId);
      if (te) te.level = nextClsLv; else tmpClasses.push({ cls: curId, level: nextClsLv });
      const slots = OD.mixedSlots(tmpClasses);
      // 子职业（2026-08-24）：达到该职业独立 subclassLevel 且未选 → 必选区块（兼职：p.subclasses[职业]）
      const subKey = curId;
      const subLv = c && c.subclassLevel;
      const subDone = curId === OD.clsId(p.cls)
        ? (p.subclass || (p.subclasses && p.subclasses[curId]))
        : (p.subclasses && p.subclasses[curId]);
      const needSub = !!subLv && nextClsLv >= subLv && !subDone &&
        !!(subKey && OD.SUBCLASSES && OD.SUBCLASSES[subKey] && OD.SUBCLASSES[subKey].length);
      const feats = ((c && c.feats) || []).filter(f => f.lv === nextClsLv);
      const isFeatLv = [4, 8, 12, 16, 19].indexOf(next) !== -1;   // 专长按角色总等级（5e 官方：4/8/12/16/19）
      const maxR = maxRing(slots);
      // 2026-09-07 职业表列：表职业每次本职升级习得 = 官方 known 曲线差（新职业开 L1 = known[0]；
      //   补选模式 = 余量补满（已超上限旧档回退每级 1 个——不剥离不阻断）；无表职业走旧公式 gainPerLevel
      const tbl = (c && c.spellTable) || null;
      /* 2026-09-21 准备式施法（官方 PHB'14）——三类公式，用职业条目的 `prepared` 标记区分：
         · 'cha-half'（圣武士）：可准备数 = 魅力调整值 + ⌊等级/2⌋（至少 1）；L1 无法术位、L2 起才有准备列表
         · 'wis-full'（德鲁伊）：可准备数 = 感知调整值 + **等级**（至少 1）；L1 就有法术位
         · 'int-full'（法师，2026-09-21 法师扫荡）：可准备数 = **智力调整值 + 等级**（至少 1）；L1 就有法术位
         ⇒ 本条升级要补的数量 = 准备上限的**增量**（cha-half 每两级 +1；wis-full/int-full 每级 +1）；
           首次进入有法术位的等级 = 一次性把上限填满。 */
      const prepMode = (c && c.prepared) || null;
      // 公式收口到 data.js 的 OD.preparedCap（唯一真源；聊天升级的 autoLearn 读同一份）
      const prepCap = lv => OD.preparedCap(c, p, lv);
      const need = (() => {
        if (!sp) return 0;
        if (prepMode) {
          const lv = Math.max(1, nextClsLv);
          if (isNewClass) return prepCap(lv);
          if (catchup) return Math.max(0, prepCap(20) - countClassSrc(p, curId));
          // 圣武士 L1 没有法术位 → 首次（升到 2 级）一次性填满
          if (prepMode === 'cha-half' && nextClsLv <= 2) return prepCap(2);
          return Math.max(0, prepCap(lv) - prepCap(lv - 1));
        }
        if (!tbl) return sp.gainPerLevel || 1;
        if (isNewClass) return tbl.known[0] || 2;
        if (catchup) {
          const cnt = countClassSrc(p, curId);
          return cnt <= (tbl.known[19] || 15) ? Math.max(0, (tbl.known[19] || 15) - cnt) : (sp.gainPerLevel || 1);
        }
        return Math.max(0, (tbl.known[nextClsLv - 1] || 0) - (tbl.known[nextClsLv - 2] || 0));
      })();
      const canLearn = !!sp && maxR > 0;
      const learned = allLearned(p);   // 2026-08-23 修：此前在 cantripLv 之后声明——TDZ 引用（施法者升 Lv4 弹层崩溃，无确认按钮/专长区）
      // 戏法 +1：表职业按 cantrips 曲线（邪术师 L4/L10 各 +1）；无表职业维持 Lv4 固定。无未学戏法时跳过
      // （作弊码全学后不卡升级——2026-08-22 用户）；2026-08-24：兼职开新职业排除（新职业 1 级 = 创建级已选）
      const cantripDelta = tbl ? (isNewClass ? 0 : Math.max(0, (tbl.cantrips[nextClsLv - 1] || 0) - (tbl.cantrips[nextClsLv - 2] || 0))) : 0;
      const cantripLv = canLearn && !isNewClass && sp.pickCantrips > 0 &&
        (tbl ? cantripDelta > 0 : next === 4) &&
        (sp.cantrips || []).some(o => !learned.includes(o.id));
      // 2026-08-24 兼职新职业 1 级 = 创建级：多选 pickCantrips 个戏法（有限法术定稿「创建时只选戏法+1环」）——
      // 用户拍板：兼职选择后要点该职业 1 级要学的技能/法术，不直接结算
      const newCantripList = isNewClass && sp ? (sp.cantrips || []).filter(o => !learned.includes(o.id)) : [];
      const cantripNeed = isNewClass && sp ? Math.min(sp.pickCantrips || 0, newCantripList.length) : 0;
      /* 2026-09-07 邪术师扫荡——魔契恩泽（L3 本职）/ 玄奥秘法（L11/13/15/17 本职）/ 替换已知法术 的判定与选择池；
         兼职邪术师按本职等级同样触发；补选模式（L20）允许补齐漏选的秘法环/恩泽 */
      const boonCantripPool = (() => {   // 书之魔契：跨 8 职业戏法池 union（去重，排除已学）
        const seen = {}, out = [];
        for (const cid2 in OD.SPELLS) {
          const sp2 = OD.SPELLS[cid2]; if (!sp2 || !sp2.cantrips) continue;
          sp2.cantrips.forEach(o => { if (!seen[o.id] && !learned.includes(o.id)) { seen[o.id] = 1; out.push(o); } });
        }
        return out;
      })();
      const boonBattlePool = boonCantripPool.filter(o => !!OD.SKILLS[o.id]);     // 战斗戏法（可进战斗使用）
      const boonNarrPool = boonCantripPool.filter(o => !OD.SKILLS[o.id]);       // 叙事戏法（仅叙事/DM 判定）
      const needBoon = curId === 'warlock' && !isNewClass && nextClsLv >= 3 && !p.pactBoon &&
        !!(OD.PACT_BOONS && OD.PACT_BOONS.length);
      const arcLvToRing = { 11: 6, 13: 7, 15: 8, 17: 9 };
      let arcRing = arcLvToRing[nextClsLv] || 0;
      if (catchup && curId === 'warlock' && !arcRing) {   // 补选：取第一个未选的秘法环
        for (const lv of [11, 13, 15, 17]) { if (!(p.arcana && p.arcana[arcLvToRing[lv]])) { arcRing = arcLvToRing[lv]; break; } }
      }
      const needArcanum = curId === 'warlock' && arcRing > 0 && !(p.arcana && p.arcana[arcRing]) &&
        !!(sp && sp['level' + arcRing] && sp['level' + arcRing].length);
      /* 专精（官方三个职业，**每次项数不同** → 表项形状 `{ lv: [...], per: n }`；表在 `OD.EXPERTISE_LEVELS`）：
         吟游诗人 L3/L10 各 2、游荡者 L1/L6 各 2、游侠 L1 各 1（TCE 熟练探险家·精明）。
         ⚠ 2026-09-21 泛化：原先写死 `curId === 'bard'` → **游荡者/游侠都拿不到**（机制早已存在）。
         ⚠ 判定改用「**应得 vs 已得**」：`expDue = 已越过的授予等级数 × per`。
           这样 L1 授予的那次（盗贼/游侠，建团时拿不到）会在**下一级升级时自动补上**，
           不需要动 `editor.js`（原先只有"兼职开 1 级"能拿到，是个真缺口）。
         池 = 已熟练但尚未专精的技能；补选模式（catchup）同样允许补齐。 */
      const expDef = (OD.EXPERTISE_LEVELS && OD.EXPERTISE_LEVELS[curId]) || null;
      const expLvs = expDef ? (expDef.lv || []) : null;
      const expPer = expDef ? (expDef.per || 0) : 0;
      const expPicked = (p.expertise || []).length;
      const expDue = expLvs ? expLvs.filter(lv => lv <= nextClsLv).length * expPer : 0;   // 到本级为止"应得"的总数
      const expPool = (p.skills || []).filter(s => !(p.expertise || []).includes(s));
      const expNeed = Math.min(expPer, expPool.length);
      const needExpertise = !!expLvs && expNeed > 0 && expPicked < expDue;
      /* 战斗风格（2026-09-21 P1；数据源 = 5eTools 可选职业特性 CSV 的 13 条）——
         官方获得等级：**战士 L1 / 圣武士 L2 / 游侠 L2**（`OD.FIGHTING_STYLE_LEVEL`）。
         可选列表 = `OD.fightingStylesFor(curId)`（按 CSV 的 classes 列过滤：战士 11 / 圣武士 7 / 游侠 7）。
         ⚠ 战士在 **L1** 就要选 = **建团时**获得，升级弹层不会在建团那一刻触发；
           与专精同一处理：用「**应得 vs 已得**」判定 ⇒ 下一级升级时自动补出来。
         子选：`superior-technique` 要选 1 个战技；`druidic-warrior`/`blessed-warrior` 要选 2 个跨职业戏法。 */
      const fsLv = (OD.FIGHTING_STYLE_LEVEL || {})[curId] || 0;
      const fsPoolIds = OD.fightingStylesFor(curId);
      const fsDefs = fsPoolIds.map(id => (OD.FIGHTING_STYLES || []).find(s => s.id === id)).filter(Boolean);
      const fsPicked = (p.fightingStyles || []).length;
      const fsDue = (fsLv > 0 && fsLv <= nextClsLv) ? 1 : 0;
      const needFightingStyle = fsDue > fsPicked && fsDefs.length > 0;
      const pickedStyleDef = selFightingStyle ? (OD.FIGHTING_STYLES || []).find(s => s.id === selFightingStyle) : null;
      const styleMech = (pickedStyleDef && pickedStyleDef.mech) || {};
      // 子选①：卓越技巧 → 从战技表选 1 个（复用「战技专家」那套 OD.MANEUVERS）
      const styleManeuverNeed = styleMech.maneuverPick || 0;
      const needStyleManeuver = needFightingStyle && styleManeuverNeed > 0;
      // 子选②：德鲁伊教战士 / 受祝福的勇士 → 从 druid / cleric 戏法池选 2 个
      const styleCantripNeed = styleMech.cantripCount || 0;
      const styleCantripPool = styleCantripNeed
        ? (((OD.SPELLS || {})[styleMech.cantripsFrom] || {}).cantrips || []).filter(o => !(p.spells && p.spells.cantrips || []).includes(o.id))
        : [];
      const needStyleCantrips = needFightingStyle && styleCantripNeed > 0;
      /* 超魔法（2026-09-21 P2 术士；数据源 = CSV「超魔法」10 条 = 2024/XPHB 语义）——
         官方 L3 选 **2** 项、L10 再 1 项、L17 再 1 项（累计 2/3/4，表 `OD.METAMAGIC_LEVELS`）。
         与专精/战斗风格同一「**应得 vs 已得**」口径 ⇒ 建团时（L3）拿不到的那次会在下一级升级自动补出。 */
      const mmDue = curId === 'sorcerer' ? OD.metamagicDue(nextClsLv) : 0;
      const mmPicked = OD.metamagicOf(p).length;
      const mmPool = (OD.METAMAGIC || []).filter(m => OD.metamagicOf(p).indexOf(m.id) === -1);
      const mmNeed = Math.min(Math.max(0, mmDue - mmPicked), mmPool.length);
      const needMetamagic = mmNeed > 0;
      /* 魔能祈唤（2026-09-21 P3，邪术师；数据源 = CSV「魔能祈唤」**59 条**）——
         发放曲线 = 官方职业表列 `spellTable.invocations`（L2 起 2 项 → L5 3 → L9 5 → L13 6 → L15 7 → L18 8），
         与专精/战斗风格/超魔法同一「**应得 vs 已得**」口径（建团时拿不到的那次会在下一级升级自动补）。
         可选池 = `OD.invocationsFor(p)`（已按「职业等级 + 契约恩泽 + 前置：已知魔能爆/脆弱诅咒/伤害戏法、
         已选饥渴魔刃」过滤，**唯一真源**）；官方"可多次选择"的 4 条标了 `multi`，已选后仍在池里。 */
      const invDue = curId === 'warlock' ? OD.invocationsDue(nextClsLv) : 0;
      const invPicked = OD.invocationsOf(p).length;
      // ⚠ 池必须按**本次升级后的**职业等级过滤（传 nextClsLv）——用当前等级会把本级刚解锁的条目挡掉
      const invPool = OD.invocationsFor(p, nextClsLv).map(id => (OD.INVOCATIONS || []).find(d => d.id === id)).filter(Boolean);
      const invNeed = Math.min(Math.max(0, invDue - invPicked), invPool.length);
      const needInvocation = invNeed > 0;
      /* 四象宗法门（2026-09-22 P4，武僧子职业 `four-elements`；数据源 = CSV「法门」**17 条**）——
         官方 L3 选 **1** 项、L6/L11/L17 各再 1 项（累计 1/2/3/4，表 `OD.ELEMENTS_LEVELS`），
         与专精/战斗风格/超魔法/祈唤同一「**应得 vs 已得**」口径。
         ⚠ 子职业是在 **L3 同一级**选的：此刻 `p.subclass` 还没写进角色 ⇒ 必须连 `selSubclass` 一起判，
           否则"这次升级刚选四象宗"的人会被判成"还不是四象宗"，法门面板永不出现。 */
      const elIsFour = curId === 'monk' && (p.subclass === 'four-elements' || selSubclass === 'four-elements' ||
        !!(p.subclasses && p.subclasses.monk === 'four-elements'));
      const elDue = elIsFour ? OD.elementsDue(nextClsLv) : 0;
      const elPicked = OD.elementsOf(p).length;
      // ⚠ 池同样按**本次升级后的**职业等级过滤（传 nextClsLv）
      const elPool = elIsFour
        ? OD.elementsFor(p, nextClsLv).map(id => (OD.ELEMENTAL_DISCIPLINES || []).find(d => d.id === id)).filter(Boolean)
        : [];
      const elNeed = Math.min(Math.max(0, elDue - elPicked), elPool.length);
      const needElements = elNeed > 0;
      /* 符文骑士符文（2026-09-22 P6，战士子职业 `rune-knight`；数据源 = CSV「符文骑士符文」6 条 + 官方 TCE 全文）——
         官方 L3 学 **2** 个、L7/L10/L15 各再 1 个（累计 2/3/4/5，表 `OD.RUNE_LEVELS`）。
         ⚠ 与四象宗同坑：子职业可能在**本次升级**才选（`selSubclass`），此刻 `p.subclass` 还没写。 */
      const rkIsRune = curId === 'fighter' && (p.subclass === 'rune-knight' || selSubclass === 'rune-knight' ||
        !!(p.subclasses && p.subclasses.fighter === 'rune-knight'));
      const rkDue = rkIsRune ? OD.runesDue(nextClsLv) : 0;
      const rkPicked = OD.runesOf(p).length;
      // 池按**本次升级后**的战士等级过滤（山丘/风暴符文需 L7）
      const rkPool = rkIsRune ? OD.runesFor(p, nextClsLv) : [];
      const rkNeed = Math.min(Math.max(0, rkDue - rkPicked), rkPool.length);
      const needRunes = rkNeed > 0;
      /* 奥术射击（2026-09-22 P6，战士子职业 `arcane-archer`；数据源 = CSV「奥术射击」16 行 → **8 条**去重合并）——
         官方 L3 学 **2** 项、L7/L10/L15/L18 各再 1 项（累计 2/3/4/5/6，表 `OD.ARCANE_SHOT_LEVELS`）；
         选项无等级门槛（8 条任选），只有"数量"门槛。 */
      const aaIsArcher = curId === 'fighter' && (p.subclass === 'arcane-archer' || selSubclass === 'arcane-archer' ||
        !!(p.subclasses && p.subclasses.fighter === 'arcane-archer'));
      const aaDue = aaIsArcher ? OD.arcaneShotsDue(nextClsLv) : 0;
      const aaPicked = OD.shotsOf(p).length;
      const aaPool = aaIsArcher ? OD.shotsFor(p) : [];
      const aaNeed = Math.min(Math.max(0, aaDue - aaPicked), aaPool.length);
      const needShots = aaNeed > 0;
      /* 法术精通（2026-09-21 法师 L18，官方）：从法术书选 **1 个 1 环 + 1 个 2 环**法师法术——
         此后只要它们已准备，便可**随意施展其最低环阶版本且不消耗法术位**（升环施放照常扣位）。
         池 = 已学会的该环法术（官方法术书；原型 `p.spells` 就是可施放池）。选择状态是**按环分槽**的。 */
      const spellPoolAt = r => (((p.spells || {})['level' + r]) || []).map(id => {
        const o = findAnySpell(id); return { id, name: (o && o.name) || id };
      });
      const mastPool = { 1: spellPoolAt(1), 2: spellPoolAt(2) };
      const needMastery = curId === 'wizard' && (nextClsLv === 18 || (catchup && !p.spellMastery)) &&
        mastPool[1].length > 0 && mastPool[2].length > 0 && !p.spellMastery;
      /* 招牌法术（2026-09-21 法师 L20，官方）：从法术书选 **2 个 3 环**法师法术——
         永远视为已准备、**不计入准备法术数量**，且各可**免费施展一次 3 环版本**（短休/长休恢复）。 */
      const sigPool = spellPoolAt(3);
      const needSignature = curId === 'wizard' && (nextClsLv === 20 || (catchup && !(p.signatureSpells || []).length)) &&
        sigPool.length >= 2 && (p.signatureSpells || []).length === 0;
      // 替换（2026-09-10 用户：左侧下拉 = 已学会 + 已选）：
      //   ① 本次已选（cur:true——换掉它 = 改选本次要学的）
      //   ② 已学会法术（cur:false——真正替换旧已知法术：从法术书移除；extraSpellIds 授予/白送记账不可替换）
      //   新 = 池内未学（可学环级内、排除已点选）；补选模式不弹
      const replaceOldPool = (() => {
        const out = selSpells.map(s => {
          const o = findAnySpell(s.id);
          return { id: s.id, name: (o && o.name) || s.id, ring: s.ring, cur: true };
        });
        const ex = new Set(p.extraSpellIds || []);
        for (let r = 1; r <= 9; r++) {
          ((p.spells && p.spells['level' + r]) || []).forEach(id => {
            if (ex.has(id) || out.some(x => x.id === id)) return;
            const o = findAnySpell(id);
            out.push({ id, name: (o && o.name) || id, ring: r, cur: false });
          });
        }
        return out;
      })();
      const replaceNewPool = (() => {
        const out = [];
        if (!sp) return out;
        const picked = new Set(selSpells.map(x => x.id));
        for (let r2 = 1; r2 <= maxR && r2 <= 9; r2++) {
          (sp['level' + r2] || []).forEach(o => {
            if (!learned.includes(o.id) && !picked.has(o.id) && o.id !== repFrom) out.push({ id: o.id, name: o.name, ring: r2 });
          });
        }
        return out;
      })();
      const needReplace = !isNewClass && !catchup && !!sp && maxR > 0 && !isNewClass &&
        replaceOldPool.length > 0 && replaceNewPool.length > 0;
      // 2026-09-10 替换戏法（独立名额，用户拍板）：旧 = 已学戏法 + 本次已选（selCantrip/selCantrips）；
      //   排除 extraSpellIds（书之魔契/魔法学徒白送的戏法不可换）；新 = 职业戏法表内未学（无环级）
      const cantripOldPool = (() => {
        const out = [];
        const ex = new Set(p.extraSpellIds || []);
        ((p.spells && p.spells.cantrips) || []).forEach(id => {
          if (ex.has(id)) return;
          const o = findAnySpell(id);
          out.push({ id, name: (o && o.name) || id, cur: false });
        });
        [].concat(selCantrip ? [selCantrip] : [], selCantrips || []).forEach(id => {
          if (out.some(x => x.id === id)) return;
          const o = findAnySpell(id);
          out.push({ id, name: (o && o.name) || id, cur: true });
        });
        return out;
      })();
      const cantripNewPool = (() => {
        if (!sp || !sp.cantrips) return [];
        const picked = new Set([].concat(selCantrip ? [selCantrip] : [], selCantrips || []));
        return sp.cantrips.filter(o => !learned.includes(o.id) && !picked.has(o.id) && o.id !== repFromC)
          .map(o => ({ id: o.id, name: o.name }));
      })();
      const needReplaceC = !isNewClass && !catchup && !!sp && (sp.cantrips || []).length > 0 &&
        cantripOldPool.length > 0 && cantripNewPool.length > 0;
      // 已学戏法展示（2026-08-24 用户：升级后"魔能爆没了"——戏法不在升级习得列表，展示确认仍在）
      const knownCantrips = canLearn && (sp.cantrips || []).length
        ? (sp.cantrips || []).filter(o => learned.includes(o.id)).map(o => esc(o.name)).join('、') : '';
      // 可学环级法术（小方块网格，每组一个分组标题；点击方块 → 选中 + 右面板详情）
      /* 2026-09-22：池抽成 `learnPool`（**唯一真源**）——HTML 渲染与下面的「⚡ 自动补全」共用同一份，
         别再各写一遍（本项目反复吃"两本账"的亏）。
         2026-09-21 修：环级列表由硬编码 `[1..6]` 放开到 **1-9**——
           2026-09-21「放开法术位」后满施法者 L13+ 有 7/8/9 环位（maxR 可达 9），
           原写死 6 会导致**7-9 环法术在升级面板里根本列不出来**（`availNeed` 少算 → 校验也算错）。 */
      const learnPool = [];
      if (canLearn) for (let r = 1; r <= 9; r++) {
        if (r > maxR) continue;
        (sp['level' + r] || []).forEach(o => { if (!learned.includes(o.id)) learnPool.push({ id: o.id, name: o.name, ring: r }); });
      }
      const availNeed = learnPool.length;
      const ringsHtml = canLearn ? [1, 2, 3, 4, 5, 6, 7, 8, 9].map(ring => {
        const list = learnPool.filter(o => o.ring === ring);
        if (!list.length) return '';
        return '<div class="listhead" style="margin-top:6px">' + ring + ' 环（未学 ' + list.length + ' 个）</div>' +
          '<div class="sq-grid spell-grid">' + list.map(o => {
            const on = selSpells.some(x => x.id === o.id);
            return '<div class="sq-cell spell-cell' + (on ? ' on' : '') + '" data-spell="' + o.id + '" data-ring="' + ring + '">' +
              '<span class="sp-name">' + esc(o.name) + '</span>' + (on ? '<span class="sq-count">✓</span>' : '') + '</div>';
          }).join('') + '</div>';
      }).join('') : '';
      // 2026-09-16 用户⑭：**已选（含待学）法术全部陈列**——原来右侧只显示"最后点的那个"，
      // 玩家回头看不到自己这一级都选了什么。用原生 <details> 做折叠（默认收起、点击展开，零 JS 状态）。
      const cartHtml = (selSpells && selSpells.length)
        ? '<details class="spell-cart"><summary>📖 已选法术（' + selSpells.length +
          (need ? ' / ' + need : '') + '）· 点击展开看全部详情</summary>' +
          selSpells.map(s => {
            const o = findAnySpell(s.id);
            return o ? '<div class="cart-item"><div class="cart-head">' + esc(o.name) +
              ' <span style="color:var(--text-dim)">' + (s.ring || 0) + ' 环</span></div>' +
              spellDetailHtml(o) + '</div>' : '';
          }).join('') + '</details>'
        : '';
      const detailHtml = cartHtml + (detailSpell
        ? spellDetailHtml(detailSpell)
        : '<div class="sd-empty">👆 点击左侧法术方块<br>查看描述并选择习得</div>');
      const cantripsHtml = cantripLv
        ? sp.cantrips.filter(o => !learned.includes(o.id)).map(o => {
          const on = selCantrip === o.id;
          return '<div class="sq-cell spell-cell' + (on ? ' on' : '') + '" data-cantrip="' + o.id + '">' +
            '<span class="sp-name">' + esc(o.name) + '</span>' + (on ? '<span class="sq-count">✓</span>' : '') + '</div>';
        }).join('') : '';
      const newCantripsHtml = cantripNeed > 0
        ? newCantripList.map(o => {
          const on = selCantrips.includes(o.id);
          return '<div class="sq-cell spell-cell' + (on ? ' on' : '') + '" data-newcantrip="' + o.id + '">' +
            '<span class="sp-name">' + esc(o.name) + '</span>' + (on ? '<span class="sq-count">✓</span>' : '') + '</div>';
        }).join('') : '';
      body.innerHTML =
        // 2026-08-29 经验状态（累计制：达标即可升级，不扣 XP）
        '<div class="pvrow" style="font-size:12px;color:var(--text-sub)">✨ 经验 ' + ((OD.session.get() || {}).xp || 0) +
        (catchup ? ' / 已满级（补选模式）' : ' / 升级需 ' + (OD.XP_TABLE[(p.level || 1) + 1] != null ? OD.XP_TABLE[(p.level || 1) + 1] : '—') + '（已达标 ✓）') + '</div>' +
        '<div class="pvtext" style="margin-bottom:8px">' + esc(p.name) + ' 将从 <b>Lv' + (p.level || 1) + '</b> 升至 <b>Lv' + next + '</b>' +
        (isNewClass
          ? '（<b>开启新职业：' + (c ? c.name : curCls) + ' Lv1</b>——本次升级用于兼职，主职业不再 +1）'
          : '（' + (c ? c.name : '') + ' Lv' + (curEntry.level || 1) + ' → ' + nextClsLv + '）') +
        (catchup ? '　<span style="color:var(--danger)">已达等级上限 Lv20（补选模式）</span>' : '') + '</div>' +
        // 兼职标签（2026-08-24）：多职业切换本次升级目标 + 添加职业按钮
        ((p.classes || []).length > 1 ? '<div class="listhead">升级职业（兼职）</div><div class="feat-list" style="flex-direction:row">' +
          p.classes.map(x => {
            const xid = OD.clsId(x.cls);
            const xn = (OD.CLASSES.find(k => k.id === xid) || {}).name || x.cls;
            return '<div class="feat-row' + (xid === curId ? ' on' : '') + '" data-curcls="' + xid + '">' +
              '<span class="feat-name">' + esc(xn) + ' Lv' + x.level + ' → ' + (x.level + 1) + '</span></div>';
          }).join('') + '</div>' : '') +
        ((p.level || 1) >= 2 && next <= 20 && (p.classes || []).length < 20 && !isNewClass
          ? '<div class="ia-drop" style="justify-content:flex-start;margin-top:4px"><button class="pvbtn" id="addClsBtn">➕ 添加职业（兼职）</button></div>' : '') +   // isNewClass：本次升级已用于兼职（2026-08-24）
        (feats.length ? '<div class="listhead">新职业特性</div>' +
          feats.map(f => '<div class="pvrow">✦ <b>' + esc(f.n) + '</b>——' + esc(f.d) + '</div>').join('') : '') +
        (slots && Object.keys(slots).length ? '<div class="listhead">法术位（升级回满）</div><div class="pvrow">' +
          Object.keys(slots).map(l => l + ' 环 ×' + slots[l]).join(' · ') + '</div>' : '') +
        ((canLearn && (availNeed > 0 || cantripNeed > 0) && (need > 0 || !tbl)) || cantripLv ? '<div class="listhead">' +
          (isNewClass ? '习得法术（' + (c ? c.name : '') + ' Lv1 · 必选 ' + Math.min(need, availNeed) + ' 个）' : '习得法术（必选 ' + Math.min(need, availNeed) + ' 个，可学环级 ≤ ' + maxR + ' 环）') + '</div>' +
          (knownCantrips ? '<div class="pvrow" style="color:var(--text-sub);font-size:11px">已学戏法：' + knownCantrips + '</div>' : '') +
          '<div class="spell-pick"><div class="spell-pick-left">' +
          (cantripNeed > 0 ? '<div class="listhead" style="margin-top:6px">戏法（新职业 · 选 ' + cantripNeed + ' 个）</div>' +
            '<div class="sq-grid spell-grid">' + newCantripsHtml + '</div>' : '') +
          ringsHtml +
          (cantripLv ? '<div class="listhead" style="margin-top:6px">戏法 +1（Lv4，选择一道新戏法）</div>' +
            '<div class="sq-grid spell-grid">' + cantripsHtml + '</div>' : '') +
          '</div><div class="spell-detail">' + detailHtml + '</div></div>' : '') +
        (canLearn && availNeed === 0 && !cantripLv && !cantripNeed
          ? '<div class="pvrow" style="color:var(--text-dim);font-size:11px">⚠ 本次升级无新法术可学（' + (c ? c.name : '') +
            ' 法术库仅收录至 ' + maxR + ' 环，数据待补充）——已学戏法不受影响，确认升级即可。</div>' : '') +
        // 2026-09-07 表职业平台级（官方该等级已知法术不增，如邪术师 L10）：不弹选法网格，仅提示
        (canLearn && tbl && need === 0 && availNeed > 0 && !cantripLv && !cantripNeed
          ? '<div class="pvrow" style="color:var(--text-dim);font-size:11px">📖 按官方职业表，' + (c ? c.name : '') +
            ' 本等级不习得新法术（已知法术已达平台级）——池中未学的法术留待后续等级习得，确认升级即可。</div>' : '') +
        (needSub ? '<div class="listhead">子职业（' + (c ? c.name : '') + ' · ' + subLv + ' 级选择）</div>' +
          '<div class="feat-list">' + OD.SUBCLASSES[subKey].map(sub => {
            const on = selSubclass === sub.id;
            return '<div class="feat-row' + (on ? ' on' : '') + '" data-subclass="' + sub.id + '">' +
              '<span class="feat-name">' + esc(sub.name) + '</span>' +
              '<span class="feat-sub">' + esc(sub.d) + '</span></div>';
          }).join('') + '</div>' : '') +
        /* 2026-09-07 魔契恩泽（邪术师 L3 四选一）：四行单选；书展开跨职业戏法选 3、刃展开武器形制选 1 */
        (needBoon ? '<div class="listhead">魔契恩泽（邪术师 3 级四选一）</div>' +
          '<div class="feat-list">' + (OD.PACT_BOONS || []).map(bn => {
            const on = selBoon === bn.id;
            return '<div class="feat-row' + (on ? ' on' : '') + '" data-pactboon="' + bn.id + '">' +
              '<span class="feat-name">' + esc(bn.name) + '</span>' +
              '<span class="feat-sub">' + esc(bn.d) + '</span></div>';
          }).join('') + '</div>' +
          (selBoon === 'tome'
            ? '<div class="listhead" style="margin-top:6px">📖 影之书 · 选 3 个任意职业戏法（已选 ' + selBoonPicks.cantrips.length + '/3，不计已知戏法数）</div>' +
              (boonBattlePool.length
                ? '<div class="listhead" style="margin:4px 0 2px;font-size:11px;color:#5cb85c">⚔ 战斗戏法（可进战斗使用）</div>' +
                  '<div class="sq-grid spell-grid">' + boonBattlePool.map(o => {
                    const on = selBoonPicks.cantrips.includes(o.id);
                    return '<div class="sq-cell spell-cell' + (on ? ' on' : '') + '" data-boon-cantrip="' + o.id + '">' +
                      '<span class="sp-name">' + esc(o.name) + '</span>' + (on ? '<span class="sq-count">✓</span>' : '') + '</div>';
                  }).join('') + '</div>' : '') +
              (boonNarrPool.length
                ? '<div class="listhead" style="margin:4px 0 2px;font-size:11px;color:var(--text-dim)">📜 叙事戏法（仅叙事 · 效果由 DM 判定）</div>' +
                  '<div class="sq-grid spell-grid">' + boonNarrPool.map(o => {
                    const on = selBoonPicks.cantrips.includes(o.id);
                    return '<div class="sq-cell spell-cell' + (on ? ' on' : '') + '" data-boon-cantrip="' + o.id + '">' +
                      '<span class="sp-name">' + esc(o.name) + '</span>' + (on ? '<span class="sq-count">✓</span>' : '') + '</div>';
                  }).join('') + '</div>' : '')
            : selBoon === 'blade'
              ? '<div class="pvrow" style="color:var(--text-dim);font-size:11px">⚔ 战斗中用 1 个动作从空手召唤契约武器（技能条「召唤契约武器」→ 每次召唤选形制：剑/巨剑等）——熟练自动 · 视为魔法武器，伤害骰即时生效。</div>'
              : selBoon === 'talisman'
                ? '<div class="pvrow" style="color:var(--text-dim);font-size:11px">🛡 属性检定失败自动追加 1d4——每日 ' + profBonus(p.level || 1) + ' 次（长休恢复）。</div>'
                : selBoon === 'chain'
                  ? '<div class="pvrow" style="color:var(--text-dim);font-size:11px">🐈 习得「获得魔宠」（不计已知法术）· 施放免费（魔法动作）· 特殊形态 7 种解锁（小魔鬼/伪龙/骷髅/史拉蟾蝌蚪/求索斯芬克斯/小仙灵/毒蛇；小恶魔待数据）。</div>'
                  : '') + '' : '') +
        /* 专精（官方两职业各两次 · 「选 2 项已熟练技能，其检定加值翻倍」；等级表见 OD.EXPERTISE_LEVELS） */
        (needExpertise ? '<div class="listhead">✦ 专精（' + ((c && c.name) || '本职') + ' Lv' + nextClsLv + ' · 选 ' + expNeed + ' 项已熟练技能——其属性检定使用双倍熟练加值）</div>' +
          '<div class="feat-list">' + expPool.map(sk => {
            const on = selExpertise.includes(sk);
            return '<div class="feat-row' + (on ? ' on' : '') + '" data-expertise="' + esc(sk) + '">' +
              '<span class="feat-name">' + esc(sk) + '</span>' +
              '<span class="feat-sub">' + esc({ str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' }[OD.SKILL_TABLE[sk]] || '') +
              ' · 专精后加值 ' + (OD.mod((p.attributes || {})[OD.SKILL_TABLE[sk]] != null ? p.attributes[OD.SKILL_TABLE[sk]] : 10) + profBonus(p.level || 1) * 2) +
              '（原 ' + (OD.mod((p.attributes || {})[OD.SKILL_TABLE[sk]] != null ? p.attributes[OD.SKILL_TABLE[sk]] : 10) + profBonus(p.level || 1)) + '）</span></div>';
          }).join('') + '</div>' : '') +
        /* 战斗风格（2026-09-21 P1 · 13 条，按职业过滤；含两条子选） */
        (needFightingStyle ? '<div class="listhead">⚔ 战斗风格（' + ((c && c.name) || '本职') + ' Lv' + nextClsLv +
            ' · 选 1 项——本职业可选 ' + fsDefs.length + ' 种）</div>' +
          '<div class="feat-list">' + fsDefs.map(st =>
            '<div class="feat-row' + (selFightingStyle === st.id ? ' on' : '') + '" data-fstyle="' + st.id + '">' +
            '<span class="feat-name">' + esc(st.name) + '</span>' +
            '<div class="ma-desc">' + esc(st.desc) + '</div></div>').join('') + '</div>' +
          // 子选①：卓越技巧 → 选 1 个战技
          (needStyleManeuver ? '<div class="listhead" style="margin-top:6px">卓越技巧 · 选 ' + styleManeuverNeed + ' 个战技（附赠 1 粒 d6 卓越骰，短休/长休恢复）</div>' +
            '<div class="feat-list">' + Object.values(OD.MANEUVERS || {}).map(m =>
              '<div class="feat-row' + (selStyleManeuvers.includes(m.id) ? ' on' : '') +
              '" data-styleman="' + m.id + '">' +
              '<span class="feat-name">' + esc(m.name) + '</span><div class="ma-desc">' + esc(m.desc) + '</div></div>').join('') +
            '</div>' : '') +
          // 子选②：跨职业戏法（德鲁伊教战士 / 受祝福的勇士）
          (needStyleCantrips ? '<div class="listhead" style="margin-top:6px">' + esc(pickedStyleDef.name) + ' · 选 ' +
            styleCantripNeed + ' 个' + (styleMech.cantripsFrom === 'druid' ? '德鲁伊' : '牧师') + '戏法</div>' +
            '<div class="feat-list">' + styleCantripPool.map(o =>
              '<div class="feat-row' + (selStyleCantrips.includes(o.id) ? ' on' : '') +
              '" data-stylecantrip="' + o.id + '"><span class="feat-name">' + esc(o.name) + '</span></div>').join('') +
            '</div><div class="pvrow" style="color:var(--text-sub);font-size:11px">已选 ' + selStyleCantrips.length +
            '/' + styleCantripNeed + '（不占你的已知戏法数）</div>' : '') : '') +
        /* 超魔法（2026-09-21 P2 术士 · 10 条官方选项；L3 选 2 / L10 +1 / L17 +1） */
        (needMetamagic ? '<div class="listhead">✨ 超魔法（术士 Lv' + nextClsLv + ' · 本次选 ' + mmNeed +
            ' 项——累计已得 ' + mmPicked + '/' + mmDue + '）</div>' +
          '<div class="feat-list">' + mmPool.map(m =>
            '<div class="feat-row' + (selMetamagic.indexOf(m.id) !== -1 ? ' on' : '') + '" data-metamagic="' + m.id + '">' +
            '<span class="feat-name">' + esc(m.name) + '　<span class="eq-ac">' + m.cost + ' 术法点</span></span>' +
            '<div class="ma-desc">' + esc(m.desc) + '</div></div>').join('') + '</div>' : '') +
        /* 魔能祈唤（2026-09-21 P3 邪术师 · 59 条全量，按等级/契约恩泽/前置过滤后的池） */
        (needInvocation ? '<div class="listhead">🌀 魔能祈唤（邪术师 Lv' + nextClsLv + ' · 本次选 ' + invNeed +
            ' 项——累计已得 ' + invPicked + '/' + invDue + '，当前可选 ' + invPool.length + ' 条）</div>' +
          '<div class="feat-list">' + invPool.map(d =>
            '<div class="feat-row' + (selInvocations.indexOf(d.id) !== -1 ? ' on' : '') + '" data-invocation="' + d.id + '">' +
            '<span class="feat-name">' + esc(d.name) + '　<span class="eq-ac">' + esc(d.en) + '</span>' +
            (d.todo ? '　<span class="eq-ac" style="color:#d9a441">暂缓</span>' : '') + '</span>' +
            '<div class="ma-desc">' + esc(d.desc) + '</div></div>').join('') + '</div>' : '') +
        /* 四象宗法门（2026-09-22 P4 武僧 · 17 条，按武僧等级过滤后的池） */
        (needElements ? '<div class="listhead">🌀 四象宗法门（武僧 Lv' + nextClsLv + ' · 本次选 ' + elNeed +
            ' 项——累计已得 ' + elPicked + '/' + elDue + '，当前可选 ' + elPool.length + ' 条）</div>' +
          '<div class="feat-list">' + elPool.map(d =>
            '<div class="feat-row' + (selElements.indexOf(d.id) !== -1 ? ' on' : '') + '" data-element="' + d.id + '">' +
            '<span class="feat-name">' + esc(d.name) + '　<span class="eq-ac">' + esc(d.en) +
            (d.ki ? ' · ' + d.ki + ' 点气' : '') + '</span>' +
            (d.todo ? '　<span class="eq-ac" style="color:#d9a441">暂缓</span>' : '') +
            (d.util ? '　<span class="eq-ac">叙事</span>' : '') + '</span>' +
            '<div class="ma-desc">' + esc(d.desc) + '</div></div>').join('') + '</div>' : '') +
        /* 符文骑士符文（2026-09-22 P6 战士 · 6 条，按战士等级过滤后的池） */
        (needRunes ? '<div class="listhead">🔯 符文骑士符文（战士 Lv' + nextClsLv + ' · 本次选 ' + rkNeed +
            ' 项——累计已得 ' + rkPicked + '/' + rkDue + '，当前可选 ' + rkPool.length + ' 条）</div>' +
          '<div class="feat-list">' + rkPool.map(d =>
            '<div class="feat-row' + (selRunes.indexOf(d.id) !== -1 ? ' on' : '') + '" data-rune="' + d.id + '">' +
            '<span class="feat-name">' + esc(d.name) + '　<span class="eq-ac">' + esc(d.en) + '</span>' +
            (d.mech ? '　<span class="eq-ac" style="color:#5cb85c">已实现</span>' : '　<span class="eq-ac" style="color:#d9a441">待实现</span>') +
            '</span><div class="ma-desc">' + esc(d.desc) + '</div></div>').join('') + '</div>' : '') +
        /* 奥术射击（2026-09-22 P6 战士·奥术弓手 · 8 条任选） */
        (needShots ? '<div class="listhead">🏹 奥术射击（战士 Lv' + nextClsLv + ' · 本次选 ' + aaNeed +
            ' 项——累计已得 ' + aaPicked + '/' + aaDue + '，当前可选 ' + aaPool.length + ' 条；每短休 2 次使用）</div>' +
          '<div class="feat-list">' + aaPool.map(d =>
            '<div class="feat-row' + (selShots.indexOf(d.id) !== -1 ? ' on' : '') + '" data-shot="' + d.id + '">' +
            '<span class="feat-name">' + esc(d.name) + '　<span class="eq-ac">' + esc(d.en) + ' · ' + esc(d.school) + '学派</span>' +
            (d.alt ? '　<span class="eq-ac">旧译：' + esc(d.alt) + '</span>' : '') +
            (d.todo ? '　<span class="eq-ac" style="color:#d9a441">待实现</span>' : '') + '</span>' +
            '<div class="ma-desc">' + esc(d.desc) + '</div></div>').join('') + '</div>' : '') +
        (needMastery ? '<div class="listhead">✦ 法术精通（法师 Lv' + nextClsLv + ' · 各选 1 个 1 环与 2 环法术——最低环阶版本可<b>免法术位</b>随意施展）</div>' +
          [1, 2].map(r => '<div class="listhead" style="font-size:11px;color:var(--text-dim)">　' + r + ' 环</div>' +
            '<div class="sq-grid spell-grid">' + mastPool[r].map(o => {
              const on = selMastery[r] === o.id;
              return '<div class="sq-cell spell-cell' + (on ? ' on' : '') + '" data-mastery="' + o.id + '" data-mastring="' + r + '">' +
                '<span class="sp-name">' + esc(o.name) + '</span>' + (on ? '<span class="sq-count">✓</span>' : '') + '</div>';
            }).join('') + '</div>').join('') : '') +
        /* 招牌法术（法师 L20 · 选 2 个 3 环 → 永远视为已准备、不计准备数、各免费放一次） */
        (needSignature ? '<div class="listhead">✦ 招牌法术（法师 Lv' + nextClsLv + ' · 选 2 个 3 环法术——永远视为已准备、不计入准备数，各可免费施展一次，短休/长休恢复）</div>' +
          '<div class="sq-grid spell-grid">' + sigPool.map(o => {
            const on = selSignature.includes(o.id);
            return '<div class="sq-cell spell-cell' + (on ? ' on' : '') + '" data-signature="' + o.id + '">' +
              '<span class="sp-name">' + esc(o.name) + '</span>' + (on ? '<span class="sq-count">✓</span>' : '') + '</div>';
          }).join('') + '</div>' : '') +
        /* 玄奥秘法（邪术师 L11/13/15/17）：该环官方池单选——每日 1 次、不耗契约位、不计已知上限 */
        (needArcanum ? '<div class="listhead">玄奥秘法（邪术师 Lv' + nextClsLv + ' · 选 1 个 ' + arcRing + ' 环法术——每日 1 次，不耗契约位）</div>' +
          '<div class="sq-grid spell-grid">' + (sp['level' + arcRing] || []).map(o => {
            const on = selArcanum === o.id;
            return '<div class="sq-cell spell-cell' + (on ? ' on' : '') + '" data-arcanum="' + o.id + '" data-arcring="' + arcRing + '">' +
              '<span class="sp-name">' + esc(o.name) + '</span>' +
              (OD.SKILLS[o.id] ? '<span class="sp-name" style="font-size:10px;color:#5cb85c">⚔</span>'
                : '<span class="sp-name" style="font-size:10px;color:var(--text-dim)">📜叙事</span>') +   // 2026-09-07：高环未战斗化显式标注
              (on ? '<span class="sq-count">✓</span>' : '') + '</div>';
          }).join('') + '</div>' : '') +
        /* 替换已知法术（可选 · 每次升本职可替换 1 个；旧 = 已学会 + 本次已选） */
        (needReplace ? '<div class="listhead">替换法术（可选：已学会 + 本次已选，可换成池内另一个）</div>' +
          '<div class="pvrow" style="gap:6px;align-items:center;flex-wrap:wrap">' +
          '<select id="repFromSel" style="max-width:200px"><option value="">选择要替换的…</option>' +
          replaceOldPool.map(o => '<option value="' + o.id + '"' + (repFrom === o.id ? ' selected' : '') + '>' + esc(o.name) + '（' + o.ring + ' 环' + (o.cur ? ' · 本次' : ' · 已学') + '）</option>').join('') +
          '</select><span style="color:var(--text-sub)">→</span><select id="repToSel" style="max-width:170px"><option value="">换成…</option>' +
          replaceNewPool.map(o => '<option value="' + o.ring + '|' + o.id + '"' + (repTo === o.id ? ' selected' : '') + '>' + esc(o.name) + '（' + o.ring + ' 环）</option>').join('') +
          '</select>' + (repFrom && repTo ? '　<span style="color:#5cb85c;font-size:11px">✓ 已配好：以新换旧</span>' : '') +
          '</div>' : '') +
        /* 2026-09-10 替换戏法（独立名额 · 可选）：旧 = 已学会 + 本次已选 */
        (needReplaceC ? '<div class="listhead">替换戏法（可选：已学会 + 本次已选，可换成职业戏法表内的另一个）</div>' +
          '<div class="pvrow" style="gap:6px;align-items:center;flex-wrap:wrap">' +
          '<select id="repFromCSel" style="max-width:200px"><option value="">选择要替换的戏法…</option>' +
          cantripOldPool.map(o => '<option value="' + o.id + '"' + (repFromC === o.id ? ' selected' : '') + '>' + esc(o.name) + (o.cur ? '（本次）' : '（已学）') + '</option>').join('') +
          '</select><span style="color:var(--text-sub)">→</span><select id="repToCSel" style="max-width:200px"><option value="">换成…</option>' +
          cantripNewPool.map(o => '<option value="' + o.id + '"' + (repToC === o.id ? ' selected' : '') + '>' + esc(o.name) + '</option>').join('') +
          '</select>' + (repFromC && repToC ? '　<span style="color:#5cb85c;font-size:11px">✓ 已配好：以新换旧</span>' : '') +
          '</div>' : '') +
        (isFeatLv ? '<div class="listhead">专长（' + next + ' 级，选择一项）</div>' +
          '<div class="feat-list">' + OD.FEATS.map(f => {
            const on = selFeat === f.id;
            return '<div class="feat-row' + (on ? ' on' : '') + '" data-feat="' + f.id + '">' +
              '<span class="feat-name">' + esc(f.name) + (f.pick ? ' <span class="feat-tag">▾ 需选择</span>' : '') + '</span>' +
              '<span class="feat-sub">' + esc(f.d) + '</span>' +
              '<div class="sq-tip"><div class="st-n">' + esc(f.name) + '</div>' +
              (f.attr ? '<div class="st-meta">属性：' + Object.keys(f.attr).map(k => (OD.ANAME[k] || k) + ' +' + f.attr[k]).join('、') + '</div>' : '') +
              '<div class="st-d">' + esc(f.d) + '</div></div></div>';
          }).join('') + '</div>' +
          (selFeat ? pickPanelHtml(selFeat, selFeatPicks, c || p) : '') : '') +
        '<div class="ia-drop">' +
        // 2026-09-22 用户拍板「真机实测效率 ①」：作弊模式下给一个「⚡ 自动补全」按钮——
        // 不用手动过 2-5 个子面板，直接按池内默认值填满本级所有必选项，再点确认。
        ((OD.session.get() || {}).cheatMode === 1
          ? '<button class="pvbtn" id="lvAutoBtn" title="dev：把本级所有必选项按池内默认值填好（真机快速到达状态）">⚡ 自动补全</button>' : '') +
        '<button class="nav primary' + (catchup || next >= 20 ? '' : ' big') + '" id="lvGo"' +
        /* ⚠ 2026-09-22 修（与原 `next >= 20` 的两个门控同一处）：Lv19 → **Lv20 是合法的一次升级**
           （XP_TABLE[20] = 355000），原来这里把 next===20 也禁用 + 处理函数早退 ⇒ **玩家永远到不了 Lv20**
           （连带 L20 的招牌法术/幸运一击/原初斗士/术法复苏全不可达）。改成 `next > 20` 才算越界。 */
        (catchup ? '' : (next > 20 ? ' disabled' : '')) + '>' +
        (catchup ? '✓ 确认补选' : '⬆ 确认升级') + '</button></div>';
      if (canLearn) {
        body.querySelectorAll('[data-spell]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.spell, ring = +el.dataset.ring;
            const o = (sp['level' + ring] || []).find(x => x.id === id);
            if (selSpells.some(x => x.id === id)) selSpells = selSpells.filter(x => x.id !== id);
            else if (selSpells.length < need) selSpells.push({ id, ring });
            else OD.ui.toast('本次升级最多习得 ' + need + ' 个新法术', 'warn');
            if (o) detailSpell = o;   // 右侧详情跟随点击（即使已达上限也查看描述）
            draw();
          };
        });
      }
      if (cantripLv) {
        body.querySelectorAll('[data-cantrip]').forEach(el => {
          el.onclick = () => {
            const o = sp.cantrips.find(x => x.id === el.dataset.cantrip);
            selCantrip = selCantrip === el.dataset.cantrip ? null : el.dataset.cantrip;
            if (o) detailSpell = o;
            draw();
          };
        });
      }
      if (cantripNeed > 0) {
        // 2026-08-24 兼职新职业 1 级：多选戏法（pickCantrips 个）
        body.querySelectorAll('[data-newcantrip]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.newcantrip;
            if (selCantrips.includes(id)) selCantrips = selCantrips.filter(x => x !== id);
            else if (selCantrips.length < cantripNeed) selCantrips.push(id);
            else OD.ui.toast('最多选择 ' + cantripNeed + ' 道戏法', 'warn');
            const o = sp.cantrips.find(x => x.id === id);
            if (o) detailSpell = o;
            draw();
          };
        });
      }
      if ((p.classes || []).length > 1) {
        body.querySelectorAll('[data-curcls]').forEach(el => {
          el.onclick = () => { curCls = el.dataset.curcls; selSpells = []; selCantrip = null; selSubclass = null;
            selBoon = null; selBoonPicks = { cantrips: [], weapon: null }; selArcanum = null; selExpertise = [];
            selMastery = { 1: null, 2: null }; selSignature = [];
            selFightingStyle = null; selStyleManeuvers = []; selStyleCantrips = []; selMetamagic = []; selInvocations = []; selElements = [];
            selRunes = []; selShots = [];
            repFrom = null; repTo = null; repFromC = null; repToC = null; draw(); };   // 切换升级职业重置选择
        });
      }
      const addBtn = document.getElementById('addClsBtn');
      if (addBtn) addBtn.onclick = () => addClass(p);
      if (needSub) {
        body.querySelectorAll('[data-subclass]').forEach(el => {
          el.onclick = () => { selSubclass = el.dataset.subclass; draw(); };
        });
      }
      if (needExpertise) {   // 2026-09-21 专精：点击切换，最多选 expNeed 项
        body.querySelectorAll('[data-expertise]').forEach(el => {
          el.onclick = () => {
            const sk = el.dataset.expertise;
            const arr = selExpertise.slice();
            const i = arr.indexOf(sk);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < expNeed) arr.push(sk);
            else { OD.ui.toast('专精最多选 ' + expNeed + ' 项（已选满，先取消一项）', 'warn'); return; }
            selExpertise = arr;
            draw();
          };
        });
      }
      if (needFightingStyle) {   // 2026-09-21 P1 战斗风格：单选（再点取消）+ 两条子选
        body.querySelectorAll('[data-fstyle]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.fstyle;
            selFightingStyle = (selFightingStyle === id) ? null : id;
            selStyleManeuvers = []; selStyleCantrips = [];   // 换风格 → 清掉它的子选
            draw();
          };
        });
        body.querySelectorAll('[data-styleman]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.styleman;
            const arr = selStyleManeuvers.slice();
            const i = arr.indexOf(id);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < styleManeuverNeed) arr.push(id);
            else { OD.ui.toast('最多选 ' + styleManeuverNeed + ' 个战技（先取消一个）', 'warn'); return; }
            selStyleManeuvers = arr;
            draw();
          };
        });
        body.querySelectorAll('[data-stylecantrip]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.stylecantrip;
            const arr = selStyleCantrips.slice();
            const i = arr.indexOf(id);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < styleCantripNeed) arr.push(id);
            else { OD.ui.toast('最多选 ' + styleCantripNeed + ' 个戏法（先取消一个）', 'warn'); return; }
            selStyleCantrips = arr;
            draw();
          };
        });
      }
      if (needMetamagic) {   // 2026-09-21 P2 超魔法（术士）：点击切换，最多选 mmNeed 项
        body.querySelectorAll('[data-metamagic]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.metamagic;
            const arr = selMetamagic.slice();
            const i = arr.indexOf(id);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < mmNeed) arr.push(id);
            else { OD.ui.toast('本次最多选 ' + mmNeed + ' 项超魔法（已选满，先取消一项）', 'warn'); return; }
            selMetamagic = arr;
            draw();
          };
        });
      }
      if (needInvocation) {   // 2026-09-21 P3 魔能祈唤（邪术师）：点击切换，最多选 invNeed 项
        body.querySelectorAll('[data-invocation]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.invocation;
            const arr = selInvocations.slice();
            const i = arr.indexOf(id);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < invNeed) arr.push(id);
            else { OD.ui.toast('本次最多选 ' + invNeed + ' 项魔能祈唤（已选满，先取消一项）', 'warn'); return; }
            selInvocations = arr;
            draw();
          };
        });
      }
      if (needElements) {   // 2026-09-22 P4 四象宗法门（武僧）：点击切换，最多选 elNeed 项
        body.querySelectorAll('[data-element]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.element;
            const arr = selElements.slice();
            const i = arr.indexOf(id);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < elNeed) arr.push(id);
            else { OD.ui.toast('本次最多选 ' + elNeed + ' 项法门（已选满，先取消一项）', 'warn'); return; }
            selElements = arr;
            draw();
          };
        });
      }
      if (needRunes) {   // 2026-09-22 P6 符文骑士符文：点击切换，最多选 rkNeed 项
        body.querySelectorAll('[data-rune]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.rune;
            const arr = selRunes.slice();
            const i = arr.indexOf(id);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < rkNeed) arr.push(id);
            else { OD.ui.toast('本次最多选 ' + rkNeed + ' 个符文（已选满，先取消一个）', 'warn'); return; }
            selRunes = arr;
            draw();
          };
        });
      }
      if (needShots) {   // 2026-09-22 P6 奥术射击：点击切换，最多选 aaNeed 项
        body.querySelectorAll('[data-shot]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.shot;
            const arr = selShots.slice();
            const i = arr.indexOf(id);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < aaNeed) arr.push(id);
            else { OD.ui.toast('本次最多选 ' + aaNeed + ' 项奥术射击（已选满，先取消一项）', 'warn'); return; }
            selShots = arr;
            draw();
          };
        });
      }
      if (needMastery) {   // 2026-09-21 法术精通（法师 L18）：**按环分槽**单选（1 环槽 + 2 环槽，各选 1）
        body.querySelectorAll('[data-mastery]').forEach(el => {
          el.onclick = () => {
            const r = +el.dataset.mastring;
            const id = el.dataset.mastery;
            selMastery = Object.assign({}, selMastery);
            selMastery[r] = (selMastery[r] === id) ? null : id;   // 再点一次取消
            draw();
          };
        });
      }
      if (needSignature) {   // 2026-09-21 招牌法术（法师 L20）：点击切换，最多选 2 个
        body.querySelectorAll('[data-signature]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.signature;
            const arr = selSignature.slice();
            const i = arr.indexOf(id);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < 2) arr.push(id);
            else { OD.ui.toast('招牌法术最多选 2 个（已选满，先取消一个）', 'warn'); return; }
            selSignature = arr;
            draw();
          };
        });
      }
      if (needBoon) {   // 2026-09-07 魔契恩泽选择交互（切恩泽重置其二级选择）
        body.querySelectorAll('[data-pactboon]').forEach(el => {
          el.onclick = () => {
            if (selBoon === el.dataset.pactboon) selBoon = null;
            else { selBoon = el.dataset.pactboon; selBoonPicks = { cantrips: [], weapon: null }; }
            draw();
          };
        });
        body.querySelectorAll('[data-boon-cantrip]').forEach(el => {
          el.onclick = () => {
            const id = el.dataset.boonCantrip;
            const arr = selBoonPicks.cantrips.slice();
            const i = arr.indexOf(id);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < 3) arr.push(id);
            else { OD.ui.toast('影之书最多选 3 个戏法', 'warn'); return; }
            selBoonPicks = Object.assign({}, selBoonPicks, { cantrips: arr });
            const o = findAnySpell(id);
            if (o) detailSpell = o;   // 2026-09-07：契书戏法点击也显示描述（跨职业池查找）
            draw();
          };
        });
        body.querySelectorAll('[data-boon-weapon]').forEach(el => {
          el.onclick = () => { selBoonPicks = Object.assign({}, selBoonPicks, { weapon: el.dataset.boonWeapon }); draw(); };
        });
      }
      if (needArcanum) {
        body.querySelectorAll('[data-arcanum]').forEach(el => {
          el.onclick = () => {
            selArcanum = selArcanum === el.dataset.arcanum ? null : el.dataset.arcanum;
            const ring = +el.dataset.arcring;
            const o = (sp['level' + ring] || []).find(x => x.id === el.dataset.arcanum);
            if (o) detailSpell = o;   // 2026-09-07 修复：秘法法术点击无详情（用户真机反馈）
            draw();
          };
        });
      }
      if (needReplace) {
        const fs = body.querySelector('#repFromSel');
        if (fs) fs.onchange = () => { repFrom = fs.value || null; };
        const ts = body.querySelector('#repToSel');
        if (ts) ts.onchange = () => { repTo = ts.value ? ts.value.split('|')[1] : null; };
        const fcs = body.querySelector('#repFromCSel');
        if (fcs) fcs.onchange = () => { repFromC = fcs.value || null; };
        const tcs = body.querySelector('#repToCSel');
        if (tcs) tcs.onchange = () => { repToC = tcs.value || null; };
      }
      if (isFeatLv) {
        body.querySelectorAll('[data-feat]').forEach(el => {
          el.onclick = () => { selFeat = el.dataset.feat; selFeatPicks = {}; draw(); };   // 换专长重置二级选择
        });
        // 二级选择：单选（data-kind 直接存值）/ 多选（data-kind-multi + data-max 数组）/ 魔法学徒职业（data-mi-cls）
        body.querySelectorAll('[data-kind]').forEach(el => {
          el.onclick = () => { selFeatPicks[el.dataset.kind] = el.dataset.pick; draw(); };
        });
        body.querySelectorAll('[data-kind-multi]').forEach(el => {
          el.onclick = () => {
            const k = el.dataset.kindMulti, max = +el.dataset.max;
            const arr = selFeatPicks[k] = (selFeatPicks[k] || []).slice();
            const i = arr.indexOf(el.dataset.pick);
            if (i >= 0) arr.splice(i, 1);
            else if (arr.length < max) arr.push(el.dataset.pick);
            else OD.ui.toast('最多选择 ' + max + ' 项', 'warn');
            draw();
          };
        });
        body.querySelectorAll('[data-mi-cls]').forEach(el => {
          el.onclick = () => { selFeatPicks.miCls = el.dataset.miCls; selFeatPicks.miCantrips = []; selFeatPicks.miSpell = null; draw(); };
        });
      }
      /* ==================== ⚡ 自动补全（2026-09-22 用户拍板「真机实测效率 ①」） ====================
         把本级的**每一个必选项**按池内默认值填好（各取前 N 个），目的是"一键到达状态"。
         ⚠ 为什么写在这里而不是另写一个"直接设 p.xxx"的旁路：所有 `need*`/池 都是 **draw() 的局部量**
           ⇒ 只有在这里才能保证「自动补全读的口径」与「确认按钮校验的口径」是**同一份**。
         ⚠ 单趟只处理"当前这遍 draw 能看见的 need"：选了带子选的项（如卓越技巧）之后 need 才会出现，
           所以自己改完就 `draw()` 一遍，外层 `lvAutoAll()` 循环调到没有变化为止。 */
      const autoFeatPicks = (f, pk, owner) => {   // 专长二级选择的默认值（池与 pickPanelHtml 完全一致）
        const t = f.pick.type, out = Object.assign({}, pk);
        const clsDef = OD.CLASSES.find(x => x.id === OD.clsId(owner.cls) || x.name === owner.cls);
        if (t === 'damage-type') out.damageType = (DAMAGE_TYPES[0] || [])[0];
        else if (t === 'asi') out.asi = [(clsDef && clsDef.primary) || 'str'];   // 1 项 +2
        else if (t === 'cantrip') out.cantrip = ((ATK_CANTRIPS() || [])[0] || {}).id || null;
        else if (t === 'skills') out.skills = ALL_SKILLS.filter(sk => !(owner.skills || []).includes(sk)).slice(0, 3);
        else if (t === 'ritual-spells') out.rituals = (collectRitualSpells() || []).slice(0, 2).map(o => o.id);
        else if (t === 'magic-initiate') {
          const mc = ((MI_CLASSES || [])[0] || [])[0] || 'wizard';
          const spx = OD.SPELLS[mc] || {};
          out.miCls = mc;
          out.miCantrips = (spx.cantrips || []).slice(0, 2).map(o => o.id);
          out.miSpell = ((spx.level1 || [])[0] || {}).id || null;
        } else if (t === 'maneuvers') out.maneuvers = Object.values(OD.MANEUVERS || {}).slice(0, 2).map(m => m.id);
        return out;
      };
      const autoFill = () => {
        let n = 0;
        if (needSub && !selSubclass) { selSubclass = (((OD.SUBCLASSES || {})[curId] || [])[0] || {}).id || null; n++; }
        if (needBoon && !selBoon) {
          // 契约恩泽默认取**不需要子选**的那几种；刃优先（契约武器类祈唤 饥渴魔刃/魔能斩/饮命者 都吃它）
          const pref = ['blade', 'talisman', 'chain', 'tome'];
          const pool = OD.PACT_BOONS || [];
          selBoon = (pref.find(id => pool.some(b => b.id === id)) || (pool[0] || {}).id) || null;
          selBoonPicks = { cantrips: [], weapon: null };
          if (selBoon === 'tome') selBoonPicks.cantrips = boonCantripPool.slice(0, 3).map(o => o.id);
          if (selBoon === 'blade') selBoonPicks.weapon = ((OD.PACT_WEAPONS || [])[0] || {}).id || null;
          n++;
        }
        if (needArcanum && !selArcanum) { selArcanum = (((sp && sp['level' + arcRing]) || [])[0] || {}).id || null; n++; }
        if (needExpertise && selExpertise.length < expNeed) { selExpertise = expPool.slice(0, expNeed); n++; }
        if (needFightingStyle && !selFightingStyle) {
          // 优先挑**没有子选**的风格（省掉两层子面板）；全都要子选时退而取第一个
          const plain = fsDefs.find(d => !(((d.mech || {}).maneuverPick) || ((d.mech || {}).cantripCount)));
          selFightingStyle = ((plain || fsDefs[0]) || {}).id || null;
          selStyleManeuvers = []; selStyleCantrips = [];
          n++;
        }
        if (needStyleManeuver && selStyleManeuvers.length !== styleManeuverNeed) {
          selStyleManeuvers = Object.values(OD.MANEUVERS || {}).slice(0, styleManeuverNeed).map(m => m.id); n++;
        }
        if (needStyleCantrips && selStyleCantrips.length !== styleCantripNeed) {
          selStyleCantrips = styleCantripPool.slice(0, styleCantripNeed).map(o => o.id); n++;
        }
        if (needMetamagic && selMetamagic.length !== mmNeed) { selMetamagic = mmPool.slice(0, mmNeed).map(m => m.id); n++; }
        if (needInvocation && selInvocations.length !== invNeed) { selInvocations = invPool.slice(0, invNeed).map(d => d.id); n++; }
        if (needElements && selElements.length !== elNeed) { selElements = elPool.slice(0, elNeed).map(d => d.id); n++; }
        if (needRunes && selRunes.length !== rkNeed) { selRunes = rkPool.slice(0, rkNeed).map(d => d.id); n++; }
        if (needShots && selShots.length !== aaNeed) { selShots = aaPool.slice(0, aaNeed).map(d => d.id); n++; }
        if (needMastery && (!selMastery[1] || !selMastery[2])) {
          selMastery = { 1: ((mastPool[1] || [])[0] || {}).id || null, 2: ((mastPool[2] || [])[0] || {}).id || null }; n++;
        }
        if (needSignature && selSignature.length !== 2) { selSignature = sigPool.slice(0, 2).map(o => o.id); n++; }
        if (isFeatLv && !selFeat) {
          // 专长：优先挑**不需要二级选择**的（pickComplete 直接过），否则按类型填默认
          const f = OD.FEATS.find(x => !x.pick) || (OD.FEATS || [])[0];
          if (f) { selFeat = f.id; selFeatPicks = {}; n++; }
        }
        if (isFeatLv && selFeat) {
          const f = OD.FEATS.find(x => x.id === selFeat);
          if (f && f.pick && !pickComplete(f, selFeatPicks)) { selFeatPicks = autoFeatPicks(f, selFeatPicks, p); n++; }
        }
        if (canLearn && !catchup && selSpells.length !== Math.min(need, availNeed)) {
          selSpells = learnPool.slice(0, Math.min(need, availNeed)).map(o => ({ id: o.id, ring: o.ring })); n++;
        }
        if (cantripLv && !selCantrip) {
          selCantrip = ((sp.cantrips.find(o => !learned.includes(o.id))) || {}).id || null; n++;
        }
        if (cantripNeed > 0 && selCantrips.length !== cantripNeed) { selCantrips = newCantripList.slice(0, cantripNeed).map(o => o.id); n++; }
        if (n) draw();   // ⚠ 自己重画：让 need* 与 `_lvAuto` 刷新（外层只需循环调到返回 0）
        return n;
      };
      OD.panelGame._lvAuto = autoFill;   // 每遍 draw 都刷新（`lvAutoAll()` 每次都现取这个引用）
      const autoBtn = document.getElementById('lvAutoBtn');
      if (autoBtn) autoBtn.onclick = () => { lvAutoAll(); };
      $('lvGo').onclick = () => {
        // ⚠ 同上：只有 **next > 20** 才是越界；next === 20（Lv19 升 Lv20）必须放行
        if (!catchup && next > 20) return;
        if (needSub && !selSubclass) { OD.ui.toast('请选择子职业（' + (c ? c.name : '') + '）', 'warn'); return; }
        // 2026-09-07 魔契恩泽/玄奥秘法/替换 必选与完整性校验
        if (needBoon && !selBoon) { OD.ui.toast('请选择魔契恩泽（书 / 刃 / 符 / 链）', 'warn'); return; }
        if (needBoon && selBoon === 'tome' && selBoonPicks.cantrips.length !== 3) {
          OD.ui.toast('影之书需选 3 个任意职业戏法（已选 ' + selBoonPicks.cantrips.length + '）', 'warn'); return;
        }
        if (needArcanum && !selArcanum) { OD.ui.toast('请选择玄奥秘法法术（' + arcRing + ' 环）', 'warn'); return; }
        if (needExpertise && selExpertise.length !== expNeed) {
          OD.ui.toast('专精需选 ' + expNeed + ' 项已熟练技能（已选 ' + selExpertise.length + '）', 'warn'); return;
        }
        // 战斗风格（2026-09-21 P1）：主选必选 + 两条子选按需选满
        if (needFightingStyle && !selFightingStyle) { OD.ui.toast('请选择一项战斗风格', 'warn'); return; }
        if (needStyleManeuver && selStyleManeuvers.length !== styleManeuverNeed) {
          OD.ui.toast('「卓越技巧」需选 ' + styleManeuverNeed + ' 个战技（已选 ' + selStyleManeuvers.length + '）', 'warn'); return;
        }
        if (needStyleCantrips && selStyleCantrips.length !== styleCantripNeed) {
          OD.ui.toast('该战斗风格需选 ' + styleCantripNeed + ' 个戏法（已选 ' + selStyleCantrips.length + '）', 'warn'); return;
        }
        // 超魔法（2026-09-21 P2 术士）：本次应得数必须选满
        if (needMetamagic && selMetamagic.length !== mmNeed) {
          OD.ui.toast('超魔法需选 ' + mmNeed + ' 项（已选 ' + selMetamagic.length + '）', 'warn'); return;
        }
        // 魔能祈唤（2026-09-21 P3 邪术师）：本次应得数必须选满
        if (needInvocation && selInvocations.length !== invNeed) {
          OD.ui.toast('魔能祈唤需选 ' + invNeed + ' 项（已选 ' + selInvocations.length + '）', 'warn'); return;
        }
        // 四象宗法门（2026-09-22 P4 武僧）：本次应得数必须选满
        if (needElements && selElements.length !== elNeed) {
          OD.ui.toast('四象宗法门需选 ' + elNeed + ' 项（已选 ' + selElements.length + '）', 'warn'); return;
        }
        // 符文骑士符文（2026-09-22 P6 战士）：本次应得数必须选满
        if (needRunes && selRunes.length !== rkNeed) {
          OD.ui.toast('符文骑士符文需选 ' + rkNeed + ' 个（已选 ' + selRunes.length + '）', 'warn'); return;
        }
        // 奥术射击（2026-09-22 P6 战士·奥术弓手）：本次应得数必须选满
        if (needShots && selShots.length !== aaNeed) {
          OD.ui.toast('奥术射击需选 ' + aaNeed + ' 项（已选 ' + selShots.length + '）', 'warn'); return;
        }
        // 法术精通（L18）：两个环的槽都必须选满（各 1 个）
        if (needMastery && (!selMastery[1] || !selMastery[2])) {
          OD.ui.toast('法术精通需各选 1 个 1 环与 2 环法术（已选 ' + (selMastery[1] ? 1 : 0) + '/2）', 'warn'); return;
        }
        // 招牌法术（L20）：必须选满 2 个
        if (needSignature && selSignature.length !== 2) {
          OD.ui.toast('招牌法术需选 2 个 3 环法术（已选 ' + selSignature.length + '）', 'warn'); return;
        }
        if ((repFrom && !repTo) || (!repFrom && repTo)) { OD.ui.toast('替换需同时选旧法术与新法术（或都不选）', 'warn'); return; }
        if ((repFromC && !repToC) || (!repFromC && repToC)) { OD.ui.toast('替换戏法需同时选旧戏法与新戏法（或都不选）', 'warn'); return; }
        if (isFeatLv && !selFeat) { OD.ui.toast('请先选择一项专长', 'warn'); return; }
        if (isFeatLv) {
          const pf = OD.FEATS.find(x => x.id === selFeat);
          if (pf && pf.pick && !pickComplete(pf, selFeatPicks)) {
            // 2026-09-16：删掉 maneuvers 专用提示——战技面板已落地，这条分支不再需要特例
            OD.ui.toast('请完成专长「' + pf.name + '」的选择', 'warn');
            return;
          }
        }
        // 2026-08-25 补选模式：法术数量不强制（补选自由——升级路程跳过的逐个补）
        if (canLearn && !catchup && selSpells.length !== Math.min(need, availNeed)) { OD.ui.toast('请选择本次要习得的 ' + Math.min(need, availNeed) + ' 个新法术', 'warn'); return; }
        if (cantripLv && !selCantrip) { OD.ui.toast('请选择 Lv4 的新戏法', 'warn'); return; }
        if (cantripNeed > 0 && selCantrips.length !== cantripNeed) { OD.ui.toast('请选择新职业要习得的 ' + cantripNeed + ' 道戏法', 'warn'); return; }   // 2026-08-24 兼职
        // 2026-08-29 客机：弹层选择已本地完成，确认 = 发指令（房主执行同结算 + 广播快照/系统消息）
        if (mpIsGuest()) {
          guestOp('levelup', { playerId: p.id, d: { catchup, curId, selSubclass, selFeat, selFeatPicks, selCantrip, selCantrips, selSpells,
            selBoon, selBoonPicks, selArcanum, arcRing, selExpertise, repFrom, repTo, repFromC, repToC,
            selMastery, selSignature, selFightingStyle, selStyleManeuvers, selStyleCantrips, selMetamagic, selInvocations, selElements, selRunes, selShots, dev: devJump } });   // 2026-09-21 法师 L18/L20 + P1 战斗风格 + P2 超魔法 + P3 魔能祈唤：新选择必须随 payload 带过去（+ 2026-09-22 `dev` 跳级旁路）
          OD.ui.closeOverlay();
          return;
        }
        doLevelUp(p, { catchup, curId, selSubclass, selFeat, selFeatPicks, selCantrip, selCantrips, selSpells,
          selBoon, selBoonPicks, selArcanum, arcRing, selExpertise, repFrom, repTo, repFromC, repToC,
          selMastery, selSignature, selFightingStyle, selStyleManeuvers, selStyleCantrips, selMetamagic, selInvocations, selElements, selRunes, selShots, dev: devJump });
        OD.ui.closeOverlay();
      };
      // 恢复滚动位置
      const nl = body.querySelector ? body.querySelector('.feat-list') : null;
      if (nl) nl.scrollTop = savedListScroll;
      if (body.scrollTop != null) body.scrollTop = savedBodyScroll;
    };
    draw();
  }

  /** 升级结算（2026-08-29 抽取：房主执行 + 客机指令共用——校验已在升级弹层完成，这里只执行选择结果） */
  function doLevelUp(p, d, byPlayer) {
    const s = OD.session.get();
    const by = (byPlayer || mpSelfName()) ? '[' + esc(byPlayer || mpSelfName()) + '] ' : '';   // 2026-08-29 客机操作：系统消息标注操作者；2026-08-30 房主自己的操作也标注名字
    // 2026-08-29 经验门槛防御（客机指令：快照可能陈旧——房主重验；失败广播系统消息）
    // 2026-09-22：`d.dev`（`lvup` 跳级）跳过经验门槛
    if (!d.dev && (p.level || 1) < 20 && !d.catchup) {
      const need = OD.XP_TABLE[(p.level || 1) + 1];
      if (need != null && ((s && s.xp) || 0) < need) {
        appendSys('⚠ 升级失败：经验不足（升 Lv' + ((p.level || 1) + 1) + ' 需累计 ' + need +
          ' XP，当前 ' + ((s && s.xp) || 0) + '）', 'warn');
        return;
      }
    }
    const catchup = !!d.catchup;
    const selSubclass = d.selSubclass || null;
    const selFeat = d.selFeat || null;
    const selFeatPicks = d.selFeatPicks || {};
    const attBefore = Object.assign({}, p.attributes || {});   // 2026-09-02 升级历程：记录前属性快照（专长属性加点差值）
    const selCantrip = d.selCantrip || null;
    const selCantrips = d.selCantrips || [];
    let selSpells = d.selSpells || [];   // 2026-09-07 let：换已选法术分支会重建数组
    const selBoon = d.selBoon || null;   // 2026-09-07 魔契恩泽/玄奥秘法/替换（弹层选好 → 房主结算；客机 payload 同步）
    const selBoonPicks = d.selBoonPicks || { cantrips: [], weapon: null };
    const selArcanum = d.selArcanum || null;
    /* ⚠ 2026-09-21 事故修复：`selExpertise` 必须**从 `d` 解构**。
       专精（吟游诗人 L3/L10）是 `openLevelUp` 里的局部状态，`doLevelUp` 与它**不同作用域**——
       原写法直接引用 `selExpertise` ⇒ 每次确认升级都抛
       `TypeError: Cannot read properties of undefined (reading 'length')`，
       **所有职业**的升级按钮全部失效（用户在吟游诗人上首次撞到）。 */
    const selExpertise = d.selExpertise || [];
    /* 2026-09-21 法师扫荡（L18/L20）：同样**必须从 `d` 解构**——理由与上面 `selExpertise` 完全一致
       （它们是 `openLevelUp` 的局部状态，`doLevelUp` 不同作用域；直接引用旧名就会让升级按钮全线失效）。 */
    const selMastery = d.selMastery || null;
    const selSignature = d.selSignature || [];
    // 2026-09-21 P1 战斗风格（同样**必须从 d 解构**——理由与上面的 selExpertise 一致）
    const selFightingStyle = d.selFightingStyle || null;
    const selStyleManeuvers = d.selStyleManeuvers || [];
    const selStyleCantrips = d.selStyleCantrips || [];
    // 2026-09-21 P2 超魔法（术士；同样**必须从 d 解构**——`selExpertise` 事故的教训）
    const selMetamagic = d.selMetamagic || [];
    // 2026-09-21 P3 魔能祈唤（邪术师；同样**必须从 d 解构**——`selExpertise` 事故的教训）
    const selInvocations = d.selInvocations || [];
    // 2026-09-22 P4 四象宗法门（武僧；同样**必须从 d 解构**——`selExpertise` 事故的教训）
    const selElements = d.selElements || [];
    // 2026-09-22 P6 符文骑士符文 / 奥术射击（战士；同样**必须从 d 解构**）
    const selRunes = d.selRunes || [];
    const selShots = d.selShots || [];
    const repFrom = d.repFrom || null, repTo = d.repTo || null;
    const repFromC = d.repFromC || null, repToC = d.repToC || null;   // 2026-09-10 替换戏法（独立名额）
    const curId = d.curId || OD.clsId(p.cls);
    const c = OD.CLASSES.find(x => x.id === curId || x.name === curId);
    const sp = OD.SPELLS[curId] || null;
    const curEntry = (p.classes || []).find(x => OD.clsId(x.cls) === curId) || { cls: curId, level: p.level || 1 };
    // ⚠ 与 openLevelUp 同一处修（2026-09-22）：新职业那一级 `curEntry.level` 可能是 0，`0 || 1` 会被兜成 1
    const nextClsLv = (curEntry.level != null ? curEntry.level : 1) + 1;
    const feats = ((c && c.feats) || []).filter(f => f.lv === nextClsLv);
    const names = [];
    if (selSubclass) applySubclass(p, selSubclass, curId);
    if (selBoon) applyBoon(p, selBoon, selBoonPicks);   // 2026-09-07 魔契恩泽（L3 四选一，先于 levelUp 结算）
    if (selExpertise.length) {   // 2026-09-21 专精（L3/L10 选 2 项已熟练技能）：写入 p.expertise，检定加值走 OD.checkBonus
      p.expertise = (p.expertise || []).concat(selExpertise.filter(s => !(p.expertise || []).includes(s)));
      names.push('专精「' + selExpertise.join('、') + '」');
    }
    /* 战斗风格（2026-09-21 P1）：写入 `p.fightingStyles`（数组，为将来"多次选择 / 替换武术"预留）——
       `mech` 的读取唯一出口是 `OD.fightingStyleMech(p)`，别在别处再判一遍 id。
       两条子选：卓越技巧 → 战技并入 `p.maneuvers`；德鲁伊教战士/受祝福的勇士 → 戏法并入 `p.spells.cantrips`
       并记入 `p.extraSpellIds`（跨职业白送，**不占已知戏法数**）。 */
    if (selFightingStyle) {
      p.fightingStyles = (p.fightingStyles || []).concat([selFightingStyle]);
      const st = (OD.FIGHTING_STYLES || []).find(s => s.id === selFightingStyle);
      names.push('战斗风格「' + ((st && st.name) || selFightingStyle) + '」');
      /* ⚠ 「防御」风格直接改 AC，而 `p.ac` 是**缓存值**（`OD.calcAc` 才写它）——
         升级流程原先只有换装备/ASI 才 recalc，这里必须补一次，否则选了防御 AC 不会变（本轮实测踩到）。 */
      recalcAc(p);
      if (selStyleManeuvers.length) {
        p.maneuvers = (p.maneuvers || []).concat(selStyleManeuvers.filter(x => !(p.maneuvers || []).includes(x)));
        names.push('战技：' + selStyleManeuvers.map(id => (OD.MANEUVERS[id] || {}).name || id).join('、'));
      }
      if (selStyleCantrips.length) {
        p.spells = p.spells || { cantrips: [], level1: [] };
        p.spells.cantrips = p.spells.cantrips || [];
        p.extraSpellIds = p.extraSpellIds || [];
        selStyleCantrips.forEach(id => {
          if (!p.spells.cantrips.includes(id)) p.spells.cantrips.push(id);
          if (!p.extraSpellIds.includes(id)) p.extraSpellIds.push(id);
        });
        const nmOf = id => { const o = findAnySpell(id); return o ? o.name : id; };
        names.push('戏法：' + selStyleCantrips.map(nmOf).join('、'));
      }
    }
    /* 超魔法（2026-09-21 P2 术士）：写入 `p.metamagic`（id 数组）——
       战斗内由 `battle.js` 盖章给规则层，`performSkill` 读 `opts.mm` 校验/扣点/落地。
       选择面（L3 2 项 / L10、L17 各 +1）由 `OD.metamagicDue` 统一裁决。 */
    if (selMetamagic.length) {
      p.metamagic = (p.metamagic || []).concat(selMetamagic.filter(id => (p.metamagic || []).indexOf(id) === -1));
      const nmOf2 = id => { const o = (OD.METAMAGIC || []).find(m => m.id === id); return o ? o.name : id; };
      names.push('超魔法「' + selMetamagic.map(nmOf2).join('、') + '」');
    }
    /* 四象宗法门（2026-09-22 P4 武僧）：写入 `p.elements`（id 数组）——
       战斗内 `buildSkills` 按它把法门技能挂上技能条（`cast` 类 = 加载期克隆的 `disc-<法门id>`，
       独有类 = `mech.skill`），气消耗走既有的 `skill.kiCost` 通道。 */
    if (selElements.length) {
      p.elements = (p.elements || []).concat(selElements.filter(id => (p.elements || []).indexOf(id) === -1));
      const elNms = selElements.map(id => { const o = (OD.ELEMENTAL_DISCIPLINES || []).find(d => d.id === id); return o ? o.name : id; });
      names.push('四象宗法门「' + elNms.join('、') + '」');
    }
    /* 符文骑士符文（2026-09-22 P6 战士）：写入 `p.runes`（id 数组）——
       战斗内 `buildSkills` 按它把**已机械化的**符文激活挂进技能条（寒霜/山丘），
       被动（检定优势）走 `OD.runeAdvantage`（检定面板）。新符文的激活次数按 `OD.runeActiveMaxOf` 起算。 */
    if (selRunes.length) {
      p.runes = (p.runes || []).concat(selRunes.filter(id => (p.runes || []).indexOf(id) === -1));
      const rMax = OD.runeActiveMaxOf(p);
      p.runeLeft = p.runeLeft || {};
      selRunes.forEach(id => { if (p.runeLeft[id] == null) p.runeLeft[id] = rMax; });
      const rNms = selRunes.map(id => { const o = (OD.RUNES || {})[id]; return o ? o.name : id; });
      names.push('符文骑士符文「' + rNms.join('、') + '」');
    }
    /* 奥术射击（2026-09-22 P6 战士·奥术弓手）：写入 `p.shots`（id 数组）。
       ⚠ 8 条选项**尚未机械化**（各条 `todo` 写明缺哪个通道）⇒ 这里只记账 + 名字，
         使用次数（2 次/短休）也已落 `p.shotLeft`，等接线时不用再补数据。 */
    if (selShots.length) {
      p.shots = (p.shots || []).concat(selShots.filter(id => (p.shots || []).indexOf(id) === -1));
      if (!(p.shotLeft > 0)) p.shotLeft = OD.arcaneShotUsesOf();   // 首次拿到选项时起算 2 次（不是每次都回满）
      const sNms = selShots.map(id => { const o = (OD.ARCANE_SHOTS || {})[id]; return o ? o.name : id; });
      names.push('奥术射击「' + sNms.join('、') + '」');
    }
    /* 魔能祈唤（2026-09-21 P3 邪术师）：写入 `p.invocations`（id 数组，按官方"可多次选择"允许重复）——
       战斗内由 `battle.js` 的 toCombatant 盖章成 `invMech`，规则层只读它（**别在别处再判一次 id**）。
       两条子效果必须在升级时就落地：
        · 诱导话术（`mech.skillProf`）→ 写进 `p.skills` 技能熟练（检定加值走既有 `OD.checkBonus`）；
        · 幽影护甲（`mech.mageArmor`）→ 直接改 AC，而 `p.ac` 是**缓存值**（`OD.calcAc` 才写它）⇒ 必须 recalcAc。 */
    if (selInvocations.length) {
      p.invocations = (p.invocations || []).concat(selInvocations);
      const invDefs = selInvocations.map(id => (OD.INVOCATIONS || []).find(d => d.id === id)).filter(Boolean);
      names.push('魔能祈唤「' + invDefs.map(d => d.name || d.id).join('、') + '」');
      const profs = [];
      invDefs.forEach(d => {
        ((d.mech && d.mech.skillProf) || []).forEach(sk => {
          if (!p.skills) p.skills = [];
          if (p.skills.indexOf(sk) === -1 && profs.indexOf(sk) === -1) { p.skills.push(sk); profs.push(sk); }
        });
      });
      if (profs.length) names.push('技能熟练：' + profs.join('、'));
      if (invDefs.some(d => d.mech && d.mech.mageArmor)) recalcAc(p);   // 幽影护甲：未着甲 AC 13 + 敏捷
    }
    /* 法术精通（法师 L18）：写入 p.spellMastery = { 1: id, 2: id }——
       战斗内由 battle.js 盖章给规则层，`performSkill` 见「最低环阶 + 命中白名单 → 不扣法术位」。 */
    if (selMastery && (selMastery[1] || selMastery[2])) {
      p.spellMastery = { 1: selMastery[1] || null, 2: selMastery[2] || null };
      const nm = r => { const o = selMastery[r] ? findAnySpell(selMastery[r]) : null; return o ? o.name : '—'; };
      names.push('法术精通「' + nm(1) + '」+「' + nm(2) + '」');
    }
    /* 招牌法术（法师 L20）：p.signatureSpells + 每次休整各 1 次的免费计数 p.signatureLeft。
       ⚠ 招牌法术「永远视为已准备且不计入准备数」→ `countClassSrc` 里排除它们。 */
    if (selSignature.length) {
      p.signatureSpells = selSignature.slice();
      const left = {};
      selSignature.forEach(id => { left[id] = 1; });
      p.signatureLeft = left;
      names.push('招牌法术「' + selSignature.map(id => { const o = findAnySpell(id); return o ? o.name : id; }).join('、') + '」');
    }
    if (selArcanum && d.arcRing) {
      const an = applyArcanum(p, d.arcRing, selArcanum, curId);   // 玄奥秘法（11/13/15/17）
      if (an) names.push('玄奥秘法「' + an + '」');
    }
    if (repFrom && repTo) {
      // 2026-09-10 用户：下拉 = 已学会 + 已选——两种替换：
      //   ① repFrom 本次已选：从 selSpells 移除旧、换入新（不占额外名额）
      //   ② repFrom 已学会：真正从法术书移除旧（全环匹配），新法术直接写入法术书（替换产物，不占本次习得计数）
      const to = (() => { for (let r = 1; r <= 9; r++) { const e = (sp && sp['level' + r]) ? sp['level' + r].find(x => x.id === repTo) : null; if (e) return { o: e, ring: r }; } return null; })();
      const picked = selSpells.slice();
      const iOld = picked.findIndex(x => x.id === repFrom);
      if (to && iOld >= 0) {
        selSpells = picked.filter(x => x.id !== repFrom);
        selSpells.push({ id: repTo, ring: to.ring });
        names.push('换选法术（' + spellNameAny(repFrom) + ' → ' + to.o.name + '）');
      } else if (to) {
        let removed = false;
        for (let r = 1; r <= 9; r++) {
          const arr = (p.spells || {})['level' + r];
          if (!arr) continue;
          const i = arr.indexOf(repFrom);
          if (i >= 0) { arr.splice(i, 1); removed = true; }
        }
        if (removed) {
          if (p.extraSpellIds) p.extraSpellIds = p.extraSpellIds.filter(x => x !== repFrom);   // 防御：老档误记
          p.spells = p.spells || { cantrips: [], level1: [] };
          const arr2 = p.spells['level' + to.ring] = p.spells['level' + to.ring] || [];
          if (!arr2.includes(repTo)) arr2.push(repTo);
          names.push('替换已知法术（' + spellNameAny(repFrom) + ' → ' + to.o.name + '）');
        }
      }
    }
    if (repFromC && repToC) {
      // 2026-09-10 替换戏法（独立名额）：旧在本次已选 → 换选；旧在已学 → 从法术书移除 + 新戏法写入
      const toC = (sp && sp.cantrips || []).find(x => x.id === repToC) || null;
      const pickedC = [].concat(selCantrip ? [selCantrip] : [], selCantrips || []);
      if (toC && pickedC.includes(repFromC)) {
        if (repFromC === selCantrip) selCantrip = repToC;
        selCantrips = (selCantrips || []).map(id => id === repFromC ? repToC : id);
        names.push('换选戏法（' + spellNameAny(repFromC) + ' → ' + toC.name + '）');
      } else if (toC) {
        const arr = (p.spells && p.spells.cantrips) || [];
        const i = arr.indexOf(repFromC);
        if (i >= 0) {
          arr.splice(i, 1);
          if (!arr.includes(repToC)) arr.push(repToC);
          if (p.extraSpellIds) p.extraSpellIds = p.extraSpellIds.filter(x => x !== repFromC);
          names.push('替换戏法（' + spellNameAny(repFromC) + ' → ' + toC.name + '）');
        }
      }
    }
    if (selFeat) applyFeat(p, selFeat, selFeatPicks);
    if (selCantrip) { const n = learnCantrip(p, selCantrip, curId); if (n) names.push('戏法「' + n + '」'); }
    if (selCantrips.length) {   // 2026-08-24 兼职新职业 1 级戏法（多选，按新职业表校验）
      selCantrips.forEach(id => { const n = learnCantrip(p, id, curId); if (n) names.push('戏法「' + n + '」'); });
    }
    let r;
    if (catchup) {
      // 补选模式：不升级等级/HP（已达 Lv20 上限），只应用本次选择
      (selSpells || []).forEach(l => {
        p.spells = p.spells || { cantrips: [], level1: [] };
        const arr = p.spells['level' + l.ring] = p.spells['level' + l.ring] || [];
        if (!arr.includes(l.id)) arr.push(l.id);
      });
      r = { lv: p.level || 12, hpGain: 0, newSlots: [] };
    } else {
      r = levelUp(p, selSpells, curId);   // 2026-08-24 兼职：升级指定职业
    }
    for (const l of selSpells) {
      const o = sp ? (sp['level' + l.ring] || []).find(x => x.id === l.id) : null;
      if (o) names.push(l.ring + ' 环「' + o.name + '」');
    }
    try { if (!catchup && OD.audio && OD.audio.play) OD.audio.play('levelup'); } catch (e) {}   // W1-10：升级音
    appendSys('【' + (catchup ? '补选' : '升级') + '】' + by + esc(p.name) + (catchup ? ' Lv' + p.level + ' 补选完成' : ' 升至 <b>Lv' + r.lv + '</b>：HP +' + r.hpGain) +
      (r.newSlots.length ? '（新解锁 ' + r.newSlots.join('、') + ' 法术位）' : '') +
      (names.length ? '，习得 ' + names.join('、') : '') +
      (selFeat ? '，获得专长「' + esc((OD.FEATS.find(f => f.id === selFeat) || {}).name) + '」' : '') +
      (feats.length ? '，习得「' + feats.map(f => f.n).join('、') + '」' : ''), 'item');
    /* ---- 2026-09-02 升级历程记录（角色卡右侧面板逐级陈列） ---- */
    const log = p.levelLog = p.levelLog || [];
    // 新角色首次升级：先补初始基线（Lv1 创建状态——属性/技能/初始法术此刻=创建后未升级状态）
    if ((p.level || 1) === 1 && !log.length && !catchup) {
      const baseLines = ['种族：' + esc((p.race || '—')) + ' · 职业：' + esc(clsNamesText(p))];
      if (p.subclass) baseLines.push('子职业：' + esc(subclassNameOf(p, curId) || p.subclass));
      if ((p.skills || []).length) baseLines.push('初始技能熟练：' + p.skills.map(esc).join('、'));
      const cantR = (p.spells && p.spells.cantrips || []).length;
      if (cantR) baseLines.push('初始戏法 ' + cantR + ' 道');
      log.push({ lv: 1, title: '初始创建', lines: baseLines });
    }
    const attAfter = p.attributes || {};
    const dNames = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };
    const attrDl = Object.keys(attAfter).filter(k => attBefore[k] !== attAfter[k])
      .map(k => (attAfter[k] - attBefore[k] >= 0 ? '+' : '') + (attAfter[k] - attBefore[k]) + ' ' + (dNames[k] || k));
    const featObj = selFeat ? OD.FEATS.find(f => f.id === selFeat) : null;
    const entry = { lv: catchup ? (p.level || 1) : r.lv, title: (catchup ? '补选（Lv' + (p.level || 1) + '）' : '升至 Lv' + r.lv) + ' · ' + clsNameOf(curId), lines: [] };
    if (selSubclass) entry.lines.push('子职业：' + (subclassNameOf(p, curId) || selSubclass));
    if (selExpertise.length) entry.lines.push('专精：' + selExpertise.join('、'));   // 2026-09-21 升级历程记录
    if (selBoon) entry.lines.push('魔契恩泽：' + (((OD.PACT_BOONS || []).find(b => b.id === selBoon)) || {}).name || selBoon);
    if (selArcanum && d.arcRing) entry.lines.push('玄奥秘法（' + d.arcRing + ' 环）：' + spellNameAny(selArcanum));
    if (repFrom && repTo) entry.lines.push('替换法术：' + spellNameAny(repFrom) + ' → ' + spellNameAny(repTo));
    if (repFromC && repToC) entry.lines.push('替换戏法：' + spellNameAny(repFromC) + ' → ' + spellNameAny(repToC));
    if (selFeat) {
      entry.lines.push('专长：' + (featObj ? featObj.name : selFeat) +
        (attrDl.length ? '（属性 ' + attrDl.join('、') + '）' : '') + featPicksText(p, selFeatPicks));
    } else if (attrDl.length) entry.lines.push('属性变化：' + attrDl.join('、'));
    if (names.length) entry.lines.push('习得：' + names.join('、'));
    if (catchup) log.push(entry); else log.push(entry);
    renderSide();
    OD.ui.toast(p.name + (catchup ? ' 补选完成' : ' 升至 Lv' + r.lv + '！'), 'ok');
  }

  /* ---------------- 2026-10-21 用户（真机 D 组）：房主**队伍管理** ----------------
     /* 背景（用户原话）：「客机离开的时候角色依旧留在了冒险之中，你觉得这个需要加一个让客机选择一下
        是否让自己的角色留在冒险之中吗？以及主机是否可以选择随时踢出主角色以外的角色。」
        口径（本轮拍板）：
        · **客机离开 = 角色留下（AI 接管）**，这是对的——中途把一个角色从队伍里抽走，剧情/背包/线索都会断，
          而且他回来重连还要能拿回控制权（按 owner 名匹配）。所以**不加「带走我的角色」那个弹窗**。
        · 但房主需要**主动清场**的出口（换人 / 掉线不回来 / 有人捣乱）⇒ 暂停菜单里加「👥 队伍」。
        · **房主自己的角色不能移出**（用户：「主角色以外」）：他自己都不在场了，这局就没主角了。
        · 移出不销毁数据：角色仍在他自己的角色库里，随时能再申请进来。 */
  /** 暂停菜单 → 👥 队伍（房主 / 联机才有） */
  function openPartyManage() {
    const s = OD.session.get();
    if (!s) return;
    const members = (s.party || []).filter(p => p && !p.summoned);
    const rows = members.map(p => {
      const own = p.owner || 'host';
      const label = own === 'host' ? '房主' : (own === 'ai' ? 'AI 队友' : own);
      const canKick = own !== 'host';
      return '<div class="pvrow" style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border-dim)">' +
        '<b style="flex:1;text-align:left">' + esc(p.name) + '</b>' +
        '<span class="desc">' + esc(label) + (p.level ? ' · Lv' + p.level : '') + '</span>' +
        (canKick
          ? '<button class="nav" data-kick="' + esc(p.name) + '" style="margin-left:8px">🚪 移出队伍</button>'
          : '<span class="desc" style="margin-left:8px">（房主自己的角色）</span>') +
        '</div>';
    }).join('');
    const body = OD.ui.openOverlay('', { title: '👥 队伍（房主）', cls: 'popup' });
    body.innerHTML = '<div class="pvtext" style="font-size:14px;line-height:1.7">' +
      '把某个队友<b>移出冒险队伍</b>（他的角色仍在自己的角色库里，随时能再申请进来）。<br>' +
      '<span class="desc">客机掉线/离开后默认由 AI 接管、不会自动消失；要换人就在这里移出。</span></div>' +
      (rows || '<div class="pvtext">队伍里没有可管理的成员。</div>') +
      '<div class="rowbtns" style="margin-top:12px;justify-content:flex-end"><button class="nav" id="pmPartyClose">关闭</button></div>';
    body.querySelectorAll('[data-kick]').forEach(el => {
      el.onclick = () => {
        const who = el.dataset.kick;
        OD.ui.confirmDlg('移出队伍', '把 <b>' + esc(who) + '</b> 移出这场冒险？<br>' +
          '<span class="desc">他会立刻从队伍面板/战斗中消失，DM 也会被告知（本轮合并消息里带一条）。</span>',
          () => { OD.ui.closeOverlay(); kickPartyMember(who); }, '移出');
      };
    });
    const c = $('pmPartyClose');
    if (c) c.onclick = () => OD.ui.closeOverlay();
  }
  /** 真正移出（房主权威；客机只是镜像，走广播）。返回是否真的移出了。 */
  function kickPartyMember(name) {
    const s = OD.session.get();
    if (!s || mpIsGuest()) return false;
    const p = (s.party || []).find(x => x && x.name === name);
    if (!p) { OD.ui.toast('队伍里没有「' + name + '」', 'warn'); return false; }
    if ((p.owner || 'host') === 'host') { OD.ui.toast('房主自己的角色不能移出队伍', 'warn'); return false; }
    if (p.summoned) { OD.ui.toast('召唤物不算队友——请在战斗里用「遣散」', 'warn'); return false; }
    /* 2026-10-21：**战斗中不能移出**——战斗 unit 是开战时从 party 建的独立对象，
       半路把人从 party 抽走，那一场的 token/先攻/结算都还留着他（会变成"幽灵队员"）。
       要换人就等这一仗打完。 */
    {
      let inB = false;
      try { const bc = OD.battle && OD.battle.getCore && OD.battle.getCore();
        inB = !!(bc && bc.phase !== 'NotStarted' && bc.phase !== 'CombatEnded'); } catch (e) {}
      if (inB) { OD.ui.toast('战斗中不能移出队友——打完这一仗再操作', 'warn'); return false; }
    }
    s.party = (s.party || []).filter(x => x !== p);
    appendSys('🚪 ' + p.name + ' 已被房主移出队伍（他的角色还在他自己的角色库里）', 'warn');
    stageAdd({ type: 'leave-party', memberName: p.name, party: (s.party || []).map(x => x.name).join('、') });
    renderSide(); renderChat();
    try { if (mpIsHost()) broadcastSnapshot(); } catch (e) {}
    return true;
  }

  /* ---------------- 暂停菜单 ---------------- */
  $('btnGamePause').onclick = () => {
    const body = OD.ui.openOverlay('', { cls: 'pause-card' });
    /* 2026-10-02 用户第 6 项：主机/客机冒险时点【‖ 菜单】——① 没有【返回游戏】关不掉菜单
       ② 没有【返回房间】只能"返回主菜单"散伙（主机想带着客机直接回房间换本冒险书再开一局，很不方便）。 */
    /* 2026-10-03 用户复测第 6 项：①【🏠 返回房间】只留按钮文本（原来还挂着"回等待区换本冒险书再开一局"的说明，
       用户："按钮多余文本去掉"）；② **客机不显示这颗按钮**——"返回房间"是房主的动作（房主点了广播 room.return
       带全员回等待区），客机自己点没有对应语义（用户："客机不允许有【🏠 返回房间】按钮，现在这种情况逻辑不对"）。 */
    const multi = mpActive();
    /* 2026-10-27：本机房间（未开服的单机模式）同样允许【🏠 返回房间】——回到本机等待区换本书再开一局。
       `mpActive()` 在本机模式下是 false（没有 WebSocket），所以这里额外问一句 panelMultiplayer。 */
    const inLocalRoom = !!(OD.panelMultiplayer && OD.panelMultiplayer.isLocalRoom && OD.panelMultiplayer.isLocalRoom());
    const canReturnRoom = mpIsHost() || inLocalRoom;
    body.innerHTML =
      '<div class="cardtitle">暂停</div>' +
      '<button class="nav primary" id="pmResume">▶ 返回游戏</button>' +
      '<button class="nav" id="pmSave">💾 保存（选槽位）</button>' +
      /* 2026-10-21 用户（真机）：房主需要能随时清场（换人 / 掉线不回来）。只在联机房主侧出现。 */
      (canReturnRoom ? '<button class="nav" id="pmParty">👥 队伍（移出队友）</button>' : '') +
      '<button class="nav" id="pmSettings">设置</button>' +
      (canReturnRoom ? '<button class="nav" id="pmRoom">🏠 返回房间</button>' : '') +
      '<button class="nav" id="pmBack">返回主菜单</button>' +
      '<div class="pvtext" style="color:var(--text-dim)">⏱ 自动存档：建团成功 / 每 10 次合并请求 / 退出页面时各覆盖一次'
        + '（主菜单「💾 存档管理」里可查看）。「保存（选槽位）」= 你自己命名的回退点，想留多个就存多个槽。</div>';
    $('pmResume').onclick = () => OD.ui.closeOverlay();   // 关掉菜单继续玩（原来只能点面板外面 / ✕）
    $('pmSave').onclick = () => { OD.ui.closeOverlay(); openSaveOverlay(); };
    const pmParty = $('pmParty');
    if (pmParty) pmParty.onclick = () => { OD.ui.closeOverlay(); openPartyManage(); };
    $('pmSettings').onclick = () => { OD.ui.closeOverlay(); OD.panelSettings.openFrom('game'); OD.router.show('settings'); };
    const pmRoom = $('pmRoom');
    if (pmRoom) pmRoom.onclick = () => {
      OD.ui.closeOverlay();
      OD.ui.confirmDlg('返回房间', '当前这场冒险到此结束（进度已写入「⏱ 自动存档」，想留固定回退点请先「保存（选槽位）」）。<br>' +
        '回到等待区后可以<b>换一本冒险书</b>再开一局——房间不散，<b>会带着全员一起回等待区</b>（AI 队友也一并带回槽位）。',
        () => {
          try { autoSave(); } catch (e) {}                                              // 退出前落一份（与「返回主菜单」同一口径）
          try { if (OD.battle && OD.battle.abortBattle) OD.battle.abortBattle(); } catch (e) {}   // 战斗中的话放弃战斗（无结算/不交 DM）
          if (OD.panelMultiplayer && OD.panelMultiplayer.returnToRoom) OD.panelMultiplayer.returnToRoom();
          else OD.router.show('main');
        }, '返回房间');
    };
    $('pmBack').onclick = () => {
      OD.ui.closeOverlay();
      OD.ui.confirmDlg('返回主菜单', '当前进度已写入「⏱ 自动存档」（下次进【🎲 开始/继续跑团】——没开服就是本机模式，' +
        '或【💾 存档管理】——即可续上）。<br>' +
        '想留一个固定回退点，请先「保存（选槽位）」。', () => {
        // 2026-08-31 修：多人必须离开房间——房主离开 → 服务端 room.closed 广播 → 客机退出回主菜单；
        // 否则房间残留（列表可见 + 可加入报错），且客机滞留冒险界面
        if (OD.net && OD.net.connected && OD.net.roomId) OD.net.leaveRoom();
        OD.router.show('main');
      }, '返回');
    };
  };

  $('btnChatSend').onclick = send;
  $('chatText').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  // 2026-08-26 阶段引擎：收敛（单人 = 点「完成本轮行动」；多人 = 房主）
  $('btnStageResolve').onclick = resolveStage;

  /* ---------------- 控制台（2026-08-29：~ 键开/关，独立于聊天的指令入口；仅房主/单人） ----------------
     2026-08-31：只认物理键 e.code === 'Backquote'；**preventDefault 阻止浏览器把 ` 输入到聚焦输入框**
     （此前 keydown 时清空太早——字符输入发生在 keypress 阶段，清完又残留） */
  document.addEventListener('keydown', e => {
    if (e.code === 'Backquote') {
      e.preventDefault();   // 2026-08-31 修：阻止 ` 字符进入输入框（聊天/控制台都不需要此字符）
      toggleConsole();
      return;
    }
    if (e.key === 'Escape' && consoleOpen()) closeConsole();
  });
  const cgo = $('consoleGo');
  if (cgo) cgo.onclick = () => consoleExec($('consoleInput').value);
  const ccl = $('consoleClose');
  if (ccl) ccl.onclick = closeConsole;

  // 两侧栏收起/展开
  $('btnFoldL').onclick = () => {
    const folded = $('sideLeft').classList.toggle('folded');
    $('btnFoldL').textContent = folded ? '▶' : '◀';
  };
  $('btnFoldR').onclick = () => {
    const folded = $('sideRight').classList.toggle('folded');
    $('btnFoldR').textContent = folded ? '◀' : '▶';
  };

  /** 2026-10-21：给区域图用的"现在能不能移动"唯一判据（图上的「前往」在动画**开始前**就拦，
      不能等 1150ms 动画走完才拦——用户会觉得"点下去明明能动"）。 */
  function mergeInFlightNow() { return mergeInFlight(OD.session.get()); }
  return { show, battleEnded, renderChat, renderSide, itemIcon, showPartyCard, openNpcDossier, openPlayerDna, levelUp, applyFeat, applySubclass, learnSpell, learnCantrip, autoLearn, autoCantrip, mergeInFlightNow,
    openPartyManage, kickPartyMember,   // 2026-10-21：房主队伍管理（移出"主角色以外"的队友）+ 测试缝
    spellDetailHtml, openLevelUp, closeLevelUpIfOpen, openTrade, openShortRest, openCamp, beginStage: newStage,
    shortRestBlockReason,   // 2026-10-09 用户第 16 项测试缝：判定与 RestRules.shortRest 的一致性回归锁
    fightNpc,   // 2026-10-09 用户第 7 条测试缝：死人不能被开战（原来只挡 'down'，'dead' 漏过去）
    devLevelUp,   // 2026-09-22 ⚡ dev 跳级（`lvup` 指令与测试共用出口；逐级走真实升级链）
    applyCantripFormula,   // 2026-09-21 法师 L3「戏法公式」（测试缝：UI 用 select，测试桩不解析 → 直调结算）
    mpIsHost, broadcastSnapshot, mpSetGenerating, mpGenDetail, mpIsGenerating,
    handleGuestEvent, mpApplySnapshot, awardXp, consoleExec, consoleLog, toggleConsole, closeConsole,
    mpTakeOverDropped, mpResetForNewRoom, mpApplySnapshot,
    offerMismatchedOwners,   // 2026-10-05 用户第 1 条：读档时"名字对不上的角色是不是你的"（测试缝）
    battleReadyBlock, memberCanFight, npcFightState,   // 2026-10-06 用户第 3 条：倒地/濒死不许开战（判据唯一真源，测试缝）
    openSaveOverlay,   // 2026-10-05 用户 I-4：战斗菜单的【💾 保存】调它（唯一保存入口，别另抄一份）
    appendArtMessage,   // 2026-11-21：AI 图作为 DM 消息接续（artSurface/artNet 用）
    // 2026-09-01 偷窃/检定（房主权威结算 + DM 响应分发 + 阶段读取——测试与指令共用出口）
    openSteal, doSteal, openRollPanel, applyDmResponse, getStage: () => stage,
    campaignOrFallback,   // 2026-10-20 真机：档案缺失时 DM 合并的兜底（测试缝）
    executeNpc,   // 2026-10-02 用户第 22 项（测试缝）：处决濒死 NPC 的唯一入口（客机会转发房主）
    /* 2026-09-24 测试缝（沿用 `getStage` 先例）：`stageAdd` 在闭包里，而"合并飞行期间登记的新事件
       必须挪进新阶段"这条竞态保护的**唯一可确定复现路径**就是"发消息后、响应回来前"同步登记一条事件
       —— 外部只能靠 `doSteal` 等间接路径，那些本身是**异步**的（要等掷骰），于是这条断言长期"赌时序"：
       单跑碰巧绿、全量一平移骰序就红（本轮全量实测 `pending=[]`，顺带挖出 carry 恒空的真 bug）。 */
    stageAdd,
    consoleBusy,   // 2026-10-14："正在跑控制台指令"标记（战斗侧据此不给事件登记合并队列）
    openTrade, doTrade, shouldReopenTrade,   // 2026-09-12 交易面板（测试缝）
    recallPendingMsg,   // 2026-09-12 撤回（测试缝——"撤回普通选项的消息 → 选项放回"）
    // 2026-09-15 客机撤回守卫（测试缝）：`mpStage` 写在闭包里，且 net 订阅是**一次性**的
    // （`subscribeNet` 的 mpSubscribed 守卫；而 `session.begin()` 内部会调 show() → 订阅，
    //  所以任何"OD.net 已就位时调 begin"的用例都会把注册机会消耗掉）⇒ 测试无法可靠地从外部设置它。
    // 给一个极小的读/写口，让守卫的判据（合并飞行中不许撤）能被真正断言到。
    guestStageStatus: () => (mpStage ? mpStage.status : null),
    setGuestStage: st => { mpStage = st ? { seq: 1, status: String(st), labels: [] } : null; },
    // 2026-09-14 运行时创作通道（测试缝）：面板是否**真的渲染出**新建的实体——数据对了但面板漏渲染
    // 正是本方案第 1 号静默风险（面板还在读 campaign.regions 就完了），必须能断言到
    openRegionPanel, worldHtml, enemyIntelHtml, regionUnlockState, travelTo,   // 2026-09-23 区域连通图：解锁判定与前进都走**唯一真源**（新图不复制判据）
    // 2026-09-29 gr180：叙事法术开锁（E2「有法术，没处放」）——区域图弹窗拿门信息、按钮回调施法
    gateInfoFor, castGateSpell, openGateSpellPanel,
    /* gr187：冒险界面「施放 / 召唤」的**结算层**（测试缝）——"0 环不扣法术位""召唤真的叫得出来"
       只能在结算层断言（上层是选目标弹层，DOM 桩点不动）。 */
    doCastOutOfCombat, doSummonOutOfCombat,
    /* 2026-09-29 gr180：尸体动作链的测试缝——`doRevive` 重名事故（点按钮静默无反应）就发生在这条链上，
       必须能在不点 DOM 的情况下直接调真实现（`npc-actions.test.js` 用它当回归锁）。 */
    reviveNpc, openReviveChooser,
    /* gr192（C4）：世界层左侧人物卡点击 → 打开调查卡（region-map 不依赖 game.js，取不到就只读降级）。 */
    inspectNpc,
    /* gr193（C1）：任务步骤 ↔ 遭遇绑定的唯一入口（测试缝——面板是 DOM，桩里点不动）。 */
    bindQuestStep,
    /* gr190：NPC 战斗结算（H5「死亡即扣 −50」的回归锁要直调真实现——死亡分支在闭包里）。 */
    settleNpcBattle,
    /* 2026-09-30 `gr188`：地面薅取（尸体/散落物）+ 召唤物详情/遣散（测试缝）——
       列表与弹层在 DOM 桩里点不动，必须能直接调真实现（npc-actions.test.js 的回归锁）。 */
    showSummonCard, dismissSummon,
    lootCorpse, lootPile, witnessLoot, groundHtml, nwCreateLoot, spawnMonsterCorpse,
    // gr181：HP 的两条口径（当前血 / 上限）——「打晕重进战斗 1/1」就是这两者被混成一条的那些地方
    npcHp, npcMaxHp,
    /* gr188：阶段条文本只显示**前 2 条**待办 ⇒ 合并队列断言必须直接读 pending（否则新事件排在末尾、
       显示里根本看不到，会写出"看着绿其实没进队列"的假绿）。 */
    stageEvents: () => (stage ? stage.pending.slice() : []),
    /* 2026-09-25 真机自检缝（用户报"区域图上面什么都没有 / NPC 全挤第一个区域"时不靠描述猜）：
       控制台敲 `copy(JSON.stringify(OD.panelGame.diagMap()))` 就能把真相贴出来。 */
    diagMap: function () {
      const s = OD.session.get();
      const camp = s && s.campaignId && OD.store.findCampaign(s.campaignId);
      const regs = s ? OD.allRegions(s, camp) : [];
      const g = s ? OD.regionGraph(s, camp) : { nodes: [], edges: [] };
      const counts = {};
      regs.forEach(r => { const n = (r.npcs || []).length; counts[n] = (counts[n] || 0) + 1; });
      return {
        version: (document.querySelector('script[src*="app.js"]') || {}).src || '',
        session: s ? { script: s.script, worldbook: s.worldbook, campaignId: s.campaignId, regionId: s.regionId, npcs: (s.npcs || []).length, chapter: s.chapter, season: s.season } : null,
        campaign: camp ? { id: camp.id, scriptId: camp.scriptId, worldbookId: camp.worldbookId, regions: (camp.regions || []).length, npcs: (camp.npcs || []).length } : null,
        regionCount: regs.length,
        firstRegion: regs[0] ? { id: regs[0].id, name: regs[0].name, npcs: (regs[0].npcs || []).length } : null,
        npcPerRegion: counts,
        graph: { nodes: g.nodes.length, edges: g.edges.length, world: [g.width, g.height], first3: g.nodes.slice(0, 3).map(n => [n.name, Math.round(n.x), Math.round(n.y)]) },
        mapOpen: !!(OD.regionMap && OD.regionMap.isOpen && OD.regionMap.isOpen()),
        mapView: OD.regionMap && OD.regionMap._view ? OD.regionMap._view() : null,
        renderedNodes: (document.getElementById('rmNodes') || {}).innerHTML ? (String(document.getElementById('rmNodes').innerHTML).match(/class="rm-node/g) || []).length : -1
      };
    },
    /* 2026-09-25 真机自检缝（用户报 `QuotaExceededError`＝存档静默失败）：
       打印存储占用明细 + 当前会话各字段体积——"到底什么把 5MB 吃满了"一眼可见。
       用法：`console.log(JSON.stringify(OD.panelGame.diagStore(), null, 1))`（`copy()` 返回 undefined 是正常的，它只写剪贴板）。 */
    diagStore: function () {
      const rep = OD.store.storageReport ? OD.store.storageReport() : { note: 'store.storageReport 不存在' };
      const s = OD.session.get();
      const fields = [];
      if (s) Object.keys(s).forEach(k => { try { fields.push({ k: k, kb: Math.round(JSON.stringify(s[k]).length / 1024) }); } catch (e) {} });
      fields.sort((a, b) => b.kb - a.kb);
      const saveTop = [];
      if (s) { try { saveTop.push({ k: '本会话合计', kb: Math.round(JSON.stringify(s).length / 1024) }); } catch (e) {} }
      return Object.assign({}, rep, {
        version: (document.querySelector('script[src*="app.js"]') || {}).src || '',
        session: s ? { campaignId: s.campaignId, slot: s.slot, npcs: (s.npcs || []).length,
          conversation: (s.conversation || []).length, total: saveTop } : null,
        sessionFields: fields.slice(0, 12)
      });
    },
    announceJoin,   // 2026-09-14：真人加入冒险 → 通知 DM（panel-multiplayer 的 mpRestoreOwner 调用）
    // 2026-09-11 世界事件日志（测试缝——沿用 getStage 先例）
    logEvent, getWorldLog, worldLogHtml, foldWarmNow, attitudeReasons, logSliceForSnapshot,
    // 2026-09-11 NPC 连续人格（测试缝）
    npcKnowsEvents, npcRegion, npcVisibleEntries, propagateReputation, markToldByMention,
    // 2026-09-11 阶段三检索（测试缝）
    retrieveWorldHistory, retrieveWarmChapters, questProgressText, logLineText,
    unlockByIds,   // 2026-09-11 阶段五：显式揭示通道
    triggerEncounter,   // 2026-09-25：章节/季节闸门就装在它里面（唯一开战入口）——测试要能直调
    chapterCtlHtml,     // 2026-09-25：章节/季节控制条（世界知识面板顶部）
    // 2026-09-07 邪术师扫荡（魔契恩泽/玄奥秘法/替换/魔能掌控——测试与结算共用出口）
    applyBoon, applyArcanum, replaceSpell, doEldritchMaster,
    doCastOutOfCombat,   // 2026-09-10：战斗外施放（冰甲等 tempHp 型挂 persist 效果——测试与客机指令共用出口）
    castOutOfCombat,   // 2026-09-24 测试缝：冒险法术面板的点击入口（自施法"死弹层"事故就发生在这一层）
    doSummonOutOfCombat,   // 2026-09-24 测试缝：战斗外召唤结算（召唤物必须继承主人 owner——"等待 host"事故）
    doShortRest,   // 2026-09-24 用户第 5 项测试缝：短休也要推进战前增益的回合（原来只经 header 按钮进）
    doLongRest,    // 2026-09-24 用户第 6 项测试缝：长期祝福**必须活过长休**（这是本功能的核心语义，必须有断言锁）
    tickWorldEffects, releaseConcOutOfCombat,   // 2026-09-24 用户第 5 项：战前增益的时间推进与专注（测试缝）
    doLevelUp };   // 2026-09-10：升级结算直调（替换法术「已学会 + 已选」——DOM stub 不解析 select，测试需绕过弹层）
  // 2026-08-29 多人同步：客机指令执行 + 快照镜像；经验发放；控制台；掉线 AI 接管；换房间重置（集成测试用）；2026-08-30 consoleLog 导出（LLM 全文日志入口）；08-31 mpApplySnapshot 导出（名称校验兜底测试用）
})();
/* 2026-11-21：联机 AI 设置/图片分发订阅（artNet 依赖 net.js，game.js 加载时 net 已就位）。 */
try { if (OD.artNet && OD.artNet.init) OD.artNet.init(); } catch (e) {}

/* ================= 模拟 DM（关键词规则，演示二次请求/线索/战斗触发） ================= */
var DM = (function () {
  const s = () => OD.session.get();
  const partyNames = () => s().party.map(p => p.name).join('、');

  const RULES = [
    { re: /伏击|袭击|有敌人|战斗|杀|打|冲/, act: 'battle',
      reply: () => '你们话音未落，灌木丛里传来窸窣声——' +
        (s().battleCount > 1 ? '又一支地精小队从侧面包抄上来！' : '三只地精尖叫着跳出树丛，挥舞着锈刀！') },
    { re: /梅拉|酒馆|老板娘/, act: 'unlock',
      reply: () => '你们在破斧酒馆的木桌前坐下。老板娘梅拉擦着杯子，右臂的旧伤疤在油灯下若隐若现。她压低声音："铁壁商行这趟货……有人在盯。"（→ 世界知识解锁）' },
    { re: /信|密信|灰羽/, act: 'unlock',
      reply: () => '货箱夹层的封蜡被撬开，密信上的字迹工整："灰羽——商队已过北哨，三日后抵城。"这封信的落款与梅拉提到过的暗号一致。（→ 世界知识解锁）' },
    { re: /狼|黑森林|森林/, act: 'unlock',
      reply: () => '林间传来低沉的嗥叫。你们拨开灌木，看见几具狼尸——颈上挂着兽人部族的骨质项圈，切口新鲜，像是被同类清理过。（→ 世界知识解锁）' },
    { re: /查看|观察|侦查|四周|搜/, act: 'text',
      reply: () => '你们四下查看：商车两辆，货箱十三只，车轮碾过湿泥。北边 200 尺外树影摇动，南边地势开阔。达人格里芬攥着缰绳，低声说："我总觉得这条路太安静了。"' },
    { re: /前进|赶路|出发|继续/, act: 'text',
      reply: () => '商队继续沿林间小道前行。车轮吱呀，达人格里芬数着里程："再走半天，就能看见因德利城的灰石城墙了。"' },
    { re: /你是谁|你是什么|DM/, act: 'text',
      reply: () => '我是你们的 DM——本原型中的模拟 DM。正式版将接入国内 API（如 DeepSeek），按 08 文档协议注入世界书与剧本上下文。' },
    { re: /帮助|怎么玩|试试/, act: 'text',
      reply: () => '试试输入：前进 / 查看四周 / 梅拉 / 密信 / 袭击。关键词会触发 DM 回复、线索解锁与战斗。' }
  ];
  const FALLBACK = [
    '风穿过树梢，商队继续赶路。达人格里芬回头看了你们一眼："有什么发现吗？"',
    '远处传来车轮与鸟鸣。队伍保持着警惕，而这条路似乎没有尽头。',
    '（模拟 DM 无法自由发挥——正式版由 LLM 驱动叙事。试试"前进"或"查看四周"。）',
    '泥地上有一串新鲜的脚印，向西消失在树丛里。要跟上去看看吗？'
  ];
  let fbIdx = 0;

  function respond(text) {
    for (const r of RULES) {
      // 2026-08-22 修复：act 全部回传（原只传 battle——shortrest/camp/levelup/cheat 分支从未触发）
      if (r.re.test(text)) return { text: r.reply(), trigger: r.act };
    }
    const t = FALLBACK[fbIdx % FALLBACK.length];
    fbIdx++;
    return { text: t, trigger: null };
  }

  return { respond };
})();
