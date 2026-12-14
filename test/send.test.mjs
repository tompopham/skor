// Send match: a whole match carried in a link's # part. The link is the saved record as JSON, raw
// deflate, then base64url, after "#m1.". These tests hold the link to its promises: it reads back to the very record sent, in
// every format and for the oldest record Skor still opens; it stays short; a link cut short or damaged, or from a newer
// Skor, says what to do; and the words of the receive screen and its same-match choices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { newMatch, applyAction, derive } from '../docs/engine.js';
import { rulesFromPreset, PRESETS } from '../docs/presets.js';
import { parseBackup, mergeDecision } from '../docs/storage.js';
import { parseStep, DEFAULT_TEAMS } from './helpers.mjs';
import {
  matchLink, readLink, isMatchLink, linkBase, sentRecord, LINK_DAMAGED, LINK_NEWER,
} from '../docs/link.js';
import { sentWords, clashWords, keptCopy, keptTag } from '../docs/view-send.js';
import { toScoresheetHTML } from '../docs/files.js';
import { menuModel } from '../docs/view-menu.js';

const BASE = 'https://tompopham.github.io/skor/';
const START = Date.UTC(2026, 10, 7, 14, 0, 0);

// A match played step by step, each action 15 s after the last, as a scorer would.
function build(presetId, steps, { teams = DEFAULT_TEAMS, details = {}, id = 'sent-1' } = {}) {
  let now = START;
  let match = newMatch({ rules: rulesFromPreset(presetId), teams, details, id, now });
  for (const step of steps) {
    for (const action of typeof step === 'string' ? parseStep(step, match) : [step]) {
      now += 15000;
      match = applyAction(match, action, now);
    }
  }
  return match;
}

// What the receiver's Skor makes of the record: the same as reading the sender's backup file.
const asSaved = match => parseBackup(JSON.stringify(match)).match;

async function roundTrip(match) {
  const link = await matchLink(match, BASE);
  const read = await readLink(link);
  assert.ok(read.ok, read.error);
  assert.deepEqual(read.match, asSaved(match));
  // The scoresheet the receiver gets is the sender's, line for line (the sender's own record, not a re-read of it).
  assert.equal(toScoresheetHTML(read.match, derive(read.match)), toScoresheetHTML(match, derive(match)));
  return link;
}

// ---- The link -------------------------------------------------------------------------------------

test('a link is the live address, then #m1., then base64url with no padding', async () => {
  const link = await matchLink(build('ukqb', ['A1 ten', 'parts 1 0 1', 'dead']), BASE);
  assert.ok(link.startsWith(`${BASE}#m1.`));
  assert.match(link.slice(BASE.length + 4), /^[A-Za-z0-9_-]+$/);
  assert.ok(isMatchLink(link));
  assert.ok(!isMatchLink(`${BASE}#board`));
});

test('the link base is the page the scorer runs from, without index.html or a query', () => {
  assert.equal(linkBase({ origin: 'https://tompopham.github.io', pathname: '/skor/index.html' }), BASE);
  assert.equal(linkBase({ origin: 'https://tompopham.github.io', pathname: '/skor/' }), BASE);
  assert.equal(linkBase({ origin: 'http://10.0.0.2:8000', pathname: '/' }), 'http://10.0.0.2:8000/');
  // At the domain's root (skorquiz.com, 23/11/2026) as well as in a folder.
  assert.equal(linkBase({ origin: 'https://skorquiz.com', pathname: '/' }), 'https://skorquiz.com/');
  assert.equal(linkBase({ origin: 'https://skorquiz.com', pathname: '/index.html' }), 'https://skorquiz.com/');
});

test('a match in every format reads back exactly as it was sent', async () => {
  for (const { presetId } of PRESETS) {
    const steps = presetId === 'consensus' || presetId === 'gradwrite'
      ? ['A1 ten', 'B2 ten', 'dead', 'A3 ten']
      : ['A1 ten', 'parts 1 0 1', 'B2 neg', 'A4 ten', 'parts 0 0 0', 'dead'];
    await roundTrip(build(presetId, steps));
  }
});

test('the real 1.0.4 records read back exactly', async () => {
  const records = JSON.parse(readFileSync(new URL('./fixtures/match-1.0.4.json', import.meta.url), 'utf8'));
  assert.equal(records.length, 2);
  for (const record of records) await roundTrip(record);
});

