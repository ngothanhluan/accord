// The three keys that say what accord may post and resolve without the owner's yes: `review.post` (draft, post or auto), `review.resolve` and `review.attribution` (on or off).
// The schema refuses every other value, and `postingOf` gives a repository that set nothing the careful side of each.
import { expect, it } from 'vitest';
import { CONFIG_AREAS, CONFIG_KEYS, loadConfig, postingOf } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const BASE = ['accord: "1.0.0"', 'profile: build', 'tracker:', '  adapter: none', 'design:', '  tokens: ""', 'roles: [ba, dev]', 'runtimes: [claude]', ''].join('\n');

/** The findings of BASE plus a `review:` value written as JSON flow, so no YAML quoting rule changes what the test means. */
const findings = (review: unknown): string[] => loadConfig('accord/config.yml', BASE + 'review: ' + JSON.stringify(review) + '\n').findings.map((f) => `${f.pointer ?? ''} ${f.reason}`);

const refused = (key: string, value: unknown): void => {
  const found = findings({ [key]: value });
  expect(found.some((f) => f.startsWith(`/review/${key}`)), `${key}=${JSON.stringify(value)}: ${found.join(' | ')}`).toBe(true);
};

/** The config as `postingOf` sees it: only `review` matters to it. */
const config = (review?: Record<string, string>): AccordConfig => (review === undefined ? {} : { review }) as unknown as AccordConfig;

it('risk:parsing review.post takes draft, post and auto and nothing else', () => {
  for (const v of ['draft', 'post', 'auto']) expect(findings({ post: v }), v).toEqual([]);
  for (const v of ['always', 'send', 'Auto', '', 1, true]) refused('post', v);
});

it('risk:regression review.resolve and review.attribution take on and off only', () => {
  for (const key of ['resolve', 'attribution']) {
    for (const v of ['on', 'off']) expect(findings({ [key]: v }), `${key}=${v}`).toEqual([]);
    for (const v of ['yes', 'On', '', true, false]) refused(key, v);
  }
});

it('risk:consent a repository that sets nothing reads as draft, no resolving and the attribution line on', () => {
  const careful = { post: 'draft', resolve: 'off', attribution: 'on', autoStart: 'start' };
  expect(postingOf(undefined)).toEqual(careful);
  expect(postingOf(config())).toEqual(careful);
  expect(postingOf(config({}))).toEqual(careful);
  expect(postingOf(config({ post: 'post' }))).toEqual({ ...careful, post: 'post' });
  expect(postingOf(config({ post: 'auto' }))).toEqual({ ...careful, post: 'auto' });
  expect(postingOf(config({ resolve: 'on' }))).toEqual({ ...careful, resolve: 'on' });
  expect(postingOf(config({ attribution: 'off' }))).toEqual({ ...careful, attribution: 'off' });
});

it('risk:consent a value the schema would refuse never reads as a permission', () => {
  expect(postingOf(config({ post: 'always', resolve: 'yes', attribution: 'no' }))).toEqual({ post: 'draft', resolve: 'off', attribution: 'on', autoStart: 'start' });
  expect(postingOf(config({ auto_start: 'never' })).autoStart).toBe('notice');
});

it('risk:regression the two switches have their rows since 0.41.0, and the texts of review.post name its three values', () => {
  const row = (key: string) => CONFIG_KEYS.filter((r) => r.key === key);
  for (const [key, start] of [['review.resolve', 'off:'], ['review.attribution', 'on:']]) {
    expect(row(key), key).toHaveLength(1);
    expect(row(key)[0].since).toBe('0.41.0');
    expect(row(key)[0].default.startsWith(start), row(key)[0].default).toBe(true);
  }
  const post = row('review.post')[0].default;
  expect(post.startsWith('draft:'), post).toBe(true);
  expect(post).not.toContain('only level');
  const text = CONFIG_AREAS.flatMap((a) => a.keys).find((k) => k.key === 'review')?.text ?? '';
  expect(text).not.toContain('only level');
  for (const word of ['review.post', 'draft', 'at post', 'at auto', 'review.resolve', 'review.attribution']) expect(text, word).toContain(word);
});
