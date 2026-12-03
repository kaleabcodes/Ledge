// QUICK_ACCESS_CONFIG_DIR=<empty dir> gjs -m tests/cards.js
// Loads every card for real (read-only) and prints only its shape, not its content.
import GLib from 'gi://GLib';
import {CARDS, planLimits, startTimer, stopTimer, timerLive} from '../cards.js';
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
