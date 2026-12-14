// The Players screen's pure parts, the Menu entry, and the engine fixes (name "Other", deleting a marker
// a later move rests on), plus the editor and swap-screen session fixes. The card itself is drawn in the page checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { newMatch, applyAction, derive, RefusedError } from '../docs/engine.js';
import { playerColumns, personChoices } from '../docs/view-players.js';
import { sittingNow } from '../docs/keys.js';
import { menuModel } from '../docs/view-menu.js';
import { inChoices } from '../docs/view-swap.js';
import { sessionOn, otherNameProblem } from '../docs/view-setup-session.js';
import { refusalText } from '../docs/view-common.js';
import { rulesFromPreset } from '../docs/presets.js';
import { playersOf } from '../docs/lineup.js';
import { play } from './helpers.mjs';

let clock = 1_800_000_000_000;
const act = (match, ...actions) => actions.flat().reduce((m, action) => applyAction(m, action, (clock += 15000)), match);
const names = (n, tag) => Array.from({ length: n }, (_, i) => `${tag}${i + 1}`);
const make = (a, b) => newMatch({
  rules: rulesFromPreset('ukqb'), session: true, id: 's', now: clock,
  teams: [{ name: 'Pippa', seats: names(a, 'P'), captain: null }, { name: 'Nell', seats: names(b, 'N'), captain: null }],
});
const seatsOf = m => sittingNow(m, derive(m));
const refusal = (match, action) => {
  try { applyAction(match, action, clock + 1); return null; } catch (error) {
    if (!(error instanceof RefusedError)) throw error;
    return { code: error.code, text: refusalText(error) };
  }
};
const OPTS = { keysOn: true, namesHidden: false, updateReady: false };
const entry = (groups, value) => groups.flatMap(g => g.items).find(i => i.value === value);

test('the Players columns list each team\'s named players in screen order, with Add player, never Other', () => {
  const m = act(make(3, 0), { type: 'sub', team: 0, seat: 1, player: null });   // P2 taken off
  const cols = playerColumns(m, seatsOf(m));
  assert.deepEqual(cols.map(c => [c.name, c.players.map(p => p.label), c.add.label]), [['Pippa', ['P1', 'P3'], 'Add player'], ['Nell', [], 'Add player']]);
  assert.deepEqual(cols[0].players.map(p => p.value), ['who:0:0', 'who:0:2']);
  const flipped = { ...m, display: { ...m.display, leftTeam: 1 } };
  assert.deepEqual(playerColumns(flipped, seatsOf(flipped)).map(c => c.team), [1, 0]);
});

test('a player\'s card offers Move to <other team> and Take off', () => {
  const m = make(2, 2);
  const { title, choices } = personChoices(m, 0, 1, seatsOf(m));
  assert.equal(title, 'P2');
  assert.deepEqual(choices.map(c => [c.value, c.label]), [['move', 'Move to Nell'], ['off', 'Take off']]);
  assert.equal(personChoices(m, 1, 0, seatsOf(m)).choices[0].label, 'Move to Pippa');
});

test('the actions the screen sends do what they say, one version each, refused at 10 named', () => {
  let m = make(3, 2);
  const moved = act(m, { type: 'move', team: 0, seat: 1 });
  assert.equal(moved.rev, m.rev + 1);
  assert.deepEqual(playerColumns(moved, seatsOf(moved)).map(c => c.players.map(p => p.label)), [['P1', 'P3'], ['N1', 'N2', 'P2']]);
  const added = act(m, { type: 'addPlayer', team: 1, name: ' Mei ' });
  assert.deepEqual(playerColumns(added, seatsOf(added))[1].players.map(p => p.label), ['N1', 'N2', 'Mei']);
  const full = make(2, 10);
  assert.deepEqual(refusal(full, { type: 'move', team: 0, seat: 0 }), { code: 'team-full', text: 'Nell already has 10 named players. Take one off first.' });
  assert.equal(refusal(full, { type: 'addPlayer', team: 1, name: 'Zed' }).text, 'Nell already has 10 named players. Take one off first.');
});

test('the Menu shows Players only in a session, greyed while a question is open', () => {
  const g = play('ukqb', []);
  assert.ok(!entry(menuModel(g.match, g.d, OPTS).menu, 'players'));
  const m = make(2, 2);
  const free = entry(menuModel(m, derive(m), OPTS).menu, 'players');
  assert.deepEqual([free.label, free.disabled], ['Players', false]);
  const open = act(m, { type: 'buzz', team: 0, seat: 0, result: 'ten' });
  const shut = entry(menuModel(open, derive(open), OPTS).menu, 'players');
  assert.deepEqual([shut.disabled, shut.sub], [true, 'between questions only']);
  assert.equal(refusal(open, { type: 'move', team: 0, seat: 1 }).code, 'question-open');
  assert.equal(refusal(open, { type: 'addPlayer', team: 0, name: 'X' }).code, 'question-open');
});

