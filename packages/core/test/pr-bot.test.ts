// What a bot's reviews say about one round of a review loop. Every recorded answer of fixtures/bot-review has a case here: a refusal of the review looks like a clean review, so the table asks for each answer whether
// it is findings, nothing, a refusal, not there yet, or no answer at all.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { botVerdict, UNABLE } from '../src/index.js';

type Row = Record<string, unknown>;

const fixture = (name: string): unknown => (JSON.parse(readFileSync(new URL(`./fixtures/bot-review/${name}.json`, import.meta.url), 'utf8')) as { body: unknown }).body;
const rows = (name: string): Row[] => fixture(name) as Row[];

/** The head every recorded review and comment names. */
const HEAD = '0123456789abcdef0123456789abcdef01234567';
const ROUND = { head: HEAD, after: 9000000000 };
const comments = rows('comments');
const [findings] = rows('review-findings');
const [clean] = rows('review-clean');
const [failed] = rows('review-failed');

const judged = (reviews: unknown, more: Row[] = comments, bot = 'copilot', round = ROUND) => botVerdict({ reviews, comments: more }, round, bot);
const quiet = (row: Row): Row => ({ ...row, body: '' });
const without = (row: Row, field: string): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== field));

describe('the verdict on a round of a bot review', () => {
  it('risk:regression the findings review is items: its two comments, and its summary text as one more', () => {
    expect(judged([findings])).toEqual({
      kind: 'items',
      review: 9000000101,
      used: 'balanced',
      items: [
        { review: 9000000101 },
        { review: 9000000101, comment: 8000000001, path: 'src/average.js', line: 3 },
        { review: 9000000101, comment: 8000000002, path: 'src/find-user.js', line: 2 },
      ],
    });
    // without a summary text the two comments are all there is; the owner's reply belongs to another review
    expect((judged([quiet(findings)]) as { items: unknown[] }).items).toHaveLength(2);
  });

  it('risk:honesty a review with no comment and no summary text is clean, and one with text and no thread is items', () => {
    expect(judged([quiet(clean)])).toEqual({ kind: 'clean', review: 9000000201, used: 'balanced' });
    // the recorded clean review carries a summary, as a real one does: a judge reads it
    expect(judged([clean])).toEqual({ kind: 'items', review: 9000000201, used: 'balanced', items: [{ review: 9000000201 }] });
    expect(judged([{ ...clean, body: ' \n\t ' }]).kind).toBe('clean');
  });

  it('risk:honesty a review that says it could not review is failed', () => {
    expect(UNABLE.test(String(failed.body))).toBe(true);
    expect(judged([failed])).toEqual({ kind: 'failed', review: 9000000201, used: 'balanced' });
    expect(judged([{ ...failed, body: 'Invented text: Copilot encountered an error and was Unable to review this pull request.' }]).kind).toBe('failed');
  });

  it("risk:honesty the words wasn't able to review any files inside a normal review are no failure", () => {
    const inside = { ...clean, body: "Invented text: Approval recommended. Copilot wasn't able to review any files of one folder." };
    expect(judged([inside]).kind).toBe('items');
    // a review that has comments did review, whatever its summary quotes
    expect(judged([{ ...findings, body: 'Invented text: the new code handles being unable to review this pull request.' }]).kind).toBe('items');
  });

  it('risk:honesty a review of the commit before does not count, also one that arrives late for it', () => {
    const before = { ...findings, commit_id: 'f'.repeat(40) };
    expect(judged([before])).toEqual({ kind: 'pending' });
    // late: a newer id than every review at the start of the round, and still the old commit
    expect(judged([{ ...before, id: 9000000999 }])).toEqual({ kind: 'pending' });
    // and one the round already saw when it opened, on the right commit
    expect(judged([findings], comments, 'copilot', { head: HEAD, after: 9000000101 })).toEqual({ kind: 'pending' });
    expect(judged([])).toEqual({ kind: 'pending' });
  });

  it('risk:security the three spellings of Copilot count, and a person of the same name does not', () => {
    for (const login of ['copilot-pull-request-reviewer[bot]', 'Copilot', 'copilot-pull-request-reviewer']) {
      expect(judged([{ ...findings, user: { login, type: 'Bot' } }], comments, 'Copilot').kind, login).toBe('items');
    }
    for (const login of ['copilot', 'Copilot']) expect(judged([{ ...findings, user: { login, type: 'User' } }]), login).toEqual({ kind: 'pending' });
    expect(judged([{ ...findings, user: null }])).toEqual({ kind: 'pending' });
  });

  it('risk:regression another bot is judged in the same way, and only the named one counts', () => {
    const other = { ...findings, user: { login: 'coderabbitai[bot]', type: 'Bot' } };
    expect(judged([other], comments, 'coderabbitai').kind).toBe('items');
    expect(judged([other])).toEqual({ kind: 'pending' });
    expect(judged([findings], comments, 'coderabbitai')).toEqual({ kind: 'pending' });
  });

  it('risk:regression of two reviews of one head the newer decides, and the items of both are listed by path and line', () => {
    const second = { ...clean, id: 9000000202 };
    const more: Row[] = [...comments, { ...comments[0], id: 8000000009, pull_request_review_id: 9000000202, path: 'src/a.js', line: null, original_line: 9 }];
    expect(judged([second, findings], more)).toEqual({
      kind: 'items',
      review: 9000000202,
      used: 'balanced',
      items: [
        { review: 9000000101 },
        { review: 9000000202 },
        { review: 9000000202, comment: 8000000009, path: 'src/a.js', line: 9 },
        { review: 9000000101, comment: 8000000001, path: 'src/average.js', line: 3 },
        { review: 9000000101, comment: 8000000002, path: 'src/find-user.js', line: 2 },
      ],
    });
    // a newer review that holds nothing does not make the older findings clean
    expect(judged([findings, quiet(clean)]).kind).toBe('items');
    // a newer refusal decides, and an older one is no item of a newer review
    expect(judged([findings, failed]).kind).toBe('failed');
    expect(judged([{ ...failed, id: 9000000050 }, quiet(clean)], [], 'copilot', { head: HEAD, after: 0 }).kind).toBe('clean');
  });

  it('risk:honesty a review that holds only replies to older threads and no text is not the review of the round', () => {
    const chatter = { ...quiet(clean), id: 9000000301 };
    const reply: Row = { ...comments[2], user: { login: 'Copilot', type: 'Bot' } };
    expect(judged([chatter], [reply])).toEqual({ kind: 'pending' });
    expect(judged([chatter, findings], [...comments.slice(0, 2), reply]).kind).toBe('items');
  });

  it('risk:regression a round whose findings are all declined before is items and never clean', () => {
    expect(judged([quiet(findings)]).kind).toBe('items');
  });

  it('risk:cost a review that reports no level, or no level word, has none', () => {
    expect(judged([without(findings, 'copilot_code_review_effort')])).not.toHaveProperty('used');
    for (const said of [null, 7, 'Ask me at level: max\n']) expect(judged([{ ...findings, copilot_code_review_effort: said }]), String(said)).not.toHaveProperty('used');
    expect(judged([{ ...findings, copilot_code_review_effort: 'Lite' }])).toMatchObject({ used: 'lite' });
  });

  it('risk:honesty an answer of another shape is no answer: the recorded request answers, an error body, a half row', () => {
    const shapes: unknown[] = [fixture('request-201'), fixture('request-409'), fixture('request-422-level'), [fixture('request-422-level')], { message: 'Not Found' }, null, ['a line'], [{ ...findings, id: 'x' }], [{ ...findings, body: null }]];
    for (const shape of shapes) {
      expect(() => judged(shape), JSON.stringify(shape).slice(0, 80)).toThrow('gh printed an unexpected answer');
    }
    for (const row of [{ ...comments[0], pull_request_review_id: 'x' }, { ...comments[0], path: 7 }]) {
      expect(() => judged([findings], [row])).toThrow('gh printed an unexpected answer');
    }
    expect(() => judged([findings], [without(comments[0], 'pull_request_review_id')])).toThrow('gh printed an unexpected answer');
  });

  it('risk:honesty dropping one field of a refused review, or of a comment beside it, never turns it into a clean one', () => {
    const cases: [string, () => string][] = [
      ...Object.keys(failed).map((field): [string, () => string] => [`review without ${field}`, () => judged([without(failed, field)]).kind]),
      ...Object.keys(failed.user as Row).map((field): [string, () => string] => [`review without user.${field}`, () => judged([{ ...failed, user: without(failed.user as Row, field) }]).kind]),
      ...Object.keys(comments[0]).map((field): [string, () => string] => [`comment without ${field}`, () => judged([failed], [without(comments[0], field)]).kind]),
    ];
    // untouched it is failed, so what follows says something about the dropped field
    expect(judged([failed]).kind).toBe('failed');
    for (const [name, kind] of cases) {
      let got = 'no answer';
      try {
        got = kind();
      } catch {
        // a failed poll
      }
      expect(got, name).not.toBe('clean');
    }
  });
});
