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
      '`No findings` is a full and normal answer',
      'From ruleset 0.24.0 each Must or Should gives one `rests on:` line holding the one ground it rests on, never two',
      // the old half, kept for a ticket with an earlier `ruleset:` line
      'Nice: no defect, only a clearer or smaller way. Only a ticket with an earlier `ruleset:` line, or none, gets one:',
      'a ticket with an earlier `ruleset:` line, or none, gets it marked `defer to plan` and rated Nice, never a Must or a Should',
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
        'Before each round and before closing the record, run `accord round <id> --approach`. Exit 0 gives the round\'s number and the cap',
        'Start each round on exit 0, follow the cap it prints and state no count of rounds of your own',
        'A scoped re-check runs only when `accord round <id> --approach` also prints `Re-check: <round>.<n>, ...`',
        'tell that critic to re-check only the fixes of those findings and to raise a new finding only on them',
        '`Findings still open:`',
        'write those findings into `## Approach` as risks',
        'Blocking findings:',
        // a ticket claimed under an older accord follows the cap and the stop accord round prints
        'On `stop: report to owner`, report what it prints to the owner as `./ask.md` says',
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
        '`accord record mark <id> <round>.<n> withdrawn --approach`',
        '`accord record mark <id> <round>.<n> repeated-as <this round>.<new n> --approach`',
        'Every state goes in with `accord record mark`',
        '`accord record mark <id> <round>.<n> deferred --failing-case <case> --approach`',
        'From round 2 (accord 0.4.1 and later) a new Must or Should with no `rests on:`, `test:`, `command:` or `risk:` line is marked `deferred` too',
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

