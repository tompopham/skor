// The second job: a team with no game, or two, in a round. Walks the grid round by round and gives the "doubles" list (teams
// with two games in a round, a game filed twice, a team on both sides) and the "gaps" list (a game missing, a team with no
// game, a round with no files, a pool of three short of a game), with the fix each wrong round or name already explains.
//
// `world` is what checkGames has worked out by then: games, tournament, registered, rows, gameRows, selfGames, gridRows,
// placed, exact, scheduled, phases, phaseOf, starts, seen, roundsSeen, holes, listHoles, gridRounds, folderNames, rounds
// (the round items) and causes (causeLinks below). Each helper names the parts it reads.

import { joinAnd, plural } from './util.js';
import { folderRound, roundFromFolder } from './td-check-read.js';
import { fileName, item, namedFiles } from './td-check-items.js';
import { lower, yellowFruitFindsPlayer, yellowFruitTeam } from './td-check-names.js';
import { pairKey, topIn } from './td-check-phases.js';

// ---- What explains a double or a gap ----------------------------------------------------------------------------------------

// A game YellowFruit will put in the wrong round gives its teams a double there and a gap in its real round, and a team
// not in the tournament file takes the place of a registered one. Those items get the same fix as the game's own item or
// the name's, so one fix is not read as three. `rounds` are the round items, `strayItemOfRow` maps the row of a team not in
// the tournament file to its name item, and `cells` is the grid's cells by row and round.
export function causeLinks({ rounds, gameRows, strayItemOfRow, cells }) {
  const causedBy = new Map();   // `${round}|${row}` -> the game's round item
  for (const entry of rounds.filter(r => (r.kind === 'inside' || r.kind === 'moved') && !r.beyond)) {
    for (const row of gameRows.get(entry.path)) {
      causedBy.set(`${entry.round}|${row}`, entry);
      causedBy.set(`${entry.real}|${row}`, entry);
    }
  }
  const causeOf = (round, teamRows) => teamRows.map(row => causedBy.get(`${round}|${row}`)).find(Boolean);
  // A team not in the tournament file has "no game" in the rounds it did not play, and the team it stands for has none in the
  // rounds it did. Those gaps point at the name item.
  const strayCause = (round, teamRows) => {
    for (const row of teamRows) if (strayItemOfRow.has(row)) return strayItemOfRow.get(row);
    for (const [row, nameItem] of strayItemOfRow) if ((cells[row].get(round) ?? []).length) return nameItem;
    return null;
  };
  return {
    causeOf,
    causeFix: entry => `Fix: Leave ${fileName(entry.path)} out of the main import and import it with round ${entry.real}'s own Import button (see Rounds that don't match). Then this goes away.`,
    // An item a wrong round causes keeps that game's path in `cause`, so the top line counts the one fix, not each item.
    caused: entry => (entry ? { cause: entry.path, causeKind: entry.kind } : {}),
    strayCause,
    strayFix: nameItem => `Fix: Fix the team name "${nameItem.name}" first (see Names not in the tournament file). Then this goes away.`,
    strayLink: nameItem => ({ cause: `name:${nameItem.name}`, causeKind: 'name' }),
  };
}

// ---- The walk ----------------------------------------------------------------------------------------------------------------

