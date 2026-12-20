// D-72 test report scanner: every <testcase> becomes an id and a status, with no XML dependency.
// Id shape (A2): norm(classname) + '#' + norm(name), or norm(name) alone when classname is absent or empty,
// where norm trims and turns each whitespace run into '-'. Duplicates keep the worst status (A7).
// The caller (load/snapshot.ts) has already normalised BOM and line endings (D-38).
export type TestStatus = 'passed' | 'failed' | 'skipped';

const ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e],
  );
const attr = (attrs: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? unescapeXml(m[1] ?? m[2]) : undefined;
};
const norm = (s: string) => s.trim().replace(/\s+/g, '-');

/**
 * Phase 10 D-13: how a case ended, finer than TestStatus, for the red-first proof of `accord task-done`. `assertion` is a `<failure>` whose `type` is absent or names an assertion (`AssertionError`, `AssertionFailedError`,
 * `Assert.Equal() Failure`); `error` is every other `<failure>` type (`TypeError`, `SyntaxError`, a missing module) and every `<error>`. A type this cannot tell apart reads as `error`, which task-done only reports with a note and never refuses.
 */
export type FailureKind = 'passed' | 'skipped' | 'assertion' | 'error';
const RANK: Record<FailureKind, number> = { error: 3, assertion: 2, skipped: 1, passed: 0 };
const STATUS_OF: Record<FailureKind, TestStatus> = { error: 'failed', assertion: 'failed', skipped: 'skipped', passed: 'passed' };
const FAILURE = /<(failure|error)\b((?:[^>"']|"[^"]*"|'[^']*')*)/g; // no closing `>`: any `<failure` still counts, as scanJUnit always read it; a `>` inside a quoted value stays in the attributes

/** The worst kind of the `<failure>` and `<error>` elements of a case body, or undefined when it holds none. */
function failureOf(body: string): FailureKind | undefined {
  let worst: FailureKind | undefined;
  for (const m of body.matchAll(FAILURE)) {
    const type = m[1] === 'failure' ? attr(m[2], 'type') : undefined;
    const kind: FailureKind = m[1] === 'failure' && (type === undefined || /assert/i.test(type)) ? 'assertion' : 'error';
    if (worst === undefined || RANK[kind] > RANK[worst]) worst = kind;
  }
  return worst;
}

/**
 * One forward pass: the case regex is bounded by `>`, the body ends at the next `</testcase>` found by
 * indexOf, and the cursor jumps past it, so a megabyte report costs O(n). CDATA and comment bodies are
 * blanked first so a tag inside test output never counts as a case (T-03-11).
 */
function scanCases(text: string): Record<string, FailureKind> {
  const xml = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const out: Record<string, FailureKind> = {};
  const re = /<testcase\b([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const name = attr(m[1], 'name') ?? '';
    const cls = attr(m[1], 'classname');
    let kind: FailureKind = 'passed';
    if (m[2] !== '/') {
      const end = xml.indexOf('</testcase>', re.lastIndex);
      const body = xml.slice(re.lastIndex, end < 0 ? undefined : end);
      kind = failureOf(body) ?? (/<skipped\b/.test(body) ? 'skipped' : 'passed');
      if (end >= 0) re.lastIndex = end;
    }
    const id = cls === undefined || cls === '' ? norm(name) : `${norm(cls)}#${norm(name)}`;
    if (!Object.hasOwn(out, id) || RANK[kind] > RANK[out[id]]) out[id] = kind;
  }
  return out;
}

/** Every case of a JUnit report by id with its status; a case named twice keeps its worst (A7). */
export function scanJUnit(text: string): Record<string, TestStatus> {
  const out: Record<string, TestStatus> = {};
  for (const [id, kind] of Object.entries(scanCases(text))) out[id] = STATUS_OF[kind];
  return out;
}

/** Phase 10 D-13: every case of a JUnit report by id with how it ended, ids as scanJUnit builds them; a case named twice keeps its worst kind (error, then assertion, then skipped, then passed). */
export function scanJUnitFailures(text: string): Record<string, FailureKind> {
  return scanCases(text);
}
