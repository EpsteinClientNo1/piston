import { S } from '../state.js';
import { esc } from '../lib/util.js';
import { ic, btn, row, art, mini } from '../ui/kit.js';
import { store as data, plusOn } from '../data/store/source.js';
import { featuredBlock, tag } from './store-plus.js';
import { LINKS, GENRES, appIdFromText } from '../data/store/links.js';
import { recentSearches, rememberSearch, clearSearches } from '../data/store/recent.js';
import { ids, recentIds } from '../data/source.js';
import { signedIn, needsKey } from '../data/account.js';
import { inTauri } from '../lib/util.js';
import { gm, im } from '../data/model.js';
import { storeGame } from './store-game.js';

const ext = () => ic('ArrowUpRight01Icon', 14).replace('class="eg-icon"', 'class="eg-icon ext"');

/* Steam's own browse pages. Featured rows, sales, charts and prices have no documented data source, so Piston links to
 * the pages instead of drawing its own copies. */
const BROWSE = [
  ['Special offers', 'Tag01Icon', LINKS.specials, 'Discounts, on Steam'],
  ['Top sellers', 'Fire03Icon', LINKS.topSellers, 'What is selling now'],
  ['Most played', 'UserGroupIcon', LINKS.mostPlayed, 'Live player counts'],
  ['New releases', 'SparklesIcon', LINKS.newReleases, 'Just out'],
  ['Upcoming', 'Calendar03Icon', LINKS.upcoming, 'Coming soon'],
];
const browseRow = ([label, icon, url, sub]) => `<button class="deal-row" type="button" data-act="open" data-arg="${esc(url)}">${mini({ hue: 'violet', icon })}<div class="grow"><div class="t3">${esc(label)}</div><div class="cap">${esc(sub)}</div></div>${ext()}</button>`;

/* Wishlist and cart live in the person's Steam account. Piston opens them in the Steam app (Valve's steam:// store
 * links) or on the web; it holds no list of its own and cannot add to either. */
const accountCard = () => `<section class="card pad acct-card" aria-label="Wishlist and cart" id="sec-account">
    <div class="acct-col"><div class="t3">${ic('FavouriteIcon', 16)} Your wishlist</div><div class="cap">Kept by Steam. Piston can open it; adding a game happens on the game’s Steam page.</div>
      <div class="actions">${btn('Open on Steam’s site', { variant: 'raised', trail: 'ArrowUpRight01Icon', act: 'open', arg: LINKS.wishlist })}</div></div>
    <div class="acct-col"><div class="t3">${ic('ShoppingCart01Icon', 16)} Your cart</div><div class="cap">Checkout, wallet and payment stay in Steam. Open the cart in the Steam app or on the web.</div>
      <div class="actions">${btn('Open in the Steam app', { variant: 'raised', act: 'steam', arg: 'cart' })}${btn('On the web', { variant: 'ghost', trail: 'ArrowUpRight01Icon', act: 'open', arg: LINKS.cart })}</div></div>
  </section>`;

/* Genres and tags: each chip opens Steam's page for it. */
const genreCard = () => `<section aria-label="Browse by genre or tag" id="sec-genres"><div class="head"><h2 class="t2">Browse by genre or tag</h2><span class="cap">Opens on Steam</span></div>
    <div class="chips genres">${GENRES.map(g => `<button class="chip chip-btn" type="button" data-act="open" data-arg="${esc(LINKS.tag(g))}">${esc(g)}</button>`).join('')}</div></section>`;

/* ---------- search ---------- */
/* The latest catalogue answer. Search results are written into #sresults directly instead of through a full render, so
 * the input keeps focus while someone types. */
const found = { q: '', status: null, results: [], limit: 24 };
let timer = 0;
const PAGE = 24, MAX = 40;

/* the matched part of a name, marked; plain text when the query is not a literal part of it */
function hl(text, q) {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  return i < 0 || !q ? esc(text) : `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + q.length))}</mark>${esc(text.slice(i + q.length))}`;
}
const hit = (g, cap, q) => `<button class="li srow" type="button" role="option" data-act="sresult" data-arg="${g.id}">${art(g, '', 40)}<div class="grow"><div class="t3">${hl(g.title, q)}</div><div class="cap">${esc(cap)}</div></div>${ic('ArrowRight01Icon', 16)}</button>`;

