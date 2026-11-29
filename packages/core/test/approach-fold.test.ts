// The approach fold: the planner's direction mode, the critic's approach rounds and its Decision checks.
import { expect, it } from 'vitest';
import { agentTargets, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { stagePath } from './helpers/stage-files.js';

const config = (): AccordConfig =>
  ({ accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude'] }) as AccordConfig;
const agent = (role: string): string => agentTargets(config()).find((f) => f.path === `.claude/agents/accord-${role}.md`)?.text ?? '';
const skillFile = (path: string): string => skillTargets(config()).find((f) => f.path === path)?.text ?? '';
const flat = (text: string): string => text.replace(/\s+/g, ' ');

const SEVENTH = "- Check every Decision and every Correction of the ticket: a task that contradicts one is a Must that names the Decision's `D-nn` or quotes the Correction.";
const DIFFCHECK = "- On the changed hunks, check every Decision and every Correction of the ticket: a hunk that contradicts one is a Must that names the Decision's `D-nn` or quotes the Correction.";

it('ac-5 the critic checks every decision and correction in plan mode and in diff mode', () => {
  const critic = agent('critic').split('\n');
  const planner = agent('planner').split('\n');
  expect(critic.join(''), 'critic is empty').not.toBe('');
  expect(planner.join(''), 'planner is empty').not.toBe('');
  const block = (heading: string): string[] => {
    const at = critic.indexOf(heading);
    expect(at, `critic lacks ${heading}`).toBeGreaterThanOrEqual(0);
    const rest = critic.slice(at + 1);
    return rest.slice(0, rest.indexOf(''));
  };
  const plan = block('Mode `plan`:');
  expect(plan).toHaveLength(7);
  for (const l of plan) expect(l.startsWith('- Check'), l).toBe(true);
  expect(plan[6]).toBe(SEVENTH);
  const diff = block('Mode `diff`: you get the paths of `plan.md`, of a file holding `git diff` of `plan.md` since the last round, and of `plan-review.md`.');
  expect(diff).toContain(DIFFCHECK);
  for (const part of [plan[6], DIFFCHECK]) {
    expect(part).toContain('every Decision and every Correction');
    expect(part).toContain('Must');
    expect(part).toContain('`D-nn`');
  }
  const criticText = flat(critic.join('\n'));
  expect(criticText).toContain('In `plan` mode with no lens you are the plan checker: run every check of the fixed `plan` mode list below');
  expect(criticText).toContain('lens `security`');
  expect(criticText).not.toMatch(/lens:? `?(criteria|build)\b|`(criteria|build)`/i);
  const intro = planner.indexOf("Before you reply, run these checks of the critic's plan mode on your plan and fix what fails:");
  expect(intro).toBeGreaterThanOrEqual(0);
  expect(planner.indexOf(SEVENTH), 'planner lacks SEVENTH').toBeGreaterThan(intro);
});

// Phase 8.5 D-15 and D-20 (08.5-08): C (the diff round's critic), G and N (the planner re-dispatches) now also name the `accord related <id> --for <role> --out` file.
const G = 'Write the ladder Ruling of `./approach-critique.md` into `accord/tickets/<id>/ledger.md`. When a new session or a revision needs the planner again, dispatch it in `direction` mode with the `planner-input.md` path and the name of the option `## Approach` names: it keeps that option, and nobody picks again.';
const C = "From round 2, even after a Must, the round is `diff`: write `git diff <the previous round's commit> -- accord/tickets/<id>.md`, which holds the amended `## Approach`, into a file outside the working tree, and dispatch one `accord-critic` in a fresh context, mode `approach`, with the paths of the ticket, that file, `approach-review.md` and the `critic-input.md` path, never the planner's report.";
const D = 'Mark `fixed` each finding the critic lists after `fixed:` with `accord record mark <id> <round>.<n> fixed --approach`.';
const E = 'a `defer to plan` one included, is marked `deferred`, goes to the ledger under `## Deferred`, and never to the planner.';
const H = "An option is ruled out when a `## Closed <option>: ruled out by <round>.<n>` heading after the last `: the owner's no` heading names it.";
const J = 'The option under critique is always the one `## Approach` names: a resumed session or a revision keeps it, and only step 3 below or the owner moves to another.';
const M = "No part of the ladder Ruling names a file or a path: each option's description and the reason after `Recommended because` are plain words, never a `path:line`, because a Ruling that names a path stands as the reason for any fix commit to that path; the impact list stays in `## Approach`.";
const N = "When another option of the ladder Ruling takes the place of the one `## Approach` names and this session no longer holds the planner's report, dispatch `accord-planner` in its `direction` mode with the ticket path, the `planner-input.md` path, that option's name and its entry of the ladder Ruling, and write the draft it returns into `## Approach` as step 2 of the skill says.";
const LADDER = "Ruling: the approach ladder is 1. <option>: <what it does>; 2. <option>: <what it does>; 3. <option>: <what it does>; <option> is Recommended because <the planner's line> — kept so a resumed or revised round critiques the option ## Approach names and nobody picks again — a ruled-out option comes back";

const holds = (text: string, parts: string[]): void => {
  expect(text, 'rendered text is empty').not.toBe('');
  expect(parts.filter((p) => !text.includes(flat(p)))).toEqual([]);
};

it('ac-2 the planner direction pass returns the approach draft and writes no file', () => {
  const planner = flat(agent('planner'));
  holds(planner, ['`direction` mode', 'you write only `accord/tickets/<id>/direction.md`, never `plan.md` or the ticket', 'the impact list', '`path:line`', 'two or three options, the lightest that works first', 'first rung of the ladder', 'three failure scenarios in total', 'how it is undone', 'the `## Approach` draft the main session writes into the ticket']);
  const skill = flat(skillFile(stagePath('approach')));
  const from = skill.indexOf('2. **Options.**');
  const to = skill.indexOf('3. **Critique.**');
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  holds(skill.slice(from, to), ['Dispatch `accord-planner` in its `direction` mode', 'It writes only `accord/tickets/<id>/direction.md`', 'three failure scenarios in total', "Write into `## Approach` only the chosen option's name, what it does, and the impact list"]);
  expect(skill).not.toContain('accord-architect');
});

it('risk:regression the planner writes direction.md and the plan writer is given its path (ST-LN-91 ac-4)', () => {
  const planner = flat(agent('planner'));
  holds(planner, [
    'holding the report below',
    'the impact list, every option with its reasons, the `Recommended` line and the failure scenarios',
    'the approach stage saved it, read it before the code',
    'change only the lines each finding needs, inside the tasks it names',
  ]);
  const plan = flat(skillFile(stagePath('plan')));
  const from = plan.indexOf('2. **Plan.**');
  const to = plan.indexOf('3. **Slices.**');
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  holds(plan.slice(from, to), ['`accord/tickets/<id>/direction.md`']);
  holds(flat(skillFile(stagePath('approach'))), ['which the critic never reads']);
});

it('ac-3 approach critique defers detail to the plan and reads only the approach diff from round 2', () => {
  const critic = flat(agent('critic'));
  holds(critic, ['a ticket with an earlier `ruleset:` line, or none, gets it marked `defer to plan` and rated Nice, never a Must or a Should', 'read `## Approach` only at the changed lines, never in full', 'From round 2 of `approach` mode you also get the paths of a file holding `git diff` of the ticket since the previous round', '`accord/tickets/<id>/approach-review.md`', 'raise new findings only on the changed lines', 'or `approach-review.md` in `approach` mode', '`fixed: <round>.<n>, <round>.<n>`', '`withdrawn: <round>.<n>, <round>.<n>`']);
  const loop = flat(skillFile(stagePath('approach', 'critique')));
  holds(loop, [C, D, E, '`accord round <id> --approach`']);
  holds(flat(skillFile(stagePath('approach'))), ['./approach-critique.md', '`accord round <id> --approach`']);
});

it('risk:complex-branching a resumed or revised approach round keeps its option and skips every ruled-out one', () => {
  holds(flat(agent('planner')), ['you keep that option and its name, revise only it, and pick no other', 'that option alone with no `Recommended` line', 'draft the named one from that entry and the code']);
  holds(flat(skillFile(stagePath('approach'))), [G, 'the first option of the ladder Ruling that is not yet ruled out']);
  // ST-LN-91 plan 03-05: the owner's yes, with its two Closed headings, lives in approval.md.
  holds(flat(skillFile(stagePath('approach', 'approval'))), ['`## Closed <option>: the owner picked <other option>`', "`## Closed <option>: the owner's no`"]);
  holds(flat(skillFile(stagePath('approach', 'critique'))), [LADDER, H, J, M, N, '`## Closed <option>: ruled out by <round>.<n>`', 'the name of the option `## Approach` names']);
});

it('risk:data-loss every approach commit carries the ledger when it changed, so the pushed branch holds the deferred findings', () => {
  const skill = flat(skillFile(stagePath('approach')));
  holds(skill, ['Commit `accord/tickets/<id>.md` and `accord/tickets/<id>/approach-review.md`, with the ledger if it changed.']);
  holds(flat(skillFile(stagePath('approach', 'approval'))), ['Then commit the ticket, with `approved_hash:` and `ac_hash:` in it, and the ledger if it changed.']);
  holds(flat(skillFile(stagePath('approach', 'critique'))), ['commit both files, with the ledger if it changed,', 'Otherwise commit `accord/tickets/<id>.md` and `approach-review.md`, with the ledger if it changed, with the subject']);
});

it('risk:security the critique loop names the mark slot as the one place a risk is read, and what happens to a slot that does not parse (ST-LN-91 CR-01 CR-02, round 5)', () => {
  const loop = flat(skillFile(stagePath('approach', 'critique')));
  holds(loop, [
    'The separator is always ` — `, an em dash with a space on each side, never a hyphen: a hyphen in a state, a reason, a test or a command is part of its text.',
    'A risk goes in the mark slot only: written exactly ` — risk: security` or ` — risk: data-loss` after the finding\'s text, in any letter case.',
    "The critic's `rests on: risk: security` is written that way, and the critic's own block, with `rests on: risk: security` on its own line under the finding, is read too.",
    "The critic's other `rests on:` lines (`ac-<n>`, `D-<nn>`, a quote, `test:`, `command:`) are read as grounds the same way.",
    "A risk named in the finding's words, a note, a reason or the owner's words is prose: accord reads no risk there and it blocks nothing, so write it in the mark slot.",
    'A mark slot whose value does not parse (`risks: security`, `risk: data_loss`, `risk: security` in backticks or quotes) is a record problem: `accord round <id> --approach` and `accord approve` refuse until it is rewritten in the exact form.',
    'A value that is no kind (`risk: none`, `risk: low`) is prose and refuses nothing; a `rests on: risk: security` line directly under the finding, not indented, is refused: indent it as the critic prints it.',
    'A state that closes a finding (`fixed`, `withdrawn`, `repeated as <round>.<n>`, `owner: "<words>"`) is the whole segment: `fixed by a patch` leaves it open.',
  ]);
  expect(loop).not.toContain('with ` — `, ` - `');
  expect(loop).not.toContain('The test is the word `risk`');
  holds(flat(skillFile(stagePath('approach', 'approval'))), [
    'A `record problem:` item in that part is a line of `approach-review.md` that accord cannot read, or a mark slot whose value does not parse: the owner cannot say yes until it is fixed (step 4).',
    'The risks the view lists are the Must and Should approach findings still open, never a Nice, and the risk findings the owner dropped and, on a ticket claimed before 0.4.1, every open risk-marked finding, a Nice included; the owner accepts them with the yes.',
    'A risk named only in prose is not read and does not block; an open Must or Should that names one is listed under the risks, and an open Nice is not listed.',
    "rewrite a mark accord cannot read in the exact form it was meant to have, keeping the kind it names (`risks: security` becomes `risk: security`), and never change a finding's severity, state or the risk it names.",
    'When you cannot tell what the mark was meant to say, ask the owner, or have the critic restate that one mark; do not guess.',
    'as `./approach-critique.md` gives the form',
  ]);
  holds(flat(agent('critic')), ['write the risk only on its `rests on:` line, exactly `risk: data-loss` or `risk: security`, never in backticks, quotes or prose.']);
});

it('risk:security the plan critique loop names the same mark slot, so a plan record is not refused for a form the skill never gave (ST-LN-91 WR-01, round 5)', () => {
  holds(flat(skillFile(stagePath('plan', 'critique'))), [
    'The separator is always ` — `, never a hyphen, and a risk is written exactly ` — risk: security` or ` — risk: data-loss` after the finding\'s text: accord reads a risk from that mark slot only, never from the finding\'s words, a note or a reason.',
    'A mark slot whose value does not parse (`risks: security`, `risk: data_loss`, `risk: security` in backticks or quotes) is a record problem, and `accord round <id> --plan` refuses it on a plan record written under accord 0.4.1 or later. A value that is no kind (`risk: none`) is prose.',
  ]);
});

// Phase 10 plan 22 (10-ac-22, D-14, D-15): the record grammar leaves the approach critique now that `accord record` writes each round and answer; the cap lines of a ticket claimed under an older accord leave it
// because `accord round <id> --approach` prints that ticket's cap and its stop.
it('risk:regression the approach critique teaches no record grammar by hand, states no round count and keys the older ticket on the stop accord round prints (10-ac-22, D-14)', () => {
  const critique = flat(skillFile(stagePath('approach', 'critique')));
  holds(critique, [
    'run `accord record round <id> <that file> --approach`',
    '`accord record mark <id> <round>.<n> fixed --approach`',
    'Start each round on exit 0, follow the cap it prints and state no count of rounds of your own',
    'On `stop: report to owner`, report what it prints to the owner as `./ask.md` says',
    'When `accord round <id> --approach` or `accord approve` prints `Record problems:`, rewrite only how the named line is written',
  ]);
  const gone = ['The separator is always', 'an em dash with a space on each side', 'mark slot', 'Round record: 1', 'At most one last line', 'A ticket claimed under an older accord', 'the cap of five', 'prints `of 5`', 'not yet ruled out'];
  expect(gone.filter((p) => critique.includes(p))).toEqual([]);
  const skill = flat(skillFile(stagePath('approach')));
  expect(skill).not.toContain('not yet ruled out');
  holds(skill, ['ends the round, as `./approach-critique.md` says', "read the file its `Stage file:` line names"]);
});
