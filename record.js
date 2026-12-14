// The match record's basics, below every module that reads it: the refusal an entry gets, a cycle found by its id, the
// bare set of marks a correct answer opens, and what a match is made of (the seats a team has in a game, the places in a
// buzzer session, who is Other, which team a move goes to). No screen code and no imports, so engine.js, lineup.js,
// session.js, protests.js and packet-match.js can all use them without importing one another for them.

// A refused entry. `code` is stable for code and tests; the message starts with it.
export class RefusedError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.name = 'RefusedError';
    this.code = code;
  }
}

export function cycleIndex(match, cycleId) {
  const index = match.cycles.findIndex(c => c.id === cycleId);
  if (index < 0) throw new RefusedError('no-such-cycle', `there is no cycle ${cycleId}`);
  return index;
}

// The set a correct answer opens: one unmarked entry per part.
export const bareSet = parts => ({ parts: Array.from({ length: parts }, () => ({ ctrl: null, other: null })), total: null, passedRest: false });

// ---- Seats and places -------------------------------------------------------------------------

export const GAME_SEATS = 4;           // a game's seats a team
export const OTHER_PLACE = 10;         // Other's place in a session
export const SESSION_PLACES = 11;      // a session's places a team: the named ones, then Other
export const OTHER_NAME = 'Other';

export const isSession = match => match?.session === true;

// The places a team has: 4 in a game, 11 in a session. Every seat loop in engine.js, lineup.js and app.js runs to this.
export const seatCount = match => (isSession(match) ? SESSION_PLACES : GAME_SEATS);

// A move's receiving team (1.24.0): `toTeam` with more than two teams; with two, the other team, so older markers read as before.
export const moveTo = marker => (Number.isInteger(marker?.toTeam) ? marker.toTeam : 1 - marker.team);
