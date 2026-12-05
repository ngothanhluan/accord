// Phase 10.1.1 plan 04 (D-18): the built-in `smell` lens. The review package of a lane M ticket claimed at or after SMELL_LENS_FROM (0.29.0, mocked below as the running release) prints
// `### Lens smell (built in)` under `## Team lenses` in round 1, and `accord round` and `accord gate done` refuse that round until it records `Lens: smell ran`, as for any printed lens. Real git in temporary sandboxes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { SMELL_LENS } from '@accord-dev/accord-core';
import { CONFIG, laneTicket, PLAN, pinned } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.29.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const LINE = 'on_finding: block; on every lane M, L or P ticket; dispatch accord-reviewer with lens smell and the checklist below';
const smellBlock = `### Lens smell (built in)\n${LINE}\n\n${SMELL_LENS.body.trim()}`;
const SMELL_SECTION = `## Team lenses\n\n${smellBlock}`;

const identity = (repo: string): void => {
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
};

/** The text of `## Team lenses` up to the next `## ` heading; undefined when the package has none. */
const section = (out: string): string | undefined => {
  const at = out.indexOf('## Team lenses');
  if (at < 0) return undefined;
  const next = out.indexOf('\n## ', at + 1);
  return out.slice(at, next < 0 ? undefined : next).trimEnd();
};

interface Box {
  repo: string;
  base: string;
}

/** main holds the config and T-1 (lane `lane`, `ui: true` when `ui`); a branch then holds the plan and one code change, so the checkout is on t/T-1. The working-tree pin is the running release (0.29.0). */
function sandbox(o: { lane?: string; ui?: boolean; lenses?: Record<string, string>; files?: Record<string, string> } = {}): Box {
  const lane = o.lane ?? 'M';
  const repo = makeEmptyRepo();
  dirs.push(repo);
  identity(repo);
  const ticket = laneTicket('T-1', { lane });
  writeFiles(repo, {
    'accord/config.yml': CONFIG,
    'accord/tickets/T-1.md': o.ui === true ? ticket.replace('ui: false', 'ui: true') : ticket,
    'src/run.ts': 'export const one = 1;\n',
    ...Object.fromEntries(Object.entries(o.lenses ?? {}).map(([name, text]) => [`accord/lenses/${name}.md`, text])),
  });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), ...(o.files ?? { 'src/a.ts': 'export const a = 1;\n' }) });
  commitMsg(repo, 'plan and code');
  return { repo, base };
}

it('risk:regression a lane M ticket claimed at 0.29.0 prints the built-in smell lens with its checklist under ## Team lenses in its round-1 package and its final-review package, with no lens file at all (D-18)', async () => {
  const box = sandbox();
  const r = await run(['review-package', 'T-1', '--out', 'package-1.md'], box.repo);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  const text = readFileSync(join(box.repo, '.accord-reports', 'T-1', 'package-1.md'), 'utf8');
  expect(section(text)).toBe(SMELL_SECTION);
  expect(section(text)).not.toContain('\\');
  expect(text.indexOf('## Security triggers')).toBeLessThan(text.indexOf('## Team lenses'));
  expect(text.indexOf('## Team lenses')).toBeLessThan(text.indexOf('## Slop'));
  const final = await run(['review-package', 'T-1', '--base', box.base], box.repo);
  expect(final.code, final.out + final.err).toBe(0);
  expect(section(final.out)).toBe(SMELL_SECTION);
}, 180_000);

// the record rule: a ticket claimed under `claim` on its own branch: main holds the config and T-1; the branch has the claim, the plan and one code commit, then review.md
const REVIEW = 'accord/tickets/T-1/review.md';
const record = (head: string, ...lines: string[]): string => `Round record: 2\n\n## Round 1 head ${head}\n\n${['No findings', 'Security: no pattern matched', ...lines].join('\n')}\n`;
const CODE = { 'src/a.ts': 'export const a = 1;\n' };

function claimed(o: { claim?: string; lane?: string; code?: Record<string, string>; review: (head: string) => string }): { repo: string; base: string; head: string } {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  identity(repo);
  writeFiles(repo, {
    'accord/config.yml': pinned(o.claim ?? '0.29.0'),
    'accord/tickets/T-1.md': laneTicket('T-1', { lane: o.lane ?? 'M' }),
    'src/run.ts': 'export const one = 1;\n',
  });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  // a ticket claimed under an older pin has the repository's current pin written after its claim commit, as the running accord needs (a pin mismatch is a hard refusal)
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), ...(o.claim === undefined ? {} : { 'accord/config.yml': pinned('0.29.0') }), ...(o.code ?? CODE) });
  const head = commitMsg(repo, 'code');
  writeFiles(repo, { [REVIEW]: o.review(head) });
  commitMsg(repo, 'round 1');
  return { repo, base, head };
}

interface Found {
  rule: string;
  level: string;
  file?: string;
  line?: number;
  reason: string;
}
async function doneFindings(repo: string, rule: string): Promise<Found[]> {
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  return (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule === rule);
}
const LENS_RULE = 'gate.lens-unreviewed';

it('risk:regression accord round and gate done refuse round 1 of a lane M ticket with no Lens: smell ran, naming the reviewer and the command that rebuilds its package, and answer once it is recorded (D-18)', async () => {
  const box = claimed({ review: (h) => record(h) });
  const refused = await run(['round', 'T-1'], box.repo);
  expect(refused.err).toBe('');
  expect(refused.code).toBe(1);
  expect(refused.out).toContain('refused:');
  expect(refused.out).toContain('round 1 of cycle 1');
  expect(refused.out).toContain('lens smell (on_finding block)');
  expect(refused.out).toContain('dispatch accord-reviewer with lens smell');
  expect(refused.out).toContain('accord review-package T-1 --lens smell --round 1');
  const found = await doneFindings(box.repo, LENS_RULE);
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ level: 'error', file: REVIEW });
  expect(found[0].reason).toContain('accord review-package T-1 --lens smell --round 1');

  // the command the refusal prints runs as written, and its package holds the smell block alone, over round 1's range
  const printed = /accord (review-package T-1 --lens smell --round 1 --out \S+)/.exec(refused.out);
  expect(printed, refused.out).not.toBeNull();
  const ok = await run(printed![1].split(' '), box.repo);
  expect(ok.err).toBe('');
  expect(ok.code).toBe(0);
  const text = readFileSync(join(box.repo, '.accord-reports', 'T-1', 'lens-smell-1.md'), 'utf8');
  expect(section(text)).toBe(SMELL_SECTION);
  expect(text).toContain(`${box.base.slice(0, 12)}...${box.head.slice(0, 12)}`);
  expect(text).toContain('src/a.ts');

  writeFiles(box.repo, { [REVIEW]: record(box.head, 'Lens: smell ran') });
  commitMsg(box.repo, 'lens review');
  const next = await run(['round', 'T-1'], box.repo);
  expect(next.out).not.toContain('refused:');
  expect(next.out).toContain('Round: 2');
  expect(next.code).toBe(0);
  expect(await doneFindings(box.repo, LENS_RULE)).toEqual([]);
}, 300_000);
