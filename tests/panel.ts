import Gtk from 'gi://Gtk?version=3.0';
import Gdk from 'gi://Gdk?version=3.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import GLib from 'gi://GLib';
import Cairo from 'cairo';
import {Panel} from '../src/panel.js';
import {CARDS, stopTimer, timer} from '../src/cards.js';
import {ClipboardHistory} from '../src/clipboard.js';
import {loadConfig, setWelcomed, welcomed} from '../src/config.js';

if (!GLib.getenv('LEDGE_CONFIG_DIR'))
    throw new Error('Set LEDGE_CONFIG_DIR to an empty directory');
Gtk.init(null);
Gtk.Settings.get_default()!.gtk_enable_animations = true;
const check = (ok, message) => { if (!ok) throw new Error(message); print('ok', message); };
const wait = (ms = 40) => new Promise<void>(resolve => GLib.timeout_add(0, ms, () => { resolve(); return false; }));
const until = async (ready: () => unknown, ms = 3000) => {
    for (const end = Date.now() + ms; !ready() && Date.now() < end;)
        await wait(5);
};
function widgets(root) {
    return [root, ...(root.get_children?.() ?? []).flatMap(widgets)];
}
const button = name => widgets(p.area).find(w => w instanceof Gtk.Button && (w.label === name || w.tooltip_text === name));
const labels = () => widgets(p.area).filter(w => w instanceof Gtk.Label).map(w => w.label);
let state = 'loading', rows = [], providerPage;
let tiles = [];
let coverPath: string | null = null, position = 60e6;
const seeks = [];
const song = {name: 'x', identity: 'Fake', status: 'Playing', meta: {title: 'Lame Bora', artist: 'Teddy Afro', length: 478e6}, CanSeek: true, played: false};
const media: any = {current: song, list: [song], cover: () => coverPath, position: () => position,
    syncPosition() {}, seek(at, player) { seeks.push({at, player}); }, playPause() { song.played = true; }};
function picture(color: number) {
    const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 40, 40);
    pixbuf.fill(color);
    return pixbuf;
}
function sample(widget: Gtk.Widget, x: number, y: number, width = 1, height = 1) {
    const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, width, height);
    const cr = new Cairo.Context(surface);
    cr.translate(-x, -y);
    widget.draw(cr);
    cr.$dispose();
    return Gdk.pixbuf_get_from_surface(surface, 0, 0, width, height);
}
const fixtureDir = GLib.getenv('LEDGE_CONFIG_DIR')!;
GLib.mkdir_with_parents(fixtureDir, 0o700);
const png = `${fixtureDir}/cover.png`;
picture(0xd02020ff).savev(png, 'png', [], []);
const actions = loadConfig().actions.filter(a => ['ai', 'projects', 'ports', 'docker', 'git', 'media'].includes(a.type))
    .map(a => ({...a, enabled: true}));
CARDS.projects = async () => ({sections: [{rows: [{title: 'Fixture project'}]}]});
CARDS.ports = async () => ({sections: []});
CARDS.docker = CARDS.git = async () => ({sections: []});
CARDS.ai = async () => ({blocks: []});
const history = new ClipboardHistory({enabled: () => true, onChange: () => p.refresh()});
const screen = {x: 0, y: 0, width: 1280, height: 800} as Gdk.Rectangle;
const press = (w: Gtk.Widget | undefined) => (w as Gtk.Button).clicked();
const panelOptions = {area: screen, side: 'right' as const, scale: 1, centerX: 1200,
    centerY: 400, light: false, actions, aiRows: () => rows, aiTiles: () => tiles,
    usageState: () => state, pinned: () => [], togglePin() {}, media, history, clipboardOn: true,
    onSettings: section => { providerPage = section; }, onClosed() {}};
