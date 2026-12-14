import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, derive, RefusedError } from '../engine.js';
import { play, refused } from './helpers.mjs';

// Team A plays short: seat 4 is empty.
const shortTeams = [
  { name: 'Team A', seats: ['A1', 'A2', 'A3', ''], captain: null },
  { name: 'Team B', seats: ['B1', 'B2', 'B3', 'B4'], captain: null },
];

test('ten then bonus stage', () => {
  const { d } = play('ukqb', ['A1 ten']);
  assert.deepEqual(d.scores, [10, 0]); assert.equal(d.open.stage, 'bonus'); assert.equal(d.open.bonus.team, 0);
});
test('first team neg -5, second team wrong interruption 0 counted as wrong', () => {
  const { d } = play('ukqb', ['A1 neg', 'B2 neg']);
  assert.deepEqual(d.scores, [-5, 0]); assert.equal(d.cycles[0].buzzes[1].penalised, false);
  assert.equal(d.cycles[0].closed, true);                 // both wrong: dead
});
test('wrong after the end scores 0', () => { assert.deepEqual(play('ukqb', ['A1 wrong']).d.scores, [0, 0]); });
test('rebound power after the other team negs is 15', () => {
  assert.deepEqual(play('ukqb', ['A1 neg', 'B1 power']).d.scores, [-5, 15]);
  assert.deepEqual(play('naqt-college', ['A1 neg', 'B1 power']).d.scores, [-5, 15]);
});
test('after one team is wrong only the other team is live', () => {
  const { d } = play('ukqb', ['A1 neg']); assert.deepEqual(d.open.liveTeams, [false, true]);
});
test('PACE: power 20, interruption 0', () => {
  assert.deepEqual(play('pace', ['A1 power']).d.scores, [20, 0]);
  assert.deepEqual(play('pace', ['A1 neg']).d.scores, [0, 0]);
});
test('SC: interruption scores 0', () => { assert.deepEqual(play('sc', ['A1 neg']).d.scores, [0, 0]); });
test('UC: music never fined, picture 0, normal -5', () => {
  assert.deepEqual(play('uc', ['type music', 'A1 neg']).d.scores, [0, 0]);
  assert.deepEqual(play('uc', ['type picture', 'A1 neg']).d.scores, [0, 0]);
  assert.deepEqual(play('uc', ['A1 neg']).d.scores, [-5, 0]);
});
test('lost turn, then the other team negs: -5 and dead', () => {
  const { d } = play('ukqb', ['lost A', 'B1 neg']);
  assert.deepEqual(d.scores, [0, -5]); assert.equal(d.cycles[0].closed, true);
});
test('refusals', () => {
  assert.equal(refused('ukqb', ['lost A'], 'A1 ten'), 'team-lost-turn');
  assert.equal(refused('ukqb', ['A1 neg'], 'A2 ten'), 'team-already-buzzed');
  assert.equal(refused('acf', [], 'A1 power'), 'powers-off');
  assert.equal(refused('ukqb', [], 'A1 ten', { teams: shortTeams }), undefined); // seat 1 named
  assert.equal(refused('ukqb', [], 'A4 ten', { teams: shortTeams }), 'empty-seat'); // seat 4 empty
});
test('dead starter closes the cycle with no points', () => {
  const { d } = play('ukqb', ['dead']); assert.equal(d.cycles.length, 1); assert.equal(d.open.stage, 'starter');
});
test('applyAction never mutates and raises rev', () => {
  const m0 = play('ukqb', []).match; const m1 = applyAction(m0, { type: 'dead' }, 1);
  assert.equal(m0.cycles.length, 0); assert.equal(m1.rev, m0.rev + 1);
});

