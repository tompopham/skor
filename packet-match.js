// Packet mode's record (Skor 1.14.0, SPEC-partB 5.3), no screen code: the packet a match keeps, the tossup each cycle
// reads, and the two actions packet mode adds, marking a buzz's word after the result ('word') and typing a tossup number
// ('tossupNumber'). engine.js lists the actions and checks a word as a buzz is entered; this file imports engine.js for
// derive and the refusals, used only inside functions, so the two importing each other is safe in either order.
//
// The record (Claude's design, from the spec): `match.packet` is { ref: { source, name, setName, packetNumber, fileName,
// loadedAt }, tossups, bonuses }, copied in at Start; a match with no packet has no such field (every record before 1.14.0
// reads as having none). A buzz's word is `word`, the index under the site's word rule (packet.js), present only when
// marked, with `wordTossup`, the tossup it was marked on (22 Nov 2026). A cycle's typed tossup number is `tossupNumberOverride`, present only when typed. Every version of a match
// shares one packet object (applyAction copies the rest), and nothing changes a packet once it is in a match.

import { RefusedError, cycleIndex, derive } from './engine.js';
import { readPacket, readQuestion } from './packet.js';

// The formats packet mode is offered for: the quizbowl ones from 1.14.0 (Claude's choice, told to Tom on 20 Nov 2026), and
// University Challenge from 1.25.0 (Tom, 9 Dec 2026: "can i not just use the university challenge rules in the dropdown
// menu"). The 1.14.0 reason for leaving UC out was that its picture and music starters and 5-point parts "do not fit a
// quizbowl packet"; nothing in packet mode reads a part's value (a match scores at the rules' value) or a starter's type, so
// the private Series 49 packets, one bonus per starter with parts worth 5, fit as they are. The trivia formats still do not fit.
export const PACKET_FORMATS = ['ukqb', 'acf', 'naqt-college', 'naqt-hs', 'pace', 'uc'];
export const packetAllowed = rules => PACKET_FORMATS.includes(rules?.presetId) && !rules?.trivia;

// A bonus the packet marks as worth nothing (1.25.0): every part's value is 0. The packets built for University Challenge
// from the broadcast put one after a starter nobody answered on air (the bonus was never read), with a single part "(none)"
// worth 0, so that bonus n still pairs with starter n. A match scores a part at the rules' value whatever the packet lists,
// so without this a Got on it would add 5. Not a placeholder: a bonus with any part worth more than 0, a bonus the packet
// does not have, a value that is not a number, or a match with no packet.
export function placeholderBonus(match, number) {
  const bonus = matchPacket(match)?.bonuses[number - 1];
  const values = bonus?.values;
  return Array.isArray(values) && values.length > 0 && values.every(value => value === 0);
}

// The refusal for marking a part got, or typing a total above 0, on a placeholder: there is nothing to score, and the way on
// is None got or Done (or Set number, for a real bonus read in its place).
export function checkBonusRead(match, number) {
  if (!placeholderBonus(match, number)) return;
  throw new RefusedError('no-bonus-read', `no bonus was read for this starter, so nothing scores: press None got or Done`);
}

// A question's label for the pane's header (1.20.0). qbreader's MODAQ-shaped packets build it as
// `${category} - ${subcategory}` + alternate ? ` - ${alternate}` : '', where `+` comes before `?:`, so the label is always
// " - " and the alternate subcategory: " - undefined" when there is none (qbreader database/qbreader/get-packet.js, lines
// 15 and 32, read 30 Nov 2026). Only the real pieces are shown: " - Jazz" reads "Jazz", " - undefined" reads nothing. Done
// when drawn, so packets and matches saved before 1.20.0 read the same; the packet's own text is left as it came.
export const metaLabel = text => (typeof text === 'string' ? text : '')
  .split(' - ').map(piece => piece.trim()).filter(piece => piece !== '' && piece !== 'undefined' && piece !== 'null').join(' - ');

// Whether a bonus's Got and Missed go under each part in the reading pane (1.20.0, Tom's option A, 30 Nov 2026), in a window
// that matches PARTS_IN_PANE_MEDIA (index.html). Not with bounce-backs, whose four buttons a part stay in the right-hand column.
export const partsInPane = rules => rules?.bonus?.bounce == null;

