// Standings and the afternoon brackets. The known answer is Teapot Trophy 8's
// morning, played through Skor's engine and written by its QBJ export (teapot-morning.mjs), with the standings worked by
// hand for each rule. The rest are made-up game
// files for each rule of the step: YellowFruit 4.0.18's sums, ties, choices, swaps, missing and extra games.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  standings, standingsText, ruleLines, afternoonGrid, gamesText, goesText, ppbText, p20Text, recordText, ordinal, YF_DIFFERS, CARRY_OVER,
} from '../docs/standings.js';
import { readGame, readTournament, gameStats } from '../docs/td-check.js';
import { readScheduleTable } from '../docs/schedule.js';
import { afternoonPayload } from '../docs/schedule-link.js';
import { scorerBase, missingQuestion } from '../docs/td-standings.js';
import { scheduleFileName, withSchedule, readTournamentFile, pickGame } from '../docs/schedule.js';
import { overtimeIncludesBonuses } from '../docs/standings.js';
import { loadTdRule, saveTdRule } from '../docs/storage.js';
import { TOURNAMENT, TABLE, POOL_A, POOL_B, playMorning } from './teapot-morning.mjs';

const text = value => (Array.isArray(value.line) ? value.line : [value.line]).map(part => (typeof part === 'string' ? part : part.b)).join('');
const TEAPOT_TEAMS = readTournament(JSON.stringify(TOURNAMENT)).teams;
const SCHEDULE = readScheduleTable(TABLE, TEAPOT_TEAMS).schedule;
const MORNING = playMorning().map(g => readGame(`Round ${g.round}/${g.name}`, `${JSON.stringify(g.qbj, null, 2)}\n`).game);
const [K, P, O, Z] = POOL_A;
const [KB, T, N, AB] = POOL_B;
const order = (result, pool) => result.pools.find(p => p.key === pool).rows.map(row => row.team);
const slots = result => Object.fromEntries([...result.placement].sort());

// ---- The known answer: Teapot Trophy 8 ----

test('Teapot Trophy 8: the schedule reads as 2 pools of 4 and a Top and Bottom bracket', () => {
  assert.deepEqual(SCHEDULE.pools.map(p => [p.key, p.teams]), [['A', POOL_A], ['B', POOL_B]]);
  assert.deepEqual(SCHEDULE.brackets.map(b => [b.name, b.slots]), [['Top', ['A1', 'A2', 'B1', 'B2']], ['Bottom', ['A3', 'A4', 'B3', 'B4']]]);
  assert.equal(MORNING.length, 11);
});

test('Teapot Trophy 8, points per bonus (the default): records, figures and places as worked by hand', () => {
  const result = standings(SCHEDULE, MORNING);
  assert.equal(result.rule, 'ppb');
  const rowsA = result.pools[0].rows.map(r => [r.place, r.team, r.record, gamesText(r), ppbText(r.ppb), p20Text(r.pptuh)]);
  assert.deepEqual(rowsA, [
    [1, P, '2-1', '3', '15.00', '201.7'],
    [2, K, '2-1', '3', '10.00', '223.3'],
    [3, O, '1-2', '3', '7.04', '151.7'],
    [4, Z, '1-2', '3', '5.56', '140.0'],
  ]);
  const rowsB = result.pools[1].rows.map(r => [r.place, r.team, r.record, gamesText(r), ppbText(r.ppb), p20Text(r.pptuh)]);
  assert.deepEqual(rowsB, [
    [1, KB, '3-0', '3', '11.21', '236.7'],
    [2, T, '1-1', '2 of 3', '15.00', '200.0'],
    [3, N, '1-1', '2 of 3', '7.83', '212.5'],
    [4, AB, '0-3', '3', '5.00', '106.7'],
  ]);
  assert.deepEqual(slots(result), { A1: P, A2: K, A3: O, A4: Z, B1: KB, B2: T, B3: N, B4: AB });
  assert.deepEqual(result.missing.map(text), ['Round 3, Room 4: Thistle 🦔 v النخبة, no game file yet']);
  assert.deepEqual(result.ties.map(text), [
    'Thistle 🦔 and النخبة are both 1-1. Points per bonus sends Thistle 🦔 (15.00) to the Top bracket over النخبة (7.83). If there is time, a tiebreaker game settles it.',
  ]);
  assert.deepEqual(result.choices, []);
  assert.equal(result.complete, true);
  assert.deepEqual(ruleLines('ppb'), ['Ranked by record, then points per bonus.', YF_DIFFERS]);
});

