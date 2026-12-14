// The refusals a live entry and the cycle editor share: a buzz, a lost turn, a Streak turn, Split seats, a starter type, a
// format, the bonus rules and the match-state checks. Each check throws a RefusedError and changes nothing.

import { lineupAt } from './lineup.js';
import { isSession, seatCount } from './session.js';
import { RefusedError } from './record.js';
import { isTeam, teamWords } from './util.js';
import {
  answered, bounceOn, CORRECT, formatOf, FORMATS, isOffered, isSeat, lastSeat, powersOn, RESULTS, STARTER_TYPES, teamOut,
  triedClue,
} from './engine-core.js';

// Where a cycle stands among the match's (its index), or the number of cycles, the next one's place, when it
// is not among them. The line-up is worked out for that place.
export const slotOf = (match, cycle) => {
  const index = match.cycles.findIndex(c => c.id === cycle.id);
  return index < 0 ? match.cycles.length : index;
};

// Whether somebody sits in a seat in the cycle at `index`: a named starter, or a player swapped in.
const seatFilled = (match, index, team, seat) => lineupAt(match, index)[team][seat] !== null;

function checkSeatNamed(match, index, team, seat) {
  if (!seatFilled(match, index, team, seat)) throw new RefusedError('empty-seat', `${match.teams[team].name} has nobody in seat ${seat + 1}`);
}

// A team with no turn left on the question. Shared by buzzes, lost turns and Streak turns.
export function checkTeamTurn(cycle, team, name, format) {
  if (cycle.lostTurn.includes(team)) throw new RefusedError('team-lost-turn', `${name} has lost its turn on this question`);
  if (!teamOut(cycle, team, format)) return;
  if (format === 'jackpot') throw new RefusedError('jackpot-twice', `${name} has answered this Jackpot twice`);
  throw new RefusedError('team-already-buzzed', `${name} has already had its turn on this question`);
}

// The refusals for a buzz that rest on its own cycle alone: the starter refusals, a buzz
// from an empty seat, and the trivia formats' own rules. `clue` is the Jackpot clue it answers.
// Jail and the Double Jump lock rest on earlier cycles: see checkCarried.
export function checkBuzz(match, cycle, { team, seat, result, clue }) {
  if (!isTeam(team, match) || !isSeat(seat, match) || !RESULTS.includes(result)) {
    throw new RefusedError('bad-action', `a buzz needs ${teamWords(match)}, seat 0 to ${lastSeat(match)} and a result of ${RESULTS.join(', ')}`);
  }
  const { name } = match.teams[team];
  checkSeatNamed(match, slotOf(match, cycle), team, seat);
  if (result === 'power' && !powersOn(match.rules)) throw new RefusedError('powers-off', 'these rules have no powers');
  const format = formatOf(cycle, match.rules);
  if (format === 'streak') throw new RefusedError('use-streak', 'a Streak is scored by turns, not buzzes');
  if (answered(cycle)) {
    if (CORRECT.includes(result)) {
      throw new RefusedError('second-correct', 'this starter has already been answered correctly');
    }
    throw new RefusedError('buzz-after-correct', 'nobody can buzz after a correct answer');
  }
  if (format === 'split' && !(cycle.eligible?.[team] ?? []).includes(seat)) {
    throw new RefusedError('not-on-this-set', `${name} did not put seat ${seat + 1} on this set`);
  }
  checkTeamTurn(cycle, team, name, format);
  if (format === 'jackpot' && triedClue(cycle, team, clue)) {
    throw new RefusedError('clue-already-tried', `${name} has already answered on clue ${clue + 1}`);
  }
}

// The refusals that rest on earlier cycles: the Double Jump lock and Jailbreak's jail. `seat` is
// null for a lost turn, refused only when the whole team is in jail. An edited cycle meets these
// as derive()'s flags instead.
export function checkCarried(match, entry, team, seat) {
  const { name } = match.teams[team];
  if (entry.lockedOut[team]) throw new RefusedError('double-jump-locked', `only the team that got the first half may answer, not ${name}`);
  if (seat === null ? entry.jailedOut[team] : entry.jailed[team][seat]) {
    throw new RefusedError('jailed', seat === null ? `every player on ${name} is in jail` : `${name}'s seat ${seat + 1} is in jail`);
  }
}

