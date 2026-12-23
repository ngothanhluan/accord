// A planning folder that is its own git repository must not cost the session its rules: a shell left standing in it, or in any folder below it, still gets the rules, the anchor of the
// ticket in work and its stage line from the repository around it that holds `accord/`. A repository that has its own `accord/` folder is never passed over for an outer one.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { cleanup, commitAll, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { laneTicket } from '../../../test/helpers/lane.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A lane repository on the branch of its ticket T-1. */
function onTicket(): string {
  const repo = makeLaneRepo();
  dirs.push(repo);
  commitAll(repo);
  gitRun(repo, 'checkout', '-q', '-b', 't/T-1');
  return repo;
}

/** `<repo>/<rel>` made a git repository of its own, with one commit. */
function nest(repo: string, rel = '.planning', files: Record<string, string> = { 'STATE.md': 'state\n' }): string {
  const dir = join(repo, rel);
  writeFiles(dir, files);
  gitRun(dir, 'init', '-q');
  commitAll(dir);
  return dir;
}

const input = (cwd: string, more: Record<string, string> = {}): string => JSON.stringify({ cwd, session_id: 's-1', ...more });
/** One hook run whose session stands in `cwd`: the folder the process runs in and the folder stdin names are the same. */
const hookIn = (event: string, cwd: string, more: Record<string, string> = {}) => run(['hook', event], cwd, {}, input(cwd, more));
const compact = (cwd: string) => hookIn('session-resume', cwd, { source: 'compact' });

/** The nested call answers exactly as the call from the repository's root does. */
async function sameAsFromRoot(repo: string, cwd: string): Promise<void> {
  const atRoot = await compact(repo);
  expect(atRoot.out.startsWith('# accord rules\n')).toBe(true);
  expect(atRoot.out).toContain('# Anchor: T-1');
  expect(atRoot.out).toContain('stage file: ');
  const nested = await compact(cwd);
  expect({ code: nested.code, out: nested.out, err: nested.err }).toEqual({ code: 0, out: atRoot.out, err: atRoot.err });
}

it('risk:regression a compaction in a nested repository keeps the rules, the anchor and the stage line', async () => {
  const repo = onTicket();
  await sameAsFromRoot(repo, nest(repo));
});

it('risk:regression a compaction below the top of a nested repository keeps the rules, the anchor and the stage line', async () => {
  const repo = onTicket();
  const below = join(nest(repo), 'phases', 'x');
  mkdirSync(below, { recursive: true });
  await sameAsFromRoot(repo, below);
});

it('risk:complex-branching an inner repository with its own accord folder is the one a compaction there reads', async () => {
  const repo = onTicket();
  const inner = nest(repo, 'inner', {
    'accord/config.yml': gitRun(repo, 'show', 'HEAD:accord/config.yml'),
    'accord/tickets/T-2.md': laneTicket('T-2'),
  });
  gitRun(inner, 'checkout', '-q', '-b', 't/T-2');
  const r = await compact(inner);
  expect(r.code).toBe(0);
  expect(r.out).toContain('# Anchor: T-2');
  expect(r.out).not.toContain('# Anchor: T-1');
});
