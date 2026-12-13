// A goal epic: `accord new ticket --type epic --lane L --split <file>` with `done_when` and no stories writes the epic alone, with its
// `## Done when` filled and its `## Approach` left as the template has it. Real files and real git in a tmp sandbox.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, commitAll, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { useSandboxes } from './helpers/worktree.js';
import { CONFIG } from '../../../test/helpers/lane.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs) };
});

useSandboxes([{ tickets: ['ST-9', 'ST-10'] }]);

const repos: string[] = [];
afterEach(() => {
  while (repos.length > 0) cleanup(repos.pop() as string);
});

/** A repository whose config assigns ids to the person AN, with one commit. */
function sandbox(): string {
  const repo = makeEmptyRepo();
  repos.push(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG + 'people:\n  "an@example.com": AN\n' });
  commitAll(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  return repo;
}
const listing = (repo: string): string[] => (existsSync(join(repo, 'accord', 'tickets')) ? readdirSync(join(repo, 'accord', 'tickets')).sort() : []);

const GOAL = ['title: Export reports', 'intent:', '  - Users take their data out.', 'done_when:', '  - users download a CSV', ''].join('\n');

it('risk:regression a split with done_when and no stories writes exactly one epic with its Done when filled and lints clean', async () => {
  const repo = sandbox();
  writeFileSync(join(repo, 'split.yml'), GOAL);
  const r = await run(['new', 'ticket', '--type', 'epic', '--lane', 'L', '--split', 'split.yml', '--related', 'none'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('accord/tickets/EP-AN-1.md\n');
  expect(listing(repo)).toEqual(['EP-AN-1.md']);

  const epic = readFileSync(join(repo, 'accord', 'tickets', 'EP-AN-1.md'), 'utf8');
  expect(epic).toContain('\n## Done when\n');
  expect(epic).toMatch(/\n## Done when\n<!--[^]*?-->\n- users download a CSV\n\n## Vetoes\n/);
  expect(epic.indexOf('## Intent')).toBeLessThan(epic.indexOf('## Done when'));
  // the Approach section keeps only the template comment: no story is listed
  const approach = epic.slice(epic.indexOf('\n## Approach\n') + '\n## Approach\n'.length);
  expect(approach.trim().startsWith('<!--') && approach.trim().endsWith('-->')).toBe(true);
  expect(approach).not.toMatch(/^- /m);

  const lint = await run(['lint'], repo);
  expect(lint.code, lint.out + lint.err).toBe(0);
  expect(lint.out).toContain('0 errors');
}, 60_000);

it('risk:regression a split with neither stories nor done_when is refused and nothing is written', async () => {
  const repo = sandbox();
  writeFileSync(join(repo, 'split.yml'), 'title: Export reports\nintent:\n  - Users take their data out.\n');
  const r = await run(['new', 'ticket', '--type', 'epic', '--lane', 'L', '--split', 'split.yml', '--related', 'none'], repo);
  expect(r.code).toBe(2);
  expect(r.out + r.err).toContain('or give done_when for a goal epic with no stories yet');
  expect(listing(repo)).toEqual([]);
}, 60_000);

it('risk:regression a split with stories and done_when writes the Done when and every story', async () => {
  const repo = sandbox();
  writeFileSync(join(repo, 'split.yml'), GOAL + 'stories:\n  - title: One\n    intent: [First.]\n  - title: Two\n    intent: [Second.]\n    after: [1]\n');
  const r = await run(['new', 'ticket', '--type', 'epic', '--lane', 'L', '--split', 'split.yml', '--related', 'none'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(listing(repo)).toEqual(['EP-AN-1.md', 'ST-AN-1.md', 'ST-AN-2.md']);
  const epic = readFileSync(join(repo, 'accord', 'tickets', 'EP-AN-1.md'), 'utf8');
  expect(epic).toContain('- users download a CSV\n');
  expect(epic).toMatch(/\n- ST-AN-1 One\n- ST-AN-2 Two — after ST-AN-1\n/);
}, 60_000);
