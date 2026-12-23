import Gdk from 'gi://Gdk?version=3.0';
import GLib from 'gi://GLib';
import Cairo from 'cairo';
import System from 'system';
Gdk.set_allowed_backends('x11');
const {default: Gtk} = await import('gi://Gtk?version=3.0');
const {EdgeTab} = await import('../src/tab.js');
const {W, H, CY, DRAG_X, draw, drawFace, hubSpot, windowSize} = await import('../src/draw.js');
const {shapeToPaint} = await import('../src/place.js');
const {islandScale, loadConfig, saveConfig, loadState, saveState} = await import('../src/config.js');
if (!GLib.getenv('LEDGE_CONFIG_DIR'))
    throw new Error('Set LEDGE_CONFIG_DIR so your real settings stay untouched');
Gtk.init(null);
const out = ARGV[0];
const loop = new GLib.MainLoop(null, false);
const wait = ms => new Promise<void>(r => GLib.timeout_add(0, ms, () => (r(), false)));
let failed = 0;
const check = (name: string, ok: unknown, info: unknown = '') => { print(ok ? 'ok  ' : 'FAIL', name, info); if (!ok) failed++; };

{
    const win = new Gtk.Window({type: Gtk.WindowType.POPUP, app_paintable: true});
    win.set_size_request(100, 100);
    win.show_all();
    const shapes: (number[] | null)[] = [], real = win.get_screen();
    const covers = (r, x, y) => Array.from({length: r.numRectangles()}, (_, i) => r.getRectangle(i))
        .some(b => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height);
    (win as any).shape_combine_region = r => shapes.push(r === null ? null : [covers(r, 50, 50), covers(r, 95, 50), covers(r, 5, 5)].map(Number));
    const paint = cr => {
        cr.arc(50, 50, 30, 0, 7);
        cr.fill();
        cr.setSourceRGBA(0, 0, 0, 0.05);
        cr.rectangle(90, 40, 10, 20);
        cr.fill();
    };
    const corner = () => { const r = new Cairo.Region(); r.unionRectangle({x: 0, y: 0, width: 10, height: 10}); return r; };
    const visual = win.get_visual();
    (win as any).get_screen = () => ({is_composited: () => false, get_rgba_visual: () => visual});
    shapeToPaint(win, paint, corner);
    shapeToPaint(win, paint, corner);
    check('without a compositor the window is cut to what it paints solidly, once', shapes.length === 1 && shapes[0]?.join() === '1,0,0', JSON.stringify(shapes));
    (win as any).get_screen = () => ({is_composited: () => true, get_rgba_visual: () => visual});
    shapeToPaint(win, paint, corner);
    check('with a compositor the cut keeps faint shadows and the input area', shapes.length === 2 && shapes[1]?.join() === '1,1,1', JSON.stringify(shapes));
    (win as any).get_screen = () => ({is_composited: () => true, get_rgba_visual: () => null});
    shapeToPaint(win, paint, corner);
    check('a window that cannot be transparent is cut like one without a compositor', shapes.length === 3 && shapes[2]?.join() === '1,0,0', JSON.stringify(shapes));
    const small = cr => { cr.arc(50, 50, 10, 0, 7); cr.fill(); };
    const big = {paint: cr => { cr.rectangle(0, 0, 100, 100); cr.fill(); }, state: 'open'};
    (win as any).get_screen = () => ({is_composited: () => true, get_rgba_visual: () => visual});
    for (const t of ['0.2', '0.5', '0.8'])
        shapeToPaint(win, small, () => null, t, big);
    check('while it animates on a compositor the window is cut once, to its open shape', shapes.length === 4 && shapes[3]?.join() === '1,1,1', JSON.stringify(shapes));
    (win as any).get_screen = () => ({is_composited: () => false, get_rgba_visual: () => visual});
    shapeToPaint(win, small, () => null, '0.9', big);
    check('without a compositor every frame is still cut to what it paints', shapes.length === 5 && shapes[4]?.join() === '1,0,0', JSON.stringify(shapes));
    (win as any).get_screen = () => real;
    win.destroy();
}
for (const [mood, pose] of Object.entries({idle: {lookX: 0.5, lookY: -0.5}, hover: {}, happy: {bounce: 2}, worried: {}, sleep: {z: 0.5}, blink: {blink: 1}})) {
    const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, 48, 48);
    const blank = Gdk.pixbuf_get_from_surface(surface, 0, 0, 48, 48)!.read_pixel_bytes();
    const cr = new Cairo.Context(surface);
    drawFace(cr, 24, 24, {ink: 0.8}, 1, {mood: mood === 'blink' ? 'idle' : mood, ...pose});
    cr.$dispose();
    const rendered = Gdk.pixbuf_get_from_surface(surface, 0, 0, 48, 48)!.read_pixel_bytes();
    check(`drawFace renders ${mood}`, !rendered.equal(blank));
}

