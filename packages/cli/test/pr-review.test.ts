// `accord pr review`: it reads what stands on the pull request, then its head, asks core's reviewRule and posts or holds. `gh` is intercepted (a recorded argv array, never a spawn), so nothing reaches GitHub; `git` stays
// real in temporary sandboxes. The command changes nothing in the repository, so the sandboxes are shared by level.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { fakeFeedbackGh, feedbackAnswers, HEAD } from './helpers/gh-feedback.js';
import type { FeedbackReviewSpec, FeedbackSpec } from './helpers/gh-feedback.js';
import { COLLEAGUE, ghFailed, githubRepo, localOriginOf, VIEWER } from './helpers/gh-inbox.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';

const gh = vi.hoisted(() => ({
  answer: (() => '') as (args: string[]) => string | Error,
}));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFileSync: (file: string, args: string[], opts: unknown) => {
      if (file !== 'gh') return (actual.execFileSync as unknown as (...a: unknown[]) => unknown)(file, args, opts);
      const out = gh.answer(args);
      if (out instanceof Error) throw out;
      return out;
    },
  };
});

const dirs: string[] = [];
beforeEach(() => {
  gh.answer = () => '';
});
afterAll(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

type Level = 'draft' | 'post';
const repos = new Map<Level, string>();

/** The repository of the fake GitHub with `review.post` at `level` and a declared repository `lib` on its default branch. */
function repoAt(level: Level): string {
  let repo = repos.get(level);
  if (repo === undefined) {
    repo = githubRepo(dirs);
    writeFiles(repo, { 'accord/config.yml': CONFIG + `  post: ${level}\nrepos:\n  lib:\n    remote: https://github.com/Acme/Lib.git\n` });
    commitMsg(repo, 'set review.post');
    gitRun(repo, 'push', '-q', 'origin', 'main');
    // origin has to read as its GitHub address, as the link check takes it; nothing of this command fetches or pushes
    gitRun(repo, 'config', '--remove-section', `url.${localOriginOf(repo)}`);
    repos.set(level, repo);
  }
  return repo;
}

interface Script {
  /** The head GitHub names right before the send; the judged one when left out. */
  head?: string;
  /** What the send answers; left out, GitHub takes the review. */
  post?: () => string | Error;
  /** Which reads fail. */
  fail?: ('threads' | 'reviews')[];
}

interface Fake {
  calls: string[][];
  /** The reviews sent, each as its argument array and the text of its body file. */
  posts: { args: string[]; body: string }[];
}

const isHead = (args: string[]): boolean => args.includes('.head.sha');

function answering(spec: FeedbackSpec = {}, script: Script = {}): Fake {
  const replies: Parameters<typeof fakeFeedbackGh>[0] = feedbackAnswers({ ...spec, pull: { number: 15, author: 'dana', branch: 'topic', ...spec.pull } });
  for (const what of script.fail ?? []) replies[what] = ghFailed('HTTP 502: Bad Gateway\n');
  const posts: Fake['posts'] = [];
  const fake = fakeFeedbackGh(replies, (write) => {
    posts.push({ args: write.args, body: readFileSync((write.args.find((a) => a.startsWith('body=@')) as string).slice('body=@'.length), 'utf8') });
    return script.post === undefined ? '777\n' : script.post();
  });
  const calls: string[][] = [];
  gh.answer = (args) => {
    calls.push(args);
    return isHead(args) ? (script.head ?? HEAD) + '\n' : fake.answer(args);
  };
  return { calls, posts };
}

const REVIEWS = 'repos/acme/app/pulls/15/reviews';
const LINK = 'https://github.com/acme/app/pull/15';
const MOVED = 'c'.repeat(40);

const marker = (round = 1): string => `<!-- accord-review: round=${round} head=${HEAD} -->`;
const finding = (n: number, ...more: string[]): string => [`### Finding ${n}`, 'Should, lens failure-paths, `src/a.ts:4`', ...more, 'The list is read past its end.', ''].join('\n');
const bodyOf = (...blocks: string[]): string => [marker(), '', ...blocks].join('\n');
const holds = (n: number): string => `item ${n}: code — holds — the line is there\nevidence: src/a.ts:4`;
const TWO = bodyOf(finding(1), finding(2));
const BOTH = [holds(1), holds(2)].join('\n');

function file(name: string, text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'accord-review-'));
  dirs.push(folder);
  const path = join(folder, name).replace(/\\/g, '/');
  writeFileSync(path, text);
  return path;
}

