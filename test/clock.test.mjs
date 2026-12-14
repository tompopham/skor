// Time in the engine: the clock record, the cycle stamps, timeouts, and clock.js, which
// works the countdown and the lengths out from the record alone. Times are in milliseconds and every
// expected number below is worked by hand from the steps beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_TEAMS, parseStep, testRules } from './helpers.mjs';
import { newMatch, applyAction, derive, RefusedError } from '../docs/engine.js';
import { parseBackup, loadMatch, saveMatch, matchKey } from '../docs/storage.js';
import { clockRunning, elapsed, played, countdownState, timeoutsUsed, timeSummary, formatLength, defaultClockRules } from '../docs/clock.js';

// A match created at `now`; `tweak` may change a copy of the preset's rules first.
function fresh(presetId, now = 0, tweak = () => {}) {
  const rules = testRules(presetId);
  tweak(rules);
  return newMatch({ rules, teams: DEFAULT_TEAMS, id: 'test', now });
}

// Applies each item at `now`: a step string from helpers.mjs, or a raw action object.
function run(match, now, ...items) {
  for (const item of items) {
    for (const action of typeof item === 'string' ? parseStep(item, match) : [item]) match = applyAction(match, action, now);
  }
  return match;
}

const start = { type: 'clock', run: true };
const pause = { type: 'clock', run: false };
const timeout = team => ({ type: 'timeout', team });
const codeOf = job => { try { job(); } catch (e) { if (e instanceof RefusedError) return e.code; throw e; } return undefined; };
const summaryOf = match => timeSummary(match, derive(match));
const memoryStore = () => {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
};

test('the first entry starts the clock and stamps the cycle', () => {
  let match = fresh('ukqb', 1000);
  assert.deepEqual(match.clock, []);
  assert.equal(clockRunning(match), false);
  assert.equal(elapsed(match, 3000), null);
  match = run(match, 5000, 'A1 ten');
  assert.deepEqual(match.clock, [{ type: 'start', at: 5000 }]);
  assert.equal(match.cycles[0].openedAt, 5000);
  assert.equal(match.cycles[0].closedAt, null);
  assert.equal(clockRunning(match), true);
  match = run(match, 20000, 'all');
  assert.equal(match.cycles[0].closedAt, 20000);
  assert.equal(match.cycles[0].openedAt, 5000);
  assert.deepEqual(match.clock, [{ type: 'start', at: 5000 }]);   // one start only: the clock was running
  assert.equal(elapsed(match, 25000), 20000);                       // from the first start, not from creation
});

// With no countdown the top bar shows time played, which Pause stops; elapsed still counts the pause.
test('time played leaves out pauses and stands still while the clock is paused', () => {
  let match = fresh('ukqb', 0);
  assert.equal(played(match, 5000), null);                          // not started
  match = run(match, 1000, start);
  assert.equal(played(match, 4000), 3000);
  match = run(match, 4000, pause);
  assert.equal(played(match, 10000), 3000);                         // paused at 4000: it stands still
  match = run(match, 10000, start);
  assert.equal(played(match, 12000), 5000);                         // 3 s before the pause, 2 s since the restart
  assert.equal(elapsed(match, 12000), 11000);                       // wall time still counts the 6 s pause
});

test('the time summary gives time played up to the last question closed', () => {
  let match = run(fresh('ukqb'), 1000, 'A1 ten');
  match = run(match, 3000, pause);
  match = run(match, 8000, start);
  match = run(match, 9000, 'all');
  match = run(match, 12000, 'end');
  const time = summaryOf(match);
  assert.equal(time.game, 8000);                                    // 1000 to the close at 9000, the pause included
  assert.equal(time.played, 3000);                                  // 1000-3000 and 8000-9000
  assert.equal(summaryOf(fresh('ukqb')).played, null);              // nothing closed yet
});

test('Start clock before the first entry is kept', () => {
  let match = fresh('ukqb', 0);
  match = run(match, 1000, start);
  assert.equal(clockRunning(match), true);
  match = run(match, 5000, 'A1 ten');
  assert.deepEqual(match.clock, [{ type: 'start', at: 1000 }]);
  assert.equal(match.cycles[0].openedAt, 5000);
});

