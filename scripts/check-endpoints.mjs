/* Fails when shipped code reaches for Steam data that no Steamworks page documents.
 *
 *   npm run check:endpoints
 *
 * Three rules. BANNED strings (undocumented store endpoints, cookie-token sign-in) may not appear anywhere in shipped
 * code. Every `Interface/Method/vN` that does appear in the JS or Rust must be on ALLOWED_METHODS below, which holds
 * only methods with a Steamworks Web API page. The one exception is the experimental folders (see EXPERIMENTAL_DIRS):
 * features the person switches on by hand, each with its own entry on EXPERIMENTAL_ALLOWED.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN = ['src', 'src-tauri/src', 'src-tauri/capabilities', 'src-tauri/tauri.conf.json', 'vite.config.js', 'index.html'];
/* Experimental, undocumented features (src/data/experimental/ and src-tauri/src/experimental/): the ONLY place an
 * undocumented endpoint may be named. Inside it, only the endpoints listed in EXPERIMENTAL_ALLOWED are tolerated, and
 * every other rule (cookies, other store paths, unlisted Web API methods) still applies. Each feature on that list is
 * a switch in Settings that is off by default (see src/data/experimental/index.js). To add one, add its endpoint here
 * in the same change as its registry entry. */
const EXPERIMENTAL_DIRS = ['src/data/experimental/', 'src-tauri/src/experimental/'];
const EXPERIMENTAL_ALLOWED = [
  /* store-plus: prices, featured rows and store page details */
  /store\.steampowered\.com\/api\/(appdetails|featuredcategories)|appdetails|featuredcategories/gi,
  /* family: the Steam Family library, from IFamilyGroupsService (undocumented), called with the person's own Web API key */
  /IFamilyGroupsService\/(GetFamilyGroupForUser|GetSharedLibraryApps)\/v1/g,
];
/* Experimental code that fetches or interprets undocumented data may be imported by the source selector only. The
 * registry (experimental/index.js, which holds no endpoint) may be imported by anyone, e.g. the Settings page. */
const EXPERIMENTAL_IMPORTERS = new Set(['src/data/store/source.js']);
const EXPERIMENTAL_IMPORT = /from\s+['"][^'"]*\/experimental\/(?!index\.js['"])[^'"]+['"]/;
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

const hits = { BANNED: [], UNLISTED: [], IMPORT: [] };
const CODE = /\.(js|mjs|rs)$/;
for (const p of SCAN) for (const f of files(p)) {
  if (!/\.(js|mjs|rs|json|html)$/.test(f)) continue;
  const rel = relative(root, f).split('\\').join('/'), exp = EXPERIMENTAL_DIRS.some(d => rel.startsWith(d));
  readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    /* inside the experimental folders the listed endpoints are removed from the line first, so everything else on it is still checked */
    const seen = exp ? EXPERIMENTAL_ALLOWED.reduce((l, re) => l.replace(re, ''), line) : line;
    for (const [re, why] of BANNED) if (re.test(seen)) hits.BANNED.push(`${rel}:${i + 1}  ${why}`);
    if (CODE.test(f) && !exp && !EXPERIMENTAL_IMPORTERS.has(rel) && EXPERIMENTAL_IMPORT.test(line)) hits.IMPORT.push(`${rel}:${i + 1}  imports experimental code; only src/data/store/source.js may (the registry experimental/index.js is open to all)`);
    if (CODE.test(f)) for (const m of seen.matchAll(METHOD)) if (!ALLOWED_METHODS.has(m[0])) hits.UNLISTED.push(`${relative(root, f)}:${i + 1}  ${m[0]} is not on the list of documented methods`);
  });
}

const bad = [...hits.BANNED, ...hits.UNLISTED, ...hits.IMPORT];
if (bad.length) { console.error(`undocumented Steam endpoints in shipped code:\n  ${[...new Set(bad)].join('\n  ')}`); process.exit(1); }
console.log(`ok: no undocumented Steam endpoint outside the experimental folders (${ALLOWED_METHODS.size} documented methods allowed; experimental folders are checked against their own list)`);