test("Teapot Trophy 8, points per 20 tossups (YellowFruit's order): Kelpie A and النخبة go up instead", () => {
  const result = standings(SCHEDULE, MORNING, { rule: 'p20' });
  assert.deepEqual(order(result, 'A'), [K, P, O, Z]);
  assert.deepEqual(order(result, 'B'), [KB, N, T, AB]);
  assert.deepEqual(slots(result), { A1: K, A2: P, A3: O, A4: Z, B1: KB, B2: N, B3: T, B4: AB });
  assert.deepEqual(result.ties.map(text), [
    'النخبة and Thistle 🦔 are both 1-1. Points per 20 tossups sends النخبة (212.5) to the Top bracket over Thistle 🦔 (200.0). If there is time, a tiebreaker game settles it.',
  ]);
  assert.deepEqual(ruleLines('p20'), ['Ranked by record, then points per 20 tossups, as YellowFruit orders a pool.']);
});

test('Teapot Trophy 8, head-to-head: Kelpie A beat Puffin and Zoë beat O\'Brien; Thistle and النخبة never played, so PPB decides', () => {
  const result = standings(SCHEDULE, MORNING, { rule: 'h2h' });
  assert.deepEqual(order(result, 'A'), [K, P, Z, O]);
  assert.deepEqual(order(result, 'B'), [KB, T, N, AB]);
  assert.deepEqual(slots(result), { A1: K, A2: P, A3: Z, A4: O, B1: KB, B2: T, B3: N, B4: AB });
  assert.deepEqual(result.ties.map(text), [
    'Thistle 🦔 and النخبة are both 1-1. Points per bonus (not all of them have played each other, so head-to-head cannot decide) sends Thistle 🦔 (15.00) to the Top bracket over النخبة (7.83). If there is time, a tiebreaker game settles it.',
  ]);
});

test('Teapot Trophy 8: the afternoon is filled from the places, and the link can be made from it', () => {
  const result = standings(SCHEDULE, MORNING);
  const grid = afternoonGrid(result);
  assert.deepEqual(grid[0], { round: 4, games: [
    { room: 'Room 1', text: `${P} (A1) v ${T} (B2)` }, { room: 'Room 2', text: `${KB} (B1) v ${K} (A2)` },
    { room: 'Room 3', text: `${O} (A3) v ${AB} (B4)` }, { room: 'Room 4', text: `${N} (B3) v ${Z} (A4)` },
  ] });
  const made = afternoonPayload(result.filled, 'Teapot Trophy 8', '2026-12-05T12:52:00.000Z');
  assert.equal(made.ok, true);
  assert.deepEqual(made.payload.rounds.map(r => r.r), [4, 5, 6]);
  assert.equal(made.payload.rounds.flatMap(r => r.g).length, 12);
  // The morning rounds are untouched.
  assert.deepEqual(result.filled.rounds.slice(0, 3), SCHEDULE.rounds.slice(0, 3));
});

test('Teapot Trophy 8: Copy standings is plain text with the rule, both pools, the tie, the missing game and the brackets', () => {
  const copied = standingsText(standings(SCHEDULE, MORNING), 'Teapot Trophy 8');
  assert.match(copied, /^Teapot Trophy 8: standings after the morning\nRanked by record, then points per bonus\./);
  assert.match(copied, /\n1\. Puffin {2}2-1 {2}PPB 15\.00 {2}Pts\/20 201\.7 {2}A1, Top\n/);
  assert.match(copied, /\n2\. Thistle 🦔 {2}1-1 \(2 of 3 games\) {2}PPB 15\.00 {2}Pts\/20 200\.0 {2}B2, Top\n/);
  assert.match(copied, /Morning games not counted: 1\.\n- Round 3, Room 4: Thistle 🦔 v النخبة, no game file yet/);
  assert.match(copied, /\nTop \(A1, A2, B1, B2\): A1 Puffin, A2 Kelpie A, B1 Kelpie B, B2 Thistle 🦔\n/);
  assert.ok(copied.includes(CARRY_OVER));
});

