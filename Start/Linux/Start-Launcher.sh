#!/bin/sh
set -eu
unset CDPATH
cd "$(dirname "$0")/../.."
exec npm start
