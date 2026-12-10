/* Where the library comes from: Steam's owned-games list when signed in, the local starter list otherwise. */
import { acct, signedIn } from './account.js';
import * as local from './library.js';

export const isOwned = () => signedIn();
export const ids = () => (signedIn() ? (acct.owned || []).map(g => g.id) : local.games());
export const recentIds = () => (signedIn() ? (acct.owned || []).filter(g => g.last).slice(0, 12).map(g => g.id) : local.recent());
