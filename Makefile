# Installs Ledge on any distribution. Every package (.deb, .rpm, Arch) is built from this.
#   sudo make install            # into /usr/local
#   make install PREFIX=/usr DESTDIR=/tmp/root
#   sudo make uninstall
PREFIX ?= /usr/local
DESTDIR ?=
ID := dev.kaleabcodes.Ledge
SHARE := $(DESTDIR)$(PREFIX)/share
VERSION := $(shell cat VERSION)

.PHONY: install uninstall test dist

install:
	install -Dm644 -t $(SHARE)/ledge src/*.js
	install -Dm755 -t $(SHARE)/ledge src/claude-statusline.sh
	install -Dm644 -t $(SHARE)/icons/hicolor/scalable/apps packaging/$(ID).svg
	install -Dm644 -t $(SHARE)/metainfo packaging/$(ID).metainfo.xml
	install -Dm644 LICENSE $(SHARE)/licenses/ledge/LICENSE
	install -Dm644 LICENSE-hugeicons $(SHARE)/licenses/ledge/LICENSE-hugeicons
	install -d $(DESTDIR)$(PREFIX)/bin $(SHARE)/applications
	printf '#!/bin/sh\nexec gjs -m %s/share/ledge/main.js "$$@"\n' '$(PREFIX)' > $(DESTDIR)$(PREFIX)/bin/ledge
	chmod 755 $(DESTDIR)$(PREFIX)/bin/ledge
	sed 's|@BIN@|$(PREFIX)/bin/ledge|' packaging/$(ID).desktop.in > $(SHARE)/applications/$(ID).desktop
	chmod 644 $(SHARE)/applications/$(ID).desktop

uninstall:
	rm -rf $(SHARE)/ledge $(SHARE)/licenses/ledge
	rm -f $(DESTDIR)$(PREFIX)/bin/ledge $(SHARE)/applications/$(ID).desktop \
		$(SHARE)/icons/hicolor/scalable/apps/$(ID).svg $(SHARE)/metainfo/$(ID).metainfo.xml

test:
	tests/run.sh

# dist/ledge-<version>.tar.gz, the source with everything make install needs.
dist:
	mkdir -p dist
	git archive --format=tar.gz --prefix=ledge-$(VERSION)/ -o dist/ledge-$(VERSION).tar.gz HEAD
