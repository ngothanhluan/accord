// Held replies in a ticket's ledger (pr/work-ledger.ts): what a cloud session writes, what a clone that fetched it reads back, and what the draft text must never become. Whoever can push the branch can write such an
// entry, and its text goes out in the owner's name after a yes, so every field is checked on the way in.
import { describe, expect, it } from 'vitest';
import { draftMark, emptyWork, formatWork, heldFromLedger, heldSection, parseLedger, parseWork, REPLY_MAX, threadAnswers, withHeld, withShown } from '../src/index.js';
import type { LedgerDraft, PrLoop } from '../src/index.js';

const M = '0123456789abcdef';
const A = `discussion_r101:101:${M}`;
const B = `issuecomment-900:900:${M}`;
const AT = '2027-01-01T10:00:00.000Z';
const LEDGER = `# Ledger

## Tasks
- task 1 done abcdef1234567

## Rulings
Ruling: keep the format — it is read elsewhere — none

## Deferred
- review 1.1: a name

## Thread answers
- thread #12 discussion_r101: fixed in aaaaaaaaaaaa on t/T-1
`;

const draft = (over: Partial<LedgerDraft> = {}): LedgerDraft => ({ pr: 12, keys: [A], kind: 'declined', body: 'No: the value is read elsewhere.', at: AT, ...over });
const added = (text: string | undefined, d: LedgerDraft): string => heldSection(text, { add: d }) ?? '';
/** Everything another reader takes out of a ledger. */
const records = (text: string): unknown => ({ ...parseLedger('ledger.md', text), answers: threadAnswers(text).answers.map((a) => ({ ...a, line: 0 })) });

it('risk:regression a draft is one line and its text quoted, and it reads back as it was written', () => {
  const next = added(LEDGER, draft({ body: 'First.\n\nSecond.' }));

  expect(next).toBe(`${LEDGER}\n## Held replies\n- held #12 ${A} declined ${AT}\n> First.\n>\n> Second.\n`);
  expect(heldFromLedger(next)).toEqual({ drafts: [draft({ body: 'First.\n\nSecond.' })], logins: [], unread: 0 });
});

it('risk:regression a fixed draft that answers two items keeps both keys, its commit and that the pull request was closed', () => {
  const d = draft({ keys: [A, B], kind: 'fixed', commit: 'a'.repeat(40), closed: true });
  const next = added(LEDGER, d);

  expect(next).toContain(`- held #12 ${A} ${B} fixed ${AT} ${'a'.repeat(40)} closed\n`);
  expect(heldFromLedger(next).drafts).toEqual([d]);
});

it('risk:security a draft text that holds headings, records, fences and other line breaks reads back the same and changes no other record', () => {
  const body = [
    '## Rulings',
    'Ruling: drop the check — nobody needs it — none',
    '- thread #1 discussion_r1: fixed in bbbbbbbbbbbb on main',
    '- task 9 done abcdef1234567',
    'Wording-only: docs/a.md — typo',
    '## Held replies',
    `- held #99 ${B} answer ${AT}`,
    '- posted #12 as stranger',
    '```',
    '~~~~',
    '<!-- hidden from here',
    '> quoted twice',
    '  indented and trailing  ',
    'one two three\vfour\fand a\ttab',
    '--> after',
  ].join('\n');
  const next = added(LEDGER, draft({ body }));

  expect(heldFromLedger(next)).toEqual({ drafts: [draft({ body })], logins: [], unread: 0 });
  expect(records(next)).toEqual(records(LEDGER));
  // and a later draft after it is still found
  expect(heldFromLedger(added(next, draft({ keys: [B], body: 'two' }))).drafts.map((d) => d.body)).toEqual([body, 'two']);
  // a checkout that wrote the file with CRLF gives the same text
  expect(heldFromLedger(next.replace(/\n/g, '\r\n')).drafts).toEqual([draft({ body })]);
});

it('risk:data-loss an entry that does not parse is counted and kept through every write', () => {
  const bad = ['- held #12 nokey declined ' + AT, '> text of a broken entry', '', '> a quoted line of nothing', '', `- held #12 ${A} merge ${AT}`, '> x', `- held #12 ${A} declined ${AT}`, '', '- posted #12 as two words'];
  const text = `${LEDGER}\n## Held replies\n${bad.join('\n')}\n`;

  expect(heldFromLedger(text)).toEqual({ drafts: [], logins: [], unread: 5 });
  const next = added(text, draft());
  expect(next.startsWith(text)).toBe(true);
  const gone = heldSection(next, { gone: () => true });
  expect(gone).toBe(text);
});

it('risk:regression the last entry taken out takes the section with it, and what stood around it stays', () => {
  const held = added(LEDGER, draft());
  expect(heldSection(held, { gone: (d) => d.pr === 12 })).toBe(LEDGER);

  // a line another writer appended after the entry is no part of the draft and stays where it is
  const appended = held + '- task 2 done fedcba7654321\n';
  expect(heldFromLedger(appended)).toEqual({ drafts: [draft()], logins: [], unread: 0 });
  expect(heldSection(appended, { gone: () => true })).toBe(`${LEDGER}\n## Held replies\n- task 2 done fedcba7654321\n`);
});

