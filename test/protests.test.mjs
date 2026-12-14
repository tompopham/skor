// Protests and thrown-out questions (v2 5.1, 5.2). Every expected number below is worked by hand from the
// steps beside it. The first nine tests are the plan's; each of the controller's rulings then has a test of
// its own, named for what it pins down.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_TEAMS, parseStep, testRules } from './helpers.mjs';
import { newMatch, applyAction, derive, RefusedError } from '../engine.js';
import { parseBackup, loadMatch, matchKey } from '../storage.js';
import { createHistory } from '../history.js';
import { flagText } from '../view-common.js';
import { PROTEST_STATUSES, STATUS_WORDS, protestText } from '../protests.js';

// Team A has four starters (s0 to s3) and one bench player (b0); team B has four starters and no bench.
const TEAMS = [
  { name: 'Team A', seats: ['A1', 'A2', 'A3', 'A4'], bench: ['Jones'], captain: null },
  DEFAULT_TEAMS[1],
];

// A match under a preset, after the given items.
function game(presetId, items = [], { teams = TEAMS, details = {}, tweak = () => {} } = {}) {
  const rules = testRules(presetId);
  tweak(rules);
  return run(newMatch({ rules, teams, details, id: 'test', now: 0 }), ...items);
}

// Applies each item in turn, a second after the last change: a step string from helpers.mjs or a raw action.
function run(match, ...items) {
  for (const item of items) {
    for (const action of typeof item === 'string' ? parseStep(item, match) : [item]) {
      match = applyAction(match, action, match.changedAt + 1000);
    }
  }
  return match;
}

// Applies each item at one stated time.
function runAt(match, now, ...items) {
  for (const item of items) {
    for (const action of typeof item === 'string' ? parseStep(item, match) : [item]) match = applyAction(match, action, now);
  }
  return match;
}

const protest = (cycleId, given) => ({ type: 'protest', cycleId, protest: given });
const setStatus = (cycleId, index, status) => ({ type: 'protestStatus', cycleId, index, status });
const throwOut = (cycleId, part, extra = {}) => ({ type: 'throwOut', cycleId, part, ...extra });
const edit = (cycleId, cycle) => ({ type: 'replaceCycle', cycleId, cycle });
const tossupProtest = (team, extra = {}) => ({ team, player: null, part: 'tossup', points: 10, ...extra });
const dead = count => Array(count).fill('dead');
const codeOf = job => { try { job(); } catch (e) { if (e instanceof RefusedError) return e.code; throw e; } return undefined; };
const row = (d, team, id) => d.stats.players[team].find(p => p.id === id);

// ---- The plan's nine ------------------------------------------------------------------------

test('a protest never changes the score', () => {
  // Q1: A1 ten and all three parts (40 to A). Q2: B1 neg (-5 to B), still open.
  const match = game('ukqb', ['A1 ten', 'all', 'B1 neg']);
  const before = derive(match);
  assert.deepEqual(before.scores, [40, -5]);
  const snapshot = structuredClone(match);
  const one = run(match, protest('c1', tossupProtest(1, { player: 's0', text: 'Wrong answer line' })));
  const two = run(one, protest('c2', { team: 0, player: null, part: 2, points: 10 }));
  assert.deepEqual(derive(two), before);                       // not a point, flag, number or stat moves
  assert.deepEqual(match, snapshot);                           // the match passed in is never changed
  assert.deepEqual(one.cycles[0].protests, [{ team: 1, player: 's0', part: 'tossup', points: 10, status: 'open', text: 'Wrong answer line', at: 4000 }]);
  assert.deepEqual(two.cycles[1].protests, [{ team: 0, player: null, part: 2, points: 10, status: 'open', text: '', at: 5000 }]);
  assert.equal(two.rev, match.rev + 2);                        // each protest is one version
});

test("a protest's status can change; a bad status is refused", () => {
  const match = game('ukqb', ['A1 ten', 'all', protest('c1', tossupProtest(1))]);
  assert.deepEqual(PROTEST_STATUSES, ['open', 'upheld', 'denied', 'withdrawn']);
  for (const status of PROTEST_STATUSES) {
    const next = run(match, setStatus('c1', 0, status));
    assert.equal(next.cycles[0].protests[0].status, status);
    assert.equal(next.cycles[0].protests[0].at, match.cycles[0].protests[0].at);   // only the status changes
    assert.equal(next.rev, match.rev + 1);
    assert.deepEqual(derive(next), derive(match));             // and no score with it
  }
  assert.equal(codeOf(() => run(match, setStatus('c1', 0, 'maybe'))), 'bad-protest');
  assert.equal(codeOf(() => run(match, setStatus('c1', 0, null))), 'bad-protest');
  for (const index of [1, -1, 0.5, '0', null, undefined]) {
    assert.equal(codeOf(() => run(match, setStatus('c1', index, 'upheld'))), 'bad-protest', `index ${String(index)}`);
  }
  assert.equal(codeOf(() => run(match, setStatus('c9', 0, 'upheld'))), 'no-such-cycle');
});

test('a thrown-out tossup scores nothing and the replacement scores on the same line', () => {
  // Q1 A 40, Q2 B 40, Q3: A1 neg (A 35), B1 ten (B 50) and None got.
  let match = game('ukqb', ['A1 ten', 'all', 'B1 ten', 'all', 'A1 neg', 'B1 ten', 'none']);
  assert.deepEqual(derive(match).scores, [35, 50]);
  match = run(match, throwOut('c3', 'tossup'));
  let d = derive(match);
  assert.deepEqual(d.scores, [40, 40]);                        // back to after Q2
  assert.equal(match.cycles.length, 3);                        // the question keeps its line
  assert.equal(d.cycles.length, 3);
  assert.deepEqual(d.cycles[2].tossupPoints, [0, 0]);
  assert.equal(match.cycles[2].thrownOut.length, 1);
  const [out] = match.cycles[2].thrownOut;
  assert.deepEqual([out.part, out.keepTeam, out.badPart, out.note], ['tossup', null, null, '']);
  assert.equal(out.original.buzzes.length, 2);
  assert.deepEqual([d.open.cycleId, d.open.stage], ['c3', 'starter']);   // the replacement is read on the same line
  match = run(match, 'A2 ten');
  d = derive(match);
  assert.equal(match.cycles.length, 3);
  assert.deepEqual(d.cycles[2].total, [10, 0]);                // +10 on Q3
  assert.deepEqual(d.scores, [50, 40]);
  assert.equal(d.cycles[2].number, 3);
});

test("a replacement for one team keeps the other team's neg", () => {
  // Q3: A1 neg only, so B has not yet had its turn.
  let match = game('ukqb', ['A1 ten', 'all', 'B1 ten', 'all', 'A1 neg']);
  match = run(match, throwOut('c3', 'tossup', { keepTeam: 0 }));
  let d = derive(match);
  assert.deepEqual(d.scores, [35, 40]);                        // A keeps its -5
  assert.deepEqual(match.cycles[2].buzzes, [{ team: 0, seat: 0, result: 'neg' }]);
  assert.deepEqual(match.cycles[2].thrownOut[0].original.buzzes, [{ team: 0, seat: 0, result: 'neg' }]);
  assert.equal(match.cycles[2].thrownOut[0].keepTeam, 0);
  assert.deepEqual(d.open.liveTeams, [false, true]);           // A has had its turn, B may buzz
  assert.equal(codeOf(() => run(match, 'A2 ten')), 'team-already-buzzed');
  match = run(match, 'B1 ten');
  d = derive(match);
  assert.deepEqual(d.scores, [35, 50]);
  assert.equal(match.cycles.length, 3);
});

