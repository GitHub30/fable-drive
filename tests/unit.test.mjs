// Unit tests for the pure parts of the app:  node --test tests/*.test.mjs
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { extOf, formatBytes, kindOf, sortEntries, visibleEntries } from '../src/lib/files.js';
import { hmacSha256Hex, sha256 } from '../src/lib/hmac.js';
import { baseName, encodePath, hashFor, joinPath, normPath, parentOf, parseHash, splitExt } from '../src/lib/paths.js';

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

test('sha256 matches node:crypto', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 4097]) {
    const data = randomBytes(length);
    assert.equal(hex(sha256(new Uint8Array(data))), createHash('sha256').update(data).digest('hex'), `length ${length}`);
  }
});

test('hmacSha256Hex matches node:crypto', () => {
  const cases = [['', ''], ['key', 'The quick brown fox jumps over the lazy dog'], ['s3cret-Token', '/写真/猫 1.jpg\nthumb\n1900000000'], ['k'.repeat(64), 'x'], ['k'.repeat(200), 'long key'], ['пароль', 'ünï¢ødé 🎉']];
  for (const [key, message] of cases) assert.equal(hmacSha256Hex(key, message), createHmac('sha256', key).update(message).digest('hex'), JSON.stringify([key, message]));
  // RFC 4231, test case 2
  assert.equal(hmacSha256Hex('Jefe', 'what do ya want for nothing?'), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
});

test('paths', () => {
  assert.equal(normPath(''), '/');
  assert.equal(normPath('//a///b/'), '/a/b');
  assert.equal(joinPath('/', 'a'), '/a');
  assert.equal(joinPath('/a', 'b/c'), '/a/b/c');
  assert.equal(parentOf('/a/b'), '/a');
  assert.equal(parentOf('/a'), '/');
  assert.equal(parentOf('/'), '/');
  assert.equal(baseName('/a/b.txt'), 'b.txt');
  assert.equal(encodePath('/a b/写真#1?.jpg'), 'a%20b/%E5%86%99%E7%9C%9F%231%3F.jpg');
  assert.deepEqual(splitExt('archive.tar.gz'), ['archive.tar', '.gz']);
  assert.deepEqual(splitExt('.env'), ['.env', '']);
  assert.deepEqual(splitExt('README'), ['README', '']);
});

test('the address bar round-trips folders and files', () => {
  assert.deepEqual(parseHash(''), { dir: '/', file: null });
  assert.deepEqual(parseHash('#/'), { dir: '/', file: null });
  assert.deepEqual(parseHash('#/docs/'), { dir: '/docs', file: null });
  assert.deepEqual(parseHash('#/docs/a.txt'), { dir: '/docs', file: 'a.txt' });
  for (const [dir, file] of [['/', null], ['/a b/%41', null], ['/写真', '猫 #1?.jpg'], ['/x', '100%.txt'], ['/', 'a&b=c.txt']]) {
    assert.deepEqual(parseHash(hashFor(dir, file)), { dir, file }, hashFor(dir, file));
  }
  assert.deepEqual(parseHash('#/a/%E0%A4%A/b'), { dir: '/', file: null }, 'broken escapes fall back to the top folder');
  assert.deepEqual(parseHash('#/a/../../etc/'), { dir: '/', file: null }, 'dot segments are refused');
  assert.deepEqual(parseHash('#/a/b%2Fc'), { dir: '/', file: null }, 'an encoded slash is not a name');
});

test('kinds of files', () => {
  assert.equal(extOf('Photo.JPG'), 'jpg');
  assert.equal(kindOf({ type: 'dir', name: 'x.jpg' }), 'folder');
  const kinds = { 'a.jpg': 'image', 'a.webm': 'video', 'a.mp3': 'audio', 'a.pdf': 'pdf', 'a.ts': 'text', 'Makefile': 'text', 'a.zip': 'archive', 'a.docx': 'doc', 'a.xlsx': 'sheet', 'a.pptx': 'slides', 'a.heic': 'picture', 'a.bin': 'other' };
  for (const [name, kind] of Object.entries(kinds)) assert.equal(kindOf({ type: 'file', name }), kind, name);
});

test('sorting and filtering', () => {
  const entries = [
    { name: 'b10.txt', type: 'file', size: 5, mtime: 3 }, { name: 'b9.txt', type: 'file', size: 9, mtime: 1 },
    { name: 'Zeta', type: 'dir', size: 0, mtime: 2 }, { name: 'alpha', type: 'dir', size: 0, mtime: 9 }, { name: 'A.txt', type: 'file', size: 1, mtime: 2 },
  ];
  const names = (list) => list.map((e) => e.name);
  assert.deepEqual(names(sortEntries(entries, 'name', false, 'en')), ['alpha', 'Zeta', 'A.txt', 'b9.txt', 'b10.txt'], 'folders first, natural order');
  assert.deepEqual(names(sortEntries(entries, 'size', true, 'en')), ['Zeta', 'alpha', 'b9.txt', 'b10.txt', 'A.txt'], 'folders stay first');
  assert.deepEqual(names(sortEntries(entries, 'mtime', false, 'en')).slice(2), ['b9.txt', 'A.txt', 'b10.txt']);
  assert.deepEqual(names(visibleEntries(entries, { filter: 'B1', sort: 'name', desc: false, lang: 'en' })), ['b10.txt']);
  assert.equal(entries[0].name, 'b10.txt', 'the input is not reordered');
});

test('sizes are readable', () => {
  assert.equal(formatBytes(0, 'en'), '0 B');
  assert.equal(formatBytes(1023, 'en'), '1,023 B');
  assert.equal(formatBytes(1536, 'en'), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 ** 3, 'en'), '5 GB');
});

