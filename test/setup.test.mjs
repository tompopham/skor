import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editDistance, nearDuplicateSeats, presetUnverified, rulesSummary } from '../view-setup.js';
import { PRESETS, rulesFromPreset } from '../presets.js';

// The Format list tags a preset "Unverified" when its source says so. University Challenge's last three
// rules (no power, no bounce-backs) were checked by score arithmetic on 108 BBC episodes on 18/10/2026,
// and paired numbering is Skor's own scoresheet choice, so no preset carries the tag now.
test('University Challenge carries no Unverified tag, and its source cites the score check', () => {
  const uc = PRESETS.find(p => p.presetId === 'uc');
  assert.equal(presetUnverified(uc), false);
  assert.match(uc.source, /score/i);
  assert.match(uc.source, /Skor's own/);
});
test('a preset whose source says unverified, or verified: false, is tagged', () => {
  assert.equal(presetUnverified({ verified: true, source: 'X: unverified' }), true);
  assert.equal(presetUnverified({ verified: false, source: 'X' }), true);
  assert.deepEqual(PRESETS.filter(presetUnverified).map(p => p.presetId), []);
});

// Setup warns when two seats on one team are named almost the same (research 9, recommendation 19):
// both longer than 3 letters and no more than 2 changes apart, ignoring capitals. These are the names a
// real room types, so the check has to cope with accents, other scripts, emoji and punctuation.

// [first name, second name, warns?]
const PAIRS = [
  ['José', 'Jose', true],              // an accent dropped
  ['سارة', 'سارا', true],              // Arabic
  ['דניאל', 'דנאל', true],             // Hebrew
  ['Sam 🎉', 'Sam 🎊', true],          // an emoji is one letter
  ['Zo\u00eb K', 'Zoe K', true],
  ['Zoe\u0308 K', 'Zo\u00eb K', true],  // the same name, one typed with a combining diaeresis and one precomposed
  ['Smith, J.', 'Smith, K.', true],    // commas and full stops
  ["O'Brien", 'O’Brien', true],        // a straight and a curly apostrophe
  ['"Ace" Jones', 'Ace Jones', true],  // quotation marks
  ['Zoë', 'Zoe', false],               // too short (3 letters or fewer)
  ['דוד', 'דויד', false],              // too short
  ['José', 'Josephine', false],        // too far apart
];

test('nearDuplicateSeats gives the right answer for names with accents, other scripts, emoji and punctuation', () => {
  for (const [a, b, warns] of PAIRS) {
    const found = nearDuplicateSeats([a, b, '', '']);
    assert.deepEqual(found, warns ? [[0, 1]] : [], `${JSON.stringify(a)} and ${JSON.stringify(b)}`);
  }
});

test('the same name typed with composed and with combining accents is the same name', () => {
  // Two accents, so that counting the combining marks as letters would put the names 4 changes apart.
  assert.deepEqual(nearDuplicateSeats(['Ame\u0301lie\u0301', 'Am\u00e9li\u00e9', '', '']), [[0, 1]]);
});

test('a near-duplicate pair is found wherever the seats are, and each pair once', () => {
  assert.deepEqual(nearDuplicateSeats(['', 'Katherine', '', 'Catherine']), [[1, 3]]);
  assert.deepEqual(nearDuplicateSeats(['Katherine', 'Catherine', 'Katharine', '']), [[0, 1], [0, 2], [1, 2]]);
  assert.deepEqual(nearDuplicateSeats(['Alice', 'Bernard', 'Charlotte', 'Dmitri']), []);
});

test('nearDuplicateSeats ignores capitals and spaces round a name, and empty seats never match each other', () => {
  assert.deepEqual(nearDuplicateSeats(['  MARGARET ', 'margaret', '', '']), [[0, 1]]);
  assert.deepEqual(nearDuplicateSeats(['', '', '', '']), []);
});

test('editDistance counts a change, an addition or a drop as one, and an emoji as one letter', () => {
  assert.equal(editDistance('', ''), 0);
  assert.equal(editDistance('abc', 'abc'), 0);
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('', 'abc'), 3);
  assert.equal(editDistance('abc', ''), 3);
  assert.equal(editDistance('José', 'Jose'), 1);
  assert.equal(editDistance('Sam 🎉', 'Sam 🎊'), 1);
  assert.equal(editDistance('🎉', ''), 1);
});

