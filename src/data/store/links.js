/* Where Piston sends the person for everything Steam documents no data for: Steam's own store pages, opened in the
 * browser, and Valve's documented steam:// store link. App ids are integers or the call throws, so a link can never be
 * built from text. The same hosts are the only ones the window may open (capabilities/default.json). */
const STORE = 'https://store.steampowered.com';
const id = n => { const v = Number(n); if (!Number.isInteger(v) || v <= 0) throw new Error('not an app id'); return v; };

export const LINKS = {
  home: `${STORE}/`,
  specials: `${STORE}/specials`,
  topSellers: `${STORE}/charts/topsellers/`,
  newReleases: `${STORE}/explore/new/`,
  upcoming: `${STORE}/explore/upcoming/`,
  wishlist: `${STORE}/wishlist/`,
  cart: `${STORE}/cart/`,
  search: q => `${STORE}/search/?term=${encodeURIComponent(String(q).slice(0, 80))}`,
  app: n => `${STORE}/app/${id(n)}`,
  /* Valve's browser protocol: "Opens up the store for an app" in the Steam client */
  client: n => `steam://store/${id(n)}`,
  hub: n => `https://steamcommunity.com/app/${id(n)}`,
  mostPlayed: `${STORE}/charts/mostplayed`,
  /* a tag or genre page by its name; only names on the GENRES list below are accepted, so no text from the UI is ever pasted into a URL */
  tag: name => { if (!GENRES.includes(name)) throw new Error('not a known tag'); return `${STORE}/tags/en/${encodeURIComponent(name)}/`; },
};

/* The tag and genre pages Piston links to. Each one was opened on store.steampowered.com when this list was written;
 * Steam redirects /tags/en/<name>/ to its category or genre page where it has one. A link, not data: Piston shows no
 * tag counts or game lists of its own. */
export const GENRES = [
  'Action', 'Adventure', 'RPG', 'Strategy', 'Simulation', 'Indie', 'Casual', 'Sports', 'Racing', 'Horror', 'Puzzle',
  'Shooter', 'Platformer', 'Fighting', 'Survival', 'Open World', 'Story Rich', 'Visual Novel', 'Roguelike', 'Metroidvania',
  'Souls-like', 'Sandbox', 'City Builder', 'Farming Sim', 'Card Game', 'Cozy', 'Anime', 'Singleplayer', 'Multiplayer',
  'Co-op', 'Free to Play', 'Early Access',
];

/* What a pasted Steam link or a bare number means: an app id, or 0. Accepts the store, community and steam:// forms. */
export function appIdFromText(text) {
  const t = String(text || '').trim();
  const m = /^(\d{1,9})$/.exec(t) || /^(?:https?:\/\/)?(?:store\.steampowered\.com|steamcommunity\.com)\/app\/(\d{1,9})(?:[/?#]|$)/i.exec(t) || /^steam:\/\/(?:store|nav\/games\/details|rungameid)\/(\d{1,9})$/i.exec(t);
  return m ? +m[1] : 0;
}
