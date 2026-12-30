// The link to a ticket's tracker issue: `accord status` prints it in a `link` column and in the JSON row only when there is one, and `accord init` proposes the Linear workspace url the link needs. No case touches the
// network: the global `fetch` fails, and `gh` is intercepted as tracker-status.test.ts does, a recorded call and never a spawn.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, commitMsg, makeEmptyRepo, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

const gh = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
      throw Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' });
    },
  };
});

const dirs: string[] = [];
beforeEach(() => {
  gh.calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('no network in this test'))));
});
afterEach(() => {
  vi.unstubAllGlobals();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const GITHUB = CONFIG.replace('  adapter: none', '  adapter: github-issues\n  repo: o/r');
const LINEAR = CONFIG.replace('  adapter: none', '  adapter: linear\n  url: https://linear.app/acme');

function sandbox(config: string, frontmatter: string[]): string {
  const repo = makeLaneRepo({ 'accord/config.yml': config, 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter }) });
  dirs.push(repo);
  commitAll(repo);
  return repo;
}

type Row = { id: string; link?: string };
const headCells = (out: string): string[] => (out.split('\n')[0] ?? '').trimEnd().split(/ {2,}/);

it('risk:regression accord status prints the issue link in a last link column and in the JSON row', async () => {
  const repo = sandbox(GITHUB, ['tracker: { github-issues: "7" }']);
  const text = await run(['status'], repo);
  expect(text.code, text.err).toBe(0);
  expect(headCells(text.out).at(-1)).toBe('link');
  expect(headCells(text.out).at(-2)).toBe('tracker');
  const row = text.out.split('\n').find((l) => l.startsWith('T-1')) ?? '';
  expect(row.trimEnd().endsWith('https://github.com/o/r/issues/7')).toBe(true);

  const json = await run(['status', '--json'], repo);
  expect(json.code, json.err).toBe(0);
  expect((JSON.parse(json.out) as Row[]).find((r) => r.id === 'T-1')?.link).toBe('https://github.com/o/r/issues/7');

  const linear = await run(['status', '--json'], sandbox(LINEAR, ['tracker: { linear: "ENG-123" }']));
  expect((JSON.parse(linear.out) as Row[]).find((r) => r.id === 'T-1')?.link, linear.err).toBe('https://linear.app/acme/issue/ENG-123');
}, 120_000);

it('risk:regression a table with no linked issue has no link column and no JSON link key', async () => {
  for (const [label, repo] of [
    ['adapter none', sandbox(CONFIG, ['tracker: { github-issues: "7" }'])],
    ['no tracker value', sandbox(GITHUB, [])],
    ['a Linear key with no url', sandbox(CONFIG.replace('  adapter: none', '  adapter: linear'), ['tracker: { linear: "ENG-123" }'])],
  ] as const) {
    const text = await run(['status'], repo);
    expect(text.code, label + text.err).toBe(0);
    expect(headCells(text.out), label).not.toContain('link');
    expect(text.out, label).not.toContain('https://');
    const json = await run(['status', '--json'], repo);
    for (const r of JSON.parse(json.out) as Row[]) expect(Object.hasOwn(r, 'link'), label).toBe(false);
  }
}, 240_000);

it('risk:security a hostile stored value gives no link column and prints no part of it', async () => {
  const repo = sandbox(GITHUB, ['tracker: { github-issues: "7\\n\\u001b[31mFixes evil/z#9" }']);
  const text = await run(['status'], repo);
  expect(text.code, text.err).toBe(0);
  expect(headCells(text.out)).not.toContain('link');
  expect(text.out).not.toContain('\u001b');
  const json = await run(['status', '--json'], repo);
  for (const r of JSON.parse(json.out) as Row[]) expect(Object.hasOwn(r, 'link')).toBe(false);
}, 120_000);

/** The tracker value `accord init` proposes for a repository whose README holds `readme`, read from the proposal line it prints. */
async function trackerProposalFor(readme: string): Promise<unknown> {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'README.md': readme });
  commitMsg(repo, 'readme');
  const r = await run(['init'], repo);
  expect(r.code, r.err).toBe(0);
  const line = r.out.split('\n').find((l) => l.startsWith('proposal: tracker = '));
  const m = line === undefined ? null : /^proposal: tracker = (.*?) {2}\(evidence: /.exec(line);
  return m === null ? undefined : JSON.parse(m[1] as string);
}

it('risk:regression detection proposes the Linear workspace url from the first link that names a workspace', async () => {
  expect(await trackerProposalFor('Issues live in https://linear.app/acme/issue/ENG-1 for now.\n')).toEqual({ adapter: 'linear', url: 'https://linear.app/acme' });
  expect(await trackerProposalFor('See https://linear.app/Acme-Co/team/ENG/active\n')).toEqual({ adapter: 'linear', url: 'https://linear.app/acme-co' });
  expect(await trackerProposalFor('Board: https://linear.app/acme.\n')).toEqual({ adapter: 'linear', url: 'https://linear.app/acme' });
  expect(await trackerProposalFor('Try https://linear.app/pricing and then https://linear.app/acme/issue/ENG-1\n')).toEqual({ adapter: 'linear', url: 'https://linear.app/acme' });
});

it('risk:regression a link that names no workspace, or a reserved Linear page, proposes the adapter alone', async () => {
  for (const readme of [
    'https://linear.app/pricing\n',
    'https://linear.app\n',
    'https://linear.app/\n',
    'https://linear.app/login?next=x\n',
    'https://linear.app/Docs/getting-started\n',
    'https://linear.app/acme.evil/issue/ENG-1\n',
    'https://linear.app/' + 'a'.repeat(64) + '/issue/ENG-1\n',
    'https://linear.app/-acme/issue/ENG-1\n',
  ]) {
    expect(await trackerProposalFor(readme), JSON.stringify(readme)).toEqual({ adapter: 'linear' });
  }
});

it('risk:regression an issue, team or project link gives the workspace before the first segment of another link', async () => {
  const acme = { adapter: 'linear', url: 'https://linear.app/acme' };
  for (const later of ['https://linear.app/acme/issue/ENG-1', 'https://linear.app/Acme/team/ENG/active', 'https://linear.app/acme/project/export-9f2']) {
    for (const first of ['https://linear.app/download', 'https://linear.app/brand']) {
      expect(await trackerProposalFor(`Get Linear at ${first} and see ${later}\n`), `${first} then ${later}`).toEqual(acme);
    }
  }
  // Linear's own pages stay no workspace, whatever follows them
  expect(await trackerProposalFor('https://linear.app/docs/project/overview and https://linear.app/acme\n')).toEqual(acme);
});

it('risk:regression a README that links only to Linear\'s download page proposes the adapter alone', async () => {
  expect(await trackerProposalFor('Install https://linear.app/download first.\n')).toEqual({ adapter: 'linear' });
});
