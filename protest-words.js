// The words of protests and thrown-out questions: a protest's line, a thrown-out question's line, the question words they
// share and the bonus bounds line. Pure functions of the record and derive(), with no screen code, so files.js uses them for the
// scoresheet, its file and the CSV and they run under Node. view-protest.js re-exports them for the screens, which also take
// them from there; protests.js holds the record's side (the handlers, the statuses and the typed words) and cannot hold these,
// because it may not import engine.js, which they need to score a thrown-out bonus set.

import { derive } from './engine.js';
import { lineupsOf, playerName } from './lineup.js';
import { STATUS_WORDS, protestWords } from './protests.js';
import { isCorrect, teamName } from './util.js';

const RESULT_WORDS = { power: 'power', ten: '10', neg: 'neg', wrong: 'wrong' };
// A line as pieces: ['name', text] for a name or the typed words (the files isolate and escape those) and ['text', text]
// for the rest, so the plain line is the pieces joined.
const plain = pieces => pieces.map(([, text]) => text).join('');
const joined = (segments, between) => segments.flatMap((segment, i) => (i === 0 ? segment : [['text', between], ...segment]));

// "Q14 tossup" or "Q14 bonus 12, part 2" (no number when the cycle has none): the question words of protestText's third line.
export const questionWords = (dc, part) => (part === 'tossup'
  ? `Q${dc.number} tossup`
  : `Q${dc.number} bonus${dc.bonusNumber === null ? '' : ` ${dc.bonusNumber}`}, part ${part}`);

// "Replacement bonus: floor 10, ceiling 20" from a cycle's replacementBounds, or '' when it has none.
export const boundsWords = bounds => (bounds ? `Replacement bonus: floor ${bounds.floor}, ceiling ${bounds.ceiling}` : '');

// Every protest in the record, in question order: { cycleId, index, protest }.
export const allProtests = match => match.cycles.flatMap(cycle => (cycle.protests ?? []).map((protest, index) => ({ cycleId: cycle.id, index, protest })));

// A protest's line: "Q14 tossup: Team A (Smith), 10 points at stake. Open. The reason", with " (Smith)" left out
// when no player is named and the reason when there is none. From 1.13.0 a protest with an answer given or an answer line adds
// "Answer given: X." and "Answer line: Y." after the status, and its reason is then labelled "Explanation: ", so it cannot be read as
// part of the answer line; a protest with neither (every one saved before 1.13.0) prints exactly as before. [] when the cycle or
// the protest is not there.
export function protestPieces(match, d, cycleId, index) {
  const dc = d.cycles.find(c => c.id === cycleId);
  const given = match.cycles.find(c => c.id === cycleId)?.protests?.[index];
  if (!dc || !given) return [];
  const who = playerName(match, given.team, given.player);
  const { answer, line, explanation } = protestWords(given);
  const answered = answer !== '' || line !== '';
  return [
    ['text', `${questionWords(dc, given.part)}: `], ['name', teamName(match, given.team)],
    ...(who === '' ? [] : [['text', ' ('], ['name', who], ['text', ')']]),
    ['text', `, ${given.points} ${given.points === 1 ? 'point' : 'points'} at stake. ${STATUS_WORDS[given.status] ?? given.status}.`],
    ...(answer === '' ? [] : [['text', ' Answer given: '], ['name', answer], ['text', '.']]),
    ...(line === '' ? [] : [['text', ' Answer line: '], ['name', line], ['text', '.']]),
    ...(explanation === '' ? [] : [['text', answered ? ' Explanation: ' : ' '], ['name', explanation]]),
  ];
}
export const protestLine = (match, d, cycleId, index) => plain(protestPieces(match, d, cycleId, index));

