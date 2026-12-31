@echo off
setlocal
pushd "%~dp0..\.." || exit /b 1
node tools\admin.cjs
if errorlevel 1 (
  echo Check that Node.js 22.12 or later is installed. See docs\Publishing.md.
  pause
)
popd
