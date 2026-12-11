import { S } from '../state.js';
import { esc } from '../lib/util.js';
import { ic, btn, row, art, mini } from '../ui/kit.js';
import { store as data } from '../data/store/source.js';
import { LINKS } from '../data/store/links.js';
import { ids, recentIds } from '../data/source.js';
import { signedIn } from '../data/account.js';
import { gm } from '../data/model.js';
import { storeGame } from './store-game.js';

const ext = () => ic('ArrowUpRight01Icon', 14).replace('class="eg-icon"', 'class="eg-icon ext"');

/* Steam's own browse pages. Featured rows, sales, tags and prices have no documented data source, so Piston links to
 * the pages instead of drawing its own copies. */
const BROWSE = [
  ['Special offers', 'Tag01Icon', LINKS.specials, 'Discounts, on Steam'],
  ['Top sellers', 'Fire03Icon', LINKS.topSellers, 'What is selling now'],
  ['New releases', 'SparklesIcon', LINKS.newReleases, 'Just out'],
  ['Upcoming', 'Calendar03Icon', LINKS.upcoming, 'Coming soon'],
  ['Your wishlist', 'FavouriteIcon', LINKS.wishlist, 'Opens when you are signed in on the web'],
  ['Your cart', 'ShoppingCart01Icon', LINKS.cart, 'Checkout is on Steam'],
];
const browseRow = ([label, icon, url, sub]) => `<button class="deal-row" type="button" data-act="open" data-arg="${esc(url)}">${mini({ hue: 'violet', icon })}<div class="grow"><div class="t3">${esc(label)}</div><div class="cap">${esc(sub)}</div></div>${ext()}</button>`;

/* ---------- search ---------- */
/* The latest catalogue answer. Search results are written into #sresults directly instead of through a full render, so
 * the input keeps focus while someone types. */
const found = { q: '', status: null, results: [] };
let timer = 0;

const hit = (g, cap) => `<button class="li srow" type="button" data-act="sapp" data-arg="${g.id}">${art(g, '', 40)}<div class="grow"><div class="t3">${esc(g.title)}</div><div class="cap">${esc(cap)}</div></div>${ic('ArrowRight01Icon', 16)}</button>`;

function localHits(q) {
  const n = q.toLowerCase();
  return ids().map(gm).filter(g => g.sd && g.title.toLowerCase().includes(n)).slice(0, 8);
}

function results() {
  const q = S.sq;
  if (!q) return '';
  const mine = localHits(q), have = new Set(mine.map(g => g.id));
  const cat = found.q === q ? found : { status: 'pending', results: [] };
  const theirs = cat.results.filter(r => !have.has(r.app)).map(r => gm(r.app).sd ? gm(r.app) : { id: r.app, hue: 'gray', title: r.name, sd: null });
  const rows = mine.map(g => hit(g, 'In your library')).concat(theirs.map(g => hit(g, 'Steam')));
  const msg = {
    pending: '',
    needs_key: 'Searching all of Steam needs your own Steam Web API key. Sign in with Steam from the account button and add your key there. Until then it searches your library.',
    unavailable: 'Steam’s game list isn’t reachable right now, so only your library was searched.',
    ready: rows.length ? '' : `No game named “${esc(q)}”.`,
  }[cat.status] || '';
  return `<div class="card list sres">${rows.join('')}
    ${msg ? `<div class="li"><div class="cap grow">${msg}</div></div>` : ''}
    <button class="li srow" type="button" data-act="open" data-arg="${esc(LINKS.search(q))}"><span class="mini" style="--h:var(--hue-violet)">${ic('Search01Icon', 15)}</span><div class="grow"><div class="t3">Search all of Steam for “${esc(q)}”</div><div class="cap">Opens Steam’s store search with prices and filters</div></div>${ext()}</button></div>`;
}
const patch = () => { const el = document.getElementById('sresults'); if (el) el.innerHTML = results(); };

