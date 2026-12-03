// Pure layout + Cairo drawing. One black island on the screen edge that changes
// shape: closed, stretched into a short message, or grown into the dial. No GTK here: the tab (GTK3),
// the settings preview (GTK4) and the tests all use it.
import {paintIcon} from './icons.js';

const SHOULDER = 26; // the curve where the island meets the screen edge
const TAB_W = 44, TAB_H = 116, PEEK_W = 6;
// Width, height, inner corner, outward shoulder at the screen edge.
const CLOSED = [TAB_W, TAB_H, 22, SHOULDER], HIDDEN = [PEEK_W, 84, 6, 10], MESSAGE = [226, 76, 30, SHOULDER];
const HUB_X = 27, HUB_R = 20; // the X
const BAND = 30; // from an icon's centre to the dial's rim
const PICK_R = 22; // highlight behind the hovered icon
const SHADOW = 14, LABEL = 150;
// Distance from the screen edge to the icons; more icons need a bigger dial.
const radius = count => count <= 4 ? 84 : count === 5 ? 94 : 108;
export const dialRadius = count => radius(count) + BAND;
export const W = dialRadius(6) + LABEL;
export const CY = dialRadius(6) + SHOULDER + SHADOW; // centre of the dial and of the window
export const H = 2 * CY;
export const DRAG_X = W - HUB_X;
// Closest the centre may get to the top or bottom so the whole dial fits.
export const edgeMargin = count => dialRadius(count) + SHOULDER;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = t => Math.max(0, Math.min(1, t));

// Everything is computed for the right edge; the left side is mirrored.
const spot = (i, count, r, turn = 0) => {
    const a = Math.PI * (i + 0.5) / count + turn; // 0 = up, PI = down
    return {x: W - r * Math.sin(a), y: CY - r * Math.cos(a)};
};

export function layout({open, hide = 0, message = 0, near = 0, count}) {
    const t = clamp01((open - 0.3) / 0.7);
    const R = dialRadius(count);
    const mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k));
    const closed = mix(CLOSED, HIDDEN, hide);
    closed[0] += 5 * near * (1 - hide);
    return {
        shape: mix(mix(closed, MESSAGE, message), [R, 2 * R, R, SHOULDER], open),
        items: Array.from({length: count}, (_, i) =>
            ({t, ...spot(i, count, Math.max(0, lerp(TAB_H / 2, dialRadius(count), open) - BAND), 0.35 * (1 - t))})),
    };
}

// What is under the pointer (window coordinates)? An icon owns its whole slice.
export function hit(px, py, s) {
    const dx = s.side === 'left' ? px : W - px, dy = py - CY;
    if (s.open <= 0.6)
        return dx >= 0 && dx <= TAB_W && Math.abs(dy) <= TAB_H / 2 ? 'main' : null;
    const d = Math.hypot(dx, dy);
    if (d <= HUB_X + HUB_R + 4)
        return 'main';
    if (dx < 0 || d > dialRadius(s.count) || !s.count)
        return null;
    return Math.min(s.count - 1, Math.floor(Math.atan2(dx, -dy) / Math.PI * s.count));
}

// Area that receives the mouse; everything else is click-through.
export function inputRect({side, expanded, hidden, count}) {
    const w = expanded ? dialRadius(count) : hidden ? PEEK_W : TAB_W;
    const half = expanded ? w : TAB_H / 2;
    return {x: side === 'left' ? 0 : W - w, y: CY - half, width: w, height: 2 * half};
}

// Soft greys: no pure black or pure white.
const DARK = {surface: 0.15, line: 1, hub: 0.25, ink: 0.91, pick: 0.91, pickInk: 0.15};
const LIGHT = {surface: 0.965, line: 0, hub: 0.88, ink: 0.2, pick: 0.22, pickInk: 0.965};

