/* The settings page. Everything here is a setting the person can see take effect, and every row says what it does:
 *
 *   Steam account       who is signed in, the Web API key, sign out
 *   Steam on this device  which Steam folder Piston reads, and how often it looks at Steam's files
 *   News                which languages What's new may be written in
 *   Offline and storage the saved library and the saved cover art
 *
 * Settings that only Rust can act on (folder, polling, cache size) are held by Rust (data/settings.js asks for them);
 * in a plain browser those rows say they need the desktop app. */
import { esc, inTauri } from '../lib/util.js';
import { bytes } from '../lib/format.js';
import { NEWS_LANGUAGES, userLanguages } from '../lib/news.js';
import { ic, btn, tabs, row } from '../ui/kit.js';
import { acct, signedIn, needsKey } from '../data/account.js';
import { bridge } from '../data/bridge.js';
import { native, loadNative, newsLanguages, FRIENDS_POLL_CHOICES, friendsPollMs } from '../data/settings.js';
import { warm } from '../data/art.js';

const SECTIONS = [['account', 'Steam account', 'UserIcon'], ['steam', 'Steam on this device', 'HardDriveIcon'], ['news', 'News', 'News01Icon'], ['offline', 'Offline and storage', 'CloudIcon']];

const line = (title, text, control = '') => `<div class="setrow"><div class="st"><div class="t3">${title}</div>${text ? `<div class="cap">${text}</div>` : ''}</div>${control ? `<div class="sc">${control}</div>` : ''}</div>`;
const section = (id, title, body) => `<section class="card set" id="set-${id}" aria-labelledby="set-${id}-h"><h2 class="t2" id="set-${id}-h">${title}</h2>${body}</section>`;
const needsApp = () => (inTauri() ? '' : '<div class="cap setnote">This setting needs the desktop app (npm run app). The browser view at localhost has no access to your Steam files or disk.</div>');
const when = sec => new Date(sec * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const label = ms => (ms < 1000 ? ms + ' ms' : ms % 1000 ? ms / 1000 + ' s' : ms < 60000 ? ms / 1000 + ' s' : ms / 60000 + ' min');
const mb = n => (n >= 1000 ? n / 1000 + ' GB' : n + ' MB');

/* ---------- account ---------- */
function account() {
  if (signedIn()) {
    const p = acct.profile;
    return line(esc(p.name), `Steam ID ${esc(p.steamid)}${p.persisted ? '' : ' · for this session only (no system credential store was available)'}`,
      `${btn('View profile', { variant: 'ghost', act: 'profile' })}${btn('Sign out', { variant: 'raised', act: 'signout' })}`)
      + line('Web API key', needsKey() ? 'Not added yet. Your own free key lets Piston read your games and playtime.' : 'Saved in your system’s credential store. Piston sends it only to Steam and never shows it again.',
        `${btn(p.hasKey ? 'Replace key' : 'Add your key', { variant: p.hasKey ? 'ghost' : 'primary', act: 'keydlg' })}${p.hasKey ? btn('Remove key', { variant: 'ghost', act: 'rmkey' }) : ''}`)
      + `<div class="cap setnote">Signing out removes your Steam ID, your key and the saved copy of your library from this device. Collections stay, and come back when you sign in to the same account.</div>`;
  }
  return line('Not signed in', inTauri() ? 'Sign in with Steam to see your own library. Steam’s own page opens in your browser; Piston never sees your password.' : 'Signing in needs the desktop app (npm run app).',
    inTauri() ? btn(acct.status === 'signing' ? 'Waiting for Steam…' : 'Sign in with Steam', { variant: 'primary', act: 'signin' }) : '');
}

/* ---------- Steam on this device ---------- */
function steamFolder() {
  const v = native.v;
  const found = bridge.installPath ? `Using ${esc(bridge.installPath)}, found automatically.` : 'Steam was not found on this device.';
  const text = !v ? '' : v.steamPath
    ? `${v.steamPathOk ? 'Using the folder you chose' : '<strong>The folder you chose is not there right now</strong> (is the drive plugged in?)'}: ${esc(v.steamPath)}`
    : found;
  return line('Steam folder', text, `${btn(v && v.steamPath ? 'Change folder…' : 'Choose folder…', { variant: 'ghost', act: 'steamdlg' })}${v && v.steamPath ? btn('Use automatic detection', { variant: 'ghost', act: 'steamauto' }) : ''}`);
}
function polling() {
  const v = native.v, c = v.choices;
  const opts = list => list.map(n => [n, label(n)]);
  return line('Check Steam’s files while a download runs', 'How often Piston reads Steam’s files for progress. Shorter is livelier and uses a little more CPU.', tabs(opts(c.pollBusyMs), v.pollBusyMs, 'pollbusy', false))
    + line('Check Steam’s files when nothing is downloading', 'Also how quickly an install, update or uninstall started in Steam shows up here.', tabs(opts(c.pollIdleMs), v.pollIdleMs, 'pollidle', false));
}
/* friends are asked of Steam from the UI side, so this one works in the browser view too */
const friendsRow = () => line('Refresh friends’ presence', 'How often Piston asks Steam who is online while the window is visible. Needs your key and a public friends list.', tabs(FRIENDS_POLL_CHOICES.map(n => [n, label(n)]), friendsPollMs(), 'pollfriends', false));
function steam() {
  if (native.phase === 'off') return friendsRow() + needsApp();
  if (native.phase === 'error') return `<div class="cap setnote">Couldn’t read the settings: ${esc(native.error)} ${btn('Try again', { variant: 'ghost', act: 'setreload' })}</div>`;
  if (!native.v) return '<div class="cap setnote">Loading…</div>';
  return steamFolder() + polling() + friendsRow();
}

/* ---------- news ---------- */
function news() {
  const mine = newsLanguages(), sys = userLanguages().filter(c => NEWS_LANGUAGES.some(([k]) => k === c));
  const name = c => (NEWS_LANGUAGES.find(([k]) => k === c) || [c, c])[1];
  const mode = tabs([['auto', 'Automatic'], ['chosen', 'Choose']], mine ? 'chosen' : 'auto', 'newsmode', false);
  const chips = mine ? `<div class="setchips" role="group" aria-label="Languages to show">${NEWS_LANGUAGES.map(([c, n]) => `<button class="eg-btn ${mine.includes(c) ? 'eg-btn--raised on' : 'eg-btn--ghost'}" type="button" aria-pressed="${mine.includes(c)}" data-act="newslang" data-arg="${c}"><span class="eg-label">${n}</span></button>`).join('')}</div>` : '';
  return line('Languages in What’s new', `Steam sends every post in whatever language it was written, and does not say which. Posts in the Latin alphabet (English, German, Spanish and more) always show. ${mine ? 'Also showing: ' + (mine.length ? mine.map(name).join(', ') : 'nothing else') + '.' : sys.length ? 'Following your system, which also reads ' + sys.map(name).join(', ') + '.' : 'Following your system language.'}`, mode) + chips;
}

/* ---------- offline and storage ---------- */
function library() {
  if (!signedIn()) return line('Library', 'Your starter library is stored on this device already. Signed in, Piston also keeps a copy of your Steam library here for the days Steam cannot be reached.');
  if (!acct.owned) return line('Saved library', 'Loads once your library does.');
  const at = acct.ownedAt, n = acct.owned.length.toLocaleString('en-US');
  return line('Saved library', acct.ownedStale
    ? `Steam could not be reached, so Piston is showing the copy saved ${esc(when(at))}: ${n} games. Playtime may be out of date.`
    : `${n} games, as Steam said ${esc(when(at))}. Piston keeps this copy so your library still shows, with its playtime as of then, when Steam cannot be reached.`,
  btn('Forget saved copy', { variant: 'ghost', act: 'libclear' }));
}
function covers() {
  const v = native.v;
  const w = warm.state === 'running' ? `<span class="cap" id="warmtxt" aria-live="polite">${warmText()}</span>${btn('Stop', { variant: 'ghost', act: 'warmstop' })}`
    : btn('Save covers for my library', { variant: 'raised', act: 'warm' });
  const done = warm.state === 'done' || warm.state === 'stopped' ? ` Last run: ${warmText()}` : '';
  return line('Saved covers', `${v.artFiles.toLocaleString('en-US')} pictures, ${bytes(v.artBytes)}. A cover is saved the first time it is shown, and shows with no network after that. Saving covers fetches one for every game in your library now.${done}`,
    `${w}${btn('Delete saved covers', { variant: 'ghost', act: 'artclear' })}`)
    + line('Most disk the saved covers may use', 'When the limit is reached the oldest covers are removed first.', tabs(v.choices.artCacheMb.map(n => [n, mb(n)]), v.artCacheMb, 'artmax', false));
}
export const warmText = () => (warm.state === 'stopped' ? 'stopped after ' : '') + `${warm.done.toLocaleString('en-US')} of ${warm.total.toLocaleString('en-US')} checked, ${warm.found.toLocaleString('en-US')} saved` + (warm.state === 'done' && warm.found < warm.total ? ` (the rest have no cover on Steam’s servers, or Steam could not be reached)` : '');
function offline() {
  const rest = native.phase === 'off' ? needsApp() : native.phase === 'error' || !native.v ? '' : covers();
  return library() + rest;
}

export const settings = {
  /* once per visit (the shell reloads on entering the page); loading on every render would loop */
  load() { return native.phase === 'idle' ? loadNative() : []; },
  side() {
    return `<div class="sec">Settings</div>${SECTIONS.map(([id, name, icon]) => row(name, { lead: ic(icon), act: 'setsec', arg: id })).join('')}
      <div class="sec">Piston</div>${row('Back to library', { lead: ic('GameController03Icon'), act: 'nav', arg: 'library' })}`;
  },
  stage() {
    return `<div class="page settings"><h1 class="t1">Settings</h1>
      ${section('account', 'Steam account', account())}
      ${section('steam', 'Steam on this device', steam())}
      ${section('news', 'News', news())}
      ${section('offline', 'Offline and storage', offline())}
    </div>`;
  },
};
