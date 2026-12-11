import { S } from '../state.js';
import { esc, nf, dateLabel } from '../lib/util.js';
import { chain, pick } from '../data/art.js';
import { ic, btn, bar } from '../ui/kit.js';
import { store } from '../data/store/source.js';
import { LINKS } from '../data/store/links.js';
import { has } from '../data/library.js';
import { isOwned } from '../data/source.js';
import { ownedEntry, signedIn, needsKey } from '../data/account.js';
import { inTauri } from '../lib/util.js';
import { gm } from '../data/model.js';
import { post } from '../ui/post.js';
import { statusOf, mediaOf, bodyOf, factsOf, priceOf, tag } from './store-plus.js';

/* Rows for the optional Steamworks overlay (the "Asset specs" button), from the Steamworks documentation. */
const SPEC = [
  ['Header capsule', '920 × 430', 'Required', 'Top of the store page, Recommended for You and Big Picture. Smaller sizes are generated from it.'],
  ['Small capsule', '462 × 174', 'Required', 'Search results, top sellers and new releases. 120 × 45 and 184 × 69 are generated.'],
  ['Main capsule', '1232 × 706', 'Required', 'Carousel at the top of the Steam store home page.'],
  ['Vertical capsule', '748 × 896', 'Required', 'Seasonal sale front page and other sale pages.'],
  ['Screenshots', 'min 1920 × 1080, 16:9', 'Required, at least 5', 'Store page and featured areas. Gameplay only; mark at least four as suitable for all ages.'],
  ['Page background', '1438 × 810', 'Optional', 'Behind the store page. Steam builds one from the last screenshot if missing.'],
  ['Trailer', 'up to 1920 × 1080, 16:9', 'Recommended', 'MP4, MOV or WMV, H.264 + AAC, 30 or 60 fps, 5,000+ Kbps. The first two play before the screenshots.'],
  ['Trailer thumbnail', '232 × 130, poster 600 × 380', 'Generated', 'Built by Steam; a custom 1920 × 1080 frame from the video can be set.'],
  ['Library capsule', '600 × 900', 'Required', 'Library overview and collections. Title only, no other text.'],
  ['Library header', '920 × 430', 'Required', 'Recent games in the library. Falls back to the header capsule.'],
  ['Library hero', '3840 × 1240', 'Required', 'Top of the library page. No text; keep key art inside the 860 × 380 centre.'],
  ['Library logo', '1280 wide and/or 720 tall, PNG', 'Required', 'Layered over the hero. Transparent, logotype only, four position presets.'],
  ['Bundle header', '707 × 232', 'Bundles only', 'Top of a bundle page.'],
  ['Written text', 'short description, About This Game', 'Required', 'Short description is plain text of a few hundred characters with no “now available” wording. No outside links, no fake Steam UI, no ads for other games. Images under 5 MB each, 15 MB in total.'],
  ['Tags', '5 or more, top 20 shown', 'Required', 'Ordered by weight; players add their own tags over time.'],
];


const note = (title, text, extra = '') => `<div class="empty-note"><div class="t3">${title}</div><div class="cap">${text}</div>${extra}</div>`;
const retryBtn = `<div class="actions" style="margin-top:10px">${btn('Try again', { variant: 'raised', act: 'retry' })}</div>`;

/* Reviews and players: Steam's documented review summary and current player count, plus a few of the most helpful reviews. */
function reviewsCard(id) {
  const rv = store.getReviews(id), players = store.getPlayers(id);
  const head = chip => `<div class="rv-h"><h2 class="t2">User reviews</h2>${chip ? `<span class="chip">${esc(chip)}</span>` : ''}</div>`;
  if (!rv) {
    return `<section class="card pad" data-spec="User reviews · summary and recent versus all-time">${head('')}${store.reviewsFailed(id)
      ? note('Couldn’t load reviews', 'Steam didn’t answer. Check the connection and try again.', retryBtn)
      : `<div class="skeleton" style="height:56px"></div>`}</section>`;
  }
  const playing = players == null ? '' : `<div><div class="rvbig">${nf(players)}</div><div class="cap">playing now</div></div>`;
  const items = rv.list.slice(0, 3).map(r => `<article class="rev">
      <div class="rev-h">${ic(r.up ? 'CheckmarkCircle02Icon' : 'Cancel01Icon', 16)}<b>${r.up ? 'Recommended' : 'Not recommended'}</b><span class="cap">${r.hours ? nf(r.hours) + ' h on record · ' : ''}${r.created ? dateLabel(r.created) : ''}${r.early ? ' · Early Access' : ''}</span></div>
      <p>${esc(r.text)}</p><div class="cap">${nf(r.helpful)} found this helpful</div></article>`).join('');
  if (!rv.total) return `<section class="card pad">${head('')}<div class="rv-b">${playing}</div>${note('No reviews yet', 'Steam has no user reviews for this game.')}</section>`;
  return `<section class="card pad" data-spec="User reviews · summary and recent versus all-time">${head(rv.label)}
    <div class="rv-b"><div><div class="rvbig">${rv.pct == null ? '—' : rv.pct + '%'}</div><div class="cap">positive</div></div>
      <div><div class="rvbig">${nf(rv.total)}</div><div class="cap">reviews on Steam</div></div>${playing}</div>
    ${rv.pct == null ? '' : bar(rv.pct)}
    ${items ? `<h3 class="t3" style="margin:18px 0 8px">Most helpful</h3><div class="revs">${items}</div>` : ''}
    <div class="cap" style="margin-top:12px">Written by Steam users. Read them all on Steam’s page.</div></section>`;
}

