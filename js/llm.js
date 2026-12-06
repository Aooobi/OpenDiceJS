/* ============================================================
   llm.js · LLM 接入层（2026-08-27：真实 LLM 替换模拟 DM 的接缝）
   OpenAI 兼容 chat.completions（DeepSeek 等国内 API，settings.llm 配置）；
   无 API Key 时 enabled()=false，调用方回退模拟（DM.respond / generateCampaign 模板）
   ============================================================ */
var OD = window.OD || {};

OD.llm = (function () {
  function config() {
    return (OD.store.getSettings && OD.store.getSettings().llm) || {};
  }
  function enabled() { return !!(config().apiKey && config().baseUrl); }

  /** 2026-08-30 用户拍板：LLM 请求/回复**全文**打印——
     ①浏览器 devtools console（F12）②服务器终端（经 WS 上报 llm.log，直连 DeepSeek 也打印；未连服务器时静默跳过）；
     游戏内 ~ 控制台不刷全文（用户确认，勿加回） */
  function llmAppend(title, body, isErr) {
    try { console.log('[LLM] ' + title + (isErr ? '（ERROR）' : '') + '\n' + (body == null ? '' : body)); } catch (e) {}
    try { if (OD.net && OD.net.sendLog) OD.net.sendLog(title, body, isErr); } catch (e) {}
    try { logPost(title, body, isErr); } catch (e) {}   // `gr131`：**单机也留痕**（落 logs/，见下）
  }
  /* ========================= LLM 日志链路（**唯一入口**，2026-09-28 全面核对） =========================
     用户原话：「所有 LLM 请求消息和收到的消息，都应该在 start-servers.bat 打开的控制台打印，
     但是比如 LLM 生成 CR 冒险组、【🤖 根据源剧本生成冒险设定（5 项）】、【🤖 根据剧本开头生成】等
     都没有打印，一并检查所有需要 LLM 请求的地方，标记并检查是否打印信息」。
     ⇒ 三个出口由 `llmAppend` **一次全打**（新增请求不需要各自接线）：
       ① devtools `console.log('[LLM] …')`；
       ② **服务端控制台**：联机 = WS `llm.log`（`net.sendLog`）；单机直连 = `POST /api/llmlog`
          ——2026-09-28 起服务端收到就**逐条全文**打印。
          ⚠ 这就是「都没打印」的真根因：单机模式原来**只打一行**「📝 LLM 日志落盘 …（N 字节）」摘要，
          请求/回复**正文一个字节都没进控制台**（只有联机 WS 那条路才打全文）；文件 `logs/` 里一直有全文。
       ③ 落盘 `logs/<会话戳>-llm.log`（`gr131` 加的，全文、可追溯）。
     ⚠ **所有 LLM/API 往返都必须经过本文件**（`chat()` / `chatWithTools()` 自动打印）：
       · 新增调用方只需传 `opts.tag`（功能名，抬头显示 `[CR 遭遇组]` 这类，控制台里一眼分得清是谁发的）；
       · **不走它们的直连请求**（设置页「测试连接」「检测模型」，见 `panel-settings.js`）
         必须显式调 `OD.llm.logApi(...)`；
       · 静态守卫：`js/test/llm-print.test.js` —— `chat/completions` 出现在 `js/llm.js` 之外、
         而那个文件里没有 `logApi(` ⇒ 断言失败（防将来新增入口静默不打印）。
     入口清单（2026-09-28 核对，tag 见各调用点）：
       DM 对话 · DM 工具对话 · 建团各模块 · 剧本草稿（逐段）· 世界书草稿（逐段）· 开场白 ·
       冒险设定 · CR 遭遇组 · 补 NPC · DM 即兴生成龙套 · 设置页连接测试 · 设置页模型列表。
     ============================================================================================ */
  /** **不走 `chat()`** 的直连 LLM/API 请求用它写日志（设置页测试连接/模型列表）——打印链路的公开入口 */
  function logApi(title, body, isErr) { llmAppend(title, body, isErr); }
  /** 请求体全文（含 messages 完整内容） */
  function llmReqText(body) {
    try { return JSON.stringify(body, null, 1); } catch (e) { return String(body); }
  }
  /** 回复全文（choices 首条 content 完整 + 原始响应体） */
  function llmRespText(data) {
    try {
      const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      const toolCalls = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.tool_calls;
      const parts = [];
      if (content != null) parts.push('【回复 content】\n' + content);
      if (toolCalls && toolCalls.length) parts.push('【工具调用】\n' + JSON.stringify(toolCalls, null, 1));
      if (content == null && !(toolCalls && toolCalls.length)) parts.push('【原始响应】\n' + JSON.stringify(data, null, 1));
      return parts.join('\n\n');
    } catch (e) { return String(data); }
  }

  /* ---------------- 请求流水 + 单机落盘（2026-09-26 `gr131`） ----------------
     用户原话：「我严重怀疑章节的内容都没有丢给 AI，因为 API 请求返回的太快了，你这部分 API 请求
     也没有在服务端控制台打印，我啥也不知道」⇒ 他选了 A「**面板内流水 + 单机也落盘到 logs/**」。
     两件事：
       ① `traffic`：请求次数 / **发出字符** / 收到字符 —— 生成弹层里实时显示
          （"我勾了 5 章，它到底发出去多少个字"当场就能验，不用开 F12）；
       ② `logPost`：**单人直连也把请求/回复全文送到本机服务写 `logs/`**
          （原来只有联机时经 WS 打到服务端终端，单人模式下服务端一个字节都看不到——见 `docs/JS设计总览.md:220`）。
     ⚠ **只在浏览器里启用**：Node 里跑单测时 Node 24 有全局 `fetch`，会真的连上用户开着的 7788
     —— `gr120` 就被这坑过（测试把 `bk-1` 写进了真实 `worlds/`）⇒ 无 `location` 一律不外发。 */
  const traffic = { req: 0, sent: 0, recv: 0, fail: 0 };
  function resetTraffic() { traffic.req = 0; traffic.sent = 0; traffic.recv = 0; traffic.fail = 0; return traffic; }
  function trafficOf() { return { req: traffic.req, sent: traffic.sent, recv: traffic.recv, fail: traffic.fail }; }
  /** 人话串（面板直接用）。"请求 0 次"本身是有意义的信息：说明这一次**一个请求都没发出去**。 */
  function trafficText() {
    return '请求 ' + traffic.req + ' 次（失败 ' + traffic.fail + '） · 已发 ' + String(traffic.sent) +
      ' 字 · 已收 ' + String(traffic.recv) + ' 字';
  }

  const logEndpoint = () => (OD.localApi && OD.localApi.url) ? OD.localApi.url('/api/llmlog') : 'http://127.0.0.1:7788/api/llmlog';
  const logHeaders = extra => (OD.localApi && OD.localApi.headers) ? OD.localApi.headers(extra || {}) : (extra || {});
  /* `gr131`：**只有真浏览器才外发**。判据刻意写成"有 location 且它带 protocol"——
     比单看 `typeof location` 更严：将来 Node 万一也补上 `location`，这里仍然返回 false
     （`gr120` 的教训：有真实副作用的代码，测试环境必须**显式**关掉，不能指望"大概不会连上"）。 */
  const inBrowser = () => (typeof location !== 'undefined') && !!location.protocol;
  let logSinkOk = null;          // null = 未探测；true/false = 结果
  let logSinkNegAt = 0;          // 上次探到「不可用」的时刻（**否定结论只缓存 15s**，见 `logProbe`）
  const LOG_RETRY_MS = 15000;    // 服务晚于页面启动时，15s 内必被重新发现（否则整个会话静默丢日志）
  let logSinkForce = null;       // 测试缝：'on' | 'off'（与 `store.srcSetBackend` 同一套路）
  function setLogSink(v) { logSinkForce = (v === 'on' || v === 'off') ? v : null; logSinkOk = null; logSinkNegAt = 0; return logSinkForce; }
  function logSinkName() { return logSinkForce || (logSinkOk === null ? 'unknown' : (logSinkOk ? 'file' : 'off')); }
  /** 探一次本机服务有没有 `/api/llmlog`（没开服务 ⇒ 静默放弃，不刷控制台） */
  function logProbe() {
    if (!inBrowser()) return Promise.resolve(false);   // Node（单测）：绝不外发
    if (logSinkForce === 'on') return Promise.resolve(true);
    if (logSinkForce === 'off') return Promise.resolve(false);
    /* 2026-09-28：**否定结论不再永久缓存**。原来探到「服务没开」就把 false 钉死整个会话
       ⇒ 「先开页面、后开 start-servers.bat」这种常见顺序会让之后**所有** LLM 日志静默丢失
       （用户报「有些请求控制台里看不到」的一半嫌疑就在这）。现在 true 长期有效，false 只缓存 `LOG_RETRY_MS`。 */
    if (logSinkOk === true) return Promise.resolve(true);
    if (logSinkOk === false && Date.now() - logSinkNegAt < LOG_RETRY_MS) return Promise.resolve(false);
    if (typeof fetch !== 'function') { logSinkOk = false; logSinkNegAt = Date.now(); return Promise.resolve(false); }
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const t = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, 900) : null;
    return Promise.resolve(OD.localApi && OD.localApi.resolve ? OD.localApi.resolve() : false).then(() => fetch(logEndpoint() + '/$ping',
      ctl ? { signal: ctl.signal, headers: logHeaders() } : { headers: logHeaders(), cache: 'no-store' }))
      .then(r => r.json())
      .then(j => { if (t) clearTimeout(t); logSinkOk = !!(j && j.ok); logSinkNegAt = logSinkOk ? 0 : Date.now(); return logSinkOk; })
      .catch(() => { if (t) clearTimeout(t); logSinkOk = false; logSinkNegAt = Date.now(); return false; });
  }
  /** 把一条 LLM 日志送本机服务落盘（**fire-and-forget**：失败静默，绝不影响生成流程） */
  function logPost(title, body, isErr) {
    if (!inBrowser()) return;
    logProbe().then(ok => {
      if (!ok) return;
      try {
        fetch(logEndpoint(), { method: 'POST', headers: logHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ title: title, body: body, isErr: !!isErr }) }).catch(() => {});
      } catch (e) {}
    });
  }

  /** 输出上限（2026-08-31 解除旧 8192 硬顶）：调用方显式 > 设置面板 maxTokens（0 = 不传，用 API 默认）> 默认 65536 */
  function effMaxTokens(opts) {
    if (opts && opts.maxTokens != null) return opts.maxTokens;
    const c = config();
    return (c.maxTokens != null) ? c.maxTokens : 65536;   // 设置面板显式 0 = 不传；旧设置缺字段 → 默认 65536
  }
  /* 2026-11-21 用户：不同请求要不同参数。
     固定数据（JSON）默认低温；对话/散文用高温；主 DM 介于两者。
     调用方显式 temperature 永远优先；profile 次之；json:true 再兜底 0.2；最后才是设置页。 */
  const TEMP_PROFILES = { dm: 0.75, dialogue: 0.85, structured: 0.2, prose: 0.8, world: 0.15 };
  function effTemperature(opts) {
    if (opts && opts.temperature != null) return Number(opts.temperature);
    if (opts && opts.profile && TEMP_PROFILES[opts.profile] != null) return TEMP_PROFILES[opts.profile];
    if (opts && opts.json) return TEMP_PROFILES.structured;
    const c = config();
    return (c.temperature != null) ? c.temperature : 0.7;
  }

  /** 通用 chat 调用：messages = [{role, content}]；返回文本或 null（异常/无配置） */
  async function chat(messages, opts) {
    const c = config();
    if (!c.apiKey) return null;
    const mt = effMaxTokens(opts);
    const body = {
      model: c.model || 'deepseek-chat',
      messages,
      temperature: effTemperature(opts),
      stream: false
    };
    if (mt > 0) body.max_tokens = mt;   // 0 = 不传（API 默认额度）
    if (opts && opts.json) body.response_format = { type: 'json_object' };
    // 2026-08-29 用户：失败静默回退模拟。请求可达性可见化：
    // 失败时控制台（~）输出原因（API 地址/Key/网络），模拟 DM 回退不再无声
    const fail = why => {
      console.error('LLM 请求失败：' + why);
      if (OD.panelGame && OD.panelGame.consoleLog) {
        // 2026-08-30：401 = API Key 无效/过期（DeepSeek 返回 "Authentication Fails"）——明确指向设置面板
        // 2026-08-31：max_tokens 超模型上限 = 400（模型不支持这么大的输出额度）——提示设置面板调低
        const hint = String(why).indexOf('401') !== -1
          ? '（⚠ API Key 无效或已过期——打开设置面板核对 API Key，DeepSeek 官方返回 Authentication Fails）'
          : String(why).indexOf('max_tokens') !== -1
            ? '（⚠ 输出上限超出模型支持——设置 → LLM 连接 →「输出上限」调低，如 8192；ds-flash 类大输出模型才可填 65536+）'
            : /Failed to fetch|网络已断开|NetworkError|Load failed|离线|net::/i.test(String(why))
              ? '（⚠ 网络不可达——检查本机网络/代理；网络恢复后可直接重试）'   // 2026-09-10：断网明确归因（原笼统提示 Key/地址）
              : '（检查设置 → LLM 连接 → API 地址与 API Key 是否正确）';
        OD.panelGame.consoleLog('⚠ LLM 请求失败：' + why + hint, true);
      }
      // 2026-09-10：失败原因透出给调用方（档案生成模块级失败明细——onFail 收集后供结果态提示/重试）
      try { if (opts && opts.onFail) opts.onFail(why); } catch (e) {}
    };
    /* `gr131`：**"已发 N 字"就是它**——面板拿它当场证明"勾了 5 章到底发出去了多少字"。
       口径 = 各条 message 的 content 长度之和（不含 JSON 外壳），这才是"给模型看了多少正文"。 */
    const sentChars = messages.reduce((a, m) => a + String((m && m.content) || '').length, 0);
    traffic.req++; traffic.sent += sentChars;
    /* 2026-09-28：抬头带**功能标签**（`opts.tag`）——原来所有请求的抬头一模一样，
       用户在服务端控制台里分不清哪条是「CR 遭遇组」、哪条是「开场白」（用户点名要「标记」）。 */
    const tag = (opts && opts.tag) ? ' [' + String(opts.tag).slice(0, 40) + ']' : '';
    try {
      llmAppend('🧠 LLM 请求全文' + tag + ' → ' + (c.baseUrl || '') + '（模型 ' + (c.model || '?') + ' · ' + (body.max_tokens || 'API默认') + ' tokens' +
        ' · temp ' + body.temperature + (body.response_format ? ' · json 模式' : '') + '）', llmReqText(body));
      // 2026-08-30 修：fetch 无超时 = 网络半挂时无限 pending（用户实测"Step A 卡住"）——AbortController 120s
      // 2026-09-02：opts.signal = 外部取消（合并请求被新请求取代时 abort 在途 fetch——战斗结束插队重发）
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 120000);
      const res = await fetch(c.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + c.apiKey },
        body: JSON.stringify(body),
        signal: (opts && opts.signal) || ac.signal
      }).finally(() => clearTimeout(timer));
      if (!res.ok) {
        const errText = String(await res.text().catch(() => ''));
        llmAppend('✗ LLM 请求失败 HTTP ' + res.status + tag, errText || '（无响应体）', true);
        traffic.fail++;
        fail('HTTP ' + res.status + ' ' + errText.slice(0, 200));
        return null;
      }
      const data = await res.json();
      llmAppend('← LLM 回复全文' + tag + '（HTTP ' + res.status + '）', llmRespText(data));
      const txt = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!txt) {
        // 2026-08-30 DeepSeek 官方文档：JSON Output 有概率返回空 content（提示修改 prompt 缓解）
        llmAppend('⚠ API 返回空 content' + tag + '（DeepSeek JSON Output 已知偶发——重试或调整 prompt 缓解）', '', true);
        traffic.fail++;
        fail('空 content（JSON Output 偶发）');
      } else traffic.recv += String(txt).length;
      return txt || null;
    } catch (e) {
      // 2026-09-02：外部主动取消（合并请求被新请求取代）→ 静默返回 null（有意为之不报错）
      if (opts && opts.signal && opts.signal.aborted) return null;
      traffic.fail++;
      // 2026-08-30：AbortError = 120s 超时（DeepSeek 慢/网络半挂）——明确提示不静默
      // 2026-09-10：断网优先归因（连接黑洞会走 120s 超时——避免把"断网"显示成"超时"）
      const offline = (typeof navigator !== 'undefined' && navigator.onLine === false);
      const why = offline ? '网络已断开（浏览器离线）'
        : (e && e.name === 'AbortError') ? '请求超时（120 秒，AbortController）' : ((e && e.message) || String(e));
      llmAppend('✗ LLM 请求异常' + tag, why, true);
      fail(why);
      return null;
    }
  }

  /** 从 LLM 文本提取 JSON 对象（容忍 ```json 围栏 / 前后杂文 / 截断容错） */
  function extractJson(text) {
    if (!text) return null;
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    const raw = m ? m[1] : text;
    const start = raw.indexOf('{');
    if (start < 0) return null;
    // 2026-09-12 加固：原实现取"第一个 { 到最后一个 }"。模型若**吐了两个 JSON 对象**（或结尾粘了别的 JSON），
    // 这段切片就不是合法 JSON → 整轮被判「非合法 JSON」直接回退（用户实测的失败点）。
    // 改成先做**括号配对**取第一个完整对象（字符串/转义内不计数）；不成对 = 多半被 max_tokens 截断，返回 null。
    const matched = matchFirstObject(raw, start);
    if (matched) { try { return JSON.parse(matched); } catch (e) { /* 落到旧路径再试一次 */ } }
    const end = raw.lastIndexOf('}');
    if (end <= start) return null;
    try { return JSON.parse(raw.slice(start, end + 1)); } catch (e) { return null; }
  }
  /** 从 start 的 '{' 起做括号配对，返回第一个完整对象文本（正确处理字符串与转义）；不成对返回 null */
  function matchFirstObject(s, start) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) return s.slice(start, i + 1); }
    }
    return null;
  }

  /** function calling 工具循环（2026-08-27 C1）：
      tools = [{ name, description, parameters: {type:'object', properties, required} }]；
      循环执行 tool_calls（≤3 轮）→ toolImpl(name, args) 执行 → 回填 tool 结果 → 最终返回 LLM 文本；
      工具调用期间不用 json 模式（兼容性）；无配置返回 null */
  async function chatWithTools(messages, tools, toolImpl, opts) {
    const c = config();
    if (!c.apiKey) return null;
    const mt = effMaxTokens(opts);
    const body = {
      model: c.model || 'deepseek-chat',
      messages: messages.map(m => ({ role: m.role, content: m.content })),
      temperature: effTemperature(opts),
      tools: tools.map(t => ({ type: 'function', function: t })),
      tool_choice: 'auto'
    };
    if (mt > 0) body.max_tokens = mt;   // 2026-08-31：同 chat()——设置面板 maxTokens 统一控制
    const tag = (opts && opts.tag) ? ' [' + String(opts.tag).slice(0, 40) + ']' : '';   // 2026-09-28：同 chat()
    try {
      for (let round = 0; round < 3; round++) {
        llmAppend('🧠 LLM 工具请求全文' + tag + '（第 ' + (round + 1) + ' 轮 · 模型 ' + (c.model || '?') + '）', llmReqText(body));
        // 2026-08-30：同样加 120s 超时（防挂起）
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 120000);
        const res = await fetch(c.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + c.apiKey },
          body: JSON.stringify(body),
          signal: ac.signal
        }).finally(() => clearTimeout(timer));
        if (!res.ok) {
          const errText = String(await res.text().catch(() => ''));
          llmAppend('✗ LLM 工具请求失败 HTTP ' + res.status + tag, errText || '（无响应体）', true);
          console.error('LLM 请求失败', res.status, errText.slice(0, 200));
          return null;
        }
        const data = await res.json();
        llmAppend('← LLM 工具回复全文' + tag + '（第 ' + (round + 1) + ' 轮）', llmRespText(data));
        const msg = data.choices && data.choices[0] && data.choices[0].message;
        if (!msg) return null;
        const calls = msg.tool_calls || [];
        if (!calls.length) return msg.content || null;   // 无工具调用 → 最终文本
        body.messages.push(msg);
        for (const call of calls) {
          let result;
          try {
            const args = (call.function && call.function.arguments)
              ? (JSON.parse(call.function.arguments) || {}) : {};
            result = toolImpl ? JSON.stringify(await toolImpl(call.function.name, args)) : '工具不存在';
          } catch (e) { result = '工具执行失败：' + e.message; }
          llmAppend('🔧 工具执行' + tag + ' ' + (call.function && call.function.name), (call.function && call.function.arguments) + '\n→ ' + result);
          body.messages.push({ role: 'tool', tool_call_id: call.id, content: result });
        }
      }
      llmAppend('⚠ LLM 工具循环超限' + tag + '（3 轮）', '', true);
      return null;   // 工具循环超限
    } catch (e) {
      llmAppend('✗ LLM 工具调用异常' + tag, (e && e.message) || String(e), true);
      console.error('LLM 工具调用异常', e);
      return null;
    }
  }

  /* ---------------- 失败分类（2026-09-10）：原始原因串 → 人话类型（进度重试消息 / 结果态明细显示） ---------------- */
  const FAIL_KINDS = {
    auth: { label: '🔑 API Key 无效或已过期', hint: '去设置 → LLM 连接 核对 API Key 与 API 地址（改完可直接点「重试失败模块」，即时生效）' },
    quota: { label: '💳 账户余额/额度不足', hint: '检查 API 账户余额或套餐额度后再重试' },
    ratelimit: { label: '🚦 请求过于频繁（限流）', hint: '稍等片刻再点「重试失败模块」' },
    server: { label: '⚙️ API 服务端错误（5xx）', hint: '服务商暂时故障——稍后重试或更换模型' },
    timeout: { label: '⏱ 请求超时（120 秒无响应）', hint: '网络慢或代理问题——可直接重试' },
    network: { label: '🌐 网络不可达（连接失败）', hint: '检查网络与 API 地址是否可达（设置 → LLM 连接）' },
    tokens: { label: '⛔ 输出上限超出模型支持', hint: '设置 → LLM 连接 →「输出上限」调低（如 8192）后重试' },
    format: { label: '📄 模型输出不合规（非合法 JSON / 字段缺失）', hint: '模型偶发——重试通常可解' },
    empty: { label: '📄 模型返回空内容（JSON Output 偶发）', hint: '重试通常可解' },
    unknown: { label: '❓ 未知错误', hint: '原文见明细与终端（F12）' }
  };
  /** why（chat fail 出口原因 / 异常 message / 校验类文案）→ { kind, label, hint, reason }；顺序防误判（max_tokens 的 400 带 invalid_request_error 不归 auth） */
  function classifyFail(why) {
    const s = String(why == null ? '' : why);
    const kind =
      /HTTP 40[13]|Authenticat|unauthorized|api[ _-]?key/i.test(s) ? 'auth' :
      /HTTP 402|insufficient|\bbalance\b|quota|arrears/i.test(s) ? 'quota' :
      /HTTP 429|rate.?limit|too many requests/i.test(s) ? 'ratelimit' :
      /HTTP 5\d\d|server error|bad gateway|service unavailable|internal error/i.test(s) ? 'server' :
      /max_tokens/i.test(s) ? 'tokens' :
      /超时|timeout|AbortError/i.test(s) ? 'timeout' :
      /Failed to fetch|Load failed|NetworkError|ERR_|net::|ECONNREFUSED|ENOTFOUND|fetch failed|网络已断开|离线/i.test(s) ? 'network' :
      /合法 JSON|校验未通过/i.test(s) ? 'format' :
      /空 content/.test(s) ? 'empty' :
      'unknown';
    return { kind, reason: s, label: FAIL_KINDS[kind].label, hint: FAIL_KINDS[kind].hint };
  }

  /* ---------------- 2026-09-10 网络检测（用户：间歇性检测 + 断网/恢复提示 + 服务器打印） ---------------- */
  /** 探测一次网络/API 可达性：'ok' | 'offline' | 'unreachable' | 'no-config'
      no-cors HEAD 到 API 根地址：不依赖服务端实现任何端点/CORS 头——只判"网络层是否到达" */
  async function netProbe() {
    const c = config();
    if (!c.baseUrl) return 'no-config';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5000);
    try {
      await fetch(c.baseUrl.replace(/\/+$/, '') + '/', { method: 'HEAD', mode: 'no-cors', signal: ac.signal });
      return 'ok';
    } catch (e) {
      return 'unreachable';
    } finally { clearTimeout(timer); }
  }
  let netWatchTimer = null, netState = '';
  const NET_PROBE_LABEL = { ok: '✅ 可达', offline: '🌐 离线（浏览器报告断网）', unreachable: '🌐 不可达（API 地址无响应）' };
  /** 周期网络监测（默认 30s；页面隐藏时跳过）：仅状态变化时提示（toast + ~ 控制台）+ 上报服务器终端 */
  function startNetWatch(intervalMs) {
    if (netWatchTimer) return;   // 幂等
    const iv = intervalMs || 30000;
    let downSince = 0;
    const tick = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;   // 页面隐藏跳过（省流量）
      const st = await netProbe();
      if (st === 'no-config' || st === netState) return;   // 无变化不打扰
      const prev = netState;
      netState = st;
      const say = m => { try { if (OD.panelGame && OD.panelGame.consoleLog) OD.panelGame.consoleLog(m, st !== 'ok'); } catch (e) {} };
      if (st === 'ok') {
        const secs = downSince ? Math.round((Date.now() - downSince) / 1000) : 0;
        if (prev && prev !== 'ok') {
          OD.ui.toast('🌐 网络已恢复' + (secs ? '（断开约 ' + secs + ' 秒）' : ''), 'ok');
          say('🌐 网络已恢复（断开约 ' + secs + ' 秒）');
          try { if (OD.net && OD.net.sendLog) OD.net.sendLog('🌐 网络检测：已恢复', '断开约 ' + secs + ' 秒后恢复\nAPI：' + (config().baseUrl || '?'), false); } catch (e) {}
        }
        downSince = 0;
      } else {
        downSince = downSince || Date.now();
        OD.ui.toast('🌐 网络不可达——LLM 请求将失败，恢复后重试即可', 'warn');
        say('⚠ ' + NET_PROBE_LABEL[st] + '——LLM 请求将失败');
        try { if (OD.net && OD.net.sendLog) OD.net.sendLog('🌐 网络检测：不可达', NET_PROBE_LABEL[st] + '\nAPI：' + (config().baseUrl || '?'), true); } catch (e) {}
      }
    };
    netWatchTimer = setInterval(tick, iv);
    console.log('[网络检测] 周期探测已启动（每 ' + Math.round(iv / 1000) + ' 秒；断网/恢复时提示并上报服务器）');
  }
  function netStateOf() { return netState; }

  return { chat, enabled, config, extractJson, chatWithTools, classifyFail, netProbe, startNetWatch, netStateOf,
    TEMP_PROFILES, effTemperature,
    /* 2026-10-18：配比候选表（测量/测试缝；生产走 llmGenWorldbookDraft/poolAsks） */
    draftCandidates,
    /* `gr131`：生成弹层的"请求流水"与"单机落 logs/"（测试缝 `setLogSink` 钉死后端用） */
    resetTraffic, traffic: trafficOf, trafficText, setLogSink, logSinkName, logProbe,
  /* 2026-09-28：**不走 `chat()` 的直连 LLM/API 请求必须调它**（设置页测试连接/模型列表） */
  logApi };
})();

