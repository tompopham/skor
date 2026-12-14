import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { derive } from '../engine.js';
import { sittingNow } from '../keys.js';
import { wakeBox } from '../view-banners.js';
import { outColumns, inChoices } from '../view-swap.js';
import { throwOutStart, partChoices } from '../view-protest.js';
import { teamsFromDraft, nextBox, alikeWarning, formatSwitchAsks } from '../view-setup.js';
import { deadHelp } from '../view-editor.js';
import { goneLine, longName, boardModel } from '../view-board.js';
import { rulesFromPreset } from '../presets.js';
import { play } from './helpers.mjs';

// Skor 1.9.0: the "Later" round of screen layout changes (numbered 16 to 21 and 23 below).
// One test per change where the change has logic outside the page, or a number the CSS must hold; the
// rest is held by the page checks. Every width below is worked by hand from Arial's advance widths (units per
// 1,000 em: P 667, o 556, w 722, e 556, r 333, space 278, digits 556) and the phone sizes the review measured.

const TEAMS = [
  { name: 'Edinburgh A', seats: ['Smith', 'Okafor', 'Zoë Brown', "O'Neill"], bench: ['Patel', 'Ng'], captain: null },
  { name: 'Oxford B', seats: ['Jones', 'Patel', 'Wright', ''], bench: [], captain: null },
];
const read = async path => readFile(new URL(path, import.meta.url), 'utf8');
// The bodies of every `@media <query> { ... }` block in a stylesheet, their braces matched, joined.
function mediaBlock(css, query) {
  const bodies = [];
  for (let at = css.indexOf(`@media ${query} {`); at >= 0; at = css.indexOf(`@media ${query} {`, at + 1)) {
    const open = css.indexOf('{', at);
    let depth = 0;
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}' && (depth -= 1) === 0) { bodies.push(css.slice(open + 1, i)); break; }
    }
  }
  return bodies.join('\n');
}
const arial = (units, size) => units.reduce((sum, u) => sum + u, 0) / 1000 * size;

// ---- Change 16: scoring screen small fixes --------------------------------------------------------

