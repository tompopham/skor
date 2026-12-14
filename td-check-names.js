// How a game's team and player names are matched to the tournament file's: YellowFruit's own bigram measure, the team
// and player YellowFruit 4.0.18 itself will take for a name, and the registered team or player Skor suggests instead.

import { fold } from './util.js';

// YellowFruit's own measure (string-similarity-js 2.1.4, which FileParsing.ts uses with pairs of two): the share of
// two-letter pairs the names have in common, case ignored, each pair used once. Under two letters scores 0.
export function bigram(first, second) {
  const a = String(first).toLowerCase();
  const b = String(second).toLowerCase();
  if (a.length < 2 || b.length < 2) return 0;
  const pairs = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const pair = a.slice(i, i + 2);
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
  }
  let shared = 0;
  for (let j = 0; j < b.length - 1; j += 1) {
    const pair = b.slice(j, j + 2);
    const left = pairs.get(pair) ?? 0;
    if (left > 0) { pairs.set(pair, left - 1); shared += 1; }
  }
  return (shared * 2) / (a.length + b.length - 2);
}

// How a player's name on a game sheet matches one on a roster: 'same' (folded), 'close' (0.80 or more on YellowFruit's
// measure, "Ann Smith Jones" for "Ann Smith-Jones"), 'initial' (same surname and first letter, "Alex Hart" for
// "Alexander Hart", which the measure scores 0.67), or null.
export function playerMatch(filed, roster) {
  const a = fold(filed);
  const b = fold(roster);
  if (!a || !b) return null;
  if (a === b) return 'same';
  if (bigram(a, b) >= 0.8) return 'close';
  const wa = a.split(/[\s-]+/).filter(Boolean);
  const wb = b.split(/[\s-]+/).filter(Boolean);
  if (wa.length > 1 && wb.length > 1 && wa.at(-1) === wb.at(-1) && wa[0][0] === wb[0][0]) return 'initial';
  return null;
}
export const STRENGTH = { same: 3, close: 2, initial: 1 };

// Pairs a game's players with a roster, strongest pairs first, each roster name used once.
function pairUp(players, roster) {
  const options = [];
  players.forEach((filed, i) => roster.forEach((name, j) => {
    const how = playerMatch(filed, name);
    if (how) options.push({ i, j, how });
  }));
  options.sort((x, y) => STRENGTH[y.how] - STRENGTH[x.how]);
  const usedFiled = new Set();
  const usedRoster = new Set();
  const pairs = [];
  for (const option of options) {
    if (usedFiled.has(option.i) || usedRoster.has(option.j)) continue;
    usedFiled.add(option.i);
    usedRoster.add(option.j);
    pairs.push(option);
  }
  return pairs.sort((x, y) => x.i - y.i).map(({ i, j, how }) => ({ roster: roster[j], filed: players[i], how }));
}

// The registered team a name not in the tournament file probably means: the one whose roster shares the most players
// with the players filed under that name; then the stronger matches (the same name before a surname and first letter);
// then the one with the fewest players besides them (so a solo player's short name finds the solos team, not a quads
// team he is also on); then the closer team name. A tie, or no shared player, says so. `teams` is readTournament()'s list.
export function suggestTeam(name, players, teams) {
  const distinct = [...new Map(players.map(player => [fold(player), player])).values()];
  let best = [];
  let bestKey = null;
  const better = (a, b) => { for (let k = 0; k < a.length; k += 1) if (a[k] !== b[k]) return a[k] > b[k] ? 1 : -1; return 0; };
  for (const team of teams) {
    const matched = pairUp(distinct, team.players);
    if (!matched.length) continue;
    const strength = matched.reduce((sum, m) => sum + STRENGTH[m.how], 0);
    const key = [matched.length, strength, -(distinct.length + team.players.length - matched.length), bigram(fold(name), fold(team.name))];
    const order = bestKey ? better(key, bestKey) : 1;
    if (order > 0) { best = [{ team, matched }]; bestKey = key; } else if (order === 0) best.push({ team, matched });
  }
  if (!best.length) return { team: null, tie: null, matched: [] };
  if (best.length > 1) return { team: null, tie: best.map(entry => entry.team), matched: best[0].matched };
  return { team: best[0].team, tie: null, matched: best[0].matched };
}

// The team YellowFruit 4.0.18 itself will take for a name (FileParsing.ts): the best score on its measure, a tie going
// to the later team in its list, if 0.80 or more; else null, and it refuses the game.
export function yellowFruitTeam(name, teams) {
  let best = 0;
  let choice = null;
  for (const team of teams) {
    const score = bigram(name, team.name);
    if (score >= best) { best = score; choice = team; }
  }
  return best >= 0.8 ? choice : null;
}

// Whether YellowFruit 4.0.18 finds a player on a team (FileParsing.ts): 0.80 or more on its measure against the team's
// players, also with a trailing "(...)" taken off the name.
export const yellowFruitFindsPlayer = (player, team) => [player, player.replace(/\s*\([^)]*\)\s*$/, '')]
  .some(name => team.players.some(rostered => bigram(name, rostered) >= 0.8));

// The roster name YellowFruit 4.0.18 takes a player's name for (FileParsing.ts getYfPlayerFromName): the best score over
// both forms of the name, a tie going to the later name, if 0.80 or more; else null, and it refuses the game.
export function yellowFruitPlayer(player, roster) {
  let best = 0;
  let choice = null;
  for (const rostered of roster) {
    for (const name of [player, player.replace(/\s*\([^)]*\)\s*$/, '')]) {
      const score = bigram(name, rostered);
      if (score >= best) { best = score; choice = rostered; }
    }
  }
  return best >= 0.8 ? choice : null;
}

// What YellowFruit 4.0.18 treats as one name before it scores anything: it lowercases and compares nothing else, so an
// apostrophe, an accent or a doubled space makes a different name (FileParsing.ts:41, 850-855, 924-930, 1182-1205). 1.19.0.
export const lower = name => String(name ?? '').toLowerCase();
