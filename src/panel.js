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
import {drawCover, drawPanel, PANEL_SHOULDER} from './draw.js';
import {clock} from './media.js';
import {lineAt, lyricsFor} from './lyrics.js';
import * as spotify from './spotify.js';
import {paintIcon} from './icons.js';
import {notify, openUri} from './actions.js';
import {moveTo, prepare} from './place.js';

const WIDTH = 470, MUSIC_WIDTH = 370, SHADOW = 20, SIDE_SHADOW = 34, MARGIN = 14, VIEW_H = 340, HEIGHT = 540;
const spring = t => 1 + 1.9 * (t - 1) ** 3 + 0.9 * (t - 1) ** 2;
const easeOut = t => 1 - (1 - t) ** 3;
const KIND_ICON = {text: 'type', link: 'link', image: 'image', files: 'files', color: 'palette'};

function ago(time) {
    const min = Math.floor((Date.now() - time) / 60000);
    return min < 1 ? 'just now' : min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
}

const isCard = a => Object.hasOwn(CARDS, a.type);
const vbox = (spacing = 0) => new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing});
// Type of the tab that was open. LEDGE_SHOT_VIEW picks the first one, for screenshots.
let lastView = GLib.getenv('LEDGE_SHOT_VIEW');

export class Panel {
    // actions: what is switched on. aiRows(): the AI tools in use. pinned(): ids of those on the
    // closed island. items: the live items that island shows. media: what is playing (media.js).
    // only: 'media' opens the music controller by itself, without tabs or quick actions.
    // lyrics: clicking the cover shows the song's lyrics.
    constructor({area, side, centerX, centerY, scale, light, actions, aiRows, usageState = () => 'ready', openProjects, pinned, togglePin, items, media = null, only = null, lyrics = false, history, clipboardOn, run, onSettings, onClosed}) {
        Object.assign(this, {side, scale, light, actions, aiRows, usageState, openProjects, pinned, togglePin, media, only, lyrics, history, clipboardOn, run, onSettings, onClosed});
        this.info = actions.filter(isCard);
        this.tabs = only ? [{id: 'media', name: 'Music', icon: 'music'}]
            : [...this.info.map(a => ({id: a.type, name: a.name, icon: a.icon, action: a})),
                ...clipboardOn ? [{id: 'clipboard', name: 'Clipboard', icon: 'history'}] : []];
        this.view = only ? this.tabs[0] : this.tabs.find(t => t.id === lastView) ?? this.tabs[0] ?? null;
        this.query = '';
        this.rows = new Map(); // what search looks through
        this.t = 0;
        this.depth = this.target = 200;
        applyCss(light);

        const onTop = side === 'top', width = Math.min(only ? MUSIC_WIDTH : WIDTH, area.width - 2 * PANEL_SHOULDER - 16);
        // On top the window hangs from the edge, on the sides it is as tall as the work area.
        const full = width + (onTop ? 2 * (PANEL_SHOULDER + SHADOW) : SIDE_SHADOW), height = onTop ? HEIGHT : area.height;
        const left = onTop ? PANEL_SHOULDER + SHADOW : side === 'left' ? 0 : SIDE_SHADOW;
        // left, width: the island in the window. from: the closed island's place along the edge.
        this.box = {left, width, full, height, from: onTop ? full / 2 : centerY - area.y};
        this.top = 0; // of the island in the window
        const win = this.win = new Gtk.Window({title: 'Ledge panel', decorated: false, resizable: false, app_paintable: true,
            skip_taskbar_hint: true, skip_pager_hint: true, type_hint: Gdk.WindowTypeHint.UTILITY});
        win.set_visual(win.get_screen().get_rgba_visual());
        prepare(win, {keyboard: true});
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
        if (!only)
            this.content.add(this._bar());
        this.area = addClass(vbox(), 'area');
        this.content.add(this.area);
        this.clipError = label('', 'note', {no_show_all: true, wrap: true});
        this.content.add(this.clipError);
        const quick = only ? [] : actions.filter(a => !isCard(a));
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
        moveTo(win, Math.round(onTop ? Math.max(area.x - SHADOW, Math.min(centerX - full / 2, area.x + area.width - full + SHADOW))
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
        if (this._musicTick)
            GLib.source_remove(this._musicTick);
        this._musicTick = 0;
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
        if (this.only)
            return false; // no search in the music controller
        if (at instanceof Gtk.Entry || at instanceof Gtk.TextView || char <= 32 || char === 127 ||
            mods & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.MOD1_MASK))
            return false;
        this._startSearch(String.fromCodePoint(char));
        return true;
    }

    // --- fixed parts ---
    _bar() {
        // A segmented control of icons: one soft track, the open tab is a filled pill. The
        // name shows on hover.
        const bar = new Gtk.Box({spacing: 2}), tabs = addClass(new Gtk.Box({spacing: 2, valign: Gtk.Align.CENTER}), 'views');
        for (const t of this.tabs) {
            const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, tooltip_text: t.name}), 'view');
            b.add(iconWidget(t.icon, 17, 18));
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
            this.search.get_parent().remove(this.search); // it is kept
        this.area.get_children().forEach(c => c.destroy());
    }

    _show(view, startTab = null, target = null) {
        if (!this.win || this.closing)
            return;
        this._clear();
        this.view = view;
        if (!this.only)
            lastView = view?.id ?? null;
        for (const t of this.tabs.filter(t => t.button))
            t.button.get_style_context()[t === view ? 'add_class' : 'remove_class']('on');
        if (!view)
            this._say('Switch on features in Settings.');
        else if (view.id === 'clipboard')
            this._clips();
        else if (view.id === 'ai')
            this._tools();
        else if (view.id === 'media')
            this._music();
        else
            this._card(view.action, startTab, target);
        this.area.show_all();
        if (!(this.win.get_focus() instanceof Gtk.TextView))
            (view?.button ?? this.closer ?? this.focusTargets.get('play'))?.grab_focus();
    }

    // New clipboard items or AI figures.
    refresh() {
        if (!this.win || this.closing || this.editing || this.tool || this.confirmClear || this.seeking)
            return;
        // The lyrics keep going by themselves: only a new song or player redraws them.
        if (this.lyricsOn && this.view?.id === 'media' && this._lyricsShown && this.media?.current === this._lyricsShown &&
            this._lyricsKey === `${this._lyricsShown.meta.artist}\n${this._lyricsShown.meta.title}`)
            return;
        this.stale = Boolean(this.menu); // an open menu belongs to a row: wait for it
        if (this.stale)
            return;
        const focus = this.win.get_focus();
        const key = [...this.focusTargets].find(([, w]) => w === focus)?.[0];
        if (this.searching)
            this._results();
        else if (['ai', 'clipboard', 'media'].includes(this.view?.id))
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

    // --- music: cover, song, a bar to jump with, and the player's buttons ---
    _music() {
        const m = this.media, p = m?.current;
        if (!p && this.only) {
            this.close(); // the music controller goes when the music does
            return;
        }
        if (!p) {
            this._say('Nothing is playing. Start music in Spotify, a browser or another player.');
            return;
        }
        if (this.lyrics && this.lyricsOn) {
            // The lyrics take the whole view; the arrow goes back to the song.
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
        if (p.meta.artist)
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
        const pinned = this.pinned().includes('media'), full = !pinned && this.pinned().length >= MAX_PINS;
        const pin = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, valign: Gtk.Align.START, sensitive: !full,
            tooltip_text: pinned ? 'Unpin from the island' : full ? `The island shows up to ${MAX_PINS}. Unpin one first` : 'Pin to the island'}),
        'tool-icon', 'pin');
        if (pinned)
            addClass(pin, 'on');
        pin.add(iconWidget('pin', 16));
        pin.connect('clicked', () => {
            this.togglePin('media');
            this._show(this.view);
            this.focusTargets.get('pin')?.grab_focus();
        });
        this.focusTargets.set('pin', pin);
        // Spotify, once connected in Settings: a heart saves the song to Liked songs.
        const uri = spotify.connected() ? spotify.uriOf(p.meta) : null;
        if (uri) {
            const liked = spotify.likedNow(uri);
            const heart = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE, valign: Gtk.Align.START, sensitive: liked !== undefined,
                tooltip_text: liked ? 'Remove from Liked songs' : 'Save to Liked songs'}), 'tool-icon', 'heart');
            if (liked)
                addClass(heart, 'on');
            heart.add(iconWidget(liked ? 'heart-filled' : 'heart', 16));
            const redraw = () => {
                if (this.win && this.view?.id === 'media' && !this.lyricsOn && this.media.current === p) {
                    this._show(this.view);
                    this.focusTargets.get('heart')?.grab_focus();
                }
            };
            heart.connect('clicked', () => {
                heart.sensitive = false;
                spotify.setLiked(uri, !liked).then(redraw, e => { notify('Spotify', e.message, 'music'); redraw(); });
            });
            if (liked === undefined)
                spotify.isLiked(uri).then(redraw, e => { heart.tooltip_text = e.message; heart.sensitive = true; });
            this.focusTargets.set('heart', heart);
            head.add(heart);
        }
        head.add(pin);
        this.area.add(head);

        // Where it is: drag or click the bar to jump.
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
        // Keys and the scroll wheel jump at once.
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
                // The player answers in a moment; then the view is rebuilt.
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

    // The lyrics by themselves, centred. Timed ones follow the song: the line being sung is
    // bright and the others fade with distance; a click on a line jumps there. Returns what to
    // call with the position as the song goes on.
    _lyricsView(p) {
        const key = `${p.meta.artist}\n${p.meta.title}`, m = this.media;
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
        let rows = [], now = -2, answer = this._lyrics?.key === key ? this._lyrics.answer : undefined;
        const centred = (text, cls) => label(text, cls, {wrap: true, ellipsize: Pango.EllipsizeMode.NONE, xalign: 0.5,
            justify: Gtk.Justification.CENTER, max_width_chars: 26});
        const note = text => {
            lines.get_children().forEach(c => c.destroy());
            const l = centred(text, 'note');
            l.set({vexpand: true, valign: Gtk.Align.CENTER, height_request: 220});
            lines.add(l);
            lines.show_all();
        };
        // Each new line glides to the middle while the lines fade to their new brightness.
        let glide = 0;
        const brightness = (k, i) => [1, 0.6, 0.4, 0.25][Math.abs(k - i)] ?? 0.15;
        const follow = (pos, jump = false) => {
            if (!answer?.synced || !rows.length)
                return;
            const i = lineAt(answer.lines, pos + 250000); // a moment early reads better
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
            if (jump || !Gtk.Settings.get_default().gtk_enable_animations) {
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
            // Room above the first line and below the last, so each can reach the middle.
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
                if (this.win && stage.get_parent() && this.media.current === p) {
                    answer = a;
                    fill();
                }
            });
        }
        return follow;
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
        const items = this.history.items.toSorted((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false));
        if (!items.length) {
            this._say('Nothing here yet. Copy something and it shows up here.');
            return;
        }
        this._strip(items.slice(0, 60).map(i => this._clipCard(i)));
    }

    // Asks before clearing every unpinned copy, from a card's menu.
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

    // Cards in one row that scrolls sideways; the mouse wheel scrolls it too.
    _strip(cards) {
        const row = addClass(new Gtk.Box({spacing: 10}), 'strip');
        cards.forEach(c => row.add(c));
        const scroll = new Gtk.ScrolledWindow({vscrollbar_policy: Gtk.PolicyType.NEVER, hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            propagate_natural_height: true});
        scroll.add(row);
        scroll.connect('scroll-event', (_w, ev) => {
            const adj = scroll.get_hadjustment();
            const [, dx, dy] = ev.get_scroll_deltas();
            const [okDir, dir] = ev.get_scroll_direction();
            let step = dy || dx;
            if (okDir)
                step = {[Gdk.ScrollDirection.UP]: -1, [Gdk.ScrollDirection.DOWN]: 1, [Gdk.ScrollDirection.LEFT]: -1, [Gdk.ScrollDirection.RIGHT]: 1}[dir] ?? 0;
            if (!step)
                return false;
            adj.set_value(adj.get_value() + step * (okDir ? 120 : 60));
            return true;
        });
        // Keep the focused card in sight when moving with the keyboard.
        row.set_focus_hadjustment(scroll.get_hadjustment());
        this.area.add(scroll);
        return scroll;
    }

    // One copied item as a card: a big preview, then what it is, its name and when.
    _clipCard(item) {
        const b = addClass(new Gtk.Button({relief: Gtk.ReliefStyle.NONE}), 'clip-card');
        const box = vbox(0);
        box.add(this._preview(item));
        b.add(box);
        const what = item.text?.trim().slice(0, 600) ?? item.files?.map(baseName).join('\n') ?? titleOf(item);
        b.tooltip_text = `${what}\n${item.pinned ? 'Pinned' : `Copied ${ago(item.time) === 'just now' ? 'just now' : `${ago(item.time)} ago`}`}`;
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
        // The actions button sits on the card's corner; a pin on the other.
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

    // The top of a card: the picture itself, the colour, the first lines of text, or an icon.
    _preview(item) {
        const W = 150, H = 110;
        let image = item.image;
        const path = item.type === 'files' && item.files.length === 1 ? pathOf(item.files[0]) : null;
        if (/\.(png|jpe?g|webp|gif|svg)$/i.test(path ?? '')) {
            try {
                image = GdkPixbuf.Pixbuf.new_from_file_at_size(path, 2 * W, 2 * W);
            } catch {
                // unreadable: show the icon
            }
        }
        const c = new Gdk.RGBA();
        const color = item.type === 'color' && c.parse(item.text.trim());
        if (image || color) {
            const area = addClass(new Gtk.DrawingArea({width_request: W, height_request: H}), 'preview');
            let scaled = null;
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
                    // Fill the box, cutting what does not fit.
                    const f = w.get_scale_factor(), k = Math.max(W / image.get_width(), H / image.get_height());
                    if (!scaled)
                        scaled = image.scale_simple(Math.max(1, Math.round(image.get_width() * k * f)),
                            Math.max(1, Math.round(image.get_height() * k * f)), GdkPixbuf.InterpType.BILINEAR);
                    cr.save();
                    cr.scale(1 / f, 1 / f);
                    Gdk.cairo_set_source_pixbuf(cr, scaled, (W * f - scaled.get_width()) / 2, (H * f - scaled.get_height()) / 2);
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
                // not a full link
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
        if (this.history.items.some(i => !i.pinned))
            add('Clear all unpinned…', () => this._confirmClear());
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
