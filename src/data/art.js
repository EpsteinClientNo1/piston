/* Game art with a fallback chain.
 *
 * Steam's public CDN has fixed file names per app, but not every app has every file: a game may lack its portrait
 * library capsule, and newer apps may only have art under hashed paths that no documented API hands out. A CSS
 * background that 404s paints nothing, which used to leave a flat colour tile with no title and no icon.
 *
 * So each role lists its candidates best first, and `pick` returns the first one not known to have failed. Each URL is
 * probed once with an Image; a failure is remembered and the views re-render (see onArtChange) so the next candidate
 * is used. When every candidate has failed `pick` returns '' and the views draw a placeholder with the game's title
 * and its small Steam icon. Nothing here calls an API: these are CDN file names only.
 */
import { safeUrl } from '../lib/util.js';

const NEW = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps';
const OLD = 'https://cdn.akamai.steamstatic.com/steam/apps';
const ICON = 'https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps';

/* Steam's GetOwnedGames hands back img_icon_url as a 40 character hash; anything else is ignored */
export const iconUrl = (id, hash) => (/^[0-9a-f]{40}$/i.test(String(hash || '')) ? `${ICON}/${+id}/${hash}.jpg` : '');

/* role: 'cover' (portrait tile), 'hero' (wide band on a game page), anything else is a landscape slot */
export function chain(id, role = 'wide', icon = '') {
  id = +id;
  if (!id) return [];
  const a = f => `${NEW}/${id}/${f}`, b = f => `${OLD}/${id}/${f}`;
  const lib = [a('library_600x900.jpg'), b('library_600x900.jpg')];
  const head = [a('header.jpg'), b('header.jpg')];
  const caps = [b('capsule_616x353.jpg'), b('capsule_231x87.jpg')];
  const list = role === 'cover' ? [...lib, ...head, ...caps]
    : role === 'hero' ? [a('library_hero.jpg'), b('library_hero.jpg'), ...head, ...caps]
    : [...head, ...caps, ...lib];
  return icon ? [...list, icon] : list;
}

/* url -> { s: 'wait' | 'ok' | 'bad', at } ; a failure is forgotten after RETRY_MS so a dropped connection heals */
const seen = new Map();
const RETRY_MS = 10 * 60 * 1000;
let listener = null, timer = 0;
export const onArtChange = fn => { listener = fn; };
const changed = () => { if (!timer) timer = setTimeout(() => { timer = 0; if (listener) listener(); }, 80); };

function probe(url) {
  const rec = { s: 'wait', at: Date.now() };
  seen.set(url, rec);
  if (typeof Image === 'undefined') return;
  const img = new Image();
  img.onload = () => { rec.s = 'ok'; };
  img.onerror = () => { rec.s = 'bad'; rec.at = Date.now(); changed(); };
  img.src = url;
}
const failed = url => { const r = seen.get(url); return !!r && r.s === 'bad' && Date.now() - r.at < RETRY_MS; };

export function pick(urls) {
  for (const raw of urls) {
    const u = safeUrl(raw);
    if (!u || failed(u)) continue;
    const r = seen.get(u);
    if (!r || r.s === 'bad') probe(u);
    return u;
  }
  return '';
}

/* the Retry button and a reconnect forget every failure */
export function resetArt() { for (const [u, r] of seen) if (r.s === 'bad') seen.delete(u); changed(); }
