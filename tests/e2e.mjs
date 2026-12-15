// End-to-end test: drives the built app (dist/) in headless Chromium against real PHP proxies.
//   npm run build && node tests/e2e.mjs
//   E2E_APP=https://github30.github.io/fable-drive/ node tests/e2e.mjs     (the deployed app, local proxies)
// Needs php (with gd) and Playwright with Chromium; ffmpeg is optional (video test).
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.E2E_PORT || 8765);
const APP = (process.env.E2E_APP || `http://localhost:${PORT}/fable-drive/`).replace(/\/*$/, '/');
const PROXY = `http://127.0.0.1:${PORT + 1}/index.php`;
const LOCKED = `http://127.0.0.1:${PORT + 2}/app.php`;
const TOKEN = 'e2e-Token_1';
const work = mkdtempSync(join(tmpdir(), 'fable-e2e-'));
const children = [];
let failed = 0;
let lastPage = null;
let passed = 0;

const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${name}${detail && !ok ? ' — ' + detail : ''}`);
};
const group = async (name, fn) => {
  console.log(`\n${name}`);
  try {
    await fn();
  } catch (error) {
    check(`${name}: finished`, false, String(error.message).split('\n')[0]);
    if (process.env.E2E_SHOTS) await (lastPage?.isClosed() ? main.page : lastPage)?.screenshot({ path: join(process.env.E2E_SHOTS, name.replace(/\W+/g, '-') + '.png') }).catch(() => {});
  }
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// ── Fixtures ─────────────────────────────────────────────────────────────────
function makeDrive(dir, script, token) {
  mkdirSync(join(dir, 'docs'), { recursive: true });
  mkdirSync(join(dir, 'photos'), { recursive: true });
  let source = readFileSync(join(root, 'index.php'), 'utf8').replace(/^const APP_URL = '[^']*';/m, `const APP_URL = '${APP}';`);
  if (token) source = source.replace(/^const TOKEN = '';/m, `const TOKEN = '${token}';`);
  writeFileSync(join(dir, script), source);
  spawnSync('php', ['-r', `
    $i = imagecreatetruecolor(1200, 800);
    for ($y = 0; $y < 800; $y++) imageline($i, 0, $y, 1200, $y, imagecolorallocate($i, 80 + $y % 150, 70, 229 - intdiv($y, 8)));
    imagefilledellipse($i, 600, 400, 300, 300, imagecolorallocate($i, 255, 255, 255));
    imagejpeg($i, $argv[1] . '/photos/photo.jpg', 85);
    imagepng(imagescale($i, 300, 200), $argv[1] . '/photos/small.png');
  `, dir]);
  writeFileSync(join(dir, 'notes.md'), '# Notes\n\nHello **world**.\n');
  writeFileSync(join(dir, 'docs/script.js'), 'function greet(name) {\n  // say hello\n  return `Hello, ${name}!`;\n}\nconst n = 42;\n');
  writeFileSync(join(dir, '日本語のファイル.txt'), 'こんにちは、世界。\n');
  // A 1-second sine wave.
  const rate = 8000;
  const wav = Buffer.alloc(44 + rate * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + rate * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(rate * 2, 40);
  for (let i = 0; i < rate; i++) wav.writeInt16LE(Math.round(Math.sin(i / 3) * 8000), 44 + i * 2);
  writeFileSync(join(dir, 'song.wav'), wav);
  // A one-page PDF.
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length 44 >>\nstream\nBT /F1 24 Tf 60 100 Td (Hello PDF) Tj ET\nendstream', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((at) => String(at).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(join(dir, 'docs/report.pdf'), pdf);
  return spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x180:rate=12', '-c:v', 'libvpx', '-b:v', '200k', '-y', join(dir, 'clip.webm')]).status === 0;
}

function start(command, args, options) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  children.push(child);
  return child;
}
async function waitFor(url) {
  for (let i = 0; i < 80; i++) {
    try {
      await fetch(url);
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error('server did not start: ' + url);
}

const hasVideo = makeDrive(join(work, 'open'), 'index.php', '');
makeDrive(join(work, 'locked'), 'app.php', TOKEN);
const phpEnv = { ...process.env, PHP_CLI_SERVER_WORKERS: '4' };
start('php', ['-S', `127.0.0.1:${PORT + 1}`], { cwd: join(work, 'open'), env: phpEnv });
start('php', ['-S', `127.0.0.1:${PORT + 2}`], { cwd: join(work, 'locked'), env: phpEnv });
if (!process.env.E2E_APP) start('node', [join(root, 'scripts/serve.mjs'), String(PORT)], { cwd: root });
await Promise.all([waitFor(APP), waitFor(PROXY + '?action=info'), waitFor(LOCKED + '?action=info')]);

const dictionaries = {};
for (const lang of ['ja', 'en', 'zh', 'ko', 'vi']) dictionaries[lang] = (await import(`../src/locales/${lang}.js`)).default;
const en = dictionaries.en;

// ── Browser helpers ──────────────────────────────────────────────────────────
const browser = await chromium.launch();
const problems = [];
async function open(options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 }, locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true, ...options,
  });
  const page = await context.newPage();
  lastPage = page;
  page.on('pageerror', (error) => problems.push('uncaught: ' + error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push('console: ' + message.text());
  });
  return { context, page };
}
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());
const item = (page, name) => page.locator(`.item[data-name="${name}"]`);
const menuFor = async (page, name, label) => {
  await item(page, name).locator('.item-more').click();
  await page.getByRole('menu').getByRole('menuitem', { name: label, exact: true }).click();
};
const answer = async (page, value, button) => {
  const dialog = page.getByRole('dialog').last();
  await dialog.locator('input[type="text"]').fill(value);
  await dialog.getByRole('button', { name: button, exact: true }).click();
};
const newMenu = async (page, label) => {
  await page.locator('.new-btn').click();
  await page.getByRole('menu').getByRole('menuitem', { name: label, exact: true }).click();
};
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const connect = async (page, url, token = '') => {
  await page.goto(APP);
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(en['setup.url']).fill(url);
  await dialog.locator('input[type="password"]').fill(token);
  await dialog.getByRole('button', { name: en['setup.connect'], exact: true }).click();
};
const remote = async (path, init) => fetch(PROXY + path, init);

// ── 1. First visit ───────────────────────────────────────────────────────────
const main = await open();
await group('First visit: the set-up dialog', async () => {
  const { page } = main;
  await page.goto(APP);
  const dialog = page.getByRole('dialog', { name: en['setup.welcome'] });
  await dialog.waitFor();
  check('the dialog opens by itself', true);
  const link = dialog.getByRole('link', { name: en['setup.download'].replace('{name}', 'index.php') });
  check('download button links to index.php', (await link.getAttribute('href')) === APP + 'index.php' && (await link.getAttribute('download')) === 'index.php');
  const copyCode = dialog.getByRole('button', { name: en['setup.copyCode'] });
  await copyCode.click();
  const code = await clipboard(page);
  check('"Copy code" copies the proxy source', code.startsWith('<?php') && code.includes("const TOKEN = '';"), code.slice(0, 40));
  await dialog.getByRole('button', { name: en['setup.copyCommand'], exact: true }).click();
  check('the wget command is copied', (await clipboard(page)) === `wget ${APP}index.php`, await clipboard(page));

  await dialog.getByText(en['setup.renameOptional']).click();
  await dialog.getByLabel(en['setup.fileName'], { exact: true }).fill('app.php');
  const renamed = dialog.getByRole('link', { name: 'Download app.php' });
  check('another file name is used for the download and wget', (await renamed.getAttribute('download')) === 'app.php'
    && (await dialog.getByLabel(en['setup.wget']).inputValue()) === `wget -O app.php ${APP}index.php`, await dialog.getByLabel(en['setup.wget']).inputValue());
  await dialog.getByLabel(en['setup.fileName'], { exact: true }).fill('bad name.txt');
  check('a name that is not a PHP file is refused', (await dialog.getByText(en['setup.fileNameInvalid']).count()) === 1
    && (await dialog.getByLabel(en['setup.wget']).inputValue()) === `wget ${APP}index.php`);
  await dialog.getByRole('button', { name: en['setup.generateName'] }).click();
  const random = await dialog.getByLabel(en['setup.fileName'], { exact: true }).inputValue();
  check('a random file name can be generated', /^[a-z][a-z0-9]{11}\.php$/.test(random)
    && (await dialog.getByLabel(en['setup.wget']).inputValue()) === `wget -O ${random} ${APP}index.php`, random);
  await dialog.getByLabel(en['setup.fileName'], { exact: true }).fill('index.php');

  await dialog.locator('summary').first().click();
  await dialog.getByRole('button', { name: en['setup.generate'], exact: true }).click();
  const token = await dialog.getByLabel(en['setup.token'], { exact: true }).inputValue();
  const command = await dialog.getByLabel(en['setup.wget']).inputValue();
  check('a token can be generated', /^[A-Za-z0-9._~+-]{20,}$/.test(token), token);
  check('the wget command embeds the token', command.includes(`const TOKEN = '${token}';`) && command.includes('sed'), command);
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  const file = join(work, 'downloaded.php');
  await download.saveAs(file);
  const source = readFileSync(file, 'utf8');
  check('the downloaded proxy carries the token', download.suggestedFilename() === 'index.php' && source.includes(`const TOKEN = '${token}';`));
  check('the downloaded proxy is valid PHP', spawnSync('php', ['-l', file]).status === 0);
  // The command line version must produce the same file.
  const viaSed = spawnSync('sed', [`s/^const TOKEN = '';/const TOKEN = '${token}';/`, join(root, 'dist/index.php')]).stdout.toString();
  check('the sed command of the wget line sets the token', viaSed === source);

  await dialog.getByLabel(en['setup.url']).fill('http://127.0.0.1:9/nothing.php');
  await dialog.getByRole('button', { name: en['setup.connect'], exact: true }).click();
  await dialog.locator('.form-error').waitFor();
  check('an unreachable proxy is explained', (await dialog.locator('.form-error').innerText()).includes(en['err.network']));
  await dialog.getByLabel(en['setup.url']).fill(PROXY);
  await dialog.locator('input[type="password"]').fill('');
  await dialog.getByRole('button', { name: en['setup.connect'], exact: true }).click();
  await item(page, 'notes.md').waitFor();
  check('connecting shows the files of the proxy', (await page.getByRole('dialog').count()) === 0);
  await page.reload();
  await item(page, 'notes.md').waitFor();
  check('the proxy is remembered after a reload', (await page.getByRole('dialog').count()) === 0);
});

// ── 2. Languages and themes ──────────────────────────────────────────────────
await group('Languages and themes', async () => {
  const { page } = main;
  await page.locator('.lang-btn').click();
  const options = page.getByRole('menu').getByRole('menuitemradio');
  const names = await options.allInnerTexts();
  check('the language menu lists five languages', names.map((n) => n.trim()).join('|') === '日本語|English|中文|한국어|Tiếng Việt', names.join('|'));
  const flags = await page.getByRole('menu').locator('img').evaluateAll((images) => images.filter((img) => img.complete && img.naturalWidth > 0 && img.src.startsWith('data:image/svg')).length);
  check('every language shows a flag', flags === 5, String(flags));
  await options.nth(0).click();
  await page.waitForFunction(() => document.documentElement.lang === 'ja');
  check('switching to Japanese translates the app', (await page.locator('.side-title').innerText()).trim() === dictionaries.ja['nav.proxies']);
  check('the flag button shows the chosen language', (await page.locator('.lang-btn').innerText()).includes('日本語'));
  await page.reload();
  await item(page, 'notes.md').waitFor();
  check('the language is remembered', (await page.evaluate(() => document.documentElement.lang)) === 'ja');
  await page.locator('.lang-btn').click();
  await page.getByRole('menu').getByRole('menuitemradio').nth(1).click();
  await page.waitForFunction(() => document.documentElement.lang === 'en');

  for (const [locale, lang, htmlLang] of [['ja-JP', 'ja', 'ja'], ['zh-CN', 'zh', 'zh-Hans'], ['ko-KR', 'ko', 'ko'], ['vi-VN', 'vi', 'vi'], ['fr-FR', 'en', 'en'], ['en-GB', 'en', 'en']]) {
    const { context, page: fresh } = await open({ locale });
    await fresh.goto(APP);
    await fresh.getByRole('dialog').waitFor();
    const heading = await fresh.locator('.hero h1').innerText();
    check(`browser language ${locale} → ${lang}`, (await fresh.evaluate(() => document.documentElement.lang)) === htmlLang && heading === dictionaries[lang]['landing.title']
      && (await fresh.title()) === dictionaries[lang]['meta.title'], heading);
    await context.close();
  }
  for (const lang of ['ja', 'en', 'zh', 'ko', 'vi']) {
    const { context, page: fresh } = await open({ locale: 'fr-FR' });
    await fresh.goto(APP + lang + '/');
    await fresh.getByRole('dialog').waitFor();
    check(`/${lang}/ is served in its language`, (await fresh.locator('.hero h1').innerText()) === dictionaries[lang]['landing.title']);
    await context.close();
  }

  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.locator('.topbar-actions .icon-btn[aria-haspopup="menu"]').click();
  await page.getByRole('menu').getByRole('menuitemradio', { name: en['theme.dark'] }).click();
  check('dark theme', (await background()) === 'rgb(17, 19, 24)', await background());
  await page.reload();
  check('the theme is applied before the app starts', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark' && (await background()) === 'rgb(17, 19, 24)');
  await item(page, 'notes.md').waitFor();
  await page.locator('.topbar-actions .icon-btn[aria-haspopup="menu"]').click();
  await page.getByRole('menu').getByRole('menuitemradio', { name: en['theme.light'] }).click();
  check('light theme', (await background()) === 'rgb(243, 245, 251)', await background());
  const { context, page: dark } = await open({ colorScheme: 'dark' });
  await dark.goto(APP);
  check('the system colour scheme is followed', (await dark.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(17, 19, 24)');
  await context.close();
});

// ── 3. Files ─────────────────────────────────────────────────────────────────
await group('Folders, text files and the editor', async () => {
  const { page } = main;
  await newMenu(page, en['action.newFolder']);
  await answer(page, 'e2e', en['action.create']);
  await item(page, 'e2e').waitFor();
  check('a folder can be created', (await remote('/e2e/')).status === 200);
  await item(page, 'e2e').locator('.item-link').click();
  await page.waitForFunction(() => location.hash === '#/e2e/');
  await page.locator('.state').waitFor();
  check('an empty folder says so', (await page.locator('.state h2').innerText()) === en['state.empty']);

  await newMenu(page, en['action.newFile']);
  await answer(page, 'hello.js', en['action.create']);
  await page.locator('.cm-content').waitFor();
  check('a new text file opens in the editor', page.url().endsWith('#/e2e/hello.js'), page.url());
  await page.locator('.cm-content').click();
  await page.keyboard.type('const answer = 42; // forty-two');
  await page.getByText(en['editor.unsaved']).waitFor();
  await page.locator('.cm-content .cm-line span').first().waitFor();   // the language is loaded on demand
  const tokens = await page.locator('.cm-content .cm-line span').evaluateAll((spans) => new Set(spans.map((span) => getComputedStyle(span).color)).size);
  check('syntax highlighting follows the extension', (await page.locator('.editor-status').innerText()).includes('JavaScript') && tokens >= 3, `colours: ${tokens}`);
  await page.keyboard.press('Control+s');
  await page.getByText(en['editor.saved'], { exact: true }).waitFor();
  await page.locator('.viewer-bar button:disabled', { hasText: en['action.save'] }).waitFor();
  check('Ctrl+S saves to the server', (await (await remote('/e2e/hello.js')).text()) === 'const answer = 42; // forty-two');

  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nlet more = true;');
  await page.keyboard.press('Escape');   // the editor keeps Escape; the close button asks
  await page.locator('.viewer-bar .icon-btn').first().click();
  const confirm = page.getByRole('dialog', { name: en['editor.discardTitle'] });
  await confirm.waitFor();
  check('closing with unsaved changes asks first', true);
  await confirm.getByRole('button', { name: en['action.cancel'] }).click();
  await page.goBack();
  await confirm.waitFor();
  check('the Back button asks as well', page.url().endsWith('#/e2e/hello.js'));
  await confirm.getByRole('button', { name: en['action.cancel'] }).click();
  // Someone else changes the file: saving must not overwrite silently.
  await sleep(1100);
  await remote('/e2e/hello.js', { method: 'PUT', body: 'changed elsewhere, with another size' });
  await page.getByRole('button', { name: en['action.save'], exact: true }).click();
  const changed = page.getByRole('dialog', { name: en['editor.changedTitle'] });
  await changed.waitFor();
  check('a conflicting change is detected', true);
  await changed.getByRole('button', { name: en['editor.overwrite'] }).click();
  await page.getByText(en['editor.unsaved']).waitFor({ state: 'hidden' });   // the Save button is also disabled while saving
  await page.locator('.viewer-bar button:disabled', { hasText: en['action.save'] }).waitFor();   // saved: nothing left to save
  check('overwriting after the warning works', (await (await remote('/e2e/hello.js')).text()).endsWith('let more = true;'));
  await page.goBack();
  await page.locator('.modal-full').waitFor({ state: 'detached' });
  check('Back closes the editor', page.url().endsWith('#/e2e/'));
});

await group('Uploads', async () => {
  const { page } = main;
  const ranged = [];
  page.on('request', (request) => request.headers()['content-range'] && ranged.push(request.headers()['content-range']));
  await page.locator('#pick-files').setInputFiles({ name: 'small.txt', mimeType: 'text/plain', buffer: Buffer.from('small file') });
  await item(page, 'small.txt').waitFor();
  check('a file can be uploaded', (await (await remote('/e2e/small.txt')).text()) === 'small file');

  const big = randomBytes(21 * 1024 * 1024);
  await page.locator('#pick-files').setInputFiles({ name: 'big.bin', mimeType: 'application/octet-stream', buffer: big });
  await item(page, 'big.bin').waitFor({ timeout: 120000 });
  const stored = Buffer.from(await (await remote('/e2e/big.bin')).arrayBuffer());
  check('a 21 MB file arrives intact (beyond post_max_size)', createHash('sha256').update(stored).digest('hex') === createHash('sha256').update(big).digest('hex'), `${stored.length} bytes`);
  check('it was sent in resumable pieces', ranged.length >= 3 && ranged.every((range) => /^bytes \d+-\d+\/22020096$/.test(range)), ranged.join(', '));

  // A web server in front of PHP (nginx: client_max_body_size) refuses large requests without CORS headers,
  // which the browser reports as a failed connection. The app must find a size that passes.
  const limit = 1024 * 1024;
  const pieces = [];
  const isUpload = (url) => url.href.startsWith(PROXY) && url.searchParams.get('action') === 'upload';
  await page.route(isUpload, (route) => {
    const range = /bytes (\d+)-(\d+)\//.exec(route.request().headers()['content-range'] || '');
    const length = range ? Number(range[2]) - Number(range[1]) + 1 : 0;
    if (route.request().method() !== 'POST' || !range) return route.continue();
    pieces.push(length);
    return length > limit ? route.fulfill({ status: 413, contentType: 'text/html', body: '<h1>413 Request Entity Too Large</h1>' }) : route.continue();
  });
  const limited = randomBytes(9 * 1024 * 1024 + 123);
  await page.locator('#pick-files').setInputFiles({ name: 'limited.bin', mimeType: 'application/octet-stream', buffer: limited });
  await item(page, 'limited.bin').waitFor({ timeout: 120000 });
  await page.unroute(isUpload);
  const arrived = Buffer.from(await (await remote('/e2e/limited.bin')).arrayBuffer());
  check('uploads adapt to a web server that refuses large requests', arrived.equals(limited) && pieces.some((n) => n > limit) && pieces.filter((n) => n <= limit).length >= 9,
    `${arrived.length} bytes, pieces: ${pieces.slice(0, 8).join(', ')}`);

  await page.locator('#pick-files').setInputFiles({ name: 'picture.jpg', mimeType: 'image/jpeg', buffer: readFileSync(join(work, 'open/photos/photo.jpg')) });
  await item(page, 'picture.jpg').waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector('.item[data-name="picture.jpg"] .thumb-img');
    return image && image.complete && image.naturalWidth > 0;
  });
  check('uploaded images get a thumbnail', (await remote('/e2e/picture.jpg?action=thumb')).headers.get('content-type').startsWith('image/'));

  await page.locator('#pick-files').setInputFiles({ name: 'evil.php', mimeType: 'text/plain', buffer: Buffer.from('<?php echo 1;') });
  await page.locator('.upload-item.error').waitFor();
  check('dangerous files are refused', (await page.locator('.upload-item.error .upload-status').innerText()) === en['err.forbidden_name'] && (await remote('/e2e/evil.php')).status >= 400);

  const tree = join(work, 'tree');
  mkdirSync(join(tree, 'sub'), { recursive: true });
  writeFileSync(join(tree, 'a.txt'), 'a');
  writeFileSync(join(tree, 'sub', 'b.txt'), 'b');
  await page.locator('#pick-folder').setInputFiles(tree);
  await item(page, 'tree').waitFor();
  check('a folder is uploaded with its structure', (await (await remote('/e2e/tree/sub/b.txt')).text()) === 'b');

  await page.locator('#pick-files').setInputFiles({ name: 'small.txt', mimeType: 'text/plain', buffer: Buffer.from('second version') });
  const conflict = page.getByRole('dialog', { name: en['conflict.title'] });
  await conflict.waitFor();
  await conflict.getByRole('button', { name: en['conflict.keepBoth'] }).click();
  await page.waitForFunction(() => document.querySelectorAll('.item[data-name^="small"]').length === 2);
  check('"Keep both" stores a second copy', (await (await remote('/e2e/small.txt')).text()) === 'small file');
  await page.locator('.upload-head .icon-btn').last().click();
});

await group('Rename, link, details, zip, move, delete, search', async () => {
  const { page } = main;
  await menuFor(page, 'small.txt', en['action.rename']);
  await answer(page, 'renamed.txt', en['action.rename']);
  await item(page, 'renamed.txt').waitFor();
  check('rename', (await remote('/e2e/renamed.txt')).status === 200 && (await remote('/e2e/small.txt')).status === 404);

  await menuFor(page, 'renamed.txt', en['action.copyLink']);
  await page.getByText(en['done.link'], { exact: true }).waitFor();
  const link = await clipboard(page);
  check('a file URL can be copied (the file\'s own address, not through the proxy)', link === PROXY.replace('index.php', 'e2e/renamed.txt') && (await (await fetch(link)).text()) === 'small file', link);
  await menuFor(page, 'tree', en['action.copyLink']);
  await sleep(200);
  const folderLink = await clipboard(page);
  check('a folder URL can be copied', folderLink.includes('/e2e/tree') && (await (await fetch(folderLink)).json()).entries.length === 2, folderLink);

  await menuFor(page, 'renamed.txt', en['action.details']);
  const details = page.getByRole('dialog', { name: en['action.details'] });
  await details.waitFor();
  check('details show size and link', (await details.innerText()).includes('10 B') && (await details.getByLabel(en['details.link']).inputValue()) === link);
  await details.getByRole('button', { name: en['action.done'] }).click();

  await item(page, 'renamed.txt').hover();
  await item(page, 'renamed.txt').locator('.item-check input').check();
  await item(page, 'hello.js').locator('.item-check input').check();
  await page.locator('.selection-bar').getByRole('button', { name: en['action.zip'] }).click();
  await page.locator('.item[data-name$=".zip"]').waitFor();
  const zipName = await page.locator('.item[data-name$=".zip"]').getAttribute('data-name');
  check('selected items are compressed', (await remote('/e2e/' + encodeURIComponent(zipName))).status === 200, zipName);
  await page.getByRole('button', { name: en['action.clearSelection'] }).click();
  await menuFor(page, zipName, en['action.unzip']);
  const folder = zipName.replace(/\.zip$/, '');
  await item(page, folder).waitFor();
  check('a zip is extracted', (await (await remote(`/e2e/${encodeURIComponent(folder)}/renamed.txt`)).text()) === 'small file', folder);

  await menuFor(page, 'renamed.txt', en['action.move']);
  const move = page.getByRole('dialog');
  await move.getByRole('button', { name: 'tree' }).click();
  await move.getByRole('button', { name: en['move.here'] }).click();
  await item(page, 'renamed.txt').waitFor({ state: 'detached' });
  check('move into a folder', (await remote('/e2e/tree/renamed.txt')).status === 200);

  await menuFor(page, zipName, en['action.delete']);
  const sure = page.getByRole('dialog', { name: en['delete.title'] });
  await sure.getByRole('button', { name: en['action.delete'], exact: true }).click();
  await item(page, zipName).waitFor({ state: 'detached' });
  check('delete', (await remote('/e2e/' + encodeURIComponent(zipName))).status === 404);

  await page.locator('.search input').fill('hello');
  await page.waitForFunction(() => document.querySelectorAll('.item').length === 1);
  check('typing filters the folder', (await page.locator('.item').getAttribute('data-name')) === 'hello.js');
  await page.locator('.search input').fill('b.txt');
  await page.keyboard.press('Enter');
  await page.locator('.item[data-name="b.txt"]').waitFor();
  check('Enter searches subfolders', (await page.locator('.item[data-name="b.txt"] .item-sub').innerText()).includes('/e2e/tree/sub'));
  await page.locator('.item[data-name="b.txt"] .item-link').click();
  await page.locator('.cm-content').waitFor();
  check('a search result opens', page.url().endsWith('#/e2e/tree/sub/b.txt'), page.url());
  await page.goto(APP + '#/');
  await item(page, 'notes.md').waitFor();
});

await group('Commands dialog', async () => {
  const { page } = main;
  await page.goto(APP + '#/photos/');
  await item(page, 'photo.jpg').waitFor();
  await page.getByRole('button', { name: en['commands.title'] }).click();
  const dialog = page.getByRole('dialog', { name: en['commands.title'] });
  const first = () => dialog.getByLabel(en['api.list']).inputValue();
  check('curl commands use the open folder', (await first()) === `curl "${PROXY}/photos/"`, await first());
  for (const [tool, start] of [['wget', 'wget -qO- "'], ['fetch API', 'await (await fetch("'], ['PowerShell', 'Invoke-RestMethod -Uri "']]) {
    await dialog.getByRole('button', { name: tool, exact: true }).click();
    check(`${tool} commands are shown`, (await first()).startsWith(start + PROXY), await first());
  }
  await dialog.getByRole('button', { name: 'curl', exact: true }).click();
  const made = await dialog.getByLabel(en['api.mkdir']).inputValue();
  spawnSync('bash', ['-c', made.replace('/docs?', '/from-command?')]);
  check('the mkdir command works as shown', (await remote('/photos/from-command/')).status === 200, made);
  const formDir = mkdtempSync(join(tmpdir(), 'fd-form-'));
  for (const name of ['photo.jpg', 'a.jpg', 'b.jpg']) writeFileSync(join(formDir, name), 'form ' + name);
  for (const key of ['api.form', 'api.formMany']) spawnSync('bash', ['-c', (await dialog.getByLabel(en[key], { exact: true }).inputValue()).replace('/photos/"', '/photos/forms/"')], { cwd: formDir });
  const sent = await Promise.all(['photo.jpg', 'a.jpg', 'b.jpg'].map(async (name) => (await remote('/photos/forms/' + name)).text()));
  check('the form upload commands work as shown', sent.join() === 'form photo.jpg,form a.jpg,form b.jpg', sent.join());
  rmSync(formDir, { recursive: true });
  await remote('/photos/forms', { method: 'DELETE' });
  await dialog.locator('li', { hasText: en['api.download'] }).getByRole('button').click();
  check('a command is copied', (await clipboard(page)) === `curl -O "${PROXY.replace('index.php', 'photos/photo.jpg')}"`, await clipboard(page));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await remote('/photos/from-command', { method: 'DELETE' });
});

await group('Viewers: image, video, audio, PDF', async () => {
  const { page } = main;
  await page.goto(APP + '#/photos/');
  await item(page, 'photo.jpg').waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.thumb-img')].length === 2 && [...document.querySelectorAll('.thumb-img')].every((img) => img.complete && img.naturalWidth > 0));
  check('thumbnails are shown in the grid', true);
  await item(page, 'photo.jpg').locator('.item-link').click();
  await page.waitForFunction(() => document.querySelector('.viewer-image img')?.naturalWidth > 0);
  check('images open in the app', page.url().endsWith('#/photos/photo.jpg'));
  const shown = await page.locator('.viewer-image img').evaluate((img) => img.currentSrc);
  check('the image comes from its own address, not through the proxy', shown.startsWith(PROXY.replace('index.php', 'photos/photo.jpg')), shown);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 1280, height: 320 });   // far lower than the picture
  const fits = await page.evaluate(() => {
    const img = document.querySelector('.viewer-image img').getBoundingClientRect();
    const box = document.querySelector('.viewer-body').getBoundingClientRect();
    return [img.height > 50 && img.bottom <= box.bottom + 1 && img.top >= box.top - 1 && img.right <= box.right + 1, Math.round(img.height), Math.round(box.height)];
  });
  check('the image is fitted to the screen', fits[0], fits.join(' '));
  await page.setViewportSize(size);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => location.hash.endsWith('small.png'));
  check('arrow keys go to the next file', true);
  await page.keyboard.press('Escape');
  await page.locator('.modal-full').waitFor({ state: 'detached' });
  check('Escape closes the viewer', page.url().endsWith('#/photos/'));

  await page.goto(APP + '#/song.wav');
  await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 2);
  check('audio plays in the app', (await page.evaluate(() => document.querySelector('audio').duration)) > 0.5);
  if (hasVideo) {
    await page.goto(APP + '#/clip.webm');
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    const size = await page.evaluate(() => { const v = document.querySelector('video'); return [v.videoWidth, v.getBoundingClientRect().width, innerWidth]; });
    check('video plays in the app', size[0] === 320 && size[1] <= size[2], size.join(' '));
    check('videos get a poster image', (await remote('/clip.webm?action=thumb')).status === 200);
  } else {
    console.log('  skip video (no ffmpeg)');
  }
  await page.goto(APP + '#/docs/report.pdf');
  await page.locator('.viewer-frame, .viewer-pdf').waitFor();
  const native = await page.evaluate(() => navigator.pdfViewerEnabled);
  check(`PDF opens in the app (${native ? 'built-in viewer' : 'pdf.js'})`, true);
  await page.goto(APP + '?pdfjs#/docs/report.pdf');
  await page.locator('.pdf-page[data-done] canvas').first().waitFor({ timeout: 30000 });
  const painted = await page.evaluate(() => {
    const canvas = document.querySelector('.pdf-page canvas');
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 100 && data[i + 3] > 200) dark++;
    return dark;
  });
  check('pdf.js renders the page where there is no built-in viewer', painted > 50, `dark pixels: ${painted}`);
  await page.goto(APP + '#/');
  await item(page, 'notes.md').waitFor();
});

// ── 4. Token, several proxies, the proxy's own redirect ──────────────────────
await group('Token-protected proxy and switching proxies', async () => {
  const { context, page } = await open();
  await connect(page, LOCKED, 'wrong');
  await page.locator('.form-error').waitFor();
  check('a wrong token is refused', (await page.locator('.form-error').innerText()).includes(en['err.unauthorized']));
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type="password"]').fill(TOKEN);
  await dialog.getByRole('button', { name: en['setup.connect'], exact: true }).click();
  await item(page, 'notes.md').waitFor();
  check('the right token connects (proxy named app.php)', (await page.evaluate(() => JSON.parse(localStorage['fd:proxies']).list[0].url)) === LOCKED);
  await page.goto(APP + '#/photos/');
  await page.waitForFunction(() => [...document.querySelectorAll('.thumb-img')].length === 2 && [...document.querySelectorAll('.thumb-img')].every((img) => img.complete && img.naturalWidth > 0));
  check('thumbnails load through signed links', (await page.locator('.thumb-img').first().getAttribute('src')).includes('signature='));
  await menuFor(page, 'photo.jpg', en['action.copyLink']);
  await page.getByText(en['done.link'], { exact: true }).waitFor();
  const signed = await clipboard(page);
  check('copied links are the file\'s own address', signed === LOCKED.replace('app.php', 'photos/photo.jpg') && (await fetch(signed)).status === 200
    && (await fetch(LOCKED + '/photos/photo.jpg')).status === 401, signed);
  check('the token is not part of the link', !signed.includes(TOKEN));

  await page.getByRole('button', { name: en['proxy.add'] }).click();
  const setup = page.getByRole('dialog', { name: en['setup.title'] });
  await setup.getByLabel(en['setup.url']).fill(PROXY);
  await setup.getByRole('button', { name: en['setup.connect'], exact: true }).click();
  await item(page, 'e2e').waitFor();
  check('a second proxy can be added', (await page.locator('.side-list .side-item').count()) === 2);
  await page.locator('.side-list .side-item').first().click();
  await item(page, 'e2e').waitFor({ state: 'detached' });
  await item(page, 'notes.md').waitFor();
  check('proxies can be switched', (await page.locator('.side-list .side-item.active').innerText()).includes(String(PORT + 2)));
  await page.getByRole('button', { name: en['proxy.manage'] }).click();
  const manage = page.getByRole('dialog', { name: en['proxy.manage'] });
  await manage.locator('.icon-btn.danger').last().click();
  await page.getByRole('dialog', { name: en['proxy.removeTitle'] }).getByRole('button', { name: en['proxy.remove'], exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.proxy-list > li').length === 1);
  check('a proxy can be removed', (await page.evaluate(() => JSON.parse(localStorage['fd:proxies']).list.length)) === 1);
  await context.close();
});

await group('Opening the proxy in a browser', async () => {
  const { context, page } = await open();
  await page.goto(PROXY);
  await item(page, 'notes.md').waitFor();
  check('the proxy redirects to the app and configures itself', page.url().replace(/#\/$/, '') === APP && (await page.evaluate(() => JSON.parse(localStorage['fd:proxies']).list[0].url)) === PROXY, page.url());
  check('no set-up dialog is needed', (await page.getByRole('dialog').count()) === 0);
  await page.goto(PROXY + '/photos/');
  await item(page, 'photo.jpg').waitFor();
  check('a folder URL opens that folder in the app', page.url() === APP + '#/photos/', page.url());
  await page.goto(LOCKED);
  const ask = page.getByRole('dialog', { name: en['proxy.addTitle'] });
  await ask.waitFor();
  check('another proxy is only added after confirmation', (await ask.innerText()).includes(LOCKED));
  await ask.getByRole('button', { name: en['action.cancel'] }).click();
  check('declining keeps the current proxy', (await page.evaluate(() => JSON.parse(localStorage['fd:proxies']).list.length)) === 1);
  await context.close();
});

// ── 5. PWA, offline ──────────────────────────────────────────────────────────
await group('PWA and offline', async () => {
  const { page, context } = main;
  const manifest = await (await fetch(APP + 'manifest.webmanifest')).json();
  check('the manifest asks for full screen', manifest.display === 'fullscreen' && manifest.start_url === './');
  let icons = true;
  for (const icon of [...manifest.icons, ...(manifest.screenshots || [])]) icons = icons && (await fetch(new URL(icon.src, APP))).ok;
  check('all manifest icons exist', icons && manifest.icons.some((icon) => icon.purpose === 'maskable' && icon.sizes === '512x512'));
  await page.goto(APP + '#/photos/');
  await item(page, 'photo.jpg').waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  check('a service worker controls the app', true);
  await context.setOffline(true);
  await page.reload();
  await item(page, 'photo.jpg').waitFor();
  check('offline: the app starts and shows the saved folder list', (await page.locator('.notice').innerText()).includes(en['status.cachedOffline']) && (await page.locator('.chip.warn').count()) === 1);
  await page.goto(APP + 'ja/');
  check('offline: language pages are available', (await page.evaluate(() => document.documentElement.lang)) === 'ja');
  await context.setOffline(false);
  const { context: other, page: landing } = await open();
  await landing.goto(APP);
  await landing.evaluate(() => navigator.serviceWorker.ready);
  await landing.waitForFunction(() => !!navigator.serviceWorker.controller);
  await other.setOffline(true);
  await landing.reload();
  await landing.locator('.hero h1').waitFor();
  check('offline: the landing page loads from the service worker', (await landing.locator('.hero h1').innerText()) === en['landing.title']);
  await other.close();
});

// ── 6. Layout ────────────────────────────────────────────────────────────────
await group('Layout on phones, tablets and desktops', async () => {
  const langs = ['ja', 'en', 'zh', 'ko', 'vi'];
  const sizes = [[320, 568], [360, 740], [390, 844], [768, 1024], [820, 1180], [1024, 768], [1440, 900], [1920, 1080]];
  for (const [index, [width, height]] of sizes.entries()) {
    const lang = langs[index % langs.length];
    const { context, page } = await open({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 700 });
    await page.goto(APP + lang + '/');
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    const box = await dialog.boundingBox();
    const wide = await overflow(page);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    const clipped = await page.evaluate(() => [...document.querySelectorAll('.landing h1, .landing h2, .landing h3, .landing p, .landing .btn, .topbar *')]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1); }).length);
    check(`landing ${width}×${height} (${lang}): nothing overflows`, wide === 0 && (await overflow(page)) === 0 && clipped === 0 && box.x >= 0 && box.x + box.width <= width + 1 && box.height <= height + 1,
      `overflow ${wide}, clipped ${clipped}, dialog ${Math.round(box.width)}×${Math.round(box.height)}`);
    await page.goto(APP + '?proxy=' + encodeURIComponent(PROXY));
    await item(page, 'notes.md').waitFor();
    const drawer = width <= 900;
    const state = await page.evaluate(() => {
      const visible = (selector) => { const el = document.querySelector(selector); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.right > 0 && r.left < innerWidth && getComputedStyle(el).visibility !== 'hidden'; };
      const outside = [...document.querySelectorAll('.topbar > *, .toolbar > *, .item')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1); }).length;
      return { fab: visible('.fab'), sidebar: visible('.sidebar'), outside, columns: new Set([...document.querySelectorAll('.items-grid:not(.items-compact) .item')].map((el) => Math.round(el.getBoundingClientRect().left))).size };
    });
    check(`drive ${width}×${height}: ${drawer ? 'drawer + floating button' : 'sidebar'}, ${state.columns} columns`, (await overflow(page)) === 0 && state.outside === 0 && state.fab === drawer && state.sidebar === !drawer && state.columns >= 2,
      JSON.stringify(state));
    if (drawer) {
      await page.locator('.topbar .only-narrow').click();
      await page.locator('.sidebar.open').waitFor();
      check(`drive ${width}×${height}: the drawer opens`, (await page.locator('.sidebar .side-item.active').isVisible()));
    }
    await context.close();
  }
});

await browser.close();
for (const child of children) child.kill();
rmSync(work, { recursive: true, force: true });
if (problems.length) {
  console.log('\nErrors reported by the browser:');
  for (const problem of [...new Set(problems)]) console.log('  ' + problem);
}
console.log(`\npassed: ${passed}, failed: ${failed}${problems.length ? `, browser errors: ${problems.length}` : ''}`);
process.exit(failed || problems.length ? 1 : 0);
