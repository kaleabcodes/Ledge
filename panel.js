// The panel that the island grows into, on any edge: tabs with names, one view at a time, quick
// actions below. It is as tall as the view needs.
// A normal (focusable) window, so typing and clicking away work.
import Gdk from 'gi://Gdk?version=3.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=3.0';
import Pango from 'gi://Pango';
import Cairo from 'cairo';
import {addClass, applyCss, Card, iconWidget, label, rowText} from './card.js';
import {baseName, pathOf, searchText, titleOf} from './clipboard.js';
import {CARDS} from './cards.js';
import {MAX_PINS} from './config.js';
import {drawPanel, PANEL_SHOULDER} from './draw.js';
import {notify, openUri} from './actions.js';

const WIDTH = 470, SHADOW = 20, SIDE_SHADOW = 34, MARGIN = 14, VIEW_H = 340, HEIGHT = 540;
const spring = t => 1 + 1.9 * (t - 1) ** 3 + 0.9 * (t - 1) ** 2;
const easeOut = t => 1 - (1 - t) ** 3;
const FILTERS = [['all', null, 'All'], ['text', 'type', 'Text'], ['link', 'link', 'Links'],
    ['image', 'image', 'Images'], ['files', 'files', 'Files'], ['color', 'palette', 'Colors']];
const KIND_ICON = {text: 'type', link: 'link', image: 'image', files: 'files', color: 'palette'};

function ago(time) {
    const min = Math.floor((Date.now() - time) / 60000);
    return min < 1 ? 'just now' : min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
}

const isCard = a => Object.hasOwn(CARDS, a.type);
const vbox = (spacing = 0) => new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing});
let lastView = null; // type of the tab that was open

