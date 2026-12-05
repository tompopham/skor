// Saving on the device (spec section 7): the match records and a small index of them, the match
// in progress, the saved player names and the settings, plus reading a backup file and the two
// checks that stop one copy of a match writing over another. Every function takes the store as
// its last argument (anything with getItem, setItem and removeItem, localStorage by default; a store
// that also has keys() lets the list of matches be rebuilt from the records, v2 2.2) and none of
// them ever throws: a refused write comes back as { ok: false, error } and an unreadable entry as
// null or an empty list, so a full or blocked store can never break the page.

import { derive } from './engine.js';
import { defaultClockRules } from './clock.js';
import { defaultSubsRules } from './lineup.js';
import { soundPacket } from './packet-match.js';
import { readPacket } from './packet.js';

export const KEYS = {
  index: 'scorer.index',
  current: 'scorer.current',
  roster: 'scorer.roster',
  settings: 'scorer.settings',
  ratings: 'scorer.ratings',      // win percentage's ratings file (SPEC-partB 0.3 and 2.1), as its text
  tournament: 'scorer.tournament',   // the tournament file loaded on Setup (SPEC-partB 0.3 and 3.4), as its text
  packets: 'scorer.packets',      // packet mode's list of packets ready on this device (SPEC-partB 0.3 and 5.2); each is scorer.packet.<id>
  qbsets: 'scorer.qbsets',        // packet mode: qbreader's set names, kept after the first fetch for the suggestions (SPEC-partB 5.2)
  tdRule: 'scorer.tdrule',        // the TD check page's tie rule for the standings (SPEC-partB 7.6): 'ppb', 'p20' or 'h2h'
};
const MATCH_PREFIX = 'scorer.match.';
export const matchKey = id => `${MATCH_PREFIX}${id}`;

// What stands in when the browser has no localStorage at all, or will not even hand it over (a
// blocked-storage setting can make reading `localStorage` itself throw).
const NO_STORE = {
  getItem() { throw new Error('This browser has no storage for saved matches'); },
  setItem() { throw new Error('This browser has no storage for saved matches'); },
  removeItem() { throw new Error('This browser has no storage for saved matches'); },
};

// The browser's localStorage, with the one thing it lacks: keys(), read from its length and key(i).
// A storage object that cannot be walked that way is handed over without keys().
function browserStore(local) {
  const store = {
    getItem: key => local.getItem(key),
    setItem: (key, value) => local.setItem(key, value),
    removeItem: key => local.removeItem(key),
  };
  if (typeof local.key === 'function' && Number.isInteger(local.length)) {
    store.keys = () => Array.from({ length: local.length }, (_, i) => local.key(i)).filter(key => typeof key === 'string');
  }
  return store;
}
function defaultStore() {
  try {
    const local = globalThis.localStorage;
    return local ? browserStore(local) : NO_STORE;
  } catch {
    return NO_STORE;
  }
}

const messageOf = error => String(error?.message ?? error);

