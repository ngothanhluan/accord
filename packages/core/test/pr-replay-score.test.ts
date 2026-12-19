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

it('risk:regression a team lens labelled team:<name> keeps its label through packageLenses, rowTag and parseReplay, apart from the core lens (RVT-03)', async () => {
  const { packageLenses } = await pkgMod();
  const { rowTag, parseReplay } = await tools();
  const pkg = [
    '## Lenses',
    '### Lens tests (core)', 'dispatch accord-foreign-reviewer with lens tests', '', '- a core check', '',
    '### Lens team:tests (team)', 'on_finding: ask, kept on each finding; paths: every change; dispatch accord-foreign-reviewer with lens team:tests', '', '- a team check', '',
  ].join('\n');
  expect(packageLenses(pkg)).toEqual([{ name: 'tests', kind: 'core' }, { name: 'team:tests', kind: 'team' }]);
  expect(rowTag({ k: 1, lens: 'team:tests' })).toBe('r1 team:tests');
  expect(rowTag({ k: 1, lens: 'team:tests' })).not.toBe(rowTag({ k: 1, lens: 'tests' }));
  const reply = parseReplay('Coverage:\n- src/a.ts\n\n1. Must — team:tests — the case is not covered — src/a.ts:3\n');
  expect(reply.findings.map((f) => [f.lens, f.path, f.line])).toEqual([['team:tests', 'src/a.ts', 3]]);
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

it('risk:regression the replay records a coverage check as pass only when no file was skipped (review WR-05)', async () => {
  const { coverageStatus } = (await import(new URL('../../../scripts/pr-replay.mjs', import.meta.url).href)) as unknown as {
    coverageStatus: (r: { ok: boolean; status: number; out: string; err?: string }) => { status: string; skipped?: string[]; missing?: string[] };
  };
  expect(coverageStatus({ ok: true, status: 0, out: 'coverage check passed: 2 of 2 files read, 0 skipped\n' })).toEqual({ status: 'pass', skipped: [] });
  const skips = coverageStatus({ ok: true, status: 0, out: 'coverage check passed: 0 of 2 files read, 2 skipped\nskipped: a.ts — too long\nskipped: b.ts — too long\n' });
  expect(skips).toEqual({ status: 'read with skips', skipped: ['a.ts — too long', 'b.ts — too long'] });
  expect(coverageStatus({ ok: false, status: 1, out: 'fail: missing coverage: a.ts, b.ts\n' })).toMatchObject({ status: 'miss', missing: ['a.ts', 'b.ts'] });
});

it('risk:parsing parseReplay skips blank lines between Coverage: and the first item, and still ends the block at a blank line after an item (review IN-05)', async () => {
  const { parseReplay } = await tools();
  expect(parseReplay('Coverage:\n\n- a.ts\n- b.ts\n\nNo findings\n')).toMatchObject({ none: true, coverage: { present: true, files: ['a.ts', 'b.ts'] } });
  expect(parseReplay('Coverage:\n\n- a.ts\n\n- b.ts\n').coverage.files).toEqual(['a.ts']);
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

type Share = { unchanged: number; total: number };
type PrScore = {
  pr: number;
  ticket: string;
  scored: boolean;
  rounds: {
    k: number;
    replay: { findings: { Must: number; Should: number; Nice: number; total: number }; deferred: number; addressed: number; notAddressed: number; coverageMisses: number; retries: number; didNotRead: number; tokens: number; minutes: number; rows: number };
    original?: { findings: { Must: number; Should: number; Nice: number; total: number } };
  }[];
  replayShare: Share;
  originalShare: Share;
  proxy: { hit: number; of: number };
  exercised: Record<string, number>;
};
type Scoring = {
  parseOriginal: (text: string) => Original;
  unchangedShare: (rounds: { k: number; findings: { path?: string }[] }[], changedByRound: Record<number, string[]>) => Share;
  scorePr: (state: unknown) => PrScore;
  reportText: (scores: PrScore[]) => string;
};
const scoring = async () => (await import(new URL('../../../scripts/pr-replay-score.mjs', import.meta.url).href)) as unknown as Scoring;

it('risk:calculation unchangedShare counts rounds 2 and later, by path, and leaves a finding with no path out of both numbers (D-21)', async () => {
  const { unchangedShare } = await scoring();
  const rounds = [
    { k: 1, findings: [{ path: 'a.ts' }, { path: 'b.ts' }] },
    { k: 2, findings: [{ path: 'a.ts' }, { path: 'c.ts' }, {}] },
    { k: 3, findings: [{ path: 'b.ts' }, { path: 'd.ts' }] },
  ];
  // Round 1 has no earlier head and does not count. a.ts changed in round 2, b.ts in round 3: c.ts and d.ts were reported on lines the latest fix did not touch.
  expect(unchangedShare(rounds, { 2: ['a.ts'], 3: ['b.ts', 'x.ts'] })).toEqual({ unchanged: 2, total: 4 });
  expect(unchangedShare([], {})).toEqual({ unchanged: 0, total: 0 });
  // A round with no entry in changedByRound changed nothing: every finding of it counts as unchanged.
  expect(unchangedShare([{ k: 2, findings: [{ path: 'a.ts' }] }], {})).toEqual({ unchanged: 1, total: 1 });
});

const ORIGINAL = [
  '## Round 1', '- Should 1: the first original finding text of round one — src/a.ts line 3', '- Nice 2: the second original finding text of round one — src/b.ts line 1', '',
  '## Round 2', '- Must 1: an original finding on a changed file — src/a.ts line 9', '- Should 2: an original finding on an untouched file — src/c.ts line 5', '',
  '## Round 3', '', 'No findings', '',
].join('\n');
const usage = { input: 100, cacheRead: 1000, cacheWrite: 0, output: 10 }; // weighted: 100 + 100 + 0 + 50 = 250
const runOf2 = (lens: string, reply: string, extra: Record<string, unknown> = {}) => ({ tag: `x ${lens}`, lens, reply, usage, ms: 60000, coverage: { status: 'pass' }, ...extra });
const cov = (...files: string[]) => `Coverage:\n${files.map((f) => `- ${f}`).join('\n')}\n\n`;
const scoreState = async () => {
  const { parseOriginal } = await scoring();
  return {
    pr: 132, ticket: 'T-1', original: parseOriginal(ORIGINAL), changed: { 1: ['src/a.ts', 'src/b.ts'], 2: ['src/a.ts'], 3: [] },
    rounds: [
      { k: 1, runs: [
        runOf2('intent', `${cov('src/a.ts')}1. Should — intent — a finding — src/a.ts:3\n`),
        runOf2('failure-paths', `${cov('src/a.ts')}1. Must — failure-paths — another finding — src/b.ts:1\nNot reported, nothing reaches them: 2\n`),
        runOf2('tests', `${cov('src/a.ts')}No findings\n`, { coverage: { status: 'missed' } }),
        runOf2('tests', `${cov('src/a.ts', 'src/b.ts')}1. Should — tests — a finding — src/a.ts:3\n`, { retry: true }),
      ] },
      { k: 2, runs: [
        runOf2('design', `${cov('src/a.ts')}1. Should — design — a smell in the new module — src/c.ts:5\n2. Nice — design — a naming point — src/a.ts:9\nDeferred:\n1. Should — design — outside the diff — src/z.ts:1\n`),
        runOf2('threads', 'ADDRESSED src/a.ts:3\nNOT ADDRESSED src/b.ts:1 — still fails\n'),
      ] },
      { k: 3, runs: [runOf2('intent', `${cov('src/a.ts')}No findings\n`, { coverage: { status: 'did not read' }, retry: true })] },
    ],
  };
};

it('risk:calculation scorePr counts findings by severity, the path-unchanged share of the replay and of the original, and the yield proxy (D-21)', async () => {
  const { scorePr } = await scoring();
  const s = scorePr(await scoreState());
  expect(s.scored).toBe(true);
  expect(s.rounds.map((r) => r.k)).toEqual([1, 2, 3]);
  const [r1, r2, r3] = s.rounds;
  // Round 1: the retry's repeat of the intent finding is one finding; two rows ran, the tests row missed once and its retry passed.
  expect(r1.replay.findings).toEqual({ Must: 1, Should: 1, Nice: 0, total: 2 });
  expect(r1.replay).toMatchObject({ rows: 4, coverageMisses: 1, retries: 1, didNotRead: 0, tokens: 1000, minutes: 4 });
  expect(r1.original?.findings).toEqual({ Must: 0, Should: 1, Nice: 1, total: 2 });
  expect(r2.replay).toMatchObject({ deferred: 1, addressed: 1, notAddressed: 1, tokens: 500, minutes: 2 });
  expect(r2.replay.findings).toEqual({ Must: 0, Should: 1, Nice: 1, total: 2 });
  expect(r3.replay).toMatchObject({ didNotRead: 1, retries: 1 });
  // Replay: round 2's src/c.ts finding is on a file the fix did not touch, its src/a.ts finding is not. Original: the same shape.
  expect(s.replayShare).toEqual({ unchanged: 1, total: 2 });
  expect(s.originalShare).toEqual({ unchanged: 1, total: 2 });
  // The original's later findings are on src/a.ts and src/c.ts; the replay's round 1 found src/a.ts too.
  expect(s.proxy).toEqual({ hit: 1, of: 2 });
  expect(s.exercised).toMatchObject({ notReported: 2, smell: 1, checked: 6, retries: 2, didNotRead: 1 });
});

it('risk:calculation scorePr of a pull request with no replay run is not scored and keeps the original numbers (D-21)', async () => {
  const { scorePr, parseOriginal } = await scoring();
  const s = scorePr({ pr: 29, ticket: 'T-2', original: parseOriginal(ORIGINAL), changed: { 2: ['src/a.ts'] }, rounds: [] });
  expect(s.scored).toBe(false);
  expect(s.replayShare).toEqual({ unchanged: 0, total: 0 });
  expect(s.originalShare).toEqual({ unchanged: 1, total: 2 });
});

const section = (text: string, heading: string) => {
  const at = text.indexOf(`\n${heading}\n`);
  if (at < 0) return '';
  const rest = text.slice(at + heading.length + 2);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
};

it('risk:calculation reportText writes the four sections in order and the #463 figure with the measured unchanged-path lines under Against #463 (D-21)', async () => {
  const { scorePr, reportText } = await scoring();
  const text = reportText([scorePr(await scoreState())]);
  const headings = text.split('\n').filter((l) => l.startsWith('## '));
  expect(headings).toEqual(['## Method', '## Per pull request', '## Against #463', '## What the replay exercised']);
  const against = section(text, '## Against #463');
  const lines = against.split('\n').filter(Boolean);
  expect(lines[0]).toBe('#463 baseline: 70 of 102 later-round findings on lines unchanged since an earlier reviewed commit');
  expect(against).toContain('70 of 102');
  expect(lines).toContain('- #132 unchanged-path share: replay 1/2, original 1/2');
  expect(lines).toContain('- total unchanged-path share: replay 1/2, original 1/2');
  // The proxy is labelled as one, and the exercised section says what was and was not observed.
  expect(text).toMatch(/proxy/);
  const exercised = section(text, '## What the replay exercised');
  for (const id of ['D-01', 'D-03', 'D-04', 'D-12', 'failure-paths', 'smell']) expect(exercised).toContain(id);
  expect(exercised).toMatch(/not observed|observed/);
});

it('risk:calculation reportText with no scored pull request says the live replay was not run, and still holds the four sections and the baseline (D-21)', async () => {
  const { reportText, scorePr, parseOriginal } = await scoring();
  for (const scores of [[], [scorePr({ pr: 29, ticket: 'T-2', original: parseOriginal(ORIGINAL), changed: {}, rounds: [] })]]) {
    const text = reportText(scores);
    expect(text.split('\n').filter((l) => l.startsWith('## '))).toEqual(['## Method', '## Per pull request', '## Against #463', '## What the replay exercised']);
    expect(section(text, '## Per pull request')).toContain("The live replay was not run; the evidence is this tooling and its deterministic tests, and D-21's live half is open.");
    const against = section(text, '## Against #463');
    expect(against).toContain('#463 baseline: 70 of 102 later-round findings on lines unchanged since an earlier reviewed commit');
    expect(against).toContain('measured: none (the live replay was not run)');
  }
});
