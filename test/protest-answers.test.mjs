// A protest's answer given and answer line (both boxes optional,
// the text box renamed Explanation, no list of grounds). ACF H.3 and NAQT J.9 ask only
// that a protest explain itself; MODAQ's protest dialog has "Given answer" but no answer line, and its QBJ note uses the
// reason only. The record keeps `givenAnswer` and `answerLine` only when typed, so a
// protest without them reads as an older record does, and every old match prints, exports and replays as before
// (the maintainer's private tests check that against frozen outputs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TEAMS, parseStep, testRules } from './helpers.mjs';
import { newMatch, applyAction, derive, RefusedError } from '../docs/engine.js';
import { parseBackup } from '../docs/storage.js';
import { protestText } from '../docs/protests.js';
import { protestLine } from '../docs/view-protest.js';
import { toCSV, toScoresheetHTML } from '../docs/files.js';
import { toQbj } from '../docs/qbj.js';
import { matchLink, readLink } from '../docs/link.js';

const TEAMS = [{ name: 'Team A', seats: ['A1', 'A2', 'A3', 'A4'], bench: ['Jones'], captain: null }, DEFAULT_TEAMS[1]];

function game(items = [], presetId = 'ukqb') {
  let match = newMatch({ rules: testRules(presetId), teams: TEAMS, details: {}, id: 'test', now: 0 });
  for (const item of items) {
    for (const action of typeof item === 'string' ? parseStep(item, match) : [item]) match = applyAction(match, action, match.changedAt + 1000);
  }
  return match;
}
const protest = (cycleId, given) => ({ type: 'protest', cycleId, protest: given });
const tossup = extra => ({ team: 1, player: null, part: 'tossup', points: 10, ...extra });
const codeOf = job => { try { job(); } catch (e) { if (e instanceof RefusedError) return e.code; throw e; } return undefined; };

// Q1: A1 ten, all three parts (A 40). A protest by Team B on Q1's tossup.
const played = game(['A1 ten', 'all']);
const withAnswers = game(['A1 ten', 'all', protest('c1', tossup({ text: 'Same ship, renamed', givenAnswer: 'CSS Virginia', answerLine: 'Merrimack' }))]);

test('the record keeps the answer given and the answer line only when typed', () => {
  const plain = game(['A1 ten', 'all', protest('c1', tossup({ text: 'x' }))]);
  assert.deepEqual(Object.keys(plain.cycles[0].protests[0]).sort(), ['at', 'part', 'player', 'points', 'status', 'team', 'text']);
  const blank = game(['A1 ten', 'all', protest('c1', tossup({ text: 'x', givenAnswer: '', answerLine: '   ' }))]);
  assert.deepEqual(blank.cycles[0].protests[0], plain.cycles[0].protests[0], 'blank boxes leave the record as 1.12.0 made it');
  const kept = withAnswers.cycles[0].protests[0];
  assert.equal(kept.givenAnswer, 'CSS Virginia');
  assert.equal(kept.answerLine, 'Merrimack');
  const onlyLine = game(['A1 ten', 'all', protest('c1', tossup({ answerLine: 'Merrimack' }))]).cycles[0].protests[0];
  assert.equal(onlyLine.answerLine, 'Merrimack');
  assert.equal('givenAnswer' in onlyLine, false);
});

test('an answer given or answer line that is not text is refused', () => {
  assert.equal(codeOf(() => applyAction(played, protest('c1', tossup({ givenAnswer: 7 })), 5000)), 'bad-protest');
  assert.equal(codeOf(() => applyAction(played, protest('c1', tossup({ answerLine: ['Merrimack'] })), 5000)), 'bad-protest');
  assert.equal(codeOf(() => applyAction(played, protest('c1', tossup({ givenAnswer: null })), 5000)), 'bad-protest');
});

test('a protest never changes the score, with or without answers', () => {
  assert.deepEqual(derive(withAnswers).scores, derive(played).scores);
});

test('Copy for Discord: Answer given, Answer line, then Explanation (was Reason)', () => {
  assert.equal(protestText(withAnswers, derive(withAnswers), 'c1', 0), [
    'Team A v Team B',
    'Q1 tossup',
    'Protest by Team B',
    'Answer given: CSS Virginia',
    'Answer line: Merrimack',
    'Explanation: Same ship, renamed',
    'Points at stake: 10',
    'Status: Open',
    'Score after Q1: Team A 40, Team B 0',
  ].join('\n'));
  // A protest from before 1.13.0 (no answer fields) copies its text as Explanation.
  const old = game(['A1 ten', 'all', protest('c1', tossup({ text: 'The clue was wrong' }))]);
  const lines = protestText(old, derive(old), 'c1', 0).split('\n');
  assert.ok(lines.includes('Explanation: The clue was wrong'));
  assert.ok(!lines.some(line => line.startsWith('Reason:') || line.startsWith('Answer')));
  // Answers and no explanation: no Explanation line.
  const bare = game(['A1 ten', 'all', protest('c1', tossup({ givenAnswer: 'Virginia' }))]);
  assert.deepEqual(protestText(bare, derive(bare), 'c1', 0).split('\n').slice(2, 5), ['Protest by Team B', 'Answer given: Virginia', 'Points at stake: 10']);
});

