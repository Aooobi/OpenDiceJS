/* ==== content-pack.js · 浏览器 .odpack 导入（W5-17 UI 核心） · 2026-11-15 ====
   浏览器侧：File → gzip(DecompressionStream) → tar → manifest sha256 → 写 worlds/ → 导入书。
   安全口径与 js/tools/lib/adventure/unpack.js 对齐；不执行包内脚本。
   ============================================================== */
'use strict';
var OD = window.OD || {};

OD.contentPack = (function () {
  const MAX_PACK = 80 * 1024 * 1024, MAX_TOTAL = 256 * 1024 * 1024, MAX_FILES = 5000;

  function utf8(b) { return new TextDecoder('utf-8').decode(b); }
  function shaHex(buf) {
    return crypto.subtle.digest('SHA-256', buf).then(h =>
      Array.from(new Uint8Array(h)).map(x => x.toString(16).padStart(2, '0')).join(''));
  }
  function parseOctal(b) {
    let s = ''; for (let i = 0; i < b.length; i++) { if (!b[i]) break; s += String.fromCharCode(b[i]); }
    return parseInt(s.trim(), 8) || 0;
  }
  function parseTar(buf) {
    const out = []; let pos = 0, pending = '', total = 0;
    while (pos + 512 <= buf.length) {
      const h = buf.subarray(pos, pos + 512);
      let zero = true; for (let i = 0; i < 512; i++) if (h[i]) { zero = false; break; }
      if (zero) break;
      const name = utf8(h.subarray(0, 100)).replace(/\0.*$/, '');
      const prefix = utf8(h.subarray(345, 500)).replace(/\0.*$/, '');
      const size = parseOctal(h.subarray(124, 136));
      const type = String.fromCharCode(h[156]) || '0';
      if (pos + 512 + size > buf.length) throw new Error('tar 数据截断');
      const data = buf.subarray(pos + 512, pos + 512 + size);
      if (type === 'x') {
        const re = /(?:^|\n)\d+ path=([^\n]*)\n/g; let m;
        while ((m = re.exec(utf8(data)))) pending = m[1];
      } else if (type === '0' || type === '\0') {
        const p = pending || (prefix ? prefix + '/' + name : name);
        pending = '';
        out.push({ path: p, data });
        total += data.length;
        if (out.length > MAX_FILES || total > MAX_TOTAL) throw new Error('包内文件过多或过大');
      }
      pos += 512 + Math.ceil(size / 512) * 512;
    }
    return out;
  }
  function normPath(p) {
    const s = String(p == null ? '' : p).replace(/\\/g, '/').replace(/^\.\//, '');
    if (!s || s.charAt(0) === '/' || /^[A-Za-z]:/.test(s)) throw new Error('非法绝对路径：' + s);
    const parts = s.split('/');
    if (parts.some(x => x === '..' || x === '' || x === '.')) throw new Error('非法路径：' + s);
    return parts.join('/');
  }
  function decompressGzip(gz) {
    if (!gz || gz.length < 18 || gz[0] !== 0x1f || gz[1] !== 0x8b) return Promise.reject(new Error('不是 gzip 包'));
    if (gz.length > MAX_PACK) return Promise.reject(new Error('包过大'));
    if (typeof DecompressionStream !== 'function') return Promise.reject(new Error('浏览器不支持 DecompressionStream'));
    const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).arrayBuffer().then(ab => {
      if (ab.byteLength > MAX_TOTAL) throw new Error('解压后过大');
      return new Uint8Array(ab);
    });
  }

  function inspectBuffer(gz) {
    return decompressGzip(gz).then(tar => {
      const rows = parseTar(tar);
      const map = new Map();
      rows.forEach(r => { const p = normPath(r.path); if (map.has(p)) throw new Error('重复文件：' + p); map.set(p, r.data); });
      const manBuf = map.get('manifest.json');
      if (!manBuf) throw new Error('缺 manifest.json');
      let man; try { man = JSON.parse(utf8(manBuf)); } catch (e) { throw new Error('manifest 不是合法 JSON'); }
      if (man.format !== 'odpack' || man.version !== 1) throw new Error('不是 odpack v1');
      if (!man.id || !/^[\w\u4e00-\u9fa5.-]+$/.test(man.id)) throw new Error('manifest.id 非法');
      const list = Array.isArray(man.files) ? man.files : [];
      if (!list.length) throw new Error('manifest.files 为空');
      const seen = new Set();
      return list.reduce((p, f) => p.then(() => {
        const path = normPath(f.path);
        if (seen.has(path)) throw new Error('manifest 重复路径：' + path);
        seen.add(path);
        const data = map.get(path);
        if (!data) throw new Error('manifest 文件不存在：' + path);
        if (data.length !== Number(f.size)) throw new Error('文件大小不符：' + path);
        if (!/^(book\.json|book\.import\.json|worlds\/)/.test(path)) throw new Error('不允许的路径：' + path);
        if (path.indexOf('worlds/') === 0 && path.indexOf('worlds/' + man.id + '/') !== 0) throw new Error('worlds 不属于本书：' + path);
        return shaHex(data).then(h => { if (h !== f.sha256) throw new Error('哈希不符：' + path); });
      }), Promise.resolve()).then(() => {
        map.forEach((data, path) => {
          if (path === 'manifest.json' || path === 'CREDITS.md') return;
          if (!seen.has(path)) throw new Error('包内有未登记文件：' + path);
        });
        const bookBuf = map.get('book.json');
        if (!bookBuf) throw new Error('缺 book.json');
        let book; try { book = JSON.parse(utf8(bookBuf)); } catch (e) { throw new Error('book.json 不是合法 JSON'); }
        if (book.id !== man.id) throw new Error('book.id 与 manifest.id 不一致');
        if (book.tier !== man.tier) throw new Error('book.tier 与 manifest.tier 不一致');
        return { manifest: man, book: book, files: map };
      });
    });
  }

  function importData(info) {
    const f = info.files.get('book.import.json');
    if (f) {
      const j = JSON.parse(utf8(f));
      const d = (j && j.data) ? j.data : j;
      if (!d || !d.id) throw new Error('book.import.json 缺 book.data.id');
      if (d.id !== info.manifest.id) throw new Error('book.import.id 与 manifest 不一致');
      return d;
    }
    const b = info.book;
    return {
      id: b.id, name: b.name, description: b.description || '', modes: ['llm'], worldbook: '',
      scene: { gridWidth: 14, gridHeight: 9, obstacles: [], spawns: [] },
      regions: b.regions || [], npcs: b.npcs || [], chapters: b.chapters || [],
      llm: { worldview: '', opening: '', goal: '', endCondition: '', style: '', extra: '', scanDepth: 4,
        dmRules: { useDefault: true, extra: [] }, pool: [], entries: [] }
    };
  }

  function installBuffer(gz) {
    return inspectBuffer(gz).then(info => {
      if (!OD.store || !OD.store.srcPut || !OD.store.importEntry) throw new Error('store 未就绪');
      const be = OD.store.srcBackendName ? OD.store.srcBackendName() : 'unknown';
      if (be === 'memory') throw new Error('本机服务未运行：导入要写 worlds/，先启动服务再试');
      const data = importData(info);
      const worldFiles = [];
      info.files.forEach((buf, p) => { if (/^worlds\/.+\/[^/]+\.md$/.test(p)) worldFiles.push({ p, buf }); });
      const chapters = new Map((data.chapters || []).map(c => [String(c.textRef || ''), c]));
      worldFiles.sort((a, b) => a.p.localeCompare(b.p));
      return worldFiles.reduce((pr, w) => pr.then(() => {
        const fname = w.p.split('/').pop();
        const chId = fname.replace(/\.md$/i, '');
        const ch = chapters.get(w.p) || {};
        return OD.store.srcPut(data.id, {
          id: chId, title: ch.title || chId, text: utf8(w.buf),
          order: Number(ch.order != null ? ch.order : ch.index) || 1
        }).then(r => { if (!r || r.ok === false) throw new Error('章节写入失败：' + chId + '（' + ((r && r.reason) || 'error') + '）'); });
      }), Promise.resolve()).then(() => {
        const res = OD.store.importEntry('script', { kind: 'script', version: 1, data: data });
        if (!res || !res.ok) throw new Error('书导入失败：' + ((res && res.error) || 'error'));
        return { id: info.manifest.id, name: info.book.name, tier: info.manifest.tier, chapters: worldFiles.length, replaced: !!res.replaced };
      });
    });
  }

  function installFile(file) {
    if (!file) return Promise.reject(new Error('没有选择文件'));
    if (!/\.odpack$/i.test(file.name || '')) return Promise.reject(new Error('请选择 .odpack 文件'));
    return file.arrayBuffer().then(ab => installBuffer(new Uint8Array(ab)));
  }

  return { inspectBuffer: inspectBuffer, installBuffer: installBuffer, installFile: installFile, parseTar: parseTar, normPath: normPath };
})();