// Split seats: for each team one or two of its seats, all filled in the cycle at `index`, so a short team can
// play. In a buzzer session (1.15.0) any number of a team's places, at least one, Other among them if
// ticked. Returns them as a sorted copy.
export function checkSplitSeats(match, eligible, index) {
  const most = isSession(match) ? seatCount(match) : 2;
  const fits = Array.isArray(eligible) && eligible.length === 2 && eligible.every((seats, team) =>
    Array.isArray(seats) && seats.length >= 1 && seats.length <= most && new Set(seats).size === seats.length
    && seats.every(seat => isSeat(seat, match) && seatFilled(match, index, team, seat)));
  if (!fits) {
    throw new RefusedError('split-seats', isSession(match) ? 'a Split needs at least one player from each team' : 'a Split needs one or two named seats from each team');
  }
  return eligible.map(seats => [...seats].sort((a, b) => a - b));
}

// A Streak turn's refusals; `cycle` is the open cycle, or null.
export function checkStreakTurn(match, cycle, { team, seat, answers, wrong }) {
  if (!cycle || formatOf(cycle, match.rules) !== 'streak') throw new RefusedError('not-a-streak', 'the open question is not a Streak');
  if (!isTeam(team, match) || !isSeat(seat, match) || !Number.isInteger(answers) || answers < 0 || typeof wrong !== 'boolean') {
    throw new RefusedError('bad-action', `a Streak turn needs ${teamWords(match)}, seat 0 to ${lastSeat(match)}, a whole number of answers and wrong true or false`);
  }
  checkSeatNamed(match, slotOf(match, cycle), team, seat);
  checkTeamTurn(cycle, team, match.teams[team].name, 'streak');
}

export function refuseIfAnswered(cycle) {
  if (cycle && answered(cycle)) throw new RefusedError('starter-answered', 'this starter has been answered correctly');
}

// A starter type the rules allow. Shared by the starter type action and the cycle editor.
export function checkStarterType(match, kind) {
  if (!match.rules.starterTypes.on) throw new RefusedError('starter-types-off', 'these rules have no picture or music starters');
  if (!STARTER_TYPES.includes(kind)) throw new RefusedError('bad-action', `no starter type called ${kind}`);
}

// A question format the rules allow. Shared by the format action and the cycle editor.
export function checkFormat(match, format) {
  const { trivia } = match.rules;
  if (!trivia) throw new RefusedError('trivia-off', 'question formats are for trivia rules only');
  if (!Object.hasOwn(FORMATS, format)) throw new RefusedError('unknown-format', `there is no format called ${format}`);
  if (format === 'streak' && trivia.streak == null) throw new RefusedError('format-not-in-rules', 'these rules have no Streak');
}

// The bonus refusals, shared by the bonus actions and the cycle editor.
// - A set has no more parts than `limit`: the open set's own count, or the rules' for an edited set.
export function checkPartCount(count, limit) {
  if (count > limit) throw new RefusedError('too-many-parts', `a set has at most ${limit} part${limit === 1 ? '' : 's'} here`);
}
// - The other team marks only a part offered to it.
export function checkOffered(part, rules, index) {
  if (!isOffered(part, rules)) throw new RefusedError('part-not-offered', `part ${index + 1} has not gone over to the other team`);
}
// - Passing the rest of a set only where the rules allow it.
export function checkPassRest(match) {
  if (!match.rules.bonus.passRest) throw new RefusedError('pass-rest-off', 'these rules do not allow passing the rest of a set');
}
// - A typed total: never with bounce-backs, a whole number, from 0 to the set's full value.
export function checkTotal(match, bonus, points) {
  if (bounceOn(match.rules)) throw new RefusedError('total-not-with-bounce', 'a typed total cannot be used with bounce-backs');
  if (!Number.isInteger(points)) throw new RefusedError('bad-action', 'a bonus total must be a whole number');
  const max = bonus.parts.length * match.rules.bonus.partValue;
  if (points < 0 || points > max) throw new RefusedError('total-out-of-range', `a total for this set runs from 0 to ${max}`);
}
// - A hand-corrected bonus number: a whole number from 1 up, or null for none.
export function checkBonusNumber(number) {
  if (number !== null && !(Number.isInteger(number) && number >= 1)) {
    throw new RefusedError('bad-action', 'a bonus number must be a whole number from 1 up');
  }
}

export function checkNotEnded(phase) {
  if (phase.ended) throw new RefusedError('match-ended', 'the match has ended');
}

export function checkInRegulation(phase) {
  if (phase.regulationOver) throw new RefusedError('regulation-over', 'regulation is over');
}

// Sudden death between the teams level at the top (1.24.0): the others are out of it. Only with more than two teams, where
// derive() names the teams in its overtime phase.
export function checkInTiebreak(match, phase, team) {
  const among = phase.overtime?.teams;
  if (!among || among.includes(team)) return;
  const names = among.map(t => match.teams[t].name || `Team ${'ABCD'[t]}`);
  throw new RefusedError('not-in-tiebreak', `Only ${names.slice(0, -1).join(', ')} and ${names.at(-1)} are in sudden death`);
}
