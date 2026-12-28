// Audit group 7 on real repositories: the product files that are empty or missing, bold phrases the glossary lacks, glossary identifiers the code lost, a default branch over the size cap, rule tests
// the full report never ran, and the candidates ready to promote or too old. All of it is a gap or a fact of `accord audit`; no lint or gate finding comes from it.
import { afterEach, expect, it, vi } from 'vitest';
import { templates } from '@accord-dev/accord-core';
import { CONFIG, LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { spawnLog } from './helpers/git-spawns.js';
import { cleanup, commitAll, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('node:child_process', async (orig) => (await import('./helpers/git-spawns.js')).wrapChildProcess(await orig<typeof import('node:child_process')>()));

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
  spawnLog.on = false;
  spawnLog.calls = [];
  spawnLog.fail = undefined;
});

/** The git argument lists one in-process `accord audit` starts on `repo`. */
async function spawnsOf(repo: string): Promise<string[][]> {
  spawnLog.calls = [];
  spawnLog.on = true;
  try {
    const r = await run(['audit'], repo);
    expect(r.code, r.out + r.err).toBe(0);
    return spawnLog.calls.map((c) => [...c]);
  } finally {
    spawnLog.on = false;
  }
}

const GLOSSARY = ['# Glossary', '', '- **Invoice** — the bill sent after delivery — Not: bill', '- **Refund** — money returned', ''].join('\n');
const body = (intent: string): string => LANE_BODY.replace('Owners can export their report as CSV.', intent);

/** A committed repository holding `files` beside a config.yml and an empty conventions file. */
function committed(files: Record<string, string>): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/product/conventions.md': '# Conventions\n\n<!-- One rule per line. -->\n', ...files });
  commitAll(repo);
  return repo;
}

