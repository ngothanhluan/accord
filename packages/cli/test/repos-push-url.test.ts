// `accord repos set` reads where a clone pushes to as well as where it fetches from: a clone whose push URL names another repository is refused, and a refused origin says what to declare for an ssh alias host or a fork.
// Real git in temporary sandboxes (the helpers/repos.ts pair of clones), no network.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitDirsOf } from '../src/load/gitdir.js';
import { run } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes } from './helpers/repos.js';

useRepoSandboxes();

const OTHER_URL = 'https://github.com/acme/other.git';
const storeOf = (svc: string): string => join((gitDirsOf(svc) as NonNullable<ReturnType<typeof gitDirsOf>>).commonDir, 'accord', 'repos');

it('risk:security a clone whose push URL names another repository than its fetch URL is refused and nothing is stored', async () => {
  const r = reposCopy();
  r.git(r.tools, 'remote', 'set-url', '--push', 'origin', OTHER_URL);
  const set = await run(['repos', 'set', 'tools', r.tools], r.svc);
  expect(set.code).toBe(2);
  expect(set.err).toContain(`push URL ${OTHER_URL} names another repository than repos.tools.remote`);
  expect(set.out).toBe('');
  expect(existsSync(storeOf(r.svc))).toBe(false);
});

it('risk:regression the refusal of a clone whose origin is not the declared remote ends with what to declare for an ssh alias host or a fork', async () => {
  const r = reposCopy();
  r.git(r.tools, 'config', 'remote.origin.url', 'git@work-alias:acme/tools.git');
  const set = await run(['repos', 'set', 'tools', r.tools], r.svc);
  expect(set.code).toBe(2);
  expect(set.err).toContain('git@work-alias:acme/tools.git');
  expect(set.err).toContain(`nothing was stored; if the clone's origin uses an ssh alias host or is a fork, declare the https form: repos.tools.remote: https://github.com/<owner>/<repo>`);
  expect(existsSync(storeOf(r.svc))).toBe(false);
});

it('risk:regression a clone with no push URL of its own, or one that names the declared repository in another form, is stored as before', async () => {
  const plain = reposCopy();
  const none = await run(['repos', 'set', 'tools', plain.tools], plain.svc);
  expect([none.code, none.err]).toEqual([0, '']);
  const ssh = reposCopy();
  ssh.git(ssh.tools, 'remote', 'set-url', '--push', 'origin', 'git@github.com:acme/tools.git');
  const set = await run(['repos', 'set', 'tools', ssh.tools], ssh.svc);
  expect([set.code, set.err]).toEqual([0, '']);
});
