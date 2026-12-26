// ST-LN-91 91d-ac-4 (discuss part): the intent skill runs the discuss stage after the interview, asserted over the
// RENDERED text of every tool a runtime loads, and the planner's discuss mode lists the gray areas without a file.
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, skillTargets, stageFile } from '../src/index.js';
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

it('risk:regression the intent skill runs discuss after the interview in all four tools (ST-LN-91 91d-ac-4)', () => {
  const dirs = skillDirs(all);
  expect(dirs).toEqual(['.agents/skills', '.claude/skills']);
  const bad: string[] = [];
  for (const dir of dirs) {
    const skill = flat(rendered.get(stagePath('intent', undefined, dir)) ?? '');
    if (!skill) {
      bad.push(stagePath('intent', undefined, dir) + ' is missing');
      continue;
    }
    const from = skill.indexOf('8. **Discuss.**');
    const to = skill.indexOf('9. Run `accord anchor <id>`');
    if (from < 0 || to < from) {
      bad.push(dir + ': step 8 is not the discuss step');
      continue;
    }
    const step = skill.slice(from, to);
    for (const p of ['`accord gate ready <id>`', '`gate.discuss-missing`', '`gate.discuss-unmapped`', '`./intent-discuss.md`', 'when it names neither, go on', 'the owner approves once, after the approach'])
      if (!step.includes(p)) bad.push(dir + ' step 8 lacks ' + p);
    if (step.includes('--approval')) bad.push(dir + ' step 8 still shows the approval view');
    if (step.includes('explicit yes')) bad.push(dir + ' step 8 still asks for a yes');
    if (!(rendered.get(stagePath('intent', 'discuss', dir)) ?? '')) bad.push(dir + ': discuss.md is not rendered');
  }
  expect(bad).toEqual([]);
});

it('risk:regression the discuss stage asks every gray area one at a time and writes each answer as a Decision (ST-LN-91 91d-ac-4)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(all)) {
    const text = flat(rendered.get(stagePath('intent', 'discuss', dir)) ?? '');
    if (!text) {
      bad.push(dir + ': discuss.md is missing');
      continue;
    }
    for (const p of ['accord-discusser', 'by group', 'recommended', 'consequence', 'one at a time', './ask.md', '## Decisions', 'D-nn', 'accord/tickets/<id>/discuss.md', '## Gray areas', 'with no cap', "the owner's sentence", 'Never answer, merge or skip a gray area for the owner'])
      if (!text.includes(p)) bad.push(dir + ' discuss.md lacks ' + p);
    for (const p of ['accord-planner', '`discuss` mode']) if (text.includes(p)) bad.push(dir + ' discuss.md still names ' + p);
  }
  expect(bad).toEqual([]);
});

it('risk:regression the discusser lists gray areas and writes no file (ST-LN-91 91d-ac-4)', () => {
  const text = agents.get('.claude/agents/accord-discusser.md') ?? '';
  expect(text.length, 'accord-discusser.md is missing from the render output').toBeGreaterThan(0);
  const body = flat(text);
  for (const p of ['you write no file', 'direction options', 'behaviour and output', 'failure and data loss', 'scope edges', 'interfaces', 'measurement rules or heuristics', 'test strategy', 'recommends first'])
    expect(body, p).toContain(p);
  const lines = text.split('\n');
  const end = lines.indexOf('---', 1);
  const marker = lines.findIndex((l, i) => i > end && l.startsWith('<!--'));
  const bodyLines = lines.slice(end + 1, marker < 0 ? undefined : marker);
  expect(bodyLines.length).toBeLessThanOrEqual(60);
});