function localHits(q) {
  const n = q.toLowerCase();
  return ids().map(gm).filter(g => g.sd && g.title.toLowerCase().includes(n)).slice(0, 8);
}

/* what to tell the person when the catalogue could not answer, and what they can do about it */
function catalogueNote(status, q, count) {
  if (status === 'needs_key') {
    const how = !inTauri() ? 'It needs the desktop app, where you sign in with Steam and add your own Web API key.'
      : signedIn() && needsKey() ? 'Add your own Steam Web API key to turn it on.' : 'Sign in with Steam and add your own Web API key to turn it on.';
    const go = !inTauri() ? '' : signedIn() ? btn('Add your key', { variant: 'raised', act: 'keydlg' }) : btn('Sign in with Steam', { variant: 'raised', act: 'signin' });
    return `<div class="li"><div class="grow"><div class="t3">Searching all of Steam is off</div><div class="cap">${how} Until then this searches your library${q ? ' and a number or Steam link opens that game' : ''}.</div>${go ? `<div class="actions" style="margin-top:8px">${go}</div>` : ''}</div></div>`;
  }
  if (status === 'unavailable') return `<div class="li"><div class="grow"><div class="t3">Steam’s game list isn’t reachable</div><div class="cap">Only your library was searched. Check the connection and try again.</div><div class="actions" style="margin-top:8px">${btn('Try again', { variant: 'raised', act: 'sretry' })}</div></div></div>`;
  if (status === 'pending') return `<div class="li" aria-busy="true"><div class="cap grow">Searching Steam…</div></div>`;
  if (status === 'ready' && !count) return `<div class="li"><div class="grow"><div class="t3">No game named “${esc(q)}”</div><div class="cap">Check the spelling, try fewer words, or search on Steam, which also matches tags and publishers.</div></div></div>`;
  return '';
}

function results() {
  const q = S.sq;
  if (!q) return recentBlock();
  const asId = appIdFromText(q);
  const mine = localHits(q).filter(g => g.id !== asId), have = new Set(mine.map(g => g.id));
  if (asId) have.add(asId);
  const cat = found.q === q ? found : { status: 'pending', results: [] };
  const theirs = cat.results.filter(r => !have.has(r.app)).map(r => im({ app: r.app, name: r.name }));
  /* a bare number or a pasted Steam link goes straight to that app: it needs no catalogue and no key */
  const direct = asId ? [(() => { const g = gm(asId); return hit(g.sd ? g : { ...g, title: 'App ' + asId }, g.sd ? 'Steam app ' + asId : 'Open this Steam app by its id', '') ; })()] : [];
  const rows = direct.concat(mine.map(g => hit(g, 'In your library', q)), theirs.map(g => hit(g, 'Steam', q)));
  const count = rows.length;
  const more = cat.status === 'ready' && cat.results.length >= found.limit && found.limit < MAX
    ? `<button class="li srow" type="button" data-act="smore"><span class="grow cap">Showing the best ${found.limit} matches · Show more</span>${ic('ArrowDown01Icon', 16)}</button>` : '';
  const live = cat.status === 'pending' ? '' : `<span class="vh" role="status">${count ? count + (count === 1 ? ' match' : ' matches') : 'No matches'}</span>`;
  return `<div class="card list sres" role="listbox" aria-label="Search results">${live}${rows.join('')}${more}${catalogueNote(cat.status, q, theirs.length + mine.length + direct.length)}
    <button class="li srow" type="button" data-act="sresteam"><span class="mini" style="--h:var(--hue-violet)">${ic('Search01Icon', 15)}</span><div class="grow"><div class="t3">Search all of Steam for “${esc(q)}”</div><div class="cap">Opens Steam’s store search with prices and filters</div></div>${ext()}</button></div>`;
}
/* shown under an empty search box */
function recentBlock() {
  const r = recentSearches();
  if (!r.length) return '';
  return `<div class="recent"><span class="cap">Recent</span>${r.map(x => `<button class="chip chip-btn" type="button" data-act="srecent" data-arg="${esc(x)}">${esc(x)}</button>`).join('')}<button class="link" type="button" data-act="sclear">Clear</button></div>`;
}
const patch = () => { const el = document.getElementById('sresults'); if (el) el.innerHTML = results(); };

