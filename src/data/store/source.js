/* The store data interface, and which implementation is live.
 *
 * Every view that shows store or game data goes through `store`. Nothing outside this folder knows where the data
 * comes from, so the "plus" option from the plan (also using Steam's undocumented store endpoints for prices,
 * screenshots and featured rows) can be added as a second implementation and chosen here, without touching a view.
 * Only `strict` exists: it uses documented Web API calls and Steam's CDN art paths, and everything else is a link to
 * Steam's own page. A `plus` implementation would set the `caps` below to true and fill the matching fields. The
 * earlier undocumented-endpoint code is in git history (commit d482385, src/data/steam.js and src-tauri/src/steam.rs).
 *
 * @typedef {Object} StoreCaps  What this source can supply. Views draw a section only when its cap is true.
 * @property {boolean} catalogue      search by name across all of Steam (strict: only with the person's own Web API key)
 * @property {boolean} shelves        featured, special offers, top sellers, new and upcoming rows
 * @property {boolean} prices         price and discount per app
 * @property {boolean} media          screenshots and trailers
 * @property {boolean} description    long description, tags, languages, system requirements
 *
 * @typedef {Object} StoreApp  The one app shape the views use. Fields a source cannot supply are empty, never invented.
 * @property {number} app
 * @property {string} name
 * @property {string} header       Steam CDN header capsule (fixed file name), falls back to a gradient
 * @property {string} capsule      library 600 x 900
 * @property {string} hero         library hero
 * @property {string} logo         library logo
 *
 * @typedef {Object} StoreSource
 * @property {string} id                                   'strict' or 'plus'
 * @property {StoreCaps} caps
 * @property {(q: string, limit?: number) => Promise<{status: 'ready'|'needs_key'|'unavailable', results: {app: number, name: string}[]}>} search
 * @property {(id: number) => StoreApp|null} getApp         synchronous, from what is already known
 * @property {(id: number) => Promise<StoreApp>} loadApp
 * @property {(ids: number[]) => Promise<unknown>} loadApps
 * @property {(id: number) => boolean} appFailed
 * @property {(id: number) => object|null} getNews         plus loadNews(id, count)
 * @property {(id: number) => {summary: object, reviews: object[]}|null} getReviews  plus loadReviews(id), reviewsFailed(id)
 * @property {(id: number) => number|null} getPlayers      plus loadPlayers(id), playersFailed(id)
 * @property {() => void} retry                            forget failures so the next load tries again
 */
import { strict } from './strict.js';
import { plus } from '../experimental/store-plus.js';
import { enabled } from '../experimental/index.js';

/* The documented source, unless the person has switched on the experimental 'store-plus' feature (Settings). The views
 * hold `store` once and read through it, so flipping the switch changes what they get on the next render. */
const live = () => (enabled('store-plus') ? plus : strict);
/** @type {StoreSource} */
export const store = new Proxy({}, { get: (_, key) => live()[key] });
export const plusOn = () => live() === plus;
