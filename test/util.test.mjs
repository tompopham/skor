// site/util.js: the small helpers several modules share, each written once. The modules that used to hold their own copy
// (and view-common.js and td-check.js, which still hand some of them on) must give back the very same function.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MINUS, fmt, fold, isCorrect, isObject, isTeam, joinAnd, leftRight, list, pad, plural, repeatText, teamName, teamWords,
} from '../docs/util.js';
import * as viewCommon from '../docs/view-common.js';
import { fold as foldInTdCheck } from '../docs/td-check.js';

test('isObject: a plain object only, not null, an array or a primitive', () => {
  assert.equal(isObject({}), true);
  assert.equal(isObject({ a: 1 }), true);
  for (const other of [null, undefined, [], [1], 'text', 0, 5, true, () => {}]) assert.equal(isObject(other), false, String(other));
});

test('list: the array itself, or an empty one for anything else', () => {
  const given = [1, 2];
  assert.equal(list(given), given);
  for (const other of [null, undefined, {}, 'ab', 3]) assert.deepEqual(list(other), []);
});

test('fmt writes a real minus sign for a negative number, and plain digits otherwise', () => {
  assert.equal(MINUS, '−');
  assert.equal(fmt(-5), '−5');
  assert.equal(fmt(0), '0');
  assert.equal(fmt(30), '30');
});

test('pad: two digits at least', () => {
  assert.equal(pad(7), '07');
  assert.equal(pad(12), '12');
  assert.equal(pad('3'), '03');
  assert.equal(pad(123), '123');
});

test('plural: one or many, with the usual s unless the word is given its own plural', () => {
  assert.equal(plural(1, 'game'), '1 game');
  assert.equal(plural(0, 'game'), '0 games');
  assert.equal(plural(2, 'game'), '2 games');
  assert.equal(plural(1, 'bonus', 'bonuses'), '1 bonus');
  assert.equal(plural(3, 'bonus', 'bonuses'), '3 bonuses');
});

test('joinAnd: "A", "A and B", "A, B and C", and nothing for no items', () => {
  assert.equal(joinAnd([]), '');
  assert.equal(joinAnd(['A']), 'A');
  assert.equal(joinAnd(['A', 'B']), 'A and B');
  assert.equal(joinAnd(['A', 'B', 'C']), 'A, B and C');
});

test('fold: the same name whatever the case, accents, apostrophes or spacing', () => {
  assert.equal(fold('  José   O’Brien '), 'jose obrien');
  assert.equal(fold("O'Brien"), fold('O’Brien'));
  assert.equal(fold(null), '');
  assert.equal(fold(undefined), '');
  assert.equal(fold('Ålesund'), 'alesund');
  assert.equal(fold('Ανδρέας'), 'ανδρεας');
  assert.equal(fold('हिन्दी'), 'हिन्दी', 'a Hindi vowel sign is part of the name, not an accent');
});

test('isTeam and teamWords follow the number of teams, two when there is no match', () => {
  const game = { teams: [{}, {}] };
  const session = { teams: [{}, {}, {}, {}] };
  assert.equal(isTeam(0, game), true);
  assert.equal(isTeam(1, game), true);
  assert.equal(isTeam(2, game), false);
  assert.equal(isTeam(3, session), true);
  assert.equal(isTeam(4, session), false);
  assert.equal(isTeam(-1, game), false);
  assert.equal(isTeam(0.5, game), false);
  assert.equal(isTeam('0', game), false);
  assert.equal(isTeam(1), true, 'with no match, a game');
  assert.equal(isTeam(2), false);
  assert.equal(teamWords(game), 'team 0 or 1');
  assert.equal(teamWords(undefined), 'team 0 or 1');
  assert.equal(teamWords(session), 'team 0 to 3');
});

test('teamName: the name typed, or Team A to Team D', () => {
  const match = { teams: [{ name: '  Edinburgh A ' }, { name: '' }, { name: null }, {}] };
  assert.equal(teamName(match, 0), 'Edinburgh A');
  assert.equal(teamName(match, 1), 'Team B');
  assert.equal(teamName(match, 2), 'Team C');
  assert.equal(teamName(match, 3), 'Team D');
});

test('isCorrect: a power or a ten, never a neg or a wrong answer', () => {
  assert.equal(isCorrect({ result: 'power' }), true);
  assert.equal(isCorrect({ result: 'ten' }), true);
  assert.equal(isCorrect({ result: 'neg' }), false);
  assert.equal(isCorrect({ result: 'wrong' }), false);
});

test('leftRight: the left team first, then the right, then teams 3 and 4', () => {
  assert.deepEqual(leftRight({ teams: [{}, {}] }), [0, 1]);
  assert.deepEqual(leftRight({ teams: [{}, {}], display: { leftTeam: 1 } }), [1, 0]);
  assert.deepEqual(leftRight({ teams: [{}, {}, {}, {}], display: { leftTeam: 1 } }), [1, 0, 2, 3]);
  assert.deepEqual(leftRight({ teams: [{}, {}, {}] }), [0, 1, 2]);
});

test('repeatText names the question that first played the bonus', () => {
  assert.equal(repeatText(7, 12), 'Bonus 7 was already played at Q12');
});

test('the modules that used to hold their own copies hand on the same functions', () => {
  for (const name of ['MINUS', 'fmt', 'isCorrect', 'leftRight', 'repeatText', 'teamName']) {
    assert.equal(viewCommon[name], { MINUS, fmt, isCorrect, leftRight, repeatText, teamName }[name], name);
  }
  assert.equal(foldInTdCheck, fold);
});
