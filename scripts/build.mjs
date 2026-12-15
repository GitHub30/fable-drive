// Builds the static app into dist/: bundles, pre-rendered pages per language, service worker, SEO files, the proxy download.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, transform } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const tmp = join(root, 'node_modules', '.cache', 'fable-drive');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

const SITE = (process.env.SITE_URL || 'https://github30.github.io/fable-drive/').replace(/\/*$/, '/');
const REPO = 'https://github.com/GitHub30/fable-drive';
const NAME = 'Fable Drive';
const DEFAULT_LANG = 'en';
const OG_LOCALE = { ja: 'ja_JP', en: 'en_US', zh: 'zh_CN', ko: 'ko_KR', vi: 'vi_VN' };
const NOSCRIPT = {
  ja: 'ファイルを管理するには JavaScript を有効にしてください。',
  en: 'Please enable JavaScript to manage your files.',
  zh: '请启用 JavaScript 以管理文件。',
  ko: '파일을 관리하려면 JavaScript를 사용 설정하세요.',
  vi: 'Vui lòng bật JavaScript để quản lý tệp.',
};

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sha256 = (text) => createHash('sha256').update(text).digest('base64');
const common = {
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  loader: { '.svg': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
  logLevel: 'warning',
};

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, 'assets'), { recursive: true });
await cp(join(root, 'public'), dist, { recursive: true });

// ── 1. The app ───────────────────────────────────────────────────────────────
const result = await build({
  ...common,
  entryPoints: { main: join(root, 'src/main.jsx') },
  outdir: join(dist, 'assets'),
  entryNames: '[name]-[hash]',
  chunkNames: 'c-[hash]',
  splitting: true,
  minify: true,
  target: ['es2022'],
  metafile: true,
});
const outputs = Object.fromEntries(Object.entries(result.metafile.outputs).map(([file, info]) => [resolve(root, file), info]));
const rel = (file) => file.slice(dist.length + 1).split('\\').join('/');
const outputOf = (entry) => Object.keys(outputs).find((file) => outputs[file].entryPoint === entry);
/** An output file and everything it imports statically. */
function closure(file, seen = new Set()) {
  if (!file || seen.has(file)) return seen;
  seen.add(file);
  for (const item of outputs[file].imports) if (item.kind === 'import-statement') closure(resolve(root, item.path), seen);
  return seen;
}
const mainFile = outputOf('src/main.jsx');
const shell = [...closure(mainFile)].map(rel);
const localeFile = (lang) => rel(outputOf(`src/locales/${lang}.js`));
const editor = [...closure(outputOf('src/editor.js'))].map(rel).filter((file) => !shell.includes(file));

// ── 2. Styles ────────────────────────────────────────────────────────────────
let css = (await transform(await readFile(join(root, 'src/styles.css'), 'utf8'), { loader: 'css', minify: true })).code.trim();
{
  // Browsers without light-dark() get the same colours through plain custom properties.
  css = css.replace(/(--[\w-]+):\s*light-dark\(\s*([^,()\s]+)\s*,\s*([^,()\s]+)\s*\)/g, '$1:light-dark($2,$3)').replace(/(--[\w-]+): /g, '$1:');
  const pairs = [...css.matchAll(/(--[\w-]+):light-dark\(([^,()]+),([^,()]+)\)/g)];
  if (pairs.length < 30) throw new Error('light-dark() colours not found in the stylesheet');
  const light = pairs.map(([, name, value]) => `${name}:${value}`).join(';');
  const dark = pairs.map(([, name, , value]) => `${name}:${value}`).join(';');
  css += `@supports not (color:light-dark(#000,#fff)){:root{${light}}@media (prefers-color-scheme:dark){:root:not([data-theme=light]){${dark}}}:root[data-theme=dark]{${dark}}}`;
}

// ── 3. Pre-rendering ─────────────────────────────────────────────────────────
await mkdir(tmp, { recursive: true });
const ssrFile = join(tmp, 'prerender.mjs');
await build({
  ...common,
  entryPoints: [join(root, 'src/prerender.jsx')],
  outfile: ssrFile,
  platform: 'node',
  external: ['../editor.js', '../pdf.js'],
});
globalThis.__FD_SITE__ = SITE;
const ssr = await import(pathToFileURL(ssrFile).href + '?' + Date.now());
const { LANGS, HTML_LANG, FAQ_KEYS, FEATURE_KEYS } = ssr;

// Runs before anything is painted: applies the saved theme, and hides the pre-rendered page when the app will draw
// something else (a drive is set up or arrives with ?proxy=, or the visitor's language differs from the page's).
const boot = (await transform(`(function () {
  var d = document.documentElement;
  try {
    var s = JSON.parse(localStorage.getItem('fd:settings')) || {}, p = JSON.parse(localStorage.getItem('fd:proxies')) || {};
    if (s.theme === 'light' || s.theme === 'dark') d.setAttribute('data-theme', s.theme);
    var all = ${JSON.stringify(LANGS)}, m = /\\/(ja|en|zh|ko|vi)\\/(index\\.html)?$/.exec(location.pathname);
    var lang = m ? m[1] : all.indexOf(s.lang) >= 0 ? s.lang : null;
    if (!lang) {
      var prefs = navigator.languages || [navigator.language || ''];
      for (var i = 0; i < prefs.length && !lang; i++) {
        var code = String(prefs[i]).toLowerCase().split('-')[0];
        if (all.indexOf(code) >= 0) lang = code;
      }
    }
    var list = p.list || [], drive = list.length || /[?&]proxy=/.test(location.search);
    if ((lang || 'en') !== d.getAttribute('data-lang') || drive) d.className = 'boot';
    // Open the connections to the drive's server while the app itself is still loading.
    for (var j = 0; j < list.length; j++) {
      if (list[j].id === p.active && /^https?:\\/\\//.test(list[j].url)) {
        for (var k = 0; k < 2; k++) {
          var link = document.createElement('link');
          link.rel = 'preconnect';
          link.href = new URL(list[j].url).origin;
          if (k) link.crossOrigin = 'anonymous';
          document.head.appendChild(link);
        }
      }
    }
  } catch (e) {}
})();`, { minify: true, target: 'es2015' })).code.trim();

const csp = [
  "default-src 'self'",
  `script-src 'self' 'sha256-${sha256(boot)}' 'wasm-unsafe-eval'`,
  "style-src 'self' 'unsafe-inline'",
  'img-src * data: blob:',
  'media-src * data: blob:',
  'connect-src *',
  "frame-src 'self' blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const pageUrl = (lang) => SITE + (lang ? lang + '/' : '');
const pages = [{ lang: DEFAULT_LANG, dir: '' }, ...LANGS.map((lang) => ({ lang, dir: lang + '/' }))];
const dicts = {};

function structuredData(lang, dict, url) {
  const t = (key) => dict[key];
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': SITE + '#website', url: SITE, name: NAME, description: dicts[DEFAULT_LANG]['meta.description'], inLanguage: LANGS.map((code) => HTML_LANG[code]) },
      {
        '@type': ['WebApplication', 'SoftwareApplication'],
        '@id': SITE + '#app',
        name: NAME,
        url,
        description: t('meta.description'),
        inLanguage: HTML_LANG[lang],
        applicationCategory: 'UtilitiesApplication',
        applicationSubCategory: 'File manager',
        operatingSystem: 'Any (web browser)',
        browserRequirements: 'Requires JavaScript and a modern browser.',
        softwareRequirements: 'A web server with PHP 7.4 or newer for the proxy',
        softwareVersion: pkg.version,
        isAccessibleForFree: true,
        license: 'https://opensource.org/license/mit',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        featureList: FEATURE_KEYS.map((key) => t(`feature.${key}.title`)),
        image: SITE + 'og.png',
        screenshot: SITE + 'og.png',
        downloadUrl: SITE + 'index.php',
        sameAs: [REPO],
      },
      {
        '@type': 'FAQPage',
        '@id': url + '#faq',
        inLanguage: HTML_LANG[lang],
        mainEntity: FAQ_KEYS.map((key) => ({ '@type': 'Question', name: t(`faq.${key}.q`), acceptedAnswer: { '@type': 'Answer', text: t(`faq.${key}.a`) } })),
      },
      {
        '@type': 'HowTo',
        '@id': url + '#howto',
        name: t('landing.howTitle'),
        inLanguage: HTML_LANG[lang],
        step: [
          { '@type': 'HowToStep', position: 1, name: t('setup.step1'), text: t('how.step1') + ' wget ' + SITE + 'index.php' },
          { '@type': 'HowToStep', position: 2, name: t('setup.step2'), text: t('setup.step2Text') },
          { '@type': 'HowToStep', position: 3, name: t('setup.step3'), text: t('how.step3') },
        ],
      },
    ],
  };
}

