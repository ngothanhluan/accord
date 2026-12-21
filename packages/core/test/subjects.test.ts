// ST-LN-50 D-06 (t2-ac-3): commit subjects are templates with one `{id}`; accord renders the current one and matches the current and the legacy ones exactly.
import { expect, it } from 'vitest';
import { DEFAULT_SUBJECTS, lintSnapshot, loadSnapshot, matchesSubject, OFF_TICKET_BRANCH, renderSubject, statusRows, SUBJECT_NAMES, subjectsFor, validate } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { CONFIG, laneTicket, PLAN } from '../../../test/helpers/lane.js';
import { approved } from './helpers/approve.js';

const BASE = {
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: ['claude'],
} as const;
const cfg = (commits: NonNullable<AccordConfig['commits']>): AccordConfig => ({ ...BASE, commits }) as unknown as AccordConfig;
const at = (commits: object) => validate('config', { ...BASE, commits }).map((f) => `${f.rule}@${f.pointer}`);

it('risk:complex-branching subject templates render and match exactly (ST-LN-50 t2-ac-3)', () => {
  // With no config every name renders today's text.
  const today = {
    claim: 'claim: ST-1',
    plan_ready: 'plan: ST-1 ready',
    plan_round: 'plan: ST-1',
    approach_round: 'approach: ST-1',
    intent: 'intent: ST-1',
    ticket_understood: 'ticket: ST-1 understood',
    ticket_question: 'ticket: ST-1 question',
    scout: 'scout: ST-1 report',
    drop: 'drop: ST-1',
    rebind: 'verify: ST-1 rebound after rebase',
    ruleset_backfill: 'ruleset: ST-1 from its claim commit',
    queue: 'backlog: queue ST-1',
    people: 'people: ST-1', // Phase 8.1 W2: {id} holds the email of the people entry
    conventions: 'conventions: ST-1', // Phase 8.1 G3a: {id} holds the date of the conventions branch
    product: 'product: ST-1', // {id} holds the whole branch name of a product write, such as rules/<date>-<initials>
    archive: 'archive: ST-1', // {id} holds the whole branch name of the archive move, such as archive/<date>-<initials>
    cycle: 'cycle: ST-1', // {id} holds the whole branch name of a cycle write, such as cycle/<name>-close
    slice_start: 'accord: ST-1', // the writer adds the tail `slice <n> start`
    slice_pr: 'accord: ST-1', // the writer adds the tail `slice <n> pr #<N>`
  };
  expect([...SUBJECT_NAMES]).toEqual(Object.keys(today));
  for (const name of SUBJECT_NAMES) {
    expect(renderSubject(undefined, name, 'ST-1'), name).toBe(today[name]);
    expect(renderSubject({ ...BASE } as unknown as AccordConfig, name, 'ST-1'), name).toBe(today[name]);
    expect(DEFAULT_SUBJECTS[name].replace('{id}', 'ST-1'), name).toBe(today[name]);
    expect(subjectsFor(undefined, name, 'ST-1'), name).toEqual([today[name]]);
  }

  // A template renders its subject; the current one comes first, then each legacy one, unique.
  const c = cfg({ subjects: { claim: 'chore(accord): claim {id}' }, legacy_subjects: { claim: ['claim: {id}', 'chore(accord): claim {id}', 'accord claim {id}', 'claim: {id}'] } });
  expect(renderSubject(c, 'claim', 'ST-1')).toBe('chore(accord): claim ST-1');
  expect(subjectsFor(c, 'claim', 'ST-1')).toEqual(['chore(accord): claim ST-1', 'claim: ST-1', 'accord claim ST-1']);
  // A name with no template of its own keeps its default and reads only its own legacy list.
  expect(subjectsFor(c, 'plan_ready', 'ST-1')).toEqual(['plan: ST-1 ready']);

  // An id with a `$` pattern in it is placed as written.
  expect(renderSubject(cfg({ subjects: { claim: 'claim {id}!' } }), 'claim', "A-$&1")).toBe('claim A-$&1!');

  // Exact comparison: `claim: ST-1` is never a claim of ST-10, under any template.
  expect(matchesSubject(c, 'claim', 'ST-1', 'claim: ST-10')).toBe(false);
  expect(matchesSubject(c, 'claim', 'ST-1', 'claim: ST-1')).toBe(true);
  expect(matchesSubject(c, 'claim', 'ST-1', 'chore(accord): claim ST-10')).toBe(false);
  expect(matchesSubject(c, 'claim', 'ST-1', 'chore(accord): claim ST-1')).toBe(true);
  expect(matchesSubject(c, 'claim', 'ST-1', 'chore(accord): claim ST-1 ')).toBe(false);
  expect(matchesSubject(c, 'claim', 'ST-1', 'Claim: ST-1')).toBe(false);
  expect(matchesSubject(c, 'claim', 'ST-10', 'claim: ST-1')).toBe(false);

  // A free tail follows the rendered template after one space, so every default renders today's text.
  expect(renderSubject(undefined, 'plan_round', 'ST-1', 'round 2, 1 Must, 0 Should')).toBe('plan: ST-1 round 2, 1 Must, 0 Should');
  expect(renderSubject(cfg({ subjects: { plan_round: 'plan({id})' } }), 'plan_round', 'ST-1', 'round 2')).toBe('plan(ST-1) round 2');
  expect(renderSubject(undefined, 'plan_round', 'ST-1', '')).toBe('plan: ST-1');
  // the slice record kinds carry their record words as the tail, so today's subjects are unchanged byte for byte (Phase 22 CR-01)
  expect(renderSubject(undefined, 'slice_start', 'ST-9', 'slice 2 start')).toBe('accord: ST-9 slice 2 start');
  expect(renderSubject(undefined, 'slice_pr', 'ST-9', 'slice 1 pr #41')).toBe('accord: ST-9 slice 1 pr #41');
  expect(renderSubject(cfg({ subjects: { slice_start: 'chore(accord): open {id}' } }), 'slice_start', 'ST-9', 'slice 2 start')).toBe('chore(accord): open ST-9 slice 2 start');
});

