import { S } from '../state.js';
import { esc, nf, safeUrl } from '../lib/util.js';
import { ic, btn, ibtn, art, priceHtml, PLAT } from '../ui/kit.js';
import { getApp, getFeatured, appFailed } from '../data/steam.js';
import { has } from '../data/library.js';
import { gm } from '../data/model.js';
import { dealCard } from './store.js';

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

function slidesOf(s) {
  const out = [];
  if (s.movies) out.push({ k: 'trailer', src: s.trailerThumb || (s.shots[0] && s.shots[0].full) || s.header, thumb: s.trailerThumb || s.header });
  s.shots.forEach(x => out.push({ k: 'shot', src: x.full, thumb: x.thumb || x.full }));
  if (!s.shots.length && !s.movies && s.header) out.push({ k: 'shot', src: s.header, thumb: s.header });
  return out;
}

export function storeGame(id) {
  const s = getApp(id);
  if (!s && appFailed(id)) return `<div class="page"><div class="head"><button class="link" type="button" data-act="back">${ic('ArrowLeft01Icon', 14)} Back</button></div><div class="card empty-card"><div class="t3">Couldn’t load this game</div><div class="cap">Steam didn’t answer, or this isn’t a store page. Check the connection and try again.</div><div class="actions" style="justify-content:center;margin-top:14px">${btn('Try again', { variant: 'raised', act: 'retry' })}</div></div></div>`;
  if (!s) return `<div class="page"><div class="head"><button class="link" type="button" data-act="back">${ic('ArrowLeft01Icon', 14)} Back</button></div><div class="card empty-card"><div class="t3">Loading…</div><div class="cap">Fetching this game from the Steam store.</div></div></div>`;
  const g = gm(id), name = esc(s.name), own = has(id);
  const slides = slidesOf(s);
  const sty = u => u ? `background-image:url('${safeUrl(u)}')` : `background:color-mix(in srgb,var(--hue-${g.hue}) 16%,var(--surface-white))`;
  const storeUrl = `https://store.steampowered.com/app/${s.app}`;
  const priceRow = s.price ? priceHtml({ off: s.price.off, was: s.price.initial, now: s.price.final }) : `<span class="now">${s.free ? 'Free to Play' : s.soon ? 'Coming soon' : 'No price listed'}</span>`;
  const plats = s.plat.map(p => PLAT[p] || p).join(' · ');
  const buy = `<section class="card buy" data-spec="Purchase box · package name and price come from Store packages, pricing and release dates">
    <div class="buy-t"><h2 class="t2">${own ? 'In your library' : s.free ? 'Play ' + name : 'Buy ' + name}</h2><span class="cap">${own ? 'Added on this device' : esc(plats)}</span></div>
    <div class="buy-r">${own ? '' : `<span class="price">${priceRow}</span>`}
      <div class="actions">${own ? btn('Play', { variant: 'primary', icon: 'PlayIcon', act: 'play', arg: id }) + btn('Library page', { variant: 'raised', act: 'game', arg: id })
        : btn(s.free ? 'Get on Steam' : 'Buy on Steam', { variant: 'primary', icon: 'ShoppingCart01Icon', act: 'open', arg: storeUrl }) + btn('Add to library', { variant: 'raised', icon: 'PlusSignIcon', act: 'libadd', arg: id })}</div></div></section>`;
  const media = slides.length ? `<div class="media">
    <div class="mview"><div class="mscroll" id="mscroll" tabindex="0" aria-label="Trailer and screenshots">${slides.map(m => `<div class="slide${m.k === 'trailer' ? ' trailer' : ''}" style="${sty(m.src)}" data-spec="${m.k === 'trailer' ? 'Trailer · up to 1920 × 1080 · 16:9 · H.264 + AAC' : 'Screenshot · min 1920 × 1080 · 16:9 · gameplay only'}">${m.k === 'trailer' ? `<button class="playbig" type="button" data-act="open" data-arg="${storeUrl}" aria-label="Watch the trailer on Steam">${ic('PlayIcon', 26)}</button><span class="slide-tag">Trailer · opens on Steam</span>` : ''}</div>`).join('')}</div>
      ${slides.length > 1 ? `<button class="mnav prev" type="button" data-act="mnav" data-arg="-1" aria-label="Previous">${ic('ArrowLeft01Icon', 18)}</button><button class="mnav next" type="button" data-act="mnav" data-arg="1" aria-label="Next">${ic('ArrowRight01Icon', 18)}</button><span class="mcount" id="mcount">1 / ${slides.length}</span>` : ''}</div>
    ${slides.length > 1 ? `<div class="mthumbs" data-spec="Thumbnails · 232 × 130 · generated by Steam">${slides.map((m, i) => `<button class="mthumb${i ? '' : ' on'}" type="button" style="${sty(m.thumb)}" data-act="mslide" data-arg="${i}" aria-label="${m.k === 'trailer' ? 'Trailer' : 'Screenshot ' + (i + (slides[0].k === 'trailer' ? 0 : 1))}">${m.k === 'trailer' ? ic('PlayIcon', 16) : ''}</button>`).join('')}</div>` : ''}</div>` : '';
  const about = s.about.length ? s.about.map(b => b.h ? `<h3 class="t3 ab-h">${esc(b.h)}</h3>` : b.li ? `<ul class="ab-ul">${b.li.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : `<p>${esc(b.p)}</p>`).join('') : `<p>${esc(s.short)}</p>`;
  const reqCol = (title, rows) => rows.length ? `<div><h4 class="t3">${title}</h4><ul>${rows.map(([k, v]) => `<li>${k ? `<b>${esc(k)}</b>` : ''}${esc(v)}</li>`).join('')}</ul></div>` : '';
  const reqs = s.min.length || s.rec.length ? `<section class="card pad" data-spec="System requirements · minimum and recommended, per platform"><h2 class="t2" style="margin-bottom:14px">System requirements</h2><div class="reqs">${reqCol('Minimum', s.min)}${reqCol('Recommended', s.rec)}</div></section>` : '';
  const ck = on => on ? ic('CheckmarkCircle02Icon', 16) : '<span class="cap">—</span>';
  const langs = s.langs.length ? `<section class="card pad" data-spec="Languages · interface, full audio and subtitles per language"><h2 class="t2" style="margin-bottom:6px">Languages supported</h2><div class="tscroll"><table class="ltable"><thead><tr><th>Language</th><th>Interface</th><th>Full audio</th></tr></thead><tbody>${s.langs.map(l => `<tr><td>${esc(l.l)}</td><td>${ck(true)}</td><td>${ck(l.audio)}</td></tr>`).join('')}</tbody></table></div></section>` : '';
  const rev = `<section class="card pad" data-spec="User reviews · summary and recent versus all-time"><div class="rv-h"><h2 class="t2">User reviews</h2>${s.meta ? `<span class="chip">Metacritic ${s.meta}</span>` : ''}</div>
    <div class="rv-b"><div><div class="rvbig">${s.recs ? nf(s.recs) : '—'}</div><div class="cap">reviews on Steam</div></div>${s.ach ? `<div><div class="rvbig">${nf(s.ach)}</div><div class="cap">Steam achievements</div></div>` : ''}${s.dlc ? `<div><div class="rvbig">${nf(s.dlc)}</div><div class="cap">DLC available</div></div>` : ''}</div></section>`;
  const f = getFeatured(), more = f ? f.top.filter(i => i.app !== s.app).slice(0, 4).map(dealCard).join('') : '';
  const kv = (k, v) => v ? `<dt>${k}</dt><dd>${v}</dd>` : '';
  const link = (href, label) => `<button class="eg-btn eg-btn--ghost" type="button" data-act="open" data-arg="${esc(href)}"><span class="eg-label">${label}</span>${ic('ArrowUpRight01Icon', 14)}</button>`;
  const side = `<aside class="scol">
    <div class="hcap" style="${sty(s.header)}" role="img" aria-label="${name} header capsule" data-spec="Header capsule · 920 × 430"></div>
    <p class="shortd" data-spec="Short description · plain text, a few hundred characters">${esc(s.short)}</p>
    <dl class="kv" data-spec="Release date, developer and publisher">${kv('Released', esc(s.soon ? 'Coming soon' : s.release))}${kv('Developer', s.dev.map(esc).join(', '))}${kv('Publisher', s.pub.map(esc).join(', '))}${kv('Platforms', esc(plats))}${kv('Rating', s.age ? 'Age ' + esc(s.age) + '+' : '')}</dl>
    <div data-spec="Tags · 5 or more, top 20 shown, ordered by weight"><div class="cap" style="margin-bottom:8px">Genres</div><div class="chips">${s.genres.map(x => `<span class="chip">${esc(x)}</span>`).join('')}</div></div>
    ${s.cats.length ? `<div data-spec="Features and categories"><div class="cap" style="margin-bottom:8px">Features</div><div class="chips">${s.cats.slice(0, 12).map(x => `<span class="chip">${esc(x)}</span>`).join('')}</div></div>` : ''}
    ${s.notes ? `<div class="card pad note-box" data-spec="Content survey · age rating and content descriptors"><div class="cap">Content descriptors</div><div style="font-size:13px;margin-top:4px">${esc(s.notes.slice(0, 220))}</div></div>` : ''}
    <div class="links" data-spec="Links · website and community, set in Basic Info">${link(storeUrl, 'View on Steam')}${s.site ? link(s.site, 'Visit the website') : ''}${link(`https://steamcommunity.com/app/${s.app}`, 'Community hub')}</div>
  </aside>`;
  const specPanel = `<section class="card pad specpanel"><h2 class="t2">Steamworks asset and text specs</h2><p class="cap" style="margin:4px 0 12px">Sizes from the Steamworks documentation. The labels on this page show where each one appears.</p><div class="tscroll"><table class="ltable stbl"><thead><tr><th>Asset</th><th>Size</th><th>Needed</th><th>Where it appears</th></tr></thead><tbody>${SPEC.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`;
  return `<div class="spage">${s.hero ? `<div class="sbg" style="background-image:url('${safeUrl(s.hero)}'),url('${safeUrl(s.header)}')" data-spec="Page background · 1438 × 810 · optional"></div>` : ''}
  <div class="page">
    <div class="head" style="margin-bottom:6px"><button class="link" type="button" data-act="back">${ic('ArrowLeft01Icon', 14)} Back</button><span class="cap">Store › ${esc(s.genres[0] || 'Games')}</span><span class="grow"></span>${btn('Asset specs', { variant: S.spec ? 'primary' : 'raised', icon: 'InformationCircleIcon', act: 'spec' })}</div>
    <h1 class="t1" style="font-size:30px;margin:6px 0 18px">${name}</h1>
    <div class="sg"><div class="scol">${media}${buy}
      <div class="about-wrap"><div class="head" style="margin:8px 0 10px"><h2 class="t2">About this game</h2></div><div class="about" data-spec="About This Game · formatted text, screenshots and GIFs; no outside links">${about}</div><button class="link" type="button" data-act="aboutmore" style="margin-top:8px">Read more</button></div>
      ${reqs}${langs}${rev}</div>
      ${side}</div>
    ${more ? `<div class="head"><h2 class="t2">Top sellers right now</h2></div><div class="deals">${more}</div>` : ''}
    <div class="head"><span class="cap">Names, art and details are loaded from Steam’s public store data and belong to their owners. Prices are in USD.</span></div>
    ${specPanel}
  </div></div>`;
}
