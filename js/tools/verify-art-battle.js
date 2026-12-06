/* ==== verify-art-battle.js · 怪物令牌图「真浏览器」守卫 · 2026-11-14 ==== */
/* 开源转向 W1-14（真机层）。跑法：node js/tools/verify-art-battle.js
   （exit 0 = 全过；找不到浏览器 / 还没抓图 = 跳过并 exit 0）
   ------------------------------------------------------------
   为什么需要它：Node 的 DOM 桩里 art.js 拿不到本地索引（没有 script 加载），
   "令牌真的换成图了吗"只有真浏览器能答。本工具：
     ① 把 index.html 拷成项目根的探针页（相对路径不变，assets/ 才解析得到），
        注入本次要用的 6 条索引 + 同步开一场 7 只怪的仗（6 有图 + 隐形仆役无图）；
     ② --dump-dom 断言：6 个 img.tok-img + 路径正确 + 1 个 emoji 回退；
     ③ 再删掉"狼"的索引项强制重绘，断言它回到 emoji、其余 5 张还在（回退链是活的）；
     ④ 另跑一次 --screenshot 存 scratch/_shots/art-battle.png，人眼可复核（图真的画出来了）。
   ⚠ 无头浏览器里 rAF 不一定会跑，所以重绘用 OD.battle.fitCamera()（= resetCam + renderField + renderCam，
     与真机"镜头复位"同一条代码路径），不靠帧循环。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, '_verify-art-battle.html');
const SHOTS = path.join(ROOT, 'scratch', '_shots');
const CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'
];
const browser = CANDIDATES.find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
if (!browser) {
  console.log('⚠ 没找到 Edge/Chrome —— 跳过真浏览器校验（无浏览器环境里不算失败）');
  process.exit(0);
}
const MANIFEST = path.join(ROOT, 'assets', 'manifest.json');
if (!fs.existsSync(MANIFEST)) {
  console.log('⚠ 没有 assets/manifest.json（还没抓图）—— 跳过本守卫');
  process.exit(0);
}

const FRIENDLY = ['地精', '狼', '骷髅', '兽人', '食人魔', '青年红龙'];
const IDS = ['goblin', 'wolf', 'skeleton', 'orc', 'ogre', 'young-red-dragon'];
const man = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const IDX = {};
IDS.forEach(id => {
  const it = man.items['monsterToken:' + id];
  if (it) IDX['monsterToken:' + id] = { p: 'assets/' + it.src, w: it.w, h: it.h };
});
if (!Object.keys(IDX).length) {
  console.log('⚠ manifest 里没有这 6 只怪的令牌（抓图没跑？）—— 跳过');
  process.exit(0);
}

let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SHIM = '<script>(function(){try{localStorage.setItem("__t","1");localStorage.removeItem("__t");}' +
  'catch(e){var mem={};Object.defineProperty(window,"localStorage",{value:{getItem:function(k){return (k in mem)?mem[k]:null;},' +
  'setItem:function(k,v){mem[k]=String(v);},removeItem:function(k){delete mem[k];},' +
  'key:function(i){return Object.keys(mem)[i]||null;},get length(){return Object.keys(mem).length;}}});}})();<' + '/script>';

const PROBE = [
  'var LOG=[], PASS=0, FAIL=0;',
  'function ok(c,m){ if(c){PASS++;LOG.push("ok   "+m);} else {FAIL++;LOG.push("FAIL "+m);} }',
  'function imgs(){ return document.querySelectorAll("#battleStage .token.foe img.tok-img"); }',
  'function foes(){ return document.querySelectorAll("#battleStage .token.foe"); }',
  'window.onerror=function(m){ FAIL++; LOG.push("FAIL window.onerror: "+m); };',
  'try {',
  '  var idx=' + JSON.stringify(IDX) + ';',
  '  Object.keys(idx).forEach(function(k){ OD.ART_INDEX[k]=idx[k]; });',
  '  var chars=[{ id:"tank", name:"战士", race:"人类", cls:"战士", avatar:"🛡", hp:60, maxHp:60, ac:16, attackBonus:5, damageDice:"1d8", damageBonus:3, attributes:{dex:12}, spells:null }];',
  '  OD.battle.start({ party:chars, enemies:[' + FRIENDLY.map(n => '{type:"' + n + '",count:1}').join(',') + ',{type:"隐形仆役",count:1}],',
  '    scene:{gridWidth:14,gridHeight:10,obstacles:[],spawns:[]}, mode:"llm" });',
  '  if (OD.router && OD.router.show) OD.router.show("battle");',
  '  try { OD.battle.fitCamera(document.getElementById("battleStage")); } catch(e) { LOG.push("note fitCamera: "+e.message); }',
  '  ok(!!OD.battle.getCore(), "战斗已建立");',
  '  ok(foes().length===7, "7 个敌方 token 在场上（实际 "+foes().length+"）");',
  '  var unitMon=(OD.battle.getB().units||[]).filter(function(u){return u.monId;}).length;',
  '  ok(unitMon===7, "7 个单位都带 monId（渲染层靠它找图，实际 "+unitMon+"）");',
  '  ok(imgs().length===6, "6 只有图的怪都渲染成 img.tok-img（实际 "+imgs().length+"）");',
  '  var badSrc=0, loaded=0, list=[];',
  '  for (var i=0;i<imgs().length;i++){ var im=imgs()[i]; var s=im.getAttribute("src")||"";',
  '    if (s.indexOf("assets/art/monsters/")!==0) badSrc++; if (im.complete && im.naturalWidth>0) loaded++; list.push(s); }',
  '  ok(badSrc===0, "图路径都指向 assets/art/monsters/**（坏路径 "+badSrc+" 条）");',
  '  LOG.push("note 已解码 "+loaded+"/6 张（dump 是同步的，解码常在这一刻之后；以截图为准）");',
  '  var noart=null, all=foes();',
  '  for (var j=0;j<all.length;j++){ if (!all[j].querySelector("img.tok-img")) { noart=all[j]; break; } }',
  '  ok(!!noart && !!noart.querySelector("span"), "隐形仆役（上游无图）回退 emoji span");',
  '  if (location.search.indexOf("shot") < 0) {   // 截图那一趟保留 6 张图，专门给视觉复核',
  '    delete OD.ART_INDEX["monsterToken:wolf"];',
  '    try { OD.battle.fitCamera(document.getElementById("battleStage")); } catch(e) {}',
  '    ok(imgs().length===5, "删掉狼的索引重绘后只剩 5 张图（实际 "+imgs().length+"）");',
  '    ok(foes().length===7, "…7 个单位仍在场（没有把单位删掉）");',
  '    var stillImg=0; for (var k=0;k<foes().length;k++){ if (foes()[k].querySelector("img.tok-img")) stillImg++; }',
  '    ok(stillImg===5, "其余 5 个仍是图（实际 "+stillImg+"）");',
  '  } else { LOG.push("note 截图趟：保留 6 张图（回退链由 dump 趟验）"); }',
  '  LOG.push("srcs="+list.join(" , "));',
  '} catch(e) { FAIL++; LOG.push("FAIL EXCEPTION: "+(e && e.stack ? e.stack : e)); }',
  '/* app.js 可能在 DOMContentLoaded 里把界面切回主菜单（截图会拍到主菜单）⇒ 稍后再切回战斗并重绘 */',
  'setTimeout(function(){ try { if (OD.router) OD.router.show("battle"); OD.battle.fitCamera(document.getElementById("battleStage")); } catch(e) {} }, 300);',
  'document.getElementById("probeResult").textContent="PROBE_START|"+LOG.join("|")+"|SUMMARY pass="+PASS+" fail="+FAIL+"|PROBE_END";'
].join('\n');

