/* Deterministic fixtures for the performance harness (scripts/perf.mjs).
 *
 * Nothing here is real account data and nothing talks to Steam. The owned-games list is generated from a fixed seed in
 * the shape Rust's steam_owned_games command returns (Steam's GetOwnedGames fields), so every run, on every machine,
 * renders the same library.
 */

/* mulberry32: a tiny seeded PRNG, so the library is identical on every run */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const A = ['Crimson', 'Silent', 'Neon', 'Hollow', 'Iron', 'Lost', 'Midnight', 'Rogue', 'Solar', 'Frozen', 'Broken', 'Golden', 'Wild', 'Dark', 'Last', 'Tiny', 'Endless', 'Rusty', 'Ancient', 'Electric'];
const B = ['Kingdom', 'Odyssey', 'Frontier', 'Harbor', 'Legacy', 'Protocol', 'Garden', 'Circuit', 'Voyage', 'Citadel', 'Rally', 'Tactics', 'Colony', 'Dungeon', 'Signal', 'Horizon', 'Forge', 'Orchard', 'Arena', 'Expedition'];
const C = ['', '', '', ' II', ' III', ': Remastered', ': Definitive Edition', ' Zero', ' Online', ' Deluxe'];

/* n owned games in Steam's GetOwnedGames shape. Roughly a third were never played, some were played in the last two weeks. */
export function ownedGames(n, seed = 2024) {
  const r = rng(seed), now = 1796000000, out = [];
  for (let i = 0; i < n; i++) {
    const name = `${A[Math.floor(r() * A.length)]} ${B[Math.floor(r() * B.length)]}${C[Math.floor(r() * C.length)]} ${i + 1}`;
    const played = r() > 0.34, minutes = played ? Math.floor(r() ** 3 * 40000) + 1 : 0;
    out.push({
      appid: 100000 + i * 10, name, playtime_forever: minutes,
      rtime_last_played: minutes ? now - Math.floor(r() * 800 * 86400) : 0,
      ...(minutes && r() > 0.9 ? { playtime_2weeks: Math.floor(r() * 600) + 1 } : {}),
      img_icon_url: Array.from({ length: 40 }, () => '0123456789abcdef'[Math.floor(r() * 16)]).join(''),
    });
  }
  return out;
}

/* a 1x1 pixel SVG for every Steam image request, so rendering never waits on a network that is not there */
export const ART_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#26334d"/></svg>';
