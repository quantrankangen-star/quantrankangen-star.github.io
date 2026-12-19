@echo off
chcp 65001 >nul
title F&B Shop - dang chay (dong cua so nay de tat)
cd /d "%~dp0app"
if not exist data mkdir data
set HOST=0.0.0.0
if "%PORT%"=="" set PORT=3000
echo Dang khoi dong phan mem... Trinh duyet se tu mo trang Quan tri.
echo Tai khoan thu: admin / admin123   (tieu nhi: tieunhi / tieunhi123)
start "" /b cmd /c "timeout /t 4 /nobreak >nul & start http://localhost:%PORT%/admin"
"%~dp0runtime\node.exe" --env-file-if-exists=.env --disable-warning=ExperimentalWarning server\index.js
echo.
echo Phan mem da dung. Neu co loi o tren, hay chup man hinh gui ky thuat.
pause
