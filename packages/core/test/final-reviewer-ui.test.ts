// The final review's UI lens gets its own agent, rendered at the final reviewer's model, and the dispatch hook accepts it at the final reviewer's pairs.
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { agentTargets, AGENT_CHANNELS, checkReviewerDispatch, EPIC_ROLES, loadSnapshot, REVIEWER_AGENTS, UI_FINAL_REVIEWER } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, laneTicket, PLAN } from '../../../test/helpers/lane.js';

const config = (over: Partial<AccordConfig> = {}): AccordConfig =>
  ({ accord: '0.37.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude'], ...over }) as AccordConfig;
const fileOf = (c: AccordConfig, name: string): string => agentTargets(c).find((f) => f.path === `.claude/agents/${name}.md`)?.text ?? '';
const frontmatter = (text: string): Record<string, unknown> => parse(text.split('---\n')[1] as string) as Record<string, unknown>;

describe('the final reviewer UI agent renders from ui.review (D-04)', () => {
  it('risk:regression ui.review renders accord-final-reviewer-ui at the final reviewer model, effort, tools and the skill first; no ui.review renders none (D-04)', () => {
    expect(UI_FINAL_REVIEWER).toBe('accord-final-reviewer-ui');
    expect(REVIEWER_AGENTS).toEqual(['accord-reviewer', 'accord-reviewer-ui', 'accord-final-reviewer', 'accord-final-reviewer-ui']);
    const mapped = config({ ui: { review: 'x:y' }, agents: { 'reviewer.final': { skills: ['z'] } } });
    const fm = frontmatter(fileOf(mapped, 'accord-final-reviewer-ui'));
    expect(fm).toMatchObject({ name: 'accord-final-reviewer-ui', tools: 'Read, Grep, Glob, Bash', model: 'opus', effort: 'medium' });
    expect(fm.skills).toEqual(['x:y', 'z']);
    expect(agentTargets(config()).map((f) => f.path)).not.toContain('.claude/agents/accord-final-reviewer-ui.md');
    // the final reviewer's route moves the model and effort of the new file with it
    const routed = config({ ui: { review: 'x:y' }, models: { 'reviewer.final': { model: 'sonnet', effort: 'max' } } });
    expect(frontmatter(fileOf(routed, 'accord-final-reviewer-ui'))).toMatchObject({ model: 'sonnet', effort: 'max' });
  });

  it('risk:security agents.reviewer additions do not reach the final UI file and agents.reviewer.final additions do; the judge and the foreign reviewer are byte-identical with and without ui.review (D-04)', () => {
    const adds = { reviewer: { skills: ['per-round-only'] }, 'reviewer.final': { skills: ['final-only'] } };
    const withUi = config({ ui: { review: 'x:y' }, agents: adds });
    const skills = frontmatter(fileOf(withUi, 'accord-final-reviewer-ui')).skills as string[];
    expect(skills).toContain('final-only');
    expect(skills).not.toContain('per-round-only');
    for (const name of ['accord-judge', 'accord-foreign-reviewer']) {
      expect(fileOf(withUi, name)).toBe(fileOf(config({ agents: adds }), name));
      expect(fileOf(withUi, name)).not.toContain('x:y');
    }
  });
});

describe('the hook judges accord-final-reviewer-ui at the final reviewer pairs (D-04, R10)', () => {
  const T1 = 'accord/tickets/T-1.md';
  const atReview = (): ReturnType<typeof loadSnapshot> => {
    const base = approved({ 'accord/config.yml': CONFIG, [T1]: laneTicket('T-1') }, 'T-1');
    const files = {
      ...base,
      'accord/tickets/T-1/plan.md': PLAN,
      'accord/tickets/T-1/ledger.md': '## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n',
    };
    return loadSnapshot({ files, tree: [] });
  };

  it('risk:regression accord-final-reviewer-ui allows opus medium and refuses haiku naming the pair; accord-reviewer-ui at the reviewer pair stays allowed (D-04, R10)', () => {
    const snap = atReview();
    expect(checkReviewerDispatch(snap, 'T-1', UI_FINAL_REVIEWER, 'opus', 'medium', true)).toBeUndefined();
    expect(checkReviewerDispatch(snap, 'T-1', UI_FINAL_REVIEWER, undefined, undefined, true)).toBeUndefined();
    const refused = checkReviewerDispatch(snap, 'T-1', UI_FINAL_REVIEWER, 'haiku', 'medium', true);
    expect(refused).toContain('accord-final-reviewer-ui for T-1 was dispatched with model=haiku effort=medium');
    expect(refused).toContain('model=opus effort=medium (no lens, no trigger)');
    // sonnet is the per-round reviewer's model: the final UI agent is not allowed it
    expect(checkReviewerDispatch(snap, 'T-1', UI_FINAL_REVIEWER, 'sonnet', 'medium', true)).toContain('model=opus effort=medium');
    expect(checkReviewerDispatch(snap, 'T-1', 'accord-reviewer-ui', 'sonnet', 'medium', true)).toBeUndefined();
  });
});

describe('the epic roles and the product channel know the final UI reviewer (D-04)', () => {
  it('risk:regression the product channel of accord-final-reviewer-ui is accord review-package with the reviewer role, and EPIC_ROLES holds it after accord-final-reviewer (D-04)', () => {
    expect(AGENT_CHANNELS[UI_FINAL_REVIEWER]).toEqual({ command: 'accord review-package', role: 'reviewer' });
    expect(EPIC_ROLES.indexOf(UI_FINAL_REVIEWER)).toBe(EPIC_ROLES.indexOf('accord-final-reviewer') + 1);
  });
});
