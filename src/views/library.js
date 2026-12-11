import { S } from '../state.js';
import { esc, dateLabel, inTauri } from '../lib/util.js';
import { ic, btn, ibtn, row, art, mini, stat, tabs } from '../ui/kit.js';
import { favs } from '../data/library.js';
import { ids, recentIds, isOwned } from '../data/source.js';
import { acct, loadOwned, hours, needsKey, ownedEntry, signedIn } from '../data/account.js';
import { loadAch } from '../data/achievements.js';
import { loadApps, loadApp, loadNews, loadReviews, loadPlayers } from '../data/steam.js';
import { gm } from '../data/model.js';
import { gamePage } from './library-game.js';
import { tileBadge, tileFab, mainButton } from '../ui/install.js';
import { hasSteam, installedGames, installedApp } from '../data/bridge.js';
import { sharedIds, sharedGames, ownerName, ownerOf, loadOwnerNames } from '../data/family.js';
import * as cols from '../data/collections.js';

const SETNAMES = { all: 'All games', fav: 'Favourites', installed: 'Installed', family: 'Family' };
/* Sort orders. Playtime ones need the person's Steam account; without it the library is a local list. */
export const SORTS = {
  default: ['Recently played', 'Library order'],
  name: ['Name A–Z', 'Name A–Z'],
  most: ['Most played', null],
  least: ['Least played', null],
};
/* a saved playtime sort means nothing for the starter library, which has no playtime */
export const sortKey = () => { const k = SORTS[S.sort] ? S.sort : 'default'; return !isOwned() && !SORTS[k][1] ? 'default' : k; };
export const sortLabel = () => SORTS[sortKey()][isOwned() ? 0 : 1];
export const PLAYED = [['all', 'All'], ['played', 'Played'], ['unplayed', 'Never played'], ['recent', 'Last 2 weeks']];
const PAGE = 60;

/* "Installed" is what is on this device, read from Steam's files, whether or not it is in the library list */
const installedIds = () => installedGames().map(a => a.id);

/* a collection that was deleted (or belongs to the other account) falls back to the whole library */
export function fixSet() { if (String(S.set).startsWith(cols.SET_PREFIX) && !cols.fromSet(S.set)) S.set = 'all'; }
const setName = () => { const c = cols.fromSet(S.set); return c ? c.name : SETNAMES[S.set]; };
/* the games of a collection that this library has (a game the account no longer owns is not shown) */
const inLibrary = c => { const have = new Set(ids()); return c.games.filter(id => have.has(id)); };

function libList() {
  fixSet();
  const col = cols.fromSet(S.set);
  const base = col ? inLibrary(col) : S.set === 'installed' ? installedIds() : S.set === 'family' ? sharedIds() : S.set === 'fav' ? favs().filter(id => ids().includes(id)) : ids();
  /* a borrowed game is not in the account's list, so until the store lookup answers its name comes from Steam's own manifest */
  let l = base.map(id => { const g = gm(id), a = S.set === 'family' && (!g.sd || /^App \d+$/.test(g.title)) ? installedApp(id) : null; return a ? { ...g, title: a.name } : g; });
  if (S.q) l = l.filter(g => g.title.toLowerCase().includes(S.q.toLowerCase()));
  if (isOwned()) {
    const m = g => (g.own ? g.own.minutes : 0);
    if (S.pf === 'played') l = l.filter(g => m(g) > 0);
    else if (S.pf === 'unplayed') l = l.filter(g => g.own && !m(g));
    else if (S.pf === 'recent') l = l.filter(g => g.own && g.own.recent > 0);
  }
  return sortGames(l);
}

/* Steam's own numbers decide the order. Ties fall back to the name so the list never shuffles between renders. */
function sortGames(l) {
  const k = sortKey(), byName = (a, b) => a.title.localeCompare(b.title);
  if (k === 'name') return [...l].sort(byName);
  if (!isOwned()) return l; /* library order */
  const m = g => (g.own ? g.own.minutes : 0), last = g => (g.own ? g.own.last : 0);
  if (k === 'most') return [...l].sort((a, b) => m(b) - m(a) || byName(a, b));
  if (k === 'least') return [...l].sort((a, b) => m(a) - m(b) || byName(a, b));
  return [...l].sort((a, b) => last(b) - last(a) || byName(a, b)); /* recently played */
}

