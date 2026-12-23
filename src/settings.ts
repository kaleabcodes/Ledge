#!/usr/bin/env -S gjs -m
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import Cairo from 'cairo';
import {AI_SHOW, APP_ID, DEV, EDITORS, ON_HOME, VERSION, MAX_QUICK, MAX_SIZE_PERCENT, MIN_SIZE_PERCENT, PROVIDERS, SIDES, TYPES, islandScale, loadConfig, saveConfig, loadState, saveState, setWelcomed} from './config.js';
import {ICONS, paintIcon} from './icons.js';
import {chosenTheme, PRESETS, rgb, toHex} from './colors.js';
import {draw, hubSpot, setTheme} from './draw.js';
import {placement} from './desktop.js';
import {RELEASES, canUpdate, installVersion, latestVersion, newer} from './update.js';
import {COMMAND, canQuiet, getAutostart, setAutostart, canSetShortcut, getShortcut, setShortcut} from './system.js';
import type {Action} from './config.js';
import {findPlace, zoneCity} from './weather.js';

const ISSUES = 'https://github.com/kaleabcodes/Ledge/issues';
const SAMPLE_LIVE = [{icon: 'claude', text: '11%', progress: 0.11}, {icon: 'codex', text: '72%', progress: 0.72}];
const opened: {showSection?: (id: string) => void, providerRow?: Adw.ActionRow} = {};

const config = loadConfig();
const save = () => saveConfig(config);
const actionTypes = Object.keys(TYPES).filter(k => !TYPES[k].card);

function iconWidget(name, size = 18) {
    const area = new Gtk.DrawingArea({content_width: size + 6, content_height: size + 6,
        halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER});
    area.set_draw_func((w, cr, width, height) => {
        const c = w.get_color();
        paintIcon(cr, name, width / 2, height / 2, size, [c.red, c.green, c.blue], c.alpha);
        cr.$dispose();
    });
    return area;
}

function iconButton(icon, tooltip, onClick, sensitive = true) {
    const b = new Gtk.Button({child: iconWidget(icon), tooltip_text: tooltip, sensitive,
        valign: Gtk.Align.CENTER, css_classes: ['flat']});
    b.update_property([Gtk.AccessibleProperty.LABEL], [tooltip]);
    b.connect('clicked', onClick);
    return b;
}

const noPencil = <T extends Gtk.Widget>(row: T): T => {
    row.add_css_class('no-pencil');
    return row;
};

function picker(title, values, current, makeButton, onPick) {
    const group = new Adw.PreferencesGroup({title});
    const flow = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, max_children_per_line: 9,
        min_children_per_line: 6, row_spacing: 6, column_spacing: 6});
    let first = null;
    for (const v of values) {
        const b = makeButton(v);
        if (first)
            b.group = first;
        first ??= b;
        b.active = v === current;
        b.connect('toggled', () => b.active && onPick(v));
        flow.append(b);
    }
    group.add(flow);
    return group;
}

function editAction(win, original, onSave, replacements: Action[] = []) {
    const a = {...original};
    const card = TYPES[a.type].card;
    const typeKeys = card ? [a.type] : actionTypes;
    const dialog = new Adw.Dialog({title: original.name ? 'Edit action' : 'New action', content_width: 460, content_height: 520});
    const page = new Adw.PreferencesPage();
    const main = new Adw.PreferencesGroup();
    const name = noPencil(new Adw.EntryRow({title: 'Name', text: a.name}));
    const type = new Adw.ComboRow({title: 'Does', model: Gtk.StringList.new(typeKeys.map(k => TYPES[k].label)),
        selected: typeKeys.indexOf(a.type), visible: !card});
    const value = noPencil(new Adw.EntryRow({text: a.value, use_markup: false}));
    const apps = Gio.AppInfo.get_all().filter(x => x.should_show())
        .sort((x, y) => x.get_display_name().localeCompare(y.get_display_name()));
    const app = new Adw.ComboRow({title: 'App', model: Gtk.StringList.new(apps.map(x => x.get_display_name())),
        enable_search: true, expression: Gtk.PropertyExpression.new(Gtk.StringObject.$gtype, null, 'string')});
    const found = apps.findIndex(x => x.get_id() === a.value);
    app.selected = Math.max(0, found);
    const browse = iconButton('folder-open', 'Choose folder', () => {
        new Gtk.FileDialog({title: 'Choose folder'}).select_folder(win, null, (d, res) => {
            try {
                value.text = d!.select_folder_finish(res)?.get_path() ?? '';
            } catch {
            }
        });
    });
    value.add_suffix(browse);
    const ok = new Gtk.Button({label: 'Save', css_classes: ['suggested-action']});
    const error = new Gtk.Label({xalign: 0, wrap: true, css_classes: ['error'], margin_start: 12, margin_end: 12});
    const replace = new Adw.ComboRow({title: 'Replace in panel',
        model: Gtk.StringList.new(['Choose an item…', ...replacements.map(a => a.name)])});
    const sync = () => {
        const t = typeKeys[type.selected], label = TYPES[t].value;
        app.visible = t === 'app';
        value.visible = label !== null && t !== 'app';
        value.title = label ?? '';
        browse.visible = label === 'Folder';
        const v = value.text.trim();
        let problem = '';
        if (t === 'app' && !apps[app.selected])
            problem = 'Choose an installed app.';
        else if (label && t !== 'app' && !v)
            problem = `Enter ${label.toLowerCase()}.`;
        else if (t === 'port' && (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 65535))
            problem = 'Enter a TCP port from 1 to 65535.';
        else if (label === 'Folder' && !GLib.file_test(v.replace(/^~(?=\/|$)/, GLib.get_home_dir()), GLib.FileTest.IS_DIR))
            problem = 'Choose an existing folder.';
        else if (t === 'url' && /\s/.test(v))
            problem = 'Enter a single link without spaces.';
        error.label = problem;
        error.visible = Boolean(problem);
        ok.sensitive = !problem && (!replacements.length || replace.selected > 0);
    };
    value.connect('notify::text', sync);
    app.connect('notify::selected', sync);
    replace.connect('notify::selected', sync);
    type.connect('notify::selected', sync);
    sync();
    for (const row of [name, type, app, value])
        main.add(row);
    main.add(error);
    if (replacements.length)
        main.add(replace);
    page.add(main);
    page.add(picker('Icon', ICONS, a.icon, v => new Gtk.ToggleButton({child: iconWidget(v, 20),
        tooltip_text: v.replaceAll('-', ' '), css_classes: ['flat']}), v => (a.icon = v)));

    ok.connect('clicked', () => {
        a.type = typeKeys[type.selected];
        a.value = a.type === 'app' ? apps[app.selected]?.get_id() ?? ''
            : TYPES[a.type].value ? value.text.trim() : '';
        a.name = name.text.trim() || (a.type === 'app' ? apps[app.selected]?.get_display_name() : null) ||
            TYPES[a.type].label;
        onSave(a, replacements[replace.selected - 1]);
        dialog.close();
    });
    const header = new Adw.HeaderBar();
    header.pack_end(ok);
    const view = new Adw.ToolbarView({content: page});
    view.add_top_bar(header);
    dialog.child = view;
    dialog.present(win);
}

