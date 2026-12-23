import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {APP_ID, CONFIG_DIR} from './config.js';
import {hasSchema, isGnome} from './desktop.js';

const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
export const COMMAND = here.startsWith('/usr/') ? 'ledge' : `gjs -m "${here}/main.js"`;

const autostart = GLib.build_filenamev([GLib.get_user_config_dir(), 'autostart', `${APP_ID}.desktop`]);
export const getAutostart = () => GLib.file_test(autostart, GLib.FileTest.EXISTS);
export function setAutostart(on) {
    if (on) {
        GLib.mkdir_with_parents(GLib.path_get_dirname(autostart), 0o700);
        GLib.file_set_contents(autostart,
            `[Desktop Entry]\nType=Application\nName=Ledge\nExec=${COMMAND}\nX-GNOME-Autostart-enabled=true\n`);
    } else if (getAutostart()) {
        GLib.unlink(autostart);
    }
}

const KEYS = 'org.gnome.settings-daemon.plugins.media-keys';
const PATH = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/ledge/';
const entry = () => new Gio.Settings({schema_id: `${KEYS}.custom-keybinding`, path: PATH});
export const canSetShortcut = isGnome && hasSchema(KEYS);
export function getShortcut() {
    if (!canSetShortcut)
        return '';
    const list = new Gio.Settings({schema_id: KEYS}).get_strv('custom-keybindings');
    return list.includes(PATH) ? entry().get_string('binding') : '';
}
const NOTES = 'org.gnome.desktop.notifications';
export const canQuiet = isGnome && hasSchema(NOTES);
const quietFlag = GLib.build_filenamev([CONFIG_DIR, 'data', 'paused-banners']);
export function setQuiet(on: boolean) {
    if (!canQuiet)
        return false;
    const s = new Gio.Settings({schema_id: NOTES});
    const ours = GLib.file_test(quietFlag, GLib.FileTest.EXISTS);
    if (on && !ours && s.get_boolean('show-banners')) {
        GLib.mkdir_with_parents(GLib.path_get_dirname(quietFlag), 0o700);
        GLib.file_set_contents(quietFlag, '');
        s.set_boolean('show-banners', false);
    } else if (!on && ours) {
        GLib.unlink(quietFlag);
        s.set_boolean('show-banners', true);
    }
    Gio.Settings.sync();
    return on && GLib.file_test(quietFlag, GLib.FileTest.EXISTS);
}

export function useSearchShortcut() {
    if (getShortcut() && entry().get_string('command') === `${COMMAND} --toggle`)
        entry().set_string('command', `${COMMAND} --search`);
}
export function setShortcut(binding) {
    const keys = new Gio.Settings({schema_id: KEYS});
    const others = keys.get_strv('custom-keybindings').filter(p => p !== PATH);
    const e = entry();
    if (binding) {
        e.set_string('name', 'Ledge');
        e.set_string('command', `${COMMAND} --search`);
        e.set_string('binding', binding);
        keys.set_strv('custom-keybindings', [...others, PATH]);
    } else {
        keys.set_strv('custom-keybindings', others);
        for (const k of ['name', 'command', 'binding'])
            e.reset(k);
    }
    Gio.Settings.sync();
}

const dataDir = GLib.build_filenamev([GLib.get_user_data_dir(), 'ledge']);
const script = GLib.build_filenamev([dataDir, 'claude-statusline.sh']);
const previous = GLib.build_filenamev([dataDir, 'previous-statusline.sh']);
const claudeDir = GLib.getenv('CLAUDE_CONFIG_DIR') ?? GLib.build_filenamev([GLib.get_home_dir(), '.claude']);
const claudeFile = GLib.build_filenamev([claudeDir, 'settings.json']);
const isFile = p => GLib.file_test(p, GLib.FileTest.EXISTS);
const readText = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);
const isOurs = settings => settings.statusLine?.command?.includes('/ledge/claude-statusline.sh') ?? false;

