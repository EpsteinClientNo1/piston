import { S } from '../state.js';
import { esc, safeUrl, dateLabel, nf } from '../lib/util.js';
import { ic, btn, ibtn, tabs, stat, art, bar } from '../ui/kit.js';
import { hours, signedIn, needsKey, PLATFORM_NAMES } from '../data/account.js';
import { routed } from '../data/art.js';
import { getAch, achFailed } from '../data/achievements.js';
import { isFav } from '../data/library.js';
import { getNews, newsFailed, getReviews, reviewsFailed, getPlayers } from '../data/steam.js';
import { LINKS } from '../data/store/links.js';
import { isInstalled, hasSteam } from '../data/bridge.js';
import { post } from '../ui/post.js';
import { mainButton, stateCard, installRows } from '../ui/install.js';

/* Library page: Steam's library hero and logo behind the title, then facts and news. */
export function gamePage(g) {
  const s = g.sd;
  if (!s) return `${art(g, 'gband', 250, `<div style="position:relative"><button class="link" type="button" data-act="back">${ic('ArrowLeft01Icon', 14)} Back</button><h1 class="t1" style="margin-top:12px">Loading…</h1></div>`)}<div class="page"></div>`;
  const logo = routed(safeUrl(s.logo));
  const title = `${logo ? `<img class="glogo" src="${logo}" alt=""><h1 class="t1 glogo-fb" style="margin-top:12px" hidden>${esc(g.title)}</h1>` : `<h1 class="t1" style="margin-top:12px">${esc(g.title)}</h1>`}`;
  return `${art(g, 'gband', 250, `<div style="position:relative"><button class="link" type="button" data-act="back">${ic('ArrowLeft01Icon', 14)} Back</button>${title}</div>
    <div class="actions" style="position:relative">${mainButton(g.id)}${btn('Store page', { variant: 'raised', act: 'sapp', arg: g.id })}${btn('Show in Steam', { variant: 'raised', trail: 'ArrowUpRight01Icon', act: 'details', arg: g.id })}${ibtn('FavouriteIcon', isFav(g.id) ? 'Remove from favourites' : 'Add to favourites', 'fav', g.id)}${ibtn('MoreHorizontalIcon', 'More', 'more', g.id)}</div>`, 'div', ' data-spec="Library hero · 3840 × 1240 · no text · key art inside the 860 × 380 centre · logo 1280 × 720 max, PNG"')}
  <div class="page" style="padding-top:20px">
    ${stateCard(g.id)}
    ${g.own ? `<div class="tiles">
      <div class="card">${stat('Playtime', esc(hours(g.own.minutes)))}</div>
      <div class="card">${stat('Last played', g.own.last ? dateLabel(g.own.last) : 'Never')}</div>
      <div class="card">${stat('Last two weeks', g.own.recent ? esc(hours(g.own.recent)) : 'None')}</div>
      <div class="card">${achStat(g)}</div>
    </div>` : ''}
    <div class="head">${tabs(hasAch(g) ? [['overview', 'Overview'], ['ach', 'Achievements'], ['news', 'What’s new']] : [['overview', 'Overview'], ['news', 'What’s new']], S.gtab === 'ach' && !hasAch(g) ? 'overview' : S.gtab, 'gtab', true)}</div>
    ${gameTab(g)}
  </div>`;
}

/* achievements come from the person's own account, so only a game they own has them */
const hasAch = g => !!g.own && signedIn() && !needsKey();

/* the summary tile: how many are unlocked, or why we can't say */
function achStat(g) {
  const r = getAch(g.id), f = achFailed(g.id);
  if (r) return r.total ? stat('Achievements', `${r.unlocked} of ${r.total}`, bar(Math.round(100 * r.unlocked / r.total))) : stat('Achievements', 'None on Steam');
  if (f) return stat('Achievements', f.code === 'none' ? 'None on Steam' : 'Not available');
  return stat('Achievements', '<span class="skeleton" style="width:60%;height:14px"></span>');
}

const ACH_FILTERS = [['all', 'All'], ['done', 'Unlocked'], ['todo', 'Locked']];
export const ACH_SORTS = { steam: 'Steam’s order', rare: 'Rarest first', recent: 'Recently unlocked' };
const pctText = p => (p < 10 ? p.toFixed(1) : String(Math.round(p))) + '%';

