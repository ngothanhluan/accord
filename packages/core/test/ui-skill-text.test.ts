// Phase 11 plan 15 (11-ac-8, 11-ac-11; D-07, D-10, D-11, D-16): the rendered verify, build, verifier, executor and reviewer text for a `ui: true` ticket. The verify stage takes UI evidence from the
// first tier available and falls back to the owner's check; the build stage dispatches the agent the brief names; a mapped skill stays inside its stage. Asserted over the RENDERED text of every
// tool a runtime loads (skillTargets, agentTargets), not the source files, except the `loads:` list, which a render strips.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, skillTargets } from '../src/index.js';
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
const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

/** A tool, a skill or a plugin by its own name: stage and agent text names roles only (D-11). */
const OTHER_NAMES = /impeccable|ui-ux-pro-max|superpowers|playwright|cypress|webdriverio|puppeteer|selenium|agent-browser|agent-desktop|context7|figma|GSD/i;

interface Rendered {
  label: string;
  text: string;
  raw: string;
  paths: ReadonlySet<string>;
  dir: string;
}

/** Every rendered `file` beside the accord stages (`<dir>/accord/<file>`), one per skill directory a runtime loads. */
function rendered(stage: string, file: string): Rendered[] {
  return RUNTIMES.flatMap((runtime) => {
    const targets = skillTargets(config(runtime));
    const paths = new Set(targets.map((t) => t.path));
    return skillDirs(config(runtime)).map((dir) => {
      const path = besidePath(stage, file, dir);
      const raw = targets.find((t) => t.path === path)?.text ?? '';
      return { label: `${runtime}: ${path}`, text: flat(raw), raw, paths, dir };
    });
  });
}

/** Every render of an agent: one per runtime that renders agents. */
const agentsNamed = (name: string) =>
  RUNTIMES.flatMap((runtime) =>
    agentTargets(config(runtime))
      .filter((f) => f.path.endsWith(`/${name}.md`))
      .map((f) => ({ label: `${runtime}: ${f.path}`, text: flat(f.text), raw: f.text })),
  );

/** The text of `text` from the first occurrence of `from` to the next occurrence of `to` (or the end). */
function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  if (start < 0) return '';
  const end = text.indexOf(to, start + from.length);
  return end < 0 ? text.slice(start) : text.slice(start, end);
}

it('risk:regression the rendered verify stage sends a ui ticket to ./verify-ui.md in steps 2, 4, 5 and 6 and stays within its byte cap (11-ac-11, D-10, D-16)', () => {
  const bad: string[] = [];
  const files = rendered('verify', 'verify.md');
  // D-08: step 4's report bullets, with their `./verify-ui.md` pointer and the tier, moved into verify-report.md; both lists are built in the same runtime and directory order, so a stage copy and its sibling share an index.
  const reports = rendered('verify', 'verify-report.md');
  if (files.length === 0) bad.push('verify.md is not rendered');
  for (const [i, f] of files.entries()) {
    if (f.text === '') {
      bad.push(f.label + ' is missing');
      continue;
    }
    const step2 = between(f.text, '2. **Sync and suite.**', '3. **Verifier.**');
    const step4 = between(f.text, '4. **Report.**', '5. **Owner.**') + ' ' + (reports[i]?.text ?? '');
    const step5 = between(f.text, '5. **Owner.**', '6. Run `accord gate done');
    const step6 = between(f.text, '6. Run `accord gate done', '7. Report the finish');
    for (const [name, step] of [['2', step2], ['4', step4], ['5', step5]] as const) if (!step.includes('./verify-ui.md')) bad.push(f.label + ' step ' + name + ' does not point to ./verify-ui.md');
    for (const p of lacks(step4, ['tier'])) bad.push(f.label + ' step 4 lacks: ' + p);
    for (const p of lacks(step5, ['`blocked` criterion', '`@ui`: owner check'])) bad.push(f.label + ' step 5 lacks: ' + p);
    for (const p of lacks(step6, ['`accord/tickets/<id>/evidence/`'])) bad.push(f.label + ' step 6 lacks: ' + p);
    if (bytes(f.raw) > 5980) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 5980');
    if (f.raw.split('\n').length > 121) bad.push(f.label + ' is over 120 lines');
  }
  expect(bad).toEqual([]);
});

