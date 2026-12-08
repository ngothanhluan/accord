// The measuring runner on a fixture repository (scripts/product-measure.mjs): real git in a temporary folder, the built core, no model. Ten done tickets, the last five claimed under the
// release that delivers the rules, with the cites, the rule edit and the merges the counts must find; the report must hold counts only.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ruleIndex, ruleLineHash } from '../src/index.js';
import { LANE_BODY, done, pinned } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const SCRIPT = fileURLToPath(new URL('../../../scripts/product-measure.mjs', import.meta.url));
const RULES = 'accord/product/business-rules.md';
const GLOSSARY = 'accord/product/glossary.md';
const REMOTE = 'https://example.invalid/zorbco/payments-hub.git';
const ruleId = (n: number): string => `20261201-AB.r${n}`;
const ruleText = (n: number, v = 'a refund keeps the rounding of the sale'): string => `- ${ruleId(n)} money: ${v} (number ${n})`;
const rulesFile = (count: number, reworded = ''): string => `# Business rules\n\n${Array.from({ length: count }, (_, i) => (i === 0 && reworded !== '' ? ruleText(1, reworded) : ruleText(i + 1))).join('\n')}\n`;
const glossaryFile = (extra = ''): string => `# Glossary\n\n${Array.from({ length: 10 }, (_, i) => `- **Ledger term ${i + 1}** — a posted amount of kind ${i + 1}`).join('\n')}\n${extra}`;
const sha = (n: number): string => n.toString(16).padStart(40, 'a').slice(-40);

type Repo = { dir: string };
const made: string[] = [];

/** A real repository: `rules` rule lines, ten glossary terms, and (when `tickets`) ten done tickets with the cites, the rule edit and the merges of the measurement. */
function build(rules: number, tickets: boolean): Repo {
  const dir = mkdtempSync(join(tmpdir(), 'acme-ledger-'));
  made.push(dir);
  let tick = 0;
  const git = (...args: string[]): string => {
    const when = new Date(Date.UTC(2026, 9, 1) + tick * 1000).toISOString();
    return execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when },
    });
  };
  const commit = (files: Files, message: string): void => {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), text);
    }
    git('add', '-A');
    tick += 600;
    git('commit', '-q', '-m', message);
  };
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', REMOTE);
  commit({ 'accord/config.yml': pinned('0.31.0'), [RULES]: rulesFile(rules), [GLOSSARY]: glossaryFile() }, 'start');
  if (!tickets) return { dir };

  const head = sha(7);
  const hashOf = (text: string, n: number): string => ruleLineHash(ruleIndex(text)[n - 1]);
  const first = rulesFile(rules);
  // Every ticket: the claim commit (the pin it was claimed under, the ticket file) and a later commit with the records.
  const claim = (n: number): Files => {
    const files: Files = {};
    done(files, `T-${n}`, n === 9 ? { body: LANE_BODY.replace('Owners can export their report as CSV.', `Owners can export their report as CSV (rule ${ruleId(3)}).`) } : {});
    const ticket = files[`accord/tickets/T-${n}.md`];
    return { 'accord/config.yml': pinned(n <= 5 ? '0.31.0' : '0.32.0'), [`accord/tickets/T-${n}.md`]: ticket };
  };
  const finish = (n: number, extra: Files = {}, message = `records of T-${n}`): void => {
    const files: Files = {};
    done(files, `T-${n}`, n === 9 ? { body: LANE_BODY.replace('Owners can export their report as CSV.', `Owners can export their report as CSV (rule ${ruleId(3)}).`) } : {});
    const own = Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith(`accord/tickets/T-${n}/`)));
    commit({ ...own, ...extra }, message);
  };
  const review = (finding: string, rule: number, text = first): string =>
    `Round record: 2\n\n## Round 1 head ${head}\n\n${finding}\n\nSecurity: no pattern matched\nDelivered: ${ruleId(rule)} ${hashOf(text, rule)}\n\nverdict: converged\n`;

  for (let n = 1; n <= 5; n++) {
    commit(claim(n), `claim: T-${n}`);
    finish(n);
  }
  commit(claim(6), 'claim: T-6');
  commit(claim(7), 'claim: T-7');
  // A rule edit while T-6 and T-7 are in flight: T-6's review delivered the old line of rule 1.
  commit({ [RULES]: rulesFile(rules, 'a refund is rounded half up') }, 'main rewords rule 1');
  finish(6, { 'accord/tickets/T-6/review.md': review(`Must 1: the refund rounds up — src/a.ts:3 — open — rests on: rule ${ruleId(1)}`, 1) });
  finish(7, { 'accord/tickets/T-7/review.md': review(`Should 1: a split file — src/b.ts:1 — open — rests on: rule ${ruleId(2)}`, 2) });
  // A merge of two edits of the same line of the rules (a conflict resolved by hand) and a clean merge of two different files.
  git('checkout', '-q', '-b', 'side');
  commit({ [RULES]: rulesFile(rules, 'a refund is rounded half down') }, 'side rewords rule 1');
  git('checkout', '-q', 'main');
  commit({ [RULES]: rulesFile(rules, 'a refund is rounded half to even') }, 'main rewords rule 1 again');
  try {
    git('merge', '-q', '--no-ff', 'side');
  } catch {
    // the conflict is the point
  }
  writeFileSync(join(dir, RULES), rulesFile(rules, 'a refund is rounded as the ledger says'));
  git('add', '-A');
  tick += 600;
  git('commit', '-q', '-m', 'merge side');
  git('checkout', '-q', '-b', 'side2');
  commit({ [GLOSSARY]: glossaryFile('- **Extra term** — one more\n') }, 'side2 edits the glossary');
  git('checkout', '-q', 'main');
  commit({ [RULES]: rulesFile(rules, 'a refund is rounded as the ledger says').replace('(number 7)', '(number 7) today') }, 'main edits another rule line');
  tick += 600;
  git('merge', '-q', '--no-ff', '-m', 'merge side2', 'side2');
  commit(claim(8), 'claim: T-8');
  finish(8, { 'accord/tickets/T-8/approach-review.md': 'Round record: 1\n\n## Round 1 (whole)\n\n1. Should — the option splits the file — open — rests on: Rejected "round half to even"\n' });
  commit(claim(9), 'claim: T-9');
  finish(9, { 'accord/tickets/T-9/ledger.md': `## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n\nNote: ${ruleId(4)} held.\n` });
  commit(claim(10), 'claim: T-10');
  finish(10, {}, `feat(T-10): round as ${ruleId(5)} says`);
  return { dir };
}

