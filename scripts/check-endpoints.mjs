/* Fails when shipped code reaches for Steam data that no Steamworks page documents.
 *
 *   npm run check:endpoints
 *
 * BANNED is enforced now (milestone 6, strict store). PENDING lists the sign-in code that milestone 1 replaces with
 * OpenID and the person's own Web API key; it is reported, not failed, so this check can land before that does. When
 * milestone 1 merges, move its entries to BANNED (or delete them) and the check starts failing on any leftover.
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
const PENDING = [
  [/ajaxgetasyncconfig/i, 'cookie-derived web token (milestone 1 removes it)'],
  [/pointssummary/i, 'cookie-derived web token (milestone 1 removes it)'],
  [/steamLoginSecure/, 'session cookie read (milestone 1 removes it)'],
];

function* files(p) {
  const abs = join(root, p), st = statSync(abs, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isFile()) { yield abs; return; }
  for (const e of readdirSync(abs)) if (!SKIP.has(e)) yield* files(join(p, e));
}

const hits = { BANNED: [], PENDING: [] };
for (const p of SCAN) for (const f of files(p)) {
  if (!/\.(js|mjs|rs|json|html)$/.test(f)) continue;
  readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    for (const [kind, list] of [['BANNED', BANNED], ['PENDING', PENDING]])
      for (const [re, why] of list) if (re.test(line)) hits[kind].push(`${relative(root, f)}:${i + 1}  ${why}`);
  });
}

if (hits.PENDING.length) console.log(`pending milestone 1 (not failing):\n  ${[...new Set(hits.PENDING)].join('\n  ')}`);
if (hits.BANNED.length) { console.error(`undocumented endpoints in shipped code:\n  ${hits.BANNED.join('\n  ')}`); process.exit(1); }
console.log('ok: no undocumented store endpoint in shipped code');
