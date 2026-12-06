# 懒人包 · Windows 便携版（R3）

> 目标：不想了解项目、只想玩的人，解压 → 双击 → 能单机，也能和朋友联机当房主/客机。
> 这一页也是懒人包里 使用说明.txt 的来源。
>
> **语言：目前只有简体中文；没有英文界面/文档/i18n。**

## 发布要求：README 必须第一眼能看到

- zip 根目录必须有 **使用说明.txt** + **README.md**；
- 下载页第一行放 README / 使用说明的链接；
- 不要只发 OpenDiceJS.exe（它必须和 runtime/app/server/content-packs 同目录）；
- 分享者转发时带上下载页，不要只转 exe。

## 包结构

    OpenDiceJS-<版本>-win64/
      OpenDiceJS.exe            ← 双击启动（房主/客机都用它）
      runtime/node.exe          ← 便携 Node，不需要安装
      app/                      ← 游戏代码 + 公开 index.html
      server/                   ← 本机服务（数据/存档/多人房间）
      content-packs/srd-2014/   ← 开箱 SRD 5.1
      content-packs/demo/       ← 3 篇自写演示
      使用说明.txt
      data/                     ← 首次启动生成（存档/设置/书）

## 回答：exe 需要把东西放同目录吗？

**需要。** 这里的 exe 是一个**启动器**，不是把整个游戏塞进一个文件：

- exe 启动同目录的 runtime/node.exe + app/index.html；
- 读同目录的 content-packs/；
- 在 data/ 写存档/设置；
- 把 exe 单独拖走 = 缺 runtime/app/内容，打不开。

分发给玩家的是**整个 zip**，解压后保持目录结构。不要把 exe 单独发出去。

## 房主/客机同一份包

- 包里已经包含服务端（server/ + runtime/node.exe）；
- 双击 exe 会启动本机服务 + 游戏页；
- 谁都可以在游戏里“创建房间”当房主；
- 谁都可以在游戏里填房主 IP 当客机；
- 不需要另装“服务器版”。

## 第一次启动

1. 解压到**可写目录**（例如 游戏目录/OpenDiceJS；不要放 Program Files）；
2. 双击 OpenDiceJS.exe；
3. Windows 防火墙弹窗：允许“专用网络”；
4. 主菜单 → 开始跑团（单机）或 多人（开房/加入）。

## 联机（局域网 / Radmin LAN）

- 房主：创建房间 → 把界面上的 IP:端口 发给队友；
- 客机：同一个 exe → 填房主 IP:端口 → 加入；
- 跨城市/无公网 IP：双方装 Radmin LAN，加入同一网络，用 Radmin 虚拟 IP；
- 不需要端口映射；不要把端口暴露到公网；
- 双方版本和内容包尽量一致。

详见 docs/MULTIPLAYER.md。

## 更新

- 用新 zip 覆盖旧目录（保留 data/）；
- 不要删 data/，那是存档/设置；
- 内容包放在 content-packs/local/ 或通过设置安装。

## 卸载

- 直接删整个文件夹；
- 存档在 data/，需要保留就先备份。

## 单文件 exe？

不是首选：

- Electron/Tauri/WebView2 单文件体积 100–200MB；
- 需要额外工具链；
- 仍然会在临时目录/AppData 解压内容；
- 便携文件夹更容易调试、备份、换内容包。

如果以后要做安装包，建议用 Inno Setup/NSIS 把整个便携文件夹包成安装器，而不是改游戏架构。

## R3 构建验收

1. 干净 Windows 10/11（无 Node、无项目数据）解压；
2. 双击 exe：服务启动、游戏页打开、无控制台黑窗；
3. 单机：SRD 角色 + 演示书 + 一场战斗；
4. 两台机器（同一 Radmin LAN）：A 开房，B 加入，存档传输完成，A/B 各行动一轮；
5. 关房主 → 房间结束；B 自己开房 → A 能加入；
6. 防火墙拒绝/端口占用/路径含中文/只读目录 的提示是人话；
7. 杀软/SmartScreen：至少给出说明，不静默失败。
