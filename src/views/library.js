import { S } from '../state.js';
import { esc, nf, dateLabel } from '../lib/util.js';
import { ic, btn, ibtn, row, art, mini, stat } from '../ui/kit.js';
import { favs } from '../data/library.js';
import { ids, recentIds, isOwned } from '../data/source.js';
import { acct, loadOwned, hours, needsKey } from '../data/account.js';
import { loadApps, loadApp, loadNews, appFailed } from '../data/steam.js';
import { gm } from '../data/model.js';
import { gamePage } from './library-game.js';

const SETNAMES = { all: 'All games', fav: 'Favourites' };
const PAGE = 60;

function libList() {
  const base = S.set === 'fav' ? favs().filter(id => ids().includes(id)) : ids();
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
    ${art(g, 'cover', 132, `<span class="ct">${esc(g.sd || !appFailed(g.id) ? g.title : 'App ' + g.id)}</span><span class="cg">${esc(g.genre)}</span><span class="playfab" data-act="play" data-arg="${g.id}" title="Play in Steam"><span class="fab">${ic('PlayIcon', 16)}</span></span>`)}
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

const notice = text => `<div class="card empty-card"><div class="t3">${text[0]}</div><div class="cap">${text[1]}</div></div>`;

export const library = {
  load() {
    const rec = recentIds()[0];
    if (isOwned()) return [loadOwned().catch(() => {}), rec && loadApp(rec), S.game && loadApp(S.game), S.game && loadNews(S.game)];
    return [loadApps(ids()), S.game && loadNews(S.game)];
  },
  side() {
    const on = id => !S.game && S.set === id;
    const total = ids().length, nfav = favs().filter(id => ids().includes(id)).length;
    return `<div class="sec">Library</div>
    ${row('All games', { lead: ic('GameController03Icon'), right: `<span class="n">${total}</span>`, act: 'set', arg: 'all', on: on('all') })}
    ${row('Favourites', { lead: ic('FavouriteIcon'), right: `<span class="n">${nfav}</span>`, act: 'set', arg: 'fav', on: on('fav') })}
    ${recentIds().length ? `<div class="sec">Recent</div>${recentIds().slice(0, 4).map(id => { const g = gm(id); return row(esc(g.title), { lead: mini(g), sub: g.own ? (g.own.last ? dateLabel(g.own.last) : '') : esc(g.dev), act: 'game', arg: id, on: S.game === id }); }).join('')}` : ''}`;
  },
  stage() {
    if (S.game) return gamePage(gm(S.game));
    if (isOwned() && !acct.owned) return `<div class="page">${ownedNotice()}</div>`;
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
          <div class="actions" style="margin-top:auto">${btn('Play', { variant: 'primary', icon: 'PlayIcon', act: 'play', arg: g.id })}${btn('Game page', { act: 'game', arg: g.id })}${ibtn('MoreHorizontalIcon', 'More', 'more', g.id)}</div>
        </div>
      </section>` : '';
    const shelf = !S.q && rec.length > 1 ? `<div class="head"><h2 class="t2">Recent</h2></div><div class="shelf">${rec.slice(0, 8).map(tile).join('')}</div>` : '';
    const shown = l.slice(0, S.shown || PAGE);
    return `<div class="page">
      ${hero}${shelf}
      <div class="head" style="${hero || shelf ? '' : 'margin-top:0'}"><h2 class="t2">${S.q ? `Results for “${esc(S.q)}”` : SETNAMES[S.set]}</h2></div>
      ${isOwned() || S.q || S.set !== 'all' ? '' : `<p class="cap" style="margin:-6px 0 14px">A starter library of public Steam games. Sign in with Steam from the account button to see your own.</p>`}
      ${l.length ? `<div class="grid">${shown.map(tile).join('')}</div>${l.length > shown.length ? `<div class="actions" style="justify-content:center;margin-top:24px">${btn(`Show more · ${l.length - shown.length} left`, { variant: 'raised', act: 'showmore' })}</div>` : ''}` : notice(['Nothing here', S.set === 'fav' && !S.q ? 'Favourite a game from its page and it will show up here.' : 'No games match this search.'])}
    </div>`;
  },
};