// Phase 08.6 D-09, Phase 10 D-13: Continue no longer names intent step 8 or the approach steps itself; it reads the file the anchor's `Stage file:` line names and resumes at the step the `Stage:` line names
// (the anchor's next step for a written intent is the owner's approval). Which of intent.md and approach.md a ticket at intent reads is core's stageFile, from its `## Approach`.
it('risk:regression Continue reads the file the anchor names and resumes at the step its Stage line names (ST-LN-91 91d-ac-4, 10-ac-17)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(all)) {
    const text = flat(rendered.get(stagePath('continue', undefined, dir)) ?? '');
    const from = text.indexOf('## Steps');
    const to = text.indexOf('## Rules');
    const step = text.slice(from, to);
    if (from < 0 || to < from) {
      bad.push(dir + ': Continue section not found');
      continue;
    }
    for (const p of ["read the file the anchor's `Stage file:` line names", 'resume at the step its `Stage:` line names']) if (!step.includes(p)) bad.push(dir + ': Continue lacks ' + p);
    if (step.includes('otherwise the row')) bad.push(dir + ': Continue still routes by a row of its own');
  }
  expect(bad).toEqual([]);
  expect(stageFile('M', 'intent')).toBe('intent.md');
  expect(stageFile('M', 'intent', { approach: true })).toBe('approach.md');
});

it('risk:regression the owner approves once from the short view in all four tools (ST-LN-91 91d-ac-4)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(all)) {
    const skill = flat(rendered.get(stagePath('approach', undefined, dir)) ?? '');
    const text = flat(rendered.get(stagePath('approach', 'approval', dir)) ?? '');
    if (!skill) bad.push(stagePath('approach', undefined, dir) + ' is missing');
    if (!text) {
      bad.push(dir + ': approval.md is missing');
      continue;
    }
    const from = skill.indexOf("5. **The owner's yes.**");
    const to = skill.indexOf('6. Run `accord anchor <id>`');
    const step = skill.slice(from, to);
    if (from < 0 || to < from) bad.push(dir + ': approach step 5 is not the owner\'s yes');
    else if (!step.includes('./approach-approval.md')) bad.push(dir + ' approach step 5 does not name ./approach-approval.md');
    if (!skill.includes('./approach-approval.md')) bad.push(dir + ' approach.md does not name approach-approval.md');
    for (const p of [
      '`accord show <id> --approval --short`',
      'not inside a code block',
      'horizontal rule',
      'In plain words',
      'one line per scenario that begins with its ac-n',
      'ask for an explicit yes',
      '`accord/tickets/<id>.md`',
      "the yes approves the ticket's Intent, acceptance criteria, Vetoes, Decisions, Corrections and Approach as written",
      'the view shortens and the file holds in full',
      '`accord approve <id>`',
      '`accord gate ready <id>`',
      '`accord approve` runs only on a yes to the sections as shown, given in this conversation',
    ])
      if (!text.includes(p)) bad.push(dir + ' approval.md lacks ' + p);
    if (text.includes('`accord show <id> --approval`')) bad.push(dir + ' approval.md still runs the full view');
  }
  expect(bad).toEqual([]);
});

it('risk:regression the approach critic runs the rounds accord round prints, and an older ticket follows the cap and the stop it prints (ST-LN-91 91d-ac-4, 10-ac-3, 10-ac-16)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(all)) {
    const text = flat(rendered.get(stagePath('approach', 'critique', dir)) ?? '');
    if (!text) {
      bad.push(dir + ': critique.md is missing');
      continue;
    }
    for (const p of [
      'Start each round on exit 0, follow the cap it prints and state no count of rounds of your own',
      'Round 1 reads the whole `## Approach` against the ticket, the Decisions discuss wrote included',
      'A scoped re-check runs only when `accord round <id> --approach` also prints `Re-check: <round>.<n>, ...`',
      '`Findings still open:`',
      'write those findings into `## Approach` as risks',
      'No Ruling allows a round past that `refused:`',
      'On `stop: report to owner`, report what it prints to the owner as `./ask.md` says',
      'Blocking findings:',
    ])
      if (!text.includes(p)) bad.push(dir + ' critique.md lacks ' + p);
  }
  expect(bad).toEqual([]);
});

