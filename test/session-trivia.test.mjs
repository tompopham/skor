// Consensus and GradWrite as buzzer sessions. Both rulebooks cap a team at four on
// the buzzers, so the two rules written for four players needed a call: in a session Other (several people) never goes to jail,
// a team breaks out when four of its named players are out (or, with sessionBreak 'all', when every named player sitting is),
// a team of fewer than four named players keeps the short-team rule (Brick or No Advantage), and a Split set takes any number of
// a team's players, Other among them if ticked. Jackpot, Double Jump and Streak are team or first-buzzer rules and are unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, applyAction, derive, RefusedError } from '../docs/engine.js';
import { OTHER_PLACE, OTHER_ID, SESSION_PLACES, sessionBreakOf } from '../docs/session.js';
import { rulesFromPreset } from '../docs/presets.js';

let clock = 1_800_000_000_000;
const act = (match, ...actions) => actions.flat().reduce((m, action) => applyAction(m, action, (clock += 15000)), match);
const buzz = (team, seat, result = 'ten') => ({ type: 'buzz', team, seat, result });
const format = (name, eligible) => ({ type: 'format', format: name, ...(eligible ? { eligible } : {}) });
const streak = (team, seat, answers, wrong = false) => ({ type: 'streak', team, seat, answers, wrong });
const names = (prefix, n) => Array.from({ length: n }, (_, k) => `${prefix}${k + 1}`);

function session(preset, a, b, trivia = {}) {
  const rules = rulesFromPreset(preset);
  if (rules.trivia) Object.assign(rules.trivia, trivia);
  return newMatch({
    rules, session: true, id: 'trivia-session', now: clock,
    teams: [{ name: 'Pippa', seats: a, captain: null }, { name: 'Nell', seats: b, captain: null }],
  });
}
function refusal(match, action) {
  try {
    applyAction(match, action, clock + 1);
    return null;
  } catch (error) {
    if (!(error instanceof RefusedError)) throw error;
    return error.code;
  }
}
const jailedPlaces = (d, team) => d.open.jailed[team].flatMap((inJail, place) => (inJail ? [place] : []));
const row = (match, team, id) => derive(match).stats.players[team].find(p => p.id === id);

test('a Consensus or GradWrite session has 11 places a team with Other in place 10, and Other and place 8 can score', () => {
  for (const preset of ['consensus', 'gradwrite']) {
    const m = act(session(preset, names('A', 9), names('B', 2)), buzz(0, 8), buzz(1, OTHER_PLACE));
    assert.equal(m.teams[0].seats.length, SESSION_PLACES);
    assert.equal(m.teams[1].seats[OTHER_PLACE], 'Other');
    assert.ok(m.rules.trivia);
    assert.deepEqual(derive(m).scores, [10, 10]);
    assert.equal(row(m, 1, OTHER_ID).tossupPoints, 10);
    assert.equal(row(m, 0, 's8').tens, 1);
  }
});

test('sessionBreak defaults to four, also for a rules record from before 1.15.0 without the field', () => {
  assert.equal(sessionBreakOf(rulesFromPreset('consensus')), 'four');
  const old = rulesFromPreset('gradwrite');
  delete old.trivia.sessionBreak;
  assert.equal(sessionBreakOf(old), 'four');
  assert.equal(sessionBreakOf({ trivia: { sessionBreak: 'all' } }), 'all');
  assert.equal(sessionBreakOf({ trivia: null }), 'four');
});

test('Jailbreak, four out: with 6 named, the fourth correct answer frees the whole team; place 5 was never out', () => {
  const start = act(session('consensus', names('A', 6), names('B', 4)), format('jailbreak'), buzz(0, 0), buzz(0, 1), buzz(0, 2));
  assert.deepEqual(jailedPlaces(derive(start), 0), [0, 1, 2]);
  assert.equal(refusal(start, buzz(0, 1)), 'jailed');
  assert.equal(refusal(start, buzz(0, 4)), null);
  const freed = act(start, buzz(0, 3));
  assert.deepEqual(jailedPlaces(derive(freed), 0), []);
  assert.equal(refusal(freed, buzz(0, 0)), null);
  // after the break, jail starts again from nobody
  assert.deepEqual(jailedPlaces(derive(act(freed, buzz(0, 5))), 0), [5]);
});

