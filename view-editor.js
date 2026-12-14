// The cycle editor, which takes over the scoring screen (it opens it through state.ui.sub). It works on a copy,
// asks the engine whether the copy would stand, and changes the match only through api.dispatch, so the engine alone decides
// what is allowed and this file only shows its reasons. Edit rules, the other screen opened this way, is view-rules.js
// from version 1.6.0.

import { matchPacket, tossupNumbers, tossupText, wordState } from './packet-match.js';
import { questionView } from './view-pane.js';
import { derive, applyAction } from './engine.js';
import { swapLines } from './files.js';
import { lineupAt, playerName } from './lineup.js';
import { isSession, screenPlaces, moveTo } from './session.js';
import { editorCards } from './view-protest.js';
import { h } from './dom.js';
import {
  ensureStyles, fmt, teamName, isCorrect, leftRight, flagText, refusalText, STREAK_MAX, triviaFormats,
  field, select, check, numberBox,
} from './view-common.js';

// ---- Style -----------------------------------------------------------------------------------

const CSS = `
.editor { display: grid; gap: 10px; max-width: 640px; }
.editor .card { margin-bottom: 0; grid-template-columns: minmax(0, 1fr); }
.editor select, .editor input, .editor textarea { max-width: 100%; }
.erow { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.erow > select, .erow > input { flex: 1 1 96px; width: auto; min-width: 0; max-width: 100%; }
.erow > select.who { flex: 1 1 100%; }
.erow > .btn { flex: none; }
.erow > .lab { flex: 0 0 64px; font-size: 14px; }
.ewordctl { display: flex; flex: 1 1 100%; flex-wrap: wrap; gap: 6px; align-items: center; }
.edpane { border: 1px solid var(--line); padding: 4px 12px; }
.editor .edpane .ptext { font-size: 18px; }
.card > .inner { display: grid; gap: 12px; }
.edhead { position: sticky; top: 0; z-index: 3; background: var(--bg); margin-top: -8px; padding-top: 8px; border-bottom: 1px solid var(--line); margin-bottom: 10px; }
/* Tab or a tap that brings a box into view stops it below the fixed header, not under it. */
.editor :is(input, select, textarea, button) { scroll-margin-top: 120px; }
.edhead .top { border-bottom: 0; padding-bottom: 4px; margin-bottom: 0; flex-wrap: nowrap; }
.edhead .top .acts .btn { min-width: 80px; }
#ed-strip { height: 38px; margin: 0 0 6px; font-size: 14px; line-height: 19px; overflow: hidden; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
#ed-strip.hint { color: var(--fg); }
/* A dropdown or number box is 44 px on a touch screen, as on New match and Rules. */
@media (pointer: coarse) { .editor select:not(.pstatus), .editor input:not([type="checkbox"]):not([type="radio"]) { min-height: 44px; } }   /* a protest's status keeps its 48 */
/* A big window: the Starter card on the left, the Bonus and the rest on the right, so a fix to both
   needs no scrolling between them; only from 900 x 700, as at 756 x 470 two columns do not fit University Challenge. Smaller, the
   two columns are not boxes at all, and the cards stack in the same order as before. */
.edcol { display: contents; }
@media (min-width: 900px) and (min-height: 700px) {
  .editor { max-width: none; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start; }
  .editor > p { grid-column: 1 / -1; }
  .editor > .edcol { display: grid; gap: 10px; align-content: start; min-width: 0; }
}
`;

// ---- Cycle editor ----------------------------------------------------------------------------

const CTRL_MARKS = [['', 'Not marked'], ['got', 'Got'], ['missed', 'Missed']];

// Keeps a draft cycle consistent as it is edited: a set exists only for a correct starter that
// carries one, and the other team's mark exists only on a missed part when bounce-backs are on.
function tidy(draft, rules) {
  const answered = draft.buzzes.some(isCorrect);
  const carries = answered && !draft.noBonus && rules.bonus.parts > 0;
  if (!carries) draft.bonus = null;
  else if (!draft.bonus) {
    draft.bonus = { parts: Array.from({ length: rules.bonus.parts }, () => ({ ctrl: null, other: null })), total: null, passedRest: false };
  }
  for (const part of draft.bonus?.parts ?? []) if (!(rules.bonus.bounce != null && part.ctrl === 'missed')) part.other = null;
  if (draft.format === 'jackpot') for (const buzz of draft.buzzes) buzz.clue ??= draft.clue;
}

