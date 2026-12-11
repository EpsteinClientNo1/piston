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
const apps = {}; for (const id of [1145360, 1245620, 413150]) apps[id] = read(`app_${id}.json`)[id].data;
const featured = read('featuredcategories.json'), news = read('news.json');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
await ctx.addInitScript(({ apps, featured, news }) => {
  window.__calls = [];
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: () => 1,
    invoke: async (cmd, a) => {
      window.__calls.push([cmd, a]);
      if (cmd === 'steam_app_details') { if (apps[a.appid]) return apps[a.appid]; throw 'steam returned no data'; }
      if (cmd === 'steam_featured') return featured;
      if (cmd === 'steam_news') return news;
      if (cmd === 'plugin:opener|open_url') return null;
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
      if (cmd === 'steam_owned_games') {
        if (!st.hasKey) throw { code: 'no_key', message: 'Add your Steam Web API key to load your games.' };
        if (st.scenario === 'private') throw { code: 'private', message: 'Steam didn’t share your game list. Set “Game details” to Public in your Steam privacy settings.' };
        return [
          { appid: 413150, name: 'Stardew Valley', playtime_forever: 5400, rtime_last_played: 1796000000 },
          { appid: 1145360, name: 'Hades', playtime_forever: 90, rtime_last_played: 1790000000 },
          { appid: 1245620, name: 'ELDEN RING', playtime_forever: 0, rtime_last_played: 0 },
        ];
      }
      if (cmd === 'steam_sign_out') { st.hasKey = false; return null; }
      throw 'unknown command ' + cmd;
    },
  };
}, { apps, featured, news });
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
check('store shows live featured promo', await page.locator('.promo').count() === 1);
check('store is idle once loaded', (await idleMutations()) === 0);
await page.screenshot({ path: `${out}/4-store.png` });
await page.locator('.deals .tile').first().click(); await settle();
check('store page for an unreachable app offers a retry', /Couldn’t load this game|Loading/.test(await page.locator('.stage').innerText()));
await page.locator('[data-act=back]').first().click(); await settle();
check('back returns to the store home', await page.locator('.promo').count() === 1);
await page.locator('[data-act=nav][data-arg=library]').first().click(); await settle();
await page.locator('.hero [data-act=game]').click(); await settle();
await page.locator('.gband [data-act=sapp]').click(); await settle();
check('store game page renders details', /About this game/.test(await page.locator('.stage').innerText()) && await page.locator('.mthumb').count() > 1);
check('requirements parsed into rows', await page.locator('.reqs li').count() >= 4);
await page.screenshot({ path: `${out}/5-storegame.png` });
await page.locator('.stage').evaluate(e => e.scrollTo(0, 900)); await page.waitForTimeout(200);
await page.screenshot({ path: `${out}/5b-storegame-lower.png` });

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
await page.locator('dialog.key-dlg input').fill(typed); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
check('dialog closes once Steam accepts the key', await page.locator('dialog.key-dlg').count() === 0);
check('library switches to the owned games', (await page.locator('.grid .tile').count()) === 3);
check('hero is the most recently played game', /Stardew/.test(await page.locator('.hero h1').innerText()));
check('real playtime shows when signed in', /90 h|90\.0 h/.test(await page.locator('.hero').innerText()) && /1\.5 h played/.test(await page.locator('.grid').innerText()));
check('starter-library caption is gone', !/starter library/i.test(await page.locator('.stage').innerText()));
check('header shows the profile avatar', await page.locator('.me-img').count() === 1);
check('the key text is nowhere on the page', !(await page.content()).toLowerCase().includes(typed));
check('no credentials reach the page', !/steamLoginSecure|access_token/.test(await page.content()));
check('no cookie or token command is ever invoked', !(await page.evaluate(() => window.__calls.map(c => c[0]).join(' '))).match(/cookie|token/i));
await page.screenshot({ path: `${out}/11-signed-in.png` });

/* private game details: a clear message instead of an empty library */
await page.evaluate(() => { window.__acct.scenario = 'private'; });
await page.locator('[data-act=account]').click(); await settle();
check('signed-in menu offers key replace and remove', /Replace your key/.test(await page.locator('.pop').innerText()) && /Remove your key/.test(await page.locator('.pop').innerText()));
await page.locator('.pop').getByText('Replace your key').click(); await settle();
await page.locator('dialog.key-dlg input').fill(typed); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
check('private game details show a clear message', /Steam didn’t share your games/.test(await page.locator('.stage').innerText()) && /Game details/.test(await page.locator('.stage').innerText()));
check('the message links to Steam’s privacy settings', await page.locator('.stage [data-arg="https://steamcommunity.com/my/edit/settings"]').count() === 1);
check('the failed load does not retry in a loop', await page.evaluate(() => new Promise(res => { const n = () => window.__calls.filter(c => c[0] === 'steam_owned_games').length; const a = n(); setTimeout(() => res(n() === a), 1200); })));
await page.screenshot({ path: `${out}/11d-private.png` });
await page.evaluate(() => { window.__acct.scenario = 'ok'; });
await page.locator('.stage').getByRole('button', { name: 'Try again' }).click(); await page.waitForTimeout(1200);
check('Try again loads the library once the setting is fixed', (await page.locator('.grid .tile').count()) === 3);

await page.locator('[data-act=account]').click(); await settle();
check('signed-in menu shows the name and sign out', /Test Player/.test(await page.locator('.pop').innerText()) && /Sign out/.test(await page.locator('.pop').innerText()));
await page.locator('.pop').getByText('Remove your key').click(); await settle();
check('removing the key returns to the key prompt', /add your Steam Web API key/i.test(await page.locator('.stage').innerText()));
await page.locator('[data-act=account]').click(); await settle();
await page.locator('.pop').getByText('Sign out').click(); await settle();
check('sign out returns the starter library', (await page.locator('.grid .tile').count()) === 12);
check('sign out asked Rust to forget the account', await page.evaluate(() => window.__calls.some(c => c[0] === 'steam_sign_out')));

await page.locator('[data-act=play]').first().click({ force: true }).catch(() => {});
check('no page errors', errors.length === 0); if (errors.length) console.log(errors);
await browser.close(); server.close();
process.exit(fails.length ? 1 : 0);