// The windows whose pane shows the part rows (1.21.0): from 1200 x 640, where each part with its buttons fits the pane on its
// own for 258 of the 260 MRNA V bonuses (1.20.0 asked for all three at once, hence 900 px tall, which left out Tom's Mac at
// 100%: 1680 x 898). Narrower, the pane is too slim for the buttons; shorter, a part may not fit. index.html has the same rule.
export const PARTS_IN_PANE_MEDIA = '(min-width: 1200px) and (min-height: 640px)';

// After part `index` of a bonus is marked, the part the reader goes on to: the first later part with no mark yet, or null.
// `parts` is derive()'s open bonus parts ({ ctrl: 'got' | 'missed' | 'passed' | 'unheard' | null }).
export function nextPartToShow(parts, index) {
  if (!Array.isArray(parts)) return null;
  for (let k = index + 1; k < parts.length; k += 1) if (parts[k]?.ctrl == null) return k;
  return null;
}

// Where the pane scrolls to so that a part shows whole (1.21.0, Tom's option 2: "the pane follows you"): the new scroll
// position, or null to stay put. Positions are in the pane's content, top = 0. Just far enough that the part's foot (its
// buttons) sits `gap` px above the pane's foot; a part taller than the pane shows from its top. Never back up, never past
// the end, so a part already in sight, or one above, leaves the pane where the reader put it.
export function followScroll({ scrollTop, viewHeight, maxScroll, partTop, partBottom, gap = 8 }) {
  if (partTop >= scrollTop && partBottom + gap <= scrollTop + viewHeight) return null;
  const want = partBottom - partTop + 2 * gap > viewHeight ? partTop - gap : partBottom + gap - viewHeight;
  const target = Math.max(0, Math.min(maxScroll, want));
  return target > scrollTop ? target : null;
}

// The match's packet when it has a sound one, else null. A packet is sound when its tossups and bonuses read as a
// packet (storage.js drops a damaged one as a backup loads, so this is the screens' guard).
export function matchPacket(match) {
  const packet = match?.packet;
  if (packet === null || typeof packet !== 'object' || !Array.isArray(packet.tossups) || !Array.isArray(packet.bonuses)) return null;
  return packet;
}
export const soundPacket = packet => packet !== null && typeof packet === 'object' && packet.ref !== null && typeof packet.ref === 'object'
  && readPacket({ tossups: packet.tossups, bonuses: packet.bonuses }).ok;

// What goes into a match at Start from a packet kept on this device (storage.js loadPacket): its text, and where it came
// from as `ref`.
export const packetForMatch = kept => ({
  ref: { source: kept.source ?? null, name: kept.name, setName: kept.setName ?? null, packetNumber: kept.packetNumber ?? null, fileName: kept.fileName ?? null, loadedAt: kept.loadedAt ?? null },
  tossups: kept.tossups, bonuses: kept.bonuses,
});

// The packet's number (1.16.0, SPEC-partB 7.7): qbreader's packet number; else a number named as one in the packet file's
// name ("Packet 05", "Round_3", "R3"); else the first run of digits followed by _, a space, . or the end (section 3.6's rule,
// buzzpoints.org's). Null for none, or one outside 1 to 999 ("Fall 2025.docx" is not packet 2025). Claude's call: the named
// number first, as 3.6's rule alone reads "ACF Winter 2025 - Packet 05" as packet 2025.
export function packetNumberOf(ref) {
  if (Number.isInteger(ref?.packetNumber) && ref.packetNumber >= 1 && ref.packetNumber <= 999) return ref.packetNumber;
  const name = String(ref?.fileName ?? ref?.name ?? '').replace(/\.(json|qbj|docx|txt)$/i, '');
  // "Packet" before "Round": "Round 3 Packet 7" is packet 7 (fixed after the stage 4 review).
  const found = /(?:^|[^A-Za-z])packet\.?[\s_-]*(\d+)(?!\d)/i.exec(name) ?? /(?:^|[^A-Za-z])(?:round|rd|r)\.?[\s_-]*(\d+)(?!\d)/i.exec(name)
    ?? /(\d+)(?=[_ .]|$)/.exec(name);
  const number = found ? Number(found[1]) : NaN;
  return number >= 1 && number <= 999 ? number : null;
}

