// The match engine: the match record, the actions that change it, the entries it refuses, and
// derive(), which works out scores and the open state from the record alone. Nothing derived is
// ever stored (spec section 4: the record is the only truth), so editing any cycle stays safe.
// No screen code lives here, so every rule can be tested in Node.
// Time (v2 3.1) is recorded here and worked out in clock.js: this file only stamps the cycles, keeps the
// clock's start and stop list and places the timeout markers. engine.js imports clock.js, never the reverse.
// Substitutions (v2 4) are recorded here (the bench, the swap markers and their refusals) and worked out in
// lineup.js: who sits where in each question, and which swap windows are open. lineup.js imports derive()
// from here for swapWindow() alone; neither file calls the other while it loads.
// Protests and thrown-out questions (v2 5) are recorded here (the two lists on each cycle, the actions, the
// flag and the bonus numbering) and worked out in protests.js, which imports this file for RefusedError, bareSet
// and cycleIndex, used only inside functions, so the two importing each other is safe in either order.
// Buzzer sessions (SPEC-partB 6, 1.12.0) live in session.js: the 11 places a team (seatCount), and the move and Add player
// actions, which this file lists with the swaps. A game has no `session` field, so nothing here changes for one.
// Packet mode (SPEC-partB 5, 1.14.0) lives in packet-match.js: the packet a match keeps (`packet`, copied in by newMatch),
// a buzz's `word`, a cycle's `tossupNumberOverride`, and the 'word' and 'tossupNumber' actions, which this file lists. A match
// with no packet has none of these fields, so nothing here changes for one.

import { clockRunning, defaultClockRules } from './clock.js';
import { defaultSubsRules, inWindow, lineupAt, lineupsOf, playerName, playersOf, subsRules } from './lineup.js';
import { addProtest, keepsRecord, readBonuses, replacementBounds, replacementMissing, setProtestStatus, throwOut } from './protests.js';
import { addPlayer, checkSessionSub, isSession, jailPlaces, movePlayer, OTHER_PLACE, paddedSeats, seatCount, sessionBreakOf, sessionRows, strandedMoveText, strandedArrivalText, strandedBuzzText } from './session.js';
import { checkBonusRead, checkPowerWord, checkWord, isTossupNumber, isWord, markWord, setTossupNumber, tossupNumbers } from './packet-match.js';

const RESULTS = ['power', 'ten', 'neg', 'wrong'];
const CORRECT = ['power', 'ten'];
const STARTER_TYPES = ['normal', 'picture', 'music'];
const RESULT_WORDS = { power: 'power', ten: '10', neg: 'neg', wrong: 'wrong' };
// What a part mark may set. 'passed' comes only from Pass rest, 'unheard' only from Time called.
const PART_RESULTS = ['got', 'missed', null];
const PART_SIDES = ['ctrl', 'other'];
// A controlling result that needs nothing more from the other team.
const SETTLED = ['got', 'passed', 'unheard'];

// Trivia question formats (spec 5.1): key to the label shown on the screen and the scoresheet.
export const FORMATS = {
  normal: 'Normal', doubleJump1: 'Double Jump 1st', doubleJump2: 'Double Jump 2nd', jackpot: 'Jackpot',
  streak: 'Streak', jailbreak: 'Jailbreak', split: 'Split', blitz: 'Blitz', set: 'Set',
  unrevealedSet: 'Unrevealed Set', mystery: 'Mystery', linkedSet: 'Linked Set',
};

// A refused entry (spec 6.4). `code` is stable for code and tests; the message starts with it.
export class RefusedError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.name = 'RefusedError';
    this.code = code;
  }
}

// Teams (1.24.0, SPEC-partB 8): a game has two; a buzzer session two to four. Every per-team list (scores, points, entries)
// has one entry a team, so a two-team record reads exactly as before.
export const MAX_TEAMS = 4;
const teamsOf = match => match.teams.map((_, t) => t);
const isTeam = (team, match) => Number.isInteger(team) && team >= 0 && team < (match?.teams?.length ?? 2);
const teamWords = match => ((match?.teams?.length ?? 2) === 2 ? 'team 0 or 1' : `team 0 to ${match.teams.length - 1}`);
const zeros = n => Array(n).fill(0);
// A seat of the match: 0 to 3 in a game, 0 to 10 in a session (place 10 is Other). With no match, a game's four (jail).
const isSeat = (seat, match = null) => Number.isInteger(seat) && seat >= 0 && seat < seatCount(match);
const lastSeat = match => seatCount(match) - 1;
const isCorrect = buzz => CORRECT.includes(buzz.result);
const powersOn = rules => rules.tossup.power != null;
const answered = cycle => cycle.buzzes.some(isCorrect);
const controllingTeam = cycle => cycle.buzzes.find(isCorrect).team;
const buzzCount = (cycle, team) => cycle.buzzes.filter(b => b.team === team).length;
// Anything entered against a question: a buzz, a lost turn or a Streak turn.
const hasEntry = cycle => cycle.buzzes.length > 0 || cycle.lostTurn.length > 0 || cycle.streak.length > 0;

// The format a cycle plays as: its own under trivia rules, always 'normal' under quizbowl rules.
const formatOf = (cycle, rules) => (rules.trivia ? cycle.format : 'normal');
// The formats that carry on to the next cycle, and what they carry on as (spec 5.1).
const CARRY_ON = { doubleJump1: 'doubleJump2', jailbreak: 'jailbreak', split: 'split' };
const triedClue = (cycle, team, clue) => cycle.buzzes.some(b => b.team === team && b.clue === clue);
// Whether a team has had its turn, from the cycle's own record: it lost its turn, or answered a
// Jackpot twice, or (any other format) buzzed or took its Streak turn.
function teamOut(cycle, team, format) {
  if (cycle.lostTurn.includes(team)) return true;
  if (format === 'jackpot') return buzzCount(cycle, team) >= 2;
  return buzzCount(cycle, team) > 0 || (format === 'streak' && cycle.streak.some(s => s.team === team));
}
// Whether a team is kept out of a cycle by earlier ones: in jail, or locked out of a Double Jump.
// In a session (1.15.0) a team whose ticked Split players have all left is kept out too (its Split list is empty).
const shutOut = (entry, team) => entry.lockedOut[team] || entry.jailedOut[team]
  || (entry.format === 'split' && Array.isArray(entry.eligible?.[team]) && entry.eligible[team].length === 0);
// A cycle plays a bonus when its starter was answered correctly and a set was opened for it.
const playsBonus = cycle => answered(cycle) && cycle.bonus !== null;
const bounceOn = rules => rules.bonus.bounce != null;
// A part goes over to the other team only when bounce-backs are on and the controlling team missed it.
const isOffered = (part, rules) => bounceOn(rules) && part.ctrl === 'missed';

function copyTeam(team = {}, session = false) {
  return {
    name: team.name ?? '',
    seats: paddedSeats({ session }, team.seats),               // 4 seats, or a session's 11 places with Other in place 10
    captain: team.captain ?? null,
    bench: Array.isArray(team.bench) ? [...team.bench] : [],   // v2 4.1: names; a place's id is 'b' and its position
  };
}

// A copy of the rules with every clock rule and every swap rule present (a preset or a record without
// them gets the defaults).
const withDefaultRules = rules => ({
  ...structuredClone(rules),
  clock: { ...defaultClockRules(), ...structuredClone(rules.clock) },
  subs: { ...defaultSubsRules(), ...structuredClone(rules.subs) },
});

// `session` true starts a buzzer session (SPEC-partB 6.3), marked `session: true`; a game has no such field.
// A game has two teams; a session two to four (1.24.0, SPEC-partB 8): more than two are refused for a game, and above two
// the rules lose any bounce-backs (8.3).
// `packet` (packet mode, SPEC-partB 5.3) is copied in as { ref, tossups, bonuses }; with none the record has no such field.
export function newMatch({ rules, teams, details = {}, display = {}, id, now, session = false, packet = null }) {
  const count = session === true && Array.isArray(teams) ? Math.min(MAX_TEAMS, Math.max(2, teams.length)) : 2;
  const match = {
    id, createdAt: now, changedAt: now, rev: 0, nextCycleNo: 1,
    ...(session === true ? { session: true } : {}),
    rules: withDefaultRules(rules),
    details: { competition: '', venue: '', round: '', room: '', reader: '', scorer: '', ...details },   // room: 1.11.0 (SPEC-partB 3.5)
    teams: Array.from({ length: count }, (_, t) => copyTeam(teams?.[t], session === true)),
    display: { leftTeam: 0, seatOrder: 'asc', ...display },
    cycles: [],
    markers: [],
    clock: [],                                    // v2 3.1: [ { type: 'start' | 'stop', at } ]
  };
  if (packet !== null && typeof packet === 'object') match.packet = structuredClone({ ref: packet.ref, tossups: packet.tossups, bonuses: packet.bonuses });
  if (count > 2) match.rules.bonus.bounce = null;
  return match;
}

// A cycle with nothing entered: every field of the Cycle shape at its default.
const blankCycle = id => ({
  id, type: 'normal',
  format: 'normal', clue: 0, streak: [], eligible: null,
  buzzes: [], lostTurn: [], dead: false, noBonus: false, bonus: null,
  bonusNumberOverride: null, allowAfterTime: null, note: '',
  openedAt: null, closedAt: null,                 // v2 3.1: the times of its first entry and of the entry that closed it
  protests: [], thrownOut: [],                    // v2 5: the protests made on it, and the questions thrown out of it
});

// A new cycle id: 'c1', 'c2'..., never reused, even after a delete.
function nextCycleId(match) {
  const id = 'c' + match.nextCycleNo;
  match.nextCycleNo += 1;
  return id;
}

function addCycle(match) {
  const cycle = blankCycle(nextCycleId(match));
  match.cycles.push(cycle);
  return cycle;
}

// The set a correct answer opens: one unmarked entry per part.
export const bareSet = parts => ({ parts: Array.from({ length: parts }, () => ({ ctrl: null, other: null })), total: null, passedRest: false });

// ---- Actions -------------------------------------------------------------------------------
// Each handler changes its own copy of the match, or throws a RefusedError. `open` and `phase` are
// derive()'s open state and phase for the match before the action, and `entry` the open cycle's
// starting state from cycleEntries() (the next cycle's when none is open); a starter action with
// no cycle open adds one. `now` is the time of the action (v2 3.1), a sixth argument only the handlers
// that stamp a time use, and a seventh is derive()'s result before the action (the throw-out's). A refusal
// may come after the handler has changed its copy: the copy is then thrown away.

const openCycleOf = (match, open) => match.cycles.find(c => c.id === open.cycleId) ?? null;

// A cycle started by a starter action, in the format carried on from the one before (spec 5.1), opened
// at `now` (v2 3.1). An overtime starter never carries a bonus, so it is marked noBonus as it starts (spec 4).
function startCycle(match, entry, phase, now) {
  const cycle = addCycle(match);
  cycle.openedAt = now;
  cycle.format = entry.format;
  cycle.eligible = entry.eligible;
  if (phase.overtime) cycle.noBonus = true;
  return cycle;
}

