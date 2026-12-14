import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, derive } from '../docs/engine.js';
import { keyToCommand, tapGuard } from '../docs/keys.js';
import { play } from './helpers.mjs';

// test/keys.test.mjs
// Fixtures. k: a key event; ui: the screen's key state (a seat chosen, if any, and keys on).
const k = (key, extra = {}) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, repeat: false, inTextField: false, ...extra });
const ui = (selected = null, extra = {}) => ({ selected, keysOn: true, ...extra });
const A1 = { team: 0, seat: 0 };
const swapSides = match => ({ ...match, display: { ...match.display, leftTeam: 1 } });
const reverseSeats = match => ({ ...match, display: { ...match.display, seatOrder: 'desc' } });
const cmd = (key, selected, { d, match }, extra = {}) => keyToCommand(k(key, extra), ui(selected), d, match);
const buzz = (team, seat, result) => ({ action: { type: 'buzz', team, seat, result } });

const { match: m0, d: d0 } = play('ukqb', []);
const ukqbBonus = play('ukqb', ['A1 ten']);                  // a set open, nothing marked
const { match: mACF } = play('acf', []);
const { match: mSC, d: dOffered } = play('sc', ['A1 ten', 'parts 0']);   // part 1 missed, so offered
const short = { teams: [{ name: 'Team A', seats: ['A1', 'A2', 'A3', ''], captain: null },
                        { name: 'Team B', seats: ['B1', 'B2', 'B3', 'B4'], captain: null }] };
const { match: mShort } = play('ukqb', [], short);

test('seat then result', () => {
  assert.deepEqual(keyToCommand(k('1'), ui(), d0, m0), { select: { team: 0, seat: 0 } });
  assert.deepEqual(keyToCommand(k('n'), ui({ team: 0, seat: 0 }), d0, m0),
                   { action: { type: 'buzz', team: 0, seat: 0, result: 'neg' } });
});
test('5 to 8 follow the screen when sides are swapped', () => {
  const swapped = { ...m0, display: { leftTeam: 1, seatOrder: 'asc' } };
  assert.deepEqual(keyToCommand(k('5'), ui(), d0, swapped), { select: { team: 0, seat: 0 } });
});
test('J marks the other team once the part has been offered', () => {
  // d with an open SC bonus where part 1 is offered
  assert.deepEqual(keyToCommand(k('j'), ui(), dOffered, mSC),
                   { action: { type: 'part', index: 0, side: 'other', result: 'got' } });
});
test('ignored: repeats, text fields, keys off, empty seats, P when powers are off', () => {
  assert.equal(keyToCommand({ ...k('1'), repeat: true }, ui(), d0, m0), null);
  assert.equal(keyToCommand({ ...k('1'), inTextField: true }, ui(), d0, m0), null);
  assert.equal(keyToCommand(k('1'), { ...ui(), keysOn: false }, d0, m0), null);
  assert.equal(keyToCommand(k('4'), ui(), d0, mShort), null);
  assert.equal(keyToCommand(k('p'), ui({ team: 0, seat: 0 }), d0, mACF), null);
});
test('Cmd+Z and Cmd+Shift+Z', () => {
  assert.deepEqual(keyToCommand({ ...k('z'), metaKey: true }, ui(), d0, m0), { ui: 'undo' });
  assert.deepEqual(keyToCommand({ ...k('Z'), metaKey: true, shiftKey: true }, ui(), d0, m0), { ui: 'redo' });
});
test('tap guard ignores taps within 350 ms of a stage change', () => {
  assert.equal(tapGuard(1000, 800), true); assert.equal(tapGuard(1200, 800), false);
});

// ---- Seats: 1 to 4 left, 5 to 8 right, in screen order ---------------------------------------

