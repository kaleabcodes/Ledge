# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Ledge (formerly Quick Access) is a Linux desktop app, packaged for Ubuntu 25.04+, Fedora, openSUSE and Arch, written in TypeScript for GJS. `make build` compiles `src/*.ts` and `tests/*.ts` to `build/src` and `build/tests` (gitignored); Node is needed only for that, never at run time. Packages and the release tarball carry `build/src`. The island sits on a screen edge, shows live items, and grows into a panel when clicked.

## Commands

```bash
npm ci && make build                    # type-check strictly, then compile to build/
make check                              # type-check only (src strict; tests/tsconfig.json is looser)
gjs -m build/src/main.js                # run it; run `ledge --quit` first if the installed app is running
LEDGE_CONFIG_DIR=$(mktemp -d) gjs -m build/src/main.js   # run without touching the real ~/.config/ledge
tests/run.sh                            # builds, then every offline suite, in a throwaway HOME with GSETTINGS_BACKEND=memory
make install DESTDIR=/tmp/root PREFIX=/usr   # the file layout every package uses
packaging/build-deb.sh                  # dist/ledge_<VERSION>_all.deb (build-rpm.sh and build-arch.sh need rpmbuild / makepkg)
```

Run a single suite the way `tests/run.sh` does (after `make build`), always with its own `LEDGE_CONFIG_DIR`:

```bash
LEDGE_CONFIG_DIR=$(mktemp -d) gjs -m build/tests/cards.js
LEDGE_CONFIG_DIR=$(mktemp -d) xvfb-run -a gjs -m build/tests/panel.js   # suites that open windows need a screen
tests/media.sh                          # music, against build/tests/fake-player.js on a private D-Bus session
LEDGE_CONFIG_DIR=$(mktemp -d) tests/layer.sh   # layer shell and Wayland clipboard, in a headless Sway (needs sway, gtk-layer-shell, wl-clipboard)
```

Suites print `ok`/`FAIL` lines; `tests/run.sh` treats any `FAIL` line as a failure. `gjs -m build/tests/cards.js --live` checks against tools that are really installed and signed in. That is optional and never run in CI.

There is no linter; match the surrounding style: four spaces, single quotes, semicolons. The maintainer wants no comments in `.ts` files. Imports use the compiled `.js` name. GJS types come from `@girs/*` (ambient `gi://` modules, `src/env.d.ts`). Class fields are `declare`d so the output matches plain JS; GTK 3 signal events arrive as `Gdk.Event`, so go through `gdkEvent()` in `place.ts`.

Release: bump `VERSION`, commit, then push tag `v$(cat VERSION)`. `.github/workflows/release.yml` refuses a tag that doesn't match `VERSION`; it builds the packages, named by version (`ledge_<VERSION>_all.deb`), and publishes them with `SHA256SUMS` and install notes. `test.yml` type-checks and builds once with Node and uploads `build/`, then runs `tests/run.sh` and builds and installs the package in `ubuntu:25.04`, Fedora and Arch containers (ubuntu-latest's libadwaita is older than 1.6), and only builds and installs on openSUSE. The release workflow reuses it and publishes its packages.

## Architecture

**Several processes, not one.**
- `src/main.ts` is a single-instance `Gtk.Application`. Running `ledge --toggle` (or `--open`, `--try-warning` and the other options) again forwards that command line to the running instance.
- Settings (`src/settings.ts`) is a separate GTK 4/libadwaita app, launched as a subprocess.
- AI token counting (`src/usage.ts`) is a worker subprocess that prints JSON.
- So `src/config.ts` must stay GLib/Gio-only, because it is imported by both the GTK 3 side and the GTK 4 side.

**Everything except Settings is GTK 3, placed one of two ways** (`desktop.ts` `placement`, read before GTK loads):
- `x11` on GNOME and X11 desktops. GNOME doesn't let Wayland clients place their own windows, so `main.ts` calls `Gdk.set_allowed_backends('x11')` and the windows run through XWayland.
- `layer` on other Wayland desktops when the gtk-layer-shell typelib is installed (KDE, Hyprland, Sway…): native Wayland, each window a layer surface anchored top-left, its position set as margins. If the compositor turns out not to offer it, `main.ts` starts again with `LEDGE_BACKEND=x11`.
- Windows never call `move()` or `get_root_coords()` directly: they go through `place.ts` (`prepare`, `moveTo`, `rootCoords`), which handles both.
- The backend is set with `set_allowed_backends`, not `GDK_BACKEND`, so apps Ledge launches don't inherit it. `LEDGE_BACKEND=x11|layer` forces one.
- GNOME-only things are guarded: the keyboard shortcut (`system.ts` `canSetShortcut`; elsewhere Settings shows the command) and the dark mode action. Clipboard history uses `wl-paste --watch` on the layer path, because GTK sees copies there only while focused.

