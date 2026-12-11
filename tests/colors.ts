import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import GLib from 'gi://GLib';
import System from 'system';
import {chosenTheme, cleanColors, coverTheme, inkOn, rgb, toHex} from '../src/colors.js';

let failed = 0;
const check = (name: string, ok: unknown, info: unknown = '') => { print(ok ? 'ok  ' : 'FAIL', name, info); if (!ok) failed++; };

check('defaults to the greys', chosenTheme(cleanColors()) === null && cleanColors({preset: 'nope'}).preset === 'grey');
check('legacy glass settings are ignored', !Object.hasOwn(cleanColors({glass: true}), 'glass'));
check('bad custom colours are dropped', JSON.stringify(cleanColors({custom: ['red', '#00ff00']}).custom) === '["#00ff00"]');
check('hex round trip', toHex(rgb('#1d4e89')) === '#1d4e89');
check('light text on dark colours', inkOn([rgb('#1e3a5f')]) > 0.5);
check('dark text on light colours', inkOn([rgb('#e8dcc8')]) < 0.5);
const ocean = chosenTheme(cleanColors({preset: 'ocean'}));
check('a gradient preset has two colours', ocean.fill.length === 2 && ocean.ink > 0.5);
const custom = cleanColors({preset: 'custom', custom: ['red', '#e8613c', '#6a4bc4'], gradient: true, direction: 'down'});
check('cleaned custom colours keep only the first valid colour', custom.custom.join() === '#e8613c');
check('legacy gradient and direction are dropped', !Object.hasOwn(custom, 'gradient') && !Object.hasOwn(custom, 'direction'));
const one = chosenTheme(custom);
check('custom: one colour', one.fill.length === 1 && toHex(one.fill[0]) === '#e8613c');
check('light grey has dark text', chosenTheme(cleanColors({preset: 'paper'})).ink < 0.5);

const dir = GLib.dir_make_tmp('qa-colors-XXXXXX'), path = `${dir}/cover.png`;
const pic = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 40, 40);
pic.fill(0xd02020ff);
pic.savev(path, 'png', [], []);
const t = coverTheme(path);
check('cover colours: soft and readable', t && t.fill[0][0] > t.fill[0][1] && t.fill[0][0] < 0.3 && t.ink > 0.5, JSON.stringify(t?.fill));
check('unreadable cover keeps the chosen colours', coverTheme(`${dir}/missing.png`) === null);
GLib.spawn_command_line_sync(`rm -rf ${GLib.shell_quote(dir)}`);
print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
