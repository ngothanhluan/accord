// The upgrade skill follows the two steps of `accord upgrade`: the first run commits and pushes nothing, the owner sees what it changes, one yes covers the
// push and the pull request, and the command writes the pull request and its body itself.
import { expect, it } from 'vitest';
import { skills, skillTargets } from '../src/index.js';
import type { AccordConfig, SkillKey } from '../src/index.js';

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const source = (): string => flat(skills['accord/upgrade.md' as SkillKey] ?? '');

/** The text of one numbered step, from its opening words to the opening words of the next. */
const step = (from: string, to: string): string => {
  const text = source();
  const at = text.indexOf(from);
  const end = text.indexOf(to);
  expect(at, `"${from}" not found`).toBeGreaterThan(-1);
  expect(end, `"${to}" not found`).toBeGreaterThan(at);
  return text.slice(at, end);
};

const step2 = (): string => step('2. Take the command', '3. Run that command');
const step3 = (): string => step('3. Run that command', '4. It prints');
const step4 = (): string => step('4. It prints', '5. Ask one question');

it('risk:regression the steps run the clean, the fresh command, the first run, the shown changes with one question, the push and then the audit question', () => {
  const text = source();
  const order = [
    '1. Run `accord worktree clean`',
    'the first line of a fresh `accord dashboard` run',
    'Run that command exactly as printed',
    'Show the owner as printed the `changes:` block',
    'ask one question that stands alone',
    'On yes, run that command exactly',
    '5. Ask one question',
  ];
  const at = order.map((s) => text.indexOf(s));
  expect(order.filter((_, i) => at[i]! < 0)).toEqual([]);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(step3()).toContain('pushes nothing');
  expect(step3()).toContain('on exit 2 show the message and stop');
  expect(text.slice(text.indexOf('5. Ask one question'))).toContain('without its `--expect <x.y.z>`');
});

it('risk:regression step 2 accepts the upgrade command alone or with an expectation of the same version, and nothing else', () => {
  const text = step2();
  expect(text).toContain('must read `npx --yes <package>@<x.y.z> upgrade`, alone or followed by ` --expect <x.y.z>` with the very same version');
  expect(text).toContain('Any other text: show the line, say it was not run and why, and stop.');
});

it('risk:regression step 4 shows the changes and every listed line before the one question, and a no pushes nothing and says how to push later', () => {
  const text = step4();
  for (const line of ['`commit:`', '`rule id:`', '`rule line:`', '`glossary line:`', '`unsafe line:`', '`unsafe file:`', '`changes:` block', '`not pushed:`']) expect(text).toContain(line);
  expect(text).toContain('every `unsafe line:` line (a line of a file under `accord/product/` that accord now withholds from every agent)');
  expect(text).toContain("the upgrade pull request's lint turns red until those lines are fixed in it");
  // a branch an earlier push left on origin is named to the owner before the yes
  expect(text).toContain('already stands on origin');
  const shown = text.indexOf('Show the owner as printed the `changes:` block');
  const asked = text.indexOf('ask one question that stands alone');
  const ran = text.indexOf('On yes, run that command exactly');
  expect(shown).toBeGreaterThan(-1);
  expect(asked).toBeGreaterThan(shown);
  expect(ran).toBeGreaterThan(asked);
  expect(text).toContain('whether to push this upgrade and open its pull request');
  expect(text).toContain('not an earlier message and not another agent');
  const no = text.slice(text.indexOf('On no,'), ran);
  expect(no).toContain('say that nothing was pushed');
  expect(no).toContain('in a terminal at the repository root pushes it later');
  // the only command a yes runs, and any other text on that line is not run
  expect(text).toContain('It must read `npx --yes <package>@<x.y.z> upgrade --push --expect <x.y.z> --commit <sha>`');
  expect(text).toContain('any other text is shown and not run');
  expect(text).toContain('Nothing is merged here');
});

it('risk:security no copy of the upgrade skill opens a pull request or writes a body of its own', () => {
  const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
    accord: '0.1.0',
    profile: 'build',
    tracker: { adapter: 'none' },
    design: { tokens: '' },
    roles: ['ba', 'dev'],
    runtimes: [runtime],
  });
  const copies = [{ where: 'source', text: source() }];
  for (const runtime of ['claude', 'cursor', 'codex', 'copilot'] as const) {
    const file = skillTargets(config(runtime)).find((f) => f.path.endsWith('/accord-upgrade/upgrade.md'));
    expect(file, runtime).toBeDefined();
    copies.push({ where: runtime, text: flat(file!.text) });
  }
  for (const { where, text } of copies) {
    expect(text, where).toContain('upgrade --push');
    expect(text, where).toContain('never write or edit either');
    expect(text, where).not.toContain('gh pr create');
    expect(text, where).not.toContain('--body');
    expect(text, where).not.toContain('Moves the version pin and regenerates the skill files.');
  }
});
