
/* ============================================================
   verify-mp-two-instances.js · 双实例联机真链路守卫（2026-10-18，本机数据 v2 收尾）
   ------------------------------------------------------------
   为什么需要它：全量 battle-flow 只跑了 save.data 旧整包（源码锁 + 落档），
   **save.offer/need/chunk/done 的分块协议从未端到端跑过**；真机双机验收又一直缺第二台主机。
   本脚本在一台机器上用**两个独立项目根目录 + 两个真本机服务**模拟"房主 / 客机"：
     · 真 WebSocket（Node 内置）连真 server/server.js（4MB 单帧上限、房间转发都是真的）；
     · 真 js/save-xfer.js 状态机（房主 encode/host、客机 guest/续传）；
     · 真 js/kv-store.js 的"键 → data/ 路径"映射 + 真 /api/data/$batch 落盘；
     · 客机写的是**自己那份 data/**，房主的 data/ 一个字节都不该多。
   验四件事：① >3.5MB 存档分块直达客机并落自己的 data/ ② 断点续传（同 sha 从 next 继续）
             ③ 客机本机服务关掉时**明确失败**、不假装落盘 ④ 两个根目录互不污染。
   用法：node js/tools/verify-mp-two-instances.js [--keep] [--verbose]
   退出码：0 = 全过（或环境不允许时明确跳过）；1 = 有断言失败。
   ⚠ 不需要浏览器（沙箱禁 Chromium 命名管道时也能跑）；不依赖 npm 包。
   ============================================================ */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
/* 真 save-xfer 状态机（纯函数 + 两端状态机；Node 里同一份实体即可，浏览器里每个页面各一份） */
global.window = global;
global.OD = global.OD || {};
require(path.join(ROOT, 'js', 'save-xfer.js'));
const KEEP = process.argv.indexOf('--keep') >= 0;
const VERBOSE = process.argv.indexOf('--verbose') >= 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; if (VERBOSE) console.log('  ✓ ' + msg); }
  else { failed++; console.log('  ✗ ' + msg); }
}
function section(t) { console.log('\n· ' + t); }

/* ---------------- 独立根目录（只带服务端 + index.html；不复制 10MB js/） ---------------- */
function makeRoot(tag) {
  const dir = path.join(TMP, tag);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(ROOT, 'server'), path.join(dir, 'server'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(dir, 'index.html'));
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'worlds'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'bgm'), { recursive: true });
  return dir;
}
function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.on('error', rej);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
async function ping(port) {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch('http://127.0.0.1:' + port + '/api/app/$ping'); if (r.ok) return await r.json(); } catch (e) {}
    await sleep(100);
  }
  return null;
}
function walkFiles(dir) {
  const out = [];
  (function rec(d) {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    ents.forEach(x => {
      const f = path.join(d, x.name);
      if (x.isDirectory()) rec(f);
      else out.push(path.relative(dir, f).replace(/\\/g, '/'));
    });
  })(dir);
  return out.sort();
}

/* ---------------- 极简 WS 客户端（只处理文本帧 + 房间/应用消息） ---------------- */
function wsClient(port, label) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port);
    const handlers = [];
    const st = { label, ws, roomId: null, players: [], me: null, send, on, close: () => ws.close(), trace: [] };
    function send(obj) {
      try { ws.send(JSON.stringify(obj)); if (VERBOSE) console.log('  [' + label + ' →] ' + (obj.kind || obj.type)); }
      catch (e) { throw e; }
    }
    function on(fn) { handlers.push(fn); }
    st.on = on;
    ws.onmessage = ev => {
      let m = null;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      st.trace.push(m.kind || m.type);
      if (VERBOSE) console.log('  [' + label + ' ←] ' + (m.kind || m.type));
      handlers.forEach(h => { try { h(m); } catch (e) { console.log('  [' + label + ' handler] ' + ((e && e.stack) || e)); } });
    };
    ws.onerror = () => {};
    ws.onopen = () => resolve(st);
    ws.onclose = () => resolve(st);
    setTimeout(() => reject(new Error(label + ' WS 连不上')), 8000);
  });
}
function waitFor(client, type, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(client.label + ' 等 ' + type + ' 超时')), ms || 8000);
    client.on(m => { if (m.type === type) { clearTimeout(t); resolve(m); } });
  });
}
function appSend(client, to, kind, data) { client.send({ type: 'app', to, kind, data }); }

