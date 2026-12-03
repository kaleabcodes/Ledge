import Gdk from 'gi://Gdk?version=3.0';
import Gtk from 'gi://Gtk?version=3.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Cairo from 'cairo';
import {draw, edgeMargin, hit, hubSpot, inputRect, windowSize} from './draw.js';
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

    _winSize() {
        return windowSize(this.side).map(v => Math.round(v * this.k));
    }

    // Screen position of the X.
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
        return hit(x / this.k, y / this.k, this);
    }

    // Where a card should open.
    get anchor() {
        const area = this._area(), [x, y] = this._target(area), [w, h] = this._winSize();
        return {light: this.light, area, side: this.side, gap: Math.round(44 * this.k) + 14,
            centerX: x + w / 2, centerY: y + h / 2};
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
        if (!this.dragging && (s.side !== this.side || s.rel !== this.rel || oldCount !== this.count || oldSize !== this.k)) {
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
            this._drop(rx, ry);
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
        const m = edgeMargin(this.count) * this.k;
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
        this._move(...this._target(this._area()));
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
        const m = edgeMargin(this.count) * this.k;
        this.rel = this.side === 'top'
            ? clamp((hx - a.x - m) / (a.width - 2 * m), 0, 1)
            : clamp((hy - a.y - m) / (a.height - 2 * m), 0, 1);
        // The window may have another shape now: keep the X where it was dropped.
        this._resize();
        const [x, y] = hubSpot(this.side);
        this._move(hx - x * this.k, hy - y * this.k);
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
