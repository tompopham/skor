// The teams and players a check is about: one grid row for each registered team and for each team name the games use that
// the tournament file does not have, the report items for those names and for players off their roster, and the two
// rows each game belongs to.

import { fold, joinAnd, plural } from './util.js';
import { byName, collator } from './td-check-read.js';
import { filesHave, item, joinOr } from './td-check-items.js';
import {
  lower, playerMatch, STRENGTH, suggestTeam, yellowFruitFindsPlayer, yellowFruitPlayer, yellowFruitTeam,
} from './td-check-names.js';

const HOW_SAID = {
  same: m => m.roster,
  close: m => `${m.roster} (filed as ${m.filed})`,
  initial: m => `${m.roster} (filed as ${m.filed}: same surname and first letter)`,
};

// ---- Grid rows: registered teams, then names the tournament file lacks ---------------------------------------------------

// Rows: the registered teams in the file's order; then each name not in the file that is not matched to one. A team
// registered twice under one name is one row. Names are the same only as YellowFruit takes them (lowercase). Gives
// `rows` ({ name, registered, roster }), `rowOf(name)` and `rowOfTeam(team)` (a team's row), `names` (the team-name items;
// null with no tournament file) and `strayItemOfRow`, which maps the row of a team not in the tournament file to its
// name item (the knock-on items point at it).
export function readTeams(games, tournament, registered) {
  const rows = [];
  const rowOfFold = new Map();
  for (const team of registered) {
    if (rowOfFold.has(lower(team.name))) continue;
    rowOfFold.set(lower(team.name), rows.length);
    rows.push({ name: team.name, registered: true, roster: team.players });
  }
  const rowOf = name => rowOfFold.get(lower(name));
  const rowOfTeam = team => rowOf(team.name);
  const names = tournament ? [] : null;
  const nameItems = new Map();   // stray key -> its name item
  const newRows = [];
  for (const stray of strayTeams(games, rowOfFold)) {
    const match = matchStray(stray, tournament, registered);
    if (match.into) rowOfFold.set(stray.key, rowOfTeam(match.into));
    else newRows.push(stray);
    if (!tournament) continue;
    const nameItem = strayNameItem(stray, match);
    names.push(nameItem);
    if (nameItem.kind === 'team') nameItems.set(stray.key, nameItem);
  }
  const strayItemOfRow = new Map();
  for (const stray of newRows) {
    rowOfFold.set(stray.key, rows.length);
    if (nameItems.has(stray.key)) strayItemOfRow.set(rows.length, nameItems.get(stray.key));
    rows.push({ name: stray.name, registered: false, roster: null });
  }
  return { rows, rowOf, rowOfTeam, names, strayItemOfRow };
}

// The team names the games use that the tournament file does not have, each once, with the players filed under it and the
// games it is in, sorted by name.
function strayTeams(games, rowOfFold) {
  const strays = new Map();   // lowercase -> { name, players: Map(fold -> name), games: Set(path) }
  for (const game of games) {
    for (const side of game.sides) {
      const key = lower(side.name);
      if (rowOfFold.has(key)) continue;
      if (!strays.has(key)) strays.set(key, { name: side.name, players: new Map(), games: new Set() });
      const stray = strays.get(key);
      stray.games.add(game.path);
      for (const player of side.players) if (!stray.players.has(fold(player))) stray.players.set(fold(player), player);
    }
  }
  return [...strays.entries()].map(([key, stray]) => ({ key, ...stray, players: [...stray.players.values()] })).sort(byName);
}

// The registered team a stray name probably means (`found`, from the players it lists) and the one YellowFruit will take
// it for (`yellowFruit`); `into` is the team whose grid row the stray is filed under, or null when it keeps a row of its own.
function matchStray(stray, tournament, registered) {
  const found = tournament ? suggestTeam(stray.name, stray.players, registered) : { team: null, tie: null, matched: [] };
  const yellowFruit = tournament ? yellowFruitTeam(stray.name, registered) : null;
  // No registered team shares a player with it, though it lists players: it is a team the file does not have (1.19.0), so
  // it stays its own row, not filed under the team YellowFruit picks, which would blame that team for its players.
  const unknown = Boolean(tournament) && stray.players.length > 0 && !found.team && !found.tie;
  // With no players listed, the grid takes the team YellowFruit will (a misspelt name in a game with no players listed).
  const into = unknown ? null : found.team ?? (found.tie ? null : yellowFruit);
  return { found, yellowFruit, unknown, into };
}

