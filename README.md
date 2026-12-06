<div align="center">

<img src="packaging/dev.kaleabcodes.Ledge.svg" width="96" alt="">

# Ledge

**Your dev status, on the edge of the screen.**

A small island on the edge of your Ubuntu desktop that shows your AI limits, the song that's playing and your clipboard, and opens into a panel when you click it.

[![Release](https://img.shields.io/github/v/release/kaleabcodes/ledge?color=262626&label=release)](https://github.com/kaleabcodes/ledge/releases/latest)
[![Test](https://github.com/kaleabcodes/ledge/actions/workflows/test.yml/badge.svg)](https://github.com/kaleabcodes/ledge/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-262626)](LICENSE)
![Ubuntu 25.04+](https://img.shields.io/badge/Ubuntu-25.04%2B-262626?logo=ubuntu&logoColor=white)

[Install](#install) &nbsp;&nbsp; [Features](#features) &nbsp;&nbsp; [Privacy](#privacy) &nbsp;&nbsp; [Development](#development) &nbsp;&nbsp; [Contributing](CONTRIBUTING.md)

<img src="docs/images/hero.png" alt="An Ubuntu desktop with Neovim open in a terminal, and the Ledge panel open on the right edge showing Claude at 62% and Codex at 27% of their limits">

</div>

Ledge is a normal desktop app for GNOME, not a shell extension, so it keeps working when GNOME updates. It reads everything from your own computer, and it never sends your data anywhere you didn't turn on.

## Features

### An island that tells you what changed

Closed, the island shows up to four live items: the AI tools closest to their limits and the song that's playing. When something needs you, it stretches into a short message, such as a new song or a limit that's about to run out.

<img src="docs/images/island.png" alt="Three states of the island: closed with three rings, a new song message, and a Claude limit warning">

### One panel for the rest

Click the island and it grows into a panel, with a tab for each feature and your quick actions along the bottom. Start typing to search features, projects, ports and copies.

<img src="docs/images/panel.png" alt="The panel showing AI limits, the music controller and clipboard history">

| | |
|---|---|
| **AI limits** | Claude, Codex, Antigravity, Cursor, Copilot and OpenCode. Limits and the last 7 days, with a warning on the island at 80, 90 and 100% |
| **Music** | Spotify, browsers and any MPRIS player: cover, seek bar, controls and synced lyrics. Like a song in Spotify with one click |
| **Clipboard history** | The last 50 copies, 10 of them images, as cards you scroll sideways. Pin what you reuse. Secrets from password managers are skipped |
| **Ports** | Which program holds each port, from Node to Docker to databases, and a button to stop it |
| **And more** | Projects, Docker, Git, GitHub, sites that go down, a focus timer, a note and system load |
| **Quick actions** | Your own buttons under the panel: open an app, folder or link, or run a command |

### Drag it to any edge

Grab the island and drop it anywhere: it snaps to the nearest of the left, right and top edges and remembers where you left it.

<img src="docs/images/drag.gif" alt="The island dragged from the right edge to the top, then to the left, then back">

### Any size, any colour

Choose small, medium or large. Keep the soft greys, pick a colour or gradient, or let the island take its colours from the cover of the song that's playing.

<img src="docs/images/top.png" alt="The island on the top edge, closed and open, coloured from the song's cover">

### Settings that look at home

A libadwaita Settings window, with a switch for every feature, reordering, a keyboard shortcut and start at login.

<img src="docs/images/settings.png" alt="The Ledge Settings window on the Features page">

## Install

Ledge needs **Ubuntu 25.04 or newer** with the standard GNOME desktop.

1. Download `ledge_<version>_all.deb` from the [latest release](https://github.com/kaleabcodes/ledge/releases/latest).
2. Open it with App Center, or install it from a terminal in the folder you downloaded it to:

   ```bash
   sudo apt install ./ledge_*_all.deb
   ```

3. Open **Ledge** from your apps. Settings opens and the island appears on the right edge; right-click the island to come back to Settings.

To update, install the newer `.deb` the same way. To remove it, run `sudo apt remove ledge`.

> Coming from Quick Access, Ledge's old name? Installing Ledge replaces it, and your settings, clipboard history, keyboard shortcut and start at login carry over.

## Usage

```bash
ledge                  # start the island
ledge --toggle         # open or close the panel
ledge --open ai        # open one card by itself: ai, ports, media, docker, git, github,
                       # projects, timer, servers, note or system
ledge --settings       # open Settings (or right-click the island)
ledge --try-warning    # show what a limit warning looks like
ledge --quit
```

Bind `ledge --toggle` to a key under **Settings › Behavior** to open the panel from anywhere.

### Where AI limits come from

| Tool | Shows | Read from |
|---|---|---|
| Claude | 5-hour and weekly limit, tokens | Claude Code's status line (see below) and local logs |
| Codex | Weekly limit, tokens | Local logs |
| Antigravity | Limits | Its own `agy -p /usage` command, at most every 15 minutes. It uses no quota |
| Cursor | Monthly limit | Cursor's server, with the login token of the Cursor app or CLI. Off until you switch it on |
| Copilot CLI, OpenCode | Tokens | Their local databases, opened read-only |

**Claude plan limits.** Claude Code only gives its limit percentages to its status line command. Turn on **Settings › AI usage › Show Claude percentage** and Ledge adds `claude-statusline.sh` there (it needs `jq`). Your existing status line keeps running, `settings.json` is backed up to `settings.json.before-ledge`, and turning the switch off puts the old one back.

## Privacy

Ledge runs entirely on your computer and has no account, analytics or telemetry.

- **AI usage** is counted from local log files. Only token counts, dates and limit figures are read, never your prompts.
- **Cursor** is the only tool that needs a login token, and it stays off until you turn it on. The token is read, sent only to `api2.cursor.sh` at most every 15 minutes, and never saved or logged. That address is unofficial and may stop working.
- **Clipboard history** is recorded only while it's switched on. With **Keep after restart** on, it's saved unencrypted in `~/.config/ledge/data`, readable only by you. Copies that a password manager marks as secret are skipped; passwords that aren't marked are not.
- **Lyrics** are fetched from [lrclib.net](https://lrclib.net) with the song's title and artist, only when you open them.
- **Spotify likes** use your own Spotify app, connected once in Settings. Its token is kept in `~/.config/ledge/data/spotify.json`, readable only by you, and sent only to Spotify.

## Development

Ledge is written in JavaScript for [GJS](https://gjs.guide), with GTK 3 for the island, panel and cards, GTK 4 and libadwaita for Settings, and Cairo for drawing.

```bash
git clone https://github.com/kaleabcodes/ledge.git
cd ledge
sudo apt install gjs gir1.2-gtk-3.0 gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-rsvg-2.0 xvfb
gjs -m src/main.js     # run from source (quit an installed Ledge first)
tests/run.sh           # run every test in a throwaway home folder
packaging/build-deb.sh # build dist/ledge_<version>_all.deb
```

### Project structure

```
ledge/
├── src/
│   ├── main.js            Entry point and command line
│   ├── tab.js             The island window (GTK 3 on XWayland, so it can place itself on the edge)
│   ├── draw.js            Island shape and drawing, in Cairo
│   ├── panel.js           The panel the island opens into
│   ├── card.js, cards.js  Card windows and the data behind each card
│   ├── usage.js           Worker that counts AI tokens from local logs
│   ├── media.js, lyrics.js, spotify.js   Music, lyrics and Spotify likes
│   ├── clipboard.js       Clipboard history
│   ├── ports.js           Who holds each port
│   ├── actions.js         Quick actions
│   ├── settings.js        The Settings app (GTK 4, libadwaita)
│   ├── system.js          Start at login, keyboard shortcut, Claude status line
│   ├── config.js, colors.js, icons.js   Settings storage, colour themes, icons
│   └── claude-statusline.sh   Optional: saves Claude's limit percentages
├── tests/                 Test suites; tests/run.sh runs them all
├── packaging/             build-deb.sh and the app icon
├── docs/images/           Screenshots used in this README
└── .github/workflows/     Tests on every push; a release for every v* tag
```

### Releasing

Raise the number in `VERSION`, commit, then tag it:

```bash
git tag v$(cat VERSION) && git push origin v$(cat VERSION)
```

The release workflow builds the package and publishes it as a GitHub release, and the download link above always points to the newest one.

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; it explains how to run Ledge from source and how to test your change.

## Credits

- Icons from [Hugeicons](https://hugeicons.com) (MIT, see [`LICENSE-hugeicons`](LICENSE-hugeicons)).
- The AI tools' logos belong to their owners and only label their usage. The Antigravity, Cursor, Copilot and OpenCode logos come from [Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT).
- The README screenshots use the Ubuntu 26.04 wallpaper by Canonical, recoloured orange (CC BY-SA 3.0), and [Yaru](https://github.com/ubuntu/yaru) app icons (CC BY-SA 4.0). The usage figures, songs and clipboard in them are made up.

## License

[MIT](LICENSE) © kaleabcodes
