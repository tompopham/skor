// Small helpers that more than one module needs, each written once: plain values, wording, and the match record's teams
// and buzzes. Pure and screen-free: this file imports nothing and touches neither the page nor the app's state, so the
// engine, the file writers, the TD checker and the views can all use it.

// ---- Values ---------------------------------------------------------------------------------

// A plain object: not null and not an array.
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// The array itself, or an empty one for anything that is not an array.
export const list = value => (Array.isArray(value) ? value : []);

// ---- Words and numbers ----------------------------------------------------------------------

export const MINUS = '−';
// A score for the screen and the files: a minus sign, not a hyphen, for a negative number.
export const fmt = number => (number < 0 ? `${MINUS}${-number}` : String(number));
// Two digits at least: 7 reads "07".
export const pad = number => String(number).padStart(2, '0');
// "1 game", "2 games"; a word with another plural is given it: plural(2, 'bonus', 'bonuses').
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// "A", "A and B", "A, B and C".
export const joinAnd = items => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

// Two names are the same name when they differ only in case, accents, apostrophes or repeated spaces.
// Only the accents of Latin, Greek and Cyrillic letters go (U+0300 to U+036F): a vowel sign in Hindi is part of the name.
export const fold = name => String(name ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/['’‘ʼ`´]/g, '').replace(/\s+/g, ' ').trim();

// ---- The match record's teams and buzzes ----------------------------------------------------

// A team of the match: 0 and 1 in a game, up to 3 in a session of three or four teams. With no match, a game's two.
export const isTeam = (team, match) => Number.isInteger(team) && team >= 0 && team < (match?.teams?.length ?? 2);
// The teams a refusal says are allowed.
export const teamWords = match => ((match?.teams?.length ?? 2) === 2 ? 'team 0 or 1' : `team 0 to ${match.teams.length - 1}`);
// The name typed for the team, or "Team A" to "Team D" when it has none.
export const teamName = (match, team) => String(match.teams[team].name ?? '').trim() || `Team ${'ABCD'[team]}`;
// A buzz that got the tossup.
export const isCorrect = buzz => buzz.result === 'power' || buzz.result === 'ten';
// The teams in screen order: the left team, the right team, then (a session of three or four teams, 1.24.0) teams 3 and 4.
export const leftRight = match => [...(match.display?.leftTeam === 1 ? [1, 0] : [0, 1]), ...match.teams.slice(2).map((_, k) => k + 2)];
// The warning for a typed bonus number that was already played: `question` is the Q number that first played it.
export const repeatText = (number, question) => `Bonus ${number} was already played at Q${question}`;
