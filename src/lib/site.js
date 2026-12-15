// Where the app itself is hosted (the directory that contains index.html, sw.js and the proxy download).
export const SITE = globalThis.__FD_SITE__ || new URL('../', import.meta.url).href;
export const PROXY_FILE = 'index.php';
export const PROXY_DOWNLOAD = SITE + PROXY_FILE;
export const REPO = 'https://github.com/GitHub30/fable-drive';
export const APP_NAME = 'Fable Drive';
