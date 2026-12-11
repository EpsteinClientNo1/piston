# Piston

A streamlined desktop client for Steam, built with [Tauri 2](https://tauri.app) and a plain-JavaScript web UI. The look and behaviour come from the approved "Launcher prototype": dark only, a gradient header with the tabs centred, a collapsed search, a sidebar toggled from the header, one scrolling panel, and library and store game pages laid out to the Steamworks spec.

## Run it

```sh
npm install
npm run app        # desktop window with hot reload (needs Rust and the Tauri prerequisites)
npm run app:build  # installers
npm run dev        # the UI alone in a browser at http://localhost:1420, live Steam data through the Vite dev server
```

Linux needs `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libssl-dev` and `librsvg2-dev`, plus a C compiler (the credential store builds libdbus). See the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for other systems.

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
    downloads.js       download queue model (empty until a Steam bridge exists)
    model.js           the small "game" shape the views draw
  views/               library, library game page, store, store game page, downloads
  ui/                  HTML builders (kit.js), icons, news post
  styles/              tokens.css (design tokens), app.css
  vendor/enigma/       Enigma Quiet UI bundle from the prototype (window.EnigmaDS)
src-tauri/
  src/steam.rs         the only network code: three read-only commands, cached on disk
  capabilities/        which links the window may open (steam://, store, community, help)
tests/smoke.mjs        browser smoke test with the IPC replaced by recorded Steam payloads
```

## Data and what is deliberately not here

- Names, art, prices, requirements and news come from Steam's public store endpoints, fetched by Rust (`steam_app_details`, `steam_featured`, `steam_news`) and cached under the OS cache directory. Art loads from Steam's CDN. No credentials are used anywhere.
- Without a sign-in the library is a local list that starts from twelve public games, and no playtime, achievements earned, cloud saves or install state is shown, because none of it is known.
- With a Steam sign-in and the person's own Web API key (account button, top right) the library is their real owned games, with Steam's own playtime and last-played times. See [Sign-in](#sign-in).
- Play, install and community links hand off to Steam (`steam://rungameid/<id>`) or the web. Piston has no accounts, purchases, wallet or downloads of its own.
- Downloads is built to the prototype layout and shows an empty state. `data/downloads.js` is where Steam's local download state (`steamapps/appmanifest_*.acf`) would plug in.
- The prototype's friends chat and "What's new" feed used invented people and posts, so they are not ported. The per-game "What's new" tab uses Steam's real news feed.
- The "Asset specs" button on a store page toggles the Steamworks size labels from the prototype.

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

## Checks

```sh
npm run build && node tests/smoke.mjs   # needs Playwright and Chromium on the machine
cargo test --manifest-path src-tauri/Cargo.toml
```