test('a bonus action starts a stopped clock too, and Pause then the next entry restarts it', () => {
  let match = run(fresh('ukqb'), 1000, 'A1 ten');
  match = run(match, 4000, pause);
  assert.deepEqual(match.clock, [{ type: 'start', at: 1000 }, { type: 'stop', at: 4000 }]);
  assert.equal(clockRunning(match), false);
  match = run(match, 6000, 'parts 1');                              // a bonus part mark is an entry
  assert.deepEqual(match.clock.at(-1), { type: 'start', at: 6000 });
  assert.equal(clockRunning(match), true);
  match = run(match, 7000, pause);
  match = run(match, 9000, 'parts 1 1');
  match = run(match, 9500, 'close');                                // Close ends the set; the clock was already running
  assert.deepEqual(match.clock.map(e => e.type), ['start', 'stop', 'start', 'stop', 'start']);
});

test('the clock action is refused when it changes nothing, and once the match has ended', () => {
  const never = fresh('ukqb');
  assert.equal(codeOf(() => run(never, 1000, pause)), 'clock-stopped');
  const running = run(never, 1000, start);
  assert.equal(codeOf(() => run(running, 2000, start)), 'clock-running');
  const stopped = run(running, 3000, pause);
  assert.equal(codeOf(() => run(stopped, 4000, pause)), 'clock-stopped');
  assert.equal(codeOf(() => run(stopped, 4000, { type: 'clock', run: 'yes' })), 'bad-action');
  const ended = run(running, 5000, 'end');
  for (const action of [start, pause, timeout(0)]) assert.equal(codeOf(() => run(ended, 6000, action)), 'match-ended');
  assert.equal(codeOf(() => run(running, 6000, { type: 'timeout', team: 2 })), 'bad-action');
});

test('halftime stops the clock and the next entry restarts it', () => {
  // NAQT has no halftime cycle: the Halftime action stops the clock, after Q1 closed at 2000.
  let match = run(fresh('naqt-college'), 1000, 'A1 ten');
  match = run(match, 2000, 'all');
  match = run(match, 5000, { type: 'halftime' });
  assert.deepEqual(match.clock, [{ type: 'start', at: 1000 }, { type: 'stop', at: 5000 }]);
  assert.equal(clockRunning(match), false);
  match = run(match, 8000, 'B1 ten');
  assert.deepEqual(match.clock, [{ type: 'start', at: 1000 }, { type: 'stop', at: 5000 }, { type: 'start', at: 8000 }]);
  assert.equal(clockRunning(match), true);
});

test('with a halftime cycle, the entry that closes it stops the clock', () => {
  // UK quizbowl: halftime follows Q10. The close of Q10 at 600000 stops the clock; Q11's first entry restarts it.
  let match = fresh('ukqb');
  for (let k = 1; k <= 10; k++) {
    match = run(match, 60000 * (k - 1), 'A1 neg');
    if (k < 10) match = run(match, 60000 * k, 'dead');
  }
  assert.deepEqual(match.clock, [{ type: 'start', at: 0 }]);
  match = run(match, 600000, 'dead');
  assert.equal(derive(match).phase.halftimeAfterCycleId, 'c10');
  assert.deepEqual(match.clock, [{ type: 'start', at: 0 }, { type: 'stop', at: 600000 }]);
  match = run(match, 650000, 'A1 neg');
  assert.deepEqual(match.clock.at(-1), { type: 'start', at: 650000 });
});

test('paused before the tap that closes the halftime cycle: the start and stop at one instant are not the second half', () => {
  let match = fresh('ukqb');
  for (let k = 1; k <= 9; k++) match = run(run(match, 60000 * (k - 1), 'A1 neg'), 60000 * k, 'dead');
  match = run(match, 540000, 'A1 ten');
  match = run(match, 550000, pause);
  match = run(match, 600000, 'all');                                 // starts the clock and closes Q10, which stops it again
  assert.deepEqual(match.clock, [
    { type: 'start', at: 0 }, { type: 'stop', at: 550000 }, { type: 'start', at: 600000 }, { type: 'stop', at: 600000 }]);
  match = run(match, 650000, 'A1 neg');
  match = run(match, 700000, 'dead');
  const time = summaryOf(match);
  assert.equal(time.game, 700000);
  assert.deepEqual(time.halves, [600000, 50000]);                    // the second half began at 650000, not 600000
  assert.deepEqual(countdownState(match, 700000), null);             // (no countdown in UK quizbowl)
});

