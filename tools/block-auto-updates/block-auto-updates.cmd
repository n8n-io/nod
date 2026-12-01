@echo off
setlocal
set "SCRIPT=%~dp0block-auto-updates.ps1"
if not exist "%SCRIPT%" (
    echo [ERROR] Patch script "%SCRIPT%" not found.
    goto :FAIL
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" %*
if errorlevel 1 (
    echo [ERROR] Patching failed. See the message above.
    goto :FAIL
)
echo.
echo Patch step finished. Restart Nod completely.
pause
exit /b 0

:FAIL
echo.
pause
exit /b 1
