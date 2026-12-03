// QUICK_ACCESS_CONFIG_DIR=<empty dir> gjs -m tests/smoke.js <output-dir>
// Drives the real window by calling its pointer handlers; also renders PNGs.
import Gdk from 'gi://Gdk?version=3.0';
import GLib from 'gi://GLib';
import Cairo from 'cairo';
import System from 'system';
Gdk.set_allowed_backends('x11');
const {default: Gtk} = await import('gi://Gtk?version=3.0');
const {EdgeTab} = await import('../tab.js');
const {W, H, CY, DRAG_X, draw, hubSpot, layout, toWindow, windowSize} = await import('../draw.js');
const {loadConfig, saveConfig, loadState, saveState} = await import('../config.js');
if (!GLib.getenv('QUICK_ACCESS_CONFIG_DIR'))
    throw new Error('Set QUICK_ACCESS_CONFIG_DIR so your real settings stay untouched');
Gtk.init(null);
const out = ARGV[0];
const loop = new GLib.MainLoop(null, false);
const wait = ms => new Promise(r => GLib.timeout_add(0, ms, () => (r(), false)));
let failed = 0;
const check = (name, ok, info = '') => { print(ok ? 'ok  ' : 'FAIL', name, info); if (!ok) failed++; };

const all = loadConfig().actions;
const defaults = all.filter(x => x.enabled);
check('all 10 cards are listed once', new Set(all.map(x => x.type)).size === all.length && all.length === 13);
check('4 default actions', defaults.length === 4);
const R = {side: 'right', hovered: null};
for (const [name, s] of Object.entries({
    top: {...R, side: 'top', open: 0}, toplive: {...R, side: 'top', open: 0, live: [{icon: 'claude', text: '80%', progress: 0.8}, {icon: 'codex', text: '67%', progress: 0.67}]},
    topone: {...R, side: 'top', open: 0, live: [{icon: 'timer', text: '18 min', progress: 0.3}]}, tophalf: {...R, side: 'top', open: 0.5},
    topopen: {...R, side: 'top', open: 1, hovered: 0}, topmessage: {...R, side: 'top', open: 0, message: 1, note: {icon: 'claude', title: 'Claude week: 80%', text: 'Resets Fri 13:00'}},
    closed: {...R, open: 0}, half: {...R, open: 0.5}, live: {...R, open: 0, live: [{icon: 'claude', text: '42%', progress: 0.42}]}, both: {...R, open: 0, live: [{icon: 'claude', text: '42%', progress: 0.42}, {icon: 'codex', text: '67%', progress: 0.67}]}, timer: {...R, open: 0, live: [{icon: 'timer', text: '18 min', progress: 0.3}]},
    message: {...R, open: 0, message: 1, note: {icon: 'timer', title: 'Time is up', text: '25 minutes finished'}},
    messageleft: {...R, side: 'left', open: 0, message: 1, note: {icon: 'activity', title: 'Server down', text: 'https://a-very-long-address.example.com/x'}}, open: {...R, open: 1, hovered: 1},
    drag: {...R, open: 1, dragging: true}, left: {...R, side: 'left', open: 1, light: true}, hide: {...R, open: 0, hide: 1},
})) {
    const surf = new Cairo.ImageSurface(Cairo.Format.ARGB32, ...windowSize(s.side));
    const cr = new Cairo.Context(surf);
    draw(cr, s, defaults);
    cr.$dispose();
    surf.writeToPNG(`${out}/${name}.png`);
}

