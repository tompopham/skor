// A buzzer session's stats, printed scoresheet and files: grid columns only for
// players who had a place, Other's pp20 blank, the move and arrival lines, the halftime row (sessions only), no QBJ file,
// and the awkward names in all 20 places through stats, sheet, CSV, file names, a Send match link, the board and Home.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, applyAction, derive } from '../docs/engine.js';
import { rulesFromPreset } from '../docs/presets.js';
import { toCSV, toScoresheetHTML, swapLines, sheetRows, fileName, resultLine } from '../docs/files.js';
import { canSaveQbj, qbjReason, QBJ_SESSION, QBJ_TRIVIA, toQbj } from '../docs/qbj.js';
import { matchLink, readLink } from '../docs/link.js';
import { parseBackup } from '../docs/storage.js';
import { boardModel } from '../docs/view-board.js';
import { recentRows } from '../docs/view-side.js';
import { sentWords } from '../docs/view-send.js';

let clock = 1_800_000_000_000;
const act = (match, ...actions) => actions.flat().reduce((m, action) => applyAction(m, action, (clock += 15000)), match);
const tossup = (team, seat, result = 'ten') => [{ type: 'buzz', team, seat, result },
  ...(result === 'neg' || result === 'wrong' ? [] : [0, 1, 2].map(index => ({ type: 'part', index, side: 'ctrl', result: 'got' }))), ...(result === 'neg' ? [{ type: 'dead' }] : [])];
const session = (pippa, nell, extra = {}) => newMatch({
  rules: rulesFromPreset('acf'), session: true, id: 'sf', now: clock, ...extra,
  teams: [{ name: 'Pippa', seats: pippa, captain: null }, { name: 'Nell', seats: nell, captain: null }],
});
const game = () => newMatch({
  rules: rulesFromPreset('acf'), id: 'gf', now: clock,
  teams: [{ name: 'Pippa', seats: ['Ann', 'Bob', 'Cy', 'Di'], captain: null }, { name: 'Nell', seats: ['Ed', 'Flo', 'Gus', 'Hal'], captain: null }],
});

// Ann and Bob v Cy; a few questions; Bob moves to Nell and Mei joins Pippa after Q3; ten questions give halftime.
function played() {
  let m = session(['Ann', 'Bob'], ['Cy']);
  m = act(m, tossup(0, 0), tossup(1, 0), tossup(0, 10));
  m = act(m, { type: 'move', team: 0, seat: 1 }, { type: 'addPlayer', team: 0, name: 'Mei' });
  for (let i = 0; i < 7; i += 1) m = act(m, i % 2 ? tossup(1, 0) : tossup(0, 1));
  return m;
}

const headRow2 = html => html.match(/<thead>[\s\S]*?<\/thead>/)[0].split('</tr>')[1];
const csvPlayers = csv => csv.split('\n\n').find(block => block.startsWith('Player,')).split('\n').slice(1);

test('a session\'s CSV and scoresheet no longer fail on Other\'s missing points per 20, and leave that cell blank', () => {
  const m = played();
  const d = derive(m);
  const csv = toCSV(m, d);
  const rows = csvPlayers(csv);
  assert.deepEqual(rows.find(r => r.startsWith('Other,Pippa,')).split(','), ['Other', 'Pippa', 'Other', '0', '1', '0', '0', '0', '10', '10', '']);
  assert.ok(rows.find(r => r.startsWith('Other,Nell,')).endsWith(',0,0,0,0,0,0,10,'), 'Nell\'s Other heard 10 and has no pp20');
  const html = toScoresheetHTML(m, d);
  assert.match(html, /<td><bdi>Other<\/bdi><\/td><td><bdi>Pippa<\/bdi><\/td>(<td class="num">[^<]*<\/td>)+<td class="num"><\/td><\/tr>/);
});

