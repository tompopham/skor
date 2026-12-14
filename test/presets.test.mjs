import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, DEFAULT_PRESET_ID, rulesFromPreset } from '../presets.js';

test('default is UK quizbowl, listed first', () => {
  assert.equal(DEFAULT_PRESET_ID, 'ukqb'); assert.equal(PRESETS[0].presetId, 'ukqb');
});
test('values match the spec table', () => {
  const r = id => rulesFromPreset(id);
  assert.deepEqual(r('ukqb').tossup, { ten: 10, power: 15, neg: -5, secondNeg: 0 });
  assert.equal(r('acf').tossup.power, null);
  assert.equal(r('pace').tossup.power, 20); assert.equal(r('pace').tossup.neg, 0);
  assert.equal(r('uc').bonus.partValue, 5); assert.equal(r('uc').bonus.heldSets, true);
  assert.equal(r('uc').starterTypes.on, true); assert.equal(r('uc').starterTypes.musicNeg, 0);
  assert.equal(r('uc').atTime, 'stopNow'); assert.equal(r('uc').regulation.length, null);
  assert.equal(r('naqt-college').overtime, 'threeThenSuddenDeath');
  assert.equal(r('naqt-college').bonus.passRest, true);
  assert.equal(r('naqt-college').bonus.numbering, 'paired');
  assert.equal(r('ukqb').trivia, null); assert.equal(r('uc').trivia, null);
});
test('trivia presets (spec 5.1)', () => {
  const c = rulesFromPreset('consensus'), g = rulesFromPreset('gradwrite');
  for (const t of [c, g]) {
    assert.deepEqual(t.tossup, { ten: 10, power: null, neg: 0, secondNeg: 0 });
    assert.equal(t.bonus.parts, 0); assert.equal(t.regulation.length, null); assert.equal(t.trivia.quarters, 4);
  }
  assert.deepEqual(c.trivia.jackpot, [40, 30, 20, 10]); assert.equal(c.trivia.streak, 5); assert.equal(c.trivia.shortJail, 'noAdvantage');
  assert.deepEqual(g.trivia.jackpot, [30, 25, 15, 10]); assert.equal(g.trivia.streak, null); assert.equal(g.trivia.shortJail, 'noAdvantage');
  assert.deepEqual(PRESETS.slice(-2).map(p => p.presetId), ['consensus', 'gradwrite']);
});
// Checked against the rulebooks on 16/10/2026 (spec 5.1). Consensus games can end level: the
// 2025-26 results list 4 drawn games in 219, so a tie stands. GradWrite's rules say nothing on ties.
test('trivia presets: overtime, as checked on 16/10/2026', () => {
  assert.equal(rulesFromPreset('consensus').overtime, 'none');
  assert.equal(rulesFromPreset('gradwrite').overtime, 'suddenDeath');
  for (const p of PRESETS.slice(-2)) assert.match(p.source, /16\/10\/2026/);
});
test('held sets only with paired numbering', () => {
  for (const p of PRESETS) if (p.bonus.heldSets) assert.equal(p.bonus.numbering, 'paired');
});
test('every preset names its source', () => {
  for (const p of PRESETS) { assert.ok(p.name); assert.ok(p.source.length > 10); }
});
test('rulesFromPreset returns a copy', () => {
  const a = rulesFromPreset('ukqb'); a.tossup.power = 99;
  assert.equal(rulesFromPreset('ukqb').tossup.power, 15);
});

// Additions beyond the brief: the dispatch rules on unknown ids, and the Rules shape in
// shared-context.md is binding, so every preset must carry every field of it.
test('rulesFromPreset throws on an unknown id', () => {
  assert.throws(() => rulesFromPreset('nope'), /nope/);
});
test('presets are listed in display order with the eight ids', () => {
  assert.deepEqual(PRESETS.map(p => p.presetId), [
    'ukqb', 'acf', 'naqt-college', 'naqt-hs', 'pace', 'uc', 'consensus', 'gradwrite',
  ]);
});
// Cut on 16/10/2026: three formats nobody was using.
test('BuzzerQuiz, QLL buzzer and Schools\' Challenge are gone', () => {
  for (const id of ['buzzerquiz', 'qll', 'sc']) assert.throws(() => rulesFromPreset(id), new RegExp(id));
  assert.equal(PRESETS.some(p => /buzzerquiz|qll|schools/i.test(p.name)), false);
});
test('every preset has every field of the Rules shape', () => {
  const top = ['presetId', 'name', 'source', 'verified', 'tossup', 'starterTypes', 'bonus', 'regulation',
    'lightningAfter', 'overtime', 'atTime', 'etLabel', 'trivia', 'clock', 'subs'];
  const nested = {
    tossup: ['ten', 'power', 'neg', 'secondNeg'],
    starterTypes: ['on', 'musicNeg', 'pictureNeg'],
    bonus: ['parts', 'partValue', 'passRest', 'bounce', 'reward', 'numbering', 'heldSets'],
    regulation: ['length', 'unit', 'halftimeAfter'],
    clock: ['countdown', 'timeoutSeconds', 'timeoutsPerTeam', 'source'],
    subs: ['windows', 'source'],
  };
  for (const p of PRESETS) {
    assert.deepEqual(Object.keys(p).sort(), [...top].sort(), p.presetId);
    for (const [k, keys] of Object.entries(nested)) {
      assert.deepEqual(Object.keys(p[k]).sort(), [...keys].sort(), `${p.presetId}.${k}`);
    }
  }
});

