import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBackup } from '../docs/storage.js';
import { derive } from '../docs/engine.js';

// test/compat.test.mjs
// Two real records made by version 1.0.4 (a UK quizbowl match of 12 questions and a Consensus match
// of 6) with the scores and stats 1.0.4 worked out for each. The fixtures are frozen: never
// regenerate or edit them. This test must keep passing.
const read = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const records = read('match-1.0.4.json');
const expected = read('match-1.0.4.expected.json');

test('a 1.0.4 record still scores the same', () => {
  assert.equal(records.length, 2);
  assert.equal(expected.length, 2);
  records.forEach((record, i) => {
    const opened = parseBackup(JSON.stringify(record));
    assert.equal(opened.ok, true, `${record.id} opens`);
    const d = derive(opened.match);
    assert.deepEqual(d.scores, expected[i].scores, `${record.id} scores`);
    // Version 2 gives each player row an id; everything else is compared exactly as 1.0.4 gave it.
    // eslint-disable-next-line no-unused-vars
    const withoutIds = { ...d.stats, players: d.stats.players.map(team => team.map(({ id, ...rest }) => rest)) };
    assert.deepEqual(withoutIds, expected[i].stats, `${record.id} stats`);
  });
});
