@echo off
chcp 65001 >nul
title F&B Shop - link HTTPS cho dien thoai (dong cua so nay de tat link)
cd /d "%~dp0app"
if "%PORT%"=="" set PORT=3000
"%~dp0runtime\node.exe" scripts\tunnel.js %PORT%
pause