/* ---------------- 龙套：共用校验 + 按需生成（2026-09-12 用户设计） ----------------
   设计决定（用户拍板，勿动摇）：
   ① **只加"请求"形态，不加"数据"形态**——DM 只给 role + hint，不给 id、不给 name。
      id 由系统分配、name 由生成器产出 ⇒「LLM 不产数据，只引用」一点不破。
   ② 生成物**不进 campaign.bitparts**——直接复用 s.spawnedNpcs / s.spawned[region] / s.npcs 三件套，
      不新开一条登场链路（避免两套登场逻辑——§3.21 反复强调的"漏一处静默"）。
   ③ 异步、不阻塞本轮叙事；失败静默（叙事已经发生了，只是那个配角不再被引用）。
   ④ 生成走与第 6 模块**完全相同**的 parse（同函数，不是复制粘贴）。 */

/** 龙套条目校验/规范化——**第 6 模块 parse 与按需生成共用一处**（一处改两处生效）
    opts.limit  条数上限（默认 30）
    opts.nextId 给了就是系统分配 id（按需生成路径：DM 不产 id）；不给则沿用 LLM 给的 id（池路径） */
function normalizeBitparts(data, opts) {
  const o = opts || {};
  const needId = !o.nextId;   // 池路径要求 LLM 给 id；生成路径由系统分配
  const mon = new Set();
  (OD.MONSTERS || []).forEach(m => { mon.add(m.name); if (m.en) mon.add(m.en); });   // 同第 6 模块的怪物名过滤
  const isMonster = n => mon.has(n) || (typeof OD.isMonsterName === 'function' && OD.isMonsterName(n));
  /* 2026-09-26 用户第 4 项**同族**（同一类"静默吃掉真人"）：`role` 是一整句身份描述，
     `isMonsterName(role)` 的子串匹配会把"被地精养大的孤儿"这种真人丢掉（交互面板那边实测误杀 28 人）。
     这里与 `OD.isMonsterNpc` 用**同一判据**：名字命中 / role 精确 / role 短且以怪物名开头。 */
  const isMonsterPerson = b => (typeof OD.isMonsterNpc === 'function')
    ? OD.isMonsterNpc(b)
    : (isMonster(b && b.name) || isMonster(b && b.role));
  const seen = new Set();
  return (Array.isArray(data && data.bitparts) ? data.bitparts : []).slice(0, o.limit || 30)
    .filter(b => b && b.name && (!needId || b.id) && !isMonsterPerson(b))
    .map(b => ({
      id: o.nextId ? o.nextId() : (/^bp-/.test(String(b.id)) ? String(b.id) : ('bp-' + String(b.id).replace(/^bp-?/, ''))),
      name: String(b.name).slice(0, 20),
      role: String(b.role || '路人').slice(0, 20),
      desc: String(b.desc || '').slice(0, 60),
      region: String(b.region || '').slice(0, 20),
      faction: String(b.faction || '').trim() || '中立'
    }))
    .filter(b => { if (seen.has(b.id)) return false; seen.add(b.id); return true; });
}

let _bpDefaultSeq = 0;   // 调用方未提供 nextId 时的兜底计数器
/** 按需生成一个龙套。返回 { id, name, role, desc, ... } 或 null（池也空了）
    req: { role, hint, worldSummary, existingNames, nextId } */
OD.genBitpart = async function (req) {
  const r = req || {};
  const used = new Set(r.existingNames || []);
  const pool = (typeof OD.bitpartsPool === 'function') ? OD.bitpartsPool() : [];
  const poolPick = () => pool.find(b => !used.has(b.name)) || null;   // E2：池用完 → null（静默，不重复用同名）
  // ③ 无 Key / LLM 不可用 → 池兜底。**不报错、不静默失效**：功能看起来仍然工作（挑一条没登场的）
  /* 2026-10-13 用户第 21 条：DM 给的 `hint`（"那个**半兽人**女人……"）原来**只进提示词、不进数据** ⇒ 人物卡
     只能靠角色词表兜底（屠夫 ⇒ 人类），与叙事里的种族对不上。⇒ ① 产物带上 hint（唯一真源留一份）；
     ② 提示词要求 desc **必须写明给出特征里的种族/外貌**（这样 L0 词表 `OD.npcRaceFromText` 也读得到）。 */
  const keepHint = bp => (bp ? Object.assign({}, bp, (r.hint ? { hint: String(r.hint).slice(0, 60) } : {})) : bp);
  if (!OD.llm.enabled()) return keepHint(poolPick());
  const sys = [
    '你在为一个 DND 5e TRPG 生成**一名无名市井配角**（路人/龙套），供主持人临时取用。',
    '世界背景：' + (((r.worldSummary || []).join('；')) || '（未提供）'),
    '只返回严格 JSON，无其他文字：{ bitparts: [{ name, role, desc }] }——数组**只放 1 条**，**不要给 id**（系统分配）。',
    'name 必须是市井小名（如 "瘸腿的老陈" "卖鱼的阿婆"），**且必须与给定身份一致**；role 一句话职业；desc 一句话外貌或神态特征。',
    /* 2026-10-13：种族/外貌是**硬信息**——DM 在叙事里已经说了"半兽人女人"，卡片上再写"人类"就是自相矛盾。 */
    '⚠ desc **必须原样保留给定特征里写明的种族与体貌**（例：特征写"半兽人女人，虎背熊腰、围裙沾血" ⇒ ' +
    'desc 要写"半兽人女性，虎背熊腰，围裙上永远沾着血渍"，**不许省略、不许改成别的种族**）。',
    '不要写重要剧情人物、不要写怪物、不要与已有角色重名。'
  ].join('\n');
  const usr = '需要一位：' + (r.role || '路人') +
    (r.hint ? '（特征：' + String(r.hint).slice(0, 40) + '）' : '') +
    (used.size ? '。已有名字（不要重复）：' + [...used].slice(-20).join('、') : '');
  let out = null;
  try {
    const text = await OD.llm.chat([{ role: 'system', content: sys }, { role: 'user', content: usr }], { json: true, tag: 'DM·即兴龙套' });
    out = normalizeBitparts(OD.llm.extractJson(text), {
      limit: 1, nextId: r.nextId || (() => 'bp-new-' + (++_bpDefaultSeq))
    });
  } catch (e) { out = null; }   // ③ 失败静默——叙事已经发生了
  return keepHint((out && out.length) ? out[0] : poolPick());   // 2026-10-13：兜底路径也要带上 hint
};

/* ---------------- 草稿共用工具（2026-09-24：剧本 / 世界书两份草稿同一套骨架） ----------------
   ⚠ **区域归剧本**（2026-09-24 用户拍板）：「世界书不是也有区域？要不把区域移动到剧本这边生成？」
   —— 同意，理由是**语义**而不是口味：`region` 上的 `from`（前置可达）/ `unlockType`（解锁条件）/
   `level`（等级）/ `scene`（战场布局）**全是"这一趟冒险怎么走"的冒险级语义**，
   而世界书是**多个剧本共用**的设定库 ⇒ 放里面必然互相污染（同一座城，两个剧本去的地方不同）。
   ⇒ 新区域一律**生成到剧本侧**（`script.llm.entries`）；世界书里**已有的**区域照旧可用
   （`OD.scriptEntries` 合并层不动，**零迁移**），只是世界书侧不再**新增**区域。
   两份草稿因此共用同一个"区域骨架（只读）+ 组装器"。 */
/** 区域骨架文本：`名称（id·类型·Lv3）`——保证两份草稿看到**同一份舞台** */
function regionScaffoldText(list) {
  const l = list || [];
  if (!l.length) return '（没有区域词条——**区域是剧本的舞台**，请到「管理剧本」用剧本草稿生成地点；' +
    '本轮凡需要区域的地方只能先归"未指定区域"）';
  return l.map(r => r.name + '（' + r.id + '·' + (r.kind || '未分类') + '·Lv' + (r.level || 1) +
    (r.source === 'wb' ? '·来自世界书' : '') + '）').join('；');
}
/** 区域舞台的**提示词口径（唯一一处）**——剧本草稿与"全量生成"共用。
    2026-09-26（`gr128`）加**两层结构**（大区域 + 子区域 + 连线）；
    2026-09-26（`gr129`）改成**穷举口径**——用户真机：「区域明显减少太多，**子区域不见了**（比如法院、酒馆…）」
    根因是提示词原来写"造 N 个区域"，模型就真的只给 N 个；而模组原文里有几十个地点。
    ⇒ 现在：**原文里出现的每个地点都要成为一个区域**，大区域 = 街区/城区级，子区域 = 具体场所
    （法院/酒馆/商店/庄园/陵墓/塔楼…），数量**以原文为准**。 */
function regionStageAsk(want, kinds, segInfo) {
  const n = want.regions || 6;
  const big = Math.max(2, Math.min(5, Math.round(n / 2)));
  const seg = segInfo || { i: 1, total: 1 };
  return {
    usr: '这一段剧本原文里出现的**每一个地点都要成为一个区域**（法院 / 酒馆 / 商店 / 宅邸 / 陵墓 / 塔楼 / 下水道口 / 码头 … 一个都不要漏），' +
      '并做成**两层**：先定若干**大区域**（parent 留空，= 城区/街区一级，如"码头区""城堡区"），' +
      '再把每个具体场所挂成它下面的**子区域**（parent = 那个大区域名，如"码头区"下的"第三号货栈"）。' +
      /* 2026-09-26 用户第 4b/5/6 项：区域定义与边界 + 大区域必须有子区域 + 大区域不挂 NPC。 */
      '⚠ **区域定义与边界**（防止"区域泛滥"）：一个区域 = 有**独立叙事意义的一处地点**。' +
      '**绝不要**把同一栋建筑里的房间（卧室 / 餐厅 / 召唤室 / 法杖展示区 / 走廊）各自当作一个大区域——' +
      '它们要么同属一个"宅邸/塔楼"大区域下的**子区域**，要么合并成一个子区域。' +
      '**大区域 = 城区 / 街区 / 大型建筑群**（如"码头区""杜拉克宅邸"）；' +
      '**每一个大区域都必须至少有一个子区域**（子区域才是玩家真正落地、遇到 NPC 的地方）。' +
      '如果某处地点非常独立、只该算"大区域"（例如一座孤塔 / 独立地牢 / 传送门），' +
      '就给它**恰好一个**子区域，并在那个子区域上标 `arrival:true`（= 默认抵达点）。' +
      '**大区域本身不挂 NPC**：NPC 的 region **只能写子区域名**（大区域只是外壳）。' +
      '**商人**：每个大区域至少安排一个商人在它的某个子区域里（补给断档会卡住玩家）。' +
      '数量**以原文为准**（原文提到多少就列多少；本段若内容不多也不要硬凑，' +
      (seg.total > 1 ? '参考规模：本段 ' + Math.max(6, Math.round(n / seg.total)) + ' 个左右）' : '参考规模：' + n + ' 个左右）') +
      '只返回严格 JSON：{ entries: [{ name, kind, parent, from, links, arrival, content, unlockType, unlockNote }] }。' +
      'kind 只能取：' + (kinds || []).join('/') + '；' +
      'parent = 所属**大区域**名（大区域自己留空；**只能指向本次里的另一个大区域**，绝不多层嵌套、不要指向自己）；' +
      'from = **前置区域名**（第一个大区域留空 = 起始；其余每个都要能从某个已列区域走到，不要留空、不要成环；' +
      '**子区域的 from 写它所属的大区域**）；' +
      'links = 额外连通（可选，0~2 个别的区域名，给地图一点交叉路，**不要每个都填**）；' +
      'content = 60~120 字（气味/光线/居民/危险）；' +
      'unlockType = 解锁方式（空 = 一开始就能去 / item 需要任务物品 / battle 打赢某场遭遇 / kill 某个 NPC 死亡）；' +
      'unlockNote = 一句话说明怎么解锁（保底事件，别让玩家卡死）。' +
      '**必须有唯一的起始大区域**（from 为空），且每个区域都要有可达路径；不要写 id。' +
      (seg.total > 1 ? '⚠ 这是**第 ' + seg.i + '/' + seg.total + ' 段**原文，别重复已在【已有词条】里的区域名。' : ''),
    parse: d => (Array.isArray(d && d.entries) ? d.entries : []).slice(0, 80).filter(x => x && x.name)
      .map(x => ({ name: String(x.name).slice(0, 20),
        rkind: (kinds || []).indexOf(String(x.kind || '')) >= 0 ? String(x.kind) : '',
        content: String(x.content || '').slice(0, 300),
        parent: String(x.parent || '').slice(0, 20),
        from: String(x.from || '').slice(0, 20),
        links: (Array.isArray(x.links) ? x.links : []).slice(0, 2).map(s => String(s).slice(0, 20)),
        arrival: !!x.arrival,
        unlockType: ['item', 'battle', 'kill'].indexOf(String(x.unlockType || '')) >= 0 ? String(x.unlockType) : '',
        unlockNote: String(x.unlockNote || '').slice(0, 60) }))
  };
}

/** NPC 阶段的**穷举口径**提示词（`gr129`：用户「NPC 为什么也大量减少了（主线剧情该有的都没识别）」） */
function npcAsk(target, segInfo, existingNames) {
  const seg = segInfo || { i: 1, total: 1 };
  return {
    usr: '【区域清单】' + seg.regionText + '\n' +
      '请把**这一段剧本原文里出现的每一个具名人物**都列出来（**一个都不要漏**：主线人物、反派与其手下、' +
      '店主 / 官员 / 线人 / 家属 / 只被提到一次但剧情需要的人，全都算），并**逐个归属到上面的区域**。' +
      'total 目标 ≥ ' + target + ' 人（原文里有多少就写多少，**不要为了省事先写几个了事**）。' +
      (existingNames && existingNames.length ? '注意：本剧本**已有这些人**（不要重名、不要重复身份）：' +
        existingNames.slice(0, 80).join('、') + '。' : '') +
      '只返回严格 JSON：{ npcs: [{ name, role, content, region, faction, merchant }] }。' +
      'name = 人名（**必须用原文里的名字**）；role = 一句话身份；content = 60~120 字（外貌/性格/动机/秘密）；' +
      '**region = 所属区域**，必须照抄【区域清单】里的区域名或 id；' +
      '⚠ **只能填子区域**（具体场所）——**不要填大区域名**（大区域不挂 NPC，系统会把它归到该大区域的默认抵达子区域）；' +
      'faction = 所属组织（无则"中立"）；' +
      'merchant = 是否开店（true/false）。不要写怪物，不要写 id。' +
      (seg.total > 1 ? '⚠ 这是**第 ' + seg.i + '/' + seg.total + ' 段**原文。' : ''),
    parse: d => (Array.isArray(d && d.npcs) ? d.npcs : []).slice(0, 200).filter(x => x && x.name)
      .map(x => ({ name: String(x.name).slice(0, 20), role: String(x.role || '').slice(0, 30),
        content: String(x.content || '').slice(0, 300), region: String(x.region || '').slice(0, 20),
        faction: String(x.faction || '').slice(0, 16), merchant: !!x.merchant }))
  };
}

/** 草稿组装器（增量式）：先 `addRegions`（剧本草稿 / 全量生成的舞台）再 `addNpcs`，最后 `finish()`。
    增量是为了让**阶段 B 的提示词拿到已经分配好 id 的区域清单**（LLM 照抄名或 id 都能被三级解析接住）。
    产出：`{ entries, byRegion, unassigned, dup, regionList }`
      · `entries` = 系统分配 id 的新词条（区域在前、NPC 在后；`npc.region` 已回填成**真实 id**）；
      · `byRegion` = 预览用按区域视图（**空的区域也保留** ⇒ UI 能显示"这个区域没人"并给补生成入口）；
      · `unassigned` = 解析不到归属的 NPC（显式列出，而不是像建团那样静默塞进第一个区域）。 */
function draftMaker(prefix, existing, regionList, lv) {
  const taken = new Set((existing || []).map(e => e.id));
  const names = new Set((existing || []).map(e => e.name));
  const dup = [];
  const entries = [];
  const unassigned = [];
  const list = (regionList || []).map(r => Object.assign({}, r));
  /* 2026-10-19 用户：「大区域不挂 NPC」——列表里的区域可能只带 id/name（roster 之外的调用方），
     层级从**已有的 region 词条**补齐；`addRegions` 新建的那些在第二遍解析后也会回填。
     没有它，`npcRegionText` 过滤和 `addNpcs` 的"大区域拒绝"都看不到父子关系。 */
  (existing || []).forEach(e => {
    if (!e || e.type !== 'region' || !e.id) return;
    const it = list.find(x => x.id === e.id);
    if (!it) return;
    const rr = e.region || {};
    if (!it.parent && rr.parent) it.parent = rr.parent;
    if (!it.arrival && rr.arrival) it.arrival = true;
    if (!it.defaultChild && rr.defaultChild) it.defaultChild = rr.defaultChild;
  });
  const blocks = {};
  let seq = 0;
  const mkId = t => { let id; do { id = prefix + '-' + t + '-' + (++seq); } while (taken.has(id)); taken.add(id); return id; };
  const keep = n => { if (names.has(n)) { if (dup.indexOf(n) < 0) dup.push(n); return false; } names.add(n); return true; };
  const blockOf = (id, regionName) => {
    if (!blocks[id]) blocks[id] = { id, region: regionName || '', source: '', kind: '', npcs: [] };
    return blocks[id];
  };
  list.forEach(r => { const b = blockOf(r.id, r.name); b.source = r.source || ''; b.kind = r.kind || ''; });
  /** 能挂 NPC 的区域 = **叶子**（没有子区域的那些）；大区域只作为外壳，不进候选表（用户 2026-10-19） */
  const npcRegionList = () => list.filter(r => !list.some(x => x.parent === r.id));
  const UNLOCK = ['', 'item', 'battle', 'kill'];
  return {
    regionList: () => list.slice(),
    regionText: () => regionScaffoldText(list),
    /** 给"人物归属"用的区域清单：**不含大区域**（大区域不挂 NPC，连选项都不给模型） */
    npcRegionText: () => regionScaffoldText(npcRegionList()),
    /** 新增区域（剧本草稿 / 全量生成的舞台用）。**两遍**：
        第一遍建区域（id 由系统分配），第二遍才解析 `parent`/`from`/`links`——
        因为 `parent` 可能指向**后面才列出**的大区域（一遍解析必然漏）。
        校验口径（"不连就死"的防线）：
          · `parent` 只能指向**本次生成里"自己不是子区域"的区域** ⇒ **严格两层**（视图层只有两层）；
          · 子区域的 `from` 空 ⇒ 落到**父区域**；大区域的 `from` 空（且不是起始）⇒ 落到**起始大区域**
            ⇒ 不会出现"永远走不到"的孤岛；
          · `links` 解析不到就丢（悬空引用 = 图上画出一条通向虚空的线）。 */
    addRegions(raw) {
      const added = [];
      (raw || []).forEach(r => {
        if (!r || !r.name || !keep(r.name)) return;
        const id = mkId('rg');
        list.push({ id, name: r.name, kind: r.rkind || '', level: lv, source: 'new' });
        const b = blockOf(id, r.name); b.source = 'new'; b.kind = r.rkind || '';
        entries.push({ id, name: r.name, priority: 'trigger', type: 'region', keywords: [r.name], tags: [], forceWith: [],
          excludeRecursion: false, preventRecursion: false, content: r.content,
          region: { level: lv, from: '', links: [], parent: '',
            /* 2026-09-26 用户第 4a/5 项：`arrival:true` = 大区域的**默认抵达子区域**（独立大区域恰好一个） */
            arrival: !!r.arrival,
            unlockType: UNLOCK.indexOf(r.unlockType) >= 0 ? r.unlockType : '',
            unlockRef: '', unlockNote: String(r.unlockNote || '').slice(0, 60), kind: r.rkind || '',
            gridWidth: 12, gridHeight: 8 } });
        added.push({ id: id, raw: r });
      });
      const idOfName = nm => { const hit = list.find(x => x && x.name === String(nm || '').trim()); return hit ? hit.id : ''; };
      /* 第一遍：parent（只认"本次生成的"名字；自指/多层都清掉） */
      const rawParent = {};
      added.forEach(a => {
        const pid = idOfName(a.raw.parent);
        rawParent[a.id] = (pid && pid !== a.id) ? pid : '';
      });
      const startId = (added.find(a => !rawParent[a.id]) || {}).id || '';
      added.forEach(a => {
        const e = entries.find(x => x.id === a.id);
        if (!e) return;
        const pid = rawParent[a.id];
        e.region.parent = (pid && !rawParent[pid]) ? pid : '';
        /* 2026-10-19：层级同步回 `list` —— 后续 `npcRegionText` / `addNpcs` 的"大区域拒绝"要用它 */
        const item = list.find(x => x && x.id === a.id);
        if (item) { item.parent = e.region.parent; item.arrival = !!e.region.arrival; }
        /* from：自己的 → 父区域 → 起始大区域（保证可达） */
        let from = OD.resolveRegionRef(a.raw.from, list).id;
        if (!from || from === a.id || from === e.region.parent) from = e.region.parent || (a.id === startId ? '' : startId);
        e.region.from = from;
        /* links：解析成真实 id、去掉自指与父/前置（重复的连线没意义） */
        const seen = {};
        e.region.links = (a.raw.links || []).map(idOfName)
          .filter(x => x && x !== a.id && x !== from && x !== e.region.parent && !seen[x] && (seen[x] = 1))
          .slice(0, 2);
      });
      return entries.filter(e => e.type === 'region').length;
    },
    /** 新增 NPC：归属三级解析回填（id → 精确名 → 名称包含 → role 猜）
        ⚠ 2026-10-19 用户：「大区域不挂 NPC」——数据层**拒绝**：解析到大区域的人一律改挂它的
        默认抵达子区域（与 `assignNpcsToRegions` / `load()` / store 落库同一口径）。 */
    addNpcs(raw) {
      (raw || []).forEach(n => {
        if (!n || !n.name || !keep(n.name)) return;
        const res0 = OD.resolveRegionRef(n.region, list, (n.role || '') + ' ' + (n.content || ''));
        let rid = res0.id, how = res0.how;
        if (rid && OD.npcHomeRegion) {
          const home = OD.npcHomeRegion(rid, list);
          if (home !== rid) { rid = home; how = 'child'; }
        }
        const id = mkId('npc');
        entries.push({ id, name: n.name, priority: 'trigger', type: 'npc', keywords: [n.name], tags: [], forceWith: [],
          excludeRecursion: false, preventRecursion: false, content: n.content,
          npc: { role: n.role || '', avatar: '🧑', region: rid || '', level: lv, attributes: {}, inventory: [], quests: [],
            faction: String(n.faction || '').trim() } });
        if (rid) {
          const b = blockOf(rid);
          b.npcs.push(n.name);
          if (how === 'part' || how === 'role') b.guessed = true;   // 预览里标"归属是按语义猜的"
        } else {
          const b = blockOf('__none__', '（未归属）');
          b.npcs.push(n.name);
          unassigned.push({ name: n.name, role: n.role || '', why: n.region ? '指向的区域词条不存在' : '没写所属区域' });
        }
      });
      return unassigned.length;
    },
    finish() {
      const byRegion = Object.keys(blocks).map(k => blocks[k]).filter(b => b.npcs.length || b.id !== '__none__');
      byRegion.sort((a, b) => (a.id === '__none__' ? 1 : 0) - (b.id === '__none__' ? 1 : 0));
      return { entries, byRegion, unassigned, dup, regionList: list };
    }
  };
}

