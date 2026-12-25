#!/bin/sh
# Claude Code status line for Ledge: saves the plan limit percentages,
# then runs the status line command that was configured before (if any).
# Saves only .rate_limits, when they were read and a hash of the signed-in
# account; nothing is sent anywhere.
dir="${XDG_DATA_HOME:-$HOME/.local/share}/ledge"
input=$(cat)
if command -v jq >/dev/null 2>&1; then
    conf="${CLAUDE_CONFIG_DIR:-$HOME}/.claude.json"
    [ -f "$conf" ] || conf="$HOME/.claude.json"
    uuid=$(jq -r '.oauthAccount.accountUuid // empty' "$conf" 2>/dev/null)
    account=''
    [ -n "$uuid" ] && account=$(printf '%s' "$uuid" | sha256sum | cut -c1-16)
    transcript=$(printf '%s' "$input" | jq -r '.transcript_path // empty' 2>/dev/null)
    at=$(date +%s)
    if [ -n "$transcript" ] && [ -f "$transcript" ]; then
        at=$(stat -c %Y "$transcript" 2>/dev/null || date +%s)
    fi
    old=$(jq -c . "$dir/claude-limits.json" 2>/dev/null)
    [ -n "$old" ] || old=null
    limits=$(printf '%s' "$input" | jq -c --argjson old "$old" --arg account "$account" --argjson at "$at" '
        def pick($o; $n): if $n == null then $o
            elif $o == null or ($o.resets_at // 0) <= now or $at >= ($o.at // 0) then $n + {at: $at}
            else $o end;
        select(.rate_limits.five_hour or .rate_limits.seven_day)
        | (if ($old | type) == "object" and $old.account == $account then $old else {} end) as $o
        | {account: $account, five_hour: pick($o.five_hour; .rate_limits.five_hour), seven_day: pick($o.seven_day; .rate_limits.seven_day)}
        | .saved = ([.five_hour.at, .seven_day.at] | map(select(. != null)) | max)' 2>/dev/null)
    if [ -n "$limits" ] && [ "$limits" != "$old" ] && tmp=$(mktemp "$dir/.limits.XXXXXX" 2>/dev/null); then
        printf '%s\n' "$limits" > "$tmp" && mv -f "$tmp" "$dir/claude-limits.json"
    fi
fi
if [ -f "$dir/previous-statusline.sh" ]; then
    printf '%s' "$input" | sh "$dir/previous-statusline.sh"
fi
