/* Views work with one small "game" shape whether the data came from an app lookup, the owned-games list or a search result.
 * `genre` and `dev` are kept empty: no documented Steam source supplies them. */
import { getApp } from './steam.js';
import { ownedEntry } from './account.js';
import { hueOf } from '../lib/util.js';

export function gm(id) {
  id = +id;
  const own = ownedEntry(id), sd = getApp(id);
  return { id, hue: hueOf(id), icon: 'GameController03Icon', sd, own, title: sd ? sd.name : 'Loading…', genre: '', dev: '' };
}

/* a search result or any { app, name } pair shaped like a game so art() can draw it with Steam's art paths */
export const im = i => { const g = gm(i.app); return g.sd ? g : { id: i.app, hue: hueOf(i.app), icon: 'GameController03Icon', title: i.name, sd: null, own: null, genre: '', dev: '' }; };