test('Jailbreak: Other never goes to jail and never counts towards the four', () => {
  const m = act(session('consensus', names('A', 5), names('B', 4)), format('jailbreak'),
    buzz(0, OTHER_PLACE), buzz(0, OTHER_PLACE), buzz(0, 0), buzz(0, 1), buzz(0, OTHER_PLACE), buzz(0, 2));
  const d = derive(m);
  assert.deepEqual(jailedPlaces(d, 0), [0, 1, 2]);
  assert.equal(d.open.jailed[0][OTHER_PLACE], false);
  assert.deepEqual(d.scores, [60, 0]);
});

test('Jailbreak: a session team is never wholly out, since Other is always free (lose turn still works)', () => {
  // one named player under Brick: out after one answer and never freed, but Other can still answer
  const m = act(session('gradwrite', ['A1'], names('B', 4), { shortJail: 'brick' }), format('jailbreak'), buzz(0, 0));
  const d = derive(m);
  assert.deepEqual(jailedPlaces(d, 0), [0]);
  assert.deepEqual(d.open.liveTeams, [true, true]);
  assert.equal(refusal(m, buzz(0, OTHER_PLACE)), null);
  assert.equal(refusal(m, { type: 'lostTurn', team: 0 }), null);
});

test('Jailbreak, four out: a team of fewer than four named keeps the short-team rule', () => {
  // Brick: three named, all out, never freed
  const brick = act(session('gradwrite', names('A', 3), names('B', 4), { shortJail: 'brick' }), format('jailbreak'),
    buzz(0, 0), buzz(0, 1), buzz(0, 2));
  assert.deepEqual(jailedPlaces(derive(brick), 0), [0, 1, 2]);
  // No Advantage: freed only once the other team has broken out more often
  const noAdv = act(session('gradwrite', names('A', 3), names('B', 4), { shortJail: 'noAdvantage' }), format('jailbreak'),
    buzz(0, 0), buzz(0, 1), buzz(0, 2));
  assert.deepEqual(jailedPlaces(derive(noAdv), 0), [0, 1, 2]);
  const afterB = act(noAdv, buzz(1, 0), buzz(1, 1), buzz(1, 2), buzz(1, 3));
  assert.deepEqual(jailedPlaces(derive(afterB), 0), [], 'Nell broke out once, so Pippa may too');
  assert.deepEqual(jailedPlaces(derive(afterB), 1), []);
});

test('Jailbreak, every named player out: with 6 named, four out frees nobody and the sixth frees everyone', () => {
  const four = act(session('consensus', names('A', 6), names('B', 4), { sessionBreak: 'all' }), format('jailbreak'),
    buzz(0, 0), buzz(0, 1), buzz(0, 2), buzz(0, 3));
  assert.deepEqual(jailedPlaces(derive(four), 0), [0, 1, 2, 3]);
  const five = act(four, buzz(0, 4));
  assert.deepEqual(jailedPlaces(derive(five), 0), [0, 1, 2, 3, 4]);
  assert.deepEqual(jailedPlaces(derive(act(five, buzz(0, 5))), 0), []);
  // a team of two breaks out after two: no short-team rule under 'all'
  const two = act(session('gradwrite', names('A', 2), names('B', 4), { sessionBreak: 'all', shortJail: 'brick' }), format('jailbreak'),
    buzz(0, 0), buzz(0, 1));
  assert.deepEqual(jailedPlaces(derive(two), 0), []);
});

test('Edit rules mid-match from four to all works the jail out again from the record', () => {
  const m = act(session('consensus', names('A', 6), names('B', 4)), format('jailbreak'), buzz(0, 0), buzz(0, 1), buzz(0, 2), buzz(0, 3));
  assert.deepEqual(jailedPlaces(derive(m), 0), []);
  const rules = structuredClone(m.rules);
  rules.trivia.sessionBreak = 'all';
  assert.deepEqual(jailedPlaces(derive(act(m, { type: 'setRules', rules })), 0), [0, 1, 2, 3]);
});

test('Jailbreak: a late arrival starts free, and a jailed player who leaves frees their place', () => {
  const m = act(session('consensus', names('A', 4), names('B', 4)), format('jailbreak'), buzz(0, 0), buzz(0, 1),
    { type: 'addPlayer', team: 0, name: 'Mei' });
  const d = derive(m);
  assert.deepEqual(jailedPlaces(d, 0), [0, 1]);
  assert.equal(refusal(m, buzz(0, 4)), null, 'Mei, in place 5, can answer');
  // Mei's arrival makes five named: four out (0, 1, 2, 4) frees the team; place 3 never answered
  const freed = act(m, buzz(0, 2), buzz(0, 4));
  assert.deepEqual(jailedPlaces(derive(freed), 0), []);
  // a jailed player leaves, and a new player arrives in the same place: the place starts free
  const back = act(session('consensus', names('A', 5), names('B', 4)), format('jailbreak'), buzz(0, 0),
    { type: 'sub', team: 0, seat: 0, player: null }, { type: 'addPlayer', team: 0, name: 'Back' });
  assert.equal(derive(back).open.jailed[0][0], false);
  assert.equal(refusal(back, buzz(0, 0)), null);
});