it('risk:parsing commits.subjects templates hold {id} once and no other brace, line break or leading dash (ST-LN-50 t2-ac-3)', () => {
  expect(at({ subjects: { claim: 'chore(accord): claim {id}' } })).toEqual([]);
  expect(at({ subjects: { claim: 'claim: {id}', plan_ready: 'plan: {id} ready' }, legacy_subjects: { claim: ['claim: {id}', 'accord claim {id}'] } })).toEqual([]);
  for (const bad of ['claim', '{id}', '{id} {id}', '-x {id}', 'a {b} {id}', 'a\n{id}', 'a {id}\n', 'a\r{id}', ' a {id}', 'a {id} ', 'a } {id}', '']) {
    expect(at({ subjects: { claim: bad } }), JSON.stringify(bad)).not.toEqual([]);
    expect(at({ legacy_subjects: { claim: [bad] } }), JSON.stringify(bad)).not.toEqual([]);
  }
  // Only the twelve names are keys; a legacy list holds distinct entries.
  expect(at({ subjects: { unknown: 'x {id}' } })).not.toEqual([]);
  expect(at({ legacy_subjects: { unknown: ['x {id}'] } })).not.toEqual([]);
  expect(at({ legacy_subjects: { claim: ['claim: {id}', 'claim: {id}'] } })).toContain('schema.uniqueItems@/commits/legacy_subjects/claim');
  for (const name of SUBJECT_NAMES) expect(at({ subjects: { [name]: DEFAULT_SUBJECTS[name] }, legacy_subjects: { [name]: [DEFAULT_SUBJECTS[name]] } }), name).toEqual([]);
});

