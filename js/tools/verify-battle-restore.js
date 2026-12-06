/* ============================================================
   verify-battle-restore.js · 「战斗中存档 → 读档恢复战斗」的**真 DOM** 守卫（2026-10-06 新增）
   ------------------------------------------------------------------
   为什么需要它（比 Node 用例更硬的那一层）：
     用户真机原话：「**加载战斗中的存档，进入后队友包括自己全变红圈（敌人标识），无法操控。
     不是旧存档的缘故。**」——真根因**在 DOM 层**：`renderField` 的 token 元素是按 `data-uid` **复用**的，
     而阵营 class（`friend`/`foe`）、`onclick` 闭包、头像原来**只在创建时写一次**。
     `resume` 恢复战斗分两步：① 先用 `{units}` 通道把快照单位当**敌人**建脚手架并渲染（全员红圈 token）；
     ② 整表换成真正的玩家单位后 `render()` —— 元素被复用、class 没刷新 ⇒ 全员红圈；
     onclick 还绑着第 ① 步的旧对象 ⇒ 点自己 = 选中一个不在 core 里的幽灵 ⇒ 无法操控。
     ⚠ **数据层断言查不出它**（`isPlayer` 一直是对的），Node 桩也查不出（桩的 `battleField.innerHTML=''`
     不会像真 DOM 那样把 stage 摘掉 ⇒ 复用到的是上一场 class 恰好正确的旧元素）。
   做法：把真实 `index.html` 拷成探针页（相对路径改 ../）+ 末尾注入脚本，无头 Edge `--dump-dom`：
     真开一场 → 走**真实 UI 路径**存进槽 1 → 换一场覆盖现场 → 真实路径读档 → 数蓝圈/红圈 + 点头像看选中谁。
   ⚠ 反向验证过（2026-10-06）：把 `js/battle.js` 回退到修复前，本探针报 **friend=0 foe=7**（全员红圈）
     + 点头像选中的不是当前单位 —— 与真机症状逐条对上，不是「怎么写都绿」的空壳。
   跑法：node js/tools/verify-battle-restore.js   （exit 0 = 全过；找不到浏览器 = 跳过并 exit 0）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'scratch', '_verify-battle-restore.html');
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

let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
html = html.split('"js/').join('"../js/').split('"css/').join('"../css/');   // 探针页在 scratch/ 下
const SHIM = '<script>(function(){try{localStorage.setItem("__t","1");localStorage.removeItem("__t");}' +
  'catch(e){var mem={};Object.defineProperty(window,"localStorage",{value:{getItem:function(k){return (k in mem)?mem[k]:null;},' +
  'setItem:function(k,v){mem[k]=String(v);},removeItem:function(k){delete mem[k];},' +
  'key:function(i){return Object.keys(mem)[i]||null;},get length(){return Object.keys(mem).length;}}});}})();<' + '/script>';

const PROBE = [
  'var LOG=[], PASS=0, FAIL=0;',
  'function ok(c,m){ if(c){PASS++;LOG.push("ok   "+m);} else {FAIL++;LOG.push("FAIL "+m);} }',
  'var SCENE={gridWidth:10,gridHeight:7,obstacles:[],spawns:[]};',
  'var GOB=[{type:"地精",count:3}];',
  'try {',
  '  var chars=[{ id:"tank", name:"战士", race:"人类", cls:"战士", avatar:"🛡", hp:60, maxHp:60, ac:16, attackBonus:5, damageDice:"1d8", damageBonus:3, attributes:{dex:12}, spells:null },',
  '             { id:"rogue", name:"游侠", race:"精灵", cls:"游侠", avatar:"🏹", hp:12, maxHp:12, ac:14, attackBonus:4, damageDice:"1d6", damageBonus:3, attributes:{dex:14}, spells:null },',
  '             { id:"mage", name:"法师", race:"龙裔", cls:"法师", avatar:"🔮", hp:10, maxHp:10, ac:13, attackBonus:3, damageDice:"1d6", damageBonus:2, attributes:{dex:13}, spells:{cantrips:["firebolt"],level1:[]} },',
  '             { id:"cleric", name:"牧师", race:"矮人", cls:"牧师", avatar:"✝️", hp:11, maxHp:11, ac:15, attackBonus:4, damageDice:"1d6", damageBonus:3, attributes:{dex:15}, spells:null }];',
  '  var party=chars;',
  '  try { OD.session.begin({ mode:"llm", script:"旅队遇袭", worldbook:"遗忘大陆", enemies:[] }, chars); var s0=OD.session.get(); if (s0 && s0.party) party=s0.party; } catch(e){ LOG.push("note 会话建团没走通：" + e); }',
  '  OD.battle.start({ party:party, enemies:GOB, scene:SCENE, mode:"llm" });',
  '  if (OD.router && OD.router.show) OD.router.show("battle");',
  '  ok(!!OD.battle.getCore(), "战斗已建立");',
  '  var fri0=document.querySelectorAll("#battleStage .token.friend").length;',
  '  ok(fri0===4, "存档前基线：4 个友方蓝圈（实际 " + fri0 + "）");',
  '  /* ① 真实 UI 路径：战斗菜单「保存（选槽位）」→ 槽 1 → 保存 */',
  '  var saved=false;',
  '  try {',
  '    OD.panelGame.openSaveOverlay();',
  '    var body=document.getElementById("ovlBody");',
  '    var slots=body.querySelectorAll("[data-slot]"); var slot1=null;',
  '    for (var i=0;i<slots.length;i++){ if (slots[i].getAttribute("data-slot")==="1") slot1=slots[i]; }',
  '    if (slot1 && slot1.onclick) { slot1.onclick(); var okb=document.getElementById("svOk"); if (okb) { okb.onclick(); saved=true; } }',
  '  } catch(e){ LOG.push("note 保存面板没走通（退回 OD.session.save）：" + e); }',
  '  if (!saved) { try { OD.session.save(1,"探针"); saved=true; } catch(e){} }',
  '  var sv=OD.store.getSaves()[0];',
  '  ok(!!(sv && sv.battle && sv.battle.units && sv.battle.units.length), "★ 存档里带上了战斗现场（" + ((sv&&sv.battle&&sv.battle.units)?sv.battle.units.length:0) + " 个单位）");',
  '  ok((sv.battle.units||[]).filter(function(u){return u.isPlayer;}).length===4, "★ 存档里 4 个单位的 isPlayer 是对的（数据层不背锅——坏的是 DOM）");',
  '  /* ② 换一场，把战场覆盖 */',
  '  OD.battle.start({ party:party, enemies:GOB, scene:SCENE, mode:"llm" });',
  '  /* ③ 真实 UI 路径读档（继续游戏页 → 点槽 → loadSave → battle.resume） */',
  '  OD.panelSave.read(1);',
  '  ok(OD.router.current==="battle", "读档后停在战斗界面");',
  '  var core2=OD.battle.getCore();',
  '  var fri=document.querySelectorAll("#battleStage .token.friend").length;',
  '  var foe=document.querySelectorAll("#battleStage .token.foe").length;',
  '  ok(fri===4, "★★ 读档后 4 个队友仍是**蓝圈**（friend）—— 真机红圈 bug 的验收点（实际 friend=" + fri + " foe=" + foe + "）");',
  '  ok(foe===3, "…3 个地精仍是红圈（foe）");',
  '  var tank=null; core2.combatants.forEach(function(c){ if(c.isPlayer && !tank) tank=c; });',
  '  var tok=document.querySelector("#battleStage .token[data-uid=\'" + tank.id + "\']");',
  '  ok(!!tok, "自己的头像元素在场上（" + tank.id + "）");',
  '  if (tok && tok.onclick) tok.onclick({ stopPropagation:function(){} });',
  '  ok(OD.battle.getB().inspect===tank, "★★ 点自己的头像选中的是**当前战斗里的那个单位**（不是上一批的幽灵）—— 无法操控的验收点");',
  '  OD.store.writeSave(1, null);',
  '} catch(e) { FAIL++; LOG.push("FAIL EXCEPTION: " + (e && e.stack ? e.stack : e)); }',
  'document.getElementById("probeResult").textContent="PROBE_START|"+LOG.join("|")+"|SUMMARY pass="+PASS+" fail="+FAIL+"|PROBE_END";'
].join('\n');

html = html.replace('<body>', '<body>' + SHIM);
html = html.replace('</body>', '<div id="probeResult">PENDING</div><script>' + PROBE + '<' + '/script></body>');
fs.writeFileSync(OUT, html, 'utf8');
const url = 'file:///' + OUT.split(String.fromCharCode(92)).join('/');
const res = spawnSync(browser, ['--headless=new', '--disable-gpu', '--no-sandbox', '--dump-dom', url],
  { encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 });
const dom = String(res.stdout || '');
const m = /PROBE_START\|([\s\S]*?)\|PROBE_END/.exec(dom);
if (!m) {
  console.log('❌ 浏览器没跑出结果（dom 长度 ' + dom.length + '）');
  if (res.stderr) console.log(String(res.stderr).slice(0, 800));
  console.log('--- dom 尾部 ---');
  console.log(dom.slice(-1500));
  process.exit(1);
}
const parts = m[1].split('|');
const summary = parts.pop();
parts.forEach(l => console.log('  ' + l));
console.log('\n' + summary + (summary.indexOf('fail=0') >= 0 ? '  ✅ 真 DOM 校验通过' : '  ❌ 有失败项（见上）'));
process.exit(summary.indexOf('fail=0') >= 0 ? 0 : 1);