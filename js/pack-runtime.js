/* ==== pack-runtime.js · 内容包运行时（R1） · 2026-12-06 ====
   职责：从本机服务列出 data/packs/<id>，加载 index.js，把规则/法术/技能/物品/卷轴/
        手册/怪物索引注册到运行时；正文块仍按需加载。
   边界：内容包是 JS（会执行）；只加载用户安装在本机 data/packs 的包；失败不崩页。
   ============================================================== */
'use strict';
var OD = window.OD || {};
OD.packs = (function () {
  var loaded = {}, failed = {}, pending = {}, listCache = [], booted = false, booting = null;
  var bootErrors = [];

  function verQuery() {
    try {
      var tags = document.querySelectorAll('script[src*="?v="]');
      var src = tags.length ? tags[tags.length - 1].getAttribute('src') : '';
      var m = /\?v=([0-9a-z]+)/.exec(src || '');
      return m ? ('?v=' + m[1]) : '';
    } catch (e) { return ''; }
  }
  function scriptUrl(rel) { return rel + verQuery(); }

  function request(path) {
    if (!OD.localApi || !OD.localApi.request) return Promise.reject(new Error('no-service'));
    return OD.localApi.request(path, { cache: 'no-store' }).then(function (r) {
      if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
      return r.json();
    });
  }

  function list() {
    return request('/api/content').then(function (j) {
      listCache = (j && j.items) || [];
      return listCache;
    });
  }
  function installed() { return listCache.slice(); }
  function enabled(id) { return !failed[id]; }
  function status() {
    return { list: listCache.slice(), loaded: Object.keys(loaded), failed: Object.assign({}, failed), errors: bootErrors.slice() };
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var el = document.createElement('script');
      el.src = scriptUrl(src);
      el.onload = function () { resolve(true); };
      el.onerror = function () { reject(new Error('脚本加载失败：' + src)); };
      (document.head || document.body || document.documentElement).appendChild(el);
    });
  }
  function loadScripts(urls) {
    var list = urls || [];
    var p = Promise.resolve();
    list.forEach(function (u) { p = p.then(function () { return loadScript(u); }); });
    return p;
  }

  function loadOne(item) {
    var id = item && item.id;
    if (!id || loaded[id] || failed[id]) return Promise.resolve(!!loaded[id]);
    return new Promise(function (resolve) {
      pending[id] = {
        ok: function () { loaded[id] = true; delete pending[id]; resolve(true); },
        bad: function (e) { failed[id] = String(e && e.message || e); delete pending[id]; bootErrors.push(id + ': ' + failed[id]); resolve(false); }
      };
      loadScript('data/packs/' + id + '/index.js').catch(function (e) {
        if (pending[id]) pending[id].bad(e);
      });
    });
  }

  function boot() {
    if (booted) return Promise.resolve(true);
    if (booting) return booting;
    booting = list().then(function (items) {
      var seq = Promise.resolve();
      (items || []).forEach(function (it) {
        if (!it || it.kind === 'adventure') return;
        seq = seq.then(function () { return loadOne(it); });
      });
      return seq.then(function () { booted = true; booting = null; return true; });
    }).catch(function (e) {
      bootErrors.push('list: ' + String(e && e.message || e));
      booted = false; booting = null;
      return false;
    });
    return booting;
  }

  function ready(id) {
    var p = pending[id];
    if (p) p.ok();
  }
  function fail(id, e) {
    var p = pending[id];
    if (p) p.bad(e);
  }

  /* ---------- 注册 API（pack 的 index/content 调用） ---------- */
  function uniqPush(dst, src, key) {
    dst = Array.isArray(dst) ? dst : (Array.isArray(src) ? [] : []);
    var have = {};
    dst.forEach(function (x) { if (x && x.id) have[x.id] = 1; });
    (src || []).forEach(function (x) {
      if (!x) return;
      var k = (key && x[key]) || x.id;
      if (k && have[k]) return;
      if (k) have[k] = 1;
      dst.push(x);
    });
    return dst;
  }
  function registerRules(o) {
    o = o || {};
    ['RACES', 'CLASSES', 'FEATS', 'BACKGROUNDS', 'INVOCATIONS', 'METAMAGIC', 'ELEMENTS',
      'ELEMENTAL_DISCIPLINES', 'PACT_BOONS', 'PACT_WEAPONS', 'MANEUVERS', 'RUNES',
      'ARCANE_SHOTS', 'SUMMONS'].forEach(function (k) {
        if (!(k in o)) return;
        if (Array.isArray(o[k])) OD[k] = uniqPush(OD[k], o[k]);
        else if (o[k] && typeof o[k] === 'object') {
          OD[k] = OD[k] || {};
          Object.keys(o[k]).forEach(function (sub) {
            var v = o[k][sub];
            if (Array.isArray(v)) OD[k][sub] = uniqPush(OD[k][sub], v);
            else OD[k][sub] = v;
          });
        }
      });
    if (o.SUBCLASSES) {
      OD.SUBCLASSES = OD.SUBCLASSES || {};
      Object.keys(o.SUBCLASSES).forEach(function (cls) { OD.SUBCLASSES[cls] = uniqPush(OD.SUBCLASSES[cls], o.SUBCLASSES[cls]); });
    }
    if (o.SKILLS) registerSkills(o.SKILLS);
  }
  function registerSpells(src) {
    src = src || {};
    OD.SPELLS = OD.SPELLS || {};
    Object.keys(src).forEach(function (cls) {
      var d = OD.SPELLS[cls] || (OD.SPELLS[cls] = {});
      var s = src[cls] || {};
      Object.keys(s).forEach(function (k) {
        if (Array.isArray(s[k])) d[k] = uniqPush(d[k], s[k]);
        else d[k] = s[k];
      });
    });
  }
  function registerSkills(src) {
    OD.SKILLS = OD.SKILLS || {};
    Object.keys(src || {}).forEach(function (id) { if (!OD.SKILLS[id]) OD.SKILLS[id] = src[id]; });
  }
  function registerItems(src) {
    OD.ITEMS = uniqPush(OD.ITEMS, src || []);
  }
  function registerScrolls(src) {
    OD.SCROLLS = OD.SCROLLS || {};
    Object.keys(src || {}).forEach(function (id) { if (!OD.SCROLLS[id]) OD.SCROLLS[id] = src[id]; });
  }
  function registerPhb(phb) {
    if (phb && phb.docs) OD.PHB = phb;
  }
  function registerBestiary(records, chunks, opts) {
    var ctx = OD.PACK_LOAD_CTX || {};
    var base = (opts && opts.base) || ctx.chunkBase || '';
    if (base) {
      OD.BESTIARY_CHUNK_BASE = OD.BESTIARY_CHUNK_BASE || {};
      (chunks || []).forEach(function (k) { if (k) OD.BESTIARY_CHUNK_BASE[k] = base; });
    }
    var n = OD.registerBestiary ? OD.registerBestiary(records, chunks) : 0;
    /* 5eTools 索引本身没有 chunk 字段；按 source 补一个，prefetch 才能只拉需要的块。 */
    try {
      (OD.MONSTERS || []).forEach(function (m) {
        if (m && !m.chunk && m.source) {
          var k = '5etools-' + String(m.source).toLowerCase();
          if (OD.BESTIARY_CHUNK_BASE && OD.BESTIARY_CHUNK_BASE[k]) m.chunk = k;
        }
      });
    } catch (e) {}
    return n;
  }

  return {
    list: list, installed: installed, enabled: enabled, status: status,
    boot: boot, load: loadOne, ready: ready, fail: fail,
    loadScript: loadScript, loadScripts: loadScripts,
    registerRules: registerRules, registerSpells: registerSpells,
    registerSkills: registerSkills, registerItems: registerItems,
    registerScrolls: registerScrolls, registerPhb: registerPhb,
    registerBestiary: registerBestiary
  };
})();