// Gives `doubles`, `gaps` and `covered`: the copies a "filed twice" item says to delete, whose own round items are left out.
export function doublesAndGaps(world) {
  const { gridRounds, roundsSeen, exact, listHoles, holes, seen } = world;
  const doubles = [];
  const gaps = [];
  const covered = new Set();
  if (!listHoles) {
    gaps.push(item('manyempty', 'Round numbers look wrong', 'Fix: Check the round inside each game file: one probably has a typo.',
      `${holes.length} rounds between round ${seen[0]} and round ${seen.at(-1)} have no games.`, { round: null, teams: [] }));
  }
  for (const round of gridRounds) {
    if (!roundsSeen.has(round)) {
      gaps.push(item('emptyround', `No games in round ${round}`, `Fix: Find the round ${round} game files, unless round ${round} was not played.`,
        'There are games in the rounds before and after it.', { round, teams: [] }));
    }
    doubles.push(...selfGameItems(round, world));
    const { groups, gapRows } = cellsOfRound(round, world.gridRows);
    doubles.push(...[...groups.values()].map(group => doubleItem(group, round, world, covered)));
    if (!exact.has(round)) gaps.push(...poolGaps(round, world, gapRows));
    else if (roundsSeen.has(round)) gaps.push(...scheduledGaps(round, world));
  }
  gaps.push(...poolOfThreeGaps(world), ...scheduledEmptyRounds(world), ...noGamesAtAll(world));
  return { doubles, gaps, covered };
}

// A round's doubles, grouped (the same files for both teams of one game make one group, not two), and its gap rows.
function cellsOfRound(round, gridRows) {
  const groups = new Map();
  const gapRows = [];
  for (const row of gridRows) {
    const cell = row.cells[round];
    if (cell.state === 'double') {
      const files = cell.games.map(entry => entry.path);
      const key = files.join('\u0000');
      if (!groups.has(key)) groups.set(key, { files, games: cell.games, teams: [], teamRows: [] });
      groups.get(key).teams.push(row.name);
      groups.get(key).teamRows.push(row.n - 1);
    } else if (cell.state === 'gap') gapRows.push(row);
  }
  return { groups, gapRows };
}

// ---- A team against itself -----------------------------------------------------------------------------------------------------

function selfGameItems(round, { placed, selfGames, rows, tournament, registered }) {
  return placed.filter(p => p.round === round && selfGames.has(p.game.path)).map(({ game, rows: [a] }) => {
    const own = selfGames.get(game.path);
    const base = `${fileName(game.path)}, round ${round}.`;
    return own.team ? selfGameMovedItem(game, own, base, round, registered) : selfGameSameItem(game, rows[a].name, base, round, { tournament, registered });
  });
}

// A game with one team on both sides whose players show which team the other side is.
function selfGameMovedItem(game, own, base, round, registered) {
  // YellowFruit takes the side by its name, then looks for the side's players on that team, and stops at the first it
  // cannot find (FileParsing.ts:924-930), before it ever checks the teams differ (Match.ts:599-605).
  const side = game.sides[own.side];
  const wrongTeam = yellowFruitTeam(side.name, registered);
  const missing = wrongTeam ? side.players.find(player => !yellowFruitFindsPlayer(player, wrongTeam)) : null;
  const which = own.side === 0 ? 'first' : 'second';
  return item('self', `${game.sides[0].name} on both sides of a game`,
    `Fix: Change the ${which} "${side.name}" to "${own.team.name}" inside the game file before importing.`,
    `${base} The ${which} side's players are ${own.team.name}'s.${missing ? ` YellowFruit will refuse it: it cannot find ${missing} on team ${wrongTeam.name}.` : ''}`,
    { round, teams: [side.name], files: [game.path] });
}

// A game with one team on both sides and nothing to say which team the other side is.
function selfGameSameItem(game, teamName, base, round, { tournament, registered }) {
  let stop = null;
  if (tournament) {
    const team = yellowFruitTeam(game.sides[0].name, registered);
    const missing = team ? game.sides.flatMap(side => side.players).find(player => !yellowFruitFindsPlayer(player, team)) : null;
    if (missing) stop = `YellowFruit will refuse it: it cannot find ${missing} on team ${team.name}.`;
  }
  return item('self', `${teamName} on both sides of a game`, 'Fix: Find out who the other team was, and correct its name in the file.',
    `${base} ${stop ?? 'YellowFruit will flag it: "A team cannot play itself".'}`, { round, teams: [teamName], files: [game.path] });
}

// ---- Two or more files for a team in a round ------------------------------------------------------------------------------------