// Removes the open cycle, which has nothing entered against it. A marker on it moves to the cycle
// before (or to before the first cycle), as markers move with their cycles (spec 4). A cycle with a protest or
// a thrown-out question stays (v2 5.2), so the marker the caller adds goes after it.
function dropOpenCycle(match) {
  if (keepsRecord(match.cycles.at(-1))) return;
  const { id } = match.cycles.pop();
  const before = match.cycles.at(-1)?.id ?? null;
  for (const marker of match.markers) if (marker.afterCycleId === id) marker.afterCycleId = before;
}

// Where a cycle stands among the match's (its index), or the number of cycles, the next one's place, when it
// is not among them. The line-up (v2 4.1) is worked out for that place.
const slotOf = (match, cycle) => {
  const index = match.cycles.findIndex(c => c.id === cycle.id);
  return index < 0 ? match.cycles.length : index;
};

// Whether somebody sits in a seat in the cycle at `index`: a named starter, or a player swapped in.
const seatFilled = (match, index, team, seat) => lineupAt(match, index)[team][seat] !== null;

function checkSeatNamed(match, index, team, seat) {
  if (!seatFilled(match, index, team, seat)) throw new RefusedError('empty-seat', `${match.teams[team].name} has nobody in seat ${seat + 1}`);
}

// A team with no turn left on the question. Shared by buzzes, lost turns and Streak turns.
function checkTeamTurn(cycle, team, name, format) {
  if (cycle.lostTurn.includes(team)) throw new RefusedError('team-lost-turn', `${name} has lost its turn on this question`);
  if (!teamOut(cycle, team, format)) return;
  if (format === 'jackpot') throw new RefusedError('jackpot-twice', `${name} has answered this Jackpot twice`);
  throw new RefusedError('team-already-buzzed', `${name} has already had its turn on this question`);
}

