/* Friends list model.
 *
 * Steam sign-in does not exist yet, so there is no friends list to read and this stays empty. The shape is fixed so the
 * sidebar can already render real rows once a source (Steam Web API with a signed-in user) fills it in:
 *
 *   { id, name, status: 'ingame' | 'online' | 'away' | 'offline', game?: appid, since?: '1 h 12 min', seen?: '2 h ago' }
 */
export const friends = [];
