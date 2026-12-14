import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, derive } from '../engine.js';
import { play, refused } from './helpers.mjs';

const twenty = n => Array.from({ length: n }, () => 'dead');
test('halftime after cycle 10 (ACF)', () => {
  const { d } = play('acf', twenty(10)); assert.equal(d.phase.halftimeAfterCycleId, d.cycles[9].id);
});
test('regulation over after 20 cycles, not level: awaiting end, starters refused', () => {
  const steps = ['A1 ten', 'all', ...twenty(19)];
  assert.equal(play('ukqb', steps).d.open.stage, 'awaitingEnd');
  assert.equal(refused('ukqb', steps, 'A1 ten'), 'regulation-over');
});
test('level after 20: overtime, no bonus, sudden death ends on a neg with no rebound', () => {
  const { d } = play('ukqb', [...twenty(20), 'A1 neg']);
  assert.equal(d.phase.ended, true); assert.deepEqual(d.scores, [-5, 0]); assert.equal(d.cycles[20].overtime, true);
});
test('UC tie broken by a neg: 5 apart, no rebound', () => {
  const { d } = play('uc', ['time', 'A1 neg']);
  assert.equal(d.phase.ended, true); assert.deepEqual(d.scores, [-5, 0]);
});
test('PACE sudden death: an interruption does not end it', () => {
  const { d } = play('pace', [...twenty(20), 'A1 neg']);
  assert.equal(d.phase.ended, false); assert.deepEqual(d.open.liveTeams, [false, true]);
});
test('NAQT: three overtime starters without bonuses, then sudden death', () => {
  const { d } = play('naqt-college', ['time', 'A1 ten', 'B1 ten', 'dead']);
  assert.equal(d.phase.ended, false); assert.equal(d.cycles.every(c => c.ownBonus[0] === 0), true);
  assert.equal(d.phase.overtime.mode, 'suddenDeath');
});
test('NAQT: time called finishes the cycle', () => {
  const { d } = play('naqt-college', ['A1 ten', 'time', 'all']);
  assert.deepEqual(d.scores, [40, 0]); assert.equal(d.open.stage, 'awaitingEnd');
});
test('UC gong mid-bonus: rest unheard, set still heard, unheard left out of conversion', () => {
  const { match, d } = play('uc', ['A1 ten', 'parts 1', 'time']);
  assert.deepEqual(match.cycles[0].bonus.parts.map(p => p.ctrl), ['got', 'unheard', 'unheard']);
  assert.equal(d.stats.teams[0].bonusesHeard, 1); assert.equal(d.stats.teams[0].partsHeard, 1);
});
test('UC: buzz allowed at the gong, wrong: fined, no rebound', () => {
  const { d } = play('uc', ['A1 ten', 'all', 'time allow', 'B1 neg']);
  assert.deepEqual(d.scores, [25, -5]); assert.equal(d.open.stage, 'awaitingEnd');
});
test('BuzzerQuiz: overtime result marked ET', () => {
  const { d } = play('buzzerquiz', ['time', 'A1 ten', 'dead', 'dead']);
  assert.equal(d.phase.ended, true); assert.equal(d.phase.et, true);
});
test('SC: 25 bonus rounds ignore dead starters, then lightning', () => {
  const rounds = Array.from({ length: 25 }, () => ['A1 ten', 'all']).flat();
  assert.equal(play('sc', [...rounds.slice(0, 48), 'dead']).d.phase.lightning, false);
  assert.equal(play('sc', rounds).d.phase.lightning, true);
});
test('end match refuses further actions', () => {
  assert.equal(refused('ukqb', ['end'], 'A1 ten'), 'match-ended');
});
test('trivia: regulation ends with the fourth quarter', () => {
  const q = ['A1 ten', 'quarter', 'dead', 'quarter', 'dead', 'quarter', 'dead'];
  assert.equal(play('gradwrite', q).d.open.stage, 'starter');
  assert.equal(play('gradwrite', [...q, 'quarter']).d.open.stage, 'awaitingEnd');
  assert.equal(play('gradwrite', ['dead', 'quarter', 'dead', 'quarter', 'dead', 'quarter', 'dead', 'quarter']).d.phase.overtime.mode,
               'suddenDeath');
});
// Overtime 'none' (Consensus, checked 16/10/2026: its results list drawn games): a tie at the end of
// regulation stands. No overtime starts, starters are refused and End match ends it level.
test('Consensus: a tie after the fourth quarter stands, with no overtime', () => {
  const level = ['A1 ten', 'quarter', 'B1 ten', 'quarter', 'dead', 'quarter', 'dead', 'quarter'];
  const { d } = play('consensus', level);
  assert.equal(d.phase.regulationOver, true); assert.equal(d.phase.overtime, null);
  assert.equal(d.open.stage, 'awaitingEnd'); assert.deepEqual(d.scores, [10, 10]);
  assert.equal(refused('consensus', level, 'A1 ten'), 'regulation-over');
  const ended = play('consensus', [...level, 'end']).d;
  assert.equal(ended.phase.ended, true); assert.deepEqual(ended.scores, [10, 10]); assert.equal(ended.cycles.some(c => c.overtime), false);
});
test('overtime none: a tie under quizbowl rules stands too, and a match with the scores apart ends as before', () => {
  assert.equal(play('ukqb', twenty(20), { rules: { overtime: 'none' } }).d.open.stage, 'awaitingEnd');
  assert.equal(refused('ukqb', twenty(20), 'A1 ten', { rules: { overtime: 'none' } }), 'regulation-over');
  assert.equal(play('ukqb', ['A1 ten', 'all', ...twenty(19)], { rules: { overtime: 'none' } }).d.open.stage, 'awaitingEnd');
});