function askShortcut(win, onPick) {
    const dialog = new Adw.Dialog({title: 'Set shortcut', content_width: 360});
    const view = new Adw.ToolbarView({content: new Adw.StatusPage({icon_name: 'input-keyboard-symbolic',
        title: 'Press the keys', description: 'Esc cancels, Backspace removes the shortcut'})});
    view.add_top_bar(new Adw.HeaderBar());
    dialog.child = view;
    dialog.focusable = true;
    const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
    keys.connect('key-pressed', (_c, key, _code, state) => {
        const mods = state & Gtk.accelerator_get_default_mod_mask();
        if (!mods && key === Gdk.KEY_Escape) {
            dialog.close();
        } else if (!mods && key === Gdk.KEY_BackSpace) {
            onPick('');
            dialog.close();
        } else if (mods & ~Gdk.ModifierType.SHIFT_MASK && Gtk.accelerator_valid(key, mods)) {
            onPick(Gtk.accelerator_name(Gdk.keyval_to_lower(key), mods));
            dialog.close();
        }
        return true;
    });
    dialog.add_controller(keys);
    const surface = win.get_surface();
    surface.inhibit_system_shortcuts(null);
    dialog.connect('closed', () => surface.restore_system_shortcuts());
    dialog.present(win);
    dialog.grab_focus();
}

