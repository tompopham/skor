// Substitutions (v2 4.1 to 4.3): the bench, swap markers, who sits where, the swap windows and the
// per-player stats by line-up. Every expected number below is worked by hand from the steps beside it.
// The first twelve tests are the plan's; the rest cover the rulings and the edges around them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_TEAMS, parseStep, testRules } from './helpers.mjs';
import { newMatch, applyAction, derive, RefusedError } from '../engine.js';
import { parseBackup } from '../storage.js';
import { createHistory } from '../history.js';
import { playersOf, lineupAt, playerName, swapWindow } from '../lineup.js';

// Team A: four starters (seats 0 to 3 are s0 to s3) and one bench player (b0). Team B is helpers.mjs's.
const teamA = (extra = {}) => ({ name: 'Team A', seats: ['Adams', 'Baker', 'Clarke', 'Smith'], bench: ['Jones'], captain: null, ...extra });
const TEAM_B = DEFAULT_TEAMS[1];

// Applies each item in turn, a second apart: a step string from helpers.mjs, or a raw action object.
function run(match, ...items) {
  for (const item of items) {
    for (const action of typeof item === 'string' ? parseStep(item, match) : [item]) {
      match = applyAction(match, action, match.changedAt + 1000);
    }
  }
  return match;
}

// A match under a preset (`tweak` may change a copy of its rules first), after the given items.
function game(presetId, items = [], { teams = [teamA(), TEAM_B], tweak = () => {} } = {}) {
  const rules = testRules(presetId);
  tweak(rules);
  return run(newMatch({ rules, teams, id: 'test', now: 0 }), ...items);
}

const sub = (team, seat, player, extra = {}) => ({ type: 'sub', team, seat, player, ...extra });
const dead = count => Array(count).fill('dead');
const errorOf = job => { try { job(); } catch (e) { if (e instanceof RefusedError) return e; throw e; } return undefined; };
const codeOf = job => errorOf(job)?.code;
const row = (d, team, id) => d.stats.players[team].find(p => p.id === id);
const heard = (d, team) => Object.fromEntries(d.stats.players[team].map(p => [p.id, p.heard]));

// ---- The plan's twelve --------------------------------------------------------------------------

test('a swap at halftime splits tossups heard 10 and 10', () => {
  const match = game('ukqb', [...dead(10), sub(0, 3, 'b0'), ...dead(10)]);
  const d = derive(match);
  assert.deepEqual(d.stats.players[0].map(p => [p.id, p.name, p.heard]),
    [['s0', 'Adams', 20], ['s1', 'Baker', 20], ['s2', 'Clarke', 20], ['s3', 'Smith', 10], ['b0', 'Jones', 10]]);
  assert.deepEqual(d.stats.players[1].map(p => [p.id, p.heard]), [['s0', 20], ['s1', 20], ['s2', 20], ['s3', 20]]);
});

test('a buzz counts for the player in that seat', () => {
  // Q1: Smith (seat 3) answers. Halftime after Q10, Jones comes in for Smith. Q11: seat 3 answers again.
  let match = game('ukqb', ['A4 ten', 'all', ...dead(9), sub(0, 3, 'b0'), 'A4 ten', 'all']);
  const d = derive(match);
  assert.deepEqual([row(d, 0, 's3').tens, row(d, 0, 's3').tossupPoints], [1, 10]);
  assert.deepEqual([row(d, 0, 'b0').tens, row(d, 0, 'b0').tossupPoints], [1, 10]);
  assert.equal(d.lastEvent, 'Q11: Jones, 10');
  assert.equal(d.scores[0], 2 * (10 + 30));
  // The same buzz in the cycle before the swap is Smith's and only Smith's.
  match = game('ukqb', ['A4 ten', 'all', ...dead(9), sub(0, 3, 'b0')]);
  assert.deepEqual([row(derive(match), 0, 's3').tens, row(derive(match), 0, 'b0').tens], [1, 0]);
});

test("a swap outside ACF's windows is refused until confirmed", () => {
  const match = game('acf', dead(3));
  const refusal = errorOf(() => run(match, sub(0, 3, 'b0')));
  assert.equal(refusal.code, 'outside-window');
  assert.equal(refusal.source, 'ACF C.12');
  assert.deepEqual(refusal.windows, ['halftime', 'beforeOvertime']);
  assert.deepEqual(match.markers, []);
  const recorded = run(match, sub(0, 3, 'b0', { confirmed: true }));
  assert.deepEqual(recorded.markers, [{ type: 'sub', team: 0, seat: 3, player: 'b0', afterCycleId: 'c3', at: recorded.changedAt }]);
  assert.deepEqual(lineupAt(recorded, 3)[0], ['s0', 's1', 's2', 'b0']);
});

