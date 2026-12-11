import Gtk from 'gi://Gtk?version=4.0';
import Adw from 'gi://Adw?version=1';
import GLib from 'gi://GLib';

if (!GLib.getenv('LEDGE_CONFIG_DIR'))
    throw new Error('Set LEDGE_CONFIG_DIR to an empty test directory');

const {loadConfig, setWelcomed, welcomed} = await import('../src/config.js');
setWelcomed(true);

function* widgets(root: Gtk.Widget): Generator<Gtk.Widget> {
    yield root;
    for (let child = root.get_first_child(); child; child = child.get_next_sibling())
        yield* widgets(child);
}

function check(ok: unknown, message: string): asserts ok {
    if (!ok)
        throw new Error(message);
    print('ok', message);
}
const run = Adw.Application.prototype.run;
let complete = false;
Adw.Application.prototype.run = function (argv) {
    this.connect_after('activate', () => {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            try {
                const stack = [...widgets(this.active_window)].find(w => w instanceof Gtk.Stack && w.get_child_by_name('about')) as Gtk.Stack;
                check(stack?.visible_child_name === 'about', 'the Settings command line opens the requested section');
                const showAgain = [...widgets(stack.visible_child)].find(w => w instanceof Gtk.Button && w.label === 'Show again');
                check(showAgain instanceof Gtk.Button && welcomed(), 'About offers to show the dismissed welcome again');
                showAgain.emit('clicked');
                check(!welcomed() && !showAgain.sensitive, 'Show again clears the welcome marker');
                const face = [...widgets(stack.get_child_by_name('appearance'))].find(w => w instanceof Adw.SwitchRow && w.title === 'Face when idle');
                check(face instanceof Adw.SwitchRow && face.active, 'the Face when idle switch starts on');
                face.active = false;
                check(loadConfig().face === false, 'the Face when idle switch saves its new value');
                complete = true;
            } catch (error) {
                logError(error);
            } finally {
                this.quit();
            }
            return GLib.SOURCE_REMOVE;
        });
    });
    return run.call(this, [...argv, 'about']);
};
await import('../src/settings.js');
if (!complete)
    throw new Error('Settings checks did not complete');