// Additions beyond the brief: they pin down choices the brief states in words (the new cycle's
// fields, the error message, a correct buzz with no bonus to follow) and the refusals
// that the cycle editor reuses.
test('a new cycle has every field of the Cycle shape, with the trivia defaults', () => {
  const { match } = play('ukqb', ['dead', 'A1 neg']);
  assert.deepEqual(match.cycles.map(c => c.id), ['c1', 'c2']); assert.equal(match.nextCycleNo, 3);
  assert.deepEqual(match.cycles[1], {
    id: 'c2', type: 'normal', format: 'normal', clue: 0, streak: [], eligible: null,
    buzzes: [{ team: 0, seat: 0, result: 'neg' }], lostTurn: [], dead: false, noBonus: false, bonus: null,
    bonusNumberOverride: null, allowAfterTime: null, note: '',
    openedAt: 2, closedAt: null,                               // opened by the second step (v2 3.1)
    protests: [], thrownOut: [],                               // none yet (v2 5)
  });
});
test('a correct buzz opens a bare bonus with one empty entry per part', () => {
  const { match, d } = play('uc', ['B3 ten']);
  assert.deepEqual(match.cycles[0].bonus, {
    parts: [{ ctrl: null, other: null }, { ctrl: null, other: null }, { ctrl: null, other: null }],
    total: null, passedRest: false,
  });
  assert.equal(d.open.bonus.team, 1); assert.deepEqual(d.open.liveTeams, [false, false]);
  assert.equal(d.cycles[0].closed, false);
});
test('with no bonus parts a correct buzz closes the cycle', () => {
  const { match, d } = play('ukqb', ['A1 ten'], { rules: { bonus: { parts: 0 } } });
  assert.equal(match.cycles[0].bonus, null); assert.equal(d.cycles[0].closed, true);
  assert.equal(d.open.stage, 'starter'); assert.equal(d.open.cycleId, null);
  assert.equal(match.rules.bonus.partValue, 10);          // opts.rules is merged, not swapped in
});
test('a second correct answer, or any buzz after a correct one, is refused', () => {
  assert.equal(refused('ukqb', ['A1 ten'], 'B1 ten'), 'second-correct');
  assert.equal(refused('ukqb', ['A1 ten'], 'B1 neg'), 'buzz-after-correct');
  assert.equal(refused('ukqb', ['A1 ten'], 'dead'), 'starter-answered');
  assert.equal(refused('ukqb', ['A1 ten'], 'lost B'), 'starter-answered');
});
test('lost turns: one per team, and both lost closes the cycle', () => {
  assert.equal(refused('ukqb', ['lost A'], 'lost A'), 'team-lost-turn');
  assert.equal(refused('ukqb', ['A1 neg'], 'lost A'), 'team-already-buzzed');
  const { d } = play('ukqb', ['lost A', 'lost B']);
  assert.equal(d.cycles[0].closed, true); assert.equal(d.open.stage, 'starter');
});
test('starter types: refused when the rules have none, and the type sets the fine', () => {
  assert.equal(refused('ukqb', [], 'type music'), 'starter-types-off');
  assert.equal(refused('uc', [], 'type opera'), 'bad-action');
  const fined = play('uc', ['type music', 'A1 neg'], { rules: { starterTypes: { musicNeg: -5 } } });
  assert.deepEqual(fined.d.scores, [-5, 0]);
});
test('RefusedError carries its code and starts its message with it', () => {
  const { match } = play('ukqb', ['A1 ten']);
  assert.throws(() => applyAction(match, { type: 'buzz', team: 1, seat: 0, result: 'ten' }, 2),
    e => e instanceof RefusedError && e.code === 'second-correct' && e.message.startsWith('second-correct: '));
});
test('running totals and the last event', () => {
  const { d } = play('ukqb', ['A2 neg', 'B1 power', 'dead', 'A3 ten'], { rules: { bonus: { parts: 0 } } });
  assert.deepEqual(d.cycles.map(c => c.running), [[-5, 15], [-5, 15], [5, 15]]);
  assert.deepEqual(d.cycles[0].total, [-5, 15]); assert.equal(d.cycles[2].number, 3);
  assert.equal(d.lastEvent, 'Q3: A3, 10');
  assert.equal(play('ukqb', ['A1 power']).d.lastEvent, 'Q1: A1, power');
  assert.equal(play('ukqb', ['dead']).d.lastEvent, 'Q1: dead');
  assert.equal(play('ukqb', ['lost B']).d.lastEvent, 'Q1: Team B lost its turn');
  assert.equal(derive(play('ukqb', []).match).lastEvent, '');
});
