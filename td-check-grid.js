// The grid: a row for each team and a column for each round, each cell holding the games the team has in that round and
// a state ('game', 'double', 'gap', 'finished', 'free' or 'none'). Also the rounds the schedule names team by team and the
// rounds with no games at all.

import { collator } from './td-check-read.js';
import { lower, yellowFruitTeam } from './td-check-names.js';
import { teamIsFinished, topIn } from './td-check-phases.js';

// Each game into its round's cells, by the round `roundOf(game)` gives (null or undefined leaves a game out). Gives
// `cells` (for each row, a Map of round -> the games it has there) and `placed` ({ game, round, rows: [a, b] } for each
// game laid out). `scope` is { games, rows, gameRows, tournament, registered }.
export function layoutGames({ games, rows, gameRows, tournament, registered }, roundOf) {
  const cells = rows.map(() => new Map());
  const placed = [];
  for (const game of games) {
    const round = roundOf(game);
    if (round === null || round === undefined) continue;
    const [a, b] = gameRows.get(game.path);
    placed.push({ game, round, rows: [a, b] });
    game.sides.forEach((side, s) => {
      const [row, other] = s === 0 ? [a, b] : [b, a];
      const cell = cells[row].get(round) ?? [];
      if (cell.some(entry => entry.path === game.path)) return;
      const filed = filedName(side, rows[row], tournament, registered);
      cell.push({ path: game.path, opponent: other + 1, opponentName: rows[other].name, ...filed, print: game.print });
      cells[row].set(round, cell);
    });
  }
  return { cells, placed };
}

// The name a game files a team under when it is not the row's own (`filedAs`), and whether YellowFruit takes that name
// for this team on its own (`filedOk`: a "filed as" mark that needs no fix).
function filedName(side, row, tournament, registered) {
  const filedAs = lower(side.name) === lower(row.name) ? null : side.name;
  const filedOk = Boolean(filedAs) && Boolean(tournament) && row.registered && lower(yellowFruitTeam(side.name, registered)?.name) === lower(row.name);
  return { filedAs, filedOk };
}

// The schedule's rounds that name every team: round -> [[row, row]] (a round with a game that has no team named, or a team
// against itself, is not exact).
export function exactRounds(scheduled, rowOf) {
  const exact = new Map();
  for (const entry of scheduled) {
    const pairs = entry.games.map(g => g.sides.map(side => (side.team !== undefined ? rowOf(side.team) : undefined)));
    if (pairs.length && pairs.every(pair => pair.length === 2 && pair.every(row => row !== undefined) && pair[0] !== pair[1])) exact.set(entry.round, pairs);
  }
  return exact;
}

// A round between the first and the last with no game at all (a round's folder left out, say) gets its own column and
// line; so many that the round numbers must be wrong get one line instead. `seen` is the rounds with games, in order.
// Gives `holes`, `listHoles` (whether each gets its own column) and `gridRounds`, the columns.
export function gridRoundsOf(seen, roundsSeen) {
  const holes = [];
  for (let round = seen[0]; round < seen.at(-1); round += 1) if (!roundsSeen.has(round)) holes.push(round);
  const listHoles = holes.length <= 5;
  return { holes, listHoles, gridRounds: listHoles ? [...seen, ...holes].sort((x, y) => x - y) : seen };
}

const inPair = (pairs, i) => pairs.some(([x, y]) => x === i || y === i);

// One grid row for each team: { n, name, registered, cells: round -> { state, games } }.
export function gridRowsOf({ rows, cells, gridRounds, exact, phases, phaseOf }) {
  return rows.map((row, i) => {
    const rowCells = {};
    for (const round of gridRounds) {
      const games = (cells[i].get(round) ?? []).sort((x, y) => collator.compare(x.path, y.path));
      rowCells[round] = { state: cellState(i, round, games, { exact, phases, phaseOf }), games };
    }
    return { n: i + 1, name: row.name, registered: row.registered, cells: rowCells };
  });
}

// The state of team i's cell in a round, given the games it has there: 'double' (two or more), 'game', then with none: where
// the schedule names the round's pairs, 'gap' (a scheduled game with no file) or 'free' (no scheduled game: a bye); else
// 'gap' if the team's pool played that round, 'finished' if the team had played its last game in this phase by then
// (knocked out or done), and 'none' when its pool did not play either.
function cellState(i, round, games, { exact, phases, phaseOf }) {
  if (games.length > 1) return 'double';
  if (games.length === 1) return 'game';
  if (exact.has(round)) return inPair(exact.get(round), i) ? 'gap' : 'free';
  const k = phaseOf(round);
  const phase = phases[k];
  if (!phase.has.has(i) || !phase.played.get(topIn(phase, i))?.has(round)) return 'none';
  return teamIsFinished({ phase: k, round, lastRound: phase.last.get(i) }) ? 'finished' : 'gap';
}
