import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  saveMatch, loadMatch, listMatches, listMatchesReport, deleteMatch, setCurrent, getCurrent, loadRoster, saveRoster,
  loadSettings, saveSettings, parseBackup, mergeDecision, detectForeignChange,
} from '../storage.js';
import { derive, applyAction } from '../engine.js';
import { PRESETS } from '../presets.js';
import { play } from './helpers.mjs';

// test/storage.test.mjs
// A Map-backed stand-in for localStorage: getItem gives null for a key that is not there.
function memoryStore() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    keys: () => [...map.keys()],
  };
}

// A saved copy of a played match, stamped so tests can say which one is newer.
const saved = (steps, id, changedAt, store, presetId = 'ukqb') => {
  const { match } = play(presetId, steps);
  const stamped = { ...match, id, createdAt: changedAt, changedAt };
  assert.equal(saveMatch(stamped, store).ok, true);
  return stamped;
};

test('save, list, load round trip keeps an open bonus exactly', () => {
  const store = memoryStore(); const { match } = play('sc', ['A1 ten', 'parts 1 0']);
  saveMatch(match, store); const back = loadMatch(match.id, store);
  assert.deepEqual(back, match); assert.equal(derive(back).open.stage, 'bonus');
  assert.equal(listMatches(store)[0].id, match.id);
});
// A match carries its own copy of the rules, so one saved under a preset since cut from presets.js
// (BuzzerQuiz, QLL buzzer, Schools' Challenge, 16/10/2026) still opens, from storage or a backup
// file, and goes on scoring under those rules.
test('a saved match or backup whose preset no longer exists still opens and scores', () => {
  for (const id of ['buzzerquiz', 'qll', 'sc']) {
    assert.equal(PRESETS.some(p => p.presetId === id), false, `${id} is no longer a preset`);
    const store = memoryStore(); const { match } = play(id, ['A1 ten', 'all']);
    const after = m => applyAction(m, { type: 'buzz', team: 1, seat: 0, result: 'ten' }, 99);
    assert.equal(saveMatch(match, store).ok, true);
    const back = loadMatch(match.id, store);
    assert.deepEqual(back, match);
    const file = parseBackup(JSON.stringify(match));
    assert.equal(file.ok, true, `${id} backup reads`);
    for (const opened of [back, file.match]) {
      assert.equal(opened.rules.presetId, id);
      const d = derive(after(opened));
      assert.equal(d.scores[1], 10, `${id} keeps scoring`);
    }
  }
  const sc = derive(parseBackup(JSON.stringify(play('sc', ['A1 ten', 'parts 1 0 1', 'other 1']).match)).match);
  assert.deepEqual(sc.scores, [30, 10], "a Schools' Challenge backup keeps its bounce-back");
});
test('a store that throws never breaks saving', () => {
  const bad = { getItem() { throw new Error('x'); }, setItem() { throw new Error('QuotaExceededError'); }, removeItem() {} };
  assert.equal(saveMatch(play('ukqb', []).match, bad).ok, false);
  assert.deepEqual(listMatches(bad), []);
});
test('backup parse and merge decision', () => {
  const { match } = play('ukqb', ['A1 ten', 'all']);
  assert.equal(parseBackup(JSON.stringify(match)).ok, true);
  assert.equal(parseBackup('{"nope":1}').ok, false); assert.equal(parseBackup('not json').ok, false);
  assert.equal(mergeDecision(match, { ...match, rev: match.rev + 1 }), 'incomingNewer');
});
test('another tab saving the same match is detected', () => {
  assert.equal(detectForeignChange(5, { rev: 6 }), true); assert.equal(detectForeignChange(5, { rev: 5 }), false);
});

