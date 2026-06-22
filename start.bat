@echo off
setlocal

cd /d "%~dp0"
title AIMJ Startup

if /i "%~1"=="--check" goto check

where node >nul 2>nul
if errorlevel 1 goto missing_node

where npm >nul 2>nul
if errorlevel 1 goto missing_npm

if not exist "node_modules" (
  echo [1/3] Installing dependencies...
  call npm install
  if errorlevel 1 goto failed
)

if not exist ".env.local" if exist ".env.example" (
  echo [2/3] Creating .env.local from .env.example...
  copy /y ".env.example" ".env.local" >nul
)

echo [3/3] Starting AIMJ dev server...
echo Open http://localhost:3000 in your browser after startup completes.
echo.
call npm run dev
if errorlevel 1 goto failed
goto end

:check
where node >nul 2>nul
if errorlevel 1 goto missing_node
where npm >nul 2>nul
if errorlevel 1 goto missing_npm
echo Prerequisites look good.
goto end

:missing_node
echo Node.js was not found. Please install Node.js 18+ first.
pause
exit /b 1

:missing_npm
echo npm was not found. Please install Node.js and make sure npm is in PATH.
pause
exit /b 1

:failed
echo.
echo Startup failed. Review the messages above.
pause
exit /b 1

:end
endlocal
