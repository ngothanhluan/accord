// CLI-05 `accord status` end to end, in-process through runCli with injected streams and an explicit
// cwd (STACK Decision 7). Three contracts are under test: the exact table text (a text golden is the
// only way to pin a table), the character-set invariants that make that table safe on a legacy Windows
// console — ASCII only, no escape, one row per line (PITFALLS section 12, T-05-11) — and the D-93
// archived filter with its never-silent hidden count.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StatusRow } from '@accord-dev/accord-core';
import { approve, laneTicket, P, PLAN, type Files } from '../../../test/helpers/lane.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitAll, commitAllAt, gitRun, makeLaneRepo, makeRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig()));

const ESC = String.fromCharCode(27);

/** Reports the offending character and its index; a bare regex failure message says nothing. */
function firstNonAscii(text: string): string | undefined {
  for (let i = 0; i < text.length; i++) {
    const cp = text.charCodeAt(i);
    if (cp > 127) return `index ${i}: U+${cp.toString(16).padStart(4, '0')} ${JSON.stringify(text[i])}`;
  }
  return undefined;
}

/** A schema-valid ticket body; `extra` carries the frontmatter keys the case is actually about. */
function ticket(id: string, extra: string): string {
  return `---
id: ${id}
title: ${id} fixture
type: story
${extra}
---

## Intent
Added by the status test sandbox.

## Requirements
- WHEN a case needs this ticket the system SHALL render one row

## Acceptance criteria
\`\`\`gherkin
Feature: ${id}

  @ac-1
  Scenario: One row
    When status runs
    Then the row appears
\`\`\`

## Open questions
- [x] None.

## Plan
- [x] Done
${extra.includes('status: dropped') ? '\n## Dropped\nSuperseded.\n' : ''}`;
}

/** The core form of `accord approve`: writes approved_hash into the ticket file, with no process started. */
function approveIn(repo: string, id: string): void {
  const files: Files = { [P(id)]: readFileSync(join(repo, P(id)), 'utf8') };
  approve(files, id);
  writeFileSync(join(repo, P(id)), files[P(id)]);
}

function addTicket(repo: string, id: string, extra: string): void {
  writeFileSync(join(repo, 'accord', 'tickets', id + '.md'), ticket(id, extra));
}

describe('accord status', () => {
  let repo: string;

  beforeAll(() => {
    repo = makeRepo('valid-build');
  });
  afterAll(() => {
    cleanup(repo);
  });

  it('exits 0 and writes the table, matching the golden byte for byte', async () => {
    const { code, out, err } = await run(['status'], repo);
    expect(code).toBe(0);
    expect(err).toBe('');
    await expect(out).toMatchFileSnapshot('./__golden__/valid-build.status.txt');
  });

  it('writes only ASCII, with no escape and no backslash (PITFALLS section 12, T-05-03)', async () => {
    const { out } = await run(['status'], repo);
    expect(firstNonAscii(out)).toBeUndefined();
    expect(out).not.toContain(ESC);
    expect(out).not.toContain('\\');
  });

  it('puts every row on exactly one line', async () => {
    const { out } = await run(['status', '--json'], repo);
    const rows = JSON.parse(out) as StatusRow[];
    const text = (await run(['status'], repo)).out;
    // header, separator, one line per row, summary — and nothing else.
    expect(text.split('\n').length - 1).toBe(rows.length + 3);
    expect(text.endsWith('\n')).toBe(true);
  });

  it('--json writes the StatusRow array verbatim, with no wrapper key (D-98)', async () => {
    const { code, out, err } = await run(['status', '--json'], repo);
    expect(code).toBe(0);
    expect(err).toBe('');
    const rows = JSON.parse(out) as StatusRow[];
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.map((r) => r.id)).toEqual(['EPIC-1', 'LOGIN-1']);
  });

  it('renders the rows in the order core returned them, never re-sorting (D-92)', async () => {
    const { out: json } = await run(['status', '--json'], repo);
    const { out: text } = await run(['status'], repo);
    const ids = (JSON.parse(json) as StatusRow[]).map((r) => r.id);
    const rendered = text
      .split('\n')
      .slice(2)
      .filter((l) => l.trim() !== '' && !l.startsWith('-') && /^\S/.test(l))
      .map((l) => l.split(' ')[0])
      .filter((id) => ids.includes(id));
    expect(rendered).toEqual(ids);
  });
});