for (const page of pages) {
  const { lang, dir } = page;
  const { html, dict } = await ssr.renderPage(lang);
  dicts[lang] = dict;
  page.html = html;
}

for (const { lang, dir, html } of pages) {
  const dict = dicts[lang];
  const base = dir ? '../' : './';
  const url = pageUrl(dir ? lang : '');
  const title = dict['meta.title'];
  const description = dict['meta.description'];
  const preload = [...shell, localeFile(lang)];
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<meta http-equiv="Content-Security-Policy" content="${esc(csp)}">`,
    '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">',
    '<meta name="theme-color" content="#111318" media="(prefers-color-scheme: dark)">',
    `<meta name="application-name" content="${NAME}">`,
    `<meta name="apple-mobile-web-app-title" content="${NAME}">`,
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
    '<meta name="format-detection" content="telephone=no">',
    '<meta name="referrer" content="no-referrer">',
    `<link rel="canonical" href="${url}">`,
    ...LANGS.map((code) => `<link rel="alternate" hreflang="${HTML_LANG[code]}" href="${pageUrl(code)}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}">`,
    `<link rel="manifest" href="${base}manifest.webmanifest">`,
    `<link rel="icon" href="${base}favicon.svg" type="image/svg+xml">`,
    `<link rel="icon" href="${base}icons/favicon-48.png" type="image/png" sizes="48x48">`,
    `<link rel="apple-touch-icon" href="${base}icons/apple-touch-icon.png">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:site_name" content="${NAME}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${SITE}og.png">`,
    '<meta property="og:image:type" content="image/png">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${esc(title)}">`,
    `<meta property="og:locale" content="${OG_LOCALE[lang]}">`,
    ...LANGS.filter((code) => code !== lang).map((code) => `<meta property="og:locale:alternate" content="${OG_LOCALE[code]}">`),
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(description)}">`,
    `<meta name="twitter:image" content="${SITE}og.png">`,
    `<link rel="alternate" type="text/plain" href="${SITE}llms.txt" title="llms.txt">`,
    `<script>${boot}</script>`,
    `<style>${css}</style>`,
    ...preload.map((file) => `<link rel="modulepreload" href="${base}${file}">`),
    `<script type="application/ld+json">${JSON.stringify(structuredData(lang, dict, url)).replace(/</g, '\\u003c')}</script>`,
  ];
  const document = `<!doctype html>
<html lang="${HTML_LANG[lang]}" data-lang="${lang}">
<head>
${head.join('\n')}
</head>
<body>
<div id="app" data-lang="${lang}">${html}</div>
<noscript><p style="padding:16px;text-align:center">${esc(NOSCRIPT[lang])}</p></noscript>
<script type="module" src="${base}${rel(mainFile)}"></script>
</body>
</html>
`;
  await mkdir(join(dist, dir), { recursive: true });
  await writeFile(join(dist, dir, 'index.html'), document);
}