export function buildWindow(app) {
    const css = new Gtk.CssProvider();
    const style = Adw.StyleManager.get_default();
    const restyle = () => {
        const [paper, ink] = style.dark ? ['#262626', '232,232,232'] : ['#f6f6f6', '51,51,51'];
        css.load_from_string(`
:root { --window-bg-color: ${paper}; --window-fg-color: rgb(${ink}); --view-bg-color: ${paper}; --view-fg-color: rgb(${ink});
    --headerbar-bg-color: ${paper}; --headerbar-fg-color: rgb(${ink}); --dialog-bg-color: ${paper}; --dialog-fg-color: rgb(${ink});
    --popover-bg-color: ${paper}; --popover-fg-color: rgb(${ink}); --card-bg-color: rgba(${ink},.07); --card-fg-color: rgb(${ink});
    --accent-bg-color: rgb(${ink}); --accent-fg-color: ${paper}; --accent-color: rgb(${ink}); }
.panel-preview { background: rgba(${ink},.055); border: 1px solid rgba(${ink},.12); border-radius: 14px; padding: 8px 12px; }
.panel-preview button { background: transparent; box-shadow: none; }
.panel-preview button:hover, .panel-preview button:focus-visible { background: rgba(${ink},.10); }
.preview-tabs button { padding: 6px; border-radius: 8px; }

.preview-actions button { padding: 3px 9px; border-radius: 7px; }
.no-pencil image.edit-icon { -gtk-icon-size: 1px; opacity: 0; margin: 0; padding: 0; min-width: 0; }
.swatch-name { margin: 0 14px 12px; }
.shortcut-key { background: rgba(${ink},.065); border: 1px solid rgba(${ink},.13); border-radius: 6px; padding: 3px 9px; }
list.boxed-list { border-radius: 18px; box-shadow: none; }
list.boxed-list > row:first-child { border-top-left-radius: 18px; border-top-right-radius: 18px; }
list.boxed-list > row:last-child { border-bottom-left-radius: 18px; border-bottom-right-radius: 18px; }
switch:checked > slider { background: ${paper}; }
.swatches { padding: 10px 12px; }
.swatches button.swatch { padding: 3px; min-width: 0; min-height: 0; border-radius: 99px; background: none; box-shadow: none; }
.swatches button.swatch:checked { box-shadow: inset 0 0 0 2px rgb(${ink}); }
.swatches button.swatch:hover { background: rgba(${ink},.08); }
.navigation-sidebar { background: none; padding: 6px; }
.navigation-sidebar > row { min-height: 0; border-radius: 8px; margin: 1px 2px; padding: 5px 9px; color: rgba(${ink},.78); }
.navigation-sidebar > row:hover { background: rgba(${ink},.06); }
.navigation-sidebar > row:selected { background: rgba(${ink},.11); color: rgb(${ink}); font-weight: 600; }
.sidebar-pane, .sidebar-pane headerbar { background: rgba(${ink},.035); }`);
    };
    restyle();
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default()!, css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

    const win = new Adw.ApplicationWindow({application: app, title: 'Ledge Settings', default_width: 980, default_height: 680,
        width_request: 360, height_request: 400});

    const shown = () => config.actions.filter(a => a.enabled && !TYPES[a.type].card);
    const island = new Adw.PreferencesGroup({title: 'Island'});
    const sideRow = new Adw.ComboRow({title: 'Screen edge', subtitle: 'You can also drag the island to another edge',
        model: Gtk.StringList.new(['Left edge', 'Right edge', 'Top edge']), selected: SIDES.indexOf(loadState().side)});
    sideRow.connect('notify::selected', () => {
        const side = SIDES[sideRow.selected];
        if (side && side !== loadState().side)
            saveState({...loadState(), side});
    });
    win.connect('notify::is-active', () => { sideRow.selected = SIDES.indexOf(loadState().side); });
    island.add(sideRow);
    const shortcutGroup = new Adw.PreferencesGroup({title: 'Keyboard'});
    style.connect('notify::dark', restyle);

    const onTab = new Adw.PreferencesGroup({title: 'Panel tabs', description: 'Home is always first; Music shows on Home while a song plays'});
    const devGroup = new Adw.PreferencesGroup({title: 'Dev tab', description: 'Each one you switch on is a section in the Dev tab'});
    const quick = new Adw.PreferencesGroup({title: 'Quick actions', description: 'Buttons along the bottom of the panel'});
    const projectsGroup = new Adw.PreferencesGroup({title: 'Projects'});
    const addAction = () => editAction(win, {name: '', type: 'app', value: '', icon: 'star'}, (a, old) => {
        if (old)
            old.enabled = false;
        config.actions.unshift({...a, enabled: true});
        changed();
    }, shown().length >= MAX_QUICK ? shown() : []);
    const noQuick = new Adw.ActionRow({title: 'No quick actions yet', subtitle: 'Open an app, a folder or a link, or run a command'});
    const addFirst = new Gtk.Button({label: 'Add', valign: Gtk.Align.CENTER});
    addFirst.connect('clicked', addAction);
    noQuick.add_suffix(addFirst);
    quick.add(noQuick);
    const edit = a => editAction(win, a, n => { config.actions[config.actions.indexOf(a)] = n; changed(); });
    quick.header_suffix = iconButton('plus', 'Add a quick action', addAction);
    let rows: [Adw.PreferencesGroup, Gtk.Widget][] = [];
    let dragged: Action | null = null;
    const kind = (a: Action) => DEV.includes(a.type) ? 'dev' : TYPES[a.type].card ? 'tab' : 'quick';
    const sameKind = (x: Action, y: Action) => kind(x) === kind(y);
    const placeAt = (a: Action, target: Action) => {
        const from = config.actions.indexOf(a), to = config.actions.indexOf(target);
        config.actions.splice(from, 1);
        config.actions.splice(config.actions.indexOf(target) + (from < to ? 1 : 0), 0, a);
        changed();
    };
    const makeRow = (a: Action, i: number, list: Action[]) => {
        const row = new Adw.ActionRow({title: a.name, subtitle: TYPES[a.type].label, use_markup: false,
            subtitle_lines: 1, activatable: true, tooltip_text: a.value || null});
        const actions = new Gio.SimpleActionGroup(), menu = new Gio.Menu();
        const item = (label: string, id: string, run: () => void) => {
            const act = new Gio.SimpleAction({name: id});
            act.connect('activate', run);
            actions.add_action(act);
            menu.append(label, `row.${id}`);
        };
        row.add_prefix(iconWidget(a.icon, 20));
        const handle = new Gtk.Image({icon_name: 'list-drag-handle-symbolic', css_classes: ['dim-label'],
            tooltip_text: a.enabled ? 'Drag to reorder' : null, opacity: a.enabled ? 1 : 0});
        row.add_prefix(handle);
        if (a.enabled) {
            const drag = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
            drag.connect('prepare', () => {
                dragged = a;
                return Gdk.ContentProvider.new_for_value(a.name);
            });
            drag.connect('drag-begin', source => source.set_icon(new Gtk.WidgetPaintable({widget: row}), 24, 20));
            drag.connect('drag-end', () => { dragged = null; });
            row.add_controller(drag);
            const drop = Gtk.DropTarget.new(GObject.TYPE_STRING, Gdk.DragAction.MOVE);
            drop.connect('drop', () => {
                const from = dragged;
                if (!from || from === a || !from.enabled || !sameKind(from, a))
                    return false;
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => { placeAt(from, a); return GLib.SOURCE_REMOVE; });
                return true;
            });
            row.add_controller(drop);
            const swap = (other: Action) => () => {
                const [x, y] = [config.actions.indexOf(a), config.actions.indexOf(other)];
                [config.actions[x], config.actions[y]] = [other, a];
                changed();
            };
            if (i > 0)
                item('Move up', 'up', swap(list[i - 1]));
            if (i < list.length - 1)
                item('Move down', 'down', swap(list[i + 1]));
        }
        item('Edit', 'edit', () => edit(a));
        if (!TYPES[a.type].card)
            item('Delete', 'delete', () => { config.actions.splice(config.actions.indexOf(a), 1); changed(); });
        row.insert_action_group('row', actions);
        const more = new Gtk.MenuButton({icon_name: 'view-more-symbolic', menu_model: menu, valign: Gtk.Align.CENTER,
            css_classes: ['flat'], tooltip_text: 'More'});
        more.update_property([Gtk.AccessibleProperty.LABEL], [`More for ${a.name}`]);
        row.add_suffix(more);
        const full = !a.enabled && kind(a) === 'quick' && shown().length >= MAX_QUICK;
        if (full) {
            row.add_suffix(iconButton('plus', 'Replace an item in the panel', () =>
                editAction(win, a, (edited, old) => {
                    old.enabled = false;
                    config.actions[config.actions.indexOf(a)] = {...edited, enabled: true};
                    changed();
                }, shown())));
        } else {
            const on = new Gtk.Switch({active: a.enabled, valign: Gtk.Align.CENTER, tooltip_text: 'Show in the panel'});
            on.update_property([Gtk.AccessibleProperty.LABEL], [`Show ${a.name} in the panel`]);
            on.connect('notify::active', () => {
                a.enabled = on.active;
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => { changed(); return GLib.SOURCE_REMOVE; });
            });
            row.add_suffix(on);
        }
        row.connect('activated', () => edit(a));
        return row;
    };
    const changed = () => { save(); refresh(); };
    const refresh = () => {
        rows.forEach(([g, r]) => g.remove(r));
        const inGroup = (group: Adw.PreferencesGroup, list: Action[]) =>
            list.map((a, i): [Adw.PreferencesGroup, Gtk.Widget] => [group, makeRow(a, i, list)]);
        const visible = config.actions.filter(a => !ON_HOME.includes(a.type));
        const tabs = visible.filter(a => kind(a) === 'tab'), devs = visible.filter(a => kind(a) === 'dev'), quicks = visible.filter(a => kind(a) === 'quick');
        const on = (l: Action[]) => l.filter(a => a.enabled), off = (l: Action[]) => l.filter(a => !a.enabled);
        const group = (g: Adw.PreferencesGroup, l: Action[]) => [...inGroup(g, on(l)), ...off(l).map((a): [Adw.PreferencesGroup, Gtk.Widget] => [g, makeRow(a, 0, [a])])];
        quick.description = `Buttons along the bottom of the panel, ${shown().length} of ${MAX_QUICK} used`;
        rows = [...group(onTab, tabs), ...group(devGroup, devs), ...group(quick, quicks)];
        rows.forEach(([g, r]) => g.add(r));
        noQuick.visible = quicks.length === 0;
        projectsGroup.visible = devs.some(a => a.type === 'projects');
    };
    refresh();

    const look = new Adw.PreferencesGroup({title: 'General'});
    const musicGroup = new Adw.PreferencesGroup({title: 'Music', description: 'What is playing in Spotify, a browser or any other player'});
    const clipGroup = new Adw.PreferencesGroup({title: 'Clipboard'});
    let into = island;
    const combo = (title, labels, selected, onPick) => {
        const row = new Adw.ComboRow({title, model: Gtk.StringList.new(labels), selected});
        row.connect('notify::selected', () => onPick(row.selected));
        into.add(row);
        return row;
    };
    const toggle = (title, subtitle, active, onChange) => {
        const row = new Adw.SwitchRow({title, subtitle, active});
        row.connect('notify::active', () => onChange(row.active));
        into.add(row);
        return row;
    };
    const islandPreview = new Gtk.DrawingArea({content_height: 210, margin_top: 8, css_classes: ['panel-preview']});
    islandPreview.set_draw_func((_widget, cr, w, h) => {
        const surface = win.get_surface();
        const monitor = surface ? win.get_display().get_monitor_at_surface(surface) : null;
        const side = SIDES[sideRow.selected] ?? 'right', [x, y] = hubSpot(side);
        const scale = Math.min(0.85 * islandScale(config, monitor?.get_geometry()), side === 'top' ? Infinity : (h - 16) / 240);
        const inset = 27 * scale;
        cr.translate(side === 'left' ? inset : side === 'right' ? w - inset : w / 2, side === 'top' ? inset : h / 2);
        cr.scale(scale, scale);
        cr.translate(-x, -y);
        cr.pushGroup();
        setTheme(chosenTheme(config.colors));
        draw(cr, {side, light: false, live: SAMPLE_LIVE});
        cr.popGroupToSource();
        cr.paint();
        cr.$dispose();
    });
    island.add(islandPreview);
    const faceRow = new Adw.SwitchRow({title: 'Face when idle', subtitle: 'When there is nothing to show, the island has a small face that blinks',
        active: config.face !== false});
    faceRow.connect('notify::active', () => { config.face = faceRow.active; save(); });
    const sizeRow = new Adw.ActionRow({title: 'Custom size', subtitle: config.sizePercent + '%'});
    const slider = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, MIN_SIZE_PERCENT, MAX_SIZE_PERCENT, 1);
    slider.set_size_request(105, -1);
    slider.set_value(config.sizePercent);
    slider.update_property([Gtk.AccessibleProperty.LABEL], ['Island size percentage']);
    slider.valign = Gtk.Align.CENTER;
    const resetSize = new Gtk.Button({icon_name: 'edit-undo-symbolic', tooltip_text: 'Reset to 100%', valign: Gtk.Align.CENTER});
    resetSize.update_property([Gtk.AccessibleProperty.LABEL], ['Reset to 100%']);
    resetSize.connect('clicked', () => slider.set_value(100));
    slider.connect('value-changed', () => {
        config.sizePercent = Math.round(slider.get_value());
        sizeRow.subtitle = config.sizePercent + '%';
        islandPreview.queue_draw();
        save();
    });
    sizeRow.add_suffix(slider);
    sizeRow.add_suffix(resetSize);
    sizeRow.visible = config.size === 'custom';
    combo('Size', ['Automatic', 'Custom'], config.size === 'custom' ? 1 : 0, i => {
        config.size = i ? 'custom' : 'automatic';
        sizeRow.visible = config.size === 'custom';
        islandPreview.queue_draw();
        save();
    });
    island.add(sizeRow);
    island.add(faceRow);
    sideRow.connect('notify::selected', () => islandPreview.queue_draw());
    into = look;
    combo('Open with', ['Click', 'Hover'], config.openOn === 'hover' ? 1 : 0,
        i => { config.openOn = i ? 'hover' : 'click'; save(); });
    toggle('Auto-hide', 'Shrink to a thin strip when not in use', config.autoHide, v => { config.autoHide = v; save(); });
    if (canQuiet)
        toggle('Quiet while focusing', 'Pause notification banners while the focus timer runs', config.focusQuiet,
            v => { config.focusQuiet = v; save(); });
    into = musicGroup;
    toggle('Song change message', 'While Music is on, the island shows each new song for a moment', config.songMessage,
        v => { config.songMessage = v; save(); });
    toggle('Lyrics', 'Click the cover in Music to show the words, from lrclib.net. Only the song and artist are sent', config.lyrics,
        v => { config.lyrics = v; save(); });
    into = clipGroup;
    toggle('Clipboard history', 'The last 50 copies; secrets marked by password managers are skipped', config.clipboard,
        v => { config.clipboard = v; save(); });
    toggle('Keep after restart', 'Saved unencrypted in ~/.config/ledge, readable only by you. Off: only pinned items are kept',
        config.clipboardKeep, v => { config.clipboardKeep = v; save(); });
    into = look;
    toggle('Start at login', '', getAutostart(), setAutostart);
    const shortcut = new Adw.ActionRow({title: 'Keyboard shortcut', activatable: canSetShortcut});
    shortcut.add_prefix(new Gtk.Image({icon_name: 'input-keyboard-symbolic'}));
    if (!canSetShortcut) {
        const command = `${COMMAND} --search`;
        shortcut.subtitle = `Add it in your desktop's keyboard settings, with the command ${command}`;
        const copy = new Gtk.Button({icon_name: 'edit-copy-symbolic', tooltip_text: 'Copy command',
            valign: Gtk.Align.CENTER, css_classes: ['flat']});
        copy.connect('clicked', () => copy.get_clipboard().set(command));
        shortcut.add_suffix(copy);
    }
    const binding = new Gtk.Label({valign: Gtk.Align.CENTER, css_classes: ['shortcut-key']});
    const showShortcut = () => {
        const [ok, key, mods] = Gtk.accelerator_parse(getShortcut());
        binding.label = ok && key ? Gtk.accelerator_get_label(key, mods!) : 'Set shortcut';
    };
    if (canSetShortcut) {
        shortcut.add_suffix(binding);
        shortcut.connect('activated', () => askShortcut(win, b => { setShortcut(b); showShortcut(); }));
        showShortcut();
    }
    shortcutGroup.add(shortcut);
    const editors = EDITORS.filter(cmd => cmd === config.editor || GLib.find_program_in_path(cmd));
    const weatherGroup = new Adw.PreferencesGroup({title: 'Weather',
        description: 'Shown at the top of Home. While this is on, your city is sent to open-meteo.com to get the forecast every 30 minutes'});
    into = weatherGroup;
    const weatherOn = toggle('Weather on Home', 'Now and the next three days', config.weather.on,
        v => { config.weather.on = v; config.weather.hint = true; save(); });
    const zone = zoneCity();
    const autoRow = toggle('Use my location', `From the system location service if it is on, otherwise your time zone${zone ? ` (${zone})` : ''}`,
        config.weather.auto, v => {
            config.weather.auto = v || config.weather.lat === null;
            if (autoRow.active !== config.weather.auto)
                autoRow.active = config.weather.auto;
            save();
        });
    const city = new Adw.EntryRow({title: 'Or choose a city', text: config.weather.auto ? '' : config.weather.place, show_apply_button: true});
    city.connect('apply', () => {
        const name = city.text.trim();
        if (!name)
            return;
        city.title = 'Finding the city…';
        city.remove_css_class('error');
        findPlace(name).then(found => {
            if (!found) {
                city.title = 'City not found. Try another spelling';
                city.add_css_class('error');
                return;
            }
            Object.assign(config.weather, found, {on: true, auto: false});
            city.title = 'Or choose a city';
            city.text = found.place;
            weatherOn.active = true;
            autoRow.active = false;
            save();
        }).catch(e => {
            city.title = `Could not search: ${e.message}`;
            city.add_css_class('error');
        });
    });
    weatherGroup.add(city);
    combo('Units', ['Celsius', 'Fahrenheit'], config.weather.unit === 'f' ? 1 : 0,
        i => { config.weather.unit = i ? 'f' : 'c'; save(); });
    into = projectsGroup;
    combo('Opens in', ['Automatic', ...editors], editors.indexOf(config.editor) + 1, i => {
        config.editor = editors[i - 1] ?? '';
        save();
    });

    const colorGroup = new Adw.PreferencesGroup({title: 'Colors', description: 'Text and icons switch to dark or light to stay readable'});
    const colors = config.colors;
    const swatches = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, max_children_per_line: 12, min_children_per_line: 6,
        column_spacing: 0, row_spacing: 4, homogeneous: true, css_classes: ['swatches']});
    const swatchName = new Gtk.Label({xalign: 0, css_classes: ['dim-label', 'swatch-name']});
    const names: Record<string, string> = {grey: 'Soft grey', custom: 'Your color',
        ...Object.fromEntries(Object.entries(PRESETS).map(([id, [name]]) => [id, name]))};
    const showName = () => { swatchName.label = names[colors.preset] ?? ''; };
    const swatch = (id, name, paint) => {
        const area = new Gtk.DrawingArea({content_width: 30, content_height: 30});
        area.set_draw_func((_w, cr, width, height) => {
            cr.arc(width / 2, height / 2, 15, 0, 2 * Math.PI);
            cr.clip();
            paint(cr, width, height);
            cr.$dispose();
        });
        const b = new Gtk.ToggleButton({child: area, tooltip_text: name, active: colors.preset === id, css_classes: ['swatch']});
        b.update_property([Gtk.AccessibleProperty.LABEL], [name]);
        b.connect('toggled', () => {
            if (!b.active) {
                if (colors.preset === id)
                    b.active = true;
                return;
            }
            colors.preset = id;
            islandPreview.queue_draw();
            for (const other of swatchButtons)
                if (other !== b)
                    other.active = false;
            showCustom();
            showName();
            save();
        });
        swatchButtons.push(b);
        swatches.append(b);
        return area;
    };
    const swatchButtons: Gtk.ToggleButton[] = [];
    const fill = (cr, list, w, h, angle = 0) => {
        if (list.length === 1) {
            cr.setSourceRGB(...list[0]);
        } else {
            const a = angle * Math.PI / 180;
            const pat = new Cairo.LinearGradient(w / 2 - Math.cos(a) * w / 2, h / 2 - Math.sin(a) * h / 2, w / 2 + Math.cos(a) * w / 2, h / 2 + Math.sin(a) * h / 2);
            list.forEach((c, i) => pat.addColorStopRGB(i, c[0], c[1], c[2]));
            cr.setSource(pat);
        }
        cr.paint();
    };
    swatch('grey', 'Soft grey', (cr) => {
        cr.setSourceRGB(0.15, 0.15, 0.15);
        cr.paint();
    });
    for (const [id, [name, list]] of Object.entries(PRESETS))
        swatch(id, name, (cr, w, h) => fill(cr, list.map(rgb), w, h));
    const customSwatch = swatch('custom', 'Your color', (cr, w, h) => {
        fill(cr, [rgb(colors.custom[0])], w, h);
        const c = rgb(colors.custom[0]), dark = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.55;
        paintIcon(cr, 'palette', w / 2, h / 2, 16, dark ? [0.14, 0.14, 0.14] : [0.96, 0.96, 0.96], 1);
    });
    const swatchBox = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
    swatchBox.append(swatches);
    swatchBox.append(swatchName);
    showName();
    colorGroup.add(new Adw.PreferencesRow({child: swatchBox, activatable: false, title: 'Colors'}));

    const pickColor = (title, index) => {
        const rgba = new Gdk.RGBA();
        rgba.parse(colors.custom[index] ?? colors.custom[0]);
        const button = new Gtk.ColorDialogButton({dialog: new Gtk.ColorDialog({with_alpha: false, title}), rgba, valign: Gtk.Align.CENTER});
        button.connect('notify::rgba', () => {
            const c = button.rgba;
            colors.custom[index] = toHex([c.red, c.green, c.blue]);
            islandPreview.queue_draw();
            customSwatch.queue_draw();
            save();
        });
        const row = new Adw.ActionRow({title, activatable_widget: button});
        row.add_suffix(button);
        colorGroup.add(row);
        return row;
    };
    const firstRow = pickColor('Color', 0);
    function showCustom() {
        firstRow.visible = colors.preset === 'custom';
    }
    showCustom();
    const musicRow = new Adw.SwitchRow({title: 'Follow the music', subtitle: 'While a song plays, colors come from its cover (needs Music)',
        active: colors.music});
    musicRow.connect('notify::active', () => { colors.music = musicRow.active; save(); });
    colorGroup.add(musicRow);

    const tools = new Adw.PreferencesGroup({title: 'AI providers', description: 'Shown in AI usage when they are on this computer'});
    const about = {claude: 'Limits and tokens', codex: '5-hour and weekly limits, plus tokens, from its logs',
        antigravity: 'Limits, from its own agy /usage command every 15 minutes', copilot: 'Tokens, from the Copilot CLI',
        cursor: 'Monthly limit. Sends your Cursor login token to Cursor’s own server',
        opencode: 'Tokens, from its database'};
    for (const [id, name] of Object.entries(PROVIDERS)) {
        const sw = new Gtk.Switch({active: !config.aiOff.includes(id), valign: Gtk.Align.CENTER});
        sw.update_property([Gtk.AccessibleProperty.LABEL], [`Show ${name}`]);
        const r = new Adw.ActionRow({title: name, subtitle: about[id], activatable_widget: sw});
        r.add_prefix(iconWidget(id, 20));
        r.add_suffix(sw);
        sw.connect('notify::active', () => {
            config.aiOff = sw.active ? config.aiOff.filter(k => k !== id) : [...config.aiOff, id];
            save();
        });
        tools.add(r);
        if (id === 'claude')
            opened.providerRow = r;
    }

    const ai = new Adw.PreferencesGroup({title: 'AI limits'});
    const warn = new Adw.SwitchRow({title: 'Warn near a limit', subtitle: 'At 80%, 90% and 100%, while AI usage is switched on',
        active: config.warnings});
    warn.connect('notify::active', () => { config.warnings = warn.active; save(); });
    ai.add(warn);
    into = ai;
    const showRow = combo('Island shows', ['Most used limit', '5-hour limit', 'Weekly limit'],
        Math.max(0, AI_SHOW.indexOf(config.aiShow)), i => { config.aiShow = AI_SHOW[i]; save(); });
    showRow.subtitle = 'A tool without that limit shows its highest one';

    const aboutGroup = new Adw.PreferencesGroup({title: 'Ledge', description: 'Your dev status, on the edge of the screen'});
    const version = VERSION.startsWith('@') ? 'Development build' : VERSION;
    aboutGroup.add(new Adw.ActionRow({title: 'Version', subtitle: version}));
    const updateRow = new Adw.ActionRow({title: 'Updates', subtitle: 'Checks GitHub for a newer version, only when you click'});
    const updateButton = new Gtk.Button({valign: Gtk.Align.CENTER,
        child: new Adw.ButtonContent({icon_name: 'software-update-available-symbolic', label: 'Check'})});
    const updateText = (label: string) => { (updateButton.child as Adw.ButtonContent).label = label; };
    let available: string | null = null;
    const relaunch = () => {
        Gio.Subprocess.new(['sh', '-c', 'sleep 1; exec "$0" -m "$1" about', 'gjs', GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'settings.js'])],
            Gio.SubprocessFlags.NONE);
        win.close();
    };
    updateButton.connect('clicked', () => {
        updateRow.remove_css_class('error');
        if (available && !canUpdate()) {
            Gtk.show_uri(win, `${RELEASES}/tag/v${available}`, Gdk.CURRENT_TIME);
            return;
        }
        updateButton.sensitive = false;
        const target = available;
        const job = target
            ? installVersion(target, text => { updateRow.subtitle = text; }).then(() => {
                updateRow.subtitle = `Updated to ${target}. Reopening Settings…`;
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => { relaunch(); return GLib.SOURCE_REMOVE; });
            })
            : (updateRow.subtitle = 'Checking…', latestVersion().then(latest => {
                if (!VERSION.startsWith('@') && newer(latest, VERSION)) {
                    available = latest;
                    updateRow.subtitle = canUpdate() ? `Ledge ${latest} is available` : `Ledge ${latest} is available. Install it with your package manager`;
                    updateText(canUpdate() ? 'Update' : 'Download');
                    updateButton.add_css_class('suggested-action');
                } else {
                    updateRow.subtitle = `You have the latest version, ${latest}`;
                }
                updateButton.sensitive = true;
            }));
        job.catch(e => {
            updateRow.subtitle = `${target ? 'Could not update' : 'Could not check'}: ${e.message}`;
            updateRow.add_css_class('error');
            updateButton.sensitive = true;
        });
    });
    updateRow.add_suffix(updateButton);
    aboutGroup.add(updateRow);
    const report = () => [`Ledge ${version}`, GLib.get_os_info('PRETTY_NAME') ?? 'Unknown Linux',
        `Desktop: ${GLib.getenv('XDG_CURRENT_DESKTOP') ?? 'unknown'}`, `Session: ${GLib.getenv('XDG_SESSION_TYPE') ?? 'unknown'}`,
        `Placement: ${placement}`, `GTK ${Gtk.MAJOR_VERSION}.${Gtk.MINOR_VERSION}.${Gtk.MICRO_VERSION}, ` +
        `libadwaita ${Adw.MAJOR_VERSION}.${Adw.MINOR_VERSION}.${Adw.MICRO_VERSION}`].join('\n');
    const copyRow = new Adw.ActionRow({title: 'Details for a bug report',
        subtitle: 'Version, distribution, desktop and session. Nothing personal'});
    const copyButton = new Gtk.Button({label: 'Copy', valign: Gtk.Align.CENTER});
    copyButton.connect('clicked', () => {
        copyButton.get_clipboard().set(report());
        copyButton.label = 'Copied';
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1600, () => { copyButton.label = 'Copy'; return GLib.SOURCE_REMOVE; });
    });
    copyRow.add_suffix(copyButton);
    aboutGroup.add(copyRow);
    const issues = new Adw.ActionRow({title: 'Report a bug', subtitle: 'Opens the issues page on GitHub', activatable: true});
    issues.add_suffix(iconWidget('external-link', 16));
    issues.connect('activated', () => Gtk.show_uri(win, ISSUES, Gdk.CURRENT_TIME));
    aboutGroup.add(issues);
    const welcomeRow = new Adw.ActionRow({title: 'Welcome', subtitle: 'Show the first-run tips on Home again'});
    const welcomeButton = new Gtk.Button({label: 'Show again', valign: Gtk.Align.CENTER});
    welcomeButton.connect('clicked', () => {
        setWelcomed(false);
        welcomeButton.label = 'Done';
        welcomeButton.sensitive = false;
    });
    welcomeRow.add_suffix(welcomeButton);
    aboutGroup.add(welcomeRow);

    const SECTIONS: [string, string, string, Gtk.Widget[]][] = [
        ['features', 'Features', 'layout-grid', [onTab, quick]],
        ['dev', 'Dev', 'code', [devGroup, projectsGroup]],
        ['appearance', 'Appearance', 'palette', [island, colorGroup]],
        ['behavior', 'Behavior', 'zap', [look, shortcutGroup]],
        ['media', 'Music and clipboard', 'music', [musicGroup, clipGroup]],
        ['ai', 'AI usage', 'ai-brain', [tools, ai]],
        ['weather', 'Weather', 'weather-few-clouds-symbolic', [weatherGroup]],
        ['about', 'About', 'help-about-symbolic', [aboutGroup]],
    ];
    const stack = new Gtk.Stack({transition_type: Gtk.StackTransitionType.CROSSFADE, transition_duration: 120});
    for (const [id, , , groups] of SECTIONS) {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 28, margin_top: 20, margin_bottom: 36,
            margin_start: 24, margin_end: 24});
        groups.forEach(group => box.append(group));
        const clamp = new Adw.Clamp({maximum_size: 680, tightening_threshold: 600, child: box});
        stack.add_named(new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, child: clamp}), id);
    }

    const list = new Gtk.ListBox({css_classes: ['navigation-sidebar'], vexpand: true});
    for (const [id, title, icon] of SECTIONS) {
        const line = new Gtk.Box({spacing: 10});
        line.append(icon.endsWith('-symbolic') ? new Gtk.Image({icon_name: icon, width_request: 22, height_request: 22}) : iconWidget(icon, 16));
        line.append(new Gtk.Label({label: title, xalign: 0}));
        list.append(new Gtk.ListBoxRow({child: line}));
    }
    const contentPage = new Adw.NavigationPage({title: SECTIONS[0][1], tag: 'content'});
    const split = new Adw.NavigationSplitView({min_sidebar_width: 184, max_sidebar_width: 216, sidebar_width_fraction: 0.20});
    list.connect('row-selected', (_l, r) => {
        if (!r)
            return;
        const [id, title] = SECTIONS[r.get_index()];
        stack.visible_child_name = id;
        contentPage.title = title;
        split.show_content = true;
    });
    const show = (id: string) => list.select_row(list.get_row_at_index(SECTIONS.findIndex(x => x[0] === id)));
    opened.showSection = show;

    const sideView = new Adw.ToolbarView({content: list});
    sideView.add_top_bar(new Adw.HeaderBar({show_title: true, title_widget: new Adw.WindowTitle({title: 'Ledge'})}));
    split.sidebar = new Adw.NavigationPage({title: 'Ledge', child: sideView});
    const contentView = new Adw.ToolbarView({content: stack});
    contentView.add_top_bar(new Adw.HeaderBar());
    contentPage.child = contentView;
    split.content = contentPage;
    win.content = split;
    const narrow = new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse('max-width: 620sp')});
    narrow.add_setter(split, 'collapsed', true);
    win.add_breakpoint(narrow);
    show('features');
    return {win, editAction};
}

