/* Strict store source: documented Steam data only.
 *
 *   catalogue search   IStoreService/GetAppList            (Rust, needs the person's own Web API key)
 *   news               ISteamNews/GetNewsForApp            (no key)
 *   review summary     IUserReviewsService/GetAppReviews   (no key)
 *   players now        ISteamUserStats/GetNumberOfCurrentPlayers (no key)
 *   art                Steam CDN, fixed library file names
 *
 * Descriptions, prices, screenshots, trailers, tags and system requirements have no documented source, so this
 * source never fills them; the views send the person to Steam's own page for those.
 *
 * Rust (src-tauri/src/store.rs, steam.rs) fetches and caches the raw payloads. In a plain browser (npm run dev) the
 * documented keyless calls go through the Vite proxy instead; catalogue search needs the desktop app.
 */
import { invoke } from '@tauri-apps/api/core';
import { safeUrl, inTauri } from '../../lib/util.js';
import { pickNews } from '../../lib/news.js';
import { bump } from '../version.js';
import { ownedEntry } from '../account.js';
import { STARTER } from './starter.js';

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('steam answered ' + r.status);
  return r.json();
}
const API = '/steam-api';
const input = o => encodeURIComponent(JSON.stringify(o));
const DEV = {
  async steam_news({ appid, count }) {
    const v = await getJson(`${API}/ISteamNews/GetNewsForApp/v2/?appid=${appid}&count=${count}&maxlength=0&format=json`);
    return v.appnews.newsitems;
  },
  async store_reviews({ appid }) {
    const v = await getJson(`${API}/IUserReviewsService/GetAppReviews/v1/?input_json=${input({ appid, filter: 0, day_range: 0, num_per_page: 5 })}`);
    const q = v.response.query_summary || {};
    return {
      summary: { total: q.total_reviews || 0, positive: q.total_positive || 0, negative: q.total_negative || 0, score: q.review_score || 0, label: q.review_score_desc || '' },
      reviews: (v.response.reviews || []).map(r => ({ id: String(r.recommendationid), up: !!r.voted_up, text: String(r.review || '').slice(0, 600), votesUp: r.votes_up || 0, votesFunny: r.votes_funny || 0, minutesAtReview: (r.author && r.author.playtime_at_review) || 0, created: r.timestamp_created || 0, earlyAccess: !!r.written_during_early_access, free: !!r.received_for_free })),
    };
  },
  async store_players({ appid }) {
    const v = await getJson(`${API}/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${appid}`);
    if (v.response && v.response.result === 1 && Number.isInteger(v.response.player_count)) return v.response.player_count;
    throw new Error('steam returned no data');
  },
  store_search: async () => ({ status: 'needs_key', results: [], known: 0 }),
  store_names: async () => ({}),
};
const ipc = (cmd, args) => (inTauri() ? invoke(cmd, args) : DEV[cmd](args || {}));

const CDN = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps';
export const ASSET = app => `${CDN}/${app}`;

/* ---------- names ---------- */
const names = new Map(STARTER);
/* a name from the person's own library wins; then what the catalogue or the starter set told us */
const nameOf = id => (ownedEntry(id) && ownedEntry(id).name) || names.get(+id) || '';

/* ---------- loaders: cache, one request in flight per key, failures remembered until retry() ---------- */
export function loader(fetch, store = x => x) {
  const ok = new Map(), bad = new Set(), wait = new Map();
  return {
    get: k => (ok.has(+k) ? ok.get(+k) : null),
    has: k => ok.has(+k),
    failed: k => bad.has(+k),
    reset: () => bad.clear(),
    load(k, ...rest) {
      k = +k;
      if (ok.has(k)) return Promise.resolve(ok.get(k));
      if (bad.has(k)) return Promise.reject(new Error('failed earlier'));
      if (!wait.has(k)) wait.set(k, fetch(k, ...rest).then(raw => { const v = store(raw, ...rest); ok.set(k, v); bump(); return v; }).catch(e => { bad.add(k); bump(); throw e; }).finally(() => wait.delete(k)));
      return wait.get(k);
    },
  };
}