test('a failed save says so, whatever the store throws, and a failing store breaks nothing else', () => {
  const failing = {
    getItem() { throw new Error('denied'); }, setItem() { throw new DOMException('full', 'QuotaExceededError'); },
    removeItem() { throw new Error('denied'); },
  };
  const { match } = play('ukqb', ['A1 ten']);
  const result = saveMatch(match, failing);
  assert.equal(result.ok, false); assert.equal(typeof result.error, 'string'); assert.notEqual(result.error, '');
  assert.equal(loadMatch(match.id, failing), null); assert.equal(deleteMatch(match.id, failing).ok, false);
  assert.equal(setCurrent(match.id, failing).ok, false); assert.equal(getCurrent(failing), null);
  assert.deepEqual(loadRoster(failing), []); assert.equal(saveRoster(['Ann'], failing).ok, false);
  assert.deepEqual(loadSettings(failing), {}); assert.equal(saveSettings({ keys: false }, failing).ok, false);
});
test('a match with no id is not saved', () => {
  const store = memoryStore(); const { match } = play('ukqb', []);
  assert.equal(saveMatch({ ...match, id: '' }, store).ok, false); assert.equal(saveMatch(null, store).ok, false);
  assert.deepEqual(store.keys(), []);
});
test('the keys are the ones the spec names', () => {
  const store = memoryStore(); const { match } = play('ukqb', ['A1 ten']);
  saveMatch(match, store); setCurrent(match.id, store); saveRoster(['Ann'], store); saveSettings({ a: 1 }, store);
  assert.deepEqual(store.keys().sort(),
    ['scorer.current', 'scorer.index', `scorer.match.${match.id}`, 'scorer.roster', 'scorer.settings']);
});
test('the index lists each match once with its teams, score and rules name, newest first', () => {
  const store = memoryStore();
  const old = saved(['A1 ten', 'all'], 'old', 1000, store);
  saved(['B1 power'], 'mid', 2000, store, 'ukqb');
  const newest = saved(['dead'], 'new', 3000, store, 'acf');
  assert.deepEqual(listMatches(store).map(m => m.id), ['new', 'mid', 'old']);
  assert.deepEqual(listMatches(store)[2], {
    id: 'old', createdAt: 1000, changedAt: 1000, teams: ['Team A', 'Team B'], scores: [40, 0], preset: 'UK quizbowl',
  });
  assert.equal(listMatches(store)[0].preset, 'ACF'); assert.equal(newest.id, 'new');
  // Saving again replaces the entry rather than adding a second one, and a later change moves it to the top.
  saveMatch({ ...old, changedAt: 5000, rev: old.rev + 1 }, store);
  assert.deepEqual(listMatches(store).map(m => m.id), ['old', 'new', 'mid']);
  assert.equal(listMatches(store).length, 3);
});
test('delete removes the match, its index entry, and the current pointer if it pointed there', () => {
  const store = memoryStore();
  saved(['A1 ten'], 'one', 1000, store); saved(['B1 ten'], 'two', 2000, store);
  setCurrent('one', store); assert.equal(getCurrent(store), 'one');
  assert.equal(deleteMatch('one', store).ok, true);
  assert.equal(loadMatch('one', store), null); assert.deepEqual(listMatches(store).map(m => m.id), ['two']);
  assert.equal(getCurrent(store), null); assert.notEqual(loadMatch('two', store), null);
  setCurrent('two', store); deleteMatch('nothing here', store); assert.equal(getCurrent(store), 'two');
  setCurrent(null, store); assert.equal(getCurrent(store), null);
});
test('a corrupt or unfamiliar entry gives null or an empty list, never an error', () => {
  const store = memoryStore();
  store.setItem('scorer.match.x', 'not json'); assert.equal(loadMatch('x', store), null);
  store.setItem('scorer.match.y', '{"id":"y"}'); assert.equal(loadMatch('y', store), null);
  assert.equal(loadMatch('missing', store), null);
  store.setItem('scorer.index', 'not json'); assert.deepEqual(listMatches(store), []);
  store.setItem('scorer.index', '{"a":1}'); assert.deepEqual(listMatches(store), []);
  // v2 2.2: an index entry needs its record (z has one now; without it the entry is dropped), and the junk beside it is ignored.
  const { match } = play('ukqb', []);
  store.setItem('scorer.match.z', JSON.stringify({ ...match, id: 'z' }));
  store.setItem('scorer.index', '[1,null,{"id":"z","createdAt":1,"changedAt":1,"teams":["a","b"],"scores":[0,0],"preset":"p"}]');
  assert.deepEqual(listMatches(store).map(m => m.id), ['z']);
  // A save over a corrupt index starts a fresh one (the next list finds the other records again).
  store.setItem('scorer.index', 'not json');
  assert.equal(saveMatch(match, store).ok, true);
  assert.deepEqual(JSON.parse(store.getItem('scorer.index')).map(e => e.id), [match.id]);
  assert.deepEqual(listMatches(store).map(m => m.id).sort(), [match.id, 'z'].sort());
});
test('if only the index write fails, the save reports it and the match itself is still kept', () => {
  const map = new Map();
  const store = {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem(key, value) { if (key === 'scorer.index') throw new Error('QuotaExceededError'); map.set(key, value); },
    removeItem: key => { map.delete(key); },
  };
  const { match } = play('ukqb', ['A1 ten']);
  assert.equal(saveMatch(match, store).ok, false); assert.deepEqual(loadMatch(match.id, store), match);
});
test('the roster keeps trimmed, non-empty, distinct names and the settings come back as saved', () => {
  const store = memoryStore();
  assert.deepEqual(loadRoster(store), []);
  assert.equal(saveRoster([' Ann ', '', 'Bo', 'Ann', 7, 'Cy'], store).ok, true);
  assert.deepEqual(loadRoster(store), ['Ann', 'Bo', 'Cy']);
  store.setItem('scorer.roster', '{"a":1}'); assert.deepEqual(loadRoster(store), []);
  assert.deepEqual(loadSettings(store), {});
  saveSettings({ singleKeys: false, hideNames: true }, store);
  assert.deepEqual(loadSettings(store), { singleKeys: false, hideNames: true });
  store.setItem('scorer.settings', '[1]'); assert.deepEqual(loadSettings(store), {});
});