// ST-LN-50 D-06 (t2-ac-3, the plan-ready half): planReady reads the current and the legacy plan_ready subjects, each compared exactly.
const T1 = 'accord/tickets/T-1.md';
const withCommits = (commits: string): string => CONFIG + commits;
const stageOf = (config: string, subject: string | undefined): string | undefined => {
  const files = { ...approved({ 'accord/config.yml': config, [T1]: laneTicket('T-1') }, 'T-1'), 'accord/tickets/T-1/plan.md': PLAN };
  const planFacts: Record<string, { subject?: string; clean: boolean }> = subject === undefined ? {} : { 'T-1': { subject, clean: true } };
  return statusRows(loadSnapshot({ files, tree: [], planFacts })).find((r) => r.id === 'T-1')?.stage;
};

it('risk:complex-branching plan ready is read under the current and old templates (ST-LN-50 t2-ac-3)', () => {
  const changed = withCommits('commits:\n  subjects:\n    plan_ready: "chore(accord): plan {id} ready"\n');
  const listed = withCommits('commits:\n  subjects:\n    plan_ready: "chore(accord): plan {id} ready"\n  legacy_subjects:\n    plan_ready:\n      - "plan: {id} ready"\n');
  // today's subject with no template
  expect(stageOf(CONFIG, 'plan: T-1 ready')).toBe('build');
  // the current template is past plan
  expect(stageOf(changed, 'chore(accord): plan T-1 ready')).toBe('build');
  expect(stageOf(listed, 'chore(accord): plan T-1 ready')).toBe('build');
  // a plan committed under the old subject stays past plan while the old template is listed, and goes back to plan when it is not
  expect(stageOf(listed, 'plan: T-1 ready')).toBe('build');
  expect(stageOf(changed, 'plan: T-1 ready')).toBe('plan');
  // exact: a neighbouring id, a trailing space and a round subject never make T-1 ready
  for (const subject of ['plan: T-10 ready', 'chore(accord): plan T-10 ready', 'plan: T-1 ready ', 'chore(accord): plan T-1 ready ', 'plan: T-1 round 1, 1 Must, 0 Should']) {
    expect(stageOf(listed, subject), subject).toBe('plan');
  }
  expect(stageOf(listed, undefined)).toBe('plan');
});

it('risk:complex-branching lint.subject-duplicate refuses two templates that render one subject where one is read back (ST-LN-50 t2-ac-3)', () => {
  const found = (commits: string): { pointer?: string; reason: string }[] =>
    lintSnapshot(loadSnapshot({ files: { 'accord/config.yml': withCommits(commits) }, tree: [] })).findings.filter((f) => f.rule === 'lint.subject-duplicate');
  // distinct templates, and the defaults, pass
  expect(found('')).toEqual([]);
  expect(found('commits:\n  subjects:\n    claim: "chore(accord): claim {id}"\n    drop: "chore(accord): drop {id}"\n')).toEqual([]);
  // a claim and a drop that render alike fail, naming both names
  const two = found('commits:\n  subjects:\n    claim: "x {id}"\n    drop: "x {id}"\n');
  expect(two).toHaveLength(1);
  expect(two[0].reason).toContain('commits.subjects.claim');
  expect(two[0].reason).toContain('commits.subjects.drop');
  expect(two[0].reason).toContain('"x <id>"');
  expect(two[0].reason).toContain('a claim commit');
  expect(two[0].pointer).toBe('/commits/subjects/claim');
  // a plan_ready equal to the default plan_round fails (the default plan_round is a current template too)
  expect(found('commits:\n  subjects:\n    plan_ready: "plan: {id}"\n')).toHaveLength(1);
  // a legacy claim equal to the current scout template fails; a legacy of a write-only name is never read, so it passes
  const legacy = found('commits:\n  legacy_subjects:\n    claim:\n      - "scout: {id} report"\n');
  expect(legacy).toHaveLength(1);
  expect(legacy[0].reason).toContain('commits.legacy_subjects.claim');
  expect(legacy[0].reason).toContain('commits.subjects.scout');
  expect(found('commits:\n  legacy_subjects:\n    scout:\n      - "claim: {id}"\n')).toEqual([]);
  // a legacy claim equal to a legacy plan_ready fails (both are read back); two write-only names that agree are harmless
  expect(found('commits:\n  legacy_subjects:\n    claim:\n      - "same {id}"\n    plan_ready:\n      - "same {id}"\n')).toHaveLength(1);
  expect(found('commits:\n  subjects:\n    scout: "same {id}"\n    intent: "same {id}"\n')).toEqual([]);
  // a template that equals its own legacy entry is not a collision
  expect(found('commits:\n  subjects:\n    claim: "claim: {id}"\n  legacy_subjects:\n    claim:\n      - "claim: {id}"\n')).toEqual([]);
});

