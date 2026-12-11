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
let failure: unknown = new Error('Settings exited before running the checks');
Adw.Application.prototype.run = function (argv) {
    this.connect_after('activate', () => {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            try {
                const window = this.active_window;
                check(window instanceof Adw.ApplicationWindow, 'Settings opens a window');
                const stack = [...widgets(window)].find(w => w instanceof Gtk.Stack && w.get_child_by_name('about')) as Gtk.Stack;
                check(stack, 'Settings contains the section stack');
                check(stack.visible_child_name === 'about',
                    `the Settings command line opens About (selected ${stack.visible_child_name})`);
                const showAgain = [...widgets(stack.visible_child)].find(w => w instanceof Gtk.Button && w.label === 'Show again');
                check(showAgain instanceof Gtk.Button, 'About offers to show the dismissed welcome again');
                check(welcomed(), 'the welcome marker exists before clicking Show again');
                showAgain.emit('clicked');
                check(!welcomed(), 'Show again clears the welcome marker');
                check(!showAgain.sensitive, 'Show again becomes insensitive after the click');
                const appearance = stack.get_child_by_name('appearance');
                check(appearance, 'Settings contains the Appearance section');
                const face = [...widgets(appearance)].find(w => w instanceof Adw.SwitchRow && w.title === 'Face when idle');
                check(face instanceof Adw.SwitchRow, 'Appearance contains the Face when idle switch');
                check(face.active, 'the Face when idle switch starts on');
                face.active = false;
                check(loadConfig().face === false, 'the Face when idle switch saves its new value');
                failure = null;
            } catch (error) {
                failure = error;
            } finally {
                this.quit();
            }
            return GLib.SOURCE_REMOVE;
        });
    });
    return run.call(this, [...argv, 'about']);
};
await import('../src/settings.js');
if (failure !== null) {
    printerr('FAIL Settings:', failure instanceof Error ? failure.message : String(failure));
    throw failure;
}
