import { S } from '../state.js';
import { esc, nf, dateLabel, inTauri } from '../lib/util.js';
import { ic, btn, ibtn, row, art, mini, stat } from '../ui/kit.js';
import { favs } from '../data/library.js';
import { ids, recentIds, isOwned } from '../data/source.js';
import { acct, loadOwned, hours } from '../data/account.js';
import { loadApps, loadApp, loadNews, appFailed } from '../data/steam.js';
import { gm } from '../data/model.js';
import { gamePage } from './library-game.js';
import { tileBadge, tileFab, mainButton } from '../ui/install.js';
import { hasSteam, installedGames } from '../data/bridge.js';

const SETNAMES = { all: 'All games', fav: 'Favourites', installed: 'Installed' };
const PAGE = 60;

/* "Installed" is what is on this device, read from Steam's files, whether or not it is in the library list */
const installedIds = () => installedGames().map(a => a.id);

function libList() {
  const base = S.set === 'installed' ? installedIds() : S.set === 'fav' ? favs().filter(id => ids().includes(id)) : ids();
  let l = base.map(gm);
  if (S.q) l = l.filter(g => g.title.toLowerCase().includes(S.q.toLowerCase()));
  return l;
}

/* Tile meta: Steam's own playtime when signed in; otherwise what Steam publishes about the game. */
const meta = g => g.own ? esc(hours(g.own.minutes) + (g.own.minutes ? ' played' : ''))
  : g.sd ? esc(g.dev || (g.sd.release ? 'Released ' + g.sd.release : ''))
  : appFailed(g.id) ? 'Unavailable right now' : '<span class="skeleton" style="width:60%;height:12px"></span>';

export function tile(g) {
  return `<button class="tile" type="button" data-act="game" data-arg="${g.id}">
    ${art(g, 'cover', 132, `<span class="ct">${esc(g.sd || !appFailed(g.id) ? g.title : 'App ' + g.id)}</span><span class="cg">${esc(g.genre)}</span>${tileBadge(g.id)}${tileFab(g.id)}`)}
    <span class="meta">${meta(g)}</span></button>`;
}

const notice = text => `<div class="card empty-card"><div class="t3">${text[0]}</div><div class="cap">${text[1]}</div></div>`;

export const library = {
  load() {
    const rec = recentIds()[0];
    const inst = S.set === 'installed' ? loadApps(installedIds()) : null;
    if (isOwned()) return [loadOwned().catch(() => {}), rec && loadApp(rec), S.game && loadApp(S.game), S.game && loadNews(S.game), inst];
    return [loadApps(ids()), S.game && loadNews(S.game), inst];
  },
  side() {
    const on = id => !S.game && S.set === id;
    const total = ids().length, nfav = favs().filter(id => ids().includes(id)).length;
    return `<div class="sec">Library</div>
    ${row('All games', { lead: ic('GameController03Icon'), right: `<span class="n">${total}</span>`, act: 'set', arg: 'all', on: on('all') })}
    ${row('Favourites', { lead: ic('FavouriteIcon'), right: `<span class="n">${nfav}</span>`, act: 'set', arg: 'fav', on: on('fav') })}
    ${hasSteam() ? row('Installed', { lead: ic('HardDriveIcon'), right: `<span class="n">${installedIds().length}</span>`, act: 'set', arg: 'installed', on: on('installed') }) : ''}
    ${recentIds().length ? `<div class="sec">Recent</div>${recentIds().slice(0, 4).map(id => { const g = gm(id); return row(esc(g.title), { lead: mini(g), sub: g.own ? (g.own.last ? dateLabel(g.own.last) : '') : esc(g.dev), act: 'game', arg: id, on: S.game === id }); }).join('')}` : ''}`;
  },
  stage() {
    if (S.game) return gamePage(gm(S.game));
    if (isOwned() && !acct.owned) return `<div class="page">${acct.ownedFailed ? notice(['Couldn’t load your games', esc(acct.ownedFailed) + '<div class="actions" style="justify-content:center;margin-top:14px">' + btn('Try again', { variant: 'raised', act: 'retryowned' }) + '</div>']) : notice(['Loading your library…', 'Fetching your games from Steam.'])}</div>`;
    const l = libList(), rec = recentIds().map(gm);
    const g = rec[0] || (ids().length ? gm(ids()[0]) : null);
    const stats = g && (g.own
      ? `${stat('Playtime', esc(hours(g.own.minutes)))}${stat('Last played', g.own.last ? dateLabel(g.own.last) : 'Never')}${stat('Released', esc(g.sd.release || '—'))}${stat('Reviews on Steam', g.sd.recs ? nf(g.sd.recs) : '—')}`
      : g.sd && `${stat('Released', esc(g.sd.release || '—'))}${stat('Developer', esc(g.dev || '—'))}${stat('Reviews on Steam', g.sd.recs ? nf(g.sd.recs) : '—')}${stat('Achievements', g.sd.ach ? nf(g.sd.ach) : '—')}`);
    const kicker = rec[0] ? 'Continue playing' : 'From your library';
    const hero = !S.q && g && g.sd && !g.sd.stub ? `<section class="card hero" aria-label="${kicker}">
        ${art(g, '', 230, `<div style="position:relative"><div class="kicker">${kicker}</div><h1 class="t1" style="font-size:34px;margin-top:6px">${esc(g.title)}</h1><div class="muted">${esc(g.genre)}</div></div>`)}
        <div class="body">
          <div class="stats">${stats}</div>
          <div class="actions" style="margin-top:auto">${mainButton(g.id)}${btn('Game page', { act: 'game', arg: g.id })}${ibtn('MoreHorizontalIcon', 'More', 'more', g.id)}</div>
        </div>
      </section>` : '';
    const shelf = !S.q && rec.length > 1 ? `<div class="head"><h2 class="t2">Recent</h2></div><div class="shelf">${rec.slice(0, 8).map(tile).join('')}</div>` : '';
    const shown = l.slice(0, S.shown || PAGE);
    return `<div class="page">
      ${hero}${shelf}
      <div class="head" style="${hero || shelf ? '' : 'margin-top:0'}"><h2 class="t2">${S.q ? `Results for “${esc(S.q)}”` : SETNAMES[S.set]}</h2></div>
      ${isOwned() || S.q || S.set !== 'all' ? '' : `<p class="cap" style="margin:-6px 0 14px">A starter library of public Steam games. ${inTauri() ? 'Sign in with Steam from the account button to see your own.' : 'Signing in needs the desktop app: run npm run app.'}</p>`}
      ${l.length ? `<div class="grid">${shown.map(tile).join('')}</div>${l.length > shown.length ? `<div class="actions" style="justify-content:center;margin-top:24px">${btn(`Show more · ${l.length - shown.length} left`, { variant: 'raised', act: 'showmore' })}</div>` : ''}` : notice(['Nothing here', S.q ? 'No games match this search.' : S.set === 'fav' ? 'Favourite a game from its page and it will show up here.' : S.set === 'installed' ? 'Steam has no installed games on this device yet.' : 'No games yet.'])}
    </div>`;
  },
};
