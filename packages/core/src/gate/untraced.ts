// #466 R1-R4: gate.test-untraced at Done. An untraced report case whose class name (the text before the first `#`, backslashes read as
// `/`) is the exact path of a repository file the ticket's branch does not change came with the default branch: it is one warning
// (gate.test-untraced-default, no cut-off), never an error. A case of a file the branch changes is the ticket's own and stays an error, and a
// case whose class name is no file stays an error that says how to baseline it. Without host facts the answer is today's.
import { normaliseKey } from '../load/snapshot.js';
import { namedTestIds, UNTRACED, untracedTests } from '../lint/tests.js';
import { markedIds, TESTS_BASELINE } from '../lint/baseline-blocks.js';
import { parseBaseline } from '../load/work.js';
import { reportLoaded, reportPath } from './done.js';
import { laneTicket } from './work.js';
import type { GateDraft, GateRule } from './rules.js';
import type { RepoSnapshot } from '../model/snapshot.js';

const BASELINE_FILE = TESTS_BASELINE;

export const UNMAPPED_HINT =
  "; its class name is no file of this repository, so the gate cannot tell whether it came with the default branch: if it did, add it to the baseline with accord tests baseline --from-default-branch --include-unmapped, which takes --yes only on the owner's yes (plan-baseline.md)";

export const UNTRACED_DEFAULT = (ids: readonly string[]): string => {
  const shown = ids.slice(0, 5).join(', ') + (ids.length > 5 ? ', ...' : '');
  const tail =
    'trace each with @test: or risk:, or add them to the baseline with accord tests baseline --from-default-branch, which takes --yes only on the owner\'s yes (plan-baseline.md)';
  return ids.length === 1
    ? `1 untraced test case came with the default branch: this branch does not change its test file, so it does not block Done (${shown}); ${tail}`
    : `${ids.length} untraced test cases came with the default branch: this branch does not change their test files, so they do not block Done (${shown}); ${tail}`;
};

export const BRANCH_ONLY = (id: string, base: string): string =>
  `test "${id}" is named by no scenario's @test: and carries no risk:, and its line in ${BASELINE_FILE} is not on the default branch (merge base ${base.slice(0, 7)}): under tests.baseline: strict a baseline line counts at Done only once it is on the default branch`;

export const BASELINED_OWN = (id: string, file: string): string =>
  `test "${id}" is under a "# from the default branch" line this branch added to ${BASELINE_FILE}, but this branch changes its test file ${file}, so it is the ticket's own case: remove its line and trace it with @test: or risk:`;

export const FACTS_UNREAD = (error: string): string =>
  `git could not read what gate.test-untraced needs from this branch (its uncommitted paths and ${BASELINE_FILE} at the merge base with the default branch): ${error}; fix that and run accord gate done again`;

/** The repository file a report case id names: the text before the first `#`, `\` read as `/`, one leading `./` dropped; undefined when the id has no `#`. */
export function caseFile(id: string): string | undefined {
  const at = id.indexOf('#');
  if (at < 0) return undefined;
  const file = id.slice(0, at).replaceAll('\\', '/');
  return file.startsWith('./') ? file.slice(2) : file;
}

/** R1, R2: own = the file is touched by the branch; fromDefault = the file is in the tree and untouched; unmapped = the class name is no file of the tree. Order is kept. */
export function splitUntraced(
  ids: readonly string[],
  tree: ReadonlySet<string>,
  touched: ReadonlySet<string>,
): { own: string[]; fromDefault: string[]; unmapped: string[] } {
  const out = { own: [] as string[], fromDefault: [] as string[], unmapped: [] as string[] };
  for (const id of ids) {
    const file = caseFile(id);
    if (file !== undefined && touched.has(file)) out.own.push(id);
    else if (file !== undefined && tree.has(file)) out.fromDefault.push(id);
    else out.unmapped.push(id);
  }
  return out;
}

type Facts =
  | { error: string }
  | { touched: ReadonlySet<string>; base: string; baselineAtBase: string | null; baselineNow: string | null };

/** The host's facts for the ticket; undefined when it read none (today's answer stands). */
function factsOf(snapshot: RepoSnapshot, id: string): Facts | undefined {
  const fact = snapshot.branchFacts !== undefined && Object.hasOwn(snapshot.branchFacts, id) ? snapshot.branchFacts[id] : undefined;
  if (fact === undefined || 'error' in fact || fact.untracedFacts === undefined) return undefined;
  const u = fact.untracedFacts;
  if ('error' in u) return { error: u.error };
  return {
    touched: new Set([...fact.changes.map((c) => c.path), ...u.uncommitted]),
    base: fact.base,
    baselineAtBase: u.baselineAtBase,
    baselineNow: u.baselineNow,
  };
}

