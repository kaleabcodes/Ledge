// The window that shows a card. A normal (focusable) window, so that typing
// works and clicking elsewhere closes it.
import Gdk from 'gi://Gdk?version=3.0';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=3.0';
import Pango from 'gi://Pango';
import {CARDS, REFRESH} from './cards.js';
import {paintIcon} from './icons.js';

const CARD_W = 340, MAX_H = 640, SEARCH_FROM = 9;

// ink is white on dark and black on light; paper the reverse.
const css = (paper, ink) => `
.qa-window { background: transparent; }
.qa { background: ${paper}; color: rgb(${ink}); border-radius: 20px; border: 1px solid rgba(${ink},.14); padding: 8px; }
.qa * { color: inherit; background: none; border: none; box-shadow: none; text-shadow: none; outline-color: rgba(${ink},.6); }
.qa .head { padding: 4px 4px 4px 10px; }
.qa .title { font-weight: 600; font-size: 15px; }
.qa .quiet { color: rgba(${ink},.62); font-size: 12px; }
.qa .section { color: rgba(${ink},.62); font-size: 12px; padding: 10px 10px 4px; }
.qa .note { color: rgba(${ink},.62); font-size: 12px; padding: 8px 10px 6px; }
.qa .value { font-feature-settings: "tnum"; }
.qa .stat { font-size: 30px; font-weight: 600; font-feature-settings: "tnum"; }
.qa .brand { padding: 8px 10px 0 6px; font-weight: 600; }
.qa .stats { padding: 6px 10px 4px; }
.qa .row { border-radius: 12px; padding: 2px 4px 2px 10px; min-height: 40px; }
.qa .row.plain { padding-right: 10px; }
.qa .row.hover { background: rgba(${ink},.07); }
.qa button { border-radius: 9px; padding: 0; min-height: 30px; min-width: 30px; color: rgba(${ink},.62); }
.qa button:hover { background: rgba(${ink},.12); color: rgb(${ink}); }
.qa button:disabled { opacity: .35; }
.qa button.main, .qa button.main:hover { background: none; color: rgb(${ink}); }
.qa button.sure, .qa button.sure:hover { background: rgb(${ink}); color: ${paper}; padding: 0 10px; font-weight: 600; }
.qa trough { background: rgba(${ink},.13); border-radius: 3px; min-height: 5px; }
.qa progress { background: rgb(${ink}); border-radius: 3px; min-height: 5px; }
.qa entry, .qa textview { background: rgba(${ink},.07); caret-color: rgb(${ink}); }
.qa entry { border-radius: 10px; min-height: 34px; padding: 0 10px; margin: 2px 4px 4px; }
.qa textview { border-radius: 12px; }
.qa textview text { caret-color: rgb(${ink}); }
.qa .hint { color: rgba(${ink},.55); padding-left: 16px; }
.qa scrollbar slider { background: rgba(${ink},.25); border-radius: 4px; min-width: 4px; }`;

const provider = new Gtk.CssProvider();
let providerAdded = false;
function applyCss(light) {
    provider.load_from_data(new TextEncoder().encode(light ? css('#f6f6f6', '51,51,51') : css('#262626', '232,232,232')));
    if (!providerAdded)
        Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_USER);
    providerAdded = true;
}

const addClass = (w, ...names) => {
    names.forEach(n => w.get_style_context().add_class(n));
    return w;
};
const WRAP = {wrap: true, ellipsize: Pango.EllipsizeMode.NONE, max_width_chars: 40};
const label = (text, cls = null, props = {}) => {
    const l = new Gtk.Label({label: text, xalign: 0, ellipsize: Pango.EllipsizeMode.END, ...props});
    return cls ? addClass(l, cls) : l;
};
// Takes the text colour of its button, so it follows hover and "Sure?".
function iconWidget(name) {
    const area = new Gtk.DrawingArea({width_request: 30, height_request: 30});
    area.connect('draw', (w, cr) => {
        const c = w.get_style_context().get_color(w.get_state_flags());
        paintIcon(cr, name, w.get_allocated_width() / 2, w.get_allocated_height() / 2, 17, [c.red, c.green, c.blue], c.alpha);
        cr.$dispose();
        return false;
    });
    return area;
}

