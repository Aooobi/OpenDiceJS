# R3 懒人包构建

这里放 Windows 便携版（OpenDiceJS.exe 启动器 + runtime/node.exe + app/）的源码与构建脚本。

## 结构

    OpenDiceJS-lazy/
      OpenDiceJS.exe           启动器（C#，约 9KB）
      runtime/node.exe         便携 Node
      app/                     公开构建（index.html/js/css/server/content-packs/docs/README）
      README.md                完整 README（根目录，方便玩家第一眼看到）
      使用说明.txt              房主/客机/Radmin LAN/防火墙

## 构建

需要：

- Windows + .NET Framework 4.x 的 csc.exe（Win10/11 自带）；
- Node（构建时用，运行时会复制进 runtime/）；
- 公开树（与本仓库同级，或当前仓库根）。

    powershell -ExecutionPolicy Bypass -File packaging\build-lazy-pack.ps1

脚本会：

1. 找公开树（优先同级 OpenDiceJS-public，否则当前仓库根）；
2. 找 node.exe（PATH 或 -Node 参数）；
3. 编译 OpenDiceJS-Launcher.cs 到 packaging/out/OpenDiceJS.exe；
4. 生成同级 OpenDiceJS-lazy；
5. 生成同级 OpenDiceJS-lazy-<版本>.zip。

可覆盖参数：-Source / -Target / -Node / -Zip。

## 启动器

- 双击：启动 app\server\server.js --auto-port，等 .run/port + ping，打开 Edge --app；
- --server：只启动服务（保留控制台，适合专用主机）；
- --no-browser：只启动服务（隐藏）。

启动器不是单文件游戏：必须和 runtime/、app/ 同目录；分发 zip，不要只发 exe。

## 验收

- 干净 Windows 10/11，无 Node/项目数据，解压；
- 双击 exe：服务启动 + 游戏窗口；
- 单机 SRD 角色 + 演示书；
- 两台机器同一 Radmin LAN：A 开房，B 加入；B 再开房，A 加入；
- 防火墙允许专用网络；不要映射公网。

## README 入口

- 包根目录：README.md / 使用说明.txt
- 联机：docs/MULTIPLAYER.md
- 懒人包：docs/LAZY-PACK.md
- GitHub Releases 下载页应把 README / 使用说明链接放第一行。
