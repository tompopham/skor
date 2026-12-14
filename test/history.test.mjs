import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, sameVersion } from '../docs/history.js';

// test/history.test.mjs
// Versions are plain objects here; the stack never looks inside them.
const [m0, m1, m2, m3] = [0, 1, 2, 3].map(rev => ({ rev }));

test('undo removes a just-added cycle; a new change clears redo', () => {
  const h = createHistory(m0); h.push(m1); h.push(m2);
  assert.equal(h.undo(), m1); assert.equal(h.canRedo(), true); h.push(m3); assert.equal(h.canRedo(), false);
});
test('keeps at most 200 versions', () => {
  const h = createHistory(0); for (let i = 1; i <= 250; i++) h.push(i);
  let n = 0; while (h.undo() !== null) n++; assert.equal(n, 200);
});
test('a new history has nothing to undo or redo, and both return null', () => {
  const h = createHistory(m0);
  assert.equal(h.current(), m0); assert.equal(h.canUndo(), false); assert.equal(h.canRedo(), false);
  assert.equal(h.undo(), null); assert.equal(h.redo(), null); assert.equal(h.current(), m0);
});
test('current follows push, undo and redo; redo goes forward again', () => {
  const h = createHistory(m0); h.push(m1); h.push(m2);
  assert.equal(h.current(), m2); assert.equal(h.canUndo(), true);
  assert.equal(h.undo(), m1); assert.equal(h.current(), m1);
  assert.equal(h.undo(), m0); assert.equal(h.canUndo(), false); assert.equal(h.undo(), null);
  assert.equal(h.redo(), m1); assert.equal(h.redo(), m2); assert.equal(h.canRedo(), false); assert.equal(h.redo(), null);
  assert.equal(h.current(), m2);
});
test('after a new change the old redo versions are gone for good', () => {
  const h = createHistory(m0); h.push(m1); h.push(m2); h.undo(); h.push(m3);
  assert.equal(h.current(), m3); assert.equal(h.redo(), null);
  assert.equal(h.undo(), m1); assert.equal(h.undo(), m0); assert.equal(h.undo(), null);
});
test('a smaller limit drops the oldest versions first, and undo then redo still round-trips at the limit', () => {
  const h = createHistory(0, 3); for (let i = 1; i <= 5; i++) h.push(i);
  assert.deepEqual([h.undo(), h.undo(), h.undo(), h.undo()], [4, 3, 2, null]);
  assert.deepEqual([h.redo(), h.redo(), h.redo(), h.redo()], [3, 4, 5, null]);
  assert.equal(h.canUndo(), true);
  let n = 0; while (h.undo() !== null) n++; assert.equal(n, 3);
});

// Home then Resume: Resume keeps the Undo list when it reopens the match that is already
// in memory, which is the case only when the stored copy is the same version: the same match, the same rev and the same
// changedAt. Anything else (another match, a later save, another tab's save with the same rev) opens with a fresh history.
test('sameVersion: the same match at the same rev and changedAt is the same version', () => {
  const a = { id: 'm1', rev: 7, changedAt: 1000, cycles: [] };
  assert.equal(sameVersion(a, { ...a }), true);
  assert.equal(sameVersion(a, a), true);
});
test('sameVersion: another id, another rev or another changedAt is not', () => {
  const a = { id: 'm1', rev: 7, changedAt: 1000 };
  assert.equal(sameVersion(a, { ...a, id: 'm2' }), false);
  assert.equal(sameVersion(a, { ...a, rev: 8 }), false);
  assert.equal(sameVersion(a, { ...a, rev: 6 }), false);
  assert.equal(sameVersion(a, { ...a, changedAt: 1001 }), false);
});
test('sameVersion: nothing in memory, or nothing stored, is never the same version', () => {
  const a = { id: 'm1', rev: 0, changedAt: 0 };
  assert.equal(sameVersion(null, a), false);
  assert.equal(sameVersion(a, null), false);
  assert.equal(sameVersion(undefined, undefined), false);
});
