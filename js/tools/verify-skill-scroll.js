/* ============================================================
   verify-skill-scroll.js · 「点法术后技能条滚动位置被打回原点」的**真 DOM** 守卫（2026-10-06 新增）
   ------------------------------------------------------------------
   用户真机原话（第三轮）：「战斗界面施放法术的界面，**还是**点一个法术，法术栏的滚动条直接就划到
   最左面（或者上面看你怎么理解），这个很影响测试，学徒莉娜法术比较多，就能看出来这个问题，
   有些给自己加 Buff 的，我点完按钮给我直接弹到最左边去了，我还得拉滚动条找到那个法术，再点击二次才能释放」。
   ⚠ 「还是」= 2026-10-05 修过一轮（battle.js 的 keepScroll 包住了 innerHTML 重画）但**没治住** ⇒
     本条必须用**真布局**量：.battle-skills{overflow-y:auto} + .skill-grid{grid-auto-flow:column}
     ⇒ 技能一多横向也溢出（CSS 一个轴不是 visible 时，另一个轴的 visible 会计算成 auto），
     所以 scrollLeft 与 scrollTop 都要保住。DOM 桩量不出 scrollWidth/overflow，必须真浏览器。
   跑法：node js/tools/verify-skill-scroll.js   （exit 0 = 全过；找不到浏览器 = 跳过并 exit 0）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'scratch', '_verify-skill-scroll.html');
const CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'
];
const browser = CANDIDATES.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
if (!browser) { console.log('⚠ 没找到 Edge/Chrome —— 跳过真 DOM 校验'); process.exit(0); }

let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
html = html.split('"js/').join('"../js/').split('"css/').join('"../css/');
const SHIM = '<script>(function(){try{localStorage.setItem("__t","1");localStorage.removeItem("__t");}' +
  'catch(e){var mem={};Object.defineProperty(window,"localStorage",{value:{getItem:function(k){return (k in mem)?mem[k]:null;},' +
  'setItem:function(k,v){mem[k]=String(v);},removeItem:function(k){delete mem[k];},' +
  'key:function(i){return Object.keys(mem)[i]||null;},get length(){return Object.keys(mem).length;}}});}})();<' + '/script>';

const PROBE = [
  'var LOG=[], PASS=0, FAIL=0;',
  'function ok(c,m){ if(c){PASS++;LOG.push("ok   "+m);} else {FAIL++;LOG.push("FAIL "+m);} }',
  'function done(){ document.getElementById("probeResult").textContent="PROBE_START|"+LOG.join("|")+"|SUMMARY pass="+PASS+" fail="+FAIL+"|PROBE_END"; }',
  'try {',
  '  var chars=[{ id:"mage", name:"法师", race:"高等精灵", cls:"法师", avatar:"\u{1F52E}", hp:40, maxHp:40, ac:13,',
  '    attackBonus:6, damageDice:"1d8", damageBonus:3, level:9, classes:[{cls:"法师",level:9}], attributes:{dex:14,int:18},',
  '    spells:{cantrips:["firebolt","chill-touch","shocking-grasp"],level1:["magic-missile","shield","false-life"],level2:["misty-step"],level3:["fireball"]} }];',
  '  var party=chars;',
  '  try { OD.session.begin({ mode:"llm", script:"旅队遇袭", worldbook:"遗忘大陆", enemies:[{type:"地精",count:1}] }, chars);',
  '        var s0=OD.session.get(); if (s0 && s0.party) party=s0.party; } catch(e){ LOG.push("note 会话没走通："+e); }',
  '  OD.battle.start({ party:party, enemies:[{type:"地精",count:1}], scene:{gridWidth:10,gridHeight:7,obstacles:[],spawns:[]}, mode:"llm" });',
  '  if (OD.router && OD.router.show) OD.router.show("battle");',
  '  var core=OD.battle.getCore(), B=OD.battle.getB();',
  '  ok(!!core, "战斗已建立");',
  '  var me=null; core.combatants.forEach(function(c){ if(c.isPlayer && !me) me=c; });',
  '  var many=[]; Object.keys(OD.SKILLS||{}).forEach(function(k){ if(many.length<70) many.push(OD.SKILLS[k]); });',
  '  me.skills=(me.skills||[]).concat(many);',
  '  try { core._actorIndex=core.combatants.indexOf(me); core._startTurn(); } catch(e2){ core.currentActor=me; }',
  '  OD.battle.fitCamera(B.scene);',
  '  var box=document.getElementById("battleSkills");',
  '  var btns=box.querySelectorAll(".skill-btn");',
  '  ok(btns.length>10, "技能条按钮够多（"+btns.length+" 个）");',
  '  /* ⚠ 横向滚动条**不在外层** box 上，而在内部 .skill-grid（CSS: .skill-grid{overflow-x:auto}）—— */',
  '  /* 这正是上一轮 keepScroll(box) 没治住的原因：它保的是外层（外层根本不滚）。 */',
  '  var grid=box.querySelector(".skill-grid");',
  '  ok(!!grid, "技能条里有内部滚动容器 .skill-grid");',
  '  ok(!!grid && grid.scrollWidth>grid.clientWidth, "内部网格确实横向溢出（scrollWidth "+(grid?grid.scrollWidth:0)+" > clientWidth "+(grid?grid.clientWidth:0)+"）");',
  '  grid.scrollLeft=240; box.scrollTop=0;',
  '  var before={ x:grid.scrollLeft, y:box.scrollTop };',
  '  ok(before.x>0, "内部滚动位置设进去了（grid.scrollLeft="+before.x+"）");',
  '  var target=null;',
  '  for (var i=0;i<btns.length;i++){ if(btns[i].dataset && btns[i].dataset.sid && btns[i].dataset.sid.indexOf("__")!==0){ target=btns[i]; break; } }',
  '  ok(!!target, "找到一个可点的技能按钮（"+(target?target.dataset.sid:"无")+"）");',
  '  if (target && target.onclick) target.onclick();',
  '  void box.offsetHeight;',
  '  var g2=box.querySelector(".skill-grid");',
  '  var sync={ x:(g2?g2.scrollLeft:-1), y:box.scrollTop };',
  '  ok(sync.x===before.x, "★ 点技能后**内部网格**横向位置不变（期望 "+before.x+"，实际 "+sync.x+"）");',
  '  ok(sync.y===before.y, "★ 点技能后外层纵向位置不变（期望 "+before.y+"，实际 "+sync.y+"）");',
  '  requestAnimationFrame(function(){ requestAnimationFrame(function(){',
  '    var g3=box.querySelector(".skill-grid");',
  '    var later={ x:(g3?g3.scrollLeft:-1), y:box.scrollTop };',
  '    ok(later.x===before.x, "★ 过两帧后横向仍在原位（期望 "+before.x+"，实际 "+later.x+"）");',
  '    ok(later.y===before.y, "★ 过两帧后纵向仍在原位（期望 "+before.y+"，实际 "+later.y+"）");',
  '    done();',
  '  }); });',
  '} catch(e) { FAIL++; LOG.push("FAIL EXCEPTION: " + (e && e.stack ? e.stack : e)); done(); }'
].join('\n');

html = html.replace('<body>', '<body>' + SHIM);
html = html.replace('</body>', '<div id="probeResult">PENDING</div><script>' + PROBE + '<' + '/script></body>');
fs.writeFileSync(OUT, html, 'utf8');
const url = 'file:///' + OUT.split(String.fromCharCode(92)).join('/');
const res = spawnSync(browser, ['--headless=new', '--disable-gpu', '--no-sandbox', '--dump-dom', url],
  { encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 });
const dom = String(res.stdout || '');
const m = /PROBE_START\|([\s\S]*?)\|PROBE_END/.exec(dom);
if (!m) { console.log('❌ 浏览器没跑出结果（dom 长度 ' + dom.length + '）'); process.exit(1); }
const parts = m[1].split('|');
const summary = parts.pop();
parts.forEach(l => console.log('  ' + l));
console.log('\n' + summary + (summary.indexOf('fail=0') >= 0 ? '  ✅ 真 DOM 校验通过' : '  ❌ 有失败项（见上）'));
process.exit(summary.indexOf('fail=0') >= 0 ? 0 : 1);
