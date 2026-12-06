# 贡献指南 · OpenDiceJS

OpenDiceJS 是一个零依赖、零构建的浏览器 D&amp;D 5e（2014）跑团工具。
代码是普通 script + 全局 window.OD；没有打包器、没有 npm install。

> **当前是预发布源码快照**：公开运行版（index.html + SRD engine）还在 R2。
> 你可以先读源码、提设计、补文档、做内容包格式；直接“跑起来”要等 R2。

## 你可以帮什么

- R1：内容包运行时、安装器、验收台账；
- R2：公开数据装配、SRD engine、公开 index、发布验收；
- UI/可访问性：截图审计、键盘/焦点、窄屏、空态；
- 规则：combat-core 战斗规则与测试（必须带测试）；
- 文档：架构、内容包格式、玩家上手、FAQ；
- 内容包制作：用 pack.json 打包自己的冒险/怪物/法术（不要提交正文到本仓库）。

## 环境

- Node.js 22 / 24（测试与生成器用；运行时不依赖 Node）。
- 不需要 npm install；不要引入依赖。
- Windows 上可用 OpenDice.vbs；其他平台用 node server/server.js + 浏览器打开 index.html。

## 代码风格

- 2 空格缩进；注释与文档用简体中文。
- 新文件顶部写职责 / 日期 / 决策来源。
- 规则改动只改 js/combat-core.js，并带 combat-core.test.js；视图层不复制规则。
- 用户可控文本进 innerHTML 必须转义（OD.ui.esc / escAttr）。
- 不要为了“规范”重命名短变量（OD / B / cur / mp 是项目惯例）。
- 新增 js/css 文件要同步 index.html 的加载顺序；版本串统一 bump。

## 内容边界（硬约束）

不要提交：

- 任何非 SRD 的规则文本、玩家手册全文、模组正文；
- 抓取/上传的图片、BGM、音效；
- 玩家存档、角色数据、真实 API Key、内网 IP、绝对路径；
- 第三方内容包本体或其下载链接。

内容包是**玩家本地数据**；官方仓库只提供格式、工具、SRD 与自写演示。

## 测试

当前源码快照还没有公开数据装配，很多测试需要完整本地数据，不能直接全跑。
R2 之后会提供公开树测试清单。现在可做：

    node js/tools/scan-secrets.js

R1/R2 完成后应加跑：

    node js/tools/check-dom.js
    node js/tools/verify-database-panel.js
    node js/tools/verify-themes.js --no-shots
    node js/test/combat-core.test.js

不要随便跑 30–50 分钟的全量战斗回归；需要时由维护者手动派发。

## 提交 PR

1. 先开 issue 说清楚要解决什么（小改动可以直接 PR）；
2. 一个 PR 只做一件事；
3. 说明：改了什么 / 为什么 / 怎么验；
4. CI 绿、无未解决 review；
5. 不要 force push、不要改历史。

## 许可

- 代码：MIT；
- 文档 / SRD / 自写演示：CC-BY-4.0；
- 你提交的代码默认按 MIT，文档按 CC-BY-4.0；
- 不要提交你无权授权的内容。

安全问题请走 SECURITY.md，不要开公开 issue。
