#!/usr/bin/env -S gjs -m
import Gdk from 'gi://Gdk?version=3.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';
import type {LiveItem} from './config.js';

const {placement} = await import('./desktop.js');
Gdk.set_allowed_backends(placement === 'layer' ? 'wayland' : 'x11');
const {default: Gtk} = await import('gi://Gtk?version=3.0');
const {layerWorks} = await import('./place.js');
if (!layerWorks()) {
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    launcher.setenv('LEDGE_BACKEND', 'x11', true);
    const child = launcher.spawnv(['gjs', '-m', GLib.filename_from_uri(import.meta.url)[0], ...ARGV]);
    child.wait(null);
    System.exit(child.get_exit_status());
}
const {EdgeTab} = await import('./tab.js');
const {island, notify, runAction} = await import('./actions.js');
const {Card} = await import('./card.js');
const {CARDS, ai, checkServers, aiHome, aiLive, aiRows, announceLimits, aiUsage, accountFiles, checkAccounts, checkReached, freshCodex, limitsPath, timer, timerLive, trackLimits} = await import('./cards.js');
const {addTray} = await import('./tray.js');
const {ClipboardHistory} = await import('./clipboard.js');
const {Panel} = await import('./panel.js');
const {Media, clock, shared} = await import('./media.js');
const {setTheme} = await import('./draw.js');
const {chosenTheme, coverTheme} = await import('./colors.js');
const {APP_ID, MAX_PINS, VERSION, loadState, saveState, welcomed} = await import('./config.js');
const {moveFromQuickAccess, setQuiet, syncClaudeScript, useSearchShortcut} = await import('./system.js');

const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const openSettings = (section?: string) => Gio.Subprocess.new(
    ['gjs', '-m', GLib.build_filenamev([here, 'settings.js']), ...(section ? [section] : [])], Gio.SubprocessFlags.NONE);

const app = new Gtk.Application({
    application_id: APP_ID,
    flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE,
});
let tab!: InstanceType<typeof EdgeTab>;
let card: InstanceType<typeof Card> | null = null, serverDown = false, limitsMonitor: Gio.FileMonitor | null = null, tray: any = null;
const accountMonitors: Gio.FileMonitor[] = [];

function run(action, startTab: string | null = null) {
    if (!Object.hasOwn(CARDS, action.type)) {
        runAction(action);
        return;
    }
    const same = card?.action.type === action.type;
    card?.close();
    if (same)
        return;
    const opened = new Card(action, {...tab.anchor, startTab, onClosed: () => {
        if (card === opened)
            card = null;
    }});
    card = opened;
}

let claudeScriptError: string | null = null, restart = false, updateMonitor: Gio.FileMonitor | null = null;
function watchUpdates() {
    let id = 0;
    updateMonitor = Gio.File.new_for_path(here).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
    updateMonitor.connect('changed', () => {
        if (id)
            GLib.source_remove(id);
        id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 3, () => {
            id = 0;
            try {
                const text = new TextDecoder().decode(GLib.file_get_contents(`${here}/config.js`)[1]);
                const version = /VERSION = '([^']+)'/.exec(text)?.[1];
                if (version && version !== VERSION && GLib.file_test(`${here}/main.js`, GLib.FileTest.EXISTS)) {
                    restart = true;
                    app.quit();
                }
            } catch {
            }
            return GLib.SOURCE_REMOVE;
        });
    });
}

let usage: any = null;
const aiOn = () => tab.visible.some(a => a.type === 'ai');
function checkLimits() {
    try {
        if (aiOn())
            trackLimits(usage);
        if (aiOn() && tab.config.warnings)
            announceLimits(usage);
    } catch (e) {
        logError(e, 'Limit warnings');
    }
}
let media!: InstanceType<typeof Media>;
const musicOn = () => tab.visible.some(a => a.type === 'media');
function musicLive() {
    const p = media?.active;
    if (!p || !musicOn())
        return null;
    const pos = media.position(p);
    return {icon: 'music', cover: media.cover(p), text: p.status !== 'Playing' ? 'Paused' : p.meta.length ? clock(pos) : 'Playing',
        ...p.meta.length ? {progress: pos / p.meta.length} : {}};
}
function updateLive() {
    const tools = aiOn() ? aiLive(usage, tab.pins?.filter(k => k !== 'media') ?? null, tab.config.aiShow) : [];
    tab.worried = aiOn() && aiRows(usage).some(r => (r.used ?? 0) >= 90);
    const music = musicLive(), live = [...tools.slice(0, music ? MAX_PINS - 1 : MAX_PINS), ...music ? [music] : []];
    const t = timerLive();
    tab.setLive(serverDown ? [{icon: 'activity', text: 'Down'}] : t ? [t] : live.length ? live : null);
}
let colorKey: string | null = null;
function applyColors() {
    const p = media?.current, cover = p?.status === 'Playing' ? media.cover(p) : null;
    const t = tab.config.colors.music && cover && musicOn() ? coverTheme(cover) : null;
    const next = t ?? chosenTheme(tab.config.colors);
    const key = JSON.stringify(next);
    if (key === colorKey)
        return;
    colorKey = key;
    setTheme(next);
    tab.win?.queue_draw();
    panel?.win?.queue_draw();
}