Gtk.Window.set_default_icon_name(APP_ID);
const app = new Adw.Application({application_id: `${APP_ID}.Settings`,
    flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE | (GLib.getenv('LEDGE_SHOT') ? Gio.ApplicationFlags.NON_UNIQUE : 0)});
app.connect('activate', () => {
    const win = app.active_window ?? buildWindow(app).win;
    const [w, h] = (GLib.getenv('LEDGE_SHOT_SIZE') ?? '').split('x').map(Number);
    if (w && h)
        win.set_default_size(w, h);
    win.present();
    const shot = GLib.getenv('LEDGE_SHOT');
    if (shot) {
        if (GLib.getenv('LEDGE_SHOT_PAGE'))
            opened.showSection?.(GLib.getenv('LEDGE_SHOT_PAGE')!);
        if (GLib.getenv('LEDGE_SHOT_EDIT'))
            editAction(win, config.actions[1], () => {});
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
            const p = new Gtk.WidgetPaintable({widget: win});
            const s = Gtk.Snapshot.new();
            const k = Number(GLib.getenv('LEDGE_SHOT_SCALE')) || 1;
            s.scale(k, k);
            p.snapshot(s, win.get_width(), win.get_height());
            win.get_renderer()!.render_texture(s.to_node()!, null).save_to_png(shot);
            app.quit();
            return false;
        });
    }
});
app.connect('command-line', (_app, cmd) => {
    app.activate();
    const section = ['features', 'dev', 'appearance', 'behavior', 'media', 'ai', 'weather', 'about'].find(id => cmd.get_arguments().includes(id));
    if (section)
        opened.showSection?.(section);
    if (cmd.get_arguments().includes('providers')) {
        const win = app.active_window;
        if (!win)
            return 0;
        opened.showSection?.('ai');
        win.add_tick_callback(() => {
            const row = opened.providerRow;
            if (!row)
                return GLib.SOURCE_REMOVE;
            if (!row.get_height())
                return GLib.SOURCE_CONTINUE;
            const group = row.get_ancestor(Adw.PreferencesGroup.$gtype)!;
            const scroll = group.get_ancestor(Gtk.ScrolledWindow.$gtype) as Gtk.ScrolledWindow;
            row.grab_focus();
            const [ok, , y] = group.translate_coordinates(scroll, 0, 0);
            if (ok && scroll)
                scroll.vadjustment.value += y - 12;
            return GLib.SOURCE_REMOVE;
        });
    }
    return 0;
});
await app.runAsync(['ledge-settings', ...ARGV]);
