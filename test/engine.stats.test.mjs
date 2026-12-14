import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, derive } from '../docs/engine.js';
import { DEFAULT_TEAMS, play } from './helpers.mjs';

// Team A plays short: three named seats and an empty fourth.
const shortTeams = [{ name: 'Team A', seats: ['A1', 'A2', 'A3', ''], captain: null }, DEFAULT_TEAMS[1]];

test('hand-worked match', () => {
  const rules = { tossup: { ten: 10, power: 15, neg: -5, secondNeg: 0 } };
  const { d } = play('sc', ['A1 power', 'parts 1 0 1', 'other 1', 'A2 neg', 'B1 neg', 'B2 ten', 'all', 'dead'],
                     { rules });
  const [a, b] = d.stats.teams;
  assert.equal(a.score, 15 + 20 - 5); assert.equal(b.score, 10 + 10 + 30 + 10);
  assert.equal(a.ownBonus, 20); assert.equal(a.ppb, 20); assert.equal(b.ppb, 30); assert.equal(b.rewards, 10);
  assert.deepEqual([b.bounce.partsHeard, b.bounce.partsGot, b.bounce.points], [1, 1, 10]);
  assert.equal(a.negs, 1); assert.equal(b.negs, 0);
  assert.equal(d.stats.players[1][0].interruptsNoPenalty, 1); assert.equal(d.stats.players[1][0].wrongs, 1);
  assert.equal(d.stats.players[0][0].heard, 4); assert.equal(d.stats.players[0][0].pp20, 75);
  assert.equal(a.conversion, 2 / 3);
});
test('empty seats have no stats', () => {
  const { d } = play('ukqb', ['dead'], { teams: shortTeams }); assert.equal(d.stats.players[0][3].heard, 0);
});
test('trivia: Streak and Jackpot points are starter points; a Jackpot answer is a ten, a Streak turn is not', () => {
  const { d } = play('consensus', ['format streak', 'streak A1 4', 'dead', 'format jackpot', 'clue', 'A2 ten']);
  const [a1, a2] = d.stats.players[0];
  assert.deepEqual([a1.tossupPoints, a1.tens], [20, 0]); assert.deepEqual([a2.tossupPoints, a2.tens], [30, 1]);
  assert.equal(d.stats.teams[0].tossupPoints, 50); assert.equal(d.stats.teams[0].bonusesHeard, 0);
});

// ---- Beyond the brief's three ----------------------------------------------------------------

