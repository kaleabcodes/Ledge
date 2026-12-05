// Pure layout + Cairo drawing. One island on the screen edge that changes shape: closed,
// stretched into a short message, or grown into the panel.
import Cairo from 'cairo';
import {paintIcon} from './icons.js';

const SHOULDER = 26; // the curve where the island meets the screen edge
const PEEK = 6;
// Depth from the edge, length along it, inner corner, outward shoulder.
const SIDE_SHAPES = {closed: [44, 116, 22, SHOULDER], hidden: [PEEK, 84, 6, 10], message: [246, 76, 30, SHOULDER]};
// On top everything lies down: shallow and wide.
const TOP_SHAPES = {closed: [40, 160, 20, 20], hidden: [PEEK, 110, 6, 10], message: [72, 280, 30, SHOULDER]};
const shapesFor = side => side === 'top' ? TOP_SHAPES : SIDE_SHAPES;
const MOST = 4, STEP = 54; // live items, and how far apart they are on the sides
// The closed island grows to fit its live items, with PAD free at both ends.
// On the sides each item is a ring with its figure below (46 high), with PAD above and below.
const PAD = 24;
// live: the items, or only how many (then each is as wide as the widest can be).
function closedShape(side, live = []) {
    const [depth, length, ...rest] = shapesFor(side).closed;
    const items = typeof live === 'number' ? Array(live).fill({text: '100%'}) : live ?? [];
    if (side === 'top')
        return [depth, items.length ? Math.max(length, rowWidth(items) + 2 * PAD) : length, ...rest];
    return [depth, items.length > 1 ? Math.max(length, (items.length - 1) * STEP + 46 + 2 * PAD) : length, ...rest];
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
    const closed = mix(closedShape(side, live), shapes.hidden, hide);
    closed[0] += 5 * near * (1 - hide);
    return mix(closed, shapes.message, message);
}

// Area that receives the mouse; everything else is click-through.
export function inputRect({side, live, hidden}) {
    const closed = closedShape(side, live), w = hidden ? PEEK : closed[0], half = closed[1] / 2;
    return side === 'top' ? {x: CY - half, y: 0, width: 2 * half, height: w}
        : {x: side === 'left' ? 0 : W - w, y: CY - half, width: w, height: 2 * half};
}

// Which live item is at x, y (window space at 1x), or -1.
export function liveItemAt({side, live}, x, y) {
    if (!live?.length)
        return -1;
    if (side === 'top') {
        let left = CY - rowWidth(live) / 2;
        const widths = itemWidths(measure, live);
        for (let i = 0; i < live.length; i++) {
            if (x >= left - BETWEEN / 2 && x <= left + widths[i] + BETWEEN / 2)
                return i;
            left += widths[i] + BETWEEN;
        }
        return -1;
    }
    const i = Math.round((y - CY + 9) / STEP + (live.length - 1) / 2);
    return i >= 0 && i < live.length ? i : -1;
}

// Soft greys: no pure black or pure white.
const DARK = {surface: 0.15, line: 1, ink: 0.91};
const LIGHT = {surface: 0.965, line: 0, ink: 0.2};

const grey = (cr, v, a) => cr.setSourceRGBA(v, v, v, a);

// A colour theme replaces the greys: fill is one colour or two (a gradient, at angle degrees),
// and ink is chosen to stay readable on it. Null = the soft greys.
let custom = null;
export function setTheme(t) {
    custom = t ? {line: 1, ...t} : null;
}
const themeFor = light => custom ?? (light ? LIGHT : DARK);
export const currentTheme = () => custom;
const circle = (cr, x, y, r) => { cr.newSubPath(); cr.arc(x, y, r, 0, 2 * Math.PI); };

