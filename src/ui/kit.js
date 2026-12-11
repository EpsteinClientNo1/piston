/* Small HTML builders shared by every view. They return strings; the shell owns the DOM. */
import { HGI } from './icons.js';
import { esc, money, safeUrl } from '../lib/util.js';
import { chain, pick } from '../data/art.js';

export const ic = (n, s = 16) => `<svg class="eg-icon" viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" aria-hidden="true">${HGI[n] || ''}</svg>`;

export function btn(label, o = {}) {
  const v = o.variant && o.variant !== 'default' ? ' eg-btn--' + o.variant : '';
  const only = label ? '' : ' eg-btn--iconOnly';
  const act = o.act ? ` data-act="${o.act}"${o.arg != null ? ` data-arg="${esc(o.arg)}"` : ''}` : '';
  const aria = label ? '' : ` aria-label="${o.aria}" title="${o.aria}"`;
  return `<button class="eg-btn${v}${only}${o.cls ? ' ' + o.cls : ''}" type="${o.type || 'button'}"${act}${aria}>${o.icon ? ic(o.icon) : ''}${label ? `<span class="eg-label">${label}</span>` : ''}${o.trail ? ic(o.trail, 14) : ''}</button>`;
}
export const ibtn = (icon, label, act, arg) => `<button class="eg-iconbtn eg-iconbtn--rest" type="button" aria-label="${label}" title="${label}"${act ? ` data-act="${act}"` : ''}${arg != null ? ` data-arg="${esc(arg)}"` : ''}>${ic(icon)}</button>`;
export const badge = (label, h) => `<span class="eg-badge eg-badge--neutral eg-badge--hue" style="--eg-badge-bg: color-mix(in srgb, var(--hue-${h}) 12%, transparent); --eg-badge-dot: var(--hue-${h});"><span class="eg-badge__dot"></span><span>${label}</span></span>`;

/* Anonymous account avatar: no Steam sign-in yet, so no name or picture to show. */
export const anonAvatar = () => `<span class="eg-avatar eg-avatar--md" role="img" aria-label="Account" style="--eg-avatar-bg: color-mix(in srgb, var(--hue-gray) 22%, var(--surface-white));">${ic('UserIcon', 16)}</span>`;

/* The signed-in person's Steam avatar, or the anonymous one when there is none. */
export const profileAvatar = p => p && p.avatar
  ? `<span class="eg-avatar eg-avatar--md me-img" role="img" aria-label="${esc(p.name)}" style="background-image:url('${p.avatar}')"></span>`
  : p ? avatar(p.name, 'blue', 'md') : anonAvatar();

/* Initials avatar with an optional presence dot. */
const ST = { ingame: 'var(--status-success)', online: 'var(--status-info)', away: 'var(--status-warning)' };
export function avatar(name, h, size = 'sm', status, img = '') {
  const ini = name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const dot = ST[status] ? `<span class="eg-avatar__status" style="background:${ST[status]}"></span>` : '';
  /* a Steam avatar picture when there is one (safeUrl already ran), initials otherwise */
  const pic = safeUrl(img);
  return `<span class="eg-avatar eg-avatar--${size}${pic ? ' pic' : ''}" role="img" aria-label="${esc(name)}" style="--eg-avatar-bg: color-mix(in srgb, var(--hue-${h}) 22%, var(--surface-white));${pic ? `background-image:url('${pic}');background-size:cover;background-position:center;` : ''}">${pic ? '' : esc(ini)}${dot}</span>`;
}

/* Art follows the role: library capsule for covers, library hero for the game page band, header capsule elsewhere.
 * data/art.js lists the fallbacks for each role and returns the first one Steam's CDN actually has. */
const role = cls => /\bcover\b/.test(cls) && !/\bwide\b/.test(cls) ? 'cover' : /\bgband\b|\bpromo-art\b/.test(cls) ? 'hero' : 'wide';
/* the 32px app icon from the owned-games list; it is only a last resort, never stretched over a whole tile */
const iconOf = x => (x.own && x.own.icon) || '';
const artUrl = (x, r, icon = '') => (x.sd ? pick(chain(x.id || x.sd.app, r, icon)) : '');
export const art = (x, cls, size, inner = '', tag = 'div', attrs = '') => {
  const p = artUrl(x, role(cls)), band = p && inner && !/\bcover\b/.test(cls);
  /* no art at all: a tidy tile with the game's own small Steam icon (when Steam gave one) above the title the view puts in */
  const ico = !p && role(cls) === 'cover' ? pick([iconOf(x)]) : '';
  return `<${tag} class="art ${cls}${p ? ' photo' : ''}${band ? ' band' : ''}" style="--h:var(--hue-${x.hue})${p ? `;background-image:url('${p}')` : ''}"${attrs}>${p ? '' : `<span class="glyph">${ic(x.icon || 'GameController03Icon', size)}</span>`}${ico ? `<span class="appicon" style="background-image:url('${ico}')"></span>` : ''}${inner}</${tag}>`;
};
export const mini = x => {
  const p = artUrl(x, 'cover', iconOf(x));
  return p ? `<span class="mini photo" style="background-image:url('${p}')"></span>` : `<span class="mini" style="--h:var(--hue-${x.hue})">${ic(x.icon || 'GameController03Icon', 15)}</span>`;
};

export function tabs(items, active, act, track) {
  return `<div class="eg-tabbar${track ? ' eg-tabtrack' : ''}" role="tablist">${items.map(([id, l]) => `<button class="eg-tab${id === active ? ' eg-tab--active' : ''}" type="button" role="tab" aria-selected="${id === active}" data-act="${act}" data-arg="${id}"><span class="eg-tab__label">${l}</span></button>`).join('')}</div>`;
}
export function row(label, o = {}) {
  return `<button class="row${o.on ? ' on' : ''}" type="button"${o.act ? ` data-act="${o.act}" data-arg="${esc(o.arg == null ? '' : o.arg)}"` : ''}>${o.lead || ''}<span class="lbl">${label}${o.sub ? `<span class="sub2">${o.sub}</span>` : ''}</span>${o.right || ''}</button>`;
}

/* p is { off, was, now } in dollars; was/now may be null when Steam gives no price */
export const priceHtml = p => p.now == null ? '' : p.off ? `<span class="off">-${p.off}%</span><span class="was">${money(p.was)}</span><span class="now">${money(p.now)}</span>` : `<span class="now">${p.now === 0 ? 'Free' : money(p.now)}</span>`;
export const stat = (k, v, extra = '') => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div>${extra}</div>`;
export const bar = (pct, attr = '') => `<div class="bar"><i style="width:${pct}%"${attr}></i></div>`;
export const PLAT = { windows: 'Windows', mac: 'macOS', linux: 'SteamOS + Linux' };
