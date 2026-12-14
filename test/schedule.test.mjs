// The schedule: the table a TD pastes on the TD check page, its fault lines, the
// tournament file with the schedule in QBJ's phases (slots in `card`, a String in QBJ 2.1.1), the kept copy on Setup, and
// the Round and Room pickers' logic. Teapot Trophy 8 is made up: 8 teams, 2 pools of 4 for 3 rounds, then a top
// and a bottom bracket of 4 for 3 rounds. Its names are the awkward ones 7.9 asks for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readScheduleTable, scheduleSummary, slotsText, splitLine, roundNumber, roomName, withSchedule, readTournamentFile, scheduleFromData,
  scheduleFileName, scheduleTable, roundChoices, roomChoices, scheduledGame, pickGame, offScheduleLine, nextPlace, nextPick, NOT_FILLED,
  pickerPlan, withoutPicked,
} from '../docs/schedule.js';
import { tableAfterLoad } from '../docs/td-schedule.js';
import { readTournament } from '../docs/td-check.js';
import { readSavedTournament, saveTournamentFile } from '../docs/tournament.js';
import { loadTournamentText } from '../docs/storage.js';

const POOL_A = ['Kelpie A', 'Puffin', "O'Brien Hall", "Zoë's Quiz Club"];
const POOL_B = ['Kelpie B', 'Thistle 🦔', 'النخبة', 'a, b'];
const player = (team, n) => `${team.replace(/[^A-Za-z]/g, '') || 'Team'} Player ${n}`;
const TEAPOT = {
  version: '2.1.1',
  objects: [{
    type: 'Tournament', name: 'Teapot Trophy 8',
    registrations: [...POOL_A, ...POOL_B].map((name, i) => ({ type: 'Registration', id: `reg_${i}`, name, teams: [{ name, players: [1, 2, 3, 4, 5].map(n => ({ name: player(name, n) })) }] })),
  }],
};
const TEAPOT_TEXT = JSON.stringify(TEAPOT);
const TEAMS = readTournament(TEAPOT_TEXT).teams;