// The edited cycle checked by the engine on a copy of the match: its refusal, or the match as it
// would stand, with derive() of that (the scores, and the flags on this and later cycles).
export function previewOf(match, cycleId, draft) {
  if (draft.dead && draft.buzzes.some(isCorrect)) {
    return { error: 'This question is marked dead, so a correct answer cannot be saved on it. Untick Dead first.' };
  }
  try {
    const next = applyAction(match, { type: 'replaceCycle', cycleId, cycle: structuredClone(draft) }, Date.now());
    return { d: derive(next) };
  } catch (error) {
    return { error: refusalText(error) };
  }
}

// The line under Cancel and Save: what Save would do, as { error, text }. When Save is
// greyed, the reason; otherwise the scores after the change, left team first, and the questions from this one on that it
// would leave flagged ("After: Team A 45, Team B 10 · Q7, Q8 flagged"). A long team name is cut short so both scores fit.
const shortName = name => (Array.from(name).length > 17 ? `${Array.from(name).slice(0, 16).join('')}\u2026` : name);
export function stripText(match, index, preview) {
  if (preview.error) return { error: true, text: preview.error };
  const scores = leftRight(match).map(team => `${shortName(teamName(match, team))} ${fmt(preview.d.scores[team])}`).join(', ');
  const flagged = preview.d.cycles.slice(index).filter(dc => dc.flags.length > 0).map(dc => `Q${dc.number}`);
  return { error: false, text: `After: ${scores}${flagged.length > 0 ? ` \u00b7 ${flagged.join(', ')} flagged` : ''}` };
}

// The line under Dead: only while Dead is ticked, as { error, text }; red when the question also has buzzes.
export function deadHelp(draft) {
  if (!draft.dead) return null;
  return draft.buzzes.length > 0
    ? { error: true, text: 'This question has buzzes and is marked dead. Time called closes a question this way. Untick Dead before you give it a correct answer.' }
    : { error: false, text: 'Time called closes an open question as dead. To give such a question a correct answer, untick Dead first.' };
}

// Whether the draft differs from the saved cycle in anything the editor itself changes. Protests and thrown-out questions
// act at once on the record, never on the draft, and Save keeps them as they are, so they do not count; nor does the
// order of the keys.
const stable = value => JSON.stringify(value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
const NOT_EDITED = ['protests', 'thrownOut', 'openedAt', 'closedAt'];
const editedPart = cycle => stable(Object.fromEntries(Object.entries(cycle).filter(([key]) => !NOT_EDITED.includes(key))));
export const unsaved = (draft, saved) => editedPart(draft) !== editedPart(saved);

// The keys of the cycle editor: Esc is Cancel and Ctrl+Enter (Cmd+Enter on a Mac) is Save. One listener for the page, idle
// unless the editor is showing with no dialog over it; each draw of the editor tells it what to call.
const editorKeys = { cancel: null, save: null, listening: false };
function onEditorKey(event) {
  if (!editorKeys.cancel || !document.getElementById('ed-save') || document.querySelector('.dialog')) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    editorKeys.cancel();
  } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.repeat) {
    event.preventDefault();
    editorKeys.save();
  }
}

// A redraw replaces every control, so the one in use is found again by its place among the editor's controls.
const CONTROLS = '.edhead button, .edhead input, .edhead select, .edhead textarea, .editor button, .editor input, .editor select, .editor textarea';
const focusedPlace = () => [...document.querySelectorAll(CONTROLS)].indexOf(document.activeElement);
function refocus(place) {
  if (place < 0) return;
  const controls = [...document.querySelectorAll(CONTROLS)];
  const at = Math.min(place, controls.length - 1);
  // The same place, or when that control is now greyed (Add a buzz, once there are two) the nearest one after it, else before it.
  const target = [...controls.slice(at), ...controls.slice(0, at).reverse()].find(control => !control.disabled);
  target?.focus({ preventScroll: true });
}

// ---- What the editor works with ---------------------------------------------------------------------------------------------

