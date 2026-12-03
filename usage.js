// Worker process: totals token use per day from the local logs of Claude Code, Codex, OpenCode and Copilot.
// Reads only token counts, dates and Codex's own limit figure; prints JSON.
// Nothing is sent anywhere. Usage: gjs -m usage.js '{"claude": <projects dir>, "codex": <sessions dir>,
// "opencode": <database>, "copilot": <database>}'; leave one out to skip it.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const DAYS = 7;
const now = GLib.DateTime.new_now_local();
const midnight = GLib.DateTime.new_local(now.get_year(), now.get_month(), now.get_day_of_month(), 0, 0, 0);
// Start of each day, oldest first; the last one is today.
const starts = Array.from({length: DAYS}, (_, i) => midnight.add_days(i + 1 - DAYS));
const ms = starts.map(d => d.to_unix() * 1000);

// Calls use(parsedLine) for every recent log line containing `needle`.
function scan(dir, needle, use, args = []) {
    const find = Gio.Subprocess.new(['find', dir, '-name', '*.jsonl', '-newermt', `@${ms[0] / 1000}`,
        '-exec', 'grep', '-a', ...args, '-F', needle, '{}', '+'],
    Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    const input = new Gio.DataInputStream({base_stream: find.get_stdout_pipe(), buffer_size: 1 << 20});
    for (;;) {
        const [bytes] = input.read_line(null);
        if (bytes === null)
            return;
        try {
            const line = new TextDecoder().decode(bytes);
            const start = line.indexOf('{');
            use(JSON.parse(line.slice(start)), line.slice(0, start)); // text before { is the file name
        } catch {
            // a line still being written
        }
    }
}

function perDay(entries) {
    const days = starts.map(d => ({day: d.format('%a'), tokens: 0}));
    for (const m of entries)
        days[ms.findLastIndex(s => m.time >= s)].tokens += m.tokens;
    return days;
}

function claude(dir) {
    // One reply is logged several times, and resumed sessions copy it: keep one per id.
    const messages = new Map();
    scan(dir, '"usage":{', d => {
        const u = d.message?.usage, time = Date.parse(d.timestamp);
        if (d.type !== 'assistant' || !u || !(time >= ms[0]) || d.message.model === '<synthetic>')
            return;
        const out = u.output_tokens ?? 0;
        if ((messages.get(d.message.id)?.out ?? -1) < out)
            messages.set(d.message.id, {time, out, tokens: out + (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)});
    }, ['-h']);
    return {days: perDay(messages.values())};
}

function codex(dir) {
    const entries = new Map(), previous = new Map();
    let limit = null;
    scan(dir, '"token_count"', (d, file) => {
        const p = d.payload, time = Date.parse(d.timestamp);
        if (p?.type !== 'token_count')
            return;
        const week = [p.rate_limits?.primary, p.rate_limits?.secondary].find(w => w?.window_minutes === 10080);
        if (week && time > (limit?.time ?? 0))
            limit = {time, used: week.used_percent, resets: week.resets_at};
        const u = p.info?.last_token_usage, total = p.info?.total_token_usage?.total_tokens;
        // The same count is repeated when nothing new was used.
        if (!u || previous.get(file) === total)
            return;
        previous.set(file, total);
        if (time >= ms[0]) // forked sessions copy old lines: same time and total
            entries.set(`${time} ${total}`, {time, tokens: u.input_tokens - (u.cached_input_tokens ?? 0) + u.output_tokens});
    }, ['-H']);
    return {days: perDay(entries.values()), limit};
}

// Token counts from a database, opened read-only. The query gives [time in ms, tokens].
function database(path, query) {
    const code = 'import json,sqlite3,sys,urllib.parse as u\n' +
        'c=sqlite3.connect("file:"+u.quote(sys.argv[1])+"?mode=ro",uri=True)\n' +
        'print(json.dumps(c.execute(sys.argv[2],(int(sys.argv[3]),)).fetchall()))';
    const p = Gio.Subprocess.new(['python3', '-I', '-c', code, path, query, `${ms[0]}`],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    const [, out] = p.communicate_utf8(null, null);
    return {days: perDay(JSON.parse(out).filter(([time]) => time >= ms[0]).map(([time, tokens]) => ({time, tokens: tokens ?? 0})))};
}
const opencode = path => database(path, `select time_created, coalesce(json_extract(data, '$.tokens.input'), 0)
    + coalesce(json_extract(data, '$.tokens.output'), 0) + coalesce(json_extract(data, '$.tokens.reasoning'), 0)
    from session_message where type = 'assistant' and time_created >= ?`);
const copilot = path => database(path, `select cast(strftime('%s', created_at) as integer) * 1000, coalesce(input_tokens, 0)
    - coalesce(cache_read_tokens, 0) + coalesce(output_tokens, 0)
    from assistant_usage_events where cast(strftime('%s', created_at) as integer) * 1000 >= ?`);

const out = {};
for (const [name, read] of Object.entries({claude, codex, opencode, copilot})) {
    const path = JSON.parse(ARGV[0])[name];
    if (!path || !GLib.file_test(path, GLib.FileTest.EXISTS))
        continue;
    try {
        out[name] = read(path);
    } catch (e) {
        printerr(`${name}: ${e.message}`); // a version that stores it differently
    }
}
print(JSON.stringify(out));