// A round robin of four over three rounds: [0 v 1, 2 v 3], [0 v 2, 1 v 3], [0 v 3, 1 v 2].
const ROBIN = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
function teapotRows({ quote = false, bracket = true } = {}) {
  const cell = text => (quote && /[,"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const rows = [];
  ROBIN.forEach((games, r) => {
    games.forEach(([x, y], g) => rows.push([String(r + 1), `Room ${g + 1}`, POOL_A[x], POOL_A[y]]));
    games.forEach(([x, y], g) => rows.push([String(r + 1), `Room ${g + 3}`, POOL_B[x], POOL_B[y]]));
  });
  const top = [['A1', 'B2', 'B1', 'A2'], ['A1', 'B1', 'A2', 'B2'], ['A1', 'A2', 'B1', 'B2']];
  top.forEach(([a, b, c, d], i) => {
    rows.push([String(i + 4), 'Room 1', a, b, ...(bracket ? ['Top'] : [])], [String(i + 4), 'Room 2', c, d, ...(bracket ? ['Top'] : [])]);
    const low = s => s.replace('1', '3').replace('2', '4');
    rows.push([String(i + 4), 'Room 3', low(a), low(b), ...(bracket ? ['Bottom'] : [])], [String(i + 4), 'Room 4', low(c), low(d), ...(bracket ? ['Bottom'] : [])]);
  });
  return rows.map(row => row.map(cell));
}
const TAB_TABLE = ['Round\tRoom\tTeam\tTeam\tBracket', ...teapotRows().map(row => row.join('\t'))].join('\n');
const SUMMARY = '6 rounds, 4 rooms, 2 pools of 4, 2 brackets: Top (A1, A2, B1, B2), Bottom (A3, A4, B3, B4)';

// ---- The table ------------------------------------------------------------------------------------------------------------

test('Teapot Trophy 8 pasted from a spreadsheet (tabs, a header, a Bracket column) reads with no faults', () => {
  const read = readScheduleTable(TAB_TABLE, TEAMS);
  assert.deepEqual(read.faults, []);
  assert.equal(read.summary, SUMMARY);
  const { schedule } = read;
  assert.deepEqual(schedule.rounds.map(r => [r.round, r.playoff, r.games.length]), [[1, false, 4], [2, false, 4], [3, false, 4], [4, true, 4], [5, true, 4], [6, true, 4]]);
  assert.deepEqual(schedule.pools, [{ key: 'A', name: 'Pool A', teams: POOL_A }, { key: 'B', name: 'Pool B', teams: POOL_B }]);
  assert.deepEqual(schedule.brackets, [{ name: 'Top', slots: ['A1', 'A2', 'B1', 'B2'] }, { name: 'Bottom', slots: ['A3', 'A4', 'B3', 'B4'] }]);
  assert.deepEqual(schedule.rounds[0].games[3], { room: 'Room 4', sides: [{ team: 'النخبة' }, { team: 'a, b' }] });
  assert.deepEqual(schedule.rounds[3].games[0], { room: 'Room 1', sides: [{ slot: 'A1' }, { slot: 'B2' }], bracket: 'Top' });
});

test('the same table as CSV with quotes, no header and no Bracket column reads the same, brackets found from the games', () => {
  const csv = teapotRows({ quote: true, bracket: false }).map(row => row.join(',')).join('\r\n');
  const read = readScheduleTable(csv, TEAMS);
  assert.deepEqual(read.faults, []);
  assert.equal(read.summary, SUMMARY);
  assert.deepEqual(read.schedule, readScheduleTable(TAB_TABLE, TEAMS).schedule);
});

test('semicolons, blank lines, empty rows and spaces round cells are taken; a quote inside a quoted cell is doubled', () => {
  assert.deepEqual(splitLine('1;Room 1;Kelpie A;Puffin'), ['1', 'Room 1', 'Kelpie A', 'Puffin']);
  assert.deepEqual(splitLine('1,  Room 1 ,"The ""Best"" Team", "a, b"'), ['1', 'Room 1', 'The "Best" Team', 'a, b']);
  assert.deepEqual(splitLine('1\tRoom 1\ta, b\tPuffin'), ['1', 'Room 1', 'a, b', 'Puffin']);
  assert.deepEqual(splitLine('1;Room 1;"a, b";Puffin'), ['1', 'Room 1', 'a, b', 'Puffin'], 'a comma inside quotes is not the separator');
  const read = readScheduleTable('\n\n1;Room 1;Kelpie A;Puffin\n;;;\n  \n1;2;Kelpie B;"a, b"\n', TEAMS);
  assert.deepEqual(read.faults, []);
  assert.deepEqual(read.schedule.rounds[0].games.map(g => g.room), ['Room 1', 'Room 2']);
});

test('a round is 3, R3 or Round 3, from 1 to 999; a bare room number is "Room 2"', () => {
  assert.deepEqual(['3', 'R3', 'r 3', 'Round 3', 'round3', '999'].map(roundNumber), [3, 3, 3, 3, 3, 999]);
  assert.deepEqual(['0', '1000', 'Lunch', '', '3.5', 'Round'].map(roundNumber), [null, null, null, null, null, null]);
  assert.equal(roomName('2'), 'Room 2');
  assert.equal(roomName(' Lecture   Theatre 1 '), 'Lecture Theatre 1');
});

test('a row that cannot be read says which line and why', () => {
  const read = readScheduleTable('1\tRoom 1\tKelpie A\tPuffin\nLunch\t\t\t\n1000\tRoom 2\tKelpie B\tThistle 🦔\n2\tRoom 1\tKelpie A', TEAMS);
  assert.deepEqual(read.faults, [
    'Line 2: "Lunch" is not a round. A round is a number from 1 to 999, as 3, R3 or Round 3.',
    'Line 3: "1000" is not a round. A round is a number from 1 to 999, as 3, R3 or Round 3.',
    'Line 4: a game needs a round, a room and two teams.',
  ]);
});

test('each fault in 7.3 has its own line', () => {
  const table = [
    'Round,Room,Team,Team',
    '1,Room 1,Kelpie A,Puffin',
    '1,Room 1,Kelpy A,Thistle 🦔',       // a room used twice; a name not in the file
    '1,Room 2,Puffin,Kelpie B',          // a team with two games
    '2,Room 1,Kelpie A,Kelpie A',        // a team on both sides
    '4,Room 1,A1,C1',                    // a pool that does not exist
    '4,Room 2,A9,B1',                    // a place past the pool's size
  ].join('\n');
  const read = readScheduleTable(table, TEAMS);
  assert.deepEqual(read.faults, [
    'Kelpy A is not in the tournament file (line 3): the closest is Kelpie A.',
    'Round 1: Puffin has 2 games (Room 1 and Room 2).',
    'Round 1: Room 1 has 2 games (lines 2 and 3).',
    'Line 5: Kelpie A is on both sides of the game.',
    'Line 6: slot C1 names pool C, and there is no pool C (the pools are A and B).',
    'Line 7: slot A9 is place 9 in pool A, which has 3 teams.',
  ]);
});

test('a slot in two brackets, and a slot row with no bracket while others name one, are faults', () => {
  const read = readScheduleTable([...teapotRows().slice(0, 12), ['4', 'Room 1', 'A1', 'B2', 'Top'], ['4', 'Room 2', 'B1', 'A2', 'Top'],
    ['5', 'Room 1', 'A1', 'B1', 'Bottom'], ['5', 'Room 2', 'A2', 'B2', '']].map(row => row.join('\t')).join('\n'), TEAMS);
  assert.deepEqual(read.faults, ['Line 16: the Bracket cell is empty, though other rows name a bracket.', 'Slot A1 is in 2 brackets: Top and Bottom.', 'Slot B1 is in 2 brackets: Top and Bottom.']);
});

test('a Pools block sets the pools; a team in two pools, or a morning team in none, is a fault', () => {
  const block = ['Pool A\tKelpie A\tPuffin\tO\'Brien Hall\tZoë\'s Quiz Club', 'Pool B\tKelpie B\tThistle 🦔\tالنخبة\ta, b'];
  const good = readScheduleTable([...block, TAB_TABLE].join('\n'), TEAMS);
  assert.deepEqual(good.faults, []);
  assert.deepEqual(good.schedule.pools.map(p => [p.key, p.name, p.teams.length]), [['A', 'Pool A', 4], ['B', 'Pool B', 4]]);
  const bad = readScheduleTable(['Pool A\tKelpie A\tPuffin\tO\'Brien Hall\tKelpie B', 'Pool B\tKelpie B\tThistle 🦔\tالنخبة\ta, b', TAB_TABLE].join('\n'), TEAMS);
  assert.deepEqual(bad.faults, ['Kelpie B is in 2 pools: Pool A and Pool B.', 'In no pool, though it plays in the morning: Zoë\'s Quiz Club.']);
  const noLetter = readScheduleTable(['Pool\tKelpie A', TAB_TABLE].join('\n'), TEAMS);
  assert.match(noLetter.faults[0], /^Line 1: "Pool" needs a letter after Pool/);
});

test('names are matched exactly, then in other capitals, accents or apostrophes; a registered team called A1 is the team', () => {
  const read = readScheduleTable("1\tRoom 1\tzoe’s quiz club\tKELPIE A\n1\tRoom 2\tA1\tPuffin", [...TEAMS, { name: 'A1', players: [] }]);
  assert.deepEqual(read.faults, []);
  assert.deepEqual(read.schedule.rounds[0].games.map(g => g.sides), [[{ team: "Zoë's Quiz Club" }, { team: 'Kelpie A' }], [{ team: 'A1' }, { team: 'Puffin' }]]);
});

test('with no tournament file names are not checked, and slots are still read', () => {
  const read = readScheduleTable(TAB_TABLE);
  assert.deepEqual(read.faults, []);
  assert.equal(read.summary, SUMMARY);
});

test('a table with nothing in it says nothing; one with only faults gives no schedule', () => {
  assert.deepEqual(readScheduleTable('  \n\n'), { schedule: null, summary: '', faults: [] });
  const header = readScheduleTable('Round\tRoom\tTeam\tTeam');
  assert.equal(header.schedule, null);
  assert.deepEqual(header.faults, ['No games in the table: one row a game, Round, Room, Team, Team.']);
});

test('the summary: rooms counted once, unequal pools, ranges of three or more places', () => {
  assert.equal(slotsText(['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C5']), 'A1 to A3, B1 to B3, C5');
  assert.equal(slotsText(['A1', 'A3']), 'A1, A3');
  const schedule = { rounds: [{ round: 1, games: [{ room: 'Room 1' }, { room: 'room 1' }] }], pools: [{ teams: [1, 2, 3, 4] }, { teams: [1, 2, 3] }], brackets: [] };
  assert.equal(scheduleSummary(schedule), '1 round, 1 room, 2 pools (4 and 3 teams)');
});

test('three brackets are Top, Middle and Bottom; four are Bracket 1 to 4, ordered by best place then pool', () => {
  const rows = ['1\t1\tKelpie A\tPuffin', '2\t1\tA1\tA2', '2\t2\tB1\tB2', '2\t3\tA3\tA4'];
  const read = readScheduleTable(rows.join('\n'));
  assert.deepEqual(read.schedule.brackets.map(b => b.name), ['Top', 'Middle', 'Bottom']);
  assert.deepEqual(read.schedule.brackets.map(b => b.slots), [['A1', 'A2'], ['B1', 'B2'], ['A3', 'A4']]);
});

// ---- The file -------------------------------------------------------------------------------------------------------------

test('the tournament file with the schedule: QBJ phases under _skor_schedule, slots in card, teams by id, the registrations untouched', () => {
  const { schedule } = readScheduleTable(TAB_TABLE, TEAMS);
  const text = withSchedule(TEAPOT_TEXT, schedule);
  const file = JSON.parse(text);
  const tournament = file.objects[0];
  assert.equal(file.version, '2.1.1');
  assert.deepEqual(tournament.registrations.map(r => r.teams[0].name), [...POOL_A, ...POOL_B]);
  assert.deepEqual(tournament.registrations.map(r => r.teams[0].id), [1, 2, 3, 4, 5, 6, 7, 8].map(n => `team_${n}`));
  assert.equal('phases' in tournament, false, 'YellowFruit 4.0.18 cannot open scheduled matches in phases');
  tournament.phases = tournament._skor_schedule;
  assert.deepEqual(tournament.phases.map(p => [p.name, p.rounds.map(r => r.name)]), [['Prelims', ['1', '2', '3']], ['Playoffs', ['4', '5', '6']]]);
  assert.deepEqual(scheduleFromData({ version: '2.1.1', objects: [{ ...tournament, phases: [] }] }), schedule, '_skor_schedule is read');
  assert.deepEqual(tournament.phases[0].pools[0].pool_teams.slice(0, 2), [{ team: { $ref: 'team_1' } }, { team: { $ref: 'team_2' } }]);
  assert.deepEqual(tournament.phases[1].pools.map(p => [p.name, p.position, p._skor_slots]), [['Top', 1, ['A1', 'A2', 'B1', 'B2']], ['Bottom', 2, ['A3', 'A4', 'B3', 'B4']]]);
  const first = tournament.phases[0].rounds[0].matches[0];
  assert.deepEqual(first, { id: 'match_1_1', location: 'Room 1', match_teams: [{ team: { $ref: 'team_1' } }, { team: { $ref: 'team_2' } }] });
  assert.deepEqual(tournament.phases[1].rounds[0].matches[0].match_teams, [{ card: 'A1' }, { card: 'B2' }]);
  // Read back: the same teams as without the schedule (MODAQ's registrations), and the same schedule.
  assert.deepEqual(readTournament(text), readTournament(TEAPOT_TEXT));
  const read = readTournamentFile(text);
  assert.deepEqual(read.schedule, schedule);
  assert.equal(read.teams.length, 8);
});

test('ids already in the file are kept, and new team ids never clash with them', () => {
  const data = structuredClone(TEAPOT);
  data.objects[0].registrations[0].teams[0].id = 'team_2';
  const { schedule } = readScheduleTable(TAB_TABLE, TEAMS);
  const tournament = JSON.parse(withSchedule(JSON.stringify(data), schedule)).objects[0];
  const ids = tournament.registrations.map(r => r.teams[0].id);
  assert.equal(ids[0], 'team_2');
  assert.equal(new Set(ids).size, 8);
  assert.deepEqual(readTournamentFile(JSON.stringify({ version: '2.1.1', objects: [tournament] })).schedule, schedule);
});

test('each shape MODAQ reads gets the schedule in a Tournament: a bare list, registrations alone, a Tournament object', () => {
  const { schedule } = readScheduleTable(TAB_TABLE, TEAMS);
  const regs = TEAPOT.objects[0].registrations;
  for (const shape of [regs, { version: '2.1.1', objects: regs }, TEAPOT.objects[0]]) {
    const text = withSchedule(JSON.stringify(shape), schedule);
    assert.deepEqual(readTournament(text).teams, TEAMS);
    assert.deepEqual(readTournamentFile(text).schedule, schedule);
  }
});

test('a file with no schedule reads exactly as before 1.16.0: no schedule key', () => {
  const read = readTournamentFile(TEAPOT_TEXT);
  assert.equal('schedule' in read, false);
  assert.deepEqual(read, readTournament(TEAPOT_TEXT));
});

test('a YellowFruit export with played games reads as a schedule of what happened; a round not named by a number is left out', () => {
  const data = {
    version: '2.1.1',
    objects: [{
      type: 'Tournament', name: 'Played',
      registrations: [{ type: 'Registration', name: 'X', teams: [{ id: 'T1', name: 'Kelpie A' }, { id: 'T2', name: 'Puffin' }] }],
      phases: [{ name: 'Prelims', rounds: [
        { name: '1', matches: [{ location: 'Room 3', tossups_read: 20, match_teams: [{ team: { $ref: 'T1' }, points: 200 }, { team: { $ref: 'T2' }, points: 150 }] }] },
        { name: 'Tiebreaker', matches: [{ match_teams: [{ team: { $ref: 'T1' } }, { team: { $ref: 'T2' } }] }] },
      ] }],
    }],
  };
  assert.deepEqual(scheduleFromData(data), {
    rounds: [{ round: 1, playoff: false, games: [{ room: 'Room 3', sides: [{ team: 'Kelpie A' }, { team: 'Puffin' }] }] }],
    pools: [{ key: 'A', name: 'Pool A', teams: ['Kelpie A', 'Puffin'] }],
    brackets: [],
  });
});

test('the kept copy on Setup holds the schedule; with no schedule it is as small as before', () => {
  const store = (() => { const map = new Map(); return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k), keys: () => [...map.keys()] }; })();
  const { schedule } = readScheduleTable(TAB_TABLE, TEAMS);
  const saved = saveTournamentFile(withSchedule(TEAPOT_TEXT, schedule), store);
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.tournament.schedule, schedule);
  assert.deepEqual(readSavedTournament(store), saved.tournament);
  assert.ok(loadTournamentText(store).length < 6000, `${loadTournamentText(store).length} characters kept`);
  saveTournamentFile(TEAPOT_TEXT, store);
  assert.equal(loadTournamentText(store).includes('_skor_schedule'), false);
  assert.equal('schedule' in readSavedTournament(store), false);
});

