// Regulation, overtime and the end of the match, worked out in order from the record: which cycles are closed, which are
// overtime starters, the running scores and the phase of the match (matchFlow).

import { answered, bounceOn, hasEntry, playsBonus, SETTLED, shutOut, teamOut, teamsOf, topTeams, triedClue, zeros } from './engine-core.js';
import { withoutBonus } from './engine-score.js';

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

// The overtime rule for the nth overtime starter: under threeThenSuddenDeath the first three are
// 'threeStarters', scored normally with rebounds; every other one is 'suddenDeath' (under 'offer' too).
// 'offer' (1.23.0, a buzzer session's default): a tie at the end of regulation stands, as under 'none',
// unless the scorer chooses Sudden death (the suddenDeath action and its marker), which then plays as above.
const overtimeOn = match => match.rules.overtime !== 'none'
  && (match.rules.overtime !== 'offer' || match.markers.some(m => m.type === 'suddenDeath'));
const overtimeMode = (rules, number) => (rules.overtime === 'threeThenSuddenDeath' && number <= 3 ? 'threeStarters' : 'suddenDeath');

// Whether one of the `among` teams (those level when overtime began) is ahead of all the others: with two teams, apart.
const oneAhead = (score, among) => topTeams(among.map(t => score[t])).length === 1;

// Whether some buzz in a cycle leaves the scores apart, counting from `start`, the scores before it.
function apartAfterABuzz(start, buzzes, among = [0, 1]) {
  const score = [...start];
  return buzzes.some(b => {
    score[b.team] += b.points;
    return oneAhead(score, among);
  });
}

// The cycle boundary a marker names: the index of the cycle that follows it (0 for a marker before the first cycle), or null
// when it names a cycle the match no longer has.
function boundaryAfter(cycles, id) {
  if (id === null) return 0;
  const index = cycles.findIndex(c => c.id === id);
  return index < 0 ? null : index + 1;
}

// Where regulation can end, each as the index of the cycle it ends before: the rules' length in cycles, the cycle the
// time-called marker sits on, and the last quarter's marker (trivia). The bonus-round end is added during the walk, once
// the length-th bonus round is found (countBonusRound).
function regulationEnds(match) {
  const { rules, cycles, markers } = match;
  const { length, unit } = rules.regulation;
  const ends = [];
  if (length != null && unit === 'cycles') ends.push(length);
  const time = markers.find(m => m.type === 'timeCalled');
  if (time) ends.push(boundaryAfter(cycles, time.afterCycleId));
  const quarterEnds = markers.filter(m => m.type === 'quarter').map(m => boundaryAfter(cycles, m.afterCycleId)).filter(b => b !== null);
  if (rules.trivia && quarterEnds.length >= rules.trivia.quarters) ends.push(Math.max(...quarterEnds));
  return ends;
}

// What matchFlow keeps as it walks the cycles in order. Per cycle: whether it is `closed`, whether it is an `overtime` starter,
// the `running` scores, whether a bonus was set aside (`bonusInOvertime`) and the points it `counted`. For the match: the
// `score` so far; the cycle boundaries regulation can end at (`ends`); `regulationEnd`, where it did, and with it `among`, the
// teams level at the top, and `level`, whether overtime follows; `overtimeCount`; the `rounds` of bonuses played; `decided`, an
// overtime settled; and `endAt`, the index of the first cycle after the match's end.
function startWalk(match, scored) {
  const endedMarker = match.markers.find(m => m.type === 'ended');
  return {
    ends: regulationEnds(match), endedMarker,
    endAt: endedMarker ? boundaryAfter(match.cycles, endedMarker.afterCycleId) : null,
    closed: [], overtime: [], running: [], bonusInOvertime: [],
    counted: [...scored],                                 // what each cycle scores once the match's flow is known
    score: zeros(match.teams.length),
    regulationEnd: null, level: false, overtimeCount: 0, decided: false, rounds: 0, among: teamsOf(match),
  };
}

// Whether regulation ends before cycle `i`: at the first end reached, never after the match's own end, and with the last
// cycle closed (or no cycle at all).
function regulationEndsBefore(walk, i, n) {
  const pastEnd = walk.endAt !== null && i > walk.endAt;
  const reached = i < n || n === 0 || walk.closed[n - 1];
  return !pastEnd && walk.regulationEnd === null && reached && walk.ends.includes(i);
}

// The teams level at the top when regulation ends, and whether overtime follows: two or more are level and the rules play
// overtime. If not, the match ends there.
function levelAtEnd(match, score) {
  const among = topTeams(score);
  return { among, level: among.length >= 2 && overtimeOn(match) };
}

// An entry with every team outside `among` (the teams level at the top in sudden death, 1.24.0) shut out of the cycle.
export const outsideTiebreak = (entry, among) => ({ ...entry, lockedOut: entry.lockedOut.map((out, t) => out || !among.includes(t)) });

