#!/bin/sh
# Limit warnings and the Claude status line switch, on temporary copies only.
tmp=$(mktemp -d "/tmp/ledge test.XXXXXX") || exit 1 # a space on purpose
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/claude" "$tmp/data"
CLAUDE_CONFIG_DIR="$tmp/claude" XDG_DATA_HOME="$tmp/data" LEDGE_CONFIG_DIR="$tmp/config" \
    gjs -m "$(dirname "$0")/../build/tests/limits.js"
