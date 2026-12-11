import { S } from '../state.js';
import { esc } from '../lib/util.js';
import { btn, row, mini, tabs } from '../ui/kit.js';
import { post } from '../ui/post.js';
import { gm } from '../data/model.js';
import { loadApps } from '../data/steam.js';
import { isOwned } from '../data/source.js';
import { feed, feedState, loadFeed, FEED_TYPES, FEED_GAMES } from '../data/feed.js';

const notice = (t, c, actions = '') => `<div class="card empty-card"><div class="t3">${t}</div><div class="cap">${c}</div>${actions ? `<div class="actions" style="justify-content:center;margin-top:14px">${actions}</div>` : ''}</div>`;

export const news = {
  load: () => [...loadFeed(), loadApps(feedState().games)],
  side() {
    const { games } = feedState();
    return `<div class="sec">Following</div>
      ${games.length ? games.map(id => { const g = gm(id); return row(esc(g.title), { lead: mini(g), act: 'game', arg: id }); }).join('')
        : `<div class="side-card" style="margin-top:6px"><div class="cap">News follows the games you play. Nothing to follow yet.</div></div>`}
      <div class="side-card" style="margin-top:12px"><div class="cap">${isOwned() ? `The ${FEED_GAMES} games you played most recently.` : `Up to ${FEED_GAMES} games from your library, the ones you opened last first. Sign in with Steam to follow the games you play.`} Posts come from the news Steam publishes for each game.</div></div>`;
  },
  stage() {
    const { failed, loading, total } = feedState();
    const head = sub => `<div class="head"><div><h1 class="t1">News</h1><div class="cap" style="margin-top:2px">${sub}</div></div></div>`;
    const page = inner => `<div class="page" style="max-width:980px">${inner}</div>`;
    if (!total) return page(head('Nothing to follow') + notice('No games to follow yet', 'Play something, or add games to your library, and their news shows up here.'));
    const type = FEED_TYPES.some(([k]) => k === S.nf) ? S.nf : 'all';
    const items = feed(type);
    const sub = loading ? `Loading news from ${loading} of ${total} games…` : `From ${total - failed} ${total - failed === 1 ? 'game' : 'games'}${failed ? ` · ${failed} didn’t answer` : ''}`;
    const bar = `<div class="libbar">${tabs(FEED_TYPES, type, 'nf', false)}<span></span></div>`;
    if (!items.length && loading) return page(head(sub) + bar + notice('Loading news…', 'Asking Steam for each game’s latest posts.'));
    if (!items.length && failed === total) return page(head('Steam didn’t answer') + notice('Couldn’t load news', 'Check the connection and try again.', btn('Try again', { variant: 'raised', act: 'retry' })));
    if (!items.length) return page(head(sub) + bar + notice(type === 'all' ? 'No news yet' : 'Nothing of that kind', type === 'all' ? 'None of these games has posted news.' : 'None of the recent posts is of this kind. Try All.'));
    return page(`${head(sub)}${bar}
      <div class="feed">${items.map(p => post(p, gm(p.app))).join('')}</div>
      ${failed ? `<div class="actions" style="margin-top:16px">${btn('Try the missing games again', { variant: 'ghost', act: 'retry' })}</div>` : ''}`);
  },
};