// ---- Report items: team names and players --------------------------------------------------------------------------------------

// The item for a team name that is not in the tournament file: "teamok" (no fix needed) when YellowFruit will match it to
// the team Skor thinks is meant, else "team".
function strayNameItem(stray, { found, yellowFruit, unknown }) {
  const these = stray.games.size === 1 ? 'the game' : 'these games';
  const inThe = stray.games.size === 1 ? 'inside the game file' : 'inside the game files';
  const detail = [filesHave(stray.games, `a team called "${stray.name}"`), probablyTeam(found), yellowFruitNote(stray, found, yellowFruit, these)].filter(Boolean).join(' ');
  const fields = { name: stray.name, games: stray.games.size, team: found.team?.name ?? null, tie: found.tie?.map(team => team.name) ?? null, yellowFruit: yellowFruit?.name ?? null };
  if (yellowFruit && yellowFruit === found.team) {
    return item('teamok', 'Team name spelt differently', `No fix needed: YellowFruit will match "${stray.name}" to "${yellowFruit.name}".`, detail, fields);
  }
  return item('team', 'Team name not in the tournament file', nameFix(stray, { found, yellowFruit, unknown }, inThe), detail, fields);
}

// Which team Skor thinks it is, from the players: one team, a tie, or none.
function probablyTeam(found) {
  if (found.team) return `It is probably ${found.team.name}, which has ${joinAnd(found.matched.map(m => HOW_SAID[m.how](m)))}.`;
  if (found.tie) return `${joinAnd(found.tie.map(team => team.name))} each share ${plural(found.matched.length, 'player')} with it.`;
  return 'No team in the tournament file shares a player with it.';
}

// What YellowFruit will do with the name: refuse the game, or match it to another team than Skor's guess (and then refuse the
// game if a player is not on that team); nothing to add when it takes the name for the team Skor guessed.
function yellowFruitNote(stray, found, yellowFruit, these) {
  if (!yellowFruit) return `YellowFruit will refuse ${these} until the name is changed.`;
  if (yellowFruit === found.team) return '';
  // It then looks for each player on that team, and refuses the game at the first it cannot find.
  const missing = stray.players.find(player => !yellowFruitFindsPlayer(player, yellowFruit));
  return `YellowFruit will match it to ${yellowFruit.name} without a warning${missing ? `, then refuse ${these} because ${missing} is not on that team` : ''}.`;
}

function nameFix(stray, { found, yellowFruit, unknown }, inThe) {
  if (found.team) return `Fix: Change "${stray.name}" to "${found.team.name}" ${inThe} before importing.`;
  if (found.tie) return `Fix: Find out whether "${stray.name}" is ${joinOr(found.tie.map(team => `"${team.name}"`))}, and change it ${inThe} before importing.`;
  if (unknown) return `Fix: Add "${stray.name}" to the tournament file, or check its name ${inThe} before importing.`;
  if (yellowFruit) return `Fix: Check that "${stray.name}" means "${yellowFruit.name}".`;
  return `Fix: Find out which team "${stray.name}" is, and change it ${inThe} before importing.`;
}

// Players not on the roster of the team their game is under (registered by name, or matched above), one item each.
export function playerItems(games, gameRows, rows) {
  return [...rosterMisses(games, gameRows, rows).values()]
    .sort((x, y) => byName(x, y) || collator.compare(x.team, y.team))
    .map(playerItem);
}