test('a thrown-out bonus keeps its number and shows floor and ceiling', () => {
  // Q1: A1 ten, part 1 got, part 2 missed, part 3 not yet marked.
  let match = game('ukqb', ['A1 ten', 'parts 1 0']);
  match = run(match, throwOut('c1', 'bonus', { badPart: 3 }));
  let d = derive(match);
  assert.equal(d.cycles[0].bonusNumber, 1);
  assert.deepEqual(d.cycles[0].replacementBounds, { floor: 10, ceiling: 20 });
  assert.deepEqual(d.scores, [10, 0]);                         // the bonus marks went with the thrown-out set
  assert.deepEqual([d.open.stage, d.open.bonus.team, d.open.bonus.number], ['bonus', 0, 1]);
  assert.deepEqual(match.cycles[0].bonus.parts, [{ ctrl: null, other: null }, { ctrl: null, other: null }, { ctrl: null, other: null }]);
  match = run(match, 'all');                                   // All got on the replacement scores 30, shown only, never limited
  d = derive(match);
  assert.deepEqual(d.scores, [40, 0]);
  assert.deepEqual(d.cycles[0].replacementBounds, { floor: 10, ceiling: 20 });
  assert.equal(d.cycles[0].bonusNumber, 1);
  match = run(match, 'A1 ten', 'all');                         // Q2's set is 2: the replacement used no extra number
  assert.equal(derive(match).cycles[1].bonusNumber, 2);
});

test('a thrown-out tossup is not a tossup heard', () => {
  let match = game('ukqb', ['A1 ten', 'all']);
  let d = derive(match);
  assert.equal(row(d, 0, 's0').heard, 1);
  assert.equal(row(d, 1, 's3').heard, 1);
  match = run(match, throwOut('c1', 'tossup'));
  d = derive(match);
  for (const team of [0, 1]) for (const player of d.stats.players[team]) assert.equal(player.heard, 0, `${team} ${player.id}`);
  assert.equal(d.stats.teams[0].bonusesHeard, 0);
  assert.equal(row(d, 0, 's0').tens, 0);                       // nothing the original scored is counted
  match = run(match, 'B2 ten', 'all');                         // its replacement is heard
  d = derive(match);
  for (const team of [0, 1]) for (const player of d.stats.players[team].filter(p => p.seat !== null)) assert.equal(player.heard, 1, `${team} ${player.id}`);   // the starters; the bench never sat
  assert.deepEqual([row(d, 0, 's0').tens, row(d, 1, 's1').tens], [0, 1]);
  assert.deepEqual([d.stats.teams[0].bonusesHeard, d.stats.teams[1].bonusesHeard], [0, 1]);
});

test("an earlier cycle blanked by a throw-out is flagged 'replacement-missing'", () => {
  let match = game('ukqb', ['A1 ten', 'all', 'dead']);
  match = run(match, throwOut('c1', 'tossup'));
  let d = derive(match);
  assert.deepEqual(d.cycles[0].flags, ['replacement-missing']);
  assert.deepEqual(d.cycles[1].flags, []);
  assert.equal(flagText('replacement-missing'), 'replacement not entered');
  // Entering the replacement in the cycle editor clears it.
  match = run(match, edit('c1', { buzzes: [{ team: 1, seat: 0, result: 'ten' }], bonus: { parts: [{ ctrl: 'got' }, { ctrl: 'got' }, { ctrl: 'missed' }] } }));
  d = derive(match);
  assert.deepEqual(d.cycles[0].flags, []);
  assert.deepEqual(d.scores, [0, 30]);
  assert.equal(match.cycles[0].thrownOut.length, 1);           // the record of the throw-out stays
});

test('undo after a throw-out brings the original back', () => {
  const before = game('ukqb', ['A1 ten', 'all', 'B1 neg']);
  const snapshot = structuredClone(before);
  const history = createHistory(before);
  const thrown = applyAction(before, throwOut('c2', 'tossup'), 9000);
  history.push(thrown);
  assert.notDeepEqual(thrown.cycles[1], before.cycles[1]);
  assert.deepEqual(derive(thrown).scores, [40, 0]);
  const back = history.undo();
  assert.deepEqual(back, snapshot);                            // the version before is the original record, exactly
  assert.deepEqual(derive(back).scores, [40, -5]);
  assert.deepEqual(history.redo(), thrown);
  // The same for a bonus throw-out.
  const bonusBefore = game('ukqb', ['A1 ten', 'parts 1 1']);
  const bonusHistory = createHistory(bonusBefore);
  bonusHistory.push(applyAction(bonusBefore, throwOut('c1', 'bonus', { badPart: 2 }), 9000));
  assert.deepEqual(bonusHistory.undo(), structuredClone(bonusBefore));
});

test('protestText is the exact block, in the left team first order', () => {
  // Q1 A 40, Q2 B 40, Q3 to Q13 dead, Q14: A2 power (15) and a bonus numbered 12 (got, missed, got = 20): A 75, B 40.
  const teams = [
    { name: "O'Brien's", seats: ['Aoife', 'Bran', 'Cara', 'Dara'], captain: null },
    { name: 'Zoë 🙂', seats: ['Zoë', 'عائشة', 'Chen', 'Dev'], captain: null },
  ];
  const details = { competition: 'Edinburgh Open', round: 'Round 4' };
  const played = game('ukqb', ['A1 ten', 'all', 'B1 ten', 'all', ...dead(11), 'A2 power', 'bonusno 12', 'parts 1 0 1'], { teams, details });
  assert.equal(derive(played).cycles[13].bonusNumber, 12);
  assert.deepEqual(derive(played).scores, [75, 40]);
  const match = run(played, protest('c14', { team: 1, player: null, part: 2, points: 10, text: 'The second part asked for the river, not the city' }));
  assert.equal(protestText(match, derive(match), 'c14', 0), [
    'Edinburgh Open, Round 4',
    "O'Brien's v Zoë 🙂",
    'Q14 bonus 12, part 2',
    'Protest by Zoë 🙂',
    'Explanation: The second part asked for the river, not the city',
    'Points at stake: 10',
    'Status: Open',
    "Score after Q14: O'Brien's 75, Zoë 🙂 40",
  ].join('\n'));
  // The left team first: with Zoë on the left, the teams and the scores swap sides and nothing else does.
  const flipped = { ...match, display: { ...match.display, leftTeam: 1 } };
  assert.equal(protestText(flipped, derive(flipped), 'c14', 0), [
    'Edinburgh Open, Round 4',
    "Zoë 🙂 v O'Brien's",
    'Q14 bonus 12, part 2',
    'Protest by Zoë 🙂',
    'Explanation: The second part asked for the river, not the city',
    'Points at stake: 10',
    'Status: Open',
    "Score after Q14: Zoë 🙂 40, O'Brien's 75",
  ].join('\n'));
  // A named player passes through as typed, Arabic included.
  const named = run(played, protest('c14', { team: 1, player: 's1', part: 2, points: 10, text: 'x' }));
  assert.equal(protestText(named, derive(named), 'c14', 0).split('\n')[3], 'Protest by Zoë 🙂 (عائشة)');
});

// ---- Ruling 2: the new actions never touch the clock ----------------------------------------

