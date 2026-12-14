// Three or four teams on the screens and in the files: setup, keys, Players, the score
// lines, the scoresheet, CSV, file names, backups, links and the room board; awkward names through all of them; and a replay of
// Fri 4 Dec 2026 (three one-person teams, a 24-tossup packet, a tie at the end, sudden death between the two leaders).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulesFromPreset } from '../docs/presets.js';
import { newMatch, applyAction, derive } from '../docs/engine.js';
import { sessionRules, screenPlaces } from '../docs/session.js';
import { teamCount, setTeamCount, teamsSummary, teamCountOffered, otherNameProblem, blankTeam } from '../docs/view-setup-session.js';
import { sessionTeamsFromDraft, teamsFromDraft, nextBox } from '../docs/view-setup.js';
import { keyToCommand, sessionSeatOfKey, sittingNow } from '../docs/keys.js';
import { placeCells } from '../docs/view-session-grid.js';
import { personChoices, playerColumns } from '../docs/view-players.js';
import { toCSV, toScoresheetHTML, sheetRows, fileName, resultLine } from '../docs/files.js';
import { matchLink, readLink } from '../docs/link.js';
import { parseBackup } from '../docs/storage.js';
import { boardModel, looksLikeMatch } from '../docs/view-board.js';
import { recentRows } from '../docs/view-side.js';
import { checkLine } from '../docs/view-banners.js';
import { namesAnd, leftRight } from '../docs/view-common.js';

const forSession = (id, tossups) => sessionRules(rulesFromPreset(id), rulesFromPreset(id), tossups);
const make = (names, { id = 'ukqb', tossups = 20, seats = n => [n] } = {}) => newMatch({
  rules: forSession(id, tossups), teams: names.map(name => ({ name, seats: seats(name) })), session: true, id: 'm', now: 0,
});
let clock = 0;
const act = (m, action) => applyAction(m, action, (clock += 1000));
const buzz = (m, team, result, seat = 0) => act(m, { type: 'buzz', team, seat, result });
const tossup = (m, team) => act(buzz(m, team, 'ten'), { type: 'noneGot' });
const AWKWARD = ["O'Brien", 'Zoë 🦊', 'فريق', 'a, b'];

// ---- Setup ------------------------------------------------------------------------------------------------------------------

const draft = (presetId = 'ukqb', session = true) => ({
  presetId, session, rules: rulesFromPreset(presetId), teams: [blankTeam(), blankTeam()], open: { bench: [false, false] }, details: {},
});

test('setup: 2, 3 or 4 teams in a session of the six formats; never in a game, Consensus or GradWrite', () => {
  const d = draft();
  assert.equal(teamCount(d), 2);
  assert.equal(teamsSummary(d), '');
  setTeamCount(d, 3);
  assert.equal(d.teams.length, 3);
  assert.equal(teamCount(d), 3);
  assert.equal(teamsSummary(d), ' · 3 teams');
  setTeamCount(d, 4);
  d.teams[3].name = 'Raj';
  setTeamCount(d, 3);
  assert.equal(d.teams[3].name, 'Raj', 'going down to 3 keeps team D typed');
  assert.equal(sessionTeamsFromDraft(d).length, 3);
  for (const id of ['ukqb', 'acf', 'naqt-college', 'naqt-hs', 'pace', 'uc']) assert.equal(teamCountOffered({ ...draft(id), teamCount: 3 }), true, id);
  for (const id of ['consensus', 'gradwrite']) assert.equal(teamCount({ ...draft(id), teamCount: 4 }), 2, id);
  const game = { ...d, session: false };
  assert.equal(teamCount(game), 2);
  assert.equal(teamsFromDraft(game).length, 2, 'a game starts with two teams whatever the draft holds');
});

test('setup: empty names become Team C and D; Enter walks every card; Other is checked on the teams that play', () => {
  const d = draft();
  setTeamCount(d, 4);
  d.teams[0].name = 'Pippa';
  assert.deepEqual(sessionTeamsFromDraft(d).map(team => team.name), ['Pippa', 'Team B', 'Team C', 'Team D']);
  assert.equal(nextBox(d, 'team1-seat3'), 'team2-name');
  assert.equal(nextBox(d, 'team3-seat3'), null);
  assert.equal(nextBox(draft(), 'team1-seat3'), null, 'two teams: the last box is still the last');
  d.teams[2].seats[0] = 'other';
  assert.match(otherNameProblem(d), /Other/);
  setTeamCount(d, 2);
  assert.equal(otherNameProblem(d), null, 'a hidden team C does not count');
});

// ---- Keys and the places --------------------------------------------------------------------------------------------------

const ev = (code, mods = {}) => ({ key: 'x', code, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, repeat: false, inTextField: false, ...mods });

