# 治理 · OpenDiceJS

## 当前状态

- 创始维护者因现实世界原因，**不再持续维护**；
- 项目以 MIT 开源，目的是让社区继续使用、研究、修改、分发；
- 官方仓库仍需要一个（或几个）有 write 权限的人来合并 PR、发 release；
- 在找到稳定维护者之前，官方仓库可能长期停留在当前版本。

## 角色

| 角色 | 权限 | 职责 |
|---|---|---|
| Owner / Admin | 仓库设置、成员、删除 | 最终否决、组织归属、账号安全 |
| Maintainer | write / merge | 审 PR、合并、发 release、维护 issue 标签 |
| Triage | triage | 分类 issue、复现、打标签；不能合并 |
| Contributor | fork / PR | 提代码、文档、内容包格式建议 |
| User | 使用 / 提 issue | 反馈、赞助、传播 |

任何人不因“开源”自动获得官方仓库写权限。**fork 不需要许可；合并进官方仓库需要维护者操作。**

## 决策

- 默认 **lazy consensus**：PR 有 1 位维护者 approve、CI 绿、无未解决反对，即可合并。
- 破坏性变更（存档格式、内容包格式、公开 API、许可证）需要至少 2 位维护者同意，并在 CHANGELOG 写迁移说明。
- 争议先讨论；无法达成时由 Owner 或组织管理员裁决。
- 安全漏洞不走公开讨论，见 SECURITY.md。

## 维护者不活跃怎么办

- 连续 90 天无 review/commit/issue 回复，视为不活跃；
- 其他维护者可提议转为 Emeritus，并补新维护者；
- 若 Owner 长期失联：
  - 组织仓库：其他组织管理员可继续；
  - 个人仓库：无法强制转移；社区 fork 继续发展，官方仓库可 Archive 成只读；
- 建议一开始就用 **Organization + 至少 2 位 Admin**，避免单点。

## 怎么加维护者

1. 候选人在 3–5 个 PR/issue 中有稳定、友善的贡献；
2. 现有维护者提名，lazy consensus 通过；
3. 给 write 权限，更新 MAINTAINERS.md；
4. 新维护者先只做 review/merge，1 个月后再给 release 权限；
5. 离职/不活跃：转 Emeritus，保留致谢。

## Release

- 版本号 v0.x.y；公开首个 tag 建议 v0.1.0-open；
- release notes 从 CHANGELOG.md 摘取；
- 发布前必须：CI 绿、scan-secrets 无高危、公开树体积 < 15MB、verify-public 通过；
- 不做 force push / 不改写公开历史。

## 内容与许可

- 代码 MIT；文档/SRD/演示 CC-BY-4.0；
- 第三方内容包由分享者/使用者负责许可；
- 官方仓库不托管第三方内容、不内置第三方下载链接；
- 收到版权投诉：先下架相关链接/内容，再讨论。

## 修改本文件

治理变更走 PR，至少 2 位维护者同意；Owner 保留最终否决。
