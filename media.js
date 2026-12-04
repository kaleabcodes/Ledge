// What is playing, from any player that speaks MPRIS (Spotify, browsers, VLC, Rhythmbox...),
// and its controls. Players are followed through D-Bus signals; only the position is
// kept locally between updates.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';

const PREFIX = 'org.mpris.MediaPlayer2.';
const PATH = '/org/mpris/MediaPlayer2';
const PLAYER = 'org.mpris.MediaPlayer2.Player';
const COVERS = GLib.build_filenamev([GLib.get_user_cache_dir(), 'quick-access', 'covers']);
const KEEP = 60; // covers kept in the cache
const RECENT = 60e6; // a paused player still counts as current for a minute (microseconds)

// m:ss or h:mm:ss, from microseconds.
export function clock(us) {
    const s = Math.max(0, Math.floor((us ?? 0) / 1e6)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    const ss = `${s % 60}`.padStart(2, '0');
    return h ? `${h}:${`${m}`.padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// The useful parts of MPRIS metadata (already unpacked).
export function readMeta(m = {}) {
    const artist = Array.isArray(m['xesam:artist']) ? m['xesam:artist'].filter(Boolean).join(', ') : m['xesam:artist'] ?? '';
    let title = m['xesam:title'] ?? '';
    // Some players only give a file: show its name.
    if (!title && typeof m['xesam:url'] === 'string')
        title = decodeURIComponent(m['xesam:url'].split('/').pop() ?? '').replace(/\.[a-z0-9]{2,4}$/i, '');
    const length = Number(m['mpris:length'] ?? 0);
    return {title, artist, album: m['xesam:album'] ?? '', length: Number.isFinite(length) && length > 0 ? length : 0,
        art: typeof m['mpris:artUrl'] === 'string' ? m['mpris:artUrl'] : '', track: m['mpris:trackid'] ?? ''};
}

const unpack = v => v?.recursiveUnpack?.() ?? v;
const now = () => GLib.get_monotonic_time();

// Shared with the info card and the panel; set by main.js.
export const shared = {media: null};

export class Media {
    // onChange(): something changed. onTrack(player): another song started playing.
    constructor({onChange = () => {}, onTrack = () => {}} = {}) {
        Object.assign(this, {onChange, onTrack});
        this.players = new Map(); // bus name -> player
        this.chosen = null;
        this.covers = new Map(); // art url -> png path, or null while it loads
        this.bus = Gio.DBus.session;
        this._sub = this.bus.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
            '/org/freedesktop/DBus', null, Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _m, args) => {
                const [name, , owner] = args.deepUnpack();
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
                    c.call_finish(res).deepUnpack()[0].filter(n => n.startsWith(PREFIX)).forEach(n => this._add(n));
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
        // Browsers add `.instance123` to their name: keep the readable part.
        const p = {name, identity: name.slice(PREFIX.length).split('.')[0], status: 'Stopped', meta: readMeta(),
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
                if (!this.players.has(name))
                    return;
                p.proxy.connect('g-properties-changed', (_p, changed) => this._update(p, unpack(changed)));
                p.proxy.connect('g-signal', (_p, _s, signal, params) => {
                    if (signal === 'Seeked') {
                        this._setPosition(p, Number(params.deepUnpack()[0]));
                        this.onChange();
                    }
                });
                const all = {};
                for (const key of p.proxy.get_cached_property_names() ?? [])
                    all[key] = unpack(p.proxy.get_cached_property(key));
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
                    done(unpack(c.call_finish(res).deepUnpack()[0]));
                } catch {
                    // not offered by this player
                }
            });
    }

    _update(p, changed, first = false) {
        const oldTrack = `${p.meta.track} ${p.meta.title} ${p.meta.artist}`, wasPlaying = p.status === 'Playing';
        if ('Metadata' in changed)
            p.meta = readMeta(changed.Metadata);
        if ('PlaybackStatus' in changed) {
            // Keep the position where it was when it stops moving.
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
            this._setPosition(p, 0);
            this.syncPosition(p);
        }
        if (!first && p.status === 'Playing' && p.meta.title && (track !== oldTrack || !wasPlaying && track !== p.announced)) {
            p.announced = track;
            this.onTrack(p);
        } else if (first) {
            p.announced = track; // no message for what was already playing at start
        }
        if (p.meta.art)
            this.cover(p);
        this.onChange();
    }

    _setPosition(p, us) {
        p.position = Number.isFinite(us) ? us : 0;
        p.at = now();
    }

    // Asks the player where it is; it does not tell by itself.
    syncPosition(p = this.current) {
        if (!p)
            return;
        this._get(p.name, PLAYER, 'Position', v => {
            const guess = this.position(p);
            this._setPosition(p, Number(v));
            // Only a jump is news; small drift is corrected quietly.
            if (Math.abs(this.position(p) - guess) > 1.5e6)
                this.onChange();
        });
    }

    // Where the player is now, in microseconds.
    position(p = this.current) {
        if (!p)
            return 0;
        const pos = p.position + (p.status === 'Playing' ? now() - p.at : 0);
        return p.meta.length ? Math.min(pos, p.meta.length) : pos;
    }

    // The player to show: the chosen one, else the one playing, else the last to pause.
    get current() {
        if (this.chosen && this.players.has(this.chosen))
            return this.players.get(this.chosen);
        const list = [...this.players.values()].filter(p => p.meta.title);
        return list.filter(p => p.status === 'Playing').toSorted((a, b) => b.changed - a.changed)[0] ??
            list.filter(p => p.status === 'Paused').toSorted((a, b) => b.changed - a.changed)[0] ?? null;
    }

    // Playing, or paused less than a minute ago: worth showing on the closed island.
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

    _call(p, method, args = null) {
        p?.proxy?.call(method, args, Gio.DBusCallFlags.NONE, 3000, null, (proxy, res) => {
            try {
                proxy.call_finish(res);
            } catch (e) {
                logError(e, `${p.identity}: ${method}`);
            }
        });
    }

    playPause(p = this.current) {
        this._call(p, 'PlayPause');
    }

    next(p = this.current) {
        this._call(p, 'Next');
    }

    // Restarts the song when it is past its start, as players do.
    previous(p = this.current) {
        if (p && this.position(p) > 5e6 && p.CanSeek !== false)
            this.seek(0, p);
        else
            this._call(p, 'Previous');
    }

    seek(us, p = this.current) {
        if (!p)
            return;
        us = Math.max(0, Math.min(Math.round(us), p.meta.length || us));
        if (p.meta.track && typeof p.meta.track === 'string' && p.meta.track.startsWith('/'))
            this._call(p, 'SetPosition', new GLib.Variant('(ox)', [p.meta.track, us]));
        else
            this._call(p, 'Seek', new GLib.Variant('(x)', [Math.round(us - this.position(p))]));
        this._setPosition(p, us); // at once; the player confirms with Seeked
        this.onChange();
    }

    _set(p, prop, value) {
        this.bus.call(p.name, PATH, 'org.freedesktop.DBus.Properties', 'Set', new GLib.Variant('(ssv)', [PLAYER, prop, value]),
            null, Gio.DBusCallFlags.NONE, 3000, null, (c, res) => {
                try {
                    c.call_finish(res);
                } catch (e) {
                    logError(e, `${p.identity}: ${prop}`);
                }
            });
    }

    setShuffle(on, p = this.current) {
        if (p)
            this._set(p, 'Shuffle', GLib.Variant.new_boolean(on));
    }

    // Off, then the whole list, then the one song.
    cycleLoop(p = this.current) {
        if (p)
            this._set(p, 'LoopStatus', GLib.Variant.new_string({None: 'Playlist', Playlist: 'Track'}[p.LoopStatus] ?? 'None'));
    }

    // A small PNG of the cover, or null while it loads or when there is none. Covers on
    // the web are fetched once, into the cache.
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
                    this.covers.delete(url); // try again next time
                }
                GLib.unlink(tmp);
            });
        }
        return null;
    }

    _prune() {
        try {
            const dir = Gio.File.new_for_path(COVERS), files = [];
            const list = dir.enumerate_children('standard::name,time::modified', Gio.FileQueryInfoFlags.NONE, null);
            for (let info; (info = list.next_file(null));)
                files.push([info.get_name(), info.get_attribute_uint64('time::modified')]);
            files.sort((a, b) => b[1] - a[1]).slice(KEEP).forEach(([name]) => GLib.unlink(GLib.build_filenamev([COVERS, name])));
        } catch {
            // nothing to tidy
        }
    }
}