/* ---------------- 客机自己的 KV（真 kv-store.js，指向客机的本机服务） ---------------- */
function makeClientKV(clientRoot, port, token) {
  global.window = global;
  global.OD = global.OD || {};
  if (!global.OD.createKV) require(path.join(ROOT, 'js', 'kv-store.js'));
  const base = 'http://127.0.0.1:' + port;
  global.OD.localApi = {
    resolve: () => Promise.resolve(true),
    request: (p, opts) => {
      const o = Object.assign({}, opts || {});
      /* 浏览器 file:// 页面的 Origin 是字符串 'null'；数据 API 对 POST 要求 Origin（防 CSRF） */
      o.headers = Object.assign({}, o.headers || {}, { 'X-OD-Token': token, 'Origin': 'null' });
      return fetch(base + p, o);
    },
    isRunning: () => true
  };
  const KV = global.OD.createKV({ K: { campaigns: 'od.campaigns' }, MOD_KEY: {}, isNode: () => false, afterInit: function () {} });
  return KV;
}

/* ---------------- 主流程 ---------------- */
let TMP = '';
async function main() {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'od-mp2n-'));
  const hostRoot = makeRoot('host');
  const clientRoot = makeRoot('client');
  const hostPort = await freePort();
  const clientPort = await freePort();
  let hostSrv = null, clientSrv = null;
  console.log('· 临时根目录：' + TMP);
  console.log('· 房主服务 :' + hostPort + ' · 客机服务 :' + clientPort);

  try {
    hostSrv = spawn(process.execPath, ['server/server.js', String(hostPort), '--local'], { cwd: hostRoot, stdio: 'ignore' });
    clientSrv = spawn(process.execPath, ['server/server.js', String(clientPort), '--local'], { cwd: clientRoot, stdio: 'ignore' });
    const hp = await ping(hostPort), cp = await ping(clientPort);
    ok(!!hp && hp.ok, '房主本机服务起来了（' + hostPort + '）');
    ok(!!cp && cp.ok, '客机本机服务起来了（' + clientPort + '）');
    ok(!!hp && !!cp && hp.root !== cp.root, '两个服务的 data 根目录互不相同（真·双机隔离）');
    if (!hp || !cp) throw new Error('服务没起来，后续无法验证');

    const host = await wsClient(hostPort, '房主');
    const guest = await wsClient(hostPort, '客机');   // 客机连的是**房主**的服务（联机拓扑）
    ok(host.ws.readyState === 1 && guest.ws.readyState === 1, '两个客户端都连上房主服务器（真 WS 握手）');

    /* ---- 建房 / 进房 ---- */
    section('房间');
    const created = waitFor(host, 'room.created', 5000);
    host.send({ type: 'room.create', name: '双机验收', mode: 'llm', hostName: '房主' });
    const cr = await created;
    host.roomId = cr.roomId;
    host.me = { name: '房主', isHost: true };
    host.players = cr.players || [];
    ok(!!cr.roomId, '房主建房成功（room=' + cr.roomId + '）');
    const joined = waitFor(guest, 'room.joined', 5000);
    guest.send({ type: 'room.join', roomId: cr.roomId, name: '客机' });
    const jn = await joined;
    guest.roomId = jn.room.id;
    guest.me = { name: '客机', isHost: false };
    guest.players = jn.players || [];
    ok(jn.room.id === cr.roomId, '客机进的是同一个房间');
    ok((jn.players || []).length === 2, '房间成员 2 人（房主 + 客机）');
    await sleep(150);

    /* ---- 载荷：> 3.5MB 旧整包上限（6MB 填充）+ 真存档结构 ---- */
    section('存档载荷');
    const campId = 'camp-probe-' + Date.now().toString(36);
    const BIG = new Array(6 * 1024 * 1024 + 1).join('x');   // 6MB > 旧 3.5MB 上限
    const campaign = {
      id: campId, scriptId: 'probe-script', worldbookId: 'probe-book', scope: 'standard',
      worldSummary: ['双机验收填充', BIG], quests: [{ id: 'q1', title: '把 6MB 送过去', done: false }],
      npcs: [{ id: 'npc-1', name: '码头老张', hp: 7 }],
      regions: [{ id: 'r1', name: '码头区', level: 1 }],
      encounters: [], questItems: [], bitparts: [], createdAt: new Date().toISOString()
    };
    const save = {
      mode: 'llm', script: '双机验收', campaignId: campId, slot: 1, turn: 3,
      party: [{ id: 'p1', name: '探测员', cls: '战士', level: 1, hp: 9, maxHp: 12 }],
      conversation: [{ role: 'dm', text: '船靠岸了。' }], savedAt: new Date().toISOString()
    };
    const payload = { save: save, campaign: campaign, fromPush: true, silent: true };
    const json = JSON.stringify(payload);
    const pack = global.OD.saveXfer.encode(json);   // 真状态机（同一个模块实例即客机/房主共用，纯函数）
    ok(pack.bytes > 3.5 * 1024 * 1024, '载荷 ' + (pack.bytes / 1024 / 1024).toFixed(2) + 'MB > 旧 3.5MB 整包上限');
    ok(pack.total >= 8, '切成 ' + pack.total + ' 块（512KB/块；旧实现这里必断连）');
    ok(global.OD.saveXfer.encode(json).sha === pack.sha, '同一份 JSON 的 sha 稳定（FNV-1a）');

    /* ---- 房主发送端（save.offer → need → chunk → done），全部走真 server 转发 ---- */
    let hostXfer = null, hostDone = false, hostErr = '';
    function startHostTransfer(packObj, jsonStr) {
      if (hostXfer) { try { hostXfer.abort('restart'); } catch (e) {} }
      hostXfer = null; hostDone = false; hostErr = '';   // 每一轮独立记账（上一轮 abort 的 onErr 不能串到这一轮）
      let txId = 'sv-probe-' + Date.now().toString(36);
      hostXfer = global.OD.saveXfer.host({
        xferId: txId, name: '双机验收', pack: packObj,
        send: (k, d) => appSend(host, 'room', k, d),
        onDone: () => { hostDone = true; },
        onErr: why => { hostErr = why; }
      });
      hostXfer.offer();
      return txId;
    }
    const hostOnApp = m => {
      if (m.type !== 'app') return;
      if (m.kind === 'save.need' && hostXfer) hostXfer.onNeed(m.data);
    };
    host.on(hostOnApp);

    /* ---- 客机：真 guest 状态机 + 收到后按真 KV 映射落**自己的** data/ ---- */
    let guestXfer = null, guestPayload = null, guestDone = false, guestErr = '', applied = null;
    let partial = null;              // { sha, parts, next } —— 生产里是 mpSavePartial
    let chunkCounter = 0, resumeRound2 = 0, resumeActive = false;
    const KV = makeClientKV(clientRoot, clientPort, cp.token);
    ok(!!(await KV.init()), '客机 KV 以 disk 后端启动（连自己的本机服务）');
    ok(KV.backend() === 'disk', '客机 KV 后端 = disk（不是内存假绿）');

    function applyToClient() {
      const p = JSON.parse(guestPayload);
      const c = p.campaign, s = p.save;
      KV.set('od.camp.' + c.id + '.campaign', { id: c.id, scriptId: c.scriptId, worldbookId: c.worldbookId,
        scope: c.scope, worldSummary: c.worldSummary, quests: c.quests, createdAt: c.createdAt });
      KV.set('od.camp.' + c.id + '.npcs', c.npcs || []);
      KV.set('od.camp.' + c.id + '.regions', c.regions || []);
      KV.set('od.camp.' + c.id + '.encounters', c.encounters || []);
      KV.set('od.camp.' + c.id + '.items', c.questItems || []);
      KV.set('od.camp.' + c.id + '.bitparts', c.bitparts || []);
      KV.set('od.campaigns', [{ id: c.id, scriptId: c.scriptId, worldbookId: c.worldbookId, scope: c.scope,
        npcCount: (c.npcs || []).length, regionCount: (c.regions || []).length,
        encCount: (c.encounters || []).length, questItemCount: (c.questItems || []).length,
        createdAt: c.createdAt }]);
      KV.set('od.save.mp', s);       // = store.writeMpSave(d.save)
      return KV.flush();             // = KV 250ms write-behind 的真实落盘点
    }

    const guestOnApp = m => {
      if (m.type !== 'app') return;
      if (m.kind === 'save.offer') {
        const meta = m.data;
        const keep = (partial && partial.sha === meta.sha) ? partial : null;
        if (keep) console.log('  （续传：已有 ' + keep.next + '/' + meta.total + ' 块，从第 ' + keep.next + ' 块继续）');
        guestXfer = global.OD.saveXfer.guest({
          meta: meta, parts: keep ? keep.parts : null, next: keep ? keep.next : 0,
          send: (k, d) => appSend(guest, 'host', k, d),
          onPayload: txt => {
            guestPayload = txt;
            try { guestDone = true; applied = applyToClient(); } catch (e) { guestErr = 'apply:' + ((e && e.message) || e); }
          },
          onDone: () => { guestDone = true; },
          onErr: why => {
            guestErr = why;
            try { if (guestXfer && guestXfer.next() > 0) partial = { sha: meta.sha, parts: guestXfer.parts(), next: guestXfer.next() }; } catch (e) {}
          }
        });
        guestXfer.start(keep ? keep.next : 0);
      } else if (m.kind === 'save.chunk') {
        if (guestXfer) {
          chunkCounter++;
          guestXfer.onChunk(m.data);
          if (resumeActive) resumeRound2++;
        }
      } else if (m.kind === 'save.done') {
        if (guestXfer) guestXfer.onDone(m.data);
      } else if (m.kind === 'save.err') {
        if (guestXfer) guestXfer.abort(m.data && m.data.reason);
      }
    };
    guest.on(guestOnApp);

    /* ---- 第一轮：房主 offer → 客机落盘 ---- */
    section('第一轮：6MB 分块直达');
    startHostTransfer(pack, json);
    const t0 = Date.now();
    for (let i = 0; i < 400 && !(guestDone && applied); i++) {
      await sleep(100);
      if (guestErr) break;
    }
    const appliedRes = await Promise.resolve(applied);
    ok(!guestErr, '客机接收过程无错误（' + (guestErr || '—') + '）');
    ok(guestDone, '客机收到完整存档（done）');
    ok(!!appliedRes && appliedRes.ok === true, '客机把存档写进**自己的** data/（$batch 成功）');
    ok(hostDone, '房主发送端完成（save.done 已发出）');
    ok(!hostErr, '房主发送端无错误（' + (hostErr || '—') + '）');
    console.log('  （耗时 ' + (Date.now() - t0) + 'ms，收到 ' + chunkCounter + ' 块）');
    ok(guestPayload === json, '客机拼回的 JSON 与房主发出的**逐字节相同**');
    const gp = JSON.parse(guestPayload);
    ok(gp.campaign.worldSummary[1].length === BIG.length, '6MB 填充完整到达（' + gp.campaign.worldSummary[1].length + ' 字节）');
    ok(gp.save.script === '双机验收' && gp.save.party[0].name === '探测员', '存档字段（剧本/队伍）原样到达');

    await sleep(300);
    const cFiles = walkFiles(path.join(clientRoot, 'data'));
    ok(cFiles.indexOf('campaigns/' + campId + '/campaign.json') >= 0, '客机 data/campaigns/<id>/campaign.json 落盘');
    ok(cFiles.indexOf('campaigns/index.json') >= 0, '客机 data/campaigns/index.json 落盘（档案可被 findCampaign 找到）');
    ok(cFiles.indexOf('saves/mp.json') >= 0, '客机 data/saves/mp.json 落盘（联机存档专用键，不占 10 槽）');
    const diskCamp = JSON.parse(fs.readFileSync(path.join(clientRoot, 'data', 'campaigns', campId, 'campaign.json'), 'utf8'));
    ok(JSON.stringify(diskCamp).indexOf(BIG) >= 0, '客机磁盘上的档案真的含那 6MB（不是只写了索引）');
    const diskMp = JSON.parse(fs.readFileSync(path.join(clientRoot, 'data', 'saves', 'mp.json'), 'utf8'));
    ok(diskMp.script === '双机验收', '客机磁盘上的联机存档是这一局（script 对得上）');
    const hFiles = walkFiles(path.join(hostRoot, 'data'));
    ok(hFiles.length === 0, '房主 data/ 零写入（客机落的是自己那份，互不污染；实测 ' + hFiles.length + ' 个文件）');
    ok(hFiles.indexOf('saves/mp.json') < 0, '房主没有客机的 saves/mp.json');

    /* ---- 第二轮：中途打断 + 同 sha 续传 ---- */
    section('第二轮：断点续传');
    partial = null; guestPayload = null; guestDone = false; guestErr = ''; applied = null;
    chunkCounter = 0; resumeRound2 = 0; resumeActive = false;
    const BIG2 = new Array(8 * 1024 * 1024 + 1).join('y');   // 8MB，块更多
    const camp2 = Object.assign({}, campaign, { id: 'camp-resume-' + Date.now().toString(36), worldSummary: ['续传填充', BIG2] });
    const save2 = Object.assign({}, save, { campaignId: camp2.id });
    const json2 = JSON.stringify({ save: save2, campaign: camp2, fromPush: true, silent: true });
    const pack2 = global.OD.saveXfer.encode(json2);
    let abortAt = 3, aborted = false;
    // 覆盖客机 chunk 处理：第 3 块后模拟中断（生产里是 save.err / 连接抖动）
    guest.on(m => {
      if (m.type === 'app' && m.kind === 'save.chunk' && guestXfer && !aborted && chunkCounter >= abortAt) {
        aborted = true;
        try { partial = { sha: guestXfer.meta().sha, parts: guestXfer.parts(), next: guestXfer.next() }; } catch (e) {}
        try { guestXfer.abort('probe-interrupt'); } catch (e) {}
        console.log('  （第 ' + chunkCounter + ' 块后主动中断；保存 next=' + (partial && partial.next) + '/' + pack2.total + '）');
      }
    });
    startHostTransfer(pack2, json2);
    for (let i = 0; i < 60 && !aborted; i++) await sleep(100);
    ok(aborted, '中途中断发生（模拟断线/取消）');
    ok(!!partial && partial.next > 0 && partial.next < pack2.total, '中断时留下可续传的块（' + (partial && partial.next) + '/' + pack2.total + '）');
    if (hostXfer) { try { hostXfer.abort('probe-restart'); } catch (e) {} }
    await sleep(200);
    resumeRound2 = 0; resumeActive = true;
    guestErr = ''; guestDone = false; guestPayload = null; applied = null;
    startHostTransfer(pack2, json2);          // 同一份 sha 重新 offer
    for (let i = 0; i < 400 && !(guestDone && applied); i++) {
      await sleep(100);
      if (guestErr) break;
    }
    ok(!guestErr, '续传无错误（' + (guestErr || '—') + '）');
    ok(guestPayload === json2, '续传拼回的 8MB JSON 与原文逐字节相同');
    ok(resumeRound2 < pack2.total, '续传只补发剩余块（本轮 ' + resumeRound2 + ' / 总 ' + pack2.total + ' 块）');
    ok(resumeRound2 === pack2.total - partial.next, '补发块数 = 总块数 − 断点（' + pack2.total + ' − ' + partial.next + '）');
    const applied2 = await Promise.resolve(applied);
    ok(!!applied2 && applied2.ok === true, '续传后仍能落进客机自己的 data/');

    /* ---- 第三轮：两个客机 + 慢客机缺块 ⇒ 房主重播那一块 ---- */
    section('第三轮：双客机 + 慢回执重播');
    const guest2 = await wsClient(hostPort, '客机2');
    const joined2 = waitFor(guest2, 'room.joined', 5000);
    guest2.send({ type: 'room.join', roomId: cr.roomId, name: '客机2' });
    const jn2 = await joined2;
    ok(jn2.room.id === cr.roomId, '第二个客机加入同一房间（3 人）');
    await sleep(150);

    const camp3 = Object.assign({}, campaign, { id: 'camp-multi-' + Date.now().toString(36), worldSummary: ['双客机填充', new Array(1600 * 1024 + 1).join('z')] });
    const save3 = Object.assign({}, save, { campaignId: camp3.id });
    const json3 = JSON.stringify({ save: save3, campaign: camp3, fromPush: true, silent: true });
    const pack3 = global.OD.saveXfer.encode(json3);
    ok(pack3.total >= 4, '双客机载荷 ' + pack3.total + ' 块（够演一次缺块重播）');

    let replaySeen = 0, dropSeq1 = true, g2Payload = null, g2Done = false;
    const g2Chunks = [];
    function makeMultiGuest(cl, opts) {
      const state = { xfer: null, payload: null, done: false };
      cl.on(m => {
        if (m.type !== 'app') return;
        if (m.kind === 'save.offer') {
          state.xfer = global.OD.saveXfer.guest({
            meta: m.data,
            send: (k, d) => appSend(cl, 'host', k, d),
            onPayload: txt => { state.payload = txt; state.done = true; },
            onDone: () => { state.done = true; }
          });
          state.xfer.start(0);
        } else if (m.kind === 'save.chunk') {
          if (!state.xfer) return;
          const seq = Number(m.data && m.data.seq);
          if (opts.dropOnce && seq === 1 && dropSeq1) { dropSeq1 = false; return; }  // 模拟丢包：这一块没收到
          if (opts.delayLast && seq === pack3.total - 1) {
            setTimeout(() => { try { state.xfer.onChunk(m.data); } catch (e) {} }, 600);   // 慢客机：最后一块晚 600ms 才处理
          } else {
            state.xfer.onChunk(m.data);
            if (seq === 1) replaySeen++;
          }
        } else if (m.kind === 'save.done') {
          if (state.xfer) state.xfer.onDone(m.data);
        }
      });
      return state;
    }
    const g1State = makeMultiGuest(guest, { delayLast: true });
    const g2State = makeMultiGuest(guest2, { dropOnce: true });
    startHostTransfer(pack3, json3);
    for (let i = 0; i < 200 && !(g1State.done && g2State.done); i++) await sleep(100);
    ok(g1State.done && g1State.payload === json3, '正常客机收到完整 1.6MB 存档');
    ok(g2State.done && g2State.payload === json3, '缺块的慢客机最终也收到完整存档（房主重播了那一块）');
    ok(replaySeen >= 2, '慢客机确实收到了 seq=1 的重播（共 ' + replaySeen + ' 次）');
    ok(!hostErr, '双客机期间房主发送端无错误（' + (hostErr || '—') + '）');

    /* ---- 第四轮：客机本机服务关掉 ⇒ 必须明确失败、不假装落盘 ---- */
    section('第四轮：客机服务关闭（明确失败）');
    try { clientSrv.kill(); } catch (e) {}
    clientSrv = null;
    await sleep(600);
    let down = null;
    try { down = await KV.flush({ 'misc/probe-after-down.json': { at: Date.now() } }); } catch (e) { down = { ok: false, error: String((e && e.message) || e) }; }
    ok(!!down && down.ok === false, '本机服务关掉后 $batch 明确失败（不静默成功）');
    ok(!!down && !!down.error, '失败带原因（' + ((down && down.error) || '—') + '）');
    ok(!fs.existsSync(path.join(clientRoot, 'data', 'misc', 'probe-after-down.json')), '失败时**没有**留下"看起来写成功"的文件');

    console.log('\n=== 断言 ' + passed + ' 过，失败 ' + failed + ' ===');
    return failed ? 1 : 0;
  } finally {
    [hostSrv, clientSrv].forEach(p => { try { if (p && p.exitCode === null) p.kill(); } catch (e) {} });
    await sleep(400);
    if (KEEP) console.log('（--keep：保留 ' + TMP + '）');
    else { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {} }
  }
}

main().then(code => process.exit(code)).catch(e => {
  console.error('[verify-mp-two-instances] 异常：', (e && e.stack) || e);
  process.exit(1);
});
