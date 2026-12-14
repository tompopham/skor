// Three or four teams in a buzzer session. Two-team records are
// covered by every older test, which runs unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulesFromPreset } from '../docs/presets.js';
import { newMatch, applyAction, derive } from '../docs/engine.js';
import { sessionRules } from '../docs/session.js';
import { lineupAt } from '../docs/lineup.js';
import { fileName } from '../docs/files.js';

const NAMES = ['Pippa', 'Nell', 'Mei', 'Raj'];
// eslint-disable-next-line no-unused-vars
const teams = n => NAMES.slice(0, n).map((name, t) => ({ name, seats: [`${name[0]}1`, `${name[0]}2`] }));
const forSession = (id, tossups) => sessionRules(rulesFromPreset(id), rulesFromPreset(id), tossups);
const session = (n, { id = 'ukqb', tossups = 20 } = {}) => newMatch({ rules: forSession(id, tossups), teams: teams(n), session: true, id: 'm', now: 0 });
let clock = 0;
const act = (m, action) => applyAction(m, action, (clock += 1000));
const buzz = (m, team, result, seat = 0) => act(m, { type: 'buzz', team, seat, result });
const tossup = (m, team) => {               // a ten for `team` and a bonus with nothing got
  const next = buzz(m, team, 'ten');
  return next.rules.bonus.parts > 0 ? act(next, { type: 'noneGot' }) : next;
};

test('a session holds two to four teams; a game always two; above two there are no bounce-backs', () => {
  assert.equal(session(3).teams.length, 3);
  assert.equal(session(4).teams.length, 4);
  assert.equal(newMatch({ rules: forSession('ukqb', 20), teams: teams(4).concat(teams(1)), session: true, id: 'x', now: 0 }).teams.length, 4);
  const game = newMatch({ rules: rulesFromPreset('ukqb'), teams: teams(3), id: 'g', now: 0 });
  assert.equal(game.teams.length, 2);
  const bouncy = structuredClone(forSession('ukqb', 20));
  bouncy.bonus.bounce = 'same';
  assert.equal(newMatch({ rules: bouncy, teams: teams(3), session: true, id: 'b', now: 0 }).rules.bonus.bounce, null);
  assert.equal(newMatch({ rules: bouncy, teams: teams(2), session: true, id: 'b2', now: 0 }).rules.bonus.bounce, 'same');
  const m = act(session(3), { type: 'setRules', rules: bouncy });
  assert.equal(m.rules.bonus.bounce, null, 'a rule change cannot bring them back above two teams');
  assert.deepEqual(derive(session(3)).scores, [0, 0, 0]);
});

test('three teams: A and B neg early, C gets it and hears the bonus alone', () => {
  let m = buzz(buzz(session(3), 0, 'neg'), 1, 'neg');
  let d = derive(m);
  assert.deepEqual(d.scores, [-5, -5, 0]);
  assert.deepEqual(d.open.liveTeams, [false, false, true]);
  m = buzz(m, 2, 'ten');
  d = derive(m);
  assert.equal(d.open.stage, 'bonus');
  assert.equal(d.open.bonus.team, 2);
  m = act(m, { type: 'allGot' });
  d = derive(m);
  assert.deepEqual(d.scores, [-5, -5, 40]);
  assert.equal(d.cycles[0].closed, true);
  assert.equal(d.stats.teams[2].ownBonus, 30);
  assert.equal(d.stats.teams[2].bonusesHeard, 1);
  assert.equal(d.stats.teams[0].bonusesHeard + d.stats.teams[1].bonusesHeard, 0);
});

test('four teams: A, B and C wrong early lose 5 each, D, the last team in, does not; then the tossup is dead', () => {
  let m = session(4);
  for (const team of [0, 1, 2, 3]) m = buzz(m, team, 'neg');
  const d = derive(m);
  assert.deepEqual(d.scores, [-5, -5, -5, 0]);
  assert.deepEqual(d.cycles[0].buzzes.map(b => b.penalised), [true, true, true, false]);
  assert.equal(d.cycles[0].closed, true);
  assert.equal(d.stats.teams[3].negs, 0);
});

test('a team buzzes once a tossup, and a lost turn is not a buzz: the fine counts buzzes', () => {
  let m = buzz(session(3), 1, 'neg');
  assert.throws(() => buzz(m, 1, 'ten'), { code: 'team-already-buzzed' });
  m = act(session(3), { type: 'lostTurn', team: 0 });
  m = buzz(buzz(m, 1, 'neg'), 2, 'neg');
  const d = derive(m);
  assert.deepEqual(d.scores, [0, -5, -5], 'two buzzes, both among the first two of three');
  assert.equal(d.cycles[0].closed, true);
});

test('University Challenge with three teams: the first two wrong interruptions lose 5; a dead music starter\'s held set goes to the next team to get a normal starter', () => {
  let m = buzz(buzz(buzz(session(3, { id: 'uc', tossups: null }), 0, 'neg'), 1, 'neg'), 2, 'neg');
  assert.deepEqual(derive(m).scores, [-5, -5, 0]);
  m = act(act(m, { type: 'starterType', kind: 'music' }), { type: 'dead' });
  m = buzz(m, 2, 'ten');
  const d = derive(m);
  assert.equal(d.open.bonus.team, 2);
  assert.equal(d.cycles[2].heldKind, 'music');
});

