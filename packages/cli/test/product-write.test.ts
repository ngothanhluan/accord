// Phase 14 plan 03: `accord glossary write` and `accord candidates write` run on the code path of `accord rules write`: a separate rules-style branch cut from origin's default branch by default,
// the checkout's own file with --ticket. Real git in tmp sandboxes with a bare origin; nothing here reaches the real origin.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { templates } from '@accord-dev/accord-core';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, gitRun, run, writeFiles } from './helpers/repo.js';
import { makeClone } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

const clones: Clone[] = [];
const dirs: string[] = [];
afterEach(() => {
  while (clones.length > 0) clones.pop()?.cleanupAll();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const GLOSSARY = 'accord/product/glossary.md';
const CANDIDATES = 'accord/product/candidates.md';
const PEOPLE = 'people:\n  fixture@example.invalid: AB\n';
const APPROVED = laneTicket('ST-9', { frontmatter: ['approved_hash: "fnv1a64:0123456789abcdef"'] });
const branchOf = (kind: string) => new RegExp(`^branch: (${kind}/(\\d{8})-AB)$`, 'm');

function clone(files: Record<string, string> = {}, config: string = CONFIG + PEOPLE): Clone {
  const c = makeClone();
  clones.push(c);
  writeFiles(c.root, { 'accord/config.yml': config, ...files });
  c.git('add', '-A');
  c.git('commit', '-q', '--allow-empty', '-m', 'product');
  c.git('push', '-q', 'origin', 'main');
  return c;
}

function actions(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'accord-actions-'));
  dirs.push(dir);
  const file = join(dir, 'actions.txt');
  writeFileSync(file, text);
  return file;
}

it('risk:data-loss glossary write pushes glossary/<date>-<initials> with the entry and refuses a term already present in any case (D-15)', async () => {
  const c = clone({ [GLOSSARY]: '# Glossary\n\n- **Invoice** — a bill sent to a customer\n' });
  const dup = await run(['glossary', 'write', actions('add: **Credit note** — money given back\nadd: **INVOICE** — shouted\n')], c.root);
  expect(dup.code, dup.out + dup.err).toBe(2);
  expect(dup.err).toContain('line 2');
  expect(gitRun(c.remote, 'branch', '--list', 'glossary/*').trim()).toBe('');

  const r = await run(['glossary', 'write', actions('add: **Payment** — money received — Code: Payment — Not: remittance\n')], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const m = branchOf('glossary').exec(r.out) as RegExpExecArray;
  expect(m, r.out).not.toBeNull();
  expect(gitRun(c.remote, 'show', `${m[1]}:${GLOSSARY}`)).toBe('# Glossary\n\n- **Invoice** — a bill sent to a customer\n- **Payment** — money received — Code: Payment — Not: remittance\n');
  expect(gitRun(c.remote, 'diff', '--name-only', 'main', m[1]).trim()).toBe(GLOSSARY);
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', m[1]).trim()).toBe(`product: ${m[1]}`);
  expect(c.git('status', '--porcelain', '--untracked-files=all').trim()).toBe('');
});

it('risk:data-loss glossary write --ticket edits the working copy and a retire writes the glossary tombstone under Retired (D-06 D-15)', async () => {
  const c = clone({ 'accord/tickets/ST-9.md': APPROVED, [GLOSSARY]: '# Glossary\n\n- **Invoice** — a bill sent to a customer\n- **Credit note** — a refund bill\n' });
  const head = c.git('rev-parse', 'HEAD');
  const r = await run(['glossary', 'write', actions('change Invoice: **Invoice** — a bill, sent to a customer, for goods\nretire Credit note: merged into Invoice\n'), '--ticket', 'ST-9'], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toMatch(/^wrote: accord\/product\/glossary\.md:\d+: - \*\*Invoice\*\* — a bill, sent to a customer, for goods$/m);
  expect(readFileSync(join(c.root, GLOSSARY), 'utf8')).toBe('# Glossary\n\n- **Invoice** — a bill, sent to a customer, for goods\n\n## Retired\n\n- **Credit note** — retired by ST-9: merged into Invoice\n');
  expect(c.git('rev-parse', 'HEAD')).toBe(head);
  expect(c.git('status', '--porcelain', '--untracked-files=all').trim()).toBe(`M ${GLOSSARY}`);
  const unknown = await run(['glossary', 'write', actions('retire Nothing: gone\n'), '--ticket', 'ST-9'], c.root);
  expect(unknown.code, unknown.out + unknown.err).toBe(2);
});

it('risk:parsing candidates write refuses a line with no evidence or seen date and pushes a valid one on candidates/<date>-<initials> (D-09)', async () => {
  const c = clone();
  for (const bad of ['add: rounds half up — seen: 2026-12-01\n', 'add: rounds half up — evidence: src/money.ts\n']) {
    const r = await run(['candidates', 'write', actions(bad)], c.root);
    expect(r.code, r.out + r.err).toBe(2);
    expect(r.err).toContain('line 1');
  }
  expect(gitRun(c.remote, 'branch', '--list', 'candidates/*').trim()).toBe('');
  const r = await run(['candidates', 'write', actions('add: rounds half up — evidence: src/money.ts#round — seen: 2026-12-01\n')], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const m = branchOf('candidates').exec(r.out) as RegExpExecArray;
  expect(m, r.out).not.toBeNull();
  // the file starts from the shipped template on first use (no init step creates it), and the line goes under its comment
  expect(gitRun(c.remote, 'show', `${m[1]}:${CANDIDATES}`)).toBe(`${templates['candidates.md']}\n- rounds half up — evidence: src/money.ts#round — seen: 2026-12-01\n`);
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', m[1]).trim()).toBe(`product: ${m[1]}`);
});

it('risk:regression commits.subjects.product changes the subject of a glossary write and the commands answer --help (D-06)', async () => {
  const c = clone({}, CONFIG + PEOPLE + 'commits:\n  subjects:\n    product: "docs(accord): product {id}"\n');
  const r = await run(['glossary', 'write', actions('add: **Payment** — money received\n')], c.root);
  expect(r.code, r.out + r.err).toBe(0);
  const m = branchOf('glossary').exec(r.out) as RegExpExecArray;
  expect(gitRun(c.remote, 'log', '-1', '--format=%s', m[1]).trim()).toBe(`docs(accord): product ${m[1]}`);
  for (const name of ['glossary', 'candidates']) {
    const h = await run([name, 'write', '--help'], c.root);
    expect(h.code, h.out + h.err).toBe(0);
    expect(h.out).toContain('--ticket');
  }
  const s = await run(['subject', 'product', 'rules/20261207-AB'], c.root);
  expect(s.out.trim()).toBe('docs(accord): product rules/20261207-AB');
  const bad = await run(['subject', 'product', 'rules/not-a-run'], c.root);
  expect(bad.code, bad.out + bad.err).toBe(2);
});
