import { expect, it } from 'vitest';

type Original = { k: number; none: boolean; findings: { n: number; severity: string; kind?: string; text: string; path?: string; line?: number; status?: string }[] }[];
type Score = {
  parseOriginal: (text: string) => Original;
};
const mod = async () => (await import(new URL('../../../scripts/pr-replay-score.mjs', import.meta.url).href)) as Score;

// ST-LN-60's review.md (the v1 record: `- <Severity> <n>: <text> — <path> <where>`), cut to what the cases need.
const V1 = [
  '# Review', '',
  '## Round 1',
  '- Should 1: step 5 sends a lane S comment fix through a fresh executor — packages/core/skills/accord/comments.md step 5',
  '- Nice 2: a `stop:` line from `accord worktree open <id> --continue` loses the request — packages/core/skills/accord/comments.md opening paragraph', '',
  '## Round 2',
  '- Nice 1: steps 3 and 4 give no order — packages/core/skills/accord/comments.md steps 3 and 4', '',
  '## Round 4',
  '- Should 1: step 1 sends a comment that reports a failure to `failure.md` — packages/core/skills/accord/comments.md step 1 against steps 2 to 4',
  '- Nice 2: the test asserts each part as a verbatim substring — packages/core/test/stage-skills.test.ts, the ST-LN-60 test', '',
  '## Round 5', '',
  'No findings', '',
  'verdict: converged', '',
].join('\n');

// ST-LN-26's and BUG-LN-3's review.md (the v2 record: `<Severity> <n> [<kind>]: <text> — <path>:<line> — fixed in <sha> | deferred`).
const V2 = [
  '## Round 1', '',
  'Should 1 [patch]: after a `stop:` line, `failure.md` step 2 asks for a report — packages/core/skills/shared/failure.md:22 — fixed in 577cae7',
  'Nice 4 [patch]: `accord tests skipped` names a baseline it never reads — packages/cli/src/commands/tests-skipped.ts:12 — deferred',
  'Nice 5 [intent-gap]: the owner decision on deletes is a ledger Ruling — accord/tickets/BUG-LN-3.md', '',
  '## Round 2', '',
  'Should 2 [patch]: the test builds 24 sandboxes — a text with a dash — and none of it names a path — fixed in cfe1e31 and 6469982', '',
  '## Round 3', '', 'No findings', '',
].join('\n');

it('risk:parsing parseOriginal reads a v1 review record: rounds, severities, texts and the path of each finding (D-21)', async () => {
  const { parseOriginal } = await mod();
  const rounds = parseOriginal(V1);
  expect(rounds.map((r) => r.k)).toEqual([1, 2, 4, 5]);
  expect(rounds[0].findings.map((f) => [f.severity, f.n, f.path])).toEqual([
    ['Should', 1, 'packages/core/skills/accord/comments.md'],
    ['Nice', 2, 'packages/core/skills/accord/comments.md'],
  ]);
  expect(rounds[0].findings[0].text).toBe('step 5 sends a lane S comment fix through a fresh executor');
  // A trailing comma after the path is not part of it.
  expect(rounds[2].findings[1].path).toBe('packages/core/test/stage-skills.test.ts');
  expect(rounds[3]).toEqual({ k: 5, findings: [], none: true });
});

it('risk:parsing parseOriginal reads a v2 record: kind, line, status, and no path when the last part is no file (D-21)', async () => {
  const { parseOriginal } = await mod();
  const rounds = parseOriginal(V2);
  const [a, b, c] = rounds[0].findings;
  expect(a).toMatchObject({ severity: 'Should', n: 1, kind: 'patch', path: 'packages/core/skills/shared/failure.md', line: 22, status: 'fixed' });
  expect(b).toMatchObject({ severity: 'Nice', n: 4, path: 'packages/cli/src/commands/tests-skipped.ts', line: 12, status: 'deferred' });
  // A record with no `— path` part: `accord/tickets/BUG-LN-3.md` is the path, with no status.
  expect(c).toMatchObject({ severity: 'Nice', n: 5, kind: 'intent-gap', path: 'accord/tickets/BUG-LN-3.md' });
  expect(c.status).toBeUndefined();
  // A finding whose last part is no path keeps the whole text and has none.
  expect(rounds[1].findings[0].path).toBeUndefined();
  expect(rounds[1].findings[0].status).toBe('fixed');
  expect(rounds[1].findings[0].text).toBe('the test builds 24 sandboxes — a text with a dash — and none of it names a path');
  expect(rounds[2]).toEqual({ k: 3, findings: [], none: true });
});

