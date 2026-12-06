/* ==== scan-secrets.js · 公开仓/提交前密钥与路径扫描 · 2026-12-06 ====
   用法：node js/tools/scan-secrets.js [--root <dir>] [--strict] [--json]
   检查：sk- 前缀 / AKIA / 私钥 / 非空 apiKey / Bearer / URL 里的 token /
         Windows 绝对路径 / 私网 IP。
   退出：发现高危（密钥类）=> exit 1；--strict 时警告也 exit 1。
   ============================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const opt = { root: '.', strict: argv.indexOf('--strict') >= 0, json: argv.indexOf('--json') >= 0 };
const ri = argv.indexOf('--root');
if (ri >= 0 && argv[ri + 1]) opt.root = argv[ri + 1];
const ROOT = path.resolve(opt.root);

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dnd参考文件', 'assets', 'bgm', 'data', 'logs',
  'scratch', 'memory', 'runtime', '.run', 'worlds', '.public-export']);
const TEXT_EXT = new Set(['.js', '.cjs', '.mjs', '.css', '.html', '.htm', '.md', '.json', '.yml', '.yaml',
  '.txt', '.bat', '.vbs', '.ps1', '.py', '.sh', '.toml', '.ini', '.cfg']);
const MAX_REPORT = 300;

const HIGH = [
  { name: 'openai-sk', re: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { name: 'aws-ak', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'private-key', re: /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/ },
  { name: 'api-key-value', re: /\bapiKey\s*[:=]\s*['"]([^'"]{12,})['"]/i },
  { name: 'bearer', re: /\bBearer\s+[A-Za-z0-9._-]{20,}/ },
  { name: 'url-token', re: /https?:\/\/[^\s"'<>]*(?:token|key|secret)=[A-Za-z0-9_-]{16,}/i }
];
const SK_ALLOW = /^sk-(?:abcdefghijklmnopqrstuvwxyz|test|example|placeholder|xxx)/i;
const WARN = [
  { name: 'windows-abs-path', re: /\b[A-Za-z]:\\[^\s"'<>]{3,}/ },
  { name: 'private-ip', re: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/ }
];

function extOf(f) { return path.extname(f).toLowerCase(); }
function walk(dir, out) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of ents) {
    if (e.name === '.' || e.name === '..') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(p, out);
    } else if (e.isFile() && TEXT_EXT.has(extOf(e.name))) {
      out.push(p);
    }
  }
}

const files = [];
walk(ROOT, files);
const high = [], warn = [];
for (const file of files) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { continue; }
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const p of HIGH) {
      if (!p.re.test(line)) continue;
      const m = line.match(p.re);
      const sample = String(m && m[0] || '');
      if (p.name === 'openai-sk' && SK_ALLOW.test(sample)) continue;
      high.push({ sev: 'high', rule: p.name, file: path.relative(ROOT, file), line: i + 1, sample: sample.slice(0, 80) });
    }
    for (const p of WARN) {
      if (!p.re.test(line)) continue;
      const m = line.match(p.re);
      warn.push({ sev: 'warn', rule: p.name, file: path.relative(ROOT, file), line: i + 1, sample: String(m && m[0] || '').slice(0, 80) });
    }
  });
}
const report = { root: ROOT, files: files.length, high: high.length, warn: warn.length, findings: high.concat(warn).slice(0, MAX_REPORT) };
if (opt.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('扫描根：' + ROOT + '（' + files.length + ' 个文本文件）');
  high.slice(0, 60).forEach(f => console.log('  ❌ ' + f.rule + '  ' + f.file + ':' + f.line + '  ' + f.sample));
  warn.slice(0, 60).forEach(f => console.log('  ⚠ ' + f.rule + '  ' + f.file + ':' + f.line + '  ' + f.sample));
  if (high.length + warn.length > 120) console.log('  … 其余 ' + (high.length + warn.length - 120) + ' 条省略（用 --json 看全量）');
  console.log('\n高危 ' + high.length + ' / 警告 ' + warn.length + '（文件 ' + files.length + '）');
  if (!high.length && !warn.length) console.log('✅ 没有发现命中');
}
const fail = high.length > 0 || (opt.strict && warn.length > 0);
process.exit(fail ? 1 : 0);
