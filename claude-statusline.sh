#!/bin/sh
# Claude Code status line for Quick Access: saves the plan limit percentages,
# then runs the status line command that was configured before (if any).
# Saves only .rate_limits; nothing is sent anywhere.
dir="${XDG_DATA_HOME:-$HOME/.local/share}/quick-access"
input=$(cat)
if command -v jq >/dev/null 2>&1; then
    limits=$(printf '%s' "$input" | jq -c 'select(.rate_limits.five_hour or .rate_limits.seven_day) | {saved: (now | floor), five_hour: .rate_limits.five_hour, seven_day: .rate_limits.seven_day}' 2>/dev/null)
    if [ -n "$limits" ] && tmp=$(mktemp "$dir/.limits.XXXXXX" 2>/dev/null); then
        printf '%s\n' "$limits" > "$tmp" && mv -f "$tmp" "$dir/claude-limits.json"
    fi
fi
if [ -f "$dir/previous-statusline.sh" ]; then
    printf '%s' "$input" | sh "$dir/previous-statusline.sh"
fi
