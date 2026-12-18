import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export type WeatherConfig = {on: boolean, auto: boolean, place: string, lat: number | null, lon: number | null, unit: 'c' | 'f', hint: boolean};
export type Place = {place: string, lat: number, lon: number};
export type Day = {day: string, icon: string, text: string, high: number, low: number};
export type Forecast = {temp: number, icon: string, text: string, place: string, high: number, low: number, days: Day[], at: number};

const KINDS: [number[], string, string][] = [
    [[0], 'clear-day', 'Clear'],
    [[1, 2], 'partly-cloudy-day', 'Partly cloudy'],
    [[3], 'overcast', 'Cloudy'],
    [[45, 48], 'fog', 'Fog'],
    [[51, 53, 55, 56, 57], 'drizzle', 'Drizzle'],
    [[61, 63, 65, 66, 67, 80, 81, 82], 'rain', 'Rain'],
    [[71, 73, 75, 77, 85, 86], 'snow', 'Snow'],
    [[95, 96, 99], 'thunderstorms', 'Thunderstorm'],
];
export function describe(code: number, day = true) {
    const [, icon, text] = KINDS.find(([codes]) => codes.includes(code)) ?? [[], 'cloudy', 'Cloudy'];
    return {icon: day ? icon : icon.replace(/-day$/, '-night'), text};
}
const here = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
export const iconPath = (icon: string) => GLib.build_filenamev([here, 'weather', `${icon}.svg`]);

function curl(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
        if (!GLib.find_program_in_path('curl')) {
            reject(new Error('curl is not installed'));
            return;
        }
        const p = Gio.Subprocess.new(['curl', '-q', '-fsS', '-m', '10', '--proto', '=https', '--', url],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        p.communicate_utf8_async(null, null, (_p, res) => {
            try {
                const [, out, err] = p.communicate_utf8_finish(res);
                if (p.get_successful())
                    resolve(out);
                else
                    reject(new Error(err.trim().replace(/^curl: \(\d+\) /, '') || 'No answer'));
            } catch (e) {
                reject(e);
            }
        });
    });
}

export async function findPlace(name: string) {
    const q = encodeURIComponent(name.trim());
    const out = JSON.parse(await curl(`https://geocoding-api.open-meteo.com/v1/search?name=${q}&count=1&language=en&format=json`));
    const r = out?.results?.[0];
    if (!r || !Number.isFinite(r.latitude) || !Number.isFinite(r.longitude))
        return null;
    return {place: [r.name, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude};
}

export function zoneCity(zone = GLib.TimeZone.new_local().get_identifier()) {
    const parts = zone.split('/');
    if (parts.length < 2 || ['Etc', 'SystemV', 'US', 'Canada', 'Brazil', 'Chile', 'Mexico'].includes(parts[0]))
        return null;
    return parts.at(-1)!.replace(/_/g, ' ');
}

function systemLocationOn() {
    const source = Gio.SettingsSchemaSource.get_default();
    if (!source?.lookup('org.gnome.system.location', true))
        return true;
    return new Gio.Settings({schema_id: 'org.gnome.system.location'}).get_boolean('enabled');
}

async function systemLocation(): Promise<Place | null> {
    if (!systemLocationOn())
        return null;
    let Geoclue: any;
    try {
        Geoclue = (await import(GEOCLUE)).default;
    } catch {
        return null;
    }
    return new Promise(resolve => {
        let done = false;
        const finish = (v: Place | null) => {
            if (!done) {
                done = true;
                resolve(v);
            }
        };
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 10, () => { finish(null); return GLib.SOURCE_REMOVE; });
        Geoclue.Simple.new('dev.kaleabcodes.Ledge', Geoclue.AccuracyLevel.CITY, null, (_o, res) => {
            try {
                const l = Geoclue.Simple.new_finish(res).get_location();
                finish({place: l.description || zoneCity() || 'Your location', lat: l.latitude, lon: l.longitude});
            } catch {
                finish(null);
            }
        });
    });
}
const GEOCLUE: string = 'gi://Geoclue?version=2.0';

