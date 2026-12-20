// `accord scout check` reads the files of another repository at the tip of that clone's default branch on origin, and only there: a clone that holds only a local `main` is no source of facts
// (the local branch may be stale or ahead of what the team merged), and the refusal names the git step that gives it origin's branch. Real git in two sibling clones.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { commitAll, run, writeFiles } from './helpers/repo.js';
import { posix } from './helpers/repos-build.js';
import { reposCopy, useRepoSandboxes } from './helpers/repos.js';
import type { Repos } from './helpers/repos.js';

useRepoSandboxes();

/** Tools tracks `src/Tools.cs` (3 lines) at origin's main; this repository's report cites it. */
function twoRepos(): Repos {
  const r = reposCopy();
  writeFiles(r.tools, { 'src/Tools.cs': 'class Tools {\n  int one;\n}\n' });
  commitAll(r.tools, 'tools source');
  r.git(r.tools, 'push', '-q', 'origin', 'main');
  writeFiles(r.svc, { 'src/svc.ts': 'export const a = 1;\n' });
  commitAll(r.svc, 'svc source');
  return r;
}

const check = (r: Repos) => {
  writeFileSync(join(r.svc, 'report.md'), ['## Files', '- `src/svc.ts`', '- `tools:src/Tools.cs`', '', '## Facts', '- the class at tools:src/Tools.cs:2', ''].join('\n'));
  return run(['scout', 'check', 'report.md', '--ticket', 'ST-9'], r.svc);
};

/** What a clone that was never fetched from origin looks like: a local main and no remote-tracking ref. */
function dropOriginRefs(r: Repos): void {
  r.git(r.tools, 'remote', 'set-head', 'origin', '--delete');
  r.git(r.tools, 'update-ref', '-d', 'refs/remotes/origin/main');
}

it('risk:regression a sibling clone with a local main and no ref of origin is refused with the fetch step, and nothing is judged', async () => {
  const r = twoRepos();
  dropOriginRefs(r);
  const res = await check(r);
  expect(res.code, res.out + res.err).toBe(2);
  expect(res.err).toContain(`git -C ${posix(r.tools)} fetch origin`);
  expect(res.err).toContain('has no default branch of origin');
  expect(res.out).not.toContain('scout check passed');
});

it('risk:regression the same clone with origin/main is read at that ref as before', async () => {
  const r = twoRepos();
  const res = await check(r);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out.endsWith('scout check passed\n')).toBe(true);
});

it('risk:regression a file only the local main of the sibling holds is not a fact: origin\'s tip decides', async () => {
  const r = twoRepos();
  writeFiles(r.tools, { 'src/Later.cs': 'class Later {}\n' });
  commitAll(r.tools, 'a local commit nobody pushed');
  writeFileSync(join(r.svc, 'report.md'), ['## Files', '- `src/svc.ts`', '', '## Facts', '- unpushed at tools:src/Later.cs:1', ''].join('\n'));
  const res = await run(['scout', 'check', 'report.md', '--ticket', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(1);
  expect(res.out).toContain('does not resolve: git does not track tools:src/Later.cs');
});
