// `accord review-rounds` in a shallow clone: git cannot walk past the cut, so `merge-base --is-ancestor` answers "no" for a real ancestor. An answer from a
// shallow repository is unknown, and an unknown answer counts, so a genuine review is never dropped and the round count never restarts.
import { expect, it } from 'vitest';
import { gitRun, run, writeFiles } from './helpers/repo.js';
import { shallowClone } from './helpers/shallow-clone.js';

const mark = (head: string): string => `<!-- accord-review: round=1 head=${head} -->`;
const reviews = (head: string, commit: string): string =>
  JSON.stringify([[{ id: 1, user: { login: 'x' }, body: `Findings.\n\n${mark(head)}`, commit_id: commit, submitted_at: '2026-12-01T10:00:00Z', state: 'COMMENTED' }]]);

it('risk:regression a shallow clone counts a review whose marker head is a real ancestor and says the head was not checked (WR-01)', async () => {
  const s = shallowClone();
  try {
    // the boundary: both commits are held, the link between them is cut
    expect(gitRun(s.clone, 'rev-parse', '--is-shallow-repository').trim()).toBe('true');
    expect(gitRun(s.clone, 'rev-parse', '--verify', `${s.c1}^{commit}`).trim()).toBe(s.c1);
    writeFiles(s.clone, { 'reviews.json': reviews(s.c1, s.c3) });
    const out = await run(['review-rounds', 'reviews.json', '--head', s.c3], s.clone);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    expect(out.out).not.toContain('skipped:');
    expect(out.out).toMatch(/^round: 2$/m);
    expect(out.out).toContain(`on ${s.c3} head ${s.c1} (head not checked: shallow clone)\n`);
  } finally {
    s.dispose();
  }
});

it('risk:regression the same reviews file in the full source repository counts the review with no note (WR-01)', async () => {
  const s = shallowClone();
  try {
    writeFiles(s.source, { 'reviews.json': reviews(s.c1, s.c3) });
    const out = await run(['review-rounds', 'reviews.json', '--head', s.c3], s.source);
    expect(out.code).toBe(0);
    expect(out.out).toMatch(/^round: 2$/m);
    expect(out.out).toContain(`on ${s.c3} head ${s.c1}\n`);
    expect(out.out).not.toContain('head not checked');
  } finally {
    s.dispose();
  }
});
