// ST-LN-59 D-07: the executor's report file, read as lines. `accord brief` prints REPORT_CONTRACT under its `Report file:` line, and `accord task-done` joins
// reportReasons(text) to its refusal reasons, so the brief and the check name one set of keys. The check proves the lines are there, not that they are true;
// the reviewer and the verifier stay the check on that (CONTEXT Ruling). Pure: the file read and HEAD's author time are the host's.

/** The lines `accord brief` prints under `Report file:` (D-07, D-18): the keys `reportReasons` reads, so an executor of every runtime meets them before task-done does. */
export const REPORT_CONTRACT = [
  'Write this file as your last step, after your last commit. It holds these two lines:',
  'red reason: <the behaviour the failing test showed missing, not an error in the test>',
  'self-review: missing: <...>; extra: <...>; misread: <...>',
  'A self-review part with nothing to say is none. A task with no red test of its own (its test came with an earlier task, or every scenario is @ui)',
  'writes red reason: no red test — <why>; a bare none is refused. accord task-done refuses the task without both lines.',
  '',
].join('\n');

/**
 * Phase 8.5 D-02, D-19: the lines `accord brief --fix` prints under its `Report file:` line, the fix report `.accord-reports/<id>/fix-<k>.md`. It holds the task report's two keys and
 * the two a fix adds: `commits:` and one `places checked:` line per finding, the line `accord round` reads back before it lets a finding be recorded fixed. It holds no test-only line:
 * that belongs to `--test-only` of the brief (stage-skills.test.ts pins it).
 */
export const FIX_REPORT_CONTRACT = [
  'Write this file as your last step, after your last commit. It holds these lines:',
  'commits: <sha> <subject>, ...',
  'red reason: <the behaviour the failing test showed missing, not an error in the test>',
  'self-review: missing: <...>; extra: <...>; misread: <...>',
  'places checked: <n>: <path>[:<line>], ... (one line per finding, <n> its number in ## Findings above)',
  "accord round refuses the next round while a fixed finding's checked: places are in no fix report.",
  '',
].join('\n');

/**
 * D-14: FIX_REPORT_CONTRACT with its `places checked:` line naming the finding by round and number, and from cycle 2 by its cycle too (`<r>.<n> cycle <c>`, the number filled in), the form
 * `accord record mark ... fixed` reads for a ticket claimed at or after FIX_REPORT_KEY_FROM. FIX_REPORT_CONTRACT itself stays as it is: a ticket claimed earlier is given it byte for byte.
 */
export function fixReportContract(cycle: number): string {
  const key = cycle >= 2 ? `<r>.<n> cycle ${cycle}` : '<r>.<n>';
  return FIX_REPORT_CONTRACT.replace(
    'places checked: <n>: <path>[:<line>], ... (one line per finding, <n> its number in ## Findings above)',
    `places checked: ${key}: <path>[:<line>], ... (one line per finding, <r>.<n> its number in ## Findings above)`,
  );
}

const PARTS = ['missing:', 'extra:', 'misread:'] as const;
// One linear pass over a line; the lookbehind keeps `dismissing:` from reading as `missing:`.
const PART_KEY = /(?<![A-Za-z])(missing|extra|misread):/g;

/** The first line that starts, after leading spaces, with `key`; its text after the key, or undefined when no line does. trim() also drops a BOM and the CR of CRLF. */
function lineValue(text: string, key: string): string | undefined {
  for (const raw of text.split('\n')) {
    const line = raw.trimStart();
    if (line.startsWith(key)) return line.slice(key.length).trim();
  }
  return undefined;
}

/** `value` without the characters of `drop` at either end: a loop, so a long run of them costs one pass (a backtracking expression would cost a pass per start). */
function stripEdges(value: string, drop: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && drop.includes(value[start])) start++;
  while (end > start && drop.includes(value[end - 1])) end--;
  return value.slice(start, end);
}

/** The value as compared: no edge spaces or full stops, lower case. */
const plain = (value: string): string => stripEdges(value, ' \t.').toLowerCase();

// The slots the contract (and executor.md's report block) print, lower case: one left anywhere in a value is unfilled. Any other `<word>` is real text a reason may name, such as
// command syntax (`accord brief <id> <n>`), an HTML tag (`<details>`) or a review id (`review <r>.<n>`); a value that is nothing but a `<…>` is refused on its own (placeholder).
const SLOTS = ['<why>', '<...>', '<…>', '<the behaviour the failing test showed missing, not an error in the test>'];
const hasSlot = (v: string): boolean => SLOTS.some((s) => v.includes(s));

/** The template's own placeholder (`<...>`), an unfilled slot anywhere, `TBD`, `-` and an empty text name nothing. */
function placeholder(value: string): boolean {
  const v = plain(value);
  return v === '' || v === '-' || v === 'tbd' || (v.startsWith('<') && v.endsWith('>')) || hasSlot(v);
}

/** `none` and `n/a` also say nothing about the behaviour a red test showed missing, nor does `no red test` with no reason after it. */
function emptyReason(value: string): boolean {
  const v = plain(value);
  const bareNoRed = v.startsWith('no red test') && stripEdges(v.slice('no red test'.length), ' \t.:;,—–-') === '';
  return placeholder(value) || v === 'none' || v === 'n/a' || bareNoRed;
}

/** The text after each of `missing:`, `extra:` and `misread:` in a self-review value, up to the next key; a key that is absent is not in the map. */
function partsOf(value: string): Map<string, string> {
  const found = [...value.matchAll(PART_KEY)];
  const parts = new Map<string, string>();
  found.forEach((m, i) => {
    const key = m[1] + ':';
    if (parts.has(key)) return; // the first of a repeated key counts
    const end = i + 1 < found.length ? found[i + 1].index : value.length;
    parts.set(key, stripEdges(value.slice(m.index + m[0].length, end), ' \t;'));
  });
  return parts;
}

/**
 * The reasons an executor report does not hold what task-done needs: a `red reason:` line naming the behaviour the failing test showed missing, and a `self-review:`
 * line with `missing:`, `extra:` and `misread:` each followed by text (`none` is text). Empty when both are there. The first line of each key is read.
 */
export function reportReasons(text: string): string[] {
  const out: string[] = [];
  const red = lineValue(text, 'red reason:');
  if (red === undefined || emptyReason(red)) {
    out.push('the executor report has no "red reason:" line naming the behaviour the red test showed missing');
  }
  const self = lineValue(text, 'self-review:');
  if (self === undefined) {
    out.push('the executor report has no "self-review:" line');
  } else {
    const parts = partsOf(self);
    for (const key of PARTS) {
      const part = parts.get(key);
      if (part === undefined) out.push(`the executor report's "self-review:" line lacks "${key}"`);
      else if (placeholder(part)) out.push(`the executor report's "self-review:" line has no text after "${key}"`);
    }
  }
  return out;
}