let p = new Panel(panelOptions);
const show = id => p._show(p.tabs.find(t => t.id === id));
const inDev = (panel: Panel, type: string) => panel.view?.id === 'dev' && panel.card?.action?.type === type;
const featureKeys = (panel: Panel) => [...panel.focusTargets.keys()].filter(key => key.startsWith('glance:')).join();
const inTopRow = (w: Gtk.Widget) => {
    for (let x = w.get_parent(); x; x = x.get_parent())
        if (x.get_style_context().has_class('home-top'))
            return true;
    return false;
};
const homeCards = (panel: Panel) => widgets(panel.area).filter(w => w.get_style_context().has_class('home-card') && !inTopRow(w));
const topCards = (panel: Panel) => widgets(panel.area).filter(w => w.get_style_context().has_class('home-card') && inTopRow(w));
const hasThinBar = (root: Gtk.Widget) => widgets(root).some(w => w instanceof Gtk.DrawingArea && w.height_request === 4);
check(p.tabs[0].id === 'home' && p.view === p.tabs[0], 'Home is the first tab and opens by default');
check(p.tabs.map(t => t.id).join() === 'home,ai,dev,clipboard', 'the dev features share one Dev tab');
show('dev');
check(['projects', 'ports', 'git', 'docker'].every(type => p.focusTargets.has(`dev:${type}`)) && inDev(p, 'projects'),
    'the Dev tab has a chip for each section and opens the first');
press(p.focusTargets.get('dev:git'));
check(inDev(p, 'git') && p.focusTargets.get('dev:git')?.get_style_context().has_class('on'), 'a chip switches the Dev section');
press(p.focusTargets.get('dev:projects'));
show('home');
check(p.box.width === 600, 'the main panel is 600 px wide');
check(!p.tabs.some(t => t.id === 'media'), 'Music has no tab when enabled');
check(labels().includes('Checking AI usage…'), 'Home shows the AI scan loading state');
const welcomeCard = () => homeCards(p).find(card => card.get_style_context().has_class('welcome'));
const aiStep = () => button('AI tools: open Settings');
check(!welcomed() && welcomeCard() && labels().includes('Hi, I’m Ledge') && p.focusTargets.has('welcome-done'),
    'first-run Home shows the welcome and its dismiss button');
check(aiStep() && !aiStep().get_style_context().has_class('done'), 'the welcome AI step is pending without tools');
rows = [{icon: 'codex', title: 'Codex'}];
p.refresh();
check(aiStep()?.get_style_context().has_class('done') && labels().includes('Found Codex'),
    'the welcome AI step is complete when a tool is found');
rows = [];
for (const [name, section] of [['Pick features', 'features'], ['AI tools', 'ai'], ['Shortcut', 'behavior']]) {
    providerPage = undefined;
    press(button(`${name}: open Settings`));
    check(p.closing && providerPage === section && !welcomed(), `the welcome ${name} step closes Home and opens ${section} settings`);
    p.destroy();
    p = new Panel(panelOptions);
}
press(p.focusTargets.get('welcome-done'));
check(welcomed() && p.view.id === 'home' && !welcomeCard() && !p.focusTargets.has('welcome-done') && !p.closing,
    'dismissing the welcome persists and rebuilds Home');
check(topCards(p).length === 2 && p.focusTargets.has('system') && p.focusTargets.has('timer-25') && !labels().includes('Weather'),
    'after the welcome, Home shows System and Focus timer, and no weather until it is set up');
press(p.focusTargets.get('timer-25'));
check(timer.id && timer.total === 1500 && p.focusTargets.get('timer-stop')?.get_mapped() !== undefined && labels().includes('Stop'),
    'a Home timer button starts the timer and offers Stop');
press(p.focusTargets.get('timer-stop'));
check(!timer.id && p.focusTargets.has('timer-25'), 'Stop ends the timer');
stopTimer();
p.weather = () => ({on: false, auto: true, place: '', lat: null, lon: null, unit: 'c', hint: true});
p.refresh();
p.sky = {whereFor: async w => ({...w, place: 'Testville', lat: 1, lon: 2}), knownPlace: () => null,
    forecast: async () => ({temp: 21, icon: 'rain', text: 'Rain', place: 'Testville', high: 24, low: 15, at: Date.now(),
        days: ['Today', 'Fri', 'Sat', 'Sun'].map(day => ({day, icon: 'clear-day', text: 'Clear', high: 25, low: 14}))})};
