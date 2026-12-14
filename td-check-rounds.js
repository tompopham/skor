// The first job: a game whose folder, file name and inside disagree on its round, or that YellowFruit's main Import
// button cannot place. roundItem judges one game; wrongRoundItems runs it over every game; the rest finds the games the
// grid puts in a round other than the one YellowFruit would.
//
// Two ways into YellowFruit 4.0.18 matter here (GamesPage.tsx and TournamentManager.importMatchesFromQbj, read 23 Nov
// 2026): the main Import button above the rounds takes each game's round from inside its file; each round's own Import
// button puts the games chosen into that round, whatever the file says.

import { joinAnd } from './util.js';
import { folderRound } from './td-check-read.js';
import { fileName, item } from './td-check-items.js';

const MAIN_IMPORT = n => `YellowFruit's main Import button will put it in round ${n}.`;
const STILL = n => `YellowFruit goes by the round inside, so its main Import button will still put it in round ${n}.`;
const OWN_IMPORT = n => `Fix: Import it with round ${n}'s own Import button in YellowFruit.`;
// A wrong round inside: the main Import button imports every game left on Keep in its preview, by the round inside, so the
// file must stay out of it (MatchImportResultsManager.ts:47 and the Discard toggle, MatchImportResultDialog.tsx:225).
const LEAVE_OUT = n => `Fix: Leave it out of the main import (choose Discard for it in the preview). Then import it with round ${n}'s own Import button.`;

const PLACES = [['folder', 'the folder'], ['fileName', 'the file name'], ['inside', 'the file itself']];
const has = value => value !== null && value !== undefined;

// ---- One game ----------------------------------------------------------------------------------------------------------------

// The item for a game whose round places disagree, or that YellowFruit's main Import button cannot place; null when there
// is nothing to say. A place that gives no round is left out of the comparison. Which place is wrong is
// judged from the other games, not by two places outvoting the third: MODAQ and Skor write the file name from the round
// inside, so those two agree even when both are wrong. (For example, Round_2_Team A_Team B.qbj
// sits in the Round 1 folder and says round 2 in its name and inside, but it is its two teams' round 1 game,
// since each already has a round 2 game and none in round 1.) `clashes(r)` gives the game's teams that already have
// another game in round r; the one round where none does is the game's round. With no single such round, the schedule
// decides. `folderNames` maps a round to the name of a folder holding it, so the fix can name a real folder.
export function roundItem({ path, round }, { folderNames = new Map(), clashes = () => [], lastRound = null, busy = () => true } = {}) {
  const { inside } = round;
  const groups = groupPlaces(round);
  if (has(inside) && groups.size < 2) return null;
  const candidates = [...groups.keys()];
  const real = realRound(groups, clashes, busy);
  // A round later than the tournament's last: YellowFruit has no such round, and refuses the game (TournamentManager.ts:562-565).
  const beyond = has(inside) && lastRound !== null && inside > lastRound;
  const facts = {
    path, round, groups, real, beyond, name: fileName(path),
    said: [...groups].map(([value, labels]) => `${joinAnd(labels)} ${labels.length === 1 ? 'says' : 'say'} round ${value}`).join(', '),
    at: { path, round: has(inside) ? inside : null, real: null },
    because: clashNote(candidates, real, clashes),
    placed: n => (beyond ? `Round ${n} is later than any other game file. If the tournament has no round ${n}, YellowFruit refuses the game; if it has one, its main Import button will put the game there.` : MAIN_IMPORT(n)),
  };
  if (!has(inside)) return noRoundItem(facts);
  if (real === null) return unclearItem(facts);
  if (real === inside && has(round.folder) && round.folder !== real) return folderItem(facts, folderNames);
  if (real === inside) return fileNameItem(facts);
  return insideItem(facts);
}

// The places that give a round, grouped by the round they give: Map(round -> labels of the places that say it).
function groupPlaces(round) {
  const groups = new Map();
  for (const [key, label] of PLACES) {
    if (has(round[key])) groups.set(round[key], [...(groups.get(round[key]) ?? []), label]);
  }
  return groups;
}

