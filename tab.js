import Gdk from 'gi://Gdk?version=3.0';
import Gtk from 'gi://Gtk?version=3.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Cairo from 'cairo';
import {W, H, CY, DRAG_X, draw, edgeMargin, hit, inputRect} from './draw.js';
import {SIZES, loadConfig, loadState, saveState, watch} from './config.js';

const DRAG_THRESHOLD = 6, OPEN_MS = 380, CLOSE_MS = 220, MESSAGE_MS = 3500, SNAP_MS = 260, CLOSE_DELAY = 350, CLICK_CLOSE_DELAY = 2000, HIDE_DELAY = 1500;
const easeOut = t => 1 - (1 - t) ** 3;
// Goes slightly past the end and settles, like a spring.
const spring = t => 1 + 2.1 * (t - 1) ** 3 + 1.1 * (t - 1) ** 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class EdgeTab {
    constructor({run, onSettings}) {
        Object.assign(this, {run, onSettings}, loadState());
        this.config = loadConfig();
        this.open = this.hide = this.near = this.message = 0;
        this.live = this.note = null;
        this.hidden = false;
        this._desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this.expanded = this.pinned = this.dragging = this.inside = false;
        this.hovered = this.press = this.glide = null;
        this.x = this.y = 0;
        this._ticks = {};

        // POPUP = override-redirect: we choose the position, it never takes focus.
        this.win = new Gtk.Window({type: Gtk.WindowType.POPUP, app_paintable: true, title: 'Quick Access'});
        this.win.set_visual(this.win.get_screen().get_rgba_visual());
        this._resize();
        this.win.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.BUTTON_RELEASE_MASK |
            Gdk.EventMask.POINTER_MOTION_MASK | Gdk.EventMask.ENTER_NOTIFY_MASK |
            Gdk.EventMask.LEAVE_NOTIFY_MASK);

        this.win.connect('draw', (_w, cr) => {
            cr.scale(this.k, this.k);
            draw(cr, this, this.visible);
            cr.$dispose();
            return true;
        });
        this.win.connect('enter-notify-event', () => this.enter());
        this.win.connect('leave-notify-event', () => this.leave());
        const coords = ev => [...ev.get_coords().slice(1), ...ev.get_root_coords().slice(1)];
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

        this.place();
        this.win.show_all();
        this._updateInput();
        this._desktop.connect('changed::color-scheme', () => this.win.queue_draw());
        this._monitor = watch(() => this.reload());
        this._scheduleHide();
    }

    get count() {
        return this.visible.length;
    }

    get visible() {
        return this.config.actions.filter(a => a.enabled);
    }

    // What the closed island shows: a list of {icon, text, progress}, or null for the plain icon.
    setLive(live) {
        this.live = live;
        this.win.queue_draw();
    }

    // Stretch the island to show a short message.
    announce(note) {
        this.note = note;
        this._setHidden(false);
        this._stretch(1);
        if (this._messageId)
            GLib.source_remove(this._messageId);
        this._messageId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, MESSAGE_MS, () => {
            this._messageId = 0;
            this._stretch(0);
            this._scheduleHide();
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

    _resize() {
        const [w, h] = [Math.round(W * this.k), Math.round(H * this.k)];
        this.win.set_size_request(w, h);
        this.win.resize(w, h);
    }

    _hit(x, y) {
        return hit(x / this.k, y / this.k, this);
    }

    // Where a card should open.
    get anchor() {
        return {light: this.light, area: this._area(), side: this.side, gap: Math.round(44 * this.k) + 14,
            centerY: this._target(this._area())[1] + CY * this.k};
    }

    get light() {
        const {theme} = this.config;
        return theme === 'system'
            ? this._desktop.get_string('color-scheme') !== 'prefer-dark'
            : theme === 'light';
    }

    // Settings were saved: apply them live.
    reload() {
        const oldCount = this.count, oldSize = this.k;
        this.config = loadConfig();
        const s = loadState();
        if (oldSize !== this.k) {
            this._resize();
            this.place();
        }
        if (!this.dragging && (s.side !== this.side || s.rel !== this.rel || oldCount !== this.count)) {
            Object.assign(this, s);
            this.place();
        }
        this._hover(null);
        this._setHidden(false);
        this._scheduleHide();
        this._updateInput();
        this.win.queue_draw();
        this.onReload?.();
    }

    destroy() {
        this._monitor.cancel();
        this._cancelClose();
        this._stop('open'); this._stop('move'); this._stop('hide'); this._stop('glide'); this._stop('near'); this._stop('message');
        if (this._messageId)
            GLib.source_remove(this._messageId);
        this._messageId = 0;
        if (this._hideId)
            GLib.source_remove(this._hideId);
        this._hideId = 0;
        this.win.destroy();
    }

    // Keyboard shortcut: stays open until used or toggled again.
    toggle() {
        this.pinned = !this.expanded;
        this.setExpanded(this.pinned);
    }

    // --- pointer ---
    enter() {
        this.inside = true;
        this._cancelClose();
        this._setHidden(false);
        // Closing changes the input shape, which can send a false "enter".
        if (!this.dragging && this.config.openOn === 'hover' && GLib.get_monotonic_time() > (this._quietUntil ?? 0))
            this.setExpanded(true);
    }

    leave() {
        this.inside = false;
        this._hover(null);
        if (!this.press)
            this._scheduleClose();
    }

    pressAt(x, y, rx, ry) {
        this._stop('move');
        this.press = {target: this._hit(x, y), rx, ry, dx: rx - this.x, dy: ry - this.y};
    }

    motionTo(x, y, rx, ry) {
        const p = this.press;
        if (p?.target === 'main' && !this.dragging &&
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

    // The highlight glides from one icon to the next.
    _hover(target) {
        if (target === this.hovered)
            return;
        const from = this.glide;
        const gliding = typeof target === 'number' && typeof this.hovered === 'number';
        const near = target === 'main' ? 1 : 0, oldNear = this.near;
        if (near !== oldNear) {
            this._animate('near', 200, t => {
                this.near = oldNear + (near - oldNear) * t;
                this.win.queue_draw();
            }, spring);
        }
        this.hovered = target;
        this._stop('glide');
        this.glide = typeof target === 'number' ? target : null;
        if (gliding) {
            this._animate('glide', 130, t => {
                this.glide = from + (target - from) * t;
                this.win.queue_draw();
            });
        }
        this.win.queue_draw();
    }

    release(x, y, rx, ry) {
        const p = this.press;
        this.press = null;
        if (!p)
            return;
        if (this.dragging) {
            this.dragging = false;
            this._drop(rx);
        } else if (p.target !== null && p.target === this._hit(x, y)) {
            this._click(p.target);
        }
        if (!this.inside)
            this._scheduleClose();
    }

    _click(target) {
        const opening = target === 'main' && !this.expanded;
        const action = this.visible[target];
        this.pinned = false;
        if (!opening)
            this._quietUntil = GLib.get_monotonic_time() + 400000;
        this.setExpanded(opening);
        if (target !== 'main')
            this.run(action);
    }

    // --- open / close ---
    setExpanded(expanded) {
        if (this.expanded === expanded)
            return;
        this.expanded = expanded;
        if (expanded)
            this._setHidden(false);
        else
            this._scheduleHide();
        this._updateInput();
        const from = this.open, to = expanded ? 1 : 0;
        this._animate('open', expanded ? OPEN_MS : CLOSE_MS, t => {
            this.open = from + (to - from) * t;
            this.win.queue_draw();
        }, expanded ? spring : easeOut);
    }

    _scheduleClose() {
        this._cancelClose();
        this._closeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
            this.config.openOn === 'click' ? CLICK_CLOSE_DELAY : CLOSE_DELAY, () => {
            this._closeId = 0;
            if (!this.pinned && !this.inside && !this.press) {
                this.setExpanded(false);
                this._scheduleHide();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelClose() {
        if (this._closeId)
            GLib.source_remove(this._closeId);
        this._closeId = 0;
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
            if (this.config.autoHide && !this.expanded && !this.inside && !this.press && !this._messageId)
                this._setHidden(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    _updateInput() {
        const region = new Cairo.Region();
        region.unionRectangle(this.dragging
            ? {x: 0, y: 0, width: Math.round(W * this.k), height: Math.round(H * this.k)}
            : Object.fromEntries(Object.entries(inputRect(this)).map(([key, v]) => [key, Math.round(v * this.k)])));
        this.win.input_shape_combine_region(region);
    }

    // --- position ---
    _area() {
        const d = Gdk.Display.get_default();
        const m = this._placed
            ? d.get_monitor_at_point(this.x + W * this.k / 2, this.y + CY * this.k)
            : d.get_primary_monitor() ?? d.get_monitor(0);
        return m.get_workarea();
    }

    _target(a) {
        const m = edgeMargin(this.count) * this.k;
        const cy = a.y + m + this.rel * (a.height - 2 * m);
        return [this.side === 'left' ? a.x : a.x + a.width - Math.round(W * this.k), cy - CY * this.k];
    }

    place() {
        if (this.dragging)
            return;
        this._stop('move');
        this._move(...this._target(this._area()));
        this._placed = true;
        if (this.win.get_realized())
            this._updateInput();
    }

    // Snap to whichever side is nearer to the pointer.
    _drop(rx) {
        const a = this._area();
        const oldSide = this.side;
        this.side = rx < a.x + a.width / 2 ? 'left' : 'right';
        const m = edgeMargin(this.count) * this.k;
        this.rel = clamp((this.y + CY * this.k - a.y - m) / (a.height - 2 * m), 0, 1);
        // The tab sits at the other end of the window after a side change.
        if (oldSide !== this.side)
            this._move(this.x + (this.side === 'left' ? 1 : -1) * (2 * DRAG_X - W) * this.k, this.y);
        const [fx, fy] = [this.x, this.y], [tx, ty] = this._target(a);
        this._updateInput();
        saveState({side: this.side, rel: this.rel});
        this._animate('move', SNAP_MS, t => this._move(fx + (tx - fx) * t, fy + (ty - fy) * t));
        this.win.queue_draw();
    }

    _move(x, y) {
        this.x = Math.round(x);
        this.y = Math.round(y);
        this.win.move(this.x, this.y);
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
