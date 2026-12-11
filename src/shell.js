/* App shell: header, sidebar, stage, popovers, toasts and every data-act handler. */
import { openUrl } from '@tauri-apps/plugin-opener';
import { S, go as push, back, forward, saveView } from './state.js';
import { $, $$, inTauri } from './lib/util.js';
import { ic, ibtn, btn, tabs, profileAvatar } from './ui/kit.js';
import { acct, restore, signIn, cancelSignIn, saveKey, removeKey, retryOwned, signOut, signedIn, needsKey, fail } from './data/account.js';
import { add, toggleFav, touch, remove } from './data/library.js';
import { retry } from './data/steam.js';
import { onArtChange, resetArt } from './data/art.js';
import { retryAch, clearAch } from './data/achievements.js';
import { active, pct } from './data/downloads.js';
import { startBridge, onBridge, steam as steamOpen, installedApp, hasSteam } from './data/bridge.js';
import { library, showMore, SORTS, sortKey } from './views/library.js';
import { ACH_SORTS } from './views/library-game.js';
import { store, storeSearchInput, storeSearchKey, storeActs } from './views/store.js';
import { downloads, patchLive } from './views/downloads.js';
import { gm } from './data/model.js';
import { store as storeData } from './data/store/source.js';
import { version } from './data/version.js';
import { news } from './views/news.js';
import { friendsSide } from './views/friends.js';
import { toggleFeature, openExperimentalDialog, refreshExperimentalDialog } from './views/experimental.js';
import { syncExperimental } from './data/experimental/index.js';
import { syncFriends, onFriends, retryFriends } from './data/friends.js';

const E = window.EnigmaDS;
const VIEWS = { library, news, store, downloads };
/* Downloads is not a tab: its page is reached only through the progress ring in the header, which exists while Steam is downloading */
const NAV = [['library', 'Library'], ['news', 'News'], ['store', 'Store']];

/* ------------------------------------------------------------ rendering */
let token = 0, scheduled = 0;

function mount(root) {
  root.querySelectorAll('[data-ds]').forEach(el => {
    try { el.replaceWith(E[el.dataset.ds](JSON.parse(el.dataset.o || '{}'))); } catch { el.remove(); }
  });
}

export function render({ keepScroll = false } = {}) {
  const view = VIEWS[S.view], st = $('#stage'), top = st.scrollTop;
  $('#side').innerHTML = view.side();
  $('#fside').innerHTML = friendsSide();
  st.classList.toggle('spec-on', !!S.spec);
  /* the store search box keeps focus and caret when a late data render replaces the page */
  const typing = document.activeElement && document.activeElement.id === 'sq' ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  st.innerHTML = `<div class="sheet">${view.stage()}</div>`;
  if (typing) { const q = $('#sq'); if (q) { q.focus(); q.setSelectionRange(...typing); } }
  mount(st); mount($('#side')); mount($('#fside'));
  $('#nav').innerHTML = tabs(NAV, S.view, 'nav', false);
  if (keepScroll) st.scrollTop = top;
  syncDl();
  /* start whatever data this view needs; re-render (debounced, scroll kept) as it arrives */
  const my = ++token, seen = version();
  const settled = () => { if (my === token && version() !== seen) schedule(); };
  for (const p of [view.load ? view.load() : []].flat(2).filter(Boolean)) Promise.resolve(p).then(settled, settled);
}
/* a cover that Steam's CDN does not have: data/art.js asks for a render so the next fallback (or the placeholder) shows */
onArtChange(() => schedule());
function schedule() {
  if (scheduled) return;
  scheduled = setTimeout(() => { scheduled = 0; render({ keepScroll: true }); }, 60);
}
/* a navigation render must not be undone by a late data render from the previous screen */
function navigate(patch) {
  if (window.innerWidth <= 760) $('#app').classList.remove('side-open', 'friends-open');
  push(patch); render(); $('#stage').scrollTop = 0; closePop();
}

/* The header's download ring: absent with nothing downloading; otherwise a ring and the percentage, nothing else.
 * It lives in the top bar, which render() never rebuilds, and only touches the DOM when a value changed. */