describe('accord status archived filter (D-93)', () => {
  let repo: string;

  beforeAll(() => {
    repo = makeRepo('valid-build');
    addTicket(repo, 'OLD-1', 'status: archived\nparent: EPIC-1');
  });
  afterAll(() => {
    cleanup(repo);
  });

  it('hides the archived ticket, shows it under --all, and names the hidden count', async () => {
    const plain = await run(['status'], repo);
    const all = await run(['status', '--all'], repo);
    const rows = (out: string) => out.split('\n').length - 1;
    expect(rows(all.out)).toBe(rows(plain.out) + 1);
    expect(plain.out).toContain('1 archived ticket hidden');
    expect(plain.out).not.toContain('OLD-1');
    expect(all.out).toContain('OLD-1');
  });

  it('--json keeps stdout a bare array and puts the hidden count on stderr (D-93, D-98)', async () => {
    const { code, out, err } = await run(['status', '--json'], repo);
    expect(code).toBe(0);
    const rows = JSON.parse(out) as StatusRow[];
    expect(rows.map((r) => r.id)).toEqual(['EPIC-1', 'LOGIN-1']);
    expect(err.trim().split('\n')).toHaveLength(1);
    expect(err).toContain('1 archived ticket hidden');
  });

  it('--json --all leaves stderr empty and includes the archived ticket', async () => {
    const { out, err } = await run(['status', '--json', '--all'], repo);
    expect(err).toBe('');
    expect((JSON.parse(out) as StatusRow[]).map((r) => r.id)).toContain('OLD-1');
  });
});

describe('accord status dropped filter (spec section 3)', () => {
  let repo: string;

  beforeAll(() => {
    repo = makeRepo('valid-build');
    addTicket(repo, 'GONE-1', 'status: dropped\nparent: EPIC-1');
  });
  afterAll(() => {
    cleanup(repo);
  });

  it('hides the dropped ticket, names it, and --all shows it', async () => {
    const plain = await run(['status'], repo);
    expect(plain.out).toContain('1 dropped or archived ticket hidden (--all shows them)');
    expect(plain.out).not.toContain('GONE-1');
    expect((await run(['status', '--all'], repo)).out).toContain('GONE-1');
  });

  it('--json keeps the note on stderr', async () => {
    const { out, err } = await run(['status', '--json'], repo);
    expect((JSON.parse(out) as StatusRow[]).map((r) => r.id)).not.toContain('GONE-1');
    expect(err).toContain('1 dropped or archived ticket hidden');
  });

  it('archived-only keeps the 0.1.0 wording', async () => {
    const only = makeRepo('valid-build');
    addTicket(only, 'OLD-1', 'status: archived\nparent: EPIC-1');
    try {
      expect((await run(['status'], only)).out).toContain('1 archived ticket hidden (--all shows them)');
    } finally {
      cleanup(only);
    }
  });
});

describe('accord status long values (T-05-12)', () => {
  let repo: string;

  beforeAll(() => {
    repo = makeRepo('valid-build');
    addTicket(repo, 'LONG-1', 'status: open\nparent: EPIC-1\ntracker:\n  shortcut: ' + 'x'.repeat(60));
  });
  afterAll(() => {
    cleanup(repo);
  });

  it('truncates the over-long cell visibly and keeps the row one line of the usual length', async () => {
    const { out } = await run(['status'], repo);
    const lines = out.split('\n').filter((l) => l !== '');
    const long = lines.find((l) => l.startsWith('LONG-1'));
    expect(long).toBeDefined();
    expect(long?.trimEnd().endsWith('...')).toBe(true);
    // Every table line (all but the trailing summary) is the same width, so nothing wrapped.
    const widths = new Set(lines.slice(0, -1).map((l) => l.length));
    expect([...widths]).toHaveLength(1);
    expect(firstNonAscii(out)).toBeUndefined();
  });
});

