// The design record's Releasing paragraph names every step of a release, in order: the release pull request,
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

it('risk:regression the Releasing paragraph names every release step, in order of first mention', () => {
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

it('risk:regression the design record holds exactly one Releasing paragraph', () => {
  expect(design.split('\n').filter((line) => line.startsWith('**Releasing.**'))).toHaveLength(1);
});

// CI-03 / D-06 (Phase 18): the windows CI run is read once, before a phase close or a release, and never waited on or made a gate.
const WINDOWS_READ = 'gh run list --workflow windows.yml --branch main --status completed --limit 1';

it('risk:regression the Releasing paragraph opens with the windows CI read, without waiting for a run in progress', () => {
  const releasing = flat(paragraph('Releasing'));
  expect(releasing).toContain(WINDOWS_READ);
  expect(releasing).toContain('without waiting for a run in progress');
  expect(releasing.indexOf('windows.yml')).toBeGreaterThanOrEqual(0);
  expect(releasing.indexOf('windows.yml')).toBeLessThan(releasing.indexOf('CHANGELOG.md'));
});

it('risk:regression CLAUDE.md and AGENTS.md each hold exactly one convention line that reads the windows CI run before a phase close or a release and keeps it out of the pull-request gate', () => {
  for (const file of ['CLAUDE.md', 'AGENTS.md']) {
    const text = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const lines = text.split('\n').filter((line) => line.startsWith('- ') && line.includes(WINDOWS_READ));
    expect(lines, `${file} holds one bullet with the windows CI read`).toHaveLength(1);
    const line = flat(lines[0] ?? '');
    for (const part of ['do not wait for a run in progress', 'phase', 'release', 'pull-request gate']) expect(line, `${file}: ${part}`).toContain(part);
  }
});