test('a match with every version 2 field reads back exactly: clock, timeouts, swaps, protests, a thrown-out question', async () => {
  const teams = [{ ...DEFAULT_TEAMS[0], bench: ['Jones'] }, DEFAULT_TEAMS[1]];
  let match = build('ukqb', [
    { type: 'clock', run: true }, 'A1 ten', 'parts 1 1 0', { type: 'timeout', team: 1 }, 'B2 power', 'parts 0 1 0',
    { type: 'sub', team: 0, seat: 3, player: 'b0', confirmed: true }, 'A4 ten', 'parts 1 1 1', 'dead',
  ], { teams });
  match = applyAction(match, { type: 'protest', cycleId: match.cycles[1].id, protest: { team: 0, player: null, part: 'tossup', points: 10, text: 'Answer "T. S. Eliot" should be accepted.' } }, START + 900000);
  match = applyAction(match, { type: 'throwOut', cycleId: match.cycles[3].id, part: 'tossup' }, START + 960000);
  match = applyAction(match, { type: 'clock', run: false }, START + 990000);
  assert.ok(match.clock.length > 0 && match.markers.some(m => m.type === 'timeout') && match.markers.some(m => m.type === 'sub'));
  assert.ok(match.cycles[1].protests.length === 1 && match.cycles[3].thrownOut.length === 1);
  await roundTrip(match);
});

test("awkward names come through the link as they were: O'Brien, Zoë, an emoji, Arabic, a comma", async () => {
  const teams = [
    { name: "O'Brien Zoë 🦉", seats: ["O'Brien", 'Zoë', '🦉 Owl', 'a, b'], captain: null },
    { name: 'جامعة', seats: ['Chen', 'سارة', 'Wright', 'Patel'], captain: null },
  ];
  const match = build('ukqb', ['A1 ten', 'parts 1 0 1', 'B2 ten', 'parts 0 0 0'], { teams, details: { venue: 'Teviot <b>Row</b> & "Debating"' } });
  const link = await roundTrip(match);
  const read = await readLink(link);
  assert.equal(read.match.teams[0].name, "O'Brien Zoë 🦉");
  assert.equal(read.match.teams[1].seats[1], 'سارة');
  assert.equal(read.match.details.venue, 'Teviot <b>Row</b> & "Debating"');
});

test("a packet-mode match's link leaves the packet text out, and nothing else", async () => {
  const match = { ...build('ukqb', ['dead']), packet: { tossups: ['x'.repeat(5000)] } };
  const { packet, ...rest } = match;
  assert.deepEqual(sentRecord(match), rest);
  assert.ok(packet);
  const read = await readLink(await matchLink(match, BASE));
  assert.equal('packet' in read.match, false);
  assert.deepEqual(read.match, asSaved(rest));
});

test('a link that opens into far more than any match (5 million characters) is refused as damaged', async () => {
  const bomb = deflateRawSync(Buffer.alloc(6_000_000, 32)).toString('base64url');
  assert.ok(bomb.length < 10000);
  assert.deepEqual(await readLink(`${BASE}#m1.${bomb}`), { ok: false, error: LINK_DAMAGED });
});

// ---- Length -----------------------------------------------------------------------------------------
// Worked by hand. The head, "https://tompopham.github.io/skor/#m1.", is 8 + 19 + 6 + 4 = 37 characters. Base64 writes each
// 3 bytes as 4 characters, so n bytes of deflate become ceil(4n / 3) characters. What deflate keeps cannot be worked by
// hand: an early measure kept 1,658 bytes of a 10,493-character 20-starter University
// Challenge record (16%) and 1,416 bytes of a 9,865-character 20-tossup UK quizbowl one (14%). So about 37 + 2,211 = 2,248
// characters for UC and 37 + 1,888 = 1,925 for quizbowl. (A first try at one part in six, before looking, gave 2,300 and
// 2,170: right for UC, 15% long for quizbowl.) The ceiling for the 24-starter UC match is 2,500.

