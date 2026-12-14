import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulesFromPreset } from '../presets.js';
import { play, refused } from './helpers.mjs';

// test/consensus-fixes.test.mjs: two Consensus faults found on 13 Dec 2026 (Skor 1.26.0), written before the fixes.
// Fault 1: Team A has three players, Team B four. A's three answer and are out; B's four answer and
// break out. A stayed out for good (the Brick rule). Fault 2: in a Jackpot A1 and B1 both missed clue 1 (40) and Skor
// had nothing left to do but tell the scorer to press Dead, which ended the question instead of going on to clue 2 (30).

const three = { teams: [{ name: 'Team A', seats: ['j', 'k', 'l', ''], captain: null },
                        { name: 'Team B', seats: ['a', 'b', 'c', 'd'], captain: null }] };
const A3 = ['A1 ten', 'A2 ten', 'A3 ten'];
const B4 = ['B1 ten', 'B2 ten', 'B3 ten', 'B4 ten'];

// ---- Fault 1: the short team ------------------------------------------------------------------------------------------

test('Consensus: a three-player team is back in once the four-player team has broken out (13 Dec 2026)', () => {
  const before = play('consensus', ['format jailbreak', ...A3, 'B1 ten', 'B2 ten', 'B3 ten'], three).d;
  assert.deepEqual(before.open.liveTeams, [false, true]);                            // A waits while B is still part way
  const { d } = play('consensus', ['format jailbreak', ...A3, ...B4], three);
  assert.deepEqual(d.scores, [30, 40]);
  assert.deepEqual(d.open.jailed, [[false, false, false, false], [false, false, false, false]]);
  assert.deepEqual(d.open.liveTeams, [true, true]);
  assert.equal(d.open.format, 'jailbreak');                                         // the Jailbreak carries on
});

test('Consensus: the short team breaks only as often as the full team, never ahead of it', () => {
  const again = play('consensus', ['format jailbreak', ...A3, ...B4, ...A3], three).d;
  assert.deepEqual(again.open.liveTeams, [false, true]);                             // jailed again, waits for B's second break
  const second = play('consensus', ['format jailbreak', ...A3, ...B4, ...A3, ...B4], three).d;
  assert.deepEqual(second.open.liveTeams, [true, true]);
  assert.equal(refused('consensus', ['format jailbreak', ...A3], 'A1 ten', three), 'jailed');
});

test('Consensus: the short-team rule is No Advantage in the preset, and Brick is still a choice on the rules screen', () => {
  assert.equal(rulesFromPreset('consensus').trivia.shortJail, 'noAdvantage');
  const brick = play('consensus', ['format jailbreak', ...A3, ...B4], { ...three, rules: { trivia: { shortJail: 'brick' } } }).d;
  assert.deepEqual(brick.open.liveTeams, [false, true]);                             // Brick: a short team never breaks
});

// ---- Fault 2: the Jackpot goes on to the next clue ----------------------------------------------------------------------

test('Jackpot: when both teams have missed the clue, the same question goes on to the next clue (worth 30)', () => {
  const { d } = play('consensus', ['format jackpot', 'A1 wrong', 'B1 wrong']);
  assert.equal(d.cycles.length, 1);                                                  // still Q1, not dead, not a new question
  assert.equal(d.cycles[0].closed, false);
  assert.equal(d.open.clue, 1); assert.equal(d.open.clueValue, 30);
  assert.deepEqual(d.open.liveTeams, [true, true]);                                 // each team may answer again, as the rules say
  assert.deepEqual(play('consensus', ['format jackpot', 'A1 wrong', 'B1 wrong', 'A2 ten']).d.scores, [30, 0]);
  assert.deepEqual(play('consensus', ['format jackpot', 'A1 wrong', 'B1 wrong', 'B2 ten']).d.scores, [0, 30]);
});

test('Jackpot: it keeps going clue by clue while both teams miss, and each team answers at most twice', () => {
  const clue3 = play('consensus', ['format jackpot', 'A1 wrong', 'B1 wrong', 'A2 wrong']).d;
  assert.equal(clue3.open.clue, 1);                                                  // B has not tried clue 2 yet
  assert.deepEqual(clue3.open.liveTeams, [false, true]);
  const over = play('consensus', ['format jackpot', 'A1 wrong', 'B1 wrong', 'A2 wrong', 'B2 wrong']).d;
  assert.equal(over.cycles[0].closed, true);                                         // both have used both buzzes: the question ends
  assert.deepEqual(over.scores, [0, 0]); assert.equal(over.open.cycleId, null);
});

test('Jackpot: the clue does not move on while a team that has not tried it can still answer', () => {
  const d = play('consensus', ['format jackpot', 'A1 wrong']).d;
  assert.equal(d.open.clue, 0); assert.deepEqual(d.open.liveTeams, [false, true]);
  assert.equal(play('consensus', ['format jackpot', 'A1 wrong', 'clue']).d.open.clue, 1);   // the scorer can still press Next clue
});

test('Jackpot: a team that lost its turn does not hold the clue back', () => {
  const d = play('consensus', ['format jackpot', 'lost B', 'A1 wrong']).d;
  assert.equal(d.open.clue, 1); assert.equal(d.open.clueValue, 30);
});

test('Jackpot: when both teams have missed the last clue the question ends, with no Dead to press', () => {
  const lastClue = ['format jackpot', 'clue', 'clue', 'clue'];
  const d = play('consensus', [...lastClue, 'A1 wrong', 'B1 wrong']).d;
  assert.equal(d.cycles[0].closed, true); assert.equal(d.open.cycleId, null);
  assert.equal(d.open.format, 'normal');                                             // the next question starts as Normal, by design
  assert.equal(play('consensus', [...lastClue, 'A1 wrong']).d.cycles[0].closed, false);   // B has still to try the last clue
});

test('Jackpot: GradWrite pays its own values the same way (30, 25, 15, 10)', () => {
  const { d } = play('gradwrite', ['format jackpot', 'A1 wrong', 'B1 wrong', 'clue', 'A2 ten']);
  assert.equal(d.cycles[0].buzzes[2].points, 15);
  assert.deepEqual(play('gradwrite', ['format jackpot', 'A1 wrong', 'B1 wrong']).d.open.clueValue, 25);
});
