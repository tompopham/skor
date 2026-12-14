// The TD check page's logic (Skor 1.8.0). No screen code here, so the tests can run it on real tournament files.
// It does the three jobs YellowFruit 4.0.18 misses: a game whose folder, file name and inside disagree on its round;
// a team with no game, or two, in a round; and a team or player name that is not in the tournament file, with the
// registered one it probably means. It reads game files and changes none. Every report line is built here, as
// text and bold parts, so the page and the copied report say the same thing.
//
// This file is the entry point: checkGames runs the check in phases and every name the page and the tests use is
// re-exported from here. The work is in td-check-*.js: read (files, rounds), names (matching), teams (rows, name and
// player items), rounds (the first job), phases, grid, gaps (the second job), items (the item shape) and report (the
// top line, sections and Copy report).

import { gameRowsOf, playerItems, readTeams } from './td-check-teams.js';
import { importRounds, movedItems, wrongRoundItems } from './td-check-rounds.js';
import { buildPhases } from './td-check-phases.js';
import { exactRounds, gridRoundsOf, gridRowsOf, layoutGames } from './td-check-grid.js';
import { causeLinks, doublesAndGaps } from './td-check-gaps.js';
import { FINISHED_NOTE } from './td-check-report.js';

// Everything the page and the tests import comes from here.
export { fold } from './util.js';
export { MAX_BYTES, fileKind, gameStats, locateTournament, readGame, readTournament, roundFromFileName, roundFromFolder, sortPaths, tooBig } from './td-check-read.js';
export { bigram, playerMatch, suggestTeam, yellowFruitTeam } from './td-check-names.js';
export { phaseStarts, teamIsFinished } from './td-check-phases.js';
export { roundItem } from './td-check-rounds.js';
export { textOf } from './td-check-items.js';
export { BYE_LINE, MODAQ_HEAD, NO_TOURNAMENT, countLine, gridKey, needsFixing, nothingElse, reportText, sections, summaryLines } from './td-check-report.js';

// The round YellowFruit will use for a game: the one inside, else the file name's, else the folder's.
const initialRound = game => game.round.inside ?? game.round.fileName ?? game.round.folder;

// The whole report. `entries` are the files in path order: readGame()'s results and { path, kind: 'modaq' | 'other' } for
// the rest. `tournament` is readTournament()'s result (readTournamentFile()'s, with its `schedule`, when it has one), or
// null. Gives the three jobs' lists (each item with its `line`), the grid, and the files not read.
export function checkGames(entries, tournament) {
  const games = entries.filter(entry => entry.kind === 'game').map(entry => entry.game);
  const registered = tournament?.teams ?? [];

  // Teams, then each game's two rows (td-check-teams.js).
  const teams = readTeams(games, tournament, registered);
  const { rows } = teams;
  const { gameRows, selfGames } = gameRowsOf(games, teams, tournament, registered);
  const scope = { games, rows, gameRows, tournament, registered };

  // The rounds list first: each game into the round YellowFruit will use, and a game whose places disagree gets an item.
  const scheduled = tournament?.schedule?.rounds ?? [];
  const first = layoutGames(scope, initialRound);
  const { rounds, folderNames } = wrongRoundItems(games, { rows, gameRows, first, scheduled });

  // The grid: a game YellowFruit cannot place goes in the round its item worked out, since that is where the TD will import it.
  const moveTo = importRounds(rounds);
  const { cells, placed } = layoutGames(scope, game => moveTo.get(game.path) ?? initialRound(game));
  const roundsSeen = new Set(placed.map(p => p.round));
  const seen = [...roundsSeen].sort((x, y) => x - y);

  // Phases (1.19.0): the schedule's rounds with every game between two named teams are exact; the others are judged in the
  // phase their round falls in, from where the games join pools.
  const { starts, phaseOf, phases } = buildPhases(placed, rows);
  const exact = exactRounds(scheduled, teams.rowOf);
  const { holes, listHoles, gridRounds } = gridRoundsOf(seen, roundsSeen);
  const gridRows = gridRowsOf({ rows, cells, gridRounds, exact, phases, phaseOf });

  // A game all of whose places agree on a round can still be in the wrong one; then the doubles, gaps and names that a
  // wrong round or a wrong name explains point at its item.
  rounds.push(...movedItems({ placed, cells }, rounds, { rows, exact, gridRounds, gridRows }));
  const causes = causeLinks({ rounds, gameRows, strayItemOfRow: teams.strayItemOfRow, cells });
  const { doubles, gaps, covered } = doublesAndGaps({
    games, tournament, registered, rows, gameRows, selfGames, gridRows, placed, exact, scheduled, phases, phaseOf, starts,
    seen, roundsSeen, holes, listHoles, gridRounds, folderNames, rounds, causes,
  });
  const players = tournament ? playerItems(games, gameRows, rows) : null;

  const { modaq, other, bad } = unreadFiles(entries);
  return {
    tournament: tournament ? { name: tournament.name, teams: registered.length } : null,
    counts: { games: games.length, modaq: modaq.length, other: other.length, bad: bad.length },
    // What the check could not see: with no schedule for them, the last round of a later phase (the afternoon), where a
    // missing game looks like a team that was knocked out.
    notes: placed.some(p => phaseOf(p.round) > 0 && !exact.has(p.round)) ? [FINISHED_NOTE] : [],
    rounds: rounds.filter(entry => !covered.has(entry.path)),
    grid: { rounds: gridRounds, rows: games.length ? gridRows : [] },
    doubles,
    gaps,
    names: teams.names,
    players,
    modaq,
    other,
    bad,
  };
}

// The files that are not games: MODAQ save files and other files (their paths), and the .qbj files that could not be read.
function unreadFiles(entries) {
  const kindPaths = kind => entries.filter(entry => entry.kind === kind).map(entry => entry.path);
  const bad = entries.filter(entry => entry.kind === 'bad').map(entry => ({ path: entry.path, reason: entry.reason, line: [`${entry.path}: ${entry.reason}.`] }));
  return { modaq: kindPaths('modaq'), other: kindPaths('other'), bad };
}