const ucSteps = starters => {
  const steps = [];
  const pattern = ['A1 ten', 'B2 ten', 'A3 neg|B1 ten', 'dead', 'B4 ten', 'A2 ten', 'B3 neg|A4 ten', 'A1 ten'];
  for (let i = 0; i < starters; i += 1) {
    if (i === 4 || i === 14) steps.push('type picture');
    if (i === 9 || i === 19) steps.push('type music');
    const entry = pattern[i % pattern.length].split('|');
    steps.push(...entry);
    if (entry.at(-1) !== 'dead') steps.push(['parts 1 0 1', 'parts 1 1 0', 'parts 0 0 0', 'parts 1 1 1'][i % 4]);
  }
  return [...steps, 'time', 'end'];
};
const qbSteps = tossups => {
  const steps = [];
  const pattern = ['A1 power', 'B2 ten', 'A3 neg|B1 ten', 'dead', 'B4 ten', 'A2 ten', 'B3 neg|A4 neg', 'A1 ten'];
  for (let i = 0; i < tossups; i += 1) {
    const entry = pattern[i % pattern.length].split('|');
    steps.push(...entry);
    if (entry.at(-1) !== 'dead' && !entry.at(-1).endsWith('neg')) steps.push(['parts 1 0 1', 'parts 1 1 0', 'parts 0 0 0', 'parts 1 1 1'][i % 4]);
  }
  return [...steps, 'end'];
};
const REAL_TEAMS = [
  { name: 'Edinburgh A', seats: ["Zoë O'Brien-Hargreaves", 'Kit Whisk', 'Tess Ladle', 'Nora Colander'], captain: null },
  { name: 'Imperial College London', seats: ['Bryn Sieve-Jones', 'Orla Teacup', 'Ada Saucepan', 'Sol Eggcup'], captain: null },
];
const DETAILS = { competition: 'Freshers Cup', venue: 'Teviot', round: 'Round 2', reader: 'Pia Mangle', scorer: 'Tess Ladle' };

test('a link is the 37-character head and ceil(4n / 3) characters for n bytes of deflate', async () => {
  const match = build('uc', ucSteps(20), { teams: REAL_TEAMS, details: DETAILS, id: crypto.randomUUID() });
  const link = await matchLink(match, BASE);
  const bytes = deflateRawSync(Buffer.from(JSON.stringify(match))).length;
  assert.equal(`${BASE}#m1.`.length, 37);
  assert.equal(link.length, 37 + Math.ceil((4 * bytes) / 3));
});

test('the links come to about the lengths worked by hand, and the 24-starter UC match stays under 2,500', async () => {
  const measure = async (preset, steps) => {
    const match = build(preset, steps, { teams: REAL_TEAMS, details: DETAILS, id: crypto.randomUUID() });
    return { json: JSON.stringify(match).length, link: (await matchLink(match, BASE)).length };
  };
  const uc20 = await measure('uc', ucSteps(20));
  const uc24 = await measure('uc', ucSteps(24));
  const qb20 = await measure('ukqb', qbSteps(20));
  console.log(`UC 20: JSON ${uc20.json}, link ${uc20.link}; UC 24: JSON ${uc24.json}, link ${uc24.link}; UK QB 20: JSON ${qb20.json}, link ${qb20.link}`);
  assert.ok(Math.abs(uc20.link - 2248) <= 2248 * 0.1, `UC 20-starter link ${uc20.link}, about 2,248 by hand`);
  assert.ok(Math.abs(qb20.link - 1925) <= 1925 * 0.1, `UK quizbowl 20-tossup link ${qb20.link}, about 1,925 by hand`);
  assert.ok(uc24.link < 2500, `UC 24-starter link ${uc24.link} is under 2,500`);
});

// ---- Damaged links --------------------------------------------------------------------------------

test('a link cut short by 1, 10 or 500 characters says it is cut short or damaged', async () => {
  const link = await matchLink(build('uc', ucSteps(20), { teams: REAL_TEAMS }), BASE);
  for (const cut of [1, 10, 500]) {
    assert.deepEqual(await readLink(link.slice(0, -cut)), { ok: false, error: LINK_DAMAGED }, `cut by ${cut}`);
  }
});

test('junk after #m1., base64 that is not deflate, and deflate that is not JSON all say the link is damaged', async () => {
  const notJson = deflateRawSync(Buffer.from('this is not JSON')).toString('base64url');
  for (const bad of [`${BASE}#m1.`, `${BASE}#m1.@@@@`, `${BASE}#m1.abcd!!`, `${BASE}#m1.SGVsbG8gd29ybGQ`, `${BASE}#m1.${notJson}`, `${BASE}#m0.abcd`]) {
    assert.deepEqual(await readLink(bad), { ok: false, error: LINK_DAMAGED }, bad);
  }
});

test('a link from a newer Skor (#m2., #m9.) says to reload Skor', async () => {
  for (const format of [2, 9, 12]) assert.deepEqual(await readLink(`${BASE}#m${format}.abcd`), { ok: false, error: LINK_NEWER });
});

test("valid JSON that is not a match gives the backup reader's own sentence", async () => {
  const payload = deflateRawSync(Buffer.from(JSON.stringify({ hello: 'world' }))).toString('base64url');
  assert.deepEqual(await readLink(`${BASE}#m1.${payload}`), { ok: false, error: parseBackup('{"hello":"world"}').error });
});