/** The `gap:` lines of one id of an audit run. */
async function gapsOf(repo: string, id: string): Promise<string[]> {
  const r = await run(['audit'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  return r.out.split('\n').filter((l) => l.startsWith(`gap: ${id}:`));
}

it('risk:regression a glossary and a rules file equal to their templates, or missing, are each one product-empty gap with a fix naming the writer (D-09a)', async () => {
  const templated = committed({ 'accord/product/glossary.md': templates['glossary.md'], 'accord/product/business-rules.md': templates['business-rules.md'] });
  const empty = await gapsOf(templated, 'product-empty');
  expect(empty).toHaveLength(2);
  expect(empty.find((l) => l.includes('business-rules.md'))).toContain('accord rules write');
  expect(empty.find((l) => l.includes('glossary.md'))).toContain('accord glossary write');
  expect(empty.join('\n')).toContain('holds no live line');

  const missing = await gapsOf(committed({}), 'product-empty');
  expect(missing).toHaveLength(2);
  expect(missing.join('\n')).toContain('does not exist');

  const filled = committed({ 'accord/product/glossary.md': GLOSSARY, 'accord/product/business-rules.md': '# Business rules\n\n- T-1.r1 money: round half up\n' });
  expect(await gapsOf(filled, 'product-empty')).toEqual([]);
});

it('risk:regression a bold phrase of an open ticket that the glossary lacks is one warning naming the ticket and the phrase, and lint stays clean (D-15)', async () => {
  const repo = committed({
    'accord/product/glossary.md': GLOSSARY,
    'accord/product/business-rules.md': '# Business rules\n\n- T-1.r1 money: round half up\n',
    'accord/tickets/T-1.md': laneTicket('T-1', { body: body('The **Refund window** closes after 30 days and a **Refund** is paid.') }),
  });
  const missing = await gapsOf(repo, 'glossary-term-missing');
  expect(missing).toHaveLength(1);
  expect(missing[0]).toContain('T-1');
  expect(missing[0]).toContain('Refund window');
  expect(missing[0]).not.toContain('**Refund**');
  const lint = await run(['lint'], repo);
  expect(lint.code, lint.out + lint.err).toBe(0);
  expect(lint.out + lint.err).not.toContain('glossary-term');
});

it('risk:regression a bold phrase that is a Not synonym names the synonym and the term to use (D-15)', async () => {
  const repo = committed({
    'accord/product/glossary.md': GLOSSARY,
    'accord/product/business-rules.md': '# Business rules\n\n- T-1.r1 money: round half up\n',
    'accord/tickets/T-1.md': laneTicket('T-1', { body: body('Send the **bill** after delivery.') }),
  });
  const missing = await gapsOf(repo, 'glossary-term-missing');
  expect(missing).toHaveLength(1);
  expect(missing[0]).toContain('bill');
  expect(missing[0]).toContain('Not: bill');
  expect(missing[0]).toContain('Invoice');
});

it('risk:regression an archived ticket and a ticket with only held terms add no term warning (D-15)', async () => {
  const repo = committed({
    'accord/product/glossary.md': GLOSSARY,
    'accord/product/business-rules.md': '# Business rules\n\n- T-1.r1 money: round half up\n',
    'accord/tickets/T-1.md': laneTicket('T-1', { body: body('A **Refund** and an **Invoice**.') }),
    'accord/tickets/T-2.md': laneTicket('T-2', { frontmatter: ['status: archived'], body: body('An old **Thing**.') }),
  });
  expect(await gapsOf(repo, 'glossary-term-missing')).toEqual([]);
});

const RULES_ONE = '# Business rules\n\n- T-1.r1 money: round half up\n';

it('risk:regression a glossary Code identifier no tracked file holds is one warning naming the main repository, and one git grep serves every identifier (D-15)', async () => {
  const files = {
    'accord/product/glossary.md': ['# Glossary', '', '- **Invoice** — the bill — Code: InvoiceService, Invoice', '- **Refund** — money back — Code: RefundPolicy, -dash', ''].join('\n'),
    'accord/product/business-rules.md': RULES_ONE,
    'src/invoice.ts': 'export class Invoice {}\n',
  };
  const repo = committed(files);
  const missing = await gapsOf(repo, 'glossary-code-missing');
  expect(missing.map((l) => l.split(' - fix:')[0]).sort()).toEqual([
    expect.stringContaining('InvoiceService'),
    expect.stringContaining('-dash'),
    expect.stringContaining('RefundPolicy'),
  ]);
  expect(missing.join('\n')).toContain('this repository');
  // an identifier that only the accord folder holds is still missing: the glossary and the tickets always name it
  expect(missing.join('\n')).not.toContain('Invoice,');
  const greps = (await spawnsOf(repo)).filter((a) => a.includes('grep'));
  expect(greps, 'one search for all identifiers').toHaveLength(1);
});

it('risk:resource the identifier search is one git process whatever the number of identifiers and the size of the tree (D-15)', async () => {
  const many = Array.from({ length: 40 }, (_, i) => `Ident${i}`).join(', ');
  const repo = committed({
    'accord/product/glossary.md': `# Glossary\n\n- **Many** — a term with many names — Code: ${many}\n`,
    'accord/product/business-rules.md': RULES_ONE,
    ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`src/f${i}.ts`, `export const f${i} = ${i};\n`])),
  });
  expect((await spawnsOf(repo)).filter((a) => a.includes('grep'))).toHaveLength(1);
  const small = committed({ 'accord/product/glossary.md': '# Glossary\n\n- **One** — a term — Code: Only\n', 'accord/product/business-rules.md': RULES_ONE });
  expect((await spawnsOf(small)).filter((a) => a.includes('grep'))).toHaveLength(1);
  const none = committed({ 'accord/product/glossary.md': GLOSSARY, 'accord/product/business-rules.md': RULES_ONE });
  expect((await spawnsOf(none)).filter((a) => a.includes('grep'))).toHaveLength(0);
});

/** A repository whose glossary names `identifiers` for one term and whose one source file holds `code`. */
const named = (identifiers: string, code: string): string =>
  committed({ 'accord/product/glossary.md': `# Glossary\n\n- **Order** — a purchase — Code: ${identifiers}\n`, 'accord/product/business-rules.md': RULES_ONE, 'src/order.ts': code });

