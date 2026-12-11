/* Performance harness and budgets.
 *
 *   npm run perf                      build the UI, then measure and compare with perf/budgets.json
 *   node scripts/perf.mjs [--runs 3] [--out dir] [--report-only]
 *
 * What it measures, all against the production build in dist/ with Tauri's IPC replaced by deterministic fixtures
 * (perf/fixture.mjs), so it needs no Steam, no network and no Rust build:
 *
 *   bundle    bytes of JS, CSS and fonts as shipped, raw and gzipped
 *   startup   a first run (the 12-game starter library) and a signed-in start with a 2,000-game account:
 *             time until the library is on screen, first paint, long-task blocking time
 *   library   with 2,000 owned games: sort, filter and search, then "Show more" until every tile is on the page,
 *             DOM size, and the frame times of a scroll from the top of the grid to the bottom
 *
 * Timings are the median of several runs. Budgets are deliberately generous (several times what a laptop measures) and
 * are multiplied by a per-platform "slack" for the slower CI runners, so a red result means a real regression, not
 * noise. Sizes and counts are exact and have little slack. Every number is printed, so a trend is visible in the log
 * (and in the job summary on GitHub) long before a budget trips.
 *
 * Environment: PISTON_CHROMIUM = path to a Chromium binary when Playwright's own download is not available.
 */
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { join, dirname, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownedGames, ART_SVG } from '../perf/fixture.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const RUNS = Math.max(1, +opt('--runs', 3));
const OUT = opt('--out', '');
const REPORT_ONLY = args.includes('--report-only') || process.env.PISTON_PERF_REPORT_ONLY === '1';
const GAMES = 2000;

if (!existsSync(join(dist, 'index.html'))) { console.error('dist/ is missing. Run `npm run build` first (or use `npm run perf`).'); process.exit(2); }
const budgets = JSON.parse(readFileSync(join(root, 'perf', 'budgets.json'), 'utf8'));
const slack = budgets.slack[process.platform] ?? 1;

/* ------------------------------------------------------------------ bundle size */
function files(dir) { return readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; }); }
function bundle() {
  const m = { jsKB: 0, jsGzipKB: 0, cssKB: 0, cssGzipKB: 0, fontsKB: 0, totalKB: 0, files: 0 };
  for (const f of files(dist)) {
    const b = readFileSync(f), ext = extname(f), kb = b.length / 1024, gz = gzipSync(b).length / 1024;
    m.files++; m.totalKB += kb;
    if (ext === '.js') { m.jsKB += kb; m.jsGzipKB += gz; }
    else if (ext === '.css') { m.cssKB += kb; m.cssGzipKB += gz; }
    else if (/\.(woff2?|ttf|otf)$/.test(ext)) m.fontsKB += kb;
  }
  return Object.fromEntries(Object.entries(m).map(([k, v]) => ['bundle.' + k, Math.round(v * 10) / 10]));
}

/* ------------------------------------------------------------------ browser scenarios */
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = createServer((req, res) => {
  const p = req.url.split('?')[0], f = join(dist, p === '/' ? 'index.html' : p);
  try { const b = readFileSync(f); res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); res.end(b); } catch { res.writeHead(404); res.end(); }
}).listen(0);
const base = `http://localhost:${server.address().port}`;
const owned = ownedGames(GAMES);

/* Installed before the app's own scripts run: the Tauri IPC fixture, a long-task recorder and a few timing helpers. */
function installFixtures({ owned, signedIn }) {
  window.__perf = { long: 0, longTasks: 0, fcp: 0 };
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) { window.__perf.long += Math.max(0, e.duration - 50); window.__perf.longTasks++; } }).observe({ type: 'longtask', buffered: true }); } catch { /* not supported */ }
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') window.__perf.fcp = e.startTime; }).observe({ type: 'paint', buffered: true }); } catch { /* not supported */ }
  /* one tap on a button, timed until the next frame has been produced */
  window.__time = fn => new Promise(res => { const t = performance.now(); fn(); requestAnimationFrame(() => requestAnimationFrame(() => res(performance.now() - t))); });
  /* resolves (in ms since navigation) when the library on screen has this many tiles and, if given, this header text */
  window.__until = (cond, limit = 15000) => new Promise((res, rej) => { const tick = () => { if (cond()) res(performance.now()); else if (performance.now() > limit) rej(new Error('timed out waiting for the library')); else requestAnimationFrame(tick); }; tick(); });

  const cbs = {}, listeners = {}; let n = 0;
  const profile = { steamid: '76561198000000000', name: 'Perf Player', avatar: '', persisted: true, hasKey: true };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: cb => { cbs[++n] = cb; return n; },
    invoke: async (cmd, a) => {
      if (cmd === 'steam_session') return signedIn ? profile : null;
      if (cmd === 'steam_owned_games') return owned;
      if (cmd === 'steam_bridge_status') return { installed: false, installPath: '', running: false, libraries: [], apps: [], issues: [] };
      if (cmd === 'plugin:event|listen') { (listeners[a.event] = listeners[a.event] || []).push(a.handler); return a.handler; }
      if (cmd === 'plugin:event|unlisten') return null;
      if (cmd === 'store_names') return {};
      throw 'unknown command ' + cmd;
    },
  };
}

