// ST-LN-94 94-ac-1, D-13: `accord new ticket --lane R` writes the research template, and `accord gate ready` gates it on real git.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixModel, loadSnapshot, nextRound, statusRows } from '@accord-dev/accord-core';
import type { Ticket } from '@accord-dev/accord-core';
import { expect, it } from 'vitest';
import { snapshotAt } from '../src/load/fs.js';
import { gitResearchFact } from '../src/load/research-facts.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, mergeMsg, run, writeFiles } from './helpers/repo.js';
import { CONFIG, gateReadyIn, laneTicket, P } from '../../../test/helpers/lane.js';

type F = { rule: string; reason: string; file: string; level: string };

const fill = (text: string) =>
  text
    .replace('## Question\n', '## Question\nDoes the critic need a second round?\n')
    .replace('## Timebox\n', '## Timebox\n4 hours\n')
    .replace('## Token budget\n', '## Token budget\n800k weighted tokens\n');
const DECISION = '- D-01 Timebox 4 hours, token budget 800k weighted tokens — "four hours and 800k is enough"\n';
const decide = (text: string) => text.replace(/(## Decisions\n(?:<!--[\s\S]*?-->\n)?)/, '$1' + DECISION);

it('risk:complex-branching accord new ticket --lane R writes the research template and gate ready gates it (ST-LN-94 94-ac-1)', async () => {
  const repo = makeEmptyRepo();
  writeFiles(repo, { 'accord/config.yml': CONFIG });
  try {
    const made = await run(['new', 'ticket', 'R-1', '--lane', 'R', '--title', 'Compare export formats'], repo);
    expect(made.code).toBe(0);
    expect(made.out).toMatch(/^similar: none\ntitle rule: .+\naccord\/tickets\/R-1\.md\n$/);
    const file = join(repo, 'accord', 'tickets', 'R-1.md');
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('id: "R-1"');
    expect(text).toMatch(/^lane: "?R"?/m);
    const heads = text.split('\n').filter((l) => l.startsWith('## '));
    for (const h of ['## Question', '## Timebox', '## Token budget', '## Decisions']) expect(heads).toContain(h);
    expect(heads).not.toContain('## Approach');
    expect(heads).not.toContain('## Acceptance criteria');

    const first = await run(['gate', 'ready', 'R-1', '--json'], repo);
    expect(first.code).toBe(1);
    const missing = (JSON.parse(first.out).findings as F[]).filter((f) => f.rule === 'gate.research-field-missing');
    expect(missing).toHaveLength(3);
    for (const name of ['Question', 'Timebox', 'Token budget']) expect(missing.some((f) => f.reason.includes(`"## ${name}"`)), name).toBe(true);

    writeFileSync(file, decide(fill(text)));
    const done = await run(['gate', 'ready', 'R-1', '--json'], repo);
    expect(JSON.parse(done.out).findings).toEqual([]);
    expect(done.code).toBe(0);
    expect(done.err).toContain('wrote ac_hash');
    expect(readFileSync(file, 'utf8')).toMatch(/^ac_hash: "?fnv1a64:[0-9a-f]{16}"?/m);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression accord gate plan refuses a lane R ticket on real git (ST-LN-94 94-ac-1)', async () => {
  const repo = makeEmptyRepo();
  writeFiles(repo, { 'accord/config.yml': CONFIG });
  try {
    expect((await run(['new', 'ticket', 'R-1', '--lane', 'R', '--title', 'Compare export formats'], repo)).code).toBe(0);
    const file = join(repo, 'accord', 'tickets', 'R-1.md');
    writeFileSync(file, decide(fill(readFileSync(file, 'utf8'))));
    expect((await run(['gate', 'ready', 'R-1', '--json'], repo)).code).toBe(0);
    const plan = await run(['gate', 'plan', 'R-1', '--json'], repo);
    expect(plan.code).toBe(1);
    const out = JSON.parse(plan.out) as { findings: F[]; planHash?: string };
    expect(out.findings.map((f) => f.rule)).toEqual(['gate.lane-r-plan']);
    expect(out.findings[0].reason).toContain('lane R has no plan');
    expect(out.planHash).toBeUndefined();
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:complex-branching accord gate ready names the unanswered budget of a lane R ticket on real git (ST-LN-94 D-13)', async () => {
  const repo = makeEmptyRepo();
  writeFiles(repo, { 'accord/config.yml': CONFIG });
  try {
    expect((await run(['new', 'ticket', 'R-1', '--lane', 'R', '--title', 'Compare export formats'], repo)).code).toBe(0);
    const file = join(repo, 'accord', 'tickets', 'R-1.md');
    const filled = fill(readFileSync(file, 'utf8'));
    writeFileSync(file, filled);
    const first = await run(['gate', 'ready', 'R-1', '--json'], repo);
    expect(first.code).toBe(1);
    const findings = JSON.parse(first.out).findings as F[];
    const open = findings.filter((f) => f.rule === 'gate.research-budget-unanswered');
    expect(open).toHaveLength(2);
    expect(open.some((f) => f.reason.includes('"## Timebox" 4 hours'))).toBe(true);
    expect(open.some((f) => f.reason.includes('"## Token budget" 800k weighted tokens'))).toBe(true);
    expect(findings.filter((f) => f.rule !== 'gate.research-budget-unanswered')).toEqual([]);
    expect(first.err).not.toContain('ac_hash');
    writeFileSync(file, decide(filled));
    const second = await run(['gate', 'ready', 'R-1', '--json'], repo);
    expect(second.code).toBe(0);
    expect(second.err).toContain('wrote ac_hash');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// ST-LN-94 94-ac-2, 94-ac-3: gate done on a lane R branch, on real git. The base commit holds the config on main; the ticket branch adds the
// ready R ticket (ac_hash recorded by gate ready's core) and its research record.
const RECORD = 'accord/research/2026-11-20-critic-rounds.md';
const R_BODY = [
  '## Question', 'Does the critic need a second round?', '',
  '## Timebox', '4 hours', '',
  '## Token budget', '800k weighted tokens', '',
  '## Decisions', DECISION,
].join('\n');
const recordText = (...lines: string[]) => ['# Critic rounds', '', 'Date: 2026-11-20', 'Repository at `1c5704ee`', '', 'The critic needs one round.', '', ...lines, ''].join('\n');

/**
 * A repository on branch t/R-1 whose empty claim commit (dated `claimedAt`, an hour ago by default) and research commit over main add the
 * ready R ticket, its record `record` (with `spent`) and `extra`; main's base commit holds the config and `base`.
 */
function rBranch(spent: string, extra: Record<string, string> = {}, claimedAt = new Date(Date.now() - 60 * 60_000), record = RECORD, base: Record<string, string> = {}): string {
  const repo = makeEmptyRepo();
  writeFiles(repo, { 'accord/config.yml': CONFIG, ...base });
  commitMsg(repo, 'base', new Date(claimedAt.getTime() - 60_000));
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/R-1');
  // CR-01, CR-02: the research is counted from the ticket's claim commit, which changes no file.
  commitMsg(repo, 'claim: R-1', claimedAt, true);
  const files: Record<string, string> = {
    'accord/config.yml': CONFIG,
    [P('R-1')]: laneTicket('R-1', { lane: 'R', body: R_BODY, frontmatter: [`research: ["${record}"]`] }),
    [record]: recordText(spent),
  };
  expect(gateReadyIn(files, 'R-1')).toBe('pass');
  writeFiles(repo, { [P('R-1')]: files[P('R-1')], [record]: files[record], ...extra });
  commitMsg(repo, 'research: R-1');
  return repo;
}

// UAT decision 3 (2026-11-14): gate done refuses every path outside accord/ the lane R branch changes, a deletion included.
it('risk:security accord gate done refuses a lane R branch that changes anything outside accord/ on real git (ST-LN-94 94-ac-3)', async () => {
  const OUTSIDE = ['.github/workflows/ci.yml', 'package.json', 'scripts/count-rounds.mjs', 'src/x.ts'];
  const repo = rBranch('Spent: 2h 10m of 4 hours; 312000 of 800k weighted tokens', Object.fromEntries(OUTSIDE.map((p) => [p, 'x\n'])));
  try {
    const first = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(first.code).toBe(1);
    const findings = JSON.parse(first.out).findings as F[];
    expect(findings.map((f) => f.rule)).toEqual(OUTSIDE.map(() => 'gate.research-shipped'));
    expect(findings.map((f) => f.file).sort()).toEqual(OUTSIDE);
    for (const f of findings) expect(f.reason).toContain(f.file + ' is outside accord/');
    gitRun(repo, 'rm', '-q', ...OUTSIDE);
    // The research script lives under accord/research/, which the rule allows.
    writeFiles(repo, { 'accord/research/count-rounds.mjs': 'console.log(1);\n' });
    commitMsg(repo, 'research: R-1 moves the script under accord/research/');
    const second = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(JSON.parse(second.out).findings).toEqual([]);
    expect(second.code).toBe(0);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security accord gate done refuses a lane R branch that deletes a file outside accord/ on real git (ST-LN-94 94-ac-3)', async () => {
  const repo = rBranch('Spent: 2h 10m of 4 hours; 312000 of 800k weighted tokens', {}, undefined, RECORD, { 'README.md': '# Fixture\n' });
  try {
    expect((await run(['gate', 'done', 'R-1', '--json'], repo)).code).toBe(0);
    gitRun(repo, 'rm', '-q', 'README.md');
    commitMsg(repo, 'research: R-1 drops the readme');
    const r = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(r.code).toBe(1);
    const findings = JSON.parse(r.out).findings as F[];
    expect(findings.map((f) => [f.rule, f.file])).toEqual([['gate.research-shipped', 'README.md']]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:complex-branching accord gate done refuses an over-budget research record on real git (ST-LN-94 D-14)', async () => {
  const repo = rBranch('Spent: 5h 0m of 4 hours; not measured of 800k weighted tokens');
  try {
    const first = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(first.code).toBe(1);
    const findings = JSON.parse(first.out).findings as F[];
    expect(findings.map((f) => f.rule)).toEqual(['gate.research-over-budget']);
    expect(findings[0].file).toBe(RECORD);
    expect(findings[0].reason).toContain('5h 0m');
    const file = join(repo, ...RECORD.split('/'));
    writeFileSync(file, readFileSync(file, 'utf8') + 'Owner: write now — "write it now"\n');
    commitMsg(repo, 'research: R-1 owner answer');
    const second = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(JSON.parse(second.out).findings).toEqual([]);
    expect(second.code).toBe(0);
  } finally {
    cleanup(repo);
  }
}, 120_000);

// CR-01: on real git, an older record listed as evidence is not the ticket's result; the record the branch adds after the claim is.
it('risk:security accord gate done and accord status count only a record the branch changed since the claim on real git (ST-LN-94 CR-01)', async () => {
  const PRIOR = 'accord/research/2026-11-01-prior.md';
  const repo = makeEmptyRepo();
  try {
    const files: Record<string, string> = {
      'accord/config.yml': CONFIG,
      [P('R-1')]: laneTicket('R-1', { lane: 'R', body: R_BODY, frontmatter: [`research: ["${PRIOR}"]`] }),
      [PRIOR]: recordText('Spent: 1h 10m of 4 hours; not measured of 800k weighted tokens'),
      [P('T-2')]: laneTicket('T-2', { frontmatter: ['depends_on: ["R-1"]'] }),
    };
    expect(gateReadyIn(files, 'R-1')).toBe('pass');
    // The evidence was on main before the ticket was written (REVIEW2 CR-01: a record added in the commit that adds the ticket file counts).
    writeFiles(repo, { 'accord/config.yml': CONFIG, [PRIOR]: files[PRIOR] });
    commitMsg(repo, 'evidence', new Date(Date.now() - 180_000));
    writeFiles(repo, files);
    commitMsg(repo, 'base', new Date(Date.now() - 120_000));
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/R-1');
    // A change under accord/ only, so the branch diff is not empty and gate.research-shipped stays silent.
    writeFiles(repo, { 'accord/config.yml': CONFIG + '# claimed\n' });
    commitMsg(repo, 'claim: R-1', new Date(Date.now() - 60_000));
    type Row = { id: string; stage?: string; blockedBy?: string[] };
    const rows = async () => JSON.parse((await run(['status', '--json'], repo)).out) as Row[];
    const stageOf = async () => (await rows()).find((r) => r.id === 'R-1')?.stage;
    const blocked = async () => (await rows()).find((r) => r.id === 'T-2')?.blockedBy;
    const first = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(first.code).toBe(1);
    expect((JSON.parse(first.out).findings as F[]).map((f) => f.rule)).toEqual(['gate.research-record-missing']);
    expect(await stageOf()).toBe('research');
    // The ticket's own record, added on the branch after the claim, is its result; the evidence stays listed.
    const ticket = readFileSync(join(repo, ...P('R-1').split('/')), 'utf8').replace(`research: ["${PRIOR}"]`, `research: ["${PRIOR}", "${RECORD}"]`);
    writeFiles(repo, { [P('R-1')]: ticket, [RECORD]: recordText('Spent: 0h 1m of 4 hours; not measured of 800k weighted tokens') });
    commitMsg(repo, 'research: R-1');
    const second = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(JSON.parse(second.out).findings).toEqual([]);
    expect(second.code).toBe(0);
    expect(await stageOf()).toBe('done');
    // Not yet on main: the dependant waits. Merged into main: done there too, read from main's tree and history.
    expect(await blocked()).toEqual(['R-1']);
    gitRun(repo, 'switch', '-q', 'main');
    mergeMsg(repo, 't/R-1', 'Merge t/R-1');
    expect(await stageOf()).toBe('done');
    expect(await blocked()).toEqual([]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

// CR-02: on real git, a Spent line lower than the time since the claim does not pass the timebox.
it('risk:security accord gate done judges the timebox by the time since the claim commit on real git (ST-LN-94 CR-02)', async () => {
  const repo = rBranch('Spent: 0h 30m of 4 hours; not measured of 800k weighted tokens', {}, new Date(Date.now() - 10 * 60 * 60_000));
  try {
    const first = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(first.code).toBe(1);
    const findings = JSON.parse(first.out).findings as F[];
    expect(findings.map((f) => f.rule)).toEqual(['gate.research-over-budget']);
    expect(findings[0].reason).toMatch(/1[01]h [0-9]+m since the claim/);
    const file = join(repo, ...RECORD.split('/'));
    writeFileSync(file, readFileSync(file, 'utf8') + 'Owner: write now — "write it now"\n');
    commitMsg(repo, 'research: R-1 owner answer');
    const second = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(JSON.parse(second.out).findings).toEqual([]);
    expect(second.code).toBe(0);
  } finally {
    cleanup(repo);
  }
}, 120_000);

// ST-LN-94 D-10, 94-ac-2: a lane R ticket has no approval, rounds, plan tasks or review package. Each build-stage command refuses it with a
// usage error before any work; requireLaneTicket lets it through as a lane ticket, so the refusal is the command's own, never "lane tickets only".
it('risk:complex-branching the build-stage commands refuse a lane R ticket (ST-LN-94 94-ac-2)', async () => {
  const repo = makeEmptyRepo();
  writeFiles(repo, { 'accord/config.yml': CONFIG });
  try {
    expect((await run(['new', 'ticket', 'R-1', '--lane', 'R', '--title', 'Compare export formats'], repo)).code).toBe(0);
    const file = join(repo, 'accord', 'tickets', 'R-1.md');
    writeFileSync(file, decide(fill(readFileSync(file, 'utf8'))));
    expect((await run(['gate', 'ready', 'R-1', '--json'], repo)).code).toBe(0);
    commitMsg(repo, 'R-1');
    const before = readFileSync(file, 'utf8');
    const commands: Array<[string[], string]> = [
      [['round', 'R-1'], 'review rounds'],
      [['round', 'R-1', '--plan'], 'plan critique'],
      [['round', 'R-1', '--approach'], 'approach critique'],
      [['approve', 'R-1'], 'approval'],
      [['review-package', 'R-1'], 'review package'],
      [['brief', 'R-1', '1'], 'plan tasks'],
      [['task-done', 'R-1', '1'], 'plan tasks'],
    ];
    for (const [argv, what] of commands) {
      const r = await run(argv, repo);
      expect(r.code, argv.join(' ') + ': ' + r.out + r.err).toBe(2);
      expect(r.err, argv.join(' ')).toContain('lane R has no ' + what);
      expect(r.err, argv.join(' ')).toContain('a research ticket ends in a record under accord/research/');
      expect(r.err, argv.join(' ')).not.toContain('lane tickets only');
      expect(r.out, argv.join(' ')).toBe('');
    }
    // Nothing was written: no approved_hash, no ledger, no round record.
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(gitRun(repo, 'status', '--porcelain')).toBe('');
    // The core answer the round command prints, refused for every record kind; and no fix executor model rule applies to R.
    const snapshot = loadSnapshot({ files: { 'accord/config.yml': CONFIG, [P('R-1')]: before }, tree: [] });
    for (const kind of ['review', 'plan', 'approach'] as const) {
      const answer = nextRound(snapshot, 'R-1', kind);
      expect(answer.kind, kind).toBe('refused');
      expect(answer.reasons.join(' '), kind).toContain('lane R has no');
    }
    expect(fixModel(snapshot, 'R-1', 4)).toBeUndefined();
  } finally {
    cleanup(repo);
  }
}, 120_000);

// D-10: an epic groups stories of lane L or P; a research question is never an epic.
it('risk:regression an epic is never lane R (ST-LN-94 D-10)', async () => {
  const repo = makeEmptyRepo();
  writeFiles(repo, { 'accord/config.yml': CONFIG });
  try {
    const r = await run(['new', 'ticket', 'E-1', '--type', 'epic', '--lane', 'R'], repo);
    expect(r.code).toBe(2);
    expect(r.err).toContain('an epic is lane L or P, not R');
    expect(gitRun(repo, 'status', '--porcelain', '--untracked-files=all')).not.toContain('E-1');
    const l = await run(['new', 'ticket', 'E-2', '--type', 'epic', '--lane', 'L'], repo);
    expect(l.code, l.err).toBe(0);
    expect(l.out).toBe('accord/tickets/E-2.md\n');
  } finally {
    cleanup(repo);
  }
}, 120_000);

type Row = { id: string; stage?: string; blockedBy?: string[] };
const rowsIn = async (repo: string) => JSON.parse((await run(['status', '--json'], repo)).out) as Row[];
const rowOf = async (repo: string, id: string) => (await rowsIn(repo)).find((r) => r.id === id);
const GIT_ID = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false'];

// REVIEW2 CR-01: a squash merge leaves main no claim commit. A listed record then counts when a commit from the one that added the ticket file
// on changed it, so the squash-merged ticket reads done on main and its dependant is unblocked; an older record listed as evidence still never counts.
it('risk:security a squash-merged lane R ticket reads done on main and unblocks its dependant on real git (ST-LN-94 REVIEW2 CR-01)', async () => {
  const PRIOR = 'accord/research/2026-11-01-prior.md';
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      [PRIOR]: recordText('Spent: 1h 10m of 4 hours; not measured of 800k weighted tokens'),
      [P('T-2')]: laneTicket('T-2', { frontmatter: ['depends_on: ["R-1"]'] }),
    });
    commitMsg(repo, 'base', new Date(Date.now() - 3 * 60 * 60_000));
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/R-1');
    // As accord new ticket --lane R --worktree does: the claim commit adds the ticket file, listing the evidence.
    const ready: Record<string, string> = { 'accord/config.yml': CONFIG, [P('R-1')]: laneTicket('R-1', { lane: 'R', body: R_BODY, frontmatter: [`research: ["${PRIOR}"]`] }), [PRIOR]: recordText() };
    expect(gateReadyIn(ready, 'R-1')).toBe('pass');
    const ticket = ready[P('R-1')];
    writeFiles(repo, { [P('R-1')]: ticket });
    commitMsg(repo, 'claim: R-1', new Date(Date.now() - 2 * 60 * 60_000));
    writeFiles(repo, {
      [P('R-1')]: ticket.replace(`research: ["${PRIOR}"]`, `research: ["${PRIOR}", "${RECORD}"]`),
      [RECORD]: recordText('Spent: 0h 40m of 4 hours; not measured of 800k weighted tokens'),
    });
    commitMsg(repo, 'research: R-1');
    const onBranch = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(JSON.parse(onBranch.out).findings).toEqual([]);
    expect(onBranch.code).toBe(0);
    gitRun(repo, 'switch', '-q', 'main');
    gitRun(repo, ...GIT_ID, 'merge', '--squash', '-q', 't/R-1');
    commitMsg(repo, 'R-1 research (#1)');
    // The branch still exists: the main checkout reads it from there; deleted, as GitHub does after the merge: read from main alone.
    expect((await rowOf(repo, 'R-1'))?.stage).toBe('done');
    gitRun(repo, 'branch', '-q', '-D', 't/R-1');
    expect((await rowOf(repo, 'R-1'))?.stage).toBe('done');
    expect((await rowOf(repo, 'T-2'))?.blockedBy ?? []).toEqual([]);
    // A later pull request's CI runs gate done on the ticket from a branch of main with no claim commit. gate done judges the branch it runs
    // on: the records still count there (UAT decision 3). Phase 15 D-23: R-1 is done at the merge base and its records are unchanged, so gate done judges no code of that branch for it;
    // the code is judged by the ticket the branch belongs to.
    gitRun(repo, 'switch', '-q', '-c', 't/T-2');
    writeFiles(repo, { [P('T-2')]: laneTicket('T-2', { frontmatter: ['depends_on: ["R-1"]', 'priority: high'] }) });
    commitMsg(repo, 'T-2 work');
    const later = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(JSON.parse(later.out).findings).toEqual([]);
    expect(later.code).toBe(0);
    writeFiles(repo, { 'notes.txt': 'T-2 work\n' });
    commitMsg(repo, 'T-2 code');
    const coded = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(JSON.parse(coded.out).findings).toEqual([]);
    expect(coded.code).toBe(0);
    gitRun(repo, 'switch', '-q', 'main');
    // An R ticket added to main later that lists only the older record: evidence, so it stays at research and gate done refuses it.
    const ready2: Record<string, string> = { 'accord/config.yml': CONFIG, [P('R-2')]: laneTicket('R-2', { lane: 'R', body: R_BODY, frontmatter: [`research: ["${PRIOR}"]`] }), [PRIOR]: recordText() };
    expect(gateReadyIn(ready2, 'R-2')).toBe('pass');
    writeFiles(repo, { [P('R-2')]: ready2[P('R-2')] });
    commitMsg(repo, 'backlog: queue R-2');
    expect((await rowOf(repo, 'R-2'))?.stage).toBe('research');
    const r2done = await run(['gate', 'done', 'R-2', '--json'], repo);
    expect(r2done.code).toBe(1);
    expect((JSON.parse(r2done.out).findings as F[]).map((f) => f.rule)).toContain('gate.research-record-missing');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// REVIEW2 WR-01: the main checkout reads a claimed R ticket from its branch, and its research from that branch's history.
it('risk:regression the main checkout shows a finished lane R ticket on its branch as done on real git (ST-LN-94 REVIEW2 WR-01)', async () => {
  const repo = rBranch('Spent: 0h 30m of 4 hours; not measured of 800k weighted tokens');
  try {
    expect((await rowOf(repo, 'R-1'))?.stage).toBe('done');
    gitRun(repo, 'switch', '-q', 'main');
    expect((await rowOf(repo, 'R-1'))?.stage).toBe('done');
    const board = await run(['dashboard'], repo);
    expect(board.out).not.toContain('next: the research');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// REVIEW2 WR-02: a record whose file name has a non-ASCII character is read from git unquoted, so it counts.
it('risk:regression a research record with a non-ASCII file name counts on real git (ST-LN-94 REVIEW2 WR-02)', async () => {
  const CAFE = 'accord/research/2026-11-20-café.md';
  const repo = rBranch('Spent: 0h 30m of 4 hours; not measured of 800k weighted tokens', {}, undefined, CAFE);
  try {
    const r = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(JSON.parse(r.out).findings).toEqual([]);
    expect(r.code).toBe(0);
    expect((await rowOf(repo, 'R-1'))?.stage).toBe('done');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// REVIEW2 WR-03: a rebase rewrites committer times to now but keeps author times, so the clock reads the claim's author time.
it('risk:security a rebase of the lane R branch keeps the clock of accord budget and gate done on real git (ST-LN-94 REVIEW2 WR-03)', async () => {
  const repo = rBranch('Spent: 0h 30m of 4 hours; not measured of 800k weighted tokens', {}, new Date(Date.now() - 10 * 60 * 60_000));
  try {
    gitRun(repo, 'switch', '-q', 'main');
    writeFiles(repo, { 'other.txt': 'main moved\n' });
    commitMsg(repo, 'main moves');
    gitRun(repo, 'switch', '-q', 't/R-1');
    gitRun(repo, ...GIT_ID, 'rebase', '-q', 'main');
    const claimCt = Number(gitRun(repo, 'log', '-1', '--format=%ct', 'HEAD~1').trim());
    expect(Date.now() / 1000 - claimCt).toBeLessThan(60 * 60); // the rebase moved the committer time to now
    const budget = await run(['budget', 'R-1'], repo);
    expect(budget.code).toBe(1);
    expect(budget.out).toMatch(/1[01]h [0-9]+m of 4 hours/);
    const done = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect(done.code).toBe(1);
    const findings = JSON.parse(done.out).findings as F[];
    expect(findings.map((f) => f.rule)).toEqual(['gate.research-over-budget']);
    expect(findings[0].reason).toMatch(/1[01]h [0-9]+m since the claim/);
  } finally {
    cleanup(repo);
  }
}, 120_000);

// A listed record counts when a commit that is no merge changed it in the ticket's range and it then differs from the range's start and, for a
// claim the default branch does not hold, from every merge base. Below, each side of that rule on real git.
const MAIN = 'refs/heads/main';
const asLines = (text: string) => recordText('Spent: 0h 30m of 4 hours; not measured of 800k weighted tokens', text);
const ticketR = (...records: string[]) => ({ id: 'R-1', frontmatter: { research: records } }) as unknown as Ticket;
const factOf = (repo: string, rev?: string, records = [RECORD]) => {
  const fact = gitResearchFact(repo, ticketR(...records), { ref: MAIN, ...(rev === undefined ? {} : { rev }), now: 1000 });
  if ('error' in fact) throw new Error(fact.error);
  return fact;
};
const counted = (repo: string, rev?: string) => Object.hasOwn(factOf(repo, rev).changed, RECORD);
/** A sandbox on main with a fixture identity, holding the config and `files` in one commit. */
function onMain(files: Record<string, string> = {}): string {
  const repo = makeEmptyRepo();
  gitRun(repo, 'symbolic-ref', 'HEAD', MAIN);
  gitRun(repo, 'config', 'user.email', 'a@x.io');
  gitRun(repo, 'config', 'user.name', 'a');
  gitRun(repo, 'config', 'core.autocrlf', 'false');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, { 'accord/config.yml': CONFIG, ...files });
  commitMsg(repo, 'base');
  return repo;
}
const put = (repo: string, text: string, message: string, when?: Date) => {
  writeFiles(repo, { [RECORD]: text });
  return commitMsg(repo, message, when);
};
const claimOn = (repo: string, branch = 't/R-1') => {
  gitRun(repo, 'switch', '-q', '-c', branch);
  return commitMsg(repo, 'claim: R-1', undefined, true);
};
/** Merges `ref` and writes `text` as the record of the merge commit, whatever git made of the two sides. */
const mergeAs = (repo: string, ref: string, text: string) => {
  try {
    gitRun(repo, 'merge', '-q', '--no-ff', '--no-commit', ref);
  } catch {
    // a conflict in the record: the text below resolves it
  }
  return put(repo, text, 'merge ' + ref);
};

/** A ticket whose record stood on main before its claim, was edited on its branch and then left as `last`. */
function rEdited(last: string): string {
  const claimedAt = new Date(Date.now() - 60 * 60_000);
  const repo = makeEmptyRepo();
  writeFiles(repo, { 'accord/config.yml': CONFIG, [RECORD]: asLines('first') });
  commitMsg(repo, 'base', new Date(claimedAt.getTime() - 60_000));
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/R-1');
  commitMsg(repo, 'claim: R-1', claimedAt, true);
  const files: Record<string, string> = {
    'accord/config.yml': CONFIG,
    [P('R-1')]: laneTicket('R-1', { lane: 'R', body: R_BODY, frontmatter: [`research: ["${RECORD}"]`] }),
    [RECORD]: asLines('second'),
  };
  expect(gateReadyIn(files, 'R-1')).toBe('pass');
  writeFiles(repo, { [P('R-1')]: files[P('R-1')], [RECORD]: files[RECORD] });
  commitMsg(repo, 'research: R-1');
  put(repo, last, 'research: R-1 settles');
  return repo;
}

/** What the four places that ask the question say: gate done on the branch, status of the claimed branch, the default branch, the archive command. */
async function fourPlaces(repo: string) {
  const gate = await run(['gate', 'done', 'R-1', '--json'], repo);
  gitRun(repo, 'switch', '-q', 'main');
  const claimed = (await rowOf(repo, 'R-1'))?.stage;
  mergeMsg(repo, 't/R-1', 'Merge t/R-1');
  const merged = statusRows(snapshotAt(repo, MAIN, ['R-1'])).find((r) => r.id === 'R-1')?.stage;
  const archive = await run(['archive', '--finished=R-1', '--base', 'main'], repo);
  return { gate: { code: gate.code, rules: (JSON.parse(gate.out).findings as F[]).map((f) => f.rule) }, claimed, merged, archive: { code: archive.code, out: archive.out } };
}

it('risk:data-loss a record edited after the claim and put back as it was is done in none of the four places', async () => {
  const repo = rEdited(asLines('first'));
  try {
    const got = await fourPlaces(repo);
    expect(got.gate).toEqual({ code: 1, rules: ['gate.research-record-missing'] });
    expect(got.claimed).not.toBe('done');
    expect(got.merged).not.toBe('done');
    expect(got.archive).toEqual({ code: 1, out: 'not finished: R-1\n' });
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:data-loss a record changed for good is done in all four places', async () => {
  const repo = rEdited(asLines('third'));
  try {
    const got = await fourPlaces(repo);
    expect(got.gate).toEqual({ code: 0, rules: [] });
    expect(got.claimed).toBe('done');
    expect(got.merged).toBe('done');
    expect(got.archive).toEqual({ code: 0, out: 'finished: R-1 (done)\n' });
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:data-loss a record edited only inside a merge commit, or brought in by merging the default branch, does not count', () => {
  const inMerge = onMain({ [RECORD]: asLines('first') });
  const brought = onMain({ [RECORD]: asLines('first') });
  try {
    claimOn(inMerge);
    gitRun(inMerge, 'switch', '-q', '-c', 'side');
    commitMsg(inMerge, 'side', undefined, true);
    gitRun(inMerge, 'switch', '-q', 't/R-1');
    mergeAs(inMerge, 'side', asLines('written in the merge'));
    expect(counted(inMerge)).toBe(false);

    claimOn(brought);
    gitRun(brought, 'switch', '-q', 'main');
    put(brought, asLines('from another ticket'), 'another ticket');
    gitRun(brought, 'switch', '-q', 't/R-1');
    mergeMsg(brought, 'main', 'merge main');
    expect(counted(brought)).toBe(false);
  } finally {
    cleanup(inMerge);
    cleanup(brought);
  }
}, 120_000);

it('risk:regression a squash-merged record counts on the default branch and on the ticket branch left as it was', () => {
  const repo = onMain({ 'accord/tickets/R-1.md': laneTicket('R-1', { lane: 'R' }) });
  try {
    claimOn(repo);
    put(repo, asLines('result'), 'research');
    gitRun(repo, 'switch', '-q', 'main');
    gitRun(repo, 'merge', '-q', '--squash', 't/R-1');
    gitRun(repo, 'commit', '-q', '-m', 'R-1 (#1)');
    expect(counted(repo, MAIN)).toBe(true);
    expect(counted(repo, 'refs/heads/t/R-1')).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket branch that merges the default branch back after its squash merge no longer counts there, and still counts on the default branch', () => {
  const repo = onMain({ 'accord/tickets/R-1.md': laneTicket('R-1', { lane: 'R' }) });
  try {
    claimOn(repo);
    put(repo, asLines('result'), 'research');
    gitRun(repo, 'switch', '-q', 'main');
    gitRun(repo, 'merge', '-q', '--squash', 't/R-1');
    gitRun(repo, 'commit', '-q', '-m', 'R-1 (#1)');
    gitRun(repo, 'switch', '-q', 't/R-1');
    mergeMsg(repo, 'main', 'merge main back');
    expect(counted(repo)).toBe(false);
    expect(counted(repo, MAIN)).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);

// The default branch can come to hold the very text of a record in other ways than a squash merge. Each time the ticket branch that merges the default
// branch back no longer counts it, and the default branch still does.
const reachesMain: Record<string, (repo: string) => void> = {
  'a rebase merge or cherry-pick of the ticket commits': (repo) => {
    put(repo, asLines('result'), 'research');
    gitRun(repo, 'switch', '-q', 'main');
    writeFiles(repo, { 'x.txt': 'x\n' });
    commitMsg(repo, 'other work');
    gitRun(repo, 'cherry-pick', '--allow-empty', 't/R-1~1', 't/R-1');
  },
  'the same edit made on the default branch': (repo) => {
    put(repo, asLines('result'), 'research');
    gitRun(repo, 'switch', '-q', 'main');
    put(repo, asLines('result'), 'the same edit');
  },
  // the text is the work of another, so the default branch counts it for a commit of its own, made after the ticket file was added
  'a commit on the ticket branch that copies the text of the default branch': (repo) => {
    gitRun(repo, 'switch', '-q', 'main');
    put(repo, asLines('from main'), 'another ticket');
    gitRun(repo, 'switch', '-q', 't/R-1');
    put(repo, asLines('from main'), 'copy');
    gitRun(repo, 'switch', '-q', 'main');
  },
};
for (const [how, reach] of Object.entries(reachesMain)) {
  it(`risk:regression a record the default branch holds through ${how}, merged back, counts on the default branch only`, () => {
    const repo = onMain({ 'accord/tickets/R-1.md': laneTicket('R-1', { lane: 'R' }), [RECORD]: asLines('first') });
    try {
      claimOn(repo);
      reach(repo);
      gitRun(repo, 'switch', '-q', 't/R-1');
      mergeMsg(repo, 'main', 'merge main back');
      expect(counted(repo)).toBe(false);
      expect(counted(repo, MAIN)).toBe(true);
    } finally {
      cleanup(repo);
    }
  }, 120_000);
}

it('risk:regression a record that a merged stale branch puts back to a version older than the claim counts, though the edit of the ticket is lost', () => {
  const repo = onMain({ [RECORD]: asLines('older') });
  try {
    gitRun(repo, 'branch', 'stale');
    put(repo, asLines('at the claim'), 'newer');
    claimOn(repo);
    put(repo, asLines('the ticket edit'), 'edit');
    gitRun(repo, 'switch', '-q', 'stale');
    writeFiles(repo, { 'note.txt': 'stale\n' });
    commitMsg(repo, 'stale work');
    gitRun(repo, 'switch', '-q', 't/R-1');
    mergeAs(repo, 'stale', asLines('older'));
    expect(counted(repo)).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a record whose edit one merge drops and a later merge commit rewrites by hand counts', () => {
  const repo = onMain({ [RECORD]: asLines('first') });
  try {
    claimOn(repo);
    gitRun(repo, 'switch', '-q', '-c', 'attempt');
    put(repo, asLines('the ticket edit'), 'edit');
    gitRun(repo, 'switch', '-q', 't/R-1');
    writeFiles(repo, { 'a.txt': 'a\n' });
    commitMsg(repo, 'a');
    mergeAs(repo, 'attempt', asLines('first'));
    gitRun(repo, 'switch', '-q', '-c', 'side');
    writeFiles(repo, { 'b.txt': 'b\n' });
    commitMsg(repo, 'b');
    gitRun(repo, 'switch', '-q', 't/R-1');
    writeFiles(repo, { 'c.txt': 'c\n' });
    commitMsg(repo, 'c');
    mergeAs(repo, 'side', asLines('written in a merge'));
    expect(counted(repo)).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a record whose edit is dropped for an older text of the default branch, which a later merge keeps, counts', () => {
  const repo = onMain({ [RECORD]: asLines('first') });
  try {
    claimOn(repo);
    gitRun(repo, 'branch', 'side');
    put(repo, asLines('the ticket edit'), 'edit');
    gitRun(repo, 'switch', '-q', 'main');
    put(repo, asLines('main one'), 'main one');
    gitRun(repo, 'switch', '-q', 'side');
    mergeMsg(repo, 'main', 'merge main into side');
    gitRun(repo, 'switch', '-q', 't/R-1');
    mergeAs(repo, 'side', asLines('main one'));
    gitRun(repo, 'switch', '-q', 'main');
    put(repo, asLines('main two'), 'main two');
    gitRun(repo, 'switch', '-q', 't/R-1');
    mergeAs(repo, 'main', asLines('main one'));
    expect(counted(repo)).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression with no claim commit a record counts from the commit that added the ticket file, that commit included', () => {
  const ticket = { 'accord/tickets/R-1.md': laneTicket('R-1', { lane: 'R' }) };
  const withTicket = onMain();
  const before = onMain({ [RECORD]: asLines('first') });
  const root = onMain({ ...ticket, [RECORD]: asLines('first') });
  try {
    writeFiles(withTicket, { ...ticket, [RECORD]: asLines('first') });
    commitMsg(withTicket, 'ticket and record');
    expect(counted(withTicket)).toBe(true);

    writeFiles(before, ticket);
    commitMsg(before, 'ticket');
    expect(counted(before)).toBe(false);
    put(before, asLines('second'), 'edit');
    expect(counted(before)).toBe(true);
    put(before, asLines('first'), 'back');
    expect(counted(before)).toBe(false);

    // the adding commit is the first commit of the repository: there is no start to compare with, so the record counts when it is there
    expect(counted(root)).toBe(true);
    gitRun(root, 'rm', '-q', RECORD);
    commitMsg(root, 'record deleted');
    expect(counted(root)).toBe(false);
  } finally {
    cleanup(withTicket);
    cleanup(before);
    cleanup(root);
  }
}, 120_000);

it('risk:regression a branch that shares no commit with the default branch is judged by its start alone', () => {
  const repo = onMain({ [RECORD]: asLines('first') });
  try {
    gitRun(repo, 'switch', '-q', '--orphan', 't/R-1');
    writeFiles(repo, { 'accord/config.yml': CONFIG, [RECORD]: asLines('at the claim') });
    commitMsg(repo, 'claim: R-1');
    put(repo, asLines('first'), 'research');
    expect(counted(repo)).toBe(true);
    put(repo, asLines('at the claim'), 'back');
    expect(counted(repo)).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression an uncommitted change counts at the present time, also when git would pair it as a rename', () => {
  const OTHER = 'accord/research/2026-11-21-other.md';
  const repo = onMain({ [RECORD]: asLines('first') });
  try {
    claimOn(repo);
    gitRun(repo, 'mv', RECORD, OTHER);
    expect(factOf(repo, undefined, [RECORD, OTHER]).changed).toEqual({ [RECORD]: 1000, [OTHER]: 1000 });
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression the time of a change is the latest author time among the commits that count, whatever order git lists them in', async () => {
  const claimedAt = new Date(Date.now() - 10 * 60 * 60_000);
  const late = new Date(Date.now() + 60 * 60_000);
  const repo = rBranch('Spent: 0h 30m of 4 hours; not measured of 800k weighted tokens', {}, claimedAt);
  try {
    put(repo, asLines('written late'), 'research: R-1 late', late);
    put(repo, asLines('dated early'), 'research: R-1 early', new Date(claimedAt.getTime() + 60 * 60_000));
    expect(factOf(repo).changed[RECORD]).toBe(Math.floor(late.getTime() / 1000));
    const done = await run(['gate', 'done', 'R-1', '--json'], repo);
    expect((JSON.parse(done.out).findings as F[]).map((f) => f.rule)).toEqual(['gate.research-over-budget']);
  } finally {
    cleanup(repo);
  }
}, 120_000);

// More merge bases than git reads on one line of its comparison input; each must still be compared.
it('risk:data-loss a claim with thirty merge bases is compared with every one of them', () => {
  const repo = onMain({ [RECORD]: asLines('first') });
  try {
    const root = gitRun(repo, 'rev-parse', 'HEAD').trim();
    const first = gitRun(repo, 'rev-parse', 'HEAD^{tree}').trim();
    put(repo, asLines('held by one base'), 'another text');
    const second = gitRun(repo, 'rev-parse', 'HEAD^{tree}').trim();
    const make = (tree: string, message: string, parents: string[]) =>
      gitRun(repo, 'commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', message).trim();
    // the base that holds another text stands last but one, past the point where one line of input would end
    const bases = Array.from({ length: 30 }, (_, i) => make(i === 28 ? second : first, 'base ' + i, [root]));
    gitRun(repo, 'update-ref', MAIN, make(first, 'main', bases));
    gitRun(repo, 'update-ref', 'refs/heads/t/R-1', make(first, 'claim: R-1', bases));
    gitRun(repo, 'switch', '-q', '-f', 't/R-1');
    put(repo, asLines('a result of its own'), 'research');
    expect(gitRun(repo, 'merge-base', '--all', 'HEAD', 'main').trim().split('\n')).toHaveLength(30);
    expect(counted(repo)).toBe(true);
    put(repo, asLines('held by one base'), 'the text of one base');
    expect(counted(repo)).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a record path that was a folder when the range started is judged by its own content', () => {
  const repo = onMain({ [RECORD + '/part.txt']: 'part\n' });
  try {
    claimOn(repo);
    gitRun(repo, 'rm', '-q', '-r', RECORD);
    put(repo, asLines('now a file'), 'research');
    expect(counted(repo)).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);