// The editor's working set: the match, the draft being edited, what derive() says now, and `redraw`, which tidies the draft and
// draws the screen again with the focus kept.
function editorOf(state, api) {
  const { match } = state;
  const { rules } = match;
  const sub = state.ui.sub;
  const cycleId = sub.cycleId;
  const index = match.cycles.findIndex(x => x.id === cycleId);
  const saved = match.cycles[index];
  sub.draft ??= structuredClone(saved);
  const draft = sub.draft;
  const redraw = () => {
    tidy(draft, rules);
    const place = focusedPlace();
    api.setUi({});
    refocus(place);
  };
  return { state, api, match, rules, sub, cycleId, index, saved, draft, d: derive(match), number: index + 1, order: leftRight(match), redraw };
}

// A number box hands its value to the draft only on change (when it loses focus, or on Enter), so Esc, the phone's Back
// or Ctrl+Enter pressed with a number still being typed would miss it. Taking focus off the box first hands it over.
function commitTyping() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !active.closest('.editor, .edhead')) return null;
  active.blur();
  return active;
}

// Leaving the editor goes back to where it was opened from: the scoring screen, or the screen the
// scoresheet named (sub.returnTo). With a change not saved it asks first; Cancel, Esc and the
// phone's Back all come here (app.js calls sub.onLeave).
function leaveHandler(ed) {
  const { api, draft, saved, number } = ed;
  return async () => {
    const typing = commitTyping();
    if (unsaved(draft, saved)) {
      const choice = await api.ask({
        title: 'Discard your changes?', body: `Your changes to Q${number} are not saved.`,
        buttons: [{ label: 'Keep editing', value: 'cancel' }, { label: 'Discard', value: 'discard' }],
      });
      if (choice !== 'discard') {
        if (typing?.isConnected) typing.focus({ preventScroll: true });
        return;
      }
    }
    api.closeSub();
  };
}

// Back on the scoresheet, the edited question's row (or, after Delete, the one that took its place) is brought back into
// the middle of the window with focus.
function finished(ed, result) {
  if (!result.ok) return false;
  if (ed.sub.returnTo) ed.api.go(ed.sub.returnTo, { focusRow: ed.index });
  return true;
}

// Who sat in each seat in this question: the line-up for this cycle's place, so an old question names
// who really sat there and a later one the player swapped in. A seat nobody sat in has no name, as in version 1.
// The places a team has: 4 seats in a game, a session's shown places and then Other (session.js screenPlaces). A game's stay
// in seat order whatever the scoring screen's Reverse seat order says.
function seatTools(ed) {
  const { match, index, redraw } = ed;
  const teamList = match.teams.map((_, t) => t);   // 1.24.0: two to four
  const lineup = lineupAt(match, index);
  const seatName = (team, seat) => playerName(match, team, lineup[team][seat]);
  const placesOf = team => (isSession(match) ? screenPlaces(match, team) : [0, 1, 2, 3]);
  const seatChoices = (current = null) => teamList.flatMap(team => placesOf(team)
    .filter(seat => seatName(team, seat) !== '' || (current && current.team === team && current.seat === seat))
    .map(seat => [`${team}:${seat}`, `${teamName(match, team)}: ${seatName(team, seat) || `seat ${seat + 1}`}`]));
  const firstFree = used => {
    const team = teamList.find(t => !used.includes(t)) ?? 0;
    return { team, seat: placesOf(team).find(seat => seatName(team, seat) !== '') ?? 0 };
  };
  const seatSelect = (entry, label) => select(seatChoices(entry), `${entry.team}:${entry.seat}`, value => {
    [entry.team, entry.seat] = value.split(':').map(Number);
    redraw();
  }, { 'aria-label': label, class: 'who' });
  return { teamList, seatName, placesOf, firstFree, seatSelect };
}