test('stats rows: named players who sat, Other last; a player who moved is on both teams with each team\'s figures', () => {
  const m = played();
  const players = derive(m).stats.players;
  assert.deepEqual(players[0].map(p => p.name), ['Ann', 'Bob', 'Mei', 'Other']);
  assert.deepEqual(players[1].map(p => p.name), ['Cy', 'Bob', 'Other']);
  const bobOn = team => players[team].find(p => p.name === 'Bob');
  assert.equal(bobOn(0).heard, 3, 'Bob heard Q1 to Q3 on Pippa');
  assert.equal(bobOn(1).heard, 7, 'and Q4 to Q10 on Nell');
  assert.equal(bobOn(0).tossupPoints + bobOn(1).tossupPoints, 0);
  const rows = csvPlayers(toCSV(m, derive(m)));
  assert.deepEqual(rows.map(r => r.split(',').slice(0, 3).join(',')),
    ['Ann,Pippa,1', 'Bob,Pippa,2', 'Mei,Pippa,Joined', 'Other,Pippa,Other', 'Cy,Nell,1', 'Bob,Nell,Joined', 'Other,Nell,Other']);
});

test('the grid has a column for each player who had a place, under their own name, and Other last', () => {
  const m = played();
  const d = derive(m);
  const html = toScoresheetHTML(m, d);
  const names = [...headRow2(html).matchAll(/<th class="seat"><bdi>([^<]*)<\/bdi><\/th>/g)].map(x => x[1]);
  assert.deepEqual(names, ['Ann', 'Bob', 'Mei', 'Other', 'Cy', 'Bob', 'Other']);
  const cols = html.match(/<th colspan="(\d+)"><bdi>(Pippa|Nell)<\/bdi>/g);
  assert.deepEqual(cols.map(c => Number(c.match(/colspan="(\d+)"/)[1])), [4 + 2 + 1, 3 + 2 + 1].map(n => n));
  // Q1 (Ann 10) is under Ann, Q3 (Other 10) under Other; Mei, who came on after Q3, has marks from Q4 only.
  const rows = [...html.matchAll(/<tr class="cycle">([\s\S]*?)<\/tr>/g)].map(x => [...x[1].matchAll(/<td class="seat">([^<]*)<\/td>/g)].map(c => c[1]));
  assert.deepEqual(rows[0], ['10', '', '', '', '', '', '']);
  assert.deepEqual(rows[2], ['', '', '', '10', '', '', '']);
  assert.deepEqual(rows[3], ['', '', '10', '', '', '', ''], 'Q4 is Mei\'s');
  assert.deepEqual(rows[4], ['', '', '', '', '10', '', ''], 'Q5 is Cy\'s');
  // The old four-seat grid is not used: a team with nobody named is just Other.
  const lone = session([], []);
  const loneHtml = toScoresheetHTML(act(lone, tossup(0, 10)), derive(act(lone, tossup(0, 10))));
  assert.deepEqual([...headRow2(loneHtml).matchAll(/<th class="seat"><bdi>([^<]*)<\/bdi><\/th>/g)].map(x => x[1]), ['Other', 'Other']);
});

test('moves and arrivals read in the same words on the sheet, the list, the CSV and the editor\'s wording', () => {
  const m = played();
  const lines = swapLines(m);
  assert.deepEqual(lines.map(l => l.text), ['Bob moved from Pippa to Nell after Q3.', 'Mei joined Pippa after Q3.']);
  assert.deepEqual(lines.map(l => l.what), ['Bob moved from Pippa to Nell', 'Mei joined Pippa']);
  assert.deepEqual(lines.map(l => l.index), [0, 1], 'the marker numbers a Delete uses');
  const d = derive(m);
  assert.deepEqual(sheetRows(m, d).rows.filter(r => r.kind === 'swap').map(r => r.text), lines.map(l => l.text));
  const html = toScoresheetHTML(m, d);
  assert.match(html, /<tr class="marker swap" data-marker="0"><td colspan="\d+"><span class="swaptext"><bdi>Bob<\/bdi> moved from <bdi>Pippa<\/bdi> to <bdi>Nell<\/bdi> after Q3\.<\/span>/);
  assert.match(html, /<bdi>Mei<\/bdi> joined <bdi>Pippa<\/bdi> after Q3\./);
  const csv = toCSV(m, d);
  assert.match(csv, /Swap,Team\nBob moved from Pippa to Nell after Q3\.,Pippa\nMei joined Pippa after Q3\.,Pippa\n/);
  // A game's lines are unchanged.
  let g = act(game(), tossup(0, 0), { type: 'sub', team: 0, seat: 1, player: null, confirmed: true });
  assert.deepEqual(swapLines(g).map(l => l.text), ['After Q1: Bob off, seat 2 empty']);
});

