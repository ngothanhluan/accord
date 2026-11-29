// Phase 10 plan 12 and plan 15 (10-ac-2r, D-13 shrinking D-08): no skill source names a next stage file itself; `accord anchor` prints the file on its `Stage file:` line, so no skill can drift from it.
// Plan 15 removed the last exception: every skill source is scanned, the test fails naming the file and the line of each line that names a next stage, and there is no list of files left to convert.
import { describe, expect, it } from 'vitest';
import { skills } from '../src/index.js';

const STAGES = 'intent|approach|plan|build|review|verify|lane-s|lane-r';
/** A line that names the next stage's file: `next:`, `Next:` or `names next,` followed by `./<stage>.md` in backticks, or a "go to `accord-<stage>`" line. */
const NAMES_NEXT = new RegExp(`(?:\\bnext:|\\bnames next,)\\s*\`\\./(?:${STAGES})\\.md\`|go to \`accord-(?:intent|approach|plan|build|review|verify)\``, 'i');

/** The lines of a text that name a next stage file, with their 1-based line numbers. */
export function nextStageLines(text: string): { line: number; text: string }[] {
  return text
    .split('\n')
    .map((t, i) => ({ line: i + 1, text: t }))
    .filter((l) => NAMES_NEXT.test(l.text));
}

/** One message per line of a skill source that names a next stage file: the file, the line and the line itself. */
export function offencesOf(sources: readonly { path: string; text: string }[]): string[] {
  return sources.flatMap((s) => nextStageLines(s.text).map((l) => `${s.path}:${l.line}: names a next stage file; end on the anchor's Stage file: line instead: ${l.text.trim()}`));
}

describe('no skill names a next stage file itself (10-ac-2r, D-13)', () => {
  const sources = Object.entries(skills).map(([key, text]) => ({ key, path: `packages/core/skills/${key}`, text }));

  it('risk:regression no skill source names a next stage file, with no exception left (10-ac-2r, D-13)', () => {
    expect(sources.length, 'the skill sources are loaded').toBeGreaterThan(20);
    expect(offencesOf(sources)).toEqual([]);
  });

  it('risk:regression the scan names the file and the line, finds the old approach.md step 6 and each form it forbids, and passes the anchor line (10-ac-2r, D-13)', () => {
    const old = '5. Yes.\n\n6. Next: `./plan.md`, only once `accord gate ready <id>` passes. While it\n   fails, stop.\n';
    expect(nextStageLines(old)).toEqual([{ line: 3, text: '6. Next: `./plan.md`, only once `accord gate ready <id>` passes. While it' }]);
    for (const line of [
      '9. Next: `./build.md`.',
      '8. When every task has a ledger line, next: `./review.md`. Otherwise stop.',
      'and go to the stage it names next, `./verify.md`, which reads the record.',
      'Next: `./lane-s.md`',
      'Then go to `accord-review`.',
    ]) expect(nextStageLines(line), line).toHaveLength(1);
    for (const line of [
      'Run `accord anchor <id>` and read the file its `Stage file:` line names.',
      'A lane S ticket follows `./lane-s.md`; the next round reads `./review-record.md`.',
      'The next step is the owner\'s approval.',
    ]) expect(nextStageLines(line), line).toEqual([]);
    // a copy of approach.md with its old step 6 restored is caught, and is named by file and line
    const approach = skills['accord/approach.md'] ?? '';
    const restored = approach.replace(/\n6\. [^\n]*(?:\n {3}[^\n]*)*/, '\n6. Next: `./plan.md`, only once `accord gate ready <id>` passes. While it\n   fails, stop.');
    expect(restored).not.toBe(approach);
    expect(nextStageLines(restored).map((l) => l.text)).toEqual(['6. Next: `./plan.md`, only once `accord gate ready <id>` passes. While it']);
  });

  it('risk:regression a copy of build.md or build-no-plan.md with its old last step restored fails the scan, naming the file and the line (10-ac-2r, D-13)', () => {
    const restore = (key: string, step: RegExp, old: string): { path: string; text: string }[] => {
      const text = (skills as Record<string, string>)[key] ?? '';
      const restored = text.replace(step, old);
      expect(restored, `${key} has the last step the test replaces`).not.toBe(text);
      return [{ path: `packages/core/skills/${key}`, text: restored }];
    };
    const build = restore('accord/build.md', /\n8\. [^\n]*(?:\n {3}[^\n]*)*/, '\n8. When every task has a ledger line, next: `./review.md`.');
    const noPlan = restore('accord/build-no-plan.md', /\n6\. [^\n]*(?:\n {3}[^\n]*)*/, '\n6. Next: `./review.md`.');
    const buildAt = (build[0].text.split('\n').findIndex((l) => l.startsWith('8. When every task has a ledger line, next:')) + 1).toString();
    const noPlanAt = (noPlan[0].text.split('\n').findIndex((l) => l.startsWith('6. Next:')) + 1).toString();
    expect(offencesOf(build)).toEqual([`packages/core/skills/accord/build.md:${buildAt}: names a next stage file; end on the anchor's Stage file: line instead: 8. When every task has a ledger line, next: \`./review.md\`.`]);
    expect(offencesOf(noPlan)).toEqual([`packages/core/skills/accord/build-no-plan.md:${noPlanAt}: names a next stage file; end on the anchor's Stage file: line instead: 6. Next: \`./review.md\`.`]);
  });
});
