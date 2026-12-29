// `accord record verdict <id> converged` and `accord gate done` on real git: neither lets a review end converged over an open Must, for a ticket claimed at or after the cut-off.
// The owner's verdict still ends it over an open risk finding, and `accord gate done` then names that finding in a warning.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, run } from './helpers/repo.js';
import { claimedRepo, codeCommit, must, REVIEW, reviewed, SLICES } from './helpers/review-budget.js';

const CUT = '0.40.0';
const OPEN = () => must(1, 'open', 'kind: other');
const REFUSED = 'does not end with verdict: converged';
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const kept = (repo: string): string => {
  dirs.push(repo);
  return repo;
};
const text = (repo: string): string => readFileSync(join(repo, REVIEW), 'utf8');
const ok = async (argv: string[], repo: string): Promise<void> => {
  const r = await run(argv, repo);
  expect(r, `${argv.join(' ')}\n${r.out}${r.err}`).toMatchObject({ code: 0 });
};
/** The lines of `accord gate done` that are this refusal. */
const atDone = async (repo: string): Promise<string[]> => {
  const r = await run(['gate', 'done', 'T-1'], repo);
  expect(r.err, r.out + r.err).toBe('');
  return r.out.split('\n').filter((l) => l.includes(REFUSED));
};

it('risk:regression the verb refuses converged over an open Must and writes nothing, and writes it once the Must has an answer', async () => {
  const repo = kept(reviewed(CUT, [{ lines: [OPEN()] }]));
  const before = text(repo);
  const refused = await run(['record', 'verdict', 'T-1', 'converged'], repo);
  expect(refused.code, refused.out + refused.err).toBe(1);
  expect(refused.out).toContain('finding 1.1 is a Must and still open, so the cycle does not end with verdict: converged');
  expect(text(repo)).toBe(before);
  await ok(['record', 'mark', 'T-1', '1.1', 'accepted-risk', 'the file is written once', '--failing-case', 'two exports in one second'], repo);
  await ok(['record', 'verdict', 'T-1', 'converged'], repo);
  expect(text(repo)).toMatch(/\nverdict: converged\n$/);

  // the owner's sentence ends the cycle over the same open Must
  const owned = kept(reviewed(CUT, [{ lines: [OPEN()] }]));
  await ok(['record', 'verdict', 'T-1', 'accepted-by-owner', 'ship it'], owned);
}, 300_000);

it('risk:regression a hand-typed converged over an open Must is refused at Done for a ticket claimed at the cut-off, and the finding can still be answered', async () => {
  const repo = kept(reviewed(CUT, [{ lines: [OPEN()] }], { tail: '\nverdict: converged\n' }));
  const found = await atDone(repo);
  expect(found, found.join('\n')).toHaveLength(1);
  expect(found[0]).toContain('gate.review-rounds');
  expect(found[0]).toContain('or replace that verdict line by hand with verdict: accepted-by-owner');
  await ok(['record', 'mark', 'T-1', '1.1', 'deferred', '--failing-case', 'two exports in one second'], repo);
  expect(await atDone(repo)).toEqual([]);

  const old = kept(reviewed('0.39.0', [{ lines: [OPEN()] }], { tail: '\nverdict: converged\n' }));
  expect(await atDone(old)).toEqual([]);
}, 300_000);

it('risk:regression the open Must of a warn team lens does not stop the verb or Done', async () => {
  const lens = '---\npaths: [src/]\non_finding: warn\n---\n\n- Every query uses parameters.\n';
  const repo = kept(claimedRepo(CUT, { 'accord/lenses/db.md': lens }));
  codeCommit(repo, 'one');
  for (const [reply, ...flags] of [
    ['1. Must — db — a query is built from a string — src/a.ts:1\n   rests on: ac-1\n', '--lens', 'db'],
    ['No findings\n', '--lens', 'smell', '--append'],
  ]) {
    writeFileSync(join(repo, 'reply.md'), reply);
    await ok(['record', 'round', 'T-1', 'reply.md', ...flags], repo);
  }
  await ok(['record', 'mark', 'T-1', '1.1', 'judge', 'holds'], repo);
  await ok(['record', 'verdict', 'T-1', 'converged'], repo);
  expect(await atDone(repo)).toEqual([]);
}, 300_000);

/**
 * Slice 1 on the claim branch records a Must of the team lens `db`, which the judge holds, and ends `verdict: converged`; then slice 2, cut from there, goes back to review and records a round with no finding.
 * A `block` lens refuses the verb on slice 1 already, so there the verdict line is typed by hand.
 */
