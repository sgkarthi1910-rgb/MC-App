@echo off
title TGZ Lifestyle - Public Minecraft Server Backend
echo ========================================================
echo   TGZ LIFESTYLE - PUBLIC MINECRAFT SERVER PORTAL
echo   Minecraft SMP: node2.vyroxsmp.online:10010
echo   Bedrock SMP:   node2.vyroxsmp.online:10011
echo   Mode:          100%% Public Website (No Login Required)
echo   Discord:       https://discord.gg/J5P89mxXbc
echo ========================================================
cd /d "%~dp0backend"
node src/server.js
pause
