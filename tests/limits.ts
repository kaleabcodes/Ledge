import GLib from 'gi://GLib';
import System from 'system';
import {newWarnings, noteAccount, planLimits} from '../src/cards.js';
import {accountHash} from '../src/limits.js';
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

const sampledAt = Date.now(), resets = Math.floor(sampledAt / 1000) + 3600;
const quota = (window_minutes, used_percent) => ({window_minutes, used_percent, resets_at: resets});
const event = (offset, primary, secondary = null) => JSON.stringify({
    timestamp: new Date(sampledAt + offset).toISOString(),
    payload: {type: 'token_count', rate_limits: {primary, secondary}},
});
GLib.file_set_contents(`${dir}/codex.jsonl`, [
    event(-1000, quota(10080, 72), quota(300, 25)),
    event(0, quota(300, 31)),
    event(-2000, quota(300, 12)),
    JSON.stringify({timestamp: new Date(sampledAt + 500).toISOString(),
        payload: {type: 'token_count', rate_limits: {limit_id: 'codex_other', primary: quota(300, 3), secondary: quota(10080, 4)}}}),
].join('\n') + '\n');
const usageScript = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), '../src/usage.js']);
const [, usageOut] = GLib.spawn_sync(null, ['gjs', '-m', usageScript, JSON.stringify({codex: dir})],
    null, GLib.SpawnFlags.SEARCH_PATH, null);
const {codex} = planLimits(JSON.parse(new TextDecoder().decode(usageOut)), sampledAt / 1000);
check('Codex reads both quota windows independently of log order or slot', codex.length === 2 &&
    codex[0].title === '5 hours' && codex[0].used === 31 && codex[0].resets === resets &&
    codex[1].title === 'Week' && codex[1].used === 72);
const [, laterOut] = GLib.spawn_sync(null, ['gjs', '-m', usageScript, JSON.stringify({codex: dir, codexSince: sampledAt - 500})],
    null, GLib.SpawnFlags.SEARCH_PATH, null);
const later = JSON.parse(new TextDecoder().decode(laterOut)).codex.limits;
check('Codex ignores readings from before an account switch', later[300]?.used === 31 && later[10080] === undefined);
{
    const who = {};
    check('the first account seen is not a switch', noteAccount('codex', 'a1', 100, who) && who['codex'].since === 0);
    check('the same account changes nothing', !noteAccount('codex', 'a1', 200, who));
    check('a new account is a switch from now', noteAccount('codex', 'b2', 300, who) && who['codex'].since === 300);
    check('an unknown account changes nothing', !noteAccount('codex', '', 400, who) && who['codex'].account === 'b2');
    const usage = {codex: {limits: {300: {time: 250e3, used: 90, resets: 9e9}, 10080: {time: 350e3, used: 5, resets: 9e9}}}};
    const shown = planLimits(usage, 360, '/nonexistent', {}, who).codex;
    check('Codex hides the old account and shows the new one', shown.length === 1 && shown[0].title === 'Week' && shown[0].used === 5);
    const claudeFile = `${dir}/claude-limits.json`;
    GLib.file_set_contents(claudeFile, JSON.stringify({account: 'old', saved: 100, five_hour: {used_percentage: 80, resets_at: 9e9, at: 100}}));
    check('Claude hides limits saved for another account', planLimits(null, 360, claudeFile, {}, {claude: {account: 'new', since: 300}}).claude.length === 0);
    GLib.file_set_contents(claudeFile, JSON.stringify({account: 'new', saved: 200, five_hour: {used_percentage: 80, resets_at: 9e9, at: 200}}));
    check('Claude hides a reading from before the switch', planLimits(null, 360, claudeFile, {}, {claude: {account: 'new', since: 300}}).claude.length === 0);
    GLib.file_set_contents(claudeFile, JSON.stringify({account: 'new', saved: 320, five_hour: {used_percentage: 12, resets_at: 9e9, at: 320}}));
    check('Claude shows the new account once it reports', planLimits(null, 360, claudeFile, {}, {claude: {account: 'new', since: 300}}).claude[0]?.used === 12);
}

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
{
    const limitsFile = `${GLib.get_user_data_dir()}/ledge/claude-limits.json`, statusScript = GLib.shell_unquote(now.statusLine.command);
    const fresh = `${dir}/fresh.jsonl`, stale = `${dir}/stale.jsonl`, later = Math.floor(Date.now() / 1000) + 3600;
    GLib.file_set_contents(stale, '');
    GLib.spawn_command_line_sync(`touch -d @1000 ${GLib.shell_quote(stale)}`);
    const status = (transcript, used, resets = later) => {
        GLib.file_set_contents(fresh + '.in', JSON.stringify({transcript_path: transcript, rate_limits: {five_hour: {used_percentage: used, resets_at: resets}}}));
        GLib.spawn_command_line_sync(`sh -c ${GLib.shell_quote(`sh ${GLib.shell_quote(statusScript)} < ${GLib.shell_quote(fresh + '.in')}`)}`);
        return JSON.parse(read(limitsFile));
    };
    GLib.file_set_contents(`${dir}/.claude.json`, JSON.stringify({oauthAccount: {accountUuid: 'one'}}));
    GLib.file_set_contents(fresh, '');
    const first = status(fresh, 80);
    check('the status line saves which account the limits are for, as a hash', first.account === accountHash('one') && first.five_hour.used_percentage === 80);
    check('an idle session with an older reading does not replace a newer one', status(stale, 60).five_hour.used_percentage === 80);
    check('a newer reading replaces an older one, even when lower', status(fresh, 70).five_hour.used_percentage === 70);
    GLib.file_set_contents(`${dir}/.claude.json`, JSON.stringify({oauthAccount: {accountUuid: 'two'}}));
    const other = status(stale, 10);
    check('another account replaces the saved limits', other.account === accountHash('two') && other.five_hour.used_percentage === 10);
}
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
