/* The user's library list, favourites and recently opened games.
 *
 * There is no Steam sign-in yet, so there is no way to know what the person owns. Until there is, the library is a
 * local list of public Steam apps that starts from a small starter set. Everything is stored on this device only.
 */
const KEY = 'piston.library.v1';

export const STARTER = [1145360, 1245620, 1693980, 413150, 590380, 550320, 1055540, 294100, 1144200, 892970, 646570, 548430];

const load = () => {
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && Array.isArray(s.games)) return s; } catch { /* first run or corrupt */ }
  return { games: [...STARTER], favs: [], recent: [] };
};
const state = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage unavailable */ } };

export const games = () => state.games;
export const isFav = id => state.favs.includes(+id);
export const favs = () => state.games.filter(isFav);
export const recent = () => state.recent.filter(id => state.games.includes(id));
export const has = id => state.games.includes(+id);

export function add(id) {
  id = +id;
  if (!state.games.includes(id)) { state.games = [...state.games, id]; save(); }
}
export function toggleFav(id) {
  id = +id;
  state.favs = isFav(id) ? state.favs.filter(x => x !== id) : [...state.favs, id];
  save();
  return isFav(id);
}
export function touch(id) {
  id = +id;
  state.recent = [id, ...state.recent.filter(x => x !== id)].slice(0, 12);
  save();
}
export function remove(id) {
  id = +id;
  state.games = state.games.filter(x => x !== id);
  state.favs = state.favs.filter(x => x !== id);
  state.recent = state.recent.filter(x => x !== id);
  save();
}
