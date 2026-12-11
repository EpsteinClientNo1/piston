/* One news feed across the games the person plays, built from the per-game news Steam publishes
 * (ISteamNews/GetNewsForApp, no key). Nothing new is fetched here: each game goes through the same cached loader as
 * the game page, so opening a game's "What's new" after the feed costs no request.
 */
import { ids, recentIds, isOwned } from './source.js';
import { getNews, loadNews, newsFailed } from './steam.js';

/* how many games feed the page, and how many posts one game may contribute so a busy feed cannot crowd out the rest */
export const FEED_GAMES = 8;
export const PER_GAME = 4;
export const FEED_MAX = 40;

/* With an account: the games played most recently (or the first of the library when nothing has been played).
 * Without one there is no playtime, so the games opened lately come first and the starter library fills the rest. */
export function feedGames() {
  const seen = recentIds();
  const list = isOwned() ? (seen.length ? seen : ids()) : [...new Set([...seen, ...ids()])];
  return list.slice(0, FEED_GAMES);
}

export const loadFeed = () => feedGames().map(id => loadNews(id).catch(() => {}));

export const FEED_TYPES = [['all', 'All'], ['patch', 'Patch notes'], ['event', 'Events'], ['news', 'News']];

/* newest first across every game; ties keep the order of the games */
export function feed(type = 'all') {
  const out = [];
  for (const id of feedGames()) {
    const items = getNews(id);
    if (items) out.push(...[...items].sort((a, b) => b.date - a.date).slice(0, PER_GAME).map(p => ({ ...p, app: id })));
  }
  return out.filter(p => type === 'all' || p.type === type).sort((a, b) => b.date - a.date).slice(0, FEED_MAX);
}

/* how the games are doing: loaded, still loading, or Steam did not answer */
export function feedState() {
  const games = feedGames();
  const failed = games.filter(id => !getNews(id) && newsFailed(id)).length;
  const loading = games.filter(id => !getNews(id) && !newsFailed(id)).length;
  return { games, failed, loading, total: games.length };
}
