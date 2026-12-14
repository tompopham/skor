// What each cycle scores, worked out from the record alone: the points of a buzz and of a bonus, the state a cycle starts from
// (jail and the Double Jump lock carried on from the cycles before), the bonus numbers and the flags an edit can leave.

import { readBonuses } from './protests.js';
import { isSession, jailPlaces, seatCount, sessionBreakOf } from './session.js';
import { isTossupNumber } from './packet-match.js';
import { isCorrect, isTeam } from './util.js';
import { answered, CARRY_ON, controllingTeam, formatOf, isOffered, playsBonus, teamsOf, zeros } from './engine-core.js';

// The fine for the first buzz of a cycle being a wrong interruption.
function firstNeg(cycle, rules) {
  const { tossup, starterTypes } = rules;
  if (starterTypes.on && cycle.type === 'music') return starterTypes.musicNeg;
  if (starterTypes.on && cycle.type === 'picture') return starterTypes.pictureNeg;
  return tossup.neg;
}

function buzzPoints(buzz, position, cycle, rules, format, n = 2) {
  const { tossup } = rules;
  // Jackpot: a correct answer scores its clue's value; a wrong one 0.
  if (format === 'jackpot') return isCorrect(buzz) ? rules.trivia.jackpot[buzz.clue ?? 0] ?? 0 : 0;
  switch (buzz.result) {
    case 'power': return tossup.power ?? tossup.ten;   // a power kept after powers are switched off counts as 10
    case 'ten': return tossup.ten;
    // Only the first buzz of the cycle is fined; a lost turn is not a buzz. With more than two teams
    // (1.24.0) every buzz but the last team's is fined: the first n - 1 buzzes.
    case 'neg': return position < n - 1 ? firstNeg(cycle, rules) : tossup.secondNeg;
    default: return 0;                                  // 'wrong': after the question ended
  }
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
  if (n === 2) bounce[1 - team] = count(p => isOffered(p, rules) && p.other === 'got') * bounceValue;   // none above two teams
  if (total === null && parts.length > 0 && parts.every(p => p.ctrl === 'got')) reward[team] = rules.bonus.reward;
  return { ownBonus, bounce, reward };
}

