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
