# Skor

Skor is a live match scorer for buzzer quizzes. One person keeps score of two teams while a reader asks the questions. It is a plain web page: no libraries, no sign-in, no server of its own. It works with no signal once it has been opened once.

**Use it:** https://skorquiz.com/

On an iPhone, open that address in Safari and use Share, then Add to Home Screen. A match is saved on the device you scored it on, and nowhere else. Save a backup file at halftime and at the end (Menu, then Save files).

What changed in each version is in [CHANGELOG.md](CHANGELOG.md).

## What is in this repository

- `docs/` is the app: plain ES modules loaded by `docs/index.html`, with no build step and no library. `docs/td.html` is the TD check page. GitHub Pages serves this folder at https://skorquiz.com/.
- `docs/sw.js` is the service worker. It keeps an offline copy of the app and changes its cache when the version in `docs/version.js` changes.
- `docs/CNAME` points GitHub Pages at skorquiz.com. Deleting it would take the site off that address. `docs/.nojekyll` tells Pages to serve the files as they are.
- `test/` holds the automatic tests, with their fixtures.
- `package.json`, `eslint.config.mjs` and `.github/workflows/test.yml` run the tests and the lint check. They are not part of the app.

## Run it on your computer

Service workers and modules need http, not `file://`. From this folder:

    python3 -m http.server --directory docs

Then open http://localhost:8000/ in a browser.

## Tests

You need Node 22 or newer. There is nothing to install.

    npm test

The tests use `node --test`. Skor is also tested in a private project folder, and some of those tests read question packets and real match files. Those files are not republished, so those tests are not in this repository. Everything in `test/` runs on its own.

## Lint

    npm i --no-save eslint@9 @eslint/js@9 globals
    npx eslint .

GitHub runs the tests and this check on every push and pull request.

## Privacy

Matches stay on your device. Apart from loading its own files, Skor goes online only when you ask it to:

- loading a packet from qbreader.org asks that site for the packet;
- loading a `.docx` packet sends the file to the YAPP reader at quizbowlreader.com. Skor asks first.

## How changes happen

Skor is developed in a private project folder and copied here by a script, together with its tests. A change made directly in this repository would be overwritten by the next publish. So please open an issue rather than a pull request, and say what you saw and on what device.

Skor is maintained by Tom Popham (GitHub: tompopham). There is no second maintainer yet.

## Licence

MIT. See [LICENSE](LICENSE).
