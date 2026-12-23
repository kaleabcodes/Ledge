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
{
    const {newer, packageFor, sumMatches} = await import('../src/update.js');
    check('a higher release is newer', newer('0.10.0', '0.9.7') && newer('0.9.8', '0.9.7') && newer('1.0', '0.9.9'));
    check('the same or an older release is not newer', !newer('0.9.7', '0.9.7') && !newer('0.9.6', '0.9.7') && !newer('0.9', '0.9.0'));
    const only = (name: string) => (p: string) => p === name;
    check('Debian and Ubuntu get the deb', packageFor('1.2.3', only('apt-get'))?.file === 'ledge_1.2.3_all.deb');
    check('Fedora and openSUSE get the rpm', packageFor('1.2.3', only('dnf'))?.file === 'ledge-1.2.3-1.noarch.rpm' &&
        packageFor('1.2.3', only('zypper'))?.install('/x').includes('--allow-unsigned-rpm'));
    check('Arch gets its package', packageFor('1.2.3', only('pacman'))?.file === 'ledge-1.2.3-1-any.pkg.tar.zst');
    check('no package manager means no update', packageFor('1.2.3', () => false) === null);
    const bytes = new GLib.Bytes(new TextEncoder().encode('ledge'));
    const sum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes);
    check('a download matching SHA256SUMS is accepted', sumMatches(`${'0'.repeat(64)}  other.deb\n${sum}  ledge_1_all.deb\n`, 'ledge_1_all.deb', bytes));
    check('a download that does not match is refused', !sumMatches(`${'0'.repeat(64)}  ledge_1_all.deb\n`, 'ledge_1_all.deb', bytes) &&
        !sumMatches(`${sum}  other.deb\n`, 'ledge_1_all.deb', bytes));
}
System.exit(failed ? 1 : 0);