test('parseBackup returns the match, and says in words what is wrong with anything else', () => {
  const { match } = play('ukqb', ['A1 ten', 'all', 'B2 neg']);
  assert.deepEqual(parseBackup(JSON.stringify(match)), { ok: true, match });
  const wrong = [
    ['', /JSON/i], ['not json', /JSON/i], ['null', /backup/i], ['[]', /backup/i], ['"text"', /backup/i],
    [JSON.stringify({ ...match, id: undefined }), /id/i], [JSON.stringify({ ...match, id: '' }), /id/i],
    [JSON.stringify({ ...match, rules: undefined }), /rules/i],
    [JSON.stringify({ ...match, teams: [match.teams[0]] }), /two teams/i],
    [JSON.stringify({ ...match, teams: undefined }), /two teams/i],
    [JSON.stringify({ ...match, cycles: 'none' }), /cycles/i],
    [JSON.stringify({ ...match, cycles: [null] }), /cycles/i],
  ];
  for (const [text, words] of wrong) {
    const result = parseBackup(text);
    assert.equal(result.ok, false, text); assert.match(result.error, words, text);
  }
  assert.equal(parseBackup(undefined).ok, false); assert.equal(parseBackup(42).ok, false);
});
test('parseBackup refuses a record the engine cannot read, instead of loading one that would crash later', () => {
  const { match } = play('ukqb', ['A1 ten']);
  const noRules = { ...match, rules: { name: 'x' } };
  const result = parseBackup(JSON.stringify(noRules));
  assert.equal(result.ok, false); assert.match(result.error, /could not be read/i);
  assert.equal(parseBackup(JSON.stringify({ ...match, markers: undefined })).ok, false);
});
test('R28: a backup from before the trivia fields gets their defaults, so derive works on it', () => {
  const { match } = play('ukqb', ['A1 ten', 'all', 'B1 neg', 'dead']);
  const old = structuredClone(match);
  for (const cycle of old.cycles) { delete cycle.format; delete cycle.clue; delete cycle.streak; delete cycle.eligible; }
  const result = parseBackup(JSON.stringify(old));
  assert.equal(result.ok, true);
  for (const cycle of result.match.cycles) {
    assert.deepEqual([cycle.format, cycle.clue, cycle.streak, cycle.eligible], ['normal', 0, [], null]);
  }
  assert.deepEqual(result.match, match);
  assert.deepEqual(derive(result.match).scores, derive(match).scores);
  // loadMatch fills them the same way.
  const store = memoryStore(); store.setItem('scorer.match.old', JSON.stringify({ ...old, id: 'old' }));
  assert.equal(loadMatch('old', store).cycles[0].format, 'normal');
  // Fields that are there are left alone.
  const trivia = play('gradwrite', ['format jackpot', 'A1 ten', 'dead', 'split A12 B34']).match;
  assert.deepEqual(parseBackup(JSON.stringify(trivia)).match, trivia);
});

