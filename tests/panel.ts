import Gtk from 'gi://Gtk?version=3.0';
import Gdk from 'gi://Gdk?version=3.0';
import GLib from 'gi://GLib';
import {Panel} from '../src/panel.js';
import {CARDS} from '../src/cards.js';
import {ClipboardHistory} from '../src/clipboard.js';
import {loadConfig} from '../src/config.js';

if (!GLib.getenv('LEDGE_CONFIG_DIR'))
    throw new Error('Set LEDGE_CONFIG_DIR to an empty directory');
Gtk.init(null);
Gtk.Settings.get_default()!.gtk_enable_animations = true;
const check = (ok, message) => { if (!ok) throw new Error(message); print('ok', message); };
const wait = (ms = 40) => new Promise<void>(resolve => GLib.timeout_add(0, ms, () => { resolve(); return false; }));
function widgets(root) {
    return [root, ...(root.get_children?.() ?? []).flatMap(widgets)];
}
const button = name => widgets(p.area).find(w => w instanceof Gtk.Button && (w.label === name || w.tooltip_text === name));
const labels = () => widgets(p.area).filter(w => w instanceof Gtk.Label).map(w => w.label);
let state = 'loading', rows = [], providerPage;
const history = new ClipboardHistory({enabled: () => true, onChange: () => p.refresh()});
const screen = {x: 0, y: 0, width: 1280, height: 800} as Gdk.Rectangle;
const press = (w: Gtk.Widget | undefined) => (w as Gtk.Button).clicked();
const p = new Panel({area: screen, side: 'right', scale: 1, centerX: 1200,
    centerY: 400, light: false, actions: loadConfig().actions.filter(a => a.enabled), aiRows: () => rows,
    usageState: () => state, pinned: () => [], togglePin() {}, history, clipboardOn: true,
    onSettings: section => { providerPage = section; }, onClosed() {}});
const show = id => p._show(p.tabs.find(t => t.id === id));
const focusEvent = Gdk.Event.new(Gdk.EventType.FOCUS_CHANGE) as unknown as Gdk.EventFocus;
p.win.emit('focus-in-event', focusEvent);
p.win.emit('focus-out-event', focusEvent);
check(!p.closing, 'focus loss during opening leaves the panel open');
Gtk.Settings.get_default()!.gtk_enable_animations = false;
const still = new Panel({area: screen, side: 'right', scale: 1, centerX: 1200, centerY: 400, light: false,
    actions: loadConfig().actions.filter(a => a.enabled), aiRows: () => [], pinned: () => [], togglePin() {}, history,
    clipboardOn: true, onSettings() {}, onClosed() {}});
still.win.emit('focus-in-event', focusEvent);
still.win.emit('focus-out-event', focusEvent);
check(!still.closing, 'focus loss right after opening leaves the panel open without animations');
still.destroy();
Gtk.Settings.get_default()!.gtk_enable_animations = true;
CARDS.projects = async () => ({sections: []});
CARDS.ai = async () => ({blocks: []});
check(labels().includes('Checking usage…'), 'AI scan has a loading state');
state = 'ready';
p.refresh();
check(button('Configure AI providers') && button('Open Projects'), 'empty AI view offers two ways forward');
button('Open Projects').clicked();
check(p.view.id === 'projects', 'Projects opens inside the panel');
show('ai');
rows = [{icon: 'codex', title: 'Codex', value: '3%', caption: 'week'}];
p.refresh();
press(p.focusTargets.get('codex'));
button('‹  All providers').clicked();
check(!p.tool && p.win.get_focus() === p.focusTargets.get('codex'), 'Back restores provider focus');
history.add({type: 'text', text: '5432 copy'});
const copy = history.items[0];
let portsReady;
const portData = {sections: [{tab: 'db', title: 'Databases', rows: [{id: 'db1', title: 'Database', tile: 'database', ports: [{port: 5432, tip: 'Port 5432', run: null}]}]}]};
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
check(p.view.id === 'ports' && p.win.get_focus()?.get_style_context().has_class('selected'), 'Enter reveals the matching port row');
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

const song = {name: 'x', identity: 'Fake', status: 'Playing', meta: {title: 'Lame Bora', artist: 'Teddy Afro', length: 478e6}, CanSeek: true, played: false};
const media: any = {current: song, list: [song], cover: () => null, position: () => 60e6, syncPosition() {}, playPause() { song.played = true; }};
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
await wait(100);
const closingAt = m.t;
check(closingAt > 0 && closingAt < 1, 'close is still in progress');
m.toggle();
check(!m.closing && m.t === closingAt, 'reopen starts at the current animation position');
await wait(500);
check(m.win && m.t === 1 && m.content.opacity === 1, 'reversed animation fully reopens');
Gtk.Settings.get_default()!.gtk_enable_animations = false;
m.close();
check(!m.win, 'disabled animations close immediately');

