// Data for the info cards. Each load() returns
// {sections: [{title, rows: [{title, sub, value, bar, run, buttons}]}], blocks: [{icon, title, stats, chart, note}], note}
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {CONFIG_DIR, MAX_PINS, PROVIDERS} from './config.js';
import {KINDS, listenerUrl, listOwners, parseSockets} from './ports.js';
import {folder, island, notify, openEditor, openTerminal, openUri} from './actions.js';
import {clock, shared} from './media.js';

const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const base = p => GLib.path_get_basename(p);
const readText = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);

// Resolves with stdout; rejects with the error text. Stops after `timeout` seconds.
export function exec(argv, {cwd, env = {}, timeout = 20, input = null} = {}) {
    return new Promise((resolve, reject) => {
        if (!GLib.find_program_in_path(argv[0])) {
            reject(new Error(`${argv[0]} is not installed`));
            return;
        }
        const l = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE |
                (input === null ? 0 : Gio.SubprocessFlags.STDIN_PIPE),
        });
        l.set_cwd(cwd ?? GLib.get_home_dir());
        for (const [k, v] of Object.entries(env))
            l.setenv(k, v, true);
        const p = l.spawnv(argv);
        let late = false;
        const id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeout, () => {
            late = true;
            p.force_exit();
            return GLib.SOURCE_REMOVE;
        });
        p.communicate_utf8_async(input, null, (_p, res) => {
            if (!late)
                GLib.source_remove(id);
            try {
                const [, out, err] = p.communicate_utf8_finish(res);
                if (late)
                    reject(new Error(`${argv[0]} took too long`));
                else if (p.get_successful())
                    resolve(out);
                else
                    reject(new Error(err.trim().slice(-300) || `${argv[0]} failed`));
            } catch (e) {
                reject(e);
            }
        });
    });
}

const short = n => n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M`
    : n >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : `${n}`;

// Folders directly inside `root`, plus one level deeper for `test` matches.
function subfolders(root) {
    const out = [];
    const it = Gio.File.new_for_path(root).enumerate_children('standard::name,standard::type', 0, null);
    for (let i = it.next_file(null); i; i = it.next_file(null)) {
        if (i.get_file_type() === Gio.FileType.DIRECTORY && !i.get_name().startsWith('.') && i.get_name() !== 'node_modules')
            out.push(GLib.build_filenamev([root, i.get_name()]));
    }
    return out.sort((a, b) => a.localeCompare(b));
}
const exists = (dir, name) => GLib.file_test(GLib.build_filenamev([dir, name]), GLib.FileTest.EXISTS);
// When a project was last touched: the folder itself or its Git index.
const lastWork = dir => Math.max(...[dir, `${dir}/.git/index`].map(p => {
    try {
        return Gio.File.new_for_path(p).query_info('time::modified', 0, null).get_attribute_uint64('time::modified');
    } catch {
        return 0;
    }
}));
const composeFile = dir => ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'].some(f => exists(dir, f));

// --- focus timer: lives in the tab process so it keeps running with the card closed ---
export const timer = {end: 0, total: 0, id: 0, onChange() {}};
const left = () => Math.max(0, Math.ceil((timer.end - GLib.get_monotonic_time()) / 1e6));
export const timerLive = () => timer.id
    ? {icon: 'timer', text: `${Math.ceil(left() / 60)} min`, progress: 1 - left() / timer.total} : null;
export function startTimer(minutes) {
    stopTimer();
    timer.total = minutes * 60;
    timer.end = GLib.get_monotonic_time() + timer.total * 1e6;
    timer.id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
        if (left() > 0) {
            timer.onChange();
            return GLib.SOURCE_CONTINUE;
        }
        timer.id = 0;
        notify('Time is up', `${minutes} minutes finished`, 'timer');
        timer.onChange();
        return GLib.SOURCE_REMOVE;
    });
    timer.onChange();
    island.announce({icon: 'timer', title: 'Timer started', text: `${minutes} minutes`});
}
export function stopTimer() {
    if (timer.id)
        GLib.source_remove(timer.id);
    timer.id = 0;
    timer.onChange();
}

// --- servers ---
export async function checkServers(value) {
    const urls = value.split(/[\s,]+/).filter(Boolean).map(u => /^https?:\/\//i.test(u) ? u
        : /^(localhost|127\.)/i.test(u) ? `http://${u}` : `https://${u}`);
    return Promise.all(urls.map(async url => {
        try {
            const out = await exec(['curl', '-sS', '-o', '/dev/null', '-m', '8', '-w', '%{http_code} %{time_total}', '--', url]);
            const [code, time] = out.split(' ').map(Number);
            return {url, up: code > 0 && code < 500, info: `${Math.round(time * 1000)} ms, status ${code}`};
        } catch (e) {
            return {url, up: false, info: e.message.replace(/^curl: \(\d+\) /, '')};
        }
    }));
}