check(topCards(p).length === 3 && labels().includes('Weather') && p.focusTargets.has('weather-show'), 'the weather offer sits beside System and the timer');
press(p.focusTargets.get('weather-show'));
check(loadConfig().weather.on && p.weather()?.on, 'Show weather turns weather on in the settings');
await wait();
check(labels().includes('21°') && labels().includes('Testville') && labels().includes('Sun') && !labels().includes('Today'),
    'the weather card shows now and the next three days');
GLib.mkdir_with_parents(`${GLib.get_user_cache_dir()}/ledge`, 0o700);
GLib.file_set_contents(`${GLib.get_user_cache_dir()}/ledge/weather.json`, JSON.stringify({key: '5 6 c', data: {temp: 18, icon: 'fog', text: 'Fog',
    place: 'Cachetown', high: 19, low: 9, at: 0, days: ['Today', 'Fri', 'Sat', 'Sun'].map(day => ({day, icon: 'fog', text: 'Fog', high: 19, low: 9}))}}));
p.sky = {...p.sky, whereFor: () => new Promise(() => {}), knownPlace: w => ({...w, place: 'Cachetown', lat: 5, lon: 6})};
p.refresh();
check(labels().includes('18°') && labels().includes('Cachetown') && !labels().includes('Getting the weather…'),
    'the weather card shows the last forecast at once while it refreshes');
p.weather = () => null;
p.refresh();
setWelcomed(false);
p.refresh();
check(welcomeCard() && p.focusTargets.has('welcome-done'), 'resetting the welcome marker brings the welcome back');
press(p.focusTargets.get('welcome-done'));
const focusEvent = Gdk.Event.new(Gdk.EventType.FOCUS_CHANGE) as unknown as Gdk.EventFocus;
p.win.emit('focus-in-event', focusEvent);
p.win.emit('focus-out-event', focusEvent);
check(!p.closing, 'focus loss during opening leaves the panel open');
history.add({type: 'text', text: '5432 copy'});
const copy = history.items[0];
const hasNoRecentCopies = () => !labels().includes('Recent copies') && !labels().includes(copy.text) && !button(copy.text);
tiles = [{icon: 'codex', title: 'Codex', used: 67, value: '67%', sub: 'Resets in 1 h 15 min'}];
p.refresh();
const songButton = p.focusTargets.get('song'), aiButton = p.focusTargets.get('ai:codex');
const playingCards = homeCards(p), songCard = playingCards.find(card => songButton?.is_ancestor(card)),
    aiCard = playingCards.find(card => aiButton?.is_ancestor(card));
check(aiButton?.tooltip_text === 'Codex: 67%\nResets in 1 h 15 min' && labels().includes('67%') &&
    hasThinBar(aiButton), 'Home shows the AI limit bar and reset tooltip');
const playingRow = songCard?.get_parent();
check(playingCards.length === 2 && songCard !== aiCard && playingRow instanceof Gtk.Box &&
    playingRow.orientation === Gtk.Orientation.HORIZONTAL && playingRow === aiCard?.get_parent() && featureKeys(p) === '',
    'Home shows only the song and AI cards side by side');
function seekBox() {
    return widgets(p.focusTargets.get('song')?.get_parent()?.get_parent())
        .find(w => w instanceof Gtk.EventBox && w.tooltip_text === 'Jump in the song') as Gtk.EventBox;
}
const seek = seekBox();
check(labels().includes('Lame Bora') && labels().includes('Teddy Afro') && seek?.get_child() instanceof Gtk.DrawingArea &&
    hasThinBar(seek), 'Home shows the song details and a thin progress bar inside the seek target');
