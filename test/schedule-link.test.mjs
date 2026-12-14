// The afternoon link: the afternoon's rounds in a "#s1." link the TD posts in Discord, read
// back on a scorer's phone and put into the kept tournament file. These tests hold the link to its promises: it reads back to
// the very afternoon sent, awkward names and all; a 40-team afternoon stays under 1,900 characters (so the test fails if
// the format grows); a link cut short, damaged, from a newer Skor or holding something else says what to do; and Use this
// schedule keeps the morning and the rosters, fills the afternoon's teams and records when the link was made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  isScheduleLink, afternoonPayload, scheduleLink, afternoonFrom, readScheduleLink, madeAt, afternoonLines, useQuestion, LINK_LIMIT,
  SCHEDULE_DAMAGED, SCHEDULE_NEWER, NOT_A_SCHEDULE, TOO_LONG, NOT_PLACED, NO_AFTERNOON,
} from '../docs/schedule-link.js';
import { isMatchLink, toBase64Url } from '../docs/link.js';
import { readScheduleTable, withSchedule, pickGame, mergeAfternoon } from '../docs/schedule.js';
import { readTournament } from '../docs/td-check.js';
import { readSavedTournament, saveTournamentFile, keepAfternoon } from '../docs/tournament.js';
import { loadTournamentText } from '../docs/storage.js';

const BASE = 'https://tompopham.github.io/skor/';
const MADE = new Date(2026, 10, 22, 13, 52).toISOString();   // 13:52 on the phone's own clock
const LATER = new Date(2026, 10, 22, 13, 58).toISOString();

// Teapot Trophy 8 as in schedule.test.mjs: 2 pools of 4 for 3 rounds, then Top and Bottom brackets of 4 for 3 rounds.
const POOL_A = ['Kelpie A', 'Puffin', "O'Brien Hall", "Zoë's Quiz Club"];
const POOL_B = ['Kelpie B', 'Thistle 🦔', 'النخبة', 'a, b'];
const TEAPOT_TEXT = JSON.stringify({
  version: '2.1.1',
  objects: [{
    type: 'Tournament', name: 'Teapot Trophy 8',
    registrations: [...POOL_A, ...POOL_B].map((name, i) => ({ type: 'Registration', id: `reg_${i}`, name, teams: [{ name, players: [1, 2, 3, 4].map(n => ({ name: `${name} player ${n}` })) }] })),
  }],
});
const TEAMS = readTournament(TEAPOT_TEXT).teams;
const ROBIN = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
const ROWS = [];
ROBIN.forEach((games, r) => {
  games.forEach(([x, y], g) => ROWS.push([r + 1, `Room ${g + 1}`, POOL_A[x], POOL_A[y]]));
  games.forEach(([x, y], g) => ROWS.push([r + 1, `Room ${g + 3}`, POOL_B[x], POOL_B[y]]));
});
[['A1', 'B2', 'B1', 'A2'], ['A1', 'B1', 'A2', 'B2'], ['A1', 'A2', 'B1', 'B2']].forEach(([a, b, c, d], i) => {
  const low = s => s.replace('1', '3').replace('2', '4');
  ROWS.push([i + 4, 'Room 1', a, b, 'Top'], [i + 4, 'Room 2', c, d, 'Top'], [i + 4, 'Room 3', low(a), low(b), 'Bottom'], [i + 4, 'Room 4', low(c), low(d), 'Bottom']);
});
const SCHEDULE = readScheduleTable(ROWS.map(row => row.join('\t')).join('\n'), TEAMS).schedule;

// The brackets as the TD check page fills them: each pool's order as listed (A1 is Kelpie A, B3 is النخبة).
const PLACES = Object.fromEntries([...POOL_A.map((team, i) => [`A${i + 1}`, team]), ...POOL_B.map((team, i) => [`B${i + 1}`, team])]);
const FILLED = {
  ...SCHEDULE,
  rounds: SCHEDULE.rounds.map(round => ({ ...round, games: round.games.map(game => ({ ...game, sides: game.sides.map(s => (s.slot ? { ...s, team: PLACES[s.slot] } : s)) })) })),
};