// One cycle inside the match: whether it closes, whether it is an overtime starter (and its mode), the points it counts. In
// overtime only the teams level at the top play, and a bonus is set aside (an overtime starter never carries one; the cycle
// closes as soon as it is answered). Sudden death closes it at once when a buzz leaves the scores apart. `entry` is the
// cycle's entry from cycleEntries() and `scoredCycle` its points.
function playCycle(walk, match, entry, scoredCycle, i) {
  const { rules } = match;
  const cycle = match.cycles[i];
  const inOvertime = walk.regulationEnd !== null && walk.level;
  const playing = inOvertime && walk.among.length < match.teams.length ? outsideTiebreak(entry, walk.among) : entry;
  const setAside = inOvertime && playsBonus(cycle);
  const counted = setAside ? withoutBonus(scoredCycle) : scoredCycle;
  const overtimeCount = walk.overtimeCount + (inOvertime ? 1 : 0);
  const mode = inOvertime ? overtimeMode(rules, overtimeCount) : null;
  let done = setAside || isClosed(cycle, rules, playing);
  if (mode === 'suddenDeath') done ||= apartAfterABuzz(walk.score, counted.buzzes, walk.among);
  return { done, inOvertime, setAside, counted, overtimeCount, mode };
}

// The length-th bonus round ends regulation under rules counted in bonus rounds; its end is found now and added to the list.
function countBonusRound(walk, regulation, i) {
  walk.rounds += 1;
  if (regulation.unit === 'bonusRounds' && walk.rounds === regulation.length) walk.ends.push(i + 1);
}

// Writes a played cycle's result into the walk: its records, the running score, a bonus round counted, an overtime decided.
function recordPlayed(walk, match, i, played) {
  const { cycles, rules } = match;
  const { done, inOvertime, setAside, counted, overtimeCount, mode } = played;
  walk.overtimeCount = overtimeCount;
  walk.counted[i] = counted;
  walk.closed.push(done);
  walk.overtime.push(inOvertime);
  walk.bonusInOvertime.push(setAside);
  for (const t of teamsOf(match)) walk.score[t] += counted.total[t];
  walk.running.push([...walk.score]);
  const finished = done || i < cycles.length - 1;
  if (finished && playsBonus(cycles[i]) && !setAside) countBonusRound(walk, rules.regulation, i);
  if (inOvertime && finished && oneAhead(walk.score, walk.among) && (mode === 'suddenDeath' || overtimeCount === 3)) {
    walk.decided = true;
    walk.endAt = i + 1;
  }
}

// A cycle after the match's end (only an edit can leave one): kept, but it takes no part in the score or in overtime.
function recordAfterEnd(walk, match, entry, i) {
  walk.closed.push(isClosed(match.cycles[i], match.rules, entry));
  walk.overtime.push(false);
  walk.bonusInOvertime.push(false);
  walk.running.push([...walk.score]);
}

// The overtime starter being played, or the next one; once the match has ended, the last.
// None when the scores were not level at the end of regulation, or when a tie was ended
// by hand before any overtime was played.
function overtimePhase(match, walk, ended) {
  if (!(walk.regulationEnd !== null && walk.level && (walk.overtimeCount > 0 || !ended))) return null;
  const n = match.cycles.length;
  const playing = ended || (n > 0 && walk.overtime[n - 1] && !walk.closed[n - 1]);
  const index = playing ? walk.overtimeCount : walk.overtimeCount + 1;
  return { mode: overtimeMode(match.rules, index), index, ...(match.teams.length > 2 ? { teams: walk.among } : {}) };
}

// The walk's end result: the lists per cycle, `endAt`, and the match's phase.
function flowResult(match, walk, ended) {
  const { rules } = match;
  return {
    closed: walk.closed, overtime: walk.overtime, running: walk.running, endAt: walk.endAt, scored: walk.counted,
    bonusInOvertime: walk.bonusInOvertime,
    phase: {
      halftimeAfterCycleId: halftimeOf(match, walk.closed, walk.regulationEnd),
      regulationOver: walk.regulationEnd !== null,
      overtime: overtimePhase(match, walk, ended),
      ended,
      et: rules.etLabel === true && ended && walk.overtime.some(Boolean),
      lightning: rules.lightningAfter != null && walk.rounds >= rules.lightningAfter,
      quarter: quarterOf(match),
    },
  };
}

// Regulation, overtime and the end of the match, worked out in order from the record:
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
// point: they are kept but take no part, so they are left out of the scores, are not
// overtime and play no bonus round, and derive() flags them 'after-end'. `endAt` is the index of
// the first of them, or null.
// An overtime starter never carries a bonus. An edit can still leave bonus marks on a cycle
// that has become one: the marks stay in the record, but the bonus counts for nothing. Its
// bonus points are taken out of `scored` (the result's `scored` is the list to use from here on), the
// cycle closes as soon as it is answered, as a live overtime starter does, it is not a bonus round,
// and `bonusInOvertime` says which cycles they are, so derive() can flag them.
export function matchFlow(match, entries, scored) {
  const n = match.cycles.length;
  const walk = startWalk(match, scored);
  for (let i = 0; i <= n; i += 1) {
    if (regulationEndsBefore(walk, i, n)) {
      walk.regulationEnd = i;
      Object.assign(walk, levelAtEnd(match, walk.score));
      if (!walk.level) walk.endAt = i;
    }
    if (i === n) break;
    if (walk.endAt !== null && i >= walk.endAt) recordAfterEnd(walk, match, entries[i], i);
    else recordPlayed(walk, match, i, playCycle(walk, match, entries[i], scored[i], i));
  }
  return flowResult(match, walk, walk.decided || walk.endedMarker !== undefined);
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

// The quarter being played: 1 plus the quarter markers placed, at most the rules'
// number of quarters; null under quizbowl rules.
function quarterOf(match) {
  const { trivia } = match.rules;
  if (!trivia) return null;
  return Math.min(1 + match.markers.filter(m => m.type === 'quarter').length, trivia.quarters);
}
