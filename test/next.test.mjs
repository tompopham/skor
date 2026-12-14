import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { keyToCommand } from '../keys.js';
import { isLive, formatOptions } from '../view-common.js';
import { legendRows, recentRows } from '../view-side.js';
import { sheetRows } from '../files.js';
import { ruleChangeLines, rulesDiffer } from '../view-rules.js';
import { rulesFromPreset } from '../presets.js';
import { play } from './helpers.mjs';

// Skor 1.6.0: the "Next" round of screen layout changes (numbered 6 to 15 and 22 below).
// One test per change where the change has logic outside the page; the rest is held by the page
// checks. Every number below is worked by hand from the presets: UK quizbowl starters 10, power 15, neg -5,
// bonus 3 x 10; University Challenge starters 10, neg -5, bonus 3 x 5; Consensus Jackpot 40, 30, 20, 10 and Streak 5 an answer.

const MINUS = '−';
const TEAMS = [
  { name: 'Edinburgh A', seats: ['Smith', 'Okafor', 'Zoë Brown', "O'Neill"], captain: null },
  { name: 'Oxford B', seats: ['Jones', 'Patel', 'Wright', 'Chen'], captain: null },
];
const swapSides = match => ({ ...match, display: { ...match.display, leftTeam: 1 } });

// ---- Change 7: the scoresheet as a list on a narrow screen ------------------------------------

test('change 7: a UK quizbowl sheet as list rows, built from the match, left team first', () => {
  // Q1 Smith 10 and all three parts (10 + 30 = 40 to 0). Q2 Patel negs (-5), Zoë Brown gets it with two parts (10 + 20):
  // 70 to -5. Q3 dead: 70 to -5.
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'B2 neg', 'A3 ten', 'parts 1 1 0', 'dead'], { teams: TEAMS });
  const sheet = sheetRows(match, d);
  assert.deepEqual(sheet.teams, ['Edinburgh A', 'Oxford B']);
  assert.deepEqual(sheet.rows.map(row => [row.kind, row.number, row.what, row.note, row.running, row.counted]), [
    ['cycle', 1, 'Smith 10, bonus 30', '', [40, 0], true],
    ['cycle', 2, `Patel N ${MINUS}5, Zoë Brown 10, bonus 20`, '', [70, -5], true],
    ['cycle', 3, 'Dead', '', [70, -5], true],
  ]);
  assert.deepEqual(sheetRows(swapSides(match), d).rows.map(row => row.running), [[0, 40], [-5, 70], [-5, 70]]);
  assert.deepEqual(sheetRows(swapSides(match), d).teams, ['Oxford B', 'Edinburgh A']);
});

test('change 7: University Challenge rows name the starter type; a lost turn and Dead go in the note', () => {
  // Q1 a picture starter: Okafor 10, parts got, got, missed (5 + 5): 20 to 0. Q2 Jones negs (-5) and Edinburgh A loses its
  // turn, which closes the question: 20 to -5. Q3 Smith answers wrong after the question (0) and it is marked dead.
  const { match, d } = play('uc', ['type picture', 'A2 ten', 'parts 1 1 0', 'B1 neg', 'lost A', 'A1 wrong', 'dead'], { teams: TEAMS });
  const { rows } = sheetRows(match, d);
  assert.deepEqual(rows.map(row => [row.what, row.note, row.running]), [
    ['Picture: Okafor 10, bonus 10', '', [20, 0]],
    [`Jones N ${MINUS}5`, 'Edinburgh A lost its turn', [20, -5]],
    ['Smith W 0', 'Dead', [20, -5]],
  ]);
});

test('change 7: Consensus rows name the format, the Jackpot clue and a Streak turn, and the end of a quarter is a row', () => {
  // Q1 Jackpot, the second clue (30): Smith gets it, 30 to 0. Q2 Streak: Patel names 3 answers at 5 each, 30 to 15, and the
  // Streak is over. Then the first quarter ends.
  const { match, d } = play('consensus', ['format jackpot', 'clue', 'A1 ten', 'format streak', 'streak B2 3', 'dead', 'quarter'], { teams: TEAMS });
  const { rows } = sheetRows(match, d);
  assert.deepEqual(rows.map(row => [row.kind, row.what ?? row.text, row.running ?? null]), [
    ['cycle', 'Jackpot: Smith 30 (clue 2)', [30, 0]],
    ['cycle', 'Streak: Patel S 3 (15)', [30, 15]],
    ['marker', 'End of quarter 1: 30 to 15', null],
  ]);
});