// Each player name a game has for a registered team with a roster that the roster lacks, once per team and name, with the
// games it is in.
function rosterMisses(games, gameRows, rows) {
  const misses = new Map();
  for (const game of games) {
    for (const [s, side] of game.sides.entries()) {
      const rowIndex = gameRows.get(game.path)[s];   // not rowOf(name): a side a self game moved to its real team counts there
      const row = rows[rowIndex];
      if (!row.registered || !row.roster.length) continue;
      for (const player of side.players) {
        // The same name only as YellowFruit takes it as one: lowercase (1.19.0). "Zoe Lee" for "Zoë Lee" is not.
        if (row.roster.some(name => lower(name) === lower(player))) continue;
        const key = `${rowIndex}\u0000${lower(player)}`;
        if (!misses.has(key)) misses.set(key, { name: player, team: row.name, roster: row.roster, games: new Set() });
        misses.get(key).games.add(game.path);
      }
    }
  }
  return misses;
}

// The roster name a stray player name is closest to: the strongest match, the first of equals; failing that, the name
// YellowFruit takes it for (`taken`).
function closestOnRoster(stray, taken) {
  let closest = null;
  for (const name of stray.roster) {
    const how = playerMatch(stray.name, name);
    if (how && (!closest || STRENGTH[how] > STRENGTH[closest.how])) closest = { name, how };
  }
  if (!closest && taken) closest = { name: taken, how: 'close' };   // what YellowFruit takes it for is the closest name
  return closest;
}

function playerItem(stray) {
  const these = stray.games.size === 1 ? 'the game' : 'these games';
  const inThe = stray.games.size === 1 ? 'inside the game file' : 'inside the game files';
  const taken = yellowFruitPlayer(stray.name, stray.roster);
  const closest = closestOnRoster(stray, taken);
  const has = closest ? `${stray.team} has ${closest.name}${closest.how === 'initial' ? ' (same surname and first letter)' : ''}.`
    : `No name on ${stray.team}'s roster is close.`;
  const detail = [filesHave(stray.games, `a player called "${stray.name}" on ${stray.team}`), has, taken ? '' : `YellowFruit will refuse ${these} until it is changed.`].filter(Boolean).join(' ');
  const fields = { name: stray.name, team: stray.team, games: stray.games.size, closest: closest?.name ?? null };
  if (taken) return item('playerok', 'Player name spelt differently', `No fix needed: YellowFruit will match "${stray.name}" to "${taken}".`, detail, fields);
  const fix = closest ? `Fix: Change "${stray.name}" to "${closest.name}" ${inThe} before importing.`
    : `Fix: Add "${stray.name}" to the roster of "${stray.team}" before importing, or correct the name ${inThe}.`;
  return item('player', 'Player not on the roster', fix, detail, fields);
}

// ---- Each game's two rows --------------------------------------------------------------------------------------------------------

// Each game's two rows. A game with one team on both sides whose players show which team the other side is gets that
// side moved to that team (1.19.0), so the grid does not blame the right team for a missing game; the game's own item
// says to change the name. `gameRows` maps a game's path to [row, row]; `selfGames` holds the games with one team on both
// sides: path -> { side, team } (team: the registered team the side's players belong to, or null).
export function gameRowsOf(games, { rowOf, rowOfTeam }, tournament, registered) {
  const gameRows = new Map();
  const selfGames = new Map();
  for (const game of games) {
    const pair = game.sides.map(side => rowOf(side.name));
    if (pair[0] === pair[1]) {
      const moved = tournament ? sideReallyOtherTeam(game, pair, rowOfTeam, registered) : null;
      if (moved) pair[moved.side] = moved.row;
      selfGames.set(game.path, moved ? { side: moved.side, team: moved.team } : { side: null, team: null });
    }
    gameRows.set(game.path, pair);
  }
  return { gameRows, selfGames };
}

// For a game with one team on both sides: the side whose players belong to another registered team, with that team and its
// row, when exactly one side's players disagree with its name and the other side's agree. Otherwise null.
function sideReallyOtherTeam(game, pair, rowOfTeam, registered) {
  const guess = game.sides.map(side => suggestTeam(side.name, side.players, registered).team);
  const guessRow = guess.map(team => (team ? rowOfTeam(team) : null));
  const wrong = [0, 1].filter(s => guessRow[s] !== null && guessRow[s] !== pair[s]);
  if (wrong.length !== 1) return null;
  const [side] = wrong;
  const other = 1 - side;
  if (guessRow[other] === null || guessRow[other] !== pair[other]) return null;
  return { side, team: guess[side], row: guessRow[side] };
}
