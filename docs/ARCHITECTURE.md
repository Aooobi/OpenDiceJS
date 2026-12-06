# 架构 · OpenDiceJS

## 1. 零构建

- 没有 npm、没有打包器、没有 ES module；
- 每个文件是普通 script，开头 var OD = window.OD || {};，往 OD 上挂模块；
- index.html 的 script 顺序就是依赖顺序；
- 跨模块调用只走 OD.xxx；规则层 js/combat-core.js 额外写 module.exports，便于 Node 单测。

## 2. 分层

| 层 | 文件 | 职责 |
|---|---|---|
| 规则 | js/combat-core.js | 战斗状态唯一真源：先攻/动作/伤害/状态/死亡；零 DOM |
| 战斗视图 | js/battle.js | 五区渲染、点地移动、技能条、动画、反应窗口 |
| 游戏/LLM | js/game.js、js/llm.js、js/prompts.js | DM 合并请求、阶段队列、冒险流程、提示词 |
| 数据 | js/data*.js、js/spells*.js、js/items*.js、js/monsters*.js、js/phb.js | 内容数据（公开仓只放 SRD） |
| 持久化 | js/store.js、js/kv-store.js、server/data-core.js | 同步 KV 门面、落盘、存档、备份/GC |
| 本机服务 | server/server.js、server/*-core.js | 数据/源文本/音乐/存图/日志/多人转发 |
| UI 外壳 | js/app.js、js/panel-*.js、css/v6-*.css | 路由、面板、主题、浮层 |
| 内容包 | js/pack-runtime.js（R1） | 安装/校验/注册/懒加载 |
| 工具 | js/tools/ | 生成器、守卫、审计、打包 |

## 3. 数据流（跑团）

    玩家输入
      → game.js 阶段队列 / 选项
      → 合并式 LLM 请求（llm.js + prompts）
      → DM 回传 narrative / worldDelta / 选项
      → game.js 应用世界变化（NPC/区域/任务/日志）
      → 战斗时交 combat-core（规则）
      → battle.js 渲染
      → store.js 自动存档

## 4. 数据流（图鉴）

    OD.MONSTERS / OD.SPELLS / OD.ITEMS / OD.PHB
      → codex（R3 只读层；当前由 panel-database 兼任）
      → 列表/筛选/搜索/分页
      → 详情（字段模型 + 来源/SRD 徽章）

## 5. 内容边界

- 公开仓只带 SRD + 自写演示；
- 非 SRD 内容走内容包（玩家本地）；
- 生成器读本机 dnd参考文件/，但不把内容写进公开仓；
- 内容包 = pack.json + SHA-256 + 文件白名单 + 原子安装；
- 仓库不内置第三方下载链接。

## 6. 本机服务

- 只监听回环；token 保护 /api/app、/api/data、/api/src、/api/art、/api/music、/api/llmlog、/api/logs；
- 游戏页 file:// 直开时通过 127.0.0.1 探测端口；
- 无服务时 store 退化为内存，页面明确提示“不落盘”。

## 7. 版本

- 内部 v=YYYYMMDDgr###；公开版本 v0.x.y；
- 新增 js/css 必须同步 index.html 的版本串；
- 公开仓首个 tag 建议 v0.1.0-open。

## 8. 测试

- 每个文件自带 ok/eq/contains 计数 + process.exit；
- 日常：单文件快套件 + 守卫；
- 全量 battle-flow 30–50 分钟，只在冻结代码后手动派发；
- 真 DOM 守卫：verify-database-panel / verify-themes / verify-battle-restore / verify-reaction-panel / ui-audit。
