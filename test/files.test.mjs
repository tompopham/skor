import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCSV, csvCell, toScoresheetHTML, resultLine, fileName, offerFile } from '../docs/files.js';
import { applyAction, derive } from '../docs/engine.js';
import { parseBackup } from '../docs/storage.js';
import { play } from './helpers.mjs';

// test/files.test.mjs
const csvLines = (match, d) => toCSV(match, d).trim().split('\n');

// The ordinary two teams, but with names that need quoting or escaping, and a short Glasgow.
const awkward = [
  { name: 'Edinburgh, A "First"', seats: ['Ann', 'Bo', 'Cy', 'Di'], captain: null },
  { name: 'Glasgow <b>', seats: ['Ed', 'Flo', '', ''], captain: null },
];

// A match with a cycle after the end of the match (the edit flags it 'after-end'): B leads
// when regulation ends, so the overtime starter that was played after cycle 20 should not have been.
function matchWithCycleAfterEnd() {
  const { match: before } = play('ukqb', [...Array(20).fill('dead'), 'A1 ten']);
  const parts = [{ ctrl: 'got', other: null }, { ctrl: 'missed', other: null }, { ctrl: 'missed', other: null }];
  const match = applyAction(before, { type: 'replaceCycle', cycleId: 'c5',
    cycle: { ...before.cycles[4], dead: false, buzzes: [{ team: 1, seat: 0, result: 'ten' }],
             bonus: { parts, total: null, passedRest: false } } }, 22);
  const d = derive(match);
  assert.deepEqual(d.cycles[20].flags, ['after-end']);
  return { match, d };
}

test('CSV has one row per cycle plus totals; result line', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'dead']);
  const lines = toCSV(match, d).trim().split('\n');
  assert.match(lines[0], /^Question,/); assert.match(lines[1], /^1,/); assert.match(lines[2], /^2,/);
  assert.equal(resultLine(match, d), 'Team A 40, Team B 0 (UK quizbowl, 2 questions)');
});
test('scoresheet HTML is a full page with print styles', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all']);
  const html = toScoresheetHTML(match, d);
  assert.match(html, /^<!doctype html>/i); assert.match(html, /@page\s*{[^}]*297mm 210mm/);
});