// Runs a job that writes to the store; { ok: true }, or { ok: false, error } if anything threw.
function attempt(job) {
  try {
    job();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

// The JSON stored under a key, or `fallback` when there is none, it is not JSON, or the store throws.
function readJSON(store, key, fallback) {
  try {
    const text = store.getItem(key);
    return text === null || text === undefined ? fallback : JSON.parse(text);
  } catch {
    return fallback;
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// ---- Matches and the index ------------------------------------------------------------------

// What the Past matches list needs to show a match without opening it.
const summaryOf = match => ({
  id: match.id, createdAt: match.createdAt, changedAt: match.changedAt,
  teams: match.teams.map(team => team.name),
  scores: derive(match).scores,
  preset: match.rules.name,
});

// The index's text as { sound, entries }: the entries in it, minus anything in it that is not an
// entry, and whether the text was a list of nothing but entries. Text that is missing or damaged
// reads as an empty, unsound index (listMatchesReport rebuilds it when the store can list its keys).
function parseIndex(text) {
  let list = null;
  try {
    list = text === null || text === undefined ? null : JSON.parse(text);
  } catch {
    list = null;
  }
  if (!Array.isArray(list)) return { sound: false, entries: [] };
  const entries = list.filter(entry => isObject(entry) && typeof entry.id === 'string');
  return { sound: entries.length === list.length, entries };
}

// The saved index. A store that cannot be read throws rather than reading as empty, so a failed read
// never leads to the index being written over (the callers catch it).
const readIndex = store => parseIndex(store.getItem(KEYS.index)).entries;

// Saves the whole record and updates its line in the index. The record goes first: if only the
// index write fails the match is kept but this reports the failure, and the next save repairs the index.
export function saveMatch(match, store = defaultStore()) {
  return attempt(() => {
    if (typeof match?.id !== 'string' || match.id === '') throw new Error('The match has no id');
    const summary = summaryOf(match);
    store.setItem(matchKey(match.id), JSON.stringify(match));
    const index = readIndex(store).filter(entry => entry.id !== match.id);
    index.push(summary);
    store.setItem(KEYS.index, JSON.stringify(index));
  });
}

// The saved match, ready for the engine, or null if there is none or it cannot be read.
export function loadMatch(id, store = defaultStore()) {
  try {
    const text = store.getItem(matchKey(id));
    if (text === null || text === undefined) return null;
    const read = parseBackup(text);
    return read.ok ? read.match : null;
  } catch {
    return null;
  }
}

// The ids of every match record the store holds, or null when the store cannot list its keys (or
// throws doing so).
function recordIds(store) {
  if (typeof store.keys !== 'function') return null;
  try {
    return new Set(store.keys().filter(key => typeof key === 'string' && key.startsWith(MATCH_PREFIX) && key.length > MATCH_PREFIX.length)
      .map(key => key.slice(MATCH_PREFIX.length)));
  } catch {
    return null;
  }
}

const newest = (a, b) => (b.changedAt ?? 0) - (a.changedAt ?? 0) || (b.createdAt ?? 0) - (a.createdAt ?? 0);

// The index entries, newest change first (the later-created match first when changes tie), and how
// many saved records could not be read. The index is only a list of the records, so it is rebuilt
// from them (v2 2.2) when the store can list its keys and the two disagree: the index is missing or
// damaged, it names a record that is gone (that entry is dropped), or a record is not in it (found,
// and listed if it can be read). The repaired index is saved. A record that cannot be read is
// counted and left exactly where it is; an index entry whose record is there is kept as it is,
// readable or not, for Past matches to show as damaged. A store with no keys() cannot be checked
// against its records, so its index is listed as it stands, and a damaged one reads as empty.
export function listMatchesReport(store = defaultStore()) {
  try {
    const text = store.getItem(KEYS.index);
    const { sound, entries: listed } = parseIndex(text);
    const present = recordIds(store);
    if (present === null) return { entries: listed.sort(newest), unreadable: 0 };
    const kept = listed.filter(entry => present.has(entry.id));
    const known = new Set(kept.map(entry => entry.id));
    const found = [];
    let unreadable = 0;
    for (const id of present) {
      if (known.has(id)) continue;
      const match = loadMatch(id, store);
      if (match) found.push(summaryOf(match));
      else unreadable += 1;
    }
    const entries = [...kept, ...found];
    const unchanged = sound && kept.length === listed.length && found.length === 0;
    const nothingToKeep = (text === null || text === undefined) && entries.length === 0;
    if (!unchanged && !nothingToKeep) attempt(() => store.setItem(KEYS.index, JSON.stringify(entries)));
    return { entries: entries.sort(newest), unreadable };
  } catch {
    return { entries: [], unreadable: 0 };
  }
}

export function listMatches(store = defaultStore()) {
  return listMatchesReport(store).entries;
}

// Removes the match, its index entry and, if it was the match in progress, that pointer too. The
// index goes first, so a failure part-way leaves a stray record rather than a listed match that
// cannot be opened.
export function deleteMatch(id, store = defaultStore()) {
  return attempt(() => {
    store.setItem(KEYS.index, JSON.stringify(readIndex(store).filter(entry => entry.id !== id)));
    store.removeItem(matchKey(id));
    if (getCurrent(store) === id) store.removeItem(KEYS.current);
  });
}

// ---- The match in progress, saved names and settings ----------------------------------------

export function setCurrent(id, store = defaultStore()) {
  return attempt(() => {
    if (id === null || id === undefined) store.removeItem(KEYS.current);
    else store.setItem(KEYS.current, String(id));
  });
}

export function getCurrent(store = defaultStore()) {
  try {
    return store.getItem(KEYS.current) ?? null;
  } catch {
    return null;
  }
}

export function loadRoster(store = defaultStore()) {
  const names = readJSON(store, KEYS.roster, []);
  return Array.isArray(names) ? names.filter(name => typeof name === 'string') : [];
}

// Forget names (1.13.0): removes the saved name list, and nothing else (matches, settings, the ratings and tournament files stay).
export function forgetRoster(store = defaultStore()) {
  return attempt(() => store.removeItem(KEYS.roster));
}

// Keeps each name once, trimmed, and drops anything that is not a name.
export function saveRoster(names, store = defaultStore()) {
  return attempt(() => {
    const kept = [];
    for (const name of Array.isArray(names) ? names : []) {
      const trimmed = typeof name === 'string' ? name.trim() : '';
      if (trimmed !== '' && !kept.includes(trimmed)) kept.push(trimmed);
    }
    store.setItem(KEYS.roster, JSON.stringify(kept));
  });
}

export function loadSettings(store = defaultStore()) {
  const settings = readJSON(store, KEYS.settings, {});
  return isObject(settings) ? settings : {};
}

export function saveSettings(settings, store = defaultStore()) {
  return attempt(() => store.setItem(KEYS.settings, JSON.stringify(isObject(settings) ? settings : {})));
}

// The ratings file's text, or null (none saved, or the store cannot be read). winprob.js reads and checks it.
export function loadRatingsText(store = defaultStore()) {
  try {
    const text = store.getItem(KEYS.ratings);
    return typeof text === 'string' ? text : null;
  } catch {
    return null;
  }
}

export const saveRatingsText = (text, store = defaultStore()) => attempt(() => store.setItem(KEYS.ratings, String(text)));
export const removeRatingsText = (store = defaultStore()) => attempt(() => store.removeItem(KEYS.ratings));

// The tournament file's text, or null (none saved, or the store cannot be read). tournament.js reads and checks it.
export function loadTournamentText(store = defaultStore()) {
  try {
    const text = store.getItem(KEYS.tournament);
    return typeof text === 'string' ? text : null;
  } catch {
    return null;
  }
}

export const saveTournamentText = (text, store = defaultStore()) => attempt(() => store.setItem(KEYS.tournament, String(text)));
export const removeTournamentText = (store = defaultStore()) => attempt(() => store.removeItem(KEYS.tournament));

// ---- Packets ready on this device (packet mode, SPEC-partB 5.2) --------------------------------

// Each packet is kept under its own key with a short list in scorer.packets, so a scorer loads packets at home and scores
// with no signal at the venue. A packet is about 50 KB; browsers give a site about 5 MB, so past 4 MB of Skor's own
// storage (its scorer. keys, counted in characters) a save says the device is nearly full. Never a silent failure.
const PACKET_PREFIX = 'scorer.packet.';
export const NEARLY_FULL = 4 * 1024 * 1024;
export const NEARLY_FULL_TEXT = "This device's Skor storage is nearly full: remove old packets in New match, Packet, or save and delete old matches.";
export const STORAGE_FULL_TEXT = "This device's Skor storage is full, so the packet was not kept: remove old packets in New match, Packet, or save and delete old matches.";

// Characters held in Skor's own keys and their values, or null when the store cannot list its keys or be read.
export function storageUsed(store = defaultStore()) {
  try {
    if (typeof store.keys !== 'function') return null;
    let used = 0;
    for (const key of store.keys()) if (key.startsWith('scorer.')) used += key.length + String(store.getItem(key) ?? '').length;
    return used;
  } catch {
    return null;
  }
}

const textOrNull = value => (typeof value === 'string' ? value : null);
const countOf = value => (Number.isInteger(value) && value >= 0 ? value : 0);
// The list of packets ready on this device, oldest first: { id, name, setName, packetNumber, tossups, bonuses, source,
// fileName, loadedAt }. A damaged list reads as empty and a damaged line is left out.
export function listPackets(store = defaultStore()) {
  const list = readJSON(store, KEYS.packets, []);
  if (!Array.isArray(list)) return [];
  return list.filter(entry => isObject(entry) && typeof entry.id === 'string' && entry.id !== '').map(entry => ({
    id: entry.id, name: textOrNull(entry.name) ?? 'Packet', setName: textOrNull(entry.setName),
    packetNumber: Number.isInteger(entry.packetNumber) ? entry.packetNumber : null,
    tossups: countOf(entry.tossups), bonuses: countOf(entry.bonuses),
    source: textOrNull(entry.source), fileName: textOrNull(entry.fileName),
    loadedAt: Number.isFinite(entry.loadedAt) ? entry.loadedAt : null,
  }));
}

const newPacketId = now => `p${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// Keeps a packet read by packet.js, with where it came from ({ source: 'qbreader' | 'file' | 'docx', fileName }). A packet
// with the same name replaces the one kept before. { ok: true, id, nearlyFull } or { ok: false, error }: the packet goes
// first, so a refused write leaves the list as it was.
export function savePacket(packet, { source = null, fileName = null } = {}, store = defaultStore(), { id = null, now = Date.now() } = {}) {
  try {
    const key = id ?? newPacketId(now);
    const kept = { name: packet.name, setName: packet.setName ?? null, packetNumber: packet.packetNumber ?? null, source, fileName, loadedAt: now, tossups: packet.tossups, bonuses: packet.bonuses };
    const list = listPackets(store);
    const replaced = list.filter(entry => entry.name === packet.name);
    try {
      store.setItem(`${PACKET_PREFIX}${key}`, JSON.stringify(kept));
    } catch {
      return { ok: false, error: STORAGE_FULL_TEXT };
    }
    const entry = { id: key, name: kept.name, setName: kept.setName, packetNumber: kept.packetNumber, tossups: kept.tossups.length, bonuses: kept.bonuses.length, source, fileName, loadedAt: now };
    try {
      store.setItem(KEYS.packets, JSON.stringify([...list.filter(e => e.name !== packet.name), entry]));
    } catch {
      attempt(() => store.removeItem(`${PACKET_PREFIX}${key}`));
      return { ok: false, error: STORAGE_FULL_TEXT };
    }
    for (const old of replaced) if (old.id !== key) attempt(() => store.removeItem(`${PACKET_PREFIX}${old.id}`));
    const used = storageUsed(store);
    return { ok: true, id: key, nearlyFull: used !== null && used > NEARLY_FULL };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

// qbreader's set names as kept: { sets, fetchedAt }, or null when none are kept or they are damaged.
export function loadSetNames(store = defaultStore()) {
  const kept = readJSON(store, KEYS.qbsets, null);
  if (!isObject(kept) || !Array.isArray(kept.sets) || !kept.sets.every(name => typeof name === 'string')) return null;
  return { sets: kept.sets, fetchedAt: Number.isFinite(kept.fetchedAt) ? kept.fetchedAt : null };
}
export const saveSetNames = (sets, fetchedAt, store = defaultStore()) => attempt(() => store.setItem(KEYS.qbsets, JSON.stringify({ sets, fetchedAt })));

// A kept packet, checked again as packet.js reads one, with where it came from; null when there is none or it is damaged.
export function loadPacket(id, store = defaultStore()) {
  const kept = readJSON(store, `${PACKET_PREFIX}${id}`, null);
  if (!isObject(kept)) return null;
  const read = readPacket({ name: kept.name, tossups: kept.tossups, bonuses: kept.bonuses });
  if (!read.ok) return null;
  return { ...read.packet, setName: textOrNull(kept.setName), packetNumber: Number.isInteger(kept.packetNumber) ? kept.packetNumber : null,
    source: textOrNull(kept.source), fileName: textOrNull(kept.fileName), loadedAt: Number.isFinite(kept.loadedAt) ? kept.loadedAt : null };
}

// Remove: the packet and its line. A store that cannot be read or written comes back { ok: false, error }.
export function removePacket(id, store = defaultStore()) {
  return attempt(() => {
    const list = readJSON(store, KEYS.packets, []);
    store.removeItem(`${PACKET_PREFIX}${id}`);
    store.setItem(KEYS.packets, JSON.stringify((Array.isArray(list) ? list : []).filter(entry => entry?.id !== id)));
  });
}

// ---- Backup files ---------------------------------------------------------------------------

// A record saved before the trivia formats has none of these on its cycles, and derive() reads
// them (R28). Fields that are there are left alone.
function fillTriviaDefaults(cycle) {
  if (typeof cycle.format !== 'string') cycle.format = 'normal';
  if (typeof cycle.clue !== 'number') cycle.clue = 0;
  if (!Array.isArray(cycle.streak)) cycle.streak = [];
  if (cycle.eligible === undefined) cycle.eligible = null;
}

// A record saved before version 2 has no clock list, no times on its cycles and no clock rules, and the
// clock code reads them (v2 1.1). They read as the defaults: the clock never started, nothing stamped, no
// countdown and no limit on timeouts. Fields that are there are left alone.
function fillClockDefaults(match) {
  if (!Array.isArray(match.clock)) match.clock = [];
  match.rules.clock = { ...defaultClockRules(), ...(isObject(match.rules.clock) ? match.rules.clock : {}) };
  for (const cycle of match.cycles) {
    if (cycle.openedAt === undefined) cycle.openedAt = null;
    if (cycle.closedAt === undefined) cycle.closedAt = null;
  }
}

// A record saved before substitutions (v2 4) has no bench and no swap rules, and the line-up code reads them
// (v2 1.1). They read as the defaults: an empty bench, and no windows listed, so a swap never warns. A bench
// that is not a list reads as empty. Fields that are there are left alone.
function fillLineupDefaults(match) {
  for (const team of match.teams) if (!Array.isArray(team.bench)) team.bench = [];
  match.rules.subs = { ...defaultSubsRules(), ...(isObject(match.rules.subs) ? match.rules.subs : {}) };
}

// A record saved before protests and thrown-out questions (v2 5) has neither list on its cycles. They read as empty
// (a list that is not a list too). Lists that are there are left alone.
function fillProtestDefaults(match) {
  for (const cycle of match.cycles) {
    if (!Array.isArray(cycle.protests)) cycle.protests = [];
    if (!Array.isArray(cycle.thrownOut)) cycle.thrownOut = [];
  }
}

// Packet mode (1.14.0): a match's packet that does not read as a packet (a damaged or hand-edited file) is dropped, so the match
// opens and scores as buzzer mode with its words kept, never breaking a screen. A record with no packet is left alone.
// A sound packet is kept as readPacket cleans it (a bonus with no values gets the usual ten for each part), so the pane
// never meets a raw bonus it cannot read.
function fillPacketDefaults(match) {
  if (!Object.hasOwn(match, 'packet')) return;
  if (!soundPacket(match.packet)) { delete match.packet; return; }
  const read = readPacket({ tossups: match.packet.tossups, bonuses: match.packet.bonuses });
  match.packet.tossups = read.packet.tossups;
  match.packet.bonuses = read.packet.bonuses;
}

const unreadable = error => ({ ok: false, error });

// Reads a backup file's text, or a saved record: { ok: true, match } or { ok: false, error } with
// a sentence for the person. Checks the pieces a match cannot do without, fills the trivia, clock,
// substitution and protest fields an older record lacks, then runs derive() once, so a file that is JSON but not a scorer match is
// refused here and cannot crash a screen later.
export function parseBackup(text) {
  if (typeof text !== 'string' || text.trim() === '') return unreadable('There is nothing to read: the text is empty, so it is not valid JSON.');
  let match;
  try {
    match = JSON.parse(text);
  } catch {
    return unreadable('That is not a scorer backup: it is not valid JSON.');
  }
  if (!isObject(match)) return unreadable('That is not a scorer backup: it is not a match.');
  if (typeof match.id !== 'string' || match.id === '') return unreadable('That backup has no match id.');
  if (!isObject(match.rules)) return unreadable('That backup has no rules.');
  // A game has two teams; a buzzer session two to four (1.24.0).
  const teamsOk = Array.isArray(match.teams) && match.teams.every(isObject)
    && (match.teams.length === 2 || (match.session === true && match.teams.length >= 2 && match.teams.length <= 4));
  if (!teamsOk) return unreadable(match.session === true ? 'That backup does not have two to four teams.' : 'That backup does not have two teams.');
  if (!Array.isArray(match.cycles) || !match.cycles.every(isObject)) return unreadable('That backup has no list of cycles.');
  match.cycles.forEach(fillTriviaDefaults);
  fillClockDefaults(match);
  fillLineupDefaults(match);
  fillProtestDefaults(match);
  fillPacketDefaults(match);
  try {
    derive(match);
  } catch (error) {
    return unreadable(`That backup could not be read as a match (${messageOf(error)}).`);
  }
  return { ok: true, match };
}

// What to do with a loaded copy of a match, given the copy already saved: 'new' (none saved),
// 'same', 'incomingNewer' or 'existingNewer'. The higher rev is newer; with equal revs the later
// changedAt is, since undo hands back an older record whose rev can repeat (R27). 'same' needs both
// to match.
export function mergeDecision(existing, incoming) {
  if (!isObject(existing)) return 'new';
  const rev = match => Number(match?.rev) || 0;
  const changed = match => Number(match?.changedAt) || 0;
  if (rev(incoming) !== rev(existing)) return rev(incoming) > rev(existing) ? 'incomingNewer' : 'existingNewer';
  if (changed(incoming) === changed(existing)) return 'same';
  return changed(incoming) > changed(existing) ? 'incomingNewer' : 'existingNewer';
}

// Whether the saved copy is ahead of the one this tab last saved, meaning another tab has been
// saving the same match. Either side missing means there is nothing to compare.
export function detectForeignChange(lastSavedRev, storedMatch) {
  const stored = storedMatch?.rev;
  return Number.isFinite(stored) && Number.isFinite(lastSavedRev) && stored > lastSavedRev;
}

// The TD check page's tie rule (1.16.0, SPEC-partB 7.6), kept on the device so the TD picks it once. Null when none is kept
// or the store cannot be read; saving says whether it stuck, and the page works the same either way.
export function loadTdRule(store = defaultStore()) {
  try { return store.getItem(KEYS.tdRule); } catch { return null; }
}
export function saveTdRule(rule, store = defaultStore()) {
  try { store.setItem(KEYS.tdRule, String(rule)); return true; } catch { return false; }
}