// Phase 8.1 D-06 (plan check W3a): lint.commit-rule judges the subjects accord commits on a ticket branch; drop and queue are committed on branches cut from origin's default branch.
it('risk:regression only drop, queue, conventions, product, archive and cycle are committed off ticket branches (D-06)', () => {
  expect([...OFF_TICKET_BRANCH]).toEqual(['drop', 'queue', 'conventions', 'product', 'archive', 'cycle']);
  for (const name of OFF_TICKET_BRANCH) expect((SUBJECT_NAMES as readonly string[]).includes(name), name).toBe(true);
});

// Phase 8.1 G3a (D-06, plan check W3a): the conventions draft is committed on its own conventions/<date> branch, so it is a configurable subject outside the ticket-branch commit rule.
it('risk:regression the conventions subject is configurable and outside the ticket-branch commit rule (D-06)', () => {
  expect((SUBJECT_NAMES as readonly string[]).includes('conventions')).toBe(true);
  expect(DEFAULT_SUBJECTS.conventions).toBe('conventions: {id}');
  expect(at({ subjects: { conventions: 'docs: conventions {id}' }, legacy_subjects: { conventions: ['conventions: {id}'] } })).toEqual([]);
  const pattern = CONFIG + "commits:\n  message:\n    pattern: '^[A-Z]+-\\d+ '\n    example: 'ABC-12 fix cart'\n";
  const rows = lintSnapshot(loadSnapshot({ files: { 'accord/config.yml': pattern }, tree: [] })).findings.filter((f) => f.rule === 'lint.commit-rule');
  expect(rows.map((f) => f.pointer)).toContain('/commits/subjects/claim');
  expect(rows.map((f) => f.pointer)).not.toContain('/commits/subjects/conventions');
});

// Phase 14 D-06: a product write (rules, glossary or candidates) is committed on its own rules/, glossary/ or candidates/ branch cut from the default branch, never on a ticket branch.
it('risk:regression the product subject renders the branch name, is configurable and is outside the ticket-branch commit rule (D-06)', () => {
  expect(SUBJECT_NAMES).toContain('product');
  expect(OFF_TICKET_BRANCH).toContain('product');
  expect(renderSubject(undefined, 'product', 'rules/20260101-AB')).toBe('product: rules/20260101-AB');
  expect(renderSubject(cfg({ subjects: { product: 'docs(accord): product {id}' } }), 'product', 'rules/20260101-AB')).toBe('docs(accord): product rules/20260101-AB');
  expect(at({ subjects: { product: 'docs: product {id}' }, legacy_subjects: { product: ['product: {id}'] } })).toEqual([]);
  const pattern = CONFIG + "commits:\n  message:\n    pattern: '^[A-Z]+-\\d+ '\n    example: 'ABC-12 fix cart'\n";
  const rows = lintSnapshot(loadSnapshot({ files: { 'accord/config.yml': pattern }, tree: [] })).findings.filter((f) => f.rule === 'lint.commit-rule');
  expect(rows.map((f) => f.pointer)).not.toContain('/commits/subjects/product');
});

