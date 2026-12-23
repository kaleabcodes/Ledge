import Gdk from 'gi://Gdk?version=3.0';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=3.0';
import Pango from 'gi://Pango';
import type {Action} from './config.js';
import {CARDS, REFRESH} from './cards.js';
import {paintIcon} from './icons.js';
import {gdkEvent, moveTo, prepare} from './place.js';

const CARD_W = 340, WIDE = {ports: 420, ai: 420}, MAX_H = 640, SEARCH_FROM = 9;

const css = (paper, ink, red, quiet = '.62', amber = '#f0a030') => `
.qa-window { background: transparent; }
.qa { background: ${paper}; color: rgb(${ink}); border-radius: 20px; border: 1px solid rgba(${ink},.14); padding: 8px; }
.qa * { color: inherit; background: none; border: none; box-shadow: none; text-shadow: none; outline-color: rgba(${ink},.6); }
.qa .head { padding: 4px 4px 4px 10px; }
.qa .title { font-weight: 600; font-size: 15px; }
.qa .quiet { color: rgba(${ink},${quiet}); font-size: 12px; }
.qa .section { color: rgba(${ink},${quiet}); font-size: 12px; padding: 10px 10px 4px; }
.qa .note { color: rgba(${ink},.82); font-size: 13px; padding: 8px 10px 6px; }
.qa .value { font-feature-settings: "tnum"; }
.qa .stat { font-size: 30px; font-weight: 600; font-feature-settings: "tnum"; }
.qa .tool { padding: 8px 10px; }
.qa .name { font-weight: 600; }
.qa .tool trough, .qa .tool progress { min-width: 10px; }
.qa .provider-title { font-size: 20px; font-weight: 700; }
.qa .limit-card { padding: 9px 12px; background: rgba(${ink},.055); border: 1px solid rgba(${ink},.10); border-radius: 12px; }
.qa .limit-title, .qa .chart-title { font-size: 13px; font-weight: 600; }
.qa .limit-card .figure { font-size: 20px; font-weight: 600; }
.qa .limit-card progress { background: rgb(${ink}); }
.qa .limit-card.near-limit progress { background: ${paper === '#262626' ? '#f4b780' : '#9a4f21'}; }
.qa .chart-box { padding: 9px 12px; background: rgba(${ink},.035); border-radius: 12px; }
.qa .chart-meta { color: rgba(${ink},.82); font-size: 12px; }
.qa.panel button.back { padding: 0 10px; color: rgba(${ink},.88); }
.qa .row { border-radius: 12px; padding: 2px 4px 2px 10px; min-height: 40px; }
.qa .row.plain { padding-right: 10px; }
.qa .row.hover { background: rgba(${ink},.07); }
.qa button { border-radius: 9px; padding: 0; min-height: 30px; min-width: 30px; color: rgba(${ink},${quiet}); }
.qa button:hover { background: rgba(${ink},.12); color: rgb(${ink}); }
.qa button:disabled { opacity: .35; }
.qa button.main, .qa button.main:hover { background: none; color: rgb(${ink}); }
.qa button.sure, .qa button.sure:hover { background: rgb(${ink}); color: ${paper}; padding: 0 10px; font-weight: 600; }
.qa button.stop, .qa button.stop:hover { color: ${red}; }
.qa button.stop.sure, .qa button.stop.sure:hover { background: ${red}; color: ${paper}; }
.qa trough { background: rgba(${ink},.13); border-radius: 3px; min-height: 5px; }
.qa progress { background: rgb(${ink}); border-radius: 3px; min-height: 5px; }
.qa entry, .qa textview { background: rgba(${ink},.07); caret-color: rgb(${ink}); }
.qa entry { border-radius: 10px; min-height: 34px; padding: 0 10px; margin: 2px 4px 4px; }
.qa textview { border-radius: 12px; }
.qa textview text { caret-color: rgb(${ink}); }
.qa .hint { color: rgba(${ink},.55); padding-left: 16px; }
.qa .chips { padding: 4px 4px 2px; }
.qa .chips button { min-height: 28px; padding: 0 9px; border-radius: 14px; background: rgba(${ink},.07); }
.qa .chips button:hover { background: rgba(${ink},.14); }
.qa .chips button.on { background: rgb(${ink}); color: ${paper}; }
.qa .chips .number { opacity: .65; font-size: 11px; font-feature-settings: "tnum"; }
.qa .owner { padding: 6px 8px; min-height: 36px; }
.qa .badge { background: rgba(${ink},.08); border-radius: 10px; min-width: 34px; min-height: 34px; padding: 2px; }
.qa .owner button.later { opacity: 0; }
.qa .owner.hover button.later, .qa .owner button.later:focus, .qa .owner button.later.sure { opacity: 1; }
.qa .owner button.port { min-width: 48px; min-height: 24px; padding: 0 5px; border-radius: 8px; background: rgba(${ink},.08); color: rgb(${ink}); font-size: 12px; font-weight: 600; font-feature-settings: "tnum"; }
.qa .owner button.port.web:hover { background: rgb(${ink}); color: ${paper}; }
.qa .owner button.port.fixed { background: none; }
.qa .chips.tight button { padding-left: 8px; padding-right: 8px; min-width: 18px; }
.qa.panel { background: none; border: none; padding: 0; }
.qa.panel .song { padding: 6px 4px 4px 6px; }
.qa.panel .song .title { font-size: 16px; font-weight: 700; }
.qa.panel .song .small { font-size: 11px; }
.qa.panel button.player { padding: 0 6px; min-height: 22px; border-radius: 8px; font-size: 11px; color: rgba(${ink},.7); }
.qa.panel button.player:hover, .qa.panel button.player:focus { background: rgba(${ink},.08); color: rgb(${ink}); }
.qa.panel button.cover { padding: 0; border-radius: 10px; border: none; background: none; box-shadow: none; }
.qa.panel button.cover:hover, .qa.panel button.cover:focus { background: rgba(${ink},.1); }
.qa.panel .lyrics { margin: 4px 0 6px; }
.qa.panel .lyrics button.back { margin: 2px; padding: 0; min-width: 32px; min-height: 32px; border-radius: 10px; background: rgba(${ink},.1); }
.qa.panel .lyrics .note { color: rgba(${ink},.6); }
.qa.panel button.lyric, .qa.panel .lyric-plain { padding: 5px 12px; border-radius: 10px; border: none; background: none; box-shadow: none; }
.qa.panel button.lyric label { font-size: 17px; font-weight: 700; color: rgb(${ink}); }
.qa.panel .lyric-plain { font-size: 15px; font-weight: 500; color: rgba(${ink},.85); padding: 3px 12px; }
.qa.panel button.lyric:hover { background: rgba(${ink},.06); }
.qa.panel .progress { padding: 10px 6px 2px; }
.qa.panel .progress .time { font-size: 11px; color: rgba(${ink},.65); font-feature-settings: "tnum"; }
.qa.panel scale.seek { padding: 6px 0; }
.qa.panel scale.seek trough { min-height: 4px; min-width: 40px; border: none; border-radius: 2px; background: rgba(${ink},.16); }
.qa.panel scale.seek highlight { min-height: 4px; border: none; border-radius: 2px; background: rgb(${ink}); }
.qa.panel scale.seek slider { min-width: 12px; min-height: 12px; margin: -5px; border: none; border-radius: 6px; box-shadow: none; background: rgb(${ink}); }
.qa.panel scale.seek:disabled highlight, .qa.panel scale.seek:disabled slider { background: rgba(${ink},.3); }
.qa.panel .controls { padding: 6px 0 4px; }
.qa.panel button.control { min-width: 38px; min-height: 38px; padding: 0; border-radius: 19px; color: rgba(${ink},.8); }
.qa.panel button.control:hover, .qa.panel button.control:focus { background: rgba(${ink},.1); color: rgb(${ink}); }
.qa.panel button.control.on { color: rgb(${ink}); background: rgba(${ink},.14); }
.qa.panel button.control:disabled { color: rgba(${ink},.25); }
.qa.panel button.play { min-width: 50px; min-height: 50px; padding: 0; border-radius: 25px; background: rgb(${ink}); color: ${paper}; }
.qa.panel button.play:hover, .qa.panel button.play:focus { background: rgba(${ink},.85); }
.qa.panel .views { background: rgba(${ink},.07); border-radius: 13px; padding: 3px; }
.qa.panel button.view { color: rgba(${ink},${quiet}); min-height: 30px; min-width: 40px; padding: 0; border-radius: 10px; }
.qa.panel button.view:hover, .qa.panel button.view:focus { color: rgb(${ink}); background: rgba(${ink},.07); }
.qa.panel button.view.on { color: ${paper}; background: rgb(${ink}); padding: 0 12px 0 10px; }
.qa.panel button.view.compact { min-width: 30px; }
.qa.panel .view-name { font-size: 13px; font-weight: 600; }
.qa.panel button.tool-icon { min-width: 32px; min-height: 32px; border-radius: 16px; }
.qa.panel .area { padding: 8px 0 0; }
.qa.panel .area entry { margin: 0 0 4px; }
.qa.panel button.pin { opacity: .4; }
.qa.panel button.pin:hover, .qa.panel button.pin:focus { opacity: 1; }
.qa.panel button.pin.on { opacity: 1; background: rgba(${ink},.14); }
.qa.panel button.ai { padding: 8px 10px; border-radius: 12px; color: rgb(${ink}); }
.qa.panel button.ai:hover, .qa.panel button.ai:focus { background: rgba(${ink},.07); }
.qa.panel button.ai .figure { font-size: 17px; font-weight: 600; font-feature-settings: "tnum"; }
.qa.panel button.ai trough, .qa.panel button.ai progress { min-height: 6px; min-width: 6px; }
.qa progressbar.warn progress { background: #faa840; }
.qa .group-name { font-size: 11px; font-weight: 600; margin: 8px 10px 2px; }
.qa .soon { color: ${amber}; font-size: 12px; font-weight: 600; }
.qa progressbar.full progress { background: #f56666; }
.qa.panel .line { min-height: 36px; padding: 0 10px; border-radius: 10px; color: rgb(${ink}); }
.qa.panel button.line:hover, .qa.panel button.line:focus { background: rgba(${ink},.07); }
.qa.panel .empty-actions { padding: 2px 10px 6px; }
.qa.panel .empty-actions button { color: rgb(${ink}); background: rgba(${ink},.09); padding: 0 10px; }
.qa.panel .empty-actions button:hover, .qa.panel .empty-actions button:focus { background: rgba(${ink},.17); }
.qa.panel .selected { background: rgba(${ink},.16); border-radius: 10px; }
.qa.panel .clip-more { opacity: .45; }
.qa.panel .strip { padding: 4px 4px 10px; }
.qa.panel button.clip-card { padding: 8px; border-radius: 14px; background: rgba(${ink},.05); color: rgb(${ink}); }
.qa.panel button.clip-card:hover, .qa.panel button.clip-card:focus { background: rgba(${ink},.1); }
.qa.panel .clip-card .preview.tile { border-radius: 10px; background: rgba(${ink},.07); padding: 8px; color: rgba(${ink},.7); }
.qa.panel .clip-card .excerpt { font-size: 11.5px; color: rgba(${ink},.8); }
.qa.panel .clip-card .host { font-size: 11px; color: rgba(${ink},.65); }
.qa.panel .clip-card .kind { font-size: 11px; color: rgba(${ink},.55); margin-top: 8px; margin-bottom: 1px; }
.qa.panel .clip-card .name { font-size: 13px; font-weight: 600; }
.qa.panel .card-pin { margin: 8px; padding: 4px; border-radius: 10px; background: rgba(${ink},.55); color: ${paper}; }
.qa.panel button.clip-more.on-card { margin: 4px; min-width: 24px; min-height: 24px; padding: 0; border-radius: 12px; opacity: 0;
    background: rgba(${ink},.55); color: ${paper}; }
.qa.panel .clip-row:hover button.clip-more.on-card, .qa.panel button.clip-more.on-card:focus { opacity: 1; }
.qa.panel .clip-more:hover, .qa.panel .clip-more:focus, .qa.panel .clip-row:hover .clip-more { opacity: 1; }
.qa.panel .pill { font-size: 12px; font-weight: 600; font-feature-settings: "tnum"; }
.qa.panel .quick { border-top: 1px solid rgba(${ink},.1); padding-top: 8px; margin-top: 8px; }
.qa.panel .quick button { min-height: 34px; padding: 0 10px 0 4px; border-radius: 10px; color: rgb(${ink}); }
.qa.panel button.sure { min-height: 30px; }
.qa.panel .plain-button { padding: 0 10px; }
.qa.panel .home { padding-top: 4px; }
.qa.panel .home-card { background: rgba(${ink},.055); border: 1px solid rgba(${ink},.10); border-radius: 16px; padding: 6px; }
.qa.panel .home-song { padding: 10px 12px 8px; }
.qa.panel .song-times { margin-top: -4px; }
.qa.panel .song-times .time { font-size: 10.5px; color: rgba(${ink},.6); font-feature-settings: "tnum"; }
.qa.panel .home-shots { padding: 6px; }
.qa.panel .welcome { padding: 12px 12px 12px 10px; }
.qa.panel .weather { padding: 10px 10px 8px; }
.qa.panel .weather-high { font-size: 12px; font-weight: 600; font-feature-settings: "tnum"; }
.qa.panel button.system-card { padding: 10px 8px; color: rgb(${ink}); }
.qa.panel .system-value { font-size: 14px; font-weight: 700; font-feature-settings: "tnum"; min-width: 36px; }
.qa.panel .timer-title { font-size: 15px; font-weight: 700; }
.qa.panel button.dial-button { padding: 0; border-radius: 40px; }
.qa.panel button.dial-button:hover, .qa.panel button.dial-button:focus { background: rgba(${ink},.06); }
.qa.panel button.system-card:hover, .qa.panel button.system-card:focus { background: rgba(${ink},.08); }
.qa.panel .timer-card { padding: 10px 10px 8px; }
.qa.panel button.chip-button { min-height: 26px; padding: 0 8px; border-radius: 8px; background: rgba(${ink},.07); color: rgb(${ink}); font-size: 12px; font-weight: 600; }
.qa.panel button.chip-button:hover, .qa.panel button.chip-button:focus { background: rgba(${ink},.15); }
.qa.panel .weather-city { font-size: 16px; font-weight: 700; }
.qa.panel .weather-sky { font-size: 10.5px; font-weight: 600; letter-spacing: 1px; }
.qa.panel .weather-day { padding: 3px 0 4px; border-radius: 10px; background: rgba(${ink},.035); }
.qa.panel .weather-hint { padding: 8px 8px 8px 12px; }
.qa.panel .weather-now { font-size: 26px; font-weight: 300; font-feature-settings: "tnum"; }
.qa.panel .welcome-title { font-size: 16px; font-weight: 700; }
.qa.panel button.step { padding: 8px 10px; border-radius: 12px; border: 1px solid rgba(${ink},.12); color: rgb(${ink}); }
.qa.panel button.step:hover, .qa.panel button.step:focus { background: rgba(${ink},.08); border-color: rgba(${ink},.22); }
.qa.panel button.step.done { border-color: transparent; background: rgba(${ink},.05); }
.qa.panel .step-badge { border-radius: 11px; background: rgba(${ink},.12); min-width: 22px; min-height: 22px; }
.qa.panel button.step.done .step-badge { background: rgb(${ink}); color: ${paper}; }
.qa.panel .step-number { font-size: 11px; font-weight: 700; }
.qa.panel button.tile { background: rgba(${ink},.055); border-radius: 12px; padding: 8px 10px; color: rgb(${ink}); }
.qa.panel button.tile:hover, .qa.panel button.tile:focus { background: rgba(${ink},.11); }
.qa.panel button.shot { padding: 0; border-radius: 9px; }
.qa.panel button.shot:hover, .qa.panel button.shot:focus { box-shadow: 0 0 0 2px rgba(${ink},.55); }
.qa.panel .song-title { font-size: 15px; font-weight: 700; }
.qa.panel .song-progress .time { font-size: 10.5px; color: rgba(${ink},.6); font-feature-settings: "tnum"; }
.qa.panel button.home-line { padding: 5px 8px; border-radius: 10px; color: rgb(${ink}); min-height: 26px; }
.qa.panel button.home-line:hover, .qa.panel button.home-line:focus { background: rgba(${ink},.08); }
.qa.panel button.home-line trough, .qa.panel button.home-line progress { min-height: 3px; min-width: 0; border-radius: 2px; }
.qa.panel .home-name { font-size: 13px; font-weight: 600; }
.qa.panel .home-value { font-size: 13px; font-weight: 600; font-feature-settings: "tnum"; }
.qa.panel .small { font-size: 11px; }
.qa.panel button.song-open { padding: 0; border-radius: 10px; }
.qa.panel .song-bar trough, .qa.panel .song-bar progress { min-height: 3px; min-width: 0; border-radius: 2px; }
.qa.panel button.control-small { min-width: 30px; min-height: 30px; border-radius: 15px; color: rgba(${ink},.8); }
.qa.panel button.control-small:hover, .qa.panel button.control-small:focus { background: rgba(${ink},.1); color: rgb(${ink}); }
.qa.panel button.play-small { min-width: 30px; min-height: 30px; border-radius: 15px; background: rgb(${ink}); color: ${paper}; }
.qa.panel button.play-small:hover, .qa.panel button.play-small:focus { background: rgba(${ink},.85); }
.qa-menu { background: ${paper}; color: rgb(${ink}); border: 1px solid rgba(${ink},.18); border-radius: 12px; padding: 6px; }
.qa-menu menuitem { color: rgb(${ink}); padding: 7px 14px; border-radius: 8px; }
.qa-menu menuitem:hover { background: rgba(${ink},.12); color: rgb(${ink}); }
.qa-menu separator { background: rgba(${ink},.12); min-height: 1px; margin: 4px 8px; }
.qa scrollbar slider { background: rgba(${ink},.25); border-radius: 4px; min-width: 4px; }`;

