/* Experimental, UNDOCUMENTED features: the registry, and the person's choice for each one.
 *
 * Everything Piston does uses data that Steam documents, except what is listed here. Each entry here is a feature that
 * reads something no Steamworks page documents. It is off until the person turns it on (after the consent text below),
 * it can be turned off again at any time, and its code lives only in this folder and src-tauri/src/experimental/.
 * `npm run check:endpoints` bans undocumented endpoints everywhere else.
 *
 * To add a feature:
 *   1. Add an entry to FEATURES below (the Settings page and the store draw their switches from this list).
 *   2. Add the same id to KNOWN in src-tauri/src/experimental/mod.rs and start each Rust command with
 *      `gate.require(ID)?`.
 *   3. Put the code in a file in this folder and in src-tauri/src/experimental/, and list the endpoint names in
 *      EXPERIMENTAL_ALLOWED in scripts/check-endpoints.mjs.
 *   4. Ask for the feature with `enabled('your-id')` and draw nothing from it when that is false.
 *
 * The choice is kept in localStorage on this device. Rust is told at start and on every change (`experimental_set`)
 * and refuses the feature's commands while it is off.
 *
 * @typedef {Object} Feature
 * @property {string} id          stable key, also the Rust id
 * @property {string} title       short name shown on the switch
 * @property {string} summary     one line: what turning it on adds
 * @property {string} risk        one line: what can go wrong
 * @property {string[]} endpoints the exact undocumented endpoints it reads
 * @property {string} sends       what each request carries
 * @property {string[]} points    what the person is told before it turns on
 * @property {boolean} desktopOnly true when it needs the desktop app (Rust does the fetching)
 */
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../../lib/util.js';
import { bump } from '../version.js';

/** @type {Feature[]} */
export const FEATURES = [
  {
    id: 'store-plus',
    title: 'Plus store data',
    summary: 'Prices, discounts, featured rows, screenshots, descriptions, tags and system requirements in the store.',
    risk: 'Reads two store-website endpoints Valve does not document; they can change or stop without notice.',
    endpoints: ['store.steampowered.com/api/appdetails', 'store.steampowered.com/api/featuredcategories'],
    sends: 'a game’s Steam app id, the US store (prices in USD) and English. No account, cookie, key or sign-in.',
    points: [
      'No Steamworks page documents these two endpoints, and no Valve terms cover them.',
      'If Valve changes or blocks them, Plus stops filling in and the store goes back to its documented data. Nothing breaks.',
      'Each request carries only a game’s app id, the US store and English. Nothing about you.',
      'Plus data is marked as unofficial wherever it appears. Turn it off here at any time.',
    ],
    desktopOnly: true,
  },
  {
    id: 'family',
    title: 'Family library from Steam',
    summary: 'Lists the games your Steam Family group shares, from Steam’s own family service, in the Family section of your library.',
    risk: 'Reads a Steam service Valve does not document; it can refuse your key, change or stop without notice, and may not work with a Web API key at all.',
    endpoints: ['IFamilyGroupsService/GetFamilyGroupForUser', 'IFamilyGroupsService/GetSharedLibraryApps'],
    sends: 'your SteamID and your own Web API key (the same key Piston already uses for your library), plus your family group id. No cookies or password.',
    points: [
      'No Steamworks page documents these two calls, and no Valve terms cover them.',
      'They are sent to api.steampowered.com with your own Web API key. Reports say Steam’s own apps use a different sign-in for them, so Steam may turn your key away. If it does, Piston says so and keeps showing borrowed games installed on this device.',
      'Turn it off here at any time. Piston then asks Steam nothing about your family.',
    ],
    desktopOnly: true,
  },
];

const KEY = 'piston.experimental.v1';
const known = new Set(FEATURES.map(f => f.id));
const read = () => {
  try { const v = JSON.parse(localStorage.getItem(KEY)); if (v && typeof v === 'object') return new Set(Object.keys(v).filter(k => v[k] === true && known.has(k))); } catch { /* first run or corrupt */ }
  return new Set();
};
const on = read();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...on].map(k => [k, true])))); } catch { /* storage unavailable */ } };

export const feature = id => FEATURES.find(f => f.id === id) || null;
/** Can this feature run here? Desktop-only ones cannot in the plain browser view. */
export const available = id => { const f = feature(id); return !!f && (!f.desktopOnly || inTauri()); };
/** Is it on? False for an unknown id and for a feature that cannot run here. */
export const enabled = id => on.has(id) && available(id);

const listeners = new Set();
export const onExperimentalChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };

/** Switch a feature on or off. Rust hears first; if it refuses, nothing changes and the error is thrown. */
export async function setEnabled(id, value) {
  if (!feature(id)) throw new Error('unknown experimental feature');
  value = !!value && available(id);
  if (inTauri()) await invoke('experimental_set', { id, enabled: value });
  if (value) on.add(id); else on.delete(id);
  save(); bump();
  listeners.forEach(fn => { try { fn(id, value); } catch { /* a listener must not stop the others */ } });
}

/** At start: tell Rust which features were left on last time. */
export async function syncExperimental() {
  if (!inTauri()) return;
  for (const id of on) { try { await invoke('experimental_set', { id, enabled: true }); } catch { on.delete(id); } }
  save();
}
