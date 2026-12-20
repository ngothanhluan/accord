// `accord lint` checks a prototype's `Derived from: <name>:<path>` in the clone of the declared repository, and says when it could not because no clone is on this machine.
// Real git in two sibling clones (helpers/repos.ts): `svc` is the main checkout, `tools` the sibling its config declares.
import { rmSync } from 'node:fs';
import { expect, it } from 'vitest';
import { commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

useRepoSandboxes();

const PROTOTYPE = 'accord/assets/ST-9/prototype.html';
const derived = (path: string): string => ['<!--', 'accord prototype for ticket ST-9', `Derived from: ${path}`, '-->', '<html></html>', ''].join('\n');

/** The svc clone holding a prototype that derives from `path`, committed. */
function sandbox(path: string): Repos {
  const r = reposCopy();
  writeFiles(r.svc, { [PROTOTYPE]: derived(path) });
  commitAll(r.svc);
  return r;
}

const derivationLines = (out: string): string[] => out.split('\n').filter((l) => l.includes('lint.prototype-derivation'));

it('risk:regression a prototype derived from a file the sibling clone holds raises no derivation finding', async () => {
  const r = sandbox('tools:src/Tools.cs');
  const lint = await run(['lint'], r.svc);
  expect(derivationLines(lint.out), lint.out + lint.err).toEqual([]);
  expect(lint.out).not.toContain('could not check');
}, 120_000);

it('risk:regression a prototype derived from a file the sibling clone does not hold raises the derivation finding naming it', async () => {
  const r = sandbox('tools:src/Nope.cs');
  const lint = await run(['lint'], r.svc);
  const lines = derivationLines(lint.out);
  expect(lines, lint.out + lint.err).toHaveLength(1);
  expect(lines[0]).toContain('tools:src/Nope.cs');
}, 120_000);

it('risk:regression a prototype derived from a sibling with no clone on this machine raises no finding and says it could not check', async () => {
  const r = sandbox('tools:src/Tools.cs');
  rmSync(r.tools, { recursive: true, force: true, maxRetries: 5 });
  const lint = await run(['lint'], r.svc);
  expect(derivationLines(lint.out), lint.out + lint.err).toEqual([]);
  expect(lint.out.split('tools:src/Tools.cs: could not check (no clone)').length - 1).toBe(1);
}, 120_000);
