// Runs Lighthouse (mobile and desktop) and fails unless every category scores 100.
//   node scripts/lighthouse.mjs                 builds nothing; serves dist/ locally and checks / and /ja/
//   node scripts/lighthouse.mjs <url> [url...]  checks the given pages (for example the deployed site)
// Reports are written to .lighthouse/.  RUNS=3 takes the median of three runs per page.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse, { desktopConfig } from 'lighthouse';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, '.lighthouse');
const port = Number(process.env.PORT || 8799);
const runs = Math.max(1, Number(process.env.RUNS || 1));
const categories = ['performance', 'accessibility', 'best-practices', 'seo'];
let urls = process.argv.slice(2);
let server = null;

if (!urls.length) {
  server = spawn(process.execPath, [resolve(root, 'scripts/serve.mjs'), String(port)], { stdio: 'ignore' });
  urls = [`http://localhost:${port}/fable-drive/`, `http://localhost:${port}/fable-drive/ja/`];
  await new Promise((done) => setTimeout(done, 600));
}

const chromePath = process.env.CHROME_PATH || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const chrome = await chromeLauncher.launch({ chromePath, chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'] });
await mkdir(out, { recursive: true });
let failed = false;

try {
  for (const url of urls) {
    for (const mode of ['mobile', 'desktop']) {
      const results = [];
      for (let i = 0; i < runs; i++) {
        const run = await lighthouse(url, { port: chrome.port, output: 'html', onlyCategories: categories, logLevel: 'error' }, mode === 'desktop' ? desktopConfig : undefined);
        results.push(run);
      }
      const score = (run, id) => Math.round((run.lhr.categories[id].score ?? 0) * 100);
      results.sort((a, b) => score(a, 'performance') - score(b, 'performance'));
      const run = results[Math.floor(results.length / 2)];
      const name = new URL(url).pathname.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root';
      await writeFile(resolve(out, `${name}.${mode}.html`), run.report);
      await writeFile(resolve(out, `${name}.${mode}.json`), JSON.stringify(run.lhr));
      const scores = categories.map((id) => `${id} ${score(run, id)}`).join('  ');
      console.log(`${mode.padEnd(7)} ${url}\n        ${scores}`);
      const metric = (id) => run.lhr.audits[id]?.displayValue;
      console.log(`        FCP ${metric('first-contentful-paint')}  LCP ${metric('largest-contentful-paint')}  TBT ${metric('total-blocking-time')}  CLS ${metric('cumulative-layout-shift')}  SI ${metric('speed-index')}`);
      for (const id of categories) {
        if (score(run, id) === 100) continue;
        failed = true;
        for (const ref of run.lhr.categories[id].auditRefs) {
          const audit = run.lhr.audits[ref.id];
          if (ref.weight > 0 && audit.score !== null && audit.score < 1) console.log(`        - [${id}] ${audit.id}: ${audit.title}${audit.displayValue ? ` (${audit.displayValue})` : ''}`);
        }
      }
    }
  }
} finally {
  await chrome.kill();
  server?.kill();
}

if (failed) {
  console.error('\nNot every category is 100. See .lighthouse/ for the reports.');
  process.exit(1);
}
console.log('\nEvery category is 100.');
