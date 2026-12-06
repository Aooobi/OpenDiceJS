/* ============================================================
   server-core.js · 多人房间纯逻辑（零网络依赖，可单测）
   职责：房间创建/加入/离开/列表、消息路由（to:'host' 定向 / to:'room' 广播）
   2026-08-28 曾简化（当日用户：重连机制去掉），**⚠ 该决定次日即被推翻** —— 见下一行（重连 + AI 接管已实装）
   2026-08-29 重连 + AI 接管（用户拍板）：
   - 槽位：{ name, host, connId, charName, disconnected, ai }
     · AI 占位槽（ai=true, connId=null）——房主通过 room.ai 消息管理（中途玩家可接管）
     · 断线槽（disconnected=true, connId=null）——保留角色名，重连/他人接管
   - joinRoom 支持 charName：优先匹配 AI 槽/掉线槽（接管），否则填空槽
   - 房主离开 → 房间关闭（全员踢出收 room.closed）；全部槽无连接 → 空房清理
   服务器不存业务状态，只做确定性转发 + 房间成员管理。
   ============================================================ */
'use strict';

const MAX_PLAYERS = 4;

function emptySlot() { return { name: null, host: false, connId: null, charName: null, disconnected: false, ai: false }; }

function newStore() {
  return { rooms: [], nextConn: 1, nextRoom: 1 };
}

/** 创建房间（创建者自动成为房主，占 slot 0）。connId 由调用方（server.js）分配。
    2026-08-31 修：同一连接已在其他房间（UI 返回主菜单未 leave 的残留）→ 先离开旧房间
    （房主离开 = 旧房间关闭），返回 displaced = 旧房间其他玩家 connId（server.js 通知 room.closed） */
function createRoom(store, spec, connId) {
  const id = 'r' + (store.nextRoom++);
  const displaced = [];
  const old = store.rooms.find(r => r.slots.some(s => s.connId === connId));
  if (old) {
    const info = leave(store, connId);
    if (info && info.kicked) displaced.push(...info.others);
  }
  const room = {
    id, name: spec.name || '未命名房间', mode: spec.mode || 'llm', adventuring: false,
    hostSlot: 0, slots: [emptySlot(), emptySlot(), emptySlot(), emptySlot()]
  };
  room.slots[0] = { name: spec.hostName || '房主', host: true, connId, charName: null, disconnected: false, ai: false };
  store.rooms.push(room);
  return { room, slot: room.slots[0], displaced };
}

/** 加入房间：2026-08-29 用户定稿——匹配的是**玩家自己的名字**（重连掉线槽）；
    AI 槽/掉线槽的角色接管走应用层（claim + 房主同意），服务端不按角色名自动绑定。
    返回 {room, slot, claimed, reconnect} 或 {err} */
function joinRoom(store, roomId, connId, name) {
  // 2026-08-31 修：同一连接已在别的房间（残留）→ 先离开（防槽位残留/双房间挂靠）
  const old = roomOf(store, connId);
  if (old && old.id !== roomId) leave(store, connId);
  const room = store.rooms.find(r => r.id === roomId);
  if (!room) return { err: '房间不存在或已关闭' };
  const taken = room.slots.filter(s => s.name);
  if (taken.some(s => s.connId && s.name === name)) return { err: '房间内已有同名玩家' };
  // ① 重连：掉线槽按玩家名匹配（冒险中掉线保留槽——原玩家回归）
  const dcIdx = room.slots.findIndex(s => s.disconnected && !s.connId && s.name === name);
  if (dcIdx >= 0) {
    room.slots[dcIdx].connId = connId;
    room.slots[dcIdx].disconnected = false;
    return { room, slot: room.slots[dcIdx], claimed: true, reconnect: true };
  }
  // ② 填空槽（2026-08-29 掉线槽也可被新玩家占用——保留信息已展示，未匹配玩家名则让位）
  if (taken.filter(s => s.connId).length >= MAX_PLAYERS) return { err: '房间已满（' + MAX_PLAYERS + ' 人）' };
  let idx = room.slots.findIndex(s => !s.name || s.disconnected);
  // 2026-09-02 修：等待区房间满 AI 占位时真人加入失败（"房间已满（4 人）"）——AI 占位让位给真人；
  // 冒险中（adventuring）AI 槽对应活跃 AI 队友角色，不能静默顶替——提示走接管流程
  if (idx === -1 && !room.adventuring) {
    idx = room.slots.findIndex(s => s.ai && !s.connId);
    if (idx >= 0) {
      console.log('   ↓ AI 占位让位给真人加入（' + (name || '玩家') + '）');
      room.slots[idx] = emptySlot();
    }
  }
  /* 2026-10-05 用户拍板（真机：房间 = 1 主机 + 3 AI，4 槽全满 ⇒ 客机**连门都进不来**，
     "客机请求房主、控制其中一个 AI"这条流程根本无从谈起）：
     **让玩家先进来**——占一个 AI 槽、标 `pending`（`ai:false`：他算一个在线真人，只是还没有角色）。
     接管哪一个由房主在让位窗里挑（或他自己点 AI 卡申请），交接走 `room.takeover`（见 finalizeTakeover）。
     原来这里直接 err「座位已满（含 AI 占位）…」。 */
  if (idx === -1 && room.adventuring) {
    const pend = room.slots.findIndex(s => s.ai && !s.connId && !s.pending);
    if (pend >= 0) {
      room.slots[pend] = { name: name || '玩家', host: false, connId: connId, charName: null,
        disconnected: false, ai: false, pending: true };
      return { room, slot: room.slots[pend], claimed: false, pendingTakeover: true };
    }
  }
  if (idx === -1) {
    const aiFull = room.slots.some(s => s.ai && !s.connId);
    return { err: aiFull
      ? (room.adventuring ? '座位已满（含 AI 占位）——冒险中请通过「接管 AI 队友」流程加入（需房主同意）'
        : '房间已满（4 人）——请房主移除 AI 队友后再加入')
      : '房间已满（' + MAX_PLAYERS + ' 人）' };
  }
  room.slots[idx] = { name: name || '玩家', host: false, connId, charName: null, disconnected: false, ai: false };
  return { room, slot: room.slots[idx], claimed: false, aiReplaced: true };
}

