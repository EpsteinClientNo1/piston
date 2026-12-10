/* Steam data layer.
 *
 * Rust (src-tauri/src/steam.rs) fetches and caches the raw public payloads; this module turns them into the
 * small shapes the views use and keeps an in-memory cache so a view can render synchronously from whatever
 * has arrived and re-render when more does.
 */
import { invoke } from '@tauri-apps/api/core';
import { safeUrl, inTauri } from '../lib/util.js';
import { bump } from './version.js';

/* Inside the app, Rust does the fetching (src-tauri/src/steam.rs). In a plain browser (npm run dev) the same three
 * calls go through the Vite dev server, which proxies Steam's public endpoints so CORS does not get in the way.
 * Nothing is cached on disk in that mode. */
async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('steam answered ' + r.status);
  return r.json();
}
const DEV = {
  async steam_app_details({ appid }) {
    const v = await getJson(`/steam-store/api/appdetails?appids=${appid}&cc=us&l=en`);
    if (!v[appid] || !v[appid].success) throw new Error('steam returned no data');
    return v[appid].data;
  },
  steam_featured: () => getJson('/steam-store/api/featuredcategories?cc=us&l=en'),
  async steam_news({ appid, count }) {
    const v = await getJson(`/steam-api/ISteamNews/GetNewsForApp/v2/?appid=${appid}&count=${count}&maxlength=0&format=json`);
    return v.appnews.newsitems;
  },
};
const ipc = (cmd, args) => (inTauri() ? invoke(cmd, args) : DEV[cmd](args || {}));

