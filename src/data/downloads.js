/* Download queue model.
 *
 * Piston does not download anything yet; Steam does that. The shape is here so the Downloads view, the header pill and
 * the future Steam bridge (reading steamapps/appmanifest_*.acf) have one place to meet.
 *
 *   active: { app, what, doneBytes, totalBytes, paused } | null
 *   queue:  [{ app, what, size, state }]
 *   done:   [{ app, what, size, when }]
 */
export const dl = { active: null, queue: [], done: [] };

export const pct = a => (a && a.totalBytes ? Math.min(100, Math.round((a.doneBytes / a.totalBytes) * 100)) : 0);
