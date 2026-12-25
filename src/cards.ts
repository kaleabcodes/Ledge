import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {CONFIG_DIR, MAX_PINS, PROVIDERS} from './config.js';
import {KINDS, listenerUrl, listOwners, parseSockets} from './ports.js';
import {folder, island, notify, openEditor, openTerminal, openUri} from './actions.js';
import {clock, shared} from './media.js';
import {accountHash, codexReading} from './limits.js';

const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const base = p => GLib.path_get_basename(p);
const readText = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);

export function exec(argv: string[], {cwd, env = {}, timeout = 20, input = null}:
    {cwd?: string, env?: Record<string, string>, timeout?: number, input?: string | null} = {}): Promise<string> {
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

function subfolders(root) {
    const out: string[] = [];
    const it = Gio.File.new_for_path(root).enumerate_children('standard::name,standard::type', 0, null);
    for (let i = it.next_file(null); i; i = it.next_file(null)) {
        if (i.get_file_type() === Gio.FileType.DIRECTORY && !i.get_name().startsWith('.') && i.get_name() !== 'node_modules')
            out.push(GLib.build_filenamev([root, i.get_name()]));
    }
    return out.sort((a, b) => a.localeCompare(b));
}
const exists = (dir, name) => GLib.file_test(GLib.build_filenamev([dir, name]), GLib.FileTest.EXISTS);
const lastWork = dir => Math.max(...[dir, `${dir}/.git/index`].map(p => {
    try {
        return Gio.File.new_for_path(p).query_info('time::modified', 0, null).get_attribute_uint64('time::modified');
    } catch {
        return 0;
    }
}));
const composeFile = dir => ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'].some(f => exists(dir, f));

export const timer = {end: 0, total: 0, id: 0, onChange() {}, onFocus: (_on: boolean) => false};
const focusPath = GLib.build_filenamev([CONFIG_DIR, 'data', 'focus.json']);
const today = () => GLib.DateTime.new_now_local().format('%F');
export function focusToday() {
    try {
        const f = JSON.parse(readText(focusPath));
        return f.day === today() ? Math.floor(f.seconds / 60) : 0;
    } catch {
        return 0;
    }
}
function addFocus(seconds: number) {
    if (seconds < 60)
        return;
    try {
        GLib.mkdir_with_parents(GLib.path_get_dirname(focusPath), 0o700);
        GLib.file_set_contents(focusPath, JSON.stringify({day: today(), seconds: focusToday() * 60 + seconds}));
    } catch (e) {
        logError(e, 'Saving focus time');
    }
}
export const timerLeft = () => left();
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
        addFocus(timer.total);
        timer.onFocus(false);
        notify('Time is up', `${minutes} minutes finished`, 'timer');
        timer.onChange();
        return GLib.SOURCE_REMOVE;
    });
    const quiet = timer.onFocus(true);
    timer.onChange();
    island.announce({icon: 'timer', title: 'Timer started', text: quiet ? `${minutes} minutes, notifications paused` : `${minutes} minutes`});
}
export function stopTimer() {
    if (timer.id) {
        GLib.source_remove(timer.id);
        addFocus(timer.total - left());
        timer.onFocus(false);
    }
    timer.id = 0;
    timer.onChange();
}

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

const home = GLib.get_home_dir();
const PLACES = {
    claude: `${GLib.getenv('CLAUDE_CONFIG_DIR') ?? `${home}/.claude`}/projects`,
    codex: `${GLib.getenv('CODEX_HOME') ?? `${home}/.codex`}/sessions`,
    opencode: `${GLib.get_user_data_dir()}/opencode/opencode.db`,
    copilot: `${home}/.copilot/session-store.db`,
};
const CODEX_HOME = GLib.getenv('CODEX_HOME') ?? `${home}/.codex`;
const claudeConf = () => [`${GLib.getenv('CLAUDE_CONFIG_DIR') ?? home}/.claude.json`, `${home}/.claude.json`]
    .find(p => GLib.file_test(p, GLib.FileTest.EXISTS)) ?? `${home}/.claude.json`;
