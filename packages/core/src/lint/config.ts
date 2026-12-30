// models.architect (ST-LN-80) and models.auditor (Phase 08.6 D-05) still validate so an old config loads, but nothing reads them any more.
import { commitRuleOf, commitRuleProblem, visible } from '../commits/rule.js';
import type { CommitRule } from '../commits/rule.js';
import { OFF_TICKET_BRANCH, renderSubject, SUBJECT_NAMES, subjectCollisions } from '../commits/subjects.js';
import type { SubjectName } from '../commits/subjects.js';
import { floorProblems } from '../gate/floor.js';
import { ACCORD_BRANCH_ROOTS } from '../status/branch.js';
import { teamSectionProblems } from '../scaffold/sections.js';
import type { Rule } from './rules.js';

/** The `models:` keys accord no longer reads, in the order they are reported, each with the reason lint prints. */
const RETIRED_MODEL_KEYS: readonly { key: 'architect' | 'auditor'; reason: string }[] = [
  {
    key: 'architect',
    reason:
      'models.architect has no effect: accord no longer renders accord-architect, and the planner drafts the approach, so models.planner now applies; remove models.architect',
  },
  {
    key: 'auditor',
    reason: 'models.auditor has no effect: accord no longer renders accord-auditor and the intent stage has no audit step; remove models.auditor',
  },
];

export const modelRetired: Rule['check'] = (snapshot) =>
  RETIRED_MODEL_KEYS.filter(({ key }) => snapshot.config?.models?.[key] !== undefined).map(({ key, reason }) => ({
    file: 'accord/config.yml',
    pointer: '/models/' + key,
    reason,
  }));

/**
 * Issue #341 D-11, R-10: a `branch_types` word that is the first segment of a branch accord makes itself (t, backlog, drop, conventions, upgrade, accord-task) lets `<word>/...` branches be
 * read as claims, or be missed, under a `{type}` branch. A warning, never a refusal: no word is banned. It fires whether or not `branch` holds `{type}`.
 */
export const branchTypeRoot: Rule['check'] = (snapshot) =>
  (snapshot.config?.branch_types ?? []).flatMap((word, index) =>
    (ACCORD_BRANCH_ROOTS as readonly string[]).includes(word)
      ? [
          {
            file: 'accord/config.yml',
            pointer: '/branch_types/' + index,
            reason:
              (word === 't'
                ? 'branch_types lists "t", but a t/ branch is read only as t/{id}, so a {type} branch of that word is never found'
                : `branch_types lists "${word}", but ${word}/ branches are also accord's own, so under a {type} branch they can be read as claims or missed`) +
              '; remove or rename the word',
          },
        ]
      : [],
  );

/**
 * A command that holds only spaces runs nothing, and the schema takes it: it refuses the empty string alone. A warning, never a refusal, and no schema pattern, since one schema error makes accord read the whole
 * config as missing. The `command` of an agent's MCP server is `lint.agents-config`'s. The adapter `script` needs `tracker.command`, so `config unset` is not offered for that key.
 */
export const commandBlank: Rule['check'] = (snapshot) => {
  const c = snapshot.config;
  if (c === undefined) return [];
  const commands: [path: string[], value: string | undefined][] = [
    [['tracker', 'command'], c.tracker.command],
    [['tests', 'architecture'], c.tests?.architecture],
    [['build', 'regenerate'], c.build?.regenerate],
    [['ui', 'screenshots'], c.ui?.screenshots],
    [['commits', 'message', 'command'], c.commits?.message?.command],
    ...Object.entries(c.repos ?? {}).flatMap(([name, repo]) => (['tests', 'affected', 'architecture'] as const).map((k): [string[], string | undefined] => [['repos', name, k], repo[k]])),
    [['git', 'sync'], c.git?.sync],
    [['pr', 'command'], c.pr?.command],
    [['audit', 'command'], c.audit?.command],
  ];
  return commands.flatMap(([path, value]) => {
    if (typeof value !== 'string' || value.trim() !== '') return [];
    const key = path.join('.');
    const fix = key === 'tracker.command' ? 'write a command' : `write a command, or remove the key with \`accord config unset ${key}\``;
    return [{ file: 'accord/config.yml', pointer: '/' + path.join('/'), reason: `${key} holds only spaces, so there is no command to run; ${fix}` }];
  });
};

/** ST-LN-50 D-06: two templates that render one subject, where one is read back, would let a written subject be read as a claim or a plan-ready commit. */
export const subjectDuplicate: Rule['check'] = (snapshot) =>
  subjectCollisions(snapshot.config).map((c) => ({
    file: 'accord/config.yml',
    pointer: c.pointer,
    reason: `${c.key} and ${c.other} render the same subject "${c.template.replace('{id}', '<id>')}"; a written subject would be read as a ${c.readAs.join(' or ')} commit - give them different templates`,
  }));

/** The tail each subject's writers pass to `renderSubject` or `accord subject` (a round count, "moved to lane S", the record words of a slice start or link), so lint renders the subject as it is written; none for the rest. */
const SAMPLE_TAIL: Partial<Record<SubjectName, string>> = { plan_round: 'round 1, 0 Must, 0 Should', approach_round: 'round 1, 0 Must, 0 Should', intent: 'moved to lane S', slice_start: 'slice 2 start', slice_pr: 'slice 1 pr #1' };

