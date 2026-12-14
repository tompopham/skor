// A buzzer session's length comes from the packet, a tie at its end stands with Sudden death offered, and a
// session's clock never prompts (session.js sessionRules, engine.js 'offer').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulesFromPreset } from '../docs/presets.js';
import { newMatch, applyAction, derive } from '../docs/engine.js';
import { sessionRules } from '../docs/session.js';
import { startRules, rulesSummary } from '../docs/view-setup.js';

const TEAMS = [{ name: 'Pippa', seats: ['Ann'] }, { name: 'Nell', seats: ['Bob'] }];
const forSession = (presetId, tossups) => sessionRules(rulesFromPreset(presetId), rulesFromPreset(presetId), tossups);
const session = (presetId, tossups) => newMatch({ rules: forSession(presetId, tossups), teams: TEAMS, session: true, id: 's', now: 0 });

// One tossup: a ten for `team` and a bonus with nothing got, or a dead tossup when team is null.
function tossup(match, team, at) {
  if (team === null) return applyAction(match, { type: 'dead' }, at);
  let next = applyAction(match, { type: 'buzz', team, seat: 0, result: 'ten' }, at);
  if (next.rules.bonus.parts > 0) next = applyAction(next, { type: 'noneGot' }, at + 1);
  return next;
}
const playAll = (match, teams) => teams.reduce((m, team, k) => tossup(m, team, (k + 1) * 1000), match);
const halftimeAt = m => { const d = derive(m); return m.cycles.findIndex(c => c.id === d.phase.halftimeAfterCycleId) + 1; };
const alternate = n => Array.from({ length: n }, (_, k) => k % 2);

test('a packet of n tossups gives n starters and halftime after half, rounded down', () => {
  for (const [n, half] of [[24, 12], [20, 10], [21, 10], [23, 11], [1, null]]) {
    const r = forSession('ukqb', n);
    assert.deepEqual(r.regulation, { length: n, unit: 'cycles', halftimeAfter: half }, `${n} tossups`);
  }
});

test('with no packet a session has no fixed length and no halftime of its own', () => {
  for (const id of ['ukqb', 'acf', 'pace', 'naqt-college', 'uc']) {
    assert.deepEqual(forSession(id, null).regulation, { length: null, unit: 'cycles', halftimeAfter: null }, id);
  }
});

test('the format\'s overtime becomes "offer"; "none" and a hand-changed rule are kept; trivia is untouched', () => {
  assert.equal(forSession('ukqb', 24).overtime, 'offer');
  assert.equal(forSession('naqt-college', 24).overtime, 'offer');
  const handOvertime = { ...rulesFromPreset('ukqb'), overtime: 'threeThenSuddenDeath' };
  assert.equal(sessionRules(handOvertime, rulesFromPreset('ukqb'), 24).overtime, 'threeThenSuddenDeath');
  const handHalf = structuredClone(rulesFromPreset('ukqb'));
  handHalf.regulation.halftimeAfter = 8;
  assert.deepEqual(sessionRules(handHalf, rulesFromPreset('ukqb'), 24).regulation, { length: 20, unit: 'cycles', halftimeAfter: 8 });
  assert.deepEqual(forSession('consensus', 24), rulesFromPreset('consensus'));
  assert.deepEqual(forSession('gradwrite', null), rulesFromPreset('gradwrite'));
  // Everything else is the format's own.
  const r = forSession('ukqb', 24), base = rulesFromPreset('ukqb');
  for (const key of ['tossup', 'bonus', 'clock', 'subs', 'starterTypes', 'atTime']) assert.deepEqual(r[key], base[key], key);
});

test('the Boilermaker night: a 24-tossup session halves after Q12 and plays all 24', () => {
  let m = playAll(session('ukqb', 24), alternate(11));
  assert.equal(halftimeAt(m), 0, 'no halftime after Q10 or Q11');
  m = tossup(m, 0, 12000);
  assert.equal(halftimeAt(m), 12);
  m = playAll(m, [...alternate(11), 0]);       // Q13 to Q24, Pippa one ahead
  const d = derive(m);
  assert.equal(m.cycles.length, 24);
  assert.equal(d.phase.regulationOver, true);
  assert.equal(d.open.stage, 'awaitingEnd');
  assert.deepEqual(d.scores, [140, 100]);
  assert.equal(d.cycles.every(c => c.flags.length === 0), true);
});

test('before this fix a UK quizbowl session stopped at Q20; a game still does', () => {
  const game = newMatch({ rules: rulesFromPreset('ukqb'), teams: TEAMS, id: 'g', now: 0 });
  const m = playAll(game, [...alternate(19), 0]);
  assert.equal(derive(m).open.stage, 'awaitingEnd');
  assert.throws(() => tossup(m, 0, 99000), { code: 'regulation-over' });
  assert.equal(halftimeAt(m), 10);
});