function newsCard(g) {
  const items = store.getNews(g.id);
  const h = `<div class="head" style="margin:8px 0 10px"><h2 class="t2">Latest news</h2></div>`;
  if (!items) return h + (store.newsFailed(g.id) ? `<div class="card empty-card"><div class="t3">Couldn’t load news</div><div class="cap">Steam didn’t answer.</div>${retryBtn}</div>` : `<div class="card empty-card"><div class="t3">Loading news…</div></div>`);
  if (!items.length) return h + `<div class="card empty-card"><div class="t3">No news yet</div><div class="cap">Posts from the developer will show up here.</div></div>`;
  return h + `<div class="feed">${items.slice(0, 3).map(p => post(p, g)).join('')}</div>`;
}

/* A page opened by id for an app the catalogue has not named (no key yet, or the id is not a game). */
const unnamedCard = id => `<section class="card pad">${note('Piston doesn’t know this app’s name', `Steam’s game list is how Piston learns names, and it isn’t available${!inTauri() ? ' in the browser view' : signedIn() && needsKey() ? ' until you add your Web API key' : !signedIn() ? ' until you sign in and add your Web API key' : ' right now'}. Reviews, players and news below still work for app ${id}; Steam’s page has the name and everything else.`)}</section>`;

/* What Steam documents no data for, said plainly, with the way to see it. */
const onSteamCard = (id, name, plus) => plus ? `<section class="card pad onsteam"><h2 class="t2" style="margin-bottom:4px">Buying is on Steam</h2>
    <p class="cap" style="margin:0 0 12px">Piston has no checkout. Open ${name} on Steam to buy it, add it to your wishlist or read Steam’s own page.</p>
    <div class="actions">${btn('Open on Steam', { variant: 'primary', trail: 'ArrowUpRight01Icon', act: 'open', arg: LINKS.app(id) })}${btn('Open in the Steam app', { variant: 'raised', act: 'open', arg: LINKS.client(id) })}</div></section>` : `<section class="card pad onsteam">
    <h2 class="t2" style="margin-bottom:4px">Everything else is on Steam</h2>
    <p class="cap" style="margin:0 0 12px">Steam shares no description, price, screenshots or system requirements for ${name} with apps like Piston, so Piston doesn’t guess. Steam’s own page has them, with the buy button.</p>
    <div class="chips" style="margin-bottom:14px">${['Description', 'Price and discounts', 'Screenshots and trailer', 'System requirements', 'Tags and languages'].map(x => `<span class="chip">${x}</span>`).join('')}</div>
    <div class="actions">${btn('Open on Steam', { variant: 'primary', trail: 'ArrowUpRight01Icon', act: 'open', arg: LINKS.app(id) })}${btn('Open in the Steam app', { variant: 'raised', act: 'open', arg: LINKS.client(id) })}</div></section>`;

