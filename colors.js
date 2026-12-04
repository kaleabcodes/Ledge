// Island colours: the soft greys (default), presets, your own colours, or colours taken from
// the album cover of the song playing. Used by the app and by settings.
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';

// id: [name, colours (one = solid, two = gradient)]. All deep, near-black gradients with a
// hint of colour, so the island stays calm.
export const PRESETS = {
    midnight: ['Midnight', ['#232226', '#121114']],
    blue: ['Deep blue', ['#1c2535', '#0e131c']],
    forest: ['Forest', ['#1c2822', '#0e1411']],
    plum: ['Plum', ['#2b1f2c', '#140f15']],
    sand: ['Espresso', ['#2b241e', '#15110e']],
    sunset: ['Ember', ['#33211d', '#1a1013']],
    ocean: ['Ocean', ['#182b2f', '#0d1618']],
    aurora: ['Aurora', ['#1b2b25', '#1a1529']],
    dusk: ['Dusk', ['#271e35', '#111021']],
};
// Gradient directions, in degrees.
export const DIRECTIONS = {across: 0, down: 90, diagonal: 45};

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = v => typeof v === 'string' && HEX.test(v);
export const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
export const toHex = c => `#${c.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

// Relative brightness, 0..1; dark text on light colours, light text on dark ones.
const brightness = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export const inkOn = fill => fill.reduce((sum, c) => sum + brightness(c), 0) / fill.length > 0.55 ? 0.14 : 0.96;

// config.colors, made safe.
export function cleanColors(c = {}) {
    const custom = Array.isArray(c.custom) ? c.custom.filter(isHex).slice(0, 2) : [];
    return {
        preset: c.preset === 'custom' || Object.hasOwn(PRESETS, c.preset) ? c.preset : 'grey',
        custom: custom.length ? custom : ['#1e3a5f', '#169c9c'],
        gradient: c.gradient === true,
        direction: Object.hasOwn(DIRECTIONS, c.direction) ? c.direction : 'across',
        music: c.music === true,
    };
}

function theme(fill, angle = 0) {
    return {fill, angle, ink: inkOn(fill), surface: 0};
}

// The chosen colours as a drawing theme, or null for the greys.
export function chosenTheme(colors) {
    if (colors.preset === 'grey')
        return null;
    if (colors.preset === 'custom')
        return theme((colors.gradient ? colors.custom : colors.custom.slice(0, 1)).map(rgb), DIRECTIONS[colors.direction]);
    return theme(PRESETS[colors.preset][1].map(rgb));
}

// Two colours from a cover: the average of its left and right halves, kept deep and dark
// like the presets.
const fromCovers = new Map();
export function coverTheme(path) {
    if (!fromCovers.has(path)) {
        let t = null;
        try {
            const p = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 24, 24, false);
            const px = p.get_pixels(), n = p.get_n_channels(), row = p.get_rowstride();
            const avg = (x0, x1) => {
                const sum = [0, 0, 0];
                for (let y = 0; y < 24; y++) {
                    for (let x = x0; x < x1; x++) {
                        for (let k = 0; k < 3; k++)
                            sum[k] += px[y * row + x * n + k] / 255;
                    }
                }
                return sum.map(v => v / (24 * (x1 - x0)));
            };
            // Deep like the presets: the cover's hue, kept dark.
            const soft = (c, top) => {
                const mid = (c[0] + c[1] + c[2]) / 3;
                const rich = c.map(v => Math.max(0, mid + (v - mid) * 1.6));
                const k = top / Math.max(0.01, ...rich);
                return rich.map(v => Math.min(1, v * k * 0.75 + top * 0.25));
            };
            t = theme([soft(avg(0, 12), 0.2), soft(avg(12, 24), 0.09)]);
        } catch {
            // unreadable cover: keep the chosen colours
        }
        fromCovers.set(path, t);
        if (fromCovers.size > 40)
            fromCovers.delete(fromCovers.keys().next().value);
    }
    return fromCovers.get(path);
}