test('filling an empty seat never warns', () => {
  const teams = [teamA({ seats: ['Adams', 'Baker', 'Clarke', ''], bench: ['Jones', 'Lee'] }), TEAM_B];
  // Seat 4 is empty from the start: Jones joins at Q4 under ACF with no halftime or overtime near.
  let match = game('acf', dead(3), { teams });
  match = run(match, sub(0, 3, 'b0'));
  assert.deepEqual(lineupAt(match, 2)[0], ['s0', 's1', 's2', null]);
  assert.deepEqual(lineupAt(match, 3)[0], ['s0', 's1', 's2', 'b0']);
  // Taking Jones out for Lee, now the seat is occupied, is a swap and does warn.
  assert.equal(codeOf(() => run(match, sub(0, 3, 'b1'))), 'outside-window');
  // A seat emptied by an earlier swap is empty too: filling it again never warns.
  const emptied = game('acf', [...dead(10), sub(0, 3, null), 'dead', sub(0, 3, 'b0')]);
  assert.deepEqual(lineupAt(emptied, 11)[0], ['s0', 's1', 's2', 'b0']);
});

test('under NAQT a swap straight after a timeout is in the window', () => {
  let match = game('naqt-college', dead(3));
  const refusal = errorOf(() => run(match, sub(0, 3, 'b0')));
  assert.deepEqual([refusal.code, refusal.source], ['outside-window', 'NAQT D.4']);
  assert.deepEqual(swapWindow(match), []);
  match = run(match, { type: 'timeout', team: 1 });
  assert.deepEqual(swapWindow(match), ['timeout']);
  const swapped = run(match, sub(0, 3, 'b0'));
  assert.equal(swapped.markers.at(-1).afterCycleId, 'c3');
  assert.equal(swapped.markers.at(-1).type, 'sub');
  // A question played since the timeout closes the window.
  const later = run(match, 'dead');
  assert.deepEqual(swapWindow(later), []);
  assert.equal(codeOf(() => run(later, sub(0, 3, 'b0'))), 'outside-window');
  // Halftime is a window too, and a timeout straight after it opens a second: both are open, in this order.
  const both = run(game('naqt-hs', dead(2)), { type: 'halftime' }, { type: 'timeout', team: 0 });
  assert.deepEqual(swapWindow(both), ['halftime', 'timeout']);
  // A timeout before the first question is a window for a swap before it.
  const early = run(game('naqt-college'), { type: 'timeout', team: 0 }, sub(0, 3, 'b0'));
  assert.equal(early.markers.at(-1).afterCycleId, null);
});

test('a swap while a question is open is refused', () => {
  const open = game('ukqb', ['A1 neg']);
  assert.equal(derive(open).open.cycleId, 'c1');
  assert.equal(codeOf(() => run(open, sub(0, 3, 'b0', { confirmed: true }))), 'question-open');
  assert.equal(codeOf(() => run(open, sub(0, 3, 'b0'))), 'question-open');
  // Once the other team's wrong answer closes it, a confirmed swap goes through.
  const closed = run(open, 'B1 neg', sub(0, 3, 'b0', { confirmed: true }));
  assert.equal(closed.markers.at(-1).afterCycleId, 'c1');
  // A question opened with nothing entered on it (a trivia format chosen) is open too.
  const formatChosen = game('consensus', ['format jackpot']);
  assert.equal(derive(formatChosen).open.cycleId, 'c1');
  assert.equal(codeOf(() => run(formatChosen, sub(0, 3, 'b0', { confirmed: true }))), 'question-open');
});

test('a player cannot sit in two seats', () => {
  const match = game('ukqb', dead(10));
  assert.equal(codeOf(() => run(match, sub(0, 1, 's0'))), 'already-seated');   // s0 sits in seat 0
  assert.equal(codeOf(() => run(match, sub(0, 0, 's0'))), 'already-seated');   // back into the seat they hold
  const seated = run(match, sub(0, 3, 'b0'));
  assert.equal(codeOf(() => run(seated, sub(0, 2, 'b0'))), 'already-seated');
  assert.equal(codeOf(() => run(seated, sub(0, 3, 'b0'))), 'already-seated');
  // Smith, swapped out, may come back (PACE C.13.b), and then Jones is free to go elsewhere.
  const back = run(seated, sub(0, 3, 's3'));
  assert.deepEqual(lineupAt(back, 10)[0], ['s0', 's1', 's2', 's3']);
  assert.equal(codeOf(() => run(back, sub(0, 2, 'b0'))), undefined);
  // Team B's seats are its own: team A's id means nothing to it.
  assert.equal(codeOf(() => run(match, sub(1, 3, 'b0'))), 'unknown-player');
});

