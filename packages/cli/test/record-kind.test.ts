// 12-ac-10, D-13: `accord record round` of a ticket claimed at or after FINDING_KIND_FROM (0.30.0, mocked below as the running release) refuses, writing nothing, a Must or Should with no `kind:` line or a kind not on the list,
// names the list, and writes ` — kind: <id>` on the finding line when the kind is listed. Real git in temporary sandboxes.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { cleanup, run } from './helpers/repo.js';
import { claimedRepo, codeCommit } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.30.0' } };
});

const REVIEW = 'accord/tickets/T-1/review.md';
const reply = (repo: string, ...lines: string[]): void => writeFileSync(join(repo, 'reply.md'), lines.join('\n') + '\n');
const FINDING = ['1. Must — quality — the export overwrites the old file — src/a.ts:1', '   failing case: export twice → the first file is gone', '   rests on: ac-1'];

it('risk:parsing accord record round refuses a Must with no kind or an unlisted kind, naming the list and writing nothing, and writes the finding with its kind when listed (12-ac-10, D-13)', async () => {
  const repo = claimedRepo('0.30.0');
  try {
    codeCommit(repo, 'one');
    reply(repo, ...FINDING);
    const missing = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(missing.code, missing.out + missing.err).toBe(1);
    expect(missing.out).toContain('refused:');
    expect(missing.out).toContain('finding 1: no kind');
    expect(missing.out).toContain('quality:bypass');
    expect(missing.out).toContain('lens:<team lens name>');
    // claimed at 0.30.0, the ticket may not use the five generic ids of 0.33.1, so the list a refusal prints leaves them out (#523)
    expect(missing.out).not.toContain('quality:poison-item');
    expect(() => readFileSync(join(repo, REVIEW), 'utf8')).toThrow();

    reply(repo, ...FINDING, '   kind: quality:made-up');
    const unlisted = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(unlisted.code, unlisted.out + unlisted.err).toBe(1);
    expect(unlisted.out).toContain('kind quality:made-up is not on the list');
    expect(unlisted.out).not.toContain('quality:one-not-many');
    expect(() => readFileSync(join(repo, REVIEW), 'utf8')).toThrow();

    reply(repo, ...FINDING, '   kind: Quality Bypass');
    const unreadable = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(unreadable.code, unreadable.out + unreadable.err).toBe(1);
    expect(unreadable.out).toContain('quality:bypass');
    expect(unreadable.out).not.toContain('quality:stale-snapshot');

    reply(repo, ...FINDING, '   kind: quality:bypass');
    const written = await run(['record', 'round', 'T-1', 'reply.md'], repo);
    expect(written.code, written.out + written.err).toBe(0);
    const text = readFileSync(join(repo, REVIEW), 'utf8');
    expect(text).toContain('Must 1: the export overwrites the old file — src/a.ts:1 — open — rests on: ac-1 — kind: quality:bypass\n');
  } finally {
    cleanup(repo);
  }
}, 180_000);
