/* Recent store searches: the last few things the person searched for, kept on this device only (localStorage) and
 * never sent anywhere. They can be cleared from the store page. */
const KEY = 'piston.storesearch.v1';
const MAX = 6;

const read = () => {
  try { const v = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(v)) return v.filter(x => typeof x === 'string' && x).slice(0, MAX); } catch { /* first run or corrupt */ }
  return [];
};
let list = read();
const write = () => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage unavailable */ } };

export const recentSearches = () => list;
export function rememberSearch(q) {
  q = String(q || '').trim().slice(0, 80);
  if (q.length < 2) return;
  list = [q, ...list.filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX);
  write();
}
export function clearSearches() { list = []; write(); }