/* ---------------- 草稿的"按区域视图"：**从词条权威派生**（2026-09-24 真机 bug 修） ----------------
   用户实测：剧本草稿预览里每个区域都有 NPC，点其中一个区域的「＋ 补 NPC」后，**其它区域的 NPC 全从预览里消失**
   （只剩被补的那个区域有人）。根因 = `byRegion[].npcs` 是**派生视图**，而补生成在旧视图上打补丁：
   `asm.byRegion` 会给**每个**区域建块（含 `npcs: []`），于是 `Object.assign({}, old, { npcs: b.npcs })`
   把所有区域的 NPC 名单**覆盖成空**——数据没丢（`entries[].npc.region` 仍在），但预览骗人、用户以为丢了。
   口径：**权威 = `entries` 里 `type:'npc'` 的 `npc.region`**；`byRegion` 一律现算（与 `regionRoster` 同一思路）。
   `monsters/items/encounters` 是**展示用配置**（不是实体表），从旧视图按 id 继承，不参与派生。 */
OD.draftByRegion = function (draft) {
  const regions = ((draft && draft.regionList) || []).slice();
  const blocks = {}, byId = {};
  const blockOf = (id, name) => blocks[id] || (blocks[id] = { id, region: name || '', npcs: [], monsters: [], items: [], encounters: [] });
  regions.forEach(r => { byId[r.id] = r; blockOf(r.id, r.name); });
  const unassigned = [];
  ((draft && draft.entries) || []).forEach(e => {
    if (!e || e.type !== 'npc' || !e.name) return;
    const rid = (e.npc && e.npc.region) || '';
    if (rid && byId[rid]) blockOf(rid, byId[rid].name).npcs.push(e.name);
    else unassigned.push({ name: e.name, role: (e.npc && e.npc.role) || '', why: rid ? '指向的区域词条不存在' : '没写所属区域' });
  });
  ((draft && draft.byRegion) || []).forEach(b => {   // 继承展示配置（遭遇/物品/怪物池 + 来源标记）
    const t = blocks[b.id];
    if (!t) return;
    t.monsters = b.monsters || []; t.items = b.items || []; t.encounters = b.encounters || [];
    if (b.source) t.source = b.source;
    if (b.guessed) t.guessed = true;
    if (b.kind) t.kind = b.kind;
    if (b.region) t.region = b.region;
  });
  const byRegion = Object.keys(blocks).map(k => blocks[k]).filter(b => b.npcs.length || b.id !== '__none__');
  byRegion.sort((a, b) => (a.id === '__none__' ? 1 : 0) - (b.id === '__none__' ? 1 : 0));
  return { byRegion, unassigned };
};

/* ---------------- 全量生成的**共用零件**（2026-09-26 `gr131`） ----------------
   用户真机：「剧本那条路点出来的东西，跟世界书那条路**完全不是一个量级**」。
   根因不是模型偷懒，是**两条路各写一份、其中剧本那条只有"区域 + NPC"**：
   `monsterPool/itemPool/questItemIdeas` 在那条路里是**硬编码空数组**，4 个配池请求根本没发过。
   （`gr128` 又把两个按钮改成**同一个名字**「🤖 LLM 全量生成（区域 → 人物 → 池 → 道具）」——
     按钮许了愿、代码没兑现 ⇒ 用户看到的信息量直接少一个量级。见 `memory/` 该轮记录。）
   ⇒ 把「候选表 / 四个配池请求 / 引用回库合并」抽成**唯一一处**，两条路都调它。
     ⚠ 提示词与字段口径**逐字沿用**原世界书路径（那条路的既有测试是回归锁，不许漂）。 */
/** 普适 NPC 单位（平民/卫兵/法师…）：新书默认池 + 候选表前置。 */
function universalIds() {
  try { return (OD.universalMonsterIds ? OD.universalMonsterIds() : []).slice(); } catch (e) { return []; }
}
function seedUniversalPool(pool) {
  const out = Array.isArray(pool) ? pool : [];
  universalIds().forEach(function (id) { if (out.indexOf(id) < 0) out.push(id); });
  return out;
}

/** 怪物/物品**候选表**：让 LLM「选」而不是「编」（本项目的老规矩，与 `queryMonsters`/`queryItems` 同一思想）。 */
function draftCandidates(lv, want) {
  const w = want || {};
  const B = OD.LEVEL_BANDS || {};
  const crMin = B.crMin ? B.crMin(lv) : 1, crMax = B.crMax ? B.crMax(lv) : 5;
  const crLo = Math.max(0, crMin - 1), crHi = crMax + 1;   // 候选放宽一档：允许"杂兵"与"小头目"
  const unlock = (B.rarityRank && B.rarityByLevel && B.rarityRank[B.rarityByLevel(lv)]) || 9;
  const maxScroll = B.maxScrollLevel ? B.maxScrollLevel(lv) : 9;
  const rarRank = x => ((B.rarityRank || {})[x.rarity] || 1);
  /* 2026-10-18：去掉 90 条硬截断。确定性检索（CR + 书/剧本主题的 type/env）先排序，
     再按**字符预算**取行；LLM 还能在配池阶段用 search_monsters 继续查（见 poolAsks 的 note）。 */
  const cs = OD.contentSearch;
  let monRows = [];
  if (cs) {
    monRows = cs.monsters({ level: lv, type: w.types || w.type, env: w.env, crMin: crLo, crMax: crHi });
    if (!monRows.length) monRows = cs.monsters({ level: lv, crMin: crLo, crMax: crHi });
    /* 2026-10-18：源文本里**点名的怪**排最前（模组写了什么，就先给什么），再补检索候选。 */
    if (w.text) {
      const named = cs.mentionedMonsters(w.text, 40);
      if (named.length) {
        const ids = new Set(named.map(x => x.id));
        monRows = named.concat(monRows.filter(x => !ids.has(x.id)));
      }
    }
  } else {
    monRows = (OD.MONSTERS || [])
      .filter(m => { const c = OD.crValue(m.cr); return c >= crLo && c <= crHi; })
      .map(m => ({ id: m.id, name: m.name, cr: m.cr, tags: (m.tags || []).slice(0, 3) }));
  }
  /* 2026-11-21：普适单位永远先进候选（仍受 1100 字符预算；不是全库）。 */
  const uniRows = universalIds().map(id => (OD.findMonster ? OD.findMonster(id) : null)).filter(Boolean)
    .map(m => ({ id: m.id, name: m.name, cr: m.cr, tags: (m.tags || []).slice(0, 3) }));
  if (uniRows.length) {
    const seen = new Set(uniRows.map(x => x.id));
    monRows = uniRows.concat(monRows.filter(x => !seen.has(x.id)));
  }
  const monFmt = r => r.id + '|' + r.name + '|CR' + r.cr + '|' + (r.tags || []).slice(0, 3).join('/');
  const monLines = cs ? cs.takeByChars(monRows, 1100, monFmt) : monRows.map(monFmt);
  /* 物品候选**按用途分组**给（消耗品/卷轴/武器/护甲/饰品/战利品/常用装备）——
     LLM 看得懂"这一格该出什么"，才挑得出与场景相称的东西；重名去重。
     2026-10-18：去掉每组 15 条硬截断，改按字符预算收口。 */
  const ITEM_GROUPS = [
    { name: '消耗品·药剂', test: x => x.category === 'gear' && (/药水|药剂/.test(x.name) || /^potion-/.test(x.id)) },
    { name: '卷轴（≤' + maxScroll + ' 环）', scroll: true, test: x => x.category === 'scroll' },
    { name: '武器', test: x => x.category === 'weapon' },
    { name: '护甲·盾', test: x => x.category === 'armor' || x.category === 'shield' },
    { name: '魔法饰品', test: x => ['ring', 'neck', 'cloak', 'hands', 'feet', 'head', 'arms'].indexOf(x.category) >= 0 },
    { name: '战利品·宝物', test: x => x.category === 'loot' },
    { name: '常用装备', test: x => x.category === 'gear' }
  ];
  const itemLines = ITEM_GROUPS.map(g => {
    const seen = new Set(); const lines = [];
    (OD.ITEMS || []).forEach(x => {
      if (!g.test(x)) return;
      if (g.scroll) {
        const sk = x.scroll && OD.SKILLS[x.scroll.skill];
        if (!sk || sk.level > maxScroll) return;
      } else if (rarRank(x) > unlock) return;
      if (seen.has(x.name)) return;   // 库里有重名（治疗药水 ×2）只留一条
      seen.add(x.name);
      lines.push(x.id + '|' + x.name + (x.cost ? '|' + x.cost : ''));
    });
    const take = cs ? cs.takeByChars(lines, 180, s => s) : lines;
    return lines.length ? '【' + g.name + '】' + take.join('；') : '';
  }).filter(Boolean);
  return { monLines: monLines, itemLines: itemLines, crMin: crMin, crMax: crMax };
}

/** 阶段 B 的**四个配池请求**（区域遭遇 / NPC 随从 / 物品建议 / 剧情道具）——并发，单模块失败不拖垮整体。
    ⚠ `P`（进度回调）与 `ask`（闭包了各自的 `ctx`）由调用方传进来：上下文口径两条路不同，这里不持有。 */
async function poolAsks(P, ask, mk, npcTxt, monLines, itemLines) {
  P('start2', '阶段 2/3：按区域与 NPC 逐项配遭遇 / 随从 / 物品（含剧情道具）…');
  const monTbl = '【怪物候选（**只能从这里选**，monsters 里**逐字照抄下面的 id**，不要写中文名、不要自创）】' + monLines.join('；');
  const itemTbl = '【物品候选（**只能从这里选**，item 里**逐字照抄下面的 id**，不要写中文名、不要自创）】' + itemLines.join('　');
  /* 2026-10-19：四个配池请求也发**逐请求进度**（用户真机只看到「NPC 随从 就绪」，
     不知道另外三个还在不在；面板据此画 4 行、并显示"还在等哪个"）。 */
  const askPool = (key, title, usr, parse) => {
    P('pool', '配池：' + title + ' 请求已发出（等待模型返回…）', { pool: key, phase: 'pool', state: 'start' });
    return ask(title, usr, parse).then(r => {
      P('pool', '配池：' + title + (r ? ' 就绪' : ' 失败（已跳过）'),
        { pool: key, phase: 'pool', state: r ? 'done' : 'fail' });
      return r;
    });
  };
  const [encRaw, forceRaw, itemRaw, questRaw] = await Promise.all([
    askPool('enc', '区域遭遇', monTbl + '\n【区域清单】' + mk.regionText() + '\n' +
      '请**按清单顺序逐个区域**过一遍，对着每个区域问："这里会发生什么遭遇？"——每个区域至少 1 场、至多 3 场，' +
      '每场 1~3 种怪、总数 1~8 只，与该区域的描写相称（水域出水中生物、废墟出不死生物、街巷出盗匪…）。' +
      '最后再按【剧本】目标给终局头目。只返回严格 JSON：' +
      '{ regionEncounters: [{ region, label, monsters: ["goblin"], count: 3, note }], boss: { monsters: ["..."], note } }。' +
      '⚠ monsters 是**怪物候选的 id 数组**（例如 "goblin"）；region 必须是【区域清单】里的名字。',
      d => d && typeof d === 'object' ? {
        list: (Array.isArray(d.regionEncounters) ? d.regionEncounters : []).slice(0, 200),   // gr129：区域多了，24 条会截断
        boss: (d.boss && Array.isArray(d.boss.monsters)) ? d.boss : null
      } : null),
    askPool('force', 'NPC 随从', monTbl + '\n【NPC 清单】' + npcTxt + '\n' +
      '请**按清单顺序逐个 NPC** 过一遍，对着每个人问："他/她身边该有什么、怕什么、被谁追杀？"' +
      '（护卫 / 手下 / 坐骑 / 宠物 / 召唤物 / 追杀的敌人 / 看守的怪物）。' +
      '只返回严格 JSON：{ npcForces: [{ npc, monsters: ["goblin"], note }] }。' +
      '⚠ monsters 是**怪物候选的 id 数组**；npc 必须是【NPC 清单】里的名字；确实没有的 NPC 可以不列。',
      d => (Array.isArray(d && d.npcForces) ? d.npcForces : []).slice(0, 200)),
    askPool('item', '物品建议', itemTbl + '\n【区域清单】' + mk.regionText() + '【NPC 清单】' + npcTxt + '\n' +
      '请**按顺序逐个区域、再逐个 NPC** 过一遍："这里该有什么东西？"' +
      '每个区域至少 2 件（按场景：市集出货、神殿有圣物、兵营有军械、荒野有战利品），' +
      '每个有铺子 / 随身家当 / 任务相关的 NPC 至少 1 件；消耗品（治疗药水）、卷轴、装备、战利品都要露面。' +
      '只返回严格 JSON：{ items: [{ region, item, use }], npcItems: [{ npc, item, use }] }。' +
      '⚠ item 是**物品候选的 id**（例如 "healing-potion"）——库外的东西不要写在这里（剧情道具另有要求）。',
      d => d && typeof d === 'object' ? {
        list: (Array.isArray(d.items) ? d.items : []).slice(0, 240),
        npc: (Array.isArray(d.npcItems) ? d.npcItems : []).slice(0, 160)
      } : null),
    askPool('quest', '剧情道具', '按【剧本】目标与世界书，列出**剧情道具**（钥匙 / 账册 / 信物 / 地图 / 纹章 / 密信…）：' +
      '只返回严格 JSON：{ questItems: [{ name, desc, region, holder }] }。3~8 条。' +
      '⚠ 剧情道具是"这个故事里独一无二的物品"，**物品候选表里没有它们是对的**——名字请自创（4~10 字，' +
      '带世界观味道），desc 一句话说清用途与来历；region/holder 说明它在哪、在谁手上。',
      d => (Array.isArray(d && d.questItems) ? d.questItems : []).slice(0, 10))
  ]);
  return { encRaw: encRaw, forceRaw: forceRaw, itemRaw: itemRaw, questRaw: questRaw };
}

/** 把四个配池请求的原始结果**合并进 `out`**（引用一律回本地库解析；落不上的丢进 `dropped` 并计数）。
    `out` 必须已经有 `entries/monsterPool/itemPool/questItemIdeas/npcForces/byRegion/regionList/dropped`。 */
function mergePools(out, mk, encRaw, forceRaw, itemRaw, questRaw) {
  const dropDedup = (arr, v) => { const s = String(v == null ? '' : v).trim(); if (s && arr.indexOf(s) < 0) arr.push(s); };
  const addMon = (dst, x) => {
    const m = (OD.resolveMonsterRef ? OD.resolveMonsterRef(x) : OD.findMonster(String(x == null ? '' : x).trim()));
    if (!m) { dropDedup(out.dropped.monsters, x); return null; }
    if (out.monsterPool.indexOf(m.id) < 0) out.monsterPool.push(m.id);
    if (dst && dst.indexOf(m.name) < 0) dst.push(m.name);
    return m;
  };
  const addItem = (dst, x) => {
    const it = (OD.resolveItemRef ? OD.resolveItemRef(x) : OD.findItemByName(String(x == null ? '' : x).trim()));
    if (!it) { dropDedup(out.dropped.items, x); return null; }
    if (out.itemPool.indexOf(it.id) < 0) out.itemPool.push(it.id);
    if (dst && dst.indexOf(it.name) < 0) dst.push(it.name);
    return it;
  };
  /* 按区域视图：**并入**阶段 A 已建好的区域块（NPC 就在里面），找不到就新开一块——
      这样预览里一行就是"这个区域的 NPC + 遭遇 + 怪物 + 物品"＝用户要的联动视图。 */
  const blockByRef = name => {
    const res = OD.resolveRegionRef(name, out.regionList);
    let b = res.id ? out.byRegion.find(x => x.id === res.id) : null;
    if (!b) {
      const key = String(name || '').trim() || '__other__';
      b = out.byRegion.find(x => x.id === key);
      if (!b) { b = { id: key, region: String(name || '（未指定区域）').trim(), source: 'llm', npcs: [] }; out.byRegion.push(b); }
    }
    b.monsters = b.monsters || []; b.items = b.items || []; b.encounters = b.encounters || [];
    return b;
  };

  ((encRaw && encRaw.list) || []).forEach(rc => {
    if (!rc) return;
    const agg = blockByRef(rc.region);
    if (rc.label) agg.encounters.push(String(rc.label).slice(0, 30));
    (rc.monsters || []).forEach(m => addMon(agg.monsters, m));
  });
  if (encRaw && encRaw.boss) encRaw.boss.monsters.forEach(m => addMon(null, m));
  ((forceRaw) || []).forEach(nf => {
    if (!nf || !nf.npc) return;
    const row = { npc: String(nf.npc).slice(0, 20), monsters: [], note: String(nf.note || '').slice(0, 60) };
    (nf.monsters || []).forEach(m => addMon(row.monsters, m));
    if (row.monsters.length) out.npcForces.push(row);
  });
  ((itemRaw && itemRaw.list) || []).forEach(x => {
    if (!x) return;
    addItem(blockByRef(x.region).items, x.item);
  });
  ((itemRaw && itemRaw.npc) || []).forEach(x => {
    if (!x || !x.npc) return;
    const row = out.npcForces.find(r => r.npc === x.npc) || { npc: String(x.npc).slice(0, 20), monsters: [], note: '', items: [] };
    if (!row.items) row.items = [];
    if (addItem(row.items, x.item) && out.npcForces.indexOf(row) < 0) out.npcForces.push(row);
  });
  (questRaw || []).forEach(q => {
    if (!q || !q.name) return;
    out.questItemIdeas.push({
      name: String(q.name).slice(0, 24), desc: String(q.desc || '').slice(0, 120),
      region: String(q.region || '').slice(0, 20), holder: String(q.holder || '').slice(0, 20)
    });
  });
  /* byRegion 在阶段 A 就建好了（含 NPC 与**空区域**）——这里只补各块的 monsters/items/encounters，
     不再重算（重算会把"空区域"丢掉，而空区域正是"一键补生成"的入口）。 */
  out.byRegion.forEach(b => { b.monsters = b.monsters || []; b.items = b.items || []; b.encounters = b.encounters || []; });
}

/* ---------------- 阶段 A：**逐段并发**认"地点 + 人物"（两条生成路的唯一一份） ----------------
   2026-09-26（`gr134`）用户口径：
     · 「整个 LLM 草稿生成过程，把 **8 章分 8 次 API 请求**，结束后将它们的内容**合并**再展示」
     · 「我**没看到异步同时进行** API 请求」+「界面也要显示一下 **8 章对应 API 是否完成**的提示」
   ⇒ 分**两趟**，两趟都并发：
     · **A1 地点**：每段一次请求；**收齐之后一次 `addRegions`** ——
       两遍 parent/from 解析才看得到"别的段定义的父区域"（边收边加会把后出现的父区域丢掉）；
     · **A2 人物**：每段一次请求；此时区域表**已经合并完整** ⇒ 后面章节的 NPC 也能挂到前面章节
       定义的地点（旧的串行版做不到：第 2 段只看得到第 1~2 段认出的地点）。
   ⚠ 并发时段间**看不到彼此的人名**（旧串行版靠 `seenN` 提示防重）⇒ 靠 `draftMaker.keep()` 按名去重兜底，
     重复的记进 `dropped.dup`（不静默）。
   `P(stage, msg, meta)`：`meta = { chunk(0 基), chunks, phase:'region'|'npc', state:'start'|'done'|'fail' }`
     —— 面板据此画"8 章 × 是否完成"的逐章清单。 */