interface Call {
  level?: Level;
  pr?: string;
  head?: string;
  body?: string;
  verdicts?: string;
  more?: string[];
}

const review = ({ level = 'post', pr = '15', head = HEAD, body = TWO, verdicts = BOTH, more = [] }: Call = {}) =>
  run(['pr', 'review', pr, '--head', head, '--body', file('body.md', body), '--verdicts', file('verdicts.md', verdicts), ...more], repoAt(level));

const first = (out: string): string => out.split('\n')[0];

it('risk:regression at post, confirmed findings on an unmoved head of this repository are one review on the judged commit', async () => {
  const fake = answering();

  const r = await review();

  expect([r.code, r.err, r.out]).toEqual([0, '', `posted: ${LINK}#pullrequestreview-777\n`]);
  expect(fake.posts).toHaveLength(1);
  const [{ args, body }] = fake.posts;
  expect(args.slice(0, 8)).toEqual(['api', REVIEWS, '--method', 'POST', '-f', `commit_id=${HEAD}`, '-f', 'event=COMMENT']);
  expect([args[8], args.slice(10)]).toEqual(['-F', ['--jq', '.id']]);
  expect(args[9]).toMatch(/^body=@.*[/\\]\.git[/\\]accord-reply-\d+\.md$/);
  expect(body).toBe(TWO.trimEnd() + '\n\nDrafted by accord\n');
  // the head is the last thing read before the send
  expect(fake.calls.slice(-2).map((a) => a.includes('--method') ? 'post' : isHead(a) ? 'head' : a[1])).toEqual(['head', 'post']);
}, 300_000);

it('risk:regression a declared repository is one of the team, so a review of it goes out by itself', async () => {
  const fake = answering({ pull: { from: 'acme/lib' } });

  const r = await review({ pr: 'https://github.com/acme/lib/pull/15' });

  expect([r.code, r.out]).toEqual([0, 'posted: https://github.com/acme/lib/pull/15#pullrequestreview-777\n']);
  expect(fake.posts[0].args[1]).toBe('repos/acme/lib/pulls/15/reviews');
}, 300_000);

const WAITS = 'not confirmed by the judge, or not new on the pull request, so the review waits for the owner\'s yes';
const DUP_RAISED = [holds(1), holds(2), 'item 2: dup — already raised https://github.com/acme/app/pull/15#discussion_r9 — same line'].join('\n');
const THREAD: FeedbackSpec = { inline: [{ id: 9, by: COLLEAGUE, body: 'something else' }] };
const ROUND_3 = "from the third round on the owner decides, so the review waits for the owner's yes";
const earlier = (id: number): FeedbackReviewSpec => ({ id, by: COLLEAGUE, body: `<!-- accord-review: round=1 head=${String(id).repeat(40)} -->\nEarlier.` });

interface Row {
  name: string;
  call?: Call;
  spec?: FeedbackSpec;
  script?: Script;
  why: string;
}

const STRAY = (line: number): string => `line ${line} of the body stands outside every ### Finding section and is no line of a closing round's list, so no judge saw it and the review waits for the owner's yes`;
const NOTE = 'Also: the cache is never cleared.';

