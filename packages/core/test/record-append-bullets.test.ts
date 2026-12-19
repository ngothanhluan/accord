// `accord record round --append` puts a reply's findings after the last finding of the round, ahead of the round's `Security:` and `Lens:` lines. A finding a reviewer wrote with a list marker (`- Must 1: ...`, `* ...`, `+ ...`)
// is a finding for the reader, so the writer finds it as well; and the `### Lens <name>` heading is one pattern, shared by the reader and the writer.
import { expect, it } from 'vitest';
import { appendRound, parseRounds } from '../src/index.js';

const FILE = 'accord/tickets/T-1/review.md';
const opts = { file: FILE, noNice: true, head: 'abc1234' };
const reply = (...l: string[]): string => l.join('\n') + '\n';
const ok = (r: ReturnType<typeof appendRound>): string => {
  if ('faults' in r) throw new Error(JSON.stringify(r.faults));
  return r.text;
};
const linesOf = (text: string): string[] => text.split('\n');
const FIRST = 'Must 1 [patch]: the export overwrites the old file — src/a.ts:1 — open — rests on: ac-1 — kind: other';
const record = (marker: string): string => ['Round record: 2', '', '## Round 1 head abc1234', '', `${marker}${FIRST}`, 'Security: no pattern matched', 'Lens: smell ran', ''].join('\n');
const MORE = '1. Should — quality — a comma is not quoted — src/a.ts:2';

it.each(['- ', '* ', '+ '])('risk:regression --append over a finding written with the list marker %j puts the new finding where it puts it after a plain one, ahead of the Security and Lens lines (IN-06)', (marker) => {
  const extra = { ...opts, append: true, lensRan: 'smell', security: 'none' as const };
  const plain = linesOf(ok(appendRound('review', record(''), reply(MORE), extra)));
  const bulleted = linesOf(ok(appendRound('review', record(marker), reply(MORE), extra)));
  expect(parseRounds(FILE, record(marker), 'review').unreadable).toEqual([]);
  expect(bulleted.map((l) => l.replace(/^[-*+] /, ''))).toEqual(plain);
  const at = bulleted.findIndex((l) => l.startsWith(marker));
  expect(bulleted[at + 1]).toMatch(/^Should 2: /);
  expect(bulleted[at + 2]).toBe('Security: no pattern matched');
  expect(bulleted[at + 3]).toBe('Lens: smell ran');
});

it('risk:regression an append after a ### Lens db heading re-inserts the heading only when the last heading names another lens (P20 IN-03)', () => {
  const as = (name: string) => ({ ...opts, lensMark: name, lensRan: name, lensSection: true, append: true });
  const first = ok(appendRound('review', undefined, reply('1. Must — db — a query is built from a string — src/db/x.ts:3'), { ...as('db'), append: false }));
  const again = ok(appendRound('review', first, reply('1. Should — db — another query — src/db/y.ts:4'), as('db')));
  expect(linesOf(again).filter((l) => l === '### Lens db')).toHaveLength(1);
  const api = ok(appendRound('review', again, reply('1. Must — api — a route has no check — src/api/r.ts:2'), as('api')));
  expect(linesOf(api).filter((l) => l.startsWith('### Lens '))).toEqual(['### Lens db', '### Lens api']);
});