/* totals over everything the account owns, not the filtered view */
function summary() {
  const o = acct.owned || [], mins = o.reduce((n, g) => n + g.minutes, 0), never = o.filter(g => !g.minutes).length;
  const h = Math.round(mins / 60);
  return `${o.length.toLocaleString('en-US')} games · ${h.toLocaleString('en-US')} h played in total · ${never.toLocaleString('en-US')} never played`;
}

/* the filter row and sort button above the grid */
function toolbar() {
  const owned = isOwned();
  return `<div class="libbar">${owned ? tabs(PLAYED, S.pf, 'pf', false) : '<span></span>'}
    ${btn(`Sort: ${sortLabel()}`, { variant: 'ghost', trail: 'ArrowDown01Icon', act: 'sort' })}</div>`;
}

/* Tile meta: Steam's own playtime when signed in. Nothing else about a game is documented data, so nothing else is shown. */
const sharedBy = g => { const o = ownerOf(g.id); return o ? 'Shared by ' + (ownerName(o) || 'a family member') : ''; };
const meta = g => S.set === 'family' && sharedBy(g) ? esc(sharedBy(g)) : g.own ? esc(hours(g.own.minutes) + (g.own.minutes ? ' played' : '')) : g.sd ? '' : '<span class="skeleton" style="width:60%;height:12px"></span>';

export function tile(g) {
  return `<button class="tile" type="button" data-act="game" data-arg="${g.id}">
    ${art(g, 'cover', 132, `<span class="ct">${esc(g.title)}</span><span class="cg">${esc(g.genre)}</span>${tileBadge(g.id)}${tileFab(g.id)}`)}
    <span class="meta">${meta(g)}</span></button>`;
}

/* what to show instead of the library while it can't be shown: no key yet, a failed load, or the wait */
function ownedNotice() {
  const acts = (...b) => `<div class="actions" style="justify-content:center;margin-top:14px">${b.join('')}</div>`;
  if (needsKey()) return notice(['One more step: add your Steam Web API key', 'Steam’s sign-in only tells Piston who you are. Your own free Web API key lets Piston read your games and playtime, and it stays on this device.' + acts(btn('Add your key', { variant: 'primary', act: 'keydlg' }), btn('Get a key on Steam', { variant: 'raised', act: 'open', arg: 'https://steamcommunity.com/dev/apikey' }))]);
  const f = acct.ownedFailed;
  if (!f) return notice(['Loading your library…', 'Fetching your games from Steam.']);
  if (f.code === 'private') return notice(['Steam didn’t share your games', esc(f.message) + acts(btn('Open Steam privacy settings', { variant: 'primary', act: 'open', arg: 'https://steamcommunity.com/my/edit/settings' }), btn('Try again', { variant: 'raised', act: 'retryowned' }))]);
  if (f.code === 'bad_key') return notice(['Steam rejected your key', esc(f.message) + acts(btn('Replace your key', { variant: 'primary', act: 'keydlg' }))]);
  return notice(['Couldn’t load your games', esc(f.message) + acts(btn('Try again', { variant: 'raised', act: 'retryowned' }))]);
}

/* Family Sharing has no documented API, so this page says what it can and cannot show and hands the rest to Steam */
function familyNote() {
  const n = sharedGames().length;
  return `<div class="card empty-card" style="margin-bottom:16px"><div class="cap">${n ? `${n} installed ${n === 1 ? 'game belongs' : 'games belong'} to another account in your family, according to Steam’s own files on this device. ` : ''}Steam publishes no way for apps to list a family library, so Piston only shows what is installed here. Your full family library is in Steam.
    <div class="actions" style="margin-top:12px">${btn('Open Steam', { variant: 'raised', act: 'steammain' })}</div></div></div>`;
}