test("the sheet's protest line: unchanged without answers, labelled with them", () => {
  const old = game(['A1 ten', 'all', protest('c1', tossup({ text: 'The clue was wrong' }))]);
  assert.equal(protestLine(old, derive(old), 'c1', 0), 'Q1 tossup: Team B, 10 points at stake. Open. The clue was wrong');
  assert.equal(protestLine(withAnswers, derive(withAnswers), 'c1', 0),
    'Q1 tossup: Team B, 10 points at stake. Open. Answer given: CSS Virginia. Answer line: Merrimack. Explanation: Same ship, renamed');
  const bare = game(['A1 ten', 'all', protest('c1', tossup({ answerLine: 'Merrimack' }))]);
  assert.equal(protestLine(bare, derive(bare), 'c1', 0), 'Q1 tossup: Team B, 10 points at stake. Open. Answer line: Merrimack.');
});

test('the CSV: the 1.12.0 protest block without answers, two more columns with them', () => {
  const protestBlock = match => {
    const lines = toCSV(match, derive(match)).replace(/^\uFEFF/, '').split(/\r?\n/);
    const at = lines.findIndex(line => line.startsWith('Protest on'));
    return [lines[at], lines[at + 1]];
  };
  const old = game(['A1 ten', 'all', protest('c1', tossup({ text: 'The clue was wrong' }))]);
  assert.deepEqual(protestBlock(old), ['Protest on,Team,Player,Points at stake,Status,Text', 'Q1 tossup,Team B,,10,Open,The clue was wrong']);
  assert.deepEqual(protestBlock(withAnswers), [
    'Protest on,Team,Player,Points at stake,Status,Answer given,Answer line,Explanation',
    'Q1 tossup,Team B,,10,Open,CSS Virginia,Merrimack,"Same ship, renamed"',
  ]);
  // One protest with answers gives every protest row the two columns; a protest without them leaves them empty.
  const mixed = game(['A1 ten', 'all', protest('c1', tossup({ text: 'x' })), protest('c1', tossup({ givenAnswer: 'a, b' }))]);
  const lines = toCSV(mixed, derive(mixed)).split(/\r?\n/);
  const at = lines.findIndex(line => line.startsWith('Protest on'));
  assert.deepEqual(lines.slice(at + 1, at + 3), ['Q1 tossup,Team B,,10,Open,,,x', 'Q1 tossup,Team B,,10,Open,"a, b",,']);
});

test('the QBJ notes keep MODAQ\'s protest words and add the answers on a line of their own', () => {
  const notes = match => toQbj(match).notes.split('\n');
  const old = game(['A1 ten', 'all', protest('c1', tossup({ text: 'The clue was wrong' }))]);
  assert.deepEqual(notes(old), ['Tossup protest on tossup #1. Team "Team B" protested because of this reason: "The clue was wrong".', 'Protest status: Q1 tossup, open.']);
  assert.deepEqual(notes(withAnswers), [
    'Tossup protest on tossup #1. Team "Team B" protested because of this reason: "Same ship, renamed".',
    'Protest status: Q1 tossup, open.',
    'Protest answers: Q1 tossup, answer given "CSS Virginia", answer line "Merrimack".',
  ]);
  const bonus = game(['A1 ten', 'all', protest('c1', { team: 1, player: null, part: 2, points: 10, answerLine: 'Danube\nor Donau' })]);
  assert.ok(notes(bonus).includes('Protest answers: Q1 bonus part 2, answer line "Danube or Donau".'));
});

test('awkward answers pass through as typed and are escaped in the scoresheet', () => {
  const awkward = game(['A1 ten', 'all', protest('c1', tossup({ givenAnswer: "Zoë 🙂 O'Brien", answerLine: 'عائشة <b>', text: '' }))]);
  const d = derive(awkward);
  assert.equal(protestText(awkward, d, 'c1', 0).split('\n')[3], "Answer given: Zoë 🙂 O'Brien");
  const html = toScoresheetHTML(awkward, d);
  assert.ok(html.includes('عائشة &lt;b&gt;'));
  assert.ok(!html.includes('<b>'));
});

test('a backup file and a Send match link keep both answers', async () => {
  const read = parseBackup(JSON.stringify(withAnswers));
  assert.equal(read.ok, true);
  assert.deepEqual(read.match.cycles[0].protests[0], withAnswers.cycles[0].protests[0]);
  const sent = await readLink(await matchLink(withAnswers, 'https://example.test/skor/'));
  assert.equal(sent.ok, true);
  assert.equal(sent.match.cycles[0].protests[0].givenAnswer, 'CSS Virginia');
  assert.equal(sent.match.cycles[0].protests[0].answerLine, 'Merrimack');
});
