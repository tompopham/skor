// The edit actions: Save, Delete, Insert and a note in the cycle editor, and Edit rules, with ruleChangeDiff, which shows the
// scores a rule change would move. They may be used at any time, after the end of the match too. Later cycles are never removed:
// anything an edit makes impossible in them is flagged by derive() (cycleFlags, and 'after-end' from matchFlow).

import { isTossupNumber, isWord } from './packet-match.js';
import { bareSet, cycleIndex, RefusedError } from './record.js';
import { isObject, isTeam } from './util.js';
import { answered, blankCycle, formatOf, nextCycleId, PART_RESULTS, teamsOf } from './engine-core.js';
import {
  checkBonusNumber, checkBuzz, checkFormat, checkOffered, checkPartCount, checkPassRest, checkSplitSeats, checkStarterType,
  checkStreakTurn, checkTeamTurn, checkTotal, refuseIfAnswered, slotOf,
} from './engine-refuse.js';
import { derive } from './engine-derive.js';

// A Jackpot clue: a whole number from 0 to the last clue.
function checkClue(match, clue) {
  const last = match.rules.trivia.jackpot.length - 1;
  if (!(Number.isInteger(clue) && clue >= 0 && clue <= last)) throw new RefusedError('bad-action', `a Jackpot clue runs from 0 to ${last}`);
  return clue;
}

const badCycle = detail => new RefusedError('bad-action', detail);

// A replacement's starter type, format, Split seats and Jackpot clue; returns the format it plays as. `value` reads a field of
// the given cycle, or the blank cycle's default.
function checkedKind(match, cycle, given, value) {
  cycle.type = value('type');
  if (cycle.type !== 'normal') checkStarterType(match, cycle.type);
  cycle.format = value('format');
  if (cycle.format !== 'normal') checkFormat(match, cycle.format);
  const format = formatOf(cycle, match.rules);
  if (format === 'split') cycle.eligible = checkSplitSeats(match, given.eligible, slotOf(match, cycle));
  if (format === 'jackpot') cycle.clue = checkClue(match, value('clue'));
  return format;
}

// A replacement's flags and typed fields: dead, noBonus, allowAfterTime, the note, the bonus number and, in packet mode
// (1.14.0), a typed tossup number, kept only when there is one. Kept with no packet too, as a word is, since a match sent by
// link keeps its words and numbers but not the packet's text.
function checkedFlags(cycle, given, value) {
  for (const key of ['dead', 'noBonus']) {
    if (typeof value(key) !== 'boolean') throw badCycle(`${key} must be true or false`);
    cycle[key] = value(key);
  }
  if (![null, true].includes(value('allowAfterTime'))) throw badCycle('allowAfterTime must be true or null');
  cycle.allowAfterTime = value('allowAfterTime');
  if (typeof value('note') !== 'string') throw badCycle('a note must be text');
  cycle.note = value('note');
  checkBonusNumber(value('bonusNumberOverride'));
  cycle.bonusNumberOverride = value('bonusNumberOverride');
  const typedTossup = given.tossupNumberOverride ?? null;
  if (typedTossup !== null) {
    if (!isTossupNumber(typedTossup)) throw badCycle('a tossup number is a whole number from 1 to 999');
    cycle.tossupNumberOverride = typedTossup;
  }
}

// The list a replacement gives under `key`, every entry of it fitting `fits`.
function checkedList(value, key, fits) {
  if (!Array.isArray(value(key)) || !value(key).every(fits)) throw badCycle(`${key} must be a list of entries`);
  return value(key);
}

// A given buzz's packet-mode word (1.14.0) and the tossup it was read for, checked.
function checkedWord(buzz) {
  if (!isWord(buzz.word)) throw badCycle('a buzz word is a whole number from 0');
  const entered = { word: buzz.word };
  if ((buzz.wordTossup ?? null) !== null) {
    if (!isTossupNumber(buzz.wordTossup)) throw badCycle('a word\'s tossup is a whole number from 1 to 999');
    entered.wordTossup = buzz.wordTossup;
  }
  return entered;
}

// A given buzz as the record keeps it, checked with live play's refusals against the cycle so far.
function checkedBuzz(match, cycle, format, given) {
  const entered = { team: given.team, seat: given.seat, result: given.result };
  if (format === 'jackpot') entered.clue = checkClue(match, given.clue ?? cycle.clue);   // as a live buzz takes the clue being read
  if ((given.word ?? null) !== null) Object.assign(entered, checkedWord(given));
  checkBuzz(match, cycle, entered);
  return entered;
}

// A replacement's buzzes, Streak turns and lost turns, checked one at a time as if entered in that order, lost turns last,
// since a team may lose its turn before the other team answers.
function checkedEntries(match, cycle, format, value) {
  for (const given of checkedList(value, 'buzzes', isObject)) cycle.buzzes.push(checkedBuzz(match, cycle, format, given));
  for (const s of checkedList(value, 'streak', isObject)) {
    const turn = { team: s.team, seat: s.seat, answers: s.answers, wrong: s.wrong ?? false };
    checkStreakTurn(match, cycle, turn);
    cycle.streak.push(turn);
  }
  for (const team of checkedList(value, 'lostTurn', t => isTeam(t, match))) {
    checkTeamTurn(cycle, team, match.teams[team].name, format);
    cycle.lostTurn.push(team);
  }
}

