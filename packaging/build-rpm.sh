#!/bin/bash
# Builds dist/ledge-<version>-1.noarch.rpm with rpmbuild (dnf install rpm-build make git), from
# the tarball make dist makes (run make build first). Does not install anything.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(cat VERSION)
TOP=$(mktemp -d); trap 'rm -rf "$TOP"' EXIT
mkdir -p "$TOP/SOURCES" dist
make --no-print-directory dist >/dev/null
cp "dist/ledge-$VERSION.tar.gz" "$TOP/SOURCES/"
rpmbuild -bb --define "_topdir $TOP" --define "ledge_version $VERSION" packaging/ledge.spec
cp "$TOP"/RPMS/noarch/ledge-"$VERSION"-1.noarch.rpm dist/
echo "dist/ledge-$VERSION-1.noarch.rpm"