// ---- Change 8: greyed controls readable, dead fields look dead -----------------------------------

// WCAG 2 contrast: (L1 + 0.05) / (L2 + 0.05), each channel linearised.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('change 8: greyed text is #767676 on #f6f6f6 (4.2:1), boxes and dropdowns grey out too, and a reason line is #555 (6.9:1)', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const root = /:root \{([^}]*)\}/.exec(html)[1];
  const token = name => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(root)[1];
  assert.equal(token('offfg'), '#767676');
  assert.equal(token('off'), '#f6f6f6');
  // By hand: L(#767676) = 0.181, L(#f6f6f6) = 0.922, so (0.922 + 0.05) / (0.181 + 0.05) = 4.2. L(#555555) = 0.091: 6.9.
  assert.ok(Math.abs(contrast(token('offfg'), token('off')) - 4.2) < 0.02, String(contrast(token('offfg'), token('off'))));
  assert.ok(Math.abs(contrast('#555555', token('off')) - 6.9) < 0.02);
  assert.ok(contrast('#aaaaaa', '#f6f6f6') < 2.2, 'the 1.5.0 grey was 2.15:1');
  for (const selector of ['input:disabled', 'select:disabled']) {
    assert.match(html, new RegExp(`${selector}[^{]*\\{[^}]*color: var\\(--offfg\\);[^}]*background: var\\(--off\\);[^}]*border-color: #cccccc`), selector);
  }
  assert.match(html, /\.btn:disabled \.sub \{ color: var\(--muted\); \}/);
});

// ---- Change 9: keyboard hints whenever there is a mouse ----------------------------------------

const k = key => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, repeat: false, inTextField: false });

test('change 9: a result key with no seat chosen says "Choose a seat first"', () => {
  const { match, d } = play('ukqb', []);
  for (const key of ['c', 'p', 'n', 'w']) assert.deepEqual(keyToCommand(k(key), { selected: null, keysOn: true }, d, match), { hint: 'Choose a seat first' }, key);
  assert.equal(keyToCommand(k('c'), { selected: null, keysOn: false }, d, match), null, 'keys off: nothing');
  const bonus = play('ukqb', ['A1 ten']);
  assert.equal(keyToCommand(k('c'), { selected: null, keysOn: true }, bonus.d, bonus.match), null, 'in a bonus C does nothing');
  const streak = play('consensus', ['format streak']);
  assert.equal(keyToCommand(k('c'), { selected: null, keysOn: true }, streak.d, streak.match), null, 'a Streak is scored by turns');
});

test('change 9: the Keys list greys the rows that do nothing at this stage, and Redo is one chord', () => {
  const live = (match, d, opts = { canUndo: false, canRedo: false }) => legendRows(match, d, opts).filter(row => row.live).map(row => row.keys);
  const start = play('ukqb', []);
  const rows = legendRows(start.match, start.d, { canUndo: false, canRedo: false });
  assert.deepEqual(rows.map(row => [row.keys, row.text]).slice(-3), [['Ctrl/Cmd+Z', 'Undo'], ['Ctrl/Cmd+Shift+Z', 'Redo'], ['Esc', 'Cancel']]);
  assert.deepEqual(live(start.match, start.d), ['1–4, 5–8', 'P', 'C', 'N', 'W', 'Space', '[  ]', 'G', 'Esc']);
  const bonus = play('ukqb', ['A1 ten']);
  assert.deepEqual(live(bonus.match, bonus.d, { canUndo: true, canRedo: false }), ['J K L', 'A', 'Enter', 'G', 'Ctrl/Cmd+Z']);
  const ended = play('ukqb', ['A1 ten', 'all', 'end']);
  assert.deepEqual(live(ended.match, ended.d, { canUndo: true, canRedo: true }), ['Ctrl/Cmd+Z', 'Ctrl/Cmd+Shift+Z']);
});

// ---- Change 10: Home says "in progress" only of a live match ------------------------------------

