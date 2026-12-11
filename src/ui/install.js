/* Install state on tiles and game pages, from the local Steam bridge. Nothing here is invented: with no Steam files to
 * read, every function returns nothing and the page looks as it did before. */
import { esc, dateLabel } from '../lib/util.js';
import { bytes } from '../lib/format.js';
import { ic, btn, bar } from './kit.js';
import { hasSteam, installedApp, mode } from '../data/bridge.js';
import { pct, kind, PHASE, progressText, speedText } from '../data/downloads.js';

const chip = (cls, label, title) => `<span class="inst inst-${cls}" title="${esc(title || label)}">${label}</span>`;

/* corner badge on a library tile: a check for installed games, a short word for anything in motion */
export function tileBadge(id) {
  if (!hasSteam()) return '';
  const a = installedApp(id);
  if (!a || a.tool) return '';
  switch (a.status) {
    case 'working': return chip('live', pct(a) + '%', `${kind(a)} · ${PHASE[a.phase] || 'working'}`);
    case 'paused': return chip('warn', 'Paused', 'Paused in Steam');
    case 'pending': return chip('warn', a.fullyInstalled ? 'Update' : 'Queued', a.fullyInstalled ? 'Update waiting' : 'Install queued');
    case 'needsRepair': return chip('warn', 'Repair', 'Steam found missing or corrupt files');
    case 'uninstalling': return chip('warn', 'Removing', 'Steam is uninstalling this game');
    default: return a.fullyInstalled ? chip('ok', ic('CheckmarkCircle02Icon', 14), 'Installed') : '';
  }
}

/* the hover button on a tile: play, install, or open the progress, depending on what Steam has */
export function tileFab(id) {
  const m = mode(id);
  const [icon, act, arg, title] = m === 'install' ? ['Download04Icon', 'install', id, 'Install with Steam'] : m === 'busy' ? ['Download04Icon', 'nav', 'downloads', 'See progress'] : ['PlayIcon', 'play', id, 'Play in Steam'];
  return `<span class="playfab" data-act="${act}" data-arg="${arg}" title="${title}"><span class="fab">${ic(icon, 16)}</span></span>`;
}

/* the big button on the hero and the game page */
export function mainButton(id) {
  const m = mode(id), a = installedApp(id);
  if (m === 'install') return btn('Install', { variant: 'primary', icon: 'Download04Icon', act: 'install', arg: id });
  if (m === 'busy') return btn(a.status === 'working' ? `${kind(a)} ${pct(a)}%` : a.status === 'paused' ? 'Paused' : 'Queued', { variant: 'raised', icon: 'Download04Icon', act: 'nav', arg: 'downloads' });
  return btn('Play', { variant: 'primary', icon: 'PlayIcon', act: 'play', arg: id });
}

/* game page: a card while Steam is installing or updating, or has flagged a problem */
export function stateCard(id) {
  if (!hasSteam()) return '';
  const a = installedApp(id);
  if (!a) return '';
  if (a.status === 'working') {
    return `<div class="card dl-mini" data-live-app="${a.id}"><div class="grow"><div class="kicker">${esc(PHASE[a.phase] || 'Working')}</div><div class="t3">${kind(a)} in Steam</div>
      ${bar(pct(a), ' class="js-bar"')}<div style="display:flex;justify-content:space-between;gap:12px" class="cap"><span class="js-done">${esc(progressText(a))}</span><span class="js-speed">${esc(speedText(a))}</span></div></div>
      ${btn('Downloads', { variant: 'raised', act: 'nav', arg: 'downloads' })}</div>`;
  }
  const line = a.status === 'paused' ? ['Paused in Steam', (a.fullyInstalled ? 'An update' : 'The install') + (a.fraction != null ? ` is ${pct(a)}% done. Resume it in Steam.` : ' is paused. Resume it in Steam.')]
    : a.status === 'pending' ? [a.fullyInstalled ? 'Update waiting' : 'Install queued', a.fullyInstalled && a.autoUpdate === 'onLaunch' ? 'Steam updates this game when you launch it.' : 'Steam will start it when it gets to it.']
    : a.status === 'needsRepair' ? ['Steam found a problem', 'Files are missing or corrupt. Use “Verify integrity of game files” in Steam to repair it.']
    : a.status === 'uninstalling' ? ['Steam is uninstalling this game', 'This clears when Steam finishes.']
    : a.fullyInstalled && !a.filesPresent ? ['Game folder not found', 'Steam lists this game as installed but its folder is missing from the library.'] : null;
  return line ? `<div class="card dl-mini"><div class="grow"><div class="t3">${line[0]}</div><div class="cap">${esc(line[1])}</div></div>${a.status === 'paused' || a.status === 'pending' ? btn('Downloads', { variant: 'raised', act: 'nav', arg: 'downloads' }) : btn('Open in Steam', { variant: 'raised', act: 'details', arg: a.id })}</div>` : '';
}

/* rows for the game page's Details list */
export function installRows(id) {
  if (!hasSteam()) return [];
  const a = installedApp(id);
  if (!a || !a.fullyInstalled) return [];
  const where = a.libraryLabel || a.library;
  return [['On disk', a.size ? bytes(a.size) : ''], ['Install location', where], ['Last updated', a.updated ? dateLabel(a.updated) : ''], ['Updates', { always: 'Always keep updated', onLaunch: 'Only when launched', highPriority: 'High priority' }[a.autoUpdate] || '']].filter(r => r[1]);
}
