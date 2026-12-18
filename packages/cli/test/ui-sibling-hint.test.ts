// GitHub #549: a repository whose `repos:` declares a sibling that is a web project, with no `ui.screenshots` set, gets one hint that the screens of some tickets may live there and that one
// screenshot command should serve them. `accord init`, `accord config areas` and `accord audit` print it from one detector. Every case uses real git in sandboxes (the helpers/repos.ts pair of
// clones), with no network.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { run } from './helpers/repo.js';
import { REPOS_CONFIG, reposCopy, useRepoSandboxes } from './helpers/repos.js';
import type { Repos } from './helpers/repos.js';

// Every process accord starts through node:child_process is logged by its command, so a case can say that none was npm or npx. The real function still runs.
const spawned = vi.hoisted(() => [] as string[]);
vi.mock('node:child_process', async (orig) => {
  const actual = await orig<typeof import('node:child_process')>();
  const logged =
    <F extends (...a: never[]) => unknown>(fn: F) =>
    (...args: Parameters<F>): ReturnType<F> => {
      spawned.push([String(args[0]), ...(Array.isArray(args[1]) ? args[1].map(String) : [])].join(' '));
      return fn(...args) as ReturnType<F>;
    };
  return { ...actual, execFileSync: logged(actual.execFileSync), execSync: logged(actual.execSync), spawnSync: logged(actual.spawnSync), spawn: logged(actual.spawn), execFile: logged(actual.execFile), exec: logged(actual.exec) };
});

useRepoSandboxes();

const SUGGEST = 'suggestion: ui: ';
const lines = (out: string, prefix: string): string[] => out.split('\n').filter((l) => l.startsWith(prefix));
const pkgOf = (deps: Record<string, string>): Record<string, unknown> => ({ name: 'fixture', dependencies: deps });

/** A copy of the pair whose main checkout declares `tools` with `config`, and whose tools clone tracks `pkg` as its package.json at its default tip (committed and pushed to its remote). */
function pair(pkg: Record<string, unknown> | undefined, config: string = REPOS_CONFIG): Repos {
  const r = reposCopy();
  writeFileSync(join(r.svc, 'accord', 'config.yml'), config);
  if (pkg !== undefined) {
    writeFileSync(join(r.tools, 'package.json'), JSON.stringify(pkg) + '\n');
    r.git(r.tools, 'add', '-A');
    r.git(r.tools, 'commit', '-q', '-m', 'web package');
    r.git(r.tools, 'push', '-q', 'origin', 'main');
  }
  return r;
}

// the tracer: a backend repository whose declared sibling is a React project
it('risk:regression init in a repository whose declared sibling lists react prints one ui suggestion naming ui_repo and the manual tier (GitHub #549, UIX-03)', async () => {
  const r = pair(pkgOf({ react: '19.0.0' }));
  const { code, out, err } = await run(['init'], r.svc);
  expect([code, err]).toEqual([0, '']);
  const hint = lines(out, SUGGEST);
  expect(hint).toHaveLength(1);
  expect(hint[0]).toMatch(/\(evidence: tools package\.json lists react\)$/);
  for (const word of ['ui.screenshots', 'ui_repo: tools', "a person's screenshots (tier manual)", "the owner's check"]) expect(hint[0], `the hint says ${word}`).toContain(word);
});

it('risk:regression a sibling whose package.json lists only lodash gives no ui suggestion (GitHub #549, UIX-03)', async () => {
  const r = pair(pkgOf({ lodash: '4.0.0' }));
  const { code, out } = await run(['init'], r.svc);
  expect(code).toBe(0);
  expect(lines(out, SUGGEST)).toEqual([]);
});
