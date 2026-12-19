// `accord config set agents.<role>.tools` refuses a value the lint rule `lint.agents-config` would refuse, with the same reason, and leaves accord/config.yml unchanged.
// An entry already in the file that the edit does not touch does not stop the edit, so a file holding a refused entry can be cleaned up one `set` at a time.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const repos: string[] = [];
afterEach(() => {
  while (repos.length > 0) rmSync(repos.pop() as string, { recursive: true, force: true });
});

function sandbox(config: string = CONFIG): string {
  const repo = makeEmptyRepo();
  repos.push(repo);
  writeFiles(repo, { 'accord/config.yml': config });
  return repo;
}
const text = (repo: string): string => readFileSync(join(repo, 'accord', 'config.yml'), 'utf8');

it('risk:security accord config set agents.reviewer.tools ["Write"] is refused with the reviewer rule and writes nothing (IN-06)', async () => {
  const repo = sandbox();
  const before = text(repo);
  const refused = await run(['config', 'set', 'agents.reviewer.tools', '["Write"]'], repo);
  expect(refused.code).toBe(2);
  expect(refused.err).toContain('agents.reviewer.tools[0]');
  expect(refused.err).toContain('Write');
  expect(refused.err).toContain('the reviewer never edits a file');
  expect(refused.err).toContain('accord/config.yml was not changed');
  expect(text(repo)).toBe(before);
});

it('risk:regression an allowed tools value is written, and an entry already refused elsewhere in the file does not stop the edit (IN-06)', async () => {
  const repo = sandbox();
  const ok = await run(['config', 'set', 'agents.reviewer.tools', '["Grep"]'], repo);
  expect(ok.err).toBe('');
  expect(ok.code).toBe(0);
  expect(text(repo)).toContain('Grep');

  // a hand edit left a refused entry on the critic; the reviewer's own edit is still taken, and the critic's entry stays as it was
  const dirty = sandbox(CONFIG + 'agents:\n  critic:\n    tools: ["Write"]\n');
  const edited = await run(['config', 'set', 'agents.reviewer.tools', '["Grep"]'], dirty);
  expect(edited.err).toBe('');
  expect(edited.code).toBe(0);
  expect(text(dirty)).toContain('critic:\n    tools: ["Write"]');
  expect(text(dirty)).toContain('Grep');
  // touching the critic's refused entry again with another refused value is refused
  const again = await run(['config', 'set', 'agents.critic.tools', '["Edit"]'], dirty);
  expect(again.code).toBe(2);
  expect(again.err).toContain('agents.critic.tools[0]');
});
