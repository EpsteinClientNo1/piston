export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = n => '$' + n.toFixed(2);
export const nf = n => (n || 0).toLocaleString('en-US');

/* Remote image URLs end up inside CSS url('...') and attributes, so only plain https URLs get through. */
export const safeUrl = u => (typeof u === 'string' && /^https:\/\/[^\s'"()<>\\]+$/.test(u) ? u : '');

/* Stable hue per app id, used for placeholder art before the real art arrives. */
const HUES = ['teal', 'orange', 'indigo', 'green', 'amber', 'pink', 'blue', 'violet', 'red', 'lime', 'purple', 'cyan'];
export const hueOf = id => HUES[Math.abs(+id || 0) % HUES.length];

export function dateLabel(epochSeconds) {
  const d = new Date(epochSeconds * 1000), now = new Date();
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString('en-US', d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

/* true inside the Tauri window; false when the UI runs in a plain browser (npm run dev) */
export const inTauri = () => typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;