test('a match that ends stops the clock: End match, and a decided overtime', () => {
  let match = run(fresh('ukqb'), 1000, 'A1 ten');
  match = run(match, 2000, 'all');
  match = run(match, 5000, 'end');
  assert.deepEqual(match.clock, [{ type: 'start', at: 1000 }, { type: 'stop', at: 5000 }]);
  assert.equal(elapsed(match, 9000), 8000);                         // elapsed goes on from the first start; the page decides what to show
  // Two questions of regulation, level at 40 each, then one overtime starter decides it.
  let level = fresh('ukqb', 0, rules => { rules.regulation = { length: 2, unit: 'cycles', halftimeAfter: null }; });
  level = run(level, 1000, 'A1 ten', 'all');
  level = run(level, 2000, 'B1 ten', 'all');
  assert.equal(derive(level).phase.regulationOver, true);
  assert.equal(derive(level).phase.ended, false);
  assert.equal(clockRunning(level), true);
  level = run(level, 3000, 'A1 ten');
  assert.equal(derive(level).phase.ended, true);
  assert.deepEqual(level.clock, [{ type: 'start', at: 1000 }, { type: 'stop', at: 3000 }]);
});

test('closedAt is stamped by whatever closes the open cycle, and a later close replaces it', () => {
  // A dead question closes on the spot.
  let match = run(fresh('ukqb'), 1000, 'dead');
  assert.deepEqual([match.cycles[0].openedAt, match.cycles[0].closedAt], [1000, 1000]);
  // A neg leaves the question open; the other team's wrong answer then closes it.
  match = run(match, 2000, 'A1 neg');
  assert.equal(match.cycles[1].closedAt, null);
  match = run(match, 3000, 'B1 neg');
  assert.deepEqual([match.cycles[1].openedAt, match.cycles[1].closedAt], [2000, 3000]);
  // Time called under University Challenge's stopNow closes an open bonus at the gong.
  let gong = run(fresh('uc'), 1000, 'A1 ten');
  assert.equal(gong.cycles[0].closedAt, null);
  gong = run(gong, 5000, { type: 'timeCalled' });
  assert.equal(derive(gong).cycles[0].closed, true);
  assert.equal(gong.cycles[0].closedAt, 5000);
});

test('countdown per half restarts in the second half', () => {
  let match = fresh('naqt-college');
  match = run(match, 0, start);
  match = run(match, 1000, 'A1 ten');
  match = run(match, 2000, 'all');                                   // Q1 closes at 2000
  assert.deepEqual(countdownState(match, 100000), { period: 1, left: 560000, running: true, perHalf: true });
  match = run(match, 600000, { type: 'halftime' });
  assert.deepEqual(countdownState(match, 650000), { period: 2, left: 660000, running: false, perHalf: true });
  match = run(match, 700000, 'B1 ten');
  assert.deepEqual(countdownState(match, 760000), { period: 2, left: 600000, running: true, perHalf: true });
  // Over time the left goes negative.
  assert.equal(countdownState(match, 700000 + 700000).left, -40000);
});

test('the second half starts at the halftime cycle when the rules name it (derived halftime)', () => {
  const match0 = fresh('naqt-college', 0, rules => { rules.regulation.halftimeAfter = 2; });
  let match = run(match0, 1000, 'A1 ten', 'all');
  match = run(match, 3000, 'B1 ten');
  assert.deepEqual(countdownState(match, 3500), { period: 1, left: 660000 - 2500, running: true, perHalf: true });
  match = run(match, 4000, 'all');                                   // Q2 closes: halftime, and the clock stops
  assert.deepEqual(match.clock, [{ type: 'start', at: 1000 }, { type: 'stop', at: 4000 }]);
  assert.deepEqual(countdownState(match, 7000), { period: 2, left: 660000, running: false, perHalf: true });
  match = run(match, 10000, 'A1 ten');
  assert.deepEqual(countdownState(match, 70000), { period: 2, left: 600000, running: true, perHalf: true });
});

