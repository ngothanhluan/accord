// ST-LN-36 36-ac-3: the review skill dispatches the security reviewer on a triggered round, asserted over the RENDERED
// text of every tool a runtime loads (skillTargets), not the source files.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { besidePath, stagePath } from './helpers/stage-files.js';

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
/** Every render of one file of one skill under a runtime: one per skill directory the runtime loads. */
const filesOf = (runtime: AccordConfig['runtimes'][number], skill: string, file: string) =>
  skillTargets(config(runtime)).filter((f) => f.path.endsWith('/' + skill + '/' + file));
/** Every render of the file a path function names under a runtime: one per skill directory the runtime loads. */
const rendersAt = (runtime: AccordConfig['runtimes'][number], pathIn: (dir: string) => string) => {
  const cfg = config(runtime);
  const wanted = new Set(skillDirs(cfg).map(pathIn));
  return skillTargets(cfg).filter((f) => wanted.has(f.path));
};
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));

it('risk:security the review skill runs a security reviewer on the security package when the package lists a trigger, in every tool (ST-LN-36 36-ac-3)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const security = rendersAt(runtime, (dir) => stagePath('review', 'security', dir));
    if (security.length === 0) bad.push(runtime + ': ' + stagePath('review', 'security') + ' is missing');
    for (const f of security) {
      for (const p of lacks(flat(f.text), [
        '# The security reviewer',
        '## Security triggers',
        '(none: no pattern matched)',
        'Security: no pattern matched',
        'accord review-package <id> --security',
        '--round <k>',
        'lens `security`',
        'Security: lens security ran',
        'round 1',
        'final review',
        're-review round',
        '`accord round`',
        '`accord gate done`',
        '0.7.0',
        'no `Security:` line',
        'risk: security',
      ]))
        bad.push(f.path + ' lacks ' + p);
    }
    const skill = rendersAt(runtime, (dir) => stagePath('review', undefined, dir));
    if (skill.length === 0) bad.push(runtime + ': ' + stagePath('review') + ' is missing');
    for (const f of skill) {
      if (!f.text.includes('./review-security.md')) bad.push(f.path + ' lacks the pointer ./review-security.md');
      if (!f.text.includes('./review-record.md')) bad.push(f.path + ' lacks the pointer ./review-record.md');
      if (Buffer.byteLength(f.text) > 6000) bad.push(f.path + ' is over 6000 bytes');
    }
    const record = rendersAt(runtime, (dir) => stagePath('review', 'record', dir));
    if (record.length === 0) bad.push(runtime + ': ' + stagePath('review', 'record') + ' is missing');
    for (const f of record)
      for (const p of lacks(flat(f.text), ['Security: no pattern matched', 'Security: lens security ran', './review-security.md']))
        bad.push(f.path + ' lacks ' + p);
  }
  expect(bad).toEqual([]);
});

it('risk:security lane S review rounds add the security reviewer as lane M does, in every tool (ST-LN-36 36-ac-2)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const security = rendersAt(runtime, (dir) => besidePath('new', 'review-security.md', dir));
    if (security.length === 0) bad.push(runtime + ': ' + besidePath('new', 'review-security.md') + ' is missing');
    const laneS = rendersAt(runtime, (dir) => besidePath('new', 'lane-s.md', dir));
    if (laneS.length === 0) bad.push(runtime + ': ' + besidePath('new', 'lane-s.md') + ' is missing');
    for (const f of laneS)
      for (const p of lacks(flat(f.text), [
        'when the round\'s package lists a security trigger, add a security reviewer',
        './review-security.md',
        'in every round write the round\'s `Security:` line',
        '`Security: no pattern matched` when the package lists none',
      ]))
        bad.push(f.path + ' lacks ' + p);
  }
  expect(bad).toEqual([]);
});

/** What is wrong with a render list: a retired checklist path, a pointer to the old name, a folder naming a file it lacks. */
const securityRenderIssues = (files: readonly { path: string; text: string }[]): string[] => {
  const bad: string[] = [];
  const paths = new Set(files.map((f) => f.path));
  for (const f of files) {
    if (/\/accord\/security\.md$/.test(f.path)) bad.push(f.path + ' is the retired checklist path');
    if (f.text.includes('./security.md')) bad.push(f.path + ' names ./security.md');
    if (f.text.includes('./review-security.md')) {
      const beside = f.path.replace(/\/[^/]+$/, '/review-security.md');
      if (!paths.has(beside)) bad.push(f.path + ' names ./review-security.md but ' + beside + ' is not rendered');
    }
  }
  return bad;
};

