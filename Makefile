# Builds and installs Ledge on any distribution. Every package (.deb, .rpm, Arch) is built from this.
#   npm ci && make build         # compile src/*.ts and tests/*.ts to build/ (needs Node, only to build)
#   sudo make install            # into /usr/local
#   make install PREFIX=/usr DESTDIR=/tmp/root
#   sudo make uninstall
# The release's ledge-<version>.tar.gz already holds build/src, so installing from it needs no Node.
PREFIX ?= /usr/local
DESTDIR ?=
ID := dev.kaleabcodes.Ledge
SHARE := $(DESTDIR)$(PREFIX)/share
VERSION := $(shell cat VERSION)

.PHONY: build check install uninstall test dist clean

# build/src: the app, as GJS runs it. build/tests: the test suites.
build:
	npx tsc -p . --noEmit # the app, strictly
	rm -rf build
	npx tsc -p tests
	sed -i "s/@VERSION@/$(VERSION)/" build/src/config.js
	cp src/claude-statusline.sh build/src/
	cp -r src/weather build/src/
	chmod +x build/src/main.js build/src/claude-statusline.sh

# Type-check without building.
check:
	npx tsc -p . --noEmit
	npx tsc -p tests --noEmit

install:
	@test -f build/src/main.js || { echo 'build/src is missing: run "npm ci && make build" first.' >&2; exit 1; }
	install -Dm644 -t $(SHARE)/ledge build/src/*.js
	install -Dm755 -t $(SHARE)/ledge build/src/claude-statusline.sh
	install -Dm644 -t $(SHARE)/ledge/weather build/src/weather/*.svg
	install -Dm644 -t $(SHARE)/icons/hicolor/scalable/apps packaging/$(ID).svg
	install -Dm644 -t $(SHARE)/metainfo packaging/$(ID).metainfo.xml
	install -Dm644 LICENSE $(SHARE)/licenses/ledge/LICENSE
	install -Dm644 LICENSE-hugeicons $(SHARE)/licenses/ledge/LICENSE-hugeicons
	install -Dm644 LICENSE-meteocons $(SHARE)/licenses/ledge/LICENSE-meteocons
	install -d $(DESTDIR)$(PREFIX)/bin $(SHARE)/applications
	printf '#!/bin/sh\nexec gjs -m %s/share/ledge/main.js "$$@"\n' '$(PREFIX)' > $(DESTDIR)$(PREFIX)/bin/ledge
	chmod 755 $(DESTDIR)$(PREFIX)/bin/ledge
	sed 's|@BIN@|$(PREFIX)/bin/ledge|' packaging/$(ID).desktop.in > $(SHARE)/applications/$(ID).desktop
	sed 's|@BIN@|$(PREFIX)/bin/ledge|' packaging/$(ID).Settings.desktop.in > $(SHARE)/applications/$(ID).Settings.desktop
	chmod 644 $(SHARE)/applications/$(ID).desktop $(SHARE)/applications/$(ID).Settings.desktop

uninstall:
	rm -rf $(SHARE)/ledge $(SHARE)/licenses/ledge
	rm -f $(DESTDIR)$(PREFIX)/bin/ledge $(SHARE)/applications/$(ID).desktop $(SHARE)/applications/$(ID).Settings.desktop \
		$(SHARE)/icons/hicolor/scalable/apps/$(ID).svg $(SHARE)/metainfo/$(ID).metainfo.xml

test:
	tests/run.sh

# dist/ledge-<version>.tar.gz: the source of HEAD plus the compiled build/src, so every
# package can be made from it with make install alone.
dist:
	@test -f build/src/main.js || { echo 'build/src is missing: run "make build" first.' >&2; exit 1; }
	mkdir -p dist
	git archive --format=tar --prefix=ledge-$(VERSION)/ -o dist/ledge-$(VERSION).tar HEAD
	tar --owner=0 --group=0 --transform 's|^|ledge-$(VERSION)/|' -rf dist/ledge-$(VERSION).tar build/src
	gzip -nf dist/ledge-$(VERSION).tar

clean:
	rm -rf build dist
