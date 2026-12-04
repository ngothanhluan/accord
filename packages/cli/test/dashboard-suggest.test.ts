// Phase 9 D-11, 9-ac-7 and 9-ac-11: `accord dashboard --suggestions` prints a scout suggestion over the last 5 scored tickets with run records, computed from git; nothing is written.
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { scoutRunText } from '@accord-dev/accord-core';
import { CONFIG, done } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, mergeMsg, run, writeFiles } from './helpers/repo.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const NONE = { listed: 0, confirmed: 0, rejected: 0 };

/** One record file: the attempt number, its kind, the rung it was asked of and whether it passed. */
interface Attempt {
  kind?: 'first' | 'repair' | 'candidates';
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  pass?: boolean;
}

/** What T-<n> did: the source and the test are always changed by its diff; `scoutListsTest` says whether its scout.md named the test; `attempts` are its record files (one passing first try at haiku low by default). */
interface Plan {
  scoutListsTest: boolean;
  attempts?: Attempt[];
  /** Review WR-04: also commit one record file of this many bytes (never valid JSON). */
  bulky?: number;
  /** Review WR-06: the ticket's diff only creates a file, so its truth is empty. */
  createdOnly?: boolean;
}

/**
 * main holds the config and, for every ticket n, `src/<n>.ts` and `test/<n>.test.ts`. Each ticket T-n (oldest first, one day apart) is a branch that saves its scout.md and its record files, then changes both
 * files and adds its done records, and is merged with `--no-ff`. The repository ends on main with a clean tree.
 */
function build(plans: Plan[]): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  const base: Files = { 'accord/config.yml': CONFIG };
  plans.forEach((_, i) => {
    base[`src/${i + 1}.ts`] = 'export const v = 1;\n';
    base[`test/${i + 1}.test.ts`] = 'one\n';
  });
  writeFiles(repo, base);
  commitMsg(repo, 'base', new Date(T0));
  gitRun(repo, 'branch', '-M', 'main');
  plans.forEach((plan, i) => {
    const n = i + 1;
    const id = `T-${n}`;
    const when = new Date(T0 + n * DAY);
    gitRun(repo, 'switch', '-q', '-c', `t/${id}`);
    const records: Files = {};
    (plan.attempts ?? [{}]).forEach((a, k) => {
      records[`accord/tickets/${id}/scout-runs/${String(k + 1).padStart(3, '0')}-${String(n).padStart(2, '0')}${String(k).padStart(6, '0')}.json`] = scoutRunText({
        v: 1,
        ticket: id,
        attempt: k + 1,
        kind: a.kind ?? 'first',
        asked: { model: a.model ?? 'haiku', effort: a.effort ?? 'low' },
        pass: a.pass ?? true,
        kinds: [],
        candidates: NONE,
      });
    });
    if (plan.bulky !== undefined) records[`accord/tickets/${id}/scout-runs/099-bbbbbbbb.json`] = 'x'.repeat(plan.bulky);
    writeFiles(repo, { [`accord/tickets/${id}/scout.md`]: `## Files\n- \`src/${n}.ts\`\n${plan.scoutListsTest ? `- \`test/${n}.test.ts\`\n` : ''}\n## Facts\n- the export sits at src/${n}.ts:1\n`, ...records });
    commitMsg(repo, `scout: ${id}`, when);
    const files: Files = plan.createdOnly === true ? { [`src/created${n}.ts`]: 'export const v = 2;\n' } : { [`src/${n}.ts`]: 'export const v = 2;\n', [`test/${n}.test.ts`]: 'two\n' };
    done(files, id);
    writeFiles(repo, files);
    commitMsg(repo, `work: ${id}`, when);
    gitRun(repo, 'switch', '-q', 'main');
    mergeMsg(repo, `t/${id}`, `Merge pull request #${n} from t/${id}`);
  });
  return repo;
}

const MISSED_TEST = "suggest: the scout missed test files on 4 of the last 5 scored tickets: queue a ticket to add test files to the candidate list, on the owner's yes";

it("risk:complex-branching five done tickets, four of which missed their test, make `dashboard --suggestions` print one suggestion and change nothing (9-ac-7, D-11)", async () => {
  const repo = build([{ scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: true }]);
  const before = gitRun(repo, 'rev-parse', 'HEAD').trim();
  const plain = await run(['dashboard', '--no-fetch'], repo);
  expect(plain.code).toBe(0);
  expect(plain.out).not.toContain('suggest:');

  const res = await run(['dashboard', '--suggestions', '--no-fetch'], repo);
  expect(res.code).toBe(0);
  // the dashboard text is as it is without the flag, then exactly one suggestion line
  expect(res.out.startsWith(plain.out)).toBe(true);
  expect(res.out.slice(plain.out.length)).toBe(MISSED_TEST + '\n');
  // WR-05: the line before the suggest: lines is the actions line that step 3 of the /accord skill reads
  const shown = res.out.trimEnd().split('\n');
  const beforeSuggestions = shown.slice(0, shown.findIndex((l) => l.startsWith('suggest:')));
  expect(beforeSuggestions[beforeSuggestions.length - 1]).toBe(plain.out.trimEnd().split('\n').pop());
  // no file, no ticket, no commit
  expect(gitRun(repo, 'status', '--porcelain').trim()).toBe('');
  expect(gitRun(repo, 'rev-parse', 'HEAD').trim()).toBe(before);
});

