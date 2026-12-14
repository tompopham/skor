import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, derive } from '../engine.js';
import { play, refused } from './helpers.mjs';

test('set closes when every part has a result', () => {
  const { d } = play('ukqb', ['A1 ten', 'parts 1 0 1']);
  assert.deepEqual(d.scores, [30, 0]); assert.equal(d.open.stage, 'starter');
});
test('bonus actions with no bonus open are refused', () => {
  assert.equal(refused('ukqb', ['A1 ten', 'parts 1 1 1'], 'close'), 'no-open-bonus');
});
test('all got and none got', () => {
  assert.deepEqual(play('ukqb', ['A1 ten', 'all']).d.scores, [40, 0]);
  assert.deepEqual(play('ukqb', ['A1 ten', 'none']).d.scores, [10, 0]);
});
test('close marks unmarked parts missed', () => {
  assert.deepEqual(play('ukqb', ['A1 ten', 'parts 1', 'close']).d.scores, [20, 0]);
});
test('SC bounce-back at full value, controlling team first', () => {
  const { d } = play('sc', ['A1 ten', 'parts 1 0 1', 'other 1']);
  assert.deepEqual(d.scores, [30, 10]); assert.deepEqual(d.cycles[0].bounce, [0, 10]);
});
test('SC sweep: reward 10 kept apart from own bonus', () => {
  const { d } = play('sc', ['A1 ten', 'all']);
  assert.deepEqual(d.scores, [50, 0]); assert.deepEqual(d.cycles[0].ownBonus, [30, 0]);
  assert.deepEqual(d.cycles[0].reward, [10, 0]);
});
test('SC: a bounced part means no reward for either team', () => {
  const { d } = play('sc', ['A1 ten', 'parts 1 1 0', 'other 1']);
  assert.deepEqual(d.cycles[0].reward, [0, 0]);
});
test('QLL pass-over worth 5', () => {
  assert.deepEqual(play('qll', ['A1 ten', 'parts 1 1 0', 'other 1']).d.scores, [30, 5]);
});
test('None got with bounce-backs offers every part', () => {
  const { d } = play('sc', ['A1 ten', 'none']);
  assert.equal(d.open.stage, 'bonus'); assert.ok(d.open.bonus.parts.every(p => p.offered));
});
test('a second close marks the rest missed by the other team', () => {
  assert.deepEqual(play('sc', ['A1 ten', 'none', 'other 1', 'close']).d.scores, [10, 10]);
});
test('pass rest (NAQT)', () => {
  const { match, d } = play('naqt-college', ['A1 ten', 'parts 1', 'passrest']);
  assert.deepEqual(d.scores, [20, 0]);
  assert.deepEqual(match.cycles[0].bonus.parts.map(p => p.ctrl), ['got', 'passed', 'passed']);
});
test('typed total: in range accepted, out of range or with bounce-backs refused, never a reward', () => {
  assert.deepEqual(play('buzzerquiz', ['A1 ten', 'total 15']).d.scores, [25, 0]);
  assert.equal(refused('ukqb', ['A1 ten'], 'total 35'), 'total-out-of-range');
  assert.equal(refused('sc', ['A1 ten'], 'total 30'), 'total-not-with-bounce');
});
test('UC 3 x 5', () => { assert.deepEqual(play('uc', ['A1 ten', 'all']).d.scores, [25, 0]); });
test('paired numbering skips a dead cycle; next unused does not', () => {
  const steps = ['A1 ten', 'all', 'A1 ten', 'all', 'A1 ten', 'all', 'dead', 'A1 ten'];
  assert.equal(play('naqt-college', steps).d.open.bonus.number, 5);
  assert.equal(play('ukqb', steps).d.open.bonus.number, 4);
});
test('UC held set: next correct normal starter plays it, the one after returns to its own', () => {
  const { d } = play('uc', ['A1 ten', 'all', 'type picture', 'dead', 'B1 ten', 'all', 'A1 ten']);
  assert.equal(d.cycles[2].bonusNumber, 2); assert.equal(d.cycles[2].heldKind, 'picture');
  assert.equal(d.open.bonus.number, 4);
});
test('UC: a correct picture starter plays its own set and leaves the queue', () => {
  const { d } = play('uc', ['type music', 'dead', 'type picture', 'A1 ten', 'all', 'B1 ten']);
  assert.equal(d.cycles[1].bonusNumber, 2); assert.equal(d.open.bonus.number, 1);
});
test('bonus number override shows but changes no score', () => {
  const { d } = play('ukqb', ['A1 ten', 'bonusno 7']); assert.equal(d.open.bonus.number, 7);
});
test('the old site\'s reward leak cannot happen', () => {
  // a set that ended without a sweep carries nothing into the next set's reward check
  const { d } = play('sc', ['A1 ten', 'parts 1 1', 'close', 'other 0', 'A1 ten', 'all']);
  assert.deepEqual(d.cycles[1].reward, [10, 0]); assert.deepEqual(d.cycles[0].reward, [0, 0]);
});

