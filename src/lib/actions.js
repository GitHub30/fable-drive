import { ApiError, createClient, normalizeProxyUrl, probeProxy } from './api.js';
import { forgetProxy, readListing, saveListing } from './cache.js';
import { copyText, kindOf } from './files.js';
import { HTML_LANG, LANGS, ZIP_ENCODING, currentLang, setLanguage, t } from './i18n.js';
import { baseName, hashFor, joinPath, normPath, parentOf, parseHash, splitExt } from './paths.js';
import { activeProxy, adoptStoredProxies, app, emptyListing, proxies, settings } from './state.js';
import { enqueue, hasActiveUploads, setUploadHooks } from './uploads.js';

// ── Toasts, dialogs, menus ───────────────────────────────────────────────────

let counter = 0;

export function toast(message, { type = 'info', action = null, duration = 4500 } = {}) {
  const id = ++counter;
  app.set((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, type, action }] }));
  if (duration) setTimeout(() => dismissToast(id), duration);
  return id;
}

export const dismissToast = (id) => app.set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));

export function errorText(error) {
  const key = 'err.' + (error?.code || 'unknown');
  const text = t(key);
  if (text !== key) return text;
  return error instanceof ApiError && error.message ? error.message : t('err.unknown');
}

export function toastError(error) {
  if (error?.code !== 'aborted') toast(errorText(error), { type: 'error', duration: 7000 });
}

/** Open a dialog; resolves with its result (undefined when dismissed). */
export function openDialog(type, props = {}) {
  return new Promise((resolve) => {
    const id = ++counter;
    app.set((s) => ({ dialogs: [...s.dialogs, { id, type, props, resolve }], menu: null }));
  });
}

export function closeDialog(id, result) {
  const dialog = app.get().dialogs.find((d) => d.id === id);
  if (!dialog) return;
  app.set((s) => ({ dialogs: s.dialogs.filter((d) => d.id !== id) }));
  dialog.resolve(result);
}

let menuOpenedAt = 0;
export const openMenu = (menu) => {
  menuOpenedAt = performance.now();
  app.set({ menu });
};
export const closeMenu = () => app.get().menu && app.set({ menu: null });
/** Scrolling the page closes the menu, except for the scroll that brought the pressed button into view. */
export const closeMenuOnScroll = () => performance.now() - menuOpenedAt > 300 && closeMenu();

// ── Settings ─────────────────────────────────────────────────────────────────

export function applyTheme(theme = settings.get().theme) {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.remove());
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = dark ? '#111318' : '#ffffff';
  document.head.append(meta);
}

export function setTheme(theme) {
  settings.set({ theme });
  applyTheme(theme);
}

export async function changeLanguage(lang) {
  await setLanguage(lang);
  settings.set({ lang });
  document.title = t('meta.title');
  // On a language page ("/ja/") keep the address in step with the choice.
  const path = location.pathname.replace(/\/(ja|en|zh|ko|vi)\/(index\.html)?$/, `/${lang}/`);
  if (path !== location.pathname && LANGS.includes(lang)) history.replaceState(history.state, '', path + location.search + location.hash);
}

// ── Proxies ──────────────────────────────────────────────────────────────────

let cachedClient = null;

/** API client of the active proxy (null when none is configured). */
export function client() {
  const proxy = activeProxy();
  if (!proxy) return null;
  if (!cachedClient || cachedClient.proxy !== proxy) cachedClient = createClient(proxy);
  return cachedClient;
}

export function proxyLabel(url) {
  try {
    const parsed = new URL(url);
    const dir = decodeURIComponent(parsed.pathname).replace(/\/[^/]*$/, '');
    return parsed.host + dir;
  } catch {
    return url;
  }
}

const newId = () => globalThis.crypto?.randomUUID?.() || 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2);

function showProxy(keepRoute = false) {
  if (!keepRoute && location.hash !== '#/' && location.hash !== '') history.replaceState(null, '', '#/');
  app.set({ route: parseHash(location.hash), listing: emptyListing, info: null, selected: [], search: null, filter: '', drawer: false });
  loadListing();
  refreshInfo();
}

export function addProxy({ url, token = '', name = '', ...extra }, keepRoute = false) {
  const proxy = { id: newId(), name: name.trim() || proxyLabel(url), url, token, ...extra };
  proxies.set((s) => ({ list: [...s.list, proxy], active: proxy.id }));
  showProxy(keepRoute);
  return proxy;
}

export function updateProxy(id, change) {
  proxies.set((s) => ({ list: s.list.map((p) => (p.id === id ? { ...p, ...change } : p)) }));
}