function doubleItem({ files, games: entries, teams, teamRows }, round, world, covered) {
  const fields = { round, teams, files };
  const onePair = teams.length === 2 && entries.every(entry => lower(entry.opponentName) === lower(teams[1]));
  if (onePair && entries.every(entry => entry.print === entries[0].print)) return filedTwiceItem(files, teams, round, fields, world, covered);
  if (onePair) {
    return item('versions', `Two versions of one game in round ${round}`, 'Fix: Check which file is right, and delete the other.',
      `${namedFiles(files)} are both ${teams[0]} v ${teams[1]}, but they differ. YellowFruit warns about the later file only.`, fields);
  }
  const { causeOf, causeFix, caused } = world.causes;
  const cause = causeOf(round, teamRows);
  return item('double', `${files.length} games for ${joinAnd(teams)} in round ${round}`, cause ? causeFix(cause) : `Fix: Check which one is really round ${round}.`,
    `${namedFiles(files)}. YellowFruit warns about the later file only.`, { ...fields, ...caused(cause) });
}

// The same game filed more than once in a round. The copies a fix says to delete go into `covered`.
function filedTwiceItem(files, teams, round, fields, { rounds, folderNames }, covered) {
  // When exactly one copy is in this round's folder, say to keep that one; the others' folders are then wrong too.
  const right = files.filter(path => roundFromFolder(path) === round);
  const keep = right.length === 1 && files.some(path => roundFromFolder(path) !== null && roundFromFolder(path) !== round) ? right[0] : null;
  if (keep) for (const path of files) if (path !== keep) covered.add(path);
  // Every copy in a wrong folder, each with its own "move it" item: one item says keep one and move it (1.19.0).
  const allMoves = !keep && files.every(path => rounds.some(entry => entry.path === path && entry.kind === 'folder' && entry.real === round));
  if (allMoves) for (const path of files) covered.add(path);
  const others = files.length === 2 ? 'other' : 'others';
  const target = folderNames.get(round);
  return item('twice', `Same game filed ${files.length === 2 ? 'twice' : `${files.length} times`} in round ${round}`,
    keep ? `Fix: Keep the one in the "${folderRound(keep).name}" folder and delete the ${others}.`
      : allMoves ? `Fix: Keep one file and delete the ${others}. Move the one you keep to ${target ? `the "${target}" folder` : `a round ${round} folder`}.`
        : `Fix: Keep one file and delete the ${others}.`,
    `${namedFiles(files)} hold the same game, ${teams[0]} v ${teams[1]}.`, fields);
}

// ---- Rounds the schedule names, team by team -----------------------------------------------------------------------------------

// The schedule's pairings for this round, against the games filed in it (1.19.0): a scheduled game with no file is a
// missing game; a team the schedule gives no game is not a gap (a bye); a game filed that the schedule does not have
// gets its own item. A game filed in one round that the schedule has in another says so in its one item. In row order.
function scheduledGaps(round, world) {
  const pairs = world.exact.get(round);
  const filed = world.placed.filter(p => p.round === round && p.rows[0] !== p.rows[1]);
  return [...missingScheduled(round, pairs, filed, world), ...unscheduledFiled(round, pairs, filed, world)]
    .sort((u, v) => u[0] - v[0]).map(([, entry]) => entry);
}

