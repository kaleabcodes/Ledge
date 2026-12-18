#!/bin/bash
# Builds dist/ledge_<version>_all.deb from build/src (run make build first). Does not install anything.
set -euo pipefail
umask 022
cd "$(dirname "$0")/.."
VERSION=${1:-$(cat VERSION)}
ROOT=$(mktemp -d); trap 'rm -rf "$ROOT"' EXIT
chmod 755 "$ROOT"
make --no-print-directory install PREFIX=/usr DESTDIR="$ROOT" >/dev/null
install -Dm644 LICENSE "$ROOT/usr/share/doc/ledge/copyright" # where Debian looks for it
install -d "$ROOT/DEBIAN" dist
cat > "$ROOT/DEBIAN/control" <<D
Package: ledge
Version: $VERSION
Architecture: all
Maintainer: kaleabcodes <63899557+kaleabcodes@users.noreply.github.com>
Depends: gjs, curl, jq, gir1.2-gtk-3.0, gir1.2-gtk-4.0, gir1.2-adw-1 (>= 1.6), gir1.2-rsvg-2.0, gsettings-desktop-schemas, xwayland
Recommends: gir1.2-gtklayershell-0.1, gir1.2-ayatanaappindicator3-0.1, wl-clipboard, libnotify-bin, psmisc, wireplumber, xdg-terminal-exec
Conflicts: quick-access
Replaces: quick-access
Section: utils
Priority: optional
Description: Your dev status on the edge of the screen
 A small island on the left, right or top edge of the screen that shows AI limits,
 ports, music and clipboard history, and opens quick actions. Works on GNOME, and on
 KDE, Hyprland, Sway and other Wayland desktops with gtk-layer-shell.
D
dpkg-deb --root-owner-group --build "$ROOT" "dist/ledge_${VERSION}_all.deb"