const HELD: Row[] = [
  { name: 'text stands before the first finding', call: { body: bodyOf(NOTE, '', finding(1), finding(2)) }, why: STRAY(3) },
  { name: 'text stands under a heading of its own', call: { body: bodyOf(finding(1), finding(2), '## Notes', NOTE) }, why: STRAY(11) },
  { name: 'a first round lists earlier findings', call: { body: bodyOf('ADDRESSED src/a.ts:4', '', finding(1), finding(2)) }, why: STRAY(3) },
  { name: 'the level is draft', call: { level: 'draft' }, why: "review.post is draft, so a review waits for the owner's yes" },
  { name: 'the repository is neither this one nor declared', call: { pr: 'https://github.com/other/thing/pull/15' }, why: "the pull request is in another repository, so the review waits for the owner's yes" },
  { name: 'a finding is unclear', call: { verdicts: [holds(1), 'item 2: bug — unclear — no test'].join('\n') }, why: `finding 2 is ${WAITS}` },
  { name: 'a finding has no verdict', call: { verdicts: holds(1) }, why: `finding 2 is ${WAITS}` },
  { name: 'a finding needs a manual check', call: { body: bodyOf(finding(1), finding(2, 'needs a manual check')) }, why: `finding 2 is ${WAITS}` },
  { name: 'a finding is raised already', spec: THREAD, call: { verdicts: [DUP_RAISED, 'item 1: dup — new — x'].join('\n') }, why: `finding 2 is ${WAITS}` },
  { name: 'a finding was not compared with the feedback there is', spec: THREAD, why: `findings 1, 2 are ${WAITS}` },
  { name: 'the feedback could not be read', script: { fail: ['threads'] }, why: `findings 1, 2 are ${WAITS}` },
  { name: 'the body names no finding', call: { body: bodyOf('Looks fine.') }, why: "the review names no finding, so it waits for the owner's yes" },
  { name: 'the marker says round 3', call: { body: TWO.replace('round=1', 'round=3') }, why: ROUND_3 },
  { name: 'two marked reviews stand although the marker says round 1', spec: { reviews: [earlier(1), earlier(2)] }, call: { verdicts: [BOTH, 'item 1: dup — new — x', 'item 2: dup — new — x'].join('\n') }, why: ROUND_3 },
];

it.each(HELD)('risk:consent the review is held when $name', async ({ call = {}, spec, script, why }) => {
  const fake = answering(call.pr?.includes('other/thing') === true ? { pull: { from: 'other/thing' } } : spec, script);

  const r = await review(call);

  expect([r.code, r.err, first(r.out)]).toEqual([0, '', `held: ${why}`]);
  expect(r.out.split('\n')[1]).toMatch(/^after the yes: accord pr review \S+ --head b{40} --body .+ --verdicts .+ --owner-yes /);
  expect(fake.posts).toEqual([]);
}, 300_000);

it('risk:regression the list of a closing round goes out without a yes beside the new findings', async () => {
  const fake = answering({ reviews: [earlier(1)] });
  const body = bodyOf('ADDRESSED src/a.ts:4', 'NOT ADDRESSED src/b.ts:9 — the list is still read past its end', '', finding(1)).replace('round=1', 'round=2');

  const r = await review({ body, verdicts: [holds(1), 'item 1: dup — new — x'].join('\n') });

  expect([r.code, r.out]).toEqual([0, `posted: ${LINK}#pullrequestreview-777\n`]);
  expect(fake.posts).toHaveLength(1);
}, 300_000);

it("risk:consent with the owner's yes a body with text outside its findings goes out as they saw it", async () => {
  const fake = answering();
  const body = bodyOf(NOTE, '', finding(1), finding(2));

  const r = await review({ body, more: ['--owner-yes'] });

  expect([r.code, r.out]).toEqual([0, `posted: ${LINK}#pullrequestreview-777\n`]);
  expect(fake.posts.map((p) => p.body)).toEqual([body.trimEnd() + '\n']);
}, 300_000);