// The controller's ruling R19: Double Jump, Jailbreak and Split stop carrying on at a quarter marker.
test('a quarter marker ends any carry-on: the next question is normal, nobody jailed or locked out', () => {
  const dj = play('consensus', ['format doubleJump1', 'A1 ten', 'quarter']).d;
  assert.equal(dj.open.format, 'normal'); assert.deepEqual(dj.open.liveTeams, [true, true]);
  assert.equal(refused('consensus', ['format doubleJump1', 'A1 ten', 'quarter'], 'B1 ten'), undefined);
  // A Jailbreak chosen again after the quarter starts afresh.
  const jail = play('consensus', ['format jailbreak', 'A1 ten', 'quarter', 'format jailbreak']).d;
  assert.deepEqual(jail.open.jailed[0], [false, false, false, false]);
  const split = play('gradwrite', ['split A12 B34', 'A1 ten', 'quarter']).d;
  assert.equal(split.open.format, 'normal'); assert.equal(split.open.eligible, null);
  // A Double Jump 2nd written in after a quarter by an edit locks nobody out.
  const edited = structuredClone(play('consensus', ['format doubleJump1', 'A1 ten', 'quarter', 'B1 ten']).match);
  edited.cycles[1].format = 'doubleJump2';
  assert.deepEqual(derive(edited).cycles[1].flags, []);
});

