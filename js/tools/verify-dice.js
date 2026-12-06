/* ==== verify-dice.js · W3-10 骰台真 DOM 守卫 ====
   node js/tools/verify-dice.js
   打开骰台 / 演一个已算好的检定 / 跳过 / 结果一致 / 关闭。
   ============================================================== */
'use strict';
const path = require('path');
const { open } = require('./lib/browser.js');
(async () => {
  const url = 'file:///' + path.resolve(__dirname, '..', '..', 'index.html').replace(/\\/g, '/');
  const b = await open(url, { width: 1400, height: 950, settle: 1000 });
  let pass = 0, fail = 0;
  const ok = (c, msg) => { if (c) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.error('  ✗ ' + msg); } };
  try {
    ok(await b.evaluate("!!(OD.diceTray && OD.diceTray.enabled && OD.diceTray.enabled())"), '★ 骰台已加载并启用');
    await b.evaluate("OD.diceTray.open()");
    await new Promise(r => setTimeout(r, 350));
    const t = JSON.parse(await b.evaluate("JSON.stringify({overlay:document.querySelector('#diceOverlay')?getComputedStyle(document.querySelector('#diceOverlay')).display:null,canvas:document.querySelectorAll('#diceOverlay canvas').length,title:document.body.textContent.indexOf('自由掷骰')>=0})"));
    ok(t.overlay && t.overlay !== 'none', '★ 托盘出现（display=' + t.overlay + '）');
    ok(t.canvas > 0, '…canvas 已挂载');
    ok(t.title, '…标题含「自由掷骰」');
    /* 不 await evaluate 的 promise：showCheck 在非 instant 模式下要等动画/跳过；
       用全局槽接结果 + 主动 finish 跳过，避免无头环境卡住守卫。 */
    await b.evaluate("(function(){window.__diceResult=null;OD.diceTray.showCheck({roll:17,dice:[{sides:20,value:17,kept:true}],mod:2,total:19,dc:12,success:true,nat:'',label:'测试检定'}).then(function(v){window.__diceResult=v||{total:null};});return 'started';})()");
    await new Promise(r => setTimeout(r, 300));
    await b.evaluate("var sk=document.getElementById('diceSkipBtn');if(sk)sk.click();");
    await new Promise(r => setTimeout(r, 1200));
    const res = JSON.parse(await b.evaluate("JSON.stringify(window.__diceResult||{})"));
    ok(res.total === 19, '★ 结果一致：total=19');
    await b.evaluate("OD.diceTray.close()");
    await new Promise(r => setTimeout(r, 150));
    const closed = await b.evaluate("(function(){var o=document.querySelector('#diceOverlay');return !o||getComputedStyle(o).display==='none';})()");
    ok(!!closed, '★ 可关闭');
  } finally { await b.close(); }
  if (fail) { console.error('dice 守卫：' + pass + ' 过 / ' + fail + ' 失败'); process.exit(1); }
  console.log('✅ 骰台守卫：' + pass + ' 过 / 0 失败');
})();
