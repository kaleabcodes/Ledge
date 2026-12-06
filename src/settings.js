#!/usr/bin/env -S gjs -m
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import Cairo from 'cairo';
import {APP_ID, EDITORS, MAX_ACTIONS, PROVIDERS, SIDES, SIZES, THEMES, TYPES, loadConfig, saveConfig, loadState, saveState} from './config.js';
import {ICONS, paintIcon} from './icons.js';
import {DIRECTIONS, PRESETS, rgb, toHex} from './colors.js';
import * as spotify from './spotify.js';
import {COMMAND, getAutostart, setAutostart, canSetShortcut, getShortcut, setShortcut,
    hasClaude, getClaudeLimits, setClaudeLimits} from './system.js';

const config = loadConfig();
const save = () => saveConfig(config);
const actionTypes = Object.keys(TYPES).filter(k => !TYPES[k].card);

// Bundled icon in the surrounding text colour.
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
    b.connect('clicked', onClick);
    return b;
}

// A grid of toggle buttons where one is selected.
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

function editAction(win, original, onSave, replacements = []) {
    const a = {...original};
    const card = TYPES[a.type].card;
    const typeKeys = card ? [a.type] : actionTypes;
    const dialog = new Adw.Dialog({title: original.name ? 'Edit action' : 'New action', content_width: 460, content_height: 520});
    const page = new Adw.PreferencesPage();
    const main = new Adw.PreferencesGroup();
    const name = new Adw.EntryRow({title: 'Name', text: a.name});
    const type = new Adw.ComboRow({title: 'Does', model: Gtk.StringList.new(typeKeys.map(k => TYPES[k].label)),
        selected: typeKeys.indexOf(a.type), visible: !card});
    const value = new Adw.EntryRow({text: a.value, use_markup: false});
    const apps = Gio.AppInfo.get_all().filter(x => x.should_show())
        .sort((x, y) => x.get_display_name().localeCompare(y.get_display_name()));
    const app = new Adw.ComboRow({title: 'App', model: Gtk.StringList.new(apps.map(x => x.get_display_name())),
        enable_search: true, expression: Gtk.PropertyExpression.new(Gtk.StringObject.$gtype, null, 'string')});
    const found = apps.findIndex(x => x.get_id() === a.value);
    app.selected = Math.max(0, found);
    const browse = iconButton('folder-open', 'Choose folder', () => {
        new Gtk.FileDialog({title: 'Choose folder'}).select_folder(win, null, (d, res) => {
            try {
                value.text = d.select_folder_finish(res).get_path() ?? '';
            } catch {
                // cancelled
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
    // Let combinations that GNOME normally takes reach this window.
    const surface = win.get_surface();
    surface.inhibit_system_shortcuts(null);
    dialog.connect('closed', () => surface.restore_system_shortcuts());
    dialog.present(win);
    dialog.grab_focus();
}

export function buildWindow(app) {
    const css = new Gtk.CssProvider();
    // Same greys as the island and its cards, instead of the system accent colour.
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
.shortcut-key { background: rgba(${ink},.065); border: 1px solid rgba(${ink},.13); border-radius: 6px; padding: 3px 9px; }
list.boxed-list { border-radius: 18px; box-shadow: none; }
list.boxed-list > row:first-child { border-top-left-radius: 18px; border-top-right-radius: 18px; }
list.boxed-list > row:last-child { border-bottom-left-radius: 18px; border-bottom-right-radius: 18px; }
switch:checked > slider { background: ${paper}; }
.swatches { padding: 10px 12px; }
.swatches button.swatch { padding: 3px; min-width: 0; min-height: 0; border-radius: 99px; background: none; box-shadow: none; }
.swatches button.swatch:checked { box-shadow: inset 0 0 0 2px rgb(${ink}); }
.swatches button.swatch:hover { background: rgba(${ink},.08); }
.navigation-sidebar { background: none; padding: 6px 4px; }
.navigation-sidebar > row { border-radius: 10px; margin: 1px 6px; padding: 9px 10px; color: rgba(${ink},.78); }
.navigation-sidebar > row:hover { background: rgba(${ink},.06); }
.navigation-sidebar > row:selected { background: rgba(${ink},.11); color: rgb(${ink}); font-weight: 600; }
button.quit { padding: 9px 10px; border-radius: 10px; color: rgba(${ink},.6); font-weight: 400; }
button.quit:hover { color: rgb(${ink}); background: rgba(${ink},.06); }
flowbox.columns > flowboxchild { padding: 0; }
.sidebar-pane, .sidebar-pane headerbar { background: rgba(${ink},.035); }`);
    };
    const applyTheme = () => {
        style.color_scheme = {system: Adw.ColorScheme.DEFAULT, dark: Adw.ColorScheme.FORCE_DARK,
            light: Adw.ColorScheme.FORCE_LIGHT}[config.theme];
    };
    applyTheme();
    restyle();
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

    const win = new Adw.ApplicationWindow({application: app, title: 'Ledge', default_width: 1040, default_height: 720,
        width_request: 360, height_request: 400});

    const shown = () => config.actions.filter(a => a.enabled);
    const top = new Adw.PreferencesGroup({title: 'Panel preview', description: 'What the panel shows. Click an item to change it'});
    const sidePicker = Gtk.DropDown.new_from_strings(['Left edge', 'Right edge', 'Top edge']);
    sidePicker.tooltip_text = 'Screen side';
    sidePicker.selected = SIDES.indexOf(loadState().side);
    sidePicker.connect('notify::selected', () => {
        const side = SIDES[sidePicker.selected];
        if (side && side !== loadState().side)
            saveState({...loadState(), side});
    });
    win.connect('notify::is-active', () => { sidePicker.selected = SIDES.indexOf(loadState().side); });
    sidePicker.valign = Gtk.Align.CENTER;
    const island = new Adw.PreferencesGroup({title: 'Island'});
    const sideRow = new Adw.ActionRow({title: 'Screen edge', subtitle: 'You can also drag the island to another edge'});
    sideRow.add_suffix(sidePicker);
    island.add(sideRow);

    const preview = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6, css_classes: ['panel-preview']});
    top.add(preview);
    const shortcutGroup = new Adw.PreferencesGroup({title: 'Keyboard'});
    style.connect('notify::dark', restyle);

    function refreshPreview() {
        while (preview.get_first_child())
            preview.remove(preview.get_first_child());
        const tabs = shown().filter(a => TYPES[a.type].card);
        if (config.clipboard)
            tabs.push({type: 'clipboard', name: 'Clipboard', icon: 'history'});
        const actions = shown().filter(a => !TYPES[a.type].card);
        for (const [list, isTab] of [[tabs, true], [actions, false]]) {
            if (!list.length)
                continue;
            if (!isTab && tabs.length)
                preview.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));
            const flow = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, homogeneous: isTab,
                min_children_per_line: 1, max_children_per_line: 7, column_spacing: 3,
                halign: isTab ? Gtk.Align.FILL : Gtk.Align.START,
                css_classes: [isTab ? 'preview-tabs' : 'preview-actions']});
            for (const a of list) {
                const content = new Gtk.Box({orientation: isTab ? Gtk.Orientation.VERTICAL : Gtk.Orientation.HORIZONTAL,
                    spacing: isTab ? 3 : 7, halign: Gtk.Align.CENTER});
                content.append(iconWidget(a.icon, isTab ? 20 : 16));
                content.append(new Gtk.Label({label: a.name, ellipsize: Pango.EllipsizeMode.END, max_width_chars: 16}));
                const button = new Gtk.Button({child: content, tooltip_text: a.name, css_classes: ['flat']});
                button.connect('clicked', () => {
                    if (a.type === 'clipboard') {
                        show('media');
                        clipboardRow.grab_focus();
                    }
                    else
                        edit(a);
                });
                flow.append(button);
            }
            preview.append(flow);
        }
        if (!tabs.length && !actions.length)
            preview.append(new Gtk.Label({label: 'Enable a feature or action to preview your panel.', wrap: true}));
    }

    const onTab = new Adw.PreferencesGroup({title: 'Feature tabs'});
    const quick = new Adw.PreferencesGroup({title: 'Quick actions'});
    const more = new Adw.PreferencesGroup({title: 'Turned off', description: 'Switch on what you want to use'});
    const edit = a => editAction(win, a, n => { config.actions[config.actions.indexOf(a)] = n; changed(); });
    quick.header_suffix = iconButton('plus', 'Add your own action', () =>
        editAction(win, {name: '', type: 'app', value: '', icon: 'star'}, (a, old) => {
            if (old)
                old.enabled = false;
            config.actions.unshift({...a, enabled: true});
            changed();
        }, shown().length >= MAX_ACTIONS ? shown() : []));
    let rows = [];
    const makeRow = (a, i, list) => {
        const row = new Adw.ActionRow({title: a.name, subtitle: TYPES[a.type].label, use_markup: false,
            subtitle_lines: 1, activatable: true, tooltip_text: a.value || null});
        row.add_prefix(iconWidget(a.icon, 20));
        if (a.enabled) {
            const swap = other => () => {
                const [x, y] = [config.actions.indexOf(a), config.actions.indexOf(other)];
                [config.actions[x], config.actions[y]] = [other, a];
                changed();
            };
            row.add_suffix(iconButton('chevron-up', 'Move up', swap(list[i - 1]), i > 0));
            row.add_suffix(iconButton('chevron-down', 'Move down', swap(list[i + 1]), i < list.length - 1));
        } else if (!TYPES[a.type].card) {
            row.add_suffix(iconButton('trash', 'Delete', () => { config.actions.splice(config.actions.indexOf(a), 1); changed(); }));
        }
        const full = !a.enabled && shown().length >= MAX_ACTIONS;
        if (full) {
            row.add_suffix(iconButton('plus', 'Replace an item in the panel', () =>
                editAction(win, a, (edited, old) => {
                    old.enabled = false;
                    config.actions[config.actions.indexOf(a)] = {...edited, enabled: true};
                    changed();
                }, shown())));
        } else {
            const on = new Gtk.Switch({active: a.enabled, valign: Gtk.Align.CENTER, tooltip_text: 'Show in the panel'});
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
        const off = config.actions.filter(a => !a.enabled);
        const enabled = shown();
        onTab.description = `${enabled.length} of ${MAX_ACTIONS} slots used`;
        const inGroup = (group, list) => list.map((a, i) => [group, makeRow(a, i, list)]);
        rows = [...inGroup(onTab, enabled.filter(a => TYPES[a.type].card)),
            ...inGroup(quick, enabled.filter(a => !TYPES[a.type].card)), ...inGroup(more, off)];
        rows.forEach(([g, r]) => g.add(r));
        more.visible = off.length > 0;
        refreshPreview();
    };
    refresh();

    // Behaviour, and the switches of each section: `into` is the group they go in.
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
    const sizes = Object.keys(SIZES);
    combo('Size', ['Small', 'Medium', 'Large'], sizes.indexOf(config.size),
        i => { config.size = sizes[i]; save(); refresh(); });
    combo('Theme', ['Follow system', 'Dark', 'White'], THEMES.indexOf(config.theme),
        i => { config.theme = THEMES[i]; save(); applyTheme(); });
    into = look;
    combo('Open with', ['Click', 'Hover'], config.openOn === 'hover' ? 1 : 0,
        i => { config.openOn = i ? 'hover' : 'click'; save(); });
    toggle('Auto-hide', 'Shrink to a thin strip when not in use', config.autoHide, v => { config.autoHide = v; save(); });
    into = musicGroup;
    toggle('Song change message', 'While Music is on, the island shows each new song for a moment', config.songMessage,
        v => { config.songMessage = v; save(); });
    toggle('Lyrics', 'Click the cover in Music to show the words, from lrclib.net. Only the song and artist are sent', config.lyrics,
        v => { config.lyrics = v; save(); });
    // Spotify likes: your own Spotify app, then sign in in the browser.
    const spotifyRow = new Adw.ExpanderRow({title: 'Like songs in Spotify', subtitle: ''});
    const idRow = new Adw.EntryRow({title: 'Client ID of your Spotify app', text: spotify.clientId()});
    const help = new Adw.ActionRow({title: 'How to get one', subtitle:
        `At developer.spotify.com/dashboard create an app with the Web API and the redirect URI ${spotify.REDIRECT}, then copy its client ID here. ` +
        'The sign-in token stays on this computer and goes only to Spotify.', subtitle_lines: 4});
    const connectButton = new Gtk.Button({valign: Gtk.Align.CENTER});
    const showSpotify = (message = null) => {
        const on = spotify.connected();
        spotifyRow.subtitle = message ?? (on ? 'Connected: a heart in the music controller saves the song' : 'Not connected');
        connectButton.label = on ? 'Disconnect' : 'Connect';
        connectButton.css_classes = on ? [] : ['suggested-action'];
        idRow.sensitive = !on;
    };
    connectButton.connect('clicked', () => {
        if (spotify.connected()) {
            spotify.disconnect();
            showSpotify();
            return;
        }
        connectButton.sensitive = false;
        showSpotify('Finish signing in in your browser…');
        spotify.connect(idRow.text, uri => Gtk.show_uri(win, uri, Gdk.CURRENT_TIME))
            .then(() => showSpotify(), e => showSpotify(e.message))
            .finally(() => { connectButton.sensitive = true; });
    });
    spotifyRow.add_suffix(connectButton);
    spotifyRow.add_row(idRow);
    spotifyRow.add_row(help);
    showSpotify();
    musicGroup.add(spotifyRow);
    into = clipGroup;
    const clipboardRow = toggle('Clipboard history', 'The last 50 copies; secrets marked by password managers are skipped', config.clipboard,
        v => { config.clipboard = v; save(); refreshPreview(); });
    toggle('Keep after restart', 'Saved unencrypted in ~/.config/ledge, readable only by you. Off: only pinned items are kept',
        config.clipboardKeep, v => { config.clipboardKeep = v; save(); });
    into = look;
    toggle('Start at login', '', getAutostart(), setAutostart);
    const shortcut = new Adw.ActionRow({title: 'Keyboard shortcut', activatable: canSetShortcut});
    shortcut.add_prefix(new Gtk.Image({icon_name: 'input-keyboard-symbolic'}));
    if (!canSetShortcut) {
        // Only GNOME lets an app add a shortcut. Elsewhere: the command to add by hand.
        const command = `${COMMAND} --toggle`;
        shortcut.subtitle = `Add it in your desktop's keyboard settings, with the command ${command}`;
        const copy = new Gtk.Button({icon_name: 'edit-copy-symbolic', tooltip_text: 'Copy command',
            valign: Gtk.Align.CENTER, css_classes: ['flat']});
        copy.connect('clicked', () => copy.get_clipboard().set(command));
        shortcut.add_suffix(copy);
    }
    const binding = new Gtk.Label({valign: Gtk.Align.CENTER, css_classes: ['shortcut-key']});
    const showShortcut = () => {
        const [ok, key, mods] = Gtk.accelerator_parse(getShortcut());
        binding.label = ok && key ? Gtk.accelerator_get_label(key, mods) : 'Set shortcut';
    };
    if (canSetShortcut) {
        shortcut.add_suffix(binding);
        shortcut.connect('activated', () => askShortcut(win, b => { setShortcut(b); showShortcut(); }));
        shortcut.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        showShortcut();
    }
    shortcutGroup.add(shortcut);
    const editors = EDITORS.filter(cmd => cmd === config.editor || GLib.find_program_in_path(cmd));
    combo('Project editor', ['Automatic', ...editors], editors.indexOf(config.editor) + 1, i => {
        config.editor = editors[i - 1] ?? '';
        save();
    });

    // Colours of the island and its panel.
    const colorGroup = new Adw.PreferencesGroup({title: 'Colors', description: 'Text and icons switch to dark or light to stay readable'});
    const colors = config.colors;
    const swatches = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, max_children_per_line: 11, min_children_per_line: 6,
        column_spacing: 0, row_spacing: 4, homogeneous: true, css_classes: ['swatches']});
    const swatch = (id, name, paint) => {
        const area = new Gtk.DrawingArea({content_width: 30, content_height: 30});
        area.set_draw_func((_w, cr, width, height) => {
            cr.arc(width / 2, height / 2, 15, 0, 2 * Math.PI);
            cr.clip();
            paint(cr, width, height);
            cr.$dispose();
        });
        const b = new Gtk.ToggleButton({child: area, tooltip_text: name, active: colors.preset === id, css_classes: ['swatch']});
        b.connect('toggled', () => {
            if (!b.active) {
                if (colors.preset === id)
                    b.active = true; // one is always chosen
                return;
            }
            colors.preset = id;
            for (const other of swatchButtons)
                if (other !== b)
                    other.active = false;
            showCustom();
            save();
        });
        swatchButtons.push(b);
        swatches.append(b);
        return area;
    };
    const swatchButtons = [];
    const fill = (cr, list, w, h, angle = 0) => {
        if (list.length === 1) {
            cr.setSourceRGB(...list[0]);
        } else {
            const a = angle * Math.PI / 180;
            const pat = new Cairo.LinearGradient(w / 2 - Math.cos(a) * w / 2, h / 2 - Math.sin(a) * h / 2, w / 2 + Math.cos(a) * w / 2, h / 2 + Math.sin(a) * h / 2);
            list.forEach((c, i) => pat.addColorStopRGB(i, ...c));
            cr.setSource(pat);
        }
        cr.paint();
    };
    swatch('grey', 'Soft grey (follows Theme)', (cr, w, h) => {
        cr.setSourceRGB(0.965, 0.965, 0.965);
        cr.paint();
        cr.moveTo(w, 0);
        cr.lineTo(w, h);
        cr.lineTo(0, h);
        cr.closePath();
        cr.setSourceRGB(0.15, 0.15, 0.15);
        cr.fill();
    });
    for (const [id, [name, list]] of Object.entries(PRESETS))
        swatch(id, name, (cr, w, h) => fill(cr, list.map(rgb), w, h));
    const customSwatch = swatch('custom', 'Your colors', (cr, w, h) => {
        fill(cr, (colors.gradient ? colors.custom : colors.custom.slice(0, 1)).map(rgb), w, h, DIRECTIONS[colors.direction]);
        const c = rgb(colors.custom[0]), dark = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.55;
        paintIcon(cr, 'palette', w / 2, h / 2, 16, dark ? [0.14, 0.14, 0.14] : [0.96, 0.96, 0.96], 1);
    });
    colorGroup.add(new Adw.PreferencesRow({child: swatches, activatable: false, title: 'Colors'}));

    const pickColor = (title, index) => {
        const rgba = new Gdk.RGBA();
        rgba.parse(colors.custom[index] ?? colors.custom[0]);
        const button = new Gtk.ColorDialogButton({dialog: new Gtk.ColorDialog({with_alpha: false, title}), rgba, valign: Gtk.Align.CENTER});
        button.connect('notify::rgba', () => {
            const c = button.rgba;
            colors.custom[index] = toHex([c.red, c.green, c.blue]);
            if (colors.custom.length < 2)
                colors.custom[1] = colors.custom[0];
            customSwatch.queue_draw();
            save();
        });
        const row = new Adw.ActionRow({title, activatable_widget: button});
        row.add_suffix(button);
        colorGroup.add(row);
        return row;
    };
    const firstRow = pickColor('Color', 0);
    const gradientRow = new Adw.SwitchRow({title: 'Gradient', subtitle: 'Blend into a second color', active: colors.gradient});
    colorGroup.add(gradientRow);
    const secondRow = pickColor('Second color', 1);
    const directions = Object.keys(DIRECTIONS);
    const directionRow = new Adw.ComboRow({title: 'Direction', model: Gtk.StringList.new(['Across', 'Down', 'Diagonal']),
        selected: directions.indexOf(colors.direction)});
    directionRow.connect('notify::selected', () => { colors.direction = directions[directionRow.selected]; customSwatch.queue_draw(); save(); });
    colorGroup.add(directionRow);
    gradientRow.connect('notify::active', () => { colors.gradient = gradientRow.active; showCustom(); customSwatch.queue_draw(); save(); });
    function showCustom() {
        const on = colors.preset === 'custom';
        firstRow.visible = gradientRow.visible = on;
        secondRow.visible = directionRow.visible = on && colors.gradient;
    }
    showCustom();
    const musicRow = new Adw.SwitchRow({title: 'Follow the music', subtitle: 'While a song plays, colors come from its cover (needs Music)',
        active: colors.music});
    musicRow.connect('notify::active', () => { colors.music = musicRow.active; save(); });
    colorGroup.add(musicRow);

    const tools = new Adw.PreferencesGroup({title: 'AI providers', description: 'Shown in AI usage when they are on this computer'});
    const about = {claude: 'Limits (see below) and tokens', codex: 'Weekly limit and tokens, from its logs',
        antigravity: 'Limits, from its own agy /usage command every 15 minutes', copilot: 'Tokens, from the Copilot CLI',
        cursor: 'Monthly limit. Sends your Cursor login token to Cursor’s own server',
        opencode: 'Tokens, from its database'};
    for (const [id, name] of Object.entries(PROVIDERS)) {
        const r = new Adw.SwitchRow({title: name, subtitle: about[id], active: !config.aiOff.includes(id)});
        r.add_prefix(iconWidget(id, 20));
        r.connect('notify::active', () => {
            config.aiOff = r.active ? config.aiOff.filter(k => k !== id) : [...config.aiOff, id];
            save();
        });
        tools.add(r);
        if (id === 'claude')
            win.providerRow = r;
    }

    const ai = new Adw.PreferencesGroup({title: 'AI limits'});
    const warn = new Adw.SwitchRow({title: 'Warn near a limit', subtitle: 'At 80%, 90% and 100%, while AI usage is switched on',
        active: config.warnings});
    warn.connect('notify::active', () => { config.warnings = warn.active; save(); });
    ai.add(warn);
    const explain = 'Adds a status line script to Claude Code. Your current one keeps working, and settings.json is backed up.';
    const claude = new Adw.SwitchRow({title: 'Show Claude percentage', active: getClaudeLimits(), sensitive: hasClaude(),
        subtitle: hasClaude() ? explain : 'Claude Code was not found on this computer'});
    claude.connect('notify::active', () => {
        if (claude.active === getClaudeLimits())
            return;
        try {
            setClaudeLimits(claude.active);
            claude.subtitle = explain;
        } catch (e) {
            claude.subtitle = e.message;
            claude.active = getClaudeLimits();
        }
    });
    ai.add(claude);

    // The window: sections in a sidebar, each page using the width it has. Wide windows put
    // a page's groups in two columns.
    const SECTIONS = [
        ['features', 'Features', 'layout-grid', [top], [[onTab, quick], [more]]],
        ['appearance', 'Appearance', 'palette', [], [[island], [colorGroup]]],
        ['behavior', 'Behavior', 'zap', [], [[look], [shortcutGroup]]],
        ['media', 'Music and clipboard', 'music', [], [[musicGroup], [clipGroup]]],
        ['ai', 'AI usage', 'ai-brain', [], [[tools], [ai]]],
    ];
    const stack = new Gtk.Stack({transition_type: Gtk.StackTransitionType.CROSSFADE, transition_duration: 120});
    for (const [id, , , full, columns] of SECTIONS) {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 28, margin_top: 20, margin_bottom: 36,
            margin_start: 24, margin_end: 24});
        full.forEach(w => box.append(w));
        const flow = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, homogeneous: true, min_children_per_line: 1,
            max_children_per_line: columns.length, column_spacing: 28, row_spacing: 28, valign: Gtk.Align.START, css_classes: ['columns']});
        for (const groups of columns) {
            const column = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 28, valign: Gtk.Align.START, width_request: 300});
            groups.forEach(g => column.append(g));
            flow.append(column);
            column.get_parent().focusable = false;
        }
        box.append(flow);
        const clamp = new Adw.Clamp({maximum_size: 1560, tightening_threshold: 1200, child: box});
        stack.add_named(new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, child: clamp}), id);
    }

    const list = new Gtk.ListBox({css_classes: ['navigation-sidebar'], vexpand: true});
    for (const [id, title, icon] of SECTIONS) {
        const line = new Gtk.Box({spacing: 12});
        line.append(iconWidget(icon, 18));
        line.append(new Gtk.Label({label: title, xalign: 0}));
        const r = new Gtk.ListBoxRow({child: line});
        r.section = id;
        list.append(r);
    }
    const contentPage = new Adw.NavigationPage({title: SECTIONS[0][1], tag: 'content'});
    const split = new Adw.NavigationSplitView({min_sidebar_width: 210, max_sidebar_width: 260, sidebar_width_fraction: 0.22});
    list.connect('row-selected', (_l, r) => {
        if (!r)
            return;
        stack.visible_child_name = r.section;
        contentPage.title = SECTIONS.find(x => x[0] === r.section)[1];
        split.show_content = true;
    });
    const show = id => list.select_row([...Array(SECTIONS.length).keys()].map(i => list.get_row_at_index(i)).find(r => r.section === id));
    win.showSection = show;

    const side = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
    side.append(list);
    const foot = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4, margin_start: 12, margin_end: 12, margin_bottom: 12});
    const quit = new Gtk.Button({css_classes: ['flat', 'quit'], tooltip_text: 'Close the island and its panel'});
    const quitLine = new Gtk.Box({spacing: 12});
    quitLine.append(iconWidget('x', 18));
    quitLine.append(new Gtk.Label({label: 'Quit Ledge', xalign: 0}));
    quit.child = quitLine;
    quit.connect('clicked', () => {
        Gio.Subprocess.new(GLib.shell_parse_argv(`${COMMAND} --quit`)[1], Gio.SubprocessFlags.NONE);
        win.close();
    });
    foot.append(quit);
    side.append(foot);
    const sideView = new Adw.ToolbarView({content: side});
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