// A finished-ticket move is committed on its own archive/<date> branch cut from the default branch, never on a ticket branch.
it('risk:regression the archive subject renders the branch name, is configurable and is outside the ticket-branch commit rule', () => {
  expect(SUBJECT_NAMES).toContain('archive');
  expect(OFF_TICKET_BRANCH).toContain('archive');
  expect(renderSubject(undefined, 'archive', 'archive/20261212-LN')).toBe('archive: archive/20261212-LN');
  expect(renderSubject(cfg({ subjects: { archive: 'chore: archive {id}' } }), 'archive', 'archive/20261212')).toBe('chore: archive archive/20261212');
  expect(at({ subjects: { archive: 'chore: archive {id}' }, legacy_subjects: { archive: ['archive: {id}'] } })).toEqual([]);
  const pattern = CONFIG + "commits:\n  message:\n    pattern: '^[A-Z]+-\\d+ '\n    example: 'ABC-12 fix cart'\n";
  const rows = lintSnapshot(loadSnapshot({ files: { 'accord/config.yml': pattern }, tree: [] })).findings.filter((f) => f.rule === 'lint.commit-rule');
  expect(rows.map((f) => f.pointer)).not.toContain('/commits/subjects/archive');
});

// A cycle close is committed on its own cycle/<name>-close branch cut from the default branch, never on a ticket branch.
it('risk:regression the cycle subject renders the branch name, is configurable and is outside the ticket-branch commit rule', () => {
  expect(SUBJECT_NAMES.slice(-3)).toEqual(['cycle', 'slice_start', 'slice_pr']); // the order lint reports in: the slice kinds were appended after cycle
  expect(OFF_TICKET_BRANCH).toContain('cycle');
  expect(renderSubject(undefined, 'cycle', 'cycle/w50-close')).toBe('cycle: cycle/w50-close');
  expect(renderSubject(cfg({ subjects: { cycle: 'chore: cycle {id}' } }), 'cycle', 'cycle/w50-close')).toBe('chore: cycle cycle/w50-close');
  expect(at({ subjects: { cycle: 'chore: cycle {id}' }, legacy_subjects: { cycle: ['cycle: {id}'] } })).toEqual([]);
  const pattern = CONFIG + "commits:\n  message:\n    pattern: '^[A-Z]+-\\d+ '\n    example: 'ABC-12 fix cart'\n";
  const rows = lintSnapshot(loadSnapshot({ files: { 'accord/config.yml': pattern }, tree: [] })).findings.filter((f) => f.rule === 'lint.commit-rule');
  expect(rows.map((f) => f.pointer)).not.toContain('/commits/subjects/cycle');
});

// Phase 22 CR-01: the slice record subjects are judged as written, `<head> slice <n> start` and `<head> slice <n> pr #<N>`, so a head that passes alone but fails with its tail is named.
it('risk:regression lint renders the slice subjects with their record tail before judging them (CR-01)', () => {
  const rows = (pattern: string, subjects: string): string[] =>
    lintSnapshot(loadSnapshot({ files: { 'accord/config.yml': CONFIG + `commits:\n  message:\n    pattern: '${pattern}'\n    example: 'chore(accord): open ST-1'\n  subjects:\n${subjects}` }, tree: [] }))
      .findings.filter((f) => f.rule === 'lint.commit-rule')
      .map((f) => f.pointer ?? '');
  const head = "    slice_start: 'chore(accord): open {id}'\n    slice_pr: 'chore(accord): link {id}'\n";
  // the head alone would pass this pattern, the written subject does not
  const headOnly = rows('^chore\\(accord\\): (open|link) [A-Z0-9-]+$', head);
  expect(headOnly).toContain('/commits/subjects/slice_start');
  expect(headOnly).toContain('/commits/subjects/slice_pr');
  // a pattern that accepts the tails names neither
  const tailed = rows('^chore\\(accord\\): (open [A-Z0-9-]+ slice [0-9]+ start|link [A-Z0-9-]+ slice [0-9]+ pr #[0-9]+)$', head);
  expect(tailed).not.toContain('/commits/subjects/slice_start');
  expect(tailed).not.toContain('/commits/subjects/slice_pr');
});
