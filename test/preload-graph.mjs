// The files a page loads through its entry module, found by following import and export-from lines. Used by
// preload.test.mjs, and by the script that writes the <link rel="modulepreload"> lines into the two pages.
import { readFileSync } from 'node:fs';

const FROM = /(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s+'\.\/([^']+)'/g;
const BARE = /(?:^|\n)\s*import\s+'\.\/([^']+)'/g;

export function importClosure(siteDir, entry) {
  const seen = new Set();
  const visit = file => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(new URL(file, siteDir), 'utf8');
    for (const re of [FROM, BARE]) for (const m of text.matchAll(re)) visit(m[1]);
  };
  visit(entry);
  return [...seen].sort();
}

export const PAGES = { 'index.html': 'app.js', 'td.html': 'td.js' };

export function preloadLinks(html) {
  return [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(m => m[1]).sort();
}