test('keys: Option picks team 3, Option+Shift team 4, by key position; with two teams Option changes nothing', () => {
  const three = make(['Pippa', 'Nell', 'Mei']), four = make(['Pippa', 'Nell', 'Mei', 'Raj']);
  const first = (m, team) => screenPlaces(m, team)[0];
  assert.deepEqual(sessionSeatOfKey(ev('Digit1', { altKey: true, key: '¡' }), three), { team: 2, seat: first(three, 2) });
  assert.equal(sessionSeatOfKey(ev('Digit1', { altKey: true, shiftKey: true }), three), null, 'no team 4');
  assert.deepEqual(sessionSeatOfKey(ev('Digit1', { altKey: true, shiftKey: true }), four), { team: 3, seat: first(four, 3) });
  assert.deepEqual(sessionSeatOfKey(ev('Digit1', { shiftKey: true }), four), { team: 1, seat: first(four, 1) });
  const two = make(['Pippa', 'Nell']);
  assert.deepEqual(sessionSeatOfKey(ev('Digit1', { altKey: true }), two), sessionSeatOfKey(ev('Digit1'), two));
  const swapped = { ...three, display: { leftTeam: 1 } };
  assert.equal(sessionSeatOfKey(ev('Digit1', { altKey: true }), swapped).team, 2, 'Swap sides moves teams 1 and 2 only');
});

test('keys: Option+[ and Option+] lose teams 3 and 4 their turn; with two teams they do nothing new', () => {
  const ui = { selected: null, keysOn: true };
  const three = make(['Pippa', 'Nell', 'Mei']);
  assert.deepEqual(keyToCommand(ev('BracketLeft', { altKey: true, key: '“' }), ui, derive(three), three), { action: { type: 'lostTurn', team: 2 } });
  assert.equal(keyToCommand(ev('BracketRight', { altKey: true, key: '‘' }), ui, derive(three), three), null);
  const four = make(['Pippa', 'Nell', 'Mei', 'Raj']);
  assert.deepEqual(keyToCommand(ev('BracketRight', { altKey: true }), ui, derive(four), four), { action: { type: 'lostTurn', team: 3 } });
  assert.deepEqual(keyToCommand(ev('BracketLeft', { key: '[' }), ui, derive(four), four), { action: { type: 'lostTurn', team: 0 } });
  const lost = act(four, { type: 'lostTurn', team: 3 });
  assert.equal(keyToCommand(ev('BracketRight', { altKey: true }), ui, derive(lost), lost), null, 'a team that has lost its turn has a dead key');
  const two = make(['Pippa', 'Nell']);
  assert.equal(keyToCommand(ev('BracketLeft', { altKey: true, key: '“' }), ui, derive(two), two), null);
});

test('places: team 3 and 4 hints read ⌥1 and ⌥⇧1; the old true and false still give ⇧1 and 1', () => {
  const m = make(['Pippa', 'Nell', 'Mei', 'Raj']);
  const d = derive(m), seats = sittingNow(m, d);
  assert.equal(placeCells(m, d, seats, 2, '⌥')[0].key, '⌥1');
  assert.equal(placeCells(m, d, seats, 3, '⌥⇧')[0].key, '⌥⇧1');
  assert.equal(placeCells(m, d, seats, 1, true)[0].key, '⇧1');
  assert.equal(placeCells(m, d, seats, 0, false)[0].key, '1');
});

// ---- Players ----------------------------------------------------------------------------------------------------------------

test('Players: a Move to for each other team with three or more; two teams keep the one Move to', () => {
  const m = make(['Pippa', 'Nell', 'Mei']);
  const seats = sittingNow(m, derive(m));
  assert.deepEqual(playerColumns(m, seats).map(column => column.name), ['Pippa', 'Nell', 'Mei']);
  assert.deepEqual(personChoices(m, 0, 0, seats).choices, [
    { value: 'move:1', label: 'Move to Nell' }, { value: 'move:2', label: 'Move to Mei' }, { value: 'off', label: 'Take off' }]);
  const two = make(['Pippa', 'Nell']);
  assert.deepEqual(personChoices(two, 0, 0, sittingNow(two, derive(two))).choices.map(c => c.value), ['move', 'off']);
});

// ---- Lines, files and links -------------------------------------------------------------------------------------------------

test('score lines list every team, left to right then the blocks under; namesAnd joins with commas and "and"', () => {
  let m = make(['Pippa', 'Nell', 'Mei', 'Raj']);
  m = tossup(buzz(m, 3, 'neg'), 2);
  const d = derive(m);
  assert.equal(checkLine(m, d), 'Pippa 0, Nell 0, Mei 10, Raj −5 after 1');
  assert.equal(resultLine(m, d), 'Pippa 0, Nell 0, Mei 10, Raj -5 (UK quizbowl, 1 question)');
  assert.equal(namesAnd(m, [0, 1]), 'Pippa and Nell');
  assert.equal(namesAnd(m, [2, 0, 1]), 'Pippa, Nell and Mei');
  assert.deepEqual(leftRight({ ...m, display: { leftTeam: 1 } }), [1, 0, 2, 3]);
  assert.equal(recentRows(m, d)[0].run, '0 : 0 : 10 : −5');
});

