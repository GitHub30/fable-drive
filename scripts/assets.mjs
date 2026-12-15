// Draws the icons and the social image into public/ with headless Chromium. Run once after changing the artwork:
//   node scripts/assets.mjs
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Playwright is a tool of the machine, not a dependency of the project: `require` also finds a global installation.
const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public');
const FOLDER = 'M11 17.5a3.5 3.5 0 0 1 3.5-3.5h6.1a3.5 3.5 0 0 1 2.6 1.2l1.5 1.6h8.8a3.5 3.5 0 0 1 3.5 3.5v10.2a3.5 3.5 0 0 1-3.5 3.5h-19a3.5 3.5 0 0 1-3.5-3.5z';
const gradient = '<defs><linearGradient id="g" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse"><stop stop-color="#6366f1"/><stop offset="1" stop-color="#c026d3"/></linearGradient></defs>';
/** `radius` of the tile and `scale` of the folder inside it (maskable icons keep the folder in the safe zone). */
const logo = (radius, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="100%" height="100%">${gradient}
  <rect width="48" height="48" rx="${radius}" fill="url(#g)"/><path transform="translate(24 24) scale(${scale}) translate(-24 -24.5)" d="${FOLDER}" fill="#fff"/></svg>`;

const browser = await chromium.launch();
const shot = async (file, width, height, html, transparent = false) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><html><body style="margin:0;width:${width}px;height:${height}px;overflow:hidden">${html}</body></html>`);
  await page.screenshot({ path: join(out, file), omitBackground: transparent });
  await page.close();
  console.log('wrote', file);
};

await mkdir(join(out, 'icons'), { recursive: true });
await shot('icons/icon-192.png', 192, 192, logo(11), true);
await shot('icons/icon-512.png', 512, 512, logo(11), true);
await shot('icons/favicon-48.png', 48, 48, logo(11), true);
await shot('icons/maskable-192.png', 192, 192, logo(0, 0.72));
await shot('icons/maskable-512.png', 512, 512, logo(0, 0.72));
await shot('icons/apple-touch-icon.png', 180, 180, logo(0, 0.86));

const tile = (color, label) => `<div style="flex:1;height:150px;border-radius:18px;background:#fff;border:1px solid #e1e5ee;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px">
  <div style="width:56px;height:56px;border-radius:14px;background:${color}"></div><div style="width:90px;height:10px;border-radius:5px;background:#e3e7f0"></div><div style="font:600 15px system-ui;color:#565c6c">${label}</div></div>`;
await shot('og.png', 1200, 630, `
<div style="width:1200px;height:630px;background:linear-gradient(135deg,#eef0ff 0%,#f7ecfb 100%);font-family:system-ui,'Segoe UI',Roboto,sans-serif;display:flex;align-items:center;padding:0 72px;box-sizing:border-box;gap:56px">
  <div style="flex:1.15;display:flex;flex-direction:column;gap:26px">
    <div style="display:flex;align-items:center;gap:18px"><div style="width:76px;height:76px">${logo(11)}</div><div style="font-size:46px;font-weight:800;color:#1b1d24;letter-spacing:-1px">Fable Drive</div></div>
    <div style="font-size:60px;line-height:1.1;font-weight:800;color:#1b1d24;letter-spacing:-2px">Your own cloud drive, on your own server</div>
    <div style="font-size:26px;line-height:1.4;color:#4a4f5e">Upload one PHP file. Browse, preview, edit and share from any browser.</div>
    <div style="display:flex;gap:12px">${['Open source', 'Self-hosted', 'PWA'].map((text) => `<div style="padding:8px 18px;border-radius:999px;background:#4f46e5;color:#fff;font-size:20px;font-weight:700">${text}</div>`).join('')}</div>
  </div>
  <div style="flex:.85;background:#f3f5fb;border-radius:28px;padding:22px;box-shadow:0 30px 70px #10131c33;display:flex;flex-direction:column;gap:16px">
    <div style="height:38px;border-radius:19px;background:#fff;border:1px solid #e1e5ee"></div>
    <div style="display:flex;gap:16px">${tile('#f58bbd', 'photo.jpg')}${tile('#fb8a8a', 'movie.mp4')}</div>
    <div style="display:flex;gap:16px">${tile('#7db1fb', 'notes.md')}${tile('#b39bfb', 'song.mp3')}</div>
  </div>
</div>`);
await browser.close();