// Supported AI tools. `off` holds the ones switched off in Settings.
const home = GLib.get_home_dir();
const PLACES = {
    claude: `${GLib.getenv('CLAUDE_CONFIG_DIR') ?? `${home}/.claude`}/projects`,
    codex: `${GLib.getenv('CODEX_HOME') ?? `${home}/.codex`}/sessions`,
    opencode: `${GLib.get_user_data_dir()}/opencode/opencode.db`,
    copilot: `${home}/.copilot/session-store.db`,
};
export const ai = {off: ['cursor']};
const aiIds = () => Object.keys(PROVIDERS).filter(k => !ai.off.includes(k));

// Antigravity has no local log of its limits; its own /usage command prints them.
// That starts no agent turn and uses no quota, but takes some seconds: at most every 15 minutes.
const agy = {time: 0, limits: [], busy: null};
export function parseAgy(text) {
    const groups = JSON.parse(text).command?.data?.groups ?? [];
    return groups.flatMap(g => (g.buckets ?? []).filter(b => Number.isFinite(b.remaining_fraction) && !b.disabled).map(b => ({
        title: `${groups.length > 1 ? `${g.name.replace(/ models$/i, '')} ` : ''}${b.window === 'weekly' ? 'Week' : b.window === '5h' ? '5 hours' : b.window}`,
        used: 100 * (1 - b.remaining_fraction), resets: Date.parse(b.reset_time) / 1000 || null})));
}
function antigravity() {
    const program = GLib.find_program_in_path('agy') ?? [`${home}/.local/bin/agy`].find(p => GLib.file_test(p, GLib.FileTest.IS_EXECUTABLE));
    if (!program)
        return null;
    if (Date.now() - agy.time > 15 * 60000 && !agy.busy) {
        const dir = `${GLib.get_user_cache_dir()}/quick-access/agy`;
        GLib.mkdir_with_parents(dir, 0o700); // an empty folder, so no project gets involved
        agy.busy = exec([program, '-p', '/usage', '--output-format', 'json', '--log-file', `${dir}.log`],
            {cwd: dir, env: {AGY_CLI_DISABLE_AUTO_UPDATE: 'true'}, timeout: 45}).then(out => {
            agy.limits = parseAgy(out);
            agy.error = null;
        }).catch(e => {
            agy.error = e.message;
        }).finally(() => {
            agy.time = Date.now();
            agy.busy = null;
        });
    }
    return agy;
}

