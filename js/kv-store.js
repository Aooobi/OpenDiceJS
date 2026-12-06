/* ============================================================
   kv-store.js · 同步 KV facade + data/ write-behind（2026-10-17 转型 M1）
   ------------------------------------------------------------
   由 store.js 调用 OD.createKV({K, MOD_KEY, afterInit}) 创建：
     · Node/local（localStorage，测试不变）/ 浏览器+服务=disk / 无服务=memory；
     · 同步 get/set 保持 600+ 调用点不变；disk 写缓存后 flush 到 /api/data/$batch；
     · data/ 为空且 localStorage 有旧数据 ⇒ pendingMigration（只读），migrateLegacy 后落盘。
   ⚠ 本文件在 index.html 里必须排在 store.js 之前；Node 测试由 store.js require 兜底。
   ============================================================ */
var OD = window.OD || {};

OD.createKV = function (opts) {
  const o = opts || {};
  const K = o.K || {};
  const MOD_KEY = o.MOD_KEY || {};
  const afterInit = o.afterInit || function () {};
  let backend = 'local';
  let ready = false;
  let pendingMigration = false;
  let migrationPlan = null;
  let canPersistFlag = false;
  const cache = new Map();
  const dirty = new Set();
  const tombstones = new Set();
  const listeners = [];
  let timer = null, inflight = null, lastError = null, initP = null;
  const isNode = o.isNode || (() => typeof process !== 'undefined' && !!(process.versions && process.versions.node));
  const hasLS = () => { try { return typeof localStorage !== 'undefined' && !!localStorage; } catch (e) { return false; } };
  function safeSeg(s) { return String(s == null ? '' : s).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80) || 'x'; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function pathOfKey(key) {
    const k = String(key || '');
    if (k === K.settings) return 'settings.json';
    if (k === K.pref) return 'preference.json';
    if (k === K.characters) return 'characters.json';
    if (k === K.saves) return 'legacy/saves.json';
    if (k === K.campaigns) return 'campaigns/index.json';
    if (k === K.userScripts) return 'books/scripts.json';
    if (k === K.userWorldbooks) return 'books/worldbooks.json';
    if (k === K.modPacks) return 'mods/packs.json';
    if (k === K.musicMeta) return 'music/index.json';
    if (k === K.seeded || k === K.demoScrubbed) return 'state/' + safeSeg(k) + '.json';
    if (k.indexOf('od.state.') === 0) return 'state/' + safeSeg(k.slice(9)) + '.json';   // M2：一次性迁移标记等
    const s = /^od\.save\.(\d+)$/.exec(k); if (s) return 'saves/slot-' + pad2(Number(s[1])) + '.json';
    if (k === 'od.save.auto') return 'saves/auto.json';
    if (k === 'od.save.mp') return 'saves/mp.json';
    const c = /^od\.camp\.(.+)\.([A-Za-z0-9_-]+)$/.exec(k); if (c) return 'campaigns/' + safeSeg(c[1]) + '/' + safeSeg(c[2]) + '.json';
    const n = /^od\.snap\.(.+)$/.exec(k); if (n) return 'legacy/snapshots/' + safeSeg(n[1]) + '.json';
    if (k === 'od.mod.monsters') return 'mods/monsters.json';
    if (k === 'od.mod.items') return 'mods/items.json';
    if (k === 'od.mod.spells') return 'mods/spells.json';
    if (k === 'od.mod.actions') return 'mods/actions.json';
    if (k === 'od.mod.abilities') return 'mods/abilities.json';
    return 'misc/' + safeSeg(k) + '.json';
  }
  function keyOfPath(p) {
    const s = String(p || '').replace(/\\/g, '/');
    if (s === 'settings.json') return K.settings;
    if (s === 'preference.json') return K.pref;
    if (s === 'characters.json') return K.characters;
    if (s === 'legacy/saves.json') return K.saves;
    if (s === 'campaigns/index.json') return K.campaigns;
    if (s === 'books/scripts.json') return K.userScripts;
    if (s === 'books/worldbooks.json') return K.userWorldbooks;
    if (s === 'mods/packs.json') return K.modPacks;
    if (s === 'music/index.json') return K.musicMeta;
    let m = /^saves\/slot-(\d+)\.json$/.exec(s); if (m) return 'od.save.' + Number(m[1]);
    if (s === 'saves/auto.json') return 'od.save.auto';
    if (s === 'saves/mp.json') return 'od.save.mp';
    m = /^campaigns\/([^/]+)\/([^/]+)\.json$/.exec(s); if (m) return 'od.camp.' + m[1] + '.' + m[2];
    m = /^legacy\/snapshots\/([^/]+)\.json$/.exec(s); if (m) return 'od.snap.' + m[1];
    m = /^mods\/([^/]+)\.json$/.exec(s); if (m) return 'od.mod.' + m[1];
    m = /^state\/([^/]+)\.json$/.exec(s); if (m) return m[1].indexOf('od.') === 0 ? m[1] : ('od.state.' + m[1]);
    return 'od.misc.' + safeSeg(s);
  }
  function localRaw(key) { try { return hasLS() ? localStorage.getItem(key) : null; } catch (e) { return null; } }
  function get(key) {
    if (backend === 'local') { const v = localRaw(key); if (v != null) cache.set(key, v); return v; }
    if (cache.has(key)) return cache.get(key);
    if (backend === 'memory') { const v = localRaw(key); if (v != null) { cache.set(key, v); return v; } }
    return null;
  }
  function setRaw(key, str) {
    cache.set(key, String(str));
    if (backend === 'local') { try { if (hasLS()) localStorage.setItem(key, String(str)); } catch (e) {} }
    else if (backend === 'disk' && !pendingMigration) { dirty.add(key); tombstones.delete(key); schedule(); }
  }
  function set(key, val) { setRaw(key, JSON.stringify(val)); }
  function setEx(key, val) {
    const str = JSON.stringify(val);
    if (backend === 'local') {
      try { if (hasLS()) localStorage.setItem(key, str); cache.set(key, str); return { ok: true, reason: '', bytes: str.length }; }
      catch (e) { const msg = String((e && e.name) || '') + ' ' + String((e && e.message) || e); return { ok: false, reason: /quota|exceed/i.test(msg) ? 'quota' : 'error', bytes: str.length }; }
    }
    cache.set(key, str);
    if (backend === 'disk' && !pendingMigration) { dirty.add(key); tombstones.delete(key); schedule(); }
    return { ok: true, pending: backend === 'disk', bytes: str.length, readOnly: backend === 'memory' || pendingMigration };
  }
  function del(key) {
    cache.delete(key);
    if (backend === 'local') { try { if (hasLS()) localStorage.removeItem(key); } catch (e) {} }
    else if (backend === 'disk') { dirty.delete(key); tombstones.add(key); if (!pendingMigration) schedule(); }
  }
  function keys() {
    if (backend === 'local') {
      const out = [];
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) out.push(k); } } catch (e) {}
      return out;
    }
    const out = new Set(cache.keys());
    if (hasLS()) { try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) out.add(k); } } catch (e) {} }
    return Array.from(out);
  }
  function schedule() { if (timer || pendingMigration) return; timer = setTimeout(() => { timer = null; flush().catch(() => {}); }, 250); }
  function localPlan() {
    const ks = [];
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.indexOf('od.') === 0) ks.push(k); } } catch (e) {}
    const rows = ks.map(k => ({ key: k, kb: Math.round((localRaw(k) || '').length / 1024), target: pathOfKey(k) }));
    return { keys: rows, count: rows.length, bytes: rows.reduce((n, r) => n + r.kb * 1024, 0), unknown: rows.filter(r => r.target.indexOf('misc/') === 0) };
  }
  function loadLegacy() {
    const plan = localPlan();
    plan.keys.forEach(r => { const v = localRaw(r.key); if (v != null) cache.set(r.key, v); });
    migrationPlan = plan;
    return plan;
  }
  function flush(extraWrites) {
    if (backend !== 'disk' || pendingMigration) return Promise.resolve({ ok: true, failed: [] });
    if (inflight) return inflight;
    const writes = {};
    dirty.forEach(k => { const v = cache.get(k); if (v != null) { try { writes[pathOfKey(k)] = JSON.parse(v); } catch (e) {} } });
    const dels = Array.from(tombstones).map(pathOfKey);
    if (extraWrites) Object.keys(extraWrites).forEach(p => { writes[p] = extraWrites[p]; });
    if (!Object.keys(writes).length && !dels.length) return Promise.resolve({ ok: true, failed: [] });
    inflight = OD.localApi.request('/api/data/$batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: writes, deletes: dels })
    }).then(r => r.json()).then(j => {
      if (!j || !j.ok) throw new Error((j && j.reason) || 'batch');
      dirty.clear(); tombstones.clear(); lastError = null;
      return { ok: true, written: j.written || [], failed: j.failed || [] };
    }).catch(e => {
      lastError = String((e && e.message) || e);
      listeners.forEach(fn => { try { fn(lastError); } catch (err) {} });
      return { ok: false, failed: Object.keys(writes), error: lastError };
    });
    inflight = inflight.finally(() => { inflight = null; });
    return inflight;
  }
  function init() {
    if (initP) return initP;
    if (isNode()) { backend = 'local'; ready = true; canPersistFlag = true; initP = Promise.resolve({ backend: 'local' }); return null; }
    initP = OD.localApi.resolve().then(ok => {
      if (!ok) { backend = 'memory'; loadLegacy(); ready = true; canPersistFlag = false; afterInit(); return { backend: 'memory', migration: migrationPlan }; }
      backend = 'disk';
      return OD.localApi.request('/api/data/$boot').then(r => r.json()).then(j => {
        if (!j || !j.ok) throw new Error((j && j.reason) || 'boot');
        const files = j.files || {};
        Object.keys(files).forEach(p => cache.set(keyOfPath(p), JSON.stringify(files[p])));
        ready = true;
        if (!Object.keys(files).length) {
          const plan = loadLegacy();
          if (plan.count) { pendingMigration = true; canPersistFlag = false; return { backend: 'disk', migration: plan }; }
        }
        canPersistFlag = true; afterInit();
        return { backend: 'disk' };
      }).catch(e => { backend = 'memory'; loadLegacy(); ready = true; canPersistFlag = false; afterInit(); return { backend: 'memory', error: String((e && e.message) || e), migration: migrationPlan }; });
    }).catch(e => { backend = 'memory'; loadLegacy(); ready = true; canPersistFlag = false; afterInit(); return { backend: 'memory', error: String((e && e.message) || e), migration: migrationPlan }; });
    return initP;
  }
  function migrateLegacy() {
    if (!pendingMigration) return Promise.resolve({ ok: true, skipped: true });
    const plan = migrationPlan || localPlan();
    pendingMigration = false; canPersistFlag = true;
    plan.keys.forEach(r => { const v = localRaw(r.key); if (v != null) { cache.set(r.key, v); dirty.add(r.key); } });
    return flush({ 'state/migrated.json': { at: new Date().toISOString(), count: plan.count, bytes: plan.bytes } }).then(r => {
      if (!r.ok) { pendingMigration = true; canPersistFlag = false; return r; }
      afterInit();
      return { ok: true, migrated: plan.count, failed: r.failed || [] };
    });
  }
  function canPersist() {
    if (backend === 'local') return true;
    if (backend !== 'disk' || pendingMigration) return false;
    return !OD.localApi || !OD.localApi.isRunning || OD.localApi.isRunning();
  }
  function stats() { let bytes = 0; cache.forEach(v => { bytes += (v || '').length; }); return { bytes: bytes, files: cache.size, backend: backend, pendingMigration: pendingMigration, lastError: lastError }; }
  return {
    get: get, set: set, setRaw: setRaw, setEx: setEx, del: del, keys: keys, flush: flush, init: init,
    stats: stats, canPersist: canPersist, migrateLegacy: migrateLegacy, migrationInfo: () => migrationPlan, flushSoon: schedule,
    pending: () => pendingMigration, backend: () => backend, ready: () => ready,
    forceBackend: v => { backend = (v === 'disk' || v === 'memory' || v === 'local') ? v : backend; ready = true; },
    onError: fn => { if (typeof fn === 'function') listeners.push(fn); }
  };
};