/** 槽位角色名（2026-08-29 选角后同步——掉线保留槽的接管候选显示用） */
function setCharName(store, roomId, slotIdx, charName) {
  const room = store.rooms.find(r => r.id === roomId);
  if (!room || slotIdx < 0 || slotIdx >= MAX_PLAYERS) return { err: '无效槽位' };
  room.slots[slotIdx].charName = charName || null;
  return { room };
}

/** 房主管理 AI 占位槽（2026-08-29）：setAi(store, roomId, slotIdx, aiChar) — aiChar={name, charName} 或 null（移除） */
function setAi(store, roomId, slotIdx, aiChar) {
  const room = store.rooms.find(r => r.id === roomId);
  if (!room || slotIdx < 0 || slotIdx >= MAX_PLAYERS || slotIdx === room.hostSlot) return { err: '无效槽位' };
  const s = room.slots[slotIdx];
  if (aiChar && aiChar.charName) {
    if (s.connId) return { err: '该槽位已被玩家占用' };
    room.slots[slotIdx] = { name: aiChar.name || aiChar.charName, host: false, connId: null, charName: aiChar.charName, disconnected: false, ai: true };
  } else {
    room.slots[slotIdx] = emptySlot();
  }
  return { room };
}

/** 2026-10-05：房主把"待接管位"正式交给那位客机（`room.takeover`）——
    槽从"占位"变成"他的座位"（写角色名、清 pending）。角色控制权在应用层（`mpRestoreOwner`）
    已经改好了，这里只收房间槽的账。 */
function finalizeTakeover(store, roomId, slotIdx, charName) {
  const room = store.rooms.find(r => r.id === roomId);
  if (!room || !(slotIdx >= 0) || slotIdx >= MAX_PLAYERS) return { err: '无效槽位' };
  const s = room.slots[slotIdx];
  if (!s || !s.pending || !s.connId) return { err: '该槽位不是待接管状态' };
  room.slots[slotIdx] = { name: s.name, host: false, connId: s.connId, charName: charName || s.charName || null,
    disconnected: false, ai: false, pending: false };
  return { room };
}

/** 2026-10-09 用户第 1 条（真机「房主在房间等待时不能踢出玩家」）：**房主踢人**。
    权限判据 = 请求者必须坐在 `room.hostSlot`（只看槽位，不看客户端自称——客户端说的不算数）。
    语义与 leave 对齐但不走"断线"路径：等待区与冒险中都**直接把槽清空**（被踢 ≠ 掉线保留，
    不给他同名重连回来的机会）；若该槽是 AI/待接管位则原样清掉。
    调用方（server.js）负责通知被踢者 + 广播 players.update + drop 那条连接。 */
function kick(store, roomId, fromConnId, slotIdx) {
  const room = store.rooms.find(r => r.id === roomId);
  if (!room) return { err: '房间不存在' };
  if (room.slots.findIndex(s => s.connId === fromConnId) !== room.hostSlot) return { err: '只有房主可以移除玩家' };
  if (!(slotIdx >= 0) || slotIdx >= MAX_PLAYERS) return { err: '无效槽位' };
  if (slotIdx === room.hostSlot) return { err: '不能移除自己（房主离开 = 房间关闭）' };
  const s = room.slots[slotIdx];
  if (!s || !s.name) return { err: '该槽位是空的' };
  const out = { connId: s.connId || null, name: s.name };
  room.slots[slotIdx] = emptySlot();
  return { room, kickedConnId: out.connId, kickedName: out.name };
}

/** 房间冒险状态（房主 room.status 消息告知——中途加入提醒用） */
function setAdventuring(store, roomId, on) {
  const room = store.rooms.find(r => r.id === roomId);
  if (!room) return { err: '房间不存在' };
  room.adventuring = !!on;
  return { room };
}

