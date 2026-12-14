import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION_PRESETS, GAME_LABEL, SESSION_LABEL, sessionOffered, sessionOn, shownSeats, addSeatBox, sessionSeats, sessionRoster,
} from '../docs/view-setup-session.js';
import { teamsFromDraft, sessionTeamsFromDraft } from '../docs/view-setup.js';
import { PRESETS, rulesFromPreset } from '../docs/presets.js';
import { rosterSeats, fillPlan, roundProblem } from '../docs/tournament.js';
import { newMatch, applyAction, derive } from '../docs/engine.js';

const draft = (presetId = 'ukqb', session = true, a = ['', '', '', ''], b = ['', '', '', '']) => ({
  presetId, session, rules: rulesFromPreset(presetId),
  teams: [{ name: 'Pippa', seats: [...a], bench: ['', ''] }, { name: 'Nell', seats: [...b], bench: ['', ''] }],
  details: {}, open: { details: false, bench: [false, false] },
});

test('the choice is offered for all eight formats, Consensus and GradWrite included since 1.15.0', () => {
  assert.deepEqual(SESSION_PRESETS, ['ukqb', 'acf', 'naqt-college', 'naqt-hs', 'pace', 'uc', 'consensus', 'gradwrite']);
  const offered = PRESETS.filter(p => sessionOffered(p.presetId)).map(p => p.presetId);
  assert.deepEqual(offered, SESSION_PRESETS);
  assert.equal(sessionOffered('consensus'), true);
  assert.equal(sessionOffered('gradwrite'), true);
  assert.equal(sessionOffered('buzzerquiz'), false);   // a preset cut on 16/10/2026 is not offered
  assert.equal(GAME_LABEL, 'Game (4 a side)');
  assert.equal(SESSION_LABEL, 'Buzzer session (up to 10 a side, practice)');
});

test('Game is the default, and a format that is not offered forces Game', () => {
  assert.equal(sessionOn(draft('ukqb', false)), false);
  assert.equal(sessionOn(draft('ukqb', true)), true);
  assert.equal(sessionOn(draft('consensus', true)), true);
  assert.equal(sessionOn(draft('gradwrite', false)), false);
  assert.equal(shownSeats(draft('consensus', true), 0), 4);
  const cut = { ...draft('ukqb', true), presetId: 'buzzerquiz' };
  assert.equal(sessionOn(cut), false);
  assert.equal(shownSeats(cut, 0), 4);
});

test('a session shows 4 boxes, Add player adds one at a time up to 10, a game never adds', () => {
  const d = draft();
  assert.equal(shownSeats(d, 0), 4);
  const added = [];
  for (let i = 0; i < 8; i += 1) added.push(addSeatBox(d, 0));
  assert.deepEqual(added, [4, 5, 6, 7, 8, 9, null, null]);
  assert.equal(shownSeats(d, 0), 10);
  assert.equal(shownSeats(d, 1), 4);
  assert.equal(addSeatBox(draft('acf', false), 0), null);
});

test('a session team keeps its typed names (trimmed, blanks left out, at most 10) and an empty team has none', () => {
  assert.deepEqual(sessionSeats({ seats: [' Ana ', '', 'Bo', '', 'Cy'] }), ['Ana', 'Bo', 'Cy']);
  assert.deepEqual(sessionSeats({ seats: Array.from({ length: 12 }, (_, i) => `P${i}`) }).length, 10);
  const teams = sessionTeamsFromDraft(draft('ukqb', true, ['', '', '', ''], ['Ana', '', 'Bo', '']));
  assert.deepEqual(teams.map(t => t.seats), [[], ['Ana', 'Bo']]);
  assert.deepEqual(teams.map(t => t.name), ['Pippa', 'Nell']);
  // a game still gets A1 to A4 for an empty team and keeps only 4 seats
  assert.deepEqual(teamsFromDraft(draft('ukqb', false, ['', '', '', ''], ['a', 'b', 'c', 'd', 'e', 'f'])).map(t => t.seats),
    [['A1', 'A2', 'A3', 'A4'], ['a', 'b', 'c', 'd']]);
});

test('starting a session builds the Task 1 record: marked, 11 places, Other in place 10, no names needed', () => {
  const d = draft('acf', true, ['Ana', 'Bo', '', ''], ['', '', '', '']);
  const m = newMatch({ rules: d.rules, teams: sessionTeamsFromDraft(d), id: 'x', now: 0, session: true });
  assert.equal(m.session, true);
  assert.equal(m.teams[0].seats.length, 11);
  assert.deepEqual(m.teams[0].seats.slice(0, 3), ['Ana', 'Bo', '']);
  assert.equal(m.teams[0].seats[10], 'Other');
  assert.equal(m.teams[1].seats[10], 'Other');
  assert.ok(derive(m));
  // a game starts as before: no session field
  const g = newMatch({ rules: d.rules, teams: teamsFromDraft(draft('acf', false, ['a', 'b', 'c', 'd'])), id: 'y', now: 0 });
  assert.equal('session' in g, false);
  assert.equal(g.teams[0].seats.length, 4);
});

test('the round is not required in a session, and still is in a game with a tournament file', () => {
  const t = { ok: true, teams: [] };
  assert.notEqual(roundProblem('', t, rulesFromPreset('ukqb'), false), '');
  assert.equal(roundProblem('', t, rulesFromPreset('ukqb'), true), '');
});

test('a tournament file fills up to 10 names a team in a session, 4 and a bench in a game', () => {
  const team = { name: 'Edinburgh', players: Array.from({ length: 12 }, (_, i) => `P${i + 1}`) };
  assert.equal(rosterSeats(team, 10).seats.length, 10);
  assert.equal(rosterSeats(team, 10).seats[9], 'P10');
  assert.deepEqual(rosterSeats(team).seats, ['P1', 'P2', 'P3', 'P4']);
  assert.equal(rosterSeats(team).bench.length, 8);
  const r = sessionRoster(team.players);
  assert.equal(r.seats.length, 10);
  assert.equal(r.shown, 10);
  assert.deepEqual(sessionRoster(['A', 'B']), { seats: ['A', 'B'], shown: 4 });
  assert.deepEqual(sessionRoster([]), { seats: [], shown: 4 });
  // fill plan at size 10: an empty card fills; the roster already in place is 'none'/'fill' as before
  const blank = { seats: ['', '', '', ''], bench: [] };
  assert.equal(fillPlan(blank, team, null, 10), 'fill');
  const filled = { seats: rosterSeats(team, 10).seats, bench: [] };
  assert.equal(fillPlan(filled, team, team, 10), 'none');
  assert.equal(fillPlan({ seats: ['Someone'], bench: [] }, team, null, 10), 'ask');
});

test('Edit rules may give a session trivia rules (Consensus, GradWrite) since 1.15.0, and a game still can', () => {
  const d = draft('ukqb', true);
  const session = newMatch({ rules: d.rules, teams: sessionTeamsFromDraft(d), id: 's', now: 0, session: true });
  assert.ok(applyAction(session, { type: 'setRules', rules: rulesFromPreset('consensus') }, 1).rules.trivia);
  const ok = applyAction(session, { type: 'setRules', rules: rulesFromPreset('acf') }, 1);
  assert.equal(ok.rules.trivia ?? null, null);
  const game = newMatch({ rules: d.rules, teams: teamsFromDraft(draft('ukqb', false)), id: 'g', now: 0 });
  assert.ok(applyAction(game, { type: 'setRules', rules: rulesFromPreset('consensus') }, 1).rules.trivia);
});
