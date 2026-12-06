#!/bin/bash
# Runs build/tests/layer.js inside a headless Sway, so the layer shell is there without a screen.
# Needs sway and gtk-layer-shell. Usage: LEDGE_CONFIG_DIR=<empty dir> tests/layer.sh
set -euo pipefail
cd "$(dirname "$0")/.."
XDG_RUNTIME_DIR=$(mktemp -d); export XDG_RUNTIME_DIR; chmod 700 "$XDG_RUNTIME_DIR"
export WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1 WLR_HEADLESS_OUTPUTS=1
echo 'output HEADLESS-1 resolution 1280x720' > "$XDG_RUNTIME_DIR/sway.conf"
sway -c "$XDG_RUNTIME_DIR/sway.conf" >"$XDG_RUNTIME_DIR/sway.log" 2>&1 &
sway_pid=$!
trap 'kill $sway_pid 2>/dev/null; rm -rf "$XDG_RUNTIME_DIR"' EXIT
for _ in $(seq 50); do
    socket=$(find "$XDG_RUNTIME_DIR" -maxdepth 1 -name 'wayland-*' ! -name '*.lock' -printf '%f\n' | head -1)
    [ -n "$socket" ] && break
    sleep 0.2
done
[ -n "${socket:-}" ] || { echo "FAIL sway did not start"; cat "$XDG_RUNTIME_DIR/sway.log"; exit 1; }
WAYLAND_DISPLAY=$socket XDG_CURRENT_DESKTOP=sway LEDGE_BACKEND=layer GDK_BACKEND=wayland gjs -m build/tests/layer.js