test('protests and throw-outs never start or stop the clock or stamp a time, and work after the end', () => {
  // The first entry starts the clock at 1000; Q1 closes at 2000.
  let match = runAt(game('ukqb'), 1000, 'A1 ten');
  match = runAt(match, 2000, 'all');
  const stamps = () => match.cycles.map(c => [c.openedAt, c.closedAt]);
  const clock = structuredClone(match.clock);
  assert.deepEqual(clock, [{ type: 'start', at: 1000 }]);
  match = runAt(match, 5000, protest('c1', tossupProtest(1)), setStatus('c1', 0, 'denied'), throwOut('c1', 'bonus'));
  assert.deepEqual(match.clock, clock);                        // still running, nothing added
  assert.deepEqual(stamps(), [[1000, 2000]]);
  match = runAt(match, 6000, 'all', { type: 'clock', run: false });
  assert.deepEqual(match.cycles[0].closedAt, 6000);            // the live entry stamps; the stop is the scorer's own
  const stopped = structuredClone(match.clock);
  assert.deepEqual(stopped, [{ type: 'start', at: 1000 }, { type: 'stop', at: 6000 }]);
  // While the clock is stopped they do not start it.
  match = runAt(match, 7000, protest('c1', tossupProtest(0)), throwOut('c1', 'tossup'));
  assert.deepEqual(match.clock, stopped);
  assert.deepEqual(stamps(), [[1000, 6000]]);
  // After End match both still work, on any cycle. Q1 is closed again by a dead replacement, Q2 is dead.
  match = runAt(match, 8000, 'dead', 'dead', 'end');
  assert.equal(derive(match).phase.ended, true);
  const clockAtEnd = structuredClone(match.clock);
  match = runAt(match, 9000, protest('c2', tossupProtest(0)), setStatus('c1', 1, 'upheld'), throwOut('c2', 'tossup'));
  assert.equal(match.cycles[1].protests.length, 1);
  assert.equal(match.cycles[1].thrownOut.length, 1);
  assert.equal(match.cycles[0].protests[1].status, 'upheld');
  assert.deepEqual(match.clock, clockAtEnd);
  assert.deepEqual(match.cycles.map(c => c.closedAt), [8000, 8000]);
});

// ---- Ruling 3: protest checks ---------------------------------------------------------------

test("a protest is checked exactly: a bad team, player, part, points, status or text is refused 'bad-protest'", () => {
  const match = game('ukqb', ['A1 ten', 'all']);
  const good = { team: 0, player: 's1', part: 2, points: 10, status: 'upheld', text: 'x' };
  const accepted = given => run(match, protest('c1', given)).cycles[0].protests[0];
  assert.deepEqual(accepted(good), { ...good, at: 3000 });     // the engine stamps the time
  const bad = [
    ['team 2', { ...good, team: 2 }], ["team '0'", { ...good, team: '0' }], ['team null', { ...good, team: null }],
    ['unknown player id', { ...good, player: 's9' }], ['a number for a player', { ...good, player: 1 }],
    ['a name for a player', { ...good, player: 'A2' }], ["the other team's bench place", { team: 1, player: 'b0', part: 'tossup', points: 10 }],
    ['an unfilled bench place', { ...good, player: 'b1' }],
    ['part 0', { ...good, part: 0 }], ['part 4 of 3', { ...good, part: 4 }], ['part 1.5', { ...good, part: 1.5 }],
    ["part 'bonus'", { ...good, part: 'bonus' }], ["part '2'", { ...good, part: '2' }], ['part null', { ...good, part: null }],
    ['points -1', { ...good, points: -1 }], ['points 2.5', { ...good, points: 2.5 }], ["points '10'", { ...good, points: '10' }],
    ['points null', { ...good, points: null }], ['points missing', { team: 0, player: null, part: 1 }],
    ["status 'maybe'", { ...good, status: 'maybe' }], ['status null', { ...good, status: null }],
    ['text a number', { ...good, text: 5 }], ['text null', { ...good, text: null }],
    ['no protest', null], ['a string for a protest', 'text'], ['a list for a protest', []],
  ];
  for (const [what, given] of bad) {
    assert.equal(codeOf(() => run(match, protest('c1', given))), 'bad-protest', what);
  }
  assert.equal(codeOf(() => run(match, protest('c9', good))), 'no-such-cycle');
  assert.equal(codeOf(() => run(match, { type: 'protest', cycleId: 'c1' })), 'bad-protest');
  // The edges that are allowed: points 0, the last part, a bench player, a missing status and text.
  assert.deepEqual(accepted({ team: 0, player: 'b0', part: 3, points: 0 }), { team: 0, player: 'b0', part: 3, points: 0, status: 'open', text: '', at: 3000 });
  // Only the six fields are kept.
  assert.deepEqual(Object.keys(accepted({ ...good, extra: 1 })).sort(), ['at', 'part', 'player', 'points', 'status', 'team', 'text']);
  // A seat nobody sits in names no player.
  const short = game('ukqb', ['A1 ten', 'all'], { teams: [{ name: 'Team A', seats: ['A1', 'A2', '', 'A4'], captain: null }, DEFAULT_TEAMS[1]] });
  assert.equal(codeOf(() => run(short, protest('c1', { ...good, player: 's2' }))), 'bad-protest');
  assert.equal(run(short, protest('c1', { ...good, player: 's3' })).cycles[0].protests.length, 1);
  // A protest may be made on any cycle, the part not needing to be one the cycle has (a dead cycle has no bonus).
  assert.equal(run(game('ukqb', ['dead']), protest('c1', { team: 1, player: null, part: 3, points: 5 })).cycles[0].protests.length, 1);
});

// ---- Ruling 4: throw-out checks -------------------------------------------------------------

test('a throw-out is checked: its arguments, then what there is to throw out', () => {
  const match = game('ukqb', ['A1 ten', 'parts 1 0']);          // Q1: A1 ten, an open set
  const code = (m, cycleId, part, extra) => codeOf(() => run(m, throwOut(cycleId, part, extra)));
  for (const part of ['bonuses', 'Tossup', 1, null, undefined]) assert.equal(code(match, 'c1', part), 'bad-action', String(part));
  assert.equal(code(match, 'c1', 'tossup', { badPart: 2 }), 'bad-action');
  assert.equal(code(match, 'c1', 'tossup', { keepTeam: 2 }), 'bad-action');
  assert.equal(code(match, 'c1', 'tossup', { keepTeam: '0' }), 'bad-action');
  assert.equal(code(match, 'c1', 'bonus', { keepTeam: 0 }), 'bad-action');
  for (const badPart of [0, 4, 1.5, '2', -1]) assert.equal(code(match, 'c1', 'bonus', { badPart }), 'bad-action', String(badPart));
  assert.equal(code(match, 'c1', 'tossup', { note: 5 }), 'bad-action');
  assert.equal(code(match, 'c9', 'tossup'), 'no-such-cycle');
  // A bonus: any part up to the set's size, or none; a bare, unmarked set may be thrown out too.
  for (const badPart of [1, 2, 3, null]) assert.equal(code(match, 'c1', 'bonus', { badPart }), undefined, String(badPart));
  const bare = game('ukqb', ['A1 ten']);
  assert.equal(code(bare, 'c1', 'bonus'), undefined);
  // The set's own size is the limit: a two-part set has no part 3.
  const two = game('ukqb', ['A1 ten'], { tweak: rules => { rules.bonus.parts = 2; } });
  assert.equal(code(two, 'c1', 'bonus', { badPart: 3 }), 'bad-action');
  assert.equal(code(two, 'c1', 'bonus', { badPart: 2 }), undefined);

  // A tossup with nothing entered has nothing to throw out; a dead one and a lone lost turn have.
  const blank = run(match, throwOut('c1', 'tossup'));
  assert.equal(code(blank, 'c1', 'tossup'), 'nothing-to-throw-out');
  assert.equal(code(blank, 'c1', 'bonus'), 'no-bonus');
  assert.equal(code(game('ukqb', ['dead']), 'c1', 'tossup'), undefined);
  assert.equal(code(game('ukqb', ['lost A']), 'c1', 'tossup'), undefined);
  assert.equal(code(game('ukqb', ['dead']), 'c1', 'bonus'), 'no-bonus');
  assert.equal(code(game('ukqb', ['A1 neg']), 'c1', 'bonus'), 'no-bonus');
  // A Streak turn is an entry too.
  assert.equal(code(game('consensus', ['format streak', 'streak A1 3']), 'c1', 'tossup'), undefined);

  // keepTeam: not a team with a correct buzz, and not a team with nothing on the cycle to keep.
  assert.equal(code(match, 'c1', 'tossup', { keepTeam: 0 }), 'kept-buzz-correct');
  const neg = game('ukqb', ['A1 neg']);
  assert.equal(code(neg, 'c1', 'tossup', { keepTeam: 1 }), 'bad-action');
  assert.equal(code(neg, 'c1', 'tossup', { keepTeam: 0 }), undefined);
  assert.equal(code(neg, 'c1', 'tossup', { keepTeam: null }), undefined);
  const lost = game('ukqb', ['lost B']);
  assert.equal(code(lost, 'c1', 'tossup', { keepTeam: 1 }), undefined);
  assert.equal(code(lost, 'c1', 'tossup', { keepTeam: 0 }), 'bad-action');
  const streak = game('consensus', ['format streak', 'streak A1 3']);
  assert.equal(code(streak, 'c1', 'tossup', { keepTeam: 0 }), 'bad-action');   // a Streak turn is not kept
  // A correct buzz on the other team is no bar: B's ten after A's neg, keeping A.
  assert.equal(code(game('ukqb', ['A1 neg', 'B1 ten', 'none']), 'c1', 'tossup', { keepTeam: 0 }), undefined);
  assert.equal(code(game('ukqb', ['A1 neg', 'B1 ten', 'none']), 'c1', 'tossup', { keepTeam: 1 }), 'kept-buzz-correct');
});

