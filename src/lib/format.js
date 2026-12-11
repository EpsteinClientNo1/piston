/* Sizes, speeds and times for the download views. */
export function bytes(n) {
  n = +n || 0;
  if (n < 1e6) return Math.max(0, Math.round(n / 1e3)) + ' KB';
  if (n < 1e9) return (n / 1e6).toFixed(n < 1e8 ? 1 : 0) + ' MB';
  return (n / 1e9).toFixed(n < 1e10 ? 1 : 0) + ' GB';
}
export const rate = bps => bytes(bps) + '/s';
export function eta(sec) {
  if (!isFinite(sec) || sec < 0) return '';
  if (sec < 60) return 'under a minute';
  const m = Math.round(sec / 60);
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60), r = m % 60;
  return h + ' h' + (r ? ' ' + r + ' min' : '');
}
