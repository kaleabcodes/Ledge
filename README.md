# Ledge

Your dev status, on the edge of the screen.

A small island on the left, right or top edge of the screen for Ubuntu (GNOME, Wayland). Click it and it grows into a panel with your info cards and quick actions. It is a normal desktop app, not a GNOME extension.

## Install

Download `ledge_all.deb` from the [latest release](https://github.com/kaleabcodes/ledge/releases/latest) and open it with App Center, or:

```bash
sudo apt install ./ledge_*.deb
```

Installing Ledge replaces Quick Access, its old name; settings, clipboard history, the shortcut and start at login carry over.

## Run

```bash
./main.js              # start
./main.js --toggle     # open or close the panel
./main.js --open ai    # open a card directly
./main.js --settings   # settings (or right-click the island)
./main.js --try-warning  # show what a limit warning looks like
./main.js --quit
```

Needs `gjs`, GTK 3, GTK 4, libadwaita 1.6+, librsvg and XWayland.

## Features

- Colors: soft greys by default, or a preset (solid or gradient), your own colour or gradient, or **Follow the music** to take the colours from the playing song's cover. Text and icons switch to dark or light to stay readable
- Like songs in Spotify: connect your own Spotify app once in Settings → Music; a heart in the music controller saves the song to Liked songs. The token is kept in `~/.config/ledge/data/spotify.json`, readable only by you, and sent only to Spotify
- Music: what is playing in Spotify, a browser or any MPRIS player, with cover, a bar to jump and the player's buttons. Pin it to keep the song on the island; click it there to open the music controller by itself. Click the cover to show the lyrics full size (from lrclib.net, timed when available, following the song). Each new song shows there for a moment
- Cards: AI usage (Claude, Codex, Antigravity, Cursor, Copilot, OpenCode), projects, ports, Docker, Git, GitHub, servers, focus timer, note, system
- Your own actions: open an app, folder or link, or run a command
- Up to 6 in the panel, each switched on or off in settings
- Live activity on the closed island, dark and white themes, three sizes

### Panel and clipboard history

On every edge the island opens into the same compact panel: a named tab per feature plus Clipboard, one view at a time, and your quick actions in the bottom row. Click an AI tool for its limits and the last 7 days, or its pin to keep it on the closed island (up to 4). Until you choose, the island shows the two nearest to a limit. Just type to search features, projects, ports and copies. Use ↑ and ↓ to select a search result and Enter to open it. In the clipboard, each copy is a card with a big preview (the picture, colour, first lines or site) in a row you scroll sideways; click a card to copy it, or use its ⋯ menu for notes, pin, open and delete. **Clear all unpinned…** in that menu shows how many items it will remove first.

History records only while "Clipboard history" is on in Settings (50 items, 10 of them images). With **Keep after restart** on (the default), it is saved unencrypted in `~/.config/ledge/data`, readable only by you, so updates and restarts keep it; switch it off to keep only pinned items there. Copies that a password manager marks as secret are skipped; unmarked passwords are not.

## How it works

| File | Job |
|---|---|
| `main.js`, `tab.js` | The island window (GTK 3 on XWayland, because GNOME does not let Wayland apps place their own windows) |
| `draw.js`, `icons.js` | Layout, drawing and icons |
| `card.js`, `cards.js` | Card window and card data |
| `ports.js` | Who owns each port: Node, code, databases, Docker, apps, system |
| `panel.js`, `clipboard.js` | Panel and clipboard history |
| `actions.js` | Quick actions |
| `settings.js`, `system.js` | Settings app (GTK 4, libadwaita), start at login, keyboard shortcut |
| `usage.js` | Counts Claude Code and Codex tokens from local logs |
| `claude-statusline.sh` | Optional: saves Claude plan limit percentages |

Settings is a window with a sidebar (Features, Appearance, Behavior, Music and clipboard, AI usage); wide windows show two columns. Reorder feature tabs and quick actions within their groups. When all six slots are used, choose an item to replace. Set a keyboard shortcut under Behavior. Projects open in your selected project editor, with separate controls for opening a terminal or both.

### AI providers

| Tool | Shows | Comes from |
|---|---|---|
| Claude | 5 hour and weekly limit, tokens | Status line (see below), local logs |
| Codex | Weekly limit, tokens | Local logs |
| Antigravity | Limits | Its own `agy -p /usage` command, at most every 15 minutes. It uses no quota |
| Cursor | Monthly limit | Its own server, with the login token of the Cursor app or CLI. Off until you switch it on |
| Copilot CLI, OpenCode | Tokens | Their local databases, read-only, through `python3` |

Cursor is the only one that needs a login token. When it is on, the app reads the token read-only, sends it only to `api2.cursor.sh`, at most every 15 minutes, and never saves or logs it. That address is unofficial and may stop working. The app reads no other login tokens and no cookies.

### Claude plan limits

Claude Code gives its limit percentages only to its status line command. Turn on **Settings > AI limits > Show Claude percentage** to add `claude-statusline.sh` there. It needs `jq`. The status line you already had keeps running, `settings.json` is backed up to `settings.json.before-ledge`, and turning the switch off puts your old status line back.

## Test and package

```bash
mkdir -p /tmp/qa/config
LEDGE_CONFIG_DIR=/tmp/qa/config gjs -m tests/smoke.js /tmp/qa
gjs -m tests/cards.js
LEDGE_CONFIG_DIR=$(mktemp -d) xvfb-run -a gjs -m tests/panel.js
dbus-run-session -- xvfb-run -a sh tests/cli.sh
# Optional checks against installed tools and signed-in services
LEDGE_CONFIG_DIR=/tmp/qa/config2 gjs -m tests/cards.js --live
LEDGE_CONFIG_DIR=$(mktemp -d) gjs -m tests/clipboard.js
tests/limits.sh
tests/media.sh           # music, against a pretend player
gjs -m tests/lyrics.js   # lyrics, offline
gjs -m tests/colors.js   # island colours
LEDGE_CONFIG_DIR=$(mktemp -d) gjs -m tests/spotify.js   # Spotify song addresses
packaging/build-deb.sh   # writes dist/ledge_<VERSION>_all.deb; raise VERSION for each release so apt installs it
```

## Credits

Icons from [Hugeicons](https://hugeicons.com) (MIT, see `LICENSE-hugeicons`). Logos of the AI tools belong to their owners and only label their usage; the Antigravity, Cursor, Copilot and OpenCode ones are from [Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT).

## License

MIT, see `LICENSE`. Icons from Hugeicons (MIT, see `LICENSE-hugeicons`).