const times = (seek.get_parent() as Gtk.Box).get_children();
check(times.indexOf(seek) < times.findIndex(w => widgets(w).some(child => child.label === '1:00') &&
    widgets(w).some(child => child.label === '7:58')), 'elapsed and total times appear together below the seek bar');
check(hasNoRecentCopies(), 'Home omits Recent copies while a song plays');
const art = songButton instanceof Gtk.Button && songButton.get_child();
check(songButton?.tooltip_text === 'Open the player' && art instanceof Gtk.DrawingArea &&
    art.width_request === 72 && art.height_request === 72, 'the song focus target is the 72 px cover button');
const title = widgets(songCard).find(w => w instanceof Gtk.Label && w.label === 'Lame Bora');
const bars = title.get_parent().get_children().find(w => w instanceof Gtk.DrawingArea);
check(bars?.width_request === 14 && bars.height_request === 14, 'sound bars sit next to the song title');
await wait(350);
const plain = sample(songCard, 9, 30).get_pixels();
const initialBars = sample(bars, 0, 0, 14, 14).read_pixel_bytes();
position = 61e6;
await wait(180);
check(!initialBars.equal(sample(bars, 0, 0, 14, 14).read_pixel_bytes()) && labels().includes('1:01'),
    'playback animates the sound bars and updates the elapsed time');
coverPath = png;
p.refresh();
await wait();
const tintedCard = homeCards(p).find(card => card.get_style_context().has_class('home-song'));
const tinted = sample(tintedCard, 9, 30).get_pixels();
check(tinted[0] - tinted[1] > plain[0] - plain[1] + 8, 'the song card glow takes its color from the cover');
function clickSeek() {
    const target = seekBox();
    const width = target.get_allocated_width();
    check(width > 4, 'the seek target has an allocated width');
    const event = Gdk.Event.new(Gdk.EventType.BUTTON_PRESS);
    const getCoords = Gdk.Event.prototype.get_coords;
    Gdk.Event.prototype.get_coords = () => [true, width / 4, 0];
    try {
        target.emit('button-press-event', event as unknown as Gdk.EventButton);
    } finally {
        Gdk.Event.prototype.get_coords = getCoords;
    }
}
clickSeek();
check(seeks.length === 1 && seeks[0].at === song.meta.length / 4 && seeks[0].player === song,
    'clicking a quarter of the way along the seek bar seeks to a quarter of the song');
song.CanSeek = false;
p.refresh();
await wait();
clickSeek();
check(seeks.length === 1, 'the progress bar ignores seek clicks when CanSeek is false');
delete song.CanSeek;
p.refresh();
await wait();
clickSeek();
check(seeks.length === 2 && seeks[1].at === song.meta.length / 4 && seeks[1].player === song,
    'seek clicks work when CanSeek is unset');
song.CanSeek = true;
press(p.focusTargets.get('song'));
check(p.view.id === 'media' && labels().includes('Lame Bora') && p.focusTargets.has('play'), 'the cover button opens the full player');
press(button('Back to Home'));
check(p.view.id === 'home' && p.focusTargets.has('song'), 'the full player back button returns Home');
media.current = null;
p.refresh();
const idleCards = homeCards(p), idleAiCard = idleCards.find(card => p.focusTargets.get('ai:codex')?.is_ancestor(card)),
    featureCard = p.focusTargets.get('glance:projects')?.get_parent(), idleRow = idleAiCard?.get_parent();
check(!p.focusTargets.has('song') && idleCards.length === 2 && idleCards.includes(featureCard) && idleAiCard !== featureCard &&
    idleRow instanceof Gtk.Box && idleRow.orientation === Gtk.Orientation.HORIZONTAL && idleRow === featureCard.get_parent() &&
    featureCard instanceof Gtk.Box && featureCard.get_children().length === 3 && featureKeys(p) === 'glance:projects,glance:ports,glance:git',
    'Home puts AI limits beside three feature rows when there is no song');
