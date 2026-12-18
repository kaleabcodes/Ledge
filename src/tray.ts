import Gtk from 'gi://Gtk?version=3.0';
import {APP_ID} from './config.js';

const LIBS: string[] = ['gi://AyatanaAppIndicator3?version=0.1', 'gi://AppIndicator3?version=0.1'];

async function indicatorLib(): Promise<any> {
    for (const lib of LIBS) {
        try {
            return (await import(lib)).default;
        } catch {
        }
    }
    return null;
}

export async function addTray({onOpen, onSettings, onQuit}: {onOpen: () => void, onSettings: () => void, onQuit: () => void}) {
    const AI = await indicatorLib();
    if (!AI)
        return null;
    const icon = Gtk.IconTheme.get_default().has_icon(APP_ID) ? APP_ID : 'view-grid-symbolic';
    const indicator = AI.Indicator.new('ledge', icon, AI.IndicatorCategory.APPLICATION_STATUS);
    indicator.set_title('Ledge');
    const menu = new Gtk.Menu();
    const item = (text: string, run: () => void) => {
        const m = new Gtk.MenuItem({label: text});
        m.connect('activate', run);
        menu.append(m);
        return m;
    };
    const open = item('Open panel', onOpen);
    item('Settings', onSettings);
    menu.append(new Gtk.SeparatorMenuItem());
    item('Quit Ledge', onQuit);
    menu.show_all();
    indicator.set_menu(menu);
    indicator.set_secondary_activate_target(open);
    indicator.set_status(AI.IndicatorStatus.ACTIVE);
    return indicator;
}
