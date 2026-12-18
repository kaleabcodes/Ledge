# Contributing to Ledge

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Report a bug or suggest an idea

[Open an issue](https://github.com/kaleabcodes/ledge/issues/new/choose) and pick a template. For a bug, include your Ubuntu version, the Ledge version (`apt policy ledge`) and what you saw. If the island looks wrong, a screenshot helps most.

Found a security problem? Don't open a public issue; see [SECURITY.md](SECURITY.md).

## Run Ledge from source

```bash
sudo apt install gjs gir1.2-gtk-3.0 gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-rsvg-2.0 xvfb nodejs npm
git clone https://github.com/kaleabcodes/ledge.git
cd ledge
npm ci                 # TypeScript, only to build
make build             # compile src/*.ts to build/src/*.js
ledge --quit           # stop an installed Ledge, if you have one
gjs -m build/src/main.js
```

To try something without touching your own settings, point Ledge at a temporary folder:

```bash
LEDGE_CONFIG_DIR=$(mktemp -d) gjs -m build/src/main.js
```

## Make a change

1. Fork the repository and create a branch from `main`.
2. Keep the change focused: one fix or feature per pull request.
3. Run the tests. They build first and use a throwaway home folder, so your settings stay untouched:

   ```bash
   tests/run.sh
   ```

4. If you changed how something looks, add a before and after screenshot to the pull request.
5. Open the pull request and describe what changed and why.

## Code style

- TypeScript for GJS, compiled by `make build`; no runtime dependencies beyond the system libraries. `make check` must pass with no errors.
- Imports name the compiled file: `import {x} from './config.js'`, even though the source is `config.ts`.
- Four spaces, single quotes, semicolons. Match the code around your change.
- No comments in the code: name things so it reads without them.
- Text people see is short, plain and in sentence case: "Clipboard history", not "Clipboard History".
- Nothing leaves the computer unless the person turned it on. A change that sends data anywhere must say so in Settings and in the README's Privacy section.

## Where things live

```
src/
├── main.ts                  Entry point and command line
├── tab.ts                   The island window
├── panel.ts                 The panel the island opens into, and Home
├── card.ts, cards.ts        Card windows and the data behind each card
├── draw.ts                  Island shape and drawing, in Cairo
├── place.ts, desktop.ts     Placing windows on the edge (X11 or the layer shell)
├── usage.ts                 Worker that counts AI tokens from local logs
├── media.ts, lyrics.ts      Music and lyrics
├── clipboard.ts             Clipboard history
├── ports.ts                 Who holds each port
├── weather.ts, weather/     Forecast from Open-Meteo, and its icons
├── tray.ts                  Tray icon
├── actions.ts               Quick actions
├── settings.ts              The Settings app (GTK 4, libadwaita)
├── system.ts                Start at login, keyboard shortcut, Claude status line
├── config.ts, colors.ts, icons.ts   Settings storage, colour themes, icons
└── claude-statusline.sh     Saves Claude's limit percentages
tests/                       Test suites; tests/run.sh runs them all
packaging/                   .deb, .rpm and Arch packages, icon, desktop entries, AppStream data
docs/images/                 README screenshots
```

`make install DESTDIR=/tmp/ledge-root PREFIX=/usr` shows what every package installs, and `packaging/build-deb.sh` builds a `.deb` in `dist/` (`build-rpm.sh` and `build-arch.sh` too).

## Release

Raise the number in `VERSION`, add the release to `packaging/dev.kaleabcodes.Ledge.metainfo.xml`, commit, then tag it:

```bash
git tag v$(cat VERSION) && git push origin v$(cat VERSION)
```

The release workflow tests and builds the packages, then publishes them with checksums as a GitHub release.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
