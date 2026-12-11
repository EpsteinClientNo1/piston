/* The person's own collections, kept on this device (localStorage). The rules live in lib/collections.js. Collections
 * belong to the signed-in account, or to the starter library when signed out. */
import * as C from '../lib/collections.js';
import { acct, signedIn } from './account.js';

const KEY = 'piston.collections.v1';
let data = (() => { try { return C.parse(localStorage.getItem(KEY)); } catch { return C.empty(); } })();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage unavailable: they last until the app closes */ } };
const owner = () => (signedIn() && acct.profile ? acct.profile.steamid : 'local');
const done = r => { if (r.ok) save(); return r; };

export const all = () => C.listOf(data, owner());
export const get = id => C.find(data, owner(), id);
export const withGame = app => all().filter(c => c.games.includes(+app));
export const problem = (name, exceptId) => C.nameProblem(data, owner(), name, exceptId);
export const create = name => done(C.create(data, owner(), name));
export const rename = (id, name) => done(C.rename(data, owner(), id, name));
export const remove = id => done(C.remove(data, owner(), id));
export const toggle = (id, app) => done(C.toggle(data, owner(), id, app));
export const SET_PREFIX = 'col:';
export const setId = id => SET_PREFIX + id;
/* the collection a library set id names, or null (for "all", "installed", and so on) */
export const fromSet = set => (typeof set === 'string' && set.startsWith(SET_PREFIX) ? get(set.slice(SET_PREFIX.length)) : null);
