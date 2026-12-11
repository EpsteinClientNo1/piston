/* Browser smoke test for the UI layer.
 *
 * Runs the production build in Chromium with the Tauri IPC replaced by recorded Steam payloads, so the whole
 * data path (invoke -> normalise -> render) runs without a network or a Rust build. Steam image hosts are
 * answered with a generated gradient so the photo layouts are exercised.
 *
 *   npm run build && npm run test:smoke [-- outDir]
 *
 * Needs the Playwright browser once: `npx playwright install chromium` (the playwright package is a dev dependency).
 */
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickNews, dominantScript } from '../src/lib/news.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fx = join(root, 'tests', 'fixtures');
const out = process.argv[2] || join(tmpdir(), 'piston-shots');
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

/* What the Rust bridge would report for a machine with Steam: two games installed, plus a runtime that is not a game. */
const app = (appid, name, o = {}) => ({ appid, name, status: 'installed', phase: null, fullyInstalled: true, sizeOnDisk: 5e9, lastUpdated: Math.floor(Date.now() / 1000) - 3 * 86400, buildId: 1, targetBuildId: 1,
  bytesToDownload: 0, bytesDownloaded: 0, bytesToStage: 0, bytesStaged: 0, fraction: null, autoUpdate: 'always', scheduledUpdate: 0, appRunning: false, filesPresent: true, isTool: false, library: 'D:\\SteamLibrary', libraryLabel: 'Games SSD', ...o });
