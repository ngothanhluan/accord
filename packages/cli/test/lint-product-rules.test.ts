// The rule ids of accord/product/business-rules.md judged by `accord lint` on a real repository: a duplicate id, an id-less rule line, a sample line of the old template,
// a hidden line, an absent file and a rule id whose ticket is gone (14-01, D-16, D-17).
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const FILE = 'accord/product/business-rules.md';
const LOWERED = CONFIG + 'strictness:\n  levels:\n    lint.product-rule-origin: off\n';
const rule = (id: string, text = 'amounts are rounded to two decimal places'): string => `- ${id} money: ${text}`;
const rules = (...lines: string[]): string => ['# Business rules', '', ...lines, ''].join('\n');

/** A committed repository holding `text` as its business rules file (or none), plus `files`. */
function committed(text: string | undefined, config = CONFIG, files: Record<string, string> = {}): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': config, ...(text === undefined ? {} : { [FILE]: text }), ...files });
  commitAll(repo);
  return repo;
}

interface Found {
  rule: string;
  level: string;
  file: string;
  line?: number;
  reason: string;
}
async function lint(repo: string): Promise<{ code: number; found: Found[]; out: string }> {
  const r = await run(['lint', '--json'], repo);
  const all = JSON.parse(r.out).findings as Found[];
  return { code: r.code, found: all.filter((f) => f.rule.startsWith('lint.product-rule-')), out: r.out + r.err };
}

it('risk:regression the same rule id on two live lines is one duplicate finding at the second line and lint exits 1 (D-17)', async () => {
  const r = await lint(committed(rules(rule('20261207-LN.r1'), rule('20261207-LN.r1', 'a different rule with the same id'))));
  expect(r.found.map((f) => [f.rule, f.level, f.file, f.line]), r.out).toEqual([['lint.product-rule-duplicate', 'error', FILE, 4]]);
  expect(r.found[0].reason).toContain('line 3');
  expect(r.code, r.out).toBe(1);
}, 120_000);

it('risk:regression an id held once live and once under Retired is one duplicate finding at the retired line (D-17)', async () => {
  const text = rules(rule('20261207-LN.r1'), '', '## Retired', '', '- 20261207-LN.r1 retired by 20261208-LN.r1: replaced by a stricter rule');
  const r = await lint(committed(text));
  expect(r.found.map((f) => [f.rule, f.line]), r.out).toEqual([['lint.product-rule-duplicate', 7]]);
  expect(r.code, r.out).toBe(1);
}, 120_000);

it('risk:regression a live rule line with no id is one id finding at that line and lint exits 1 (D-16)', async () => {
  const r = await lint(committed(rules(rule('20261207-LN.r1'), '- amounts are rounded half up')));
  expect(r.found.map((f) => [f.rule, f.level, f.line]), r.out).toEqual([['lint.product-rule-id', 'error', 4]]);
  expect(r.found[0].reason).toContain('- fix:');
  expect(r.code, r.out).toBe(1);
}, 120_000);

it('risk:regression a sample line the pre-0.32.0 template shipped is not a finding (D-16)', async () => {
  const sample = '- Sample rule: amounts are rounded to two decimal places, half away from zero';
  const r = await lint(committed(rules(sample, rule('20261207-LN.r1'))));
  expect(r.found, r.out).toEqual([]);
  expect(r.code, r.out).toBe(0);
}, 120_000);

it('risk:parsing a rule line inside an HTML comment is hidden and gives no finding (D-16)', async () => {
  const r = await lint(committed(rules('<!--', '- a note with no id', rule('20261207-LN.r1'), rule('20261207-LN.r1'), '-->', rule('20261207-LN.r2'))));
  expect(r.found, r.out).toEqual([]);
  expect(r.code, r.out).toBe(0);
}, 120_000);

it('risk:regression a repository with no business rules file has no product rule finding (D-16)', async () => {
  const r = await lint(committed(undefined));
  expect(r.found, r.out).toEqual([]);
  expect(r.code, r.out).toBe(0);
}, 120_000);

it('risk:regression a rule id naming a ticket that does not exist is an origin error a team may turn off (D-17)', async () => {
  const text = rules(rule('ST-LN-99.r1'));
  const failing = await lint(committed(text));
  expect(failing.found.map((f) => [f.rule, f.level, f.line]), failing.out).toEqual([['lint.product-rule-origin', 'error', 3]]);
  expect(failing.code, failing.out).toBe(1);
  const lowered = await lint(committed(text, LOWERED));
  expect(lowered.found, lowered.out).toEqual([]);
  expect(lowered.code, lowered.out).toBe(0);
}, 120_000);