const grey = (cr, v, a) => cr.setSourceRGBA(v, v, v, a);
const circle = (cr, x, y, r) => { cr.newSubPath(); cr.arc(x, y, r, 0, 2 * Math.PI); };

// Soft shadow, surface and hairline around a path. `path(grow)` draws it.
function surface(cr, theme, alpha, path) {
    for (let g = SHADOW - 2; g > 0; g -= 2) {
        path(g);
        grey(cr, 0, 0.022 * alpha);
        cr.fill();
    }
    path(0);
    grey(cr, theme.surface, alpha);
    cr.fill();
    path(-0.5);
    grey(cr, theme.line, 0.1 * alpha);
    cr.setLineWidth(1);
    cr.stroke();
}

function roundRect(cr, x, y, w, h, r) {
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}

// The island, attached to the right edge; g makes it bigger all round.
// It flows out of the edge: an outward curve (radius sh) meets each inner corner
// smoothly, even when the corner is so big that the island is a half circle.
function islandPath(cr, [w, h, r, sh], g) {
    const top = CY - h / 2 - g;
    r = Math.max(0.1, Math.min(r + g, w + g, h / 2 + g));
    sh = Math.max(0.1, sh - g / 2);
    const cx = W - w - g + r, cy = top + r; // inner corner
    const fx = W - sh; // outward curve
    const touching = fx < cx;
    const fy = touching ? cy - Math.sqrt((r + sh) ** 2 - (cx - fx) ** 2) : top - sh;
    const a = touching ? Math.atan2(cy - fy, cx - fx) : Math.PI / 2;
    const flip = y => 2 * CY - y;
    cr.newPath();
    cr.moveTo(W + 2, fy);
    cr.arc(fx, fy, sh, 0, a);
    cr.arcNegative(cx, cy, r, a - Math.PI, -Math.PI);
    cr.arcNegative(cx, flip(cy), r, Math.PI, Math.PI - a);
    cr.arc(fx, flip(fy), sh, -a, 0);
    cr.lineTo(W + 2, flip(fy));
    cr.closePath();
}

