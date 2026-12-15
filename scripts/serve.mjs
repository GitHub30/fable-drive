// Serves dist/ the way GitHub Pages does (under /fable-drive/, compressed, short cache) for local checks.
//   node scripts/serve.mjs [port]
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const port = Number(process.argv[2] || process.env.PORT || 8080);
const base = (process.env.BASE_PATH || '/fable-drive/').replace(/\/*$/, '/');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.php': 'application/octet-stream', '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.icc': 'application/octet-stream', '.webp': 'image/webp',
};
const compressible = /^(text\/|application\/(json|manifest\+json|xml|octet-stream)|image\/svg)/;
const cache = new Map();

async function load(file, encoding, stamp) {
  const key = encoding + ':' + file + ':' + stamp;
  if (!cache.has(key)) {
    const raw = await readFile(file);
    cache.set(key, encoding === 'br' ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }) : encoding === 'gzip' ? gzipSync(raw) : raw);
  }
  return cache.get(key);
}

createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/' || url.pathname + '/' === base) {
    response.writeHead(302, { Location: base }).end();
    return;
  }
  let status = 200;
  let file = url.pathname.startsWith(base) ? resolve(dist, normalize(decodeURIComponent(url.pathname.slice(base.length)))) : null;
  if (file && file !== dist && !file.startsWith(dist + sep)) file = null;
  try {
    if (!file) throw new Error('outside');
    const info = await stat(file);
    if (info.isDirectory()) {
      if (!url.pathname.endsWith('/')) {
        response.writeHead(301, { Location: url.pathname + '/' + url.search }).end();
        return;
      }
      file = join(file, 'index.html');
      await stat(file);
    }
  } catch {
    status = 404;
    file = join(dist, '404.html');
  }
  const type = TYPES[extname(file)] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Cache-Control': 'max-age=600', 'Access-Control-Allow-Origin': '*', Vary: 'Accept-Encoding' };
  const accepts = String(request.headers['accept-encoding'] || '');
  const { size, mtimeMs } = await stat(file);
  if (compressible.test(type) && size < 8 * 1024 * 1024) {
    const encoding = /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : '';
    const body = await load(file, encoding, mtimeMs);
    if (encoding) headers['Content-Encoding'] = encoding;
    headers['Content-Length'] = body.length;
    response.writeHead(status, headers);
    response.end(request.method === 'HEAD' ? undefined : body);
    return;
  }
  headers['Content-Length'] = size;
  response.writeHead(status, headers);
  if (request.method === 'HEAD') response.end();
  else createReadStream(file).pipe(response);
}).listen(port, () => console.log(`http://localhost:${port}${base}`));