let dlShown = null;
function syncDl() {
  const a = active(), b = $('#dlring');
  if (!a) { if (dlShown !== null) { dlShown = null; b.hidden = true; } return; }
  const p = pct(a);
  if (dlShown !== p) {
    dlShown = p;
    b.hidden = false;
    b.style.setProperty('--p', p);
    $('.js-pct', b).textContent = p;
    b.classList.toggle('w3', p >= 100);
    b.setAttribute('aria-label', `Downloads, ${p}%`);
  }
  const on = S.view === 'downloads';
  if (b.classList.contains('on') !== on) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
}

/* ------------------------------------------------------------ toasts and popovers */
function toast(title, text, ms = 3200) {
  const t = E.Toast({ title, text, tone: 'neutral' });
  $('.toasts').append(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, ms);
}
let pop = null;
const closePop = () => { if (pop) { pop.remove(); pop = null; } };
function openPop(el, anchor) {
  closePop(); pop = document.createElement('div'); pop.className = 'pop'; pop.append(el); document.body.append(pop);
  const r = anchor.getBoundingClientRect(), w = pop.offsetWidth;
  pop.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
  pop.style.top = (r.bottom + 6) + 'px';
}

/* Only these destinations may be opened from the UI; the Tauri capability enforces the same list. */
const OPENABLE = /^(steam:\/\/|https:\/\/(store\.steampowered\.com|steamcommunity\.com|help\.steampowered\.com)\/)/;
async function openExternal(url) {
  if (!OPENABLE.test(url)) return;
  if (!inTauri()) { window.open(url, '_blank', 'noopener'); return; }
  try { await openUrl(url); } catch (e) {
    const why = String((e && e.message) || e).slice(0, 140);
    toast('Could not open that link', url.startsWith('steam://') ? 'Is Steam installed on this device? ' + why : why);
  }
}

/* Launching, installing and uninstalling are Steam's job: Piston opens the steam:// link and Steam does the rest. */
async function handoff(action, id) {
  const title = id != null ? gm(id).title : '';
  try {
    const r = await steamOpen(action, id);
    const starting = !r.steamRunning ? ' Steam is starting first.' : '';
    if (action === 'play') toast(r.steamRunning ? 'Handing ' + title + ' to Steam' : 'Starting Steam', r.steamRunning ? 'Steam launches the game' : 'Steam opens, then launches ' + title);
    else if (action === 'install') toast('Install handed to Steam', 'Steam shows its install dialog for ' + title + '.' + starting);
    else if (action === 'uninstall') toast('Steam will ask you to confirm', 'Nothing is removed until you confirm in Steam.' + starting);
    else if (action === 'details') toast('Showing ' + title + ' in Steam', 'Steam opens its library page for the game.' + starting);
    else if (action === 'main') toast('Starting Steam', 'It will appear in a moment.');
    else if (action === 'store') toast(title + ' opened in Steam', 'Use Add to your wishlist or Add to cart on its Steam page.' + starting);
    else if (action === 'cart') toast('Cart opened in Steam', 'Checkout happens in Steam.' + starting);
    else if (action === 'storehome') toast('Store opened in Steam', starting.trim() || 'Steam shows its store tab.');
  } catch (e) { toast('Couldn’t reach Steam', String((e && e.message) || e).slice(0, 160)); }
}

/* ------------------------------------------------------------ actions */
const mslide = i => { const m = $('#mscroll'); if (!m) return; const k = Math.max(0, Math.min(m.children.length - 1, +i)); m.scrollTo({ left: k * m.clientWidth, behavior: 'smooth' }); };