// ---- Ruling 5: what a tossup throw-out moves and keeps --------------------------------------

test('a tossup throw-out moves twelve fields into original and blanks them, keeping the format, seats and starter type', () => {
  // Under UC: a music starter, A1 neg, B1 ten, the bonus typed as number 7 and marked got, missed, got.
  let match = game('uc', ['type music', 'A1 neg', 'B1 ten', 'bonusno 7', 'parts 1 0 1']);
  match = run(match, { type: 'note', cycleId: 'c1', text: 'reader restarted' }, protest('c1', tossupProtest(0, { text: 'kept' })));
  const before = structuredClone(match);
  const after = run(match, throwOut('c1', 'tossup', { keepTeam: 0, note: 'wrong question read' }));
  const original = {
    type: 'music', format: 'normal', clue: 0, streak: [], eligible: null,
    buzzes: [{ team: 0, seat: 0, result: 'neg' }, { team: 1, seat: 0, result: 'ten' }],
    lostTurn: [], dead: false, noBonus: false,
    bonus: { parts: [{ ctrl: 'got', other: null }, { ctrl: 'missed', other: null }, { ctrl: 'got', other: null }], total: null, passedRest: false },
    bonusNumberOverride: 7, allowAfterTime: null,
  };
  assert.deepEqual(after.cycles[0], {
    id: 'c1', type: 'music', format: 'normal', clue: 0, streak: [], eligible: null,
    buzzes: [{ team: 0, seat: 0, result: 'neg' }], lostTurn: [], dead: false, noBonus: false, bonus: null,
    bonusNumberOverride: null, allowAfterTime: null, note: 'reader restarted',
    openedAt: before.cycles[0].openedAt, closedAt: before.cycles[0].closedAt,
    protests: before.cycles[0].protests,
    thrownOut: [{ part: 'tossup', at: after.changedAt, note: 'wrong question read', keepTeam: 0, badPart: null, original }],
  });
  assert.deepEqual(before.cycles[0].thrownOut, []);            // the input is untouched
  assert.deepEqual(derive(after).scores, [0, 0]);              // the kept neg alone, fined as before (a music neg is 0); nothing of the bonus
  // With nobody kept, the buzzes and lost turns go too.
  const none = run(match, throwOut('c1', 'tossup'));
  assert.deepEqual([none.cycles[0].buzzes, none.cycles[0].lostTurn], [[], []]);
  assert.deepEqual(none.cycles[0].thrownOut[0].original, original);
  assert.equal(none.cycles[0].thrownOut[0].keepTeam, null);
});

test('a tossup throw-out clears the typed bonus number, so an answered replacement takes the lowest unused and never warns about itself', () => {
  // Q1: bonus typed as number 5 and read. Its tossup is thrown out and B answers the replacement.
  const read = game('ukqb', ['A1 ten', 'bonusno 5', 'all']);
  assert.equal(derive(read).cycles[0].bonusNumber, 5);
  let match = run(read, throwOut('c1', 'tossup'));
  assert.equal(match.cycles[0].bonusNumberOverride, null);               // moved into original, not kept on the cycle
  assert.equal(match.cycles[0].thrownOut[0].original.bonusNumberOverride, 5);
  match = run(match, 'B1 ten');
  let d = derive(match);
  assert.equal(d.cycles[0].bonusNumber, 1);                              // the lowest unused, not 5
  assert.equal(d.cycles[0].bonusRepeatOf, null);                         // so no warning that it was played at its own question
  assert.equal(d.open.bonus.number, 1);
  assert.equal(d.open.bonus.repeatOf, null);
  // 5 is still used up: Q2 follows on with the lowest number neither set has taken.
  match = run(match, 'all', 'A1 ten', 'all');
  assert.deepEqual(derive(match).cycles.map(c => c.bonusNumber), [1, 2]);
  // A replacement that is not answered plays no bonus, and the typed number is gone from the cycle all the same.
  assert.deepEqual(derive(run(read, throwOut('c1', 'tossup'), 'dead')).cycles.map(c => [c.bonusNumber, c.bonusRepeatOf]), [[null, null]]);
});

test('a tossup throw-out keeps the starter type, so a kept buzz is fined exactly as before', () => {
  // UC: a music starter fines a neg 0 (a normal one -5). A's neg is kept.
  const match = game('uc', ['type music', 'A1 neg']);
  assert.deepEqual(derive(match).cycles[0].tossupPoints, [0, 0]);
  const kept = run(match, throwOut('c1', 'tossup', { keepTeam: 0 }));
  assert.equal(kept.cycles[0].type, 'music');
  assert.equal(kept.cycles[0].thrownOut[0].original.type, 'music');
  const d = derive(kept);
  assert.deepEqual(d.cycles[0].tossupPoints, [0, 0]);                    // A's points on that cycle stay 0
  assert.deepEqual(d.scores, [0, 0]);
  assert.equal(d.cycles[0].buzzes[0].penalised, false);
  // The same with nobody kept, and for a picture starter.
  assert.equal(run(match, throwOut('c1', 'tossup')).cycles[0].type, 'music');
  const picture = run(game('uc', ['type picture', 'A1 neg']), throwOut('c1', 'tossup', { keepTeam: 0 }));
  assert.deepEqual([picture.cycles[0].type, derive(picture).scores], ['picture', [0, 0]]);
  // The replacement is read as the same kind of starter: B's ten on it scores 10 and A's kept neg stays 0.
  assert.deepEqual(derive(run(kept, 'B1 ten')).scores, [0, 10]);
});

