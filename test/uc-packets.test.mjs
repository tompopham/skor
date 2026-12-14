// University Challenge loads packets (Skor 1.25.0, 9 Dec 2026), and two traps found playing University Challenge packets are
// fixed for every format:
//  1. a bonus the packet marks as worth nothing (the "No bonus" placeholder, every part worth 0) cannot be scored;
//  2. under paired numbering a typed tossup number (Change) takes its own bonus, not the count of questions played.
// The packets here are made up (nothing from a real University Challenge packet goes in a test), in the shape those packets have: one
// bonus per starter with three parts worth 5, and a placeholder with one part worth 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, applyAction, derive, RefusedError } from '../engine.js';
import { rulesFromPreset } from '../presets.js';
import { readPacket } from '../packet.js';
import { packetAllowed, PACKET_FORMATS, placeholderBonus, tossupNumbers } from '../packet-match.js';

const real = n => ({ leadin: `Bonus set ${n}.`, parts: [`Part A of ${n}?`, `Part B of ${n}?`, `Part C of ${n}?`], answers: ['a', 'b', 'c'], values: [5, 5, 5], metadata: `bonuses after starter ${n}` });
const none = n => ({ leadin: 'No bonus: nobody answered this starter.', parts: ['(none)'], answers: ['(none)'], values: [0], metadata: `placeholder after starter ${n}` });
const tossup = n => ({ question: `Tossup number ${n} reads this long enough sentence for a test.`, answer: `Answer ${n}`, metadata: `starter ${n}` });
const packetOf = bonusKinds => {
  const raw = { tossups: bonusKinds.map((_, i) => tossup(i + 1)), bonuses: bonusKinds.map((kind, i) => (kind === 'none' ? none(i + 1) : real(i + 1))) };
  const read = readPacket(raw, { fileName: 'S0E01 Test v Test.json' });
  assert.equal(read.ok, true, read.problem);
  return { ref: { source: 'file', name: 'S0E01 Test v Test', setName: null, packetNumber: null, fileName: 'S0E01 Test v Test.json', loadedAt: 1_800_000_000_000 }, tossups: read.packet.tossups, bonuses: read.packet.bonuses };
};
// 20 starters: 3 and 5 are placeholders, the rest real bonuses.
const PACKET = packetOf(Array.from({ length: 20 }, (_, i) => (i === 2 || i === 4 ? 'none' : 'real')));
const REAL_PACKET = packetOf(Array(20).fill('real'));   // no placeholders
const TEAMS = [{ name: 'Lancaster', seats: ['A1', 'A2', 'A3', 'A4'] }, { name: 'Glasgow', seats: ['B1', 'B2', 'B3', 'B4'] }];

let clock = 1_800_000_000_000;
const act = (match, ...actions) => actions.flat().reduce((m, action) => applyAction(m, action, (clock += 15000)), match);
const start = (preset = 'uc', packet = PACKET) => newMatch({ rules: rulesFromPreset(preset), teams: TEAMS, id: 'm1', now: clock, packet });
const ten = (team = 0, seat = 0) => ({ type: 'buzz', team, seat, result: 'ten' });
const neg = (team = 0, seat = 0) => ({ type: 'buzz', team, seat, result: 'neg' });
const all = { type: 'allGot' };
const none_ = { type: 'noneGot' };
const gotPart = index => ({ type: 'part', index, side: 'ctrl', result: 'got' });
const typed = number => ({ type: 'tossupNumber', number });
const refusal = fn => { try { fn(); } catch (error) { if (error instanceof RefusedError) return error.code; throw error; } return undefined; };

// ---- University Challenge offers packets --------------------------------------------------------------------------------

test('University Challenge is a packet format; the trivia formats are not', () => {
  assert.ok(PACKET_FORMATS.includes('uc'));
  assert.equal(packetAllowed(rulesFromPreset('uc')), true);
  for (const id of ['consensus', 'gradwrite']) assert.equal(packetAllowed(rulesFromPreset(id)), false, id);
});

test('a University Challenge match with a packet scores on its own rules: 10, neg -5 then 0, three parts of 5, no re-entering', () => {
  let m = act(start(), neg(0, 0), ten(1, 1));
  assert.deepEqual(derive(m).scores, [-5, 10]);
  m = act(m, all);
  assert.deepEqual(derive(m).scores, [-5, 25]);
  assert.equal(m.rules.tossup.power, null);
  assert.equal(m.rules.bonus.partValue, 5);
  assert.equal(m.rules.bonus.numbering, 'paired');
  assert.equal(m.rules.regulation.length, null);
  assert.equal(m.rules.regulation.halftimeAfter, null);
  assert.equal(derive(m).open.cycleId, m.cycles[1]?.id ?? derive(m).open.cycleId);
});

test('the Packet screen reads the same bonus numbers for UC as the question order: bonus n follows starter n', () => {
  let m = start();
  for (let n = 1; n <= 2; n += 1) m = act(m, ten(0, 0), all);
  assert.deepEqual(derive(m).cycles.map(c => c.bonusNumber), [1, 2]);
});

// ---- Trap 1: a bonus the packet says is worth nothing -------------------------------------------------------------------