const ACT = {
  menu: () => { const a = $('#app'); a.classList.toggle('side-open'); if (innerWidth <= 760) a.classList.remove('friends-open'); syncFriendsBtn(); },
  friends: () => { const a = $('#app'); a.classList.toggle('friends-open'); if (innerWidth <= 760) a.classList.remove('side-open'); syncFriendsBtn(); },
  nav: v => navigate({ view: v, game: null, app: null, storeSec: null }),
  set: id => navigate({ view: 'library', set: id, game: null }),
  game: id => { touch(id); navigate({ view: 'library', game: +id, gtab: 'overview' }); },
  gtab: t => { S.gtab = t; render(); },
  back: () => { if (back()) render(); },
  fwd: () => { if (forward()) render(); },
  play: id => { touch(id); handoff('play', +id); },
  install: id => handoff('install', +id),
  uninstall: id => handoff('uninstall', +id),
  details: id => handoff('details', +id),
  steam: what => handoff(what),
  steammain: () => handoff('main'),
  fav: id => { const on = toggleFav(id); render({ keepScroll: true }); toast(on ? 'Added to favourites' : 'Removed from favourites', gm(id).title); },
  libadd: id => { add(id); render({ keepScroll: true }); toast('Added to library', gm(id).title); },
  retry: () => { retry(); resetArt(); render(); },
  sapp: id => navigate({ view: 'store', app: +id }),
  /* store search: see views/store.js */
  sresult: id => storeActs.sresult(id, ACT.sapp), sresteam: () => storeActs.sresteam(openExternal),
  srecent: q => storeActs.srecent(q), sclear: () => storeActs.sclear(), smore: () => storeActs.smore(), sretry: () => storeActs.sretry(),
  /* wishlist and cart are Steam's: open the game's store page in the Steam app, where its buttons are */
  wish: id => handoff('store', +id),
  /* experimental (undocumented) features: one switch each, off by default */
  plusretry: () => { storeData.retry(); render({ keepScroll: true }); },
  exp: () => { closePop(); openExperimentalDialog(); },
  xtoggle: async id => {
    try { if (await toggleFeature(id)) toast('Experimental setting changed', 'Applied. You can change it again any time in Settings.'); }
    catch (e) { toast('Couldn’t change that setting', String((e && e.message) || e).slice(0, 160)); }
    refreshExperimentalDialog(); render({ keepScroll: true });
  },
  storesec: id => {
    if (S.app || S.view !== 'store') navigate({ view: 'store', app: null, storeSec: id });
    else S.storeSec = id;
    render({ keepScroll: true });
    const t = $('#sec-' + id), st = $('#stage');
    if (t) st.scrollTo({ top: Math.max(0, st.scrollTop + t.getBoundingClientRect().top - st.getBoundingClientRect().top - 16), behavior: 'smooth' });
  },
  spec: () => { S.spec = !S.spec; render({ keepScroll: true }); },
  mslide, mnav: d => { const m = $('#mscroll'); if (m) mslide(Math.round(m.scrollLeft / m.clientWidth) + +d); },
  aboutmore: (a, el) => { const box = el.closest('.about-wrap').querySelector('.about'); el.textContent = box.classList.toggle('open') ? 'Show less' : 'Read more'; },
  open: url => openExternal(url),
  search: () => openSearch(),
  more: (id, el) => {
    const g = gm(id);
    openPop(E.Menu({
      sections: [
        { items: [
          { label: 'Open store page', icon: 'square-plus', onSelect: () => ACT.sapp(id) },
          { label: 'Show in Steam library', icon: 'folder-open', onSelect: () => handoff('details', +id) },
          { label: 'Community hub', icon: 'circle-help', onSelect: () => openExternal(`https://steamcommunity.com/app/${+id}`) },
        ] },
        { items: [...(hasSteam() && (installedApp(id) || {}).fullyInstalled ? [{ label: 'Uninstall with Steam…', icon: 'trash-2', onSelect: () => handoff('uninstall', +id) }] : []), { label: 'Remove from library', icon: 'trash-2', danger: true, onSelect: () => { remove(id); if (S.game === +id) { S.game = null; } render({ keepScroll: true }); toast('Removed from library', g.title); } }] },
      ],
      onSelect: closePop, onClose: closePop,
    }), el);
  },
  account: (a, el) => {
    const web = (label, icon, url) => ({ label, icon, onSelect: () => openExternal(url) });
    const sections = [];
    if (signedIn()) {
      const p = acct.profile;
      sections.push({ label: p.name, items: [{ label: 'View Steam profile', icon: 'user-round', onSelect: () => openExternal(`https://steamcommunity.com/profiles/${p.steamid}`) }] });
      sections.push({ label: 'Web API key', items: [
        { label: p.hasKey ? 'Replace your key…' : 'Add your key…', icon: 'log-in', onSelect: () => ACT.keydlg() },
        ...(p.hasKey ? [{ label: 'Remove your key', icon: 'trash-2', onSelect: ACT.rmkey }] : []),
      ] });
    } else if (!inTauri()) sections.push({ label: 'Sign-in needs the desktop app', items: [{ label: 'Run npm run app', icon: 'log-in', disabled: true }] });
    else if (acct.status === 'signing') sections.push({ label: 'Waiting for Steam in your browser…', items: [{ label: 'Cancel sign-in', icon: 'x', onSelect: () => cancelSignIn() }] });
    else sections.push({ items: [{ label: 'Sign in with Steam', icon: 'log-in', onSelect: ACT.signin }] });
    if (acct.lastError && !signedIn()) sections.push({ label: 'Last sign-in error', items: [{ label: acct.lastError.slice(0, 160), icon: 'circle-help', disabled: true }] });
    sections.push({ label: 'Opens on the web', items: [
      web('Account details', 'user-round', 'https://store.steampowered.com/account/'),
      web('Purchase history', 'history', 'https://store.steampowered.com/account/history/'),
      web('Support and refunds', 'circle-help', 'https://help.steampowered.com/'),
    ] });
    sections.push({ label: 'Piston', items: [{ label: 'Experimental features…', icon: 'triangle-alert', onSelect: ACT.exp }] });
    if (signedIn()) sections.push({ items: [{ label: 'Sign out', icon: 'log-out', danger: true, onSelect: ACT.signout }] });
    openPop(E.Menu({ sections, onSelect: closePop, onClose: closePop }), el);
  },
  /* Steam's own login page opens in the person's browser; the password never touches this app. */
  signin: async () => {
    if (!inTauri()) { toast('Sign-in needs the desktop app', 'The browser view at localhost cannot open Steam’s login window. Run npm run app.', 8000); return; }
    if (acct.status === 'signing') return;
    acct.status = 'signing';
    toast('Steam sign-in opened', 'Finish signing in on Steam’s page in your browser.');
    try {
      await signIn(); acct.lastError = ''; renderAccount();
      if (needsKey()) { toast('Signed in', 'One more step: add your Steam Web API key to see your games.'); keyDialog(); }
      else toast('Signed in', acct.profile.name + (acct.profile.persisted ? '' : ` · for this session only, ${acct.profile.store} couldn’t be reached`));
    } catch (e) { acct.lastError = fail(e).message; renderAccount(); toast('Couldn’t sign in', acct.lastError); }
    render();
  },
  keydlg: () => keyDialog(),
  rmkey: async () => {
    try { await removeKey(); renderAccount(); S.game = null; render(); toast('Key removed', 'Your games are hidden until you add a key again.'); }
    catch (e) { toast('Couldn’t remove the key', fail(e).message); }
  },
  signout: async () => { await signOut(); clearAch(); renderAccount(); S.game = null; S.shown = 60; render(); toast('Signed out', 'Your Steam ID and key are removed from this device. Back to the starter library.'); },
  showmore: () => { if (!showMore()) { S.shown = (S.shown || 60) + 60; render({ keepScroll: true }); } },
  retryowned: () => { retryOwned(); render(); },
  retryach: id => { retryAch(id); render(); },
  /* library filter and sort; the sort is remembered, the filter is not */
  pf: f => { S.pf = f; S.shown = 60; render({ keepScroll: true }); },
  sort: (a, el) => {
    const owned = signedIn(), now = sortKey();
    const items = Object.entries(SORTS).filter(([, v]) => owned || v[1]).map(([k, v]) => ({ label: v[owned ? 0 : 1], value: k, checked: k === now, onSelect: () => { S.sort = k; S.shown = 60; saveView(); render({ keepScroll: true }); } }));
    openPop(E.Menu({ sections: [{ items }], onSelect: closePop, onClose: closePop }), el);
  },
  nf: f => { S.nf = f; render({ keepScroll: true }); },
  fmore: () => { S.fmore = true; renderFriends(); },
  retryfriends: () => { retryFriends(); },
  af: f => { S.af = f; S.shown = 60; render({ keepScroll: true }); },
  asort: (a, el) => {
    const items = Object.entries(ACH_SORTS).map(([k, label]) => ({ label, checked: k === (S.asort || 'steam'), onSelect: () => { S.asort = k; S.shown = 60; render({ keepScroll: true }); } }));
    openPop(E.Menu({ sections: [{ items }], onSelect: closePop, onClose: closePop }), el);
  },
  notes: (a, el) => {
    const n = document.createElement('div'); n.className = 'card notes';
    n.innerHTML = `<div class="hd"><span class="t3">Notifications</span></div><div class="none"><div class="t3">You’re all caught up</div><div class="cap" style="margin-top:4px">Update and download alerts will show here.</div></div>`;
    openPop(n, el);
  },
  toast: k => toast(k, ''),
};

