// Who is listening on which port: Node and other dev servers, databases, Docker, apps, system.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Tabs of the card, in order.
export const KINDS = {
    node: {title: 'Node', icon: 'hexagon'},
    dev: {title: 'Code', icon: 'code'},
    db: {title: 'Databases', icon: 'database'},
    docker: {title: 'Docker', icon: 'container'},
    app: {title: 'Apps', icon: 'layout-grid'},
    system: {title: 'System', icon: 'settings'},
};
const NODE = /^(node|nodejs|bun|deno)$/;
const DEV = /^(python[\d.]*|ruby|php[\d.]*|java|go|dotnet|beam\.smp|cargo|uvicorn|gunicorn)$/;
const DB = /postgres|pgvector|postgis|mysql|mariadb|mongo|redis|valkey|memcached|clickhouse|elasticsearch|typesense|cassandra/;
const FRAMEWORKS = [['next', 'Next.js'], ['vite', 'Vite'], ['nuxt', 'Nuxt'], ['astro', 'Astro'], ['nest', 'NestJS'],
    ['expo', 'Expo'], ['remix', 'Remix'], ['webpack', 'webpack'], ['wrangler', 'Wrangler']];
const NAMES = {adb: 'Android Debug Bridge', claude: 'Claude Code', spotify: 'Spotify', code: 'VS Code',
    'jetbrains-toolbox': 'JetBrains Toolbox', ABDownloadManager: 'AB Download Manager'};
const SYSTEM = {22: 'SSH', 53: 'DNS', 80: 'Web server', 443: 'Web server', 631: 'Printing', 5353: 'mDNS'};
const DB_PORTS = {3306: 'MySQL', 5432: 'PostgreSQL', 6379: 'Redis', 27017: 'MongoDB'};

const isDb = name => DB.test(name) && !/insight|admin|exporter/.test(name);
export const isDatabase = isDb;

// A process from its program file, folder and arguments: {kind, title, sub}.
export function describe({exe, cwd, args = [], name}, home) {
    const program = GLib.path_get_basename((exe || name || '').replace(/ \(deleted\)$/, ''));
    const inHome = cwd?.startsWith(`${home}/`);
    const project = inHome ? GLib.path_get_basename(cwd) : null;
    if (NODE.test(program)) {
        const tool = FRAMEWORKS.find(([k]) => args.some(a => GLib.path_get_basename(a).replace(/\.[cm]?js$/, '') === k ||
            a.includes(`/node_modules/${k}/`)))?.[1];
        return {kind: 'node', title: project ?? tool ?? program, sub: tool ?? program};
    }
    if (isDb(program))
        return {kind: 'db', title: program, sub: 'Database'};
    // Its own code: a known language, or a program built inside the project (or by `go run`).
    if (DEV.test(program) || (inHome && exe?.startsWith(`${cwd}/`)) || exe?.includes('/go-build'))
        return {kind: 'dev', title: project ?? program, sub: program};
    const version = /^[\d.]+$/.test(program) ? name : program; // .../claude/versions/2.1
    return {kind: 'app', title: NAMES[version] ?? version, sub: null};
}

// Keep distinct endpoints even when they share a port or a socket has several owners.
export function parseSockets(text) {
    const seen = new Map();
    for (const line of text.split('\n')) {
        const endpoint = line.trim().split(/\s+/)[3];
        const match = endpoint?.match(/^(.*):(\d+)$/);
        if (!match)
            continue;
        const [, address, number] = match;
        const port = Number(number);
        const host = address.replace(/[\[\]]/g, '').split('%')[0];
        const local = /^(?:(?:::ffff:)?127\.|::1$)/i.test(host);
        const owners = [...line.matchAll(/\("([^"]+)",pid=(\d+)/g)];
        if (!owners.length)
            owners.push([]);
        for (const [, name, pid] of owners)
            seen.set(`${endpoint}/${pid ?? ''}`, {address, port, name, pid, open: !local});
    }
    return [...seen.values()].sort((a, b) => a.port - b.port);
}

export function listenerUrl({address, port}) {
    const host = address.replace(/[\[\]]/g, '');
    if (host === '::')
        return `http://[::1]:${port}`;
    if (host === '*' || host === '0.0.0.0')
        return `http://127.0.0.1:${port}`;
    const target = host.includes(':') ? `[${host.replace('%', '%25')}]` : host.split('%')[0];
    return `http://${target}:${port}`;
}

function publishedEndpoints(text) {
    const endpoints = [];
    for (const entry of text.split(',')) {
        const match = entry.trim().match(/^(.*):(\d+)(?:-(\d+))?->.*\/tcp$/);
        if (!match)
            continue;
        const [, address, from, to] = match;
        for (let p = Number(from); p <= Number(to ?? from); p++)
            endpoints.push({address, port: p});
    }
    return endpoints;
}

export function publishedPorts(text) {
    return [...new Set(publishedEndpoints(text).map(p => p.port))].sort((a, b) => a - b);
}

const link = p => {
    try {
        return Gio.File.new_for_path(p).query_info('standard::symlink-target', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null).get_symlink_target();
    } catch {
        return null; // gone, or not ours
    }
};
function process(pid, name) {
    let args = [];
    try {
        args = new TextDecoder().decode(GLib.file_get_contents(`/proc/${pid}/cmdline`)[1]).split('\0').filter(Boolean);
    } catch {
        // gone
    }
    return {exe: link(`/proc/${pid}/exe`), cwd: link(`/proc/${pid}/cwd`), args, name};
}

// One entry per process or container: {kind, group, title, sub, ports, pid | container}.
export function listOwners(sockets, containers, home = GLib.get_home_dir(), look = process) {
    const out = [], byPid = new Map(), left = [];
    const endpoint = s => `${s.address}:${s.port}`;
    const inDocker = new Map(containers.flatMap(c => publishedEndpoints(c.Ports).map(s => [endpoint(s), c])));
    const byContainer = new Map();
    for (const s of sockets) {
        const c = inDocker.get(endpoint(s));
        if (s.pid) {
            if (!byPid.has(s.pid)) {
                const d = s.port === 1716 ? {kind: 'app', title: 'GSConnect', sub: 'Phone connection'} : describe(look(s.pid, s.name), home);
                byPid.set(s.pid, {...d, pid: s.pid, ports: []});
                out.push(byPid.get(s.pid));
            }
            byPid.get(s.pid).ports.push(s);
        } else if (c) {
            if (!byContainer.has(c.ID)) {
                const image = c.Image.split('/').at(-1).split('@')[0].replace(/:latest$/, '');
                byContainer.set(c.ID, {kind: 'docker', group: c.Labels?.match(/com\.docker\.compose\.project=([^,]+)/)?.[1] ?? '',
                    title: c.Names, sub: image, database: isDb(image), container: c.ID, ports: []});
                out.push(byContainer.get(c.ID));
            }
            byContainer.get(c.ID).ports.push(s);
        } else {
            left.push(s);
        }
    }
    for (const s of left) {
        const db = DB_PORTS[s.port];
        out.push(db ? {kind: 'db', title: db, sub: 'Runs as a system service', ports: [s]}
            : {kind: 'system', title: SYSTEM[s.port] ?? 'System service', sub: null, ports: [s]});
    }
    return out;
}