// [row, item] for each scheduled game that has no file.
function missingScheduled(round, pairs, filed, { placed, exact, rows, causes }) {
  const hasFiled = (x, y) => filed.some(p => pairKey(p.rows[0], p.rows[1]) === pairKey(x, y));
  const elsewhere = (x, y) => placed.some(p => p.round !== round && pairKey(p.rows[0], p.rows[1]) === pairKey(x, y)
    && exact.has(p.round) && exact.get(p.round).every(([u, v]) => pairKey(u, v) !== pairKey(x, y)));
  const strayOpponent = row => filed.some(p => p.rows.includes(row) && p.rows.some(other => !rows[other].registered));
  const out = [];
  for (const [x, y] of pairs) {
    if (hasFiled(x, y) || elsewhere(x, y) || strayOpponent(x) || strayOpponent(y)) continue;
    const cause = causes.causeOf(round, [x, y]);
    const byName = cause ? null : causes.strayCause(round, [x, y]);
    out.push([Math.min(x, y), item('missing', `Game missing in round ${round}`,
      cause ? causes.causeFix(cause) : byName ? causes.strayFix(byName) : `Fix: Find the round ${round} game file for ${rows[x].name} v ${rows[y].name}.`,
      `The schedule has ${rows[x].name} v ${rows[y].name} in round ${round}, but no game file has them playing each other.`,
      { round, teams: [rows[x].name, rows[y].name], ...(cause ? causes.caused(cause) : byName ? causes.strayLink(byName) : {}) })]);
  }
  return out;
}

// [row, item] for each game filed that the schedule does not have in this round (between two registered teams).
function unscheduledFiled(round, pairs, filed, { exact, rows, causes }) {
  const out = [];
  for (const p of filed) {
    const [x, y] = p.rows;
    if (pairs.some(([u, v]) => pairKey(u, v) === pairKey(x, y)) || !rows[x].registered || !rows[y].registered) continue;
    const theirs = [x, y].map(row => pairs.find(pair => pair.includes(row))).filter(Boolean)
      .map(([u, v]) => `${rows[u].name} v ${rows[v].name}`);
    const later = [...exact].find(([r, ps]) => r !== round && ps.some(([u, v]) => pairKey(u, v) === pairKey(x, y)));
    const has = later ? `the schedule has them playing in round ${later[0]}`
      : theirs.length ? `the schedule has ${joinAnd([...new Set(theirs)])} in round ${round}` : `the schedule has no game for either team in round ${round}`;
    const cause = causes.causeOf(round, [x, y]);
    out.push([Math.min(x, y), item('unscheduled', `Game not in the schedule: ${rows[x].name} v ${rows[y].name} in round ${round}`,
      cause ? causes.causeFix(cause) : 'Fix: Check the round and both team names in the game file against the schedule.',
      `${fileName(p.game.path)} is ${rows[x].name} v ${rows[y].name} in round ${round}, but ${has}.`,
      { round, teams: [rows[x].name, rows[y].name], ...causes.caused(cause) })]);
  }
  return out;
}

// ---- Rounds judged within their pool ---------------------------------------------------------------------------------------------

// A team with no game in a round its opponents played. One a wrong round inside explains gets that game's fix. The rest
// are judged within their pool (the teams joined by games in this phase), never across pools: exactly two that have not
// met are probably one missing game, so they make one item; in a pool with an odd number of teams one team sits out each
// round, so a lone gap there is probably a bye, and of three, the two that have not met are the missing game and the
// third the bye. That needs a tournament file with every team of the pool in it (1.17.0, 23 Nov 2026); without one each
// gap is a "no game" item. The page does not know the schedule, so it says "probably". In row order.
function poolGaps(round, { phases, phaseOf, causes, tournament }, gapRows) {
  const k = phaseOf(round);
  const phase = phases[k];
  const out = [];
  const pools = new Map();   // group top -> uncaused gap rows
  for (const row of gapRows) {
    const cause = causes.causeOf(round, [row.n - 1]);
    const byName = cause ? null : causes.strayCause(round, [row.n - 1]);
    if (cause || byName) {
      out.push([row.n - 1, item('nogame', `No game for ${row.name} in round ${round}`, cause ? causes.causeFix(cause) : causes.strayFix(byName),
        `Teams it plays have games in round ${round}, but no game file has ${row.name} in that round.`, { round, teams: [row.name], ...(cause ? causes.caused(cause) : causes.strayLink(byName)) })]);
    } else pools.set(topIn(phase, row.n - 1), [...(pools.get(topIn(phase, row.n - 1)) ?? []), row]);
  }
  for (const [group, pool] of pools) out.push(...poolItems(pool, group, round, phase, tournament));
  return out.sort((x, y) => x[0] - y[0]).map(([, entry]) => entry);
}

