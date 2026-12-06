#!/usr/bin/env -S gjs -m
// Usage: main.js [--toggle | --open <card> | --settings | --try-warning | --quit]
import Gdk from 'gi://Gdk?version=3.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const {placement} = await import('./desktop.js');
// Must run before GTK loads. Set here, not via GDK_BACKEND, so that apps we launch do not
// inherit it. GNOME and X11 desktops: X11, through XWayland on Wayland. Desktops with a layer
// shell (KDE, Hyprland, Sway…): native Wayland.
Gdk.set_allowed_backends(placement === 'layer' ? 'wayland' : 'x11');
const {default: Gtk} = await import('gi://Gtk?version=3.0');
const {layerWorks} = await import('./place.js');
if (!layerWorks()) { // the typelib is there, the compositor does not offer it: start again on X11
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    launcher.setenv('LEDGE_BACKEND', 'x11', true);
    const child = launcher.spawnv(['gjs', '-m', GLib.filename_from_uri(import.meta.url)[0], ...ARGV]);
    child.wait(null);
    System.exit(child.get_exit_status());
}
const {EdgeTab} = await import('./tab.js');
const {island, notify, runAction} = await import('./actions.js');
const {Card} = await import('./card.js');
const {CARDS, ai, checkServers, aiLive, aiRows, announceLimits, aiUsage, limitsPath, timer, timerLive} = await import('./cards.js');
const {ClipboardHistory} = await import('./clipboard.js');
const {Panel} = await import('./panel.js');
const {Media, clock, shared} = await import('./media.js');
const {setTheme} = await import('./draw.js');
const {chosenTheme, coverTheme} = await import('./colors.js');
const {APP_ID, loadState, saveState} = await import('./config.js');
const {moveFromQuickAccess} = await import('./system.js');

const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const openSettings = section => Gio.Subprocess.new(
    ['gjs', '-m', GLib.build_filenamev([here, 'settings.js']), ...(section === 'providers' ? ['providers'] : [])], Gio.SubprocessFlags.NONE);

const app = new Gtk.Application({
    application_id: APP_ID,
    flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE,
});
let tab = null, card = null, serverDown = false, limitsMonitor = null;

// Same icon again closes its card.
function run(action, startTab = null) {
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

// Most urgent first: a server that is down, the timer, then AI tokens today.
let usage = null;
const aiOn = () => tab.visible.some(a => a.type === 'ai');
function checkLimits() {
    try {
        if (aiOn() && tab.config.warnings)
            announceLimits(usage);
    } catch (e) {
        logError(e, 'Limit warnings');
    }
}
// The song, when Music is on and pinned to the island: its cover (or a music icon) in a ring that fills as it plays.
let media = null;
const musicOn = () => tab.visible.some(a => a.type === 'media');
function musicLive() {
    const p = media?.active;
    if (!p || !musicOn() || !tab.pins?.includes('media'))
        return null;
    const pos = media.position(p);
    return {icon: 'music', cover: media.cover(p), text: p.status === 'Playing' ? clock(pos) : 'Paused',
        ...p.meta.length ? {progress: pos / p.meta.length} : {}};
}
function updateLive() {
    const tools = aiOn() ? aiLive(usage, tab.pins?.filter(k => k !== 'media') ?? null) : [];
    const music = musicLive(), live = [...tools, ...music ? [music] : []];
    const t = timerLive();
    tab.setLive(serverDown ? [{icon: 'activity', text: 'Down'}] : t ? [t] : live.length ? live : null);
}
// The island's colours: from the playing song's cover when asked, else the chosen ones.
let colorKey = null;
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
}