// Additions beyond the brief: the refusal codes this task adds (the part mark among them), the
// starter type changing during a held set, and the open bonus's offers and choices.
test('a part mark with no bonus open is refused', () => {
  assert.equal(refused('ukqb', [], 'parts 1'), 'no-open-bonus');
  assert.equal(refused('ukqb', ['A1 neg'], 'parts 1'), 'no-open-bonus');      // a starter is open, no bonus
  assert.equal(refused('ukqb', ['A1 ten', 'all'], 'bonusno 3'), 'no-open-bonus');
});
test('bonus refusals: a part the set does not have, an unoffered part, pass rest, totals', () => {
  const { match } = play('ukqb', ['A1 ten']);
  const code = action => { try { applyAction(match, action, 2); } catch (e) { return e.code; } };
  assert.equal(code({ type: 'part', index: 3, side: 'ctrl', result: 'got' }), 'too-many-parts');
  assert.equal(code({ type: 'part', index: 0, side: 'other', result: 'got' }), 'part-not-offered');
  assert.equal(code({ type: 'part', index: 0, side: 'ctrl', result: 'passed' }), 'bad-action');
  assert.equal(refused('ukqb', ['A1 ten'], 'passrest'), 'pass-rest-off');
  assert.equal(refused('naqt-college', ['A1 ten', 'parts 1 1'], 'passrest'), undefined);
  assert.equal(refused('naqt-college', ['A1 ten', 'none'], 'passrest'), 'no-open-bonus');  // set already closed
  assert.equal(refused('naqt-college', ['A1 ten', 'parts 1 1 0'], 'passrest', { rules: { bonus: { bounce: 'same' } } }),
    'nothing-to-pass');                                                  // only the other team's mark is pending
  assert.equal(refused('ukqb', ['A1 ten'], 'total -5'), 'total-out-of-range');
  assert.equal(refused('ukqb', ['A1 ten'], 'total 30'), undefined);
  assert.equal(refused('sc', ['A1 ten', 'parts 0'], 'other 1'), undefined);  // a missed part is offered
});
test('a controlling mark changed away from missed withdraws the offer', () => {
  let { match } = play('sc', ['A1 ten', 'parts 0']);
  match = applyAction(match, { type: 'part', index: 0, side: 'other', result: 'got' }, 3);
  match = applyAction(match, { type: 'part', index: 0, side: 'ctrl', result: 'got' }, 4);
  assert.deepEqual(match.cycles[0].bonus.parts[0], { ctrl: 'got', other: null });
  assert.deepEqual(derive(match).scores, [20, 0]);
});
test('a typed total stands instead of the part marks and closes the set', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'parts 1', 'total 20']);
  assert.deepEqual(d.scores, [30, 0]); assert.equal(d.open.stage, 'starter');
  assert.deepEqual(match.cycles[0].bonus.parts.map(p => p.ctrl), [null, null, null]);
  assert.equal(match.cycles[0].bonus.total, 20);
});
test('the open bonus says what the panel can offer', () => {
  const naqt = play('naqt-college', ['A1 ten']).d.open.bonus;
  assert.deepEqual([naqt.canPassRest, naqt.canTotal, naqt.number, naqt.heldKind], [true, true, 1, null]);
  const sc = play('sc', ['B2 ten', 'parts 1 0']).d.open.bonus;
  assert.deepEqual([sc.team, sc.canPassRest, sc.canTotal], [1, false, false]);
  assert.deepEqual(sc.parts.map(p => p.offered), [false, true, false]);
});
test('UC: changing the starter type during the bonus moves the held set', () => {
  const held = play('uc', ['type picture', 'dead', 'A1 ten']).d;
  assert.deepEqual([held.open.bonus.number, held.open.bonus.heldKind], [1, 'picture']);
  const own = play('uc', ['type picture', 'dead', 'A1 ten', 'type picture']).d;
  assert.deepEqual([own.open.bonus.number, own.open.bonus.heldKind], [2, null]);
  // the queue is untouched, so the next correct normal starter still plays the held set
  assert.equal(play('uc', ['type picture', 'dead', 'A1 ten', 'type picture', 'all', 'B1 ten']).d.open.bonus.number, 1);
});
test('the override changes only its own cycle\'s number', () => {
  const { d } = play('ukqb', ['A1 ten', 'bonusno 7', 'all', 'B1 ten']);
  assert.deepEqual(d.scores, [40, 10]); assert.equal(d.cycles[0].bonusNumber, 7);
  assert.equal(d.open.bonus.number, 1);   // v2 2.1: the lowest number not yet played (1.0.4 gave 2, counting bonuses played)
  assert.equal(play('ukqb', ['dead']).d.cycles[0].bonusNumber, null);
});