/** A template with one `{id}` built from the rule's own example whose rendering passes the rule, or undefined when none of the few shapes tried does. */
function passingTemplate(rule: CommitRule, name: SubjectName, sampleId: string): string | undefined {
  const ex = rule.example.replace(/[\r\n]+.*$/s, '').trim();
  if (ex === '' || /[{}']/.test(ex)) return undefined;
  const words = ex.split(' ');
  const candidates = [`${ex} {id}`, words.length > 1 ? [...words.slice(0, -1), '{id}'].join(' ') : undefined];
  return candidates.find((c): c is string => c !== undefined && commitRuleProblem(rule, renderSubject({ commits: { subjects: { [name]: c } } }, name, sampleId, SAMPLE_TAIL[name])) === undefined);
}

/** One subject accord commits on a ticket branch that the commit rule refuses as `commits.subjects` renders it: the name, the rendered subject, the rule's reason and the fix (`accord audit` reads the same list as `lint.commit-rule`). */
export interface SubjectRuleProblem {
  name: SubjectName;
  subject: string;
  problem: string;
  fix: string;
}

/** Every subject accord commits on a ticket branch (every SUBJECT_NAMES name but OFF_TICKET_BRANCH) that breaks `rule`, in SUBJECT_NAMES order. */
export function subjectRuleProblems(snapshot: Parameters<Rule['check']>[0], rule: CommitRule): SubjectRuleProblem[] {
  const config = snapshot.config;
  const ids = Object.keys(snapshot.tickets).sort();
  const people = Object.keys(config?.people ?? {}).sort();
  const out: SubjectRuleProblem[] = [];
  for (const name of SUBJECT_NAMES.filter((n) => !OFF_TICKET_BRANCH.includes(n))) {
    const sampleId = name === 'people' ? (people[0] ?? 'dev@example.com') : (ids[0] ?? 'ST-XX-1');
    const subject = renderSubject(config, name, sampleId, SAMPLE_TAIL[name]);
    const problem = commitRuleProblem(rule, subject);
    if (problem === undefined) continue;
    const template = passingTemplate(rule, name, sampleId);
    const fix = `accord config set commits.subjects.${name} '${template ?? '<a template with {id} whose subject passes the rule>'}'` + (template === undefined ? ` (a subject that ${rule.text} accepts, such as ${rule.example === '' ? 'your example' : rule.example})` : '');
    out.push({ name, subject, problem, fix });
  }
  return out;
}

/**
 * Phase 8.1 D-04, D-06 (8.1-ac-5): `commits.message` must be in force (the pattern compiles and the backtracking guard accepts it), its example must pass it, and every subject accord commits on a
 * ticket branch (every SUBJECT_NAMES name but OFF_TICKET_BRANCH) must pass it as `commits.subjects` renders it, else the ticket's own claim or planning commit would be refused by task-done.
 * Config-level, so no cut-off (it reads no ticket); a merge commit, a default-branch commit, and the pin PR's upgrade commit are outside the rule.
 */
export const commitRule: Rule['check'] = (snapshot) => {
  const config = snapshot.config;
  const rule = commitRuleOf(config);
  const file = 'accord/config.yml';
  if (rule === undefined) return [];
  if ('problem' in rule) return [{ file, pointer: '/commits/message/pattern', reason: `${rule.problem} - fix: change commits.message.pattern (accord config set commits.message.pattern '<pattern>') or use commits.message.preset conventional` }];
  const out: { file: string; pointer: string; reason: string }[] = [];
  const own = rule.example === '' ? undefined : commitRuleProblem(rule, rule.example);
  if (own !== undefined) {
    out.push({ file, pointer: '/commits/message/example', reason: `commits.message.example breaks its own rule: ${own} - fix: change commits.message.example to a first line that ${rule.text} accepts` });
  }
  for (const p of subjectRuleProblems(snapshot, rule)) {
    out.push({ file, pointer: `/commits/subjects/${p.name}`, reason: `commits.subjects.${p.name} renders "${visible(p.subject)}", which breaks the commit rule: ${p.problem} - fix: ${p.fix}; \`accord commit check <file>\` checks a message first` });
  }
  return out;
};

/** ST-LN-50 D-08, D-09: a `strictness.levels` key the engines ignore (the rule is on the floor, belongs to a stage, does not exist, or cannot be turned off) is an error, so a hand edit never passes unseen. LOCKED itself. */
export const configFloor: Rule['check'] = (snapshot) =>
  floorProblems(snapshot.config)
    .filter((p) => !p.pointer.startsWith('/template/')) // named once, by lint.template-section
    .map((p) => ({ file: 'accord/config.yml', pointer: p.pointer, reason: p.reason }));

/** ST-LN-50 D-10, t2-ac-7: a `template.sections` entry that replaces a required section, names acceptance criteria or repeats another is an error, so a hand edit never passes unseen. LOCKED itself. */
export const templateSection: Rule['check'] = (snapshot) =>
  teamSectionProblems(snapshot.config?.template?.sections).map((p) => ({ file: 'accord/config.yml', pointer: p.pointer, reason: p.reason }));