test('the second half starts after the halftime stop, not at the closing entry\'s restart', () => {
  // NAQT college. The clock is paused when the halftime question closes, so the entry that closes it
  // restarts the clock; Halftime tapped by hand later stops it. That restart still belongs to the first half.
  //   Q1 1000 to 2000. Pause 3000. Q2 dead at 5000 (starts the clock and closes Q2). Halftime at 65000.
  //   clock: start 1000, stop 3000, start 5000, stop 65000. Q3 opens at 200000 and closes at 260000.
  let match = run(fresh('naqt-college'), 1000, 'A1 ten');
  match = run(match, 2000, 'all');
  match = run(match, 3000, pause);
  match = run(match, 5000, 'dead');
  match = run(match, 65000, { type: 'halftime' });
  assert.deepEqual(match.clock, [{ type: 'start', at: 1000 }, { type: 'stop', at: 3000 }, { type: 'start', at: 5000 }, { type: 'stop', at: 65000 }]);
  // Nobody has started the second half: all 660000 is left, and stays so until Q3's first entry.
  for (const now of [65000, 100000, 199000]) {
    assert.deepEqual(countdownState(match, now), { period: 2, left: 660000, running: false, perHalf: true }, `at ${now}`);
  }
  match = run(match, 200000, 'A1 ten');
  assert.deepEqual(countdownState(match, 200000), { period: 2, left: 660000, running: true, perHalf: true });
  assert.equal(countdownState(match, 230000).left, 630000);
  match = run(match, 260000, 'all');
  const time = summaryOf(match);
  assert.equal(time.game, 259000);                                   // 1000 to 260000
  assert.deepEqual(time.halves, [4000, 60000]);                      // 1000 to Q2's close at 5000; 200000 to 260000
  assert.equal(time.average, 259000 / 3);
});

test('a game countdown is one period', () => {
  let match = run(fresh('uc'), 0, start);
  match = run(match, 1000, 'A1 ten');
  assert.deepEqual(countdownState(match, 600000), { period: 1, left: 1560000 - 600000, running: true, perHalf: false });
  match = run(match, 700000, { type: 'clock', run: false });
  assert.deepEqual(countdownState(match, 900000), { period: 1, left: 1560000 - 700000, running: false, perHalf: false });
  assert.equal(countdownState(fresh('ukqb'), 5000), null);           // no countdown in these rules
});

test('a timeout takes 30 s off the time used', () => {
  let match = run(fresh('naqt-college'), 0, start);
  match = run(match, 100000, timeout(0));
  assert.deepEqual(match.markers, [{ type: 'timeout', team: 0, afterCycleId: null, at: 100000 }]);
  assert.equal(countdownState(match, 200000).left, 490000);
  // The time left stands still for the length of the timeout and never jumps up.
  assert.equal(countdownState(match, 100000).left, 560000);
  assert.equal(countdownState(match, 110000).left, 560000);
  assert.equal(countdownState(match, 130000).left, 560000);
  assert.equal(countdownState(match, 140000).left, 550000);
  // The length comes from the rules, not from a literal 30.
  const long = fresh('naqt-college', 0, rules => { rules.clock.timeoutSeconds = 45; });
  assert.equal(countdownState(run(long, 0, start, { type: 'timeout', team: 1 }), 200000).left, 660000 - (200000 - 45000));
});