async function runSearch(q) {
  const r = await data.search(q, found.limit);
  if (r.stale || q !== S.sq) return;
  Object.assign(found, { q, status: r.status, results: r.results });
  patch();
}
/* called by the shell on every keystroke in #sq */
export function storeSearchInput(value) {
  const q = String(value || '').trim().slice(0, 80);
  if (q !== S.sq) found.limit = PAGE;
  S.sq = q;
  clearTimeout(timer);
  patch();
  if (!S.sq) { found.q = ''; return; }
  timer = setTimeout(() => runSearch(S.sq), 180);
}
/* search-box keys: Enter opens the best match, the arrows walk the list, Escape clears */
export function storeSearchKey(e) {
  const input = e.target;
  const rows = () => [...document.querySelectorAll('#sresults .srow')];
  if (e.key === 'Escape' && input.id === 'sq') { input.value = ''; storeSearchInput(''); return true; }
  if (e.key === 'Enter' && input.id === 'sq') {
    const first = document.querySelector('#sresults .srow[data-act=sresult]');
    if (first) { e.preventDefault(); first.click(); return true; }
    return false;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = rows(); if (!list.length || !input.closest) return false;
    const at = list.indexOf(document.activeElement), next = e.key === 'ArrowDown' ? at + 1 : at - 1;
    if (input.id === 'sq' && e.key === 'ArrowDown') { e.preventDefault(); list[0].focus(); return true; }
    if (at >= 0) { e.preventDefault(); if (next < 0) document.getElementById('sq').focus(); else if (list[next]) list[next].focus(); return true; }
  }
  return false;
}
export const storeActs = {
  /* a result was chosen: remember what was searched for, then open the game's page */
  sresult: (id, go) => { rememberSearch(S.sq); S.sq = ''; found.q = ''; go(id); },
  sresteam: open => { rememberSearch(S.sq); open(LINKS.search(S.sq)); },
  srecent: q => { const el = document.getElementById('sq'); if (el) { el.value = q; el.focus(); } storeSearchInput(q); },
  sclear: () => { clearSearches(); patch(); },
  smore: () => { found.limit = Math.min(MAX, found.limit + PAGE); runSearch(S.sq); },
  sretry: () => { data.retry(); found.q = ''; patch(); runSearch(S.sq); },
};

/* ---------- home ---------- */
const tile = g => `<button class="tile" type="button" data-act="sapp" data-arg="${g.id}">${art(g, 'cover wide', 110)}<span class="t3">${esc(g.title)}</span><span class="cap" style="margin-top:-6px">Reviews, players and news</span></button>`;

