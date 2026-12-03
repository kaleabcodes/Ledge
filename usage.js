// Worker process: totals Claude Code and Codex token use per day from their local logs.
// Reads only token counts, dates and Codex's own limit figure; prints JSON.
// Nothing is sent anywhere. Usage: gjs -m usage.js <claude-projects-dir> <codex-sessions-dir>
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

const exists = dir => GLib.file_test(dir, GLib.FileTest.IS_DIR);
print(JSON.stringify({
    claude: exists(ARGV[0]) ? claude(ARGV[0]) : null,
    codex: exists(ARGV[1]) ? codex(ARGV[1]) : null,
}));
