/* Settings, in two places:
 *
 *  - what only changes what the UI shows (which languages the news may be in) is kept here, in localStorage;
 *  - what Rust acts on (the Steam folder, how often it looks at Steam's files, the art cache size) is kept by Rust in a
 *    small settings file (src-tauri/src/settings.rs). The UI asks for it and sends changes; Rust checks every value.
 *
 * In a plain browser (npm run dev) there is no Rust, so the second kind is unavailable and the page says so.
 */
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../lib/util.js';
import { setChosenLanguages, chosenLanguages, userLanguages, NEWS_LANGUAGES } from '../lib/news.js';
import { resetNews } from './steam.js';
import { bump } from './version.js';
import { setPollMs, getPollMs, POLL_CHOICES } from './friends.js';

const KEY = 'piston.settings.v1';
try { const v = JSON.parse(localStorage.getItem(KEY)); if (v && Array.isArray(v.newsLanguages)) setChosenLanguages(v.newsLanguages); if (v && POLL_CHOICES.includes(v.friendsPollMs)) setPollMs(v.friendsPollMs); } catch { /* first run */ }
const saveLocal = () => { try { localStorage.setItem(KEY, JSON.stringify({ newsLanguages: chosenLanguages(), friendsPollMs: getPollMs() })); } catch { /* storage unavailable */ } };

/* how often friends' presence is asked for (UI-side, so it lives here with the other UI preferences) */
export { POLL_CHOICES as FRIENDS_POLL_CHOICES, getPollMs as friendsPollMs };
export function setFriendsPoll(ms) { setPollMs(ms); saveLocal(); }

/* null means "follow the system's language list" */
export const newsLanguages = () => chosenLanguages();
function setNewsLanguages(list) { setChosenLanguages(list); saveLocal(); resetNews(); }
export const useAutomaticNews = () => setNewsLanguages(null);
/* choosing for yourself starts from what the system already says, so nothing changes until a language is toggled */
export const useChosenNews = () => setNewsLanguages(userLanguages().filter(c => NEWS_LANGUAGES.some(([k]) => k === c)));
export function toggleNewsLanguage(code) {
  const now = chosenLanguages();
  if (now) setNewsLanguages(now.includes(code) ? now.filter(c => c !== code) : [...now, code]);
}

/* ---------- what Rust holds ---------- */
export const native = { phase: 'idle', v: null, error: '' };
const take = v => { native.phase = 'ready'; native.v = v; native.error = ''; bump(); return v; };
const mistake = e => (e && typeof e === 'object' && e.message ? String(e.message) : String(e || 'Something went wrong'));

export async function loadNative() {
  if (!inTauri()) { native.phase = 'off'; return; }
  try { take(await invoke('settings_get')); } catch (e) { native.phase = 'error'; native.error = mistake(e); bump(); }
}
/* each of these resolves with the new settings, or throws a { message } the dialog or a toast can show */
const call = async (cmd, args) => { try { return take(await invoke(cmd, args)); } catch (e) { throw new Error(mistake(e)); } };
export const setSteamPath = path => call('settings_set_steam_path', { path: path || null });
export const setPolling = (busyMs, idleMs) => call('settings_set_polling', { busyMs, idleMs });
export const setArtCache = mb => call('settings_set_art_cache', { mb });
export const clearArtCache = () => call('art_cache_clear');
export const forgetSavedLibrary = async () => { try { await invoke('steam_forget_saved_library'); } catch (e) { throw new Error(mistake(e)); } };
/* the connection came back: Rust forgets which covers it found missing and that it was offline */
export const backOnline = () => (inTauri() ? invoke('art_cache_reset_memory').catch(() => {}) : null);
