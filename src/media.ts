import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';

const PREFIX = 'org.mpris.MediaPlayer2.';
const PATH = '/org/mpris/MediaPlayer2';
const PLAYER = 'org.mpris.MediaPlayer2.Player';
const COVERS = GLib.build_filenamev([GLib.get_user_cache_dir(), 'ledge', 'covers']);
const KEEP = 60;
const RECENT = 60e6;

export function clock(us) {
    const s = Math.max(0, Math.floor((us ?? 0) / 1e6)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    const ss = `${s % 60}`.padStart(2, '0');
    return h ? `${h}:${`${m}`.padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function readMeta(m = {}) {
    const artist = Array.isArray(m['xesam:artist']) ? m['xesam:artist'].filter(Boolean).join(', ') : m['xesam:artist'] ?? '';
    let title = m['xesam:title'] ?? '';
    if (!title && typeof m['xesam:url'] === 'string')
        title = decodeURIComponent(m['xesam:url'].split('/').pop() ?? '').replace(/\.[a-z0-9]{2,4}$/i, '');
    const length = Number(m['mpris:length'] ?? 0);
    return {title, artist, album: m['xesam:album'] ?? '', length: Number.isFinite(length) && length > 0 ? length : 0,
        art: typeof m['mpris:artUrl'] === 'string' ? m['mpris:artUrl'] : '', track: m['mpris:trackid'] ?? ''};
}

const unpack = v => v?.recursiveUnpack?.() ?? v;
const now = () => GLib.get_monotonic_time();

export const shared: {media: Media | null} = {media: null};

export type Player = {name: string; identity: string; status: string; meta: any; position: number; at: number;
    changed: number; proxy: Gio.DBusProxy | null; [more: string]: any};

export class Media {
    declare players: Map<string, Player>;
    declare chosen: string | null;
    declare covers: Map<string, string | null>;
    declare bus: Gio.DBusConnection;
    declare _sub: number;
    declare onChange: () => void;
    declare onTrack: (p: Player) => void;
    constructor({onChange = () => {}, onTrack = (_p: Player) => {}}: {onChange?: () => void, onTrack?: (p: Player) => void} = {}) {
        Object.assign(this, {onChange, onTrack});
        this.players = new Map();
        this.chosen = null;
        this.covers = new Map();
        this.bus = Gio.DBus.session;
        this._sub = this.bus.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
            '/org/freedesktop/DBus', null, Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _m, args) => {
                const [name, , owner] = <[string, string, string]>args.deepUnpack();
                if (!name.startsWith(PREFIX))
                    return;
                if (owner)
                    this._add(name);
                else
                    this._remove(name);
            });
        this.bus.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames', null,
            null, Gio.DBusCallFlags.NONE, -1, null, (c, res) => {
                try {
                    (<[string[]]>c!.call_finish(res).deepUnpack())[0].filter(n => n.startsWith(PREFIX)).forEach(n => this._add(n));
                } catch (e) {
                    logError(e, 'Listing media players');
                }
            });
    }

    destroy() {
        this.bus.signal_unsubscribe(this._sub);
        for (const name of [...this.players.keys()])
            this._remove(name, true);
    }

    _add(name) {
        if (this.players.has(name))
            return;
        const p: Player = {name, identity: name.slice(PREFIX.length).split('.')[0], status: 'Stopped', meta: readMeta(),
            position: 0, at: now(), changed: now(), proxy: null};
        p.identity = p.identity.charAt(0).toUpperCase() + p.identity.slice(1);
        this.players.set(name, p);
        Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES, null, name, PATH, PLAYER,
            null, (_o, res) => {
                try {
                    p.proxy = Gio.DBusProxy.new_for_bus_finish(res);
                } catch (e) {
                    logError(e, `Media player ${name}`);
                    return;
                }
                const proxy = p.proxy;
                if (!this.players.has(name))
                    return;
                proxy.connect('g-properties-changed', (_p, changed) => this._update(p, unpack(changed)));
                proxy.connect('g-signal', (_p, _s, signal, params) => {
                    if (signal === 'Seeked') {
                        this._setPosition(p, Number((<[number]>params.deepUnpack())[0]));
                        this.onChange();
                    }
                });
                const all = {};
                for (const key of proxy.get_cached_property_names() ?? [])
                    all[key] = unpack(proxy.get_cached_property(key));
                this._update(p, all, true);
                this.syncPosition(p);
            });
        this._get(name, 'org.mpris.MediaPlayer2', 'Identity', v => {
            if (typeof v === 'string' && v)
                p.identity = v;
            this.onChange();
        });
    }

    _remove(name, quiet = false) {
        if (!this.players.delete(name))
            return;
        if (this.chosen === name)
            this.chosen = null;
        if (!quiet)
            this.onChange();
    }

    _get(name, iface, prop, done) {
        this.bus.call(name, PATH, 'org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', [iface, prop]),
            null, Gio.DBusCallFlags.NONE, 2000, null, (c, res) => {
                try {
                    done(unpack((<[GLib.Variant]>c!.call_finish(res).deepUnpack())[0]));
                } catch {
                }
            });
    }

    _update(p, changed, first = false) {
        const oldTrack = `${p.meta.track} ${p.meta.title} ${p.meta.artist}`, wasPlaying = p.status === 'Playing';
        if ('Metadata' in changed)
            p.meta = readMeta(changed.Metadata);
        if ('PlaybackStatus' in changed) {
            p.position = this.position(p);
            p.at = now();
            p.status = changed.PlaybackStatus;
        }
        for (const key of ['Shuffle', 'LoopStatus', 'CanGoNext', 'CanGoPrevious', 'CanPlay', 'CanPause', 'CanSeek', 'CanControl'])
            if (key in changed)
                p[key] = changed[key];
        if ('Position' in changed)
            this._setPosition(p, Number(changed.Position));
        p.changed = now();
        const track = `${p.meta.track} ${p.meta.title} ${p.meta.artist}`;
        if (!first && track !== oldTrack) {
            this._stopSkipping(p);
            this._setPosition(p, 0);
            this.syncPosition(p);
        }
        if (!first && p.status === 'Playing' && p.meta.title && (track !== oldTrack || !wasPlaying && track !== p.announced)) {
            p.announced = track;
            this.onTrack(p);
        } else if (first) {
            p.announced = track;
        }
        if (p.meta.art)
            this.cover(p);
        this.onChange();
    }

    _setPosition(p, us) {
        p.position = Number.isFinite(us) ? us : 0;
        p.at = now();
    }

    syncPosition(p = this.current) {
        if (!p)
            return;
        this._get(p.name, PLAYER, 'Position', v => {
            const guess = this.position(p);
            this._setPosition(p, Number(v));
            if (Math.abs(this.position(p) - guess) > 1.5e6)
                this.onChange();
        });
    }

    position(p = this.current) {
        if (!p)
            return 0;
        const pos = p.position + (p.status === 'Playing' ? now() - p.at : 0);
        return p.meta.length ? Math.min(pos, p.meta.length) : pos;
    }

    get current() {
        if (this.chosen && this.players.has(this.chosen))
            return this.players.get(this.chosen);
        const list = [...this.players.values()].filter(p => p.meta.title);
        return list.filter(p => p.status === 'Playing').toSorted((a, b) => b.changed - a.changed)[0] ??
            list.filter(p => p.status === 'Paused').toSorted((a, b) => b.changed - a.changed)[0] ?? null;
    }

    get active() {
        const p = this.current;
        return p && (p.status === 'Playing' || p.status === 'Paused' && now() - p.changed < RECENT) ? p : null;
    }

    get list() {
        return [...this.players.values()].filter(p => p.meta.title);
    }

    choose(name) {
        this.chosen = name;
        this.syncPosition();
        this.onChange();
    }

    _call(p, method, args: GLib.Variant | null = null, failed = () => {}) {
        p?.proxy?.call(method, args, Gio.DBusCallFlags.NONE, 3000, null, (proxy, res) => {
            try {
                proxy.call_finish(res);
            } catch (e) {
                logError(e, `${p.identity}: ${method}`);
                failed();
            }
        });
    }

    _confirmStatus(p) {
        if (p.confirmId)
            GLib.source_remove(p.confirmId);
        p.confirmId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
            p.confirmId = 0;
            if (this.players.get(p.name) === p)
                this._get(p.name, PLAYER, 'PlaybackStatus', v => {
                    if (typeof v === 'string' && v !== p.status)
                        this._update(p, {PlaybackStatus: v});
                });
            return GLib.SOURCE_REMOVE;
        });
    }

    playPause(p = this.current) {
        if (!p?.proxy)
            return;
        this._call(p, 'PlayPause', null, () => this._confirmStatus(p));
        p.position = this.position(p);
        p.at = now();
        p.status = p.status === 'Playing' ? 'Paused' : 'Playing';
        p.changed = now();
        this.onChange();
        this._confirmStatus(p);
    }

    _skip(p, method) {
        if (!p?.proxy)
            return;
        this._stopSkipping(p);
        p.skipping = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 6, () => {
            p.skipping = 0;
            this.onChange();
            return GLib.SOURCE_REMOVE;
        });
        this._call(p, method, null, () => {
            this._stopSkipping(p);
            this.onChange();
        });
        this.onChange();
    }

    _stopSkipping(p) {
        if (p.skipping)
            GLib.source_remove(p.skipping);
        p.skipping = 0;
    }

    next(p = this.current) {
        this._skip(p, 'Next');
    }

    previous(p = this.current) {
        if (p && this.position(p) > 5e6 && p.CanSeek !== false && p.meta.length)
            this.seek(0, p);
        else
            this._skip(p, 'Previous');
    }

    seek(us, p = this.current) {
        if (!p)
            return;
        us = Math.max(0, Math.min(Math.round(us), p.meta.length || us));
        if (p.meta.track && typeof p.meta.track === 'string' && p.meta.track.startsWith('/'))
            this._call(p, 'SetPosition', new GLib.Variant('(ox)', [p.meta.track, us]));
        else
            this._call(p, 'Seek', new GLib.Variant('(x)', [Math.round(us - this.position(p))]));
        this._setPosition(p, us);
        this.onChange();
    }

    _set(p, prop, value) {
        this.bus.call(p.name, PATH, 'org.freedesktop.DBus.Properties', 'Set', new GLib.Variant('(ssv)', [PLAYER, prop, value]),
            null, Gio.DBusCallFlags.NONE, 3000, null, (c, res) => {
                try {
                    c!.call_finish(res);
                } catch (e) {
                    logError(e, `${p.identity}: ${prop}`);
                }
            });
    }

    setShuffle(on, p = this.current) {
        if (p)
            this._set(p, 'Shuffle', GLib.Variant.new_boolean(on));
    }

    cycleLoop(p = this.current) {
        if (p)
            this._set(p, 'LoopStatus', GLib.Variant.new_string({None: 'Playlist', Playlist: 'Track'}[p.LoopStatus] ?? 'None'));
    }

    cover(p = this.current) {
        const url = p?.meta.art;
        if (!url)
            return null;
        if (this.covers.has(url))
            return this.covers.get(url);
        const png = GLib.build_filenamev([COVERS, `${GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, url, -1)}.png`]);
        if (GLib.file_test(png, GLib.FileTest.EXISTS)) {
            this.covers.set(url, png);
            return png;
        }
        this.covers.set(url, null);
        const done = source => {
            try {
                const pic = GdkPixbuf.Pixbuf.new_from_file_at_scale(source, 160, 160, true);
                GLib.mkdir_with_parents(COVERS, 0o700);
                pic.savev(png, 'png', [], []);
                this.covers.set(url, png);
                this._prune();
                this.onChange();
            } catch (e) {
                logError(e, 'Cover');
            }
        };
        if (url.startsWith('file://')) {
            done(GLib.filename_from_uri(url)[0]);
        } else if (url.startsWith('https://')) {
            GLib.mkdir_with_parents(COVERS, 0o700);
            const tmp = `${png}.download`;
            const proc = Gio.Subprocess.new(['curl', '-q', '-sS', '-f', '-L', '-m', '15', '--proto', '=https', '--max-filesize', '8000000',
                '-o', tmp, '--', url], Gio.SubprocessFlags.STDERR_SILENCE);
            proc.wait_check_async(null, (_p, res) => {
                try {
                    proc.wait_check_finish(res);
                    done(tmp);
                } catch {
                    this.covers.delete(url);
                }
                GLib.unlink(tmp);
            });
        }
        return null;
    }

    _prune() {
        try {
            const dir = Gio.File.new_for_path(COVERS), files: [string, number][] = [];
            const list = dir.enumerate_children('standard::name,time::modified', Gio.FileQueryInfoFlags.NONE, null);
            for (let info; (info = list.next_file(null));)
                files.push([info.get_name(), info.get_attribute_uint64('time::modified')]);
            files.sort((a, b) => b[1] - a[1]).slice(KEEP).forEach(([name]) => GLib.unlink(GLib.build_filenamev([COVERS, name])));
        } catch {
        }
    }
}
