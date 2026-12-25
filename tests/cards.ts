import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';
import {CARDS, freshCodex, addSamples, paceWarnings, runsOut, ai, aiUsage, aiHome, aiLive, aiRows, untilText, glance, parseAgy, parseCursor, tokenValid, planLimits, readReached, focusToday, startTimer, stopTimer, timer, timerLive} from '../src/cards.js';
import {describe, isDatabase, listenerUrl, listOwners, parseSockets, publishedPorts} from '../src/ports.js';
import {loadConfig, saveConfig} from '../src/config.js';
import {describe as sky, forecastUrl, iconPath, knownPlace, readForecast, zoneCity} from '../src/weather.js';
import type {WeatherConfig} from '../src/weather.js';
import {canQuiet, setQuiet} from '../src/system.js';
let failed = 0;
function check(name, ok) {
    print(ok ? 'ok  ' : 'FAIL', name);
    if (!ok)
        failed++;
}

if (ARGV.includes('--live')) {
    ai.off = loadConfig().aiOff;
    for (const a of loadConfig().actions.filter(x => CARDS[x.type])) {
        const t0 = GLib.get_monotonic_time();
        try {
            const d = await CARDS[a.type](a.value);
            print('ok  ', a.type, `${Math.round((GLib.get_monotonic_time() - t0) / 1000)}ms`,
                (d.sections ?? []).map(s => `${s.title}:${s.rows.length}`).join(' | '));
        } catch (e) {
            check(a.type + ' ' + e.message, false);
        }
    }
}
startTimer(25);
check('timer shows on the island', timerLive()?.text === '25 min');
stopTimer();
check('timer stops', timerLive() === null);
{
    const asked: boolean[] = [];
    timer.onFocus = on => { asked.push(on); return on; };
    startTimer(25);
    timer.end = GLib.get_monotonic_time() + 10 * 60 * 1e6;
    stopTimer();
    check('the focus timer pauses notifications and resumes them when stopped', asked.join() === 'true,false');
    check('stopping the timer counts the minutes focused today', focusToday() === 15);
    stopTimer();
    check('stopping again does not count twice', focusToday() === 15 && asked.length === 2);
    timer.onFocus = () => false;
}
{
    const sessions = `${GLib.getenv('CODEX_HOME') ?? `${GLib.get_home_dir()}/.codex`}/sessions/2026/12/25`;
    GLib.mkdir_with_parents(sessions, 0o700);
    const line = (minutes, used, id = 'codex') => JSON.stringify({timestamp: new Date().toISOString(),
        payload: {type: 'token_count', rate_limits: {limit_id: id, primary: {window_minutes: minutes, used_percent: used, resets_at: 9e9}}}});
    GLib.file_set_contents(`${sessions}/s.jsonl`, [line(300, 41), line(300, 7, 'codex_other')].join('\n') + '\n');
    const offBefore = ai.off;
    ai.off = [];
    const usage = {codex: {limits: {300: {time: 0, used: 20, resets: 9e9}}}};
    check('new Codex limits show within 30 seconds, from the main bucket only', await freshCodex(usage) && usage.codex.limits[300].used === 41);
    check('nothing new means no refresh', !(await freshCodex(usage)));
    ai.off = offBefore;
}
if (canQuiet && GLib.getenv('GSETTINGS_BACKEND') === 'memory') {
    const banners = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
    banners.set_boolean('show-banners', true);
    const paused = setQuiet(true) && !banners.get_boolean('show-banners');
    setQuiet(false);
    check('focus mode pauses banners and turns them back on', paused && banners.get_boolean('show-banners'));
    banners.set_boolean('show-banners', false);
    setQuiet(true);
    setQuiet(false);
    check('focus mode leaves banners off when they were already off', !banners.get_boolean('show-banners'));
    banners.reset('show-banners');
}

