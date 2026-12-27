@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Cap nhat web len GitHub & Render - Vi Viet & Am Thuc
echo ====================================================
echo   DANG DONG GOI VA DAY CODE MOI LEN GITHUB...
echo   Sau khi day xong, Render se TU DONG cap nhat web!
echo ====================================================
echo.
git add -A
git diff --cached --quiet
if errorlevel 1 (
    git commit -m "Cap nhat giao dien & tinh nang web"
)
git push -u origin main
echo.
if errorlevel 1 (
    echo [CHUA THANH CONG] Hay thu lai hoac gui anh man hinh loi cho tro ly!
) else (
    echo [THANH CONG 100%%] Da day xong len GitHub!
    echo Render se tu dong cap nhat ban online trong khoang 1-2 phut.
)
echo.
pause
