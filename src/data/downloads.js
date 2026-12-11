/* The download queue, read from Steam's app manifests through the bridge (src/data/bridge.js).
 *
 *   active   the one install or update Steam is working on (the first one, if Steam is doing several)
 *   waiting  installs and updates that are queued, paused, or working behind the active one
 *   recent   games installed or updated in the last two weeks, newest first
 */
import { bytes, rate, eta } from '../lib/format.js';
import { bridge, speedOf } from './bridge.js';

const live = a => a.status === 'working' || a.status === 'paused' || a.status === 'pending';
const order = a => (a.status === 'working' ? (a.phase === 'downloading' ? 0 : 1) : a.status === 'paused' ? 3 : 4);

export const active = () => bridge.apps.filter(a => a.status === 'working').sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))[0] || null;
export const waiting = () => { const cur = active(); return bridge.apps.filter(a => live(a) && a !== cur).sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name)); };
export const recent = (now = Date.now() / 1000) => bridge.apps.filter(a => a.fullyInstalled && !a.tool && a.status === 'installed' && a.updated && now - a.updated < 14 * 864e2).sort((a, b) => b.updated - a.updated).slice(0, 8);

export const pct = a => (a && a.fraction != null ? Math.min(100, Math.round(a.fraction * 100)) : 0);

/* "Installing" for a first install, "Updating" for an update on a game that is already on disk */
export const kind = a => (a.fullyInstalled ? 'Updating' : 'Installing');

export const PHASE = {
  downloading: 'Downloading', staging: 'Staging files', committing: 'Finishing up', preallocating: 'Preparing disk space', validating: 'Verifying files', updating: 'Updating',
};

/* bytes left in the step Steam is on, and how long they take at the measured speed */
export function remaining(a) {
  if (!a) return 0;
  if (a.toDownload > 0 && a.downloaded < a.toDownload) return a.toDownload - a.downloaded;
  return Math.max(0, a.toStage - a.staged);
}
export function etaSeconds(a) {
  const s = speedOf(a.id);
  return s ? remaining(a) / s : null;
}

/* "2.4 GB of 10 GB · 24%" for the step Steam is on */
export function progressText(a) {
  if (a.phase === 'staging' || a.phase === 'committing') return a.toStage ? `${bytes(a.staged)} of ${bytes(a.toStage)} staged · ${pct(a)}%` : '';
  return a.toDownload ? `${bytes(a.downloaded)} of ${bytes(a.toDownload)} · ${pct(a)}%` : (a.fraction == null ? '' : pct(a) + '%');
}
export function speedText(a) {
  const s = speedOf(a.id);
  if (!s) return '';
  const t = etaSeconds(a);
  return rate(s) + (t ? ' · about ' + eta(t) + ' left' : '');
}
