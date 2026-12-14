// Script runner for the engine tests. A test names a preset and a list of step strings; play()
// builds a match, sends each step through applyAction and returns the record and derive() of it.
// refused() plays the steps, tries one more, and returns its refusal code (undefined if accepted).
import { rulesFromPreset } from '../presets.js';
import { newMatch, applyAction, derive, RefusedError } from '../engine.js';

// Two full teams; a seat's name is its step label, so lastEvent reads "Q1: A1, power".
export const DEFAULT_TEAMS = [
  { name: 'Team A', seats: ['A1', 'A2', 'A3', 'A4'], captain: null },
  { name: 'Team B', seats: ['B1', 'B2', 'B3', 'B4'], captain: null },
];

const TEAM = { A: 0, B: 1 };
const mark = digit => (digit === '1' ? 'got' : 'missed');
const marks = list => list.trim().split(' ').map(mark);

// One row per step form: a pattern, and a function from its groups (and the match so far) to one
// action or a list of them. Later tasks add their own forms here.
const STEP_FORMS = [
  [/^([AB])([1-4]) (power|ten|neg|wrong)$/,
    ([, team, seat, result]) => ({ type: 'buzz', team: TEAM[team], seat: Number(seat) - 1, result })],
  [/^dead$/, () => ({ type: 'dead' })],
  [/^lost ([AB])$/, ([, team]) => ({ type: 'lostTurn', team: TEAM[team] })],
  [/^type (\S+)$/, ([, kind]) => ({ type: 'starterType', kind })],
  // 'parts 1 0 1': the controlling team's marks for parts 1, 2, 3 in order (1 got, 0 missed).
  [/^parts((?: [01])+)$/,
    ([, list]) => marks(list).map((result, index) => ({ type: 'part', index, side: 'ctrl', result }))],
  // 'other 1 0': the other team's marks, in order, for the parts offered to it and not yet marked.
  [/^other((?: [01])+)$/, ([step, list], match) => otherMarks(step, marks(list), match)],
  [/^all$/, () => ({ type: 'allGot' })],
  [/^none$/, () => ({ type: 'noneGot' })],
  [/^close$/, () => ({ type: 'closeBonus' })],
  [/^passrest$/, () => ({ type: 'passRest' })],
  [/^total (-?\d+)$/, ([, points]) => ({ type: 'bonusTotal', points: Number(points) })],
  [/^bonusno (\d+)$/, ([, number]) => ({ type: 'bonusNumber', number: Number(number) })],
  // Trivia: 'format jackpot' (a FORMATS key); 'split A12 B34' (Split, with each team's seat
  // numbers on this set); 'clue' (Next clue); 'streak A1 4' or 'streak A1 4 wrong' (a Streak turn
  // of 4 answers, the second ended by a wrong or repeated answer); 'quarter' (End quarter).
  [/^format (\S+)$/, ([, format]) => ({ type: 'format', format })],
  [/^split A([1-4]+) B([1-4]+)$/,
    ([, a, b]) => ({ type: 'format', format: 'split', eligible: [a, b].map(digits => [...digits].map(d => Number(d) - 1)) })],
  [/^clue$/, () => ({ type: 'nextClue' })],
  [/^streak ([AB])([1-4]) (\d+)( wrong)?$/,
    ([, team, seat, answers, wrong]) => ({ type: 'streak', team: TEAM[team], seat: Number(seat) - 1, answers: Number(answers), wrong: Boolean(wrong) })],
  [/^quarter$/, () => ({ type: 'endQuarter' })],
  [/^half$/, () => ({ type: 'halftime' })],
  [/^time$/, () => ({ type: 'timeCalled' })],
  [/^time allow$/, () => ({ type: 'timeCalled', allowBuzz: true })],
  [/^end$/, () => ({ type: 'endMatch' })],
];

function otherMarks(step, results, match) {
  const parts = derive(match).open.bonus?.parts ?? [];
  const waiting = parts.flatMap((part, index) => (part.offered && part.other === null ? [index] : []));
  if (results.length > waiting.length) {
    throw new Error(`Step "${step}": only ${waiting.length} part(s) are waiting for the other team`);
  }
  return results.map((result, k) => ({ type: 'part', index: waiting[k], side: 'other', result }));
}