// Shortens str until it fits.
function fit(cr, str, size, bold, max) {
    let s = str;
    while (s.length > 1 && text(cr, s, size, bold).xAdvance > max)
        s = `${s.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
    return s;
}

function text(cr, str, size, bold) {
    cr.selectFontFace('Ubuntu Sans', 0, bold ? 1 : 0);
    cr.setFontSize(size);
    return cr.textExtents(str);
}

// s: {side, open, hide, near, dragging, hovered, glide, light, live, message, note}
// live: up to two {icon, text, progress}, shown while closed. note: {icon, title, text}, with
// message 0..1 = how far the island has stretched to show it.
// glide: position of the highlight between icons (may be fractional).
export function draw(cr, s, actions) {
    cr.setOperator(0); // CLEAR
    cr.paint();
    cr.setOperator(2); // OVER
    const theme = s.light ? LIGHT : DARK;
    const left = s.side === 'left';
    const mx = x => left ? W - x : x;
    const count = actions.length;
    const l = layout({...s, count});
    const ink = v => [v, v, v];

    if (s.dragging) {
        surface(cr, theme, 1, g => circle(cr, mx(DRAG_X), CY, 27 + g));
        paintIcon(cr, s.live?.[0].icon ?? 'zap', mx(DRAG_X), CY, 23, ink(theme.ink));
        return;
    }

    surface(cr, theme, 1, g => {
        cr.save();
        if (left) {
            cr.translate(W, 0);
            cr.scale(-1, 1);
        }
        islandPath(cr, l.shape, g);
        cr.restore();
    });

    const message = s.message ?? 0, notOpen = clamp01(1 - s.open * 3);
    const idle = notOpen * (1 - (s.hide ?? 0)) * clamp01(1 - message * 3);
    if (idle > 0) {
        const x = mx(W - l.shape[0] / 2);
        if (s.live) {
            s.live.forEach((item, i) => {
                const one = s.live.length === 1, rr = one ? 17 : 14;
                const y = one ? CY - 14 : CY - 39 + i * 54;
                const ring = item.progress !== undefined;
                if (ring) {
                    cr.setLineWidth(2.5);
                    circle(cr, x, y, rr);
                    grey(cr, theme.ink, 0.2 * idle);
                    cr.stroke();
                    cr.newSubPath();
                    cr.arc(x, y, rr, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * clamp01(item.progress));
                    grey(cr, theme.ink, idle);
                    cr.stroke();
                }
                paintIcon(cr, item.icon, x, y, ring ? (one ? 18 : 14) : one ? 22 : 18, ink(theme.ink), idle);
                const str = fit(cr, item.text, 12, true, TAB_W - 6);
                const e = text(cr, str, 12, true);
                grey(cr, theme.ink, idle);
                cr.moveTo(x - e.xAdvance / 2, y + (one ? 40 : 28));
                cr.showText(str);
            });
        } else {
            paintIcon(cr, 'zap', x, CY, 23, ink(theme.ink), idle);
        }
    }
    const said = notOpen * clamp01(message * 2 - 1);
    if (said > 0 && s.note) {
        const x = left ? 0 : W - l.shape[0], room = MESSAGE[0] - 60 - 18;
        paintIcon(cr, s.note.icon, x + 34, CY, 24, ink(theme.ink), said);
        const title = fit(cr, s.note.title, 14, true, room);
        text(cr, title, 14, true);
        grey(cr, theme.ink, said);
        cr.moveTo(x + 60, s.note.text ? CY - 3 : CY + 5);
        cr.showText(title);
        if (s.note.text) {
            const body = fit(cr, s.note.text, 12.5, false, room);
            text(cr, body, 12.5, false);
            grey(cr, theme.ink, 0.65 * said);
            cr.moveTo(x + 60, CY + 15);
            cr.showText(body);
        }
    }
    if (s.open <= 0)
        return;
    const alpha = clamp01(s.open * 2.5);

    // Highlight, label, icons.
    const picked = typeof s.hovered === 'number' && s.hovered < count && s.open > 0.6;
    if (picked) {
        const p = spot(s.glide ?? s.hovered, count, radius(count));
        circle(cr, mx(p.x), p.y, PICK_R);
        grey(cr, theme.pick, 1);
        cr.fill();
    }
    l.items.forEach((c, i) => {
        const on = picked && Math.abs((s.glide ?? s.hovered) - i) < 0.5;
        paintIcon(cr, actions[i].icon, mx(c.x), c.y, 21, ink(on ? theme.pickInk : theme.ink), c.t);
    });
    if (picked) {
        const full = actions[s.hovered].name;
        const name = full.length > 16 ? `${full.slice(0, 15).trimEnd()}…` : full;
        const e = text(cr, name, 13, true), p = spot(s.hovered, count, radius(count));
        const w = e.xAdvance + 22, h = 28;
        // Just outside the rim, level with the icon.
        const rim = Math.sqrt(Math.max(0, dialRadius(count) ** 2 - (p.y - CY) ** 2)) + 10;
        const x = left ? rim : W - rim - w;
        surface(cr, theme, 1, g => roundRect(cr, x - g / 2, p.y - h / 2 - g / 2, w + g, h + g, 9 + Math.max(0, g / 2)));
        text(cr, name, 13, true);
        grey(cr, theme.ink, 1);
        cr.moveTo(x + 11, p.y + 4.5);
        cr.showText(name);
    }

    const onHub = s.hovered === 'main';
    circle(cr, mx(DRAG_X), CY, HUB_R);
    grey(cr, onHub ? theme.pick : theme.hub, alpha);
    cr.fill();
    paintIcon(cr, 'x', mx(DRAG_X), CY, 18, ink(onHub ? theme.pickInk : theme.ink), alpha);
}