**Settings and the island talk through files, not IPC.**
- Settings writes `config.json` in `CONFIG_DIR` (`~/.config/ledge`, or `LEDGE_CONFIG_DIR`).
- The island watches that folder (`config.watch`) and reloads through `tab.onReload`.
- `state.json` holds the island's own state: edge, position and pins.
- `data/` holds the clipboard history and the warnings already shown.
- Claude's limit percentages reach the app as `$XDG_DATA_HOME/ledge/claude-limits.json`. `claude-statusline.sh` writes that file, and `system.ts` installs the script into Claude Code's `statusLine` setting, with a backup and restore. The script merges instead of overwriting: per window it keeps the reading whose session transcript changed last, so an idle session can't bring back an older figure, and it tags the file with a short hash of the signed-in account. Codex limits come only from the `codex` bucket (`limits.ts`). `cards.ts` `checkAccounts()` notices account switches (through `jq`, never reading tokens) and hides readings from before the switch.

**Drawing is separate from windows.**
- `src/draw.ts` is pure layout plus Cairo. All geometry is computed for the right edge in a W×H space, then mirrored for the left edge or turned a quarter for the top (`toWindow`).
- `tab.ts` (the island window) and `panel.ts` (the panel window; its background comes from `drawPanel`, its contents are GTK widgets) only animate state into it.
- Colour themes come from `colors.ts`, either the soft greys or colours from a song cover, and are set globally with `setTheme`.

**Cards are data.** `CARDS` in `src/cards.ts` maps each type to `load()`, which returns `{sections, blocks, note}`. `card.ts` (a card on its own) and `panel.ts` (a tab) render that same structure. To add a feature, add a `TYPES` entry in `config.ts` and a `CARDS` entry, then give it a switch in `settings.ts`. The panel's tabs are Home, AI, Dev, Clipboard and any other card; the types in `DEV` (`config.ts`) are sections of the one Dev tab, and `ON_HOME` (timer, system) live as Home cards with no tab. Only quick actions are capped (`MAX_QUICK`).

**Live items on the closed island** are `{icon, text, progress?}` (up to `MAX_PINS`). `aiLive()` builds them for the AI tools, and `main.ts` `updateLive()` adds music and the timer. Short messages, such as limit warnings and new songs, go through `tab.announce(note)`.

**Packaging.** The `Makefile`'s `install` target is the single file layout; `build-deb.sh`, `ledge.spec` and `arch/PKGBUILD` all call it, on `build/src` (rpm and Arch from the `make dist` tarball, which includes it). A new `.ts` file under `src/` is compiled and installed automatically. Release files are named by version (`ledge_<v>_all.deb`, `ledge-<v>-1.noarch.rpm`, `ledge-<v>-1-any.pkg.tar.zst`, `ledge-<v>.tar.gz`), and the AppStream file lists each release.

**Updates.** Settings → About checks GitHub only when clicked (`src/update.ts`): it downloads the package for the system's package manager, checks it against the release's `SHA256SUMS` and installs it with `pkexec`; the island then restarts itself (`watchUpdates`).

**Rename migration.** `config.ts` (moving folders at import) and `system.ts` `moveFromQuickAccess()` (autostart, keybinding path and Claude statusLine path) move a Quick Access install over to Ledge. `config.ts` skips this when `LEDGE_CONFIG_DIR` is set, so tests never touch real folders.

## Test and screenshot hooks

- `LEDGE_SHOT=<png>` with `src/settings.ts` renders the Settings window to a PNG and exits. Optional: `LEDGE_SHOT_SIZE=WxH`, `LEDGE_SHOT_PAGE=<section>`, `LEDGE_SHOT_EDIT`.
- `LEDGE_SHOT_VIEW=<tab id>` (`ai`, `media`, `clipboard`…) chooses the panel's first tab.
- The README images in `docs/images/` show a demo instance with made-up data (a fake HOME and a fake player on a private D-Bus session) on the maintainer's real desktop, captured through the screenshot portal with the desktop icons extension turned off, every window minimized and the top bar cropped. They must never show the maintainer's real usage, songs, paths, clipboard, desktop files or window titles. `screenshot.png` is the AppStream screenshot.

## Rules for this repository

- Never put the AI usage counters' or Cursor's tokens, or anything read from local logs, into logs, commits or screenshots. Only token counts, dates and limit figures are read.
- Anything that sends data off the computer has to be opt-in, explained in Settings, and listed in the README's Privacy section.
- UI text is short, plain and in sentence case. The look is soft greys (`#262626` / `#f6f6f6`), never pure black or white.
- Commits use the maintainer's GitHub noreply address and carry no AI attribution: no `Co-Authored-By` trailer, and no mention of Claude.
