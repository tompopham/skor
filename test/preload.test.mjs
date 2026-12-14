// Each page lists every module it will load as <link rel="modulepreload">. Without the list the browser finds the files one
// import level at a time (about 17 levels deep), which is slow on a first visit over a phone connection; with it every file is
// fetched at once. The list must match the real imports, so a new or moved module fails here until the page's list is updated
// (the maintainer's script rewrites the lines from the imports).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importClosure, preloadLinks, PAGES } from './preload-graph.mjs';

const SITE = new URL('../docs/', import.meta.url);

for (const [page, entry] of Object.entries(PAGES)) {
  test(`${page} preloads exactly the modules ${entry} reaches`, () => {
    const html = readFileSync(new URL(page, SITE), 'utf8');
    assert.deepEqual(preloadLinks(html), importClosure(SITE, entry));
  });
}