export function storeGame(id) {
  const s = store.getApp(id);
  if (!s) return `<div class="page"><div class="head"><button class="link" type="button" data-act="back">${ic('ArrowLeft01Icon', 14)} Back</button></div><div class="card empty-card"><div class="t3">Loading…</div><div class="cap">Looking this game up.</div></div></div>`;
  const d = store.caps.description ? store.getDetails(id) : null;
  const g = gm(id), name = esc(s.name), own = isOwned() ? !!ownedEntry(id) : has(id), unnamed = s.name === 'App ' + id;
  const heroUrl = pick(chain(id, 'hero')), headUrl = pick(chain(id, 'wide'));
  const sty = heroUrl ? `background-image:url('${heroUrl}')` : '';
  const buy = `<section class="card buy" data-spec="Purchase box · package name and price come from Store packages, pricing and release dates">
    <div class="buy-t"><h2 class="t2">${own ? 'In your library' : 'See ' + name + ' on Steam'}</h2><span class="cap">${own ? (isOwned() ? 'On your Steam account' : 'Added on this device') : 'Price, wishlist and cart are on Steam’s page'}</span></div>
    <div class="buy-r">${d && !own ? `<span class="price" title="US store, in US dollars">${priceOf(d)}</span>${tag()}` : ''}<div class="actions">${own
      ? btn('Play', { variant: 'primary', icon: 'PlayIcon', act: 'play', arg: id }) + btn('Open on Steam', { variant: 'raised', trail: 'ArrowUpRight01Icon', act: 'open', arg: LINKS.app(id) }) + btn('Library page', { variant: 'raised', act: 'game', arg: id })
      : btn('Open on Steam', { variant: 'primary', icon: 'ShoppingCart01Icon', trail: 'ArrowUpRight01Icon', act: 'open', arg: LINKS.app(id) }) + btn('Add to wishlist', { variant: 'raised', icon: 'FavouriteIcon', act: 'wish', arg: id }) + (isOwned() ? '' : btn('Add to library', { variant: 'raised', icon: 'PlusSignIcon', act: 'libadd', arg: id }))}</div></div></section>`;
  const strictMedia = `<div class="media"><div class="mview"><div class="mscroll" aria-label="Art from Steam"><div class="slide${heroUrl ? '' : ' nohero'}" style="${heroUrl ? sty : `--h:var(--hue-${g.hue})`}" data-spec="Library hero · art from Steam’s CDN"><button class="playbig" type="button" data-act="open" data-arg="${esc(LINKS.app(id))}" aria-label="See screenshots and the trailer on Steam">${ic('ArrowUpRight01Icon', 26)}</button>${heroUrl ? '' : `<span class="nohero-t">${name}</span>`}<span class="slide-tag">Screenshots and trailer · open on Steam</span></div></div></div></div>`;
  const media = (d && mediaOf(d, LINKS.app(id))) || strictMedia;
  const link = (href, label) => `<button class="eg-btn eg-btn--ghost" type="button" data-act="open" data-arg="${esc(href)}"><span class="eg-label">${label}</span>${ic('ArrowUpRight01Icon', 14)}</button>`;
  const side = `<aside class="scol">
    <div class="hcap${headUrl ? '' : ' nohead'}" style="${headUrl ? `background-image:url('${headUrl}')` : `--h:var(--hue-${g.hue})`}" role="img" aria-label="${name} header capsule" data-spec="Header capsule · 920 × 430">${headUrl ? '' : `<span>${name}</span>`}</div>
    ${d ? factsOf(d) : ''}
    <dl class="kv" data-spec="Facts Steam documents for apps like Piston"><dt>Steam app id</dt><dd>${s.app}</dd></dl>
    <div class="links" data-spec="Links · Steam store page, Steam app, community hub">${link(LINKS.app(id), 'View on Steam')}${link(LINKS.client(id), 'Open in the Steam app')}${link(LINKS.hub(id), 'Community hub')}${link(LINKS.wishlist, 'Your wishlist on Steam')}${link(LINKS.cart, 'Your cart on Steam')}</div>
  </aside>`;
  const specPanel = `<section class="card pad specpanel"><h2 class="t2">Steamworks asset and text specs</h2><p class="cap" style="margin:4px 0 12px">Sizes from the Steamworks documentation. The labels on this page show where each one appears.</p><div class="tscroll"><table class="ltable stbl"><thead><tr><th>Asset</th><th>Size</th><th>Needed</th><th>Where it appears</th></tr></thead><tbody>${SPEC.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`;
  return `<div class="spage">${heroUrl ? `<div class="sbg" style="background-image:url('${heroUrl}')" data-spec="Page background · 1438 × 810 · optional"></div>` : ''}
  <div class="page">
    <div class="head" style="margin-bottom:6px"><button class="link" type="button" data-act="back">${ic('ArrowLeft01Icon', 14)} Back</button><span class="cap">Store</span><span class="grow"></span>${btn('Asset specs', { variant: S.spec ? 'primary' : 'raised', icon: 'InformationCircleIcon', act: 'spec' })}</div>
    <h1 class="t1" style="font-size:30px;margin:6px 0 18px">${name}</h1>
    <div class="sg"><div class="scol">${media}${unnamed && !d ? unnamedCard(id) : ''}${buy}${store.caps.description ? statusOf(id) : ''}${d ? bodyOf(d) : ''}${reviewsCard(id)}${newsCard(g)}${onSteamCard(id, name, !!d)}</div>
      ${side}</div>
    <div class="head"><span class="cap">Art is loaded from Steam’s servers and belongs to its owners. Reviews are written by Steam users. Piston isn’t made or endorsed by Valve.</span></div>
    ${specPanel}
  </div></div>`;
}