test('the saved file is named after the tournament, with characters a file name cannot hold taken out', () => {
  assert.equal(scheduleFileName('Teapot Trophy 8'), 'Teapot Trophy 8 - tournament file with schedule.qbj');
  assert.equal(scheduleFileName('A/B: "C"'), 'A B C - tournament file with schedule.qbj');
  assert.equal(scheduleFileName(null), 'Tournament - tournament file with schedule.qbj');
});

// ---- The Round and Room pickers (7.4) -------------------------------------------------------------------------------------

const SCHEDULE = readScheduleTable(TAB_TABLE, TEAMS).schedule;

test('Round lists the rounds; Room lists each room with its teams, or its slots and where the teams come from', () => {
  assert.deepEqual(roundChoices(SCHEDULE).map(c => c.label), ['Round 1', 'Round 2', 'Round 3', 'Round 4', 'Round 5', 'Round 6']);
  assert.deepEqual(roomChoices(SCHEDULE, '1').map(c => c.label), [
    'Room 1: Kelpie A v Puffin', "Room 2: O'Brien Hall v Zoë's Quiz Club", 'Room 3: Kelpie B v Thistle 🦔', 'Room 4: النخبة v a, b',
  ]);
  assert.equal(roomChoices(SCHEDULE, 'Round 4')[1].label, `Room 2: B1 v A2, ${NOT_FILLED}`);
  assert.equal(NOT_FILLED, 'not filled yet: open the afternoon link from Discord');
  assert.deepEqual(roomChoices(SCHEDULE, '9'), []);
});

