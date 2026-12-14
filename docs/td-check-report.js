// The report's shape: the words for each kind of item, the line at the top that counts them, the sections, the grid's
// key, and Copy report. Every report line is text and bold parts built from the items, so the page and the copy agree.

import { joinAnd, plural } from './util.js';

// The words for each kind, one and many, in the order the top line counts them. The last two need no fix.
const KINDS = {
  folder: ['game in the wrong folder', 'games in the wrong folder'],
  inside: ['game with the wrong round inside', 'games with the wrong round inside'],
  moved: ['game probably in the wrong round', 'games probably in the wrong round'],
  filename: ['file name with the wrong round', 'file names with the wrong round'],
  unclear: ['game whose round is unclear', 'games whose round is unclear'],
  noround: ['game with no round inside', 'games with no round inside'],
  twice: ['game filed twice', 'games filed twice'],
  versions: ['game with two different files', 'games with two different files'],
  double: ['team with two games in a round', 'teams with two games in a round'],   // counted by team, not by item
  self: ['team on both sides of a game', 'teams on both sides of a game'],
  missing: ['game missing', 'games missing'],
  unscheduled: ['game not in the schedule', 'games not in the schedule'],
  nogame: ['team with no game in a round', 'teams with no game in a round'],
  emptyround: ['round with no games', 'rounds with no games'],
  manyempty: ['run of empty rounds', 'runs of empty rounds'],
  noneatall: ['team with no games at all', 'teams with no games at all'],
  team: ['team name not in the tournament file', 'team names not in the tournament file'],
  player: ['player not on their roster', 'players not on their rosters'],
  bye: null,
  teamok: null,
  playerok: null,
};

// ---- Fixed lines -------------------------------------------------------------------------------------------------------------

// What the check could not see: with no schedule for them, the last round of a later phase (the afternoon), where a missing
// game looks like a team that was knocked out. checkGames puts it in report.notes.
export const FINISHED_NOTE = "Skor can't tell a team that was knocked out from one whose last game in the afternoon is missing: check the afternoon's last round against the bracket.";
export const BYE_LINE = 'A "no game" cell can be a bye: check it against the schedule.';
export const MODAQ_HEAD = 'Not a game file YellowFruit can import: open it in MODAQ and use Export QBJ';
export const NO_TOURNAMENT = 'Load the tournament file to check team names.';
// The grid's key, a short list under it: only the marks in the rows shown, so it never explains a mark the TD cannot see.
const GRID_KEY = [
  [cell => cell.state === 'gap', 'no game: the teams it plays had games that round, but no game file has this team in it.'],
  [cell => cell.state === 'double', '2 games: two game files have this team in that round.'],
  [cell => cell.state === 'bye', 'bye?: no game that round, probably a bye: its pool has an odd number of teams.'],
  [cell => cell.games.some(entry => entry.filedAs), "filed as: the name this team has in that game file, which is not the tournament file's."],
  [cell => cell.state === 'none', '–: none of the teams it plays had a game that round.'],
  [cell => cell.state === 'finished', '–: its last game in this part of the event was in an earlier round (knocked out or finished).'],
  [cell => cell.state === 'free', '–: the schedule gives this team no game that round.'],
];
export const gridKey = rows => GRID_KEY.filter(([shows]) => rows.some(row => Object.values(row.cells).some(shows))).map(([, line]) => line);

// A grid row with something to fix: a name not in the tournament file, a gap or a double, a game filed under a name
// YellowFruit will not take, or a game against itself. A probable bye is not, nor a name YellowFruit takes on its own.
export const needsFixing = (row, report) => Boolean(report.tournament && !row.registered)
  || Object.values(row.cells).some(cell => cell.state === 'gap' || cell.state === 'double'
    || cell.games.some(entry => (entry.filedAs && !entry.filedOk) || entry.opponent === row.n));

const OPTIONAL = new Set(['bye', 'teamok', 'playerok']);
const allItems = report => [...report.rounds, ...report.doubles, ...report.gaps, ...(report.names ?? []), ...(report.players ?? [])];

