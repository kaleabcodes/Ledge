#!/bin/bash
# Music: drives build/tests/media.js against a pretend player on a private session bus, so your
# real players are never touched.
set -euo pipefail
cd "$(dirname "$0")/../build/tests"
XDG_CACHE_HOME=$(mktemp -d); export XDG_CACHE_HOME
trap 'rm -rf "$XDG_CACHE_HOME"' EXIT
GIO_USE_VFS=local dbus-run-session -- gjs -m media.js 2>&1 | grep -vE "^dbus-daemon|fusermount|connection to the bus"; exit "${PIPESTATUS[0]}"
