/* 调试疾风连击 hits 检定 */
global.window = global; global.OD = {};
require(require('path').join(__dirname, '..', 'combat-core.js'));   // 2026-09-15：改相对定位
const R = global.OD.rules;
const { Combatant, CombatCore, DiceEngine, FixedRandom, TurnPhase } = R;
const values = [14, 4, 5, 4];
const core = new CombatCore(new DiceEngine(new FixedRandom(values)));
const monk = new Combatant({ id: 'm', name: '武僧', maxHp: 12, armorClass: 16, attackBonus: 4, damageDiceSides: 8, damageBonus: 3, isPlayer: true });
const gob = new Combatant({ id: 'g', name: '地精', maxHp: 7, armorClass: 15, attackBonus: 3, damageDiceSides: 6, damageBonus: 2, isPlayer: false });
core.startCombat([monk, gob]);
core.onLog(l => console.log('LOG:', l));
const res = core.performSkill(monk, { id: 'flurry-of-blows', name: '疾风连击', damageDiceSides: 4, hits: 2, consume: 'bonus' }, [gob]);
console.log('gob.hp =', gob.hp);
console.log('results:', res.map(r => ({ hit: r.hit, dmg: r.damage })));
