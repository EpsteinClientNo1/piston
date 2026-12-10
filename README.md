# Piston

A streamlined desktop client for Steam, built with [Tauri 2](https://tauri.app) and a plain-JavaScript web UI. The look and behaviour come from the approved "Launcher prototype": dark only, a gradient header with the tabs centred, a collapsed search, a sidebar toggled from the header, one scrolling panel, and library and store game pages laid out to the Steamworks spec.

## Run it

```sh
npm install
npm run app        # desktop window with hot reload (needs Rust and the Tauri prerequisites)
npm run app:build  # installers
npm run dev        # the UI alone in a browser at http://localhost:1420, live Steam data through the Vite dev server
```

Linux needs `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libssl-dev` and `librsvg2-dev`. See the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for other systems.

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
- There is no sign-in, so there is no real library. The library is a local list that starts from twelve public games. Nothing about playtime, achievements earned, cloud saves or install state is shown, because none of it is known.
- Play, install and community links hand off to Steam (`steam://rungameid/<id>`) or the web. Piston has no accounts, purchases, wallet or downloads of its own.
- Downloads is built to the prototype layout and shows an empty state. `data/downloads.js` is where Steam's local download state (`steamapps/appmanifest_*.acf`) would plug in.
- The prototype's friends chat and "What's new" feed used invented people and posts, so they are not ported. The per-game "What's new" tab uses Steam's real news feed.
- The "Asset specs" button on a store page toggles the Steamworks size labels from the prototype.

## Checks

```sh
npm run build && node tests/smoke.mjs   # needs Playwright and Chromium on the machine
cargo check --manifest-path src-tauri/Cargo.toml
```