/* ---------- apps: a name and Steam's art, nothing else ---------- */
const build = (id, name) => ({
  app: id, name,
  header: `${ASSET(id)}/header.jpg`, capsule: `${ASSET(id)}/library_600x900.jpg`, hero: `${ASSET(id)}/library_hero.jpg`, logo: `${ASSET(id)}/logo.png`,
});
const apps = new Map();
const getApp = id => {
  id = +id;
  const name = nameOf(id);
  if (!name) return apps.get(id) || null;
  const known = apps.get(id);
  if (!known || known.name !== name) apps.set(id, build(id, name));
  return apps.get(id);
};
const appWait = new Map();
function loadApp(id) {
  id = +id;
  const have = getApp(id);
  if (have) return Promise.resolve(have);
  if (!appWait.has(id)) appWait.set(id, ipc('store_names', { appids: [id] }).catch(() => ({}))
    .then(found => {
      if (found && found[id]) names.set(id, String(found[id]));
      const a = getApp(id) || (apps.set(id, build(id, 'App ' + id)), apps.get(id));
      bump();
      return a;
    }).finally(() => appWait.delete(id)));
  return appWait.get(id);
}
const loadApps = ids => Promise.allSettled(ids.map(loadApp));

/* ---------- news ---------- */
const NEWS_TYPES = [[/patch|hotfix|update|changelog|fix|notes/i, 'patch'], [/event|festival|sale|free weekend|giveaway/i, 'event']];
const clean = s => String(s || '')
  .replace(/\{STEAM_CLAN_IMAGE\}\S*/g, ' ').replace(/\[\/?[a-z0-9*]+(=[^\]]*)?\]/gi, ' ')
  .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
export function normalizeNews(i) {
  const hay = i.title + ' ' + (i.feedlabel || '');
  const type = (NEWS_TYPES.find(([re]) => re.test(hay)) || [0, 'news'])[1];
  const t = clean(i.contents);
  return { id: i.gid, title: clean(i.title), url: safeUrl(i.url), date: i.date, type, text: t.length > 280 ? t.slice(0, 277).trimEnd() + '…' : t, label: i.feedlabel || '', feed: i.feedname || '' };
}
/* Steam returns items in every language its feeds hold, so ask for a few times more than shown and keep the ones the person can read */
const NEWS_SHOWN = 8;
const newsL = loader((id, count) => ipc('steam_news', { appid: id, count: Math.min(30, (count || NEWS_SHOWN) * 3) }), (raw, count) => pickNews(raw.map(normalizeNews), count || NEWS_SHOWN));

/* ---------- reviews and players ---------- */
const nn = v => (Number.isFinite(+v) ? +v : 0);
export function normalizeReviews(raw) {
  const s = raw.summary || {}, positive = nn(s.positive), negative = nn(s.negative), rated = positive + negative;
  return {
    total: nn(s.total), positive, negative, label: String(s.label || ''),
    pct: rated ? Math.round((positive / rated) * 100) : null,
    list: (raw.reviews || []).map(r => ({
      id: String(r.id), up: !!r.up, text: String(r.text || ''), helpful: nn(r.votesUp), funny: nn(r.votesFunny),
      hours: Math.round((nn(r.minutesAtReview) / 60) * 10) / 10, created: nn(r.created), early: !!r.earlyAccess, free: !!r.free,
    })).filter(r => r.text),
  };
}
const reviewsL = loader(id => ipc('store_reviews', { appid: id }), normalizeReviews);
const playersL = loader(id => ipc('store_players', { appid: id }), n => nn(n));

/* ---------- catalogue search ---------- */
let searchSeq = 0;
async function search(q, limit = 24) {
  q = String(q || '').trim();
  if (!q) return { status: 'ready', results: [] };
  const mine = ++searchSeq;
  let r;
  try { r = await ipc('store_search', { query: q, limit }); } catch { return { status: 'unavailable', results: [], stale: mine !== searchSeq }; }
  const results = (r.results || []).map(x => ({ app: +x.appid, name: String(x.name) }));
  for (const x of results) if (!names.has(x.app)) names.set(x.app, x.name);
  return { status: r.status || 'ready', results, stale: mine !== searchSeq };
}

/* a name another source learned (plus mode reads one off a store page or a featured row); the library's own name still wins */
function learnName(id, name) {
  id = +id; name = String(name || '').trim();
  if (id > 0 && name && !names.has(id)) { names.set(id, name); bump(); }
}

export const strict = {
  id: 'strict',
  caps: { catalogue: true, shelves: false, prices: false, media: false, description: false },
  search, getApp, loadApp, loadApps, learnName,
  appFailed: () => false,
  getNews: id => newsL.get(id), loadNews: (id, count = 8) => newsL.load(id, count), newsFailed: id => newsL.failed(id),
  getReviews: id => reviewsL.get(id), loadReviews: id => reviewsL.load(id), reviewsFailed: id => reviewsL.failed(id),
  getPlayers: id => playersL.get(id), loadPlayers: id => playersL.load(id), playersFailed: id => playersL.failed(id),
  retry() { newsL.reset(); reviewsL.reset(); playersL.reset(); },
};