// What a thrown-out bonus set scored: the controlling team's own parts (or its typed total), the other team's bounce-backs and the
// sweep reward, worked out by the engine. A set is a fact from the moment it was thrown out, so it is scored on its own, on a copy of
// the match holding one blank question that a made-up correct buzz has answered and that carries this set; nothing on the cycle as it
// is now (a tossup thrown out since, an edit that took the correct buzz away) can change the figure. The made-up buzz is team 0's,
// which is the same as the real team's: the figure adds both teams' parts, so it does not depend on who controlled the set.
// 0 for a set that is not there.
function setWorth(match, set) {
  if (!set) return 0;
  const cycle = {
    id: 'c1', type: 'normal', format: 'normal', clue: 0, streak: [], eligible: null, buzzes: [{ team: 0, seat: 0, result: 'ten' }],
    lostTurn: [], dead: false, noBonus: false, bonus: set, bonusNumberOverride: null, allowAfterTime: null, note: '', protests: [], thrownOut: [],
  };
  const scored = derive({ ...match, markers: [], clock: [], cycles: [cycle] }).cycles[0];
  return [...scored.ownBonus, ...scored.bounce, ...scored.reward].reduce((sum, points) => sum + points, 0);
}

function buzzWords(rules, buzz, format) {
  const word = RESULT_WORDS[buzz.result] ?? buzz.result;
  if (format !== 'jackpot') return word;
  const clue = buzz.clue ?? 0;
  return isCorrect(buzz) ? `jackpot clue ${clue + 1} (${rules.trivia?.jackpot?.[clue] ?? word})` : `jackpot clue ${clue + 1}, ${word}`;
}

// The words after "Thrown out: " for one entry of a cycle's `thrownOut`, as pieces. A bonus throw-out: "bonus 20", then ", part 2
// went wrong" when a part was named. A tossup throw-out: the original's entries that were not kept, worded as the sheet words
// them (the player who sat in the seat that question and the result, "<team> lost its turn", "dead"), then "bonus 30" when its
// bonus was played. A kept team's buzz and lost turn show only on the live line; with nothing else entered the words are "the tossup".
function thrownOutWords(match, entry, lineup) {
  const { original, keepTeam = null, badPart = null } = entry;
  if (entry.part === 'bonus') return [['text', `bonus ${setWorth(match, original?.bonus)}${badPart === null ? '' : `, part ${badPart} went wrong`}`]];
  const buzzes = original?.buzzes ?? [];
  const sitter = (team, seat) => playerName(match, team, lineup[team][seat]) || `seat ${seat + 1}`;
  const streakValue = match.rules.trivia?.streak ?? 0;
  const segments = [
    ...buzzes.filter(b => b.team !== keepTeam).map(b => [['name', sitter(b.team, b.seat)], ['text', ` ${buzzWords(match.rules, b, original.format)}`]]),
    ...(original?.streak ?? []).map(s => [['name', sitter(s.team, s.seat)], ['text', ` streak ${s.answers}${s.wrong ? ', wrong' : ` (${s.answers * streakValue})`}`]]),
    ...(original?.lostTurn ?? []).filter(team => team !== keepTeam).map(team => [['name', teamName(match, team)], ['text', ' lost its turn']]),
    ...(original?.dead ? [[['text', 'dead']]] : []),
  ];
  if (original?.bonus && !original.noBonus && buzzes.some(isCorrect)) segments.push([['text', `bonus ${setWorth(match, original.bonus)}`]]);
  return segments.length === 0 ? [['text', 'the tossup']] : joined(segments, ', ');
}

// One line a thrown-out entry, in question order: { cycleId, number, entryIndex, pieces, text }, `text` being "Thrown out: ...".
export function thrownOutLines(match, d) {
  const lineups = lineupsOf(match);
  return match.cycles.flatMap((cycle, at) => (cycle.thrownOut ?? []).map((entry, entryIndex) => {
    const pieces = [['text', 'Thrown out: '], ...thrownOutWords(match, entry, lineups[at])];
    return { cycleId: cycle.id, number: d.cycles[at].number, entryIndex, pieces, text: plain(pieces) };
  }));
}
