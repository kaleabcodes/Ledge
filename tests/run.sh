#!/bin/bash
# Runs every offline test inside a throwaway home folder, so your own settings, clipboard
# history and players are never touched. Usage: tests/run.sh (it builds first; LEDGE_NO_BUILD=1
# tests the build/ that is there)
set -uo pipefail
cd "$(dirname "$0")/.."
if [ -z "${LEDGE_NO_BUILD:-}" ]; then
    make --no-print-directory build >/dev/null || { echo "FAIL  build"; exit 1; }
fi
tmp=$(mktemp -d "/tmp/ledge tests.XXXXXX") # a space on purpose: paths must be quoted
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home" XDG_CONFIG_HOME="$tmp/home/.config" XDG_DATA_HOME="$tmp/home/.local/share" \
    XDG_CACHE_HOME="$tmp/home/.cache" GSETTINGS_BACKEND=memory
mkdir -p "$HOME"
# Tests that open windows get a virtual screen when xvfb-run is installed.
# The same size everywhere: Debian and Ubuntu default to 1280x1024, Fedora and Arch to 640x480.
VSCREEN=(); command -v xvfb-run >/dev/null && VSCREEN=(xvfb-run -a -s "-screen 0 1280x1024x24")
failed=()
run() {
    local name=$1; shift
    # A suite that hangs fails after 3 minutes instead of stopping the whole run.
    local status=0
    timeout 180 "$@" >"$tmp/out" 2>&1 || status=$?
    if [ "$status" -eq 0 ] && ! grep -q '^FAIL' "$tmp/out"; then
        printf 'pass  %s\n' "$name"
    else
        printf 'FAIL  %s (exit status %s)\n' "$name" "$status"; sed 's/^/      /' "$tmp/out" | grep -vE '^\s+ok ' | tail -20
        failed+=("$name")
    fi
}
run smoke     env LEDGE_CONFIG_DIR="$tmp/c1" "${VSCREEN[@]}" gjs -m build/tests/smoke.js "$tmp/s"
run config    env LEDGE_CONFIG_DIR="$tmp/config" gjs -m build/tests/config.js
run cards     env LEDGE_CONFIG_DIR="$tmp/c2" gjs -m build/tests/cards.js
run panel     env LEDGE_CONFIG_DIR="$tmp/c3" "${VSCREEN[@]}" gjs -m build/tests/panel.js
run settings  env LEDGE_CONFIG_DIR="$tmp/settings" GSK_RENDERER=cairo GDK_DISABLE=gl "${VSCREEN[@]}" dbus-run-session -- gjs -m build/tests/settings.js
run cli       env LEDGE_CONFIG_DIR="$tmp/c4" dbus-run-session -- bash -c 'if command -v xvfb-run >/dev/null; then xvfb-run -a -s "-screen 0 1280x1024x24" sh -x tests/cli.sh; else sh -x tests/cli.sh; fi'
run clipboard env LEDGE_CONFIG_DIR="$tmp/c5" gjs -m build/tests/clipboard.js
run limits    tests/limits.sh
run media     tests/media.sh
run lyrics    gjs -m build/tests/lyrics.js
run colors    gjs -m build/tests/colors.js
run spotify-imports bash -c 'grep -nE "$1" src/*.ts tests/*.ts; [ "$?" -eq 1 ]' _ "['\"][^'\"]*/spotify\.js['\"]"
# The layer shell (KDE, Hyprland, Sway…) is tested inside a headless Sway, where it is installed.
if command -v sway >/dev/null; then
    run layer env LEDGE_CONFIG_DIR="$tmp/c7" tests/layer.sh
else
    echo 'skip  layer (needs sway and gtk-layer-shell)'
fi
[ ${#failed[@]} -eq 0 ] && echo "All tests passed." || { echo "Failed: ${failed[*]}"; exit 1; }
