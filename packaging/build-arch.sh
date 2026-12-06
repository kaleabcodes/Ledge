#!/bin/bash
# Builds dist/ledge-<version>-1-any.pkg.tar.zst from this checkout with makepkg, as a normal
# user on Arch (pacman -S base-devel git). Does not install anything.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(cat VERSION)
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
mkdir -p dist
sed "s/^pkgver=.*/pkgver=$VERSION/" packaging/arch/PKGBUILD > "$WORK/PKGBUILD"
# makepkg uses a source file that is already there instead of downloading it.
git archive --format=tar.gz --prefix="ledge-$VERSION/" -o "$WORK/ledge-$VERSION.tar.gz" HEAD
(cd "$WORK" && PKGEXT=.pkg.tar.zst makepkg --nodeps --noconfirm)
cp "$WORK"/ledge-"$VERSION"-1-any.pkg.tar.zst dist/
echo "dist/ledge-$VERSION-1-any.pkg.tar.zst"
