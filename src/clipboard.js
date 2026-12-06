// Clipboard history, newest first. Pinned items are always saved; the rest too while
// "Keep after restart" is on, so an update or a restart does not empty it.
import Gdk from 'gi://Gdk?version=3.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=3.0';
import {CONFIG_DIR} from './config.js';
import {placement} from './desktop.js';

const MAX_ITEMS = 50, MAX_IMAGES = 10, MAX_TEXT = 1_000_000, MAX_PIXELS = 20_000_000;
const DATA = GLib.build_filenamev([CONFIG_DIR, 'data']);
const PINNED = GLib.build_filenamev([DATA, 'pinned.json']);
const PINS = GLib.build_filenamev([DATA, 'pins']); // pictures of saved items
const HISTORY = GLib.build_filenamev([DATA, 'history.json']); // the unpinned ones
// Password managers add this type to what they copy.
const SECRET = /password|concealed|secret/i;

// What kind of item is this text?
export function classify(text) {
    const t = text.trim();
    if (/^https?:\/\/\S+$/i.test(t))
        return 'link';
    if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t) || /^(rgb|hsl)a?\([\d\s.,%/]+\)$/i.test(t))
        return 'color';
    return 'text';
}

const pathOf = uri => Gio.File.new_for_uri(uri).get_path();
const baseName = uri => GLib.path_get_basename(pathOf(uri) ?? uri);

export function titleOf(item) {
    if (item.note)
        return item.note;
    if (item.type === 'files')
        return item.files.length > 1 ? `${item.files.length} files` : baseName(item.files[0]);
    if (item.type === 'image')
        return `${item.image.get_width()} × ${item.image.get_height()}`;
    return item.text.trim().replace(/\s+/g, ' ').slice(0, 200);
}
export const searchText = item => [item.note, item.text, item.type, ...(item.files ?? []).map(baseName)]
    .filter(Boolean).join(' ').toLowerCase();

export class ClipboardHistory {
    // enabled(): false pauses recording. keep(): save unpinned items too. onChange(): the list changed.
    constructor({enabled, keep = () => false, onChange = () => {}}) {
        Object.assign(this, {enabled, keep, onChange});
        this.items = [];
        this._load();
    }

    watch() {
        this.clip = Gtk.Clipboard.get(Gdk.Atom.intern('CLIPBOARD', false));
        // On native Wayland (the layer shell) GTK sees copies only while Ledge has the focus.
        // wl-paste can watch all of them, where the compositor allows it (KDE, Hyprland, Sway…).
        if (placement === 'layer' && GLib.find_program_in_path('wl-paste'))
            this._watchWayland();
        else
            this._watchGtk();
    }

    _watchGtk() {
        this.clip.connect('owner-change', () => {
            if (this.enabled())
                this._capture();
        });
    }