// Bonus numbers, worked out in order from the record: per cycle, the set it plays as
// { number, heldKind, repeatOf }, or null when it plays none. An overtime starter plays none: if an
// edit left bonus marks on one, matchFlow has already set them aside, so it takes no number.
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
// that number up). A tossup thrown out after its bonus was read keeps that set's number used, the typed
// one if it had one, else the lowest unused; a bonus thrown out uses up nothing, its replacement keeping the
// cycle's number. `closed` and `overtime` are per cycle.
export function bonusNumbers(match, closed, overtime) {
  const { rules } = match;
  const paired = rules.bonus.numbering === 'paired';
  const heldSets = paired && rules.bonus.heldSets && rules.starterTypes.on;
  const queue = [];
  const played = new Map();                       // next unused: each number played so far, and the question that first played it
  const lowestUnused = () => { let number = 1; while (played.has(number)) number += 1; return number; };
  const reads = new Set();                        // paired: the tossups the questions so far read (a replacement is not counted)
  const lowestRead = () => { let number = 1; while (reads.has(number)) number += 1; return number; };
  return match.cycles.map((cycle, index) => {
    if (!paired && !overtime[index]) {                // a set read before its tossup was thrown out stays used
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

// The match-wide facts the carrying on from one cycle to the next needs: the places that can go to jail (a session's named
// places, never Other), how a session team breaks out, and the quarter ends, which nothing carries across.
function carryContext(match) {
  const { rules } = match;
  const session = isSession(match);
  const allPlaces = Array.from({ length: seatCount(match) }, (_, seat) => seat);
  return {
    match, rules, session, allPlaces,
    jailable: session ? jailPlaces() : allPlaces,
    breakAll: session && sessionBreakOf(rules) === 'all',
    quarterEnds: new Set(match.markers.filter(m => m.type === 'quarter').map(m => m.afterCycleId)),
  };
}

// The places each team has filled in a cycle's line-up, of those that can go to jail.
const namedPlaces = (ctx, lineup) => lineup.map(seats => ctx.jailable.filter(seat => seats[seat] !== null));
const fullyJailed = (jail, named, t) => named[t].length > 0 && named[t].every(seat => jail[t][seat]);
const outCount = (jail, named, t) => named[t].filter(seat => jail[t][seat]).length;

// The format a cycle plays as when nothing of its own says: the one carried on from the cycle before.
const carriedFormat = (before, rules) => (before ? CARRY_ON[formatOf(before, rules)] ?? 'normal' : 'normal');

// A seat whose player changed since the cycle before starts out of jail. Changes `jail`.
function freeChangedSeats(ctx, jail, lineups, index) {
  for (const t of teamsOf(ctx.match)) {
    for (const seat of ctx.allPlaces) if (lineups[index][t][seat] !== lineups[index - 1][t][seat]) jail[t][seat] = false;
  }
}

// The Split list of a cycle: its own (a copy), or for the next question the one carried on. In a session (1.15.0) a ticked
// place stays on the set only while the same player sits there: one who leaves comes off it, and whoever arrives in that
// place is not on it.
function splitSeats(ctx, cycle, before, lineups, index) {
  if (cycle) return cycle.eligible?.map(seats => [...seats]) ?? null;
  const seats = before?.eligible?.map(list => [...list]) ?? null;
  if (!ctx.session || !seats || index === 0) return seats;
  return seats.map((list, t) => list.filter(seat => lineups[index][t][seat] === lineups[index - 1][t][seat]));
}

// The team a Double Jump 2nd is closed to the other of: the one that got the 1st just before, or null.
function doubleJumpLocker(format, before, rules) {
  const second = format === 'doubleJump2' && before && formatOf(before, rules) === 'doubleJump1' && answered(before);
  return second ? controllingTeam(before) : null;
}

// Whether team `t` breaks out of jail after this cycle. A session team of four or more named players breaks when four are out,
// or when every one is under the 'all' rule; otherwise a team breaks when all its named seats are out, if it has four, or
// (a short team) under No Advantage while it has broken fewer times than the other team.
function breaksOut(ctx, walk, named, t) {
  const { rules, session, breakAll } = ctx;
  if (breakAll) return fullyJailed(walk.jail, named, t);
  if (session && named[t].length >= 4) return outCount(walk.jail, named, t) >= 4;
  const shortMay = rules.trivia.shortJail === 'noAdvantage' && walk.breaks[t] < walk.breaks[1 - t];
  return (named[t].length === 4 || shortMay) && fullyJailed(walk.jail, named, t);
}

// A Jailbreak cycle's end: each correct answerer goes to jail, then each team with every named seat jailed breaks out (all
// freed, its count up 1). Four-seat teams are checked first, so a short team can break in the same cycle as its opponents.
// Changes `walk.jail` and `walk.breaks`.
function jailAndBreak(ctx, walk, cycle, named) {
  const { match, jailable } = ctx;
  for (const b of cycle.buzzes) if (isCorrect(b) && isTeam(b.team, match) && jailable.includes(b.seat)) walk.jail[b.team][b.seat] = true;
  const full = t => named[t].length >= 4;
  for (const t of teamsOf(match).filter(full).concat(teamsOf(match).filter(t => !full(t)))) {
    if (breaksOut(ctx, walk, named, t)) {
      walk.jail[t] = walk.jail[t].map(() => false);
      walk.breaks[t] += 1;
    }
  }
}

// One cycle's entry, from the `walk` so far (the jail and the break counts carried on, and the cycle before); then the walk
// moves on past this cycle. `cycle` is null for the cycle the next starter action would create.
function entryAt(ctx, walk, lineups, cycle, index) {
  const { match, rules, session } = ctx;
  const named = namedPlaces(ctx, lineups[index]);
  const before = walk.prev && !ctx.quarterEnds.has(walk.prev.id) ? walk.prev : null;   // the cycle this one carries on from
  const format = cycle ? formatOf(cycle, rules) : carriedFormat(before, rules);
  if (format !== 'jailbreak' || !before) {
    walk.jail = noJail(match);
    walk.breaks = zeros(match.teams.length);
  }
  if (index > 0) freeChangedSeats(ctx, walk.jail, lineups, index);
  const locker = doubleJumpLocker(format, before, rules);
  const entry = {
    format,
    eligible: format === 'split' ? splitSeats(ctx, cycle, before, lineups, index) : null,
    jailed: walk.jail.map((seats, t) => seats.map((inJail, seat) => inJail && named[t].includes(seat))),
    jailedOut: teamsOf(match).map(t => !session && fullyJailed(walk.jail, named, t)),
    lockedOut: teamsOf(match).map(t => locker !== null && locker !== t),
  };
  if (cycle && format === 'jailbreak') jailAndBreak(ctx, walk, cycle, named);
  walk.prev = cycle;
  return entry;
}

// The state each cycle starts from, worked out in order from the record, then the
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
// Jail is per seat and the seats are the line-up's (`lineups` from lineupsOf): a seat whose player
// changed since the cycle before starts out of jail, and "every named seat" is every seat filled in that cycle.
// In a buzzer session (1.15.0) only the named places 0 to 9 go to jail: Other is several
// people, so it is never jailed and its team is never wholly out. The rules' sessionBreak says when a team breaks out:
// 'four' (the default) when four of its named players are out, as in a game, with a team of fewer than four named players
// under the short-team rule above; 'all' when every named player sitting is out, however many that is.
export function cycleEntries(match, lineups) {
  const ctx = carryContext(match);
  const walk = { jail: noJail(match), breaks: zeros(match.teams.length), prev: null };
  return [...match.cycles, null].map((cycle, index) => entryAt(ctx, walk, lineups, cycle, index));
}

// Entries an edit made impossible: flagged here, never refused. Each flag is the code
// the live entry would have been refused with. (matchFlow adds 'after-end'.)
export function cycleFlags(cycle, entry) {
  const flags = [];
  const anyBuzz = test => cycle.buzzes.some(test);
  const anyLost = test => cycle.lostTurn.some(test);
  if (anyBuzz(b => entry.lockedOut[b.team]) || anyLost(t => entry.lockedOut[t])) flags.push('double-jump-locked');
  if (anyBuzz(b => entry.jailed[b.team]?.[b.seat]) || anyLost(t => entry.jailedOut[t])) flags.push('jailed');
  if (entry.format === 'split' && anyBuzz(b => !(entry.eligible?.[b.team] ?? []).includes(b.seat))) flags.push('not-on-this-set');
  return flags;
}

// A cycle's points, from its own record and its entry from cycleEntries().
export function scoreCycle(cycle, rules, entry) {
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
export const withoutBonus = scored => ({
  ...scored, ownBonus: zeros(scored.total.length), bounce: zeros(scored.total.length), reward: zeros(scored.total.length), total: [...scored.tossupPoints],
});