test('with no packet: no halftime line, no end, Halftime by hand and End match still work', () => {
  let m = playAll(session('ukqb', null), alternate(30));
  let d = derive(m);
  assert.equal(halftimeAt(m), 0);
  assert.equal(d.phase.regulationOver, false);
  assert.equal(d.open.stage, 'starter');
  const fresh = playAll(session('ukqb', null), alternate(13));
  m = applyAction(fresh, { type: 'halftime' }, 50000);
  assert.equal(halftimeAt(m), 13);
  m = applyAction(playAll(m, alternate(4)), { type: 'endMatch' }, 90000);
  d = derive(m);
  assert.equal(d.phase.ended, true);
  assert.deepEqual(d.scores, [90, 80]);
});

test('level after the last tossup: the session waits to be ended as a tie, and End match ends it level', () => {
  const m = playAll(session('ukqb', 20), alternate(20));
  const d = derive(m);
  assert.deepEqual(d.scores, [100, 100]);
  assert.equal(d.open.stage, 'awaitingEnd');
  assert.equal(d.phase.overtime, null);
  assert.throws(() => tossup(m, 0, 99000), { code: 'regulation-over' });
  const ended = derive(applyAction(m, { type: 'endMatch' }, 99000));
  assert.equal(ended.phase.ended, true);
  assert.deepEqual(ended.scores, [100, 100]);
});

test('Sudden death: one undoable choice, then the first score that breaks the tie ends it', () => {
  const level = playAll(session('ukqb', 20), alternate(20));
  let m = applyAction(level, { type: 'suddenDeath' }, 99000);
  let d = derive(m);
  assert.deepEqual(d.phase.overtime, { mode: 'suddenDeath', index: 1 });
  assert.equal(d.open.stage, 'starter');
  assert.throws(() => applyAction(m, { type: 'suddenDeath' }, 99001), { code: 'sudden-death-done' });
  const tenWins = derive(applyAction(m, { type: 'buzz', team: 1, seat: 0, result: 'ten' }, 101000));
  assert.equal(tenWins.phase.ended, true);
  assert.deepEqual(tenWins.scores, [100, 110]);
  assert.equal(tenWins.cycles.at(-1).overtime, true);
  assert.equal(tenWins.open.stage, 'ended', 'no bonus in sudden death');
  // A neg leaves the scores apart, so it ends it at once with no rebound, as a game's sudden death does.
  m = applyAction(m, { type: 'buzz', team: 0, seat: 0, result: 'neg' }, 100000);
  d = derive(m);
  assert.equal(d.phase.ended, true);
  assert.deepEqual(d.scores, [95, 100]);
});

test('Sudden death is refused when the scores are apart, before the end, and under rules that do not offer it', () => {
  const apart = playAll(session('ukqb', 20), [...alternate(19), 0]);
  assert.throws(() => applyAction(apart, { type: 'suddenDeath' }, 99000), { code: 'not-level-at-end' });
  const early = playAll(session('ukqb', 20), alternate(10));
  assert.throws(() => applyAction(early, { type: 'suddenDeath' }, 99000), { code: 'not-level-at-end' });
  const game = playAll(newMatch({ rules: rulesFromPreset('ukqb'), teams: TEAMS, id: 'g', now: 0 }), alternate(20));
  assert.deepEqual(derive(game).phase.overtime, { mode: 'suddenDeath', index: 1 }, 'a game goes straight to sudden death, as before');
  assert.throws(() => applyAction(game, { type: 'suddenDeath' }, 99000), { code: 'no-offer' });
  const ended = applyAction(playAll(session('ukqb', 20), alternate(20)), { type: 'endMatch' }, 99000);
  assert.throws(() => applyAction(ended, { type: 'suddenDeath' }, 99001), { code: 'match-ended' });
});

test('a session saved before 1.23.0 keeps its own rules: 20 starters, halftime after 10, straight to sudden death when level', () => {
  const old = newMatch({ rules: rulesFromPreset('ukqb'), teams: TEAMS, session: true, id: 'o', now: 0 });
  const m = playAll(old, alternate(20));
  assert.equal(halftimeAt(m), 10);
  assert.deepEqual(derive(m).phase.overtime, { mode: 'suddenDeath', index: 1 });
});

test('NAQT in a session: a 24-tossup packet halves after 12 and offers sudden death instead of three starters', () => {
  let m = playAll(session('naqt-college', 24), alternate(24));
  const d = derive(m);
  assert.equal(halftimeAt(m), 12);
  assert.equal(d.open.stage, 'awaitingEnd');
  m = applyAction(m, { type: 'suddenDeath' }, 99000);
  assert.deepEqual(derive(m).phase.overtime, { mode: 'suddenDeath', index: 1 });
});

test('the setup line says what Start will do: the packet\'s length in a session, the format\'s in a game', () => {
  const draft = (session, packetId = null) => ({ presetId: 'ukqb', session, rules: rulesFromPreset('ukqb'), packetId });
  assert.match(rulesSummary(startRules(draft(false))), /20 questions, halftime after 10$/);
  assert.match(rulesSummary(startRules(draft(true))), /no fixed length$/);
});
