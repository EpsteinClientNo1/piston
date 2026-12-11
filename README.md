# Piston

A streamlined desktop client for Steam, built with [Tauri 2](https://tauri.app) and a plain-JavaScript web UI. The look and behaviour come from the approved "Launcher prototype": dark only, a gradient header with the tabs centred, a collapsed search, a sidebar toggled from the header, one scrolling panel, and library and store game pages laid out to the Steamworks spec.

## Run it

**Use the desktop app for anything that needs an account.** Signing in with Steam opens Steam's login page in its own window and reads the session in Rust, which a browser tab cannot do. `npm run dev` is only a quick look at the layout with live public Steam data; in it the account menu says "Sign-in needs the desktop app".

**One command, per system.** Each script installs what is missing, runs `npm install` and starts the desktop app. The first build compiles Tauri and takes several minutes.

| System | Command | What it installs |
| --- | --- | --- |
| Windows 10/11 | `npm run setup:win` | Node.js, the C++ Build Tools and Rust through winget. WebView2 is already part of Windows. If it installs something it asks you to open a new terminal and run the same command again. |
| macOS | `npm run setup:unix` | The Xcode command line tools if missing, and Rust through rustup. |
| Linux (apt, dnf, pacman) | `npm run setup:unix` | The WebKitGTK, GTK, OpenSSL, librsvg and D-Bus development packages (asks for sudo), and Rust through rustup. |

Node.js 20.19 or newer must already be installed on macOS and Linux (the script checks and stops with a message if not). The Linux path is exercised by CI; the Windows and macOS scripts are not tested on real machines yet, so if one trips, the manual route is the [Tauri prerequisites](https://tauri.app/start/prerequisites/) followed by the commands below.

```sh
npm install
npm run app        # desktop window with hot reload (needs Rust and the Tauri prerequisites)
npm run app:build  # installers
npm run dev        # the UI alone in a browser at http://localhost:1420, live Steam data through the Vite dev server
```

In the browser, `npm run dev` skips Rust: the keyless Web API calls (news, reviews, player counts) go through a Vite proxy (`vite.config.js`), catalogue search is unavailable, links open in new tabs and `steam://` links need a protocol handler. Use `npm run app` for the real thing.

## Layout

```
src/
  main.js              entry: styles, design system, boot
  shell.js             header, sidebar, stage, popovers, toasts, every data-act handler
  state.js             current view and back/forward history
  data/
    store/             the store data interface (source.js), the strict implementation, Steam page links, starter names
    steam.js           thin names the library and downloads views import, delegating to the store source
    library.js         local library list, favourites, recents (localStorage)
    bridge.js          what the local Steam client has on disk (installed apps, states, progress) and steam:// hand-offs
    downloads.js       the download queue, derived from the bridge
    model.js           the small "game" shape the views draw
  views/               library, library game page, store, store game page, downloads
  ui/                  HTML builders (kit.js), install badges and buttons (install.js), icons, news post
  styles/              tokens.css (design tokens), app.css
  vendor/enigma/       Enigma Quiet UI bundle from the prototype (window.EnigmaDS)
src-tauri/
  src/steam.rs         HTTP client, disk cache and the news command
  src/store.rs         store commands: catalogue search, names, reviews, player count (store_core.rs is the pure, tested part)
  src/bridge/          the local Steam bridge: VDF/ACF parsers, Steam locator, manifest watcher, steam:// launcher
  capabilities/        which links the window may open (steam://, store, community, help)
tests/smoke.mjs        browser smoke test with the IPC replaced by recorded Steam payloads
```

## Data and what is deliberately not here

- Store and game data comes from documented Steam Web API calls only. See [Store data](#store-data). Names and art come from the library and Steam's CDN; news, review summaries and player counts from the Web API. Nothing else about a game is shown, and Piston opens Steam's own page for the rest.
- Without a sign-in the library is a local list that starts from twelve public games, and no playtime, achievements earned, cloud saves or install state is shown, because none of it is known.
- With a Steam web sign-in (account button, top right) the library is the person's real owned games, with Steam's own playtime and last-played times. See [Sign-in](#sign-in).
- Play, install and community links hand off to Steam (`steam://rungameid/<id>`) or the web. Piston has no accounts, purchases, wallet or downloads of its own.
- The Steam bridge (`src-tauri/src/bridge`) is read only. It finds Steam (Windows registry and default folders, macOS and Linux default folders including Flatpak and Snap), reads `libraryfolders.vdf` and every `appmanifest_*.acf`, and polls those files for changes (every second while something downloads, every three seconds otherwise). That feeds the installed marks on tiles, the Installed set, the details on game pages and the Downloads page. It also looks at the process list to see whether Steam is running.
- It never writes, patches or injects into anything of Steam's or a game's, and uses no private protocol. Installing and uninstalling open `steam://install/<id>` and `steam://uninstall/<id>`, so Steam shows its own dialogs. Pause, resume and reorder stay in Steam.
- Steam does not document the manifest format. The `StateFlags` bit meanings follow the community-documented `EAppState` values and are covered by fixtures in `src-tauri/src/bridge/fixtures`, not by a contract with Valve.
- The prototype's friends chat and "What's new" feed used invented people and posts, so they are not ported. The per-game "What's new" tab uses Steam's real news feed.
- The "Asset specs" button on a store page toggles the Steamworks size labels from the prototype.

## Store data

The store is the plan's strict variant (milestone 6): only data a Steamworks page documents, and a link to Steam's own page for everything else. `src/data/store/source.js` is the one interface the views use, so an optional "plus" source (prices, screenshots and featured rows from Steam's undocumented store endpoints) can be added later and chosen in one place. The earlier undocumented-endpoint code is in git history at commit `d482385`. `npm run check:endpoints` fails if one of those endpoints comes back into shipped code.

| Used for | Call | Key | Documented at |
| --- | --- | --- | --- |
| Name search over all games | `IStoreService/GetAppList/v1` (paged, games only, cached 24 h) | the person's own Web API key | partner.steamgames.com/doc/webapi/IStoreService |
| News | `ISteamNews/GetNewsForApp/v2` | none | partner.steamgames.com/doc/webapi/ISteamNews |
| Review score and helpful reviews | `IUserReviewsService/GetAppReviews/v1` | none | partner.steamgames.com/doc/webapi/IUserReviewsService |
| Players in game now | `ISteamUserStats/GetNumberOfCurrentPlayers/v1` | none | partner.steamgames.com/doc/webapi/ISteamUserStats |
| Art | Steam's CDN, fixed library file names (`header.jpg`, `library_600x900.jpg`, `library_hero.jpg`, `logo.png`) | none | file names: Steamworks graphical assets; hosting: see below |
| Open on Steam | `https://store.steampowered.com/app/<id>` in the browser, and Valve's `steam://store/<id>` | none | Valve developer wiki, Steam browser protocol |

What this means on screen:

- A store page shows the game's name, Steam's art, the review score and three helpful reviews, players now, and the latest news. Price, description, screenshots, trailer, tags, languages and system requirements have no documented source, so the page says so and offers **Open on Steam** instead of drawing them.
- The store home has a search box, a card of links to Steam's own browse pages (special offers, top sellers, new releases, upcoming, wishlist, cart), and the library's games as store tiles. There is no documented source for featured rows or sales, so Piston draws none.
- Search across all of Steam needs the person's own Web API key. Until the sign-in work provides one (milestone 1), Rust reads `PISTON_WEB_API_KEY` for development, and without a key the search covers the library and offers Steam's own search page. The key is read in Rust, used in `GetAppList` requests only, and never sent to the UI, logged or put in an error.
- Review authors' Steam IDs, names and avatars are dropped in Rust before anything reaches the UI.
- Terms: the Web API Terms of Use allow 100,000 calls a day per key and require a key to stay confidential. Reviews are cached for 10 minutes (the documented anonymous cache time), player counts for 5, news for 30, the app list for 24 hours. Art on Steam's CDN is neither granted nor forbidden by any term found, so it is hot-linked, not copied, and the page carries a Valve trademark and non-endorsement line.

Not verified from the build sandbox (it cannot reach `api.steampowered.com`), so check them on a machine that can: the exact `GetAppList` response fields (the Steamworks page lists `appid`, `last_modified` and `price_change_number` but prints no schema) and whether a user key works on `api.steampowered.com` for it (the page shows the publisher host `partner.steam-api.com`); the `GetNumberOfCurrentPlayers` field names; `GetAppReviews` with `input_json` returning the documented fields; whether `store.steampowered.com/wishlist/` and the browse pages behave as expected when opened from the app. The fixtures in `tests/fixtures` are written from the docs, not recorded.

## Sign-in

Piston never sees a password. "Sign in with Steam" opens Steam's own login page (`https://store.steampowered.com/login/`) in a separate window that has no access to the app's IPC and can only navigate within `steampowered.com` and `steamcommunity.com`. When Steam sets its `steamLoginSecure` cookie, Rust reads it from that window and closes the window (`src-tauri/src/account.rs`).

- **Stored:** the `steamLoginSecure` cookie value, in the OS credential store (Keychain, Credential Manager or Secret Service) under service `dev.piston.client`. If there is no credential store the session is kept in memory only and ends when the app closes. Nothing is written to a file, log or error message; reqwest errors are built without the request URL because it can carry a token.
- **Sent to the UI:** only the public profile (Steam ID, display name, avatar URL) and the owned-games list. The cookie and tokens never leave Rust.
- **Sent to Steam:** the cookie goes to `store.steampowered.com` once per library load to obtain a short-lived web API token, which goes to `api.steampowered.com` (`GetOwnedGames`). Profile name and avatar come from the public `steamcommunity.com/profiles/<id>/?xml=1`.
- **Sign out** deletes the stored cookie and the Steam cookies in the app's web view.
- **Limits:** the cookie's token expires; when it does, the library says so and asks the person to sign in again. Silent renewal is not built.

## Checks

```sh
npm run check      # everything below, in CI's order
npm run lint       # ESLint on the web UI (errors fail, unused variables only warn)
npm run build
npm run test:smoke # browser smoke test; run `npx playwright install chromium` once first
npm run lint:rust  # cargo clippy, warnings are errors
npm run test:rust
npm run check:endpoints  # no undocumented store endpoint in shipped code
```

GitHub Actions (`.github/workflows/ci.yml`) runs the same steps on Linux, Windows and macOS for every push to `main` and every pull request. Rust code is not auto-formatted yet; do not run `cargo fmt` on files you are not otherwise changing.

## Contributing and licence

See [CONTRIBUTING.md](CONTRIBUTING.md). No licence has been chosen for Piston yet, so until one is added the code is all rights reserved. The vendored UI bundle (`src/vendor/enigma`), the icons in `src-tauri/icons` and the fonts are awaiting a licence check before any public release.