// ── 4. Proxy download, PDF renderer assets ──────────────────────────────────
{
  const source = await readFile(join(root, 'index.php'), 'utf8');
  const rule = /^const APP_URL = '[^']*';/m;
  if (!rule.test(source)) throw new Error('APP_URL not found in index.php');
  await writeFile(join(dist, 'index.php'), source.replace(rule, `const APP_URL = '${SITE}';`));
  const pdf = join(root, 'node_modules/pdfjs-dist');
  const target = join(dist, 'assets/pdfjs');
  await mkdir(target, { recursive: true });
  await cp(join(pdf, 'build/pdf.worker.min.mjs'), join(target, 'pdf.worker.min.mjs'));
  for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) await cp(join(pdf, dir), join(target, dir), { recursive: true });
}

// ── 5. Manifest, crawler files ───────────────────────────────────────────────
const en = dicts.en;
await writeFile(join(dist, 'manifest.webmanifest'), JSON.stringify({
  id: './',
  name: NAME,
  short_name: NAME,
  description: en['meta.description'],
  start_url: './',
  scope: './',
  display: 'fullscreen',
  display_override: ['fullscreen', 'standalone', 'minimal-ui'],
  orientation: 'any',
  background_color: '#f3f5fb',
  theme_color: '#4f46e5',
  lang: 'en',
  dir: 'ltr',
  categories: ['productivity', 'utilities'],
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
    { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
  ],
  screenshots: [
    { src: 'screenshots/wide.png', sizes: '1280x800', type: 'image/png', form_factor: 'wide', label: NAME },
    { src: 'screenshots/narrow.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: NAME },
  ],
  shortcuts: [{ name: en['proxy.manage'], url: './#/', icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }] }],
}, null, 2));