// A replacement cycle, checked on its own with live play's refusals and copied into the record's
// shape: a missing field takes its default, unknown fields are dropped, and the Jackpot clue and
// Split seats are kept only for their own formats, as the format action does. The Double Jump lock and jail
// rest on earlier cycles, so derive() flags them instead of a refusal here.
function checkedCycle(match, id, given) {
  if (!isObject(given)) throw badCycle('a cycle must be an object');
  if (given.id !== undefined && given.id !== id) throw badCycle(`cycle ${id} keeps its id`);
  const cycle = blankCycle(id);
  const value = key => given[key] ?? cycle[key];
  const format = checkedKind(match, cycle, given, value);
  checkedFlags(cycle, given, value);
  checkedEntries(match, cycle, format, value);
  if (cycle.dead) refuseIfAnswered(cycle);
  cycle.bonus = checkedBonus(match, cycle, value('bonus'));
  return cycle;
}

// What the controlling team's mark on a stored part may be: 'passed' and 'unheard' as well.
const CTRL_MARKS = ['got', 'missed', 'passed', 'unheard', null];

// The set a replacement cycle carries. Only a correct starter that carries a bonus has one, and
// such a starter given none gets a bare set, as a correct buzz opens. The set meets the bonus
// actions' refusals under the match's rules, and passedRest is worked out from its parts.
function checkedBonus(match, cycle, given) {
  const carries = answered(cycle) && !cycle.noBonus;
  const count = match.rules.bonus.parts;
  if (given === null) return carries && count > 0 ? bareSet(count) : null;
  if (!carries) {
    throw new RefusedError('no-open-bonus', answered(cycle) ? 'this starter carries no bonus' : 'a bonus needs a correct starter');
  }
  if (!isObject(given) || !Array.isArray(given.parts) || !given.parts.every(isObject)) {
    throw new RefusedError('bad-action', 'a bonus needs a list of parts');
  }
  checkPartCount(given.parts.length, count);
  const parts = given.parts.map((p, index) => {
    const entry = { ctrl: p.ctrl ?? null, other: p.other ?? null };
    if (!CTRL_MARKS.includes(entry.ctrl) || !PART_RESULTS.includes(entry.other)) {
      throw new RefusedError('bad-action', `part ${index + 1} has a mark that is not got, missed, passed, unheard or none`);
    }
    if (entry.ctrl === 'passed') checkPassRest(match);
    if (entry.other !== null) checkOffered(entry, match.rules, index);
    return entry;
  });
  const set = { parts, total: given.total ?? null, passedRest: parts.some(p => p.ctrl === 'passed') };
  if (set.total !== null) {
    checkTotal(match, set, set.total);
    if (parts.some(p => p.ctrl !== null || p.other !== null)) {
      throw new RefusedError('bad-action', 'a typed total stands instead of the part marks, so a set has one or the other');
    }
  }
  return set;
}

// Save in the cycle editor: the cycle is replaced, keeping its id, its place, its times and its protests
// and thrown-out questions: the replacement's own openedAt, closedAt, protests and thrownOut are ignored.
export function replaceCycle(match, { cycleId, cycle }) {
  const index = cycleIndex(match, cycleId);
  const { openedAt = null, closedAt = null, protests = [], thrownOut = [] } = match.cycles[index];
  match.cycles[index] = { ...checkedCycle(match, cycleId, cycle), openedAt, closedAt, protests, thrownOut };
}

// Delete: a marker on the deleted cycle moves to the cycle before, or goes if there is none. A timeout, a swap
// and a session's move are the exceptions: they happened, so they stay, now before the first question.
export function deleteCycle(match, { cycleId }) {
  const index = cycleIndex(match, cycleId);
  match.cycles.splice(index, 1);
  const before = match.cycles[index - 1]?.id;
  match.markers = match.markers.flatMap(marker => {
    if (marker.afterCycleId !== cycleId) return [marker];
    if (before !== undefined) return [{ ...marker, afterCycleId: before }];
    return ['timeout', 'sub', 'move'].includes(marker.type) ? [{ ...marker, afterCycleId: null }] : [];
  });
}

// Insert: a dead cycle with a new id before the one named, with no times. Markers stay after
// their own cycles, so they move with them. The screen then opens the new cycle in the editor.
export function insertCycle(match, { beforeCycleId }) {
  const index = cycleIndex(match, beforeCycleId);
  const cycle = blankCycle(nextCycleId(match));
  cycle.dead = true;
  match.cycles.splice(index, 0, cycle);
}

export function note(match, { cycleId, text }) {
  const cycle = match.cycles[cycleIndex(match, cycleId)];
  if (typeof text !== 'string') throw new RefusedError('bad-action', 'a note must be text');
  cycle.note = text;
}

// New rules must keep the Rules shape, so that derive() can read every group; the values
// themselves are the setup screen's to check.
const RULE_GROUPS = ['tossup', 'starterTypes', 'bonus', 'regulation'];
function checkRules(rules) {
  const fits = isObject(rules) && RULE_GROUPS.every(group => isObject(rules[group]))
    && (rules.trivia === null || (isObject(rules.trivia) && Array.isArray(rules.trivia.jackpot)));
  if (!fits) throw new RefusedError('bad-action', 'rules need tossup, starterTypes, bonus and regulation, and trivia rules or null');
}

// Edit rules: the match keeps its own full copy of the new rules, and derive() reworks every
// score from them. The screen first shows ruleChangeDiff() and asks.
export function setRules(match, { rules }) {
  checkRules(rules);
  match.rules = structuredClone(rules);
  if (match.teams.length > 2) match.rules.bonus.bounce = null;   // no bounce-backs above two teams
}

// The scores a rule change would move: one entry per team
// whose score changes, labelled with the team's name, before and after. Nothing is changed.
export function ruleChangeDiff(match, newRules) {
  checkRules(newRules);
  const before = derive(match).scores;
  const after = derive({ ...match, rules: newRules }).scores;
  return teamsOf(match).filter(t => before[t] !== after[t])
    .map(t => ({ label: match.teams[t].name, before: before[t], after: after[t] }));
}
