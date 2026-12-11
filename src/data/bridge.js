/* The local Steam bridge, as the UI sees it.
 *
 * Rust (src-tauri/src/bridge) reads Steam's own files, read only, and tells us what is installed and what state each
 * install or update is in. This module keeps the latest answer, answers questions about single apps, and tells the shell
 * whether a change needs a redraw ('shape') or only moves a progress bar ('progress').
 *
 * Everything shown from here is read from files on this device. Launching, installing and uninstalling are hand-offs:
 * Piston opens a steam:// link and the real Steam client does the work.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { inTauri } from '../lib/util.js';
import { bump } from './version.js';

export const bridge = {
  /* 'idle' until the first answer arrives; 'off' in a plain browser; 'error' when the Rust side did not answer */
  phase: 'idle',
  installed: false, running: false, installPath: '', libraries: [], apps: [], issues: [], error: '',
};

let byId = new Map();
let shape = '';
const listeners = [];
export const onBridge = fn => { listeners.push(fn); };

/* ---------- reading the answer ---------- */
const num = v => (Number.isFinite(+v) ? +v : 0);
const cleanApp = a => ({
  id: num(a.appid), name: String(a.name || 'App ' + a.appid), status: String(a.status), phase: a.phase || null,
  fullyInstalled: !!a.fullyInstalled, size: num(a.sizeOnDisk), updated: num(a.lastUpdated),
  build: num(a.buildId), lastOwner: /^\d{17}$/.test(String(a.lastOwner)) ? String(a.lastOwner) : '', targetBuild: num(a.targetBuildId),
  toDownload: num(a.bytesToDownload), downloaded: num(a.bytesDownloaded), toStage: num(a.bytesToStage), staged: num(a.bytesStaged),
  fraction: a.fraction == null ? null : num(a.fraction), autoUpdate: String(a.autoUpdate), scheduled: num(a.scheduledUpdate),
  running: !!a.appRunning, filesPresent: a.filesPresent !== false, tool: !!a.isTool, library: String(a.library || ''), libraryLabel: String(a.libraryLabel || ''),
});

const shapeOf = () => JSON.stringify([
  bridge.phase, bridge.installed, bridge.running, bridge.libraries.map(l => [l.path, l.online, l.count]), bridge.issues,
  bridge.apps.map(a => [a.id, a.name, a.status, a.phase, a.fullyInstalled, a.filesPresent, a.size, a.updated, a.build, a.lastOwner, a.targetBuild, a.autoUpdate]),
]);

/* download speed, measured from how fast the manifest's byte counters actually move (no guessing) */
const samples = new Map();
const WINDOW_MS = 20000;
function sample(now) {
  const live = new Set();
  for (const a of bridge.apps) {
    if (a.status !== 'working' && a.status !== 'paused') continue;
    live.add(a.id);
    const list = samples.get(a.id) || [];
    const b = a.downloaded + a.staged;
    if (!list.length || list[list.length - 1].b !== b) list.push({ t: now, b });
    while (list.length && now - list[0].t > WINDOW_MS) list.shift();
    samples.set(a.id, list);
  }
  for (const id of [...samples.keys()]) if (!live.has(id)) samples.delete(id);
}
/* bytes per second while a download is moving, or null when there is not enough to say */
export function speedOf(id, now = Date.now()) {
  const l = samples.get(+id);
  const a = byId.get(+id);
  if (!l || l.length < 2 || !a || a.status !== 'working' || a.phase !== 'downloading') return null;
  const first = l[0], last = l[l.length - 1], dt = (last.t - first.t) / 1000;
  if (dt < 2 || last.b <= first.b || now - last.t > WINDOW_MS) return null;
  return (last.b - first.b) / dt;
}

export function adopt(raw) {
  if (!raw) return;
  bridge.phase = 'ready';
  bridge.installed = !!raw.installed; bridge.running = !!raw.running; bridge.installPath = String(raw.installPath || ''); bridge.error = '';
  bridge.apps = (raw.apps || []).map(cleanApp);
  bridge.libraries = (raw.libraries || []).map(l => ({ path: String(l.path), label: String(l.label || ''), online: !!l.online, count: num(l.appCount) }));
  bridge.issues = (raw.issues || []).map(String).slice(0, 5);
  byId = new Map(bridge.apps.map(a => [a.id, a]));
  sample(Date.now());
  const s = shapeOf(), changed = s !== shape;
  shape = s;
  if (changed) bump();
  for (const f of listeners) f(changed ? 'shape' : 'progress');
}

export async function startBridge() {
  if (!inTauri()) { bridge.phase = 'off'; return; }
  try {
    await listen('steam-bridge-changed', e => adopt(e.payload));
    adopt(await invoke('steam_bridge_status'));
  } catch (e) {
    bridge.phase = 'error'; bridge.error = String((e && e.message) || e);
    shape = ''; bump(); for (const f of listeners) f('shape');
  }
}

export async function rescan() {
  if (!inTauri()) return;
  try { adopt(await invoke('steam_bridge_rescan')); } catch { /* the next event will bring the state */ }
}

/* ---------- questions the views ask ---------- */
export const ready = () => bridge.phase === 'ready';
export const hasSteam = () => ready() && bridge.installed;
export const installedApp = id => byId.get(+id) || null;
/* the games on this device (runtimes and redistributables left out) */
export const installedGames = () => bridge.apps.filter(a => a.fullyInstalled && !a.tool && a.status !== 'uninstalling');
export const isInstalled = id => { const a = byId.get(+id); return !!a && a.fullyInstalled && a.status !== 'uninstalling'; };

/* What the main button on a game should do right now:
 *   play     it is installed, or Piston cannot see Steam's files (then Steam decides)
 *   install  Steam is here and the game is not
 *   busy     an install or update is under way: show the progress */
export function mode(id) {
  if (!hasSteam()) return 'play';
  const a = byId.get(+id);
  if (!a) return 'install';
  if (a.fullyInstalled && a.status !== 'uninstalling') return 'play';
  if (a.status === 'working' || a.status === 'paused' || a.status === 'pending') return 'busy';
  return 'install';
}

/* ---------- handing actions to Steam ---------- */
const isBrowser = () => !inTauri();
export async function steam(action, appid) {
  if (isBrowser()) {
    const url = { play: `steam://rungameid/${appid}`, install: `steam://install/${appid}`, uninstall: `steam://uninstall/${appid}`, details: `steam://nav/games/details/${appid}`, downloads: 'steam://open/downloads', main: 'steam://open/main', store: `steam://store/${appid}`, cart: 'steam://url/StoreCart', storehome: 'steam://url/StoreFrontPage' }[action];
    if (url) window.open(url, '_blank', 'noopener');
    return { steamInstalled: true, steamRunning: true };
  }
  return invoke('steam_bridge_open', { action, appid: appid == null ? null : +appid });
}