const moreButton = left => (left > 0 ? `<div class="actions more" style="justify-content:center;margin-top:24px">${btn(`Show more · ${left} left`, { variant: 'raised', act: 'showmore' })}</div>` : '');

/* "Show more" adds the next page of tiles to the grid that is already on screen. Redrawing the whole page for every
 * click made each one slower than the last (about half a second at 2,000 games, measured by `npm run perf`). Returns
 * false when the page is not the plain library grid it expects, and the caller redraws everything as before. */
export function showMore() {
  const grid = document.querySelector('#stage .grid');
  if (S.view !== 'library' || S.game || !grid) return false;
  const l = libList(), had = Math.min(S.shown || PAGE, l.length);
  if (grid.children.length !== had) return false;
  S.shown = (S.shown || PAGE) + PAGE;
  const upto = Math.min(S.shown, l.length);
  grid.insertAdjacentHTML('beforeend', l.slice(had, upto).map(tile).join(''));
  const old = grid.nextElementSibling;
  if (old && old.classList.contains('more')) { const left = moreButton(l.length - upto); if (left) old.outerHTML = left; else old.remove(); }
  return true;
}

const notice = text => `<div class="card empty-card"><div class="t3">${text[0]}</div><div class="cap">${text[1]}</div></div>`;

const when = sec => new Date(sec * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
/* the library on screen is the copy saved on this device, because Steam could not be reached */
const staleNote = () => (isOwned() && acct.ownedStale
  ? `<div class="card offline-note" role="status">${ic('CloudIcon', 18)}<span class="cap">Steam couldn’t be reached, so this is the library Piston saved ${esc(when(acct.ownedAt))}. Playtime may be out of date, and covers you haven’t opened before may be missing.</span>${btn('Try again', { variant: 'raised', act: 'refreshlib' })}</div>`
  : '');

export const library = {
  load() {
    fixSet();
    const rec = recentIds()[0];
    const inst = S.set === 'installed' ? loadApps(installedIds()) : S.set === 'family' ? [loadApps(sharedIds()), loadOwnerNames()] : null;
    /* the open game page's own data: news, the review summary and how many are playing now */
    const page = S.game ? [loadNews(S.game), loadReviews(S.game), loadPlayers(S.game)] : [];
    if (isOwned()) return [loadOwned().catch(() => {}), rec && loadApp(rec), S.game && loadApp(S.game), page, S.game && ownedEntry(S.game) && loadAch(S.game), inst];
    return [loadApps(ids()), page, inst];
  },
  side() {
    fixSet();
    const on = id => !S.game && S.set === id;
    const total = ids().length, nfav = favs().filter(id => ids().includes(id)).length;
    return `<div class="sec">Library</div>
    ${row('All games', { lead: ic('GameController03Icon'), right: `<span class="n">${total}</span>`, act: 'set', arg: 'all', on: on('all') })}
    ${row('Favourites', { lead: ic('FavouriteIcon'), right: `<span class="n">${nfav}</span>`, act: 'set', arg: 'fav', on: on('fav') })}
    ${hasSteam() ? row('Installed', { lead: ic('HardDriveIcon'), right: `<span class="n">${installedIds().length}</span>`, act: 'set', arg: 'installed', on: on('installed') }) : ''}
    ${hasSteam() && signedIn() ? row('Family', { lead: ic('UserGroupIcon'), right: `<span class="n">${sharedIds().length}</span>`, act: 'set', arg: 'family', on: on('family') }) : ''}
    <div class="sec">Collections<button class="eg-iconbtn eg-iconbtn--rest" type="button" aria-label="New collection" title="New collection" data-act="colnew">${ic('PlusSignIcon')}</button></div>
    ${cols.all().map(c => row(esc(c.name), { lead: ic('Folder01Icon'), right: `<span class="n">${inLibrary(c).length}</span>`, act: 'set', arg: cols.setId(c.id), on: on(cols.setId(c.id)) })).join('') || '<div class="cap side-hint">Group games your own way. Make a collection with +.</div>'}
    ${recentIds().length ? `<div class="sec">Recent</div>${recentIds().slice(0, 4).map(id => { const g = gm(id); return row(esc(g.title), { lead: mini(g), sub: g.own ? (g.own.last ? dateLabel(g.own.last) : '') : esc(g.dev), act: 'game', arg: id, on: S.game === id }); }).join('')}` : ''}`;
  },
  stage() {
    fixSet();
    if (S.game) return gamePage(gm(S.game));
    if (isOwned() && !acct.owned) return `<div class="page">${ownedNotice()}</div>`;
    const col = cols.fromSet(S.set), l = libList(), rec = recentIds().map(gm);
    const g = rec[0] || (ids().length ? gm(ids()[0]) : null);
    /* Playtime and last played come from the person's own Steam account; a starter-library game has no documented stats */
    const stats = g && g.own ? `${stat('Playtime', esc(hours(g.own.minutes)))}${stat('Last played', g.own.last ? dateLabel(g.own.last) : 'Never')}` : '';
    const kicker = rec[0] ? 'Continue playing' : 'From your library';
    const hero = !S.q && S.set !== 'family' && g && g.sd ? `<section class="card hero" aria-label="${kicker}">
        ${art(g, '', 230, `<div style="position:relative"><div class="kicker">${kicker}</div><h1 class="t1" style="font-size:34px;margin-top:6px">${esc(g.title)}</h1></div>`)}
        <div class="body">
          ${stats ? `<div class="stats">${stats}</div>` : `<div class="cap">Sign in with Steam to see how long you’ve played. The game’s store page has its description, price and screenshots.</div>`}
          <div class="actions" style="margin-top:auto">${mainButton(g.id)}${btn('Game page', { act: 'game', arg: g.id })}${ibtn('MoreHorizontalIcon', 'More', 'more', g.id)}</div>
        </div>
      </section>` : '';
    const shelf = !S.q && S.set !== 'family' && rec.length > 1 ? `<div class="head"><h2 class="t2">Recent</h2></div><div class="shelf">${rec.slice(0, 8).map(tile).join('')}</div>` : '';
    const shown = l.slice(0, S.shown || PAGE);
    return `<div class="page">
      ${staleNote()}${hero}${shelf}
      <div class="head" style="${hero || shelf ? '' : 'margin-top:0'}"><h2 class="t2">${S.q ? `Results for “${esc(S.q)}”` : esc(setName())}</h2>${col && !S.q ? `<span class="actions">${btn('Rename', { variant: 'ghost', act: 'colrename', arg: col.id })}${btn('Delete', { variant: 'ghost', act: 'coldelete', arg: col.id })}</span>` : ''}${isOwned() && S.pf !== 'all' ? `<span class="cap">${l.length.toLocaleString('en-US')} of ${ids().length.toLocaleString('en-US')}</span>` : ''}</div>
      ${isOwned() && !S.q && S.set === 'all' && S.pf === 'all' ? `<p class="cap" style="margin:-6px 0 12px">${summary()}</p>` : ''}
      ${S.set === 'family' ? familyNote() : ''}
      ${ids().length > 1 && S.set !== 'family' ? toolbar() : ''}
      ${isOwned() || S.q || S.set !== 'all' ? '' : `<p class="cap" style="margin:-6px 0 14px">A starter library of public Steam games. ${inTauri() ? 'Sign in with Steam from the account button to see your own.' : 'Signing in needs the desktop app: run npm run app.'}</p>`}
      ${l.length ? `<div class="grid">${shown.map(tile).join('')}</div>${moreButton(l.length - shown.length)}` : notice(['Nothing here', S.q ? 'No games match this search.' : isOwned() && S.pf !== 'all' ? 'No games match this filter. Pick “All” to see everything you own.' : col ? 'This collection has no games yet. Open ⋯ on a game and choose “Add to collection”.' : S.set === 'fav' ? 'Favourite a game from its page and it will show up here.' : S.set === 'installed' ? 'Steam has no installed games on this device yet.' : S.set === 'family' ? 'None of the installed games on this device name another Steam account as their owner. Steam keeps your full family library in its own app.' : 'No games yet.'])}
    </div>`;
  },
};
