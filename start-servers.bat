@echo off
cd /d "%~dp0"
title OpenDice2D-GameServer
echo ================================================
echo   Players: double-click OpenDice.vbs (hidden server + browser)
echo   Developers: this window shows live logs; close it to stop the server.
echo ================================================
echo   OpenDice2D Game Server
echo   ws://localhost:7788  (multiplayer)
echo   Close this window to stop the server.
echo   (If it says the port is busy: a server is already
echo    running - use that one, or run with another port:
echo    node server\server.js 7789)
echo ================================================
echo.
node server\server.js
echo.
echo Server stopped.
pause