function announceSong(p) {
    if (!musicOn() || !tab.config.songMessage || tab.covered)
        return;
    const track = p.announced;
    const say = () => {
        if (p.announced === track)
            tab.announce({kind: 'song', icon: 'music', cover: media.cover(p), title: p.meta.title, text: p.meta.artist || p.identity});
            tab.cheer();
    };
    if (media.cover(p) || !p.meta.art)
        say();
    else
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => { say(); return GLib.SOURCE_REMOVE; });
}
let refreshNumber = 0, usageState = 'loading';
async function pollUsage() {
    const current = ++refreshNumber;
    usageState = 'loading';
    panel?.refresh();
    const result = aiOn() ? await aiUsage().catch(() => null) : null;
    if (current !== refreshNumber)
        return;
    usage = result;
    usageState = result ? 'ready' : 'error';
    checkLimits();
    updateLive();
    panel?.refresh();
}

let panel: InstanceType<typeof Panel> | null = null;
const pinned = () => tab.pins
    ? tab.pins.filter(k => aiRows(usage).some(r => r.icon === k))
    : aiLive(usage, null, tab.config.aiShow).map(t => t.icon);
function togglePin(id) {
    const now = pinned();
    tab.pins = now.includes(id) ? now.filter(k => k !== id) : [...now, id];
    saveState({...loadState(), pins: tab.pins});
    updateLive();
}
const clipboardOn = () => tab.config.clipboard;
const history = new ClipboardHistory({enabled: clipboardOn, keep: () => tab?.config.clipboardKeep ?? true, onChange: () => panel?.refresh()});
function togglePanel(item: LiveItem | null = null, search = false) {
    if (panel) {
        const closing = panel.closing;
        if (!search || (!closing && panel.searching))
            panel.toggle();
        else {
            if (closing)
                panel.toggle();
            panel._startSearch();
        }
        return;
    }
    card?.close();
    const {area, side, centerX, centerY, light} = tab.anchor;
    panel = new Panel({area, side, centerX, centerY, light, scale: tab.k, actions: tab.visible, history, clipboardOn: clipboardOn(), run,
        usageState: () => usageState, weather: () => tab.config.weather, openProjects: () => run(tab.config.actions.find(a => a.type === 'projects')),
        aiRows: () => aiRows(usage), aiTiles: () => aiHome(usage, tab.config.aiShow), pinned, togglePin, items: tab.live, media, only: item?.icon === 'music' ? 'media' : null, lyrics: tab.config.lyrics,
        onSettings: openSettings,
        onClosed: () => {
            panel = null;
            tab.setCovered(false);
        }});
    tab.setCovered(true);
    if (search)
        panel._startSearch();
}

const downNow = new Set();
async function pollServers() {
    const a = tab.visible.find(x => x.type === 'servers');
    const list = a ? await checkServers(a.value) : [];
    for (const s of list) {
        if (!s.up && !downNow.has(s.url))
            notify('Server down', `${s.url} (${s.info})`, 'activity');
        if (s.up && downNow.has(s.url))
            notify('Server is back', s.url, 'activity');
        if (s.up)
            downNow.delete(s.url);
        else
            downNow.add(s.url);
    }
    serverDown = list.some(s => !s.up);
    updateLive();
}

