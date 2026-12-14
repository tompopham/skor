// The shape of one report item (title, fix, detail) and the small wording helpers the checks share. Every problem the
// report lists is one item in the same three parts, so a TD can read down the bold words and the "Fix:" lines alone.

import { joinAnd } from './util.js';
import { collator } from './td-check-read.js';

// `kind` counts the item in the line at the top of the report (td-check-report.js KINDS); `title` is the problem in a few
// words (bold on the page); `fix` is what to do, starting "Fix:" ("No fix needed:" for a name YellowFruit will match on
// its own); `detail` is the file's name (not its path, as YellowFruit's own Import Preview shows it) and what YellowFruit
// will do (small print on the page). `extra` adds the fields the checks and the page work from (round, teams, files...).
// The page and Copy report both build their words from these, so they agree.
export const item = (kind, title, fix, detail, extra = {}) => ({ kind, title, fix, detail, ...extra });

// An item as plain text, its three parts on three lines.
export const textOf = entry => [entry.title, entry.fix, entry.detail].join('\n');

export const fileName = path => String(path).split('/').at(-1);

export function joinOr(items) {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`;
}

// Up to three file names, then how many more, as the start of a sentence: "R01 x.qbj has a team called "A"." or
// "3 games have a team called "A": a.qbj, b.qbj and c.qbj." `what` is "a team called "A"".
export function filesHave(paths, what) {
  const names = [...paths].sort(collator.compare).map(fileName);
  if (names.length === 1) return `${names[0]} has ${what}.`;
  const shown = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return `${names.length} games have ${what}: ${joinAnd(shown)}.`;
}

// File names, with their folder when two in one item have the same name ("Round 1/R01 A v B.qbj and Round 2/R01 A v B.qbj").
export function namedFiles(paths) {
  const plain = paths.map(fileName);
  return joinAnd(new Set(plain).size < plain.length ? paths.map(path => String(path).split('/').slice(-2).join('/')) : plain);
}
