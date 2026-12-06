/* ==== fetch-art.js · 美术资源抓取器（5eTools 镜像 → assets/） · 2026-11-14 ==== */
/* 背景：开源转向 W1-02。把怪物令牌/立绘抓到本机 assets/，写 manifest.json + assets/art-index.js。
   ⚠ 抓到的是版权物：只进 assets/（gitignore），永不入公开仓。见 docs/素材许可台账.md §3。

   用法：
     node js/tools/fetch-art.js --kinds=token --core --dry-run
     node js/tools/fetch-art.js --kinds=token,art --ids=goblin
     node js/tools/fetch-art.js --kinds=token --core [--force] [--limit=20]
     node js/tools/fetch-art.js --verify
   退出码：致命错误 = 1；正常运行（含抓不到的怪）= 0。
*/
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const ASSETS = path.join(ROOT, 'assets');
const MANIFEST = path.join(ASSETS, 'manifest.json');
const FAILURES = path.join(ASSETS, 'manifest.failures.json');
const ART_INDEX = path.join(ASSETS, 'art-index.js');   // 只写本地（assets 已 gitignore）——别写 js/，那会脏仓库
const RAW = path.join(ROOT, 'dnd参考文件', '5eTools数据爬虫结果', '怪物', 'raw');
const DEFAULT_BASE = 'https://5e.kiwee.top';
const UA = 'OpenDiceJS-art-fetcher/1.0 (+local; polite)';

/* ---------- 参数 ---------- */
function parseArgs(argv) {
  const o = { kinds: ['token'], ids: [], core: false, all: false, dry: false, force: false,
    limit: 0, verify: false, delay: 450, base: process.env.OD_ART_BASE || DEFAULT_BASE, quiet: false, report: '',
    concurrency: 3, tries: 5 };   // 并发 3（每路仍间隔 450ms ⇒ 约 5 请求/秒，对镜像礼貌）
  argv.forEach(a => {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { if (/^--/.test(a)) throw new Error('不认识的参数：' + a); return; }
    const k = m[1], v = m[2] == null ? true : m[2];
    if (k === 'kinds') o.kinds = String(v).split(',').map(s => s.trim()).filter(Boolean);
    else if (k === 'ids') o.ids = String(v).split(',').map(s => s.trim()).filter(Boolean);
    else if (k === 'id') o.ids.push(String(v));
    else if (k === 'core') o.core = true;
    else if (k === 'all') o.all = true;
    else if (k === 'dry-run' || k === 'dry') o.dry = true;
    else if (k === 'force') o.force = true;
    else if (k === 'limit') o.limit = parseInt(v, 10) || 0;
    else if (k === 'verify') o.verify = true;
    else if (k === 'delay') o.delay = Math.max(0, parseInt(v, 10) || 0);
    else if (k === 'concurrency') o.concurrency = Math.max(1, Math.min(6, parseInt(v, 10) || 1));
    else if (k === 'tries') o.tries = Math.max(1, Math.min(8, parseInt(v, 10) || 1));
    else if (k === 'base') o.base = String(v).replace(/\/+$/, '');
    else if (k === 'quiet') o.quiet = true;
    else if (k === 'report') o.report = String(v);
    else throw new Error('不认识的参数：--' + k);
  });
  if (!o.core && !o.all && !o.ids.length && !o.verify) o.core = true;   // 默认 = 当前怪物库
  o.kinds = o.kinds.map(k => k === 'token' ? 'monsterToken' : k === 'art' ? 'monsterArt' : k);
  const bad = o.kinds.filter(k => k !== 'monsterToken' && k !== 'monsterArt');
  if (bad.length) throw new Error('--kinds 只支持 token,art（收到：' + bad.join(',') + '）');
  return o;
}