// ---- YellowFruit's sums on made-up files ----

// A game file: each side [name, { p, t, n, bonus, bounce, points, ot, otPoints, forfeit }], 20 tossups unless `read`.
function file(path, round, left, right, { read = 20, ot = 0 } = {}) {
  const side = ([name, s = {}]) => ({
    team: { name },
    ...(s.points !== undefined ? { points: s.points } : {}),
    bonus_points: s.bonus ?? 0,
    ...(s.bounce !== undefined ? { bonus_bounceback_points: s.bounce } : {}),
    ...(s.forfeit ? { forfeit_loss: true } : {}),
    match_players: [{ player: { name: `${name} 1` }, tossups_heard: read, answer_counts: [
      { answer_type: { value: 15 }, number: s.p ?? 0 }, { answer_type: { value: 10 }, number: s.t ?? 0 }, { answer_type: { value: -5 }, number: s.n ?? 0 },
    ] }],
    ...(s.ot ? { YfData: { overTimeBuzzes: [{ answer_type: { value: 10 }, number: s.ot }] } } : {}),
  });
  const qbj = { tossups_read: read, ...(ot ? { overtime_tossups_read: ot } : {}), match_teams: [side(left), side(right)], ...(round === null ? {} : { _round: round }) };
  return readGame(path, JSON.stringify(qbj)).game;
}

test("gameStats: YellowFruit's points, bonus points and bonuses heard, the file's own points first, and overtime apart", () => {
  const plain = gameStats({ tossups_read: 21, overtime_tossups_read: 1, match_teams: [
    { bonus_points: 60, bonus_bounceback_points: 10, match_players: [{ answer_counts: [{ answer_type: { value: 15 }, number: 2 }, { answer_type: { value: 10 }, number: 3 }, { answer_type: { value: -5 }, number: 1 }] }],
      YfData: { overTimeBuzzes: [{ answer_type: { value: 10 }, number: 1 }] } },
    { points: 100, bonus_points: 999, match_players: [{ answer_counts: [{ answer_type: { value: 10 }, number: 4 }] }], forfeit_loss: true },
  ] });
  assert.deepEqual(plain, { tossupsRead: 21, overtimeRead: 1, sides: [
    { points: 125, tossupPoints: 55, bonusPoints: 60, bonusesHeard: 5, overtimePoints: 10, overtimeHeard: 1, forfeit: false },
    { points: 100, tossupPoints: 40, bonusPoints: 60, bonusesHeard: 4, overtimePoints: 0, overtimeHeard: 0, forfeit: true },
  ] });
  // Nonsense counts as 0, as YellowFruit's `|| 0` does.
  assert.deepEqual(gameStats({ match_teams: [{ bonus_points: 'x', match_players: [{ answer_counts: [{ answer_type: { value: '10' }, number: 3 }] }] }, {}] }).sides[0],
    { points: 0, tossupPoints: 0, bonusPoints: 0, bonusesHeard: 0, overtimePoints: 0, overtimeHeard: 0, forfeit: false });
});

// Two pools of three, A1 and B1 up to the Final, A2 and B2 to the Plate; A3 and B3 have no afternoon game.
const SMALL = readScheduleTable([
  'Round\tRoom\tTeam\tTeam\tBracket',
  '1\t1\tAnna\tBea', '1\t2\tDan\tEve',
  '2\t1\tAnna\tCara', '2\t2\tDan\tFinn',
  '3\t1\tBea\tCara', '3\t2\tEve\tFinn',
  '4\t1\tA1\tB1\tFinal', '4\t2\tA2\tB2\tPlate',
].join('\n')).schedule;