test('awkward names in four teams: CSV, scoresheet, list, file name, backup and a Send match link', async () => {
  let m = make(AWKWARD);
  m = tossup(buzz(buzz(m, 0, 'neg'), 1, 'neg'), 3);
  const d = derive(m);
  const csv = toCSV(m, d);
  const head = csv.split('\n')[0];
  assert.match(head, /"O'Brien buzzes"|O'Brien buzzes/);
  assert.match(head, /"a, b buzzes"/, 'a comma in a name is quoted');
  assert.equal((head.match(/ total/g) ?? []).length, 4);
  const row = csv.split('\n')[1];
  assert.match(row, /,-5,-5,0,10,-5,-5,0,10,/, 'points then running totals, a column a team');
  const html = toScoresheetHTML(m, d);
  for (const name of ['Zoë 🦊', 'فريق', 'a, b']) assert.ok(html.includes(name), name);
  assert.ok(html.includes('O&#39;Brien') || html.includes("O'Brien"));
  assert.equal((html.match(/<th colspan="\d+">/g) ?? []).length, 4, 'a block of columns a team');
  assert.equal(sheetRows(m, d).rows[0].running.length, 4);
  assert.match(fileName(m, 'csv'), /O'Brien v Zoë 🦊 v فريق v a, b\.csv$/);
  const opened = parseBackup(JSON.stringify(m));
  assert.equal(opened.match.teams.length, 4);
  const link = await matchLink(m, 'https://skorquiz.com/');
  const read = await readLink(link);
  assert.ok(read.ok, read.error);
  assert.deepEqual(read.match.teams.map(team => team.name), AWKWARD);
  assert.equal(toCSV(read.match, derive(read.match)), csv);
});

test('backups: a session holds two to four teams; a game with three is refused, as is a session with five', () => {
  const m = make(['Pippa', 'Nell', 'Mei']);
  assert.equal(parseBackup(JSON.stringify(m)).match.teams.length, 3);
  const game = { ...m };
  delete game.session;
  assert.match(parseBackup(JSON.stringify(game)).error, /two teams/);
  const five = { ...m, teams: [...m.teams, ...m.teams.slice(0, 2)] };
  assert.match(parseBackup(JSON.stringify(five)).error, /two to four teams/);
});

test('room board: up to four teams, in screen order', () => {
  const m = make(['Pippa', 'Nell', 'Mei', 'Raj']);
  assert.equal(looksLikeMatch(m), true);
  assert.deepEqual(boardModel(m, false).teams.map(team => team.name), ['Pippa', 'Nell', 'Mei', 'Raj']);
  assert.equal(looksLikeMatch({ ...m, teams: [...m.teams, m.teams[0]] }), false);
});

// ---- Fri 4 Dec 2026, replayed ------------------------------------------------------------------------------------------------

test('4 Dec replay: three one-person teams, 24 tossups, halftime after 12, a tie, sudden death between the leaders', () => {
  let m = make(['Pippa', 'Nell', 'Mei'], { tossups: 24 });
  assert.equal(m.rules.bonus.bounce, null);
  m = buzz(m, 2, 'neg');                                 // Mei negs Q1, Pippa gets it
  m = tossup(m, 0);
  for (let i = 1; i < 20; i += 1) m = tossup(m, i % 2);   // Pippa and Nell share Q2 to Q20, ten each in all
  m = tossup(tossup(m, 2), 2);                           // Mei Q21 and Q22
  m = act(act(m, { type: 'dead' }), { type: 'dead' });   // Q23 and Q24 dead
  let d = derive(m);
  assert.equal(m.cycles.length, 24, 'the packet is played to its end, not stopped at 20');
  assert.equal(d.phase.halftimeAfterCycleId, m.cycles[11].id);
  assert.match(toScoresheetHTML(m, d), /Halftime: (<[^>]+>)*Pippa(<[^>]+>)* 60, (<[^>]+>)*Nell(<[^>]+>)* 60, (<[^>]+>)*Mei(<[^>]+>)* -5/);
  assert.deepEqual(d.scores, [100, 100, 15]);
  assert.equal(d.open.stage, 'awaitingEnd');
  m = act(m, { type: 'suddenDeath' });
  d = derive(m);
  assert.deepEqual(d.phase.overtime.teams, [0, 1]);
  assert.deepEqual(d.open.liveTeams, [true, true, false], 'Mei is grey before the first sudden-death starter');
  assert.throws(() => buzz(m, 2, 'ten'), { code: 'not-in-tiebreak', message: /Only Pippa and Nell are in sudden death/ });
  m = buzz(m, 1, 'ten');
  d = derive(m);
  assert.equal(d.phase.ended, true);
  assert.deepEqual(d.scores, [100, 110, 15]);
  assert.equal(resultLine(m, d), 'Pippa 100, Nell 110, Mei 15 (UK quizbowl, 25 questions)');
});
