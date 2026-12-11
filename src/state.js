/* View state and history. The shell re-renders after every change; state itself stays plain data. */
export const S = { view: 'library', set: 'all', game: null, gtab: 'overview', app: null, q: '', sq: '', spec: false, storeSec: null, shown: 60, sort: 'default', pf: 'all', af: 'all', asort: 'steam', fmore: false, nf: 'all' };

/* the sort order is kept between runs; a filter is a view of the moment, so it starts at All */
const VIEW_KEY = 'piston.libview.v1';
try { const v = JSON.parse(localStorage.getItem(VIEW_KEY)); if (v && typeof v.sort === 'string') S.sort = v.sort; } catch { /* first run */ }
export const saveView = () => { try { localStorage.setItem(VIEW_KEY, JSON.stringify({ sort: S.sort })); } catch { /* storage unavailable */ } };

const hist = [], fwd = [];
const snap = () => ({ view: S.view, set: S.set, game: S.game, gtab: S.gtab, app: S.app });

export function go(patch) { hist.push(snap()); fwd.length = 0; Object.assign(S, patch, { shown: 60 }); }
export function back() { if (!hist.length) return false; fwd.push(snap()); Object.assign(S, hist.pop()); return true; }
export function forward() { if (!fwd.length) return false; hist.push(snap()); Object.assign(S, fwd.pop()); return true; }
