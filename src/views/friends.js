import { esc, hueOf } from '../lib/util.js';
import { ic, row, avatar } from '../ui/kit.js';
import { friends } from '../data/friends.js';
import { gm } from '../data/model.js';

const ext = ic('ArrowUpRight01Icon', 14).replace('class="eg-icon"', 'class="eg-icon ext"');
const sub = f => f.status === 'ingame' ? esc(f.game ? gm(f.game).title : 'In game') : f.status === 'online' ? 'Online' : f.status === 'away' ? 'Away' : f.seen ? 'Last online ' + esc(f.seen) : 'Offline';
const friendRow = f => row(esc(f.name), { lead: avatar(f.name, hueOf(f.id), 'sm', f.status), sub: sub(f), act: 'open', arg: 'steam://open/friends' });

/* Right sidebar: same rows, section labels and cards as the left one. */
export function friendsSide() {
  const grp = s => friends.filter(f => s.includes(f.status));
  const section = (label, list) => list.length ? `<div class="sec">${label} · ${list.length}</div>${list.map(friendRow).join('')}` : '';
  const body = friends.length
    ? section('In game', grp(['ingame'])) + section('Online', grp(['online', 'away'])) + section('Offline', grp(['offline']))
    : `<div class="side-card" style="margin-top:6px"><div class="cap">Your friends list needs a Steam sign-in, which Piston does not have yet. Until then, your friends live in the Steam client.</div></div>`;
  return `<div class="sec">Friends</div>${body}
    <div class="sec">In Steam</div>
    ${row('Open friends list', { lead: ic('UserGroupIcon'), right: ext, act: 'open', arg: 'steam://open/friends' })}
    ${row('Add a friend', { lead: ic('UserAdd01Icon'), right: ext, act: 'open', arg: 'https://steamcommunity.com/search/users/' })}`;
}