test('picking a room fills Round, Room and both teams, left first as the row lists them; a slot fills Round and Room only', () => {
  assert.deepEqual(pickGame(SCHEDULE, '2', 'Room 2'), { round: '2', room: 'Room 2', teams: ['Puffin', "Zoë's Quiz Club"] });
  assert.deepEqual(pickGame(SCHEDULE, 'R1', '4'), { round: '1', room: 'Room 4', teams: ['النخبة', 'a, b'] });
  assert.deepEqual(pickGame(SCHEDULE, '4', 'Room 2'), { round: '4', room: 'Room 2', teams: null });
  assert.equal(pickGame(SCHEDULE, '2', 'Room 9'), null);
  assert.equal(scheduledGame(SCHEDULE, '', 'Room 1'), null);
});

test('a team changed after picking says "Not the scheduled game", either side; nothing for the scheduled teams or an empty box', () => {
  const game = scheduledGame(SCHEDULE, '1', 'Room 1');
  assert.equal(offScheduleLine(game, 'Kelpie B'), 'Not the scheduled game (Kelpie A v Puffin)');
  assert.equal(offScheduleLine(game, 'puffin'), '');
  assert.equal(offScheduleLine(game, 'Kelpie A'), '');
  assert.equal(offScheduleLine(game, '  '), '');
  assert.equal(offScheduleLine(null, 'Kelpie B'), '');
  assert.equal(offScheduleLine(scheduledGame(SCHEDULE, '4', 'Room 1'), 'Kelpie B'), '', 'a slot game says nothing until it is filled');
});