function achList(g) {
  const note = (t, text, acts = '') => `<div class="card empty-card"><div class="t3">${t}</div><div class="cap">${text}</div>${acts ? `<div class="actions" style="justify-content:center;margin-top:14px">${acts}</div>` : ''}</div>`;
  const r = getAch(g.id), f = achFailed(g.id);
  if (!r && f) {
    if (f.code === 'none') return note('No achievements', 'Steam doesn’t list achievements for this game.');
    if (f.code === 'private') return note('Steam didn’t share your achievements', esc(f.message), btn('Open Steam privacy settings', { variant: 'primary', act: 'open', arg: 'https://steamcommunity.com/my/edit/settings' }) + btn('Try again', { variant: 'raised', act: 'retryach', arg: g.id }));
    if (f.code === 'bad_key') return note('Steam rejected your key', esc(f.message), btn('Replace your key', { variant: 'primary', act: 'keydlg' }));
    return note('Couldn’t load achievements', esc(f.message), btn('Try again', { variant: 'raised', act: 'retryach', arg: g.id }));
  }
  if (!r) return note('Loading achievements…', 'Asking Steam for your progress.');
  if (!r.total) return note('No achievements', 'Steam doesn’t list achievements for this game.');
  let l = r.items.filter(a => S.af === 'done' ? a.done : S.af === 'todo' ? !a.done : true);
  if (S.asort === 'rare') l = [...l].sort((a, b) => (a.pct == null) - (b.pct == null) || a.pct - b.pct);
  else if (S.asort === 'recent') l = [...l].sort((a, b) => b.at - a.at);
  const shown = l.slice(0, S.shown || 60);
  const pct = Math.round(100 * r.unlocked / r.total);
  return `<div class="card ach-sum"><div class="grow"><div class="t3">${r.unlocked} of ${r.total} unlocked</div>${bar(pct)}</div><span class="t2">${pct}%</span></div>
    ${r.partial ? '<p class="cap" style="margin:10px 0 0">Steam didn’t send everything: some names, icons or rarity numbers may be missing. Try again later.</p>' : ''}
    <div class="libbar" style="margin-top:14px">${tabs(ACH_FILTERS, S.af, 'af', false)}${btn(`Sort: ${ACH_SORTS[S.asort] || ACH_SORTS.steam}`, { variant: 'ghost', trail: 'ArrowDown01Icon', act: 'asort' })}</div>
    ${l.length ? `<div class="card list ach-list">${shown.map(a => achRow(a)).join('')}</div>${l.length > shown.length ? `<div class="actions" style="justify-content:center;margin-top:16px">${btn(`Show more · ${l.length - shown.length} left`, { variant: 'raised', act: 'showmore' })}</div>` : ''}` : note('Nothing here', S.af === 'done' ? 'No achievements unlocked yet.' : 'Everything is unlocked.')}`;
}

function achRow(a) {
  const img = safeUrl(a.done ? a.icon : a.gray || a.icon);
  const desc = a.desc || (a.hidden && !a.done ? 'Hidden achievement. Steam doesn’t describe it until you unlock it.' : '');
  return `<div class="li ach${a.done ? '' : ' locked'}">
    <span class="aicon"${img ? ` style="background-image:url('${img}')"` : ''}>${img ? '' : ic('Award01Icon', 20)}</span>
    <div class="grow"><div class="t3">${esc(a.name)}${a.hidden ? ' <span class="chip">Hidden</span>' : ''}${a.pct != null && a.pct < 10 ? ' <span class="chip">Rare</span>' : ''}</div>${desc ? `<div class="cap">${esc(desc)}</div>` : ''}</div>
    <div class="ach-r cap">${a.done ? `<div>${a.at ? 'Unlocked ' + dateLabel(a.at) : 'Unlocked'}</div>` : '<div>Locked</div>'}${a.pct != null ? `<div>${pctText(a.pct)} of players</div>` : ''}</div>
  </div>`;
}

function newsList(g) {
  const items = getNews(g.id);
  if (!items && newsFailed(g.id)) return `<div class="card empty-card"><div class="t3">Couldn’t load news</div><div class="cap">Steam didn’t answer. Check the connection and try again.</div><div class="actions" style="justify-content:center;margin-top:14px">${btn('Try again', { variant: 'raised', act: 'retry' })}</div></div>`;
  if (!items) return `<div class="card empty-card"><div class="t3">Loading news…</div></div>`;
  if (!items.length) return `<div class="card empty-card"><div class="t3">No news yet</div><div class="cap">Posts from the developer will show up here.</div></div>`;
  return `<div class="feed">${items.map(p => post(p, g)).join('')}</div>`;
}

/* Steam splits playtime by platform; only worth showing once more than one has any */
function platformRows(g) {
  const p = g.own ? Object.entries(g.own.platforms).filter(([, m]) => m > 0) : [];
  return p.length > 1 ? p.map(([k, m]) => ['Played on ' + PLATFORM_NAMES[k], hours(m)]) : [];
}

