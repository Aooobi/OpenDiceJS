/* ==== gen-adventure.js · 逐章 LLM 抽取（W5-05） · 2026-11-15 ====
   安全默认：**不加 --run 只做 dry-run**（估 token、打印首章提示词，不发请求）。
   真正调用：DEEPSEEK_API_KEY=... node js/tools/gen-adventure.js --book "书名" --run
   断点：scratch/_tmp-books/<book>/<chapter>.json（已有且合法 ⇒ 跳过；--force 重跑）。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { splitBook } = require('./lib/adventure/split');
const { fromGame, extractEntities } = require('./lib/adventure/entities');
const { buildPrompt, parseJson, sanitize, estimateTokens, mockExtraction } = require('./lib/adventure/extract');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'dnd参考文件', '冒险模组');
const OUT_ROOT = path.join(ROOT, 'scratch', '_tmp-books');

function loadGame() {
  global.window = global;
  global.OD = {};
  global.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {}, clear() {}, key() { return null; } };
  require(path.join(ROOT, 'js', 'data.js'));
  require(path.join(ROOT, 'js', 'monsters.js'));
  require(path.join(ROOT, 'js', 'items-official.js'));
  return global.OD;
}

function args() {
  const a = {
    book: null, tier: 'A', maxChapters: 3, maxChars: 24000, run: false, mock: false,
    force: false, model: process.env.OPENAI_MODEL || 'deepseek-flash',
    baseUrl: process.env.OPENAI_BASE_URL || 'https://api.deepseek.com',
    keyEnv: 'DEEPSEEK_API_KEY', out: OUT_ROOT
  };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    const k = v[i];
    if (k === '--book') a.book = v[++i];
    else if (k === '--tier') a.tier = String(v[++i] || 'A').toUpperCase();
    else if (k === '--max-chapters') a.maxChapters = Math.max(1, parseInt(v[++i], 10) || 1);
    else if (k === '--max-chars') a.maxChars = Math.max(2000, parseInt(v[++i], 10) || 24000);
    else if (k === '--run') a.run = true;
    else if (k === '--mock') a.mock = true;
    else if (k === '--force') a.force = true;
    else if (k === '--model') a.model = v[++i];
    else if (k === '--base-url') a.baseUrl = v[++i];
    else if (k === '--key-env') a.keyEnv = v[++i];
    else if (k === '--out') a.out = path.resolve(v[++i]);
  }
  return a;
}

function safeId(s) { return String(s || '').replace(/[\\/:*?"<>|]+/g, '_'); }
function outputPath(a, bookId, chId) { return path.join(a.out, safeId(bookId), safeId(chId) + '.json'); }
function readExisting(p) {
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return j && j.extraction && typeof j.extraction === 'object' ? j : null;
  } catch (e) { return null; }
}
async function callLLM(a, prompt, key) {
  const url = String(a.baseUrl).replace(/\/+$/, '') + '/chat/completions';
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 120000);
      const res = await fetch(url, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
        body: JSON.stringify({
          model: a.model, temperature: 0.15, max_tokens: a.tier === 'B' ? 1200 : 2200,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: '你是严格的 DND 5e 冒险书结构化抽取器；只输出 JSON。' },
            { role: 'user', content: prompt }
          ]
        })
      });
      clearTimeout(timer);
      const text = await res.text();
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 200));
      const j = JSON.parse(text);
      const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!content) throw new Error('响应里没有 choices[0].message.content');
      return { content, usage: j.usage || null };
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await new Promise(r => setTimeout(r, 1200 * attempt));
    }
  }
  throw lastErr || new Error('LLM 调用失败');
}

function main() {
  const a = args();
  if (!a.book) { console.error('必须指定 --book "书名"（见 docs/冒险书目录-2026-11-15.md）'); process.exit(1); }
  const dirs = fs.readdirSync(SRC, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== 'raw').map(e => path.join(SRC, e.name));
  const dir = dirs.find(d => path.basename(d) === a.book || path.basename(d).indexOf(a.book) !== -1);
  if (!dir) { console.error('找不到书：' + a.book); process.exit(1); }
  const OD = loadGame();
  const dicts = fromGame(OD, null);
  const sp = splitBook(dir);
  const chapters = sp.chapters.slice(0, a.maxChapters);
  const rows = chapters.map(ch => {
    const anchors = extractEntities(ch.text, { monsters: dicts.monsters, items: dicts.items, places: null });
    const prompt = buildPrompt({ title: ch.title, text: ch.text, anchors, tier: a.tier, maxChars: a.maxChars });
    return { ch, anchors, prompt, tokens: estimateTokens(prompt) };
  });
  const total = rows.reduce((n, r) => n + r.tokens, 0) + rows.length * (a.tier === 'B' ? 700 : 1400);
  console.log(JSON.stringify({ book: sp.bookId, source: sp.source, chapters: sp.chapters.length, selected: rows.length, tier: a.tier, estimatedTokens: total, run: a.run, mock: a.mock }));
  if (!a.run && !a.mock) {
    console.log('\n--- dry-run：首章提示词预览（前 1200 字）---\n' + rows[0].prompt.slice(0, 1200));
    console.log('\n（未发请求。真跑：设置 DEEPSEEK_API_KEY 后加 --run；或先 --mock 验收断点/清洗。）');
    return;
  }
  if (a.mock) {
    rows.forEach(r => {
      const p = outputPath(a, sp.bookId, r.ch.id);
      if (!a.force && readExisting(p)) { console.log('跳过（已有）：' + p); return; }
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const extraction = mockExtraction(r.ch, r.anchors);
      fs.writeFileSync(p, JSON.stringify({ bookId: sp.bookId, chapterId: r.ch.id, title: r.ch.title, tier: a.tier, mock: true, at: new Date().toISOString(), extraction }, null, 2), 'utf8');
      console.log('mock → ' + p);
    });
    return;
  }
  const key = process.env[a.keyEnv];
  if (!key) { console.error('缺少 API Key：请设置环境变量 ' + a.keyEnv + ' 后再 --run（不会写进仓库）'); process.exit(1); }
  (async () => {
    for (const r of rows) {
      const p = outputPath(a, sp.bookId, r.ch.id);
      if (!a.force && readExisting(p)) { console.log('跳过（已有）：' + p); continue; }
      process.stdout.write('抽取 ' + r.ch.id + ' ' + (r.ch.title || '') + ' ... ');
      try {
        const out = await callLLM(a, r.prompt, key);
        const raw = parseJson(out.content);
        const extraction = sanitize(raw, a.tier);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, JSON.stringify({ bookId: sp.bookId, chapterId: r.ch.id, title: r.ch.title, tier: a.tier, model: a.model, at: new Date().toISOString(), usage: out.usage, extraction }, null, 2), 'utf8');
        console.log('ok → ' + p);
      } catch (e) {
        console.log('失败：' + ((e && e.message) || e));
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p + '.err.txt', String((e && e.stack) || e), 'utf8');
      }
    }
  })();
}
main();