(async () => {
    check('opens on click by default', loadConfig().openOn === 'click');
    saveConfig({size: 'small', openOn: 'hover', actions: all});
    const ran = [];
    const t = new EdgeTab({run: a => ran.push(a.type), onSettings() {}});
    await wait(400);
    const a = t._area();
    const pos = () => t.win.get_window().get_origin().slice(1);
    const click = (x, y) => { t.pressAt(x, y, t.x + x, t.y + y); t.release(x, y, t.x + x, t.y + y); };
    check('starts on right edge', pos()[0] === a.x + a.width - W, pos());
    for (let i = 0; i < 4; i++) {
        t._quietUntil = 0; t.enter(); await wait(450);
        t.motionTo(layout(t).items[i].x, layout(t).items[i].y, 0, 0);
        check(`slice ${i} highlights`, t.hovered === i);
        const c = layout(t).items[i];
        click(c.x, c.y); await wait(450);
    }
    check('each icon runs its action', ran.join() === defaults.map(d => d.type).join(), ran);
    t._quietUntil = 0; t.enter(); await wait(450);
    click(DRAG_X, CY); t.enter(); await wait(450);
    check('X closes the menu', t.open === 0);
    t.pressAt(DRAG_X, CY, t.x + DRAG_X, t.y + CY);
    t.motionTo(0, 0, 300, 500); await wait(60);
    check('drag moves window', t.dragging && pos()[0] === 300 - DRAG_X, pos());
    t.release(0, 0, 300, 500); await wait(450);
    check('snaps left', t.side === 'left' && pos()[0] === a.x, pos());
    const ys = layout({...t, open: 1, count: 4}).items.map(c => t.y + c.y);
    check('X is centred', Math.abs((ys[0] + ys[3]) / 2 - (t.y + CY)) < 1);
    check('position saved', loadState().side === 'left');
    t.leave(); await wait(800);
    saveState({side: 'right', rel: 0.9}); await wait(400);
    check('side from settings applies live', t.side === 'right' && pos()[0] === a.x + a.width - W);
    for (const rel of [0, 1]) {
        saveState({side: 'right', rel}); await wait(300);
        const l = layout({open: 1, count: t.count}).items.map(c => t.y + c.y);
        check(`whole menu on screen at rel ${rel}`, l[0] - 22 >= a.y && l.at(-1) + 22 <= a.y + a.height);
    }
    saveConfig({size: 'small', openOn: 'click', autoHide: true, actions: defaults.slice(0, 2)}); await wait(400);
    check('actions from settings apply live', t.count === 2);
    t._quietUntil = 0; t.enter(); await wait(450);
    check('click mode ignores hover', t.open === 0);
    click(W - 15, CY); await wait(450);
    check('click mode opens on click', t.open === 1);
    t.leave(); await wait(2500);
    check('click mode closes after the mouse leaves', t.open === 0);
    t.leave(); await wait(2300);
    check('auto-hides', t.hide === 1);
    t.toggle(); await wait(450);
    check('shortcut opens', t.open === 1 && t.hide === 0);
    saveConfig({size: 'small', actions: [{type: 'bogus'}, {type: 'constructor'}, {type: 'lock', color: 'red', icon: 'x'}]}); await wait(300);
    check('bad config is cleaned', t.count === 1);
    saveConfig({size: 'small', actions: Array(9).fill({type: 'url', value: 'x'})}); await wait(300);
    check('at most 6 switched on', t.count === 6);
    saveState({side: 'top', rel: 0.5}); await wait(400);
    check('top: centred, below the top bar', pos()[1] === a.y && Math.abs(pos()[0] + H / 2 - (a.x + a.width / 2)) <= 1 &&
        t.win.get_window().get_width() === H, pos());
    t.setExpanded(true); await wait(450);
    for (let i = 0; i < t.count; i++) {
        const c = layout(t).items[i];
        t.motionTo(...toWindow('top', c.x, c.y), 0, 0);
        check(`top: icon ${i} is where it looks`, t.hovered === i);
    }
    const [bx] = hubSpot('top');
    const drag = (x, y) => {
        const [gx, gy] = [...t._hub()];
        t.pressAt(...hubSpot(t.side), gx, gy);
        t.motionTo(0, 0, x, y);
        t.release(0, 0, x, y);
    };
    drag(a.x + a.width - 100, 600); await wait(450);
    check('drag from top to right', t.side === 'right' && pos()[0] === a.x + a.width - W && Math.abs(pos()[1] + CY - 600) <= 2, pos());
    drag(700, a.y + 60); await wait(450);
    check('drag from right to top', t.side === 'top' && pos()[1] === a.y && Math.abs(pos()[0] + bx - 700) <= 2, pos());
    saveState({side: 'right', rel: 0.5}); await wait(400);
    t.setExpanded(false); await wait(300);
    t.announce({icon: 'zap', title: 'Hi', text: ''}); await wait(600);
    check('message stretches the island', t.message === 1);
    await wait(3500);
    check('message goes away', t.message === 0);
    saveConfig({size: 'large', actions: defaults}); await wait(500);
    check('large size resizes and stays on the edge', t.win.get_window().get_width() === Math.round(W * 1.4) &&
        pos()[0] === a.x + a.width - Math.round(W * 1.4), pos());
    t.setExpanded(true); await wait(450);
    const c1 = layout(t).items[1];
    t.motionTo(c1.x * 1.4, c1.y * 1.4, 0, 0);
    check('large size: icons are where they look', t.hovered === 1);
    t.destroy();
})().catch(e => { logError(e); failed++; }).finally(() => loop.quit());
await loop.runAsync();
print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
