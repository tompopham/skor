// The TD check page's last step, Standings and afternoon brackets (Skor 1.16.0): shown once the tournament
// file has an afternoon of slots and game files are read. It ranks each pool by the TD's tie rule, puts the ties across a
// bracket line first, asks the TD to choose where teams are level on both, fills the afternoon's places, lets the TD swap
// two teams, and hands out the afternoon link, the tournament file with the afternoon filled, the standings as text,
// and Print. Every rule and line is in standings.js; this file only draws them. Names go in as text only.
//
// The link is made as soon as the afternoon is complete, so Copy and Share hand it over inside their own click, as iPhone
// Safari requires (Send match does the same). Its time is when it was made, and a change remakes it later.

import { h } from './dom.js';
import { copyText } from './view-common.js';
import { offerFile } from './files.js';
import { linkBase } from './link.js';
import { afternoonPayload, scheduleLink, madeAt, NOT_PLACED } from './schedule-link.js';
import { withSchedule, scheduleFileName } from './schedule.js';
import {
  standings, RULES, DEFAULT_RULE, ruleOf, ruleLines, CARRY_OVER, standingsText, afternoonGrid, gamesText, goesText, ppbText, p20Text,
  ordinal, overtimeIncludesBonuses, regulationTossups,
} from './standings.js';
import { loadTdRule, saveTdRule } from './storage.js';
import { plural, joinAnd } from './util.js';

const $ = id => document.getElementById(id);
const lineText = item => (Array.isArray(item.line) ? item.line : [item.line]).map(part => (typeof part === 'string' ? part : part.b)).join('');
const listOf = (items, id) => h('ul', { id }, items.map(item => h('li', {}, lineText(item))));

// The scorer's address from this page's: the folder td.html is in, where index.html is (linkBase strips only index.html).
export const scorerBase = ({ origin, pathname }) => linkBase({ origin, pathname: pathname.replace(/[^/]*$/, '') });

// The question before a link or file made with morning games missing: `none` games with no file, `two` with two different
// files (neither counted).
export function missingQuestion(none, two = 0) {
  const games = n => (n === 1 ? '1 morning game has' : `${n} morning games have`);
  const parts = [none ? `${games(none)} no file yet` : '', two ? `${games(two)} two different files` : ''].filter(Boolean);
  return `${parts.join(', and ')}. Make the link anyway?`;
}

const box = () => $('standings-box');

// The page's one record of what the TD has done: `now` (td.js's reader of the files), the tie `rule`, the TD's `choices` and
// `swaps`, the files last `seen`, the action waiting on "Make the link anyway?" (`askingFor`) and whether the TD has said yes
// to it (`confirmed`), the afternoon link `made` ahead, the page's `message`, and the `last` result.
function newState(now) {
  return {
    now,
    root: $('standings'),
    rule: RULES.some(r => r.id === loadTdRule()) ? loadTdRule() : DEFAULT_RULE,
    choices: {},
    swaps: [],
    seen: { entries: null, text: null },
    askingFor: null,
    confirmed: false,
    made: { key: null, link: null, error: null, at: null },
    message: { text: '', bad: false },
    last: null,
  };
}

function say(st, text, bad = false) {
  st.message = { text, bad };
  const line = $('standings-msg');
  if (line) { line.textContent = text; line.className = bad ? 'msg' : 'status'; }
}

// ---- The afternoon link and the buttons that hand it over ------------------------------------------------------------------------

// The link for the current afternoon, made ahead so a click can hand it over at once.
async function makeLink(st, result, name) {
  const key = JSON.stringify([name, [...result.placement]]);
  if (st.made.key === key) return;
  st.made = { key, link: null, error: null, at: null };
  if (!result.complete) { st.made.error = NOT_PLACED; return; }
  const at = new Date().toISOString();
  const payload = afternoonPayload(result.filled, name, at);
  if (!payload.ok) { st.made.error = payload.error; return; }
  try {
    const out = await scheduleLink(payload.payload, scorerBase(location));
    if (st.made.key !== key) return;   // the afternoon changed while it was made
    if (out.ok) st.made = { key, link: out.link, error: null, at };
    else st.made = { key, link: null, error: out.error, at: null };
  } catch {
    if (st.made.key === key) st.made = { key, link: null, error: 'This browser could not make the link. Save the tournament file with the afternoon filled and post that instead.', at: null };
  }
}

