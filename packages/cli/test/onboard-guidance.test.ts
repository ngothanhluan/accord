// The typed dashboard names the setup this machine lacks (a script not yet trusted, a missing people entry, the tracker's MCP server) on its actions line, and says nothing when nothing is
// missing. Real files in tmp sandboxes; the guidance is text only, so the JSON and the quiet session-start hook stay as they were.
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, gitRun, makeLaneRepo, run, trustAllow } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const TEAM = '  [team settings: /accord-config]';

/** A committed sandbox whose config is CONFIG with `extra` after it (or with `swap` replacing a line of it), and its git identity set. */
function sandbox(extra = '', swap?: [string, string], email = 'an@example.com'): string {
  const base = swap === undefined ? CONFIG : CONFIG.replace(swap[0], swap[1]);
  const repo = makeLaneRepo({ 'accord/config.yml': base + extra });
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', email);
  commitAll(repo);
  return repo;
}

/** The last non-empty line of the typed dashboard: the actions line. */
async function actions(repo: string, ...flags: string[]): Promise<string> {
  const res = await run(['dashboard', '--no-fetch', ...flags], repo);
  expect(res.code, res.err).toBe(0);
  return res.out.split('\n').filter((l) => l !== '').pop() as string;
}

it('risk:regression an untrusted pr.command puts the trust step on the actions line and the line is as before once it is allowed (D-04, R28)', async () => {
  const plain = await actions(sandbox());
  expect(plain.startsWith('-> ')).toBe(true);
  expect(plain).not.toContain('[set up:');
  const repo = sandbox('pr:\n  command: node pr.mjs\n');
  expect(await actions(repo)).toBe(plain + '  [set up: accord trust]' + TEAM);
  expect((await trustAllow(repo, ['pr.command'])).code).toBe(0);
  expect(await actions(repo)).toBe(plain);
});

it('risk:regression a sandbox that declares no script prints the actions line unchanged (D-04)', async () => {
  const line = await actions(sandbox());
  expect(line).not.toContain('team settings');
  expect(line).not.toContain('[set up:');
});
