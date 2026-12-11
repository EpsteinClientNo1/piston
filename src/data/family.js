/* Steam Family: games on this device that belong to someone else in the family.
 *
 * Valve documents no Web API that lists a family library (IFamilyGroupsService is not in the Steamworks reference), so
 * Piston does not ask Steam for one. What it can read honestly is local: the Steam client writes a LastOwner SteamID
 * into each installed game's appmanifest. A game whose LastOwner is somebody other than the signed-in account, and that
 * the account does not own, is shown here as shared by that person. Only installed games can appear.
 *
 * Unverified on a real machine: what Steam writes to LastOwner for a borrowed game. If it is the borrower's own id,
 * this list stays empty and the page says how to see the family library in Steam itself.
 */
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../lib/util.js';
import { acct, signedIn, ownedEntry } from './account.js';
import { installedGames, hasSteam } from './bridge.js';
import { bump } from './version.js';
import { enabled } from './experimental/index.js';

/* installed games whose manifest names another account */
const localShared = () => {
  if (!signedIn() || !acct.profile || !hasSteam()) return [];
  const me = acct.profile.steamid;
  return installedGames().filter(a => a.lastOwner && a.lastOwner !== me && !ownedEntry(a.id)).map(a => ({ id: a.id, name: a.name, lastOwner: a.lastOwner }));
};

/* ---------- EXPERIMENTAL: Steam's undocumented family service (src-tauri/src/experimental_family.rs) ----------
 * Only asked while the person has switched the 'family' experiment on in data/experimental.js. */
export const remote = { status: 'idle', apps: [], error: null, who: null };
export const remoteOn = () => enabled('family') && inTauri() && signedIn() && !!(acct.profile && acct.profile.hasKey);
export async function loadRemoteFamily() {
  if (!remoteOn() || remote.status === 'loading' || (remote.status !== 'idle' && remote.who === acct.profile.steamid)) return;
  const who = acct.profile.steamid;
  Object.assign(remote, { status: 'loading', apps: [], error: null, who });
  bump();
  try {
    const raw = await invoke('steam_family_library');
    if (!acct.profile || acct.profile.steamid !== who) return;
    remote.apps = (raw || []).filter(a => a && Number.isInteger(+a.appid) && +a.appid > 0)
      .map(a => ({ id: +a.appid, name: String(a.name || ''), lastOwner: (a.owners || []).map(String).find(o => /^\d{17}$/.test(o)) || '' }));
    remote.status = 'ok';
  } catch (e) {
    if (!acct.profile || acct.profile.steamid !== who) return;
    remote.status = 'failed'; remote.error = e && typeof e === 'object' && e.message ? String(e.message) : 'Steam did not answer.';
  }
  bump();
}
export const retryRemoteFamily = () => { remote.status = 'idle'; };
export function resetRemoteFamily() { Object.assign(remote, { status: 'idle', apps: [], error: null, who: null }); }

/* the local list first (it has Steam's own manifest names), then whatever the experiment added */
export function sharedGames() {
  const local = localShared();
  if (!remoteOn() || remote.status !== 'ok') return local;
  const have = new Set(local.map(a => a.id));
  return [...local, ...remote.apps.filter(a => !have.has(a.id) && !ownedEntry(a.id))];
}
export const sharedIds = () => sharedGames().map(a => a.id);
export const sharedName = id => (sharedGames().find(a => a.id === +id) || {}).name || '';

/* ---------- owner names, from the documented GetPlayerSummaries ---------- */
const names = new Map();
const asked = new Set();
export const ownerOf = id => { const a = sharedGames().find(g => g.id === +id); return a ? a.lastOwner : ''; };
export const ownerName = steamid => names.get(steamid) || '';

/* ask once per owner id; a failure just leaves the id unnamed (the tile then says "Shared by a family member") */
export async function loadOwnerNames() {
  if (!inTauri() || !acct.profile || !acct.profile.hasKey) return;
  const want = [...new Set(sharedGames().map(a => a.lastOwner))].filter(i => !asked.has(i));
  if (!want.length) return;
  want.forEach(i => asked.add(i));
  try {
    const raw = await invoke('steam_player_names', { ids: want });
    let got = false;
    for (const p of raw || []) if (p && /^\d{17}$/.test(String(p.steamid)) && p.name) { names.set(String(p.steamid), String(p.name)); got = true; }
    if (got) bump();
  } catch { want.forEach(i => asked.delete(i)); /* try again on the next visit */ }
}
