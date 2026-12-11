/* What the experimental "Plus store data" feature adds to the store: featured rows on the home page, and on a game page
 * the price, screenshots, description, tags, release facts, system requirements and languages. All of it is unofficial
 * data (see data/experimental/index.js), so every block carries the "Unofficial" tag and a short note, and nothing here
 * runs unless the person has switched the feature on. A field Steam did not send is simply not drawn. */
import { esc, nf } from '../lib/util.js';
import { ic, btn, art, priceHtml, PLAT } from '../ui/kit.js';
import { store as data } from '../data/store/source.js';
import { im } from '../data/model.js';

export const tag = () => `<span class="unofficial" title="From Steam’s store website, not a documented Steam API. It can change or stop without notice.">${ic('InformationCircleIcon', 12)} Unofficial</span>`;
const plats = i => i.plat.map(p => PLAT[p] || p).join(' · ');
const endsLabel = t => (t ? 'Ends ' + new Date(t * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : '');

const dealCard = i => `<button class="tile" type="button" data-act="sapp" data-arg="${i.app}">${art(im({ app: i.app, name: i.name }), 'cover wide', 110)}
  <span class="t3">${esc(i.name)}</span><span class="cap" style="margin-top:-6px">${esc(plats(i) || '')}${i.off && i.ends ? ' · ' + esc(endsLabel(i.ends)) : ''}</span><span class="price">${priceHtml(i)}</span></button>`;

/* ---------- store home ---------- */
export function featuredBlock() {
  const head = `<div class="head" id="sec-featured"><h2 class="t2">Featured on Steam</h2>${tag()}</div>`;
  const f = data.getFeatured();
  if (!f) {
    return head + (data.featuredFailed()
      ? `<div class="card empty-card"><div class="t3">Couldn’t load Steam’s featured rows</div><div class="cap">Plus reads an undocumented endpoint, which may have changed or be blocked. Everything else in the store still works.</div><div class="actions" style="justify-content:center;margin-top:12px">${btn('Try again', { variant: 'raised', act: 'plusretry' })}${btn('Turn Plus off', { variant: 'ghost', act: 'exp' })}</div></div>`
      : `<div class="card empty-card"><div class="t3">Loading featured games…</div></div>`);
  }
  const row = (title, items, id) => (items.length ? `<div class="head" ${id ? `id="${id}"` : ''} style="margin-top:20px"><h3 class="t3">${title}</h3></div><div class="deals">${items.slice(0, 4).map(dealCard).join('')}</div>` : '');
  return head + `${row('Special offers', f.specials, 'sec-specials')}${row('Top sellers', f.top)}${row('New releases', f.fresh)}${row('Coming soon', f.soon)}
    <div class="cap" style="margin-top:12px">Prices are in US dollars, from Steam’s US store. Piston does not sell anything: buying happens on Steam.</div>`;
}

/* ---------- game page ---------- */
const slidesOf = d => {
  const out = [];
  if (d.movies) out.push({ k: 'trailer', src: d.trailerThumb || (d.shots[0] && d.shots[0].full), thumb: d.trailerThumb || (d.shots[0] && d.shots[0].thumb) });
  d.shots.forEach(x => out.push({ k: 'shot', src: x.full, thumb: x.thumb || x.full }));
  return out.filter(m => m.src);
};

/* the price, or what stands in for one */
export function priceOf(d) {
  if (d.price) return priceHtml({ off: d.price.off, was: d.price.initial, now: d.price.final });
  return `<span class="now">${d.free ? 'Free to Play' : d.soon ? 'Coming soon' : 'No price listed'}</span>`;
}

/* Screenshots as the page's media carousel; null when there are none (the strict art band stays). */
export function mediaOf(d, link) {
  const slides = slidesOf(d);
  if (!slides.length) return null;
  const sty = u => `background-image:url('${u}')`;
  const n = slides.length;
  return `<div class="media"><div class="mview"><div class="mscroll" id="mscroll" tabindex="0" aria-label="Screenshots from Steam’s store page">${slides.map(m => `<div class="slide${m.k === 'trailer' ? ' trailer' : ''}" style="${sty(m.src)}">${m.k === 'trailer' ? `<button class="playbig" type="button" data-act="open" data-arg="${esc(link)}" aria-label="Watch the trailer on Steam">${ic('PlayIcon', 26)}</button><span class="slide-tag">Trailer · plays on Steam</span>` : ''}</div>`).join('')}</div>
    ${n > 1 ? `<button class="mnav prev" type="button" data-act="mnav" data-arg="-1" aria-label="Previous">${ic('ArrowLeft01Icon', 18)}</button><button class="mnav next" type="button" data-act="mnav" data-arg="1" aria-label="Next">${ic('ArrowRight01Icon', 18)}</button><span class="mcount" id="mcount">1 / ${n}</span>` : ''}</div>
    ${n > 1 ? `<div class="mthumbs">${slides.map((m, i) => `<button class="mthumb${i ? '' : ' on'}" type="button" style="${sty(m.thumb || m.src)}" data-act="mslide" data-arg="${i}" aria-label="${m.k === 'trailer' ? 'Trailer' : 'Screenshot ' + (i + (slides[0].k === 'trailer' ? 0 : 1))}">${m.k === 'trailer' ? ic('PlayIcon', 16) : ''}</button>`).join('')}</div>` : ''}</div>`;
}

const reqCol = (title, rows) => (rows.length ? `<div><h4 class="t3">${title}</h4><ul>${rows.map(([k, v]) => `<li>${k ? `<b>${esc(k)}</b>` : ''}${esc(v)}</li>`).join('')}</ul></div>` : '');
const ck = on => (on ? ic('CheckmarkCircle02Icon', 16) : '<span class="cap">—</span>');

/* the sections under the buy box */
export function bodyOf(d) {
  const about = d.about.length ? d.about.map(b => (b.h ? `<h3 class="t3 ab-h">${esc(b.h)}</h3>` : b.li ? `<ul class="ab-ul">${b.li.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : `<p>${esc(b.p)}</p>`)).join('') : (d.short ? `<p>${esc(d.short)}</p>` : '');
  return `${about ? `<div class="about-wrap"><div class="head" style="margin:8px 0 10px"><h2 class="t2">About this game</h2>${tag()}</div><div class="about">${about}</div><button class="link" type="button" data-act="aboutmore" style="margin-top:8px">Read more</button></div>` : ''}
    ${d.min.length || d.rec.length ? `<section class="card pad"><div class="head" style="margin:0 0 14px"><h2 class="t2">System requirements</h2>${tag()}</div><div class="reqs">${reqCol('Minimum', d.min)}${reqCol('Recommended', d.rec)}</div></section>` : ''}
    ${d.langs.length ? `<section class="card pad"><div class="head" style="margin:0 0 6px"><h2 class="t2">Languages supported</h2>${tag()}</div><div class="tscroll"><table class="ltable"><thead><tr><th>Language</th><th>Interface</th><th>Full audio</th></tr></thead><tbody>${d.langs.map(l => `<tr><td>${esc(l.l)}</td><td>${ck(true)}</td><td>${ck(l.audio)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
}

/* the facts column */
export function factsOf(d) {
  const kv = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
  const chips = (title, list) => (list.length ? `<div><div class="cap" style="margin-bottom:8px">${title}</div><div class="chips">${list.map(x => `<span class="chip">${esc(x)}</span>`).join('')}</div></div>` : '');
  return `${d.short ? `<p class="shortd">${esc(d.short)}</p>` : ''}
    <dl class="kv">${kv('Released', esc(d.soon ? 'Coming soon' : d.release))}${kv('Developer', d.dev.map(esc).join(', '))}${kv('Publisher', d.pub.map(esc).join(', '))}${kv('Platforms', esc(plats(d)))}${kv('Rating', d.age ? 'Age ' + esc(d.age) + '+' : '')}${kv('Metacritic', d.meta ? nf(d.meta) : '')}</dl>
    ${chips('Genres', d.genres)}${chips('Features', d.cats.slice(0, 12))}
    ${d.notes ? `<div class="card pad note-box"><div class="cap">Content descriptors</div><div style="font-size:13px;margin-top:4px">${esc(d.notes.slice(0, 220))}</div></div>` : ''}
    <div class="cap">${tag()} Everything in this column comes from Steam’s store website. Prices are in USD.</div>`;
}

/* where the page stands: what to show in place of the details while they load or when they could not */
export function statusOf(id) {
  if (data.getDetails(id)) return '';
  if (data.detailsFailed(id)) {
    return `<section class="card pad"><div class="empty-note"><div class="t3">No Plus details for this game ${tag()}</div><div class="cap">Steam’s store site may have no page for it, may be rate limiting, or the unofficial endpoint may have changed. Reviews, players and news below are unaffected.</div><div class="actions" style="margin-top:10px">${btn('Try again', { variant: 'raised', act: 'plusretry' })}</div></div></section>`;
  }
  return `<section class="card pad"><div class="skeleton" style="height:56px"></div><div class="cap" style="margin-top:8px">Loading price and details… ${tag()}</div></section>`;
}