async function runStageLoop(A, chunks, want, opts) {
  /* `A` = `{ P, ask, ctxOf, mk }`；⚠ **`ask` 必须收第 4 个参数**（本次请求的 system 上下文）——
     并发时不能再用"改一个共享 `ctx` 变量"那套：每段的【本段剧本原文】不一样，共用必然串味。 */
  const P = A.P, ask = A.ask, ctxOf = A.ctxOf, mk = A.mk;
  const o = opts || {};
  const kinds = (OD.REGION_KINDS || []).map(k => k.id);
  let stageAdded = 0;
  /* ---- A1 地点（并发；骨架够了就整趟跳过） ---- */
  if (o.needStage) {
    P('stage', '阶段 1/3：正在认**地点** —— ' + chunks.length + ' 段并发（每段一次请求）…');
    const raws = await Promise.all(chunks.map((ch, i) => {
      const seg = { i: ch.i, total: ch.total, text: ch.text, seenR: [], seenN: [] };
      const RA = regionStageAsk(want, kinds, seg);
      P('chunk', '第 ' + ch.i + '/' + ch.total + ' 段：地点请求已发出',
        { chunk: i, chunks: chunks.length, phase: 'region', state: 'start' });
      return Promise.resolve(ask(ctxOf(false, seg), '区域词条', RA.usr, RA.parse)).then(r => {
        P('chunk', '第 ' + ch.i + '/' + ch.total + ' 段：地点' + (r ? '认完' : '**失败**（已跳过）'),
          { chunk: i, chunks: chunks.length, phase: 'region', state: r ? 'done' : 'fail' });
        return r || [];
      });
    }));
    const all = [];
    raws.forEach(r => (r || []).forEach(x => { all.push(x); }));
    stageAdded = mk.addRegions(all);   // **一次合并**（两遍解析才看得到"别段定义的父区域"）
    P('stageDone', '地点合并完成：累计 ' + mk.regionList().length + ' 个区域（本次新加 ' + stageAdded + '）');
  }
  /* ---- A2 人物（并发；区域表此刻已完整） ---- */
  const regionN = Math.max(1, mk.regionList().length);
  const per = Math.max(1, Math.round(want.npcs / regionN));
  const segTarget = Math.max(4, Math.round(want.npcs / chunks.length) + per);
  const batches = await Promise.all(chunks.map((ch, i) => {
    const seg = { i: ch.i, total: ch.total, text: ch.text, regionText: mk.npcRegionText(), seenR: [], seenN: [] };
    const A2 = npcAsk(segTarget, seg, o.existingNpcNames || []);
    A2.usr = A2.usr.replace('total 目标 ≥ ' + segTarget + ' 人',
      '本段目标 ≥ ' + segTarget + ' 人（全书目标 ' + want.npcs + ' 人、区域 ' + regionN + ' 个 ⇒ 平均每区 ' + per + ' 人）');
    P('chunk', '第 ' + ch.i + '/' + ch.total + ' 段：人物请求已发出',
      { chunk: i, chunks: chunks.length, phase: 'npc', state: 'start' });
    return Promise.resolve(ask(ctxOf(true, seg), 'NPC 名单', A2.usr, A2.parse)).then(r => {
      P('chunk', '第 ' + ch.i + '/' + ch.total + ' 段：人物' + (r ? '认完（' + r.length + ' 人）' : '**失败**（已跳过）'),
        { chunk: i, chunks: chunks.length, phase: 'npc', state: r ? 'done' : 'fail' });
      return r || [];
    });
  }));
  batches.forEach(list => mk.addNpcs((list || []).filter(Boolean)));
  return { stageAdded: stageAdded, batches: batches };
}
/** 把各段的原始 NPC 数据摊平成一个"按名索引"的表（`merchant` 落库要用；并发下按段收集即可） */
function flattenNpcRaw(batches) {
  const out = {};
  (batches || []).forEach(list => (list || []).forEach(n => { if (n && n.name) out[n.name] = n; }));
  return out;
}
/* ⚠ 各生成器的进度回调 `P(stage, msg, meta)` 比原来多带一个 `meta`
   （`{ chunk(0 基), chunks, phase:'region'|'npc', state:'start'|'done'|'fail' }`）——
   面板据此画"逐章是否完成"的清单（`gr134` 用户：「界面也要显示一下 8 章对应 API 是否完成的提示」）。
   老调用方只接 `(stage, msg)` 也照常工作（多一个参数不影响）。 */

/* ---------------- LLM 辅助生成：世界书内容草稿（2026-09-24 用户第 4 项「预留接口」） ----------------
   设计口径（延续既有纪律，勿动摇）：
     · **只产草稿、绝不写库**——返回对象，由调用方（管理子页）预览后**用户点头**才合并进 worlds/；
     · **id 由系统分配**（LLM 只给名字/描述），与 campaignGen 的"LLM 不产数据只引用"同一条规矩；
     · **选，不要编**：怪物/物品**候选表（id|名称|…）直接注入提示词**，LLM 只负责从中挑
       —— 本项目"简介注入 + 引用取全量"的老规矩（与 `OD.queryMonsters`/`OD.queryItems` 同一思想）；
     · **两阶段**：阶段 A 先定"区域 + NPC"（= 检查清单），阶段 B 再按清单**逐区域、逐 NPC** 配
       遭遇 / 随从 / 物品 / 剧情道具 ⇒ 天然满足"按顺序、按区域、按 NPC 检查"；
     · 逐模块并发 + **单模块失败不拖垮整体**（与建团档案生成同一套骨架）；
     · 引用一律回本地库解析（`OD.findMonster` / `OD.findItemByName`），落不上的**丢弃并计数** `dropped`。
   消费点：`js/panel-book-admin.js` 的「🤖 LLM 生成草稿」按钮（无 API Key 时按钮不出现）。

   ⚠ 2026-09-24 用户实测反馈后的**第二版重做**（第一版为什么不行）：
     · 「物品池直接没有或只有治疗药水」：第一版让 LLM **自创中文名**再由系统按名匹配，而它给的多是**剧情道具**
       （瑞纳尔的纹章戒指 / 散塔林会账册 / 蜡烛巷仓库钥匙 / 龙之宝库线索地图）——那些本来就**不在物品库**里
       ⇒ 全军覆没进 dropped。第二版 ⇒ 库内物品**从候选表里选**；**剧情道具单独成池**
       （`questItemIdeas`，允许自创名、不查库，由建团的"任务物品"模块消费）。
     · 「怪物很少、没按场景判断」：第一版只报一个总数（8 只），LLM 就交几个通用怪。
       第二版 ⇒ 按区域逐场配遭遇 + 按 NPC 配随从/敌对 + 终局头目，**数量由场景决定，而不是由一个数字决定**。 */
OD.llmGenWorldbookDraft = async function (wb, script, opts, onProgress) {
  const P = (s, m, x) => { try { if (onProgress) onProgress(s, m || '', x); } catch (e) {} };
  if (!OD.llm.enabled() || !wb) { P('fail', '未配置 API Key'); return null; }
  const o = opts || {};
  const want = Object.assign({ npcs: 6, regions: 4 }, o.want || {});
  /* 2026-10-18：从书/剧本里抽检索意图（区域/人物的类型与环境词），供 draftCandidates 排序；
     没有 contentSearch 时退回纯 CR 带。 */
  const _seed = (OD.contentSearch && OD.contentSearch.seedOf) ? OD.contentSearch.seedOf(wb, script) : { types: [], env: [] };
  want.types = want.types || _seed.types; want.env = want.env || _seed.env;
  /* 源文本（面板按章切的 chunks / 单段）——用来抓"剧本点名出现的怪"。 */
  want.text = String(o.sourceText || '') + (Array.isArray(o.chunks) ? o.chunks.map(c => String(c && c.text || '')).join('\n') : '');
  const lv = o.level || 1;
  const entries = wb.entries || [];
  const B = OD.LEVEL_BANDS || {};
  /* ---- 候选表：让 LLM「选」而不是「编」（上限截断防 token 爆炸）——零件抽到 `draftCandidates`，
     剧本全量生成走**同一份**（2026-09-26 `gr131`：两条路各写一份就是"信息量对不上"的根因） ---- */
  const CAND = draftCandidates(lv, want);
  const monLines = CAND.monLines, itemLines = CAND.itemLines, crMin = CAND.crMin, crMax = CAND.crMax;

  /* ---- 区域骨架 ----
     ⚠ 2026-09-26（`gr128`）：`o.ensureStage` 时**骨架为空也先定舞台**（区域 + 父子 + 连线），
        所以「区域骨架」这段必须**在定舞台之后再算**——`ctxOf()` 是函数，每次请求现算（此时已含新区域）。
        用户口径：「LLM 生成剧本草稿每一次都是根据全量剧本来的，为啥需要一个修复按钮？」
        ⇒ **一次生成就给全**：区域/父子连线 → 人物（分区）→ 遭遇/怪物池/物品池/剧情道具。 */
  const roster = OD.regionRoster(script, wb);
  const mk = draftMaker('ai', entries, roster.list, lv);
  const ctxBase = [
    '【世界书】' + wb.name + '：' + (wb.description || ''),
    '【已有词条（id|名称|类型|摘要）】' + (entries.slice(0, 60).map(e =>
      e.id + '|' + e.name + '|' + (e.type || 'none') + '|' + String(e.content || '').slice(0, 60)).join('；') || '（暂无）'),
    script ? ('【剧本】' + script.name + '：' + (script.description || '') + '；目标：' + ((script.llm && script.llm.goal) || '')) : '',
    '【区域等级】Lv' + lv + '（遭遇敌人 CR ' + crMin + '~' + crMax + '）'
  ].filter(Boolean);
  const ctxOf = (skeletonMode, seg) => ctxBase.concat([
    (skeletonMode
      ? '【区域骨架（区域是剧本的舞台，这里只读——新 NPC 只能挂在下列**子区域**之一）】' + mk.npcRegionText()
      : '【区域骨架】此刻是空的：本段要**新建**区域（大区域 + 子区域 + 连线），先别管骨架。'),
    '【怪物候选（id|名称|CR|标签）——只能从这里选】' + monLines.join('；'),
    '【物品候选（id|名称|价格）——只能从这里选】' + itemLines.join('　'),
    '硬规则：**不要写数值**（等级/属性由系统管）；不要与【已有词条】重名；语气与世界观一致；' +
      '凡是要"怪物"或"库内物品"的地方，**必须从候选表里挑**（照抄 id 或名称），不要自己编名字；' +
      '**人物与地点必须来自原文**（名字用原文里的名字，别自己编）；**原文里出现的一个都不要漏**。',
    /* `gr129`：**分段投喂**——本段原文（整本模组 21 万字，单次装不下；一段一段认，才不会有"地区/人物凭空少一半"） */
    (seg && seg.text ? ('【本段剧本原文（第 ' + seg.i + '/' + seg.total + ' 段）】\n' + seg.text) : ''),
    (seg && seg.total > 1 && seg.seenR && seg.seenR.length
      ? '【已经认出来的区域（不要重复）】' + seg.seenR.slice(0, 120).join('、') : ''),
    (seg && seg.total > 1 && seg.seenN && seg.seenN.length
      ? '【已经认出来的人物（不要重复）】' + seg.seenN.slice(0, 160).join('、') : '')
  ]).filter(Boolean).join('\n');

  let ctx = ctxOf(true);
  /* `gr134`：`askC(sysCtx, …)` = **按本次请求传 system 上下文**；`ask(…)` = 沿用当前共享 `ctx`。
     分段的【本段剧本原文】必须走 `askC`——并发 8 段时改一个共享 `ctx` 必然串味（谁改的算谁的）。 */
  const askC = async (sysCtx, title, usr, parse) => {
    try {
      const text = await OD.llm.chat([{ role: 'system', content: sysCtx }, { role: 'user', content: usr }],
        { json: true, signal: o.signal, tag: title });   // 2026-09-28：tag = 本段进度标题（控制台一眼看出是哪一段）
      P(title, title + ' 就绪');
      return parse(OD.llm.extractJson(text));
    } catch (e) { P(title, title + ' 失败（已跳过）'); return null; }
  };
  const ask = (title, usr, parse) => askC(ctx, title, usr, parse);

  /* ---- 分段：`o.chunks`（面板按章打包喂进来）→ 没给就退回单段（`o.sourceText` / 空） ---- */
  const chunks = (Array.isArray(o.chunks) && o.chunks.length)
    ? o.chunks.map((c, i) => ({ i: i + 1, total: o.chunks.length, title: c.title || ('第 ' + (i + 1) + ' 段'),
        text: String(c.text || ''), chars: (c.text || '').length }))
    : [{ i: 1, total: 1, title: '全文', text: String(o.sourceText || ''), chars: String(o.sourceText || '').length }];
  const multi = chunks.length > 1;
  const totalChars = chunks.reduce((a, c) => a + c.chars, 0);
  P('chunks', multi ? ('原文 ' + chunks.length + ' 段 / ' + totalChars + ' 字——**逐段认地点与人物**（一段一次，不漏）')
    : (totalChars ? ('原文 ' + totalChars + ' 字（单段）') : '（没有源剧本文本——按冒险设定发挥）'));

  /* ---- 阶段 A：**逐段并发**（`gr134`）——先收齐全部地点再一次合并，再并发认人物 ---- */
  const WB_NEED_STAGE = (o.ensureStage !== false && roster.list.length < 2);
  /* 书里**已有**的人名：并发认人时**仍然可以**告诉模型（这份名单生成前就定好了，不依赖别的段）——
     能压掉相当一部分"又造一个同名人"的重复（重复的会被 `keep()` 丢进 `dropped.dup`，不静默）。 */
  const existNpcNames = entries.filter(e => e && e.type === 'npc' && e.name).map(e => e.name);
  const stageOut = await runStageLoop({ P: P, ask: askC, ctxOf: ctxOf, mk: mk }, chunks, want,
    { needStage: WB_NEED_STAGE, existingNpcNames: existNpcNames });
  const stageAdded = stageOut.stageAdded;
  if (!WB_NEED_STAGE) {
    P('stage', '阶段 1/3：已有区域 ' + roster.list.length + ' 个 —— **复用骨架**（本次不重认地点），直接认人物…');
  }
  if (o.signal && o.signal.aborted) return null;
  const asm = mk.finish();
  /* `merchant` 落到词条上（与 `extractScriptNpcs` 的口径一致）：各段原始数据摊平后按名标记 */
  const rawByName = flattenNpcRaw(stageOut.batches);
  asm.entries.forEach(e => {
    if (e.type !== 'npc') return;
    const r = rawByName[e.name];
    /* 2026-09-28 `gr166`：LLM 只说了 merchant:true 没给类型 ⇒ **按职业词表选货架**（兜底 trader） */
    if (r && r.merchant) e.npc.merchant = OD.merchantTypeOf({ role: e.npc.role }) || 'trader';
  });
  const out = {
    entries: asm.entries, monsterPool: seedUniversalPool([]), itemPool: [], questItemIdeas: [],
    byRegion: asm.byRegion, npcForces: [], unassigned: asm.unassigned,
    regionList: asm.regionList,
    /* `gr128`：这份草稿**一次生成给全**（区域 + 父子连线 + 人物 + 遭遇 + 池 + 剧情道具）。
       `regionsAdded` = 本次定舞台造出来的区域数（0 = 复用已有骨架）；`full` 标记"全量生成"。 */
    regionsAdded: stageAdded, full: true,
    needRegions: !asm.regionList.length,
    idPrefix: 'ai', level: lv, baseEntries: entries,   // idPrefix/level/baseEntries = 草稿态字段（"补生成"要用）
    dropped: { monsters: [], items: [], dup: asm.dup }
  };

  /* 检查清单 = 已有 NPC + 本轮新增 NPC */
  const npcList = [];
  entries.forEach(e => { if (e.type === 'npc') npcList.push(e.name); });
  out.entries.forEach(e => { if (e.type === 'npc') npcList.push(e.name); });
  const npcTxt = npcList.length ? npcList.join('、') : '（还没有具名 NPC）';

  /* ---- 阶段 B：按清单逐项配（4 模块并发） ----
     ⚠ 2026-09-26（`gr129`）**真机 bug**：这一段原来沿用**最后一段的 `ctx`**——里面带着该段 2.4 万字的原文
     与"已认出的人物"名单 ⇒ 系统提示词和候选表叠起来太大，**四个请求一起失败**，
     症状就是用户报的「**怪物池和物品池都是 0**」（区域/人物是前面几段的小请求，所以还在）。
     ⇒ 配池这一步**不需要原文**，用**精简上下文**（`ctxOf(true)` 不带 seg）。
     `gr131`：这四个请求与合并逻辑抽到 `poolAsks` / `mergePools`，剧本全量生成走**同一份**。 */
  ctx = ctxOf(true);
  const _pools = await poolAsks(P, ask, mk, npcTxt, monLines, itemLines);
  const encRaw = _pools.encRaw, forceRaw = _pools.forceRaw, itemRaw = _pools.itemRaw, questRaw = _pools.questRaw;

  /* ---- 组装 + 校验（引用回本地库） ----
     ⚠ `gr129`：模型常给「强盗×3」「地精（Goblin）」「治疗药水（2d4+2）」这类变体，
     精确匹配会把它们全丢掉（用户真机："它不选" ⇒ 池子 0）⇒ 走**松引用解析**（`OD.resolveMonsterRef`）。
     `gr131`：合并逻辑抽到 `mergePools`（剧本全量生成走**同一份**）⇒ 这里只调它。 */
  mergePools(out, mk, encRaw, forceRaw, itemRaw, questRaw);
  /* 2026-10-18：**源文本点名的怪 = 确定性预填**（不花 token）——
     模组写了什么怪，最终池里就必须有它；LLM 只负责补充/策展，不再负责"发现"。
     这也修了"候选表只有 14/63 覆盖 ⇒ 池子漏怪"的根因。 */
  if (OD.contentSearch && want.text) {
    try {
      OD.contentSearch.mentionedMonsters(want.text, 300).forEach(function (m) {
        if (out.monsterPool.indexOf(m.id) < 0) out.monsterPool.push(m.id);
      });
    } catch (e) { /* 预填失败不拖垮草稿 */ }
  }
  if (o.signal && o.signal.aborted) return null;   // 用户点了 ✕ / 关掉弹层：中断在途请求后**不弹预览**
  if (out.needRegions) P('warn', '⚠ 没有任何区域词条：NPC 全部落在"未归属"——建议先到「管理剧本」生成区域草稿');

  P('done', '草稿（全量）：区域 +' + stageAdded + ' · 词条 ' + out.entries.length + '（NPC ' + out.entries.filter(e => e.type === 'npc').length +
    '）· 怪物 ' + out.monsterPool.length + ' · 物品 ' + out.itemPool.length +
    ' · 剧情道具 ' + out.questItemIdeas.length + (out.unassigned.length ? ' · ⚠ 未归属 ' + out.unassigned.length : ''));
  return out;
};

/* ---------------- LLM 辅助生成：**剧本**草稿（区域 + NPC）（2026-09-24 用户要求） ----------------
   用户原话：「建议剧本方面，也加入 LLM 生成草稿功能，**主要是 NPC 的构建**」+
   「NPC 和区域构建应该产生联动」+「世界书不是也有区域？要不把区域移动到剧本这边生成？」
   ⇒ 口径（**推翻 2026-08-26 的「剧本不 LLM 生成」**，但保留"只出草稿、采纳才写库"这条纪律）：
     · **区域归剧本**（舞台）：剧本区域不足 2 个时先生成区域，写进 `script.llm.entries`（草稿）；
       世界书里已有的区域仍参与骨架（合并层），只是不再新增；
     · **顺序 = 区域（骨架）→ NPC（按区域配额逐个区域铺）** ⇒ 这就是"NPC 与区域联动"；
     · NPC **强制归属**（三级解析回填 + 未归属显式列出）；
     · 顺手把剧本的**空字段**填上（`goal`）——**只填空的，不覆盖用户写的**。
   消费点：`js/panel-book-admin.js` 剧本详情的「🤖 LLM 生成剧本草稿」。 */
