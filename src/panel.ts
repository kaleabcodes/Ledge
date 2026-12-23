import Gdk from 'gi://Gdk?version=3.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=3.0';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import Cairo from 'cairo';
import {addClass, applyCss, Card, iconWidget, label, rowText} from './card.js';
import {baseName, pathOf, searchText, titleOf} from './clipboard.js';
import {CARDS, focusToday, glance, readSystem, startTimer, stopTimer, timer, timerLeft} from './cards.js';
import {DEV, MAX_PINS, ON_HOME, loadConfig, loadState, saveConfig, saveState, setWelcomed, welcomed} from './config.js';
import {forecast, iconPath, knownPlace, lastForecast, placeName, whereFor} from './weather.js';
import Rsvg from 'gi://Rsvg?version=2.0';
import type {Forecast, WeatherConfig} from './weather.js';
import {clipPanel, drawCover, drawFace, drawPanel, PANEL_SHOULDER} from './draw.js';
import {getShortcut} from './system.js';
import {coverTheme} from './colors.js';
import {clock} from './media.js';
import {lineAt, lyricsFor} from './lyrics.js';
import {paintIcon} from './icons.js';
import {notify, openUri} from './actions.js';
import {shapeToPaint, followCompositor, gdkEvent, moveTo, prepare} from './place.js';
import type {Action} from './config.js';
import type {ClipboardHistory, ClipItem} from './clipboard.js';
import type {Media} from './media.js';

const WIDTH = 600, TAB_WIDTH = 470, MUSIC_WIDTH = 370, SHADOW = 20, SIDE_SHADOW = 34, MARGIN = 14, VIEW_H = 340, HEIGHT = 540;
const FOCUS_GRACE_US = 800000;
const easeOut = t => 1 - (1 - t) ** 3;
const KIND_ICON = {text: 'type', link: 'link', image: 'image', files: 'files', color: 'palette'};

function ago(time) {
    const min = Math.floor((Date.now() - time) / 60000);
    return min < 1 ? 'just now' : min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
}

const isCard = a => Object.hasOwn(CARDS, a.type);
const thumbs = new WeakMap<object, GdkPixbuf.Pixbuf | null>();
function imageOf(item): GdkPixbuf.Pixbuf | null {
    if (item.type === 'image')
        return item.image ?? null;
    const path = item.type === 'files' && item.files?.length === 1 ? pathOf(item.files[0]) : null;
    if (!/\.(png|jpe?g|webp)$/i.test(path ?? ''))
        return null;
    if (!thumbs.has(item)) {
        let pic: GdkPixbuf.Pixbuf | null = null;
        try {
            pic = GdkPixbuf.Pixbuf.new_from_file_at_size(path!, 240, 240);
        } catch {
        }
        thumbs.set(item, pic);
    }
    return thumbs.get(item) ?? null;
}
const WARN_COLOR = [0.98, 0.66, 0.25], FULL_COLOR = [0.96, 0.4, 0.4];
function thinBar(fraction = 0, warn = false) {
    const bar = new Gtk.DrawingArea({height_request: 4, hexpand: true, valign: Gtk.Align.CENTER});
    let value = fraction;
    bar.connect('draw', (w, cr) => {
        const c = w.get_style_context().get_color(w.get_state_flags()), width = w.get_allocated_width();
        const ink = [c.red, c.green, c.blue], tint = warn && value >= 0.95 ? FULL_COLOR : warn && value >= 0.8 ? WARN_COLOR : ink;
        const line = (to, alpha) => {
            const [r, g, b] = alpha === 1 ? tint : ink;
            cr.setSourceRGBA(r, g, b, alpha);
            cr.setLineWidth(3);
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.moveTo(1.5, 2);
            cr.lineTo(Math.max(1.5, to - 1.5), 2);
            cr.stroke();
        };
        line(width, 0.14);
        if (value > 0)
            line(width * Math.min(1, value), 1);
        cr.$dispose();
        return false;
    });
    return {widget: bar, set(v) { value = Math.max(0, Math.min(1, v)); bar.queue_draw(); }};
}
const vbox = (spacing = 0) => new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing});
type Arc = {frac: number, from: number[], to?: number[]};
const CPU_COLOR = [0.99, 0.45, 0.42], MEMORY_COLOR = [0.56, 0.5, 0.97], BATTERY_COLOR = [0.27, 0.82, 0.56], LOW_COLOR = [0.98, 0.7, 0.25];
const FOCUS_FROM = [1, 0.66, 0.27], FOCUS_TO = [0.98, 0.38, 0.4];
function dial(size: number, width: number) {
    let arcs: Arc[] = [], text = '', icon = '';
    const area = new Gtk.DrawingArea({width_request: size, height_request: size, halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER});
    area.connect('draw', (w, cr) => {
        const c = w.get_style_context().get_color(w.get_state_flags()), m = size / 2;
        cr.setLineWidth(width);
        cr.setLineCap(Cairo.LineCap.ROUND);
        arcs.forEach((a, i) => {
            const r = m - width / 2 - 1 - i * (width + 3), to = a.to ?? a.from;
            cr.setSourceRGBA(a.from[0], a.from[1], a.from[2], 0.18);
            cr.arc(m, m, r, 0, 2 * Math.PI);
            cr.stroke();
            if (a.frac <= 0.004)
                return;
            const g = new Cairo.LinearGradient(m, m - r, m, m + r);
            g.addColorStopRGBA(0, a.from[0], a.from[1], a.from[2], 1);
            g.addColorStopRGBA(1, to[0], to[1], to[2], 1);
            cr.setSource(g);
            cr.arc(m, m, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.min(1, a.frac));
            cr.stroke();
        });
        if (icon) {
            paintIcon(cr, icon, m + 1, m, size * 0.3, [c.red, c.green, c.blue], 0.95);
        } else if (text) {
            const layout = w.create_pango_layout(text);
            layout.set_font_description(Pango.FontDescription.from_string(`Sans Bold ${Math.round(size / 6.2)}`));
            const [, logical] = layout.get_pixel_extents() as [unknown, Pango.Rectangle];
            cr.setSourceRGBA(c.red, c.green, c.blue, 0.95);
            cr.moveTo(m - logical.width / 2, m - logical.height / 2);
            PangoCairo.show_layout(cr, layout);
        }
        cr.$dispose();
        return false;
    });
    return {widget: area, set(next: Arc[], label = '', mark = '') {
        const key = JSON.stringify([next, label, mark]);
        if (key !== JSON.stringify([arcs, text, icon])) {
            arcs = next;
            text = label;
            icon = mark;
            area.queue_draw();
        }
    }};
}
const skies = new Map<string, Rsvg.Handle | null>();
function weatherIcon(icon: string, size: number) {
    const area = new Gtk.DrawingArea({width_request: size, height_request: size, halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER});
    area.connect('draw', (_w, cr) => {
        if (!skies.has(icon)) {
            try {
                skies.set(icon, Rsvg.Handle.new_from_file(iconPath(icon)));
            } catch {
                skies.set(icon, null);
            }
        }
        const sky = skies.get(icon), box = new Rsvg.Rectangle({x: -size * 0.12, y: -size * 0.12, width: size * 1.24, height: size * 1.24});
        if (sky && lightSky) {
            cr.pushGroup();
            sky.render_document(cr, box);
            const shape = cr.popGroup();
            cr.save();
            cr.translate(0, size * 0.04);
            cr.setSourceRGBA(0.25, 0.27, 0.3, 0.38);
            cr.mask(shape);
            cr.restore();
        }
        sky?.render_document(cr, box);
        cr.$dispose();
        return false;
    });
    return area;
}
let lastView = GLib.getenv('LEDGE_SHOT_VIEW'), lastDev: string | null = null, lightSky = false;
const glanced = new Map<string, {text: string, at: number}>();
const HOME = {id: 'home', name: 'Home', icon: 'house'}, MUSIC = {id: 'media', name: 'Music', icon: 'music'}, DEV_TAB = {id: 'dev', name: 'Dev', icon: 'code'};

type View = {id: string, name: string, icon: string, action?: Action, button?: Gtk.Button, title?: Gtk.Label};
type Result = {key: string, widget: Gtk.Widget, activate: () => void};

export class Panel {
    declare side: string;
    declare scale: number;
    declare light: boolean;
    declare actions: Action[];
    declare aiRows: () => any[];
    declare aiTiles: () => any[];
    declare _homeGen: number;
    declare usageState: () => string;
    declare weather: () => WeatherConfig | null;
    declare sky: {whereFor: typeof whereFor, forecast: typeof forecast, knownPlace: typeof knownPlace};
    declare openProjects?: () => void;
    declare pinned: () => string[];
    declare togglePin: (id: string) => void;
    declare media: Media | null;
    declare only: string | null;
    declare lyrics: boolean;
    declare history: ClipboardHistory;
    declare clipboardOn: boolean;
    declare run?: (action: Action, startTab?: string | null) => void;
    declare onSettings: (section?: string) => void;
    declare onClosed: () => void;
    declare info: Action[];
    declare tabs: View[];
    declare bar: Gtk.Box | undefined;
    declare dev: Action[];
    declare view: View | null;
    declare win: Gtk.Window | null;
    declare content: Gtk.Box;
    declare area: Gtk.Box;
    declare box: {left: number, width: number, full: number, height: number, from: number, side: string, max: number};
    declare card: Card | null;
    declare search: Gtk.Entry;
    declare searching: boolean;
    declare query: string;
    declare results: Result[] | null;
    declare resultScroll: Gtk.ScrolledWindow | null;
    declare selectedKey: string | null;
    declare rows: Map<Action, any[]>;
    declare loadingRows: Set<Action> | null;
    declare focusTargets: Map<string, Gtk.Widget>;
    declare closer: Gtk.Button;
    declare clipError: Gtk.Label;
    declare menu: Gtk.Menu | null;
    declare editing: ClipItem | null;
    declare confirmClear: boolean | null;
    declare tool: string | null;
    declare stale: boolean;
    declare closing: boolean;
    declare t: number;
    declare depth: number;
    declare target: number;
    declare top: number;
    declare targetTop: number;
    declare _tick: number;
    declare _grow: number;
    declare seeking: boolean;
    declare _musicTick: number;
    declare lyricsOn: boolean;
    declare _lyrics: {key: string, answer: any} | null;
    declare _lyricsKey: string | null;
    declare _lyricsShown: any;

