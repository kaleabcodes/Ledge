// Spotify song addresses, offline: QUICK_ACCESS_CONFIG_DIR=$(mktemp -d) gjs -m tests/spotify.js
import System from 'system';
import {connected, uriOf} from '../spotify.js';

let failed = 0;
const check = (name, ok) => { print(ok ? 'ok  ' : 'FAIL', name); failed += ok ? 0 : 1; };
check('song address from Spotify', uriOf({track: '/com/spotify/track/6rqhFgbbKwnb9MLmUQDhG6'}) === 'spotify:track:6rqhFgbbKwnb9MLmUQDhG6');
check('other players have none', uriOf({track: '/org/chromium/MediaPlayer2/TrackList/1'}) === null && uriOf({}) === null);
check('not connected until you sign in', !connected());
print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
