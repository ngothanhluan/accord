// After `accord pr wait` moves the last slice's pull request onto the default branch, it asks GitHub whether that pull request will close the ticket's issue, sends the body once more when GitHub has not
// linked the line, and says plainly when the issue will stay open (D-11, R24 to R26). `gh` is intercepted as in pr-wait.test.ts (a recorded argv array, never a spawn); `git` stays real in tmp sandboxes.
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG, laneTicket, PLAN } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, gitRun, makeLaneRepo, run } from './helpers/repo.js';

const gh = vi.hoisted(() => ({
  calls: [] as string[][],
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      gh.calls.push(args);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
beforeEach(() => {
  gh.calls.length = 0;
  gh.answer = () => '';
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const GITHUB_CONFIG = CONFIG.replace('  adapter: none', '  adapter: github-issues\n  repo: o/r');
const TRACKED = ['tracker: { github-issues: "7" }'];
const TWO_SLICES = ['', '## Slice 1: Writer', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escaping', 'tasks: 2', 'covers: @ac-2', ''].join('\n');
const THREE_SLICES = [TWO_SLICES, '## Slice 3: Docs', 'tasks: 2', 'covers: @ac-2', ''].join('\n');
const HEAD = '2026-11-25T14:00:00Z';
const AFTER = '2026-11-25T14:40:16Z';
const MERGED = { state: 'MERGED', mergedAt: AFTER };
const LINE = 'Fixes o/r#7';
const LINKED = JSON.stringify({ closingIssuesReferences: [{ number: 7, url: 'https://github.com/o/r/issues/7' }] });
const UNLINKED = JSON.stringify({ closingIssuesReferences: [] });
const BODY = `Slice 2 of 2.\n\nA person's own note.\n\n${LINE}\n`;

const lastLine = (out: string): string => out.trimEnd().split('\n').at(-1) ?? '';

function sandbox(slices: string, config = GITHUB_CONFIG, frontmatter = TRACKED): string {
  const repo = makeLaneRepo({ 'accord/config.yml': config, 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter }), 'accord/tickets/T-1/plan.md': PLAN + slices });
  dirs.push(repo);
  const base = commitAll(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
  return repo;
}

function fakeClock(): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, ms) => {
    vi.setSystemTime(Date.now() + Number(ms));
    return 'timed-out';
  });
}

interface Fake {
  number: number;
  head: string;
  base: string;
  list: string;
  views: Record<string, unknown>[];
}

/**
 * A fake `gh` for two stacked pull requests whose first merged. `closing` answers each `gh pr view <n> --json closingIssuesReferences` in turn (the last one stays; an Error is a failed call); `body` answers
 * `--json body`. `sent` holds the argv and the file content of every `pr edit --body-file`, read when the call was made.
 */
function stack(opts: { closing: (string | Error)[]; body?: string | Error; prs?: Fake[] }): { edits: string[][]; sent: { args: string[]; text: string }[]; asked: () => number[] } {
  const prs: Fake[] = opts.prs ?? [
    { number: 11, head: 't/T-1', base: 'main', list: 'OPEN', views: [MERGED] },
    { number: 12, head: 'slice/T-1/2', base: 't/T-1', list: 'OPEN', views: [{}, MERGED] },
  ];
  const edits: string[][] = [];
  const sent: { args: string[]; text: string }[] = [];
  const asked: number[] = [];
  const closing = [...opts.closing];
  gh.answer = (args) => {
    if (args[0] === 'api' && args[1] === 'user') return 'me\n';
    if (args[0] === 'api') return '';
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args[args.indexOf('--head') + 1];
      return JSON.stringify(prs.filter((p) => p.head === head).map((p) => ({ number: p.number, state: p.list, url: `https://github.com/o/r/pull/${p.number}`, baseRefName: p.base, headRefName: p.head })));
    }
    if (args[0] === 'pr' && args[1] === 'view' && args.includes('closingIssuesReferences')) {
      asked.push(Number(args[2]));
      const one = closing.length > 1 ? (closing.shift() as string | Error) : closing[0];
      return one;
    }
    if (args[0] === 'pr' && args[1] === 'view' && args[args.indexOf('--json') + 1] === 'body') {
      return opts.body instanceof Error ? opts.body : JSON.stringify({ body: opts.body ?? BODY });
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      const p = prs.find((x) => String(x.number) === args[2]) as Fake;
      const v = p.views.length > 1 ? (p.views.shift() as Record<string, unknown>) : p.views[0];
      return JSON.stringify({ number: p.number, state: 'OPEN', mergedAt: null, commits: [{ committedDate: HEAD }], baseRefName: p.base, headRefName: p.head, ...v });
    }
    if (args[0] === 'pr' && args[1] === 'edit') {
      edits.push(args);
      const file = args[args.indexOf('--body-file') + 1];
      if (args.includes('--body-file')) sent.push({ args, text: readFileSync(file, 'utf8') });
      else (prs.find((x) => String(x.number) === args[2]) as Fake).base = args[args.indexOf('--base') + 1];
      return '';
    }
    return '';
  };
  return { edits, sent, asked: () => asked };
}

it('risk:regression a linked closing reference after the last slice base move prints the closes line and sends no body (D-11)', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { edits } = stack({ closing: [LINKED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('pr-wait: slice 1 merged #11, base of #12 moved to main\n');
  expect(r.out).toContain('pr-wait: #12 closes o/r#7 on merge\n');
  expect(r.out).not.toContain('sent again');
  expect(edits.map((a) => a.join(' '))).toEqual(['pr edit 12 --base main']);
  expect(lastLine(r.out)).toBe('pr-wait: merged #12');
}, 120_000);

it('risk:regression a line GitHub links a few seconds after the base move is read as linked and no body is sent (D-11)', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { edits, asked } = stack({ closing: [UNLINKED, UNLINKED, LINKED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('pr-wait: #12 closes o/r#7 on merge\n');
  expect(r.out).not.toContain('sent again');
  expect(asked()).toEqual([12, 12, 12]);
  expect(edits.map((a) => a.join(' '))).toEqual(['pr edit 12 --base main']);
}, 120_000);

it('risk:data-loss an unlinked line is sent again once without it and once with it, the body otherwise as read, and then reads linked (D-11, R25)', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { edits, sent } = stack({ closing: [...Array<string>(5).fill(UNLINKED), LINKED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('pr-wait: #12 closes o/r#7 on merge (after its body was sent again)\n');
  expect(edits.map((a) => a.slice(0, 3).join(' '))).toEqual(['pr edit 12', 'pr edit 12', 'pr edit 12']);
  expect(edits[0].join(' ')).toBe('pr edit 12 --base main');
  expect(sent).toHaveLength(2);
  expect(sent[0].text).not.toContain(LINE);
  expect(sent[0].text).toContain("A person's own note.");
  expect(sent[1].text).toBe(BODY);
  expect(sent[1].text).toContain(LINE);
  // the call that read the body names the pull request and asks for nothing else
  expect(gh.calls.some((a) => a.join(' ').startsWith('pr view 12 --json body'))).toBe(true);
  // the two files are gone once the wait has used them
  for (const s of sent) expect(existsSync(s.args[s.args.indexOf('--body-file') + 1])).toBe(false);
  expect(lastLine(r.out)).toBe('pr-wait: merged #12');
}, 120_000);

it('risk:regression a line GitHub never links ends with the does-not-close line and no issue is closed by accord (D-11, R26)', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { edits, sent, asked } = stack({ closing: [UNLINKED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(asked()).toHaveLength(10); // five looks before the resend, five after
  expect(r.out).toContain('pr-wait: #12 does not close o/r#7; close it by hand after the merge\n');
  expect(edits).toHaveLength(3);
  expect(sent).toHaveLength(2);
  expect(gh.calls.filter((a) => a[0] === 'issue')).toEqual([]);
  expect(gh.calls.some((a) => a.includes('close'))).toBe(false);
  expect(lastLine(r.out)).toBe('pr-wait: merged #12');
}, 120_000);

it('risk:data-loss a body that no longer holds the exact line is not touched, and the does-not-close line is printed (R25)', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { edits, sent } = stack({ closing: [UNLINKED], body: 'The owner rewrote this body and dropped the closing line.\n' });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('pr-wait: #12 does not close o/r#7; close it by hand after the merge\n');
  expect(sent).toEqual([]);
  expect(edits.map((a) => a.join(' '))).toEqual(['pr edit 12 --base main']);
}, 120_000);

it('risk:regression a failing closing-reference call prints one could-not-check line and the wait ends on its usual verdict (D-11)', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { edits } = stack({ closing: [new Error('gh: HTTP 502 from the server\nsecond line')] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const lines = r.out.split('\n').filter((l) => l.includes('could not check'));
  expect(lines).toEqual(['pr-wait: could not check whether #12 closes o/r#7: gh: HTTP 502 from the server']);
  expect(edits.map((a) => a.join(' '))).toEqual(['pr edit 12 --base main']);
  expect(lastLine(r.out)).toBe('pr-wait: merged #12');
}, 120_000);

it('risk:data-loss when the second send fails the body is put back once more, and a body that cannot be put back is said to be missing its line (R25)', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { sent } = stack({ closing: [UNLINKED] });
  const base = gh.answer;
  let bodyEdits = 0;
  gh.answer = (args) => {
    if (args[1] === 'edit' && args.includes('--body-file')) {
      bodyEdits += 1;
      if (bodyEdits >= 2) return new Error('gh: HTTP 500');
    }
    return base(args);
  };
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out.split('\n').filter((l) => l.includes('could not check'))).toEqual(['pr-wait: could not check whether #12 closes o/r#7: gh: HTTP 500']);
  expect(r.out).toContain('pr-wait: the body of #12 was left without its closing line; put Fixes o/r#7 back by hand\n');
  expect(sent).toHaveLength(1);
  expect(bodyEdits).toBe(3);
}, 120_000);

it('risk:data-loss when the first send fails after GitHub applied it the body is put back, and the line says it could not check', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { sent } = stack({ closing: [UNLINKED] });
  const base = gh.answer;
  let bodyEdits = 0;
  gh.answer = (args) => {
    if (args[1] === 'edit' && args.includes('--body-file')) {
      bodyEdits += 1;
      if (bodyEdits === 1) {
        // the server took the edit, then the client call timed out
        base(args);
        return new Error('gh: timed out');
      }
    }
    return base(args);
  };
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out.split('\n').filter((l) => l.includes('could not check'))).toEqual(['pr-wait: could not check whether #12 closes o/r#7: gh: timed out']);
  expect(r.out).not.toContain('was left without its closing line');
  expect(sent).toHaveLength(2);
  expect(sent[0].text).not.toContain(LINE);
  expect(sent[1].text).toBe(BODY);
}, 120_000);

it('risk:data-loss when the first send fails and the put-back fails too the body is said to be missing its line', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  stack({ closing: [UNLINKED] });
  const base = gh.answer;
  gh.answer = (args) => (args[1] === 'edit' && args.includes('--body-file') ? new Error('gh: timed out') : base(args));
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('pr-wait: could not check whether #12 closes o/r#7: gh: timed out\n');
  expect(r.out).toContain('pr-wait: the body of #12 was left without its closing line; put Fixes o/r#7 back by hand\n');
}, 120_000);

it('risk:data-loss a body that was edited between the first read and the first send is not sent over, and the line says it was not touched', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { edits, sent } = stack({ closing: [UNLINKED] });
  const base = gh.answer;
  let reads = 0;
  gh.answer = (args) => {
    if (args[0] === 'pr' && args[1] === 'view' && args[args.indexOf('--json') + 1] === 'body') {
      reads += 1;
      return JSON.stringify({ body: reads === 1 ? BODY : BODY + '\nAdded by a person meanwhile.\n' });
    }
    return base(args);
  };
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(reads).toBe(2);
  expect(r.out.split('\n').filter((l) => l.includes('could not check'))).toEqual(['pr-wait: could not check whether #12 closes o/r#7: its body changed while it was being read, so it was not touched']);
  expect(sent).toEqual([]);
  expect(edits.map((a) => a.join(' '))).toEqual(['pr edit 12 --base main']);
}, 120_000);

it('risk:regression a failing body read prints one could-not-check line and sends nothing (D-11)', async () => {
  const repo = sandbox(TWO_SLICES);
  fakeClock();
  const { edits } = stack({ closing: [UNLINKED], body: new Error('gh: not found') });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out.split('\n').filter((l) => l.includes('could not check'))).toEqual(['pr-wait: could not check whether #12 closes o/r#7: gh: not found']);
  expect(edits).toHaveLength(1);
  expect(lastLine(r.out)).toBe('pr-wait: merged #12');
}, 120_000);

it('risk:regression with the adapter none no closing call is made at all (D-11, R24)', async () => {
  const repo = sandbox(TWO_SLICES, CONFIG, []);
  fakeClock();
  const { edits, asked } = stack({ closing: [LINKED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(asked()).toEqual([]);
  expect(r.out).not.toContain('closes');
  expect(edits.map((a) => a.join(' '))).toEqual(['pr edit 12 --base main']);
}, 120_000);

it('risk:regression a ticket without an issue line of its own is not asked about a closing reference (D-11)', async () => {
  const repo = sandbox(TWO_SLICES, GITHUB_CONFIG, []);
  fakeClock();
  const { asked } = stack({ closing: [LINKED] });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(asked()).toEqual([]);
}, 120_000);

it('risk:regression the base move of a slice that is not the last asks nothing about closing (R24)', async () => {
  const repo = sandbox(THREE_SLICES);
  fakeClock();
  const { edits, asked } = stack({
    closing: [LINKED],
    prs: [
      { number: 11, head: 't/T-1', base: 'main', list: 'OPEN', views: [MERGED] },
      { number: 12, head: 'slice/T-1/2', base: 't/T-1', list: 'OPEN', views: [{}, {}, MERGED] },
      { number: 13, head: 'slice/T-1/3', base: 'slice/T-1/2', list: 'OPEN', views: [{}, {}, {}, MERGED] },
    ],
  });
  const r = await run(['pr', 'wait', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toContain('base of #12 moved to main');
  expect(edits.some((a) => a.join(' ') === 'pr edit 12 --base main')).toBe(true);
  // the base of slice 2 moved and asked nothing; slice 3 is the last, and only its own move asks
  expect(r.out).not.toContain('pr-wait: #12 closes');
  expect(r.out).not.toContain('pr-wait: #12 does not close');
  expect([...new Set(asked())]).toEqual([13]);
}, 120_000);