test('the next Setup starts in the same room in the next round; none after the last round or for a room not used next', () => {
  assert.deepEqual(nextPlace(SCHEDULE, { round: '3', room: 'Room 2' }), { round: '4', room: 'Room 2' });
  assert.deepEqual(nextPlace(SCHEDULE, { round: '1', room: '2' }), { round: '2', room: 'Room 2' });
  assert.equal(nextPlace(SCHEDULE, { round: '6', room: 'Room 2' }), null);
  assert.equal(nextPlace(SCHEDULE, { round: '1', room: 'Room 7' }), null);
  assert.equal(nextPlace(SCHEDULE, { round: '', room: 'Room 2' }), null);
});

test('a file that has a schedule shows it as a table to edit, and the table reads back as the same schedule', () => {
  const table = scheduleTable(SCHEDULE);
  assert.equal(table.split('\n')[0], 'Round\tRoom\tTeam\tTeam\tBracket');
  assert.equal(table.split('\n')[1], "Pool A\tKelpie A\tPuffin\tO'Brien Hall\tZoë's Quiz Club");
  const back = readScheduleTable(table, TEAMS);
  assert.deepEqual(back.faults, []);
  assert.deepEqual(back.schedule, SCHEDULE);
});

test('a fresh Setup after a game this half-day starts at the same room in the next round; not after a session or an old match', () => {
  const at = Date.UTC(2026, 10, 23, 12);
  const last = { changedAt: at - 60_000, details: { round: '3', room: 'Room 2' }, teams: [{ name: 'Puffin' }, { name: "O'Brien Hall" }] };
  assert.deepEqual(nextPick(SCHEDULE, last, at), { round: '4', room: 'Room 2', teams: null });
  const round1 = { ...last, details: { round: '1', room: 'Room 3' }, teams: [{ name: 'Kelpie B' }, { name: 'Thistle 🦔' }] };
  assert.deepEqual(nextPick(SCHEDULE, round1, at), { round: '2', room: 'Room 3', teams: ['Kelpie B', 'النخبة'] });
  assert.equal(nextPick(SCHEDULE, { ...last, session: true }, at), null);
  assert.equal(nextPick(SCHEDULE, { ...last, changedAt: at - 13 * 3600_000 }, at), null);
  assert.equal(nextPick(SCHEDULE, null, at), null);
  assert.equal(nextPick(null, last, at), null);
});

