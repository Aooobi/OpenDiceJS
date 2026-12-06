/* ============================================================
   legacy-idb.js · 一次性搬迁：浏览器 IndexedDB → 项目内真文件（2026-10-17 转型 M2）
   ------------------------------------------------------------
   用户拍板：「我其实不想用 IndexedDB 的」⇒ 生产存储只留 data/（KV）+ worlds/（源文本）+ bgm/（曲目）。
   本文件是**唯一**允许碰 indexedDB 的地方，只在启动时跑一次：
     · `opendice-src`（chapters）  → `worlds/<书id>/<章id>.md`（走 OD.store.srcPut）
     · `opendice-music`（tracks）  → `bgm/<书id>/track.<ext>`（走 OD.store.musicPutFile）
   全部成功后才删除两个旧库，并写标记 `od.state.legacyIdb`（⇒ data/state/legacyIdb.json）；
   有失败就**保留旧库**（下次启动重试），绝不半搬半删。
   ⚠ 没开本机服务 ⇒ 直接返回 no-service（不写内存、不删库）。
   ⚠ Node 单测：没有 indexedDB ⇒ needed()=false；要测逻辑就注入 global.indexedDB 假实现。
   ============================================================ */
var OD = window.OD || {};

OD.legacyIdb = (function () {
  const DB_SRC = 'opendice-src', ST_SRC = 'chapters';
  const DB_MUS = 'opendice-music', ST_MUS = 'tracks';
  const MARK = 'od.state.legacyIdb';
  const IDB = () => { try { return (typeof indexedDB !== 'undefined') ? indexedDB : null; } catch (e) { return null; } };

  function marker() {
    try { return OD.store && OD.store.read ? (OD.store.read(MARK, null) || null) : null; } catch (e) { return null; }
  }
  /** 旧库名清单：优先 `indexedDB.databases()`（Edge/Chrome 有），否则 null = 只能逐个探。 */
  function dbNames() {
    const idb = IDB();
    if (!idb) return Promise.resolve([]);
    if (typeof idb.databases !== 'function') return Promise.resolve(null);
    try {
      return Promise.resolve(idb.databases()).then(list => (list || []).map(d => String(d && d.name || ''))).catch(() => null);
    } catch (e) { return Promise.resolve(null); }
  }
  /** 打开一个**已存在**的库；库/表不存在 ⇒ null（绝不新建出来）。 */
  function openDb(name, store) {
    const idb = IDB();
    if (!idb) return Promise.resolve(null);
    return new Promise(resolve => {
      let req, created = false;
      try { req = idb.open(name); } catch (e) { resolve(null); return; }
      req.onupgradeneeded = () => {
        created = true;
        try { req.transaction.abort(); } catch (e) {}
      };
      req.onsuccess = () => {
        const db = req.result;
        if (created || !db.objectStoreNames || !db.objectStoreNames.contains(store)) {
          try { db.close(); } catch (e) {}
          resolve(null);
          return;
        }
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
  }
  /** 读整张表（游标）。db 为 null ⇒ []。 */
  function readAll(db, store) {
    if (!db) return Promise.resolve([]);
    return new Promise(resolve => {
      const rows = [];
      let tx;
      try { tx = db.transaction(store, 'readonly'); } catch (e) { resolve(rows); return; }
      try {
        const req = tx.objectStore(store).openCursor();
        req.onsuccess = e => { const cur = e.target.result; if (!cur) return; rows.push(cur.value); cur.continue(); };
        req.onerror = () => {};
        tx.oncomplete = () => resolve(rows);
        tx.onerror = () => resolve(rows);
        tx.onabort = () => resolve(rows);
      } catch (e) { resolve(rows); }
    });
  }
  function closeDb(db) { try { if (db) db.close(); } catch (e) {} }
  function deleteDb(name) {
    const idb = IDB();
    if (!idb || typeof idb.deleteDatabase !== 'function') return Promise.resolve(false);
    return new Promise(resolve => {
      let req;
      try { req = idb.deleteDatabase(name); } catch (e) { resolve(false); return; }
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      req.onblocked = () => resolve(false);
    });
  }
  /** 有没有需要搬的旧数据（只读探测，不建库）。 */
  function needed() {
    if (!IDB()) return Promise.resolve(false);
    if (marker()) return Promise.resolve(false);
    return dbNames().then(names => {
      if (names) return { has: names.indexOf(DB_SRC) >= 0 || names.indexOf(DB_MUS) >= 0, known: true };
      return openDb(DB_SRC, ST_SRC).then(a => {
        closeDb(a);
        return openDb(DB_MUS, ST_MUS).then(b => { closeDb(b); return { has: !!(a || b), known: false }; });
      });
    });
  }
  function toU8(bytes) {
    if (!bytes) return null;
    if (bytes instanceof Uint8Array) return bytes;
    if (typeof bytes.byteLength === 'number') return new Uint8Array(bytes);
    if (typeof bytes.arrayBuffer === 'function') return Promise.resolve(bytes.arrayBuffer()).then(ab => new Uint8Array(ab));
    return null;
  }
  /** 真正搬迁。返回 Promise<{ok, reason?, source:{books,chapters,failed}, music:{tracks,bytes,failed}, deleted}>。 */
  function migrate() {
    if (!IDB()) return Promise.resolve({ ok: true, skipped: true, reason: 'no-idb' });
    if (marker()) return Promise.resolve({ ok: true, skipped: true, reason: 'done' });
    if (!OD.store || !OD.store.srcPut) return Promise.resolve({ ok: false, reason: 'no-store' });
    const out = { ok: false, source: { books: 0, chapters: 0, failed: [] }, music: { tracks: 0, bytes: 0, failed: [] }, deleted: [] };
    const service = (OD.store.srcReprobe ? OD.store.srcReprobe() : Promise.resolve(false));
    return service.then(ok => {
      if (!ok) { out.reason = 'no-service'; return out; }
      return openDb(DB_SRC, ST_SRC).then(dbSrc => {
        return readAll(dbSrc, ST_SRC).then(srcRows => {
          closeDb(dbSrc);
          const books = {};
          srcRows.forEach(r => { if (r && r.bookId) books[r.bookId] = 1; });
          out.source.books = Object.keys(books).length;
          const putSrc = srcRows.reduce((p, r) => p.then(() => {
            if (!r || !r.bookId || !r.id || r.text == null) return null;
            return OD.store.srcPut(r.bookId, { id: r.id, title: r.title, text: String(r.text), order: r.order }).then(res => {
              if (res && res.ok) out.source.chapters++;
              else out.source.failed.push({ book: r.bookId, id: r.id, reason: (res && res.reason) || 'error' });
            }).catch(e => { out.source.failed.push({ book: r.bookId, id: r.id, reason: String((e && e.message) || e) }); });
          }), Promise.resolve(null));
          return putSrc.then(() => openDb(DB_MUS, ST_MUS)).then(dbMus => {
            return readAll(dbMus, ST_MUS).then(musRows => {
              closeDb(dbMus);
              const putMus = musRows.reduce((p, r) => p.then(() => {
                const key = r && r.key ? String(r.key) : '';
                if (!key) return null;
                /* 主菜单旧槽（__builtin）在 M2 里只保留会话内存，不写 bgm/（仓库自带内置曲） */
                if (key === '__builtin') return null;
                const meta0 = (OD.store.musicMeta ? (OD.store.musicMeta(key) || {}) : {});
                const meta = Object.assign({}, (r && r.meta) || {}, meta0);
                meta.name = meta.name || 'bgm';
                meta.type = meta.type || 'audio/mpeg';
                if (!meta.sha && OD.music && OD.music.hashBytes) {
                  try { meta.sha = OD.music.hashBytes(r.bytes); } catch (e) {}
                }
                return Promise.resolve(toU8(r.bytes)).then(u8 => {
                  if (!u8 || !u8.length) { out.music.failed.push({ book: key, reason: 'empty' }); return null; }
                  return OD.store.musicPutFile(key, u8, meta).then(res => {
                    if (res && res.ok) { out.music.tracks++; out.music.bytes += u8.length; }
                    else out.music.failed.push({ book: key, reason: (res && res.reason) || 'error' });
                  });
                });
              }), Promise.resolve(null));
              return putMus;
            });
          });
        });
      }).then(() => {
        out.ok = !out.source.failed.length && !out.music.failed.length;
        if (!out.ok) return out;          // 有失败 ⇒ 保留旧库，下次再来
        /* 全部落盘成功 ⇒ 写标记 + flush，再删旧库（顺序不能反：删了库却没标记，下次白跑） */
        try { OD.store.write(MARK, { at: new Date().toISOString(), source: out.source.chapters, music: out.music.tracks }); } catch (e) {}
        return Promise.resolve(OD.store.flush ? OD.store.flush() : null).then(() => {
          return deleteDb(DB_SRC).then(d1 => { if (d1) out.deleted.push(DB_SRC); return deleteDb(DB_MUS); })
            .then(d2 => { if (d2) out.deleted.push(DB_MUS); return out; });
        });
      });
    }).catch(e => { out.reason = String((e && e.message) || e); return out; });
  }

  return { needed, migrate, dbNames, openDb, readAll, deleteDb, markerKey: MARK,
    _dbs: function () { return { src: DB_SRC, mus: DB_MUS, stSrc: ST_SRC, stMus: ST_MUS }; } };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD;
