import { ApiError, createClient } from './api.js';
import { kindOf } from './files.js';
import { baseName } from './paths.js';
import { proxyById } from './state.js';
import { createStore } from './store.js';
import { makeThumbnail } from './thumb.js';

// Upload queue. Big files go up in pieces ("Content-Range") so that PHP's upload limits never apply,
// and an interrupted upload continues where it stopped — even after the page was reloaded.
export const uploads = createStore({ tasks: [], open: false });

const CONCURRENCY = 3;
const MIN_CHUNK = 256 * 1024;
const MAX_CHUNK = 16 * 1024 * 1024;
const DEFAULT_CHUNK = 4 * 1024 * 1024;
const chunkSizes = new Map();   // proxy id -> piece size that the server accepted
const controls = new Map();     // task id -> { xhr, state: '' | 'paused' | 'canceled' }
const hooks = { done: () => {}, idle: () => {}, canStoreThumbs: () => false, message: (code) => code };
let running = 0;
let nextId = 0;

export const setUploadHooks = (h) => Object.assign(hooks, h);

const patch = (id, change) => uploads.set((s) => ({ tasks: s.tasks.map((task) => (task.id === id ? { ...task, ...change } : task)) }));
const find = (id) => uploads.get().tasks.find((task) => task.id === id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** files: [{ file, path, conflict }] */
export function enqueue(proxyId, files) {
  const tasks = files.map(({ file, path, conflict }) => ({
    id: ++nextId, proxyId, path, name: baseName(path), file, size: file.size, loaded: 0,
    status: 'queued', error: '', conflict: conflict || 'replace', entry: null,
  }));
  uploads.set((s) => ({ tasks: [...s.tasks, ...tasks], open: true }));
  pump();
}

function pump() {
  while (running < CONCURRENCY) {
    const task = uploads.get().tasks.find((x) => x.status === 'queued');
    if (!task) break;
    running++;
    run(task).finally(() => {
      running--;
      pump();
      if (!running && !uploads.get().tasks.some((x) => x.status === 'queued')) hooks.idle();
    });
  }
}

function send(url, body, headers, onProgress, control) {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    xhr.upload.onprogress = (event) => onProgress(event.loaded);
    xhr.onload = () => {
      let json = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        json = null;
      }
      resolve({ status: xhr.status, json });
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => resolve({ status: 0, json: null });
    control.xhr = xhr;
    xhr.send(body);
  });
}

async function transfer(task, control) {
  const { file } = task;
  const size = file.size;
  const uploadId = `${file.name}:${size}:${file.lastModified}`;
  let offset = -1;   // unknown: ask the server
  let failures = 0;
  for (;;) {
    const proxy = proxyById(task.proxyId);
    if (!proxy) throw new ApiError('proxy_removed', 'The proxy was removed');
    const client = createClient(proxy);
    const chunk = chunkSizes.get(proxy.id) || Math.max(MIN_CHUNK, Math.min(proxy.maxChunk || DEFAULT_CHUNK, MAX_CHUNK));
    const headers = { ...client.auth, 'Content-Type': 'application/octet-stream' };
    const params = { action: 'upload', conflict: task.conflict };
    try {
      let result;
      if (size <= chunk) {
        result = await send(client.url(task.path, params), file, headers, (n) => patch(task.id, { loaded: Math.min(n, size) }), control);
      } else {
        if (offset < 0) offset = Math.min(size, (await client.offset(task.path, size, uploadId)).offset || 0);
        const start = offset;
        const end = Math.min(start + chunk, size);
        patch(task.id, { loaded: start });
        result = await send(
          client.url(task.path, { ...params, id: uploadId }), file.slice(start, end),
          { ...headers, 'Content-Range': `bytes ${start}-${end - 1}/${size}` },
          (n) => patch(task.id, { loaded: Math.min(start + n, size) }), control,
        );
      }
      if (control.state) throw new ApiError('aborted', 'Aborted');
      const { status, json } = result;
      const code = json?.error?.code;
      if (status === 201 && json) return json;
      if (status === 202 && json) {
        offset = json.offset;
        failures = 0;
      } else if (status === 409 && code === 'offset_mismatch') {
        offset = json.error.offset;
      } else if (status === 413) {
        const smaller = Math.max(MIN_CHUNK, Math.floor(Math.min(chunk, size) / 2));
        if (smaller >= Math.min(chunk, size)) throw new ApiError('too_large', json?.error?.message, 413);
        chunkSizes.set(proxy.id, smaller);
        offset = -1;
      } else if (status === 0 || status === 502 || status === 503 || status === 504) {
        throw new ApiError('network', 'Connection lost');
      } else {
        throw new ApiError(code || (status === 401 ? 'unauthorized' : 'bad_response'), json?.error?.message || `HTTP ${status}`, status);
      }
    } catch (error) {
      if (control.state || error.code === 'aborted') throw error;
      if (!['network', 'timeout'].includes(error.code) || ++failures > 6) throw error;
      await sleep(Math.min(30000, 1000 * 2 ** (failures - 1)));
      if (control.state) throw new ApiError('aborted', 'Aborted');
      offset = -1;
    }
  }
}

