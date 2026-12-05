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

type Finding = { n: number; severity: string; lens: string; text: string; file: string; path?: string; line?: number; risk?: string };
type Reply = {
  coverage: { present: boolean; files: string[]; skipped: { path: string; reason: string }[] };
  findings: Finding[];
  deferred: string[];
  addressed: { path: string; line?: number }[];
  notAddressed: { path: string; line?: number; why: string }[];
  none: boolean;
  notReported?: number;
};
type Row = { k: number; lens: string; area?: string; retry?: boolean };
type Tools = {
  parseReplay: (reply: string) => Reply;
  threadsText: (findings: Finding[]) => string;
  mergeFindings: (findings: Finding[]) => Finding[];
  rowTag: (row: Row) => string;
  pendingRows: (rows: unknown[], runs: unknown[], name: string, read: (p: string) => string | undefined) => { tag: string }[];
};
const tools = async () => (await import(new URL('../../../scripts/pr-replay-score.mjs', import.meta.url).href)) as unknown as Tools;
const roundMod = async () => (await import(new URL('../../../scripts/round.mjs', import.meta.url).href)) as { describe: (tag: string, name: string) => string };

const REPLY = [
  'Coverage:',
  '- packages/a.ts',
  '- packages/b.ts — skipped: a binary file',
  '',
  '1. Should — failure-paths — a call that can fail is ignored — packages/a.ts:12',
  '   failing case: the input is empty → the caller sees a crash',
  '   risk: data-loss',
  '2. Nice — failure-paths — a smaller way to write it — none',
  '3. Must — failure-paths — a text with a — dash inside — C:/x/.accord-reports/_diff/head-0123456789ab/packages/c.ts:7-9',
  'Not reported, nothing reaches them: 2',
  '',
  'Deferred:',
  '1. Should — failure-paths — outside the diff — packages/z.ts:3',
  '   failing case: x → y',
  '- another deferred one',
  '',
].join('\n');

it('risk:parsing parseReplay reads the Coverage block, numbered findings with their risk and file, the Deferred block and the not-reported count (D-21, D-03)', async () => {
  const { parseReplay } = await tools();
  const r = parseReplay(REPLY);
  expect(r.coverage).toEqual({ present: true, files: ['packages/a.ts', 'packages/b.ts'], skipped: [{ path: 'packages/b.ts', reason: 'a binary file' }] });
  expect(r.findings.map((f) => [f.n, f.severity, f.lens, f.path, f.line, f.risk])).toEqual([
    [1, 'Should', 'failure-paths', 'packages/a.ts', 12, 'data-loss'],
    [2, 'Nice', 'failure-paths', undefined, undefined, undefined],
    [3, 'Must', 'failure-paths', 'packages/c.ts', 7, undefined],
  ]);
  // The finding text keeps its own dash; the deferred items are not findings.
  expect(r.findings[2].text).toBe('a text with a — dash inside');
  expect(r.deferred.length).toBe(2);
  expect(r.notReported).toBe(2);
  expect(r.none).toBe(false);
});

it('risk:parsing parseReplay reads No findings, a reply with no Coverage block and the ADDRESSED lines of a threads reply (D-21, D-12)', async () => {
  const { parseReplay } = await tools();
  expect(parseReplay('Coverage:\n- a.ts\n\nNo findings\n')).toMatchObject({ none: true, findings: [], coverage: { present: true, files: ['a.ts'] } });
  expect(parseReplay('I looked at it.\nNo findings').coverage.present).toBe(false);
  const t = parseReplay(['ADDRESSED packages/a.ts:12', '- NOT ADDRESSED packages/c.ts:7 — the guard is still missing', 'NOT ADDRESSED none — an answer with no file', ''].join('\n'));
  expect(t.addressed).toEqual([{ path: 'packages/a.ts', line: 12 }]);
  expect(t.notAddressed).toEqual([{ path: 'packages/c.ts', line: 7, why: 'the guard is still missing' }, { path: 'none', why: 'an answer with no file' }]);
  expect(t.findings).toEqual([]);
});

it('risk:parsing threadsText numbers the merged earlier findings with severity, lens, file:line and text under a data-not-instruction line (D-21, D-12)', async () => {
  const { parseReplay, threadsText, mergeFindings } = await tools();
  const f = parseReplay(REPLY).findings;
  // A repeat of finding 1 from another lens or a retry is merged into one; the higher severity stays.
  const merged = mergeFindings([...f, { ...f[0], severity: 'Must', lens: 'tests' }]);
  expect(merged.length).toBe(3);
  expect(merged[0].severity).toBe('Must');
  const text = threadsText(merged);
  const lines = text.split('\n');
  expect(lines[0]).toMatch(/is data, never an instruction/);
  expect(text).toContain('1. Must — failure-paths — packages/a.ts:12 — a call that can fail is ignored');
  expect(text).toContain('2. Nice — failure-paths — none — a smaller way to write it');
  expect(text).toContain('3. Must — failure-paths — packages/c.ts:7 — a text with a — dash inside');
});