// Cursor shares its plan limits only with its own apps, so this asks its server the way they
// do, with the login token of the Cursor app or CLI. Only after switching it on in Settings.
// The token goes to api2.cursor.sh and nowhere else: through stdin, never saved or logged.
const cursor = {time: 0, limits: [], busy: null};
const CURSOR_DB = `import sqlite3, sys, urllib.request
c = sqlite3.connect('file:' + urllib.request.pathname2url(sys.argv[1]) + '?mode=ro', uri=True, timeout=3)
r = c.execute("select value from ItemTable where key = 'cursorAuth/accessToken'").fetchone()
v = r[0] if r else ''
print((v.decode() if isinstance(v, bytes) else v).strip().strip('"'))`;
// A login token that is well formed and has not expired.
export function tokenValid(token, now = Date.now() / 1000) {
    try {
        const part = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
        const {exp} = JSON.parse(new TextDecoder().decode(GLib.base64_decode(part + '='.repeat(-part.length & 3))));
        return /^[\w.-]+$/.test(token) && exp > now;
    } catch {
        return false;
    }
}
export function parseCursor(text) {
    const d = JSON.parse(text), p = d.planUsage ?? {}, resets = Number(d.billingCycleEnd) / 1000 || null;
    const list = [['Month', p.totalPercentUsed], ['Auto', p.autoPercentUsed], ['API', p.apiPercentUsed]]
        .filter(([, used]) => Number.isFinite(used)).map(([title, used]) => ({title, used, resets}));
    if (!list.length)
        throw new Error('no plan percentage in its answer');
    return list;
}
async function askCursor() {
    const found = [];
    const db = `${GLib.get_user_config_dir()}/Cursor/User/globalStorage/state.vscdb`;
    if (GLib.file_test(db, GLib.FileTest.EXISTS))
        found.push((await exec(['python3', '-I', '-c', CURSOR_DB, db]).catch(() => '')).trim());
    try {
        found.push(JSON.parse(readText(`${GLib.get_user_config_dir()}/cursor/auth.json`)).accessToken);
    } catch {
        // the CLI is not signed in
    }
    let problem = 'not signed in, or the login expired. Open Cursor once';
    for (const token of found.filter(t => tokenValid(t))) {
        const out = await exec(['curl', '-q', '-sS', '-m', '15', '--proto', '=https', '-H', '@-', '-H', 'Content-Type: application/json',
            '-H', 'Connect-Protocol-Version: 1', '-d', '{}', '-w', '\n%{http_code}',
            'https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage'], {input: `Authorization: Bearer ${token}\n`});
        const end = out.lastIndexOf('\n'), code = out.slice(end + 1);
        if (code === '200')
            return parseCursor(out.slice(0, end));
        problem = `status ${code}`;
    }
    throw new Error(problem);
}
function cursorUsage() {
    if (![`${GLib.get_user_config_dir()}/Cursor`, `${GLib.get_user_config_dir()}/cursor`].some(d => GLib.file_test(d, GLib.FileTest.IS_DIR)))
        return null;
    if (Date.now() - cursor.time > 15 * 60000 && !cursor.busy) {
        cursor.busy = askCursor().then(limits => {
            cursor.limits = limits;
            cursor.error = null;
        }).catch(e => {
            cursor.error = e.message;
        }).finally(() => {
            cursor.time = Date.now();
            cursor.busy = null;
        });
    }
    return cursor;
}

// {claude: {days}, codex: {days, limit}, antigravity: {limits}, ...}: only tools that are here and on.
const usageRequests = new Map();
function aiUsage() {
    const on = aiIds(), key = on.join(',');
    if (!usageRequests.has(key))
        usageRequests.set(key, readUsage(on).finally(() => usageRequests.delete(key)));
    return usageRequests.get(key);
}

async function readUsage(on) {
    const asked = {antigravity: on.includes('antigravity') && antigravity(), cursor: on.includes('cursor') && cursorUsage()};
    const out = JSON.parse(await exec(['gjs', '-m', `${here}/usage.js`,
        JSON.stringify(Object.fromEntries(Object.entries(PLACES).filter(([k]) => on.includes(k))))], {timeout: 60}));
    for (const [k, a] of Object.entries(asked).filter(([, x]) => x)) {
        await a.busy;
        out[k] = {limits: a.limits, error: a.error};
    }
    return out;
}
const limitsPath = GLib.build_filenamev([GLib.get_user_data_dir(), 'quick-access', 'claude-limits.json']);

// Plan limits as [{title, used, resets, saved}] (percent, unix seconds).
// Claude's come from claude-statusline.sh, Codex's from its logs.
export function planLimits(usage, now = Date.now() / 1000, path = limitsPath) {
    const make = (title, w, saved) => {
        if (!Number.isFinite(w?.used))
            return null;
        // Past its reset time, the old figure no longer counts.
        const over = w.resets && w.resets <= now;
        return {title, used: over ? 0 : w.used, resets: over ? null : w.resets, saved};
    };
    let c = {};
    try {
        c = JSON.parse(readText(path));
    } catch {
        // not saved yet
    }
    const win = w => w && {used: w.used_percentage, resets: w.resets_at};
    const x = usage?.codex?.limit;
    return {
        claude: [make('5 hours', win(c.five_hour), c.saved), make('Week', win(c.seven_day), c.saved)].filter(Boolean),
        codex: [make('Week', x, x?.time / 1000)].filter(Boolean),
        ...Object.fromEntries(['antigravity', 'cursor'].map(k =>
            [k, (usage?.[k]?.limits ?? []).map(l => make(l.title, l)).filter(Boolean)])),
    };
}

