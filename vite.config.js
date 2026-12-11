import { defineConfig } from 'vite';

/* Where the dev server forwards Steam's documented Web API in browser mode (news, reviews, player counts). Overridable
 * so the proxy can be tested against a local stand-in. There is no proxy for Steam's store site: Piston uses none of
 * its data endpoints (see "Store data" in the README). */
const API = process.env.PISTON_STEAM_API || 'https://api.steampowered.com';

/* Tauri expects a fixed dev port and no screen clearing so Rust errors stay visible. */
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
    proxy: {
      '/steam-api': { target: API, changeOrigin: true, rewrite: p => p.replace(/^\/steam-api/, '') },
    },
  },
  /* The web view is the system's: WebView2 (Chromium) on Windows, WKWebView on macOS 11+, WebKitGTK 2.40+ on Linux. The
   styles use color-mix(), which needs Safari 16.2 or WebKitGTK 2.40. Tauri's guidance: Chromium 105 on Windows, Safari
   elsewhere, so the build emits syntax those web views can run. */
build: { target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari15', sourcemap: false },
});
