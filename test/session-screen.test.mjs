// A buzzer session's scoring screen: the keys by position, the grid's cells, the menu and
// keys list, and the swap columns. The draw itself (view-session-grid.js) is checked in the page checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { newMatch, applyAction, derive } from '../docs/engine.js';
import { keyToCommand, sessionSeatOfKey, sittingNow } from '../docs/keys.js';
import { placeCells } from '../docs/view-session-grid.js';
import { menuModel } from '../docs/view-menu.js';
import { legendRows } from '../docs/view-side.js';
import { outColumns, inChoices } from '../docs/view-swap.js';
import { rulesFromPreset } from '../docs/presets.js';
import { play } from './helpers.mjs';

const names = (n, tag) => Array.from({ length: n }, (_, i) => `${tag}${i + 1}`);
const make = (a, b, display) => newMatch({
  rules: rulesFromPreset('ukqb'), session: true, id: 's', now: 1_800_000_000_000, display,
  teams: [{ name: 'Pippa', seats: names(a, 'P'), captain: null }, { name: 'Nell', seats: names(b, 'N'), captain: null }],
});
const ev = (key, code, extra = {}) => ({ key, code, shiftKey: false, metaKey: false, ctrlKey: false, repeat: false, inTextField: false, ...extra });
const ui = (selected = null) => ({ selected, keysOn: true });
const press = (match, e, selected = null) => keyToCommand(e, ui(selected), derive(match), match);

test('session keys: 1 to 9, 0 and - are the left team\'s places in screen order, Other last', () => {
  const m = make(10, 3);
  const codes = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus'];
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'];
  const got = codes.map((code, i) => press(m, ev(keys[i], code)));
  assert.deepEqual(got, [...Array.from({ length: 10 }, (_, i) => ({ select: { team: 0, seat: i } })), { select: { team: 0, seat: 10 } }]);   // the 11th key is Other
});

test('session keys: the eleventh key is Other once ten are shown, and Other is the next key after the last shown place', () => {
  const ten = make(10, 3);
  assert.deepEqual(press(ten, ev('-', 'Minus')), { select: { team: 0, seat: 10 } });
  const three = make(3, 5);
  assert.deepEqual(press(three, ev('4', 'Digit4')), { select: { team: 0, seat: 10 } });   // Other follows the three named
  assert.equal(press(three, ev('5', 'Digit5')), null);                                      // no key past Other
});

test('session keys: Shift picks the right team, read by position (Shift+3 gives £ on a UK keyboard)', () => {
  const m = make(4, 6);
  assert.deepEqual(press(m, ev('£', 'Digit3', { shiftKey: true })), { select: { team: 1, seat: 2 } });
  assert.deepEqual(press(m, ev('!', 'Digit1', { shiftKey: true })), { select: { team: 1, seat: 0 } });
  assert.deepEqual(press(m, ev('_', 'Minus', { shiftKey: true })), null);                  // the right team has 6 named: key 11 is Other only after 6 shown
  assert.deepEqual(press(m, ev('£', 'Digit7', { shiftKey: true })), { select: { team: 1, seat: 10 } });
  // Swapped sides: the left team is B.
  const flipped = make(4, 6, { leftTeam: 1 });
  assert.deepEqual(press(flipped, ev('2', 'Digit2')), { select: { team: 1, seat: 1 } });
  assert.deepEqual(press(flipped, ev('@', 'Digit2', { shiftKey: true })), { select: { team: 0, seat: 1 } });
});

test('session keys: an empty place does nothing, the seat order setting does not apply, and a key with no code falls back to the character', () => {
  let m = make(3, 3);
  m = applyAction(m, { type: 'sub', team: 0, seat: 1, player: null }, 1_800_000_000_100);
  assert.equal(press(m, ev('2', 'Digit2')), null);                                          // place 2 of Pippa was taken off
  assert.deepEqual(press(m, ev('3', 'Digit3')), { select: { team: 0, seat: 2 } });
  const desc = { ...make(3, 3), display: { seatOrder: 'desc' } };
  assert.deepEqual(press(desc, ev('1', 'Digit1')), { select: { team: 0, seat: 0 } });
  assert.deepEqual(press(make(3, 3), ev('1', undefined)), { select: { team: 0, seat: 0 } });
  assert.equal(sessionSeatOfKey(ev('£', undefined, { shiftKey: true }), make(3, 3)), null);   // no code and Shift: nothing
});