/* late data (a failed store lookup, art probes) redraws the page once in a while; wait until the page has been still */
const idle = (page, quiet = 600, limit = 8000) => page.evaluate(([quiet, limit]) => new Promise(res => {
  const st = document.getElementById('stage'); let timer = setTimeout(done, quiet); const cap = setTimeout(done, limit);
  const o = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, quiet); });
  o.observe(st, { childList: true, subtree: true, attributes: true });
  function done() { o.disconnect(); clearTimeout(timer); clearTimeout(cap); res(); }
}), [quiet, limit]);

const sorted = a => [...a].sort((x, y) => x - y);
const median = a => { const s = sorted(a); return s.length % 2 ? s[(s.length - 1) >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const pct = (a, p) => { const s = sorted(a); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };
const r1 = v => Math.round(v * 10) / 10;

async function newPage(browser, signedIn) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(installFixtures, { owned, signedIn });
  /* Steam's image hosts answer with a tiny picture; any other host is not reachable from a performance test */
  /* the last route registered is asked first, so the catch-all comes first in this file */
  await ctx.route(url => !/^(http:\/\/localhost|data:)/.test(url.toString()), r => r.abort());
  await ctx.route(/steamstatic\.com/, r => r.fulfill({ contentType: 'image/svg+xml', body: ART_SVG }));
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  return { ctx, page, errors };
}

/* A first run: no account, the 12-game starter library. */
async function startupSmall(browser) {
  const { ctx, page, errors } = await newPage(browser, false);
  await page.goto(base);
  const ready = await page.evaluate(() => window.__until(() => document.querySelectorAll('#stage .grid .tile').length >= 12));
  await page.waitForTimeout(300);
  const m = await page.evaluate(() => ({ dcl: performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd, fcp: window.__perf.fcp, tbt: window.__perf.long }));
  await ctx.close();
  return { 'startup.starter.libraryMs': ready, 'startup.starter.fcpMs': m.fcp, 'startup.starter.dclMs': m.dcl, 'startup.starter.blockingMs': m.tbt, errors };
}

/* A signed-in start with 2,000 games, then everything a person does to a big library. */
async function largeLibrary(browser) {
  const { ctx, page, errors } = await newPage(browser, true);
  await page.goto(base);
  const ready = await page.evaluate(n => window.__until(() => new RegExp(n.toLocaleString('en-US') + ' games').test((document.querySelector('#stage .page > p.cap') || {}).textContent || '')), GAMES);
  await page.waitForTimeout(300);
  const out = {};
  const s = await page.evaluate(() => ({ fcp: window.__perf.fcp, tbt: window.__perf.long, heap: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0, tiles: document.querySelectorAll('#stage .grid .tile').length }));
  out['startup.signedIn.libraryMs'] = ready; out['startup.signedIn.fcpMs'] = s.fcp; out['startup.signedIn.blockingMs'] = s.tbt;
  out['library.firstPageTiles'] = s.tiles;

  const menuPick = async label => { await page.locator('[data-act=sort]').click(); await page.evaluate(() => 0); return page.evaluate(label => window.__time(() => [...document.querySelectorAll('.pop .eg-dropmenu__item')].find(e => e.textContent.trim() === label).click()), label); };
  out['library.sortMs'] = await menuPick('Name A–Z');
  out['library.filterMs'] = await page.evaluate(() => window.__time(() => document.querySelector('[data-act=pf][data-arg=unplayed]').click()));
  await page.evaluate(() => window.__time(() => document.querySelector('[data-act=pf][data-arg=all]').click()));
  out['library.searchMs'] = await page.evaluate(() => window.__time(() => { const q = document.getElementById('q'); q.value = 'Garden 1'; q.dispatchEvent(new Event('input', { bubbles: true })); }));
  await page.evaluate(() => window.__time(() => { const q = document.getElementById('q'); q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); }));

  /* "Show more" until every tile is on the page. Each click must add tiles to the grid on screen; redrawing the whole
   * list made every click slower than the last (about 560 ms at 2,000 games) and replaced the tiles already shown. */
  await idle(page);
  await page.evaluate(() => { document.querySelector('#stage .grid .tile').dataset.perfMark = '1'; });
  const steps = [];
  for (let i = 0; i < 80; i++) {
    if (!(await page.locator('[data-act=showmore]').count())) break;
    steps.push(await page.evaluate(() => window.__time(() => document.querySelector('[data-act=showmore]').click())));
  }
  if (process.env.PERF_DEBUG) console.error('show more steps (ms):', steps.map(Math.round).join(' '));
  out['library.showMoreMaxMs'] = Math.max(...steps);
  out['library.showMoreTotalMs'] = steps.reduce((a, b) => a + b, 0);
  out['library.showMoreKeepsTiles'] = (await page.evaluate(() => !!document.querySelector('#stage .grid .tile[data-perf-mark="1"]'))) ? 1 : 0;
  const full = await page.evaluate(() => ({ tiles: document.querySelectorAll('#stage .grid .tile').length, unique: new Set([...document.querySelectorAll('#stage .grid .tile')].map(t => t.dataset.arg)).size, nodes: document.getElementsByTagName('*').length, heap: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0 }));
  out['library.allTiles'] = full.tiles; out['library.duplicateTiles'] = full.tiles - full.unique; out['library.domNodes'] = full.nodes; out['library.heapMB'] = full.heap;

  /* one smooth scroll over the whole grid, 150 frames; a dropped frame is one that took over 50 ms */
  await page.waitForTimeout(500);
  const sc = await page.evaluate(() => new Promise(res => {
    const st = document.getElementById('stage'), span = st.scrollHeight - st.clientHeight, frames = 150, dts = [];
    const long0 = window.__perf.long; let last = 0, i = 0;
    const step = t => { if (last) dts.push(t - last); last = t; st.scrollTop = (span * ++i) / frames; if (i < frames) requestAnimationFrame(step); else res({ dts, span, long: window.__perf.long - long0 }); };
    requestAnimationFrame(step);
  }));
  out['scroll.p95FrameMs'] = pct(sc.dts, 0.95); out['scroll.worstFrameMs'] = Math.max(...sc.dts);
  out['scroll.slowFrames'] = sc.dts.filter(d => d > 50).length; out['scroll.blockingMs'] = sc.long;
  await ctx.close();
  return { ...out, errors };
}

