// Buzzer-session fixes: a moved player cannot sit on both teams; deleting an arrival never strands a buzz;
// session wording (Place, the minus key, no Win % in the Menu).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, applyAction, derive, RefusedError } from '../docs/engine.js';
import { rulesFromPreset } from '../docs/presets.js';
import { inChoices, outColumns } from '../docs/view-swap.js';
import { sittingNow } from '../docs/keys.js';
import { menuModel } from '../docs/view-menu.js';
import { refusalText } from '../docs/view-common.js';
import { legendRows } from '../docs/view-side.js';

let clock = 1_800_000_000_000;
const act = (match, ...actions) => actions.flat().reduce((m, a) => applyAction(m, a, (clock += 15000)), match);
const session = () => newMatch({ rules: rulesFromPreset('ukqb'), id: 'x', now: 1, session: true,
  teams: [{ name: 'Pippa', seats: ['Ann', 'Bob'] }, { name: 'Nell', seats: ['Cy'] }] });
const refusal = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof RefusedError); return e; } assert.fail('not refused'); };

test('a moved player cannot be swapped back in while sitting on the other team', () => {
  let m = act(session(), { type: 'buzz', team: 0, seat: 0, result: 'ten' }, { type: 'allGot' }, { type: 'move', team: 0, seat: 0 });
  const labels = inChoices(m, 0, 0, sittingNow(m, derive(m))).choices.map(c => c.label);
  assert.ok(!labels.includes('Ann'), 'the swap screen leaves her out');
  const e = refusal(() => act(m, { type: 'sub', team: 0, seat: 0, player: 's0', confirmed: true }));
  assert.equal(e.code, 'playing-elsewhere');
  assert.equal(refusalText(e), 'Ann is playing for Nell. Move them with Players.');
  // once she is taken off Nell, she can come back
  m = act(m, { type: 'sub', team: 1, seat: 1, player: null });
  assert.ok(inChoices(m, 0, 0, sittingNow(m, derive(m))).choices.map(c => c.label).includes('Ann'));
  assert.doesNotThrow(() => act(m, { type: 'sub', team: 0, seat: 0, player: 's0' }));
});

test('deleting an arrival whose player has buzzes is refused; one with none is allowed', () => {
  let m = act(session(), { type: 'addPlayer', team: 0, name: 'Mei' });
  const index = m.markers.findIndex(k => k.type === 'sub');
  assert.doesNotThrow(() => act(m, { type: 'deleteSub', index }));   // no buzzes yet
  m = act(m, { type: 'buzz', team: 0, seat: 2, result: 'ten' }, { type: 'allGot' });
  const e = refusal(() => act(m, { type: 'deleteSub', index }));
  assert.equal(refusalText(e), 'Mei has answers after joining. Change those first.');
  assert.equal(derive(m).stats.players[0].find(p => p.name === 'Mei').tossupPoints, 10);
});

test('the swap screen says Place in a session, the keys list uses -, the Menu has no Win %', () => {
  const m = session();
  const d = derive(m);
  assert.match(outColumns(m, sittingNow(m, d))[0].seats[0].label, /^Place 1:/);
  assert.match(inChoices(m, 0, 0, sittingNow(m, d)).title, /^Place 1 /);
  assert.equal(legendRows(m, d, { canUndo: false, canRedo: false })[0].keys, '1–9, 0, -; Shift');
  const { more } = menuModel(m, d, { keysOn: true, namesHidden: false, updateReady: false });
  assert.ok(!JSON.stringify(more).includes("'win'") && !JSON.stringify(more).includes('"win"'));
});