test('a tie is half a win; a forfeit counts in the record and adds nothing else; overtime is left out of PPB and points per 20', () => {
  const games = [
    file('r1.qbj', 1, ['Anna', { t: 10, bonus: 100 }], ['Bea', { t: 10, bonus: 100 }]),                                // a tie
    file('r2.qbj', 2, ['Anna', { t: 9, bonus: 90, ot: 1 }], ['Cara', { t: 9, bonus: 60 }], { read: 21, ot: 1 }),        // won in overtime
    file('r3.qbj', 3, ['Bea', { forfeit: true }], ['Cara', { t: 0 }]),
    file('r1b.qbj', 1, ['Dan', { t: 1 }], ['Eve', { t: 2 }]), file('r2b.qbj', 2, ['Dan', { t: 1 }], ['Finn', { t: 2 }]), file('r3b.qbj', 3, ['Eve', { t: 1 }], ['Finn', { t: 2 }]),
  ];
  const result = standings(SMALL, games);
  const a = result.pools[0].rows;
  assert.deepEqual(a.map(r => [r.team, recordText(r)]), [['Anna', '1-0-1'], ['Cara', '1-1'], ['Bea', '0-1-1']]);
  const anna = a[0];
  // Anna: 190 + 190 points in 41 tossups, 1 of them overtime with 10 points: (380 - 10) / 40 x 20 = 185.0; PPB 190 / (19 - 1) = 10.56.
  assert.equal(p20Text(anna.pptuh), '185.0');
  assert.equal(ppbText(anna.ppb), '10.56');
  // Cara: the forfeit win adds no tossups and no points (YellowFruit reads a forfeit's tossups as none).
  assert.equal(p20Text(a[1].pptuh), (150 / 20 * 20).toFixed(1));
  // A file that gives no tossups read counts the regulation 20 (or the tournament file's own count).
  const noRead = gameStats({ match_teams: [{}, {}] });
  assert.equal(noRead.tossupsRead, null);
  const bare = { ...file('r1.qbj', 1, ['Anna', { t: 10, bonus: 100 }], ['Bea', { t: 1 }]) };
  bare.stats = { ...bare.stats, tossupsRead: null };
  assert.equal(p20Text(standings(SMALL, [bare]).pools[0].rows[0].pptuh), '200.0');
  assert.equal(p20Text(standings(SMALL, [bare], { regulationTossups: 24 }).pools[0].rows[0].pptuh), (200 / 24 * 20).toFixed(1));
  // The tournament's own rule can count overtime in: then 380 / 41.
  const withOt = standings(SMALL, games, { overtimeIncludesBonuses: true }).pools[0].rows[0];
  assert.equal(p20Text(withOt.pptuh), (380 / 41 * 20).toFixed(1));
  assert.equal(ppbText(withOt.ppb), (190 / 19).toFixed(2));
});

test('a team with no games yet goes last and shows dashes', () => {
  const result = standings(SMALL, [file('r1.qbj', 1, ['Anna', { t: 5 }], ['Bea', { t: 1 }])]);
  const rows = result.pools[0].rows;
  assert.deepEqual(rows.map(r => r.team), ['Anna', 'Bea', 'Cara']);
  assert.equal(gamesText(rows[2]), '0 of 2');
  assert.equal(ppbText(rows[2].ppb), '–');
  assert.equal(p20Text(rows[2].pptuh), '–');
});

// Pool A of three where everyone is 1-1 (a cycle), so the lines between A1 (Final), A2 (Plate) and A3 (no afternoon game) run
// through it. Pool B (Dan, Eve, Finn) has no files.
const CYCLE = [
  file('r1.qbj', 1, ['Anna', { t: 8, bonus: 120 }], ['Bea', { t: 7, bonus: 70 }]),     // Anna wins 200-140
  file('r2.qbj', 2, ['Anna', { t: 6, bonus: 60 }], ['Cara', { t: 8, bonus: 130 }]),    // Cara wins 210-120
  file('r3.qbj', 3, ['Bea', { t: 9, bonus: 135 }], ['Cara', { t: 6, bonus: 60 }]),     // Bea wins 225-120
];
const poolA = result => result.ties.filter(tie => tie.pool === 'Pool A').map(text);