test('change 10: a match is live until it has ended', () => {
  assert.equal(isLive(null), false);
  assert.equal(isLive(play('ukqb', []).match), true);
  assert.equal(isLive(play('ukqb', ['A1 ten', 'all']).match), true);
  assert.equal(isLive(play('ukqb', ['A1 ten', 'all', 'end']).match), false);
});

// ---- Change 11: the trivia Format box reads "Format: Normal" when closed -------------------------

test('change 11: each trivia format is offered as "Format: <name>", less Streak where the rules have none', () => {
  const consensus = formatOptions(rulesFromPreset('consensus'));
  assert.deepEqual(consensus.slice(0, 5), [['normal', 'Format: Normal'], ['doubleJump1', 'Format: Double Jump 1st'], ['doubleJump2', 'Format: Double Jump 2nd'], ['jackpot', 'Format: Jackpot'], ['streak', 'Format: Streak']]);
  assert.equal(consensus.length, 12);
  assert.ok(!formatOptions(rulesFromPreset('gradwrite')).some(([key]) => key === 'streak'));
});

// ---- Change 12: Recent questions as two-line rows -----------------------------------------------

test('change 12: a recent row reads "Q2" and "40 : −5", newest first, left team first', () => {
  // Q1 Smith 10 and all parts: 40 to 0. Q2 Jones negs, dead: 40 to -5.
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'B1 neg', 'dead'], { teams: TEAMS });
  assert.deepEqual(recentRows(match, d).map(row => [row.q, row.run, row.what]), [
    ['Q2', `40 : ${MINUS}5`, 'Jones neg, dead'],
    ['Q1', '40 : 0', 'Smith 10, bonus 30'],
  ]);
  assert.deepEqual(recentRows(swapSides(match), d).map(row => row.run), [`${MINUS}5 : 40`, '0 : 40']);
});

test('change 12: only the last ten questions are listed', () => {
  const steps = Array.from({ length: 12 }, () => 'dead');
  const { match, d } = play('ukqb', steps);
  assert.deepEqual(recentRows(match, d).map(row => row.q), ['Q12', 'Q11', 'Q10', 'Q9', 'Q8', 'Q7', 'Q6', 'Q5', 'Q4', 'Q3']);
});

// ---- Change 13: Review changes lists the rules that changed ------------------------------------

test('change 13: the rules that changed, in the order of the Rules screen, with their old and new values', () => {
  const before = rulesFromPreset('ukqb');
  const after = structuredClone(before);
  assert.deepEqual(ruleChangeLines(before, after), []);
  assert.equal(rulesDiffer(before, after), false);
  after.regulation.halftimeAfter = 99;
  assert.deepEqual(ruleChangeLines(before, after), ['Halftime after: 10 to 99']);
  after.tossup.neg = -10;
  after.tossup.power = null;
  after.bonus.bounce = 'same';
  after.clock.countdown = { length: 660, per: 'half' };
  after.clock.timeoutsPerTeam = null;
  assert.deepEqual(ruleChangeLines(before, after), [
    'Powers: 15 to off',
    `Neg: first team, wrong interruption: ${MINUS}5 to ${MINUS}10`,
    'Bounce-backs: off to same value as a part',
    'Halftime after: 10 to 99',
    'Countdown: off to 11 minutes a half',
    'Timeouts a team: 1 to no limit',
  ]);
  assert.equal(rulesDiffer(before, after), true);
});

test('change 13: a record with no clock rules is not "changed" by the defaults the screen fills in', () => {
  const before = rulesFromPreset('ukqb');
  delete before.clock;
  const after = structuredClone(before);
  after.clock = { countdown: null, timeoutSeconds: 30, timeoutsPerTeam: null, source: '' };   // what defaultClockRules() gives
  assert.equal(rulesDiffer(before, after), false);
  assert.deepEqual(ruleChangeLines(before, after), []);
});

test('change 13: trivia rules list the Jackpot values and Streak', () => {
  const before = rulesFromPreset('consensus');
  const after = structuredClone(before);
  after.trivia.jackpot[1] = 35;
  after.trivia.streak = null;
  assert.deepEqual(ruleChangeLines(before, after), ['Jackpot clues: 40, 30, 20, 10 to 40, 35, 20, 10', 'Streak (points an answer): 5 to off']);
});
