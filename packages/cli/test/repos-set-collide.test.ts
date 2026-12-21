// `accord repos set` and the clone a stored path resolves to never take this repository's own clone for a sibling, and never serve one clone under two names.
// Real git in temporary sandboxes (the helpers/repos.ts pair of clones), no network.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { gitDirsOf } from '../src/load/gitdir.js';
import { run } from './helpers/repo.js';
import { reposCopy, SVC_URL, TOOLS_URL, useRepoSandboxes } from './helpers/repos.js';
import type { Repos } from './helpers/repos.js';

useRepoSandboxes();

const posix = (p: string): string => p.replace(/\\/g, '/');
const storeOf = (svc: string): string => join((gitDirsOf(svc) as NonNullable<ReturnType<typeof gitDirsOf>>).commonDir, 'accord', 'repos');

/** Write the stored paths by hand, as an edit of the per-clone file would. */
function seed(r: Repos, text: string): void {
  mkdirSync(dirname(storeOf(r.svc)), { recursive: true });
  writeFileSync(storeOf(r.svc), text);
}

/** A copy of the pair whose main checkout declares `tools` and `tools2` (both by the tools remote) and `self` (by this repository's own origin). */
function declared(): Repos {
  const r = reposCopy();
  const lines = ['repos:', '  tools:', `    remote: ${TOOLS_URL}`, '  tools2:', `    remote: ${TOOLS_URL}`, '  self:', `    remote: ${SVC_URL}`, ''];
  writeFileSync(join(r.svc, 'accord', 'config.yml'), CONFIG + lines.join('\n'));
  return r;
}

// the tracer: the command, the stored path and the resolved clone all refuse this repository's own clone
it('risk:regression repos set refuses this repository\'s own clone when a declared remote names this repository, and stores nothing', async () => {
  const r = declared();
  const set = await run(['repos', 'set', 'self', r.svc], r.svc);
  expect(set.code).toBe(2);
  expect(set.err).toContain(`${posix(r.svc)} is this repository's own clone; a sibling repository lives in a clone of its own; nothing was stored`);
  expect(set.out).toBe('');
  expect(() => readFileSync(storeOf(r.svc), 'utf8')).toThrow();
});

it('risk:regression repos set refuses a path another declared name already stores, and keeps the first line', async () => {
  const r = declared();
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
  const second = await run(['repos', 'set', 'tools2', r.tools], r.svc);
  expect(second.code).toBe(2);
  expect(second.err).toContain(`${posix(r.tools)} is already stored for tools; one clone serves one name; nothing was stored`);
  expect(readFileSync(storeOf(r.svc), 'utf8')).toBe(`tools\t${posix(r.tools)}\n`);
});

it('risk:regression repos set again for the same name is no collision', async () => {
  const r = declared();
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
  const again = await run(['repos', 'set', 'tools', r.tools], r.svc);
  expect([again.code, again.err]).toEqual([0, '']);
});

it('risk:regression the same clone written with a trailing slash collides', async () => {
  const r = declared();
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
  const slash = await run(['repos', 'set', 'tools2', r.tools + '/'], r.svc);
  expect(slash.code).toBe(2);
  expect(slash.err).toContain('is already stored for tools');
  expect(readFileSync(storeOf(r.svc), 'utf8')).toBe(`tools\t${posix(r.tools)}\n`);
});

it.skipIf(process.platform !== 'win32')('risk:regression the same clone written with its letters in another case on Windows collides', async () => {
  const r = declared();
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
  const recased = await run(['repos', 'set', 'tools2', r.tools.replace(/^[a-z]/i, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()))], r.svc);
  expect(recased.code).toBe(2);
  expect(recased.err).toContain('is already stored for tools');
  expect(readFileSync(storeOf(r.svc), 'utf8')).toBe(`tools\t${posix(r.tools)}\n`);
});

it('risk:regression a hand-edited stored path that is this checkout\'s own clone is refused when the clone is resolved', async () => {
  const r = declared();
  seed(r, `self\t${posix(r.svc)}\n`);
  const status = await run(['repos', 'status'], r.svc);
  expect(status.code).toBe(2);
  expect(status.out).toContain("self: refused");
  expect(status.out).toContain("is this repository's own clone");
  expect(status.out).not.toContain('(stored)');
  // a command that needs the clone prints the same refusal and goes no further
  const baseline = await run(['repos', 'baseline', 'self', '--id', 'ST-9'], r.svc);
  expect(baseline.code).toBe(2);
  expect(baseline.err).toContain("is this repository's own clone");
});

it('risk:regression two names that store one path are both refused when resolved', async () => {
  const r = declared();
  seed(r, `tools\t${posix(r.tools)}\ntools2\t${posix(r.tools)}\n`);
  const status = await run(['repos', 'status'], r.svc);
  expect(status.code).toBe(2);
  expect(status.out).toContain('tools: refused');
  expect(status.out).toContain('tools2: refused');
  expect(status.out).toContain('one clone serves one name');
});
