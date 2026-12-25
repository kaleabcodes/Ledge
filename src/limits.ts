import GLib from 'gi://GLib';

export type CodexReading = {time: number, used: number, resets: number | null};

export function codexReading(d, since: number, into: Record<number, CodexReading>) {
    const p = d?.payload, time = Date.parse(d?.timestamp);
    const limits = p?.rate_limits;
    if (p?.type !== 'token_count' || !limits || (limits.limit_id ?? 'codex') !== 'codex' || !(time >= since))
        return false;
    let changed = false;
    for (const window of [limits.primary, limits.secondary]) {
        const minutes = window?.window_minutes;
        if ((minutes === 300 || minutes === 10080) && Number.isFinite(window.used_percent) && time > (into[minutes]?.time ?? 0)) {
            into[minutes] = {time, used: window.used_percent, resets: window.resets_at ?? null};
            changed = true;
        }
    }
    return changed;
}

export const accountHash = (id: string) => id ? GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, id, -1)!.slice(0, 16) : '';
