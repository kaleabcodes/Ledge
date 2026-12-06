# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Ledge (formerly Quick Access) is a Linux desktop app, packaged for Ubuntu 25.04+, Fedora, openSUSE and Arch, written in plain JavaScript modules for GJS. There is no build step and no npm. The island sits on a screen edge, shows live items, and grows into a panel when clicked.

## Commands

```bash
gjs -m src/main.js                      # run from source; run `ledge --quit` first if the installed app is running
LEDGE_CONFIG_DIR=$(mktemp -d) gjs -m src/main.js   # run without touching the real ~/.config/ledge
tests/run.sh                            # every offline suite, in a throwaway HOME with GSETTINGS_BACKEND=memory
make install DESTDIR=/tmp/root PREFIX=/usr   # the file layout every package uses
packaging/build-deb.sh                  # dist/ledge_<VERSION>_all.deb (build-rpm.sh and build-arch.sh need rpmbuild / makepkg)
```

Run a single suite the way `tests/run.sh` does, always with its own `LEDGE_CONFIG_DIR`:

```bash
LEDGE_CONFIG_DIR=$(mktemp -d) gjs -m tests/cards.js
LEDGE_CONFIG_DIR=$(mktemp -d) xvfb-run -a gjs -m tests/panel.js   # suites that open windows need a screen
tests/media.sh                          # music, against tests/fake-player.js on a private D-Bus session
LEDGE_CONFIG_DIR=$(mktemp -d) tests/layer.sh   # layer shell and Wayland clipboard, in a headless Sway (needs sway, gtk-layer-shell, wl-clipboard)
```

Suites print `ok`/`FAIL` lines; `tests/run.sh` treats any `FAIL` line as a failure. `gjs -m tests/cards.js --live` checks against tools that are really installed and signed in. That is optional and never run in CI.

There is no linter; match the surrounding style: four spaces, single quotes, semicolons.

Release: bump `VERSION`, commit, then push tag `v$(cat VERSION)`. `.github/workflows/release.yml` refuses a tag that doesn't match `VERSION`; it builds the packages, named by version (`ledge_<VERSION>_all.deb`), and publishes them with `SHA256SUMS` and install notes. `test.yml` runs `tests/run.sh` and builds and installs the package in `ubuntu:25.04`, Fedora and Arch containers (ubuntu-latest's libadwaita is older than 1.6), and only builds and installs on openSUSE. The release workflow reuses it and publishes its packages.

## Architecture

**Several processes, not one.**
- `src/main.js` is a single-instance `Gtk.Application`. Running `ledge --toggle` (or `--open`, `--try-warning` and the other options) again forwards that command line to the running instance.
- Settings (`src/settings.js`) is a separate GTK 4/libadwaita app, launched as a subprocess.
- AI token counting (`src/usage.js`) is a worker subprocess that prints JSON.
- So `src/config.js` must stay GLib/Gio-only, because it is imported by both the GTK 3 side and the GTK 4 side.

**Everything except Settings is GTK 3, placed one of two ways** (`desktop.js` `placement`, read before GTK loads):
- `x11` on GNOME and X11 desktops. GNOME doesn't let Wayland clients place their own windows, so `main.js` calls `Gdk.set_allowed_backends('x11')` and the windows run through XWayland.
- `layer` on other Wayland desktops when the gtk-layer-shell typelib is installed (KDE, Hyprland, Sway…): native Wayland, each window a layer surface anchored top-left, its position set as margins. If the compositor turns out not to offer it, `main.js` starts again with `LEDGE_BACKEND=x11`.
- Windows never call `move()` or `get_root_coords()` directly: they go through `place.js` (`prepare`, `moveTo`, `rootCoords`), which handles both.
- The backend is set with `set_allowed_backends`, not `GDK_BACKEND`, so apps Ledge launches don't inherit it. `LEDGE_BACKEND=x11|layer` forces one.
- GNOME-only things are guarded: the keyboard shortcut (`system.js` `canSetShortcut`; elsewhere Settings shows the command), dark mode (`desktop.js` `colorScheme`, from the portal outside GNOME) and the dark mode action. Clipboard history uses `wl-paste --watch` on the layer path, because GTK sees copies there only while focused.