export const ASSET = app => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${app}`;

/* ---------- raw HTML from the store API -> plain structures ---------- */
const doc = html => new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html').body;
const text = n => (n.textContent || '').replace(/\s+/g, ' ').trim();

/* "About this game" arrives as store HTML. Keep headings, lists and paragraphs; drop media, links and styling. */
export function htmlToBlocks(html) {
  const out = []; let buf = '';
  const flush = () => { const t = buf.replace(/\s+/g, ' ').trim(); if (t) out.push({ p: t }); buf = ''; };
  const walk = n => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) { buf += c.nodeValue; continue; }
      if (c.nodeType !== 1) continue;
      const tag = c.tagName.toLowerCase();
      if (/^(img|video|source|script|style|iframe|svg)$/.test(tag)) continue;
      if (tag === 'br') { flush(); continue; }
      if (/^h[1-6]$/.test(tag)) { flush(); const t = text(c); if (t) out.push({ h: t }); continue; }
      if (tag === 'ul' || tag === 'ol') { flush(); const li = [...c.querySelectorAll('li')].map(text).filter(Boolean); if (li.length) out.push({ li }); continue; }
      if (/^(p|div|section|blockquote)$/.test(tag)) { flush(); walk(c); flush(); continue; }
      walk(c);
    }
  };
  walk(doc(html)); flush();
  return out;
}

/* pc_requirements.minimum is "<strong>Minimum:</strong><br><ul><li><strong>OS *:</strong> Windows 7</li>..." */
export function parseReqs(html) {
  if (!html) return [];
  return [...doc(html).querySelectorAll('li')].map(li => {
    const k = li.querySelector('strong');
    const key = k ? text(k).replace(/\s*\*?\s*:?\s*$/, '') : '';
    if (k) k.remove();
    return [key, text(li)];
  }).filter(r => r[1]);
}

/* "English<strong>*</strong>, French, ...<br><strong>*</strong>languages with full audio support" */
export function parseLangs(html) {
  if (!html) return [];
  return String(html).split(/<br\s*\/?>/i)[0].split(',').map(s => s.trim()).filter(Boolean)
    .map(s => ({ l: text(doc(s.replace(/<strong>\*<\/strong>/gi, ''))), audio: /<strong>\*<\/strong>/i.test(s) })).filter(x => x.l);
}

const plain = html => text(doc(html));

/* ---------- appdetails -> app ---------- */
export function normalizeApp(d) {
  const app = d.steam_appid, p = d.price_overview, rel = d.release_date || {};
  const pcReq = d.pc_requirements && !Array.isArray(d.pc_requirements) ? d.pc_requirements : {};
  return {
    app,
    name: d.name,
    free: !!d.is_free,
    age: +d.required_age || 0,
    short: plain(d.short_description),
    about: htmlToBlocks(d.about_the_game || d.detailed_description),
    dev: d.developers || [],
    pub: d.publishers || [],
    genres: (d.genres || []).map(g => g.description),
    cats: (d.categories || []).map(c => c.description),
    release: rel.date || '',
    soon: !!rel.coming_soon,
    meta: (d.metacritic && d.metacritic.score) || 0,
    plat: ['windows', 'mac', 'linux'].filter(k => d.platforms && d.platforms[k]),
    site: safeUrl(d.website) || (/^http:\/\//.test(d.website || '') ? d.website.replace(/^http:/, 'https:') : ''),
    min: parseReqs(pcReq.minimum),
    rec: parseReqs(pcReq.recommended),
    langs: parseLangs(d.supported_languages),
    recs: (d.recommendations && d.recommendations.total) || 0,
    ach: (d.achievements && d.achievements.total) || 0,
    dlc: (d.dlc || []).length,
    notes: d.content_descriptors && d.content_descriptors.notes ? plain(d.content_descriptors.notes) : '',
    movies: (d.movies || []).length,
    price: p ? { initial: p.initial / 100, final: p.final / 100, off: p.discount_percent } : null,
    shots: (d.screenshots || []).map(s => ({ full: safeUrl(s.path_full), thumb: safeUrl(s.path_thumbnail) })).filter(s => s.full),
    trailerThumb: safeUrl(d.movies && d.movies[0] && d.movies[0].thumbnail),
    /* header comes from the API; the library art follows Steam's fixed file names and falls back to the header */
    header: safeUrl(d.header_image),
    capsule: `${ASSET(app)}/library_600x900.jpg`,
    hero: `${ASSET(app)}/library_hero.jpg`,
    logo: `${ASSET(app)}/logo.png`,
  };
}

/* ---------- featuredcategories -> store items ---------- */
export function normalizeItem(i) {
  return {
    app: i.id,
    name: i.name,
    off: i.discounted ? i.discount_percent : 0,
    /* unreleased items come with a final price of 0 and no original price: that is "no price yet", not free */
    was: i.original_price != null ? i.original_price / 100 : null,
    now: i.original_price == null && !i.final_price ? null : i.final_price / 100,
    plat: ['windows', 'mac', 'linux'].filter(k => i[k + '_available']),
    header: safeUrl(i.header_image),
    ends: i.discount_expiration || 0,
    hero: `${ASSET(i.id)}/library_hero.jpg`,
  };
}

/* ---------- news ---------- */
const NEWS_TYPES = [[/patch|hotfix|update|changelog|fix|notes/i, 'patch'], [/event|festival|sale|free weekend|giveaway/i, 'event']];
const clean = s => String(s || '')
  .replace(/\{STEAM_CLAN_IMAGE\}\S*/g, ' ').replace(/\[\/?[a-z0-9*]+(=[^\]]*)?\]/gi, ' ')
  .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
export function normalizeNews(i) {
  const hay = i.title + ' ' + (i.feedlabel || '');
  const type = (NEWS_TYPES.find(([re]) => re.test(hay)) || [0, 'news'])[1];
  const t = clean(i.contents);
  return { id: i.gid, title: clean(i.title), url: safeUrl(i.url), date: i.date, type, text: t.length > 280 ? t.slice(0, 277).trimEnd() + '…' : t, label: i.feedlabel || '' };
}

/* ---------- caches ---------- */
const apps = new Map(), appWait = new Map(), newsC = new Map(), newsWait = new Map(), appFail = new Set();
let featuredC = null, featuredWait = null, featuredFail = false;

export const getApp = id => apps.get(+id) || null;
export const getNews = id => newsC.get(+id) || null;
export const getFeatured = () => featuredC;
/* true once a lookup has failed (offline, rate limited, not a store app); retry() clears it */
export const appFailed = id => appFail.has(+id);
export const featuredFailed = () => featuredFail;
export const retry = () => { appFail.clear(); featuredFail = false; };

export function loadApp(id) {
  id = +id;
  if (apps.has(id)) return Promise.resolve(apps.get(id));
  if (appFail.has(id)) return Promise.reject(new Error('failed earlier'));
  if (!appWait.has(id)) appWait.set(id, ipc('steam_app_details', { appid: id }).then(raw => { const a = normalizeApp(raw); apps.set(id, a); bump(); return a; }).catch(e => { appFail.add(id); bump(); throw e; }).finally(() => appWait.delete(id)));
  return appWait.get(id);
}
export const loadApps = ids => Promise.allSettled(ids.map(loadApp));

export function loadNews(id, count = 8) {
  id = +id;
  if (newsC.has(id)) return Promise.resolve(newsC.get(id));
  if (!newsWait.has(id)) newsWait.set(id, ipc('steam_news', { appid: id, count }).then(raw => { const n = raw.map(normalizeNews); newsC.set(id, n); bump(); return n; }).finally(() => newsWait.delete(id)));
  return newsWait.get(id);
}

export function loadFeatured() {
  if (featuredC) return Promise.resolve(featuredC);
  if (featuredFail) return Promise.reject(new Error('failed earlier'));
  if (!featuredWait) featuredWait = ipc('steam_featured').then(raw => {
    const seen = new Set();
    const list = k => ((raw[k] && raw[k].items) || []).filter(i => i && i.id && i.name && !seen.has(k + i.id) && seen.add(k + i.id)).map(normalizeItem);
    featuredC = { specials: list('specials'), top: list('top_sellers'), fresh: list('new_releases'), soon: list('coming_soon') };
    bump();
    return featuredC;
  }).catch(e => { featuredFail = true; bump(); throw e; }).finally(() => { featuredWait = null; });
  return featuredWait;
}
