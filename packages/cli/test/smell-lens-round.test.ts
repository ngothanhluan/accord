// Phase 10.1.1 plan 04 (D-18): the built-in `smell` lens. The review package of a lane M ticket claimed at or after SMELL_LENS_FROM (0.29.0, mocked below as the running release) prints
// `### Lens smell (built in)` under `## Team lenses` in round 1, and `accord round` and `accord gate done` refuse that round until it records `Lens: smell ran`, as for any printed lens. Real git in temporary sandboxes.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { SMELL_LENS, UI_LENS } from '@accord-dev/accord-core';
import { CONFIG, LANE_S_BODY, laneTicket, PLAN, pinned } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit } from './helpers/review-budget.js';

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
  const ticket = laneTicket('T-1', lane === 'S' ? { lane, body: LANE_S_BODY } : { lane });
  writeFiles(repo, {
    'accord/config.yml': CONFIG,
    'accord/tickets/T-1.md': o.ui === true ? ticket.replace('ui: false', 'ui: true') : ticket,
    'src/run.ts': 'export const one = 1;\n',
    ...Object.fromEntries(Object.entries(o.lenses ?? {}).map(([name, text]) => [`accord/lenses/${name}.md`, text])),
  });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { ...(lane === 'S' ? {} : { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base) }), ...(o.files ?? { 'src/a.ts': 'export const a = 1;\n' }) });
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