test('Split in a session: any number of a team\'s places on a set, Other included; only they may buzz', () => {
  const base = session('consensus', names('A', 6), names('B', 5));
  const m = act(base, format('split', [[0, 1, 2, OTHER_PLACE], [3, 4]]));
  assert.deepEqual(derive(m).open.eligible, [[0, 1, 2, OTHER_PLACE], [3, 4]]);
  assert.equal(refusal(m, buzz(0, 3)), 'not-on-this-set');
  assert.equal(refusal(m, buzz(0, OTHER_PLACE)), null);
  assert.equal(refusal(m, buzz(1, 0)), 'not-on-this-set');
  assert.equal(refusal(m, buzz(1, 4)), null);
  // the next question carries the same Split on
  assert.equal(derive(act(m, buzz(0, 2))).open.format, 'split');
  assert.equal(refusal(base, format('split', [[0], []])), 'split-seats');
  assert.equal(refusal(base, format('split', [[0, 7], [1]])), 'split-seats', 'place 8 is empty');
  assert.equal(refusal(base, format('split', [[0, 0], [1]])), 'split-seats');
});

test('Split in a game still takes one or two seats a team', () => {
  const game = newMatch({
    rules: rulesFromPreset('consensus'), id: 'g', now: clock,
    teams: [{ name: 'A', seats: names('A', 4), captain: null }, { name: 'B', seats: names('B', 4), captain: null }],
  });
  assert.equal(refusal(game, format('split', [[0, 1, 2], [0]])), 'split-seats');
  assert.equal(refusal(game, format('split', [[0, 1], [2, 3]])), null);
});

test('Streak in a session: place 8 and Other each take a turn for their team, 5 an answer', () => {
  const m = act(session('consensus', names('A', 9), names('B', 2)), format('streak'), streak(0, 8, 4), streak(1, OTHER_PLACE, 3));
  assert.deepEqual(derive(m).scores, [20, 15]);
  assert.equal(row(m, 0, 's8').tossupPoints, 20);
  assert.equal(row(m, 1, OTHER_ID).tossupPoints, 15);
});

test('Jackpot in a session: twice a team in all, whichever players answer', () => {
  const m = act(session('gradwrite', names('A', 8), names('B', 4)), format('jackpot'), buzz(0, 0, 'wrong'), { type: 'nextClue' }, buzz(0, 6, 'wrong'), { type: 'nextClue' });
  assert.equal(refusal(m, buzz(0, OTHER_PLACE)), 'jackpot-twice');
  const won = act(m, buzz(1, 3));
  assert.deepEqual(derive(won).scores, [0, 15]);
});

test('Double Jump in a session: only the team that got the first may answer the second, Other included', () => {
  const m = act(session('consensus', names('A', 6), names('B', 6)), format('doubleJump1'), buzz(0, OTHER_PLACE));
  assert.equal(refusal(m, buzz(1, 5)), 'double-jump-locked');
  assert.equal(refusal(m, buzz(0, 5)), null);
});

// ---- The screens' pure parts ----------------------------------------------------------------

import { SPLIT_WORDS, splitFits, sessionJailLine } from '../docs/view-score.js';
import { detailFields, detailsForMatch, SESSION_DETAIL } from '../docs/view-setup.js';
import { ruleChangeLines, rulesDiffer } from '../docs/view-rules.js';
import { toScoresheetHTML } from '../docs/files.js';

test('the Split question: a session takes any number a team, at least one; a game one or two', () => {
  assert.equal(splitFits([[0, 1, 2, 10], [3]], true), true);
  assert.equal(splitFits([[0, 1, 2], [3]], false), false);
  assert.equal(splitFits([[0, 1], [3]], false), true);
  assert.equal(splitFits([[], [3]], true), false);
  assert.match(SPLIT_WORDS.session.ask, /at least one/);
  assert.match(SPLIT_WORDS.game.ask, /one or two/);
});