test('CSV: the columns, one row per cycle, and the cells for what happened', () => {
  const { match, d } = play('ukqb', ['A1 power', 'parts 1 0 1', 'B2 neg', 'A3 ten', 'all', 'dead']);
  const lines = csvLines(match, d);
  assert.equal(lines[0],
    'Question,Type,Team A buzzes,Team B buzzes,Bonus,Team A points,Team B points,Team A total,Team B total,Closed at');
  assert.equal(lines[1], '1,Normal,A1 power,,"#1: got, missed, got",35,0,35,0,0:00');
  assert.equal(lines[2], '2,Normal,A3 10,B2 neg,"#2: got, got, got",40,-5,75,-5,0:00');
  assert.equal(lines[3], '3,Normal,,,dead,0,0,75,-5,0:00');
  assert.equal(lines[4], '');
});
test('CSV: names with commas and quotes are quoted as RFC 4180 says, and the headers use the team names', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'B1 neg', 'A2 ten', 'all', 'dead'], { teams: awkward });
  const lines = csvLines(match, d);
  assert.equal(lines[0], 'Question,Type,"Edinburgh, A ""First"" buzzes",Glasgow <b> buzzes,Bonus,'
    + '"Edinburgh, A ""First"" points",Glasgow <b> points,"Edinburgh, A ""First"" total",Glasgow <b> total,Closed at');
  assert.match(lines.join('\n'), /^Ann,"Edinburgh, A ""First""",1,/m);
});
test('CSV: a blank line, then a row per named player and per team, with "–" where nothing divides', () => {
  const teams = [{ name: 'Team A', seats: ['A1', 'A2', 'A3', ''], captain: null },
    { name: 'Team B', seats: ['B1', 'B2', 'B3', 'B4'], captain: null }];
  const { match, d } = play('ukqb', ['A1 power', 'all', 'B2 neg', 'A3 ten', 'parts 1 1 0'], { teams });
  const lines = csvLines(match, d);
  const at = lines.indexOf('Player,Team,Seat,Powers,Tens,Negs,Wrongs,Interrupts without penalty,Tossup points,'
    + 'Starters heard,Points per 20 starters heard');
  assert.equal(at, 4);   // the header, two cycles, then the blank line before it
  assert.equal(lines[at - 1], '');
  // Three named seats on A and four on B: seven players, and the empty seat has no row.
  assert.equal(lines[at + 1], 'A1,Team A,1,1,0,0,0,0,15,2,150.00');
  assert.equal(lines[at + 2], 'A2,Team A,2,0,0,0,0,0,0,2,0.00');
  assert.equal(lines[at + 3], 'A3,Team A,3,0,1,0,0,0,10,2,100.00');
  assert.equal(lines[at + 4], 'B1,Team B,1,0,0,0,0,0,0,2,0.00');
  assert.equal(lines[at + 5], 'B2,Team B,2,0,0,1,0,0,-5,2,-50.00');
  assert.equal(lines[at + 7], 'B4,Team B,4,0,0,0,0,0,0,2,0.00');
  assert.equal(lines[at + 8], '');
  assert.equal(lines[at + 9], 'Team,Score,Tossup points,Own bonus points,Bonuses heard,Points per bonus,Bonus conversion,'
    + 'Bounce-back points,Bounce-back parts heard,Bounce-back parts got,Bounce-back conversion,Sweep rewards,Powers,Negs,Powers per neg');
  assert.equal(lines[at + 10], 'Team A,75,25,50,2,25.00,83.3%,0,0,0,–,0,1,0,–');
  assert.equal(lines[at + 11], 'Team B,-5,-5,0,0,–,–,0,0,0,–,0,0,1,0.00');
  assert.equal(lines.length, at + 12);
});
test('CSV: before anything is heard, a player has "–" and every section is still there', () => {
  const { match, d } = play('ukqb', []);
  const lines = csvLines(match, d);
  assert.equal(lines.length, 15);   // header, blank, player header, 8 players, blank, team header, 2 teams
  assert.match(lines.join('\n'), /^A1,Team A,1,0,0,0,0,0,0,0,–$/m);
  assert.match(lines.join('\n'), /^Team A,0,0,0,0,–,–,0,0,0,–,0,0,0,–$/m);
});
test('CSV: bonus conversion is a percentage to one decimal', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'parts 1 0 0']);
  assert.match(toCSV(match, d), /^Team A,20,10,10,1,10\.00,33\.3%,/m);
});
test('CSV: Type is the format label under trivia rules, Picture or Music under starter types', () => {
  const trivia = play('consensus', ['format jackpot', 'A1 ten', 'format streak', 'streak A1 4', 'streak B1 2 wrong', 'dead']);
  const lines = csvLines(trivia.match, trivia.d);
  assert.equal(lines[1], '1,Jackpot,A1 jackpot clue 1 (40),,,40,0,40,0,0:00');
  assert.equal(lines[2], '2,Streak,A1 streak 4 (20),"B1 streak 2, wrong",,20,0,60,0,0:00');
  assert.equal(lines[3], '3,Normal,,,dead,0,0,60,0,0:00');
  const uc = play('uc', ['type music', 'A1 ten', 'all', 'type picture', 'dead']);
  const rows = csvLines(uc.match, uc.d);
  assert.match(rows[1], /^1,Music,/); assert.match(rows[2], /^2,Picture,/);
});
test('CSV: a lost turn, a typed total, a bounce-back and a held UC bonus show in the cells', () => {
  const lost = play('ukqb', ['lost A', 'B1 ten', 'total 20']);
  assert.equal(csvLines(lost.match, lost.d)[1], '1,Normal,lost turn,B1 10,#1: total 20,0,30,0,30,0:00');
  const bounce = play('qll', ['A1 ten', 'parts 1 0 1', 'other 1']);
  assert.match(csvLines(bounce.match, bounce.d)[1], /^1,Normal,A1 10,,"#1: got, missed \(bounce got\), got",/);
  const held = play('uc', ['type picture', 'dead', 'A1 ten', 'all']);
  assert.equal(csvLines(held.match, held.d)[2], '2,Normal,A1 10,,"#1 (held picture): got, got, got",25,0,25,0,0:00');
});
test('CSV: a cycle after the end of the match is listed and marked, and left out of the points and totals', () => {
  const { match, d } = matchWithCycleAfterEnd();
  const lines = csvLines(match, d);
  assert.equal(lines[5], '5,Normal,,B1 10,"#1: got, missed, missed",0,20,0,20,0:00');
  assert.equal(lines[21],
    '21,"Normal (after the end of the match, not counted)",A1 10,,,,,0,20,0:00');   // an overtime starter, so no bonus
  assert.match(toCSV(match, d), /^Team A,0,0,0,0,–,–,/m);
  assert.match(toCSV(match, d), /^A1,Team A,1,0,0,0,0,0,0,20,0\.00$/m);   // 20 heard, not 21
});
test('CSV: an overtime cycle is marked', () => {
  const { match, d } = play('ukqb', [...Array(20).fill('dead'), 'A1 ten']);
  assert.equal(csvLines(match, d)[21], '21,Normal (overtime),A1 10,,,10,0,10,0,0:00');
});

