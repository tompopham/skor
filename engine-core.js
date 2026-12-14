// The engine's shared vocabulary: the result and format lists, the small questions every part of the engine asks of a cycle
// (answered? whose turn is it? who is shut out?), and the building of a match record (newMatch, blankCycle).

import { defaultClockRules } from './clock.js';
import { defaultSubsRules } from './lineup.js';
import { paddedSeats, seatCount } from './session.js';
import { isCorrect } from './util.js';

export const RESULTS = ['power', 'ten', 'neg', 'wrong'];   // exported for storage.js's check of a backup
export const CORRECT = ['power', 'ten'];
export const STARTER_TYPES = ['normal', 'picture', 'music'];
export const RESULT_WORDS = { power: 'power', ten: '10', neg: 'neg', wrong: 'wrong' };
// What a part mark may set. 'passed' comes only from Pass rest, 'unheard' only from Time called.
export const PART_RESULTS = ['got', 'missed', null];
export const PART_SIDES = ['ctrl', 'other'];
// A controlling result that needs nothing more from the other team.
export const SETTLED = ['got', 'passed', 'unheard'];

// Trivia question formats: key to the label shown on the screen and the scoresheet.
export const FORMATS = {
  normal: 'Normal', doubleJump1: 'Double Jump 1st', doubleJump2: 'Double Jump 2nd', jackpot: 'Jackpot',
  streak: 'Streak', jailbreak: 'Jailbreak', split: 'Split', blitz: 'Blitz', set: 'Set',
  unrevealedSet: 'Unrevealed Set', mystery: 'Mystery', linkedSet: 'Linked Set',
};

// Teams (1.24.0): a game has two; a buzzer session two to four. Every per-team list (scores, points, entries)
// has one entry a team, so a two-team record reads exactly as before.
const MAX_TEAMS = 4;
export const teamsOf = match => match.teams.map((_, t) => t);
export const zeros = n => Array(n).fill(0);
// A seat of the match: 0 to 3 in a game, 0 to 10 in a session (place 10 is Other). With no match, a game's four (jail).
export const isSeat = (seat, match = null) => Number.isInteger(seat) && seat >= 0 && seat < seatCount(match);
export const lastSeat = match => seatCount(match) - 1;
export const powersOn = rules => rules.tossup.power != null;
export const answered = cycle => cycle.buzzes.some(isCorrect);
export const controllingTeam = cycle => cycle.buzzes.find(isCorrect).team;
const buzzCount = (cycle, team) => cycle.buzzes.filter(b => b.team === team).length;
// Anything entered against a question: a buzz, a lost turn or a Streak turn.
export const hasEntry = cycle => cycle.buzzes.length > 0 || cycle.lostTurn.length > 0 || cycle.streak.length > 0;

// The format a cycle plays as: its own under trivia rules, always 'normal' under quizbowl rules.
export const formatOf = (cycle, rules) => (rules.trivia ? cycle.format : 'normal');
// The formats that carry on to the next cycle, and what they carry on as.
export const CARRY_ON = { doubleJump1: 'doubleJump2', jailbreak: 'jailbreak', split: 'split' };
export const triedClue = (cycle, team, clue) => cycle.buzzes.some(b => b.team === team && b.clue === clue);
// Whether a team has had its turn, from the cycle's own record: it lost its turn, or answered a
// Jackpot twice, or (any other format) buzzed or took its Streak turn.
export function teamOut(cycle, team, format) {
  if (cycle.lostTurn.includes(team)) return true;
  if (format === 'jackpot') return buzzCount(cycle, team) >= 2;
  return buzzCount(cycle, team) > 0 || (format === 'streak' && cycle.streak.some(s => s.team === team));
}
// Whether a team is kept out of a cycle by earlier ones: in jail, or locked out of a Double Jump.
// In a session (1.15.0) a team whose ticked Split players have all left is kept out too (its Split list is empty).
export const shutOut = (entry, team) => entry.lockedOut[team] || entry.jailedOut[team]
  || (entry.format === 'split' && Array.isArray(entry.eligible?.[team]) && entry.eligible[team].length === 0);
// A cycle plays a bonus when its starter was answered correctly and a set was opened for it.
export const playsBonus = cycle => answered(cycle) && cycle.bonus !== null;
export const bounceOn = rules => rules.bonus.bounce != null;
// A part goes over to the other team only when bounce-backs are on and the controlling team missed it.
export const isOffered = (part, rules) => bounceOn(rules) && part.ctrl === 'missed';

function copyTeam(team = {}, session = false) {
  return {
    name: team.name ?? '',
    seats: paddedSeats({ session }, team.seats),               // 4 seats, or a session's 11 places with Other in place 10
    captain: team.captain ?? null,
    bench: Array.isArray(team.bench) ? [...team.bench] : [],   // names; a place's id is 'b' and its position
  };
}

// A copy of the rules with every clock rule and every swap rule present (a preset or a record without
// them gets the defaults).
const withDefaultRules = rules => ({
  ...structuredClone(rules),
  clock: { ...defaultClockRules(), ...structuredClone(rules.clock) },
  subs: { ...defaultSubsRules(), ...structuredClone(rules.subs) },
});

// `session` true starts a buzzer session, marked `session: true`; a game has no such field.
// A game has two teams; a session two to four (1.24.0): more than two are refused for a game, and above two
// the rules lose any bounce-backs.
// `packet` (packet mode) is copied in as { ref, tossups, bonuses }; with none the record has no such field.
export function newMatch({ rules, teams, details = {}, display = {}, id, now, session = false, packet = null }) {
  const count = session === true && Array.isArray(teams) ? Math.min(MAX_TEAMS, Math.max(2, teams.length)) : 2;
  const match = {
    id, createdAt: now, changedAt: now, rev: 0, nextCycleNo: 1,
    ...(session === true ? { session: true } : {}),
    rules: withDefaultRules(rules),
    details: { competition: '', venue: '', round: '', room: '', reader: '', scorer: '', ...details },   // room: 1.11.0
    teams: Array.from({ length: count }, (_, t) => copyTeam(teams?.[t], session === true)),
    display: { leftTeam: 0, seatOrder: 'asc', ...display },
    cycles: [],
    markers: [],
    clock: [],                                    // [ { type: 'start' | 'stop', at } ]
  };
  if (packet !== null && typeof packet === 'object') match.packet = structuredClone({ ref: packet.ref, tossups: packet.tossups, bonuses: packet.bonuses });
  if (count > 2) match.rules.bonus.bounce = null;
  return match;
}

// A cycle with nothing entered: every field of the Cycle shape at its default.
export const blankCycle = id => ({
  id, type: 'normal',
  format: 'normal', clue: 0, streak: [], eligible: null,
  buzzes: [], lostTurn: [], dead: false, noBonus: false, bonus: null,
  bonusNumberOverride: null, allowAfterTime: null, note: '',
  openedAt: null, closedAt: null,                 // the times of its first entry and of the entry that closed it
  protests: [], thrownOut: [],                    // the protests made on it, and the questions thrown out of it
});

// A new cycle id: 'c1', 'c2'..., never reused, even after a delete.
export function nextCycleId(match) {
  const id = 'c' + match.nextCycleNo;
  match.nextCycleNo += 1;
  return id;
}

export function addCycle(match) {
  const cycle = blankCycle(nextCycleId(match));
  match.cycles.push(cycle);
  return cycle;
}

// The teams level at the top of `score` (1.24.0): with two teams, both when level. Sudden death is played by these alone.
export const topTeams = score => { const top = Math.max(...score); return score.flatMap((points, t) => (points === top ? [t] : [])); };