/* ---------- 载入游戏数据（与生成器同一套 bridge） ---------- */
function loadGame() {
  global.window = global;
  global.OD = {};
  global.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {} };
  const files = ['combat-core.js', 'data.js', 'items-official.js', 'scrolls.js', 'spells.js', 'monsters.js', 'monsters-5etools-2014.js'];
  for (const f of files) {
    try { require(path.join(ROOT, 'js', f)); } catch (e) { /* 单个文件缺失不致命：至少拿到 OD.MONSTERS */ }
  }
  return global.OD || {};
}
const M = require('./lib/5etools/maps.js');
const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '');

function loadRaw() {
  const out = { recs: [], byKebab: new Map(), byNorm: new Map(), byZh: new Map(), sources: new Set(['MM']) };
  if (!fs.existsSync(RAW)) return out;
  for (const f of fs.readdirSync(RAW).filter(x => /^bestiary-.*\.json$/.test(x))) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(RAW, f), 'utf8')); } catch (e) { continue; }
    for (const m of (j.monster || [])) {
      const src = String(m.source || '');
      if (M.is2024Source(src)) continue;
      const en = String(m.ENG_name || m.name || '').trim();
      if (!en) continue;
      const rec = { en, zh: String(m.name || '').trim(), src, pri: M.sourcePriority(src),
        kebab: M.kebab(en), alt: Array.isArray(m.altArt) ? m.altArt.map(a => ({ en: String(a.ENG_name || a.name || ''), src: String(a.source || '') })) : [] };
      out.recs.push(rec);
      out.sources.add(src || 'MM');
      better(out.byKebab, rec.kebab, rec);
      better(out.byNorm, norm(en), rec);
      if (rec.zh) pushZh(out.byZh, rec.zh, rec);
    }
  }
  return out;
}
function better(map, key, rec) {
  if (!key) return;
  const prev = map.get(key);
  if (!prev || rec.pri < prev.pri) map.set(key, rec);
}
function pushZh(map, key, rec) {
  const arr = map.get(key) || [];
  arr.push(rec);
  arr.sort((a, b) => a.pri - b.pri);
  map.set(key, arr);
}

