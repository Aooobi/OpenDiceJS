/* ============================================================
   net.js · 多人联机传输层（浏览器端 WebSocket 客户端）
   职责边界：只做"连接与消息传输"，业务规则全在 game.js/panel-multiplayer.js。
   —— 方法即指令：客机操作 = 事件广播（sendToHost）→ 房主串行执行 → 结果广播回房间。
   —— API 单点：LLM 请求只在房主浏览器发起，客机零配置。
   协议（与 server.js 约定，JSON 文本帧）：
     C→S: {type:'room.list'|'room.create'|'room.join'|'room.leave'|'app', to:'host'|'room', kind, data}
     S→C: {type:'room.list'|'room.created'|'room.joined'|'players.update'|'player.leave'|'err'|'app', ...}
   应用消息 kind（房主权威世界）：
     客机→房主: 'player.event'（阶段事件，带 player 名）/ 'player.char'（角色 JSON）/ 'player.busy'（{label}）
     房主→房间: 'msg.dm'/'msg.player'/'msg.sys'（消息流）/ 'stage.*'（阶段条）/ 'snapshot'（世界快照）
                / 'battle.start'/'battle.end'（战斗广播）/ 'game.start'（开团广播）
   ============================================================ */
var OD = window.OD || {};

OD.net = (function () {
  let ws = null;
  let state = 'idle';            // idle / connecting / connected / disconnected
  let me = null;                 // { name, isHost }
  let roomId = null;
  let players = [];              // [{ name, host }]
  let reconnectLeft = 0;
  const appCbs = {};             // kind → [cb]
  const protoCbs = {};           // 协议 type → [cb]（内部消息如 err）

  /* ---------------- 底层连接 ---------------- */
  let attemptSeq = 0;        // 连接代数：disconnect / 换地址都会 ++，旧 socket 的回调一律作废
  let attemptPending = null; // 正在跑的那次连接（Promise）——同一地址复用，不叠第二条 socket
  let attemptReject = null;  // 它的 reject（disconnect 时据此结束等待，别让调用方永久挂住）
  let attemptUrl = '';

  function connect(url) {
    /* 2026-10-02 用户真机（多人面板第 1 项）：**已经连着时也要发一次 status**。
       原来这里直接 return，一个事件都不发 —— 面板重画（innerHTML 重建徽章）之后拿不到任何 status，
       徽章就永远停在「⚪ 未连接」，点【连接】也不动（用户："服务器跑的时间久了，⚪ 未连接 不变 🟢 已连接"）。 */
    if (ws && ws.readyState === WebSocket.OPEN) {
      state = 'connected';
      notify('status', { state });
      return Promise.resolve(true);
    }
    /* 2026-10-21 任务 B1（自动探测重连）：**同一次连接只开一条 socket**。
       自动探测 / 用户点【连接】/ 进页面自动连 三路可能同时到达 —— 原来每路各开一条，
       `ws` 互相覆盖，先失败的那条 onclose 又把 state 打回 disconnected
       （表现就是"明明连上了徽章还显示未连接 / 创建房间没反应"）。
       同地址 ⇒ 复用同一个 attempt；换地址 ⇒ 先作废旧的那次。 */
    if (attemptPending && attemptUrl === url) return attemptPending;
    if (attemptPending) disconnect();
    const my = ++attemptSeq;
    const run = new Promise((res, rej) => {
      attemptReject = rej;
      let resolved = false;
      state = 'connecting';
      notify('status', { state });
      const open = () => {
        if (my !== attemptSeq) return;                 // 已被更新的连接/断开取代
        let sock = null;
        try { sock = new WebSocket(url); } catch (e) { state = 'disconnected'; notify('status', { state }); rej(e); return; }
        ws = sock;
        sock.onopen = () => {
          if (my !== attemptSeq) { try { sock.close(); } catch (e) {} return; }
          state = 'connected';
          reconnectLeft = 3;
          resolved = true;
          notify('status', { state });
          res(true);
        };
        sock.onmessage = ev => {
          let msg;
          try { msg = JSON.parse(ev.data); } catch (e) { return; }
          handle(msg);
        };
        sock.onerror = () => {};
        sock.onclose = () => {
          if (ws === sock) ws = null;
          if (my !== attemptSeq) return;               // 旧尝试的回调不许改状态（僵尸连接的真凶）
          const was = state;
          state = 'disconnected';
          if (was === 'connected') {
            // 运行中断线：通知 UI（不自动重连——跑团节奏慢，手动重连更可控）
            roomId = null; players = [];
            notify('status', { state });
            notify('close', {});
          } else if (!resolved && reconnectLeft > 0) {
            // 连接失败重试（最多 3 次）
            reconnectLeft--;
            setTimeout(() => { if (my === attemptSeq && state === 'disconnected') { state = 'connecting'; notify('status', { state }); open(); } }, 800);
          } else {
            notify('status', { state });
            rej(new Error('无法连接服务器'));
          }
        };
      };
      reconnectLeft = 3;
      open();
    });
    attemptUrl = url;
    attemptPending = run.then(v => { attemptPending = null; attemptReject = null; attemptUrl = ''; return v; },
      e => { attemptPending = null; attemptReject = null; attemptUrl = ''; throw e; });
    return attemptPending;
  }

  /* 2026-10-05 用户第 3 条复现（真机："即便加了再拉一次，房主这边就是没有弹请求"）：
     连接断了以后 send() 原来**只是静默返回 false** —— save.download / player.claim / battle-op 的调用方
     全都当它发出去了 ⇒ 表现就是"点了按钮什么都没发生、两边都没有任何提示"。
     现在：控制台留痕 + notify('sendfail')（panel-multiplayer 收到会 toast），让"消息到底发出去没有"可见。 */
  function send(msg) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      const kind = (msg && (msg.kind || msg.type)) || '?';
      try { console.warn('[联机] 消息未发出（连接已断开）：' + kind); } catch (e) {}
      notify('sendfail', { kind });
      return false;
    }
    trace('→ ' + (msg.to === 'host' ? '房主' : msg.to === 'room' ? '房间' : ''), msg.kind || msg.type);
    ws.send(JSON.stringify(msg));
    return true;
  }
  /* 2026-10-05：消息留痕（高频大包跳过）——"客机发了没有 / 房主收到没有"一眼能从控制台看出来。 */
  const QUIET_KINDS = { 'battle.state': 1, 'battle.anim': 1, 'snapshot': 1, 'llm.log': 1, 'players.update': 1 };
  function trace(dir, kind) {
    if (QUIET_KINDS[kind]) return;
    try { console.log('[联机] ' + dir + ' ' + kind); } catch (e) {}
  }
  /** LLM 日志上报（2026-08-30 弃代理后）：浏览器直连 DeepSeek，请求/回复全文经 WS 送服务器终端打印；
      未连接服务器时返回 false 静默跳过（F12 devtools console 仍可看全文） */
  function sendLog(title, body, isErr) {
    /* 2026-11-21 用户真机：「一直显示 LLM 请求消息未发出」——
       这句其实是**日志上报**的 WS 失败，不是 LLM HTTP 请求失败。
       单人/未建房时本来就不该走 WS；llm.js 的 logPost 会 POST /api/llmlog 落盘+打印。
       ⇒ 没连接时静默返回 false，不再冒充「LLM 请求没发出去」。 */
    if (!ws || typeof WebSocket === 'undefined' || ws.readyState !== WebSocket.OPEN) return false;
    return send({ type: 'app', to: 'host', kind: 'llm.log', data: { title, body, isErr } });
  }
  function disconnect() {
    /* 2026-10-21 B1：断开要**彻底作废**那次未完成的尝试 —— 原来只 close 当前 socket，
       而 net.js 的"失败自动重试"定时器还活着，会在 800ms 后自己再开一条（自动探测时尤其明显）。 */
    attemptSeq++;
    if (attemptReject) { try { attemptReject(new Error('连接已取消')); } catch (e) {} }
    attemptPending = null; attemptReject = null; attemptUrl = '';
    if (ws) { try { ws.close(); } catch (e) {} }
    ws = null; state = 'idle'; roomId = null; players = [];
  }

  /* ---------------- 房间协议 ---------------- */
  /* 2026-10-21 B1：建房/加入的回执超时（10 秒）。服务器是本地/局域网 WS，正常 <100ms；
     10 秒还没回执 = 连接是僵尸，必须让人看见失败（否则按钮就是"点了没反应"）。 */
  const OP_TIMEOUT = 10000;
  function listRooms() {
    return new Promise((res, rej) => {
      /* 2026-10-21 B1：同样加超时——僵尸连接下 send() 照样"成功"，回执永远不来，
         3 秒一轮的轮询会一直挂着（promise 泄漏 + 房间列表永远停在"刷新中…"）。 */
      once('room.list', m => res(m.rooms || []), rej, 'err', OP_TIMEOUT);
      if (!send({ type: 'room.list' })) rej(new Error('未连接'));
    });
  }
  function createRoom(spec) {
    return new Promise((res, rej) => {
      once('room.created', m => {
        me = { name: spec.hostName, isHost: true };
        roomId = m.roomId;
        players = m.players;
        notify('room', { role: 'host', roomId, players });
        res(m);
      }, rej, 'err', OP_TIMEOUT);
      if (!send({ type: 'room.create', name: spec.name, mode: spec.mode, hostName: spec.hostName })) rej(new Error('未连接'));
    });
  }
  function joinRoom(roomId0, name) {
    return new Promise((res, rej) => {
      once('room.joined', m => {
        me = { name, isHost: false };
        roomId = m.room.id;
        players = m.players;
        notify('room', { role: 'guest', roomId, players, adventuring: m.room.adventuring });
        res(m);
      }, rej, 'err', OP_TIMEOUT);
      // 2026-08-29 用户定稿：匹配玩家名（重连掉线槽）；角色接管走应用层 claim
      if (!send({ type: 'room.join', roomId: roomId0, name })) rej(new Error('未连接'));
    });
  }
  function leaveRoom() { send({ type: 'room.leave' }); roomId = null; players = []; }
  /** 2026-08-29 房主管理 AI 占位槽（add：{name, charName} / remove：null）——中途玩家可接管 */
  function aiSlot(slot, aiChar) { send({ type: 'room.ai', slot, aiChar }); }
  /** 2026-08-29 槽位角色名同步（选角后——掉线保留槽的接管候选显示） */
  function charName(slot, charName) { send({ type: 'room.char', slot, charName }); }
  /** 2026-10-05：房主把"待接管位"（满房先进来的客机）正式交给他的角色 */
  function takeoverSlot(slot, charName) { send({ type: 'room.takeover', slot, charName }); }
  /** 2026-08-29 房主告知房间冒险状态（中途加入提醒） */
  function adventuring(on) { send({ type: 'room.status', adventuring: on }); }
  /** 2026-10-09 用户第 1 条：房主移出玩家（服务端按 hostSlot 判权；被踢方收到 room.kicked）。 */
  function kick(slot) { return send({ type: 'room.kick', slot }); }
  function isHost() { return !!(me && me.isHost); }

  /* ---------------- 应用消息 ---------------- */
  /** 客机→房主（事件/指令/角色提交） */
  function sendToHost(kind, data) {
    return send({ type: 'app', to: 'host', kind, data });
  }
  /** 房主→房间广播 */
  function broadcastToRoom(kind, data) {
    return send({ type: 'app', to: 'room', kind, data });
  }

  /** 订阅应用消息：onApp(kind, cb)；返回取消函数 */
  function onApp(kind, cb) {
    (appCbs[kind] = appCbs[kind] || []).push(cb);
    return () => { appCbs[kind] = (appCbs[kind] || []).filter(x => x !== cb); };
  }
  /** 订阅协议消息（'status' | 'room' | 'close' | 'err'） */
  function on(type, cb) {
    (protoCbs[type] = protoCbs[type] || []).push(cb);
    return () => { protoCbs[type] = (protoCbs[type] || []).filter(x => x !== cb); };
  }
  function notify(type, data) { (protoCbs[type] || []).forEach(cb => cb(data)); }
  /* 2026-10-21 B1：一次性的房间操作（建房/加入）加**超时兜底** —— 僵尸连接时 `send()` 照样"成功"
     （socket 还是 OPEN，但服务器早没了），回执永远不来 ⇒ 按钮点了像没反应。
     有超时才能把"没反应"变成"看得见的失败"，用户再点一次就会走自动探测重连。
     建房/加入/房间列表三条都加：列表 3 秒一轮，失败只 console.warn（refreshRooms 里），不弹 toast。 */
  function once(type, cb, rejCb, errType, timeoutMs) {
    let timer = null;
    const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
    const offP = on(type, function (m) { clear(); offP(); offE(); cb(m); });
    const offE = on(errType || 'err', function (e) { clear(); offP(); offE(); rejCb && rejCb(new Error(e && e.msg || '服务器错误')); });
    if (timeoutMs) timer = setTimeout(() => {
      timer = null; offP(); offE();
      if (rejCb) rejCb(new Error('服务器没有回应（' + Math.round(timeoutMs / 1000) + ' 秒超时）——请确认服务器还在跑'));
    }, timeoutMs);
  }

  function handle(msg) {
    if (msg.type === 'app') {
      trace('←', msg.kind);
      (appCbs[msg.kind] || []).forEach(cb => cb(msg.data, msg.from));
      return;
    }
    if (msg.type === 'players.update' || msg.type === 'player.leave') {
      // 2026-08-29 全量采用（掉线槽保留在列表——player.leave 的 name 过滤会误删掉线保留槽）
      if (msg.players) players = msg.players;
      notify('room', { players });
      return;
    }
    if (msg.type === 'room.closed') {   // 房主主动离开 → 房间关闭
      roomId = null; players = [];
      notify('room.closed', { msg: msg.msg });
      return;
    }
    /* 2026-10-09 用户第 1 条：被房主移出房间。与 room.closed 分开报（提示语不同），
       状态同样清干净——服务器随后会断开这条连接（不是掉线，没有掉线保留槽，不能同名重连回来）。 */
    if (msg.type === 'room.kicked') {
      roomId = null; players = [];
      notify('room.kicked', { msg: msg.msg || '你已被房主移出房间' });
      return;
    }
    if (msg.type === 'err') {   // 2026-10-05：服务器拒绝原来只 notify，没有监听者时**完全不可见**
      try { console.error('[联机] 服务器拒绝：' + (msg.msg || '')); } catch (e) {}
      notify('err', msg); return;
    }
    notify(msg.type, msg);
  }

  return {
    connect, disconnect, listRooms, createRoom, joinRoom, leaveRoom, aiSlot, charName, adventuring, takeoverSlot, kick,
    isHost, sendToHost, broadcastToRoom, onApp, on, sendLog,
    get me() { return me; },
    get players() { return players; },
    get roomId() { return roomId; },
    get connected() { return state === 'connected'; },
    get state() { return state; }
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OD;
