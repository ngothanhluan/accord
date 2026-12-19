// scripts/skill-bytes.mjs reads the repository from its top level whatever folder it runs in, and a crash inside it exits 2 with a `skill-bytes:` line, while 1 stays "a Must-stay item is missing".
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../../scripts/skill-bytes.mjs', import.meta.url));
const A = 'packages/core/skills/accord/a.md';

let dir = '';
const put = (file: string, text: string): void => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
const runIn = (cwd: string, ...args: string[]): { status: number | null; out: string; err: string } => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { status: r.status, out: r.stdout, err: r.stderr };
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'skill-bytes-root-'));
  git('init', '-q');
  put(A, 'x'.repeat(100));
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  put(A, 'x'.repeat(40));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('risk:regression run from a subfolder, --base lists the same rows as from the top level (IN-05)', () => {
  const rows = (out: string): string[] => out.split('\n').filter((l) => l.startsWith('| packages/') || l.startsWith('| total'));
  const top = runIn(dir, '--base', 'HEAD');
  const sub = runIn(join(dir, 'packages', 'core'), '--base', 'HEAD');
  expect(top.status).toBe(0);
  expect(sub.status).toBe(0);
  expect(rows(sub.out)).toEqual([`| ${A} | 100 | 40 | -60.0% |`, '| total | 100 | 40 | -60.0% |']);
  expect(rows(sub.out)).toEqual(rows(top.out));
});

it('risk:regression a crash inside the script exits 2 with a skill-bytes line, and a missing item still exits 1 (IN-05)', () => {
  put('crash.json', '[null]');
  const crash = runIn(dir, '--base', 'HEAD', '--must-stay', 'crash.json');
  expect(crash.status).toBe(2);
  expect(crash.err.startsWith('skill-bytes:')).toBe(true);
  put('missing.json', JSON.stringify([{ item: 'rule', file: A, phrase: 'a phrase the file lacks' }]));
  expect(runIn(dir, '--base', 'HEAD', '--must-stay', 'missing.json').status).toBe(1);
});
