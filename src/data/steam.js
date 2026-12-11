/* Names the views already import, kept as one thin layer over the live store source (data/store/source.js) so the
 * library, downloads and store views all read Steam data from the same place. */
import { store } from './store/source.js';

export { ASSET } from './store/strict.js';
export const getApp = id => store.getApp(id);
export const loadApp = id => store.loadApp(id);
export const loadApps = ids => store.loadApps(ids);
export const appFailed = id => store.appFailed(id);
export const getNews = id => store.getNews(id);
export const loadNews = (id, count) => store.loadNews(id, count);
export const newsFailed = id => store.newsFailed(id);
export const retry = () => store.retry();
export const resetNews = () => store.resetNews();
export const getReviews = id => store.getReviews(id);
export const loadReviews = id => store.loadReviews(id);
export const reviewsFailed = id => store.reviewsFailed(id);
export const getPlayers = id => store.getPlayers(id);
export const loadPlayers = id => store.loadPlayers(id);