export class Panel {
    // actions: what is switched on. aiRows(): the AI tools in use. pinned(): ids of those on the
    // closed island. items: how many live items that island shows.
    constructor({area, side, centerX, centerY, scale, light, actions, aiRows, usageState = () => 'ready', openProjects, pinned, togglePin, items, history, clipboardOn, run, onSettings, onClosed}) {
        Object.assign(this, {side, scale, light, actions, aiRows, usageState, openProjects, pinned, togglePin, history, clipboardOn, run, onSettings, onClosed});
        this.info = actions.filter(isCard);
        this.tabs = [...this.info.map(a => ({id: a.type, name: a.name, icon: a.icon, action: a})),
            ...clipboardOn ? [{id: 'clipboard', name: 'Clipboard', icon: 'history'}] : []];
        this.view = this.tabs.find(t => t.id === lastView) ?? this.tabs[0] ?? null;
        this.filter = 'all';
        this.query = '';
        this.rows = new Map(); // what search looks through
        this.t = 0;
        this.depth = this.target = 200;
        applyCss(light);

        const onTop = side === 'top', width = Math.min(WIDTH, area.width - 2 * PANEL_SHOULDER - 16);
        // On top the window hangs from the edge, on the sides it is as tall as the work area.
        const full = width + (onTop ? 2 * (PANEL_SHOULDER + SHADOW) : SIDE_SHADOW), height = onTop ? HEIGHT : area.height;
        const left = onTop ? PANEL_SHOULDER + SHADOW : side === 'left' ? 0 : SIDE_SHADOW;
        // left, width: the island in the window. from: the closed island's place along the edge.
        this.box = {left, width, full, height, from: onTop ? full / 2 : centerY - area.y};
        this.top = 0; // of the island in the window
        const win = this.win = new Gtk.Window({title: 'Quick Access panel', decorated: false, resizable: false, app_paintable: true,
            skip_taskbar_hint: true, skip_pager_hint: true, type_hint: Gdk.WindowTypeHint.UTILITY});
        win.set_visual(win.get_screen().get_rgba_visual());
        addClass(win, 'qa-window');
        win.set_keep_above(true);
        win.stick();
        win.set_size_request(full, height);
        win.connect('draw', (_w, cr) => {
            const shape = onTop ? {centre: full / 2, depth: this.depth, length: width}
                : {centre: this.top + this.depth / 2, depth: width, length: this.depth};
            drawPanel(cr, {side, items, from: this.box.from, edge: full, ...shape, t: this.t, scale, light});
            return false; // then the widgets
        });

        this.content = addClass(vbox(), 'qa', 'panel');
        this.content.set({valign: Gtk.Align.START, margin_start: left + MARGIN,
            margin_end: full - left - width + MARGIN, margin_top: this._above, opacity: 0});
        this.content.add(this._bar());
        this.area = addClass(vbox(), 'area');
        this.content.add(this.area);
        this.clipError = label('', 'note', {no_show_all: true, wrap: true});
        this.content.add(this.clipError);
        const quick = actions.filter(a => !isCard(a));
        if (quick.length)
            this.content.add(this._quick(quick));
        // The island follows the height of what it shows.
        this.content.connect('size-allocate', (_w, a) => this._fit(a.height + this._above + MARGIN));
        win.add(this.content);

        this.search = new Gtk.Entry({placeholder_text: 'Search features, projects, ports and copies'});
        this.search.connect('changed', () => {
            this.selectedKey = null;
            this.query = this.search.text.trim().toLowerCase();
            if (this.searching)
                this._results();
        });
        this.search.connect('activate', () => this.results?.find(r => r.key === this.selectedKey)?.activate());
        this.search.connect('key-press-event', (_w, ev) => {
            const key = ev.get_keyval()[1];
            if (![Gdk.KEY_Up, Gdk.KEY_Down].includes(key) || !this.results?.length)
                return false;
            const index = this.results.findIndex(r => r.key === this.selectedKey);
            this._selectResult(Math.max(0, Math.min(this.results.length - 1, index + (key === Gdk.KEY_Down ? 1 : -1))));
            return true;
        });
        win.connect('key-press-event', (_w, ev) => this._key(ev));
        let focused = false;
        win.connect('focus-in-event', () => { focused = true; return false; });
        win.connect('focus-out-event', () => {
            if (focused && !this.menu) // a menu takes the focus for a moment
                this.close();
            return false;
        });
        win.move(Math.round(onTop ? Math.max(area.x - SHADOW, Math.min(centerX - full / 2, area.x + area.width - full + SHADOW))
            : side === 'left' ? area.x : area.x + area.width - full), area.y);
        win.show_all();
        this._show(this.view);
        win.present_with_time(Gtk.get_current_event_time());
        this._animate(1, 400, spring);
    }

    close() {
        if (!this.win || this.closing)
            return;
        this.closing = true;
        this._animate(0, 190, easeOut, () => this.destroy());
    }

    destroy() {
        if (!this.win)
            return;
        if (this._tick)
            GLib.source_remove(this._tick);
        this._tick = 0;
        if (this._grow)
            GLib.source_remove(this._grow);
        this._grow = 0;
        this.card?.close();
        this.card = null;
        this.win.destroy();
        this.win = null;
        this.onClosed();
    }