function readClaude() {
    if (!isFile(claudeFile))
        return {};
    const settings = JSON.parse(readText(claudeFile));
    if (settings === null || typeof settings !== 'object' || Array.isArray(settings))
        throw new Error('Claude settings.json has an unexpected format');
    return settings;
}

const bundled = () => readText(GLib.build_filenamev([here, 'claude-statusline.sh']));
function installScript() {
    GLib.file_set_contents(script, bundled());
    GLib.chmod(script, 0o755);
}

export function refreshClaudeScript() {
    if (getClaudeLimits() && readText(script) !== bundled())
        installScript();
}

export function syncClaudeScript(on) {
    if (!hasClaude())
        return;
    if (!on) {
        if (getClaudeLimits())
            setClaudeLimits(false);
    } else if (getClaudeLimits()) {
        refreshClaudeScript();
    } else {
        setClaudeLimits(true);
    }
}

export const hasClaude = () => GLib.file_test(claudeDir, GLib.FileTest.IS_DIR);
export function getClaudeLimits() {
    try {
        return isOurs(readClaude()) && isFile(script);
    } catch {
        return false;
    }
}
export function setClaudeLimits(on) {
    const settings = readClaude();
    if (on) {
        if (!GLib.find_program_in_path('jq'))
            throw new Error('Install jq first: sudo apt install jq');
        GLib.mkdir_with_parents(dataDir, 0o700);
        if (!isOurs(settings)) {
            const old = settings.statusLine?.command;
            if (old)
                GLib.file_set_contents(previous, old);
            else if (isFile(previous))
                GLib.unlink(previous);
            if (isFile(claudeFile) && !isFile(`${claudeFile}.before-ledge`)) {
                Gio.File.new_for_path(claudeFile).copy(Gio.File.new_for_path(`${claudeFile}.before-ledge`),
                    Gio.FileCopyFlags.NONE, null, null);
            }
        }
        installScript();
        settings.statusLine = {...settings.statusLine, type: 'command',
            command: /^[\w./-]+$/.test(script) ? script : GLib.shell_quote(script)};
    } else {
        if (!isOurs(settings))
            return;
        if (isFile(previous))
            settings.statusLine.command = readText(previous);
        else
            delete settings.statusLine;
    }
    Gio.File.new_for_path(claudeFile).replace_contents(new TextEncoder().encode(`${JSON.stringify(settings, null, 2)}\n`),
        null, false, Gio.FileCreateFlags.NONE, null);
}

export function moveFromQuickAccess() {
    const oldStart = GLib.build_filenamev([GLib.get_user_config_dir(), 'autostart', 'dev.kaleabcodes.QuickAccess.desktop']);
    if (isFile(oldStart)) {
        GLib.unlink(oldStart);
        setAutostart(true);
    }
    const OLD = '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/quick-access/';
    const keys = hasSchema(KEYS) ? new Gio.Settings({schema_id: KEYS}) : null;
    if (keys?.get_strv('custom-keybindings').includes(OLD)) {
        const old = new Gio.Settings({schema_id: `${KEYS}.custom-keybinding`, path: OLD});
        const binding = old.get_string('binding');
        keys.set_strv('custom-keybindings', keys.get_strv('custom-keybindings').filter(p => p !== OLD));
        for (const k of ['name', 'command', 'binding'])
            old.reset(k);
        setShortcut(binding);
    }
    const settings = readClaude();
    if (settings.statusLine?.command?.includes('/quick-access/claude-statusline.sh') && isFile(script)) {
        settings.statusLine.command = /^[\w./-]+$/.test(script) ? script : GLib.shell_quote(script);
        Gio.File.new_for_path(claudeFile).replace_contents(new TextEncoder().encode(`${JSON.stringify(settings, null, 2)}\n`),
            null, false, Gio.FileCreateFlags.NONE, null);
    }
}
