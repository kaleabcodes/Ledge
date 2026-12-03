// Pure layout + Cairo drawing. One island on the screen edge that changes shape: closed,
// stretched into a short message, or grown into the panel. No GTK here: the tab (GTK3),
// the settings preview (GTK4) and the tests all use it.
import {paintIcon} from './icons.js';

const SHOULDER = 26; // the curve where the island meets the screen edge
const PEEK = 6;
// Depth from the edge, length along it, inner corner, outward shoulder.
const SIDE_SHAPES = {closed: [44, 116, 22, SHOULDER], hidden: [PEEK, 84, 6, 10], message: [226, 76, 30, SHOULDER]};
// On top everything lies down: shallow and wide.
const TOP_SHAPES = {closed: [40, 160, 20, 20], hidden: [PEEK, 110, 6, 10], message: [72, 280, 30, SHOULDER]};
const shapesFor = side => side === 'top' ? TOP_SHAPES : SIDE_SHAPES;
const MOST = 4, STEP = 54; // live items, and how far apart they are on the sides
// The closed island has room for two live items and grows for more.
function closedShape(side, items = 0) {
    const [depth, length, ...rest] = shapesFor(side).closed;
    return [depth, length + Math.max(0, items - 2) * (side === 'top' ? 84 : STEP), ...rest];
}
const SHADOW = 14;
export const W = 264; // room for a message
export const CY = 206; // centre of the island and of the window
export const H = 2 * CY;
export const DRAG_X = W - 27; // the circle while dragging
// Closest the centre may get to a corner, so the island (and a message on top) fits.
export const edgeMargin = side => closedShape(side, MOST)[1] / 2 + SHOULDER;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = t => Math.max(0, Math.min(1, t));

// Everything is computed for the right edge, in a W x H space. The left side is
// mirrored and the top is turned a quarter, so its window is H wide and W high.
export const windowSize = side => side === 'top' ? [H, W] : [W, H];
export const toWindow = (side, x, y) => side === 'top' ? [y, W - x] : side === 'left' ? [W - x, y] : [x, y];
// Where the circle is in the window while dragging.
export const hubSpot = side => toWindow(side, DRAG_X, CY);

// The island's shape: [depth, length, corner, shoulder].
function islandShape({side, live, hide = 0, message = 0, near = 0}) {
    const mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k));
    const shapes = shapesFor(side);
    const closed = mix(closedShape(side, live?.length), shapes.hidden, hide);
    closed[0] += 5 * near * (1 - hide);
    return mix(closed, shapes.message, message);
}

// Area that receives the mouse; everything else is click-through.
export function inputRect({side, live, hidden}) {
    const closed = closedShape(side, live?.length), w = hidden ? PEEK : closed[0], half = closed[1] / 2;
    return side === 'top' ? {x: CY - half, y: 0, width: 2 * half, height: w}
        : {x: side === 'left' ? 0 : W - w, y: CY - half, width: w, height: 2 * half};
}

// Soft greys: no pure black or pure white.
const DARK = {surface: 0.15, line: 1, ink: 0.91};
const LIGHT = {surface: 0.965, line: 0, ink: 0.2};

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

// A logo, with a progress ring of radius r around it when there is progress.
function liveIcon(cr, item, x, y, r, small, big, theme, alpha) {
    const ring = item.progress !== undefined;
    if (ring) {
        cr.setLineWidth(2.5);
        circle(cr, x, y, r);
        grey(cr, theme.ink, 0.2 * alpha);
        cr.stroke();
        cr.newSubPath();
        cr.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * clamp01(item.progress));
        grey(cr, theme.ink, alpha);
        cr.stroke();
    }
    paintIcon(cr, item.icon, x, y, ring ? small : big, [theme.ink, theme.ink, theme.ink], alpha);
}

// Live activity on top: icon and text side by side, centred on x, y.
function liveRow(cr, live, x, y, theme, alpha) {
    const ICON = 28, GAP = 6, BETWEEN = 14;
    const widths = live.map(item => ICON + GAP + text(cr, item.text, 12.5, true).xAdvance);
    let left = x - (widths.reduce((a, b) => a + b, 0) + BETWEEN * (live.length - 1)) / 2;
    live.forEach((item, i) => {
        liveIcon(cr, item, left + ICON / 2, y, 13, 14, 19, theme, alpha);
        text(cr, item.text, 12.5, true);
        grey(cr, theme.ink, alpha);
        cr.moveTo(left + ICON + GAP, y + 4.5);
        cr.showText(item.text);
        left += widths[i] + BETWEEN;
    });
}

