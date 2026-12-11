import GLib from 'gi://GLib';
import System from 'system';

if (!GLib.getenv('LEDGE_CONFIG_DIR'))
    throw new Error('Set LEDGE_CONFIG_DIR to an empty test directory');

const {CONFIG_DIR, loadConfig, saveConfig, setWelcomed, welcomed} = await import('../src/config.js');
let failed = 0;
function check(name, ok) {
    print(ok ? 'ok  ' : 'FAIL', name);
    if (!ok)
        failed++;
}

const defaults = loadConfig();
check('the island defaults to the five-hour AI limit', defaults.aiShow === '5h');
check('cover colours are on by default', defaults.colors.music === true);
check('the idle face is on by default', defaults.face === true);
saveConfig({face: false});
check('the idle face can be switched off', loadConfig().face === false);
saveConfig({face: true});
check('the idle face can be switched back on', loadConfig().face === true);

const welcomeFile = GLib.build_filenamev([CONFIG_DIR, 'data', 'welcomed']);
check('the welcome is shown on first run', welcomed() === false);
setWelcomed(true);
check('dismissing the welcome creates its data marker', welcomed() && GLib.file_test(welcomeFile, GLib.FileTest.IS_REGULAR));
setWelcomed(false);
check('showing the welcome again removes its data marker', !welcomed() && !GLib.file_test(welcomeFile, GLib.FileTest.EXISTS));

for (const aiShow of ['most', '5h', 'week']) {
    saveConfig({aiShow});
    check(`keeps saved AI limit ${aiShow}`, loadConfig().aiShow === aiShow);
}
for (const aiShow of ['weekly', 5, null]) {
    saveConfig({aiShow});
    check(`invalid AI limit ${JSON.stringify(aiShow)} falls back to five hours`, loadConfig().aiShow === '5h');
}
saveConfig({theme: 'light', colors: {music: false}});
const legacy = loadConfig();
check('cover colours stay off when saved as false', legacy.colors.music === false);
check('the old theme field is ignored', !Object.hasOwn(legacy, 'theme'));
System.exit(failed ? 1 : 0);
