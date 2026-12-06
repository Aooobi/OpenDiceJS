/* ============================================================
   audio.js · 合成音效 + 音乐接口（Web Audio API，零音频资源文件）
   程序化生成：按钮点击 / 技能释放 / 命中 / 受击 / 未命中 / 治疗 / 死亡
   延迟初始化：AudioContext 需用户手势后才能创建——首次点击即初始化
   音量（三轨，设置面板）：主音量 masterVolume 总控 × 音效 sfxVolume；
   音乐 musicVolume 供 BGM 接口（playMusic/stopMusic 预留，素材到位接入）
   ============================================================ */
var OD = window.OD || {};

OD.audio = (function () {
  let ctx = null;
  let master = 0.64;   // 当前生效音量 = masterVolume × sfxVolume（缓存，play 时刷新）

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }
    return ctx;
  }

  /** 读设置（失败用默认值），返回 audio 节 */
  function getAudioCfg() {
    try {
      const st = OD.store && OD.store.getSettings ? OD.store.getSettings() : null;
      return (st && st.audio) || {};
    } catch (e) { return {}; }
  }

  /* 单音：频率/时长/波形/基础音量，可选滑音目标（glideTo） */
  function tone(freq, dur, type, vol, glideTo) {
    const c = ensure();
    if (!c) return;
    const t = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, glideTo), t + dur);
    g.gain.setValueAtTime(vol * master, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /* 噪声：白噪声 + 低通滤波，做打击/摩擦底噪（音量随时间衰减） */
  function noise(dur, vol, cutoff) {
    const c = ensure();
    if (!c) return;
    const t = c.currentTime;
    const len = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff || 1000;
    const g = c.createGain();
    g.gain.setValueAtTime(vol * master, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(c.destination);
    src.start(t);
    src.stop(t + dur);
  }

  /* 音效表（组合音） */
  const FX = {
    click: () => { tone(650, 0.06, 'square', 0.08); },                                     // 按钮：短促脆响
    skill: () => { tone(420, 0.28, 'sawtooth', 0.10, 950); noise(0.18, 0.05, 2400); },     // 施法：上滑魔法声
    hit:   () => { noise(0.10, 0.22, 900); tone(160, 0.14, 'triangle', 0.22, 70); },       // 打击：闷响 + 低频
    crit:  () => { noise(0.18, 0.34, 700); tone(120, 0.24, 'sawtooth', 0.30, 42); tone(60, 0.30, 'sine', 0.22); },  // 暴击：重闷雷 + 双低音
    hurt:  () => { noise(0.14, 0.16, 550); tone(210, 0.18, 'square', 0.14, 95); },         // 受击：低沉痛哼
    miss:  () => { tone(320, 0.10, 'sine', 0.06, 620); },                                  // 未命中：轻快上滑
    pelt:  () => { tone(880, 0.05, 'square', 0.06); noise(0.04, 0.05, 3000); },            // 飞弹命中：轻快短促
    heal:  () => { tone(520, 0.12, 'sine', 0.10, 790); tone(790, 0.14, 'sine', 0.08, 1040); },  // 治疗：双音上行
    die:   () => { tone(240, 0.4, 'sawtooth', 0.12, 48); noise(0.3, 0.08, 400); },         // 死亡：低频下坠
    /* 射线光束音（2026-08-24 魔能爆首例；按法术 tags 类型区分——force/fire/cold/electric/radiant/necrotic/poison） */
    beam_force:    () => { tone(260, 0.18, 'sawtooth', 0.15, 55); noise(0.14, 0.12, 800); tone(120, 0.24, 'sine', 0.12, 40); },      // 力场（魔能爆）：低沉嗡-轰
    beam_fire:     () => { noise(0.20, 0.13, 1600); noise(0.16, 0.09, 700); },              // 火焰：灼烧呼啸
    beam_cold:     () => { tone(1500, 0.20, 'sine', 0.09, 2800); tone(980, 0.12, 'triangle', 0.05, 2100); },   // 冰冻：尖锐嗖-晶裂
    beam_electric: () => { noise(0.05, 0.12, 3200); noise(0.05, 0.10, 2600); noise(0.06, 0.11, 3800); },      // 闪电：噼啪连响
    beam_radiant:  () => { tone(880, 0.16, 'sine', 0.10, 1760); tone(1320, 0.20, 'sine', 0.07, 2200); },      // 光耀：明亮上行
    beam_necrotic: () => { tone(170, 0.28, 'sawtooth', 0.12, 38); tone(80, 0.30, 'sine', 0.10, 28); },       // 暗蚀：空洞下降
    beam_poison:   () => { tone(300, 0.22, 'triangle', 0.10, 130); noise(0.14, 0.07, 500); },                 // 毒素：粘稠低频
    /* W1-10：掷骰/金币/开门/升级（零资源，仍是合成音） */
    dice:  () => { for (let i = 0; i < 3; i++) { const t = 80 + i * 45; setTimeout(() => { noise(0.035, 0.05, 2600); tone(900 + i * 130, 0.04, 'square', 0.04); }, t); } },
    coin:  () => { tone(1320, 0.06, 'sine', 0.10, 1760); tone(1760, 0.10, 'sine', 0.06); },
    door:  () => { noise(0.28, 0.09, 300); tone(90, 0.30, 'sawtooth', 0.10, 55); },
    levelup: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.16, 'triangle', 0.10), i * 95)); }
  };

  /** 播放音效（不存在/静音时无操作；生效音量 = 主音量 × 音效音量） */
  function play(name) {
    const fx = FX[name];
    if (!fx) return;
    /* ⚠ 2026-10-14：`master` 必须在**早退之前**刷新——原来 `master = m*s` 写在 `if (master <= 0) return` 后面，
       看似没问题，但配合下面那条"主音量拖动落盘"就要求"读到什么就立刻生效"（别让缓存值与设置脱节）。 */
    master = refreshMaster();
    if (master <= 0) return;
    fx();
  }
  /** 生效音量 = masterVolume × sfxVolume（缓存进 `master`，任何读设置的地方共用一份）。 */
  function refreshMaster() {
    const a = getAudioCfg();
    const m = a.masterVolume != null ? a.masterVolume : 0.8;
    const s = a.sfxVolume != null ? a.sfxVolume : 0.8;
    master = Math.max(0, Math.min(1, m * s));
    return master;
  }

  /* ---------------- 音乐接口（BGM） ----------------
     2026-10-14 用户第 4 条：「主菜单播放一个 OpenDice 的内置 BGM；然后进游戏放的 BGM 在冒险书上传；
     进游戏多人时客机加载下载才能播放；别忘了设置界面加上对应音量设置」。
     ------------------------------------------------------------
     · `playBuiltin()`：**零资源**的内置主题（WebAudio 程序化合成，和音效同一个思路）——
       工程定位是零依赖零构建、生成物禁止手写二进制，所以内置曲不落文件；
     · `playSrc(url)`：播放一段外部音频（用户上传的曲目 / 分发给客机的那份），循环；
     · `stopMusic()` / `setMusicVolume()`：停曲 / **实时**调音量（滑块拖动立刻生效）。
     ⚠ 生效音量 = masterVolume × musicVolume（与音效同口径，只是另一条轨）。 */
  let musicEl = null;
  let builtin = null;        // 内置曲的调度器句柄 { stop }（合成的，不是 <audio>）
  let fadeTimer = null;
  function musicGain() {
    const a = getAudioCfg();
    const m = a.masterVolume != null ? a.masterVolume : 0.8;
    const v = a.musicVolume != null ? a.musicVolume : 0.8;
    return Math.max(0, Math.min(1, m * v));
  }
  /** 实时音量（滑块改动 / 进设置页时调一次）：`<audio>` 与内置曲两条路都跟。 */
  function setMusicVolume() {
    const v = musicGain();
    if (musicEl) { try { musicEl.volume = v; } catch (e) {} }
    if (builtin) builtin.setVolume(v);
    return v;
  }
  function stopMusic() {
    if (fadeTimer) { clearInterval(fadeTimer); fadeTimer = null; }
    if (musicEl) { try { musicEl.pause(); } catch (e) {} musicEl = null; }
    if (builtin) { try { builtin.stop(); } catch (e) {} builtin = null; }
  }
  /** 淡出（不硬切，避免爆音）——旧曲还没播完就切场景时，**不重启**同一首。 */
  const FADE_MS = 600;
  /* ---------------- 内置主题（程序化合成，零音频资源） ----------------
     A 小调：Am – F – C – G 四小节循环 + 八分音符琶音 + 低音根音 + 极轻的高音钟琴点缀。
     走 WebAudio 的 `setValueAtTime` 排程（不是 setInterval 逐音触发）⇒ 节拍稳、掉帧不影响。 */
  const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function freqOf(name) {
    const m = /^([A-G])(\d)$/.exec(String(name));
    if (!m) return 440;
    const n = SEMI[m[1]] + 12 * (Number(m[2]) + 1);   // MIDI 号
    return 440 * Math.pow(2, (n - 69) / 12);
  }
  /* W1-11：3 个程序化主题（主菜单/荒野/地城）；同种子无随机，只按主题换和弦/速度。 */
  const BUILTIN_THEMES = {
    menu: { bpm: 84, bars: [
      { root: 'A2', chord: ['A3', 'C4', 'E4'], arp: ['A4', 'C5', 'E5', 'C5'] },
      { root: 'F2', chord: ['F3', 'A3', 'C4'], arp: ['F4', 'A4', 'C5', 'A4'] },
      { root: 'C3', chord: ['C4', 'E4', 'G4'], arp: ['C5', 'E5', 'G5', 'E5'] },
      { root: 'G2', chord: ['G3', 'B3', 'D4'], arp: ['G4', 'B4', 'D5', 'B4'] }
    ] },
    wild: { bpm: 96, bars: [
      { root: 'C3', chord: ['C4', 'E4', 'G4'], arp: ['C5', 'D5', 'E5', 'G5'] },
      { root: 'G2', chord: ['G3', 'B3', 'D4'], arp: ['G4', 'A4', 'B4', 'D5'] },
      { root: 'A2', chord: ['A3', 'C4', 'E4'], arp: ['A4', 'C5', 'E5', 'C5'] },
      { root: 'F2', chord: ['F3', 'A3', 'C4'], arp: ['F4', 'G4', 'A4', 'C5'] }
    ] },
    depths: { bpm: 66, bars: [
      { root: 'D2', chord: ['D3', 'F3', 'A3'], arp: ['D4', 'F4', 'A4', 'F4'] },
      { root: 'G1', chord: ['G2', 'D3', 'F3'], arp: ['G3', 'D4', 'F4', 'D4'] },
      { root: 'F2', chord: ['F3', 'A3', 'C4'], arp: ['F4', 'A4', 'C5', 'A4'] },
      { root: 'C3', chord: ['C4', 'E4', 'G4'], arp: ['C5', 'E5', 'G5', 'E5'] }
    ] }
  };
  /** 起播**程序合成的内置主题**（兜底用；默认曲目是仓库里的 mp3，见 music.js 的 BUILTIN_TRACK）。
      返回 `{ setVolume, stop }`（音量独立 GainNode，不动全局 master） */
  function playBuiltinSynth(theme) {
    const c = ensure();
    if (!c) return null;
    stopMusic();
    const T = BUILTIN_THEMES[theme] || BUILTIN_THEMES.menu;
    const BAR_SEC = (60 / T.bpm) * 4;
    const out = c.createGain();
    out.gain.value = musicGain();
    out.connect(c.destination);
    const timers = [];
    let t0 = c.currentTime + 0.08;
    let bar = 0;
    const voice = (freq, at, dur, vol, type) => {
      const osc = c.createOscillator(), g = c.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, at);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), at + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(g); g.connect(out);
      osc.start(at); osc.stop(at + dur + 0.05);
    };
    const scheduleBar = at => {
      const b = T.bars[bar % T.bars.length];
      bar++;
      voice(freqOf(b.root), at, BAR_SEC * 0.95, 0.16, 'sine');                 // 低音
      b.chord.forEach(n => voice(freqOf(n), at + 0.02, BAR_SEC * 0.9, 0.05, 'triangle'));   // 和声垫
      const step = BAR_SEC / 4;
      b.arp.forEach((n, i) => voice(freqOf(n), at + i * step, step * 0.85, 0.075, 'triangle'));   // 琶音
      voice(freqOf(b.arp[0]) * 2, at + BAR_SEC * 0.5, 0.5, 0.03, 'sine');      // 钟琴点缀
    };
    for (let i = 0; i < 8; i++) scheduleBar(t0 + i * BAR_SEC);   // 先排 8 小节（≈23s）
    const iv = setInterval(() => { t0 += BAR_SEC * 4; for (let i = 0; i < 4; i++) scheduleBar(t0 + i * BAR_SEC); }, BAR_SEC * 4 * 1000);
    timers.push(iv);
    builtin = {
      setVolume: v => { try { out.gain.value = v; } catch (e) {} },
      stop: () => { timers.forEach(t => clearInterval(t)); try { out.disconnect(); } catch (e) {} }
    };
    return builtin;
  }
  /** 播放一段外部音频（用户上传 / 房主分发的那份），循环、音量接音乐轨。 */
  function playSrc(url) {
    if (!url || typeof Audio === 'undefined') return null;
    /* 同一首正在播 ⇒ 不打断（切场景/重进冒险不该把歌从头掐一遍）。 */
    if (musicEl && musicEl.__src === url && !musicEl.paused) { setMusicVolume(); return musicEl; }
    /* ⚠ 由 `playSrc` 起的曲也要**接管内置曲**——但内置曲的文件优先路径（music.js）会先 playSrc 再回看，
       所以这里不能无条件清 builtin：只有"不是同一次内置曲起播"时才清。用 __keepBuiltin 标记。 */
    if (!(musicEl && musicEl.__src === url)) stopMusic();
    musicEl = new Audio(url);
    musicEl.__src = url;
    musicEl.loop = true;
    musicEl.volume = musicGain();
    /* 自动播放被拦（没用户手势）⇒ **记下状态**（原来只有空 catch ⇒ 外面永远不知道被拦了，也就没人补播）。 */
    try { musicEl.play().then(() => { markAutoplay(''); }).catch(() => { markAutoplay('blocked'); }); }
    catch (e) { markAutoplay('blocked'); }
    return musicEl;
  }
  /** 兼容旧名（老代码/测试可能还在调）：`playMusic(src)` = 播放外部音频。 */
  function playMusic(src) { return playSrc(src); }
  /* 2026-10-14 用户第 3 条：「每次刷新浏览器，进主菜单之类的记得播放一下 BGM」——
     浏览器的自动播放策略要求**用户手势**；`<audio>.play()` 被拦时会把 "needs gesture" 挂在这里，
     `music.js` 据此在**第一次点击/按键**时补播（并 toast 告诉玩家"点一下就有音乐"）。
     值：null（没发生）/ 'blocked'（被浏览器拦下，等手势）/ ''（已恢复）。 */
  let autoplay = null;
  const autoplayBlocked = () => autoplay;
  function markAutoplay(v) { autoplay = v; }
  /** 当前正在播什么（真机自检 / 测试缝）：'builtin-synth' | 'src' | null。
      ⚠ `src` 既可能是冒险书上传的曲，也可能是**内置曲的那个 mp3 文件**（两者都是 <audio>）——
      想区分就看 `audioEl().__src`（`music.js` 的 diag 会把它一起打出来）。 */
  function musicState() { return builtin ? 'builtin-synth' : (musicEl ? 'src' : null); }

  /* 全局按钮点击音：委托监听（button / 技能方块 / 拾取菜单项 / 卡牌格），
     战斗内 token/地面点击不放音（打击音由结算事件播） */
  document.addEventListener('click', e => {
    const el = e.target && e.target.closest
      ? e.target.closest('button, .skill-btn, .pm-item, .sq-cell, .party-card')
      : null;
    if (el) play('click');
  });

  return { play, playMusic, playSrc, playBuiltinSynth, playBuiltin: playBuiltinSynth,   // 2026-10-14：旧名保留（既有调用/测试）
    stopMusic, setMusicVolume, musicState, musicGain, refreshMaster,
    autoplayBlocked,   // 自动播放是否被浏览器拦下（music.js 据此在手势后补播）
    builtinThemes: () => Object.keys(BUILTIN_THEMES),   // W1-11：程序化主题名
    names: () => Object.keys(FX),   // W1-10 自检缝：音效注册表
    audioEl: () => musicEl };   // 自检缝：当前那首 <audio>（真机/探针看 src 与 readyState）
})();
