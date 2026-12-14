// The round-vs-packet warning: in packet mode, a Round that is a number
// and a packet whose number differs give one line, at Start and in the Save QBJ dialog, with Change Round to the packet's.
// It never blocks, and says nothing when the packet has no number.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packetNumberOf, roundPacketWarning, packetForMatch } from '../docs/packet-match.js';
import { newMatch, applyAction } from '../docs/engine.js';
import { parseStep, testRules } from './helpers.mjs';

test("the packet's number: qbreader's number first, then a number named in the file name, then 3.6's rule", () => {
  assert.equal(packetNumberOf({ packetNumber: 5, fileName: 'Round_3.json' }), 5);
  for (const [fileName, n] of [
    ['Round_3.json', 3], ['Packet 05.docx', 5], ['ACF Winter 2025 - Packet 05.docx', 5], ['R4.json', 4], ['rd.7.json', 7], ['round-12.json', 12],
    ['05.docx', 5], ['Edinburgh 3.json', 3], ['Fall 2025.docx', null], ['packet.json', null], ['Ruritania.json', null], ['', null],
    ['Packet 0.json', null], ['Packet 1000.json', null], ['Harvard packet 9 final.json', 9],
    ['Round 3 Packet 7.docx', 7], ['Edinburgh Open Round 2 - Packet 9.json', 9],
  ]) assert.equal(packetNumberOf({ packetNumber: null, fileName }), n, fileName);
  // A packet with no file name (pasted) is read by its name.
  assert.equal(packetNumberOf({ packetNumber: null, fileName: null, name: 'Set packet 6' }), 6);
  assert.equal(packetNumberOf(null), null);
});

test('the warning: Round 4 with packet 5 says so and offers Change Round to 5; nothing when they agree, or either has no number', () => {
  assert.deepEqual(roundPacketWarning('4', { packetNumber: 5 }), {
    round: 4, packet: 5, text: 'Round 4, but this is packet 5. Round 4 usually reads packet 4.', change: 'Change Round to 5',
  });
  assert.equal(roundPacketWarning(' 05 ', { packetNumber: 5 }), null);
  assert.equal(roundPacketWarning('', { packetNumber: 5 }), null);
  assert.equal(roundPacketWarning('R4', { packetNumber: 5 }), null);   // Round is not a number: QBJ files the game by a number
  assert.equal(roundPacketWarning('0', { packetNumber: 5 }), null);
  assert.equal(roundPacketWarning('4', { packetNumber: null, fileName: 'Fall 2025.docx' }), null);
  assert.equal(roundPacketWarning('4', undefined), null);
});

const kept = { name: 'Packet 5', setName: null, packetNumber: null, fileName: 'Round_5.json', source: 'file', loadedAt: 1,
  tossups: [{ question: 'A question about a thing.', answer: 'thing', metadata: '' }], bonuses: [] };
const match = round => {
  let m = newMatch({ rules: testRules('ukqb'), teams: [{ name: 'Kelpie A', seats: ['a', 'b', 'c', 'd'] }, { name: 'Puffin', seats: ['e', 'f', 'g', 'h'] }],
    details: { round }, id: 'x', now: 0, packet: packetForMatch(kept) });
  for (const action of parseStep('A1 ten', m)) m = applyAction(m, action, 1);
  return m;
};

test('the Save QBJ dialog carries the warning only when Round and the packet differ', async () => {
  const { qbjWords } = await import('../docs/view-qbj.js');
  assert.deepEqual(qbjWords(match('4')).packetRound, { round: 4, packet: 5, text: 'Round 4, but this is packet 5. Round 4 usually reads packet 4.', change: 'Change Round to 5' });
  assert.equal('packetRound' in qbjWords(match('5')), false);
  assert.equal('packetRound' in qbjWords(match('')), false);
  const plain = newMatch({ rules: testRules('ukqb'), teams: [{ name: 'A', seats: ['a'] }, { name: 'B', seats: ['b'] }], details: { round: '4' }, id: 'y', now: 0 });
  assert.equal('packetRound' in qbjWords(plain), false);
});
