// QUICK_ACCESS_CONFIG_DIR=<empty dir> gjs -m tests/cards.js
// Loads every card for real (read-only) and prints only its shape, not its content.
import GLib from 'gi://GLib';
import {CARDS, aiLive, aiRows, parseAgy, parseCursor, tokenValid, planLimits, startTimer, stopTimer, timerLive} from '../cards.js';
import {describe, isDatabase, listOwners, parseSockets, publishedPorts} from '../ports.js';
import {loadConfig} from '../config.js';
for (const a of loadConfig().actions.filter(x => CARDS[x.type])) {
    const t0 = GLib.get_monotonic_time();
    try {
        const d = await CARDS[a.type](a.value);
        print('ok  ', a.type, `${Math.round((GLib.get_monotonic_time() - t0) / 1000)}ms`,
            (d.sections ?? []).map(s => `${s.title}:${s.rows.length}`).join(' | '));
    } catch (e) {
        print('FAIL', a.type, e.message);
    }
}
startTimer(25);
print(timerLive()?.text === '25 min' ? 'ok  ' : 'FAIL', 'timer shows on the island');
stopTimer();
print(timerLive() === null ? 'ok  ' : 'FAIL', 'timer stops');

// Plan limits: current, already reset, and not saved yet.
const file = `${GLib.getenv('QUICK_ACCESS_CONFIG_DIR')}-limits.json`;
GLib.file_set_contents(file, JSON.stringify({saved: 900, five_hour: {used_percentage: 42.4, resets_at: 950}, seven_day: {used_percentage: 61, resets_at: 5000}}));
const l = planLimits({codex: {limit: {used: 67, resets: 5000, time: 800000}}}, 1000, file);
print(l.claude[0].used === 0 && l.claude[1].used === 61 && l.codex[0].used === 67 ? 'ok  ' : 'FAIL', 'plan limits');
print(planLimits(null, 1000, '/nonexistent').claude.length === 0 ? 'ok  ' : 'FAIL', 'no limits saved yet');
GLib.unlink(file);

// Ports: who owns what.
const check = (name, ok) => print(ok ? 'ok  ' : 'FAIL', name);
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
