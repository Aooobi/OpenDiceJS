/* ============================================================
   verify-reaction-panel.js · 反应面板 + 炼狱叱喝反击的**真 DOM** 守卫（2026-10-06 新增）
   ------------------------------------------------------------------
   为什么需要它：**反应面板这条链在 Node 里根本测不了** ——
   `battle-flow.test.js` 的 DOM 桩在 `getElementById('ovl')` 上返回的是**另一个空元素**
   （面板把 HTML 写进 `#overlayRoot.innerHTML`，桩不建父子树），于是
   `ovl.querySelectorAll('.reaction-btn')` 恒为空 ⇒ 面板每次都走「放弃反应」分支
   ⇒ 这条路径 0 断言、0 覆盖（正因如此，`retaliateHellish` 零表现的 bug 潜伏了一个月）。
   真机报过的：「炼狱呵斥没有声音，也没有动效」（2026-10-06 用户）。
   做法：把真实 `index.html` 拷成探针页（相对路径改 ../）+ 末尾注入探针脚本，
        用 Edge/Chrome 无头 --dump-dom 跑一遍**真实战斗**（真 DOM、真 battle.js）：
        地精攻击命中玩家 → 弹反应面板 → 点「释放炼狱叱喝」→ 断言音效/火光/飘字全在。
   ⚠ 反向验证过（2026-10-06）：把 `js/battle.js` 回到修复前，本探针 **5 条红**（音效 0 条、无 .beam、无飘字）
     —— 它不是「怎么写都绿」的空壳。
   跑法：node js/tools/verify-reaction-panel.js   （exit 0 = 全过；找不到浏览器 = 跳过并 exit 0）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'scratch', '_verify-reaction-panel.html');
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
/* file:// 下 Chrome 可能不给 localStorage（opaque origin）——与 verify-database-panel.js 同款兜底 */
const SHIM = '<script>(function(){try{localStorage.setItem("__t","1");localStorage.removeItem("__t");}' +
  'catch(e){var mem={};Object.defineProperty(window,"localStorage",{value:{getItem:function(k){return (k in mem)?mem[k]:null;},' +
  'setItem:function(k,v){mem[k]=String(v);},removeItem:function(k){delete mem[k];},' +
  'key:function(i){return Object.keys(mem)[i]||null;},get length(){return Object.keys(mem).length;}}});}})();<' + '/script>';

const PROBE = [
  'var LOG=[], PASS=0, FAIL=0;',
  'function ok(c,m){ if(c){PASS++;LOG.push("ok   "+m);} else {FAIL++;LOG.push("FAIL "+m);} }',
  'try {',
  '  var plays=[]; OD.audio.play=function(n){ plays.push(n); };   // 录音：不真放声，只记「请求了哪些音效」',
  '  var chars=[{ id:"tank", name:"战士", race:"人类", cls:"战士", avatar:"🛡", hp:60, maxHp:60, ac:16,',
  '    attackBonus:5, damageDice:"1d8", damageBonus:3, attributes:{dex:12}, spells:null }];',
  '  var party=chars;',
  '  try {',
  '    OD.session.begin({ mode:"llm", script:"旅队遇袭", worldbook:"遗忘大陆", enemies:[{type:"地精",count:2}] }, chars);',
  '    var s=OD.session.get(); if (s && s.party) party=s.party;',
  '  } catch(e){ LOG.push("note 会话建团没走通，直接用裸角色表：" + e); }',
  '  OD.battle.start({ party:party, enemies:[{type:"地精",count:2}], scene:{gridWidth:10,gridHeight:7,obstacles:[],spawns:[]}, mode:"llm" });',
  '  if (OD.router && OD.router.show) OD.router.show("battle");   // 面板可见 ⇒ token 有真实位置（beam 要量）',
  '  var core=OD.battle.getCore();',
  '  ok(!!core, "战斗核心已建立");',
  '  var tank=null, gob=null;',
  '  core.combatants.forEach(function(c){ if(c.isPlayer && !tank) tank=c; else if(!c.isPlayer && !gob) gob=c; });',
  '  ok(!!tank && !!gob, "战场上有玩家与地精");',
  '  tank.skills=(tank.skills||[]).concat([OD.SKILLS["hellish-rebuke"]]);',
  '  gob.attackBonus=99; gob.damageDiceSides=6; gob.damageBonus=2;   // 必中（本探针只看表现，不看命中率）',
  '  gob.x=tank.x+46; gob.y=tank.y;                                  // 贴脸：一定在 60 尺内',
  '  var guard=0;',
  '  while(core.currentActor && core.currentActor.id!==gob.id && guard++<12) core.endTurn();',
  '  ok(core.currentActor && core.currentActor.id===gob.id, "轮到地精行动（先攻序已推进）");',
  '  core.performAttack(gob, tank);',
  '  var btns=document.querySelectorAll(".reaction-btn");',
  '  ok(btns.length>0, "★ 被命中后弹出反应面板（按钮 " + btns.length + " 个）");',
  '  var go=null;',
  '  for(var i=0;i<btns.length;i++){ if(String(btns[i].textContent).indexOf("炼狱叱喝")>=0) go=btns[i]; }',
  '  ok(!!go, "面板上有「释放炼狱叱喝」按钮（面板文字：" + (btns.length?String(btns[0].textContent):"无") + "）");',
  '  var hp0=gob.hp;',
  '  plays.length=0;   // 只统计「点下反击之后」请求的音效（攻击本身那声不算）',
  '  if (go) go.onclick(); else if (btns.length) btns[0].onclick();',
  '  ok(plays.indexOf("beam_fire")>=0, "★ 出手有音效（beam_fire）—— 实际请求：" + plays.join(","));',
  '  ok(plays.indexOf("hit")>=0, "★ 命中音效（hit）");',
  '  ok(document.querySelectorAll(".beam").length>0, "★ 画出了火光（.beam 元素）");',
  '  var tel=document.querySelector(".token[data-uid=\x27" + gob.id + "\x27]");',
  '  ok(!!tel, "地精头像在场上（.token）");',
  '  ok(!!(tel && tel.querySelector(".float-text")), "★ 伤害飘字挂在它头上");',
  '  ok(!!(tel && (tel.querySelector(".hit-flash") || tel.classList.contains("dying"))), "★ 命中闪光 / 死亡表现");',
  '  ok(gob.hp<hp0 || gob.isDead, "反击真的结算了伤害（" + hp0 + " → " + gob.hp + "）");',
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