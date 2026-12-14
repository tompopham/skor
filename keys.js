// The keyboard and the double-tap guard, as pure functions. The screens
// build the key event and the key state, act on the Command that comes back, and own everything
// else: preventDefault, the chosen seat, the dialogs. Nothing here changes a match, and nothing
// touches the page. Version 1 gives keys to starters and bonuses only: trivia formats, Next clue,
// Streak turns, Split and End quarter are by tap. Who sits in a seat is the line-up's, so a seat
// emptied by a swap has a dead key, and a seat a late arrival has filled has a live one.

import { lineupAt } from './lineup.js';
import { isSession, screenPlaces } from './session.js';

const STARTER_TYPES = ['normal', 'picture', 'music'];
const RESULT_KEYS = { p: 'power', c: 'ten', n: 'neg', w: 'wrong' };
const PART_KEYS = { j: 0, k: 1, l: 2 };

const action = body => ({ action: body });
const leftTeam = match => (match.display?.leftTeam === 1 ? 1 : 0);

// The line-up the screen is showing: the open question's, or the next one's when none is open.
// [team A's four seats, team B's], each a player id or null. The screens name seats from this.
export function sittingNow(match, d) {
  return lineupAt(match, match.cycles.length - (d.open.cycleId === null ? 0 : 1));
}
const seatFilled = (match, d, team, seat) => sittingNow(match, d)[team][seat] !== null;

// Keys 1 to 4 are the left team's seats in screen order, 5 to 8 the right team's. The screen's
// order is the display settings': which team is on the left, and whether seats run 1 to 4 or 4 to 1.
function seatOfKey(key, match) {
  if (!/^[1-8]$/.test(key)) return null;
  const slot = Number(key) - 1;
  const team = slot < 4 ? leftTeam(match) : 1 - leftTeam(match);
  return { team, seat: match.display?.seatOrder === 'desc' ? 3 - (slot % 4) : slot % 4 };
}

// A session's keys: 1 to 9, then 0, then - are the first, second ... eleventh place in screen order; Shift with the
// same key picks the right team's. They are read by the key's position (`code`), not its character, because Shift+3 is the
// character £ on a UK keyboard. A key past the last shown place, or the Menu's other keys, give null. A game never calls this.
const SESSION_CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus'];
export const sessionKeyLabels = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'];
// Three or four teams (1.24.0): Option with the same keys picks team 3's places (the block bottom left), Option+Shift
// team 4's. Option is read by position too: Option+3 types # on a UK Mac. With two teams Option changes nothing, as before.
const manyTeams = match => (match.teams?.length ?? 2) > 2;
function teamOfKey(ev, match) {
  if (ev.altKey && manyTeams(match)) {
    const team = ev.shiftKey ? 3 : 2;
    return team < match.teams.length ? team : null;
  }
  return ev.shiftKey ? 1 - leftTeam(match) : leftTeam(match);
}
export function sessionSeatOfKey(ev, match) {
  const code = typeof ev.code === 'string' && ev.code !== '' ? ev.code : (!ev.shiftKey && !ev.altKey && /^[0-9-]$/.test(ev.key) ? (ev.key === '-' ? 'Minus' : `Digit${ev.key}`) : '');
  const index = SESSION_CODES.indexOf(code);
  if (index < 0) return null;
  const team = teamOfKey(ev, match);
  if (team === null) return null;
  const seat = screenPlaces(match, team)[index];
  return seat === undefined ? null : { team, seat };
}

// Whether a seat can answer the starter now: someone is in it, its team still has a turn, and
// the trivia format lets it in (not in jail, on the Split's list, and not a Streak, which is
// scored by turns). Keys for any other seat do nothing, as its button is grey.
function canAnswer(d, match, { team, seat }) {
  const { open } = d;
  if (open.stage !== 'starter' || open.format === 'streak') return false;
  if (!open.liveTeams[team] || open.jailed?.[team]?.[seat]) return false;
  if (open.format === 'split' && !open.eligible?.[team]?.includes(seat)) return false;
  return seatFilled(match, d, team, seat);
}

// P, C, N and W after a seat is chosen. P also needs powers in the rules. Pressed in a starter before any seat is chosen,
// one says so: the screen shows the hint in its prompt line.
function resultKey(result, chosen, d, match) {
  if (!chosen) return d.open.stage === 'starter' && d.open.format !== 'streak' ? { hint: 'Choose a seat first' } : null;
  if (!canAnswer(d, match, chosen)) return null;
  if (result === 'power' && !(d.open.canPower && match.rules.tossup.power != null)) return null;
  return action({ type: 'buzz', team: chosen.team, seat: chosen.seat, result });
}

// J, K and L, for part 1, 2 or 3. A part not yet offered to the other team is marked got for the
// controlling team; pressing again clears it. Once the part has been offered, the key is the
// other team's got instead (again, a second press clears it), and the controlling team's result
// can then be changed only by tap.
function partKey(index, d) {
  const part = d.open.stage === 'bonus' ? d.open.bonus?.parts[index] : null;
  if (!part) return null;
  const side = part.offered ? 'other' : 'ctrl';
  return action({ type: 'part', index, side, result: part[side] === 'got' ? null : 'got' });
}