/** 离开（主动或断线统一）：2026-08-29 用户定稿——
    等待区（!adventuring）直接移除槽（建房状态退出 = 退出房间）；
    冒险中槽位保留为掉线（重连机制）；房主离开 → 房间关闭；全部槽无连接 → 空房清理 */
function leave(store, connId) {
  for (let i = 0; i < store.rooms.length; i++) {
    const room = store.rooms[i];
    const si = room.slots.findIndex(s => s.connId === connId);
    if (si === -1) continue;
    const slot = room.slots[si];
    const isHost = room.hostSlot === si;
    if (isHost) {
      room.slots[si] = emptySlot();   // 清房主槽（others 不含房主自己）
      const others = room.slots.filter(s => s.connId).map(s => s.connId);
      store.rooms.splice(i, 1);
      return { roomId: room.id, name: slot.name, roomGone: true, kicked: true, others };
    }
    if (!room.adventuring) {
      // 建房状态：直接移除槽（退出 = 退出）
      room.slots[si] = emptySlot();
      if (room.slots.every(s => !s.name)) {
        store.rooms.splice(i, 1);
        return { roomId: room.id, name: slot.name, roomGone: true };
      }
      return { roomId: room.id, name: slot.name, roomGone: false, slotIdx: si };
    }
    /* 2026-10-05：**待接管位**（满房先进来的）不是"掉线保留槽"——它本来是 AI 槽，
       玩家走了就把槽清干净（见 joinRoom 的 pending 分支）。 */
    if (slot.pending) {
      room.slots[si] = emptySlot();
      return { roomId: room.id, name: slot.name, roomGone: false, slotIdx: si };
    }
    // 冒险中：保留槽位标记掉线（玩家名/角色名保留——重连或接管）
    slot.connId = null;
    slot.disconnected = true;
    if (room.slots.every(s => !s.connId)) {
      store.rooms.splice(i, 1);
      return { roomId: room.id, name: slot.name, roomGone: true };
    }
    return { roomId: room.id, name: slot.name, roomGone: false, slotIdx: si };
  }
  return null;
}

function listRooms(store) {
  // 2026-08-31 修：房主已退出的房间不显示（残留房间无任何连接玩家——列表只列可加入的活房）
  return store.rooms.filter(r => r.slots.some(s => s.connId)).map(r => ({
    id: r.id, name: r.name, mode: r.mode, adventuring: r.adventuring,
    host: (r.slots[r.hostSlot] && r.slots[r.hostSlot].name) || '?',
    players: r.slots.filter(s => s.name && (s.connId || s.ai || s.disconnected)).length,
    ai: r.slots.filter(s => s.ai && !s.connId).length,   // 可接管的 AI 槽数（2026-08-29 中途加入提示）
    disconnected: r.slots.filter(s => s.disconnected).length,
    max: MAX_PLAYERS
  }));
}

/** 有人槽位列表（含 AI/掉线占位——客户端渲染等待区/接管匹配）
    2026-08-29 修：filter 后 map 的 i 是压缩索引（槽位空了就错位——删 AI 后槽位漂移、删不掉）——
    slot 必须用真实槽位号（filter 前索引） */
function playersOf(room) {
  return room.slots.map((s, i) => (s.name ? {
    name: s.name, host: s.host, slot: i, charName: s.charName, ai: s.ai, disconnected: s.disconnected,
    pending: !!s.pending   // 2026-10-05：满房先进来的"待接管"位（还没有角色，等房主让位）
  } : null)).filter(Boolean);
}

function memberOf(room, connId) {
  return room.slots.find(s => s.connId === connId);
}

function roomOf(store, connId) {
  return store.rooms.find(r => r.slots.some(s => s.connId === connId)) || null;
}

/** 路由应用消息：to:'host' → 房主（客机→房主）；to:'room' → 房间内除发送者外全部（房主→客机广播） */
function route(store, fromConnId, msg) {
  const room = roomOf(store, fromConnId);
  if (!room) return { err: '尚未加入房间' };
  const targets = [];
  if (msg.to === 'host') {
    if (room.hostSlot === room.slots.findIndex(s => s.connId === fromConnId)) return { err: '房主不能向自己发送' };
    /* 2026-10-05 用户第 3 条复现：房主槽没有连接时**原来 target 为空、消息被静默丢弃**
       （客机点"再拉一次"什么都没发生、服务器也不报错）。现在明确回错，客户端会 toast 出来。 */
    const hc = room.slots[room.hostSlot].connId;
    if (hc) targets.push(hc);
    else return { err: '房主不在线（房间槽里没有房主的连接）' };
  } else if (msg.to === 'room') {
    room.slots.forEach(s => { if (s.connId && s.connId !== fromConnId) targets.push(s.connId); });
  } else {
    return { err: '未知路由目标: ' + msg.to };
  }
  return { targets, payload: { type: 'app', from: fromConnId, kind: msg.kind, data: msg.data || {} } };
}

module.exports = { newStore, createRoom, joinRoom, setAi, setCharName, setAdventuring, leave, kick, listRooms, playersOf, memberOf, roomOf, route, finalizeTakeover, MAX_PLAYERS };
