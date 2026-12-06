import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EDITORS, loadConfig} from './config.js';
import {isGnome} from './desktop.js';

const has = cmd => GLib.find_program_in_path(cmd) !== null;

// The island shows every notification too.
export const island = {announce() {}};

export function notify(title, body = '', icon = 'zap') {
    island.announce({icon, title, text: body});
    if (has('notify-send'))
        Gio.Subprocess.new(['notify-send', '-a', 'Ledge', '--', title, body], Gio.SubprocessFlags.NONE);
    else
        printerr(`${title}: ${body}`);
}

function spawn(argv, cwd = null) {
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    launcher.set_cwd(cwd ?? GLib.get_home_dir());
    return launcher.spawnv(argv);
}

// Runs something short and reports failure (and optionally success).
function run(argv, {cwd, done, fail}) {
    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE,
    });
    launcher.set_cwd(cwd ?? GLib.get_home_dir());
    const proc = launcher.spawnv(argv);
    proc.communicate_utf8_async(null, null, (p, res) => {
        let err = '';
        try {
            [, , err] = p.communicate_utf8_finish(res);
        } catch (e) {
            err = e.message;
        }
        if (p.get_successful()) {
            if (done)
                notify(done);
        } else {
            notify(fail, (err ?? '').trim().slice(-300));
        }
    });
}

export function folder(value) {
    const path = value.replace(/^~(?=\/|$)/, GLib.get_home_dir());
    if (!path || !GLib.file_test(path, GLib.FileTest.IS_DIR))
        throw new Error(`Folder not found: ${value || '(empty)'}`);
    return path;
}

export const openUri = uri => Gio.AppInfo.launch_default_for_uri(uri, null);

export function openEditor(dir) {
    const preferred = loadConfig().editor;
    const cmd = preferred || EDITORS.find(has);
    if (preferred && !has(preferred))
        throw new Error(`Could not find ${preferred}. Choose a project editor in Settings.`);
    if (!cmd)
        throw new Error('No editor found. Use "Run a command" instead.');
    spawn([cmd, dir]);
}

// Terminals in the order they are tried, and how each one runs a command.
const TERMINALS = {
    'xdg-terminal-exec': {run: []},
    ptyxis: {open: ['--new-window'], run: ['--']},
    'gnome-terminal': {run: ['--']},
    konsole: {run: ['-e']},
    kitty: {run: []},
    alacritty: {run: ['-e']},
    foot: {run: []},
    wezterm: {open: ['start'], run: ['--']},
    'xfce4-terminal': {run: ['-x']},
    xterm: {run: ['-e']},
};

// Opens a terminal in `dir`, or running `argv`.
export function openTerminal(dir, argv = null) {
    const cmd = Object.keys(TERMINALS).find(has);
    if (!cmd)
        throw new Error('No terminal found');
    // Some terminals ignore the working directory they are started in, so cd inside.
    const inner = argv ?? (dir ? ['bash', '-c', 'cd -- "$1" && exec "${SHELL:-bash}"', 'bash', dir] : null);
    const {open = [], run} = TERMINALS[cmd];
    spawn(inner ? [cmd, ...open, ...run, ...inner] : [cmd, ...open]);
}

// Opens GNOME's own screenshot dialog through the desktop portal.
function screenshot() {
    const bus = Gio.DBus.session;
    bus.call('org.freedesktop.portal.Desktop', '/org/freedesktop/portal/desktop',
        'org.freedesktop.portal.Screenshot', 'Screenshot',
        new GLib.Variant('(sa{sv})', ['', {interactive: new GLib.Variant('b', true)}]),
        null, Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
            try {
                const [handle] = conn.call_finish(res).deepUnpack();
                const id = bus.signal_subscribe('org.freedesktop.portal.Desktop',
                    'org.freedesktop.portal.Request', 'Response', handle, null,
                    Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _n, params) => {
                        bus.signal_unsubscribe(id);
                        if (params.deepUnpack()[0] === 2) // 1 = cancelled by the user
                            notify('Screenshot failed', 'GNOME refused the request.');
                    });
            } catch (e) {
                notify('Screenshot failed', e.message);
            }
        });
}

const RUN = {
    app(v) {
        // Iterate: the GioUnix constructor moved between GLib versions.
        const app = Gio.AppInfo.get_all().find(a => a.get_id() === v);
        if (!app)
            throw new Error(`App not found: ${v || '(empty)'}`);
        app.launch([], null);
    },
    folder: v => openUri(GLib.filename_to_uri(folder(v), null)),
    url(v) {
        if (!v)
            throw new Error('No link set');
        openUri(/^[a-z][a-z0-9+.-]*:/i.test(v) && !/^localhost:/i.test(v) ? v
            : /^(localhost|127\.)/i.test(v) ? `http://${v}` : `https://${v}`);
    },
    command(v) {
        if (!v)
            throw new Error('No command set');
        run(['bash', '-lc', v], {fail: 'Command failed'});
    },
    screenshot,
    darkmode() {
        if (!isGnome)
            throw new Error('Switch dark mode in your desktop\'s settings');
        const s = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        s.set_string('color-scheme', s.get_string('color-scheme') === 'prefer-dark' ? 'default' : 'prefer-dark');
        Gio.Settings.sync();
    },
    mute: () => run(['wpctl', 'set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'], {fail: 'Could not mute'}),
    lock: () => run(['loginctl', 'lock-session'], {fail: 'Could not lock the screen'}),
    editor: v => openEditor(folder(v)),
    compose: v => run(['docker', 'compose', 'up', '-d'],
        {cwd: folder(v), done: 'Docker Compose started', fail: 'Docker Compose failed'}),
    port(v) {
        const port = Number(v);
        if (!Number.isInteger(port) || port < 1 || port > 65535)
            throw new Error(`Not a valid port: ${v || '(empty)'}`);
        run(['fuser', '-k', '-TERM', `${port}/tcp`],
            {done: `Port ${port}: asked its process to stop`, fail: `Nothing of yours is using port ${port}`});
    },
};

export function runAction(action) {
    try {
        RUN[action.type](action.value.trim());
    } catch (e) {
        notify(action.name, e.message);
    }
}
