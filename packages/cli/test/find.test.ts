// `accord find <text>`: one text search over the tickets and their records, the archive, the cycles, the product text an agent may see and research. No model, no index. These cases run the whole
// command in a sandbox: what it prints for each source, in what order, how many lines, and that nothing hostile or hidden reaches the output.
import { afterEach, describe, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const sandboxes: string[] = [];
afterEach(() => {
  while (sandboxes.length > 0) cleanup(sandboxes.pop() as string);
});

/** A tracked-by-nothing sandbox repository holding `files` and the config; `accord find` reads the working tree, so nothing needs a commit. */
function sandbox(files: Record<string, string>): string {
  const repo = makeEmptyRepo();
  sandboxes.push(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG, ...files });
  return repo;
}

/** A ticket whose title is `title`, with the frontmatter lines `extra` (a `type:` line replaces the story default) and the body `body`. */
const ticket = (id: string, title: string, extra: string[], body: string): string => {
  const text = laneTicket(id, { frontmatter: extra.filter((l) => !l.startsWith('type:')), body }).replace('title: "Export"', `title: "${title}"`);
  const type = extra.find((l) => l.startsWith('type:'));
  return type === undefined ? text : text.replace('type: story', type);
};

/** The 1-based line of the first line of `text` that equals `line`. */
const lineOf = (text: string, line: string): number => text.split('\n').indexOf(line) + 1;

const CYCLE = (goals: string[]): string => `---\nname: c1\nstart: 2026-12-01\nend: 2026-12-14\ngoals: [${goals.join(', ')}]\n---\n`;

describe('accord find prints a live ticket hit with its id, status, goal and title', () => {
  it('risk:regression accord find prints a live ticket hit as id, status, goal, title, path, line number and line', async () => {
    const s1 = ticket('S-1', 'Export orders', ['parent: E-1'], '## Intent\nusers download a CSV of their orders\n');
    const repo = sandbox({
      'accord/tickets/E-1.md': ticket('E-1', 'Orders', ['type: epic'], '## Intent\nOrders.\n'),
      'accord/tickets/S-1.md': s1,
      'accord/cycles/c1.md': CYCLE(['E-1']),
    });
    const r = await run(['find', 'csv of'], repo);
    expect(r.code).toBe(0);
    expect(r.out).toBe(`S-1 [open] goal E-1 "Export orders" accord/tickets/S-1.md:${lineOf(s1, 'users download a CSV of their orders')}: users download a CSV of their orders\n`);
  }, 120_000);

  it('risk:regression a hit in a ticket record is printed with the ticket id, status, goal and title, and a parent no cycle lists prints goal -', async () => {
    const repo = sandbox({
      'accord/tickets/E-1.md': ticket('E-1', 'Orders', ['type: epic'], '## Intent\nOrders.\n'),
      'accord/tickets/S-1.md': ticket('S-1', 'Export orders', ['parent: E-1'], '## Intent\nExport.\n'),
      'accord/tickets/S-1/plan.md': '# Plan\n\nwrite the zebra column first\n',
    });
    const r = await run(['find', 'zebra'], repo);
    expect(r.code).toBe(0);
    expect(r.out).toBe('S-1 [open] goal - "Export orders" accord/tickets/S-1/plan.md:3: write the zebra column first\n');
  }, 120_000);
});

