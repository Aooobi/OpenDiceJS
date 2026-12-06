/* ==== spell-fx.js · 逐法术 FX 映射（W6-04） · 2026-11-15 ====
   只给图鉴预览/表现用：把常见法术映射到 7 类元素 FX；未命中回落 skill.tags。 */
'use strict';
var OD = window.OD || {};
/* 2026-11-21 修：本模块是「法术→元素 FX 标签」，不能占用 data.js 的 OD.spellFx
   （那是法器法术攻击/豁免 DC 加值的函数；重名覆盖导致角色卡/战斗初始化报
   'OD.spellFx is not a function'）。改名 OD.spellFxTag，保留 tagFor/TAGS/MAP。 */
OD.spellFxTag = (function () {
  const TAGS = ['force', 'fire', 'cold', 'electric', 'radiant', 'necrotic', 'poison'];
  const MAP = {
    'fireball': 'fire', 'fire-bolt': 'fire', 'burning-hands': 'fire', 'scorching-ray': 'fire', 'wall-of-fire': 'fire',
    'magic-missile': 'force', 'eldritch-blast': 'force', 'shield': 'force', 'mage-armor': 'force',
    'ray-of-frost': 'cold', 'cone-of-cold': 'cold', 'ice-storm': 'cold', 'wall-of-ice': 'cold',
    'lightning-bolt': 'electric', 'chain-lightning': 'electric', 'shocking-grasp': 'electric',
    'sacred-flame': 'radiant', 'guiding-bolt': 'radiant', 'spirit-guardians': 'radiant',
    'chill-touch': 'necrotic', 'inflict-wounds': 'necrotic', 'vampiric-touch': 'necrotic',
    'poison-spray': 'poison', 'cloudkill': 'poison', 'stinking-cloud': 'poison',
    'bg3-chaos-bolt': 'force', 'bg3-catapult': 'force', 'bg3-healing-spirit': 'radiant',
    'bg3-mind-spike': 'force', 'bg3-thunder-step': 'electric', 'bg3-steel-wind-strike': 'force',
    'bg3-synaptic-static': 'force', 'bg3-shadowfell-salvo': 'necrotic', 'bg3-detonate-corpse': 'necrotic',
    'bg3-arc-vivisector': 'electric', 'bg3-night-piercer': 'electric',
    'bg3-delayed-blast-fireball': 'fire', 'bg3-sunburst': 'radiant', 'bg3-meteor-swarm': 'fire',
    'bg3-dawn': 'radiant', 'bg3-fire-storm': 'fire', 'bg3-soul-secret': 'necrotic', 'bg3-unsealed-soul': 'force',
    'bg3-verweskundir': 'necrotic', 'bg3-bone-disc': 'necrotic', 'bg3-lesser-skeleport': 'necrotic', 'bg3-power-word-stun': 'force'
  };
  const norm = s => String(s == null ? '' : s).toLowerCase().trim().replace(/[\s_]+/g, '-');
  function tagFor(spell) {
    if (!spell) return '';
    const id = norm(spell.id);
    if (MAP[id]) return MAP[id];
    const name = norm(spell.name || spell.ENG_name);
    for (const k of Object.keys(MAP)) if (name === k) return MAP[k];
    const tags = (spell.ref && spell.ref.tags) || spell.tags || [];
    return Array.isArray(tags) ? (tags.find(t => TAGS.indexOf(t) >= 0) || '') : '';
  }
  return { TAGS: TAGS, MAP: MAP, tagFor: tagFor };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.spellFxTag;
