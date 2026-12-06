/* ============================================================
   verify-database-panel.js · 【手册与数据库】面板的**真 DOM** 回归（2026-10-01 新增）
   ------------------------------------------------------------------
   为什么必须有这个工具（AGENTS.md「桩不真藏 bug」的正面案例）：
     2026-10-01 用户第 6a 条「加一行按钮点了加 4 行」、第 3 条「搜索框点选不了、输入不了」，
     **Node 里的 DOM 桩全都验不出来**（桩的 querySelectorAll 返回空数组，收集逻辑根本不跑）。
     真机 + 无头浏览器探针一起才挖到两个真根因：
       ① 行容器与行内按钮**都叫 data-row** ⇒ collectFrom 把按钮当成行 ⇒ 1 行收集成 3 条；
       ② 标签芯片的 ✕ 带了 **data-path** ⇒ 被当成控件读成空串 ⇒ 保存时把 tags 整段删掉。
     这两类"同一条路径上挂了多个控件"的坑，只有**真 DOM** 能抓。
   做法：生成一个自包含的探针页（scratch/_verify-db-panel.html），用 Edge/Chrome 无头
     --dump-dom 跑一遍，页面自己把断言结果写成 RESULT_START|...|RESULT_END 打回来。
   跑法：node js/tools/verify-database-panel.js      （exit 0 = 全过；找不到浏览器 = 跳过并 exit 0）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'scratch', '_verify-db-panel.html');

const CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'
];
const browser = CANDIDATES.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
if (!browser) {
  console.log('⚠ 没找到 Edge/Chrome —— 跳过真 DOM 校验（这一项在无浏览器环境里不算失败）');
  process.exit(0);
}

const PAGE_SCRIPT = String.raw`var LOG = [], PASS = 0, FAIL = 0;
function ok(c, m) { if (c) { PASS++; LOG.push('ok   ' + m); } else { FAIL++; LOG.push('FAIL ' + m); } }
function eq(a, b, m) { ok(a === b, m + '（实际 ' + JSON.stringify(a) + '，期望 ' + JSON.stringify(b) + '）'); }
function H() { return document.getElementById('dbSecMod'); }        // MOD 区宿主（可增删改的那一侧）
function HO() { return document.getElementById('dbSecOfficial'); }   // 只读区宿主（官方怪/物/法同一个入口）
function Q(s) { return H().querySelector(s); }
function QA(s) { return H().querySelectorAll(s); }
function QO(s) { return HO().querySelector(s); }
function QAO(s) { return HO().querySelectorAll(s); }
try {
  var P2 = OD.panelDatabase, MD = OD.modData;
  OD.router = { show: function(){} };
  P2.refresh();
  /* ---- 2026-10-06 改版：官方只读区 + 独立【MOD】导航栏（用户第 4 条）----
     这一节必须真 DOM：按钮绑的是 onclick，Node 的 DOM 桩里 querySelectorAll 恒空 ⇒ 点不动。 */
  eq(document.querySelectorAll('#dbNav [data-sec]').length, 2, '顶部导航只剩只读区两段（📖 玩家手册 / 🔒 官方数据）');
  /* 2026-10-11：动作/能力两库也进 MOD 导航栏（⚔/⚡）——没有它们，MOD 区的「＋新建动作」进不去。 */
  eq(document.querySelectorAll('#dbModNav [data-mkind]').length, 5, '【MOD】导航栏五段（✨法术 / 👹怪物 / 🎁物品 / ⚔动作 / ⚡能力）');
  ok(document.getElementById('dbSecMod').classList.contains('gone'), '一开始 MOD 宿主是隐藏的（默认停在玩家手册）');
  document.querySelector('#dbModNav [data-mkind="monster"]').click();   // ★ 真点击
  eq(P2.current(), 'Mod', '★ 点【MOD】导航栏的「怪物」⇒ 进 MOD 区');
  eq(P2.kind(), 'monster', '…当前库 = 怪物');
  ok(!document.getElementById('dbSecMod').classList.contains('gone') && document.getElementById('dbSecOfficial').classList.contains('gone'),
    '★ 真 DOM 里宿主的 .gone 真的切了（这才是 2026-09-30 那个真机 bug 的命门）');
  ok(document.querySelector('#dbModNav [data-mkind="monster"]').classList.contains('on'), '被点的 MOD 按钮高亮');
  document.querySelector('#dbModNav [data-mkind="spell"]').click();
  eq(P2.kind(), 'spell', '再点「法术」⇒ 切回法术库');
  document.querySelector('#dbNav [data-sec="Official"]').click();
  eq(P2.current(), 'Official', '★ 点顶部「🔒 官方数据」⇒ 进只读区');
  ok(!document.getElementById('dbSecOfficial').classList.contains('gone') && document.getElementById('dbSecMod').classList.contains('gone'), '只读区宿主可见、MOD 宿主隐藏');
  P2.showMod('spell');
  var pack = MD.newPack('spell', '探针法术集');
  P2.selectSrc('spell', 'pack:' + pack.id);
  eq(MD.countOfPack('spell', pack.id), 0, '新建 MOD 是一个空集合');
  ok(H().innerHTML.indexOf('探针法术集') >= 0, '来源栏列出这个 MOD 集合');
  ok(H().innerHTML.indexOf('🔒 DND官方数据') < 0, '★ MOD 区左栏不再混进官方（官方搬到只读区了）');
  ok(H().innerHTML.indexOf('🧩 全部 MOD') >= 0, 'MOD 区左栏第一项 = 全部 MOD');
  ok(H().innerHTML.indexOf('data-act="db-newpack"') >= 0, '★ MOD 区左栏仍有「＋新建 MOD（空集合）」（集合能力一个都不能少）');
  P2.onAct('db-new', Q('[data-act="db-new"]'));
  eq(QA('[data-rowitem="classes"]').length, 1, '新建法术默认 1 行职业归属');
  P2.onAct('row-add', Q('[data-act="row-add"][data-row="classes"]'));
  eq(QA('[data-rowitem="classes"]').length, 2, '★ 点一次「＋加一行」= 2 行（原来会变成 4 行）');
  P2.onAct('row-add', Q('[data-act="row-add"][data-row="classes"]'));
  eq(QA('[data-rowitem="classes"]').length, 3, '★ 再点一次 = 3 行');
  P2.onAct('row-del', QA('[data-act="row-del"][data-row="classes"]')[1]);
  eq(QA('[data-rowitem="classes"]').length, 2, '★ 点行内 🗑 = 3 → 2 行（原来会越删越多）');
  P2.onAct('db-cancel', Q('[data-act="db-cancel"]'));
  P2.onAct('db-new', Q('[data-act="db-new"]'));
  ok(Q('[data-path="wall.length"]') === null, '没选墙 ⇒ 不暴露墙尺寸');
  ok(Q('[data-path="line.length"]') === null, '没选线形 ⇒ 不暴露线形尺寸');
  ok(Q('[data-path="radius"]') !== null, '落点/圆形 ⇒ 暴露半径');
  var shapeSel = Q('[data-path="shape"]'); shapeSel.value = 'wall'; P2.onInput({ target: shapeSel });
  ok(Q('[data-path="wall.length"]') !== null, '选墙 ⇒ 暴露墙尺寸');
  ok(Q('[data-path="radius"]') === null, '选墙 ⇒ 半径收起（不要都给出来）');
  var shapeSel2 = Q('[data-path="shape"]'); shapeSel2.value = 'line'; P2.onInput({ target: shapeSel2 });
  ok(Q('[data-path="line.length"]') !== null && Q('[data-path="wall.length"]') === null, '改线形 ⇒ 换成线形尺寸');
  ok(Q('[data-path="save.dc"]') === null, '判定方式不是豁免 ⇒ 不暴露豁免块');
  var kindSel = Q('[data-path="kind"]'); kindSel.value = 'save'; P2.onInput({ target: kindSel });
  ok(Q('[data-path="save.dc"]') !== null, '判定方式=豁免 ⇒ 暴露豁免块');
  ok(Q('[data-path="autoHit"]') === null, '「自动命中」不再是独立勾选框（由判定方式决定，第 6p 条）');
  ok(Q('[data-fixed="maxTargets"]') !== null && Q('[data-fixed="maxTargets"]').textContent === '20', '目标数上限固定 20（只读，第 6l 条）');
  var sus = Q('[data-path="sustained"]'); sus.checked = true; P2.onInput({ target: sus });
  ok(Q('[data-path="durationRounds"]') !== null, '勾了持续性法术 ⇒ 才出现持续回合数（第 6c 条）');
  var schoolSel = Q('[data-path="school"]');
  ok(schoolSel.innerHTML.indexOf('塑能学派') >= 0, '★ 职业选了法师 ⇒ 学派候选 = 法师的子职业（8 个学派）');
  ok(schoolSel.textContent.indexOf('法师 · ') >= 0, '学派选项带职业前缀（中文标签）');
  ok(Q('[data-path="save.stats"]').multiple === true, '豁免属性是多选下拉（依次豁免）');
  ok(Q('[data-path="appliesTo.creatureTypes"]').multiple === true, '目标筛选：生物类型多选下拉（第 6m 条）');
  ok(Q('[data-path="appliesTo.excludeTypes"]').multiple === true, '目标筛选：排除生物类型');
  ok(Q('[data-path="advantageVs"]').multiple === true && Q('[data-path="advantageVs"]').textContent.indexOf('攻击优势') >= 0, '对含此 tag 的目标才优势 = 中文多选下拉（第 6o 条）');
  ok(Q('[data-path="save.type"]').tagName === 'SELECT', '伤害类型是下拉');
  ok(Q('[data-path="damageDiceSides"]').type === 'number', '伤害骰面是数字输入框（带上下按钮）');
  ok(Q('[data-rows="damageParts"]') === null, '多段伤害那一行已删（被「每回合可打几发」+「可集中同一目标」包进去，第 6q 条）');
  ok(Q('[data-path="wall.minLength"]') === null, '半球罩等未实现项不再暴露');
  P2.onAct('db-cancel', Q('[data-act="db-cancel"]'));
  /* ---- 只读区（用户第 4 条：官方 = 只读，怪 / 物 / 法**同一个入口**）---- */
  P2.selectSrc('spell', 'official');
  eq(P2.current(), 'Official', 'selectSrc(…, official) 落在**只读区**（不是 MOD 区）');
  /* 2026-10-10 片 5（能力层）：只读区从三库扩到**五库**（＋ ⚔ 动作 / ⚡ 能力）——
     与 MOD_NAV 一致；这条断言就是"面板导航有没有把新两类露出"的钉子。 */
  ok(QAO('[data-act="db-offkind"]').length === 5, '只读区左栏五个库入口（官方怪 / 物 / 法 / 动作 / 能力）');
  ok(QO('[data-act="db-new"]') === null, '★ 只读区没有「＋新建」（官方一个字节都不许加）');
  ok(QO('[data-act="db-edit"]') === null && QO('[data-act="db-del"]') === null, '★ 只读区一屏里没有编辑 / 删除入口');
  var kw = QO('[data-flt="kw"]');
  P2.onRoot({ target: kw });
  ok(QO('[data-flt="kw"]') === kw, '★ 只读区：点搜索框不会把它重渲染掉（点选得了）');
  kw.value = '火球'; P2.onInput({ target: kw });
  var kw2 = QO('[data-flt="kw"]');
  ok(kw2 === kw, '★ 输入时输入框还是同一个节点（打字不会断）');
  ok(kw2.value === '火球', '输入值留在框里');
  ok(QO('.db-rows').innerHTML.indexOf('火球术') >= 0, '只读区列表按关键词过滤');
  ok(QO('.db-rows').innerHTML.indexOf('badge green') < 0, '★ 只读区列表里没有 🧩 MOD 条目（两区彻底分开）');
  var rowsNode = QO('.db-rows'), row0 = QO('.db-row');
  P2.onAct('db-pick', row0);
  ok(QO('.db-rows') === rowsNode, '★ 点条目只换详情，列表 DOM 原地不动（滚动条不跳回顶部）');
  ok(row0.classList.contains('on'), '被点的那条高亮');
  ok(QO('.db-detail').textContent.length > 4, '详情有内容');
  ok(QO('.db-detail').innerHTML.indexOf('⧉ 复制为 MOD') >= 0, '只读区唯一的出口 =「⧉ 复制为 MOD」');
  ok(QO('.db-detail').innerHTML.indexOf('data-act="db-edit"') < 0 && QO('.db-detail').innerHTML.indexOf('data-act="db-del"') < 0,
    '★ 只读区详情没有编辑 / 删除入口（官方的索引数据一个字节都不改）');
  /* 同一个入口下换库：点「官方怪物」⇒ 右边两栏换成怪物，宿主不换 */
  P2.onAct('db-offkind', HO().querySelector('[data-act="db-offkind"][data-kind="monster"]'));
  eq(P2.kind(), 'monster', '★ 只读区里点「官方怪物」⇒ 同一个入口下换库');
  ok(!document.getElementById('dbSecOfficial').classList.contains('gone') && QO('[data-flt="cr"]') !== null,
    '…宿主还是只读区那个，工具栏跟着换成怪物的 CR 筛选');
  P2.showOfficial('spell');
  P2.selectSrc('spell', 'pack:' + pack.id);   // 回到 MOD 区 + 探针集合（下面是复制官方 → 保存那条链）
  P2.copyOfficial('spell', 'fireball');
  eq(P2.edit.rec.kind, 'attack', '复制火球术：判定方式反推为攻击检定');
  var nameInp = Q('[data-path="name"]'); nameInp.value = '探针火球MOD';
  var copyId = P2.edit.rec.id;
  var rec2 = P2.collectFrom('spell', H());
  eq(JSON.stringify(rec2.tags), JSON.stringify(['fire']), '★ 收集表单后元素标签还在（芯片 ✕ 不再冒充控件）');
  eq(JSON.stringify((rec2.groundFx || {}).tags), JSON.stringify(['fire', 'difficult-terrain', 'burning']), '★ 地面效果标签也还在');
  ok((rec2.groundFx || {}).save === undefined, '★ 没勾的布尔字段不造幻影容器（否则地形会突然开始豁免）');
  ok(P2.save('spell', H()) === true, '保存 MOD 成功');
  var live = MD.findMod('spell', copyId);
  var offi = OD.SKILLS['fireball'];
  var bad = Object.keys(offi).filter(function(k){ return ['id','name','desc'].indexOf(k) < 0 && JSON.stringify(live[k]) !== JSON.stringify(offi[k]); });
  ok(bad.length === 0, '★ 复制官方 → 保存后与官方逐字段一致（差异：' + bad.join(',') + '）');
  ok(MD.countOfPack('spell', pack.id) === 1, '新法术落进选中的集合');
  ok(OD.SPELLS.wizard.level3.some(function(x){ return x.id === copyId; }), '进车卡表（法师 3 环）');
  ok(!!OD.SKILLS[copyId], '进战斗技能表');
  P2.copyOfficial('spell', 'burning-hands');
  eq(P2.edit.rec.kind, 'save', '复制燃烧之手：判定方式反推为目标豁免（不能默认成攻击检定，否则一保存就删掉豁免块）');
  eq((P2.edit.rec.save || {}).stat, 'dex', '豁免属性带过来');
  eq(JSON.stringify((P2.edit.rec.save || {}).stats), JSON.stringify(['dex']), '★ 老的单值豁免属性自动进多选（依次豁免）');
  P2.copyOfficial('spell', 'magic-missile');
  eq(P2.edit.rec.kind, 'auto', '复制魔法飞弹：判定方式反推为自动命中');
  eq(P2.edit.rec.multi, 3, '★ 多段 = 3 枚飞弹（第 6q 条说的"其他选项包进去了"）');
  eq(P2.edit.rec.stack, true, '★ 多段可集中同一目标');
  /* ---- 2026-10-02 A2：MOD 集合**跨库** + 「📦 移动到…」面板内选择器（替掉 window.prompt） ----
     DOM 桩验不出"点一下真的动了吗"（探针存在的理由），这两条必须真 DOM 跑：
     ① 跨库列表（怪物栏建的集合在法术栏可见/可选）；② 选择器渲染 + 点击真的移动。 */
  var monPack = MD.newPack('monster', '探针怪物集');
  P2.edit.on = false;
  P2.selectSrc('spell', 'pack:' + monPack.id);
  ok(H().innerHTML.indexOf('探针怪物集') >= 0, '★ 法术栏的来源栏列出**跨库**集合（怪物栏建的）');
  ok(Q('[data-act="db-new"]') !== null && Q('[data-act="db-new"]').disabled === false,
    '★ 选中跨库集合后「＋新建法术」可用（一个 MOD = 一整套：怪 + 法同装）');
  P2.selectSrc('spell', 'pack:' + pack.id);
  P2.onAct('db-pick', Q('[data-act="db-pick"][data-id="' + copyId + '"]'));
  var moveBtn = Q('[data-act="db-move"]');
  ok(!!moveBtn, '详情里有「📦 移动到…」按钮');
  P2.onAct('db-move', moveBtn);
  ok(Q('.db-detail').innerHTML.indexOf('移动到') >= 0, '★ 详情栏整块换成集合选择器（真 DOM 里确实渲染出来了，不再 window.prompt）');
  var moveRows = QA('[data-act="db-move-ok"]');
  ok(moveRows.length >= 2, '选择器列出全部集合 + 未归类（' + moveRows.length + ' 行）');
  ok(Array.prototype.some.call(moveRows, function (r) { return r.textContent.indexOf('未归类') >= 0; }), '有「未归类」那一行');
  var targetRow = Array.prototype.filter.call(moveRows, function (r) { return r.getAttribute('data-id') === monPack.id; })[0];
  ok(!!targetRow, '跨库集合是可选目标之一');
  P2.onAct('db-move-ok', targetRow);
  ok(!!MD.findMod('spell', copyId) && MD.findMod('spell', copyId).pack === monPack.id, '★ 真 DOM 里点一下就移动成功');
  ok(MD.packCounts(monPack.id).spell === 1, 'packCounts 认得跨库的那条法术');
  /* 「未归类」：把条目移出所有集合 */
  P2.onAct('db-move', Q('[data-act="db-move"]'));
  var noneRow = Array.prototype.filter.call(QA('[data-act="db-move-ok"]'), function (r) { return r.getAttribute('data-id') === ''; })[0];
  ok(!!noneRow, '「未归类」那一行带空 data-id（= 移出所有集合）');
  P2.onAct('db-move-ok', noneRow);
  ok((MD.findMod('spell', copyId).pack || '') === '', '★ 点「未归类」= 移出所有集合');
  /* ---- 2026-10-02 gr208（H4）：MOD 法术派生的卷轴在物品栏里的身份 ---- */
  var scrollPack = MD.newPack('spell', '探针卷轴集');
  var scRec = MD.formDefaults('spell', scrollPack.id);
  scRec.id = 'mod-spell-domprobe'; scRec.name = '探针卷轴法术'; scRec.category = 'spell';
  scRec.classes = [{ cls: 'wizard', level: 3 }];
  MD.derive('spell', scRec);
  OD.store.saveMod('spell', scRec);
  MD.applyOne('spell', scRec);
  var scId = 'scroll-mod-spell-domprobe';
  ok(!!OD.findItem(scId), '★ MOD 法术派生出了卷轴（findItem 查得到 ⇒ 商人/背包/DM grants 都认得）');
  ok(OD.findItem(scId).cost === '150 gp', '★ 卷轴按 3 环定价（环级同步修好后才是 150 而不是 50）');
  P2.select('item', scId);
  /* ⚠ 探针里的 Q()/H() 是**MOD 区**的快捷方式；派生卷轴是 mod:false ⇒ select() 把它落在**只读区**
     （它同样只读：改它的入口在 MOD 区的法术那边），所以这一条要读 #dbSecOfficial 的详情。 */
  var itemSec = document.getElementById('dbSecOfficial');
  var scDet = itemSec ? itemSec.querySelector('.db-detail').innerHTML : '';
  ok(P2.current() === 'Official' && P2.kind() === 'item', '派生卷轴落在只读区的**物品**库（它没有编辑入口）');
  ok(scDet.indexOf('派生') >= 0, '★ 只读区物品里标出「派生卷轴」（不冒充官方数据）');
  ok(scDet.indexOf('data-act="db-copy"') < 0 && scDet.indexOf('data-act="db-del"') < 0,
    '★ 派生卷轴没有复制/删除入口（改它的地方在法术那边）');
  OD.store.deleteMod('spell', scRec.id);
  MD.removeOne('spell', scRec.id);
  MD.deletePack('spell', scrollPack.id);
  /* ============ 2026-10-11 真机 A4：点目录任一项，左栏滚动条弹回顶部（第二版修）============
     这一节**只有真 DOM 能验**：Node 桩没有布局，scrollTop 恒 0（第一版修完真机依旧复现就是这个盲区）。
     探针页现在引了真实 style.css ⇒ .phb-tree / .phb-body 自带 max-height + overflow:auto，是**真滚动容器**。 */
  document.querySelector('#dbNav [data-sec="Phb"]').click();
  eq(P2.current(), 'Phb', '★ 点顶部「📖 玩家手册」⇒ 进手册区');
  var phbHost = document.getElementById('dbSecPhb');
  ok(!!OD.PHB && !!OD.PHB.docs && OD.PHB.docs.length > 0, '★ phb.js 已加载（真机同款数据源）');
  ok(!!phbHost.querySelector('.phb-tree') && !!phbHost.querySelector('.phb-body'), '手册区渲染出目录树 + 正文两栏');
  var docNodes = phbHost.querySelectorAll('.phb-doc');
  ok(docNodes.length > 1, '目录里列出多篇（实际 ' + docNodes.length + '）');
  /* 先打开**正文最长**的一篇（保证右侧滚得起来），再点另一篇同样长的 */
  var phbBlocks = {};
  (OD.PHB.docs || []).forEach(function (d) { phbBlocks[d.id] = (d.blocks || []).length; });
  var phbIds = [];
  Array.prototype.forEach.call(docNodes, function (n) { var id = n.getAttribute('data-id'); if (phbIds.indexOf(id) < 0) phbIds.push(id); });
  phbIds.sort(function (a, b) { return (phbBlocks[b] || 0) - (phbBlocks[a] || 0); });
  function phbNode(id) { return phbHost.querySelector('.phb-doc[data-id="' + id + '"]'); }
  function phbCur() { var on = phbHost.querySelector('.phb-doc.on'); return on ? on.getAttribute('data-id') : ''; }
  phbNode(phbIds[0]).click();   // ★ 真点击（走 #panel-database 上的委托）
  eq(phbCur(), phbIds[0], '★ 点目录真的换页了（第一跳）');
  var phbTree = phbHost.querySelector('.phb-tree');
  phbTree.scrollTop = 60;
  ok(phbTree.scrollTop > 0, '目录栏真的能滚动（夹具成立，不是假绿；实际 ' + phbTree.scrollTop + '）');
  var phbBody = phbHost.querySelector('.phb-body');
  phbBody.scrollTop = 80;
  ok(phbBody.scrollTop > 0, '正文栏也真的能滚动（夹具成立；实际 ' + phbBody.scrollTop + '）');
  phbNode(phbIds[1]).click();   // ★ 点另一篇（会整块重画）
  eq(phbCur(), phbIds[1], '★ 第二跳也真的换页了（不是"什么都没发生"）');
  eq(phbHost.querySelector('.phb-tree').scrollTop, 60, '★★ 换页后**左栏滚动位置保留**（真机 A4：原来弹回顶部）');
  eq(phbHost.querySelector('.phb-body').scrollTop, 80, '★★ 换页后右栏滚动位置也保留');
  /* ============ 2026-10-11 用户：法术详述的排版（条目名 / 元数据各归各位）============ 
     用户原话：「1~x环法术那里，甚至只有第一个法术名字是加粗加大显示的，规整一下」。
     生成期已把条目切成 h3(entry) + list(meta)，这里验**真 DOM 里真的那样画**（真实 style.css 已引入）。 */
  var spellNode = phbHost.querySelector('.phb-doc[data-id="魔法/法术详述/1环"]');
  ok(!!spellNode, '目录里有「魔法/法术详述/1环」');
  if (spellNode) {
    spellNode.click();   // ★ 真点击
    eq(phbCur(), '魔法/法术详述/1环', '★ 点进去（真点击）');
    var entries = phbHost.querySelectorAll('.phb-entry');
    ok(entries.length >= 40, '★ 每个法术一个条目名（实际 ' + entries.length + '）——原来只有第一个又粗又大');
    eq(phbHost.querySelector('.phb-h1').textContent, '1环', '★ 页首是**文档标题**（1环），不再拿第一个法术名冒充标题');
    var firstEntry = entries[0];
    eq((firstEntry.textContent || '').replace(/\s+/g, ''), '警报术Alarm', '★ 首条 = 中文名 + 拉丁名（同一行）');
    var enSpan = firstEntry.querySelector('.phb-en');
    ok(!!enSpan && (enSpan.textContent || '').indexOf('Alarm') >= 0, '…拉丁名在 .phb-en 里（小字灰，不跟中文挤）');
    var metas = phbHost.querySelectorAll('.phb-meta');
    ok(metas.length >= 40, '★ 每条法术的元数据成组（实际 ' + metas.length + '）');
    var keys = phbHost.querySelectorAll('.phb-meta .phb-k');
    ok(keys.length >= 100, '…元数据行的「标签」单独成元素（实际 ' + keys.length + '，金色小标）');
    ok(String(phbHost.querySelector('.phb-body').innerHTML).indexOf('你祈求“乌黯之饥渴DarkHunger”') >= 0,
      '★ 被源文件切断的描述碎片拼回了正文（原来当元数据行显示）');
  }
  /* ============ 2026-10-11 用户「不光是法术 都检查一下」：全书两处通病 =============
     ① 源 txt 一行一段（原来把连续长行拼成一坨）；② 父章节标题冒充本篇标题（30 篇子职业）。 */
  var divNode = phbHost.querySelector('.phb-doc[data-id="职业/法师/预言学派"]');
  ok(!!divNode, '目录里有「职业/法师/预言学派」');
  if (divNode) {
    divNode.click();
    eq((phbHost.querySelector('.phb-h1') || {}).textContent, '预言学派', '★ 页首 = 自己的篇名（父章节标题不再冒充）');
    eq((phbHost.querySelector('.phb-h2') || {}).textContent, '奥术传承Arcane Traditions', '…章节标题降为 h2，且折行的拉丁名接回来了');
    ok(phbHost.querySelectorAll('.phb-p').length >= 5, '★ 正文「一段一块」（源 txt 一行一段；实际 ' + phbHost.querySelectorAll('.phb-p').length + ' 段）');
  }
  P2.showMod('spell');   // 收尾：回到 MOD 区的法术库（2026-10-06 改版后没有 showSection('Spell') 了）   [A4 块见上]
} catch (e) { FAIL++; LOG.push('FAIL EXCEPTION: ' + (e && e.stack ? e.stack : e)); }
document.getElementById('result').textContent = 'RESULT_START|' + LOG.join('|') + '|SUMMARY pass=' + PASS + ' fail=' + FAIL + '|RESULT_END';`;;
const H = [];
const P = s => H.push(s);
/* 2026-10-11 A4：补真实样式表 —— 滚动位置类断言**必须有布局**（无 CSS 时容器不可滚动、scrollTop 恒 0，
   第一版修完真机仍复现就是这个盲区）。本页断言全是 class / innerHTML / 属性级，引 CSS 不影响它们。 */
P('<!doctype html><html><head><meta charset="utf-8"><title>verify-db-panel</title>');
P('<link rel="stylesheet" href="../css/style.css">');
/* 2026-11-24：PHB 的滚动断言需要 page-database.css 的 .phb-tree/.phb-body max-height；
   探针页原来只引了 style.css（注释说\"真实 style.css 自带 max-height\"已过时）⇒ 4 条滚动断言假红。 */
P('<link rel="stylesheet" href="../css/page-database.css">');
/* 生产 v6 版式给 .phb-tree 加了 overflow:auto；探针页没有 data-v6，补一条只为让滚动夹具成立。 */
P('<style>.phb-tree{overflow:auto}</style>');
P('</head><body>');
P('<div id="result">PENDING</div>');
P('<div id="panel-database">');
/* W7：这个探针测的是 **MOD 数据层/表单模型**（老档兼容），显式打开开关；
   生产默认 FEATURES.mod=false，index.html 里没有 MOD 入口。 */
P('<script>window.OD=window.OD||{};OD.FEATURES={mod:true,comfy:true,codexReadonly:true};<' + '/script>');
/* 2026-10-06 改版后的骨架：只读区两段（#dbNav）+ 【MOD】导航栏三段（#dbModNav）+ 三个宿主 */
P('  <nav id="dbNav"><button data-sec="Phb">a</button><button data-sec="Official">b</button></nav>');
/* ⚠ 探针页骨架必须与 index.html 同步（这里少一颗，下面"五段"断言就假红）——2026-10-11 补 ⚔动作 / ⚡能力。 */
P('  <nav id="dbModNav"><button data-mkind="spell">s</button><button data-mkind="monster">m</button><button data-mkind="item">i</button><button data-mkind="action">a</button><button data-mkind="ability">b</button></nav>');
P('  <section id="dbSecPhb"></section><section id="dbSecOfficial" class="gone"></section>');
P('  <section id="dbSecMod" class="gone"></section>');
P('  <footer><button id="btnDbBack">back</button><span id="dbStat"></span><button id="btnDbExport">e</button><button id="btnDbImport">i</button><input type="file" id="dbImportFile"></footer>');
P('</div>');
P('<script>');
P('(function(){ var ok=false; try{ localStorage.setItem("__t","1"); ok=true; }catch(e){}');
P('  if(!ok){ var mem={}; Object.defineProperty(window,"localStorage",{value:{getItem:function(k){return (k in mem)?mem[k]:null;},setItem:function(k,v){mem[k]=String(v);},removeItem:function(k){delete mem[k];},key:function(i){return Object.keys(mem)[i]||null;},get length(){return Object.keys(mem).length;}}}); } })();');
P('<' + '/script>');
/* 2026-10-11 A4：玩家手册目录区也要真 DOM 覆盖（点目录后滚动位置）⇒ 补加载 phb.js（1.2MB，本地文件无妨）。 */
['data.js', 'monsters.js', 'scrolls.js', 'items-official.js', 'spells.js', 'db-extra.js', 'phb.js', 'ui.js', 'kv-store.js', 'store.js', 'mod-data.js', 'panel-database.js'].forEach(f => {
  P('<script src="../js/' + f + '"><' + '/script>');
});
P('<script>');
P(PAGE_SCRIPT);
P('<' + '/script>');
P('</body></html>');

fs.writeFileSync(OUT, H.join('\n'), 'utf8');
const url = 'file:///' + OUT.replace(/\\/g, '/').replace(/ /g, '%20');
const res = spawnSync(browser, ['--headless=new', '--disable-gpu', '--no-sandbox', '--dump-dom', url], { encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 });
const dom = String(res.stdout || '');
const m = /RESULT_START\|([\s\S]*?)\|RESULT_END/.exec(dom);
if (!m) {
  console.log('❌ 浏览器没跑出结果（dom 长度 ' + dom.length + '）');
  if (res.stderr) console.log(String(res.stderr).slice(0, 800));
  process.exit(1);
}
const parts = m[1].split('|');
const summary = parts.pop();
parts.forEach(l => console.log('  ' + l));
console.log('\n' + summary + (summary.indexOf('fail=0') >= 0 ? '  ✅ 真 DOM 校验通过' : '  ❌ 有失败项（见上）'));
process.exit(summary.indexOf('fail=0') >= 0 ? 0 : 1);
