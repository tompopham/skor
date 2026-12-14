// derive(): the scores, the cycles, the open state, the phase and the stats, worked out from the record alone (nothing derived
// is stored). analyse() also gives applyAction the open cycle's starting state.

import { lineupsOf, playerName, playersOf } from './lineup.js';
import { replacementBounds, replacementMissing } from './protests.js';
import { isSession, seatCount, sessionRows } from './session.js';
import { isCorrect } from './util.js';
import {
  answered, bounceOn, controllingTeam, isOffered, playsBonus, powersOn, RESULT_WORDS, shutOut, teamOut, teamsOf, triedClue,
  zeros,
} from './engine-core.js';
import { bonusNumbers, cycleEntries, cycleFlags, scoreCycle } from './engine-score.js';
import { matchFlow, outsideTiebreak } from './engine-flow.js';

// ---- Stats ----------------------------------------------------------------------------------
// Worked out from derive()'s own cycles, so they always agree with the scores. A cycle flagged
// 'after-end' is left out of everything, as it is left out of the scores, and a bonus flagged
// 'bonus-in-overtime' is left out of the bonuses heard and the parts. Points and tallies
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
// (ids 's0' to 's3'), then one for each named bench player ('b0'...), whether or not they sat. A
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
  return among ? outsideTiebreak(entry, among) : entry;
}

// Whether a team may still answer: not kept out by jail or the Double Jump lock, with a turn left
// on the open cycle (if any), and on a Jackpot not yet tried on the clue being read.
export function isLive(cycle, team, entry) {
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

// What a buzz did, naming the Jackpot clue: "10", or "jackpot clue 2 (30)", or "jackpot clue 2, wrong".
function buzzWords(buzz, points, format) {
  if (format !== 'jackpot') return RESULT_WORDS[buzz.result];
  const clue = `jackpot clue ${(buzz.clue ?? 0) + 1}`;
  return isCorrect(buzz) ? `${clue} (${points})` : `${clue}, ${RESULT_WORDS[buzz.result]}`;
}

// The latest thing that happened, for the room board: "Q12: Smith, power", "Q8: Jones, streak 4 (20)". A
// player is named as the line-up of that question has them, or by team and seat when nobody sits there.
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
export function analyse(match) {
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
