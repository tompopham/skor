// Win percentage: the ratings file, neg_elo.py's lines against the Python fixture, known answers
// worked by hand, the tossups left, and the match chances. Every player here is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import {
  readRatings, lookUp, seatOf, splitAt, tossupSplit, tossupOutcomes, bonusSpread, conversionOf, winFrom, ucLeft,
  unsupported, matchChance, chanceLine, percent, favourite,
} from '../docs/winprob.js';
import { derive, applyAction } from '../docs/engine.js';
import { play, startMatch, testRules } from './helpers.mjs';
import { KEYS, loadRatingsText, saveRatingsText, removeRatingsText } from '../docs/storage.js';

const fixture = JSON.parse(await readFile(new URL('fixtures/winprob-python.json', import.meta.url), 'utf8'));
const LEAGUE = fixture.league;
const UC = { startersPerGame: 22.5, startersSd: 2.436, bonusConversion: 0.5772, pacePrior: 30, paceSpread: 0.872 };

// A ratings file: the eight default seats, A strong and B average, plus two players who share a name.
function file(overrides = {}) {
  const players = [
    ...['A1', 'A2', 'A3', 'A4'].map(n => ({ names: [n], speed: 0.2, acc: 1.6, negs: 4, wrong: 10 })),
    ...['B1', 'B2', 'B3', 'B4'].map(n => ({ names: [n], speed: 0.1, acc: 1.264, negs: 8, wrong: 10 })),
    { names: ['J Smith', 'John Smith'], speed: 0.3, acc: 2, negs: 0, wrong: 0 },
    { names: ['J. Smith', 'J  Smith'], speed: 0.05, acc: 1, negs: 0, wrong: 0 },
    { names: ['Zoë O’Brien', 'سارة أحمد', 'Kai 🦊', 'a, b'], speed: 0.15, acc: 1.4, negs: 2, wrong: 5 },
  ];
  return JSON.stringify({ kind: 'skor-ratings', version: 1, made: '2026-10-17', model: 'test', league: LEAGUE, uc: UC, players, ...overrides });
}
const RATINGS = readRatings(file()).ratings;
const close = (a, b, eps = 1e-9, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} vs ${b}`);

// ---- The file ----

test('a good file reads, with its date, its players and the names two players share', () => {
  const r = readRatings(file());
  assert.equal(r.ok, true);
  assert.equal(r.ratings.made, '2026-10-17');
  assert.equal(r.ratings.count, 11);
  assert.equal(lookUp(r.ratings, 'A1').status, 'rated');
  assert.deepEqual(lookUp(r.ratings, 'j smith'), { status: 'shared', count: 2 });
  assert.equal(lookUp(r.ratings, 'John Smith').status, 'rated');   // only the first player has this spelling
  assert.equal(lookUp(r.ratings, 'Nobody Here').status, 'unrated');
  assert.equal(lookUp(r.ratings, '   ').status, 'empty');
});

test('a damaged file, another kind, a newer version and no players are each refused with a reason', () => {
  assert.match(readRatings('{"kind": "skor-ratings", "version": 1, "pla').message, /not readable as JSON/);
  assert.match(readRatings(JSON.stringify({ kind: 'skor-backup' })).message, /not a Skor ratings file/);
  assert.match(readRatings(file({ version: 2 })).message, /version 2.*Reload Skor/);
  assert.match(readRatings(file({ players: [] })).message, /no players/);
  assert.match(readRatings(file({ players: [{ names: [], speed: 1, acc: 1, negs: 0, wrong: 0 }, { names: ['X'], speed: -1, acc: 1, negs: 0, wrong: 0 }] })).message, /no players/);
  assert.match(readRatings(file({ league: { ...LEAGUE, D1: 'x' } })).message, /damaged: D1 missing/);
  assert.match(readRatings(file({ uc: { ...UC, pacePrior: null } })).message, /uc pacePrior/);
  assert.equal(readRatings('null').ok, false);
  const partly = readRatings(file({ players: [{ names: ['Good'], speed: 0.1, acc: 1, negs: 0, wrong: 0 }, { names: ['Bad'], speed: 'fast' }] }));
  assert.equal(partly.ok, true);
  assert.equal(partly.ratings.count, 1);
  assert.equal(partly.ratings.skipped, 1);
});

test('awkward names match after folding case, accents, apostrophes and spaces', () => {
  for (const name of ['zoe obrien', "ZOË O'BRIEN", ' Zoë  O’Brien ', 'سارة أحمد', 'kai 🦊', 'A, B']) {
    assert.equal(lookUp(RATINGS, name).status, 'rated', name);
  }
});

test('a seat plays as its player, a newcomer when not rated or when the name is shared, and an empty seat not at all', () => {
  assert.deepEqual(seatOf(RATINGS, 'A1'), { speed: 0.2, acc: 1.6, share: (4 + 5 * LEAGUE.qL) / 15 });
  const newcomer = { speed: LEAGUE.newcomer.speed, acc: LEAGUE.newcomer.acc, share: LEAGUE.qL };
  assert.deepEqual(seatOf(RATINGS, 'Nobody Here'), newcomer);
  assert.deepEqual(seatOf(RATINGS, 'J Smith'), newcomer);
  assert.equal(seatOf(RATINGS, ''), null);
});

test('the file is kept under scorer.ratings, apart from the matches, and a blocked or full store never throws', () => {
  const map = new Map();
  const store = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
  assert.equal(KEYS.ratings, 'scorer.ratings');
  assert.equal(loadRatingsText(store), null);
  assert.deepEqual(saveRatingsText(file(), store), { ok: true });
  assert.equal(readRatings(loadRatingsText(store)).ok, true);
  assert.deepEqual(removeRatingsText(store), { ok: true });
  assert.equal(loadRatingsText(store), null);
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(loadRatingsText(broken), null);
  assert.deepEqual(saveRatingsText('x', broken), { ok: false, error: 'full' });
  assert.equal(removeRatingsText(broken).ok, false);
});

// ---- Same numbers as the Python ----

const roomOf = seats => seats.map(team => team.map(s => ({ speed: s.speed, acc: s.acc, share: s.share })));

test('each team\'s chance on a tossup equals neg_elo.py lines 345 to 354 at every trap level (the Python fixture)', () => {
  for (const c of fixture.cases) {
    for (const at of c.at) {
      const o = splitAt(roomOf(c.seats), LEAGUE, at.tau);
      close(o.get[0], at.get[0], 1e-12, 'team 0');
      close(o.get[1], at.get[1], 1e-12, 'team 1');
      for (const key of ['right', 'neg', 'negThen', 'endWrong', 'endThen']) for (const t of [0, 1]) close(o[key][t], at.split[key][t], 1e-12, key);
      close(o.nobody, at.split.nobody, 1e-12, 'nobody');
    }
  }
});

test('at every trap level the outcomes add up: right, neg, wrong at the end and no buzz are every way a tossup starts', () => {
  for (const c of fixture.cases) {
    for (const at of c.at) {
      const o = splitAt(roomOf(c.seats), LEAGUE, at.tau);
      close(o.right[0] + o.right[1] + o.neg[0] + o.neg[1] + o.endWrong[0] + o.endWrong[1] + o.nobody, 1, 1e-12);
    }
  }
  assert.ok(fixture.cases.some(c => c.seats[1].length === 0), 'the fixture has a team with nobody seated');
});

test('the five-level average Skor shows equals the Python one', () => {
  for (const c of fixture.cases) {
    const o = tossupSplit(roomOf(c.seats), LEAGUE);
    for (const t of [0, 1]) close(o.get[t], c.average.get[t], 1e-12, 'average');
    close(o.nobody, c.average.nobody, 1e-12);
  }
});

// ---- Hand-worked answers ----

const ACF = testRules('acf');
const UKQB = testRules('ukqb');
const handSplit = { right: [0.5, 0.2], neg: [0.1, 0.1], negThen: [0.05, 0.02], endWrong: [0, 0], endThen: [0, 0], nobody: 0.05 };

test('one tossup left, A 15 behind, chances set by hand: A wins 0.45667', () => {
  // A wins by getting it (0.5) with a bonus of 10 or more (0.875); or if B negs and A gets it (0.02): then a bonus of
  // 10 or more wins (0.875) and 0 ties (0.125), and a tie goes to sudden death, which A wins 0.6 / (0.6 + 0.3).
  const outcomes = tossupOutcomes(handSplit, ACF, 0.26);
  const bonus = bonusSpread(0.5, 3, 10);
  const r = winFrom({ lead: -15, left: [0, 1], outcomes, bonuses: [bonus, bonus], split: handSplit, rules: ACF });
  close(r.a, 0.5 * 0.875 + 0.02 * (0.875 + 0.125 * (2 / 3)), 1e-12);
  close(r.a + r.b + r.draw, 1, 1e-12);
});

test('with powers, the league share of first-buzz gets are powers; a get after a neg is 10', () => {
  const out = tossupOutcomes(handSplit, UKQB, 0.26);
  const find = (a, b, bonus) => out.find(o => o.pts[0] === a && o.pts[1] === b && o.bonus === bonus)?.p;
  close(find(15, 0, 0), 0.5 * 0.26, 1e-12);
  close(find(10, 0, 0), 0.5 * 0.74, 1e-12);
  close(find(-5, 10, 1), 0.05, 1e-12);
  close(find(10, -5, 0), 0.02, 1e-12);
  close(out.reduce((sum, o) => sum + o.p, 0), 1, 1e-12);
});

test('a tie goes to sudden death: a neg loses it where negs cost 5, and under PACE (no penalty) only if the other side then gets it', () => {
  const at = rules => winFrom({ lead: 0, left: [1], outcomes: tossupOutcomes(handSplit, rules, 0), bonuses: null, split: handSplit, rules }).a;
  close(at(ACF), (0.5 + 0.1) / (0.5 + 0.1 + 0.2 + 0.1), 1e-12);
  close(at(testRules('pace')), (0.5 + 0.02) / (0.5 + 0.02 + 0.2 + 0.05), 1e-12);
});

test('a tie with equal ratings is 50%, at the start and with nothing left', () => {
  const seats = [[0, 1, 2, 3].map(() => seatOf(RATINGS, 'B1')), [0, 1, 2, 3].map(() => seatOf(RATINGS, 'B1'))];
  const split = tossupSplit(seats, LEAGUE);
  const bonus = bonusSpread(0.5, 3, 10);
  for (const left of [[1], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]]) {
    const r = winFrom({ lead: 0, left, outcomes: tossupOutcomes(split, UKQB, 0.26), bonuses: [bonus, bonus], split, rules: UKQB });
    close(r.a, 0.5, 1e-12);
    close(r.b, 0.5, 1e-12);
  }
  const { match, d } = play('ukqb', [], { teams: [{ name: 'X', seats: ['B1', 'B2', 'B3', 'B4'] }, { name: 'Y', seats: ['B1', 'B2', 'B3', 'B4'] }] });
  close(matchChance(match, d, RATINGS, 0).a, 0.5, 1e-12);
});

test('a lead that cannot be caught is 100%, and one a power and a full bonus could tie is not', () => {
  // One tossup left under UK quizbowl: the most the trailing side can gain is 45, a power and a full bonus, or the
  // leader's neg (5) and a rebound (10, never a power) and a full bonus.
  const split = tossupSplit([[seatOf(RATINGS, 'A1')], [seatOf(RATINGS, 'B1')]], LEAGUE);
  const bonus = bonusSpread(0.6, 3, 10);
  const at = lead => winFrom({ lead, left: [0, 1], outcomes: tossupOutcomes(split, UKQB, 0.26), bonuses: [bonus, bonus], split, rules: UKQB });
  assert.equal(at(50).b, 0);
  assert.equal(at(50).a, 1);
  assert.equal(favourite(at(50)).text, '100%');
  assert.ok(at(45).b > 0);
  assert.equal(favourite(at(45)).text, '99%');
  assert.equal(at(-50).a, 0);
  assert.deepEqual(favourite(at(-50)), { team: 1, text: '100%' });
});

test('the tossups left are the rules\' 20 less those played: after 19, a 50-point lead is safe and 45 is not', () => {
  const dead17 = Array.from({ length: 17 }, () => 'dead');
  const safe = play('ukqb', ['A1 power', 'parts 1 1 1', 'B1 neg', 'dead', ...dead17]);
  assert.equal(safe.d.cycles.length, 19);
  assert.equal(safe.d.scores[0] - safe.d.scores[1], 50);
  assert.equal(matchChance(safe.match, safe.d, RATINGS, 0).b, 0);
  const catchable = play('ukqb', ['A1 power', 'parts 1 1 1', 'dead', ...dead17]);
  assert.equal(catchable.d.scores[0] - catchable.d.scores[1], 45);
  assert.ok(matchChance(catchable.match, catchable.d, RATINGS, 0).b > 0);
});

test('a team\'s own bonuses so far count: the same score from better bonuses gives a better chance', () => {
  const teams = [{ name: 'X', seats: ['B1', 'B2', 'B3', 'B4'] }, { name: 'Y', seats: ['B1', 'B2', 'B3', 'B4'] }];
  const good = play('ukqb', ['A1 ten', 'parts 1 1 1', 'A1 ten', 'parts 0 0 0'], { teams });   // 50, from 30 bonus points
  const poor = play('ukqb', ['A1 power', 'parts 1 1 0', 'A1 power', 'parts 0 0 0'], { teams });   // 50, from 20
  assert.deepEqual(good.d.scores, poor.d.scores);
  assert.ok(matchChance(good.match, good.d, RATINGS, 0).a > matchChance(poor.match, poor.d, RATINGS, 0).a);
});

test('swapping the teams round mirrors the chance', () => {
  const teams = [{ name: 'Strong', seats: ['A1', 'A2', '', 'Zoë O’Brien'] }, { name: 'Average', seats: ['B1', 'Nobody', 'B3', ''] }];
  const steps = ['A1 power', 'parts 1 1 0', 'B1 neg', 'A2 ten', 'parts 0 0 0', 'dead', 'B3 ten', 'parts 1 1 1'];
  const swapStep = step => step.replace(/^([AB])/, m => (m === 'A' ? 'B' : 'A'));
  const one = play('ukqb', steps, { teams });
  const two = play('ukqb', steps.map(swapStep), { teams: [teams[1], teams[0]] });
  const a = matchChance(one.match, one.d, RATINGS, 0), b = matchChance(two.match, two.d, RATINGS, 0);
  close(a.a, b.b, 1e-12);
  close(a.b, b.a, 1e-12);
  assert.ok(a.a > 0.5, 'the stronger team is ahead and favoured');
});

test('a team with no bonuses yet counts at the typical rate, and its own counts as much after 5', () => {
  assert.equal(conversionOf(0.5, 0, 0, 30), 0.5);
  close(conversionOf(0.5, 150, 5, 30), 0.75, 1e-12);
  close(conversionOf(0.5772, 15, 1, 15), (0.5772 * 15 * 5 + 15) / 6 / 15, 1e-12);
  const spread = bonusSpread(0.5, 3, 10);
  assert.deepEqual(spread.map(b => b.pts), [0, 10, 20, 30]);
  assert.deepEqual(spread.map(b => b.p), [0.125, 0.375, 0.375, 0.125]);
});

test('after a swap the new line-up counts', () => {
  const teams = [{ name: 'X', seats: ['B1', 'B2', 'B3', 'B4'], bench: ['A1'] }, { name: 'Y', seats: ['B1', 'B2', 'B3', 'B4'] }];
  let { match } = play('ukqb', ['A1 ten', 'parts 1 0 0', 'B2 ten', 'parts 1 0 0'], { teams });
  const before = matchChance(match, derive(match), RATINGS, 0).a;
  close(before, 0.5, 1e-12);
  match = applyAction(match, { type: 'sub', team: 0, seat: 0, player: 'b0', confirmed: true }, 9);
  const after = matchChance(match, derive(match), RATINGS, 0).a;
  // The same as a match that started with A1 in that seat.
  const fresh = play('ukqb', ['A1 ten', 'parts 1 0 0', 'B2 ten', 'parts 1 0 0'], { teams: [{ name: 'X', seats: ['A1', 'B2', 'B3', 'B4'] }, teams[1]] });
  close(after, matchChance(fresh.match, fresh.d, RATINGS, 0).a, 1e-12);
  assert.ok(after > before);
});

// ---- Tossups left ----

const mean = dist => dist.reduce((sum, p, k) => sum + k * p, 0);

test('University Challenge with half the clock gone and 11 starters played expects about 11.2 more', () => {
  const left = ucLeft(UC, 11, 0.5, false);
  close(left.reduce((a, b) => a + b, 0), 1, 1e-12);
  close(mean(left), ((11 + 30) / (0.5 + 30 / 22.5)) * 0.5, 0.05);
  close(mean(ucLeft(UC, 0, 0, false)), 22.5, 0.05);
  close(mean(ucLeft(UC, 11, 0.5, true)), mean(left) - 1, 0.05);   // one is under way
  assert.equal(ucLeft(UC, 25, 1, false)[0], 1);                    // the gong: none left
  // With no clock, the usual game, given at least the 11 played.
  const noClock = ucLeft(UC, 11, null, false);
  close(noClock.reduce((a, b) => a + b, 0), 1, 1e-12);
  close(mean(noClock), 22.5 - 11, 0.05);
});

test('a University Challenge match at half time, level with equal teams, is 50%', () => {
  const teams = [{ name: 'X', seats: ['B1', 'B2', 'B3', 'B4'] }, { name: 'Y', seats: ['B1', 'B2', 'B3', 'B4'] }];
  let match = startMatch('uc', { teams });
  match = applyAction(match, { type: 'clock', run: true }, 0);
  const steps = [[{ type: 'buzz', team: 0, seat: 0, result: 'ten' }], [{ type: 'allGot' }], [{ type: 'buzz', team: 1, seat: 0, result: 'ten' }], [{ type: 'allGot' }]];
  steps.forEach((actions, i) => { for (const a of actions) match = applyAction(match, a, 1000 * (i + 1)); });
  close(matchChance(match, derive(match), RATINGS, 780000).a, 0.5, 1e-12);
});

test('University Challenge: the clock\'s share is time played over 26 minutes, and a lead counts for more as it runs down', () => {
  // Equal players; X is 10 ahead from a starter whose bonus it missed, so its own bonus rate is below the typical one.
  const teams = [{ name: 'X', seats: ['B1', 'B2', 'B3', 'B4'] }, { name: 'Y', seats: ['B1', 'B2', 'B3', 'B4'] }];
  let match = applyAction(startMatch('uc', { teams }), { type: 'clock', run: true }, 0);
  for (const [i, a] of [{ type: 'buzz', team: 0, seat: 0, result: 'ten' }, { type: 'noneGot' }].entries()) match = applyAction(match, a, 1000 * (i + 1));
  const d = derive(match);
  const room = [teams[0].seats.map(n => seatOf(RATINGS, n)), teams[1].seats.map(n => seatOf(RATINGS, n))];
  const split = tossupSplit(room, LEAGUE);
  const rules = testRules('uc');
  const conv = [conversionOf(UC.bonusConversion, 0, 1, 15), conversionOf(UC.bonusConversion, 0, 0, 15)];
  const byHand = ms => winFrom({ lead: 10, left: ucLeft(UC, 1, ms / 1000 / 1560, false), outcomes: tossupOutcomes(split, rules, LEAGUE.powerShare),
    bonuses: conv.map(c => bonusSpread(c, 3, 5)), split, rules }).a;
  for (const ms of [100000, 780000, 1500000]) close(matchChance(match, d, RATINGS, ms).a, byHand(ms), 1e-12, `at ${ms} ms`);
  assert.ok(byHand(1500000) > byHand(780000) && byHand(780000) > byHand(100000));
});

// ---- From the site review ----

const UNEQUAL = [{ name: 'X', seats: ['A1', 'A2', 'B3', 'B4'] }, { name: 'Y', seats: ['B1', 'B2', 'B3', 'B4'] }];

test('a University Challenge question opened with nothing in it (a music starter chosen) is still to come', () => {
  const steps = ['A1 ten', 'all', 'B1 ten', 'all', 'dead'];
  const before = play('uc', steps, { teams: UNEQUAL }), typed = play('uc', [...steps, 'type music'], { teams: UNEQUAL });
  close(matchChance(typed.match, typed.d, RATINGS, 0).a, matchChance(before.match, before.d, RATINGS, 0).a, 1e-12);
});

test('an interrupt that costs nothing (PACE) still gives the other side the rebound chance, not the end-of-question one', () => {
  const neg = play('pace', ['A1 neg'], { teams: UNEQUAL }), wrong = play('pace', ['A1 wrong'], { teams: UNEQUAL });
  assert.equal(neg.d.scores[0], wrong.d.scores[0]);
  assert.notEqual(matchChance(neg.match, neg.d, RATINGS, 0).a, matchChance(wrong.match, wrong.d, RATINGS, 0).a);
});

test('once time is called only the question under way is left: a lead the rebound cannot catch is then 100%', () => {
  const going = play('ukqb', ['A1 ten', 'parts 1 1 1', 'B1 neg']);
  assert.ok(matchChance(going.match, going.d, RATINGS, 0).b > 0);
  const called = play('ukqb', ['A1 ten', 'parts 1 1 1', 'B1 neg', 'time']);
  assert.equal(matchChance(called.match, called.d, RATINGS, 0).b, 0);
});

test('a question with no recorded close time counts as the clock not run, not as no time gone', () => {
  const teams = UNEQUAL;
  let match = applyAction(startMatch('uc', { teams }), { type: 'clock', run: true }, 0);
  match = applyAction(match, { type: 'buzz', team: 0, seat: 0, result: 'ten' }, 600000);
  match = applyAction(match, { type: 'allGot' }, 600001);
  const d = derive(match);
  const timed = chanceLine(match, d, RATINGS)[1].a;
  const untimed = chanceLine({ ...match, cycles: match.cycles.map(c => ({ ...c, closedAt: null })) }, d, RATINGS)[1].a;
  close(untimed, matchChance(match, d, RATINGS, 0, { upTo: 1, at: null, line: true }).a, 1e-12);
  assert.notEqual(timed, untimed);
});

test('a custom match of more than 60 tossups gets no percentage, so the sum never holds up the screen', () => {
  assert.match(unsupported({ ...testRules('ukqb'), regulation: { length: 61, unit: 'cycles', halftimeAfter: null } }), /up to 60 tossups/);
});

// ---- The match ----

test('the rules it works out, and why not for the others', () => {
  for (const id of ['ukqb', 'acf', 'pace', 'uc']) assert.equal(unsupported(testRules(id)), null, id);
  assert.match(unsupported(testRules('naqt-college')), /set number of tossups/);
  assert.match(unsupported(testRules('consensus')), /trivia/);
  assert.match(unsupported(testRules('qll')), /bounce-backs/);
});

test('no file, a finished match and trivia rules give no chance; nothing is written to the match', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'parts 1 1 0']);
  assert.equal(matchChance(match, d, null, 0), null);
  const copy = structuredClone(match);
  matchChance(match, d, RATINGS, 0);
  chanceLine(match, d, RATINGS);
  assert.deepEqual(match, copy);
  const ended = play('ukqb', ['A1 ten', 'parts 1 1 0', 'end']);
  assert.equal(matchChance(ended.match, ended.d, RATINGS, 0), null);
  const trivia = play('consensus', []);
  assert.equal(matchChance(trivia.match, trivia.d, RATINGS, 0), null);
});

test('a bonus under way and a rebound to come move the chance the right way', () => {
  const teams = [{ name: 'X', seats: ['B1', 'B2', 'B3', 'B4'] }, { name: 'Y', seats: ['B1', 'B2', 'B3', 'B4'] }];
  const got = play('ukqb', ['A1 ten'], { teams });
  const p = matchChance(got.match, got.d, RATINGS, 0).a;
  const done = play('ukqb', ['A1 ten', 'parts 1 1 1'], { teams });
  const none = play('ukqb', ['A1 ten', 'parts 0 0 0'], { teams });
  assert.ok(matchChance(done.match, done.d, RATINGS, 0).a > p && p > matchChance(none.match, none.d, RATINGS, 0).a);
  const negged = play('ukqb', ['A1 neg'], { teams });
  const q = matchChance(negged.match, negged.d, RATINGS, 0).a;
  const lost = play('ukqb', ['A1 neg', 'B1 ten', 'parts 1 1 1'], { teams });
  const saved = play('ukqb', ['A1 neg', 'B1 wrong'], { teams });
  assert.ok(q > matchChance(lost.match, lost.d, RATINGS, 0).a && q < matchChance(saved.match, saved.d, RATINGS, 0).a);
  // A question opened with nothing in it yet is still to come: the same as before it opened.
  const typed = play('uc', ['type music'], { teams });
  const blank = play('uc', [], { teams });
  close(matchChance(typed.match, typed.d, RATINGS, 0).a, matchChance(blank.match, blank.d, RATINGS, 0).a, 1e-12);
});

test('the scoresheet line starts before Q1, has a point after each closed question and ends on the result', () => {
  const steps = [];
  for (let i = 0; i < 20; i += 1) steps.push(i % 3 === 0 ? 'dead' : i % 2 ? 'A1 ten' : 'B1 ten', ...(i % 3 === 0 ? [] : ['parts 1 0 1']));
  const { match, d } = play('ukqb', steps);
  const line = chanceLine(match, d, RATINGS);
  assert.equal(line.length, 21);
  assert.deepEqual(line.map(x => x.number), Array.from({ length: 21 }, (_, i) => i));
  assert.ok(line.every(x => x.a >= 0 && x.a <= 1));
  assert.ok(d.scores[0] > d.scores[1]);
  assert.equal(line.at(-1).a, 1);
  const ended = play('ukqb', [...steps, 'end']);
  assert.equal(chanceLine(ended.match, ended.d, RATINGS).at(-1).a, 1);
  close(line[0].a, matchChance(startMatch('ukqb'), derive(startMatch('ukqb')), RATINGS, 0).a, 1e-12);
});

test('a level match after regulation goes to sudden death, and the three-starter overtime is played out', () => {
  const steps = [];
  for (let i = 0; i < 20; i += 1) steps.push(i % 2 ? 'A1 ten' : 'B1 ten', 'parts 1 0 0');
  const level = play('ukqb', steps);
  assert.ok(level.d.phase.overtime);
  const r = matchChance(level.match, level.d, RATINGS, 0);
  close(r.a + r.b, 1, 1e-12);
  assert.ok(r.a > 0.5, 'A has the stronger players');
  const naqt = { regulation: { length: 20, unit: 'cycles', halftimeAfter: 10 }, clock: { countdown: null } };
  const three = play('naqt-college', steps, { rules: naqt });
  const t = matchChance(three.match, three.d, RATINGS, 0);
  close(t.a + t.b, 1, 1e-12);
  assert.notEqual(t.a, r.a);
});

test('a chance is shown as a whole per cent, 1% to 99% while either side can still win', () => {
  assert.equal(percent(0.004, true), '1%');
  assert.equal(percent(0.996, true), '99%');
  assert.equal(percent(0.62, true), '62%');
  assert.equal(percent(1, false), '100%');
  assert.deepEqual(favourite({ a: 0.5, b: 0.5, draw: 0 }), { team: null, text: '50%' });
  assert.deepEqual(favourite({ a: 0.38, b: 0.62, draw: 0 }), { team: 1, text: '62%' });
  assert.equal(favourite(null), null);
  assert.deepEqual(favourite({ a: 0.4, b: 0.3, draw: 0.3 }), { team: 0, text: '40%' });
});

// ---- No rating reaches the site ----

const SITE = new URL('../docs/', import.meta.url);
// Every file allowed in the app folder, which publish.sh copies into the public repository's docs/. A ratings file, a
// packet or anything else not on this list makes this test fail, and publish.sh runs npm test first, so it cannot be
// published. .nojekyll is written into docs/ by the publishing script, so the same list holds there.
const ALLOWED = ['.nojekyll', 'CNAME', 'app.js', 'apple-touch-icon.png', 'clock.js', 'dom.js', 'engine.js', 'engine-actions.js', 'engine-core.js', 'engine-derive.js', 'engine-edit.js', 'engine-flow.js', 'engine-refuse.js', 'engine-score.js', 'files.js', 'history.js',
  'icon-192.png', 'icon-512.png', 'index.html', 'keys.js', 'lineup.js', 'link.js', 'manifest.webmanifest', 'packet.js', 'packet-files.js', 'packet-match.js', 'presets.js', 'qbreader.js', 'record.js', 'robots.txt',
  'protest-words.js', 'protests.js', 'qbj.js', 'schedule-link.js', 'schedule.js', 'session.js', 'sitemap.xml', 'sound.js', 'standings.js', 'storage.js', 'sw.js', 'td-check.js', 'td-check-gaps.js', 'td-check-grid.js', 'td-check-items.js', 'td-check-names.js', 'td-check-phases.js', 'td-check-read.js', 'td-check-report.js', 'td-check-rounds.js', 'td-check-teams.js', 'td-schedule.js', 'td-standings.js', 'td.html', 'td.js', 'tournament.js', 'util.js', 'version.js',
  'view-banners.js', 'view-board.js', 'view-common.js', 'view-editor.js', 'view-menu.js', 'view-packet.js', 'view-pane.js', 'view-protest.js', 'view-qbj.js', 'view-rules.js',
  'view-players.js', 'view-schedule.js', 'view-score.js', 'view-send.js', 'view-session-grid.js', 'view-setup.js', 'view-setup-session.js', 'view-sheet.js', 'view-side.js', 'view-swap.js', 'view-tournament.js', 'view-win.js', 'winprob.js'];

test('the app folder holds only the files on the allowed list, so a ratings file can never be published', async () => {
  // publish.sh copies every file in the app folder but .git and .DS_Store, so a hidden file counts too.
  const onDisk = (await readdir(SITE, { recursive: true })).filter(name => name.split('/').at(-1) !== '.DS_Store');
  assert.deepEqual(onDisk.filter(name => !ALLOWED.includes(name)), []);
});

test('no file in the app folder holds a ratings file or a rated name', async () => {
  for (const name of await readdir(SITE)) {
    if (name.startsWith('.') || /\.png$/.test(name)) continue;
    const text = await readFile(new URL(name, SITE), 'utf8');
    assert.doesNotMatch(text, /"kind"\s*:\s*"skor-ratings"/, name);
    assert.doesNotMatch(text, /"?players"?\s*:\s*\[\s*\{\s*"?names"?/, name);
    if (name !== 'winprob.js') assert.doesNotMatch(text, /skor-ratings/, name);   // only the reader names the kind
    assert.ok(text.length < 120000, `${name} is ${text.length} characters: a site file this big may be holding data`);
  }
});
