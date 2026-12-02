@echo off
cd /d "%~dp0"
node cli.mjs demo
if errorlevel 1 (
 pause
 exit /b 1
)
start "" "%~dp0evidence\report.html"
pause
