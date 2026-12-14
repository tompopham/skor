import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, derive, FORMATS } from '../engine.js';
import { play, refused } from './helpers.mjs';

// test/engine.trivia.test.mjs
const short = { teams: [{ name: 'Team A', seats: ['A1', 'A2', 'A3', ''], captain: null },
                        { name: 'Team B', seats: ['B1', 'B2', 'B3', 'B4'], captain: null }] };

test('trivia: 10 a question, no bonus, a wrong answer scores 0 and leaves the question to the other team', () => {
  const { d } = play('consensus', ['A1 ten', 'B1 neg', 'A2 ten']);
  assert.deepEqual(d.scores, [20, 0]); assert.equal(d.cycles.length, 2); assert.equal(d.open.stage, 'starter');
  assert.deepEqual(play('gradwrite', ['A1 wrong']).d.open.liveTeams, [false, true]);
});
test('formats: only under trivia rules, only before anyone answers, Streak only where the rules have it', () => {
  assert.equal(refused('ukqb', [], 'format jackpot'), 'trivia-off');
  assert.equal(refused('gradwrite', [], 'format streak'), 'format-not-in-rules');
  assert.equal(refused('consensus', ['A1 neg'], 'format jackpot'), 'question-started');
  assert.equal(refused('consensus', [], 'format bingo'), 'unknown-format');
});
test('label formats score as an ordinary question, keep their label and do not carry on', () => {
  const { d } = play('gradwrite', ['format blitz', 'A1 ten', 'B1 ten']);
  assert.deepEqual(d.scores, [10, 10]); assert.equal(FORMATS.blitz, 'Blitz');
  assert.deepEqual(d.cycles.map(c => c.format), ['blitz', 'normal']);
});
test('Double Jump: only the team that got the first may answer the second', () => {
  const { d } = play('consensus', ['format doubleJump1', 'A1 ten']);
  assert.equal(d.open.format, 'doubleJump2'); assert.deepEqual(d.open.liveTeams, [true, false]);
  assert.equal(refused('consensus', ['format doubleJump1', 'A1 ten'], 'B1 ten'), 'double-jump-locked');
  const wrong = play('consensus', ['format doubleJump1', 'A1 ten', 'A2 wrong']).d;
  assert.equal(wrong.cycles[1].closed, true); assert.deepEqual(wrong.scores, [10, 0]);
  assert.deepEqual(play('consensus', ['format doubleJump1', 'dead', 'B1 ten']).d.scores, [0, 10]);
});
test('Jackpot: the value falls clue by clue; each team once per clue and twice in all', () => {
  assert.deepEqual(play('consensus', ['format jackpot', 'A1 ten']).d.scores, [40, 0]);
  const { d } = play('gradwrite', ['format jackpot', 'A1 wrong', 'clue', 'B1 wrong', 'clue', 'A2 ten']);
  assert.deepEqual(d.scores, [15, 0]); assert.equal(d.cycles[0].buzzes[2].points, 15);
  assert.equal(refused('consensus', ['format jackpot', 'A1 wrong'], 'A2 ten'), 'clue-already-tried');
  assert.equal(refused('consensus', ['format jackpot', 'A1 wrong', 'clue', 'A2 wrong', 'clue'], 'A3 ten'), 'jackpot-twice');
  const both = play('consensus', ['format jackpot', 'A1 wrong', 'B1 wrong']).d;
  assert.equal(both.open.cycleId, both.cycles[0].id); assert.equal(both.open.clueValue, 30);   // still open, on to clue 2 (1.26.0)
  const past = play('consensus', ['format jackpot', 'clue', 'clue', 'clue', 'clue']).d;
  assert.equal(past.cycles[0].closed, true); assert.deepEqual(past.scores, [0, 0]);
  assert.equal(refused('consensus', ['A1 neg'], 'clue'), 'not-a-jackpot');
});
test('Streak (Consensus): 5 an answer, 0 for the turn after a wrong or repeated answer, then the other team', () => {
  const { d } = play('consensus', ['format streak', 'streak A1 4', 'streak B2 3 wrong']);
  assert.deepEqual(d.scores, [20, 0]); assert.equal(d.cycles[0].closed, true);
  assert.deepEqual(d.cycles[0].streak.map(e => e.points), [20, 0]);
  const half = play('consensus', ['format streak', 'streak A1 2']).d;
  assert.equal(half.open.cycleId, half.cycles[0].id); assert.deepEqual(half.open.liveTeams, [false, true]);
  assert.equal(play('consensus', ['format streak', 'streak A1 2', 'dead']).d.cycles[0].closed, true);
  assert.equal(refused('consensus', ['format streak'], 'A1 ten'), 'use-streak');
  assert.equal(refused('consensus', [], 'streak A1 3'), 'not-a-streak');
  assert.equal(refused('consensus', ['format streak', 'streak A1 2'], 'streak A2 1'), 'team-already-buzzed');
});
test('Jailbreak: a correct answerer is out until all four on the team are out', () => {
  const three = ['format jailbreak', 'A1 ten', 'A2 ten', 'A3 ten'];
  assert.equal(refused('consensus', three, 'A1 ten'), 'jailed');
  assert.deepEqual(play('consensus', three).d.open.jailed[0], [true, true, true, false]);
  const four = play('consensus', [...three, 'A4 ten']).d;
  assert.deepEqual(four.open.jailed[0], [false, false, false, false]);
  assert.deepEqual(four.cycles.map(c => c.format), ['jailbreak', 'jailbreak', 'jailbreak', 'jailbreak']);
  assert.deepEqual(play('consensus', [...three, 'format normal', 'A1 ten']).d.scores, [40, 0]);
});
test('Jailbreak with a short team: Brick never breaks; No Advantage breaks only as often as the opponents', () => {
  const three = ['format jailbreak', 'A1 ten', 'A2 ten', 'A3 ten'];
  const four = ['B1 ten', 'B2 ten', 'B3 ten', 'B4 ten'];
  const brick = { ...short, rules: { trivia: { shortJail: 'brick' } } };   // Consensus's own default is No Advantage since 1.26.0
  assert.deepEqual(play('consensus', three, brick).d.open.liveTeams, [false, true]);    // Brick
  assert.deepEqual(play('gradwrite', three, short).d.open.liveTeams, [false, true]);    // waits for B to break
  const na = play('gradwrite', [...three, ...four], short).d;
  assert.deepEqual(na.open.liveTeams, [true, true]); assert.deepEqual(na.open.jailed[0], [false, false, false, false]);
  assert.deepEqual(play('consensus', [...three, ...four], brick).d.open.liveTeams, [false, true]);
});
test('Split: only the seats each team put on the set may buzz, and the split carries on', () => {
  assert.equal(refused('gradwrite', ['split A12 B34'], 'A3 ten'), 'not-on-this-set');
  assert.equal(refused('gradwrite', ['split A12 B34'], 'B3 ten'), undefined);
  const { d } = play('gradwrite', ['split A12 B34', 'A1 ten', 'B4 ten']);
  assert.deepEqual(d.scores, [10, 10]); assert.equal(d.cycles[1].format, 'split');
  assert.deepEqual(d.open.eligible, [[0, 1], [2, 3]]);
  assert.equal(refused('gradwrite', [], 'split A123 B34'), 'split-seats');
  assert.equal(refused('gradwrite', [], 'split A14 B34', short), 'split-seats');      // seat 4 is empty
});
test('quarters: End quarter puts a marker after the last question', () => {
  const { match, d } = play('gradwrite', ['A1 ten', 'quarter', 'B1 ten']);
  assert.equal(d.phase.quarter, 2);
  assert.deepEqual(match.markers, [{ type: 'quarter', afterCycleId: match.cycles[0].id }]);
  assert.equal(refused('gradwrite', ['A1 neg'], 'quarter'), 'question-open');
  assert.equal(refused('gradwrite', ['A1 ten', 'quarter'], 'quarter'), 'no-questions');
  assert.equal(refused('gradwrite', [], 'quarter'), 'no-questions');
  assert.equal(refused('ukqb', ['A1 ten', 'all'], 'quarter'), 'trivia-off');
  assert.equal(play('gradwrite', ['format jackpot', 'dead', 'format blitz', 'quarter']).match.cycles.length, 1);
});
test('a cycle an edit made impossible is flagged, not refused', () => {
  const { match } = play('consensus', ['format doubleJump1', 'A1 ten', 'A2 ten']);
  const edited = structuredClone(match); edited.cycles[1].buzzes[0].team = 1;   // B answers the second A earned
  assert.ok(derive(edited).cycles[1].flags.includes('double-jump-locked'));
});