/** The identifiers the audit reports as missing, sorted. */
const missingNames = async (repo: string): Promise<string[]> =>
  (await gapsOf(repo, 'glossary-code-missing')).map((l) => /names Code: (.*?), which/.exec(l)?.[1] ?? l).sort();

const searchesOf = async (repo: string): Promise<number> => (await spawnsOf(repo)).filter((a) => a.includes('grep')).length;

it('risk:regression an identifier the code holds only inside a longer identifier of the glossary is found, in either order', async () => {
  for (const identifiers of ['Order, Order.total', 'Order.total, Order']) {
    expect(await missingNames(named(identifiers, 'const sum = Order.total;\n')), identifiers).toEqual([]);
  }
});

it('risk:regression an identifier the code holds only inside a longer word is missing', async () => {
  expect(await missingNames(named('Order', 'const again = Reorder;\n'))).toEqual(['Order']);
  expect(await missingNames(named('Reorder, Order', 'const again = Reorder;\n'))).toEqual(['Order']);
});

it('risk:resource a missing identifier is searched again only when a found one holds it, so three nested names end in three searches at most', async () => {
  expect(await searchesOf(named('Order, Refund', 'Order and Refund\n')), 'all found').toBe(1);
  expect(await searchesOf(named('Order, Refund', 'Order\n')), 'the missing one is part of no found one').toBe(1);
  const nested = named('A.b.c, A.b, A', 'A.b.c\n');
  expect(await searchesOf(nested)).toBeLessThanOrEqual(3);
  expect(await missingNames(nested)).toEqual([]);
});

/** The audit of `repo` with `limits` on each identifier search in place of its own; only the options of that call change. */
async function limited(repo: string, limits: { maxBuffer?: number; timeout?: number }): Promise<{ code: number; lines: string[] }> {
  spawnLog.fail = (args, options) => {
    if (args[0] === 'grep') Object.assign(options as object, limits);
    return false;
  };
  spawnLog.on = true;
  try {
    const r = await run(['audit'], repo);
    return { code: r.code, lines: r.out.split('\n') };
  } finally {
    spawnLog.on = false;
    spawnLog.fail = undefined;
  }
}

/** The fact of a search that gave up, no gap drawn from what it had printed, and the exit code of any audit. */
async function gaveUp(limits: { maxBuffer?: number; timeout?: number }, sentence: string): Promise<void> {
  const repo = named('InvoiceService, RefundPolicy', 'InvoiceService InvoiceService\n');
  const r = await limited(repo, limits);
  expect(r.lines.filter((l) => l.startsWith('fact: glossary-code:'))).toEqual([`fact: glossary-code: not checked (${sentence})`]);
  expect(r.lines.filter((l) => l.startsWith('gap: glossary-code-missing:'))).toEqual([]);
  expect(r.code).toBe(0);
}

it('risk:resource a search that printed past its limit is said in words and reports no missing identifier', async () => {
  await gaveUp({ maxBuffer: 16 }, 'the search printed more than 64 MiB');
});

it('risk:resource a search that ran past its time limit is said in words and reports no missing identifier', async () => {
  await gaveUp({ timeout: 1 }, 'the search took longer than 30 seconds');
});

it('risk:data-loss an identifier with a control character is skipped and said, never handed to git (D-15, T-14-34)', async () => {
  const repo = committed({
    'accord/product/glossary.md': '# Glossary\n\n- **Odd** — odd — Code: Fine, bad\u0007one\n',
    'accord/product/business-rules.md': RULES_ONE,
    'src/a.ts': 'export const Fine = 1;\n',
  });
  const r = await run(['audit'], repo);
  expect(r.out).toMatch(/fact: glossary-code: .*1 skipped/);
  expect(r.out).not.toContain('\u0007');
  expect(r.out.split('\n').filter((l) => l.startsWith('gap: glossary-code-missing:'))).toEqual([]);
});