const placePath = GLib.build_filenamev([GLib.get_user_cache_dir(), 'ledge', 'place.json']);
let found: {zone: string, at: number, place: Place} | null = null;
function readFound() {
    if (!found) {
        try {
            found = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(placePath)[1]));
        } catch {
            found = null;
        }
    }
    return found;
}

export function knownPlace(w: WeatherConfig): WeatherConfig | null {
    if (!w.auto)
        return w.lat === null ? null : w;
    const f = readFound();
    return f?.place && f.zone === GLib.TimeZone.new_local().get_identifier() ? {...w, ...f.place} : null;
}

export async function myPlace(): Promise<Place | null> {
    const zone = GLib.TimeZone.new_local().get_identifier();
    readFound();
    if (found?.zone === zone && Date.now() - found.at < 6 * 3600000)
        return found.place;
    const city = zoneCity(zone);
    const place = await systemLocation() ?? (city ? await findPlace(city) : null);
    if (place) {
        found = {zone, at: Date.now(), place};
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(placePath), 0o700);
            GLib.file_set_contents(placePath, JSON.stringify(found));
        } catch {
        }
    }
    return place;
}
export const placeName = (w: WeatherConfig) => w.auto ? found?.place.place ?? zoneCity() ?? 'Your location' : w.place;
export async function whereFor(w: WeatherConfig): Promise<WeatherConfig | null> {
    if (!w.auto)
        return w.lat === null ? null : w;
    const p = await myPlace();
    return p ? {...w, ...p} : null;
}

export function forecastUrl(w: WeatherConfig) {
    return `https://api.open-meteo.com/v1/forecast?latitude=${w.lat}&longitude=${w.lon}` +
        '&current=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min' +
        `&timezone=auto&forecast_days=6${w.unit === 'f' ? '&temperature_unit=fahrenheit' : ''}`;
}

export function readForecast(data, place: string, at = Date.now()): Forecast {
    const c = data?.current, d = data?.daily;
    if (!Number.isFinite(c?.temperature_2m) || !Array.isArray(d?.time))
        throw new Error('The forecast has an unexpected format');
    const days: Day[] = d.time.map((date: string, i: number) => {
        const [y, m, dd] = date.split('-').map(Number);
        const when = GLib.DateTime.new_local(y, m, dd, 12, 0, 0);
        return {day: i === 0 ? 'Today' : when?.format('%a') ?? '', ...describe(d.weather_code[i]),
            high: Math.round(d.temperature_2m_max[i]), low: Math.round(d.temperature_2m_min[i])};
    }).filter(x => Number.isFinite(x.high) && Number.isFinite(x.low));
    return {temp: Math.round(c.temperature_2m), ...describe(c.weather_code, c.is_day !== 0), place,
        high: days[0]?.high ?? Math.round(c.temperature_2m), low: days[0]?.low ?? Math.round(c.temperature_2m), days, at};
}

const FRESH = 30 * 60000;
const cachePath = GLib.build_filenamev([GLib.get_user_cache_dir(), 'ledge', 'weather.json']);
const keyOf = (w: WeatherConfig) => `${w.lat} ${w.lon} ${w.unit}`;
let saved: {key: string, data: Forecast} | null = null;
let asking: {key: string, promise: Promise<Forecast>} | null = null;

export function lastForecast(w: WeatherConfig): Forecast | null {
    if (!saved) {
        try {
            saved = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(cachePath)[1]));
        } catch {
            saved = null;
        }
    }
    return saved?.key === keyOf(w) ? saved.data : null;
}

export function forecast(w: WeatherConfig): Promise<Forecast> {
    const key = keyOf(w), last = lastForecast(w);
    if (last && Date.now() - last.at < FRESH)
        return Promise.resolve(last);
    if (asking?.key === key)
        return asking.promise;
    const promise = curl(forecastUrl(w)).then(out => {
        const data = readForecast(JSON.parse(out), w.place);
        saved = {key, data};
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(cachePath), 0o700);
            GLib.file_set_contents(cachePath, JSON.stringify(saved));
        } catch {
        }
        return data;
    }).finally(() => {
        if (asking?.key === key)
            asking = null;
    });
    asking = {key, promise};
    return promise;
}