// The round-vs-packet warning (7.7): when Round is a number and the packet has one and they differ, { round, packet, text,
// change }: "Round 4, but this is packet 5. Round 4 usually reads packet 4." and "Change Round to 5". QBJ assumes the same
// pairing (Round.packets, quizbowl/schema). Null otherwise: it never blocks, and says nothing for a packet with no number.
export function roundPacketWarning(round, ref) {
  const typed = String(round ?? '').trim();
  if (!/^\d{1,3}$/.test(typed) || Number(typed) < 1) return null;
  const packet = packetNumberOf(ref);
  const n = Number(typed);
  if (packet === null || packet === n) return null;
  return { round: n, packet, text: `Round ${n}, but this is packet ${packet}. Round ${n} usually reads packet ${n}.`, change: `Change Round to ${packet}` };
}

// A word: a whole number from 0. The end-of-question slot is checked where the text is known ('word' below; the pane
// offers no other).
export const isWord = word => Number.isInteger(word) && word >= 0;
export function checkWord(match, word) {
  if (matchPacket(match) === null) throw new RefusedError('no-packet', 'a buzz word needs a packet');
  if (!isWord(word)) throw new RefusedError('bad-action', 'a buzz word is a whole number from 0');
}
export const isTossupNumber = number => Number.isInteger(number) && number >= 1 && number <= 999;

// A buzz's word counts only for the tossup it was marked on (`wordTossup`, stored with `word`): the cycle must read that
// tossup now (a throw-out, a cycle deleted or inserted earlier, or a typed number can change what it reads) and the word
// must lie within that question's end slot (`read` is one of tossupNumbers' cycles, or null/undefined for none). A word
// with no `wordTossup` (a hand-edited file) does not count. With no packet text (`end` null) only the tossup is checked.
export function wordState(buzz, read) {
  if (!isWord(buzz?.word)) return 'none';
  if (!read || buzz.wordTossup !== read.read) return 'stale';
  return read.end !== null && buzz.word > read.end ? 'stale' : 'ok';
}
export const countedWord = (buzz, read) => (wordState(buzz, read) === 'ok' ? buzz.word : null);

// The words of tossup `number` (from 1) of the match's packet, or null when the packet has no such tossup.
const questionCache = new WeakMap();
export function tossupText(match, number) {
  const packet = matchPacket(match);
  const tossup = packet?.tossups[number - 1];
  if (!tossup) return null;
  let cache = questionCache.get(packet);
  if (!cache) questionCache.set(packet, (cache = new Map()));
  if (!cache.has(number)) cache.set(number, readQuestion(tossup.question));
  return cache.get(number);
}

// The tossup each cycle reads: the lowest number not yet read, or its typed number; each tossup thrown out of a cycle is
// used up and the next lowest is read in its place (MODAQ's rule: thrown out at question 6, question 6 reads tossup 7 and
// question 7 tossup 8). `cycles[i]` is { read, thrown, end } for cycle i (`end` the read tossup's end-of-question slot, null
// when the packet has none or the match no packet), or null for a cycle derive() flags after the end; `next` is the
// tossup a new cycle would read. With no typed numbers this is the sequential rule qbj.js wrote before 1.14.0.
export function tossupNumbers(match, d = derive(match)) {
  const used = new Set();
  const lowest = () => { let n = 1; while (used.has(n)) n += 1; return n; };
  const cycles = match.cycles.map((cycle, index) => {
    if (d.cycles[index]?.flags.includes('after-end')) return null;
    const typed = isTossupNumber(cycle.tossupNumberOverride) ? cycle.tossupNumberOverride : null;
    const numbers = [typed ?? lowest()];
    used.add(numbers[0]);
    const thrown = (cycle.thrownOut ?? []).filter(t => t.part === 'tossup').length;
    for (let k = 0; k < thrown; k++) { const n = lowest(); numbers.push(n); used.add(n); }
    const read = numbers.at(-1);
    return { read, thrown: numbers.slice(0, -1), end: tossupText(match, read)?.end ?? null };
  });
  return { cycles, next: lowest() };
}

