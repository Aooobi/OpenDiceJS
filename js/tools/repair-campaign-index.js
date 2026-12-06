#!/usr/bin/env node
/* ============================================================
   repair-campaign-index.js · 重建冒险档案索引（data/campaigns/index.json）
   ------------------------------------------------------------
   背景（2026-10-21 真机）：「区域节点怎么全消失了？」
   判据：存档里 campaignId 指着的档案，**分片文件都在**（campaigns/<id>/regions.json 有 166 个区域），
   但 campaigns/index.json 里没有它 ⇒ store.findCampaign() 返回 null ⇒ 区域图 0 个节点、DM 报"档案缺失"。
   索引只是目录；这里按磁盘上的分片把目录补回来（**不动任何分片内容**）。

   跑法：
     node js/tools/repair-campaign-index.js            # 只报告，不写
     node js/tools/repair-campaign-index.js --write    # 备份后写回
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = path.join(ROOT, 'data', 'campaigns');
const IDX = path.join(DIR, 'index.json');
const write = process.argv.indexOf('--write') !== -1;

function readJson(p, dflt) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return dflt; } }

const idxRaw = readJson(IDX, []);
const index = Array.isArray(idxRaw) ? idxRaw : (idxRaw && (idxRaw.items || idxRaw.campaigns) || []);
const byId = {};
index.forEach(c => { if (c && c.id) byId[c.id] = c; });

const dirs = fs.readdirSync(DIR).filter(d => {
  try { return fs.statSync(path.join(DIR, d)).isDirectory(); } catch (e) { return false; }
});

const added = [], fixed = [], broken = [];
dirs.forEach(id => {
  const p = path.join(DIR, id);
  const base = readJson(path.join(p, 'campaign.json'), null);
  if (!base) { broken.push(id); return; }
  const arr = f => { const v = readJson(path.join(p, f), []); return Array.isArray(v) ? v : []; };
  const meta = {
    id: base.id || id,
    scriptId: base.scriptId, worldbookId: base.worldbookId, scope: base.scope,
    regionLevel: base.regionLevel, createdAt: base.createdAt, llmGenerated: !!base.llmGenerated,
    npcCount: arr('npcs.json').length, encCount: arr('encounters.json').length,
    regionCount: arr('regions.json').length, questItemCount: arr('items.json').length
  };
  if (!byId[meta.id]) { byId[meta.id] = meta; added.push(meta); }
  else {
    /* 已有条目：只补缺失/为 0 的计数（别覆盖玩家正在用的那份元信息） */
    const cur = byId[meta.id];
    let touched = false;
    ['regionCount', 'npcCount', 'encCount', 'questItemCount'].forEach(k => {
      if (!cur[k] && meta[k]) { cur[k] = meta[k]; touched = true; }
    });
    if (!cur.scriptId && meta.scriptId) { cur.scriptId = meta.scriptId; touched = true; }
    if (touched) fixed.push(meta);
  }
});

const out = Object.keys(byId).map(k => byId[k]);
console.log('索引现有 ' + index.length + ' 条｜磁盘档案目录 ' + dirs.length + ' 个');
console.log('缺索引、需补回：' + added.length + (added.length ? ' —— ' + added.map(a => a.id + '(' + a.regionCount + ' 区域)').join('、') : ''));
if (fixed.length) console.log('已有条目但计数为空、顺手补齐：' + fixed.map(a => a.id + '(' + a.regionCount + ' 区域)').join('、'));
if (broken.length) console.log('⚠ 目录里没有 campaign.json（跳过）：' + broken.join('、'));

if (!added.length && !fixed.length) { console.log('✅ 索引完整，不用修'); process.exit(0); }
if (!write) { console.log('（这是预演；加 --write 才会备份并写回）'); process.exit(0); }

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.copyFileSync(IDX, IDX + '.before-repair-' + stamp);
fs.writeFileSync(IDX, JSON.stringify(out), 'utf8');
console.log('✅ 已写回索引（' + out.length + ' 条）；旧索引备份：' + path.basename(IDX) + '.before-repair-' + stamp);
