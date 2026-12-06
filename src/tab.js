import Gdk from 'gi://Gdk?version=3.0';
import Gtk from 'gi://Gtk?version=3.0';
import GLib from 'gi://GLib';
import Cairo from 'cairo';
import {currentTheme, draw, edgeMargin, hubSpot, inputRect, liveItemAt, windowSize} from './draw.js';
import {SIZES, loadConfig, loadState, saveState, watch} from './config.js';
import {colorScheme} from './desktop.js';
import {LAYER, moveTo, prepare, rootCoords} from './place.js';

const DRAG_THRESHOLD = 6, MESSAGE_MS = 3500, SNAP_MS = 260, HIDE_DELAY = 1500;
const easeOut = t => 1 - (1 - t) ** 3;
// Goes slightly past the end and settles, like a spring.
const spring = t => 1 + 2.1 * (t - 1) ** 3 + 1.1 * (t - 1) ** 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class EdgeTab {
    // onOpen: show or hide the panel.
    constructor({onOpen, onSettings}) {
        Object.assign(this, {onOpen, onSettings}, loadState());
        this.config = loadConfig();
        this.hide = this.near = this.message = 0;
        this.live = this.note = null;
        this._queue = []; // messages waiting for the island
        this.hidden = false;
        this._scheme = colorScheme(() => this.win?.queue_draw());
        this.dragging = this.inside = false;
        this.press = null;
        this.hovered = false;
        this.x = this.y = 0;
        this._ticks = {};

        // On X11, POPUP = override-redirect: we choose the position, it never takes focus.
        // A layer surface has to start as a normal window.
        this.win = new Gtk.Window({type: LAYER ? Gtk.WindowType.TOPLEVEL : Gtk.WindowType.POPUP,
            app_paintable: true, title: 'Ledge', decorated: false});
        prepare(this.win);
        this.win.set_visual(this.win.get_screen().get_rgba_visual());
        this._resize();
        this.win.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.BUTTON_RELEASE_MASK |
            Gdk.EventMask.POINTER_MOTION_MASK | Gdk.EventMask.ENTER_NOTIFY_MASK |
            Gdk.EventMask.LEAVE_NOTIFY_MASK);

        this.win.connect('draw', (_w, cr) => {
            cr.scale(this.k, this.k);
            draw(cr, this);
            cr.$dispose();
            return true;
        });
        this.win.connect('enter-notify-event', () => this.enter());
        this.win.connect('leave-notify-event', () => this.leave());
        const coords = ev => rootCoords(ev, this.x, this.y);
        this.win.connect('button-press-event', (_w, ev) => {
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
        this.win.connect('button-release-event', (_w, ev) => {
            if (ev.get_button()[1] === 1)
                this.release(...coords(ev));
            return true;
        });
        for (const s of ['monitors-changed', 'size-changed'])
            this.win.get_screen().connect(s, () => this.place());

        // X11 does not tell when the work area changes. At login the app can start before
        // GNOME's top bar has reserved its space.
        this._areaId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
            if (!Gdk.Display.get_default().get_n_monitors())
                return GLib.SOURCE_CONTINUE; // none for a moment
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
    }

    get visible() {
        return this.config.actions.filter(a => a.enabled);
    }

    // What the closed island shows: up to four {icon, text, progress}, or null for the plain icon.
    setLive(live) {
        this.live = live;
        this._updateInput(); // more items make it longer
        this.win.queue_draw();
    }

    // Stretch the island to show a short message: {icon, title, text, ms, kind}. Messages take
    // turns, and wait while the panel covers the island. A message with a kind replaces older
    // ones of that kind: skipping ten songs shows only the song playing now.
    announce(note) {
        if (note.kind) {
            this._queue = this._queue.filter(n => n.kind !== note.kind);
            if (this._showing && this.note?.kind === note.kind) {
                this.note = note;
                this.win.queue_draw();
                this._hold(); // the new one gets its full time
                return;
            }
        }
        this._queue.push(note);
        this._next();
    }

    _next() {
        if (this._messageId || this.covered || !this._queue.length)
            return;
        this.note = this._queue.shift();
        this._setHidden(false);
        this._stretch(1);
        this._hold();
    }

    // Shows this.note for its time, then shrinks back and moves on.
    _hold() {
        if (this._messageId)
            GLib.source_remove(this._messageId);
        this._showing = true;
        this._messageId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.note.ms ?? MESSAGE_MS, () => {
            this._showing = false;
            this._stretch(0);
            // The next one comes after this one has shrunk back.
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

    // Size setting: everything is drawn and measured at 1x, then scaled.
    get k() {
        return SIZES[this.config.size];
    }

    _winSize() {
        return windowSize(this.side).map(v => Math.round(v * this.k));
    }

    // Screen position of the circle while dragging.
    _hub() {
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

    // Hidden while the panel takes its place.
    setCovered(covered) {
        this.inside = false;
        this._hover(false);
        this.covered = covered;
        this.win.visible = !covered;
        if (!covered) {
            this._next();
            this._quietUntil = GLib.get_monotonic_time() + 500000; // hover mode: do not reopen at once
            moveTo(this.win, this.x, this.y);
            this._updateInput();
            this._scheduleHide();
        }
    }

    // Where a card should open.
    get anchor() {
        const area = this._area(), [x, y] = this._target(area), [w, h] = this._winSize();
        return {light: this.light, area, side: this.side, gap: Math.round(44 * this.k) + 14,
            centerX: x + w / 2, centerY: y + h / 2};
    }

    // Light means dark text: on a light colour theme too.
    get light() {
        const colors = currentTheme();
        if (colors)
            return colors.ink < 0.5;
        const {theme} = this.config;
        return theme === 'system'
            ? !this._scheme.dark()
            : theme === 'light';
    }

    // Settings were saved: apply them live.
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
        this._stop('move'); this._stop('hide'); this._stop('near'); this._stop('message');
        if (this._messageId)
            GLib.source_remove(this._messageId);
        this._messageId = 0;
        if (this._hideId)
            GLib.source_remove(this._hideId);
        this._hideId = 0;
        this.win.destroy();
    }

    // --- pointer ---
    enter() {
        this.inside = true;
        this._setHidden(false);
        // Coming back changes the input shape, which can send a false "enter".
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
        if (this.dragging) {
            this._move(rx - p.dx, ry - p.dy);
            this.win.queue_draw();
            return;
        }
        this._hover(this._hit(x, y));
    }

    // The island comes out a little under the pointer.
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
            // A click on a live item opens that item, if it has its own view.
            const i = this.hidden ? -1 : liveItemAt(this, p.x / this.k, p.y / this.k);
            this.onOpen(this.live?.[i] ?? null);
        }
        if (!this.inside)
            this._scheduleHide();
    }

    // Auto-hide: slide to a thin strip when idle.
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

    _updateInput() {
        const region = new Cairo.Region();
        region.unionRectangle(this.dragging
            ? {x: 0, y: 0, width: this._winSize()[0], height: this._winSize()[1]}
            : Object.fromEntries(Object.entries(inputRect(this)).map(([key, v]) => [key, Math.round(v * this.k)])));
        this.win.input_shape_combine_region(region);
    }

    // --- position ---
    _area() {
        const d = Gdk.Display.get_default();
        const m = this._placed
            ? d.get_monitor_at_point(...this._hub().map(Math.round))
            : d.get_primary_monitor() ?? d.get_monitor(0);
        return m.get_workarea();
    }

    _target(a) {
        const m = edgeMargin(this.side) * this.k;
        const [w, h] = this._winSize();
        if (this.side === 'top') // the work area starts below GNOME's top bar
            return [a.x + m + this.rel * (a.width - 2 * m) - w / 2, a.y];
        return [this.side === 'left' ? a.x : a.x + a.width - w, a.y + m + this.rel * (a.height - 2 * m) - h / 2];
    }

    place() {
        if (this.dragging)
            return;
        this._stop('move');
        this._resize();
        this._lastArea = this._area();
        this._move(...this._target(this._lastArea));
        this._placed = true;
        if (this.win.get_realized())
            this._updateInput();
    }

    // Snap to the nearest of the left, right and top edges.
    _drop(rx, ry) {
        const a = this._area();
        const [hx, hy] = this._hub();
        const distance = {left: rx - a.x, right: a.x + a.width - rx, top: ry - a.y};
        this.side = Object.keys(distance).reduce((best, s) => distance[s] < distance[best] ? s : best);
        const m = edgeMargin(this.side) * this.k;
        this.rel = this.side === 'top'
            ? clamp((hx - a.x - m) / (a.width - 2 * m), 0, 1)
            : clamp((hy - a.y - m) / (a.height - 2 * m), 0, 1);
        // The window may have another shape now: keep the circle where it was dropped.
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

    // --- helpers ---
    _animate(key, ms, step, ease = easeOut) {
        this._stop(key);
        if (!Gtk.Settings.get_default().gtk_enable_animations) {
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
