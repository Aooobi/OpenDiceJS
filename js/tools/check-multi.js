/* 多重攻击解析抽查 */
const fs = require('fs');
const path = require('path');
// 2026-09-15：改相对定位（原硬编码绝对路径）
const t = fs.readFileSync(path.join(path.resolve(__dirname, '..', '..'), 'js', 'monsters.js'), 'utf8');
['hobgoblin-captain', 'orc', 'skeleton', 'giant-spider', 'wolf', 'bear', 'banshee', 'troll', 'young-red-dragon'].forEach(id => {
  const re = new RegExp("id: '" + id + "'[\\s\\S]*?\\n    dex:");
  const m = t.match(re);
  if (!m) { console.log(id + ': 未找到'); return; }
  const multi = m[0].match(/multiAttack: (\d+)/);
  const acts = m[0].match(/actions: (\[[^\]]*\])/);
  console.log(id + ': multiAttack=' + (multi ? multi[1] : '无') + ' | actions=' + (acts ? acts[1].slice(0, 90) : '无'));
});
