import Cairo from 'cairo';
import Gdk from 'gi://Gdk?version=3.0';
import type Gtk from 'gi://Gtk?version=3.0';
import type GtkLayerShell from 'gi://GtkLayerShell?version=0.1';
import {placement} from './desktop.js';

export const LAYER = placement === 'layer';
const LS = <typeof GtkLayerShell>(LAYER ? (await import('gi://GtkLayerShell?version=0.1')).default : null);
const monitors = new WeakMap<Gtk.Window, Gdk.Monitor>();

export const layerWorks = () => !LAYER || LS.is_supported();

export function prepare(win: Gtk.Window, {keyboard = false} = {}) {
    if (!LAYER)
        return;
    LS.init_for_window(win);
    LS.set_namespace(win, 'ledge');
    LS.set_layer(win, LS.Layer.TOP);
    LS.set_anchor(win, LS.Edge.TOP, true);
    LS.set_anchor(win, LS.Edge.LEFT, true);
    if (LS.set_keyboard_mode)
        LS.set_keyboard_mode(win, keyboard ? LS.KeyboardMode.ON_DEMAND : LS.KeyboardMode.NONE);
    else
        LS.set_keyboard_interactivity(win, keyboard);
}

export function moveTo(win: Gtk.Window, x: number, y: number) {
    if (!LAYER) {
        win.move(x, y);
        return;
    }
    const display = Gdk.Display.get_default()!;
    const monitor = display.get_monitor_at_point(Math.round(x) + 1, Math.round(y) + 1) ?? display.get_monitor(0)!;
    if (monitors.get(win) !== monitor) {
        LS.set_monitor(win, monitor);
        monitors.set(win, monitor);
    }
    const g = monitor.get_geometry();
    LS.set_margin(win, LS.Edge.LEFT, Math.round(x - g.x));
    LS.set_margin(win, LS.Edge.TOP, Math.round(y - g.y));
}

const shapes = new WeakMap<Gtk.Window, string>();
export function clipWhenOpaque(win: Gtk.Window, paint: (cr: Cairo.Context) => void) {
    if (win.get_screen().is_composited()) {
        if (shapes.has(win)) {
            shapes.delete(win);
            win.shape_combine_region(null);
        }
        return;
    }
    const w = win.get_allocated_width(), h = win.get_allocated_height();
    if (w < 1 || h < 1)
        return;
    const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, w, h);
    const cr = new Cairo.Context(surface);
    paint(cr);
    cr.$dispose();
    const region = Gdk.cairo_region_create_from_surface(surface);
    const key = Array.from({length: region.numRectangles()}, (_, i) => {
        const r = region.getRectangle(i);
        return `${r.x},${r.y},${r.width},${r.height}`;
    }).join(' ');
    if (shapes.get(win) !== key) {
        shapes.set(win, key);
        win.shape_combine_region(region);
    }
}
export function followCompositor(win: Gtk.Window) {
    win.get_screen().connect('composited-changed', () => win.queue_draw());
}

export const gdkEvent = (e: object) => e as unknown as Gdk.Event;

export function rootCoords(e: object, x0: number, y0: number): [number, number, number, number] {
    const ev = gdkEvent(e);
    const [, x, y] = ev.get_coords();
    if (LAYER)
        return [x, y, x0 + x, y0 + y];
    const [, rx, ry] = ev.get_root_coords();
    return [x, y, rx, ry];
}