OD.llmGenScriptDraft = async function (script, wb, opts, onProgress) {
  const P = (s, m, x) => { try { if (onProgress) onProgress(s, m || '', x); } catch (e) {} };
  if (!OD.llm.enabled() || !script) { P('fail', '未配置 API Key'); return null; }
  const o = opts || {};
  /* ⚠ 2026-09-26（`gr131`）**用户真机三条的根因都在这条路上**：
     ① 这条路原来**只有"区域 + NPC"**——`monsterPool/itemPool/questItemIdeas` 是**硬编码空数组**，
        4 个配池请求根本没发过；而 `gr128` 把它的按钮名改成了与世界书那条**完全相同**的
        「🤖 LLM 全量生成（区域 → 人物 → 池 → 道具）」⇒ 用户看到的信息量直接少一个量级；
     ② `want.npcs` 没人传 ⇒ `target = min(80, max(8, 区域数×2))`，7 个区域**只问 14 个人**，
        而且 parse 用 `.slice(0, target)` **硬截断**（模型多给的一个都留不下）；
     ③ 源文本走**单块截断**（`buildSourceBlock`，30,000 字上限）而不是按章分段
        ⇒ 5 章的模组只送进去前 2 章（`gr129` 修好的分段投喂只接在世界书那条路上）。
     ⇒ 现在与世界书全量生成**同一套零件**：逐段认地点+人物 → 精简上下文配遭遇/随从/物品/剧情道具。 */
  const want = Object.assign({ regions: 36, npcs: 120 }, o.want || {});
  const _seed = (OD.contentSearch && OD.contentSearch.seedOf) ? OD.contentSearch.seedOf(wb, script) : { types: [], env: [] };
  want.types = want.types || _seed.types; want.env = want.env || _seed.env;
  want.text = String(o.sourceText || '') + (Array.isArray(o.chunks) ? o.chunks.map(c => String(c && c.text || '')).join('\n') : '');
  const lv = o.level || OD.scriptLevel(script) || 1;
  const B = OD.LEVEL_BANDS || {};
  const scriptEntries = (script.llm && script.llm.entries) || [];
  const wbEntries = (wb && wb.entries) || [];
  const existing = scriptEntries.concat(wbEntries);
  const roster = OD.regionRoster(script, wb);
  const mk = draftMaker('sc', existing, roster.list, lv);
  // 已有 NPC 名单（提示词里用来防重名；2026-09-24：也用来告诉模型"哪些区域其实已经有人"）
  const existingNpcNames = existing.filter(e => e && e.type === 'npc' && e.name).map(e => e.name);
  const CAND = draftCandidates(lv, want);
  const monLines = CAND.monLines, itemLines = CAND.itemLines, crMin = CAND.crMin, crMax = CAND.crMax;

  const ctxBase = [
    '【剧本】' + script.name + '：' + (script.description || '') + '；目标：' + ((script.llm && script.llm.goal) || '（未写）'),
    wb ? ('【世界书】' + wb.name + '：' + (wb.description || '') + '；可用设定词条：' +
      wbEntries.slice(0, 40).map(e => e.name).join('、')) : '【世界书】未关联（可按剧本自身设定发挥）',
    '【区域等级】Lv' + lv + '（' + (B.crMin ? ('遭遇敌人 CR ' + crMin + '~' + crMax) : '遭遇强度按等级') + '）',
    '【已有词条（id|名称|类型）】' + (existing.slice(0, 60).map(e => e.id + '|' + e.name + '|' + (e.type || 'none')).join('；') || '（暂无）'),
    '【怪物候选（id|名称|CR|标签）——只能从这里选】' + monLines.join('；'),
    '【物品候选（id|名称|价格）——只能从这里选】' + itemLines.join('　'),
    '硬规则：**不要写 id、不要写数值**（系统分配）；不要与【已有词条】重名；语气与世界观一致；' +
      '凡是要"怪物"或"库内物品"的地方，**必须从候选表里挑**（照抄 id 或名称），不要自己编名字；' +
      '**若给了【剧本原文】，人物与地点必须来自原文**（名字用原文里的名字，别自己编）；**原文里出现的一个都不要漏**。'
  ].filter(Boolean);
  /* ⚠ 每次请求**现算**（不要缓存成常量串）：区域骨架是随生成逐步长大的，写死就不是"本轮刚生成的区域"了 */
  const ctxOf = (skeletonMode, seg) => ctxBase.concat([
    (skeletonMode
      ? ('【已有区域骨架（新 NPC 只能挂在下列**子区域**之一）】' + mk.npcRegionText())
      : '【区域骨架】此刻是空的：本段要**新建**区域（大区域 + 子区域 + 连线），先别管骨架。'),
    (seg && seg.text ? ('【本段剧本原文（第 ' + seg.i + '/' + seg.total + ' 段）】\n' + seg.text) : ''),
    (seg && seg.total > 1 && seg.seenR && seg.seenR.length
      ? '【已经认出来的区域（不要重复）】' + seg.seenR.slice(0, 120).join('、') : ''),
    (seg && seg.total > 1 && seg.seenN && seg.seenN.length
      ? '【已经认出来的人物（不要重复）】' + seg.seenN.slice(0, 160).join('、') : '')
  ]).filter(Boolean).join('\n');

  let ctx = ctxOf(true);
  /* `gr134`：`askC(sysCtx, …)` = **按本次请求传 system 上下文**；`ask(…)` = 沿用当前共享 `ctx`。
     分段的【本段剧本原文】必须走 `askC`——并发 8 段时改一个共享 `ctx` 必然串味（谁改的算谁的）。 */
  const askC = async (sysCtx, title, usr, parse) => {
    try {
      const text = await OD.llm.chat([{ role: 'system', content: sysCtx }, { role: 'user', content: usr }],
        { json: true, signal: o.signal, tag: title });   // 2026-09-28：tag = 本段进度标题（控制台一眼看出是哪一段）
      P(title, title + ' 就绪');
      return parse(OD.llm.extractJson(text));
    } catch (e) { P(title, title + ' 失败（已跳过）'); return null; }
  };
  const ask = (title, usr, parse) => askC(ctx, title, usr, parse);

  /* ---- 分段：`o.chunks`（面板**按章打包**喂进来）→ 没给就退回单段（`o.sourceText` / 空） ---- */
  const chunks = (Array.isArray(o.chunks) && o.chunks.length)
    ? o.chunks.map((c, i) => ({ i: i + 1, total: o.chunks.length, title: c.title || ('第 ' + (i + 1) + ' 段'),
        text: String(c.text || ''), chars: (c.text || '').length }))
    : [{ i: 1, total: 1, title: '全文', text: String(o.sourceText || ''), chars: String(o.sourceText || '').length }];
  const multi = chunks.length > 1;
  const totalChars = chunks.reduce((a, c) => a + c.chars, 0);
  P('chunks', multi ? ('原文 ' + chunks.length + ' 段 / ' + totalChars + ' 字——**逐段认地点与人物**（一段一次，不漏）')
    : (totalChars ? ('原文 ' + totalChars + ' 字（单段）') : '（没有源剧本文本——按冒险设定发挥）'));

  /* ---- 阶段 A：**逐段并发**（`gr134`，与世界书那条路共用 `runStageLoop`）----
     A1 地点：每段一次请求（并发）→ **收齐后一次合并**（两遍解析才认得出别段定义的父区域）；
     A2 人物：每段一次请求（并发；此时区域表已完整）。
     ⚠ 「骨架够了就跳过定舞台」是既有契约（`llm-layer` 有用例锁）：书里已有 ≥2 个区域时本次**不重认地点**。 */
  /* 2026-09-30 `gr189`（C3 区域棘轮）：旋钮收口到 `OD.shouldDetectStage`（唯一真源 = `OD.REGION_RATCHET_MIN`），
     与游玩期 `nwCreateRegion` 的棘轮共用同一个数——两处各写一份必然漂（`gr157` 的教训）。 */
  const SC_NEED_STAGE = OD.shouldDetectStage(roster.list.length);
  const stageOut = await runStageLoop({ P: P, ask: askC, ctxOf: ctxOf, mk: mk }, chunks, want,
    { needStage: SC_NEED_STAGE, existingNpcNames: existingNpcNames });
  const stageAdded = stageOut.stageAdded;
  if (!SC_NEED_STAGE) {
    P('stage', '阶段 1/3：已有区域 ' + roster.list.length + ' 个 —— **复用骨架**（本次不重认地点），直接认人物…');
  }
  if (o.signal && o.signal.aborted) return null;
  const asm = mk.finish();

  /* ---- 阶段 C（纯系统，不调 LLM）：merchant 落到词条上（与 extractScriptNpcs 的口径一致） ---- */
  const rawByName = flattenNpcRaw(stageOut.batches);
  asm.entries.forEach(e => {
    if (e.type !== 'npc') return;
    const r = rawByName[e.name];
    /* 2026-09-28 `gr166`：同上——LLM 只说 merchant:true 时按职业词表选货架（兜底 trader） */
    if (r && r.merchant) e.npc.merchant = OD.merchantTypeOf({ role: e.npc.role }) || 'trader';
  });

  const out = {
    entries: asm.entries, monsterPool: seedUniversalPool([]), itemPool: [], questItemIdeas: [], npcForces: [],
    byRegion: asm.byRegion, unassigned: asm.unassigned, regionList: asm.regionList,
    /* `regionsAdded` = **本次真的新加**的区域数（复用时为 0 —— 预览据此分辨"新定舞台"还是"复用骨架"）；
       `full` = 这条路也是"一次给全"（与世界书那条同构） */
    regionsAdded: stageAdded, full: true, needRegions: !asm.regionList.length,
    idPrefix: 'sc', level: lv, baseEntries: scriptEntries, fill: {},
    dropped: { monsters: [], items: [], dup: asm.dup }
  };
  /* 检查清单 = 已有 NPC + 本轮新增 NPC（配池的提示词要按它逐个过） */
  const npcList = [];
  existing.forEach(e => { if (e.type === 'npc') npcList.push(e.name); });
  out.entries.forEach(e => { if (e.type === 'npc') npcList.push(e.name); });
  const npcTxt = npcList.length ? npcList.join('、') : '（还没有具名 NPC）';

  /* ---- 阶段 B：配池（遭遇 / 随从 / 物品 / 剧情道具）——与世界书那条路**同一份**零件 ----
     ⚠ 用**精简上下文**（`ctxOf(true)` 不带 seg）：配池不需要原文，否则四个请求一起撑爆
     （`gr129` 的真机 bug，症状就是"怪物池和物品池都是 0"）。 */
  ctx = ctxOf(true);
  const _pools = await poolAsks(P, ask, mk, npcTxt, monLines, itemLines);

  /* ---- 组装 + 校验（引用回本地库）：同样走共用零件（松引用解析在里面） ---- */
  mergePools(out, mk, _pools.encRaw, _pools.forceRaw, _pools.itemRaw, _pools.questRaw);
  /* 2026-10-18：**源文本点名的怪 = 确定性预填**（不花 token）——
     模组写了什么怪，最终池里就必须有它；LLM 只负责补充/策展，不再负责"发现"。
     这也修了"候选表只有 14/63 覆盖 ⇒ 池子漏怪"的根因。 */
  if (OD.contentSearch && want.text) {
    try {
      OD.contentSearch.mentionedMonsters(want.text, 300).forEach(function (m) {
        if (out.monsterPool.indexOf(m.id) < 0) out.monsterPool.push(m.id);
      });
    } catch (e) { /* 预填失败不拖垮草稿 */ }
  }

  /* 顺手补空字段（**只填空的**，不覆盖用户写的）——剧本草稿的价值不只是 NPC */
  if (!String((script.llm && script.llm.goal) || '').trim()) {
    const g = await ask('剧本目标', '一句话写出这个剧本的**主线目标**（玩家要达成什么、对抗谁）。' +
      '只返回严格 JSON：{ goal: "..." }（≤40 字）。', d => (d && d.goal) ? String(d.goal).slice(0, 40) : null);
    if (g) out.fill.goal = g;
  }
  if (o.signal && o.signal.aborted) return null;   // 中断即不弹预览
  if (out.needRegions) P('warn', '⚠ 没有任何区域词条：NPC 全部落在"未归属"——区域是"这趟冒险的舞台"，得先把它认出来');
  P('done', '草稿（全量）：区域 +' + stageAdded + ' · 词条 ' + out.entries.length +
    '（NPC ' + out.entries.filter(e => e.type === 'npc').length + '）· 怪物 ' + out.monsterPool.length +
    ' · 物品 ' + out.itemPool.length + ' · 剧情道具 ' + out.questItemIdeas.length +
    (out.unassigned.length ? ' · ⚠ 未归属 ' + out.unassigned.length : '') + ' · 重名丢弃 ' + asm.dup.length);
  return out;
};

/* ---------------- 空区域一键补生成（NPC ↔ 区域联动的闭环） ----------------
   用户拍板的第 5 条：某区域一个 NPC 都没有时，**只给这个区域**补 N 个人（小请求、不重跑全局）。
   ⚠ 仍然**只改草稿**（`draft` 就地更新），采纳才写库；复用 `draftMaker`（id 分配/重名/归属回填），
   所以补出来的人与一次性生成的人**完全同构**（不会出现"补的人没有 region"这种半成品）。 */
OD.llmDraftAddRegionNpcs = async function (draft, regionId, n, onProgress, signal, ctx) {
  const P = (s, m, x) => { try { if (onProgress) onProgress(s, m || '', x); } catch (e) {} };
  if (!OD.llm.enabled() || !draft) { P('fail', '未配置 API Key'); return null; }
  /* 2026-10-19 用户：「大区域不单独停留，默认落入一个子区域」⇒ 大区域不挂 NPC。
     点到**大区域**时，补人生成的实际目标是它的**默认抵达子区域**（与全景/游戏同一口径）。
     层级从 `regionList` + 区域词条两处取：草稿的 regionList 可能只有 id/name（没有 parent/arrival）。 */
  const rl = [];
  /* ⚠ `regionList` 可能只有 id/name（没有 parent/arrival）⇒ 同一个区域后面又从词条来一份**带层级**的，
     必须**补字段**而不是跳过（否则 `npcHomeRegion` 看不到父子关系、大区域解析不出来）。 */
  const pushR = r => {
    if (!r || !r.id) return;
    const ex = rl.find(x => x.id === r.id);
    if (ex) {
      if (!ex.name && r.name) ex.name = r.name;
      if (!ex.parent && r.parent) ex.parent = r.parent;
      if (!ex.arrival && r.arrival) ex.arrival = true;
      if (!ex.defaultChild && r.defaultChild) ex.defaultChild = r.defaultChild;
      return;
    }
    rl.push(Object.assign({}, r));
  };
  (draft.regionList || []).forEach(pushR);
  (draft.baseEntries || []).concat(draft.entries || []).forEach(e => {
    if (!e || e.type !== 'region' || !e.id) return;
    const rr = e.region || {};
    pushR({ id: e.id, name: e.name, kind: rr.kind || '', parent: rr.parent || '',
      arrival: !!rr.arrival, defaultChild: rr.defaultChild || '' });
  });
  const targetId = (OD.npcHomeRegion ? OD.npcHomeRegion(regionId, rl) : regionId) || regionId;
  const region = rl.find(r => r.id === targetId) || (draft.regionList || []).find(r => r.id === regionId);
  if (!region) { P('fail', '找不到该区域'); return null; }
  const cnt = Math.max(1, Math.min(6, n || 2));
  /* 2026-09-24 用户反馈「补充 NPC 会出戏、不符合世界观」⇒ **给足上下文**（原来只有一个区域名，
     模型只能凭空造，当然会飘）。上下文由调用方（面板）从剧本/世界书里抽：世界观/目标/文风/区域描述/
     已有 NPC 名单/已用组织。这里只负责拼提示词，不自己查库（保持 llm 层纯请求层）。 */
  const C = ctx || {};
  const regionLine = '【本区域】' + region.name + (C.regionKind ? '（' + C.regionKind + '）' : '') +
    (C.regionDesc ? '：' + C.regionDesc : '');
  /* 2026-10-02 用户第 6 项（真机：「补 NPC 的 API 请求是不是有上限？而且有时候补不到人」）——
     先回答"有没有上限"：**没有"每个区域最多几个"的限制**，唯一上限是**单次请求 1~6 个**
     （面板随机 2~6，想多补就多按几次；见上面 cnt）。
     但这里原来是 `C.existing.slice(0, 40)` ——**已有名单硬砍到 40 个**：书一厚（深水城 92 人）模型就看不到
     剩下的名字 ⇒ 补出来大量重名，而 `mk2.addNpcs` 会按名字去重 ⇒ 用户看到的就是"点了却补不到人
     （提示：模型给的名字都已存在，未新增）"。现在改成：**本区域已有的人全给** +
     其他区域的名字按**字符预算**尽量给全（不再按人数砍），并且分组写清楚。 */
  const exList = (C.existing || []).map(x => (typeof x === 'string') ? { name: x, region: '' } : (x || {}))
    .filter(x => x && x.name);
  /* ⚠ 2026-10-19 修：`C.existing[].region` 是**区域 id**（面板 fillCtx 传的就是 id），而这里原来只跟
     `region.name` 比 ⇒ "本区域已有"永远为空、本区的人还被列进"其他区域" ⇒ 模型不知道本区有谁，
     经常补出重名（`keep()` 全部去重 ⇒ 用户体感"补不到人"）。现在 id / 名字都认。 */
  const isHere = x => !!(x.region && (x.region === region.id || x.region === region.name));
  const hereNames = exList.filter(isHere).map(x => x.name);
  const otherAll = exList.filter(x => !isHere(x)).map(x => x.name);
  let otherTxt = '', otherUsed = 0;
  for (const nm of otherAll) { if (otherUsed + nm.length > 900) break; otherTxt += (otherTxt ? '、' : '') + nm; otherUsed += nm.length + 1; }
  const sys = [
    '你是一位资深 TRPG 编剧，正在为一个**已经定稿的冒险**补写某个区域的**常驻配角**（活人，不是怪物）。',
    C.worldview ? '【世界观】' + C.worldview : '',
    C.goal ? '【冒险目标】' + C.goal : '',
    C.style ? '【文风与基调】' + C.style : '',
    hereNames.length ? '【本区域已有的常驻角色（**严禁重名**，也不要换个说法写同一个人）】' + hereNames.join('、') : '',
    otherTxt ? '【全书其他区域已有的人（**同样严禁重名**）】' + otherTxt +
      (otherTxt.length < otherAll.join('、').length ? ' …（全书共 ' + otherAll.length + ' 人，别去猜没列出来的名字）' : '') : '',
    (C.factions && C.factions.length) ? '【书中已出现的组织（faction 优先从这里选，否则写"中立"）】' + C.factions.join('、') : ''
  ].filter(Boolean).join('\n');
  try {
    const text = await OD.llm.chat([
      { role: 'system', content: sys },
      { role: 'user', content: regionLine + '\n请补 ' + cnt + ' 个**具名 NPC**（生活在这个区域的常驻角色）。要求：\n' +
        '① 人名与身份**必须贴合上面的世界观**（用该世界的人名风格与职业，不要现代/异世界元素，不要网络梗）；\n' +
        '② ' + cnt + ' 个人彼此**身份要有差异**（不同行业/年龄/立场，别都是"卫兵"或都是"商人"）；\n' +
        '③ 他们生活在这个区域，最好与区域特征/冒险目标有**一点具体关联**（谁的地盘、靠什么吃饭、在等什么）；\n' +
        '④ role 一句话身份；content 60~120 字（外貌/性格/动机，写出可被玩家利用的钩子）；faction 见上。\n' +
        '只返回严格 JSON：{ npcs: [{ name, role, content, faction }] }。不要写怪物、不要写 id、不要写 region。' }
    ], { json: true, signal: signal, tag: '补 NPC·' + ((region && region.name) || regionId) });   // 2026-09-28：标出补的是哪个区域
    if (signal && signal.aborted) return null;
    /* 2026-10-02 用户第 6 项：模型偶尔不按 { npcs: [...] } 给（换键名 / 直接给数组）——
       原来一律判为"模型没给出可用 NPC"（用户体感就是"有时候补不到人"）。这里宽容收几种常见形状。 */
    const raw = OD.llm.extractJson(text);
    const rawArr = Array.isArray(raw) ? raw
      : (raw && (raw.npcs || raw.NPCs || raw.npc || raw.list || raw.characters || raw.data)) || null;
    const list = Array.isArray(rawArr) ? rawArr.slice(0, cnt).filter(x => x && x.name)
      .map(x => ({ name: String(x.name).slice(0, 20), role: String(x.role || '').slice(0, 30),
        content: String(x.content || '').slice(0, 300), region: region.name,
        faction: String(x.faction || '').slice(0, 16) })) : [];
    if (!list.length) { P('fail', '模型没给出可用 NPC'); return null; }
    const mk2 = draftMaker(draft.idPrefix || 'ai',
      (draft.baseEntries || []).concat(draft.entries || []), rl, draft.level || 1);
    const added = mk2.addNpcs(list);
    const asm = mk2.finish();
    /* 并入原草稿：entries **追加**（唯一权威），按区域视图**重新派生**。
       ⚠ 修 2026-09-24 真机 bug：原来是 `byRegion = asm.byRegion.map(b => Object.assign({}, old, { npcs: b.npcs }))`
       ——`asm.byRegion` 给每个区域都建块（npcs 空）⇒ **把其它区域的 NPC 名单覆盖成空**（预览里"全消失了"）。
       现在 `OD.draftByRegion` 从 entries 现算，谁在哪个区域只认 `npc.region`。 */
    draft.entries = (draft.entries || []).concat(asm.entries);
    const view = OD.draftByRegion(draft);
    asm.byRegion.forEach(b => { if (b.guessed) { const t = view.byRegion.find(x => x.id === b.id); if (t) t.guessed = true; } });
    draft.byRegion = view.byRegion;
    draft.unassigned = view.unassigned;   // 同样派生（原来 concat 会**重复累积**未归属名单）
    draft.byRegion.forEach(b => { if (!b.monsters) b.monsters = []; if (!b.items) b.items = []; if (!b.encounters) b.encounters = []; });
    draft.regionList = asm.regionList;
    // 提示按**实际新增**数报（模型偶尔给出已存在的名字，`keep()` 会去重 ⇒ 说"补了 N 个"其实是 0 个）
    const addedN = asm.entries.length;
    P('done', addedN ? ('已补 ' + addedN + ' 个 NPC 到「' + region.name + '」' + (added ? '（另有 ' + added + ' 个未归属）' : ''))
      : ('模型给的 ' + list.length + ' 个名字都已存在，未新增（可再点一次换个结果）'));
    return list;
  } catch (e) { P('fail', '补生成失败（已跳过）'); return null; }
};

/* ---------------- 冒险描述（自定义开场）草稿：2026-09-24 用户第 8 项 ----------------
   用户原话：「加一个 LLM 根据当前**剧本最开头部分**生成**冒险描述**的功能」。
   输入 = 书的开头（世界观/开场/目标/文风/结束条件）+ 区域清单 + 章节摘要 + 已有名字（防幻觉）；
   输出 = 100~200 字的"引子"：在哪、什么气氛、眼前正在发生什么、一条立刻抓住玩家的钩子。
   ⚠ 只**返回文本**，写不写库由面板决定（与两份草稿同一个纪律）。 */
OD.llmGenBrief = async function (book, opts, onProgress) {
  const o = opts || {};
  const P = (s, m, x) => { try { if (onProgress) onProgress(s, m || '', x); } catch (e) {} };
  if (!OD.llm.enabled()) { P('fail', '未配置 API Key'); return null; }
  if (!book) { P('fail', '没有选中书'); return null; }
  const adv = OD.adventureOf(book);
  const sc = OD.scriptOfBook(book);
  const regions = OD.extractScriptRegions(sc, book).map(r => r.name + (r.kind ? '（' + r.kind + '）' : ''));
  const chapters = (book.chapters || []).map(c => '第' + c.index + '章 ' + (c.title || '') + (c.goal ? '：' + String(c.goal).slice(0, 60) : ''));
  const names = (book.entries || []).filter(e => e && e.name).slice(0, 40).map(e => e.name);
  const sceneStyle = (OD.promptOf && OD.promptOf('去AI味-场景')) || '';
  const sys = [
    '你是资深 TRPG 编剧。任务：为这趟冒险写一段**开场引子（冒险描述）**——开团时读给玩家、给 DM 定调。',
    adv.worldview ? '【世界观】' + String(adv.worldview).slice(0, 500) : '',
    adv.opening ? '【开场背景】' + String(adv.opening).slice(0, 400) : '',
    adv.goal ? '【冒险目标】' + String(adv.goal).slice(0, 300) : '',
    adv.style ? '【文风与基调】' + String(adv.style).slice(0, 200) : '',
    adv.endCondition ? '【结束条件】' + String(adv.endCondition).slice(0, 150) : '',
    regions.length ? '【舞台（区域，按顺序）】' + regions.slice(0, 30).join('、') : '',
    chapters.length ? '【章节】' + chapters.join('；') : '',
    names.length ? '【书中已有的名字（可顺带提到，别编造新专名）】' + names.join('、') : ''
  ].filter(Boolean).concat(sceneStyle ? ['【场景文风（只约束 opening/brief 这类叙事，不约束世界观/目标）】\n' + sceneStyle] : []).join('\n');
  try {
    const text = await OD.llm.chat([
      { role: 'system', content: sys },
      { role: 'user', content: '请写 **100~200 字**的冒险描述（中文）。要求：\n' +
        '① 用**第二人称"你们"**，像开团时念给玩家听；\n' +
        '② 交代：在哪（起始地点）、什么气氛、**眼前正在发生什么**（有动作、有画面，不要静态介绍）；\n' +
        '③ 结尾留一条**能立刻抓住玩家的钩子**（一件刚发生的事 / 一个找上门的人），但**不要剧透真相**；\n' +
        '④ 不写数值、不写规则、不写"你可以选择…"这类游戏菜单口吻。\n' +
        '只返回严格 JSON：{ "brief": "……" }' }
    ], { json: true, signal: o.signal, profile: 'prose', temperature: 0.8,
      tag: '开场白·根据剧本开头生成' });
    if (o.signal && o.signal.aborted) return null;
    const raw = OD.llm.extractJson(text);
    const brief = String((raw && (raw.brief || raw.text || raw.content)) || '').trim();
    if (!brief) { P('fail', '模型没给出可用内容'); return null; }
    P('done', '已生成冒险描述（' + brief.length + ' 字）——确认后点「保存到书」');
    return brief.slice(0, 600);
  } catch (e) { P('fail', '生成失败（已跳过）'); return null; }
};

/* ---------------- 冒险设定（世界观/开场/开场白/目标/结束条件/文风）整份草稿：2026-09-26 用户第 1 项 ----------------
   用户原话：「冒险设定部分，经过游玩后发现**只有开场白**给了 LLM 生成草稿……现在发现**整个冒险设定**可能都
   需要有 LLM 生成草稿功能，当前，前提是必须该冒险书的**源剧本文本不为空且至少有一章 + 该章 200 字以上**才可以生成」。
   ⇒ 面板侧先把关（`OD.srcPanel.statsFor`），本函数再按**整本源文本**生成 6 个字段。
   ⚠ 投喂口径：整本模组 20 万字塞不进一次请求，而"冒险设定"要的是**全局**（开头的基调 + 结局的落点），
     所以取**每章各一段**（头部均衡采样、超预算截到均额）——一次请求覆盖全书，既不丢后段也不爆上下文。
   ⚠ 只**返回对象**，写不写库由面板决定（与两份草稿同一个纪律）。 */
