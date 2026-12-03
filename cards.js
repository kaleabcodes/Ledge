// Data for the info cards. Each load() returns
// {sections: [{title, rows: [{title, sub, value, bar, run, buttons}]}], blocks: [{icon, title, stats, chart, note}], note}
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {CONFIG_DIR} from './config.js';
import {folder, island, notify, openEditor, openTerminal, openUri} from './actions.js';

const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const base = p => GLib.path_get_basename(p);
const readText = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);

// Resolves with stdout; rejects with the error text. Stops after `timeout` seconds.
export function exec(argv, {cwd, env = {}, timeout = 20} = {}) {
    return new Promise((resolve, reject) => {
        if (!GLib.find_program_in_path(argv[0])) {
            reject(new Error(`${argv[0]} is not installed`));
            return;
        }
        const l = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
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
        p.communicate_utf8_async(null, null, (_p, res) => {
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

// {claude: {days}, codex: {days, limit}}; null for a tool that is not installed.
function aiUsage() {
    const home = GLib.get_home_dir();
    return exec(['gjs', '-m', `${here}/usage.js`,
        `${GLib.getenv('CLAUDE_CONFIG_DIR') ?? `${home}/.claude`}/projects`,
        `${GLib.getenv('CODEX_HOME') ?? `${home}/.codex`}/sessions`], {timeout: 60}).then(JSON.parse);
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
    };
}

const WARN_AT = [100, 90, 80];
// Limits that crossed a warning level since last time. `warned` remembers, per
// window, the level already announced; it is updated here.
export function newWarnings(limits, warned) {
    const out = [];
    for (const [tool, name] of [['claude', 'Claude'], ['codex', 'Codex']]) {
        for (const l of limits[tool]) {
            const level = WARN_AT.find(n => l.used >= n);
            if (!level || !l.resets)
                continue;
            const key = `${tool} ${l.title}`, old = warned[key];
            // Reset times can shift a little; a later one means a new window.
            if (old && l.resets < old.resets + 3600 && old.level >= level)
                continue;
            warned[key] = {level, resets: l.resets};
            const at = GLib.DateTime.new_from_unix_local(Math.floor(l.resets)).format('%a %H:%M');
            out.push({icon: tool, title: `${name} ${l.title.toLowerCase()}: ${Math.floor(l.used)}%`,
                text: level === 100 ? `Limit reached, resets ${at}` : `Resets ${at}`});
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

// For the island: each tool's fullest limit, or today's tokens when there is no limit.
export function aiLive(usage) {
    const limits = planLimits(usage);
    return ['claude', 'codex'].map(k => {
        if (limits[k].length) {
            const used = Math.max(...limits[k].map(l => l.used));
            return {icon: k, text: `${Math.round(used)}%`, progress: used / 100};
        }
        const today = usage?.[k]?.days.at(-1).tokens ?? 0;
        return today > 0 ? {icon: k, text: short(today)} : null;
    }).filter(Boolean);
}
export {aiUsage, limitsPath};

let lastCpu = null;
const notePath = GLib.build_filenamev([CONFIG_DIR, 'data', 'note.txt']);

export const CARDS = {
    async ai() {
        const usage = await aiUsage();
        const limits = planLimits(usage);
        const when = (t, f) => GLib.DateTime.new_from_unix_local(Math.floor(t)).format(f);
        const blocks = [['claude', 'Claude'], ['codex', 'Codex']].filter(([k]) => usage[k]).map(([k, title]) => {
            const {days} = usage[k];
            const saved = limits[k][0]?.saved;
            const notes = [`${short(days.at(-1).tokens)} tokens today, ${short(days.reduce((n, d) => n + d.tokens, 0))} in 7 days`];
            if (k === 'claude' && !limits.claude.length)
                notes.push('The percentage appears after your next Claude Code reply.');
            else if (saved && Date.now() / 1000 - saved > 3600)
                notes.push(`Percentage last updated ${when(saved, '%a %-d %b, %H:%M')}`);
            return {icon: k, title,
                stats: limits[k].map(l => ({title: l.title, value: `${Math.round(l.used)}%`, bar: l.used / 100,
                    sub: l.resets ? `resets ${when(l.resets, l.resets - Date.now() / 1000 < 86400 ? '%H:%M' : '%a %-d %b')}` : 'has reset'})),
                chart: days.map(d => ({label: d.day, value: d.tokens, text: short(d.tokens)})),
                note: notes.join('\n')};
        });
        if (!blocks.length)
            throw new Error('No Claude Code or Codex logs found on this computer');
        return {blocks, note: 'Percent of your plan limit. Tokens do not include cache reads.'};
    },

    async ports() {
        const seen = new Map();
        for (const line of (await exec(['ss', '-ltnpH'])).split('\n')) {
            const port = Number(line.trim().split(/\s+/)[3]?.match(/:(\d+)$/)?.[1]);
            if (!port)
                continue;
            const [, name, pid] = line.match(/\(\("([^"]+)",pid=(\d+)/) ?? [];
            if (!seen.get(port)?.pid)
                seen.set(port, {port, name, pid});
        }
        const list = [...seen.values()].sort((a, b) => a.port - b.port);
        const mine = list.filter(p => p.pid), other = list.filter(p => !p.pid);
        return {sections: [
            {title: 'Your programs', rows: mine.map(p => ({
                title: `${p.port}`, sub: p.name,
                buttons: [
                    {icon: 'globe', tip: 'Open in browser', run: () => openUri(`http://localhost:${p.port}`)},
                    {icon: 'circle-stop', tip: 'Stop', confirm: true, run: async () => {
                        // Check again: the pid may belong to something else by now.
                        if (!(await exec(['ss', '-ltnpH', `sport = :${p.port}`])).includes(`pid=${p.pid},`))
                            throw new Error('That program already stopped');
                        await exec(['kill', '-TERM', p.pid]);
                    }},
                ]}))},
            {title: 'System and Docker', rows: other.length
                ? [{title: other.map(p => p.port).join('  '), wrap: true}] : []},
        ]};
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
            title: base(dir),
            run: () => { openEditor(dir); openTerminal(dir); },
            buttons: [
                {icon: 'code', tip: 'Editor', run: () => openEditor(dir)},
                {icon: 'square-terminal', tip: 'Terminal', run: () => openTerminal(dir)},
                composeFile(dir) && {icon: 'play', tip: 'Start Docker Compose', run: async () => {
                    await exec(['docker', 'compose', 'up', '-d'], {cwd: dir, timeout: 600});
                    notify('Docker Compose started', base(dir), 'container');
                }},
            ].filter(Boolean),
        }))}], note: 'Click a name to open the editor and a terminal together.'};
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
export const REFRESH = {timer: 1, system: 2, servers: 60};
