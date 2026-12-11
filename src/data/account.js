/* Steam account state: who is signed in, whether a Web API key is saved, and what they own.
 *
 * Sign-in is Steam OpenID, finished in Rust (src-tauri/src/openid.rs): Steam's own login page opens in the person's
 * browser and hands back only their SteamID. Their own Web API key is checked and kept in Rust too (account.rs). This
 * side only ever sees the public profile, a yes/no for "is a key saved", and the owned-games list. It never receives
 * the key back, and the key text only lives in the dialog's input until it is sent.
 */
import { invoke } from '@tauri-apps/api/core';
import { safeUrl } from '../lib/util.js';
import { bump } from './version.js';
import { iconUrl } from './art.js';

export const acct = { status: 'unknown', profile: null, owned: null, ownedFailed: null };

const clean = p => p && { steamid: String(p.steamid), name: String(p.name || 'Steam user'), avatar: safeUrl(p.avatar), persisted: !!p.persisted, hasKey: !!p.hasKey, store: String(p.store || 'your system’s credential store') };

/* Rust errors arrive as { code, message }; anything else is shown as plain text */
export const fail = e => (e && typeof e === 'object' && e.message ? { code: String(e.code || 'error'), message: String(e.message) } : { code: 'error', message: String(e || 'Something went wrong') });

export const signedIn = () => acct.status === 'in';
/* signed in, but still without the key that unlocks the library */
export const needsKey = () => signedIn() && !(acct.profile && acct.profile.hasKey);

function adopt(profile) {
  acct.profile = clean(profile); acct.status = 'in'; acct.owned = null; acct.ownedFailed = null;
  bump();
}

/* at startup: pick up an account saved by an earlier run, if any */
export async function restore() {
  try { const p = await invoke('steam_session'); if (p) adopt(p); else acct.status = 'out'; }
  catch { acct.status = 'out'; }
}

export async function signIn() {
  acct.status = 'signing';
  try { adopt(await invoke('steam_sign_in')); }
  catch (e) { acct.status = 'out'; throw fail(e); }
}

export async function cancelSignIn() {
  try { await invoke('steam_cancel_sign_in'); } catch { /* the sign-in call reports the outcome */ }
}

/* Rust checks the key with Steam first and keeps it only if Steam accepts it */
export async function saveKey(key) {
  try { const p = await invoke('steam_save_api_key', { key }); adopt(p); }
  catch (e) { throw fail(e); }
}

export async function removeKey() {
  try { adopt(await invoke('steam_remove_api_key')); }
  catch (e) { throw fail(e); }
}

export async function signOut() {
  acct.status = 'out'; acct.profile = null; acct.owned = null; acct.ownedFailed = null;
  bump();
  try { await invoke('steam_sign_out'); } catch { /* the UI is already signed out */ }
}

/* ---------- owned games ---------- */
let wait = null;
const norm = g => ({
  id: +g.appid, name: String(g.name || 'App ' + g.appid), minutes: +g.playtime_forever || 0, last: +g.rtime_last_played || 0,
  /* minutes in the last two weeks, and minutes per platform; Steam leaves these out when they are zero */
  recent: +g.playtime_2weeks || 0,
  /* the small app icon Steam names in img_icon_url; the last stop in the art fallback chain (data/art.js) */
  icon: iconUrl(g.appid, g.img_icon_url),
  platforms: { windows: +g.playtime_windows_forever || 0, mac: +g.playtime_mac_forever || 0, linux: +g.playtime_linux_forever || 0, deck: +g.playtime_deck_forever || 0 },
});

export function loadOwned() {
  if (acct.owned) return Promise.resolve(acct.owned);
  /* nothing to ask for until a key is saved, and a failed load waits for the person to retry */
  if (!signedIn() || needsKey() || acct.ownedFailed) return Promise.resolve(null);
  const who = acct.profile;
  if (!wait) wait = invoke('steam_owned_games').then(raw => {
    if (acct.profile !== who) return null; /* signed out or switched while the request was in flight */
    acct.owned = (raw || []).map(norm).sort((a, b) => b.last - a.last || a.name.localeCompare(b.name));
    acct.ownedFailed = null;
    bump();
    return acct.owned;
  }).catch(e => {
    if (acct.profile !== who) return null;
    acct.ownedFailed = fail(e);
    bump();
    return null;
  }).finally(() => { wait = null; });
  return wait;
}

export function retryOwned() { acct.ownedFailed = null; bump(); }

const byId = () => new Map((acct.owned || []).map(g => [g.id, g]));
let cache = { for: null, map: null };
export const ownedEntry = id => {
  if (!acct.owned) return null;
  if (cache.for !== acct.owned) cache = { for: acct.owned, map: byId() };
  return cache.map.get(+id) || null;
};
export const PLATFORM_NAMES = { windows: 'Windows', mac: 'macOS', linux: 'Linux', deck: 'Steam Deck' };
export const hours = m => (m < 1 ? 'Not played yet' : m < 60 ? m + ' min' : (m / 60).toFixed(m < 600 ? 1 : 0) + ' h');