// Packet mode (1.14.0): the tossup this question read, its number (typed, or the lowest not yet read),
// and its text, where a click gives the chosen buzz its word. Each buzz row says its word and can clear it. A match whose
// packet is not here (sent by link) still shows and clears its words. Gives { wordControl(buzz, i), packetText() }.
function packetTools(ed) {
  const { match, d, index, draft, sub, redraw } = ed;
  const packet = matchPacket(match);
  const probe = { ...match, cycles: match.cycles.map((x, k) => (k === index ? { ...x, tossupNumberOverride: draft.tossupNumberOverride ?? undefined } : x)) };
  const readNumber = packet ? tossupNumbers(probe, d).cycles[index]?.read ?? null : null;
  const question = readNumber ? tossupText(match, readNumber) : null;
  sub.wordFor = Math.min(sub.wordFor ?? Math.max(0, draft.buzzes.findIndex(b => !Number.isInteger(b.word))), Math.max(0, draft.buzzes.length - 1));
  const wordText = word => (question ? (word >= question.end ? 'end of question' : `word ${word + 1}, “${question.words[word]}”`) : `word ${word + 1}`);
  // A word counts only on the tossup it was marked on, and within that question (packet-match.js wordState); otherwise say so.
  const wordLine = buzz => {
    if (!Number.isInteger(buzz.word)) return 'no word';
    if (!readNumber || wordState(buzz, { read: readNumber, end: question?.end ?? null }) === 'ok') return wordText(buzz.word);
    if (buzz.wordTossup !== readNumber) return `marked on tossup ${buzz.wordTossup ?? '?'}, now reads ${readNumber}; mark it again`;
    return `word ${buzz.word + 1} is past the end of tossup ${readNumber}; mark it again`;
  };
  function wordControl(buzz, i) {
    if (!packet && !Number.isInteger(buzz.word)) return null;
    return h('span', { class: 'ewordctl' },
      h('span', { class: 'hint', 'data-word-of': i }, wordLine(buzz)),
      question ? h('button', { type: 'button', class: 'btn small', 'aria-pressed': String(sub.wordFor === i), onclick: () => { sub.wordFor = i; redraw(); } }, 'Mark') : null,
      Number.isInteger(buzz.word) ? h('button', { type: 'button', class: 'btn small', onclick: () => { delete buzz.word; delete buzz.wordTossup; redraw(); } }, 'Clear word') : null);
  }
  function packetText() {
    if (!packet) return [];
    const box = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 999, step: 1, id: 'ed-tossup', placeholder: 'next in the packet' });
    box.value = draft.tossupNumberOverride ?? '';
    box.addEventListener('change', () => {
      const n = Number(box.value);
      if (box.value === '') delete draft.tossupNumberOverride;
      else if (Number.isInteger(n) && n >= 1 && n <= 999) draft.tossupNumberOverride = n;
      redraw();
    });
    const parts = [field('Tossup number (empty: the lowest not yet read)', box)];
    if (!question) parts.push(h('p', { class: 'hint' }, `This packet has no tossup ${readNumber ?? ''}.`));
    else {
      parts.push(h('p', { class: 'hint' }, draft.buzzes.length ? `Tossup ${readNumber}. Click the word buzz ${sub.wordFor + 1} came on.` : `Tossup ${readNumber}.`));
      parts.push(h('div', { class: 'edpane' }, questionView(question, {
        marker: wordState(draft.buzzes[sub.wordFor], { read: readNumber, end: question.end }) === 'ok' ? draft.buzzes[sub.wordFor].word : null,
        buzzWords: draft.buzzes.flatMap((b, k) => (wordState(b, { read: readNumber, end: question.end }) === 'ok' ? [{ word: b.word, label: String(k + 1) }] : [])),
        onWord: word => { const target = draft.buzzes[sub.wordFor]; if (target) { target.word = word; target.wordTossup = readNumber; redraw(); } },
      })));
    }
    return parts;
  }
  return { wordControl, packetText };
}

// ---- The Starter card --------------------------------------------------------------------------------------------------------

// Trivia rules: the Format box, the clue a Jackpot reached, and the seats on a Split set.
function formatFields(ed, seats) {
  const { match, rules, draft, redraw } = ed;
  if (!rules.trivia) return [];
  const fields = [field('Format', select(triviaFormats(rules), draft.format, v => { draft.format = v; redraw(); }, { id: 'ed-format' }))];
  if (draft.format === 'jackpot') {
    fields.push(field('Clue the question reached', select(rules.trivia.jackpot.map((points, i) => [i, `Clue ${i + 1} (${points})`]), draft.clue, v => { draft.clue = Number(v); redraw(); })));
  }
  if (draft.format === 'split') {
    draft.eligible ??= [[], []];
    fields.push(...[0, 1].map(team => h('fieldset', { class: 'splitset' }, h('legend', {}, `${teamName(match, team)}: on this set`),
      seats.placesOf(team).map(seat => check(seats.seatName(team, seat) || `Seat ${seat + 1} (empty)`, draft.eligible[team].includes(seat), on => {
        draft.eligible[team] = on ? [...draft.eligible[team], seat].sort((a, b) => a - b) : draft.eligible[team].filter(s => s !== seat);
        redraw();
      }, { disabled: seats.seatName(team, seat) === '' })))));
  }
  return fields;
}

