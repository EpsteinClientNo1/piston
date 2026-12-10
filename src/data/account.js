/* Steam account state: who is signed in and what they own.
 *
 * The sign-in itself, and the session it produces, live in Rust (src-tauri/src/account.rs). This side only ever sees
 * the public profile and the owned-games list; it never receives a cookie or a token.
 */
import { invoke } from '@tauri-apps/api/core';
import { safeUrl } from '../lib/util.js';
import { bump } from './version.js';

export const acct = { status: 'unknown', profile: null, owned: null, ownedFailed: false };

const clean = p => p && { steamid: String(p.steamid), name: String(p.name || 'Steam user'), avatar: safeUrl(p.avatar), persisted: !!p.persisted };

export const signedIn = () => acct.status === 'in';

async function adopt(profile) {
  acct.profile = clean(profile); acct.status = 'in'; acct.owned = null; acct.ownedFailed = false;
}

/* at startup: pick up a session saved by an earlier run, if any */
export async function restore() {
  try { const p = await invoke('steam_session'); if (p) await adopt(p); else acct.status = 'out'; }
  catch { acct.status = 'out'; }
}

export async function signIn() {
  acct.status = 'signing';
  try { await adopt(await invoke('steam_sign_in')); }
  catch (e) { acct.status = 'out'; throw e; }
}

export async function signOut() {
  acct.status = 'out'; acct.profile = null; acct.owned = null; acct.ownedFailed = false;
  try { await invoke('steam_sign_out'); } catch { /* the UI is already signed out */ }
}

/* ---------- owned games ---------- */
let wait = null;
const norm = g => ({ id: +g.appid, name: String(g.name || 'App ' + g.appid), minutes: +g.playtime_forever || 0, last: +g.rtime_last_played || 0 });

export function loadOwned() {
  if (acct.owned) return Promise.resolve(acct.owned);
  if (!wait) wait = invoke('steam_owned_games').then(raw => {
    acct.owned = (raw || []).map(norm).sort((a, b) => b.last - a.last || a.name.localeCompare(b.name));
    acct.ownedFailed = false;
    bump();
    return acct.owned;
  }).catch(e => {
    acct.ownedFailed = String((e && e.message) || e);
    bump();
    throw e;
  }).finally(() => { wait = null; });
  return wait;
}

const byId = () => new Map((acct.owned || []).map(g => [g.id, g]));
let cache = { for: null, map: null };
export const ownedEntry = id => {
  if (!acct.owned) return null;
  if (cache.for !== acct.owned) cache = { for: acct.owned, map: byId() };
  return cache.map.get(+id) || null;
};
export const hours = m => (m < 1 ? 'Not played yet' : m < 60 ? m + ' min' : (m / 60).toFixed(m < 600 ? 1 : 0) + ' h');