test('1 to 4 are the left team and 5 to 8 the right, top to bottom', () => {
  assert.deepEqual(['1', '2', '3', '4'].map(key => cmd(key, null, { d: d0, match: m0 }).select),
    [0, 1, 2, 3].map(seat => ({ team: 0, seat })));
  assert.deepEqual(['5', '6', '7', '8'].map(key => cmd(key, null, { d: d0, match: m0 }).select),
    [0, 1, 2, 3].map(seat => ({ team: 1, seat })));
});
test('swapped sides put team 1 on 1 to 4; reversed seat order runs seats 4 to 1', () => {
  assert.deepEqual(cmd('1', null, { d: d0, match: swapSides(m0) }), { select: { team: 1, seat: 0 } });
  assert.deepEqual(cmd('1', null, { d: d0, match: reverseSeats(m0) }), { select: { team: 0, seat: 3 } });
  assert.deepEqual(cmd('8', null, { d: d0, match: reverseSeats(m0) }), { select: { team: 1, seat: 0 } });
  assert.deepEqual(cmd('6', null, { d: d0, match: reverseSeats(swapSides(m0)) }), { select: { team: 0, seat: 2 } });
});
test('digits outside 1 to 8 do nothing', () => {
  assert.equal(cmd('0', null, { d: d0, match: m0 }), null); assert.equal(cmd('9', null, { d: d0, match: m0 }), null);
});
test('a team that has buzzed wrong is grey: its keys do nothing, the other team can still be chosen', () => {
  const x = play('ukqb', ['A1 neg']);
  assert.equal(cmd('2', null, x), null);
  assert.deepEqual(cmd('5', null, x), { select: { team: 1, seat: 0 } });
});
test('seat keys do nothing while a bonus is open, after the match has ended or at a Streak', () => {
  assert.equal(cmd('1', null, ukqbBonus), null);
  assert.equal(cmd('1', null, play('ukqb', ['end'])), null);
  assert.equal(cmd('1', null, play('consensus', ['format streak'])), null);
});
test('an empty seat is skipped on either side, and when seats are reversed', () => {
  assert.equal(cmd('4', null, { d: d0, match: mShort }), null);
  assert.deepEqual(cmd('3', null, { d: d0, match: mShort }), { select: { team: 0, seat: 2 } });
  assert.equal(cmd('1', null, { d: d0, match: reverseSeats(mShort) }), null);
  assert.equal(cmd('8', null, { d: d0, match: swapSides(mShort) }), null);   // team 0 is on the right
});
test('Jailbreak: a jailed seat does nothing; Split: only the seats put on the set can be chosen', () => {
  const jail = play('consensus', ['format jailbreak', 'A1 ten']);
  assert.equal(cmd('1', null, jail), null); assert.deepEqual(cmd('2', null, jail), { select: { team: 0, seat: 1 } });
  const split = play('consensus', ['split A12 B3']);
  assert.deepEqual(cmd('2', null, split), { select: { team: 0, seat: 1 } });
  assert.equal(cmd('3', null, split), null); assert.equal(cmd('5', null, split), null);
  assert.deepEqual(cmd('7', null, split), { select: { team: 1, seat: 2 } });
});

// ---- Results after a seat --------------------------------------------------------------------