function claimed(o: { claim?: string; lane?: string; lenses?: Record<string, string>; code?: Record<string, string>; review: (head: string) => string }): { repo: string; base: string; head: string } {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  identity(repo);
  writeFiles(repo, {
    'accord/config.yml': pinned(o.claim ?? '0.29.0'),
    'accord/tickets/T-1.md': laneTicket('T-1', { lane: o.lane ?? 'M' }),
    'src/run.ts': 'export const one = 1;\n',
    ...Object.fromEntries(Object.entries(o.lenses ?? {}).map(([name, text]) => [`accord/lenses/${name}.md`, text])),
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

const LATER = '## Team lenses\n\n(none: later rounds re-check the fixes of the lenses round 1 and the final review ran)';
const UI_LINE = 'on_finding: block; on every ui: true ticket; dispatch accord-reviewer with lens ui and the checklist below';
const UI_BLOCK = `### Lens ui (built in)\n${UI_LINE}\n\n${UI_LENS.body.trim()}`;
const DB = '---\npaths: [src/db/]\non_finding: warn\n---\n\n- Every query uses parameters.\n';
const DB_BLOCK = '### Lens db\non_finding: warn; paths: src/db/; dispatch accord-reviewer with lens db\n\n- Every query uses parameters.';
const laneTicketOf = (lane: string): Record<string, string> => ({ 'accord/tickets/T-1.md': laneTicket('T-1', { lane }) });
const planBase = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD~2').trim(); // claimedRepo: base, claim, pin (the plan's baseline), plan, then one code commit
const reviewOf = (head: string, ...lines: string[]): string => `Round record: 2\n\n## Round 1 head ${head}\n\n${['No findings', 'Security: no pattern matched', ...lines].join('\n')}\n`;
const headOf = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim();

it('risk:regression a lane L ticket claimed at 0.29.0 prints the smell lens in its round-1 and final-review packages and accord round refuses round 1 until Lens: smell ran, and lane S prints none (D-18 scope confirmed, lane L)', async () => {
  const repo = claimedRepo('0.29.0', laneTicketOf('L'));
  try {
    codeCommit(repo, 'one');
    const first = await run(['review-package', 'T-1'], repo);
    expect(first.code, first.out + first.err).toBe(0);
    expect(section(first.out)).toBe(SMELL_SECTION);
    const final = await run(['review-package', 'T-1', '--base', planBase(repo)], repo);
    expect(final.code, final.out + final.err).toBe(0);
    expect(section(final.out)).toBe(SMELL_SECTION);

    const head = headOf(repo);
    writeFiles(repo, { [REVIEW]: reviewOf(head) });
    commitMsg(repo, 'round 1');
    const refused = await run(['round', 'T-1'], repo);
    expect(refused.code, refused.out + refused.err).toBe(1);
    expect(refused.out).toContain('lens smell (on_finding block)');
    expect(refused.out).toContain('accord review-package T-1 --lens smell --round 1');
    writeFiles(repo, { [REVIEW]: reviewOf(head, 'Lens: smell ran') });
    commitMsg(repo, 'lens review');
    const next = await run(['round', 'T-1'], repo);
    expect(next.out).not.toContain('refused:');
    expect(next.code).toBe(0);
  } finally {
    cleanup(repo);
  }
  // lane S has no dispatched reviewer, so its package has no lens section at all
  const s = sandbox({ lane: 'S', files: { 'src/run.ts': 'export const one = 2;\n' } });
  const pkg = await run(['review-package', 'T-1'], s.repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(pkg.out).not.toContain('## Team lenses');
  expect(pkg.out).not.toContain('Lens smell');
}, 300_000);

it('risk:regression a ticket claimed at 0.28.1 gets no smell lens in its package, no refusal from accord round or gate done, and --lens smell says why (D-18 Ruling)', async () => {
  const repo = claimedRepo('0.28.1');
  try {
    codeCommit(repo, 'one');
    const pkg = await run(['review-package', 'T-1'], repo);
    expect(pkg.code, pkg.out + pkg.err).toBe(0);
    expect(pkg.out).not.toContain('Lens smell');
    expect(pkg.out).not.toContain('## Team lenses');
    writeFiles(repo, { [REVIEW]: reviewOf(headOf(repo)) });
    commitMsg(repo, 'round 1');
    const round = await run(['round', 'T-1'], repo);
    expect(round.out).not.toContain('smell');
    expect(round.out).not.toContain('refused:');
    expect(await doneFindings(repo, LENS_RULE)).toEqual([]);
    const lens = await run(['review-package', 'T-1', '--lens', 'smell', '--round', '1'], repo);
    expect(lens.code, lens.out + lens.err).toBe(2);
    expect(lens.err).toContain('--lens smell: T-1 was claimed before 0.29.0, so it has no built-in smell lens');
  } finally {
    cleanup(repo);
  }
}, 300_000);

it('risk:regression a (final review) round needs Lens: smell ran, a later fix round prints no smell lens and needs none (D-18)', async () => {
  const box = claimed({ review: (h) => reviewOf(h, 'Lens: smell ran') });
  writeFiles(box.repo, { 'src/b.ts': 'export const b = 2;\n' });
  const fix = commitMsg(box.repo, 'fix');
  // a package after a recorded round re-checks the fixes and names no lens
  const later = await run(['review-package', 'T-1'], box.repo);
  expect(later.code, later.out + later.err).toBe(0);
  expect(section(later.out)).toBe(LATER);
  expect(later.out).not.toContain('### Lens smell');
  const text = (finalLine: string): string =>
    `${reviewOf(box.head, 'Lens: smell ran')}\n## Round 2 head ${fix} (final review)\n\nNo findings\nSecurity: no pattern matched\n${finalLine}\n\n## Round 3 head ${fix}\n\nNo findings\nSecurity: no pattern matched\n`;
  writeFiles(box.repo, { [REVIEW]: text('') });
  commitMsg(box.repo, 'rounds');
  const refused = await doneFindings(box.repo, LENS_RULE);
  expect(refused).toHaveLength(1);
  expect(refused[0].reason).toContain('round 2 of cycle 1');
  expect(refused[0].reason).toContain('accord review-package T-1 --lens smell --round 2');
  writeFiles(box.repo, { [REVIEW]: text('Lens: smell ran') });
  commitMsg(box.repo, 'final review lens');
  expect(await doneFindings(box.repo, LENS_RULE)).toEqual([]);
}, 300_000);

it('risk:regression a ui: true ticket at the cut-off lists the ui lens, then the smell lens, then the team lenses by name (D-18)', async () => {
  const box = sandbox({ ui: true, lenses: { db: DB }, files: { 'src/db/x.ts': 'export const q = 1;\n' } });
  const r = await run(['review-package', 'T-1'], box.repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(section(r.out)).toBe(`## Team lenses\n\n${UI_BLOCK}\n\n${smellBlock}\n\n${DB_BLOCK}`);
}, 120_000);

const REPLY = ['1. Should — quality — a comment restates the code — src/a.ts:1', '   failing case: the comment goes stale when the code changes', '   rests on: ac-1', '2. Nice — quality — rename x — src/a.ts:1', ''].join('\n');
const count = (text: string, needle: string): number => text.split(needle).length - 1;

it('risk:regression accord record round --lens smell --append marks each finding lens: smell and adds Lens: smell ran once, and the round then passes accord round (D-18)', async () => {
  const repo = claimedRepo('0.29.0');
  try {
    codeCommit(repo, 'one');
    writeFileSync(join(repo, 'reply.md'), '1. Should — intent — the export drops the header — src/a.ts:1\n   rests on: ac-1\n');
    expect((await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'both'], repo)).code).toBe(0);
    writeFileSync(join(repo, 'reply.md'), REPLY);
    const smell = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'smell', '--append'], repo);
    expect(smell, smell.out + smell.err).toMatchObject({ code: 0, err: '' });
    const text = readFileSync(join(repo, REVIEW), 'utf8');
    expect(text).toContain('Should 2: a comment restates the code — src/a.ts:1 — open — rests on: ac-1 — lens: smell');
    expect(count(text, ' — lens: smell'), 'one finding of the smell reply').toBe(1);
    expect(count(text, 'Lens: smell ran'), 'the line is written once').toBe(1);
    const next = await run(['round', 'T-1'], repo);
    expect(next.out).not.toContain('lens smell (on_finding block)');
  } finally {
    cleanup(repo);
  }
  // a ticket claimed before the cut-off keeps the answer a built-in lens always had: the mark, and no Lens line
  const old = claimedRepo('0.28.1');
  try {
    codeCommit(old, 'one');
    writeFileSync(join(old, 'reply.md'), REPLY);
    const answer = await run(['record', 'round', 'T-1', 'reply.md', '--lens', 'smell'], old);
    expect(answer.code, answer.out + answer.err).toBe(0);
    const text = readFileSync(join(old, REVIEW), 'utf8');
    expect(text).toContain(' — lens: smell');
    expect(text).not.toContain('Lens: smell ran');
  } finally {
    cleanup(old);
  }
}, 300_000);

