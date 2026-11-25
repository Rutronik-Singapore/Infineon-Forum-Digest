@echo off
cd /d "%~dp0"

start "Infineon Review Server" cmd /k "npm.cmd run review"

timeout /t 3 /nobreak >nul

start "" "http://127.0.0.1:3000"