check(labels().includes('Resets in 1 h 15 min'), 'Home shows when the AI limit resets under its bar');
await wait();
const projectRow = p.focusTargets.get('glance:projects');
check(projectRow?.get_parent() === featureCard && projectRow.tooltip_text === 'Open Projects' &&
    widgets(projectRow).some(w => w instanceof Gtk.Label && w.label === 'Fixture project'),
    'Home fills the Projects row asynchronously');
check(hasNoRecentCopies(), 'Home omits Recent copies when there is no song');
press(button('Open Projects'));
check(inDev(p, 'projects'), 'a Home feature row opens its section of the Dev tab');
show('ai');
check(labels().includes('Checking usage…'), 'AI scan has a loading state');
state = 'ready';
p.refresh();
check(button('Configure AI providers') && button('Open Projects'), 'empty AI view offers two ways forward');
button('Open Projects').clicked();
check(inDev(p, 'projects'), 'Projects opens inside the panel');
show('ai');
rows = [{icon: 'codex', title: 'Codex', value: '3%', caption: 'week'}];
p.refresh();
press(p.focusTargets.get('codex'));
button('‹  All providers').clicked();
check(!p.tool && p.win.get_focus() === p.focusTargets.get('codex'), 'Back restores provider focus');
rows = [{icon: 'codex', title: 'Codex', value: '84%', used: 84, caption: '5 hours'}, {icon: 'claude', title: 'Claude', value: '97%', used: 97, caption: 'week'},
    {icon: 'copilot', title: 'Copilot', value: '20%', used: 20, caption: 'week'}];
p.refresh();
const tints = widgets(p.area).filter(w => w instanceof Gtk.ProgressBar).map(w => ['warn', 'full'].find(c => w.get_style_context().has_class(c)) ?? 'plain');
check(tints.join() === 'warn,full,plain', 'limit bars turn amber at 80% and red at 95%');
p._show(null);
check((p.focusTargets.get('say') as Gtk.Button)?.label === 'Open Settings', 'an empty panel offers to open Settings');
p.focusTargets.delete('say');
show('ai');
rows = [{icon: 'codex', title: 'Codex', value: '3%', caption: 'week'}];
p.refresh();
let portsReady;
const portData = {tabs: [{id: 'db', title: 'Databases', icon: 'database'}],
    sections: [{tab: 'db', title: 'Databases', rows: [{id: 'db1', title: 'Database', tile: 'database', ports: [{port: 5432, tip: 'Port 5432', run: null}]}]}]};
CARDS.ports = () => new Promise(resolve => { portsReady = () => resolve(portData); });
p._startSearch('5432');
check(p.selectedKey === copy.id && labels().some(s => s.includes('Searching')), 'clipboard result is selectable while ports load');
portsReady();
await wait();
check(p.results.length === 2 && p.selectedKey === copy.id, 'late port match preserves selection');
CARDS.ports = async () => portData;
p._selectResult(0);
p.search.emit('activate');
await wait();
const portRow = p.card?.groups?.flatMap(group => group.rows).find(row => row.id === 'db1')?.widget;
check(inDev(p, 'ports') && p.card.tab === 'db' && portRow?.visible &&
    portRow.get_style_context().has_class('selected') && p.win?.get_focus() === portRow,
    'Enter reveals and focuses the matching port row');
p._startSearch('');
check(p.results[0]?.key === 'db1' || String(p.results[0]?.key).includes('db1'), 'an empty search lists the last used result first');
check(labels().includes('Recent') && labels().includes('Try') && p.results.some(r => r.key === 'cmd:focus:25'),
    'an empty search groups recent results and suggestions');
