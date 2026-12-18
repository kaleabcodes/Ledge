import Cairo from 'cairo';
import {paintIcon} from './icons.js';

const SHOULDER = 26;
const PEEK = 6;
const SIDE_SHAPES = {closed: [44, 116, 22, SHOULDER], hidden: [PEEK, 84, 6, 10], message: [246, 76, 30, SHOULDER]};
const TOP_SHAPES = {closed: [40, 160, 20, 20], hidden: [PEEK, 110, 6, 10], message: [72, 280, 30, SHOULDER]};
const shapesFor = side => side === 'top' ? TOP_SHAPES : SIDE_SHAPES;
const MOST = 4, STEP = 54;
const PAD = 24;
function closedShape(side, live: any[] | number = []) {
    const [depth, length, ...rest] = shapesFor(side).closed;
    const items = typeof live === 'number' ? Array(live).fill({text: '100%'}) : live ?? [];
    if (side === 'top')
        return [depth, items.length ? Math.max(length, rowWidth(items) + 2 * PAD) : length, ...rest];
    return [depth, items.length > 1 ? Math.max(length, (items.length - 1) * STEP + 46 + 2 * PAD) : length, ...rest];
}
const SHADOW = 14;
export const W = 264;
export const CY = 206;
export const H = 2 * CY;
export const DRAG_X = W - 27;
export const edgeMargin = side => closedShape(side, MOST)[1] / 2 + SHOULDER;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = t => Math.max(0, Math.min(1, t));

export const windowSize = (side: string): [number, number] => side === 'top' ? [H, W] : [W, H];
export const toWindow = (side, x, y) => side === 'top' ? [y, W - x] : side === 'left' ? [W - x, y] : [x, y];
export const hubSpot = (side): [number, number] => <[number, number]>toWindow(side, DRAG_X, CY);

function islandShape({side, live, hide = 0, message = 0, near = 0}) {
    const mix = (a, b, k) => a.map((v, i) => lerp(v, b[i], k));
    const shapes = shapesFor(side);
    const closed = mix(closedShape(side, live), shapes.hidden, hide);
    closed[0] += 5 * near * (1 - hide);
    return mix(closed, shapes.message, message);
}

export function inputRect({side, live, hidden}) {
    const closed = closedShape(side, live), w = hidden ? PEEK : closed[0], half = closed[1] / 2;
    return side === 'top' ? {x: CY - half, y: 0, width: 2 * half, height: w}
        : {x: side === 'left' ? 0 : W - w, y: CY - half, width: w, height: 2 * half};
}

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

const DARK = {surface: 0.15, line: 1, ink: 0.91};
const LIGHT = {surface: 0.965, line: 0, ink: 0.2};

const grey = (cr, v, a) => cr.setSourceRGBA(v, v, v, a);

type RGB = [number, number, number];
export type Theme = {surface: number; line: number; ink: number; fill?: RGB[]; angle?: number};
let custom: Theme | null = null;
export function setTheme(t) {
    custom = t ? {line: 1, ...t} : null;
}
const themeFor = (light): Theme => custom ?? (light ? LIGHT : DARK);
export const currentTheme = () => custom;
const circle = (cr, x, y, r) => { cr.newSubPath(); cr.arc(x, y, r, 0, 2 * Math.PI); };

