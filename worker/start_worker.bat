@echo off
rem Adex HQ Studio Worker — keeps the PC connected to HQ so Reel Studio jobs (proofs, renders, review packs) run here.
rem Double-click to start; close the window (or Ctrl+C) to stop. 50% CPU by default; set REEL_CONCURRENCY=100%% when away.
cd /d "%~dp0..\.."
if "%REEL_CONCURRENCY%"=="" set REEL_CONCURRENCY=50%%
set PACK=%CD%\reel-studio\engine
set REEL_WORKSPACE=%CD%
title Adex HQ Studio Worker
python adex-hq\worker\worker.py
pause