function run(args: string[]): { code: number; out: string; err: string } {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: tmpdir(), encoding: 'utf8' });
  return { code: r.status ?? 1, out: r.stdout, err: r.stderr };
}

let full: Repo;
let small: Repo;
let scratch: string;
beforeAll(() => {
  full = build(15, true);
  small = build(14, false);
  scratch = mkdtempSync(join(tmpdir(), 'pm-input-'));
  made.push(scratch);
  writeFileSync(join(scratch, 'c.json'), JSON.stringify({ 1: 1, 2: 1 }));
  writeFileSync(join(scratch, 'r.json'), JSON.stringify({ pairs: [{ with: 1100, without: 1000 }, { with: { input: 100, output: 20 }, without: { input: 100, output: 10 } }] }));
}, 240_000);
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const common = (r: Repo): string[] => [r.dir, '--label', 'team-a'];
const inputs = (): string[] => ['--confirmed', join(scratch, 'c.json'), '--replay', join(scratch, 'r.json')];

describe('product-measure on a fixture repository', () => {
  it('risk:parsing the script counts metrics (a) to (d), the baseline and a verdict from a repository path (D-10, D-11)', () => {
    const r = run([...common(full), ...inputs(), '--stdout', '--json']);
    expect(r.err).not.toMatch(/Error/);
    expect(r.code, r.err).toBe(0);
    const report = JSON.parse(r.out);
    expect(report).toMatchObject({ rules: 15, terms: 11, wanted: 5, verdict: 'PASS' });
    expect(report.measured).toMatchObject({ tickets: 5, taskBriefs: 10, reviewPackages: 2, findings: 2, intent: 2, executor: 2, confirmedTickets: 2 });
    expect(report.baseline).toMatchObject({ tickets: 5, findings: 0, intent: 0, executor: 0 });
    // (a): the glossary and the rules blocks add bytes to both dispatches
    expect(report.measured.bytesPerDispatch.executor.with).toBeGreaterThan(report.measured.bytesPerDispatch.executor.without);
    expect(report.measured.bytesPerDispatch.reviewer.with).toBeGreaterThan(report.measured.bytesPerDispatch.reviewer.without);
    expect(report.baseline.bytesPerDispatch.executor.with).toBeGreaterThan(0);
    // (c): the two pairs weigh 1100 + 200 + 5 * 20 against 1000 + 100 + 5 * 10
    expect(report.growth.pairs).toBe(2);
    expect(report.growth.fraction).toBeCloseTo(150 / 1150, 5);
    // (d): one rule edit while two tickets were in flight, one conflicted merge (the clean one does not count), the mismatch of the ticket whose rule was reworded
    expect(report.measured).toMatchObject({ mergeConflicts: 1, mismatches: 1 });
    expect(report.measured.inFlight).toEqual({ total: 2, max: 2 });
    expect(report.measured.ruleEdits).toBe(4);
    expect(report.baseline).toMatchObject({ mergeConflicts: 0, ruleEdits: 0, mismatches: 0 });
    // the private map of ticket numbers goes to stderr only
    expect(r.err).toContain('1 = T-6');
    expect(r.out).not.toMatch(/T-\d/);
  }, 120_000);

  it('risk:security the written report holds counts only: no rule or glossary text, no ticket id, no folder name and no remote path (D-10)', () => {
    const out = join(scratch, 'report');
    const r = run([...common(full), ...inputs(), '--out', out, '--json']);
    expect(r.code, r.err).toBe(0);
    const names = readdirSync(out).sort();
    expect(names).toHaveLength(2);
    expect(names[0]).toMatch(/^\d{4}-\d{2}-\d{2}-product\.json$/);
    expect(names[1]).toMatch(/^\d{4}-\d{2}-\d{2}-product\.md$/);
    for (const name of names) {
      const text = readFileSync(join(out, name), 'utf8');
      for (const word of ['refund', 'Ledger term', 'Extra term', 'T-6', 'T-10', ruleId(1), basename(full.dir), 'zorbco', 'payments-hub', 'export']) expect(text, `${name} names "${word}"`).not.toContain(word);
    }
    expect(readFileSync(join(out, names[1]), 'utf8')).toContain('Verdict: PASS');
  }, 120_000);

  it('risk:security a label that names the repository is refused and nothing is written (D-10)', () => {
    const out = join(scratch, 'refused');
    const r = run([full.dir, '--label', basename(full.dir), '--out', out]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('nothing was written');
    expect(() => readdirSync(out)).toThrow();
    const remote = run([full.dir, '--label', 'zorbco', '--out', out]);
    expect(remote.code).toBe(2);
  }, 120_000);

  it('risk:parsing a repository with 14 rules is not measurable (D-11)', () => {
    const r = run([...common(small), '--stdout', '--json']);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ rules: 14, terms: 10, verdict: 'not measurable' });
  }, 120_000);
});
