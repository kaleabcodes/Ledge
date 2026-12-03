// Start at login and the global keyboard shortcut.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {APP_ID} from './config.js';

const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
export const COMMAND = here.startsWith('/usr/') ? 'quick-access' : `gjs -m "${here}/main.js"`;

const autostart = GLib.build_filenamev([GLib.get_user_config_dir(), 'autostart', `${APP_ID}.desktop`]);
export const getAutostart = () => GLib.file_test(autostart, GLib.FileTest.EXISTS);
export function setAutostart(on) {
    if (on) {
        GLib.mkdir_with_parents(GLib.path_get_dirname(autostart), 0o700);
        GLib.file_set_contents(autostart,
            `[Desktop Entry]\nType=Application\nName=Quick Access\nExec=${COMMAND}\nX-GNOME-Autostart-enabled=true\n`);
    } else if (getAutostart()) {
        GLib.unlink(autostart);
    }
}

// GNOME keeps custom shortcuts in a shared list: only touch our own entry.
const KEYS = 'org.gnome.settings-daemon.plugins.media-keys';
const PATH = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/quick-access/';
const entry = () => new Gio.Settings({schema_id: `${KEYS}.custom-keybinding`, path: PATH});
export function getShortcut() {
    const list = new Gio.Settings({schema_id: KEYS}).get_strv('custom-keybindings');
    return list.includes(PATH) ? entry().get_string('binding') : '';
}
export function setShortcut(binding) {
    const keys = new Gio.Settings({schema_id: KEYS});
    const others = keys.get_strv('custom-keybindings').filter(p => p !== PATH);
    const e = entry();
    if (binding) {
        e.set_string('name', 'Quick Access');
        e.set_string('command', `${COMMAND} --toggle`);
        e.set_string('binding', binding);
        keys.set_strv('custom-keybindings', [...others, PATH]);
    } else {
        keys.set_strv('custom-keybindings', others);
        for (const k of ['name', 'command', 'binding'])
            e.reset(k);
    }
    Gio.Settings.sync();
}
