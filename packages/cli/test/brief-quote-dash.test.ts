// A path of a plan that starts with a dash is written `./<path>` where `{files}` is filled, so it can never reach a test command as an option, whether the command is this repository's or a sibling's.
import { expect, it } from 'vitest';
import { quote } from '../src/commands/brief.js';
import { run } from './helpers/repo.js';
import { plannedTools, slice, task } from './helpers/repos-build.js';
import { reposCopy, useRepoSandboxes } from './helpers/repos.js';

useRepoSandboxes();

it('risk:regression quote writes a path that starts with a dash as ./<path>, quoted when it holds a space, and leaves every other path as it was', () => {
  expect(quote('-x')).toBe('./-x');
  expect(quote('-a b')).toBe("'./-a b'");
  expect(quote('--flag=1')).toBe('./--flag=1');
  expect(quote('src/a.ts')).toBe('src/a.ts');
  expect(quote('src/-a.ts')).toBe('src/-a.ts');
  expect(quote('a b')).toBe("'a b'");
  expect(quote("it's")).toBe("'it'\\''s'");
});

it('risk:regression the test command of a task of tools whose plan path is tools:-x runs over ./-x, never -x', async () => {
  const r = reposCopy();
  await plannedTools(r, [task(1, 'tools:-x', 'Tools.Tests#adds'), slice(1, '1', 'tools')].join('\n'));
  expect((await run(['worktree', 'slice', 'ST-9', '1'], r.svc)).code).toBe(0);
  const res = await run(['brief', 'ST-9', '1'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toContain('Test command: node -e "process.exit(0)" ./-x\n');
  expect(res.out).not.toMatch(/process\.exit\(0\)" -x/);
}, 120_000);