it('risk:resource one committed record file of 65 MiB is skipped like a malformed one, and the suggestion over the other tickets still prints (9-ac-7, T-09-08, WR-04)', async () => {
  const repo = build([{ scoutListsTest: false, bulky: 65 * 1024 * 1024 }, { scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: true }]);
  const plain = await run(['dashboard', '--no-fetch'], repo);
  const res = await run(['dashboard', '--suggestions', '--no-fetch'], repo);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out.slice(plain.out.length)).toBe(MISSED_TEST + '\n');
}, 120_000);

it('risk:calculation a done ticket whose diff only created files has an empty truth, is not scored and does not make a fifth: four missed-test tickets and that one print no suggestion (9-ac-7, D-11, D-13, WR-06)', async () => {
  const repo = build([{ scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: true, createdOnly: true }]);
  const plain = await run(['dashboard', '--no-fetch'], repo);
  const res = await run(['dashboard', '--suggestions', '--no-fetch'], repo);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toBe(plain.out);
});

/** The git argument lists the CLI started while `fn` ran. */
async function counted(fn: () => Promise<unknown>): Promise<string[][]> {
  spawnLog.calls = [];
  spawnLog.on = true;
  try {
    await fn();
  } finally {
    spawnLog.on = false;
  }
  return spawnLog.calls;
}

// A ticket's truth is listed by its folder pathspec (`ticketTruthArgs.commits`) and read by one diff of the commit against its first parent (`.diff`); the default dashboard runs `--name-status` and
// `--diff-filter=A` calls of its own, so those flags are no signature.
const folderCall = (a: string[]) => a.some((x) => /^accord\/tickets\/T-\d+\/$/.test(x));
const diffCall = (a: string[]) => a.some((x) => x.endsWith('^1'));

it('risk:regression without the flag no git call lists a ticket folder or reads a ticket diff, and with it both happen (9-ac-11, D-11)', async () => {
  const repo = build([{ scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: true }]);
  for (const argv of [['dashboard', '--no-fetch'], ['dashboard', '--json', '--no-fetch']]) {
    const calls = await counted(() => run(argv, repo));
    expect(calls.length).toBeGreaterThan(0); // the counter is on: the dashboard itself runs git
    expect(calls.filter(folderCall)).toEqual([]);
    expect(calls.filter(diffCall)).toEqual([]);
  }
  const calls = await counted(() => run(['dashboard', '--suggestions', '--no-fetch'], repo));
  expect(calls.filter(folderCall).length).toBeGreaterThanOrEqual(1);
  expect(calls.filter(diffCall).length).toBeGreaterThanOrEqual(1);
});

it('risk:regression --suggestions does not go with --json: exit 2 and nothing printed on stdout (9-ac-11, D-11)', async () => {
  const repo = build([{ scoutListsTest: false }]);
  const res = await run(['dashboard', '--suggestions', '--json', '--no-fetch'], repo);
  expect(res.code).toBe(2);
  expect(res.out).toBe('');
  expect(res.err).toContain('--suggestions prints text lines and does not go with --json; nothing was read');
});

it('risk:regression fewer than 5 scored tickets print the dashboard and no suggestion (9-ac-7, D-11)', async () => {
  const repo = build([{ scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: false }, { scoutListsTest: false }]);
  const plain = await run(['dashboard', '--no-fetch'], repo);
  const res = await run(['dashboard', '--suggestions', '--no-fetch'], repo);
  expect(res.code).toBe(0);
  expect(res.out).toBe(plain.out);
});

const REPO_ROOT = new URL('../../../', import.meta.url);
const text = (path: string): string => readFileSync(new URL(path, REPO_ROOT), 'utf8');

it('risk:regression the flightdeck pane runs `dashboard --json` and `dashboard --json --no-fetch` and never passes the flag (9-ac-11, D-11)', () => {
  const pane = text('packages/core/panel/register.js');
  expect(pane).not.toContain('suggestions');
  const calls = [...pane.matchAll(/cli\(\$, \[([^\]]*)\]/g)].map((m) => (m[1] as string).replace(/\s+/g, ''));
  const dashboards = calls.filter((c) => c.startsWith("'dashboard'"));
  expect(dashboards.length).toBeGreaterThanOrEqual(2);
  for (const c of dashboards) expect(["'dashboard','--json'", "'dashboard','--json','--no-fetch'"]).toContain(c);
});

it('risk:regression only the /accord dashboard step runs `accord dashboard --suggestions`, and it says a suggest: line becomes a ticket only on the owner\'s yes (9-ac-7, D-11)', () => {
  const skill = text('packages/core/skills/accord/SKILL.md');
  const step = skill.split('\n').find((l) => l.startsWith('1. Run `accord worktree clean`')) as string;
  expect(step).toContain('`accord dashboard --suggestions`');
  expect(step).toContain('When it exits 2, show its message and stop.');
  expect(step).toContain("A `suggest:` line becomes a ticket only on the owner's yes, through `/accord queue`.");
  expect(skill.split('\n')).toContain('3. Offer the commands the last line before any `suggest:` lines names.'); // WR-05: the suggest: lines come after the actions line
  expect(skill.match(/accord dashboard --suggestions/g)).toHaveLength(1);
  expect(text('packages/core/skills/shared/finish.md')).not.toContain('--suggestions');
  expect(text('packages/core/skills/accord/upgrade.md')).not.toContain('--suggestions');
});
