// Song lyrics from lrclib.net (free, no account). Only the song's title, artist and length are
// sent. Timed lyrics when there are any, plain ones otherwise. Kept in ~/.cache.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const DIR = GLib.build_filenamev([GLib.get_user_cache_dir(), 'quick-access', 'lyrics']);
const KEEP = 200;

// "[01:02.50] words" lines into [{time (µs), text}], sorted. Lines without a time are dropped.
export function parseLrc(lrc = '') {
    const lines = [];
    for (const row of lrc.split('\n')) {
        const times = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
        const text = row.replace(/\[[^\]]*\]/g, '').trim();
        for (const [, m, s] of times)
            lines.push({time: Math.round((Number(m) * 60 + Number(s)) * 1e6), text});
    }
    return lines.sort((a, b) => a.time - b.time);
}

// Index of the line being sung at `us`, or -1 before the first.
export function lineAt(lines, us) {
    let i = -1;
    while (i + 1 < lines.length && lines[i + 1].time <= us)
        i++;
    return i;
}

// "KANTE (feat. Fave)" -> "KANTE": the name the lyrics are filed under.
export const plainTitle = t => t.replace(/\s*[([](feat|ft|with|prod)\.?[^)\]]*[)\]]/ig, '').replace(/\s+-\s+(.*remaster.*|live|radio edit)$/i, '').trim();

// Written in Latin letters only? Then it may be a spelling-out of words from another script.
export const latin = text => !/[^\u0000-\u024f\u1e00-\u1eff\u2000-\u206f\u266a]/.test(text ?? '');
// The bones of a name, so spellings of the same word match: "Debezizesh", "Debzezesh" -> "dbzzsh".
export const skeleton = t => plainTitle(t).toLowerCase().normalize('NFD').replace(/[^a-z]/g, '').replace(/[aeiouy]/g, '').replace(/(.)\1+/g, '$1');

// From lrclib's answers: lyrics in the song's own script before spelled-out ones, timed before
// plain, then nearest the song's length.
export function pick(results, seconds) {
    const words = r => r.syncedLyrics || r.plainLyrics || '';
    const near = (results ?? []).filter(r => !seconds || !r.duration || Math.abs(r.duration - seconds) < 8)
        .sort((a, b) => latin(words(a)) - latin(words(b)) ||
            Math.abs((a.duration ?? 0) - seconds) - Math.abs((b.duration ?? 0) - seconds));
    const native = near.find(r => words(r) && !latin(words(r)));
    if (native)
        return native.syncedLyrics ? {synced: true, lines: parseLrc(native.syncedLyrics)}
            : {synced: false, lines: native.plainLyrics.split('\n').map(text => ({time: -1, text: text.trim()}))};
    const synced = near.find(r => r.syncedLyrics);
    if (synced)
        return {synced: true, lines: parseLrc(synced.syncedLyrics)};
    const plain = near.find(r => r.plainLyrics);
    if (plain)
        return {synced: false, lines: plain.plainLyrics.split('\n').map(text => ({time: -1, text: text.trim()}))};
    return near.some(r => r.instrumental) ? {synced: false, lines: [], instrumental: true} : null;
}

function cacheFile(meta) {
    const key = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, `2\n${meta.artist}\n${meta.title}`, -1);
    return GLib.build_filenamev([DIR, `${key}.json`]);
}

function get(url) {
    return new Promise(resolve => {
        const proc = Gio.Subprocess.new(['curl', '-q', '-sS', '-f', '-L', '-m', '15', '--proto', '=https', '-A', 'QuickAccess',
            '--', url], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        proc.communicate_utf8_async(null, null, (_p, res) => {
            try {
                const [, out] = proc.communicate_utf8_finish(res);
                resolve(proc.get_successful() ? JSON.parse(out) : null);
            } catch {
                resolve(null);
            }
        });
    });
}

const found = new Map(); // cache file -> answer, or a promise while it is being fetched

// Lyrics for meta {title, artist, length}: {synced, lines, instrumental?}, or null when there are
// none or the network is down (null is not kept, so it is asked again next time).
export function lyricsFor(meta) {
    if (!meta?.title)
        return Promise.resolve(null);
    const file = cacheFile(meta);
    if (found.has(file))
        return Promise.resolve(found.get(file));
    try {
        const [, bytes] = GLib.file_get_contents(file);
        const saved = JSON.parse(new TextDecoder().decode(bytes));
        found.set(file, saved);
        return Promise.resolve(saved);
    } catch {
        // not fetched yet
    }
    const seconds = meta.length / 1e6, q = encodeURIComponent;
    const ask = async () => {
        const artist = meta.artist.split(',')[0].trim();
        let answer = pick(await get(`https://lrclib.net/api/search?track_name=${q(meta.title)}&artist_name=${q(artist)}`), seconds);
        const short = plainTitle(meta.title);
        if (!answer && short !== meta.title)
            answer = pick(await get(`https://lrclib.net/api/search?track_name=${q(short)}&artist_name=${q(artist)}`), seconds);
        // Not found, or only spelled out in Latin letters: the same song may be filed under
        // another spelling with the words in their own script. Look through the artist's songs.
        if (!answer || answer.lines.every(l => latin(l.text))) {
            const bones = skeleton(meta.title), same = r => r.artistName?.toLowerCase().startsWith(artist.toLowerCase()) &&
                skeleton(r.trackName ?? '') === bones && (!seconds || Math.abs((r.duration ?? 0) - seconds) < 4);
            const other = pick((await get(`https://lrclib.net/api/search?q=${q(artist)}`) ?? []).filter(same), seconds);
            if (other && (!answer || !other.lines.every(l => latin(l.text))))
                answer = other;
        }
        return answer;
    };
    const job = ask().then(answer => {
        found.delete(file);
        if (answer) {
            found.set(file, answer);
            try {
                GLib.mkdir_with_parents(DIR, 0o700);
                GLib.file_set_contents(file, JSON.stringify(answer));
                prune();
            } catch {
                // it is fetched again next time
            }
        }
        return answer;
    });
    found.set(file, job);
    return job;
}

function prune() {
    try {
        const list = Gio.File.new_for_path(DIR).enumerate_children('standard::name,time::modified', Gio.FileQueryInfoFlags.NONE, null), files = [];
        for (let info; (info = list.next_file(null));)
            files.push([info.get_name(), info.get_attribute_uint64('time::modified')]);
        files.sort((a, b) => b[1] - a[1]).slice(KEEP).forEach(([name]) => GLib.unlink(GLib.build_filenamev([DIR, name])));
    } catch {
        // nothing to tidy
    }
}