const WARN_AT = [100, 90, 80];
// Limits that crossed a warning level since last time. `warned` remembers, per
// window, the level already announced; it is updated here.
export function newWarnings(limits, warned) {
    const out = [];
    for (const [tool, name] of Object.entries(PROVIDERS)) {
        for (const l of ai.off.includes(tool) ? [] : limits[tool] ?? []) {
            const level = WARN_AT.find(n => l.used >= n);
            if (!level || !l.resets)
                continue;
            const key = `${tool} ${l.title}`, old = warned[key];
            // Reset times can shift a little; a later one means a new window.
            if (old && l.resets < old.resets + 3600 && old.level >= level)
                continue;
            warned[key] = {level, resets: l.resets};
            const at = GLib.DateTime.new_from_unix_local(Math.floor(l.resets)).format('%a %H:%M');
            // Short enough for the island: what is left, then which limit and when it resets.
            out.push({icon: tool, ms: 6000, title: `${name}: ${level === 100 ? 0 : Math.max(1, Math.ceil(100 - l.used))}% left`,
                text: `${l.title}, resets ${at}`});
        }
    }
    return out;
}

const warnedPath = GLib.build_filenamev([CONFIG_DIR, 'data', 'warned.json']);
export function announceLimits(usage) {
    let warned = {};
    try {
        warned = JSON.parse(readText(warnedPath)) ?? {};
    } catch {
        // nothing announced yet
    }
    const list = newWarnings(planLimits(usage), warned);
    if (!list.length)
        return;
    GLib.mkdir_with_parents(GLib.path_get_dirname(warnedPath), 0o700);
    GLib.file_set_contents(warnedPath, JSON.stringify(warned));
    list.forEach(w => notify(w.title, w.text, w.icon));
}

// The tools in use, one entry each: {icon, title, value, caption, rings: [week, 5 hours], tip}.
// value is the fullest limit, or today's tokens when the tool tells no limits.
export function aiRows(usage) {
    const limits = planLimits(usage);
    return aiIds().map(k => {
        const list = limits[k] ?? [], days = usage?.[k]?.days;
        const most = re => Math.max(-1, ...list.filter(l => re.test(l.title)).map(l => l.used));
        const top = list.toSorted((a, b) => b.used - a.used)[0];
        if (!top && !days?.some(d => d.tokens))
            return null;
        const tokens = days ? `${short(days.at(-1).tokens)} tokens today` : null;
        return {icon: k, title: PROVIDERS[k], used: top?.used,
            rest: list.filter(l => l !== top).map(l => `${l.title} ${Math.round(l.used)}%`).join(', '),
            value: top ? `${Math.round(top.used)}%` : short(days.at(-1).tokens),
            caption: top ? (/week$/i.test(top.title) ? 'week' : /5 hours$/i.test(top.title) ? '5 hours' : top.title.toLowerCase()) : 'today',
            rings: [most(/week$/i), most(/5 hours$/i)].filter(v => v >= 0).map(v => v / 100),
            tip: [PROVIDERS[k], ...list.map(l => `${l.title}: ${Math.round(l.used)}%`), tokens].filter(Boolean).join('\n')};
    }).filter(Boolean);
}
// For the island, in their usual order: the pinned tools, or the two nearest to a limit when
// nothing was chosen yet (pins null).
export function aiLive(usage, pins = null) {
    const rows = aiRows(usage).filter(r => r.used !== undefined || r.value !== '0');
    const shown = pins ? rows.filter(r => pins.includes(r.icon)).slice(0, MAX_PINS)
        : rows.toSorted((a, b) => (b.used ?? -1) - (a.used ?? -1)).slice(0, 2);
    return rows.filter(r => shown.includes(r)).map(r => ({icon: r.icon, text: r.value,
        ...r.used === undefined ? {} : {progress: r.used / 100}}));
}
export {aiUsage, limitsPath};

let lastCpu = null;
const notePath = GLib.build_filenamev([CONFIG_DIR, 'data', 'note.txt']);

