// A pretend MPRIS player for the tests: gjs -m tests/fake-player.js [name] [cover.png]
// Prints each call it receives. Next goes to the second song.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const [name = 'fake', cover = ''] = ARGV;
const XML = `<node>
<interface name="org.mpris.MediaPlayer2"><property name="Identity" type="s" access="read"/></interface>
<interface name="org.mpris.MediaPlayer2.Player">
  <method name="PlayPause"/><method name="Next"/><method name="Previous"/>
  <method name="Seek"><arg type="x" direction="in"/></method>
  <method name="SetPosition"><arg type="o" direction="in"/><arg type="x" direction="in"/></method>
  <signal name="Seeked"><arg type="x"/></signal>
  <property name="PlaybackStatus" type="s" access="read"/><property name="Metadata" type="a{sv}" access="read"/>
  <property name="Position" type="x" access="read"/><property name="Shuffle" type="b" access="readwrite"/>
  <property name="LoopStatus" type="s" access="readwrite"/><property name="CanGoNext" type="b" access="read"/>
  <property name="CanGoPrevious" type="b" access="read"/><property name="CanPlay" type="b" access="read"/>
  <property name="CanPause" type="b" access="read"/><property name="CanSeek" type="b" access="read"/>
  <property name="CanControl" type="b" access="read"/>
</interface></node>`;
const SONGS = [['Lame Bora', 'Teddy Afro', 478], ['Second Song', 'Someone Else', 200]];
const state = {song: 0, status: 'Playing', start: GLib.get_monotonic_time(), offset: 162e6, shuffle: false, loop: 'None'};
const position = () => state.offset + (state.status === 'Playing' ? GLib.get_monotonic_time() - state.start : 0);
const meta = () => {
    const [title, artist, seconds] = SONGS[state.song];
    return {'mpris:trackid': new GLib.Variant('o', `/fake/track/${state.song}`), 'xesam:title': new GLib.Variant('s', title),
        'xesam:artist': new GLib.Variant('as', [artist]), 'mpris:length': new GLib.Variant('x', seconds * 1e6),
        ...cover ? {'mpris:artUrl': new GLib.Variant('s', `file://${cover}`)} : {}};
};
const say = what => { print(`CALL ${what}`); };
const player = {
    get PlaybackStatus() { return state.status; },
    get Metadata() { return meta(); },
    get Position() { return position(); },
    get Shuffle() { return state.shuffle; },
    set Shuffle(v) { state.shuffle = v; say(`Shuffle ${v}`); changed('Shuffle', new GLib.Variant('b', v)); },
    get LoopStatus() { return state.loop; },
    set LoopStatus(v) { state.loop = v; say(`LoopStatus ${v}`); changed('LoopStatus', new GLib.Variant('s', v)); },
    CanGoNext: true, CanGoPrevious: true, CanPlay: true, CanPause: true, CanSeek: true, CanControl: true,
    PlayPause() {
        state.offset = position();
        state.start = GLib.get_monotonic_time();
        state.status = state.status === 'Playing' ? 'Paused' : 'Playing';
        say(`PlayPause ${state.status}`);
        changed('PlaybackStatus', new GLib.Variant('s', state.status));
    },
    Next() { go(1); say('Next'); },
    Previous() { go(-1); say('Previous'); },
    Seek(us) { jump(position() + us); say(`Seek ${us}`); },
    SetPosition(_id, us) { jump(us); say(`SetPosition ${Math.round(us / 1e6)}`); },
};
const root = {Identity: name.charAt(0).toUpperCase() + name.slice(1)};
// One object per interface, both on the MPRIS path.
const ifaces = Gio.DBusNodeInfo.new_for_xml(XML).interfaces;
const exported = Gio.DBusExportedObject.wrapJSObject(ifaces.find(i => i.name.endsWith('.Player')), player);
const rootExported = Gio.DBusExportedObject.wrapJSObject(ifaces.find(i => !i.name.endsWith('.Player')), root);
function changed(prop, value) {
    exported.emit_property_changed(prop, value);
    exported.flush();
}
function go(step) {
    state.song = (state.song + step + SONGS.length) % SONGS.length;
    state.offset = 0;
    state.start = GLib.get_monotonic_time();
    state.status = 'Playing';
    changed('Metadata', new GLib.Variant('a{sv}', meta()));
    changed('PlaybackStatus', new GLib.Variant('s', state.status));
}
function jump(us) {
    state.offset = us;
    state.start = GLib.get_monotonic_time();
    exported.emit_signal('Seeked', new GLib.Variant('(x)', [us]));
}
const bus = Gio.DBus.session;
exported.export(bus, '/org/mpris/MediaPlayer2');
rootExported.export(bus, '/org/mpris/MediaPlayer2');
Gio.bus_own_name_on_connection(bus, `org.mpris.MediaPlayer2.${name}`, Gio.BusNameOwnerFlags.NONE, () => print('READY'), null);
new GLib.MainLoop(null, false).run();
