import { hmacSha256Hex } from './hmac.js';
import { encodePath, normPath } from './paths.js';

export class ApiError extends Error {
  constructor(code, message, status = 0, data = {}) {
    super(message || code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.data = data;
  }
}

const SIGN_WINDOW = 12 * 3600;
const signatures = new Map();

/** Talks to one proxy. `proxy` = { url, token, pathInfo, skew } */
export function createClient(proxy) {
  const auth = proxy.token ? { Authorization: `Bearer ${proxy.token}`, 'X-Authorization': `Bearer ${proxy.token}` } : {};

  /** URL of a path: "index.php/a/b" when the server supports PATH_INFO, "index.php?path=/a/b" otherwise. */
  function url(path, params = {}, dir = false) {
    const p = normPath(path) + (dir && normPath(path) !== '/' ? '/' : '');
    const query = new URLSearchParams();
    let out = proxy.url;
    if (proxy.pathInfo) out += '/' + encodePath(p) + (p.length > 1 && p.endsWith('/') ? '/' : '');
    else query.set('path', p);
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) value.forEach((v) => query.append(key + '[]', v));
      else if (value !== undefined && value !== null && value !== '') query.set(key, value);
    }
    const search = query.toString().replace(/%2F/g, '/');
    return search ? `${out}?${search}` : out;
  }

  /**
   * URL usable without headers (<img>, <video>, downloads, sharing). With a token the link is signed
   * and expires; `ttl` (seconds) gives an exact lifetime, otherwise it lasts 12–24 hours and stays
   * identical during that time so that caches keep working.
   */
  function fileUrl(path, { action = '', items, ttl, params = {} } = {}) {
    const p = normPath(path);
    const all = { ...params, action, items };
    if (proxy.token) {
      const now = Math.floor(Date.now() / 1000) + (proxy.skew || 0);
      const expires = ttl ? now + ttl : (Math.ceil(now / SIGN_WINDOW) + 1) * SIGN_WINDOW;
      const message = [p, action, expires, ...(items || [])].join('\n');
      const cacheKey = proxy.token + '\n' + message;
      let signature = signatures.get(cacheKey);
      if (!signature) {
        if (signatures.size > 5000) signatures.clear();
        signature = hmacSha256Hex(proxy.token, message);
        signatures.set(cacheKey, signature);
      }
      Object.assign(all, { expires, signature });
    }
    return url(p, all);
  }

  /** Address of the file itself on the web server, without the proxy in between: fast, and seekable everywhere. */
  const directUrl = (path) => proxy.url.replace(/[^/]*$/, '') + encodePath(normPath(path));

  async function request(method, path, { params, body, headers, signal, dir, timeout = 30000, raw } = {}) {
    const controller = new AbortController();
    const timer = timeout ? setTimeout(() => controller.abort(), timeout) : 0;
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort);
    let response;
    try {
      response = await fetch(url(path, params, dir), {
        method,
        body,
        headers: { Accept: 'application/json', ...auth, ...headers },
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',   // a redirect would carry the token to wherever it points
        referrerPolicy: 'no-referrer',
      });
    } catch (error) {
      if (signal?.aborted) throw new ApiError('aborted', 'Aborted');
      throw new ApiError(controller.signal.aborted ? 'timeout' : 'network', String(error?.message || error));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    if (raw && response.ok) return response;
    let data = null;
    try {
      data = JSON.parse(await response.text());
    } catch {
      data = null;
    }
    if (!response.ok || data === null || typeof data !== 'object') {
      const error = data?.error || {};
      const code = error.code || (response.status === 401 ? 'unauthorized' : response.status === 404 ? 'not_found' : 'bad_response');
      throw new ApiError(code, error.message || `HTTP ${response.status}`, response.status, error);
    }
    return data;
  }

  const post = (path, params, { items, ...options } = {}) =>
    request('POST', path, {
      params,
      ...(items ? { body: JSON.stringify({ items }), headers: { 'Content-Type': 'application/json' } } : {}),
      ...options,
    });

  return {
    proxy,
    auth,
    url,
    fileUrl,
    directUrl,
    request,
    info: (options) => request('GET', '/', { params: { action: 'info' }, ...options }),
    list: (path, options) => request('GET', path, { dir: true, ...options }),
    search: (path, q, options) => request('GET', path, { dir: true, params: { action: 'search', q }, ...options }),
    offset: (path, size, id) => request('GET', path, { params: { action: 'offset', size, id } }),
    mkdir: (path) => post(path, { action: 'mkdir' }),
    createFile: (path) => post(path, { action: 'upload', conflict: 'fail' }),
    remove: (dir, names) => post(dir, { action: 'delete' }, { items: names, timeout: 0 }),
    rename: (path, to) => post(path, { action: 'rename', to }),
    move: (dir, names, to) => post(dir, { action: 'move', to }, { items: names, timeout: 0 }),
    zip: (dir, names) => post(dir, { action: 'zip' }, { items: names, timeout: 0 }),
    unzip: (path, encoding) => post(path, { action: 'unzip', encoding }, { timeout: 0 }),
    read: (path, options) => request('GET', path, { raw: true, timeout: 0, ...options }),
    putThumb: (path, blob) =>
      request('POST', path, { params: { action: 'thumb' }, body: blob, headers: { 'Content-Type': 'application/octet-stream' }, timeout: 60000 }),
  };
}