// The ASCII invariant above runs against an all-ASCII fixture, so it holds whatever the sanitiser
// does. These cases carry the characters the rule exists to stop — a box-drawing glyph, an em dash,
// French diacritics, an astral emoji — through the two columns a ticket author controls without
// the tracker adapter in the path: the id, which is the file stem, and a frontmatter tracker value.
describe('accord status non-ASCII input (STACK Decision 5, T-05-11)', () => {
  let repo: string;

  beforeAll(() => {
    repo = makeRepo('valid-build');
    addTicket(repo, 'UNI-1', 'status: open\nparent: EPIC-1\ntracker:\n  shortcut: "Été—█💩"');
    addTicket(repo, 'É█-1', 'status: open\nparent: EPIC-1');
  });
  afterAll(() => {
    cleanup(repo);
  });

  it('renders no character above code point 127, whatever the ticket carries', async () => {
    const { code, out } = await run(['status'], repo);
    expect(code).toBe(0);
    expect(firstNonAscii(out)).toBeUndefined();
    expect(out).not.toContain('█'); // the box drawing the decision forbids, by name
    expect(out).toContain('UNI-1'); // and the row is still rendered, not dropped
  });
});

describe('accord status with no tickets', () => {
  let repo: string;

  beforeAll(() => {
    repo = makeRepo('valid-build');
    rmSync(join(repo, 'accord', 'tickets'), { recursive: true, force: true, maxRetries: 5 });
    mkdirSync(join(repo, 'accord', 'tickets'));
  });
  afterAll(() => {
    cleanup(repo);
  });

  it('writes one explanatory line instead of an empty table, and exits 0', async () => {
    const { code, out } = await run(['status'], repo);
    expect(code).toBe(0);
    expect(out.split('\n').filter((l) => l !== '')).toHaveLength(1);
    expect(out).toContain('no tickets');
  });

  it('--json writes an empty array (D-98)', async () => {
    const { code, out, err } = await run(['status', '--json'], repo);
    expect(code).toBe(0);
    expect(out.trim()).toBe('[]');
    expect(err).toBe('');
  });
});

it('ac-1 a ticket untouched past the window shows its idle days', async () => {
  const repo = makeLaneRepo();
  try {
    approveIn(repo, 'T-1');
    writeFiles(repo, { 'accord/tickets/T-1/ledger.md': '## Tasks\n- task 1 done abc1234\n' });
    commitAllAt(repo, new Date(Date.now() - (18 * 24 + 1) * 3600 * 1000), 'plan: T-1 ready');
    const json = await run(['status', '--json'], repo);
    expect((JSON.parse(json.out) as StatusRow[])[0]).toMatchObject({ id: 'T-1', stage: 'build', idleDays: 18 });
    const text = await run(['status'], repo);
    expect(text.out).toContain('build 1/2 idle 18d');
  } finally {
    cleanup(repo);
  }
});

it('ac-2 a recent commit on the claim branch keeps the ticket active', async () => {
  const repo = makeLaneRepo();
  try {
    approveIn(repo, 'T-1');
    writeFiles(repo, { 'accord/tickets/T-1/ledger.md': '## Tasks\n- task 1 done abc1234\n' });
    commitAllAt(repo, new Date(Date.now() - (18 * 24 + 1) * 3600 * 1000), 'plan: T-1 ready');
    writeFiles(repo, { 'src/other.ts': 'export const x = 1;\n' });
    const tip = commitAllAt(repo, new Date(Date.now() - (2 * 24 + 1) * 3600 * 1000));
    gitRun(repo, 'branch', 't/T-1');
    gitRun(repo, 'reset', '-q', '--hard', 'HEAD~1');
    const expectActive = async () => {
      const json = await run(['status', '--json'], repo);
      const row = (JSON.parse(json.out) as StatusRow[])[0];
      expect(row).toMatchObject({ id: 'T-1', stage: 'build' });
      expect(row).not.toHaveProperty('idleDays');
      expect((await run(['status'], repo)).out).not.toContain('idle');
    };
    await expectActive(); // local branch
    gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-1', tip);
    gitRun(repo, 'branch', '-q', '-D', 't/T-1');
    await expectActive(); // remote-tracking only
  } finally {
    cleanup(repo);
  }
});

const PLAN3 = PLAN + '## Task 3: Docs\ncovers: @ac-1\nfiles: src/export.ts\nverify: export#writes-csv\nWrite the docs.\n';