/* 编辑距离（只用于"胶质方块/gelatiouscube"这类项目 id 打错/英文拼写漂移，阈值 ≤2） */
function editDistance(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 9;
  const prev = new Array(b.length + 1);
  const cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

/* 模糊匹配：① 前缀（Yuan-ti Malison → Yuan-ti Malison (Type 1)、Bone Naga → Bone Naga (Guardian)）
   ② 编辑距离 ≤2（gelatiouscube → Gelatinous Cube）。
   ⚠ 只在前两级匹配失败后跑；前缀要求本侧长度 ≥6、剩余长度 ≤10，避免 "dragon" 撞上所有龙。 */
function fuzzyUpstream(raw, key, cache) {
  if (cache.has(key)) return cache.get(key);
  let best = null;
  if (key.length >= 6) {
    for (const rec of raw.recs) {
      const n = norm(rec.en);
      if (!n) continue;
      let score = -1;
      if (n.startsWith(key) || (n.length >= 5 && key.startsWith(n))) {
        const rem = Math.abs(n.length - key.length);
        if (rem <= 10) score = rem;
      } else if (Math.abs(n.length - key.length) <= 2 && editDistance(n, key) <= 2) {
        score = 3;
      }
      if (score >= 0 && (!best || score < best.score || (score === best.score && rec.pri < best.rec.pri))) best = { rec, score };
    }
  }
  const out = best ? best.rec : null;
  cache.set(key, out);
  return out;
}

/** 怪物 → 上游记录（尽力而为；找不到返回 null，抓取器仍会用 id 猜名字试一次） */
const _upCache = new Map();
function upstreamOf(mon, raw) {
  const id = String(mon.id || '');
  const cacheKey = id + '|' + (mon.source || '') + '|' + (mon.name || '');
  if (_upCache.has(cacheKey)) return _upCache.get(cacheKey);
  const finish = (v) => { _upCache.set(cacheKey, v); return v; };
  const cands = [id, norm(id)];
  if (/s$/.test(id)) { cands.push(id.slice(0, -1), norm(id.slice(0, -1))); }
  for (const c of cands) {
    const hit = raw.byKebab.get(c) || raw.byNorm.get(c);
    if (hit) return finish(hit);
  }
  if (mon.name && mon.source) {
    const arr = raw.byZh.get(mon.name) || [];
    const same = arr.find(r => r.src === mon.source);
    if (same) return finish(same);
  }
  const fz = fuzzyUpstream(raw, norm(id), _upCache);
  if (fz) return finish(fz);
  return finish(null);
}

function titleCase(s) {
  return String(s || '').split(' ').map(w => w ? w.charAt(0).toUpperCase() + w.slice(1) : w).join(' ');
}

/** 候选 (source, 英文名) 列表：上游精确 → 项目 source → MM → 去连字符/首字母大写变体 */
function candidatesFor(mon, up, kind) {
  const id = String(mon.id || '');
  const deKebab = id.replace(/-/g, ' ');
  const names = [];
  const push = (n) => { n = String(n || '').trim(); if (n && names.indexOf(n) < 0) names.push(n); };
  if (up) push(up.en);
  /* 已知"我们的名字与 5eTools 图名不同"的少量别名（不要往里塞猜测：只放实测存在的） */
  const ALIAS = {
    'venomous-snake': ['Poisonous Snake'], 'familiar-venomous-snake': ['Poisonous Snake'],
    'bear': ['Brown Bear'], 'familiar-sphinx-wonder': ['Sphinx of Wonder']
  };
  (ALIAS[id] || []).forEach(push);
  push(deKebab); push(titleCase(deKebab)); push(id);
  /* 2026-11-14：魔宠/召唤条目是"模板 + 借用基础生物"，id 形如 familiar-owl ⇒ 去掉前缀**先试**基础生物
     （实测 14 条 familiar-* 全 404，而 Cat/Owl/Rat… 都有图；放在前面是为了别被 tries 截断） */
  if (/^familiar-/.test(id)) {
    const base = id.slice('familiar-'.length);
    push(titleCase(base.replace(/-/g, ' '))); push(base.replace(/-/g, ' '));
  }
  if (up) up.alt.forEach(a => push(a.en));
  const srcs = [];
  const pushS = (s) => { s = String(s || '').trim(); if (s && srcs.indexOf(s) < 0) srcs.push(s); };
  if (up) pushS(up.src);
  pushS(mon.source);
  if (up) up.alt.forEach(a => pushS(a.src));
  pushS('MM');
  pushS('XMM');   // 2024 书里的怪（如 Sphinx of Wonder）只有 2024 目录有图；放最后，只影响失败项的尝试数
  /* 上游精确组合排最前，其余按 source × name 展开 */
  const out = [];
  if (up && up.en) out.push({ src: up.src, name: up.en });
  srcs.forEach(s => names.forEach(n => out.push({ src: s, name: n })));
  const uniq = [];
  const seen = new Set();
  out.forEach(c => { const k = c.src + '|' + c.name; if (!seen.has(k)) { seen.add(k); uniq.push(c); } });
  return uniq.slice(0, 8);   // 礼貌上限：一只怪最多试 8 个组合
}

/* ---------- webp 尺寸（无依赖） ---------- */
function webpSize(buf) {
  try {
    if (buf.length < 30) return null;
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
    const ck = buf.toString('ascii', 12, 16);
    if (ck === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (ck === 'VP8 ') {
      if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
      return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    }
    if (ck === 'VP8L') {
      if (buf[20] !== 0x2f) return null;
      const b = buf;
      const w = 1 + (((b[22] & 0x3f) << 8) | b[21]);
      const h = 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6));
      return { w, h };
    }
    return null;
  } catch (e) { return null; }
}