// Additions beyond the brief: they pin down rules the brief states in words but does not test.
test('FORMATS: every key and the label shown for it', () => {
  assert.deepEqual(FORMATS, {
    normal: 'Normal', doubleJump1: 'Double Jump 1st', doubleJump2: 'Double Jump 2nd', jackpot: 'Jackpot',
    streak: 'Streak', jailbreak: 'Jailbreak', split: 'Split', blitz: 'Blitz', set: 'Set',
    unrevealedSet: 'Unrevealed Set', mystery: 'Mystery', linkedSet: 'Linked Set',
  });
});
test('a format action sets the open cycle, resets the clue, and keeps Split seats only for Split', () => {
  const { match, d } = play('consensus', ['format jackpot', 'clue', 'split A1 B1', 'format mystery']);
  assert.equal(match.cycles.length, 1); assert.equal(match.cycles[0].format, 'mystery');
  assert.equal(match.cycles[0].clue, 0); assert.equal(match.cycles[0].eligible, null);
  assert.equal(d.open.format, 'mystery'); assert.equal(d.open.clueValue, null);
  const split = play('consensus', ['split A2 B13']).match.cycles[0];
  assert.equal(split.format, 'split'); assert.deepEqual(split.eligible, [[1], [0, 2]]);
  assert.equal(refused('consensus', ['lost A'], 'format blitz'), 'question-started');
  assert.equal(refused('consensus', ['format streak', 'streak A1 2'], 'format blitz'), 'question-started');
});
test('under quizbowl rules every cycle is normal and nothing is jailed', () => {
  const { d } = play('ukqb', ['A1 ten', 'all']);
  assert.equal(d.cycles[0].format, 'normal'); assert.equal(d.open.format, 'normal');
  assert.deepEqual(d.open.jailed, [[false, false, false, false], [false, false, false, false]]);
  assert.equal(d.open.eligible, null); assert.equal(d.open.clueValue, null); assert.equal(d.phase.quarter, null);
  assert.equal(refused('ukqb', [], 'clue'), 'not-a-jackpot');
  assert.equal(refused('ukqb', [], 'streak A1 2'), 'not-a-streak');
});
test('Double Jump: a lost turn by the team that got the first closes the second as dead', () => {
  const { d } = play('consensus', ['format doubleJump1', 'A1 ten', 'lost A']);
  assert.equal(d.cycles[1].closed, true); assert.equal(d.cycles[1].format, 'doubleJump2');
  assert.equal(d.open.format, 'normal'); assert.deepEqual(d.open.liveTeams, [true, true]);
  assert.equal(refused('consensus', ['format doubleJump1', 'A1 ten'], 'lost B'), 'double-jump-locked');
  // Set by hand, the second half is locked the same way.
  assert.equal(refused('consensus', ['format doubleJump1', 'B2 ten', 'format doubleJump2'], 'A1 ten'), 'double-jump-locked');
});
test('Jackpot: the open clue and its value, a lost turn, and both teams out closes it', () => {
  const d = play('gradwrite', ['format jackpot', 'clue', 'clue']).d;
  assert.equal(d.open.clue, 2); assert.equal(d.open.clueValue, 15); assert.equal(d.open.format, 'jackpot');
  const { match } = play('consensus', ['format jackpot', 'clue', 'B3 wrong']);
  assert.deepEqual(match.cycles[0].buzzes, [{ team: 1, seat: 2, result: 'wrong', clue: 1 }]);
  assert.deepEqual(play('consensus', ['format jackpot', 'A1 wrong', 'clue']).d.open.liveTeams, [true, true]);
  const out = play('consensus', ['format jackpot', 'A1 wrong', 'clue', 'A2 wrong', 'lost B']).d;
  assert.equal(out.cycles[0].closed, true); assert.equal(out.open.cycleId, null);
  assert.equal(refused('consensus', ['format jackpot', 'A1 wrong', 'clue', 'A2 wrong', 'clue'], 'lost A'), 'jackpot-twice');
  assert.equal(refused('consensus', ['format jackpot', 'A1 wrong'], 'lost A'), undefined);   // still had a go left
});
test('Streak: refused for an empty seat or a team that lost its turn; a lost turn counts as the turn', () => {
  assert.equal(refused('consensus', ['format streak'], 'streak A4 2', short), 'empty-seat');
  assert.equal(refused('consensus', ['format streak', 'lost A'], 'streak A1 2'), 'team-lost-turn');
  const { d } = play('consensus', ['format streak', 'lost A', 'streak B1 6']);
  assert.deepEqual(d.scores, [0, 30]); assert.equal(d.cycles[0].closed, true);
  assert.deepEqual(d.cycles[0].tossupPoints, [0, 30]);
  assert.deepEqual(d.cycles[0].streak, [{ team: 1, seat: 0, answers: 6, wrong: false, points: 30 }]);
});
test('Jailbreak: jail and its counts reset when another format comes between', () => {
  const three = ['format jailbreak', 'A1 ten', 'A2 ten', 'A3 ten'];
  const d = play('consensus', [...three, 'format normal', 'B1 ten', 'format jailbreak']).d;
  assert.deepEqual(d.open.jailed, [[false, false, false, false], [false, false, false, false]]);
  assert.deepEqual(play('consensus', [...three, 'dead']).d.cycles[3].format, 'jailbreak');   // dead carries on
  assert.equal(refused('consensus', three, 'lost A', short), 'jailed');                     // a jailed-out team has no turn to lose
});
test('Jailbreak with a short team: No Advantage keeps pace with a second break, never ahead of it', () => {
  const three = ['format jailbreak', 'A1 ten', 'A2 ten', 'A3 ten'];
  const four = ['B1 ten', 'B2 ten', 'B3 ten', 'B4 ten'];
  // A breaks with B's first break, is jailed again, then waits for B's second.
  const again = play('gradwrite', [...three, ...four, ...three], short).d;
  assert.deepEqual(again.open.liveTeams, [false, true]);
  assert.deepEqual(play('gradwrite', [...three, ...four, ...three, ...four], short).d.open.liveTeams, [true, true]);
  // Two short teams never break.
  const bothShort = { teams: [short.teams[0], { name: 'Team B', seats: ['B1', 'B2', 'B3', ''], captain: null }] };
  const stuck = play('gradwrite', [...three, 'B1 ten', 'B2 ten', 'B3 ten'], bothShort).d;
  assert.deepEqual(stuck.open.liveTeams, [false, false]);
});
test('Split: carries on through a dead question; a single seat per team is allowed', () => {
  const d = play('gradwrite', ['split A1 B4', 'dead', 'B4 ten']).d;
  assert.deepEqual(d.cycles.map(c => c.format), ['split', 'split']); assert.deepEqual(d.open.eligible, [[0], [3]]);
  assert.equal(refused('gradwrite', ['split A1 B4'], 'B1 ten'), 'not-on-this-set');
});
test('quarters: at most the rules\' number, and the quarter shown never passes it', () => {
  const q = ['A1 ten', 'quarter', 'dead', 'quarter', 'dead', 'quarter', 'dead', 'quarter'];
  const { d } = play('gradwrite', q);
  assert.equal(d.phase.quarter, 4);
  assert.equal(refused('gradwrite', q, 'quarter'), 'quarters-done');
  assert.equal(play('gradwrite', []).d.phase.quarter, 1);
});
test('flags: a jailed seat and a seat not on the set, written in by an edit', () => {
  const jail = structuredClone(play('consensus', ['format jailbreak', 'A1 ten', 'A2 ten']).match);
  jail.cycles[1].buzzes[0].seat = 0;                         // A1 answers again from jail
  assert.ok(derive(jail).cycles[1].flags.includes('jailed'));
  const split = structuredClone(play('gradwrite', ['split A12 B34', 'A1 ten']).match);
  split.cycles[0].buzzes[0].seat = 3;                        // A4 was not on this set
  assert.deepEqual(derive(split).cycles[0].flags, ['not-on-this-set']);
  assert.deepEqual(play('consensus', ['format jailbreak', 'A1 ten']).d.cycles[0].flags, []);
});
test('lastEvent names the Jackpot clue and the Streak count', () => {
  assert.equal(play('consensus', ['format jackpot', 'clue', 'A1 ten']).d.lastEvent, 'Q1: A1, jackpot clue 2 (30)');
  assert.equal(play('consensus', ['format jackpot', 'B2 wrong']).d.lastEvent, 'Q1: B2, jackpot clue 1, wrong');
  assert.equal(play('consensus', ['format streak', 'streak B1 4']).d.lastEvent, 'Q1: B1, streak 4 (20)');
  assert.equal(play('consensus', ['format streak', 'streak B1 3 wrong']).d.lastEvent, 'Q1: B1, streak 3, wrong');
});
test('trivia actions never change the match passed in', () => {
  const { match } = play('consensus', ['format jackpot']);
  const before = structuredClone(match);
  applyAction(match, { type: 'nextClue' }, 9);
  applyAction(match, { type: 'buzz', team: 0, seat: 0, result: 'ten' }, 9);
  assert.deepEqual(match, before);
});