p._startSearch('focus');
check(p.results[0]?.key === 'cmd:focus:25', 'search finds commands such as a focus timer');
p._startSearch('ports');
check(p.results.some(r => r.key === 'dev:ports'), 'search finds a Dev section by name');
p._startSearch('weather');
check(p.results.some(r => r.key === 'cmd:settings:weather'), 'search opens Settings pages');
show('clipboard');
p.focusTargets.get(copy.id).grab_focus();
history.add({type: 'link', text: 'https://example.test'});
check(p.win.get_focus() === p.focusTargets.get(copy.id), 'new copy preserves focused clipboard row');
show('clipboard');
p._confirmClear();
check(labels().some(s => s.includes('2 unpinned items from the clipboard')), 'clear confirmation counts every item');
button('Cancel').clicked();
check(history.items.length === 2, 'cancel keeps history');
p._confirmClear();
history.add({type: 'text', text: 'arrived after confirmation'});
button('Clear all unpinned').clicked();
check(history.items.length === 1 && history.items[0].text.startsWith('arrived'), 'confirm only clears the reviewed items');
rows = [];
show('ai');
button('Configure AI providers').clicked();
check(providerPage === 'providers', 'configuration action requests provider settings');
p.destroy();
p = new Panel(panelOptions);

const fileUris = [GLib.filename_to_uri(png, null)];
const jpg = `${fixtureDir}/copy.jpg`;
picture(0x20d020ff).savev(jpg, 'jpeg', [], []);
fileUris.push(GLib.filename_to_uri(jpg, null));
if (GdkPixbuf.Pixbuf.get_formats().some(format => format.get_name() === 'webp' && format.is_writable())) {
    const webp = `${fixtureDir}/copy.webp`;
    picture(0x2020d0ff).savev(webp, 'webp', [], []);
    fileUris.push(GLib.filename_to_uri(webp, null));
}
const imageItems = [];
for (let i = 0; i < 7 - fileUris.length; i++) {
    history.add({type: 'image', image: picture(0x2020d0ff + i * 0x1000000)});
    imageItems.unshift(history.items[0]);
}
for (const uri of fileUris) {
    history.add({type: 'files', files: [uri]});
    imageItems.unshift(history.items[0]);
}
history.add({type: 'files', files: fileUris});
history.add({type: 'files', files: [GLib.filename_to_uri(`${fixtureDir}/missing.png`, null)]});
history.add({type: 'files', files: [GLib.filename_to_uri(`${fixtureDir}/notes.txt`, null)]});
const shotsCard = () => homeCards(p).find(card => card.get_style_context().has_class('home-shots')) as Gtk.Box;
const shot = item => p.focusTargets.get(`shot:${item.id}`);
function checkShots(count: number, columns: number) {
    const grid = shotsCard()?.get_children()[0];
    const keys = [...p.focusTargets.keys()].filter(key => key.startsWith('shot:'));
    check(grid instanceof Gtk.Grid && keys.length === count && grid.get_children().length === count &&
        imageItems.slice(0, count).every((item, i) => {
            const thumbnail = shot(item);
            const image = thumbnail instanceof Gtk.Button && thumbnail.get_child();
            return image instanceof Gtk.DrawingArea && image.width_request === (columns === 3 ? 84 : 70) &&
                image.height_request === (columns === 3 ? 52 : 50) &&
                grid.get_child_at(i % columns, Math.floor(i / columns)) === thumbnail;
        }), `Home shows the newest ${count} image thumbnails in ${columns} columns`);
}
media.current = song;
show('home');
let shotRow = shotsCard()?.get_parent();
check(shotRow instanceof Gtk.Box && shotRow.orientation === Gtk.Orientation.HORIZONTAL &&
    homeCards(p).length === 3 && homeCards(p).every(card => card.get_parent() === shotRow) &&
    !shotRow.query_child_packing(shotsCard())[0] && featureKeys(p) === '',
    'playing Home puts the song, AI and non-expanding image cards in one row');
checkShots(4, 2);
media.current = null;
p.refresh();
shotRow = shotsCard()?.get_parent();
check(shotRow instanceof Gtk.Box && shotRow.orientation === Gtk.Orientation.HORIZONTAL &&
    homeCards(p).length === 2 && p.focusTargets.get('ai:codex')?.is_ancestor(shotRow) &&
    !p.focusTargets.has('song') && featureKeys(p) === '', 'idle Home puts images beside AI in place of the features card');