export function selectProxy(id, keepRoute = false) {
  if (proxies.get().active === id && !keepRoute) return;
  proxies.set({ active: id });
  showProxy(keepRoute);
}

export function removeProxy(id) {
  const wasActive = proxies.get().active === id;
  proxies.set((s) => {
    const list = s.list.filter((p) => p.id !== id);
    return { list, active: wasActive ? (list[0]?.id ?? null) : s.active };
  });
  forgetProxy(id);
  for (const key of [...memory.keys()]) if (key.startsWith(id + ':')) memory.delete(key);
  if (wasActive) showProxy();
}

/** Check a proxy address (and token) and store it. Throws ApiError when it cannot be reached. */
export async function connectProxy({ url, token = '', name = '', id = null }) {
  const found = await probeProxy(url, token.trim());
  const record = { url: found.url, token: token.trim(), pathInfo: found.pathInfo, maxChunk: found.maxChunk, skew: found.skew };
  const existing = proxies.get().list.find((p) => p.id === id || (!id && p.url === found.url));
  if (existing) {
    updateProxy(existing.id, { ...record, name: name.trim() || existing.name });
    selectProxy(existing.id, proxies.get().active === existing.id);
    if (proxies.get().active === existing.id) showProxy(true);
  } else {
    addProxy({ ...record, name });
  }
  app.set({ info: found.info });
  return found;
}

/** "?proxy=https://host/dir/index.php" — set by the proxy itself when it is opened in a browser. */
export async function adoptProxyParam() {
  const params = new URLSearchParams(location.search);
  const raw = params.get('proxy');
  if (raw === null) return;
  params.delete('proxy');
  const query = params.toString();
  history.replaceState(history.state, '', location.pathname + (query ? '?' + query : '') + location.hash);
  const url = normalizeProxyUrl(raw);
  if (!url) {
    toast(t('proxy.invalidLink'), { type: 'error' });
    return;
  }
  const { list } = proxies.get();
  const known = list.find((p) => p.url === url);
  if (known) {
    selectProxy(known.id, true);
    return;
  }
  // The first proxy is taken as is. A link must not silently replace a drive that is already set up.
  if (list.length) {
    const ok = await openDialog('confirm', {
      title: t('proxy.addTitle'), message: t('proxy.addConfirm'), detail: url, confirm: t('proxy.add'),
    });
    if (!ok) return;
  }
  addProxy({ url }, true);
  toast(t('proxy.added', { name: proxyLabel(url) }), { type: 'success' });
}

let askingToken = false;

async function askToken(proxy) {
  if (askingToken) return;
  askingToken = true;
  const token = await openDialog('token', { proxy });
  askingToken = false;
  if (typeof token !== 'string') return;
  updateProxy(proxy.id, { token: token.trim() });
  loadListing();
  refreshInfo();
}

/** Learn about the active proxy: disk space, features, and (once) how to address it. */
export async function refreshInfo() {
  const c = client();
  if (!c) return;
  const { proxy } = c;
  try {
    if (proxy.pathInfo === undefined) {
      const found = await probeProxy(proxy.url, proxy.token);
      updateProxy(proxy.id, { url: found.url, pathInfo: found.pathInfo, maxChunk: found.maxChunk, skew: found.skew });
      if (activeProxy()?.id === proxy.id) app.set({ info: found.info });
      return;
    }
    const info = await c.info();
    if (activeProxy()?.id !== proxy.id) return;
    app.set({ info });
    const skew = Math.round((info.time || Date.now() / 1000) - Date.now() / 1000);
    if (Math.abs(skew - (proxy.skew || 0)) > 60 || (info.max_chunk || 0) !== (proxy.maxChunk || 0)) {
      updateProxy(proxy.id, { skew, maxChunk: info.max_chunk || 0 });
    }
  } catch {
    /* the listing reports connection problems */
  }
}

// ── Navigation and listing ───────────────────────────────────────────────────

const memory = new Map();   // listings seen in this session: instant back/forward
let loadCount = 0;

let leaveGuard = null;

/** While set, leaving the open file first asks `guard()` (resolves true when it is fine to leave). */
export const setLeaveGuard = (guard) => { leaveGuard = guard; };

/** Ask the guard (if any) and drop it when the answer is yes. */
export async function mayLeave() {
  if (leaveGuard && !(await leaveGuard())) return false;
  leaveGuard = null;
  return true;
}