// The round the game is really in: the only one the places give, else the one of them where none of its teams already has
// another game. Of several rounds that fit, the one the other games are in beats one nobody else plays (a typo like 12 for
// 2). Null when no single round stands out.
function realRound(groups, clashes, busy) {
  const candidates = [...groups.keys()];
  const fitting = candidates.filter(r => clashes(r).length === 0);
  const lively = fitting.filter(r => busy(r));
  return groups.size === 1 ? candidates[0] : fitting.length === 1 ? fitting[0] : lively.length === 1 ? lively[0] : null;
}

// " Ash and Birch already have a game in round 3." for the teams that rule out the rounds the game is not in; '' for none.
function clashNote(candidates, real, clashes) {
  const wrong = candidates.filter(r => r !== real);
  const clashing = real === null ? [] : [...new Set(wrong.flatMap(r => clashes(r)))];
  if (!clashing.length) return '';
  return ` ${joinAnd(clashing)} already ${clashing.length === 1 ? 'has' : 'have'} a game in ${wrong.length === 1 ? `round ${wrong[0]}` : `rounds ${joinAnd(wrong)}`}.`;
}

// The round items, one per way a game's round can go wrong. `facts` is what roundItem worked out: the game's `name`, `path`
// and `round` places, `groups`, `said` (what each place says), the `real` round, `beyond`, `because`, `at` (the item's
// fields) and `placed(n)` (where the main Import button puts it).
function unclearItem({ name, said, placed, at, beyond, round }) {
  return item('unclear', 'Round unclear', 'Fix: Check the schedule for which round it was.', `${name}: ${said}. ${placed(round.inside)}`, { ...at, beyond });
}

function folderItem({ name, path, round, groups, real, because, at }, folderNames) {
  const target = folderNames.get(real);
  const right = groups.get(real).map(label => (label === 'the file name' ? 'its file name' : 'the round inside it'));
  // A file name that says another round too (all three places disagree) is part of the same fix (1.19.0).
  const nameRound = round.fileName;
  const nameWrong = has(nameRound) && nameRound !== real;
  return item('folder', 'Game in the wrong folder', `Fix: Move it to ${target ? `the "${target}" folder` : `a round ${real} folder`}${nameWrong ? ` and change the round in its file name to ${real}` : ''}.`,
    `${name} is in the "${folderRound(path).name}" folder${nameWrong ? ` and its file name says round ${nameRound}` : ''}, but ${joinAnd(right)} ${right.length === 1 ? 'says' : 'say'} round ${real}.${because} ${STILL(real)}`, { ...at, real });
}

function fileNameItem({ name, said, real, because, at }) {
  return item('filename', 'Wrong round in a file name', `Fix: Change the round in its file name to ${real}.`,
    `${name}: ${said}.${because} YellowFruit will put it in round ${real} either way.`, at);
}

function insideItem({ name, said, real, because, at, beyond, placed, round }) {
  return item('inside', 'Wrong round inside a game file', LEAVE_OUT(real), `${name}: ${said}.${because} ${placed(round.inside)}`, { ...at, real, beyond });
}

function noRoundItem({ name, said, groups, real, because, at, round }) {
  const odd = round.insideText ?? null;
  const why = !odd ? 'has no round' : odd.quoted ? `has its round as text ("${odd.text}")` : `has a round that is not a round number (${odd.text})`;
  const fix = real !== null ? OWN_IMPORT(real) : "Fix: Check the schedule, then import it with that round's own Import button in YellowFruit.";
  const detail = groups.size ? `${name}: ${said}, but the file itself ${why}, so YellowFruit's main Import button can't place it.${because}`
    : `${name}: the folder and the file name give no round, and the file itself ${why}, so YellowFruit's main Import button can't place it.`;
  return item('noround', 'No round inside a game file', fix, detail, { ...at, real });
}

// ---- Every game ----------------------------------------------------------------------------------------------------------------

