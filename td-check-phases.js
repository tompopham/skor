// Phases of an event (the morning's pools, then the afternoon's playoffs): where a new phase starts, which teams each
// phase's games join into pools, and when a team that has stopped playing is finished rather than missing a game.

export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// THE FINISHED-TEAM RULE (1.19.0), open to change. With no
// schedule, a team that has no game after its last game in a later phase (the afternoon) is taken as knocked out or done,
// not as missing a game. Never in the first phase (a missing last-round game in the morning pools must be caught), and
// never with a schedule (the schedule decides). To change the rule, change this one function.
export function teamIsFinished({ phase, round, lastRound }) {
  return phase > 0 && lastRound !== null && lastRound !== undefined && round > lastRound;
}

// ---- Where a phase starts ----------------------------------------------------------------------------------------------------

// The rounds where a new phase starts, from each round's games as pairs of rows (1.19.0). A phase is a stretch
// of rounds whose games keep the same pools. A new one starts at the first round whose games either
//  (a) join two groups of teams that had played apart until then, each of three or more teams and unchanged in the round
//      before (two small groups joined in round 2 of a round robin are not it: the second round always joins the first
//      round's pairs); or
//  (b) after a pool of four or more has played every other team in it (its round robin is complete), involve only half the
//      pool or fewer: a final, semis or a playoff among one pool's teams. A double round robin is
//      not it: the round after the first cycle that is partial because a game is missing is followed by a full one.
export function phaseStarts(roundPairs) {
  const rounds = [...roundPairs.keys()].sort((a, b) => a - b);
  if (!rounds.length) return [];
  const starts = [rounds[0]];
  let pools = newPools();
  let previous = null;
  for (const [index, round] of rounds.entries()) {
    const pairs = roundPairs.get(round);
    if (startsNewPhase(pools, pairs, previous, roundPairs.get(rounds[index + 1]))) { starts.push(round); pools = newPools(); }
    addGames(pools, pairs, round);
    previous = round;
  }
  return starts;
}

// The groups of teams the games of one phase have joined so far, and what is known of each group (by its root team).
const newPools = () => ({
  parent: new Map(),    // team -> the team above it in its group (union-find)
  size: new Map(),      // root -> teams in the group
  changed: new Map(),   // root -> the round its team set last changed in
  members: new Map(),   // root -> Set of teams
  met: new Set(),       // pairs of teams that have played
  cycle: new Map(),     // root -> { rounds: rounds since complete, second: a second cycle is under way }
});

function rootOf(pools, x) {
  const { parent } = pools;
  if (!parent.has(x)) return undefined;
  while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); }
  return x;
}

// Whether this round's games (`pairs`) start a new phase, by rule (a) or (b) above. `previous` is the round before this
// one and `nextPairs` the next round's games (undefined for the last round).
function startsNewPhase(pools, pairs, previous, nextPairs) {
  const settled = x => pools.parent.has(x) && pools.size.get(rootOf(pools, x)) >= 3 && previous !== null && pools.changed.get(rootOf(pools, x)) < previous;
  if (pairs.some(([x, y]) => settled(x) && settled(y) && rootOf(pools, x) !== rootOf(pools, y))) return true;
  for (const root of new Set([...pools.parent.keys()].map(x => rootOf(pools, x)))) {
    if (poolEndsPhase(pools, root, pairs, nextPairs)) return true;
  }
  return false;
}

// Rule (b) for one group: its round robin is complete, and this round has only part of it playing.
function poolEndsPhase(pools, root, pairs, nextPairs) {
  const n = pools.size.get(root);
  if (n < 4 || pools.met.size === 0) return false;
  const have = [...pools.members.get(root)].reduce((sum, x, i, all) => sum + all.slice(i + 1).filter(y => pools.met.has(pairKey(x, y))).length, 0);
  if (have < (n * (n - 1)) / 2) return false;   // its round robin is not complete
  const state = pools.cycle.get(root) ?? { rounds: 0, second: false };
  pools.cycle.set(root, state);
  const inRound = playing(pools, root, pairs);
  const full = inRound >= n - 1;
  const perCycle = n % 2 === 0 ? n - 1 : n;
  if (inRound === 0) return false;   // a pool that sits a round out is not in it
  state.rounds += 1;
  if (full) { if (state.rounds === 1) state.second = true; return false; }
  if (inRound > n / 2) return false;   // a round with most of the pool in it, a game or two short
  if (state.second && state.rounds <= perCycle) return false;   // the second cycle of a double round robin
  if (state.rounds === 1 && nextPairs !== undefined && playing(pools, root, nextPairs) >= n - 1) { state.second = true; return false; }
  return true;
}

