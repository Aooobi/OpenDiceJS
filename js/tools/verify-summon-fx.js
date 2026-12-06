/* ============================================================
   verify-summon-fx.js · 「召唤自带光源 + 环绕物件」的**真 DOM** 守卫（2026-10-06 新增）
   ------------------------------------------------------------------
   为什么需要它：MOD 特性待测表里唯一两条**零覆盖**的就是 ⑫ 召唤自带光源 / ⑭ 环绕物件
   （表里那两行是「—」）。两者都是**纯视觉**字段：
     · `summon.light{radius,color}` —— 生产者 `battle.js summonUnit`（写到 `u.light`），
       消费者 `renderField` 逐单位循环（画 `.summon-light` 光圈）；
     · `orbit{icon,count,radius}` —— 生产者 `combat-core.performSkill` 后置挂载（效果载荷 `e.orbit`），
       消费者同一个循环（画 `.orbit-icon`）。
   两头都在「元素复用 + 每帧重写」的那块代码里（2026-10-06 真机「读档全员红圈」就是这个循环的锅）
   ⇒ 用 Node 桩测等于没测（桩不建子树、量不出 style），必须上真 DOM。
   做法：真实 `index.html` 拷成探针页（相对路径改 ../）+ 末尾注入脚本，无头 Edge `--dump-dom`：
     真开一场战斗 → 造一条**与 MOD 法术同字段**的技能（summon.light + orbit）→ 走真实释放路径
     （`OD.battle.tryCastSkill`）→ 数 DOM 里的光圈/图标 + 量尺寸颜色 + 反复重画看会不会堆叠 + 移除后看会不会残留。
   跑法：node js/tools/verify-summon-fx.js   （exit 0 = 全过；找不到浏览器 = 跳过并 exit 0）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'scratch', '_verify-summon-fx.html');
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
  'var SCENE={gridWidth:10,gridHeight:7,obstacles:[],spawns:[]};',
  'try {',
  '  var chars=[{ id:"tank", name:"战士", race:"人类", cls:"战士", avatar:"🛡", hp:60, maxHp:60, ac:16,',
  '    attackBonus:5, damageDice:"1d8", damageBonus:3, attributes:{dex:12}, spells:null }];',
  '  var party=chars;',
  '  try { OD.session.begin({ mode:"llm", script:"旅队遇袭", worldbook:"遗忘大陆", enemies:[{type:"地精",count:1}] }, chars);',
  '        var s0=OD.session.get(); if (s0 && s0.party) party=s0.party; }',
  '  catch(e){ LOG.push("note 会话建团没走通：" + e); }',
  '  OD.battle.start({ party:party, enemies:[{type:"地精",count:1}], scene:SCENE, mode:"llm" });',
  '  if (OD.router && OD.router.show) OD.router.show("battle");   // 面板可见 ⇒ token 有真实布局',
  '  var core=OD.battle.getCore(), B=OD.battle.getB();',
  '  ok(!!core, "战斗核心已建立");',
  '  B.scene.obstacles=[];   // 别让随机障碍把召唤落点顶走（battle.start 会随机生成 2-4 个）',
  '  var me=null; core.combatants.forEach(function(c){ if(c.isPlayer && !me) me=c; });',
  '  ok(!!me, "战场上有玩家角色");',
  /* ⚠ 先攻序是**掷出来的**（battle.start 走 Math.random）⇒ 不能靠 endTurn 循环等玩家：
     \`endTurn\` 在敌方回合**直接 return**（phase 守卫），实测第二次跑就卡在"轮到敌人"上、
     法术被地精拿去放了（图标挂到 goblin-0 上）——探针直接对齐先攻游标，规避骰运。 */
  '  try { core._actorIndex=core.combatants.indexOf(me); core._startTurn(); }',
  '  catch(e2){ core.currentActor=me; }',
  '  ok(core.currentActor && core.currentActor.id===me.id, "轮到玩家行动（探针已对齐先攻游标）：" + (core.currentActor?core.currentActor.name:"无"));',
  '  /* 与 MOD 法术**同字段、同结算路径**的造件：summon.light（⑫）+ orbit（⑭） */',
  '  var sk={ id:"probe-summon-fx", name:"测试·发光环绕骷髅", category:"action", target:"area", consume:"action",',
  '    range:30, level:0, durationRounds:10, desc:"探针",',
  '    summon:{ id:"skeleton", count:1, light:{ radius:2, color:"#7cfc00" } },',
  '    orbit:{ icon:"💀", count:3, radius:0.6 } };',
  '  OD.SKILLS["probe-summon-fx"]=sk;',
  '  me.skills=(me.skills||[]).concat([sk]);',
  '  B.skillMode=sk;',
  '  OD.battle.tryCastSkill(null, me.x + 92, me.y);   // 真实释放：标记落点 → 自动释放（2 格内，30 尺射程内）',
  '  var summons=core.combatants.filter(function(c){ return c.summoned; });',
  '  ok(summons.length===1, "★ 召唤成功（" + summons.length + " 只）");',
  '  var su=summons[0];',
  '  ok(!!(su && su.light && su.light.radius===2), "★ summon.light 带到了单位上（生产者 summonUnit）：" +',
  '    (su && su.light ? JSON.stringify(su.light) : "无"));',
  '  var orbEff=(me.effects||[]).filter(function(e){ return e && e.orbit; });',
  '  ok(orbEff.length===1, "★ orbit 效果载荷挂在施法者身上（生产者 performSkill）：" + orbEff.length + " 条");',
  '  OD.battle.fitCamera(B.scene);   // 强制重画一帧（等价 render 的战场部分）',
  '  var lights=document.querySelectorAll(".summon-light");',
  '  ok(lights.length===1, "★⑫ 头像上画出光圈（.summon-light " + lights.length + " 个）");',
  '  var l0=lights[0];',
  '  ok(!!l0 && String(l0.style.width)==="92px" && String(l0.style.height)==="92px",',
  '    "★⑫ 半径按格换算（2 格 x 46px = 92px，实际 " + (l0?l0.style.width:"无") + "）");',
  /* ⚠ 不能断言 style 里有 "#7cfc00"：浏览器会把内联颜色**规范化**成 rgba()（实测 2026-10-06）——
     查 rgba(124,252,0,…) 才是稳的（用 computed 值，顺带覆盖"内联被 CSS 覆盖"的情形）。 */
  /* ⚠ l0 可能不存在（渲染块被改坏时）——先判空，否则 getComputedStyle 抛异常会把**后面所有断言**吞掉
     （反向验证实测：断掉光源渲染后，环绕那几条根本没跑到）。 */
  '  var bg = l0 ? String(getComputedStyle(l0).backgroundImage || l0.getAttribute("style")) : "";',
  '  ok(!!l0 && /124,\\s*252,\\s*0/.test(bg), "★⑫ 颜色按作者填的（#7cfc00 → " + bg.slice(0, 90) + "）");',
  '  ok(!!l0 && l0.parentNode && l0.parentNode.getAttribute("data-uid")===String(su.id),',
  '    "★⑫ 光圈挂在**召唤物**头上（不是施法者）：父 token = " + (l0&&l0.parentNode?l0.parentNode.getAttribute("data-uid"):"无"));',
  '  var icons=document.querySelectorAll(".orbit-icon");',
  '  ok(icons.length===3, "★⑭ 环绕 3 个图标（.orbit-icon " + icons.length + " 个）");',
  '  ok(icons.length===3 && String(icons[0].textContent)==="💀", "★⑭ 图标用作者填的 emoji（实际 " +',
  '    (icons.length?String(icons[0].textContent):"无") + "）");',
  /* 2026-10-06 真机⑭：环绕图标要**会动**（CSS 关键帧 od-orbit；半径走 --orbit-r 自定义属性） */
  '  ok(icons.length>0 && String(icons[0].getAttribute("style")).indexOf("--orbit-r")>=0, "★⑭ 图标带轨道半径自定义属性（--orbit-r）");',
  '  ok(icons.length>0 && String(getComputedStyle(icons[0]).animationName)==="od-orbit", "★⑭ 图标真的在转（computed animation-name = od-orbit）");',
  '  ok(icons.length===3 && icons[0].parentNode && icons[0].parentNode.getAttribute("data-uid")===String(me.id),',
  '    "★⑭ 图标绕的是**施法者**头像（父 token = " + (icons.length&&icons[0].parentNode?icons[0].parentNode.getAttribute("data-uid"):"无") + "）");',
  '  OD.battle.fitCamera(B.scene); OD.battle.fitCamera(B.scene);   // 反复重画',
  '  ok(document.querySelectorAll(".summon-light").length===1 && document.querySelectorAll(".orbit-icon").length===3,',
  '    "★ 反复重画不堆叠（光圈 " + document.querySelectorAll(".summon-light").length + " / 图标 " +',
  '    document.querySelectorAll(".orbit-icon").length + "）");',
  '  /* 反向验证：把两头的数据源摘掉，DOM 必须跟着清干净（幂等清理那段代码） */',
  '  core.removeEffect(me, "orbit-probe-summon-fx");',
  '  if (su) su.light=null;',
  '  OD.battle.fitCamera(B.scene);',
  '  ok(document.querySelectorAll(".summon-light").length===0, "★ 光源数据没了 ⇒ 光圈从 DOM 摘掉（反向验证）");',
  '  ok(document.querySelectorAll(".orbit-icon").length===0, "★ 环绕数据没了 ⇒ 图标从 DOM 摘掉（反向验证）");',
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
