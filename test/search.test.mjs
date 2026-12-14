import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// test/search.test.mjs
// What Google and Bing read (17/10/2026). The page names its one address as canonical, so / and /index.html
// count as one page; sitemap.xml lists that address and nothing else; and the page keeps the Search Console
// tag, which Google checks again from time to time (remove it and the property is lost).
// The address moved from https://tompopham.github.io/skor/ to its own domain on 23/11/2026, because Google
// names only the home page of a domain, never a folder (Google Search Central, "Site names").
const DOMAIN = 'skorquiz.com';
const LIVE = `https://${DOMAIN}/`;
const read = name => readFileSync(new URL(`../docs/${name}`, import.meta.url), 'utf8');

test('index.html names the live address as its canonical address', () => {
  assert.match(read('index.html'), new RegExp(`<link rel="canonical" href="${LIVE}">`));
});

test('sitemap.xml lists the live address and nothing else', () => {
  const sitemap = read('sitemap.xml');
  assert.match(sitemap, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.deepEqual([...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map(match => match[1]), [LIVE]);
});

// The site's name in Google's results (23/11/2026): WebSite structured data on the home page, naming it "Skor" at
// the address the canonical tag gives (Google Search Central, "Site names": name, url, and alternateName if wanted).
test('index.html names the site "Skor" in WebSite structured data at the live address', () => {
  const html = read('index.html');
  const head = html.slice(0, html.indexOf('</head>'));
  const blocks = [...head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]));
  assert.equal(blocks.length, 1, 'one block of structured data, in the head');
  assert.deepEqual(blocks[0], { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Skor', url: LIVE });
});

// GitHub Pages serves the site at the domain written in CNAME (one line, the bare domain). publish.sh copies site/
// with --delete, so CNAME lives here: a publish without it would take Skor off its domain.
test('CNAME holds the live domain and nothing else', () => {
  assert.equal(read('CNAME').trim(), DOMAIN);
  assert.ok(!/\s/.test(read('CNAME').trim()), 'one domain, no spaces or second line');
});

test('robots.txt lets every crawler in and names the sitemap at the live address', () => {
  const lines = read('robots.txt').split('\n').map(line => line.trim());
  assert.ok(lines.includes('User-agent: *'));
  assert.ok(!lines.some(line => /^Disallow:\s*\S/.test(line)), 'nothing is disallowed');
  assert.ok(lines.includes(`Sitemap: ${LIVE}sitemap.xml`));
});

test('index.html keeps its Google Search Console tag', () => {
  assert.match(read('index.html'), /<meta name="google-site-verification" content="[A-Za-z0-9_-]{20,}">/);
});

// Words a search engine can read without running app.js (18/10/2026). index.html's <main id="app"> holds the
// top of Home (the heading, the tagline and one line on what Skor is), so a crawler that does not run
// JavaScript (Bing often does not) sees them. app.js clears #app and draws Home with the very same words in
// the same places, so nothing on the page moves or changes when it takes over.
const words = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const appHtml = () => read('index.html').match(/<main id="app" class="shell">([\s\S]*?)<\/main>/)?.[1] ?? '';
const textOf = (html, pattern) => html.match(pattern)?.[1];

test('index.html holds readable words inside #app before app.js runs', () => {
  const text = words(appHtml());
  for (const phrase of ['Skor', 'Quiz match scorer', 'quizbowl', 'University Challenge', 'buzzer quizzes']) {
    assert.ok(text.includes(phrase), `#app in index.html should say "${phrase}"; it says "${text}"`);
  }
});

test('the home tagline says "Quiz match scorer" in index.html and in app.js', () => {
  assert.equal(textOf(appHtml(), /<p class="tagline">([^<]*)<\/p>/), 'Quiz match scorer');
  assert.ok(read('app.js').includes("h('p', { class: 'tagline' }, 'Quiz match scorer')"), 'app.js draws Home with the same tagline');
  assert.ok(!read('app.js').includes("'Match scorer'"), 'the old tagline is gone from app.js');
});

test('Home in app.js draws the same line on what Skor is as index.html', () => {
  const about = textOf(appHtml(), /<p class="hint about" id="about">([^<]*)<\/p>/);
  assert.ok(about, 'index.html has the about line');
  assert.ok(read('app.js').includes(`h('p', { class: 'hint about', id: 'about' }, '${about}')`), 'app.js draws it with the same words and class');
});

test('a page opened at #board hides the home words until app.js has drawn a screen', () => {
  const html = read('index.html');
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.includes(`<script>if (location.hash === '#board') document.documentElement.dataset.start = 'board';</script>`), 'the head marks a page opened at #board');
  assert.ok(head.includes('html[data-start="board"] #app:not([data-screen]) { visibility: hidden; }'), 'the style hides #app there until app.js sets data-screen');
});