async function copyLink(st) {
  if (!st.made.link) return say(st, st.made.error ?? 'The link is still being made. Try again.', true);
  const target = box();
  target.value = st.made.link;
  if (await copyText(st.made.link, target)) {
    target.hidden = true;
    say(st, `Afternoon link copied (made ${madeAt(st.made.at)}, ${st.made.link.length.toLocaleString('en-GB')} characters). Paste it into Discord.`);
  } else say(st, 'This browser would not copy it: the link is in the box below. Select it all and copy.', true);
  return undefined;
}

async function shareLink(st) {
  if (!st.made.link) return say(st, st.made.error ?? 'The link is still being made. Try again.', true);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ url: st.made.link });
      return say(st, `Afternoon link sent (made ${madeAt(st.made.at)}).`);
    } catch (error) {
      if (error?.name === 'AbortError') return say(st, '');
    }
  }
  return copyLink(st);
}

async function saveFilled(st) {
  const { tournament, text, fileName } = st.now();
  if (!st.last?.complete) return say(st, NOT_PLACED, true);
  const name = scheduleFileName(tournament?.name ?? fileName?.replace(/\.(qbj|json)$/i, ''), true);
  let saved;
  try {
    saved = await offerFile({ name, type: 'application/json', text: withSchedule(text, st.last.filled) });
  } catch {
    saved = { ok: false, error: 'the file could not be made' };
  }
  if (saved.ok) say(st, saved.method === 'share' ? `Shared ${name}.` : `Saved ${name}. Post it in Discord; scorers load it in Setup as before.`);
  else if (!saved.cancelled) say(st, `It could not be saved: ${saved.error}.`, true);
  return undefined;
}
const ACTIONS = { copy: copyLink, share: shareLink, save: saveFilled };

// Copy, Share and Save first ask when a morning game has no file; the answer's button does the action in its own click.
const act = (st, kind) => () => {
  if (!st.last?.complete) return say(st, NOT_PLACED, true);
  if (st.askingFor !== null) { $('missing-yes')?.focus(); return undefined; }   // the question is up: a second tap does not skip it
  if (st.last.missing.length && !st.confirmed) {
    st.askingFor = kind;
    $('missing-ask').hidden = false;
    $('missing-yes').textContent = kind === 'save' ? 'Save it anyway' : kind === 'share' ? 'Share it anyway' : 'Copy it anyway';
    $('missing-yes').focus();
    return undefined;
  }
  return ACTIONS[kind](st);
};

const answer = (st, yes) => () => {
  const kind = st.askingFor;
  st.askingFor = null;
  $('missing-ask').hidden = true;
  if (yes && kind) {
    st.confirmed = true;
    return ACTIONS[kind](st);
  }
  return undefined;
};

// ---- The tables and the TD's choices ----------------------------------------------------------------------------------------------

// A group level on both: the pickers for its places but the last, one team each.
function choiceNode(st, choice, n, refresh) {
  const level = choice.record === '0-0' || choice.figure === '–';
  const intro = level
    ? `${choice.pool}: ${joinAnd(choice.teams)} have no game files yet. Choose their order:`
    : `${choice.pool}: ${joinAnd(choice.teams)} are level on ${choice.record} and ${choice.figure} ${choice.figureName}. Choose the order:`;
  const picked = st.choices[choice.key] ?? [];
  const selects = choice.places.slice(0, -1).map((place, k) => {
    const id = `choice-${n}-${k}`;
    const where = place.slot ? `${place.slot}${place.bracket ? `, ${place.bracket}` : ''}` : 'no afternoon game';
    const select = h('select', {
      id, class: 'pick',
      onchange: event => {
        const next = [...(st.choices[choice.key] ?? [])];
        next[k] = event.target.value;
        st.choices = { ...st.choices, [choice.key]: next };
        refresh();
      },
    },
    h('option', { value: '' }, 'Choose a team'),
    choice.teams.map(team => h('option', { value: team, selected: picked[k] === team }, team)));
    return h('label', { class: 'pickrow', for: id }, h('span', {}, `${choice.pool}, ${ordinal(place.place)} place (${where})`), select);
  });
  return h('div', { class: 'choice' }, h('p', { class: 'status' }, intro), ...selects,
    choice.given ? h('p', { class: 'hint' }, `Placed by the TD: ${choice.given.join(', ')}, in that order.`) : null);
}

