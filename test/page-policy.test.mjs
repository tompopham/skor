// What the two pages (index.html, td.html) and the scoring screen's buttons promise, checked without a browser: accessible names
// that start with the text a button shows (WCAG 2.5.3, Label in Name), the Home screen's account of what leaves the device, the
// Content-Security-Policy and the doctype. Invented team and player names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seatLabel } from '../docs/view-common.js';
import { placeLabel } from '../docs/view-session-grid.js';

test('a seat button\'s name starts with its visible text: the name, then the points', () => {
  assert.equal(seatLabel({ team: 'Red', place: 1, name: 'Pat', points: 0 }), 'Pat 0 points, Red, seat 1');
  assert.equal(seatLabel({ team: 'Red', place: 3, name: 'Quinn', points: 25 }), 'Quinn 25 points, Red, seat 3');
});

test('a seat in jail shows "(out)" after the name, so the label says it in the same place', () => {
  assert.equal(seatLabel({ team: 'Blue', place: 2, name: 'Sam', out: true, points: 10 }), 'Sam (out) 10 points, Blue, seat 2');
});

test('a negative score is written with the minus sign the screen shows, so it matches the visible text', () => {
  const label = seatLabel({ team: 'Red', place: 1, name: 'Pat', points: -5 });
  assert.equal(label, 'Pat −5 points, Red, seat 1');
  assert.ok(label.startsWith('Pat −5'));
});

test('an empty seat shows "Empty", and its label starts with that word', () => {
  assert.equal(seatLabel({ team: 'Red', place: 4, name: '', points: 0 }), 'Empty, Red, seat 4');
  assert.equal(seatLabel({ team: 'Red', place: null, name: '' }), 'Empty, Red');
});

test('a session place\'s name starts with its visible text: the name, then the points, then "· out" in jail', () => {
  const cell = { place: 0, name: 'Pat', points: 15 };
  assert.equal(placeLabel('Red', cell, false), 'Pat 15 points, Red');
  assert.equal(placeLabel('Red', { ...cell, points: -5 }, false), 'Pat −5 points, Red');
  assert.equal(placeLabel('Red', cell, true), 'Pat 15 · out, Red');
});

test('an empty session place shows nothing, so its name says what it is', () => {
  assert.equal(placeLabel('Red', { place: 2, name: '', points: 0 }, false), 'Red, place 3, empty');
});

// ---- Content-Security-Policy, doctype, and what Home says leaves the device ---------------------------------------------------
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = name => readFileSync(new URL(`../docs/${name}`, import.meta.url), 'utf8');
const PAGES = ['index.html', 'td.html'];
const policyOf = html => html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/)?.[1];
const directives = policy => Object.fromEntries(policy.split(';').map(part => part.trim()).filter(Boolean).map(part => { const [name, ...sources] = part.split(/\s+/); return [name, sources]; }));

test('both pages carry a Content-Security-Policy meta tag, the first thing after <meta charset>', () => {
  for (const name of PAGES) {
    const html = read(name);
    const head = html.slice(html.indexOf('<head>'));
    const lines = head.split('\n').map(line => line.trim()).filter(Boolean);
    assert.equal(lines[1], '<meta charset="utf-8">', `${name}: charset first`);
    assert.match(lines[2], /^<meta http-equiv="Content-Security-Policy" content="[^"]+">$/, `${name}: the policy comes straight after the charset`);
    assert.equal(html.match(/Content-Security-Policy/g).length, 1, `${name}: one policy only`);
  }
});

