// How site/*.js is layered: engine.js says it has no screen code, so nothing it imports, directly or through another
// file, may be a screen (dom.js, a view-*.js file or a page's own script); util.js and record.js sit at the bottom and
// import nothing. Read from the import lines, so a new import that breaks either rule fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const SITE = new URL('../docs/', import.meta.url);
const SCREEN = /^(dom\.js|app\.js|td\.js|td-schedule\.js|td-standings\.js|view-[\w-]+\.js)$/;

async function importsOf(file) {
  const text = await readFile(new URL(file, SITE), 'utf8');
  return [...text.matchAll(/^(?:import|export)\b[^;]*?\bfrom '\.\/([\w-]+\.js)';/gms)].map(match => match[1]);
}

test('nothing engine.js imports, however far back, is a screen', async () => {
  const seen = new Set();
  const visit = async file => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of await importsOf(file)) await visit(next);
  };
  await visit('engine.js');
  assert.ok(seen.size > 5, 'the walk found the engine\'s modules');
  assert.deepEqual([...seen].filter(file => SCREEN.test(file)), []);
});

test('util.js and record.js import nothing', async () => {
  assert.deepEqual(await importsOf('util.js'), []);
  assert.deepEqual(await importsOf('record.js'), []);
});

// files.js takes the protest lines' wording from protest-words.js, which has no screen code (view-protest.js re-exports it).
test('the file writers and data modules import no view-*.js file', async () => {
  const names = ['files.js', 'qbj.js', 'packet-files.js', 'protest-words.js', 'protests.js', 'lineup.js', 'session.js', 'clock.js', 'storage.js', 'winprob.js'];
  for (const name of names) {
    const views = (await importsOf(name)).filter(file => /^view-/.test(file));
    assert.deepEqual(views, [], name);
  }
});
