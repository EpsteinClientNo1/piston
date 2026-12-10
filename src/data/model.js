/* Views work with one small "game" shape whether the data came from an app lookup or from a store list item. */
import { getApp } from './steam.js';
import { hueOf } from '../lib/util.js';

export function gm(id) {
  const sd = getApp(id);
  return { id: +id, hue: hueOf(id), icon: 'GameController03Icon', sd, title: sd ? sd.name : 'Loading…', genre: sd ? sd.genres.slice(0, 2).join(' · ') : '', dev: sd ? sd.dev[0] || '' : '' };
}

/* a store list item (specials, top sellers, ...) shaped like a game so art() can draw it */
export const im = i => ({ id: i.app, hue: hueOf(i.app), icon: 'GameController03Icon', title: i.name, item: i, sd: { header: i.header, hero: i.hero, capsule: '' } });
