#!/bin/sh
# Installs or updates Ledge from the latest GitHub release, then restarts it.
# Usage: curl -fsSL https://raw.githubusercontent.com/kaleabcodes/ledge/main/install.sh | sh
set -eu

repo=https://github.com/kaleabcodes/ledge
say() { printf '%s\n' "$*"; }
fail() { say "Ledge: $*" >&2; exit 1; }

command -v curl >/dev/null 2>&1 || fail 'curl is needed'
if [ "$(id -u)" -eq 0 ]; then sudo=''; else
    command -v sudo >/dev/null 2>&1 || fail 'sudo is needed'
    sudo=sudo
fi

tag=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$repo/releases/latest") || fail 'could not reach GitHub'
tag=${tag##*/}
version=${tag#v}
case "$version" in ''|*[!0-9.]*) fail "could not find the latest version (got '$tag')" ;; esac

if command -v ledge >/dev/null 2>&1; then
    current=$(sed -n "s/^export const VERSION = '\(.*\)';/\1/p" "$(sed -n 's/^exec gjs -m \(.*\)main.js.*/\1/p' "$(command -v ledge)")config.js" 2>/dev/null || true)
    if [ "${current:-}" = "$version" ] && [ "${1:-}" != '--force' ]; then
        say "Ledge $version is already installed."
        exit 0
    fi
fi

if command -v apt-get >/dev/null 2>&1; then file="ledge_${version}_all.deb"
elif command -v dnf >/dev/null 2>&1 || command -v zypper >/dev/null 2>&1; then file="ledge-${version}-1.noarch.rpm"
elif command -v pacman >/dev/null 2>&1; then file="ledge-${version}-1-any.pkg.tar.zst"
else file="ledge-${version}.tar.gz"
fi

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
say "Downloading Ledge $version…"
curl -fL --progress-bar -o "$dir/$file" "$repo/releases/download/$tag/$file" || fail "could not download $file"
curl -fsSL -o "$dir/SHA256SUMS" "$repo/releases/download/$tag/SHA256SUMS" || fail 'could not download SHA256SUMS'
(cd "$dir" && grep " $file\$" SHA256SUMS | sha256sum -c --status) || fail "$file does not match SHA256SUMS"

say "Installing…"
case "$file" in
    *.deb) $sudo apt-get install -y "$dir/$file" ;;
    *.rpm) if command -v dnf >/dev/null 2>&1; then $sudo dnf install -y "$dir/$file"
           else $sudo zypper --non-interactive install --allow-unsigned-rpm "$dir/$file"; fi ;;
    *.zst) $sudo pacman -U --noconfirm "$dir/$file" ;;
    *) tar -xzf "$dir/$file" -C "$dir" && (cd "$dir/ledge-$version" && $sudo make install) ;;
esac

if pgrep -u "$(id -u)" -f 'share/ledge/main.js' >/dev/null 2>&1; then
    ledge --quit >/dev/null 2>&1 || true
    sleep 1
    (setsid ledge >/dev/null 2>&1 &) || true
    say "Ledge $version is installed and was restarted."
else
    say "Ledge $version is installed. Open Ledge from your apps."
fi