// A new song: the island shows it with its cover, once the cover has loaded (or after a moment).
function announceSong(p) {
    if (!musicOn() || !tab.config.songMessage || tab.covered)
        return;
    const track = p.announced;
    const say = () => {
        if (p.announced === track)
            tab.announce({kind: 'song', icon: 'music', cover: media.cover(p), title: p.meta.title, text: p.meta.artist || p.identity});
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
    updateLive();
    panel?.refresh();
    checkLimits();
}

let panel = null;
const pinned = () => tab.pins
    ? tab.pins.filter(k => k === 'media' || aiRows(usage).some(r => r.icon === k))
    : aiLive(usage).map(t => t.icon);
// The first choice starts from what the island shows by itself.
function togglePin(id) {
    const now = pinned();
    tab.pins = now.includes(id) ? now.filter(k => k !== id) : [...now, id];
    saveState({...loadState(), pins: tab.pins});
    updateLive();
}
const clipboardOn = () => tab.config.clipboard;
const history = new ClipboardHistory({enabled: clipboardOn, keep: () => tab?.config.clipboardKeep ?? true, onChange: () => panel?.refresh()});
// item: the live item clicked on the island. The music one opens the music controller alone.
function togglePanel(item = null) {
    if (panel) {
        panel.close();
        return;
    }
    card?.close();
    const {area, side, centerX, centerY, light} = tab.anchor;
    panel = new Panel({area, side, centerX, centerY, light, scale: tab.k, actions: tab.visible, history, clipboardOn: clipboardOn(), run,
        usageState: () => usageState, openProjects: () => run(tab.config.actions.find(a => a.type === 'projects')),
        aiRows: () => aiRows(usage), pinned, togglePin, items: tab.live, media, only: item?.icon === 'music' ? 'media' : null, lyrics: tab.config.lyrics,
        onSettings: openSettings,
        onClosed: () => {
            panel = null;
            tab.setCovered(false);
        }});
    tab.setCovered(true);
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
    let cardType = null;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--open') {
            cardType = args[++i];
            if (!Object.hasOwn(CARDS, cardType)) {
                cmd.printerr_literal(`--open requires a card name. Choose from ${Object.keys(CARDS).join(', ')}.\n`);
                return 2;
            }
        } else if (!['--quit', '--toggle', '--settings', '--try-warning'].includes(args[i])) {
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
        } catch (e) {
            logError(e, 'Moving Quick Access settings');
        }
        tab = new EdgeTab({onOpen: togglePanel, onSettings: openSettings});
        history.watch();
        timer.onChange = updateLive;
        media = shared.media = new Media({onChange: () => { applyColors(); updateLive(); panel?.refresh(); }, onTrack: announceSong});
        applyColors();
        // The ring and time on the island move while a pinned song plays.
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (musicLive())
                updateLive();
            return GLib.SOURCE_CONTINUE;
        });
        island.announce = note => tab.announce(note);
        // New percentages show at once, without rescanning the logs.
        GLib.mkdir_with_parents(GLib.path_get_dirname(limitsPath), 0o700);
        limitsMonitor = Gio.File.new_for_path(limitsPath).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        limitsMonitor.connect('changed', () => {
            updateLive();
            checkLimits();
        });
        let wasEnabled = false;
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 300, () => {
            pollUsage();
            return GLib.SOURCE_CONTINUE;
        });
        // Settings were saved.
        tab.onReload = () => {
            applyColors();
            history.persist(); // "Keep after restart" may have changed
            pollServers().catch(logError);
            const changed = `${ai.off}` !== `${tab.config.aiOff}`;
            ai.off = tab.config.aiOff;
            const enabled = aiOn();
            if (enabled !== wasEnabled || changed || (enabled && usage === null))
                pollUsage();
            wasEnabled = enabled;
        };
        tab.onReload();
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
            pollServers().catch(logError);
            return GLib.SOURCE_CONTINUE;
        });
    }
    // Shows what a limit warning looks like.
    if (args.includes('--try-warning'))
        tab.announce({icon: 'claude', ms: 6000, title: 'Claude: 8% left', text: 'Week, resets Fri 13:00'});
    if (args.includes('--toggle'))
        togglePanel();
    if (cardType)
        run(tab.config.actions.find(a => a.type === cardType));
    if (args.includes('--settings'))
        openSettings();
    return 0;
});
// Copies of the last second are saved too, on quit and at logout.
// Only the running island saves: `ledge --quit` and other short calls start a second
// process that never recorded anything.
app.connect('shutdown', () => {
    if (tab)
        history.persist();
    history?.stop();
});
// The name of this function moved between GLib versions: try each one, newest first.
const glibUnix = await import('gi://GLibUnix').then(m => m.default).catch(() => ({}));
const unix = glibUnix.signal_add ?? glibUnix.signal_add_full ?? GLib.unix_signal_add ?? GLib.unix_signal_add_full;
unix(GLib.PRIORITY_DEFAULT, 15, () => { app.quit(); return GLib.SOURCE_REMOVE; });
System.exit(await app.runAsync([System.programInvocationName, ...ARGV]));
