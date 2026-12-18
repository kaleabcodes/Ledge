# RPM package for Fedora and openSUSE. packaging/build-rpm.sh builds it from this.
Name:           ledge
Version:        %{ledge_version}
Release:        1
Summary:        Your dev status on the edge of the screen
License:        MIT
URL:            https://github.com/kaleabcodes/ledge
Source0:        ledge-%{version}.tar.gz
BuildArch:      noarch
BuildRequires:  make
# Fedora names first, then openSUSE's.
Requires:       gjs
Requires:       curl
Requires:       (gtk3 or typelib-1_0-Gtk-3_0)
Requires:       (gtk4 or typelib-1_0-Gtk-4_0)
Requires:       ((libadwaita >= 1.6) or typelib-1_0-Adw-1)
Requires:       (librsvg2 or typelib-1_0-Rsvg-2_0)
Requires:       gsettings-desktop-schemas
Requires:       (xorg-x11-server-Xwayland or xwayland)
Recommends:     (gtk-layer-shell or typelib-1_0-GtkLayerShell-0_1)
Requires:       jq
Recommends:     wl-clipboard
Recommends:     (libnotify or libnotify-tools)
Recommends:     psmisc
Recommends:     wireplumber
Recommends:     (libayatana-appindicator-gtk3 or typelib-1_0-AyatanaAppIndicator3-0_1)

%description
A small island on the left, right or top edge of the screen that shows AI limits,
ports, music and clipboard history, and opens quick actions. Works on GNOME, and on
KDE, Hyprland, Sway and other Wayland desktops with gtk-layer-shell.

%prep
%autosetup

%build

%install
make install PREFIX=%{_prefix} DESTDIR=%{buildroot}
rm -rf %{buildroot}%{_datadir}/licenses/ledge # %%license puts them there

%files
%license LICENSE LICENSE-hugeicons LICENSE-meteocons
%{_bindir}/ledge
%{_datadir}/ledge/
%{_datadir}/applications/dev.kaleabcodes.Ledge.desktop
%{_datadir}/applications/dev.kaleabcodes.Ledge.Settings.desktop
%{_datadir}/icons/hicolor/scalable/apps/dev.kaleabcodes.Ledge.svg
%{_datadir}/metainfo/dev.kaleabcodes.Ledge.metainfo.xml