test('every player has a row, named or empty, with the seat it sits in', () => {
  const { d } = play('ukqb', [], { teams: shortTeams });
  assert.equal(d.stats.players.length, 2);
  assert.deepEqual(d.stats.players[0].map(p => p.name), ['A1', 'A2', 'A3', '']);
  assert.deepEqual(d.stats.players[1].map(p => p.seat), [0, 1, 2, 3]);
  assert.deepEqual(Object.keys(d.stats.players[0][0]),
    ['id', 'name', 'seat', 'powers', 'tens', 'negs', 'wrongs', 'interruptsNoPenalty', 'tossupPoints', 'heard', 'pp20']);
  // Version 2 4.3: a row's id is its starting seat ('s0' to 's3'); with no bench and no swaps these are the only rows.
  assert.deepEqual(d.stats.players[0].map(p => p.id), ['s0', 's1', 's2', 's3']);
});
test('a named seat hears every closed starter, dead ones and overtime included; an open one is not heard yet', () => {
  const { d } = play('ukqb', ['dead', 'A1 ten', 'all', 'dead', 'B1 neg'], { teams: shortTeams });
  // Cycles 1 to 3 are closed; cycle 4 is still open (B has buzzed, A has not had its turn).
  assert.equal(d.cycles[3].closed, false);
  assert.deepEqual(d.stats.players[0].map(p => p.heard), [3, 3, 3, 0]);
  assert.deepEqual(d.stats.players[1].map(p => p.heard), [3, 3, 3, 3]);
  const overtime = play('ukqb', [...Array(20).fill('dead'), 'dead']).d;
  assert.equal(overtime.stats.players[0][0].heard, 21);
});
test('a buzz in the open starter counts in points and tallies but not yet in starters heard', () => {
  const { d } = play('ukqb', ['A1 power']);
  const a1 = d.stats.players[0][0];
  assert.deepEqual([a1.powers, a1.tossupPoints, a1.heard, a1.pp20], [1, 15, 0, 0]);
  assert.equal(d.stats.teams[0].powers, 1);
});
test('stats leave out what the scores leave out: cycles flagged after-end (R24)', () => {
  let { match } = play('ukqb', [...Array(20).fill('dead'), 'A1 ten']);
  const parts = [{ ctrl: 'got', other: null }, { ctrl: 'missed', other: null }, { ctrl: 'missed', other: null }];
  // Replace cycle 5 so that B leads at the end of regulation: the overtime starter after it never happens.
  match = applyAction(match, { type: 'replaceCycle', cycleId: 'c5',
    cycle: { ...match.cycles[4], dead: false, buzzes: [{ team: 1, seat: 0, result: 'ten' }],
             bonus: { parts, total: null, passedRest: false } } }, 22);
  const d = derive(match);
  assert.deepEqual(d.cycles[20].flags, ['after-end']);
  assert.deepEqual(d.scores, [0, 20]);
  const [a, b] = d.stats.teams;
  assert.deepEqual([a.score, a.tossupPoints, a.powers], [0, 0, 0]);
  assert.deepEqual([b.score, b.tossupPoints, b.ownBonus, b.bonusesHeard, b.partsHeard, b.partsGot], [20, 10, 10, 1, 3, 1]);
  const [a1, b1] = [d.stats.players[0][0], d.stats.players[1][0]];
  assert.deepEqual([a1.tens, a1.tossupPoints, a1.heard], [0, 0, 20]);   // not 21: the flagged starter is not heard
  assert.deepEqual([b1.tens, b1.tossupPoints, b1.heard, b1.pp20], [1, 10, 20, 10]);
});
test('stats add up to the score: tossups, own bonus, bounce-backs and rewards, and players to teams', () => {
  const sc = { tossup: { ten: 10, power: 15, neg: -5, secondNeg: 0 } };
  const cases = [
    play('sc', ['A1 power', 'parts 1 0 1', 'other 1', 'A2 neg', 'B1 neg', 'B2 ten', 'all', 'dead'], { rules: sc }),
    play('sc', ['B3 ten', 'none', 'other 0 1 0', 'A4 ten', 'all', 'A2 power', 'parts 1'], { rules: sc }),
    play('qll', ['A1 neg', 'B2 power', 'parts 0 1 1', 'other 1', 'A3 ten', 'close']),
    play('uc', ['A1 ten', 'parts 1', 'time']),
    play('consensus', ['format streak', 'streak A1 4', 'streak B2 3 wrong', 'format jackpot', 'clue', 'A2 ten']),
  ];
  for (const { d } of cases) {
    d.stats.teams.forEach((team, t) => {
      assert.equal(team.score, d.scores[t]);
      assert.equal(team.score, team.tossupPoints + team.ownBonus + team.bounce.points + team.rewards);
      assert.equal(d.stats.players[t].reduce((sum, p) => sum + p.tossupPoints, 0), team.tossupPoints);
      assert.equal(d.stats.players[t].reduce((sum, p) => sum + p.powers, 0), team.powers);
      assert.equal(d.stats.players[t].reduce((sum, p) => sum + p.negs, 0), team.negs);
    });
  }
});
test('wrongs and negs: a fined neg is a neg only; a wrong after the question ended is a wrong, not an interrupt', () => {
  const { d } = play('ukqb', ['A1 neg', 'B1 wrong']);
  const [a1, b1] = [d.stats.players[0][0], d.stats.players[1][0]];
  assert.deepEqual([a1.negs, a1.wrongs, a1.interruptsNoPenalty, a1.tossupPoints], [1, 0, 0, -5]);
  assert.deepEqual([b1.negs, b1.wrongs, b1.interruptsNoPenalty, b1.tossupPoints], [0, 1, 0, 0]);
  assert.equal(d.stats.teams[0].negs, 1); assert.equal(d.stats.teams[1].negs, 0);
});
test('an unfined interruption (PACE) is a wrong and an interrupt with no penalty, never a neg', () => {
  const { d } = play('pace', ['A1 neg']);
  const a1 = d.stats.players[0][0];
  assert.deepEqual([a1.negs, a1.wrongs, a1.interruptsNoPenalty], [0, 1, 1]);
  assert.equal(d.stats.teams[0].powersPerNeg, null);
});
test('powers per neg is powers over fined negs, and null when there are none', () => {
  const none = play('ukqb', ['A1 power', 'all', 'B1 ten', 'all']).d.stats.teams;
  assert.deepEqual(none.map(t => t.powersPerNeg), [null, null]);
  const some = play('ukqb', ['A1 power', 'all', 'A2 power', 'all', 'A3 power', 'all', 'A1 neg', 'B1 ten', 'all']).d.stats.teams[0];
  assert.deepEqual([some.powers, some.negs, some.powersPerNeg], [3, 1, 3]);
});
test('parts passed or cut off by the gong are not heard; typed totals count as a set heard with no parts', () => {
  const passed = play('naqt-college', ['A1 ten', 'parts 1', 'passrest']);
  const a = passed.d.stats.teams[0];
  assert.deepEqual(passed.match.cycles[0].bonus.parts.map(p => p.ctrl), ['got', 'passed', 'passed']);
  assert.deepEqual([a.bonusesHeard, a.partsHeard, a.partsGot, a.conversion, a.ownBonus, a.ppb], [1, 1, 1, 1, 10, 10]);
  const total = play('ukqb', ['A1 ten', 'total 20']).d.stats.teams[0];
  assert.deepEqual([total.bonusesHeard, total.partsHeard, total.conversion, total.ownBonus, total.ppb], [1, 0, 0, 20, 20]);
});
test('PPB is two decimals, and under UC it is out of 15', () => {
  const steps = ['A1 ten', 'parts 1 0 0', 'A2 ten', 'parts 1 0 0', 'A3 ten', 'parts 1 1 0'];
  const uc = play('uc', steps).d.stats.teams[0];
  assert.deepEqual([uc.ownBonus, uc.bonusesHeard, uc.ppb], [20, 3, 6.67]);
  assert.equal(play('uc', ['A1 ten', 'all']).d.stats.teams[0].ppb, 15);
});
test('an open set is a bonus heard as soon as it is opened: ownBonus, bonusesHeard and PPB agree', () => {
  const steps = ['A1 ten', 'all', 'A2 ten', 'parts 1 1'];
  const a = play('ukqb', steps).d.stats.teams[0];
  assert.deepEqual([a.ownBonus, a.bonusesHeard, a.ppb, a.partsHeard, a.partsGot], [50, 2, 25, 5, 5]);
  const closed = play('ukqb', [...steps, 'parts 1 1 0']).d.stats.teams[0];
  assert.deepEqual([closed.ownBonus, closed.bonusesHeard, closed.ppb, closed.partsHeard, closed.conversion], [50, 2, 25, 6, 5 / 6]);
  const first = play('ukqb', ['A1 ten', 'parts 1']).d.stats.teams[0];
  assert.deepEqual([first.ownBonus, first.bonusesHeard, first.ppb, first.partsHeard, first.partsGot], [10, 1, 10, 1, 1]);
  // A set just opened, with nothing marked yet, is already heard: PPB cannot pass its maximum at any point.
  const opened = play('ukqb', ['A1 ten']).d.stats.teams[0];
  assert.deepEqual([opened.ownBonus, opened.bonusesHeard, opened.ppb, opened.partsHeard], [0, 1, 0, 0]);
});
test('bounce-back stats count the offered parts the other team has answered, kept apart from its own bonus', () => {
  const { d } = play('qll', ['A1 ten', 'parts 0 1 0', 'other 1 0']);
  const b = d.stats.teams[1];
  assert.deepEqual([b.bounce.partsHeard, b.bounce.partsGot, b.bounce.conversion, b.bounce.points], [2, 1, 0.5, 5]);
  assert.deepEqual([b.ownBonus, b.bonusesHeard, b.partsHeard, b.ppb], [0, 0, 0, 0]);
  assert.deepEqual(d.stats.teams[0].bounce, { points: 0, partsHeard: 0, partsGot: 0, conversion: 0 });
  // A part offered but not yet answered has not been heard.
  const waiting = play('qll', ['A1 ten', 'parts 0 1 0', 'other 1']).d.stats.teams[1];
  assert.deepEqual([waiting.bounce.partsHeard, waiting.bounce.partsGot], [1, 1]);
});
test('a Streak turn is starter points but no power, ten, neg or wrong, even when it ended on a wrong answer', () => {
  const { d } = play('consensus', ['format streak', 'streak A1 3 wrong', 'streak B2 2']);
  const [a1, b2] = [d.stats.players[0][0], d.stats.players[1][1]];
  assert.deepEqual([a1.tossupPoints, a1.powers, a1.tens, a1.negs, a1.wrongs, a1.interruptsNoPenalty], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual([b2.tossupPoints, b2.powers, b2.tens, b2.negs, b2.wrongs, b2.interruptsNoPenalty], [10, 0, 0, 0, 0, 0]);
  assert.deepEqual(d.stats.teams.map(t => t.tossupPoints), [0, 10]);
});
test('a match with nothing in it has zero stats and no division by zero', () => {
  const { d } = play('sc', []);
  for (const team of d.stats.teams) {
    assert.deepEqual([team.score, team.ppb, team.conversion, team.bounce.conversion, team.powersPerNeg], [0, 0, 0, 0, null]);
  }
  assert.equal(d.stats.players[0][0].pp20, 0);
});