type Pkg = {
  packageLenses: (text: string) => { name: string; kind: string }[];
  packageCoverage: (text: string) => string[];
  securityTriggered: (text: string) => boolean;
  areasOf: (paths: string[]) => string[];
};
const pkgMod = async () => (await import(new URL('../../../scripts/pr-replay-score.mjs', import.meta.url).href)) as unknown as Pkg;

const PACKAGE = [
  '# Diff package a...b', 'Changed lines: 12', '',
  '## Coverage', '- README.md', '- docs/a.md', '- packages/cli/src/a.ts', '- packages/core/test/x.test.ts', '',
  '## Exempt from coverage', '- package-lock.json — lock file', '',
  '## Lenses',
  '### Lens intent (core)', 'dispatch accord-foreign-reviewer with lens intent', '', '- the sentence the change fails', '',
  '### Lens failure-paths (core)', 'dispatch accord-foreign-reviewer with lens failure-paths', '',
  '### Lens ui-copy (team)', 'dispatch accord-foreign-reviewer with lens ui-copy', '',
  '## Conventions', '- a rule', '',
].join('\n');

it('risk:parsing the package readers give its lenses in printed order, its required files and the areas of a large change (D-21)', async () => {
  const { packageLenses, packageCoverage, areasOf } = await pkgMod();
  expect(packageLenses(PACKAGE)).toEqual([{ name: 'intent', kind: 'core' }, { name: 'failure-paths', kind: 'core' }, { name: 'ui-copy', kind: 'team' }]);
  // Only the first `## Coverage` block counts, and the exempt files are not in it.
  expect(packageCoverage(PACKAGE)).toEqual(['README.md', 'docs/a.md', 'packages/cli/src/a.ts', 'packages/core/test/x.test.ts']);
  // Each top-level folder is an area and each packages/<name>/ is its own; a root file or a file directly in packages/ is its own area.
  expect(areasOf(['packages/cli/src/a.ts', 'packages/core/x/y.ts', 'packages/cli/b.ts', 'docs/a.md', 'README.md', 'packages/README.md', '.github/workflows/ci.yml']))
    .toEqual(['.github/', 'README.md', 'docs/', 'packages/README.md', 'packages/cli/', 'packages/core/']);
});

it('risk:parsing securityTriggered is true for anything but the "(none: no pattern matched)" line, a "cannot tell" line included (D-21)', async () => {
  const { securityTriggered } = await pkgMod();
  const doc = (line: string) => `# Diff package\n\n## Security triggers\n\n${line}\n\n## Matched hunks\n\n${line}\n`;
  expect(securityTriggered(doc('(none: no pattern matched)'))).toBe(false);
  expect(securityTriggered(doc('- child_process use at packages/cli/src/a.ts'))).toBe(true);
  expect(securityTriggered(doc('(cannot tell: the diff is binary)'))).toBe(true);
  // A package with no such section cannot say it is clean.
  expect(securityTriggered('# Diff package\n')).toBe(true);
});

it('risk:data-loss purposeOf takes the ticket title and its Intent section, and a body that lists commit subjects is told apart from a real one (D-21)', async () => {
  const { purposeOf, isCommitList } = (await import(new URL('../../../scripts/pr-replay-score.mjs', import.meta.url).href)) as unknown as {
    purposeOf: (t: string) => { title: string; text: string };
    isCommitList: (b: string) => boolean;
  };
  const ticket = ['---', 'id: "T-1"', 'title: "A \\"quoted\\" title"', '---', '', '## Intent', '<!-- At most five lines. -->', 'Why: a thing.', 'Success: it works.', '', '## Done when', 'x', ''].join('\n');
  expect(purposeOf(ticket)).toEqual({ title: 'A "quoted" title', text: 'Why: a thing.\nSuccess: it works.' });
  // A lane S ticket has Understood in place of Intent; a ticket with neither gives no text.
  expect(purposeOf('---\ntitle: "S"\n---\n\n## Understood\nOne change.\n\n## Done when\nx\n')).toEqual({ title: 'S', text: 'One change.' });
  expect(purposeOf('---\ntitle: "S"\n---\n')).toEqual({ title: 'S', text: '' });
  expect(isCommitList('- **claim: T-1**\n- **intent: T-1 written**\n- **review: T-1 round 1**\n')).toBe(true);
  expect(isCommitList('This fixes the gate.\n\n- one\n- two\n')).toBe(false);
});