test('a three-way tie across two lines is put in order by the rule, named in one sentence', () => {
  // PPB: Cara 190 / 14 = 13.57, Anna 180 / 14 = 12.86, Bea 205 / 16 = 12.81. Points per 20: Bea 365 / 40 = 182.5, Cara 165.0, Anna 160.0.
  assert.deepEqual(poolA(standings(SMALL, CYCLE)), ['Cara, Anna and Bea are all 1-1. Points per bonus puts them in this order: Cara (13.57) to the Final bracket; Anna (12.86) to the Plate bracket; Bea (12.81) to no afternoon game. If there is time, a tiebreaker game settles it.']);
  assert.deepEqual(poolA(standings(SMALL, CYCLE, { rule: 'p20' })), ['Bea, Cara and Anna are all 1-1. Points per 20 tossups puts them in this order: Bea (182.5) to the Final bracket; Cara (165.0) to the Plate bracket; Anna (160.0) to no afternoon game. If there is time, a tiebreaker game settles it.']);
  // Head-to-head: each is 1-1 against the others, so points per bonus decides, and the sentence says both.
  assert.deepEqual(poolA(standings(SMALL, CYCLE, { rule: 'h2h' })), ['Cara, Anna and Bea are all 1-1. Head-to-head, then points per bonus, puts them in this order: Cara (1-1 between them, 13.57 PPB) to the Final bracket; Anna (1-1 between them, 12.86 PPB) to the Plate bracket; Bea (1-1 between them, 12.81 PPB) to no afternoon game. If there is time, a tiebreaker game settles it.']);
  // Pool B has no files: its teams cannot be placed, and the page says so.
  const b = standings(SMALL, CYCLE).ties.filter(tie => tie.pool === 'Pool B').map(text);
  assert.deepEqual(b, ['Dan, Eve and Finn have no game files yet, so their places cannot be worked out: read their files, or choose the order below.']);
});

test('teams level on the record and the tie figure are not placed until the TD chooses, and then are "placed by the TD"', () => {
  const level = [
    file('r1.qbj', 1, ['Anna', { t: 8, bonus: 120 }], ['Bea', { t: 8, bonus: 60 }]),     // Anna 200-140
    file('r2.qbj', 2, ['Anna', { t: 8, bonus: 60 }], ['Cara', { t: 8, bonus: 120 }]),    // Cara 200-140
    file('r3.qbj', 3, ['Bea', { t: 8, bonus: 120 }], ['Cara', { t: 8, bonus: 60 }]),     // Bea 200-140
  ];
  const result = standings(SMALL, level);
  // All three 1-1 on 16 bonuses heard and 180 bonus points: 11.25 PPB each, 340 points in 40 tossups each.
  assert.deepEqual(result.pools[0].rows.map(r => r.pending), [true, true, true]);
  assert.equal(result.placement.get('A1'), null);
  assert.equal(result.placement.get('A2'), null);
  assert.equal(result.complete, false);
  assert.deepEqual(poolA(result), ['Anna, Bea and Cara are all 1-1, and level on points per bonus too (11.25): choose which goes up. If there is time, a tiebreaker game settles it.']);
  assert.equal(result.choices.length, 2);   // and pool B, with no files
  const [choice] = result.choices;
  assert.equal(choice.key, 'A|anna|bea|cara');
  assert.deepEqual(choice.teams, ['Anna', 'Bea', 'Cara']);
  assert.deepEqual(choice.places, [{ place: 1, slot: 'A1', bracket: 'Final' }, { place: 2, slot: 'A2', bracket: 'Plate' }, { place: 3, slot: null, bracket: null }]);
  assert.equal(afternoonPayload(result.filled, 'x', '2026-12-05T12:00:00Z').ok, false);
  assert.equal(goesText(result.pools[0].rows[0]), 'not placed yet: choose above');

  // The TD's order: Cara, Anna (Bea is the one left).
  const chosen = standings(SMALL, level, { choices: { [choice.key]: ['Cara', 'Anna'] } });
  assert.deepEqual(chosen.pools[0].rows.map(r => [r.team, r.byTd]), [['Cara', true], ['Anna', true], ['Bea', true]]);
  assert.equal(chosen.placement.get('A1'), 'Cara');
  assert.equal(chosen.placement.get('A2'), 'Anna');
  assert.deepEqual(chosen.choices[0].given, ['Cara', 'Anna', 'Bea']);
  assert.match(text(chosen.ties[0]), /so the TD chose: Cara to the Final bracket; Anna to the Plate bracket; Bea to no afternoon game\./);
  assert.equal(goesText(chosen.pools[0].rows[0]), 'A1, Final, placed by the TD');

  // A half choice, or a name not in the group, leaves them unplaced.
  for (const bad of [['Cara'], ['Cara', 'Cara'], ['Cara', 'Dan']]) assert.equal(standings(SMALL, level, { choices: { [choice.key]: bad } }).placement.get('A1'), null);
  // A team waiting for the choice is never swapped, and the copied text does not say "above".
  const waiting = standings(SMALL, level, { swaps: [['Anna', 'Dan']] });
  assert.equal(waiting.swapped.size, 0);
  assert.equal(waiting.placement.get('A1'), null);
  assert.match(standingsText(result, ''), /not placed yet: the TD has to choose/);
  assert.doesNotMatch(standingsText(result, ''), /above/);
});