it('ac-1 a ticket filed only on its pushed claim branch shows at that branch stage without a fetch', async () => {
  const repo = makeLaneRepo();
  let clone: string | undefined;
  try {
    const baseSha = commitAll(repo);
    writeFiles(repo, { 'accord/tickets/T-2.md': laneTicket('T-2') });
    approveIn(repo, 'T-2');
    writeFiles(repo, { 'accord/tickets/T-2/plan.md': PLAN3 });
    commitAll(repo, 'plan: T-2 ready');
    writeFiles(repo, { 'accord/tickets/T-2/ledger.md': '## Tasks\n- task 1 done abc1234\n' });
    const tip = commitAll(repo, 'task 1');
    gitRun(repo, 'update-ref', 'refs/heads/t/T-2', tip);
    gitRun(repo, 'reset', '-q', '--hard', baseSha);
    // A blobless clone whose promisor remote stays reachable: a spawn that lazily fetches would fill the blob.
    gitRun(repo, 'config', 'uploadpack.allowFilter', 'true');
    gitRun(repo, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    clone = mkdtempSync(join(tmpdir(), 'accord-cli-'));
    gitRun(repo, 'clone', '-q', '--filter=blob:none', pathToFileURL(repo).href, clone);
    gitRun(clone, 'config', 'user.email', 'an@example.com');
    const sha = gitRun(clone, 'rev-parse', 'refs/remotes/origin/t/T-2:accord/tickets/T-2.md').trim();
    // BUG-LN-19: the variable, not the `--no-lazy-fetch` option, which git only has from 2.45; before it the probe threw on the option.
    const absent = () => execFileSync('git', ['cat-file', '-e', sha], { cwd: clone, stdio: 'ignore', env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } });
    expect(absent).toThrow();
    expect((await run(['status', '--json'], clone)).code).toBe(0);
    expect((await run(['dashboard'], clone)).code).toBe(0);
    expect(absent).toThrow();

    gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-2', tip);
    gitRun(repo, 'branch', '-q', '-D', 't/T-2');
    gitRun(repo, 'remote', 'add', 'origin', join(repo, 'no-such-remote'));
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    const json = await run(['status', '--json'], repo);
    expect(json.code).toBe(0);
    const row = (JSON.parse(json.out) as StatusRow[]).find((r) => r.id === 'T-2');
    expect(row).toMatchObject({ claimedBy: 'fixture@example.invalid', stage: 'build', tasksDone: 1, tasksTotal: 3, branch: 't/T-2' });
    // status never fetches; ST-LN-16: the dashboard makes one bounded fetch, which fails here and is said in one line
    expect(existsSync(join(repo, '.git', 'FETCH_HEAD'))).toBe(false);
    const dash = await run(['dashboard'], repo);
    expect(dash.code).toBe(0);
    const line = dash.out.split('\n').find((l) => l.includes('T-2'));
    expect(line).toContain('build 1/3');
    expect(line).toContain('fixture@example.invalid');
    expect(dash.out).toMatch(/^1 in progress/m);
    expect(dash.out.startsWith('fetch from origin failed')).toBe(true);
    expect(gitRun(repo, 'rev-parse', 'refs/remotes/origin/t/T-2').trim()).toBe(tip);
  } finally {
    cleanup(repo);
    if (clone !== undefined) cleanup(clone);
  }
});