// Time (v2 3.1): each preset's countdown, timeout allowance and the rulebook clause behind the limit.
// PACE's values were read from its Gameplay Rules, effective 1 February 2026: C.8 allows one timeout
// of up to thirty seconds a team, and C.2 plays twenty cycles with no game clock.
test('every preset has a clock group with the values of the spec table (v2 3.1)', () => {
  const clock = id => rulesFromPreset(id).clock;
  const want = (countdown, timeoutsPerTeam, source) => ({ countdown, timeoutSeconds: 30, timeoutsPerTeam, source });
  assert.deepEqual(clock('ukqb'), want(null, 1, 'ACF C.8'));
  assert.deepEqual(clock('acf'), want(null, 1, 'ACF C.8'));
  assert.deepEqual(clock('naqt-college'), want({ length: 660, per: 'half' }, 1, 'NAQT F.9'));
  assert.deepEqual(clock('naqt-hs'), want({ length: 600, per: 'half' }, 1, 'NAQT F.9'));
  assert.deepEqual(clock('pace'), want(null, 1, 'PACE C.8'));
  assert.deepEqual(clock('uc'), want({ length: 1560, per: 'game' }, null, ''));
  assert.deepEqual(clock('consensus'), want(null, null, ''));
  assert.deepEqual(clock('gradwrite'), want(null, null, ''));
  for (const p of PRESETS) assert.equal(p.clock.timeoutSeconds, 30, p.presetId);
});
test('rulesFromPreset copies the clock group too', () => {
  const a = rulesFromPreset('naqt-college'); a.clock.countdown.length = 1; a.clock.timeoutsPerTeam = 9;
  assert.deepEqual(rulesFromPreset('naqt-college').clock.countdown, { length: 660, per: 'half' });
  assert.equal(rulesFromPreset('naqt-college').clock.timeoutsPerTeam, 1);
});

// Substitutions (v2 4.1): when a swap is allowed, and the clause behind it. ACF C.12, NAQT D.4 and PACE C.13
// are from the rulebooks: ACF allows swaps at halftime and before overtime; NAQT adds the time after a
// timeout; PACE (Gameplay Rules, effective 1 February 2026, C.13) allows them at halftime, or after regulation
// if and only if the scores are level, and never during a timeout. University Challenge has none that has been
// seen on TV. Consensus and GradWrite swap between quarters.
test('every preset has a subs group with the values of the spec table (v2 4.1)', () => {
  const subs = id => rulesFromPreset(id).subs;
  assert.deepEqual(subs('ukqb'), { windows: ['halftime', 'beforeOvertime'], source: 'ACF C.12' });
  assert.deepEqual(subs('acf'), { windows: ['halftime', 'beforeOvertime'], source: 'ACF C.12' });
  assert.deepEqual(subs('naqt-college'), { windows: ['halftime', 'timeout', 'beforeOvertime'], source: 'NAQT D.4' });
  assert.deepEqual(subs('naqt-hs'), { windows: ['halftime', 'timeout', 'beforeOvertime'], source: 'NAQT D.4' });
  assert.deepEqual(subs('pace'), { windows: ['halftime', 'beforeOvertime'], source: 'PACE C.13' });
  assert.deepEqual(subs('uc'), { windows: [], source: 'UC eligibility rules 10 and 12: a reserve comes in only between matches, for good' });
  assert.deepEqual(subs('consensus'), { windows: ['quarter'], source: 'the rulebook' });
  assert.deepEqual(subs('gradwrite'), { windows: ['quarter'], source: 'the rulebook' });
  const known = ['halftime', 'beforeOvertime', 'timeout', 'quarter'];
  for (const p of PRESETS) for (const window of p.subs.windows) assert.ok(known.includes(window), `${p.presetId}: ${window}`);
});
test('rulesFromPreset copies the subs group too', () => {
  const a = rulesFromPreset('acf'); a.subs.windows.push('timeout'); a.subs.source = 'x';
  assert.deepEqual(rulesFromPreset('acf').subs, { windows: ['halftime', 'beforeOvertime'], source: 'ACF C.12' });
});