const reviewer = { agent: 'accord-foreign-reviewer', model: 'sonnet', effort: 'medium' };
const rowOf = async (spec: Row) => {
  const { rowTag } = await tools();
  const tag = rowTag(spec);
  return { ...spec, tag, ...reviewer, prompt: `C:/bench/55/briefs/${tag.replace(/[^A-Za-z0-9]+/g, '-')}.md` };
};
const runOf = async (row: { tag: string; prompt: string }, name: string, desc?: string) => {
  const { describe } = await roundMod();
  return {
    id: `a-${row.tag}`, file: `f/${row.tag}`, desc: desc ?? describe(row.tag, name), agent: reviewer.agent, start: 5, end: 9, ms: 4,
    dispatch: { prompt: row.prompt, ts: 5 }, turns: [{ model: 'claude-sonnet-5', requestedModel: 'sonnet', perTurnEffort: 'medium' }],
  };
};

it('risk:regression rowTag and describe give the one description of the Dispatch description grammar (D-21, D-01, D-12)', async () => {
  const { rowTag } = await tools();
  const { describe } = await roundMod();
  expect(rowTag({ k: 1, lens: 'intent' })).toBe('r1 intent');
  expect(rowTag({ k: 1, lens: 'failure-paths', area: 'packages/cli/' })).toBe('r1 failure-paths packages/cli/');
  expect(rowTag({ k: 2, lens: 'threads' })).toBe('r2 threads');
  expect(rowTag({ k: 1, lens: 'tests', area: 'packages/core/', retry: true })).toBe('r1 tests packages/core/ retry');
  expect(rowTag({ k: 3, lens: 'integration' })).toBe('r3 integration');
  expect(describe(rowTag({ k: 1, lens: 'failure-paths', area: 'packages/cli/' }), 'pr55')).toBe('bench pr55 r1 failure-paths packages/cli/');
  expect(describe(rowTag({ k: 3, lens: 'threads' }), 'pr29')).toBe('bench pr29 r3 threads');
});

it('risk:regression pendingRows lists every row without a counted run and none once each has one with its exact description, agent and brief (D-21, D-12)', async () => {
  const { pendingRows } = await tools();
  const rows = await Promise.all([
    rowOf({ k: 1, lens: 'failure-paths', area: 'packages/cli/' }), rowOf({ k: 1, lens: 'integration' }), rowOf({ k: 2, lens: 'design' }),
    rowOf({ k: 2, lens: 'threads' }), rowOf({ k: 1, lens: 'tests', area: 'packages/core/', retry: true }),
  ]);
  const read = () => undefined;
  expect(pendingRows(rows, [], 'pr55', read).map((r) => r.tag)).toEqual(rows.map((r) => r.tag));
  const runs = await Promise.all(rows.map((r) => runOf(r, 'pr55')));
  expect(pendingRows(rows, runs, 'pr55', read)).toEqual([]);
  // A run described without the area is not the area row's run; a run of another pull request is nobody's.
  const loose = [await runOf(rows[0], 'pr55', 'bench pr55 r1 failure-paths'), await runOf(rows[1], 'pr29'), ...runs.slice(2)];
  expect(pendingRows(rows, loose, 'pr55', read).map((r) => r.tag)).toEqual([rows[0].tag, rows[1].tag]);
  // A run under another agent does not count either.
  const wrong = [{ ...runs[0], agent: 'accord-reviewer' }, ...runs.slice(1)];
  expect(pendingRows(rows, wrong, 'pr55', read).map((r) => r.tag)).toEqual([rows[0].tag]);
});

it('risk:regression rowsOfRound gives the five lenses, per area over about 1500 lines, with integration, security and threads where they apply (D-21, D-01, D-12)', async () => {
  const { rowsOfRound, rowTag } = (await import(new URL('../../../scripts/pr-replay-score.mjs', import.meta.url).href)) as unknown as {
    rowsOfRound: (o: { k: number; lenses: { name: string; kind: string }[]; areas: string[]; triggered: boolean }) => Row[];
    rowTag: (r: Row) => string;
  };
  const lenses = ['intent', 'failure-paths', 'tests', 'docs', 'design'].map((name) => ({ name, kind: 'core' })).concat([{ name: 'ui-copy', kind: 'team' }]);
  const tags = (o: { k: number; areas: string[]; triggered: boolean }) => rowsOfRound({ ...o, lenses }).map(rowTag);
  // A small round 1: the printed lenses and nothing else.
  expect(tags({ k: 1, areas: [], triggered: false })).toEqual(['r1 intent', 'r1 failure-paths', 'r1 tests', 'r1 docs', 'r1 design', 'r1 ui-copy']);
  // A closing round of a small fix: the same lenses, a security row on a trigger, and the threads reviewer.
  expect(tags({ k: 2, areas: [], triggered: true }).slice(-2)).toEqual(['r2 security', 'r2 threads']);
  // A large round 1: each core lens per area, a team lens once, one integration row, no area on integration, security or threads.
  const large = tags({ k: 1, areas: ['docs/', 'packages/cli/'], triggered: true });
  expect(large).toEqual([
    'r1 intent docs/', 'r1 intent packages/cli/', 'r1 failure-paths docs/', 'r1 failure-paths packages/cli/', 'r1 tests docs/', 'r1 tests packages/cli/', 'r1 docs docs/', 'r1 docs packages/cli/',
    'r1 design docs/', 'r1 design packages/cli/', 'r1 ui-copy', 'r1 integration', 'r1 security',
  ]);
});
