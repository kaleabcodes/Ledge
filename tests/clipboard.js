// QUICK_ACCESS_CONFIG_DIR=<empty dir> gjs -m tests/clipboard.js (never touches the real clipboard)
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import System from 'system';
import {ClipboardHistory, classify, searchText, titleOf} from '../clipboard.js';
let failed = 0;
const check = (name, ok) => { print(ok ? 'ok  ' : 'FAIL', name); if (!ok) failed++; };
const dir = GLib.getenv('QUICK_ACCESS_CONFIG_DIR');
if (!dir)
    throw new Error('Set QUICK_ACCESS_CONFIG_DIR');
check('kinds', ['https://a.b/c', '#ff8800', 'rgb(1, 2, 3)', 'see https://a.b', '#hello'].map(classify).join() === 'link,color,color,text,text');
const h = new ClipboardHistory({enabled: () => true});
h.add({type: 'text', text: 'one'});
h.add({type: 'text', text: 'two'});
h.add({type: 'text', text: 'one'});
check('copying again moves to the front', h.items.map(i => i.text).join() === 'one,two');
const image = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 4, 3);
image.fill(0xff0000ff);
h.add({type: 'image', image});
h.add({type: 'files', files: ['file:///tmp/Itinerary%20x.pdf']});
check('file name', titleOf(h.items[0]) === 'Itinerary x.pdf');
h.setNote(h.items[0], 'Train tickets');
check('note names it and search finds it', titleOf(h.items[0]) === 'Train tickets' && searchText(h.items[0]).includes('train'));
const pinned = `${dir}/data/pinned.json`;
check('nothing on disk without a pin', !GLib.file_test(pinned, GLib.FileTest.EXISTS));
GLib.mkdir_with_parents(dir, 0o700);
GLib.file_set_contents(`${dir}/data`, 'storage unavailable');
let pinFailed = false;
try {
    h.setPinned(h.items[0], true);
} catch {
    pinFailed = true;
}
check('failed pin stays available and unpinned', pinFailed && !h.items[0].pinned && h.items[0].note === 'Train tickets');
GLib.unlink(`${dir}/data`);
h.setPinned(h.items[0], true);
h.setPinned(h.items[1], true);
const mode = f => new TextDecoder().decode(GLib.spawn_command_line_sync(`stat -c %a ${GLib.shell_quote(f)}`)[1]).trim();
check('pinned file is private', mode(pinned) === '600');
check('only pinned items are saved', !new TextDecoder().decode(GLib.file_get_contents(pinned)[1]).includes('two'));
const again = new ClipboardHistory({enabled: () => true});
check('pins survive a restart', again.items.length === 2 && again.items.some(i => i.image?.get_width() === 4) && again.items.some(i => i.note === 'Train tickets'));
h.clear();
check('clear keeps pins', h.items.length === 2);
h.items.slice().forEach(i => h.remove(i));
check('deleting a pin removes it from disk', new ClipboardHistory({enabled: () => true}).items.length === 0 &&
    !GLib.Dir.open(`${dir}/data/pins`, 0).read_name());
for (let i = 0; i < 80; i++)
    h.add({type: 'text', text: `${i}`});
check('at most 50 unpinned', h.items.length === 50);
// Keep after restart: the unpinned ones are saved too, and dropped again when it is off.
let keep = true;
const k = new ClipboardHistory({enabled: () => true, keep: () => keep});
k.clear();
k.add({type: 'text', text: 'kept one'});
k.add({type: 'image', image});
k.persist();
const history = `${dir}/data/history.json`;
check('history file is private', mode(history) === '600');
const back = new ClipboardHistory({enabled: () => true, keep: () => keep});
check('history survives a restart', back.items.some(i => i.text === 'kept one') && back.items.some(i => i.image?.get_width() === 4) &&
    back.items[0].type === 'image');
keep = false;
k.persist();
check('switching it off removes the history file', !GLib.file_test(history, GLib.FileTest.EXISTS) &&
    new ClipboardHistory({enabled: () => true}).items.every(i => i.pinned) && !GLib.Dir.open(`${dir}/data/pins`, 0).read_name());
print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