const app = new Adw.Application({application_id: `${APP_ID}.Settings`,
    flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE | (GLib.getenv('LEDGE_SHOT') ? Gio.ApplicationFlags.NON_UNIQUE : 0)});
app.connect('activate', () => {
    const win = app.active_window ?? buildWindow(app).win;
    const [w, h] = (GLib.getenv('LEDGE_SHOT_SIZE') ?? '').split('x').map(Number);
    if (w && h)
        win.set_default_size(w, h); // test hook
    win.present();
    // Test hook: render the window to a PNG and exit.
    const shot = GLib.getenv('LEDGE_SHOT');
    if (shot) {
        if (GLib.getenv('LEDGE_SHOT_PAGE'))
            win.showSection(GLib.getenv('LEDGE_SHOT_PAGE'));
        if (GLib.getenv('LEDGE_SHOT_EDIT'))
            editAction(win, config.actions[1], () => {});
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
            const p = new Gtk.WidgetPaintable({widget: win});
            const s = Gtk.Snapshot.new();
            const k = Number(GLib.getenv('LEDGE_SHOT_SCALE')) || 1; // 2 for sharp README images
            s.scale(k, k);
            p.snapshot(s, win.get_width(), win.get_height());
            win.get_renderer().render_texture(s.to_node(), null).save_to_png(shot);
            app.quit();
            return false;
        });
    }
});
app.connect('command-line', (_app, cmd) => {
    app.activate();
    if (cmd.get_arguments().includes('providers')) {
        const win = app.active_window;
        win.showSection('ai');
        win.add_tick_callback(() => {
            const row = win.providerRow;
            if (!row.get_height())
                return GLib.SOURCE_CONTINUE;
            const group = row.get_ancestor(Adw.PreferencesGroup.$gtype);
            const scroll = group.get_ancestor(Gtk.ScrolledWindow.$gtype);
            row.grab_focus();
            const [ok, , y] = group.translate_coordinates(scroll, 0, 0);
            if (ok)
                scroll.vadjustment.value += y - 12;
            return GLib.SOURCE_REMOVE;
        });
    }
    return 0;
});
app.run(['ledge-settings', ...ARGV]);