function poolTable(pool) {
  return h('div', { class: 'tablewrap', tabindex: '0', role: 'region', 'aria-label': `${pool.name} standings; it scrolls sideways` },
    h('table', { class: 'grid standings', id: `standings-${pool.key}` },
      h('caption', { class: 'hint' }, pool.name),
      h('thead', {}, h('tr', {}, ['#', 'Team', 'Record', 'Games', 'PPB', 'Pts/20', 'Afternoon'].map((head, i) => h('th', { scope: 'col', class: i === 1 ? 'team' : null }, head)))),
      h('tbody', {}, pool.rows.map(row => h('tr', {},
        h('td', {}, row.pending ? `${row.place}=` : String(row.place)),
        h('th', { class: 'team', scope: 'row' }, row.team),
        h('td', {}, row.record),
        h('td', { class: row.played === row.scheduled ? null : 'gap' }, gamesText(row)),
        h('td', {}, ppbText(row.ppb)),
        h('td', {}, p20Text(row.pptuh)),
        h('td', { class: row.byTd || row.pending ? 'gap' : null }, goesText(row)))))));
}

function gridTable(result) {
  const rounds = afternoonGrid(result);
  const rooms = [...new Set(rounds.flatMap(round => round.games.map(game => game.room)))];
  return h('div', { class: 'tablewrap', tabindex: '0', role: 'region', 'aria-label': 'Afternoon games; it scrolls sideways' },
    h('table', { class: 'grid', id: 'afternoon-grid' },
      h('caption', { class: 'hint' }, 'Afternoon games'),
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Round'), rooms.map(room => h('th', { scope: 'col' }, room)))),
      h('tbody', {}, rounds.map(round => h('tr', {},
        h('th', { scope: 'row' }, `R${round.round}`),
        rooms.map(room => h('td', {}, round.games.find(game => game.room === room)?.text ?? '–')))))));
}

// The Swap two teams box. `tryOut(swaps)` gives the result a list of swaps would have.
function swapNode(st, result, tryOut, refresh) {
  const teams = result.pools.flatMap(pool => pool.rows.map(row => row.team));
  const select = id => h('select', { id, class: 'pick' }, h('option', { value: '' }, 'Choose a team'), teams.map(team => h('option', { value: team }, team)));
  const a = select('swap-a');
  const b = select('swap-b');
  const swap = () => {
    if (!a.value || !b.value || a.value === b.value) return say(st, 'Choose two different teams to swap.', true);
    if (!tryOut([...st.swaps, [a.value, b.value]]).swapped.has(a.value)) return say(st, 'Neither team has an afternoon place, or one is waiting for your choice above, so there is nothing to swap.', true);
    st.swaps = [...st.swaps, [a.value, b.value]];
    say(st, `Swapped ${a.value} and ${b.value}. Both are marked "placed by the TD".`);
    refresh();
    return undefined;
  };
  const undo = () => { st.swaps = []; say(st, 'Swaps undone: every team is where the rule puts it.'); refresh(); };
  return h('div', { class: 'swap noprint' },
    h('h3', {}, 'Swap two teams'),
    h('p', { class: 'hint' }, 'For a tiebreaker game played, or a team placed by hand. The two teams exchange afternoon places.'),
    h('div', { class: 'swaprow' },
      h('label', { class: 'pickrow', for: 'swap-a' }, h('span', {}, 'Team'), a),
      h('label', { class: 'pickrow', for: 'swap-b' }, h('span', {}, 'with'), b)),
    h('div', { class: 'acts' },
      h('button', { class: 'btn', type: 'button', id: 'swap', onclick: swap }, 'Swap'),
      st.swaps.length ? h('button', { class: 'btn', type: 'button', id: 'undo-swaps', onclick: undo }, `Undo swaps (${st.swaps.length})`) : null));
}