async function run(task) {
  const control = { xhr: null, state: '' };
  controls.set(task.id, control);
  patch(task.id, { status: 'uploading', error: '' });
  try {
    const entry = await transfer(task, control);
    patch(task.id, { status: 'done', loaded: task.size, entry });
    hooks.done(task, entry);
    posterFor(task, entry);
  } catch (error) {
    if (control.state === 'canceled') uploads.set((s) => ({ tasks: s.tasks.filter((x) => x.id !== task.id) }));
    else if (control.state === 'paused') patch(task.id, { status: 'paused' });
    else patch(task.id, { status: 'error', error: hooks.message(error) });
  } finally {
    controls.delete(task.id);
  }
}

/** The server could not make a thumbnail (for example no ffmpeg): send one made by the browser. */
async function posterFor(task, entry) {
  const kind = kindOf(entry);
  if (entry.thumb !== false || !['image', 'video'].includes(kind) || !hooks.canStoreThumbs()) return;
  const blob = await makeThumbnail(task.file, kind);
  const proxy = proxyById(task.proxyId);
  if (!blob || !proxy) return;
  try {
    await createClient(proxy).putThumb(entry.path, blob);
    hooks.done(task, entry);
  } catch {
    /* a missing thumbnail is not worth an error message */
  }
}

function stop(id, state) {
  const task = find(id);
  const control = controls.get(id);
  if (!task) return;
  if (control) {
    control.state = state;
    control.xhr?.abort();
  } else if (state === 'canceled') {
    uploads.set((s) => ({ tasks: s.tasks.filter((x) => x.id !== id) }));
  } else if (task.status === 'queued') {
    patch(id, { status: 'paused' });
  }
}

export const pauseUpload = (id) => stop(id, 'paused');
export const cancelUpload = (id) => stop(id, 'canceled');

export function resumeUpload(id) {
  const task = find(id);
  if (task && (task.status === 'paused' || task.status === 'error')) {
    patch(id, { status: 'queued', error: '' });
    pump();
  }
}

export const clearFinished = () => uploads.set((s) => ({ tasks: s.tasks.filter((task) => task.status !== 'done') }));
export const hasActiveUploads = () => uploads.get().tasks.some((task) => task.status === 'uploading' || task.status === 'queued');

/** Files (and folders, walked recursively) of a drop. Returns { files: [{ file, rel }], dirs: [relative empty folders] }. */
export async function readDrop(dataTransfer) {
  const roots = [...dataTransfer.items].filter((item) => item.kind === 'file').map((item) => item.webkitGetAsEntry?.() || item.getAsFile());
  const files = [];
  const dirs = [];
  const walk = async (entry, prefix) => {
    if (!entry) return;
    if (entry instanceof File) {
      files.push({ file: entry, rel: entry.name });
    } else if (entry.isFile) {
      const file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
      if (file) files.push({ file, rel: prefix + entry.name });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let count = 0;
      for (;;) {
        const batch = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
        if (!batch.length) break;
        count += batch.length;
        for (const child of batch) await walk(child, prefix + entry.name + '/');
      }
      if (!count) dirs.push(prefix + entry.name);
    }
  };
  for (const root of roots) await walk(root, '');
  return { files, dirs };
}

/** Files chosen with <input type="file"> (webkitRelativePath is set for folder uploads). */
export const readInput = (input) => [...input.files].map((file) => ({ file, rel: file.webkitRelativePath || file.name }));
