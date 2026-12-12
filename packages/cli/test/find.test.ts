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
