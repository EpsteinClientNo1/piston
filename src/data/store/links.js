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
};