// Moves the right-edge drawing space (W, CY) to `side`: centre is along that edge,
// edge is the x of the right edge.
function toEdge(cr, side, centre, edge = W) {
    if (side === 'top') {
        cr.translate(centre - CY, W);
        cr.rotate(-Math.PI / 2);
    } else if (side === 'left') {
        cr.translate(W, centre - CY);
        cr.scale(-1, 1);
    } else {
        cr.translate(edge - W, centre - CY);
    }
}

// The panel: the closed island (t 0, around `from`) grown to its full size (t 1, around
// `centre`). items: how many live items the closed one shows. Both are positions along the edge.
export const PANEL_SHOULDER = SHOULDER;
export function drawPanel(cr, {side, items, centre, from = centre, edge, depth, length, t, scale, light}) {
    cr.save();
    cr.setOperator(0); // CLEAR
    cr.paint();
    cr.setOperator(2); // OVER
    const shape = closedShape(side, items).map((v, i) => lerp(v * scale, [depth, length, 30, SHOULDER][i], t));
    surface(cr, light ? LIGHT : DARK, 1, g => {
        cr.save();
        toEdge(cr, side, lerp(from, centre, t), edge);
        islandPath(cr, shape, g);
        cr.restore();
    });
    cr.restore();
}

// Small picture of the panel for the settings window: info cards are tabs, quick actions
// are in the bottom row. On the sides it hangs a bit lower, so its curves show.
const PREVIEW_W = 330, PREVIEW_H = 178;
const previewTop = side => side === 'top' ? 0 : 40;
export const previewHeight = side => PREVIEW_H + (side === 'top' ? 28 : 2 * previewTop(side));
function previewSpots({width, side, clipboard}, actions) {
    const left = (side === 'left' ? 0 : side === 'right' ? width - PREVIEW_W : (width - PREVIEW_W) / 2) + 14, inner = PREVIEW_W - 28;
    const tabs = [...actions.filter(a => a.card), ...clipboard ? [{name: 'Clipboard', icon: 'history'}] : []];
    const quick = actions.filter(a => !a.card);
    const tabW = Math.min(48, (inner - 66) / Math.max(1, tabs.length)), quickW = Math.min(90, inner / Math.max(1, quick.length));
    const tab = i => ({x: left + i * tabW, y: 6, w: tabW, h: 36}), low = i => ({x: left + i * quickW, y: PREVIEW_H - 32, w: quickW, h: 24});
    return {left, inner, tabs, tab, quick, low, items: actions.map(a => a.card ? tab(tabs.indexOf(a)) : low(quick.indexOf(a)))};
}
export function hitPreview(x, y, s, actions) {
    y -= previewTop(s.side);
    const i = previewSpots(s, actions).items.findIndex(p => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h);
    return i < 0 ? null : i;
}
export function drawPanelPreview(cr, s, actions) {
    const {width, side, light, hovered} = s;
    const theme = light ? LIGHT : DARK, ink = [theme.ink, theme.ink, theme.ink];
    const {left, inner, tabs, tab, quick, low, items} = previewSpots(s, actions);
    const [depth, length] = side === 'top' ? [PREVIEW_H, PREVIEW_W] : [PREVIEW_W, PREVIEW_H];
    drawPanel(cr, {side, centre: side === 'top' ? width / 2 : previewTop(side) + PREVIEW_H / 2, edge: width, depth, length, t: 1, scale: 1, light});
    cr.translate(0, previewTop(side));
    const bar = (x, y, w, h, alpha) => {
        roundRect(cr, x, y, w, h, h / 2);
        grey(cr, theme.ink, alpha);
        cr.fill();
    };
    const over = items[hovered];
    if (over) {
        roundRect(cr, over.x, over.y, over.w, over.h, 8);
        grey(cr, theme.ink, 0.1);
        cr.fill();
    }
    tabs.forEach((a, i) => {
        const t = tab(i), name = fit(cr, a.name, 9, false, t.w - 4), wide = text(cr, name, 9, false).xAdvance;
        paintIcon(cr, a.icon, t.x + t.w / 2, t.y + 11, 14, ink, i ? 0.62 : 1);
        text(cr, name, 9, false);
        grey(cr, theme.ink, i ? 0.62 : 1);
        cr.moveTo(t.x + (t.w - wide) / 2, t.y + 30);
        cr.showText(name);
    });
    if (tabs.length)
        bar(tab(0).x + 8, 42, tab(0).w - 16, 2, 1);
    ['search', 'settings', 'x'].forEach((icon, i) => paintIcon(cr, icon, left + inner - 52 + i * 21, 18, 13, ink, 0.62));
    const ai = tabs[0]?.type === 'ai', rows = quick.length ? 3 : 4;
    for (let i = 0; i < rows; i++) {
        const y = 58 + i * 29;
        if (ai && ['claude', 'codex', 'antigravity'][i])
            paintIcon(cr, ['claude', 'codex', 'antigravity'][i], left + 8, y + 2, 13, ink, 1);
        bar(left + (ai ? 22 : 2), y, [58, 44, 70, 50][i], 5, 0.3);
        bar(left + inner - 26, y, 24, 5, 0.3);
        if (ai) {
            bar(left + 2, y + 14, inner - 4, 4, 0.12);
            bar(left + 2, y + 14, (inner - 4) * [0.8, 0.6, 0.25, 0.4][i], 4, 1);
        }
    }
    quick.forEach((a, i) => {
        const q = low(i), name = fit(cr, a.name, 10, false, q.w - 26);
        paintIcon(cr, a.icon, q.x + 11, q.y + 12, 12, ink, 1);
        text(cr, name, 10, false);
        grey(cr, theme.ink, 1);
        cr.moveTo(q.x + 21, q.y + 15.5);
        cr.showText(name);
    });
}