test("a tossup throw-out keeps 'buzz allowed after time' on the cycle, so its replacement carries no bonus", () => {
  // UC: Q1 A ten and all three parts (25), then time called with the buzz allowed. The question being read is Q2,
  // marked allowAfterTime and noBonus; B1 ten answers it (10, no bonus).
  const gong = game('uc', ['A1 ten', 'all', 'time allow', 'B1 ten']);
  assert.deepEqual([gong.cycles[1].allowAfterTime, gong.cycles[1].noBonus], [true, true]);
  assert.deepEqual(derive(gong).scores, [25, 10]);
  const out = run(gong, throwOut('c2', 'tossup'));
  assert.deepEqual([out.cycles[1].allowAfterTime, out.cycles[1].noBonus], [true, true]);   // kept, not reset
  assert.deepEqual([out.cycles[1].thrownOut[0].original.allowAfterTime, out.cycles[1].thrownOut[0].original.noBonus], [true, true]);
  assert.equal(derive(out).open.afterTimeBuzz, true);                    // it still waits for the one buzz allowed
  const replaced = run(out, 'B1 ten');
  const d = derive(replaced);
  assert.equal(replaced.cycles[1].bonus, null);                          // no bonus opens
  assert.equal(d.cycles[1].closed, true);                                // the cycle closes on that buzz
  assert.notEqual(d.open.stage, 'bonus');
  assert.deepEqual(d.cycles[1].total, [0, 10]);                          // B scores only the starter
  assert.deepEqual(d.scores, [25, 10]);
  assert.equal(codeOf(() => run(replaced, 'all')), 'no-open-bonus');
  // A question not read after the gong is not touched: noBonus stays false, as it was.
  const normal = run(game('uc', ['A1 ten', 'all']), throwOut('c1', 'tossup'));
  assert.deepEqual([normal.cycles[0].allowAfterTime, normal.cycles[0].noBonus], [null, false]);
});

test('a tossup throw-out leaves a Streak, Split or Jackpot format and its seats on the cycle', () => {
  const streak = run(game('consensus', ['format streak', 'streak A1 3']), throwOut('c1', 'tossup'));
  assert.deepEqual([streak.cycles[0].format, streak.cycles[0].streak], ['streak', []]);
  assert.deepEqual(streak.cycles[0].thrownOut[0].original.streak, [{ team: 0, seat: 0, answers: 3, wrong: false }]);
  assert.equal(derive(streak).open.format, 'streak');
  const again = run(streak, 'streak B1 2');                    // the replacement is still a Streak
  assert.deepEqual(again.cycles[0].streak, [{ team: 1, seat: 0, answers: 2, wrong: false }]);
  const split = run(game('consensus', ['split A12 B34', 'dead']), throwOut('c1', 'tossup'));
  assert.deepEqual([split.cycles[0].format, split.cycles[0].eligible, split.cycles[0].dead], ['split', [[0, 1], [2, 3]], false]);
  assert.deepEqual(split.cycles[0].thrownOut[0].original.eligible, [[0, 1], [2, 3]]);
  assert.equal(codeOf(() => run(split, 'A3 ten')), 'not-on-this-set');
  const jackpot = run(game('consensus', ['format jackpot', 'clue', 'A1 wrong']), throwOut('c1', 'tossup'));
  assert.deepEqual([jackpot.cycles[0].format, jackpot.cycles[0].clue, jackpot.cycles[0].buzzes], ['jackpot', 0, []]);
  assert.equal(jackpot.cycles[0].thrownOut[0].original.clue, 1);
});

test('a tossup throw-out keeps noBonus exactly as it was, whatever set it', () => {
  // noBonus false stays false; an editor-set noBonus on a correct starter stays true (and is in original too).
  const plain = game('ukqb', ['A1 ten', 'all']);
  assert.equal(run(plain, throwOut('c1', 'tossup')).cycles[0].noBonus, false);
  const set = run(plain, edit('c1', { ...plain.cycles[0], noBonus: true, bonus: null }));
  assert.equal(set.cycles[0].noBonus, true);
  const kept = run(set, throwOut('c1', 'tossup'));
  assert.equal(kept.cycles[0].noBonus, true);
  assert.equal(kept.cycles[0].thrownOut[0].original.noBonus, true);
  assert.equal(run(kept, 'B1 ten').cycles[0].bonus, null);               // so its replacement carries no bonus
  // Time called with a buzz already in: the starter is not marked allowAfterTime but is marked noBonus. UC: A1 neg,
  // time called with the buzz allowed, the tossup thrown out, then B1 ten on the replacement closes with no bonus.
  const gong = game('uc', ['A1 neg', 'time allow']);
  assert.deepEqual([gong.cycles[0].allowAfterTime, gong.cycles[0].noBonus], [null, true]);
  const out = run(gong, throwOut('c1', 'tossup'));
  assert.deepEqual([out.cycles[0].allowAfterTime, out.cycles[0].noBonus], [null, true]);
  assert.deepEqual([out.cycles[0].thrownOut[0].original.allowAfterTime, out.cycles[0].thrownOut[0].original.noBonus], [null, true]);
  const replaced = run(out, 'B1 ten');
  const d = derive(replaced);
  assert.equal(replaced.cycles[0].bonus, null);                          // no bonus opens
  assert.equal(d.cycles[0].closed, true);                                // the cycle closes on that buzz
  assert.notEqual(d.open.stage, 'bonus');
  assert.deepEqual(d.cycles[0].total, [0, 10]);                          // B scores only the starter
  assert.equal(codeOf(() => run(replaced, 'all')), 'no-open-bonus');
  // An overtime starter is thrown out and stays one that carries no bonus.
  let match = game('ukqb', [...dead(20), 'A1 neg']);
  assert.equal(match.cycles[20].noBonus, true);
  assert.equal(derive(match).cycles[20].overtime, true);
  match = run(match, throwOut('c21', 'tossup'));
  assert.equal(match.cycles[20].noBonus, true);
  assert.equal(derive(match).cycles[20].overtime, true);
  match = run(match, 'A1 ten');
  assert.equal(match.cycles[20].bonus, null);
  assert.deepEqual(derive(match).scores, [10, 0]);
});

// ---- Ruling 6: what a bonus throw-out moves -------------------------------------------------

test('a bonus throw-out moves the set into original and opens a bare set of the same size to the same team', () => {
  const withSet = game('ukqb', ['B1 ten', 'parts 0 1']);   // B1 ten, so the set is B's: part 1 missed, part 2 got
  const after = run(withSet, throwOut('c1', 'bonus', { badPart: 1, note: 'wrong set' }));
  assert.deepEqual(after.cycles[0].thrownOut, [{
    part: 'bonus', at: after.changedAt, note: 'wrong set', keepTeam: null, badPart: 1,
    original: { bonus: { parts: [{ ctrl: 'missed', other: null }, { ctrl: 'got', other: null }, { ctrl: null, other: null }], total: null, passedRest: false } },
  }]);
  assert.deepEqual(after.cycles[0].bonus, { parts: [{ ctrl: null, other: null }, { ctrl: null, other: null }, { ctrl: null, other: null }], total: null, passedRest: false });
  assert.deepEqual(after.cycles[0].buzzes, withSet.cycles[0].buzzes);   // the tossup stays
  const d = derive(after);
  assert.equal(d.open.bonus.team, 1);                          // the same team
  assert.deepEqual(d.scores, [0, 10]);
  // A two-part set keeps two parts.
  const two = game('ukqb', ['A1 ten'], { tweak: rules => { rules.bonus.parts = 2; } });
  assert.equal(run(two, throwOut('c1', 'bonus')).cycles[0].bonus.parts.length, 2);
  // The hand-typed number stays with the cycle.
  const numbered = run(game('ukqb', ['A1 ten', 'bonusno 5']), throwOut('c1', 'bonus'));
  assert.equal(derive(numbered).cycles[0].bonusNumber, 5);
});

// ---- Ruling 7: the bounds -------------------------------------------------------------------

