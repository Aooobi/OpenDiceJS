# 内容包格式（草案 · R1 交付）

> 状态：**草案**。安装器/运行时/验收脚本在 R1 落地；本文先定格式与边界，避免实现时反复改。
> 公开仓不托管第三方内容，也不内置第三方下载链接。

## 1. 为什么需要

公开仓只带 SRD + 3 篇演示。玩家想要更多怪物/法术/物品/手册/模组，就装**内容包**；
内容包放在本机，不进仓库，来源与许可由玩家/分享者负责。

## 2. 容器

沿用 .odpack 的 tar.gz + manifest + SHA-256 校验；内容包使用独立的 pack.json。

    <pack>/
      pack.json
      index.js
      rules.js          （可选：额外子职业/专长/背景/种族）
      spells.js         （可选）
      skills.js         （可选）
      items.js          （可选）
      scrolls.js        （可选）
      monsters/index.js （可选：轻索引）
      monsters/<chunk>.js
      phb.js            （可选：手册文档）
      art/…             （可选）
      LICENSE
      CREDITS.md

安装根：data/packs/<id>/（本机数据）。公开仓内置 T0：content-packs/srd-2014/。

## 3. pack.json

    {
      "format": "opencontent",
      "version": 1,
      "id": "full-2014",
      "name": "5e 2014 全量内容包",
      "kind": "content",
      "edition": "2014",
      "license": "user-provided",
      "source": { "url": "", "author": "", "homepage": "", "note": "" },
      "attribution": "",
      "counts": { "monsters": 3655, "items": 1935, "spells": 392, "phb": 112 },
      "entry": "index.js",
      "files": [ { "path": "index.js", "size": 1234, "sha256": "…" } ]
    }

kind：content（可叠加）/ adventure（冒险书）/ assets（纯素材）。
adventure 走现有 book.json + 章节；content 走运行时注册；assets 只登记文件。

## 4. 安装与校验

- 只接受 gzip/tar；路径白名单；拒绝 ../、绝对路径、符号链接；
- files 必须全部列出且 SHA-256 匹配；包内不得有未登记文件；
- 解压 ≤ 256MB、文件 ≤ 5000；
- staging → 校验 → rename 原子落盘；失败清理，不留半份；
- URL 安装只允许 http/https，服务端下载，可选 SHA-256，超时/大小限制；
- 安装前用户勾选“我确认来源可信（内容包会执行 JS）”；
- 不自动启用新包；可一键停用/删除。

## 5. 运行时

- 单一 core：SRD 或全量 core（公开仓只允许 SRD）；
- rules/spells/skills/items/scrolls/phb 可叠加，按 id/name 去重；
- 怪物：轻索引 + 按来源分块懒加载；chunk 基址随包；
- 来源徽章：官方 / SRD / 包名；
- 加载失败显示错误，不崩页，基础内容仍可用。

## 6. 验收台账

安装后记录：id、SHA-256、体积、条数、来源、许可、安装时间、自检结果。
verify-pack.js：条数对账 + 首/中/尾查询 + 标准仗 + 法术施放样例。
应用内自检：注册/查询/技能转换；完整战斗由 verify-pack 在发布前跑。

## 7. 分发

- 仓库不托管第三方包、不内置链接；
- 玩家可：选本地文件 / 粘贴 URL（本机服务下载）/ 手动放入 content-packs/local/；
- T0（SRD/演示）随仓库；T1 玩家自备；T2/T3 社区自办。

## 8. 安全

内容包是可执行 JS。只装信任来源；不要装来路不明的包；服务端做静态扫描（fetch/XMLHttpRequest/WebSocket/localStorage/eval/new Function/import/require），但这不是沙箱。