// Soft shadow, surface and hairline around a path. `path(grow)` draws it.
function surface(cr, theme, alpha, path) {
    for (let g = SHADOW - 2; g > 0; g -= 2) {
        path(g);
        grey(cr, 0, 0.022 * alpha);
        cr.fill();
    }
    path(0);
    if (theme.fill) {
        const [x1, y1, x2, y2] = cr.fillExtents(), cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
        const a = (theme.angle ?? 0) * Math.PI / 180, half = (Math.abs(Math.cos(a)) * (x2 - x1) + Math.abs(Math.sin(a)) * (y2 - y1)) / 2;
        const pat = new Cairo.LinearGradient(cx - Math.cos(a) * half, cy - Math.sin(a) * half, cx + Math.cos(a) * half, cy + Math.sin(a) * half);
        theme.fill.forEach((c, i) => pat.addColorStopRGBA(theme.fill.length > 1 ? i / (theme.fill.length - 1) : 0, ...c, alpha));
        cr.setSource(pat);
    } else {
        grey(cr, theme.surface, alpha);
    }
    cr.fill();
    path(-0.5);
    grey(cr, theme.line, 0.1 * alpha);
    cr.setLineWidth(1);
    cr.stroke();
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
// Album covers, by path. A cover that cannot be read draws nothing.
const covers = new Map();
function coverSurface(path) {
    if (!covers.has(path)) {
        try {
            covers.set(path, Cairo.ImageSurface.createFromPNG(path));
        } catch {
            covers.set(path, null);
        }
        if (covers.size > 20)
            covers.delete(covers.keys().next().value);
    }
    return covers.get(path);
}
// Draws a cover filling the square of side `size` around x, y, cut to a circle (round) or
// a rounded square. False when there is no cover to draw.
export function drawCover(cr, path, x, y, size, round, alpha) {
    const img = path && coverSurface(path);
    if (!img)
        return false;
    cr.save();
    if (round)
        circle(cr, x, y, size / 2);
    else
        roundRect(cr, x - size / 2, y - size / 2, size, size, size / 5);
    cr.clip();
    const k = size / Math.min(img.getWidth(), img.getHeight());
    cr.translate(x - img.getWidth() * k / 2, y - img.getHeight() * k / 2);
    cr.scale(k, k);
    cr.setSourceSurface(img, 0, 0);
    cr.paintWithAlpha(alpha);
    cr.restore();
    return true;
}

function roundRect(cr, x, y, w, h, r) {
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}

// item.cover: the album cover, shown inside the ring instead of the icon.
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
    if (!drawCover(cr, item.cover, x, y, 2 * r - 6, true, alpha))
        paintIcon(cr, item.icon, x, y, ring ? small : big, [theme.ink, theme.ink, theme.ink], alpha);
}

// Live activity on top: icon and text side by side, centred on x, y.
const ICON = 28, GAP = 6, BETWEEN = 14;
const measure = new Cairo.Context(new Cairo.ImageSurface(Cairo.Format.ARGB32, 1, 1));
const itemWidths = (cr, live) => live.map(item => ICON + GAP + text(cr, item.text, 12.5, true).xAdvance);
function rowWidth(live) {
    return itemWidths(measure, live).reduce((a, b) => a + b, 0) + BETWEEN * (live.length - 1);
}
function liveRow(cr, live, x, y, theme, alpha) {
    const widths = itemWidths(cr, live);
    let left = x - rowWidth(live) / 2;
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
// `centre`). items: the live items the closed one shows. Both are positions along the edge.
export const PANEL_SHOULDER = SHOULDER;
export function drawPanel(cr, {side, items, centre, from = centre, edge, depth, length, t, scale, light}) {
    cr.save();
    cr.setOperator(0); // CLEAR
    cr.paint();
    cr.setOperator(2); // OVER
    const shape = closedShape(side, items).map((v, i) => lerp(v * scale, [depth, length, 30, SHOULDER][i], t));
    surface(cr, themeFor(light), 1, g => {
        cr.save();
        toEdge(cr, side, lerp(from, centre, t), edge);
        islandPath(cr, shape, g);
        cr.restore();
    });
    cr.restore();
}

// s: {side, hide, near, dragging, light, live, message, note}. note.cover: a picture instead of its icon.
// live: up to four {icon, text, progress}, shown while closed. note: {icon, title, text}, with
// message 0..1 = how far the island has stretched to show it.
export function draw(cr, s) {
    cr.setOperator(0); // CLEAR
    cr.paint();
    cr.setOperator(2); // OVER
    const theme = themeFor(s.light);
    const left = s.side === 'left', onTop = s.side === 'top';
    const at = (x, y) => toWindow(s.side, x, y);
    const shape = islandShape(s), ink = [theme.ink, theme.ink, theme.ink];

    if (s.dragging) {
        const hub = hubSpot(s.side);
        surface(cr, theme, 1, g => circle(cr, ...hub, 27 + g));
        // The Ledge mark from the launcher icon: an island out of an edge, with its live dot.
        cr.save();
        cr.translate(...hub);
        cr.scale(0.6, 0.6);
        cr.translate(-97, -64);
        cr.moveTo(120, 36);
        cr.arc(112, 36, 8, 0, Math.PI / 2);
        cr.lineTo(94, 44);
        cr.arcNegative(94, 64, 20, -Math.PI / 2, Math.PI / 2);
        cr.lineTo(112, 84);
        cr.arc(112, 92, 8, -Math.PI / 2, 0);
        cr.closePath();
        grey(cr, theme.ink, 1);
        cr.fill();
        cr.arc(97, 64, 7.5, 0, 2 * Math.PI);
        if (theme.fill)
            cr.setSourceRGBA(...theme.fill[0], 1);
        else
            grey(cr, theme.surface, 1);
        cr.fill();
        cr.restore();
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
                // One or many, each looks the same; the figure hangs below the ring.
                const y = CY - 9 + (i - (s.live.length - 1) / 2) * STEP;
                liveIcon(cr, item, x, y, 14, 14, 18, theme, idle);
                const str = fit(cr, item.text, 12, true, SIDE_SHAPES.closed[0] - 6);
                const e = text(cr, str, 12, true);
                grey(cr, theme.ink, idle);
                cr.moveTo(x - e.xAdvance / 2, y + 28);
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
        if (!drawCover(cr, s.note.cover, x + 34, mid, 34, false, said))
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