const provider = new Gtk.CssProvider();
let providerAdded = false;
export function applyCss(light) {
    provider.load_from_data(new TextEncoder().encode(light ? css('#f6f6f6', '51,51,51', '#c62828', '.74', '#b86e00') : css('#262626', '232,232,232', '#ff6b6b')));
    if (!providerAdded)
        Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default()!, provider, Gtk.STYLE_PROVIDER_PRIORITY_USER);
    providerAdded = true;
}

export const addClass = <T extends Gtk.Widget>(w: T, ...names: string[]): T => {
    names.forEach(n => w.get_style_context().add_class(n));
    return w;
};
const WRAP = {wrap: true, ellipsize: Pango.EllipsizeMode.NONE, max_width_chars: 40};
export const label = (text, cls: string | null = null, props: Partial<Gtk.Label.ConstructorProps> = {}) => {
    const l = new Gtk.Label({label: text, xalign: 0, ellipsize: Pango.EllipsizeMode.END, ...props});
    return cls ? addClass(l, cls) : l;
};
export function iconWidget(name, size = 17, room = Math.max(30, size)) {
    const area = new Gtk.DrawingArea({width_request: room, height_request: room});
    area.connect('draw', (w, cr) => {
        const c = w.get_style_context().get_color(w.get_state_flags());
        paintIcon(cr, name, w.get_allocated_width() / 2, w.get_allocated_height() / 2, size, [c.red, c.green, c.blue], c.alpha);
        cr.$dispose();
        return false;
    });
    return area;
}