test('pausing within 30 s of a timeout never makes the time left go up', () => {
  // NAQT college: 660 s a half. Start 0, timeout at 100000, Pause at 110000 (10 s into the 30 s timeout).
  // The clock stops for a timeout: the time used is the clock's run time less the run time inside the
  // timeout's window, here 100000 to 130000 (R-v2-6).
  //   now 110000: ran 110000, 10000 of it in the window: used 100000, so left 560000.
  //   now 120000 and 500000: the clock ran no more, so used is still 100000: left 560000.
  let match = run(fresh('naqt-college'), 0, start);
  match = run(match, 100000, timeout(0));
  match = run(match, 110000, pause);
  for (const now of [110000, 120000, 500000]) assert.equal(countdownState(match, now).left, 560000, `at ${now}`);
  // Start again at 500000, long after the window. Only the 10000 run inside the window is taken off:
  //   now 520000: ran 110000 + 20000 = 130000: used 130000 - 10000 = 120000, left 540000.
  //   now 530000: ran 140000: used 130000, left 530000.
  // (Version 1 of this rule took the whole 30 s off again after the restart, and gave 560000 and 550000.)
  match = run(match, 500000, start);
  assert.equal(countdownState(match, 520000).left, 540000);
  assert.equal(countdownState(match, 530000).left, 530000);
  // The left is never higher than it was a moment before, at any time sampled across the whole record.
  let before = Infinity;
  for (let now = 100000; now <= 700000; now += 5000) {
    const { left } = countdownState(match, now);
    assert.ok(left <= before, `left went up at ${now}: ${before} to ${left}`);
    before = left;
  }
});

test('a pause during a timeout is not counted twice', () => {
  // NAQT college. Start 0, timeout at 100000 (window 100000 to 130000), Pause at 105000, Start at 140000.
  // The pause already keeps the clock off for the rest of the timeout, so nothing more is taken after the restart.
  //   now 105000, 120000 and 140000: ran 105000, 5000 of it in the window: used 100000, left 560000.
  //   now 150000: ran 105000 + 10000 = 115000, still 5000 in the window: used 110000, left 550000.
  //   now 170000: ran 135000: used 130000, left 530000.
  // (Taking the 30 s off a second time after the restart would give 560000 at 150000: 10 s too high.)
  let match = run(fresh('naqt-college'), 0, start);
  match = run(match, 100000, timeout(1));
  match = run(match, 105000, pause);
  match = run(match, 140000, start);
  for (const now of [105000, 120000, 140000]) assert.equal(countdownState(match, now).left, 560000, `at ${now}`);
  assert.equal(countdownState(match, 150000).left, 550000);
  assert.equal(countdownState(match, 170000).left, 530000);
});

test('two timeouts within 30 s of each other never make the time left go up', () => {
  // NAQT college, clock running from 0, timeouts at 100000 and 110000: the windows overlap and count once,
  // as one stretch from 100000 to 140000.
  //   now 100000, 110000, 120000 and 140000: ran that long, less the time since 100000: used 100000, left 560000.
  //   now 150000: used 150000 - 40000 = 110000, left 550000.
  let match = run(fresh('naqt-college'), 0, start);
  match = run(match, 100000, timeout(0));
  match = run(match, 110000, timeout(1));
  for (const now of [100000, 110000, 120000, 140000]) assert.equal(countdownState(match, now).left, 560000, `at ${now}`);
  assert.equal(countdownState(match, 150000).left, 550000);
  let before = Infinity;
  for (let now = 90000; now <= 300000; now += 2500) {
    const { left } = countdownState(match, now);
    assert.ok(left <= before, `left went up at ${now}: ${before} to ${left}`);
    before = left;
  }
});

test('a timeout while the clock is stopped, or in the first half, takes nothing off the second', () => {
  let match = run(fresh('naqt-college'), 0, start);
  match = run(match, 50000, pause);
  match = run(match, 100000, timeout(1));                            // clock stopped: not counted
  match = run(match, 150000, start);
  assert.equal(countdownState(match, 200000).left, 660000 - 100000);
  // A first-half timeout is not counted in the second half.
  let halves = run(fresh('naqt-college'), 0, start);
  halves = run(halves, 1000, 'A1 ten');
  halves = run(halves, 2000, 'all');
  halves = run(halves, 100000, timeout(0));
  halves = run(halves, 600000, { type: 'halftime' });
  halves = run(halves, 700000, 'B1 ten');
  assert.equal(countdownState(halves, 760000).left, 600000);
});

