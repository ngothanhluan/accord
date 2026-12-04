// Phase 9 D-01, D-02, D-03 (9-ac-1, 9-ac-2): a failing `accord scout check` prints the next scout dispatch one rung up the ladder, counted by the CLI from its own pending store keyed by the report file, never by a number the session passes.
// Real git, in-process runCli; the reply lives in its own temp folder outside the repository.
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const reply = (path: string): string => `## Files\n- \`${path}\`\n\n## Facts\n- the export sits at src/a.ts:1\n`;
const lastLine = (out: string): string => out.trimEnd().split('\n').pop() as string;

/** A repository holding the config and src/a.ts, and a reply file outside it. */
function sandbox(config = CONFIG): { repo: string; file: string } {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': config, 'src/a.ts': 'export const a = 1;\n' });
  commitMsg(repo, 'base');
  const folder = mkdtempSync(join(tmpdir(), 'accord-scout-'));
  dirs.push(folder);
  return { repo, file: join(folder, 'reply.md') };
}

const stored = (repo: string): string[] => {
  try {
    return readdirSync(join(repo, '.git', 'accord', 'scout-runs')).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
};

it('risk:complex-branching two failing replies in one file print retry 1/3 then retry 2/3 from the CLI own count (9-ac-1, D-03)', async () => {
  const { repo, file } = sandbox();
  writeFileSync(file, reply('src/missing.ts'));
  const first = await run(['scout', 'check', file], repo);
  expect(first.code, first.out + first.err).toBe(1);
  expect(first.out).toContain('fail: ## Files lists src/missing.ts, which git does not track');
  expect(first.out).toContain('scout check failed: 1 failure\n');
  expect(lastLine(first.out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');

  writeFileSync(file, reply('src/other-missing.ts'));
  const second = await run(['scout', 'check', file], repo);
  expect(second.code, second.out + second.err).toBe(1);
  expect(second.out).toContain('scout check failed: 1 failure\n');
  expect(lastLine(second.out)).toBe('retry 2/3: dispatch accord-scout model=sonnet effort=medium');
  expect(stored(repo)).toHaveLength(1);
  expect(readFileSync(join(repo, '.git', 'accord', 'scout-runs', stored(repo)[0]), 'utf8')).toContain('"v":1');
}, 120_000);