/* The person's own Web API key goes in this field and nowhere else in the UI. Rust checks it with Steam, keeps it in
 * the OS credential store, and never sends it back. */
let keyDlg = null;
function closeKeyDialog() { if (keyDlg) { keyDlg.querySelector('input').value = ''; keyDlg.close(); keyDlg.remove(); keyDlg = null; } }
function keyDialog() {
  closePop(); closeKeyDialog();
  const input = E.TextInput({ type: 'password', placeholder: '32 letters and digits' });
  input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('autocapitalize', 'off'); input.setAttribute('aria-label', 'Steam Web API key');
  const err = document.createElement('p'); err.className = 'cap key-err'; err.setAttribute('role', 'alert'); err.hidden = true;
  const help = document.createElement('div');
  help.innerHTML = `<p class="cap">Steam gives every account a free key. Create yours on Steam’s page (accounts with a limited status can’t; type any domain name it asks for, such as localhost), then paste it here. Piston keeps it in <span class="store"></span> and only ever sends it to Steam.</p>
    <div class="actions" style="margin-top:8px">${btn('Get a key on Steam', { variant: 'ghost', act: 'open', arg: 'https://steamcommunity.com/dev/apikey' })}</div>`;
  help.querySelector('.store').textContent = acct.profile ? acct.profile.store : 'your system’s credential store';
  const dlg = document.createElement('dialog'); dlg.className = 'eg-modal key-dlg';
  const d = E.Dialog({
    title: acct.profile && acct.profile.hasKey ? 'Replace your Web API key' : 'Add your Steam Web API key',
    text: 'Piston uses your own key to read your owned games and profile from Steam’s documented Web API.',
    children: [E.FormField({ label: 'Web API key', control: input }), err, help],
    actions: [{ label: 'Cancel', variant: 'ghost' }, { label: 'Save key', variant: 'raised' }],
  });
  dlg.append(d); document.body.append(dlg); keyDlg = dlg;
  const [cancel, save] = d.querySelectorAll('.eg-dialog__foot button'), x = d.querySelector('.eg-dialog__head button');
  const submit = async () => {
    err.hidden = true; save.disabled = cancel.disabled = true;
    try {
      await saveKey(input.value); closeKeyDialog(); renderAccount(); S.game = null; render();
      toast('Key saved', 'Checked with Steam. Loading your library.');
    } catch (e) { err.textContent = fail(e).message; err.hidden = false; save.disabled = cancel.disabled = false; input.focus(); input.select(); }
  };
  save.addEventListener('click', submit); cancel.addEventListener('click', closeKeyDialog); x.addEventListener('click', closeKeyDialog);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  dlg.addEventListener('cancel', e => { e.preventDefault(); closeKeyDialog(); });
  dlg.showModal(); input.focus();
}