// ---- The page, a block at a time --------------------------------------------------------------------------------------------------

// The title, the note, and the tie rule's picker with its lines.
function headNodes(st, refresh) {
  const ruleSelect = h('select', {
    id: 'tie-rule', class: 'pick',
    onchange: event => { st.rule = ruleOf(event.target.value).id; saveTdRule(st.rule); refresh(); },
  }, RULES.map(r => h('option', { value: r.id, selected: r.id === st.rule }, r.label)));
  return [
    h('h2', { id: 'standings-title' }, 'Standings and afternoon brackets'),
    h('p', { class: 'hint' }, 'From the morning\'s game files. Nothing here changes a file: the link and the file are made only when you press their buttons.'),
    h('div', { class: 'rulepick noprint' }, h('label', { class: 'pickrow', for: 'tie-rule' }, h('span', {}, 'After the won-lost record'), ruleSelect)),
    h('div', { id: 'rule-lines' }, ruleLines(st.rule).map((line, i) => h('p', { class: i ? 'hint' : 'status' }, line))),
  ];
}

// What needs the TD's eye: ties across a bracket line, groups to choose, morning games with no file, files not in the
// schedule, and the afternoon files not counted here. Each is left out when there is none.
function problemNodes(st, result, refresh) {
  const notIn = [...result.extras, ...result.notCounted];
  const pendingCount = result.choices.filter(choice => !choice.given).length;
  return [
    result.ties.length ? h('section', { class: 'job', id: 'ties' }, h('h3', {}, `Ties across a bracket line (${result.ties.length})`), listOf(result.ties, 'ties-list')) : null,
    result.choices.length ? h('section', { class: 'job noprint', id: 'choices' }, h('h3', {}, pendingCount ? `Choose: level on both (${pendingCount})` : 'Chosen by the TD'), result.choices.map((choice, n) => choiceNode(st, choice, n, refresh))) : null,
    result.missing.length ? h('section', { class: 'job', id: 'missing' }, h('h3', {}, `Morning games with no file counted (${result.missing.length})`), listOf(result.missing, 'missing-list')) : null,
    notIn.length ? h('section', { class: 'job', id: 'not-in' }, h('h3', {}, `Game files not in the schedule (${notIn.length})`), listOf(notIn, 'not-in-list')) : null,
    result.later ? h('p', { class: 'hint', id: 'later-line' }, `${plural(result.later, 'afternoon game file')} ${result.later === 1 ? 'is' : 'are'} not counted here.`) : null,
  ];
}

// The standings of each pool, and the afternoon's brackets and games.
function resultNodes(result) {
  return [
    h('section', { class: 'job', id: 'pools' }, h('h3', {}, 'Standings'), result.pools.map(poolTable),
      h('p', { class: 'hint' }, 'Games: "2 of 3" when a scheduled game has no file counted. PPB: points per bonus. Pts/20: points per 20 tossups heard, overtime left out, as YellowFruit works them.')),
    h('section', { class: 'job', id: 'brackets' }, h('h3', {}, 'Afternoon brackets'),
      h('ul', { id: 'brackets-list' }, result.brackets.map(bracket => h('li', {}, `${bracket.name}: ${bracket.places.map(p => `${p.slot} ${p.team ?? 'not placed yet'}`).join(', ')}`))),
      result.badSlots.length ? listOf(result.badSlots, 'bad-slots') : null,
      gridTable(result),
      h('p', { class: 'hint', id: 'carry-over' }, CARRY_OVER)),
  ];
}

