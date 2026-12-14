import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, derive, ruleChangeDiff, RefusedError } from '../engine.js';
import { play } from './helpers.mjs';

test('editing cycle 3 of 20 keeps cycles 4 to 20 and reworks scores', () => {
  const steps = Array.from({ length: 20 }, () => ['A1 ten', 'all']).flat();
  let { match } = play('ukqb', steps);
  const c3 = match.cycles[2];
  match = applyAction(match, { type: 'replaceCycle', cycleId: c3.id,
    cycle: { ...c3, buzzes: [{ team: 1, seat: 0, result: 'ten' }] } }, 2);
  const d = derive(match);
  assert.equal(match.cycles.length, 20); assert.deepEqual(d.scores, [19 * 40, 40]);
});
test('inserting before the halftime cycle moves halftime with its cycle', () => {
  let { match } = play('ukqb', ['dead', 'dead', 'half', 'dead']);
  const marked = match.markers[0].afterCycleId;
  match = applyAction(match, { type: 'insertCycle', beforeCycleId: match.cycles[0].id }, 2);
  assert.equal(match.markers[0].afterCycleId, marked); assert.equal(match.cycles[2].id, marked);
});
test('UC: editing the dead picture cycle to correct puts later cycles on their own sets', () => {
  let { match } = play('uc', ['type picture', 'dead', 'A1 ten', 'all']);
  const c1 = match.cycles[0];
  match = applyAction(match, { type: 'replaceCycle', cycleId: c1.id,
    cycle: { ...c1, dead: false, buzzes: [{ team: 1, seat: 0, result: 'ten' }],
             bonus: { parts: [{ ctrl: 'got', other: null }, { ctrl: 'got', other: null }, { ctrl: 'got', other: null }],
                      total: null, passedRest: false } } }, 2);
  assert.equal(derive(match).cycles[1].bonusNumber, 2);
});
test('an edit that ends the match earlier flags later cycles, never deletes them', () => {
  let { match } = play('ukqb', [...Array(20).fill('dead'), 'dead', 'A1 ten']);
  const ot1 = match.cycles[20];
  match = applyAction(match, { type: 'replaceCycle', cycleId: ot1.id,
    cycle: { ...ot1, dead: false, buzzes: [{ team: 1, seat: 0, result: 'ten' }] } }, 2);
  assert.equal(match.cycles.length, 22); assert.ok(derive(match).cycles[21].flags.includes('after-end'));
});
test('rule change diff lists exactly the scores that move', () => {
  const { match } = play('ukqb', ['A1 power', 'all']);
  const next = { ...match.rules, tossup: { ...match.rules.tossup, power: 20 } };
  assert.deepEqual(ruleChangeDiff(match, next).map(x => [x.before, x.after]), [[45, 50]]);
});
test('replaceCycle refuses an impossible cycle', () => {
  const { match } = play('ukqb', ['A1 ten', 'all']);
  const c = match.cycles[0];
  assert.throws(() => applyAction(match, { type: 'replaceCycle', cycleId: c.id,
    cycle: { ...c, buzzes: [...c.buzzes, { team: 1, seat: 0, result: 'ten' }] } }, 2), /second-correct/);
});

// ---- Fixes from an earlier review ------------------------------------------

test('a buzz allowed after time stores no lost turn, so editing it to the other team\'s buzz is not refused', () => {
  let { match, d } = play('uc', ['A1 ten', 'all', 'time allow', 'B1 neg']);
  const c2 = match.cycles[1];
  assert.deepEqual(c2.lostTurn, []); assert.equal(d.cycles[1].closed, true); assert.equal(d.open.stage, 'awaitingEnd');
  match = applyAction(match, { type: 'replaceCycle', cycleId: c2.id,
    cycle: { ...c2, buzzes: [{ team: 0, seat: 0, result: 'neg' }] } }, 5);
  const edited = derive(match);
  assert.deepEqual(edited.scores, [20, 0]); assert.equal(edited.cycles[1].closed, true);
  assert.equal(edited.open.stage, 'awaitingEnd');
});
test('a tie ended by hand with no overtime played has no overtime phase', () => {
  const { d } = play('ukqb', [...Array(20).fill('dead'), 'end']);
  assert.equal(d.phase.ended, true); assert.equal(d.phase.overtime, null); assert.equal(d.open.stage, 'ended');
  assert.equal(d.phase.regulationOver, true);                 // regulation ended where the match did
  assert.deepEqual(play('ukqb', [...Array(20).fill('dead'), 'dead', 'end']).d.phase.overtime, { mode: 'suddenDeath', index: 1 });
});
// R20 still holds: a starter that already has a buzz in when time is called waits for the one allowed buzz.
test('a starter with a buzz in when time is called still waits for the allowed buzz', () => {
  const { d } = play('uc', ['A1 neg', 'time allow']);
  assert.equal(d.cycles[0].closed, false); assert.equal(d.open.afterTimeBuzz, true);
  assert.deepEqual(d.open.liveTeams, [false, true]);
});