test('R27: mergeDecision uses rev, then changedAt when the revs match (undo makes older records)', () => {
  const { match } = play('ukqb', ['A1 ten', 'all']);
  const other = patch => ({ ...match, ...patch });
  assert.equal(mergeDecision(null, match), 'new'); assert.equal(mergeDecision(undefined, match), 'new');
  assert.equal(mergeDecision(match, other({})), 'same');
  assert.equal(mergeDecision(match, other({ rev: match.rev + 1 })), 'incomingNewer');
  assert.equal(mergeDecision(match, other({ rev: match.rev - 1 })), 'existingNewer');
  // Equal revs with different content: the later changedAt is the newer.
  assert.equal(mergeDecision(match, other({ changedAt: match.changedAt + 5 })), 'incomingNewer');
  assert.equal(mergeDecision(match, other({ changedAt: match.changedAt - 5 })), 'existingNewer');
  // A higher rev wins even with an older changedAt; rev decides first.
  assert.equal(mergeDecision(match, other({ rev: match.rev + 1, changedAt: match.changedAt - 99 })), 'incomingNewer');
  // A record with no rev counts as rev 0.
  assert.equal(mergeDecision(other({ rev: undefined }), other({ rev: 1 })), 'incomingNewer');
});
test('detectForeignChange: only a stored rev above this tab\'s last save counts', () => {
  assert.equal(detectForeignChange(5, { rev: 4 }), false);
  assert.equal(detectForeignChange(5, null), false); assert.equal(detectForeignChange(5, undefined), false);
  assert.equal(detectForeignChange(5, {}), false); assert.equal(detectForeignChange(undefined, { rev: 6 }), false);
});