test('P, C, N and W score the chosen seat as power, 10, neg and wrong', () => {
  const x = { d: d0, match: m0 };
  assert.deepEqual(cmd('p', A1, x), buzz(0, 0, 'power')); assert.deepEqual(cmd('c', A1, x), buzz(0, 0, 'ten'));
  assert.deepEqual(cmd('n', A1, x), buzz(0, 0, 'neg')); assert.deepEqual(cmd('w', A1, x), buzz(0, 0, 'wrong'));
  assert.deepEqual(cmd('c', { team: 1, seat: 3 }, x), buzz(1, 3, 'ten'));
});
test('letters work in capitals too (Caps Lock or Shift)', () => {
  assert.deepEqual(cmd('N', A1, { d: d0, match: m0 }), buzz(0, 0, 'neg'));
  assert.deepEqual(cmd('C', A1, { d: d0, match: m0 }, { shiftKey: true }), buzz(0, 0, 'ten'));
});
test('a result key with no seat chosen asks for one (review change 9, 1.6.0); a seat no longer open does nothing', () => {
  assert.deepEqual(cmd('c', null, { d: d0, match: m0 }), { hint: 'Choose a seat first' });
  const x = play('ukqb', ['A1 neg']);
  assert.equal(cmd('c', A1, x), null);                       // team A has had its turn
  assert.deepEqual(cmd('c', { team: 1, seat: 0 }, x), buzz(1, 0, 'ten'));
  assert.equal(cmd('c', { team: 0, seat: 3 }, { d: d0, match: mShort }), null);   // empty seat
});
test('P needs powers in the rules, by the match record and by derive', () => {
  assert.equal(cmd('p', A1, play('acf', [])), null);
  assert.equal(cmd('p', A1, { d: d0, match: mACF }), null);
  assert.deepEqual(cmd('p', A1, play('pace', [])), buzz(0, 0, 'power'));
});
test('result keys do nothing during a bonus', () => {
  assert.equal(cmd('c', { team: 1, seat: 0 }, ukqbBonus), null);
});
test('trivia: C on a Jackpot clue gives the engine a plain 10 and it scores the clue value', () => {
  const x = play('consensus', ['format jackpot', 'clue', 'clue']);
  const command = cmd('c', { team: 1, seat: 1 }, x);
  assert.deepEqual(command, buzz(1, 1, 'ten'));
  assert.deepEqual(derive(applyAction(x.match, command.action, 99)).scores, [0, 20]);
});

// ---- Dead and lost turn ----------------------------------------------------------------------

test('Space is a dead starter, with or without a seat chosen, and only while a starter is open', () => {
  assert.deepEqual(cmd(' ', null, { d: d0, match: m0 }), { action: { type: 'dead' } });
  assert.deepEqual(cmd(' ', A1, { d: d0, match: m0 }), { action: { type: 'dead' } });
  assert.equal(cmd(' ', null, ukqbBonus), null);
});
test('[ and ] make the left and right team lose their turn, following the screen', () => {
  assert.deepEqual(cmd('[', null, { d: d0, match: m0 }), { action: { type: 'lostTurn', team: 0 } });
  assert.deepEqual(cmd(']', null, { d: d0, match: m0 }), { action: { type: 'lostTurn', team: 1 } });
  assert.deepEqual(cmd('[', null, { d: d0, match: swapSides(m0) }), { action: { type: 'lostTurn', team: 1 } });
  assert.deepEqual(cmd(']', null, { d: d0, match: swapSides(m0) }), { action: { type: 'lostTurn', team: 0 } });
});
test('[ and ] do nothing for a team that has had its turn, or during a bonus', () => {
  const x = play('ukqb', ['A1 neg']);
  assert.equal(cmd('[', null, x), null); assert.deepEqual(cmd(']', null, x), { action: { type: 'lostTurn', team: 1 } });
  assert.equal(cmd('[', null, ukqbBonus), null);
});
test('the actions keys give are ones the engine accepts', () => {
  for (const key of [' ', '[', ']']) {
    const { action } = cmd(key, null, { d: d0, match: m0 });
    assert.doesNotThrow(() => applyAction(m0, action, 1));
  }
});

// ---- Bonus keys ------------------------------------------------------------------------------

