/* Fails when shipped code reaches for Steam data that no Steamworks page documents.
 *
 *   npm run check:endpoints
 *
 * Three rules. BANNED strings (undocumented store endpoints, cookie-token sign-in) may not appear anywhere in shipped
 * code. Every `Interface/Method/vN` that does appear in the JS or Rust must be on ALLOWED_METHODS below, which holds
 * only methods with a Steamworks Web API page. The one exception is "plus" mode (see PLUS_FILES): the person can switch
 * on prices, featured rows and store page details from two undocumented store endpoints, and the code for that may live
 * only in those files and may use only those two endpoints. Nothing else may import it except the source selector.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN = ['src', 'src-tauri/src', 'src-tauri/capabilities', 'src-tauri/tauri.conf.json', 'vite.config.js', 'index.html'];
/* Plus mode: the only files allowed to name the two undocumented store endpoints below. Every other rule (cookies,
 * the other store paths, unlisted Web API methods) still applies to them. */
const PLUS_FILES = new Set(['src-tauri/src/plus.rs', 'src/data/store/plus.js', 'src/data/store/plus-parse.js', 'src/data/store/plus-consent.js']);
const PLUS_OK = /store\.steampowered\.com\/api\/(appdetails|featuredcategories)|appdetails|featuredcategories/gi;
/* Who may import plus code: the selector, and nobody else. strict.js in particular must never reach it. */
const PLUS_IMPORTERS = new Set(['src/data/store/source.js']);
const PLUS_IMPORT = /from\s+['"][^'"]*\/(plus|plus-parse|plus-consent)\.js['"]|from\s+['"]\.\/(plus|plus-parse|plus-consent)\.js['"]/;
const SKIP = new Set(['vendor', 'node_modules', 'target', 'dist', 'gen']);

const BANNED = [
  [/appdetails/i, 'undocumented store API (app details)'],
  [/featuredcategories/i, 'undocumented store API (featured rows)'],
  [/\/api\/storesearch/i, 'undocumented store search'],
  [/store\.steampowered\.com\/api\//i, 'the undocumented store API host path'],
  [/steam-store/, 'dev proxy for the store site'],
];
/* Cookie-derived web tokens were removed with milestone 1 (OpenID plus the person's own Web API key), so they are banned now. */
BANNED.push(
  [/ajaxgetasyncconfig/i, 'cookie-derived web token'],
  [/pointssummary/i, 'cookie-derived web token'],
  [/steamLoginSecure/, 'session cookie read'],
);

/* Every api.steampowered.com method the app may call, as Interface/Method/vN. Each is on a Steamworks Web API page
 * (partner.steamgames.com/doc/webapi). A method not listed here fails the check, so adding one is a visible decision
 * that needs a documented page to point at. */
const ALLOWED_METHODS = new Set([
  'ISteamNews/GetNewsForApp/v2',
  'ISteamUser/GetPlayerSummaries/v2',
  'IPlayerService/GetOwnedGames/v1',
  'ISteamUserStats/GetPlayerAchievements/v1',
  'ISteamUserStats/GetSchemaForGame/v2',
  'ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2',
  'ISteamUserStats/GetNumberOfCurrentPlayers/v1',
  'IStoreService/GetAppList/v1',
  'IUserReviewsService/GetAppReviews/v1',
]);
const METHOD = /\b(I[A-Z][A-Za-z0-9]+)\/([A-Z][A-Za-z0-9]+)\/v\d+/g;

function* files(p) {
  const abs = join(root, p), st = statSync(abs, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isFile()) { yield abs; return; }
  for (const e of readdirSync(abs)) if (!SKIP.has(e)) yield* files(join(p, e));
}

const hits = { BANNED: [], UNLISTED: [], PLUS: [] };
const CODE = /\.(js|mjs|rs)$/;
for (const p of SCAN) for (const f of files(p)) {
  if (!/\.(js|mjs|rs|json|html)$/.test(f)) continue;
  const rel = relative(root, f).split('\\').join('/'), plus = PLUS_FILES.has(rel);
  readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    /* in a plus file the two endpoints are removed from the line first, so everything else on it is still checked */
    const seen = plus ? line.replace(PLUS_OK, '') : line;
    for (const [re, why] of BANNED) if (re.test(seen)) hits.BANNED.push(`${rel}:${i + 1}  ${why}`);
    if (CODE.test(f) && !plus && !PLUS_IMPORTERS.has(rel) && PLUS_IMPORT.test(line)) hits.PLUS.push(`${rel}:${i + 1}  imports plus mode code, which only src/data/store/source.js may do`);
    if (CODE.test(f)) for (const m of line.matchAll(METHOD)) if (!ALLOWED_METHODS.has(m[0])) hits.UNLISTED.push(`${relative(root, f)}:${i + 1}  ${m[0]} is not on the list of documented methods`);
  });
}

const bad = [...hits.BANNED, ...hits.UNLISTED, ...hits.PLUS];
if (bad.length) { console.error(`undocumented Steam endpoints in shipped code:\n  ${[...new Set(bad)].join('\n  ')}`); process.exit(1); }
console.log(`ok: no undocumented Steam endpoint outside plus mode (${ALLOWED_METHODS.size} documented methods allowed, plus files: ${[...PLUS_FILES].length})`);