    // wl-paste --watch runs `echo` after every copy: one line each.
    _watchWayland() {
        const started = GLib.get_monotonic_time();
        const proc = Gio.Subprocess.new(['wl-paste', '--watch', 'echo'],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        const lines = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe(), close_base_stream: true});
        const next = () => lines.read_line_async(GLib.PRIORITY_DEFAULT, null, (_s, res) => {
            const [line] = lines.read_line_finish_utf8(res);
            if (line === null) { // stopped. Right away: this compositor does not allow watching.
                if (GLib.get_monotonic_time() - started < 2_000_000)
                    this._watchGtk();
                return;
            }
            if (this.enabled())
                this._captureWayland().catch(logError);
            next();
        });
        next();
        this._wlWatch = proc;
    }

    // On quit: wl-paste would go on running.
    stop() {
        this._wlWatch?.force_exit();
        this._wlWatch = null;
    }

    async _captureWayland() {
        const turn = this._turn = (this._turn ?? 0) + 1;
        const paste = async (...args) => {
            const proc = Gio.Subprocess.new(['wl-paste', '--no-newline', ...args],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            const [out] = await new Promise((resolve, reject) => proc.communicate_async(null, null, (p, res) => {
                try { resolve(p.communicate_finish(res).slice(1)); } catch (e) { reject(e); }
            }));
            return proc.get_successful() && out ? out : null;
        };
        const current = () => turn === this._turn && this.enabled();
        const types = new TextDecoder().decode((await paste('--list-types'))?.toArray() ?? new Uint8Array()).split('\n');
        if (!current() || types.some(t => SECRET.test(t)))
            return;
        const has = re => types.find(t => re.test(t));
        const text = bytes => new TextDecoder().decode(bytes.toArray());
        const uris = has(/^(text\/uri-list|x-special\/gnome-copied-files)$/);
        const plain = has(/^(text\/plain;charset=utf-8|UTF8_STRING|text\/plain|STRING|TEXT)$/i);
        const image = has(/^image\/(png|jpeg|bmp|gif|webp)$/);
        if (uris) {
            const out = await paste('--type', uris);
            const files = out ? text(out).split(/\r?\n/).filter(l => /^[a-z]+:\/\//.test(l)) : [];
            if (current() && files.length)
                this.add({type: 'files', files});
        } else if (plain) {
            const out = await paste('--type', plain);
            const value = out && out.get_size() <= MAX_TEXT * 4 ? text(out) : '';
            if (current() && value.trim() && value.length <= MAX_TEXT)
                this.add({type: classify(value), text: value});
        } else if (image) {
            const out = await paste('--type', image);
            if (!out || !current())
                return;
            const pixbuf = GdkPixbuf.Pixbuf.new_from_stream(Gio.MemoryInputStream.new_from_bytes(out), null);
            if (pixbuf.get_width() * pixbuf.get_height() <= MAX_PIXELS)
                this.add({type: 'image', image: pixbuf});
        }
    }

    _capture() {
        // A newer copy makes answers for an older one useless.
        const turn = this._turn = (this._turn ?? 0) + 1;
        const then = f => (_c, value) => {
            if (turn === this._turn && value && this.enabled())
                f(value);
        };
        this.clip.request_targets(then(atoms => {
            const names = atoms.map(String); // GJS turns Gdk.Atom into a string
            if (names.some(n => SECRET.test(n)))
                return;
            const has = re => names.some(n => re.test(n));
            if (has(/^(text\/uri-list|x-special\/gnome-copied-files)$/)) {
                this.clip.request_uris(then(uris => uris.length && this.add({type: 'files', files: uris})));
            } else if (has(/^(UTF8_STRING|STRING|text\/plain)/)) {
                this.clip.request_text(then(text => {
                    if (text.trim() && text.length <= MAX_TEXT)
                        this.add({type: classify(text), text});
                }));
            } else if (has(/^image\//)) {
                this.clip.request_image(then(image => {
                    if (image.get_width() * image.get_height() <= MAX_PIXELS)
                        this.add({type: 'image', image});
                }));
            }
        }));
    }

    add(data) {
        const key = `${data.type} ${data.text ?? data.files?.join('\n') ??
            GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, data.image.read_pixel_bytes())}`;
        const old = this.items.find(i => i.key === key); // copied again: move to the front
        const item = old ?? {...data, key, id: GLib.uuid_string_random()};
        item.time = Date.now();
        this.items = [item, ...this.items.filter(i => i !== item)];
        let images = 0, count = 0;
        this.items = this.items.filter(i => i.pinned ||
            (++count <= MAX_ITEMS && (i.type !== 'image' || ++images <= MAX_IMAGES)));
        this._later();
        this.onChange();
    }

    remove(item) {
        const remaining = this.items.filter(i => i !== item);
        if (item.pinned)
            this._save(remaining);
        this.items = remaining;
        this._later();
        this.onChange();
    }

    // Pinned items stay.
    clear(ids = null) {
        this.items = this.items.filter(i => i.pinned || (ids && !ids.has(i.id)));
        this._later();
        this.onChange();
    }

    setPinned(item, pinned) {
        this._save(this.items.map(i => i === item ? {...i, pinned} : i));
        item.pinned = pinned;
        this.onChange();
    }

    setNote(item, note) {
        note = note.trim();
        if (item.pinned)
            this._save(this.items.map(i => i === item ? {...i, note} : i));
        item.note = note;
        this._later();
        this.onChange();
    }

    // Puts an item back on the clipboard.
    copy(item) {
        if (item.type === 'image') {
            this.clip.set_image(item.image);
        } else if (item.type === 'files') {
            // GTK3 cannot offer files from JavaScript; wl-copy can. Otherwise copy the paths.
            if (GLib.find_program_in_path('wl-copy')) {
                const p = Gio.Subprocess.new(['wl-copy', '--type', 'text/uri-list'], Gio.SubprocessFlags.STDIN_PIPE);
                p.communicate_utf8_async(`${item.files.join('\r\n')}\r\n`, null, null);
            } else {
                this.copyPath(item);
            }
        } else {
            this.clip.set_text(item.text, -1);
        }
    }

    copyPath(item) {
        this.clip.set_text(item.files.map(u => pathOf(u) ?? u).join('\n'), -1);
    }

    // Saves now what keep() asks for: after "Keep after restart" changes, or before quitting.
    persist() {
        if (this._laterId)
            GLib.source_remove(this._laterId);
        this._laterId = 0;
        try {
            this._save(this.items);
        } catch (e) {
            logError(e, 'Could not save the clipboard history');
        }
    }

    // Copies come in bursts: save once they settle.
    _later() {
        if (!this.keep() || this._laterId)
            return;
        this._laterId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            this._laterId = 0;
            this.persist();
            return GLib.SOURCE_REMOVE;
        });
    }

    // --- saved items on disk, readable only by this user ---
    _save(items) {
        GLib.mkdir_with_parents(PINS, 0o700);
        const pinned = items.filter(i => i.pinned), kept = this.keep() ? items.filter(i => !i.pinned) : [];
        const images = [...pinned, ...kept].filter(i => i.type === 'image');
        const created = [];
        try {
            for (const i of images) {
                const file = Gio.File.new_for_path(GLib.build_filenamev([PINS, `${i.id}.png`]));
                if (!file.query_exists(null)) {
                    const [, bytes] = i.image.save_to_bufferv('png', [], []);
                    file.replace_contents(bytes, null, false, Gio.FileCreateFlags.PRIVATE, null);
                    created.push(file);
                }
            }
            const write = (path, list) => Gio.File.new_for_path(path).replace_contents(
                new TextEncoder().encode(JSON.stringify(list.map(({image: _image, ...rest}) => rest))),
                null, false, Gio.FileCreateFlags.PRIVATE, null);
            write(PINNED, pinned);
            if (kept.length)
                write(HISTORY, kept);
            else if (GLib.file_test(HISTORY, GLib.FileTest.EXISTS))
                GLib.unlink(HISTORY);
        } catch (e) {
            for (const file of created)
                GLib.unlink(file.get_path());
            throw e;
        }
        // Remove old images only after the new manifest is on disk.
        const keep = new Set(images.map(i => `${i.id}.png`));
        let dir;
        try {
            dir = GLib.Dir.open(PINS, 0);
        } catch (e) {
            logError(e, 'Could not clean up old pinned images');
            return;
        }
        for (let name; (name = dir.read_name()) !== null;) {
            if (!keep.has(name))
                GLib.unlink(GLib.build_filenamev([PINS, name]));
        }
        dir.close();
    }

    _load() {
        for (const path of [PINNED, HISTORY]) {
            if (!GLib.file_test(path, GLib.FileTest.EXISTS))
                continue;
            try {
                for (const i of JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1]))) {
                    try {
                        if (this.items.some(x => x.id === i.id))
                            continue;
                        if (i.type === 'image')
                            i.image = GdkPixbuf.Pixbuf.new_from_file(GLib.build_filenamev([PINS, `${GLib.path_get_basename(i.id)}.png`]));
                        this.items.push(i);
                    } catch (e) {
                        logError(e, 'Skipping a saved image');
                    }
                }
            } catch (e) {
                logError(e, 'Could not read saved clipboard items');
            }
        }
        // Newest first, pinned or not.
        this.items.sort((a, b) => (b.time ?? 0) - (a.time ?? 0));
    }
}
export {baseName, pathOf};