// The tossup being read now: the open cycle's, else the one the next cycle would read.
export function currentTossup(match, d = derive(match)) {
  const numbers = tossupNumbers(match, d);
  const open = d.open.cycleId == null ? -1 : match.cycles.findIndex(c => c.id === d.open.cycleId);
  return open >= 0 && numbers.cycles[open] ? numbers.cycles[open].read : numbers.next;
}

// Power or 10 from where the buzz came (1.22.0, Tom, 4 Dec 2026: "you should be unable to put this as a ten if it is in
// power"). A word up to the last one before the power mark (*) is in power, any later word or the end slot is not; this is
// the line MODAQ draws (packet.js readQuestion's powerAfter, checked against its 1,725 Deep Bench buzzes). 'power' or
// 'ten' for a word in a question with a power mark, else null: no mark, no word, or a word past the end.
export function powerSide(question, word) {
  if (!question || question.powerAfter === null || !isWord(word) || word > question.end) return null;
  return word <= question.powerAfter ? 'power' : 'ten';
}

// A correct buzz whose word says the other value is refused: a 10 in power, a power after the mark. Only under rules with
// powers, and only for tossup `read`'s own text. The Edit screen does not check this, so a ruling that differs can still
// be entered there.
export function checkPowerWord(match, result, word, read) {
  if ((result !== 'ten' && result !== 'power') || match.rules?.tossup?.power == null || read == null) return;
  const side = powerSide(tossupText(match, read), word);
  if (side === 'power' && result === 'ten') throw new RefusedError('ten-in-power', `word ${word + 1} is before the power mark (*), so a correct answer there is a power`);
  if (side === 'ten' && result === 'power') throw new RefusedError('power-after-mark', `word ${word + 1} is after the power mark (*), so a correct answer there is a 10`);
}

// ---- Actions ----------------------------------------------------------------------------------------------------------

// 'word': { cycleId, buzz, word } puts `word` on buzz `buzz` (its place in the cycle, or 'last') of that cycle, or takes
// the word off when `word` is null. An edit: it works whatever the stage of the match, as an undoable version.
export function markWord(match, { cycleId, buzz, word }, _open, _entry, _phase, _now, derived) {
  const index = cycleIndex(match, cycleId);
  const cycle = match.cycles[index];
  const at = buzz === 'last' ? cycle.buzzes.length - 1 : buzz;
  if (!Number.isInteger(at) || at < 0 || at >= cycle.buzzes.length) throw new RefusedError('bad-action', 'there is no such buzz on this question');
  const entry = cycle.buzzes[at];
  if (word === null) { delete entry.word; delete entry.wordTossup; return; }
  checkWord(match, word);
  const numbers = tossupNumbers(match, derived ?? derive(match)).cycles[index];
  if (!numbers || numbers.end === null) throw new RefusedError('no-tossup-text', 'this packet has no text for that tossup');
  if (word > numbers.end) throw new RefusedError('bad-action', `tossup ${numbers.read} has ${numbers.end} words, so a word runs from 0 to ${numbers.end}`);
  checkPowerWord(match, entry.result, word, numbers.read);
  entry.word = word;
  entry.wordTossup = numbers.read;
}

// 'tossupNumber': { number } is the tossup the open question reads, typed (1 to 999); with no question open it opens one,
// as a starter type does. engine.js lists it with the starter actions, so the cycle comes from there.
export function setTossupNumber(match, cycle, { number }) {
  if (matchPacket(match) === null) throw new RefusedError('no-packet', 'a tossup number needs a packet');
  if (!isTossupNumber(number)) throw new RefusedError('bad-action', 'a tossup number is a whole number from 1 to 999');
  cycle.tossupNumberOverride = number;
}

// The buzzes with no word on tossups the packet has text for (the scoresheet's "Buzz points not marked"); 0 with no packet.
export function unmarkedCount(match, d = derive(match)) {
  if (matchPacket(match) === null) return 0;
  const numbers = tossupNumbers(match, d).cycles;
  return match.cycles.reduce((sum, cycle, index) => (numbers[index]?.end == null ? sum
    : sum + cycle.buzzes.filter(b => wordState(b, numbers[index]) !== 'ok').length), 0);
}