    _animate(to, ms, ease, done = () => {}) {
        if (this._tick)
            GLib.source_remove(this._tick);
        this._tick = 0;
        const from = this.t, start = GLib.get_monotonic_time();
        const step = p => {
            this.t = p < 1 ? from + (to - from) * ease(p) : to;
            this.content.opacity = Math.max(0, Math.min(1, this.t * 3 - 2));
            this.win.queue_draw();
        };
        if (!Gtk.Settings.get_default().gtk_enable_animations) {
            step(1);
            done();
            return;
        }
        this._tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            const p = Math.min(1, (GLib.get_monotonic_time() - start) / 1000 / ms);
            step(p);
            if (p < 1)
                return GLib.SOURCE_CONTINUE;
            this._tick = 0;
            done();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Room above the tabs; on the sides the corner there is round.
    get _above() {
        return this.side === 'top' ? 6 : 10;
    }

    // Where the island's upper edge should be for this height. It opens around the closed
    // island; after that it only moves up when it would not fit, so the tabs stay put.
    _topFor(depth, opening) {
        if (this.side === 'top')
            return 0;
        const room = PANEL_SHOULDER + 6, top = opening ? this.box.from - depth / 2 : this.targetTop;
        return Math.round(Math.max(room, Math.min(top, this.box.height - room - depth)));
    }

    // Moves the edges to fit `depth`, the height of the island.
    _fit(depth) {
        if (depth === this.target || !this.win)
            return;
        this.target = depth;
        const still = this.t < 0.05 || !Gtk.Settings.get_default().gtk_enable_animations;
        this.targetTop = this._topFor(depth, this.t < 0.05);
        const {left, width} = this.box, region = new Cairo.Region(); // the shadow is click-through
        region.unionRectangle({x: left, y: this.targetTop, width, height: depth});
        this.win.input_shape_combine_region(region);
        if (this._grow)
            GLib.source_remove(this._grow);
        this._grow = 0;
        const place = (top, height) => {
            this.top = top;
            this.depth = height;
            this.content.margin_top = Math.round(top) + this._above;
            this.win.queue_draw();
        };
        if (still) {
            this.depth = depth;
            this.top = this.targetTop;
            // Not while GTK is still laying out.
            this._grow = GLib.idle_add(GLib.PRIORITY_HIGH_IDLE, () => {
                this._grow = 0;
                place(this.targetTop, this.target);
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        const from = this.depth, fromTop = this.top, start = GLib.get_monotonic_time();
        this._grow = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            const p = Math.min(1, (GLib.get_monotonic_time() - start) / 1000 / 170);
            place(fromTop + (this.targetTop - fromTop) * easeOut(p), from + (this.target - from) * easeOut(p));
            // Nothing shows below the edge while it is still on its way down.
            this.area.opacity = this.target > from + 8 ? Math.max(0, 2 * p - 1) : 1;
            if (p < 1)
                return GLib.SOURCE_CONTINUE;
            this._grow = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    // Typing anywhere starts a search.
    _key(ev) {
        const key = ev.get_keyval()[1], [, mods] = ev.get_state();
        if (key === Gdk.KEY_Escape) {
            if (this.searching || this.editing || this.tool || this.confirmClear)
                this._show(this.view);
            else
                this.close();
            return true;
        }
        const char = Gdk.keyval_to_unicode(key), at = this.win.get_focus();
        if (at instanceof Gtk.Entry || at instanceof Gtk.TextView || char <= 32 || char === 127 ||
            mods & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.MOD1_MASK))
            return false;
        this._startSearch(String.fromCodePoint(char));
        return true;
    }

    // --- fixed parts ---
    _bar() {
        const bar = new Gtk.Box({spacing: 2}), tabs = new Gtk.Box({homogeneous: true});
        for (const t of this.tabs) {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: t.name}), 'view');
            const box = vbox(), size = this.tabs.length > 5 ? 48 : 62;
            b.set_size_request(size, -1);
            box.add(iconWidget(t.icon, 19, 24));
            box.add(label(t.name, null, {xalign: 0.5, max_width_chars: 1, hexpand: true}));
            b.add(box);
            b.connect('clicked', () => this._show(t));
            t.button = b;
            tabs.add(b);
        }
        bar.add(tabs);
        const icon = (name, tip, onClick) => {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: tip, valign: Gtk.Align.CENTER}), 'tool-icon');
            b.add(iconWidget(name, 17));
            b.connect('clicked', onClick);
            return b;
        };
        this.closer = icon('x', 'Close', () => this.close());
        bar.pack_end(this.closer, false, false, 0);
        bar.pack_end(icon('settings', 'Settings', () => { this.close(); this.onSettings(); }), false, false, 0);
        return bar;
    }

    _quick(list) {
        const row = new Gtk.Box({spacing: 2});
        for (const a of list) {
            const b = new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: a.name});
            const box = new Gtk.Box();
            box.add(iconWidget(a.icon, 17));
            box.add(label(a.name, null, list.length > 3 ? {max_width_chars: 7} : {}));
            b.add(box);
            b.connect('clicked', () => this._use(a));
            row.add(b);
        }
        // More than fit scroll sideways instead of making the island wider.
        const scroll = new Gtk.ScrolledWindow({vscrollbar_policy: Gtk.PolicyType.NEVER, hscrollbar_policy: Gtk.PolicyType.EXTERNAL});
        scroll.add(row);
        const box = addClass(vbox(), 'quick');
        box.add(scroll);
        return box;
    }

    // --- views ---
    _clear() {
        this.card?.close();
        this.card = null;
        this.tool = this.editing = this.confirmClear = null;
        this.loadingRows = this.results = this.resultScroll = null;
        this.focusTargets = new Map();
        this.searching = false;
        if (this.search.get_parent())
            this.search.get_parent().remove(this.search); // it is kept
        this.area.get_children().forEach(c => c.destroy());
    }

    _show(view, startTab = null, target = null) {
        if (!this.win || this.closing)
            return;
        this._clear();
        this.view = view;
        lastView = view?.id ?? null;
        for (const t of this.tabs)
            t.button.get_style_context()[t === view ? 'add_class' : 'remove_class']('on');
        if (!view)
            this._say('Switch on features in Settings.');
        else if (view.id === 'clipboard')
            this._clips();
        else if (view.id === 'ai')
            this._tools();
        else
            this._card(view.action, startTab, target);
        this.area.show_all();
        if (!(this.win.get_focus() instanceof Gtk.TextView))
            (view?.button ?? this.closer).grab_focus();
    }

    // New clipboard items or AI figures.
    refresh() {
        if (!this.win || this.closing || this.editing || this.tool || this.confirmClear)
            return;
        this.stale = Boolean(this.menu); // an open menu belongs to a row: wait for it
        if (this.stale)
            return;
        const focus = this.win.get_focus();
        const key = [...this.focusTargets].find(([, w]) => w === focus)?.[0];
        if (this.searching)
            this._results();
        else if (['ai', 'clipboard'].includes(this.view?.id))
            this._show(this.view);
        if (key)
            this.focusTargets.get(key)?.grab_focus();
        else if (focus && (this.tabs.some(t => t.button === focus) || focus === this.search || focus === this.closer))
            focus.grab_focus();
    }

    _say(text) {
        this.area.add(label(text, 'note', {wrap: true, ellipsize: Pango.EllipsizeMode.NONE, max_width_chars: 48}));
    }

    _card(action, startTab = null, target = null) {
        this.card = new Card(action, {startTab, inside: {win: this.win, box: this.area, height: VIEW_H, target}});
    }

    // One row per AI tool; a click shows its limits and the last 7 days. The pin puts it on
    // the closed island.
    _tools() {
        const rows = this.aiRows(), pins = new Map();
        if (!rows.length) {
            const state = this.usageState();
            if (state === 'loading') {
                this._say('Checking usage…');
                return;
            }
            this._say(state === 'error' ? 'Could not read AI usage.' : 'No AI usage found yet.');
            const actions = addClass(new Gtk.Box({spacing: 8}), 'empty-actions');
            const configure = new Gtk.Button({label: 'Configure AI providers'});
            configure.connect('clicked', () => { this.close(); this.onSettings('providers'); });
            actions.add(configure);
            const projects = new Gtk.Button({label: 'Open Projects'});
            projects.connect('clicked', () => {
                const tab = this.tabs.find(t => t.id === 'projects');
                if (tab)
                    this._show(tab);
                else {
                    this.destroy();
                    this.openProjects();
                }
            });
            actions.add(projects);
            this.area.add(actions);
            this.focusTargets.set('configure', configure);
            this.focusTargets.set('projects', projects);
        }
        for (const r of rows) {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: 'Show details'}), 'ai');
            const box = vbox(6), top = new Gtk.Box({spacing: 8});
            top.add(iconWidget(r.icon, 20, 24));
            top.add(label(r.title, 'name'));
            top.pack_end(label(r.value, 'figure', {width_chars: 5, xalign: 1}), false, false, 0);
            top.pack_end(label(r.caption, 'quiet'), false, false, 0);
            if (r.rest)
                top.pack_end(label(r.rest, 'quiet', {margin_end: 12}), false, false, 0);
            box.add(top);
            if (r.used !== undefined)
                box.add(new Gtk.ProgressBar({fraction: Math.max(0, Math.min(1, r.used / 100))}));
            b.add(box);
            b.connect('clicked', () => {
                this._clear();
                this.tool = r.icon;
                const back = addClass(new Gtk.Button({label: '‹  All providers', halign: Gtk.Align.START, tooltip_text: 'Back to AI usage'}), 'back');
                back.connect('clicked', () => { this._show(this.view); this.focusTargets.get(r.icon)?.grab_focus(); });
                this.area.add(back);
                this._card(this.view.action, r.icon);
                this.area.show_all();
                back.grab_focus();
            });
            const pin = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, valign: Gtk.Align.CENTER}), 'tool-icon', 'pin');
            pin.add(iconWidget('pin', 16));
            pin.connect('clicked', () => {
                this.togglePin(r.icon);
                update();
            });
            this.focusTargets.set(r.icon, b);
            this.focusTargets.set(`pin:${r.icon}`, pin);
            pins.set(r.icon, pin);
            const row = new Gtk.Box({spacing: 2});
            row.pack_start(b, true, true, 0);
            row.add(pin);
            this.area.add(row);
        }
        const update = () => {
            const now = this.pinned();
            for (const [id, pin] of pins) {
                const on = now.includes(id), full = !on && now.length >= MAX_PINS;
                pin.get_style_context()[on ? 'add_class' : 'remove_class']('on');
                pin.sensitive = !full;
                pin.tooltip_text = on ? 'Unpin from the island' : full ? `The island shows up to ${MAX_PINS}. Unpin one first` : 'Pin to the island';
            }
        };
        update();
    }

    _use(action) {
        this.destroy(); // at once: the action may need the focus
        this.run(action);
    }

    _line(r) {
        const box = new Gtk.Box({spacing: r.tile ? 2 : 8});
        if (r.icon || r.tile) {
            box.add(iconWidget(r.icon ?? r.tile, 15));
            addClass(box, 'logo');
        }
        const bar = r.bar !== undefined && !r.big;
        box.pack_start(label(r.title, null, bar ? {width_chars: 8} : {}), !bar, true, 0);
        if (bar)
            box.pack_start(new Gtk.ProgressBar({fraction: Math.max(0, Math.min(1, r.bar)), valign: Gtk.Align.CENTER, width_request: 40}), true, true, 0);
        if (r.ports) {
            box.tooltip_text = `${r.title}: ${r.ports.map(p => p.port).join(', ')}`;
            box.pack_end(label(`${r.ports[0].port}`, 'pill', {xalign: 0.5, valign: Gtk.Align.CENTER}), false, false, 0);
            if (r.ports.length > 1)
                box.pack_end(label(`+${r.ports.length - 1}`, 'quiet'), false, false, 4);
        }
        const end = r.value ?? (r.ports ? null : r.sub);
        if (end)
            box.pack_end(addClass(label(end, bar ? null : 'quiet', bar ? {width_chars: 4, xalign: 1} : {max_width_chars: 15}), 'value'), false, false, 0);
        if (!r.run)
            return addClass(box, 'line');
        const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE}), 'line');
        b.add(box);
        b.connect('clicked', () => this._runRow(r));
        return b;
    }

    async _runRow(r) {
        if (r.here) { // closes the panel itself
            r.run();
            return;
        }
        if (!r.stay)
            this.close();
        try {
            await r.run();
            if (r.stay && this.win)
                this._loadRows();
        } catch (e) {
            notify('That did not work', e.message, 'zap');
        }
    }

    // --- search: features, their rows and copies in one list ---
    _startSearch(text = '') {
        this._clear();
        this.searching = true;
        this.selectedKey = null;
        this.area.add(this.search);
        this._loadRows();
        this.search.text = text;
        this._results();
        this.area.show_all();
        this.search.grab_focus_without_selecting();
        this.search.set_position(-1);
    }

    // GitHub and servers are left out: they would go online for every search.
    _loadRows() {
        const pending = this.loadingRows = new Set(this.info.filter(a => ['projects', 'ports', 'git', 'docker'].includes(a.type)));
        for (const a of pending) {
            CARDS[a.type](a.value).then(data => {
                if (pending !== this.loadingRows)
                    return;
                const view = this.tabs.find(t => t.action === a);
                const rows = (data.sections ?? []).flatMap(section => section.rows.filter(r => r.run || r.ports).map(r => ({
                    ...r, key: JSON.stringify([a.type, r.id ?? r.title, section.title]),
                    ...r.run ? {} : {here: true, run: () => this._show(view, section.tab, r.id)},
                })));
                this.rows.set(a, rows);
            }).catch(() => {
                if (pending === this.loadingRows)
                    this.rows.delete(a);
            }).finally(() => {
                pending.delete(a);
                if (this.win && this.searching && pending === this.loadingRows)
                    this._results();
            });
        }
    }

    _selectResult(index) {
        const current = this.results[index];
        if (!current)
            return;
        this.selectedKey = current.key;
        for (const r of this.results)
            r.widget.get_style_context()[r === current ? 'add_class' : 'remove_class']('selected');
        const reveal = () => {
            if (this.selectedKey !== current.key || !this.resultScroll)
                return;
            const {y, height} = current.widget.get_allocation();
            this.resultScroll.get_vadjustment().clamp_page(y, y + height);
        };
        if (current.widget.get_allocated_height() > 1)
            reveal();
        else {
            const id = current.widget.connect('size-allocate', () => {
                current.widget.disconnect(id);
                reveal();
            });
        }
    }

    _results() {
        const focus = this.win.get_focus();
        const focusedKey = this.results?.find(r => r.widget === focus)?.key;
        const clipKey = [...this.focusTargets].find(([, w]) => w === focus)?.[0];
        this.area.get_children().filter(c => c !== this.search).forEach(c => c.destroy());
        this.focusTargets.clear();
        const q = this.query;
        const found = !q ? [] : [
            ...this.tabs.filter(t => t.name.toLowerCase().includes(q)).map(t => ({key: t, tile: t.icon, title: t.name, run: () => this._show(t), here: true})),
            ...this.actions.filter(a => !isCard(a) && a.name.toLowerCase().includes(q)).map(a => ({key: a, tile: a.icon, title: a.name, run: () => this._use(a), here: true})),
            ...this.info.flatMap(a => (this.rows.get(a) ?? []).filter(r => rowText(r).includes(q)).map(r => ({tile: a.icon, ...r}))),
        ];
        const copies = q && this.clipboardOn ? this.history.items.filter(i => searchText(i).includes(q)) : [];
        this.results = found.slice(0, 60).map(r => ({key: r.key, widget: this._line(r), activate: () => this._runRow(r)}));
        for (const item of copies.slice(0, 60 - this.results.length))
            this.results.push({key: item.id, widget: this._clip(item), activate: () => this._copy(item)});
        if (this.results.length)
            this.resultScroll = this._list(this.results.map(r => r.widget));
        if (this.loadingRows?.size && q)
            this._say(`Searching ${[...this.loadingRows].map(a => a.name).join(', ')}…`);
        else if (!this.results.length)
            this._say(q ? 'Nothing matches.' : 'Search features, projects, ports and what you copied.');
        this.area.show_all();
        this._selectResult(Math.max(0, this.results.findIndex(r => r.key === this.selectedKey)));
        const restore = this.focusTargets.get(clipKey) ?? this.results.find(r => r.key === focusedKey)?.widget;
        restore?.grab_focus();
    }

    _list(rows) {
        const box = vbox();
        rows.slice(0, 60).forEach(r => box.add(r));
        const scroll = new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, propagate_natural_height: true,
            max_content_height: VIEW_H - 40});
        scroll.add(box);
        this.area.add(scroll);
        return scroll;
    }

    // --- clipboard ---
    _copy(item) {
        this.history.copy(item);
        this.close();
    }

    // Pinned items first, then the newest.
    _clips() {
        const all = this.history.items, of = id => all.filter(i => id === 'all' || i.type === id);
        if (!of(this.filter).length)
            this.filter = 'all';
        const items = of(this.filter).toSorted((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false));
        if (!items.length) {
            this._say('Nothing here yet. Copy something and it shows up here.');
            return;
        }
        const chips = addClass(new Gtk.Box({spacing: 4}), 'chips');
        for (const [id, icon, name] of FILTERS.filter(f => of(f[0]).length)) {
            const b = new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: name}), box = new Gtk.Box({spacing: 5});
            if (icon)
                box.add(iconWidget(icon, 15, 18));
            if (!icon || id === this.filter)
                box.add(label(name));
            box.add(addClass(label(`${of(id).length}`), 'number'));
            b.add(box);
            if (id === this.filter)
                addClass(b, 'on');
            b.connect('clicked', () => { this.filter = id; this._show(this.view); });
            chips.add(b);
        }
        this.area.add(chips);
        const clear = new Gtk.Button({label: 'Clear all unpinned…', relief: Gtk.ReliefStyle.NONE, halign: Gtk.Align.END,
            sensitive: all.some(i => !i.pinned)});
        clear.connect('clicked', () => {
            this._clear();
            const ids = new Set(this.history.items.filter(i => !i.pinned).map(i => i.id));
            this.confirmClear = true;
            this._say(`Clear ${ids.size} unpinned ${ids.size === 1 ? 'item' : 'items'} across all clipboard categories?`);
            const buttons = addClass(new Gtk.Box({spacing: 8, halign: Gtk.Align.END}), 'empty-actions');
            const cancel = new Gtk.Button({label: 'Cancel'}), confirm = new Gtk.Button({label: 'Clear all unpinned'});
            cancel.connect('clicked', () => this._show(this.view));
            confirm.connect('clicked', () => { this.history.clear(ids); this._show(this.view); });
            buttons.add(cancel);
            buttons.add(confirm);
            this.area.add(buttons);
            this.area.show_all();
            cancel.grab_focus();
        });
        this.area.add(clear);
        this._list(items.map(i => this._clip(i)));
    }

    _clip(item) {
        const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE}), 'line');
        const box = new Gtk.Box({spacing: 6});
        box.add(this._thumb(item));
        box.pack_start(label(item.type === 'link' && !item.note ? titleOf(item).replace(/^https?:\/\/(www\.)?/i, '') : titleOf(item)), true, true, 0);
        box.pack_end(label(item.pinned ? 'pinned' : ago(item.time), 'quiet'), false, false, 0);
        b.add(box);
        b.tooltip_text = item.text?.trim().slice(0, 600) ?? item.files?.map(baseName).join('\n') ?? null;
        b.connect('clicked', () => this._copy(item));
        b.connect('button-press-event', (_w, ev) => {
            if (ev.get_button()[1] !== 3)
                return false;
            this._openMenu(item, b, ev);
            return true;
        });
        b.connect('popup-menu', () => {
            this._openMenu(item, b, null);
            return true;
        });
        const row = addClass(new Gtk.Box(), 'clip-row');
        row.pack_start(b, true, true, 0);
        const more = addClass(new Gtk.Button({label: '⋯', tooltip_text: 'Clipboard item actions', relief: Gtk.ReliefStyle.NONE}), 'clip-more');
        more.get_accessible().set_name('Clipboard item actions');
        more.connect('clicked', () => this._openMenu(item, more, null));
        row.add(more);
        this.focusTargets.set(item.id, b);
        this.focusTargets.set(`menu:${item.id}`, more);
        return row;
    }

    // A small picture of what was copied.
    _thumb(item) {
        let image = item.image;
        const path = item.type === 'files' && item.files.length === 1 ? pathOf(item.files[0]) : null;
        if (/\.(png|jpe?g|webp|gif|svg)$/i.test(path ?? '')) {
            try {
                image = GdkPixbuf.Pixbuf.new_from_file_at_size(path, 60, 60);
            } catch {
                // unreadable: show the icon
            }
        }
        if (image) {
            const k = Math.min(22 / image.get_width(), 22 / image.get_height());
            const pic = Gtk.Image.new_from_pixbuf(image.scale_simple(Math.max(1, Math.round(image.get_width() * k)),
                Math.max(1, Math.round(image.get_height() * k)), GdkPixbuf.InterpType.BILINEAR));
            pic.set_size_request(30, 30);
            return pic;
        }
        const c = new Gdk.RGBA();
        if (item.type !== 'color' || !c.parse(item.text.trim()))
            return iconWidget(KIND_ICON[item.type], 16);
        const dot = new Gtk.DrawingArea({width_request: 30, height_request: 30});
        dot.connect('draw', (w, cr) => {
            cr.arc(w.get_allocated_width() / 2, w.get_allocated_height() / 2, 9, 0, 2 * Math.PI);
            cr.setSourceRGBA(c.red, c.green, c.blue, c.alpha);
            cr.fill();
            cr.$dispose();
            return false;
        });
        return dot;
    }

    _saveClip(change) {
        try {
            change();
            this.clipError.hide();
            return true;
        } catch (e) {
            this.clipError.label = `Could not save clipboard change. ${e.message}`;
            this.clipError.show();
            return false;
        }
    }

    _openMenu(item, card, ev) {
        const menu = this.menu = addClass(new Gtk.Menu(), 'qa-menu');
        menu.attach_to_widget(card, null);
        const add = (text, run) => {
            const m = new Gtk.MenuItem({label: text});
            m.connect('activate', run);
            menu.append(m);
        };
        const gap = () => menu.append(new Gtk.SeparatorMenuItem());
        const leave = f => () => { f(); this.close(); };
        add('Copy', () => this._copy(item));
        if (item.type === 'link')
            add('Open link', leave(() => openUri(item.text.trim())));
        if (item.type === 'files') {
            add('Open', leave(() => openUri(item.files[0])));
            add('Show in folder', leave(() => Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1',
                'org.freedesktop.FileManager1', 'ShowItems', new GLib.Variant('(ass)', [item.files, '']), null, 0, -1, null, null)));
            add('Copy path', leave(() => this.history.copyPath(item)));
        }
        gap();
        add(item.note ? 'Edit note' : 'Add note', () => this._editNote(item));
        add(item.pinned ? 'Unpin' : 'Pin', () => this._saveClip(() => this.history.setPinned(item, !item.pinned)));
        gap();
        add('Delete', () => this._saveClip(() => this.history.remove(item)));
        menu.connect('deactivate', () => {
            // After the chosen item has run and the focus is back.
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                if (this.menu === menu) {
                    this.menu = null;
                    if (this.stale)
                        this.refresh();
                }
                return GLib.SOURCE_REMOVE;
            });
        });
        menu.show_all();
        if (ev)
            menu.popup_at_pointer(ev);
        else
            menu.popup_at_widget(card, Gdk.Gravity.CENTER, Gdk.Gravity.NORTH_WEST, null);
    }

    _editNote(item) {
        this._clear();
        this.editing = item;
        const entry = new Gtk.Entry({text: item.note ?? ''});
        const done = save => {
            if (save && !this._saveClip(() => this.history.setNote(item, entry.text)))
                return;
            this._show(this.view);
        };
        entry.connect('activate', () => done(true));
        const buttons = new Gtk.Box({spacing: 6, halign: Gtk.Align.END});
        for (const [text, save] of [['Cancel', false], ['Save', true]]) {
            const b = addClass(new Gtk.Button({label: text, relief: Gtk.ReliefStyle.NONE}), save ? 'sure' : 'plain-button');
            b.connect('clicked', () => done(save));
            buttons.add(b);
        }
        this.area.add(label(`Note for ${titleOf(item)}`, 'note'));
        this.area.add(entry);
        this._say('Search finds it by these words.');
        this.area.add(buttons);
        this.area.show_all();
        entry.grab_focus();
    }
}
