// Reading what the TD chose, with no judgement yet: the round a folder or file name gives, what kind of file a path is,
// one game file (and the points YellowFruit would add up from it), and the tournament file. Plain data in, plain data out.

import { list, plural } from './util.js';

// A game file is about 30 KB; anything far bigger is not one, and is not read.
export const MAX_BYTES = 5 * 1024 * 1024;

export const collator = new Intl.Collator('en-GB', { numeric: true });
export const sortPaths = paths => [...paths].sort(collator.compare);
export const byName = (a, b) => collator.compare(a.name, b.name);

// ---- Where a game's round comes from ------------------------------------------------------------------------------------

// "Round 1", "Round_1", "R01", "Rd 1", "Rd. 4", never followed by a letter or digit ("R2D2" is not round 2).
// A range ("Round 1-6", "R1-R6") is not one round.
const LEADING_ROUND = /^(?:round|rd|r)\.?[\s_-]*0*(\d{1,3})(?![\p{L}\p{N}])(?!\s*[-–]\s*(?:round|rd|r)?\.?\s*\d)/iu;
const ANY_ROUND = /(?:^|[^\p{L}\p{N}])(?:round|rd)\.?[\s_-]*0*(\d{1,3})(?![\p{L}\p{N}])(?!\s*[-–]\s*(?:round|rd|r)?\.?\s*\d)/iu;
const asRound = match => (match && Number(match[1]) >= 1 ? Number(match[1]) : null);

// The round a folder gives, from the folder nearest the file: "Round 1", "R01", "Rd 1", or "Prelims - Round 3". With
// folderRound, the folder's own name as well, so the report can say which folder a game is in and which to move it to.
export function folderRound(path) {
  const folders = String(path).split('/').slice(0, -1);
  for (let i = folders.length - 1; i >= 0; i -= 1) {
    const round = asRound(LEADING_ROUND.exec(folders[i])) ?? asRound(ANY_ROUND.exec(folders[i]));
    if (round !== null) return { round, name: folders[i] };
  }
  return null;
}
export const roundFromFolder = path => folderRound(path)?.round ?? null;

// The round a file name gives: only a leading "Round_2_", "R02" or "Round 2", since team names follow it.
export const roundFromFileName = path => asRound(LEADING_ROUND.exec(String(path).split('/').at(-1)));

// ---- Files ---------------------------------------------------------------------------------------------------------------

// What the page does with a file before reading it: 'qbj' (read it), 'modaq' (a MODAQ save file, listed apart), 'hidden'
// (.DS_Store and the like, ignored), 'big' (too large to be a game) or 'other' (listed as skipped).
export function fileKind(path, size) {
  const parts = String(path).split('/');
  if (parts.some(part => part.startsWith('.') || part === '__MACOSX')) return 'hidden';
  const lower = parts.at(-1).toLowerCase();
  if (lower.endsWith('_game.json')) return 'modaq';
  if (lower.endsWith('.qbj')) return size > MAX_BYTES ? 'big' : 'qbj';
  return 'other';
}
export const tooBig = (path, size) => ({ path, kind: 'bad', reason: `is ${(size / 1048576).toFixed(1)} MB, too large to be a game file` });

