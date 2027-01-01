#!/bin/sh
set -eu
unset CDPATH
cd "$(dirname "$0")/../.."
electron="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [ ! -x "$electron" ]; then
    echo '找不到 Mac 版 Electron。請依 README.md「開發及封裝」先安裝專案鎖定的執行環境。' >&2
    exit 1
fi
services=../VirtualRoomServices
mode=${1:-}
if [ "$mode" = --lan-qa ] || { [ "$#" = 0 ] && [ -f "$services/.local/lan-qa/connection.json" ]; }; then
    for python in "$services/.venv/bin/python3" python3 /opt/homebrew/bin/python3 /usr/local/bin/python3; do
        if "$python" -B -c 'import sys, ssl; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
            exec "$python" -B "$services/Start/macOS/lan_qa.py" launcher
        fi
    done
    echo 'Windows Docker 測試連線需要 Python 3.11 以上。' >&2
    exit 1
fi
if [ "$mode" = --local ]; then shift; fi
exec "$electron" . "$@"