const memoryStore = () => {
  const map = new Map();
  return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k), keys: () => [...map.keys()] };
};
async function teapotLink() {
  const made = afternoonPayload(FILLED, 'Teapot Trophy 8', MADE);
  assert.equal(made.ok, true);
  const link = await scheduleLink(made.payload, BASE);
  assert.equal(link.ok, true, link.error);
  return link.link;
}

// ---- Making and reading the link ------------------------------------------------------------------------------------------

test('the Teapot afternoon makes a short #s1. link that reads back to the same rounds, awkward names intact', async () => {
  const link = await teapotLink();
  assert.ok(link.startsWith(`${BASE}#s1.`), link);
  assert.ok(link.length < 400, `${link.length} characters`);
  const read = await readScheduleLink(link);
  assert.equal(read.ok, true, read.error);
  assert.equal(read.link, link);
  assert.equal(read.afternoon.name, 'Teapot Trophy 8');
  assert.equal(read.afternoon.made, MADE);
  assert.deepEqual(read.afternoon.rounds.map(round => round.round), [4, 5, 6]);
  assert.deepEqual(read.afternoon.rounds[0].games, [
    { room: 'Room 1', sides: [{ team: 'Kelpie A' }, { team: 'Thistle 🦔' }] },
    { room: 'Room 2', sides: [{ team: 'Kelpie B' }, { team: 'Puffin' }] },
    { room: 'Room 3', sides: [{ team: "O'Brien Hall" }, { team: 'a, b' }] },
    { room: 'Room 4', sides: [{ team: 'النخبة' }, { team: "Zoë's Quiz Club" }] },
  ]);
  assert.equal(read.afternoon.teams.length, 8);
});

test('what the link carries is the compact form: teams and rooms once each, games by their place in those lists', () => {
  const { payload } = afternoonPayload(FILLED, 'Teapot Trophy 8', MADE);
  assert.deepEqual(Object.keys(payload), ['v', 't', 'made', 'teams', 'rooms', 'rounds']);
  assert.equal(payload.v, 1);
  assert.deepEqual(payload.rooms, ['Room 1', 'Room 2', 'Room 3', 'Room 4']);
  assert.deepEqual(payload.rounds[0], { r: 4, g: [[0, 0, 1], [1, 2, 3], [2, 4, 5], [3, 6, 7]] });
  assert.equal(JSON.stringify(payload).includes('player'), false, 'names only: no players');
});

// 40 made-up teams, 5 brackets of 8, each a round robin over 7 rounds: 140 games (7.5's largest afternoon).
const FORTY = ['Glenmorrow', 'Ashbury College', "St Brigid's", 'Kingsmere', 'Fernvale University', 'Hollin Bank', 'Corrieston',
  'Marwick Institute', 'Lady Elspeth Hall', 'Pennant', 'Dunraven', 'Whitlow Polytechnic', 'Saltcote', 'Brackenridge', 'Old Calder',
  'Inverlochy Union', 'Ravensworth', 'Tollgate', 'Ystrad Mawr', 'Achnacarry'].flatMap(name => [`${name} A`, `${name} B`]);
function fortyTeamAfternoon(teams = FORTY) {
  const brackets = Array.from({ length: 5 }, (_, b) => teams.filter((_, i) => i % 5 === b));
  const rounds = [];
  for (let k = 0; k < 7; k += 1) {
    const games = [];
    brackets.forEach((bracket, b) => {
      const list = [bracket[0], ...bracket.slice(1).map((_, i, rest) => rest[(i + k) % rest.length])];   // circle method
      for (let i = 0; i < 4; i += 1) games.push({ room: `Room ${b * 4 + i + 1}`, sides: [{ team: list[i] }, { team: list[7 - i] }] });
    });
    rounds.push({ round: 8 + k, playoff: true, games });
  }
  return { rounds, pools: [], brackets: [] };
}

