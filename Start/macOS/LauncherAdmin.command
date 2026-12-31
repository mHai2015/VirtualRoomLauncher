#!/bin/sh
set -eu
unset CDPATH
cd "$(dirname "$0")/../.."

# The development Electron distribution already includes Node.
for node_bin in node /opt/homebrew/bin/node /usr/local/bin/node; do
    if "$node_bin" -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 12) ? 0 : 1)' 2>/dev/null; then
        exec "$node_bin" tools/admin.cjs "$@"
    fi
done
electron="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if [ -x "$electron" ]; then
    export ELECTRON_RUN_AS_NODE=1
    exec "$electron" tools/admin.cjs "$@"
fi
echo '啟動發行中心需要 Node.js 22.12 以上或此專案的 Mac 版 Electron。' >&2
exit 1