test('a swap stays with its cycle when a cycle is inserted before it', () => {
  const match = game('ukqb', [...dead(10), sub(0, 3, 'b0'), 'dead', 'dead']);   // the swap follows c10; 12 cycles
  assert.deepEqual(heard(derive(match), 0), { s0: 12, s1: 12, s2: 12, s3: 10, b0: 2 });
  const inserted = run(match, { type: 'insertCycle', beforeCycleId: 'c3' });
  assert.equal(inserted.markers[0].afterCycleId, 'c10');
  assert.deepEqual(lineupAt(inserted, 10)[0], ['s0', 's1', 's2', 's3']);     // c10 is now the 11th cycle
  assert.deepEqual(lineupAt(inserted, 11)[0], ['s0', 's1', 's2', 'b0']);
  assert.deepEqual(heard(derive(inserted), 0), { s0: 13, s1: 13, s2: 13, s3: 11, b0: 2 });
  // A cycle deleted before it: the swap still follows c10.
  const trimmed = run(match, { type: 'deleteCycle', cycleId: 'c2' });
  assert.deepEqual(heard(derive(trimmed), 0), { s0: 11, s1: 11, s2: 11, s3: 9, b0: 2 });
  // The cycle it follows deleted: the swap moves back to c9, so Jones sits from the cycle that followed c10.
  const parent = run(match, { type: 'deleteCycle', cycleId: 'c10' });
  assert.equal(parent.markers[0].afterCycleId, 'c9');
  assert.deepEqual(heard(derive(parent), 0), { s0: 11, s1: 11, s2: 11, s3: 9, b0: 2 });
  // The first cycle deleted with a swap after it: the swap was made, so it stays, now before the first question.
  const first = run(game('ukqb', ['dead', sub(0, 3, 'b0', { confirmed: true }), 'dead']), { type: 'deleteCycle', cycleId: 'c1' });
  assert.deepEqual(first.markers.map(m => [m.type, m.afterCycleId]), [['sub', null]]);
  assert.deepEqual(lineupAt(first, 0)[0], ['s0', 's1', 's2', 'b0']);
});

test('deleting a swap puts tossups heard back', () => {
  const match = game('ukqb', [...dead(10), sub(0, 3, 'b0'), ...dead(10)]);
  const index = match.markers.findIndex(m => m.type === 'sub');
  const history = createHistory(match);
  const after = run(match, { type: 'deleteSub', index });
  history.push(after);
  assert.equal(after.rev, match.rev + 1);
  assert.equal(after.markers.some(m => m.type === 'sub'), false);
  assert.deepEqual(heard(derive(after), 0), { s0: 20, s1: 20, s2: 20, s3: 20, b0: 0 });
  assert.equal(match.markers.some(m => m.type === 'sub'), true);          // the record passed in is untouched
  assert.equal(history.undo(), match);                                   // one undo brings the swap back
  assert.deepEqual(heard(derive(history.current()), 0), { s0: 20, s1: 20, s2: 20, s3: 10, b0: 10 });
  // Only a swap can be deleted this way.
  const withTimeout = run(match, { type: 'timeout', team: 1 });
  const timeoutAt = withTimeout.markers.findIndex(m => m.type === 'timeout');
  for (const bad of [timeoutAt, 99, -1, 0.5, 'x', undefined]) {
    assert.equal(codeOf(() => run(withTimeout, { type: 'deleteSub', index: bad })), 'not-a-sub', String(bad));
  }
});

test('two bench players with the same name keep separate stats', () => {
  const teams = [teamA({ bench: [] }), TEAM_B];
  let match = game('ukqb', [{ type: 'addBench', team: 0, name: 'Lee' }, { type: 'addBench', team: 0, name: 'Lee' },
    { type: 'addBench', team: 0, name: 'Smith' }], { teams });
  assert.deepEqual(match.teams[0].bench, ['Lee', 'Lee', 'Smith']);
  // Q1 dead; Lee (b0) in for Smith; Q2 b0 answers; Lee (b1) in for Clarke; Q3 seat 3 and Q4 seat 2 answer.
  match = run(match, 'dead', sub(0, 3, 'b0', { confirmed: true }), 'A4 ten', 'all', sub(0, 2, 'b1', { confirmed: true }), 'A3 ten', 'all', 'A4 ten', 'all');
  const d = derive(match);
  assert.deepEqual(d.stats.players[0].map(p => [p.id, p.name, p.tens, p.heard]), [
    ['s0', 'Adams', 0, 4], ['s1', 'Baker', 0, 4], ['s2', 'Clarke', 0, 2], ['s3', 'Smith', 0, 1],
    ['b0', 'Lee', 2, 3], ['b1', 'Lee', 1, 2], ['b2', 'Smith', 0, 0]]);
  // Smith the starter and Smith on the bench are different people too.
  assert.notEqual(row(d, 0, 's3'), row(d, 0, 'b2'));
});