/* Steam's review summary and the live player count for the game, from the same documented calls as the store page */
function liveCard(g) {
  const rv = getReviews(g.id), players = getPlayers(g.id);
  const head = chip => `<div class="rv-h"><h2 class="t2">Players and reviews</h2>${chip ? `<span class="chip">${esc(chip)}</span>` : ''}</div>`;
  if (!rv) {
    return `<section class="card pad">${head('')}${reviewsFailed(g.id)
      ? `<div class="cap">Steam didn’t answer. <button class="link" type="button" data-act="retry">Try again</button></div>`
      : '<div class="skeleton" style="height:56px"></div>'}</section>`;
  }
  const playing = players == null ? '' : `<div><div class="rvbig">${nf(players)}</div><div class="cap">playing now</div></div>`;
  if (!rv.total) return `<section class="card pad">${head('')}<div class="rv-b">${playing}</div><div class="cap" style="margin-top:${playing ? 12 : 0}px">Steam has no user reviews for this game yet.</div></section>`;
  return `<section class="card pad">${head(rv.label)}
    <div class="rv-b">${rv.pct == null ? '' : `<div><div class="rvbig">${rv.pct}%</div><div class="cap">positive</div></div>`}<div><div class="rvbig">${nf(rv.total)}</div><div class="cap">reviews on Steam</div></div>${playing}</div>
    ${rv.pct == null ? '' : bar(rv.pct)}
    <div class="cap" style="margin-top:12px">Written by Steam users. <button class="link" type="button" data-act="sapp" data-arg="${g.id}">Read them on the store page</button></div></section>`;
}

/* a short look at the achievements for the Overview; the full list is one tab away */
function achPreview(g) {
  if (!hasAch(g)) return '';
  const r = getAch(g.id);
  if (!r || !r.total) return '';
  const unlocked = r.items.filter(a => a.done && a.at).sort((a, b) => b.at - a.at).slice(0, 3);
  const open = r.items.filter(a => !a.done && !a.hidden && a.pct != null).sort((a, b) => b.pct - a.pct).slice(0, 3);
  const group = (title, l) => l.length ? `<div class="sec" style="margin:14px 4px 0">${title}</div><div class="list">${l.map(achRow).join('')}</div>` : '';
  return `<section class="card ach-prev"><div class="rv-h" style="margin:16px 20px 0"><h2 class="t2">Achievements</h2>${btn('See all', { variant: 'ghost', trail: 'ArrowRight01Icon', act: 'gtab', arg: 'ach' })}</div>
    <div style="padding:0 20px">${bar(Math.round(100 * r.unlocked / r.total))}<div class="cap" style="margin-top:6px">${r.unlocked} of ${r.total} unlocked</div></div>
    ${group('Recently unlocked', unlocked)}${group('Still locked, most common first', open)}<div style="height:8px"></div></section>`;
}

/* every way to hand the game to the real Steam client; Piston never does these itself */
function steamPanel(g) {
  const row = (label, act, arg, trail = 'ArrowUpRight01Icon') => `<div class="li">${btn(label, { variant: 'ghost', trail, act, arg })}</div>`;
  const uninstall = hasSteam() && isInstalled(g.id) ? row('Uninstall with Steam…', 'uninstall', g.id, '') : '';
  return `${row('Show in Steam library', 'details', g.id)}${row('Store page in the Steam app', 'open', LINKS.client(g.id))}${row('Store page on the web', 'open', LINKS.app(g.id))}${row('Community hub', 'open', LINKS.hub(g.id))}${uninstall}`;
}

function gameTab(g) {
  if (S.gtab === 'news') return newsList(g);
  if (S.gtab === 'ach' && hasAch(g)) return achList(g);
  const items = getNews(g.id);
  const latest = items && items[0];
  const kv = (k, v) => v ? `<div class="li"><div class="grow cap">${k}</div><span class="t3" style="font-weight:500;text-align:right">${v}</span></div>` : '';
  return `<div class="cols">
    <div style="display:flex;flex-direction:column;gap:16px">${liveCard(g)}${achPreview(g)}<div>${latest ? post(latest, g) : `<div class="card" style="padding:24px"><div class="t3">About</div><p class="muted" style="margin:6px 0 0">Steam doesn’t publish a game’s description to apps like Piston. It’s on the store page.</p></div>`}</div></div>
    <div style="display:flex;flex-direction:column;gap:16px">
      <div class="card"><div class="sec" style="margin:12px 4px 0">On Steam</div><div class="list">
        ${installRows(g.id).map(([k, v]) => kv(k, esc(v))).join('')}
        ${platformRows(g).map(([k, v]) => kv(k, esc(v))).join('')}
        <div class="li">${btn('Store page', { variant: 'ghost', trail: 'ArrowRight01Icon', act: 'sapp', arg: g.id })}</div>
        ${steamPanel(g)}
      </div></div>
    </div>
  </div>`;
}
