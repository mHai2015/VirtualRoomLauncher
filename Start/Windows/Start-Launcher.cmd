@echo off
setlocal
pushd "%~dp0..\.." || exit /b 1
call npm.cmd start
set "result=%errorlevel%"
popd
if not "%result%"=="0" (
  echo Check Node.js, npm and Electron. See README.md.
  pause
)
exit /b %result%
