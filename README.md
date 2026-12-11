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

In the browser, `npm run dev` skips Rust: the same three Steam calls go through a Vite proxy (`vite.config.js`), links open in new tabs and `steam://` links need a protocol handler. Use `npm run app` for the real thing.

## Layout

```
src/
  main.js              entry: styles, design system, boot
  shell.js             header, sidebar, stage, popovers, toasts, every data-act handler
  state.js             current view and back/forward history
  data/
    steam.js           Rust IPC wrappers, normalisers and in-memory caches
    library.js         local library list, favourites, recents (localStorage)
    bridge.js          what the local Steam client has on disk (installed apps, states, progress) and steam:// hand-offs
    downloads.js       the download queue, derived from the bridge
    model.js           the small "game" shape the views draw
  views/               library, library game page, store, store game page, downloads
  ui/                  HTML builders (kit.js), install badges and buttons (install.js), icons, news post
  styles/              tokens.css (design tokens), app.css
  vendor/enigma/       Enigma Quiet UI bundle from the prototype (window.EnigmaDS)
src-tauri/
  src/steam.rs         the only network code: three read-only commands, cached on disk
  src/bridge/          the local Steam bridge: VDF/ACF parsers, Steam locator, manifest watcher, steam:// launcher
  capabilities/        which links the window may open (steam://, store, community, help)
tests/smoke.mjs        browser smoke test with the IPC replaced by recorded Steam payloads
```

## Data and what is deliberately not here

- Names, art, prices, requirements and news come from Steam's public store endpoints, fetched by Rust (`steam_app_details`, `steam_featured`, `steam_news`) and cached under the OS cache directory. Art loads from Steam's CDN. No credentials are used anywhere.
- Without a sign-in the library is a local list that starts from twelve public games, and no playtime, achievements earned, cloud saves or install state is shown, because none of it is known.
- With a Steam web sign-in (account button, top right) the library is the person's real owned games, with Steam's own playtime and last-played times. See [Sign-in](#sign-in).
- Play, install and community links hand off to Steam (`steam://rungameid/<id>`) or the web. Piston has no accounts, purchases, wallet or downloads of its own.
- The Steam bridge (`src-tauri/src/bridge`) is read only. It finds Steam (Windows registry and default folders, macOS and Linux default folders including Flatpak and Snap), reads `libraryfolders.vdf` and every `appmanifest_*.acf`, and polls those files for changes (every second while something downloads, every three seconds otherwise). That feeds the installed marks on tiles, the Installed set, the details on game pages and the Downloads page. It also looks at the process list to see whether Steam is running.
- It never writes, patches or injects into anything of Steam's or a game's, and uses no private protocol. Installing and uninstalling open `steam://install/<id>` and `steam://uninstall/<id>`, so Steam shows its own dialogs. Pause, resume and reorder stay in Steam.
- Steam does not document the manifest format. The `StateFlags` bit meanings follow the community-documented `EAppState` values and are covered by fixtures in `src-tauri/src/bridge/fixtures`, not by a contract with Valve.
- The prototype's friends chat and "What's new" feed used invented people and posts, so they are not ported. The per-game "What's new" tab uses Steam's real news feed.
- The "Asset specs" button on a store page toggles the Steamworks size labels from the prototype.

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
```

GitHub Actions (`.github/workflows/ci.yml`) runs the same steps on Linux, Windows and macOS for every push to `main` and every pull request. Rust code is not auto-formatted yet; do not run `cargo fmt` on files you are not otherwise changing.

## Contributing and licence

See [CONTRIBUTING.md](CONTRIBUTING.md). No licence has been chosen for Piston yet, so until one is added the code is all rights reserved. The vendored UI bundle (`src/vendor/enigma`), the icons in `src-tauri/icons` and the fonts are awaiting a licence check before any public release.
