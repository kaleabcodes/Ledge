#!/bin/bash
# Builds dist/ledge_<version>_all.deb. Does not install anything.
set -euo pipefail
umask 022
cd "$(dirname "$0")/.."
VERSION=${1:-$(cat VERSION)}
ID=dev.kaleabcodes.Ledge
ROOT=$(mktemp -d); trap 'rm -rf "$ROOT"' EXIT
chmod 755 "$ROOT"
install -Dm644 -t "$ROOT/usr/share/ledge" src/*.js
install -Dm644 -t "$ROOT/usr/share/icons/hicolor/scalable/apps" "packaging/$ID.svg"
install -Dm755 -t "$ROOT/usr/share/ledge" src/claude-statusline.sh
install -Dm644 LICENSE "$ROOT/usr/share/doc/ledge/copyright"
install -Dm644 LICENSE-hugeicons "$ROOT/usr/share/doc/ledge/LICENSE-hugeicons"
install -d "$ROOT/usr/bin" "$ROOT/usr/share/applications" "$ROOT/DEBIAN" dist
printf '#!/bin/sh\nexec gjs -m /usr/share/ledge/main.js "$@"\n' > "$ROOT/usr/bin/ledge"
chmod 755 "$ROOT/usr/bin/ledge"
cat > "$ROOT/usr/share/applications/$ID.desktop" <<D
[Desktop Entry]
Type=Application
Name=Ledge
Comment=Your dev status on the edge of the screen
Exec=ledge --settings
Icon=$ID
Categories=Utility;
D
cat > "$ROOT/DEBIAN/control" <<D
Package: ledge
Version: $VERSION
Architecture: all
Maintainer: kaleabcodes <63899557+kaleabcodes@users.noreply.github.com>
Depends: gjs, gir1.2-gtk-3.0, gir1.2-gtk-4.0, gir1.2-adw-1 (>= 1.6), gir1.2-rsvg-2.0, gsettings-desktop-schemas, xwayland
Recommends: jq, wl-clipboard, libnotify-bin, psmisc, wireplumber, xdg-terminal-exec
Conflicts: quick-access
Replaces: quick-access
Section: utils
Priority: optional
Description: Your dev status on the edge of the screen
 A small island on the left, right or top edge of the screen that shows AI limits,
 ports, music and clipboard history, and opens quick actions.
D
dpkg-deb --root-owner-group --build "$ROOT" "dist/ledge_${VERSION}_all.deb"
