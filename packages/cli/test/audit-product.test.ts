// Audit group 7 on real repositories: the product files that are empty or missing, bold phrases the glossary lacks, glossary identifiers the code lost, a default branch over the size cap, rule tests
// the full report never ran, and the candidates ready to promote or too old. All of it is a gap or a fact of `accord audit`; no lint or gate finding comes from it.
import { afterEach, expect, it } from 'vitest';
import { templates } from '@accord-dev/accord-core';
import { CONFIG, LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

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
