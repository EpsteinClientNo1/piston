import { defineConfig } from 'vite';

/* Where the dev server forwards Steam's public endpoints in browser mode. Overridable so the proxy can be tested
 * against a local stand-in. */
const STORE = process.env.PISTON_STEAM_STORE || 'https://store.steampowered.com';
const API = process.env.PISTON_STEAM_API || 'https://api.steampowered.com';

/* Tauri expects a fixed dev port and no screen clearing so Rust errors stay visible. */
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
    proxy: {
      '/steam-store': { target: STORE, changeOrigin: true, rewrite: p => p.replace(/^\/steam-store/, '') },
      '/steam-api': { target: API, changeOrigin: true, rewrite: p => p.replace(/^\/steam-api/, '') },
    },
  },
  build: { target: 'es2022', sourcemap: false },
});
