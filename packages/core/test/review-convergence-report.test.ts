// Phase 10.1.1 D-21: the committed replay report holds the four sections of the runner's text in order, names each replayed pull request, sets the measured shares beside #463's
// baseline, and says what the replay exercised. Reads the report file only; the runner's own tests are in the scripts' test files.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const report = readFileSync(fileURLToPath(new URL('../../../docs/benchmark/review-convergence.md', import.meta.url)), 'utf8');

/** The text of a `## <name>` section, up to the next `## ` heading; empty when there is none. */
const section = (name: string): string => {
  const start = report.indexOf(`\n## ${name}\n`);
  if (start < 0) return '';
  const end = report.indexOf('\n## ', start + 1);
  return report.slice(start, end < 0 ? undefined : end);
};

it('risk:regression the report holds its sections in order and names the pull requests it replayed (D-21)', () => {
  const at = ['## Method', '## Per pull request', '## Against #463', '## What the replay exercised'].map((h) => report.indexOf(`\n${h}\n`));
  expect(at.every((i) => i >= 0), 'a section is missing').toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  const replayed = [...section('Per pull request').matchAll(/^### #(\d+) /gm)].map((m) => Number(m[1]));
  expect(replayed.length).toBeGreaterThan(0);
  for (const pr of replayed) expect(section('Method'), `#${pr} is not named in the method`).toContain(`#${pr}`);
});

it('risk:regression every measured share is whole numbers with the part not above the whole, set beside #463 (D-21)', () => {
  const against = section('Against #463');
  expect(against).toContain('70 of 102');
  const lines = [...report.matchAll(/^(?:- (?:#\d+|total) )?unchanged-path share: replay (\d+)\/(\d+), original (\d+)\/(\d+)$/gm)];
  expect(lines.length, 'no measured share line').toBeGreaterThan(0);
  for (const m of lines) {
    expect(Number(m[1]), m[0]).toBeLessThanOrEqual(Number(m[2]));
    expect(Number(m[3]), m[0]).toBeLessThanOrEqual(Number(m[4]));
  }
});

it('risk:regression the report names the decisions the replay exercised (D-01, D-03, D-04, D-12)', () => {
  const exercised = section('What the replay exercised');
  for (const d of ['D-01', 'D-03', 'D-04', 'D-12']) expect(exercised, d).toContain(d);
  expect(section('Owner decisions')).not.toBe('');
});