// A small RFC 4180 reader, so a test can ask what each cell says rather than how it is quoted.
function parseCSV(text) {
  const rows = [[]];
  let cellText = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cellText += ch;
      else if (text[i + 1] === '"') { cellText += '"'; i++; } else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { rows.at(-1).push(cellText); cellText = ''; }
    else if (ch === '\n') { rows.at(-1).push(cellText); cellText = ''; rows.push([]); }
    else cellText += ch;
  }
  return rows.filter(row => row.length > 0);
}

// Names a spreadsheet would run as a formula. Team and player names are trimmed before they reach the
// CSV, so a leading tab or carriage return is gone by then and what it hid (here an @ or an =) shows.
const trapTeams = [
  { name: '=HYPERLINK("http://x","y")', seats: ['+1', '-Smith', '@me', '\t=Tabbed'], captain: null },
  { name: '\r@Returned', seats: ['-Jones', 'Plain', '', ''], captain: null },
];
const trapSteps = ['A1 ten', 'all', 'B1 neg', 'A2 ten', 'all', 'A3 ten', 'all', 'A4 ten', 'all', 'dead'];

test('CSV: names that start like a formula get a leading apostrophe, then the usual quoting', () => {
  const { match, d } = play('ukqb', trapSteps, { teams: trapTeams });
  const csv = toCSV(match, d);
  // eslint-disable-next-line no-irregular-whitespace
  const rows = parseCSV(csv.replace(/^﻿/, ''));
  // Headers carry the team names; the first has a comma and quotes as well, so it is quoted too.
  // eslint-disable-next-line no-irregular-whitespace
  assert.match(csv, /^﻿Question,Type,"'=HYPERLINK\(""http:\/\/x"",""y""\) buzzes",'@Returned buzzes,Bonus,/);
  assert.deepEqual(rows[0].slice(2, 4), ['\'=HYPERLINK("http://x","y") buzzes', "'@Returned buzzes"]);
  // Player names inside a buzzes cell: "+1", "-Smith", "@me", and "\t=Tabbed" once trimmed.
  assert.deepEqual(rows.slice(1, 5).map(row => row[2]), ["'+1 10", "'-Smith 10", "'@me 10", "'=Tabbed 10"]);
  assert.equal(rows[2][3], "'-Jones neg");
  // The player rows and team rows lead with the names.
  const player = rows.find(row => row[0] === "'+1" && row.length > 3);
  assert.equal(player[1], '\'=HYPERLINK("http://x","y")');
  assert.ok(rows.some(row => row[0] === "'-Jones" && row[1] === "'@Returned"));
  assert.ok(rows.some(row => row[0] === '\'=HYPERLINK("http://x","y")' && row.length === 15));   // a team row
  assert.ok(rows.some(row => row[0] === "'@Returned" && row.length === 15));
  assert.match(csv, /^"'=HYPERLINK\(""http:\/\/x"",""y""\)",\d/m);
  // Nothing the code did not write itself is left starting with a formula character.
  const figure = /^[-+]?\d+(\.\d+)?%?$/;
  for (const row of rows) {
    for (const text of row) assert.ok(!/^[=+\-@\t\r]/.test(text) || figure.test(text), `unguarded cell: ${JSON.stringify(text)}`);
  }
});
test('CSV: a cell of text starting with =, +, -, @, a tab or a carriage return is guarded; figures and ordinary text are not', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('+1'), "'+1");
  assert.equal(csvCell('-Smith'), "'-Smith");
  assert.equal(csvCell('@me'), "'@me");
  assert.equal(csvCell('\tcolumn'), "'\tcolumn");
  assert.equal(csvCell('\rcolumn'), '"\'\rcolumn"');   // the carriage return also makes it need quotes
  assert.equal(csvCell('=HYPERLINK("http://x","y")'), '"\'=HYPERLINK(""http://x"",""y"")"');
  assert.equal(csvCell('-1, 2'), '"\'-1, 2"');
  assert.equal(csvCell('-5', { figure: false }), "'-5");   // as text it is guarded, whatever it looks like
  // Only the start of a cell matters.
  for (const safe of ['Smith', 'a-b+c=d@e', ' -spaced', '', '–', "'already"]) assert.equal(csvCell(safe), safe);
  assert.equal(csvCell(null), ''); assert.equal(csvCell(undefined), '');
});
test('CSV: points and other figures the code writes keep their sign and get no apostrophe', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'B1 neg', 'A2 ten', 'all'], { teams: trapTeams });
  assert.equal(csvCell(-5), '-5');
  assert.equal(csvCell('-50.00', { figure: true }), '-50.00');   // a worked-out figure that is held as text
  const csv = toCSV(match, d);
  const rows = parseCSV(csv);
  assert.equal(rows[2][6], '-5');   // Team B's points for the neg
  assert.equal(rows[2][8], '-5');   // and its running total
  assert.ok(rows.some(row => row[0] === "'-Jones" && row.at(-3) === '-5' && row.at(-1) === '-50.00'));   // Tossup points, points per 20
  assert.ok(rows.some(row => row[0] === "'@Returned" && row[1] === '-5'));   // its score
  assert.doesNotMatch(csv, /'-\d/);
});