test('teams level on both but with no afternoon place between them need no choice', () => {
  // Pool of three where Bea and Cara are both 0-1 and level, at places 2 and 3, but only A1 has an afternoon game.
  const one = readScheduleTable(['1\t1\tAnna\tBea', '2\t1\tAnna\tCara', '3\t1\tA1\tDan'].join('\n')).schedule;
  const result = standings(one, [
    file('r1.qbj', 1, ['Anna', { t: 12 }], ['Bea', { t: 5, bonus: 50 }]),
    file('r2.qbj', 2, ['Anna', { t: 12 }], ['Cara', { t: 5, bonus: 50 }]),
  ]);
  assert.deepEqual(result.choices, []);
  assert.equal(result.placement.get('A1'), 'Anna');
});

test('a swap exchanges two teams\' afternoon places; both are "placed by the TD"', () => {
  const result = standings(SCHEDULE, MORNING, { swaps: [[T, N]] });
  assert.equal(result.placement.get('B2'), N);
  assert.equal(result.placement.get('B3'), T);
  const b = result.pools[1].rows;
  assert.deepEqual(b.map(r => [r.team, r.byTd]), [[KB, false], [T, true], [N, true], [AB, false]]);
  assert.equal(goesText(b[1]), 'B3, Bottom, placed by the TD');
  assert.equal(afternoonGrid(result)[0].games[0].text, `${P} (A1) v ${N} (B2)`);
  assert.match(standingsText(result, ''), /B3, Bottom, placed by the TD/);
  // Swapped back, or a swap naming nobody placed, changes nothing.
  assert.deepEqual(slots(standings(SCHEDULE, MORNING, { swaps: [[T, N], [N, T]] })), slots(standings(SCHEDULE, MORNING)));
  assert.deepEqual(slots(standings(SCHEDULE, MORNING, { swaps: [['Nobody', 'Else'], [T, T]] })), slots(standings(SCHEDULE, MORNING)));
});

// ---- Missing, extra and unreadable games ----

test('the same file twice counts once; two different files for one game count for neither and are listed', () => {
  const one = file('a/r1.qbj', 1, ['Anna', { t: 5 }], ['Bea', { t: 1 }]);
  const copy = { ...one, path: 'b/r1.qbj' };
  assert.equal(standings(SMALL, [one, copy]).pools[0].rows[0].played, 1);
  const other = file('c/r1.qbj', 1, ['Anna', { t: 1 }], ['Bea', { t: 5 }]);
  const result = standings(SMALL, [one, other]);
  assert.equal(result.pools[0].rows.find(r => r.team === 'Anna').played, 0);
  assert.equal(text(result.missing[0]), 'Round 1, Room 1: Anna v Bea has 2 different game files (a/r1.qbj, c/r1.qbj), so neither is counted. Take out the wrong one.');
});

