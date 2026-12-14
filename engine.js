// The match engine: the match record, the actions that change it, the entries it refuses, and
// derive(), which works out scores and the open state from the record alone. Nothing derived is
// ever stored (the record is the only truth), so editing any cycle stays safe.
// No screen code lives here, so every rule can be tested in Node.
// This file is the engine's one public entry point: it holds no code of its own and hands on what the engine-*.js modules
// define. Bottom to top they are engine-core.js (the vocabulary and newMatch), engine-refuse.js (the refusals live entries and
// the editor share), engine-score.js (what each cycle scores), engine-flow.js (regulation, overtime and the end of the match),
// engine-derive.js (derive and the stats), engine-edit.js (the edit actions) and engine-actions.js (the reducer, applyAction).
// Time is recorded here and worked out in clock.js: the engine only stamps the cycles, keeps the
// clock's start and stop list and places the timeout markers. The engine imports clock.js, never the reverse.
// Substitutions are recorded here (the bench, the swap markers and their refusals) and worked out in
// lineup.js: who sits where in each question, and which swap windows are open. lineup.js imports derive()
// from here for swapWindow() alone; neither file calls the other while it loads.
// Protests and thrown-out questions are recorded here (the two lists on each cycle, the actions, the
// flag and the bonus numbering) and worked out in protests.js, which does not import this file: RefusedError, bareSet
// and cycleIndex are in record.js, below both.
// Buzzer sessions (1.12.0) live in session.js: the 11 places a team (seatCount), and the move and Add player
// actions, which the reducer lists with the swaps. A game has no `session` field, so nothing here changes for one.
// Packet mode (1.14.0) lives in packet-match.js: the packet a match keeps (`packet`, copied in by newMatch),
// a buzz's `word`, a cycle's `tossupNumberOverride`, and the 'word' and 'tossupNumber' actions, which the reducer lists. A match
// with no packet has none of these fields, so nothing here changes for one.

// RefusedError is defined in record.js, below the modules the engine imports, and handed on from here: callers import it from the engine.
export { RefusedError } from './record.js';
export { FORMATS, RESULTS, newMatch, topTeams } from './engine-core.js';
export { derive } from './engine-derive.js';
export { ruleChangeDiff } from './engine-edit.js';
export { applyAction } from './engine-actions.js';