test('all languages have the same texts', async () => {
  const all = (await import('../src/locales/en.js')).default;
  // "key#one" is the English singular of "key"; the other languages have no plural forms.
  const en = Object.fromEntries(Object.entries(all).filter(([key]) => !key.endsWith('#one')));
  for (const key of Object.keys(all)) if (key.endsWith('#one')) assert.ok(en[key.slice(0, -4)], `${key} has no plural`);
  const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort().join();
  for (const lang of ['ja', 'zh', 'ko', 'vi']) {
    const dict = (await import(`../src/locales/${lang}.js`)).default;
    assert.deepEqual(Object.keys(dict).sort(), Object.keys(en).sort(), `${lang}: keys`);
    for (const key of Object.keys(en)) {
      assert.ok(dict[key].trim(), `${lang}: ${key} is empty`);
      assert.equal(placeholders(dict[key]), placeholders(en[key]), `${lang}: placeholders of ${key}`);
    }
  }
});

test('every text used by the app exists', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const en = (await import('../src/locales/en.js')).default;
  const dirs = ['../src/components/', '../src/lib/', '../src/'];
  const missing = new Set();
  for (const dir of dirs) {
    for (const name of readdirSync(new URL(dir, import.meta.url))) {
      if (!/\.(js|jsx)$/.test(name)) continue;
      const source = readFileSync(new URL(dir + name, import.meta.url), 'utf8');
      for (const [, key] of source.matchAll(/\bt\('([a-zA-Z]+\.[\w.]+)'/g)) if (!(key in en)) missing.add(`${name}: ${key}`);
    }
  }
  assert.deepEqual([...missing], []);
});

test('commands for curl, wget, fetch and PowerShell', async () => {
  const { createClient } = await import('../src/lib/api.js');
  const { TOOLS, commandsFor } = await import('../src/lib/commands.js');
  const open = createClient({ id: 'a', url: 'https://example.com/drive/app.php', token: '', pathInfo: true });
  const curl = Object.fromEntries(commandsFor('curl', open, '/my docs/'));
  assert.equal(curl['api.list'], 'curl "https://example.com/drive/app.php/my%20docs/"');
  assert.equal(curl['api.download'], 'curl -O "https://example.com/drive/my%20docs/photo.jpg"');
  assert.equal(curl['api.rename'], 'curl -X POST "https://example.com/drive/app.php/my%20docs/a.txt?action=rename&to=b.txt"');
  assert.equal(curl['api.upload'], 'curl -T photo.jpg "https://example.com/drive/app.php/my%20docs/"');
  assert.equal(Object.fromEntries(commandsFor('curl', open, '/'))['api.upload'], 'curl -T photo.jpg "https://example.com/drive/app.php/"');
  assert.equal(curl['api.formMany'], 'curl -F "file[]=@a.jpg" -F "file[]=@b.jpg" "https://example.com/drive/app.php/my%20docs/"');
  assert.equal(Object.fromEntries(commandsFor('curl', open, '/'))['api.form'], 'curl -F "file=@photo.jpg" "https://example.com/drive/app.php"');
  assert.equal(curl['api.token'], undefined);
  const guarded = createClient({ id: 'b', url: 'https://example.com/index.php', token: 'secret-value', pathInfo: false });
  for (const tool of TOOLS) {
    const rows = commandsFor(tool, guarded, '/');
    assert.equal(rows.length, { curl: 11, fetch: 10 }[tool] || 9, tool);
    assert.equal(rows[0][0], 'api.token');
    assert.ok(rows.every(([, command]) => !command.includes('secret-value')), `${tool}: the token is not written out`);
    assert.ok(rows.slice(1).every(([key, command]) => key === 'api.download' || /TOKEN|headers/.test(command)), `${tool}: sends the token`);
    assert.ok(rows[1][1].includes('https://example.com/index.php?path=/'), rows[1][1]);
  }
});