test('countdown survives a reload', () => {
  let match = run(fresh('naqt-college'), 0, start);
  match = run(match, 1000, 'A1 ten', 'all');
  match = run(match, 100000, timeout(0));
  match = run(match, 600000, { type: 'halftime' });
  match = run(match, 700000, 'B1 ten');
  match = run(match, 720000, timeout(1));
  const now = 800000;
  const reloaded = JSON.parse(JSON.stringify(match));
  const opened = parseBackup(JSON.stringify(match)).match;
  assert.deepEqual(countdownState(match, now), { period: 2, left: 660000 - (100000 - 30000), running: true, perHalf: true });
  assert.deepEqual(countdownState(reloaded, now), countdownState(match, now));
  assert.deepEqual(countdownState(opened, now), countdownState(match, now));
  assert.equal(elapsed(reloaded, now), elapsed(match, now));
});

test('game length, half lengths and average', () => {
  // UK quizbowl: cycle k opens at 60000 (k - 1) with A1's neg and closes at 60000 k with a dead tossup.
  let match = fresh('ukqb');
  for (let k = 1; k <= 20; k++) {
    match = run(match, 60000 * (k - 1), 'A1 neg');
    match = run(match, 60000 * k, 'dead');
  }
  assert.deepEqual(match.clock, [{ type: 'start', at: 0 }, { type: 'stop', at: 600000 }, { type: 'start', at: 600000 }]);
  const time = summaryOf(match);
  assert.equal(time.game, 1200000);
  assert.deepEqual(time.halves, [600000, 600000]);
  assert.equal(time.average, 60000);
  assert.deepEqual(time.closedAt, Array.from({ length: 20 }, (_, i) => 60000 * (i + 1)));
  assert.deepEqual(time.timeouts, []);
  assert.deepEqual(match.cycles.map(c => c.openedAt), Array.from({ length: 20 }, (_, i) => 60000 * i));
});

test('half lengths when halftime was tapped, and when the clock never stopped', () => {
  // NAQT: Q1 1000 to 2000, Halftime tapped at 5000, Q2 8000 to 9000. The first half ends where its last cycle closed.
  let match = run(fresh('naqt-college'), 1000, 'A1 ten');
  match = run(match, 2000, 'all');
  match = run(match, 5000, { type: 'halftime' });
  match = run(match, 8000, 'B1 ten');
  match = run(match, 9000, 'all');
  const time = summaryOf(match);
  assert.equal(time.game, 8000);
  assert.deepEqual(time.halves, [1000, 1000]);
  assert.equal(time.average, 4000);
  // Halftime reached with the clock still running (the rules changed after the play): the second half
  // runs from the halftime cycle's close.
  let plain = fresh('ukqb', 0, rules => { rules.regulation.halftimeAfter = null; });
  for (let k = 1; k <= 12; k++) {
    plain = run(plain, 10000 * (k - 1), 'A1 neg');
    plain = run(plain, 10000 * k, 'dead');
  }
  assert.equal(summaryOf(plain).halves, null);                        // no halftime in these rules
  plain = run(plain, 130000, { type: 'setRules', rules: testRules('ukqb') });
  assert.equal(derive(plain).phase.halftimeAfterCycleId, 'c10');
  assert.equal(clockRunning(plain), true);
  assert.deepEqual(summaryOf(plain).halves, [100000, 20000]);
  assert.equal(summaryOf(plain).game, 120000);
});

