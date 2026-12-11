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

/* installed games whose manifest names another account */
export function sharedGames() {
  if (!signedIn() || !acct.profile || !hasSteam()) return [];
  const me = acct.profile.steamid;
  return installedGames().filter(a => a.lastOwner && a.lastOwner !== me && !ownedEntry(a.id));
}
export const sharedIds = () => sharedGames().map(a => a.id);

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