// ---- Version 2, 2.1: bonus numbers under next unused ----
// A cycle that plays a bonus gets the lowest number from 1 up that no earlier cycle has played, hand-typed
// numbers included. A typed number that was already played is kept, and says which question played it.
const setsPlayed = n => Array.from({ length: n }, (_, i) => [i % 2 === 0 ? 'A1 ten' : 'B1 ten', 'all']).flat();
test('next unused: a typed number ahead is skipped later and the gap is filled first', () => {
  const { d } = play('ukqb', [...setsPlayed(3), 'A1 ten', 'bonusno 6', 'all', ...setsPlayed(2), 'A1 ten']);
  assert.deepEqual(d.cycles.map(c => c.bonusNumber), [1, 2, 3, 6, 4, 5, 7]);
  assert.equal(d.open.bonus.number, 7);
  assert.deepEqual(d.cycles.map(c => c.bonusRepeatOf), Array(7).fill(null));
});
test('next unused: a typed number already played is kept and marked as a repeat', () => {
  const { d } = play('ukqb', [...setsPlayed(3), 'A1 ten', 'bonusno 2', 'all', 'B1 ten']);
  assert.equal(d.cycles[3].bonusNumber, 2); assert.equal(d.cycles[3].bonusRepeatOf, 2);
  assert.equal(d.cycles[4].bonusNumber, 4); assert.equal(d.cycles[4].bonusRepeatOf, null);
  assert.deepEqual(d.cycles.slice(0, 3).map(c => c.bonusRepeatOf), [null, null, null]);
});
test('next unused: the repeat is shown on the open bonus, and says the question that played the number first', () => {
  const { d } = play('ukqb', ['dead', ...setsPlayed(2), 'A1 ten', 'bonusno 1']);
  assert.equal(d.open.bonus.number, 1); assert.equal(d.open.bonus.repeatOf, 2);
  const clear = play('ukqb', [...setsPlayed(1), 'A1 ten']).d;
  assert.equal(clear.open.bonus.repeatOf, null);
});
test('paired numbering is unchanged by a typed number', () => {
  const { d } = play('naqt-college', [...setsPlayed(3), 'A1 ten', 'bonusno 7', 'all', 'B1 ten']);
  assert.deepEqual(d.cycles.map(c => c.bonusNumber), [1, 2, 3, 7, 5]);
  assert.equal(d.open.bonus.number, 5);
});