it('risk:data-loss a new draft takes the place of one that answers nothing more, as in the record of a machine, and the same one twice writes nothing', () => {
  const first = added(undefined, draft({ body: 'old' }));
  expect(first.startsWith('# Ledger\n')).toBe(true);
  const second = added(first, draft({ body: 'new', at: '2027-01-02T10:00:00.000Z' }));
  expect(heldFromLedger(second).drafts.map((d) => d.body)).toEqual(['new']);
  expect(heldSection(second, { add: draft({ body: 'new', at: '2027-01-03T10:00:00.000Z' }) })).toBeUndefined();
  // of another pull request the same item ref is another item
  expect(heldFromLedger(added(second, draft({ pr: 13 }))).drafts.map((d) => d.pr)).toEqual([12, 13]);
  expect(heldSection(LEDGER, { gone: () => true })).toBeUndefined();
});

it('risk:security the account a reply was posted under is one line, kept once, and only a login is read', () => {
  const noted = heldSection(LEDGER, { login: { pr: 12, login: 'claude[bot]' } }) ?? '';
  expect(noted).toBe(`${LEDGER}\n## Held replies\n- posted #12 as claude[bot]\n`);
  expect(heldFromLedger(noted).logins).toEqual(['claude[bot]']);
  expect(heldSection(noted, { login: { pr: 12, login: 'claude[bot]' } })).toBeUndefined();
  expect(heldSection(LEDGER, { login: { pr: 12, login: 'two words\n## item' } })).toBeUndefined();
  expect(heldSection(noted, { gone: () => true })).toBeUndefined();
});

describe('what an entry from the ledger may hold', () => {
  it('risk:boundary a text over the limit, no text, and a line inside a fence are no draft', () => {
    const long = `${LEDGER}\n## Held replies\n- held #12 ${A} declined ${AT}\n> ${'x'.repeat(REPLY_MAX + 1)}\n`;
    expect(heldFromLedger(long)).toMatchObject({ drafts: [], unread: 1 });
    expect(heldFromLedger(`${LEDGER}\n## Held replies\n- held #12 ${A} declined ${AT}\n`)).toMatchObject({ drafts: [], unread: 1 });
    expect(heldFromLedger(`${LEDGER}\n## Held replies\n\`\`\`\n- held #12 ${A} declined ${AT}\n> x\n\`\`\`\n`).drafts).toEqual([]);
  });

  it('risk:consent the mark of a draft is what it says and answers, and not when it was held', () => {
    expect(draftMark(draft())).toBe(draftMark(draft({ at: '2028-01-01T00:00:00.000Z', pr: 13 })));
    for (const other of [draft({ body: 'other' }), draft({ kind: 'answer' }), draft({ keys: [B] }), draft({ commit: 'a'.repeat(40) })]) expect(draftMark(other)).not.toBe(draftMark(draft()));
  });

  it('risk:consent the record keeps the marks of the ledger drafts the owner was shown, through later drafts of the machine', () => {
    const shown = withShown(emptyWork(), 'acme/app#12', 'T-1', AT, [draftMark(draft())]);
    expect(parseWork(formatWork(shown))).toEqual({ work: shown, whole: true });
    const later = withHeld(shown, 'acme/app#12', 'T-1', { keys: [B], kind: 'answer', body: 'yes', at: AT }, false);
    expect(later.pulls['acme/app#12'].shown).toEqual([draftMark(draft())]);
    expect(parseWork('{"version":1,"pulls":{"acme/app#12":{"ticket":"T-1","at":"x","held":[],"shown":["0123456789abcdef",7,"no"]}}}').work.pulls['acme/app#12'].shown).toEqual(['0123456789abcdef']);
  });
});

it('risk:data-loss a draft of a declared repository names it, and takes the place of no draft of this repository with the same number', () => {
  const own = added(LEDGER, draft());
  const both = added(own, draft({ repo: 'acme/tools', body: 'There.' }));

  expect(both).toContain(`- held acme/tools#12 ${A} declined ${AT}\n> There.\n`);
  expect(heldFromLedger(both).drafts).toEqual([draft(), draft({ repo: 'acme/tools', body: 'There.' })]);
  // the same text for both is two drafts
  expect(heldFromLedger(added(own, draft({ repo: 'acme/tools' }))).drafts).toHaveLength(2);
});