test('replacementBounds: the floor is the points before the part, the ceiling adds that part and every later one', () => {
  const bounds = (presetId, steps, badPart) => derive(game(presetId, [...steps, throwOut('c1', 'bonus', { badPart })])).cycles[0].replacementBounds;
  assert.deepEqual(bounds('ukqb', ['A1 ten', 'parts 1 0'], 3), { floor: 10, ceiling: 20 });
  assert.deepEqual(bounds('ukqb', ['A1 ten', 'parts 1 0'], 2), { floor: 10, ceiling: 30 });
  assert.deepEqual(bounds('ukqb', ['A1 ten', 'parts 1 0'], 1), { floor: 0, ceiling: 30 });
  assert.deepEqual(bounds('ukqb', ['A1 ten', 'parts 1 0 1'], 3), { floor: 10, ceiling: 20 });
  assert.deepEqual(bounds('ukqb', ['A1 ten', 'parts 0 0'], 3), { floor: 0, ceiling: 10 });
  assert.deepEqual(bounds('ukqb', ['A1 ten', 'all'], 3), { floor: 20, ceiling: 30 });
  assert.deepEqual(bounds('uc', ['A1 ten', 'parts 1 1 0'], 3), { floor: 10, ceiling: 15 });   // the part value is the rules' (5)
  // Bounce-backs and the sweep reward are left out: Schools' Challenge has both.
  assert.deepEqual(bounds('sc', ['A1 ten', 'parts 1 0 1', 'other 1'], 3), { floor: 10, ceiling: 20 });
  assert.deepEqual(bounds('sc', ['A1 ten', 'all'], 3), { floor: 20, ceiling: 30 });
  // Null when there is no bound to show: no part named, or a typed total (the parts are not known).
  assert.equal(bounds('ukqb', ['A1 ten', 'parts 1 0'], null), null);
  assert.equal(bounds('ukqb', ['A1 ten', 'total 20'], 2), null);
  // Null with no throw-out, and with a tossup throw-out last.
  const plain = game('ukqb', ['A1 ten', 'all', 'dead']);
  assert.ok(derive(plain).cycles.every(c => c.replacementBounds === null));
  const bonusOut = game('ukqb', ['A1 ten', 'parts 1 0', throwOut('c1', 'bonus', { badPart: 3 })]);
  assert.notEqual(derive(bonusOut).cycles[0].replacementBounds, null);
  assert.equal(derive(run(bonusOut, throwOut('c1', 'tossup'))).cycles[0].replacementBounds, null);
  // The last throw-out is the one that counts: the replacement set, all got, then thrown out at part 2.
  const second = run(bonusOut, 'all', throwOut('c1', 'bonus', { badPart: 2 }));
  assert.deepEqual(derive(second).cycles[0].replacementBounds, { floor: 10, ceiling: 30 });
  assert.equal(second.cycles[0].thrownOut.length, 2);
  // And the bounds never change a point.
  assert.deepEqual(derive(run(bonusOut, 'all')).scores, [40, 0]);
});

// ---- Ruling 8: replacement-missing ----------------------------------------------------------

test("'replacement-missing' is for a thrown-out cycle that is not closed and not the open one", () => {
  const flags = match => derive(match).cycles.map(c => c.flags);
  // The open cycle is not flagged while the replacement is being read.
  let match = game('ukqb', ['A1 ten', 'all']);
  assert.deepEqual(flags(run(match, throwOut('c1', 'tossup'))), [[]]);
  // A cycle with no throw-out is never flagged, blank or not (version 1 records flag as before).
  assert.deepEqual(flags(run(game('ukqb', ['A1 ten', 'all', 'dead']), edit('c1', {}))), [[], []]);
  // An earlier cycle whose bonus was thrown out and not yet entered again is flagged.
  match = game('ukqb', ['A1 ten', 'all', 'dead']);
  assert.deepEqual(flags(run(match, throwOut('c1', 'bonus'))), [['replacement-missing'], []]);
  assert.deepEqual(flags(run(match, throwOut('c1', 'bonus'), edit('c1', { ...match.cycles[0] }))), [[], []]);
  // The last cycle once the match has ended is flagged: the replacement was never entered.
  match = run(game('ukqb', ['A1 ten', 'all']), throwOut('c1', 'tossup'), 'end');
  assert.equal(derive(match).phase.ended, true);
  assert.deepEqual(flags(match), [['replacement-missing']]);
  // A closed cycle with a throw-out on record is not flagged: the replacement is in.
  match = run(game('ukqb', ['A1 ten', 'all']), throwOut('c1', 'tossup'), 'dead');
  assert.deepEqual(flags(match), [[]]);
  // Flagged cycles still count in the question numbers.
  match = game('ukqb', ['A1 ten', 'all', 'B1 ten', 'all', throwOut('c1', 'tossup')]);
  assert.deepEqual(derive(match).cycles.map(c => c.number), [1, 2]);
  assert.deepEqual(flags(match), [['replacement-missing'], []]);
});

// ---- Ruling 9: a bonus that was read stays used ---------------------------------------------

test('a thrown-out tossup keeps its bonus number used, and a bonus throw-out uses up none', () => {
  const numbers = match => derive(match).cycles.map(c => c.bonusNumber);
  // Q1 to Q4 play bonuses 1 to 4. Throwing out Q3's tossup changes no later number.
  const four = game('ukqb', ['A1 ten', 'all', 'A1 ten', 'all', 'A1 ten', 'all', 'A1 ten', 'all']);
  assert.deepEqual(numbers(four), [1, 2, 3, 4]);
  const out = run(four, throwOut('c3', 'tossup'));
  assert.deepEqual(numbers(out), [1, 2, null, 4]);
  // If the replacement is answered its bonus takes the lowest unused number then: 3 is used, so it plays 4, and Q4 follows on as 5.
  const answered = run(out, edit('c3', { buzzes: [{ team: 1, seat: 0, result: 'ten' }], bonus: { parts: [{ ctrl: 'got' }, { ctrl: 'got' }, { ctrl: 'got' }] } }));
  assert.deepEqual(numbers(answered), [1, 2, 4, 5]);
  // A typed number on the thrown-out set is the one used up. Q1 reads set 2 and the tossup is thrown out; Q1 is
  // dead, then Q2 takes 1 and Q3 takes 3.
  let typed = game('ukqb', ['A1 ten', 'bonusno 2', 'all']);
  typed = run(typed, throwOut('c1', 'tossup'), 'dead', 'A1 ten', 'all', 'A1 ten', 'all');
  assert.deepEqual(numbers(typed), [null, 1, 3]);
  // A tossup throw-out whose original played no bonus (dead, a neg, a bonus-less cycle) uses up nothing.
  const quiet = run(game('ukqb', ['dead', 'A1 ten', 'all', 'A1 neg', 'B1 neg']), throwOut('c1', 'tossup'), throwOut('c3', 'tossup'));
  assert.deepEqual(numbers(quiet), [null, 1, null]);
  // A bonus throw-out uses up nothing extra: the replacement keeps the cycle's number and Q2 follows on.
  const bonusOut = run(game('ukqb', ['A1 ten', 'parts 1 0 1']), throwOut('c1', 'bonus', { badPart: 2 }), 'all', 'A1 ten', 'all');
  assert.deepEqual(numbers(bonusOut), [1, 2]);
  // Paired numbering is by position and does not change.
  const pairedOut = run(game('uc', ['A1 ten', 'all', 'A1 ten', 'all']), throwOut('c1', 'tossup'));
  assert.deepEqual(numbers(pairedOut), [null, 2]);
  const pairedAnswered = run(pairedOut, edit('c1', { buzzes: [{ team: 1, seat: 0, result: 'ten' }] }));
  assert.deepEqual(numbers(pairedAnswered), [1, 2]);
});

// ---- Ruling 10: nothing loses a thrown-out record -------------------------------------------