test('level at the top after the last tossup: Sudden death between the tied teams only', () => {
  let m = buzz(session(3, { tossups: 3 }), 0, 'ten');
  m = act(m, { type: 'noneGot' });
  m = tossup(m, 1);
  m = act(m, { type: 'dead' });
  let d = derive(m);
  assert.deepEqual(d.scores, [10, 10, 0]);
  assert.equal(d.open.stage, 'awaitingEnd');
  m = act(m, { type: 'suddenDeath' });
  d = derive(m);
  assert.deepEqual(d.phase.overtime, { mode: 'suddenDeath', index: 1, teams: [0, 1] });
  assert.deepEqual(d.open.liveTeams.slice(0, 2), [true, true]);
  assert.throws(() => buzz(m, 2, 'ten'), { code: 'not-in-tiebreak', message: /Only Pippa and Nell are in sudden death/ });
  assert.throws(() => act(m, { type: 'lostTurn', team: 2 }), { code: 'not-in-tiebreak' });
  m = buzz(m, 1, 'ten');
  d = derive(m);
  assert.equal(d.phase.ended, true);
  assert.deepEqual(d.scores, [10, 20, 0]);
});

test('three level at the top: a neg leaves the other two to go on; the first to go ahead wins', () => {
  let m = session(3, { tossups: 3 });
  for (const team of [0, 1, 2]) m = tossup(m, team);
  m = act(m, { type: 'suddenDeath' });
  assert.deepEqual(derive(m).phase.overtime.teams, [0, 1, 2]);
  m = buzz(m, 0, 'neg');
  let d = derive(m);
  assert.equal(d.phase.ended, false);
  assert.equal(d.cycles.at(-1).closed, false);
  m = buzz(m, 2, 'neg');                       // the second of three is fined too, and leaves Nell alone at the top
  d = derive(m);
  assert.equal(d.phase.ended, true);
  assert.deepEqual(d.scores, [5, 10, 5]);
});

test('scores apart at the end: the session waits to be ended; Sudden death is refused', () => {
  let m = session(3, { tossups: 2 });
  m = tossup(tossup(m, 0), 0);
  assert.equal(derive(m).open.stage, 'awaitingEnd');
  assert.throws(() => act(m, { type: 'suddenDeath' }), { code: 'not-level-at-end' });
  const second = tossup(tossup(session(3, { tossups: 2 }), 1), 2);
  assert.deepEqual(derive(second).scores, [0, 10, 10]);
  assert.equal(derive(act(second, { type: 'suddenDeath' })).phase.overtime.teams.join(), '1,2', 'Nell and Mei, level at the top');
});

test('moves between three teams name the team they go to; with two teams the marker is as before', () => {
  let m = act(session(3), { type: 'move', team: 0, seat: 1, to: 2 });
  const marker = m.markers.at(-1);
  assert.equal(marker.toTeam, 2);
  const seats = lineupAt(m, 0);
  assert.equal(seats[0][1], null);
  assert.equal(seats[2][marker.toSeat], marker.toPlayer);
  assert.throws(() => act(session(3), { type: 'move', team: 0, seat: 1 }), { code: 'bad-action' });
  assert.throws(() => act(session(3), { type: 'move', team: 0, seat: 1, to: 0 }), { code: 'bad-action' });
  assert.throws(() => act(session(3), { type: 'move', team: 0, seat: 1, to: 3 }), { code: 'bad-action' });
  // Back again: the player's own line on Pippa is used again, so there is one row a team.
  m = act(m, { type: 'move', team: 2, seat: marker.toSeat, to: 0 });
  assert.equal(m.markers.at(-1).toPlayer, 's1');
  const two = act(session(2), { type: 'move', team: 0, seat: 1 });
  assert.equal('toTeam' in two.markers.at(-1), false);
  // A buzz from the moved player counts for the team they are on.
  m = buzz(act(session(3), { type: 'move', team: 0, seat: 1, to: 2 }), 2, 'ten', 2);
  assert.deepEqual(derive(m).scores, [0, 0, 10]);
});

test('add player, timeouts and protests take any of the teams', () => {
  let m = act(session(4), { type: 'addPlayer', team: 3, name: 'Zoë' });
  assert.equal(lineupAt(m, 0)[3][2], 'b0');
  m = act(m, { type: 'timeout', team: 2 });
  assert.equal(m.markers.at(-1).team, 2);
  assert.throws(() => act(session(3), { type: 'addPlayer', team: 3, name: 'X' }), { code: 'bad-action' });
});

test('the file name lists every team', () => {
  const m = { ...session(3), createdAt: new Date(2026, 11, 4, 18).getTime() };
  assert.equal(fileName(m, 'csv'), '2026-12-04 Pippa v Nell v Mei.csv');
});