test('a 40-team afternoon (5 brackets of 8, 7 rounds, 140 games) fits one Discord message: under 1,900 characters', async () => {
  const schedule = fortyTeamAfternoon();
  assert.equal(schedule.rounds.flatMap(round => round.games).length, 140);
  const { payload } = afternoonPayload(schedule, 'Made-up Open 2026', MADE);
  const link = await scheduleLink(payload, BASE);
  assert.equal(link.ok, true, `${link.length} characters`);
  assert.ok(link.link.length < LINK_LIMIT, `${link.link.length} characters`);
  assert.equal(LINK_LIMIT, 1900);
  const read = await readScheduleLink(link.link);
  assert.equal(read.ok, true);
  assert.equal(read.afternoon.rounds.flatMap(round => round.games).length, 140);
});

test('a link past 1,900 characters is refused with what to do instead', async () => {
  let seed = 7;
  const letter = () => { seed = (seed * 48271) % 2147483647; return String.fromCharCode(97 + (seed % 26)); };
  const long = FORTY.map(name => `${name} ${Array.from({ length: 80 }, letter).join('')}`);   // names no deflate can squeeze
  const { payload } = afternoonPayload(fortyTeamAfternoon(long), 'Made-up Open 2026', MADE);
  const link = await scheduleLink(payload, BASE);
  assert.equal(link.ok, false);
  assert.equal(link.error, TOO_LONG);
  assert.equal(TOO_LONG, 'Too long for one Discord message: save the tournament file with the afternoon filled and post that instead.');
  assert.ok(link.length > LINK_LIMIT);
});

test('no link while an afternoon place has no team, or with no afternoon at all', () => {
  assert.deepEqual(afternoonPayload(SCHEDULE, 'Teapot Trophy 8', MADE), { ok: false, error: NOT_PLACED });
  const morning = { ...SCHEDULE, rounds: SCHEDULE.rounds.filter(round => !round.playoff) };
  assert.deepEqual(afternoonPayload(morning, 'Teapot Trophy 8', MADE), { ok: false, error: NO_AFTERNOON });
  assert.deepEqual(afternoonPayload(null, 'Teapot Trophy 8', MADE), { ok: false, error: NO_AFTERNOON });
});

test('a link cut short by 1, 10 or 500 characters, or junk after #s1., says it is cut short or damaged', async () => {
  const link = (await scheduleLink(afternoonPayload(fortyTeamAfternoon(), 'Made-up Open 2026', MADE).payload, BASE)).link;
  for (const cut of [1, 10, 500]) {
    assert.deepEqual(await readScheduleLink(link.slice(0, -cut)), { ok: false, error: SCHEDULE_DAMAGED }, `cut by ${cut}`);
  }
  assert.deepEqual(await readScheduleLink(`${BASE}#s1.`), { ok: false, error: SCHEDULE_DAMAGED });
  assert.deepEqual(await readScheduleLink(`${BASE}#s1.abcdefgh`), { ok: false, error: SCHEDULE_DAMAGED });
  assert.deepEqual(await readScheduleLink(`${BASE}#s1.abc%20def`), { ok: false, error: SCHEDULE_DAMAGED });
  assert.deepEqual(await readScheduleLink('no link here'), { ok: false, error: SCHEDULE_DAMAGED });
  assert.match(SCHEDULE_DAMAGED, /Ask the TD to post it again/);
});

test('#s9. is from a newer Skor and says to reload; #s0. is damaged', async () => {
  const link = await teapotLink();
  assert.deepEqual(await readScheduleLink(link.replace('#s1.', '#s9.')), { ok: false, error: SCHEDULE_NEWER });
  assert.deepEqual(await readScheduleLink(link.replace('#s1.', '#s2.')), { ok: false, error: SCHEDULE_NEWER });
  assert.deepEqual(await readScheduleLink(link.replace('#s1.', '#s0.')), { ok: false, error: SCHEDULE_DAMAGED });
  assert.match(SCHEDULE_NEWER, /Reload Skor/);
});