// [row, item] for the uncaused gap rows of one pool in a round: a missing game, a probable bye, or "no game" for each.
function poolItems(pool, group, round, phase, tournament) {
  const size = phase.size.get(group) ?? 0;
  // A pool's size means something only when every team in it is a real one: with no tournament file, or a team not in
  // it, a misspelt name is a made-up extra team, and would turn an even pool odd.
  const known = Boolean(tournament) && phase.known.get(group) === true;
  const oddPool = known && size % 2 === 1;
  const pairs = pool.flatMap((x, i) => pool.slice(i + 1).filter(y => !phase.met.has(pairKey(x.n - 1, y.n - 1))).map(y => [x, y]));
  if (pool.length === 2 && pairs.length === 1) return [[pool[0].n - 1, missingItem(round, ...pool)]];
  if (pool.length === 2 && known && size % 2 === 0) return [[pool[0].n - 1, missingItem(round, ...pool, true)]];
  if (oddPool && pool.length === 1) return [[pool[0].n - 1, byeItem(round, pool[0], size)]];
  if (oddPool && pool.length === 3 && pairs.length === 1) {
    const third = pool.find(row => !pairs[0].includes(row));
    return [[pairs[0][0].n - 1, missingItem(round, ...pairs[0])], [third.n - 1, byeItem(round, third, size)]];
  }
  return pool.map(row => [row.n - 1, item('nogame', `No game for ${row.name} in round ${round}`, `Fix: Find its round ${round} game file, unless it had a bye.`,
    `Teams it plays have games in round ${round}, but no game file has ${row.name} in that round.`, { round, teams: [row.name] })]);
}

function missingItem(round, x, y, rematch = false) {
  return item('missing', `Game missing in round ${round}`, `Fix: Find the round ${round} game file for ${x.name} v ${y.name}.`,
    rematch ? `${x.name} and ${y.name} both have no game in round ${round}. Their pool has an even number of teams, so every team plays each round, and it is probably their game against each other (they have met before). If round ${round} was a playoff they were not in, ignore this.`
      : `${x.name} and ${y.name} both have no game in round ${round}, and they have not played each other, so it is probably their game against each other. If they both had a bye, ignore this.`,
    { round, teams: [x.name, y.name] });
}

// The one item that changes the grid: the team's cell in that round is marked 'bye'.
function byeItem(round, row, size) {
  row.cells[round].state = 'bye';
  return item('bye', `Probably a bye: ${row.name} in round ${round}`, `No fix needed if ${row.name} had a bye in round ${round}. If not, find its round ${round} game file.`,
    `${row.name}'s pool (the teams it plays, and the teams they play) has ${size} teams, an odd number, so one of them has no game each round. No game file has ${row.name} in round ${round}.`,
    { round, teams: [row.name] });
}

// ---- Games no round shows -----------------------------------------------------------------------------------------------------

// A pool of three has one game a round, so a missing game leaves no gap in it: nobody has a game that the others lack.
// In the first phase, a pool of exactly three whose game count is not a whole round robin (3, 6, ...) is short of the
// difference. When as many rounds of the phase as games are short have no game for it, those are the rounds; else the
// item names the pair that has met fewest times and no round.
function poolOfThreeGaps({ starts, phases, phaseOf, placed, exact, rows }) {
  if (!starts.length) return [];
  const phase = phases[0];
  const phaseRounds = [...new Set(placed.filter(p => phaseOf(p.round) === 0).map(p => p.round))].sort((x, y) => x - y);
  const out = [];
  for (const root of new Set([...phase.has].map(i => topIn(phase, i)))) {
    const team = [...phase.has].filter(i => topIn(phase, i) === root).sort((x, y) => x - y);
    if (team.length !== 3) continue;
    const own = placed.filter(p => phaseOf(p.round) === 0 && team.includes(p.rows[0]) && team.includes(p.rows[1]) && p.rows[0] !== p.rows[1]);
    const short = Math.ceil(own.length / 3) * 3 - own.length;
    if (!short || phaseRounds.some(r => exact.has(r))) continue;
    out.push(...shortPoolItems(team, own, short, phaseRounds, rows));
  }
  return out;
}

