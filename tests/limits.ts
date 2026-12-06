import GLib from 'gi://GLib';
import System from 'system';
import {newWarnings} from '../src/cards.js';
import {getClaudeLimits, refreshClaudeScript, setClaudeLimits} from '../src/system.js';
let failed = 0;
const check = (name, ok) => { print(ok ? 'ok  ' : 'FAIL', name); if (!ok) failed++; };
const dir = GLib.getenv('CLAUDE_CONFIG_DIR'), file = `${dir}/settings.json`;
const read = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);
const write = o => GLib.file_set_contents(file, typeof o === 'string' ? o : JSON.stringify(o));

const at = (used, resets = 1e6, title = 'Week') => ({claude: [{title, used, resets}], codex: []});
const warned = {};
check('quiet below 80', newWarnings(at(79.9), warned).length === 0);
check('warns at 80', newWarnings(at(80), warned).length === 1);
check('not twice', newWarnings(at(85, 1e6 + 60), warned).length === 0);
check('warns at 90', newWarnings(at(93), warned).length === 1);
check('warns at 100', newWarnings(at(100), warned)[0]?.title === 'Claude: 0% left');
check('new window warns again', newWarnings(at(81, 2e6), warned).length === 1);
check('a reset window is quiet', newWarnings(at(95, null), {}).length === 0);

const original = {theme: 'dark', statusLine: {type: 'command', command: 'echo "old $HOME"', padding: 1}, x: [1]};
write(original);
GLib.chmod(file, 0o600);
setClaudeLimits(true);
let now = JSON.parse(read(file));
check('switch on', getClaudeLimits() && now.theme === 'dark' && now.statusLine.padding === 1);
check('keeps permissions', new TextDecoder().decode(GLib.spawn_command_line_sync(`stat -c %a ${GLib.shell_quote(file)}`)[1]).trim() === '600');
check('backup made', JSON.stringify(JSON.parse(read(`${file}.before-ledge`))) === JSON.stringify(original));
const [, out] = GLib.spawn_sync(null, ['sh', '-c', `echo '{"rate_limits":{"five_hour":{"used_percentage":5,"resets_at":9}}}' | ${now.statusLine.command}`],
    null, GLib.SpawnFlags.SEARCH_PATH, null);
check('old command still runs', new TextDecoder().decode(out).startsWith('old /'));
check('limits saved', JSON.parse(read(`${GLib.get_user_data_dir()}/ledge/claude-limits.json`)).five_hour.used_percentage === 5);
const script = GLib.shell_unquote(now.statusLine.command), saved = read(script);
GLib.file_set_contents(script, saved.replace(/\/ledge"/, '/quick-access"'));
refreshClaudeScript();
check('an outdated script is replaced at start', read(script) === saved && saved.includes('/ledge"'));

setClaudeLimits(true);
setClaudeLimits(false);
check('switch off restores exactly', JSON.stringify(JSON.parse(read(file))) === JSON.stringify(original) && !getClaudeLimits());
write({theme: 'dark'});
setClaudeLimits(true);
setClaudeLimits(false);
check('no status line before: none after', JSON.stringify(JSON.parse(read(file))) === '{"theme":"dark"}');
write('{broken');
let threw = false;
try { setClaudeLimits(true); } catch { threw = true; }
check('broken settings are left alone', threw && read(file) === '{broken');
print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