test('J, K and L mark parts 1, 2 and 3 got for the controlling team', () => {
  const x = ukqbBonus;
  assert.deepEqual(['j', 'k', 'l'].map(key => cmd(key, null, x)),
    [0, 1, 2].map(index => ({ action: { type: 'part', index, side: 'ctrl', result: 'got' } })));
});
test('pressing a part key again clears the part', () => {
  const x = play('ukqb', ['A1 ten', 'parts 1']);
  assert.deepEqual(cmd('j', null, x), { action: { type: 'part', index: 0, side: 'ctrl', result: null } });
  assert.deepEqual(cmd('k', null, x), { action: { type: 'part', index: 1, side: 'ctrl', result: 'got' } });
});
test('a part the controlling team missed, with no bounce-backs, can still be marked got', () => {
  const x = play('ukqb', ['A1 ten', 'parts 0']);
  assert.deepEqual(cmd('j', null, x), { action: { type: 'part', index: 0, side: 'ctrl', result: 'got' } });
});
test('an offered part: its key is for the other team, and again clears that mark; other parts stay with the controlling team', () => {
  assert.deepEqual(cmd('k', null, { d: dOffered, match: mSC }), { action: { type: 'part', index: 1, side: 'ctrl', result: 'got' } });
  const marked = play('sc', ['A1 ten', 'parts 0', 'other 1']);
  assert.deepEqual(cmd('j', null, marked), { action: { type: 'part', index: 0, side: 'other', result: null } });
  const missed = play('sc', ['A1 ten', 'parts 0', 'other 0']);
  assert.deepEqual(cmd('j', null, missed), { action: { type: 'part', index: 0, side: 'other', result: 'got' } });
});
test('a part key does nothing outside a bonus, or past the last part of a short set', () => {
  assert.equal(cmd('j', null, { d: d0, match: m0 }), null);
  const one = play('ukqb', ['A1 ten'], { rules: { bonus: { parts: 1 } } });
  assert.notEqual(cmd('j', null, one), null); assert.equal(cmd('k', null, one), null); assert.equal(cmd('l', null, one), null);
});
test('A is all got and Enter closes the bonus; neither works with no bonus open', () => {
  assert.deepEqual(cmd('a', null, ukqbBonus), { action: { type: 'allGot' } });
  assert.deepEqual(cmd('Enter', null, ukqbBonus), { action: { type: 'closeBonus' } });
  assert.equal(cmd('a', null, { d: d0, match: m0 }), null); assert.equal(cmd('Enter', null, { d: d0, match: m0 }), null);
});
test('Enter in a bounce-back set is still closeBonus, and the engine takes it twice', () => {
  const { action } = cmd('Enter', null, { d: dOffered, match: mSC });
  assert.deepEqual(action, { type: 'closeBonus' });
  assert.doesNotThrow(() => applyAction(applyAction(mSC, action, 1), action, 2));
});

// ---- Starter type, time called, cancel -------------------------------------------------------

test('T cycles normal, picture, music and back to normal, for the open starter', () => {
  const kinds = steps => cmd('t', null, play('uc', steps)).action.kind;
  assert.equal(kinds([]), 'picture'); assert.equal(kinds(['type picture']), 'music');
  assert.equal(kinds(['type music']), 'normal'); assert.equal(kinds(['A1 neg']), 'picture');
  assert.equal(cmd('t', null, play('uc', [])).action.type, 'starterType');
});
test('T starts again at normal once a cycle has closed, and does nothing when starter types are off or a bonus is open', () => {
  assert.equal(cmd('t', null, play('uc', ['type music', 'dead'])).action.kind, 'picture');
  assert.equal(cmd('t', null, { d: d0, match: m0 }), null);
  assert.equal(cmd('t', null, play('uc', ['A1 ten'])), null);
});
test('G is time called, once, and not after regulation or the match is over', () => {
  assert.deepEqual(cmd('g', null, { d: d0, match: m0 }), { action: { type: 'timeCalled' } });
  assert.equal(cmd('g', null, play('naqt-college', ['time'])), null);
  assert.equal(cmd('g', null, play('ukqb', ['end'])), null);
  assert.equal(cmd('g', null, play('ukqb', Array(20).fill('dead'))), null);
});
test('Esc cancels, even with nothing chosen', () => {
  assert.deepEqual(cmd('Escape', A1, { d: d0, match: m0 }), { ui: 'cancel' });
  assert.deepEqual(cmd('Escape', null, { d: d0, match: m0 }), { ui: 'cancel' });
});

// ---- Modifiers, other keys, and the switches -------------------------------------------------