const fixtureDir = GLib.dir_make_tmp('ledge-cards-XXXXXX');
const file = `${fixtureDir}/limits.json`;
GLib.file_set_contents(file, JSON.stringify({saved: 900, five_hour: {used_percentage: 42.4, resets_at: 950}, seven_day: {used_percentage: 61, resets_at: 5000}}));
const l = planLimits({codex: {limits: {10080: {used: 67, resets: 5000, time: 800000}}}}, 1000, file);
check('plan limits', l.claude[0].used === 0 && l.claude[1].used === 61 && l.codex[0].used === 67);
check('no limits saved yet', planLimits(null, 1000, '/nonexistent').claude.length === 0);
const hit = {};
check('limit reached is read from the log', readReached('x:{"timestamp":"1970-01-01T00:15:00Z","quotaLimits":{"status":"rejected","rateLimitType":"seven_day","resetsAt":5000}}\n{"quotaLimits":{"status":"allowed"}}', hit) && hit['seven_day']?.resets === 5000);
check('a reached limit shows 100% until it resets', planLimits(null, 1000, file, hit).claude[1].used === 100 && planLimits(null, 6000, file, hit).claude[1].used === 0);
GLib.file_set_contents(file, JSON.stringify({saved: 900, seven_day: {used_percentage: 3, resets_at: 9000}}));
check('a new window replaces a reached limit', planLimits(null, 1000, file, hit).claude[0].used === 3);
GLib.unlink(file);
GLib.rmdir(fixtureDir);

const kind = (exe, cwd, args) => { const d = describe({exe, cwd, args, name: 'x'}, '/home/me'); return `${d.kind} ${d.title} ${d.sub}`; };
check('Next.js project', kind('/usr/bin/node', '/home/me/shop', ['node', '/home/me/shop/node_modules/next/dist/bin/next']) === 'node shop Next.js');
check('Python, Go and apps', kind('/usr/bin/python3.14', '/home/me/api', []) === 'dev api python3.14' &&
    kind('/tmp/go-build1/b001/exe/server', '/home/me/svc', []) === 'dev svc server' && kind('/opt/spotify', '/home/me', []).startsWith('app Spotify'));
check('databases, not their admin tools', isDatabase('postgres:17') && isDatabase('redis') && !isDatabase('redisinsight') && !isDatabase('pgadmin4'));
check('published ports', publishedPorts('0.0.0.0:4433-4434->4433-4434/tcp, [::]:80->8080/tcp, 9000/tcp, 0.0.0.0:53->53/udp').join() === '80,4433,4434');
const socks = parseSockets(['LISTEN 0 1 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=7,fd=1))', 'LISTEN 0 1 0.0.0.0:3001 0.0.0.0:* users:(("node",pid=7,fd=2))',
    'LISTEN 0 1 0.0.0.0:80 0.0.0.0:*', 'LISTEN 0 1 127.0.0.1:631 0.0.0.0:*'].join('\n'));
const own = listOwners(socks, [{ID: 'a', Names: 'proxy', Image: 'traefik:v3', Ports: '0.0.0.0:80->80/tcp', Labels: 'x=1,com.docker.compose.project=infra'}],
    '/home/me', () => ({exe: '/usr/bin/node', cwd: '/home/me/shop', args: []}));
check('one row per owner', own.map(o => `${o.kind}:${o.title}:${o.ports.map(p => p.port)}`).join(' ') === 'docker:proxy:80 node:shop:3000,3001 system:Printing:631' && own[0].group === 'infra');

const split = parseSockets([
    'LISTEN 0 1 127.0.0.1:8000 *:* users:(("node",pid=31,fd=5))',
    'LISTEN 0 1 192.168.1.2:8000 *:* users:(("python",pid=72,fd=6))',
].join('\n'));
check('same port retains each owner, address and reachability', split.length === 2 &&
    split[0].pid === '31' && !split[0].open && listenerUrl(split[0]) === 'http://127.0.0.1:8000' &&
    split[1].pid === '72' && split[1].open && listenerUrl(split[1]) === 'http://192.168.1.2:8000');
const dockerSockets = split.map(s => ({...s, pid: undefined, name: undefined}));
const containers = dockerSockets.map(s => ({ID: s.address, Names: s.address, Image: 'web', Ports: `${s.address}:8000->80/tcp`}));
check('Docker mappings match the bound interface', listOwners(dockerSockets, containers)
    .map(o => o.container).join() === '127.0.0.1,192.168.1.2');
check('IPv6 wildcard opens on IPv6 loopback', listenerUrl({address: '[::]', port: 80}) === 'http://[::1]:80');

ai.off = ['claude', 'codex', 'antigravity', 'cursor', 'copilot', 'opencode'];
const pending = aiUsage();
check('concurrent usage refreshes share a scan', pending === aiUsage());
await pending;
ai.off = ['claude', 'cursor'];