    constructor({area, side, centerX, centerY, scale, light, actions, aiRows, aiTiles = () => [], usageState = () => 'ready', weather = () => null, openProjects, pinned, togglePin, items, media = null, only = null, lyrics = false, history, clipboardOn, run, onSettings, onClosed}: {
        area: Gdk.Rectangle, side: string, centerX: number, centerY: number, scale: number, light: boolean,
        actions: Action[], aiRows: () => any[], aiTiles?: () => any[], usageState?: () => string, weather?: () => WeatherConfig | null, openProjects?: () => void,
        pinned: () => string[], togglePin: (id: string) => void, items?: any[] | null, media?: Media | null,
        only?: string | null, lyrics?: boolean, history: ClipboardHistory, clipboardOn: boolean,
        run?: (action: Action, startTab?: string | null) => void, onSettings: (section?: string) => void, onClosed: () => void}) {
        Object.assign(this, {side, scale, light, actions, aiRows, aiTiles, usageState, weather, openProjects, pinned, togglePin, media, only, lyrics, history, clipboardOn, run, onSettings, onClosed});
        lightSky = light;
        this.sky = {whereFor, forecast, knownPlace};
        this.info = actions.filter(isCard);
        this._homeGen = 0;
        this.dev = this.info.filter(a => DEV.includes(a.type));
        const own = (a: Action) => ({id: a.type, name: a.name, icon: a.icon, action: a});
        this.tabs = only ? [{...MUSIC}]
            : [{...HOME}, ...this.info.filter(a => a.type === 'ai').map(own), ...this.dev.length ? [{...DEV_TAB}] : [],
                ...clipboardOn ? [{id: 'clipboard', name: 'Clipboard', icon: 'history'}] : [],
                ...this.info.filter(a => !['ai', 'media', ...DEV, ...ON_HOME].includes(a.type)).map(own)];
        this.view = only ? this.tabs[0] : this.tabs.find(t => t.id === lastView) ?? this.tabs[0] ?? null;
        this.query = '';
        this.rows = new Map();
        this.t = 0;
        this.depth = this.target = 200;
        applyCss(light);

        const onTop = side === 'top', width = Math.min(only ? MUSIC_WIDTH : WIDTH, area.width - 2 * PANEL_SHOULDER - 16);
        const full = width + (onTop ? 2 * (PANEL_SHOULDER + SHADOW) : SIDE_SHADOW), height = onTop ? HEIGHT : area.height;
        const left = onTop ? PANEL_SHOULDER + SHADOW : side === 'left' ? 0 : SIDE_SHADOW;
        const x = Math.round(onTop ? Math.max(area.x - SHADOW, Math.min(centerX - full / 2, area.x + area.width - full + SHADOW))
            : side === 'left' ? area.x : area.x + area.width - full);
        this.box = {left, width, full, height, side, max: width, from: onTop ? centerX - x : centerY - area.y};
        this.top = 0;
        const win = this.win = new Gtk.Window({title: 'Ledge panel', decorated: false, resizable: false, app_paintable: true,
            skip_taskbar_hint: true, skip_pager_hint: true, type_hint: Gdk.WindowTypeHint.UTILITY});
        win.set_visual(win.get_screen().get_rgba_visual());
        prepare(win, {keyboard: true});
        addClass(win, 'qa-window');
        win.set_keep_above(true);
        win.stick();
        win.set_size_request(full, height);
        const shapeNow = () => {
            const w = this.box.width;
            const shape = onTop ? {centre: full / 2, depth: this.depth, length: w}
                : {centre: this.top + this.depth / 2, depth: w, length: this.depth};
            return {side, items, from: this.box.from, edge: full, ...shape, t: this.t, scale};
        };
        const paint = cr => drawPanel(cr, {...shapeNow(), light});
        const open = {paint: cr => drawPanel(cr, {...shapeNow(), t: 1, light}), get state() {
            const s = shapeNow();
            return `open ${s.centre} ${s.depth} ${s.length} ${s.from}`;
        }};
        followCompositor(win);
        win.connect('draw', (_w, cr) => {
            const s = shapeNow();
            shapeToPaint(win, paint, () => null, `${s.t} ${s.centre} ${s.depth} ${s.length} ${s.from}`, open);
            paint(cr);
            if (this.t < 1)
                clipPanel(cr, shapeNow());
            return false;
        });

        this.content = addClass(vbox(), 'qa', 'panel');
        this.content.set({valign: Gtk.Align.START, margin_start: left + MARGIN,
            margin_end: full - left - width + MARGIN, margin_top: this._above, opacity: 0});
        if (!only)
            this.content.add(this.bar = this._bar());
        this.area = addClass(vbox(), 'area');
        this.content.add(this.area);
        this.clipError = label('', 'note', {no_show_all: true, wrap: true});
        this.content.add(this.clipError);
        const quick = only ? [] : actions.filter(a => !isCard(a));
        if (quick.length)
            this.content.add(this._quick(quick));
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
            const key = gdkEvent(ev).get_keyval()[1];
            if (![Gdk.KEY_Up, Gdk.KEY_Down].includes(key) || !this.results?.length)
                return false;
            const index = this.results.findIndex(r => r.key === this.selectedKey);
            this._selectResult(Math.max(0, Math.min(this.results.length - 1, index + (key === Gdk.KEY_Down ? 1 : -1))));
            return true;
        });
        win.connect('key-press-event', (_w, ev) => this._key(ev));
        let focused = false, reclaimed = false;
        const openedAt = GLib.get_monotonic_time();
        win.connect('focus-in-event', () => { focused = true; return false; });
        win.connect('focus-out-event', () => {
            if (!focused || this.menu || this.closing)
                return false;
            if (this._tick || GLib.get_monotonic_time() - openedAt < FOCUS_GRACE_US) {
                if (!reclaimed) {
                    reclaimed = true;
                    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                        if (this.win && !this.closing)
                            this.win.present_with_time(Gdk.CURRENT_TIME);
                        return GLib.SOURCE_REMOVE;
                    });
                }
                return false;
            }
            this.close();
            return false;
        });
        moveTo(win, x, area.y);
        win.show_all();
        this._show(this.view);
        win.present_with_time(Gtk.get_current_event_time());
        this._animate(1, 300);
    }

    toggle() {
        if (!this.closing)
            return this.close();
        this.closing = false;
        this._animate(1, 300);
    }

    close() {
        if (!this.win || this.closing)
            return;
        this.closing = true;
        this._animate(0, 220, () => this.destroy());
    }

    destroy() {
        if (!this.win)
            return;
        this._homeGen++;
        if (this._tick)
            this.win.remove_tick_callback(this._tick);
        this._tick = 0;
        if (this._grow)
            GLib.source_remove(this._grow);
        this._grow = 0;
        if (this._musicTick)
            GLib.source_remove(this._musicTick);
        this._musicTick = 0;
        this.card?.close();
        this.card = null;
        this.win.destroy();
        this.win = null;
        this.onClosed();
    }

    _animate(to, ms, done = () => {}) {
        const win = this.win;
        if (!win)
            return;
        if (this._tick)
            win.remove_tick_callback(this._tick);
        this._tick = 0;
        const from = this.t, duration = Math.max(70, ms * Math.abs(to - from)) * 1000;
        const step = p => {
            this.t = from + (to - from) * p * p * (3 - 2 * p);
            this.content.opacity = Math.max(0, Math.min(1, (this.t - 0.55) / 0.45));
            win.queue_draw();
        };
        if (from === to || !Gtk.Settings.get_default()!.gtk_enable_animations) {
            step(1);
            done();
            return;
        }
        let start: number | undefined;
        this._tick = win.add_tick_callback((_widget, clock) => {
            const now = clock.get_frame_time();
            start ??= now;
            const p = Math.min(1, (now - start) / duration);
            step(p);
            if (p < 1)
                return GLib.SOURCE_CONTINUE;
            this._tick = 0;
            done();
            return GLib.SOURCE_REMOVE;
        });
    }

    get _above() {
        return this.side === 'top' ? 6 : 10;
    }

    _topFor(depth, opening) {
        if (this.side === 'top')
            return 0;
        const room = PANEL_SHOULDER + 6, top = opening ? this.box.from - depth / 2 : this.targetTop;
        return Math.round(Math.max(room, Math.min(top, this.box.height - room - depth)));
    }

    _setWidth(width) {
        const b = this.box;
        if (width === b.width)
            return;
        b.width = width;
        b.left = b.side === 'top' ? Math.round((b.full - width) / 2) : b.side === 'left' ? 0 : b.full - width;
        this.content.margin_start = b.left + MARGIN;
        this.content.margin_end = b.full - b.left - width + MARGIN;
        this._shape();
        this.win?.queue_draw();
    }

    _shape() {
        if (this.targetTop === undefined)
            return;
        const region = new Cairo.Region();
        region.unionRectangle({x: this.box.left, y: this.targetTop, width: this.box.width, height: this.target});
        this.win?.input_shape_combine_region(region);
    }

    _fit(depth) {
        if (depth === this.target || !this.win)
            return;
        this.target = depth;
        const still = this.t < 0.05 || !Gtk.Settings.get_default()!.gtk_enable_animations;
        this.targetTop = this._topFor(depth, this.t < 0.05);
        this._shape();
        if (this._grow)
            GLib.source_remove(this._grow);
        this._grow = 0;
        const place = (top, height) => {
            this.top = top;
            this.depth = height;
            this.content.margin_top = Math.round(top) + this._above;
            this.win?.queue_draw();
        };
        if (still) {
            this.depth = depth;
            this.top = this.targetTop;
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
            this.area.opacity = this.target > from + 8 ? Math.max(0, 2 * p - 1) : 1;
            if (p < 1)
                return GLib.SOURCE_CONTINUE;
            this._grow = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    _key(ev) {
        const key = ev.get_keyval()[1], [, mods] = ev.get_state();
        if (key === Gdk.KEY_Escape) {
            if (this.searching || this.editing || this.tool || this.confirmClear)
                this._show(this.view);
            else
                this.close();
            return true;
        }
        const char = Gdk.keyval_to_unicode(key), at = this.win?.get_focus();
        if (this.only)
            return false;
        if (at instanceof Gtk.Entry || at instanceof Gtk.TextView || char <= 32 || char === 127 ||
            mods & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.MOD1_MASK))
            return false;
        this._startSearch(String.fromCodePoint(char));
        return true;
    }

    _bar() {
        const bar = new Gtk.Box({spacing: 2}), tabs = addClass(new Gtk.Box({spacing: 2, valign: Gtk.Align.CENTER}), 'views');
        const named = this.tabs.length <= 6;
        for (const t of this.tabs) {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: t.name}), 'view');
            const inside = new Gtk.Box({spacing: 6, halign: Gtk.Align.CENTER});
            inside.add(iconWidget(t.icon, 17, 18));
            if (named) {
                t.title = addClass(label(t.name, null, {no_show_all: true}), 'view-name');
                inside.add(t.title);
            }
            b.add(inside);
            if (!named)
                addClass(b, 'compact');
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
        const scroll = new Gtk.ScrolledWindow({vscrollbar_policy: Gtk.PolicyType.NEVER, hscrollbar_policy: Gtk.PolicyType.EXTERNAL});
        scroll.add(row);
        const box = addClass(vbox(), 'quick');
        box.add(scroll);
        return box;
    }

    _clear() {
        if (this._musicTick)
            GLib.source_remove(this._musicTick);
        this._musicTick = 0;
        this.card?.close();
        this.card = null;
        this.tool = this.editing = this.confirmClear = null;
        this.loadingRows = this.results = this.resultScroll = null;
        this.focusTargets = new Map();
        this.searching = false;
        if (this.search.get_parent())
            (this.search.get_parent() as Gtk.Container).remove(this.search);
        this._homeGen++;
        this.area.get_children().forEach(c => c.destroy());
    }

    _show(view, startTab = null, target = null) {
        if (!this.win || this.closing)
            return;
        this._clear();
        this.view = view;
        const fit = this.bar ? this.bar.get_preferred_width()[1] + 2 * 8 + 2 : 0;
        this._setWidth(this.only || view?.id === 'home' ? this.box.max : Math.min(Math.max(TAB_WIDTH, fit), this.box.max));
        if (!this.only)
            lastView = view?.id ?? null;
        for (const t of this.tabs) {
            const on = t === view || (view?.id === 'media' && t.id === 'home' && !this.only);
            t.button?.get_style_context()[on ? 'add_class' : 'remove_class']('on');
            t.title?.set_visible(on);
        }
        if (!view)
            this._say('Nothing to show yet. Switch on the features you want in Settings.', ['Open Settings', this._openSettings('features')]);
        else if (view.id === 'clipboard')
            this._clips();
        else if (view.id === 'ai')
            this._tools();
        else if (view.id === 'home')
            this._home();
        else if (view.id === 'dev')
            this._devView(startTab, target);
        else if (view.id === 'media') {
            if (!this.only)
                this._backHome('Home');
            this._music();
        }
        else
            this._card(view.action, startTab, target);
        this.area.show_all();
        if (!(this.win.get_focus() instanceof Gtk.TextView))
            (view?.button ?? this.closer ?? this.focusTargets.get('play'))?.grab_focus();
    }

    refresh() {
        if (!this.win || this.closing || this.editing || this.tool || this.confirmClear || this.seeking)
            return;
        if (this.lyricsOn && this.view?.id === 'media' && this._lyricsShown && this.media?.current === this._lyricsShown &&
            this._lyricsKey === `${this._lyricsShown.meta.artist}\n${this._lyricsShown.meta.title}`)
            return;
        this.stale = Boolean(this.menu);
        if (this.stale)
            return;
        const focus = this.win?.get_focus();
        const key = [...this.focusTargets].find(([, w]) => w === focus)?.[0];
        if (this.searching)
            this._results();
        else if (['ai', 'clipboard', 'media', 'home'].includes(this.view?.id ?? ''))
            this._show(this.view);
        if (key)
            this.focusTargets.get(key)?.grab_focus();
        else if (focus && (this.tabs.some(t => t.button === focus) || focus === this.search || focus === this.closer))
            focus.grab_focus();
    }

    _devView(startTab = null, target = null) {
        const current = this.dev.find(a => a.type === lastDev) ?? this.dev[0];
        lastDev = current.type;
        if (this.dev.length > 1) {
            const chips = addClass(new Gtk.Box({spacing: 4}), 'chips', 'tight', 'dev-sections');
            for (const a of this.dev) {
                const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: a.name}), ...a === current ? ['on'] : []);
                const inside = new Gtk.Box({spacing: 6});
                inside.add(iconWidget(a.icon, 14, 16));
                if (a === current || this.dev.length <= 3)
                    inside.add(label(a.name));
                b.add(inside);
                b.connect('clicked', () => this.showAction(a));
                this.focusTargets.set(`dev:${a.type}`, b);
                chips.add(b);
            }
            this.area.add(chips);
        }
        this._card(current, startTab, target);
    }

    showAction(a: Action, startTab = null, target = null) {
        if (DEV.includes(a.type)) {
            lastDev = a.type;
            return this._show(this.tabs.find(t => t.id === 'dev') ?? null, startTab, target);
        }
        const view = this.tabs.find(t => t.action === a) ?? {id: a.type, name: a.name, icon: a.icon, action: a};
        this._show(view, startTab, target);
    }

    _say(text, action: [string, () => void] | null = null) {
        const box = vbox(8);
        box.add(label(text, 'note', {wrap: true, ellipsize: Pango.EllipsizeMode.NONE, max_width_chars: 48}));
        if (action) {
            const b = addClass(new Gtk.Button({label: action[0], halign: Gtk.Align.START, margin_start: 10}), 'chip-button');
            b.connect('clicked', action[1]);
            this.focusTargets.set('say', b);
            box.add(b);
        }
        this.area.add(box);
    }

    _openSettings(section?: string) {
        return () => {
            this.close();
            this.onSettings(section);
        };
    }

    _card(action, startTab = null, target = null) {
        this.card = new Card(action, {startTab, inside: {win: this.win!, box: this.area, height: VIEW_H, target}});
    }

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
                const projects = this.dev.find(a => a.type === 'projects');
                if (projects)
                    this.showAction(projects);
                else {
                    this.destroy();
                    this.openProjects?.();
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
            if (r.soon)
                top.pack_end(addClass(label(r.soon, null, {margin_end: 12}), 'soon'), false, false, 0);
            if (r.rest)
                top.pack_end(label(r.rest, 'quiet', {margin_end: 12}), false, false, 0);
            box.add(top);
            if (r.used !== undefined) {
                const bar = new Gtk.ProgressBar({fraction: Math.max(0, Math.min(1, r.used / 100))});
                if (r.used >= 80)
                    addClass(bar, r.used >= 95 ? 'full' : 'warn');
                box.add(bar);
            }
            b.add(box);
            b.connect('clicked', () => {
                this._clear();
                this.tool = r.icon;
                const back = addClass(new Gtk.Button({label: '‹  All providers', halign: Gtk.Align.START, tooltip_text: 'Back to AI usage'}), 'back');
                back.connect('clicked', () => { this._show(this.view); this.focusTargets.get(r.icon)?.grab_focus(); });
                this.area.add(back);
                this._card(this.view!.action, r.icon);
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

    _backHome(text) {
        const back = addClass(new Gtk.Button({label: `‹  ${text}`, halign: Gtk.Align.START, tooltip_text: 'Back to Home'}), 'back');
        back.connect('clicked', () => this._show(this.tabs[0]));
        this.focusTargets.set('home', back);
        this.area.add(back);
    }

    _home() {
        const gen = this._homeGen, p = this.media?.current;
        const song = p && this.info.some(a => a.type === 'media') ? p : null;
        const aiOn = this.info.some(a => a.type === 'ai');
        const features = this.info.filter(a => !['ai', 'media', ...ON_HOME].includes(a.type)).slice(0, 4);
        const box = addClass(vbox(8), 'home');
        this.area.add(box);
        box.add(welcomed() ? this._topRow(gen) : this._welcome());
        const shots = this.clipboardOn ? this.history.items.filter(i => imageOf(i)).slice(0, song ? 4 : 6) : [];
        const cards = [song && this._nowPlaying(song), aiOn && this._aiCard(Boolean(song)), shots.length && this._shotsCard(shots, !song),
            !song && !shots.length && features.length && this._glanceCard(features.slice(0, aiOn ? 3 : 4), gen)]
            .filter((c): c is Gtk.Box => c instanceof Gtk.Widget).slice(0, 3);
        if (cards.length) {
            const row = new Gtk.Box({spacing: 8, homogeneous: cards.length < 3});
            cards.forEach(c => row.pack_start(c, cards.length < 3 || !c.get_style_context().has_class('home-shots'), true, 0));
            box.add(row);
        }
        if (!box.get_children().length)
            this._say('Nothing to show yet. Switch on the features you want in Settings.', ['Open Settings', this._openSettings('features')]);
    }

    _topRow(gen) {
        const ticks: (() => void)[] = [];
        const cards: Gtk.Widget[] = [this._weatherCard(gen), this._systemCard(ticks), this._timerCard(ticks)].filter(c => c !== null);
        const row = addClass(new Gtk.Box({spacing: 8, homogeneous: true}), 'home-top');
        cards.forEach(c => row.add(c));
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            if (gen !== this._homeGen || !this.win)
                return GLib.SOURCE_REMOVE;
            ticks.forEach(f => f());
            return GLib.SOURCE_CONTINUE;
        });
        return row;
    }

    _weatherCard(gen) {
        const w = this.weather();
        if (!w || !w.on && !w.hint)
            return null;
        const card = addClass(vbox(6), 'home-card', 'weather');
        if (!w.on) {
            addClass(card, 'weather-hint');
            const top = new Gtk.Box({spacing: 8});
            top.add(weatherIcon('partly-cloudy-day', 42));
            const words = vbox(0);
            words.valign = Gtk.Align.CENTER;
            words.add(addClass(label('Weather'), 'home-name'));
            words.add(addClass(label(placeName(w).split(',')[0], 'quiet', {max_width_chars: 12}), 'small'));
            top.pack_start(words, true, true, 0);
            const hide = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: 'Hide', valign: Gtk.Align.START}), 'tool-icon');
            hide.add(iconWidget('x', 14, 24));
            hide.connect('clicked', () => this._saveWeather({hint: false}));
            top.add(hide);
            card.add(top);
            card.add(addClass(label(w.auto ? 'Uses your system location or time zone. Change it in Settings' : 'For the city set in Settings', 'quiet',
                {wrap: true, ellipsize: Pango.EllipsizeMode.NONE, max_width_chars: 16, width_chars: 16, lines: 3}), 'small'));
            const show = addClass(new Gtk.Button({label: 'Show weather', valign: Gtk.Align.END, vexpand: true,
                tooltip_text: 'Gets the forecast from open-meteo.com'}), 'chip-button');
            show.connect('clicked', () => this._saveWeather({on: true}));
            card.add(show);
            this.focusTargets.set('weather-show', show);
            return card;
        }
        const fill = (f: Forecast | null, place: string, error: string | null = null) => {
            card.get_children().forEach(c => c.destroy());
            const top = new Gtk.Box({spacing: 6});
            top.add(weatherIcon(f?.icon ?? 'cloudy', 44));
            const now = vbox(0);
            now.valign = Gtk.Align.CENTER;
            now.add(addClass(label(f ? `${f.temp}°` : '–'), 'weather-now'));
            now.add(addClass(label(place.split(',')[0], 'quiet', {max_width_chars: 13}), 'small'));
            top.pack_start(now, true, true, 0);
            if (f) {
                const range = vbox(0);
                range.valign = Gtk.Align.CENTER;
                range.add(addClass(label(`↑ ${f.high}°`, 'quiet'), 'small'));
                range.add(addClass(label(`↓ ${f.low}°`, 'quiet'), 'small'));
                top.add(range);
            }
            card.add(top);
            card.tooltip_text = error ? `Weather: ${error}` : f ? `${place}\n${f.text}, ${f.temp}°` : place;
            const days = new Gtk.Box({spacing: 2, homogeneous: true, vexpand: true, valign: Gtk.Align.END});
            if (f) {
                for (const d of f.days.slice(1, 4)) {
                    const col = addClass(vbox(0), 'weather-day');
                    col.tooltip_text = `${d.day}: ${d.text}, ${d.high}° / ${d.low}°`;
                    col.add(addClass(label(d.day, 'quiet', {xalign: 0.5}), 'small'));
                    col.add(weatherIcon(d.icon, 26));
                    col.add(addClass(label(`${d.high}°`, null, {xalign: 0.5}), 'weather-high'));
                    days.add(col);
                }
            } else if (error) {
                const help = vbox(4);
                help.valign = Gtk.Align.END;
                help.add(addClass(label('Weather unavailable', 'quiet', {xalign: 0.5}), 'small'));
                const fix = addClass(new Gtk.Button({label: 'Choose a city'}), 'chip-button');
                fix.connect('clicked', this._openSettings('weather'));
                help.add(fix);
                days.add(help);
            } else {
                days.add(addClass(label('Getting the weather…', 'quiet', {xalign: 0.5}), 'small'));
            }
            card.add(days);
            card.show_all();
        };
        const known = this.sky.knownPlace(w);
        const last = known ? lastForecast(known) : null;
        fill(last, known?.place || placeName(w));
        this.sky.whereFor(w).then(where => {
            if (!where)
                throw new Error('Could not find your location. Choose a city in Settings');
            return this.sky.forecast(where).then(f => {
                if (gen === this._homeGen && this.win && f !== last)
                    fill(f, where.place);
            });
        }).catch(e => {
            if (gen === this._homeGen && this.win && !last)
                fill(null, placeName(w), e.message);
        });
        return card;
    }

    _saveWeather(change: Partial<WeatherConfig>) {
        const c = loadConfig();
        saveConfig({...c, weather: {...c.weather, ...change}});
        const w = this.weather();
        if (w)
            this.weather = () => ({...w, ...change});
        this._show(this.view);
    }

    _systemCard(ticks: (() => void)[]) {
        const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: 'Open System'}), 'home-card', 'system-card');
        const box = new Gtk.Box({spacing: 10});
        const rings = dial(70, 7);
        box.add(rings.widget);
        const legend = vbox(4);
        legend.valign = Gtk.Align.CENTER;
        const hex = (rgb: number[]) => `#${rgb.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
        const line = (name: string, rgb: number[]) => {
            const row = new Gtk.Box({spacing: 6});
            const value = addClass(label(''), 'system-value');
            row.add(value);
            row.add(addClass(label(name, 'quiet'), 'small'));
            legend.add(row);
            return {set: (text: string) => value.set_markup(`<span foreground="${hex(rgb)}">${text}</span>`)};
        };
        const cpu = line('CPU', CPU_COLOR), memory = line('Memory', MEMORY_COLOR);
        let battery: {set: (text: string) => void} | null = null, batteryColor = BATTERY_COLOR;
        box.pack_start(legend, true, true, 0);
        b.add(box);
        let n = 0;
        const update = () => {
            try {
                const s = readSystem();
                if (s.battery !== null && !battery) {
                    batteryColor = s.battery < 0.2 && !/charg|full/i.test(s.charging) ? LOW_COLOR : BATTERY_COLOR;
                    battery = line('Battery', batteryColor);
                    legend.show_all();
                }
                const pct = (v: number) => `${Math.round(v * 100)}%`;
                cpu.set(pct(s.cpu));
                memory.set(pct(s.memory));
                if (battery && s.battery !== null)
                    battery.set(pct(s.battery));
                rings.set([{frac: s.cpu, from: CPU_COLOR}, {frac: s.memory, from: MEMORY_COLOR},
                    ...s.battery !== null ? [{frac: s.battery, from: batteryColor}] : [{frac: s.disk, from: BATTERY_COLOR}]]);
                b.tooltip_text = [`Processor ${pct(s.cpu)}`, `Memory ${s.used.toFixed(1)} of ${s.total.toFixed(1)} GiB`,
                    s.battery !== null ? `Battery ${pct(s.battery)}, ${s.charging}` : `Disk ${pct(s.disk)}, ${Math.round(s.free)} GB free`,
                    'Open System'].join('\n');
            } catch {
                cpu.set('–');
                memory.set('–');
            }
        };
        update();
        ticks.push(() => {
            if (++n % 2 === 0)
                update();
        });
        b.connect('clicked', () => {
            this.showAction(this.actions.find(a => a.type === 'system') ?? {name: 'System', type: 'system', value: '', icon: 'cpu', enabled: true});
        });
        this.focusTargets.set('system', b);
        return b;
    }

    _timerCard(ticks: (() => void)[]) {
        const card = addClass(vbox(8), 'home-card', 'timer-card');
        let running: boolean | null = null, ring: ReturnType<typeof dial> | null = null, sub: Gtk.Label | null = null;
        const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        const progress = () => {
            const left = timerLeft();
            ring?.set([{frac: 1 - left / timer.total, from: FOCUS_FROM, to: FOCUS_TO}], mmss(left));
        };
        const fill = () => {
            running = Boolean(timer.id);
            card.get_children().forEach(c => c.destroy());
            const top = new Gtk.Box({spacing: 10});
            ring = dial(66, 7);
            const face = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: running ? 'Focusing' : 'Focus for 25 minutes'}), 'dial-button');
            face.add(ring.widget);
            face.connect('clicked', () => {
                if (!timer.id) {
                    startTimer(25);
                    fill();
                }
            });
            top.add(face);
            const words = vbox(1);
            words.valign = Gtk.Align.CENTER;
            words.add(addClass(label(running ? 'Focusing' : 'Focus'), 'timer-title'));
            const ends = GLib.DateTime.new_now_local().add_seconds(timerLeft())?.format('%H:%M') ?? '';
            const done = focusToday();
            sub = addClass(label(running ? `Ends ${ends}` : done ? `${done} min today` : 'Tap to start', 'quiet', {max_width_chars: 14}), 'small');
            words.add(sub);
            top.pack_start(words, true, true, 0);
            card.add(top);
            const pills = new Gtk.Box({spacing: 4, homogeneous: !running, valign: Gtk.Align.END, vexpand: true});
            if (running) {
                progress();
                const stop = addClass(new Gtk.Button({label: 'Stop', hexpand: true}), 'chip-button');
                stop.connect('clicked', () => { stopTimer(); fill(); });
                pills.add(stop);
                this.focusTargets.set('timer-stop', stop);
            } else {
                ring.set([{frac: 0, from: FOCUS_FROM, to: FOCUS_TO}], '', 'play');
                for (const m of [25, 45, 90]) {
                    const go = addClass(new Gtk.Button({label: `${m}m`, tooltip_text: `Focus for ${m} minutes`}), 'chip-button');
                    go.connect('clicked', () => { startTimer(m); fill(); });
                    pills.add(go);
                    this.focusTargets.set(`timer-${m}`, go);
                }
            }
            card.add(pills);
            card.show_all();
        };
        fill();
        ticks.push(() => {
            if (Boolean(timer.id) !== running)
                fill();
            else if (running)
                progress();
        });
        return card;
    }

    _welcome() {
        const card = addClass(vbox(12), 'home-card', 'welcome');
        const head = new Gtk.Box({spacing: 12});
        const face = addClass(new Gtk.DrawingArea({width_request: 52, height_request: 44, valign: Gtk.Align.CENTER}), 'welcome-face');
        face.connect('draw', (w, cr) => {
            const c = w.get_style_context().get_color(w.get_state_flags()), W = 52, H = 44, r = 14;
            cr.newSubPath();
            cr.arc(W - r, r, r, -Math.PI / 2, 0);
            cr.arc(W - r, H - r, r, 0, Math.PI / 2);
            cr.arc(r, H - r, r, Math.PI / 2, Math.PI);
            cr.arc(r, r, r, Math.PI, 1.5 * Math.PI);
            cr.closePath();
            cr.setSourceRGBA(c.red, c.green, c.blue, 0.09);
            cr.fill();
            cr.translate(26, 23);
            cr.scale(1.25, 1.25);
            drawFace(cr, 0, 0, {ink: c.red}, 1, {mood: 'hover'});
            cr.$dispose();
            return false;
        });
        head.add(face);
        const words = vbox(2);
        words.valign = Gtk.Align.CENTER;
        words.add(addClass(label('Hi, I’m Ledge'), 'welcome-title'));
        words.add(label('I keep your dev status close. Let’s get you set up.', 'quiet', {max_width_chars: 52}));
        head.pack_start(words, true, true, 0);
        const close = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: 'Hide the welcome', valign: Gtk.Align.START}), 'tool-icon');
        close.add(iconWidget('x', 15));
        close.connect('clicked', () => {
            setWelcomed(true);
            this._show(this.tabs[0]);
        });
        this.focusTargets.set('welcome-done', close);
        head.add(close);
        card.add(head);
        const found = this.aiRows().map(r => r.title);
        let shortcut = '';
        try {
            shortcut = getShortcut();
        } catch {
        }
        const steps = new Gtk.Box({spacing: 8, homogeneous: true});
        const step = (n, title, sub, done, section) => {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: `${title}: open Settings`}), 'step');
            if (done)
                addClass(b, 'done');
            const inner = new Gtk.Box({spacing: 10});
            const badge = addClass(new Gtk.Box({width_request: 22, height_request: 22, valign: Gtk.Align.CENTER, halign: Gtk.Align.CENTER}), 'step-badge');
            badge.set_center_widget(done ? iconWidget('check', 13, 22) : addClass(label(`${n}`, null, {xalign: 0.5, width_chars: 2}), 'step-number'));
            inner.add(badge);
            const text = vbox(0);
            text.add(addClass(label(title, null, {max_width_chars: 14}), 'home-name'));
            text.add(addClass(label(sub, 'quiet', {max_width_chars: 17}), 'small'));
            inner.pack_start(text, true, true, 0);
            b.add(inner);
            b.connect('clicked', () => { this.close(); this.onSettings(section); });
            steps.add(b);
        };
        step(1, 'Pick features', 'Tabs and quick actions', false, 'features');
        step(2, 'AI tools', found.length ? `Found ${found.slice(0, 2).join(' and ')}` : 'Turn on yours', found.length > 0, 'ai');
        step(3, 'Shortcut', shortcut ? 'Ready to use' : 'Open from the keyboard', Boolean(shortcut), 'behavior');
        card.add(steps);
        return card;
    }

    _shotsCard(items, wide = false) {
        const card = addClass(vbox(0), 'home-card', 'home-shots');
        const grid = new Gtk.Grid({column_spacing: 6, row_spacing: 6, halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER, vexpand: true});
        const W = wide ? 84 : 70, H = wide ? 52 : 50, columns = wide ? 3 : 2;
        items.forEach((item, i) => {
            const image = imageOf(item)!;
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: 'Copy this image'}), 'shot');
            const area = new Gtk.DrawingArea({width_request: W, height_request: H});
            let scaled: GdkPixbuf.Pixbuf | null = null;
            area.connect('draw', (w, cr) => {
                const r = 8;
                cr.newSubPath();
                cr.arc(W - r, r, r, -Math.PI / 2, 0);
                cr.arc(W - r, H - r, r, 0, Math.PI / 2);
                cr.arc(r, H - r, r, Math.PI / 2, Math.PI);
                cr.arc(r, r, r, Math.PI, 1.5 * Math.PI);
                cr.closePath();
                cr.clip();
                const f = w.get_scale_factor(), k = Math.max(W / image.get_width(), H / image.get_height());
                const sc = scaled ??= image.scale_simple(Math.max(1, Math.round(image.get_width() * k * f)),
                    Math.max(1, Math.round(image.get_height() * k * f)), GdkPixbuf.InterpType.BILINEAR)!;
                cr.scale(1 / f, 1 / f);
                Gdk.cairo_set_source_pixbuf(cr, sc, (W * f - sc.get_width()) / 2, (H * f - sc.get_height()) / 2);
                cr.paint();
                cr.$dispose();
                return false;
            });
            b.add(area);
            b.connect('clicked', () => this._copy(item));
            this.focusTargets.set(`shot:${item.id}`, b);
            grid.attach(b, i % columns, Math.floor(i / columns), 1, 1);
        });
        card.add(grid);
        return card;
    }

    _glanceValue(a, gen, set) {
        const old = glanced.get(a.type);
        set(old?.text ?? '…');
        if (old && Date.now() - old.at < 15000)
            return;
        glance(a).catch(() => 'Not available').then(text => {
            glanced.set(a.type, {text, at: Date.now()});
            if (gen === this._homeGen && this.win)
                set(text);
        });
    }

    _openFeature(a) {
        return () => this.showAction(a);
    }

    _glanceCard(features, gen) {
        const card = addClass(vbox(2), 'home-card');
        for (const a of features) {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: `Open ${a.name}`}), 'home-line');
            const line = new Gtk.Box({spacing: 8});
            line.add(iconWidget(a.icon, 15, 18));
            line.pack_start(label(a.name, 'quiet', {max_width_chars: 10}), true, true, 0);
            const value = addClass(label('', null, {max_width_chars: 14, xalign: 1}), 'home-value');
            line.add(value);
            b.add(line);
            b.connect('clicked', this._openFeature(a));
            this.focusTargets.set(`glance:${a.type}`, b);
            card.add(b);
            this._glanceValue(a, gen, t => { value.label = t; });
        }
        return card;
    }

    _aiCard(song = false) {
        const tiles = this.aiTiles(), card = addClass(vbox(2), 'home-card');
        const open = () => this._show(this.tabs.find(x => x.id === 'ai'));
        if (!tiles.length) {
            const state = this.usageState();
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE}), 'home-line');
            b.add(label(state === 'loading' ? 'Checking AI usage…' : state === 'error' ? 'Could not read AI usage' : 'No AI usage yet', 'quiet'));
            b.connect('clicked', open);
            card.add(b);
            return card;
        }
        const roomy = tiles.length < (song ? 3 : 4);
        for (const t of tiles) {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: `${t.title}: ${t.value}\n${t.sub}`}), 'home-line');
            const box = vbox(4), top = new Gtk.Box({spacing: 8});
            top.add(iconWidget(t.icon, 15, 18));
            top.pack_start(label(t.title, 'home-name', {max_width_chars: 12}), true, true, 0);
            top.add(addClass(label(t.value, null, {width_chars: 4, xalign: 1}), 'home-value'));
            box.add(top);
            if (t.used !== undefined)
                box.add(thinBar(t.used / 100, true).widget);
            if (roomy && t.sub)
                box.add(addClass(label(t.sub, 'quiet', {max_width_chars: 24}), 'small'));
            b.add(box);
            b.connect('clicked', open);
            this.focusTargets.set(`ai:${t.icon}`, b);
            card.add(b);
        }
        return card;
    }

    _nowPlaying(p) {
        const m = this.media!, card = addClass(vbox(8), 'home-card', 'home-song');
        const glow = m.cover(p) ? coverTheme(m.cover(p)) : null;
        card.connect('draw', (w, cr) => {
            if (!glow)
                return false;
            const width = w.get_allocated_width(), height = w.get_allocated_height(), r = 16;
            cr.newSubPath();
            cr.arc(width - r, r, r, -Math.PI / 2, 0);
            cr.arc(width - r, height - r, r, 0, Math.PI / 2);
            cr.arc(r, height - r, r, Math.PI / 2, Math.PI);
            cr.arc(r, r, r, Math.PI, 1.5 * Math.PI);
            cr.closePath();
            const g = new Cairo.LinearGradient(0, 0, width, height);
            const [a, b] = [glow.fill[0], glow.fill[glow.fill.length - 1]];
            g.addColorStopRGBA(0, a[0] * 1.6, a[1] * 1.6, a[2] * 1.6, 0.55);
            g.addColorStopRGBA(1, b[0], b[1], b[2], 0.25);
            cr.setSource(g);
            cr.fill();
            cr.$dispose();
            return false;
        });
        const top = new Gtk.Box({spacing: 12});
        const size = 72, art = new Gtk.DrawingArea({width_request: size, height_request: size});
        art.connect('draw', (w, cr) => {
            const c = w.get_style_context().get_color(w.get_state_flags()), r = 12;
            cr.newSubPath();
            cr.arc(size - r, r, r, -Math.PI / 2, 0);
            cr.arc(size - r, size - r, r, 0, Math.PI / 2);
            cr.arc(r, size - r, r, Math.PI / 2, Math.PI);
            cr.arc(r, r, r, Math.PI, 1.5 * Math.PI);
            cr.closePath();
            cr.clip();
            if (!drawCover(cr, m.cover(p), size / 2, size / 2, size, false, 1)) {
                cr.setSourceRGBA(c.red, c.green, c.blue, 0.1);
                cr.paint();
                paintIcon(cr, 'music', size / 2, size / 2, 26, [c.red, c.green, c.blue], 0.7);
            }
            cr.$dispose();
            return false;
        });
        const cover = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: 'Open the player', valign: Gtk.Align.CENTER}), 'cover', 'song-open');
        cover.add(art);
        cover.connect('clicked', () => this._show(MUSIC));
        this.focusTargets.set('song', cover);
        top.add(cover);
        const side = vbox(1);
        side.valign = Gtk.Align.CENTER;
        side.tooltip_text = [p.meta.title, p.meta.artist, p.identity].filter(Boolean).join('\n');
        const head = new Gtk.Box({spacing: 6});
        head.pack_start(addClass(label(p.meta.title, null, {max_width_chars: 12}), 'song-title'), true, true, 0);
        const playing = p.status === 'Playing';
        const eq = new Gtk.DrawingArea({width_request: 14, height_request: 14, valign: Gtk.Align.CENTER});
        let phase = 0;
        eq.connect('draw', (w, cr) => {
            const c = w.get_style_context().get_color(w.get_state_flags());
            cr.setSourceRGBA(c.red, c.green, c.blue, playing ? 0.9 : 0.35);
            [0, 1, 2].forEach(i => {
                const h = playing ? 4 + 9 * Math.abs(Math.sin(phase * (0.9 + 0.35 * i) + i * 1.7)) : 3;
                cr.rectangle(1 + i * 5, 14 - h, 3, h);
            });
            cr.fill();
            cr.$dispose();
            return false;
        });
        head.add(eq);
        side.add(head);
        side.add(label(p.skipping ? 'Skipping…' : p.meta.artist || p.identity, 'quiet', {max_width_chars: 14}));
        const controls = new Gtk.Box({spacing: 4, margin_top: 6});
        const control = (key, icon, tip, run, can, main = false) => {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: tip, sensitive: can, valign: Gtk.Align.CENTER}),
                main ? 'play-small' : 'control-small');
            b.add(iconWidget(icon, main ? 16 : 15));
            b.connect('clicked', run);
            this.focusTargets.set(key, b);
            controls.add(b);
        };
        control('previous', 'skip-back', 'Previous', () => m.previous(p), p.CanGoPrevious !== false);
        control('play', playing ? 'pause' : 'play', playing ? 'Pause' : 'Play', () => m.playPause(p),
            playing ? p.CanPause !== false : p.CanPlay !== false, true);
        control('next', 'skip-forward', 'Next', () => m.next(p), p.CanGoNext !== false);
        side.add(controls);
        top.pack_start(side, true, true, 0);
        card.add(top);
        const tick = [() => { phase += 0.35; eq.queue_draw(); }];
        if (p.meta.length > 0) {
            const bar = thinBar();
            const seek = new Gtk.EventBox({tooltip_text: 'Jump in the song'});
            seek.add(bar.widget);
            if (p.CanSeek !== false) {
                seek.connect('button-press-event', (w, ev) => {
                    const [, x] = gdkEvent(ev).get_coords();
                    m.seek(Math.max(0, Math.min(1, x / w.get_allocated_width())) * p.meta.length, p);
                    return true;
                });
            }
            card.add(seek);
            const times = addClass(new Gtk.Box(), 'song-times');
            const at = label('', 'time');
            times.add(at);
            times.pack_end(label(clock(p.meta.length), 'time'), false, false, 0);
            card.add(times);
            const show = () => {
                const pos = m.position(p);
                at.label = clock(pos);
                bar.set(pos / p.meta.length);
            };
            show();
            tick.push(show);
            m.syncPosition(p);
        }
        this._musicTick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
            if (playing)
                tick.forEach(f => f());
            return GLib.SOURCE_CONTINUE;
        });
        return card;
    }

    _music() {
        const m = this.media, p = m?.current;
        if (!p && this.only) {
            this.close();
            return;
        }
        if (!p) {
            this._say('Nothing is playing. Start music in Spotify, a browser or another player.');
            return;
        }
        if (this.lyrics && this.lyricsOn) {
            const follow = this._lyricsView(p);
            this._musicTick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                follow(m.position(p));
                return GLib.SOURCE_CONTINUE;
            });
            m.syncPosition(p);
            return;
        }
        const head = addClass(new Gtk.Box({spacing: 14}), 'song');
        const art = new Gtk.DrawingArea({width_request: 76, height_request: 76, valign: Gtk.Align.CENTER});
        art.connect('draw', (w, cr) => {
            const c = w.get_style_context().get_color(w.get_state_flags());
            if (!drawCover(cr, m.cover(p), 38, 38, 76, false, 1)) {
                cr.newSubPath();
                cr.arc(38, 38, 38, 0, 2 * Math.PI);
                cr.setSourceRGBA(c.red, c.green, c.blue, 0.08);
                cr.fill();
                paintIcon(cr, 'music', 38, 38, 26, [c.red, c.green, c.blue], 0.7);
            }
            cr.$dispose();
            return false;
        });
        if (this.lyrics) {
            const cover = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, valign: Gtk.Align.CENTER,
                tooltip_text: this.lyricsOn ? 'Hide lyrics' : 'Lyrics'}), 'cover');
            cover.add(art);
            cover.connect('clicked', () => {
                this.lyricsOn = !this.lyricsOn;
                this._show(this.view);
                this.focusTargets.get('cover')?.grab_focus();
            });
            this.focusTargets.set('cover', cover);
            head.add(cover);
        } else {
            head.add(art);
        }
        const words = vbox(2);
        words.valign = Gtk.Align.CENTER;
        words.add(addClass(label(p.meta.title, null, {max_width_chars: 22}), 'title'));
        if (p.skipping)
            words.add(label('Skipping…', 'quiet', {max_width_chars: 26}));
        else if (p.meta.artist)
            words.add(label(p.meta.artist, 'quiet', {max_width_chars: 26}));
        const players = m.list;
        if (players.length > 1) {
            const pick = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, halign: Gtk.Align.START, tooltip_text: 'Choose the player'}), 'player');
            const box = new Gtk.Box({spacing: 4});
            box.add(label(p.identity));
            box.add(iconWidget('chevron-down', 14, 16));
            pick.add(box);
            pick.connect('clicked', () => {
                const menu = this.menu = addClass(new Gtk.Menu(), 'qa-menu');
                menu.attach_to_widget(pick, null);
                for (const other of players) {
                    const item = new Gtk.MenuItem({label: `${other.identity}: ${other.meta.title}`});
                    item.connect('activate', () => m.choose(other.name));
                    menu.append(item);
                }
                menu.connect('deactivate', () => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                    if (this.menu === menu)
                        this.menu = null;
                    return GLib.SOURCE_REMOVE;
                }));
                menu.show_all();
                menu.popup_at_widget(pick, Gdk.Gravity.SOUTH_WEST, Gdk.Gravity.NORTH_WEST, null);
            });
            words.add(pick);
            this.focusTargets.set('player', pick);
        } else {
            words.add(addClass(label(p.identity, 'quiet'), 'small'));
        }
        head.pack_start(words, true, true, 0);
        this.area.add(head);

        const length = p.meta.length / 1e6, at = label('', 'time', {width_chars: 5, xalign: 1}), total = label(clock(p.meta.length), 'time', {width_chars: 5, xalign: 0});
        const bar = new Gtk.Scale({orientation: Gtk.Orientation.HORIZONTAL, draw_value: false, hexpand: true,
            adjustment: new Gtk.Adjustment({lower: 0, upper: Math.max(1, length), step_increment: 5, page_increment: 15}),
            sensitive: length > 0 && p.CanSeek !== false, tooltip_text: 'Jump in the song'});
        addClass(bar, 'seek');
        const show = () => {
            const pos = m.position(p);
            at.label = clock(pos);
            if (!this.seeking)
                bar.set_value(pos / 1e6);
        };
        bar.connect('button-press-event', () => { this.seeking = true; return false; });
        bar.connect('button-release-event', () => {
            this.seeking = false;
            m.seek(bar.get_value() * 1e6, p);
            return false;
        });
        bar.connect('change-value', (_b, scroll, value) => {
            if (!this.seeking)
                m.seek(value * 1e6, p);
            at.label = clock(value * 1e6);
            return false;
        });
        const row = addClass(new Gtk.Box({spacing: 8}), 'progress');
        row.add(at);
        row.pack_start(bar, true, true, 0);
        row.add(total);
        if (length > 0)
            this.area.add(row);
        show();

        const buttons = addClass(new Gtk.Box({spacing: 10, halign: Gtk.Align.CENTER}), 'controls');
        const button = (key, icon, tip, run, {on = false, can = true, main = false} = {}) => {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: tip, sensitive: can, valign: Gtk.Align.CENTER}), main ? 'play' : 'control');
            if (on)
                addClass(b, 'on');
            b.add(iconWidget(icon, main ? 20 : 17));
            b.connect('clicked', () => {
                run();
            });
            this.focusTargets.set(key, b);
            buttons.add(b);
            return b;
        };
        const playing = p.status === 'Playing';
        if (p.Shuffle !== undefined)
            button('shuffle', 'shuffle', p.Shuffle ? 'Shuffle is on' : 'Shuffle is off', () => m.setShuffle(!p.Shuffle, p), {on: p.Shuffle, can: p.CanControl !== false});
        button('previous', 'skip-back', 'Previous', () => m.previous(p), {can: p.CanGoPrevious !== false});
        const play = button('play', playing ? 'pause' : 'play', playing ? 'Pause' : 'Play', () => m.playPause(p),
            {main: true, can: playing ? p.CanPause !== false : p.CanPlay !== false});
        button('next', 'skip-forward', 'Next', () => m.next(p), {can: p.CanGoNext !== false});
        if (p.LoopStatus !== undefined) {
            const loop = p.LoopStatus ?? 'None';
            button('loop', loop === 'Track' ? 'repeat-1' : 'repeat', {None: 'Repeat is off', Playlist: 'Repeating the list', Track: 'Repeating this song'}[loop] ?? 'Repeat',
                () => m.cycleLoop(p), {on: loop !== 'None', can: p.CanControl !== false});
        }
        this.area.add(buttons);
        this.focusTargets.set('play', play);

        this._musicTick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            show();
            return GLib.SOURCE_CONTINUE;
        });
        m.syncPosition(p);
    }

    _lyricsView(p) {
        const key = `${p.meta.artist}\n${p.meta.title}`, m = this.media!;
        this._lyricsShown = p;
        this._lyricsKey = key;
        const scroll = new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.EXTERNAL,
            min_content_height: 230, max_content_height: 230});
        const lines = addClass(vbox(0), 'lines');
        scroll.add(lines);
        const stage = addClass(new Gtk.Overlay(), 'lyrics');
        stage.add(scroll);
        const back = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: 'Back',
            halign: Gtk.Align.START, valign: Gtk.Align.START}), 'tool-icon', 'back');
        back.add(iconWidget('chevron-left', 17));
        back.connect('clicked', () => {
            this.lyricsOn = false;
            this._show(this.view);
            this.focusTargets.get('cover')?.grab_focus();
        });
        stage.add_overlay(back);
        this.focusTargets.set('back', back);
        this.area.add(stage);
        let rows: Gtk.Widget[] = [], now = -2, answer = this._lyrics?.key === key ? this._lyrics.answer : undefined;
        const centred = (text: string, cls: string | null = null) => label(text, cls, {wrap: true, ellipsize: Pango.EllipsizeMode.NONE, xalign: 0.5,
            justify: Gtk.Justification.CENTER, max_width_chars: 26});
        const note = text => {
            lines.get_children().forEach(c => c.destroy());
            const l = centred(text, 'note');
            l.set({vexpand: true, valign: Gtk.Align.CENTER, height_request: 220});
            lines.add(l);
            lines.show_all();
        };
        let glide = 0;
        const brightness = (k, i) => [1, 0.6, 0.4, 0.25][Math.abs(k - i)] ?? 0.15;
        const follow = (pos, jump = false) => {
            if (!answer?.synced || !rows.length)
                return;
            const i = lineAt(answer.lines, pos + 250000);
            if (i === now)
                return;
            now = i;
            rows.forEach((r, k) => r.get_style_context()[k === i ? 'add_class' : 'remove_class']('now'));
            const row = rows[Math.max(0, i)], adj = scroll.get_vadjustment();
            const target = () => {
                const a = row.get_allocation();
                return Math.max(0, Math.min(adj.get_upper() - adj.get_page_size(), a.y + a.height / 2 - adj.get_page_size() / 2));
            };
            if (glide)
                scroll.remove_tick_callback(glide);
            glide = 0;
            const fromY = adj.get_value(), fromO = rows.map(r => r.opacity);
            if (jump || !Gtk.Settings.get_default()!.gtk_enable_animations) {
                rows.forEach((r, k) => { r.opacity = brightness(k, i); });
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => { adj.set_value(target()); return GLib.SOURCE_REMOVE; });
                return;
            }
            let start = 0;
            glide = scroll.add_tick_callback((_w, clock) => {
                const t = clock.get_frame_time();
                start ||= t;
                const p = Math.min(1, (t - start) / 1000 / 560), e = 1 - (1 - p) ** 3;
                adj.set_value(fromY + (target() - fromY) * e);
                rows.forEach((r, k) => { r.opacity = fromO[k] + (brightness(k, i) - fromO[k]) * e; });
                if (p < 1)
                    return GLib.SOURCE_CONTINUE;
                glide = 0;
                return GLib.SOURCE_REMOVE;
            });
        };
        const fill = () => {
            if (answer === undefined)
                return note('Finding the lyrics…');
            if (!answer)
                return note('No lyrics found for this song.');
            if (answer.instrumental || !answer.lines.length)
                return note('This song has no words.');
            lines.get_children().forEach(c => c.destroy());
            const pad = () => lines.add(new Gtk.Box({height_request: answer.synced ? 100 : 40}));
            pad();
            rows = answer.lines.map(l => {
                if (!answer.synced) {
                    const plain = centred(l.text || ' ', 'lyric-plain');
                    lines.add(plain);
                    return plain;
                }
                const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: `Jump to ${clock(l.time)}`}), 'lyric');
                b.add(centred(l.text || '♪'));
                b.connect('clicked', () => m.seek(l.time, p));
                lines.add(b);
                return b;
            });
            pad();
            if (!answer.synced)
                rows = [];
            lines.show_all();
            now = -2;
            rows.forEach(r => { r.opacity = 0.15; });
            follow(m.position(p), true);
        };
        fill();
        if (answer === undefined) {
            lyricsFor(p.meta).then(a => {
                this._lyrics = {key, answer: a};
                if (this.win && stage.get_parent() && this.media?.current === p) {
                    answer = a;
                    fill();
                }
            });
        }
        return follow;
    }

    _use(action) {
        this.destroy();
        this.run?.(action);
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

    _commands() {
        const pages = [['features', 'Features'], ['dev', 'Dev'], ['appearance', 'Appearance'], ['behavior', 'Behavior'],
            ['media', 'Music and clipboard'], ['ai', 'AI usage'], ['weather', 'Weather']];
        return [
            ...timer.id ? [{key: 'cmd:stop', tile: 'timer', title: 'Stop focus', stay: true, run: () => stopTimer()}]
                : [25, 45, 90].map(m => ({key: `cmd:focus:${m}`, tile: 'timer', title: `Focus for ${m} min`, run: () => startTimer(m)})),
            ...this.dev.map(a => ({key: `dev:${a.type}`, tile: a.icon, title: a.name, sub: 'Dev', here: true, run: () => this.showAction(a)})),
            ...this.tabs.map(t => ({key: `tab:${t.id}`, tile: t.icon, title: t.name, sub: 'Tab', here: true, run: () => this._show(t)})),
            ...this.actions.filter(a => !isCard(a)).map(a => ({key: `quick:${a.name}`, tile: a.icon, title: a.name, sub: 'Action', here: true, run: () => this._use(a)})),
            ...pages.map(([id, name]) => ({key: `cmd:settings:${id}`, tile: 'settings', title: id === 'features' ? 'Settings' : `${name} settings`,
                run: () => this.onSettings(id)})),
        ];
    }

    _remember(key) {
        if (typeof key !== 'string')
            return;
        const state = loadState();
        saveState({...state, recent: [key, ...state.recent.filter(k => k !== key)].slice(0, 8)});
    }

    async _runRow(r) {
        this._remember(r.key);
        if (r.here) {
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

    _loadRows() {
        const pending = this.loadingRows = new Set(this.info.filter(a => ['projects', 'ports', 'git', 'docker'].includes(a.type)));
        for (const a of pending) {
            CARDS[a.type](a.value).then(data => {
                if (pending !== this.loadingRows)
                    return;
                const rows = (data.sections ?? []).flatMap(section => section.rows.filter(r => r.run || r.ports).map(r => ({
                    ...r, key: JSON.stringify([a.type, r.id ?? r.title, section.title]),
                    ...r.run ? {} : {here: true, run: () => this.showAction(a, section.tab, r.id)},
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
        const results = this.results ?? [], current = results[index];
        if (!current)
            return;
        this.selectedKey = current.key;
        for (const r of results)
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
        const focus = this.win?.get_focus();
        const focusedKey = this.results?.find(r => r.widget === focus)?.key;
        const clipKey = [...this.focusTargets].find(([, w]) => w === focus)?.[0];
        this.area.get_children().filter(c => c !== this.search).forEach(c => c.destroy());
        this.focusTargets.clear();
        const q = this.query;
        const commands = this._commands(), rows = this.info.flatMap(a => (this.rows.get(a) ?? []).map(r => ({tile: a.icon, ...r})));
        const recentKeys = loadState().recent;
        const rank = (r, text: string) => {
            const at = text.indexOf(q), recent = recentKeys.indexOf(r.key);
            return (at === 0 ? 0 : at > 0 && /\W/.test(text[at - 1]) ? 1 : 2) * 10 + (recent < 0 ? 9 : recent);
        };
        const matches = (list, text) => list.map(r => [r, text(r)]).filter(([, t]) => t.includes(q)).sort((a, b) => rank(a[0], a[1]) - rank(b[0], b[1])).map(([r]) => r);
        const all = [...commands, ...rows];
        const recent = recentKeys.map(k => all.find(r => r.key === k)).filter(Boolean).slice(0, 5);
        const pages = (r) => r.key.startsWith('cmd:settings:') && r.key !== 'cmd:settings:features' && q.length < 3;
        const found = q ? [...matches(commands.filter(r => !pages(r)), r => r.title.toLowerCase()), ...matches(rows, rowText)]
            : [...recent, ...['cmd:focus:25', 'cmd:stop', 'cmd:settings:features', 'dev:'].flatMap(k => commands.filter(r => r.key.startsWith(k)))
                .filter(r => !recent.includes(r)).slice(0, recent.length ? 3 : 6)];
        const copies = q && this.clipboardOn ? this.history.items.filter(i => searchText(i).includes(q)) : [];
        this.results = found.slice(0, 60).map(r => ({key: r.key, widget: this._line(r), activate: () => this._runRow(r)}));
        for (const item of copies.slice(0, 60 - this.results.length))
            this.results.push({key: item.id, widget: this._clip(item), activate: () => this._copy(item)});
        const heading = (text: string) => addClass(label(text, 'quiet'), 'group-name');
        const widgets = this.results.map(r => r.widget);
        if (!q && widgets.length) {
            if (recent.length)
                widgets.unshift(heading('Recent'));
            widgets.splice(recent.length ? recent.length + 1 : 0, 0, heading('Try'));
        }
        if (this.results.length)
            this.resultScroll = this._list(widgets);
        if (this.loadingRows?.size && q)
            this._say(`Searching ${[...this.loadingRows].map(a => a.name).join(', ')}…`);
        else if (!this.results.length)
            this._say(q ? 'Nothing matches.' : 'Search features, projects, ports and what you copied.');
        this.area.show_all();
        this._selectResult(Math.max(0, this.results.findIndex(r => r.key === this.selectedKey)));
        const restore = (clipKey && this.focusTargets.get(clipKey)) || this.results.find(r => r.key === focusedKey)?.widget;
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

    _copy(item) {
        this.history.copy(item);
        this.close();
    }

    _clips() {
        const items = this.history.items.toSorted((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false));
        if (!items.length) {
            this._say('Nothing here yet. Copy something and it shows up here.');
            return;
        }
        this._strip(items.slice(0, 60).map(i => this._clipCard(i)));
    }

    _confirmClear() {
        this._clear();
        const ids = new Set(this.history.items.filter(i => !i.pinned).map(i => i.id));
        this.confirmClear = true;
        this._say(`Clear ${ids.size} unpinned ${ids.size === 1 ? 'item' : 'items'} from the clipboard?`);
        const buttons = addClass(new Gtk.Box({spacing: 8, halign: Gtk.Align.END}), 'empty-actions');
        const cancel = new Gtk.Button({label: 'Cancel'}), confirm = new Gtk.Button({label: 'Clear all unpinned'});
        cancel.connect('clicked', () => this._show(this.view));
        confirm.connect('clicked', () => { this.history.clear(ids); this._show(this.view); });
        buttons.add(cancel);
        buttons.add(confirm);
        this.area.add(buttons);
        this.area.show_all();
        cancel.grab_focus();
    }

    _strip(cards) {
        const row = addClass(new Gtk.Box({spacing: 10}), 'strip');
        cards.forEach(c => row.add(c));
        const scroll = new Gtk.ScrolledWindow({vscrollbar_policy: Gtk.PolicyType.NEVER, hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            propagate_natural_height: true});
        scroll.add(row);
        scroll.connect('scroll-event', (_w, ev) => {
            const adj = scroll.get_hadjustment();
            const e = gdkEvent(ev), [, dx, dy] = e.get_scroll_deltas();
            const [okDir, dir] = e.get_scroll_direction();
            let step = dy || dx;
            if (okDir)
                step = {[Gdk.ScrollDirection.UP]: -1, [Gdk.ScrollDirection.DOWN]: 1, [Gdk.ScrollDirection.LEFT]: -1, [Gdk.ScrollDirection.RIGHT]: 1}[dir] ?? 0;
            if (!step)
                return false;
            adj.set_value(adj.get_value() + step * (okDir ? 120 : 60));
            return true;
        });
        row.set_focus_hadjustment(scroll.get_hadjustment());
        this.area.add(scroll);
        return scroll;
    }

    _clipCard(item) {
        const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE}), 'clip-card');
        const box = vbox(0);
        box.add(this._preview(item));
        b.add(box);
        const what = item.text?.trim().slice(0, 600) ?? item.files?.map(baseName).join('\n') ?? titleOf(item);
        b.tooltip_text = `${what}\n${item.pinned ? 'Pinned' : `Copied ${ago(item.time) === 'just now' ? 'just now' : `${ago(item.time)} ago`}`}`;
        b.connect('clicked', () => this._copy(item));
        b.connect('button-press-event', (_w, ev) => {
            if (gdkEvent(ev).get_button()[1] !== 3)
                return false;
            this._openMenu(item, b, ev);
            return true;
        });
        b.connect('popup-menu', () => {
            this._openMenu(item, b, null);
            return true;
        });
        const over = addClass(new Gtk.Overlay(), 'clip-row');
        over.add(b);
        const more = addClass(new Gtk.Button({label: '⋯', tooltip_text: 'Clipboard item actions', relief: Gtk.ReliefStyle.NONE,
            halign: Gtk.Align.END, valign: Gtk.Align.START}), 'clip-more', 'on-card');
        more.get_accessible().set_name('Clipboard item actions');
        more.connect('clicked', () => this._openMenu(item, more, null));
        over.add_overlay(more);
        if (item.pinned) {
            const pin = addClass(new Gtk.Box({halign: Gtk.Align.START, valign: Gtk.Align.START}), 'card-pin');
            pin.add(iconWidget('pin', 12, 14));
            over.add_overlay(pin);
            over.set_overlay_pass_through(pin, true);
        }
        this.focusTargets.set(item.id, b);
        this.focusTargets.set(`menu:${item.id}`, more);
        return over;
    }

    _preview(item) {
        const W = 150, H = 110;
        let image = item.image;
        const path = item.type === 'files' && item.files.length === 1 ? pathOf(item.files[0]) : null;
        if (/\.(png|jpe?g|webp|gif|svg)$/i.test(path ?? '')) {
            try {
                image = GdkPixbuf.Pixbuf.new_from_file_at_size(path!, 2 * W, 2 * W);
            } catch {
            }
        }
        const c = new Gdk.RGBA();
        const color = item.type === 'color' && c.parse(item.text.trim());
        if (image || color) {
            const area = addClass(new Gtk.DrawingArea({width_request: W, height_request: H}), 'preview');
            let scaled: GdkPixbuf.Pixbuf | null = null;
            area.connect('draw', (w, cr) => {
                const r = 10;
                cr.newSubPath();
                cr.arc(W - r, r, r, -Math.PI / 2, 0);
                cr.arc(W - r, H - r, r, 0, Math.PI / 2);
                cr.arc(r, H - r, r, Math.PI / 2, Math.PI);
                cr.arc(r, r, r, Math.PI, 1.5 * Math.PI);
                cr.closePath();
                cr.clip();
                if (color) {
                    cr.setSourceRGBA(c.red, c.green, c.blue, c.alpha);
                    cr.paint();
                } else {
                    const f = w.get_scale_factor(), k = Math.max(W / image.get_width(), H / image.get_height());
                    const s = scaled ??= image.scale_simple(Math.max(1, Math.round(image.get_width() * k * f)),
                            Math.max(1, Math.round(image.get_height() * k * f)), GdkPixbuf.InterpType.BILINEAR)!;
                    cr.save();
                    cr.scale(1 / f, 1 / f);
                    Gdk.cairo_set_source_pixbuf(cr, s, (W * f - s.get_width()) / 2, (H * f - s.get_height()) / 2);
                    cr.paint();
                    cr.restore();
                }
                cr.$dispose();
                return false;
            });
            return area;
        }
        const tile = addClass(new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, width_request: W, height_request: H}), 'preview', 'tile');
        if (item.type === 'text') {
            const words = new Gtk.Label({label: item.text.trim().replace(/\s+/g, ' ').slice(0, 220), wrap: true, lines: 5,
                ellipsize: Pango.EllipsizeMode.END, xalign: 0, yalign: 0, max_width_chars: 18, width_chars: 18, valign: Gtk.Align.START});
            words.wrap_mode = Pango.WrapMode.WORD_CHAR;
            tile.add(addClass(words, 'excerpt'));
            return tile;
        }
        const icon = iconWidget(item.type === 'link' ? 'link' : KIND_ICON[item.type] ?? 'files', 26, 30);
        icon.valign = Gtk.Align.CENTER;
        icon.vexpand = true;
        tile.add(icon);
        if (item.type === 'link') {
            let host = '';
            try {
                host = GLib.Uri.parse(item.text.trim(), GLib.UriFlags.NONE).get_host()?.replace(/^www\./, '') ?? '';
            } catch {
            }
            if (host)
                tile.add(addClass(label(host, null, {max_width_chars: 15}), 'host'));
        } else if (item.type === 'files') {
            tile.add(addClass(label(titleOf(item), null, {max_width_chars: 15}), 'host'));
        }
        return tile;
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
            if (gdkEvent(ev).get_button()[1] !== 3)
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

    _thumb(item) {
        let image = item.image;
        const path = item.type === 'files' && item.files.length === 1 ? pathOf(item.files[0]) : null;
        if (/\.(png|jpe?g|webp|gif|svg)$/i.test(path ?? '')) {
            try {
                image = GdkPixbuf.Pixbuf.new_from_file_at_size(path!, 60, 60);
            } catch {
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
        if (this.history.items.some(i => !i.pinned))
            add('Clear all unpinned…', () => this._confirmClear());
        menu.connect('deactivate', () => {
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
        for (const [text, save] of [['Cancel', false], ['Save', true]] as const) {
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
