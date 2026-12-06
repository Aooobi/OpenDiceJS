/* ==== art-core.js · 服务端 AI 图落盘（W10-04） · 2026-11-15 ====
   data/art/<campaign>/<id>.<ext> + 同名 .json 元数据；文件名/目录 id 白名单，原子写。
   不依赖 ComfyUI：收到字节就存；上游取图由 comfy.js 负责。 */
'use strict';
const fs = require('fs');
const path = require('path');

const MIME_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const MAX_BYTES = 25 * 1024 * 1024;
function safeId(s) { return String(s || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80); }
function safeCampaign(s) { const v = safeId(s); return v || 'default'; }

function create(root) {
  root = path.resolve(root || path.join(__dirname, '..', 'data', 'art'));
  function dirOf(campaign) { return path.join(root, safeCampaign(campaign)); }
  function metaPath(campaign, id) { return path.join(dirOf(campaign), safeId(id) + '.json'); }
  function filePath(campaign, id, ext) { return path.join(dirOf(campaign), safeId(id) + ext); }
  function save(opts) {
    opts = opts || {};
    const bytes = Buffer.isBuffer(opts.bytes) ? opts.bytes : Buffer.from(opts.bytes || []);
    if (!bytes.length) return { ok: false, reason: 'empty' };
    if (bytes.length > MAX_BYTES) return { ok: false, reason: 'too-large' };
    const mime = String(opts.mime || 'image/png').toLowerCase();
    const ext = MIME_EXT[mime];
    if (!ext) return { ok: false, reason: 'bad-type' };
    const campaign = safeCampaign(opts.campaign);
    const id = safeId(opts.id) || ('art-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36));
    const dir = dirOf(campaign);
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return { ok: false, reason: 'mkdir' }; }
    const target = filePath(campaign, id, ext);
    const tmp = target + '.tmp-' + process.pid;
    const meta = {
      id: id, campaign: campaign, file: path.basename(target), mime: mime, ext: ext,
      bytes: bytes.length, prompt: String(opts.prompt || '').slice(0, 4000),
      negative: String(opts.negative || '').slice(0, 2000),
      model: String(opts.model || '').slice(0, 200), width: Number(opts.width) || null, height: Number(opts.height) || null,
      npcId: safeId(opts.npcId), role: String(opts.role || '').slice(0, 40),
      createdAt: new Date().toISOString()
    };
    try {
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, target);
      fs.writeFileSync(metaPath(campaign, id), JSON.stringify(meta, null, 2), 'utf8');
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (e2) {}
      return { ok: false, reason: 'write' };
    }
    return { ok: true, id: id, campaign: campaign, file: target, meta: meta };
  }
  function list(campaign) {
    const dir = dirOf(campaign);
    let names = [];
    try { names = fs.readdirSync(dir); } catch (e) { return []; }
    return names.filter(n => /\.json$/.test(n) && !/\.tmp-/.test(n)).map(n => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (e) { return null; }
    }).filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }
  function read(campaign, id) {
    const dir = dirOf(campaign);
    let meta = null;
    try { meta = JSON.parse(fs.readFileSync(metaPath(campaign, id), 'utf8')); } catch (e) { return { ok: false, reason: 'no-meta' }; }
    const f = path.join(dir, path.basename(meta.file || ''));
    try { const bytes = fs.readFileSync(f); return { ok: true, meta: meta, bytes: bytes }; } catch (e) { return { ok: false, reason: 'no-file' }; }
  }
  function remove(campaign, id) {
    const m = read(campaign, id);
    if (!m.ok) return { ok: false, reason: m.reason };
    try {
      fs.unlinkSync(path.join(dirOf(campaign), path.basename(m.meta.file)));
      fs.unlinkSync(metaPath(campaign, id));
      return { ok: true };
    } catch (e) { return { ok: false, reason: 'unlink' }; }
  }
  return { root: root, save: save, list: list, read: read, remove: remove, MAX_BYTES: MAX_BYTES, MIME_EXT: MIME_EXT };
}
module.exports = { create: create, MAX_BYTES: MAX_BYTES, MIME_EXT: MIME_EXT };