test("the editor's Save keeps a cycle's protests and thrown-out record, whatever it is given", () => {
  let match = game('ukqb', ['A1 ten', 'all', 'B1 ten', 'all']);
  match = run(match, protest('c1', tossupProtest(1, { text: 'kept' })), throwOut('c1', 'bonus', { badPart: 2 }));
  const kept = structuredClone({ protests: match.cycles[0].protests, thrownOut: match.cycles[0].thrownOut });
  assert.equal(kept.protests.length, 1);
  assert.equal(kept.thrownOut.length, 1);
  const given = { ...match.cycles[0], protests: [], thrownOut: [{ part: 'tossup', original: {} }], note: 'edited' };
  const saved = run(match, edit('c1', given));
  assert.deepEqual({ protests: saved.cycles[0].protests, thrownOut: saved.cycles[0].thrownOut }, kept);
  assert.equal(saved.cycles[0].note, 'edited');
  const bare = run(match, edit('c1', { dead: true }));          // a given cycle without the lists keeps them too
  assert.deepEqual({ protests: bare.cycles[0].protests, thrownOut: bare.cycles[0].thrownOut }, kept);
  // An inserted cycle starts with neither; delete still removes a cycle with everything on it.
  const inserted = run(match, { type: 'insertCycle', beforeCycleId: 'c1' });
  assert.deepEqual([inserted.cycles[0].protests, inserted.cycles[0].thrownOut], [[], []]);
  assert.deepEqual(run(match, { type: 'deleteCycle', cycleId: 'c1' }).cycles.map(c => c.id), ['c2']);
});

test('End match, Time called and End quarter keep an open cycle that has a protest or a thrown-out record', () => {
  // A blank open cycle left by a throw-out is not dropped: the ended marker goes after it.
  const thrown = run(game('ukqb', ['A1 ten', 'all']), throwOut('c1', 'tossup'));
  assert.equal(derive(thrown).open.cycleId, 'c1');
  const ended = run(thrown, 'end');
  assert.deepEqual(ended.cycles.map(c => c.id), ['c1']);
  assert.deepEqual(ended.markers, [{ type: 'ended', afterCycleId: 'c1' }]);
  assert.equal(ended.cycles[0].thrownOut.length, 1);
  // A blank open cycle with only a protest is kept as well (the editor can leave the last cycle blank).
  const plain = game('ukqb', ['A1 ten', 'all']);
  const blank = run(plain, edit('c1', {}), protest('c1', tossupProtest(0)));
  assert.equal(derive(blank).open.cycleId, 'c1');
  assert.deepEqual(run(blank, 'end').cycles.map(c => c.id), ['c1']);
  // The same blank cycle with nothing on record is still dropped, as before.
  assert.deepEqual(run(plain, edit('c1', {}), 'end').cycles.map(c => c.id), []);
  // Time called under a rule that stops at once: UC.
  const uc = run(game('uc', ['A1 ten', 'all']), throwOut('c1', 'tossup'), 'time');
  assert.deepEqual(uc.cycles.map(c => c.id), ['c1']);
  assert.deepEqual(uc.markers, [{ type: 'timeCalled', afterCycleId: 'c1' }]);
  assert.equal(uc.cycles[0].thrownOut.length, 1);
  assert.deepEqual(run(game('uc', ['A1 ten', 'all']), edit('c1', {}), 'time').cycles.map(c => c.id), []);
  // End quarter (trivia).
  const quarter = run(game('consensus', ['A1 ten']), throwOut('c1', 'tossup'), protest('c1', tossupProtest(0)), 'quarter');
  assert.deepEqual(quarter.cycles.map(c => c.id), ['c1']);
  assert.deepEqual(quarter.markers, [{ type: 'quarter', afterCycleId: 'c1' }]);
});

// ---- Ruling 11: times after a throw-out -----------------------------------------------------

test('a reopened cycle keeps its times, and the replacement closing it takes the later close', () => {
  let match = runAt(game('ukqb'), 1000, 'dead');               // Q1 opens and closes at 1000
  assert.deepEqual([match.cycles[0].openedAt, match.cycles[0].closedAt], [1000, 1000]);
  match = runAt(match, 2000, throwOut('c1', 'tossup'));
  assert.deepEqual([match.cycles[0].openedAt, match.cycles[0].closedAt], [1000, 1000]);   // stay, untimed
  assert.equal(derive(match).open.cycleId, 'c1');              // it is open again
  match = runAt(match, 3000, 'dead');
  assert.deepEqual([match.cycles[0].openedAt, match.cycles[0].closedAt], [1000, 3000]);
  // The same for a bonus: closed at 2000, thrown out at 3000, the replacement closes at 4000.
  let bonus = runAt(game('ukqb'), 1000, 'A1 ten');
  bonus = runAt(bonus, 2000, 'all');
  assert.deepEqual([bonus.cycles[0].openedAt, bonus.cycles[0].closedAt], [1000, 2000]);
  bonus = runAt(bonus, 3000, throwOut('c1', 'bonus', { badPart: 2 }));
  assert.deepEqual([bonus.cycles[0].openedAt, bonus.cycles[0].closedAt], [1000, 2000]);
  bonus = runAt(bonus, 4000, 'all');
  assert.deepEqual([bonus.cycles[0].openedAt, bonus.cycles[0].closedAt], [1000, 4000]);
});

// ---- Ruling 12: line-up ids -----------------------------------------------------------------

test("a protest names a line-up id, and a kept buzz stays credited to whoever sat in that seat in that cycle", () => {
  const match = game('ukqb', ['A1 ten', 'all']);
  assert.equal(run(match, protest('c1', { team: 0, player: 'b0', part: 'tossup', points: 10 })).cycles[0].protests[0].player, 'b0');
  assert.equal(run(match, protest('c1', { team: 0, player: 's3', part: 'tossup', points: 10 })).cycles[0].protests[0].player, 's3');
  for (const player of [0, 3, 'Jones', 'A4', 'b1', 's4']) {
    assert.equal(codeOf(() => run(match, protest('c1', { team: 0, player, part: 'tossup', points: 10 }))), 'bad-protest', String(player));
  }
  // Q1: Team A's seat 4 (A4, id s3) negs, B negs: closed. Jones (b0) takes seat 4. Q2: Jones negs and A's neg is kept.
  let lineup = game('ukqb', ['A4 neg', 'B1 neg', { type: 'sub', team: 0, seat: 3, player: 'b0', confirmed: true }, 'A4 neg']);
  lineup = run(lineup, throwOut('c2', 'tossup', { keepTeam: 0 }));
  let d = derive(lineup);
  assert.deepEqual([row(d, 0, 'b0').negs, row(d, 0, 's3').negs], [1, 1]);
  assert.equal(d.lastEvent, 'Q2: Jones, neg');
  // Throwing out Q1's tossup, keeping team A, leaves the neg with the player who sat in seat 4 in Q1.
  lineup = run(lineup, throwOut('c1', 'tossup', { keepTeam: 0 }));
  d = derive(lineup);
  assert.deepEqual([row(d, 0, 'b0').negs, row(d, 0, 's3').negs], [1, 1]);
  assert.deepEqual(derive(lineup).scores, [-10, 0]);
});

// ---- Ruling 13: storage defaults ------------------------------------------------------------