app.connect('command-line', (_a, cmd) => {
    const args = cmd.get_arguments().slice(1);
    let cardType: string | null = null;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--open') {
            cardType = args[++i];
            if (!Object.hasOwn(CARDS, cardType)) {
                cmd.printerr_literal(`--open requires a card name. Choose from ${Object.keys(CARDS).join(', ')}.\n`);
                return 2;
            }
        } else if (!['--quit', '--toggle', '--search', '--settings', '--try-warning'].includes(args[i])) {
            cmd.printerr_literal(`Unknown argument: ${args[i]}\n`);
            return 2;
        }
    }
    if (args.includes('--quit')) {
        app.quit();
        return 0;
    }
    if (!tab) {
        app.hold();
        try {
            moveFromQuickAccess();
            useSearchShortcut();
            setQuiet(false);
        } catch (e) {
            logError(e, 'Moving Quick Access settings');
        }
        tab = new EdgeTab({onOpen: togglePanel, onSettings: openSettings});
        if (!welcomed()) {
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2500, () => {
                tab.cheer();
                tab.announce({icon: 'zap', title: 'Hi, I’m Ledge', text: 'Click me to see your dev status', ms: 9000});
                return GLib.SOURCE_REMOVE;
            });
        }
        history.watch();
        watchUpdates();
        addTray({onOpen: () => togglePanel(), onSettings: () => openSettings(), onQuit: () => app.quit()})
            .then(t => { tray = t; }).catch(e => logError(e, 'Adding the tray icon'));
        timer.onChange = updateLive;
        timer.onFocus = on => setQuiet(on && tab.config.focusQuiet);
        media = shared.media = new Media({onChange: () => { applyColors(); updateLive(); panel?.refresh(); }, onTrack: announceSong});
        applyColors();
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (musicLive())
                updateLive();
            return GLib.SOURCE_CONTINUE;
        });
        island.announce = note => tab.announce(note);
        GLib.mkdir_with_parents(GLib.path_get_dirname(limitsPath), 0o700);
        limitsMonitor = Gio.File.new_for_path(limitsPath).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        const limitsChanged = () => {
            checkLimits();
            updateLive();
            panel?.refresh();
        };
        limitsMonitor.connect('changed', limitsChanged);
        const reachedNow = minutes => checkReached(minutes).then(changed => {
            if (changed)
                limitsChanged();
        }).catch(logError);
        reachedNow(7 * 1440);
        const codexNow = () => freshCodex(usage).then(changed => {
            if (changed)
                limitsChanged();
        }).catch(logError);
        const accountsNow = () => checkAccounts().then(changed => {
            if (!changed.length)
                return;
            limitsChanged();
            if (changed.includes('codex'))
                codexNow();
        }).catch(logError);
        accountsNow();
        let accountWait = 0;
        for (const file of Object.values(accountFiles())) {
            const monitor = Gio.File.new_for_path(file).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
            monitor.connect('changed', () => {
                if (accountWait)
                    GLib.source_remove(accountWait);
                accountWait = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => {
                    accountWait = 0;
                    accountsNow();
                    return GLib.SOURCE_REMOVE;
                });
            });
            accountMonitors.push(monitor);
        }
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
            reachedNow(5);
            codexNow();
            checkLimits();
            return GLib.SOURCE_CONTINUE;
        });
        let wasEnabled = false;
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 300, () => {
            pollUsage();
            return GLib.SOURCE_CONTINUE;
        });
        tab.onReload = () => {
            applyColors();
            history.persist();
            pollServers().catch(logError);
            const changed = `${ai.off}` !== `${tab.config.aiOff}`;
            ai.off = tab.config.aiOff;
            try {
                syncClaudeScript(!ai.off.includes('claude'));
                claudeScriptError = null;
            } catch (e) {
                if (claudeScriptError !== e.message)
                    logError(e, 'Setting up the Claude status line');
                claudeScriptError = e.message;
            }
            const enabled = aiOn();
            if (enabled !== wasEnabled || changed || (enabled && usage === null))
                pollUsage();
            wasEnabled = enabled;
            updateLive();
        };
        tab.onReload();
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
            pollServers().catch(logError);
            return GLib.SOURCE_CONTINUE;
        });
    }
    if (args.includes('--try-warning'))
        tab.announce({icon: 'claude', ms: 6000, title: 'Claude: 8% left', text: 'Week, resets Fri 13:00'});
    if (args.includes('--toggle'))
        togglePanel();
    if (args.includes('--search'))
        togglePanel(null, true);
    if (cardType)
        run(tab.config.actions.find(a => a.type === cardType));
    if (args.includes('--settings'))
        openSettings();
    return 0;
});
app.connect('shutdown', () => {
    if (tab) {
        history.persist();
        setQuiet(false);
    }
    history?.stop();
});
const GLIB_UNIX: string = 'gi://GLibUnix';
const glibUnix = await import(GLIB_UNIX).then(m => m.default).catch(() => ({}));
const oldGLib = GLib as any;
const unix = glibUnix.signal_add ?? glibUnix.signal_add_full ?? oldGLib.unix_signal_add ?? oldGLib.unix_signal_add_full;
unix(GLib.PRIORITY_DEFAULT, 15, () => { app.quit(); return GLib.SOURCE_REMOVE; });
const status = await app.runAsync([System.programInvocationName, ...ARGV]);
if (restart)
    Gio.Subprocess.new(['gjs', '-m', `${here}/main.js`], Gio.SubprocessFlags.NONE);
System.exit(status);