test('a game filed in the wrong round still fills its scheduled game; a pair the schedule does not hold is counted and listed', () => {
  const late = file('r3.qbj', 3, ['Bea', { t: 5 }], ['Anna', { t: 1 }]);   // scheduled in round 1
  const result = standings(SMALL, [late]);
  assert.equal(result.missing.length, 5);
  assert.equal(result.pools[0].rows.find(r => r.team === 'Bea').played, 1);
  const extra = file('x.qbj', 2, ['Bea', { t: 5 }], ['Dan', { t: 1 }]);
  const withExtra = standings(SMALL, [extra]);
  assert.deepEqual(withExtra.extras.map(text), ['x.qbj: Bea v Dan in round 2 is not a game in the schedule. It is counted.']);
  assert.equal(gamesText(withExtra.pools[0].rows.find(r => r.team === 'Bea')), '1 of 2');
});

test('a name not in the schedule, a team against itself, a game with no round and nowhere to go, and a round past the morning are not counted', () => {
  const result = standings(SMALL, [
    file('stranger.qbj', 1, ['Anne', { t: 5 }], ['Bea', { t: 1 }]),
    file('self.qbj', 1, ['Anna', { t: 5 }], ['ANNA', { t: 1 }]),
    file('later.qbj', 4, ['Anna', { t: 5 }], ['Dan', { t: 1 }]),
    file('far.qbj', 9, ['Anna', { t: 5 }], ['Dan', { t: 1 }]),
  ]);
  assert.deepEqual(result.notCounted.map(text), [
    'stranger.qbj: "Anne" is not one of the schedule\'s teams, so this game is not counted. The report\'s part 3 says which team it probably is.',
    'self.qbj: both teams are Anna, so this game is not counted.',
  ]);
  assert.equal(result.later, 2);   // afternoon rounds (and any later) are not the morning's
  const noRound = standings(SMALL, [file('one.qbj', 1, ['Anna', { t: 5 }], ['Bea', { t: 1 }]), file('none.qbj', null, ['Anna', { t: 1 }], ['Bea', { t: 5 }]), file('n2.qbj', null, ['Bea', { t: 1 }], ['Dan', { t: 5 }])]);
  assert.equal(noRound.pools[0].rows.find(r => r.team === 'Anna').played, 1);
  assert.match(text(noRound.notCounted.at(-1)), /n2\.qbj: Bea v Dan has no round and is not a morning game in the schedule/);
  // Folded names match: "anna" in a file is Anna.
  assert.equal(standings(SMALL, [file('f.qbj', 1, ['  ANNA ', { t: 5 }], ['bea', { t: 1 }])]).pools[0].rows[0].played, 1);
});

test('a slot no pool can fill is listed and leaves the afternoon incomplete', () => {
  const sched = readScheduleTable(['1\t1\tAnna\tBea', '2\t1\tA1\tA3', '2\t2\tC1\tA2'].join('\n')).schedule;
  const result = standings(sched, [file('r1.qbj', 1, ['Anna', { t: 5 }], ['Bea', { t: 1 }])]);
  assert.deepEqual(result.badSlots.map(text), ['A3: Pool A has 2 teams, so it has no 3rd place.', 'C1: there is no pool C, so this place cannot be filled.']);
  assert.equal(result.complete, false);
});

test('words: ordinals, records and the games column', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd']);
  assert.equal(recordText({ w: 3, l: 1, t: 0 }), '3-1');
  assert.equal(recordText({ w: 3, l: 1, t: 1 }), '3-1-1');
  assert.equal(gamesText({ played: 4, scheduled: 5 }), '4 of 5');
});

