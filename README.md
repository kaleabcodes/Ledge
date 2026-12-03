# Quick Access

A small island on the left, right or top edge of the screen for Ubuntu (GNOME, Wayland). Click it and it grows into a dial of quick actions and info cards. It is a normal desktop app, not a GNOME extension.

## Run

```bash
./main.js              # start
./main.js --toggle     # open or close the dial
./main.js --open ai    # open a card directly
./main.js --settings   # settings (or right-click the island)
./main.js --quit
```

Needs `gjs`, GTK 3, GTK 4, libadwaita 1.6+, librsvg and XWayland.

## Features

- Cards: AI usage (Claude and Codex), projects, ports, Docker, Git, GitHub, servers, focus timer, note, system
- Your own actions: open an app, folder or link, or run a command
- Up to 6 on the dial, each switched on or off in settings
- Live activity on the closed island, dark and white themes, three sizes

## How it works

| File | Job |
|---|---|
| `main.js`, `tab.js` | The island window (GTK 3 on XWayland, because GNOME does not let Wayland apps place their own windows) |
| `draw.js`, `icons.js` | Layout, drawing and icons |
| `card.js`, `cards.js` | Card window and card data |
| `actions.js` | Quick actions |
| `settings.js`, `system.js` | Settings app (GTK 4, libadwaita), start at login, keyboard shortcut |
| `usage.js` | Counts Claude Code and Codex tokens from local logs |
| `claude-statusline.sh` | Optional: saves Claude plan limit percentages |

### Claude plan limits

Claude Code gives its limit percentages only to its status line command. Turn on **Settings > AI limits > Show Claude percentage** to add `claude-statusline.sh` there. It needs `jq`. The status line you already had keeps running, `settings.json` is backed up to `settings.json.before-quick-access`, and turning the switch off puts your old status line back.

## Test and package

```bash
mkdir -p /tmp/qa/config
QUICK_ACCESS_CONFIG_DIR=/tmp/qa/config gjs -m tests/smoke.js /tmp/qa
QUICK_ACCESS_CONFIG_DIR=/tmp/qa/config2 gjs -m tests/cards.js
tests/limits.sh
packaging/build-deb.sh   # writes dist/quick-access_0.1.0_all.deb
```

## Credits

Icons from [Lucide](https://lucide.dev) (ISC, see `LICENSE-lucide`). The Claude and Codex logos are trademarks of Anthropic and OpenAI, used only to label their usage.
