/* Browser smoke test for the UI layer.
 *
 * Runs the production build in Chromium with the Tauri IPC replaced by recorded Steam payloads, so the whole
 * data path (invoke -> normalise -> render) runs without a network or a Rust build. Steam image hosts are
 * answered with a generated gradient so the photo layouts are exercised.
 *
 *   npm run build && node tests/smoke.mjs [outDir]
 *
 * Needs Playwright (`require('playwright')`) and Chromium on the machine; they are not project dependencies.
 */
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fx = join(root, 'tests', 'fixtures');
const out = process.argv[2] || '/tmp/piston-shots';
mkdirSync(out, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = createServer((req, res) => {
  const p = req.url.split('?')[0]; let f = join(root, 'dist', p === '/' ? 'index.html' : p);
  try { const b = readFileSync(f); res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' }); res.end(b); } catch { res.writeHead(404); res.end(); }
}).listen(0);
const base = `http://localhost:${server.address().port}`;

const read = n => JSON.parse(readFileSync(join(fx, n), 'utf8'));
/* Rust's parsed shapes: the app list page as store_search returns it, and the reviews fixture the Rust tests keep in step with the parser */
const catalogue = read('app_list_page.json').response.apps.map(a => ({ appid: a.appid, name: a.name }));
const reviews = read('reviews_413150.json'), news = read('news.json'), players = read('players_413150.raw.json').response.player_count;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
await ctx.addInitScript(({ catalogue, reviews, news, players }) => {
  window.__calls = []; window.__catalogue = 'ready';
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: () => 1,
    invoke: async (cmd, a) => {
      window.__calls.push([cmd, a]);
      if (cmd === 'steam_news') return news;
      if (cmd === 'store_names') return {};
      if (cmd === 'store_search') {
        if (window.__catalogue !== 'ready') return { status: window.__catalogue, results: [], known: 0 };
        const q = a.query.toLowerCase();
        return { status: 'ready', known: catalogue.length, results: catalogue.filter(x => x.name.toLowerCase().includes(q)).slice(0, a.limit) };
      }
      if (cmd === 'store_reviews') { if (a.appid !== 1091500) return reviews; throw 'steam answered 429 Too Many Requests'; }
      if (cmd === 'store_players') { if (a.appid !== 1091500) return players; throw 'steam returned no data'; }
      if (cmd === 'plugin:opener|open_url') return null;
      /* test-only account data; the real values come from Steam through Rust */
      if (cmd === 'steam_session') return null;
      if (cmd === 'steam_sign_in') return { steamid: '76561198000000000', name: 'Test Player', avatar: 'https://avatars.steamstatic.com/test_full.jpg', persisted: true };
      if (cmd === 'steam_owned_games') return [
        { appid: 413150, name: 'Stardew Valley', playtime_forever: 5400, rtime_last_played: 1796000000 },
        { appid: 1145360, name: 'Hades', playtime_forever: 90, rtime_last_played: 1790000000 },
        { appid: 1245620, name: 'ELDEN RING', playtime_forever: 0, rtime_last_played: 0 },
      ];
      if (cmd === 'steam_sign_out') return null;
      throw 'unknown command ' + cmd;
    },
  };
}, { catalogue, reviews, news, players });
await ctx.route(/steamstatic\.com/, r => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="920" height="430"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b2a52"/><stop offset="1" stop-color="#14414a"/></linearGradient></defs><rect width="920" height="430" fill="url(#g)"/></svg>' }));

const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
const fails = [];
const check = (name, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + name); if (!ok) fails.push(name); };
const settle = () => page.waitForTimeout(400);

await page.goto(base); await settle();
check('library renders loaded games', (await page.locator('.tile').count()) >= 3);
check('hero shows a real title', /Hades|ELDEN|Stardew/.test(await page.locator('.hero h1').innerText()));
check('no placeholder playtime on screen', !/hours played|Playtime|of \d+ achievements/i.test(await page.locator('body').innerText()));
/* a render loop resets hover and swallows clicks; an idle page must not touch the DOM */
const idleMutations = () => page.evaluate(() => new Promise(res => { let c = 0; const o = new MutationObserver(m => { c += m.length; }); o.observe(document.getElementById('stage'), { childList: true, subtree: true }); setTimeout(() => { o.disconnect(); res(c); }, 1500); }));
check('library is idle once loaded (no re-render loop)', (await idleMutations()) === 0);
{ const t = page.locator('.grid .tile').nth(1); await t.hover(); const tag = await t.evaluate(e => (e.dataset.mark = 'x')); await page.waitForTimeout(800);
  check('a hovered tile stays the same element', await page.locator('.grid .tile').nth(1).evaluate(e => e.dataset.mark === 'x')); }
check('no scrollbar takes layout space', await page.locator('#stage').evaluate(e => e.offsetWidth === e.clientWidth));
await page.screenshot({ path: `${out}/1-library.png` });

await page.locator('.tile').first().click(); await settle();
check('library game page opens', await page.locator('.gband').count() === 1);
await page.screenshot({ path: `${out}/2-game.png` });
await page.getByRole('tab', { name: 'What’s new' }).click(); await settle();
check('news tab lists posts', (await page.locator('.post').count()) > 0);
await page.screenshot({ path: `${out}/3-news.png` });

await page.locator('[data-act=nav][data-arg=store]').first().click(); await settle();
const stage = () => page.locator('.stage').innerText();
check('store home shows the Steam store card and search', await page.locator('.promo').count() === 1 && await page.locator('#sq').count() === 1);
check('store home has no prices, discounts or invented rows', !/\$\d|-\d+%|Top sellers right now|Special offer ·/.test(await stage()));
check('browse rows open Steam pages, not fake lists', await page.locator('.promo .deal-row').count() === 6);
check('store home lists the library games with real names', /Hades/.test(await page.locator('.deals').innerText()) && (await page.locator('.deals .tile').count()) >= 3);
check('store is idle once loaded', (await idleMutations()) === 0);
await page.screenshot({ path: `${out}/4-store.png` });

/* search keeps focus while results arrive, ranks the library first, and always offers Steam's own search */
await page.locator('#sq').click(); await page.keyboard.type('hades', { delay: 30 }); await page.waitForTimeout(500);
check('search input keeps focus while results arrive', await page.evaluate(() => document.activeElement && document.activeElement.id === 'sq'));
const rows = await page.locator('#sresults .srow').allInnerTexts();
check('search finds catalogue games', rows.some(r => /Hades II/.test(r)) && rows.some(r => /^Hades\b[\s\S]*In your library/.test(r)));
check('search offers Steam’s own search', /Search all of Steam for “hades”/.test(await page.locator('#sresults').innerText()));
await page.screenshot({ path: `${out}/4b-store-search.png` });
await page.evaluate(() => { window.__catalogue = 'needs_key'; });
await page.locator('#sq').fill(''); await page.keyboard.type('zork', { delay: 30 }); await page.waitForTimeout(500);
check('without a key the search says so and still offers Steam', /Web API key/.test(await page.locator('#sresults').innerText()) && /Search all of Steam/.test(await page.locator('#sresults').innerText()));
await page.screenshot({ path: `${out}/4c-store-needs-key.png` });
await page.evaluate(() => { window.__catalogue = 'ready'; });
await page.locator('#sq').fill(''); await page.keyboard.type('Cyberpunk', { delay: 30 }); await page.waitForTimeout(500);
await page.locator('#sresults .srow', { hasText: 'Cyberpunk 2077' }).click(); await settle();
check('a result opens the store page for an unreviewed-in-fixtures app', /Cyberpunk 2077/.test(await page.locator('.stage h1').innerText()));
check('a failed reviews call shows a retry, not a blank', /Couldn’t load reviews/.test(await stage()));
check('every store page has Open on Steam', await page.locator('.stage [data-act=open][data-arg="https://store.steampowered.com/app/1091500"]').count() >= 2);
await page.screenshot({ path: `${out}/4d-store-game-no-reviews.png` });
await page.locator('[data-act=back]').first().click(); await settle();
check('back returns to the store home', await page.locator('.promo').count() === 1);
await page.locator('[data-act=nav][data-arg=library]').first().click(); await settle();
await page.locator('.hero [data-act=game]').click(); await settle();
await page.locator('.gband [data-act=sapp]').click(); await settle();
check('store page shows documented data: review score, helpful reviews, players, news', /Overwhelmingly Positive/.test(await stage()) && /98%/.test(await stage()) && (await page.locator('.rev').count()) === 3 && /15,234/.test(await stage()) && (await page.locator('.stage .post').count()) > 0);
check('store page claims nothing it has no data for (no price, requirements, description)', !/\$\d|About this game|Buy /.test(await stage()) && await page.locator('.reqs, .about, .price').count() === 0 && /Everything else is on Steam/.test(await stage()));
check('review authors are not shown', !/76561198/.test(await page.content()));
await page.locator('.stage [data-act=open][data-arg="https://store.steampowered.com/app/1145360"]').first().click(); await settle();
check('Open on Steam hands the store page to the browser', await page.evaluate(() => window.__calls.some(c => c[0] === 'plugin:opener|open_url' && /store\.steampowered\.com\/app\/1145360$/.test(c[1].url))));
await page.screenshot({ path: `${out}/5-storegame.png` });
await page.locator('.stage').evaluate(e => e.scrollTo(0, 900)); await page.waitForTimeout(200);
await page.screenshot({ path: `${out}/5b-storegame-lower.png` });
check('the removed undocumented store commands are never called', !(await page.evaluate(() => window.__calls.some(c => /steam_app_details|steam_featured/.test(c[0])))));

await page.locator('[data-act=nav][data-arg=downloads]').first().click(); await settle();
check('downloads shows the empty state', /Nothing downloading/.test(await page.locator('.stage').innerText()));
check('download pill hidden with nothing active', !(await page.locator('#dlpill').isVisible()));
await page.screenshot({ path: `${out}/6-downloads.png` });

await page.locator('[data-act=nav][data-arg=library]').first().click(); await settle();
await page.keyboard.press('Control+k'); await page.keyboard.type('hades'); await settle();
check('search filters the library', (await page.locator('.grid .tile').count()) === 1);
await page.keyboard.press('Escape');

/* the sheet is re-created when late data arrives, so read the style until a live element answers */
const radius = async () => { for (let i = 0; i < 20; i++) { const r = await page.locator('.sheet').evaluate(e => e.isConnected ? getComputedStyle(e).borderTopRightRadius : '').catch(() => ''); if (r) return r; await page.waitForTimeout(100); } return ''; };
{ const r0 = await radius(); check('right corner square while friends is closed (' + r0 + ', ' + await page.locator('.app').getAttribute('class') + ')', parseFloat(r0) === 0); }
await page.locator('[data-act=friends]').first().click(); await settle();
check('friends sidebar opens', await page.locator('.app.friends-open .fside').isVisible());
check('content right corner rounds when friends is open', parseFloat(await radius()) > 0);
check('friends sidebar has no invented people', /needs a Steam sign-in/.test(await page.locator('#fside').innerText()));
const box = await page.locator('#fside').boundingBox(), sheet = await page.locator('.sheet').boundingBox();
check('sidebar sits right of the content without overlap', box.x >= sheet.x + sheet.width - 20);
await page.screenshot({ path: `${out}/8-friends.png` });
await page.locator('[data-act=friends]').first().click(); await settle();
check('friends sidebar closes', !(await page.locator('#fside').isVisible()) && parseFloat(await radius()) === 0);

await page.setViewportSize({ width: 900, height: 700 }); await settle();
await page.locator('.menu-btn').click(); await settle();
check('sidebar toggles at 900px', await page.locator('.app.side-open').count() === 1);
await page.screenshot({ path: `${out}/7-narrow-sidebar.png` });
await page.locator('[data-act=friends]').first().click(); await settle();
check('both sidebars can be open at 900px', await page.locator('.app.side-open.friends-open').count() === 1);
await page.screenshot({ path: `${out}/9-both-sidebars.png` });
await page.setViewportSize({ width: 700, height: 700 }); await settle();
await page.locator('[data-act=friends]').first().click(); await page.locator('[data-act=friends]').first().click(); await settle();
check('at 700px opening friends closes the left sidebar', await page.locator('.app.side-open').count() === 0 && await page.locator('#fside').isVisible());
await page.screenshot({ path: `${out}/10-friends-overlay.png` });

await page.setViewportSize({ width: 1280, height: 800 }); await settle();
await page.locator('.app').evaluate(e => e.classList.remove('side-open', 'friends-open'));
await page.locator('[data-act=nav][data-arg=library]').first().click(); await settle();
await page.locator('[data-act=account]').click(); await settle();
check('signed-out account menu offers Steam sign-in', /Sign in with Steam/.test(await page.locator('.pop').innerText()));
await page.locator('.pop', { hasText: 'Sign in with Steam' }).getByText('Sign in with Steam').click(); await page.waitForTimeout(1500);
check('library switches to the owned games', (await page.locator('.grid .tile').count()) === 3);
check('hero is the most recently played game', /Stardew/.test(await page.locator('.hero h1').innerText()));
check('real playtime shows when signed in', /90 h|90\.0 h/.test(await page.locator('.hero').innerText()) && /1\.5 h played/.test(await page.locator('.grid').innerText()));
check('starter-library caption is gone', !/starter library/i.test(await page.locator('.stage').innerText()));
check('header shows the profile avatar', await page.locator('.me-img').count() === 1);
check('no credentials reach the page', !/steamLoginSecure|access_token/.test(await page.content()));
await page.screenshot({ path: `${out}/11-signed-in.png` });
await page.locator('[data-act=account]').click(); await settle();
check('signed-in menu shows the name and sign out', /Test Player/.test(await page.locator('.pop').innerText()) && /Sign out/.test(await page.locator('.pop').innerText()));
await page.locator('.pop').getByText('Sign out').click(); await settle();
check('sign out returns the starter library', (await page.locator('.grid .tile').count()) === 12);

await page.locator('[data-act=play]').first().click({ force: true }).catch(() => {});
check('no page errors', errors.length === 0); if (errors.length) console.log(errors);
await browser.close(); server.close();
process.exit(fails.length ? 1 : 0);