test('the policy lets the page load only from itself, plus qbreader and YAPP for fetches, and nothing runs from a string', () => {
  for (const name of PAGES) {
    const policy = policyOf(read(name));
    assert.ok(policy, `${name} has a policy`);
    const d = directives(policy);
    assert.deepEqual(d['default-src'], ["'self'"]);
    assert.deepEqual(d['connect-src'], ["'self'", 'https://www.qbreader.org', 'https://www.quizbowlreader.com']);
    assert.deepEqual(d['img-src'], ["'self'", 'data:', 'blob:']);
    assert.deepEqual(d['style-src'], ["'self'", "'unsafe-inline'"]);
    for (const key of ['worker-src', 'manifest-src']) assert.deepEqual(d[key], ["'self'"]);
    for (const key of ['object-src', 'base-uri', 'form-action']) assert.deepEqual(d[key], ["'none'"]);
    assert.ok(d['script-src'].includes("'self'"));
    assert.ok(!d['script-src'].includes("'unsafe-inline'"), `${name}: no inline script allowed without its hash`);
    assert.ok(!policy.includes("'unsafe-eval'"), `${name}: no unsafe-eval`);
    assert.ok(!policy.includes("'unsafe-hashes'"));
    // No wildcard: not a bare *, not *.host, not a scheme alone that opens everything (https:, http:), no 'data:' where a script could come from.
    for (const [directive, sources] of Object.entries(d)) {
      for (const source of sources) {
        assert.ok(!/^\*|\*\./.test(source) && source !== 'https:' && source !== 'http:', `${name}: ${directive} allows ${source}`);
      }
      if (directive === 'script-src' || directive === 'worker-src' || directive === 'default-src') assert.ok(!sources.includes('data:') && !sources.includes('blob:'), `${name}: ${directive} allows data: or blob:`);
    }
  }
});

test('the one inline script on index.html is allowed by its hash, which matches the script as written; td.html has none', () => {
  const index = read('index.html');
  const inline = [...index.matchAll(/<script(?![^>]*\ssrc=)(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(inline.length, 1, 'index.html has exactly one inline script (the #board one)');
  const hash = `'sha256-${createHash('sha256').update(inline[0][1]).digest('base64')}'`;
  assert.ok(directives(policyOf(index))['script-src'].includes(hash), `index.html's policy lists ${hash}`);
  assert.deepEqual(directives(policyOf(index))['script-src'].filter(source => source.startsWith("'sha")), [hash], 'and no other hash');
  assert.equal([...read('td.html').matchAll(/<script(?![^>]*\ssrc=)[^>]*>/g)].length, 0, 'td.html has no inline script');
});

test('no page style or script is pulled from another host, and the only other hosts in the code are the two the policy names', () => {
  for (const name of PAGES) {
    const html = read(name);
    for (const [, url] of html.matchAll(/\b(?:src|href)="(https?:\/\/[^"]+)"/g)) {
      assert.ok(/^https:\/\/skorquiz\.com\//.test(url) || /^https:\/\/github\.com\/tompopham\/skor/.test(url), `${name}: ${url}`);   // a canonical link and a text link, not loaded
    }
  }
  const hosts = new Set();
  for (const file of ['qbreader.js', 'app.js', 'td.js', 'view-packet.js', 'view-send.js', 'link.js', 'files.js', 'sw.js']) {
    for (const [, host] of read(file).matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) hosts.add(host);
  }
  const allowed = new Set(['www.qbreader.org', 'www.quizbowlreader.com', 'skorquiz.com', 'github.com']);
  for (const host of hosts) assert.ok(allowed.has(host) || /^(localhost|example\.(org|com))$/.test(host) || host === 'www.w3.org', `the code names ${host}`);
});

test('both pages open with the capital-letter doctype', () => {
  for (const name of PAGES) assert.ok(read(name).startsWith('<!DOCTYPE html>\n'), name);
});

test('Home does not claim that nothing is sent anywhere, and says what does leave the device', () => {
  const app = read('app.js');
  assert.ok(!/Nothing is sent anywhere/i.test(app));
  const note = app.match(/id: 'device-note' \}, '([^']+)'/)?.[1];
  assert.ok(note, 'the device note is on Home');
  assert.match(note, /^Matches stay on this device\./);
  assert.match(note, /qbreader\.org/);
  assert.match(note, /YAPP/);
  assert.ok(!/(nothing|never) (is |leaves|sent)/i.test(note));
  for (const name of PAGES) assert.ok(!/Nothing is sent anywhere|nothing leaves this device/i.test(read(name)), name);
});

test('a failed or stopped installation of the offline copy is logged, while a browser with no service worker stays silent', () => {
  for (const name of ['app.js', 'td.js']) {
    const source = read(name);
    assert.ok(source.includes("console.error('Skor: the offline copy could not be installed'"), name);
    assert.ok(source.includes('SecurityError') && source.includes('InvalidStateError'), `${name}: an insecure origin or a closed page is not an error to report`);
  }
});
