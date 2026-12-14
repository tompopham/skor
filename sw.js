// The offline copy (spec 3.1). The first visit keeps every site file in a cache named for the version;
// after that the scorer opens and works with no signal. Each publish changes VERSION (it must match
// version.js; test/version.test.mjs checks), so the browser sees a new worker, which installs beside the
// old one and WAITS. It takes over only when the page posts 'skipWaiting' (the Reload button on "Update
// ready: reload when the match is over"), so a match is never reloaded out from under the scorer.

const VERSION = '1.26.2';
const CACHE = `scorer-${VERSION}`;

// Every file the page loads. test/version.test.mjs fails if a file in site/ is missing from this list, or
// if the list names a file that is not there (one missing file would stop the whole install).
const FILES = [
  './',
  './index.html',
  './app.js',
  './clock.js',
  './dom.js',
  './engine.js',
  './engine-actions.js',
  './engine-core.js',
  './engine-derive.js',
  './engine-edit.js',
  './engine-flow.js',
  './engine-refuse.js',
  './engine-score.js',
  './files.js',
  './history.js',
  './keys.js',
  './link.js',
  './lineup.js',
  './packet.js',
  './packet-files.js',
  './packet-match.js',
  './presets.js',
  './protest-words.js',
  './protests.js',
  './qbj.js',
  './qbreader.js',
  './record.js',
  './schedule.js',
  './schedule-link.js',
  './view-schedule.js',
  './session.js',
  './sound.js',
  './storage.js',
  './td.html',
  './td.js',
  './td-check.js',
  './td-check-gaps.js',
  './td-check-grid.js',
  './td-check-items.js',
  './td-check-names.js',
  './td-check-phases.js',
  './td-check-read.js',
  './td-check-report.js',
  './td-check-rounds.js',
  './td-check-teams.js',
  './td-schedule.js',
  './td-standings.js',
  './standings.js',
  './tournament.js',
  './util.js',
  './version.js',
  './view-board.js',
  './view-banners.js',
  './view-common.js',
  './view-editor.js',
  './view-menu.js',
  './view-packet.js',
  './view-pane.js',
  './view-players.js',
  './view-protest.js',
  './view-qbj.js',
  './view-rules.js',
  './view-score.js',
  './view-send.js',
  './view-setup.js',
  './view-session-grid.js',
  './view-setup-session.js',
  './view-sheet.js',
  './view-side.js',
  './view-swap.js',
  './view-tournament.js',
  './view-win.js',
  './winprob.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './README.md',
  './sitemap.xml',
  './robots.txt',
];

self.addEventListener('install', event => {
  // No skipWaiting() here: a new version waits for the person's go-ahead. (On the very first visit there is
  // no old worker, so this one activates straight away.)
  // cache: 'reload' goes to the network, not the browser's own copy (which a host may let stay fresh for minutes),
  // so a new version never keeps last version's files.
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES.map(url => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('scorer-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

// The page's Reload button posts { type: 'skipWaiting' } (the bare word is taken too).
self.addEventListener('message', event => {
  if (event.data === 'skipWaiting' || event.data?.type === 'skipWaiting') self.skipWaiting();
});

// Cache first, then the network. A page address that is not in the cache (the folder's address with a
// query on the end, say) opens the kept index.html rather than an offline error.
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  // Packet mode's calls to qbreader (1.14.0) go straight to the network: only this site's own files are kept.
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(request, { ignoreSearch: true });
    if (kept) return kept;
    try {
      return await fetch(request);
    } catch (error) {
      if (request.mode === 'navigate') {
        const page = await cache.match('./index.html');
        if (page) return page;
      }
      throw error;
    }
  })());
});
