// Phase 13 G2 (D-07, D-13, R32): step 4 of the upgrade skill shows the release notes `accord upgrade` printed and opens the pull request with the body file it wrote.
import { expect, it } from 'vitest';
import { skills, skillTargets } from '../src/index.js';
import type { AccordConfig, SkillKey } from '../src/index.js';

const flat = (text: string): string => text.replace(/\s+/g, ' ');

/** Step 4 of the source, from its number to the number of step 5. */
const step4 = (text: string): string => {
  const at = flat(text);
  const from = at.indexOf('4. It prints');
  const to = at.indexOf('5. Ask one question');
  expect(from, 'step 4 not found').toBeGreaterThan(-1);
  expect(to, 'step 5 not found').toBeGreaterThan(from);
  return at.slice(from, to);
};

const NOTE = 'Moves the version pin and regenerates the skill files.';

it('risk:regression step 4 shows the changes block as printed and opens the pull request with the quoted body file, keeping the fixed body for an older accord (D-07, D-13, R32)', () => {
  const step = step4(skills['accord/upgrade.md' as SkillKey] ?? '');
  expect(step).toContain('`body-file:`');
  expect(step).toContain('`changes:` block');
  expect(step).toContain('Show the `changes:` block to the owner as printed');
  expect(step).toContain('`gh pr create --head <branch> --base <base> --title "<title>" --body-file "<body-file>"`');
  // an accord older than this release printed no body-file line, so the fixed text stays for that run
  expect(step).toContain('no `body-file:` line');
  expect(step).toContain(`\`--body "${NOTE}"\``);
  // the sentences about the withheld conventions lines are unchanged
  expect(step).toContain('`unsafe line:` lines (each a line of `accord/product/conventions.md` that accord now withholds from every agent)');
  expect(step).toContain("the upgrade pull request's lint turns red until those lines are fixed in it");
  expect(step).toContain('otherwise ask the owner to open the pull request from `<branch>` into `<base>`');
  expect(step).toContain('Nothing is merged here');
});

it('risk:regression the rendered upgrade reference of every runtime carries the same step 4 (D-13)', () => {
  const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
    accord: '0.1.0',
    profile: 'build',
    tracker: { adapter: 'none' },
    design: { tokens: '' },
    roles: ['ba', 'dev'],
    runtimes: [runtime],
  });
  for (const runtime of ['claude', 'cursor', 'codex', 'copilot'] as const) {
    const file = skillTargets(config(runtime)).find((f) => f.path.endsWith('/accord-upgrade/upgrade.md'));
    expect(file, runtime).toBeDefined();
    expect(flat(file!.text), runtime).toContain('--body-file "<body-file>"');
  }
});