/** The report path when the ticket is a lane ticket whose report loaded; undefined otherwise (the rule is silent). */
function activeReport(snapshot: RepoSnapshot, id: string): string | undefined {
  const report = reportPath(snapshot);
  return laneTicket(snapshot, id) === undefined || report === undefined || !reportLoaded(snapshot) ? undefined : normaliseKey(report);
}

/** Spec §9 at Done: the warning lint gives becomes an error for a lane ticket, except for the cases that came with the default branch (#466). */
export const testUntracedAtDone: GateRule['check'] = (snapshot, id) => {
  const file = activeReport(snapshot, id);
  if (file === undefined) return [];
  const ids = untracedTests(snapshot);
  const facts = factsOf(snapshot, id);
  if (facts === undefined) return ids.map((t) => ({ file, reason: UNTRACED(t) }));
  if ('error' in facts) return [...ids.map((t) => ({ file, reason: UNTRACED(t) })), { file: BASELINE_FILE, reason: FACTS_UNREAD(facts.error) }];
  const { untraced, branchOnly } = untracedWith(snapshot, facts);
  const { own, unmapped } = splitUntraced(untraced, new Set(snapshot.tree), facts.touched);
  const ownSet = new Set(own);
  const unmappedSet = new Set(unmapped);
  const cases = untraced
    .filter((t) => ownSet.has(t) || unmappedSet.has(t))
    .map((t) => ({ file, reason: (branchOnly.has(t) ? BRANCH_ONLY(t, facts.base) : UNTRACED(t)) + (unmappedSet.has(t) ? UNMAPPED_HINT : '') }));
  return [...cases, ...ownBaselined(snapshot, facts)];
};

/**
 * #466 R13: the untraced ids under the setting. Flexible counts every line of the working-tree baseline. Strict counts only the ids that are also in the file at the merge base (a
 * file absent there is an empty baseline); an id only the branch lists is untraced again and is named in `branchOnly`.
 */
function untracedWith(snapshot: RepoSnapshot, facts: Extract<Facts, { touched: ReadonlySet<string> }>): { untraced: string[]; branchOnly: Set<string> } {
  if (snapshot.config?.tests?.baseline !== 'strict' || snapshot.testsBaseline === undefined) return { untraced: untracedTests(snapshot), branchOnly: new Set() };
  const atBase = new Set(parseBaseline(facts.baselineAtBase ?? ''));
  const effective = snapshot.testsBaseline.filter((x) => atBase.has(x));
  const untraced = untracedTests({ ...snapshot, testsBaseline: effective });
  const listed = new Set(snapshot.testsBaseline);
  return { untraced, branchOnly: new Set(untraced.filter((x) => listed.has(x))) };
}

/**
 * #466 R19, flexible only: a case listed under a marker line this branch added, that is in the report, that no `@test:` names and that carries no `risk:`, and
 * whose test file the branch changes, is the ticket's own case: the marked line may not exempt it. Lines at the merge base, and lines under no marker, are not looked at.
 */
function ownBaselined(snapshot: RepoSnapshot, facts: Extract<Facts, { touched: ReadonlySet<string> }>): GateDraft[] {
  if (snapshot.config?.tests?.baseline === 'strict' || facts.baselineNow === null) return [];
  const atBase = new Set(parseBaseline(facts.baselineAtBase ?? ''));
  const named = namedTestIds(snapshot);
  const out: GateDraft[] = [];
  for (const id of markedIds(facts.baselineNow)) {
    const file = caseFile(id);
    if (atBase.has(id) || snapshot.tests === undefined || !Object.hasOwn(snapshot.tests, id) || named.has(id) || id.includes('risk:')) continue;
    if (file !== undefined && facts.touched.has(file)) out.push({ file: BASELINE_FILE, reason: BASELINED_OWN(id, file) });
  }
  return out;
}

/** #466 OQ-1, R3: one warning per run for the untraced cases of files the branch does not change. */
export const testUntracedDefault: GateRule['check'] = (snapshot, id) => {
  const file = activeReport(snapshot, id);
  const facts = file === undefined ? undefined : factsOf(snapshot, id);
  if (file === undefined || facts === undefined || 'error' in facts) return [];
  const { fromDefault } = splitUntraced(untracedWith(snapshot, facts).untraced, new Set(snapshot.tree), facts.touched);
  return fromDefault.length === 0 ? [] : [{ file, reason: UNTRACED_DEFAULT(fromDefault) }];
};