it('risk:security a repository file accord/lenses/smell.md never replaces the built-in checklist or its mode, and lint reports it (D-18, T-10.1.1-08)', async () => {
  const weaker = '---\non_finding: warn\n---\n\n- A weaker checklist the repository wrote.\n';
  const box = sandbox({ lenses: { smell: weaker } });
  const pkg = await run(['review-package', 'T-1'], box.repo);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(section(pkg.out)).toBe(SMELL_SECTION);
  expect(pkg.out).not.toContain('weaker');
  const lint = await run(['lint', '--json'], box.repo);
  const found = (JSON.parse(lint.out).findings as { rule: string; file?: string; reason: string }[]).filter((f) => f.rule === 'lint.lens-file');
  expect(found.map((f) => f.file)).toEqual(['accord/lenses/smell.md']);
  expect(found[0].reason).toContain('smell');
  // with the lens not recorded, it is the built-in one the refusal names
  const skipped = claimed({ lenses: { smell: weaker }, review: (h) => reviewOf(h) });
  const refused = await run(['round', 'T-1'], skipped.repo);
  expect(refused.out).toContain('lens smell (on_finding block)');
  expect(refused.out).not.toContain('on_finding warn');
  const lensPkg = await run(['review-package', 'T-1', '--lens', 'smell', '--round', '1', '--out', 'lens-smell-1.md'], skipped.repo);
  expect(lensPkg.code, lensPkg.out + lensPkg.err).toBe(0);
  const text = readFileSync(join(skipped.repo, '.accord-reports', 'T-1', 'lens-smell-1.md'), 'utf8');
  expect(section(text)).toBe(SMELL_SECTION);
  expect(text).not.toContain('weaker');
}, 300_000);
