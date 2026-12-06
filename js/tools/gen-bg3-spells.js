/* ==== gen-bg3-spells.js · BG3 社区法术生成器（W7-08） · 2026-11-20 ====
   源：dnd参考文件/第三方/BG3法术/spells.json（只读公开模组描述的自写摘要）
   产物：js/spells-bg3.js（内置社区法术；不依赖 MOD 数据层） */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..', '..');
const src = path.join(root, 'dnd参考文件', '第三方', 'BG3法术', 'spells.json');
const out = path.join(root, 'js', 'spells-bg3.js');
const data = JSON.parse(fs.readFileSync(src, 'utf8'));
const spells = (data.spells || []).slice().sort((a, b) => (a.level - b.level) || String(a.name).localeCompare(String(b.name), 'zh'));
const COST = [25, 50, 100, 150, 200, 250, 300, 350, 400, 500];
const RARITY = ['普通', '普通', '非普通', '稀有', '稀有', '非常稀有', '非常稀有', '传说', '传说', '传说'];
const body = String.raw`(function () {
  const COST = __COST__;
  const RARITY = __RARITY__;
  const CLASSES = ['wizard','cleric','sorcerer','warlock','bard','druid','ranger','paladin'];
  function esc(s) { return String(s == null ? '' : s); }
  (OD.BG3_SPELLS.spells || []).forEach(sp => {
    if (!sp || !sp.id) return;
    const lv = Math.max(0, Math.min(9, Number(sp.level) || 0));
    const key = lv === 0 ? 'cantrips' : 'level' + lv;
    const entry = {
      id: sp.id, name: sp.name, en: sp.en || '', desc: '【社区】' + (sp.desc || ''),
      community: true, level: lv, school: sp.school || '',
      source: { mod: sp.mod || '', author: sp.author || '', url: sp.url || '' }
    };
    (sp.classes || []).forEach(cls => {
      const t = OD.SPELLS && OD.SPELLS[cls];
      if (!t || !Array.isArray(t[key])) return;
      if (!t[key].some(x => x && x.id === sp.id)) t[key].push(Object.assign({}, entry));
    });
    const sk = Object.assign({ id: sp.id, name: sp.name, category: 'spell', level: lv, consume: 'action',
      desc: '【社区·' + (sp.mod || 'BG3') + '】' + (sp.desc || ''), community: true,
      source: { mod: sp.mod || '', author: sp.author || '', url: sp.url || '' } }, sp.skill || {});
    if (!sk.target) sk.target = 'unit';
    OD.SKILLS = OD.SKILLS || {};
    OD.SKILLS[sp.id] = sk;
    if (lv > 0 && Array.isArray(OD.ITEMS) && OD.SCROLLS) {
      const sid = 'scroll-' + sp.id;
      if (!OD.ITEMS.some(x => x && x.id === sid)) {
        const it = { id: sid, name: '卷轴·' + sp.name, cost: COST[lv] + ' gp', weight: '0.1 lb.', category: 'scroll',
          rarity: RARITY[lv], scroll: { skill: sp.id },
          desc: '法术卷轴：' + sp.name + '（' + lv + ' 环）——战斗中可从背包释放（消耗 1 动作，不消耗法术位，任何人可用，使用后卷轴销毁）。【社区·' + (sp.mod || 'BG3') + '】' + (sp.desc || '') };
        OD.SCROLLS[sid] = it; OD.ITEMS.push(it);
      }
    }
  });
})();
`;
const js = '/* ==== spells-bg3.js · BG3 社区法术（生成物，别手改） ==== */\n' +
  '/* 生成器：node js/tools/gen-bg3-spells.js；源：dnd参考文件/第三方/BG3法术/spells.json */\n' +
  "'use strict';\nvar OD = window.OD || {};\n" +
  'OD.BG3_SPELLS = ' + JSON.stringify({ meta: data.meta || {}, spells: spells }, null, 2) + ';\n' +
  body.replace('__COST__', JSON.stringify(COST)).replace('__RARITY__', JSON.stringify(RARITY));
fs.writeFileSync(out, js, 'utf8');
console.log(JSON.stringify({ out: out, spells: spells.length, bytes: Buffer.byteLength(js) }));
