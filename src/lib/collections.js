/* Collections: lists the person makes in the library ("Co-op nights", "Finish these"). Pure functions over one plain
 * object, so they can be tested without a browser; data/collections.js keeps the object in localStorage.
 *
 * The object is { v: 1, owners: { [ownerKey]: [{ id, name, games: [appid] }] } }. The owner key is the signed-in
 * SteamID, or 'local' for the starter library, so one person's collections do not show up on another account that
 * uses the same device. A collection only ever holds app ids; names, art and playtime come from the library as usual,
 * and an id the library no longer has is simply not shown. */

export const MAX_NAME = 40;
export const MAX_COLLECTIONS = 100;

export const empty = () => ({ v: 1, owners: {} });
export const normName = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

const okId = id => typeof id === 'string' && /^c[a-z0-9]{3,24}$/.test(id);
const okApp = n => Number.isInteger(n) && n > 0 && n < 2 ** 32;

/* read whatever is stored, keeping only what is well formed; anything else (a hand edit, an older shape) is dropped */
export function parse(text) {
  const out = empty();
  let raw;
  try { raw = JSON.parse(text); } catch { return out; }
  if (!raw || typeof raw !== 'object' || !raw.owners || typeof raw.owners !== 'object') return out;
  for (const [owner, list] of Object.entries(raw.owners)) {
    if (!Array.isArray(list) || !/^(local|\d{17})$/.test(owner)) continue;
    const seen = new Set(), kept = [];
    for (const c of list.slice(0, MAX_COLLECTIONS)) {
      const name = normName(c && c.name).slice(0, MAX_NAME);
      if (!c || !okId(c.id) || !name || seen.has(c.id)) continue;
      seen.add(c.id);
      kept.push({ id: c.id, name, games: [...new Set((Array.isArray(c.games) ? c.games : []).map(Number).filter(okApp))] });
    }
    if (kept.length) out.owners[owner] = kept;
  }
  return out;
}

export const listOf = (data, owner) => data.owners[owner] || [];
export const find = (data, owner, id) => listOf(data, owner).find(c => c.id === id) || null;

/* '' when the name is fine, otherwise what is wrong, in words for the person */
export function nameProblem(data, owner, raw, exceptId = '') {
  const name = normName(raw);
  if (!name) return 'Give the collection a name.';
  if (name.length > MAX_NAME) return `Keep the name to ${MAX_NAME} characters or fewer.`;
  if (listOf(data, owner).some(c => c.id !== exceptId && c.name.toLowerCase() === name.toLowerCase())) return 'You already have a collection with that name.';
  return '';
}

const newId = () => 'c' + Date.now().toString(36) + Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0');

/* every function below changes `data` in place and returns { ok: true, ... } or { ok: false, error } */
export function create(data, owner, raw) {
  const error = nameProblem(data, owner, raw);
  if (error) return { ok: false, error };
  const list = data.owners[owner] || (data.owners[owner] = []);
  if (list.length >= MAX_COLLECTIONS) return { ok: false, error: `That is the most collections Piston keeps (${MAX_COLLECTIONS}).` };
  const c = { id: newId(), name: normName(raw), games: [] };
  list.push(c);
  return { ok: true, id: c.id, collection: c };
}

export function rename(data, owner, id, raw) {
  const c = find(data, owner, id);
  if (!c) return { ok: false, error: 'That collection no longer exists.' };
  const error = nameProblem(data, owner, raw, id);
  if (error) return { ok: false, error };
  c.name = normName(raw);
  return { ok: true };
}

export function remove(data, owner, id) {
  const list = listOf(data, owner), n = list.length;
  data.owners[owner] = list.filter(c => c.id !== id);
  if (!data.owners[owner].length) delete data.owners[owner];
  return { ok: n !== listOf(data, owner).length };
}

/* add the game if it is not in, take it out if it is; says which happened */
export function toggle(data, owner, id, app) {
  const c = find(data, owner, id);
  app = Number(app);
  if (!c || !okApp(app)) return { ok: false, error: 'That collection no longer exists.' };
  const had = c.games.includes(app);
  c.games = had ? c.games.filter(x => x !== app) : [...c.games, app];
  return { ok: true, in: !had };
}