test('Ctrl+Z is undo and Ctrl+Shift+Z redo, as well as Cmd', () => {
  assert.deepEqual(keyToCommand(k('z', { ctrlKey: true }), ui(), d0, m0), { ui: 'undo' });
  assert.deepEqual(keyToCommand(k('z', { ctrlKey: true, shiftKey: true }), ui(), d0, m0), { ui: 'redo' });
});
test('other Cmd or Ctrl combinations are left to the browser', () => {
  for (const key of ['c', 'r', 'n', 'p', 'a', '1', 'w']) {
    assert.equal(keyToCommand(k(key, { metaKey: true }), ui(A1), d0, m0), null);
    assert.equal(keyToCommand(k(key, { ctrlKey: true }), ui(A1), d0, m0), null);
  }
});
test('keys that are not in the table do nothing', () => {
  for (const key of ['x', 'q', 'Tab', 'Shift', 'Backspace', 'ArrowUp', '{', '!', 'constructor', '']) {
    assert.equal(keyToCommand(k(key), ui(A1), d0, m0), null);
  }
  assert.equal(keyToCommand({ shiftKey: false }, ui(A1), d0, m0), null);
});
test('typing in a text box or holding a key down does nothing, for any key', () => {
  for (const key of ['1', 'c', ' ', 'Enter', 'Escape', 'g', 'z']) {
    for (const extra of [{ inTextField: true }, { repeat: true }, { inTextField: true, metaKey: true }]) {
      assert.equal(keyToCommand(k(key, extra), ui(A1), d0, m0), null);
    }
  }
});
test('with single-key shortcuts switched off, every single key does nothing', () => {
  for (const key of ['1', 'c', ' ', '[', 'Enter', 'Escape', 'g', 't', 'j', 'a']) {
    assert.equal(keyToCommand(k(key), ui(A1, { keysOn: false }), d0, m0), null);
  }
});
test('with single-key shortcuts switched off, Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z still undo and redo (they are not single keys)', () => {
  const off = ui(null, { keysOn: false });
  assert.deepEqual(keyToCommand(k('z', { metaKey: true }), off, d0, m0), { ui: 'undo' });
  assert.deepEqual(keyToCommand(k('Z', { metaKey: true, shiftKey: true }), off, d0, m0), { ui: 'redo' });
  assert.deepEqual(keyToCommand(k('z', { ctrlKey: true }), off, d0, m0), { ui: 'undo' });
  assert.deepEqual(keyToCommand(k('z', { ctrlKey: true, shiftKey: true }), off, d0, m0), { ui: 'redo' });
  assert.equal(keyToCommand(k('c', { metaKey: true }), off, d0, m0), null);       // other chords stay with the browser
  assert.equal(keyToCommand(k('z', { metaKey: true, inTextField: true }), off, d0, m0), null);   // text fields keep their own undo
  assert.equal(keyToCommand(k('z', { metaKey: true, repeat: true }), off, d0, m0), null);
});
test('keys alone can score a whole starter and bonus', () => {
  let { match, d } = play('ukqb', []);
  let state = ui();
  const press = key => {
    const command = keyToCommand(k(key), state, d, match);
    assert.notEqual(command, null, `key ${key} did nothing`);
    if (command.select) state = ui(command.select);
    else { match = applyAction(match, command.action, 1); d = derive(match); state = ui(); }
  };
  ['5', 'p', 'j', 'k', 'l'].forEach(press);
  assert.deepEqual(d.scores, [0, 45]);
  assert.equal(d.open.stage, 'starter'); assert.equal(d.cycles.length, 1);
});

// ---- The tap guard ---------------------------------------------------------------------------

test('tap guard: exactly 350 ms later is allowed; a custom window and a first tap work; a clock that went back does not lock taps', () => {
  assert.equal(tapGuard(1149, 800), true); assert.equal(tapGuard(1150, 800), false);
  assert.equal(tapGuard(1000, 800, 100), false); assert.equal(tapGuard(850, 800, 100), true);
  assert.equal(tapGuard(1000, null), false); assert.equal(tapGuard(1000, undefined), false);
  assert.equal(tapGuard(500, 800), false);
  assert.equal(tapGuard(800, 800), true);
});
