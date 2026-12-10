/* Views work with one small "game" shape whether the data came from an app lookup, the owned-games list or a store list item. */
import { getApp, ASSET } from './steam.js';
import { ownedEntry } from './account.js';
import { hueOf } from '../lib/util.js';

/* Enough of an app to draw art and a title from the owned list alone; store details replace it once they load. */
const stub = (id, name) => ({
  app: id, name, stub: true, short: '', about: [], dev: [], pub: [], genres: [], cats: [], release: '', soon: false, meta: 0, plat: [], site: '',
  min: [], rec: [], langs: [], recs: 0, ach: 0, dlc: 0, notes: '', movies: 0, price: null, shots: [], trailerThumb: '', age: 0, free: false,
  header: `${ASSET(id)}/header.jpg`, capsule: `${ASSET(id)}/library_600x900.jpg`, hero: `${ASSET(id)}/library_hero.jpg`, logo: `${ASSET(id)}/logo.png`,
});

export function gm(id) {
  id = +id;
  const own = ownedEntry(id), full = getApp(id), sd = full || (own ? stub(id, own.name) : null);
  return { id, hue: hueOf(id), icon: 'GameController03Icon', sd, own, title: sd ? sd.name : 'Loading…', genre: sd ? sd.genres.slice(0, 2).join(' · ') : '', dev: sd ? sd.dev[0] || '' : '' };
}

/* a store list item (specials, top sellers, ...) shaped like a game so art() can draw it */
export const im = i => ({ id: i.app, hue: hueOf(i.app), icon: 'GameController03Icon', title: i.name, item: i, sd: { header: i.header, hero: i.hero, capsule: '' } });