test('a player swapped in during a Jailbreak starts out of jail', () => {
  // Consensus Jailbreak: a correct answerer is jailed from the next question. Q1: Adams (seat 0) answers.
  const q1 = game('consensus', ['format jailbreak', 'A1 ten']);
  assert.deepEqual(derive(q1).open.jailed[0], [true, false, false, false]);
  assert.equal(codeOf(() => run(q1, 'A1 ten')), 'jailed');
  // Jones takes seat 0 and the seat is open at once (Consensus swaps between quarters, so this one warns).
  const swapped = run(q1, sub(0, 0, 'b0', { confirmed: true }));
  assert.deepEqual(derive(swapped).open.jailed[0], [false, false, false, false]);
  const q2 = run(swapped, 'A1 ten');
  assert.deepEqual([row(derive(q2), 0, 'b0').tens, row(derive(q2), 0, 's0').tens], [1, 1]);
  // Jones answered, so the seat is in jail again for him.
  assert.deepEqual(derive(q2).open.jailed[0], [true, false, false, false]);
  // Another seat stays in jail across the swap: it is jail per seat.
  const two = run(game('consensus', ['format jailbreak', 'A1 ten', 'A2 ten']), sub(0, 0, 'b0', { confirmed: true }));
  assert.deepEqual(derive(two).open.jailed[0], [false, true, false, false]);
  assert.equal(codeOf(() => run(two, 'A2 ten')), 'jailed');
  assert.equal(codeOf(() => run(two, 'A1 ten')), undefined);
});

test("with no bench and no swaps the stats are version 1's (compat fixture)", () => {
  const read = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
  const records = read('match-1.0.4.json');
  const expected = read('match-1.0.4.expected.json');
  records.forEach((record, i) => {
    const opened = parseBackup(JSON.stringify(record));
    assert.equal(opened.ok, true, record.id);
    assert.deepEqual(opened.match.teams.map(t => t.bench), [[], []], `${record.id} reads with an empty bench`);
    assert.deepEqual(opened.match.rules.subs, { windows: null, source: '' }, `${record.id} reads with no swap windows`);
    const { stats } = derive(opened.match);
    stats.players.forEach((team, t) => {
      assert.deepEqual(team.map(p => p.id), ['s0', 's1', 's2', 's3'], `${record.id} team ${t} has the four starter rows`);
      // eslint-disable-next-line no-unused-vars
      assert.deepEqual(team.map(({ id, ...rest }) => rest), expected[i].stats.players[t], `${record.id} team ${t} rows`);
    });
    assert.deepEqual(stats.teams, expected[i].stats.teams);
  });
});

// ---- The pure module ------------------------------------------------------------------------------

test('playersOf lists the named starters in seat order, then the named bench', () => {
  const teams = [teamA({ seats: ['Adams', '', ' Clarke ', 'Smith'], bench: ['Jones', '  ', 'Lee'] }), TEAM_B];
  const match = game('ukqb', [], { teams });
  assert.deepEqual(playersOf(match, 0), [
    { id: 's0', name: 'Adams', seat: 0 }, { id: 's2', name: 'Clarke', seat: 2 }, { id: 's3', name: 'Smith', seat: 3 },
    { id: 'b0', name: 'Jones', seat: null }, { id: 'b2', name: 'Lee', seat: null }]);
  assert.deepEqual(playersOf(match, 1).map(p => p.id), ['s0', 's1', 's2', 's3']);
});

test('lineupAt: a swap takes effect from the cycle after its own, and index = number of cycles is the next cycle', () => {
  const teams = [teamA({ seats: ['Adams', 'Baker', '', 'Smith'], bench: ['Jones', 'Lee'] }), TEAM_B];
  // Before Q1: Jones into the empty seat 3 (index 2). After Q2: Lee in for Smith. After Q3: Smith out, nobody in.
  const match = game('ukqb', [sub(0, 2, 'b0'), 'dead', 'dead', sub(0, 3, 'b1', { confirmed: true }), 'dead', sub(0, 3, null, { confirmed: true })], { teams });
  assert.equal(match.cycles.length, 3);
  const seats = index => lineupAt(match, index)[0];
  assert.deepEqual(seats(0), ['s0', 's1', 'b0', 's3']);                    // a marker before Q1 reaches Q1
  assert.deepEqual(seats(1), ['s0', 's1', 'b0', 's3']);
  assert.deepEqual(seats(2), ['s0', 's1', 'b0', 'b1']);                    // the swap after Q2 reaches Q3
  assert.deepEqual(seats(3), ['s0', 's1', 'b0', null]);                    // index 3 = the next cycle
  assert.deepEqual(seats(40), seats(3));
  assert.deepEqual(lineupAt(match, 0)[1], ['s0', 's1', 's2', 's3']);
  // The lists are copies: changing one changes nothing.
  seats(0)[0] = 'x';
  assert.equal(seats(0)[0], 's0');
});