// The line at the top: how many things to fix, counted by kind in plain words. A double counts each team it gives two
// games. A problem a wrong round inside causes is listed with that game's fix, so it is not counted again: one sentence
// says how many follow from it. Items with no fix needed (probable byes, names YellowFruit matches) are named last.
export function countLine(report) {
  const items = allItems(report);
  if (!items.length && report.notes?.length) {
    return report.names ? 'Nothing to fix that the page can see: the rounds agree and every name is in the tournament file.'
      : 'Nothing to fix that the page can see in the rounds.';
  }
  if (!items.length) {
    return report.names ? 'Nothing to fix: the rounds agree, no game is missing or doubled, and every name is in the tournament file.'
      : 'Nothing to fix in the rounds, and no game is missing or doubled.';
  }
  const weight = entry => (entry.kind === 'double' ? entry.teams.length : 1);
  const optional = items.filter(entry => OPTIONAL.has(entry.kind));
  const following = items.filter(entry => entry.cause && !OPTIONAL.has(entry.kind));
  const needed = items.filter(entry => !entry.cause && !OPTIONAL.has(entry.kind));
  const total = needed.reduce((sum, entry) => sum + weight(entry), 0);
  const parts = Object.keys(KINDS).filter(kind => KINDS[kind])
    .map(kind => [kind, needed.filter(entry => entry.kind === kind).reduce((sum, entry) => sum + weight(entry), 0)])
    .filter(([, n]) => n).map(([kind, n]) => `${n} ${KINDS[kind][n === 1 ? 0 : 1]}`);
  const byes = optional.filter(entry => entry.kind === 'bye').length;
  const names = optional.length - byes;
  const extras = [byes ? `${byes} probable ${byes === 1 ? 'bye' : 'byes'}` : null,
    names ? `${names === 1 ? '1 name' : `${names} names`} YellowFruit will match on its own` : null].filter(Boolean);
  if (!total) return `Nothing needs fixing. Listed below with no fix needed: ${joinAnd(extras)}.`;
  const insides = new Set(following.map(entry => entry.cause)).size;
  // What the causes are, in words: a wrong round inside, a game in the wrong round, or a team name not in the file.
  const causeKinds = new Set(following.map(entry => entry.causeKind ?? 'inside'));
  const many = insides !== 1;
  const phrase = {
    inside: many ? 'the wrong rounds inside game files' : 'the wrong round inside a game file',
    moved: many ? 'games in the wrong round' : 'a game in the wrong round',
    name: many ? 'team names that are not in the tournament file' : 'a team name that is not in the tournament file',
  };
  const from = causeKinds.size === 1 ? phrase[[...causeKinds][0]] : 'the items above';
  const follow = following.length ? ` ${following.length} more ${following.length === 1 ? 'problem' : 'problems'} listed`
    + ` ${following.length === 1 ? 'comes' : 'come'} from ${from},`
    + ` and ${following.length === 1 ? 'goes' : 'go'} once ${insides === 1 ? 'it is' : 'they are'} fixed.` : '';
  return `${plural(total, 'thing')} to fix: ${joinAnd(parts)}.${follow}${extras.length ? ` Also listed, with no fix needed: ${joinAnd(extras)}.` : ''}`;
}

// The words above the report: the tournament, the files read, and the count line once there are games.
export function summaryLines(report) {
  const lines = [report.tournament
    ? `Tournament: ${report.tournament.name ?? 'no name'} (${plural(report.tournament.teams, 'team')})`
    : 'No tournament file loaded.'];
  const rest = report.counts.modaq + report.counts.other + report.counts.bad;
  lines.push(`${plural(report.counts.games, 'game file')} read.${rest ? ` ${plural(rest, 'other file')} listed at the end.` : ''}`);
  if (report.counts.games) lines.push(countLine(report));
  else lines.push('There are no game files to check. Choose the folder that holds them.');
  if (report.counts.games) lines.push(...(report.notes ?? []));
  return lines;
}

// The report's sections in order, each with its heading and items. One with nothing in it is left out, not shown as "None".
export function sections(report) {
  const out = [];
  const add = (id, heading, items) => { if (items.length) out.push({ id, heading: `${heading} (${items.length})`, items }); };
  add('rounds', "Rounds that don't match", report.rounds);
  add('games', 'Missing or doubled games', [...report.doubles, ...report.gaps]);
  if (report.names) add('names', 'Names not in the tournament file', [...report.names, ...report.players]);
  return out;
}

// The line after the last item, which stands for every section left out and closes the list; null with nothing listed
// (the top line then says so).
export function nothingElse(report) {
  if (!sections(report).length) return null;
  if (allItems(report).every(entry => OPTIONAL.has(entry.kind))) return report.names ? 'Nothing else was found.' : 'Nothing else was found in the rounds and games.';
  return report.names ? 'That is everything to fix.' : 'That is everything to fix in the rounds and games.';
}

// Copy report: the same words as the page, in the same order, as plain text for the TD's notes or Discord.
export function reportText(report) {
  const out = ['Skor TD check', ...summaryLines(report), ''];
  for (const section of sections(report)) {
    out.push(section.heading);
    for (const entry of section.items) out.push(`- ${entry.title}`, `  ${entry.fix}`, `  ${entry.detail}`);
    out.push('');
  }
  const after = [nothingElse(report), report.names ? null : NO_TOURNAMENT].filter(Boolean);
  if (after.length) out.push(...after, '');
  const files = (heading, lines) => out.push(heading, ...lines.map(line => `- ${line}`), '');
  if (report.modaq.length) files(`${MODAQ_HEAD} (${report.modaq.length})`, report.modaq);
  if (report.bad.length) files(`Could not be read (${report.bad.length})`, report.bad.map(entry => entry.line[0]));
  if (report.other.length) files(`Skipped: not .qbj files (${report.other.length})`, report.other);
  return `${out.join('\n').trim()}\n`;
}