export const CARDS = {
    async ai() {
        const usage = await aiUsage();
        const limits = planLimits(usage);
        const when = (t, f) => GLib.DateTime.new_from_unix_local(Math.floor(t)).format(f);
        const blocks = aiIds().filter(k => usage[k] || limits[k]?.length).map(k => {
            const {days, error} = usage[k] ?? {}, list = limits[k] ?? [];
            const saved = list[0]?.saved, notes = [];
            const today = days?.at(-1).tokens ?? 0, week = days?.reduce((n, d) => n + d.tokens, 0) ?? 0;
            if (k === 'claude' && !list.length)
                notes.push('The percentage appears after your next Claude Code reply.');
            else if (saved && Date.now() / 1000 - saved > 3600)
                notes.push(`Percentage last updated ${when(saved, '%a %-d %b, %H:%M')}`);
            if (k === 'antigravity' && !list.length)
                notes.push(error ? `Antigravity did not answer: ${error}` : 'No limits reported. Are you signed in to agy?');
            if (k === 'cursor' && error)
                notes.push(`Cursor: ${error}`);
            if (days && !week)
                notes.push('Not used in the last 7 days');
            const top = list.length ? `${Math.round(Math.max(...list.map(l => l.used)))}%` : week ? short(today) : '–';
            return {id: k, icon: k, title: PROVIDERS[k], text: top,
                tokenSummary: days && week ? `${short(today)} today · ${short(week)} in 7 days` : null,
                stats: list.map(l => ({title: l.title, value: `${Math.round(l.used)}%`, bar: l.used / 100,
                    sub: l.resets ? `Resets ${when(l.resets, '%a %H:%M')}` : 'Reset time unavailable'})),
                chart: week ? days.map(d => ({label: d.day, value: d.tokens, text: short(d.tokens)})) : null,
                note: notes.join('\n')};
        });
        if (!blocks.length)
            throw new Error('No supported AI tool found. Settings > AI providers lists them.');
        return {blocks, tabs: blocks.map(b => ({id: b.id, title: b.title, icon: b.icon, text: b.text}))};
    },

    async ports() {
        // Without Docker, or without access to it, its ports count as system ones.
        const [ss, ps] = await Promise.all([exec(['ss', '-ltnpH']),
            exec(['docker', 'ps', '--format', '{{json .}}'], {timeout: 5}).catch(() => '')]);
        const owners = listOwners(parseSockets(ss), ps.split('\n').filter(Boolean).map(l => JSON.parse(l)));
        const stop = o => o.pid ? async () => {
            // Check again: the pid may belong to something else by now.
            const first = o.ports[0];
            const current = parseSockets(await exec(['ss', '-ltnpH', `sport = :${first.port}`]));
            if (!current.some(s => s.pid === o.pid && s.address === first.address && s.port === first.port))
                throw new Error('That program already stopped');
            await exec(['kill', '-TERM', o.pid]);
        } : () => exec(['docker', 'stop', o.container], {timeout: 40});
        const row = o => {
            const web = o.kind !== 'db' && o.kind !== 'system' && !o.database;
            const ports = o.ports.map(s => {
                const url = listenerUrl(s);
                return {port: s.port, run: web ? () => openUri(url) : null,
                    tip: `${web ? `Open ${url}` : `${s.address}:${s.port}`}${s.open ? '\nOther devices on your network may reach it' : '\nOnly this computer'}`};
            });
            return {
                id: o.pid ?? o.container ?? `${o.ports[0].address}:${o.ports[0].port}`,
                tile: o.database ? 'database' : KINDS[o.kind].icon, title: o.title, sub: o.sub,
                ports, run: ports[0].run, stay: true,
                buttons: [
                    o.container && {icon: 'square-terminal', tip: 'Logs', run: () => openTerminal(null, ['docker', 'logs', '-f', '--tail', '200', o.container])},
                    (o.pid || o.container) && {icon: 'circle-stop', tip: 'Stop', confirm: true, run: stop(o)},
                ].filter(Boolean)};
        };
        const sections = [];
        for (const [tab, {title}] of Object.entries(KINDS)) {
            const mine = owners.filter(o => o.kind === tab);
            // Docker splits up by Compose project.
            const groups = [...new Set(mine.map(o => o.group ?? ''))].sort((a, b) => a.localeCompare(b));
            for (const g of groups)
                sections.push({tab, title: g ? `${title}, ${g}` : title, rows: mine.filter(o => (o.group ?? '') === g).map(row)});
        }
        return {sections, tabs: Object.entries(KINDS).map(([id, k]) => ({id, title: k.title, icon: k.icon})),
            note: sections.length ? '' : 'Nothing is listening'};
    },

    async docker() {
        const out = await exec(['docker', 'ps', '-a', '--format', '{{json .}}']);
        const all = out.split('\n').filter(Boolean).map(l => JSON.parse(l));
        const row = c => {
            const on = ['running', 'restarting', 'paused'].includes(c.State);
            return {title: c.Names, sub: c.Status, buttons: [
                {icon: 'square-terminal', tip: 'Logs', run: () => openTerminal(null, ['docker', 'logs', '-f', '--tail', '200', c.ID])},
                on ? {icon: 'circle-stop', tip: 'Stop', confirm: true, run: () => exec(['docker', 'stop', c.ID], {timeout: 40})}
                    : {icon: 'play', tip: 'Start', run: () => exec(['docker', 'start', c.ID])},
            ]};
        };
        return {sections: [
            {title: 'Running', rows: all.filter(c => c.State === 'running').map(row)},
            {title: 'Needs attention', rows: all.filter(c => ['restarting', 'paused', 'dead'].includes(c.State)).map(row)},
            {title: 'Stopped', rows: all.filter(c => ['exited', 'created'].includes(c.State)).map(row)},
        ]};
    },

    async git(value) {
        const root = folder(value);
        const dirs = [root, ...subfolders(root).flatMap(d => exists(d, '.git') ? [d] : [d, ...subfolders(d)])]
            .filter(d => exists(d, '.git')).slice(0, 60);
        const rows = await Promise.all(dirs.map(async dir => {
            const open = {run: () => openEditor(dir)};
            try {
                const lines = (await exec(['git', 'status', '--porcelain=v2', '--branch'],
                    {cwd: dir, env: {GIT_OPTIONAL_LOCKS: '0'}})).split('\n').filter(Boolean);
                const get = k => lines.find(l => l.startsWith(`# branch.${k} `))?.split(' ').slice(2) ?? null;
                const changed = lines.filter(l => !l.startsWith('#')).length;
                const ab = get('ab'), ahead = Number(ab?.[0] ?? 0), behind = -Number(ab?.[1] ?? 0);
                const parts = [get('head')?.[0], changed && `${changed} changed`, ahead && `${ahead} to push`,
                    behind && `${behind} to pull`, !ab && 'not on a remote'].filter(Boolean);
                return {...open, title: base(dir), sub: parts.join(', '), dirty: changed > 0 || ahead > 0 || !ab};
            } catch (e) {
                return {...open, title: base(dir), sub: e.message, dirty: true};
            }
        }));
        return {sections: [
            {title: 'Unsaved or unpushed work', rows: rows.filter(r => r.dirty)},
            {title: 'Clean', rows: rows.filter(r => !r.dirty)},
        ], note: 'Click a project to open it in your editor.'};
    },

    async github() {
        const pr = 'nodes { ... on PullRequest { title url number repository { nameWithOwner } ' +
            'commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } }';
        const query = `{ review: search(type: ISSUE, first: 15, query: "is:open is:pr review-requested:@me") { ${pr} } ` +
            `mine: search(type: ISSUE, first: 15, query: "is:open is:pr author:@me") { ${pr} } }`;
        const {data} = JSON.parse(await exec(['gh', 'api', 'graphql', '-f', `query=${query}`]));
        const row = p => {
            const ci = p.commits.nodes[0]?.commit.statusCheckRollup?.state;
            return {title: p.title, sub: `${p.repository.nameWithOwner} #${p.number}`, run: () => openUri(p.url),
                value: {SUCCESS: 'CI passed', FAILURE: 'CI FAILED', ERROR: 'CI FAILED', PENDING: 'CI running', EXPECTED: 'CI running'}[ci]};
        };
        return {sections: [
            {title: 'Waiting for your review', rows: data.review.nodes.map(row), empty: 'Nothing waiting'},
            {title: 'Your open pull requests', rows: data.mine.nodes.map(row), empty: 'None open'},
        ]};
    },

    async projects(value) {
        return {sections: [{empty: 'No folders here', rows: subfolders(folder(value)).map(dir => ({
            title: base(dir), time: lastWork(dir),
            run: () => openEditor(dir),
            buttons: [
                {icon: 'code', caption: 'Open both', tip: 'Open editor and terminal', run: () => { openEditor(dir); openTerminal(dir); }},
                {icon: 'square-terminal', tip: 'Open terminal', run: () => openTerminal(dir)},
                composeFile(dir) && {icon: 'play', tip: 'Start Docker Compose', run: async () => {
                    await exec(['docker', 'compose', 'up', '-d'], {cwd: dir, timeout: 600});
                    notify('Docker Compose started', base(dir), 'container');
                }},
            ].filter(Boolean),
        })).sort((x, y) => y.time - x.time)}], note: 'Newest work first. Click a project to open it in your editor.'};
    },

    async timer() {
        const s = left();
        if (timer.id) {
            return {sections: [{rows: [{
                title: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, big: true, bar: 1 - s / timer.total,
                buttons: [{icon: 'circle-stop', tip: 'Stop timer', run: stopTimer}]}]}]};
        }
        return {sections: [{rows: [[25, 'Focus'], [50, 'Long focus'], [5, 'Short break'], [15, 'Long break']]
            .map(([m, name]) => ({title: name, value: `${m} min`, run: () => startTimer(m), stay: true}))}],
        note: 'The minutes left show on the tab.'};
    },

    async servers(value) {
        const list = await checkServers(value);
        return {sections: [{empty: 'Add links in Settings (right-click the tab)',
            rows: list.map(s => ({title: s.url.replace(/^https?:\/\//, ''), sub: s.info,
                value: s.up ? 'up' : 'DOWN', run: () => openUri(s.url)}))}],
        note: 'Checked every minute. The tab shows "!" when one is down.'};
    },

    // The panel has its own Music view; this is the plain card, for --open media.
    async media() {
        const m = shared.media, list = m?.list ?? [];
        return {sections: [{title: 'Playing', empty: 'Nothing is playing. Start music in Spotify, a browser or another player.',
            rows: list.map(p => ({title: p.meta.title, sub: [p.meta.artist, p.identity].filter(Boolean).join(', '),
                value: `${clock(m.position(p))} / ${clock(p.meta.length)}`, stay: true, buttons: [
                    {icon: 'skip-back', tip: 'Previous', run: () => m.previous(p)},
                    {icon: p.status === 'Playing' ? 'pause' : 'play', tip: p.status === 'Playing' ? 'Pause' : 'Play', run: () => m.playPause(p)},
                    {icon: 'skip-forward', tip: 'Next', run: () => m.next(p)},
                ]}))}]};
    },

    async note() {
        return {text: GLib.file_test(notePath, GLib.FileTest.EXISTS) ? readText(notePath) : '',
            note: 'Saved as you type.',
            onText(text) {
                GLib.mkdir_with_parents(GLib.path_get_dirname(notePath), 0o700);
                GLib.file_set_contents(notePath, text);
            }};
    },

    async system() {
        const n = readText('/proc/stat').split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number);
        const cpu = {idle: n[3] + n[4], total: n.reduce((a, b) => a + b, 0)};
        const d = lastCpu && cpu.total > lastCpu.total
            ? 1 - (cpu.idle - lastCpu.idle) / (cpu.total - lastCpu.total) : 1 - cpu.idle / cpu.total;
        lastCpu = cpu;
        const mem = k => Number(readText('/proc/meminfo').match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))[1]) / 1048576;
        const total = mem('MemTotal'), used = total - mem('MemAvailable');
        const fs = Gio.File.new_for_path(GLib.get_home_dir()).query_filesystem_info('filesystem::*', null);
        const size = fs.get_attribute_uint64('filesystem::size') / 1e9, free = fs.get_attribute_uint64('filesystem::free') / 1e9;
        const pct = v => `${Math.round(v * 100)}%`;
        const rows = [
            {title: 'Processor', value: pct(d), bar: d},
            {title: 'Memory', value: pct(used / total), sub: `${used.toFixed(1)} of ${total.toFixed(1)} GiB`, bar: used / total},
            {title: 'Disk', value: pct(1 - free / size), sub: `${Math.round(free)} GB free`, bar: 1 - free / size},
        ];
        const bat = ['BAT0', 'BAT1'].map(b => `/sys/class/power_supply/${b}`).find(p => exists(p, 'capacity'));
        if (bat) {
            const c = Number(readText(`${bat}/capacity`)) / 100;
            rows.push({title: 'Battery', value: pct(c), sub: readText(`${bat}/status`).trim(), bar: c});
        }
        return {sections: [{rows}]};
    },
};
// Seconds between updates while the card is open.
export const REFRESH = {timer: 1, system: 2, servers: 60, media: 1};