test('a file with both a YellowFruit phases list and a Skor schedule reads the Skor schedule; saving keeps the phases', () => {
  const { schedule } = readScheduleTable(TAB_TABLE, TEAMS);
  const data = structuredClone(TEAPOT);
  data.objects[0].phases = [{ name: 'Played', rounds: [{ name: '9', matches: [] }] }];
  const text = withSchedule(JSON.stringify(data), schedule);
  assert.deepEqual(JSON.parse(text).objects[0].phases, data.objects[0].phases);
  assert.deepEqual(readTournamentFile(text).schedule, schedule);
});

// ---- Fixes from the stages 1-2 review (23 Nov 2026) -----------------------------------------------------------------------

const POOLS_BLOCK = [`Pool A\t${POOL_A.join('\t')}`, `Pool B\t${POOL_B.join('\t')}`];

test('a schedule with no morning rounds (a Pools block, every round with slots) saves and reads back whole', () => {
  const afternoonOnly = teapotRows().filter(row => Number(row[0]) >= 4).map(row => row.join('\t'));
  const read = readScheduleTable([...POOLS_BLOCK, ...afternoonOnly].join('\n'), TEAMS);
  assert.deepEqual(read.faults, []);
  assert.deepEqual(read.schedule.rounds.map(r => [r.round, r.playoff]), [[4, true], [5, true], [6, true]]);
  const text = withSchedule(TEAPOT_TEXT, read.schedule);
  assert.deepEqual(JSON.parse(text).objects[0]._skor_schedule.map(phase => [phase.name, phase.pools.length, phase.rounds.length]), [['Prelims', 2, 0], ['Playoffs', 2, 3]]);
  assert.deepEqual(readTournamentFile(text).schedule, read.schedule);
});