test('playerName: a starter by seat name, a bench player by place, anything else empty', () => {
  const match = game('ukqb', [], { teams: [teamA({ seats: ['Adams', '', 'Clarke', ' Smith '], bench: ['Jones', ' Lee '] }), TEAM_B] });
  assert.equal(playerName(match, 0, 's0'), 'Adams');
  assert.equal(playerName(match, 0, 's3'), 'Smith');
  assert.equal(playerName(match, 0, 'b1'), 'Lee');
  for (const id of ['s1', 's4', 'b2', 'b', 's', 'x0', null, undefined, 7]) assert.equal(playerName(match, 0, id), '', String(id));
  assert.equal(playerName(match, 1, 'b0'), '');
});

// ---- The swap, its refusals and its windows -----------------------------------------------------

test('an unknown player is refused: a bench place that is not there, a starter seat with no name, anything else', () => {
  const teams = [teamA({ seats: ['Adams', 'Baker', 'Clarke', ''], bench: ['Jones', ''] }), TEAM_B];
  const match = game('acf', [], { teams });
  for (const player of ['b1', 'b2', 's3', 's9', 'x', '', 7, undefined]) {
    assert.equal(codeOf(() => run(match, sub(0, 3, player, { confirmed: true }))), 'unknown-player', String(player));
  }
  assert.equal(codeOf(() => run(match, sub(0, 3, 'b0'))), undefined);
});

test('a swap needs a team, a seat and a yes or no for confirmed', () => {
  const match = game('ukqb', dead(10));
  for (const bad of [sub(2, 3, 'b0'), sub(0, 4, 'b0'), sub(0, -1, 'b0'), sub(0, 1.5, 'b0'), sub(0, 3, 'b0', { confirmed: 'yes' })]) {
    assert.equal(codeOf(() => run(match, bad)), 'bad-action', JSON.stringify(bad));
  }
  // Emptying a seat that is already empty changes nothing, so it is not recorded.
  const empty = game('ukqb', [], { teams: [teamA({ seats: ['Adams', 'Baker', 'Clarke', ''] }), TEAM_B] });
  assert.equal(codeOf(() => run(empty, sub(0, 3, null))), 'bad-action');
});

test('a player can leave and the team plays short: the seat is empty, hears nothing and cannot buzz', () => {
  let match = game('ukqb', [...dead(10), sub(0, 3, null), 'dead', 'dead']);
  assert.deepEqual(lineupAt(match, 10)[0], ['s0', 's1', 's2', null]);
  assert.deepEqual(heard(derive(match), 0), { s0: 12, s1: 12, s2: 12, s3: 10, b0: 0 });
  assert.equal(codeOf(() => run(match, 'A4 ten')), 'empty-seat');
  // The cycle editor meets the same line-up: Q2 had Smith in seat 4, Q12 had nobody.
  const replace = cycleId => ({ type: 'replaceCycle', cycleId, cycle: { ...match.cycles[Number(cycleId.slice(1)) - 1], dead: false, buzzes: [{ team: 0, seat: 3, result: 'ten' }], bonus: null } });
  assert.equal(codeOf(() => run(match, replace('c2'))), undefined);
  assert.equal(codeOf(() => run(match, replace('c12'))), 'empty-seat');
  // He comes back; the seat takes buzzes again and Jones can fill it without a warning, any time.
  match = run(match, sub(0, 3, 'b0'), 'A4 ten', 'all');
  assert.equal(row(derive(match), 0, 'b0').tens, 1);
  // A Split can only put seats that are filled in that cycle's line-up on the set.
  const split = game('consensus', [sub(0, 0, null, { confirmed: true })]);
  assert.equal(codeOf(() => run(split, 'split A1 B1')), 'split-seats');
  assert.equal(codeOf(() => run(split, 'split A2 B1')), undefined);
});