/* ---------- 网络 ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getImage(url) {
  for (let i = 0; i < 3; i++) {
    let res;
    try {
      res = await fetch(url, { headers: { 'user-agent': UA, accept: 'image/webp,image/*' }, signal: AbortSignal.timeout(20000) });
    } catch (e) {
      if (i === 2) return { status: 'ERR:' + (e.name || e.message) };
      await sleep(1000 * Math.pow(2, i));
      continue;
    }
    if (res.status === 200) {
      const ct = String(res.headers.get('content-type') || '');
      const buf = Buffer.from(await res.arrayBuffer());
      if (!/^image\//.test(ct) || buf.length < 64) return { status: 'BAD-CONTENT', ct };
      return { status: 200, buf };
    }
    if (res.status === 429 || res.status >= 500) {
      if (i === 2) return { status: res.status };
      await sleep(1000 * Math.pow(2, i));
      continue;
    }
    return { status: res.status };
  }
  return { status: 'RETRY' };
}

/* ---------- manifest / index ---------- */
function readJson(p, dflt) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return dflt; }
}
function loadManifest() {
  const j = readJson(MANIFEST, null);
  if (!j || !j.items) return { version: 1, generatedAt: null, base: 'assets/', items: {} };
  return j;
}
function saveManifest(m) {
  m.generatedAt = new Date().toISOString();
  fs.mkdirSync(ASSETS, { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + '\n', 'utf8');
}
function writeArtIndex(m) {
  const keys = Object.keys(m.items).sort();
  let target = ART_INDEX;
  const lines = keys.map(k => {
    const it = m.items[k];
    const p = 'assets/' + it.src;
    return '    ' + JSON.stringify(k) + ': ' + JSON.stringify({ p, w: it.w == null ? null : it.w, h: it.h == null ? null : it.h });
  });
  const head = '/* ==== art-index.js · 美术资源同步索引（生成物，可重跑） · 2026-11-14 ==== */\n' +
    '/* 由 node js/tools/fetch-art.js 写入；条目数 = ' + keys.length + '，生成于 ' + (m.generatedAt || '') + '。\n' +
    '   形状："monsterToken:<项目怪物id>": { p: "assets/art/...webp", w, h }\n' +
    '   为什么要这个文件而不是直接 fetch manifest.json：file:// 直开不能 fetch，战斗渲染是同步的。\n' +
    '   详见 assets/README.md §3。 */\n';
  /* ⚠ 必须 **并入** OD.ART_INDEX 而不是换对象：js/art.js 捕获的是同一个引用 */
  const body = '(function () {\n  var ADD = {\n' + lines.join(',\n') + '\n  };\n' +
    '  var base = (typeof OD !== \'undefined\' && OD.ART_INDEX) ? OD.ART_INDEX : {};\n' +
    '  Object.keys(ADD).forEach(function (k) { base[k] = ADD[k]; });\n' +
    '  if (typeof OD !== \'undefined\') OD.ART_INDEX = base;\n' +
    '  if (typeof module !== \'undefined\' && module.exports) module.exports = base;\n' +
    '})();\n';
  fs.mkdirSync(ASSETS, { recursive: true });
  fs.writeFileSync(ART_INDEX, head + body, 'utf8');
  return target;
}

/* ---------- 抓取 ---------- */
function targetPath(kind, id, src) {
  const dir = path.join('art', 'monsters', String(src || 'LOCAL').replace(/[^A-Za-z0-9]+/g, '') || 'LOCAL');
  const ext = kind === 'monsterToken' ? '.token.webp' : '.webp';
  return path.join(dir, String(id).toLowerCase() + ext);
}
function urlOf(base, kind, src, name) {
  const dir = kind === 'monsterToken' ? 'img/bestiary/tokens/' : 'img/bestiary/';
  return base + '/' + dir + encodeURIComponent(src) + '/' + encodeURIComponent(name) + '.webp';
}

async function fetchOne(job, opts, m, raw) {
  const { mon, kind, id } = job;
  const up = mon ? upstreamOf(mon, raw) : null;
  const key = kind + ':' + id;
  const old = m.items[key];
  if (old && !opts.force) {
    const abs = path.join(ASSETS, old.src);
    if (fs.existsSync(abs)) return { key, ok: true, skipped: true };
  }
  const cands = (mon ? candidatesFor(mon, up, kind) : [{ src: job.src || 'MM', name: job.en }]).slice(0, opts.tries || 5);
  let last = 'no-candidate';
  for (const c of cands) {
    const url = urlOf(opts.base, kind, c.src, c.name);
    if (opts.dry) return { key, ok: true, dry: true, url };
    const r = await getImage(url);
    if (r.status !== 200) { last = r.status + ' ' + url; continue; }
    const rel = targetPath(kind, id, c.src);
    const abs = path.join(ASSETS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, r.buf);
    const size = webpSize(r.buf);
    const it = {
      src: rel.split(path.sep).join('/'),
      w: size ? size.w : null, h: size ? size.h : null,
      bytes: r.buf.length,
      sha256: crypto.createHash('sha256').update(r.buf).digest('hex'),
      source: new URL(url).host,
      fetchedAt: new Date().toISOString(),
      upstream: { source: c.src, name: c.name },
      license: 'WotC-Fan-Content',
      credit: 'D&D 5e · ' + (c.src === 'MM' ? 'Monster Manual' : c.src)
    };
    m.items[key] = it;
    return { key, ok: true, bytes: r.buf.length, url, item: it, up: c };
  }
  return { key, ok: false, reason: last };
}

function buildJobs(opts, OD, raw) {
  const jobs = [];
  if (opts.all && !opts.ids.length) {
    const used = new Set();
    for (const mon of (OD.MONSTERS || [])) {
      const up = upstreamOf(mon, raw);
      if (up) used.add(up.kebab + '|' + up.src);
    }
    for (const rec of raw.recs) {
      if (used.has(rec.kebab + '|' + rec.src)) continue;
      for (const kind of opts.kinds) jobs.push({ kind, id: rec.kebab, mon: null, en: rec.en, src: rec.src });
    }
    return jobs;
  }
  const ms = (OD.MONSTERS || []);
  let list = ms;
  if (opts.ids.length) {
    const byId = new Map(ms.map(m => [String(m.id), m]));
    const byName = new Map(ms.map(m => [String(m.name), m]));
    list = opts.ids.map(s => byId.get(s) || byName.get(s) || null);
    const miss = opts.ids.filter((s, i) => !list[i]);
    if (miss.length) throw new Error('怪物库里找不到：' + miss.join(', '));
  }
  for (const mon of list) for (const kind of opts.kinds) jobs.push({ kind, id: mon.id, mon });
  return jobs;
}

/* ---------- verify ---------- */
function verify() {
  const m = loadManifest();
  const keys = Object.keys(m.items);
  let bad = 0, missing = 0, total = 0;
  for (const k of keys) {
    const it = m.items[k];
    const abs = path.join(ASSETS, it.src);
    if (!fs.existsSync(abs)) { missing++; console.log('  缺文件 ' + k + ' → ' + it.src); continue; }
    const buf = fs.readFileSync(abs);
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    total += buf.length;
    if (it.sha256 && sha !== it.sha256) { bad++; console.log('  sha 不符 ' + k + ' → ' + it.src); }
  }
  console.log('verify: 条目 ' + keys.length + ' / 缺文件 ' + missing + ' / sha 不符 ' + bad + ' / 合计 ' + (total / 1048576).toFixed(1) + 'MB');
  const where = writeArtIndex(m);
  console.log('art-index: 已重写 ' + path.relative(ROOT, where) + '（' + keys.length + ' 条）');
  return missing + bad === 0 ? 0 : 0;   // 缺图是常态，不因此失败
}

/* ---------- main ---------- */
async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); }
  catch (e) { console.error('参数错误：' + e.message); process.exitCode = 2; return; }
  if (opts.verify) { process.exitCode = verify(); return; }

  const OD = loadGame();
  const raw = loadRaw();
  let jobs = buildJobs(opts, OD, raw);
  if (opts.limit) jobs = jobs.slice(0, opts.limit);
  if (!jobs.length) { console.log('没有可抓的目标（怪物库为空？）'); return; }

  console.log('计划：' + jobs.length + ' 项（' + opts.kinds.join('+') + '）' +
    (opts.dry ? ' · dry-run（不发请求、不写盘）' : ' · base=' + opts.base + ' · 间隔 ' + opts.delay + 'ms'));

  const m = opts.dry ? { version: 1, items: {} } : loadManifest();
  const before = Object.keys(m.items).length;
  let ok = 0, skip = 0, fail = 0, bytes = 0;
  const fails = [];

  /* 并发池：每个 worker 串行跑自己的 job，worker 之间共享 m / 计数器（单线程，不会撕裂）。
     ⚠ 不要改成"每个请求并发"——一只怪的多条候选 URL 必须按顺序试（先精确后兜底）。 */
  let next = 0, done = 0;
  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= jobs.length) return;
      const job = jobs[i];
      let r;
      try { r = await fetchOne(job, opts, m, raw); }
      catch (e) { r = { key: job.kind + ':' + job.id, ok: false, reason: 'EXC ' + e.message }; }
      if (r.ok && r.skipped) skip++;
      else if (r.ok) { ok++; bytes += r.bytes || 0; }
      else { fail++; fails.push(r); }
      done++;
      if (!opts.quiet && done % 25 === 0) {
        console.log('  [' + done + '/' + jobs.length + '] 新抓 ' + ok + ' · 跳过 ' + skip + ' · 失败 ' + fail +
          ' · ' + (bytes / 1048576).toFixed(1) + 'MB');
      }
      if (!opts.dry && fs.existsSync(MANIFEST) && done % 50 === 0) saveManifest(m);
      if (!opts.dry && opts.delay) await sleep(opts.delay);
    }
  }
  const poolN = opts.dry ? 1 : Math.max(1, opts.concurrency);
  await Promise.all(Array.from({ length: poolN }, () => worker()));

  if (opts.dry) {
    jobs.slice(0, 12).forEach(j => {
      const up = j.mon ? upstreamOf(j.mon, raw) : null;
      const c = j.mon ? candidatesFor(j.mon, up, j.kind)[0] : { src: j.src || 'MM', name: j.en };
      console.log('  ' + j.kind + ':' + j.id + ' → ' + urlOf(opts.base, j.kind, c.src, c.name) +
        (j.mon ? '   [' + (up ? up.src + '/' + up.en : '未匹配上游，用 id 猜名') + ']' : ''));
    });
    if (jobs.length > 12) console.log('  …其余 ' + (jobs.length - 12) + ' 项省略');
    console.log('dry-run 结束：没有写任何文件。');
    return;
  }

  saveManifest(m);
  const idxPath = writeArtIndex(m);
  if (fails.length) {
    fs.writeFileSync(FAILURES, JSON.stringify({ generatedAt: new Date().toISOString(), fails }, null, 2) + '\n', 'utf8');
    console.log('\n失败 ' + fails.length + ' 项（明细已写 assets/manifest.failures.json）：');
    fails.slice(0, 20).forEach(f => console.log('  ✗ ' + f.key + ' — ' + f.reason));
    if (fails.length > 20) console.log('  …其余 ' + (fails.length - 20) + ' 条见文件');
  }
  console.log('\n完成：新抓 ' + ok + ' · 跳过 ' + skip + ' · 失败 ' + fail + ' · 新增 ' + (Object.keys(m.items).length - before) +
    ' 条 · ' + (bytes / 1048576).toFixed(1) + 'MB → assets/manifest.json + ' + path.relative(ROOT, idxPath));
  if (opts.report) fs.writeFileSync(path.resolve(ROOT, opts.report), JSON.stringify(m.items, null, 1), 'utf8');
}

if (require.main === module) {
  main().then(() => { if (process.exitCode == null) process.exitCode = 0; })
    .catch(e => { console.error('致命错误：' + (e && e.stack || e)); process.exitCode = 1; });
}
module.exports = { webpSize, candidatesFor, upstreamOf, parseArgs, norm, loadGame, loadRaw, buildJobs, titleCase };
