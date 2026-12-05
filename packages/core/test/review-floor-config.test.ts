// Phase 10.1.1 D-07 (Ruling: the key is `review.post_floor`, since `review.post` already says how far replies to pull request comments go): the lowest severity /accord-review-pr judges and posts.
// The schema takes `must`, `should` or `nice` and refuses anything else; the keys list says the default, and the `review` area text `accord config areas` shows names the key and its three values.
import { expect, it } from 'vitest';
import { CONFIG_AREAS, CONFIG_KEYS, loadConfig } from '../src/index.js';

const BASE = ['accord: "1.0.0"', 'profile: build', 'tracker:', '  adapter: none', 'design:', '  tokens: ""', 'roles: [ba, dev]', 'runtimes: [claude]', ''].join('\n');

/** The findings of BASE plus a `review:` value written as JSON flow, so no YAML quoting rule changes what the test means. */
const findings = (review: unknown): string[] => loadConfig('accord/config.yml', BASE + 'review: ' + JSON.stringify(review) + '\n').findings.map((f) => `${f.pointer ?? ''} ${f.reason}`);

it('risk:parsing review.post_floor takes must, should and nice and nothing else (D-07)', () => {
  for (const v of ['must', 'should', 'nice']) expect(findings({ post_floor: v }), v).toEqual([]);
  for (const v of ['all', 'Must', 2]) {
    const found = findings({ post_floor: v });
    expect(found.length, String(v)).toBeGreaterThan(0);
    expect(found.some((f) => f.startsWith('/review/post_floor')), String(v)).toBe(true);
  }
});

it('risk:regression review.post keeps its meaning beside review.post_floor (D-07)', () => {
  expect(findings({ post: 'draft', post_floor: 'must' })).toEqual([]);
  expect(findings({ post: 'send' }).some((f) => f.startsWith('/review/post'))).toBe(true);
});

it('risk:regression config-keys.json holds a review.post_floor row since 0.29.0 whose default starts "should:", and the review area text names the key and its three values (D-07)', () => {
  const rows = CONFIG_KEYS.filter((r) => r.key === 'review.post_floor');
  expect(rows).toHaveLength(1);
  expect(rows[0].since).toBe('0.29.0');
  expect(rows[0].default.startsWith('should:')).toBe(true);
  const text = CONFIG_AREAS.flatMap((a) => a.keys).find((k) => k.key === 'review')?.text ?? '';
  expect(text).toContain('review.post_floor');
  for (const v of ['must', 'should', 'nice']) expect(text).toContain(v);
});
