// What the batched git readers share: how a list of paths is cut into command lines, and one parser for each of the two answers git gives them.
// A parser throws on any line it does not expect and never skips one, so the reader falls back to its per-ticket read instead of answering from half an answer.
import { FULL_SHA, FULL_SHA_SOURCE } from '@accord-dev/accord-core';

/** The line `git diff-tree --stdin -m --pretty=oneline` prints before the names that differ between one merge and one of its parents. */
const MERGE_HEADER = new RegExp(`^(${FULL_SHA_SOURCE}) \\(from (${FULL_SHA_SOURCE})\\)(?: |$)`);

/**
 * `items` in order, cut into chunks of one git call each: a chunk ends at `count` items or at `chars` characters, whichever comes first.
 * `textOf` gives an item as it stands on the command line, and each item also takes one separator. An item longer than `chars` is a chunk of its own.
 * Windows allows 32,767 characters for the whole command line; 24,000 for the paths leaves room for the rest of the line.
 */
export function chunks<T>(items: readonly T[], textOf: (item: T) => string, count = 200, chars = 24_000): T[][] {
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(chars) || chars < 1) throw new Error(`chunks: a chunk of ${count} items and ${chars} characters`);
  const parts: T[][] = [];
  let part: T[] = [];
  let used = 0;
  for (const item of items) {
    const length = textOf(item).length + 1;
    if (part.length > 0 && (part.length >= count || used + length > chars)) {
      parts.push(part);
      part = [];
      used = 0;
    }
    part.push(item);
    used += length;
  }
  if (part.length > 0) parts.push(part);
  return parts;
}

/** Reads `git log --format=%x01%H --name-only`: adds each commit to the set `into` holds for every name listed under it. `who` names the reader in an error. */
export function namesPerCommit(text: string, into: ReadonlyMap<string, Set<string>>, who: string): void {
  for (const record of text.split('\x01')) {
    const lines = record.split('\n').map((l) => l.replace(/\r$/, ''));
    const sha = lines[0].trim().toLowerCase();
    if (sha === '' && lines.every((l) => l === '')) continue;
    if (!FULL_SHA.test(sha)) throw new Error(`${who}: unexpected log line ${JSON.stringify(lines[0])}`);
    for (const name of lines.slice(1)) {
      if (name === '') continue;
      const commits = into.get(name);
      if (commits === undefined) throw new Error(`${who}: the log names a file nobody asked about: ${JSON.stringify(name)}`);
      commits.add(sha);
    }
  }
}

/**
 * Reads `git diff-tree --stdin -m -r --name-only --pretty=oneline`: adds `<merge> <parent>` to the set `into` holds for every name that differs between the two.
 *
 * With `asked`, the text is the NUL-separated form (`-z --always`) of one input line `<rev> <rev> <point>` for each of `asked.points`, in their order. Git
 * then answers each line with one block, headed `<rev> (from <point>)` when names differ and a bare `<rev>` when none does. A missing, extra or other
 * block throws, so a line git did not compare is never read as one with no difference. A name under a folder that has the name of an asked path is left out:
 * the pathspec lists it, but it is not that path.
 */
export function changedPerMergePair(text: string, into: ReadonlyMap<string, Set<string>>, who: string, asked?: { rev: string; points: readonly string[] }): void {
  let pair: string | undefined;
  let blocks = 0;
  for (const raw of text.split(asked === undefined ? '\n' : '\0')) {
    const line = asked === undefined ? raw.replace(/\r$/, '') : raw;
    if (line === '') continue;
    const pairs = into.get(line);
    if (pairs !== undefined) {
      if (pair === undefined) throw new Error(`${who}: a file name before any merge`);
      pairs.add(pair);
      continue;
    }
    const header = MERGE_HEADER.exec(line);
    if (asked !== undefined) {
      if (header === null && [...into.keys()].some((name) => line.startsWith(name + '/'))) continue;
      const point = asked.points[blocks++];
      const differs = header !== null && header[1] === asked.rev && header[2] === point;
      const same = header === null && point !== undefined && (line === asked.rev || line.startsWith(asked.rev + ' '));
      if (!differs && !same) throw new Error(`${who}: unexpected diff-tree line ${JSON.stringify(line)}`);
      pair = differs ? asked.rev + ' ' + point : undefined;
      continue;
    }
    if (header === null) throw new Error(`${who}: unexpected diff-tree line ${JSON.stringify(line)}`);
    pair = header[1] + ' ' + header[2];
  }
  if (asked !== undefined && blocks !== asked.points.length) throw new Error(`${who}: git answered ${blocks} of ${asked.points.length} comparisons`);
}
