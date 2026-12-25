<div align="center">

<img src="packaging/dev.kaleabcodes.Ledge.svg" width="88" alt="">

# Ledge

**Your dev status, on the edge of the screen.**

[![Release](https://img.shields.io/github/v/release/kaleabcodes/ledge?color=262626&label=release)](https://github.com/kaleabcodes/ledge/releases/latest)
[![Test](https://github.com/kaleabcodes/ledge/actions/workflows/test.yml/badge.svg)](https://github.com/kaleabcodes/ledge/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-262626)](LICENSE)

<img src="docs/images/desktop.webp" alt="A GNOME desktop with the Ledge panel open on the right edge, showing the weather, system rings, a focus timer, the song that is playing and AI limits">

</div>

Ledge is a small island on the edge of your Linux desktop. It shows how close your AI tools are to their limits and what's playing, and it opens into a panel when you click it.

## Features

- **AI limits** for Claude, Codex, Antigravity, Cursor, Copilot and OpenCode, with a warning before you run out.
- **Music** from Spotify, your browser or any player: cover, controls and synced lyrics.
- **Home at a glance:** the weather, CPU and memory rings, and a one-tap focus timer.
- **Clipboard history** with images, pins and search.
- **Dev tools:** ports, Docker, Git, GitHub, projects and sites that go down.
- **Your way:** drag it to the left, right or top edge, and pick its size and colour.

<table>
<tr>
<td width="38%"><img src="docs/images/island.webp" alt="The closed island on the right edge, showing Claude, Codex and the song that is playing"></td>
<td><img src="docs/images/settings.webp" alt="The Ledge Settings window"></td>
</tr>
</table>

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/kaleabcodes/ledge/main/install.sh | sh
```

To update, open Settings → About and click **Check**, then **Update**. Ledge downloads the right package, checks it against the release's SHA256SUMS, asks for your password and restarts. The command above updates it too.

Works on Ubuntu 25.04+, Debian 13+, Fedora 42+, openSUSE Tumbleweed and Arch, with GNOME, KDE Plasma, Hyprland, Sway and X11 desktops.

<details>
<summary>Install a package by hand</summary>

Download yours from the [latest release](https://github.com/kaleabcodes/ledge/releases/latest), then:

| System | Command |
|---|---|
| Ubuntu, Debian | `sudo apt install ./ledge_*_all.deb` |
| Fedora | `sudo dnf install ./ledge-*.noarch.rpm` |
| openSUSE | `sudo zypper install ./ledge-*.noarch.rpm` |
| Arch | `sudo pacman -U ./ledge-*-any.pkg.tar.zst` |
| Other | `tar xf ledge-*.tar.gz && cd ledge-*/ && sudo make install` |

`sha256sum -c SHA256SUMS --ignore-missing` checks the download.

On KDE, Hyprland and Sway, also install **gtk-layer-shell** and **wl-clipboard**. For the tray icon, install the AppIndicator library (`gir1.2-ayatanaappindicator3-0.1` on Ubuntu).

</details>

## Usage

Open **Ledge** from your apps. Click the island to open the panel, right-click it for Settings, or quit from the tray icon.

```bash
ledge --search     # open the panel ready to type; the keyboard shortcut runs this
ledge --toggle     # open or close the panel
ledge --settings   # open Settings
ledge --quit       # quit Ledge
```

<details>
<summary>Where the AI limits come from</summary>

| Tool | Read from |
|---|---|
| Claude | Claude Code's status line, which Ledge sets up for you (your own status line keeps working), and its local logs |
| Codex | Its local logs |
| Antigravity | Its `agy -p /usage` command, at most every 15 minutes |
| Cursor | Cursor's server, with your Cursor login. Off until you turn it on |
| Copilot, OpenCode | Their local databases |

</details>

## Privacy

Ledge has no account, analytics or telemetry, and it reads everything from your own computer. Only these features go online:

- **Weather**, once you turn it on: your city goes to [open-meteo.com](https://open-meteo.com), at most every 30 minutes.
- **Lyrics**, when you open them: the song title and artist go to [lrclib.net](https://lrclib.net).
- **Updates**, when you click Check in Settings → About: Ledge asks GitHub for the latest version, and downloads it from GitHub only if you click Update.
- **Cursor**, once you turn it on: your Cursor login token goes to Cursor's server, at most every 15 minutes, and is never saved.

AI usage is counted from local logs; Ledge reads token counts and limits, never your prompts. To notice when you switch Claude or Codex accounts, it keeps a short hash of the account id on your computer, never the id, your email or any token. Clipboard history skips copies that password managers mark as secret.

## Development

```bash
git clone https://github.com/kaleabcodes/ledge.git && cd ledge
npm ci && make build       # compile TypeScript to build/
gjs -m build/src/main.js   # run it (quit an installed Ledge first)
tests/run.sh               # run the tests
```

Ledge is TypeScript for [GJS](https://gjs.guide), with GTK 3 for the island and panel and GTK 4 with libadwaita for Settings. See [CONTRIBUTING.md](CONTRIBUTING.md) for the details.

## Credits

Icons from [Hugeicons](https://hugeicons.com), weather icons from [Meteocons](https://github.com/basmilius/weather-icons) by Bas Milius, and AI tool logos from [Lobe Icons](https://github.com/lobehub/lobe-icons), all MIT. The logos belong to their owners. The data in the screenshots is made up.

## License

[MIT](LICENSE) © kaleabcodes
