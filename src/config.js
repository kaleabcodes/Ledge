// Shared by the tab (GTK3) and settings (GTK4): only Gio/GLib here.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {ICONS} from './icons.js';
import {cleanColors} from './colors.js';

export const APP_ID = 'dev.kaleabcodes.Ledge';

// Ledge used to be called Quick Access: move its folders once, so settings, the clipboard
// and saved limits carry over. Not in tests, which set their own folder.
if (!GLib.getenv('LEDGE_CONFIG_DIR')) {
    for (const base of [GLib.get_user_config_dir(), GLib.get_user_data_dir(), GLib.get_user_cache_dir()]) {
        const from = GLib.build_filenamev([base, 'quick-access']), to = GLib.build_filenamev([base, 'ledge']);
        if (GLib.file_test(from, GLib.FileTest.IS_DIR) && !GLib.file_test(to, GLib.FileTest.EXISTS)) {
            try {
                Gio.File.new_for_path(from).move(Gio.File.new_for_path(to), Gio.FileCopyFlags.NONE, null, null);
            } catch (e) {
                logError(e, `Moving ${from}`);
            }
        }
    }
}
export const MAX_ACTIONS = 6; // shown on the tab at once
export const CONFIG_DIR = GLib.getenv('LEDGE_CONFIG_DIR') ??
    GLib.build_filenamev([GLib.get_user_config_dir(), 'ledge']);

// value: label for the extra field, or null when the type needs none.
// card: built-in info card; always in the list, switched on or off.
export const TYPES = {
    ai: {label: 'Limits of Claude, Codex, Antigravity and more', value: null, card: true, name: 'AI usage', icon: 'ai-brain'},
    projects: {label: 'Open projects quickly', value: 'Folder', card: true, name: 'Projects', icon: 'folder'},
    ports: {label: 'What is using each port', value: null, card: true, name: 'Ports', icon: 'plug'},
    docker: {label: 'Containers: start, stop, logs', value: null, card: true, name: 'Docker', icon: 'container'},
    git: {label: 'Uncommitted and unpushed work', value: 'Folder', card: true, name: 'Git', icon: 'git-branch'},
    github: {label: 'Pull requests and CI', value: null, card: true, name: 'GitHub', icon: 'git-pull-request'},
    servers: {label: 'Are your sites up?', value: 'Links, separated by spaces', card: true, name: 'Servers', icon: 'activity'},
    timer: {label: 'Minutes left show on the tab', value: null, card: true, name: 'Focus timer', icon: 'timer'},
    note: {label: 'Saved as you type', value: null, card: true, name: 'Note', icon: 'notebook-pen'},
    system: {label: 'Processor, memory, disk, battery', value: null, card: true, name: 'System', icon: 'cpu'},
    media: {label: 'What is playing, with controls', value: null, card: true, name: 'Music', icon: 'music'},
    app: {label: 'Open an app', value: 'App'},
    folder: {label: 'Open a folder', value: 'Folder'},
    url: {label: 'Open a link', value: 'Link'},
    command: {label: 'Run a command', value: 'Command'},
    screenshot: {label: 'Take a screenshot', value: null},
    darkmode: {label: 'Toggle dark mode', value: null},
    mute: {label: 'Mute / unmute', value: null},
    lock: {label: 'Lock screen', value: null},
    editor: {label: 'Open project in editor', value: 'Folder'},
    compose: {label: 'Start Docker Compose', value: 'Folder'},
    port: {label: 'Free a port (stops its process)', value: 'Port'},
};