/* the header avatar follows the account, and the friends list follows the key */
function renderAccount() { const b = $('.me-btn'); if (b) b.innerHTML = profileAvatar(acct.profile); syncFriends(); }

/* Presence changes redraw the friends sidebar alone, so the page in front of the person is never touched by a poll. */
function renderFriends() { const f = $('#fside'); if (!f) return; f.innerHTML = friendsSide(); mount(f); }

function syncFriendsBtn() {
  const on = $('#app').classList.contains('friends-open'), b = $('[data-act=friends]');
  b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
}

/* search starts collapsed to an icon, expands on click or Ctrl+K, and folds back when empty */
function openSearch() { $('#srch').classList.add('open'); $('#q').focus(); }
function closeSearch() { if ($('#q').value) return; $('#srch').classList.remove('open'); }

export function boot() {
  $('#app').insertAdjacentHTML('beforeend', '<div class="scrim" data-act="menu"></div><div class="scrim scrim-r" data-act="friends"></div>');
  $('#topbar').innerHTML = `<div class="tb-l">${ibtn('LayoutAlignLeftIcon', 'Menu', 'menu').replace('eg-iconbtn', 'eg-iconbtn menu-btn')}${ibtn('ArrowLeft01Icon', 'Back', 'back')}${ibtn('ArrowRight01Icon', 'Forward', 'fwd')}
      <div class="srch" id="srch">${ibtn('Search01Icon', 'Search your library', 'search')}
        <div class="eg-search"><div class="eg-search__pill">${ic('Search01Icon')}<input id="q" class="eg-search__input" type="search" placeholder="Search your library" aria-label="Search your library"></div></div></div></div>
    <nav class="tb-c" id="nav" aria-label="Main"></nav>
    <div class="tb-r">
      <span class="notif">${ibtn('Notification01Icon', 'Notifications', 'notes')}</span>
      <button class="dl-ring" type="button" id="dlring" data-act="nav" data-arg="downloads" aria-label="Downloads" title="Downloads" aria-pressed="false" hidden><svg viewBox="0 0 32 32" aria-hidden="true"><circle class="trk" cx="16" cy="16" r="14" pathLength="100"/><circle class="val" cx="16" cy="16" r="14" pathLength="100"/></svg><span class="num"><span class="js-pct">0</span><i>%</i></span></button>
      ${ibtn('UserGroupIcon', 'Friends', 'friends')}
      <button class="me-btn" type="button" data-act="account" aria-label="Account" title="Account">${profileAvatar(null)}</button>
    </div>`;

  document.addEventListener('click', e => {
    if (pop && !pop.contains(e.target) && !e.target.closest('[data-act=more],[data-act=account],[data-act=notes]')) closePop();
    const a = e.target.closest('[data-act]'); if (!a) return;
    if (pop && pop.contains(a)) return;
    e.stopPropagation(); const f = ACT[a.dataset.act]; if (f) f(a.dataset.arg, a, e);
  });
  $('#stage').addEventListener('scroll', e => { const b = e.target.querySelector('.gband'); if (b) b.style.setProperty('--py', Math.min(e.target.scrollTop, 420) * 0.35 + 'px'); }, { passive: true });
  document.addEventListener('scroll', e => {
    const m = e.target; if (!m || m.id !== 'mscroll') return;
    const k = Math.round(m.scrollLeft / m.clientWidth);
    $$('.mthumb').forEach((th, i) => th.classList.toggle('on', i === k));
    const c = $('#mcount'); if (c) c.textContent = (k + 1) + ' / ' + m.children.length;
  }, true);
  /* a library logo that is missing on Steam's CDN falls back to the title */
  document.addEventListener('error', e => {
    const img = e.target; if (!img || !img.matches || !img.matches('img.glogo')) return;
    img.hidden = true; const fb = img.parentElement.querySelector('.glogo-fb'); if (fb) fb.hidden = false;
    const vh = img.parentElement.querySelector('.vh'); if (vh) vh.remove();
  }, true);
  document.addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('.media') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); ACT.mnav(e.key === 'ArrowLeft' ? -1 : 1); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
    if (e.key === 'Escape') closePop();
    if (S.view === 'store' && !S.app && e.target.closest && (e.target.id === 'sq' || e.target.closest('#sresults')) && storeSearchKey(e)) return;
  });
  document.addEventListener('input', e => { if (e.target && e.target.id === 'sq') storeSearchInput(e.target.value); });
  const q = $('#q');
  q.addEventListener('blur', closeSearch);
  q.addEventListener('keydown', e => { if (e.key === 'Escape') { if (q.value) { q.value = ''; S.q = ''; render(); } q.blur(); closeSearch(); } });
  q.addEventListener('input', e => {
    S.q = e.target.value.trim(); S.shown = 60;
    if (S.view !== 'library' || S.game) Object.assign(S, { view: 'library', game: null });
    render();
  });
  /* what Steam has on disk: a change in state redraws (debounced); a change in progress only moves the bars */
  onBridge(kind => { if (kind === 'shape') schedule(); else { syncDl(); patchLive($('#stage')); } });
  startBridge();
  syncExperimental().then(() => render({ keepScroll: true }));
  onFriends(renderFriends);
  render();
  /* pick up a session saved by an earlier run */
  if (inTauri()) restore().then(() => { renderAccount(); render(); });
}
