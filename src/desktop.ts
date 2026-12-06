import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const desktops = (GLib.getenv('XDG_CURRENT_DESKTOP') ?? '').toLowerCase().split(':');
export const isGnome = desktops.some(d => ['gnome', 'ubuntu', 'unity', 'pop'].includes(d));

export const hasSchema = id => Boolean(Gio.SettingsSchemaSource.get_default()?.lookup(id, true));

function hasTypelib(name) {
    const dirs = (GLib.getenv('GI_TYPELIB_PATH') ?? '').split(':').filter(Boolean);
    for (const base of ['/usr/lib', '/usr/lib64', '/usr/local/lib', '/usr/local/lib64']) {
        dirs.push(`${base}/girepository-1.0`);
        try {
            const children = Gio.File.new_for_path(base).enumerate_children('standard::name', 0, null);
            for (let info; (info = children.next_file(null));) {
                if (info.get_name().includes('-linux-'))
                    dirs.push(`${base}/${info.get_name()}/girepository-1.0`);
            }
        } catch {}
    }
    return dirs.some(d => GLib.file_test(`${d}/${name}.typelib`, GLib.FileTest.EXISTS));
}

export const placement = (() => {
    const chosen = GLib.getenv('LEDGE_BACKEND');
    if (chosen === 'x11' || chosen === 'layer')
        return chosen;
    return GLib.getenv('WAYLAND_DISPLAY') && !isGnome && hasTypelib('GtkLayerShell-0.1') ? 'layer' : 'x11';
})();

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
        const [value] = <[GLib.Variant]>portal.call_sync('ReadOne', new GLib.Variant('(ss)', ['org.freedesktop.appearance', 'color-scheme']),
            Gio.DBusCallFlags.NONE, 500, null).deepUnpack();
        read(value);
        portal.connect('g-signal', (_p, _sender, signal, params) => {
            const [ns, key, value] = <[string, string, GLib.Variant]>params.deepUnpack();
            if (signal === 'SettingChanged' && ns === 'org.freedesktop.appearance' && key === 'color-scheme') {
                read(value);
                onChange?.();
            }
        });
        return {dark: () => dark, portal};
    } catch {
        return {dark: () => false};
    }
}