async function twoSlices(mode: 'warn' | 'ask' | 'block'): Promise<string> {
  const lens = `---\npaths: [src/]\non_finding: ${mode}\n---\n\n- Every query uses parameters.\n`;
  const repo = kept(claimedRepo(CUT, { 'accord/lenses/db.md': lens }, SLICES));
  const reply = async (text: string, ...flags: string[]) => {
    writeFileSync(join(repo, 'reply.md'), text);
    await ok(['record', 'round', 'T-1', 'reply.md', ...flags], repo);
  };
  codeCommit(repo, 'one');
  await reply('1. Must — db — a query is built from a string — src/a.ts:1\n   rests on: ac-1\n', '--lens', 'db');
  await reply('No findings\n', '--lens', 'smell', '--append');
  await ok(['record', 'mark', 'T-1', '1.1', 'judge', 'holds'], repo);
  if (mode === 'block') appendFileSync(join(repo, REVIEW), '\nverdict: converged\n');
  else await ok(['record', 'verdict', 'T-1', 'converged'], repo);
  commitMsg(repo, 'T-1 review of slice 1');
  const at = gitRun(repo, 'log', '-1', '--format=%H', '--', REVIEW).trim();
  gitRun(repo, 'switch', '-q', '-c', 'slice/T-1/2');
  codeCommit(repo, 'two');
  appendFileSync(join(repo, REVIEW), `\n## Return from verify ${at}\n`);
  commitMsg(repo, 'T-1 back at review');
  await reply('No findings\n');
  return repo;
}

for (const mode of ['warn', 'ask'] as const) {
  it(`risk:regression the Must of a ${mode} team lens of an earlier slice does not stop converged on a later slice`, async () => {
    const repo = await twoSlices(mode);
    await ok(['record', 'verdict', 'T-1', 'converged'], repo);
    expect(await atDone(repo)).toEqual([]);
  }, 300_000);
}

it('risk:regression the open Must of a block team lens of an earlier slice still stops converged on a later slice', async () => {
  const repo = await twoSlices('block');
  const refused = await run(['record', 'verdict', 'T-1', 'converged'], repo);
  expect(refused.code, refused.out + refused.err).toBe(1);
  expect(refused.out).toContain('finding 1.1 of cycle 1 is a Must and still open');
}, 300_000);

it('risk:regression a Must typed deferred with no ledger line is refused at Done, and the first answer the refusal names is taken as typed', async () => {
  const repo = kept(reviewed(CUT, [{ lines: [must(1, 'deferred', 'kind: other')] }], { tail: '\nverdict: converged\n' }));
  const found = await atDone(repo);
  expect(found, found.join('\n')).toHaveLength(1);
  expect(found[0]).toContain('finding 1.1 is a Must written deferred');
  expect(found[0]).toContain('one of fixed <sha> --checked <path>:<line>, deferred');
  writeFileSync(join(repo, REVIEW), text(repo).replace('— deferred —', '— open —'));
  const sha = gitRun(repo, 'log', '-1', '--format=%h', '--', 'src/a.ts').trim();
  await ok(['record', 'mark', 'T-1', '1.1', 'fixed', sha, '--checked', 'src/a.ts:1'], repo);
  expect(await atDone(repo)).toEqual([]);
}, 300_000);

it('risk:regression Done names the risk finding the owner\'s accepted verdict passes over, and its exit code is that of the ticket without the risk mark', async () => {
  const owned = async (line: string): Promise<{ code: number; findings: string[] }> => {
    const repo = kept(reviewed(CUT, [{ lines: [line] }]));
    await ok(['record', 'verdict', 'T-1', 'accepted-by-owner', 'ship it'], repo);
    const r = await run(['gate', 'done', 'T-1'], repo);
    expect(r.err, r.out + r.err).toBe('');
    return { code: r.code, findings: r.out.split('\n').filter((l) => /(error|warning)/.test(l) && l.includes('gate.')) };
  };
  const risky = await owned(must(1, 'open', 'kind: other', 'risk: data-loss'));
  const plain = await owned(OPEN());
  const named = risky.findings.filter((l) => l.includes('gate.risk-accepted'));
  expect(named, risky.findings.join('\n')).toHaveLength(1);
  expect(named[0]).toContain('warning');
  expect(named[0]).toMatch(/review\.md:\d+/);
  expect(named[0]).toContain('finding 1.1 "Must 1');
  expect(named[0]).toContain('passes over it; nothing is blocked');
  expect(risky.code).toBe(plain.code);
  expect(plain.findings.filter((l) => l.includes('gate.risk-accepted'))).toEqual([]);
  process.stdout.write(`${named[0]}\nexit with the risk finding ${risky.code}, without it ${plain.code}\n`);
}, 300_000);
