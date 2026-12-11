/* In-app updates, as the UI sees them.
 *
 * Rust (src-tauri/src/updater.rs) owns everything: whether this build has updates switched on, the check against the
 * release feed, the download and the signature check. A build without an updater key answers `configured: false` and
 * this module never asks for anything else, so nothing is fetched and the menu says updates are off.
 * Nothing runs by itself: a check happens only when the person asks for one.
 */
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../lib/util.js';

/* phase: 'idle' (not asked yet) | 'off' (no updater in this build) | 'checking' | 'current' | 'available' | 'installing' | 'error' */
export const upd = { phase: 'idle', current: '', version: '', notes: '', error: '' };

const msg = e => String((e && e.message) || e || 'Something went wrong').slice(0, 200);

/* at startup: is there an updater in this build, and which version is running. Local only, no network. */
export async function loadUpdateStatus() {
  if (!inTauri()) return;
  try {
    const s = await invoke('update_status');
    upd.current = String(s.current || '');
    upd.phase = s.configured ? 'idle' : 'off';
  } catch { upd.phase = 'off'; }
}

export async function checkForUpdate() {
  if (upd.phase === 'off' || upd.phase === 'checking' || upd.phase === 'installing') return upd;
  upd.phase = 'checking'; upd.error = '';
  try {
    const r = await invoke('update_check');
    if (r.state === 'available') { upd.phase = 'available'; upd.version = String(r.version); upd.notes = String(r.notes || ''); }
    else if (r.state === 'unconfigured') upd.phase = 'off';
    else upd.phase = 'current';
  } catch (e) { upd.phase = 'error'; upd.error = msg(e); }
  return upd;
}

/* downloads, verifies and installs the update the last check found; the app restarts when it is done */
export async function installUpdate() {
  if (upd.phase !== 'available') return upd;
  upd.phase = 'installing'; upd.error = '';
  try { await invoke('update_install'); }
  catch (e) { upd.phase = 'error'; upd.error = msg(e); }
  return upd;
}