export class Card {
    constructor(action, {light, area, side, centerX, centerY, gap = 58, onClosed}) {
        Object.assign(this, {action, area, side, centerX, centerY, gap, onClosed});
        this.query = '';
        applyCss(light);

        const win = this.win = new Gtk.Window({title: action.name, decorated: false, resizable: false,
            skip_taskbar_hint: true, skip_pager_hint: true, type_hint: Gdk.WindowTypeHint.UTILITY});
        win.set_visual(win.get_screen().get_rgba_visual());
        addClass(win, 'qa-window');
        win.set_keep_above(true);
        win.stick();

        const box = addClass(new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, width_request: CARD_W}), 'qa');
        const head = addClass(new Gtk.Box({spacing: 2}), 'head');
        head.pack_start(label(action.name, 'title'), true, true, 0);
        head.pack_end(this._button({icon: 'x', tip: 'Close', run: () => this.close(), quiet: true}), false, false, 0);
        head.pack_end(this._button({icon: 'refresh-cw', tip: 'Refresh', run: () => this.load(), quiet: true}), false, false, 0);
        box.add(head);
        // GTK3 hides a placeholder while focused, so the hint is a label on top.
        this.search = new Gtk.Entry();
        this.hint = label('Search', 'hint', {halign: Gtk.Align.START});
        this.searchBox = new Gtk.Overlay();
        this.searchBox.add(this.search);
        this.searchBox.add_overlay(this.hint);
        this.searchBox.set_overlay_pass_through(this.hint, true);
        this.searchBox.show_all();
        this.searchBox.hide();
        this.searchBox.no_show_all = true;
        this.search.connect('changed', () => {
            this.query = this.search.text.trim().toLowerCase();
            this.hint.visible = !this.search.text;
            this._filter();
        });
        box.add(this.searchBox);
        this.scroll = new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER,
            propagate_natural_height: true, max_content_height: MAX_H});
        this.body = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        this.scroll.add(this.body);
        box.add(this.scroll);
        this.body.add(label('Loading…', 'note'));
        win.add(box);

        win.connect('size-allocate', () => this._place());
        win.connect('key-press-event', (_w, ev) => {
            if (ev.get_keyval()[1] !== Gdk.KEY_Escape)
                return false;
            if (this.query) // first Esc clears the search
                this.search.text = '';
            else
                this.close();
            return true;
        });
        let focused = false;
        win.connect('focus-in-event', () => { focused = true; return false; });
        win.connect('focus-out-event', () => {
            if (focused)
                this.close();
            return false;
        });
        win.connect('destroy', () => this._cleanup());
        this._place();
        win.show_all();
        win.present_with_time(Gtk.get_current_event_time());
        this.load();
        const every = REFRESH[action.type];
        if (every) {
            this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, every, () => {
                this.load();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    close() {
        this.win?.destroy();
    }

    _cleanup() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this.win = null;
        this.onClosed();
    }

    // Beside the closed tab (below it on top), kept on screen.
    _place() {
        const [w, h] = this.win.get_size();
        const a = this.area;
        const keep = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, hi)));
        const x = this.side === 'top' ? keep(this.centerX - w / 2, a.x + 8, a.x + a.width - w - 8)
            : this.side === 'left' ? a.x + this.gap : a.x + a.width - this.gap - w;
        const y = this.side === 'top' ? a.y + this.gap : keep(this.centerY - h / 2, a.y + 8, a.y + a.height - h - 8);
        if (x !== this._x || y !== this._y) {
            [this._x, this._y] = [x, y];
            this.win.move(x, y);
        }
    }

    async load() {
        const turn = this._turn = (this._turn ?? 0) + 1;
        let data;
        try {
            data = await CARDS[this.action.type](this.action.value);
        } catch (e) {
            data = {note: e.message};
        }
        if (this.win && turn === this._turn) // not closed or reloaded meanwhile
            this._render(data);
    }

    _render(data) {
        this._renders = (this._renders ?? 0) + 1;
        this.body.get_children().forEach(c => c.destroy());
        this.groups = [];
        if (data.onText)
            this._textArea(data);
        for (const block of data.blocks ?? []) {
            const head = addClass(new Gtk.Box({spacing: 4}), 'brand');
            head.add(iconWidget(block.icon));
            head.add(label(block.title));
            this.body.add(head);
            const stats = addClass(new Gtk.Box({homogeneous: true}), 'stats');
            for (const s of block.stats) {
                const b = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
                b.add(label(s.title, 'quiet'));
                b.add(label(s.value, 'stat'));
                b.add(new Gtk.ProgressBar({fraction: Math.max(0, Math.min(1, s.bar)), margin_end: 14, margin_top: 2, margin_bottom: 4}));
                b.add(label(s.sub, 'quiet'));
                stats.add(b);
            }
            this.body.add(stats);
            this.body.add(this._chart(block.chart));
            if (block.note)
                this.body.add(label(block.note, 'note', WRAP));
        }
        for (const s of data.sections ?? []) {
            if (!s.rows.length && !s.empty)
                continue;
            const head = s.title ? label(s.title, 'section') : null;
            if (head)
                this.body.add(head);
            if (!s.rows.length)
                this.body.add(label(s.empty, 'note', WRAP));
            const rows = s.rows.map(r => ({text: `${r.title} ${r.sub ?? ''}`.toLowerCase(), widget: this._row(r)}));
            rows.forEach(r => this.body.add(r.widget));
            this.groups.push({head, rows});
        }
        this.status = label(data.note ?? '', 'note', WRAP);
        this.body.add(this.status);
        this.body.show_all();
        this.status.visible = Boolean(data.note);

        const many = this.groups.reduce((n, g) => n + g.rows.length, 0) >= SEARCH_FROM;
        if (many && !this.searchBox.visible) {
            this.searchBox.show();
            this.search.grab_focus();
        } else if (!many && !this.query) {
            this.searchBox.hide();
        }
        this._filter();
    }

    _filter() {
        for (const g of this.groups ?? []) {
            let any = false;
            for (const r of g.rows) {
                r.widget.visible = r.text.includes(this.query);
                any ||= r.widget.visible;
            }
            if (g.head)
                g.head.visible = any || !g.rows.length;
        }
    }

    _textArea(data) {
        const view = new Gtk.TextView({wrap_mode: Gtk.WrapMode.WORD_CHAR, height_request: 220, margin: 4,
            left_margin: 12, right_margin: 12, top_margin: 10, bottom_margin: 10});
        view.buffer.text = data.text;
        view.buffer.connect('changed', () => {
            try {
                data.onText(view.buffer.text);
            } catch (e) {
                this._error(e);
            }
        });
        this.body.add(view);
        view.grab_focus();
    }

    // One bar per day; the last one (today) is solid.
    _chart(points) {
        const area = new Gtk.DrawingArea({height_request: 100, margin_start: 10, margin_end: 10, margin_top: 8});
        area.connect('draw', (w, cr) => {
            const c = w.get_style_context().get_color(w.get_state_flags());
            const width = w.get_allocated_width(), h = w.get_allocated_height();
            const max = Math.max(1, ...points.map(p => p.value)), gap = 8;
            const bw = (width - gap * (points.length - 1)) / points.length, room = h - 40;
            cr.selectFontFace('Ubuntu Sans', 0, 0);
            cr.setFontSize(11);
            points.forEach((p, i) => {
                const x = i * (bw + gap), today = i === points.length - 1;
                const bh = Math.max(4, room * p.value / max), y = 18 + room - bh, r = Math.min(6, bh / 2);
                cr.newSubPath();
                cr.arc(x + bw - r, y + r, r, -Math.PI / 2, 0);
                cr.arc(x + bw - r, y + bh - r, r, 0, Math.PI / 2);
                cr.arc(x + r, y + bh - r, r, Math.PI / 2, Math.PI);
                cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
                cr.closePath();
                cr.setSourceRGBA(c.red, c.green, c.blue, today ? 1 : 0.28);
                cr.fill();
                const put = (str, ty, alpha) => {
                    const e = cr.textExtents(str);
                    cr.setSourceRGBA(c.red, c.green, c.blue, alpha);
                    cr.moveTo(x + (bw - e.xAdvance) / 2, ty);
                    cr.showText(str);
                };
                put(p.text, y - 5, today ? 1 : 0.62);
                put(p.label, h - 4, today ? 1 : 0.62);
            });
            cr.$dispose();
            return false;
        });
        return area;
    }

    _error(e) {
        if (!this.win)
            return;
        this.status.label = e.message;
        this.status.show();
    }

    async _do(run, reload = true) {
        try {
            await run();
            if (reload && this.win)
                await this.load();
        } catch (e) {
            this._error(e);
        }
    }

    _button({icon, tip, run, confirm, quiet}) {
        const b = new Gtk.Button({tooltip_text: tip, valign: Gtk.Align.CENTER, relief: Gtk.ReliefStyle.NONE});
        b.add(iconWidget(icon));
        // Row buttons are replaced on every render; header ones (quiet) live as long as the window.
        const born = this._renders;
        let sure = false;
        b.connect('clicked', () => {
            if (confirm && !sure) { // second click does it
                sure = true;
                b.remove(b.get_child());
                b.label = `${tip}?`;
                addClass(b, 'sure');
                return;
            }
            b.sensitive = false;
            this._do(run, !quiet).finally(() => {
                if (this.win && (quiet || born === this._renders))
                    b.sensitive = true;
            });
        });
        return b;
    }

    _row(r) {
        const text = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 1, valign: Gtk.Align.CENTER});
        const top = new Gtk.Box({spacing: 8});
        top.pack_start(label(r.title, r.big ? 'stat' : null, r.wrap ? WRAP : {}), true, true, 0);
        if (r.value)
            top.pack_end(label(r.value, 'value'), false, false, 0);
        text.add(top);
        if (r.sub)
            text.add(label(r.sub, 'quiet'));
        if (r.bar !== undefined)
            text.add(new Gtk.ProgressBar({fraction: Math.max(0, Math.min(1, r.bar)), margin_top: 4, margin_bottom: 4}));

        const row = addClass(new Gtk.Box({spacing: 2}), 'row');
        if (r.run) {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE}), 'main');
            b.add(text);
            b.connect('clicked', () => this._do(r.run, r.stay));
            row.pack_start(b, true, true, 0);
        } else {
            row.pack_start(text, true, true, 0);
        }
        if (!r.buttons?.length)
            addClass(row, 'plain');
        (r.buttons ?? []).forEach(b => row.pack_start(this._button(b), false, false, 0));
        if (!r.run && !r.buttons?.length)
            return row;
        // Only rows you can act on light up.
        const events = new Gtk.EventBox({above_child: false});
        events.add(row);
        events.add_events(Gdk.EventMask.ENTER_NOTIFY_MASK | Gdk.EventMask.LEAVE_NOTIFY_MASK);
        const ctx = row.get_style_context();
        events.connect('enter-notify-event', () => { ctx.add_class('hover'); return false; });
        events.connect('leave-notify-event', (w, ev) => {
            // Moving onto a button inside the row is not leaving it.
            const [, x, y] = ev.get_coords();
            const a = w.get_allocation();
            if (x < 0 || y < 0 || x >= a.width || y >= a.height)
                ctx.remove_class('hover');
            return false;
        });
        return events;
    }
}
