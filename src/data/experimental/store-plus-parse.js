/* Plus mode: turns the raw `appdetails` and `featuredcategories` payloads (plus.rs hands them over unchanged) into the
 * small shapes the views use. Pure functions, no network. UNOFFICIAL data: every field is optional on purpose, and a
 * missing field means "don't draw it", never a made-up value. */
import { safeUrl } from '../../lib/util.js';

const doc = html => new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html').body;
const text = n => (n.textContent || '').replace(/\s+/g, ' ').trim();
const plain = html => text(doc(html));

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

const num = v => (Number.isFinite(+v) ? +v : 0);
const names = list => (Array.isArray(list) ? list : []).map(x => String((x && x.description) || '')).filter(Boolean);

/* appdetails data -> details. The price is in cents of the store's currency (the US store, USD). */
export function normalizeDetails(d) {
  const p = d.price_overview, rel = d.release_date || {};
  const pc = d.pc_requirements && !Array.isArray(d.pc_requirements) ? d.pc_requirements : {};
  const web = String(d.website || '');
  return {
    app: num(d.steam_appid), name: String(d.name || ''), type: String(d.type || ''),
    free: !!d.is_free, age: num(d.required_age),
    short: plain(d.short_description), about: htmlToBlocks(d.about_the_game || d.detailed_description),
    dev: Array.isArray(d.developers) ? d.developers.map(String) : [], pub: Array.isArray(d.publishers) ? d.publishers.map(String) : [],
    genres: names(d.genres), cats: names(d.categories),
    release: String(rel.date || ''), soon: !!rel.coming_soon,
    meta: num(d.metacritic && d.metacritic.score),
    plat: ['windows', 'mac', 'linux'].filter(k => d.platforms && d.platforms[k]),
    site: safeUrl(web) || (/^http:\/\//.test(web) ? safeUrl(web.replace(/^http:/, 'https:')) : ''),
    min: parseReqs(pc.minimum), rec: parseReqs(pc.recommended), langs: parseLangs(d.supported_languages),
    ach: num(d.achievements && d.achievements.total), dlc: Array.isArray(d.dlc) ? d.dlc.length : 0,
    notes: d.content_descriptors && d.content_descriptors.notes ? plain(d.content_descriptors.notes) : '',
    movies: Array.isArray(d.movies) ? d.movies.length : 0,
    trailerThumb: safeUrl(d.movies && d.movies[0] && d.movies[0].thumbnail),
    price: p && Number.isFinite(+p.final) ? { initial: num(p.initial) / 100, final: num(p.final) / 100, off: num(p.discount_percent), currency: String(p.currency || 'USD') } : null,
    shots: (Array.isArray(d.screenshots) ? d.screenshots : []).map(s => ({ full: safeUrl(s.path_full), thumb: safeUrl(s.path_thumbnail) })).filter(s => s.full),
  };
}

/* one featured row item. An unreleased item comes with a final price of 0 and no original price: "no price yet", not free. */
export function normalizeItem(i) {
  const was = i.original_price != null ? num(i.original_price) / 100 : null;
  return {
    app: num(i.id), name: String(i.name || ''),
    off: i.discounted ? num(i.discount_percent) : 0,
    was,
    now: i.original_price == null && !i.final_price ? null : num(i.final_price) / 100,
    plat: ['windows', 'mac', 'linux'].filter(k => i[k + '_available']),
    ends: num(i.discount_expiration),
  };
}

/* featuredcategories -> the four rows, each de-duplicated (Steam repeats items inside a row) */
export function normalizeFeatured(raw) {
  const list = k => {
    const seen = new Set();
    return ((raw[k] && raw[k].items) || []).filter(i => i && i.id && i.name && !seen.has(i.id) && seen.add(i.id)).map(normalizeItem);
  };
  return { specials: list('specials'), top: list('top_sellers'), fresh: list('new_releases'), soon: list('coming_soon') };
}
