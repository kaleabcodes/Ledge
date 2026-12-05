// Lyrics parsing and choosing, offline: gjs -m tests/lyrics.js
import System from 'system';
import {latin, lineAt, parseLrc, pick, plainTitle, skeleton} from '../src/lyrics.js';

let failed = 0;
const check = (name, ok, got = '') => { print(ok ? 'ok' : 'FAIL', name, ok ? '' : got); failed += ok ? 0 : 1; };
const lines = parseLrc('[ar: x]\n[00:12.50] First\n[00:05.00]\n[01:02.25][01:30.00] Twice\nno time');
check('parses timed lines', lines.length === 4 && lines[0].time === 5e6 && lines[1].text === 'First' && lines[2].time === 62.25e6, JSON.stringify(lines));
check('a line can come back', lines[3].text === 'Twice' && lines[3].time === 90e6);
check('line at a time', lineAt(lines, 0) === -1 && lineAt(lines, 13e6) === 1 && lineAt(lines, 100e6) === 3);
check('drops feat.', plainTitle('KANTE (feat. Fave)') === 'KANTE' && plainTitle('Song [ft. X] - Live') === 'Song');
check('keeps other brackets', plainTitle('Love (Remix)') === 'Love (Remix)');
const r = pick([{duration: 300, syncedLyrics: '[00:01.00] far'}, {duration: 201, plainLyrics: 'plain'}, {duration: 199, syncedLyrics: '[00:01.00] near'}], 200);
check('timed lyrics nearest the length', r.synced && r.lines[0].text === 'near', JSON.stringify(r));
check('plain when no timed', pick([{duration: 200, plainLyrics: 'a\nb'}], 200).lines.length === 2);
check('instrumental', pick([{duration: 200, instrumental: true}], 200).instrumental === true);
check('nothing', pick([], 200) === null && pick(null, 200) === null);
check('spellings match', skeleton('Debezizesh') === skeleton('Debzezesh') && skeleton('Debzizeshe') === skeleton('Debzezesh') && skeleton('Love') !== skeleton('Lake (feat. X)'));
check('tells scripts apart', latin('Melke yeshare ♪') && latin('Café déjà') && !latin('መልክን የሻረዉ'));
const amharic = pick([{duration: 386, syncedLyrics: '[00:16.55] Melke yeshare'}, {duration: 388, syncedLyrics: '[00:16.96] መልክን የሻረዉ'}], 386);
check('own script before spelled out', amharic.lines[0].text === 'መልክን የሻረዉ', JSON.stringify(amharic));
check('own script even when plain', pick([{duration: 386, syncedLyrics: '[00:01.00] Melke'}, {duration: 386, plainLyrics: 'መልክን'}], 386).lines[0].text === 'መልክን');
print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