test('the windows: halftime, before overtime, a timeout, the end of a quarter', () => {
  // UK quizbowl: halftime after Q10 only; regulation ends level after Q20.
  assert.deepEqual(swapWindow(game('ukqb', dead(9))), []);
  assert.deepEqual(swapWindow(game('ukqb', dead(10))), ['halftime']);
  assert.deepEqual(swapWindow(game('ukqb', dead(11))), []);
  const level = game('ukqb', dead(20));
  assert.deepEqual(swapWindow(level), ['beforeOvertime']);
  assert.equal(run(level, sub(0, 3, 'b0')).markers.at(-1).type, 'sub');
  assert.deepEqual(swapWindow(run(level, 'dead')), []);                    // the first overtime starter has been played
  assert.deepEqual(swapWindow(game('ukqb', ['A1 neg'])), []);              // nothing is open while a question is
  // Regulation ending with the scores apart is not before overtime: there is none.
  const apart = game('ukqb', [...dead(19), 'A1 ten', 'all']);
  assert.equal(derive(apart).open.stage, 'awaitingEnd');
  assert.deepEqual(swapWindow(apart), []);
  assert.equal(codeOf(() => run(apart, sub(0, 3, 'b0'))), 'outside-window');
  // Consensus: between quarters only.
  const quarter = game('consensus', ['dead', 'dead', 'quarter']);
  assert.deepEqual(swapWindow(quarter), ['quarter']);
  assert.equal(codeOf(() => run(quarter, sub(0, 3, 'b0'))), undefined);
  const mid = game('consensus', ['dead', 'dead']);
  const refusal = errorOf(() => run(mid, sub(0, 3, 'b0')));
  assert.deepEqual([refusal.code, refusal.source, refusal.windows], ['outside-window', 'the rulebook', ['quarter']]);
  // A one-argument call and a call with derive()'s result agree.
  assert.deepEqual(swapWindow(quarter, derive(quarter)), swapWindow(quarter));
});

test('no windows listed never warns; an empty list always warns, except into an empty seat', () => {
  const unknown = game('ukqb', dead(3), { tweak: rules => { rules.subs = { windows: null, source: '' }; } });
  assert.equal(codeOf(() => run(unknown, sub(0, 3, 'b0'))), undefined);
  const none = game('uc', dead(3));
  const refusal = errorOf(() => run(none, sub(0, 3, 'b0')));
  assert.deepEqual([refusal.code, refusal.source, refusal.windows], ['outside-window', 'UC eligibility rules 10 and 12: a reserve comes in only between matches, for good', []]);
  const shortTeams = [teamA({ seats: ['Adams', 'Baker', 'Clarke', ''] }), TEAM_B];
  assert.equal(codeOf(() => run(game('uc', dead(3), { teams: shortTeams }), sub(0, 3, 'b0'))), undefined);
  // A rules object from before version 2 has no swap rules at all: it reads as unknown.
  const old = game('ukqb', dead(3), { tweak: rules => { delete rules.subs; } });
  assert.deepEqual(old.rules.subs, { windows: null, source: '' });
  assert.equal(codeOf(() => run(old, sub(0, 3, 'b0'))), undefined);
});

// ---- The bench and the record ---------------------------------------------------------------------

test('Add a bench player trims the name, refuses an empty one and keeps any other name as typed', () => {
  let match = game('ukqb', [], { teams: [teamA({ bench: [] }), TEAM_B] });
  const names = ["O'Brien", 'Zoë', '🎯 Max', 'مريم', 'a, b'];
  for (const name of names) match = run(match, { type: 'addBench', team: 0, name: `  ${name}  ` });
  assert.deepEqual(match.teams[0].bench, names);
  assert.deepEqual(playersOf(match, 0).slice(4).map(p => [p.id, p.name]), names.map((name, k) => [`b${k}`, name]));
  for (const name of ['', '   ', '\n\t']) assert.equal(codeOf(() => run(match, { type: 'addBench', team: 0, name })), 'empty-name', JSON.stringify(name));
  for (const bad of [{ team: 2, name: 'X' }, { team: 0, name: 7 }, { team: 0 }]) {
    assert.equal(codeOf(() => run(match, { type: 'addBench', ...bad })), 'bad-action', JSON.stringify(bad));
  }
  assert.deepEqual(match.teams[1].bench, []);
});

test('a swap, a bench player and a deleted swap are each one version, and none starts the clock or changes a score', () => {
  const before = game('ukqb', dead(10));
  const clock = structuredClone(before.clock);
  const scores = derive(before).scores;
  const actions = [{ type: 'addBench', team: 0, name: 'Lee' }, sub(0, 3, 'b0')];
  let match = before;
  for (const action of actions) {
    const next = applyAction(match, action, match.changedAt + 1000);
    assert.equal(next.rev, match.rev + 1);
    assert.equal(next.changedAt, match.changedAt + 1000);
    assert.notEqual(next, match);
    match = next;
  }
  const next = applyAction(match, { type: 'deleteSub', index: match.markers.findIndex(m => m.type === 'sub') }, match.changedAt + 1000);
  assert.equal(next.rev, match.rev + 1);
  assert.deepEqual(next.clock, clock);
  assert.deepEqual(derive(next).scores, scores);
  // A refusal changes nothing.
  const copy = structuredClone(match);
  assert.equal(codeOf(() => applyAction(match, sub(0, 3, 'b0'), 1)), 'already-seated');
  assert.deepEqual(match, copy);
});

