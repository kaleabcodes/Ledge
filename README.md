<div align="center">

<img src="packaging/dev.kaleabcodes.Ledge.svg" width="96" alt="">

# Ledge

**Your dev status, on the edge of the screen.**

A small island on the edge of your Linux desktop that shows your AI limits, the song that's playing and your clipboard, and opens into a panel when you click it.

[![Release](https://img.shields.io/github/v/release/kaleabcodes/ledge?color=262626&label=release)](https://github.com/kaleabcodes/ledge/releases/latest)
[![Test](https://github.com/kaleabcodes/ledge/actions/workflows/test.yml/badge.svg)](https://github.com/kaleabcodes/ledge/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-262626)](LICENSE)
![Linux](https://img.shields.io/badge/Linux-Ubuntu%20%C2%B7%20Fedora%20%C2%B7%20Arch-262626?logo=linux&logoColor=white)

[Install](#install) &nbsp;&nbsp; [Features](#features) &nbsp;&nbsp; [Privacy](#privacy) &nbsp;&nbsp; [Development](#development) &nbsp;&nbsp; [Contributing](CONTRIBUTING.md)

<img src="docs/images/hero.webp" alt="An Ubuntu desktop with Neovim open in a terminal, and the Ledge panel open on the right edge showing Claude at 62% and Codex at 27% of their limits">

</div>

Ledge is a normal desktop app, not a shell extension, so it keeps working when your desktop updates. It runs on GNOME, KDE Plasma, Hyprland, Sway and other desktops, on Ubuntu, Fedora, Arch and other distributions. It reads everything from your own computer, and it never sends your data anywhere you didn't turn on.

## Features

### An island that tells you what changed

Closed, the island shows up to four live items: the AI tools closest to their limits and the song that's playing. When something needs you, it stretches into a short message, such as a new song or a limit that's about to run out.

<img src="docs/images/island.webp" alt="Three states of the island: closed with three rings, a new song message, and a Claude limit warning">

### One panel for the rest

Click the island and it grows into a panel, with a tab for each feature and your quick actions along the bottom. Start typing to search features, projects, ports and copies.

<img src="docs/images/panel.webp" alt="The panel showing AI limits, the music controller and clipboard history">

| | |
|---|---|
| **AI limits** | Claude, Codex, Antigravity, Cursor, Copilot and OpenCode. Limits and the last 7 days, with a warning on the island at 80, 90 and 100% |
| **Music** | Spotify, browsers and any MPRIS player: cover, seek bar, controls and synced lyrics. |
| **Clipboard history** | The last 50 copies, 10 of them images, as cards you scroll sideways. Pin what you reuse. Secrets from password managers are skipped |
| **Home at a glance** | Weather now and for the next three days, CPU and memory rings with your battery, and a focus timer you start with one tap |
| **Ports** | Which program holds each port, from Node to Docker to databases, and a button to stop it |
| **And more** | Projects, Docker, Git, GitHub, sites that go down, a focus timer, a note and system load |
| **Quick actions** | Your own buttons under the panel: open an app, folder or link, or run a command |

### Drag it to any edge

Grab the island and drop it anywhere: it snaps to the nearest of the left, right and top edges and remembers where you left it.

<img src="docs/images/drag.webp" alt="The island dragged from the right edge to the top, then to the left, then back">

### Any size, any colour

Choose small, medium or large. Keep the soft grey, pick a colour, or let the island take its colours from the cover of the song that's playing.

<img src="docs/images/top.webp" alt="The island on the top edge, closed and open, coloured from the song's cover">

### Settings that look at home

A libadwaita Settings window, with a switch for every feature, reordering, a keyboard shortcut and start at login.

<img src="docs/images/settings.webp" alt="The Ledge Settings window on the Features page">

## Install

Install or update with one command. It downloads the right package for your distribution from the latest release, checks it against `SHA256SUMS`, installs it with your package manager and restarts Ledge:

```bash
curl -fsSL https://raw.githubusercontent.com/kaleabcodes/ledge/main/install.sh | sh
```

Or download the package for your distribution from the [latest release](https://github.com/kaleabcodes/ledge/releases/latest), then install it from the folder you downloaded it to:

| Distribution | Package | Install |
|---|---|---|
| Ubuntu 25.04+, Debian 13+ | `ledge_<version>_all.deb` | `sudo apt install ./ledge_*_all.deb` |
| Fedora 42+ | `ledge-<version>-1.noarch.rpm` | `sudo dnf install ./ledge-*.noarch.rpm` |
| openSUSE Tumbleweed | `ledge-<version>-1.noarch.rpm` | `sudo zypper install ./ledge-*.noarch.rpm` |
| Arch, Manjaro, EndeavourOS | `ledge-<version>-1-any.pkg.tar.zst` | `sudo pacman -U ./ledge-*-any.pkg.tar.zst` |
| Anything else | `ledge-<version>.tar.gz` | `tar xf ledge-*.tar.gz && cd ledge-*/ && sudo make install` |

Then open **Ledge** from your apps. Settings opens and the island appears on the right edge; right-click the island to come back to Settings. Ledge also adds a tray icon with **Open panel**, **Settings** and **Quit Ledge** when the AppIndicator library is installed (`gir1.2-ayatanaappindicator3-0.1` on Debian and Ubuntu; on GNOME it needs the AppIndicator extension, which Ubuntu has by default).

Each release has a `SHA256SUMS` file: `sha256sum -c SHA256SUMS --ignore-missing` checks your download. To update, run the command above again or install the newer package the same way; a running Ledge restarts itself on the new version. To remove Ledge, use your package manager (`sudo apt remove ledge`, `sudo dnf remove ledge`, `sudo pacman -R ledge`) or `sudo make uninstall`.

### Desktops

| Desktop | What to know |
|---|---|
| GNOME | Works as it is. |
| KDE Plasma, Hyprland, Sway and other Wayland desktops with the layer shell | Install **gtk-layer-shell** too (`gir1.2-gtklayershell-0.1` on Debian and Ubuntu), so Ledge can sit on the screen edge, and **wl-clipboard** for clipboard history. Add the keyboard shortcut in your desktop's settings; Settings shows the command. |
| X11 desktops (Xfce, Cinnamon, MATE) | Works through X11. Add the keyboard shortcut in your desktop's settings. |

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
| Codex | 5-hour and weekly limits, tokens | Local logs |
| Antigravity | Limits | Its own `agy -p /usage` command, at most every 15 minutes. It uses no quota |
| Cursor | Monthly limit | Cursor's server, with the login token of the Cursor app or CLI. Off until you switch it on |
| Copilot CLI, OpenCode | Tokens | Their local databases, opened read-only |

**Claude plan limits.** Claude Code only gives its limit percentages to its status line command, so while Claude is on in **Settings › AI providers**, Ledge adds `claude-statusline.sh` there (it uses `jq`). Your existing status line keeps running, `settings.json` is backed up to `settings.json.before-ledge`, and switching Claude off puts the old one back. When Claude Code reports that a limit was reached, Ledge reads that from its local logs and shows 100% until the limit resets.

## Privacy

Ledge runs entirely on your computer and has no account, analytics or telemetry.

- **AI usage** is counted from local log files. Only token counts, dates and limit figures are read, never your prompts.
- **Cursor** is the only tool that needs a login token, and it stays off until you turn it on. The token is read, sent only to `api2.cursor.sh` at most every 15 minutes, and never saved or logged. That address is unofficial and may stop working.
- **Clipboard history** is recorded only while it's switched on. With **Keep after restart** on, it's saved unencrypted in `~/.config/ledge/data`, readable only by you. Copies that a password manager marks as secret are skipped; passwords that aren't marked are not.
- **Weather** is off until you click **Show weather** on Home or turn it on in **Settings › Weather**. Ledge finds your place with the system location service when it is on (GNOME asks you first), and otherwise from your time zone's city, which never leaves your computer until weather is on. Then the city name is sent to [open-meteo.com](https://open-meteo.com) to find it, and its coordinates to get the forecast, at most every 30 minutes. You can type another city in Settings instead. The place and the last forecast are cached in `~/.cache/ledge`.
- **Lyrics** are fetched from [lrclib.net](https://lrclib.net) with the song's title and artist, only when you open them.

## Development

Ledge is written in TypeScript for [GJS](https://gjs.guide), with GTK 3 for the island, panel and cards, GTK 4 and libadwaita for Settings, and Cairo for drawing. Node is only needed to compile it: `make build` turns `src/*.ts` into `build/src/*.js`, which GJS runs, and the packages and release tarball already hold that build.

```bash
git clone https://github.com/kaleabcodes/ledge.git
cd ledge
sudo apt install gjs gir1.2-gtk-3.0 gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-rsvg-2.0 xvfb   # or your distribution's names
npm ci                    # TypeScript and the GJS type definitions (Node 20 or newer)
make build                # type-check, then compile src/ and tests/ to build/
gjs -m build/src/main.js  # run it (quit an installed Ledge first)
make check                # type-check only
tests/run.sh              # build, then run every test in a throwaway home folder
make install DESTDIR=/tmp/ledge-root PREFIX=/usr   # what every package installs
packaging/build-deb.sh    # dist/ledge_<version>_all.deb (also build-rpm.sh, build-arch.sh)
```

On every push, CI type-checks and builds once, then runs the tests on Ubuntu, Fedora and Arch. On Arch they also run the island inside a headless Sway, to test the layer shell.

### Project structure

```
ledge/
├── src/
│   ├── main.ts            Entry point and command line
│   ├── tab.ts             The island window
│   ├── place.ts, desktop.ts   Placing windows on the edge (X11 or the layer shell), and what desktop this is
│   ├── draw.ts            Island shape and drawing, in Cairo
│   ├── panel.ts           The panel the island opens into
│   ├── card.ts, cards.ts  Card windows and the data behind each card
│   ├── usage.ts           Worker that counts AI tokens from local logs
│   ├── media.ts, lyrics.ts  Music and lyrics
│   ├── clipboard.ts       Clipboard history
│   ├── ports.ts           Who holds each port
│   ├── actions.ts         Quick actions
│   ├── settings.ts        The Settings app (GTK 4, libadwaita)
│   ├── system.ts          Start at login, keyboard shortcut, Claude status line
│   ├── tray.ts            Tray icon with Open panel, Settings and Quit
│   ├── weather.ts         Forecast from Open-Meteo, for Home
│   ├── config.ts, colors.ts, icons.ts   Settings storage, colour themes, icons
│   └── claude-statusline.sh   Saves Claude's limit percentages
├── tests/                 Test suites; tests/run.sh runs them all
├── build/                 Compiled JavaScript from make build (not in git)
├── packaging/             .deb, .rpm and Arch packages, the app icon, desktop entry and AppStream data
├── Makefile               make build and make install, used by every package
├── package.json, tsconfig.json   TypeScript, for building only
├── docs/images/           Screenshots used in this README
└── .github/workflows/     Tests on every push; a release for every v* tag
```

### Releasing

Raise the number in `VERSION`, commit, then tag it:

```bash
git tag v$(cat VERSION) && git push origin v$(cat VERSION)
```

The release workflow tests and builds the packages on Ubuntu, Fedora and Arch, then publishes them with the source, checksums and install notes as a GitHub release.

## Contributing

Bug reports, ideas and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; it explains how to run Ledge from source and how to test your change.

## Credits

- Icons from [Hugeicons](https://hugeicons.com) (MIT, see [`LICENSE-hugeicons`](LICENSE-hugeicons)).
- Weather icons from [Meteocons](https://github.com/basmilius/weather-icons) by Bas Milius (MIT, see [`LICENSE-meteocons`](LICENSE-meteocons)).
- The AI tools' logos belong to their owners and only label their usage. The Antigravity, Cursor, Copilot and OpenCode logos come from [Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT).
- The README screenshots use the Ubuntu 26.04 wallpaper by Canonical, recoloured orange (CC BY-SA 3.0), and [Yaru](https://github.com/ubuntu/yaru) app icons (CC BY-SA 4.0). The usage figures, songs and clipboard in them are made up.

## License

[MIT](LICENSE) © kaleabcodes