// The refusals for a buzz that rest on its own cycle alone: spec 6.4's starter refusals, a buzz
// from an empty seat, and the trivia formats' own rules. `clue` is the Jackpot clue it answers.
// Jail and the Double Jump lock rest on earlier cycles: see checkCarried.
function checkBuzz(match, cycle, { team, seat, result, clue }) {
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
// as derive()'s flags instead (spec 6.4).
function checkCarried(match, entry, team, seat) {
  const { name } = match.teams[team];
  if (entry.lockedOut[team]) throw new RefusedError('double-jump-locked', `only the team that got the first half may answer, not ${name}`);
  if (seat === null ? entry.jailedOut[team] : entry.jailed[team][seat]) {
    throw new RefusedError('jailed', seat === null ? `every player on ${name} is in jail` : `${name}'s seat ${seat + 1} is in jail`);
  }
}

// Split seats: for each team one or two of its seats, all filled in the cycle at `index`, so a short team can
// play. In a buzzer session (1.15.0, Tom 22 Nov 2026) any number of a team's places, at least one, Other among them if
// ticked. Returns them as a sorted copy.
function checkSplitSeats(match, eligible, index) {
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
function checkStreakTurn(match, cycle, { team, seat, answers, wrong }) {
  if (!cycle || formatOf(cycle, match.rules) !== 'streak') throw new RefusedError('not-a-streak', 'the open question is not a Streak');
  if (!isTeam(team, match) || !isSeat(seat, match) || !Number.isInteger(answers) || answers < 0 || typeof wrong !== 'boolean') {
    throw new RefusedError('bad-action', `a Streak turn needs ${teamWords(match)}, seat 0 to ${lastSeat(match)}, a whole number of answers and wrong true or false`);
  }
  checkSeatNamed(match, slotOf(match, cycle), team, seat);
  checkTeamTurn(cycle, team, match.teams[team].name, 'streak');
}

function buzz(match, { team, seat, result, word = null }, open, entry, phase, now) {
  if (word !== null) checkWord(match, word);          // packet mode: the word the marker sat on (packet-match.js)
  const cycle = openCycleOf(match, open) ?? startCycle(match, entry, phase, now);
  const format = formatOf(cycle, match.rules);
  const entered = { team, seat, result };
  if (format === 'jackpot') entered.clue = cycle.clue;
  if (word !== null) {
    entered.word = word;
    const read = tossupNumbers(match).cycles[match.cycles.indexOf(cycle)]?.read;   // the tossup this cycle reads (null after the end)
    if (read != null) entered.wordTossup = read;
    checkPowerWord(match, result, word, read);          // 1.22.0: no 10 in power, no power after the mark
  }
  checkBuzz(match, cycle, entered);
  checkCarried(match, entry, team, seat);
  checkInTiebreak(match, phase, team);
  cycle.buzzes.push(entered);
  moveJackpotOn(match, cycle, entry);
  // A correct answer opens a bare bonus set; marking and closing it are the bonus actions' job.
  // (A buzz allowed after time called closes its cycle with no rebound: see isClosed.)
  const { parts } = match.rules.bonus;
  if (CORRECT.includes(result) && parts > 0 && !cycle.noBonus) cycle.bonus = bareSet(parts);
}

// Jackpot (1.26.0, Tom 13 Dec 2026): when nobody can answer the clue being read, the reader goes on to the next clue (the
// rules: each team may buzz on every part until it has made two buzzes), so the scorer need not press Next clue and is never
// left with only Dead, which ends the whole question. It moves on only while some team still has a buzz left; once every
// team has used both, the cycle is closed already. At the last clue isClosed ends the question.
function moveJackpotOn(match, cycle, entry) {
  if (formatOf(cycle, match.rules) !== 'jackpot' || answered(cycle) || cycle.dead) return;
  if (teamsOf(match).some(t => isLive(cycle, t, entry))) return;
  if (teamsOf(match).every(t => teamOut(cycle, t, 'jackpot'))) return;
  if (cycle.clue < match.rules.trivia.jackpot.length - 1) cycle.clue += 1;
}

// Packet mode's typed tossup number (packet-match.js), on the open question or one it opens.
function tossupNumber(match, action, open, entry, phase, now) {
  setTossupNumber(match, openCycleOf(match, open) ?? startCycle(match, entry, phase, now), action);
}

function refuseIfAnswered(cycle) {
  if (cycle && answered(cycle)) throw new RefusedError('starter-answered', 'this starter has been answered correctly');
}

// Dead also ends a Streak ("Streak over") and a Jackpot nobody answered.
function dead(match, _action, open, entry, phase, now) {
  const cycle = openCycleOf(match, open);
  refuseIfAnswered(cycle);
  (cycle ?? startCycle(match, entry, phase, now)).dead = true;
}

function lostTurn(match, { team }, open, entry, phase, now) {
  if (!isTeam(team, match)) throw new RefusedError('bad-action', `a lost turn needs ${teamWords(match)}`);
  const cycle = openCycleOf(match, open) ?? startCycle(match, entry, phase, now);
  refuseIfAnswered(cycle);
  checkTeamTurn(cycle, team, match.teams[team].name, formatOf(cycle, match.rules));
  checkCarried(match, entry, team, null);
  checkInTiebreak(match, phase, team);
  cycle.lostTurn.push(team);
  moveJackpotOn(match, cycle, entry);
}

// A starter type the rules allow. Shared by the starter type action and the cycle editor.
function checkStarterType(match, kind) {
  if (!match.rules.starterTypes.on) throw new RefusedError('starter-types-off', 'these rules have no picture or music starters');
  if (!STARTER_TYPES.includes(kind)) throw new RefusedError('bad-action', `no starter type called ${kind}`);
}

// Sets the open starter's type (UC picture and music). It may be changed until the cycle closes,
// since derive() reworks the fine from the record.
function starterType(match, { kind }, open, entry, phase, now) {
  checkStarterType(match, kind);
  (openCycleOf(match, open) ?? startCycle(match, entry, phase, now)).type = kind;
}

// ---- Trivia actions (spec 5.1) --------------------------------------------------------------

// A question format the rules allow. Shared by the format action and the cycle editor.
function checkFormat(match, format) {
  const { trivia } = match.rules;
  if (!trivia) throw new RefusedError('trivia-off', 'question formats are for trivia rules only');
  if (!Object.hasOwn(FORMATS, format)) throw new RefusedError('unknown-format', `there is no format called ${format}`);
  if (format === 'streak' && trivia.streak == null) throw new RefusedError('format-not-in-rules', 'these rules have no Streak');
}

// Sets the open question's format before anything is entered against it; with no cycle open it
// starts one in that format. The Jackpot clue goes back to the first; Split seats are kept only
// for a Split.
function setFormat(match, { format, eligible }, open, entry, phase, now) {
  checkFormat(match, format);
  const existing = openCycleOf(match, open);
  if (existing && hasEntry(existing)) {
    throw new RefusedError('question-started', 'the format cannot change once anything is entered on the question');
  }
  const seats = format === 'split' ? checkSplitSeats(match, eligible, existing ? slotOf(match, existing) : match.cycles.length) : null;
  const cycle = existing ?? startCycle(match, entry, phase, now);
  cycle.format = format;
  cycle.clue = 0;
  cycle.eligible = seats;
}

// Jackpot: on to the next clue. Next clue after the last one leaves the question dead.
function nextClue(match, _action, open) {
  const cycle = openCycleOf(match, open);
  if (!cycle || formatOf(cycle, match.rules) !== 'jackpot') throw new RefusedError('not-a-jackpot', 'the open question is not a Jackpot');
  refuseIfAnswered(cycle);
  if (cycle.clue >= match.rules.trivia.jackpot.length - 1) cycle.dead = true;
  else cycle.clue += 1;
}

// A Streak turn: the answers one player named before passing or finishing, or before a wrong
// or repeated answer (`wrong`), which scores the turn 0.
function streakTurn(match, { team, seat, answers, wrong = false }, open) {
  const cycle = openCycleOf(match, open);
  checkStreakTurn(match, cycle, { team, seat, answers, wrong });
  cycle.streak.push({ team, seat, answers, wrong });
}

// End quarter: a quarter marker after the last question; the last quarter's marker ends regulation.
// An open question with nothing entered against it is removed first.
function endQuarter(match, _action, open, _entry, phase) {
  const { trivia } = match.rules;
  if (!trivia) throw new RefusedError('trivia-off', 'quarters are for trivia rules only');
  checkNotEnded(phase);
  const quarters = match.markers.filter(m => m.type === 'quarter');
  if (quarters.length >= trivia.quarters) throw new RefusedError('quarters-done', `all ${trivia.quarters} quarters have been played`);
  checkInRegulation(phase);
  const cycle = openCycleOf(match, open);
  if (cycle && hasEntry(cycle)) throw new RefusedError('question-open', 'finish the open question first');
  if (cycle) dropOpenCycle(match);
  const last = match.cycles.at(-1);
  if (!last || quarters.some(m => m.afterCycleId === last.id)) {
    throw new RefusedError('no-questions', 'no question has been played in this quarter');
  }
  match.markers.push({ type: 'quarter', afterCycleId: last.id });
}

// ---- Bonus actions (spec 6.3, "A bonus") ----------------------------------------------------

// The cycle whose set is open; every bonus action is refused when there is none.
function bonusCycle(match, open) {
  const cycle = open.stage === 'bonus' ? openCycleOf(match, open) : null;
  if (!cycle?.bonus) throw new RefusedError('no-open-bonus', 'there is no bonus open');
  return cycle;
}

// The bonus refusals (spec 6.4), shared by the bonus actions and the cycle editor.
// - A set has no more parts than `limit`: the open set's own count, or the rules' for an edited set.
function checkPartCount(count, limit) {
  if (count > limit) throw new RefusedError('too-many-parts', `a set has at most ${limit} part${limit === 1 ? '' : 's'} here`);
}
// - The other team marks only a part offered to it.
function checkOffered(part, rules, index) {
  if (!isOffered(part, rules)) throw new RefusedError('part-not-offered', `part ${index + 1} has not gone over to the other team`);
}
// - Passing the rest of a set only where the rules allow it.
function checkPassRest(match) {
  if (!match.rules.bonus.passRest) throw new RefusedError('pass-rest-off', 'these rules do not allow passing the rest of a set');
}
// - A typed total: never with bounce-backs, a whole number, from 0 to the set's full value.
function checkTotal(match, bonus, points) {
  if (bounceOn(match.rules)) throw new RefusedError('total-not-with-bounce', 'a typed total cannot be used with bounce-backs');
  if (!Number.isInteger(points)) throw new RefusedError('bad-action', 'a bonus total must be a whole number');
  const max = bonus.parts.length * match.rules.bonus.partValue;
  if (points < 0 || points > max) throw new RefusedError('total-out-of-range', `a total for this set runs from 0 to ${max}`);
}
// - A hand-corrected bonus number: a whole number from 1 up, or null for none.
function checkBonusNumber(number) {
  if (number !== null && !(Number.isInteger(number) && number >= 1)) {
    throw new RefusedError('bad-action', 'a bonus number must be a whole number from 1 up');
  }
}

// One part's mark. Side 'ctrl' is the controlling team's result; side 'other' is the other team's,
// on a part offered to it. A null result clears the mark.
function part(match, { index, side, result }, open) {
  const { bonus } = bonusCycle(match, open);
  if (!PART_SIDES.includes(side) || !PART_RESULTS.includes(result) || !Number.isInteger(index) || index < 0) {
    throw new RefusedError('bad-action', "a part mark needs a part index, a side of 'ctrl' or 'other' and a result of got, missed or null");
  }
  if (result === 'got') checkBonusRead(match, open.bonus.number);   // 1.25.0: a packet's placeholder bonus scores nothing
  checkPartCount(index + 1, bonus.parts.length);
  const entry = bonus.parts[index];
  if (side === 'other') {
    checkOffered(entry, match.rules, index);
    entry.other = result;
    return;
  }
  entry.ctrl = result;
  if (!isOffered(entry, match.rules)) entry.other = null;   // the other team's mark goes with its offer
  bonus.passedRest = bonus.parts.some(p => p.ctrl === 'passed');
}

// All got and None got mark the whole set in one tap; with bounce-backs on, None got offers
// every part to the other team.
function markWholeSet(match, open, ctrl) {
  const { bonus } = bonusCycle(match, open);
  if (ctrl === 'got') checkBonusRead(match, open.bonus.number);
  for (const p of bonus.parts) { p.ctrl = ctrl; p.other = null; }
  bonus.passedRest = false;
}
const allGot = (match, _action, open) => markWholeSet(match, open, 'got');
const noneGot = (match, _action, open) => markWholeSet(match, open, 'missed');

// Close (Enter): unmarked parts become missed, which offers them when bounce-backs are on. Once
// only the other team's marks are pending, Close marks those missed.
function closeBonus(match, _action, open) {
  const { parts } = bonusCycle(match, open).bonus;
  const unmarked = parts.filter(p => p.ctrl === null);
  if (unmarked.length > 0) {
    for (const p of unmarked) p.ctrl = 'missed';
    return;
  }
  for (const p of parts) if (isOffered(p, match.rules) && p.other === null) p.other = 'missed';
}

// NAQT: the controlling team passes the rest of the set, so every unmarked part becomes passed.
function passRest(match, _action, open) {
  const { bonus } = bonusCycle(match, open);
  checkPassRest(match);
  const unmarked = bonus.parts.filter(p => p.ctrl === null);
  if (unmarked.length === 0) throw new RefusedError('nothing-to-pass', 'every part of this set already has a result');
  for (const p of unmarked) p.ctrl = 'passed';
  bonus.passedRest = true;
}

// A typed total for a graded set. It stands instead of the part marks (spec 4), so they are
// cleared, and it never earns the sweep reward.
function bonusTotal(match, { points }, open) {
  const { bonus } = bonusCycle(match, open);
  checkTotal(match, bonus, points);
  if (points > 0) checkBonusRead(match, open.bonus.number);
  bonus.total = points;
  for (const p of bonus.parts) { p.ctrl = null; p.other = null; }
  bonus.passedRest = false;
}

// A hand correction of the open set's number. It changes the number shown for this cycle only,
// and no score or later number; null removes it.
function bonusNumber(match, { number }, open) {
  const cycle = bonusCycle(match, open);
  checkBonusNumber(number);
  cycle.bonusNumberOverride = number;
}

// ---- Match flow actions (spec 6.3: halftime, time called, end of match) ---------------------

function checkNotEnded(phase) {
  if (phase.ended) throw new RefusedError('match-ended', 'the match has ended');
}

function checkInRegulation(phase) {
  if (phase.regulationOver) throw new RefusedError('regulation-over', 'regulation is over');
}

// Halftime by hand: a marker after the last closed cycle, where the rules give no halftime cycle
// or it has not been reached yet. Halftime happens once.
function halftime(match, _action, open, _entry, phase) {
  checkNotEnded(phase);
  checkInRegulation(phase);
  if (phase.halftimeAfterCycleId !== null) throw new RefusedError('halftime-done', 'halftime has already been reached');
  const last = (open.cycleId === null ? match.cycles : match.cycles.slice(0, -1)).at(-1);
  if (!last) throw new RefusedError('no-questions', 'no question has been played yet');
  match.markers.push({ type: 'halftime', afterCycleId: last.id });
}

// Time called (the UC gong) ends regulation once its marker's cycle closes, by the rules' atTime:
// - finishCycle: the open cycle is finished as normal, so the marker goes on it;
// - stopNow: an open set closes at once, its unmarked parts unheard (a part waiting for the other
//   team's mark is closed as missed); an open starter closes at once, or is removed if nothing
//   is entered against it;
// - buzzMayAnswer: an open set is finished as normal; an open starter closes as under stopNow.
// With allowBuzz (stopNow and buzzMayAnswer), a buzz already in at time stands: the starter being
// read stays open (one is started if none is) for that one buzz, with no rebound and no bonus.
// A starter with no buzz yet is marked allowAfterTime, so its first buzz closes it (isClosed). A
// starter that already has a buzz is not: only the other team is still in, and its buzz closes
// the starter by the ordinary rules, so marking it would close it at once.
// Under finishCycle the starter is finished anyway, so allowBuzz changes nothing.
function timeCalled(match, { allowBuzz = false }, open, entry, phase, now) {
  if (typeof allowBuzz !== 'boolean') throw new RefusedError('bad-action', 'allowBuzz must be true or false');
  checkNotEnded(phase);
  checkInRegulation(phase);
  if (match.markers.some(m => m.type === 'timeCalled')) {
    throw new RefusedError('time-already-called', 'time has already been called; finish the open question');
  }
  const { rules } = match;
  const allow = allowBuzz && rules.atTime !== 'finishCycle';
  if (allow && open.stage === 'bonus') throw new RefusedError('no-buzz-in', 'a bonus is being read, so there is no starter buzz to allow');
  let cycle = openCycleOf(match, open);
  if (open.stage === 'bonus' && rules.atTime === 'stopNow') {
    for (const p of cycle.bonus.parts) {
      if (p.ctrl === null) p.ctrl = 'unheard';
      else if (isOffered(p, rules) && p.other === null) p.other = 'missed';
    }
  } else if (open.stage === 'starter' && rules.atTime !== 'finishCycle') {
    if (allow) {
      cycle ??= startCycle(match, entry, phase, now);
      if (cycle.buzzes.length === 0) cycle.allowAfterTime = true;
      cycle.noBonus = true;
    } else if (cycle && hasEntry(cycle)) {
      cycle.dead = true;
    } else if (cycle) {
      dropOpenCycle(match);
      cycle = null;
    }
  }
  const at = cycle ?? match.cycles.at(-1);
  match.markers.push({ type: 'timeCalled', afterCycleId: at?.id ?? null });
}

// Sudden death (1.23.0), under the 'offer' overtime rule only: regulation is over with the scores level, so the match waits to
// be ended as a tie; this plays sudden death instead. A marker after the last question; once only, and not after the end.
function suddenDeath(match, _action, open, _entry, phase, _now, derived) {
  checkNotEnded(phase);
  if (match.rules.overtime !== 'offer') throw new RefusedError('no-offer', 'these rules do not offer sudden death');
  if (match.markers.some(m => m.type === 'suddenDeath')) throw new RefusedError('sudden-death-done', 'sudden death has already been chosen');
  if (open.stage !== 'awaitingEnd' || !phase.regulationOver) throw new RefusedError('not-level-at-end', 'sudden death is offered only when regulation ends with the scores level');
  if (topTeams(derived.scores).length < 2) throw new RefusedError('not-level-at-end', 'sudden death is offered only when regulation ends with the scores level');
  match.markers.push({ type: 'suddenDeath', afterCycleId: match.cycles.at(-1)?.id ?? null });
}

// End match: an ended marker after the last question. Refused while a question is open; an open
// question with nothing entered against it is removed first.
function endMatch(match, _action, open, _entry, phase) {
  checkNotEnded(phase);
  const cycle = openCycleOf(match, open);
  if (cycle && hasEntry(cycle)) throw new RefusedError('question-open', 'finish the open question first');
  if (cycle) dropOpenCycle(match);
  match.markers.push({ type: 'ended', afterCycleId: match.cycles.at(-1)?.id ?? null });
}

// ---- Clock actions (v2 3.1) -----------------------------------------------------------------
// Time is recorded, never counted: the clock is a list of starts and stops in the record, and a timeout
// is a marker with its time. Neither changes a score. Both are refused once the match has ended.

const pushClock = (match, type, at) => { (match.clock ??= []).push({ type, at }); };

// Start clock and Pause. The first live entry, or the first after a stop, starts the clock by itself
// (applyAction), so these two are for starting early and for pausing.
function setClock(match, { run }, _open, _entry, phase, now) {
  checkNotEnded(phase);
  if (typeof run !== 'boolean') throw new RefusedError('bad-action', 'the clock needs run true or false');
  if (run === clockRunning(match)) {
    throw new RefusedError(run ? 'clock-running' : 'clock-stopped', run ? 'the clock is already running' : 'the clock is not running');
  }
  pushClock(match, run ? 'start' : 'stop', now);
}

// A timeout: a marker after the last question closed, so it moves with that question like the other
// markers. How many a team may take is the rules' (and the page's question): a second is recorded.
function callTimeout(match, { team }, open, _entry, phase, now) {
  checkNotEnded(phase);
  if (!isTeam(team, match)) throw new RefusedError('bad-action', `a timeout needs ${teamWords(match)}`);
  const last = (open.cycleId === null ? match.cycles : match.cycles.slice(0, -1)).at(-1);
  match.markers.push({ type: 'timeout', team, afterCycleId: last?.id ?? null, at: now });
}

// ---- Substitution actions (v2 4) ------------------------------------------------------------
// A swap is a marker after the last question, so it takes effect from the next one; lineup.js works out who
// sits where from the markers, so nothing here changes a question already played. Like the clock's actions,
// these never start the clock or stamp a question, and none changes a score.

// A swap: `player` (an id, 's0' to 's3' or 'b0'...) into `seat`, or null to leave it empty and play short.
// Whoever had the seat is off. Refused while a question is open, for a player the team does not have, for
// one already in a seat (the seat they hold included), and, unless `confirmed`, outside the rules' windows
// (the refusal carries the rules' `source` and `windows`, for the page to say so). Filling an empty seat
// never needs confirming (a late arrival joins at the next question, ACF C.12.c). In a buzzer session no swap needs it
// (SPEC-partB 6.2, decision 5b), and Other's place is refused (session.js checkSessionSub).
function sub(match, { team, seat, player, confirmed = false }, open, _entry, phase, now) {
  if (!isTeam(team, match) || !isSeat(seat, match) || typeof confirmed !== 'boolean') {
    throw new RefusedError('bad-action', `a swap needs team 0 or 1, seat 0 to ${lastSeat(match)} and confirmed true or false`);
  }
  checkSessionSub(match, { team, seat, player });
  if (open.cycleId !== null) throw new RefusedError('question-open', 'finish the open question first');
  const { name } = match.teams[team];
  if (player !== null && !playersOf(match, team).some(p => p.id === player)) {
    throw new RefusedError('unknown-player', `${name} has no player ${String(player)}`);
  }
  const seats = lineupAt(match, match.cycles.length)[team];
  if (player !== null && seats.includes(player)) {
    throw new RefusedError('already-seated', `${playerName(match, team, player)} already sits in seat ${seats.indexOf(player) + 1}`);
  }
  if (player === null && seats[seat] === null) throw new RefusedError('bad-action', `seat ${seat + 1} is already empty`);
  if (seats[seat] !== null && !confirmed && !isSession(match) && !inWindow(match, phase)) {
    const { windows, source } = subsRules(match);
    const refusal = new RefusedError('outside-window', `this swap is outside the windows the rules allow (${windows.join(', ') || 'none'}; ${source})`);
    refusal.source = source;
    refusal.windows = [...windows];
    throw refusal;
  }
  match.markers.push({ type: 'sub', team, seat, player, afterCycleId: match.cycles.at(-1)?.id ?? null, at: now });
}

// Add a bench player: the name trimmed and otherwise kept as typed. The new place's id follows the last one's.
function addBench(match, { team, name }) {
  if (!isTeam(team, match) || typeof name !== 'string') throw new RefusedError('bad-action', `a bench player needs ${teamWords(match)} and a name`);
  if (name.trim() === '') throw new RefusedError('empty-name', 'a bench player needs a name');
  const side = match.teams[team];
  if (!Array.isArray(side.bench)) side.bench = [];
  side.bench.push(name.trim());
}

// Delete a swap (or a session's move, both its halves): `index` into the markers. Every player's questions heard are
// worked out again from what is left.
// Refused 'already-seated' when the swaps that would be left put a player in two seats of their team in any question
// (or the next one): a later swap may have depended on this one, as when a player taken off is brought back into
// another seat. The later swap has to go first (v2 4.2: a player cannot sit in two seats at once).
function deleteSub(match, { index }) {
  const marker = Number.isInteger(index) ? match.markers[index] : undefined;
  if (marker?.type !== 'sub' && marker?.type !== 'move') throw new RefusedError('not-a-sub', 'that marker is not a swap');
  const left = { ...match, markers: match.markers.filter((_, place) => place !== index) };
  for (const lineup of lineupsOf(left)) {
    for (const team of teamsOf(match)) {
      const seats = lineup[team];
      const twice = seats.findIndex((id, seat) => id !== null && seats.indexOf(id) !== seat);
      if (twice >= 0) {
        const first = seats.indexOf(seats[twice]) + 1;
        throw new RefusedError('already-seated', `deleting this swap would seat ${playerName(match, team, seats[twice])} in seats ${first} and ${twice + 1} at once`);
      }
    }
  }
  const stranded = strandedMoveText(left) ?? strandedArrivalText(match, index);   // a session's later move or arrival may rest on this marker (session.js)
  if (stranded) throw new RefusedError('move-depends', stranded);
  const buzzLost = strandedBuzzText(match, left);
  if (buzzLost) throw new RefusedError('buzz-depends', buzzLost);
  match.markers.splice(index, 1);
}

// ---- Edit actions (spec 6.4: the cycle editor, and changing a rule mid-match) ---------------
// Save, Delete, Insert and a note in the cycle editor, and Edit rules. They may be used at any
// time, after the end of the match too. Later cycles are never removed: anything an edit makes
// impossible in them is flagged by derive() (cycleFlags, and 'after-end' from matchFlow).

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function cycleIndex(match, cycleId) {
  const index = match.cycles.findIndex(c => c.id === cycleId);
  if (index < 0) throw new RefusedError('no-such-cycle', `there is no cycle ${cycleId}`);
  return index;
}

// A Jackpot clue: a whole number from 0 to the last clue.
function checkClue(match, clue) {
  const last = match.rules.trivia.jackpot.length - 1;
  if (!(Number.isInteger(clue) && clue >= 0 && clue <= last)) throw new RefusedError('bad-action', `a Jackpot clue runs from 0 to ${last}`);
  return clue;
}

// A replacement cycle, checked on its own with live play's refusals and copied into the record's
// shape: a missing field takes its default, unknown fields are dropped, and the Jackpot clue and
// Split seats are kept only for their own formats, as the format action does. Its buzzes, Streak
// turns and lost turns are checked one at a time as if entered in that order, lost turns last,
// since a team may lose its turn before the other team answers. The Double Jump lock and jail
// rest on earlier cycles, so derive() flags them instead of a refusal here.
function checkedCycle(match, id, given) {
  const bad = detail => new RefusedError('bad-action', detail);
  if (!isObject(given)) throw bad('a cycle must be an object');
  if (given.id !== undefined && given.id !== id) throw bad(`cycle ${id} keeps its id`);
  const cycle = blankCycle(id);
  const value = key => given[key] ?? cycle[key];

  cycle.type = value('type');
  if (cycle.type !== 'normal') checkStarterType(match, cycle.type);
  cycle.format = value('format');
  if (cycle.format !== 'normal') checkFormat(match, cycle.format);
  const format = formatOf(cycle, match.rules);
  if (format === 'split') cycle.eligible = checkSplitSeats(match, given.eligible, slotOf(match, cycle));
  if (format === 'jackpot') cycle.clue = checkClue(match, value('clue'));
  for (const key of ['dead', 'noBonus']) {
    if (typeof value(key) !== 'boolean') throw bad(`${key} must be true or false`);
    cycle[key] = value(key);
  }
  if (![null, true].includes(value('allowAfterTime'))) throw bad('allowAfterTime must be true or null');
  cycle.allowAfterTime = value('allowAfterTime');
  if (typeof value('note') !== 'string') throw bad('a note must be text');
  cycle.note = value('note');
  checkBonusNumber(value('bonusNumberOverride'));
  cycle.bonusNumberOverride = value('bonusNumberOverride');
  // Packet mode (1.14.0): a typed tossup number, kept only when there is one. Kept with no packet too, as a word is, since a
  // match sent by link keeps its words and numbers but not the packet's text.
  const typedTossup = given.tossupNumberOverride ?? null;
  if (typedTossup !== null) {
    if (!isTossupNumber(typedTossup)) throw bad('a tossup number is a whole number from 1 to 999');
    cycle.tossupNumberOverride = typedTossup;
  }

  const list = (key, fits) => {
    if (!Array.isArray(value(key)) || !value(key).every(fits)) throw bad(`${key} must be a list of entries`);
    return value(key);
  };
  for (const b of list('buzzes', isObject)) {
    const entered = { team: b.team, seat: b.seat, result: b.result };
    if (format === 'jackpot') entered.clue = checkClue(match, b.clue ?? cycle.clue);   // as a live buzz takes the clue being read
    if ((b.word ?? null) !== null) {                     // packet mode's word (1.14.0)
      if (!isWord(b.word)) throw bad('a buzz word is a whole number from 0');
      entered.word = b.word;
      if ((b.wordTossup ?? null) !== null) {
        if (!isTossupNumber(b.wordTossup)) throw bad('a word\'s tossup is a whole number from 1 to 999');
        entered.wordTossup = b.wordTossup;
      }
    }
    checkBuzz(match, cycle, entered);
    cycle.buzzes.push(entered);
  }
  for (const s of list('streak', isObject)) {
    const turn = { team: s.team, seat: s.seat, answers: s.answers, wrong: s.wrong ?? false };
    checkStreakTurn(match, cycle, turn);
    cycle.streak.push(turn);
  }
  for (const team of list('lostTurn', t => isTeam(t, match))) {
    checkTeamTurn(cycle, team, match.teams[team].name, format);
    cycle.lostTurn.push(team);
  }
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

// Save in the cycle editor: the cycle is replaced, keeping its id, its place, its times (v2 3.1) and its protests
// and thrown-out questions (v2 5): the replacement's own openedAt, closedAt, protests and thrownOut are ignored.
function replaceCycle(match, { cycleId, cycle }) {
  const index = cycleIndex(match, cycleId);
  const { openedAt = null, closedAt = null, protests = [], thrownOut = [] } = match.cycles[index];
  match.cycles[index] = { ...checkedCycle(match, cycleId, cycle), openedAt, closedAt, protests, thrownOut };
}

// Delete: a marker on the deleted cycle moves to the cycle before, or goes if there is none. A timeout, a swap
// and a session's move are the exceptions: they happened, so they stay, now before the first question.
function deleteCycle(match, { cycleId }) {
  const index = cycleIndex(match, cycleId);
  match.cycles.splice(index, 1);
  const before = match.cycles[index - 1]?.id;
  match.markers = match.markers.flatMap(marker => {
    if (marker.afterCycleId !== cycleId) return [marker];
    if (before !== undefined) return [{ ...marker, afterCycleId: before }];
    return ['timeout', 'sub', 'move'].includes(marker.type) ? [{ ...marker, afterCycleId: null }] : [];
  });
}

// Insert: a dead cycle with a new id before the one named, with no times (v2 3.1). Markers stay after
// their own cycles, so they move with them. The screen then opens the new cycle in the editor.
function insertCycle(match, { beforeCycleId }) {
  const index = cycleIndex(match, beforeCycleId);
  const cycle = blankCycle(nextCycleId(match));
  cycle.dead = true;
  match.cycles.splice(index, 0, cycle);
}

function note(match, { cycleId, text }) {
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
function setRules(match, { rules }) {
  checkRules(rules);
  match.rules = structuredClone(rules);
  if (match.teams.length > 2) match.rules.bonus.bounce = null;   // no bounce-backs above two teams (8.3)
}

// Sudden death between the teams level at the top (1.24.0): the others are out of it. Only with more than two teams, where
// derive() names the teams in its overtime phase.
function checkInTiebreak(match, phase, team) {
  const among = phase.overtime?.teams;
  if (!among || among.includes(team)) return;
  const names = among.map(t => match.teams[t].name || `Team ${'ABCD'[t]}`);
  throw new RefusedError('not-in-tiebreak', `Only ${names.slice(0, -1).join(', ')} and ${names.at(-1)} are in sudden death`);
}

// Starter actions are refused once the match has ended, or while it waits to be ended after
// regulation; bonus actions once it has ended. Match flow actions make their own checks, and
// edit actions are open at any time.
const STARTER_ACTIONS = { buzz, dead, lostTurn, starterType, format: setFormat, nextClue, streak: streakTurn, tossupNumber };
const BONUS_ACTIONS = { part, allGot, noneGot, closeBonus, passRest, bonusTotal, bonusNumber };
const FLOW_ACTIONS = { halftime, timeCalled, endMatch, endQuarter, suddenDeath };
const CLOCK_ACTIONS = { clock: setClock, timeout: callTimeout };
const LINEUP_ACTIONS = { sub, addBench, deleteSub, move: movePlayer, addPlayer };   // move and addPlayer: sessions only (session.js)
const PROTEST_ACTIONS = { protest: addProtest, protestStatus: setProtestStatus, throwOut };   // v2 5, untimed like the edits
const EDIT_ACTIONS = { replaceCycle, deleteCycle, insertCycle, note, setRules, word: markWord };   // word: packet mode, 1.14.0
const ACTIONS = { ...STARTER_ACTIONS, ...BONUS_ACTIONS, ...FLOW_ACTIONS, ...CLOCK_ACTIONS, ...LINEUP_ACTIONS, ...PROTEST_ACTIONS, ...EDIT_ACTIONS };

function checkInPlay(type, { open, phase }) {
  const starter = Object.hasOwn(STARTER_ACTIONS, type);
  if (starter || Object.hasOwn(BONUS_ACTIONS, type)) checkNotEnded(phase);
  if (starter && open.stage === 'awaitingEnd') {
    throw new RefusedError('regulation-over', 'regulation is over and the scores are not level, so the match can only be ended');
  }
}

// What the clock does around an action (v2 3.1), after the handler has run on the copy `next`; `before`
// is derive()'s result for the match before it. The cycle the action has just closed takes `now` as its
// closedAt (a cycle closed again after a throw-out takes the later close). Then the clock stops if it
// runs and the action has just brought halftime (the halftime cycle closed, or the Halftime action) or
// ended the match (End match, or a decided overtime). Only the last cycle can close in play.
function noteTime(next, before, now) {
  const { derived: after } = analyse(next);
  const last = after.cycles.at(-1);
  if (last?.closed && !before.cycles.find(c => c.id === last.id)?.closed) next.cycles.at(-1).closedAt = now;
  const halftimeNow = after.phase.halftimeAfterCycleId !== null && before.phase.halftimeAfterCycleId === null;
  const endedNow = after.phase.ended && !before.phase.ended;
  if ((halftimeNow || endedNow) && clockRunning(next)) pushClock(next, 'stop', now);
}

// Returns a new match with the action applied, `rev` raised by 1 and `changedAt` set to `now`.
// The match passed in is never changed. Throws a RefusedError for an entry that cannot stand.
// A starter or bonus action (a live entry) first starts the clock if it is not running. Edit actions,
// the clock's own actions, the substitution actions and the protest and throw-out actions never start it, stop it or
// stamp a time (a cycle a throw-out reopens takes the later close when the replacement closes it: see noteTime).
export function applyAction(match, action, now) {
  const type = action?.type;
  const handler = Object.hasOwn(ACTIONS, type) ? ACTIONS[type] : null;
  if (!handler) throw new RefusedError('unknown-action', `there is no action called ${type}`);
  const { derived, entry } = analyse(match);
  checkInPlay(type, derived);
  // Every version shares the one packet (packet mode, 1.14.0): nothing changes it, and copying its 50 KB for each of 200 undo
  // versions would waste memory. The key keeps its place in the record.
  const next = match.packet === undefined ? structuredClone(match) : Object.assign(structuredClone({ ...match, packet: null }), { packet: match.packet });
  const live = Object.hasOwn(STARTER_ACTIONS, type) || Object.hasOwn(BONUS_ACTIONS, type);
  if (live && !clockRunning(next)) pushClock(next, 'start', now);
  handler(next, action, derived.open, entry, derived.phase, now, derived);
  const untimed = [EDIT_ACTIONS, CLOCK_ACTIONS, LINEUP_ACTIONS, PROTEST_ACTIONS].some(group => Object.hasOwn(group, type));
  if (!untimed) noteTime(next, derived, now);
  next.rev = match.rev + 1;
  next.changedAt = now;
  return next;
}

// ---- derive --------------------------------------------------------------------------------

// The fine for the first buzz of a cycle being a wrong interruption.
function firstNeg(cycle, rules) {
  const { tossup, starterTypes } = rules;
  if (starterTypes.on && cycle.type === 'music') return starterTypes.musicNeg;
  if (starterTypes.on && cycle.type === 'picture') return starterTypes.pictureNeg;
  return tossup.neg;
}

function buzzPoints(buzz, position, cycle, rules, format, n = 2) {
  const { tossup } = rules;
  // Jackpot: a correct answer scores its clue's value; a wrong one 0 (spec 5.1).
  if (format === 'jackpot') return isCorrect(buzz) ? rules.trivia.jackpot[buzz.clue ?? 0] ?? 0 : 0;
  switch (buzz.result) {
    case 'power': return tossup.power ?? tossup.ten;   // a power kept after powers are switched off counts as 10
    case 'ten': return tossup.ten;
    // Only the first buzz of the cycle is fined; a lost turn is not a buzz (spec 5, shared rules). With more than two teams
    // (1.24.0, Tom 5 Dec 2026) every buzz but the last team's is fined: the first n - 1 buzzes.
    case 'neg': return position < n - 1 ? firstNeg(cycle, rules) : tossup.secondNeg;
    default: return 0;                                  // 'wrong': after the question ended
  }
}

// Whether a set is finished: it has a typed total, or every part is settled. A missed part is
// settled when bounce-backs are off or the other team has its mark. Part values play no part.
function bonusFinished(bonus, rules) {
  if (bonus.total !== null) return true;
  return bonus.parts.every(p => SETTLED.includes(p.ctrl) || (p.ctrl === 'missed' && (!bounceOn(rules) || p.other !== null)));
}

// A cycle closes on dead, on a correct answer with no bonus to follow (or once its set is
// finished), on the buzz allowed after time called (no rebound), or, once anything is entered
// against it, when neither team has a turn left: each has buzzed wrongly, lost its turn, taken
// its Streak turn or answered a Jackpot twice, or is kept out by jail or the Double Jump lock.
// `entry` is the cycle's entry from cycleEntries().
function isClosed(cycle, rules, entry) {
  if (cycle.dead) return true;
  if (answered(cycle)) return cycle.bonus === null || bonusFinished(cycle.bonus, rules);
  if (cycle.allowAfterTime && cycle.buzzes.length > 0) return true;
  // A Jackpot ends at its last clue too (1.26.0): once every team has had that clue, there is no clue left to read.
  const lastClue = entry.format === 'jackpot' && cycle.clue >= rules.trivia.jackpot.length - 1;
  return hasEntry(cycle) && entry.lockedOut.every((_, t) => shutOut(entry, t) || teamOut(cycle, t, entry.format)
    || (lastClue && triedClue(cycle, t, cycle.clue)));
}

// A set's points, each kept apart: the controlling team's own parts (or its typed total), the
// other team's bounce-backs, and the sweep reward when the controlling team got every part itself.
// Each set is worked out from its own parts alone, so nothing carries from one set to the next.
function bonusPoints(cycle, rules, n = 2) {
  const ownBonus = zeros(n), bounce = zeros(n), reward = zeros(n);
  if (!playsBonus(cycle)) return { ownBonus, bounce, reward };
  const team = controllingTeam(cycle), { parts, total } = cycle.bonus;
  const { partValue } = rules.bonus;
  const bounceValue = rules.bonus.bounce === 'same' ? partValue : (rules.bonus.bounce ?? 0);
  const count = test => parts.filter(test).length;
  ownBonus[team] = total ?? count(p => p.ctrl === 'got') * partValue;
  if (n === 2) bounce[1 - team] = count(p => isOffered(p, rules) && p.other === 'got') * bounceValue;   // none above two teams (8.3)
  if (total === null && parts.length > 0 && parts.every(p => p.ctrl === 'got')) reward[team] = rules.bonus.reward;
  return { ownBonus, bounce, reward };
}

// Bonus numbers (spec 5, v2 2.1), worked out in order from the record: per cycle, the set it plays as
// { number, heldKind, repeatOf }, or null when it plays none. An overtime starter plays none: if an
// edit left bonus marks on one, matchFlow has already set them aside (v2 2.3), so it takes no number.
// - Paired: cycle n plays set n, so a dead or no-bonus cycle skips its set.
// - Next unused: the lowest number from 1 up that no earlier cycle has played, hand-typed numbers
//   included, so a number typed ahead is skipped later and the gap before it is filled first. A typed
//   number that was already played is kept (it is what was read); `repeatOf` is then the question
//   number of the cycle that first played it, and null otherwise.
// - Paired, in a packet match (1.25.0): a set pairs with the tossup its question reads, as packet-match.js reads it: the
//   number typed with Change, else the lowest not yet read. Tossup 17 reads bonus 17, and the question after it goes back
//   to the lowest unread pair, as the Change box says. A tossup thrown out is replaced by the next number but takes no set
//   (the pairing is by place, as before), a hand-typed bonus number still wins, and a match with no typed number, which is
//   every match without a packet, pairs question n with set n as before.
// - UC held sets (paired only): a dead picture or music cycle queues its set. The next correct
//   normal starter plays the oldest held set instead of its own, which is skipped; a correct
//   picture or music starter plays its own set and leaves the queue alone. The starter type is
//   read from the record each time, so changing it during a bonus moves the set.
// A hand override changes only the number shown on its own cycle (under next unused it also uses
// that number up). A tossup thrown out after its bonus was read keeps that set's number used (v2 5.2), the typed
// one if it had one, else the lowest unused; a bonus thrown out uses up nothing, its replacement keeping the
// cycle's number. `closed` and `overtime` are per cycle.
function bonusNumbers(match, closed, overtime) {
  const { rules } = match;
  const paired = rules.bonus.numbering === 'paired';
  const heldSets = paired && rules.bonus.heldSets && rules.starterTypes.on;
  const queue = [];
  const played = new Map();                       // next unused: each number played so far, and the question that first played it
  const lowestUnused = () => { let number = 1; while (played.has(number)) number += 1; return number; };
  const reads = new Set();                        // paired: the tossups the questions so far read (a replacement is not counted)
  const lowestRead = () => { let number = 1; while (reads.has(number)) number += 1; return number; };
  return match.cycles.map((cycle, index) => {
    if (!paired && !overtime[index]) {                // v2 5.2: a set read before its tossup was thrown out stays used
      for (const read of readBonuses(cycle)) {
        const number = read.bonusNumberOverride ?? lowestUnused();
        if (!played.has(number)) played.set(number, index + 1);
      }
    }
    const own = isTossupNumber(cycle.tossupNumberOverride) ? cycle.tossupNumberOverride : lowestRead();   // the set that pairs with this starter
    reads.add(own);
    if (!playsBonus(cycle) || overtime[index]) {
      const dead = !answered(cycle) && closed[index];
      if (heldSets && dead && cycle.type !== 'normal') queue.push({ number: own, kind: cycle.type });
      return null;
    }
    let set = { number: paired ? own : lowestUnused(), heldKind: null };
    if (heldSets && cycle.type === 'normal' && queue.length > 0) {
      const held = queue.shift();
      set = { number: held.number, heldKind: held.kind };
    }
    const number = cycle.bonusNumberOverride ?? set.number;
    let repeatOf = null;
    if (!paired) {
      repeatOf = played.get(number) ?? null;
      if (repeatOf === null) played.set(number, index + 1);
    }
    return { number, heldKind: set.heldKind, repeatOf };
  });
}

// No one in jail: one entry per place of the match (4 in a game, 11 in a session).
const noJail = match => teamsOf(match).map(() => Array(seatCount(match)).fill(false));

// The state each cycle starts from, worked out in order from the record (spec 5.1), then the
// same for the cycle the next starter action would create:
// - format: the cycle's own; for the next cycle, the one carried on from the last (CARRY_ON);
// - eligible: a Split's seats (a copy), otherwise null;
// - jailed: per seat, whether it is in jail (false for empty seats); jailedOut: per team, whether
//   every filled seat is; lockedOut: per team, whether a Double Jump 2nd is closed to it, because
//   the other team got the 1st just before.
// A run of jailbreak cycles is one Jailbreak. A correct answerer is jailed from the next cycle on.
// After each cycle, a team with every named seat jailed breaks jail (all freed, its count up 1)
// when it has four named seats; a short team never does under Brick, and under No Advantage only
// while it has broken fewer times than the other team (Consensus's default since 1.26.0, as GradWrite's always was). Four-seat teams are checked first, so a
// short team can break in the same cycle as its opponents. Any other format ends the Jailbreak.
// A quarter marker ends all carrying on: the first cycle of a quarter carries nothing from the
// one before, so it plays as normal, nobody is jailed and nobody is locked out.
// Jail is per seat and the seats are the line-up's (v2 4.2, `lineups` from lineupsOf): a seat whose player
// changed since the cycle before starts out of jail, and "every named seat" is every seat filled in that cycle.
// In a buzzer session (1.15.0, Tom's answers of 22 Nov 2026) only the named places 0 to 9 go to jail: Other is several
// people, so it is never jailed and its team is never wholly out. The rules' sessionBreak says when a team breaks out:
// 'four' (the default) when four of its named players are out, as in a game, with a team of fewer than four named players
// under the short-team rule above; 'all' when every named player sitting is out, however many that is.
function cycleEntries(match, lineups) {
  const { rules } = match;
  const session = isSession(match);
  const allPlaces = Array.from({ length: seatCount(match) }, (_, seat) => seat);
  const jailable = session ? jailPlaces() : allPlaces;
  const breakAll = session && sessionBreakOf(rules) === 'all';
  const quarterEnds = new Set(match.markers.filter(m => m.type === 'quarter').map(m => m.afterCycleId));
  let jail = noJail(match), breaks = zeros(match.teams.length), prev = null;
  return [...match.cycles, null].map((cycle, index) => {
    const named = lineups[index].map(seats => jailable.filter(seat => seats[seat] !== null));
    const fullyJailed = (jail, t) => named[t].length > 0 && named[t].every(seat => jail[t][seat]);
    const outCount = (jail, t) => named[t].filter(seat => jail[t][seat]).length;
    const full = t => named[t].length >= 4;
    const breakOrder = teamsOf(match).filter(full).concat(teamsOf(match).filter(t => !full(t)));
    const before = prev && !quarterEnds.has(prev.id) ? prev : null;   // the cycle this one carries on from
    const carried = before ? CARRY_ON[formatOf(before, rules)] ?? 'normal' : 'normal';
    const format = cycle ? formatOf(cycle, rules) : carried;
    if (format !== 'jailbreak' || !before) { jail = noJail(match); breaks = zeros(match.teams.length); }
    if (index > 0) {
      for (const t of teamsOf(match)) for (const seat of allPlaces) if (lineups[index][t][seat] !== lineups[index - 1][t][seat]) jail[t][seat] = false;
    }
    // The Split list the next question carries on. In a session (1.15.0) a ticked place stays on the set only while the same
    // player sits there: one who leaves comes off it, and whoever arrives in that place is not on it.
    const carriedSplit = () => {
      const seats = before?.eligible?.map(list => [...list]) ?? null;
      if (!session || !seats || index === 0) return seats;
      return seats.map((list, t) => list.filter(seat => lineups[index][t][seat] === lineups[index - 1][t][seat]));
    };
    const locker = format === 'doubleJump2' && before && formatOf(before, rules) === 'doubleJump1' && answered(before)
      ? controllingTeam(before) : null;
    const entry = {
      format,
      eligible: format === 'split' ? (cycle ? cycle.eligible?.map(seats => [...seats]) ?? null : carriedSplit()) : null,
      jailed: jail.map((seats, t) => seats.map((inJail, seat) => inJail && named[t].includes(seat))),
      jailedOut: teamsOf(match).map(t => !session && fullyJailed(jail, t)),
      lockedOut: teamsOf(match).map(t => locker !== null && locker !== t),
    };
    if (cycle && format === 'jailbreak') {
      for (const b of cycle.buzzes) if (isCorrect(b) && isTeam(b.team, match) && jailable.includes(b.seat)) jail[b.team][b.seat] = true;
      for (const t of breakOrder) {
        const shortMay = rules.trivia.shortJail === 'noAdvantage' && breaks[t] < breaks[1 - t];
        let breaksOut;
        if (breakAll) breaksOut = fullyJailed(jail, t);
        else if (session && full(t)) breaksOut = outCount(jail, t) >= 4;
        else breaksOut = (named[t].length === 4 || shortMay) && fullyJailed(jail, t);
        if (breaksOut) { jail[t] = jail[t].map(() => false); breaks[t] += 1; }
      }
    }
    prev = cycle;
    return entry;
  });
}

// Entries an edit made impossible (spec 6.4): flagged here, never refused. Each flag is the code
// the live entry would have been refused with. (matchFlow adds 'after-end'.)
function cycleFlags(cycle, entry) {
  const flags = [];
  const anyBuzz = test => cycle.buzzes.some(test);
  const anyLost = test => cycle.lostTurn.some(test);
  if (anyBuzz(b => entry.lockedOut[b.team]) || anyLost(t => entry.lockedOut[t])) flags.push('double-jump-locked');
  if (anyBuzz(b => entry.jailed[b.team]?.[b.seat]) || anyLost(t => entry.jailedOut[t])) flags.push('jailed');
  if (entry.format === 'split' && anyBuzz(b => !(entry.eligible?.[b.team] ?? []).includes(b.seat))) flags.push('not-on-this-set');
  return flags;
}

// A cycle's points, from its own record and its entry from cycleEntries().
function scoreCycle(cycle, rules, entry) {
  const { format } = entry;
  const n = entry.lockedOut.length;                     // the match's teams
  const buzzes = cycle.buzzes.map((b, position) => {
    const points = buzzPoints(b, position, cycle, rules, format, n);
    return { team: b.team, seat: b.seat, result: b.result, points, penalised: points < 0 };
  });
  // A Streak turn scores its answers at the rules' value each, or 0 if it ended on a wrong answer.
  const streak = format !== 'streak' ? [] : cycle.streak.map(s => ({
    team: s.team, seat: s.seat, answers: s.answers, wrong: s.wrong,
    points: s.wrong ? 0 : s.answers * (rules.trivia.streak ?? 0),
  }));
  const tossupPoints = zeros(n);
  for (const b of [...buzzes, ...streak]) tossupPoints[b.team] += b.points;
  const { ownBonus, bounce, reward } = bonusPoints(cycle, rules, n);
  return {
    format, buzzes, streak, tossupPoints, ownBonus, bounce, reward,
    total: tossupPoints.map((_, t) => tossupPoints[t] + ownBonus[t] + bounce[t] + reward[t]),
  };
}

// A cycle's points with its bonus counting for nothing: the tossup points are all it scores.
const withoutBonus = scored => ({
  ...scored, ownBonus: zeros(scored.total.length), bounce: zeros(scored.total.length), reward: zeros(scored.total.length), total: [...scored.tossupPoints],
});

// The overtime rule for the nth overtime starter: under threeThenSuddenDeath the first three are
// 'threeStarters', scored normally with rebounds; every other one is 'suddenDeath' (under 'offer' too).
// 'offer' (1.23.0, a buzzer session's default; Tom, 5 Dec 2026): a tie at the end of regulation stands, as under 'none',
// unless the scorer chooses Sudden death (the suddenDeath action and its marker), which then plays as above.
const overtimeOn = match => match.rules.overtime !== 'none'
  && (match.rules.overtime !== 'offer' || match.markers.some(m => m.type === 'suddenDeath'));
const overtimeMode = (rules, number) => (rules.overtime === 'threeThenSuddenDeath' && number <= 3 ? 'threeStarters' : 'suddenDeath');

// Whether some buzz in a cycle leaves the scores apart, counting from `start`, the scores before it.
// The teams level at the top of `score` (1.24.0): with two teams, both when level. Sudden death is played by these alone.
export const topTeams = score => { const top = Math.max(...score); return score.flatMap((points, t) => (points === top ? [t] : [])); };
// Whether one of the `among` teams (those level when overtime began) is ahead of all the others: with two teams, apart.
const oneAhead = (score, among) => topTeams(among.map(t => score[t])).length === 1;
function apartAfterABuzz(start, buzzes, among = [0, 1]) {
  const score = [...start];
  return buzzes.some(b => {
    score[b.team] += b.points;
    return oneAhead(score, among);
  });
}

// Regulation, overtime and the end of the match (spec 6.3), worked out in order from the record:
// per cycle whether it is closed, whether it is an overtime starter and the running scores, and
// the phase. Regulation ends at the first of these to be reached: the rules' length in cycles
// closes; the length-th bonus round closes (dead starters are not bonus rounds); the cycle a
// time-called marker sits on closes (a marker before the first cycle ends it at once); the last
// quarter's marker is placed (trivia). If the scores are level then, overtime begins and ends the
// match itself, unless the rules have no overtime ('none', Consensus): a tie then stands, and
// regulation ends as it does with the scores apart. Under sudden death the match ends once an
// overtime starter closes with the scores apart, and a buzz that leaves them apart closes it at
// once, with no rebound; under three starters, after the third if the scores are apart, otherwise
// by sudden death from the fourth. Every cycle but the last is history, so it counts as finished even if an edit left it open.
// The match ends at the first of: an ended marker; regulation ending with the scores apart (only
// End match is left to do); overtime being decided. Only an edit can leave cycles after that
// point (spec 6.4): they are kept but take no part, so they are left out of the scores, are not
// overtime and play no bonus round, and derive() flags them 'after-end'. `endAt` is the index of
// the first of them, or null.
// An overtime starter never carries a bonus (spec 4). An edit can still leave bonus marks on a cycle
// that has become one (v2 2.3): the marks stay in the record, but the bonus counts for nothing. Its
// bonus points are taken out of `scored` (the result's `scored` is the list to use from here on), the
// cycle closes as soon as it is answered, as a live overtime starter does, it is not a bonus round,
// and `bonusInOvertime` says which cycles they are, so derive() can flag them.
function matchFlow(match, entries, scored) {
  const { rules, cycles, markers } = match;
  const n = cycles.length;
  const boundaryAfter = id => {
    if (id === null) return 0;
    const index = cycles.findIndex(c => c.id === id);
    return index < 0 ? null : index + 1;
  };
  // Where regulation ends, each as the index of the cycle it ends before; the bonus-round end is
  // added during the walk, once the length-th bonus round is found.
  const { length, unit } = rules.regulation;
  const ends = [];
  if (length != null && unit === 'cycles') ends.push(length);
  const time = markers.find(m => m.type === 'timeCalled');
  if (time) ends.push(boundaryAfter(time.afterCycleId));
  const quarterEnds = markers.filter(m => m.type === 'quarter').map(m => boundaryAfter(m.afterCycleId)).filter(b => b !== null);
  if (rules.trivia && quarterEnds.length >= rules.trivia.quarters) ends.push(Math.max(...quarterEnds));

  const endedMarker = markers.find(m => m.type === 'ended');
  let endAt = endedMarker ? boundaryAfter(endedMarker.afterCycleId) : null;

  const closed = [], overtime = [], running = [], bonusInOvertime = [];
  const counted = [...scored];                           // what each cycle scores once the match's flow is known
  const score = zeros(match.teams.length);
  let regulationEnd = null, level = false, overtimeCount = 0, decided = false, rounds = 0, among = teamsOf(match);
  for (let i = 0; i <= n; i++) {
    // Regulation may end where the match does, but never after it.
    const pastEnd = endAt !== null && i > endAt;
    const reached = i < n || n === 0 || closed[n - 1];
    if (!pastEnd && regulationEnd === null && reached && ends.includes(i)) {
      regulationEnd = i;
      among = topTeams(score);                          // the teams level at the top: both, with two teams level
      level = among.length >= 2 && overtimeOn(match);
      if (!level) endAt = i;
    }
    if (i === n) break;
    if (endAt !== null && i >= endAt) {
      closed.push(isClosed(cycles[i], rules, entries[i]));
      overtime.push(false);
      bonusInOvertime.push(false);
      running.push([...score]);
      continue;
    }
    const inOvertime = regulationEnd !== null && level;
    // In overtime only the teams level at the top play (1.24.0): the others are out of every overtime starter.
    const entry = inOvertime && among.length < match.teams.length
      ? { ...entries[i], lockedOut: entries[i].lockedOut.map((out, t) => out || !among.includes(t)) } : entries[i];
    let isDone = isClosed(cycles[i], rules, entry);
    let mode = null;
    const setAside = inOvertime && playsBonus(cycles[i]);
    if (setAside) {
      counted[i] = withoutBonus(scored[i]);
      isDone = true;
    }
    if (inOvertime) {
      overtimeCount += 1;
      mode = overtimeMode(rules, overtimeCount);
      if (mode === 'suddenDeath') isDone ||= apartAfterABuzz(score, counted[i].buzzes, among);
    }
    closed.push(isDone);
    overtime.push(inOvertime);
    bonusInOvertime.push(setAside);
    for (const t of teamsOf(match)) score[t] += counted[i].total[t];
    running.push([...score]);
    const finished = isDone || i < n - 1;
    if (finished && playsBonus(cycles[i]) && !setAside) {
      rounds += 1;
      if (unit === 'bonusRounds' && rounds === length) ends.push(i + 1);
    }
    if (inOvertime && finished && oneAhead(score, among) && (mode === 'suddenDeath' || overtimeCount === 3)) {
      decided = true;
      endAt = i + 1;
    }
  }

  const ended = decided || endedMarker !== undefined;
  // The overtime starter being played, or the next one; once the match has ended, the last.
  // None when the scores were not level at the end of regulation, or when a tie was ended by
  // hand before any overtime was played.
  let overtimePhase = null;
  if (regulationEnd !== null && level && (overtimeCount > 0 || !ended)) {
    const playing = ended || (n > 0 && overtime[n - 1] && !closed[n - 1]);
    const index = playing ? overtimeCount : overtimeCount + 1;
    overtimePhase = { mode: overtimeMode(rules, index), index, ...(match.teams.length > 2 ? { teams: among } : {}) };
  }
  return {
    closed, overtime, running, endAt, scored: counted, bonusInOvertime,
    phase: {
      halftimeAfterCycleId: halftimeOf(match, closed, regulationEnd),
      regulationOver: regulationEnd !== null,
      overtime: overtimePhase,
      ended,
      et: rules.etLabel === true && ended && overtime.some(Boolean),
      lightning: rules.lightningAfter != null && rounds >= rules.lightningAfter,
      quarter: quarterOf(match),
    },
  };
}

// Halftime: after the cycle a halftime marker names; else after the rules' halftime cycle, once it
// has closed within regulation; null until then.
function halftimeOf(match, closed, regulationEnd) {
  const marker = match.markers.find(m => m.type === 'halftime');
  if (marker) return marker.afterCycleId;
  const after = match.rules.regulation.halftimeAfter, n = match.cycles.length;
  if (!Number.isInteger(after) || after < 1 || after > n) return null;
  const finished = closed[after - 1] || after < n;
  const inRegulation = regulationEnd === null || after <= regulationEnd;
  return finished && inRegulation ? match.cycles[after - 1].id : null;
}

// ---- Stats (spec 6.6, research 6.1) ---------------------------------------------------------
// Worked out from derive()'s own cycles, so they always agree with the scores. A cycle flagged
// 'after-end' is left out of everything (R24), as it is left out of the scores, and a bonus flagged
// 'bonus-in-overtime' (v2 2.3) is left out of the bonuses heard and the parts. Points and tallies
// count as soon as they are entered, so a team's stats add up to its score at every moment. A set
// is a bonus heard as soon as it is opened (it is being read to the team, and a set cut off by the
// gong still counts), so PPB never passes its maximum; a starter is heard once its cycle closes.

const ratio = (top, bottom) => (bottom === 0 ? 0 : top / bottom);
const twoDecimals = number => Math.round(number * 100) / 100;

// One player's row: `id` ties it to a person (lineup.js), `seat` is the starter's own seat or null for the bench.
const blankPlayer = (id, name, seat) => ({
  id, name, seat,
  powers: 0, tens: 0, negs: 0, wrongs: 0, interruptsNoPenalty: 0, tossupPoints: 0, heard: 0, pp20: 0,
});

const blankTeamStats = score => ({
  score, tossupPoints: 0, ownBonus: 0, bonusesHeard: 0, ppb: 0, partsHeard: 0, partsGot: 0, conversion: 0,
  bounce: { points: 0, partsHeard: 0, partsGot: 0, conversion: 0 },
  rewards: 0, powers: 0, negs: 0, powersPerNeg: null,
});

// What one buzz adds to its player. A neg that cost nothing (a second team's, an unfined music or
// picture buzz, or any interruption under rules with no neg, such as PACE) is a wrong, and also an
// interrupt with no penalty. A Jackpot answer is its result like any buzz.
function tallyBuzz(player, buzz) {
  player.tossupPoints += buzz.points;
  if (buzz.result === 'power') player.powers += 1;
  else if (buzz.result === 'ten') player.tens += 1;
  else if (buzz.penalised) player.negs += 1;
  else {
    player.wrongs += 1;
    if (buzz.result === 'neg') player.interruptsNoPenalty += 1;
  }
}

// A set's parts for the two teams. The controlling team (`own`) heard the parts it marked got or
// missed (not passed, not cut off by the gong). The other team (`opponent`) heard the parts offered
// to it that it has answered; its points come from the cycle, valued by the rules' bounce-back value.
function tallyParts(cycle, rules, own, opponent) {
  for (const part of cycle.bonus.parts) {
    if (part.ctrl === 'got' || part.ctrl === 'missed') {
      own.partsHeard += 1;
      if (part.ctrl === 'got') own.partsGot += 1;
    }
    if (opponent && isOffered(part, rules) && part.other !== null) {
      opponent.bounce.partsHeard += 1;
      if (part.other === 'got') opponent.bounce.partsGot += 1;
    }
  }
}

// Per-player and per-team stats from the record and derive()'s cycles; `scores` are derive()'s and
// `lineups` is lineupsOf(match). A team's rows are its four starter seats, named or not, as in version 1
// (ids 's0' to 's3'), then one for each named bench player ('b0'...), whether or not they sat (v2 4.3). A
// buzz is tallied to whoever sat in that seat in that cycle, and a question heard to everyone who sat in it.
// A session's rows are its 11 places and its list, then cut to the named players who sat and Other last (session.js sessionRows).
function statsOf(match, cycles, scores, lineups) {
  const { rules } = match;
  const players = match.teams.map((_, t) => [
    ...Array.from({ length: seatCount(match) }, (_, seat) => blankPlayer(`s${seat}`, playerName(match, t, `s${seat}`), seat)),
    ...playersOf(match, t).filter(p => p.seat === null).map(p => blankPlayer(p.id, p.name, null)),
  ]);
  const byId = players.map(rows => new Map(rows.map(row => [row.id, row])));
  // A seat with nobody in it that still has an entry (a name cleared since) falls back to its starter's row, as in version 1.
  const rowIn = (t, seat, index) => byId[t].get(lineups[index][t][seat]) ?? byId[t].get(`s${seat}`);
  const teams = scores.map(blankTeamStats);
  match.cycles.forEach((cycle, index) => {
    const derived = cycles[index];
    if (derived.flags.includes('after-end')) return;
    for (const buzz of derived.buzzes) tallyBuzz(rowIn(buzz.team, buzz.seat, index), buzz);
    for (const turn of derived.streak) rowIn(turn.team, turn.seat, index).tossupPoints += turn.points;
    for (const t of teamsOf(match)) {
      teams[t].tossupPoints += derived.tossupPoints[t];
      teams[t].ownBonus += derived.ownBonus[t];
      teams[t].bounce.points += derived.bounce[t];
      teams[t].rewards += derived.reward[t];
    }
    if (playsBonus(cycle) && !derived.flags.includes('bonus-in-overtime')) {
      const ctrl = controllingTeam(cycle);
      tallyParts(cycle, rules, teams[ctrl], teams.length === 2 ? teams[1 - ctrl] : null);   // no bounce-backs above two teams
      teams[ctrl].bonusesHeard += 1;
    }
    if (derived.closed) {
      for (const t of teamsOf(match)) for (const id of new Set(lineups[index][t])) { const row = byId[t].get(id); if (row) row.heard += 1; }
    }
  });
  for (const team of players) for (const p of team) p.pp20 = ratio(20 * p.tossupPoints, p.heard);
  teams.forEach((team, t) => {
    team.powers = players[t].reduce((sum, p) => sum + p.powers, 0);
    team.negs = players[t].reduce((sum, p) => sum + p.negs, 0);
    team.ppb = twoDecimals(ratio(team.ownBonus, team.bonusesHeard));
    team.conversion = ratio(team.partsGot, team.partsHeard);
    team.bounce.conversion = ratio(team.bounce.partsGot, team.bounce.partsHeard);
    team.powersPerNeg = team.negs === 0 ? null : team.powers / team.negs;
  });
  return { players: isSession(match) ? players.map((rows, t) => sessionRows(rows, t, lineups)) : players, teams };
}

// The open question's entry as the screen sees it (1.24.0): in sudden death among three or four teams, a team not level at the
// top is shut out, so its places and Lose turn are grey before the first overtime starter too (matchFlow shuts it out of the
// starters themselves; buzz and lostTurn refuse it with checkInTiebreak's words).
function tiebreakEntry(entry, phase) {
  const among = phase.overtime?.teams;
  return among ? { ...entry, lockedOut: entry.lockedOut.map((out, t) => out || !among.includes(t)) } : entry;
}

// Whether a team may still answer: not kept out by jail or the Double Jump lock, with a turn left
// on the open cycle (if any), and on a Jackpot not yet tried on the clue being read.
function isLive(cycle, team, entry) {
  if (shutOut(entry, team)) return false;
  if (!cycle) return true;
  return !teamOut(cycle, team, entry.format) && !(entry.format === 'jackpot' && triedClue(cycle, team, cycle.clue));
}

// Whether an open starter is the one time was called on with a buzz allowed: it is marked
// allowAfterTime, or (a starter that already had a buzz in, which timeCalled leaves unmarked) it
// carries the time-called marker under rules that do not finish the cycle, since without the
// allowed buzz such a starter is closed or removed at time called.
const waitsAfterTime = (match, cycle) => cycle.allowAfterTime === true
  || (match.rules.atTime !== 'finishCycle' && match.markers.some(m => m.type === 'timeCalled' && m.afterCycleId === cycle.id));

// What can happen next. `cycle` is the open cycle, or null when there is none (the next starter
// action starts one, unless the stage is 'awaitingEnd' or 'ended'); `set` is its entry from
// bonusNumbers() and `entry` its entry from cycleEntries(), so with no cycle open the trivia
// fields describe the cycle the next starter action creates. `afterTimeBuzz`: the open starter
// waits for the one buzz allowed after time called (see waitsAfterTime).
function openState(match, cycle, set, entry, stage) {
  const { format } = entry;
  const clue = cycle?.clue ?? 0;
  return {
    cycleId: cycle?.id ?? null,
    stage,
    liveTeams: teamsOf(match).map(t => stage === 'starter' && isLive(cycle, t, entry)),
    canPower: stage === 'starter' && powersOn(match.rules),
    afterTimeBuzz: stage === 'starter' && cycle !== null && waitsAfterTime(match, cycle),
    bonus: stage === 'bonus' ? openBonus(cycle, match.rules, set) : null,
    format, clue,
    clueValue: format === 'jackpot' ? match.rules.trivia.jackpot[clue] : null,
    jailed: entry.jailed, eligible: entry.eligible,
  };
}

// The open set for the bonus panel: the controlling team, the set's number and held kind, each
// part with whether it has gone over to the other team, and whether Pass rest (an unmarked part
// left, where the rules allow it) and Enter total (never with bounce-backs) are on offer.
function openBonus(cycle, rules, set) {
  const { parts } = cycle.bonus;
  return {
    team: controllingTeam(cycle), number: set.number, heldKind: set.heldKind, repeatOf: set.repeatOf,
    parts: parts.map(p => ({ ctrl: p.ctrl, other: p.other, offered: isOffered(p, rules) })),
    canPassRest: rules.bonus.passRest && parts.some(p => p.ctrl === null),
    canTotal: !bounceOn(rules),
  };
}

// The quarter being played (spec 5.1): 1 plus the quarter markers placed, at most the rules'
// number of quarters; null under quizbowl rules.
function quarterOf(match) {
  const { trivia } = match.rules;
  if (!trivia) return null;
  return Math.min(1 + match.markers.filter(m => m.type === 'quarter').length, trivia.quarters);
}

// What a buzz did, naming the Jackpot clue: "10", or "jackpot clue 2 (30)", or "jackpot clue 2, wrong".
function buzzWords(buzz, points, format) {
  if (format !== 'jackpot') return RESULT_WORDS[buzz.result];
  const clue = `jackpot clue ${(buzz.clue ?? 0) + 1}`;
  return isCorrect(buzz) ? `${clue} (${points})` : `${clue}, ${RESULT_WORDS[buzz.result]}`;
}

// The latest thing that happened, for the room board: "Q12: Smith, power", "Q8: Jones, streak 4 (20)". A
// player is named as the line-up of that question has them (v2 4.1), or by team and seat when nobody sits there.
function lastEvent(match, cycles, lineups) {
  for (let i = match.cycles.length - 1; i >= 0; i--) {
    const cycle = match.cycles[i], derived = cycles[i], q = `Q${derived.number}`;
    const who = (team, seat) => playerName(match, team, lineups[i][team][seat]) || `${match.teams[team].name} seat ${seat + 1}`;
    if (cycle.dead) return `${q}: dead`;
    const at = cycle.buzzes.length - 1;
    if (at >= 0) {
      const b = cycle.buzzes[at];
      return `${q}: ${who(b.team, b.seat)}, ${buzzWords(b, derived.buzzes[at].points, derived.format)}`;
    }
    const turn = derived.streak.at(-1);
    if (turn) {
      return `${q}: ${who(turn.team, turn.seat)}, streak ${turn.answers}${turn.wrong ? ', wrong' : ` (${turn.points})`}`;
    }
    const lost = cycle.lostTurn.at(-1);
    if (lost !== undefined) return `${q}: ${match.teams[lost].name} lost its turn`;
  }
  return '';
}

// derive()'s result, and for applyAction the open cycle's entry from cycleEntries() (the next
// cycle's when none is open).
function analyse(match) {
  const { rules } = match;
  const lineups = lineupsOf(match);
  const entries = cycleEntries(match, lineups);
  const scored = match.cycles.map((cycle, index) => scoreCycle(cycle, rules, entries[index]));
  const { closed, overtime, running, endAt, phase, scored: counted, bonusInOvertime } = matchFlow(match, entries, scored);
  const sets = bonusNumbers(match, closed, overtime);
  const afterEnd = index => endAt !== null && index >= endAt;
  // Only the last cycle can be open; every earlier one is history. None is open once the match
  // has ended or waits to be ended.
  const awaitingEnd = phase.regulationOver && phase.overtime === null;
  const last = match.cycles.at(-1);
  const openCycle = !phase.ended && !awaitingEnd && last && !closed.at(-1) ? last : null;
  const cycles = match.cycles.map((cycle, index) => ({
    id: cycle.id, number: index + 1, overtime: overtime[index],
    bonusNumber: sets[index]?.number ?? null, heldKind: sets[index]?.heldKind ?? null,
    bonusRepeatOf: sets[index]?.repeatOf ?? null,
    ...counted[index],
    running: running[index], closed: closed[index],
    replacementBounds: replacementBounds(cycle, rules),
    flags: [...cycleFlags(cycle, entries[index]), ...(bonusInOvertime[index] ? ['bonus-in-overtime'] : []),
      ...(afterEnd(index) ? ['after-end'] : []), ...(replacementMissing(cycle, closed[index], cycle === openCycle) ? ['replacement-missing'] : [])],
  }));
  let stage = openCycle && answered(openCycle) ? 'bonus' : 'starter';
  if (awaitingEnd) stage = 'awaitingEnd';
  if (phase.ended) stage = 'ended';
  const entry = openCycle ? entries.at(-2) : entries.at(-1);
  const scores = [...(running.at(-1) ?? zeros(match.teams.length))];
  return {
    derived: {
      scores,
      cycles,
      open: openState(match, openCycle, openCycle ? sets.at(-1) : null, tiebreakEntry(entry, phase), stage),
      phase,
      stats: statsOf(match, cycles, scores, lineups),
      lastEvent: lastEvent(match, cycles, lineups),
    },
    entry,
  };
}

export function derive(match) {
  return analyse(match).derived;
}

// The scores a rule change would move (spec 6.4, "Changing a rule mid-match"): one entry per team
// whose score changes, labelled with the team's name, before and after. Nothing is changed.
export function ruleChangeDiff(match, newRules) {
  checkRules(newRules);
  const before = derive(match).scores;
  const after = derive({ ...match, rules: newRules }).scores;
  return teamsOf(match).filter(t => before[t] !== after[t])
    .map(t => ({ label: match.teams[t].name, before: before[t], after: after[t] }));
}
