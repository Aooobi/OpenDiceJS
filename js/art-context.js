/* ==== art-context.js · 生图上下文（玩家/NPC/区域/任务） · 2026-11-21 ====
   把“这次画面里应该有谁、在哪、剧情进行到哪”压成一段可进提示词的上下文。
   零 DOM；只读 session/campaign；预算约 700 字，人物外貌优先。 */
'use strict';
var OD = window.OD || {};
OD.artContext = (function () {
  const MAX = 700;
  function clean(s, max) {
    return String(s == null ? '' : s)
      .replace(/<[^>]*>/g, ' ')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max || 200);
  }
  function playerLine(p) {
    if (!p) return '';
    const bits = [];
    if (p.name) bits.push(p.name);
    if (p.race) bits.push(p.race);
    if (p.cls) bits.push(p.cls);
    /* 保存时已由 LLM 提炼的英文外貌优先；旧档/失败时回退原文。 */
    if (p.appearancePrompt) bits.push(clean(p.appearancePrompt, 220));
    else if (p.appearance) bits.push(clean(p.appearance, 220));
    else if (p.avatar) bits.push('appearance represented by ' + p.avatar);
    return bits.join('，');
  }
  function npcLine(n) {
    if (!n || !n.name) return '';
    const bits = [n.name];
    if (n.role) bits.push(n.role);
    if (n.appearance) bits.push(clean(n.appearance, 160));
    else if (n.desc) bits.push(clean(n.desc, 160));
    return bits.join('，');
  }
  function partyLines(s, max) {
    const list = ((s && s.party) || []).filter(p => p && !p.summoned && !p.isDead && !p.isDown).slice(0, max || 4);
    return list.map(playerLine).filter(Boolean);
  }
  function campaignOf(s) {
    try { return (OD.store && OD.store.findCampaign && OD.store.findCampaign(s && s.campaignId)) || null; } catch (e) { return null; }
  }
  function regionOf(s) {
    try {
      const c = campaignOf(s);
      const list = (OD.allRegions && OD.allRegions(s, c)) || [];
      return list.find(r => r && r.id === (s && s.regionId)) || null;
    } catch (e) { return null; }
  }
  function npcLines(s, max) {
    try {
      const c = campaignOf(s);
      const list = (OD.npcsInRegion && OD.npcsInRegion(s, c, s && s.regionId, { strict: true })) || [];
      return list.filter(n => n && n.name && n.status !== 'dead').slice(0, max || 3).map(npcLine).filter(Boolean);
    } catch (e) { return []; }
  }
  function questLine(s) {
    try {
      const c = campaignOf(s);
      const qs = (OD.allQuests && OD.allQuests(s, c)) || [];
      const q = qs.find(x => x && x.main) || qs[0];
      if (!q) return '';
      let out = (q.main ? '主线' : '支线') + '「' + clean(q.title, 40) + '」';
      const steps = q.steps || [];
      if (steps.length) out += '，当前：' + clean(steps[0].desc || steps[0].title || '', 100);
      return out;
    } catch (e) { return ''; }
  }
  function latestDm(s) {
    const c = (s && s.conversation) || [];
    for (let i = c.length - 1; i >= 0; i--) {
      if (c[i] && c[i].role === 'dm' && c[i].text) return clean(c[i].text, 260);
    }
    return '';
  }
  function battleUnits(opts) {
    try {
      const core = OD.battle && OD.battle.getCore ? OD.battle.getCore() : null;
      const list = (core && core.combatants) || [];
      return list.filter(c => c && c.name).slice(0, 6).map(c => c.name + (c.isPlayer ? '（我方）' : '（敌方）')).join('、');
    } catch (e) { return ''; }
  }
  function build(kind, opts) {
    opts = opts || {};
    const s = (OD.session && OD.session.get) ? OD.session.get() : null;
    const reg = opts.region || regionOf(s);
    const parts = [];
    const visualParts = [];
    const chars = [];
    const subject = clean(opts.subject || (kind === 'battle' ? '' : latestDm(s)), 300);
    if (subject) parts.push(subject);
    if (reg) {
      const rline = '场景：' + clean(reg.name, 50) + (reg.desc ? '，' + clean(reg.desc, 140) : '');
      parts.push(rline); visualParts.push(rline);
    }
    if (kind === 'battle') {
      const units = battleUnits(opts);
      if (units) { const bl = '战斗单位：' + units; parts.push(bl); visualParts.push(bl); }
    }
    const ps = partyLines(s, 4);
    if (ps.length) { chars.push('玩家/队伍：' + ps.join('；')); }
    const ns = npcLines(s, 3);
    if (ns.length) { chars.push('在场人物：' + ns.join('；')); }
    const q = questLine(s);
    if (q) { parts.push('剧情：' + q); visualParts.push('剧情：' + q); }
    const out = chars.concat(parts).join('，');
    const visual = chars.concat(visualParts).join('，');
    return {
      subject: subject || (reg && reg.name) || 'a fantasy scene',
      context: out.slice(0, MAX),
      visual: visual.slice(0, MAX),   // 给提示词精炼/回退用：不含整段 DM 叙事
      characters: chars,
      sceneName: (reg && reg.name) || '',
      regionId: (s && s.regionId) || '',
      turn: (s && s.turn) || 0
    };
  }
  return { MAX: MAX, clean: clean, playerLine: playerLine, npcLine: npcLine, build: build, latestDm: latestDm, regionOf: regionOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = OD.artContext;