export const store = {
  load() {
    if (S.app) return [data.loadApp(S.app), data.loadNews(S.app, 3).catch(() => {}), data.loadReviews(S.app).catch(() => {}), data.loadPlayers(S.app).catch(() => {}), ...(data.caps.description ? [data.loadDetails(S.app).catch(() => {})] : [])];
    if (S.sq && found.q !== S.sq) storeSearchInput(S.sq);
    return data.caps.shelves ? [data.loadFeatured().catch(() => {})] : [];
  },
  side() {
    const r = (id, label, icon) => row(label, { lead: ic(icon), act: 'storesec', arg: id, on: !S.app && (S.storeSec || 'search') === id });
    return `<div class="sec">Store</div>
      ${r('search', 'Find a game', 'Search01Icon')}${data.caps.shelves ? r('featured', 'Featured', 'SparklesIcon') : ''}${r('library', signedIn() ? 'From your library' : 'Starter games', 'GameController03Icon')}${r('genres', 'Genres and tags', 'Tag01Icon')}${r('account', 'Wishlist and cart', 'FavouriteIcon')}
      <div class="sec">On Steam</div>
      ${BROWSE.map(([label, icon, url]) => row(label, { lead: ic(icon), right: ext(), act: 'open', arg: url })).join('')}
      ${row('Steam store', { lead: ic('Store01Icon'), right: ext(), act: 'open', arg: LINKS.home })}
      ${row('Community', { lead: ic('UserGroupIcon'), right: ext(), act: 'open', arg: 'https://steamcommunity.com/' })}
      <div class="side-card"><div class="cap">${plusOn() ? `${tag()} Plus is on: prices, descriptions and screenshots come from Steam’s store website, not a documented API.` : 'Piston shows reviews, player counts and news for any game. Prices, descriptions, screenshots, buying and wishlists are on Steam, one click away.'} Piston has no account or checkout of its own.</div>
        <div class="actions" style="margin-top:8px">${btn('Experimental features…', { variant: 'ghost', act: 'exp' })}</div></div>`;
  },
  stage() {
    if (S.app) return storeGame(S.app);
    const src = [...new Set([...recentIds(), ...ids()])].slice(0, 8).map(gm).filter(g => g.sd);
    const hue = { hue: 'violet', icon: 'Store01Icon', sd: null };
    return `<div class="page">
      <div class="head"><h1 class="t1">Store</h1></div>
      <div class="storebar" id="sec-search"><label class="eg-search"><span class="eg-search__pill">${ic('Search01Icon')}<input id="sq" class="eg-search__input" type="search" placeholder="Search by name, or paste a Steam link or app id" aria-label="Search for a game" autocomplete="off" spellcheck="false" maxlength="80" value="${esc(S.sq)}"></span></label></div>
      <div id="sresults" aria-live="polite">${results()}</div>
      <section class="card promo" aria-label="Steam store" style="margin-top:20px">
        ${art(hue, 'promo-art', 150, `<div style="position:relative"><div class="kicker">Steam store</div><p class="big" style="margin-top:8px">Find your next game</p><p class="muted" style="margin:10px 0 0;max-width:46ch">${plusOn() ? 'Reviews, player counts and news come from Steam’s documented data. Prices, screenshots and descriptions are Plus data from Steam’s store website, marked unofficial.' : 'Piston shows what Steam shares with apps: reviews, player counts and news. Descriptions, prices, screenshots and system requirements open on Steam’s own page.'}</p></div>
          <div class="actions" style="position:relative;margin-top:8px">${btn('Open the Steam store', { variant: 'primary', trail: 'ArrowUpRight01Icon', act: 'open', arg: LINKS.home })}${btn('Open it in the Steam app', { variant: 'raised', act: 'steam', arg: 'storehome' })}</div>`)}
        <div class="side-deals"><div class="sec" style="margin:14px 4px 6px">Browse on Steam</div>${BROWSE.map(browseRow).join('')}</div>
      </section>
      ${data.caps.shelves ? `<div style="margin-top:28px">${featuredBlock()}</div>` : ''}
      ${src.length ? `<div class="head" id="sec-library"><h2 class="t2">${signedIn() ? 'From your library' : 'Starter games'}</h2></div><div class="deals">${src.map(tile).join('')}</div>` : `<div class="head" id="sec-library"><h2 class="t2">${signedIn() ? 'From your library' : 'Starter games'}</h2></div><div class="card empty-card"><div class="t3">${signedIn() ? 'No games to show yet' : 'Nothing here yet'}</div><div class="cap">${signedIn() ? 'Your owned games appear here once they load.' : 'Games you add to your library show up here.'}</div></div>`}
      <div style="margin-top:28px">${genreCard()}</div>
      <div style="margin-top:28px">${accountCard()}</div>
      <div class="head"><span class="cap">Art loads from Steam’s servers and belongs to its owners. Steam is a trademark of Valve Corporation; Piston isn’t made or endorsed by Valve.</span></div>
    </div>`;
  },
};