test('an old record has no clock', () => {
  const records = JSON.parse(readFileSync(new URL('./fixtures/match-1.0.4.json', import.meta.url), 'utf8'));
  for (const record of records) {
    assert.equal('clock' in record, false, 'the fixture is a true 1.0.4 record');
    const { match } = parseBackup(JSON.stringify(record));
    assert.deepEqual(match.clock, []);
    assert.deepEqual(match.rules.clock, { countdown: null, timeoutSeconds: 30, timeoutsPerTeam: null, source: '' });
    assert.ok(match.cycles.every(c => c.openedAt === null && c.closedAt === null));
    assert.equal(clockRunning(match), false);
    assert.equal(elapsed(match, 1760000000000), null);
    assert.equal(countdownState(match, 1760000000000), null);
    assert.equal(timeoutsUsed(match, 0), 0);
    const time = summaryOf(match);
    assert.equal(time.game, null);
    assert.equal(time.average, null);
    assert.ok((time.halves ?? [null, null]).every(x => x === null));
    assert.deepEqual(time.closedAt, match.cycles.map(() => null));
    assert.deepEqual(time.timeouts, []);
    assert.equal(formatLength(time.game), 'not recorded');
  }
  // It carries on with the clock from here: old cycles stay not recorded, the new one is stamped.
  const { match } = parseBackup(JSON.stringify(records[0]));
  const carried = run(match, 1760000000000, 'dead');
  assert.deepEqual(carried.clock, [{ type: 'start', at: 1760000000000 }]);
  const last = carried.cycles.at(-1);
  assert.deepEqual([last.openedAt, last.closedAt], [1760000000000, 1760000000000]);
  assert.ok(carried.cycles.slice(0, -1).every(c => c.openedAt === null && c.closedAt === null));
});

test('defaults are filled in when a record is read, and what is there is left alone', () => {
  const bare = JSON.parse(JSON.stringify(fresh('naqt-college')));
  delete bare.clock; delete bare.rules.clock;
  bare.cycles = [{ id: 'c1', type: 'normal', buzzes: [], lostTurn: [], dead: true, noBonus: false, bonus: null, bonusNumberOverride: null, allowAfterTime: null, note: '' }];
  const filled = parseBackup(JSON.stringify(bare)).match;
  assert.deepEqual(filled.clock, []);
  assert.deepEqual(filled.rules.clock, { countdown: null, timeoutSeconds: 30, timeoutsPerTeam: null, source: '' });
  assert.deepEqual([filled.cycles[0].openedAt, filled.cycles[0].closedAt], [null, null]);
  const kept = JSON.parse(JSON.stringify(run(fresh('naqt-college'), 7000, 'dead')));
  const same = parseBackup(JSON.stringify(kept)).match;
  assert.deepEqual(same, kept);
  assert.deepEqual(same.rules.clock.countdown, { length: 660, per: 'half' });
  assert.deepEqual([same.cycles[0].openedAt, same.cycles[0].closedAt], [7000, 7000]);
  // The saved-match path fills them in too, not only a backup file.
  const store = memoryStore();
  store.setItem(matchKey(bare.id), JSON.stringify(bare));
  assert.deepEqual(loadMatch(bare.id, store).clock, []);
  assert.deepEqual(loadMatch(bare.id, store).rules.clock, defaultClockRules());
  const live = run(fresh('naqt-college'), 7000, 'dead', timeout(0));
  saveMatch(live, store);
  assert.deepEqual(loadMatch(live.id, store), live);
});

test('an edit keeps a cycle\'s stamps; an inserted cycle has none', () => {
  let match = run(fresh('ukqb'), 5000, 'A1 ten');
  match = run(match, 9000, 'all');
  const stopped = run(match, 9500, pause);
  // The editor's replacement carries other stamps, but the cycle keeps its own.
  const replaced = run(stopped, 50000, { type: 'replaceCycle', cycleId: 'c1', cycle: { ...match.cycles[0], openedAt: 1, closedAt: 2, note: 'edited' } });
  assert.deepEqual([replaced.cycles[0].openedAt, replaced.cycles[0].closedAt, replaced.cycles[0].note], [5000, 9000, 'edited']);
  const bare = run(stopped, 50000, { type: 'replaceCycle', cycleId: 'c1', cycle: { dead: true } });
  assert.deepEqual([bare.cycles[0].openedAt, bare.cycles[0].closedAt], [5000, 9000]);
  const inserted = run(stopped, 60000, { type: 'insertCycle', beforeCycleId: 'c1' });
  assert.deepEqual([inserted.cycles[0].openedAt, inserted.cycles[0].closedAt], [null, null]);
  assert.deepEqual([inserted.cycles[1].openedAt, inserted.cycles[1].closedAt], [5000, 9000]);
  // No edit starts the clock, stops it or stamps a close.
  for (const edited of [replaced, bare, inserted, run(stopped, 70000, { type: 'note', cycleId: 'c1', text: 'x' }),
    run(stopped, 70000, { type: 'deleteCycle', cycleId: 'c1' }), run(stopped, 70000, { type: 'setRules', rules: testRules('acf') })]) {
    assert.deepEqual(edited.clock, stopped.clock);
  }
  // An edit that closes the open cycle does not stamp it either.
  let open = run(fresh('ukqb'), 1000, 'A1 ten');
  open = run(open, 2000, { type: 'replaceCycle', cycleId: 'c1', cycle: { dead: true } });
  assert.equal(derive(open).cycles[0].closed, true);
  assert.equal(open.cycles[0].closedAt, null);
  assert.equal(open.cycles[0].openedAt, 1000);
  assert.equal(summaryOf(run(stopped, 60000, { type: 'insertCycle', beforeCycleId: 'c1' })).closedAt[0], null);
});

