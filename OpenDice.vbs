' ============================================================
' OpenDice.vbs · 隐藏启动本机服务并打开游戏（2026-10-17 转型 M0）
' ------------------------------------------------------------
' 玩家双击本文件：
'   1) 若已有本机服务（.run/port + /api/app/$ping 通）→ 直接开浏览器；
'   2) 否则隐藏启动 node server\server.js --auto-port（优先 runtime\node.exe）；
'   3) 等 .run/port 出现，读端口，打开 index.html?port=<port>；
'   4) 失败弹 MsgBox + 写 logs\launcher.log。
'   5) 2026-10-17 真测前：注册 opendice://start（HKCU），浏览器按钮可无标签页启动服务；
'      协议带 start 参数时**只启动服务、不打开游戏页**（旧页面会自己轮询重连）。
' ⚠ This launcher opens the GAME page only; the web console is never opened automatically.
' ⚠ 用英文提示，避免 VBS 编码（UTF-8/ANSI）导致中文乱码。
' ============================================================
Option Explicit

Dim fso, sh, dir, port, nodeExe, cmd, i, url, logFile, q, rc, arg, startOnly
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
q = Chr(34)
logFile = dir & "\logs\launcher.log"
arg = ""
If WScript.Arguments.Count > 0 Then arg = LCase(Trim(WScript.Arguments(0)))
startOnly = (InStr(arg, "opendice://start") = 1)

Sub WriteLog(msg)
  On Error Resume Next
  Dim f
  If Not fso.FolderExists(dir & "\logs") Then fso.CreateFolder dir & "\logs"
  Set f = fso.OpenTextFile(logFile, 8, True)
  f.WriteLine Now & "  " & msg
  f.Close
  On Error GoTo 0
End Sub

Sub Fail(msg)
  WriteLog "FAIL: " & msg
  If Not startOnly Then MsgBox "OpenDice: " & msg, 16, "OpenDice"
  WScript.Quit 1
End Sub

Function ReadPort()
  On Error Resume Next
  Dim p
  ReadPort = ""
  If fso.FileExists(dir & "\.run\port") Then
    Dim f
    Set f = fso.OpenTextFile(dir & "\.run\port", 1, False)
    p = Trim(f.ReadLine)
    f.Close
    ReadPort = p
  End If
  On Error GoTo 0
End Function

Function Ping(portNo)
  On Error Resume Next
  Dim http
  Ping = False
  Set http = CreateObject("MSXML2.XMLHTTP")
  http.Open "GET", "http://127.0.0.1:" & portNo & "/api/app/$ping", False
  http.Send
  If http.Status = 200 Then Ping = True
  If Err.Number <> 0 Then Ping = False
  On Error GoTo 0
End Function

Sub OpenGame(portNo)
  Dim u
  u = "file:///" & Replace(dir, "\", "/") & "/index.html?port=" & portNo
  WriteLog "open " & u
  sh.Run u, 1, False
End Sub

' 2026-10-17：把 opendice://start 注册到 HKCU（无需管理员）。浏览器点「启动服务」时
' wscript 会带 %1 调本文件；startOnly 模式只起服务，不新开游戏页。
Sub RegisterProtocol()
  On Error Resume Next
  Dim cmdKey
  cmdKey = q & "wscript.exe" & q & " //B " & q & dir & "\OpenDice.vbs" & q & " " & q & "%1" & q
  sh.RegWrite "HKCU\Software\Classes\opendice\URL Protocol", ""
  sh.RegWrite "HKCU\Software\Classes\opendice\FriendlyTypeName", "OpenDice local server"
  ' ⚠ 末尾反斜杠 = 写 command 键的“默认值”；少了它会写成 shell\open 下名为 command 的值
  sh.RegWrite "HKCU\Software\Classes\opendice\shell\open\command\", cmdKey
  If Err.Number <> 0 Then
    WriteLog "register protocol failed: " & Err.Description
    Err.Clear
  Else
    WriteLog "register protocol ok"
  End If
  On Error GoTo 0
End Sub

Function FindFreePort()
  ' 仅用于已陈旧 .run/port 时的兜底：让服务器自己 --auto-port；这里不需要猜。
  FindFreePort = 0
End Function

RegisterProtocol

' 已有服务：直接开（协议 start-only 时直接复用并退出，不抢开新标签）
port = ReadPort()
If port <> "" Then
  If Ping(port) Then
    WriteLog "existing server on " & port
    If startOnly Then
      WriteLog "start-only: reuse existing"
    Else
      OpenGame port
    End If
    WScript.Quit 0
  End If
End If

' 清理陈旧运行标记（只清已经 ping 不通的）
On Error Resume Next
If fso.FileExists(dir & "\.run\port") Then fso.DeleteFile dir & "\.run\port", True
If fso.FileExists(dir & "\.run\closed.json") Then fso.DeleteFile dir & "\.run\closed.json", True
On Error GoTo 0

' 选 node：优先 runtime\node.exe（便携），否则 PATH 里的 node
nodeExe = "node"
If fso.FileExists(dir & "\runtime\node.exe") Then nodeExe = q & dir & "\runtime\node.exe" & q
If nodeExe = "node" Then
  rc = sh.Run("cmd /c node --version >nul 2>&1", 0, True)
  If rc <> 0 Then
    Fail "Node.js not found. Please put node.exe in runtime\node.exe or install Node.js."
  End If
End If

cmd = "cmd /c cd /d """ & dir & """ && " & nodeExe & " server\server.js --auto-port"
WriteLog "start " & cmd
On Error Resume Next
sh.Run cmd, 0, False
If Err.Number <> 0 Then
  Fail "failed to start local server. See logs\launcher.log"
End If
On Error GoTo 0

' 等端口（最多 15s）；读到端口还要 ping 通，避免 .run/port 已写但服务没就绪/是陈旧值
port = ""
For i = 1 To 60
  WScript.Sleep 250
  port = ReadPort()
  If port <> "" Then
    If Ping(port) Then Exit For
    port = ""
  End If
Next

If port = "" Then
  Fail "local server did not start in 15s. Check logs\launcher.log and logs\server-*.jsonl."
End If

If startOnly Then
  WriteLog "start-only: server on " & port
Else
  OpenGame port
End If
WScript.Quit 0
