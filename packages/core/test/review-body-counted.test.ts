// The counted review carries its own body, so the thread file the CLI writes is built from the counting rule written once, in core.
import { expect, it } from 'vitest';
import { reviewRounds } from '../src/index.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const mark = (round: number): string => `<!-- accord-review: round=${round} -->`;
const review = (body: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  user: { login: 'x' },
  body,
  commit_id: A,
  submitted_at: '2026-12-01T10:00:00Z',
  state: 'COMMENTED',
  ...extra,
});

it('risk:regression the counted reviews carry their bodies in input order, an unmarked review between them left out (10.1.1 IN-03)', () => {
  const first = `First findings.\n\n${mark(1)}`;
  const third = `Third findings.\n\n${mark(2)}`;
  const result = reviewRounds([[review(first), review('A human comment with no marker.'), review(third, { commit_id: B })]]);
  expect(result.counted.map((c) => c.body)).toEqual([first, third]);
  expect(result.counted.map((c) => c.commitId)).toEqual([A, B]);
});

it('risk:regression a pending marked review between two counted ones leaves each body with its own review (10.1.1 IN-03)', () => {
  const first = `One.\n\n${mark(1)}`;
  const pending = `Never submitted.\n\n${mark(2)}`;
  const third = `Three.\n\n${mark(2)}`;
  const result = reviewRounds([[review(first), review(pending, { state: 'PENDING' }), review(third)]]);
  expect(result.counted.map((c) => c.body)).toEqual([first, third]);
  expect(result.skipped).toEqual(['review 2: PENDING']);
});
