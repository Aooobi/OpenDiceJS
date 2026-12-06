/* ============================================================
   od-stack.js · 对"挂死"的 node 进程抓 JS 调用栈（诊断同步死循环）
   运行：node --experimental-websocket js/tools/od-stack.js <pid>
   找 pid：tasklist | grep -i node   （占内存最大、日志不再增长的那个）
   原理：process._debugProcess(pid) 让目标进程打开 inspector（默认 9229），
         再走 CDP：Debugger.enable → Debugger.pause → 读 Debugger.paused 的 callFrames。

   为什么需要它（2026-09-12 实战）：全量回归"跑到一半无声停住"曾被当成"慢"或"promise 没 settle"。
   真正的判别法：**看心跳定时器还响不响**——不响 = 事件循环被同步阻塞 = 同步死循环，
   此时只有调试器能拿到栈（任何日志/定时器/看门狗都跑不起来）。
   本例抓到的就是 `while (children.length > 60) removeChild(firstChild)` 在测试 DOM 桩里
   因缺 firstChild 而永不收敛（见 js/test/battle-flow.test.js 的 makeEl）。

   注意：Windows 上目标若是 git-bash 启动的，inspector 标题会显示成 bash.exe——正常。
   ============================================================ */
const pid = parseInt(process.argv[2], 10);
if (!pid) { console.error('用法：node --experimental-websocket js/tools/od-stack.js <pid>'); process.exit(1); }

function http(url) {
  return new Promise((resolve, reject) => {
    require('http').get(url, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => resolve(b));
    }).on('error', reject);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  console.log('· 让目标进程打开 inspector（pid=' + pid + '）…');
  try { process._debugProcess(pid); } catch (e) { console.error('调试进程失败：' + e.message); process.exit(1); }
  let info = null;
  for (let i = 0; i < 30 && !info; i++) {
    await sleep(500);
    try {
      const list = JSON.parse(await http('http://127.0.0.1:9229/json'));
      info = list.find(t => t.webSocketDebuggerUrl);
    } catch (e) { /* 端口还没起来，继续等 */ }
  }
  if (!info) { console.error('拿不到 inspector 端点（9229 未就绪）'); process.exit(1); }
  console.log('· 连上：' + info.title);
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  let id = 0;
  const send = (method, params) => ws.send(JSON.stringify({ id: ++id, method, params: params || {} }));
  ws.onopen = () => { send('Debugger.enable'); send('Debugger.pause'); };
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Debugger.paused') {
      console.log('\n===== 卡住时的调用栈（上=最深）=====');
      (msg.params.callFrames || []).forEach((f, i) => {
        const loc = (f.url || '').replace(/^.*[\\/]/, '');
        console.log(String(i).padStart(2) + '  ' + (f.functionName || '(匿名)') + '  @ ' + loc + ':' + (f.location.lineNumber + 1));
      });
      if (!msg.params.callFrames || !msg.params.callFrames.length) console.log('（空栈——可能不在 JS 帧里）');
      ws.close();
      process.exit(0);
    }
  };
  ws.onerror = e => { console.error('WS 错误：' + (e.message || e)); process.exit(1); };
  setTimeout(() => { console.error('超时未拿到栈'); process.exit(1); }, 15000);
})();