// BUG-LN-19: git before 2.45 stops a whole `cat-file --batch` at the first blob a partial clone lacks ("could not fetch … from
// promisor remote"), where newer git prints `<spec> missing` and goes on. That stop is played here, on whatever git runs the test.
it('risk:regression on a git version before 2.45 a claim branch file a partial clone lacks reads as absent and status exits 0', async () => {
  const repo = makeLaneRepo();
  try {
    const baseSha = commitAll(repo);
    writeFiles(repo, { 'accord/tickets/T-2.md': laneTicket('T-2') });
    approveIn(repo, 'T-2');
    writeFiles(repo, { 'accord/tickets/T-2/plan.md': PLAN3 });
    commitAll(repo, 'plan: T-2 ready');
    writeFiles(repo, { 'accord/tickets/T-2/ledger.md': '## Tasks\n- task 1 done abc1234\n' });
    const tip = commitAll(repo, 'task 1');
    gitRun(repo, 'update-ref', 'refs/heads/t/T-2', tip);
    gitRun(repo, 'reset', '-q', '--hard', baseSha);
    // A second claim, asked for after the first one. Its plan differs, so none of its files is the blob that is lacked.
    writeFiles(repo, { 'accord/tickets/T-3.md': laneTicket('T-3') });
    approveIn(repo, 'T-3');
    writeFiles(repo, { 'accord/tickets/T-3/plan.md': PLAN3 + 'Say so in the log.\n' });
    commitAll(repo, 'plan: T-3 ready');
    writeFiles(repo, { 'accord/tickets/T-3/ledger.md': '## Tasks\n- task 1 done abc1234\n' });
    gitRun(repo, 'update-ref', 'refs/heads/t/T-3', commitAll(repo, 'task 1'));
    gitRun(repo, 'reset', '-q', '--hard', baseSha);
    // The plan's blob is the one the stand-in's partial clone lacks: every batch that reaches it stops there, as old git does,
    // while a path a tree does not hold still reads `missing`.
    const lacked = gitRun(repo, 'rev-parse', tip + ':accord/tickets/T-2/plan.md').trim();
    const blobOf = (spec: string) => {
      try {
        return execFileSync('git', ['rev-parse', '--verify', '-q', spec], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch {
        return undefined;
      }
    };
    let stops = 0;
    const askedAfter: string[] = [];
    spawnLog.fail = (args, options) => {
      if (!args.includes('cat-file') || !args.includes('--batch') || typeof options?.input !== 'string') return false;
      const specs = options.input.split('\n');
      spawnLog.on = false; // the stand-in's own git is not the command's
      try {
        const at = specs.findIndex((spec) => spec.endsWith('/T-2/plan.md') && blobOf(spec) === lacked);
        if (at < 0) return false;
        stops++;
        askedAfter.push(...specs.slice(at + 1));
        const answered = at === 0 ? Buffer.alloc(0) : execFileSync('git', ['cat-file', '--batch'], { cwd: repo, input: specs.slice(0, at).join('\n') + '\n' });
        const stderr = `warning: lazy fetching disabled; some objects may not be available\nfatal: could not fetch ${lacked} from promisor remote\n`;
        return Object.assign(new Error('Command failed: git cat-file --batch'), { status: 128, stdout: answered, stderr: Buffer.from(stderr) });
      } finally {
        spawnLog.on = true;
      }
    };
    spawnLog.on = true;
    const json = await run(['status', '--json'], repo).finally(() => {
      spawnLog.on = false;
      spawnLog.fail = undefined;
    });
    expect(stops).toBeGreaterThan(0);
    expect(json.code).toBe(0);
    const rows = JSON.parse(json.out) as StatusRow[];
    // The ticket, read before the stop, is shown from its claim branch; the plan the clone lacks reads as absent, so no task is listed.
    expect(rows.find((r) => r.id === 'T-2')).toMatchObject({ claimedBy: 'fixture@example.invalid', branch: 't/T-2', stage: 'plan', tasksTotal: 0 });
    // Everything asked for after the stop is asked for again: the second claim keeps its ticket, plan and ledger.
    for (const file of ['T-3.md', 'T-3/plan.md', 'T-3/ledger.md']) {
      expect(askedAfter.filter((spec) => spec.endsWith(':accord/tickets/' + file)), file).not.toEqual([]);
    }
    expect(rows.find((r) => r.id === 'T-3')).toMatchObject({ claimedBy: 'fixture@example.invalid', branch: 't/T-3', stage: 'build', tasksDone: 1, tasksTotal: 3 });
  } finally {
    cleanup(repo);
  }
});

it('ac-2 the claim branch copy wins over an older checkout copy', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-2.md': laneTicket('T-2') });
  try {
    commitAll(repo);
    const base = gitRun(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    gitRun(repo, 'checkout', '-q', '-b', 't/T-2');
    await run(['approve', 'T-2'], repo);
    writeFiles(repo, { 'accord/tickets/T-2/plan.md': PLAN });
    const tip = commitAll(repo, 'plan: T-2 ready');
    gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-2', tip);
    gitRun(repo, 'checkout', '-q', base);
    gitRun(repo, 'branch', '-q', '-D', 't/T-2');
    const row = (JSON.parse((await run(['status', '--json'], repo)).out) as StatusRow[]).find((r) => r.id === 'T-2');
    expect(row).toMatchObject({ stage: 'build', tasksDone: 0, tasksTotal: 2 });
  } finally {
    cleanup(repo);
  }
});

it('risk:complex-branching a merged or checked out or ticketless claim branch keeps the checkout copy', async () => {
  const repo = makeLaneRepo({
    'accord/tickets/T-3.md': laneTicket('T-3'),
    'accord/tickets/T-4.md': laneTicket('T-4'),
  });
  try {
    commitAll(repo);
    const base = gitRun(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    // merged: the claim tip is an ancestor of HEAD, so the later archived copy on the base wins.
    gitRun(repo, 'branch', 't/T-3');
    writeFiles(repo, { 'accord/tickets/T-3.md': laneTicket('T-3', { frontmatter: ['status: archived'] }) });
    commitAll(repo, 'archive T-3');
    // ticketless: the claim ref holds no T-4 file.
    gitRun(repo, 'checkout', '-q', '-b', 'side');
    rmSync(join(repo, 'accord', 'tickets', 'T-4.md'));
    const side = commitAll(repo, 'drop T-4');
    gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-4', side);
    // checked out: the claim ref differs, but the current branch is t/T-1, so the working tree wins.
    gitRun(repo, 'checkout', '-q', base);
    gitRun(repo, 'checkout', '-q', '-b', 'side2');
    writeFiles(repo, { 'accord/tickets/T-1.md': laneTicket('T-1').replace('title: "Export"', 'title: "Other"') });
    const other = commitAll(repo, 'retitle T-1');
    gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-1', other);
    gitRun(repo, 'checkout', '-q', base);
    gitRun(repo, 'checkout', '-q', '-b', 't/T-1');
    await run(['approve', 'T-1'], repo);
    const rows = JSON.parse((await run(['status', '--json', '--all'], repo)).out) as StatusRow[];
    const by = (id: string) => rows.find((r) => r.id === id);
    expect(by('T-3')).toMatchObject({ status: 'archived' });
    expect(by('T-4')).toMatchObject({ stage: 'intent' });
    expect(by('T-1')?.stage).not.toBe('intent');
    expect(by('T-1')).toMatchObject({ title: 'Export' });
  } finally {
    cleanup(repo);
  }
});

it('risk:complex-branching an archived ticket on the checkout is not overlaid by an unmerged claim ref', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-2.md': laneTicket('T-2') });
  try {
    commitAll(repo);
    const base = gitRun(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    gitRun(repo, 'checkout', '-q', '-b', 't/T-2');
    await run(['approve', 'T-2'], repo);
    writeFiles(repo, { 'accord/tickets/T-2/plan.md': PLAN });
    const tip = commitAll(repo, 'plan: T-2 ready');
    gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-2', tip);
    gitRun(repo, 'checkout', '-q', base);
    gitRun(repo, 'branch', '-q', '-D', 't/T-2');
    // a squash merge: the checkout holds the final copy, the claim tip is not an ancestor of HEAD.
    writeFiles(repo, { 'accord/tickets/T-2.md': laneTicket('T-2', { frontmatter: ['status: archived'] }) });
    commitAll(repo, 'archive T-2');
    const rows = JSON.parse((await run(['status', '--json', '--all'], repo)).out) as StatusRow[];
    expect(rows.find((r) => r.id === 'T-2')).toMatchObject({ status: 'archived', stage: 'intent' });
  } finally {
    cleanup(repo);
  }
});

it('risk:complex-branching an archived ticket with a trailing comment on status is not overlaid by an unmerged claim ref', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-2.md': laneTicket('T-2') });
  try {
    commitAll(repo);
    const base = gitRun(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    gitRun(repo, 'checkout', '-q', '-b', 't/T-2');
    await run(['approve', 'T-2'], repo);
    writeFiles(repo, { 'accord/tickets/T-2/plan.md': PLAN });
    const tip = commitAll(repo, 'plan: T-2 ready');
    gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-2', tip);
    gitRun(repo, 'checkout', '-q', base);
    gitRun(repo, 'branch', '-q', '-D', 't/T-2');
    // a squash merge: the checkout holds the final copy, the claim tip is not an ancestor of HEAD.
    writeFiles(repo, { 'accord/tickets/T-2.md': laneTicket('T-2', { frontmatter: ['status: archived   # draft | open | archived | dropped'] }) });
    commitAll(repo, 'archive T-2');
    const rows = JSON.parse((await run(['status', '--json', '--all'], repo)).out) as StatusRow[];
    expect(rows.find((r) => r.id === 'T-2')).toMatchObject({ status: 'archived', stage: 'intent' });
  } finally {
    cleanup(repo);
  }
});

it('ac-3 a plan reaches build only after its ready commit and while clean', async () => {
  const repo = makeLaneRepo();
  const plan = 'accord/tickets/T-1/plan.md';
  const row = async (id = 'T-1') =>
    (JSON.parse((await run(['status', '--json'], repo)).out) as StatusRow[]).find((r) => r.id === id);
  const stageOf = async (id = 'T-1') => (await run(['anchor', id], repo)).out;
  try {
    approveIn(repo, 'T-1');
    commitAll(repo, 'plan: T-1 round 1, 1 Must, 0 Should');
    expect(await row()).toMatchObject({ stage: 'plan' });
    expect(await stageOf()).toContain('Stage: plan');

    writeFiles(repo, { [plan]: PLAN + '\n' });
    commitAll(repo, 'plan: T-1 ready');
    expect(await row()).toMatchObject({ stage: 'build', tasksDone: 0, tasksTotal: 2 });
    expect(await stageOf()).toContain('Stage: build 0/2');

    writeFiles(repo, { [plan]: PLAN + '\n\n' }); // unstaged
    expect(await row()).toMatchObject({ stage: 'plan' });
    expect(await stageOf()).toContain('Stage: plan');
    gitRun(repo, 'checkout', '--', plan);

    writeFiles(repo, { [plan]: PLAN + '\n\n' }); // staged
    gitRun(repo, 'add', plan);
    expect(await row()).toMatchObject({ stage: 'plan' });
    expect(await stageOf()).toContain('Stage: plan');
    gitRun(repo, 'reset', '-q', '--hard', 'HEAD');
    expect(await row()).toMatchObject({ stage: 'build' });

    writeFiles(repo, { 'accord/tickets/T-2.md': laneTicket('T-2'), 'accord/tickets/T-2/plan.md': PLAN }); // untracked
    approveIn(repo, 'T-2');
    expect(await row('T-2')).toMatchObject({ stage: 'plan' });
    expect(await row()).toMatchObject({ stage: 'build' });
    rmSync(join(repo, 'accord/tickets/T-2.md'));
    rmSync(join(repo, 'accord/tickets/T-2'), { recursive: true });

    const base = gitRun(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    gitRun(repo, 'checkout', '-q', '-b', 'side');
    writeFiles(repo, { [plan]: PLAN + '\n\n\n' });
    const tip = commitAll(repo, 'plan: T-1 ready');
    gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-1', tip);
    gitRun(repo, 'checkout', '-q', base);
    gitRun(repo, 'branch', '-q', '-D', 'side');
    writeFiles(repo, { [plan]: PLAN + 'dirty\n' });
    expect(await row()).toMatchObject({ stage: 'build' }); // claim ref: only its commits decide
    expect(await stageOf()).toContain('Stage: plan'); // checkout: the dirty plan
  } finally {
    cleanup(repo);
  }
});

const REC = (topic: string): string => '# ' + topic + '\n\nDate: 2026-10-30. Repository at `5c083d3`. Feeds the ticket.\n';

it('risk:complex-branching the claim view reads a research record only the claim branch holds and keeps the checkout copy of a shared one', async () => {
  const NEW = 'accord/research/2026-10-30-new.md';
  const OLD = 'accord/research/2026-10-29-old.md';
  const repo = makeLaneRepo({
    'accord/tickets/T-2.md': laneTicket('T-2', { frontmatter: ['research: ["' + NEW + '", "' + OLD + '"]'] }),
    [OLD]: REC('old'),
  });
  try {
    commitAll(repo);
    const base = gitRun(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    gitRun(repo, 'checkout', '-q', '-b', 't/T-2');
    writeFiles(repo, { [NEW]: REC('new'), [OLD]: '# old\n\nno header here\n' });
    const tip = commitAll(repo, 'research');
    gitRun(repo, 'update-ref', 'refs/remotes/origin/t/T-2', tip);
    gitRun(repo, 'checkout', '-q', base);
    gitRun(repo, 'branch', '-q', '-D', 't/T-2');
    expect(existsSync(join(repo, NEW))).toBe(false);
    const row = (JSON.parse((await run(['status', '--json'], repo)).out) as StatusRow[]).find((r) => r.id === 'T-2');
    expect(row).toMatchObject({ errors: 0 });
    const lint = await run(['lint'], repo);
    expect(lint.code).toBe(1);
    expect(lint.out + lint.err).toContain('lint.research-reference');
    expect(lint.out + lint.err).toContain(NEW);
  } finally {
    cleanup(repo);
  }
});
