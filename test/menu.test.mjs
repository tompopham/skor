import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menuModel } from '../docs/view-menu.js';
import { play } from './helpers.mjs';

// The scoring screen's menu in two levels: Menu holds the 11 buttons used
// mid-match in three groups, and More the other 9. Nothing is removed and Close menu is gone (Close sits in the header).
const OPTS = { keysOn: true, namesHidden: false, updateReady: false };
const values = groups => groups.flatMap(group => group.items.map(item => item.value));
const item = (groups, value) => groups.flatMap(group => group.items).find(entry => entry.value === value);

test('Menu: 11 buttons in three groups, in the order of the review', () => {
  const { match, d } = play('ukqb', []);
  const { menu } = menuModel(match, d, OPTS);
  assert.deepEqual(menu.map(group => group.title), ['Clock and time', 'Players and questions', 'Match']);
  assert.deepEqual(menu.map(group => group.items.map(entry => entry.value)), [
    ['clock', 'time', 'timeout0', 'timeout1', 'halftime'],
    ['subs', 'protest', 'throwout'],
    ['sheet', 'more', 'end'],
  ]);
});

test('More: the other 11 (Send match from 1.7.0, Win % from 1.10.0), in three groups; together with Menu every old item is there once, and no Close menu', () => {
  const { match, d } = play('ukqb', []);
  const { menu, more } = menuModel(match, d, OPTS);
  assert.deepEqual(more.map(group => group.title), ['Screen and keys', 'Room board', 'Rules, files, leaving']);
  assert.deepEqual(values(more), ['swap', 'reverse', 'keys', 'win', 'board', 'boardnames', 'rules', 'print', 'files', 'home', 'send']);
  const all = [...values(menu), ...values(more)].filter(value => value !== 'more');
  assert.equal(all.length, 21);
  assert.equal(new Set(all).size, 21);
  assert.ok(!all.includes('cancel'));
  const labels = [...menu, ...more].flatMap(group => group.items.map(entry => entry.label));
  assert.ok(!labels.some(label => /close/i.test(label)), labels.join(', '));
});

test('each Timeout shows the full team name on its second line, left team first, so two long names never read the same', () => {
  const teams = [
    { name: 'University of Edinburgh Quiz Society A', seats: ['A1', 'A2', 'A3', 'A4'], captain: null },
    { name: 'University of Edinburgh Quiz Society B', seats: ['B1', 'B2', 'B3', 'B4'], captain: null },
  ];
  const { match, d } = play('ukqb', [], { teams });
  const { menu } = menuModel(match, d, OPTS);
  assert.deepEqual([item(menu, 'timeout0'), item(menu, 'timeout1')].map(entry => [entry.label, entry.sub]), [
    ['Timeout', 'University of Edinburgh Quiz Society A'], ['Timeout', 'University of Edinburgh Quiz Society B'],
  ]);
  const swapped = { ...match, display: { ...match.display, leftTeam: 1 } };
  assert.deepEqual(menuModel(swapped, d, OPTS).menu[0].items.slice(2, 4).map(entry => entry.value), ['timeout1', 'timeout0']);
});

test('a greyed item keeps its label and says why on a second line', () => {
  const { match, d } = play('ukqb', []);   // nothing played yet
  const { menu } = menuModel(match, d, OPTS);
  assert.deepEqual(['protest', 'throwout', 'halftime'].map(value => item(menu, value)).map(entry => [entry.label, entry.disabled, entry.sub]), [
    ['Protest', true, 'no question yet'], ['Throw out', true, 'no question yet'], ['Halftime (score check)', true, 'after the first question'],
  ]);
  const open = play('ukqb', ['A1 ten']);   // a bonus is open
  const swap = item(menuModel(open.match, open.d, OPTS).menu, 'subs');
  assert.deepEqual([swap.label, swap.disabled, swap.sub], ['Swap players', true, 'between questions only']);
  const free = play('ukqb', ['A1 ten', 'all']);   // between questions
  const swapFree = item(menuModel(free.match, free.d, OPTS).menu, 'subs');
  assert.deepEqual([swapFree.disabled, swapFree.sub ?? null], [false, null]);
});

test('after the match ends, the clock, the timeouts, time called and End match are greyed with the reason', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'end']);
  const { menu } = menuModel(match, d, OPTS);
  for (const value of ['clock', 'time', 'end']) {
    assert.deepEqual([item(menu, value).disabled, item(menu, value).sub], [true, 'match over'], value);
  }
  assert.equal(item(menu, 'timeout0').disabled, true);
  assert.equal(item(menu, 'timeout0').sub, 'Team A');
  assert.equal(item(menu, 'sheet').disabled, undefined);
});

test('time called once: the item is greyed as already called', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'time']);
  assert.deepEqual([item(menuModel(match, d, OPTS).menu, 'time').disabled, item(menuModel(match, d, OPTS).menu, 'time').sub], [true, 'already called']);
});

test('End match waits for the third overtime starter under three-starter overtime', () => {
  const steps = [];
  for (let i = 0; i < 20; i += 1) steps.push('dead');
  const { match, d } = play('ukqb', steps, { rules: { overtime: 'threeThenSuddenDeath', regulation: { length: 20 } } });
  assert.equal(d.phase.overtime?.mode, 'threeStarters');
  const end = item(menuModel(match, d, OPTS).menu, 'end');
  assert.deepEqual([end.label, end.disabled, end.sub], ['End match', true, 'not before the third overtime starter']);
});

test('the clock button names what it will do', () => {
  const { match, d } = play('ukqb', []);
  assert.equal(item(menuModel(match, d, OPTS).menu, 'clock').label, 'Start clock');
  const running = { ...match, clock: [{ type: 'start', at: 1 }] };
  assert.equal(item(menuModel(running, d, OPTS).menu, 'clock').label, 'Pause clock');
});

test('the two settings in More show their state, pressed when on, and switch without leaving the panel', () => {
  const { match, d } = play('ukqb', []);
  const on = menuModel(match, d, OPTS).more;
  assert.deepEqual([item(on, 'keys').pressed, item(on, 'keys').sub, item(on, 'keys').toggle], [true, 'on', true]);
  assert.deepEqual([item(on, 'boardnames').pressed, item(on, 'boardnames').sub, item(on, 'boardnames').toggle], [true, 'shown', true]);
  const off = menuModel(match, d, { keysOn: false, namesHidden: true, updateReady: false }).more;
  assert.deepEqual([item(off, 'keys').pressed, item(off, 'keys').sub], [false, 'off']);
  assert.deepEqual([item(off, 'boardnames').pressed, item(off, 'boardnames').sub], [false, 'hidden']);
});

test('a waiting update shows as a marker on More…', () => {
  const { match, d } = play('ukqb', []);
  assert.equal(item(menuModel(match, d, OPTS).menu, 'more').sub ?? null, null);
  assert.equal(item(menuModel(match, d, { ...OPTS, updateReady: true }).menu, 'more').sub, 'Update ready');
});
