// Who writes `status: closed`, asserted over the RENDERED text of every tool a runtime loads (skillTargets), not the source files:
// verify's tick commit for lane M (the person under `review: human`), step 6 of lane S and lane R, always inside the ticket's own pull request.
import { expect, it } from 'vitest';
import { skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { besidePath } from './helpers/stage-files.js';

const RUNTIMES: AccordConfig['runtimes'] = ['claude', 'codex', 'cursor', 'copilot'];
const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: [runtime],
});

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));

/** Every rendered `file` beside the accord stages, one per skill directory a runtime loads. */
function rendered(file: string): Array<{ label: string; text: string }> {
  return RUNTIMES.flatMap((runtime) => {
    const targets = skillTargets(config(runtime));
    return skillDirs(config(runtime)).map((dir) => {
      const path = besidePath('verify', file, dir);
      const found = targets.find((t) => t.path === path);
      return { label: `${runtime}: ${path}`, text: flat(found?.text ?? '') };
    });
  });
}

/** The text of verify.md from the line starting `5. **Owner.**` to the line starting `6. Run`. */
const verifyStep = (text: string, from: string, to: string): string => {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start + 1);
  return start < 0 || end < 0 ? '' : text.slice(start, end);
};

it('risk:regression verify step 5 names status: closed as the fourth value the owner approves, written only on an explicit approve', () => {
  const bad: string[] = [];
  for (const f of rendered('verify.md')) {
    const step5 = verifyStep(f.text, '5. **Owner.**', '6. Run `accord gate done');
    if (step5 === '') bad.push(f.label + ' has no step 5');
    for (const p of lacks(step5, [
      'and the four values you will write',
      'Only on an explicit approve, write `verified:`',
      '`verified_commit:` to the commit verified, and `status: closed`, which marks the ticket finished once this pull request merges',
      'it is in no hash, so nothing goes stale',
      'Silence, an unclear answer, or a yes given before the report is not an approve',
    ])) {
      bad.push(f.label + ' lacks: ' + p);
    }
  }
  expect(rendered('verify.md').length).toBeGreaterThan(0);
  expect(bad).toEqual([]);
});

it('risk:regression verify step 6 commits the ticket file with status: closed together with the ticks, before the ticket branch is pushed', () => {
  const bad: string[] = [];
  for (const f of rendered('verify.md')) {
    const step6 = verifyStep(f.text, '6. Run `accord gate done', '7. Report the finish');
    if (step6 === '') bad.push(f.label + ' has no step 6');
    for (const p of lacks(step6, [
      'Then commit only `accord/tickets/<id>.md`',
      'That commit carries `status: closed` with the ticks, in the same commit and before the ticket\'s own branch is pushed, so it travels in the ticket\'s own pull request; nothing is written after the merge',
    ])) {
      bad.push(f.label + ' lacks: ' + p);
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression under review: human the person sets status: closed with the ticks and the agent writes none of them (OD-3)', () => {
  const bad: string[] = [];
  for (const f of rendered('verify.md')) {
    const step5 = verifyStep(f.text, '5. **Owner.**', '6. Run `accord gate done');
    for (const p of lacks(step5, [
      'Under `review: human` the 0.1.0 human layer stays: a person ticks `verified:` by hand, with the same two values and `status: closed`, and writes `## Verification notes`. You never write any of them.',
    ])) {
      bad.push(f.label + ' lacks: ' + p);
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression a slice below the last writes no status line: the verify that finishes the whole ticket writes it (14 D-24)', () => {
  const bad: string[] = [];
  for (const f of rendered('verify.md')) {
    const step5 = verifyStep(f.text, '5. **Owner.**', '6. Run `accord gate done');
    for (const p of lacks(step5, [
      'On a sliced ticket `status: closed` is written once, at the verify whose tick finishes the whole ticket, the last slice\'s; a slice below the last writes none.',
    ])) {
      bad.push(f.label + ' lacks: ' + p);
    }
  }
  expect(bad).toEqual([]);
});
