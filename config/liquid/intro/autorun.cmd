@echo off
rem LIQUID intro hook, called from cmd's AutoRun (HKCU\Software\Microsoft\Command Processor).
rem AutoRun runs for every cmd.exe, so this plays the intro only for an interactive one: no /c (scripts, npm, tools)
rem and no /k (Developer Command Prompt and the like), once per session (a cmd started from this one skips it).
rem Delayed expansion, so quotes in CMDCMDLINE cannot break the tests. String replacement ignores case.
setlocal EnableDelayedExpansion
set "cl=!CMDCMDLINE!"
if not "!cl:/c=!"=="!cl!" exit /b 0
if not "!cl:/k=!"=="!cl!" exit /b 0
if defined LIQUID_INTRO_RAN exit /b 0
if /i "%LIQUID_INTRO%"=="off" exit /b 0
if defined LIQUID_INTRO_TRACE echo liquid-intro: play
endlocal & set "LIQUID_INTRO_RAN=1"
node "%USERPROFILE%\.config\liquid-intro\intro.mjs"
exit /b 0
