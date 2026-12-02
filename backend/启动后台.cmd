@echo off
chcp 65001 >nul
cd /d "%~dp0"
if "%PORT%"=="" set PORT=8788
echo 正在启动 ProductReel 后端……
echo 前端页面: http://127.0.0.1:%PORT%/
echo 管理后台: http://127.0.0.1:%PORT%/admin
node src/server.js
echo.
echo 服务已停止。按任意键关闭窗口。
pause >nul
