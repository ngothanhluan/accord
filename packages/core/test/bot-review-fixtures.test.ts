// What a bot review and its request answer, as recorded files. This repository is public, so the files are held to invented logins, texts and links, whether they come from the documentation or from a real call.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

interface Recorded {
  source: string;
  status: number;
  body: unknown;
}

const folder = fileURLToPath(new URL('./fixtures/bot-review/', import.meta.url));
const NAMES = ['comments', 'request-201', 'request-409', 'request-422-level', 'review-clean', 'review-failed', 'review-findings'];
const read = (name: string): Recorded => JSON.parse(readFileSync(`${folder}${name}.json`, 'utf8')) as Recorded;
const rows = (name: string): Record<string, unknown>[] => read(name).body as Record<string, unknown>[];

/** The two names the REST API gives Copilot, and the one invented person. */
const LOGINS = ['copilot-pull-request-reviewer[bot]', 'Copilot', 'octo-owner'];
const HOME = 'https://github.com/acme/app';
/** Every review and comment text starts with this, so a pasted real one fails here. */
const MARK = 'Invented text:';

/** Every string of a value with the name of the field that holds it. */
function strings(value: unknown, field = ''): [string, string][] {
  if (typeof value === 'string') return [[field, value]];
  if (Array.isArray(value)) return value.flatMap((v) => strings(v, field));
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, k));
  return [];
}

describe('the recorded answers of a bot review', () => {
  it('risk:security each recorded answer names its source and holds only invented logins, links and texts', () => {
    expect(readdirSync(folder).filter((f) => f.endsWith('.json')).sort()).toEqual(NAMES.map((n) => `${n}.json`));
    for (const name of NAMES) {
      const recorded = read(name);
      expect(['live', 'documentation'], name).toContain(recorded.source);
      expect(recorded.status, name).toBeGreaterThanOrEqual(200);
      for (const [field, text] of strings(recorded.body)) {
        if (field === 'login') expect(LOGINS, name).toContain(text);
        for (const link of text.match(/(?:https?:\/\/|www\.)[^\s"'<>)\]]*/gi) ?? []) expect(link === HOME || link.startsWith(`${HOME}/`), `${name}: ${link}`).toBe(true);
        expect(text, name).not.toMatch(/(^|\s)@[A-Za-z0-9]/);
      }
    }
    for (const name of ['comments', 'review-clean', 'review-failed', 'review-findings']) {
      for (const row of rows(name)) expect(String(row.body).startsWith(MARK), `${name}: ${String(row.body)}`).toBe(true);
    }
  });

  it('risk:regression a refused review looks like a clean one and differs from it in its text only', () => {
    const [failed, ...moreFailed] = rows('review-failed');
    const [clean, ...moreClean] = rows('review-clean');
    expect([moreFailed, moreClean]).toEqual([[], []]);
    expect(failed.state).toBe('COMMENTED');
    expect(failed.body).toContain('unable to review this pull request');
    expect(clean.body).not.toContain('unable to review this pull request');
    expect({ ...clean, body: failed.body }).toEqual(failed);
    expect(read('review-clean').status).toBe(read('review-failed').status);
    expect(rows('comments').filter((c) => c.pull_request_review_id === failed.id)).toEqual([]);
  });

  it('risk:regression the findings review has two root comments, and a reply is told apart by the field a root lacks', () => {
    const [findings] = rows('review-findings');
    const own = rows('comments').filter((c) => c.pull_request_review_id === findings.id);
    expect(own.filter((c) => !('in_reply_to_id' in c)).map((c) => (c.user as { type: string }).type)).toEqual(['Bot', 'Bot']);
    const roots = own.map((c) => c.id);
    for (const reply of rows('comments').filter((c) => 'in_reply_to_id' in c)) expect(roots).toContain(reply.in_reply_to_id);
  });

  it('risk:cost a refused level, as GitHub answered it, lists adaptive beside the three priced levels', () => {
    const refused = read('request-422-level');
    const body = refused.body as { failure_reason: string; message: string };
    expect([refused.source, refused.status, body.failure_reason]).toEqual(['live', 422, 'INVALID_REVIEW_EFFORT']);
    expect(body.message.match(/\b(adaptive|lite|balanced|max)\b/g)).toEqual(['adaptive', 'lite', 'balanced', 'max']);
  });
});
