#!/bin/sh
set -eu
unset CDPATH
cd "$(dirname "$0")/../.."
electron="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [ ! -x "$electron" ]; then
    echo '找不到 Mac 版 Electron。請依 README.md「開發及封裝」先安裝專案鎖定的執行環境。' >&2
    exit 1
fi
exec "$electron" .