/* called by the shell on every keystroke in #sq */
export function storeSearchInput(value) {
  S.sq = String(value || '').trim().slice(0, 80);
  clearTimeout(timer);
  patch();
  if (!S.sq) { found.q = ''; return; }
  timer = setTimeout(async () => {
    const q = S.sq;
    const r = await data.search(q);
    if (r.stale || q !== S.sq) return;
    Object.assign(found, { q, status: r.status, results: r.results });
    patch();
  }, 180);
}

/* ---------- home ---------- */
const tile = g => `<button class="tile" type="button" data-act="sapp" data-arg="${g.id}">${art(g, 'cover wide', 110)}<span class="t3">${esc(g.title)}</span><span class="cap" style="margin-top:-6px">Reviews, players and news</span></button>`;

export const store = {
  load() {
    if (S.app) return [data.loadApp(S.app), data.loadNews(S.app, 3).catch(() => {}), data.loadReviews(S.app).catch(() => {}), data.loadPlayers(S.app).catch(() => {})];
    if (S.sq && found.q !== S.sq) storeSearchInput(S.sq);
    return [];
  },
  side() {
    const r = (id, label, icon) => row(label, { lead: ic(icon), act: 'storesec', arg: id, on: !S.app && (S.storeSec || 'search') === id });
    return `<div class="sec">Store</div>
      ${r('search', 'Find a game', 'Search01Icon')}${r('library', signedIn() ? 'From your library' : 'Starter games', 'GameController03Icon')}
      <div class="sec">On Steam</div>
      ${BROWSE.map(([label, icon, url]) => row(label, { lead: ic(icon), right: ext(), act: 'open', arg: url })).join('')}
      ${row('Steam store', { lead: ic('Store01Icon'), right: ext(), act: 'open', arg: LINKS.home })}
      ${row('Community', { lead: ic('UserGroupIcon'), right: ext(), act: 'open', arg: 'https://steamcommunity.com/' })}
      <div class="side-card"><div class="cap">Piston shows reviews, player counts and news for any game. Prices, descriptions, screenshots, buying and wishlists are on Steam, one click away. Piston has no account or checkout of its own.</div></div>`;
  },
  stage() {
    if (S.app) return storeGame(S.app);
    const src = [...new Set([...recentIds(), ...ids()])].slice(0, 8).map(gm).filter(g => g.sd);
    const hue = { hue: 'violet', icon: 'Store01Icon', sd: null };
    return `<div class="page">
      <div class="head"><h1 class="t1">Store</h1></div>
      <div class="storebar" id="sec-search"><label class="eg-search"><span class="eg-search__pill">${ic('Search01Icon')}<input id="sq" class="eg-search__input" type="search" placeholder="Search for a game" aria-label="Search for a game" autocomplete="off" spellcheck="false" maxlength="80" value="${esc(S.sq)}"></span></label></div>
      <div id="sresults">${results()}</div>
      <section class="card promo" aria-label="Steam store" style="margin-top:20px">
        ${art(hue, 'promo-art', 150, `<div style="position:relative"><div class="kicker">Steam store</div><p class="big" style="margin-top:8px">Find your next game</p><p class="muted" style="margin:10px 0 0;max-width:46ch">Piston shows what Steam shares with apps: reviews, player counts and news. Descriptions, prices, screenshots and system requirements open on Steam’s own page.</p></div>
          <div class="actions" style="position:relative;margin-top:8px">${btn('Open the Steam store', { variant: 'primary', trail: 'ArrowUpRight01Icon', act: 'open', arg: LINKS.home })}${btn('Your wishlist', { variant: 'raised', act: 'open', arg: LINKS.wishlist })}</div>`)}
        <div class="side-deals"><div class="sec" style="margin:14px 4px 6px">Browse on Steam</div>${BROWSE.map(browseRow).join('')}</div>
      </section>
      ${src.length ? `<div class="head" id="sec-library"><h2 class="t2">${signedIn() ? 'From your library' : 'Starter games'}</h2></div><div class="deals">${src.map(tile).join('')}</div>` : ''}
      <div class="head"><span class="cap">Art loads from Steam’s servers and belongs to its owners. Steam is a trademark of Valve Corporation; Piston isn’t made or endorsed by Valve.</span></div>
    </div>`;
  },
};