it('risk:regression a default branch over the size cap is one product-over-cap gap naming the bytes and the cap (D-14)', async () => {
  const entries = Array.from({ length: 30 }, (_, i) => `- **Term${i}** — ${'a meaning that is long enough to count. '.repeat(1)}number ${i}`).join('\n');
  const config = CONFIG + 'product:\n  max_bytes: 1024\n';
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  writeFiles(repo, { 'accord/config.yml': config, 'accord/product/conventions.md': '# Conventions\n', 'accord/product/glossary.md': `# Glossary\n\n${entries}\n`, 'accord/product/business-rules.md': RULES_ONE });
  commitAll(repo);
  const over = await gapsOf(repo, 'product-over-cap');
  expect(over).toHaveLength(1);
  expect(over[0]).toMatch(/\d{4,} bytes/);
  expect(over[0]).toContain('cap of 1024');
  const under = makeEmptyRepo();
  dirs.push(under);
  gitRun(under, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  writeFiles(under, { 'accord/config.yml': config, 'accord/product/conventions.md': '# Conventions\n', 'accord/product/glossary.md': GLOSSARY, 'accord/product/business-rules.md': RULES_ONE });
  commitAll(under);
  expect(await gapsOf(under, 'product-over-cap')).toEqual([]);
});

const REPORT = 'reports/junit.xml';
const junit = (cls: string): string => `<testsuite name="s"><testcase classname="${cls}" name="a case"/></testsuite>\n`;
const TESTED = '# Business rules\n\n- T-1.r1 money: round half up — enforced by: test:tests/round.test.ts\n';

it('risk:regression a rule test with no testcase in the report is a warning, and with no report only a fact (D-18)', async () => {
  const other = committed({ 'accord/product/business-rules.md': TESTED, [REPORT]: junit('tests/other.test.ts') });
  const missing = await gapsOf(other, 'rule-test-missing');
  expect(missing).toHaveLength(1);
  expect(missing[0]).toContain('T-1.r1');
  expect(missing[0]).toContain('tests/round.test.ts');

  const present = committed({ 'accord/product/business-rules.md': TESTED, [REPORT]: junit('tests/round.test.ts') });
  expect(await gapsOf(present, 'rule-test-missing')).toEqual([]);

  const noReport = committed({ 'accord/product/business-rules.md': TESTED });
  expect(await gapsOf(noReport, 'rule-test-missing')).toEqual([]);
  const r = await run(['audit'], noReport);
  expect(r.out).toMatch(/fact: rule-tests: 1 rule names a test file; not checked \(no test report/);
});

const CANDIDATES = [
  '# Candidates',
  '',
  '- orders over 100 ship free — evidence: src/ship.ts#free — seen: 2999-01-01 — test: tests/ship.test.ts',
  '- a very old observation — evidence: src/old.ts — seen: 2020-01-01',
  '- a fresh observation — evidence: src/new.ts — seen: 2999-01-02',
  '',
].join('\n');

it('risk:regression a candidate that meets a promotion condition and one older than 90 days are listed, a plain fresh one is not (D-09a)', async () => {
  const repo = committed({ 'accord/product/candidates.md': CANDIDATES, 'accord/product/business-rules.md': RULES_ONE, 'tests/ship.test.ts': 'export {};\n' });
  const ready = await gapsOf(repo, 'candidate-ready');
  expect(ready).toHaveLength(1);
  expect(ready[0]).toContain('line 3');
  expect(ready[0]).toContain('test file');
  const stale = await gapsOf(repo, 'candidate-stale');
  expect(stale).toHaveLength(1);
  expect(stale[0]).toContain('line 4');
  expect(stale[0]).toContain('90 days');
  const none = committed({ 'accord/product/candidates.md': '# Candidates\n', 'accord/product/business-rules.md': RULES_ONE });
  expect(await gapsOf(none, 'candidate-ready')).toEqual([]);
  expect(await gapsOf(none, 'candidate-stale')).toEqual([]);
});