// ---- Version 2, 2.2: the saved-match list can be rebuilt ----
// The index is only a list. If it is missing, damaged, names a record that is gone, or has not heard of a
// record, Past matches is rebuilt from the saved records and the repaired index is saved.
const indexIds = store => JSON.parse(store.getItem('scorer.index')).map(entry => entry.id).sort();
test('a damaged index is rebuilt from the saved records', () => {
  const store = memoryStore();
  saved(['A1 ten', 'all'], 'one', 1000, store); saved(['B1 ten'], 'two', 2000, store);
  store.setItem('scorer.index', 'not json');
  assert.deepEqual(listMatches(store).map(m => m.id), ['two', 'one']);
  assert.deepEqual(indexIds(store), ['one', 'two']);
  assert.deepEqual(listMatches(store)[1], {
    id: 'one', createdAt: 1000, changedAt: 1000, teams: ['Team A', 'Team B'], scores: [40, 0], preset: 'UK quizbowl',
  });
  store.removeItem('scorer.index');
  assert.deepEqual(listMatches(store).map(m => m.id), ['two', 'one']);
  assert.equal(indexIds(store).length, 2);
});
test('an index entry whose record is gone is dropped', () => {
  const store = memoryStore();
  saved(['A1 ten'], 'one', 1000, store); saved(['B1 ten'], 'two', 2000, store);
  store.removeItem('scorer.match.one');
  assert.deepEqual(listMatches(store).map(m => m.id), ['two']);
  assert.deepEqual(indexIds(store), ['two']);
});
test('a record missing from the index is listed', () => {
  const store = memoryStore();
  saved(['A1 ten'], 'one', 1000, store); saved(['B1 ten'], 'two', 2000, store);
  store.setItem('scorer.index', JSON.stringify(JSON.parse(store.getItem('scorer.index')).filter(entry => entry.id !== 'one')));
  assert.deepEqual(listMatches(store).map(m => m.id), ['two', 'one']);
  assert.deepEqual(indexIds(store), ['one', 'two']);
});
test('an unreadable record is counted and never deleted', () => {
  const store = memoryStore();
  saved(['A1 ten'], 'one', 1000, store);
  store.setItem('scorer.match.bad', 'not json');
  const report = listMatchesReport(store);
  assert.deepEqual(report.entries.map(m => m.id), ['one']); assert.equal(report.unreadable, 1);
  assert.equal(store.getItem('scorer.match.bad'), 'not json');
  assert.deepEqual(indexIds(store), ['one']);
  // Listing again says the same, and still leaves the record where it is.
  assert.equal(listMatchesReport(store).unreadable, 1); assert.equal(store.getItem('scorer.match.bad'), 'not json');
  assert.equal(listMatchesReport(memoryStore()).unreadable, 0);
});
test('a healthy list is not written back, and listMatches gives the same entries as the report', () => {
  const store = memoryStore();
  saved(['A1 ten'], 'one', 1000, store); saved(['B1 ten'], 'two', 2000, store);
  const writes = [];
  const watched = { ...store, setItem: (key, value) => { writes.push(key); store.setItem(key, value); } };
  assert.deepEqual(listMatches(watched), listMatchesReport(watched).entries);
  assert.equal(listMatchesReport(watched).unreadable, 0); assert.deepEqual(writes, []);
});
test('a store with no keys() lists the index as it always did: a damaged index reads as empty', () => {
  const map = new Map();
  const bare = {
    getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
  };
  saved(['A1 ten'], 'one', 1000, bare); saved(['B1 ten'], 'two', 2000, bare);
  map.delete('scorer.match.one');
  assert.deepEqual(listMatches(bare).map(m => m.id), ['two', 'one']);          // no way to see the record is gone
  map.set('scorer.index', 'not json');
  assert.deepEqual(listMatchesReport(bare), { entries: [], unreadable: 0 });
});
test('the default store lists its keys from localStorage.length and key(i)', () => {
  const map = new Map();
  const fake = {
    getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    get length() { return map.size; }, key: i => [...map.keys()][i] ?? null,
  };
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true, writable: true });
  try {
    const { match } = play('ukqb', ['A1 ten']);
    assert.equal(saveMatch({ ...match, id: 'one' }).ok, true); assert.equal(saveMatch({ ...match, id: 'two' }).ok, true);
    map.set('scorer.index', 'not json');
    assert.deepEqual(listMatches().map(m => m.id).sort(), ['one', 'two']);
    assert.equal(JSON.parse(map.get('scorer.index')).length, 2);
  } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage;
  }
});

// Skor 1.13.0, Forget names (on New match, the tournament file is kept):
// forgetRoster removes the saved name list and nothing else on the device.
test('forgetRoster removes only the saved names', async () => {
  const { forgetRoster } = await import('../storage.js');
  const store = memoryStore(); const { match } = play('ukqb', ['A1 ten']);
  saveMatch(match, store); setCurrent(match.id, store); saveRoster(['Ann', 'Bo'], store); saveSettings({ a: 1 }, store);
  store.setItem('scorer.tournament', '{"t":1}'); store.setItem('scorer.ratings', '{"r":1}');
  const before = Object.fromEntries(store.keys().map(key => [key, store.getItem(key)]));
  assert.equal(forgetRoster(store).ok, true);
  assert.deepEqual(loadRoster(store), []);
  assert.equal(store.getItem('scorer.roster'), null);
  const after = Object.fromEntries(store.keys().map(key => [key, store.getItem(key)]));
  delete before['scorer.roster'];
  assert.deepEqual(after, before);
  assert.equal(forgetRoster(store).ok, true, 'forgetting with nothing saved is fine');
  const failing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  const result = forgetRoster(failing);
  assert.equal(result.ok, false); assert.equal(typeof result.error, 'string');
});