// The round item for each game that has one, in the games' order, and `folderNames` (a round -> the name of a folder holding
// it). `first` is the grid laid out by each game's own round (td-check-grid.js layoutGames) and `gameRows` the rows of each
// game; `scheduled` is the schedule's rounds. The rounds list first: a double or a gap that a game's wrong round explains says so.
export function wrongRoundItems(games, { rows, gameRows, first, scheduled }) {
  const folderNames = new Map();
  for (const game of games) {
    const at = folderRound(game.path);
    if (at && !folderNames.has(at.round)) folderNames.set(at.round, at.name);
  }
  // A copy of the same game (another file with the same text) is not a clash: it is the same game filed twice, which the
  // doubles report, and counting it would make the copy's own round look taken.
  const clashes = game => r => [...new Set(gameRows.get(game.path))]
    .filter(row => (first.cells[row].get(r) ?? []).some(entry => entry.path !== game.path && entry.print !== game.print)).map(row => rows[row].name);
  // The last round the tournament has: the schedule's, else the latest round any other game file gives. A round later than
  // that is one YellowFruit does not have, and it refuses a game in it (TournamentManager.ts:562-565).
  const lastRoundFor = game => {
    const others = first.placed.filter(p => p.game.path !== game.path).map(p => p.round);
    const all = [...others, ...scheduled.map(r => r.round)];
    return all.length ? Math.max(...all) : null;
  };
  const busy = game => r => first.placed.some(p => p.round === r && p.game.path !== game.path);
  const rounds = games.map(game => roundItem(game, { folderNames, clashes: clashes(game), lastRound: lastRoundFor(game), busy: busy(game) })).filter(Boolean);
  return { rounds, folderNames };
}

// A game YellowFruit's main Import cannot place, or will refuse, is put in the grid in the round its item worked out,
// since that is where the TD will import it (1.19.0); the others stay where YellowFruit will put them. Gives path -> round.
export function importRounds(rounds) {
  const moveTo = new Map();
  for (const entry of rounds) {
    if (entry.real !== null && entry.real !== undefined && (entry.kind === 'noround' || (entry.kind === 'inside' && entry.beyond))) moveTo.set(entry.path, entry.real);
  }
  return moveTo;
}

// ---- Games in a round that all their places agree on --------------------------------------------------------------------------

// A game all of whose places agree on a round can still be in the wrong one: MODAQ not advanced to the next round gives
// a team two games in one round and none in the next. When exactly one game, moved to exactly one round, clears the
// doubles of both its teams and fills a gap for each, it is probably that game (1.19.0). `layout` is what layoutGames gave
// for the round YellowFruit will use; `rounds` the round items so far (a game with one is left out).
export function movedItems({ placed, cells }, rounds, { rows, exact, gridRounds, gridRows }) {
  const candidates = movedCandidates({ placed, cells }, rounds, { exact, gridRounds, gridRows });
  return candidates
    .filter(c => !candidates.some(o => o !== c && o.rows.some(row => c.rows.includes(row)) && o.round === c.round))
    .map(c => movedItem(c, rows));
}

// The games with two games in their round for both teams, and exactly one other round where both teams have a gap.
function movedCandidates({ placed, cells }, rounds, { exact, gridRounds, gridRows }) {
  const stateAt = (i, round) => gridRows[i].cells[round]?.state;
  const hasItem = new Set(rounds.map(entry => entry.path));
  const candidates = [];
  for (const { game, round, rows: [a, b] } of placed) {
    if (a === b || hasItem.has(game.path) || exact.has(round)) continue;
    if ((cells[a].get(round) ?? []).length !== 2 || (cells[b].get(round) ?? []).length !== 2) continue;
    const targets = gridRounds.filter(r => r !== round && !exact.has(r) && stateAt(a, r) === 'gap' && stateAt(b, r) === 'gap');
    if (targets.length === 1) candidates.push({ game, round, rows: [a, b], target: targets[0] });
  }
  return candidates;
}

function movedItem(c, rows) {
  const name = fileName(c.game.path);
  const teams = c.rows.map(row => rows[row].name);
  return item('moved', 'Game probably in the wrong round',
    `Fix: If it was round ${c.target}, leave it out of the main import (choose Discard for it in the preview). Then import it with round ${c.target}'s own Import button.`,
    `${name} says round ${c.round}, but ${joinAnd(teams)} each have two games in round ${c.round} and none in round ${c.target}, and this is the one game that would fix both. YellowFruit will put it in round ${c.round}.`,
    { path: c.game.path, round: c.round, real: c.target });
}
