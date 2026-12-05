// Run by media.sh, on a private session bus with tests/fake-player.js.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import System from 'system';
import {Media, clock, readMeta} from '../src/media.js';

let failed = 0;
const check = (name, ok, info = '') => { print(ok ? 'ok  ' : 'FAIL', name, info); if (!ok) failed++; };
const loop = new GLib.MainLoop(null, false);
const wait = ms => new Promise(r => GLib.timeout_add(0, ms, () => (r(), false)));
const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const tmp = GLib.dir_make_tmp('qa-media-XXXXXX');

check('clock', clock(0) === '0:00' && clock(162e6) === '2:42' && clock(3725e6) === '1:02:05');
check('reads metadata', JSON.stringify(readMeta({'xesam:title': 'T', 'xesam:artist': ['A', 'B'], 'mpris:length': 5e6})) ===
    JSON.stringify({title: 'T', artist: 'A, B', album: '', length: 5e6, art: '', track: ''}));
check('a file without a title shows its name', readMeta({'xesam:url': 'file:///m/My%20Song.mp3'}).title === 'My Song');

(async () => {
    const cover = `${tmp}/cover.png`;
    GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 40, 40).savev(cover, 'png', [], []);
    const songs = [];
    let changes = 0;
    const m = new Media({onChange: () => changes++, onTrack: p => songs.push(p.meta.title)});
    await wait(300);
    check('no player, nothing current', m.current === null);
    const fake = Gio.Subprocess.new(['gjs', '-m', `${here}/fake-player.js`, 'fake', cover],
        Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
    await wait(1500);
    const p = m.current;
    check('finds a player that starts later', p?.meta.title === 'Lame Bora' && p.meta.artist === 'Teddy Afro', p?.meta.title);
    check('player name', p?.identity === 'Fake', p?.identity);
    check('length and position', p?.meta.length === 478e6 && Math.abs(m.position(p) / 1e6 - 163) < 3, m.position(p));
    check('no song message for what was already playing', songs.length === 0);
    check('playing counts as active', m.active === p);
    check('cover made for the island', GLib.file_test(m.cover(p) ?? '', GLib.FileTest.EXISTS), m.cover(p));
    m.playPause();
    await wait(400);
    const paused = m.position(p);
    await wait(600);
    check('pause', p.status === 'Paused' && m.position(p) === paused, p.status);
    m.playPause();
    await wait(400);
    check('play again, no message for the same song', p.status === 'Playing' && songs.length === 0);
    m.next();
    await wait(500);
    check('next song', p.meta.title === 'Second Song' && m.position(p) < 2e6, p.meta.title);
    check('a new song is announced once', songs.join() === 'Second Song', songs.join());
    m.seek(100e6);
    await wait(400);
    check('jump in the song', Math.abs(m.position(p) / 1e6 - 100) < 2, m.position(p));
    m.previous(); // past 5 s: back to the start of this song
    await wait(400);
    check('previous restarts the song first', p.meta.title === 'Second Song' && m.position(p) < 2e6, m.position(p));
    m.previous();
    await wait(500);
    check('previous again goes back', p.meta.title === 'Lame Bora', p.meta.title);
    m.setShuffle(true);
    m.cycleLoop();
    await wait(500);
    check('shuffle and repeat', p.Shuffle === true && p.LoopStatus === 'Playlist', `${p.Shuffle} ${p.LoopStatus}`);
    check('changes are reported', changes > 5, changes);
    fake.force_exit();
    await wait(800);
    check('player gone', m.current === null && m.players.size === 0);
    m.destroy();
})().catch(e => { logError(e); failed++; }).finally(() => loop.quit());
await loop.runAsync();
GLib.spawn_command_line_sync(`rm -rf ${GLib.shell_quote(tmp)}`);
print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