test('a YellowFruit export with no rooms names its games Game 1, Game 2 in each round, so they can be picked', () => {
  const ref = n => ({ team: { $ref: `T${n}` } });
  const data = {
    version: '2.1.1',
    objects: [{
      type: 'Tournament', name: 'No rooms',
      registrations: [{ type: 'Registration', name: 'X', teams: POOL_A.map((name, i) => ({ id: `T${i + 1}`, name })) }],
      phases: [{ name: 'Prelims', rounds: [
        { name: '1', matches: [{ match_teams: [ref(1), ref(2)] }, { location: '', match_teams: [ref(3), ref(4)] }] },
        { name: '2', matches: [{ location: 'Room 3', match_teams: [ref(1), ref(3)] }, { match_teams: [ref(2), ref(4)] }] },
      ] }],
    }],
  };
  const schedule = scheduleFromData(data);
  assert.deepEqual(schedule.rounds.map(r => r.games.map(g => g.room)), [['Game 1', 'Game 2'], ['Room 3', 'Game 1']]);
  assert.deepEqual(pickGame(schedule, '1', 'Game 2'), { round: '1', room: 'Game 2', teams: ["O'Brien Hall", "Zoë's Quiz Club"] });
});

test('changing Round empties the names and room the pickers put in while the boxes still hold them; typed ones stay', () => {
  const picked = { round: '3', room: 'Room 2', teams: ['Puffin', "O'Brien Hall"] };
  const current = { room: 'Room 2', teams: ['Puffin', "O'Brien Hall"] };
  assert.deepEqual(pickerPlan(SCHEDULE, '2', 'Room 2', picked, current),
    { round: '2', room: 'Room 2', teams: ['Puffin', "Zoë's Quiz Club"], picked: { round: '2', room: 'Room 2', teams: ['Puffin', "Zoë's Quiz Club"] } });
  assert.deepEqual(pickerPlan(SCHEDULE, '4', 'Room 2', picked, current),
    { round: '4', room: 'Room 2', teams: ['', ''], picked: { round: '4', room: 'Room 2', teams: [null, null] } }, 'a room still holding slots');
  assert.deepEqual(pickerPlan(SCHEDULE, '4', 'Room 2', picked, { room: 'Room 2', teams: ['Kelpie B', "O'Brien Hall"] }).teams, [null, ''], 'a name typed over the pick stays');
  const small = readScheduleTable('1\tRoom 1\tKelpie A\tPuffin\n1\tRoom 5\tKelpie B\tThistle 🦔\n2\tRoom 1\tKelpie A\tKelpie B', TEAMS).schedule;
  const fifth = { round: '1', room: 'Room 5', teams: ['Kelpie B', 'Thistle 🦔'] };
  assert.deepEqual(pickerPlan(small, '2', 'Room 5', fifth, { room: 'Room 5', teams: fifth.teams }),
    { round: '2', room: '', teams: ['', ''], picked: { round: '2', room: null, teams: [null, null] } }, 'a round not using the room');
  assert.equal(pickerPlan(small, '2', 'Room 9', fifth, { room: 'Room 9', teams: fifth.teams }).room, null, 'a room typed by hand stays');
  assert.deepEqual(pickerPlan(small, '1', 'Room 1', null, { room: '', teams: ['', ''] }).teams, ['Kelpie A', 'Puffin']);
});

