// The design record's Releasing paragraph names every step of a release, in order (D-08, D-06): the release pull request,
// the annotated tag, the GitHub Release and the pin pull request. The helpers follow design-trust-text.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const design = readFileSync(new URL('../../../docs/design.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const flat = (text: string): string => text.replace(/\s+/g, ' ');
/** The paragraph that opens with the bold name, up to the next blank line; empty when there is none. */
const paragraph = (name: string): string => {
  const start = design.indexOf(`**${name}.**`);
  if (start < 0) return '';
  const end = design.indexOf('\n\n', start);
  return design.slice(start, end < 0 ? undefined : end);
};

it('risk:regression the Releasing paragraph names every release step, in order of first mention (D-08, D-06)', () => {
  const releasing = flat(paragraph('Releasing'));
  expect(releasing, 'docs/design.md has no **Releasing.** paragraph').not.toBe('');
  const steps = [
    'CHANGELOG.md',
    '## Unreleased',
    'npm run gen',
    'skills sync',
    'scripts/release-notes.mjs',
    'git tag -a',
    'gh release create',
    '--notes-file',
    'accord upgrade',
  ];
  const at = steps.map((step) => releasing.indexOf(step));
  expect(steps.filter((_, i) => at[i] < 0), 'steps the paragraph does not name').toEqual([]);
  expect(at, 'the steps are named in the order of a release').toEqual([...at].sort((a, b) => a - b));
});

it('risk:regression the documented tag command keeps every line of the notes, and the paragraph says the release pull request is merged only when the tag follows at once', () => {
  const releasing = flat(paragraph('Releasing'));
  expect(releasing).toContain('`git tag -a v<x.y.z> --cleanup=verbatim -F <file>`');
  expect(releasing).not.toContain('`git tag -a v<x.y.z> -F <file>`');
  expect(releasing).toContain('Merge it only when the tag push follows at once');
  expect(releasing).toContain('the setup plugin and its skill on the main branch name a version the registry does not hold yet');
  // the pull request step names the wait before the tag step does
  expect(releasing.indexOf('Merge it only when the tag push follows at once')).toBeLessThan(releasing.indexOf('git tag -a'));
});

it('risk:regression the design record holds exactly one Releasing paragraph (R19)', () => {
  expect(design.split('\n').filter((line) => line.startsWith('**Releasing.**'))).toHaveLength(1);
});