/* ------------------------------------------------------------------ run */
async function launch() {
  const { chromium } = require('playwright');
  const executablePath = process.env.PISTON_CHROMIUM || undefined;
  return chromium.launch({ executablePath, args: executablePath ? ['--no-sandbox'] : [] });
}

const results = bundle();
const browser = await launch();
const samples = {}, errors = [];
try {
  for (let i = 0; i < RUNS; i++) {
    for (const run of [startupSmall, largeLibrary]) {
      const { errors: e, ...m } = await run(browser);
      errors.push(...e);
      for (const [k, v] of Object.entries(m)) (samples[k] = samples[k] || []).push(v);
    }
    console.log(`run ${i + 1}/${RUNS} done`);
  }
} finally { await browser.close(); server.close(); }
for (const [k, v] of Object.entries(samples)) results[k] = r1(median(v));

/* ------------------------------------------------------------------ compare with the budgets */
const rows = []; let failed = 0;
for (const [key, b] of Object.entries(budgets.metrics)) {
  const v = results[key];
  const limit = b.max == null ? null : (b.unit === 'ms' ? b.max * slack : b.max);
  const min = b.min == null ? null : b.min;
  const over = v == null || (limit != null && v > limit) || (min != null && v < min);
  if (over) failed++;
  rows.push({ key, value: v, limit, min, unit: b.unit || '', over, note: b.note || '' });
}
for (const k of Object.keys(results)) if (!budgets.metrics[k]) rows.push({ key: k, value: results[k], limit: null, unit: '', over: false, note: 'no budget' });
if (errors.length) { failed++; console.error('page errors during the run:\n  ' + [...new Set(errors)].join('\n  ')); }

const fmt = v => (v == null ? 'missing' : Number.isInteger(v) ? String(v) : v.toFixed(1));
const width = Math.max(...rows.map(r => r.key.length));
console.log(`\nPiston performance (${process.platform}, ${RUNS} run${RUNS > 1 ? 's' : ''}, median; time budgets x${slack})\n`);
for (const r of rows) console.log(`${r.over ? 'OVER ' : r.limit == null && r.min == null ? '     ' : 'ok   '}${r.key.padEnd(width)}  ${fmt(r.value).padStart(9)} ${r.unit.padEnd(3)}${r.min != null ? `  (min ${r.min})` : ''}${r.limit != null ? `  (budget ${fmt(r.limit)})` : ''}`);

const md = ['### Piston performance', '', `${process.platform}, median of ${RUNS} run${RUNS > 1 ? 's' : ''}, time budgets x${slack}`, '', '| Metric | Measured | Budget | |', '|---|---:|---:|---|',
  ...rows.map(r => `| \`${r.key}\` | ${fmt(r.value)} ${r.unit} | ${r.limit != null ? '≤ ' + fmt(r.limit) : r.min != null ? '≥ ' + r.min : '–'} | ${r.over ? '**over budget**' : ''} |`), ''].join('\n');
if (OUT) { mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, 'perf-results.json'), JSON.stringify({ platform: process.platform, runs: RUNS, slack, results, samples }, null, 2)); }
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');

if (failed && !REPORT_ONLY) { console.error(`\n${failed} performance budget${failed > 1 ? 's' : ''} exceeded. If the change is intended, raise the budget in perf/budgets.json and say why in the pull request.`); process.exit(1); }
console.log(failed ? `\n${failed} over budget (report-only mode).` : '\nAll performance budgets met.');
