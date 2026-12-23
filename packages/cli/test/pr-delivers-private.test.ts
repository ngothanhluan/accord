// The pull request of a slice built in another repository lists what the slice delivers. When this repository is private and the sibling public, or either visibility cannot be read, the list holds the criterion ids and a
// link to this repository's pull request, never the criterion text; its title and `Ticket:` line then carry no ticket text either. Real git in two sibling clones (helpers/repos.ts); `gh` is intercepted and answers `repo view --json isPrivate`
// as the real one does: for the repository its argument names, and without one for this checkout, whatever GH_REPO says (gh 2.101.0 reads GH_REPO in `pr` and `run`, never in `repo view`).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { REPOS_FROM } from '@accord-dev/accord-core';
import { claimedUnder, commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

interface Opts {
  env?: Record<string, string | undefined>;
}
const gh = vi.hoisted(() => ({
  calls: [] as { args: string[]; opts: Opts }[],
  answer: (() => '') as (args: string[], opts: Opts) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push({ args, opts: opts as Opts });
      const out = gh.answer(args, opts as Opts);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

useRepoSandboxes();

const CLAIM = 't/ST-9';
const TOOLS = 'acme/tools';
const PR_URL = 'https://github.com/acme/svc/pull/12';
// the criterion names of the ST-9 fixture ticket
const TEXTS = ['export writes a csv', 'commas are escaped'];
// the ticket's title, its claim branch and where its file is: what a restricted pull request may not show outside the criteria either
const TICKET_TEXT = ['Export', CLAIM, 'accord/tickets/'];
const FILE_LINK = `Ticket: https://github.com/acme/svc/blob/${CLAIM}/accord/tickets/ST-9.md\n`;
const RESTRICTED_TITLE = 'ST-9 (slice 1)';

/** The repository a `gh repo view` call reads: its one argument that is no flag and no flag's value, `''` for this checkout. GH_REPO is not read. */
const viewed = (args: string[]): string => args.slice(2).find((a, i, all) => !a.startsWith('-') && all[i - 1] !== '--json') ?? '';

/** What the fake gh says: `private` per repository (`''` is this one; true, false, or absent for a call that fails), and the pull request list of this repository's claim branch. */
const world = (visible: { here?: boolean; tools?: boolean }, pulls: { url: string }[] = [{ url: PR_URL }]): void => {
  gh.answer = (args, opts) => {
    const repo = opts.env?.GH_REPO ?? '';
    if (args[0] === 'repo' && args[1] === 'view') {
      const asked = viewed(args);
      const isPrivate = asked === TOOLS ? visible.tools : asked === '' ? visible.here : undefined;
      return isPrivate === undefined ? new Error('gh: could not resolve the repository') : JSON.stringify({ isPrivate });
    }
    if (args[0] === 'pr' && args[1] === 'list' && repo === '') return JSON.stringify(pulls);
    return new Error('unexpected gh call: ' + args.join(' '));
  };
};
const views = (repo: string): number => gh.calls.filter((c) => c.args[0] === 'repo' && c.args[1] === 'view' && viewed(c.args) === repo).length;

beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '';
  delete process.env.GH_REPO;
});

const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#step-${n} (@ac-${n})\nafter: none\nDo step ${n}.\n`;
const slice = (n: number, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${n}\ncovers: @ac-${n}\n`;

/** ST-9 claimed on t/ST-9 of svc, planned with slice 1 in tools and slice 2 here, tools' clone stored. */
async function planned(r: Repos): Promise<void> {
  r.git(r.svc, 'switch', '-q', '-c', CLAIM);
  claimedUnder(r.svc, REPOS_FROM, 'ST-9');
  expect((await run(['approve', 'ST-9'], r.svc)).code).toBe(0);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 1;\n' });
  const base = commitAll(r.svc);
  const toolsSha = r.git(r.tools, 'rev-parse', 'refs/remotes/origin/main').trim();
  const text = ['---', `baseline: ${base}`, `baseline_tools: ${toolsSha}`, '---', '', '# Plan', '', task(1, 'tools:src/Tools.cs'), task(2, 'src/svc.ts'), slice(1, 'tools'), slice(2)].join('\n');
  writeFiles(r.svc, { 'accord/tickets/ST-9/plan.md': text });
  commitAll(r.svc);
  expect((await run(['repos', 'set', 'tools', r.tools], r.svc)).code).toBe(0);
}

/** The printed title and the body of the tools slice's pull request, after `accord pr ST-9 --slice 1` exited 0. */
async function toolsPr(r: Repos): Promise<{ title: string; body: string }> {
  const res = await run(['pr', 'ST-9', '--slice', '1'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  return { title: /^title: (.+)$/m.exec(res.out)?.[1] ?? '', body: readFileSync(join(r.svc, '.git', 'accord-pr-ST-9.md'), 'utf8') };
}

it('risk:security this repository private and the sibling public: Delivers lists only the criterion ids and a link to this repository\'s pull request, and one repo view is read per repository', async () => {
  const r = reposCopy();
  await planned(r);
  world({ here: true, tools: false });
  const { title, body } = await toolsPr(r);
  expect(title).toBe(RESTRICTED_TITLE);
  expect(body).toContain('Delivers:\n- `@ac-1`\nCriteria: ' + PR_URL + '\n');
  expect(body).toContain('Ticket: ' + PR_URL + '\n');
  // declared repository names stay: they hold no ticket text
  expect(body).toContain('Deploy order:\n1. tools (slice 1)\n2. this repository (slice 2)\n');
  for (const text of [...TEXTS, ...TICKET_TEXT]) expect(title + '\n' + body).not.toContain(text);
  expect([views(''), views(TOOLS)]).toEqual([1, 1]);
}, 120_000);

const UNREADABLE: [string, { here?: boolean; tools?: boolean }][] = [
  ["this repository's visibility", { tools: false }],
  ["the sibling's visibility", { here: false }],
  ['both visibilities', {}],
];
it.each(UNREADABLE)('risk:security %s cannot be read: Delivers is the same restrictive form, with the words for the link when this repository has no pull request yet', async (_what, visible) => {
  const r = reposCopy();
  await planned(r);
  world(visible, []);
  const { title, body } = await toolsPr(r);
  expect(title).toBe(RESTRICTED_TITLE);
  expect(body).toContain("Delivers:\n- `@ac-1`\nCriteria: in this ticket's pull request of acme/svc\n");
  expect(body).toContain("Ticket: in this ticket's pull request of acme/svc\n");
  for (const text of [...TEXTS, ...TICKET_TEXT]) expect(title + '\n' + body).not.toContain(text);
}, 120_000);

it('risk:security both public, both private and this repository public with the sibling private keep the criterion lines as they were, and read each visibility once', async () => {
  const r = reposCopy();
  await planned(r);
  for (const visible of [{ here: false, tools: false }, { here: true, tools: true }, { here: false, tools: true }]) {
    gh.calls.length = 0;
    world(visible);
    const { title, body } = await toolsPr(r);
    expect(title, JSON.stringify(visible)).toBe('ST-9: Export (slice 1 of 2)');
    expect(body).toContain(FILE_LINK);
    expect(body, JSON.stringify(visible)).toContain('Delivers:\n- `@ac-1` export writes a csv\n');
    expect(body).not.toContain('Criteria:');
    expect([views(''), views(TOOLS)]).toEqual([1, 1]);
  }
}, 240_000);

it('risk:regression a ticket title that holds a double quote is still refused in the unrestricted case and does not stop the restricted one', async () => {
  const r = reposCopy();
  await planned(r);
  const file = join(r.svc, 'accord', 'tickets', 'ST-9.md');
  const quoted = readFileSync(file, 'utf8').replace('title: "Export"', `title: 'Export "csv"'`);
  expect(quoted).toContain('Export "csv"');
  writeFiles(r.svc, { 'accord/tickets/ST-9.md': quoted });
  commitAll(r.svc);

  world({ here: false, tools: false });
  const refused = await run(['pr', 'ST-9', '--slice', '1'], r.svc);
  expect(refused.code, refused.out + refused.err).toBe(2);
  expect(refused.out + refused.err).toContain('the pull request title holds a double quote');
  expect(existsSync(join(r.svc, '.git', 'accord-pr-ST-9.md'))).toBe(false);

  world({ here: true, tools: false });
  const { title, body } = await toolsPr(r);
  expect(title).toBe(RESTRICTED_TITLE);
  expect(title + '\n' + body).not.toContain('Export');
}, 120_000);
