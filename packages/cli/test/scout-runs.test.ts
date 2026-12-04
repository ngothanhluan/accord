// Phase 9 D-08, 9-ac-5 and Ruling R7, R8: `accord scout check <file> --ticket <id> --save` commits, in the one commit it already makes, `accord/tickets/<id>/scout.md` and one record per attempt of that report file under
// `accord/tickets/<id>/scout-runs/`. A lane scout's attempts checked before the ticket existed join it through the same save. Real git with a local bare origin.
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const PASSING = '## Files\n- `src/a.ts`\n\n## Facts\n- the export sits at src/a.ts:1\n';
const FAILING = '## Files\n- `src/untracked.ts`\n';
const SCOUT = 'accord/tickets/T-1/scout.md';

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'accord-scout-'));
  dirs.push(dir);
  return dir;
}

interface Box {
  repo: string;
  bare: string;
  /** The checked reply, outside the repository. */
  reply: string;
}

/** main holds the config, T-1 and src/a.ts and is pushed to a bare origin; the checkout is then on t/T-1. */
function sandbox(): Box {
  const bare = temp();
  gitRun(bare, 'init', '-q', '--bare');
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/a.ts': 'export const a = 1;\n' });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'remote', 'add', 'origin', bare);
  gitRun(repo, 'push', '-q', '-u', 'origin', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  const reply = join(temp(), 'reply.md');
  writeFileSync(reply, FAILING);
  return { repo, bare, reply };
}

const head = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim();
const committed = (repo: string): string[] => gitRun(repo, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').filter((l) => l !== '').sort();
/** The pending store's files of a clone (one per report file with attempts waiting). */
const stored = (repo: string): string[] => {
  const folder = join(repo, '.git', 'accord', 'scout-runs');
  return existsSync(folder) ? readdirSync(folder).filter((n) => n.endsWith('.json')) : [];
};
const record = (repo: string, rel: string): unknown => JSON.parse(readFileSync(join(repo, rel), 'utf8'));

it('risk:data-loss a lane scout\'s two attempts checked with no ticket are committed with scout.md by --save, one record each, and the pending key is dropped (9-ac-5, D-08)', async () => {
  const b = sandbox();
  const one = await run(['scout', 'check', b.reply], b.repo);
  expect(one.code, one.out + one.err).toBe(1);
  expect(one.out).toContain('retry 1/3');
  writeFileSync(b.reply, PASSING);
  const two = await run(['scout', 'check', b.reply], b.repo);
  expect(two.code, two.out + two.err).toBe(0);
  expect(stored(b.repo)).toHaveLength(1);

  const r = await run(['scout', 'check', b.reply, '--ticket', 'T-1', '--save'], b.repo);
  expect(r.code, r.out + r.err).toBe(0);
  const files = committed(b.repo);
  expect(files).toHaveLength(3);
  expect(files[2]).toBe(SCOUT); // sorted: scout-runs/ comes before scout.md
  expect(files[0]).toMatch(/^accord\/tickets\/T-1\/scout-runs\/001-[0-9a-f]{8}\.json$/);
  expect(files[1]).toMatch(/^accord\/tickets\/T-1\/scout-runs\/002-[0-9a-f]{8}\.json$/);
  const text1 = readFileSync(join(b.repo, files[0]), 'utf8');
  expect(text1.endsWith('\n') && text1.trim().split('\n').length === 1).toBe(true);
  expect(record(b.repo, files[0])).toEqual({ v: 1, ticket: 'T-1', attempt: 1, kind: 'first', asked: { model: 'haiku', effort: 'low' }, pass: false, kinds: ['files-untracked'], candidates: { listed: 0, confirmed: 0, rejected: 0 } });
  expect(record(b.repo, files[1])).toEqual({ v: 1, ticket: 'T-1', attempt: 2, kind: 'repair', asked: { model: 'haiku', effort: 'high' }, pass: true, kinds: [], candidates: { listed: 0, confirmed: 0, rejected: 0 } });
  expect(stored(b.repo)).toEqual([]);
  expect(gitRun(b.bare, 'rev-parse', 'refs/heads/t/T-1').trim()).toBe(head(b.repo));
  expect(gitRun(b.repo, 'status', '--porcelain').trim()).toBe('');
}, 180_000);