OD.llmGenAdventure = async function (book, opts, onProgress) {
  const o = opts || {};
  const P = (s, m, x) => { try { if (onProgress) onProgress(s, m || '', x); } catch (e) {} };
  if (!OD.llm.enabled()) { P('fail', '未配置 API Key'); return null; }
  if (!book) { P('fail', '没有选中书'); return null; }
  const chunks = (o.chunks || []).filter(c => c && String(c.text || '').trim());
  const flat = String(o.sourceText || '').trim();
  const budget = Math.max(4000, Math.min(60000, o.budget || 30000));
  /* 每章均额采样：`budget / 章数`，下限 1200 字（章太多时靠总额收敛，不会每章都只给一行） */
  const per = chunks.length ? Math.max(1200, Math.floor(budget / chunks.length)) : budget;
  const parts = [];
  let used = 0;
  chunks.forEach(c => {
    const t = String(c.text || '');
    const take = Math.min(t.length, per, Math.max(0, budget - used));
    if (take <= 0) return;
    parts.push('【' + (c.title || c.id || '章节') + '】' + t.slice(0, take) + (take < t.length ? '…（本章其余 ' + (t.length - take) + ' 字略）' : ''));
    used += take;
  });
  const srcText = parts.length ? parts.join('\n\n') : flat.slice(0, budget);
  if (!srcText.trim()) { P('fail', '这本书没有可用的源剧本文本'); return null; }
  const adv = OD.adventureOf(book);
  const sc = OD.scriptOfBook(book);
  const regions = OD.extractScriptRegions(sc, book).map(r => r.name);
  const chapters = (book.chapters || []).map(c => '第' + c.index + '章 ' + (c.title || ''));
  const names = (book.entries || []).filter(e => e && e.name).slice(0, 60).map(e => e.name);
  const sceneStyle2 = (OD.promptOf && OD.promptOf('去AI味-场景')) || '';
  const sys = [
    '你是资深 DND 5e 冒险模组编辑。任务：读下面这份**模组原文**，为它写出一套完整的「冒险设定」——',
    '这套设定会直接注入 DM 的系统提示词（建团时），所以要**准确、可用、不剧透给玩家的口吻**。',
    '【模组原文（按章采样）】\n' + srcText,
    chapters.length ? '【章节】' + chapters.join('；') : '',
    regions.length ? '【地点（已经拆成区域）】' + regions.slice(0, 40).join('、') : '',
    names.length ? '【书中已有的名字（照用，别改动译名、别编新专名）】' + names.join('、') : '',
    adv.worldview || adv.goal ? '【作者已经写过一部分（保留其事实与译名，可以润色扩写）】' +
      [adv.worldview ? '世界观：' + adv.worldview : '', adv.goal ? '目标：' + adv.goal : '',
        adv.endCondition ? '结束条件：' + adv.endCondition : ''].filter(Boolean).join('；') : ''
  ].filter(Boolean).concat(sceneStyle2 ? ['【场景文风（只约束 opening/openingLine，不约束 worldview/goal）】\n' + sceneStyle2] : []).join('\n');
  try {
    const text = await OD.llm.chat([
      { role: 'system', content: sys },
      /* 2026-09-26 用户第 1 项：**不再生成"文风"**（那一格已从冒险设定删掉）——
         DM 文风由 `prompts/跑团文风提示词.txt` 单点管，别在这里再造一份会跟它打架的字段。 */
      { role: 'user', content: '请只依据上面的模组原文，返回**严格 JSON**（不要解释、不要 markdown 代码块）：\n' +
        '{\n' +
        '  "worldview": "世界观（60~200 字）：这是什么地方/世界、当下的大势与冲突方",\n' +
        '  "opening": "开场（80~250 字）：开局在哪、玩家为什么会凑在一起、第一件要面对的事",\n' +
        '  "openingLine": "开场白（100~200 字）：**可以直接念给玩家听**的一段引子（第二人称\\"你们\\"，有画面、有钩子，不写数值、不写选项）",\n' +
        '  "goal": "主线目标（40~150 字）：这趟冒险要达成什么（含关键人物/地点名）",\n' +
        '  "endCondition": "结束条件（20~80 字）：什么情况算这趟冒险收束"\n' +
        '}\n' +
        '硬要求：① 人名/地名/组织名**逐字沿用原文**，不要翻译成别的写法；② 不写规则数值；' +
        '③ 若原文里确实没写某一点（比如结局），就按原文线索写一个**说得通**的收束条件，不要留空。' }
    ], { json: true, signal: o.signal, profile: 'prose', temperature: 0.8,
      tag: '冒险设定·根据源剧本生成' });
    if (o.signal && o.signal.aborted) return null;
    const raw = OD.llm.extractJson(text);
    if (!raw) { P('fail', '模型没给出可解析的 JSON'); return null; }
    const cut = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
    const out = {
      worldview: cut(raw.worldview || raw.world, 600),
      opening: cut(raw.opening || raw.openingScene, 800),
      openingLine: cut(raw.openingLine || raw.brief, 600),
      goal: cut(raw.goal || raw.objective, 400),
      endCondition: cut(raw.endCondition || raw.ending, 200)
    };
    const n = Object.keys(out).filter(k => out[k]).length;
    if (!n) { P('fail', '模型没给出可用字段'); return null; }
    P('done', '已生成冒险设定 ' + n + '/5 项（世界观/开场/开场白/目标/结束条件）');
    return out;
  } catch (e) { P('fail', '生成失败：' + ((e && e.message) || e)); return null; }
};

/* ---------------- CR 遭遇组生成（2026-09-26 用户第 10 项） ----------------
   用户原话：「给一个 LLM 生成按钮：写一段提示词，让 LLM 按剧情/遭遇生成不同 CR 等级的怪物组。
   参考数据 = CR 文件 + 本书已勾选的怪物池。」+ 拍板「剧情组与公用组**分开生成**；剧情组带区域/章节标签」。
   ⇒ `opts.kind === 'story'`：按章/区域生成剧情遭遇组（吃源文本采样 + 章节/地点清单）；
      `opts.kind === 'public'`：只按 CR 生成通用怪物组（不吃剧情，纯强度分布）；
      `opts.kind === 'ambient'`（2026-10-19 用户新增）：生成**非剧情遭遇**——不推进剧情/不解锁区域，
        DM 在玩家犯法/闹事/街头/野外时随时取用的治安、地痞、野兽、事故类冲突（吃源文本与地点，贴合世界观）。
   产出**草稿数组**（不落库）：`[{ id, kind, label, cr, chapter, region, enemies:[{type,count}], note }]`；
   零 Math.random（id 用 hash）；怪名走 `OD.encounterSetSpecs` 归一化 + 查库（库外/编造的直接丢）。 */
OD.llmGenEncounterSets = async function (book, opts, onProgress) {
  const o = opts || {};
  const kind = (o.kind === 'public') ? 'public' : (o.kind === 'ambient' ? 'ambient' : 'story');
  const kindCn = kind === 'ambient' ? '非剧情' : (kind === 'public' ? '公用' : '剧情');
  const P = (s, m, x) => { try { if (onProgress) onProgress(s, m || '', x); } catch (e) {} };
  if (!OD.llm.enabled()) { P('fail', '未配置 API Key'); return null; }
  if (!book) { P('fail', '没有选中书'); return null; }
  const sc = OD.scriptOfBook(book);
  const regionLevel = OD.regionLevel(sc) || 1;
  /* 候选怪：**本书勾选的怪物池优先**（作者点名），不足再补库内同级怪——与 queryMonsters 的"池优先"同口径。 */
  const poolLines = [];
  ((book.monsterPool) || []).map(id => OD.findMonster(id)).filter(Boolean)
    .forEach(m => poolLines.push(m.name + '|CR' + m.cr));
  if (poolLines.length < 16) {
    OD.queryMonsters({ level: regionLevel, limit: 60 }).forEach(line => {
      if (poolLines.length >= 60) return;
      const nm = line.split('|')[0];
      if (!poolLines.some(x => x.split('|')[0] === nm)) poolLines.push(line);
    });
  }
  const chapters = (book.chapters || []).map(c => '第' + c.index + '章 ' + (c.title || '')).join('；');
  const regionNames = OD.extractScriptRegions(sc, book).map(r => r.name).slice(0, 40).join('、');
  const existing = OD.encounterSetsOf(book).filter(s => s && s.kind === kind).map(s => s.label).slice(0, 40).join('、');
  /* 剧情组 / 非剧情组吃源文本（按章采样，与 llmGenAdventure 同一口径）；公用组不吃剧情。 */
  let src = '';
  if (kind === 'story' || kind === 'ambient') {
    const chunks = (o.chunks || []).filter(c => c && String(c.text || '').trim());
    if (chunks.length) {
      const budget = Math.max(4000, Math.min(60000, o.budget || 24000));
      const per = Math.max(1200, Math.floor(budget / chunks.length));
      const parts = []; let used = 0;
      chunks.forEach(c => {
        const t = String(c.text || '');
        const take = Math.min(t.length, per, Math.max(0, budget - used));
        if (take <= 0) return;
        parts.push('【' + (c.title || c.id || '章节') + '】' + t.slice(0, take) + (take < t.length ? '…（本章其余略）' : ''));
        used += take;
      });
      src = parts.join('\n\n');
    } else if (String(o.sourceText || '').trim()) {
      src = String(o.sourceText).slice(0, 24000);
    }
  }
  const sys = [
    '你是资深 DND 5e 战斗设计师，为一份冒险书设计「CR 遭遇组」（预配好的怪物小队）。',
    kind === 'story'
      ? '本轮生成**剧情遭遇组**：必须是原文里真实发生/强烈暗示的冲突，带**章节 + 区域**标签，供 DM 在对应章节/地点直接取用。'
      : (kind === 'ambient'
        ? '本轮生成**非剧情遭遇**（不是主线剧情）：这个世界**随时可能发生的常见冲突**——本地警卫/巡捕/守卫、' +
          '街头地痞/盗匪、野兽与游荡怪物、事故/骚乱/追捕。要贴合本书的世界观、地点与势力；' +
          '**不得使用主线头目、剧情关键人物或章节专属敌人**，也**不要**推进任何线索。'
        : '本轮生成**公用遭遇组**：不绑剧情，只按 CR 强度分布给出可任意用的怪物小队（野外/街头/突发）。'),
    '【CR 强度标尺（来自官方 DMG 数值表，选怪时对照）】\n' + (OD.CR_REF_TEXT || ''),
    '【本书怪物池优先（尽量从这里选，照抄名字）】' + (poolLines.slice(0, 60).join('、') || '（本书没有勾选怪物池——可用库内同级怪）'),
    chapters ? '【本书章节】' + chapters : '',
    regionNames ? '【本书地点】' + regionNames : '',
    existing ? '【已有的同类遭遇组（不要重复）】' + existing : '',
    src ? '【模组原文（按章采样，只作剧情依据）】\n' + src : ''
  ].filter(Boolean).join('\n');
  const schema =
    '只返回严格 JSON（不要解释、不要 markdown 代码块）：\n' +
    '{ "sets": [ { "label": "组名（≤20 字）", "cr": 数字, "chapter": 数字, "region": "地点名", ' +
    '"enemies": [ { "type": "怪物名（照抄候选表）", "count": 1-6 } ], "note": "一句话用途" } ] }。';
  const usr =
    (kind === 'story'
      ? '请为**每一章的每一个关键地点**各设计 1~2 组剧情遭遇（当前区域等级 Lv' + regionLevel + '，对应 CR ' + OD.LEVEL_BANDS.crMin(regionLevel) + '~' + OD.LEVEL_BANDS.crMax(regionLevel) + '）；总共 8~20 组。\n'
      : (kind === 'ambient'
        ? '请按本书的地点与势力设计 **10~18 组非剧情遭遇**（DM 会在玩家犯法/闹事/被追捕/在街头或野外赶路时随时取用）：\n' +
          '· 至少 4 组**治安 / 执法类**（本地警卫、巡捕、守卫、赏金猎人——强度按"当地能派出多少正常人手"，别一上来就是精锐）；\n' +
          '· 至少 3 组**街头 / 地痞 / 盗匪类**；至少 3 组**野兽 / 游荡怪物类**；至少 2 组**事故 / 骚乱 / 追捕类**；\n' +
          '· 强度：多数组 CR 在 1/8~' + Math.min(12, regionLevel + 1) + '（街头混混、单个警卫、几条野狗这种量级），最多到 ' +
          Math.min(12, regionLevel + 2) + '；**不要**出现主线头目；\n' +
          '· chapter 填 0；region 填这类冲突**常出没的地点名**（留空 = 任何地方）；note 写清"什么情况下会遇上"。\n'
        : '请按 CR 1~' + Math.min(12, Math.max(3, regionLevel + 3)) + ' 各设计 1~2 组通用遭遇（怪物强度须与该 CR 匹配）；总共 8~16 组。\n')) +
    '硬要求：① 怪物名**只能取自上面的候选表**（照抄，查不到会被系统丢弃）；② count 1~6，小队总 CR 与组 cr 相符；' +
    '③ 剧情组的 chapter/region 只能填上面列出的章节号与地点名；公用组 chapter 填 0、region 填空；' +
    '非剧情组 chapter 填 0、region 可填地点名或留空；④ 不写规则数值、不编专名。' +
    schema;
  try {
    const text = await OD.llm.chat([{ role: 'system', content: sys }, { role: 'user', content: usr }],
      { json: true, signal: o.signal, tag: 'CR 遭遇组·' + kindCn });
    if (o.signal && o.signal.aborted) return null;
    const raw = OD.llm.extractJson(text);
    const arr = Array.isArray(raw && raw.sets) ? raw.sets : (Array.isArray(raw) ? raw : []);
    if (!arr.length) { P('fail', '模型没给出可解析的遭遇组 JSON'); return null; }
    const out = [];
    arr.slice(0, 24).forEach((x, i) => {
      if (!x) return;
      const specs = OD.encounterSetSpecs({ enemies: x.enemies });
      if (!specs) return;
      const label = String(x.label || x.name || ('遭遇组 ' + (i + 1))).replace(/\s+/g, ' ').trim().slice(0, 24);
      const cr = OD.crValue(x.cr != null ? x.cr : regionLevel);
      out.push({
        id: 'es-llm-' + kind + '-' + (i + 1) + '-' + OD.hash32(kind + '|' + label).toString(36).slice(0, 4),
        kind: kind, label: label, cr: cr,
        chapter: (kind === 'story') ? (Number(x.chapter) || 0) : 0,
        region: (kind === 'story' || kind === 'ambient')
          ? String(x.region || '').replace(/\s+/g, ' ').trim().slice(0, 20) : '',
        enemies: specs, note: String(x.note || '').replace(/\s+/g, ' ').trim().slice(0, 80), source: 'llm'
      });
    });
    if (!out.length) { P('fail', '模型给的怪名都不在库/候选表里（已被防幻觉丢弃）'); return null; }
    P('done', '已生成 ' + out.length + ' 组' + kindCn + '遭遇组');
    return out;
  } catch (e) { P('fail', '生成失败：' + ((e && e.message) || e)); return null; }
};

/* ---------------- 人物身份补全（2026-09-28 `gr168` 用户拍板：LLM 出**身份**，数值本地派生） ----------------
   用户口径：「不是共用一套建卡器，是**共用一套数据**」「避免骰子是肯定」「level 需要修正（随章节推进越来越难）」
   「非主线 NPC 里可以有软弱的平民和普通动物」「**一次性**（写进书）」「92 人是剧本关键人，龙套走区域 CR 纯随机」。
   ⇒ 本模块只让模型出 **身份**（种族/分支/职业/子职业/等级/分量 + 一句气质），
     **数值一律由 `OD.npcDerive` 本地派生**：token 省一半以上，且与规则层永远自洽
     （HP/法术位/专长前置不会互相打架）。批 8 人/请求；**封闭词表**校验，越界丢弃并报出来；
     请求/回执全文照旧由 `llmAppend` 打控制台（`tag:'人物属性'`，用户 `gr158` 点名要的那条）。
   返回 `{ rows, rejected }`；不回写书（落盘由调用方按"书本来那一层"写，见 `panel-book-admin`）。 */
OD.llmIdentifyNpcs = async function (book, opts, onProgress) {
  const o = opts || {};
  const P = (s, m, x) => { try { if (onProgress) onProgress(s, m || '', x); } catch (e) {} };
  if (!OD.llm.enabled()) { P('fail', '未配置 LLM（设置 → LLM 填 API Key）'); return null; }
  const roster = OD.npcRosterOf(book);
  if (!roster.length) { P('fail', '这本书里没有人物（实体表与人物词条都是空的）'); return null; }
  /* 默认只补**还没身份**的（已有 `cls` 或 `idSrc:'llm'` 的跳过）⇒ 重跑按钮不会把上次结果洗掉；
     想全部重做传 `o.all = true`。 */
  const todo = o.all ? roster.slice() : roster.filter(r => !(r.npc && (r.npc.cls || r.npc.idSrc === 'llm')));
  if (!todo.length) { P('done', '所有人都有身份了（' + roster.length + ' 人）——要全部重做请勾「强制重跑」'); return { rows: [], rejected: [] }; }
  const chapterOf = r => (r.npc && r.npc.chapters && r.npc.chapters.length) ? Math.min.apply(null, r.npc.chapters) : (o.chapter || 1);
  const B = Math.max(1, Math.min(12, Math.round(o.batch || 8)));
  const all = [], rejected = [];
  for (let i = 0; i < todo.length; i += B) {
    if (o.signal && o.signal.aborted) { P('fail', '已中断（已补 ' + all.length + ' 人）'); return { rows: all, rejected: rejected }; }
    const batch = todo.slice(i, i + B);
    const p = OD.npcIdentityPrompt(batch, { chapter: chapterOf(batch[0]) });
    P('info', '第 ' + (Math.floor(i / B) + 1) + '/' + Math.ceil(todo.length / B) + ' 批 · ' + batch.length + ' 人（' + batch[0].id + ' …）');
    try {
      const text = await OD.llm.chat([{ role: 'system', content: p.sys }, { role: 'user', content: p.usr }],
        { json: true, signal: o.signal, tag: '人物属性' });
      if (o.signal && o.signal.aborted) { P('fail', '已中断（已补 ' + all.length + ' 人）'); return { rows: all, rejected: rejected }; }
      const raw2 = OD.llm.extractJson(text);
      const rows = (raw2 && Array.isArray(raw2.npcs)) ? raw2.npcs : (Array.isArray(raw2) ? raw2 : []);
      if (!rows.length) { P('warn', '这一批模型没给出可解析的 JSON（跳过）'); continue; }
      const res = OD.applyNpcIdentity(book, rows);
      all.push.apply(all, rows);
      rejected.push.apply(rejected, res.rejected);
      if (res.rejected.length) {
        P('warn', '丢弃 ' + res.rejected.length + ' 条：' + res.rejected.slice(0, 3).map(x => x.id + '（' + x.why + '）').join('、'));
      }
    } catch (e) {
      P('warn', '这一批失败：' + ((e && e.message) || e));
    }
  }
  P('done', '已补 ' + all.length + ' 条身份（丢弃 ' + rejected.length + ' 条）——属性/HP/AC/法术由本地按职业+等级派生');
  return { rows: all, rejected: rejected };
};

/* ---------------- 冒险档案 LLM 生成协议（2026-08-30 并发模块化：Step B 拆 4 模块与 Step A 并列，5 路并发） ----------------
   输入：世界书词条全量（id/优先级/摘要）+ 剧本 + 规模档位 + 区域等级；
   输出：campaign JSON（结构与 OD.generateCampaign 模板一致——链接/敌人/数量全校验）；
   并发：npc / encounters / items / quests / regions 五个模块同时请求（2026-08-31：maxTokens 走设置面板「输出上限」，默认 65536——旧 8192 截断大型团本输出）；
   单模块失败 → 该模块模板兜底（不拖垮整体）；整合层回填跨模块引用（遭遇→任务步骤按序关联、补充 NPC→区域归属）；
   防幻觉三件套：links 引用真实词条 / enemies.type ∈ 怪物池 / 数量 ≤ 规模档位；
   onProgress(stage, msg) 进度回调：start / <模块key> / <模块key>-done / retry / integrate / done */
/** 2026-09-10 内部主流程。
     prior = 手动重试的沿用数据（入口见底部 llmGenerateCampaign / llmRetryCampaign）：
       prior.mods = 上一轮各模块原始数据 —— 成功模块直接沿用不发请求（"断在哪里重试就在哪里"）；
       prior.id    = 原档案 id —— 重试落库覆盖原条目，campaignId/引用不变 */