test('switching to a buzzer session empties Round and Room only while they still hold what the schedule put in', () => {
  const picked = { round: '4', room: 'Room 2', teams: [null, null] };
  assert.deepEqual(withoutPicked({ venue: 'Teviot', round: '4', room: 'Room 2' }, picked), { venue: 'Teviot', round: '', room: '' });
  assert.deepEqual(withoutPicked({ round: '5', room: 'Room 2' }, picked), { round: '5', room: '' });
  assert.deepEqual(withoutPicked({ round: '4', room: 'Room 2' }, null), { round: '4', room: 'Room 2' });
});

test('the next-round start needs the last match to be the scheduled game: another event\'s Round 1, Room 3 does not steer', () => {
  const at = Date.UTC(2026, 10, 23, 12);
  const last = { changedAt: at - 60_000, details: { round: '1', room: 'Room 3' }, teams: [{ name: 'Durham A' }, { name: 'York' }] };
  assert.equal(nextPick(SCHEDULE, last, at), null);
  assert.deepEqual(nextPick(SCHEDULE, { ...last, teams: [{ name: 'thistle 🦔' }, { name: 'KELPIE B' }] }, at)?.room, 'Room 3', 'either order, folded');
  assert.equal(nextPick(SCHEDULE, { ...last, teams: undefined }, at), null);
  const slotGame = { ...last, details: { round: '4', room: 'Room 2' } };
  assert.deepEqual(nextPick(SCHEDULE, slotGame, at), { round: '5', room: 'Room 2', teams: null }, 'a game still holding slots cannot be checked by name');
});

test('a semicolon line with a comma inside a name splits on the semicolons; two rows for one pool is a fault', () => {
  assert.deepEqual(splitLine('1;1;a, b;Puffin'), ['1', '1', 'a, b', 'Puffin']);
  assert.deepEqual(splitLine('Pool B;Kelpie B;a, b'), ['Pool B', 'Kelpie B', 'a, b']);
  assert.deepEqual(splitLine('1,Room 1,x; y,Puffin'), ['1', 'Room 1', 'x; y', 'Puffin'], 'a CSV line keeps its commas');
  const read = readScheduleTable('1;Room 1;a, b;Puffin', TEAMS);
  assert.deepEqual(read.faults, []);
  assert.deepEqual(read.schedule.rounds[0].games[0].sides, [{ team: 'a, b' }, { team: 'Puffin' }]);
  const twice = readScheduleTable([POOLS_BLOCK[0], `Pool A\tKelpie B`, POOLS_BLOCK[1], TAB_TABLE].join('\n'), TEAMS);
  assert.ok(twice.faults.includes('Pool A has 2 rows (lines 1 and 2): put its teams on one row.'), twice.faults.join('\n'));
});

test('loading another tournament file replaces the table in the box while it is empty or still the last file\'s own', () => {
  const table = scheduleTable(SCHEDULE);
  assert.deepEqual(tableAfterLoad('', '', SCHEDULE), { text: table, shown: table });
  assert.deepEqual(tableAfterLoad(table, table, null), { text: '', shown: '' }, 'a file with no schedule takes the last one\'s table out');
  assert.deepEqual(tableAfterLoad(`${table}\n7\tRoom 1\tKelpie A\tPuffin`, table, null), { text: `${table}\n7\tRoom 1\tKelpie A\tPuffin`, shown: table }, 'a table the TD changed stays');
  assert.deepEqual(tableAfterLoad('', '', null), { text: '', shown: '' });
});
