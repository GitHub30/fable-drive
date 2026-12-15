import { normalizeProxyUrl } from './api.js';
import { createStore, loadJSON, saveJSON } from './store.js';

const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

const savedSettings = loadJSON('fd:settings', {});
export const settings = createStore({
  lang: oneOf(savedSettings.lang, ['ja', 'en', 'zh', 'ko', 'vi'], null),
  theme: oneOf(savedSettings.theme, ['system', 'light', 'dark'], 'system'),
  view: oneOf(savedSettings.view, ['grid', 'list'], 'grid'),
  sort: oneOf(savedSettings.sort, ['name', 'mtime', 'size'], 'name'),
  desc: savedSettings.desc === true,
  welcomed: savedSettings.welcomed === true,
});
settings.subscribe(() => saveJSON('fd:settings', settings.get()));

// Proxies live in this browser only: [{ id, name, url, token, pathInfo, maxChunk, skew }]
function readProxies() {
  const saved = loadJSON('fd:proxies', {});
  const list = (Array.isArray(saved.list) ? saved.list : [])
    .filter((p) => p && typeof p.id === 'string' && typeof p.url === 'string' && normalizeProxyUrl(p.url) === p.url)
    .map((p) => ({ ...p, name: String(p.name || ''), token: typeof p.token === 'string' ? p.token : '' }));
  return { list, active: list.some((p) => p.id === saved.active) ? saved.active : (list[0]?.id ?? null) };
}

let adopting = false;
export const proxies = createStore(readProxies());
proxies.subscribe(() => adopting || saveJSON('fd:proxies', proxies.get()));

/** Another tab changed the proxies: take its list, keep showing our own proxy if it still exists. */
export function adoptStoredProxies() {
  const next = readProxies();
  const mine = proxies.get().active;
  adopting = true;
  proxies.set({ list: next.list, active: next.list.some((p) => p.id === mine) ? mine : next.active });
  adopting = false;
  return proxies.get().active !== mine;
}

export const activeProxy = () => {
  const { list: all, active } = proxies.get();
  return all.find((p) => p.id === active) || null;
};
export const proxyById = (id) => proxies.get().list.find((p) => p.id === id) || null;

export const emptyListing = { key: '', status: 'idle', entries: [], error: null, cached: false, busy: false };

export const app = createStore({
  route: { dir: '/', file: null },
  listing: emptyListing,
  filter: '',       // quick filter of the current folder
  search: null,     // { q, status: 'loading' | 'ready' | 'error', entries, error } — recursive search results
  selected: [],     // names selected in the current folder
  info: null,       // what the proxy told us about itself (disk space, features)
  online: true,
  dialogs: [],      // stack of { id, type, props, resolve }
  menu: null,       // { x, y, items, title }
  toasts: [],
  drawer: false,
  update: null,     // a newer service worker waiting to take over
  dropping: false,  // files are being dragged over the window
});