// A step string as the list of actions it stands for. `match` is the record before the step.
export function parseStep(step, match) {
  for (const [pattern, build] of STEP_FORMS) {
    const groups = pattern.exec(step);
    if (groups) return [build(groups, match)].flat();
  }
  throw new Error(`Unknown step: "${step}"`);
}

// Plain objects merge key by key; anything else (arrays, null, numbers) replaces.
function deepMerge(base, extra) {
  const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const out = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    out[key] = isObject(value) && isObject(base[key]) ? deepMerge(base[key], value) : value;
  }
  return out;
}

// The BuzzerQuiz, QLL buzzer and Schools' Challenge presets, cut from presets.js on 16/10/2026
// (nobody plays them). Their rules are kept here exactly as the presets held them, so the
// engine features only they used (bounce-backs, the sweep reward, the lightning section, a buzz
// that may answer after time, "(ET)", graded totals) stay tested, and so a saved match or backup
// made under one, which carries its own rules, can be tested to open and score.
const NO_STARTER_TYPES = { on: false, musicNeg: 0, pictureNeg: 0 };
export const CUT_PRESETS = {
  buzzerquiz: {
    presetId: 'buzzerquiz', name: 'BuzzerQuiz', source: 'BuzzerQuiz Official Rules, 1 Apr 2006', verified: true,
    tossup: { ten: 10, power: null, neg: -5, secondNeg: 0 },
    starterTypes: { ...NO_STARTER_TYPES },
    bonus: { parts: 3, partValue: 5, passRest: false, bounce: null, reward: 0, numbering: 'nextUnused', heldSets: false },
    regulation: { length: null, unit: 'cycles', halftimeAfter: null },
    lightningAfter: null, overtime: 'threeThenSuddenDeath', atTime: 'buzzMayAnswer', etLabel: true, trivia: null,
  },
  qll: {
    presetId: 'qll', name: 'QLL buzzer', source: 'QLL Buzzer Quiz Rules, 17 Jul 2024', verified: true,
    tossup: { ten: 10, power: 15, neg: -5, secondNeg: 0 },
    starterTypes: { ...NO_STARTER_TYPES },
    bonus: { parts: 3, partValue: 10, passRest: false, bounce: 5, reward: 0, numbering: 'nextUnused', heldSets: false },
    regulation: { length: 20, unit: 'cycles', halftimeAfter: null },
    lightningAfter: null, overtime: 'suddenDeath', atTime: 'finishCycle', etLabel: false, trivia: null,
  },
  sc: {
    presetId: 'sc', name: "Schools' Challenge", source: 'Secondary sources only (research 3.3)', verified: false,
    tossup: { ten: 10, power: null, neg: 0, secondNeg: 0 },
    starterTypes: { ...NO_STARTER_TYPES },
    bonus: { parts: 3, partValue: 10, passRest: false, bounce: 'same', reward: 10, numbering: 'paired', heldSets: false },
    regulation: { length: null, unit: 'bonusRounds', halftimeAfter: null },
    lightningAfter: 25, overtime: 'suddenDeath', atTime: 'finishCycle', etLabel: false, trivia: null,
  },
};

// A preset's rules, or a cut preset's from the table above.
export const testRules = id => structuredClone(CUT_PRESETS[id] ?? rulesFromPreset(id));

// opts.teams replaces the two default teams; opts.rules is deep-merged into the preset's rules.
export function startMatch(presetId, { teams = DEFAULT_TEAMS, rules = {} } = {}) {
  return newMatch({ rules: deepMerge(testRules(presetId), rules), teams, id: 'test', now: 0 });
}

function applyStep(match, step, now) {
  for (const action of parseStep(step, match)) match = applyAction(match, action, now);
  return match;
}

export function play(presetId, steps, opts = {}) {
  let match = startMatch(presetId, opts);
  steps.forEach((step, i) => { match = applyStep(match, step, i + 1); });
  return { match, d: derive(match) };
}

export function refused(presetId, steps, lastStep, opts = {}) {
  const { match } = play(presetId, steps, opts);
  try {
    applyStep(match, lastStep, steps.length + 1);
    return undefined;
  } catch (e) {
    if (e instanceof RefusedError) return e.code;
    throw e;
  }
}
