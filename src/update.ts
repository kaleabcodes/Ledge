import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const RELEASES = 'https://github.com/kaleabcodes/Ledge/releases';
const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);

function exec(argv: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        let p: Gio.Subprocess;
        try {
            p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        } catch (e) {
            reject(e);
            return;
        }
        p.communicate_utf8_async(null, null, (_p, res) => {
            try {
                const [, out, err] = p.communicate_utf8_finish(res);
                if (p.get_successful())
                    resolve(out ?? '');
                else if (p.get_exit_status() === 126 && argv[0] === 'pkexec')
                    reject(new Error('The password was not given'));
                else
                    reject(new Error((err ?? '').trim().split('\n').pop()?.replace(/^curl: \(\d+\) /, '') || 'It did not work'));
            } catch (e) {
                reject(e);
            }
        });
    });
}

const get = (url: string, extra: string[] = []) => exec(['curl', '-q', '-fsSL', '--proto', '=https', '--proto-redir', '=https', ...extra, '--', url]);

export function newer(a: string, b: string) {
    const x = a.split('.').map(Number), y = b.split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++)
        if ((x[i] ?? 0) !== (y[i] ?? 0))
            return (x[i] ?? 0) > (y[i] ?? 0);
    return false;
}

export async function latestVersion() {
    if (!GLib.find_program_in_path('curl'))
        throw new Error('curl is not installed');
    const url = await get(`${RELEASES}/latest`, ['-I', '-o', '/dev/null', '-m', '15', '-w', '%{url_effective}']);
    const version = url.trim().split('/').pop()!.replace(/^v/, '');
    if (!/^\d+(\.\d+)+$/.test(version))
        throw new Error('Could not read the latest version');
    return version;
}

export function packageFor(version: string, has = (p: string) => Boolean(GLib.find_program_in_path(p))) {
    if (has('apt-get'))
        return {file: `ledge_${version}_all.deb`, install: (f: string) => ['apt-get', 'install', '-y', f]};
    if (has('dnf'))
        return {file: `ledge-${version}-1.noarch.rpm`, install: (f: string) => ['dnf', 'install', '-y', f]};
    if (has('zypper'))
        return {file: `ledge-${version}-1.noarch.rpm`, install: (f: string) => ['zypper', '--non-interactive', 'install', '--allow-unsigned-rpm', f]};
    if (has('pacman'))
        return {file: `ledge-${version}-1-any.pkg.tar.zst`, install: (f: string) => ['pacman', '-U', '--noconfirm', f]};
    return null;
}

export const canUpdate = () => here.startsWith('/usr/') && Boolean(GLib.find_program_in_path('pkexec')) && packageFor('0') !== null;

export function sumMatches(sums: string, file: string, bytes: GLib.Bytes) {
    const line = sums.split('\n').map(l => l.trim().split(/\s+\*?/)).find(([, name]) => name === file);
    return Boolean(line) && GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes) === line![0].toLowerCase();
}

export async function installVersion(version: string, step: (text: string) => void) {
    const pkg = packageFor(version);
    if (!pkg)
        throw new Error('No supported package manager');
    const dir = GLib.dir_make_tmp('ledge-update-XXXXXX'), path = GLib.build_filenamev([dir, pkg.file]);
    const base = `${RELEASES}/download/v${version}`;
    try {
        step('Downloading…');
        await get(`${base}/${pkg.file}`, ['-m', '300', '-o', path]);
        const sums = await get(`${base}/SHA256SUMS`, ['-m', '30']);
        const [, bytes] = GLib.file_get_contents(path);
        if (!sumMatches(sums, pkg.file, new GLib.Bytes(bytes)))
            throw new Error('The download does not match its checksum');
        step('Installing…');
        await exec(['pkexec', ...pkg.install(path)]);
    } finally {
        for (const f of [path, dir])
            GLib.remove(f);
    }
}