const all = loadConfig().actions;
const defaults = all.filter(x => x.enabled);
check('every feature is listed once', new Set(all.map(x => x.type)).size === all.length && all.length === 11);
check('AI, Projects, Ports and Git are on by default', defaults.map(x => x.type).join() === 'ai,projects,ports,git');
{
    const quick = n => ({name: `App ${n}`, type: 'app', value: 'x', icon: 'star'});
    const many = [...all.map(x => ({...x, enabled: true})), ...[1, 2, 3, 4, 5, 6, 7].map(quick)];
    saveConfig({actions: many});
    const kept = loadConfig().actions.filter(x => x.enabled);
    check('every feature can be on, and quick actions stop at six', kept.filter(x => x.type === 'app').length === 6 && kept.length === 11 + 6);
    saveConfig({actions: all});
}
const claude = {icon: 'claude', text: '80%', progress: 0.8}, codex = {icon: 'codex', text: '67%', progress: 0.67};
const note = {icon: 'activity', title: 'Server down', text: 'https://a-very-long-address.example.com/x'};
for (const side of ['left', 'right', 'top']) {
    for (const [name, s] of Object.entries({closed: {}, one: {live: [{icon: 'timer', text: '18 min', progress: 0.3}]},
        live: {live: [claude, codex], light: true}, four: {live: [claude, codex, {...claude, icon: 'antigravity', text: '100%'}, {...codex, icon: 'cursor', text: '100%'}]},
        message: {message: 1, note}, drag: {dragging: true, live: [claude, codex]}, hide: {hide: 1}})) {
        const surf = new Cairo.ImageSurface(Cairo.Format.ARGB32, ...windowSize(side));
        const cr = new Cairo.Context(surf);
        draw(cr, {side, ...s});
        cr.$dispose();
        surf.writeToPNG(`${out}/${side}-${name}.png`);
    }
}