// How many teams of a group play in a round's games.
const playing = (pools, root, pairs) => pairs.filter(([x]) => rootOf(pools, x) === root).length * 2;

// Adds a round's games: new teams start a group of their own, and a game between two groups joins them.
function addGames(pools, pairs, round) {
  const { parent, size, changed, members, met } = pools;
  for (const [x, y] of pairs) {
    for (const team of [x, y]) if (!parent.has(team)) { parent.set(team, team); size.set(team, 1); changed.set(team, round); members.set(team, new Set([team])); }
    const rx = rootOf(pools, x);
    const ry = rootOf(pools, y);
    met.add(pairKey(x, y));
    if (rx !== ry) {
      parent.set(rx, ry); size.set(ry, size.get(rx) + size.get(ry)); changed.set(ry, round);
      for (const m of members.get(rx)) members.get(ry).add(m);
      members.delete(rx); pools.cycle.delete(rx); pools.cycle.delete(ry);
    }
  }
}

// ---- Each phase's pools -------------------------------------------------------------------------------------------------------

// The group of rows joined by games with `i`, in a phase's own set of groups (path-halving union-find).
export const topIn = (phase, i) => {
  while (phase.parent[i] !== i) { phase.parent[i] = phase.parent[phase.parent[i]]; i = phase.parent[i]; }
  return i;
};

// What each phase knows (1.19.0), from the games filed (`placed`: { round, rows: [a, b] }) and the grid's rows: `starts`,
// the round each phase starts in; `phaseOf(round)`, the index of the phase a round falls in; and for each phase `parent`
// (the groups of rows its games join), `has` (rows with a game in it), `met` (pairs that have played), `played` (group
// -> rounds it played), `last` (row -> its last round), `size` (group -> teams) and `known` (group -> every team is registered).
export function buildPhases(placed, rows) {
  const roundPairs = new Map();
  for (const { round, rows: [a, b] } of placed) roundPairs.set(round, [...(roundPairs.get(round) ?? []), [a, b]]);
  const starts = phaseStarts(roundPairs);
  const phaseOf = round => starts.reduce((p, start, k) => (round >= start ? k : p), 0);
  const phases = starts.map(() => ({ parent: rows.map((_, i) => i), has: new Set(), played: new Map(), last: new Map(), size: new Map(), known: new Map(), met: new Set() }));
  for (const { round, rows: [a, b] } of placed) {
    const phase = phases[phaseOf(round)];
    phase.has.add(a).add(b);
    phase.parent[topIn(phase, a)] = topIn(phase, b);
    phase.met.add(pairKey(a, b));
  }
  for (const [k, phase] of phases.entries()) tallyPhase(phase, placed.filter(p => phaseOf(p.round) === k), rows);
  return { starts, phaseOf, phases };
}

// Fills a phase's `played`, `last`, `size` and `known` once its groups are joined.
function tallyPhase(phase, games, rows) {
  for (const { round, rows: [a, b] } of games) {
    const root = topIn(phase, a);
    if (!phase.played.has(root)) phase.played.set(root, new Set());
    phase.played.get(root).add(round);
    for (const row of [a, b]) phase.last.set(row, Math.max(phase.last.get(row) ?? 0, round));
  }
  for (const i of phase.has) {
    phase.size.set(topIn(phase, i), (phase.size.get(topIn(phase, i)) ?? 0) + 1);
    phase.known.set(topIn(phase, i), (phase.known.get(topIn(phase, i)) ?? true) && rows[i].registered);
  }
}