test('CSV: begins with one UTF-8 byte-order mark, so older Excel reads accents and the en dash', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'dead'], { teams: [
    { name: 'Édimbourg – A', seats: ['Zoë', 'Bo', 'Cy', 'Di'], captain: null },
    { name: 'Glasgow', seats: ['Ed', 'Flo', '', ''], captain: null }] });
  const csv = toCSV(match, d);
  assert.equal(csv[0], '﻿');
  assert.equal(csv.split('﻿').length - 1, 1);
  assert.ok(csv.startsWith('﻿Question,Type,'));
  assert.match(csv, /Édimbourg – A buzzes/); assert.match(csv, /^Zoë,/m); assert.match(csv, /,–,/);
  // Offered as a file, those first three bytes are the mark.
  assert.deepEqual([...new TextEncoder().encode(csv).slice(0, 3)], [0xEF, 0xBB, 0xBF]);
  // Still one mark with an empty match, and with names that need quoting.
  const empty = play('ukqb', []);
  assert.equal(toCSV(empty.match, empty.d).split('﻿').length - 1, 1);
});

test('resultLine: names the preset, counts questions without those after the end, marks ET', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'B1 ten', 'all']);
  assert.equal(resultLine(match, d), 'Team A 40, Team B 40 (UK quizbowl, 2 questions)');
  const none = play('acf', []);
  assert.equal(resultLine(none.match, none.d), 'Team A 0, Team B 0 (ACF, 0 questions)');
  const one = play('naqt-college', ['A1 ten']);
  assert.equal(resultLine(one.match, one.d), 'Team A 10, Team B 0 (NAQT college, 1 question)');
  const et = play('buzzerquiz', ['time', 'A1 ten', 'dead', 'dead']);
  assert.equal(et.d.phase.et, true);
  assert.equal(resultLine(et.match, et.d), 'Team A 10, Team B 0 (ET) (BuzzerQuiz, 3 questions)');
  const plain = play('naqt-college', ['time', 'A1 ten', 'dead', 'dead']);
  assert.doesNotMatch(resultLine(plain.match, plain.d), /ET/);
  const named = play('ukqb', ['A1 ten'], { teams: awkward });
  assert.equal(resultLine(named.match, named.d), 'Edinburgh, A "First" 10, Glasgow <b> 0 (UK quizbowl, 1 question)');
  const late = matchWithCycleAfterEnd();
  assert.equal(resultLine(late.match, late.d), 'Team A 0, Team B 20 (UK quizbowl, 20 questions)');
});

test('fileName: date, both team names and the extension; awkward characters are taken out', () => {
  const { match } = play('ukqb', []);
  const on = (a, b) => ({ ...match, createdAt: new Date(2026, 9, 10, 15, 30).getTime(),
    teams: [{ ...match.teams[0], name: a }, { ...match.teams[1], name: b }] });
  assert.equal(fileName(on('Edinburgh A', 'Glasgow'), 'csv'), '2026-10-10 Edinburgh A v Glasgow.csv');
  assert.equal(fileName(on('Edinburgh A', 'Glasgow'), '.json'), '2026-10-10 Edinburgh A v Glasgow.json');
  assert.equal(fileName(on('St Andrews / "B"', 'Cardiff: C?'), 'html'), '2026-10-10 St Andrews B v Cardiff C.html');
  assert.equal(fileName(on('', '  '), 'csv'), '2026-10-10 Team A v Team B.csv');
  assert.ok(fileName(on('x'.repeat(200), 'y'), 'csv').length < 120);
  assert.equal(fileName({ ...on('A', 'B'), createdAt: undefined }, 'csv'), 'A v B.csv');
  const january = { ...on('A', 'B'), createdAt: new Date(2026, 0, 5, 23, 59).getTime() };
  assert.equal(fileName(january, 'csv'), '2026-01-05 A v B.csv');   // the date is the local day, padded
});