**Settings and the island talk through files, not IPC.**
- Settings writes `config.json` in `CONFIG_DIR` (`~/.config/ledge`, or `LEDGE_CONFIG_DIR`).
- The island watches that folder (`config.watch`) and reloads through `tab.onReload`.
- `state.json` holds the island's own state: edge, position and pins.
- `data/` holds the clipboard history, the Spotify token and the warnings already shown.
- Claude's limit percentages reach the app as `$XDG_DATA_HOME/ledge/claude-limits.json`. `claude-statusline.sh` writes that file, and `system.js` installs the script into Claude Code's `statusLine` setting, with a backup and restore.

**Drawing is separate from windows.**
- `src/draw.js` is pure layout plus Cairo. All geometry is computed for the right edge in a W×H space, then mirrored for the left edge or turned a quarter for the top (`toWindow`).
- `tab.js` (the island window) and `panel.js` (the panel window; its background comes from `drawPanel`, its contents are GTK widgets) only animate state into it.
- Colour themes come from `colors.js`, either the soft greys or colours from a song cover, and are set globally with `setTheme`.

**Cards are data.** `CARDS` in `src/cards.js` maps each type to `load()`, which returns `{sections, blocks, note}`. `card.js` (a card on its own) and `panel.js` (a tab) render that same structure. To add a feature, add a `TYPES` entry in `config.js` and a `CARDS` entry, then give it a switch in `settings.js`.

**Live items on the closed island** are `{icon, text, progress?}` (up to `MAX_PINS`). `aiLive()` builds them for the AI tools, and `main.js` `updateLive()` adds music and the timer. Short messages, such as limit warnings and new songs, go through `tab.announce(note)`.

**Packaging.** The `Makefile`'s `install` target is the single file layout; `build-deb.sh`, `ledge.spec` and `arch/PKGBUILD` all call it. A new source file under `src/` is picked up automatically. Release files are named by version (`ledge_<v>_all.deb`, `ledge-<v>-1.noarch.rpm`, `ledge-<v>-1-any.pkg.tar.zst`, `ledge-<v>.tar.gz`), and the AppStream file lists each release.

**Rename migration.** `config.js` (moving folders at import) and `system.js` `moveFromQuickAccess()` (autostart, keybinding path and Claude statusLine path) move a Quick Access install over to Ledge. `config.js` skips this when `LEDGE_CONFIG_DIR` is set, so tests never touch real folders.

## Test and screenshot hooks

- `LEDGE_SHOT=<png>` with `src/settings.js` renders the Settings window to a PNG and exits. Optional: `LEDGE_SHOT_SIZE=WxH`, `LEDGE_SHOT_PAGE=<section>`, `LEDGE_SHOT_EDIT`.
- `LEDGE_SHOT_VIEW=<tab id>` (`ai`, `media`, `clipboard`…) chooses the panel's first tab.
- The README images in `docs/images/` were captured from a demo instance with made-up data, run on a private D-Bus session with a fake HOME. They must never show the maintainer's real usage, songs, paths or clipboard.

## Rules for this repository

- Never put the AI usage counters' or Cursor's tokens, or anything read from local logs, into logs, commits or screenshots. Only token counts, dates and limit figures are read.
- Anything that sends data off the computer has to be opt-in, explained in Settings, and listed in the README's Privacy section.
- UI text is short, plain and in sentence case. The look is soft greys (`#262626` / `#f6f6f6`), never pure black or white.
- Commits use the maintainer's GitHub noreply address and carry no AI attribution: no `Co-Authored-By` trailer, and no mention of Claude.