(async () => {
    check('opens on click by default', loadConfig().openOn === 'click');
    const automatic = loadConfig();
    check('automatic sizing shrinks on a smaller logical display', automatic.size === 'automatic' &&
        islandScale(automatic, {width: 1024, height: 600}) < islandScale(automatic, {width: 1920, height: 1080}));
    saveConfig({size: 'small', openOn: 'hover', actions: all, theme: 'light'});
    const legacy = loadConfig();
    check('legacy Small keeps its scale in Custom mode', legacy.size === 'custom' && legacy.sizePercent === 83 &&
        islandScale(legacy, {width: 1024, height: 600}) === 1);
    let opened = 0;
    const t = new EdgeTab({onOpen: () => opened++, onSettings() {}});
    check('legacy light theme leaves the default island dark', t.light === false);
    const mood = () => t.face && t.face.mood;
    check('the island starts with an idle face and no tooltip', t.face && (mood() ?? 'idle') === 'idle' && !t.win.has_tooltip);
    t.cheer();
    check('cheer sets the face to happy', mood() === 'happy');
    t.worried = true;
    t._faceStep();
    check('a worried island shows a worried face', mood() === 'worried');
    t.worried = false;
    t._active = GLib.get_monotonic_time() - 601e6;
    t._faceStep();
    check('the face sleeps after ten minutes of inactivity', mood() === 'sleep');
    t._active = GLib.get_monotonic_time();
    await wait(400);
    const a = t._area();
    const pos = () => t.win.get_window().get_origin().slice(1);
    const click = (x, y) => { t.pressAt(x, y, t.x + x, t.y + y); t.release(x, y, t.x + x, t.y + y); };
    check('starts on right edge', pos()[0] === a.x + a.width - W, pos());
    opened = 0; t.enter();
    check('hover mode opens on hover', opened === 1);
    t.leave();
    saveConfig({size: 'small', openOn: 'click', actions: all}); await wait(400);
    opened = 0; t.enter();
    check('click mode ignores hover', opened === 0);
    click(W - 15, CY);
    check('click mode opens on click', opened === 1);
    click(20, 20);
    check('a click beside the island does nothing', opened === 1);
    const drag = (x, y) => {
        const spot = hubSpot(t.side), [gx, gy] = t._hub();
        t.pressAt(...spot, gx, gy);
        t.motionTo(0, 0, x, y);
        t.release(0, 0, x, y);
    };
    t.pressAt(DRAG_X, CY, t.x + DRAG_X, t.y + CY);
    t.motionTo(0, 0, 300, 500); await wait(60);
    check('drag moves window', t.dragging && pos()[0] === 300 - DRAG_X, pos());
    t.release(0, 0, 300, 500); await wait(450);
    check('snaps left, without opening', t.side === 'left' && pos()[0] === a.x && opened === 1, pos());
    check('position saved', loadState().side === 'left');
    saveState({side: 'right', rel: 0.9}); await wait(400);
    check('side from settings applies live', t.side === 'right' && pos()[0] === a.x + a.width - W);
    for (const side of ['right', 'top']) {
        for (const rel of [0, 1]) {
            saveState({side, rel}); await wait(300);
            const centre = side === 'top' ? t.x + CY - a.x : t.y + CY - a.y, room = side === 'top' ? a.width : a.height;
            check(`${side}: island on screen at rel ${rel}`, Math.min(centre, room - centre) >= 80, centre);
        }
    }
    saveState({side: 'top', rel: 0.5}); await wait(400);
    check('top: centred, below the top bar', pos()[1] === a.y && Math.abs(pos()[0] + H / 2 - (a.x + a.width / 2)) <= 1 &&
        t.win.get_window().get_width() === H, pos());
    const [bx] = hubSpot('top');
    drag(a.x + a.width - 100, 600); await wait(450);
    check('drag from top to right', t.side === 'right' && pos()[0] === a.x + a.width - W && Math.abs(pos()[1] + CY - 600) <= 2, pos());
    drag(700, a.y + 60); await wait(450);
    check('drag from right to top', t.side === 'top' && pos()[1] === a.y && Math.abs(pos()[0] + bx - 700) <= 2, pos());
    saveState({side: 'right', rel: 0.5});
    saveConfig({size: 'small', autoHide: true, actions: defaults}); await wait(400);
    t.leave(); await wait(2300);
    check('auto-hides', t.hide === 1);
    t.enter(); await wait(400);
    check('comes back under the pointer', t.hide === 0);
    saveConfig({size: 'small', actions: [{type: 'bogus'}, {type: 'constructor'}, {type: 'lock', color: 'red', icon: 'x'}]}); await wait(300);
    check('bad config is cleaned', t.visible.length === 1);
    saveConfig({size: 'small', actions: Array(9).fill({type: 'url', value: 'x'})}); await wait(300);
    check('at most 6 switched on', t.visible.length === 6);
    saveState({...loadState(), pins: ['cursor', 'bogus']}); await wait(300);
    check('pins are read, unknown ones dropped', t.pins?.join() === 'cursor');
    drag(700, a.y + 60); await wait(450);
    check('dragging keeps the pins', loadState().pins?.join() === 'cursor');
    saveState({side: 'right', rel: 0.5}); await wait(400);
    t.announce({icon: 'zap', title: 'Hi', text: ''}); await wait(600);
    check('message stretches the island', t.message === 1);
    t.announce({icon: 'claude', title: 'Second', text: ''}); await wait(2000);
    check('messages take turns', t.message === 1 && t.note.title === 'Hi' && t._queue.length === 1);
    await wait(2000);
    check('then the next one shows', t.message === 1 && t.note.title === 'Second');
    t.setCovered(true); t.announce({icon: 'zap', title: 'Later', text: ''}); await wait(4600);
    check('waits while the panel is open', t.note.title === 'Second' && t._queue.length === 1);
    t.setCovered(false); await wait(4600);
    check('shows once it closes', t.note.title === 'Later');
    await wait(4000);
    check('message goes away', t.message === 0);
    saveConfig({size: 'large', actions: defaults}); await wait(500);
    check('large size resizes and stays on the edge', t.win.get_window().get_width() === Math.round(W * 1.4) &&
        pos()[0] === a.x + a.width - Math.round(W * 1.4), pos());
    opened = 0; click((W - 15) * 1.4, CY * 1.4);
    check('large size: opens on click', opened === 1);
    t.destroy();
})().catch(e => { logError(e); failed++; }).finally(() => loop.quit());
await loop.runAsync();
print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