// A short fingerprint of a file's text, so two files holding the same game can be told apart from two different games.
function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${text.length}:${hash.toString(16)}`;
}
const isName = value => typeof value === 'string' && value.trim() !== '';

// One .qbj file's text, judged on its own: { path, kind: 'game', game } or { path, kind: 'bad', reason }. A game is a bare
// QBJ Match as MODAQ writes it: two match_teams, each with team.name and match_players, and _round.
export function readGame(path, text) {
  const bad = reason => ({ path, kind: 'bad', reason });
  const body = String(text ?? '').replace(/^\uFEFF/, '');
  if (!body.trim()) return bad('is empty');
  let data;
  try { data = JSON.parse(body); } catch { return bad('is not JSON: it may be damaged, or not a QBJ file'); }
  if (Array.isArray(data)) return bad('holds a list, not one game');
  if (!data || typeof data !== 'object') return bad('is not a game: it has no teams in it');
  if (Array.isArray(data.objects)) {
    return data.objects.some(object => object?.type === 'Match')
      ? bad('is a whole-tournament QBJ file, with its games inside it; this page reads one game per file')
      : bad('is a tournament file, not a game: load it in step 1');
  }
  if (data.type === 'Tournament' || Array.isArray(data.registrations)) return bad('is a tournament file, not a game: load it in step 1');
  const teams = data.match_teams;
  if (!Array.isArray(teams) || teams.length === 0) return bad('is not a game: it has no teams in it');
  if (teams.length !== 2) return bad(`has ${plural(teams.length, 'team')}, not 2`);
  const sides = teams.map(side => ({
    name: isName(side?.team?.name) ? side.team.name : '',
    players: list(side?.match_players).map(entry => entry?.player?.name).filter(isName),
  }));
  if (sides.some(side => !side.name)) return bad('has a team with no name');
  // A round YellowFruit can place is a whole number; 1 to 999 is any real tournament's. Anything else is shown as it is.
  const raw = data._round;
  const inside = Number.isInteger(raw) && raw >= 1 && raw <= 999 ? raw : null;
  const shown = raw === undefined || raw === null || inside !== null ? null : (typeof raw === 'string' ? raw : JSON.stringify(raw));
  const insideText = shown === null ? null : { text: shown.length > 40 ? `${shown.slice(0, 40)}…` : shown, quoted: typeof raw === 'string' };
  return {
    path,
    kind: 'game',
    game: { path, round: { folder: roundFromFolder(path), fileName: roundFromFileName(path), inside, insideText }, sides, print: fingerprint(body), stats: gameStats(data) },
  };
}

// What YellowFruit 4.0.18 adds up from a game file for its standings (1.16.0; read in its code 22 and 23 Nov
// 2026: StatSummaries.ts PoolTeamStats.addMatchTeam, MatchTeam.ts, MatchPlayer.ts and FileParsing.ts parseMatchTeam), so the
// TD check page's standings match its screen. For each side, in the file's order: points, the file's own `points` if it has
// them (Skor and MODAQ write none), else tossup points (each answer's value times its number, over every player) plus
// bonus_points, bonus_bounceback_points and lightning_points; bonus points, which is points less tossup, bounce-back and
// lightning points; bonuses heard, the side's answers worth more than 0; the same two from overtime (YellowFruit's own
// YfData.overTimeBuzzes, which Skor writes for a match that went to overtime); and a forfeit. A number that is not one
// counts 0, as YellowFruit's `|| 0` does. The match's tossups read (null when the file gives none: YellowFruit then takes the
// regulation count) and overtime tossups read go with them.
const count = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
function answerSums(counts) {
  let points = 0;
  let positive = 0;
  for (const entry of list(counts)) {
    const value = count((entry?.answer_type ?? entry?.answerType)?.value);
    const number = count(entry?.number);
    points += value * number;
    if (value > 0) positive += number;
  }
  return { points, positive };
}
export function gameStats(data) {
  const sides = list(data?.match_teams).map(side => {
    let tossupPoints = 0;
    let heard = 0;
    for (const entry of list(side?.match_players)) {
      const sums = answerSums(entry?.answer_counts);
      tossupPoints += sums.points;
      heard += sums.positive;
    }
    const overtime = answerSums(side?.YfData?.overTimeBuzzes);
    const bounce = count(side?.bonus_bounceback_points);
    const lightning = count(side?.lightning_points);
    const points = typeof side?.points === 'number' && Number.isFinite(side.points) ? side.points : tossupPoints + count(side?.bonus_points) + bounce + lightning;
    return {
      points, tossupPoints, bonusPoints: points - tossupPoints - bounce - lightning, bonusesHeard: heard,
      overtimePoints: overtime.points, overtimeHeard: overtime.positive, forfeit: side?.forfeit_loss === true,
    };
  });
  const read = data?.tossups_read;
  return { tossupsRead: typeof read === 'number' && Number.isFinite(read) ? read : null, overtimeRead: count(data?.overtime_tossups_read), sides };
}

// The tournament file (step 1), in any of the three shapes MODAQ reads: { version, objects: [Tournament] },
// a Tournament object, or a bare list of registrations; references by id ($ref) are followed. Gives
// { ok: true, name, teams: [{ name, players: [names] }] } in the file's order, or { ok: false, error }.
export function readTournament(text) {
  const error = message => ({ ok: false, error: message });
  let data;
  try { data = JSON.parse(String(text ?? '').replace(/^\uFEFF/, '')); } catch { return error('This file is not JSON, so it is not a QBJ tournament file.'); }
  if (data && !Array.isArray(data) && Array.isArray(data.match_teams)) return error('This is a game file, not the tournament file. Load it in step 2.');
  try { return tournamentFrom(data); } catch { return error('This file could not be read as a tournament file: it is not laid out as one.'); }
}

// The parsed file's Tournament object (null for a bare list of registrations or registrations alone), its registrations,
// and `deref`, which follows a { $ref } to the object with that id. Shared with schedule.js, which reads the phases.
export function locateTournament(data) {
  const ids = new Map();
  const collect = value => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') {
      if (typeof value.id === 'string' && !ids.has(value.id)) ids.set(value.id, value);
      Object.values(value).forEach(collect);
    }
  };
  collect(data);
  const deref = value => (value && typeof value === 'object' && typeof value.$ref === 'string' ? ids.get(value.$ref) ?? null : value);
  let tournament = null;
  let registrations = [];
  if (Array.isArray(data)) registrations = data;
  else if (data && Array.isArray(data.objects)) {
    const objects = data.objects.map(deref);
    tournament = objects.find(object => object?.type === 'Tournament') ?? null;
    registrations = tournament ? list(tournament.registrations) : objects.filter(object => object?.type === 'Registration');
  } else if (data && typeof data === 'object') {
    tournament = data;
    registrations = list(data.registrations);
  }
  return { tournament, registrations, deref };
}

function tournamentFrom(data) {
  const { tournament, registrations, deref } = locateTournament(data);
  const teams = [];
  for (const registration of registrations.map(deref)) {
    for (const team of list(registration?.teams).map(deref)) {
      if (!isName(team?.name)) continue;
      teams.push({ name: team.name, players: list(team.players).map(deref).map(player => player?.name).filter(isName) });
    }
  }
  if (!teams.length) return { ok: false, error: NO_TEAMS };
  return { ok: true, name: isName(tournament?.name) ? tournament.name : null, teams };
}

const NO_TEAMS = 'No teams in this file. Load the tournament or registration file (.qbj) that the scorers use.';