// AI tools whose use can be shown.
export const PROVIDERS = {claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor', copilot: 'Copilot', opencode: 'OpenCode'};

export const EDITORS = ['code', 'cursor', 'codium', 'zed', 'subl', 'webstorm', 'goland', 'idea'];

export const MAX_PINS = 4; // AI tools and music on the closed island

export const SIZES = {small: 1, medium: 1.2, large: 1.4};
export const SIDES = ['left', 'right', 'top'];
export const THEMES = ['system', 'dark', 'light'];

function projectsDir() {
    const repo = GLib.build_filenamev([GLib.get_home_dir(), 'Desktop', 'repo']);
    return GLib.file_test(repo, GLib.FileTest.IS_DIR) ? repo : GLib.get_home_dir();
}

function defaultActions() {
    const card = type => ({name: TYPES[type].name, type, value: TYPES[type].value === 'Folder' ? projectsDir() : '', icon: TYPES[type].icon});
    return [
        card('ai'), card('projects'), card('ports'),
        {name: 'Screenshot', type: 'screenshot', icon: 'camera', enabled: false},
        {name: 'Dark mode', type: 'darkmode', icon: 'moon', enabled: false},
    ];
}

function cleanAction(a) {
    if (!a || !Object.hasOwn(TYPES, a.type))
        return null;
    return {
        name: String(a.name || TYPES[a.type].label),
        type: a.type,
        value: String(a.value ?? ''),
        enabled: a.enabled !== false,
        // AI usage used to show sparkles.
        icon: a.type === 'ai' && a.icon === 'sparkles' ? 'ai-brain' : ICONS.includes(a.icon) ? a.icon : 'zap',
    };
}

// Every card exactly once (missing ones are added, switched off); at most MAX_ACTIONS on.
function cleanList(raw) {
    const seen = new Set();
    const list = raw.map(cleanAction).filter(a => {
        if (!a || seen.has(a.type))
            return false;
        if (TYPES[a.type].card)
            seen.add(a.type);
        return true;
    });
    for (const [type, t] of Object.entries(TYPES)) {
        if (t.card && !seen.has(type))
            list.push({name: t.name, type, value: t.value === 'Folder' ? projectsDir() : '', icon: t.icon, enabled: false});
    }
    let on = 0;
    for (const a of list)
        a.enabled = a.enabled && ++on <= MAX_ACTIONS;
    return list;
}

const path = name => GLib.build_filenamev([CONFIG_DIR, name]);

function read(name) {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path(name))[1])) ?? {};
    } catch (e) {
        if (!e.matches?.(GLib.FileError, GLib.FileError.NOENT))
            logError(e, `Ignoring ${name}`);
        return {};
    }
}

function write(name, data) {
    try {
        GLib.mkdir_with_parents(CONFIG_DIR, 0o700);
        Gio.File.new_for_path(path(name)).replace_contents(
            new TextEncoder().encode(JSON.stringify(data, null, 2)),
            null, false, Gio.FileCreateFlags.PRIVATE, null);
    } catch (e) {
        logError(e, `Could not save ${name}`);
    }
}

// config.json: written only by settings.
export function loadConfig() {
    const c = read('config.json');
    return {
        editor: EDITORS.includes(c.editor) ? c.editor : '',
        openOn: c.openOn === 'hover' ? 'hover' : 'click',
        autoHide: c.autoHide === true,
        clipboard: c.clipboard !== false,
        clipboardKeep: c.clipboardKeep !== false,
        aiOff: Array.isArray(c.aiOff) ? c.aiOff.filter(k => Object.hasOwn(PROVIDERS, k))
            : ['cursor'], // it uses a login token, so it has to be switched on
        warnings: c.warnings !== false,
        songMessage: c.songMessage !== false,
        lyrics: c.lyrics !== false,
        size: Object.hasOwn(SIZES, c.size) ? c.size : 'medium',
        theme: THEMES.includes(c.theme) ? c.theme : 'system',
        colors: cleanColors(c.colors),
        actions: cleanList(Array.isArray(c.actions) ? c.actions : defaultActions()),
    };
}
export const saveConfig = c => write('config.json', c);

// state.json: position, written by dragging and by settings, and the AI tools pinned to
// the island (null: not chosen yet).
export function loadState() {
    const s = read('state.json');
    return {
        side: SIDES.includes(s.side) ? s.side : 'right',
        rel: Number.isFinite(s.rel) ? Math.max(0, Math.min(1, s.rel)) : 0.6,
        pins: Array.isArray(s.pins) ? s.pins.filter(k => Object.hasOwn(PROVIDERS, k) || k === 'media') : null,
    };
}
export const saveState = s => write('state.json', s);

// Keep the returned monitor referenced, or it stops.
export function watch(callback) {
    GLib.mkdir_with_parents(CONFIG_DIR, 0o700);
    const monitor = Gio.File.new_for_path(CONFIG_DIR).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
    let id = 0;
    monitor.connect('changed', () => {
        if (id)
            GLib.source_remove(id);
        id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
            id = 0;
            callback();
            return GLib.SOURCE_REMOVE;
        });
    });
    return monitor;
}
