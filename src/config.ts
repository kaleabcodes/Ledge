import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {ICONS} from './icons.js';
import {cleanColors} from './colors.js';

export const APP_ID = 'dev.kaleabcodes.Ledge';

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
export const MAX_QUICK = 6;
export const DEV = ['projects', 'ports', 'docker', 'git', 'github', 'servers'];
export const ON_HOME = ['timer', 'system'];
export const CONFIG_DIR = GLib.getenv('LEDGE_CONFIG_DIR') ??
    GLib.build_filenamev([GLib.get_user_config_dir(), 'ledge']);

export type ActionType = {label: string; value: string | null; card?: boolean; name?: string; icon?: string};
export const TYPES: Record<string, ActionType> = {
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
    media: {label: 'Shows on Home while a song plays', value: null, card: true, name: 'Music', icon: 'music'},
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

export const PROVIDERS = {claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor', copilot: 'Copilot', opencode: 'OpenCode'};

export const EDITORS = ['code', 'cursor', 'codium', 'zed', 'subl', 'webstorm', 'goland', 'idea'];

export const MAX_PINS = 4;

const SIZES = {small: 1, medium: 1.2, large: 1.4};
export const MIN_SIZE_PERCENT = 70, MAX_SIZE_PERCENT = 150;
export function islandScale(config: Pick<Config, 'size' | 'sizePercent'>, area?: {width: number, height: number}) {
    if (config.size === 'custom')
        return config.sizePercent === 83 ? SIZES.small
            : config.sizePercent === 117 ? SIZES.large : SIZES.medium * config.sizePercent / 100;
    return SIZES.medium * (area ? Math.max(0.75, Math.min(1, area.width / 1200, area.height / 820)) : 1);
}
export const SIDES = ['left', 'right', 'top'];

function projectsDir() {
    const repo = GLib.build_filenamev([GLib.get_home_dir(), 'Desktop', 'repo']);
    return GLib.file_test(repo, GLib.FileTest.IS_DIR) ? repo : GLib.get_home_dir();
}

function defaultActions() {
    const card = type => ({name: TYPES[type].name, type, value: TYPES[type].value === 'Folder' ? projectsDir() : '', icon: TYPES[type].icon});
    return [
        card('ai'), card('projects'), card('ports'), card('git'),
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
        icon: a.type === 'ai' && a.icon === 'sparkles' ? 'ai-brain' : ICONS.includes(a.icon) ? a.icon : 'zap',
    };
}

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
    let quick = 0;
    for (const a of list)
        a.enabled = a.enabled && (Boolean(TYPES[a.type].card) || ++quick <= MAX_QUICK);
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

export const AI_SHOW = ['most', '5h', 'week'];
export const VERSION = '@VERSION@';

function cleanWeather(w) {
    const lat = Number(w?.lat), lon = Number(w?.lon), place = typeof w?.place === 'string' ? w.place.slice(0, 120) : '';
    const known = place !== '' && Number.isFinite(lat) && Number.isFinite(lon) && w?.lat !== null && w?.lon !== null;
    return {on: w?.on === true, auto: w?.auto !== false || !known, place: known ? place : '', lat: known ? lat : null, lon: known ? lon : null,
        unit: (w?.unit === 'f' ? 'f' : 'c') as 'c' | 'f', hint: w?.hint !== false};
}

export function loadConfig() {
    const c = read('config.json');
    const legacy = Object.hasOwn(SIZES, c.size) ? SIZES[c.size] : null;
    return {
        editor: EDITORS.includes(c.editor) ? c.editor : '',
        openOn: c.openOn === 'hover' ? 'hover' : 'click',
        autoHide: c.autoHide === true,
        clipboard: c.clipboard !== false,
        clipboardKeep: c.clipboardKeep !== false,
        aiOff: Array.isArray(c.aiOff) ? c.aiOff.filter(k => Object.hasOwn(PROVIDERS, k))
            : ['cursor'],
        warnings: c.warnings !== false,
        focusQuiet: c.focusQuiet !== false,
        aiShow: AI_SHOW.includes(c.aiShow) ? c.aiShow : '5h',
        face: c.face !== false,
        songMessage: c.songMessage !== false,
        lyrics: c.lyrics !== false,
        size: c.size === 'custom' || legacy ? 'custom' : 'automatic',
        sizePercent: Number.isFinite(c.sizePercent)
            ? Math.max(MIN_SIZE_PERCENT, Math.min(MAX_SIZE_PERCENT, Math.round(c.sizePercent)))
            : legacy ? Math.round(100 * legacy / SIZES.medium) : 100,
        colors: cleanColors(c.colors),
        weather: cleanWeather(c.weather),
        actions: cleanList(Array.isArray(c.actions) ? c.actions : defaultActions()),
    };
}
export const saveConfig = c => write('config.json', c);

export type Config = ReturnType<typeof loadConfig>;
export type Action = NonNullable<ReturnType<typeof cleanAction>>;
export type LiveItem = {icon: string, text: string, progress?: number, cover?: string | null};
export type Note = {icon: string, title: string, text: string, ms?: number, kind?: string, cover?: string | null};

export function loadState() {
    const s = read('state.json');
    return {
        side: SIDES.includes(s.side) ? s.side : 'right',
        rel: Number.isFinite(s.rel) ? Math.max(0, Math.min(1, s.rel)) : 0.6,
        pins: Array.isArray(s.pins) ? s.pins.filter(k => Object.hasOwn(PROVIDERS, k) || k === 'media') : null,
        recent: Array.isArray(s.recent) ? s.recent.filter(k => typeof k === 'string').slice(0, 8) : [],
    };
}
export const saveState = s => write('state.json', s);
const welcomePath = () => GLib.build_filenamev([CONFIG_DIR, 'data', 'welcomed']);
export const welcomed = () => GLib.file_test(welcomePath(), GLib.FileTest.EXISTS);
export function setWelcomed(done: boolean) {
    if (!done) {
        GLib.unlink(welcomePath());
        return;
    }
    GLib.mkdir_with_parents(GLib.path_get_dirname(welcomePath()), 0o700);
    GLib.file_set_contents(welcomePath(), '');
}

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