test('a match\'s JSON, or a schedule with anything out of place, in an #s1. link is not a schedule', async () => {
  const wrap = value => `${BASE}#s1.${toBase64Url(deflateRawSync(Buffer.from(JSON.stringify(value))))}`;
  assert.deepEqual(await readScheduleLink(wrap({ id: 'sent-1', teams: [{ name: 'Kelpie A' }], log: [] })), { ok: false, error: NOT_A_SCHEDULE });
  const { payload } = afternoonPayload(FILLED, 'Teapot Trophy 8', MADE);
  const broken = [
    { ...payload, v: 2 },
    { ...payload, made: 'lunchtime' },
    { ...payload, teams: [] },
    { ...payload, rounds: [{ r: 4, g: [[0, 0, 9]] }] },
    { ...payload, rounds: [{ r: 4, g: [[7, 0, 1]] }] },
    { ...payload, rounds: [{ r: 4, g: [[0, 2, 2]] }] },
    { ...payload, rounds: [{ r: 4, g: [[0, 0, 1]] }, { r: 4, g: [[1, 2, 3]] }] },
    { ...payload, rounds: [{ r: 0, g: [[0, 0, 1]] }] },
    { ...payload, rounds: [{ r: 4, g: [] }] },
    { ...payload, teams: ['Kelpie A', ''] },
  ];
  for (const value of broken) {
    assert.equal(afternoonFrom(value), null, JSON.stringify(value).slice(0, 120));
    assert.deepEqual(await readScheduleLink(wrap(value)), { ok: false, error: NOT_A_SCHEDULE });
  }
  assert.match(NOT_A_SCHEDULE, /does not hold a schedule/);
});

test('the link is found inside a pasted Discord message, and is told apart from a match link', async () => {
  const link = await teapotLink();
  const read = await readScheduleLink(`Afternoon schedule: ${link} (replaces the 13:30 one)`);
  assert.equal(read.ok, true);
  assert.equal(read.link, link);
  assert.equal((await readScheduleLink(`Here it is: ${link}.`)).ok, true, 'a full stop after the link');
  assert.equal(isScheduleLink(link), true);
  assert.equal(isMatchLink(link), false);
  assert.equal(isScheduleLink(`${BASE}#m1.abc`), false);
  assert.equal(isScheduleLink(`${BASE}#board`), false);
  assert.equal(isScheduleLink(null), false);
});

// ---- The receive screen's words ---------------------------------------------------------------------------------------------

test('the receive screen says when the link was made: the time today, the date too on another day', () => {
  assert.equal(madeAt(MADE, new Date(2026, 10, 22, 18, 0).getTime()), '13:52');
  assert.equal(madeAt(MADE, new Date(2026, 10, 23, 9, 0).getTime()), '22/11 13:52');
  assert.equal(madeAt('not a time'), '');
});

test('the receive screen lists a summary, then each round\'s rooms with their teams', () => {
  const afternoon = afternoonFrom(afternoonPayload(FILLED, 'Teapot Trophy 8', MADE).payload);
  const lines = afternoonLines(afternoon);
  assert.equal(lines.summary, 'Rounds 4 to 6, 4 rooms, 8 teams.');
  assert.deepEqual(lines.rounds[0], {
    title: 'Round 4',
    games: ['Room 1: Kelpie A v Thistle 🦔', 'Room 2: Kelpie B v Puffin', "Room 3: O'Brien Hall v a, b", "Room 4: النخبة v Zoë's Quiz Club"],
  });
});

test('Use asks first when the link is older than the one used here, or names another tournament than the phone\'s file', () => {
  const afternoon = afternoonFrom(afternoonPayload(FILLED, 'Teapot Trophy 8', MADE).payload);
  assert.equal(useQuestion(null, afternoon), null);
  assert.equal(useQuestion({ ok: true, name: 'Teapot Trophy 8', teams: [] }, afternoon), null);
  assert.equal(useQuestion({ ok: true, name: 'teapot trophy 8', teams: [], linkMade: MADE }, afternoon), null, 'the same link again');
  assert.equal(useQuestion({ ok: true, name: 'Teapot Trophy 8', teams: [], linkMade: LATER }, afternoon), 'older');
  assert.equal(useQuestion({ ok: true, name: 'Kettle Cup', teams: [] }, afternoon), 'other');
  assert.equal(useQuestion({ ok: true, name: null, teams: [] }, afternoon), null, 'a file with no name is not questioned');
  assert.equal(useQuestion({ ok: false, error: 'damaged' }, afternoon), null);
});