test('every bench player has a stats row after the four starters, whether or not they sat', () => {
  const d = derive(game('ukqb', ['dead'], { teams: [teamA({ bench: ['Jones', '', 'Lee'] }), TEAM_B] }));
  assert.deepEqual(d.stats.players[0].map(p => [p.id, p.name, p.seat, p.heard]),
    [['s0', 'Adams', 0, 1], ['s1', 'Baker', 1, 1], ['s2', 'Clarke', 2, 1], ['s3', 'Smith', 3, 1], ['b0', 'Jones', null, 0], ['b2', 'Lee', null, 0]]);
  assert.equal(d.stats.players[1].length, 4);
  // Unnamed starter seats keep their row with its zeros, as in version 1.
  const short = derive(game('ukqb', ['dead'], { teams: [teamA({ seats: ['Adams', 'Baker', 'Clarke', ''], bench: [] }), TEAM_B] }));
  assert.deepEqual(short.stats.players[0].map(p => [p.id, p.name, p.heard]), [['s0', 'Adams', 1], ['s1', 'Baker', 1], ['s2', 'Clarke', 1], ['s3', '', 0]]);
});

test('team stats still add up to the players when a bench player scores', () => {
  const match = game('ukqb', [...dead(10), sub(0, 3, 'b0'), 'A4 power', 'parts 1 1 0', 'A4 neg', 'B1 ten', 'all']);
  const d = derive(match);
  const [a, b] = d.stats.teams;
  assert.equal(d.stats.players[0].reduce((sum, p) => sum + p.tossupPoints, 0), a.tossupPoints);
  assert.equal(d.stats.players[0].reduce((sum, p) => sum + p.powers, 0), a.powers);
  assert.equal(d.stats.players[0].reduce((sum, p) => sum + p.negs, 0), a.negs);
  assert.equal(a.score, a.tossupPoints + a.ownBonus);
  assert.deepEqual([row(d, 0, 'b0').powers, row(d, 0, 'b0').negs, row(d, 0, 'b0').tossupPoints], [1, 1, 10]);
  assert.equal(b.tossupPoints, 10);
});

test('deleting a swap that would seat a player twice is refused', () => {
  // Jones in for Smith (seat 4) after Q2; then Smith, now on the bench, into seat 2 after Q4. Deleting the first swap
  // would leave Smith in seat 4 (nothing took him out) and in seat 2 from Q5: one player in two seats (v2 4.2).
  const chain = ['dead', 'dead', sub(0, 3, 'b0', { confirmed: true }), 'dead', 'dead', sub(0, 1, 's3', { confirmed: true })];
  const match = game('ukqb', [...chain, 'dead']);
  const first = match.markers.findIndex(m => m.type === 'sub');
  const copy = structuredClone(match);
  const refusal = errorOf(() => run(match, { type: 'deleteSub', index: first }));
  assert.equal(refusal?.code, 'already-seated');
  assert.match(refusal.message, /Smith in seats 2 and 4/);
  assert.deepEqual(match, copy);                                         // a refusal changes nothing
  // The same when no question has been played since the later swap: the next question's line-up is checked too.
  const atEnd = game('ukqb', chain);
  assert.equal(codeOf(() => run(atEnd, { type: 'deleteSub', index: first })), 'already-seated');
  // In the other order both go: the later swap first, and then the earlier one.
  const noLater = run(match, { type: 'deleteSub', index: first + 1 });
  assert.deepEqual(lineupAt(noLater, 5)[0], ['s0', 's1', 's2', 'b0']);
  const none = run(noLater, { type: 'deleteSub', index: first });
  assert.deepEqual(lineupAt(none, 5)[0], ['s0', 's1', 's2', 's3']);
  // A delete that leaves nobody twice is still allowed, whichever swap it is (a lone swap, or the chain's later one).
  assert.equal(run(game('ukqb', [...dead(10), sub(0, 3, 'b0')]), { type: 'deleteSub', index: 0 }).markers.length, 0);
});