test('a link is found inside pasted text: the whole link, the # part alone, or a line of a message', async () => {
  const match = build('ukqb', ['A1 ten', 'parts 1 1 1']);
  const link = await matchLink(match, BASE);
  const hash = link.slice(BASE.length);
  for (const [text, found] of [[link, link], [hash, hash], [`  ${link}\n`, link], [`Our match: ${link}\nThanks`, link], [`Our match (${link}).`, `(${link}).`.slice(1, -2)], [`See ${link}.`, link]]) {
    const read = await readLink(text);
    assert.ok(read.ok, text.slice(0, 40));
    assert.deepEqual(read.match, asSaved(match));
    assert.equal(read.link, found, 'the link itself, out of the text');
  }
  assert.equal(isMatchLink('{"id":"x"}'), false);
  assert.equal(isMatchLink(`Our match: ${link}`), true);
});

// ---- What the receiver reads ----------------------------------------------------------------------

test('the receive screen names the teams left first, the score, the date, the format and how far the match got', () => {
  const live = build('ukqb', ['A1 ten', 'parts 1 0 1', 'B2 ten', 'parts 0 0 0', 'dead'], { teams: REAL_TEAMS });
  assert.deepEqual(sentWords(live), {
    line: 'Edinburgh A 30, Imperial College London 10 (UK quizbowl, 3 questions)',
    state: 'Played 07/11/2026. In progress after Q3.',
  });
  const swapped = { ...live, display: { ...live.display, leftTeam: 1 } };
  assert.ok(sentWords(swapped).line.startsWith('Imperial College London 10, Edinburgh A 30'));
  const ended = build('ukqb', ['A1 ten', 'parts 1 0 1', 'end'], { teams: REAL_TEAMS });
  assert.equal(sentWords(ended).state, 'Played 07/11/2026. Ended.');
  assert.equal(sentWords(build('ukqb', [])).state, 'Played 07/11/2026. No question played yet.');
});

test('the same-match choice follows mergeDecision: same, this copy newer, yours newer', () => {
  const at12 = build('ukqb', Array(12).fill('dead'), { id: 'shared' });
  const at18 = build('ukqb', Array(18).fill('dead'), { id: 'shared' });
  assert.equal(mergeDecision(at12, at18), 'incomingNewer');
  assert.deepEqual(clashWords('same', at12, at12), {
    title: 'You already have this match', body: 'This device has the same copy, with the same changes.',
  });
  assert.deepEqual(clashWords('incomingNewer', at12, at18), {
    title: 'This copy is newer', body: 'This copy is newer (Q18, yours stops at Q12). Replace yours?',
  });
  assert.deepEqual(clashWords('existingNewer', at18, at12), {
    title: 'Your copy is newer', body: 'Your copy is newer (Q18, this copy stops at Q12). Keep yours?',
  });
  const edited = { ...at12, rev: at12.rev + 1, changedAt: at12.changedAt + 1 };
  assert.deepEqual(clashWords('incomingNewer', at12, edited), {
    title: 'This copy is newer', body: 'This copy is newer (both stop at Q12; it was changed later). Replace yours?',
  });
});

test('a kept copy sent on keeps no mark: on the other device it is an ordinary match', async () => {
  const kept = keptCopy(build('ukqb', ['dead'], { id: 'shared' }), 'new-id', START);
  const read = await readLink(await matchLink(kept, BASE));
  assert.equal('keptCopy' in read.match, false);
  assert.equal(read.match.id, 'new-id');
});

test('a replaced copy is kept under a new id, tagged Older copy, or Newer copy when it was the newer one', () => {
  const mine = build('ukqb', ['dead', 'dead'], { id: 'shared' });
  const kept = keptCopy(mine, 'new-id', START + 5000);
  assert.equal(kept.id, 'new-id');
  assert.deepEqual(kept.keptCopy, { of: 'shared', at: START + 5000, newer: false });
  assert.deepEqual({ ...kept, id: mine.id, keptCopy: undefined }, { ...mine, keptCopy: undefined });
  assert.equal(parseBackup(JSON.stringify(kept)).ok, true);
  assert.equal(keptTag(kept), 'Older copy');
  assert.equal(keptTag(keptCopy(mine, 'other-id', START, true)), 'Newer copy');
  assert.equal(keptTag(mine), null);
});

test('More holds Send match, last in its group and the whole row, so no other button moves', () => {
  const match = build('ukqb', ['dead']);
  const { more } = menuModel(match, derive(match), { keysOn: true, namesHidden: false, updateReady: false });
  const items = more.at(-1).items;
  assert.deepEqual(items.map(item => item.value), ['rules', 'print', 'files', 'home', 'send']);
  assert.equal(items.at(-1).label, 'Send match');
  assert.equal(items.at(-1).full, true);
});