export const accountFiles = () => ({claude: claudeConf(), codex: `${CODEX_HOME}/auth.json`});
type Account = {account: string, since: number};
const accountsPath = GLib.build_filenamev([CONFIG_DIR, 'data', 'accounts.json']);
export const accounts: Record<string, Account> = (() => {
    try {
        return JSON.parse(readText(accountsPath)) ?? {};
    } catch {
        return {};
    }
})();
export function noteAccount(tool: string, account: string, now = Date.now() / 1000, into = accounts) {
    const old = into[tool];
    if (!account || old?.account === account)
        return false;
    into[tool] = {account, since: old ? now : 0};
    return true;
}
export async function checkAccounts() {
    const files = accountFiles(), changed: string[] = [];
    const ask = {claude: '.oauthAccount.accountUuid // empty', codex: '.tokens.account_id // empty'};
    for (const [tool, query] of Object.entries(ask)) {
        if (!GLib.file_test(files[tool], GLib.FileTest.EXISTS))
            continue;
        const id = await exec(['jq', '-r', query, files[tool]], {timeout: 10}).catch(() => null);
        if (id !== null && noteAccount(tool, accountHash(id.trim())))
            changed.push(tool);
    }
    if (changed.length) {
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(accountsPath), 0o700);
            GLib.file_set_contents(accountsPath, JSON.stringify(accounts));
        } catch (e) {
            logError(e, 'Saving accounts');
        }
    }
    return changed;
}
export async function freshCodex(usage) {
    const since = (accounts.codex?.since ?? 0) * 1000;
    if (!usage?.codex || !aiIds().includes('codex') || !GLib.file_test(PLACES.codex, GLib.FileTest.IS_DIR))
        return false;
    const out = await exec(['find', PLACES.codex, '-name', '*.jsonl', '-mmin', '-10',
        '-exec', 'grep', '-ahF', '"token_count"', '{}', '+'], {timeout: 30}).catch(() => '');
    const limits = {...usage.codex.limits ?? {}};
    let changed = false;
    for (const line of out.split('\n')) {
        try {
            changed = codexReading(JSON.parse(line.slice(line.indexOf('{'))), since, limits) || changed;
        } catch {
        }
    }
    if (changed)
        usage.codex.limits = limits;
    return changed;
}

export const ai = {off: ['cursor']};
const aiIds = () => Object.keys(PROVIDERS).filter(k => !ai.off.includes(k));

type Asked = {time: number, limits: Limit[], busy: Promise<void> | null, error?: string | null};
const agy: Asked = {time: 0, limits: [], busy: null};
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
        const dir = `${GLib.get_user_cache_dir()}/ledge/agy`;
        GLib.mkdir_with_parents(dir, 0o700);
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