// [ and ]: the team on that side of the screen loses its turn, if it still has one. With three or four teams Option+[ and
// Option+] are teams 3 and 4 (side 'third' and 'fourth'), read by position (Option+[ types “ on a Mac).
function lostTurnKey(side, d, match) {
  const team = side === 'left' ? leftTeam(match) : side === 'right' ? 1 - leftTeam(match) : side === 'third' ? 2 : 3;
  if (team >= (match.teams?.length ?? 2)) return null;
  return d.open.stage === 'starter' && d.open.liveTeams[team] ? action({ type: 'lostTurn', team }) : null;
}

// T: the open starter's type, one on from its present one (a new starter is normal).
function starterTypeKey(d, match) {
  if (!match.rules.starterTypes?.on || d.open.stage !== 'starter') return null;
  const now = match.cycles.find(c => c.id === d.open.cycleId)?.type ?? 'normal';
  const next = STARTER_TYPES[(STARTER_TYPES.indexOf(now) + 1) % STARTER_TYPES.length];
  return action({ type: 'starterType', kind: next });
}

// G: time called, which the screen intercepts to ask about a buzz already in. Not once
// time has been called, regulation is over or the match has ended: the engine would refuse it.
function timeCalledKey(d, match) {
  const over = d.phase.ended || d.phase.regulationOver || match.markers.some(m => m.type === 'timeCalled');
  return over ? null : action({ type: 'timeCalled' });
}

// Cmd/Ctrl+Z undoes and Cmd/Ctrl+Shift+Z redoes: the only chords. Any other chord does nothing.
const chordCommand = ev => (ev.key.toLowerCase() === 'z' ? { ui: ev.shiftKey ? 'redo' : 'undo' } : null);

// Option+[ and Option+] in a session of three or four teams: the third and fourth team's Lose turn keys (lostTurnKey).
const isOptionBracket = (ev, match) => ev.altKey && manyTeams(match) && isSession(match) && (ev.code === 'BracketLeft' || ev.code === 'BracketRight');

// The other single keys, each a function of the screen's state: Space is Dead, [ and ] a lost turn, A all got and Enter close in a
// bonus, T the starter type, G time called, Escape cancels.
const OTHER_KEYS = {
  ' ': d => (d.open.stage === 'starter' ? action({ type: 'dead' }) : null),
  '[': (d, match) => lostTurnKey('left', d, match),
  ']': (d, match) => lostTurnKey('right', d, match),
  a: d => (d.open.stage === 'bonus' ? action({ type: 'allGot' }) : null),
  Enter: d => (d.open.stage === 'bonus' ? action({ type: 'closeBonus' }) : null),
  t: (d, match) => starterTypeKey(d, match),
  g: (d, match) => timeCalledKey(d, match),
  Escape: () => ({ ui: 'cancel' }),
  Esc: () => ({ ui: 'cancel' }),
};

// ev = { key, code, shiftKey, altKey, metaKey, ctrlKey, repeat, inTextField }
// ui = { selected: null | { team, seat }, keysOn }
// Returns { select: { team, seat } }, { action: <engine action> }, { ui: 'undo' | 'redo' | 'cancel' }, { hint: text },
// or null for a key that does nothing. Nothing is done while typing in a text box (the page's own
// Cmd+Z must undo the typing) or for a held-down repeat. With the single-key shortcuts switched
// off, every single key does nothing, but Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z still undo and redo:
// they are chords, not single keys.
export function keyToCommand(ev, ui, d, match) {
  if (ev.repeat || ev.inTextField || typeof ev.key !== 'string') return null;
  if (ev.metaKey || ev.ctrlKey) return chordCommand(ev);
  if (!ui.keysOn) return null;
  if (isOptionBracket(ev, match)) return lostTurnKey(ev.code === 'BracketLeft' ? 'third' : 'fourth', d, match);
  const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  const seat = isSession(match) ? sessionSeatOfKey(ev, match) : seatOfKey(key, match);
  if (seat) return canAnswer(d, match, seat) ? { select: seat } : null;
  if (Object.hasOwn(RESULT_KEYS, key)) return resultKey(RESULT_KEYS[key], ui.selected, d, match);
  if (Object.hasOwn(PART_KEYS, key)) return partKey(PART_KEYS[key], d);
  return Object.hasOwn(OTHER_KEYS, key) ? OTHER_KEYS[key](d, match) : null;
}

// Whether to ignore a tap: true within `ms` of the screen last changing stage, so a quick double
// tap on "10" cannot land its second tap on the bonus panel that has just replaced the action
// bar. A clock that has gone back (now before the change) never locks taps out.
export function tapGuard(now, lastStageChangeAt, ms = 350) {
  if (lastStageChangeAt == null) return false;
  const since = now - lastStageChangeAt;
  return since >= 0 && since < ms;
}