const bridgeState = {
  installed: true, installPath: 'C:\\Program Files (x86)\\Steam', running: true,
  libraries: [{ path: 'C:\\Program Files (x86)\\Steam', label: '', online: true, appCount: 0 }, { path: 'D:\\SteamLibrary', label: 'Games SSD', online: true, appCount: 2 }, { path: 'E:\\Unplugged', label: 'USB drive', online: false, appCount: 0 }],
  apps: [app(1145360, 'Hades'), app(413150, 'Stardew Valley'), app(1493710, 'Proton Experimental', { isTool: true })], issues: [],
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
await ctx.addInitScript(({ catalogue, reviews, news, players, bridgeState }) => {
  window.__calls = []; window.__catalogue = 'ready';
  const T0 = Math.floor(Date.now() / 1000);
  window.__bridge = bridgeState;
  const cbs = {}, listeners = {}; let cbn = 0;
  window.__emit = (event, payload) => (listeners[event] || []).forEach(h => cbs[h]({ event, id: 1, payload }));
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: cb => { cbs[++cbn] = cb; return cbn; },
    invoke: async (cmd, a) => {
      window.__calls.push([cmd, a]);
      /* Stardew has one newer post than the rest, so the combined feed has something to order */
      if (cmd === 'steam_news') return a.appid === 413150 ? [{ ...news[0], gid: 'sv1', title: 'Stardew festival event', date: 1797000000 }, ...news] : news;
      if (cmd === 'store_names') return {};
      if (cmd === 'store_search') {
        if (window.__catalogue !== 'ready') return { status: window.__catalogue, results: [], known: 0 };
        const q = a.query.toLowerCase();
        return { status: 'ready', known: catalogue.length, results: catalogue.filter(x => x.name.toLowerCase().includes(q)).slice(0, a.limit) };
      }
      if (cmd === 'store_reviews') { if (a.appid !== 1091500) return reviews; throw 'steam answered 429 Too Many Requests'; }
      if (cmd === 'store_players') { if (a.appid !== 1091500) return players; throw 'steam returned no data'; }
      if (cmd === 'plugin:opener|open_url') return null;
      if (cmd === 'plugin:event|listen') { (listeners[a.event] = listeners[a.event] || []).push(a.handler); return a.handler; }
      if (cmd === 'plugin:event|unlisten') return null;
      if (cmd === 'steam_bridge_status') { if (window.__bridgeFails) throw 'the bridge is not answering'; return window.__bridge; }
      /* updates: this build has no updater key unless a test says so; checks and installs are recorded in __calls */
      const up = window.__upd || (window.__upd = { configured: false, current: '0.1.0', found: null, fail: false });
      if (cmd === 'update_status') return { configured: up.configured, current: up.current };
      if (cmd === 'update_check') {
        if (!up.configured) return { state: 'unconfigured' };
        if (up.fail) throw { code: 'update', message: 'Couldn’t check for updates: connection refused' };
        return up.found ? { state: 'available', ...up.found } : { state: 'upToDate' };
      }
      if (cmd === 'update_install') { up.installed = true; return null; }
      if (cmd === 'steam_bridge_open') return { steamInstalled: window.__bridge.installed, steamRunning: window.__bridge.running };
      /* test-only account data; the real values come from Steam through Rust. Errors have the shape Rust sends. */
      const KEY = 'ABCDEF0123456789ABCDEF0123456789';
      const profile = hasKey => ({ steamid: '76561198000000000', name: hasKey ? 'Test Player' : 'Steam user', avatar: hasKey ? 'https://avatars.steamstatic.com/test_full.jpg' : '', persisted: true, hasKey });
      const st = window.__acct || (window.__acct = { hasKey: false, scenario: 'ok' });
      if (cmd === 'steam_session') return null;
      if (cmd === 'steam_sign_in') return profile(st.hasKey);
      if (cmd === 'steam_cancel_sign_in') return null;
      if (cmd === 'steam_save_api_key') {
        if (!/^[0-9a-f]{32}$/i.test(String(a.key).trim())) throw { code: 'bad_key_format', message: 'That doesn’t look like a Steam Web API key. It is 32 letters and digits (0–9, A–F).' };
        if (String(a.key).trim().toUpperCase() !== KEY) throw { code: 'bad_key', message: 'Steam rejected your Web API key.' };
        st.hasKey = true; return profile(true);
      }
      if (cmd === 'steam_remove_api_key') { st.hasKey = false; return profile(false); }
      if (cmd === 'steam_player_names') return (a.ids || []).includes('76561198000000001') ? [{ steamid: '76561198000000001', name: 'Dad' }] : [];
      if (cmd === 'steam_owned_games') {
        if (!st.hasKey) throw { code: 'no_key', message: 'Add your Steam Web API key to load your games.' };
        if (st.scenario === 'private') throw { code: 'private', message: 'Steam didn’t share your game list. Set “Game details” to Public in your Steam privacy settings.' };
        return [
          { appid: 413150, name: 'Stardew Valley', playtime_forever: 5400, rtime_last_played: 1796000000, playtime_2weeks: 120, playtime_windows_forever: 5000, playtime_mac_forever: 0, playtime_linux_forever: 0, playtime_deck_forever: 400 },
          { appid: 1145360, name: 'Hades', playtime_forever: 90, rtime_last_played: 1790000000 },
          { appid: 1245620, name: 'ELDEN RING', playtime_forever: 0, rtime_last_played: 0, img_icon_url: 'a'.repeat(40) },
        ];
      }
      /* what Rust's steam_achievements returns for three kinds of game */
      if (cmd === 'steam_achievements') {
        if (!st.hasKey) throw { code: 'no_key', message: 'Add your Steam Web API key to load your achievements.' };
        if (a.appid === 1145360) throw { code: 'none', message: 'This game has no Steam achievements.' };
        if (a.appid === 1245620) throw { code: 'private', message: 'Steam didn’t share your achievements for this game. Set “Game details” to Public in your Steam privacy settings.' };
        const ic = n => 'https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/413150/' + n + '.jpg';
        const A = (apiname, name, description, o) => ({ apiname, name, description, hidden: false, achieved: false, unlockTime: 0, percent: null, icon: ic(apiname), iconGray: ic(apiname + '_g'), ...o });
        return { appid: 413150, unlocked: 2, total: 4, partial: false, items: [
          A('A1', 'Joja Co. Member', 'Become a member', { achieved: true, unlockTime: 1790000000, percent: 40.1 }),
          A('A2', 'Legend', 'Earn a lot of money', { percent: 2.4 }),
          A('A3', 'Mystery', '', { hidden: true, percent: 0.4 }),
          A('A4', 'Perfection', 'Reach 100% perfection', { achieved: true, unlockTime: 1796000000, percent: 5.1 }),
        ] };
      }
      /* what Rust's steam_friends returns: presence for each friend, camelCase, no key anywhere */
      if (cmd === 'steam_friends') {
        if (!st.hasKey) throw { code: 'no_key', message: 'Add your Steam Web API key to see your friends.' };
        if (st.friends === 'private') throw { code: 'friends_private', message: 'Steam didn’t share your friends list. Set “Friends List” to Public in your Steam privacy settings.' };
        const F = (name, i, status, o) => ({ steamid: '7656119800000000' + i, name, avatar: 'https://avatars.steamstatic.com/' + name + '.jpg', status, gameId: 0, game: '', lastSeen: 0, since: 1500000000, ...o });
        return [
          F('Dev', 4, 'offline', { lastSeen: T0 - 7200 }), F('Cleo', 3, 'away'), F('Ben', 2, 'online'), F('Ada', 1, 'ingame', { gameId: 1145360, game: 'Hades' }),
          ...(st.friendsMore ? [F('Fay', 6, 'online')] : []),
          ...Array.from({ length: 22 }, (_, k) => F('Old' + String(k).padStart(2, '0'), 10 + k, 'offline', { lastSeen: 1700000000 - k * 86400 })),
        ];
      }
      if (cmd === 'steam_sign_out') { st.hasKey = false; return null; }
      throw 'unknown command ' + cmd;
    },
  };
}, { catalogue, reviews, news, players, bridgeState });
/* art404 simulates apps the CDN lacks art for: Hades has only the 616x353 capsule, ELDEN RING has nothing but its small icon */
let art404 = true; const artHits = [];
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="920" height="430"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b2a52"/><stop offset="1" stop-color="#14414a"/></linearGradient></defs><rect width="920" height="430" fill="url(#g)"/></svg>';
await ctx.route(/steamstatic\.com/, r => {
  const u = r.request().url(); artHits.push(u);
  const missing = art404 && ((/\/1145360\/(?!capsule_616x353)/.test(u) && !/steamcommunity/.test(u)) || (/\/1245620\//.test(u) && !/steamcommunity/.test(u)));
  return missing ? r.fulfill({ status: 404, body: '' }) : r.fulfill({ contentType: 'image/svg+xml', body: svg });
});

const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
const fails = [];
const check = (name, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + name); if (!ok) fails.push(name); };
const settle = () => page.waitForTimeout(400);

await page.goto(base); await settle();
check('library renders loaded games', (await page.locator('.tile').count()) >= 3);
check('hero shows a real title', /Hades|ELDEN|Stardew/.test(await page.locator('.hero h1').innerText()));
check('no placeholder playtime on screen', !/hours played|Playtime|of \d+ achievements/i.test(await page.locator('body').innerText()));
/* missing art walks its fallback chain for a moment after first paint (data/art.js), then the page must be still */
await page.waitForTimeout(1800);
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
{ const posts = await page.locator('.post').allInnerTexts();
  check('news tab hides Russian posts for an English reader and keeps the others', posts.length === 3 && !posts.some(t => /\p{Script=Cyrillic}/u.test(t)) && posts.some(t => /Review round-up/.test(t))); }
await page.screenshot({ path: `${out}/3-news.png` });
{ /* the pure picker: script by language, official feed first, newest first */
  const items = [
    { title: 'A', text: 'english official', date: 1, feed: 'steam_community_announcements' },
    { title: 'B', text: 'english press', date: 9, feed: 'press' },
    { title: 'Обновление', text: 'исправления', date: 5, feed: 'steam_community_announcements' },
    { title: '更新', text: '修复了问题', date: 4, feed: 'x' },
  ];
  const ids = l => pickNews(items, 3, l).map(i => i.title).join(',');
  check('news picker: English reader gets Latin posts only, newest first', ids(['en']) === 'B,A');
  check('news picker: Russian reader also gets Cyrillic posts', ids(['ru', 'en']) === 'B,Обновление,A');
  check('news picker: a full count prefers official posts over newer press', pickNews(items, 1, ['en']).map(i => i.title).join() === 'A');
  check('news picker: script detection ignores a few foreign names in an English post', dominantScript('Patch notes for Саша and friends, thanks for playing') === 'Latin');
}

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

check('Downloads is not a tab in the header', !/Downloads/.test(await page.locator('#nav').innerText()) && await page.locator('#nav [data-arg=downloads]').count() === 0);
check('no ring with nothing downloading', !(await page.locator('#dlring').isVisible()));
/* with nothing downloading there is no button, so reach the page the way a game's "See progress" button does */
const toDownloads = async () => { await page.evaluate(() => { const b = document.createElement('button'); b.dataset.act = 'nav'; b.dataset.arg = 'downloads'; b.id = 'probe'; document.body.append(b); b.click(); b.remove(); }); await settle(); };
await toDownloads();
check('downloads shows the empty state', /Nothing downloading/.test(await page.locator('.stage').innerText()));
check('the ring stays hidden on the empty Downloads page', !(await page.locator('#dlring').isVisible()));
await page.screenshot({ path: `${out}/6-downloads.png` });

const calls = n => page.evaluate(n => window.__calls.filter(c => c[0] === n).map(c => c[1]), n);
/* ---------- news feed ---------- */
await page.locator('[data-act=nav][data-arg=news]').first().click(); await settle();
check('News is in the main navigation', await page.locator('#nav [data-arg=news]').count() === 1);
{
  const cards = await page.locator('.feed .post').count();
  check('the feed lists posts from several games', cards >= 8 && cards <= 40);
  check('the newest post across all games is first', /Review round-up/.test(await page.locator('.feed .post').first().innerText()));
  check('each post names its game and date', /Stardew Valley/.test(await page.locator('.feed .post', { hasText: 'Stardew festival event' }).innerText()) && (await page.locator('.feed .post .cap').allInnerTexts()).every(t => / · /.test(t)));
  check('the feed asks for news once per game, no more', await page.evaluate(() => { const ids = window.__calls.filter(c => c[0] === 'steam_news' && c[1].count === 24).map(c => c[1].appid); return new Set(ids).size === ids.length && ids.length === 8; }));
  check('the sidebar lists the games being followed', (await page.locator('#side .row').count()) === 8);
  await page.screenshot({ path: `${out}/16-news.png` });
  await page.locator('.libbar').getByRole('tab', { name: 'Patch notes', exact: true }).click(); await settle();
  check('Patch notes filter keeps only patch posts', (await page.locator('.feed .post').count()) > 0 && (await page.locator('.feed .post .eg-badge').allInnerTexts()).every(t => /Patch notes/.test(t)));
  await page.locator('.libbar').getByRole('tab', { name: 'Events', exact: true }).click(); await settle();
  check('Events filter keeps only events', (await page.locator('.feed .post').count()) === 1 && /Stardew festival event/.test(await page.locator('.feed .post').innerText()));
  await page.locator('.libbar').getByRole('tab', { name: 'All', exact: true }).click(); await settle();
  check('the news page is idle once loaded', (await idleMutations()) === 0);
  await page.locator('#side .row', { hasText: 'Hades' }).click(); await settle();
  check('a followed game opens its page', await page.locator('.gband').count() === 1);
  check('opening a game after the feed does not ask for its news again', await page.evaluate(() => window.__calls.filter(c => c[0] === 'steam_news' && c[1].appid === 1145360).length === 1));
  await page.locator('.gband [data-act=back]').click(); await settle();
}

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
check('friends sidebar has no invented people', /Sign in with Steam/.test(await page.locator('#fside').innerText()) && await page.locator('#fside .row .eg-avatar').count() === 0);
check('signed out, Steam is never asked for friends', (await page.evaluate(() => window.__calls.filter(c => c[0] === 'steam_friends').length)) === 0);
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
await page.locator('.pop', { hasText: 'Sign in with Steam' }).getByText('Sign in with Steam').click(); await page.waitForTimeout(800);
/* OpenID gives the SteamID only: the library asks for the person's own key before it shows anything */
check('key dialog opens after sign-in', await page.locator('dialog.key-dlg[open]').count() === 1);
check('nothing but the key field is asked for', await page.locator('dialog.key-dlg input').count() === 1 && await page.locator('dialog.key-dlg input').getAttribute('type') === 'password');
check('dialog links to Steam’s own key page', (await page.locator('dialog.key-dlg [data-arg="https://steamcommunity.com/dev/apikey"]').count()) === 1);
await page.screenshot({ path: `${out}/11a-key-dialog.png` });
await page.locator('dialog.key-dlg input').fill('not a key'); await page.getByRole('button', { name: 'Save key' }).click(); await settle();
check('a malformed key is refused with a plain message', /32 letters and digits/.test(await page.locator('dialog.key-dlg').innerText()));
await page.locator('dialog.key-dlg input').fill('00000000000000000000000000000000'); await page.getByRole('button', { name: 'Save key' }).click(); await settle();
check('a key Steam rejects is refused and the dialog stays', /Steam rejected/.test(await page.locator('dialog.key-dlg').innerText()));
await page.screenshot({ path: `${out}/11b-key-rejected.png` });
await page.getByRole('button', { name: 'Cancel' }).click(); await settle();
check('cancel closes the dialog', await page.locator('dialog.key-dlg').count() === 0);
check('library says a key is the next step', /add your Steam Web API key/i.test(await page.locator('.stage').innerText()) && await page.locator('.grid .tile').count() === 0);
await page.screenshot({ path: `${out}/11c-needs-key.png` });
await page.locator('.stage').getByRole('button', { name: 'Add your key' }).click(); await settle();
const typed = 'abcdef0123456789abcdef0123456789';
await page.locator('dialog.key-dlg input').fill(typed); await page.keyboard.press('Enter'); await page.waitForTimeout(2500);
check('dialog closes once Steam accepts the key', await page.locator('dialog.key-dlg').count() === 0);
check('library switches to the owned games', (await page.locator('.grid .tile').count()) === 3);
/* art fallback chain: a missing portrait falls to the next file, and a game with no art at all gets a titled tile */
const bgOf = id => page.locator(`.grid .tile[data-arg="${id}"] .art`).evaluate(e => ({ cls: e.className, bg: e.style.backgroundImage, text: e.innerText, icon: !!e.querySelector('.appicon') }));
const hades = await bgOf(1145360), elden = await bgOf(1245620), stardew = await bgOf(413150);
check('a game with all art present uses its portrait capsule', /library_600x900/.test(stardew.bg) && /photo/.test(stardew.cls));
check('a game missing portrait and header falls back to the capsule', /capsule_616x353/.test(hades.bg) && /photo/.test(hades.cls));
check('a game with no art gets a placeholder with its title', !/photo/.test(elden.cls) && /ELDEN RING/.test(elden.text));
check('the placeholder carries the small Steam icon', elden.icon && /aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/.test(await page.locator('.grid .tile[data-arg="1245620"] .appicon').evaluate(e => e.style.backgroundImage)));
check('every missing file is asked for once, not in a loop', (() => { const n = u => artHits.filter(h => h === u).length; return n('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1245620/library_600x900.jpg') <= 2; })());
check('the sidebar mini icon falls back too', await page.evaluate(() => [...document.querySelectorAll('#side .mini')].every(m => m.classList.contains('photo') || m.querySelector('svg'))));
await page.locator('.grid').screenshot({ path: `${out}/11e-art-fallback.png` });
check('hero is the most recently played game', /Stardew/.test(await page.locator('.hero h1').innerText()));
check('real playtime shows when signed in', /90 h|90\.0 h/.test(await page.locator('.hero').innerText()) && /1\.5 h played/.test(await page.locator('.grid').innerText()));
check('starter-library caption is gone', !/starter library/i.test(await page.locator('.stage').innerText()));
check('header shows the profile avatar', await page.locator('.me-img').count() === 1);
check('the key text is nowhere on the page', !(await page.content()).toLowerCase().includes(typed));
check('no credentials reach the page', !/steamLoginSecure|access_token/.test(await page.content()));
check('no cookie or token command is ever invoked', !(await page.evaluate(() => window.__calls.map(c => c[0]).join(' '))).match(/cookie|token/i));
await page.screenshot({ path: `${out}/11-signed-in.png` });

/* ---------- friends and presence ---------- */
await page.locator('[data-act=friends]').first().click(); await settle();
const side = () => page.locator('#fside').innerText();
check('friends sidebar groups people by what they are doing', /In game · 1[\s\S]*Online · 1[\s\S]*Away · 1[\s\S]*Offline · 23/.test(await side()));
check('a friend in a game shows which game', /Ada\s*Hades/.test((await side()).replace(/\n+/g, ' ')) );
check('offline friends show when they were last seen', /Dev\s*Last online 2 h ago/.test((await side()).replace(/\n+/g, ' ')));
check('friends show their Steam avatars', await page.locator('#fside .eg-avatar.pic').count() >= 4 && /Ada\.jpg/.test(await page.locator('#fside .row').first().innerHTML()));
check('the offline list is cut off with a way to see the rest', (await page.locator('#fside .row').count()) === 3 + 20 + 2 && /Show 3 more/.test(await side()));
check('a friend opens their Steam profile', await page.locator('#fside .row', { hasText: 'Ada' }).getAttribute('data-arg') === 'https://steamcommunity.com/profiles/76561198000000001');
await page.screenshot({ path: `${out}/17-friends.png` });
await page.locator('#fside').getByRole('button', { name: /Show 3 more/ }).click(); await settle();
check('Show more lists every offline friend', (await page.locator('#fside .row').count()) === 3 + 23 + 2);
check('friends were asked for once, with no key in the request', (await calls('steam_friends')).length === 1 && JSON.stringify(await calls('steam_friends')).toLowerCase().indexOf('key') < 0);
/* a poll that changes nothing leaves the page alone; one that changes something redraws only the sidebar */
await page.evaluate(() => { document.querySelector('#fside .row').dataset.mark = 'x'; document.querySelector('.sheet').dataset.mark = 'x'; });
const poll = async () => { await page.evaluate(() => { const real = Date.now.bind(Date); const skew = (window.__skew = (window.__skew || 0) + 61000); Date.now = () => real() + 61000 * 0 + skew; document.dispatchEvent(new Event('visibilitychange')); }); await settle(); };
await poll();
check('a poll that finds nothing new leaves the sidebar alone', (await calls('steam_friends')).length === 2 && await page.locator('#fside .row').first().evaluate(e => e.dataset.mark === 'x'));
await page.evaluate(() => { window.__acct.friendsMore = true; });
await poll();
check('a new friend online appears without redrawing the page', /Online · 2/.test(await side()) && /Fay/.test(await side()) && await page.locator('.sheet').evaluate(e => e.dataset.mark === 'x'));
await page.evaluate(() => { window.__acct.friendsMore = false; });

/* private game details: a clear message instead of an empty library */
await page.evaluate(() => { window.__acct.scenario = 'private'; window.__acct.friends = 'private'; });
await page.locator('[data-act=account]').click(); await settle();
check('signed-in menu offers key replace and remove', /Replace your key/.test(await page.locator('.pop').innerText()) && /Remove your key/.test(await page.locator('.pop').innerText()));
await page.locator('.pop').getByText('Replace your key').click(); await settle();
await page.locator('dialog.key-dlg input').fill(typed); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
check('private game details show a clear message', /Steam didn’t share your games/.test(await page.locator('.stage').innerText()) && /Game details/.test(await page.locator('.stage').innerText()));
check('the message links to Steam’s privacy settings', await page.locator('.stage [data-arg="https://steamcommunity.com/my/edit/settings"]').count() === 1);
check('the failed load does not retry in a loop', await page.evaluate(() => new Promise(res => { const n = () => window.__calls.filter(c => c[0] === 'steam_owned_games').length; const a = n(); setTimeout(() => res(n() === a), 1200); })));
await page.screenshot({ path: `${out}/11d-private.png` });
check('a private friends list gets a plain message and a link to Steam privacy settings', /Steam didn’t share your friends list/.test(await side()) && await page.locator('#fside [data-arg="https://steamcommunity.com/my/edit/settings"]').count() === 1);
await page.screenshot({ path: `${out}/17b-friends-private.png` });
await page.evaluate(() => { window.__acct.scenario = 'ok'; window.__acct.friends = 'ok'; });
await page.locator('.stage').getByRole('button', { name: 'Try again' }).click(); await page.waitForTimeout(1200);
check('Try again loads the library once the setting is fixed', (await page.locator('.grid .tile').count()) === 3);
await page.locator('#fside').getByRole('button', { name: 'Try again' }).click(); await page.waitForTimeout(800);
check('Try again in the sidebar loads the friends', /Ada/.test(await side()) && !/didn’t share your friends/.test(await side()));
await page.locator('[data-act=friends]').first().click(); await settle();

/* ---------- sorting, filtering and totals ---------- */
const names = async () => (await page.locator('.grid .tile .ct').allInnerTexts()).map(t => t.trim());
const sortTo = async label => { await page.locator('[data-act=sort]').click(); await settle(); await page.locator('.pop').getByText(label, { exact: true }).click(); await settle(); };
check('library opens sorted by recently played', JSON.stringify(await names()) === JSON.stringify(['Stardew Valley', 'Hades', 'ELDEN RING']));
check('library header totals come from the account', /3 games · 92 h played in total · 1 never played/.test(await page.locator('.stage').innerText()));
await page.locator('[data-act=sort]').click(); await settle();
check('sort menu lists the playtime orders when signed in', ['Recently played', 'Name A–Z', 'Most played', 'Least played'].every(l => /./.test(l)) && (await page.locator('.pop .eg-dropmenu__item').allInnerTexts()).map(t => t.trim()).join('|') === 'Recently played|Name A–Z|Most played|Least played');
await page.keyboard.press('Escape'); await settle();
await sortTo('Name A–Z');
check('sort by name', JSON.stringify(await names()) === JSON.stringify(['ELDEN RING', 'Hades', 'Stardew Valley']));
check('the sort order is remembered', await page.evaluate(() => /name/.test(localStorage.getItem('piston.libview.v1'))));
await sortTo('Least played');
check('sort by least played', JSON.stringify(await names()) === JSON.stringify(['ELDEN RING', 'Hades', 'Stardew Valley']));
await sortTo('Most played');
check('sort by most played', JSON.stringify(await names()) === JSON.stringify(['Stardew Valley', 'Hades', 'ELDEN RING']));
await sortTo('Recently played');
const filter = async label => { await page.locator('.libbar').getByRole('tab', { name: label, exact: true }).click(); await settle(); };
await filter('Never played');
check('filter: never played', JSON.stringify(await names()) === JSON.stringify(['ELDEN RING']) && /1 of 3/.test(await page.locator('.stage .head').first().innerText() + await page.locator('.stage').innerText()));
await filter('Last 2 weeks');
check('filter: played in the last two weeks', JSON.stringify(await names()) === JSON.stringify(['Stardew Valley']));
await filter('Played');
check('filter: played', JSON.stringify(await names()) === JSON.stringify(['Stardew Valley', 'Hades']));
check('filtered view hides the account totals', !/played in total/.test(await page.locator('.stage').innerText()));
await page.keyboard.press('Control+k'); await page.keyboard.type('zzzz'); await settle();
check('a filter with nothing in it says so', /Nothing here/.test(await page.locator('.stage').innerText()));
await page.keyboard.press('Escape'); await settle();
await filter('All');
check('filter: all', (await page.locator('.grid .tile').count()) === 3);
await page.screenshot({ path: `${out}/14-library-sort.png` });

/* ---------- achievements ---------- */
await page.locator('.grid .tile:has-text("Stardew")').click(); await settle();
check('game page shows playtime in the last two weeks and the platform split', /Last two weeks[\s\S]*2\.0 h/.test(await page.locator('.tiles').innerText()) && /Played on Windows/.test(await page.locator('.stage').innerText()) && /Played on Steam Deck/.test(await page.locator('.stage').innerText()) && !/Played on macOS/.test(await page.locator('.stage').innerText()));
check('achievement summary tile reads 2 of 4', /Achievements\s*2 of 4/.test((await page.locator('.tiles').innerText()).replace(/\n/g, ' ')));
check('achievements asked for with the app id and nothing secret', JSON.stringify(await calls('steam_achievements')).includes('"appid":413150') && !JSON.stringify(await calls('steam_achievements')).toLowerCase().includes('key'));
/* overview: players and reviews, an achievements preview and every Steam handoff */
{
  const t = (await page.locator('.stage').innerText()).replace(/\n/g, ' ');
  check('game page shows review summary and players now from Steam', /Players and reviews/.test(t) && /Overwhelmingly Positive/.test(t) && /98%\s*positive/.test(t) && /528,000\s*reviews on Steam/.test(t) && /15,234\s*playing now/.test(t));
  check('reviews and players were asked for with the app id only', JSON.stringify(await calls('store_reviews')).includes('"appid":413150') && JSON.stringify(await calls('store_players')).includes('"appid":413150'));
  const prev = (await page.locator('.ach-prev').innerText()).replace(/\n/g, ' ');
  check('overview previews recent unlocks and the commonest locked ones', /2 of 4 unlocked/.test(prev) && /Recently unlocked[\s\S]*Perfection[\s\S]*Joja/.test(prev) && /Still locked, most common first[\s\S]*Legend/.test(prev) && !/Mystery/.test(prev));
  check('an installed game offers uninstall through Steam', await page.locator('.cols [data-act=uninstall]').count() === 1);
  await page.locator('.cols [data-act=details]').click(); await settle();
  check('Show in Steam library hands the game page to Steam', JSON.stringify(await calls('steam_bridge_open')).includes('"action":"details","appid":413150'));
  check('Steam’s own store page is offered in the app and on the web', await page.locator('.cols [data-act=open][data-arg="steam://store/413150"]').count() === 1 && await page.locator('.cols [data-act=open][data-arg="https://store.steampowered.com/app/413150"]').count() === 1);
  await page.screenshot({ path: `${out}/14b-game-overview.png` });
  await page.locator('.ach-prev [data-act=gtab]').click(); await settle();
  check('See all opens the achievements tab', (await page.locator('.ach').count()) === 4 && !(await page.locator('.ach-prev').count()));
  await page.getByRole('tab', { name: 'Overview' }).click(); await settle();
}
await page.getByRole('tab', { name: 'Achievements' }).click(); await settle();
check('achievements tab lists every achievement', (await page.locator('.ach').count()) === 4 && /2 of 4 unlocked/.test(await page.locator('.ach-sum').innerText()) && /50%/.test(await page.locator('.ach-sum').innerText()));
check('a locked hidden achievement is not described', /Hidden achievement/.test(await page.locator('.ach:has-text("Mystery")').innerText()) && /Hidden/.test(await page.locator('.ach:has-text("Mystery") .chip').first().innerText()));
check('unlocked ones show when, locked ones show rarity', /Unlocked/.test(await page.locator('.ach:has-text("Perfection")').innerText()) && /2\.4% of players/.test(await page.locator('.ach:has-text("Legend")').innerText()) && /Rare/.test(await page.locator('.ach:has-text("Legend")').innerText()));
check('locked icons are the grey ones', await page.locator('.ach.locked:has-text("Legend") .aicon').evaluate(e => /Legend|A2_g/.test(e.style.backgroundImage)) && await page.locator('.ach:not(.locked):has-text("Joja") .aicon').evaluate(e => /A1\.jpg/.test(e.style.backgroundImage)));
await page.locator('.libbar').getByRole('tab', { name: 'Locked', exact: true }).click(); await settle();
check('locked filter', (await page.locator('.ach').count()) === 2 && !(await page.locator('.stage').innerText()).includes('Perfection'));
await page.locator('.libbar').getByRole('tab', { name: 'All', exact: true }).last().click(); await settle();
await page.locator('[data-act=asort]').click(); await settle(); await page.locator('.pop').getByText('Rarest first').click(); await settle();
check('rarest first puts the smallest share on top', /Mystery/.test((await page.locator('.ach').first().innerText())));
await page.locator('[data-act=asort]').click(); await settle(); await page.locator('.pop').getByText('Recently unlocked').click(); await settle();
check('recently unlocked puts the newest on top', /Perfection/.test((await page.locator('.ach').first().innerText())));
await page.screenshot({ path: `${out}/15-achievements.png` });
await page.locator('.gband [data-act=back]').click(); await settle();
await page.locator('.grid .tile:has-text("Hades")').click(); await settle();
await page.getByRole('tab', { name: 'Achievements' }).click(); await settle();
check('a game without achievements says so', /No achievements/.test(await page.locator('.stage').innerText()) && /None on Steam/.test(await page.locator('.tiles').innerText()));
await page.locator('.gband [data-act=back]').click(); await settle();
await page.locator('.grid .tile:has-text("ELDEN RING")').click(); await settle();
await page.getByRole('tab', { name: 'Achievements' }).click(); await settle();
check('private game details explain the fix and link to Steam privacy settings', /Steam didn’t share your achievements/.test(await page.locator('.stage').innerText()) && await page.locator('.stage [data-arg="https://steamcommunity.com/my/edit/settings"]').count() === 1);
check('a failed achievements load does not retry in a loop', await page.evaluate(() => new Promise(res => { const n = () => window.__calls.filter(c => c[0] === 'steam_achievements' && c[1].appid === 1245620).length; const a = n(); setTimeout(() => res(n() === a && a === 1), 1200); })));
await page.locator('.gband [data-act=back]').click(); await settle();

await page.locator('[data-act=account]').click(); await settle();
check('signed-in menu shows the name and sign out', /Test Player/.test(await page.locator('.pop').innerText()) && /Sign out/.test(await page.locator('.pop').innerText()));
await page.locator('.pop').getByText('Remove your key').click(); await settle();
check('removing the key returns to the key prompt', /add your Steam Web API key/i.test(await page.locator('.stage').innerText()));
await page.locator('[data-act=account]').click(); await settle();
await page.locator('.pop').getByText('Sign out').click(); await settle();
check('sign out returns the starter library', (await page.locator('.grid .tile').count()) === 12);
check('sign out empties the friends sidebar', await page.locator('#fside .row .eg-avatar').count() === 0 && !/Ada|Ben/.test(await page.locator('#fside').textContent()));
check('the starter library has no playtime filters and no playtime sorts', await page.locator('.libbar [data-act=pf]').count() === 0);
await page.locator('[data-act=sort]').click(); await settle();
check('starter library sorts by library order or name only', (await page.locator('.pop .eg-dropmenu__item').allInnerTexts()).map(t => t.trim()).join('|') === 'Library order|Name A–Z');
await page.keyboard.press('Escape'); await settle();
await page.locator('.grid .tile').first().click(); await settle();
check('a game outside an account has no achievements tab', await page.getByRole('tab', { name: 'Achievements' }).count() === 0);
await page.locator('.gband [data-act=back]').click(); await settle();
check('sign out asked Rust to forget the account', await page.evaluate(() => window.__calls.some(c => c[0] === 'steam_sign_out')));

/* ---------- local Steam bridge ---------- */
const push = (_unused, fn) => page.evaluate(([, fn]) => { const b = window.__bridge; const apply = new Function('b', 'app', fn); apply(b, (id) => b.apps.find(a => a.appid === id)); window.__emit('steam-bridge-changed', b); }, [null, fn]);
await page.locator('[data-act=nav][data-arg=library]').first().click(); await settle();
check('an installed game is marked on its tile', await page.locator('.grid .tile:has-text("Hades") .inst-ok').count() === 1);
check('a game that is not installed has no marker', await page.locator('.grid .tile:has-text("ELDEN RING") .inst').count() === 0);
check('installed tile hover button plays', await page.locator('.grid .tile:has-text("Hades") .playfab').getAttribute('data-act') === 'play');
check('uninstalled tile hover button installs', await page.locator('.grid .tile:has-text("ELDEN RING") .playfab').getAttribute('data-act') === 'install');
check('library sidebar counts installed games, not runtimes', /Installed\s*2/.test((await page.locator('#side').innerText()).replace(/\n/g, ' ')));
await page.locator('#side').getByText('Installed').click(); await settle();
check('Installed set lists what is on this device', (await page.locator('.grid .tile').count()) === 2);
await page.screenshot({ path: `${out}/12-installed.png` });
await page.locator('[data-act=set][data-arg=all]').click(); await settle();
await page.locator('.grid .tile:has-text("ELDEN RING") .playfab').click({ force: true }); await settle();
check('install hands off to Steam with the app id', JSON.stringify(await calls('steam_bridge_open')).includes('"action":"install","appid":1245620'));
await page.locator('.grid .tile:has-text("Hades") .playfab').click({ force: true }); await settle();
check('play hands off to Steam', JSON.stringify(await calls('steam_bridge_open')).includes('"action":"play","appid":1145360'));
await page.locator('.grid .tile:has-text("ELDEN RING")').click(); await settle();
check('game page offers Install when Steam does not have it', await page.locator('.gband .eg-btn--primary:has-text("Install")').count() === 1 && await page.locator('.cols [data-act=uninstall]').count() === 0 && await page.locator('.gband [data-act=details]').count() === 1);
await page.locator('.gband [data-act=back]').click(); await settle();
await page.locator('.grid .tile:has-text("Hades")').click(); await settle();
check('game page offers Play and shows the install details', await page.locator('.gband .eg-btn--primary:has-text("Play")').count() === 1 && /On disk[\s\S]*5\.0 GB/.test(await page.locator('.stage').innerText()) && /Games SSD/.test(await page.locator('.stage').innerText()));
await page.locator('.gband [data-act=more]').click(); await settle();
check('installed game has an uninstall entry that goes through Steam', /Uninstall with Steam/.test(await page.locator('.pop').innerText()));
await page.locator('.pop').getByText('Uninstall with Steam').click(); await settle();
check('uninstall hands off to Steam', JSON.stringify(await calls('steam_bridge_open')).includes('"action":"uninstall","appid":1145360'));
await page.locator('.gband [data-act=back]').click(); await settle();

/* a download starts: Hades is being updated, Stardew has a paused update, Elden Ring is queued */
await push(null, `const h = app(1145360); Object.assign(h, { status: 'working', phase: 'downloading', bytesToDownload: 10e9, bytesDownloaded: 2.5e9, bytesToStage: 10e9, fraction: 0.25 });
  const s = app(413150); Object.assign(s, { status: 'paused', bytesToDownload: 800e6, bytesDownloaded: 400e6, fraction: 0.5 });
  b.apps.push({ ...h, appid: 1245620, name: 'ELDEN RING', status: 'pending', phase: null, fullyInstalled: false, bytesToDownload: 50e9, bytesDownloaded: 0, fraction: 0 });`);
await settle(); await page.waitForTimeout(300);
const ringBox = await page.locator('#dlring').boundingBox(), notesBox = await page.locator('.notif').boundingBox(), friendsBox = await page.locator('.tb-r [data-act=friends]').boundingBox();
check('the ring sits between notifications and friends', await page.locator('#dlring').isVisible() && ringBox.x >= notesBox.x + notesBox.width - 1 && ringBox.x + ringBox.width <= friendsBox.x + 1);
check('the ring shows only the percentage', (await page.locator('#dlring').innerText()).replace(/\s/g, '') === '25%' && !/Hades/.test(await page.locator('#dlring').innerText()) && (await page.locator('#dlring').evaluate(e => getComputedStyle(e.querySelector('.val')).strokeDashoffset)) !== '0px');
check('the ring arc matches the percentage', await page.locator('#dlring').evaluate(e => e.style.getPropertyValue('--p')) === '25');
await page.locator('#dlring').screenshot({ path: `${out}/13a-ring.png` });
check('tile shows download percentage', /25%/.test(await page.locator('.grid .tile:has-text("Hades") .inst').innerText()));
check('tile for a queued install says so', /Queued/.test(await page.locator('.grid .tile:has-text("ELDEN RING") .inst').innerText()));
await page.locator('#dlring').click(); await settle();
check('pressing the ring opens Downloads', await page.locator('.dl-now').count() === 1 && await page.locator('#dlring').getAttribute('aria-pressed') === 'true');
const dtext = await page.locator('.stage').innerText();
check('downloads shows the live download', /Hades/.test(await page.locator('.dl-now').innerText()) && /2\.5 GB of 10 GB · 25%/.test(dtext) && /Updating/.test(dtext));
check('downloads lists the paused update and the queued install', /Stardew Valley[\s\S]*Paused/.test(dtext) && /ELDEN RING[\s\S]*Waiting for Steam/.test(dtext));
check('downloads lists the libraries, including a disconnected one', /Games SSD/.test(await page.locator('#side').innerText()) && /Not connected/.test(await page.locator('#side').innerText()));
await page.screenshot({ path: `${out}/13-downloading.png` });
await page.locator('.dl-now').evaluate(e => (e.dataset.mark = 'same'));
await page.locator('#dlring').evaluate(e => (e.dataset.mark = 'same'));
await push(null, `const h = app(1145360); h.bytesDownloaded = 5e9; h.fraction = 0.5;`);
await page.waitForTimeout(300);
check('progress moves the bar in place without redrawing', await page.locator('.dl-now').getAttribute('data-mark') === 'same' && /5\.0 GB of 10 GB · 50%/.test(await page.locator('.dl-now').innerText()) && /50%/.test(await page.locator('#dlring').innerText()) && await page.locator('#dlring').getAttribute('data-mark') === 'same' && await page.locator('#dlring').getAttribute('aria-label') === 'Downloads, 50%' && (await page.locator('.dl-now .js-bar').getAttribute('style')).includes('50%'));
await push(null, `const h = app(1145360); Object.assign(h, { phase: 'staging', bytesDownloaded: 10e9, bytesStaged: 1e9, fraction: 0.1 });`);
await settle();
check('a new step redraws with its own label', /Staging files/.test(await page.locator('.dl-now').innerText()) && /1\.0 GB of 10 GB staged/.test(await page.locator('.dl-now').innerText()));
await push(null, `b.running = false;`); await settle();
check('a stopped Steam is called out on the downloads page', /Steam isn’t running/.test(await page.locator('.stage').innerText()) && await page.locator('[data-act=steammain]').count() === 1);
await page.locator('[data-act=steammain]').click(); await settle();
check('Start Steam opens steam://open/main through the bridge', JSON.stringify(await calls('steam_bridge_open')).includes('"action":"main"'));
await push(null, `b.running = true; for (const a of b.apps.filter(a => a.appid !== 1493710 && a.appid !== 1145360 && a.appid !== 413150)) b.apps.splice(b.apps.indexOf(a), 1); Object.assign(app(1145360), { status: 'installed', phase: null, bytesToDownload: 0, bytesDownloaded: 0, bytesToStage: 0, bytesStaged: 0, fraction: null }); Object.assign(app(413150), { status: 'installed', bytesToDownload: 0, bytesDownloaded: 0, fraction: null });`);
await settle();
check('a finished download removes the ring and lists the game as recently updated', !(await page.locator('#dlring').isVisible()) && /Recently installed or updated[\s\S]*Hades/.test(await page.locator('.stage').innerText()));
await page.screenshot({ path: `${out}/14-recent.png` });

/* Family: installed games whose manifest names another account. Valve documents no family API, so nothing else is read. */
await page.evaluate(() => { window.__acct.hasKey = true; });
await page.locator('[data-act=account]').click(); await settle();
await page.locator('.pop', { hasText: 'Sign in with Steam' }).getByText('Sign in with Steam').click(); await page.waitForTimeout(800);
await push(null, `b.apps.push({ ...app(1145360), appid: 620, name: 'Portal 2', lastOwner: '76561198000000001' });
  app(413150).lastOwner = '76561198000000000'; app(1145360).lastOwner = '76561198000000001';`);
await page.locator('[data-act=nav][data-arg=library]').first().click(); await settle();
check('Family appears once signed in with Steam installed, counting only borrowed games', /Family\s*1/.test((await page.locator('#side').innerText()).replace(/\n/g, ' ')));
await page.locator('#side').getByText('Family').click(); await settle();
check('Family lists the borrowed game, not your own or one you own', /Portal 2/.test(await page.locator('.grid').textContent()) && await page.locator('.grid .tile').count() === 1);
check('the tile names the owner from Steam, not a guess', /Shared by Dad/.test(await page.locator('.grid .tile').innerText()));
check('owner names are asked for with well-formed ids only', JSON.stringify(await calls('steam_player_names')).includes('76561198000000001'));
check('the page is honest that Steam has no family API', /publishes no way for apps to list a family library/.test(await page.locator('.stage').innerText()));
check('a borrowed game plays through Steam', await page.locator('.grid .tile .playfab').getAttribute('data-act') === 'play');
await page.screenshot({ path: `${out}/16-family.png` });
await push(null, `b.apps.splice(b.apps.findIndex(a => a.appid === 620), 1);`); await settle();
check('with no borrowed games the page says so and still offers Steam', /None of the installed games/.test(await page.locator('.stage').innerText()) && await page.locator('.stage [data-act=steammain]').count() >= 1);
await page.locator('#side').getByText('All games').click(); await settle();
await page.locator('[data-act=account]').click(); await settle();
await page.locator('.pop').getByText('Sign out').click(); await settle();
check('Family is not offered when signed out', !/Family/.test(await page.locator('#side').innerText()));
await toDownloads();

/* Steam missing, and a bridge that does not answer, are calm states */
await push(null, `b.installed = false; b.installPath = ''; b.apps.length = 0; b.libraries.length = 0;`); await settle();
check('no Steam: downloads explains and offers Steam', /Steam isn’t installed on this device/.test(await page.locator('.stage').innerText()) && await page.locator('.stage [data-act=open]').count() === 1);
await page.screenshot({ path: `${out}/15-no-steam.png` });
await page.locator('[data-act=nav][data-arg=library]').first().click(); await settle();
check('no Steam: tiles fall back to plain Play', await page.locator('.grid .tile .playfab[data-act=play]').count() === 12 && await page.locator('.inst').count() === 0);
check('no Steam: no Installed set is offered', !/Installed/.test(await page.locator('#side').innerText()));

await page.locator('.tile .playfab').first().click({ force: true }).catch(() => {});

/* updates: off in a build without an updater key, and nothing is fetched on its own */
await page.locator('[data-act=account]').click(); await settle();
{ const menu = await page.locator('.pop').innerText();
  check('a build without an updater key says updates are off and shows the version', /Updates are off in this build/.test(menu) && /Piston 0\.1\.0/.test(menu));
  check('the off state offers no check button', !(await page.getByRole('menuitem', { name: /Check for updates/ }).count())); }
check('nothing asks Rust to check for updates by itself', !(await page.evaluate(() => window.__calls.some(c => c[0] === 'update_check' || c[0] === 'update_install'))));
await page.keyboard.press('Escape');

/* a build with an updater key: check on request, then install what the check found */
{ const p3 = await ctx.newPage(); const e3 = []; p3.on('pageerror', e => e3.push(String(e)));
  await p3.addInitScript(() => { window.__upd = { configured: true, current: '0.1.0', found: { version: '0.2.0', notes: 'Fixes.', date: null }, fail: false }; });
  await p3.route(/steamstatic\.com/, r => r.fulfill({ status: 204 }));
  await p3.goto(base); await p3.waitForTimeout(600);
  const calls3 = n => p3.evaluate(n => window.__calls.filter(c => c[0] === n).length, n);
  await p3.locator('[data-act=account]').click(); await p3.waitForTimeout(250);
  check('a configured build offers Check for updates', await p3.getByRole('menuitem', { name: /Check for updates/ }).count() === 1);
  check('opening the menu does not check', await calls3('update_check') === 0);
  await p3.getByRole('menuitem', { name: /Check for updates/ }).click(); await p3.waitForTimeout(400);
  check('the check asks Rust once', await calls3('update_check') === 1);
  await p3.locator('[data-act=account]').click(); await p3.waitForTimeout(250);
  check('the menu offers to install the version that was found', await p3.getByRole('menuitem', { name: /Install Piston 0\.2\.0 and restart/ }).count() === 1);
  await p3.screenshot({ path: `${out}/17-update-available.png` });
  await p3.getByRole('menuitem', { name: /Install Piston 0\.2\.0/ }).click(); await p3.waitForTimeout(400);
  check('installing asks Rust to install', await calls3('update_install') === 1);
  await p3.reload(); await p3.waitForTimeout(500);
  await p3.evaluate(() => { window.__upd.found = null; });
  await p3.locator('[data-act=account]').click(); await p3.waitForTimeout(250);
  await p3.getByRole('menuitem', { name: /Check for updates/ }).click(); await p3.waitForTimeout(400);
  check('an up to date build says so', /Piston is up to date/.test(await p3.locator('.toasts').innerText()));
  await p3.evaluate(() => { window.__upd.fail = true; });
  await p3.locator('[data-act=account]').click(); await p3.waitForTimeout(250);
  await p3.getByRole('menuitem', { name: /check again/ }).click(); await p3.waitForTimeout(400);
  check('a failed check says why and offers another try', /Couldn’t check for updates/.test(await p3.locator('.toasts').innerText()));
  check('update flows throw no page errors', e3.length === 0); if (e3.length) console.log(e3);
  await p3.close(); }
check('no page errors', errors.length === 0); if (errors.length) console.log(errors);
/* plain browser (no Tauri): sign-in must say it needs the desktop app instead of failing quietly */
{ const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx2.route(/steamstatic\.com/, r => r.fulfill({ status: 204 }));
  const p2 = await ctx2.newPage(); await p2.goto(base); await p2.waitForTimeout(500);
  await p2.locator('[data-act=account]').click(); await p2.waitForTimeout(300);
  const menu = await p2.locator('.pop').innerText();
  check('browser mode explains sign-in needs the desktop app', /needs the desktop app/i.test(menu) && !(await p2.getByRole('menuitem', { name: 'Sign in with Steam' }).count()));
  check('browser mode library caption points to npm run app', /npm run app/.test(await p2.locator('.stage').innerText()));
  await p2.screenshot({ path: `${out}/12-browser-signin.png` }); await ctx2.close(); }
await browser.close(); server.close();
process.exit(fails.length ? 1 : 0);
