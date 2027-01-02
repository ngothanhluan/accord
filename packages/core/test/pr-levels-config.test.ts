// The three keys that say what accord may post and resolve without the owner's yes: `review.post` (draft, post or auto), `review.resolve` and `review.attribution` (on or off), and the four that say how a bot
// review loop asks, how often and who answers (`review.bot_replies`, `review.bot_rounds`, `review.bot_effort_first`, `review.bot_effort_later`). The schema refuses every other value, and `postingOf` gives a
// repository that set nothing the careful side of each.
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

const loopDefaults = { botReplies: 'ask', botRounds: 5, botEffortFirst: 'balanced', botEffortLater: 'lite' };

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
  const careful = { post: 'draft', resolve: 'off', attribution: 'on', autoStart: 'start', ...loopDefaults };
  expect(postingOf(undefined)).toEqual(careful);
  expect(postingOf(config())).toEqual(careful);
  expect(postingOf(config({}))).toEqual(careful);
  expect(postingOf(config({ post: 'post' }))).toEqual({ ...careful, post: 'post' });
  expect(postingOf(config({ post: 'auto' }))).toEqual({ ...careful, post: 'auto' });
  expect(postingOf(config({ resolve: 'on' }))).toEqual({ ...careful, resolve: 'on' });
  expect(postingOf(config({ attribution: 'off' }))).toEqual({ ...careful, attribution: 'off' });
});

it('risk:consent a value the schema would refuse never reads as a permission', () => {
  expect(postingOf(config({ post: 'always', resolve: 'yes', attribution: 'no' }))).toEqual({ post: 'draft', resolve: 'off', attribution: 'on', autoStart: 'start', ...loopDefaults });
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

it('risk:regression the four keys of a bot loop read as ask, 5, balanced and lite, and each key alone changes only its own value', () => {
  const base = postingOf(config({}));
  expect(base).toMatchObject(loopDefaults);
  expect(postingOf(config({ bot_replies: 'auto' }))).toEqual({ ...base, botReplies: 'auto' });
  expect(postingOf(config({ bot_rounds: '12' }))).toEqual({ ...base, botRounds: 12 });
  expect(postingOf(config({ bot_effort_first: 'lite' }))).toEqual({ ...base, botEffortFirst: 'lite' });
  expect(postingOf(config({ bot_effort_later: 'balanced' }))).toEqual({ ...base, botEffortLater: 'balanced' });
});

it('risk:cost no level that lets a review run at max is a config value, and the cap is a number from 1 to 99', () => {
  for (const key of ['bot_effort_first', 'bot_effort_later']) {
    for (const v of ['lite', 'balanced']) expect(findings({ [key]: v }), `${key}=${v}`).toEqual([]);
    for (const v of ['max', 'adaptive', 'Lite', '', 1, true]) refused(key, v);
  }
  for (const v of [1, 5, 99, '7']) expect(findings({ bot_rounds: v }), String(v)).toEqual([]);
  for (const v of [0, 100, 'five', '', -1, 1.5, true]) refused('bot_rounds', v);
});

it('risk:regression review.bot_replies takes ask and auto only', () => {
  for (const v of ['ask', 'auto']) expect(findings({ bot_replies: v }), v).toEqual([]);
  for (const v of ['always', 'off', 'Auto', '', true]) refused('bot_replies', v);
});

it('risk:cost a loop value the schema would refuse reads as the cheapest side: one round, lite and asking', () => {
  for (const bad of ['max', 'adaptive', 'x']) {
    expect(postingOf(config({ bot_effort_first: bad, bot_effort_later: bad })), bad).toMatchObject({ botEffortFirst: 'lite', botEffortLater: 'lite' });
  }
  for (const bad of ['0', '100', '05', 'five', '']) expect(postingOf(config({ bot_rounds: bad })).botRounds, bad).toBe(1);
  expect(postingOf(config({ bot_replies: 'yes' })).botReplies).toBe('ask');
});

it('risk:cost the four keys have their rows since 0.41.0, and their texts name the average prices and how to ask for max', () => {
  const keys = ['review.bot_replies', 'review.bot_rounds', 'review.bot_effort_first', 'review.bot_effort_later'];
  for (const [key, start] of [[keys[0], 'ask:'], [keys[1], '5:'], [keys[2], 'balanced:'], [keys[3], 'lite:']]) {
    const rows = CONFIG_KEYS.filter((r) => r.key === key);
    expect(rows, key).toHaveLength(1);
    expect(rows[0].since, key).toBe('0.41.0');
    expect(rows[0].default.startsWith(start), rows[0].default).toBe(true);
  }
  const area = CONFIG_AREAS.flatMap((a) => a.keys).find((k) => k.key === 'review')?.text ?? '';
  for (const key of keys) expect(area, key).toContain(key);
  for (const word of ['average', '$0.25', '$1.50', '$10', '2026-12-31', '--effort max']) expect(area, word).toContain(word);
});