test('leaving, coming on for someone, and a line before Q1 each read plainly', () => {
  let m = session(['Ann', 'Bob'], ['Cy']);
  m = act(m, { type: 'addPlayer', team: 1, name: 'Di' });
  m = act(m, tossup(0, 0), { type: 'sub', team: 0, seat: 1, player: null });
  m = act(m, tossup(0, 0), { type: 'addPlayer', team: 0, name: 'Eve' });
  assert.deepEqual(swapLines(m).map(l => l.text), ['Di joined Nell before Q1.', 'Bob left Pippa after Q1.', 'Eve joined Pippa after Q2.']);
  const swapped = act(m, tossup(0, 0), { type: 'sub', team: 0, seat: 0, player: 's1' });
  assert.equal(swapLines(swapped).at(-1).text, 'Bob came on for Ann in Pippa after Q3.');
});

test('halftime: a full-width row after the halftime question in a session only', () => {
  const m = played();
  const d = derive(m);
  assert.equal(d.phase.halftimeAfterCycleId, m.cycles[9].id);
  const html = toScoresheetHTML(m, d);
  const half = html.match(/<tr class="marker halftime"><td colspan="(\d+)">([^]*?)<\/td><\/tr>/);
  assert.ok(half, 'a halftime row');
  assert.equal(half[2], 'Halftime: <bdi>Pippa</bdi> ' + d.cycles[9].running[0] + ', <bdi>Nell</bdi> ' + d.cycles[9].running[1]);
  assert.equal(html.match(/<tr class="cycle">/g).length, 10);
  const afterTen = html.indexOf('class="marker halftime"');
  assert.ok(html.lastIndexOf('<tr class="cycle">', afterTen) > html.lastIndexOf('<tr class="cycle">', html.indexOf('<td class="num">9</td>')), 'it follows Q10');
  const colspan = Number(half[1]);
  assert.equal(colspan, 2 + (4 + 2 + 1) + (3 + 2 + 1) + 2, 'it spans the whole table: Q, Bonus set, both teams\' columns, Closed at, Notes');
  assert.ok(sheetRows(m, d).rows.some(r => r.kind === 'marker' && r.text === `Halftime: Pippa ${d.cycles[9].running[0]}, Nell ${d.cycles[9].running[1]}`));
  // Halftime comes before a move that follows it.
  const later = act(m, { type: 'move', team: 1, seat: 0 });
  const rows = sheetRows(later, derive(later)).rows;
  assert.ok(rows.findIndex(r => r.text?.startsWith('Halftime')) < rows.findIndex(r => r.kind === 'swap' && /Cy moved/.test(r.text)));
  // A game's sheet gets none, even past halftime.
  let g = game();
  for (let i = 0; i < 10; i += 1) g = act(g, tossup(i % 2, 0));
  assert.notEqual(derive(g).phase.halftimeAfterCycleId, null);
  assert.ok(!toScoresheetHTML(g, derive(g)).includes('Halftime'));
  assert.ok(!sheetRows(g, derive(g)).rows.some(r => /Halftime/.test(r.text ?? '')));
});

