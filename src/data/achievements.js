/* A game's achievements for the signed-in person. Rust joins three documented ISteamUserStats methods and the
 * person's own Web API key never leaves it (src-tauri/src/achievements.rs). Results are kept for the session, per
 * account; a failed load waits for the person to retry instead of looping. */
import { invoke } from '@tauri-apps/api/core';
import { acct, signedIn, needsKey, fail } from './account.js';
import { bump } from './version.js';

/* appid -> { who, report } | { who, failed } | { who, wait } */
const cache = new Map();
const mine = () => (acct.profile ? acct.profile.steamid : null);
const entry = id => { const e = cache.get(+id); return e && e.who === mine() ? e : null; };

const norm = r => ({
  appid: +r.appid, unlocked: +r.unlocked || 0, total: +r.total || 0, partial: !!r.partial,
  items: (r.items || []).map(a => ({
    id: String(a.apiname), name: String(a.name || a.apiname), desc: String(a.description || ''), hidden: !!a.hidden, done: !!a.achieved,
    at: +a.unlockTime || 0, pct: typeof a.percent === 'number' ? a.percent : null, icon: String(a.icon || ''), gray: String(a.iconGray || ''),
  })),
});

export const getAch = id => { const e = entry(id); return e && e.report || null; };
export const achFailed = id => { const e = entry(id); return e && e.failed || null; };

export function loadAch(id) {
  id = +id;
  if (!signedIn() || needsKey()) return Promise.resolve(null);
  const e = entry(id);
  if (e) return e.wait || Promise.resolve(e.report || null);
  const who = mine();
  const rec = { who, wait: null };
  rec.wait = invoke('steam_achievements', { appid: id }).then(r => {
    if (mine() !== who) return null; /* signed out or switched while the request was in flight */
    rec.report = norm(r); rec.wait = null; bump(); return rec.report;
  }).catch(err => {
    if (mine() !== who) return null;
    rec.failed = fail(err); rec.wait = null; bump(); return null;
  });
  cache.set(id, rec);
  return rec.wait;
}

export function retryAch(id) { const e = entry(id); if (e && e.failed) { cache.delete(+id); bump(); } }
/* the sign-in changed: forget everything so another account never sees this one's progress */
export function clearAch() { cache.clear(); }