export const rowText = r => [r.title, r.sub, ...(r.ports ?? []).map(p => p.port)].filter(Boolean).join(' ').toLowerCase();

type Inside = {win: Gtk.Window, box: Gtk.Box, height: number, target?: string | null};

export class Card {
    declare action: Action;
    declare area: Gdk.Rectangle;
    declare side: string;
    declare centerX: number;
    declare centerY: number;
    declare gap: number;
    declare onClosed: () => void;
    declare inside: Inside | null;
    declare win: Gtk.Window | null;
    declare query: string;
    declare tab: string | null;
    declare search: Gtk.Entry;
    declare hint: Gtk.Label;
    declare searchBox: Gtk.Overlay;
    declare tabBar: Gtk.Box;
    declare scroll: Gtk.ScrolledWindow;
    declare body: Gtk.Box;
    declare status: Gtk.Label;
    declare groups: any[];
    declare blocks: any[];
    declare _timer: number;
    declare _turn: number;
    declare _renders: number;
    declare _x: number;
    declare _y: number;

    constructor(action: Action, {light, area, side, centerX, centerY, gap = 58, startTab = null, onClosed, inside = null}:
        {light?: boolean, area?: Gdk.Rectangle, side?: string, centerX?: number, centerY?: number, gap?: number,
            startTab?: string | null, onClosed?: () => void, inside?: Inside | null}) {
        Object.assign(this, {action, area, side, centerX, centerY, gap, onClosed});
        this.query = '';
        this.tab = startTab;
        this.inside = inside;
        if (inside) {
            this._embed(inside);
            return;
        }
        applyCss(light);

        const win = this.win = new Gtk.Window({title: action.name, decorated: false, resizable: false,
            skip_taskbar_hint: true, skip_pager_hint: true, type_hint: Gdk.WindowTypeHint.UTILITY});
        win.set_visual(win.get_screen().get_rgba_visual());
        prepare(win, {keyboard: true});
        addClass(win, 'qa-window');
        win.set_keep_above(true);
        win.stick();

        const box = addClass(new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, width_request: WIDE[action.type] ?? CARD_W}), 'qa');
        const head = addClass(new Gtk.Box({spacing: 2}), 'head');
        head.pack_start(label(action.name, 'title'), true, true, 0);
        head.pack_end(this._button({icon: 'x', tip: 'Close', run: () => this.close(), quiet: true}), false, false, 0);
        head.pack_end(this._button({icon: 'refresh-cw', tip: 'Refresh', run: () => this.load(), quiet: true}), false, false, 0);
        box.add(head);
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
        this.tabBar = addClass(new Gtk.Box({spacing: 4, no_show_all: true}), 'chips');
        box.add(this.tabBar);
        box.add(this._scroller(MAX_H));
        win.add(box);

        win.connect('size-allocate', () => this._place());
        win.connect('key-press-event', (_w, ev) => {
            if (gdkEvent(ev).get_keyval()[1] !== Gdk.KEY_Escape)
                return false;
            if (this.query)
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
        this._start();
    }

    _embed({win, box, height}) {
        this.win = win;
        this.tabBar = addClass(new Gtk.Box({spacing: 4, no_show_all: true}), 'chips');
        box.add(this.tabBar);
        box.add(this._scroller(height));
        this._start();
    }

    _scroller(height) {
        this.scroll = new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER,
            propagate_natural_height: true, max_content_height: height});
        this.body = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        this.scroll.add(this.body);
        this.body.add(label('Loading…', 'note'));
        return this.scroll;
    }

    _start() {
        const {action} = this;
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
        if (this.inside)
            this._cleanup();
        else
            this.win?.destroy();
    }

    _cleanup() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this.win = null;
        this.onClosed?.();
    }

    _place() {
        if (!this.win)
            return;
        const [w, h] = this.win.get_size();
        const a = this.area;
        const keep = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, hi)));
        const x = this.side === 'top' ? keep(this.centerX - w / 2, a.x + 8, a.x + a.width - w - 8)
            : this.side === 'left' ? a.x + this.gap : a.x + a.width - this.gap - w;
        const y = this.side === 'top' ? a.y + this.gap : keep(this.centerY - h / 2, a.y + 8, a.y + a.height - h - 8);
        if (x !== this._x || y !== this._y) {
            [this._x, this._y] = [x, y];
            moveTo(this.win, x, y);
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
        if (this.win && turn === this._turn)
            this._render(data);
    }

    _render(data) {
        this._renders = (this._renders ?? 0) + 1;
        this.body.get_children().forEach(c => c.destroy());
        this.groups = [];
        if (data.onText)
            this._textArea(data);
        this.blocks = (data.blocks ?? []).map(block => this._block(block));
        for (const s of data.sections ?? []) {
            if (!s.rows.length && !s.empty)
                continue;
            const head = s.title ? label(s.title, 'section') : null;
            if (head)
                this.body.add(head);
            if (!s.rows.length)
                this.body.add(label(s.empty, 'note', WRAP));
            const rows = s.rows.map(r => ({id: r.id, text: rowText(r), widget: this._row(r)}));
            rows.forEach(r => this.body.add(r.widget));
            this.groups.push({head, rows, tab: s.tab});
        }
        this.status = label(data.note ?? '', 'note', WRAP);
        this.body.add(this.status);
        this.body.show_all();
        this.status.visible = Boolean(data.note);

        this._tabs(data.tabs ?? []);
        if (this.inside) {
            this._filter();
            const inside = this.inside, wanted = inside.target;
            if (wanted) {
                const target = this.groups.flatMap(g => g.rows).find(r => r.id === wanted)?.widget;
                if (target) {
                    target.can_focus = true;
                    addClass(target, 'selected');
                    target.grab_focus();
                }
                inside.target = null;
            }
            return;
        }
        const many = this.groups.reduce((n, g) => n + g.rows.length, 0) >= SEARCH_FROM;
        if (many && !this.searchBox.visible) {
            this.searchBox.show();
            this.search.grab_focus();
        } else if (!many && !this.query) {
            this.searchBox.hide();
        }
        this._filter();
    }

    _block(block) {
        const box = addClass(new Gtk.Box({orientation: Gtk.Orientation.VERTICAL}), 'tool');
        const head = new Gtk.Box({spacing: 10});
        const badge = addClass(new Gtk.Box({valign: Gtk.Align.START}), 'badge');
        badge.add(iconWidget(block.icon, 18));
        head.add(badge);
        const right = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 3, valign: Gtk.Align.CENTER});
        right.add(label(block.title, 'provider-title'));
        const lines = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 3});
        for (const s of block.stats) {
            const line = new Gtk.Box({spacing: 10});
            line.add(label(s.title, 'quiet', {width_chars: 8, max_width_chars: 12}));
            line.pack_start(new Gtk.ProgressBar({fraction: Math.max(0, Math.min(1, s.bar)), valign: Gtk.Align.CENTER}), true, true, 0);
            line.add(label(s.value, 'value', {width_chars: 4, xalign: 1}));
            line.add(label(s.sub, 'quiet', {width_chars: 14}));
            lines.add(line);
        }
        right.add(lines);
        if (block.tokenSummary && !this.inside)
            lines.add(label(block.tokenSummary, 'quiet'));
        if (block.note)
            right.add(label(block.note, 'quiet', WRAP));
        head.pack_start(right, true, true, 0);
        box.add(head);
        const detail = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8, margin_top: 8});
        if (block.stats.length) {
            const stats = new Gtk.Grid({column_homogeneous: true, column_spacing: 8, row_spacing: 6});
            for (const [i, s] of block.stats.entries()) {
                const b = addClass(new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 3, hexpand: true}), 'limit-card');
                if (s.bar >= 0.8)
                    addClass(b, 'near-limit');
                const window = s.title.replace(/5 hours$/i, '5-hour').replace(/Week$/i, 'Weekly').replace(/Month$/i, 'Monthly');
                b.add(label(`${window} limit`, 'limit-title'));
                b.add(label(`${s.value} used`, 'figure'));
                b.add(new Gtk.ProgressBar({fraction: Math.max(0, Math.min(1, s.bar)), margin_top: 2, margin_bottom: 3}));
                b.add(label(s.sub, 'quiet'));
                stats.attach(b, i % 2, Math.floor(i / 2), block.stats.length === 1 ? 2 : 1, 1);
            }
            detail.add(stats);
        }
        if (block.chart) {
            const chart = addClass(new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 3}), 'chart-box');
            chart.add(label('Daily tokens', 'chart-title'));
            chart.add(label(block.tokenSummary ?? 'Last 7 days', 'chart-meta'));
            const plot = this._chart(block.chart);
            plot.tooltip_text = 'Token counts exclude cache reads.';
            plot.get_accessible().set_name(block.chart.map(p => `${p.label}: ${p.text} tokens`).join(', '));
            chart.add(plot);
            detail.add(chart);
        }
        box.add(detail);
        this.body.add(box);
        return {id: block.id, box, lines, detail};
    }

    _tabs(tabs) {
        this.tabBar.get_children().forEach(c => c.destroy());
        const count = id => this.groups.filter(g => !id || g.tab === id).reduce((n, g) => n + g.rows.length, 0);
        const used = tabs.filter(t => t.text ?? count(t.id));
        if (!used.some(t => t.id === this.tab))
            this.tab = null;
        this.tabBar.visible = used.length > 1 && !(this.inside && this.blocks?.length && this.tab);
        this.tabBar.get_style_context()[used.length > 5 ? 'add_class' : 'remove_class']('tight');
        const chips: {id: string, icon: string, name: Gtk.Label, figure: Gtk.Label | null, tight: boolean, ctx: Gtk.StyleContext}[] = [];
        for (const t of [{id: null, title: 'All'}, ...used]) {
            const b = new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: t.title});
            const box = new Gtk.Box({spacing: 5});
            const name = label(t.title, null, {no_show_all: Boolean(t.icon), visible: !t.icon || t.id === this.tab});
            if (t.icon)
                box.add(iconWidget(t.icon, 15, 18));
            box.add(name);
            const number = t.text ?? (tabs[0]?.text ? '' : `${count(t.id)}`);
            const tight = Boolean(t.icon) && used.length > 5;
            const figure = number ? addClass(label(number, null, {no_show_all: tight, visible: !tight || t.id === this.tab}), 'number') : null;
            if (figure)
                box.add(figure);
            b.add(box);
            const ctx = b.get_style_context();
            if (t.id === this.tab)
                ctx.add_class('on');
            b.connect('clicked', () => {
                this.tab = t.id;
                for (const c of chips) {
                    c.ctx[c.id === t.id ? 'add_class' : 'remove_class']('on');
                    c.name.visible = !c.icon || c.id === t.id;
                    if (c.tight && c.figure)
                        c.figure.visible = c.id === t.id;
                }
                this._filter();
            });
            chips.push({id: t.id, icon: t.icon, name, figure, tight, ctx});
            b.show_all();
            this.tabBar.add(b);
        }
    }

    _filter() {
        for (const b of this.blocks ?? []) {
            const alone = this.tab === b.id || this.blocks.length === 1;
            b.box.visible = !this.tab || this.tab === b.id;
            b.detail.visible = alone;
            b.lines.visible = !alone;
        }
        for (const g of this.groups ?? []) {
            const shown = !this.tab || g.tab === this.tab;
            let any = false;
            for (const r of g.rows) {
                r.widget.visible = shown && r.text.includes(this.query);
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

    _chart(points) {
        const area = new Gtk.DrawingArea({height_request: 82, margin_top: 5});
        area.connect('draw', (w, cr) => {
            const c = w.get_style_context().get_color(w.get_state_flags());
            const width = w.get_allocated_width(), h = w.get_allocated_height();
            const max = Math.max(1, ...points.map(p => p.value)), gap = 8;
            const bw = (width - gap * (points.length - 1)) / points.length, room = h - 40;
            cr.selectFontFace('Ubuntu Sans', 0, 0);
            cr.setFontSize(11);
            points.forEach((p, i) => {
                const x = i * (bw + gap), today = i === points.length - 1;
                const bh = Math.max(1, room * p.value / max), y = 18 + room - bh, r = Math.min(6, bh / 2);
                cr.newSubPath();
                cr.arc(x + bw - r, y + r, r, -Math.PI / 2, 0);
                cr.arc(x + bw - r, y + bh - r, r, 0, Math.PI / 2);
                cr.arc(x + r, y + bh - r, r, Math.PI / 2, Math.PI);
                cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
                cr.closePath();
                cr.setSourceRGBA(c.red, c.green, c.blue, today ? 1 : 0.43);
                cr.fill();
                const put = (str, ty, alpha) => {
                    const e = cr.textExtents(str);
                    cr.setSourceRGBA(c.red, c.green, c.blue, alpha);
                    cr.moveTo(x + (bw - e.xAdvance) / 2, ty);
                    cr.showText(str);
                };
                put(p.text, y - 5, today ? 1 : 0.62);
                put(today ? 'Today' : p.label, h - 4, today ? 1 : 0.8);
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

    _button({icon, tip, run, confirm = false, quiet = false, caption = null}:
        {icon: string, tip: string, run: () => unknown, confirm?: boolean, quiet?: boolean, caption?: string | null}) {
        const b = new Gtk.Button({tooltip_text: tip, valign: Gtk.Align.CENTER, relief: Gtk.ReliefStyle.NONE});
        if (caption) {
            b.label = caption;
            addClass(b, 'plain-button');
        } else {
            b.add(iconWidget(icon));
        }
        if (icon === 'circle-stop')
            addClass(b, 'stop');
        const born = this._renders;
        let sure = false;
        b.connect('clicked', () => {
            if (confirm && !sure) {
                sure = true;
                b.remove(b.get_child()!);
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
        if (r.tile) {
            addClass(row, 'owner');
            const badge = addClass(new Gtk.Box({valign: Gtk.Align.CENTER, margin_end: 8}), 'badge');
            row.add(badge);
            badge.add(iconWidget(r.tile, 16));
        }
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
        (r.buttons ?? []).forEach(b => row.pack_start(r.tile ? addClass(this._button(b), 'later') : this._button(b), false, false, 0));
        if (r.ports) {
            const grid = new Gtk.Grid({row_spacing: 4, column_spacing: 4, valign: Gtk.Align.CENTER, margin_start: 4});
            r.ports.forEach((p, i) => {
                const b = addClass(new Gtk.Button({label: `${p.port}`, relief: Gtk.ReliefStyle.NONE, tooltip_text: p.tip,
                    can_focus: Boolean(p.run)}), 'port', p.run ? 'web' : 'fixed');
                if (p.run)
                    b.connect('clicked', () => this._do(p.run, false));
                grid.attach(b, i % 2, Math.floor(i / 2), 1, 1);
            });
            row.pack_start(grid, false, false, 0);
        }
        if (!r.run && !r.buttons?.length)
            return row;
        const events = new Gtk.EventBox({above_child: false});
        events.add(row);
        events.add_events(Gdk.EventMask.ENTER_NOTIFY_MASK | Gdk.EventMask.LEAVE_NOTIFY_MASK);
        const ctx = row.get_style_context();
        events.connect('enter-notify-event', () => { ctx.add_class('hover'); return false; });
        events.connect('leave-notify-event', (w, ev) => {
            const [, x, y] = gdkEvent(ev).get_coords();
            const a = w.get_allocation();
            if (x < 0 || y < 0 || x >= a.width || y >= a.height)
                ctx.remove_class('hover');
            return false;
        });
        return events;
    }
}