test('a cycle read from an old record gets empty protests and thrownOut; what is there is left alone', () => {
  const old = JSON.parse(JSON.stringify(game('ukqb', ['A1 ten', 'all', 'dead'])));
  for (const cycle of old.cycles) { delete cycle.protests; delete cycle.thrownOut; }
  assert.equal(old.cycles[0].protests, undefined);
  const read = parseBackup(JSON.stringify(old)).match;
  assert.ok(read.cycles.every(c => Array.isArray(c.protests) && c.protests.length === 0 && Array.isArray(c.thrownOut) && c.thrownOut.length === 0));
  assert.deepEqual(derive(read).scores, [40, 0]);
  // Not a list reads as empty; a list that is there is kept.
  const odd = JSON.parse(JSON.stringify(game('ukqb', ['A1 ten', 'all', 'dead', protest('c1', tossupProtest(1)), throwOut('c1', 'bonus')])));
  odd.cycles[1].protests = 'none';
  odd.cycles[1].thrownOut = null;
  const kept = parseBackup(JSON.stringify(odd)).match;
  assert.equal(kept.cycles[0].protests.length, 1);
  assert.equal(kept.cycles[0].thrownOut.length, 1);
  assert.deepEqual([kept.cycles[1].protests, kept.cycles[1].thrownOut], [[], []]);
  // The saved-match path fills them in too.
  const store = new Map();
  const memory = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key) };
  memory.setItem(matchKey(old.id), JSON.stringify(old));
  assert.deepEqual(loadMatch(old.id, memory).cycles.map(c => [c.protests, c.thrownOut]), [[[], []], [[], []]]);
  // And a record that never went through the reader still derives, and takes a protest and a throw-out.
  const bare = structuredClone(game('ukqb', ['A1 ten', 'all', 'dead']));
  for (const cycle of bare.cycles) { delete cycle.protests; delete cycle.thrownOut; }
  assert.deepEqual(derive(bare).cycles.map(c => [c.flags, c.replacementBounds]), [[[], null], [[], null]]);
  const made = run(bare, protest('c1', tossupProtest(0)), throwOut('c2', 'tossup'));
  assert.equal(made.cycles[0].protests.length, 1);
  assert.equal(made.cycles[1].thrownOut.length, 1);
  // The frozen 1.0.4 records read with both lists empty and score as before.
  const records = JSON.parse(readFileSync(new URL('./fixtures/match-1.0.4.json', import.meta.url), 'utf8'));
  const expected = JSON.parse(readFileSync(new URL('./fixtures/match-1.0.4.expected.json', import.meta.url), 'utf8'));
  records.forEach((record, i) => {
    const opened = parseBackup(JSON.stringify(record)).match;
    assert.ok(opened.cycles.every(c => c.protests.length === 0 && c.thrownOut.length === 0));
    const d = derive(opened);
    assert.deepEqual(d.scores, expected[i].scores);
    assert.ok(d.cycles.every(c => c.replacementBounds === null && !c.flags.includes('replacement-missing')));
  });
});

// ---- Ruling 14: protestText, the edges ------------------------------------------------------

test('protestText: the lines that come and go, the statuses and the cycle that has no bonus number', () => {
  const lines = (match, cycleId, index) => protestText(match, derive(match), cycleId, index).split('\n');
  let match = game('ukqb', ['A1 ten', 'all', 'B1 neg', 'A2 neg'], { details: { competition: '  ', round: 'Round 2' } });
  // A tossup protest, and the first line from the round alone.
  match = run(match, protest('c1', { team: 0, player: null, part: 'tossup', points: 10, text: '   ' }));
  assert.deepEqual(lines(match, 'c1', 0), ['Round 2', 'Team A v Team B', 'Q1 tossup', 'Protest by Team A', 'Points at stake: 10', 'Status: Open', 'Score after Q1: Team A 40, Team B 0']);
  // Neither competition nor round: no first line. A competition alone is the first line.
  const noDetails = { ...match, details: { ...match.details, competition: '', round: '' } };
  assert.deepEqual(lines(noDetails, 'c1', 0).slice(0, 2), ['Team A v Team B', 'Q1 tossup']);
  const compOnly = { ...match, details: { ...match.details, competition: 'The Open', round: '' } };
  assert.equal(lines(compOnly, 'c1', 0)[0], 'The Open');
  // Each status in words. A running score can go below zero.
  for (const [status, word] of [['upheld', 'Upheld'], ['denied', 'Denied'], ['withdrawn', 'Withdrawn'], ['open', 'Open']]) {
    assert.equal(STATUS_WORDS[status], word);
    assert.equal(lines(run(match, setStatus('c1', 0, status)), 'c1', 0).at(-2), `Status: ${word}`);
  }
  assert.deepEqual(STATUS_WORDS, { open: 'Open', upheld: 'Upheld', denied: 'Denied', withdrawn: 'Withdrawn' });
  // Q2 is a neg for B (-5) then a neg for A (a second neg costs nothing): 40 to A, -5 to B. A protest on a part of a cycle with no bonus.
  match = run(match, protest('c2', { team: 1, player: null, part: 2, points: 10, text: 'No bonus was read' }));
  assert.deepEqual(lines(match, 'c2', 0), ['Round 2', 'Team A v Team B', 'Q2 bonus, part 2', 'Protest by Team B', 'Explanation: No bonus was read', 'Points at stake: 10', 'Status: Open', 'Score after Q2: Team A 40, Team B −5']);
  // An unnamed team falls back to Team A / Team B; a player with no name adds nothing; text keeps its inner spacing.
  const unnamed = run(game('ukqb', ['B1 ten', 'all'], { teams: [{ name: ' ', seats: ['A1', 'A2', 'A3', 'A4'], captain: null }, { name: "O'Brien's", seats: ['B1', 'B2', 'B3', 'B4'], captain: null }] }),
    protest('c1', { team: 1, player: 's1', part: 'tossup', points: 10, text: 'a,  b' }));
  assert.deepEqual(lines(unnamed, 'c1', 0), ["Team A v O'Brien's", 'Q1 tossup', "Protest by O'Brien's (B2)", 'Explanation: a,  b', 'Points at stake: 10', 'Status: Open', "Score after Q1: Team A 0, O'Brien's 40"]);
  const cleared = structuredClone(unnamed);
  cleared.teams[1].seats[1] = '';                              // the name is cleared after the protest was made
  assert.equal(lines(cleared, 'c1', 0)[2], "Protest by O'Brien's");
  // Nothing to say for a protest or a cycle that is not there.
  assert.equal(protestText(match, derive(match), 'c9', 0), '');
  assert.equal(protestText(match, derive(match), 'c1', 7), '');
});

// ---- what the protest screens read -----------------------------------------------------------

test('the four statuses and their words are exported for the screens', () => {
  assert.deepEqual(PROTEST_STATUSES, ['open', 'upheld', 'denied', 'withdrawn']);
  assert.deepEqual(PROTEST_STATUSES.map(status => STATUS_WORDS[status]), ['Open', 'Upheld', 'Denied', 'Withdrawn']);
});

// ---- Shared edges ---------------------------------------------------------------------------

test('each new action is one version, leaves the match passed in alone and is refused for an unknown cycle', () => {
  const match = game('ukqb', ['A1 ten', 'all']);
  const snapshot = structuredClone(match);
  const actions = [protest('c1', tossupProtest(0)), throwOut('c1', 'bonus'), throwOut('c1', 'tossup')];
  for (const action of actions) {
    const next = applyAction(match, action, 9000);
    assert.equal(next.rev, match.rev + 1);
    assert.equal(next.changedAt, 9000);
  }
  assert.deepEqual(match, snapshot);
  for (const type of ['protest', 'protestStatus', 'throwOut']) {
    assert.equal(codeOf(() => applyAction(match, { type, cycleId: 'c9' }, 9000)), 'no-such-cycle', type);
  }
  // A throw-out and a protest carry through a save and a read unchanged.
  const thrown = run(match, protest('c1', tossupProtest(1, { text: 'q' })), throwOut('c1', 'tossup', { note: 'n' }));
  assert.deepEqual(parseBackup(JSON.stringify(thrown)).match, thrown);
});
