import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { VERSION } from '../version.js';

const SITE = new URL('../', import.meta.url);

test('sw.js version matches version.js', async () => {
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, new RegExp(`const VERSION = '${VERSION.replace(/\./g, '\\.')}'`));
});

// The files sw.js keeps for offline use: every './name' in quotes in its list (and './' itself, the page).
async function precached() {
  const sw = await readFile(new URL('sw.js', SITE), 'utf8');
  const list = /const FILES = \[([\s\S]*?)\];/.exec(sw);
  assert.ok(list, 'sw.js has a FILES list');
  return [...list[1].matchAll(/'\.\/([^']*)'/g)].map(match => match[1]).filter(name => name !== '');
}

test('sw.js keeps a copy of every file in site/, so the scorer opens with no signal', async () => {
  const kept = new Set(await precached());
  // sw.js itself is fetched by the browser, never from its own cache. Hidden files (.DS_Store) are not site files.
  // CNAME is read by GitHub, not by the page, and GitHub does not serve it (see the test below).
  const onDisk = (await readdir(SITE)).filter(name => !name.startsWith('.') && name !== 'sw.js' && name !== 'CNAME' && !['CHANGELOG.md', 'eslint.config.mjs', 'package.json', 'LICENSE', 'test', 'node_modules', 'package-lock.json'].includes(name));
  const missing = onDisk.filter(name => !kept.has(name));
  assert.deepEqual(missing, [], 'a site file that sw.js does not keep would be missing offline');
});

test('sw.js lists only files that exist (one 404 would stop the whole install)', async () => {
  const onDisk = new Set(await readdir(SITE));
  const phantom = (await precached()).filter(name => !onDisk.has(name));
  assert.deepEqual(phantom, []);
});

// GitHub Pages reads CNAME to know the site's domain but does not serve it: https://choosealicense.com/CNAME answers 404
// (checked 23/11/2026). A 404 in FILES stops the whole install, so the offline copy must never list it.
test('sw.js does not keep CNAME, which GitHub does not serve', async () => {
  assert.ok(!(await precached()).includes('CNAME'));
});

test('the manifest names the app, opens it standalone and points at icons that exist', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.webmanifest', SITE), 'utf8'));
  assert.equal(manifest.name, 'Skor');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');   // relative, so the same file works in a folder or at a domain's root
  const onDisk = new Set(await readdir(SITE));
  assert.ok(manifest.icons.length >= 2);
  for (const icon of manifest.icons) assert.ok(onDisk.has(icon.src), `${icon.src} exists`);
  assert.deepEqual(manifest.icons.map(icon => icon.sizes).sort(), ['192x192', '512x512']);
});

test('each icon is a PNG of the size it claims', async () => {
  const sizes = { 'icon-192.png': 192, 'icon-512.png': 512, 'apple-touch-icon.png': 180 };
  for (const [name, size] of Object.entries(sizes)) {
    const bytes = await readFile(new URL(name, SITE));
    assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${name} is a PNG`);
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    assert.equal(view.getUint32(16), size, `${name} is ${size} wide`);
    assert.equal(view.getUint32(20), size, `${name} is ${size} tall`);
  }
});
