@echo off
setlocal
pushd "%~dp0..\.." || exit /b 1
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22.12 or later on the publishing PC.
  popd
  pause
  exit /b 1
)
node tools\release.cjs
if errorlevel 1 (
  echo No ZIP was published. See docs\ReleaseZIP.zh-Hant.md.
  popd
  pause
  exit /b 1
)
echo Release ready in dist\releases
popd
pause