it("risk:consent with the owner's yes the review goes out as they saw it, without the attribution line", async () => {
  const fake = answering();

  const r = await review({ level: 'draft', more: ['--owner-yes'] });

  expect([r.code, r.out]).toEqual([0, `posted: ${LINK}#pullrequestreview-777\n`]);
  expect(fake.posts.map((p) => p.body)).toEqual([TWO.trimEnd() + '\n']);
}, 300_000);

it('risk:consent with the yes a finding that is not confirmed goes out only when the owner named its number', async () => {
  const call: Call = { verdicts: holds(1), more: ['--owner-yes'] };
  const fake = answering();

  const unnamed = await review(call);
  expect([unnamed.code, first(unnamed.out)]).toEqual([0, 'held: not confirmed by the judge, or not new on the pull request: name finding 2 to post it']);
  expect(fake.posts).toEqual([]);

  const named = await review({ ...call, more: ['--owner-yes', '--with', '2'] });
  expect([named.code, named.out]).toEqual([0, `posted: ${LINK}#pullrequestreview-777\n`]);
  expect(fake.posts).toHaveLength(1);
}, 300_000);

describe('a pull request that moved after the judging', () => {
  const moved = `held: the pull request moved to ${MOVED}, reviewed at ${HEAD}`;
  const LABELLED = bodyOf(finding(1, `reviewed at ${HEAD}`), finding(2, `reviewed at ${HEAD}`));

  it.each(['draft', 'post'] as const)('risk:consent is held without a yes at %s, labelled or not', async (level) => {
    const fake = answering({ pull: { head: MOVED } }, { head: MOVED });

    for (const body of [TWO, LABELLED]) expect(first((await review({ level, body })).out)).toBe(moved);
    expect(fake.posts).toEqual([]);
  }, 300_000);

  it('risk:consent goes out with the yes on the judged commit when every finding says where it was reviewed', async () => {
    const fake = answering({ pull: { head: MOVED } }, { head: MOVED });

    const r = await review({ body: LABELLED, more: ['--owner-yes'] });

    expect([r.code, r.out]).toEqual([0, `posted: ${LINK}#pullrequestreview-777\n`]);
    expect(fake.posts[0].args).toContain(`commit_id=${HEAD}`);
  }, 300_000);

  it('risk:consent is held with the yes when one finding lacks the label', async () => {
    const fake = answering({ pull: { head: MOVED } }, { head: MOVED });

    const r = await review({ body: bodyOf(finding(1, `reviewed at ${HEAD}`), finding(2)), more: ['--owner-yes'] });

    expect([r.code, first(r.out)]).toEqual([0, moved]);
    expect(fake.posts).toEqual([]);
  }, 300_000);
});

it('risk:consent a finding the judge refuted is never posted, yes or not', async () => {
  const fake = answering();
  const verdicts = [holds(1), 'item 2: code — does not hold — the caller checks it'].join('\n');

  for (const more of [[], ['--owner-yes', '--with', '2']]) {
    const r = await review({ verdicts, more });
    expect([r.code, r.out]).toEqual([1, 'refused: the judge says finding 2 does not hold, so the review is never posted with it\n']);
  }
  expect(fake.posts).toEqual([]);
}, 300_000);

it('risk:regression a body of another form is refused before GitHub is asked', async () => {
  const fake = answering();
  const cases: [string, string][] = [
    [finding(1), 'the body does not start with the marker: line that accord review-rounds printed'],
    [bodyOf(finding(1), finding(1)), 'finding 1 stands twice in the body'],
    [bodyOf(finding(1), 'x'.repeat(60_001)), 'the body holds more than 60000 characters'],
  ];

  for (const [body, why] of cases) {
    const r = await review({ body });
    expect([r.code, r.out]).toEqual([1, `refused: ${why}\n`]);
  }
  expect(fake.calls).toEqual([]);
}, 300_000);