test('no QBJ file from a session: the exact line stands in the button\'s place', () => {
  const m = played();
  assert.equal(canSaveQbj(m), false);
  assert.equal(QBJ_SESSION, 'No QBJ file from a buzzer session: QBJ allows 4 players a team.');
  assert.equal(qbjReason(m), QBJ_SESSION);
  assert.throws(() => toQbj(m), /No QBJ file from a buzzer session/);
  assert.equal(canSaveQbj(game()), true);
  assert.equal(qbjReason(game()), null);
  assert.equal(qbjReason({ ...game(), rules: rulesFromPreset('consensus') }), QBJ_TRIVIA);
});

// ---- Awkward names in all 20 places ---------------------------------------------------------------

const AWKWARD = [
  "O'Brien", 'Zoë', '🦉 Owl', 'محمد', 'a, b', '"Quote" Q', '<b>Bold</b>', '=SUM(1)', 'Ünal Çelik', '李小龍',
  'Seán Ó Cuív', '@mention', 'Ana & Bo', '-minus', '+plus', 'Łukasz', 'Ørsted', 'line\nbreak', 'Nguyễn', '🧑‍🚀 Astro',
];
const TEAMS = ["O'Brien's XI", 'Zoë/Ünï: "A, B"'];

test('awkward names in all 20 places go through stats, sheet, CSV, file names, a Send match link, the board and Home', async () => {
  const tens = AWKWARD.slice(0, 10), twenty = AWKWARD.slice(10);
  let m = newMatch({
    rules: rulesFromPreset('acf'), session: true, id: 'awk', now: clock,
    teams: [{ name: TEAMS[0], seats: tens, captain: null }, { name: TEAMS[1], seats: twenty, captain: null }],
  });
  // One question a pair of places: the right team negs and the left team gets it, so 20 places sit in 10 questions, then Other in Q11.
  const pair = (place, bonus = true) => [{ type: 'buzz', team: 1, seat: place, result: 'neg' }, { type: 'buzz', team: 0, seat: place, result: 'ten' },
    ...(bonus ? [0, 1, 2].map(index => ({ type: 'part', index, side: 'ctrl', result: 'got' })) : [])];
  for (let place = 0; place < 10; place += 1) m = act(m, pair(place));
  m = act(m, pair(10));
  const d = derive(m);
  assert.equal(d.stats.players[0].length, 11);
  assert.equal(d.stats.players[1].length, 11);
  assert.deepEqual(d.stats.players[0].slice(0, 10).map(p => p.name), tens);
  // Stats and the sheet: every name is on the page once as a column and once as a stats row, escaped and isolated.
  const html = toScoresheetHTML(m, d, { screen: true });
  const escaped = name => name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  for (const name of AWKWARD) {
    assert.equal(html.split(`<th class="seat"><bdi>${escaped(name)}</bdi></th>`).length - 1, 1, `${name} heads one column`);
    assert.ok(html.includes(`<td><bdi>${escaped(name)}</bdi></td><td><bdi>`), `${name} has a stats row`);
  }
  assert.ok(!html.includes('<b>Bold</b>'));
  assert.equal([...headRow2(html).matchAll(/<th class="seat">/g)].length, 22, '10 named and Other a side');
  assert.equal(html.match(/<tr class="cycle">/g).length, 11);
  // CSV: one line per player (the line break is inside a quoted cell), formulas guarded, commas and quotes quoted.
  const csv = toCSV(m, d);
  assert.ok(csv.includes('"a, b",'));
  assert.ok(csv.includes("'=SUM(1)"));
  assert.ok(csv.includes("'-minus") && csv.includes("'+plus") && csv.includes("'@mention"));
  assert.ok(csv.includes('"line\nbreak"'));
  assert.ok(csv.includes('"""Quote"" Q"'));
  for (const name of ['O\'Brien', 'Zoë', '🦉 Owl', 'محمد', '李小龍', 'Łukasz']) assert.ok(csv.includes(name), `${name} in the CSV`);
  assert.equal(csv.split('\n\n').find(block => block.startsWith('Player,')).split('\n').length - 1, 22 + 1, 'a row for each of the 22; the line break inside one quoted cell is one more line');
  // File names: no character a file system refuses, the same for every extension, nothing cut mid-emoji.
  for (const ext of ['csv', 'html', 'json']) {
    const name = fileName(m, ext);
    assert.ok(!/[\\/:*?"<>|]/.test(name.replace(/\.[a-z]+$/, '')), name);
    assert.ok(name.endsWith(`.${ext}`));
    assert.match(name, /^\d{4}-\d\d-\d\d O'Brien's XI v Zoë Ünï A, B\./);
  }
  // Send match: the link reads back to the very record, and the receiver's sheet and stats are the sender's.
  const link = await matchLink(m, 'https://tompopham.github.io/skor/');
  const read = await readLink(link);
  assert.ok(read.ok, read.error);
  assert.deepEqual(read.match, parseBackup(JSON.stringify(m)).match);
  assert.equal(toScoresheetHTML(read.match, derive(read.match), { screen: true }), html);
  assert.equal(toCSV(read.match, derive(read.match)), csv);
  assert.equal(read.match.session, true);
  assert.equal(sentWords(read.match).line, resultLine(m, d));
  // The board and Home: the last event names whoever sat in a place above 3, Other included, and the result line is whole.
  const board = boardModel(m);
  assert.match(board.last, /^Q11: Other, 10$/);
  assert.equal(board.teams[0].name, TEAMS[0]);
  assert.equal(boardModel(act(m, tossup(0, 9)), false).last, `Q12: ${tens[9]}, 10`);
  assert.equal(boardModel(act(m, tossup(1, 9)), true).last, `Q12: ${TEAMS[1]}, 10`);
  const recent = recentRows(m, d);
  assert.equal(recent.length, 10);
  assert.ok(recent[0].what.includes('Other neg') && recent[0].what.includes('Other 10'));
  assert.ok(recent.at(-1).what.includes(tens[1]) && recent.at(-1).what.includes(twenty[1]));
  assert.match(resultLine(m, d), /^O'Brien's XI \d+, Zoë\/Ünï: "A, B" -?\d+ \(ACF, 11 questions\)$/);
});

test('the board and Home recent list name a player in a high place, Other and a moved player without failing', () => {
  const m = played();
  const d = derive(m);
  assert.equal(boardModel(m).last, d.lastEvent);
  assert.ok(recentRows(m, d).some(r => r.what.startsWith('Other 10')));
  assert.ok(recentRows(m, d).every(r => !/seat \d/.test(r.what)), 'no "seat N" fallback: every buzz finds its player');
  assert.ok(recentRows(m, d).some(r => r.what.startsWith('Mei')));
  assert.match(sentWords(m).line, /^Pippa \d+, Nell \d+ \(ACF, 10 questions\)$/);
});

test('a session too wide for paper saves the list, the screen keeps the grid and adds the list for print, a small session and a game keep the grid', () => {
  const names = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10'];
  let wide = session(names, names.map(n => `B${n}`));
  wide = act(wide, tossup(0, 0), tossup(1, 3), tossup(0, 10));
  const d = derive(wide);
  const file = toScoresheetHTML(wide, d);
  assert.match(file, /<table class="plist">/);
  assert.doesNotMatch(file, /<table class="cycles">/);
  assert.match(file, /What happened/);
  const screen = toScoresheetHTML(wide, d, { screen: true });
  assert.match(screen, /<div class="wide noprint"><table class="cycles">/);
  assert.match(screen, /<div class="wide printonly"><table class="plist">/);
  const small = played();
  assert.match(toScoresheetHTML(small, derive(small)), /<table class="cycles">/);
  assert.doesNotMatch(toScoresheetHTML(small, derive(small), { screen: true }), /plist/);
  const g = game();
  assert.doesNotMatch(toScoresheetHTML(g, derive(g)), /plist/);
});