// ---- Additions beyond the brief: the refusals, flags and record shape the editor relies on ----

const shortTeams = { teams: [{ name: 'Team A', seats: ['A1', 'A2', 'A3', ''], captain: null },
                             { name: 'Team B', seats: ['B1', 'B2', 'B3', 'B4'], captain: null }] };
const set = (...marks) => ({ parts: marks.map(([ctrl, other = null]) => ({ ctrl, other })), total: null, passedRest: false });
const allGot = set(['got'], ['got'], ['got']);

// The refusal code for replacing cycle `index` of the match `steps` play to, with `changes` laid
// over its own fields; undefined when the replacement is accepted.
function replaced(presetId, steps, index, changes, opts) {
  const { match } = play(presetId, steps, opts);
  const cycle = match.cycles[index];
  try {
    applyAction(match, { type: 'replaceCycle', cycleId: cycle.id, cycle: { ...cycle, ...changes } }, 99);
    return undefined;
  } catch (e) {
    if (e instanceof RefusedError) return e.code;
    throw e;
  }
}
const buzz = (team, seat, result, clue) => (clue === undefined ? { team, seat, result } : { team, seat, result, clue });

test('replaceCycle refuses the starter entries live play refuses', () => {
  assert.equal(replaced('acf', ['A1 ten', 'all'], 0, { buzzes: [buzz(0, 0, 'power')] }), 'powers-off');
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { buzzes: [buzz(0, 3, 'ten')] }, shortTeams), 'empty-seat');
  assert.equal(replaced('ukqb', ['A1 neg', 'B1 neg'], 0, { buzzes: [buzz(0, 0, 'neg'), buzz(0, 1, 'neg')] }), 'team-already-buzzed');
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { buzzes: [buzz(0, 0, 'ten'), buzz(1, 0, 'neg')] }), 'buzz-after-correct');
  assert.equal(replaced('ukqb', ['lost A'], 0, { lostTurn: [0, 0] }), 'team-lost-turn');
  assert.equal(replaced('ukqb', ['A1 neg', 'B1 neg'], 0, { lostTurn: [0] }), 'team-already-buzzed');
  assert.equal(replaced('ukqb', ['lost A', 'B1 ten', 'all'], 0, {}), undefined);      // a lost turn may come before a correct answer
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { dead: true }), 'starter-answered');
  assert.equal(replaced('ukqb', ['dead'], 0, { type: 'music' }), 'starter-types-off');
  assert.equal(replaced('uc', ['dead'], 0, { type: 'opera' }), 'bad-action');
  assert.equal(replaced('ukqb', ['dead'], 0, { id: 'c7' }), 'bad-action');               // a cycle keeps its id
  assert.equal(replaced('ukqb', ['dead'], 0, { buzzes: 'A1 ten' }), 'bad-action');
  assert.equal(replaced('ukqb', ['dead'], 0, { buzzes: [buzz(2, 0, 'ten')] }), 'bad-action');
  assert.equal(replaced('ukqb', ['dead'], 0, { dead: 'yes' }), 'bad-action');
  const { match } = play('ukqb', ['dead']);
  assert.throws(() => applyAction(match, { type: 'replaceCycle', cycleId: 'c9', cycle: match.cycles[0] }, 2), /no-such-cycle/);
});
test('replaceCycle refuses the bonus entries live play refuses', () => {
  assert.equal(replaced('ukqb', ['A1 neg', 'B1 neg'], 0, { bonus: allGot }), 'no-open-bonus');
  assert.equal(replaced('ukqb', [...Array(20).fill('dead'), 'A1 ten'], 20, { bonus: allGot }), 'no-open-bonus'); // overtime: no bonus
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { bonus: set(['got'], ['got'], ['got'], ['got']) }), 'too-many-parts');
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { bonus: set(['missed', 'got'], ['got'], ['got']) }), 'part-not-offered');
  assert.equal(replaced('sc', ['A1 ten', 'all'], 0, { bonus: set(['missed', 'got'], ['got'], ['got']) }), undefined);
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { bonus: set(['got'], ['passed'], ['passed']) }), 'pass-rest-off');
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { bonus: set(['got'], ['wrong'], ['got']) }), 'bad-action');
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { bonus: { ...set([null], [null], [null]), total: 35 } }), 'total-out-of-range');
  assert.equal(replaced('sc', ['A1 ten', 'all'], 0, { bonus: { ...set([null], [null], [null]), total: 10 } }), 'total-not-with-bounce');
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { bonus: { ...allGot, total: 20 } }), 'bad-action'); // a total or marks, not both
  assert.equal(replaced('ukqb', ['A1 ten', 'all'], 0, { bonusNumberOverride: 0 }), 'bad-action');
  // Pass rest where the rules allow it, with passedRest worked out from the parts.
  const { match } = play('naqt-college', ['A1 ten', 'all']);
  const next = applyAction(match, { type: 'replaceCycle', cycleId: 'c1',
    cycle: { ...match.cycles[0], bonus: { ...set(['got'], ['passed'], ['passed']), passedRest: false } } }, 3);
  assert.equal(next.cycles[0].bonus.passedRest, true); assert.deepEqual(derive(next).scores, [20, 0]);
});
test('replaceCycle refuses the trivia entries that rest on the cycle alone', () => {
  assert.equal(replaced('ukqb', ['dead'], 0, { format: 'jackpot' }), 'trivia-off');
  assert.equal(replaced('consensus', ['dead'], 0, { format: 'bingo' }), 'unknown-format');
  assert.equal(replaced('gradwrite', ['dead'], 0, { format: 'streak' }), 'format-not-in-rules');
  assert.equal(replaced('gradwrite', ['dead'], 0, { format: 'split', eligible: [[0, 1, 2], [2, 3]] }), 'split-seats');
  assert.equal(replaced('gradwrite', ['split A12 B34', 'A1 ten'], 0, { buzzes: [buzz(0, 2, 'ten')] }), 'not-on-this-set');
  assert.equal(replaced('consensus', ['format streak', 'streak A1 2', 'dead'], 0, { buzzes: [buzz(0, 0, 'ten')] }), 'use-streak');
  assert.equal(replaced('consensus', ['dead'], 0, { streak: [{ team: 0, seat: 0, answers: 2, wrong: false }] }), 'not-a-streak');
  const jackpot = ['format jackpot', 'A1 wrong', 'clue', 'B1 ten'];
  assert.equal(replaced('consensus', jackpot, 0, { buzzes: [buzz(0, 0, 'wrong', 0), buzz(0, 1, 'ten', 0)] }), 'clue-already-tried');
  assert.equal(replaced('consensus', jackpot, 0, { buzzes: [buzz(0, 0, 'wrong', 0), buzz(0, 1, 'wrong', 1)], lostTurn: [0] }),
               'jackpot-twice');
  assert.equal(replaced('consensus', jackpot, 0, { buzzes: [buzz(0, 0, 'wrong', 0), buzz(1, 0, 'ten', 4)] }), 'bad-action');
  assert.equal(replaced('consensus', jackpot, 0, { lostTurn: [0] }), undefined);       // lost its turn after one try
});
test('replaceCycle flags, never refuses, the Double Jump lock and jail', () => {
  const dj = play('consensus', ['format doubleJump1', 'A1 ten', 'A2 ten']).match;
  const locked = applyAction(dj, { type: 'replaceCycle', cycleId: 'c2', cycle: { ...dj.cycles[1], buzzes: [buzz(1, 0, 'ten')] } }, 4);
  assert.deepEqual(derive(locked).cycles[1].flags, ['double-jump-locked']); assert.deepEqual(derive(locked).scores, [10, 10]);
  const lost = applyAction(dj, { type: 'replaceCycle', cycleId: 'c2', cycle: { ...dj.cycles[1], buzzes: [], lostTurn: [1] } }, 4);
  assert.deepEqual(derive(lost).cycles[1].flags, ['double-jump-locked']);
  const jb = play('consensus', ['format jailbreak', 'A1 ten', 'A2 ten']).match;
  const jailed = applyAction(jb, { type: 'replaceCycle', cycleId: 'c2', cycle: { ...jb.cycles[1], buzzes: [buzz(0, 0, 'ten')] } }, 4);
  assert.deepEqual(derive(jailed).cycles[1].flags, ['jailed']);
});
test('replaceCycle fills in missing fields, drops unknown ones and keeps format fields only for their format', () => {
  const { match } = play('ukqb', ['dead', 'dead']);
  const next = applyAction(match, { type: 'replaceCycle', cycleId: 'c1',
    cycle: { buzzes: [{ team: 0, seat: 1, result: 'neg', clue: 2, extra: 1 }], stray: true } }, 3);
  assert.deepEqual(next.cycles[0], {
    id: 'c1', type: 'normal', format: 'normal', clue: 0, streak: [], eligible: null,
    buzzes: [{ team: 0, seat: 1, result: 'neg' }], lostTurn: [], dead: false, noBonus: false, bonus: null,
    bonusNumberOverride: null, allowAfterTime: null, note: '',
    openedAt: 1, closedAt: 1,                                  // the replaced cycle's own times (v2 3.1)
    protests: [], thrownOut: [],                               // the cycle's own lists, kept by Save (v2 5)
  });
  assert.deepEqual(derive(next).scores, [-5, 0]);
  const trivia = play('consensus', ['format jackpot', 'clue', 'dead']).match;
  const mystery = applyAction(trivia, { type: 'replaceCycle', cycleId: 'c1',
    cycle: { ...trivia.cycles[0], format: 'mystery', eligible: [[0], [1]] } }, 4).cycles[0];
  assert.deepEqual([mystery.format, mystery.clue, mystery.eligible], ['mystery', 0, null]);
});
test('a correct starter given without its set gets a bare one, as a live correct buzz opens', () => {
  const { match } = play('ukqb', ['dead', 'dead']);
  const next = applyAction(match, { type: 'replaceCycle', cycleId: 'c2',
    cycle: { ...match.cycles[1], dead: false, buzzes: [buzz(0, 0, 'ten')] } }, 3);
  assert.deepEqual(next.cycles[1].bonus, set([null], [null], [null]));
  const d = derive(next);
  assert.equal(d.open.stage, 'bonus'); assert.equal(d.open.cycleId, 'c2'); assert.deepEqual(d.scores, [10, 0]);
});
test('edits never change the match passed in, and the record keeps its own copy of a replaced cycle', () => {
  const { match } = play('ukqb', ['A1 ten', 'all', 'dead']);
  const before = structuredClone(match);
  const cycle = structuredClone(match.cycles[0]);
  const next = applyAction(match, { type: 'replaceCycle', cycleId: 'c1', cycle }, 4);
  cycle.buzzes[0].result = 'neg'; cycle.bonus.parts[0].ctrl = 'missed';
  assert.deepEqual(next.cycles[0], before.cycles[0]); assert.equal(next.rev, match.rev + 1);
  const rules = { ...match.rules, tossup: { ...match.rules.tossup, ten: 20 } };
  for (const action of [{ type: 'deleteCycle', cycleId: 'c1' }, { type: 'insertCycle', beforeCycleId: 'c1' },
                        { type: 'note', cycleId: 'c1', text: 'x' }, { type: 'setRules', rules }]) {
    applyAction(match, action, 5);
  }
  assert.deepEqual(match, before);
});
test('delete: later cycles stay and renumber; a marker on it moves to the cycle before, or goes', () => {
  const { match } = play('ukqb', ['dead', 'A1 ten', 'all', 'half', 'B1 ten', 'all']);
  const next = applyAction(match, { type: 'deleteCycle', cycleId: 'c2' }, 7);
  assert.deepEqual(next.cycles.map(c => c.id), ['c1', 'c3']);
  assert.deepEqual(next.markers, [{ type: 'halftime', afterCycleId: 'c1' }]);
  const d = derive(next);
  assert.deepEqual(d.scores, [0, 40]); assert.equal(d.cycles[1].number, 2); assert.equal(d.cycles[1].bonusNumber, 1);
  const first = applyAction(play('ukqb', ['dead', 'half', 'dead']).match, { type: 'deleteCycle', cycleId: 'c1' }, 4);
  assert.deepEqual(first.markers, []); assert.deepEqual(first.cycles.map(c => c.id), ['c2']);
  assert.throws(() => applyAction(match, { type: 'deleteCycle', cycleId: 'c9' }, 7), /no-such-cycle/);
});
test('insert: a dead cycle with the next id before the one named, and the open cycle stays open', () => {
  const { match } = play('ukqb', ['A1 ten', 'all', 'B1 ten']);
  const next = applyAction(match, { type: 'insertCycle', beforeCycleId: 'c2' }, 4);
  assert.deepEqual(next.cycles.map(c => c.id), ['c1', 'c3', 'c2']); assert.equal(next.nextCycleNo, 4);
  assert.deepEqual(next.cycles[1], {
    id: 'c3', type: 'normal', format: 'normal', clue: 0, streak: [], eligible: null,
    buzzes: [], lostTurn: [], dead: true, noBonus: false, bonus: null,
    bonusNumberOverride: null, allowAfterTime: null, note: '',
    openedAt: null, closedAt: null,                            // an inserted cycle has no times (v2 3.1)
    protests: [], thrownOut: [],                               // and no protests or thrown-out questions (v2 5)
  });
  const d = derive(next);
  assert.equal(d.open.stage, 'bonus'); assert.equal(d.open.cycleId, 'c2'); assert.deepEqual(d.scores, [40, 10]);
  assert.throws(() => applyAction(match, { type: 'insertCycle', beforeCycleId: 'c9' }, 4), /no-such-cycle/);
});
test('note: free text on a cycle, changing no score', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'dead']);
  const next = applyAction(match, { type: 'note', cycleId: 'c1', text: 'protest upheld' }, 4);
  assert.equal(next.cycles[0].note, 'protest upheld'); assert.deepEqual(derive(next).scores, d.scores);
  assert.throws(() => applyAction(match, { type: 'note', cycleId: 'c1', text: 7 }, 4), /bad-action/);
  assert.throws(() => applyAction(match, { type: 'note', cycleId: 'c9', text: 'x' }, 4), /no-such-cycle/);
});
test('setRules: the record keeps its own full copy of the new rules, and every score is reworked', () => {
  const { match } = play('ukqb', ['A1 power', 'all']);
  const rules = structuredClone(match.rules); rules.tossup.power = 20;
  const next = applyAction(match, { type: 'setRules', rules }, 3);
  rules.tossup.power = 99;
  assert.equal(next.rules.tossup.power, 20); assert.deepEqual(derive(next).scores, [50, 0]);
  assert.throws(() => applyAction(match, { type: 'setRules', rules: null }, 3), /bad-action/);
  assert.throws(() => applyAction(match, { type: 'setRules', rules: { ...match.rules, bonus: null } }, 3), /bad-action/);
  assert.throws(() => applyAction(match, { type: 'setRules', rules: { ...match.rules, trivia: undefined } }, 3), /bad-action/);
});
test('ruleChangeDiff: labelled by team, empty when nothing moves, one entry per team that moves', () => {
  const { match } = play('ukqb', ['A1 power', 'all', 'B1 ten', 'parts 1 0 0']);
  const halves = { ...match.rules, regulation: { ...match.rules.regulation, halftimeAfter: 5 } };
  assert.deepEqual(ruleChangeDiff(match, halves), []);
  const fives = { ...match.rules, bonus: { ...match.rules.bonus, partValue: 5 } };
  assert.deepEqual(ruleChangeDiff(match, fives), [
    { label: 'Team A', before: 45, after: 30 }, { label: 'Team B', before: 20, after: 15 }]);
  assert.deepEqual(match.rules.bonus.partValue, 10);                     // the match is not changed
});
test('edit actions still work once the match has ended', () => {
  const { match } = play('ukqb', ['A1 ten', 'all', 'end']);
  const next = applyAction(match, { type: 'replaceCycle', cycleId: 'c1',
    cycle: { ...match.cycles[0], buzzes: [buzz(1, 0, 'ten')] } }, 4);
  const d = derive(next);
  assert.deepEqual(d.scores, [0, 40]); assert.equal(d.open.stage, 'ended');
  assert.equal(applyAction(next, { type: 'note', cycleId: 'c1', text: 'corrected' }, 5).cycles[0].note, 'corrected');
});
test('cycles after a derived end of match are kept and flagged, and left out of the score', () => {
  // Overtime decided a cycle earlier than it was played.
  let { match } = play('ukqb', [...Array(20).fill('dead'), 'dead', 'A1 ten']);
  match = applyAction(match, { type: 'replaceCycle', cycleId: 'c21',
    cycle: { ...match.cycles[20], dead: false, buzzes: [buzz(1, 0, 'ten')] } }, 23);
  const decided = derive(match);
  assert.deepEqual(decided.scores, [0, 10]); assert.equal(decided.phase.ended, true);
  assert.deepEqual(decided.cycles[21].total, [10, 0]); assert.deepEqual(decided.cycles[21].running, [0, 10]);
  assert.deepEqual(decided.cycles.map(c => c.flags.length), [...Array(21).fill(0), 1]);
  // Regulation now ends with the scores apart, so the overtime starter after it should not have been played.
  ({ match } = play('ukqb', [...Array(20).fill('dead'), 'A1 ten']));
  match = applyAction(match, { type: 'replaceCycle', cycleId: 'c5',
    cycle: { ...match.cycles[4], dead: false, buzzes: [buzz(1, 0, 'ten')], bonus: set(['got'], ['missed'], ['missed']) } }, 22);
  const apart = derive(match);
  assert.deepEqual(apart.scores, [0, 20]); assert.deepEqual(apart.cycles[20].flags, ['after-end']);
  assert.equal(apart.cycles[20].overtime, false); assert.equal(apart.open.stage, 'awaitingEnd');
  // Ending the match by hand then leaves the flag where it is.
  const ended = derive(applyAction(match, { type: 'endMatch' }, 23));
  assert.deepEqual(ended.cycles[20].flags, ['after-end']); assert.deepEqual(ended.scores, [0, 20]);
});