// The `short` missing games of a pool of three (`team` is its rows, `own` the games filed between them): each is the pair
// that has met fewest times so far, in the round of the phase that has no game for the pool when there are just as many.
function shortPoolItems(team, own, short, phaseRounds, rows) {
  const have = new Set(own.map(p => p.round));
  const free = phaseRounds.filter(r => !have.has(r));
  const meetings = new Map();
  for (const p of own) meetings.set(pairKey(...p.rows), (meetings.get(pairKey(...p.rows)) ?? 0) + 1);
  const pairs = team.flatMap((x, i) => team.slice(i + 1).map(y => [x, y]));
  const [x, y, z] = team.map(i => rows[i].name);
  const out = [];
  for (let k = 0; k < short; k += 1) {
    pairs.sort((u, v) => (meetings.get(pairKey(...u)) ?? 0) - (meetings.get(pairKey(...v)) ?? 0));
    const [a, b] = pairs[0];
    meetings.set(pairKey(a, b), (meetings.get(pairKey(a, b)) ?? 0) + 1);
    const names = [rows[a].name, rows[b].name];
    if (free.length === short) {
      out.push(item('missing', `Game missing in round ${free[k]}`, `Fix: Find the round ${free[k]} game file for ${names[0]} v ${names[1]}.`,
        `${x}, ${y} and ${z} are a pool of three, so one game is played in it each round, and none is filed in round ${free[k]}. ${names[0]} and ${names[1]} have met fewest times, so it is probably their game. If the pool had no round ${free[k]}, ignore this.`,
        { round: free[k], teams: names }));
    } else {
      out.push(item('missing', `Game missing in the pool of ${x}, ${y} and ${z}`, `Fix: Find the missing game file for ${names[0]} v ${names[1]}.`,
        `${x}, ${y} and ${z} have ${plural(own.length, 'game file')} between them, and a round robin of three has ${own.length + short}. ${names[0]} and ${names[1]} have met fewest times, so it is probably their game.`,
        { round: null, teams: names }));
    }
  }
  return out;
}

// A round the schedule names, after the last round with files or before the first, with no files at all.
function scheduledEmptyRounds({ seen, scheduled, roundsSeen }) {
  if (!seen.length) return [];
  return scheduled
    .filter(entry => entry.games.length && !roundsSeen.has(entry.round) && !(entry.round > seen[0] && entry.round < seen.at(-1)))
    .map(entry => item('emptyround', `No game files for round ${entry.round} (in the schedule)`, `Fix: Find the round ${entry.round} game files, unless round ${entry.round} was not played.`,
      `The schedule has ${plural(entry.games.length, 'game')} in round ${entry.round}, and no game file is in it.`, { round: entry.round, teams: [] }));
}

// With no game file at all, every team has "no games"; one line says so instead (summaryLines).
function noGamesAtAll({ games, gameRows, gridRows }) {
  if (!games.length) return [];
  const hasGame = new Set();
  for (const game of games) for (const row of gameRows.get(game.path)) hasGame.add(row);
  return gridRows.filter(row => row.registered && !hasGame.has(row.n - 1)).map(row => item('noneatall', `No games for ${row.name}`, 'Fix: Find its game files, unless it did not play.',
    `${row.name} is in the tournament file, but no game file has it.`, { round: null, teams: [row.name] }));
}
