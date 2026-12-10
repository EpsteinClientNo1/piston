import { S } from '../state.js';
import { esc, nf } from '../lib/util.js';
import { ic, btn, ibtn, tabs, row, art, mini, stat } from '../ui/kit.js';
import { games, favs, recent, isFav } from '../data/library.js';
import { loadApps, loadNews, appFailed } from '../data/steam.js';
import { gm } from '../data/model.js';
import { gamePage } from './library-game.js';

const SETNAMES = { all: 'All games', fav: 'Favourites' };

function libList() {
  let l = (S.set === 'fav' ? favs() : games()).map(gm);
  if (S.q) l = l.filter(g => g.title.toLowerCase().includes(S.q.toLowerCase()));
  return l;
}

/* Tile meta: nothing local is known about a game (no sign-in yet), so show what Steam publishes. */
const meta = g => g.sd ? esc(g.dev || (g.sd.release ? 'Released ' + g.sd.release : '')) : appFailed(g.id) ? 'Unavailable right now' : '<span class="skeleton" style="width:60%;height:12px"></span>';

export function tile(g) {
  return `<button class="tile" type="button" data-act="game" data-arg="${g.id}">
    ${art(g, 'cover', 132, `<span class="ct">${esc(g.sd || !appFailed(g.id) ? g.title : 'App ' + g.id)}</span><span class="cg">${esc(g.genre)}</span><span class="playfab" data-act="play" data-arg="${g.id}" title="Play in Steam"><span class="fab">${ic('PlayIcon', 16)}</span></span>`)}
    <span class="meta">${meta(g)}</span></button>`;
}

export const library = {
  load: () => [loadApps(games()), S.game && loadNews(S.game)],
  side() {
    const on = id => !S.game && S.set === id;
    return `<div class="sec">Library</div>
    ${row('All games', { lead: ic('GameController03Icon'), right: `<span class="n">${games().length}</span>`, act: 'set', arg: 'all', on: on('all') })}
    ${row('Favourites', { lead: ic('FavouriteIcon'), right: `<span class="n">${favs().length}</span>`, act: 'set', arg: 'fav', on: on('fav') })}
    ${recent().length ? `<div class="sec">Recent</div>${recent().slice(0, 4).map(id => { const g = gm(id); return row(esc(g.title), { lead: mini(g), sub: esc(g.dev), act: 'game', arg: id, on: S.game === id }); }).join('')}` : ''}`;
  },
  stage() {
    if (S.game) return gamePage(gm(S.game));
    const l = libList(), rec = recent().map(gm);
    const g = rec[0] || (games().length ? gm(games()[0]) : null);
    const hero = !S.q && g && g.sd ? `<section class="card hero" aria-label="${rec[0] ? 'Continue playing' : 'From your library'}">
        ${art(g, '', 230, `<div style="position:relative"><div class="kicker">${rec[0] ? 'Continue playing' : 'From your library'}</div><h1 class="t1" style="font-size:34px;margin-top:6px">${esc(g.title)}</h1><div class="muted">${esc(g.genre)}</div></div>`)}
        <div class="body">
          <div class="stats">
            ${stat('Released', esc(g.sd.release || '—'))}${stat('Developer', esc(g.dev || '—'))}
            ${stat('Reviews on Steam', g.sd.recs ? nf(g.sd.recs) : '—')}${stat('Achievements', g.sd.ach ? nf(g.sd.ach) : '—')}
          </div>
          <div class="actions" style="margin-top:auto">${btn('Play', { variant: 'primary', icon: 'PlayIcon', act: 'play', arg: g.id })}${btn('Game page', { act: 'game', arg: g.id })}${ibtn('MoreHorizontalIcon', 'More', 'more', g.id)}</div>
        </div>
      </section>` : '';
    const shelf = !S.q && rec.length > 1 ? `<div class="head"><h2 class="t2">Recent</h2></div><div class="shelf">${rec.map(tile).join('')}</div>` : '';
    return `<div class="page">
      ${hero}${shelf}
      <div class="head" style="${hero || shelf ? '' : 'margin-top:0'}"><h2 class="t2">${S.q ? `Results for “${esc(S.q)}”` : SETNAMES[S.set]}</h2></div>
      ${S.q || S.set !== 'all' ? '' : `<p class="cap" style="margin:-6px 0 14px">A starter library of public Steam games. Your own games arrive with Steam sign-in, which is not built yet.</p>`}
      ${l.length ? `<div class="grid">${l.map(tile).join('')}</div>` : `<div class="card empty-card"><div class="t3">Nothing here</div><div class="cap">${S.set === 'fav' && !S.q ? 'Favourite a game from its page and it will show up here.' : 'No games match this search.'}</div></div>`}
    </div>`;
  },
};