test('a delete whose double seat falls only in the questions between is refused', () => {
  // Team A: seats s0 Adams, s1 Baker, s2 Clarke, s3 Smith; bench b0 Jones, b1 Lee. Eight questions, three swaps:
  //   A: after Q2, Jones (b0) into seat 4 for Smith    (takes effect from Q3)
  //   B: after Q4, Smith (s3) into seat 2 for Baker    (from Q5)
  //   C: after Q6, Lee (b1) into seat 2 for Smith      (from Q7: Smith is out of seat 2 again)
  // With A deleted, Smith never leaves seat 4. Seat 2 is Baker in Q1 to Q4, Smith in Q5 and Q6, Lee in Q7, Q8 and the next:
  //   Q1 to Q4: seats Adams, Baker, Clarke, Smith  (fine)
  //   Q5, Q6:   seats Adams, Smith, Clarke, Smith  (Smith twice: seats 2 and 4)
  //   Q7, Q8, next: Adams, Lee, Clarke, Smith      (fine)
  // So the last line-up and the next question's are fine, and only the middle two questions are wrong.
  const teams = [teamA({ bench: ['Jones', 'Lee'] }), TEAM_B];
  const match = game('ukqb', ['dead', 'dead', sub(0, 3, 'b0', { confirmed: true }), 'dead', 'dead', sub(0, 1, 's3', { confirmed: true }),
    'dead', 'dead', sub(0, 1, 'b1', { confirmed: true }), 'dead', 'dead'], { teams });
  assert.deepEqual(lineupAt(match, 4)[0], ['s0', 's3', 's2', 'b0']);          // as it stands: Jones in seat 4 from Q3, Smith in seat 2 from Q5
  assert.deepEqual(lineupAt(match, 8)[0], ['s0', 'b1', 's2', 'b0']);
  const first = match.markers.findIndex(m => m.type === 'sub');
  const refusal = errorOf(() => run(match, { type: 'deleteSub', index: first }));
  assert.equal(refusal?.code, 'already-seated');
  assert.match(refusal.message, /Smith in seats 2 and 4/);
  // What would be left, worked out by hand above, really is fine at both ends.
  const without = { ...match, markers: match.markers.filter((_, place) => place !== first) };
  assert.deepEqual(lineupAt(without, 3)[0], ['s0', 's1', 's2', 's3']);
  assert.deepEqual(lineupAt(without, 4)[0], ['s0', 's3', 's2', 's3']);
  assert.deepEqual(lineupAt(without, 6)[0], ['s0', 'b1', 's2', 's3']);
  assert.deepEqual(lineupAt(without, 8)[0], ['s0', 'b1', 's2', 's3']);
});

test("a delete that would seat a player twice in team B is refused too, and names team B's player", () => {
  // Team B: s0 B1, s1 B2, s2 B3, s3 B4; bench b0 Cole. After Q2 Cole into seat 4 for B4; after Q4 B4 (s3) into seat 2 for B2.
  // With the first swap deleted B4 is in seat 4 throughout and in seat 2 from Q5: twice, in team B. Team A has no swaps.
  const teams = [teamA(), { ...TEAM_B, bench: ['Cole'] }];
  const match = game('ukqb', ['dead', 'dead', sub(1, 3, 'b0', { confirmed: true }), 'dead', 'dead', sub(1, 1, 's3', { confirmed: true }), 'dead'], { teams });
  const first = match.markers.findIndex(m => m.type === 'sub');
  const refusal = errorOf(() => run(match, { type: 'deleteSub', index: first }));
  assert.equal(refusal?.code, 'already-seated');
  assert.match(refusal.message, /B4 in seats 2 and 4/);
  // The later swap goes first and then the earlier, as for team A.
  const noLater = run(match, { type: 'deleteSub', index: first + 1 });
  assert.deepEqual(lineupAt(noLater, 5)[1], ['s0', 's1', 's2', 'b0']);
  assert.deepEqual(lineupAt(run(noLater, { type: 'deleteSub', index: first }), 5)[1], ['s0', 's1', 's2', 's3']);
});

test('a record that already has a player in two seats (a hand-edited backup) still counts him once a question', () => {
  // applyAction no longer makes this record, but a backup file can hold one. Smith in seat 4 from the start and, from
  // Q11, in seat 2 as well: each question counts him heard once, and a buzz goes to the player in that seat.
  const chain = game('ukqb', [...dead(10), sub(0, 3, 'b0'), sub(0, 1, 's3'), 'dead']);
  const match = { ...chain, markers: chain.markers.filter(m => m.type !== 'sub' || m.seat !== 3) };
  assert.deepEqual(lineupAt(match, 10)[0], ['s0', 's3', 's2', 's3']);
  assert.equal(row(derive(match), 0, 's3').heard, 11);
});

test('records from before version 2 read with an empty bench and no swap rules; ones that have them are left alone', () => {
  const record = JSON.parse(JSON.stringify(game('ukqb', dead(2))));
  delete record.rules.subs;
  for (const team of record.teams) delete team.bench;
  const old = parseBackup(JSON.stringify(record));
  assert.equal(old.ok, true);
  assert.deepEqual(old.match.teams.map(t => t.bench), [[], []]);
  assert.deepEqual(old.match.rules.subs, { windows: null, source: '' });
  const kept = parseBackup(JSON.stringify(game('acf', dead(2), { teams: [teamA({ bench: ['Jones', 'Lee'] }), TEAM_B] })));
  assert.deepEqual(kept.match.teams[0].bench, ['Jones', 'Lee']);
  assert.deepEqual(kept.match.rules.subs, { windows: ['halftime', 'beforeOvertime'], source: 'ACF C.12' });
  // A bench that is not a list is dropped to an empty one rather than breaking the page.
  record.teams[0].bench = 'Jones';
  assert.deepEqual(parseBackup(JSON.stringify(record)).match.teams[0].bench, []);
});