export function syncRoute() {
  const route = parseHash(location.hash);
  const previous = app.get().route;
  if (previous.dir === route.dir && previous.file === route.file) return;
  if (leaveGuard && previous.file) {
    // The address already changed (Back button, edited hash): return to the file, then ask.
    history.pushState({ viewer: true }, '', hashFor(previous.dir, previous.file));
    mayLeave().then((ok) => ok && history.back());
    return;
  }
  const dirChanged = previous.dir !== route.dir;
  for (const dialog of app.get().dialogs) closeDialog(dialog.id);   // a dialog belongs to the place it was opened in
  app.set({ route, menu: null, drawer: false, ...(dirChanged ? { selected: [], filter: '', search: null } : {}) });
  if (dirChanged) loadListing();
}

export function go(dir, file = null) {
  const hash = hashFor(dir, file);
  if (location.hash === hash) return;
  location.hash = hash;
}

/** Open a file in the viewer. The history entry is marked so that closing can simply go back. */
export function openFile(dir, name, replace = false) {
  const hash = hashFor(dir, name);
  if (replace) history.replaceState(history.state, '', hash);
  else history.pushState({ viewer: true }, '', hash);
  syncRoute();
}

export async function closeViewer() {
  if (!(await mayLeave())) return;
  if (history.state?.viewer) history.back();
  else {
    history.replaceState(null, '', hashFor(app.get().route.dir));
    syncRoute();
  }
}

export async function loadListing() {
  const c = client();
  if (!c) return;
  const { dir } = app.get().route;
  const key = c.proxy.id + ':' + dir;
  const mine = ++loadCount;
  const previous = app.get().listing;
  const known = previous.key === key && previous.status === 'ready' ? previous.entries : memory.get(key);
  app.set({
    listing: { key, status: known ? 'ready' : 'loading', entries: known || [], error: null, cached: previous.key === key && previous.cached, busy: true },
  });
  const show = (listing) => {
    if (mine !== loadCount) return;
    const names = new Set(listing.entries.map((e) => e.name));
    app.set((s) => ({ listing: { key, error: null, cached: false, busy: false, ...listing }, selected: s.selected.filter((n) => names.has(n)) }));
  };
  try {
    const data = await c.list(dir);
    const entries = Array.isArray(data.entries) ? data.entries.filter((e) => e && typeof e.name === 'string') : [];
    memory.set(key, entries);
    saveListing(key, entries);
    show({ status: 'ready', entries });
  } catch (error) {
    if (error.code === 'network' || error.code === 'timeout') {
      const saved = known ? { entries: known } : await readListing(key);
      if (saved) return show({ status: 'ready', entries: saved.entries, cached: true });
    }
    show({ status: 'error', entries: [], error });
    if (error.code === 'unauthorized' && mine === loadCount) askToken(c.proxy);
  }
}

export async function runSearch(query) {
  const c = client();
  const q = query.trim();
  if (!c || !q) return app.set({ search: null });
  const { dir } = app.get().route;
  app.set({ search: { q, status: 'loading', entries: [], error: null }, selected: [] });
  try {
    const data = await c.search(dir, q);
    if (app.get().search?.q === q) app.set({ search: { q, status: 'ready', entries: data.entries || [], error: null } });
  } catch (error) {
    if (app.get().search?.q === q) app.set({ search: { q, status: 'error', entries: [], error } });
  }
}

export const clearSearch = () => app.set({ search: null, filter: '' });

// ── Selection ────────────────────────────────────────────────────────────────

export function toggleSelected(name, on) {
  app.set((s) => {
    const has = s.selected.includes(name);
    const want = on ?? !has;
    return want === has ? {} : { selected: want ? [...s.selected, name] : s.selected.filter((n) => n !== name) };
  });
}

export const selectOnly = (names) => app.set({ selected: names });
export const clearSelection = () => app.get().selected.length && app.set({ selected: [] });

// ── File operations ──────────────────────────────────────────────────────────

const dirOf = (entry) => entry.dir ?? app.get().route.dir;
export const pathOf = (entry) => joinPath(dirOf(entry), entry.name);

async function attempt(work, success) {
  try {
    const result = await work();
    if (success) toast(typeof success === 'function' ? success(result) : success, { type: 'success' });
    return result ?? true;
  } catch (error) {
    toastError(error);
    if (error.code === 'unauthorized') askToken(activeProxy());
    return null;
  } finally {
    loadListing();
    if (app.get().search) runSearch(app.get().search.q);
  }
}

const NAME_RULE = /^(?! )[^\\/\u0000-\u001f\u007f]*[^\\/\u0000-\u001f\u007f. ]$/;

