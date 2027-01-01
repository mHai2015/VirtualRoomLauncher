@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0..\.." || exit /b 1
if /i "%~1"=="--shared" goto shared
call npm.cmd start
set "result=%errorlevel%"
popd
if not "%result%"=="0" (
  echo Check Node.js, npm and Electron. See README.md.
  pause
)
exit /b %result%

:shared
rem Keep the paired Docker host separate from the Launcher Git checkout.
if not defined VRL_PYTHON set "VRL_PYTHON=python"
if not defined VRL_ELECTRON set "VRL_ELECTRON=%CD%\node_modules\electron\dist\electron.exe"
if not defined VRL_SHARED_SERVICES set "VRL_SHARED_SERVICES=%CD%\..\VirtualRoomServices"
if not defined VRL_SHARED_ROOT set "VRL_SHARED_ROOT=%CD%\.local\shared-player"
set "TOOLS=%VRL_SHARED_SERVICES%\Start\Docker"
if not exist "%VRL_SHARED_SERVICES%\.local\shared\active.json" goto failed
if not exist "%VRL_ELECTRON%" goto failed
set "REV="
for /f %%G in ('git rev-parse --verify HEAD') do set "REV=%%G"
if not defined REV goto failed
if not exist "%VRL_SHARED_ROOT%\." mkdir "%VRL_SHARED_ROOT%"
if not exist "%VRL_SHARED_ROOT%\." goto failed
set "CLIENT=%VRL_SHARED_ROOT%\Launcher-%REV%"
if /i "%~2"=="--check" goto verify
if not "%~2"=="" goto failed
"%VRL_PYTHON%" -I -B "%TOOLS%\shared.py" start
if errorlevel 1 goto failed
:verify
"%VRL_PYTHON%" -I -B "%TOOLS%\shared.py" inventory >nul
if errorlevel 1 goto failed
curl.exe --noproxy "*" --max-time 8 -fsS "http://127.0.0.1:8765/v1/ready" >nul
if errorlevel 1 goto failed
"%VRL_PYTHON%" -I -B "%TOOLS%\launcher_client.py" --source "%CD%" --output "%CLIENT%"
if errorlevel 1 goto failed
if /i "%~2"=="--check" goto done
start "" "%VRL_ELECTRON%" "--user-data-dir=%VRL_SHARED_ROOT%\Profile" "%CLIENT%"
if errorlevel 1 goto failed
:done
popd
exit /b 0
:failed
popd
echo Check the paired development host, Git, Python and Electron. See README.md.
if /i not "%~2"=="--check" pause
exit /b 1