test('the name "Other" is refused in Add player, any case, with the plain message, and at setup', () => {
  const m = make(2, 2);
  for (const name of ['Other', ' other ', 'OTHER']) {
    assert.deepEqual(refusal(m, { type: 'addPlayer', team: 0, name }), { code: 'reserved-name', text: 'Other is already on every team. Use another name.' });
  }
  assert.equal(refusal(m, { type: 'addPlayer', team: 0, name: 'Otherwise' }), null);
  const draft = (a, session = true) => ({ presetId: 'ukqb', session, teams: [{ seats: a }, { seats: ['', '', '', ''] }] });
  assert.equal(otherNameProblem(draft(['Ana', ' oTHER', '', ''])), 'Other is already on every team. Use another name.');
  assert.equal(otherNameProblem(draft(['Ana', '', '', ''])), null);
  assert.equal(otherNameProblem(draft(['Other', '', '', ''], false)), null);   // a game has no Other
  assert.equal(sessionOn(draft([], true)), true);
});

test('deleting an arrival that a later move rests on is refused; the move can go first', () => {
  let m = make(2, 2);
  m = act(m, { type: 'addPlayer', team: 0, name: 'Mei' });         // marker 0: Mei joins Pippa in place 2
  m = act(m, { type: 'move', team: 0, seat: 2 });                  // marker 1: Mei moves to Nell
  const stuck = refusal(m, { type: 'deleteSub', index: 0 });
  assert.equal(stuck.code, 'move-depends');
  assert.equal(stuck.text, "Mei's move to Nell depends on this. Delete that move first.");
  const free = act(m, { type: 'deleteSub', index: 1 });           // delete the move (both halves)
  const gone = act(free, { type: 'deleteSub', index: 0 });        // now the arrival can go
  assert.equal(gone.markers.length, 0);
  assert.equal(act(make(2, 2), { type: 'addPlayer', team: 0, name: 'Mei' }).markers.length, 1);
  const lone = act(make(2, 2), { type: 'addPlayer', team: 0, name: 'Mei' });
  assert.equal(act(lone, { type: 'deleteSub', index: 0 }).markers.length, 0);
});

test('a move back is refused-delete too: removing the first move would strand the second', () => {
  let m = make(2, 2);
  m = act(m, { type: 'move', team: 0, seat: 0 });   // P1 to Nell
  const toNell = playersOf(m, 1).find(p => p.name === 'P1');
  const nellSeat = seatsOf(m)[1].indexOf(toNell.id);
  m = act(m, { type: 'move', team: 1, seat: nellSeat });   // and back
  assert.equal(refusal(m, { type: 'deleteSub', index: 0 }).code, 'move-depends');
});

test('swap screen: "Someone new" is not offered in a session (Add player is), and still is in a game', () => {
  const m = make(2, 2);
  assert.ok(!inChoices(m, 0, 0, seatsOf(m)).choices.some(c => c.value === 'new'));
  const g = play('ukqb', []);
  assert.ok(inChoices(g.match, 0, 0, sittingNow(g.match, g.d)).choices.some(c => c.value === 'new'));
});

test('source checks: the editor loops over screenPlaces in a session, the Players screen is wired and cached', async () => {
  const read = name => readFile(new URL(`../docs/${name}`, import.meta.url), 'utf8');
  const editor = await read('view-editor.js');
  assert.match(editor, /isSession\(match\) \? screenPlaces\(match, team\) : \[0, 1, 2, 3\]/);
  assert.match(editor, /'s move to /);
  const score = await read('view-score.js');
  assert.match(score, /case 'players': return playersFlow\(now\)/);
  assert.match(await read('sw.js'), /'\.\/view-players\.js'/);
  assert.ok(!/innerHTML/.test(await read('view-players.js')));
});

test('deleting a take-off or swap that a later arrival rests on is refused (take-off then Add player; move arrival)', () => {
  let m = make(2, 2);
  m = act(m, { type: 'sub', team: 1, seat: 0, player: null });          // marker 0: N1 taken off Nell
  m = act(m, { type: 'addPlayer', team: 1, name: 'Mei' });               // marker 1: Mei into the freed place 0
  const stuck = refusal(m, { type: 'deleteSub', index: 0 });
  assert.equal(stuck.code, 'move-depends');
  assert.equal(stuck.text, 'Mei joins Nell in the place this frees. Delete that first.');
  assert.equal(act(act(m, { type: 'deleteSub', index: 1 }), { type: 'deleteSub', index: 0 }).markers.length, 0);   // in the right order
  // a move's arrival: Nell's N1 off, then P1 moves to Nell into place 0; deleting the take-off is refused
  let n = make(2, 2);
  n = act(n, { type: 'sub', team: 1, seat: 0, player: null });
  n = act(n, { type: 'move', team: 0, seat: 0 });
  assert.equal(refusal(n, { type: 'deleteSub', index: 0 }).code, 'move-depends');
});

test('an independent session swap can still be deleted', () => {
  let m = make(3, 3);
  m = act(m, { type: 'sub', team: 1, seat: 0, player: null });          // Nell's N1 off
  m = act(m, { type: 'sub', team: 0, seat: 2, player: null });          // Pippa's P3 off: other team, other place
  m = act(m, { type: 'addPlayer', team: 1, name: 'Mei' });              // into Nell's place 0
  assert.equal(refusal(m, { type: 'deleteSub', index: 1 }), null);
  const g = play('ukqb', []);
  assert.equal(refusal(g.match, { type: 'deleteSub', index: 0 })?.code, 'not-a-sub');
});
