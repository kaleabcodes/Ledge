// Puts the island, panel and cards at a screen position, the same way on every desktop.
// On X11 and GNOME that is window.move(). With gtk-layer-shell (KDE, Hyprland, Sway…) each window
// is a layer surface anchored to the top left of its monitor, and the position becomes margins.
import Gdk from 'gi://Gdk?version=3.0';
import {placement} from './desktop.js';

export const LAYER = placement === 'layer';
const LS = LAYER ? (await import('gi://GtkLayerShell?version=0.1')).default : null;

// Whether the compositor really offers the layer shell. False means main.js starts again on X11.
export const layerWorks = () => !LAYER || LS.is_supported();

// Call once, before the window is shown. keyboard: the window takes typing (panel, cards).
export function prepare(win, {keyboard = false} = {}) {
    if (!LAYER)
        return;
    LS.init_for_window(win);
    LS.set_namespace(win, 'ledge');
    LS.set_layer(win, LS.Layer.TOP);
    LS.set_anchor(win, LS.Edge.TOP, true);
    LS.set_anchor(win, LS.Edge.LEFT, true);
    if (LS.set_keyboard_mode) // gtk-layer-shell 0.6 and newer
        LS.set_keyboard_mode(win, keyboard ? LS.KeyboardMode.ON_DEMAND : LS.KeyboardMode.NONE);
    else
        LS.set_keyboard_interactivity(win, keyboard);
}

// Move the window's top left corner to x, y in screen coordinates.
export function moveTo(win, x, y) {
    if (!LAYER) {
        win.move(x, y);
        return;
    }
    const display = Gdk.Display.get_default();
    const monitor = display.get_monitor_at_point(Math.round(x) + 1, Math.round(y) + 1) ?? display.get_monitor(0);
    if (win._ledgeMonitor !== monitor) {
        LS.set_monitor(win, monitor);
        win._ledgeMonitor = monitor;
    }
    const g = monitor.get_geometry();
    LS.set_margin(win, LS.Edge.LEFT, Math.round(x - g.x));
    LS.set_margin(win, LS.Edge.TOP, Math.round(y - g.y));
}

// Pointer position on the screen for a pointer event on the window at x0, y0. Wayland gives
// layer surfaces no screen coordinates, so they come from the window's own position.
export function rootCoords(ev, x0, y0) {
    const [, x, y] = ev.get_coords();
    if (LAYER)
        return [x, y, x0 + x, y0 + y];
    const [, rx, ry] = ev.get_root_coords();
    return [x, y, rx, ry];
}