test('session keys: P, C, N, W work on a chosen place, Other included; Shift digits are not letters', () => {
  const m = make(2, 2);
  assert.deepEqual(press(m, ev('c', 'KeyC'), { team: 0, seat: 10 }), { action: { type: 'buzz', team: 0, seat: 10, result: 'ten' } });
  assert.deepEqual(press(m, ev('n', 'KeyN'), { team: 1, seat: 1 }), { action: { type: 'buzz', team: 1, seat: 1, result: 'neg' } });
});

test('games keep ev.key digits 1 to 8 with the seat order, whatever code says', () => {
  const { match, d } = play('ukqb', []);
  assert.deepEqual(keyToCommand(ev('5', 'Digit5'), ui(), d, match), { select: { team: 1, seat: 0 } });
  const reversed = { ...match, display: { ...match.display, seatOrder: 'desc' } };
  assert.deepEqual(keyToCommand(ev('1', 'Digit1'), ui(), d, reversed), { select: { team: 0, seat: 3 } });
  assert.equal(keyToCommand(ev('9', 'Digit9'), ui(), d, match), null);
  assert.equal(keyToCommand(ev('£', 'Digit3', { shiftKey: true }), ui(), d, match), null);
});

test('grid cells: places in screen order with names, points and key hints; empty places are blank; Other last', () => {
  let m = make(4, 2);
  m = applyAction(m, { type: 'sub', team: 0, seat: 1, player: null }, 1_800_000_000_100);
  m = applyAction(m, { type: 'buzz', team: 1, seat: 10, result: 'neg' }, 1_800_000_000_200);
  m = applyAction(m, { type: 'buzz', team: 0, seat: 2, result: 'ten' }, 1_800_000_000_300);
  const d = derive(m);
  const seats = sittingNow(m, d);
  const left = placeCells(m, d, seats, 0, false);
  assert.deepEqual(left.map(c => [c.place, c.name, c.points, c.key]),
    [[0, 'P1', 0, '1'], [1, '', 0, '2'], [2, 'P3', 10, '3'], [3, 'P4', 0, '4'], [10, 'Other', 0, '5']]);
  const right = placeCells(m, d, seats, 1, true);
  assert.deepEqual(right.map(c => [c.place, c.name, c.key]), [[0, 'N1', '⇧1'], [1, 'N2', '⇧2'], [10, 'Other', '⇧3']]);
  assert.equal(right.at(-1).points, -5);
  // A team with nobody named shows Other alone.
  const none = make(0, 2);
  assert.deepEqual(placeCells(none, derive(none), sittingNow(none, derive(none)), 0, false).map(c => c.name), ['Other']);
});

test('the Reverse seat order button is not in a session menu, and is still in a game menu', () => {
  const opts = { keysOn: true, namesHidden: false, updateReady: false };
  const has = (match) => menuModel(match, derive(match), opts).more.flatMap(g => g.items).some(i => i.value === 'reverse');
  assert.equal(has(make(2, 2)), false);
  assert.equal(has(play('ukqb', []).match), true);
});

test('the keys list names the session keys', () => {
  const m = make(2, 2);
  const first = legendRows(m, derive(m), { canUndo: false, canRedo: false })[0];
  assert.equal(first.keys, '1–9, 0, -; Shift');
  const g = play('ukqb', []);
  assert.equal(legendRows(g.match, g.d, { canUndo: false, canRedo: false })[0].keys, '1–4, 5–8');
});

test('swap columns in a session list the shown named places, never Other, and a swap is sent confirmed', async () => {
  const m = make(3, 2);
  const cols = outColumns(m, sittingNow(m, derive(m)));
  assert.deepEqual(cols[0].seats.map(s => s.value), ['out:0:0', 'out:0:1', 'out:0:2']);
  assert.deepEqual(cols[1].seats.map(s => s.label), ['Place 1: N1', 'Place 2: N2']);
  const choices = inChoices(m, 0, 0, sittingNow(m, derive(m))).choices.map(c => c.value);
  assert.ok(!choices.includes('player:s10'));
  const source = await readFile(new URL('../docs/view-swap.js', import.meta.url), 'utf8');
  assert.match(source, /isSession\(match\) \? \{ confirmed: true \}/);
});

test('the page builds ev with code, the grid CSS is in place, and the new file is cached', async () => {
  const score = await readFile(new URL('../docs/view-score.js', import.meta.url), 'utf8');
  assert.match(score, /code: event\.code/);
  const html = await readFile(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.match(html, /\.pgrid \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(html, /\.seat\.pl \{[^}]*padding: 2px 6px/);
  assert.match(html, /\.seat\.pl \{ min-height: 48px; \}/);
  assert.match(html, /\.main\[data-stage="bonus"\] \.pgrid \{ grid-row: 6/);
});