export function validateName(name, taken = []) {
  const value = name.trim();
  if (!value) return t('name.required');
  if (value === '.' || value === '..' || !NAME_RULE.test(value) || new TextEncoder().encode(value).length > 255) return t('name.invalid');
  if (taken.includes(value)) return t('name.taken');
  return '';
}

const takenNames = (except) => app.get().listing.entries.map((e) => e.name).filter((n) => n !== except);

export async function newFolder() {
  const c = client();
  const { dir } = app.get().route;
  const name = await openDialog('prompt', {
    title: t('action.newFolder'), label: t('name.folder'), value: t('name.newFolder'), confirm: t('action.create'),
    validate: (v) => validateName(v, takenNames()),
  });
  if (!name || !c) return;
  await attempt(() => c.mkdir(joinPath(dir, name)), t('done.created', { name }));
}

export async function newFile() {
  const c = client();
  const { dir } = app.get().route;
  const name = await openDialog('prompt', {
    title: t('action.newFile'), label: t('name.file'), value: t('name.newFile'), confirm: t('action.create'), selectStem: true,
    validate: (v) => validateName(v, takenNames()),
  });
  if (!name || !c) return;
  const created = await attempt(() => c.createFile(joinPath(dir, name)));
  if (created && app.get().route.dir === dir) openFile(dir, name);
}

export async function renameEntry(entry) {
  const c = client();
  const name = await openDialog('prompt', {
    title: t('action.rename'), label: t('name.new'), value: entry.name, confirm: t('action.rename'), selectStem: entry.type !== 'dir',
    validate: (v) => (v.trim() === entry.name ? '' : validateName(v, takenNames(entry.name))),
  });
  if (!name || name === entry.name || !c) return null;
  return (await attempt(() => c.rename(pathOf(entry), name), t('done.renamed', { name }))) ? name : null;
}

const summary = (entries) => (entries.length === 1 ? entries[0].name : t('count.items', { n: entries.length }));

export async function deleteEntries(entries) {
  const c = client();
  if (!entries.length || !c) return;
  const ok = await openDialog('confirm', {
    title: t('delete.title'), message: t(entries.length === 1 ? 'delete.one' : 'delete.many', { name: entries[0].name, n: entries.length }),
    detail: t('delete.warning'), confirm: t('action.delete'), danger: true,
  });
  if (!ok) return false;
  const dir = dirOf(entries[0]);
  const done = await attempt(() => c.remove(dir, entries.map((e) => e.name)), t('done.deleted', { name: summary(entries) }));
  if (done) refreshInfo();
  return !!done;
}

export async function moveEntries(entries, destination) {
  const c = client();
  if (!entries.length || !c) return false;
  const dir = dirOf(entries[0]);
  const blocked = entries.filter((e) => e.type === 'dir').map((e) => joinPath(dir, e.name));
  const to = destination ?? (await openDialog('move', { from: dir, blocked, count: entries.length }));
  if (typeof to !== 'string' || normPath(to) === dir) return false;
  if (blocked.some((b) => normPath(to) === b || normPath(to).startsWith(b + '/'))) {
    toast(t('err.invalid_destination'), { type: 'error' });
    return false;
  }
  return !!await attempt(() => c.move(dir, entries.map((e) => e.name), normPath(to)), t('done.moved', { name: summary(entries), to: baseName(to) || t('nav.root') }));
}

export async function zipEntries(entries) {
  const c = client();
  if (!entries.length || !c) return;
  const working = toast(t('busy.zip'), { duration: 0 });
  const done = await attempt(() => c.zip(dirOf(entries[0]), entries.map((e) => e.name)), (entry) => t('done.zipped', { name: entry.name }));
  dismissToast(working);
  if (done) refreshInfo();
}

export async function unzipEntry(entry) {
  const c = client();
  if (!c) return;
  const working = toast(t('busy.unzip'), { duration: 0 });
  const done = await attempt(() => c.unzip(pathOf(entry), ZIP_ENCODING[currentLang()]),
    (result) => t(result.skipped_count ? 'done.unzippedSkipped' : 'done.unzipped', { name: result.name, n: result.skipped_count }));
  dismissToast(working);
  if (done) refreshInfo();
}

/** Link to a file (its own address on the web server) or to a folder (the proxy, which opens the app). */
export function linkFor(entry) {
  const c = client();
  if (!c) return '';
  const path = pathOf(entry);
  return entry.type === 'dir' ? c.url(path, {}, true) : c.directUrl(path);
}

