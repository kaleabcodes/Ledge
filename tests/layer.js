// LEDGE_BACKEND=layer LEDGE_CONFIG_DIR=<empty dir> gjs -m tests/layer.js
// Needs a Wayland compositor with the layer shell (tests/layer.sh starts a headless Sway).
// Checks that the island and the panel become layer surfaces at the right place, and that
// dragging works without screen coordinates.
import Gdk from 'gi://Gdk?version=3.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';
Gdk.set_allowed_backends('wayland');
const {default: Gtk} = await import('gi://Gtk?version=3.0');
const {default: LS} = await import('gi://GtkLayerShell?version=0.1');
const {EdgeTab} = await import('../src/tab.js');
const {LAYER, layerWorks} = await import('../src/place.js');
const {Panel} = await import('../src/panel.js');
const {saveConfig, loadConfig} = await import('../src/config.js');
if (!GLib.getenv('LEDGE_CONFIG_DIR'))
    throw new Error('Set LEDGE_CONFIG_DIR so your real settings stay untouched');
Gtk.init(null);
const wait = ms => new Promise(r => GLib.timeout_add(0, ms, () => (r(), false)));
let failed = 0;
const check = (name, ok, info = '') => { print(ok ? 'ok  ' : 'FAIL', name, info); if (!ok) failed++; };
const margins = win => [LS.get_margin(win, LS.Edge.LEFT), LS.get_margin(win, LS.Edge.TOP)];

check('placement is layer', LAYER);
check('compositor offers the layer shell', layerWorks());
saveConfig({size: 'medium', actions: loadConfig().actions});
const t = new EdgeTab({onOpen() {}, onSettings() {}});
await wait(500);
const monitor = Gdk.Display.get_default().get_monitor(0).get_geometry();
check('island is a layer surface', LS.is_layer_window(t.win));
check('island is on the top layer', LS.get_layer(t.win) === LS.Layer.TOP);
check('island takes no keyboard', !LS.get_keyboard_interactivity(t.win));
check('island is on screen', t.win.get_mapped());
const [w] = t.win.get_size();
check('island sits on the right edge', margins(t.win)[0] === monitor.width - w, `${margins(t.win)} ${monitor.width} ${w}`);

// Drag from the right edge to the left with window coordinates only.
const [hx, hy] = [t._hub()[0] - t.x, t._hub()[1] - t.y];
t.pressAt(hx, hy, t.x + hx, t.y + hy);
for (let i = 1; i <= 20; i++) {
    const rx = t.x + hx - i * (monitor.width / 20), ry = t.y + hy;
    t.motionTo(rx - t.x, ry - t.y, rx, ry);
    await wait(10);
}
t.release(10, hy, 10, t.y + hy);
await wait(500);
check('drop on the left snaps to the left edge', t.side === 'left' && margins(t.win)[0] === 0, `${t.side} ${margins(t.win)}`);

const {area, side, centerX, centerY, light} = t.anchor;
const panel = new Panel({area, side, centerX, centerY, light, scale: t.k, actions: t.visible, aiRows: () => [],
    pinned: () => [], togglePin() {}, items: [], history: {items: [], onChange: null}, clipboardOn: false,
    onSettings() {}, onClosed() {}});
await wait(600);
check('panel is a layer surface', LS.is_layer_window(panel.win));
check('panel takes the keyboard when asked', LS.get_keyboard_interactivity(panel.win));
check('panel opens on the left edge', margins(panel.win)[0] === 0, `${margins(panel.win)}`);
panel.close();

// Clipboard history sees copies from other apps, which GTK alone does not on native Wayland.
const {ClipboardHistory} = await import('../src/clipboard.js');
const history = new ClipboardHistory({enabled: () => true});
history.watch();
await wait(500);
const copy = (args, input = null) => {
    const p = Gio.Subprocess.new(['wl-copy', ...args], input ? Gio.SubprocessFlags.STDIN_PIPE : Gio.SubprocessFlags.NONE);
    if (input)
        p.communicate(new GLib.Bytes(input), null);
    else
        p.wait(null);
};
copy(['copied from another app']);
await wait(800);
check('clipboard history records a copy', history.items[0]?.text === 'copied from another app', history.items[0]?.text);
copy(['--type', 'text/plain;x-kde-passwordManagerHint=secret', 'hunter2']);
await wait(800);
check('secret copies are skipped', !history.items.some(i => i.text === 'hunter2'));
const png = GLib.base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNQAwMGCAUADIYBydyBNRIAAAAASUVORK5CYII=');
copy(['--type', 'image/png'], png);
await wait(800);
check('clipboard history records an image', history.items[0]?.type === 'image' && history.items[0].image.get_width() === 2);
history.stop();
t.destroy();
System.exit(failed ? 1 : 0);