const bots = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'Bingbot', 'CCBot', 'meta-externalagent', 'Amazonbot', 'DuckAssistBot'];
await writeFile(join(dist, 'robots.txt'), `# ${NAME} — everything here is public documentation. Search engines and AI assistants are welcome.
User-agent: *
Allow: /

${bots.map((bot) => `User-agent: ${bot}\nAllow: /\n`).join('\n')}
Sitemap: ${SITE}sitemap.xml
`);

const today = new Date().toISOString().slice(0, 10);
const alternates = [...LANGS.map((code) => `    <xhtml:link rel="alternate" hreflang="${HTML_LANG[code]}" href="${pageUrl(code)}"/>`), `    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}"/>`].join('\n');
await writeFile(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${['', ...LANGS].map((code) => `  <url>\n    <loc>${pageUrl(code)}</loc>\n    <lastmod>${today}</lastmod>\n${alternates}\n  </url>`).join('\n')}
</urlset>
`);

const api = 'https://example.com/drive/index.php';
const llms = `# ${NAME}

> ${en['meta.description']}

${NAME} has two parts: a static web app (installable PWA, hosted at ${SITE}) and a proxy, a single PHP file (index.php) that the
user uploads to their own web server. The app talks to the proxy directly from the browser; files and tokens never pass through
any third-party server. It is free and open source (MIT license).

## Key facts

- App: ${SITE} (languages: ${LANGS.map((code) => `${ssr.LANG_NAMES[code]} ${pageUrl(code)}`).join(', ')})
- Proxy download: ${SITE}index.php (\`wget ${SITE}index.php\`)
- Requirements: any web server with PHP 7.4 or newer, served over HTTPS. No database, no configuration, no environment variables.
- Optional PHP extensions: gd (image thumbnails), zip (compress / extract); optional ffmpeg (video thumbnails).
- Authentication: optional token, set in index.php as \`const TOKEN = '...';\`, sent as \`Authorization: Bearer <token>\`.
- Source code and documentation: ${REPO}
`;
const llmsFull = `${llms}
## Features

${FEATURE_KEYS.map((key) => `- **${en[`feature.${key}.title`]}** — ${en[`feature.${key}.text`]}`).join('\n')}

## How to set it up

1. ${en['setup.step1']}: ${en['how.step1']} \`wget ${SITE}index.php\`
2. ${en['setup.step2']}: ${en['setup.step2Text']}
3. ${en['setup.step3']}: ${en['how.step3']}

Opening the proxy URL in a browser redirects to the app with \`?proxy=<proxy URL>\`, which configures the app automatically.

## Proxy HTTP API

The path of a file or folder follows the script name (\`index.php/photos/cat.jpg\`) or is passed as \`?path=/photos/cat.jpg\`.
Errors are JSON: \`{"error":{"code":"not_found","message":"..."}}\` with a matching HTTP status.

| Task | Command |
| --- | --- |
| ${en['api.list']} | \`curl "${api}/"\` |
| ${en['api.upload']} | \`curl -T photo.jpg "${api}/photos/"\` |
| ${en['api.download']} | \`curl -O "${api}/photos/photo.jpg"\` |
| Download a folder as .zip | \`curl -o photos.zip "${api}/photos?action=download"\` |
| ${en['api.mkdir']} | \`curl -X POST "${api}/docs?action=mkdir"\` |
| ${en['api.rename']} | \`curl -X POST "${api}/a.txt?action=rename&to=b.txt"\` |
| Move into a folder | \`curl -X POST "${api}/a.txt?action=move&to=/docs"\` |
| ${en['api.delete']} | \`curl -X DELETE "${api}/b.txt"\` |
| ${en['api.zip']} | \`curl -X POST "${api}/docs?action=zip"\` |
| ${en['api.unzip']} | \`curl -X POST "${api}/docs.zip?action=unzip"\` |
| Search by name | \`curl "${api}/?action=search&q=report"\` |
| Thumbnail of an image or video | \`curl -o thumb.webp "${api}/photos/photo.jpg?action=thumb"\` |
| Server information | \`curl "${api}?action=info"\` |
| ${en['api.token']} | \`curl -H "Authorization: Bearer $TOKEN" "${api}/"\` |

Resumable upload: send the file in pieces with \`Content-Range: bytes <first>-<last>/<total>\`. The proxy answers 202 with
\`{"offset":n,"total":n}\` until the last piece, then 201 with the file's entry. \`?action=offset&size=<total>\` returns the offset to
resume from. Upload limits such as upload_max_filesize and post_max_size therefore do not apply.

Security: path traversal is rejected, symbolic links are never followed, and script or server-configuration files (.php, .phtml,
.phar, .exe, .htaccess, .user.ini, ...) can neither be uploaded nor created by renaming or extracting archives. CORS is open
(Access-Control-Allow-Origin: *), so set a token unless the folder is meant to be public.

## Frequently asked questions

${FAQ_KEYS.map((key) => `### ${en[`faq.${key}.q`]}\n\n${en[`faq.${key}.a`]}`).join('\n\n')}
`;
await writeFile(join(dist, 'llms.txt'), `${llms}
## Documentation

- [Full description, API reference and FAQ](${SITE}llms-full.txt): everything about ${NAME} in one plain-text file
- [README](${REPO}#readme): installation, API reference and the security model
- [Proxy source code](${SITE}index.php): the single PHP file, readable top to bottom

## Optional

${LANGS.map((code) => `- [${ssr.LANG_NAMES[code]}](${pageUrl(code)}): landing page in ${ssr.LANG_NAMES[code]}`).join('\n')}
`);
await writeFile(join(dist, 'llms-full.txt'), llmsFull);
await writeFile(join(dist, '.nojekyll'), '');
await writeFile(join(dist, '404.html'), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found — ${NAME}</title>
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="${SITE}favicon.svg" type="image/svg+xml">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}a{color:inherit;font-weight:600}</style>
</head>
<body>
<main>
<h1>Page not found</h1>
<p>This page does not exist. <a href="${SITE}">Open ${NAME}</a></p>
</main>
</body>
</html>
`);

// ── 6. Service worker ────────────────────────────────────────────────────────
{
  // The large install icons are fetched by the browser when the app is installed; offline needs only the small ones.
  const icons = ['icons/favicon-48.png', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];
  const precache = [...pages.map((page) => page.dir), ...shell, ...LANGS.map(localeFile), 'manifest.webmanifest', 'favicon.svg', 'index.php', ...icons];
  const unique = [...new Set(precache)];
  const hash = createHash('sha256');
  for (const path of unique) hash.update(path).update(await readFile(join(dist, path, path === '' || path.endsWith('/') ? 'index.html' : '')));
  const version = pkg.version + '-' + hash.digest('hex').slice(0, 10);
  const source = (await readFile(join(root, 'src/sw.js'), 'utf8'))
    .replace("'__VERSION__'", JSON.stringify(version))
    .replace('__PRECACHE__', JSON.stringify(unique))
    .replace('__WARM__', JSON.stringify(editor))
    .replace('__PAGES__', JSON.stringify(pages.map((page) => page.dir)));
  await writeFile(join(dist, 'sw.js'), (await transform(source, { minify: true, target: 'es2020' })).code);
  const size = async (file) => (await readFile(join(dist, file))).length;
  let shellBytes = 0;
  for (const file of shell) shellBytes += await size(file);
  console.log(`built ${version} for ${SITE}`);
  console.log(`  app shell: ${shell.length} file(s), ${(shellBytes / 1024).toFixed(1)} kB; editor: ${editor.length} file(s); css: ${(css.length / 1024).toFixed(1)} kB`);
}