const day = n => Array.from({length: 7}, (_, i) => ({day: 'x', tokens: i === 6 ? n : 0}));
const soon = Date.now() / 1000 + 9999;
const agyOut = groups => JSON.stringify({command: {data: {groups}}});
const one = {name: 'Gemini Models', buckets: [{window: 'weekly', remaining_fraction: 0.25, reset_time: '2030-01-01T00:00:00Z'}, {window: '5h', remaining_fraction: 1, reset_time: '2030-01-01T00:00:00Z'}]};
check('Antigravity limits', parseAgy(agyOut([one])).map(l => `${l.title} ${l.used}`).join() === 'Week 75,5 hours 0' &&
    parseAgy(agyOut([one, {...one, name: 'Other Models'}]))[2].title === 'Other Week' && parseAgy('{}').length === 0);
const jwt = exp => `h.${GLib.base64_encode(new TextEncoder().encode(JSON.stringify({exp}))).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_')}.s`;
check('Cursor tokens: only valid ones', tokenValid(jwt(2000), 1000) && !tokenValid(jwt(500), 1000) && !tokenValid('x', 1000) && !tokenValid(undefined) && !tokenValid(`${jwt(2000)}\nX: y`, 1000));
check('Cursor limits', parseCursor('{"billingCycleEnd":"5000000","planUsage":{"totalPercentUsed":12.5,"apiPercentUsed":40}}').map(l => `${l.title} ${l.used} ${l.resets}`).join() === 'Month 12.5 5000,API 40 5000');
const u = {codex: {days: day(5), limits: {10080: {used: 67, resets: soon, time: 1}}}, antigravity: {limits: parseAgy(agyOut([one]))}, opencode: {days: day(1200)}, copilot: {days: day(0)}};
const rowsAi = aiRows(u).filter(r => r.icon !== 'claude');
check('one ring entry per tool in use', rowsAi.map(r => `${r.icon} ${r.value} ${r.caption} ${r.rings.length}`).join() === 'codex 67% week 1,antigravity 75% week 2,opencode 1k today 0');
check('island shows at most two', aiLive(u).length === 2);
const both = (fiveHour, weekly) => ({codex: {limits: {
    300: {used: fiveHour, resets: soon, time: 1}, 10080: {used: weekly, resets: soon, time: 1},
}}});
const shows = (item, used) => item?.text === `${used}%` && item.progress === used / 100;
check('five-hour mode shows the five-hour limit', shows(aiLive(both(20, 67), ['codex'], '5h')[0], 20));
check('weekly mode shows the weekly limit', shows(aiLive(both(80, 67), null, 'week')[0], 67));
check('most-used mode picks the higher of either limit', shows(aiLive(both(20, 67), null, 'most')[0], 67) &&
    shows(aiLive(both(80, 67), null, 'most')[0], 80));
check('an available zero-percent limit is shown', shows(aiLive(both(0, 67), ['codex'], '5h')[0], 0));
check('a missing five-hour limit falls back to the highest limit', shows(aiLive(u, ['codex'], '5h')[0], 67));
const tokens = aiLive(u, ['opencode'], 'week')[0];
check('a tool without limits shows tokens without progress', tokens?.text === '1k' && !Object.hasOwn(tokens, 'progress'));
check('island shows the pinned ones', aiLive(u, ['opencode', 'antigravity']).map(t => t.icon).join() === 'antigravity,opencode' && aiLive(u, []).length === 0);

const now = soon - 4500;
check('Home picks the five-hour limit', aiHome(both(20, 67), '5h', now)[0]?.value === '20%');
check('Home defaults to the five-hour limit even when it is zero', aiHome(both(0, 67))[0]?.value === '0%');
check('Home picks the weekly limit', aiHome(both(80, 67), 'week', now)[0]?.value === '67%');
check('Home picks the highest limit in most-used mode', aiHome(both(20, 67), 'most', now)[0]?.value === '67%' &&
    aiHome(both(80, 67), 'most', now)[0]?.value === '80%');
check('Home falls back to the highest available limit when the requested window is missing',
    aiHome({antigravity: {limits: [{title: 'Month', used: 40, resets: null}, {title: 'Week', used: 75, resets: null}]}}, '5h', now)[0]?.value === '75%');
check('Home shows reset text for the selected window', aiHome({codex: {limits: {
    300: {used: 20, resets: soon, time: 1}, 10080: {used: 67, resets: soon + 86400, time: 1},
}}}, '5h', now)[0]?.sub === 'Resets in 1 h 15 min');
const noReset = aiHome({codex: {limits: {300: {used: 0, resets: null, time: 1}}}, opencode: u.opencode}, '5h', now);
check('Home uses the window title when there is no reset and includes tools with only token counts',
    noReset[0]?.value === '0%' && noReset[0]?.sub === '5 hours' && noReset[1]?.value === '1k' && noReset[1]?.sub === 'Tokens today');
