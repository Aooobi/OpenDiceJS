/* ==== audit-settings.js · 设置叶子键消费审计（M4） · 2026-11-15 ====
   用法：node js/tools/audit-settings.js
   输出：DEFAULT_SETTINGS 的每个叶子键 → 生产 js（排除 store/panel-settings/test/tools）里的命中数。
   0 命中 = 死键（除非在 WHITELIST 里写明原因）。settings.test.js 复用本文件的 leaves/scan。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const JS_ROOT = path.resolve(__dirname, '..');
const SKIP = new Set(['store.js', 'panel-settings.js']);
const SKIP_DIRS = new Set(['test', 'tools']);   // dice3d 是生产，要算

function stubStore() {
  if (global.OD && global.OD.store) return global.OD.store;
  global.window = global;
  global.OD = {};
  global.localStorage = {
    _m: {},
    getItem(k) { return k in this._m ? this._m[k] : null; },
    setItem(k, v) { this._m[k] = String(v); },
    removeItem(k) { delete this._m[k]; },
    clear() { this._m = {}; },
    key(i) { return Object.keys(this._m)[i] || null; }
  };
  Object.defineProperty(global.localStorage, 'length', { get() { return Object.keys(this._m).length; } });
  require(path.join(JS_ROOT, 'store.js'));
  return global.OD.store;
}

function leaves() {
  const store = stubStore();
  const d = store.defaultSettings();
  const out = [];
  (function walk(o, p) {
    Object.keys(o).forEach(k => {
      const v = o[k];
      const q = p ? p + '.' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, q);
      else out.push(q);
    });
  })(d, '');
  return out;
}

function files(dir, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) return;
      files(path.join(dir, e.name), out);
    } else if (/.js$/.test(e.name) && !SKIP.has(e.name)) {
      out.push(path.join(dir, e.name));
    }
  });
  return out;
}

function scan() {
  const list = files(JS_ROOT, []);
  const texts = list.map(f => ({ f: path.relative(JS_ROOT, f), t: fs.readFileSync(f, 'utf8') }));
  return leaves().map(key => {
    const k = key.split('.').pop();
    const re = new RegExp('\\b' + k + '\\b', 'g');
    let hits = 0;
    const where = [];
    texts.forEach(x => {
      const m = x.t.match(re);
      if (m) { hits += m.length; where.push(x.f); }
    });
    return { key, hits, where: where.slice(0, 4) };
  });
}

if (require.main === module) {
  const rows = scan();
  rows.forEach(r => {
    console.log((r.hits ? 'ok  ' : '✗   ') + r.key.padEnd(28) + String(r.hits).padStart(3) + '  ' + r.where.join(', '));
  });
  const dead = rows.filter(r => !r.hits);
  console.log('\n' + rows.length + ' 个叶子键，' + dead.length + ' 个 0 命中');
  process.exit(dead.length ? 1 : 0);
}
module.exports = { leaves, scan };