it('risk:regression verify-ui.md holds the four tiers in order, the {dir} command run at step 2, the file names, the owner check and the public warning (11-ac-11, D-10, D-16)', () => {
  const bad: string[] = [];
  const files = rendered('verify', 'verify-ui.md');
  if (files.length === 0) bad.push('verify-ui.md is not rendered');
  for (const f of files) {
    if (f.text === '') {
      bad.push(f.label + ' is missing');
      continue;
    }
    const wanted = [
      '`ui.screenshots`',
      '`{dir}`',
      '`accord/tickets/<id>/evidence`',
      'right after `tests.full`',
      'at the same commit',
      'accord never runs it',
      '`ac-<n>-<state>.<ext>`',
      '`Tier: command`',
      '`Tier: verifier`',
      '`Tier: manual`',
      '`Tier: owner check`',
      '`Evidence commit: <sha>`',
      'headless',
      'one criterion at a time',
      './ask.md',
      'outside the working tree',
      'a fresh `accord-verifier` in `owner check mode`',
      '`Result: blocked`',
      '`Result: pass`',
      '`Result: fail`',
      '`Owner: "<the owner\'s words>"`',
      'weaker than a screenshot',
      'committed with `verification.md`',
      'public',
    ];
    for (const p of lacks(f.text, wanted)) bad.push(f.label + ' lacks: ' + p);
    // the tiers come in the order of D-10: command, verifier, manual, owner check
    const order = ['`Tier: command`', '`Tier: verifier`', '`Tier: manual`', '`Tier: owner check`'].map((p) => f.text.indexOf(p));
    if (order.some((at) => at < 0) || order.some((at, i) => i > 0 && at < order[i - 1])) bad.push(f.label + ' does not list the tiers in order');
    if (bytes(f.raw) > 6000) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 6000');
    for (const link of new Set([...f.text.matchAll(/`\.\/([a-z-]+\.md)`/g)].map((m) => m[1]))) {
      if (!f.paths.has(besidePath('verify', link, f.dir))) bad.push(f.label + ' links ./' + link + ' which is not rendered beside it');
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression the verifier writes verification.md and tier-verifier screenshots only, names the tier and the commit, has the owner check mode and no longer blocks for a missing browser (11-ac-11, D-10, D-16, T-11-32)', () => {
  const bad: string[] = [];
  const files = agentsNamed('accord-verifier');
  if (files.length === 0) bad.push('no accord-verifier is rendered');
  for (const f of files) {
    for (const p of lacks(f.text, [
      '`accord/tickets/<id>/verification.md`',
      'at tier `verifier`',
      'screenshots under `accord/tickets/<id>/evidence/`',
      'Tier: command | verifier | manual | owner check',
      'Evidence commit: <the commit you verified>',
      '`owner check mode`',
      'Owner: "<the owner\'s words>"',
      'rewrite only the `@ui` blocks',
      'is a `fail`',
    ])) {
      bad.push(f.label + ' lacks: ' + p);
    }
    if (f.text.includes('without a browser available')) bad.push(f.label + ' still blocks a @ui scenario for a missing browser');
    if (!/^tools: "?Read, Grep, Glob, Bash, Write, Edit"?$/m.test(f.raw)) bad.push(f.label + ' changed the verifier tools line');
    if (OTHER_NAMES.test(f.text)) bad.push(f.label + ' names a tool or skill');
  }
  expect(bad).toEqual([]);
});

it('risk:regression no rendered verify, verify-ui or verifier text names a browser tool, a test tool or a skill by name (D-11)', () => {
  const bad: string[] = [];
  const all = [...rendered('verify', 'verify.md'), ...rendered('verify', 'verify-ui.md'), ...agentsNamed('accord-verifier')];
  expect(all.length).toBeGreaterThan(0);
  for (const f of all) {
    const hit = OTHER_NAMES.exec(f.text);
    if (hit !== null) bad.push(f.label + ' names ' + hit[0]);
  }
  expect(bad).toEqual([]);
});

it('risk:regression the accord skill loads verify-ui.md in sorted order and names it at the verify row, and every tool renders it beside verify.md (11-ac-11, D-10)', () => {
  const bad: string[] = [];
  const source = readFileSync(fileURLToPath(new URL('../skills/accord/SKILL.md', import.meta.url)), 'utf8');
  const loads = /^loads: \[(.*)\]$/m.exec(source)?.[1].split(', ') ?? [];
  if (!loads.includes('accord/verify-ui.md')) bad.push('SKILL.md does not list accord/verify-ui.md in loads');
  if (loads.join(',') !== [...loads].sort().join(',')) bad.push('the loads list is not sorted');
  const row = between(flat(source), '- lane M, rows `verify`', '\nAn `Unfinished:`');
  if (!row.includes('./verify-ui.md')) bad.push('the verify row of SKILL.md does not name ./verify-ui.md');
  if ((source.match(/accord\/verify-ui\.md/g) ?? []).length !== 1) bad.push('SKILL.md names accord/verify-ui.md other than once in loads');
  expect(bad).toEqual([]);
});

it('risk:regression the build stage dispatches the agent the brief names wherever it dispatches an executor, and stays within 6000 bytes (11-ac-8, D-07)', () => {
  const bad: string[] = [];
  const files = rendered('build', 'build.md');
  if (files.length === 0) bad.push('build.md is not rendered');
  for (const f of files) {
    if (f.text === '') {
      bad.push(f.label + ' is missing');
      continue;
    }
    const step2 = between(f.text, '2. **Dispatch.**', '3. **Record.**');
    for (const p of lacks(step2, ['the brief\'s `agent:` line names', '`accord-executor`', 'in any build file or for a fix', './build-waves.md', 'refuses'])) bad.push(f.label + ' step 2 lacks: ' + p);
    // the rule is stated once, and no other step of this stage names a bare `accord-executor` dispatch
    if ((f.text.match(/`agent:` line/g) ?? []).length !== 1) bad.push(f.label + ' does not state the agent rule exactly once');
    if (bytes(f.raw) > 6000) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 6000');
    if (OTHER_NAMES.test(f.text)) bad.push(f.label + ' names a tool or skill');
  }
  expect(bad).toEqual([]);
});

it('risk:regression the executor and the reviewer keep a skill preloaded for UI work inside the task or the lens, and the ui lens line is the checklist (11-ac-8, D-07, T-11-34)', () => {
  const bad: string[] = [];
  const executors = agentsNamed('accord-executor');
  const reviewers = agentsNamed('accord-reviewer');
  if (executors.length === 0) bad.push('no accord-executor is rendered');
  if (reviewers.length === 0) bad.push('no accord-reviewer is rendered');
  for (const f of executors) {
    for (const p of lacks(f.text, ['A skill preloaded for UI work guides the craft of this task only', 'never runs its own intent, planning or done steps', 'your brief stays the work'])) bad.push(f.label + ' lacks: ' + p);
    if (OTHER_NAMES.test(f.text)) bad.push(f.label + ' names a tool or skill');
  }
  for (const f of reviewers) {
    for (const p of lacks(f.text, ['A skill preloaded for UI work guides the craft of this lens only', 'never runs its own intent, planning or done steps', 'Lens `ui`', '`### Lens ui (built in)`', 'is your contract', 'judges the craft as well', 'carries no ` — lens:` mark'])) {
      bad.push(f.label + ' lacks: ' + p);
    }
    if (OTHER_NAMES.test(f.text)) bad.push(f.label + ' names a tool or skill');
  }
  expect(bad).toEqual([]);
});

it('risk:regression review-lenses.md sends the ui lens to the agent its line names and says a ui finding carries no lens mark (11-ac-8, D-07, hand-off of plan 11-13)', () => {
  const bad: string[] = [];
  const files = rendered('review', 'review-lenses.md');
  if (files.length === 0) bad.push('review-lenses.md is not rendered');
  for (const f of files) {
    for (const p of lacks(f.text, [
      'the `ui` lens goes to the agent its `### Lens ui` line names',
      'A finding of the built-in `ui` lens carries no ` — lens:` mark',
      'blocks like any built-in finding',
      'one `accord-reviewer`',
      'each ending ` — lens: <name>`',
    ])) {
      bad.push(f.label + ' lacks: ' + p);
    }
    if (OTHER_NAMES.test(f.text)) bad.push(f.label + ' names a tool or skill');
  }
  expect(bad).toEqual([]);
});

// Phase 10 plan 24 (10-ac-16, D-14, D-15; audit C #18, #19, #33): build.md is the one home of the dispatch sentence (the brief's `agent:` line) and keeps real headroom under its 6000 bytes (5940 since the owner-cost bullet of #521 added 141 bytes and the BLOCKED route of build step 4 added 97); build-waves.md and
// build-no-plan.md point to it; the executor's report drops `passing:` and `concerns:` (task-done reads the test report, `REPORT_CONTRACT` holds two lines) and keeps the run after the last commit.
it('risk:regression build.md is the one home of the dispatch sentence with headroom, the other build files point to it, and the executor report drops passing: and concerns: (10-ac-16, D-14)', () => {
  const bad: string[] = [];
  for (const f of rendered('build', 'build.md')) {
    if (bytes(f.raw) > 5940) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 5940');
    if (f.text.includes('predate the tag writer')) bad.push(f.label + ' still holds the tag writer line');
  }
  for (const file of ['build-waves.md', 'build-no-plan.md']) {
    for (const f of rendered('build', file)) {
      if (f.text.includes('`agent:` line')) bad.push(f.label + ' states the agent rule that build.md owns');
      if (f.text.includes('`accord-executor`')) bad.push(f.label + ' names `accord-executor` at a dispatch');
      if (!f.text.includes('as step 2 of `./build.md` says')) bad.push(f.label + ' does not point to step 2 of ./build.md for a dispatch');
    }
  }
  const executors = agentsNamed('accord-executor');
  if (executors.length === 0) bad.push('no accord-executor is rendered');
  for (const f of executors) {
    const report = f.raw.slice(f.raw.lastIndexOf('```', f.raw.lastIndexOf('```') - 1));
    for (const key of ['passing:', 'concerns:']) if (report.includes(key) || f.text.includes('`' + key + '`')) bad.push(f.label + ' still carries ' + key);
    for (const p of lacks(f.text, ['once more', 'a red-first task has no passing run, so its `failing:` line names it', 'you never weaken a criterion test after showing it fail', 'red reason:', 'self-review: missing:', 'places checked:']))
      bad.push(f.label + ' lacks: ' + p);
  }
  expect(bad).toEqual([]);
});

// GitHub #549 (UIX-02): a ticket whose screen is in another repository. verify-ui.md says how to take and record its evidence; the verifier writes `UI repository: <name> <sha>` and reads the commit with one git call.
it('risk:regression every rendered verify-ui holds the section for a screen in another repository, with the label at every tier, and stays under its byte cap (GitHub #549, UIX-02)', () => {
  const bad: string[] = [];
  const files = rendered('verify', 'verify-ui.md');
  if (files.length === 0) bad.push('verify-ui.md is not rendered');
  for (const f of files) {
    const at = f.text.indexOf('## A screen in another repository');
    if (at < 0) {
      bad.push(f.label + ' lacks the section');
      continue;
    }
    if (at < f.text.indexOf('## In the report and in git')) bad.push(f.label + ' puts the section before the report section');
    const section = f.text.slice(at);
    for (const p of lacks(section, [
      '`ui_repo: <name>`',
      '`accord repos status`',
      'finds that clone and starts the stack itself',
      'never tells it where the clone is',
      '`UI repository: <name> <sha>`',
      'at every tier',
      'Give the verifier the folder that screen ran from',
      '`Evidence commit:` stays the commit of this repository that the verifier checked',
    ])) {
      bad.push(f.label + ' lacks: ' + p);
    }
    if (bytes(f.raw) > 6000) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 6000');
  }
  expect(bad).toEqual([]);
});

it('risk:regression every rendered verifier writes UI repository: <name> <sha> in its format block, reads the sha with its one git call, and keeps its read-only git line (GitHub #549, UIX-02)', () => {
  const bad: string[] = [];
  const files = agentsNamed('accord-verifier');
  if (files.length === 0) bad.push('no accord-verifier is rendered');
  for (const f of files) {
    const block = between(f.raw, 'Evidence commit: <the commit you verified>', 'Evidence: <what you ran');
    if (!block.includes('UI repository: <name> <sha>')) bad.push(f.label + ' lacks the label between Evidence commit and Evidence in its format block');
    for (const p of lacks(f.text, [
      '`ui_repo`',
      'at every tier',
      '`git -C <folder> rev-parse HEAD`',
      'your one git call in another folder',
      '`owner check mode` keeps it',
      'run `git` only to read',
    ])) {
      bad.push(f.label + ' lacks: ' + p);
    }
    if (!/^tools: "?Read, Grep, Glob, Bash, Write, Edit"?$/m.test(f.raw)) bad.push(f.label + ' changed the verifier tools line');
  }
  expect(bad).toEqual([]);
});

it('risk:regression every rendered repos.md keeps its rule and states the verifier\'s one read of a screen\'s commit as the exception, in one sentence before the other-clone section (GitHub #549, D-12)', () => {
  const bad: string[] = [];
  const files = rendered('verify', 'repos.md');
  if (files.length === 0) bad.push('repos.md is not rendered');
  for (const f of files) {
    for (const p of lacks(f.text, ['Every fact about the other repository comes from an accord command.', 'This session runs no git there', 'runs no git in another folder', 'the one exception'])) {
      bad.push(f.label + ' lacks: ' + p);
    }
    const top = between(f.text, '# A ticket across repositories', '## The other clone');
    const sentences = top.split(/(?<=\.) /).filter((s) => s.includes('exception'));
    if (sentences.length !== 1) bad.push(f.label + ' holds ' + sentences.length + ' sentences with the word exception before the other-clone section');
    else for (const p of lacks(sentences[0] ?? '', ['`ui_repo`', 'the verifier', '`git rev-parse HEAD`', 'changes nothing there', '`./verify-ui.md`'])) bad.push(f.label + ' exception sentence lacks: ' + p);
    if (/git\s+-C/.test(f.raw)) bad.push(f.label + ' holds the -C flag after git');
    if (bytes(f.raw) > 6000) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 6000');
  }
  expect(bad).toEqual([]);
});

// BUG-LN-29: every dispatch of the verifier for a `ui_repo` ticket hands it the folder of the other repository's screen, and the verifier never reads this repository's HEAD for it.
it('ac-3 every verifier dispatch gives the folder of the ui_repo screen and the verifier never reads this repository head for it', () => {
  const bad: string[] = [];
  const rule413 = readFileSync(fileURLToPath(new URL('./__golden__/rule-lines-base.txt', import.meta.url)), 'utf8')
    .split('\n')
    .find((l) => l.startsWith('packages/core/skills/accord/verify-ui.md: 3. '));
  if (rule413 === undefined) bad.push('the golden holds no line for item 3 of the owner check');
  const item3 = flat((rule413 ?? '').slice('packages/core/skills/accord/verify-ui.md: '.length));
  const folder = ['`ui_repo`', 'folder', 'clone'];

  const verifies = rendered('verify', 'verify.md');
  if (verifies.length === 0) bad.push('verify.md is not rendered');
  for (const f of verifies) {
    for (const p of lacks(between(f.text, '3. **Verifier.**', '4. **Report.**'), folder)) bad.push(f.label + ' step 3 lacks: ' + p);
    if (bytes(f.raw) >= 5975) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, not under 5975');
  }

  const uis = rendered('verify', 'verify-ui.md');
  if (uis.length === 0) bad.push('verify-ui.md is not rendered');
  for (const f of uis) {
    const another = f.text.slice(Math.max(0, f.text.indexOf('## A screen in another repository')));
    for (const p of lacks(another, ['`accord repos status <id>`', '`worktree:`', '`worktree: none`'])) bad.push(f.label + ' section lacks: ' + p);
    const check = between(f.raw, '## The owner check', '\n## ');
    const items: string[] = [];
    for (const line of check.split('\n')) {
      if (/^\d+\. /.test(line)) items.push(line);
      else if (/^\s+\S/.test(line) && items.length > 0) items[items.length - 1] += ' ' + line.trim();
    }
    const [, , three, four] = items.map(flat);
    // the locked line stays the start of item 3; the sentence that tells the verifier to record the answers path is the only thing added after it
    if (three === undefined || !three.startsWith(item3.replace(/\.$/, ''))) bad.push(f.label + ' item 3 of the owner check is not the locked rule line');
    if (four === undefined || !four.startsWith('4. ')) bad.push(f.label + ' has no item 4 right after item 3');
    else for (const p of lacks(four, folder)) bad.push(f.label + ' item 4 lacks: ' + p);
    if (bytes(f.raw) > 6000) bad.push(f.label + ' is ' + bytes(f.raw) + ' bytes, over 6000');
  }

  const resumes = rendered('verify', 'resume.md');
  if (resumes.length === 0) bad.push('resume.md is not rendered');
  for (const f of resumes) for (const p of lacks(between(f.text, '**Verify.**', '**Debug.**'), folder)) bad.push(f.label + ' Verify paragraph lacks: ' + p);

  const verifiers = agentsNamed('accord-verifier');
  if (verifiers.length === 0) bad.push('no accord-verifier is rendered');
  for (const f of verifiers) {
    for (const p of lacks(f.text, ['`owner check mode` keeps it', 'again in the folder your caller gives you'])) bad.push(f.label + ' lacks: ' + p);
    const none = f.text.split(/(?<=\.) /).filter((s) => ['no folder', '`Result: blocked`', 'never', 'HEAD'].every((p) => s.includes(p)));
    if (none.length === 0) bad.push(f.label + ' has no sentence with no folder, `Result: blocked`, never and HEAD');
  }
  expect(bad).toEqual([]);
});
