// `accord new ticket --tracker <key>`: the ticket records the tracker issue it works on at creation, and its claim branch carries the key from the first push (D-02, D-03). Real git with a bare origin in tmp sandboxes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { commitMsg, run, writeFiles } from './helpers/repo.js';
import { copy, has, useSandboxes } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

vi.mock('../src/load/proc.js', async (orig) => {
  const real = await orig<typeof import('../src/load/proc.js')>();
  return { ...real, processTable: vi.fn(real.processTable) };
});
vi.mock('../src/commands/fetch-limit.js', async (orig) => {
  const real = await orig<typeof import('../src/commands/fetch-limit.js')>();
  return { ...real, fetchLimitMs: vi.fn(real.fetchLimitMs) };
});

useSandboxes([{ tickets: ['ST-1'] }]);

const LINEAR = CONFIG.replace('  adapter: none', '  adapter: linear');
const GITHUB = CONFIG.replace('  adapter: none', '  adapter: github-issues\n  repo: o/r');
const TYPED = 'branch: "{type}/{id}-{slug}"\n';

/** A copy of the template clone whose config.yml is `config`, committed and pushed to origin/main. */
function adopt(config: string): Clone {
  const c = copy({ tickets: ['ST-1'] });
  writeFiles(c.root, { 'accord/config.yml': config });
  commitMsg(c.root, 'adopt the tracker settings', undefined, true);
  c.git('push', '-q', 'origin', 'main');
  return c;
}

const NEW = ['new', 'ticket', 'ST-9', '--lane', 'M', '--title', 'Fix login', '--no-dup-check'];
const remoteHas = (c: Clone, ref: string): boolean => has(c.remote, ref);
const ticketText = (dir: string): string => readFileSync(join(dir, 'accord', 'tickets', 'ST-9.md'), 'utf8');

it('risk:regression a Linear key is written into the ticket and its claim branch carries it from the first push (D-03, D-02)', async () => {
  const c = adopt(LINEAR + TYPED);
  const r = await run([...NEW, '--worktree', '--change', 'feat', '--tracker', 'ENG-123'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(ticketText(c.sibling('ST-9'))).toContain('\ntracker: { linear: "ENG-123" }\n');
  expect(remoteHas(c, 'refs/heads/feat/ST-9-ENG-123-fix-login')).toBe(true);
}, 120_000);

it('risk:regression a GitHub Issues number is written on the plain path, and a ticket given no --tracker holds no tracker line (D-03)', async () => {
  const c = adopt(GITHUB);
  const r = await run([...NEW, '--tracker', '42'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(ticketText(c.root)).toContain('\ntracker: { github-issues: "42" }\n');
  const bare = await run(['new', 'ticket', 'ST-10', '--lane', 'M', '--title', 'Other thing', '--no-dup-check'], c.root);
  expect(bare.code, bare.err).toBe(0);
  expect(readFileSync(join(c.root, 'accord', 'tickets', 'ST-10.md'), 'utf8')).not.toMatch(/^tracker:/m);
}, 120_000);

const JIRA = CONFIG.replace('  adapter: none', '  adapter: jira\n  url: https://example.atlassian.net');
const SCRIPT = CONFIG.replace('  adapter: none', '  adapter: script\n  command: "node tracker.js"');
const TRACKER_MODE = LINEAR + 'ids:\n  mode: tracker\n  projects: [ENG]\n';

it('risk:security --tracker is refused with exit 2 before anything is written or pushed (D-03, T-13-22)', async () => {
  const cases: Array<[string, string, string[]]> = [
    ['adapter none', CONFIG, ['ENG-123']],
    ['adapter script', SCRIPT, ['ENG-123']],
    ['lowercase key under linear', LINEAR, ['eng-123']],
    ['payload under linear', LINEAR, ['ENG-123;x']],
    ['newline under jira', JIRA, ['ABC-1\nFixes o/r#1']],
    ['letters after digits under github-issues', GITHUB, ['4a']],
    ['leading zero under github-issues', GITHUB, ['042']],
    ['a Jira key under github-issues', GITHUB, ['ENG-123']],
  ];
  for (const [label, config, flag] of cases) {
    const c = adopt(config);
    const refs = c.git('for-each-ref', '--format=%(refname)', 'refs/heads').trim();
    const r = await run([...NEW, '--worktree', '--change', 'feat', '--tracker', ...flag], c.root);
    expect([label, r.code, r.err.includes('--tracker'), r.err.includes('nothing was written')]).toEqual([label, 2, true, true]);
    expect(c.git('for-each-ref', '--format=%(refname)', 'refs/heads').trim(), label).toBe(refs);
    expect(remoteHas(c, 'refs/heads/feat/ST-9-fix-login'), label).toBe(false);
    expect(has(c.root, 'refs/heads/feat/ST-9-fix-login'), label).toBe(false);
  }
}, 240_000);

it('risk:security --tracker is refused under ids.mode tracker for Linear and Jira, and together with --split (D-03)', async () => {
  const c = adopt(TRACKER_MODE);
  const r = await run(['new', 'ticket', 'ENG-5', '--lane', 'M', '--title', 'Fix login', '--no-dup-check', '--tracker', 'ENG-5'], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('--tracker');
  expect(r.err).toContain('as the id');
  expect(r.err).toContain('nothing was written');

  const s = adopt(LINEAR);
  const split = await run(['new', 'ticket', '--type', 'epic', '--lane', 'L', '--split', 'nope.md', '--tracker', 'ENG-1'], s.root);
  expect(split.code, split.out + split.err).toBe(2);
  expect(split.err).toContain('--tracker cannot go with --split');
  expect(split.err).toContain('nothing was written');
}, 120_000);
