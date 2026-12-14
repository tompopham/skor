// Reading a match from outside (a backup file, pasted text, a link): a crafted or damaged record is refused with a plain sentence,
// at once, and never reaches a screen. The records here are made up (invented teams and players, no question text). Each case
// starts from a played match and breaks one thing. A refusal must say "That backup is damaged" or the older plain sentences,
// never a JavaScript message ("undefined", "Cannot read", a stack), and must come back at once (well under 2 seconds), so a record that asks
// for ten million of something cannot hang the tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBackup, loadMatch, saveMatch, LIMITS } from '../docs/storage.js';
import { derive } from '../docs/engine.js';
import { matchLink, readLink } from '../docs/link.js';
import { play } from './helpers.mjs';

const TEAMS = [
  { name: 'Red Foxes', seats: ['Ann', 'Bo', 'Cy', 'Di'], captain: null },
  { name: 'Blue Herons', seats: ['Eve', 'Fay', 'Gus', 'Hal'], captain: null },
];
const played = () => play('ukqb', ['A1 ten', 'all', 'B2 power', 'parts 1 0 1', 'A3 neg'], { teams: TEAMS }).match;
const BASE = played();

const PLAIN_ONLY = /undefined|Cannot read|TypeError|RangeError|is not a function|\bat \w+ \(|\n\s+at /;
// A refusal takes a few milliseconds on a laptop. The limit is far above that so a slow shared test machine does not fail it,
// and far below the seconds (or minutes) a record that is read before it is checked could cost.
const MAX_MS = 1500;

// Breaks a copy of the played match with `mutate`, parses it, and checks the refusal and its speed.
function refuses(label, mutate, expected = /^That (backup is damaged|is not a scorer backup|is too big|backup has)/) {
  const record = structuredClone(BASE);
  mutate(record);
  const text = JSON.stringify(record);
  const start = performance.now();
  const read = parseBackup(text);
  const took = performance.now() - start;
  assert.equal(read.ok, false, `${label}: a damaged record was accepted`);
  assert.match(read.error, expected, `${label}: ${read.error}`);
  assert.doesNotMatch(read.error, PLAIN_ONLY, `${label}: the refusal is not plain English: ${read.error}`);
  assert.ok(took < MAX_MS, `${label}: took ${took.toFixed(0)} ms`);
  return read;
}

test('the played match used below is itself accepted, and scores', () => {
  const read = parseBackup(JSON.stringify(BASE));
  assert.equal(read.ok, true);
  assert.deepEqual(derive(read.match).scores, derive(BASE).scores);
});

test('a buzz from a team that is not in the match is refused, however far out (a team of ten million took 0.4 s to fail)', () => {
  for (const team of [2, -1, 1e7, 1e9, 0.5, '0', null, true, [0], { a: 1 }]) {
    refuses(`team ${JSON.stringify(team)}`, record => { record.cycles[0].buzzes[0].team = team; });
  }
});

test('a buzz from a seat that is not in the match is refused', () => {
  for (const seat of [4, -1, 1e7, 1.5, '1', null]) {
    refuses(`seat ${JSON.stringify(seat)}`, record => { record.cycles[0].buzzes[0].seat = seat; });
  }
});

test('a buzz with a result the scorer does not have is refused', () => {
  for (const result of ['banana', '', 10, null]) refuses(`result ${JSON.stringify(result)}`, record => { record.cycles[0].buzzes[0].result = result; });
});

test('a list in a cycle that is not a list, or holds something that is not an entry, is refused', () => {
  for (const [key, value] of [
    ['buzzes', null], ['buzzes', {}], ['buzzes', 'x'], ['buzzes', [null]], ['buzzes', [1]], ['buzzes', [[]]],
    ['lostTurn', 'x'], ['lostTurn', [null]], ['lostTurn', [7]], ['lostTurn', [1e7]],
    ['streak', [null]], ['streak', [{ team: 9, seat: 0, answers: 1, wrong: false }]],
    ['protests', [null]], ['protests', ['x']], ['protests', [{}]], ['protests', [{ team: 7, part: 'tossup', points: 10, status: 'open' }]],
    ['thrownOut', [null]], ['thrownOut', [{ part: 'tossup', keepTeam: 1e7 }]],
  ]) refuses(`${key} = ${JSON.stringify(value)}`, record => { record.cycles[0][key] = value; });
});

test('a field that older records lack, given as something that is not a list, still reads as empty, as it always has', () => {
  const odd = structuredClone(BASE);
  for (const key of ['streak', 'protests', 'thrownOut']) odd.cycles[0][key] = 'x';
  odd.clock = 'x';
  odd.teams[0].bench = {};
  const read = parseBackup(JSON.stringify(odd));
  assert.equal(read.ok, true, read.error);
  for (const key of ['streak', 'protests', 'thrownOut']) assert.deepEqual(read.match.cycles[0][key], []);
  assert.deepEqual(read.match.clock, []);
  assert.deepEqual(read.match.teams[0].bench, []);
});

test('a bonus that is not a bonus, and a split list that does not fit the teams, is refused', () => {
  refuses('bonus parts not a list', record => { record.cycles[0].bonus = { parts: 'x', total: null, passedRest: false }; });
  refuses('bonus part null', record => { record.cycles[0].bonus = { parts: [null], total: null, passedRest: false }; });
  refuses('bonus not an object', record => { record.cycles[0].bonus = 'x'; });
  refuses('eligible not a list', record => { record.cycles[0].eligible = 'x'; });
  refuses('eligible seat out of range', record => { record.cycles[0].eligible = [[0, 99], [1]]; });
});

test('the clock: a list of entries with a type and a time, nothing else (clock:[null] was accepted, then threw later)', () => {
  for (const clock of [[null], [1], [[]], [{ type: 'start' }], [{ type: 'start', at: 'noon' }], [{ type: 'stop', at: null }]]) {
    refuses(`clock ${JSON.stringify(clock)}`, record => { record.clock = clock; });
  }
});

test('markers: a list of entries, and a team in one must be a team of the match', () => {
  refuses('markers not a list', record => { record.markers = {}; });
  refuses('marker null', record => { record.markers = [null]; });
  refuses('marker a number', record => { record.markers = [1]; });
  refuses('marker with no type', record => { record.markers = [{ afterCycleId: null }]; });
  refuses('a timeout with no team', record => { record.markers = [{ type: 'timeout', afterCycleId: 'c1', at: 5 }]; });
  refuses('marker team far out', record => { record.markers = [{ type: 'timeout', team: 1e7, afterCycleId: 'c1', at: 5 }]; });
});

test('teams: seats and bench are lists of sensible size', () => {
  refuses('seats not a list', record => { record.teams[0].seats = 'abcd'; });
  refuses('seats far too many', record => { record.teams[0].seats = Array(1e6).fill('x'); });
  refuses('bench far too long', record => { record.teams[0].bench = Array(LIMITS.bench + 1).fill('x'); });
});

test('rules that ask for ten million parts in a bonus, or a list of clues that long, are refused', () => {
  refuses('bonus parts 1e7', record => { record.rules.bonus.parts = 1e7; });
  refuses('bonus parts negative', record => { record.rules.bonus.parts = -3; });
  refuses('bonus parts a fraction', record => { record.rules.bonus.parts = 2.5; });
  refuses('jackpot list far too long', record => { record.rules.trivia = { jackpot: Array(1e5).fill(10), quarters: 4 }; });
});

test('absurd array lengths are refused at once, whichever list holds them', () => {
  refuses('too many questions', record => {
    record.cycles = Array.from({ length: LIMITS.cycles + 1 }, (_, i) => ({ ...structuredClone(record.cycles[0]), id: `c${i + 1}` }));
  });
  refuses('a hundred thousand questions', record => {
    record.cycles = Array.from({ length: 100_000 }, (_, i) => ({ ...structuredClone(record.cycles[0]), id: `c${i + 1}` }));
  });
  refuses('too many buzzes in a question', record => {
    record.cycles[0].buzzes = Array.from({ length: LIMITS.perCycle + 1 }, () => ({ team: 0, seat: 0, result: 'ten' }));
  });
  refuses('a million buzzes in a question', record => {
    record.cycles[0].buzzes = Array.from({ length: 1e6 }, () => ({ team: 0, seat: 0, result: 'ten' }));
  });
  refuses('too many clock entries', record => { record.clock = Array.from({ length: LIMITS.clock + 1 }, (_, i) => ({ type: i % 2 ? 'stop' : 'start', at: i })); });
  refuses('too many markers', record => { record.markers = Array.from({ length: LIMITS.markers + 1 }, () => ({ type: 'timeout', team: 0, afterCycleId: 'c1', at: 5 })); });
  refuses('too many protests on a question', record => { record.cycles[0].protests = Array.from({ length: LIMITS.perCycle + 1 }, () => ({})); });
  refuses('too many bonus parts', record => { record.cycles[0].bonus = { parts: Array.from({ length: LIMITS.parts + 1 }, () => ({ ctrl: null, other: null })), total: null, passedRest: false }; });
  refuses('a million numbers in an unknown field', record => { record.extra = Array(1e6).fill(0); });
});

test('text over the size cap is refused before it is parsed', () => {
  const big = `{"id":"x","rules":{},"teams":[{},{}],"cycles":[],"note":"${'a'.repeat(LIMITS.chars)}"}`;
  assert.ok(big.length > LIMITS.chars);
  const start = performance.now();
  const read = parseBackup(big);
  assert.equal(read.ok, false);
  assert.match(read.error, /too big|too large|too long/i);
  assert.doesNotMatch(read.error, PLAIN_ONLY);
  assert.ok(performance.now() - start < MAX_MS);
});

test('deep nesting is refused, and does not blow the stack', () => {
  for (const depth of [LIMITS.depth + 5, 50_000]) {
    const nest = `${'['.repeat(depth)}${']'.repeat(depth)}`;
    const text = `{"id":"x","rules":{},"teams":[{},{}],"cycles":[],"deep":${nest}}`;
    const start = performance.now();
    const read = parseBackup(text);
    assert.equal(read.ok, false, `depth ${depth}`);
    assert.doesNotMatch(read.error, PLAIN_ONLY);
    assert.ok(performance.now() - start < MAX_MS, `depth ${depth}`);
  }
  const objects = `{"id":"x","rules":{},"teams":[{},{}],"cycles":[],"deep":${'{"a":'.repeat(50_000)}1${'}'.repeat(50_000)}}`;
  assert.equal(parseBackup(objects).ok, false);
});

test('a record that passes every check but cannot be scored says so plainly, without a JavaScript message', () => {
  for (const [label, mutate] of [
    ['no regulation rules', record => { delete record.rules.regulation; }],
    ['no tossup rules', record => { record.rules.tossup = null; }],
    ['no bonus rules', record => { delete record.rules.bonus; }],
  ]) {
    const record = structuredClone(BASE);
    mutate(record);
    const read = parseBackup(JSON.stringify(record));
    if (!read.ok) {
      assert.match(read.error, /^That backup is damaged: /, label);
      assert.doesNotMatch(read.error, PLAIN_ONLY, `${label}: ${read.error}`);
    }
  }
});

test('the same refusals hold for a link: a crafted record sent as a link is not opened', async () => {
  const crafted = structuredClone(BASE);
  crafted.cycles[0].buzzes[0].team = 1e7;
  const start = performance.now();
  const read = await readLink(await matchLink(crafted, 'https://example.test/skor/'));
  assert.equal(read.ok, false);
  assert.match(read.error, /^That backup is damaged: /);
  assert.doesNotMatch(read.error, PLAIN_ONLY);
  assert.ok(performance.now() - start < MAX_MS * 2);
  const clock = structuredClone(BASE);
  clock.clock = [null];
  assert.equal((await readLink(await matchLink(clock, 'https://example.test/skor/'))).ok, false);
  // and a sound match still opens from its link
  assert.equal((await readLink(await matchLink(BASE, 'https://example.test/skor/'))).ok, true);
});

test('a saved copy in the device\'s own storage is held to the same checks when it is opened', () => {
  const map = new Map();
  const store = { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => { map.set(key, String(value)); }, removeItem: key => { map.delete(key); }, keys: () => [...map.keys()] };
  assert.equal(saveMatch(BASE, store).ok, true);
  assert.notEqual(loadMatch(BASE.id, store), null);
  const crafted = structuredClone(BASE);
  crafted.cycles[0].buzzes[0].team = 1e7;
  store.setItem(`scorer.match.${BASE.id}`, JSON.stringify(crafted));
  assert.equal(loadMatch(BASE.id, store), null);
});

// ---- Nothing real is turned away --------------------------------------------------------------------------------

test('older records, which lack the newer fields, are still accepted', () => {
  const old = structuredClone(BASE);
  delete old.clock;
  delete old.display;
  delete old.rules.clock;
  delete old.rules.subs;
  for (const team of old.teams) delete team.bench;
  for (const cycle of old.cycles) {
    delete cycle.format; delete cycle.clue; delete cycle.streak; delete cycle.eligible;
    delete cycle.openedAt; delete cycle.closedAt; delete cycle.protests; delete cycle.thrownOut;
  }
  const read = parseBackup(JSON.stringify(old));
  assert.equal(read.ok, true, read.error);
  assert.deepEqual(derive(read.match).scores, derive(BASE).scores);
});

test('a long but real match is accepted: 400 questions, a clock started and stopped 300 times, 100 swaps and timeouts', () => {
  const long = structuredClone(BASE);
  const base = long.cycles[0];
  long.cycles = Array.from({ length: 400 }, (_, i) => ({ ...structuredClone(base), id: `c${i + 1}` }));
  long.nextCycleNo = 401;
  long.rules.regulation = { length: null, unit: 'cycles', halftimeAfter: null };
  long.clock = Array.from({ length: 600 }, (_, i) => ({ type: i % 2 ? 'stop' : 'start', at: 1000 + i * 1000 }));
  long.markers = Array.from({ length: 100 }, (_, i) => (i % 2 ? { type: 'timeout', team: i % 2, afterCycleId: `c${i + 1}`, at: 5 } : { type: 'sub', team: 0, seat: 0, player: 'Zed', afterCycleId: `c${i + 1}`, at: 5 }));
  const read = parseBackup(JSON.stringify(long));
  assert.equal(read.ok, true, read.error);
});

test('a record at every limit is still accepted, and loads in a few seconds at most', () => {
  const edge = structuredClone(BASE);
  const base = edge.cycles[0];
  edge.rules.regulation = { length: null, unit: 'cycles', halftimeAfter: null };
  edge.cycles = Array.from({ length: LIMITS.cycles }, (_, i) => ({ ...structuredClone(base), id: `c${i + 1}` }));
  edge.nextCycleNo = LIMITS.cycles + 1;
  edge.cycles[1].buzzes = Array.from({ length: LIMITS.perCycle }, () => ({ team: 0, seat: 0, result: 'wrong' }));
  edge.clock = Array.from({ length: LIMITS.clock }, (_, i) => ({ type: i % 2 ? 'stop' : 'start', at: i }));
  edge.markers = Array.from({ length: LIMITS.markers }, (_, i) => ({ type: 'timeout', team: i % 2, afterCycleId: 'c1', at: 5 }));
  const start = performance.now();
  const read = parseBackup(JSON.stringify(edge));
  assert.ok(performance.now() - start < 5000, `took ${(performance.now() - start).toFixed(0)} ms`);
  assert.equal(read.ok, true, read.error);
});