const ranked = {...u, cursor: {limits: [{title: 'Month', used: 50, resets: null}]}};
ai.off = ['claude'];
check('Home sorts by the selected limit and shows at most three tools',
    aiHome({...ranked, ...both(20, 67)}, '5h', now).map(t => t.icon).join() === 'cursor,codex,antigravity');
ai.off = ['claude', 'cursor'];

check('reset time rounds to the nearest minute with a one-minute minimum',
    untilText(-60) === '1 min' && untilText(0) === '1 min' && untilText(89) === '1 min' && untilText(90) === '2 min');
check('reset time switches from minutes to hours at one hour', untilText(59 * 60) === '59 min' && untilText(60 * 60) === '1 h 0 min');
check('reset time switches from hours to days at one day',
    untilText(86400 - 60) === '23 h 59 min' && untilText(86400) === '1 d 0 h' && untilText(90060) === '1 d 1 h');

async function checkGlance(type, data, expected) {
    const load = CARDS[type];
    const value = 'fixture';
    let received;
    CARDS[type] = async v => { received = v; return data; };
    try {
        const summary = await glance({type, value});
        check(`${type} glance shows ${expected}`, summary === expected && received === value);
    } finally {
        CARDS[type] = load;
    }
}
const section = (title, n) => ({title, rows: Array.from({length: n}, () => ({}))});
await checkGlance('ports', {sections: [section('Apps', 1), section('Databases', 2)]}, '3 in use');
await checkGlance('ports', {}, 'None');
await checkGlance('docker', {sections: [section('Running', 2), section('Stopped', 1)]}, '2 running');
await checkGlance('docker', {sections: [section('Stopped', 1)]}, '0 running');
await checkGlance('git', {sections: [section('Unsaved or unpushed work', 2), section('Clean', 1)]}, '2 with changes');
await checkGlance('git', {sections: [section('Clean', 1)]}, 'All clean');
await checkGlance('github', {sections: [section('Waiting for your review', 2), section('Your open pull requests', 1)]}, '2 to review');
await checkGlance('github', {sections: [section('Your open pull requests', 1)]}, '1 open');
await checkGlance('projects', {sections: [{rows: [{title: 'Newest project'}, {title: 'Older project'}]}]}, 'Newest project');
await checkGlance('projects', {sections: []}, 'None yet');
await checkGlance('timer', {}, 'Start 25 min');
startTimer(25);
try {
    await checkGlance('timer', {sections: [{rows: [{title: '24:30'}]}]}, '24:30 left');
} finally {
    stopTimer();
}
await checkGlance('servers', {sections: [{rows: [{value: 'UP'}, {value: 'DOWN'}, {value: 'DOWN'}]}]}, '2 down');
await checkGlance('servers', {sections: [{rows: [{value: 'UP'}]}]}, 'All up');
await checkGlance('servers', {sections: []}, 'None added');
await checkGlance('note', {text: '  First line\nSecond line  '}, 'First line');
await checkGlance('note', {text: ' \n '}, 'Empty');
await checkGlance('system', {sections: [{rows: [{value: '20%'}, {value: '40%'}, {value: '80%'}]}]}, 'CPU 20% · RAM 40%');
const sample = {current: {temperature_2m: 25.6, weather_code: 0, is_day: 0},
    daily: {time: ['2026-12-17', '2026-12-18', '2026-12-19'], weather_code: [3, 61, 95],
        temperature_2m_max: [30.2, 28.7, 27], temperature_2m_min: [18, 17.4, 16]}};
const f = readForecast(sample, 'Testville, Nowhere', 1);
check('weather: now, at night', f.temp === 26 && f.icon === 'clear-night' && f.text === 'Clear' && f.high === 30 && f.low === 18);
check('weather: today and the days after', f.days.length === 3 && f.days[0].day === 'Today' && f.days[1].icon === 'rain' &&
    f.days[1].high === 29 && f.days[1].low === 17 && f.days[2].icon === 'thunderstorms' && f.days[1].day === 'Fri');
check('weather: every icon has a file', ['clear-day', 'clear-night', 'partly-cloudy-day', 'partly-cloudy-night', 'overcast', 'fog', 'drizzle', 'rain', 'snow', 'thunderstorms', 'cloudy']
    .every(i => GLib.file_test(iconPath(i), GLib.FileTest.EXISTS)) && sky(2, false).icon === 'partly-cloudy-night');