/** Clean up what a person typed or what arrived in "?proxy=". Returns '' when it is not an http(s) URL. */
export function normalizeProxyUrl(input) {
  let text = String(input || '').trim();
  if (!text) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = 'https://' + text;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return '';
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return '';
  return parsed.origin + parsed.pathname;
}

const isLocal = (host) => /^(localhost|127(\.\d+){3}|\[::1\])$/i.test(host) || host.endsWith('.localhost');

/**
 * Find out how to talk to a proxy: the script URL, whether PATH_INFO works, clock difference, limits.
 * Throws ApiError ('mixed_content', 'unauthorized', 'network', 'not_a_proxy', ...).
 */
export async function probeProxy(rawUrl, token = '') {
  let url = normalizeProxyUrl(rawUrl);
  if (!url) throw new ApiError('invalid_url', 'Invalid URL');
  const parsed = new URL(url);
  if (globalThis.location?.protocol === 'https:' && parsed.protocol === 'http:' && !isLocal(parsed.hostname)) {
    throw new ApiError('mixed_content', 'An https page cannot reach an http proxy');
  }
  const ask = async (candidate, pathInfo = false, path = '/') => {
    const info = await createClient({ url: candidate, token, pathInfo }).request('GET', path, { params: { action: 'info' }, dir: true, timeout: 15000 });
    if (info?.name !== 'Fable Drive Proxy') throw new ApiError('not_a_proxy', 'Not a Fable Drive proxy');
    return info;
  };
  let info;
  try {
    info = await ask(url);
  } catch (error) {
    if (error.code === 'bad_response' || error.code === 'not_found') throw new ApiError('not_a_proxy', error.message, error.status);
    throw error;
  }
  // "https://host/drive/" works through the directory index; prefer the explicit script URL.
  if (info.script && !decodeURIComponent(parsed.pathname).endsWith('/' + info.script)) {
    const candidate = url.replace(/\/?$/, '/') + encodeURIComponent(info.script);
    try {
      info = await ask(candidate);
      url = candidate;
    } catch {
      /* keep the address as typed */
    }
  }
  let pathInfo = false;
  try {
    pathInfo = (await ask(url, true, '/a b')).path === '/a b';
  } catch {
    pathInfo = false;
  }
  return {
    url,
    pathInfo,
    auth: !!info.auth,
    maxChunk: info.max_chunk || 0,
    skew: Math.round((info.time || Date.now() / 1000) - Date.now() / 1000),
    info,
  };
}
