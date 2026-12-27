#!/bin/sh
set -eu
cd "$(dirname "$0")"
electron="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [ ! -x "$electron" ]; then
    echo '找不到 Mac 版 Electron。請依 README.md「開發及封裝」先安裝專案鎖定的執行環境。' >&2
    exit 1
fi
echo '本機測試模式，使用 127.0.0.1:18765。請先執行 VirtualRoomServices/Start/macOS/Start-TestServices.command。'
exec "$electron" . --test-accounts