html = html.replace('<body>', '<body>' + SHIM);
html = html.replace('</body>', '<div id="probeResult" style="display:none">PENDING</div><script>' + PROBE + '<' + '/script></body>');
fs.writeFileSync(OUT, html, 'utf8');
const url = 'file:///' + OUT.split(String.fromCharCode(92)).join('/');

function run(args) {
  return spawnSync(browser, ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files'].concat(args),
    { encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 });
}

let res = run(['--virtual-time-budget=4000', '--dump-dom', url]);
let dom = String(res.stdout || '');
let m = /PROBE_START\|([\s\S]*?)\|PROBE_END/.exec(dom);
if (!m) {   // 有些 Edge 版本 virtual-time + dump-dom 会吐空，退回立即 dump（DOM 断言仍然有效）
  res = run(['--dump-dom', url]);
  dom = String(res.stdout || '');
  m = /PROBE_START\|([\s\S]*?)\|PROBE_END/.exec(dom);
}
if (!m) {
  console.log('❌ 浏览器没跑出结果（dom 长度 ' + dom.length + '）');
  if (res.stderr) console.log(String(res.stderr).slice(0, 800));
  console.log('--- dom 尾部 ---');
  console.log(dom.slice(-1200));
  try { fs.unlinkSync(OUT); } catch (e) {}
  process.exit(1);
}
const parts = m[1].split('|');
const summary = parts.pop();
parts.forEach(l => console.log('  ' + l));
console.log('\n' + summary);

try {
  fs.mkdirSync(SHOTS, { recursive: true });
  const shot = path.join(SHOTS, 'art-battle.png');
  const r2 = run(['--virtual-time-budget=4000', '--window-size=1600,900', '--screenshot=' + shot, url + '?shot=1']);
  console.log('截图：' + (fs.existsSync(shot) ? shot : '（失败）') + (r2.status ? ' status=' + r2.status : ''));
} catch (e) { console.log('截图失败：' + e.message); }
try { fs.unlinkSync(OUT); } catch (e) {}
process.exit(summary.indexOf('fail=0') >= 0 ? 0 : 1);
