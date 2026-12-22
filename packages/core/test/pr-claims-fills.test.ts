// The claims of a live pull request body are the sentences the session wrote. A line accord itself wrote when the pull request was opened (its evidence line read `(not recorded)` before verify filled it in) is no sentence of the
// session, so `claimsOf` takes the other bodies accord wrote as a third fill. Pure: no file, no git.
import { describe, expect, it } from 'vitest';
import { claimsOf, fillTemplate, renderBlock } from '../src/index.js';

const HEAD = 'a'.repeat(40);
const TEMPLATE = '## Summary\n\n## Testing\n\n## Notes\n';
const base = { id: 'T-1', title: 'CSV', intent: ['The export writes every row.'], criteria: ['- `@ac-1` Login works'] };
const CREATED_LINE = '- `@ac-1` Login works: (not recorded)';
// the template filled when the pull request was opened (no verification facts) and filled from today's facts
const then = fillTemplate(TEMPLATE, { ...base, evidence: [CREATED_LINE] }).body;
const now = fillTemplate(TEMPLATE, { ...base, evidence: ['- `@ac-1` Login works: tests `login#ok`; Result: pass'] }).body;
const block = renderBlock(HEAD, ['Slice 1 of 2']);
const texts = (claims: { text: string }[]): string[] => claims.map((c) => c.text);

describe('risk:regression claimsOf with other bodies accord wrote', () => {
  it('risk:regression update rule: the creation-time evidence line in a section the session writes is no claim when the creation-look fill holds it there, and is one without it', () => {
    const live = `${block}\n\n${then}`;
    expect(texts(claimsOf(live, now, [], ['Testing']))).toEqual([CREATED_LINE]);
    expect(texts(claimsOf(live, now, [], ['Testing'], [then]))).toEqual([]);
  });

  it('risk:regression creation rule (a template heading deleted, so the sections cannot be placed): the creation-time line is accord\'s own with the other fill, a claim without it', () => {
    const live = `${block}\n\n${then.replace('## Notes\n', '')}`;
    expect(texts(claimsOf(live, now, [], ['Notes']))).toEqual([CREATED_LINE]);
    expect(texts(claimsOf(live, now, [], ['Notes'], [then]))).toEqual([]);
  });

  it('risk:regression a session sentence that equals a template line of another section is still a claim, and so is a second copy of an accord line', () => {
    const session = `${block}\n\n${now.replace('## Notes\n', `## Notes\n${CREATED_LINE}\n`)}`;
    expect(texts(claimsOf(session, now, [], ['Notes'], [then]))).toEqual([CREATED_LINE]);
    const twice = `${block}\n\n${then.replace('## Testing\n', `## Testing\n${CREATED_LINE}\n`)}`;
    expect(texts(claimsOf(twice, now, [], ['Testing'], [then]))).toEqual([CREATED_LINE]);
  });

  it('risk:regression two other bodies are alternatives: a line either one holds is accord\'s own, once', () => {
    const earlier = then.replace('(not recorded)', 'Result: fail');
    const live = `${block}\n\n${earlier}`;
    expect(texts(claimsOf(live, now, [], ['Testing'], [then, earlier]))).toEqual([]);
    expect(texts(claimsOf(live, now, [], ['Testing'], [then]))).toEqual(['- `@ac-1` Login works: Result: fail']);
  });
});