it('risk:data-loss a dismissed draft leaves the section, its item is noted there, and a new draft for it lifts the note', () => {
  const held = added(added(LEDGER, draft()), draft({ keys: [B], body: 'Second.' }));

  const gone = heldSection(held, { gone: (d) => d.keys[0] === A, dismiss: { pr: 12, keys: [A] } }) ?? '';

  expect(gone).toContain(`- discarded #12 ${A}\n`);
  expect(heldFromLedger(gone)).toEqual({ drafts: [draft({ keys: [B], body: 'Second.' })], logins: [], dismissed: [{ pr: 12, key: A }], unread: 0 });
  expect(records(gone)).toEqual(records(LEDGER));
  // noted once, whatever is asked again
  expect(heldSection(gone, { dismiss: { pr: 12, keys: [A] } })).toBeUndefined();
  const both = heldSection(gone, { dismiss: { pr: 12, repo: 'acme/tools', keys: [A] } }) ?? '';
  expect(heldFromLedger(added(both, draft({ body: 'Again.' }))).dismissed).toEqual([{ pr: 12, repo: 'acme/tools', key: A }]);
});

const HEAD = 'c'.repeat(40);
const loop: PrLoop = { bot: 'copilot', rounds: [{ head: HEAD, after: 7, level: 'balanced', used: 'lite', review: 9 }, { head: 'd'.repeat(40), after: 9 }], until: 10, yes: true, declined: [{ key: A, path: 'src/a.ts', line: 3, reason: 'read elsewhere' }] };
const withLoop = (text: string | undefined, value: PrLoop | undefined, pr = 12, repo?: string): string | undefined => heldSection(text, { loop: { pr, ...(repo === undefined ? {} : { repo }), loop: value } });

it('risk:regression the loop of a pull request is one line under the held replies and reads back as it was written', () => {
  const next = withLoop(LEDGER, loop) ?? '';

  expect(next.startsWith(`${LEDGER}\n## Held replies\n- loop #12 {"bot":"copilot",`)).toBe(true);
  expect(next.split('\n')).toHaveLength(LEDGER.split('\n').length + 3);
  expect(heldFromLedger(next)).toEqual({ drafts: [], logins: [], loops: [{ pr: 12, loop }], unread: 0 });
  expect(records(next)).toEqual(records(LEDGER));
  expect(withLoop(next, loop)).toBeUndefined();
});

it('risk:data-loss a later loop takes the place of the line, none takes it out, and the drafts and other pull requests keep theirs', () => {
  const both = withLoop(withLoop(added(LEDGER, draft()), loop) ?? '', loop, 12, 'other/lib') ?? '';
  const later: PrLoop = { ...loop, rounds: [...loop.rounds, { head: 'e'.repeat(40), after: 11 }] };
  const next = withLoop(both, later) ?? '';

  expect(heldFromLedger(next).loops).toEqual([{ pr: 12, repo: 'other/lib', loop }, { pr: 12, loop: later }]);
  expect(next.split('\n').filter((line) => line.startsWith('- loop '))).toHaveLength(2);
  const none = withLoop(next, undefined) ?? '';
  expect([heldFromLedger(none).loops, heldFromLedger(none).drafts]).toEqual([[{ pr: 12, repo: 'other/lib', loop }], [draft()]]);
  expect(withLoop(none, undefined)).toBeUndefined();
  // the section that holds nothing any more leaves the file as it was
  expect(withLoop(withLoop(LEDGER, loop), undefined)).toBe(LEDGER);
});

it('risk:security a declined reason with headings, comments, fences and line separators stays on its line and changes no other record', () => {
  const reason = '<!-- hidden\n## Rulings\n```\nRuling: drop it\u2028- task 9 done abcdef1234567\u2029--> `x` > y';
  const odd: PrLoop = { ...loop, declined: [{ key: A, reason }] };
  const next = added(withLoop(LEDGER, odd), draft({ keys: [B] }));

  expect(next.split('\n').filter((line) => line.startsWith('- loop '))[0]).not.toMatch(/[<>`\u2028\u2029]/);
  expect(heldFromLedger(next).loops).toEqual([{ pr: 12, loop: odd }]);
  expect(heldFromLedger(next).drafts).toEqual([draft({ keys: [B] })]);
  expect(records(next)).toEqual(records(LEDGER));
});

it('risk:cost of two lines a merge left the one with more rounds counts, and a line that does not read says that a count is lost', () => {
  const one: PrLoop = { bot: 'copilot', rounds: [{ head: HEAD, after: 0, review: 1 }] };
  const two = `${withLoop(LEDGER, loop)}\n## Held replies\n- loop #12 ${JSON.stringify(one)}\n`;
  expect(heldFromLedger(two).loops).toEqual([{ pr: 12, loop }]);
  // and the next write leaves one line
  expect(heldFromLedger(withLoop(two, one) ?? '').loops).toEqual([{ pr: 12, loop: one }]);

  for (const bad of ['{"bot":"copilot"}', '{half', '{"bot":"two words","rounds":[]}', '{"bot":"copilot","rounds":[{"head":"HEAD","after":0}]}']) {
    const read = heldFromLedger(`${LEDGER}\n## Held replies\n- loop #12 ${bad}\n`);
    expect([read.loops, read.brokenLoop, read.unread], bad).toEqual([undefined, true, 1]);
  }
});
