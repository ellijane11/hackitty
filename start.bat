@echo off
title Hackitty
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed. Get it from https://nodejs.org and run this again. & pause & exit /b 1)
node server.js --open
if errorlevel 1 pause