// One row for each buzz, in order: who, the result, a Jackpot's clue, Remove buzz, and the word in packet mode.
function buzzRows(ed, seats, packetUi) {
  const { rules, draft, redraw } = ed;
  const resultOptions = [...(rules.tossup.power != null ? [['power', `Power ${rules.tossup.power}`]] : []), ['ten', String(rules.tossup.ten)], ['neg', 'Neg'], ['wrong', 'Wrong']];
  return draft.buzzes.map((buzz, i) => h('div', { class: 'erow', 'data-buzz': i },
    seats.seatSelect(buzz, `Buzz ${i + 1}: who`),
    select(resultOptions.some(([v]) => v === buzz.result) ? resultOptions : [...resultOptions, [buzz.result, buzz.result]], buzz.result, v => { buzz.result = v; redraw(); }, { 'aria-label': `Buzz ${i + 1}: result` }),
    draft.format === 'jackpot' && rules.trivia
      ? select(rules.trivia.jackpot.map((points, k) => [k, `Clue ${k + 1}`]), buzz.clue ?? draft.clue, v => { buzz.clue = Number(v); redraw(); }, { 'aria-label': `Buzz ${i + 1}: clue` }) : null,
    h('button', { type: 'button', class: 'btn small', onclick: () => { draft.buzzes.splice(i, 1); redraw(); } }, 'Remove buzz'),
    packetUi.wordControl(buzz, i)));
}

// Streak turns: one row each (who, answers, wrong or repeat, Remove turn), and Add a Streak turn.
function streakTurns(ed, seats, refresh) {
  const { draft, redraw } = ed;
  const rows = draft.streak.map((turn, i) => {
    // The same cap as the scoring screen's counter, so a typo cannot save 200 answers.
    const answers = numberBox(turn.answers, v => {
      turn.answers = Math.min(STREAK_MAX, Math.max(0, Math.round(v ?? 0)));
      answers.value = turn.answers;
      refresh();
    }, { min: 0, max: STREAK_MAX, 'aria-label': `Streak turn ${i + 1}: answers` });
    return h('div', { class: 'erow' },
      seats.seatSelect(turn, `Streak turn ${i + 1}: who`), answers,
      check('Wrong or repeat', turn.wrong === true, on => { turn.wrong = on; refresh(); }),
      h('button', { type: 'button', class: 'btn small', onclick: () => { draft.streak.splice(i, 1); redraw(); } }, 'Remove turn'));
  });
  return [h('b', {}, 'Streak turns'), ...rows, h('button', {
    type: 'button', class: 'btn', disabled: draft.streak.length >= 2,
    onclick: () => { draft.streak.push({ ...seats.firstFree(draft.streak.map(s => s.team)), answers: 0, wrong: false }); redraw(); },
  }, 'Add a Streak turn')];
}

// Lost turns, Dead (with its help line), No bonus, and a buzz in at time called.
function turnFlags(ed, seats) {
  const { match, rules, draft, redraw } = ed;
  const flags = [h('div', {}, seats.teamList.map(team => check(`${teamName(match, team)} lost its turn`, draft.lostTurn.includes(team), on => {
    draft.lostTurn = on ? [...draft.lostTurn, team] : draft.lostTurn.filter(t => t !== team);
    redraw();
  })))];
  flags.push(check('Dead: nobody got it', draft.dead, on => { draft.dead = on; redraw(); }, { id: 'ed-dead' }));
  const help = deadHelp(draft);
  if (help) flags.push(h('p', { class: help.error ? 'msg' : 'hint', id: 'ed-dead-help' }, help.text));
  flags.push(check('No bonus after this starter', draft.noBonus, on => { draft.noBonus = on; redraw(); }));
  if (rules.atTime !== 'finishCycle') {
    flags.push(check('A buzz in at time called may still answer', draft.allowAfterTime === true, on => { draft.allowAfterTime = on ? true : null; redraw(); }));
  }
  return flags;
}