function surface(cr, theme: Theme, alpha, path) {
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
        const fill = theme.fill;
        fill.forEach((c, i) => pat.addColorStopRGBA(fill.length > 1 ? i / (fill.length - 1) : 0, ...c, alpha));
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

function islandPath(cr, [w, h, r, sh]: number[], g) {
    const top = CY - h / 2 - g;
    r = Math.max(0.1, Math.min(r + g, w + g, h / 2 + g));
    sh = Math.max(0.1, sh - g / 2);
    const cx = W - w - g + r, cy = top + r;
    const fx = W - sh;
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

export const PANEL_SHOULDER = SHOULDER;
function panelPath(cr, {side, items, centre, from = centre, edge, depth, length, t, scale}, g = 0) {
    const shape = closedShape(side, items).map((v, i) => lerp(v * scale, [depth, length, 30, SHOULDER][i], t));
    cr.save();
    toEdge(cr, side, lerp(from, centre, t), edge);
    islandPath(cr, shape, g);
    cr.restore();
}

export function clipPanel(cr, opts) {
    panelPath(cr, opts);
    cr.clip();
}

export function drawPanel(cr, {side, items, centre, from = centre, edge, depth, length, t, scale, light}) {
    cr.save();
    cr.setOperator(0);
    cr.paint();
    cr.setOperator(2);
    surface(cr, themeFor(light), 1, g => panelPath(cr, {side, items, centre, from, edge, depth, length, t, scale}, g));
    if (t < 0.38) {
        cr.save();
        const anchor = lerp(from, centre, t);
        if (side === 'top')
            cr.translate(anchor - CY * scale, 0);
        else
            cr.translate(side === 'right' ? edge - W * scale : 0, anchor - CY * scale);
        cr.scale(scale, scale);
        drawIdle(cr, side, items, closedShape(side, items)[0], themeFor(light), 1 - t / 0.38);
        cr.restore();
    }
    cr.restore();
}

export type Face = {blink?: number, lookX?: number, lookY?: number, mood?: string, bounce?: number, z?: number};
export function drawFace(cr, x, y, theme, opacity, f: Face = {}) {
    const mood = f.mood ?? 'idle', blink = f.blink ?? 0, cy = y - (f.bounce ?? 0);
    const dx = (f.lookX ?? 0) * 2.6, dy = (f.lookY ?? 0) * 2;
    grey(cr, theme.ink, opacity);
    cr.setLineCap(1);
    for (const side of [-1, 1]) {
        const ex = x + side * 6 + dx, ey = cy - 2 + dy;
        if (mood === 'happy') {
            cr.setLineWidth(2.4);
            cr.arc(ex, ey + 2, 3.6, Math.PI * 1.15, Math.PI * 1.85);
            cr.stroke();
        } else if (mood === 'sleep' || blink > 0.7) {
            cr.setLineWidth(2.2);
            cr.moveTo(ex - 3, ey + 1);
            cr.lineTo(ex + 3, ey + 1);
            cr.stroke();
        } else {
            const h = (mood === 'worried' ? 6 : mood === 'hover' ? 10 : 9) * (1 - blink);
            roundRect(cr, ex - 2.6, ey - h / 2, 5.2, Math.max(2, h), 2.6);
            cr.fill();
            if (mood === 'worried') {
                cr.setLineWidth(1.6);
                cr.moveTo(ex - 3.4 * side, ey - 7);
                cr.lineTo(ex + 3 * side, ey - 5);
                cr.stroke();
            }
        }
    }
    if (mood === 'hover' || mood === 'happy') {
        cr.setLineWidth(1.8);
        cr.arc(x + dx, cy + 5 + dy, 3, Math.PI * 0.15, Math.PI * 0.85);
        cr.stroke();
    }
    if (mood === 'sleep' && (f.z ?? 0) > 0) {
        const zx = x + 11, zy = cy - 9 - 4 * (f.z ?? 0);
        grey(cr, theme.ink, opacity * (1 - 0.6 * (f.z ?? 0)));
        cr.setLineWidth(1.4);
        cr.moveTo(zx, zy);
        cr.lineTo(zx + 4, zy);
        cr.lineTo(zx, zy + 4);
        cr.lineTo(zx + 4, zy + 4);
        cr.stroke();
    }
}

function drawIdle(cr, side, live, depth, theme, opacity, face: Face | false = {}) {
    const [x, cy] = toWindow(side, W - depth / 2, CY);
    if (live && side === 'top') {
        liveRow(cr, live, x, cy, theme, opacity);
    } else if (live) {
        live.forEach((item, i) => {
            const y = CY - 9 + (i - (live.length - 1) / 2) * STEP;
            liveIcon(cr, item, x, y, 14, 14, 18, theme, opacity);
            const str = fit(cr, item.text, 12, true, SIDE_SHAPES.closed[0] - 6);
            const e = text(cr, str, 12, true);
            grey(cr, theme.ink, opacity);
            cr.moveTo(x - e.xAdvance / 2, y + 28);
            cr.showText(str);
        });
    } else if (face) {
        drawFace(cr, x, cy, theme, opacity, face);
    } else {
        paintIcon(cr, 'zap', x, cy, 23, [theme.ink, theme.ink, theme.ink], opacity);
    }
}

export function draw(cr, s) {
    cr.setOperator(0);
    cr.paint();
    cr.setOperator(2);
    const theme = themeFor(s.light);
    const left = s.side === 'left', onTop = s.side === 'top';
    const shape = islandShape(s), ink = [theme.ink, theme.ink, theme.ink];

    if (s.dragging) {
        const hub = hubSpot(s.side);
        surface(cr, theme, 1, g => circle(cr, ...hub, 27 + g));
        cr.save();
        cr.translate(...hub);
        const back = theme.fill ? 0.5 : 0.45;
        roundRect(cr, -6, -13, 21, 26, 6);
        grey(cr, theme.ink, back);
        cr.fill();
        roundRect(cr, -15, -10, 25, 20, 6);
        grey(cr, theme.ink, 1);
        cr.fill();
        const cut = () => theme.fill ? cr.setSourceRGBA(...theme.fill[0], 1) : grey(cr, theme.surface, 1);
        roundRect(cr, -10.5, -4.6, 12.5, 2.6, 1.3);
        cut();
        cr.fill();
        roundRect(cr, -10.5, 1, 8, 2.6, 1.3);
        cut();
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
    if (idle > 0)
        drawIdle(cr, s.side, s.live, shape[0], theme, idle, s.face ?? {});
    const said = clamp01(message * 2 - 1);
    if (said > 0 && s.note) {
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
