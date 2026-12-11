import { esc, hueOf, inTauri } from '../lib/util.js';
import { ic, btn, row, avatar } from '../ui/kit.js';
import { fr } from '../data/friends.js';
import { signedIn, needsKey } from '../data/account.js';
import { S } from '../state.js';

const ext = ic('ArrowUpRight01Icon', 14).replace('class="eg-icon"', 'class="eg-icon ext"');
/* offline friends are listed newest first and cut off, because a long friends list would push everything else out of view */
const OFFLINE_SHOWN = 20;

export const ago = sec => {
  const m = Math.floor((Date.now() / 1000 - sec) / 60);
  if (!(sec > 0) || m < 0) return '';
  if (m < 2) return 'just now';
  if (m < 60) return m + ' min ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' h ago';
  const d = Math.floor(h / 24);
  return d < 60 ? d + ' d ago' : Math.floor(d / 30) + ' mo ago';
};
const sub = f => f.status === 'ingame' ? esc(f.gameName || 'In game') : f.status === 'online' ? 'Online' : f.status === 'away' ? 'Away' : f.seen ? 'Last online ' + esc(ago(f.seen)) : 'Offline';
/* a friend opens their Steam profile in the browser */
const friendRow = f => row(esc(f.name), { lead: avatar(f.name, hueOf(f.id), 'sm', f.status, f.avatar), sub: sub(f), act: 'open', arg: 'https://steamcommunity.com/profiles/' + f.id });
const card = (text, extra = '') => `<div class="side-card" style="margin-top:6px"><div class="cap">${text}</div>${extra}</div>`;

/* what the sidebar says while the friends cannot be shown */
function unavailable() {
  if (!inTauri()) return card('Friends need the desktop app and a Steam sign-in. Until then, your friends live in the Steam client.');
  if (!signedIn()) return card('Sign in with Steam from the account button to see who is online. Until then, your friends live in the Steam client.');
  if (needsKey()) return card('Add your Steam Web API key from the account button to see who is online.');
  if (fr.status === 'error') {
    const e = fr.error || {};
    const fix = e.code === 'friends_private' ? btn('Open Steam privacy settings', { variant: 'primary', act: 'open', arg: 'https://steamcommunity.com/my/edit/settings' })
      : e.code === 'bad_key' ? btn('Replace your key', { variant: 'primary', act: 'keydlg' }) : '';
    return card(esc(e.message || 'Couldn’t load your friends.'), `<div class="actions" style="margin-top:10px">${fix}${btn('Try again', { variant: 'raised', act: 'retryfriends' })}</div>`);
  }
  return `<div class="side-card" style="margin-top:6px"><span class="skeleton" style="display:block;height:12px;width:70%"></span><span class="skeleton" style="display:block;height:12px;width:50%;margin-top:8px"></span></div>`;
}

/* Right sidebar: same rows, section labels and cards as the left one. */
export function friendsSide() {
  const head = '<div class="sec">Friends</div>';
  const steam = `<div class="sec">In Steam</div>
    ${row('Open friends list', { lead: ic('UserGroupIcon'), right: ext, act: 'open', arg: 'steam://open/friends' })}
    ${row('Add a friend', { lead: ic('UserAdd01Icon'), right: ext, act: 'open', arg: 'https://steamcommunity.com/search/users/' })}`;
  if (fr.status !== 'ready') return head + unavailable() + steam;
  const by = s => fr.list.filter(f => s.includes(f.status));
  const section = (label, list, n = list.length) => list.length ? `<div class="sec">${label} · ${n}</div>${list.map(friendRow).join('')}` : '';
  const off = by(['offline']), shownOff = S.fmore ? off : off.slice(0, OFFLINE_SHOWN);
  const body = fr.list.length
    ? section('In game', by(['ingame'])) + section('Online', by(['online'])) + section('Away', by(['away']))
      + section('Offline', shownOff, off.length)
      + (off.length > shownOff.length ? `<div class="actions" style="padding:6px 12px">${btn(`Show ${off.length - shownOff.length} more`, { variant: 'ghost', act: 'fmore' })}</div>` : '')
    : card('Nobody is on your Steam friends list yet.');
  return head + body + steam;
}