test('the session Jailbreak line counts each team\'s players out, left team first, and names the rule', () => {
  const m = act(session('consensus', names('A', 6), names('B', 4)), format('jailbreak'), buzz(0, 0), buzz(0, 1), buzz(1, 2));
  const line = sessionJailLine(m, derive(m).open);
  assert.equal(line, 'Jailbreak: Pippa 2 out, Nell 1 out (four frees)');
  const swapped = { ...m, display: { ...m.display, leftTeam: 1 } };
  assert.match(sessionJailLine(swapped, derive(swapped).open), /^Jailbreak: Nell 1 out, Pippa 2 out \(/);
  const all = act(session('consensus', names('A', 6), names('B', 4), { sessionBreak: 'all' }), format('jailbreak'));
  assert.match(sessionJailLine(all, derive(all).open), /\(all named free\)$/);
});

test('Packet played: a session box only; a game\'s record never gets the field; the sheet prints it', () => {
  assert.ok(detailFields(true).some(([key]) => key === 'packet'));
  assert.ok(!detailFields(false).some(([key]) => key === 'packet'));
  assert.equal(SESSION_DETAIL[0], 'packet');
  const typed = { competition: ' EUQS practice ', round: '', packet: ' GradWrite Spring 2026, pack 11 ' };
  assert.deepEqual(detailsForMatch(typed, true), { competition: 'EUQS practice', round: '', packet: 'GradWrite Spring 2026, pack 11' });
  assert.deepEqual(detailsForMatch(typed, false), { competition: 'EUQS practice', round: '' });
  const m = newMatch({
    rules: rulesFromPreset('gradwrite'), session: true, id: 'p', now: clock, details: detailsForMatch(typed, true),
    teams: [{ name: 'Pippa', seats: ['A1'], captain: null }, { name: 'Nell', seats: ['B1'], captain: null }],
  });
  assert.match(toScoresheetHTML(m, derive(m)), /Packet: GradWrite Spring 2026, pack 11/);
});

test('Edit rules: the session Jailbreak rule reads in words, and a record without it means four', () => {
  const before = rulesFromPreset('consensus');
  const after = structuredClone(before);
  after.trivia.sessionBreak = 'all';
  assert.deepEqual(ruleChangeLines(before, after), ['In this session a team breaks jail when: Four named players are out to Every named player is out']);
  const old = structuredClone(before);
  delete old.trivia.sessionBreak;
  assert.equal(rulesDiffer(old, before), false);
  assert.deepEqual(ruleChangeLines(old, after), ['In this session a team breaks jail when: Four named players are out to Every named player is out']);
});

import { PRESETS } from '../docs/presets.js';

test('every format\'s session has Other on both teams from the start, even with no names typed, and Other can answer', () => {
  for (const { presetId } of PRESETS) {
    const m = session(presetId, [], []);
    for (const team of [0, 1]) {
      assert.equal(m.teams[team].seats[OTHER_PLACE], 'Other', `${presetId} team ${team}`);
      assert.equal(refusal(m, buzz(team, OTHER_PLACE)), null, `${presetId}: Other on team ${team} can buzz`);
    }
  }
});

test('Add player mid-session in Consensus: the late arrival sits in the first empty place and hears from the next question', () => {
  const m = act(session('consensus', names('A', 3), names('B', 3)), buzz(0, 0), buzz(1, 1), { type: 'addPlayer', team: 1, name: 'Zoë' }, buzz(1, 3));
  const zoe = derive(m).stats.players[1].find(p => p.name === 'Zoë');
  assert.equal(zoe.tens, 1);
  assert.equal(zoe.heard, 1);
});

test('Split in a session: a player who arrives in a ticked place is not on the set, and a team whose ticked players all left is out', () => {
  const start = act(session('consensus', names('A', 4), names('B', 4)), format('split', [[0, 2], [0]]), buzz(1, 0));
  const swapped = act(start, { type: 'sub', team: 0, seat: 2, player: null }, { type: 'addPlayer', team: 0, name: 'New' });
  assert.equal(refusal(swapped, buzz(0, 2)), 'not-on-this-set');
  assert.equal(refusal(swapped, buzz(0, 0)), null);
  const gone = act(session('consensus', names('A', 4), names('B', 4)), format('split', [[2], [0]]), buzz(1, 0),
    { type: 'sub', team: 0, seat: 2, player: null });
  assert.deepEqual(derive(gone).open.liveTeams, [false, true]);
  const closed = act(gone, buzz(1, 0, 'wrong'));
  assert.equal(derive(closed).cycles.at(-1).closed, true, 'Nell\'s wrong answer ends the question, as Pippa has nobody on the set');
});