test('change 16: on a phone "Power 15" fits one line, Dead is twice a Lose turn, and the clock without a countdown is plain text', async () => {
  const html = await read('../index.html');
  const phone = mediaBlock(html, '(max-width: 639px)');
  assert.match(phone, /#results > \.btn \{ padding: 0 6px; \}/);
  assert.match(phone, /#others \{ display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 2fr\) minmax\(0, 1fr\); gap: 4px; \}/);
  // A 375 px phone: the row is 375 - 2 x 16 = 343 px. Four result buttons with three 4 px gaps are (343 - 12) / 4 = 82.75 px
  // each; less a 1 px border each side and the side padding, "Power 15" (67.58 px of 16 px Arial) has room only at 6 px.
  const power15 = arial([667, 556, 722, 556, 333, 278, 556, 556], 16);
  assert.equal(power15.toFixed(2), '67.58');
  const result = (343 - 3 * 4) / 4;
  assert.ok(result - 2 - 2 * 6 >= power15, 'fits at 6 px padding');
  assert.ok(result - 2 - 2 * 12 < power15, 'wraps at 12 px, as 1.8.0 does');
  // The Dead row: 343 - 2 x 4 = 335 px in four shares: Lose turn 83.75, Dead 167.5, Lose turn 83.75.
  assert.deepEqual([1, 2, 1].map(share => (343 - 8) * share / 4), [83.75, 167.5, 83.75]);
  // The slot with no countdown is a div: no border, 18 px; only the countdown button keeps the box and 20 px from 640 px.
  assert.match(html, /div\.clockslot \{ border: 0; font-size: 18px; \}/);
  assert.match(html, /\.scoretop button\.clockslot \{ font-size: 20px; \}/);
});

// ---- Changes 16 part 4 and 23: the screen-lock line, in the fixed strip ------

test('changes 16 and 23: one line in the fixed strip says the screen may sleep, with Keep awake, then Hide that lasts', () => {
  assert.equal(wakeBox('on', false), null);
  assert.equal(wakeBox('pending', false), null);
  assert.deepEqual(wakeBox('lost', false), { id: 'wake-box', text: 'Screen may sleep', button: 'Keep awake', act: 'ask' });
  assert.deepEqual(wakeBox('lost', true), { id: 'wake-box', text: 'Screen may sleep', button: 'Keep awake', act: 'ask' });
  assert.deepEqual(wakeBox('hint', false), { id: 'wake-box', text: 'Screen may sleep: set Auto-Lock to Never', button: 'Hide', act: 'hide' });
  assert.equal(wakeBox('hint', true), null);   // hidden for the rest of the match
});

// ---- Change 17: every dialog, the same small rules ----------------------------------------------

test('change 17: scrolling inside a dialog never scrolls the page behind it', async () => {
  const html = await read('../index.html');
  assert.match(html, /\.dialog, \.dialog \.card \{ overscroll-behavior: contain; \}/);
});

// ---- Change 18: Swap, Protest and Throw out, fewer and flatter steps ------------

test('change 18: Swap asks who goes out with both teams as columns in screen order, then who comes in', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all'], { teams: TEAMS });
  const seats = sittingNow(match, d);
  assert.deepEqual(outColumns(match, seats).map(column => [column.name, column.seats.map(s => s.label)]), [
    ['Edinburgh A', ['Seat 1: Smith', 'Seat 2: Okafor', 'Seat 3: Zoë Brown', "Seat 4: O'Neill"]],
    ['Oxford B', ['Seat 1: Jones', 'Seat 2: Patel', 'Seat 3: Wright', 'Seat 4: empty']],
  ]);
  // Swap sides and Reverse seat order: Oxford B on the left, seats 4 to 1, as the scoring screen shows them.
  const flipped = { ...match, display: { leftTeam: 1, seatOrder: 'desc' } };
  assert.deepEqual(outColumns(flipped, seats).map(column => [column.team, column.seats.map(s => s.value)]), [
    [1, ['out:1:3', 'out:1:2', 'out:1:1', 'out:1:0']],
    [0, ['out:0:3', 'out:0:2', 'out:0:1', 'out:0:0']],
  ]);
  // Seat 1 of Edinburgh A: the two bench players, then leaving the seat empty and someone new. Patel is a name on both teams,
  // but only one of Edinburgh A's, so it needs no "(bench)".
  assert.deepEqual(inChoices(match, 0, 0, seats), {
    title: 'Seat 1 (Smith): who comes in?',
    choices: [
      { label: 'Patel', value: 'player:b0' }, { label: 'Ng', value: 'player:b1' },
      { label: 'Leave the seat empty', value: 'empty', disabled: false }, { label: 'Someone new', value: 'new' },
    ],
  });
  assert.equal(inChoices(match, 1, 3, seats).title, 'Seat 4 (empty): who comes in?');
  assert.equal(inChoices(match, 1, 3, seats).choices.find(c => c.value === 'empty').disabled, true);
});

test('change 18: Throw out with no bonus skips the tossup-or-bonus card, and the part choice is one row of short labels', async () => {
  // Q1 dead with nothing entered: nothing stands for either team, so one card asks "Throw out the tossup on Q1?".
  let { match } = play('ukqb', ['dead']);
  assert.equal(throwOutStart(match, match.cycles[0]), 'confirm');
  // Q1: B2 negs, then dead. Team B's neg stands if the replacement is for Team A only, so that card (with Cancel) comes first.
  ({ match } = play('ukqb', ['B2 neg', 'dead']));
  assert.equal(throwOutStart(match, match.cycles[0]), 'team');
  // Q1 answered with its bonus played: the tossup or the bonus is a real question.
  ({ match } = play('ukqb', ['A1 ten', 'all']));
  assert.equal(throwOutStart(match, match.cycles[0]), 'choose');
  assert.deepEqual(partChoices(3).map(b => b.label), ['Tossup', 'Bonus 1', 'Bonus 2', 'Bonus 3']);
  // "Bonus 1" is 58.70 px of 16 px Arial (B 667, o 556, n 556, u 556, s 500, space 278, 1 556): four buttons share a 375 px phone's
  // card, 375 - 2 x 16 - 2 - 2 x 10 = 321 px, less three 6 px gaps: 75.75 px each, 61.75 inside the border and 6 px padding. The
  // padding is index.html's; at 12 px (1.8.0's) there would be 49.75, too little.
  const bonus1 = arial([667, 556, 556, 556, 500, 278, 556], 16);
  assert.equal(bonus1.toFixed(2), '58.70');
  assert.ok((321 - 18) / 4 - 2 - 12 > bonus1);
  assert.ok((321 - 18) / 4 - 2 - 24 < bonus1);
  assert.match(await read('../index.html'), /\.stack \.rowof \.btn \{ text-align: center; padding: 0 6px;/);
});

// ---- Change 19: New match small fixes -------------------------------------

const draftOf = () => ({
  presetId: 'ukqb', rules: rulesFromPreset('ukqb'),
  teams: [
    { name: 'Edinburgh A', seats: ['Smith', 'Smyth', '', ''], bench: ['', ''] },
    { name: '', seats: ['', '', '', ''], bench: ['', ''] },
  ],
  details: {}, open: { details: false, bench: [false, false] },
});

test('change 19: no captain is recorded, Enter walks the name boxes in order and stops at the last', () => {
  const draft = draftOf();
  assert.deepEqual(teamsFromDraft(draft).map(team => team.captain), [null, null]);
  // A match saved before 1.9.0 with a captain still loads and scores: the record keeps it, nothing reads it.
  const old = play('ukqb', ['A1 ten', 'all'], { teams: [{ ...TEAMS[0], captain: 2 }, TEAMS[1]] });
  assert.equal(old.match.teams[0].captain, 2);
  assert.deepEqual(old.d.scores, [40, 0]);
  assert.equal(nextBox(draft, 'team0-name'), 'team0-seat0');
  assert.equal(nextBox(draft, 'team0-seat3'), 'team1-name');
  draft.open.bench[0] = true;   // the bench boxes open: they come after the seats, before the other team
  assert.equal(nextBox(draft, 'team0-seat3'), 'team0-bench0');
  assert.equal(nextBox(draft, 'team0-bench1'), 'team1-name');
  assert.equal(nextBox(draft, 'team1-seat3'), null);   // the last box: Enter does nothing, so it never reaches Start
  assert.equal(nextBox(draft, 'format'), null);
});

test('change 19: the near-duplicate warning is one short line, and switching format asks only when the rules were edited', () => {
  assert.equal(alikeWarning(['Smith', 'Smyth', '', '']), 'Seats 1 and 2 look alike');
  assert.equal(alikeWarning(['Smith', 'Jones', 'Patel', 'Smyth']), 'Seats 1 and 4 look alike');
  assert.equal(alikeWarning(['Smith', 'Smyth', 'Patel', 'Patil']), 'Seats 1 and 2 look alike; so do 3 and 4');
  assert.equal(alikeWarning(['Smith', 'Smyth', 'Smithe', 'Jones']), 'Seats 1, 2 and 3 look alike');   // a chain is one group
  assert.equal(alikeWarning(['Smith', 'Jones', '', '']), '');
  const draft = draftOf();
  assert.equal(formatSwitchAsks(draft), false);
  draft.rules.tossup.neg = 0;
  assert.equal(formatSwitchAsks(draft), true);
  draft.rules.tossup.neg = -5;   // put back by hand: compared by value, so nothing has changed
  assert.equal(formatSwitchAsks(draft), false);
});

// ---- Change 20: the question editor -----------------------------------------------------------------

test('change 20: starter and bonus side by side only from 900 x 700, and the Dead hint only while Dead is ticked', async () => {
  const source = await read('../view-editor.js');
  assert.match(source, /@media \(min-width: 900px\) and \(min-height: 700px\)/);
  // How tall the two columns are at 1440 x 800 is measured by the page checks (a University Challenge Starter ends at 687 px).
  assert.equal(deadHelp({ dead: false, buzzes: [] }), null);
  assert.equal(deadHelp({ dead: false, buzzes: [{ team: 0, seat: 0, result: 'neg' }] }), null);
  assert.deepEqual(deadHelp({ dead: true, buzzes: [] }), { error: false, text: 'Time called closes an open question as dead. To give such a question a correct answer, untick Dead first.' });
  assert.equal(deadHelp({ dead: true, buzzes: [{ team: 0, seat: 0, result: 'neg' }] }).error, true);
});

// ---- Change 21: the room board ------------------------------------------------------------------------

test('change 21: long names are marked, and a closed scorer page says these are the last scores', async () => {
  assert.equal(longName('Oxford Brookes University Trivia Society Second Team'), true);   // 52 characters
  assert.equal(longName('University of Edinburgh QS A'), false);   // 28: the limit
  assert.equal(longName('University of Edinburgh QS AB'), true);   // 29
  assert.equal(longName('Zoë 🦉'), false);
  const { match } = play('ukqb', ['A1 ten', 'all', 'dead', 'dead', 'dead', 'dead', 'dead'], { teams: [{ ...TEAMS[0], name: 'Oxford Brookes University Trivia Society Second Team' }, TEAMS[1]] });
  assert.deepEqual(boardModel(match).teams.map(team => team.long), [true, false]);
  assert.equal(goneLine(match, derive(match)), "The scorer's page closed or reloaded. These are the last scores, after Q6.");
  const open = play('ukqb', ['A1 ten', 'all', 'B2 neg']).match;
  assert.equal(goneLine(open, derive(open)), "The scorer's page closed or reloaded. These are the last scores, during Q2.");
  const none = play('ukqb', []).match;
  assert.equal(goneLine(none, derive(none)), "The scorer's page closed or reloaded. These are the last scores.");
  // An upright phone stacks the teams with the score at min(30vw, 17vh): 390 x 664 gives min(117, 112.88) = 112.88 px, against
  // 1.8.0's 66.3 px; 375 x 812 gives min(112.5, 138.04) = 112.5 px.
  const html = await read('../index.html');
  const upright = mediaBlock(html, '(orientation: portrait)');
  assert.match(upright, /\.board-teams \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(upright, /\.board-score \{ font-size: min\(30vw, 17vh\); \}/);
  assert.equal(Math.min(0.30 * 390, 0.17 * 664).toFixed(2), '112.88');
  assert.equal(Math.min(0.30 * 375, 0.17 * 812).toFixed(2), '112.50');
});
