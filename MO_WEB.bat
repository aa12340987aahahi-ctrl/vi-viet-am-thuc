@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Vi Viet & Am Thuc - May chu Web
echo ====================================================
echo   DANG KHOI DONG WEB VI VIET & AM THUC...
echo   (Vui long KHONG tat cua so den nay khi dang xem web)
echo ====================================================
echo.
where node >nul 2>nul
if errorlevel 1 (
    echo [LOI] May tinh chua cai Node.js!
    echo Hay tai va cai Node.js tai: https://nodejs.org
    pause
    exit /b 1
)
if not exist "node_modules" (
    echo Dang cai dat thu vien lan dau...
    call npm install
)
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:3000/"
node server.js
pause