// The buttons that hand the afternoon over, and the question asked first when a morning game has no file.
function actionNodes(st, result, copyStandings) {
  return [
    h('div', { class: 'acts noprint', id: 'standings-acts' },
      h('button', { class: 'btn', type: 'button', id: 'copy-link', onclick: act(st, 'copy') }, 'Copy afternoon link'),
      h('button', { class: 'btn', type: 'button', id: 'share-link', onclick: act(st, 'share') }, 'Share'),
      h('button', { class: 'btn', type: 'button', id: 'save-filled', onclick: act(st, 'save') }, 'Save tournament file with the afternoon filled'),
      h('button', { class: 'btn', type: 'button', id: 'copy-standings', onclick: copyStandings }, 'Copy standings'),
      h('button', { class: 'btn', type: 'button', id: 'print-standings', onclick: () => window.print() }, 'Print')),
    h('div', { class: 'ask noprint', id: 'missing-ask', hidden: st.askingFor === null },
      h('p', { class: 'status' }, missingQuestion(result.missing.filter(m => m.kind === 'none').length, result.missing.filter(m => m.kind === 'two').length)),
      h('div', { class: 'acts' },
        h('button', { class: 'btn', type: 'button', id: 'missing-yes', onclick: answer(st, true) }, 'Copy it anyway'),
        h('button', { class: 'btn', type: 'button', id: 'missing-no', onclick: answer(st, false) }, 'Not yet'))),
  ];
}

// All of the page for a result: its blocks in order, then the message and the box Copy fills when the browser will not copy.
function standingsNodes(st, result, tryOut, name, refresh) {
  const copyBox = h('textarea', { id: 'standings-box', class: 'noprint', readonly: true, hidden: true, 'aria-label': 'The link or the standings as text' });
  const copyStandings = async () => {
    const words = standingsText(result, name);
    copyBox.value = words;
    if (await copyText(words, copyBox)) { copyBox.hidden = true; say(st, 'Standings copied. Paste them into Discord.'); }
    else say(st, 'This browser would not copy them: they are in the box below. Select it all and copy.', true);
  };
  return [
    ...headNodes(st, refresh),
    ...problemNodes(st, result, refresh),
    ...resultNodes(result),
    result.complete || st.swaps.length ? swapNode(st, result, tryOut, refresh) : null,
    ...actionNodes(st, result, copyStandings),
    h('p', { class: st.message.bad ? 'msg' : 'status', id: 'standings-msg', role: 'status', 'aria-live': 'polite' }, st.message.text),
    copyBox,
  ].filter(Boolean);   // replaceChildren would write a null as the text "null"
}

// New files, or another tournament file: the TD's swaps no longer mean what they did, so they go (choices stay: each is
// for one group of teams level on both, and applies only while that group is still level).
function forgetSwapsForNewFiles(st, entries, text) {
  if (st.seen.entries === entries && st.seen.text === text) return;
  if (st.swaps.length && st.seen.entries !== null) say(st, 'Swaps undone: the standings were worked out again from the files.');
  st.swaps = [];
  st.askingFor = null;
  st.confirmed = false;
  st.seen = { entries, text };
}

// Draws the page again from the files as they are now (hidden, with no afternoon to place or no game files read).
function refreshStandings(st, refresh) {
  const { tournament, text, fileName, entries } = st.now();
  const schedule = tournament?.schedule;
  const games = (entries ?? []).filter(entry => entry.kind === 'game').map(entry => entry.game);
  if (!schedule || !schedule.rounds.some(round => round.playoff) || !entries) {
    st.root.replaceChildren();
    st.root.hidden = true;
    st.last = null;
    return;
  }
  forgetSwapsForNewFiles(st, entries, text);
  const focused = document.activeElement?.id;
  const options = { rule: st.rule, choices: st.choices, overtimeIncludesBonuses: overtimeIncludesBonuses(text), regulationTossups: regulationTossups(text) };
  const result = standings(schedule, games, { ...options, swaps: st.swaps });
  const tryOut = trial => standings(schedule, games, { ...options, swaps: trial });
  st.last = result;
  const name = tournament.name ?? String(fileName ?? '').replace(/\.(qbj|json)$/i, '');
  makeLink(st, result, name);
  st.root.replaceChildren(...standingsNodes(st, result, tryOut, name, refresh));
  st.root.hidden = false;
  if (focused) $(focused)?.focus();
}

// `now()` gives { tournament, text, fileName, entries }: the tournament file as read (with its schedule), its text and name,
// and the game files read (or null). Gives `refresh`, which td.js calls whenever either changes.
export function initStandings(now) {
  const st = newState(now);
  const refresh = () => refreshStandings(st, refresh);
  return refresh;
}