test('scoresheet: names are escaped, a dead starter keeps its row, and each player has a cell', () => {
  const { match, d } = play('ukqb', ['A1 power', 'parts 1 0 1', 'B2 neg', 'A3 ten', 'all', 'dead'], { teams: awkward });
  const html = toScoresheetHTML(match, d);
  assert.doesNotMatch(html, /<b>/); assert.match(html, /Glasgow &lt;b&gt;/); assert.match(html, /Edinburgh, A &quot;First&quot;/);
  assert.match(html, /<title>[^<]*Edinburgh, A &quot;First&quot; v Glasgow &lt;b&gt;/);
  assert.match(html, /break-inside:\s*avoid/);
  assert.equal((html.match(/<tr class="cycle/g) ?? []).length, 3);
  assert.match(html, />P 15</); assert.match(html, />N -5</); assert.match(html, />10</); assert.match(html, />Dead</);
  assert.doesNotMatch(html, /<script|https?:\/\//i);
  assert.match(html, /<h1><bdi>Edinburgh, A &quot;First&quot;<\/bdi> 75, <bdi>Glasgow &lt;b&gt;<\/bdi> -5 \(UK quizbowl, 3 questions\)<\/h1>/);
  assert.match(html, />Ann</); assert.match(html, />Flo</);
});
test('scoresheet: only the columns the rules use, and "–" where nothing divides', () => {
  const plain = play('ukqb', ['A1 ten', 'all']);
  const html = toScoresheetHTML(plain.match, plain.d);
  assert.doesNotMatch(html, /Bounce/); assert.doesNotMatch(html, /Reward/); assert.doesNotMatch(html, /Sweep/);
  assert.match(html, /Points per 20/); assert.match(html, /<td class="num">–<\/td>/);
  const bounce = play('qll', ['A1 ten', 'parts 1 0 1', 'other 1']);
  assert.match(toScoresheetHTML(bounce.match, bounce.d), /Bounce/);
  const sweep = play('sc', ['A1 ten', 'all']);
  assert.match(toScoresheetHTML(sweep.match, sweep.d), /Reward/);
  const noPowers = play('acf', ['A1 ten']);
  assert.doesNotMatch(toScoresheetHTML(noPowers.match, noPowers.d), />Powers</);
  assert.match(toScoresheetHTML(plain.match, plain.d), />Powers</);
});
test('scoresheet: bonus sets, with the held UC bonus named, and the starter type under UC', () => {
  const { match, d } = play('uc', ['type picture', 'dead', 'A1 ten', 'all']);
  const html = toScoresheetHTML(match, d);
  assert.match(html, /#1 \(held picture\): got, got, got/); assert.match(html, />Picture</);
  const plain = play('ukqb', ['A1 ten', 'all']);
  assert.doesNotMatch(toScoresheetHTML(plain.match, plain.d), />Normal</);   // no Type column without starter types
});
test('scoresheet under trivia rules: a format label on each row and a quarter row after each quarter marker', () => {
  const { match, d } = play('consensus',
    ['format jackpot', 'A1 ten', 'B1 ten', 'quarter', 'format streak', 'streak B1 3', 'streak A1 2', 'quarter']);
  const html = toScoresheetHTML(match, d);
  assert.match(html, />Jackpot</); assert.match(html, />Streak</); assert.match(html, />Normal</);
  const quarters = [...html.matchAll(/End of quarter (\d+): (-?\d+) to (-?\d+)/g)].map(m => m.slice(1, 4).join(' '));
  assert.deepEqual(quarters, ['1 40 10', '2 50 25']);
  assert.deepEqual([...html.matchAll(/<tr class="(cycle|marker)/g)].map(m => m[1]), ['cycle', 'cycle', 'marker', 'cycle', 'marker']);
  assert.match(html, />S 3 \(15\)</); assert.match(html, />40 \(clue 1\)</);
  const plain = play('ukqb', ['A1 ten']);
  assert.doesNotMatch(toScoresheetHTML(plain.match, plain.d), /End of quarter/);
});
test('scoresheet: a cycle after the end is listed and marked, and left out of the totals', () => {
  const { match, d } = matchWithCycleAfterEnd();
  const html = toScoresheetHTML(match, d);
  assert.equal((html.match(/<tr class="cycle after-end/g) ?? []).length, 1);
  assert.match(html, /After the end of the match, not counted/);
  assert.match(html, /<h1><bdi>Team A<\/bdi> 0, <bdi>Team B<\/bdi> 20 \(UK quizbowl, 20 questions\)<\/h1>/);
});

// A stand-in for the browser, so the two ways of offering a file can be followed under Node.
// `canShare: null` is a browser with no sharing at all.
const fakeBrowser = ({ canShare = false, shareError } = {}) => {
  const log = { clicks: [], revoked: [] };
  const navigator = canShare === null ? {} : {
    canShare: data => canShare && Array.isArray(data.files) && data.files.length === 1,
    share: async data => { if (shareError) throw shareError; log.shared = data; },
  };
  const document = {
    createElement: () => { const a = { click() { log.clicks.push({ href: a.href, download: a.download }); }, remove() {} }; return a; },
    body: { append() {} },
  };
  const URL = { createObjectURL: blob => { log.blob = blob; return 'blob:fake'; }, revokeObjectURL: url => log.revoked.push(url) };
  return { env: { navigator, document, URL, File, Blob, setTimeout: run => run() }, log };
};
const csvFile = { name: '2026-10-10 A v B.csv', type: 'text/csv', text: 'a,b\n1,2\n' };

test('offerFile: safe under Node, where there is no page to offer a file from', async () => {
  const result = await offerFile(csvFile);
  assert.equal(result.ok, false); assert.equal(typeof result.error, 'string');
});
test('offerFile: uses the share sheet when the browser can share a file', async () => {
  const { env, log } = fakeBrowser({ canShare: true });
  assert.deepEqual(await offerFile(csvFile, env), { ok: true, method: 'share' });
  assert.equal(log.shared.files[0].name, csvFile.name); assert.equal(log.shared.files[0].type, 'text/csv');
  assert.equal(await log.shared.files[0].text(), csvFile.text); assert.equal(log.clicks.length, 0);
});
test('offerFile: otherwise clicks a download link on a Blob URL, then lets the URL go', async () => {
  for (const options of [{ canShare: false }, { canShare: null }]) {
    const { env, log } = fakeBrowser(options);
    assert.deepEqual(await offerFile(csvFile, env), { ok: true, method: 'download' });
    assert.deepEqual(log.clicks, [{ href: 'blob:fake', download: csvFile.name }]);
    assert.equal(log.blob.type, 'text/csv'); assert.deepEqual(log.revoked, ['blob:fake']);
  }
});
test('offerFile: a cancelled share sheet is not an error and does not fall back to a download; any other failure does', async () => {
  const cancelled = fakeBrowser({ canShare: true, shareError: new DOMException('closed', 'AbortError') });
  assert.deepEqual(await offerFile(csvFile, cancelled.env), { ok: false, method: 'share', cancelled: true });
  assert.equal(cancelled.log.clicks.length, 0);
  const refused = fakeBrowser({ canShare: true, shareError: new DOMException('no gesture', 'NotAllowedError') });
  assert.deepEqual(await offerFile(csvFile, refused.env), { ok: true, method: 'download' });
  assert.equal(refused.log.clicks.length, 1);
});

// ---- Unusual names: apostrophes, accents, an emoji, right-to-left scripts, commas and
// double quotes must come out of the CSV, the scoresheet and the file name as the same names. -------

const UNUSUAL_NAMES = ["O'Brien", 'Zoë', 'José', 'Sam 🎉', 'سارة', 'דוד', 'Smith, J.', '"Ace" Jones'];
const unusualTeams = [
  { name: 'Zoë, José & "Ace"', seats: ["O'Brien", 'Sam 🎉', 'سارة', 'Smith, J.'], captain: null },
  { name: '"Ace" Jones', seats: ['דוד', 'José', 'Zoë', ''], captain: null },
];

const unescapeHTML = html => html.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');

test('CSV: unusual names come back from a spreadsheet reader as the same names, in the same columns', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'B1 neg', 'A2 ten', 'all', 'B3 power', 'parts 1 0 1', 'dead'], { teams: unusualTeams });
  const csv = toCSV(match, d);
  assert.equal(csv[0], '﻿');
  const rows = parseCSV(csv.slice(1));
  const blank = rows.map((row, i) => (row.length === 1 && row[0] === '' ? i : -1)).filter(i => i >= 0);
  assert.equal(blank.length, 2);
  const [cycleHead, ...cycles] = rows.slice(0, blank[0]);
  assert.equal(cycleHead.length, 10);
  assert.ok(cycles.length >= 3 && cycles.every(row => row.length === 10), 'a comma or quote in a name must not shift a column');
  assert.deepEqual(cycleHead.slice(2, 4), [`${unusualTeams[0].name} buzzes`, `${unusualTeams[1].name} buzzes`]);
  assert.equal(cycles[0][2], "O'Brien 10");
  assert.equal(cycles[1][2], 'Sam 🎉 10');
  assert.equal(cycles[1][3], 'דוד neg');
  assert.equal(cycles[2][3], 'Zoë power');
  const players = rows.slice(blank[0] + 2, blank[1]);
  assert.ok(players.every(row => row.length === 11), 'every player row has all its columns');
  assert.deepEqual(players.map(row => [row[0], row[1], row[2]]),
    [...unusualTeams[0].seats.map((name, seat) => [name, unusualTeams[0].name, String(seat + 1)]),
      ...unusualTeams[1].seats.slice(0, 3).map((name, seat) => [name, unusualTeams[1].name, String(seat + 1)])]);
  const teams = rows.slice(blank[1] + 2).filter(row => row.length > 1);
  assert.ok(teams.every(row => row.length === 15));
  assert.deepEqual(teams.map(row => row[0]), unusualTeams.map(team => team.name));
});

test('scoresheet: unusual names are escaped as text and come back from the page unchanged', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'B1 neg', 'A2 ten', 'all', 'B3 power', 'parts 1 0 1', 'dead'], { teams: unusualTeams });
  const html = toScoresheetHTML(match, d);
  for (const name of [...UNUSUAL_NAMES, unusualTeams[0].name]) assert.ok(unescapeHTML(html).includes(name), `${name} is on the page`);
  assert.ok(html.includes("O&#39;Brien") && html.includes('&quot;Ace&quot; Jones'));
  assert.ok(!html.includes('"Ace" Jones') && !html.includes("O'Brien") && !html.includes('Zoë, José & "Ace"'), 'raw quotes, apostrophes and ampersands are escaped');
  assert.doesNotMatch(html, /<script|<img|onerror/i);
  assert.ok(html.includes('Sam 🎉') && html.includes('سارة') && html.includes('דוד'), 'emoji and right-to-left names are kept as they are');
  assert.match(html, /<title>[^<]*Zoë, José &amp; &quot;Ace&quot; v &quot;Ace&quot; Jones scoresheet<\/title>/);
});

test('scoresheet: a right-to-left name is isolated, so the score beside it does not move into the name', () => {
  const rtl = [{ name: 'سارة', seats: ['דוד', 'B', 'C', 'D'], captain: null }, { name: 'Glasgow', seats: ['E', 'F', 'G', 'H'], captain: null }];
  const { match, d } = play('ukqb', ['A1 ten'], { teams: rtl });
  const html = toScoresheetHTML(match, d);
  assert.match(html, /<h1><bdi>سارة<\/bdi> 10, <bdi>Glasgow<\/bdi> 0 \(UK quizbowl, 1 question\)<\/h1>/);
  assert.match(html, /<th colspan="\d+"><bdi>سارة<\/bdi><\/th>/);
  assert.match(html, /<th class="seat"><bdi>דוד<\/bdi><\/th>/);
});

test('fileName: unusual names give a safe file name that is still well-formed text', () => {
  const { match } = play('ukqb', []);
  const on = (a, b) => ({ ...match, createdAt: new Date(2026, 9, 10, 15, 30).getTime(),
    teams: [{ ...match.teams[0], name: a }, { ...match.teams[1], name: b }] });
  for (const name of [...UNUSUAL_NAMES, unusualTeams[0].name]) {
    const file = fileName(on(name, 'Glasgow'), 'csv');
    // eslint-disable-next-line no-control-regex
    assert.match(file, /^[^\\/:*?"<>|\u0000-\u001f]+\.csv$/u, `${name} -> ${file}`);
    assert.ok(file.isWellFormed(), `${file} has no half of an emoji`);
    assert.ok(!file.startsWith(' ') && !file.includes('  '));
  }
  assert.equal(fileName(on('Smith, J.', '"Ace" Jones'), 'csv'), '2026-10-10 Smith, J v Ace Jones.csv');
  assert.equal(fileName(on("O'Brien", 'José'), 'json'), "2026-10-10 O'Brien v José.json");
  assert.equal(fileName(on('سارة', 'דוד'), 'html'), '2026-10-10 سارة v דוד.html');
  // The name is cut to 40 letters; an emoji on the cut is dropped whole, not split into half of its two code units.
  const cut = fileName(on(`${'x'.repeat(39)}🎉🎉`, 'y'), 'csv');
  assert.ok(cut.isWellFormed(), 'a cut through an emoji leaves no half of it');
  assert.ok(Array.from(cut).length < 70);
});

test('backup: unusual names survive the save and the read-back unchanged', () => {
  const { match } = play('ukqb', ['A1 ten', 'all'], { teams: unusualTeams });
  const back = parseBackup(JSON.stringify(match, null, 2));
  assert.equal(back.ok, true);
  assert.deepEqual(back.match.teams, match.teams);
});

// ---- Version 2, 2.4: files ----
test('a match with no start date has no 1970 date', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all'], { teams: [{ name: 'Edinburgh A', seats: ['Ann', '', '', ''], captain: null }, { name: 'Glasgow', seats: ['Ed', '', '', ''], captain: null }] });
  const undated = { ...match, createdAt: null };
  for (const ext of ['csv', 'html', 'json']) {
    assert.doesNotMatch(fileName(undated, ext), /1970/); assert.match(fileName(undated, ext), /^Edinburgh A v Glasgow\./);
  }
  assert.doesNotMatch(toScoresheetHTML(undated, d), /1970|Date:/);
  // A real start date still gives the date, in the file name and on the sheet.
  const dated = { ...match, createdAt: new Date(2026, 9, 10, 15, 30).getTime() };
  assert.equal(fileName(dated, 'csv'), '2026-10-10 Edinburgh A v Glasgow.csv');
  assert.match(toScoresheetHTML(dated, d), /Date: 10\/10\/2026/);
});
test('files list the left team first', () => {
  const teams = [{ name: 'Alpha', seats: ['Ann', 'Bo', '', ''], captain: null }, { name: 'Beta', seats: ['Cy', 'Di', '', ''], captain: null }];
  const { match: played } = play('ukqb', ['A1 ten', 'all', 'B1 ten', 'none'], { teams });
  const match = { ...played, createdAt: new Date(2026, 9, 10, 15, 30).getTime(), display: { ...played.display, leftTeam: 1 } };
  const d = derive(match);
  assert.deepEqual(d.scores, [40, 10]);                                   // the record is not reordered
  assert.equal(fileName(match, 'csv'), '2026-10-10 Beta v Alpha.csv');
  assert.equal(resultLine(match, d), 'Beta 10, Alpha 40 (UK quizbowl, 2 questions)');
  const lines = csvLines(match, d);
  assert.equal(lines[0], 'Question,Type,Beta buzzes,Alpha buzzes,Bonus,Beta points,Alpha points,Beta total,Alpha total,Closed at');
  assert.equal(lines[1], '1,Normal,,Ann 10,"#1: got, got, got",0,40,0,40,0:00');
  assert.equal(lines[2], '2,Normal,Cy 10,,"#2: missed, missed, missed",10,0,10,40,0:00');
  const team = lines.findIndex(line => line.startsWith('Team,Score'));
  assert.deepEqual(lines.slice(team + 1).map(line => line.split(',')[0]), ['Beta', 'Alpha']);
  assert.deepEqual(lines.slice(lines.findIndex(line => line.startsWith('Player,')) + 1, team - 1).map(line => line.split(',')[0]), ['Cy', 'Di', 'Ann', 'Bo']);
  const html = toScoresheetHTML(match, d);
  assert.match(html, /<h1><bdi>Beta<\/bdi> 10, <bdi>Alpha<\/bdi> 40/);
  assert.match(html, /<title>Beta v Alpha scoresheet/);
  const teamTable = html.slice(html.indexOf('<h2>Teams</h2>'));
  assert.ok(teamTable.indexOf('<td><bdi>Beta</bdi></td>') < teamTable.indexOf('<td><bdi>Alpha</bdi></td>'));
  const header = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
  assert.ok(header.indexOf('>Beta<') < header.indexOf('>Alpha<'));
  // Beta's seats and score cells come first in the question's row.
  const row = html.match(/<tr class="cycle"><td class="num">1<\/td>.*?<\/tr>/s)[0];
  assert.ok(row.indexOf('<td class="num">0</td>') < row.indexOf('<td class="num">40</td>'));
  // Left team 0 (the default) is the order the files always had.
  assert.equal(fileName({ ...match, display: { ...match.display, leftTeam: 0 } }, 'csv'), '2026-10-10 Alpha v Beta.csv');
});
test('the scoresheet says when a bonus was already played, and both files say when a bonus is in overtime', () => {
  const { match, d } = play('ukqb', ['A1 ten', 'all', 'B1 ten', 'all', 'A1 ten', 'bonusno 2', 'all']);
  assert.equal(d.cycles[2].bonusRepeatOf, 2);
  const html = toScoresheetHTML(match, d);
  assert.match(html, /<td class="notes">Bonus 2 was already played at Q2<\/td><\/tr>/);
  assert.equal((html.match(/was already played/g) ?? []).length, 1);
  const three = play('ukqb', ['A1 ten', 'none', 'B1 ten', 'none', 'A1 ten', 'all'], { rules: { regulation: { length: 3, halftimeAfter: null } } });
  const short = applyAction(three.match, { type: 'setRules', rules: { ...three.match.rules, regulation: { ...three.match.rules.regulation, length: 2 } } }, 9);
  const after = derive(short);
  assert.match(toScoresheetHTML(short, after), /Overtime<br>Bonus in overtime, not counted/);
  assert.match(csvLines(short, after)[3], /^3,"Normal \(overtime; bonus in overtime, not counted\)",A1 10,,,10,0,20,10,0:00$/);
});
