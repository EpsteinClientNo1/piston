import { S } from '../state.js';
import { esc, nf, safeUrl, dateLabel } from '../lib/util.js';
import { ic, btn, ibtn, tabs, stat, art, PLAT } from '../ui/kit.js';
import { hours } from '../data/account.js';
import { isFav } from '../data/library.js';
import { getNews } from '../data/steam.js';
import { post } from '../ui/post.js';
import { mainButton, stateCard, installRows } from '../ui/install.js';

/* Library page: Steam's library hero and logo behind the title, then facts and news. */
export function gamePage(g) {
  const s = g.sd;
  if (!s) return `${art(g, 'gband', 250, `<div style="position:relative"><button class="link" type="button" data-act="back">${ic('ArrowLeft01Icon', 14)} Back</button><h1 class="t1" style="margin-top:12px">Loading…</h1></div>`)}<div class="page"></div>`;
  const logo = safeUrl(s.logo);
  const title = `${logo ? `<img class="glogo" src="${logo}" alt=""><h1 class="t1 glogo-fb" style="margin-top:12px" hidden>${esc(g.title)}</h1>` : `<h1 class="t1" style="margin-top:12px">${esc(g.title)}</h1>`}`;
  const plats = s.plat.map(p => PLAT[p] || p).join(' · ');
  return `${art(g, 'gband', 250, `<div style="position:relative"><button class="link" type="button" data-act="back">${ic('ArrowLeft01Icon', 14)} Back</button>${title}<div class="muted">${esc(g.genre)}${g.dev ? ' · ' + esc(g.dev) : ''}</div></div>
    <div class="actions" style="position:relative">${mainButton(g.id)}${btn('Store page', { variant: 'raised', trail: 'ArrowUpRight01Icon', act: 'sapp', arg: g.id })}${ibtn('FavouriteIcon', isFav(g.id) ? 'Remove from favourites' : 'Add to favourites', 'fav', g.id)}${ibtn('MoreHorizontalIcon', 'More', 'more', g.id)}</div>`, 'div', ' data-spec="Library hero · 3840 × 1240 · no text · key art inside the 860 × 380 centre · logo 1280 × 720 max, PNG"')}
  <div class="page" style="padding-top:20px">
    ${stateCard(g.id)}
    <div class="tiles">${g.own ? `
      <div class="card">${stat('Playtime', esc(hours(g.own.minutes)))}</div>
      <div class="card">${stat('Last played', g.own.last ? dateLabel(g.own.last) : 'Never')}</div>` : `
      <div class="card">${stat('Released', esc(s.soon ? 'Coming soon' : s.release || '—'))}</div>
      <div class="card">${stat('Metacritic', s.meta || '—')}</div>`}
      <div class="card">${stat('Reviews on Steam', s.recs ? nf(s.recs) : '—')}</div>
      <div class="card">${stat('Achievements', s.ach ? nf(s.ach) : '—')}</div>
    </div>
    <div class="head">${tabs([['overview', 'Overview'], ['news', 'What’s new']], S.gtab, 'gtab', true)}</div>
    ${gameTab(g, plats)}
  </div>`;
}

function newsList(g) {
  const items = getNews(g.id);
  if (!items) return `<div class="card empty-card"><div class="t3">Loading news…</div></div>`;
  if (!items.length) return `<div class="card empty-card"><div class="t3">No news yet</div><div class="cap">Posts from the developer will show up here.</div></div>`;
  return `<div class="feed">${items.map(p => post(p, g)).join('')}</div>`;
}

function gameTab(g, plats) {
  const s = g.sd;
  if (S.gtab === 'news') return newsList(g);
  const items = getNews(g.id);
  const latest = items && items[0];
  const kv = (k, v) => v ? `<div class="li"><div class="grow cap">${k}</div><span class="t3" style="font-weight:500;text-align:right">${v}</span></div>` : '';
  return `<div class="cols">
    <div>${latest ? post(latest, g) : `<div class="card" style="padding:24px"><div class="t3">About</div><p class="muted" style="margin:6px 0 0">${esc(s.short || 'Details for this game are loading, or Steam has no store page for it.')}</p></div>`}</div>
    <div style="display:flex;flex-direction:column;gap:16px">
      <div class="card"><div class="sec" style="margin:12px 4px 0">Details</div><div class="list">
        ${installRows(g.id).map(([k, v]) => kv(k, esc(v))).join('')}${kv('Developer', esc(s.dev.join(', ')))}${kv('Publisher', esc(s.pub.join(', ')))}${kv('Platforms', esc(plats))}${kv('Rating', s.age ? 'Age ' + esc(s.age) + '+' : '')}
        <div class="li">${btn('Community hub', { variant: 'ghost', trail: 'ArrowUpRight01Icon', act: 'open', arg: `https://steamcommunity.com/app/${g.id}` })}</div>
      </div></div>
    </div>
  </div>`;
}
