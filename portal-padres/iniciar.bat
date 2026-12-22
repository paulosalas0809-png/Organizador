@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Primero instala Node.js LTS desde https://nodejs.org y vuelve a abrir este archivo. & pause & exit /b 1)
if not exist node_modules call npm install || (pause & exit /b 1)
call npm run build || (pause & exit /b 1)
start "" http://localhost:3000
call npm start
pause