it('risk:security what is no call of this command is a usage error and asks GitHub nothing', async () => {
  const fake = answering();
  const body = file('body.md', TWO);
  const verdicts = file('verdicts.md', BOTH);
  const files = ['--body', body, '--verdicts', verdicts];
  const cases: string[][] = [
    ['topic', '--head', HEAD, ...files],
    ['15', '--head', HEAD.slice(0, 12), ...files],
    ['15', '--head', HEAD, '--body', join(tmpdir(), 'nothing-here.md'), '--verdicts', verdicts],
    ['15', '--head', HEAD, '--body', body, '--verdicts', join(tmpdir(), 'nothing-here.md')],
    ['15', '--head', HEAD, ...files, '--with', '2'],
    ['15', '--head', HEAD, ...files, '--owner-yes', '--with', 'two'],
  ];

  for (const args of cases) {
    const r = await run(['pr', 'review', ...args], repoAt('post'));
    expect([r.code, r.out], args.join(' ')).toEqual([2, '']);
  }
  expect(fake.calls).toEqual([]);
}, 300_000);

it('risk:data-loss a review with this marker by this account stands already, and nothing is sent', async () => {
  const fake = answering({ reviews: [{ id: 42, by: VIEWER, body: TWO + '\n\nDrafted by accord' }] });

  const r = await review({ more: ['--owner-yes'] });

  expect([r.code, r.out]).toEqual([0, `already posted: ${LINK}#pullrequestreview-42\n`]);
  expect(fake.posts).toEqual([]);
}, 300_000);

it("risk:regression somebody else's review with this marker does not count as posted", async () => {
  const fake = answering({ reviews: [{ id: 42, by: COLLEAGUE, body: marker() + '\nMine.' }] });

  const r = await review({ verdicts: [BOTH, 'item 1: dup — new — x', 'item 2: dup — new — x'].join('\n') });

  expect([r.code, r.out]).toEqual([0, `posted: ${LINK}#pullrequestreview-777\n`]);
  expect(fake.posts).toHaveLength(1);
}, 300_000);

it('risk:data-loss a review that cannot be checked or sent ends in unavailable', async () => {
  const unread = answering({}, { fail: ['threads', 'reviews'] });
  const one = await review({ more: ['--owner-yes'] });
  expect([one.code, one.out]).toEqual([2, 'unavailable: HTTP 502: Bad Gateway\n']);
  expect(unread.posts).toEqual([]);

  answering({}, { post: () => ghFailed('HTTP 422: Unprocessable Entity\n') });
  const two = await review();
  expect([two.code, two.out]).toEqual([2, 'unavailable: HTTP 422: Unprocessable Entity\n']);
}, 300_000);

it('risk:regression accord review-rounds reads a posted body back whole', async () => {
  const fake = answering();
  const text = bodyOf('- ADDRESSED: the earlier one', finding(1, `reviewed at ${HEAD}`), finding(2, 'needs a manual check'));
  expect((await review({ body: text, more: ['--owner-yes', '--with', '2'] })).code).toBe(0);

  const repo = repoAt('post');
  const head = gitRun(repo, 'rev-parse', 'HEAD').trim();
  const posted = fake.posts[0].body.replace(HEAD, head);
  const reviews = file('reviews.json', JSON.stringify([[{ id: 1, user: { login: 'me' }, body: posted, commit_id: head, submitted_at: '2026-12-20T10:00:00Z', state: 'COMMENTED' }]]));
  const r = await run(['review-rounds', reviews, '--head', head, '--out', 'threads.md'], repo);

  expect([r.code, first(r.out)]).toEqual([0, 'round: 2']);
  const threads = readFileSync(join(repo, '.accord-reports', '_diff', 'threads.md'), 'utf8');
  for (const line of posted.split('\n').filter((l) => l !== '' && !l.startsWith('<!--'))) expect(threads).toContain('> ' + line);
}, 300_000);
