// What kind of desktop Ledge runs on, so it works beyond GNOME. GLib and Gio only: main.js
// reads `placement` before GTK loads, and Settings (GTK 4) imports this too.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const desktops = (GLib.getenv('XDG_CURRENT_DESKTOP') ?? '').toLowerCase().split(':');
export const isGnome = desktops.some(d => ['gnome', 'ubuntu', 'unity', 'pop'].includes(d));

export const hasSchema = id => Boolean(Gio.SettingsSchemaSource.get_default()?.lookup(id, true));

// Looks for a typelib without loading it: loading GtkLayerShell would load GTK too early.
function hasTypelib(name) {
    const dirs = (GLib.getenv('GI_TYPELIB_PATH') ?? '').split(':').filter(Boolean);
    for (const base of ['/usr/lib', '/usr/lib64', '/usr/local/lib', '/usr/local/lib64']) {
        dirs.push(`${base}/girepository-1.0`);
        try { // multiarch folders, like /usr/lib/x86_64-linux-gnu
            const children = Gio.File.new_for_path(base).enumerate_children('standard::name', 0, null);
            for (let info; (info = children.next_file(null));) {
                if (info.get_name().includes('-linux-'))
                    dirs.push(`${base}/${info.get_name()}/girepository-1.0`);
            }
        } catch {}
    }
    return dirs.some(d => GLib.file_test(`${d}/${name}.typelib`, GLib.FileTest.EXISTS));
}

// How the island, panel and cards place themselves on the screen edge:
// 'layer': gtk-layer-shell, on Wayland desktops that support it (KDE, Hyprland, Sway, COSMIC…).
// 'x11': through X11 or XWayland. GNOME has no layer shell, but lets X11 windows place themselves.
// LEDGE_BACKEND=x11 or =layer chooses by hand.
export const placement = (() => {
    const chosen = GLib.getenv('LEDGE_BACKEND');
    if (chosen === 'x11' || chosen === 'layer')
        return chosen;
    return GLib.getenv('WAYLAND_DISPLAY') && !isGnome && hasTypelib('GtkLayerShell-0.1') ? 'layer' : 'x11';
})();

// Dark or light, from GNOME's setting, or else from the desktop portal, which KDE and others fill in.
// Returns {dark()}; onChange runs when it changes.
export function colorScheme(onChange) {
    const GNOME = 'org.gnome.desktop.interface';
    if (isGnome && hasSchema(GNOME)) {
        const s = new Gio.Settings({schema_id: GNOME});
        s.connect('changed::color-scheme', () => onChange?.());
        return {dark: () => s.get_string('color-scheme') === 'prefer-dark', settings: s};
    }
    let dark = false;
    const read = v => { dark = v?.recursiveUnpack?.() === 1; };
    try {
        const portal = Gio.DBusProxy.new_for_bus_sync(Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START_AT_CONSTRUCTION,
            null, 'org.freedesktop.portal.Desktop', '/org/freedesktop/portal/desktop', 'org.freedesktop.portal.Settings', null);
        const [value] = portal.call_sync('ReadOne', new GLib.Variant('(ss)', ['org.freedesktop.appearance', 'color-scheme']),
            Gio.DBusCallFlags.NONE, 500, null).deepUnpack();
        read(value);
        portal.connect('g-signal', (_p, _sender, signal, params) => {
            const [ns, key, value] = params.deepUnpack();
            if (signal === 'SettingChanged' && ns === 'org.freedesktop.appearance' && key === 'color-scheme') {
                read(value);
                onChange?.();
            }
        });
        return {dark: () => dark, portal};
    } catch {
        return {dark: () => false}; // no portal: light
    }
}