// Starter: type or format, buzzes, Streak turns, lost turns.
function starterCard(ed, seats, packetUi, refresh) {
  const { rules, draft, match, redraw } = ed;
  const starter = [h('h2', {}, 'Starter')];
  if (rules.starterTypes.on) {
    starter.push(field('Starter type', select([['normal', 'Normal'], ['picture', 'Picture'], ['music', 'Music']], draft.type, v => { draft.type = v; redraw(); }, { id: 'ed-type' })));
  }
  starter.push(...formatFields(ed, seats), h('b', {}, 'Buzzes, in order'), ...buzzRows(ed, seats, packetUi), ...packetUi.packetText());
  starter.push(h('button', {
    type: 'button', class: 'btn', id: 'ed-add-buzz', disabled: draft.buzzes.length >= match.teams.length,
    onclick: () => { draft.buzzes.push({ ...seats.firstFree(draft.buzzes.map(b => b.team)), result: 'ten' }); redraw(); },
  }, 'Add a buzz'));
  if (rules.trivia && draft.format === 'streak') starter.push(...streakTurns(ed, seats, refresh));
  starter.push(...turnFlags(ed, seats));
  return starter;
}

// ---- The Bonus card and the preview ------------------------------------------------------------------------------------------

// The typed total instead of part marks. Typing one clears the part marks in place (`partSelects`: each part's two selects).
// The editor is not rebuilt: a real mouse press blurs this box, and a rebuild would replace the button under the pointer and
// lose the click.
function totalField(ed, partSelects, refresh) {
  const { rules, draft } = ed;
  const bonus = draft.bonus;
  return field(`Typed total instead of part marks (0 to ${bonus.parts.length * rules.bonus.partValue})`, numberBox(bonus.total, v => {
    bonus.total = v;
    if (v !== null) {
      for (const part of bonus.parts) { part.ctrl = null; part.other = null; }
      for (const [ctrlSelect, otherSelect] of partSelects) {
        ctrlSelect.value = '';
        if (otherSelect) { otherSelect.value = ''; otherSelect.disabled = true; }
      }
    }
    refresh();
  }, { min: 0, id: 'ed-total' }));
}

// One row for each part of the bonus: its mark, and the other team's when bounce-backs are on. Gives the rows and each part's
// two selects.
function partRows(ed, bounce) {
  const { match, rules, draft, redraw } = ed;
  const bonus = draft.bonus;
  const partSelects = [];
  const rows = bonus.parts.map((part, i) => {
    const marks = [...CTRL_MARKS];
    if (rules.bonus.passRest || part.ctrl === 'passed') marks.push(['passed', 'Passed']);
    if (rules.atTime !== 'finishCycle' || part.ctrl === 'unheard') marks.push(['unheard', 'Cut off by time called']);
    const ctrlSelect = select(marks, part.ctrl ?? '', v => { part.ctrl = v || null; if (v) bonus.total = null; redraw(); }, { 'aria-label': `Part ${i + 1}: ${teamName(match, 0)} or ${teamName(match, 1)}, the team playing the bonus` });
    const otherSelect = bounce ? select([['', 'Other team: not marked'], ['got', 'Other team got'], ['missed', 'Other team missed']], part.other ?? '', v => { part.other = v || null; redraw(); },
      { disabled: part.ctrl !== 'missed', 'aria-label': `Part ${i + 1}: the other team` }) : null;
    partSelects.push([ctrlSelect, otherSelect]);
    return h('div', { class: 'erow', 'data-part': i }, h('span', { class: 'lab' }, `Part ${i + 1}`), ctrlSelect, otherSelect);
  });
  return { rows, partSelects };
}

// Bonus.
function bonusCardNodes(ed, refresh) {
  const { match, rules, draft } = ed;
  if (!draft.bonus) return draft.buzzes.some(isCorrect) && draft.noBonus ? [h('p', { class: 'hint' }, 'This starter carries no bonus.')] : [];
  const bounce = rules.bonus.bounce != null;
  const { rows, partSelects } = partRows(ed, bounce);
  return [
    h('h2', {}, 'Bonus'),
    h('p', { class: 'hint' }, `Marks for ${teamName(match, draft.buzzes.find(isCorrect)?.team ?? 0)}, who got the starter.${bounce ? ' A part it missed can go to the other team.' : ''}`),
    ...rows,
    ...(bounce ? [] : [totalField(ed, partSelects, refresh)]),
    field('Bonus number, if corrected by hand', numberBox(draft.bonusNumberOverride, v => { draft.bonusNumberOverride = v; refresh(); }, { min: 1, id: 'ed-bonus-number' })),
  ];
}

