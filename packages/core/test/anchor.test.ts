// Spec §6 re-anchoring: the owner's words, verbatim, and where the work stands.
import { describe, expect, it } from 'vitest';
import { anchorText, lintSnapshot, loadSnapshot, renderSubject } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, discussFor, LANE_BODY, LANE_S_BODY, laneTicket, PLAN } from '../../../test/helpers/lane.js';

const REC = (topic: string) => '# ' + topic + '\n\nDate: 2026-10-30. Repository at `5c083d3`. Feeds the ticket.\n';
const snap = (files: Record<string, string>) => loadSnapshot({ files, tree: [] });
const base = { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1') };

describe('anchorText', () => {
  it('prints the four owner sections verbatim, the stage, the next task, and the Rulings', () => {
    const files = {
      ...approved(base, 'T-1'),
      'accord/tickets/T-1/plan.md': PLAN,
      'accord/tickets/T-1/ledger.md':
        '## Tasks\n- task 1 done abc1234\n\n## Rulings\n- Ruling: kept the old writer signature — callers depend on it — one extra branch if wrong\n',
    };
    expect(anchorText(snap(files), 'T-1')).toBe(
      [
        '# Anchor: T-1 "Export"',
        '',
        'Stage: build 1/2, next: task 2 "Escaping"',
        'Stage file: build.md',
        '',
        '## Intent',
        'Owners can export their report as CSV.',
        'Expected size: 5 tasks',
        '',
        '## Vetoes',
        '- No new dependency.',
        '',
        '## Decisions',
        '- D-01 Use the existing writer — "reuse what we have"',
        '',
        '## Corrections',
        '(none)',
        '',
        '## Rulings',
        '- Ruling: kept the old writer signature — callers depend on it — one extra branch if wrong',
        '',
      ].join('\n'),
    );
  });

  it('prints the Rulings section as written, then any Ruling: line outside it', () => {
    const ledger = [
      '## Tasks',
      '- task 1 done abc1234',
      'Ruling: stray, outside the section',
      '',
      '## Rulings',
      '<!-- one per line -->',
      '- **Ruling:** x',
      '1. Ruling: numbered',
      '- ruling: lower case',
      '- Ruling: stray, outside the section',
      '',
      '## Notes',
      '- Ruling: in notes',
      '',
    ].join('\n');
    const text = anchorText(snap({ ...approved(base, 'T-1'), 'accord/tickets/T-1/ledger.md': ledger }), 'T-1') ?? '';
    expect(text.slice(text.indexOf('## Rulings'))).toBe(
      [
        '## Rulings',
        '- **Ruling:** x',
        '1. Ruling: numbered',
        '- ruling: lower case',
        '- Ruling: stray, outside the section',
        'Ruling: in notes',
        '',
      ].join('\n'),
    );
    expect(anchorText(snap(base), 'T-1')).toContain('## Rulings\n(none)\n');
  });

  // The intent interview ends with `accord anchor <id>` and the file its `Stage file:` line names, while `## Approach` is still empty.
  it('risk:regression a written intent whose discuss step is settled hands over to the approach stage, never back to intent.md or to the approval', () => {
    const noApproach = laneTicket('T-1').replace(LANE_BODY, LANE_BODY.replace('Extend the existing report writer with a csv mode.\n', ''));
    expect(noApproach).not.toContain('Extend the existing');
    const files = { ...base, 'accord/tickets/T-1.md': noApproach };
    const before = anchorText(snap(files), 'T-1') ?? '';
    expect(before).toContain('Stage: intent, next: the discuss step (intent.md step 8)\nStage file: intent.md\n');
    expect(before).not.toContain('accord approve');
    const after = anchorText(snap({ ...files, 'accord/tickets/T-1/discuss.md': discussFor('T-1') }), 'T-1') ?? '';
    expect(after).toContain('Stage: intent, next: the approach stage (approach.md)\nStage file: approach.md\n');
    expect(after).not.toContain('accord approve');
    const unwritten = noApproach.replace('Owners can export their report as CSV.\nExpected size: 5 tasks\n', '');
    expect(anchorText(snap({ ...files, 'accord/tickets/T-1.md': unwritten, 'accord/tickets/T-1/discuss.md': discussFor('T-1') }), 'T-1')).toContain('Stage: intent, next: the intent interview (intent.md)\nStage file: intent.md\n');
  });

  it('names the next step for a stage without tasks', () => {
    expect(anchorText(snap(base), 'T-1')).toContain('Stage: intent, next: the owner approves the ticket (accord approve)');
  });

  it('is undefined for an unknown ticket and for a ticket without lane', () => {
    expect(anchorText(snap(base), 'NOPE')).toBeUndefined();
    const legacy = { ...base, 'accord/tickets/T-1.md': laneTicket('T-1', { lane: '' }) };
    expect(anchorText(snap(legacy), 'T-1')).toBeUndefined();
  });

  it('risk:complex-branching a lane S anchor prints the ## Scope section after Done when, and nothing when the ticket has none', () => {
    const scope = '\n## Scope\n<!-- one path per line -->\npackages/core/src/a.ts\n- `packages/core/test/a.test.ts`\n';
    const lane = (body: string) => ({ 'accord/config.yml': CONFIG, 'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body }) });
    const lines = anchorText(snap(lane(LANE_S_BODY + scope)), 'S-1')!.split('\n');
    expect(lines.slice(lines.indexOf('## Done when'))).toEqual([
      '## Done when',
      'Pressing export saves report.csv.',
      '',
      '## Scope',
      'packages/core/src/a.ts',
      '- `packages/core/test/a.test.ts`',
      '',
      '## Rulings',
      '(none)',
      '',
    ]);
    expect(anchorText(snap(lane(LANE_S_BODY)), 'S-1')).not.toContain('## Scope');
  });
});

const B = 'accord/research/2026-10-30-b.md';
const A = 'accord/research/2026-10-29-a.md';
const RECORD_A = '# A\n\nDate: 2026-10-29\nRepository at ' + 'a'.repeat(40) + '\n';

it('ac-2 a ticket that names dated records passes lint and its anchor lists them', () => {
  const s = snap({
    'accord/config.yml': CONFIG,
    'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: ['research: ["' + B + '", "' + A + '"]'] }),
    [B]: REC('B'),
    [A]: RECORD_A,
  });
  const findings = lintSnapshot(s).findings;
  expect(findings.filter((f) => f.rule === 'lint.research-reference' || f.file === A || f.file === B)).toEqual([]);
  const lines = anchorText(s, 'T-1')!.split('\n');
  expect(lines.slice(lines.indexOf('## Corrections'))).toEqual(['## Corrections', '(none)', '', '## Research', B, A, '', '## Rulings', '(none)', '']);
});

it('risk:complex-branching a lane S anchor prints the research list before the Rulings and a ticket without the key prints none', () => {
  const lane = (frontmatter: string[]) => ({
    'accord/config.yml': CONFIG,
    'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY, frontmatter }),
    [A]: RECORD_A,
  });
  const lines = anchorText(snap(lane(['research: ["' + A + '"]'])), 'S-1')!.split('\n');
  expect(lines.slice(lines.indexOf('## Done when'))).toEqual([
    '## Done when',
    'Pressing export saves report.csv.',
    '',
    '## Research',
    A,
    '',
    '## Rulings',
    '(none)',
    '',
  ]);
  expect(anchorText(snap(lane(['research: []'])), 'S-1')).not.toContain('## Research');
  expect(anchorText(snap(base), 'T-1')).not.toContain('## Research');
});

// Phase 08.8.1 D-05: the session-resume hook prints the anchor into an agent's context; for a ticket whose records git does not hold the anchor says so in place of a stage that is not real.
it('risk:complex-branching the anchor prints a not-committed warning in place of the stage line and keeps it for a tracked ticket (D-05)', () => {
  const plan3 = PLAN + '## Task 3: Docs\ncovers: @ac-1\nfiles: src/export.ts\nverify: export#writes-csv (@ac-1)\nafter: 2\nDocument the csv mode.\n';
  const files = { ...approved(base, 'T-1'), 'accord/tickets/T-1/plan.md': plan3 };
  const load = (extra: Record<string, unknown>) => loadSnapshot({ files, tree: [], ...extra });
  const tracked = anchorText(load({ planFacts: { 'T-1': { clean: true, subject: 'plan: T-1 ready' } } }), 'T-1')!.split('\n');
  expect(tracked[2]).toBe('Stage: build 0/3, next: task 1 "Writer csv mode"');
  // An ignored plan.md has no commit, so the host supplies no plan fact for it.
  const warned = anchorText(load({ trackFacts: { 'T-1': { state: 'ignored', path: 'accord/tickets/T-1/plan.md' } } }), 'T-1')!;
  const lines = warned.split('\n');
  expect(lines[2]).toBe('accord/ is not committed in this repository: git ignores accord/tickets/T-1/plan.md, so accord cannot track the stage or the tasks');
  expect(lines.some((l) => l.startsWith('Stage:'))).toBe(false);
  expect(warned).not.toContain('build 0/3');
  expect(warned).not.toContain('plan, next:');
  // The sections after the stage position are unchanged.
  expect(lines.slice(3)).toEqual(tracked.slice(3));
});

// Phase 08.8.1 review WR-01: an untracked plan.md is the normal plan stage; the anchor keeps its Stage line, which the resume and build skills read, and names the missing commit after the Stage file line (Phase 10, 10-ac-2r).
it('risk:regression the anchor keeps the stage line for an untracked plan.md and names the missing commit after it (WR-01)', () => {
  const plan3 = PLAN + '## Task 3: Docs\ncovers: @ac-1\nfiles: src/export.ts\nverify: export#writes-csv (@ac-1)\nafter: 2\nDocument the csv mode.\n';
  const files = { ...approved(base, 'T-1'), 'accord/tickets/T-1/plan.md': plan3 };
  const lines = anchorText(loadSnapshot({ files, tree: [], planFacts: { 'T-1': { clean: false } }, trackFacts: { 'T-1': { state: 'untracked', path: 'accord/tickets/T-1/plan.md' } } }), 'T-1')!.split('\n');
  expect(lines[2]).toBe('Stage: plan, next: write the plan and pass accord gate plan');
  expect(lines[3]).toBe('Stage file: plan.md');
  expect(lines[4]).toBe('accord/tickets/T-1/plan.md is not committed yet: the plan stage ends with its plan-ready commit');
});

// Issue #464 OD-1: with only the plan-ready commit missing the anchor names the subject to commit plan.md with.
it('risk:regression the anchor names the plan-ready subject when only that commit is missing (#464)', () => {
  const CRITIQUE_CLOSED = 'Round record: 1\n\n## Round 1 (whole)\n\nNo findings\n\nverdict: converged\n\n## Closed\n';
  const CRITIQUE_OPEN = 'Round record: 1\n\n## Round 1 (whole)\n\n1. Must — task 1 drops a header — open — rests on: ac-1\n';
  const ready = (s: string): string =>
    `Stage: plan, next: commit plan.md as "${s}" (accord gate plan passed on it; a commit of other files only, or an empty commit, does not count)`;
  const OLD = 'Stage: plan, next: write the plan and pass accord gate plan';
  const plan3 = PLAN + '## Task 3: Docs\ncovers: @ac-1\nfiles: src/export.ts\nverify: export#writes-csv (@ac-1)\nafter: 2\nDocument the csv mode.\n';
  const files = { ...approved(base, 'T-1'), 'accord/tickets/T-1/plan.md': PLAN, 'accord/tickets/T-1/plan-review.md': CRITIQUE_CLOSED };
  const lines = (f: Record<string, string>, planFacts: Record<string, { clean: boolean; subject?: string }>): string[] =>
    anchorText(loadSnapshot({ files: f, tree: [], planFacts }), 'T-1')!.split('\n');
  const a = lines(files, { 'T-1': { clean: true, subject: 'fix: reviewer note' } });
  expect(a[2]).toBe(ready('plan: T-1 ready'));
  expect(a[3]).toBe('Stage file: plan.md');
  expect(a[4]).toBe(
    'the last commit that changed plan.md is not its plan-ready commit: accord gate plan passed on plan.md as it is, and the stage stays at plan until a commit that changes plan.md has the subject "plan: T-1 ready"',
  );
  // (b) the first gate pass not committed yet
  expect(lines(files, { 'T-1': { clean: false } })[2]).toBe(ready('plan: T-1 ready'));
  // (c) a team template
  const team = { ...files, 'accord/config.yml': CONFIG + 'commits:\n  subjects:\n    plan_ready: "chore(accord): plan {id} ready"\n' };
  const t = lines(team, { 'T-1': { clean: true, subject: 'fix: reviewer note' } });
  expect(t[2]).toBe(ready('chore(accord): plan T-1 ready'));
  expect(t[2]).toContain(`"${renderSubject(loadSnapshot({ files: team, tree: [] }).config, 'plan_ready', 'T-1')}"`);
  // (d) no critique, (e) an open round, (f) a body that differs from plan_hash keep the old line
  const noCritique = { ...files };
  delete (noCritique as Record<string, string>)['accord/tickets/T-1/plan-review.md'];
  const facts = { 'T-1': { clean: true, subject: 'fix: reviewer note' } };
  expect(lines(noCritique, facts)[2]).toBe(OLD);
  expect(lines({ ...files, 'accord/tickets/T-1/plan-review.md': CRITIQUE_OPEN }, facts)[2]).toBe(OLD);
  expect(lines({ ...files, 'accord/tickets/T-1/plan.md': plan3 }, facts)[2]).toBe(OLD);
  // (g) the stage rule is unchanged: a plan-ready subject ends the plan stage
  expect(lines(files, { 'T-1': { clean: true, subject: 'plan: T-1 ready' } })[2]).toBe('Stage: build 0/2, next: task 1 "Writer csv mode"');
});
