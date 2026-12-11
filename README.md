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
- With a Steam sign-in and the person's own Web API key (account button, top right) the library is their real owned games, with Steam's own playtime and last-played times. See [Sign-in](#sign-in).
- The library can be sorted (recently played, name, most or least played) and filtered (played, never played, last two weeks), with totals for the whole account. The sort is remembered on this device. All of it is computed from `GetOwnedGames` (`playtime_forever`, `playtime_2weeks`, `rtime_last_played`, per-platform playtime); nothing is estimated.
- A game page for an owned game has an Achievements tab (`src-tauri/src/achievements.rs`): unlocked or locked, unlock date and the share of players who have each one. It joins `GetPlayerAchievements` (needs the person's key and Game details set to Public), `GetSchemaForGame` (names, icons, hidden) and `GetGlobalAchievementPercentagesForApp`. The last two are cached on disk; the person's own progress is never cached. If the schema or percentages fail the list still shows and says so. Hidden achievements that are still locked are not described, because Steam does not describe them.
- `npm run check:endpoints` fails on any `Interface/Method/vN` in the code that is not on its list of documented methods, as well as on the banned undocumented endpoints.
- Play, install and community links hand off to Steam (`steam://rungameid/<id>`) or the web. Piston has no accounts, purchases, wallet or downloads of its own.
- The Steam bridge (`src-tauri/src/bridge`) is read only. It finds Steam (Windows registry and default folders, macOS and Linux default folders including Flatpak and Snap), reads `libraryfolders.vdf` and every `appmanifest_*.acf`, and polls those files for changes (every second while something downloads, every three seconds otherwise). That feeds the installed marks on tiles, the Installed set, the details on game pages and the Downloads page. It also looks at the process list to see whether Steam is running.
- It never writes, patches or injects into anything of Steam's or a game's, and uses no private protocol. Installing and uninstalling open `steam://install/<id>` and `steam://uninstall/<id>`, so Steam shows its own dialogs. Pause, resume and reorder stay in Steam.
- Steam does not document the manifest format. The `StateFlags` bit meanings follow the community-documented `EAppState` values and are covered by fixtures in `src-tauri/src/bridge/fixtures`, not by a contract with Valve.
- The prototype's friends chat and "What's new" feed used invented people and posts, so they are not ported. The per-game "What's new" tab and the **News** page use Steam's real news feed.
- **News** merges the latest posts of the games you played most recently (up to 8 games, 4 posts each, 40 in all) from `ISteamNews/GetNewsForApp/v2`, through the same per-game cache as the game page. Signed out it uses the starter library.
- **Friends** (right sidebar) needs the sign-in, your own Web API key and a public Friends List on your account. `src-tauri/src/friends.rs` calls `ISteamUser/GetFriendList/v1` (list kept in memory for 10 minutes) and `ISteamUser/GetPlayerSummaries/v2` (presence, up to 100 SteamIDs a request) once a minute while the window is visible. Nothing about a friend is saved to disk, and a friend opens their Steam profile in the browser. Piston does not chat; messaging is Steam's.
- The "Asset specs" button on a store page toggles the Steamworks size labels from the prototype.

## Store data

The store is the plan's strict variant (milestone 6): only data a Steamworks page documents, and a link to Steam's own page for everything else. `src/data/store/source.js` is the one interface the views use, so an optional "plus" source (prices, screenshots and featured rows from Steam's undocumented store endpoints) can be added later and chosen in one place. The earlier undocumented-endpoint code is in git history at commit `d482385`. `npm run check:endpoints` fails if one of those endpoints comes back into shipped code.

| Used for | Call | Key | Documented at |
| --- | --- | --- | --- |
| Name search over all games | `IStoreService/GetAppList/v1` (paged, games only, cached 24 h) | the person's own Web API key | partner.steamgames.com/doc/webapi/IStoreService |
| News | `ISteamNews/GetNewsForApp/v2` | none | partner.steamgames.com/doc/webapi/ISteamNews |
| Review score and helpful reviews | `IUserReviewsService/GetAppReviews/v1` | none | partner.steamgames.com/doc/webapi/IUserReviewsService |
| Friends list | `ISteamUser/GetFriendList/v1` | the person's own Web API key | partner.steamgames.com/doc/webapi/ISteamUser |
| Friend presence and avatars | `ISteamUser/GetPlayerSummaries/v2` | the person's own Web API key | partner.steamgames.com/doc/webapi/ISteamUser |
| Players in game now | `ISteamUserStats/GetNumberOfCurrentPlayers/v1` | none | partner.steamgames.com/doc/webapi/ISteamUserStats |
| Art | Steam's CDN, fixed library file names (`header.jpg`, `library_600x900.jpg`, `library_hero.jpg`, `logo.png`) | none | file names: Steamworks graphical assets; hosting: see below |
| Open on Steam | `https://store.steampowered.com/app/<id>` in the browser, and Valve's `steam://store/<id>` | none | Valve developer wiki, Steam browser protocol |
| Wishlist and cart handoff | `steam://store/<id>` (the game's page in the Steam app, where Add to wishlist and Add to cart are), `steam://url/StoreCart`, `steam://url/StoreFrontPage`; web `store.steampowered.com/wishlist/` and `/cart/` | none | Valve developer wiki, Steam browser protocol (the named pages `StoreCart` and `StoreFrontPage`) |
| Genre and tag links | `store.steampowered.com/tags/en/<name>/` from a fixed list (`GENRES` in `src/data/store/links.js`); Steam redirects each to its own category or genre page | none | a link to a web page, no data is read from it |

What this means on screen:

- A store page shows the game's name, Steam's art, the review score and three helpful reviews, players now, and the latest news. Price, description, screenshots, trailer, tags, languages and system requirements have no documented source, so the page says so and offers **Open on Steam** instead of drawing them.
- The store home has a search box, a card of links to Steam's own browse pages (special offers, top sellers, most played, new releases, upcoming), a genre and tag chip list that opens Steam's page for each, a wishlist and cart card that opens them in the Steam app or on the web, and the library's games as store tiles. There is no documented source for featured rows or sales, so Piston draws none.
- Search across all of Steam needs the person's own Web API key. The key is the one saved at sign-in (see [Sign-in](#sign-in)); without it the search covers the library and offers Steam's own search page. The store reads it in Rust, uses it in `GetAppList` requests only, and never sends it to the UI, logs it or puts it in an error.
- Search also takes a bare app id or a pasted Steam store link and opens that game directly, which needs neither the catalogue nor a key. Enter opens the best match, the arrow keys walk the results, and the last six searches are kept on this device (localStorage) with a Clear button.
- Wishlist and cart belong to the person's Steam account and Steam documents no way to read or change them, so Piston keeps none. **Add to wishlist** on a game page opens `steam://store/<id>` in the Steam app, where Steam's own button is. A game that has no art on the CDN gets a titled placeholder on every store surface.
- Review authors' Steam IDs, names and avatars are dropped in Rust before anything reaches the UI.
- Terms: the Web API Terms of Use allow 100,000 calls a day per key and require a key to stay confidential. Reviews are cached for 10 minutes (the documented anonymous cache time), player counts for 5, news for 30, the app list for 24 hours. Art on Steam's CDN is neither granted nor forbidden by any term found, so it is hot-linked, not copied, and the page carries a Valve trademark and non-endorsement line.

Not verified from the build sandbox (it cannot reach `api.steampowered.com`), so check them on a machine that can: the exact `GetAppList` response fields (the Steamworks page lists `appid`, `last_modified` and `price_change_number` but prints no schema) and whether a user key works on `api.steampowered.com` for it (the page shows the publisher host `partner.steam-api.com`); the `GetNumberOfCurrentPlayers` field names; `GetAppReviews` with `input_json` returning the documented fields; whether `store.steampowered.com/wishlist/` and the browse pages behave as expected when opened from the app. The fixtures in `tests/fixtures` are written from the docs, not recorded.

## Experimental (undocumented) features

Everything above uses data Steam documents. The exceptions are features the person switches on by hand, listed in `src/data/experimental/index.js` and shown with a switch, a risk line and the exact endpoints in **Experimental features…** (account menu and the store's side panel; the Settings page embeds the same `experimentalSection()`). All are off by default, turning one on asks first, and turning it off is immediate. Their code lives only in `src/data/experimental/` and `src-tauri/src/experimental/`.

- **Plus store data** (`store-plus`) reads Steam's undocumented store website endpoints `store.steampowered.com/api/appdetails` and `/api/featuredcategories`, with the app id, `cc=us` and `l=en` and nothing else (no account, cookie, key). It adds featured rows (specials, top sellers, new releases, coming soon) with prices, and on a game page the price, screenshots, description, tags, release facts, system requirements and languages. Every block is tagged **Unofficial**. Prices are US dollars. It needs the desktop app (`npm run app`); the browser dev view has no proxy for the store site. If Valve changes or blocks the endpoints the store falls back to its documented data with a retry note.
- Rust keeps its own gate (`experimental::Gate`): every experimental command starts with `gate.require(ID)` and refuses until the UI has said the feature is on, so a UI bug cannot reach an undocumented endpoint.
- `npm run check:endpoints` bans undocumented endpoints everywhere except those two folders, and inside them accepts only the endpoints on `EXPERIMENTAL_ALLOWED`. Only `src/data/store/source.js` may import experimental code (the registry `experimental/index.js` is open to all). To add a feature: registry entry, id in `KNOWN` in `src-tauri/src/experimental/mod.rs`, code in the two folders, its endpoint on `EXPERIMENTAL_ALLOWED`.
- Fixtures `tests/fixtures/plus_*.json` are recorded from Steam on 2026-12-11 and trimmed.

## Sign-in

Two steps, both on documented Steam interfaces. Piston never sees a password.

1. **Steam OpenID** (`src-tauri/src/openid.rs`). "Sign in with Steam" opens Steam's own login page (`steamcommunity.com/openid/login`) in the person's normal browser. Steam sends the browser back to a one-shot listener on `127.0.0.1` (random port, closed after the first valid return). Piston checks the reply is signed for this attempt, asks Steam to confirm it (`check_authentication`), and takes the SteamID. That is all OpenID returns: no token, no cookie.
2. **The person's own Web API key** (`webapi.rs`). Steam's Web API Terms do not allow shipping one shared key in an app, so each person pastes their own free key (steamcommunity.com/dev/apikey) into a dialog. Rust checks it against `GetPlayerSummaries`, and keeps it only if Steam accepts it. With it, Piston reads the name and avatar (`GetPlayerSummaries`) and the library (`GetOwnedGames`).

- **Stored:** the SteamID and the key, in the OS credential store (Credential Manager, Keychain or Secret Service) under service `dev.piston.client`. With no credential store they are kept in memory only and end when the app closes. Nothing is written to a file, log or error message; request errors are built without the URL because the URL carries the key.
- **Sent to the UI:** the public profile, whether a key is saved (yes or no) and the owned-games list. The key never leaves Rust.
- **Sent to Steam:** the key goes only to `api.steampowered.com`. The OpenID check goes to `steamcommunity.com`.
- **Private game details:** when Steam won't share the list (Game details not Public for the account the key belongs to), the library says so and links to Steam's privacy settings. It does not show an empty library.
- **Sign out** removes the SteamID and the key from memory and the credential store. "Remove your key" in the account menu removes only the key.
- **Removed:** the earlier cookie-based sign-in (reading `steamLoginSecure`, the undocumented web token). Its old credential-store entry is deleted on first start.

## macOS and Linux

One code base; these are the places the systems differ. None of it has run on a real Mac yet, and the Linux parts were run only in CI and a headless container. The list of what still needs a person at a machine is at the end of this section.

| | macOS (11 Big Sur or newer) | Linux (WebKitGTK 2.40+, so Ubuntu 22.04, Debian 12, Fedora 38 or newer) |
| --- | --- | --- |
| Steam found at | `~/Library/Application Support/Steam` | `$XDG_DATA_HOME/Steam`, `~/.steam/steam`, `~/.local/share/Steam`, `~/.steam/root`, Flatpak `~/.var/app/com.valvesoftware.Steam/.local/share/Steam`, Snap `~/snap/steam/common/.local/share/Steam` |
| Steam running | process `steam_osx` | process `steam` |
| `steam://` links | opened with the system opener; Steam registers itself as the handler | `xdg-open`; Steam registers itself as the handler (needs `xdg-utils`) |
| Account storage | Keychain | Secret Service (GNOME Keyring or KWallet; the deb recommends one). With none running, sign-in lasts until Piston closes and says so |
| Window | native title bar, dark | native (GTK) title bar, dark |
| Installers | `.dmg` and a zipped `.app`, arm64 and x64 | `.deb`, `.rpm`, `.AppImage` |

**Several installs, or one in an odd place.** The first folder that holds a `steamapps` folder wins, in the order above. Set `PISTON_STEAM_DIR` to a Steam folder to try that one first on any system, for example `PISTON_STEAM_DIR="$HOME/games/steam" npm run app`. If native and Flatpak Steam are both installed, the native one is used unless you set it.

**Blank window on Linux with an NVIDIA driver.** WebKitGTK 2.42+ can render nothing with the proprietary driver. Piston turns off WebKit's DMA-BUF renderer when `/proc/driver/nvidia` exists and `WEBKIT_DISABLE_DMABUF_RENDERER` is not already set; set that variable to `0` to opt out.

### Installers (unsigned)

`.github/workflows/bundle.yml` runs `tauri build` on Ubuntu 22.04 and on macOS (arm64, plus an x64 cross-build) and keeps the installers as workflow artifacts (Actions tab, the run, "Artifacts": `piston-linux-x64-unsigned`, `piston-macos-arm64-unsigned`, `piston-macos-x64-unsigned`, each with `SHA256SUMS.txt`). It runs for changes under `src`, `src-tauri` and the build files, on `main`, on `v*` tags and on demand. No secrets are used.

Locally: `npm run app:build` builds what the current system can (`-- --bundles deb,rpm,appimage` or `-- --bundles app,dmg` to choose).

**Unsigned builds.** The macOS app is signed ad hoc (`signingIdentity: "-"`), which makes it run on Apple silicon but is not a Developer ID signature and is not notarized. macOS quarantines a downloaded copy, so the first start needs a right-click, Open (or System Settings, Privacy & Security, Open Anyway). A browser-downloaded file can also be cleared from the terminal: `xattr -dr com.apple.quarantine /Applications/Piston.app`. Because ad hoc signatures change with every build, the Keychain may ask again for permission to use Piston's saved entries after an update. Developer ID signing, notarization and signed updates are milestone 7 and need an Apple Developer account. On Linux nothing is signed; check the file against `SHA256SUMS.txt`. An AppImage needs FUSE 2 (`libfuse2`) or `--appimage-extract-and-run`.

### Not verified on a real machine

- macOS: the Steam folder and `steam_osx` process name, that `open steam://...` reaches Steam, Keychain read and write after sign-in, how the dark title bar and the header blur look, that the `.dmg` and the ad hoc signed `.app` start on Apple silicon and Intel.
- Linux: the Flatpak and Snap folders and process names, `xdg-open` reaching Steam from the deb, from the AppImage and from `npm run app`, a Secret Service round trip on GNOME and KDE, the header blur and dark title bar under GNOME and KDE on Wayland and X11, the NVIDIA workaround.
- AppImage: whether the environment the AppImage sets is passed on to `xdg-open` and so to a Steam started by a `steam://` link. If Steam misbehaves when started from the AppImage, use the deb.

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