checkShots(6, 3);
const pngItem = imageItems.find(item => item.files?.[0] === fileUris[0]);
let copied;
history.copy = item => { copied = item; };
press(shot(pngItem));
check(copied === pngItem && p.closing, 'clicking a thumbnail copies its original clipboard item and closes Home');
await wait(350);
check(!p.win, 'Home finishes closing after the copy');

Gtk.Settings.get_default()!.gtk_enable_animations = false;
const still = new Panel({...panelOptions, actions: actions.filter(a => a.type !== 'ai'), clipboardOn: false});
const stillCards = homeCards(still), [stillCard] = stillCards;
check(stillCards.length === 1 && stillCard instanceof Gtk.Box && stillCard.get_children().length === 4 &&
    featureKeys(still) === 'glance:projects,glance:ports,glance:git,glance:docker',
    'Home shows a single card with four feature rows when AI is off and there is no song');
still.win.emit('focus-in-event', focusEvent);
still.win.emit('focus-out-event', focusEvent);
check(!still.closing, 'focus loss right after opening leaves the panel open without animations');
still.destroy();
Gtk.Settings.get_default()!.gtk_enable_animations = true;

media.current = song;
const m = new Panel({area: screen, side: 'right', scale: 1, centerX: 1200,
    centerY: 400, light: false, actions: loadConfig().actions.filter(a => a.enabled), aiRows: () => [],
    pinned: () => [], togglePin() {}, history, clipboardOn: true, media, only: 'media', onSettings() {}, onClosed() {}});
check(m.tabs.length === 1 && !m.tabs[0].button && !m.closer, 'music controller has no tabs');
check(widgets(m.area).some(w => w.label === 'Lame Bora') && m.box.width < 470, 'music controller shows the song, narrower');
press(m.focusTargets.get('play'));
check(song.played, 'music controller plays and pauses');
await wait(1000);
m.win.emit('focus-in-event', focusEvent);
m.win.emit('focus-out-event', focusEvent);
check(m.closing, 'focus loss after opening closes the panel');
await until(() => m.t < 1);
const closingAt = m.t;
check(closingAt > 0 && closingAt < 1, 'close is still in progress');
m.toggle();
check(!m.closing && m.t === closingAt, 'reopen starts at the current animation position');
await until(() => m.t === 1 && m.content.opacity === 1);
check(m.win && m.t === 1 && m.content.opacity === 1, 'reversed animation fully reopens');
Gtk.Settings.get_default()!.gtk_enable_animations = false;
m.close();
check(!m.win, 'disabled animations close immediately');

let finishGlance;
CARDS.note = () => new Promise(resolve => { finishGlance = resolve; });
const glancePanel = new Panel({...panelOptions, actions: []});
const gen = glancePanel._homeGen;
const values = [];
glancePanel._glanceValue({type: 'note'}, gen, text => values.push(text));
check(values.join() === '…' && finishGlance, 'a pending glance shows a placeholder');
glancePanel.destroy();
finishGlance({text: 'Late note'});
await wait();
check(!glancePanel.win && glancePanel._homeGen === gen + 1 && values.join() === '…',
    'destroying the panel invalidates Home and suppresses the pending glance update');

for (const side of ['top', 'right'] as const) {
    const panel = new Panel({...panelOptions, side});
    const {box, content} = panel;
    const full = box.full;
    check(panel.view.id === 'home' && box.width === box.max && box.max === 600,
        `${side}: Home uses the full 600 px panel width`);
    press(panel.tabs.find(t => t.id === 'dev')?.button);
    press(panel.focusTargets.get('dev:projects'));
    check(inDev(panel, 'projects') && box.width === 470 && panel.win.width_request === full,
        `${side}: Projects narrows to 470 px while the window keeps its full width`);
    check(content.margin_start === box.left + 14 && content.margin_end === full - box.left - box.width + 14,
        `${side}: content margins match the narrowed panel`);
    press(panel.tabs[0].button);
    check(box.width === box.max, `${side}: switching back to Home restores the full panel width`);
    panel.destroy();
}

