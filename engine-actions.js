// The action reducer: every action handler (starter, trivia, bonus, match flow, clock and substitution), the ACTIONS table and
// applyAction, which returns a new match with one action applied or throws a RefusedError.

import { clockRunning } from './clock.js';
import { inWindow, lineupAt, lineupsOf, playerName, playersOf, subsRules } from './lineup.js';
import { addProtest, keepsRecord, setProtestStatus, throwOut } from './protests.js';
import { addPlayer, checkSessionSub, isSession, movePlayer, strandedArrivalText, strandedBuzzText, strandedMoveText } from './session.js';
import { checkBonusRead, checkPowerWord, checkWord, markWord, setTossupNumber, tossupNumbers } from './packet-match.js';
import { bareSet, RefusedError } from './record.js';
import { isTeam, teamWords } from './util.js';
import {
  addCycle, answered, CORRECT, formatOf, hasEntry, isOffered, isSeat, lastSeat, PART_RESULTS, PART_SIDES, teamOut, teamsOf,
  topTeams,
} from './engine-core.js';
import {
  checkBonusNumber, checkBuzz, checkCarried, checkFormat, checkInRegulation, checkInTiebreak, checkNotEnded, checkOffered,
  checkPartCount, checkPassRest, checkSplitSeats, checkStarterType, checkStreakTurn, checkTeamTurn, checkTotal,
  refuseIfAnswered, slotOf,
} from './engine-refuse.js';
import { analyse, isLive } from './engine-derive.js';
import { deleteCycle, insertCycle, note, replaceCycle, setRules } from './engine-edit.js';

// ---- Actions -------------------------------------------------------------------------------
// Each handler changes its own copy of the match, or throws a RefusedError. `open` and `phase` are
// derive()'s open state and phase for the match before the action, and `entry` the open cycle's
// starting state from cycleEntries() (the next cycle's when none is open); a starter action with
// no cycle open adds one. `now` is the time of the action, a sixth argument only the handlers
// that stamp a time use, and a seventh is derive()'s result before the action (the throw-out's). A refusal
// may come after the handler has changed its copy: the copy is then thrown away.

const openCycleOf = (match, open) => match.cycles.find(c => c.id === open.cycleId) ?? null;

// A cycle started by a starter action, in the format carried on from the one before, opened
// at `now`. An overtime starter never carries a bonus, so it is marked noBonus as it starts.
function startCycle(match, entry, phase, now) {
  const cycle = addCycle(match);
  cycle.openedAt = now;
  cycle.format = entry.format;
  cycle.eligible = entry.eligible;
  if (phase.overtime) cycle.noBonus = true;
  return cycle;
}

// Removes the open cycle, which has nothing entered against it. A marker on it moves to the cycle
// before (or to before the first cycle), as markers move with their cycles. A cycle with a protest or
// a thrown-out question stays, so the marker the caller adds goes after it.
function dropOpenCycle(match) {
  if (keepsRecord(match.cycles.at(-1))) return;
  const { id } = match.cycles.pop();
  const before = match.cycles.at(-1)?.id ?? null;
  for (const marker of match.markers) if (marker.afterCycleId === id) marker.afterCycleId = before;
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

// Jackpot (1.26.0): when nobody can answer the clue being read, the reader goes on to the next clue (the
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

// Sets the open starter's type (UC picture and music). It may be changed until the cycle closes,
// since derive() reworks the fine from the record.
function starterType(match, { kind }, open, entry, phase, now) {
  checkStarterType(match, kind);
  (openCycleOf(match, open) ?? startCycle(match, entry, phase, now)).type = kind;
}

// ---- Trivia actions -------------------------------------------------------------------------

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

// ---- Bonus actions --------------------------------------------------------------------------

// The cycle whose set is open; every bonus action is refused when there is none.
function bonusCycle(match, open) {
  const cycle = open.stage === 'bonus' ? openCycleOf(match, open) : null;
  if (!cycle?.bonus) throw new RefusedError('no-open-bonus', 'there is no bonus open');
  return cycle;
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

// A typed total for a graded set. It stands instead of the part marks, so they are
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

// ---- Match flow actions (halftime, time called, end of match) -------------------------------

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

// ---- Clock actions --------------------------------------------------------------------------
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

// ---- Substitution actions -------------------------------------------------------------------
// A swap is a marker after the last question, so it takes effect from the next one; lineup.js works out who
// sits where from the markers, so nothing here changes a question already played. Like the clock's actions,
// these never start the clock or stamp a question, and none changes a score.

// A swap: `player` (an id, 's0' to 's3' or 'b0'...) into `seat`, or null to leave it empty and play short.
// Whoever had the seat is off. Refused while a question is open, for a player the team does not have, for
// one already in a seat (the seat they hold included), and, unless `confirmed`, outside the rules' windows
// (the refusal carries the rules' `source` and `windows`, for the page to say so). Filling an empty seat
// never needs confirming (a late arrival joins at the next question, ACF C.12.c). In a buzzer session no swap needs it
// (the windows are not checked for a session), and Other's place is refused (session.js checkSessionSub).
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
// another seat. The later swap has to go first (a player cannot sit in two seats at once).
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

// Starter actions are refused once the match has ended, or while it waits to be ended after
// regulation; bonus actions once it has ended. Match flow actions make their own checks, and
// edit actions are open at any time.
const STARTER_ACTIONS = { buzz, dead, lostTurn, starterType, format: setFormat, nextClue, streak: streakTurn, tossupNumber };
const BONUS_ACTIONS = { part, allGot, noneGot, closeBonus, passRest, bonusTotal, bonusNumber };
const FLOW_ACTIONS = { halftime, timeCalled, endMatch, endQuarter, suddenDeath };
const CLOCK_ACTIONS = { clock: setClock, timeout: callTimeout };
const LINEUP_ACTIONS = { sub, addBench, deleteSub, move: movePlayer, addPlayer };   // move and addPlayer: sessions only (session.js)
const PROTEST_ACTIONS = { protest: addProtest, protestStatus: setProtestStatus, throwOut };   // untimed like the edits
const EDIT_ACTIONS = { replaceCycle, deleteCycle, insertCycle, note, setRules, word: markWord };   // word: packet mode, 1.14.0

const ACTIONS = { ...STARTER_ACTIONS, ...BONUS_ACTIONS, ...FLOW_ACTIONS, ...CLOCK_ACTIONS, ...LINEUP_ACTIONS, ...PROTEST_ACTIONS, ...EDIT_ACTIONS };

function checkInPlay(type, { open, phase }) {
  const starter = Object.hasOwn(STARTER_ACTIONS, type);
  if (starter || Object.hasOwn(BONUS_ACTIONS, type)) checkNotEnded(phase);
  if (starter && open.stage === 'awaitingEnd') {
    throw new RefusedError('regulation-over', 'regulation is over and the scores are not level, so the match can only be ended');
  }
}

// What the clock does around an action, after the handler has run on the copy `next`; `before`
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
