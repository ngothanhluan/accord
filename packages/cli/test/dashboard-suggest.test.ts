// Phase 9 D-11, 9-ac-7 and 9-ac-11: `accord dashboard --suggestions` prints a scout suggestion over the last 5 scored tickets with run records, computed from git; nothing is written.
import { afterEach, expect, it } from 'vitest';
import { scoutRunText } from '@accord-dev/accord-core';
import { CONFIG, done } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, mergeMsg, run, writeFiles } from './helpers/repo.js';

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
    writeFiles(repo, { [`accord/tickets/${id}/scout.md`]: `## Files\n- \`src/${n}.ts\`\n${plan.scoutListsTest ? `- \`test/${n}.test.ts\`\n` : ''}\n## Facts\n- the export sits at src/${n}.ts:1\n`, ...records });
    commitMsg(repo, `scout: ${id}`, when);
    const files: Files = { [`src/${n}.ts`]: 'export const v = 2;\n', [`test/${n}.test.ts`]: 'two\n' };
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
  // no file, no ticket, no commit
  expect(gitRun(repo, 'status', '--porcelain').trim()).toBe('');
  expect(gitRun(repo, 'rev-parse', 'HEAD').trim()).toBe(before);
});
