/* View state and history. The shell re-renders after every change; state itself stays plain data. */
export const S = { view: 'library', set: 'all', game: null, gtab: 'overview', app: null, q: '', sq: '', spec: false, storeSec: null, shown: 60 };

const hist = [], fwd = [];
const snap = () => ({ view: S.view, set: S.set, game: S.game, gtab: S.gtab, app: S.app });

export function go(patch) { hist.push(snap()); fwd.length = 0; Object.assign(S, patch, { shown: 60 }); }
export function back() { if (!hist.length) return false; fwd.push(snap()); Object.assign(S, hist.pop()); return true; }
export function forward() { if (!fwd.length) return false; hist.push(snap()); Object.assign(S, fwd.pop()); return true; }
