// The one pattern for a full commit id that git printed: 40 digits (SHA-1) to 64 (SHA-256), lower case.
import { expect, it } from 'vitest';
import { FULL_SHA, FULL_SHA_SOURCE } from '../src/index.js';

it('risk:regression FULL_SHA takes 40, 41 and 64 lower-case hex digits', () => {
  for (const digits of [40, 41, 64]) expect(FULL_SHA.test('0123456789abcdef'.repeat(4).slice(0, digits)), `${digits} digits`).toBe(true);
});

it('risk:regression FULL_SHA refuses 39 and 65 digits, an upper-case digit and an id with a line break after it', () => {
  const refused = ['', 'a'.repeat(39), 'a'.repeat(65), 'a'.repeat(39) + 'F', 'A'.repeat(40), 'g'.repeat(40), 'a'.repeat(40) + '\n', '\n' + 'a'.repeat(40)];
  for (const text of refused) expect(FULL_SHA.test(text), JSON.stringify(text)).toBe(false);
});

it('risk:regression FULL_SHA_SOURCE is the source of FULL_SHA without its anchors, for a pattern that holds an id inside a line', () => {
  expect(FULL_SHA.source).toBe(`^${FULL_SHA_SOURCE}$`);
  expect(FULL_SHA.flags).toBe('');
});
