/* Friends and their presence, from Steam's documented Web API through Rust (src-tauri/src/friends.rs).
 *
 * Needs a sign-in and the person's own Web API key, and a public "Friends List" on their account. Presence is polled
 * once a minute (a setting) while the window is visible, and when the window comes back after a while. A poll that changes
 * nothing does not touch the page. Nothing here is saved: the list lives in memory until sign-out.
 *
 *   friend = { id, name, avatar, status: 'ingame' | 'online' | 'away' | 'offline', game: appid, gameName, seen, since }
 */
import { invoke } from '@tauri-apps/api/core';
import { safeUrl, inTauri } from '../lib/util.js';
import { signedIn, needsKey, acct, fail } from './account.js';

/* how often presence is asked for; the settings page offers these (the default is one minute) */
export const POLL_CHOICES = [30000, 60000, 120000, 300000];
let pollMs = 60000;
export const getPollMs = () => pollMs;
const tick = () => { if (!document.hidden) refresh(); };
export function setPollMs(ms) {
  if (!POLL_CHOICES.includes(ms)) return;
  pollMs = ms;
  if (timer) { clearInterval(timer); timer = setInterval(tick, pollMs); }
}
const STATUSES = ['ingame', 'online', 'away', 'offline'];

/* status: off (no way to ask yet) | loading | ready | error */
export const fr = { status: 'off', list: [], error: null, at: 0 };

export const norm = f => ({
  id: String(f.steamid), name: String(f.name || 'Steam user'), avatar: safeUrl(f.avatar),
  status: STATUSES.includes(f.status) ? f.status : 'offline',
  game: +f.gameId || 0, gameName: String(f.game || ''), seen: +f.lastSeen || 0, since: +f.since || 0,
});
const RANK = { ingame: 0, online: 1, away: 2, offline: 3 };
/* in game and online by name, offline by who was seen last, so the list does not shuffle between polls */
export const order = (a, b) => RANK[a.status] - RANK[b.status] || (a.status === 'offline' ? b.seen - a.seen : 0) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id);
const sig = l => l.map(f => [f.id, f.status, f.game, f.gameName, f.name, f.avatar, f.status === 'offline' ? Math.floor(f.seen / 60) : 0].join('|')).join('\n');

let listeners = [], timer = 0, wait = null, who = null, started = false;
export const onFriends = fn => { listeners.push(fn); };
const tell = () => listeners.forEach(fn => fn());
const able = () => inTauri() && signedIn() && !needsKey();

/* Ask Steam now. Concurrent callers share one request. Resolves true when what the page shows changed. */
export function refresh() {
  if (!able()) return Promise.resolve(false);
  if (wait) return wait;
  const me = acct.profile;
  if (fr.status !== 'ready') { fr.status = 'loading'; fr.error = null; tell(); }
  const mine = wait = invoke('steam_friends').then(raw => {
    if (acct.profile !== me) return false; /* signed out or switched while the request was in flight */
    const list = (raw || []).map(norm).sort(order);
    const changed = fr.status !== 'ready' || sig(list) !== sig(fr.list);
    fr.list = list; fr.status = 'ready'; fr.error = null; fr.at = Date.now();
    if (changed) tell();
    return changed;
  }).catch(e => {
    if (acct.profile !== me) return false;
    /* a failed poll keeps the last good list on screen; only a first load shows the error */
    if (fr.status !== 'ready') { fr.status = 'error'; fr.error = fail(e); tell(); }
    return false;
  }).finally(() => { if (wait === mine) wait = null; });
  return mine;
}

/* Called whenever the account may have changed (sign-in, key saved or removed, sign-out). */
export function syncFriends() {
  const me = able() ? acct.profile : null;
  if (me === who) return;
  who = me;
  const had = fr.status !== 'off';
  clearInterval(timer); timer = 0; wait = null;
  fr.status = 'off'; fr.list = []; fr.error = null; fr.at = 0;
  if (!me) { if (had) tell(); return; }
  refresh();
  timer = setInterval(tick, pollMs);
  if (!started) {
    started = true;
    document.addEventListener('visibilitychange', () => { if (!document.hidden && able() && Date.now() - fr.at > pollMs / 2) refresh(); });
  }
}

/* "Try again" after a first load that failed */
export function retryFriends() { if (fr.status === 'error') { fr.status = 'off'; refresh(); } }
