// Like songs in Spotify from the music controller. You connect once in Settings with your own
// Spotify app (developer.spotify.com) and sign in in your browser; the app keeps only the token
// Spotify gives it, in ~/.config/quick-access/data/spotify.json (readable only by you), and
// sends it only to Spotify. Disconnect deletes it.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {CONFIG_DIR} from './config.js';

const FILE = GLib.build_filenamev([CONFIG_DIR, 'data', 'spotify.json']);
export const PORT = 8898;
export const REDIRECT = `http://127.0.0.1:${PORT}/callback`;
const SCOPES = 'user-library-read user-library-modify';

function load() {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(FILE)[1]));
    } catch {
        return null;
    }
}
function store(data) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(FILE), 0o700);
    Gio.File.new_for_path(FILE).replace_contents(new TextEncoder().encode(JSON.stringify(data)), null, false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
}
export const connected = () => Boolean(load()?.refresh);
export const clientId = () => load()?.clientId ?? '';
export function disconnect() {
    const id = clientId();
    if (GLib.file_test(FILE, GLib.FileTest.EXISTS))
        GLib.unlink(FILE);
    if (id)
        store({clientId: id}); // keep the app id, not the login
}

// curl with the secret on stdin, never on the command line where other programs could read it.
function curl(args, stdin) {
    return new Promise((resolve, reject) => {
        const proc = Gio.Subprocess.new(['curl', '-q', '-sS', '-m', '20', '--proto', '=https', '-w', '\n%{http_code}', ...args],
            Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        proc.communicate_utf8_async(stdin, null, (_p, res) => {
            try {
                const [, out, err] = proc.communicate_utf8_finish(res);
                if (!proc.get_successful())
                    throw new Error(err.trim() || 'No connection to Spotify');
                const at = out.lastIndexOf('\n');
                resolve({status: Number(out.slice(at + 1)), body: out.slice(0, at)});
            } catch (e) {
                reject(e);
            }
        });
    });
}
const form = o => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

async function tokens(params) {
    const {status, body} = await curl(['-X', 'POST', '-H', 'Content-Type: application/x-www-form-urlencoded',
        '--data-binary', '@-', 'https://accounts.spotify.com/api/token'], form(params));
    const data = JSON.parse(body || '{}');
    if (status !== 200)
        throw new Error(data.error_description || data.error || `Spotify answered ${status}`);
    return data;
}

// A fresh access token, renewed with the saved one when it has run out.
async function access() {
    const saved = load();
    if (!saved?.refresh)
        throw new Error('Connect Spotify in Settings first');
    if (saved.access && saved.expires > Date.now() + 60000)
        return saved.access;
    const t = await tokens({grant_type: 'refresh_token', refresh_token: saved.refresh, client_id: saved.clientId});
    store({...saved, access: t.access_token, refresh: t.refresh_token ?? saved.refresh, expires: Date.now() + t.expires_in * 1000});
    return t.access_token;
}

async function api(method, path) {
    const {status, body} = await curl(['-X', method, '-H', '@-', `https://api.spotify.com/v1${path}`],
        `Authorization: Bearer ${await access()}\n`);
    if (status === 401 || status === 403)
        throw new Error('Spotify refused. Connect again in Settings');
    if (status >= 300)
        throw new Error(`Spotify answered ${status}`);
    return body ? JSON.parse(body) : null;
}

// The Spotify address of what a player is playing, or null when it is not a Spotify song.
export function uriOf(meta) {
    const m = `${meta?.track ?? ''} ${meta?.url ?? ''}`.match(/(?:spotify[:/]track[:/]|open\.spotify\.com\/track\/)([A-Za-z0-9]{22})/);
    return m ? `spotify:track:${m[1]}` : null;
}

const liked = new Map(); // uri -> true/false, as Spotify said last
export const likedNow = uri => liked.get(uri);
export async function isLiked(uri) {
    const [yes] = await api('GET', `/me/library/contains?uris=${encodeURIComponent(uri)}`);
    liked.set(uri, Boolean(yes));
    return Boolean(yes);
}
export async function setLiked(uri, on) {
    await api(on ? 'PUT' : 'DELETE', `/me/library?uris=${encodeURIComponent(uri)}`);
    liked.set(uri, on);
}

// --- connecting, from Settings: sign in in the browser, Spotify comes back to 127.0.0.1 ---
const b64url = bytes => GLib.base64_encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = n => b64url(Gio.File.new_for_path('/dev/urandom').read(null).read_bytes(n, null).toArray());

export function connect(id, openUri) {
    return new Promise((resolve, reject) => {
        id = id.trim();
        if (!/^[0-9a-f]{32}$/i.test(id)) {
            reject(new Error('The client ID is 32 letters and digits, from your app at developer.spotify.com'));
            return;
        }
        const verifier = random(48), state = random(16);
        const challenge = b64url(Uint8Array.from(GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, verifier, -1)
            .match(/../g).map(h => parseInt(h, 16))));
        const service = new Gio.SocketService();
        try {
            service.add_address(Gio.InetSocketAddress.new_from_string('127.0.0.1', PORT), Gio.SocketType.STREAM, Gio.SocketProtocol.TCP, null);
        } catch {
            reject(new Error(`Port ${PORT} is in use. Close what uses it and try again`));
            return;
        }
        const done = (error, value) => {
            service.stop();
            service.close();
            GLib.source_remove(timeout);
            if (error)
                reject(error);
            else
                resolve(value);
        };
        const timeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 300, () => { done(new Error('Sign-in took too long')); return GLib.SOURCE_REMOVE; });
        service.connect('incoming', (_s, conn) => {
            const input = new Gio.DataInputStream({base_stream: conn.get_input_stream()});
            input.read_line_async(GLib.PRIORITY_DEFAULT, null, (_i, res) => {
                const [line] = input.read_line_finish_utf8(res);
                const path = line?.split(' ')[1] ?? '';
                const q = Object.fromEntries((path.split('?')[1] ?? '').split('&').filter(Boolean)
                    .map(kv => kv.split('=').map(decodeURIComponent)));
                const ok = path.startsWith('/callback') && q.state === state && q.code;
                const page = ok ? 'Spotify is connected. You can close this tab.' : 'Spotify was not connected. Try again from Settings.';
                const html = `<!doctype html><meta charset="utf-8"><title>Quick Access</title><body style="font:16px sans-serif;padding:40px">${page}</body>`;
                conn.get_output_stream().write_all(new TextEncoder().encode(
                    `HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n${html}`), null);
                conn.close(null);
                if (!path.startsWith('/callback'))
                    return;
                if (!ok) {
                    done(new Error(q.error === 'access_denied' ? 'Sign-in was cancelled' : 'Spotify did not sign in'));
                    return;
                }
                tokens({grant_type: 'authorization_code', code: q.code, redirect_uri: REDIRECT, client_id: id, code_verifier: verifier})
                    .then(t => {
                        store({clientId: id, access: t.access_token, refresh: t.refresh_token, expires: Date.now() + t.expires_in * 1000});
                        done(null, true);
                    }, e => done(e));
            });
            return true;
        });
        service.start();
        openUri(`https://accounts.spotify.com/authorize?${form({client_id: id, response_type: 'code', redirect_uri: REDIRECT,
            code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state})}`);
    });
}