test('a tie sentence shows enough places to tell two figures apart', () => {
  // Anna and Bea both 1-0 across the Final/Plate line (their game has no file): PPB 1003 / 100 = 10.030 and 3008 / 300 = 10.027,
  // both "10.03" to 2 places.
  const result = standings(SMALL, [
    file('2.qbj', 2, ['Anna', { t: 100, bonus: 1003 }], ['Cara', {}], { read: 200 }),
    file('3.qbj', 3, ['Bea', { t: 300, bonus: 3008 }], ['Cara', {}], { read: 400 }),
  ]);
  assert.deepEqual(poolA(result), ['Anna and Bea are both 1-0. Points per bonus sends Anna (10.030) to the Final bracket over Bea (10.027). If there is time, a tiebreaker game settles it.']);
});

test('the TD page makes a link to the scorer, not to itself, and asks before a link with games missing', () => {
  assert.equal(scorerBase({ origin: 'https://tompopham.github.io', pathname: '/skor/td.html' }), 'https://tompopham.github.io/skor/');
  assert.equal(scorerBase({ origin: 'http://localhost:8000', pathname: '/td.html' }), 'http://localhost:8000/');
  assert.equal(scorerBase({ origin: 'https://skorquiz.com', pathname: '/td.html' }), 'https://skorquiz.com/');
  assert.equal(missingQuestion(1), '1 morning game has no file yet. Make the link anyway?');
  assert.equal(missingQuestion(3), '3 morning games have no file yet. Make the link anyway?');
  assert.equal(missingQuestion(0, 1), '1 morning game has two different files. Make the link anyway?');
  assert.equal(missingQuestion(2, 1), '2 morning games have no file yet, and 1 morning game has two different files. Make the link anyway?');
  assert.equal(scheduleFileName('Teapot Trophy 8', true), 'Teapot Trophy 8 - tournament file with afternoon filled.qbj');
  assert.equal(scheduleFileName('Teapot Trophy 8'), 'Teapot Trophy 8 - tournament file with schedule.qbj');
});

test("the tournament file's own overtime rule is read; the tie rule is kept on the device, and a refusing store does not stop the page", () => {
  const file = rules => JSON.stringify({ version: '2.1.1', objects: [{ type: 'Tournament', name: 'x', ...(rules ? { scoring_rules: rules } : {}) }] });
  assert.equal(overtimeIncludesBonuses(file({ overtime_includes_bonuses: true })), true);
  assert.equal(overtimeIncludesBonuses(file({ overtime_includes_bonuses: false })), false);
  assert.equal(overtimeIncludesBonuses(file(null)), false);
  assert.equal(overtimeIncludesBonuses('not json'), false);
  const kept = new Map();
  const store = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) };
  assert.equal(loadTdRule(store), null);
  assert.equal(saveTdRule('h2h', store), true);
  assert.equal(loadTdRule(store), 'h2h');
  const refusing = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  assert.equal(loadTdRule(refusing), null);
  assert.equal(saveTdRule('p20', refusing), false);
});

test('the tournament file saved with the afternoon filled reads back: slots kept, teams in, the pickers fill, and the standings rebuild the same', () => {
  const result = standings(SCHEDULE, MORNING);
  const saved = readTournamentFile(withSchedule(JSON.stringify(TOURNAMENT), result.filled));
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.schedule.rounds.find(r => r.round === 4).games[1], { room: 'Room 2', sides: [{ team: KB, slot: 'B1' }, { team: K, slot: 'A2' }], bracket: 'Top' });
  assert.deepEqual(pickGame(saved.schedule, '4', 'Room 2'), { round: '4', room: 'Room 2', teams: [KB, K] });
  assert.deepEqual(saved.schedule.brackets, SCHEDULE.brackets);
  // Read on the TD page again, the same files give the same places (a swap made before saving is not carried: it is in the file).
  assert.deepEqual(slots(standings(saved.schedule, MORNING)), slots(result));
});

test("a link round numbered as one of the phone's morning rounds is left out: the morning is kept", async () => {
  const { mergeAfternoon } = await import('../docs/schedule.js');
  const morning = SCHEDULE.rounds[0];
  const merged = mergeAfternoon(SCHEDULE, { rounds: [{ round: 1, games: [{ room: 'Room 1', sides: [{ team: 'X' }, { team: 'Y' }] }] }] });
  assert.deepEqual(merged.rounds[0], morning);
});
