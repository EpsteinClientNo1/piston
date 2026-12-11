/* Fails when shipped code reaches for Steam data that no Steamworks page documents.
 *
 *   npm run check:endpoints
 *
 * Two rules. BANNED strings (undocumented store endpoints, cookie-token sign-in) may not appear anywhere in shipped
 * code. Every `Interface/Method/vN` that does appear in the JS or Rust must be on ALLOWED_METHODS below, which holds
 * only methods with a Steamworks Web API page.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN = ['src', 'src-tauri/src', 'src-tauri/capabilities', 'src-tauri/tauri.conf.json', 'vite.config.js', 'index.html'];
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
  'ISteamUser/GetFriendList/v1',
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

const hits = { BANNED: [], UNLISTED: [] };
const CODE = /\.(js|mjs|rs)$/;
for (const p of SCAN) for (const f of files(p)) {
  if (!/\.(js|mjs|rs|json|html)$/.test(f)) continue;
  readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    for (const [re, why] of BANNED) if (re.test(line)) hits.BANNED.push(`${relative(root, f)}:${i + 1}  ${why}`);
    if (CODE.test(f)) for (const m of line.matchAll(METHOD)) if (!ALLOWED_METHODS.has(m[0])) hits.UNLISTED.push(`${relative(root, f)}:${i + 1}  ${m[0]} is not on the list of documented methods`);
  });
}

const bad = [...hits.BANNED, ...hits.UNLISTED];
if (bad.length) { console.error(`undocumented Steam endpoints in shipped code:\n  ${[...new Set(bad)].join('\n  ')}`); process.exit(1); }
console.log(`ok: no undocumented Steam endpoint in shipped code (${ALLOWED_METHODS.size} documented methods allowed)`);