// The preview: the engine's answer for this draft, and what it would do to the scores and flags. `refresh()` draws it, with the
// strip under Cancel and Save, and greys Save when the engine refuses. Gives { preview, saveButton, strip, refresh }.
function previewPanel(ed, cards) {
  const { match, d, index, cycleId, draft, order } = ed;
  const preview = h('div', { class: 'card', id: 'ed-preview' });
  const saveButton = h('button', { type: 'button', class: 'btn primary', id: 'ed-save' }, 'Save');
  const strip = h('p', { id: 'ed-strip', 'aria-live': 'polite' });
  function refresh() {
    cards.sync();
    const result = previewOf(match, cycleId, draft);
    saveButton.disabled = result.error !== undefined;
    const line = stripText(match, index, result);
    strip.className = line.error ? 'msg' : 'hint';
    strip.textContent = line.text;
    if (result.error) {
      preview.replaceChildren(h('p', { class: 'msg', id: 'ed-error' }, result.error));
      return;
    }
    const scores = scoresOf => order.map(team => `${teamName(match, team)} ${fmt(scoresOf[team])}`).join(', ');
    const lines = [h('p', { class: 'dtext', id: 'ed-scores' }, `Scores now: ${scores(d.scores)}. After this change: ${scores(result.d.scores)}.`)];
    for (const dc of result.d.cycles.slice(index)) {
      if (dc.flags.length > 0) lines.push(h('p', { class: 'msg', 'data-flag': dc.id }, `Q${dc.number}: ${dc.flags.map(flagText).join('; ')}.`));
    }
    preview.replaceChildren(...lines);
  }
  return { preview, saveButton, strip, refresh };
}

// Save: the draft goes to the engine; a refusal is shown in the preview.
function saveHandler(ed, panel) {
  const { api, cycleId, draft } = ed;
  return () => {
    const typing = commitTyping();
    if (panel.saveButton.disabled) {
      if (typing?.isConnected) typing.focus({ preventScroll: true });
      return;
    }
    const result = api.dispatch({ type: 'replaceCycle', cycleId, cycle: structuredClone(draft) }, { sub: null });
    if (!finished(ed, result)) panel.preview.replaceChildren(h('p', { class: 'msg', id: 'ed-error' }, refusalText(result.error)));
  };
}

// ---- Insert and Delete -------------------------------------------------------------------------------------------------------

async function insertFlow(ed) {
  const { api, state, draft, saved, number, cycleId, index, sub } = ed;
  const choice = await api.ask({
    title: `Insert a question before Q${number}?`,
    body: ['A new, empty question goes in here and later questions move down one. It starts as dead: open it and untick Dead to enter an answer.',
      unsaved(draft, saved) ? `Your changes to Q${number} are not saved and will be lost.` : null],
    buttons: [{ label: 'Insert', value: 'insert', primary: true }, { label: 'Cancel', value: 'cancel' }],
  });
  if (choice !== 'insert') return;
  const result = api.dispatch({ type: 'insertCycle', beforeCycleId: cycleId }, {});
  if (result.ok) {
    api.setUi({ sub: { kind: 'cycle', cycleId: state.match.cycles[index].id, returnTo: sub.returnTo } });
    window.scrollTo(0, 0);
  } else api.setUi({ msg: refusalText(result.error) });
}

// What a marker is called in the question. A quarter has its number, a timeout its team and a swap its words.
function markerWords(match, marker) {
  if (marker.type === 'quarter') return `the end of quarter ${match.markers.filter(m => m.type === 'quarter').indexOf(marker) + 1}`;
  if (marker.type === 'timeout') return `the timeout for ${teamName(match, marker.team)}`;
  if (marker.type === 'sub') return `the swap ${swapLines(match).find(line => line.marker === marker)?.what ?? ''}`.trim();
  if (marker.type === 'move') return `${playerName(match, marker.team, marker.player)}'s move to ${teamName(match, moveTo(marker))}`;
  return { ended: 'the end of the match', halftime: 'halftime', timeCalled: 'the time-called mark' }[marker.type] ?? marker.type;
}

