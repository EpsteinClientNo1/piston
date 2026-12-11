/* Plus store data (experimental feature 'store-plus'): the store source that adds prices, featured rows, screenshots,
 * descriptions, tags and system requirements from Steam's undocumented store endpoints, by way of
 * src-tauri/src/experimental/store_plus.rs. Only data/store/source.js picks this source, and only while the person
 * has the feature switched on. Everything it adds is marked unofficial where it is drawn.
 *
 * It wraps the strict source: names, search, art, reviews, players and news still come from documented calls. What
 * plus adds is `getDetails` / `getFeatured`, and the caps flags that tell the views they may draw those sections. */
import { invoke } from '@tauri-apps/api/core';
import { bump } from '../version.js';
import { strict, loader } from '../store/strict.js';
import { normalizeDetails, normalizeFeatured } from './store-plus-parse.js';

const detailsL = loader(id => invoke('plus_app_details', { appid: id }), raw => {
  const d = normalizeDetails(raw);
  strict.learnName(d.app, d.name);
  return d;
});

let featured = null, featuredWait = null, featuredFail = false;
function loadFeatured() {
  if (featured) return Promise.resolve(featured);
  if (featuredFail) return Promise.reject(new Error('failed earlier'));
  if (!featuredWait) featuredWait = invoke('plus_featured').then(raw => {
    featured = normalizeFeatured(raw);
    for (const row of Object.values(featured)) for (const i of row) strict.learnName(i.app, i.name);
    bump();
    return featured;
  }).catch(e => { featuredFail = true; bump(); throw e; }).finally(() => { featuredWait = null; });
  return featuredWait;
}

export const plus = {
  ...strict,
  id: 'plus',
  caps: { catalogue: true, shelves: true, prices: true, media: true, description: true },
  getDetails: id => detailsL.get(id), loadDetails: id => detailsL.load(id), detailsFailed: id => detailsL.failed(id),
  getFeatured: () => featured, loadFeatured, featuredFailed: () => featuredFail,
  retry() { strict.retry(); detailsL.reset(); featuredFail = false; },
};