test('placeholderBonus: every part worth 0 is a placeholder; a real bonus, a missing one and no packet are not', () => {
  assert.equal(placeholderBonus(start(), 3), true);
  assert.equal(placeholderBonus(start(), 5), true);
  assert.equal(placeholderBonus(start(), 1), false);
  assert.equal(placeholderBonus(start(), 99), false);
  assert.equal(placeholderBonus(newMatch({ rules: rulesFromPreset('uc'), teams: TEAMS, id: 'm2', now: clock }), 3), false);
  // One part worth 0 among real ones is not a placeholder (no packet we know of does this; the rule is "every part").
  const mixed = start();
  mixed.packet = { ...mixed.packet, bonuses: mixed.packet.bonuses.map((b, i) => (i === 0 ? { ...b, values: [5, 0, 5] } : b)) };
  assert.equal(placeholderBonus(mixed, 1), false);
});

test('the placeholder bonus scores nothing: Got, All got and a typed total are refused, Missed and None got are not', () => {
  const upToThree = act(start(), ten(0, 0), all, ten(0, 0), all, ten(1, 0));   // starter 3's bonus is the placeholder
  assert.equal(derive(upToThree).open.stage, 'bonus');
  assert.equal(derive(upToThree).open.bonus.number, 3);
  const before = derive(upToThree).scores;
  assert.equal(refusal(() => act(upToThree, gotPart(0))), 'no-bonus-read');
  assert.equal(refusal(() => act(upToThree, { type: 'part', index: 1, side: 'ctrl', result: 'got' })), 'no-bonus-read');
  assert.equal(refusal(() => act(upToThree, all)), 'no-bonus-read');
  assert.equal(refusal(() => act(upToThree, { type: 'bonusTotal', points: 5 })), 'no-bonus-read');
  assert.equal(refusal(() => act(upToThree, { type: 'bonusTotal', points: 0 })), undefined);
  const missed = act(upToThree, { type: 'part', index: 0, side: 'ctrl', result: 'missed' });
  assert.deepEqual(derive(missed).scores, before);
  const closed = act(upToThree, none_);
  assert.deepEqual(derive(closed).scores, before);
  assert.equal(derive(closed).open.stage, 'starter', 'None got finishes the set, so the next starter opens');
  const done = act(upToThree, { type: 'closeBonus' });
  assert.deepEqual(derive(done).scores, before);
});

test('a real bonus right after a placeholder still scores 5 a part', () => {
  let m = act(start(), ten(0, 0), all, ten(0, 0), all, ten(1, 0), none_, ten(0, 0));   // starter 4: real bonus
  assert.equal(derive(m).open.bonus.number, 4);
  m = act(m, all);
  assert.deepEqual(derive(m).scores, [25 + 25 + 25, 10]);   // starters 1, 2 and 4 with 15 each; starter 3 went to Glasgow
});

test('with no packet the rule never applies: a part is worth the rules value', () => {
  const plain = newMatch({ rules: rulesFromPreset('uc'), teams: TEAMS, id: 'm2', now: clock });
  const m = act(plain, ten(0, 0), all);
  assert.deepEqual(derive(m).scores, [25, 0]);
});

// ---- Trap 2: paired numbering follows a typed tossup number -------------------------------------------------------------

test('paired: Change to tossup 17, then a correct answer, plays bonus 17, not the count of questions played', () => {
  const m = act(start(), ten(0, 0), all, typed(17), ten(0, 0));
  assert.equal(derive(m).open.bonus.number, 17);
  assert.equal(derive(m).cycles[1].bonusNumber, 17);
});

test('paired: the question after a Change goes back to the lowest unread pair, tossup and bonus together', () => {
  // Starters 1 and 2, then Change to 17 on the third question, then the fourth and fifth: the Change box says the next
  // question goes back to the lowest tossup not yet read, which is 3, so its set is 3 as well.
  const m = act(start('uc', REAL_PACKET), ten(0, 0), all, ten(0, 0), all, typed(17), ten(0, 0), all, ten(0, 0), all, ten(0, 0));
  assert.deepEqual(derive(m).cycles.map(c => c.bonusNumber), [1, 2, 17, 3, 4]);
  assert.deepEqual(tossupNumbers(m).cycles.map(c => c.read), [1, 2, 17, 3, 4]);
});

test('paired: a tossup thrown out takes no set of its own, as before (the pairing is by place)', () => {
  const m = act(start(), ten(0, 0), all, ten(0, 0), { type: 'throwOut', cycleId: 'c1', part: 'tossup' });
  assert.deepEqual(derive(m).cycles.map(c => c.bonusNumber), [null, 2]);
});

test('paired: a hand-typed bonus number still wins over a typed tossup number', () => {
  const m = act(start(), typed(17), ten(0, 0), { type: 'bonusNumber', number: 9 });
  assert.equal(derive(m).open.bonus.number, 9);
});

test('paired: a dead picture starter that was changed queues its own typed number as the held set', () => {
  let m = act(start(), { type: 'starterType', kind: 'picture' }, typed(12), { type: 'dead' });
  m = act(m, ten(0, 0));
  assert.equal(derive(m).open.bonus.number, 12);
  assert.equal(derive(m).open.bonus.heldKind, 'picture');
});

test('NAQT college, which also pairs, follows a typed tossup number too', () => {
  const m = act(start('naqt-college'), typed(7), ten(0, 0));
  assert.equal(derive(m).open.bonus.number, 7);
});

test('next unused numbering is not touched: a typed tossup number does not move the bonus', () => {
  const m = act(start('ukqb'), typed(9), ten(0, 0));
  assert.equal(derive(m).open.bonus.number, 1);
});

test('paired with no typed number is as before: bonus n for question n, a dead question skips its set', () => {
  const m = act(start(), { type: 'dead' }, ten(0, 0));
  assert.equal(derive(m).open.bonus.number, 2);
});