it('risk:regression neither critique text has the session append the closing heading: both close the record with accord record close, never while a stop holds', () => {
  const closing = (text: string): string[] => [
    ...lacks(text, ['`accord record close', 'Never close the record while a stop holds']),
    ...(/append(s|ing)? `?## Closed/i.test(text) ? ['still has the session append the heading'] : []),
  ];
  expect([...eachSkill('approach', 'critique', closing), ...eachSkill('plan', 'critique', closing)]).toEqual([]);
});

const plannerText = agents.get('.claude/agents/accord-planner.md') ?? '';
const discusserText = agents.get('.claude/agents/accord-discusser.md') ?? '';

it('risk:regression the plan critique starts each round on accord round, and runs a scoped re-check only on Re-check: (10-ac-3, D-01)', () => {
  expect(
    eachSkill('plan', 'critique', (text) => [
      ...lacks(text, [
        'Before each round, and before step 8 of the skill closes the record, run `accord round <id> --plan`',
        'Start each round on exit 0, follow the cap it prints and state no count of rounds of your own',
        'A scoped re-check runs only when it also prints `Re-check: <round>.<n>, ...`, and its critic then checks only the fixes it lists',
        'tell that round\'s critic to re-check only the fixes of those findings and to raise a new finding only on them',
        'prints `stop: report to owner`',
        // the older ticket's five rounds and the stop from round 3 are what `accord round <id> --plan` prints (next.ts:870, plan-cap.test.ts:337)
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
        '`accord record mark <id> <round>.<n> withdrawn --plan`',
        '`accord record mark <id> <round>.<n> repeated-as <this round>.<new n> --plan`',
        'Every state goes in with `accord record mark`',
        '`accord record mark <id> <round>.<n> deferred --failing-case <case> --plan`',
        'From round 2 (accord 0.4.1 and later), and from round 1 under the plan checker or the security critic when `accord round <id> --plan` refuses round 2 naming such a finding, a new Must or Should with no `rests on:`, `test:`, `command:` or `risk:` line is marked `deferred` too',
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

it('risk:regression the discusser applies the question test from ruleset 0.24.0 and keeps the test-strategy rule for an earlier ruleset (10-ac-27r, D-12, D-15)', () => {
  const text = flat(discusserText);
  expect(
    lacks(text, [
      // the new half
      "From ruleset 0.24.0 return a gray area only when two reasonable readings give the owner different observable results, nothing on record (code, docs, ticket, Decisions, research) settles it, and the criterion's data can reach the case",
      'label it `ask` when its answer changes the Intent, a criterion, a Veto, a public interface or data loss or security, and otherwise label it `Ruling` with a default and its cost if wrong',
      'ranked by cost if wrong, highest first',
      'The edge kinds empty, boundary or limit, repeat or duplicate, order, concurrent run and encoding are examples that help find such cases, not a walk over every criterion',
      'no Ruling is written for an edge that does not apply',
      'a criterion that something must be absent names where to look, the check and the absent result',
      'An empty list is a valid answer',
      // the old half, kept for a ticket with an earlier `ruleset:` line
      'A ticket with an earlier `ruleset:` line, or none, keeps: return every open gray area and, even when nothing else is open, at least one, the test strategy (which test proves each criterion, at which layer), because `accord gate ready` needs one gray area mapped to a Decision',
    ]),
  ).toEqual([]);
  expect(text).not.toContain('always return at least one gray area, the test strategy');
});

it('risk:regression intent-discuss asks every area that passes the test, ranked, and writes every other as a Ruling line (10-ac-18, D-12 as amended)', () => {
  expect(
    eachSkill('intent', 'discuss', (text) =>
      lacks(text, [
        'From ruleset 0.24.0 every gray area that passes the test below is asked and settled before anyone drafts an approach, and every other gray area is a Ruling',
        "A gray area passes the test when two reasonable readings give the owner different observable results, nothing on record settles it, the criterion's data can reach the case, and its answer changes the Intent, a criterion, a Veto, a public interface or data loss or security",
        'ranked by cost if wrong, highest first, one at a time, with no cap, as `./ask.md` says',
        'each naming the criterion or line it decides',
        ' — Ruling: <default> — <cost if wrong>',
        'A fact the code answers is no gray area but an assumption you state for the owner to correct',
        'implementation detail and a rare or unreachable case are Rulings with their reason',
        'forces no test-strategy gray area',
        'An empty list is a valid answer',
        'Never answer, merge or skip a gray area for the owner',
      ]),
    ),
  ).toEqual([]);
});

it('risk:regression intent-discuss ends by showing the five highest Rulings and asking once, and an earlier ruleset keeps asking every area through two steps keyed on the CLI (10-ac-28, 10-ac-18, D-15)', () => {
  expect(
    eachSkill('intent', 'discuss', (text) =>
      lacks(text, [
        // Rulings shown
        'show the five Rulings with the highest cost if wrong, one line each with its reason, and when more exist one line saying how many more discuss.md holds',
        'ask once whether they all look right, as `./ask.md` says',
        'When the owner opens one, turn it into a question',
        'With no Ruling there is nothing to show and no question',
        // the earlier-ruleset steps, keyed on what the CLI prints
        'a ticket with an earlier `ruleset:` line, or none, asks every gray area the ticket leaves open',
        'On `gate.discuss-unmapped` naming a Ruling line, the ticket has an earlier `ruleset:` line: put that area to the owner as step 3 does and write its D-nn as step 4 says',
        'On `gate.discuss-missing` saying no gray area is listed, ask the owner the test strategy as one area (which test proves each criterion, at which layer) and write its D-nn',
        'neither a D-nn nor a Ruling',
      ]),
    ),
  ).toEqual([]);
});

it('risk:regression intent.md states the parts, the smallest version and the size as assumptions from ruleset 0.24.0, keeps steps 3 and 4 for an earlier ruleset, and ends on the anchor line (10-ac-19, 10-ac-2r, D-12)', () => {
  expect(
    eachSkill('intent', undefined, (text) => [
      ...lacks(text, [
        // the new half
        'From ruleset 0.24.0 ask no fixed question about the parts of the request, the smallest version or the expected size, and take no ambiguity score',
        'state each as an assumption in your write-back at step 7',
        "the Intent's `Expected size: <N> tasks` line",
        'nothing forces a test-strategy gray area',
        // the old half, steps 3 and 4 word for word under the earlier-ruleset condition
        "On a ticket with an earlier `ruleset:` line, or none: Before the first score, list the request's top-level parts and ask the owner to confirm them.",
        '4. On a ticket with an earlier `ruleset:` line, or none: **Score ambiguity** from 0 to 1 on four dimensions: goal, scope boundary, constraints, acceptance; 0 is unambiguous, 1 is unknown. Show the owner the four scores after each round. No dimension may stay above 0.4. Stop when the total (the mean) is 0.2 or less with no dimension above 0.4, or when the owner says "enough".',
        'Before you stop, ask once for the smallest version that still counts as done, and once how many plan tasks the work should take: the answer is N in the Intent line `Expected size: <N> tasks`, and `accord gate plan` refuses a plan of more than 2 × N tasks unless the owner allows it.',
        'On "enough", write `Ruling: interview stopped by the owner at <score>` into `accord/tickets/<id>/ledger.md` under `## Rulings`.',
        // the ending
        '9. Run `accord anchor <id>` and read the file its `Stage file:` line names.',
      ]),
      ...(/\bNext: `\.\/approach\.md`/.test(text) ? ['still ends on a named next stage'] : []),
    ]),
  ).toEqual([]);
});