export async function copyLink(entry) {
  const ok = await copyText(linkFor(entry));
  toast(ok ? t('done.link') : t('err.clipboard'), { type: ok ? 'success' : 'error' });
}

const DIRECT_SAVE_LIMIT = 64 * 1024 * 1024;

function startDownload(url, name = '', tab = false) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  if (tab) a.target = '_blank';
  a.rel = 'noopener';
  a.referrerPolicy = 'no-referrer';
  document.body.append(a);
  a.click();
  a.remove();
}

export async function downloadEntries(entries) {
  const c = client();
  if (!entries.length || !c) return;
  const dir = dirOf(entries[0]);
  if (entries.length === 1 && entries[0].type !== 'dir') {
    // Straight from the web server, not through PHP. Another origin cannot be told to "save" a file, so smaller
    // files are fetched and saved from here; large ones open in a new tab, where the browser's own download and
    // seeking (Range requests) work.
    const url = c.directUrl(pathOf(entries[0]));
    if (entries[0].size <= DIRECT_SAVE_LIMIT) {
      try {
        const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const blobUrl = URL.createObjectURL(await response.blob());
        startDownload(blobUrl, entries[0].name);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        return;
      } catch {
        /* no CORS headers on the server's own files: let the browser open the address */
      }
    }
    startDownload(url, entries[0].name, true);
    return;
  }
  if (app.get().info && !app.get().info.zip) return toast(t('err.not_supported'), { type: 'error' });
  toast(t('busy.download'));
  // In a new tab: should the server answer with an error, the app stays as it is.
  if (entries.length === 1) startDownload(c.fileUrl(pathOf(entries[0]), { action: 'download' }), '', true);
  else startDownload(c.fileUrl(dir, { action: 'download', items: entries.map((e) => e.name) }), '', true);
}

export const showDetails = (entry) => openDialog('details', { entry });

// ── Uploads ──────────────────────────────────────────────────────────────────

let refreshTimer = 0;

setUploadHooks({
  done(task) {
    const c = client();
    if (!c || c.proxy.id !== task.proxyId) return;
    const { dir } = app.get().route;
    if (!(task.path + '/').startsWith(dir === '/' ? '/' : dir + '/')) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(loadListing, 400);
  },
  idle: () => refreshInfo(),
  canStoreThumbs: () => !!app.get().info?.thumbs,
  message: (error) => errorText(error),
});

/** Upload [{ file, rel }] into a folder; `dirs` are empty folders to create as well. */
export async function uploadItems(items, dir = app.get().route.dir, dirs = []) {
  const c = client();
  if (!c || (!items.length && !dirs.length)) return;
  const { route, listing } = app.get();
  // Dropped on another folder, whose contents are not on screen: never replace anything there, keep both.
  let conflict = dir === route.dir ? 'replace' : 'rename';
  if (dir === route.dir && listing.status === 'ready') {
    const existing = new Set(listing.entries.map((e) => e.name));
    const clashes = [...new Set(items.map((item) => item.rel.split('/')[0]))].filter((name) => existing.has(name));
    if (clashes.length) {
      conflict = await openDialog('conflict', { names: clashes });
      if (!conflict) return;
    }
  }
  for (const rel of dirs) {
    try {
      await c.mkdir(joinPath(dir, rel));
    } catch {
      /* it exists already, or is not allowed: uploading the files will tell */
    }
  }
  if (dirs.length && !items.length) loadListing();
  enqueue(c.proxy.id, items.map((item) => ({ file: item.file, path: joinPath(dir, item.rel), conflict })));
}

// ── Start-up ─────────────────────────────────────────────────────────────────

export function initApp() {
  app.set({ route: parseHash(location.hash), online: navigator.onLine !== false });
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());
  addEventListener('hashchange', syncRoute);
  addEventListener('popstate', syncRoute);
  addEventListener('online', () => {
    app.set({ online: true });
    if (app.get().listing.cached || app.get().listing.status === 'error') loadListing();
  });
  addEventListener('offline', () => app.set({ online: false }));
  addEventListener('beforeunload', (event) => {
    if (hasActiveUploads()) event.preventDefault();
  });
  addEventListener('storage', (event) => {
    if (event.key === 'fd:proxies' && adoptStoredProxies()) showProxy();   // changed in another tab
  });
  document.documentElement.lang = HTML_LANG[currentLang()];
  adoptProxyParam();
  if (activeProxy()) {
    loadListing();
    refreshInfo();
  }
}

export { kindOf, parentOf, splitExt };
