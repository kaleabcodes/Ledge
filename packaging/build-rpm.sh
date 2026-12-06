#!/bin/bash
# Builds dist/ledge-<version>-1.noarch.rpm with rpmbuild (dnf install rpm-build make git).
# Does not install anything.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(cat VERSION)
TOP=$(mktemp -d); trap 'rm -rf "$TOP"' EXIT
mkdir -p "$TOP/SOURCES" dist
git archive --format=tar.gz --prefix="ledge-$VERSION/" -o "$TOP/SOURCES/ledge-$VERSION.tar.gz" HEAD
rpmbuild -bb --define "_topdir $TOP" --define "ledge_version $VERSION" packaging/ledge.spec
cp "$TOP"/RPMS/noarch/ledge-"$VERSION"-1.noarch.rpm dist/
echo "dist/ledge-$VERSION-1.noarch.rpm"
