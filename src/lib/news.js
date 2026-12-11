/* Picks which news items to show. Steam's GetNewsForApp has no language parameter, so it returns every item the app's
 * feeds hold, in whatever language each feed was written. We choose by script: Latin text always passes (English is the
 * fallback), and other scripts only pass when one of the person's own languages is written in them. Latin-script
 * languages other than English cannot be told apart this way, so they still show. */

const SCRIPTS = { Latin: /\p{Script=Latin}/gu, Cyrillic: /\p{Script=Cyrillic}/gu, Han: /\p{Script=Han}/gu, Kana: /[\p{Script=Hiragana}\p{Script=Katakana}]/gu, Hangul: /\p{Script=Hangul}/gu, Arabic: /\p{Script=Arabic}/gu, Hebrew: /\p{Script=Hebrew}/gu, Thai: /\p{Script=Thai}/gu, Greek: /\p{Script=Greek}/gu, Devanagari: /\p{Script=Devanagari}/gu };

/* the scripts a language is written in; any language not listed is treated as Latin */
const LANG_SCRIPTS = {
  ru: ['Cyrillic'], uk: ['Cyrillic'], be: ['Cyrillic'], bg: ['Cyrillic'], sr: ['Cyrillic'], mk: ['Cyrillic'], kk: ['Cyrillic'],
  zh: ['Han'], ja: ['Han', 'Kana'], ko: ['Hangul'], ar: ['Arabic'], fa: ['Arabic'], ur: ['Arabic'], he: ['Hebrew'], th: ['Thai'], el: ['Greek'], hi: ['Devanagari'],
};

export const OFFICIAL_FEED = 'steam_community_announcements';

/* The languages the person picked on the settings page, or null to follow the system's language list. */
let chosen = null;
export const setChosenLanguages = list => { chosen = Array.isArray(list) ? list.filter(x => typeof x === 'string') : null; };
export const chosenLanguages = () => chosen;
/* what the settings page offers: language code, name. Only languages written in a script other than Latin matter here,
 * because Latin text always shows. */
export const NEWS_LANGUAGES = [['ru', 'Russian'], ['uk', 'Ukrainian'], ['bg', 'Bulgarian'], ['sr', 'Serbian'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'], ['ar', 'Arabic'], ['fa', 'Persian'], ['he', 'Hebrew'], ['th', 'Thai'], ['el', 'Greek'], ['hi', 'Hindi']];

export function userLanguages() {
  const n = typeof navigator === 'undefined' ? {} : navigator;
  const l = n.languages && n.languages.length ? n.languages : [n.language || 'en'];
  return l.map(x => String(x).toLowerCase().split('-')[0]).filter(Boolean);
}

/* the script that holds most of the letters in a text, or null when it has none */
export function dominantScript(text) {
  let best = null, top = 0;
  for (const [name, re] of Object.entries(SCRIPTS)) {
    const n = (String(text || '').match(re) || []).length;
    if (n > top) { best = name; top = n; }
  }
  return best;
}

export function allowedScripts(langs = chosen || userLanguages()) {
  const s = new Set(['Latin']);
  for (const l of langs) for (const x of LANG_SCRIPTS[l] || []) s.add(x);
  return s;
}

/* Keep items in a script the person reads, fill with Steam's own announcements before other feeds, newest first.
 * Items are normalised news ({ title, text, date, feed }). */
export function pickNews(items, count, langs = chosen || userLanguages()) {
  const ok = allowedScripts(langs);
  const readable = items.filter(i => { const s = dominantScript(i.title + ' ' + i.text); return !s || ok.has(s); });
  const byDate = (a, b) => b.date - a.date;
  const official = readable.filter(i => i.feed === OFFICIAL_FEED).sort(byDate);
  const rest = readable.filter(i => i.feed !== OFFICIAL_FEED).sort(byDate);
  return official.concat(rest).slice(0, count).sort(byDate);
}
