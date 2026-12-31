@echo off
chcp 65001 >nul
title CineFlow - DSH 会话 NUL 清理
cd /d "%~dp0.."

echo.
echo 请先完全退出 DSH（DeepSeek Harness）窗口，再按任意键开始清理。
echo 正在运行的会话无法改写。
echo.
pause >nul

node "%~dp0dsh-session-sanitize.cjs" --all --apply

echo.
echo 清理完成。请重新启动 DSH，再用原先报 400 的 API 对话验证。
echo 若需要回滚：node scripts\dsh-session-sanitize.cjs --restore ^<sessionId^>
echo.
pause
