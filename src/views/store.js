import { S } from '../state.js';
import { esc } from '../lib/util.js';
import { ic, btn, row, art, priceHtml, PLAT } from '../ui/kit.js';
import { getFeatured, loadFeatured, loadApp, featuredFailed } from '../data/steam.js';
import { im } from '../data/model.js';
import { storeGame } from './store-game.js';

const plats = i => i.plat.map(p => PLAT[p] || p).join(' · ');
const endsLabel = t => t ? 'Ends ' + new Date(t * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : '';

export function dealCard(i) {
  const g = im(i);
  return `<button class="tile" type="button" data-act="sapp" data-arg="${i.app}">${art(g, 'cover wide', 110, `<span class="ct">${esc(i.name)}</span>`)}
    <span class="cap">${esc(plats(i) || '')}</span><span class="price">${priceHtml(i)}</span></button>`;
}
const dealRow = i => `<button class="deal-row" type="button" data-act="sapp" data-arg="${i.app}">${art(im(i), '', 54)}<div class="grow"><div class="t3">${esc(i.name)}</div><div class="cap">${esc(plats(i))}</div><div class="price" style="margin-top:4px">${priceHtml(i)}</div></div></button>`;

export const store = {
  load: () => S.app ? [loadApp(S.app), loadFeatured()] : [loadFeatured()],
  side() {
    const r = (id, label, icon) => row(label, { lead: ic(icon), act: 'storesec', arg: id, on: !S.app && (S.storeSec || 'featured') === id });
    return `<div class="sec">Store</div>
      ${r('featured', 'Featured', 'SparklesIcon')}${r('specials', 'Special offers', 'Tag01Icon')}${r('fresh', 'New and trending', 'Fire03Icon')}${r('soon', 'Upcoming', 'Calendar03Icon')}
      <div class="sec">On the web</div>
      ${row('Steam store', { lead: ic('Store01Icon'), right: ic('ArrowUpRight01Icon', 14).replace('class="eg-icon"', 'class="eg-icon ext"'), act: 'open', arg: 'https://store.steampowered.com/' })}
      ${row('Community', { lead: ic('UserGroupIcon'), right: ic('ArrowUpRight01Icon', 14).replace('class="eg-icon"', 'class="eg-icon ext"'), act: 'open', arg: 'https://steamcommunity.com/' })}
      <div class="side-card"><div class="cap">Buying and wishlists happen on Steam. Piston links out to the store for those, and has no account or checkout of its own.</div></div>`;
  },
  stage() {
    if (S.app) return storeGame(S.app);
    const f = getFeatured();
    if (!f && featuredFailed()) return `<div class="page"><div class="head"><h1 class="t1">Store</h1></div><div class="card empty-card"><div class="t3">Couldn’t reach the Steam store</div><div class="cap">Check the connection and try again.</div><div class="actions" style="justify-content:center;margin-top:14px">${btn('Try again', { variant: 'raised', act: 'retry' })}</div></div></div>`;
    if (!f) return `<div class="page"><div class="head"><h1 class="t1">Store</h1></div><div class="card empty-card"><div class="t3">Loading the store…</div><div class="cap">Fetching Steam’s current featured games.</div></div></div>`;
    const [lead, ...rest] = f.specials, side = rest.slice(0, 3), offers = rest.slice(3, 7);
    const promo = lead ? `<section class="card promo" aria-label="Featured offer" id="sec-featured">
        ${art(im(lead), 'promo-art', 300, `<div style="position:relative"><div class="kicker">Special offer${lead.ends ? ' · ' + endsLabel(lead.ends) : ''}</div><p class="big" style="margin-top:8px">${esc(lead.name)}</p><div class="price" style="margin-top:10px">${priceHtml(lead)}</div></div>
          <div class="actions" style="position:relative;margin-top:8px">${btn('View in store', { variant: 'primary', act: 'sapp', arg: lead.app })}</div>`)}
        <div class="side-deals"><div class="sec" style="margin:14px 4px 6px">More offers</div>${side.map(dealRow).join('')}</div>
      </section>` : '';
    return `<div class="page">
      <div class="head"><h1 class="t1">Store</h1></div>
      ${promo}
      <div class="head"><h2 class="t2">Top sellers</h2></div>
      <div class="deals">${f.top.slice(0, 4).map(dealCard).join('')}</div>
      ${offers.length ? `<div class="head" id="sec-specials"><h2 class="t2">Special offers</h2></div><div class="deals">${offers.map(dealCard).join('')}</div>` : ''}
      <div class="head" id="sec-fresh"><h2 class="t2">New and trending</h2></div>
      <div class="card list trend">${f.fresh.slice(0, 6).map(i => `<div class="li" data-act="sapp" data-arg="${i.app}" style="cursor:pointer">${art(im(i), '', 54)}<div><div class="t3">${esc(i.name)}</div><div class="cap">${esc(plats(i))}</div></div><div class="cap rv"></div><div class="price" style="justify-content:flex-end">${priceHtml(i)}</div></div>`).join('')}</div>
      ${f.soon.length ? `<div class="head" id="sec-soon"><h2 class="t2">Upcoming</h2></div><div class="deals">${f.soon.slice(0, 4).map(dealCard).join('')}</div>` : ''}
      <div class="head"><span class="cap">Names, art and prices come from Steam’s public store and belong to their owners. Prices are in USD.</span></div>
    </div>`;
  },
};
