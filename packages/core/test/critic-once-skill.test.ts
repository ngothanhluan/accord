// Phase 10 plan 13 (D-01, D-12 as amended, D-13, D-14, D-15; 10-ac-3, 10-ac-5r, 10-ac-18 to 10-ac-22, 10-ac-27r, 10-ac-28, 10-ac-29; BUG-LN-22 WR-03): the front half's prose follows the rules of release A,
// asserted over the RENDERED text of every tool a runtime loads (skillTargets and agentTargets), never the source files. Every changed rule line that has an old form keeps it for a ticket with an
// earlier `ruleset:` line, either as a step keyed on what the CLI prints or as a house-form branch; the branch cases pin both halves.
import { expect, it } from 'vitest';
import { agentTargets, appendRound, skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { stagePath } from './helpers/stage-files.js';

const all: AccordConfig = {
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: ['claude', 'codex', 'cursor', 'copilot'],
};

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const rendered = new Map(skillTargets(all).map((f) => [f.path, f.text]));
const agents = new Map(agentTargets(all).map((f) => [f.path, f.text]));
const criticText = agents.get('.claude/agents/accord-critic.md') ?? '';
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** One skill file's rendered text in every directory a runtime loads (.claude/skills for Claude Code, .agents/skills for the other three), each prefixed with its path for the failure message. */
const eachSkill = (name: string, child: string | undefined, check: (text: string, path: string) => string[]): string[] =>
  skillDirs(all).flatMap((dir) => {
    const path = stagePath(name, child, dir);
    const text = rendered.get(path);
    return text === undefined ? [path + ' is missing'] : check(flat(text), path).map((m) => path + ' ' + m);
  });

it('risk:regression the critic reports Must and Should only from ruleset 0.24.0 and a ticket with an earlier ruleset keeps the Nice (10-ac-20, 10-ac-22, D-14)', () => {
  expect(criticText, 'accord-critic is missing from the render').not.toBe('');
  const text = flat(criticText);
  expect(
    lacks(text, [
      // the new half
      'from ruleset 0.24.0 you report Must and Should only, in every mode',
      'is `defer to plan` and not reported from ruleset 0.24.0',
      'a severity `Must` or `Should`',
      '`No findings` is a full and normal answer',
      'From ruleset 0.24.0 each Must or Should gives one `rests on:` line holding the one ground it rests on, never two',
      // the old half, kept for a ticket with an earlier `ruleset:` line
      'Nice: no defect, only a clearer or smaller way. Only a ticket with an earlier `ruleset:` line, or none, gets one:',
      'a ticket with an earlier `ruleset:` line, or none, gets it marked `defer to plan` and rated Nice, never a Must or a Should',
      '(or `Nice`, for a ticket with an earlier `ruleset:` line, or none)',
    ]),
  ).toEqual([]);
  expect(text).not.toContain('is marked `defer to plan` and rated Nice, never a Must or a Should.');
});

it('risk:regression the critic names the reply form accord record round reads, and the example block parses through appendRound with no fault (10-ac-22, D-14)', () => {
  expect(lacks(flat(criticText), ['Your reply is read by `accord record round`', 'refuses all of it on a heading, a verdict, a Ruling or a version line'])).toEqual([]);
  const block = /```\n(1\. Must — <finding>[\s\S]*?)\n```/.exec(criticText)?.[1];
  expect(block, 'the reply block of accord-critic.md').toBeDefined();
  const lines = (block ?? '').split('\n');
  const restsAt = lines.findIndex((l) => l.trimStart().startsWith('rests on:'));
  expect(restsAt).toBeGreaterThan(0);
  const alternatives = lines[restsAt].replace(/^\s*rests on:\s*/, '').split(' | ');
  expect(alternatives.length).toBeGreaterThan(3);
  const fill = (s: string): string =>
    s
      .replace('<finding>', 'the export drops the header row')
      .replace('<input, step, or state> → <what goes wrong>', 'the owner exports an empty list → the header row is missing')
      .replace('"<quote>"', '"the owner exports every row"')
      .replace('<nn>', '01')
      .replace('<n>', '1')
      .replace('<id>', 'export.test.ts#header')
      .replace('<command>', 'npm test');
  const bad: string[] = [];
  for (const alt of alternatives) {
    const reply = fill([...lines.slice(0, restsAt), lines[restsAt].replace(/rests on:.*$/, 'rests on: ' + alt), ...lines.slice(restsAt + 1)].join('\n'));
    const out = appendRound('approach', undefined, reply, { file: 'accord/tickets/T-1/approach-review.md', noNice: true });
    if ('faults' in out) bad.push(alt + ' -> ' + out.faults.map((f) => f.reason).join(' | '));
  }
  expect(bad).toEqual([]);
});

it('risk:regression the approach critique starts each round on accord round, runs a scoped re-check only on Re-check:, and states no round count of its own (10-ac-3, D-01)', () => {
  expect(
    eachSkill('approach', 'critique', (text) => [
      ...lacks(text, [
        'Before each round and before appending `## Closed`, run `accord round <id> --approach`. Exit 0 gives the round\'s number and the cap',
        'Start each round on exit 0, follow the cap it prints and state no count of rounds of your own',
        'A scoped re-check runs only when `accord round <id> --approach` also prints `Re-check: <round>.<n>, ...`',
        'tell that critic to re-check only the fixes of those findings and to raise a new finding only on them',
        '`Findings still open:`',
        'write those findings into `## Approach` as risks',
        'Blocking findings:',
        // the older-accord cap line stays
        'A ticket claimed under an older accord keeps the cap of five',
        'prints `of 5` for it',
      ]),
      ...(text.includes('From accord 0.4.1 the cap is two rounds') ? ['still states a round count of its own'] : []),
    ]),
  ).toEqual([]);
});

it('risk:regression each approach round is written by accord record round and each answer by accord record mark (10-ac-22, D-14)', () => {
  expect(
    eachSkill('approach', 'critique', (text) =>
      lacks(text, [
        'run `accord record round <id> <that file> --approach`',
        'prints the line and writes nothing',
        '`accord record mark <id> <round>.<n> fixed --approach`',
        '`accord record mark <id> <round>.<n> deferred --failing-case <case> --approach`',
        'From round 2 (accord 0.4.1 and later) a new Must or Should with none of the marks above is marked `deferred` too',
        'A finding with a `risk:` mark is never deferred: it blocks in every round',
        // a Nice stays for a ticket with an earlier `ruleset:` line
        'only a ticket with an earlier `ruleset:` line, or none, gets one: `accord record round` leaves it out from ruleset 0.24.0',
      ]),
    ),
  ).toEqual([]);
});

it('risk:security the approach critique answers does not hold and accepted risk through the verb, never for a risk finding, and gives the answer a refusal names for a ticket claimed earlier (10-ac-21, 10-ac-29, D-14, D-15)', () => {
  expect(
    eachSkill('approach', 'critique', (text) =>
      lacks(text, [
        '`accord record mark <id> <round>.<n> <answer> --approach`: `unverified <reason>`, `does-not-hold <path>:<line>` when that line shows the case cannot happen, or `accepted-risk <why>` for a case that can happen but is rare',
        'never gives either of the last two for a finding marked `risk: data-loss` or `risk: security`, and `accord record mark` refuses them for one',
        // the CLI prints the old rule for a ticket claimed earlier; the session gives the answer the refusal names
        'When `accord record mark` refuses an answer with `refused: <answer> is read from accord <version>; <id> was claimed before it`, give the answer that refusal names: fix the finding, or mark it `unverified <reason>`',
      ]),
    ),
  ).toEqual([]);
});

const plannerText = agents.get('.claude/agents/accord-planner.md') ?? '';

it('risk:regression the plan critique starts each round on accord round, runs a scoped re-check only on Re-check:, and keeps the older-accord sentence (10-ac-3, D-01)', () => {
  expect(
    eachSkill('plan', 'critique', (text) => [
      ...lacks(text, [
        'run `accord round <id> --plan`: exit 0 starts the round and gives its number and the cap',
        'Start each round on exit 0, follow the cap it prints and state no count of rounds of your own',
        'a scoped re-check runs only when it also prints `Re-check: <round>.<n>, ...`, and its critic then checks only the fixes it lists',
        'tell that round\'s critic to re-check only the fixes of those findings and to raise a new finding only on them',
        'prints `stop: report to owner`',
        // the older-accord sentence stays
        'a ticket claimed under an older accord keeps five rounds and the stop from round 3 (`accord round <id> --plan` prints `of 5` for it), and a fifth round that reports any finding stops it',
      ]),
      ...(text.includes('counts at most three rounds') ? ['still states a round count of its own'] : []),
    ]),
  ).toEqual([]);
});

it('risk:regression each plan round is written by accord record round, the security critic with --append, and each answer by accord record mark (10-ac-22, D-14)', () => {
  expect(
    eachSkill('plan', 'critique', (text) =>
      lacks(text, [
        'run `accord record round <id> <that file> --plan`',
        'prints the line and writes nothing',
        '`accord record round <id> <that file> --plan --append`',
        '`accord record mark <id> <round>.<n> fixed --plan`',
        '`accord record mark <id> <round>.<n> deferred --failing-case <case> --plan`',
        'From round 2 (accord 0.4.1 and later), and from round 1 under the plan checker or the security critic when `accord round <id> --plan` refuses round 2 naming such a finding, a new Must or Should with none of the marks above is marked `deferred` too',
        'A finding with a `risk:` mark is never deferred: it blocks in every round',
        // a Nice stays for a ticket with an earlier `ruleset:` line
        'only a ticket with an earlier `ruleset:` line, or none, gets one: `accord record round` leaves it out from ruleset 0.24.0',
      ]),
    ),
  ).toEqual([]);
});

it('risk:security the plan critique answers does not hold and accepted risk through the verb, never for a risk finding, and gives the answer a refusal names for a ticket claimed earlier (10-ac-21, 10-ac-29, D-14, D-15)', () => {
  expect(
    eachSkill('plan', 'critique', (text) =>
      lacks(text, [
        '`accord record mark <id> <round>.<n> <answer> --plan`: `unverified <reason>`, `does-not-hold <path>:<line>` or `accepted-risk <why>`',
        'never the last two for a finding marked `risk: data-loss` or `risk: security`',
        'When `accord record mark` refuses an answer with `refused: <answer> is read from accord <version>; <id> was claimed before it`, give the answer that refusal names: fix the finding, or mark it `unverified <reason>`',
        'A finding it reports fixed stays `open` until a critic lists it after `fixed:`',
      ]),
    ),
  ).toEqual([]);
});

it('risk:security the planner answers does not hold with the line that shows it, accepted risk for a rare case, never either for a risk finding, and unverified for a fact the code cannot answer (10-ac-21, 10-ac-29, D-14, D-15)', () => {
  expect(plannerText, 'accord-planner is missing from the render').not.toBe('');
  expect(
    lacks(flat(plannerText), [
      'is answered `does not hold: <path>:<line>` with that line',
      '`accepted risk: <why>`',
      'never either for a finding marked `risk: data-loss` or `risk: security`',
      '`unverified: <reason>` stays for a fact the code cannot answer',
      '`fixed`, `does not hold: <path>:<line>`, `accepted risk: <why>` or `unverified: <reason>`',
    ]),
  ).toEqual([]);
});

it('risk:regression the planner writes the red first task from ruleset 0.24.0 and keeps the old task rule for an earlier ruleset (10-ac-5r, D-13)', () => {
  const text = flat(plannerText);
  expect(
    lacks(text, [
      // the new half
      'From ruleset 0.24.0 the first task of the plan, and of each slice, holds one failing test per criterion, each mapped `(@ac-n)` on its `verify:` line, or a line `manual: @ac-<n> — <reason>` for a criterion no test can prove first',
      // the old half, kept for a ticket with an earlier `ruleset:` line
      'a ticket with an earlier `ruleset:` line, or none, keeps: each task writes its tests first and makes them pass, as before',
      "A bug ticket's first task is the failing reproduction test",
    ]),
  ).toEqual([]);
});

it('risk:regression the approval view lists, on a ticket claimed before 0.4.1, every open risk-marked finding (BUG-LN-22 WR-03)', () => {
  expect(
    eachSkill('approach', 'approval', (text) =>
      lacks(text, ['and, on a ticket claimed before 0.4.1, every open risk-marked finding', 'The risks the view lists are the Must and Should approach findings still open, never a Nice']),
    ),
  ).toEqual([]);
});