// Additions beyond the brief: they pin down rules the brief states in words but does not test.
test('a new match: nothing has happened yet', () => {
  assert.deepEqual(play('ukqb', []).d.phase, {
    halftimeAfterCycleId: null, regulationOver: false, overtime: null, ended: false, et: false, lightning: false, quarter: null,
  });
});
test('halftime by hand: a marker after the last closed cycle, once only', () => {
  const { match, d } = play('naqt-college', ['dead', 'A1 ten', 'half']);
  assert.deepEqual(match.markers, [{ type: 'halftime', afterCycleId: 'c1' }]); assert.equal(d.phase.halftimeAfterCycleId, 'c1');
  assert.equal(d.open.stage, 'bonus');
  assert.equal(refused('naqt-college', ['dead', 'half'], 'half'), 'halftime-done');
  assert.equal(refused('naqt-college', [], 'half'), 'no-questions');
  assert.equal(refused('acf', twenty(10), 'half'), 'halftime-done');
  assert.equal(play('acf', twenty(9)).d.phase.halftimeAfterCycleId, null);
});
test('overtime starters carry no bonus in the record', () => {
  const { match, d } = play('ukqb', [...twenty(20), 'A1 ten']);
  assert.equal(match.cycles[20].noBonus, true); assert.equal(match.cycles[20].bonus, null);
  assert.deepEqual(d.scores, [10, 0]); assert.equal(d.open.stage, 'ended'); assert.equal(d.cycles[19].overtime, false);
});
test('three overtime starters: rebounds allowed, played out when apart, then sudden death', () => {
  assert.deepEqual(play('naqt-college', ['time', 'A1 neg']).d.phase.overtime, { mode: 'threeStarters', index: 1 });
  const one = play('naqt-college', ['time', 'A1 neg', 'B1 ten']).d;
  assert.deepEqual(one.scores, [-5, 10]); assert.equal(one.phase.ended, false);
  assert.deepEqual(one.phase.overtime, { mode: 'threeStarters', index: 2 });
  const sd = play('naqt-college', ['time', 'A1 ten', 'dead', 'B1 ten', 'A1 neg']).d;
  assert.deepEqual(sd.scores, [5, 10]); assert.equal(sd.phase.ended, true); assert.equal(sd.open.stage, 'ended');
  assert.deepEqual(sd.phase.overtime, { mode: 'suddenDeath', index: 4 });
  assert.equal(play('naqt-college', ['time', 'A1 ten', 'dead', 'dead']).d.phase.et, false);   // NAQT does not mark ET
});
test('regulation in bonus rounds counts only starters that played a bonus', () => {
  const rules = { regulation: { length: 2, unit: 'bonusRounds' } };
  const steps = ['A1 ten', 'all', 'dead', 'B1 ten', 'none'];
  assert.equal(play('ukqb', steps.slice(0, 3), { rules }).d.phase.regulationOver, false);
  const { d } = play('ukqb', steps, { rules });
  assert.equal(d.phase.regulationOver, true); assert.equal(d.open.stage, 'awaitingEnd');
});
test('UC gong on a starter: an open starter closes, a pending empty one is removed', () => {
  const neg = play('uc', ['A1 neg', 'time']);
  assert.equal(neg.match.cycles[0].dead, true); assert.deepEqual(neg.d.scores, [-5, 0]);
  assert.equal(neg.d.open.stage, 'awaitingEnd');
  const empty = play('uc', ['A1 ten', 'all', 'type picture', 'time']).match;
  assert.equal(empty.cycles.length, 1);
  assert.deepEqual(empty.markers, [{ type: 'timeCalled', afterCycleId: 'c1' }]);
});
test('UC: a buzz allowed at the gong after the other team\'s neg stays on that starter, unfined, no bonus', () => {
  const wrong = play('uc', ['A1 neg', 'time allow', 'B1 neg']);
  assert.equal(wrong.match.cycles.length, 1); assert.deepEqual(wrong.d.scores, [-5, 0]);
  assert.equal(wrong.d.open.stage, 'awaitingEnd');
  const right = play('uc', ['A1 neg', 'time allow', 'B1 ten']);
  assert.deepEqual(right.d.scores, [-5, 10]); assert.equal(right.match.cycles[0].bonus, null);
  const waiting = play('uc', ['A1 ten', 'all', 'time allow']);
  assert.equal(waiting.match.cycles[1].allowAfterTime, true);
  assert.equal(waiting.d.open.afterTimeBuzz, true); assert.deepEqual(waiting.d.open.liveTeams, [true, true]);
  assert.equal(refused('uc', ['A1 ten'], 'time allow'), 'no-buzz-in');      // a bonus is being read
});
test('BuzzerQuiz: time called finishes a bonus already started and closes an open starter', () => {
  assert.equal(play('buzzerquiz', ['A1 ten', 'time']).d.open.stage, 'bonus');
  const bonus = play('buzzerquiz', ['A1 ten', 'time', 'all']).d;
  assert.deepEqual(bonus.scores, [25, 0]); assert.equal(bonus.open.stage, 'awaitingEnd');
  const starter = play('buzzerquiz', ['A1 neg', 'time']);
  assert.equal(starter.match.cycles[0].dead, true); assert.equal(starter.d.open.stage, 'awaitingEnd');
  // A correct answer allowed after time scores but carries no bonus.
  const allowed = play('buzzerquiz', ['A1 ten', 'all', 'time allow', 'B1 ten']);
  assert.deepEqual(allowed.d.scores, [25, 10]); assert.equal(allowed.match.cycles[1].bonus, null);
  assert.equal(allowed.d.open.stage, 'awaitingEnd');
});
test('stop at once with bounce-backs: a part waiting for the other team is closed as missed', () => {
  const { match, d } = play('uc', ['A1 ten', 'parts 0', 'time'], { rules: { bonus: { bounce: 'same' } } });
  assert.deepEqual(match.cycles[0].bonus.parts, [
    { ctrl: 'missed', other: 'missed' }, { ctrl: 'unheard', other: null }, { ctrl: 'unheard', other: null }]);
  assert.equal(d.cycles[0].closed, true);
});
test('time called: once only, and never after regulation or the match is over', () => {
  assert.equal(refused('ukqb', ['A1 ten', 'time'], 'time'), 'time-already-called');
  assert.equal(refused('ukqb', twenty(20), 'time'), 'regulation-over');           // level: in overtime
  assert.equal(refused('ukqb', ['end'], 'time'), 'match-ended');
  assert.equal(refused('ukqb', ['A1 ten', 'all', ...twenty(19)], 'half'), 'regulation-over');
});
test('end match: refused while a question is open, an empty one is removed, once only', () => {
  assert.equal(refused('ukqb', ['A1 neg'], 'end'), 'question-open');
  assert.equal(refused('ukqb', ['A1 ten'], 'end'), 'question-open');
  const { match, d } = play('uc', ['dead', 'type music', 'end']);
  assert.equal(match.cycles.length, 1); assert.deepEqual(match.markers, [{ type: 'ended', afterCycleId: 'c1' }]);
  assert.equal(d.open.stage, 'ended'); assert.equal(d.phase.ended, true); assert.equal(d.phase.et, false);
  assert.equal(refused('ukqb', ['end'], 'end'), 'match-ended');
  assert.equal(refused('ukqb', ['end'], 'all'), 'match-ended');                   // a bonus action
  assert.equal(refused('ukqb', ['end'], 'half'), 'match-ended');
  assert.equal(refused('gradwrite', ['dead', 'end'], 'quarter'), 'match-ended');
});
test('end quarter: refused once regulation is over by time called', () => {
  assert.equal(refused('gradwrite', ['A1 ten', 'time'], 'quarter'), 'regulation-over');
});
test('match flow actions never change the match passed in', () => {
  const { match } = play('uc', ['dead', 'A1 ten', 'parts 1']);
  const before = structuredClone(match);
  applyAction(match, { type: 'timeCalled' }, 9);             // cuts the set off in its own copy
  applyAction(match, { type: 'halftime' }, 9);
  const empty = play('uc', ['dead', 'type picture']).match;
  const emptyBefore = structuredClone(empty);
  applyAction(empty, { type: 'endMatch' }, 9);               // drops the empty cycle in its own copy
  assert.deepEqual(match, before); assert.deepEqual(empty, emptyBefore);
});
test('a time marker on a question that is then dropped moves to the question before', () => {
  const { match, d } = play('gradwrite', ['A1 ten', 'format blitz', 'time', 'quarter']);
  assert.deepEqual(match.markers, [{ type: 'timeCalled', afterCycleId: 'c1' }, { type: 'quarter', afterCycleId: 'c1' }]);
  assert.equal(d.open.stage, 'awaitingEnd');
});