check('weather: unknown code falls back to cloudy', sky(1234).icon === 'cloudy');
check('weather: the time zone names a city', zoneCity('Africa/Addis_Ababa') === 'Addis Ababa' &&
    zoneCity('America/Argentina/Buenos_Aires') === 'Buenos Aires' && zoneCity('UTC') === null && zoneCity('Etc/GMT+3') === null);
let broke = false;
try { readForecast({}, ''); } catch { broke = true; }
check('weather: a bad answer is an error', broke);
check('weather: Fahrenheit asks for it', forecastUrl({on: true, auto: false, place: 'x', lat: 1, lon: 2, unit: 'f', hint: true}).includes('temperature_unit=fahrenheit') &&
    !forecastUrl({on: true, auto: false, place: 'x', lat: 1, lon: 2, unit: 'c', hint: true}).includes('fahrenheit'));
{
    const t = 1_800_000_000, resets = t + 4 * 3600, five = 'Current session, 5 hours';
    const history = {};
    addSamples({claude: [{title: five, used: 20, resets}]}, history, t);
    addSamples({claude: [{title: five, used: 30, resets}]}, history, t + 1200);
    const samples = history[`claude ${five}`];
    check('forecast: samples are kept per limit', samples?.length === 2);
    check('forecast: 10% in 20 minutes runs out 140 minutes later', runsOut(samples, five, t + 1200) === t + 1200 + 140 * 60);
    check('forecast: no forecast from one sample or a flat limit', runsOut(samples.slice(0, 1), five, t) === null &&
        runsOut([[t, 30, resets], [t + 1200, 30, resets]], five, t + 1200) === null);
    check('forecast: none when the limit resets first', runsOut([[t, 10, t + 1800], [t + 1200, 20, t + 1800]], five, t + 1200) === null);
    addSamples({claude: [{title: five, used: 2, resets: resets + 18000}]}, history, t + 1300);
    check('forecast: a new window starts fresh', history[`claude ${five}`].length === 1);
    const off = ai.off;
    ai.off = [];
    const warned = {}, limits = {claude: [{title: five, used: 60, resets}]};
    const soon = paceWarnings(limits, warned, () => t + 1800, t);
    check('forecast: the island warns once when a limit runs out within 45 minutes', soon.length === 1 &&
        soon[0].title.startsWith('Claude: out by') && paceWarnings(limits, warned, () => t + 1800, t).length === 0);
    check('forecast: no pace warning when it is far away', paceWarnings(limits, {}, () => t + 4 * 3600, t).length === 0);
    const back = {[`codex ${five}`]: {level: 100, resets: t - 10}};
    const notes = paceWarnings({}, back, () => null, t);
    check('a reached limit says it is back once it resets', notes.length === 1 && notes[0].title === 'Codex is back' &&
        paceWarnings({}, back, () => null, t).length === 0);
    ai.off = off;
}
GLib.mkdir_with_parents(`${GLib.get_user_cache_dir()}/ledge`, 0o700);
GLib.file_set_contents(`${GLib.get_user_cache_dir()}/ledge/place.json`,
    JSON.stringify({zone: GLib.TimeZone.new_local().get_identifier(), at: 0, place: {place: 'Oldtown', lat: 3, lon: 4}}));
const where: WeatherConfig = {on: true, auto: true, place: '', lat: null, lon: null, unit: 'c', hint: true};
check('weather: an old place is still used at once', knownPlace(where)?.lat === 3 && knownPlace(where)?.place === 'Oldtown');
check('weather: a city set by hand is used as it is', knownPlace({...where, auto: false, place: 'Here', lat: 7, lon: 8})?.lat === 7 &&
    knownPlace({...where, auto: false}) === null);
check('weather: off by default', loadConfig().weather.on === false && loadConfig().weather.lat === null && loadConfig().weather.hint);
saveConfig({...loadConfig(), weather: {on: true, place: 'Testville', lat: '9.1', lon: 38.7, unit: 'f', hint: false}});
const saved = loadConfig().weather;
check('weather: config is cleaned', saved.on && saved.lat === 9.1 && saved.unit === 'f' && !saved.hint);
saveConfig({...loadConfig(), weather: {on: true, place: '', lat: 1, lon: 2}});
check('weather: no city means no place', loadConfig().weather.lat === null);
System.exit(failed ? 1 : 0);