test('a second timeout is recorded', () => {
  // The limit is the page\'s question, not a refusal.
  let match = fresh('ukqb');
  match = run(match, 10000, timeout(0));
  match = run(match, 20000, timeout(0));
  assert.deepEqual(match.markers, [
    { type: 'timeout', team: 0, afterCycleId: null, at: 10000 },
    { type: 'timeout', team: 0, afterCycleId: null, at: 20000 },
  ]);
  assert.equal(timeoutsUsed(match, 0), 2);
  assert.equal(timeoutsUsed(match, 1), 0);
  assert.equal(derive(match).scores[0], 0);                           // a timeout changes no score
  assert.equal(match.rev, 2);                                         // and is one undoable version
});

test('a timeout sits after the last closed question, and moves with it', () => {
  let match = run(fresh('ukqb'), 1000, 'A1 ten', 'all');             // Q1 closed
  match = run(match, 3000, timeout(1));
  match = run(match, 4000, 'B1 ten');                                  // Q2 open
  match = run(match, 5000, timeout(0));
  assert.deepEqual(match.markers.map(m => m.afterCycleId), ['c1', 'c1']);
  assert.deepEqual(summaryOf(match).timeouts, [{ team: 1, afterNumber: 1 }, { team: 0, afterNumber: 1 }]);
  assert.deepEqual(summaryOf(run(fresh('ukqb'), 1000, timeout(0))).timeouts, [{ team: 0, afterNumber: 0 }]);
  // Deleting the question a timeout follows keeps the timeout, now before the first question.
  const deleted = run(match, 6000, { type: 'deleteCycle', cycleId: 'c1' });
  assert.deepEqual(deleted.markers.map(m => [m.type, m.afterCycleId]), [['timeout', null], ['timeout', null]]);
  assert.equal(timeoutsUsed(deleted, 0), 1);
  assert.equal(timeoutsUsed(deleted, 1), 1);
  // Inserting a question before it leaves the timeout after its own question.
  const inserted = run(match, 6000, { type: 'insertCycle', beforeCycleId: 'c1' });
  assert.deepEqual(summaryOf(inserted).timeouts, [{ team: 1, afterNumber: 2 }, { team: 0, afterNumber: 2 }]);
});

test('a timeout and the clock actions never change a score or a stamp', () => {
  const before = run(fresh('ukqb'), 1000, 'A1 ten');
  const after = run(before, 2000, timeout(1), pause, start);
  assert.deepEqual(derive(after).scores, derive(before).scores);
  assert.deepEqual(after.cycles, before.cycles);
});

test('formatLength', () => {
  assert.equal(formatLength(754000), '12:34');
  assert.equal(formatLength(0), '0:00');
  assert.equal(formatLength(null), 'not recorded');
  assert.equal(formatLength(-12000), '+0:12');
  assert.equal(formatLength(1560000), '26:00');
  assert.equal(formatLength(5000), '0:05');
  assert.equal(formatLength(6000000), '100:00');
});
