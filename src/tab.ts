import Gdk from 'gi://Gdk?version=3.0';
import Gtk from 'gi://Gtk?version=3.0';
import GLib from 'gi://GLib';
import Cairo from 'cairo';
import {currentTheme, draw, edgeMargin, hubSpot, inputRect, liveItemAt, toWindow, W, CY, windowSize} from './draw.js';
import type {Face} from './draw.js';
import type Gio from 'gi://Gio';
import {islandScale, loadConfig, loadState, saveState, watch} from './config.js';
import type {Config, LiveItem, Note} from './config.js';
import {LAYER, shapeToPaint, followCompositor, gdkEvent, moveTo, prepare, rootCoords} from './place.js';

const DRAG_THRESHOLD = 6, MESSAGE_MS = 3500, SNAP_MS = 260, HIDE_DELAY = 1500;
const easeOut = t => 1 - (1 - t) ** 3;
const spring = t => 1 + 2.1 * (t - 1) ** 3 + 1.1 * (t - 1) ** 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class EdgeTab {
    declare onOpen: (item?: LiveItem | null) => void;
    declare onSettings: () => void;
    declare onReload?: () => void;
    declare config: Config;
    declare side: string;
    declare rel: number;
    declare pins: string[] | null;
    declare hide: number;
    declare near: number;
    declare message: number;
    declare live: LiveItem[] | null;
    declare note: Note | null;
    declare _queue: Note[];
    declare hidden: boolean;
    declare covered: boolean;
    declare dragging: boolean;
    declare inside: boolean;
    declare hovered: boolean;
    declare press: {on: boolean, x: number, y: number, rx: number, ry: number, dx: number, dy: number} | null;
    declare x: number;
    declare y: number;
    declare win: Gtk.Window;
    declare _ticks: Record<string, number>;
    declare _areaId: number;
    declare _hideId: number;
    declare _messageId: number;
    declare _monitor: Gio.FileMonitor;
    declare _lastArea: Gdk.Rectangle;
    declare _placed: boolean;
    declare _quietUntil: number;
    declare _showing: boolean;
    declare _face: Face;
    declare _faceId: number;
    declare _eyesId: number;
    declare _pointer: string;
    declare _nextBlink: number;
    declare _active: number;
    declare worried: boolean;

    constructor({onOpen, onSettings}) {
        Object.assign(this, {onOpen, onSettings}, loadState());
        this.config = loadConfig();
        this.hide = this.near = this.message = 0;
        this.live = this.note = null;
        this._queue = [];
        this.hidden = false;
        this.dragging = this.inside = false;
        this.press = null;
        this.hovered = false;
        this.x = this.y = 0;
        this._ticks = {};
        this._face = {};
        this.worried = false;
        this._active = this._nextBlink = GLib.get_monotonic_time();

        this.win = new Gtk.Window({type: LAYER ? Gtk.WindowType.TOPLEVEL : Gtk.WindowType.POPUP,
            app_paintable: true, title: 'Ledge', decorated: false});
        prepare(this.win);
        this.win.set_visual(this.win.get_screen().get_rgba_visual());
        this._resize();
        this.win.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.BUTTON_RELEASE_MASK |
            Gdk.EventMask.POINTER_MOTION_MASK | Gdk.EventMask.ENTER_NOTIFY_MASK |
            Gdk.EventMask.LEAVE_NOTIFY_MASK);

        followCompositor(this.win);
        this.win.connect('draw', (_w, cr) => {
            shapeToPaint(this.win, c => {
                c.scale(this.k, this.k);
                draw(c, this);
            }, () => this._inputRegion());
            cr.scale(this.k, this.k);
            draw(cr, this);
            cr.$dispose();
            return true;
        });
        this.win.connect('enter-notify-event', () => this.enter());
        this.win.connect('leave-notify-event', () => this.leave());
        const coords = ev => rootCoords(ev, this.x, this.y);
        this.win.connect('button-press-event', (_w, e) => {
            const ev = gdkEvent(e);
            if (ev.get_event_type() === Gdk.EventType.BUTTON_PRESS && ev.get_button()[1] === 1)
                this.pressAt(...coords(ev));
            else if (ev.get_event_type() === Gdk.EventType.BUTTON_PRESS && ev.get_button()[1] === 3)
                this.onSettings();
            return true;
        });
        this.win.connect('motion-notify-event', (_w, ev) => {
            this.motionTo(...coords(ev));
            return true;
        });
        this.win.connect('button-release-event', (_w, e) => {
            const ev = gdkEvent(e);
            if (ev.get_button()[1] === 1)
                this.release(...coords(ev));
            return true;
        });
        for (const s of ['monitors-changed', 'size-changed'] as const)
            this.win.get_screen().connect(s, () => this.place());

        this._areaId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
            if (!Gdk.Display.get_default()!.get_n_monitors())
                return GLib.SOURCE_CONTINUE;
            const a = this._area(), old = this._lastArea;
            if (a.x !== old.x || a.y !== old.y || a.width !== old.width || a.height !== old.height)
                this.place();
            return GLib.SOURCE_CONTINUE;
        });

        this.place();
        this.win.show_all();
        this._updateInput();
        this._monitor = watch(() => this.reload());
        this._scheduleHide();
        this._faceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._faceStep();
            return GLib.SOURCE_CONTINUE;
        });
        this._eyesId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            this._followPointer();
            return GLib.SOURCE_CONTINUE;
        });
    }

    get face(): Face | false {
        return this.config.face === false ? false : this._face;
    }

    get _faceShown() {
        return this.config.face !== false && !this.live && !this.covered && !this.dragging && !this._showing && this.hide < 1;
    }

    _faceStep() {
        if (!this._faceShown)
            return;
        const now = GLib.get_monotonic_time(), f = this._face, moving = Gtk.Settings.get_default()!.gtk_enable_animations;
        const mood = this.hovered ? 'hover' : now - this._active > 600e6 ? 'sleep' : this.worried ? 'worried' : f.mood === 'happy' ? 'happy' : 'idle';
        if (mood !== f.mood) {
            f.mood = mood;
            this.win.queue_draw();
        }
        if (mood === 'sleep' && moving) {
            f.z = ((f.z ?? 0) + 0.12) % 1;
            this.win.queue_draw();
        } else if (moving && mood !== 'happy' && now >= this._nextBlink) {
            const twice = Math.random() < 0.25;
            this._nextBlink = now + (2 + Math.random() * 3.5) * 1e6;
            const shut = t => t < 0.3 ? t / 0.3 : t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
            this._animate('blink', twice ? 700 : 340, t => {
                f.blink = twice ? shut(t < 0.5 ? t * 2 : (t - 0.5) * 2) : shut(t);
                this.win.queue_draw();
            }, t => t);
        }
    }

    cheer() {
        if (this.config.face === false)
            return;
        const f = this._face;
        f.mood = 'happy';
        this._active = GLib.get_monotonic_time();
        this._animate('bounce', 700, t => {
            f.bounce = 4 * Math.sin(Math.PI * t) * (1 - t * 0.3);
            this.win.queue_draw();
        }, t => t);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1800, () => {
            if (f.mood === 'happy')
                f.mood = 'idle';
            f.bounce = 0;
            this.win.queue_draw();
            return GLib.SOURCE_REMOVE;
        });
    }

    _followPointer() {
        const f = this._face;
        if (!this._faceShown || f.mood === 'sleep')
            return;
        const pointer = Gdk.Display.get_default()?.get_default_seat()?.get_pointer();
        if (!pointer)
            return;
        const [, px, py] = pointer.get_position();
        const key = `${px},${py}`;
        if (key !== this._pointer) {
            if (this._pointer)
                this._active = GLib.get_monotonic_time();
            this._pointer = key;
        }
        const depth = this.side === 'top' ? 40 : 44;
        const [ex, ey] = toWindow(this.side, W - depth / 2, CY);
        const dx = px - (this.x + ex * this.k), dy = py - (this.y + ey * this.k);
        const reach = Math.max(1, Math.hypot(dx, dy));
        const pull = Math.min(1, reach / 160);
        const tx = dx / reach * pull, ty = dy / reach * pull;
        const nx = (f.lookX ?? 0) + (tx - (f.lookX ?? 0)) * 0.35, ny = (f.lookY ?? 0) + (ty - (f.lookY ?? 0)) * 0.35;
        if (Math.abs(nx - (f.lookX ?? 0)) < 0.01 && Math.abs(ny - (f.lookY ?? 0)) < 0.01)
            return;
        f.lookX = nx;
        f.lookY = ny;
        this.win.queue_draw();
    }


    get visible() {
        return this.config.actions.filter(a => a.enabled);
    }

    setLive(live) {
        this.live = live;
        this._updateInput();
        this.win.queue_draw();
    }

    announce(note) {
        if (note.kind) {
            this._queue = this._queue.filter(n => n.kind !== note.kind);
            if (this._showing && this.note?.kind === note.kind) {
                this.note = note;
                this.win.queue_draw();
                this._hold();
                return;
            }
        }
        this._queue.push(note);
        this._next();
    }

    _next() {
        if (this._messageId || this.covered || !this._queue.length)
            return;
        this.note = this._queue.shift()!;
        this._setHidden(false);
        this._stretch(1);
        this._hold();
    }

    _hold() {
        if (this._messageId)
            GLib.source_remove(this._messageId);
        this._showing = true;
        this._messageId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.note?.ms ?? MESSAGE_MS, () => {
            this._showing = false;
            this._stretch(0);
            this._messageId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
                this._messageId = 0;
                this._scheduleHide();
                this._next();
                return GLib.SOURCE_REMOVE;
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    _stretch(to) {
        const from = this.message;
        this._animate('message', to ? 420 : 240, t => {
            this.message = from + (to - from) * t;
            this.win.queue_draw();
        }, to ? spring : easeOut);
    }

    get k() {
        return islandScale(this.config, this._lastArea);
    }

    _winSize() {
        return windowSize(this.side).map(v => Math.round(v * this.k));
    }

    _hub(): [number, number] {
        const [x, y] = hubSpot(this.side);
        return [this.x + x * this.k, this.y + y * this.k];
    }

    _resize() {
        const [w, h] = this._winSize();
        this.win.set_size_request(w, h);
        this.win.resize(w, h);
    }

    _hit(x, y) {
        const r = inputRect(this);
        x = x / this.k - r.x;
        y = y / this.k - r.y;
        return x >= 0 && y >= 0 && x <= r.width && y <= r.height;
    }

    setCovered(covered) {
        this.inside = false;
        this._hover(false);
        this.covered = covered;
        this.win.visible = !covered;
        if (!covered) {
            this._next();
            this._quietUntil = GLib.get_monotonic_time() + 500000;
            moveTo(this.win, this.x, this.y);
            this._updateInput();
            this._scheduleHide();
        }
    }

    get anchor() {
        const area = this._area(), [x, y] = this._target(area), [w, h] = this._winSize();
        return {light: this.light, area, side: this.side, gap: Math.round(44 * this.k) + 14,
            centerX: x + w / 2, centerY: y + h / 2};
    }

    get light() {
        const colors = currentTheme();
        return colors ? colors.ink < 0.5 : false;
    }

    reload() {
        const oldSize = this.k;
        this.config = loadConfig();
        const s = loadState();
        this.pins = s.pins;
        if (!this.dragging && (s.side !== this.side || s.rel !== this.rel || oldSize !== this.k)) {
            Object.assign(this, s);
            this.place();
        }
        this._hover(false);
        this._setHidden(false);
        this._scheduleHide();
        this._updateInput();
        this.onReload?.();
        this.win.queue_draw();
    }

    destroy() {
        this._monitor.cancel();
        GLib.source_remove(this._areaId);
        GLib.source_remove(this._faceId);
        GLib.source_remove(this._eyesId);
        this._stop('blink'); this._stop('bounce');
        this._stop('move'); this._stop('hide'); this._stop('near'); this._stop('message');
        if (this._messageId)
            GLib.source_remove(this._messageId);
        this._messageId = 0;
        if (this._hideId)
            GLib.source_remove(this._hideId);
        this._hideId = 0;
        this.win.destroy();
    }

    enter() {
        this.inside = true;
        this._active = GLib.get_monotonic_time();
        this._setHidden(false);
        if (!this.dragging && this.config.openOn === 'hover' && GLib.get_monotonic_time() > (this._quietUntil ?? 0))
            this.onOpen();
    }

    leave() {
        this.inside = false;
        this._hover(false);
        this._scheduleHide();
    }

    pressAt(x, y, rx, ry) {
        this._stop('move');
        this.press = {on: this._hit(x, y), x, y, rx, ry, dx: rx - this.x, dy: ry - this.y};
    }

    motionTo(x, y, rx, ry) {
        const p = this.press;
        if (p?.on && !this.dragging &&
            Math.hypot(rx - p.rx, ry - p.ry) > DRAG_THRESHOLD) {
            this.dragging = true;
            this._updateInput();
        }
        if (this.dragging && p) {
            this._move(rx - p.dx, ry - p.dy);
            this.win.queue_draw();
            return;
        }
        this._hover(this._hit(x, y));
        if (this._faceShown)
            this._active = GLib.get_monotonic_time();
    }

    _hover(on) {
        if (on === this.hovered)
            return;
        this.hovered = on;
        const from = this.near, to = on ? 1 : 0;
        this._animate('near', 200, t => {
            this.near = from + (to - from) * t;
            this.win.queue_draw();
        }, spring);
    }

    release(x, y, rx, ry) {
        const p = this.press;
        this.press = null;
        if (!p)
            return;
        if (this.dragging) {
            this.dragging = false;
            this._drop(rx, ry);
        } else if (p.on && this._hit(x, y)) {
            const i = this.hidden ? -1 : liveItemAt(this, p.x / this.k, p.y / this.k);
            this.onOpen(this.live?.[i] ?? null);
        }
        if (!this.inside)
            this._scheduleHide();
    }

    _setHidden(hidden) {
        if (this.hidden === hidden)
            return;
        this.hidden = hidden;
        this._updateInput();
        const from = this.hide, to = hidden ? 1 : 0;
        this._animate('hide', 180, t => {
            this.hide = from + (to - from) * t;
            this.win.queue_draw();
        });
    }

    _scheduleHide() {
        if (this._hideId)
            GLib.source_remove(this._hideId);
        this._hideId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HIDE_DELAY, () => {
            this._hideId = 0;
            if (this.config.autoHide && !this.inside && !this.press && !this._messageId)
                this._setHidden(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    _inputRegion() {
        const region = new Cairo.Region(), r = inputRect(this), k = v => Math.round(v * this.k);
        region.unionRectangle(this.dragging
            ? {x: 0, y: 0, width: this._winSize()[0], height: this._winSize()[1]}
            : {x: k(r.x), y: k(r.y), width: k(r.width), height: k(r.height)});
        return region;
    }

    _updateInput() {
        this.win.input_shape_combine_region(this._inputRegion());
        this.win.queue_draw();
    }

    _area() {
        const d = Gdk.Display.get_default()!, [hx, hy] = this._hub();
        const m = this._placed
            ? d.get_monitor_at_point(Math.round(hx), Math.round(hy))
            : d.get_primary_monitor() ?? d.get_monitor(0)!;
        return m.get_workarea();
    }

    _target(a): [number, number] {
        const m = edgeMargin(this.side) * this.k;
        const [w, h] = this._winSize();
        if (this.side === 'top')
            return [a.x + m + this.rel * (a.width - 2 * m) - w / 2, a.y];
        return [this.side === 'left' ? a.x : a.x + a.width - w, a.y + m + this.rel * (a.height - 2 * m) - h / 2];
    }

    place() {
        if (this.dragging)
            return;
        this._stop('move');
        this._lastArea = this._area();
        this._resize();
        this._move(...this._target(this._lastArea));
        this._placed = true;
        if (this.win.get_realized())
            this._updateInput();
    }

    _drop(rx, ry) {
        const a = this._area();
        const [hx, hy] = this._hub();
        const distance = {left: rx - a.x, right: a.x + a.width - rx, top: ry - a.y};
        this.side = Object.keys(distance).reduce((best, s) => distance[s] < distance[best] ? s : best);
        this._lastArea = a;
        const m = edgeMargin(this.side) * this.k;
        this.rel = this.side === 'top'
            ? clamp((hx - a.x - m) / (a.width - 2 * m), 0, 1)
            : clamp((hy - a.y - m) / (a.height - 2 * m), 0, 1);
        this._resize();
        const [x, y] = hubSpot(this.side);
        this._move(hx - x * this.k, hy - y * this.k);
        const [fx, fy] = [this.x, this.y], [tx, ty] = this._target(a);
        this._updateInput();
        saveState({...loadState(), side: this.side, rel: this.rel});
        this._animate('move', SNAP_MS, t => this._move(fx + (tx - fx) * t, fy + (ty - fy) * t));
        this.win.queue_draw();
    }

    _move(x, y) {
        this.x = Math.round(x);
        this.y = Math.round(y);
        moveTo(this.win, this.x, this.y);
    }

    _animate(key, ms, step, ease = easeOut) {
        this._stop(key);
        if (!Gtk.Settings.get_default()!.gtk_enable_animations) {
            step(1);
            return;
        }
        const start = GLib.get_monotonic_time();
        this._ticks[key] = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            const t = Math.min(1, (GLib.get_monotonic_time() - start) / 1000 / ms);
            step(t < 1 ? ease(t) : 1);
            if (t < 1)
                return GLib.SOURCE_CONTINUE;
            this._ticks[key] = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    _stop(key) {
        if (this._ticks[key])
            GLib.source_remove(this._ticks[key]);
        this._ticks[key] = 0;
    }
}