// s: {side, hide, near, dragging, light, live, message, note}
// live: up to four {icon, text, progress}, shown while closed. note: {icon, title, text}, with
// message 0..1 = how far the island has stretched to show it.
export function draw(cr, s) {
    cr.setOperator(0); // CLEAR
    cr.paint();
    cr.setOperator(2); // OVER
    const theme = s.light ? LIGHT : DARK;
    const left = s.side === 'left', onTop = s.side === 'top';
    const at = (x, y) => toWindow(s.side, x, y);
    const shape = islandShape(s), ink = [theme.ink, theme.ink, theme.ink];

    if (s.dragging) {
        const hub = hubSpot(s.side);
        surface(cr, theme, 1, g => circle(cr, ...hub, 27 + g));
        paintIcon(cr, s.live?.[0].icon ?? 'zap', ...hub, 23, ink);
        return;
    }

    surface(cr, theme, 1, g => {
        cr.save();
        toEdge(cr, s.side, CY);
        islandPath(cr, shape, g);
        cr.restore();
    });

    const message = s.message ?? 0;
    const idle = (1 - (s.hide ?? 0)) * clamp01(1 - message * 3);
    if (idle > 0) {
        const [x, cy] = at(W - shape[0] / 2, CY);
        if (s.live && onTop) {
            liveRow(cr, s.live, x, cy, theme, idle);
        } else if (s.live) {
            s.live.forEach((item, i) => {
                const one = s.live.length === 1, rr = one ? 17 : 14;
                const y = one ? CY - 14 : CY - 12 + (i - (s.live.length - 1) / 2) * STEP;
                liveIcon(cr, item, x, y, rr, one ? 18 : 14, one ? 22 : 18, theme, idle);
                const str = fit(cr, item.text, 12, true, SIDE_SHAPES.closed[0] - 6);
                const e = text(cr, str, 12, true);
                grey(cr, theme.ink, idle);
                cr.moveTo(x - e.xAdvance / 2, y + (one ? 40 : 28));
                cr.showText(str);
            });
        } else {
            paintIcon(cr, 'zap', x, cy, 23, ink, idle);
        }
    }
    const said = clamp01(message * 2 - 1);
    if (said > 0 && s.note) {
        // Left end and middle line of the stretched island.
        const x = onTop ? CY - shape[1] / 2 : left ? 0 : W - shape[0], mid = onTop ? shape[0] / 2 : CY;
        const room = (onTop ? TOP_SHAPES.message[1] : SIDE_SHAPES.message[0]) - 60 - 18;
        paintIcon(cr, s.note.icon, x + 34, mid, 24, ink, said);
        const title = fit(cr, s.note.title, 14, true, room);
        text(cr, title, 14, true);
        grey(cr, theme.ink, said);
        cr.moveTo(x + 60, s.note.text ? mid - 3 : mid + 5);
        cr.showText(title);
        if (s.note.text) {
            const body = fit(cr, s.note.text, 12.5, false, room);
            text(cr, body, 12.5, false);
            grey(cr, theme.ink, 0.65 * said);
            cr.moveTo(x + 60, mid + 15);
            cr.showText(body);
        }
    }
}
