#!/bin/sh
# Run on a private D-Bus session and display: dbus-run-session -- xvfb-run -a sh tests/cli.sh
set -eu
tmp=$(mktemp -d)
app_pid=
cleanup() {
    if [ -n "$app_pid" ]; then kill "$app_pid" 2>/dev/null || true; fi
    rm -rf "$tmp"
}
trap cleanup EXIT
export LEDGE_CONFIG_DIR="$tmp" XDG_DATA_HOME="$tmp/data"
cat > "$tmp/config.json" <<JSON
{"aiOff":["claude","codex","antigravity","cursor","opencode","copilot"],"actions":[{"type":"ai"},{"type":"command","value":"touch '$tmp/ran'","enabled":false}]}
JSON
real_gjs=$(command -v gjs)
export real_gjs
cat > "$tmp/gjs" <<'WORKER'
#!/bin/sh
case "${2-}" in
    */usage.js) echo scan >> "$LEDGE_CONFIG_DIR/scans" ;;
esac
exec "$real_gjs" "$@"
WORKER
chmod +x "$tmp/gjs"
export PATH="$tmp:$PATH"
main="$(dirname "$0")/../build/src/main.js"
invalid() {
    status=0
    "$main" "$@" 2>"$tmp/error" || status=$?
    test "$status" = 2 || { cat "$tmp/error" >&2; return 1; }
    test -s "$tmp/error"
}
invalid --open
invalid --unknown
"$main" &
app_pid=$!
gdbus wait --session --timeout 10 dev.kaleabcodes.Ledge
invalid --open command
test ! -e "$tmp/ran"
"$main" --open note
"$main" --toggle
"$main" --search
"$main" --search
"$main" --quit
wait "$app_pid"
app_pid=
test "$(wc -l < "$tmp/scans")" = 1
echo 'CLI validation, card opening and single startup scan passed'
