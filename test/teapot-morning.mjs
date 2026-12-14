// Teapot Trophy 8's morning, made up, for the standings' known-answer test and a check that
// runs YellowFruit's own code on the same files. 8 teams, 2 pools of 4 in a
// round robin over rounds 1 to 3, then a Top and a Bottom bracket of 4 (A1, A2, B1, B2 up) in rounds 4 to 6: the schedule
// the build script writes. Each game is played tossup by tossup through Skor's engine (engine.js) under the UK quizbowl rules
// and written by Skor's own QBJ export (qbj.js), so the files are what Save QBJ file gives.
//
// Each game is set by hand so the standings test something: in pool A, Kelpie A and Puffin are both 2-1 (Puffin ahead on
// points per bonus, Kelpie A on points per 20 and on head-to-head), and O'Brien Hall and Zoë's Quiz Club both 1-2 (Zoë's
// ahead only on head-to-head); in pool B, Thistle 🦔 and النخبة are both 1-1 across the line between the Top and Bottom
// brackets, because their round 3 game has no file, and the rules disagree on which goes up. Worked by hand.
import { newMatch, applyAction, derive } from '../docs/engine.js';
import { toQbj, qbjFileName } from '../docs/qbj.js';
import { parseStep, testRules } from './helpers.mjs';

export const NAME = 'Teapot Trophy 8';
export const POOL_A = ['Kelpie A', 'Puffin', "O'Brien Hall", "Zoë's Quiz Club"];
export const POOL_B = ['Kelpie B', 'Thistle 🦔', 'النخبة', 'a, b'];
const FIRST = ['Ada', 'Bram', 'Cait', 'Dev', 'Esme'];
const TEAMS = [...POOL_A, ...POOL_B];
// The players as the build script registers them: four or five a team, "Ada A" to "Esme H".
export const playersOf = name => {
  const i = TEAMS.indexOf(name);
  return FIRST.slice(0, i % 2 ? 5 : 4).map(first => `${first} ${String.fromCharCode(65 + i)}`);
};

// The tournament file (registrations only) and the schedule table, as the build script writes them.
export const TOURNAMENT = {
  version: '2.1.1',
  objects: [{
    type: 'Tournament', name: NAME,
    registrations: TEAMS.map((name, i) => ({
      type: 'Registration', id: `school_${i + 1}`, name,
      teams: [{ id: `team_${i + 1}`, name, players: playersOf(name).map((player, p) => ({ id: `player_${i + 1}_${p + 1}`, name: player })) }],
    })),
  }],
};
const ROBIN = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
const rows = [['Round', 'Room', 'Team', 'Team', 'Bracket']];
ROBIN.forEach((games, r) => {
  games.forEach(([x, y], g) => rows.push([r + 1, `Room ${g + 1}`, POOL_A[x], POOL_A[y]]));
  games.forEach(([x, y], g) => rows.push([r + 1, `Room ${g + 3}`, POOL_B[x], POOL_B[y]]));
});
[['A1', 'B2', 'B1', 'A2'], ['A1', 'B1', 'A2', 'B2'], ['A1', 'A2', 'B1', 'B2']].forEach(([a, b, c, d], i) => {
  const low = s => s.replace('1', '3').replace('2', '4');
  rows.push([i + 4, 'Room 1', a, b, 'Top'], [i + 4, 'Room 2', c, d, 'Top'], [i + 4, 'Room 3', low(a), low(b), 'Bottom'], [i + 4, 'Room 4', low(c), low(d), 'Bottom']);
});
export const TABLE = rows.map(row => row.join('\t')).join('\n');

