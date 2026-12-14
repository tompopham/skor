import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewOf, stripText, unsaved } from '../docs/view-editor.js';
import { play } from './helpers.mjs';

// The question editor's fixed header: under Cancel and Save, one reserved line says what Save
// would do (the scores after the change, left team first, and any question it would leave flagged) or, when Save is greyed,
// why. Scores worked out by hand: UK quizbowl, a 10 is 10 and each bonus part 10, a power 15.

test('the line gives the scores after the change, left team first', () => {
  const { match } = play('ukqb', ['A1 ten', 'all', 'B1 ten', 'none']);   // 40 to 10
  const draft = structuredClone(match.cycles[0]);
  draft.buzzes[0].result = 'power';                                      // 15 + 30 = 45
  assert.deepEqual(stripText(match, 0, previewOf(match, match.cycles[0].id, draft)), { error: false, text: 'After: Team A 45, Team B 10' });
  const swapped = { ...match, display: { ...match.display, leftTeam: 1 } };
  assert.deepEqual(stripText(swapped, 0, previewOf(swapped, match.cycles[0].id, draft)), { error: false, text: 'After: Team B 10, Team A 45' });
});

test('a negative score has a true minus sign, and a long name is cut short', () => {
  const teams = [
    { name: 'University of Edinburgh Quiz Society A', seats: ['A1', 'A2', 'A3', 'A4'], captain: null },
    { name: 'Oxford B', seats: ['B1', 'B2', 'B3', 'B4'], captain: null },
  ];
  const { match } = play('ukqb', ['A1 neg', 'B1 wrong'], { teams });
  const draft = structuredClone(match.cycles[0]);
  assert.deepEqual(stripText(match, 0, previewOf(match, match.cycles[0].id, draft)), { error: false, text: 'After: University of Ed… −5, Oxford B 0' });
});

test('when Save would be refused, the line is the reason', () => {
  const { match } = play('ukqb', ['A1 ten', 'all']);
  const draft = structuredClone(match.cycles[0]);
  draft.dead = true;
  const strip = stripText(match, 0, previewOf(match, match.cycles[0].id, draft));
  assert.equal(strip.error, true);
  assert.match(strip.text, /marked dead/);
});

test('the line names the questions the change would leave flagged', () => {
  // Two questions of regulation, level at 40 each, then sudden death: A2 gets Q3 and ends the match. Making Q2's buzz wrong
  // ends regulation 40 to 0 after Q2, so Q3 now comes after the end of the match and is flagged.
  const { match } = play('ukqb', ['A1 ten', 'all', 'B1 ten', 'all', 'A2 ten'], { rules: { regulation: { length: 2, halftimeAfter: null } } });
  const draft = structuredClone(match.cycles[1]);
  draft.buzzes[0].result = 'wrong';
  draft.bonus = null;
  assert.deepEqual(stripText(match, 1, previewOf(match, match.cycles[1].id, draft)), { error: false, text: 'After: Team A 40, Team B 0 · Q3 flagged' });
});

test('unsaved: only a change the editor can make counts, not protests or throw-outs recorded meanwhile', () => {
  const { match } = play('ukqb', ['A1 ten', 'all']);
  const saved = match.cycles[0];
  const draft = structuredClone(saved);
  assert.equal(unsaved(draft, saved), false);
  assert.equal(unsaved({ ...draft, protests: [{ team: 0 }], thrownOut: [{ part: 'tossup' }] }, saved), false);
  assert.equal(unsaved({ ...draft, note: 'checked' }, saved), true);
  assert.equal(unsaved({ ...draft, buzzes: [{ ...draft.buzzes[0], result: 'power' }] }, saved), true);
  // The same cycle with its keys in another order is not a change.
  assert.equal(unsaved(Object.fromEntries(Object.entries(draft).reverse()), saved), false);
});
