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
 *
 * In the desktop app the picture is not loaded from the CDN directly. `routed` turns a CDN URL into a piston-art:// one
 * that Rust answers from its art cache (src-tauri/src/artcache.rs), so a cover that was shown once still shows with no
 * network. In a plain browser (npm run dev) the CDN URL is used as it is.
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import { safeUrl, inTauri } from '../lib/util.js';

const NEW = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps';
const OLD = 'https://cdn.akamai.steamstatic.com/steam/apps';
const ICON = 'https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps';

/* CDN base -> the short host key Rust expects (artcache.rs `Host`) */
const ROUTES = [[NEW, 'n'], [OLD, 'o'], [ICON, 'i']];
export function routed(url) {
  if (!url || !inTauri() || typeof window.__TAURI_INTERNALS__.convertFileSrc !== 'function') return url;
  for (const [base, key] of ROUTES) {
    if (!url.startsWith(base + '/')) continue;
    const rest = url.slice(base.length + 1);
    if (/^\d+\/[\w.]+$/.test(rest)) return convertFileSrc(`${key}/${rest}`, 'piston-art');
  }
  return url;
}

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
    const cdn = safeUrl(raw), u = cdn && routed(cdn);
    if (!u || failed(u)) continue;
    const r = seen.get(u);
    if (!r || r.s === 'bad') probe(u);
    return u;
  }
  return '';
}

/* the Retry button and a reconnect forget every failure */
export function resetArt() { for (const [u, r] of seen) if (r.s === 'bad') seen.delete(u); changed(); }

/* ---------- saving covers for offline use ----------
 * Showing a cover saves it (artcache.rs), so this only asks for the ones that have not been shown yet: a cover for
 * every game in the library, one at a time per worker, walking the same fallback chain as the library does. It stops
 * at the first file that loads. Nothing is fetched that the library would not fetch anyway. */
export const warm = { state: 'idle', done: 0, total: 0, found: 0 };
let warmRun = 0;
const load = u => new Promise(res => {
  const img = new Image(), t = setTimeout(() => { img.src = ''; res(false); }, 15000);
  img.onload = () => { clearTimeout(t); res(true); };
  img.onerror = () => { clearTimeout(t); res(false); };
  img.src = u;
});
export async function warmCovers(ids, tick = () => {}) {
  if (warm.state === 'running') return;
  const run = ++warmRun, queue = [...new Set(ids.map(Number))].filter(Boolean);
  Object.assign(warm, { state: 'running', done: 0, total: queue.length, found: 0 });
  tick();
  const worker = async () => {
    while (run === warmRun && queue.length) {
      const id = queue.shift();
      for (const raw of chain(id, 'cover')) {
        const cdn = safeUrl(raw), u = cdn && routed(cdn);
        if (u && await load(u)) { warm.found++; break; }
        if (run !== warmRun) return;
      }
      warm.done++;
      tick();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (run === warmRun) { warm.state = 'done'; tick(); }
}
export function stopWarm() { warmRun++; if (warm.state === 'running') warm.state = 'stopped'; }
