import { esc, dateLabel } from '../lib/util.js';
import { btn, badge } from './kit.js';

const TYPES = { patch: ['Patch notes', 'gray'], event: ['Event', 'green'], news: ['News', 'blue'] };

/* One news item from Steam's public feed for an app. "Read full notes" opens the post on Steam. */
export function post(p, g, o = {}) {
  const [tl, th] = TYPES[p.type] || TYPES.news;
  const open = p.url ? btn('Read full post', { variant: o.lead ? 'primary' : 'raised', trail: 'ArrowUpRight01Icon', act: 'open', arg: p.url }) : '';
  return `<article class="card post plain">
    <div><div class="top">${badge(tl, th)}<span class="cap">${esc(g.title)} · ${dateLabel(p.date)}</span></div>
      <h3 class="t2" style="margin-top:8px">${esc(p.title)}</h3>${p.text ? `<p>${esc(p.text)}</p>` : ''}${open ? `<div class="actions">${open}</div>` : ''}</div>
  </article>`;
}