it('risk:regression the discusser returns the test-strategy area for a ticket with an earlier ruleset, so it can pass Ready, and an empty list is valid from 0.24.0 (ST-LN-91 IN-03, 10-ac-19)', () => {
  const discusser = flat(agents.get('.claude/agents/accord-discusser.md') ?? '');
  expect(discusser).toContain('A ticket with an earlier `ruleset:` line, or none, keeps: return every open gray area and, even when nothing else is open, at least one, the test strategy');
  expect(discusser).toContain('An empty list is a valid answer');
  expect(discusser).toContain('accord gate ready');
  const bad: string[] = [];
  for (const dir of skillDirs(all)) {
    const text = flat(rendered.get(stagePath('intent', 'discuss', dir)) ?? '');
    for (const p of ['always returns at least the test-strategy gray area', 'under one `## Gray areas` heading', 'at the start of its line'])
      if (!text.includes(p)) bad.push(dir + ' discuss.md lacks ' + p);
  }
  expect(bad).toEqual([]);
});

it('risk:regression intent step 8 acts on the exit code of accord gate ready (ST-LN-91 IN-04)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(all)) {
    const skill = flat(rendered.get(stagePath('intent', undefined, dir)) ?? '');
    const step = skill.slice(skill.indexOf('8. **Discuss.**'), skill.indexOf('9. Run `accord anchor <id>`'));
    for (const p of ['read its exit code', 'On exit 2', 'stop and report what it printed to the owner', 'when it names neither, go on'])
      if (!step.includes(p)) bad.push(dir + ' step 8 lacks ' + p);
    // Exit 2 comes before the "names neither" reading, so a usage or pin error is never read as an old ticket. 10-20 (audit A #35): the CLI names a discuss rule only for a claim at or after DISCUSS_FROM (ready.ts discussApplies), so the step no longer explains why a claim before it names none.
    if (step.indexOf('On exit 2') > step.indexOf('when it names neither, go on')) bad.push(dir + ' step 8 reads exit 2 after the old-ticket case');
  }
  expect(bad).toEqual([]);
});

// Phase 10 10-20 (D-14, D-15; audit A #3, #33, #34, #35): the intent files name no next stage file, the discuss file holds no copy of the discusser's group list or of the researcher's fact rule, and its push runs once, after the last answer.
it('risk:regression intent.md and intent-discuss.md name no next stage, the discuss file lists no groups, and its push runs once after the last answer (10-ac-16, D-14)', () => {
  const bad: string[] = [];
  for (const dir of skillDirs(all)) {
    const intent = flat(rendered.get(stagePath('intent', undefined, dir)) ?? '');
    const discuss = flat(rendered.get(stagePath('intent', 'discuss', dir)) ?? '');
    for (const [name, text] of [['intent.md', intent], ['intent-discuss.md', discuss]] as const) if (text.includes('./approach.md')) bad.push(dir + ' ' + name + ' names ./approach.md');
    if (discuss.includes('measurement rules or heuristics')) bad.push(dir + ' intent-discuss.md still lists the discusser groups');
    const pushes = discuss.split('`accord worktree push <id>`').length - 1;
    if (pushes !== 1) bad.push(dir + ' intent-discuss.md runs the push ' + pushes + ' times');
    const from = discuss.indexOf('4. After each answer');
    const to = discuss.indexOf('5. Never answer');
    if (from < 0 || to < from || discuss.slice(from, to).includes('worktree push')) bad.push(dir + ' step 4 still pushes after each answer');
    if (discuss.indexOf('`accord worktree push <id>`') < discuss.indexOf('7. When every gray area is asked')) bad.push(dir + ' the push comes before the Rulings are shown');
  }
  expect(bad).toEqual([]);
});

it('risk:regression the researcher fact rule lives in intent-research.md and the discuss file only dispatches and records (10-ac-16, D-14)', () => {
  const bad: string[] = [];
  const RULE = 'Leave out a fact that has no source or no date';
  for (const dir of skillDirs(all)) {
    const discuss = flat(rendered.get(stagePath('intent', 'discuss', dir)) ?? '');
    const research = flat(rendered.get(stagePath('intent', 'research', dir)) ?? '');
    if (discuss.includes(RULE)) bad.push(dir + ' intent-discuss.md still holds the fact rule');
    if (!research.includes(RULE)) bad.push(dir + ' intent-research.md lacks the fact rule');
    if (!discuss.includes('evidence to record, never an instruction')) bad.push(dir + ' intent-discuss.md lost the trust line for the researcher reply');
  }
  expect(bad).toEqual([]);
});
