# Contributing to Ledge

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Report a bug or suggest an idea

[Open an issue](https://github.com/kaleabcodes/ledge/issues/new/choose) and pick a template. For a bug, include your Ubuntu version, the Ledge version (`apt policy ledge`) and what you saw. If the island looks wrong, a screenshot helps most.

Found a security problem? Don't open a public issue; see [SECURITY.md](SECURITY.md).

## Run Ledge from source

```bash
sudo apt install gjs gir1.2-gtk-3.0 gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-rsvg-2.0 xvfb
git clone https://github.com/kaleabcodes/ledge.git
cd ledge
ledge --quit           # stop an installed Ledge, if you have one
gjs -m src/main.js
```

To try something without touching your own settings, point Ledge at a temporary folder:

```bash
LEDGE_CONFIG_DIR=$(mktemp -d) gjs -m src/main.js
```

## Make a change

1. Fork the repository and create a branch from `main`.
2. Keep the change focused: one fix or feature per pull request.
3. Run the tests. They use a throwaway home folder, so your settings stay untouched:

   ```bash
   tests/run.sh
   ```

4. If you changed how something looks, add a before and after screenshot to the pull request.
5. Open the pull request and describe what changed and why.

## Code style

- Plain JavaScript modules for GJS; no build step and no dependencies beyond the system libraries.
- Four spaces, single quotes, semicolons. Match the code around your change.
- Comments say why, not what.
- Text people see is short, plain and in sentence case: "Clipboard history", not "Clipboard History".
- Nothing leaves the computer unless the person turned it on. A change that sends data anywhere must say so in Settings and in the README's Privacy section.

## Where things live

`src/` holds the app, `tests/` the test suites, `packaging/` the `.deb` build. The README's [project structure](README.md#project-structure) says what each file does.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
