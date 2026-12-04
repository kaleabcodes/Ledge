#!/bin/bash
# Builds dist/quick-access_<version>_all.deb. Does not install anything.
set -euo pipefail
umask 022
cd "$(dirname "$0")/.."
VERSION=${1:-$(cat VERSION)}
ID=dev.kaleabcodes.QuickAccess
ROOT=$(mktemp -d); trap 'rm -rf "$ROOT"' EXIT
chmod 755 "$ROOT"
install -Dm644 -t "$ROOT/usr/share/quick-access" ./*.js
install -Dm644 -t "$ROOT/usr/share/icons/hicolor/scalable/apps" "packaging/$ID.svg"
install -Dm755 -t "$ROOT/usr/share/quick-access" claude-statusline.sh
install -Dm644 LICENSE-hugeicons "$ROOT/usr/share/doc/quick-access/LICENSE-hugeicons"
install -d "$ROOT/usr/bin" "$ROOT/usr/share/applications" "$ROOT/DEBIAN" dist
printf '#!/bin/sh\nexec gjs -m /usr/share/quick-access/main.js "$@"\n' > "$ROOT/usr/bin/quick-access"
chmod 755 "$ROOT/usr/bin/quick-access"
cat > "$ROOT/usr/share/applications/$ID.desktop" <<D
[Desktop Entry]
Type=Application
Name=Quick Access
Comment=Quick actions on the edge of your screen
Exec=quick-access --settings
Icon=$ID
Categories=Utility;
D
cat > "$ROOT/DEBIAN/control" <<D
Package: quick-access
Version: $VERSION
Architecture: all
Maintainer: kaleabcodes <noreply@kaleabcodes.dev>
Depends: gjs, gir1.2-gtk-3.0, gir1.2-gtk-4.0, gir1.2-adw-1 (>= 1.6), gir1.2-rsvg-2.0, xwayland
Recommends: jq, wl-clipboard, libnotify-bin, psmisc, wireplumber, xdg-terminal-exec
Section: utils
Priority: optional
Description: Quick actions on the edge of your screen
 A small tab on the left, right or top edge that opens configurable actions.
D
dpkg-deb --root-owner-group --build "$ROOT" "dist/quick-access_${VERSION}_all.deb"