const cursor: Asked = {time: 0, limits: [], busy: null};
const CURSOR_DB = `import sqlite3, sys, urllib.request
c = sqlite3.connect('file:' + urllib.request.pathname2url(sys.argv[1]) + '?mode=ro', uri=True, timeout=3)
r = c.execute("select value from ItemTable where key = 'cursorAuth/accessToken'").fetchone()
v = r[0] if r else ''
print((v.decode() if isinstance(v, bytes) else v).strip().strip('"'))`;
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
    const found: string[] = [];
    const db = `${GLib.get_user_config_dir()}/Cursor/User/globalStorage/state.vscdb`;
    if (GLib.file_test(db, GLib.FileTest.EXISTS))
        found.push((await exec(['python3', '-I', '-c', CURSOR_DB, db]).catch(() => '')).trim());
    try {
        found.push(JSON.parse(readText(`${GLib.get_user_config_dir()}/cursor/auth.json`)).accessToken);
    } catch {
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

const usageRequests = new Map();
let lastUsage: {key: string, time: number, value: any} | null = null;
function aiUsage(maxAge = 0) {
    const on = aiIds(), key = on.join(',');
    if (maxAge && lastUsage?.key === key && Date.now() - lastUsage.time < maxAge * 1000)
        return Promise.resolve(lastUsage.value);
    if (!usageRequests.has(key)) {
        usageRequests.set(key, readUsage(on).then(value => {
            lastUsage = {key, time: Date.now(), value};
            return value;
        }).finally(() => usageRequests.delete(key)));
    }
    return usageRequests.get(key);
}

export const reached: Record<string, {time: number, resets: number}> = {};
export function readReached(lines: string, into = reached) {
    let changed = false;
    for (const line of lines.split('\n')) {
        let d;
        try {
            d = JSON.parse(line.slice(line.indexOf('{')));
        } catch {
            continue;
        }
        const q = d?.quotaLimits ?? d?.apiErrorParams?.rate_limit_info, time = Date.parse(d?.timestamp) / 1000;
        if (q?.status !== 'rejected' || !['five_hour', 'seven_day'].includes(q.rateLimitType) ||
            !Number.isFinite(q.resetsAt) || !Number.isFinite(time) || time <= (into[q.rateLimitType]?.time ?? 0))
            continue;
        into[q.rateLimitType] = {time, resets: q.resetsAt};
        changed = true;
    }
    return changed;
}
export async function checkReached(minutes) {
    if (!aiIds().includes('claude') || !GLib.file_test(PLACES.claude, GLib.FileTest.IS_DIR))
        return false;
    const out = await exec(['find', PLACES.claude, '-name', '*.jsonl', '-mmin', `-${minutes}`,
        '-exec', 'grep', '-ahF', '"rateLimitType"', '{}', '+'], {timeout: 30}).catch(() => '');
    return readReached(out);
}

async function readUsage(on) {
    const asked = {antigravity: on.includes('antigravity') && antigravity(), cursor: on.includes('cursor') && cursorUsage()};
    const out = JSON.parse(await exec(['gjs', '-m', `${here}/usage.js`,
        JSON.stringify({...Object.fromEntries(Object.entries(PLACES).filter(([k]) => on.includes(k))),
            codexSince: (accounts.codex?.since ?? 0) * 1000})], {timeout: 60}));
    for (const [k, a] of Object.entries(asked).filter(([, x]) => x)) {
        await a.busy;
        out[k] = {limits: a.limits, error: a.error};
    }
    return out;
}
const limitsPath = GLib.build_filenamev([GLib.get_user_data_dir(), 'ledge', 'claude-limits.json']);

export type Limit = {title: string, used: number, resets: number | null, saved?: number};
export function planLimits(usage, now = Date.now() / 1000, path = limitsPath, hit = reached, who = accounts): Record<string, Limit[]> {
    const make = (title, w, saved?): Limit | null => {
        if (!Number.isFinite(w?.used))
            return null;
        const over = w.resets && w.resets <= now;
        return {title, used: over ? 0 : w.used, resets: over ? null : w.resets, saved};
    };
    let c: Record<string, any> = {};
    try {
        c = JSON.parse(readText(path));
    } catch {
    }
    const claudeSince = who.claude?.since ?? 0, codexSince = (who.codex?.since ?? 0) * 1000;
    if (c.account && who.claude?.account && c.account !== who.claude.account)
        c = {};
    const win = (w, type) => {
        if (w && (w.at ?? c.saved ?? 0) < claudeSince)
            w = null;
        const r = hit[type], stale = r && r.resets > now && r.time >= claudeSince && !(w?.resets_at > r.resets + 60);
        return stale ? {used: 100, resets: r.resets} : w && {used: w.used_percentage, resets: w.resets_at};
    };
    const codex: Record<string, any> = Object.fromEntries(Object.entries(usage?.codex?.limits ?? {}).filter(([, l]: [string, any]) => l.time >= codexSince));
    return {
        claude: [make('5 hours', win(c.five_hour, 'five_hour'), c.saved), make('Week', win(c.seven_day, 'seven_day'), c.saved)].filter(l => l !== null),
        codex: [make('5 hours', codex?.[300], codex?.[300]?.time / 1000),
            make('Week', codex?.[10080], codex?.[10080]?.time / 1000)].filter(l => l !== null),
        ...Object.fromEntries(['antigravity', 'cursor'].map(k =>
            [k, (usage?.[k]?.limits ?? []).map(l => make(l.title, l)).filter(l => l !== null)])),
    };
}

type Sample = [number, number, number];
const LOOKBACK = (title: string) => /week$/i.test(title) ? 86400 : 3600;
const MIN_SPAN = (title: string) => /week$/i.test(title) ? 7200 : 600;
export function addSamples(limits, history: Record<string, Sample[]>, now = Date.now() / 1000) {
    for (const [tool, list] of Object.entries(limits) as [string, Limit[]][]) {
        for (const l of list) {
            if (!l.resets || !Number.isFinite(l.used))
                continue;
            const key = `${tool} ${l.title}`;
            const kept = (history[key] ?? []).filter(([t, , resets]) => Math.abs(resets - l.resets!) < 120 && now - t <= LOOKBACK(l.title));
            if (!kept.length || now - kept.at(-1)![0] >= 60 || kept.at(-1)![1] !== l.used)
                kept.push([now, l.used, l.resets]);
            history[key] = kept.slice(-120);
        }
    }
    for (const key of Object.keys(history))
        if (!history[key].some(([t]) => now - t <= 86400))
            delete history[key];
    return history;
}

export function runsOut(samples: Sample[] = [], title: string, now = Date.now() / 1000) {
    const recent = samples.filter(([t]) => now - t <= LOOKBACK(title));
    if (recent.length < 2)
        return null;
    const [t0, u0] = recent[0], [t1, u1, resets] = recent.at(-1)!;
    if (t1 - t0 < MIN_SPAN(title) || u1 <= u0 || u1 >= 100)
        return null;
    const at = t1 + (100 - u1) / ((u1 - u0) / (t1 - t0));
    return at > now && at < resets ? at : null;
}

const historyPath = GLib.build_filenamev([CONFIG_DIR, 'data', 'limit-history.json']);
let history: Record<string, Sample[]> | null = null;
export function trackLimits(usage) {
    if (!history) {
        try {
            history = JSON.parse(readText(historyPath)) ?? {};
        } catch {
            history = {};
        }
    }
    addSamples(planLimits(usage), history!);
    try {
        GLib.mkdir_with_parents(GLib.path_get_dirname(historyPath), 0o700);
        GLib.file_set_contents(historyPath, JSON.stringify(history));
    } catch (e) {
        logError(e, 'Saving limit history');
    }
}
export const outAt = (tool: string, title: string) => runsOut(history?.[`${tool} ${title}`], title);
const hhmm = (t: number) => GLib.DateTime.new_from_unix_local(Math.floor(t)).format('%H:%M');

const WARN_AT = [100, 90, 80];
export function newWarnings(limits, warned) {
    const out: {icon: string, ms: number, title: string, text: string}[] = [];
    for (const [tool, name] of Object.entries(PROVIDERS)) {
        for (const l of ai.off.includes(tool) ? [] : limits[tool] ?? []) {
            const level = WARN_AT.find(n => l.used >= n);
            if (!level || !l.resets)
                continue;
            const key = `${tool} ${l.title}`, old = warned[key];
            if (old && l.resets < old.resets + 3600 && old.level >= level)
                continue;
            warned[key] = {level, resets: l.resets};
            const at = GLib.DateTime.new_from_unix_local(Math.floor(l.resets)).format('%a %H:%M');
            out.push({icon: tool, ms: 6000, title: `${name}: ${level === 100 ? 0 : Math.max(1, Math.ceil(100 - l.used))}% left`,
                text: `${l.title}, resets ${at}`});
        }
    }
    return out;
}

export function paceWarnings(limits, warned, out = outAt, now = Date.now() / 1000) {
    const notes: {icon: string, ms: number, title: string, text: string}[] = [];
    for (const [tool, name] of Object.entries(PROVIDERS)) {
        for (const l of ai.off.includes(tool) ? [] : limits[tool] ?? []) {
            const at = l.used < 80 && l.resets ? out(tool, l.title) : null;
            const key = `${tool} ${l.title} pace`;
            if (!at || at - now > 45 * 60 || warned[key]?.resets === l.resets)
                continue;
            warned[key] = {resets: l.resets};
            notes.push({icon: tool, ms: 6000, title: `${name}: out by ${hhmm(at)}`, text: `${l.title} limit, at this pace`});
        }
    }
    for (const [key, w] of Object.entries(warned) as [string, any][]) {
        const tool = key.split(' ')[0];
        if (w.level !== 100 || w.back || !w.resets || w.resets > now || !PROVIDERS[tool] || ai.off.includes(tool))
            continue;
        w.back = true;
        notes.push({icon: tool, ms: 6000, title: `${PROVIDERS[tool]} is back`, text: `${key.slice(tool.length + 1)} limit has reset`});
    }
    return notes;
}

const warnedPath = GLib.build_filenamev([CONFIG_DIR, 'data', 'warned.json']);
export function announceLimits(usage) {
    let warned = {};
    try {
        warned = JSON.parse(readText(warnedPath)) ?? {};
    } catch {
    }
    const limits = planLimits(usage);
    const list = [...newWarnings(limits, warned), ...paceWarnings(limits, warned)];
    if (!list.length)
        return;
    GLib.mkdir_with_parents(GLib.path_get_dirname(warnedPath), 0o700);
    GLib.file_set_contents(warnedPath, JSON.stringify(warned));
    list.forEach(w => notify(w.title, w.text, w.icon));
}

export function aiRows(usage) {
    const limits = planLimits(usage);
    return aiIds().map(k => {
        const list = limits[k] ?? [], days = usage?.[k]?.days;
        const most = re => Math.max(-1, ...list.filter(l => re.test(l.title)).map(l => l.used));
        const top = list.toSorted((a, b) => b.used - a.used)[0];
        if (!top && !days?.some(d => d.tokens))
            return null;
        const tokens = days ? `${short(days.at(-1).tokens)} tokens today` : null;
        const out = top?.resets ? outAt(k, top.title) : null;
        return {icon: k, title: PROVIDERS[k], used: top?.used, soon: out ? `Out by ${hhmm(out)}` : null,
            rest: list.filter(l => l !== top).map(l => `${l.title} ${Math.round(l.used)}%`).join(', '),
            value: top ? `${Math.round(top.used)}%` : short(days.at(-1).tokens),
            caption: top ? (/week$/i.test(top.title) ? 'week' : /5 hours$/i.test(top.title) ? '5 hours' : top.title.toLowerCase()) : 'today',
            rings: [most(/week$/i), most(/5 hours$/i)].filter(v => v >= 0).map(v => v / 100),
            windows: {'5h': most(/5 hours$/i), week: most(/week$/i)},
            tip: [PROVIDERS[k], ...list.map(l => `${l.title}: ${Math.round(l.used)}%`), tokens].filter(Boolean).join('\n')};
    }).filter(r => r !== null);
}
export function aiLive(usage, pins: string[] | null = null, show = 'most') {
    const rows = aiRows(usage).filter(r => r.used !== undefined || r.value !== '0').map(r => {
        const chosen = r.windows[show] ?? -1;
        return chosen >= 0 ? {...r, used: chosen, value: `${Math.round(chosen)}%`} : r;
    });
    const shown = pins ? rows.filter(r => pins.includes(r.icon)).slice(0, MAX_PINS)
        : rows.toSorted((a, b) => (b.used ?? -1) - (a.used ?? -1)).slice(0, 2);
    return rows.filter(r => shown.includes(r)).map(r => ({icon: r.icon, text: r.value,
        ...r.used === undefined ? {} : {progress: r.used / 100}}));
}
export {aiUsage, limitsPath};

const WINDOWS = {'5h': /5 hours$/i, week: /week$/i};
export function untilText(seconds) {
    const m = Math.max(1, Math.round(seconds / 60));
    return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor(m % 1440 / 60)} h`;
}
export function aiHome(usage, show = '5h', now = Date.now() / 1000) {
    const limits = planLimits(usage, now);
    return aiRows(usage).map(r => {
        const list = limits[r.icon] ?? [];
        const pick = list.find(l => WINDOWS[show]?.test(l.title)) ?? list.toSorted((a, b) => b.used - a.used)[0];
        if (!pick)
            return {icon: r.icon, title: r.title, value: r.value, sub: 'Tokens today'};
        const out = pick.resets ? outAt(r.icon, pick.title) : null;
        return {icon: r.icon, title: r.title, used: pick.used, value: `${Math.round(pick.used)}%`,
            sub: out ? `Out by ${hhmm(out)} at this pace` : pick.resets ? `Resets in ${untilText(pick.resets - now)}` : pick.title};
    }).toSorted((a, b) => (b.used ?? -1) - (a.used ?? -1)).slice(0, 3);
}

let lastCpu: {idle: number, total: number} | null = null;
export function readSystem() {
    const n = readText('/proc/stat').split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number);
    const now = {idle: n[3] + n[4], total: n.reduce((a, b) => a + b, 0)};
    const cpu = lastCpu && now.total > lastCpu.total
        ? 1 - (now.idle - lastCpu.idle) / (now.total - lastCpu.total) : 1 - now.idle / now.total;
    lastCpu = now;
    const info = readText('/proc/meminfo');
    const mem = k => Number(info.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))![1]) / 1048576;
    const total = mem('MemTotal'), used = total - mem('MemAvailable');
    const fs = Gio.File.new_for_path(GLib.get_home_dir()).query_filesystem_info('filesystem::*', null);
    const size = fs.get_attribute_uint64('filesystem::size') / 1e9, free = fs.get_attribute_uint64('filesystem::free') / 1e9;
    const bat = ['BAT0', 'BAT1'].map(b => `/sys/class/power_supply/${b}`).find(p => exists(p, 'capacity'));
    return {cpu: Math.max(0, Math.min(1, cpu)), memory: used / total, used, total, disk: 1 - free / size, free,
        battery: bat ? Number(readText(`${bat}/capacity`)) / 100 : null, charging: bat ? readText(`${bat}/status`).trim() : ''};
}
const notePath = GLib.build_filenamev([CONFIG_DIR, 'data', 'note.txt']);

export const CARDS: Record<string, (value?: any) => Promise<any>> = {
    async ai() {
        const usage = await aiUsage(360);
        const limits = planLimits(usage);
        const when = (t, f) => GLib.DateTime.new_from_unix_local(Math.floor(t)).format(f);
        const blocks = aiIds().filter(k => usage[k] || limits[k]?.length).map(k => {
            const {days, error} = usage[k] ?? {}, list = limits[k] ?? [];
            const saved = list[0]?.saved, notes: string[] = [];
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
        const [ss, ps] = await Promise.all([exec(['ss', '-ltnpH']),
            exec(['docker', 'ps', '--format', '{{json .}}'], {timeout: 5}).catch(() => '')]);
        const owners = listOwners(parseSockets(ss), ps.split('\n').filter(Boolean).map(l => JSON.parse(l)));
        const stop = o => o.pid ? async () => {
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
        const sections: any[] = [];
        for (const [tab, {title}] of Object.entries(KINDS)) {
            const mine = owners.filter(o => o.kind === tab);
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

    async media() {
        const m = shared.media;
        return {sections: [{title: 'Playing', empty: 'Nothing is playing. Start music in Spotify, a browser or another player.',
            rows: !m ? [] : m.list.map(p => ({title: p.meta.title, sub: [p.meta.artist, p.identity].filter(Boolean).join(', '),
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
        const s = readSystem();
        const pct = v => `${Math.round(v * 100)}%`;
        const rows = [
            {title: 'Processor', value: pct(s.cpu), bar: s.cpu},
            {title: 'Memory', value: pct(s.memory), sub: `${s.used.toFixed(1)} of ${s.total.toFixed(1)} GiB`, bar: s.memory},
            {title: 'Disk', value: pct(s.disk), sub: `${Math.round(s.free)} GB free`, bar: s.disk},
        ];
        if (s.battery !== null)
            rows.push({title: 'Battery', value: pct(s.battery), sub: s.charging, bar: s.battery});
        return {sections: [{rows}]};
    },
};
export async function glance(a: {type: string, value?: any}) {
    const d = await CARDS[a.type](a.value);
    const rows = (d.sections ?? []).flatMap(x => x.rows ?? []);
    const count = title => d.sections?.find(x => x.title === title)?.rows.length ?? 0;
    switch (a.type) {
    case 'ports':
        return rows.length ? `${rows.length} in use` : 'None';
    case 'docker':
        return `${count('Running')} running`;
    case 'git': {
        const n = count('Unsaved or unpushed work');
        return n ? `${n} with changes` : 'All clean';
    }
    case 'github': {
        const n = count('Waiting for your review');
        return n ? `${n} to review` : `${count('Your open pull requests')} open`;
    }
    case 'projects':
        return rows[0]?.title ?? 'None yet';
    case 'timer':
        return timer.id ? `${rows[0].title} left` : 'Start 25 min';
    case 'servers': {
        const down = rows.filter(r => r.value === 'DOWN').length;
        return !rows.length ? 'None added' : down ? `${down} down` : 'All up';
    }
    case 'note':
        return d.text.trim().split('\n')[0] || 'Empty';
    case 'system':
        return `CPU ${rows[0].value} · RAM ${rows[1].value}`;
    }
    return '';
}
export const REFRESH = {timer: 1, system: 2, servers: 60, media: 1};