it('risk:data-loss the security checklist renders as review-security.md wherever a stage reads it and never as the retired name (D-01)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const files = skillTargets(config(runtime));
    bad.push(...securityRenderIssues(files).map((p) => runtime + ': ' + p));
    // not vacuous: the review, new and continue stages each name the checklist and render it beside their own file
    for (const stage of ['review', 'new', 'continue']) {
      const own = rendersAt(runtime, (dir) => stagePath(stage, undefined, dir));
      if (own.length === 0) bad.push(runtime + ': ' + stagePath(stage) + ' is missing');
      for (const f of own) if (!f.text.includes('./review-security.md')) bad.push(f.path + ' does not name ./review-security.md');
    }
    // guard the guard: a render list holding the retired path is reported
    const dir = skillDirs(config(runtime))[0] as string;
    const guarded = securityRenderIssues([...files, { path: dir + '/accord/security.md', text: 'x' }]);
    if (!guarded.some((p) => p.includes(dir + '/accord/security.md is the retired checklist path'))) bad.push(runtime + ': the guard missed the retired path');
  }
  expect(bad).toEqual([]);
});

it('risk:security the config skill asks the owner before it writes a Removed line for a default pattern (ST-LN-36 36-ac-4)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    // 08.3-23: the security-trigger paragraph lives once, in the shared walk that `/accord-config` and `/accord-onboard` each render beside their SKILL.md
    const walks = [...filesOf(runtime, 'accord-onboard', 'walk.md'), ...filesOf(runtime, 'accord-config', 'walk.md')];
    if (walks.length === 0) bad.push(runtime + ': accord-onboard/walk.md is missing');
    if (filesOf(runtime, 'accord', 'onboard.md').length > 0) bad.push(runtime + ': accord/onboard.md is still rendered');
    for (const f of walks) {
      const text = flat(f.text);
      const section = text.slice(text.indexOf('A request to add or remove a security trigger'));
      for (const p of lacks(section, [
        '`accord/product/security.md`',
        '`- Removed: <id> — <reason>`',
        'one standalone question',
        'names the pattern',
        'no longer get a security reviewer',
        'a `risk: security` finding still blocks',
        'writes nothing without the yes',
        'never deletes a default\'s line',
      ]))
        bad.push(f.path + ' lacks ' + p);
    }
  }
  const template = readFileSync(fileURLToPath(new URL('../templates/security.md', import.meta.url)), 'utf8').replace(/\s+/g, ' ');
  for (const p of lacks(template, ['A default is removed only by a `- Removed: <id> — <reason>` line under `## Removed`, with the owner\'s yes']))
    bad.push('templates/security.md lacks ' + p);
  expect(bad).toEqual([]);
});

it('risk:regression the lane rule names migration and the plan critic\'s trigger is unchanged (ST-LN-36 D-05)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const lane = rendersAt(runtime, (dir) => besidePath('new', 'lane.md', dir));
    if (lane.length === 0) bad.push(runtime + ': ' + besidePath('new', 'lane.md') + ' is missing');
    for (const f of lane) {
      const lift = flat(f.text).split('## Lifts to lane M')[1]?.split('## Scope')[0] ?? '';
      for (const p of lacks(lift, ['auth, money, migration', 'data deletion', '`sensitive:`', 'is touched'])) bad.push(f.path + ' lift rule lacks ' + p);
    }
    const critique = rendersAt(runtime, (dir) => stagePath('plan', 'critique', dir));
    if (critique.length === 0) bad.push(runtime + ': ' + stagePath('plan', 'critique') + ' is missing');
    for (const f of critique) {
      const item = flat(f.text).split('lens `security`, ')[1]?.split('The security critic runs')[0] ?? '';
      for (const p of lacks(item, ['when the ticket touches', 'data deletion', '`sensitive:`', 'or the plan touches'])) bad.push(f.path + ' security critic lacks ' + p);
    }
  }
  expect(bad).toEqual([]);
});