describe('accord find searches every source in a fixed order, with a cap and a goal filter', () => {
  it('risk:complex-branching one word in a live ticket, two archived tickets, a closed cycle, the conventions, a live glossary entry, a live rule and research prints one line each in source order', async () => {
    const s1 = ticket('S-1', 'Export orders', [], '## Intent\nthe zebra export\n');
    const a1 = ticket('A-1', 'Old export', ['status: closed'], '## Intent\nthe zebra export of old\n');
    const a2 = ticket('A-2', 'Older export', ['status: archived'], '## Intent\nthe zebra export of older\n');
    const cycle = `${CYCLE([])}\n## Report\nzebra herd moved\n`;
    const glossary = '# Glossary\n\n- **Zebra** — a striped animal — Not: horse\n\n## Retired\n\n- **Old zebra** — gone\n';
    const rules = '# Business rules\n\n- P-5.r1 money: zebra amounts are rounded to two places\n\n## Retired\n\n- P-4.r9 retired by P-5.r1: zebra rule replaced\n';
    const repo = sandbox({
      'accord/tickets/S-1.md': s1,
      'accord/archive/A-1.md': a1,
      'accord/archive/A-2.md': a2,
      'accord/cycles/c1.md': cycle,
      'accord/product/conventions.md': '- Keep every zebra function short.\n',
      'accord/product/glossary.md': glossary,
      'accord/product/business-rules.md': rules,
      'accord/research/R-1.md': 'zebra census\n',
    });
    const r = await run(['find', 'ZEBRA'], repo);
    expect(r.code).toBe(0);
    expect(r.out.trimEnd().split('\n')).toEqual([
      `S-1 [open] goal - "Export orders" accord/tickets/S-1.md:${lineOf(s1, 'the zebra export')}: the zebra export`,
      `A-1 [closed] goal - "Old export" accord/archive/A-1.md:${lineOf(a1, 'the zebra export of old')}: the zebra export of old`,
      `A-2 [archived] goal - "Older export" accord/archive/A-2.md:${lineOf(a2, 'the zebra export of older')}: the zebra export of older`,
      `accord/cycles/c1.md:${lineOf(cycle, 'zebra herd moved')}: zebra herd moved`,
      'accord/product/business-rules.md:3: - P-5.r1 money: zebra amounts are rounded to two places',
      'accord/product/conventions.md:1: - Keep every zebra function short.',
      'accord/product/glossary.md:3: - **Zebra** — a striped animal — Not: horse',
      'accord/research/R-1.md:1: zebra census',
    ]);
  }, 120_000);

  it('risk:complex-branching 25 hits print 20 lines and the count of the rest, and no hit prints nothing found with exit 0', async () => {
    const repo = sandbox({
      'accord/tickets/S-1.md': ticket('S-1', 'Export', [], '## Intent\nx\n'),
      'accord/tickets/S-1/plan.md': Array.from({ length: 25 }, (_, i) => `step ${i} of the quokka plan`).join('\n') + '\n',
    });
    const many = await run(['find', 'quokka'], repo);
    const lines = many.out.trimEnd().split('\n');
    expect(many.code).toBe(0);
    expect(lines).toHaveLength(21);
    expect(lines[19]).toContain('accord/tickets/S-1/plan.md:20: step 19 of the quokka plan');
    expect(lines[20]).toBe('... and 5 more not shown');
    const none = await run(['find', 'no such text anywhere'], repo);
    expect(none.code).toBe(0);
    expect(none.out).toBe('nothing found for "no such text anywhere"\n');
  }, 120_000);

  it('risk:complex-branching --goal keeps the hits of that epic and of the tickets whose parent it is, drops every other hit, and an unknown goal id exits 2', async () => {
    const repo = sandbox({
      'accord/tickets/E-1.md': ticket('E-1', 'First epic', ['type: epic'], '## Intent\nthe okapi epic\n'),
      'accord/tickets/E-2.md': ticket('E-2', 'Second epic', ['type: epic'], '## Intent\nthe okapi other epic\n'),
      'accord/tickets/S-1.md': ticket('S-1', 'Child one', ['parent: E-1'], '## Intent\nthe okapi child\n'),
      'accord/tickets/S-2.md': ticket('S-2', 'Child two', ['parent: E-2'], '## Intent\nthe okapi other child\n'),
      'accord/archive/A-1.md': ticket('A-1', 'Archived child', ['status: closed', 'parent: E-1'], '## Intent\nthe okapi archived child\n'),
      'accord/research/R-1.md': 'okapi census\n',
      'accord/cycles/c1.md': CYCLE(['E-1']),
    });
    const r = await run(['find', 'okapi', '--goal', 'E-1'], repo);
    expect(r.code).toBe(0);
    const ids = r.out.trimEnd().split('\n').map((l) => l.split(' ')[0]);
    expect(ids).toEqual(['E-1', 'S-1', 'A-1']);
    const unknown = await run(['find', 'okapi', '--goal', 'Z-9'], repo);
    expect(unknown.code).toBe(2);
    expect(unknown.out).toBe('');
    expect(unknown.err).toContain('Z-9');
  }, 120_000);
});
