// Phase 10.1.1 D-10 (amended), D-12 to D-14: `accord review-rounds <reviews.json> --head <ref>` reads the reviews the skill fetched with `gh api`
// and prints the round, every counted review, the closing diff's base after an ancestry check, and the marker line to post. It runs no network command.
import { expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

function identity(repo: string): void {
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
}

/** A repository with commits A then B (B's parent is A). */
function fixture(): { repo: string; a: string; b: string } {
  const repo = makeEmptyRepo();
  identity(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/a.txt': '1\n' });
  const a = commitMsg(repo, 'a');
  writeFiles(repo, { 'src/a.txt': '2\n' });
  const b = commitMsg(repo, 'b');
  return { repo, a, b };
}

const mark = (round: number, head?: string): string => `<!-- accord-review: round=${round}${head === undefined ? '' : ` head=${head}`} -->`;
const review = (o: { login?: string; body: string; commit: string; at?: string }): Record<string, unknown> => ({
  id: 1,
  user: { login: o.login ?? 'x' },
  body: o.body,
  commit_id: o.commit,
  submitted_at: o.at ?? '2026-12-01T10:00:00Z',
  state: 'COMMENTED',
});
/** The `--paginate --slurp` form: an array of pages. */
const pages = (...reviews: Record<string, unknown>[]): string => JSON.stringify([reviews]);

it('risk:regression review-rounds names round 2, the counted review and the base after one marked review (D-10, D-12)', async () => {
  const { repo, a, b } = fixture();
  try {
    writeFiles(repo, { 'reviews.json': pages(review({ body: `Findings.\n\n${mark(1, a)}`, commit: a })) });
    const out = await run(['review-rounds', 'reviews.json', '--head', b], repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    expect(out.out).toMatch(/^round: 2$/m);
    expect(out.out).toContain(`counted: round 1 by x at 2026-12-01T10:00:00Z on ${a} head ${a}\n`);
    expect(out.out).toMatch(new RegExp(`^base: ${a}$`, 'm'));
    expect(out.out.trimEnd().split('\n').pop()).toBe(`marker: ${mark(2, b)}`);
  } finally {
    cleanup(repo);
  }
});

it('risk:regression review-rounds with no reviews prints round 1, no base and the first marker (D-10, D-12)', async () => {
  const { repo, b } = fixture();
  try {
    writeFiles(repo, { 'reviews.json': '[[]]' });
    const out = await run(['review-rounds', 'reviews.json', '--head', 'HEAD'], repo);
    expect(out.code).toBe(0);
    expect(out.out).toMatch(/^round: 1$/m);
    expect(out.out).toMatch(/^base: none/m);
    expect(out.out).not.toContain('counted:');
    expect(out.out.trimEnd().split('\n').pop()).toBe(`marker: ${mark(1, b)}`);
  } finally {
    cleanup(repo);
  }
});