// Phase 10 plan 25 (10-ac-22, D-14): review-security.md records the security reviewer's reply with the call, which writes the Security line; the session types none.
it('risk:security review-security.md records the security reply with accord record round --lens security --append and keeps its review-off floor (10-ac-22, D-14)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    for (const f of rendersAt(runtime, (dir) => stagePath('review', 'security', dir))) {
      for (const p of lacks(flat(f.text), [
        '`accord record round <id> <reply file> --lens security --append`, which writes `Security: lens security ran`',
        '`accord record round` writes `Security: no pattern matched`',
        '## With the review stage off',
        'The security review is on the floor',
      ]))
        bad.push(f.path + ' lacks ' + p);
      if (flat(f.text).includes('write the line `Security: no pattern matched` in the round')) bad.push(f.path + ' still has the session type the Security line');
    }
  }
  expect(bad).toEqual([]);
});

// D-27's text half: a session reads before it records the final round that a risky last fix gets the security reviewer, with the command the final package prints.
/** What each render of one review stage file lacks, or holds although it must not, under every tool. */
const reviewFileIssues = (name: 'security' | 'record', has: readonly string[], hasNot: readonly string[]): string[] => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const files = rendersAt(runtime, (dir) => stagePath('review', name, dir));
    if (files.length === 0) bad.push(runtime + ': ' + stagePath('review', name) + ' is missing');
    for (const f of files) {
      const text = flat(f.text);
      for (const p of lacks(text, has)) bad.push(f.path + ' lacks ' + p);
      for (const p of hasNot) if (text.includes(p)) bad.push(f.path + ' still holds ' + p);
    }
  }
  return bad;
};

it('risk:security review-security.md sends a final review with a risky last change to the security reviewer before the round is recorded, and gives a harmless one none', () => {
  expect(
    reviewFileIssues(
      'security',
      [
        'For a ticket claimed from 0.40.0, a change that lists a trigger or cannot be read is not exempt, and the final package says so in a `security review:` line.',
        'Before you record the round, run step 3: the command that line names, `accord review-package <id> --security`, with step 3\'s `--out`',
        'Record the security reply after the final review\'s, as step 3 says.',
        'or when the change since that round was read and lists no trigger.',
        'is exempt (no security reviewer, no `Security:` line)',
      ],
      ['## Steps, in every round but a final review that follows a round'],
    ),
  ).toEqual([]);
});

it('risk:regression review-security.md still asks an older claim nothing in a final review that follows a round, and a lone final review like any round', () => {
  expect(
    reviewFileIssues(
      'security',
      [
        '## Steps, in every round but a final review exempted below',
        'A `(final review)` round with no earlier round in its stretch',
        'a ticket\'s only round for one, is asked like any round: follow the steps above for it.',
        'when its ticket was claimed before 0.40.0, whatever changed,',
        'A ticket claimed before 0.7.0 keeps its earlier rules, one claimed before 0.40.0 its earlier rule for a final review, and a claim git cannot read is checked as a new one.',
      ],
      ['asks none of this'],
    ),
  ).toEqual([]);
});

it('risk:regression review-security.md records a missing security review for any round, and says where --append cannot reach', () => {
  expect(
    reviewFileIssues(
      'security',
      [
        '\`accord round\` and \`accord gate done\` refuse a round whose package had triggers and whose section lacks \`Security: lens security ran\`, naming the triggers.',
        'When that round is the last one and no verdict follows it, record the reply as step 3 says.',
        'Otherwise \`--append\` cannot reach it: once the reviewer has run, write \`Security: lens security ran\` into that round\'s section by hand, in place of a \`Security: no pattern matched\` line.',
        'with no verdict after the last round, record them with \`accord record round <id> <reply file> --append\`, without \`--lens\`',
        'when a verdict follows the last round, a Must or Should of the reply is a failure found at verify, and \`./failure.md\` says how it goes on.',
      ],
      ['record its reply as step 3 says, and commit'],
    ),
  ).toEqual([]);
});

it('risk:regression review-record.md gives the Security line of a final review the same rule and points to review-security.md', () => {
  expect(
    reviewFileIssues(
      'record',
      [
        'Each round section but an exempt final review carries one line outside any finding',
        'A final review that follows a round of its stretch is exempt unless its ticket was claimed from 0.40.0 and the change since that round lists a trigger or cannot be read',
        './review-security.md',
      ],
      ['Each round section but a final review that follows a round of its stretch carries'],
    ),
  ).toEqual([]);
});
