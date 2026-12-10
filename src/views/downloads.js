import { esc } from '../lib/util.js';
import { ic, btn, ibtn, art, bar } from '../ui/kit.js';
import { dl, pct } from '../data/downloads.js';
import { gm } from '../data/model.js';
import { loadApps } from '../data/steam.js';

const gb = b => (b / 1e9).toFixed(1);

export const downloads = {
  load: () => loadApps([dl.active && dl.active.app, ...dl.queue.map(x => x.app), ...dl.done.map(x => x.app)].filter(Boolean)),
  side() {
    return `<div class="sec">Downloads</div>
      <div class="side-card" style="margin-top:6px"><div class="cap">Installs and updates are still handled by the Steam client. This page fills in once Piston can read Steam’s download state.</div></div>`;
  },
  stage() {
    const a = dl.active, g = a && gm(a.app);
    const active = a ? `<section class="card dl-now" aria-label="Downloading">${art(g, '', 120)}
      <div class="in"><div style="display:flex;align-items:flex-start;gap:12px"><div class="grow"><div class="kicker">${a.paused ? 'Paused' : 'Downloading'}</div><div class="t2">${esc(g.title)}</div><div class="cap">${esc(a.what)}</div></div></div>
        ${bar(pct(a), ' class="js-bar"')}
        <div style="display:flex;gap:12px" class="cap"><span>${gb(a.doneBytes)} of ${gb(a.totalBytes)} GB · ${pct(a)}%</span></div>
      </div></section>`
      : `<div class="card empty-card"><div class="t3">Nothing downloading</div><div class="cap">Start an install or update in Steam and it will show up here.</div><div class="actions" style="justify-content:center;margin-top:14px">${btn('Open Steam downloads', { variant: 'raised', trail: 'ArrowUpRight01Icon', act: 'open', arg: 'steam://open/downloads' })}</div></div>`;
    const item = (x, right) => { const gg = gm(x.app); return `<div class="li"><span></span>${art(gg, '', 40)}<div class="grow"><div class="t3">${esc(gg.title)}</div><div class="cap">${esc(x.what)} · ${esc(x.size)}</div></div><span class="cap">${esc(right)}</span><div class="actions"></div></div>`; };
    return `<div class="page" style="max-width:980px">
      <div class="head"><div><h1 class="t1">Downloads</h1><div class="cap" style="margin-top:2px">${a ? 1 : 0} active · ${dl.queue.length} in queue</div></div></div>
      ${active}
      ${dl.queue.length ? `<div class="head"><h2 class="t2">Up next</h2></div><div class="card list q">${dl.queue.map(x => item(x, x.state)).join('')}</div>` : ''}
      ${dl.done.length ? `<div class="head"><h2 class="t2">Completed</h2></div><div class="card list q">${dl.done.map(x => item(x, x.when)).join('')}</div>` : ''}
    </div>`;
  },
};