// ---- Version 2, 2.3: an edit that pushes a bonus cycle into overtime ----
// An overtime starter never carries a bonus. If an edit leaves bonus marks inside overtime the
// cycle is flagged and the bonus counts for nothing; the marks stay in the record.
const threeCycles = { rules: { regulation: { length: 3, halftimeAfter: null } } };
const withRegulation = (match, length) => applyAction(match, { type: 'setRules',
  rules: { ...match.rules, regulation: { ...match.rules.regulation, length } } }, 99);
test('an edit that pushes a bonus cycle into overtime flags it and drops its bonus', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'none', 'B1 ten', 'none', 'A1 ten', 'parts 1', 'close'], threeCycles);
  assert.deepEqual(d.scores, [30, 10]); assert.equal(d.cycles[2].bonusNumber, 3);
  const after = derive(withRegulation(match, 2));
  assert.equal(after.cycles[2].overtime, true);
  assert.ok(after.cycles[2].flags.includes('bonus-in-overtime'));
  assert.equal(after.cycles[2].bonusNumber, null);
  assert.deepEqual(after.scores, [20, 10]);
  assert.deepEqual(after.cycles[2].ownBonus, [0, 0]); assert.deepEqual(after.cycles[2].total, [10, 0]);
  assert.equal(after.stats.teams[0].bonusesHeard, 1); assert.equal(after.stats.teams[0].ownBonus, 0);
  assert.equal(after.stats.teams[0].partsHeard, 3); assert.equal(after.stats.teams[0].partsGot, 0);
  // Only the cycle that is in overtime is flagged.
  assert.deepEqual(after.cycles.slice(0, 2).map(c => c.flags), [[], []]);
});
test('the marks stay in the record, so reversing the edit brings the bonus back', () => {
  const { match } = play('ukqb', ['A1 ten', 'none', 'B1 ten', 'none', 'A1 ten', 'parts 1', 'close'], threeCycles);
  const pushed = withRegulation(match, 2);
  assert.deepEqual(pushed.cycles[2].bonus, match.cycles[2].bonus);
  const back = derive(withRegulation(pushed, 3));
  assert.deepEqual(back.scores, [30, 10]); assert.deepEqual(back.cycles[2].flags, []); assert.equal(back.cycles[2].bonusNumber, 3);
});
test('a bonus still open when an edit puts its cycle into overtime does not stay open or break the screen', () => {
  // NAQT plays three overtime starters, so the cycle is not closed by a buzz that leaves the scores apart.
  const { match } = play('naqt-college', ['A1 ten', 'none', 'B1 ten', 'none', 'A1 ten'], threeCycles);
  assert.equal(derive(match).open.stage, 'bonus');
  const after = derive(withRegulation(match, 2));
  assert.ok(after.cycles[2].flags.includes('bonus-in-overtime'));
  assert.deepEqual(after.scores, [20, 10]); assert.equal(after.cycles[2].bonusNumber, null);
  assert.equal(after.cycles[2].closed, true); assert.equal(after.open.stage, 'starter'); assert.equal(after.open.bonus, null);
  assert.deepEqual(after.phase.overtime, { mode: 'threeStarters', index: 2 });
});