// The lines of the Delete question: what goes, and where each marker the question carries ends up.
function deleteBody(ed) {
  const { match, cycleId, index, number } = ed;
  const before = index > 0 ? `Q${index}` : null;
  const body = [`Q${number} and everything entered on it will be removed. Later questions move up one and the scores are worked out again.`];
  for (const marker of match.markers.filter(m => m.afterCycleId === cycleId)) {
    const what = markerWords(match, marker);
    if (before) body.push(`Q${number} carries ${what}. Deleting it moves ${what} back to ${before}.`);
    // A timeout was taken and a swap made, so with no earlier question each stays, now before the first one (the engine's deleteCycle).
    else if (marker.type === 'timeout' || marker.type === 'sub' || marker.type === 'move') body.push(`Q${number} carries ${what}. Deleting it keeps ${what}, now before the first question.`);
    else body.push(`Q${number} carries ${what}. Deleting it removes ${what}, as there is no earlier question to move it to.`);
  }
  return body;
}

async function deleteFlow(ed) {
  const { api, cycleId, number } = ed;
  const choice = await api.ask({
    title: `Delete Q${number}?`, body: deleteBody(ed),
    buttons: [{ label: 'Delete question', value: 'delete', primary: true }, { label: 'Cancel', value: 'cancel' }],
  });
  if (choice !== 'delete') return;
  const result = api.dispatch({ type: 'deleteCycle', cycleId }, { sub: null });
  if (!finished(ed, result)) api.setUi({ msg: refusalText(result.error) });
}

// ---- The screen --------------------------------------------------------------------------------------------------------------

export function renderCycleEditor(root, state, api) {
  ensureStyles('editor-style', CSS);
  const ed = editorOf(state, api);
  const { sub, draft, saved, cycleId, number, d, index } = ed;
  const leave = leaveHandler(ed);
  sub.onLeave = leave;

  const seats = seatTools(ed);
  const packetUi = packetTools(ed);
  // This cycle's protests and thrown-out questions: the throw-out buttons are greyed while the draft differs from the saved cycle.
  const cards = editorCards({ api, state, cycleId, sub, isDirty: () => unsaved(draft, saved) });
  const panel = previewPanel(ed, cards);
  const starter = starterCard(ed, seats, packetUi, panel.refresh);
  const bonusCard = bonusCardNodes(ed, panel.refresh);
  const note = h('textarea', { rows: 2, maxlength: 500, 'aria-label': 'Note' });
  note.value = draft.note ?? '';
  note.addEventListener('input', () => { draft.note = note.value; cards.sync(); });
  panel.refresh();

  const save = saveHandler(ed, panel);
  panel.saveButton.addEventListener('click', save);
  editorKeys.cancel = leave;
  editorKeys.save = save;
  if (!editorKeys.listening) {
    editorKeys.listening = true;
    document.addEventListener('keydown', onEditorKey);
  }

  const current = d.cycles[index];
  const cancelButton = h('button', { type: 'button', class: 'btn small', id: 'ed-cancel', onclick: leave }, 'Cancel');
  panel.saveButton.classList.add('small');
  root.append(
    h('div', { class: 'edhead' },
      h('div', { class: 'top' }, h('h1', { tabindex: '-1' }, `Edit Q${number}`), h('div', { class: 'acts' }, cancelButton, panel.saveButton)),
      panel.strip),
    h('div', { class: 'editor' },
      current.flags.length > 0 ? h('p', { class: 'msg', id: 'ed-flags' }, `Q${current.number}: ${current.flags.map(flagText).join('; ')}.`) : null,
      state.ui.msg ? h('p', { class: 'msg' }, state.ui.msg) : null,
      h('div', { class: 'edcol', id: 'ed-left' }, h('div', { class: 'card', id: 'ed-starter' }, starter)),
      h('div', { class: 'edcol', id: 'ed-right' },
        bonusCard.length > 0 ? h('div', { class: 'card', id: 'ed-bonus' }, bonusCard) : null,
        h('div', { class: 'card' }, field('Note', note)),
        ...cards.nodes,
        panel.preview,
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn', id: 'ed-insert', onclick: () => insertFlow(ed) }, `Insert before Q${number}`),
          h('button', { type: 'button', class: 'btn', id: 'ed-delete', onclick: () => deleteFlow(ed) }, 'Delete this question')))));
}