// New match shows one format at a time in a dropdown, with one summary line built from the rules under it.
// The strings below were worked out by hand from each preset's values in
// presets.js, not from the function: the minus is U+2212, the separators U+00B7 and the times sign U+00D7.
const SUMMARIES = {
  ukqb: 'Starters 10, power 15, neg \u22125 \u00b7 bonus 3 \u00d7 10 \u00b7 20 questions, halftime after 10',
  acf: 'Starters 10, neg \u22125 \u00b7 bonus 3 \u00d7 10 \u00b7 20 questions, halftime after 10',
  'naqt-college': 'Starters 10, power 15, neg \u22125 \u00b7 bonus 3 \u00d7 10 \u00b7 11-minute halves',
  'naqt-hs': 'Starters 10, power 15, neg \u22125 \u00b7 bonus 3 \u00d7 10 \u00b7 10-minute halves',
  pace: 'Starters 10, power 20, no neg \u00b7 bonus 3 \u00d7 10 \u00b7 20 questions, halftime after 10',
  uc: 'Starters 10, neg \u22125 \u00b7 bonus 3 \u00d7 5 \u00b7 26-minute game',
  consensus: '4 quarters \u00b7 starters 10, no neg \u00b7 Jackpot 40, 30, 20, 10 \u00b7 Streak 5 an answer',
  gradwrite: '4 quarters \u00b7 starters 10, no neg \u00b7 Jackpot 30, 25, 15, 10 \u00b7 no Streak',
};

test('the summary line for every preset, as worked out by hand', () => {
  assert.deepEqual(Object.keys(SUMMARIES).sort(), PRESETS.map(p => p.presetId).sort(), 'every preset has a hand-worked line');
  for (const preset of PRESETS) assert.equal(rulesSummary(rulesFromPreset(preset.presetId)), SUMMARIES[preset.presetId], preset.presetId);
});

test('the summary line follows edited rules: bounce-backs, no bonuses, bonus rounds, a clock as well as a length', () => {
  const r = rulesFromPreset('ukqb');
  r.bonus.bounce = 'same';
  r.tossup.neg = -10;
  r.tossup.power = null;
  assert.equal(rulesSummary(r), 'Starters 10, neg \u221210 \u00b7 bonus 3 \u00d7 10, bounce-backs \u00b7 20 questions, halftime after 10');
  r.bonus.parts = 0;
  r.regulation = { length: 25, unit: 'bonusRounds', halftimeAfter: null };
  r.clock = { ...r.clock, countdown: { length: 630, per: 'game' } };
  assert.equal(rulesSummary(r), 'Starters 10, neg \u221210 \u00b7 no bonuses \u00b7 25 bonus rounds, 10:30 game');
  r.regulation.length = null;
  r.clock.countdown = null;
  assert.equal(rulesSummary(r), 'Starters 10, neg \u221210 \u00b7 no bonuses \u00b7 no fixed length');
});

test('a rules record from before version 2 (no clock group) still gets a line', () => {
  const r = rulesFromPreset('acf');
  delete r.clock;
  assert.equal(rulesSummary(r), SUMMARIES.acf);
});

test('an unverified preset says so at the end of its line', () => {
  const r = { ...rulesFromPreset('ukqb'), verified: false };
  assert.equal(rulesSummary(r), `${SUMMARIES.ukqb} \u00b7 Unverified`);
  assert.equal(rulesSummary({ ...rulesFromPreset('consensus'), source: 'X: unverified' }), `${SUMMARIES.consensus} \u00b7 Unverified`);
});

// Skor 1.13.0, Forget names: the button's label and the words of the box that asks first.
test('Forget names: the label counts the names, and the box says what stays', async () => {
  const { forgetLabel, forgetBody } = await import('../view-setup.js');
  assert.equal(forgetLabel(0), 'No saved names');
  assert.equal(forgetLabel(1), 'Forget saved names (1)');
  assert.equal(forgetLabel(23), 'Forget saved names (23)');
  assert.equal(forgetBody(1, false), 'This device stops offering the 1 name saved for the name boxes. Saved matches keep their names. The names of your next match are saved again.');
  assert.equal(forgetBody(23, true), 'This device stops offering the 23 names saved for the name boxes. Saved matches keep their names, and the tournament file stays (Match details, Remove). The names of your next match are saved again.');
});
