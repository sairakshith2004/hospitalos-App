@echo off
rem HospitalOS: first-run setup. Generated wrapper; the work is done by app\server\ops\hosctl.js.
setlocal EnableExtensions
cd /d "%~dp0"
ver | findstr /r /c:"Version 10\.0\." >nul
if errorlevel 1 (
  echo ERROR: HospitalOS supports Windows 10 and Windows 11 ^(64-bit^) only.
  exit /b 1
)
if not "%PROCESSOR_ARCHITECTURE%"=="AMD64" if not "%PROCESSOR_ARCHITEW6432%"=="AMD64" (
  echo ERROR: HospitalOS needs 64-bit Windows.
  exit /b 1
)
set "HOS_NODE=%~dp0runtime\node\node.exe"
if not exist "%HOS_NODE%" (
  echo ERROR: The bundled Node.js runtime is missing: runtime\node\node.exe
  echo        See README-FIRST.txt, section "Runtime prerequisites".
  exit /b 1
)
if not exist "%~dp0app\server\ops\hosctl.js" (
  echo ERROR: app\server\ops\hosctl.js is missing. The package is incomplete; extract it again.
  exit /b 1
)
echo HospitalOS setup
echo   setup.bat --existing-postgres                     demonstration (synthetic data)
echo   setup.bat --existing-postgres --mode server --host 192.168.1.20   hospital server (HTTPS)
echo   Uses your installed PostgreSQL service. See README-WINDOWS.md.
echo.
"%HOS_NODE%" "%~dp0app\server\ops\hosctl.js" setup %*
set "CODE=%ERRORLEVEL%"
pause
exit /b %CODE%
