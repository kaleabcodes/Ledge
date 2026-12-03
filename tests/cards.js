// QUICK_ACCESS_CONFIG_DIR=<empty dir> gjs -m tests/cards.js
// Pass --live to also load the installed integrations.
import GLib from 'gi://GLib';
import System from 'system';
import {CARDS, ai, aiUsage, aiLive, aiRows, parseAgy, parseCursor, tokenValid, planLimits, startTimer, stopTimer, timerLive} from '../cards.js';
import {describe, isDatabase, listenerUrl, listOwners, parseSockets, publishedPorts} from '../ports.js';
import {loadConfig} from '../config.js';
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

// Plan limits: current, already reset, and not saved yet.
const fixtureDir = GLib.dir_make_tmp('quick-access-cards-XXXXXX');
const file = `${fixtureDir}/limits.json`;
GLib.file_set_contents(file, JSON.stringify({saved: 900, five_hour: {used_percentage: 42.4, resets_at: 950}, seven_day: {used_percentage: 61, resets_at: 5000}}));
const l = planLimits({codex: {limit: {used: 67, resets: 5000, time: 800000}}}, 1000, file);
check('plan limits', l.claude[0].used === 0 && l.claude[1].used === 61 && l.codex[0].used === 67);
check('no limits saved yet', planLimits(null, 1000, '/nonexistent').claude.length === 0);
GLib.unlink(file);
GLib.rmdir(fixtureDir);

// Ports: who owns what.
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

// Two consumers of the same provider selection share a single worker.
ai.off = ['claude', 'codex', 'antigravity', 'cursor', 'copilot', 'opencode'];
const pending = aiUsage();
check('concurrent usage refreshes share a scan', pending === aiUsage());
await pending;
ai.off = ['claude', 'cursor'];

// AI tools
const day = n => Array.from({length: 7}, (_, i) => ({day: 'x', tokens: i === 6 ? n : 0}));
const soon = Date.now() / 1000 + 9999;
const agyOut = groups => JSON.stringify({command: {data: {groups}}});
const one = {name: 'Gemini Models', buckets: [{window: 'weekly', remaining_fraction: 0.25, reset_time: '2030-01-01T00:00:00Z'}, {window: '5h', remaining_fraction: 1, reset_time: '2030-01-01T00:00:00Z'}]};
check('Antigravity limits', parseAgy(agyOut([one])).map(l => `${l.title} ${l.used}`).join() === 'Week 75,5 hours 0' &&
    parseAgy(agyOut([one, {...one, name: 'Other Models'}]))[2].title === 'Other Week' && parseAgy('{}').length === 0);
const jwt = exp => `h.${GLib.base64_encode(new TextEncoder().encode(JSON.stringify({exp}))).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_')}.s`;
check('Cursor tokens: only valid ones', tokenValid(jwt(2000), 1000) && !tokenValid(jwt(500), 1000) && !tokenValid('x', 1000) && !tokenValid(undefined) && !tokenValid(`${jwt(2000)}\nX: y`, 1000));
check('Cursor limits', parseCursor('{"billingCycleEnd":"5000000","planUsage":{"totalPercentUsed":12.5,"apiPercentUsed":40}}').map(l => `${l.title} ${l.used} ${l.resets}`).join() === 'Month 12.5 5000,API 40 5000');
const u = {codex: {days: day(5), limit: {used: 67, resets: soon, time: 1}}, antigravity: {limits: parseAgy(agyOut([one]))}, opencode: {days: day(1200)}, copilot: {days: day(0)}};
const rowsAi = aiRows(u).filter(r => r.icon !== 'claude');
check('one ring entry per tool in use', rowsAi.map(r => `${r.icon} ${r.value} ${r.caption} ${r.rings.length}`).join() === 'codex 67% week 1,antigravity 75% week 2,opencode 1k today 0');
check('island shows at most two', aiLive(u).length === 2);
check('island shows the pinned ones', aiLive(u, ['opencode', 'antigravity']).map(t => t.icon).join() === 'antigravity,opencode' && aiLive(u, []).length === 0);
System.exit(failed ? 1 : 0);