const [K, P, O, Z] = POOL_A;
const [KB, T, N, AB] = POOL_B;
// [round, room, left team, right team, left side, right side], a side being [powers, tens, negs, bonus parts got]. Each power
// or ten earns a bonus of three 10-point parts. A neg goes on a tossup the other team then gets, or a dead one.
export const MORNING = [
  [1, 'Room 1', K, P, [2, 10, 1, 12], [0, 8, 0, 12]],
  [1, 'Room 2', O, Z, [0, 7, 0, 4], [1, 8, 0, 6]],
  [1, 'Room 3', KB, T, [1, 11, 0, 12], [0, 8, 1, 12]],
  [1, 'Room 4', N, AB, [2, 10, 0, 10], [0, 8, 2, 4]],
  [2, 'Room 1', K, O, [0, 9, 0, 9], [1, 10, 2, 11]],
  [2, 'Room 2', P, Z, [2, 6, 0, 12], [0, 10, 0, 5]],
  [2, 'Room 3', KB, N, [0, 9, 1, 13], [1, 10, 0, 8]],
  [2, 'Room 4', T, AB, [1, 7, 0, 12], [0, 6, 0, 3]],
  [3, 'Room 1', K, Z, [1, 11, 0, 12], [0, 8, 1, 4]],
  [3, 'Room 2', P, O, [0, 8, 1, 12], [0, 9, 0, 4]],
  [3, 'Room 3', KB, AB, [2, 10, 0, 12], [0, 8, 0, 4]],
  // Round 3, Room 4: Thistle 🦔 v النخبة was played, but its file is missing (7.9).
];

// One game's steps in the test helpers' words: the left team's gets, then the right's, alternating, each a buzz and its
// bonus; a neg before one of the other team's gets, or on a dead tossup; then the dead tossups to make 20.
function steps([lp, lt, ln, lparts], [rp, rt, rn, rparts]) {
  const gets = (letter, powers, tens, parts) => {
    const heard = powers + tens;
    const each = Array.from({ length: heard }, (_, k) => Math.floor(parts / heard) + (k < parts % heard ? 1 : 0));
    if (each.some(n => n > 3)) throw new Error('more than 3 parts in a bonus');
    return Array.from({ length: heard }, (_, k) => ({
      letter, buzz: `${letter}${(k % 4) + 1} ${k < powers ? 'power' : 'ten'}`, bonus: `parts ${[0, 1, 2].map(i => (i < each[k] ? 1 : 0)).join(' ')}`,
    }));
  };
  const left = gets('A', lp, lt, lparts);
  const right = gets('B', rp, rt, rparts);
  const cycles = [];
  for (let k = 0; k < Math.max(left.length, right.length); k += 1) {
    if (left[k]) cycles.push({ ...left[k], negs: [] });
    if (right[k]) cycles.push({ ...right[k], negs: [] });
  }
  const dead = 20 - cycles.length;
  if (dead < 0) throw new Error('more than 20 tossups');
  for (let k = 0; k < dead; k += 1) cycles.push({ letter: null, negs: [] });
  const place = (letter, count) => {
    for (let k = 0; k < count; k += 1) {
      const spot = cycles.find(c => c.letter !== letter && !c.negs.length);
      if (!spot) throw new Error('no tossup for a neg');
      spot.negs.push(`${letter}${(k % 4) + 1} neg`);
    }
  };
  place('A', ln);
  place('B', rn);
  return cycles.flatMap(c => [...c.negs, ...(c.letter ? [c.buzz, c.bonus] : ['dead'])]);
}

// Plays one game; gives { round, room, left, right, scores, name (Skor's file name), qbj (the QBJ Match) }.
export function playGame([round, room, left, right, a, b]) {
  let now = Date.UTC(2026, 11, 5, 9, 30) + (round - 1) * 45 * 60000;
  let match = newMatch({
    rules: testRules('ukqb'),
    teams: [left, right].map(name => ({ name, seats: playersOf(name).slice(0, 4), bench: playersOf(name).slice(4), captain: null })),
    id: `teapot-r${round}-${room.replace(/\s/g, '').toLowerCase()}`, now,
    details: { competition: NAME, round: String(round), room },
  });
  for (const step of [...steps(a, b), 'end']) {
    for (const action of parseStep(step, match)) { now += 20000; match = applyAction(match, action, now); }
  }
  const d = derive(match);
  return { round, room, left, right, scores: d.scores, name: qbjFileName(match), qbj: toQbj(match, d) };
}

export const playMorning = () => MORNING.map(playGame);