async function campaignGen(script, scope, worldbookId, onProgress, prior) {
  if (!OD.llm.enabled()) return null;
  // 2026-08-30 防抛：onProgress 回调异常不得破坏生成流程（跨 IIFE 引用错误曾致 promise reject + 生成锁卡死）
  const P = (s, m, x) => { try { if (onProgress) onProgress(s, m || '', x); } catch (e) {} };
  // 2026-08-30 修：世界书查合并层（内置 + 用户自建 worlds/）——自建深水城否则回退遗忘大陆
  // 2026-09-24 修（剧本并入世界书）：书优先 + 显式给了 id 不回退（同 data.js generateCampaign 那条）
  const wbs = (OD.store && OD.store.getAllBooks) ? OD.store.getAllBooks()
    : ((OD.store && OD.store.getAllWorldbooks) ? OD.store.getAllWorldbooks() : OD.WORLDBOOKS);
  const wb = wbs.find(w => w.id === worldbookId) || (worldbookId ? null : wbs[0]) || wbs[0];
  const region = OD.regionLevel(script);
  const sc = OD.scopeOf(scope);
  const entries = (wb.entries || []).map(e => e.id + '|' + e.name + '|' + e.priority + '|' + e.content.slice(0, 80));
  // 2026-08-29 用户：交互面板出现僵尸/骷髅/半食人魔——LLM 把怪物名写进 NPC 名单（校验不限制名字）；
  // 怪物名集合（含中文/英文名）提前定义，NPC 模块校验过滤——NPC 只能是"人"，不是怪物
  const monsterNames = new Set(OD.queryMonsters({ level: region, limit: 99 }).map(l => l.split('|')[0]));
  (OD.MONSTERS || []).forEach(m => { monsterNames.add(m.name); if (m.en) monsterNames.add(m.en); });
  // ★ 2026-08-30 库分离（用户拍板）：NPC 库与怪物库物理隔离——
  //   ① 剧本/世界书 NPC 词条（type:'npc'）→ extractScriptNpcs 已提取，不交给 LLM 生成（关键剧本 NPC 固定存在）；
  //   ② NPC 模块不注入怪物池——LLM 在该获取 NPC 时根本拿不到任何怪物数据；
  //   ③ 怪物池只注入 encounters 模块（并发下唯一合法来源）
  const scriptNpcs = OD.extractScriptNpcs(script, wb);
  /* 2026-08-30 用户拍板：怪物池不写死在代码——世界书 monsterPool（界面勾选）∪ 剧本 llm.pool ∪ 词条 monster
     = 明确层（作者意图，**不受 CR 限制**，LLM 优先选用）；不足 40 条由 CR 范围补齐兜底。
     ⚠ 2026-09-26 用户第 4 项：这段**必须算在 `baseSys` 之前**——【区域等级】那一行要按"有没有指定怪物"
       分两种口径写（见下），而 `const` 有 TDZ，放后面会 `Cannot access 'explicitMons' before initialization`。 */
  const explicitMons = [];
  const addM = id => { const m = OD.findMonster(id); if (m && !explicitMons.some(x => x.id === m.id)) explicitMons.push(m); };
  ((wb.monsterPool || [])).forEach(addM);
  ((script.llm && script.llm.pool) || []).forEach(addM);
  OD.extractScriptMonsters(script, wb).forEach(m => addM(m.type));
  const baseSys = [
    '你是 TRPG 冒险设计者，为剧本生成冒险档案（JSON）。',
    '【世界书词条（id|名称|优先级|内容摘要）】' + entries.join('；'),
    '【剧本】' + script.name + '：' + (script.description || '') + '；目标：' + ((script.llm && script.llm.goal) || ''),
    /* 2026-09-24 ⑤ 复杂度等级：预算从"**上限**"改成"**目标区间**"——
       原来全篇只写"≤ N"，模型总是贴着下限交（真机：深水城第 1 章 1 小时玩尽）。
       现在明确给出**目标时长**与各模块的**最低量**，并在各模块提示词里复述该模块的区间。 */
    '【规模档位】' + sc.label + '：**目标时长 ' + sc.hours[0] + '-' + sc.hours[1] +
      ' 小时**（内容量按这个时长配，宁多勿少）' +
      '；NPC ' + Math.max(1, Math.round(sc.npcCount * 0.6)) + '~' + sc.npcCount + ' 个（深度 rich/epic ≤ ' + sc.deepNpc + ' 个）' +
      '、预设遭遇 ' + sc.encounters + ' 场上下（**每个区域至少 ' + sc.perRegion + ' 场**）' +
      '、区域 ' + sc.regions + ' 个、任务步**每任务至少 ' + sc.questSteps + ' 步**',
    /* 2026-09-26 用户第 4 项：**书里点名的怪不受 CR 限制**（见下面 `monsterPool` 的补丁）——
       这一行原来是无条件硬约束（"遭遇敌人 CR 必须在 X~Y"），与"作者指定的巨魔在 Lv1 章节出场"直接打架，
       模型只能二选一，通常选 CR。这里按"有没有指定怪物池"分两种口径写。
       ⚠ 措辞**刻意避开"指定怪物"这四个字**：测试桩用 `sys.indexOf('指定怪物')` 认"遭遇模块"，
         而 `baseSys` 是所有模块共用的 ⇒ 写进来会让每个模块都被误判成遭遇模块（23 条断言当场翻红）。 */
    explicitMons.length
      ? '【区域等级】Lv' + region + '（**本团敌人以"书里点名的怪"为准**：作者点名的怪**不受 CR 限制**；' +
        '只有补充候选里的怪需要落在 CR ' + OD.LEVEL_BANDS.crMin(region) + '~' + OD.LEVEL_BANDS.crMax(region) + '）'
      : '【区域等级】Lv' + region + '（遭遇敌人 CR 必须在 ' + OD.LEVEL_BANDS.crMin(region) + '~' + OD.LEVEL_BANDS.crMax(region) + '）'
  ].join('\n');
  const exLines = explicitMons.map(m => m.name + '|CR' + m.cr + '|' + (m.tags || []).join('/'));
  /* 2026-10-18：去掉 40 条硬上限。显式池优先；不足时用确定性检索（CR 带 + 类型/环境）
     取候选，再按字符预算收口。旧路径（无 contentSearch）保留 queryMonsters 全量。 */
  const fillRows = OD.contentSearch
    ? OD.contentSearch.monsters({ level: region, limit: 0 }).map(r =>
        r.name + '|CR' + r.cr + '|' + (r.tags || []).join('/'))
    : OD.queryMonsters({ level: region });
  const fillLines = (OD.contentSearch ? OD.contentSearch.takeByChars(fillRows, 500, s => s) : fillRows)
    .filter(l => !exLines.some(e => e.split('|')[0] === l.split('|')[0]));
  /* 2026-09-26 用户第 4 项：口径写死为「**首选**」而不是"优先选用"——用户要的是"遭遇的怪 = 书里那份列表"，
     不是"从 CR 带里挑、顺便参考一下书"。 */
  const monsterPool = (exLines.length
    ? '【剧本/世界书指定怪物（名称|CR）——**本团敌人的首选来源：能在这里配出敌人就用这里面的**，' +
      '只有在它为空、或这一场明显需要更多种类时才用下面的补充候选】' + exLines.join('；')
    : '【剧本/世界书**没有**指定怪物——本次请从下面的补充候选中选敌人】') +
    (fillLines.length ? '；【补充候选（CR ' + OD.LEVEL_BANDS.crMin(region) + '~' + OD.LEVEL_BANDS.crMax(region) + '，名称|CR）】' + fillLines.join('；') : '');
  /* 2026-09-24 用户第 3 项：世界书**物品池**（与 monsterPool 同款"明确层"）——
     作者勾选的物品 = 任务物品的优先来源，且要求 LLM 把 `itemId` 填成**真物品 id**：
     这样 DM grants 发下去的东西背包里认得（`OD.findItem` 查得到、营地面板不会空白）。
     原来 questItems 的 id/name 全由 LLM 现造 ⇒ `findItem` 落空是**静默**的（game.js:2922 记过账）。 */
  const explicitItems = [];
  const addIt = id => { const it = OD.findItem(id); if (it && !explicitItems.some(x => x.id === it.id)) explicitItems.push(it); };
  ((wb.itemPool || [])).forEach(addIt);
  const exItemLines = explicitItems.map(it => it.id + '|' + it.name + '|' + (it.category || ''));
  const itemPool = exItemLines.length
    ? '【世界书指定物品（id|名称|类型，优先选用）】' + exItemLines.join('；') +
      '——若你生成的某件任务物品就是其中之一，**必须**把它的 `itemId` 填成该 id（系统据此把它做进背包）；'
    : '';
  /* 2026-09-24 用户第 4 项（LLM 草稿）：世界书里**已定稿的剧情道具建议**（`questItemIdeas`，
     由「🤖 LLM 生成草稿」产出、用户采纳）——它们本来就是"库外独特物品"（钥匙/账册/信物/地图），
     所以这里**只给名称+描述要求照抄/润色**，不要求 itemId（`itemId` 只对库内物品有意义）。
     这就是那个字段的**消费点**：不接的话"采纳了剧情道具建议"在建团时等于没用。 */
  const questIdeaPool = (wb.questItemIdeas || []).length
    ? '【世界书已定稿的剧情道具（名称|说明——**优先采用**，可润色但别换掉核心意象）】' +
      (wb.questItemIdeas || []).slice(0, 10).map(q => q.name + '|' + String(q.desc || '').slice(0, 60)).join('；') + '；'
    : '';
  /* 2026-10-02（用户从 A 接续）：**法术池的建团消费点** —— `spellPool` 此前只到"存 + 展示 + 记账"，
     池子建好了没接上水管。唯一真源在 `data.js` 的 `OD.spellPoolPrompt`（跑团侧 DM 提示词**共用同一份口径**），
     这里只负责把它接进模块：
       · 「补充 NPC 名单」：让模型知道本团有这些法术（施法者的 story/secret 可以点名，别自己另造）；
       · 「任务物品」：任务物品可以是**记载这些法术的卷轴/法典/残页**（照抄名字）⇒ 作者的自定义法术
         在剧情层真的出现；**机械层**由 `OD.npcSpellsByClass` 的"池优先配给"兜底（施法者 NPC 真的会放）。 */
  const spellPoolText = OD.spellPoolPrompt(wb, { mode: 'campaign' });
  const scriptNpcList = scriptNpcs.length
    ? '【剧本已有 NPC（已占用 id/name，绝对不要重复生成）】' + scriptNpcs.map(n => n.id + '|' + n.name + '|' + n.role + '|' + (n.region || '未定区域')).join('；') + '\n'
    : '';
  const npcBudget = Math.max(0, sc.npcCount - scriptNpcs.length);   // 剩余 NPC 预算（提取已占用）
  /* ⚠ 2026-09-24 修：原来只收**世界书**词条 id ⇒ 剧本自带的区域 id（如 `wd-castle-ward`）不在集合里，
     LLM 补充 NPC 里凡是写"剧本那本书里的区域"的 `region` 一律被清空（`entryIds.has()` 为假），
     再叠上整合层的"兜底塞第一个区域"⇒ 全挤在起始区域。词条 id 必须**剧本 ∪ 世界书**（= `scriptEntries`）。 */
  const entryIds = new Set(OD.scriptEntries(script, wb).map(e => e.id));
  const clamp = (v, lo, hi, d) => { const x = parseInt(v, 10); return isNaN(x) ? d : Math.max(lo, Math.min(hi, x)); };

  /* ---- 单模块模板兜底（与 OD.generateCampaign 模板同源；LLM 模块失败时替换该模块，不拖垮整体） ---- */
  /* 2026-09-25 补：兜底 NPC（`OD.NPCS`）**天生没有 region** ⇒ 原来整批落进第一个区域。
     既然剧本有舞台，就按**轮转**铺开（确定性，不用随机——本项目有"UI/生成器不吃全局随机流"的口径）。
     注：`generateCampaign` 模板路径同样没给兜底 NPC 定区域（它是脚本级 NPC 不足时的填充），
     但它没有剧本舞台可轮转之外的额外信息，此处不动，避免同一份逻辑两处口径漂。 */
  const fallbackNpcs = () => (OD.NPCS || []).slice(0, npcBudget).map((n, i) => Object.assign({}, n, {
    depth: i === 0 ? 'rich' : 'brief', story: n.role + '。' + (n.desc || ''),
    region: scriptRegions.length ? scriptRegions[i % scriptRegions.length].id : '',
    links: [n.id === 'mera' ? 'fl-tavernkeeper' : n.id === 'griffin' ? 'fl-city' : 'fl-forest'],
    faction: n.faction || '中立', attitudeBias: 0 }));
  const fallbackEncounters = () => {
    const out = [];
    OD.extractScriptMonsters(script, wb).forEach(m => {
      out.push({ id: 'enc-' + m.id, region: m.region || 'r1', level: m.cr != null ? m.cr : region,
        label: m.label || m.type + '袭击', trigger: { keywords: [], condition: 'chat' },
        // 2026-09-24：多怪遭遇优先用 `enemies`（与 data.js 那条接缝同一口径）
        enemies: (m.enemies && m.enemies.length) ? m.enemies : [{ type: m.type, count: m.count }], loot: m.loot || [] });
    });
    const enemies = (script.scene && script.scene.defaultEnemies) || [];
    if (enemies.length) {
      out.push({ id: 'enc-ambush', region: 'r1', level: region, label: script.name + '——伏击',
        trigger: { keywords: ['伏击', '袭击', '战斗', '杀'], condition: 'chat' }, enemies, loot: [] });
    }
    if (!out.length && wb.entries && wb.entries.some(e => e.id === 'fl-wolf-pack')) {
      out.push({ id: 'enc-wolves', region: 'r1', level: region, label: '灰狼群袭击',
        trigger: { keywords: ['黑森林', '狼', '森林'], condition: 'chat' }, enemies: [{ type: '狼', count: 3 }], loot: [] });
    }
    return out;
  };
  const fallbackItems = () => {
    let q = OD.extractScriptQuestItems(script, wb);
    if (!q.length) q = (((script.llm && script.llm.entries) || [])).map(e => ({ id: 'qi-' + e.id, name: e.name, desc: e.content.slice(0, 80), questId: 'q-main' }));
    return q;
  };
  const fallbackQuests = (npcIds, encIds) => [{
    id: 'q-main', title: (script.llm && script.llm.goal) || '主线', main: true,
    steps: [{ desc: (script.llm && script.llm.opening) || '出发', encounterId: encIds.length ? encIds[0] : undefined }],
    npcLinks: npcIds, reward: ''
  }];
  const fallbackRegions = (npcIds, merchantIds) => [{
    id: 'r1', name: script.name, level: region, desc: script.description || '',
    npcs: npcIds, shops: merchantIds,
    scene: script.scene || { gridWidth: 14, gridHeight: 9, obstacles: [], spawns: [] }
  }];

  /** 2026-09-11 龙套池模板兜底（全模块失败也能开团）——共享源在 data.js 的 OD.BITPARTS
      （模板档案 generateCampaign 也用它，两条路径同一份池） */
  const fallbackBitparts = () => OD.bitpartsPool();

  /* ---- 五模块定义（与 Step A 并列，全部并发；校验各自独立） ----
     ⚠ 2026-09-24 真机 bug 修：**剧本自带区域时不再问 LLM 要区域**。
     原实现无条件生成区域（id 是 LLM 自己编的 r1..rN），把剧本的舞台表**整个覆盖**
     ——四章导入的 51 个地点被换成 3 个，且 NPC 的 `region`（`wd-*`）全部匹配不上
      ⇒ 一起挤进第一个区域、其余区域空无一人（用户实测：「切换区域后目标区域内什么 NPC 都没有」）。
     口径与 [[npc-region-linkage-2026-09-24]] 一致：**区域是冒险级舞台，归剧本**；
     LLM 只在剧本**没有**区域时才代劳生成。 */
  /* ⚠ 门控看的是**剧本自己**有没有区域（`script.llm.entries` 里的 region 词条），**不是**剧本∪世界书：
     世界书里的区域（如遗忘大陆的 fl-*）不该阻止 LLM 区域模块——否则老剧本（自己没有区域、
     靠世界书）行为会变。剧本自带舞台（四章导入的 51 个地点）才是"不要覆盖"的理由。

     ⚠⚠ 2026-09-25 真机 bug（用户实测：「⚠ 101 个 NPC 的所属区域没能解析出来，已临时归入「打哈欠门户与井畔街区」」）：
     上面的"只看 script.llm.entries"漏了**合并后的书**这一种形态 —— `OD.scriptOfBook(book)` 造出的
     "书视图剧本" `llm.entries` **故意留空**（词条由书本身提供，见 data.js 的注释），
     于是**这本书明明自带 51 个舞台**（在 `wb.entries` 里），门控却判成"剧本没有区域"
     ⇒ 区域模块照跑，把书里的舞台整批换成它自编的 `r1..rN` ⇒ 书里 92 个 NPC 的 `npc.region`
     （`wd-*`）全部悬空 ⇒ 全被兜底塞进第一个区域（"101 个 NPC 没能解析"就是这么来的），
     顺带把 2026-09-24 修好的「切区域后没人」又带回来了。
     判据：**`script.id === wb.id` = 建团用的是"书视图剧本"**（`scriptOfBook` 就是这么造的，
     `begin()` 里 legacy 配对已按同一判据分流）⇒ 区域来源算上**书自己的词条**；
     老式"剧本 + 另一本世界书"配对（id 不同）维持原口径。 */
  const bookAsScript = !!(script && wb && script.id === wb.id);
  const regionSource = bookAsScript ? OD.scriptEntries(script, wb) : (((script && script.llm && script.llm.entries) || []));
  const scriptOwnRegions = regionSource.filter(e => e && e.type === 'region' && e.id && e.name).length;
  const scriptRegions = OD.extractScriptRegions(script, wb);
  const useScriptRegions = scriptOwnRegions > 0;
  /* 2026-09-25 真机 bug（用户：「⚠ **8 个** NPC 的所属区域没能解析出来」）——
     与上面那批「101 个」**同源但不同路径**：那条修的是"舞台被换掉"，这条修的是"NPC 侧只看精确 id"。
     ① 提示词**不给区域清单**：模型不知道 `wd-dock-ward` 这类 id 存在，只能写中文地名（"码头区"）；
     ② 解析处 `entryIds.has(n.region)` **只认精确 id** ⇒ 凡是写地名的**一律清成空串**
        （连诊断信息都留不下，用户打开编辑器只看到一片"未归属"、不知道该改谁）；
     ③ 整合层于是把它当"没写"，按 `assignNpcsToRegions` 兜底塞进第一个区域 + 计数上报。
     修法与 `draftMaker.addNpcs`（草稿侧早就做对了）对齐：**能写名字就写名字，系统用松引用接住**。 */
  /* 2026-10-19 用户：「大区域不挂 NPC」——给模型的**候选清单里就不出现大区域**（连选项都不给）。
     叶子区域 = 没有子区域的那些；扁平书（没有父子）里所有区域都是叶子，行为不变。 */
  const npcRegions = scriptRegions.filter(r => !scriptRegions.some(x => x && x.parent === r.id));
  const regionScaffold = npcRegions.length ? ('【区域清单（region 必须从下列**子区域**里选；大区域只是外壳，不在清单里）】' +
    npcRegions.map(r => r.name + '（id: ' + r.id + '·' + (r.kind || '未分类') + '）').join('；') + '\n') : '';
  const MODULES = [
    { key: 'npc', title: '补充 NPC 名单', sys: baseSys + (spellPoolText ? '\n' + spellPoolText : ''),
      usr: regionScaffold + scriptNpcList + '生成补充 NPC 名单 JSON：{ npcs: [{ id, name, role, avatar(emoji), depth: "brief"|"rich"|"epic", desc(一句话), story(背景故事,rich+), secret(小秘密,rich+), believes(该 NPC 自认为的事实——可以是误解或谎言，与真相无关，1 句话), motive(动机,rich+), personality(性格,rich+), links([词条id],epic+), region(所属区域：照抄上面【区域清单】里的**子区域**名或 id——**只能填子区域，不要填大区域名**（大区域不挂 NPC）；每个 NPC 都必须落在一个具体地点上), attributes: {str,dex,con,int,wis,cha}(六属性1-30), level(冒险等级1-20), xp(经验值), cls(职业,如 战士/盗贼/学者), faction(阵营：所属组织名如 散塔林会/赞娜萨公会，无明确归属写"中立"；中立可按立场分组写"中立1"/"中立2"等), actions([技能/动作名]), classActions([职业动作]), legendaryActions([传奇动作]), inventory([物品id]), gold(金币,死亡后掉落), merchant: null 或 {type:"tavern"|"trader"|"armory"}, combat: null 或 {size:"Small"|"Medium"|"Large", ac, hp, attackBonus, damageDice} }] }。id 用英文短横线；links 只能引用给出的词条 id；' +
        /* 2026-09-24 ⑤：给下限（"至少 N 个"）——只写"≤ N"时模型总交一半，NPC 太少直接导致可交互内容稀薄 */
        '**至少 ' + Math.max(1, Math.ceil(npcBudget * 0.6)) + ' 个、至多 ' + npcBudget + ' 个**；NPC 只能是人类/类人生物（村民/商人/佣兵/官员/冒险者等），绝不是怪物。spells 不需要生成——系统会按 NPC 职业与等级自动配法术。',
      parse: data => {
        if (!data || !Array.isArray(data.npcs) || !data.npcs.length) return null;
        return data.npcs.slice(0, npcBudget)
          .filter(n => n && n.id && n.name && !monsterNames.has(n.name) && !monsterNames.has(n.role)   // 过滤怪物名 NPC
            && !scriptNpcs.some(x => x.id === n.id || x.name === n.name))   // 与剧本提取 NPC 去重（id/name 双查）
          .map(n => {
          n.links = (n.links || []).filter(l => entryIds.has(l));
          n.depth = n.depth === 'epic' ? 'epic' : n.depth === 'rich' ? 'rich' : 'brief';
          // 2026-08-30 用户约定六项数据全字段：六属性/等级经验/职业/动作/法术/物品金钱（缺省补全 + 钳制）
          const at = n.attributes || {};
          n.attributes = { str: clamp(at.str, 3, 30, 10), dex: clamp(at.dex, 3, 30, 10), con: clamp(at.con, 3, 30, 10),
            int: clamp(at.int, 3, 30, 10), wis: clamp(at.wis, 3, 30, 10), cha: clamp(at.cha, 3, 30, 10) };
          n.level = clamp(n.level, 1, 20, 1);
          n.xp = clamp(n.xp, 0, 1000000, 0);
          n.cls = String(n.cls || '');
          // 2026-09-11 信念与真相分离：NPC 说的可以是错的（悬疑里 NPC 说谎 = 信息状态，不是矛盾）
          n.believes = String(n.believes || '').slice(0, 120);
          n.faction = String(n.faction || '').trim() || '中立';   // 2026-08-31 阵营：LLM 未输出/无效 → 默认中立（不主动参战）
          n.actions = (Array.isArray(n.actions) ? n.actions : []).slice(0, 8).map(String);
          n.classActions = (Array.isArray(n.classActions) ? n.classActions : []).slice(0, 6).map(String);
          n.legendaryActions = (Array.isArray(n.legendaryActions) ? n.legendaryActions : []).slice(0, 4).map(String);
          n.spells = (Array.isArray(n.spells) ? n.spells : []).slice(0, 12).map(String);
          n.inventory = (Array.isArray(n.inventory) ? n.inventory : []).slice(0, 12).map(String);
          n.gold = clamp(n.gold, 0, 100000, 0);
          /* 2026-09-25：region **不再"不是精确 id 就清空"**（那会把模型写的地名连同诊断信息一起抹掉，
             症状 = 用户看到"8 个 NPC 没能解析"却无从下手：编辑器里打开这些词条，所属区域是空的）。
             三级：① 精确 id → ② 松引用（`OD.resolveRegionRef`：精确名/名称包含/role 关键词）
             → ③ 仍不到才留空（空 + 原始写法一起带走，交给整合层 `assignNpcsToRegions` 兜底并**报数**）。 */
          const rawRegion = String(n.region || '').trim();
          if (rawRegion && !entryIds.has(rawRegion)) {
            const hit = OD.resolveRegionRef(rawRegion, scriptRegions, (n.role || '') + ' ' + (n.name || ''));
            /* 解析不到时**先留着原写法**（清空放到整合层"归属完再清"，见 `npcFallbackList` 上方）——
               否则"原本写的是什么"这条诊断信息在解析阶段就没了，告警只能干说一个数字。
               解析成功就不留诊断值（避免往档案里塞无用字段）。 */
            n.region = hit.id || rawRegion;
            if (!hit.id) n.regionRaw = rawRegion;
          } else {
            n.region = rawRegion;
          }
          /* 2026-08-30 用户：潜在具有交易价值的 NPC 也应成为商人（LLM 可能漏标 merchant）。
             ⚠ 2026-09-28 `gr166`：货架从 3 类扩到 8 类，**角色词表提到唯一真源 `OD.merchantTypeOf`**——
             原来这三条内联正则把「药剂师」塞进 trader 池（池里是长剑/短弓/标枪）⇒ 药剂师卖刀剑。
             只保留**库内**类型（库外类型一律清空，别让脏类型流到 generateMerchantStock 的静默兜底里）。 */
          const mt = OD.merchantTypeOf({ role: n.role, merchant: n.merchant, type: n.type });
          n.merchant = (mt && OD.MERCHANT_POOLS[mt]) ? { type: mt } : null;
          if (n.combat) {
            n.combat = {
              size: ['Small', 'Medium', 'Large'].includes(n.combat.size) ? n.combat.size : 'Medium',
              ac: clamp(n.combat.ac, 10, 20, 12), hp: clamp(n.combat.hp, 3, 200, 10),
              attackBonus: clamp(n.combat.attackBonus, 0, 10, 2),
              damageDice: /^\d+d\d+([+-]\d+)?$/.test(String(n.combat.damageDice || '')) ? n.combat.damageDice : '1d6',
              dex: clamp(n.combat.dex, 3, 20, 10), int: clamp(n.combat.int, 3, 20, 10), cha: clamp(n.combat.cha, 3, 20, 10)
            };
            // 2026-08-31 修：hp 同步顶层（战斗构造/调查卡读顶层 x.hp——此前只存 combat.hp → 进战斗兜底 1 血）
            n.hp = n.combat.hp;
            n.ac = n.ac || n.combat.ac;
            n.attackBonus = n.attackBonus == null ? n.combat.attackBonus : n.attackBonus;
            n.damageDice = n.damageDice || n.combat.damageDice;
          }
          return n;
        });
      },
      fallback: fallbackNpcs },
    { key: 'encounters', title: '预设遭遇', sys: baseSys + '\n' + monsterPool,   // 怪物池唯一注入点（库分离：并发下 NPC 模块拿不到怪物数据）
      usr: '生成预设遭遇 JSON：{ encounters: [{ id, region: "", level: ' + region + ', label, trigger: { keywords: [触发关键词], npcId?, condition: "chat"|"steal"|"search"|"attack", minAttitude? }, enemies: [{type(怪物名), count}], loot: [] }] }。enemies.type 只能从可用怪物里选；' +
        /* 2026-09-24 ⑤：不再只给"≤ N 场"——按区域铺满，否则一章一小时就打完 */
        '**总共 ' + sc.encounters + ' 场上下，且每个区域至少 ' + sc.perRegion + ' 场**（区域由并行模块生成，你拿不到区域 id ⇒ region **一律留空字符串**，系统会按序分配到各区域）；' +
        'NPC 名单由并行模块生成——trigger.npcId 只能引用剧本已有 NPC id（不写也行）。',
      parse: data => {
        if (!data || !Array.isArray(data.encounters) || !data.encounters.length) return null;
        const out = data.encounters.slice(0, sc.encounters).filter(e => e && e.id && Array.isArray(e.enemies) && e.enemies.length)
          .map(e => {
            e.enemies = e.enemies.filter(x => monsterNames.has(x.type)).slice(0, 6);
            e.level = region;
            /* ⚠ 2026-09-24：这里原来写死 `region:'r1'`。而成品化的整合层现在**只重排"区域无效"的遭遇**
               （剧本作者写的归属要保住），写死 r1 会被当成"有效"⇒ 所有 LLM 遭遇都留在第一个区域，
               "每区域至少 N 场"落空。改成空串 = 明确的"待分配"。 */
            e.region = '';
            e.trigger = e.trigger || { keywords: [] };
            if (e.trigger.npcId && !scriptNpcs.some(n => n.id === e.trigger.npcId)) delete e.trigger.npcId;
            return e;
          }).filter(e => e.enemies.length);
        return out.length ? out : null;
      },
      fallback: fallbackEncounters },
    { key: 'items', title: '任务物品', sys: baseSys + (itemPool ? '\n' + itemPool : '') + (questIdeaPool ? '\n' + questIdeaPool : '') + (spellPoolText ? '\n' + spellPoolText : ''),
      usr: '生成任务物品 JSON：{ questItems: [{ id, name, desc, itemId?, questId: "q-main" }] }。**至少 ' + sc.questItems + ' 件、至多 12 件**（每件：desc 一句话描述；物品由 DM grants 发放或调查获得，玩家可持有）。' +
        '**itemId 只在"就是世界书指定物品"时才填**（填那个指定物品的 id），其余留空。' +
        (questIdeaPool ? '**世界书已定稿的剧情道具要优先覆盖到**（名称可沿用，id 自拟）。' : ''),
      parse: data => {
        const out = (Array.isArray(data && data.questItems) ? data.questItems : []).slice(0, 12)
          .filter(q => q && q.id && q.name).map(q => ({
            id: q.id, name: q.name, desc: String(q.desc || '').slice(0, 120), questId: q.questId || 'q-main',
            // 2026-09-24：绑真物品（校验过才留）——grants 发下去时背包认得它
            itemId: (q.itemId && OD.findItem(q.itemId)) ? q.itemId : (OD.findItem(q.id) ? q.id : '')
          }));
        return out.length ? out : null;
      },
      fallback: fallbackItems },
    { key: 'quests', title: '任务链', sys: baseSys,
      usr: '生成任务链 JSON：{ quests: [{ id, title, main, steps: [{desc}], npcLinks: [NPC id] }] }。数量 ' +
        /* 2026-09-24 ⑤：任务数 + **每任务步数**都要给足——步数才是"章节能玩多久"的主要来源 */
        ((sc.quests.main + sc.quests.side) > 1 ? (sc.quests.main + ' 主线 + ' + sc.quests.side + ' 支线') : '1 条主线') +
        '；第一条必须是主线（main: true）；**每条任务至少 ' + sc.questSteps + ' 步**（steps 描述动作/目标，如"调查线索/护送/交付/交涉"，' +
        '宁可多写几步也别只写一两步——这一步是"内容量"的主要来源）；**不要写 encounterId**——预设遭遇由并行模块生成，系统会自动关联步骤与遭遇；' +
        'npcLinks 只能引用剧本已有 NPC id。',
      parse: data => {
        const out = (Array.isArray(data && data.quests) ? data.quests : []).slice(0, sc.quests.main + sc.quests.side)
          .filter(q => q && q.id && q.title).map(q => ({
            id: q.id, title: q.title, main: !!q.main,
            steps: (q.steps || []).map(st => ({ desc: String(st.desc || ''), encounterId: undefined })),
            npcLinks: (q.npcLinks || []).filter(id => scriptNpcs.some(n => n.id === id))
          }));
        return out.length ? out : null;
      },
      fallback: fallbackQuests },
    { key: 'regions', title: '区域布局', sys: baseSys,
      usr: '生成区域布局 JSON：{ regions: [{ id, name, level: ' + region + ', kind, desc, parent(所属大区域 id，空 = 自己就是大区域；**只能指向本次生成里另一个"没有 parent"的区域**，最多两层，别指向自己也别造三层), npcs: [NPC id], shops: [], from(前置区域 id，空 = 起始区域), links(额外连通的区域 id，0-3 个), unlockType(""|"item"|"battle"|"kill"), unlockRef(解锁引用：任务物品 id / 遭遇 id / NPC id), unlockNote(解锁保底事件一句话说明), scene: { gridWidth(10-24), gridHeight(7-14), obstacles: [{x,y,w,h}], spawns: [] } }] }。数量 ≤ ' + sc.regions + ' 个；kind 是区域类型、可选，只能取：town/village/forest/water/canyon/mountain/ruin/underdark/sky/abyss/swamp/wild（区域连通图上给节点配色）；**links 用来把路网连成网状而不是一条线**（交叉连线/环/捷径，只能引用本次生成的其它区域 id，别与 from 重复）；首区域 r1 必须存在，每个区域必须有至少一条解锁路径（unlockType 空 = 初始可达，其余区域必须能从某个已解锁区域 from 到达）；**有两层时：同一大区域（parent 相同）下的子区域必须连成一片——每个子区域至少有一条通往同片区其它地点或父区域的路，绝不允许出现孤立子区域**（若某个子区域是"从别的区进来"的独立入口组，则组内必须互连）；npcs 只能引用剧本已有 NPC id（并行模块生成的补充 NPC 系统会自动按 region 归属填充）；shops 留空（系统自动并入商人）。**大区域（parent 为空）不挂 NPC**——NPC 一律挂子区域；**每个大区域必须至少有一个子区域**（独立地点就给它恰好一个子区域、标 arrival:true 作为默认抵达点）。',
      parse: data => {
        const gw = v => Math.max(10, Math.min(24, parseInt(v, 10) || 14));
        const gh = v => Math.max(7, Math.min(14, parseInt(v, 10) || 9));
        const raw = (Array.isArray(data && data.regions) ? data.regions : []).slice(0, sc.regions).filter(r => r && r.id && r.name);
        if (!raw.length) return null;
        /* 2026-09-26（用户：「孤立区域必须在数据层面（LLM 生成层面）和同大区域下的子区域相连」）：
           `parent` 进白名单——**只能指向本次生成里"自己没有 parent"的区域** ⇒ 严格两层（视图层只有两层）。 */
        const rawIds = new Set(raw.map(r => r.id));
        const rawParent = {};
        raw.forEach(r => {
          rawParent[r.id] = (r.parent && r.parent !== r.id && rawIds.has(r.parent)) ? r.parent : '';
        });
        const out = raw.map(r => ({
          id: r.id, name: r.name, level: region, desc: String(r.desc || '').slice(0, 120),
          // 2026-09-23：区域类型（区域连通图配色）——白名单校验，非法值一律留空（不硬造数据）
          kind: ((OD.REGION_KINDS || []).some(k => k.id === r.kind)) ? r.kind : '',
          // 2026-09-26：大区域归属（两层图用）；父自己也有父 ⇒ 判非法（只允许两层）
          parent: (rawParent[r.id] && !rawParent[rawParent[r.id]]) ? rawParent[r.id] : '',
          from: r.from && raw.some(x => x.id === r.from) ? r.from : '',
          // 2026-09-24 用户第 3 项：额外连通（画交叉连线用）——只留本次生成里真实存在的 id，去重
          links: (Array.isArray(r.links) ? r.links : []).filter((o, i, a) =>
            o && o !== r.id && o !== r.from && raw.some(x => x.id === o) && a.indexOf(o) === i).slice(0, 4),
          unlockType: ['item', 'battle', 'kill'].includes(r.unlockType) ? r.unlockType : '',
          unlockRef: r.unlockRef ? String(r.unlockRef).slice(0, 40) : '',
          unlockNote: String(r.unlockNote || '').slice(0, 60),
          npcs: (r.npcs || []).filter(id => scriptNpcs.some(n => n.id === id)),
          shops: [],
          scene: { gridWidth: gw(r.scene && r.scene.gridWidth), gridHeight: gh(r.scene && r.scene.gridHeight),
            obstacles: Array.isArray(r.scene && r.scene.obstacles) ? r.scene.obstacles.slice(0, 12) : [],
            spawns: [] }
        }));
        /* 兜底（**不是主路径**）：提示词已明确要求"同一大区域下的子区域必须连成一片"，
           模型偶尔还是漏 —— 那就就地补一条通往**父区域**的 `links`，别让本地层出现孤点。
           与"内置数据"的区别：内置数据走 `verifyChapters` 的 **E4 报错**（作者去修表），
           LLM 产物走**自动兜底**（玩家不该为模型的疏忽买单）。 */
        OD.connectSubRegions(out);
        return out;
      },
      fallback: fallbackRegions },
    // 2026-09-11 第 6 模块：龙套池（世界能生长——但仍是"从档案里引用 id"，不是凭空造实体）
    { key: 'bitparts', title: '龙套池', sys: baseSys,
      usr: '生成群众龙套池 JSON：{ bitparts: [{ id, name, role, desc, region }] }。' +
        '这是**无名配角池**——DM 在叙事里需要临时路人时从池中取用（"街角的乞丐""码头脚夫"），' +
        '它不占正式 NPC 预算，所以可以多给：20~30 条。' +
        'id 必须以 bp- 开头（英文短横线 + 数字/词）；name 是市井小名（如 "瘸腿的老陈" "卖鱼的阿婆"）；' +
        'role 一句话职业（乞丐/脚夫/信使/醉汉/看门人/小贩/更夫/船工/工匠/伙计…）；' +
        'desc 一句话外貌或神态特征；region 留空字符串即可（系统按需分配）。' +
        '不要写重要剧情人物、不要写怪物、不要写有名字的档案 NPC。',
      // 2026-09-12：校验逻辑抽到 normalizeBitparts，与"按需生成"共用同一份（设计决定④）
      parse: data => normalizeBitparts(data, { limit: 30 }),
      fallback: fallbackBitparts }
  ];
  /* 剧本自带区域 ⇒ **不请求区域模块**（省一次请求，更重要的是别让 LLM 的舞台表覆盖剧本的） */
  if (useScriptRegions) {
    const ri = MODULES.findIndex(m => m.key === 'regions');
    if (ri >= 0) MODULES.splice(ri, 1);
    P('regions-done', '区域沿用剧本自带的 ' + scriptOwnRegions + ' 个舞台（不请求区域模块）');
  }

  /* ---- 并发执行：每模块独立重试 ×3（600ms 间隔），失败 → 该模块模板兜底（不整体重试） ---- */
  P('start', prior ? '重新生成失败模块…' : '开始生成冒险档案…');
  const priorMods = (prior && prior.mods) || null;
  const results = await Promise.allSettled(MODULES.map(async m => {
    // 手动重试：已成功的模块沿用上轮原始数据（不发请求）——只有失败模块走下面的重试循环
    if (priorMods && priorMods[m.key] && priorMods[m.key].data != null) {
      P(m.key + '-done', m.title + '沿用上轮结果（仅重试失败模块）');
      return { key: m.key, data: priorMods[m.key].data, reason: '' };
    }
    let lastFail = '';   // 2026-09-10：模块失败原因收集（chat onFail 回调；chat 返回但校验不过 = 内容原因）——供 UI 结果态明细
    for (let attempt = 0; attempt < 3; attempt++) {
      P(m.key, m.title + '（API 请求 ' + (attempt + 1) + '/3）');
      try {
        const txt = await OD.llm.chat([{ role: 'system', content: m.sys }, { role: 'user', content: m.usr }],
          { json: true, onFail: why => { lastFail = why; }, tag: '建团·' + (m.title || m.key) });   // 2026-08-31 maxTokens 走设置面板；2026-09-28 tag = 模块名
        let parsed = null, why = '';
        if (txt == null) { why = lastFail || 'API 无响应'; }   // chat 失败 → 原因在 onFail 回调
        else {
          const obj = OD.llm.extractJson(txt);
          parsed = obj ? m.parse(obj) : null;
          why = obj ? '内容校验未通过（字段缺失或引用非法）' : '响应未包含合法 JSON';
        }
        if (parsed) { P(m.key + '-done', m.title + '校验通过'); return { key: m.key, data: parsed }; }
        lastFail = why;
      } catch (e) {
        console.error('LLM 档案生成 ' + m.title + ' 第 ' + (attempt + 1) + ' 次异常', e);
        lastFail = lastFail || ((e && e.message) || String(e));
      }
      P('retry', m.title + '失败（' + OD.llm.classifyFail(lastFail).label + '），自动重试 ' + (attempt + 1) + '/3…');
      await new Promise(r => setTimeout(r, 600));   // 失败重试间隔（401/网络错误时 UI 不闪烁）
    }
    P(m.key + '-done', m.title + '失败（重试耗尽）——该模块模板兜底');
    return { key: m.key, data: null, reason: lastFail };
  }));
  // 2026-09-10：llmFails = 失败模块明细（保序：key/title/kind/label/hint/reason）——结果态醒目提示 + 手动重试
  const fails = [];
  results.forEach((r, i) => {
    const v = r.status === 'fulfilled' ? r.value : null;
    if (v && v.data == null) {
      const k = OD.llm.classifyFail(v.reason || '未知原因');
      fails.push({ key: v.key, title: MODULES[i].title, kind: k.kind, label: k.label, hint: k.hint, reason: k.reason });
    } else if (r.status === 'rejected') {
      const k = OD.llm.classifyFail('模块执行异常');
      fails.push({ key: MODULES[i].key, title: MODULES[i].title, kind: k.kind, label: k.label, hint: k.hint, reason: '模块执行异常' });
    }
  });
  // 2026-09-10：_mods = 各模块原始数据快照（整合前 clone——整合层会 mutate 数组元素）——手动重试时成功模块沿用
  const mods = {};
  results.forEach((r, i) => {
    const v = r.status === 'fulfilled' ? r.value : null;
    mods[MODULES[i].key] = { data: (v && v.data != null) ? JSON.parse(JSON.stringify(v.data)) : null };
  });
  const got = key => { const r = results.find(x => x.status === 'fulfilled' && x.value && x.value.key === key); return r && r.value ? r.value.data : null; };
  P('integrate', '全部模块返回——校验 + 整合（引用回填 / 单模块兜底）');

  /* ---- 整合层（跨模块引用系统兜底，不依赖 LLM 跨请求记忆） ---- */
  // ① NPC：剧本提取 + LLM 补充；LLM 失败 → 内置补齐（仅填预算缺口）
  let npcs = scriptNpcs.concat(got('npc') || []);
  if (!npcs.length) {
    npcs = scriptNpcs.concat(fallbackNpcs());
    /* 2026-09-25：**内置兜底 NPC 是我们自己补的人**——它们天生没有 region，于是每次都被算进
       "N 个 NPC 没能解析所属区域"的告警里，可那不是数据问题（用户看到「梅拉（没写所属区域）」
       只会以为书里漏了字段）。给它们打临时标记，⑤ 算完区域后回填 region 并从告警名单里剔除。 */
    npcs.forEach(n => { if (!n.region) n.__pad = true; });
  }
  // 注：NPC 法术/子职业/专长/背包补全（2026-08-31 用户定稿）在 game.js begin() 单点执行——
  // 只改会话副本不改档案库：同一档案每次开团全量随机，存档/落库保持纯净
  // ② 遭遇：LLM 或模板
  const encounters = got('encounters') || fallbackEncounters();
  // ③ 任务物品：LLM 或模板
  const questItems = got('items') || fallbackItems();
  // ④ 任务链：LLM 或模板；main 保证 + encounterId 按序回填（并发下 LLM 无法跨模块引用——系统兜底关联，任务推进触发对应战斗）
  let quests = got('quests') || [];
  if (!quests.length) quests = fallbackQuests(npcs.map(n => n.id), encounters.map(e => e.id));
  if (!quests.some(q => q.main)) quests[0].main = true;
  const encIds = new Set(encounters.map(e => e.id));
  let encCursor = 0;
  quests.forEach(q => (q.steps || []).forEach(st => {
    if (!st.encounterId || !encIds.has(st.encounterId)) {   // 幻觉引用丢弃 + 空缺按序回填
      st.encounterId = encounters.length ? encounters[encCursor++ % encounters.length].id : undefined;
    }
  }));
  quests.forEach(q => { q.npcLinks = (q.npcLinks || []).filter(id => npcs.some(n => n.id === id)); });
  // ⑤ 区域：**剧本自带的优先**（区域 = 冒险级舞台，归剧本）；剧本没有才用 LLM / 模板
  //    npcs/shops 归属走 `OD.assignNpcsToRegions`（三级 + 兜底名单回报，不再"静默塞进第一个区域"）
  let regions = useScriptRegions ? JSON.parse(JSON.stringify(scriptRegions)) : (got('regions') || []);
  if (!regions.length) regions = fallbackRegions(npcs.map(n => n.id), npcs.filter(n => n.merchant).map(n => n.id));
  const npcIds = new Set(npcs.map(n => n.id));
  const itemIds = new Set(questItems.map(q => q.id));
  const asg = OD.assignNpcsToRegions(regions, npcs);
  if (OD.rehomeNpcsToSubRegions) OD.rehomeNpcsToSubRegions(regions, npcs);   // 2026-09-26 用户第 4b 项：大区域不挂 NPC
  /* 内置兜底 NPC（`__pad`）：归属由我们按"人数最少的区域"定，**不算"没能解析"**
     —— 回填 `region` 后从 `asg.fallback` 里剔除，告警就只剩真正需要用户去修的人。 */
  const padIds = new Set(npcs.filter(n => n.__pad).map(n => n.id));
  if (padIds.size) {
    npcs.forEach(n => {
      if (!n.__pad) return;
      const host = regions.find(r => (r.npcs || []).indexOf(n.id) !== -1);
      if (host) n.region = host.id;
      delete n.__pad;
    });
    asg.fallback = asg.fallback.filter(id => !padIds.has(id));
  }
  regions.forEach(r => {
    r.npcs = r.npcs.filter(id => npcIds.has(id));
    r.shops = Array.from(new Set(r.shops)).filter(id => npcs.some(n => n.id === id && n.merchant));
    if (r.unlockType === 'item' && r.unlockRef && !itemIds.has(r.unlockRef)) r.unlockRef = '';
    if ((r.unlockType === 'battle' || r.unlockType === 'kill') && r.unlockRef && !encIds.has(r.unlockRef) && !npcIds.has(r.unlockRef)) r.unlockRef = '';
  });
  /* 2026-09-24 ⑤ 复杂度等级：遭遇**按区域铺开**。
     遭遇模块与区域模块是并发的（LLM 拿不到区域 id），parse 里只能全部 `region:'r1'` ⇒
     "每个区域至少 N 场"落不到实处（前几章全挤在起始区域，后面区域空着——正是"内容量与时长脱钩"的一半）。
     ⚠ 2026-09-24 补修：**只重排"区域 id 无效"的那些遭遇**。原实现无条件 `e.region = regions[i % n].id`，
     会把**剧本作者写好的遭遇归属**（四章导入里每场遭遇都带正确 region）整个洗掉。 */
  if (regions.length) {
    const rid = new Set(regions.map(r => r.id));
    let cur = 0;
    encounters.forEach(e => {
      if (!e.region || !rid.has(e.region)) e.region = regions[cur++ % regions.length].id;
    });
  }
  /* 2026-09-26 用户第 10 项：**CR 遭遇组物化成预设遭遇**（剧情组带章节，走同一条消费链路）。
     书（`wb`）是权威来源；物化失败不拖垮建团。 */
  try {
    OD.encounterSetsToEncounters(wb, regions, OD.regionLevel(script)).forEach(e => {
      if (!encounters.some(x => x.id === e.id)) encounters.push(e);
    });
  } catch (e) { /* 遭遇组物化失败不拖垮建团 */ }

  // ⑥ 龙套池（2026-09-11）：无名配角——**不进 npcs 数组、不进 region 自动归属**（上面 ②/⑤ 的循环都不碰它），
  // DM 通过 spawn 按需取用才登场。区域 id 对不上就置空 = 不限区域（regions 是并发模块，LLM 拿不到区域 id）
  let bitparts = got('bitparts') || [];
  if (!bitparts.length) bitparts = fallbackBitparts();
  const regionIds = new Set(regions.map(r => r.id));
  bitparts.forEach(b => { if (b.region && !regionIds.has(b.region)) b.region = ''; });

  P('done', prior ? '档案生成完成——失败模块已重试，整合覆盖落库' : '档案生成完成——校验通过，落库');
  /* 2026-09-25：兜底名单明细（**诊断用**）——告警据此逐条说清"谁、原本写的是什么"。
     `asg.fallback` 就是 `assignNpcsToRegions` 三级都解析不到的那批（含"根本没写区域"的）。 */
  const npcFallbackList = asg.fallback.map(id => {
    const n = npcs.find(x => x && x.id === id) || {};
    return { id, name: n.name || '', raw: n.regionRaw || '' };
  });
  /* ⚠ 归属算完就把"解析不到的原始写法"从 NPC 上清掉：`npc.region` 的契约是**区域 id**，
     留着"码头区"这种悬空文本会污染下游（会话层/编辑器下拉/客机镜像）。诊断信息已经收进 npcFallbackList。 */
  asg.fallback.forEach((id, i) => {
    const n = npcs.find(x => x && x.id === id);
    if (!n) return;
    if (npcFallbackList[i].raw) n.region = '';
    delete n.regionRaw;   // 诊断值不入档（npcFallbackList 已带走）
  });
  if (asg.fallback.length) {
    const detail = npcFallbackList.slice(0, 8).map(x => x.id +
      (x.raw ? '（写的是「' + x.raw + '」）' : '（没写所属区域）'));
    console.warn('⚠ ' + asg.fallback.length + ' 个 NPC 的所属区域解析不到，已按"当前人数最少的区域"分配：' +
      detail.join('、'));
  }
  const camp = {
    id: (prior && prior.id) || ('camp-' + Date.now()),   // 手动重试沿用原 id（saveCampaign 覆盖原条目，campaignId 引用不变）
    scriptId: script.id, worldbookId: wb.id,
    scope: sc.tier, regionLevel: region,
    worldSummary: (wb.entries || []).map(e => e.name + '——' + e.content.slice(0, 60) + '…'),
    npcs, questItems, encounters, regions, quests, bitparts,
    createdAt: Date.now(), llmGenerated: true
  };
  // 2026-09-10：非枚举挂载（不进存档 JSON / update 分支整包拷贝——结果态提示与手动重试读）
  //   llmFails 失败模块明细（空 = 全绿）；_mods 各模块原始数据（重试时成功模块沿用、仅失败模块重发）
  // 2026-09-24 新增：llmModules 本次实际跑了几个模块（剧本自带区域时是 4 而非 5——结果态文案按它算，别写死 /5）
  //               npcFallback 归属解析不到被兜底进第一个区域的 NPC 数（>0 要在建团结果态说出来）
  Object.defineProperty(camp, 'llmFails', { enumerable: false, value: fails });
  Object.defineProperty(camp, '_mods', { enumerable: false, value: mods });
  Object.defineProperty(camp, 'llmModules', { enumerable: false, value: MODULES.length });
  Object.defineProperty(camp, 'npcFallback', { enumerable: false, value: asg.fallback.length });
  /* 2026-09-25：兜底名单明细（**诊断用，不进存档**）——建团告警据此逐条说清
     "谁、原本写的是什么、建议改成哪个区"。只存 id/名字/原写法，建议由调用方按区域表现查。 */
  Object.defineProperty(camp, 'npcFallbackList', { enumerable: false, value: npcFallbackList });
  Object.defineProperty(camp, 'scriptRegions', { enumerable: false, value: useScriptRegions ? scriptRegions.length : 0 });
  return camp;
}

/* ---------------- 对外入口 ---------------- */
OD.llmGenerateCampaign = (script, scope, worldbookId, onProgress) => campaignGen(script, scope, worldbookId, onProgress, null);
/** 手动重试（结果态按钮）：仅重发失败模块（成功模块沿用 prevCamp._mods——不发请求），成功后覆盖落库 */
OD.llmRetryCampaign = (prevCamp, script, scope, worldbookId, onProgress) =>
  campaignGen(script, scope, worldbookId, onProgress,
    (prevCamp && prevCamp._mods) ? { mods: prevCamp._mods, id: prevCamp.id } : null);

if (typeof module !== 'undefined' && module.exports) module.exports = OD;