// ---- Use this schedule ------------------------------------------------------------------------------------------------------

test('Use with the Teapot file kept: the morning and the rosters stay, rounds 4 to 6 get their teams, slots and brackets stay', async () => {
  const store = memoryStore();
  assert.equal(saveTournamentFile(withSchedule(TEAPOT_TEXT, SCHEDULE), store).ok, true);
  const read = await readScheduleLink(await teapotLink());
  const used = keepAfternoon(read.afternoon, store);
  assert.equal(used.ok, true);
  assert.equal(used.names, false);
  const kept = readSavedTournament(store);
  assert.deepEqual(kept, used.tournament);
  assert.equal(kept.linkMade, MADE);
  assert.deepEqual(kept.teams, TEAMS, 'rosters kept');
  assert.deepEqual(kept.schedule.rounds.slice(0, 3), SCHEDULE.rounds.slice(0, 3), 'the morning kept');
  assert.deepEqual(kept.schedule.rounds.slice(3), FILLED.rounds.slice(3), 'the afternoon filled, slots and brackets kept');
  assert.deepEqual(kept.schedule.pools, SCHEDULE.pools);
  assert.deepEqual(kept.schedule.brackets, SCHEDULE.brackets);
  assert.deepEqual(pickGame(kept.schedule, '4', 'Room 2'), { round: '4', room: 'Room 2', teams: ['Kelpie B', 'Puffin'] });
});

test('Use with no tournament file on the phone keeps the afternoon with names only, so players are typed', async () => {
  const store = memoryStore();
  const read = await readScheduleLink(await teapotLink());
  const used = keepAfternoon(read.afternoon, store);
  assert.equal(used.ok, true);
  assert.equal(used.names, true);
  assert.equal(used.tournament.name, 'Teapot Trophy 8');
  assert.deepEqual(used.tournament.teams.map(team => team.players), Array(8).fill([]));
  assert.deepEqual(used.tournament.schedule.rounds.map(round => round.round), [4, 5, 6]);
  assert.deepEqual(pickGame(used.tournament.schedule, '6', 'Room 3'), { round: '6', room: 'Room 3', teams: ["O'Brien Hall", "Zoë's Quiz Club"] });
  assert.equal(used.tournament.linkMade, MADE);
});

test('Use replacing another tournament\'s file keeps names only; a name the link folds to is written as the file has it', async () => {
  const store = memoryStore();
  saveTournamentFile(TEAPOT_TEXT, store);
  const read = await readScheduleLink(await teapotLink());
  const replaced = keepAfternoon(read.afternoon, store, true);
  assert.equal(replaced.names, true);
  assert.deepEqual(replaced.tournament.teams.map(team => team.players.length), Array(8).fill(0));

  const folded = { ...read.afternoon, rounds: [{ round: 4, games: [{ room: 'Room 1', sides: [{ team: 'kelpie a' }, { team: 'THISTLE 🦔' }] }] }] };
  saveTournamentFile(withSchedule(TEAPOT_TEXT, SCHEDULE), store);
  const used = keepAfternoon(folded, store);
  assert.deepEqual(pickGame(used.tournament.schedule, '4', 'Room 1').teams, ['Kelpie A', 'Thistle 🦔']);
  assert.ok(loadTournamentText(store).length < 8000, `${loadTournamentText(store).length} characters kept`);
});

test('a later link replaces only its own rounds; a link round the old file did not have is added', () => {
  const afternoon = { name: 'Teapot Trophy 8', made: LATER, teams: [], rounds: [{ round: 7, games: [{ room: 'Room 1', sides: [{ team: 'Kelpie A' }, { team: 'Kelpie B' }] }] }] };
  const merged = mergeAfternoon(FILLED, afternoon);
  assert.deepEqual(merged.rounds.map(round => round.round), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(merged.rounds.slice(0, 6), FILLED.rounds);
  assert.deepEqual(merged.rounds[6], { round: 7, playoff: true, games: [{ room: 'Room 1', sides: [{ team: 'Kelpie A' }, { team: 'Kelpie B' }] }] });
});
