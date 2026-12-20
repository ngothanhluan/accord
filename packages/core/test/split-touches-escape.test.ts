// A story's `touches` entries are printed into the epic's `## Approach` line. They come from a split proposal, so each one is printed as a code span and an entry that holds a backtick is refused, or a path with Markdown characters would break or rewrite the line.
import { expect, it } from 'vitest';
import { approachLine, parseSplit } from '../src/index.js';

const split = (touches: string): string =>
  ['title: Checkout redesign', 'intent: [Buyers pay faster.]', 'stories:', '  - title: Cart', '    intent: [Go.]', '    touches: ' + touches, '  - title: Pay', '    intent: [Go.]', ''].join('\n');

it('risk:regression a story touching src/a_b*.ts and docs/x - y.md prints each entry in backticks on the Approach line', () => {
  const parsed = parseSplit(split('["src/a_b*.ts", "docs/x \u2014 y.md"]'));
  expect(parsed.problems).toEqual([]);
  const story = parsed.split?.stories[0];
  expect(story?.touches).toEqual(['src/a_b*.ts', 'docs/x \u2014 y.md']);
  expect(approachLine('ST-1', story as NonNullable<typeof story>, [])).toBe('- ST-1 Cart \u2014 touches `src/a_b*.ts`, `docs/x \u2014 y.md`');
});

it('risk:regression the Approach line keeps the stories it waits for before the touches, and no touches adds nothing', () => {
  const parsed = parseSplit(split('[src/a.ts]'));
  const [first, second] = parsed.split?.stories ?? [];
  expect(approachLine('ST-2', second, ['ST-1'])).toBe('- ST-2 Pay \u2014 after ST-1');
  expect(approachLine('ST-1', first, ['ST-0'])).toBe('- ST-1 Cart \u2014 after ST-0 \u2014 touches `src/a.ts`');
});

it('risk:security an entry that holds a backtick is refused with a message that names the backtick', () => {
  const r = parseSplit(split('["src/a`b.ts"]'));
  expect(r.split).toBeUndefined();
  expect(r.problems).toEqual(['story 1: touches entry "src/a`b.ts" must be a path inside the repository: no leading slash, no drive letter, no .. segment, no backslash, no backtick']);
});
