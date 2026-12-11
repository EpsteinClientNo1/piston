import { esc, dateLabel, inTauri } from '../lib/util.js';
import { bytes } from '../lib/format.js';
import { btn, art, bar } from '../ui/kit.js';
import { active, waiting, recent, pct, kind, PHASE, progressText, speedText } from '../data/downloads.js';
import { bridge, ready, installedApp } from '../data/bridge.js';
import { gm } from '../data/model.js';
import { loadApps } from '../data/steam.js';

/* the game's art, with the name Steam has on disk (runtimes and unowned apps have no store page to name them) */
const gameOf = a => ({ ...gm(a.id), title: a.name });
const where = a => a.libraryLabel || a.library.split(/[\\/]/).filter(Boolean).pop() || '';

/* Progress arrives often; the page only moves the bar and the numbers instead of redrawing. */
export function patchLive(root = document) {
  for (const card of root.querySelectorAll('[data-live-app]')) {
    const a = installedApp(card.dataset.liveApp);
    if (!a || a.status !== 'working') continue;
    card.querySelector('.js-bar').style.width = pct(a) + '%';
    card.querySelector('.js-done').textContent = progressText(a);
    card.querySelector('.js-speed').textContent = speedText(a);
  }
}

const notice = (title, text, actions = '') => `<div class="card empty-card"><div class="t3">${title}</div><div class="cap">${text}</div>${actions ? `<div class="actions" style="justify-content:center;margin-top:14px">${actions}</div>` : ''}</div>`;

function waitingLabel(a) {
  if (a.status === 'paused') return 'Paused';
  if (a.status === 'working') return PHASE[a.phase] || 'Working';
  if (a.fullyInstalled && a.autoUpdate === 'onLaunch') return 'Updates when you launch it';
  return a.scheduled ? 'Scheduled' : 'Waiting for Steam';
}

export const downloads = {
  load: () => loadApps([...[active()].filter(Boolean), ...waiting(), ...recent()].filter(a => !a.tool).map(a => a.id)),
  side() {
    const libs = bridge.libraries;
    return `<div class="sec">Steam libraries</div>
      ${libs.length ? libs.map(l => `<div class="side-card" style="margin-top:6px"><div class="t3">${esc(l.label || l.path.split(/[\\/]/).filter(Boolean).pop() || l.path)}</div>
        <div class="cap">${l.online ? `${l.count} ${l.count === 1 ? 'game' : 'games'}` : 'Not connected right now'}</div><div class="cap" style="word-break:break-all">${esc(l.path)}</div></div>`).join('')
        : `<div class="side-card" style="margin-top:6px"><div class="cap">${bridge.installed ? 'No library folders found.' : 'Piston reads Steam’s library folders once it finds Steam on this device.'}</div></div>`}
      <div class="side-card" style="margin-top:12px"><div class="cap">Pause, resume and reorder happen in Steam. Piston only reads what Steam has on disk, so this page never changes a download.</div></div>
      ${bridge.issues.length ? `<div class="side-card" style="margin-top:12px"><div class="t3">Couldn’t read</div>${bridge.issues.map(i => `<div class="cap" style="word-break:break-word">${esc(i)}</div>`).join('')}</div>` : ''}`;
  },
  stage() {
    const head = sub => `<div class="head"><div><h1 class="t1">Downloads</h1><div class="cap" style="margin-top:2px">${sub}</div></div></div>`;
    const page = inner => `<div class="page" style="max-width:980px">${inner}</div>`;
    if (!inTauri()) return page(head('Desktop app only') + notice('Download progress needs the desktop app', 'Piston reads Steam’s files on this device, which a browser tab cannot do. Run the app with npm run app.'));
    if (bridge.phase === 'error') return page(head('Not available') + notice('Couldn’t look for Steam', esc(bridge.error || 'The local bridge did not answer.')));
    if (!ready()) return page(head('Looking for Steam…') + `<div class="card empty-card"><span class="skeleton" style="display:block;height:14px;width:30%;margin:0 auto"></span></div>`);
    if (!bridge.installed) return page(head('Steam not found') + notice('Steam isn’t installed on this device', 'Piston looks in the places Steam installs to. Install Steam, then open it once and this page fills in.', btn('Get Steam', { variant: 'raised', trail: 'ArrowUpRight01Icon', act: 'open', arg: 'https://store.steampowered.com/about/' })));

    const a = active(), q = waiting(), done = recent(), g = a && gameOf(a);
    const stopped = !bridge.running && (a || q.length) ? `<div class="card" style="padding:14px 18px;margin-bottom:16px;display:flex;align-items:center;gap:14px"><div class="grow"><div class="t3">Steam isn’t running</div><div class="cap">What follows is where Steam left off. Nothing moves until Steam is open.</div></div>${btn('Start Steam', { variant: 'raised', act: 'steammain' })}</div>` : '';
    const live = a ? `<section class="card dl-now" aria-label="${kind(a)}" data-live-app="${a.id}">${art(g, '', 120)}
      <div class="in"><div class="grow"><div class="kicker">${esc(PHASE[a.phase] || 'Working')}</div><div class="t2">${esc(a.name)}</div><div class="cap">${kind(a)}${where(a) ? ' · ' + esc(where(a)) : ''}</div></div>
        ${bar(pct(a), ' class="js-bar"')}
        <div style="display:flex;gap:12px;justify-content:space-between" class="cap"><span class="js-done">${esc(progressText(a))}</span><span class="js-speed">${esc(speedText(a))}</span></div>
        <div class="actions">${btn('Open in Steam', { variant: 'raised', trail: 'ArrowUpRight01Icon', act: 'steam', arg: 'downloads' })}</div>
      </div></section>`
      : `<div class="card empty-card"><div class="t3">${q.length ? 'Nothing is downloading right now' : 'Nothing downloading'}</div><div class="cap">${q.length ? 'These are waiting on Steam.' : 'Install a game from your library, or start an update in Steam, and it will show up here.'}</div><div class="actions" style="justify-content:center;margin-top:14px">${btn('Open Steam downloads', { variant: 'raised', trail: 'ArrowUpRight01Icon', act: 'steam', arg: 'downloads' })}</div></div>`;
    const item = (x, right, sub) => `<div class="li"><span></span>${art(gameOf(x), '', 40)}<div class="grow"><div class="t3">${esc(x.name)}</div><div class="cap">${sub}</div></div><span class="cap">${esc(right)}</span><div class="actions"></div></div>`;
    const sizeOf = x => (x.toDownload ? bytes(x.toDownload) + ' to download' : x.size ? bytes(x.size) : '');
    const count = (a ? 1 : 0) + q.length;
    return page(`${head(count ? `${a ? 1 : 0} active · ${q.length} waiting` : bridge.running ? 'Steam is running' : 'Steam isn’t running')}
      ${stopped}${live}
      ${q.length ? `<div class="head"><h2 class="t2">Up next</h2></div><div class="card list q">${q.map(x => item(x, waitingLabel(x), esc([kind(x) === 'Updating' ? 'Update' : 'Install', sizeOf(x)].filter(Boolean).join(' · ')) + (x.status === 'paused' && x.fraction != null ? ' · ' + pct(x) + '% done' : ''))).join('')}</div>` : ''}
      ${done.length ? `<div class="head"><h2 class="t2">Recently installed or updated</h2></div><div class="card list q">${done.map(x => item(x, dateLabel(x.updated), esc(bytes(x.size)))).join('')}</div>` : ''}`);
  },
};
